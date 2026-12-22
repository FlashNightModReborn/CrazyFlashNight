#!/usr/bin/env python3
"""Supplement executable suites with retirement, asset and publication closure checks."""
import json
from pathlib import Path, PurePosixPath
import re
import runpy
import subprocess
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]
ASSEMBLY_PATH = 'tools/sam4-weapons-assets/assembly.json'
BULLET_CASES_PATH = 'data/items/bullets_cases.xml'
RETIRED_SOUND = 'sounds/cfx/charge.swf'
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
closure = json.loads(read('docs/issue-462/publication-closure.json'))
assembly = json.loads(read(ASSEMBLY_PATH))
check(history['baseline'] == decisions['baseline'] == closure['baseline'], 'one frozen baseline')
check(closure['atomicAcceptance'] is True, 'publication accepts one atomic candidate set')
check(sum(len(c['methods']) for c in history['inventory']) == decisions['methodCount'] == 175,
      'all historical methods are inventoried')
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
    check(row['xfl'] == catalog[owner]['xfl'] and row['output'] == catalog[owner]['swf']
          and row['entry'] == MODULE_PUBLISHER,
          'publication matches canonical module catalog: ' + owner)

case_root = ET.fromstring(read(BULLET_CASES_PATH))
by_name = {row.findtext('name'): row for row in case_root.iter() if row.find('name') is not None}
check(by_name['次级穿刺子弹'].findtext('displayname') == '常规穿甲弹', 'retain latest main displayname work')
ray = by_name['XL2死亡激光射线'].find('.//rayConfig')
check(ray is not None and int(ray.findtext('primaryColor'), 0) != 0 and float(ray.findtext('thickness')) > 0.1,
      'XL2 fallback is visible without custom renderer')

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
# Derive the current art publication from its existing owner/namespace/linkage
# recipe and CS6 profile, rather than maintaining another list of output paths.
owner = PurePosixPath(assembly['owner'])
linkage = assembly['bullets']['cannonball']['linkage']
profile = ET.fromstring(read(str(owner / 'PublishSettings.xml')))
swf_name = profile.findtext('.//PublishFormatProperties/flashFileName')
check(bool(swf_name) and PurePosixPath(swf_name).name == swf_name and swf_name.endswith('.swf'),
      'art profile supplies the existing sibling SWF filename')
expected_art = {
    'xfl': str(owner / (owner.name + '.xfl')),
    'output': str(owner.parent / swf_name),
    'generator': str(PurePosixPath(ASSEMBLY_PATH).with_name('build.py')),
    'manifest': ASSEMBLY_PATH,
    'changedSymbol': str(owner / 'LIBRARY' / assembly['namespace'] / (linkage + '.xml')),
    'linkage': linkage,
}
check(len(closure['art']) == 1 and all(closure['art'][0].get(key) == value
                                      for key, value in expected_art.items()),
      'complete unique Antigravity art publication matches the canonical assembly/profile')
for key in ('xfl', 'output', 'changedSymbol', 'generator', 'manifest'):
    check(expected_art[key] in tracked, 'existing canonical art publication path: ' + key)
symbol = ET.fromstring(read(expected_art['changedSymbol']))
check(symbol.get('linkageIdentifier') == linkage, 'published symbol retains its actual linkage')
check(closure['data'] == [BULLET_CASES_PATH] and BULLET_CASES_PATH in tracked,
      'publication contains the unique changed ray data source')
check(closure['retired'] == [RETIRED_SOUND], 'publication contains the unique retired sound dependency')
consumer_paths = [item['path'] for item in closure['unchangedConsumers']]
check(len(consumer_paths) == len(set(consumer_paths)), 'unchanged consumer identities are unique')
for item in closure['unchangedConsumers']:
    relative = item['path']
    exists = any(path.startswith(relative) for path in tracked) if relative.endswith('/') else relative in tracked
    check(bool(relative) and exists, 'unchanged consumer has real tracked files: ' + relative)
check(closure['nativeExecuted'] is False and closure['state'] == 'source_candidate_native_pending',
      'source delivery never masquerades as native publication')
# #541 keeps exact retired carrier bytes until real audio acceptance (D8).
# Source retirement is stronger than filename absence: no consumer, local PCM
# replacement, explicit native block. Historical #462 receipt stays unchanged.
quarantine = runpy.run_path(str(ROOT / 'tools/issue541/source-closure.py'), run_name='cfn541_source_closure')
quarantine['check_audio_quarantine']()
check(True, 'legacy audio unreachable; exact native-pending quarantine')
print(json.dumps({'passed': True, 'checks': count, 'legacyMethods': 175, 'decisionGroups': len(decisions['groups']),
                  'soundLinkages': sorted(audio), 'nativeExecuted': False}, ensure_ascii=False))
