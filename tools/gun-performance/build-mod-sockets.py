#!/usr/bin/env python3
"""Compile per-skin attachment overrides into the runtime table's mount column.

The stock rails and their cut pivots stay in the series generator. mod-sockets.json
only records attachment-specific corrections. Use *Px pairs in original PNG
pixels. Other lengths are in local Flash units, *Scale values in percent except
lowerScale, which is the factor (0..1) used to fit underbarrel devices.
Run python tools/gun-performance/build-mod-sockets.py [--check] from the checkout.
"""
import math

from gun_source import read_json, run_build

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
    "lowerScale": (0.2, 1), "lowerDy": (-48, 48), "launcherDy": (-48, 48), "sightDy": (-48, 48),
    "launcherGrip": {"handguard"},
    "shieldScale": (40, 100),
    "charmDx": (-64, 64), "charmDy": (-64, 64),
}


def number(n):
    return type(n) in (int, float) and math.isfinite(n)


def compile_rule(key, opts, art, spec):
    values = {}
    if not opts or not isinstance(opts, dict):
        raise ValueError(f"{key}: expected an object with overrides")
    for prop, value in sorted(opts.items()):
        if prop in ("mountPx", "shieldPx"):
            if not isinstance(value, list) or len(value) != 2 or not all(map(number, value)):
                raise ValueError(f"{key}: expected a PNG coordinate pair")
            ox, oy, scale = spec.get("registration", (art["originX"], art["originY"], art["zoom"]))
            if not scale > 0:
                raise ValueError(f"{key}: invalid PNG scale")
            values[prop[:-2] + "X"] = round((value[0] - ox) / scale, 3)
            values[prop[:-2] + "Y"] = round((value[1] - oy) / scale, 3)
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
    if ("shieldScale" in opts) != ("shieldPx" in opts):
        raise ValueError(f"{key}: provide both a shield seat and a scale")
    if "mountLight" in opts and opts.get("mountStyle") != "gauge":
        raise ValueError(f"{key}: indicator color supplied without a gauge")
    if ("glassX" in opts) != ("glassY" in opts):
        raise ValueError(f"{key}: provide both coordinates of the existing glass")
    return values


def build(root, atlas, profiles):
    rules = read_json(root / "tools/gun-performance/mod-sockets.json")
    mounts = {}
    for key, opts in sorted(rules.items()):
        if key not in atlas:
            raise ValueError(f"{key}: unknown socket target")
        mounts[key] = compile_rule(key, opts, atlas[key]["provenance"], profiles.get(key, {}))
    return mounts


if __name__ == "__main__":
    run_build()
