"""Audit 405 original silhouettes against reviewed cutouts, sockets and bores.

    python -B tools/gun-performance/test-gun-geometry.py
    python -B tools/gun-performance/test-gun-geometry.py --manifest tmp/gun-performance/equipment-.../manifest.json

Without a manifest the four duplicate equipment names are resolved with the
same pinned, headless FFDec exporter as build-series.py --export-equipment.
No screenshot, animation clock or deployed runtime is exercised by this test.
"""
import argparse
from collections import Counter
import hashlib
import json
import math
from pathlib import Path
import runpy
import tempfile

import numpy as np
from PIL import Image
from gun_coatings import expand, variants

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
RIFLE_CUTS = runpy.run_path(str(HERE / "build_pilot.py"))["PATHS"]
EXPORT = runpy.run_path(str(HERE / "build-series.py"))["verify_equipment"]
RASTER = runpy.run_path(str(HERE / "build-pixel-probes.py"))["raster"]


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def require(condition, message):
    if not condition:
        raise ValueError(message)


def edges(points):
    return list(zip(points, points[1:] + points[:1]))


def inside(point, segments):
    x, y = point
    result = False
    for (l, t), (r, b) in segments:
        if (t > y) != (b > y) and x < l + (y - t) * (r - l) / (b - t):
            result = not result
    return result


def side(a, b, c):
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])


def proper_crossing(segments):
    for j, (a, b) in enumerate(segments):
        for c, d in segments[j+1:]:
            if side(a, b, c)*side(a, b, d) < 0 and side(c, d, a)*side(c, d, b) < 0:
                return True
    return False


def raster(points, shape):
    # Same pixel-centre fill as the CS6 fixture selector. Crop around the
    # contour to avoid repeatedly allocating camera-sized coordinate grids.
    h, w = shape
    left = max(0, math.floor(min(points[::2])))
    top = max(0, math.floor(min(points[1::2])))
    right = min(w, math.ceil(max(points[::2])))
    bottom = min(h, math.ceil(max(points[1::2])))
    if left >= right or top >= bottom:
        raise ValueError("Entire contour lies outside its preview")
    shifted = [v - (top if i % 2 else left) for i, v in enumerate(points)]
    result = np.zeros(shape, dtype=bool)
    result[top:bottom, left:right] = RASTER(shifted, (bottom-top, right-left))
    return result


def exterior(air):
    """8-connected components of low-alpha pixels touching the image edge.

    Link horizontal spans, including diagonal neighbours. This excludes
    enclosed negative space such as FSC7's black lever recess. The region is
    an art review signal, not a claim about pixels after screen scaling.
    """
    previous, spans, parent = [], [], [0]
    height, width = air.shape

    def root(label):
        while label != parent[label]:
            parent[label] = parent[parent[label]]
            label = parent[label]
        return label

    transitions = np.diff(np.pad(air.astype(np.int8), ((0, 0), (1, 1))), axis=1)
    for y, row in enumerate(transitions):
        current = []
        cursor = 0
        for left, right in np.flatnonzero(row).reshape(-1, 2):
            border = left == 0 or right == width or y in (0, height-1)
            mark = 0 if border else len(parent)
            if mark:
                parent.append(mark)
            while cursor < len(previous) and previous[cursor][1] < left:
                cursor += 1
            for start, _, previous_mark in previous[cursor:]:
                if start > right:
                    break
                other = root(previous_mark)
                parent[max(mark, other)] = min(mark, other)
                mark = min(mark, other)
            current.append((left, right, mark))
            spans.append((y, left, right, mark))
        previous = current
    result = np.zeros_like(air)
    for y, left, right, mark in spans:
        if root(mark) == 0:
            result[y, left:right] = True
    return result


def deep_air(air):
    padded = np.pad(air, 1)
    h, w = air.shape
    return np.logical_and.reduce([padded[y:y+h, x:x+w] for y in range(3) for x in range(3)])


