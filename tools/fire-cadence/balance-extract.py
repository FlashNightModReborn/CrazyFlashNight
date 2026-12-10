#!/usr/bin/env python3
"""Read the active item/mod lists, keeping all authored firearm profiles and source hashes.

Only reads the game checkout. JSON is emitted to stdout for balance-scan.js.
This is XML extraction, not an AS2 loader or an AVM1 behavioural claim.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import xml.etree.ElementTree as ET


def scalar(value):
    value = (value or "").strip()
    if value == "true":
        return True
    if value == "false":
        return False
    try:
        n = float(value)
        if value and n == n and abs(n) != float("inf"):
            return int(n) if n.is_integer() else n
    except ValueError:
        pass
    return value


def node_value(node):
    if not len(node) and not node.attrib:
        return scalar(node.text)
    result = {k: scalar(v) for k, v in node.attrib.items()}
    for child in node:
        value = node_value(child)
        if child.tag in result:
            if not isinstance(result[child.tag], list):
                result[child.tag] = [result[child.tag]]
            result[child.tag].append(value)
        else:
            result[child.tag] = value
    return result


def extract(repo: Path):
    manifest = {}

    def read_xml(path):
        raw = path.read_bytes()
        rel = path.relative_to(repo).as_posix()
        manifest[rel] = hashlib.sha256(raw).hexdigest()
        return ET.fromstring(raw)

    item_root = repo / "data/items"
    item_list = read_xml(item_root / "list.xml")
    active_paths = {(item_root / n.text.strip()).resolve() for n in item_list.findall("items")}
    items, inactive, subweapons = [], [], []
    for path in sorted(item_root.glob("*.xml")):
        root = read_xml(path)
        for node in root.findall("item"):
            raw = node_value(node)
            if raw.get("use") not in ("长枪", "手枪"):
                continue
            base = raw.get("data")
            if not isinstance(base, dict):
                raise ValueError(f"firearm without data: {path}:{raw.get('name')}")
            record = {"source": path.relative_to(repo).as_posix(), "active": path.resolve() in active_paths, "item": raw}
            (items if record["active"] else inactive).append(record)
            for sub in node.findall(".//subweapon") + node.findall(".//flamethrower"):
                subweapons.append({"owner": raw.get("name"), "source": record["source"], "data": node_value(sub)})

    mods_root = item_root / "equipment_mods"
    mod_list = read_xml(mods_root / "list.xml")
    mods = []
    for entry in mod_list.findall("items"):
        path = mods_root / entry.text.strip()
        root = read_xml(path)
        for node in root.findall("mod"):
            raw = node_value(node)
            mods.append({"source": path.relative_to(repo).as_posix(), "mod": raw})
            for sub in node.findall(".//subweapon"):
                subweapons.append({"owner": raw.get("name"), "source": path.relative_to(repo).as_posix(), "data": node_value(sub)})

    code_paths = [
        "tools/cf7-balance-tool/packages/core/src/formulas/weapons.ts",
        "tools/cf7-balance-tool/packages/xml-io/src/weapon-balance.ts",
        "scripts/类定义/org/flashNight/arki/item/ItemUtil.as",
        "scripts/类定义/org/flashNight/arki/item/equipment/EquipmentCalculator.as",
        "scripts/类定义/org/flashNight/arki/item/equipment/PropertyOperators.as",
        "scripts/类定义/org/flashNight/arki/item/equipment/ModRegistry.as",
        "scripts/类定义/org/flashNight/arki/item/equipment/TagManager.as",
        "scripts/类定义/org/flashNight/arki/item/equipment/EquipmentLifecyclePolicy.as",
        "scripts/类定义/org/flashNight/arki/item/equipment/TierSystem.as",
        "scripts/类定义/org/flashNight/arki/unit/Action/Shoot/ShootCore.as",
        "scripts/类定义/org/flashNight/arki/unit/Action/Shoot/ShootInitCore.as",
        "scripts/类定义/org/flashNight/arki/unit/Action/Shoot/ReloadManager.as",
        "scripts/类定义/org/flashNight/arki/unit/Action/Shoot/WeaponAmmoRuntime.as",
        "scripts/类定义/org/flashNight/arki/unit/Action/Shoot/WeaponFireCore.as",
        "scripts/类定义/org/flashNight/arki/unit/Action/Shoot/LongGunSubWeaponCore.as",
        "scripts/类定义/org/flashNight/arki/unit/Action/Shoot/FireCadenceState.as",
        "scripts/类定义/org/flashNight/neur/ScheduleTimer/EnhancedCooldownWheel.as",
        "scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Type/BulletTypesetter.as",
    ]
    lifecycle_sources = []
    for path in sorted((repo / "scripts/逻辑/装备函数").glob("*.as")):
        rel = path.relative_to(repo).as_posix()
        raw = path.read_bytes()
        manifest[rel] = hashlib.sha256(raw).hexdigest()
        lifecycle_sources.append({"source": rel, "text": raw.decode("utf-8-sig")})
    for rel in code_paths:
        manifest[rel] = hashlib.sha256((repo / rel).read_bytes()).hexdigest()
    return {
        "head": subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=repo, text=True).strip(),
        "items": items, "inactiveItems": inactive, "mods": mods, "subweapons": subweapons,
        "lifecycleSources": lifecycle_sources, "sourceSha256": manifest,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--repo", type=Path, required=True)
    args = parser.parse_args()
    print(json.dumps(extract(args.repo.resolve()), ensure_ascii=False, separators=(",", ":")))
