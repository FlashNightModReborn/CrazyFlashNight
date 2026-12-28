"""Compile player-only casing exceptions, preserving XML bullet properties and AI fire."""
from xml.etree import ElementTree as ET

from gun_source import field, read_json, run_build, unique


def collect(root, atlas):
    data = ET.parse(root / "data/items/bullets_cases.xml")
    bullets = data.findall("bullet")
    cases = unique((q.findtext("name"), q.findtext("shell/casing")) for q in bullets)
    # Some exported metal casings have no XML projectile of their own.
    # Require both an authoring recipe and a matching rendered atlas entry.
    effects = read_json(root / "data/combat_visuals/effects.v1.json")
    by_kind = [unique((row["linkage"], row["index"]) for row in effects[section]
                      if row["kind"] == "casing") for section in ("recipe", "styles")]
    kinds = {name for name, index in by_kind[0].items() if by_kind[1].get(name) == index}
    overrides = read_json(root / "tools/gun-performance/case-overrides.json")
    if not isinstance(overrides, dict) or overrides.keys() - atlas.keys():
        raise ValueError("unknown gun casing override")
    for template in data.findall("chainTemplate"):
        links = unique((e.findtext("material"), e.findtext("casing"))
                       for e in template.findall("shell/casingMap/entry"))
        for b in bullets:
            material = b.findtext("chainUnit/material")
            if material in links:
                name = template.findtext("prefix") + "-" + b.findtext("name")
                if name in cases:
                    raise ValueError(f"duplicate bullet {name}")
                cases[name] = links[material]

    policy = {}
    for key, gun in sorted(atlas.items()):
        flags = gun["gameplayFlags"]
        timing = gun["classification"]["shellEjectionTiming"]
        ammo = flags["clipname"]
        bullet = flags["bullet"]
        if key in overrides:
            spec = overrides[key]
            if (timing == "none" or cases.get(bullet) or not isinstance(spec, dict)
                    or spec.keys() != {"bullet", "clipname", "casing"}
                    or spec["bullet"] != bullet or spec["clipname"] != ammo
                    or not isinstance(spec["casing"], str) or spec["casing"] not in kinds):
                raise ValueError(f"{key}: invalid fallback for {bullet!r} and {ammo!r}")
        if timing == "none":
            policy[key] = "!"
        elif not cases.get(bullet):
            # Only supply a missing prop for this skin's primary projectile.
            if key in overrides:
                material = overrides[key]["casing"]
            elif "榴弹" in ammo or bullet == "榴弹" or "火箭弹" in ammo or bullet == "加农炮弹":
                material = "能量榴弹弹壳"
            elif "霰弹" in ammo or "鹿弹" in ammo:
                material = "霰弹弹壳"
            elif ammo == "能量电池":
                material = "能量弹壳"
            elif "手枪" in ammo or "冲锋枪" in ammo or ammo == "金币":
                material = "手枪弹壳"
            else:
                material = "步枪弹壳"
            if material not in kinds or not bullet or "|" in bullet or "|" in material:
                raise ValueError(f"{key}: invalid casing rule {bullet!r}, {material!r}")
            policy[key] = field(bullet + "|" + material)
    return policy


if __name__ == "__main__":
    run_build()

