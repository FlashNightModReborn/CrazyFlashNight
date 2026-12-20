#!/usr/bin/env python3
"""Recheck the two reviewed counter-donor paths without publishing any SWF.

Manman is rebuilt in a temporary directory and every output must match before
its donor receipt can be refreshed. Amon's current author contains subsequent
hand-edited content; only its regenerated counter scripts are checked here.
"""
from pathlib import Path
import argparse
import hashlib
import importlib.util
import json
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[2]


def load(name, relative):
    spec = importlib.util.spec_from_file_location(name, ROOT / relative)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def verify_amon():
    builder = load('cfn451_amon', 'tools/amon-assets/build.py')
    audit = load('cfn451_counters', 'tools/cfn-451-452/audit-wave-counter-assets.py')
    symbols = {}
    for source in builder.SOURCES:
        generated, _ = builder.load_symbols(source)
        symbols.update(generated)
    builder.paint(symbols)
    builder.apply_heads(symbols)
    builder.apply_parts(symbols)
    bridge_calls = 0
    for name, root in symbols.items():
        for script in root.iter(audit.Q + 'script'):
            text = script.text or ''
            if audit.COUNTER.search(audit.mask(text)):
                raise ValueError('Raw counter revived by Amon donor: ' + name)
            bridge_calls += text.count(audit.BRIDGE)
    return {'generated_symbols': len(symbols), 'raw_counter_writes': 0,
            'bridge_calls': bridge_calls, 'production_art_written': 0,
            'scope': 'Counter scripts only; full regenerated art is not the authority for subsequent hand-edited Amon content'}


def verify_manman(refresh):
    builder = load('cfn451_manman', 'tools/cf6-manman-assets/build.py')
    owner = builder.OWNER
    manifest_path = builder.HERE / 'native-manifest.json'
    manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    generated, root_name, donor = builder.build_symbols()
    previous = sys.modules.get('build')
    sys.modules['build'] = builder
    try:
        art = load('cfn451_manman_r4', 'tools/cf6-manman-assets/art_r4.py')
    finally:
        if previous is None:
            del sys.modules['build']
        else:
            sys.modules['build'] = previous
    if manifest['artInputs'] != art.art_inputs():
        raise ValueError('Unreviewed R4 input drift')
    generated = {k: v for k, v in generated.items() if not k.startswith(art.PARTS)}
    generated.update(art.drawings())
    audio = builder.audio.apply(generated, owner, builder.native.make_sparse_layer)
    if audio != manifest['audio'] or builder.build_inputs() != manifest['buildInputs']:
        raise ValueError('Unreviewed audio/generator input drift')
    with tempfile.TemporaryDirectory(prefix='cfn451-manman-') as temporary:
        builder.OWNER = Path(temporary) / builder.ANCHOR
        try:
            builder.write_workspace(generated, root_name)
            produced = sorted(p.relative_to(builder.OWNER) for p in builder.OWNER.rglob('*') if p.is_file())
            expected = {Path(row['path']) for row in manifest['outputs'] + manifest['projectFiles']}
            if set(produced) != expected:
                raise ValueError('Generated Manman membership differs from current receipt')
            for relative in produced:
                if (builder.OWNER / relative).read_bytes() != (owner / relative).read_bytes():
                    raise ValueError('Manman generation mismatch: ' + str(relative))
        finally:
            builder.OWNER = owner
    if refresh:
        # All output bytes and all non-donor inputs were verified above.
        manifest['donor']['sha256'] = builder.sha(builder.DONOR)
        manifest['donor']['members'] = donor
        manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n',
                                 encoding='utf-8', newline='\n')
    builder.check()
    art.check()
    return {'source_rebuilt_and_byte_matched': len(produced), 'production_art_written': 0,
            'donor_members': len(donor), 'receipt_refreshed': refresh,
            'receipt_sha256': hashlib.sha256(manifest_path.read_bytes()).hexdigest(),
            'donor_sha256': builder.sha(builder.DONOR)}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--refresh-manman-receipt', action='store_true')
    args = parser.parse_args()
    result = {'schema': 'cfn451.counter-donors.v1', 'native_compiled': False,
              'amon': verify_amon(), 'manman': verify_manman(args.refresh_manman_receipt)}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(result, ensure_ascii=False))
