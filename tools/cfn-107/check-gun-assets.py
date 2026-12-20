"""Validate gun muzzle placements in the shipped SWFs, including non-default item data."""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
from pathlib import Path
import sys
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tools'))
from skill_catalog.swf import _Reader, _movie, _skip_bits, _inspect_actions

DUAL = {'枪-长枪-' + name for name in ('铁枪', 'wa90变形款', 'Six12-Matryoshka')}
SAW = '枪-长枪-MACSIII'
BOW = '枪-长枪-追风邀月弩'
TIP = '枪口位置'
SOURCE_ONLY = 'flashswf/arts/new/新的动作.swf'


def require(ok, message):
    if not ok:
        raise ValueError(message)


def inventory():
    items = ROOT / 'data/items'
    uses, packs = Counter(), defaultdict(set)
    for row in ET.parse(items / 'list.xml').findall('items'):
        for item in ET.parse(items / row.text.strip()).findall('item'):
            if item.findtext('use', '').strip() not in ('长枪', '手枪', '手枪2'):
                continue
            require(item.findtext('data/dressup', '').strip(), f"{item.findtext('name')} missing dressup")
            for data in item:
                if data.tag == 'data' or data.tag.startswith('data_'):
                    name = data.findtext('dressup', '').strip()
                    if name:
                        uses[name] += 1
            # Only the currently configured 4+4 loop and two transitions end by frame 16.
            if item.findtext('data/dressup') == SAW:
                for key, expected in zip(('normalLoopFrames', 'overloadOffset', 'toOverloadStartFrame',
                                          'toOverloadTotalFrames', 'toNormalStartFrame', 'toNormalTotalFrames'),
                                         (4, 4, 9, 4, 13, 4)):
                    require({int(e.text) for e in item.iter(key)} == {expected}, f'{SAW} review {key}')
    require(uses, 'empty gun inventory')
    for entry in ET.parse(items / 'asset_source_map.xml').getroot():
        name = entry.get('id')
        if name not in uses:
            continue
        for source in ([entry] if entry.tag == 'asset' else entry.findall('source')):
            path = source.get('swf')
            if path == SOURCE_ONLY and name in ('枪-手枪-m9', '枪-长枪-G36') and not (ROOT / path).exists():
                continue  # non-published alternate, both shipped definitions must still pass
            require(path and (ROOT / path).is_file(), f'{name} missing source {path}')
            packs[path].add(name)
    missing = set(uses).difference(*packs.values())
    require(not missing, f'missing asset mapping {sorted(missing)}')
    return uses, packs


def library(path):
    _, stream = _movie((ROOT / path).read_bytes())
    stream.number()
    sprites, exports = {}, defaultdict(list)
    for tag, record in stream.tags():
        if tag == 39:
            sprites[record.number()] = record
        elif tag in (56, 76):
            for _ in range(record.number()):
                cid = record.number()
                exports[record.string()].append(cid)
    return sprites, exports


def frames(sprite):
    """Follow PlaceObject moves and removals across ShowFrame boundaries, retaining depth."""
    live, count, total = {}, 0, sprite.number()
    for tag, rec in sprite.tags():
        if tag == 1:
            count += 1
            yield count, live
        elif tag in (5, 28):
            if tag == 5:
                rec.number()
            live.pop(rec.number(), None)
        elif tag == 4:
            cid = rec.number()
            live[rec.number()] = cid, ''
        elif tag in (26, 70, 94):
            flags = rec.number(1)
            extra = rec.number(1) if tag in (70, 94) else 0
            depth = rec.number()
            if extra & 8 or (extra & 16 and flags & 2):
                rec.string()
            cid, name = live.get(depth, (None, '')) if flags & 1 else (None, '')
            if flags & 2:
                cid = rec.number()
            if flags & 4:
                _skip_bits(rec, True)
            if flags & 8:
                _skip_bits(rec, False)
            if flags & 16:
                rec.take(2)
            if flags & 32:
                name = rec.string()
            live[depth] = cid, name
    require(count == total and count, f'invalid frame count {count}/{total}')


