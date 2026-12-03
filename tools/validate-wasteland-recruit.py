"""Validate the editable wasteland recruit graph against native stages and item levels."""
import json
from pathlib import Path
import xml.etree.ElementTree as ET
from unit_registry import UnitRegistry

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'data/stages/books/wasteland-recruit.json'


def main():
    data = json.loads(SOURCE.read_text(encoding='utf-8'))
    if (data.get('schema'), data.get('id'), data.get('routeLength'), data.get('levelCap')) != (
            'wasteland-recruit.v1', 'wasteland-recruit', 6, 20):
        raise ValueError('unsupported recruit identity')
    registry = UnitRegistry.load(ROOT)
    items = {}
    for path in (ROOT / 'data/items').glob('*.xml'):
        items.update((item.findtext('name'), item) for item in ET.parse(path).findall('.//item'))
    maps = {}
    for row in data['maps']:
        identity = row['id']
        if identity in maps:
            raise ValueError('duplicate map ' + identity)
        maps[identity] = row
        source = ET.parse(ROOT / 'data/stages' / row['source'])
        stages = source.findall('SubStage')
        index = row['subStage']
        if not 0 <= index < len(stages) or int(stages[index].get('id')) != index:
            raise ValueError('invalid native substage ' + identity)
        actual = stages[index].findtext('BasicInformation/Background')
        if actual != 'flashswf/backgrounds/' + row['background']:
            raise ValueError('background mismatch ' + identity)
        if not (ROOT / actual).is_file():
            raise ValueError('missing background ' + actual)
        for enemy in row['enemies']:
            registry.resolve_id(enemy, identity + '.enemies')
        for target in row['next']:
            if target not in maps and not any(candidate['id'] == target for candidate in data['maps']):
                raise ValueError('unknown route successor ' + target)
    for start in data['starts']:
        if start not in maps:
            raise ValueError('unknown start ' + start)
    def reaches_six(route):
        if len(route) == 6:
            return True
        current = maps[route[-1]]
        return any(target not in route and reaches_six(route + [target]) for target in current['next'])
    for start in data['starts']:
        if not reaches_six([start]):
            raise ValueError('start cannot assemble six legal maps: ' + start)
    previous = 0
    for tier in data['lootTiers']:
        ceiling = tier['maxLevel']
        if ceiling <= previous or ceiling > 20:
            raise ValueError('unordered loot tier')
        previous = ceiling
        for name in tier['items']:
            item = items.get(name)
            if item is None or item.findtext('type') not in ('武器', '防具'):
                raise ValueError('unknown or non-equipment drop ' + name)
            level = int(item.findtext('data/level', '999'))
            if not 1 <= level <= ceiling:
                raise ValueError('%s level %d exceeds drop tier %d' % (name, level, ceiling))
    if previous != 20:
        raise ValueError('last loot tier must end at level 20')
    if data['targetLevels'] != [3, 7, 11, 15, 18, 20]:
        raise ValueError('unexpected level budget')
    print('wasteland recruit: %d maps, %d starts, %d loot tiers verified' % (
        len(maps), len(data['starts']), len(data['lootTiers'])))


if __name__ == '__main__':
    main()
