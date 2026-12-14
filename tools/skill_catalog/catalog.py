"""Build static facts from the XFL authoring project and its corresponding AVM1 export."""
from pathlib import Path
from . import dependencies, events, equipment
from .profiles import load_profiles
from .swf import read_swf
from .xfl import ALT, LIBRARIES, PREFIXES, digest, discover, fingerprint, timeline, verify, published_scripts

SCHEMA = 'cf7.skill-catalog.v1'


def library(root, lib, profile):
    folder = root / lib
    swf = folder.with_suffix('.swf')
    before = digest(swf.read_bytes())
    sprites = read_swf(swf)
    sources = discover(folder)
    exports = {k for k in sprites if k.startswith(PREFIXES)}
    if exports != set(sources):
        raise ValueError(f'{lib} linkage 集合不符，仅 SWF {sorted(exports - sources.keys())}，'
                         f'仅 XFL {sorted(sources.keys() - exports)}')
    records, scripts = {}, {}
    for name, file in sorted(sources.items()):
        src, actions = timeline(file)
        binary = sprites[name]
        actions, omitted = published_scripts(actions, binary)
        analysis = events.analyze(name, actions)
        verify(name, src, binary, analysis['events'])
        kind = 'skill' if name.startswith('技能容器-') else 'combatArt'
        base = name.split('-', 1)[1] if not name.startswith(ALT) else name[len(ALT):]
        if name.startswith(ALT):
            kind = 'skillVariant' if base in profile['huofengSkills'] else 'weaponAction'
        records[name] = {
            **src, 'asset': lib, 'path': file.relative_to(root).as_posix(), 'kind': kind, 'name': base,
            'behaviorHash': binary['behaviorHash'], 'analysis': analysis,
            'eventMarkersChecked': len(analysis['events']), 'sourceOnly': omitted,
            # Unknown skills still have a navigable trace of static call sites and triggers.
            'callSites': [{'frame': a['frame'], 'source': a['kind'], 'trigger': a.get('events', []),
                           'calls': a['directCalls']} for a in binary['actions'] if a['directCalls']],
        }
        scripts[name] = actions
    if before != digest(swf.read_bytes()):
        raise ValueError(f'{lib} SWF 在扫描期间被更新，请重试')
    return records, scripts, {
        'path': lib + '.swf', 'sha256': before,
        'document': lib + '/DOMDocument.xml', 'linkages': sorted(records)
    }


def summarize(containers, profiles):
    merc = [containers['技能容器-' + n] for n in profiles['mercenary']]
    roots = ('flashswf/arts/things0/LIBRARY/容器/技能容器', 'flashswf/arts/things0/LIBRARY/容器/战技容器')
    return {
        'containers': len(containers),
        'originalFolders': sum(r['path'].rsplit('/', 1)[0] in roots for r in containers.values()),
        'byKind': {k: sum(r['kind'] == k for r in containers.values())
                   for k in ('skill', 'combatArt', 'skillVariant', 'weaponAction')},
        'mercenary': len(merc),
        'withFirstEffect': sum(r['analysis']['firstEffectFrame'] is not None for r in merc),
        'mercenaryNeedsReview': sorted(r['name'] for r in merc if r['analysis']['coverage'] != 'reviewed'),
        'markersChecked': sum(r['eventMarkersChecked'] for r in containers.values()),
    }


def build(root: Path):
    profiles = load_profiles(root)
    multipliers = equipment.load_multipliers(root)
    containers, scripts, assets = {}, {}, {}
    for lib in LIBRARIES:
        rows, actions, assets[lib] = library(root, lib, profiles)
        duplicate = containers.keys() & rows.keys()
        if duplicate:
            raise ValueError(f'导出名跨库重复 {sorted(duplicate)}')
        containers.update(rows)
        scripts.update(actions)
    for name, row in profiles['mercenary'].items():
        key = '技能容器-' + name
        if key not in containers:
            raise ValueError(f'人形怪技能表缺对应容器 {key}')
        row['linkage'] = key
    for base in profiles['huofengSkills']:
        default, alt = '技能容器-' + base, ALT + base
        if default not in containers or alt not in containers:
            raise ValueError(f'火凤技能替换缺少容器 {default} / {alt}')
        containers[default]['variant'] = alt
        containers[alt]['variantOf'] = default
    # Store the hash of each shared function only once, with exact per-container references.
    logic = dependencies.analyze_dependencies(root, scripts)
    index = {}
    for key, row in containers.items():
        detail = logic[key]
        deps = detail['dependencies']
        for path, signature in deps.items():
            if index.setdefault(path, signature) != signature:
                raise ValueError(f'依赖在扫描期间变化 {path}')
        row['logic'] = {**detail, 'dependencies': sorted(deps)}
        analysis = row['analysis']
        row['timingKey'] = fingerprint([row['behaviorHash'], row['scriptHash'], row['placementHash'],
                                        analysis['firstEffectFrame'], analysis['firstAttackFrame'],
                                        analysis['lastAttackFrame'], analysis['completionFrames'],
                                        analysis['events'], analysis['jumps']])
        row['logicKey'] = fingerprint([deps, detail.get('unresolved', [])])
        # Weapon overrides are scoped to a skill and an actual loadout. The Huofeng
        # variant bypasses the ordinary blade multiplier in SkillDamageCore.
        row['equipmentKey'] = fingerprint(multipliers.get(row['name'], {})) if row['kind'] == 'skill' else None
        # Performance measurements must additionally be scoped to a real build/actor/encounter.
        row['calibrationKey'] = fingerprint([key, row['timingKey'], row['logicKey'], row['equipmentKey']])
    for row in profiles['mercenary'].values():
        row['selectionKey'] = fingerprint(row)
    # Index long paths once. These ordinals are strictly snapshot-local, never used as cache keys.
    paths = sorted(index)
    ordinal = {k: n for n, k in enumerate(paths)}
    for row in containers.values():
        details = row['logic']
        details['dependencyIds'] = [ordinal[k] for k in details.pop('dependencies')]
    generator = {p.name: digest(p.read_bytes().replace(b'\r\n', b'\n'))
                 for p in sorted(Path(__file__).parent.glob('*.py')) if not p.name.startswith('test_')}
    result = {'schema': SCHEMA, 'frameBase': 1, 'generator': generator,
              'assets': assets, 'profiles': profiles, 'containers': containers, 'equipment': multipliers,
              'dependencies': [{'key': k, 'sha256': index[k]} for k in paths],
              'summary': summarize(containers, profiles)}
    result['catalogHash'] = fingerprint(result)
    return result
