"""Audit isolated identity/blur changes in CS6 outputs and their XFL owners.

Use the root of a matched pre-change build. The comparison is read-only.
Check pixel equivalence separately in each renderer.
"""
import argparse
import json
import math
import struct
from collections import Counter
from itertools import zip_longest
from pathlib import Path

from lxml import etree as ET

from tools.things0.xfl import NS, parse
from tools.skill_catalog.swf import _movie, _Reader, _skip_bits
from tools.things0.layout import LIBRARIES, ROOT, checked


IDENTITY = bytes([6]) + struct.pack('<20f', *(float(i in (0, 6, 12, 18)) for i in range(20)))


BODY = frozenset('主角肢体素材/' + name for name in
                 '上臂 左手臂 左下臂 左手 右手 小腿 脚 左大腿 右大腿 头 身体 屁股'.split())


def _placement(before, after, *, expanded=False):
    """Check one changed PlaceObject3. Its other fields must match byte for byte."""
    old = _Reader(before)
    flags = old.number(1)
    extra = old.number(1)
    if extra != 1 or flags & (8 | 32 | 64 | 128):
        raise ValueError('Expected ordinary anonymous holder with a filter list')
    old.take(2)  # depth
    if flags & 2:
        old.take(2)
    if flags & 4:
        _skip_bits(old, True)
    if flags & 16:
        old.take(2)
    prefix = old.data[:old.pos]
    if old.number(1) != 2:
        raise ValueError('Expected exactly two source filters')
    first = old.data.startswith(IDENTITY, old.pos)
    if not first and not expanded:
        raise ValueError('Expected leading identity')
    if first and old.take(len(IDENTITY)) != IDENTITY:
        raise ValueError('Expected an exact identity ColorMatrix')
    blur = old.take(10)
    kind, x, y, passes = struct.unpack('<BiiB', blur)
    if kind != 1 or min(x, y) < 0 or max(x, y) <= 0 or not (passes >> 3) or passes & 7:
        raise ValueError('Expected an active blur')
    if not expanded and max(x, y) < 10 * 65536:
        raise ValueError('Expected at least one radius of 10 or more')
    if not first and old.take(len(IDENTITY)) != IDENTITY:
        raise ValueError('Expected an exact trailing identity ColorMatrix')
    old.finish('blur placement')
    if after != prefix + bytes([1]) + blur:
        raise ValueError('Placement changed outside the identity')


def _compare(a, b, counts, owner=None, *, expanded=False):
    for left, right in zip_longest(a.tags(), b.tags()):
        if left is None or right is None or left[0] != right[0]:
            raise ValueError('SWF tag order or count changed')
        code, old = left
        new = right[1]
        if old.data == new.data or (code == 77 and owner is None):  # CS6 document metadata
            continue
        if code == 39 and owner is None:
            symbol = old.number()
            frames = old.number()
            if symbol != new.number() or frames != new.number():
                raise ValueError('Sprite ID or length changed')
            _compare(old, new, counts, symbol, expanded=expanded)
        elif code == 70 and owner is not None:
            _placement(old.data, new.data, expanded=expanded)
            counts[owner] += 1
        else:
            raise ValueError('Unexpected tag change %d in %s' % (code, owner))


def compare(old, new, *, source_owners=None):
    v1, first = _movie(old)
    v2, second = _movie(new)
    first.number()
    second.number()
    if v1 != v2 or first.data[:first.pos] != second.data[:second.pos]:
        raise ValueError('SWF header changed')
    counts = Counter()
    _compare(first, second, counts, expanded=source_owners is not None)
    if source_owners is not None:
        names = {}
        _, movie = _movie(new)
        movie.number()
        for code, item in movie.tags():
            if code == 56:  # ExportAssets
                for _ in range(item.number()):
                    symbol = item.number()
                    names[symbol] = item.string()
        if (len(counts) != len(source_owners) or
                {names.get(symbol) for symbol in counts} != set(source_owners)):
            raise ValueError('Changed SWF sprites differ from the reviewed XFL exports')
    return dict(sprites=len(counts), removed=sum(counts.values()),
                savedRaw=len(first.data) - len(second.data), savedFile=len(old) - len(new))


