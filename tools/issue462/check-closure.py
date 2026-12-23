#!/usr/bin/env python3
"""Current engineering relationships plus self-contained historical bookkeeping.

The #462 receipt is an immutable observation, not today's publication recipe.
Current source relationships use #541's manifest/catalog/assembly. No current
gameplay value, author matrix or compiled artifact hash is compared with #462.
The full live consumer scan runs once in #541/source-closure.py, not here and in
every inexpensive negative control.
"""
import json
import math
from pathlib import Path, PurePosixPath
import re
import runpy
import subprocess
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]
ASSEMBLY_PATH = 'tools/sam4-weapons-assets/assembly.json'
BULLET_CASES_PATH = 'data/items/bullets_cases.xml'
RETIRED_SOUND = 'sounds/cfx/charge.swf'
ASSET_MAP_PATH = 'data/items/asset_source_map.xml'
MODULE_PUBLISHER = 'scripts/publish-asloader-modules.ps1'
count = 0


def check(condition, description):
    global count
    if not condition:
        raise AssertionError(description)
    count += 1


def read(relative):
    return (ROOT / relative).read_text(encoding='utf-8-sig')


history = json.loads(read('docs/issue-462/evidence/history.json'))
decisions = json.loads(read('docs/issue-462/behavior-decisions.json'))
catalog = json.loads(read('tools/asloader-modules.json'))
closure = json.loads(read('docs/issue-541/publication-closure.json'))
assembly = json.loads(read(ASSEMBLY_PATH))
path_helpers = runpy.run_path(str(ROOT / 'tools/issue541/asset_paths.py'))
relative_name = path_helpers['relative_name']
published_output = path_helpers['published_output']
check(history['baseline'] == decisions['baseline'], 'one historical decision baseline')
check(closure['atomicAcceptance'] is True, 'publication accepts one atomic candidate set')
historical_methods = sum(len(c['methods']) for c in history['inventory'])
check(historical_methods == decisions['methodCount'], 'historical method inventory is self-consistent')
for old in history['inventory']:
    mapped = [method for group in decisions['groups'] if group['legacyClass'] == old['name']
              for method in group['methods']]
    check(len(mapped) == len(set(mapped)) and set(mapped) == {m['name'] for m in old['methods']},
          'exact nonoverlapping decision coverage: ' + old['name'])
    check(not (ROOT / old['path']).exists(), 'no same-name legacy source shell: ' + old['name'])

active = ['tools/asloader-modules.json', 'scripts/asLoaderModuleRoots/boot.as',
          'scripts/asLoaderModuleRoots/shared.as', 'scripts/asLoaderModuleRoots/resident.as',
          'scripts/asLoader/asLoader_exclude.xml', 'scripts/asLoaderShared/asLoaderShared_exclude.xml',
          'scripts/asLoaderBootstrap/asLoaderBootstrap_exclude.xml']
for relative in active:
    check(not re.search(r'\bCfx(?:Boot|SalvoPatch|A24Patch|Xl2Patch|RocketTrailPatch|BeamLightningPatch|SbcPatch|SbcDiag)\b',
                        read(relative)), 'no retired production ownership: ' + relative)
module_names = [row['name'] for row in closure['modules']]
canonical_modules = {name for name, row in catalog.items()
                     if isinstance(row, dict) and 'classes' in row and 'xfl' in row and 'swf' in row}
check(len(module_names) == len(set(module_names)) == 3 and set(module_names) == canonical_modules,
      'publication has exactly the three canonical modules without duplicates')
for owner in sorted(canonical_modules):
    folder = ROOT / 'tmp/asloader-modules' / owner / 'types'
    retired_names = {item['name'] for item in history['inventory']}
    check(not folder.exists() or not [p for p in folder.glob('*.as') if p.stem in retired_names],
          'no dead compile-path mirrors: ' + owner)
    row = next(x for x in closure['modules'] if x['name'] == owner)
    check(relative_name(row['xfl']) == relative_name(catalog[owner]['xfl'])
          and relative_name(row['output']) == relative_name(catalog[owner]['swf'])
          and relative_name(row['entry']) == MODULE_PUBLISHER,
          'publication matches canonical module catalog: ' + owner)