def validate(name, frame, live, sprites, path='', strict=False):
    tips = sorted((depth, cid, label) for depth, (cid, label) in live.items()
                  if label in (TIP, TIP+'0', TIP+'1'))
    labels = [label for _, _, label in tips]
    expected = [TIP+'0', TIP+'1'] if name in DUAL else [TIP]
    if name == SAW and 17 <= frame <= 20 and not tips:
        return
    # Historical asset debt. No other package, layout or future frame inherits this allowance.
    if (not strict and name == BOW and path == 'flashswf/arts/new/黑洞军工.swf' and frame == 1
            and tips == [(72, 32, TIP), (74, 32, TIP)]):
        print(f'KNOWN duplicate {name} @ {path} depths 72/74, review before rollout')
        expected = [TIP, TIP]
    require(sorted(labels) == expected and all(cid in sprites for _, cid, _ in tips),
            f'{path} {name} frame {frame} expected {expected}, got {tips}')


def verify(path, names, strict):
    sprites, exports = library(path)
    count = 0
    for name in sorted(names):
        ids = exports[name]
        require(len(ids) == 1 and ids[0] in sprites, f'{path} {name} invalid linkage {ids}')
        for frame, live in frames(_Reader(sprites[ids[0]].data[sprites[ids[0]].pos:])):
            validate(name, frame, live, sprites, path, strict)
            count += 1
    return count


def check_published():
    sprites, exports = library('flashswf/arts/things0.swf')
    require(not any('PersistentGunMan' in key for key in exports), 'class embedded in art SWF')
    for mode in ('长枪', '手枪', '手枪2', '双枪'):
        ids = exports['持枪容器-' + mode]
        require(len(ids) == 1 and ids[0] in sprites, f'missing container {mode}')
        sprite = sprites[ids[0]]
        sprite.number()
        actions = []
        for tag, rec in sprite.tags():
            if tag == 1:
                break
            if tag == 12:
                actions.extend(_inspect_actions(rec.data)[0])
        require(all(k in actions for k in ('_global', 'PersistentGunMan', 'initialize', mode)),
                f'{mode} missing adapter {actions[:16]}')
    sprites, _ = library('flashswf/arts/new/素材库-牛仔支线.swf')
    guides = [s for s in sprites.values() if b'__cowboyBodyAuthor' in s.data and b'__cowboyHeadAuthor' in s.data]
    require(len(guides) == 1, 'missing or duplicate Cowboy guides')
    for frame, live in frames(guides[0]):
        for marker in ('__cowboyBodyAuthor', '__cowboyHeadAuthor'):
            require(sum(cid in sprites and name == marker for cid, name in live.values()) == 1,
                    f'Cowboy missing {marker} frame {frame}')
    print(f'published containers=4 Cowboy guide frames={frame}')


def self_test():
    for name, frame, live in [('new', 1, {}), ('new', 3, {1: (2, TIP)}),
                              ('new', 2, {1: (1, TIP), 2: (1, TIP)}),
                              ('枪-长枪-铁枪', 1, {1: (1, TIP+'0')}), (SAW, 16, {}),
                              (BOW, 1, {72: (32, TIP), 75: (32, TIP)})]:
        try:
            validate(name, frame, live, {1, 32}, 'flashswf/arts/new/黑洞军工.swf')
        except ValueError:
            continue
        raise AssertionError(f'unexpected pass {name} {live}')
    print('negative controls=6')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--self-test', action='store_true')
    parser.add_argument('--strict', action='store_true', help='require resolution of the historical bow ambiguity')
    parser.add_argument('--published', action='store_true', help='also require freshly published pilot art')
    args = parser.parse_args()
    if args.self_test:
        self_test()
    uses, packs = inventory()
    count = sum(verify(path, names, args.strict) for path, names in sorted(packs.items()))
    print(f'gun references={sum(uses.values())} dressups={len(uses)} packages={len(packs)} '
          f'exports={sum(map(len,packs.values()))} frames={count}')
    if args.published:
        check_published()
