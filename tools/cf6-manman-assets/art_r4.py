"""Build the executioner's R4 art on the shared CF6 rig, retaining the R2 archive."""
from pathlib import Path
import argparse
import json

from lxml import etree as E

import build

ART = build.ARCHIVE.with_name('CF6蛮蛮-R4')
PARTS = build.PREFIX + '分件/'
MANIFEST = build.HERE / 'native-manifest.json'


def art_inputs():
    paths = [Path(__file__).resolve(), *(ART / 'parts' / f'{n}.svg' for n in build.PART_MAP.values())]
    return [{'path': p.relative_to(build.ROOT).as_posix(), 'sha256': build.sha(p)} for p in paths]


def drawings():
    if {p.name for p in (ART / 'parts').glob('*.svg')} != {f'{n}.svg' for n in build.PART_MAP.values()}:
        raise ValueError('Expected the twelve registered R4 parts')
    result = {}
    for cid in build.PART_MAP.values():
        name = PARTS + str(cid)
        path = ART / 'parts' / f'{cid}.svg'
        original = build.ARCHIVE / 'parts' / path.name
        if E.parse(str(path)).getroot().get('viewBox') != E.parse(str(original)).getroot().get('viewBox'):
            raise ValueError(f'Registration changed for {cid}')
        parts, stats = build.vector.NativePart(path, name, (0, 0)).build()
        if set(parts) != {name} or stats['masks'] or not stats['shapes']:
            raise ValueError(f'Expected one unmasked drawing for {cid}')
        result.update(parts)
    return result


def import_art():
    build.native.guard_overwrite_allowed(False)
    previous = json.loads(MANIFEST.read_text('utf8')) if MANIFEST.exists() else {}
    generated, root_name, donor = build.build_symbols()
    # All action, audio and death effects follow the shared R2 generator. Only
    # replace its part subtree. Verify obsolete helpers against the regenerated
    # R2 drawings as well as the previous workspace receipt before removal.
    old = {key: generated.pop(key) for key in list(generated) if key.startswith(PARTS)}
    generated.update(drawings())
    expected = {'LIBRARY/' + name + '.xml' for name in (*generated, build.ANCHOR)}
    retired = {row['path'] for row in previous.get('outputs', [])} - expected
    masks = {'LIBRARY/' + key + '.xml': tree for key, tree in old.items() if '-遮罩' in key}
    if retired and retired != set(masks):
        raise ValueError('Unexpected change to the R2 helper set')
    for rel in retired:
        if (build.OWNER / rel).read_bytes() != build.native.xml_bytes(masks[rel]):
            raise ValueError('Cannot retire modified R2 helper ' + rel)
    audio = build.audio.apply(generated, build.OWNER, build.native.make_sparse_layer)
    build.native.guard_overwrite_allowed(False)
    outputs = build.write_workspace(generated, root_name)
    for rel in sorted(retired):
        (build.OWNER / rel).unlink()
    manifest = {
        'schema': build.native.MANIFEST_SCHEMA, 'owner': build.OWNER.relative_to(build.ROOT).as_posix(),
        'approvedInput': build.ARCHIVE.relative_to(build.ROOT).as_posix(),
        'artInput': ART.relative_to(build.ROOT).as_posix(), 'artInputs': art_inputs(),
        'nativeSymbolCount': len(outputs), 'buildInputs': build.build_inputs(),
        'donor': {'path': build.DONOR.relative_to(build.ROOT).as_posix(), 'sha256': build.sha(build.DONOR),
                  'members': donor},
        'outputs': outputs,
        'projectFiles': [{'path': file, 'sha256': build.sha(build.OWNER / file),
                          'bytes': (build.OWNER / file).stat().st_size} for file in build.native.PROJECT_FILES],
        'audio': audio,
    }
    MANIFEST.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf8', newline='\n')


def check():
    build.check()
    manifest = json.loads(MANIFEST.read_text('utf8'))
    if (manifest.get('artInput') != ART.relative_to(build.ROOT).as_posix()
            or manifest.get('artInputs') != art_inputs()):
        raise ValueError('R4 art recipe changed, regenerate with art_r4.py --import-approved')
    parts = drawings()
    files = {row['path'] for row in manifest['outputs']}
    includes = E.parse(str(build.OWNER / 'DOMDocument.xml')).findall('x:symbols/x:Include', build.NS)
    if files != {'LIBRARY/' + item.get('href') for item in includes}:
        raise ValueError('Library Include mismatch')
    if {p for p in files if p.startswith('LIBRARY/' + PARTS)} != {'LIBRARY/' + n + '.xml' for n in parts}:
        raise ValueError('Unexpected part helpers')
    for name, tree in parts.items():
        if (build.OWNER / 'LIBRARY' / (name + '.xml')).read_bytes() != build.native.xml_bytes(tree):
            raise ValueError('Drawing does not match the R4 source: ' + name)
    print('R4: all twelve registered drawings match; no part masks')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--import-approved', action='store_true')
    mode.add_argument('--check', action='store_true')
    args = parser.parse_args()
    if args.import_approved:
        import_art()
    check()
