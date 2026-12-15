"""Validate emissive lifecycle configuration in the registered item sources.

The item XML is authoritative. This checker does not generate or edit gameplay data.
"""
import argparse
import json
import math
import re
from pathlib import Path
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]
ADAPTERS = {
    "static": None, "blood": "血色光剑初始化", "vocalist": "主唱光剑初始化",
    "libra": "光剑天秤初始化", "inductor": "电感切割刃初始化",
    "lion": "光刀狮子初始化", "capricorn": "光刃摩羯初始化",
    "greatsword": "大剑协议初始化",
}
BODY_USES = {"头部装备", "上装装备", "手部装备", "下装装备", "脚部装备"}
GUN_USES = {"长枪", "手枪"}
VALID_EMISSIVE_USES = BODY_USES | {"刀"} | GUN_USES
GROUPS = ("body", "blade", "gun", "auto")
PARAMS = {"group", "adapter", "radius", "energy", "color", "anchor", "channel"}


def inspect_item(item, path="fixture"):
    errors, bindings = [], []
    is_mod = item.tag == "mod"
    name = item.findtext("name", "")
    raw_use = item.findtext("use", "") or ""
    uses = [u.strip() for u in raw_use.split(",") if u.strip()]
    for life in item.iter("lifecycle"):
        count = 0
        callbacks = {n.text for n in life.iter("initRoutines")}
        for attr in life:
            init = attr.findtext("init/initRoutines")
            cycle = attr.findtext("cycle/cycleRoutines")
            if init != "装备自发光初始化" and cycle != "装备自发光周期":
                continue
            count += 1
            label = f"{path}: {name}/{attr.tag}"
            def fail(message):
                errors.append(f"{label}: {message}")
            if init != "装备自发光初始化":
                fail("emission requires its matching initializer")
            if attr.findtext("skillInteraction") != "independent" or attr.find("skill") is not None:
                fail("illumination must be independent of battle-skill ownership")
            params = attr.find("init/initParam")
            values = {} if params is None else {n.tag: (n.text or "").strip() for n in params}
            if params is None or len(values) != len(params):
                fail("missing or duplicate parameters")
            if set(values) - PARAMS:
                fail("unknown parameters: " + ",".join(sorted(set(values) - PARAMS)))
            group = values.get("group")
            adapter = values.get("adapter", "static")
            if group not in GROUPS:
                fail("group must be body, blade, gun, or auto")
            elif group == "body":
                if not uses or not all(u in BODY_USES for u in uses) or adapter != "static":
                    fail("body contributions require body equipment slots and static adapter")
                if cycle not in (None, "装备自发光周期"):
                    fail("body contribution has an unrelated cycle")
            elif group == "blade":
                if uses != ["刀"]:
                    fail("blade contributions require use=刀")
                if cycle != "装备自发光周期":
                    fail("dynamic blades require the emissive cycle")
            elif group == "gun":
                if not uses or not all(u in GUN_USES for u in uses) or adapter != "static":
                    fail("gun contributions require firearm slots and static adapter")
                if cycle != "装备自发光周期":
                    fail("gun contributions require the emissive cycle")
            elif group == "auto":
                if not is_mod:
                    fail("group=auto is only valid on equipment mods")
                if adapter != "static":
                    fail("group=auto requires static adapter")
                if not uses or not all(u in VALID_EMISSIVE_USES for u in uses):
                    fail("group=auto requires valid body/blade/gun slots")
                needs_cycle = any(u == "刀" or u in GUN_USES for u in uses)
                if needs_cycle and cycle != "装备自发光周期":
                    fail("weapon-capable group=auto mods require the emissive cycle")
                elif not needs_cycle and cycle not in (None, "装备自发光周期"):
                    fail("body-only group=auto mod has an unrelated cycle")
            if adapter not in ADAPTERS:
                fail("unknown state adapter")
            elif ADAPTERS[adapter] and ADAPTERS[adapter] not in callbacks:
                fail("state adapter has no corresponding authoritative initializer in this lifecycle")
            for key, low, high in (("radius", 1, 320), ("energy", 0, 2), ("color", 0, 0xFFFFFF)):
                try:
                    value = float(values[key])
                    if not math.isfinite(value) or not low <= value <= high or (key == "color" and value != int(value)):
                        raise ValueError()
                except (KeyError, ValueError, OverflowError):
                    fail(f"{key} is missing or outside its finite range")
            for key in ("anchor", "channel"):
                if key in values and (not values[key] or any(c in values[key] for c in ";,|\r\n")):
                    fail(f"invalid {key}")
            if is_mod and not values.get("channel"):
                fail("mod emissive contributions must declare an explicit channel")
            bindings.append({
                "name": name,
                "source": "mod" if is_mod else "item",
                "path": path,
                "group": group,
                "adapter": adapter,
                "params": values,
            })
        if count > 1:
            errors.append(f"{path}: {name}: duplicate emissive contribution in one lifecycle")
    return errors, bindings


def scan(root=ROOT):
    errors, bindings = [], []
    lights = json.loads((root / "data/combat_visuals/local_lights.v1.json").read_text(encoding="utf-8-sig"))
    peak = lights.get("muzzles", {}).get("枪火", {}).get("energy")
    if type(peak) not in (int, float) or not math.isfinite(peak) or not 0 <= peak <= 2:
        errors.append("ordinary muzzle must provide a finite equipment radial peak in [0, 2]")
    for entry in ET.parse(root / "data/items/list.xml").getroot().findall("items"):
        path = "data/items/" + entry.text.strip()
        for item in ET.parse(root / path).getroot().findall("item"):
            found_errors, found_bindings = inspect_item(item, path)
            errors.extend(found_errors)
            bindings.extend(found_bindings)
    seen_mod_channels = {}
    for entry in ET.parse(root / "data/items/equipment_mods/list.xml").getroot().findall("items"):
        path = "data/items/equipment_mods/" + entry.text.strip()
        for mod in ET.parse(root / path).getroot().findall("mod"):
            found_errors, found_bindings = inspect_item(mod, path)
            errors.extend(found_errors)
            bindings.extend(found_bindings)
            for b in found_bindings:
                ch = b["params"].get("channel")
                if ch:
                    if ch in seen_mod_channels:
                        errors.append(f"{path}: {b['name']}: duplicate mod channel '{ch}' (already used by {seen_mod_channels[ch]})")
                    else:
                        seen_mod_channels[ch] = b["name"]
    return errors, bindings


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    errors, bindings = scan()
    result = {
        "valid": not errors,
        "bindings": len(bindings),
        "sources": {s: sum(b["source"] == s for b in bindings) for s in ("item", "mod")},
        "groups": {g: sum(b["group"] == g for b in bindings) for g in GROUPS},
        "adapters": {a: sum(b["adapter"] == a for b in bindings) for a in ADAPTERS},
        "errors": errors,
    }
    if args.json:
        print(json.dumps(result, ensure_ascii=False, indent=2))
    else:
        print(("PASS" if not errors else "FAIL") + " equipment emissive: " + json.dumps(result, ensure_ascii=False))
    return 1 if errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