def _body_pair(instance):
    """Only ordinary, anonymous, untweened body holders. Never widen this to a weapon."""
    frames = instance.getparent()
    if (frames is None or frames.tag != NS+'elements' or
            instance.get('libraryItemName') not in BODY or
            any(k in instance.attrib for k in ('name', 'blendMode', 'cacheAsBitmap', 'visible', 'isVisible')) or
            any(child.tag not in (NS+'matrix', NS+'transformationPoint', NS+'filters') for child in instance)):
        raise ValueError('Expected an ordinary body placement')
    frame = frames.getparent()
    layer = next(instance.iterancestors(NS+'DOMLayer'), None)
    if (frame is None or frame.tag != NS+'DOMFrame' or frame.get('tweenType') or
            (frame.getprevious() is not None and frame.getprevious().get('tweenType')) or
            layer is None or layer.get('layerType') or layer.get('parentLayerIndex') is not None):
        raise ValueError('Unexpected layer, group or tween')
    filters = instance.findall(NS+'filters')
    if len(filters) != 1 or len(filters[0]) != 2:
        raise ValueError('Expected a two-filter stack')
    pair = filters[0]
    identity = pair.find(NS+'AdjustColorFilter')
    blur = pair.find(NS+'BlurFilter')
    if (identity is None or len(identity) or identity.attrib or identity.text or
            blur is None or len(blur) or set(blur.attrib)-{'blurX','blurY','quality'}):
        raise ValueError('Expected empty AdjustColorFilter and blur only')
    radii = [float(blur.get(k, '0')) for k in ('blurX','blurY')]
    if (not all(math.isfinite(v) for v in radii) or min(radii) < 0 or max(radii) <= 0 or
            blur.get('quality', '1') not in ('1','2','3')):
        raise ValueError('Expected an active authored blur')
    return identity


def _xml_without_indent(node):
    for element in node.iter():
        if len(element) and element.text and not element.text.strip():
            element.text = None
        if element.tail and not element.tail.strip():
            element.tail = None
    return ET.tostring(node, method='c14n')


def source_delta(before, after):
    """Strip only reviewed pairs from the old XML, then compare the entire symbol."""
    old, new = parse(before), parse(after)
    if old.get('linkageExportForAS') != 'true' or not old.get('linkageIdentifier'):
        raise ValueError('Only exported action symbols may change')
    count = 0
    for a, b in zip_longest(old.iter(NS+'DOMSymbolInstance'), new.iter(NS+'DOMSymbolInstance')):
        if a is None or b is None:
            raise ValueError('Changed placement count')
        if len(a.findall(NS+'filters/'+NS+'AdjustColorFilter')) > len(b.findall(NS+'filters/'+NS+'AdjustColorFilter')):
            identity = _body_pair(a)
            identity.getparent().remove(identity)
            count += 1
    if not count or _xml_without_indent(old) != _xml_without_indent(new):
        raise ValueError('XML changed outside an approved identity/blur pair')
    return old.get('linkageIdentifier'), count


def source_owners(old, new):
    """The two roots must contain the published XFL trees, including registered sources."""
    a = (old/'DOMDocument.xml').read_bytes()
    if a != (new/'DOMDocument.xml').read_bytes():
        raise ValueError('Symbol registry changed')
    owners = {}
    for item in parse(a).iter(NS+'Include'):
        rel = checked(item.get('href'))
        before = (old/'LIBRARY'/rel).read_bytes()
        after = (new/'LIBRARY'/rel).read_bytes()
        if before == after:
            continue
        name, amount = source_delta(before, after)
        if name in owners:
            raise ValueError('Duplicate changed export: '+name)
        owners[name] = amount
    return owners


def audit(before, after, keys, *, expanded=False):
    results = {}
    for key in keys:
        name = LIBRARIES[key] + '.swf'
        try:
            sources = source_owners(before/LIBRARIES[key], after/LIBRARIES[key]) if expanded else None
            results[key] = compare((before / name).read_bytes(), (after / name).read_bytes(),
                                   source_owners=sources)
            if expanded:
                results[key]['sourcePlacements'] = sum(sources.values())
        except ValueError as err:
            raise ValueError(f'{name}: {err}') from err
    return results


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--before', type=Path, required=True)
    parser.add_argument('--stage', type=Path, default=ROOT)
    parser.add_argument('--library', choices=tuple(LIBRARIES), action='append')
    parser.add_argument('--expanded', action='store_true',
                        help='Require XFL owners and allow either side of a positive-radius blur')
    args = parser.parse_args()
    print(json.dumps(audit(args.before, args.stage, args.library or LIBRARIES, expanded=args.expanded), indent=2))
