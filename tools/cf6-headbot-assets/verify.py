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


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--runtime-root', type=Path, default=build.ROOT,
        help='Owned frozen combat checkout; the tested Headbot SWF must match the editable source checkout')
    args = parser.parse_args()
    manifest = build.HERE/'native-manifest.json'
    manifest_hash = build.sha(manifest)
    build.check()
    subprocess.run([sys.executable, '-X', 'utf8', '-B', str(build.HERE / 'balance.py')], check=True)
    relative = 'flashswf/arts/new/' + build.ANCHOR + '.swf'
    swf = build.ROOT / relative
    verified_hash = build.sha(swf)
    exports, imports = linkage_records(swf)
    expected = {build.LINKAGE, build.SHELL_LINKAGE, build.ANCHOR}
    if set(exports) != expected or len(exports) != len(expected):
        raise ValueError('Unexpected exported symbols: ' + repr(exports))
    assert not imports, 'Independent Headbot library unexpectedly imports another RSL'
    _, shared = linkage_records(build.ROOT / 'flashswf/arts/things-new.swf')
    matching = [r for r in shared if build.ANCHOR in r['names']]
    assert len(matching) == 1 and matching[0]['url'] == relative
    source_map = E.parse(str(build.ROOT / 'data/items/asset_source_map.xml')).getroot()
    matching = [r for r in source_map if r.get('id') == build.LINKAGE]
    assert len(matching) == 1 and matching[0].get('swf') == relative
    assert build.shared_mount_present(), 'Missing headbot shared-library import'
    for path in [build.HERE / 'HeadbotAI.as', build.ROOT / 'scripts/类定义/org/flashNight/arki/unit/Action/Melee/Cf6HeadbotAssetTest.as']:
        assert path.read_bytes().startswith(b'\xef\xbb\xbf'), 'AS2 file must retain UTF-8 BOM: ' + str(path)
    scanner = build.module('manman_swfscan', build.ROOT / 'tools/swf-audit/swfscan.py')
    pixels = scanner.scan(swf)
    assert pixels['bitmaps'] == 0 and pixels['shapes'] > 0
    surface = build.module('cf6_swf_surface', build.ROOT/'tools/cf6-headbot-assets/swf_surface.py')
    bodies = surface.verify(swf, scanner, build.OWNER/'LIBRARY'/build.PREFIX, [build.LINKAGE])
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
