"""Validate accessory and native secondary weapons before building the optional header.

portPx uses the actual first-frame PNG. A removable accessory instead publishes a
live port under its own carrier. The main weapon's shell rules are independent.
"""
import math
from xml.etree import ElementTree as ET
from gun_source import read_json


def load_subweapon_cases(root):
    rules = read_json(root / "tools/gun-performance/subweapon-cases.json")
    atlas = read_json(root / "data/gun-atlas/atlas.v1.json")["dressups"]
    styles = read_json(root / "data/combat_visuals/effects.v1.json")["styles"]
    kinds = {s["linkage"] for s in styles if s["kind"] == "casing"}
    items = root / "data/items"
    definitions = {}
    for folder, tag in ((items, "item"), (items / "equipment_mods", "mod")):
        for path in ET.parse(folder / "list.xml").getroot().findall("items"):
            for host in ET.parse(folder / path.text.strip()).getroot().findall(tag):
                # The M7 registers the flamethrower from its lifecycle parameters.
                for sub in host.findall("subweapon") + host.findall(".//flamethrower"):
                    name = sub.findtext("name")
                    if not name or name in definitions or host.findtext("use") != "长枪":
                        raise ValueError(f"ambiguous secondary weapon: {name}")
                    definitions[name] = (host, sub)
    if not isinstance(rules, dict) or definitions.keys() != rules.keys():
        raise ValueError("secondary case coverage must match the live XML definitions")

    result = {}
    for name, (host, sub) in sorted(definitions.items()):
        rule = dict(rules[name])
        mode = rule.get("mode")
        fixed = host.tag == "item"
        if mode not in ("none", "shot", "reload"):
            raise ValueError(f"{name}: invalid ejection timing")
        expected = {"bullet", "reserve", "mode"}
        if mode != "none":
            expected.add("casing")
            if fixed:
                expected.add("portPx")
            if rule.get("casing") not in kinds:
                raise ValueError(f"{name}: missing casing art")
        if (rule.keys() != expected or rule["bullet"] != sub.findtext("bullet")
                or rule["reserve"] != sub.findtext("reserveName")):
            raise ValueError(f"{name}: invalid case fields or stale bullet/reserve")
        if mode == "reload" and sub.findtext("consumeMode") != "onLoadGroup":
            raise ValueError(f"{name}: no group reload")
        if "portPx" in rule:
            point = rule.pop("portPx")
            skin = host.findtext("data/dressup")
            source = atlas[skin]["provenance"]
            if (not isinstance(point, list) or len(point) != 2
                    or not all(type(n) in (int, float) and math.isfinite(n) for n in point)
                    or not source["zoom"] > 0):
                raise ValueError(f"{name}: invalid secondary port")
            rule["skin"] = skin
            rule["x"] = round((point[0] - source["originX"]) / source["zoom"], 3)
            rule["y"] = round((point[1] - source["originY"]) / source["zoom"], 3)
        result[name] = rule
    return result