def source(root, manifest, key, row, g):
    if row.get("sourceOverride"):
        meta = manifest["exports"][key]
        require((meta["characterId"], meta["swf"], meta["librarySha256"], meta["registration"]) ==
                (row["characterId"], row["library"], row["librarySha256"], row["registration"]),
                key+" wrong equipment source")
        path = (root / meta["pngUri"]).resolve()
        require(path.is_relative_to(root.resolve()) and sha(ROOT / meta["swf"]) == meta["librarySha256"],
                key+" mismatched SWF or path")
    else:
        prov = g["provenance"]
        path = ROOT / prov["pngUri"]
        require([prov["originX"], prov["originY"], prov["zoom"]] == row["registration"],
                key+" preview registration")
    require(sha(path) == row["sha256"], key+" preview digest changed")
    with Image.open(path) as im:
        return np.asarray(im.convert("RGBA"))[:, :, 3]


def audit(key, r, g, alpha, stats, held_root):
    u, v, z = r["registration"]
    require(z == 2, key+" expected 2x source")
    pilot = key in RIFLE_CUTS
    paths = RIFLE_CUTS[key] if pilot else r["paths"]
    occupied = np.zeros_like(alpha, dtype=bool)
    air = alpha < 128
    outside = None
    grip = g["anchors"]["hands"]["mainHandGrip"]
    hand_point = (u + z*grip["x"], v + z*grip["y"])
    x0, y0 = r.get("idleOffsetX", 0), r.get("idleOffsetY", 0)
    require(not (x0 or y0) or r.get("tipReference") == "original", key+" missing bore space")
    holes = {}
    for role, coords in paths.items():
        if not coords:
            require(role == "mag" and r.get("hiddenLength", 0)>0, key+" empty "+role)
            stats["drawnOnlyParts"] += 1
            continue
        stats["contours"] += 1
        segments = edges(list(zip(coords[::2], coords[1::2])))
        require(not proper_crossing(segments), key+" self crossing "+role)
        if role.startswith("mag") and r.get("mechanism") != "grip":
            require(not inside(hand_point, segments), key+" cut through primary grip")
        mask = raster(coords, alpha.shape)
        require(not (occupied & mask).any(), key+" overlapping cut: "+role)
        require((mask & (alpha >= 128)).any(), key+" empty visible art: "+role)
        occupied |= mask
        if role == "port" and "ventStroke" in r:
            # The pressure indicator must remain on painted metal throughout
            # its short in-plane movement. The real reservoir stays locked.
            yy, xx = np.where(mask)
            rx, ry = r["ventStroke"]
            for t in np.linspace(0, 1, 13):
                vx, vy = xx + round(z*t*rx), yy + round(z*t*ry)
                require(vx.min() >= 0 and vx.max() < alpha.shape[1] and
                        vy.min() >= 0 and vy.max() < alpha.shape[0] and
                        not air[vy, vx].any(), key+" valve crosses the silhouette")
            stats["valves"] += 1
        # Guard only cut-following recesses. The pilot has bespoke artwork.
        token = role.rstrip("23")
        if pilot or (token != "port" and (token != "bolt" or r.get("externalBolt") or
                                         r["mechanism"] == "grip")):
            continue
        if r.get("recessFor") == token:
            recess = raster(r["recessPx"], alpha.shape)
            require(not (recess & ~mask).any(), key+" backing exceeds moving cut")
            require(not (recess & air).any(), key+" custom backing in transparent area")
            mask = recess
            stats["recesses"] += 1
        if not (mask & air).any():
            continue
        if outside is None:
            outside = exterior(air)
        exposed = mask & outside
        if exposed.any():
            holes[role] = int(exposed.sum())
            stats["edgePixels"] += holes[role]
            require(not (exposed & deep_air(air)).any(), key+" "+role+" dark backing in exterior air")
    tip = r.get("tipPx")
    if not tip:
        xy = g["anchors"]["muzzle"]["visualTip"]
        tip = [u+z*xy["x"], v+z*xy["y"]]
    y, x = np.nonzero(~air)

    def distance(point):
        return math.sqrt(float(np.min((x+.5-point[0])**2+(y+.5-point[1])**2)))/z

    if (r.get("mechanism") == "rotary" or r.get("supplyKind") == "drum"
            or (r.get("mechanism") == "pod" and r.get("rearFeed"))):
        require(distance(r["feedPx"]) < 1, key+" feed target outside first-frame artwork")
        stats["feedContacts"] += 1
        if r.get("mechanism") == "rotary" and r.get("payloadOnly"):
            require(not paths and r["nativeFire"] and r["nativeBore"], key+" motor must remain fixed")
            stats["fixedMotorFeeds"] += 1
    gap = distance(tip)
    # A two-prong muzzle can end in the narrow gap between its prongs.
    # A live native gun may be folded or use a completely different frame.
    if r.get("nativeBore"):
        stats["nativeReferences"] += 1
    else:
        stats["calibrated"] += 1
        require(gap <= 4, key+f" review bore: {gap:.2f} local units from first-frame art")
    for slot, xy in r.get("socketPx", {}).items():
        require(distance(xy) <= 4, key+" detached equipment anchor "+slot)
        stats["equipmentPins"] += 1
    if r.get("supportPx"):
        point = r["supportPx"]
        if not r.get("supportSource"):
            require(distance(point) <= 4, key+" detached fixed support")
            stats["fixedSupportPins"] += 1
        else:
            # The unfolded front support does not exist in the first frame.
            ref = r["supportSource"]
            wanted = [point[0] + x0*z, point[1] + y0*z]
            require(math.dist(wanted, ref["heldPx"]) < 0.001, key+" wrong held registration")
            stats["heldSupportReferences"] += 1
            if held_root:
                for frame, expected in ref["frameSha256"].items():
                    sprite = "DefineSprite_"+str(ref["characterId"])+"_"+key
                    files = list(held_root.rglob(sprite+"/"+frame+".png"))
                    require(len(files) == 1 and sha(files[0]) == expected, key+" held support source "+frame)
                    with Image.open(files[0]) as im:
                        pixel = im.convert("RGBA").getpixel(tuple(round(v) for v in wanted))
                    require(pixel[3] >= 128, key+" floating support in frame "+frame)
                    stats["heldSupportFramesChecked"] += 1
    return {"exposedEdgePixels": holes, "nearestTipInk": round(gap, 4),
            "nativeReference": bool(r.get("nativeBore"))}


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--manifest", type=Path, help="Existing verified equipment export manifest")
    cli.add_argument("--java", type=Path)
    cli.add_argument("--held-root", type=Path, help="Optional FFDec 2x sprite frames for held support checks")
    cli.add_argument("--report", type=Path, help="Optional detailed JSON output")
    args = cli.parse_args()
    atlas = read(ROOT / "data/gun-atlas/atlas.v1.json")["dressups"]
    series = expand(ROOT, read(HERE / "series.json")["profiles"], profiles=True)
    coatings = variants(ROOT)
    rows = {**read(HERE / "pilot-sources.json"), **read(HERE / "batch32.json")["profiles"], **series}
    require(len(rows) == 405 and set(rows) == set(atlas), "incomplete gun registry")
    path = args.manifest
    if not path:
        repository = ROOT / "tmp/gun-performance"
        repository.mkdir(parents=True, exist_ok=True)
        storage = Path(tempfile.mkdtemp(prefix="geometry-", dir=repository))
        EXPORT(ROOT, series, storage, args.java)
        path, = storage.glob("equipment-*/manifest.json")
    manifest = read(path)
    stats = Counter()
    rows_out = {}
    for key, r in rows.items():
        g = atlas[key]
        alpha = source(path.parent, manifest, key, r, g)
        if key in coatings:
            donor = coatings[key]["source"]
            expected = source(path.parent, manifest, donor, series[donor], atlas[donor])
            require(np.array_equal(alpha >= 128, expected >= 128), key+" changed coating silhouette")
            stats["coatingPairs"] += 1
        rows_out[key] = audit(key, r, g, alpha, stats, args.held_root)
    summary = {"pass": True, "skins": len(rows), **stats, "scope": "static PNG and local contour geometry"}
    if args.report:
        args.report.write_text(json.dumps({"summary": summary, "rows": rows_out},
                                         ensure_ascii=False, indent=2)+"\n", encoding="utf8")
    print(json.dumps(summary, ensure_ascii=False))


if __name__ == "__main__":
    main()
