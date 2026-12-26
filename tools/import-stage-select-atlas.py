"""Import the reviewed city miniatures into local Web assets, or verify the shipped set offline."""
import argparse
import gzip
import hashlib
import json
from pathlib import Path
import re
import struct

ROOT = Path(__file__).resolve().parents[1] / 'launcher/web/assets/stage-diorama/atlas'
PNG = ('fieldB.png', 'fieldF.png', 'paving.png')


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def models(doc):
    require(len(doc['cameras']) == 56 and set(doc['scenes']) == set('BDIF'), 'expected 56 locations and four regions')
    ids = set(doc['cameras'])
    require(set(doc['routes']) <= ids and set(doc['entry']) <= ids, 'unknown camera')
    for group in doc['scenes'].values():
        for obj in group:
            require(set(obj['ids']) <= ids, obj['id'])
            yield obj
            if 'overview' in obj:
                yield obj['overview']
    for entries in doc['routes'].values():
        require(len({e['id'] for e in entries}) == len(entries), 'duplicate observation')
        for entry in entries:
            require(not entry.get('archive') and not entry.get('outside'), entry['id'])
            if 'model' in entry:
                yield entry['model']


def references(doc):
    files = {}
    for record in models(doc):
        path = record['file']
        require(re.fullmatch(r'(artwork|interiors|overview)/[\w.-]+\.glb', path), path)
        require(files.setdefault(path, record['sha']) == record['sha'], path)
    return files


def check_glb(path, payload, digest, size):
    data = gzip.decompress(payload)
    require(len(data) == size and data[:12] == struct.pack('<4sII', b'glTF', 2, size), path)
    require(sha(data) == digest, 'digest mismatch ' + path)


def publish(source):
    doc = json.loads((source / 'manifest.json').read_text('utf8'))
    require(doc['version'] == 7, 'expected seventh artwork package')
    # Archive views include alternate or unreleased scenes. Never publish them to the game.
    for entries in doc['routes'].values():
        entries[:] = [e for e in entries if not e.get('archive') and not e.get('outside')]
    files = references(doc)
    doc['mapIds'] = {k: v for k, v in doc['mapIds'].items() if k in files}
    resources = json.loads((source / 'resources.json').read_text('utf8'))
    pack = (source / 'models.pack').read_bytes()
    doc['transport'] = {}
    output = {}
    for path, digest in sorted(files.items()):
        spec = resources[path]
        chunks = [pack[p:p+n] for p, n in spec['parts']]
        payload = (bytes.fromhex('1f8b08000000000000ff') + b''.join(chunks) +
                   struct.pack('<2sII', b'\x03\x00', spec['crc'], spec['n']))
        check_glb(path, payload, digest, spec['n'])
        output[path + '.gz'] = payload
        doc['transport'][path] = dict(bytes=len(payload), decoded=spec['n'], sha256=sha(payload))
    doc['images'] = {}
    for path in PNG:
        output[path] = (source / path).read_bytes()
        doc['images'][path] = sha(output[path])
    output['manifest.json'] = (json.dumps(doc, ensure_ascii=False, indent=2) + '\n').encode()
    for name, data in output.items():
        dest = ROOT / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        if not dest.exists() or dest.read_bytes() != data:
            dest.write_bytes(data)


def audit():
    doc = json.loads((ROOT / 'manifest.json').read_text('utf8'))
    files = references(doc)
    require(set(files) == set(doc['transport']), 'transport inventory')
    expected = {k + '.gz' for k in files} | set(PNG) | {'manifest.json'}
    actual = {p.relative_to(ROOT).as_posix() for p in ROOT.rglob('*') if p.is_file()}
    require(expected == actual, 'unreferenced or missing: ' + str(expected ^ actual))
    for path in PNG:
        require(sha((ROOT / path).read_bytes()) == doc['images'][path], path)
    for path, digest in files.items():
        spec = doc['transport'][path]
        payload = (ROOT / (path + '.gz')).read_bytes()
        require(len(payload) == spec['bytes'] and sha(payload) == spec['sha256'], path)
        check_glb(path, payload, digest, spec['decoded'])
    views = [v for entries in doc['routes'].values() for v in entries]
    print(json.dumps(dict(regions=len(doc['scenes']), locations=len(doc['cameras']), views=len(views),
                          after=sum(bool(v.get('after')) for v in views), models=len(files),
                          totalBytes=sum((ROOT / f).stat().st_size for f in expected),
                          largestBytes=max((ROOT / f).stat().st_size for f in expected))))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument('--source', type=Path, help='reviewed directory containing models.pack and resources.json')
    group.add_argument('--check', action='store_true', help='audit the game assets without the artwork source')
    options = parser.parse_args()
    if options.source:
        publish(options.source)
    audit()
