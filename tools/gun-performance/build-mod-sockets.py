#!/usr/bin/env python3
"""Compile per-skin attachment overrides into GunModSockets without runtime JSON.

The stock rails and their cut pivots stay in the series generator. mod-sockets.json
only records attachment-specific corrections. Use *Px pairs in original PNG
pixels. Other lengths are in local Flash units, *Scale values in percent except
lowerScale, which is the factor (0..1) used to fit underbarrel devices.
Run python tools/gun-performance/build-mod-sockets.py [--check] from the checkout.
"""
import argparse
import json
import math
from pathlib import Path

BASE = Path(__file__).resolve().parent
ROOT = BASE.parents[1]
TARGET = ROOT / "scripts/类定义/org/flashNight/arki/unit/Action/Shoot/GunModSockets.as"
START = "        // BEGIN generated mount rules"
END = "        // END generated mount rules"
FRAMES = {"root", "barrel", "pump", "cover", "mag", "cylinder", "bolt"}
STYLES = {"cap", "saddle", "cell", "rim", "cassette", "gauge"}
VALID = {
    "style": {"window", "crate", "gauge"}, "width": (3, 40),
    "railWidth": (10, 150), "glassX": (-400, 650), "glassY": (-320, 220),
    "accent": (0, 0xFFFFFF),
    "body": FRAMES, "upper": FRAMES, "side": FRAMES, "charm": FRAMES, "lower": FRAMES,
    "mountStyle": STYLES, "mountLight": {"ember", "fuel", "brass"}, "mountScale": (20, 150), "mountAngle": (-180, 180),
    "sideDx": (-150, 150), "sightDx": (-150, 150), "sightScale": (20, 150),
    "muzzleScale": (20, 150), "gripX": (-400, 650), "lowerX": (-400, 650),
    "lowerScale": (0.2, 1), "lowerDy": (-48, 48), "sightDy": (-48, 48),
    "charmDx": (-64, 64), "charmDy": (-64, 64),
}


def unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"duplicate socket key {key}")
        result[key] = value
    return result


def number(n):
    return type(n) in (int, float) and math.isfinite(n)


def compile_rule(key, opts, art, spec):
    values = {}
    if not opts or not isinstance(opts, dict):
        raise ValueError(f"{key}: expected an object with overrides")
    for prop, value in sorted(opts.items()):
        if prop == "mountPx":
            if not isinstance(value, list) or len(value) != 2 or not all(map(number, value)):
                raise ValueError(f"{key}: expected a PNG coordinate pair")
            ox, oy, scale = spec.get("registration", (art["originX"], art["originY"], art["zoom"]))
            if not scale > 0:
                raise ValueError(f"{key}: invalid PNG scale")
            values["mountX"] = round((value[0] - ox) / scale, 3)
            values["mountY"] = round((value[1] - oy) / scale, 3)
            continue
        bounds = VALID.get(prop)
        if isinstance(bounds, tuple):
            ok = number(value) and bounds[0] <= value <= bounds[1]
        else:
            ok = bounds is not None and type(value) is str and value in bounds
        if not ok:
            raise ValueError(f"{key}: invalid {prop} = {value!r}")
        values[prop] = value
    if "mountStyle" in opts and "mountPx" not in opts:
        raise ValueError(f"{key}: a port must have an explicit anchor")
    if "mountLight" in opts and opts.get("mountStyle") != "gauge":
        raise ValueError(f"{key}: indicator color supplied without a gauge")
    if ("glassX" in opts) != ("glassY" in opts):
        raise ValueError(f"{key}: provide both coordinates of the existing glass")
    return "".join(f"b.{name}={json.dumps(value)};" for name, value in values.items())


def build():
    atlas = json.loads((ROOT / "data/gun-atlas/atlas.v1.json").read_text("utf-8-sig"))["dressups"]
    profiles = json.loads((BASE / "series.json").read_text("utf-8-sig"))["profiles"]
    rules = json.loads((BASE / "mod-sockets.json").read_text("utf-8-sig"), object_pairs_hook=unique)
    grouped = {}
    for key, opts in sorted(rules.items()):
        spec = profiles.get(key, {})
        overrides = compile_rule(key, opts, atlas[key]["provenance"], spec)
        grouped.setdefault(overrides, []).append(key)
    lines = [START]
    for assignments, keys in grouped.items():
        condition = " || ".join("id==" + json.dumps(key, ensure_ascii=False) for key in keys)
        lines.append(f"        if ({condition}) {{{assignments}return;}}")
    lines.append(END)
    return "\n".join(lines), len(rules)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    cmd = parser.add_mutually_exclusive_group()
    cmd.add_argument("--check", action="store_true", help="fail if the generated block is stale")
    cmd.add_argument("--stdout", action="store_true", help="print the generated block only")
    args = parser.parse_args()
    block, count = build()
    if args.stdout:
        print(block)
        return
    original = TARGET.read_text(encoding="utf-8-sig")
    if original.count(START) != 1 or original.count(END) != 1 or original.index(START) >= original.index(END):
        raise SystemExit("missing or duplicated attachment generator markers")
    output = original[:original.index(START)] + block + original[original.index(END) + len(END):]
    if output != original:
        if args.check:
            raise SystemExit("stale GunModSockets.as; rerun build-mod-sockets.py")
        TARGET.write_bytes(output.encode("utf-8-sig"))
    print(f"[GunModSockets] {count} overrides verified")


if __name__ == "__main__":
    main()
