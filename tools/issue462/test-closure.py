#!/usr/bin/env python3
"""Exercise the real closure gate with in-memory negative inputs; write no manifests."""
from contextlib import redirect_stdout
import copy
import hashlib
import io
import json
from pathlib import Path
import runpy
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
GATE = ROOT / 'tools/issue462/check-closure.py'
MANIFEST = ROOT / 'docs/issue-462/publication-closure.json'
PRODUCTION = ROOT / ('scripts/类定义/org/flashNight/arki/unit/UnitComponent/'
                     'Dressup/EquipmentUtil/Sam4SbcCannonController.as')
original_read = Path.read_text
manifest_bytes = MANIFEST.read_bytes()
manifest = json.loads(manifest_bytes)
production_bytes = PRODUCTION.read_bytes()
cases = []


def probe(name, mutate=None, production_suffix='', expected_error=None):
    candidate = copy.deepcopy(manifest)
    if mutate:
        mutate(candidate)

    def read_text(file, *args, **kwargs):
        if file.resolve() == MANIFEST:
            return json.dumps(candidate, ensure_ascii=False)
        value = original_read(file, *args, **kwargs)
        return value + production_suffix if file.resolve() == PRODUCTION else value

    try:
        with patch.object(Path, 'read_text', read_text), redirect_stdout(io.StringIO()):
            runpy.run_path(str(GATE), run_name='__main__')
    except AssertionError as error:
        if expected_error is None or expected_error not in str(error):
            raise
        cases.append({'case': name, 'result': 'rejected', 'reason': str(error)})
    else:
        if expected_error is not None:
            raise AssertionError('real gate accepted negative input: ' + name)
        cases.append({'case': name, 'result': 'accepted'})


probe('unchanged current closure')
for name, mutate, reason in [
    ('missing art', lambda d: d.update(art=[]), 'complete unique Antigravity'),
    ('duplicate art', lambda d: d['art'].append(copy.deepcopy(d['art'][0])), 'complete unique Antigravity'),
    ('wrong art output', lambda d: d['art'][0].update(output='flashswf/arts/things0.swf'), 'complete unique Antigravity'),
    ('wrong changed symbol', lambda d: d['art'][0].update(changedSymbol=d['art'][0]['xfl']), 'complete unique Antigravity'),
    ('missing art generator', lambda d: d['art'][0].pop('generator'), 'complete unique Antigravity'),
    ('missing module', lambda d: d['modules'].pop(), 'exactly the three canonical modules'),
    ('duplicate module', lambda d: d['modules'].append(copy.deepcopy(d['modules'][0])), 'exactly the three canonical modules'),
    ('wrong module output', lambda d: d['modules'][0].update(output='scripts/asLoaderLogic.swf'), 'publication matches canonical module catalog'),
    ('wrong publish entry', lambda d: d['modules'][0].update(entry='scripts/compile_test.ps1'), 'publication matches canonical module catalog'),
    ('missing data', lambda d: d.update(data=[]), 'unique changed ray data source'),
    ('duplicate data', lambda d: d['data'].append(d['data'][0]), 'unique changed ray data source'),
    ('wrong data', lambda d: d.update(data=['data/items/武器_长枪_发射器.xml']), 'unique changed ray data source'),
    ('missing retired dependency', lambda d: d.update(retired=[]), 'unique retired sound dependency'),
    ('duplicate retired dependency', lambda d: d['retired'].append(d['retired'][0]), 'unique retired sound dependency'),
    ('fake consumer directory', lambda d: d['unchangedConsumers'].append({'path': 'does-not-exist-cfn462-review/'}), 'unchanged consumer has real tracked files'),
    ('duplicate consumer', lambda d: d['unchangedConsumers'].append(copy.deepcopy(d['unchangedConsumers'][0])), 'unchanged consumer identities are unique'),
    ('non-atomic acceptance', lambda d: d.update(atomicAcceptance=False), 'one atomic candidate set'),
    ('false native proof', lambda d: d.update(nativeExecuted=True), 'source delivery never masquerades as native publication'),
]:
    probe(name, mutate, expected_error=reason)
probe('direct ImpactStateHandler patch', production_suffix='\nImpactStateHandler.handleImpactState = function() {};\n',
      expected_error='no persistent diagnostics/global patch or root driver')
if MANIFEST.read_bytes() != manifest_bytes or PRODUCTION.read_bytes() != production_bytes:
    raise AssertionError('negative controls mutated repository inputs')
print(json.dumps({'suite': 'issue462-publication-closure-negative-controls', 'passed': True,
                  'checks': len(cases), 'cases': cases, 'nativeExecuted': False,
                  'manifestSha256': hashlib.sha256(manifest_bytes).hexdigest(),
                  'gateSha256': hashlib.sha256(GATE.read_bytes()).hexdigest()}, ensure_ascii=False, indent=2))
