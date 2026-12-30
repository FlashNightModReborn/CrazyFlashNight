"""Check CS6 media, service cues, and the six player libraries' sound sources.

All checks are read-only by default. Only --prepare-cache (normally invoked by
compile_test.ps1 under the CS6 lease) may align times of verified source pairs.
"""
from __future__ import annotations
import argparse
from collections import Counter
import json
import os
from pathlib import Path
import re
import wave

from tools.skill_catalog.profiles import uncomment
from .layout import LIBRARIES, ROOT, checked
from .xfl import Library, NS, parse, sha


PLAN = Path(__file__).with_name('audio-plan.json')
PACKS = ('武器', '特效', '人物')
# Static locations only. Expressions (including weapon configuration) remain
# visible in the report, but cannot be validated as literal catalogue IDs.
CALL = re.compile(r'(?:_root\s*\.\s*播放音效|(?:soundEffectManager\.playSound|AudioBridge\.playSound|attachSound))\s*\(')
FIELD = re.compile(r'(?<!\w)声音(?:_2)?\s*(?:=(?!=)|:)')
STEP = re.compile(r'(?<!\w)跑步音效\s*\(')
VOICE = re.compile(r'(\w+呐喊_库)\s*=\s*\[([^\]]*)\]')
LITERAL = re.compile(r"""^\s*(?:"([^"\\]*)"|'([^'\\]*)')\s*(?=[,);}\r\n]|$)""")
QUOTES = re.compile(r'''"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*' '''.rstrip())


def plan():
    value = json.loads(PLAN.read_bytes())
    if value.get('schema') != 2:
        raise ValueError('Unknown audio plan')
    return value


def service_cues(policy, key):
    for row in policy['events']:
        if row['library'] == key:
            yield row
    # The existing rifle rack shares its ID with the stance transition.
    rack = policy['reloadRack']
    if rack['library'] == key:
        for site in rack['locations']:
            yield dict(site, sfx=rack['sfx'], existing=not site.get('reload', False))


def cue_script(sound_id, *, reload=False, routed=False):
    # Only the live body may speak. A removed action can still have a queued
    # first-frame script when an interruption replaces man at the same depth.
    if not sound_id or any(c in sound_id for c in '"\\\r\n/'):
        raise ValueError('Invalid cue ID')
    # Reload keys live in a subclip or the original upper-body donor.
    # The acting man check applies only to the independent action clips.
    guard = '!_root.暂停' if reload else '!_root.暂停 && this === _parent.man'
    # AVM1 may equate the outgoing path with its successor during onUnload.
    # Only routed battle skills use the actor's dynamic depth-zero slot.
    if routed:
        if reload:
            raise ValueError('A reload cue cannot be a routed skill')
        guard += ' && this.getDepth() === 0'
    return 'if (' + guard + ') { _root.播放音效("' + sound_id + '"); }'


def file_hash(path, expected):
    if path.resolve() != path or not path.is_file() or sha(path.read_bytes()) != expected:
        raise ValueError('Unreviewed or missing audio input: ' + str(path))


def media_pairs(root, key, policy):
    """Validate *both* sources before deciding if a timestamp is misleading."""
    folder = root / LIBRARIES[key]
    doc = parse((folder/'DOMDocument.xml').read_bytes())
    entries = doc.findall('./{*}media/{*}DOMSoundItem')
    expected = policy['media'].get(key, {})
    if Counter(e.get('name') for e in entries) != Counter(expected.keys()):
        raise ValueError('Review changed DOMSoundItem inventory: ' + key)
    pairs = []
    for item in entries:
        name = item.get('name')
        record = expected[name]
        if (item.get('href') != record['href'] or item.get('soundDataHRef') != record['cache']
                or int(item.get('sampleCount')) != record['samples']
                or (item.get('linkageIdentifier') if item.get('linkageExportForAS') == 'true'
                    else None) != record.get('export')):
            raise ValueError('Media registration changed: ' + name)
        cache = folder / 'bin' / checked(record['cache'])
        local = folder / 'LIBRARY' / checked(record['href'])
        file_hash(cache, record['cacheSHA'])
        if 'donor' in record:
            # The CS6 art library intentionally retains its original cache.
            # Its PCM source lives in things4, not beside the dormant cue.
            if local.exists():
                raise ValueError('Review new local sound source: ' + str(local))
            donor = root / checked(record['donor'])
            file_hash(donor, record['sourceSHA'])
            with wave.open(str(donor),'rb') as stream:
                if stream.getnframes() != record['samples'] or sha(stream.readframes(stream.getnframes())) != record['cacheSHA']:
                    raise ValueError('Donor/cache PCM mismatch: '+name)
            continue
        file_hash(local, record['sourceSHA'])
        pairs.append((local,cache,record))
    return pairs


