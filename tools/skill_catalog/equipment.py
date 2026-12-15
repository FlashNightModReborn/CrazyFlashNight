"""Registered blade skill bonuses before runtime equipment modifications.

The lookup key is item.name, never displayname. Missing items/skills mean 1.
Tier keys are authored data_* fields, not a guarantee of tier availability.
TierSystem replaces each property as a unit, including skillmultipliers.
PropertyOperators may later merge installed mods. SkillDamageCore returns 1
while HuofengNative.ownsColdAction(unit) is true, regardless of these values.
"""

import math
from pathlib import Path, PurePosixPath
import re
from xml.etree import ElementTree as ET


def _read(path):
    try:
        doc = ET.parse(path).getroot()
    except (ET.ParseError, OSError) as exc:
        raise ValueError(f"无法读取物品 XML {path}: {exc}") from exc
    if doc.tag != "root":
        raise ValueError(f"物品 XML 根节点错误 {path}")
    return doc


def _registered(folder):
    seen = set()
    for entry in _read(folder / "list.xml").findall("items"):
        name = (entry.text or "").strip()
        ref = PurePosixPath(name)
        if (len(entry) or ref.suffix != ".xml" or ref.is_absolute() or ".." in ref.parts
                or "\\" in name or ":" in name or not (folder / ref).resolve().is_relative_to(folder.resolve())):
            raise ValueError(f"无效的物品注册路径 {name!r}")
        if ref in seen:
            raise ValueError(f"重复注册物品文件 {name}")
        seen.add(ref)
        yield folder / ref
    if not seen:
        raise ValueError(f"空物品注册表 {folder / 'list.xml'}")


def _table(node, where):
    if node.attrib or (node.text or "").strip():
        raise ValueError(f"{where} skillmultipliers 应为技能名与数值的映射")
    values = {}
    for skill in node:
        key = skill.tag
        text = (skill.text or "").strip()
        if key in values:
            raise ValueError(f"{where} 重复的技能倍率 {key}")
        if (len(skill) or skill.attrib or (skill.tail or "").strip()
                or not re.fullmatch(r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?", text)
                or not math.isfinite(float(text))):
            raise ValueError(f"{where} 无效技能倍率 {key}={text!r}")
        # Only an explicit value above one grants a bonus (SkillDamageCore).
        values[key] = max(1, float(text))
    return values


def _bonuses(item, source):
    blocks = {}
    for block in item:
        if block.tag != "data" and not block.tag.startswith("data_"):
            continue
        tables = block.findall("skillmultipliers")
        if block.tag in blocks or len(tables) > 1:
            raise ValueError(f"{source} 重复的 {block.tag} 或 skillmultipliers")
        blocks[block.tag] = _table(tables[0], f"{source} {block.tag}") if tables else None
    if "data" not in blocks or sum(n is not None for n in blocks.values()) != len(item.findall(".//skillmultipliers")):
        raise ValueError(f"{source} 缺少 data 或 skillmultipliers 层级错误")
    base = blocks.pop("data") or {}
    keys = set(base)
    for values in blocks.values():
        if values:
            keys.update(values)
    for skill in sorted(keys):
        normal = base.get(skill, 1)
        # No table inherits. A supplied table replaces even omitted keys.
        tiers = {key: normal if values is None else values.get(skill, 1)
                 for key, values in sorted(blocks.items())}
        if normal > 1 or any(value > 1 for value in tiers.values()):
            yield skill, normal, tiers


def load_multipliers(root: Path) -> dict[str, dict]:
    """Return skill -> item.name -> {multiplier, source, tiers} for authored bonuses."""
    result = {}
    seen = {}
    for path in _registered(root / "data/items"):
        source = path.relative_to(root).as_posix()
        for item in _read(path).findall("item"):
            name = item.findtext("name")
            active = item.findtext("use") == "刀" and item.find(".//skillmultipliers") is not None
            # Existing unrelated duplicates without a skill table (e.g. 三戈戟二型)
            # cannot affect this projection. Never pick a winner for an ambiguous bonus.
            if name in seen and (active or seen[name]):
                raise ValueError(f"{source} 技能倍率对应的物品名重复 {name!r}")
            seen[name] = active
            if not active:
                continue
            if (not name or not name.strip() or item.findtext("type") != "武器"
                    or any(len(item.findall(k)) != 1 for k in ("name", "use", "type"))):
                raise ValueError(f"{source} 无效的刀类物品标识 {name!r}")
            for skill, normal, tiers in _bonuses(item, f"{source} {name}"):
                result.setdefault(skill, {})[name] = dict(multiplier=normal, source=source, tiers=tiers)
    return result
