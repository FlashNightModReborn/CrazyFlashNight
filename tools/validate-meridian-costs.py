"""Validate NPC-sold medical meridian recipes against current item prices."""
import json
import math
from pathlib import Path
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'data/meridians/meridians_config.json'
MEDICAL_INGREDIENTS = frozenset({
    '普通hp药剂', '普通mp药剂', '大HP药剂', '大MP药剂',
    '抗生素', '肾上腺素', '净化药剂', '热抗性药剂',
    '冲抗性药剂', '全属性抗性药剂', '砒霜',
})


def main():
    data = json.loads(SOURCE.read_text(encoding='utf-8'))
    model = data['costModel']
    scale, markup = model['valuePerCost'], model['markup']
    final_multiplier, exponent = model['finalMultiplier'], model['progressExponent']
    if (not 0 < scale <= 1000 or not 1 <= markup <= 2
            or not 1 <= final_multiplier <= 4 or not 1 <= exponent <= 4):
        raise ValueError('invalid cost model')
    items = {}
    for path in (ROOT / 'data/items').glob('*.xml'):
        items.update((item.findtext('name'), item) for item in ET.parse(path).findall('.//item'))
    npc_shop_items = set()
    for path in (ROOT / 'data/shops/npcs').glob('*.json'):
        shop = json.loads(path.read_text(encoding='utf-8-sig'))
        for entry in shop.get('catalog', {}).values():
            if isinstance(entry, str):
                name = entry
            elif isinstance(entry, dict):
                name = entry.get('name') or entry.get('itemName')
            else:
                continue
            if name:
                npc_shop_items.add(name)
    node_count = 0
    for meridian in data['meridians']:
        ingredients = meridian.get('ingredients')
        if not ingredients or not meridian.get('requiredInfo'):
            raise ValueError('missing recipe or book: ' + meridian['id'])
        for book in meridian['requiredInfo']:
            if not (ROOT / 'data/intelligence_h5' / (book + '.json')).is_file():
                raise ValueError('missing book text: ' + book)
        total_share = sum(entry['share'] for entry in ingredients)
        if not math.isclose(total_share, 100):
            raise ValueError('ingredient shares must total 100: ' + meridian['id'])
        prices = []
        for entry in ingredients:
            name = entry['name']
            if name not in MEDICAL_INGREDIENTS:
                raise ValueError('ingredient is not an approved medical item: ' + name)
            if name not in npc_shop_items:
                raise ValueError('ingredient is not sold by an NPC shop: ' + name)
            item = items.get(name)
            if item is None or item.findtext('use') not in ('材料', '药剂'):
                raise ValueError('invalid ingredient: ' + name)
            price = int(item.findtext('price', '0'))
            if price <= 0 or entry['share'] <= 0:
                raise ValueError('invalid price/share: ' + entry['name'])
            prices.append(price)
        values = []
        totals = []
        previous_counts = None
        for node_index, node in enumerate(meridian['nodes']):
            progress = node_index / max(1, len(meridian['nodes']) - 1)
            multiplier = 1 + (final_multiplier - 1) * progress ** exponent
            base = node['cost'] * scale
            target = base * markup * multiplier
            total = 0
            counts = []
            for entry, price in zip(ingredients, prices):
                count = max(1, round(target * entry['share'] / 100 / price)) if node['cost'] > 0 else 0
                counts.append(count)
                total += count * price
            if total <= base:
                raise ValueError('recipe is not more expensive: ' + node['id'])
            if totals and total <= totals[-1]:
                raise ValueError('recipe total does not increase: ' + node['id'])
            if previous_counts is not None and any(count < previous for count, previous in zip(counts, previous_counts)):
                raise ValueError('ingredient count decreases: ' + node['id'])
            ratio = total / base
            if total / target > 1.125:
                raise ValueError('excessive rounding markup %.3f: %s' % (total / target, node['id']))
            values.append(ratio)
            totals.append(total)
            previous_counts = counts
            node_count += 1
        if totals[-1] < totals[0] * 2:
            raise ValueError('late progression is too flat: ' + meridian['id'])
        print('%s: %d nodes, price ratio %.3f..%.3f, last/first %.3f' % (
            meridian['id'], len(values), min(values), max(values), totals[-1] / totals[0]))
    print('meridian material/potion costs verified: %d nodes' % node_count)


if __name__ == '__main__':
    main()