case_root = ET.fromstring(read(BULLET_CASES_PATH))
by_name = {row.findtext('name'): row for row in case_root.iter() if row.find('name') is not None}
ray = by_name['XL2死亡激光射线'].find('.//rayConfig')
check(ray is not None, 'XL2 has a formal ray fallback configuration')
width = float(ray.findtext('thickness'))
duration = float(ray.findtext('visualDuration'))
color_text = ray.findtext('primaryColor').strip()
color = int(color_text, 16 if color_text.lower().startswith('0x') else 10)
check(math.isfinite(width) and width > 0 and math.isfinite(duration) and duration > 0
      and 0 <= color <= 0xffffff,
      'XL2 fallback has drawable width, lifetime and RGB color')

class_root = 'scripts/类定义/org/flashNight/'
sources = [class_root + 'arki/render/Sam4DeathRayVisual.as', class_root + 'arki/render/Sam4ProjectileTrail.as',
           class_root + 'arki/bullet/BulletComponent/Lifecycle/Sam4SbcProjectile.as',
           class_root + 'arki/component/Damage/Sam4SbcDamageManager.as']
sources += [class_root + 'arki/unit/UnitComponent/Dressup/EquipmentUtil/' + name + '.as'
            for name in ('Sam4Xpml21Controller', 'Sam4Xl2Controller', 'Sam4SbcCannonController')]
audio = set()
for relative in sources:
    source = read(relative)
    check(not re.search(r'\bSharedObject\b|\bsetInterval\s*\(|_root\.onEnterFrame\s*=|'
                        r'_root\.子弹区域shoot传递\s*=|(?:BulletFactory|HitUpdater|ImpactStateHandler|Impact|DodgeHandler)\.\w+\s*=', source),
          'no persistent diagnostics/global patch or root driver: ' + relative)
    audio.update(re.findall(r'"([^"\r\n]+\.wav)"', source))
for name in sorted(audio):
    check((ROOT / 'sounds/export/武器' / name).is_file(), 'existing SFX linkage ID: ' + name)

runner = read('scripts/run-sam4-weapons-tests.ps1')
template = read('scripts/test-runners/sam4-weapons/TestLoader.as.template')
focused = read('scripts/test-runners/run-focused-testloader.ps1')


def ps_array(source, name):
    block = re.search(re.escape(name) + r'\s*=\s*@\((.*?)\)', source, re.S)
    if block is None:
        raise AssertionError('missing reviewed PowerShell array: ' + name)
    return re.findall(r"'([^']+)'", block.group(1))


reviewed_suites = re.search(r"'sam4-weapons'\s*=\s*'([^']+)'", focused)
check(reviewed_suites is not None and reviewed_suites.group(1).split(',') == ps_array(runner, 'SuiteFqns'),
      'cold native host cleanup admits the exact reviewed suite list')
reviewed_inputs = re.search(r"'sam4-weapons'\s*\{(.*?)\}", focused, re.S)
reviewed_array = re.search(r'@\((.*?)\)', reviewed_inputs.group(1), re.S) if reviewed_inputs else None
check(reviewed_array is not None and re.findall(r"'([^']+)'", reviewed_array.group(1))
      == ps_array(runner, 'AdditionalAsRelativePaths'),
      'cold native host cleanup admits the exact reviewed production inputs')
for name, folder in [('Sam4WeaponsTest', 'unit/UnitComponent/Dressup/EquipmentUtil'),
                     ('Sam4SbcCannonTest', 'unit/UnitComponent/Dressup/EquipmentUtil'),
                     ('Sam4Xl2Test', 'unit/UnitComponent/Dressup/EquipmentUtil'),
                     ('Sam4A24Test', 'unit/UnitComponent/Dressup/EquipmentUtil'),
                     ('Sam4ProjectileTrailTest', 'render'), ('Sam4DisplayLayerTest', 'render')]:
    relative = class_root + 'arki/' + folder + '/' + name + '.as'
    fqn = 'org.flashNight.arki.' + folder.replace('/', '.') + '.' + name
    check((ROOT / relative).is_file() and relative in runner and fqn in runner,
          'native focused runner records exact class inputs: ' + name)
    check(template.count(fqn + '.runAllTests();') == 1 and name + ': ' in runner,
          'native focused timeline executes and requires fresh trace: ' + name)

