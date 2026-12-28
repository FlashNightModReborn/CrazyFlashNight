#!/usr/bin/env python3
"""Read-only neutral-pose checks for XML-installed accessories.

Run python -X utf8 -B tools/gun-performance/test-mod-contact.py. Use
--equipment path/to/manifest.json for the four alternate equipment SWFs.
Without this manifest their vector/clearance checks run, but PNG comparison
is explicitly skipped. Supply an export from build-series.py --export-equipment.

This compares real AS2 polygon fills and authored alpha, not a Flash screenshot.
It cannot prove visibility through native masks, animation frames or hands.
Single-item and prerequisite-rail checks are not a search over every loadout.
"""
import argparse
import collections
import hashlib
import json
from pathlib import Path
import runpy
import subprocess
import xml.etree.ElementTree as ET

import numpy as np
from PIL import Image
from gun_coatings import expand

BASE = Path(__file__).resolve().parent
ROOT = BASE.parents[1]


def read(path):
    return json.loads(path.read_text("utf-8-sig"))


def collect():
    # Keep the source scanner's active lists and native TagManager rules.
    scanner = runpy.run_path(str(ROOT / "tools/fire-cadence/balance-extract.py"))
    raw = scanner["extract"](ROOT)
    data = {key: raw[key] for key in ("items", "mods")}
    xml = ET.parse(ROOT / "data/equipment/equipment_config.xml")
    data["tiers"] = {node.get("name"): node.get("key") for node in xml.findall(".//TierMapping")}
    result = subprocess.run(["node", str(BASE / "test-mod-contact.cjs"), "--draw"], cwd=ROOT,
                            input=json.dumps(data, ensure_ascii=False).encode("utf-8"),
                            stdout=subprocess.PIPE, check=True)
    return json.loads(result.stdout)


def alpha_source(name, profile, art, equipment):
    source = art["provenance"]
    if profile.get("sourceOverride"):
        if equipment is None:
            return None
        directory, exports = equipment
        drawing = exports[name]
        path = directory / drawing["pngUri"]
        if (drawing["registration"] != profile["registration"] or
                drawing["librarySha256"] != profile["librarySha256"] or
                drawing["characterId"] != profile["characterId"]):
            raise ValueError("alternate equipment mismatch " + name)
        origin = drawing["registration"]
    else:
        path = ROOT / source["pngUri"]
        origin = [source["originX"], source["originY"], source["zoom"]]
    if profile and (profile["registration"] != origin or
                    profile["sha256"] != hashlib.sha256(path.read_bytes()).hexdigest()):
        raise ValueError("stale registration or PNG " + name)
    with Image.open(path) as img:
        alpha = np.array(img.convert("RGBA").getchannel("A")) > 128
    return (*origin, alpha)


def painted(x, y, paths):
    """Even-odd rasterization at pixel centers. Strokes alone do not count."""
    result = np.zeros_like(x, dtype=bool)
    for ring in paths:
        interior = np.zeros_like(result)
        for (ax, ay), (bx, by) in zip(ring, ring[1:] + ring[:1]):
            if ay != by:
                interior ^= ((y > ay) != (y > by)) & (x < ax + (y - ay) * (bx - ax) / (by - ay))
        result |= interior
    return result


def grid(fills, scale, ox=0, oy=0):
    points = np.array([pt for ring in fills for pt in ring])
    low = np.floor(points.min(axis=0) * scale + [ox, oy]).astype(int) - 2
    high = np.ceil(points.max(axis=0) * scale + [ox, oy]).astype(int) + 2
    iy, ix = np.mgrid[low[1]:high[1], low[0]:high[0]]
    return ix, iy, (ix + .5 - ox) / scale, (iy + .5 - oy) / scale


def adjacent(mask):
    pad = np.pad(mask, 1)
    return pad[:-2, 1:-1] | pad[2:, 1:-1] | pad[1:-1, 2:] | pad[1:-1, :-2]


