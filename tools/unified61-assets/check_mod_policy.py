"""Audit the explicit level-adjustment policy and freeze live XML for Flash regression."""
from pathlib import Path
import copy
import hashlib
import json
from lxml import etree as E

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'tmp/unified61-review'
EXCLUDED = ('极品UZI的KING版',)
TACTICAL_SHOTGUNS = {'Origin12战术版', 'Vepr12紧凑改装型', 'KHAOS 12战术版', 'AA12战术版', 'Vepr12战术版'}
RIFLE_SAMPLES = {'HKG3', 'G1111', 'HKSL8', 'Sniper', 'NA45', 'M4A1'}


def check_rifle_inputs(config, rifles, mods, rays):
    items = {item.findtext('name'): item for item in rifles}
    config_profiles = config.findall('RifleDamageConversion/Profile')
    keys = {(row.get('name'), row.get('tier')) for row in config_profiles}
    assert len(keys) == len(config_profiles) == 52
    claw = {name for name, tier in keys if tier == 'data_claw'}
    assert claw == {name for name, tier in keys if tier == 'data_ice'} == {name for name, tier in keys if tier == 'data_fire'}
    assert len(claw) == 5
    assert claw == {name for name, tier in keys if tier == 'data_relic'}
    for row in config_profiles:
        item = items[row.get('name')]
        assert item.get('weapontype') in ('战斗步枪', '狙击步枪'), row.attrib
        tier = item.find(row.get('tier'))
        assert tier is not None, row.attrib
        assert (tier.findtext('bullet') or item.findtext('data/bullet')) == row.get('bullet'), row.attrib
        assert item.find('lifecycle') is None and item.find('skill/skillname') is None, row.attrib

    ray_types = {row.findtext('name') for row in rays}
    by_name = {mod.findtext('name'): mod for mod in mods}
    for proof in config.findall('RifleDamageConversion/Projectile'):
        mod = by_name[proof.get('mod')]
        assert mod.findtext('stats/' + proof.get('operator') + '/bullet') == proof.get('bullet'), proof.attrib
        assert (proof.get('bullet') in ray_types) == (proof.get('ray') == 'true'), proof.attrib
    for mod in mods:
        if '长枪' not in mod.findtext('use', '').split(','):
            continue
        for node in mod.find('stats').iter() if mod.find('stats') is not None else ():
            if node.tag not in ('override', 'softOverride', 'merge', 'lockOverride'):
                continue
            damage, element = node.findtext('damagetype'), node.findtext('magictype')
            if damage is not None or element is not None:
                quartz = (mod.findtext('name') == '石英磨刀石' and node.tag == 'lockOverride'
                          and damage == '物理' and element is None)
                assert quartz or (damage and element), (mod.findtext('name'), node.tag)


def main():
    config_path = ROOT / 'data/equipment/equipment_config.xml'
    config = E.parse(str(config_path)).find('EquipmentConfig')
    profiles = config.findall('RifleDamageConversion/Profile')
    rifle_names = RIFLE_SAMPLES | {profile.get('name') for profile in profiles}
    paths = {config_path}
    items = []
    excluded = []
    rifles = []
    for path in sorted((ROOT / 'data/items').glob('*.xml')):
        if path.name != '防具_40+级.xml' and not path.name.startswith('武器'):
            continue
        paths.add(path)
        for item in E.parse(str(path)).getroot().findall('item'):
            name = item.findtext('name')
            if item.findtext('allowedModTags') == '等级校正':
                assert item.findtext('data/modslot') == '1', name
                assert '电力' in item.findtext('inherentTags', '').split(','), name
                assert '等级校正' not in item.findtext('blockedTags', '').split(','), name
                items.append(copy.deepcopy(item))
            elif name in EXCLUDED:
                assert item.find('allowedModTags') is None, name
                excluded.append(copy.deepcopy(item))
            if name in rifle_names:
                rifles.append(copy.deepcopy(item))
    # a71b44aa23 已将五把战术连喷纳入同一封闭策略，不能再当作开放例外。
    assert len(items) >= 31 and len(excluded) == len(EXCLUDED)
    assert TACTICAL_SHOTGUNS <= {item.findtext("name") for item in items}
    assert sum(item.findtext('setId') == 'unified_type_61_armor' for item in items) == 5
    assert len(profiles) == 52
    assert {item.findtext('name') for item in rifles} == rifle_names
    mods = []
    mod_list = ROOT / 'data/items/equipment_mods/list.xml'
    paths.add(mod_list)
    for entry in E.parse(str(mod_list)).getroot().findall('items'):
        path = mod_list.parent / entry.text
        paths.add(path)
        mods.extend(copy.deepcopy(mod) for mod in E.parse(str(path)).getroot().findall('mod'))
    allowed = [mod for mod in mods if mod.findtext('tag') == '等级校正']
    assert {mod.findtext('name') for mod in allowed} == {'电脑芯片', '成长的勋章'}
    for mod in allowed:
        stats = mod.find('stats')
        assert len(stats) == 1 and stats[0].tag == 'flat'
        assert len(stats[0]) == 1 and stats[0][0].tag == 'level'
        assert int(stats[0][0].text) < 0
        assert all(mod.find(field) is None for field in ('lifecycle', 'skill', 'subweapon'))
    bullet_path = ROOT / 'data/items/bullets_cases.xml'
    paths.add(bullet_path)
    rays = [bullet for bullet in E.parse(str(bullet_path)).getroot().findall('bullet')
            if bullet.find('attribute/rayConfig') is not None]
    check_rifle_inputs(config, rifles, mods, rays)
    identities = [{'path': path.relative_to(ROOT).as_posix(), 'sha256': hashlib.sha256(path.read_bytes()).hexdigest()}
                  for path in sorted(paths)]
    closure = hashlib.sha256(json.dumps(identities, sort_keys=True, ensure_ascii=False, separators=(',', ':')).encode('utf-8')).hexdigest()
    fixture = E.Element('fixture')
    E.SubElement(fixture, 'sourceClosure').text = closure
    fixture.append(config)
    for name, rows in (('items', items), ('mods', mods), ('excluded', excluded), ('rifles', rifles), ('rays', rays)):
        parent = E.SubElement(fixture, name)
        for row in rows:
            parent.append(row)
    OUT.mkdir(parents=True, exist_ok=True)
    target = OUT / 'mod-policy-fixture.xml'
    target.write_bytes(E.tostring(fixture, encoding='utf-8', xml_declaration=True, pretty_print=True))
    report = {'items': [item.findtext('name') for item in items], 'closedItems': len(items), 'mods': len(mods),
              'allowedMods': [mod.findtext('name') for mod in allowed], 'excludedPreserved': list(EXCLUDED),
              'sourceClosure': closure, 'sources': identities, 'fixtureSha256': hashlib.sha256(target.read_bytes()).hexdigest()}
    (OUT / 'mod-policy-fixture.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps({k: v for k, v in report.items() if k not in ('sources', 'items')}, ensure_ascii=False))


if __name__ == '__main__':
    main()