tracked = {p.decode() for p in subprocess.check_output(['git', 'ls-files', '-z'], cwd=ROOT).split(b'\0') if p}
# Derive today's art publication from its actual recipe/profile. Historical
# output paths are not constraints on future consistent source/owner changes.
owner = PurePosixPath(relative_name(assembly['owner']))
linkage = assembly['bullets']['cannonball']['linkage']
profile = ET.fromstring(read(str(owner / 'PublishSettings.xml')))
swf_name = profile.findtext('.//PublishFormatProperties/flashFileName')
check(bool(swf_name) and swf_name.endswith('.swf'),
      'art profile supplies the existing sibling SWF filename')
expected_art = {
    'xfl': str(owner / (owner.name + '.xfl')),
    'output': published_output(owner, swf_name),
    'generator': str(PurePosixPath(ASSEMBLY_PATH).with_name('build.py')),
    'manifest': ASSEMBLY_PATH,
    'changedSymbol': str(owner / 'LIBRARY' / assembly['namespace'] / (linkage + '.xml')),
    'linkage': linkage,
}
art_rows = [row for row in closure['art'] if relative_name(row['owner']) == str(owner)]
check(len(art_rows) == 1 and all(relative_name(art_rows[0].get(key, 'missing')) == expected_art[key]
                               for key in ('xfl', 'output'))
      and expected_art['generator'] in [relative_name(p) for p in art_rows[0].get('sourceTools', [])],
      'complete unique Antigravity art publication matches the canonical assembly/profile')
art_owners = [relative_name(row['owner']) for row in closure['art']]
art_outputs = [relative_name(row['output']) for row in closure['art']]
check(len(art_owners) == len(set(art_owners)) and len(art_outputs) == len(set(art_outputs)),
      'art owner and output identities are unique')
for row in closure['art']:
    art_owner = PurePosixPath(relative_name(row['owner']))
    art_profile = ET.fromstring(read(str(art_owner / 'PublishSettings.xml')))
    check(relative_name(row['xfl']) == str(art_owner / (art_owner.name + '.xfl'))
          and relative_name(row['output']) == published_output(art_owner, art_profile.findtext('.//PublishFormatProperties/flashFileName')),
          'art output follows its current editable owner/profile: ' + str(art_owner))
for key in ('xfl', 'output', 'changedSymbol', 'generator', 'manifest'):
    check(expected_art[key] in tracked, 'existing canonical art publication path: ' + key)
symbol = ET.fromstring(read(expected_art['changedSymbol']))
check(symbol.get('linkageIdentifier') == linkage, 'published symbol retains its actual linkage')
data_paths = closure['data']
check(ASSET_MAP_PATH in data_paths and len(data_paths) == len(set(data_paths))
      and all(path in tracked for path in data_paths),
      'publication contains unique real current asset-map data sources')
check(isinstance(closure.get('legacyAudio'), dict) and closure['legacyAudio'].get('path') == RETIRED_SOUND,
      'publication identifies the retired sound dependency')
consumer_paths = closure['unchangedReviewed']
check(len(consumer_paths) == len(set(consumer_paths)), 'unchanged consumer identities are unique')
for relative in consumer_paths:
    exists = any(path.startswith(relative) for path in tracked) if relative.endswith('/') else relative in tracked
    check(bool(relative) and exists, 'unchanged consumer has real tracked files: ' + relative)
check(closure['nativeStatus'] == 'NOT_RUN' and closure['releaseAllowed'] is False,
      'source delivery never masquerades as native publication')
print(json.dumps({'passed': True, 'checks': count, 'historicalMethods': historical_methods,
                  'historicalDecisionGroups': len(decisions['groups']), 'soundLinkages': sorted(audio),
                  'currentAuthority': 'catalog + current assembly/profile + issue541 source manifest',
                  'consumerScan': 'tools/issue541/source-closure.py (once per complete run)',
                  'nativeExecuted': False}, ensure_ascii=False))