def ensure_times(pairs, prepare=False):
    """A newer source can cause CS6 to silently change sample rate on publish."""
    pending = []
    for source, cache, record in pairs:
        a, b = source.stat(), cache.stat()
        if a.st_mtime_ns // 10**9 > b.st_mtime_ns // 10**9:
            pending.append((source,cache,record,a,b))
    if prepare:
        for source,cache,record,a,b in pending:
            file_hash(source,record['sourceSHA'])
            file_hash(cache,record['cacheSHA'])
            if (source.stat().st_mtime_ns != a.st_mtime_ns or
                    cache.stat().st_mtime_ns != b.st_mtime_ns):
                raise ValueError('Concurrent media change: '+str(source))
            os.utime(cache, ns=(b.st_atime_ns,a.st_mtime_ns))
            if cache.stat().st_mtime_ns // 10**9 < a.st_mtime_ns // 10**9:
                raise ValueError('Cannot make sound cache current: '+str(cache))
    return [p[0].name for p in pending]


def external_checks(root, policy, required):
    for sound_id in sorted(required):
        spec = policy['external'][sound_id]
        if spec['pack'] not in PACKS or Path(sound_id).name != checked(sound_id):
            raise ValueError('Bad external audio path: ' + sound_id)
        out = root / 'sounds/export' / spec['pack'] / sound_id
        matches = [g for g in PACKS if (root/'sounds/export'/g/sound_id).is_file()]
        if matches != [spec['pack']]:
            raise ValueError('Missing or shadowed sound ID: ' + sound_id)
        file_hash(out,spec['sha256'])
        if 'source' in spec:
            file_hash(root/checked(spec['source']),spec['sha256'])
            with wave.open(str(out),'rb') as stream:
                if not stream.getnframes() or not stream.readframes(1):
                    raise ValueError('Empty external sound: '+sound_id)


def check_cues(root, key, policy):
    # Fast publish path: inspect only the registered cue owners. The full
    # inventory below additionally checks every reachable action and media ID.
    owners = {}
    def frame_scripts(symbol, number):
        if symbol not in owners:
            file = root / LIBRARIES[key] / 'LIBRARY' / checked(symbol+'.xml')
            xml = parse(file.read_bytes())
            if xml.get('name') != symbol:
                raise ValueError('Unexpected sound owner: '+symbol)
            owners[symbol] = xml.findall('.//{*}DOMFrame')
        return [frame for frame in owners[symbol] if int(frame.get('index'))+1==number]

    required = set()
    for row in service_cues(policy, key):
        frames = frame_scripts(row['symbol'], row['frame'])
        sound_id = row['sfx']
        required.add(sound_id)
        expected = ('_root.播放音效("' + sound_id + '");' if row.get('existing') else
                    cue_script(sound_id, reload=row.get('reload', False),
                               routed=row['symbol'].startswith('容器/战技容器/')))
        scripts = [s.text for f in frames for s in f.findall('./{*}Actionscript/{*}script')]
        if any(f.get('soundName') for f in frames) or scripts.count(expected) != 1:
            raise ValueError('Missing, duplicated or mistimed sound: '+str(row))
    for row in policy['repairs']:
        if row['library'] != key:
            continue
        required.add(row['sfx'])
        for n in row['frames']:
            scripts = [uncomment(s.text or '') for f in frame_scripts(row['symbol'],n)
                       for s in f.iter(NS+'script')]
            if sum(s.count('_root.播放音效("'+row['sfx']+'")') for s in scripts) != 1:
                raise ValueError('Check sound repair at frame '+str(n)+' of '+row['symbol'])
    external_checks(root,policy,required)
    return len(required)


def preflight(root, keys, prepare=False):
    policy = plan()
    pairs, counts = [], {}
    for key in keys:
        pairs.extend(media_pairs(root,key,policy))
        counts[key]=check_cues(root,key,policy)
    return dict(external=counts, aligned=prepare, sourceNewer=ensure_times(pairs,prepare))


