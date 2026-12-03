"""Validate meridian material/potion recipes against current item prices."""
import json
import math
from pathlib import Path
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'data/meridians/meridians_config.json'


def main():
    data = json.loads(SOURCE.read_text(encoding='utf-8'))
    model = data['costModel']
    scale, markup = model['valuePerCost'], model['markup']
    if not 0 < scale <= 1000 or not 1 <= markup <= 2:
        raise ValueError('invalid cost model')
    items = {}
    for path in (ROOT / 'data/items').glob('*.xml'):
        items.update((item.findtext('name'), item) for item in ET.parse(path).findall('.//item'))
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
            item = items.get(entry['name'])
            if item is None or item.findtext('use') not in ('材料', '药剂'):
                raise ValueError('invalid ingredient: ' + entry['name'])
            price = int(item.findtext('price', '0'))
            if price <= 0 or entry['share'] <= 0:
                raise ValueError('invalid price/share: ' + entry['name'])
            prices.append(price)
        values = []
        for node in meridian['nodes']:
            total = 0
            for entry, price in zip(ingredients, prices):
                count = max(1, round(node['cost'] * scale * markup * entry['share'] / 100 / price)) if node['cost'] > 0 else 0
                total += count * price
            base = node['cost'] * scale
            if total <= base:
                raise ValueError('recipe is not more expensive: ' + node['id'])
            ratio = total / base
            if ratio > 1.35:
                raise ValueError('excessive rounding markup %.3f: %s' % (ratio, node['id']))
            values.append(total / base)
            node_count += 1
        print('%s: %d nodes, price ratio %.3f..%.3f' % (
            meridian['id'], len(values), min(values), max(values)))
    print('meridian material/potion costs verified: %d nodes' % node_count)


if __name__ == '__main__':
    main()
