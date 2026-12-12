"""Regression checks for issue #427 and the shared critical-hit description contract."""
from pathlib import Path
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]


def mods():
    result = {}
    for path in (ROOT / 'data/items/equipment_mods').glob('*.xml'):
        for mod in ET.parse(path).findall('.//mod'):
            name = mod.findtext('name')
            assert name not in result, f'duplicate mod {name}'
            result[name] = mod
    return result


def main():
    catalog = mods()
    for name, mod in catalog.items():
        description = mod.findtext('description') or ''
        for critical in mod.findall('.//criticalhit'):
            if critical.text == '满血暴击':
                assert '1.5倍' in description, f'{name}: missing full-HP multiplier'
            else:
                assert critical.text in description, f'{name}: missing numeric critical rate'
    black_claw = catalog['黑爪扩张弹'].findtext('description')
    assert '先结算原生暴击与其他固定加成' in black_claw
    assert '不足25%时补足至25%' in black_claw
    assert '不会直接增加25个百分点' in black_claw
    assert '非穿刺武器' in black_claw
    resonance = catalog['谐振波射线弹'].findtext('description')
    assert '至少提升至30%' in resonance and '固定加成结算后判定' in resonance
    assert '小型液晶屏' in catalog and '20个百分点' in catalog['小型液晶屏'].findtext('description')
    assert '烈性火药' in catalog and '30个百分点' in catalog['烈性火药'].findtext('description')
    readme = (ROOT / 'data/items/equipment_mods/README.md').read_text(encoding='utf-8')
    for phrase in ('max(70, 原生数值暴击率)', '保底后触发，再应用上限', '不连乘'):
        assert phrase in readme, f'missing shared rule: {phrase}'
    print(f'critical-hit descriptions: {len(catalog)} mods; #427 and shared contract verified')


if __name__ == '__main__':
    main()