def contact(art, case):
    ox, oy, scale, alpha = art
    fills = case["fills"]
    if case["tag"] == "挂饰":
        fills = fills[:2]  # Only the attachment pin can support the pendant.
    plate = case.get("plate") or []
    ix, iy, x, y = grid(fills + plate, scale, ox, oy)
    h, w = alpha.shape
    valid = (ix >= 0) & (iy >= 0) & (ix < w) & (iy < h)
    stock = np.zeros_like(valid)
    stock[valid] = alpha[iy[valid], ix[valid]]
    # A shared edge can lie between two pixel centers. Require two adjacent
    # pixels, or a solid intersection. Reject a separate, floating rail too.
    vicinity = stock | adjacent(stock)
    for ring in fills:
        if np.count_nonzero(painted(x, y, [ring]) & vicinity) >= 2:
            return True
    part = painted(x, y, fills)
    for ring in plate:
        pad = painted(x, y, [ring])
        if (pad & (stock | adjacent(stock))).any():
            stock |= pad
    return np.count_nonzero(part & (stock | adjacent(stock))) >= 2


def crosses_magazine(case, magazines):
    # Drawn-only, fully recessed magazines have no visible cut at neutral.
    magazines = [loop for loop in magazines if loop]
    if not magazines or case["tag"] != "下导轨":
        return False
    fills = case["fills"]
    # Broad phase. A muzzle-side receiver and a buttstock magazine usually
    # have disjoint horizontal ranges even when their heights overlap.
    left = min(pt[0] for path in fills for pt in path)
    if all(max(loop[::2]) <= left for loop in magazines):
        return False
    _, _, x, y = grid(fills, 4)
    mag = [list(zip(loop[::2], loop[1::2])) for loop in magazines]
    return (painted(x, y, mag) & painted(x, y, fills)).any()


def blocked_outlet(case, magazines):
    """Trace forward in skin space from the center of the drawn barrel face."""
    if case["tag"] != "下导轨" or case["key"] in ("战术握把", "矢量偏转枪盾"):
        return False
    points = [point for ring in case["fills"] for point in ring]
    tip = max(x for x, _ in points)
    face = [y for x, y in points if x == tip]
    height = (min(face) + max(face)) * 0.5
    for coords in magazines:
        ring = list(zip(coords[::2], coords[1::2]))
        for (ax, ay), (bx, by) in zip(ring, ring[1:] + ring[:1]):
            if (ay > height) != (by > height):
                if ax + (bx - ax) * (height - ay) / (by - ay) > tip:
                    return True
    return False


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--equipment", type=Path, help="alternate SWF equipment manifest")
    args = parser.parse_args()
    equipment = (args.equipment.parent, read(args.equipment)["exports"]) if args.equipment else None
    graphics = read(ROOT / "data/gun-atlas/atlas.v1.json")["dressups"]
    profiles = read(BASE / "pilot-sources.json")
    profiles.update(read(BASE / "batch32.json")["profiles"])
    profiles.update(expand(ROOT, read(BASE / "series.json")["profiles"], profiles=True))
    rows = collect()
    if set(rows) != set(graphics) or set(rows) != set(profiles):
        raise SystemExit("incomplete dressup enumeration")
    failed, skipped = [], []
    omissions = collections.Counter()
    eligible, drawn, sampled = collections.Counter(), collections.Counter(), collections.Counter()
    for name, row in rows.items():
        art = alpha_source(name, profiles.get(name, {}), graphics[name], equipment)
        if art is None:
            skipped.append(name)
        for case in row["cases"]:
            key = case["key"]
            eligible[key] += 1
            if not case["fills"]:
                omissions[case["omitted"]] += 1
                continue
            drawn[key] += 1
            if crosses_magazine(case, row["mag"]):
                failed.append(f"{name} {key} magazine collision")
            if blocked_outlet(case, row["mag"]):
                failed.append(f"{name} {key} magazine ahead of outlet")
            if art is not None:
                sampled[key] += 1
                for fills in case.get("hardware", [case["fills"]]):
                    if not contact(art, dict(case, fills=fills)):
                        p = fills[0][0]
                        failed.append(f"{name} {key} no source contact near {p[0]:.1f},{p[1]:.1f}")
    print("[GunModContact] profiles", len(rows), "eligible", sum(eligible.values()),
          "drawn", sum(drawn.values()), "tested", sum(sampled.values()), "failures", len(failed))
    if omissions:
        print("Preserved originals", dict(omissions))
    if skipped:
        print("PNG unavailable without --equipment", ", ".join(skipped))
    for key in sorted(eligible):
        print(f"  {key} eligible={eligible[key]} rendered={drawn[key]} PNG={sampled[key]}")
    if any(not drawn[key] or not sampled[key] for key in eligible) or not sampled:
        raise SystemExit("missing sample coverage")
    if failed:
        raise SystemExit("\n".join(failed))


if __name__ == "__main__":
    main()
