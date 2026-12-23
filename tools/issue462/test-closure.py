#!/usr/bin/env python3
"""Current engineering negatives and legal author edits; never rewrite receipts.

The old #462 metadata file is deliberately not a current publication input.
Its eighteen publication-risk controls are retained against the current schema;
retired[] becomes the single legacyAudio identity, art fields use owner/profile.
"""
from contextlib import redirect_stdout
import copy
import hashlib
import io
import json
from pathlib import Path
import re
import runpy
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
GATE = ROOT / 'tools/issue462/check-closure.py'
MANIFEST = ROOT / 'docs/issue-541/publication-closure.json'
CASES = ROOT / 'data/items/bullets_cases.xml'
PRODUCTION = ROOT / ('scripts/类定义/org/flashNight/arki/unit/UnitComponent/'
                     'Dressup/EquipmentUtil/Sam4SbcCannonController.as')
original_read = Path.read_text
manifest_bytes = MANIFEST.read_bytes()
manifest = json.loads(manifest_bytes)
production_bytes = PRODUCTION.read_bytes()
cases = []


def probe(name, mutate=None, production_suffix='', expected_error=None, content_edit=None):
    candidate = copy.deepcopy(manifest)
    if mutate:
        mutate(candidate)

    def read_text(file, *args, **kwargs):
        if file.resolve() == MANIFEST:
            return json.dumps(candidate, ensure_ascii=False)
        value = original_read(file, *args, **kwargs)
        if file.resolve() == CASES and content_edit:
            value = content_edit(value)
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


def legal_name_edit(text):
    # Prefer the old false-positive subject while it exists. Its internal ID is
    # not a SAM dependency: renaming/removing that unrelated entry is also legal.
    match = re.search(r'<bullet>\s*<name>次级穿刺子弹</name>.*?</bullet>', text, re.S)
    start, end = match.span() if match else (0, len(text))
    block, count = re.subn(r'(<displayname>)([^<]*)(</displayname>)',
                          lambda m: m[1]+m[2]+'（作者变体）'+m[3], text[start:end], count=1)
    assert count == 1, 'positive control needs one editable displayname'
    return text[:start]+block+text[end:]


def ray_edit(text, field, value):
    start = text.index('<name>XL2死亡激光射线</name>')
    end = text.index('</bullet>', start)
    block, count = re.subn('<'+field+r'>[^<]*</'+field+'>',
                          '<'+field+'>'+value+'</'+field+'>', text[start:end], count=1)
    assert count == 1, 'ray field exists: '+field
    return text[:start]+block+text[end:]


probe('unchanged current engineering relationships')
probe('legal unrelated projectile displayname edit', content_edit=legal_name_edit)
for color, width in [('0x000000', '2'), ('0xFFFFFF', '3')]:
    probe('legal fallback color '+color+' thickness '+width, content_edit=lambda text, color=color, width=width:
          ray_edit(ray_edit(text, 'primaryColor', color), 'thickness', width))
probe('legal additional tracked source data', lambda d: d['data'].append('data/items/bullets_cases.xml'))
for name, mutate, reason in [
    ('missing art', lambda d: d.update(art=[]), 'complete unique Antigravity'),
    ('duplicate art', lambda d: d['art'].append(copy.deepcopy(d['art'][0])), 'complete unique Antigravity'),
    ('wrong art output', lambda d: d['art'][0].update(output='flashswf/arts/things0.swf'), 'complete unique Antigravity'),
    ('wrong editable XFL', lambda d: d['art'][0].update(xfl=d['art'][0]['output']), 'complete unique Antigravity'),
    ('missing art generator', lambda d: d['art'][0].update(sourceTools=[]), 'complete unique Antigravity'),
    ('missing module', lambda d: d['modules'].pop(), 'exactly the three canonical modules'),
    ('duplicate module', lambda d: d['modules'].append(copy.deepcopy(d['modules'][0])), 'exactly the three canonical modules'),
    ('wrong module output', lambda d: d['modules'][0].update(output='scripts/asLoaderLogic.swf'), 'publication matches canonical module catalog'),
    ('wrong publish entry', lambda d: d['modules'][0].update(entry='scripts/compile_test.ps1'), 'publication matches canonical module catalog'),
    ('missing current source map', lambda d: d.update(data=[]), 'unique real current asset-map data sources'),
    ('duplicate data', lambda d: d['data'].append(d['data'][0]), 'unique real current asset-map data sources'),
    ('wrong source map', lambda d: d.update(data=['data/items/武器_长枪_发射器.xml']), 'unique real current asset-map data sources'),
    ('missing retired dependency', lambda d: d['legacyAudio'].pop('path'), 'identifies the retired sound dependency'),
    ('duplicate retired identity instead of single carrier', lambda d: d.update(legacyAudio=[d['legacyAudio'],d['legacyAudio']]), 'identifies the retired sound dependency'),
    ('fake consumer directory', lambda d: d['unchangedReviewed'].append('does-not-exist-cfn462-review/'), 'unchanged consumer has real tracked files'),
    ('duplicate consumer', lambda d: d['unchangedReviewed'].append(d['unchangedReviewed'][0]), 'unchanged consumer identities are unique'),
    ('non-atomic acceptance', lambda d: d.update(atomicAcceptance=False), 'one atomic candidate set'),
    ('false native proof', lambda d: d.update(nativeStatus='PASS'), 'source delivery never masquerades as native publication'),
]:
    probe(name, mutate, expected_error=reason)
probe('direct ImpactStateHandler patch', production_suffix='\nImpactStateHandler.handleImpactState = function() {};\n',
      expected_error='no persistent diagnostics/global patch or root driver')
for width in ('0', 'NaN'):
    probe('undrawable fallback width '+width, expected_error='fallback has drawable',
          content_edit=lambda text, width=width: ray_edit(text, 'thickness', width))
if MANIFEST.read_bytes() != manifest_bytes or PRODUCTION.read_bytes() != production_bytes:
    raise AssertionError('negative controls mutated repository inputs')
print(json.dumps({'suite': 'issue462-publication-closure-negative-controls', 'passed': True,
                  'checks': len(cases), 'cases': cases, 'nativeExecuted': False,
                  'classification': 'current engineering relationships + legal author variations',
                  'manifestSha256': hashlib.sha256(manifest_bytes).hexdigest(),
                  'gateSha256': hashlib.sha256(GATE.read_bytes()).hexdigest()}, ensure_ascii=False, indent=2))
