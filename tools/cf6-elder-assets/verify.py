"""Read-only registration, native identity and published RSL verification."""
from pathlib import Path
import argparse
import json
import struct
import subprocess
import sys
import zlib
from lxml import etree as E
import build


def linkage_records(path):
    raw = path.read_bytes()
    if raw[:3] not in (b'CWS', b'FWS'):
        raise ValueError('Expected AVM1 Flash SWF: ' + str(path))
    body = zlib.decompress(raw[8:]) if raw[:3] == b'CWS' else raw[8:]
    if len(body) + 8 != struct.unpack_from('<I', raw, 4)[0]:
        raise ValueError('SWF length mismatch')
    pos = (5 + (body[0] >> 3) * 4 + 7) // 8 + 4
    exports, imports = [], []
    while pos + 2 <= len(body):
        header = struct.unpack_from('<H', body, pos)[0]
        pos += 2
        code, size = header >> 6, header & 63
        if size == 63:
            size = struct.unpack_from('<I', body, pos)[0]
            pos += 4
        payload = body[pos:pos + size]
        if len(payload) != size:
            raise ValueError('Truncated SWF tag')
        pos += size
        if code == 0:
            return exports, imports
        if code not in (56, 57, 71):
            continue
        offset, url = 0, None
        if code != 56:
            end = payload.index(0)
            url = payload[:end].decode('utf8')
            offset = end + 1 + (2 if code == 71 else 0)
        count = struct.unpack_from('<H', payload, offset)[0]
        offset += 2
        names = []
        for _ in range(count):
            offset += 2
            end = payload.index(0, offset)
            names.append(payload[offset:end].decode('utf8'))
            offset = end + 1
        if offset != len(payload):
            raise ValueError('Invalid RSL record length')
        if code == 56:
            exports.extend(names)
        else:
            imports.append({'url': url, 'names': names})
    raise ValueError('SWF End tag missing')