def script_references(text):
    text=uncomment(text)
    visible=QUOTES.sub(lambda m:' '*len(m[0]),text)
    for match in VOICE.finditer(visible):
        for name in QUOTES.finditer(text,match.start(2),match.end(2)):
            yield 'voice',name[0][1:-1],match[1]
    for kind,pattern in [('script',CALL),('property',FIELD),('step',STEP)]:
        for m in pattern.finditer(visible):
            arg=text[m.end():]
            literal=LITERAL.match(arg)
            yield kind, ((literal[1] if literal[1] is not None else literal[2]) if literal else None), arg.split('\n',1)[0].strip()[:120]


def inventory(root, keys):
    """Keep unreachable and unregistered source cues separate from published use."""
    policy=plan()
    ids={p.name for pack in PACKS for p in (root/'sounds/export'/pack).glob('*') if p.is_file()}
    report=[]
    for key in keys:
        lib=Library(root/LIBRARIES[key])
        public=lib.close(lib.exports)
        placed=lib.close(lib.scene)
        embedded=[]
        def scan(name,node,scope):
            for frame in node.iter(NS+'DOMFrame'):
                sound=frame.get('soundName')
                if sound:
                    n=int(frame.get('index'))+1
                    report.append(dict(library=key,symbol=name,frame=n,scope=scope,kind='timeline',id=sound))
                    if scope=='export':
                        embedded.append((name,n,sound))
            for el in node.iter(NS+'script'):
                for kind,sound,arg in script_references(el.text or ''):
                    frame=next(el.iterancestors(NS+'DOMFrame'),None)
                    n=int(frame.get('index'))+1 if frame is not None else None
                    status='dynamic' if sound is None else 'empty' if not sound else 'found' if sound in ids else 'missing'
                    report.append(dict(library=key,symbol=name,frame=n,scope=scope,kind=kind,
                                       id=sound,status=status,expression=arg))
        for name,asset in lib.symbols.items():
            scope='export' if name in public else 'stage' if name in placed else 'registered'
            if b'soundName=' in asset.raw or b'<script' in asset.raw:
                scan(name,parse(asset.raw),scope)
        scan('[stage]',lib.doc,'stage')
        for f in sorted((lib.path/'LIBRARY').rglob('*.xml')):
            name=f.relative_to(lib.path/'LIBRARY').as_posix()[:-4]
            if name not in lib.symbols:
                scan(name,parse(f.read_bytes()),'unregistered')
        if embedded:
            raise ValueError('Review unexpected timeline sounds: '+key)
        expected = Counter((r['symbol'], r['frame'], r['sfx']) for r in service_cues(policy, key))
        controlled = {r['sfx'] for r in policy['events']} | {policy['reloadRack']['sfx']}
        active = Counter((r['symbol'], r['frame'], r['id']) for r in report
                         if r['library'] == key and r['scope'] == 'export'
                         and r['kind'] == 'script' and r['id'] in controlled)
        if active != expected:
            raise ValueError('Review migrated or duplicated script sounds: '+key)
    return report


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--library',choices=tuple(LIBRARIES))
    parser.add_argument('--stage',type=Path,default=ROOT)
    parser.add_argument('--prepare-cache',action='store_true',help='Align only known byte-identical pairs just before CS6')
    parser.add_argument('--inventory',type=Path,help='Full JSON ledger of registered and dormant cues')
    args=parser.parse_args()
    keys=[args.library] if args.library else list(LIBRARIES)
    stage=args.stage.resolve()
    result=preflight(stage,keys,args.prepare_cache)
    if args.inventory:
        rows=inventory(stage,keys)
        absent=[r for r in rows if r['scope']=='export' and r.get('status')=='missing']
        result.update(locations=len(rows),missingLiteralIds=len(absent),
                      byScope=dict(Counter(r['scope'] for r in rows)),
                      byKind=dict(Counter(r['kind'] for r in rows)),
                      byStatus=dict(Counter(r.get('status','embedded') for r in rows)))
        args.inventory.parent.mkdir(parents=True,exist_ok=True)
        args.inventory.write_text(json.dumps(dict(summary=result,plan=plan(),locations=rows),ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
        if absent:
            raise ValueError('Missing literal sound: '+str(absent[0]))
    print(json.dumps(result,ensure_ascii=False))
