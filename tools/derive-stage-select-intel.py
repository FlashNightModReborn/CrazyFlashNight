"""Derive read-only stage intelligence from registered stages and unit definitions."""
import argparse
from collections import Counter
import hashlib
import json
import subprocess
from pathlib import Path
import xml.etree.ElementTree as ET
from unit_registry import UnitRegistry

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'launcher/web/modules/stage-select/stage-select-intel-data.js'


def generate():
    inputs = {}
    def read(path):
        raw = path.read_bytes()
        inputs[path.relative_to(ROOT).as_posix()] = hashlib.sha256(raw).hexdigest()
        return raw
    units = json.loads(read(ROOT / 'data/units/units.json'))
    registry = UnitRegistry(units)
    by_key = {u['key']: u for u in units}
    # 与竞技场共用装备别名、脸型、性别、发型转换。只输出实际可见的兵种，无须加载斗兽目录。
    read(ROOT / 'tools/lib/arena-portrait-routing.js')
    project = """
    const {projectDressupPortrait} = require('./tools/lib/arena-portrait-routing');
    const units = JSON.parse(require('fs').readFileSync(0, 'utf8'));
    const actors = Object.fromEntries(units.map(u => [u.key, projectDressupPortrait(u)?.actor]));
    process.stdout.write(JSON.stringify(actors));
    """
    actors = json.loads(subprocess.run(
        ['node', '-e', project], cwd=ROOT, check=True, stdout=subprocess.PIPE,
        input=json.dumps([u for u in units if u.get('spritename', '').startswith('主角-')]).encode()
    ).stdout)
    properties = {}
    enemy_root = ROOT / 'data/enemy_properties'
    for item in ET.fromstring(read(enemy_root / 'list.xml')).findall('items'):
        for node in ET.fromstring(read(enemy_root / item.text)):
            properties[node.tag] = node.findtext('displayname') or node.tag.removeprefix('敌人-')
    stages = {}
    for index in sorted((ROOT / 'data/stages').glob('*/__list__.xml')):
        for info in ET.fromstring(read(index)).findall('StageInfo'):
            name = info.findtext('Name')
            source = index.parent / ((name or '') + '.xml')
            if not name or not source.is_file():
                continue
            tree = ET.fromstring(read(source))
            if tree.tag != 'GameStage':
                continue
            if name in stages:
                raise ValueError('Duplicate registered stage: ' + name)
            rewards = []
            for reward in tree.findall('./Rewards/Reward'):
                item = reward.findtext('Name')
                if item and item not in rewards:
                    rewards.append(item)
            enemies = {}
            # 只公开固定波次的敌对单位，不递归扫描剧情、事件或条件分支里的秘密出场。
            for enemy in tree.findall('./SubStage/Wave/SubWave/EnemyGroup/Enemy'):
                type_node = enemy.find('Type')
                # Conditional/dynamic identities remain undisclosed by this projection.
                if type_node is None or len(type_node) or not (type_node.text or '').strip():
                    continue
                unit = registry.get(type_node.text, str(source.relative_to(ROOT)) + ': Enemy.Type')
                if not unit or unit.get('is_hostile') is not True:
                    continue
                # 自定义属性可能改变身份/阵营，不把模板名当作该实例的情报。
                if enemy.find('Attribute') is not None or enemy.find('CaseSwitch') is not None:
                    continue
                sprite = unit.get('spritename', '')
                label = properties.get(sprite) or unit.get('name')
                if sprite.startswith('主角-'):
                    if (enemy.findtext('IsHostile', 'true').strip().lower() != 'true'
                            or enemy.find('Parameters/是否为敌人') is not None):
                        continue
                    key = unit['key']
                    enemies[key] = dict(name=unit['name'], portraitRef=sprite, unitKey=key, actor=actors[key])
                elif label:
                    enemies[sprite] = dict(name=label, portraitRef=sprite)
            # 同名变体以该兵种真实武器区分。不将内部兵种键作为玩家可见文本。
            counts = Counter(e['name'] for e in enemies.values() if 'unitKey' in e)
            for entry in enemies.values():
                if 'unitKey' in entry and counts[entry['name']] > 1:
                    gear = by_key[entry['unitKey']]['data']
                    weapon = gear.get('melee') or gear.get('primary')
                    if weapon:
                        entry['name'] += ' · ' + weapon.strip()
            stages[name] = dict(rewards=rewards, enemies=sorted(enemies.values(), key=lambda e: e['name']))
    data = dict(version=1, sourceHash=hashlib.sha256(json.dumps(inputs, sort_keys=True).encode()).hexdigest(), stages=stages)
    return ('// 由 tools/derive-stage-select-intel.py 生成；玩家可见性由真实通关记录裁决。\n'
            'var StageSelectIntelData = ' + json.dumps(data, ensure_ascii=False, separators=(',', ':')) + ';\n').encode()


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    data = generate()
    if args.check:
        assert OUTPUT.read_bytes() == data, 'Stage intelligence catalog is stale'
    else:
        OUTPUT.write_bytes(data)
    print(json.dumps(dict(ok=True, bytes=len(data))))