def check_beam_optics():
    lib=build.OWNER/'LIBRARY'/'Codex'/'老头'
    for name in ('重束/能量环','重束/原稿蓄力'):
        doc=E.parse(str(lib/(name+'.xml')))
        rings=doc.xpath('//x:DOMSymbolInstance[@libraryItemName="Codex/老头/特效/元件 6"]/x:matrix/x:Matrix',namespaces=build.NS)
        assert rings, name
        for m in rings:
            a,b,c,d,tx,ty=(float(m.get(k,default)) for k,default in zip(('a','b','c','d','tx','ty'),(1,0,0,1,0,0)))
            assert max(abs((a+c)*50.5+tx),abs((b+d)*50.5+ty))<.06, name+' lost the painted ring centre'
    arc=E.parse(str(lib/'重束/炮臂电流.xml'))
    phases=arc.xpath('//x:DOMSymbolInstance[@loop="single frame"]/@firstFrame',namespaces=build.NS)
    assert list(map(int,phases))==list(range(6)), 'Electric animation lost a native exposure'
    shaft=E.parse(str(lib/'重束/同轴光带.xml'))
    grad=shaft.find('.//x:LinearGradient',build.NS)
    assert [float(s.get('ratio')) for s in grad.findall('x:GradientEntry',build.NS)]==[0,.5,1]
    assert float(grad.find('x:matrix/x:Matrix',build.NS).get('ty','0'))==0
    for layers in json.loads((build.HERE/'beam-art/burst.json').read_text('utf8')):
        for color,alpha,rings in layers:
            points={(x,y) for ring in rings for x,y in ring}
            assert all((x,-y) in points for x,y in points), 'Off-axis release contour: '+color
    ray=E.parse(str(lib/'特效/重束光柱容器.xml'))
    tail=ray.xpath('//x:DOMFrame[number(@index)>=5]',namespaces=build.NS)
    assert len(tail)==10, 'Incomplete heavy-beam release'
    for frame in tail:
        shapes=frame.findall('x:elements/x:DOMShape',build.NS)
        assert shapes and all(s.get('isDrawingObject')=='true' for s in shapes), 'Unisolated optical paint in '+frame.get('index')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--runtime-root', type=Path, default=build.ROOT,
        help='Owned frozen combat checkout; the tested Elder SWF must match the editable source checkout')
    args = parser.parse_args()
    manifest = build.HERE/'native-manifest.json'
    manifest_hash = build.sha(manifest)
    build.check()
    check_beam_optics()
    document = E.parse(str(build.OWNER/'DOMDocument.xml'))
    for include in document.findall('x:symbols/x:Include',build.NS):
        symbol = E.parse(str(build.OWNER/'LIBRARY'/include.get('href'))).getroot()
        assert include.get('itemID') == symbol.get('itemID'), 'Include identity mismatch: '+include.get('href')
    subprocess.run([sys.executable, '-X', 'utf8', '-B', str(build.HERE / 'balance.py')], check=True)
    relative = 'flashswf/arts/new/' + build.ANCHOR + '.swf'
    swf = build.ROOT / relative
    verified_hash = build.sha(swf)
    exports, imports = linkage_records(swf)
    expected = {*build.LINKS.values(), build.SHELL_LINKAGE, build.ANCHOR}
    if set(exports) != expected or len(exports) != len(expected):
        raise ValueError('Unexpected exported symbols: ' + repr(exports))
    assert not imports, 'Independent Elder library unexpectedly imports another RSL'
    _, shared = linkage_records(build.ROOT / 'flashswf/arts/things-new.swf')
    matching = [r for r in shared if build.ANCHOR in r['names']]
    assert len(matching) == 1 and matching[0]['url'] == relative
    source_map = E.parse(str(build.ROOT / 'data/items/asset_source_map.xml')).getroot()
    matching = [r for r in source_map if r.get('id') in build.LINKS.values()]
    assert len(matching) == 2 and all(r.get('swf') == relative for r in matching)
    with build.fla_reader.read_fla((build.ROOT / 'flashswf/arts/things-new.fla').read_bytes()) as archive:
        declaration = E.fromstring(archive.read('LIBRARY/' + build.ANCHOR + '.xml'))
        assert declaration.get('linkageImportForRS') == 'true'
        assert declaration.get('linkageURL') == relative
        entry = E.fromstring(archive.read('LIBRARY/things-new.xml'))
        instances = entry.findall('.//x:DOMFrame[@index="3"]//x:DOMSymbolInstance', build.NS)
        assert sum(r.get('libraryItemName') == build.ANCHOR for r in instances) == 1
    for path in [build.HERE / 'ElderAI.as', build.HERE/'ElderBeam.as', build.HERE/'ElderTransform.as', build.ROOT / 'scripts/类定义/org/flashNight/arki/unit/Action/Melee/Cf6ElderAssetTest.as']:
        assert path.read_bytes().startswith(b'\xef\xbb\xbf'), 'AS2 file must retain UTF-8 BOM: ' + str(path)
    scanner = build.module('manman_swfscan', build.ROOT / 'tools/swf-audit/swfscan.py')
    pixels = scanner.scan(swf)
    assert pixels['bitmaps'] == 0 and pixels['shapes'] > 0
    surface = build.module('cf6_swf_surface', build.ROOT/'tools/cf6-headbot-assets/swf_surface.py')
    bodies = surface.verify(swf, scanner, build.OWNER/'LIBRARY'/build.PREFIX, list(build.LINKS.values()))
    runtime_root = args.runtime_root.resolve()
    if runtime_root != build.ROOT and build.sha(runtime_root / relative) != verified_hash:
        raise ValueError('Frozen combat asset differs from the source checkout')
    subprocess.run(['node', str(build.ROOT / 'tools/audit-as2-class-embedding.js'), '--root', str(runtime_root),
        '--swf', relative], cwd=build.ROOT, check=True)
    if build.sha(swf) != verified_hash or build.sha(manifest) != manifest_hash:
        raise ValueError('SWF or source receipt changed during verification')
    print(json.dumps({'ok': True, 'sourceSwf': relative, 'sha256': verified_hash,
        'firstFrameBodies': bodies, 'sourceManifestSha256': manifest_hash,
        'comparedSeparateRuntimeRoot': runtime_root != build.ROOT,
        'bytes': pixels['bytes'], 'shapes': pixels['shapes'], 'sprites': pixels['sprites'],
        'bitmaps': pixels['bitmaps'], 'exports': exports, 'sharedImport': matching[0].get('swf'),
        'runtimeOwnershipRoot': str(runtime_root)}, ensure_ascii=False))


if __name__ == '__main__':
    if hasattr(sys.stdout, 'reconfigure'):
        sys.stdout.reconfigure(encoding='utf8')
    main()
