"""Separate the actor tables. Never evaluate ActionScript as Python."""
import json
import math
import re
from xml.etree import ElementTree as ET

UNIT = 'scripts/类定义/org/flashNight/arki/unit/'
MERC = 'scripts/逻辑/单位函数/单位函数_fs_aka_玩家模板迁移.as'
TIGER = UNIT + 'UnitAI/behavior/HeroUnarmedSkillTable.as'
HUOFENG = UNIT + 'Action/Huofeng/HuofengNative.as'
PLAYER = 'data/skills/skills.xml'
METADATA = 'data/skills/skills_metadata.json'
FIELDS = {
    '技能名': 'name', '点数': 'pointCost', '冷却': 'cooldown', '消耗': 'manaCost',
    '限制': 'limit', '距离min': 'distanceMin', '距离max': 'distanceMax',
    '类型': 'type', '功能': 'function'
}
QUOTED = r'''("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')'''
COMMENTS = re.compile(QUOTED + r'|//[^\n]*|/\*.*?\*/', re.S)
LITERAL = re.compile(r'\s*(\w+)\s*:\s*(' + QUOTED + r'|-?\d+(?:\.\d+)?|true|false)\s*(?:,|$)')


def uncomment(source):
    return COMMENTS.sub(lambda m: m.group(1) if m.group(1) else ' ', source)


def number(value):
    return type(value) in (int, float) and math.isfinite(value) and value >= 0


def parse_row(text):
    result = {}
    text = text.strip()
    while text:
        part = LITERAL.match(text)
        if not part:
            raise ValueError('技能表含不支持的字段或动态表达式 ' + text[:70])
        key, encoded = part.group(1, 2)
        key = FIELDS.get(key, key)
        if key in result:
            raise ValueError('技能表重复字段 ' + key)
        if encoded.startswith("'"):
            encoded = json.dumps(encoded[1:-1].replace("\\'", "'"))
        result[key] = json.loads(encoded)
        text = text[part.end():]
    if (not all(isinstance(result.get(k), str) and result[k].strip() for k in ('name', 'type', 'function'))
            or not all(number(result.get(k)) for k in ('pointCost', 'cooldown', 'manaCost', 'limit',
                                                       'distanceMin', 'distanceMax'))
            or result['distanceMin'] > result['distanceMax']):
        raise ValueError('技能表字段缺失或数值无效 ' + str(result))
    return result


def table(rows, source):
    by_name = {}
    for row in rows:
        name = row['name']
        if not name or name in by_name:
            raise ValueError(f'{source} 技能名缺失或重复 {name}')
        by_name[name] = row
    if not by_name:
        raise ValueError(f'{source} 技能表为空')
    return by_name


def parse_merc(source):
    # The large commented legacy array before this section contains obsolete, conflicting values.
    block = re.search(r'var\s+人形怪技能表\s*=\s*new\s+Array\s*\(\s*\)\s*;(.*?)'
                      r'_root\.主角函数\.人形怪技能表\s*=\s*人形怪技能表\s*;', uncomment(source), re.S)
    if not block:
        raise ValueError(f'{MERC} 未找到人形怪技能表')
    body = block.group(1)
    push = re.compile(r'人形怪技能表\s*\.\s*push\s*\(\s*\{(.*?)\}\s*\)\s*;?', re.S)
    if push.sub('', body).strip():
        raise ValueError('无法静态读取人形怪技能表的全部条目')
    return table(map(parse_row, push.findall(body)), MERC)


def parse_tiger(source):
    block = re.search(r'\b_groundSkills\s*:\s*Array\s*=\s*\[(.*?)\]\s*;', uncomment(source), re.S)
    if not block:
        raise ValueError(f'{TIGER} 未找到地面技能表')
    entries = re.compile(r'\{(.*?)\}\s*,?', re.S)
    if entries.sub('', block.group(1)).strip():
        raise ValueError('无法静态读取专用地面技能表')
    return table(map(parse_row, entries.findall(block.group(1))), TIGER)


def variant_names(source):
    block = re.search(r'function\s+isSkill\s*\([^)]*\)[^{]*\{\s*return\s+(.*?);', uncomment(source), re.S)
    if not block:
        raise ValueError(f'{HUOFENG} 无法确认技能替换路由')
    names = []
    for term in block.group(1).split('||'):
        hit = re.fullmatch(r'\s*name\s*===?\s*"([^"]+)"\s*', term)
        if not hit:
            raise ValueError(f'{HUOFENG} 需要核实新分支 {term}')
        names.append(hit.group(1))
    return sorted(names)


def load_profiles(root):
    def read(f):
        return (root / f).read_text(encoding='utf-8-sig')
    skills = parse_merc(read(MERC))
    tiger = parse_tiger(read(TIGER))
    meta = table(json.loads(read(METADATA))['skills'], METADATA)
    # The player table is in milliseconds. Preserve native units including absent fields.
    players = table(({'name': x.findtext('Name'), 'id': x.get('id'),
                      **{key: int(x.findtext(tag)) for key, tag in
                         [('cooldownMs', 'CD'), ('manaCost', 'MP'), ('maxLevel', 'MaxLevel')]
                         if x.findtext(tag)}} for x in ET.fromstring(read(PLAYER)).findall('Skill')), PLAYER)
    differences = {}
    for name in sorted(set(skills) | set(meta)):
        diff = {k: [skills.get(name, {}).get(k), meta.get(name, {}).get(k)]
                for k in FIELDS.values() if skills.get(name, {}).get(k) != meta.get(name, {}).get(k)}
        if diff:
            differences[name] = diff
    return {'mercenary': skills, 'tigerGround': tiger, 'player': players, 'metadataDifferences': differences,
            'mercenaryOrder': list(skills), 'tigerOrder': list(tiger), 'huofengSkills': variant_names(read(HUOFENG)),
            'sources': {'mercenary': MERC, 'tigerGround': TIGER, 'player': PLAYER,
                        'huofengSkills': HUOFENG, 'metadata': METADATA}}
