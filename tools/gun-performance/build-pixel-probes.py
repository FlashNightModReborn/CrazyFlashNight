"""Derive independent native pixel checks from pinned batch geometry and original alpha."""
import argparse
import sys
import hashlib
import json
from pathlib import Path

import numpy as np
from PIL import Image


ROOT = Path(__file__).resolve().parents[2]
PACKAGES = ("flashswf/arts/things.swf", "flashswf/arts/new/原体融合生物.swf", "flashswf/arts/new/3XD的素材.swf")
DROP_CASES = {
    "枪-长枪-M16A1": ("长枪", 1),
    "枪-长枪-AK74": ("长枪", -1),
    "枪-手枪-M3SMG": ("手枪", 1),
    "枪-手枪-MAC10": ("手枪2", -1),
    "枪-手枪-TMP": ("手枪", 1),
    "枪-长枪-Vepr12": ("长枪", -1),
}


def raster(coords, shape):
    """Even/odd fill at pixel centres, independent of Flash winding and source opacity."""
    if len(coords) % 2 or len(coords) < 6:
        raise ValueError("Malformed contour")
    xy = list(zip(coords[::2], coords[1::2]))
    segments = list(zip(xy, xy[1:] + xy[:1]))
    if sum(x * v - u * y for (x, y), (u, v) in segments) <= 0:
        raise ValueError("Expected clockwise contour")
    ys, xs = np.ogrid[:shape[0], :shape[1]]
    ys, xs = ys + .5, xs + .5
    inside = np.zeros(shape, dtype=bool)
    for (x, y), (u, v) in segments:
        if v != y:
            inside ^= ((ys > y) != (ys > v)) & (xs < x + (ys - y) * (u - x) / (v - y))
    return inside


class NoVisibleSample(ValueError):
    """Physical raster limitation. Not an assertion or a failed run."""


def select_point(mask, image, origin, label):
    """Find an opaque square deep inside the cut, preferring locally uniform colour."""
    # The AS2 fixture moves every part down by 176 local units at 2x.
    ox, oy, scale = origin
    if scale != 2:
        raise ValueError(f"Unexpected preview zoom: {label}")
    height, width = mask.shape
    ys, xs = np.ogrid[:height, :width]
    mask = mask & (image[:, :, 3] >= 190)
    mask &= (xs - ox > -696) & (xs - ox < 808) & (ys - oy > -246) & (ys - oy < 240)
    if height > 352:
        mask[:-352] &= image[352:, :, 3] < 8
    # Erode a tightly cropped support. Keep at least the 3x3 probe patch.
    ys, xs = np.nonzero(mask)
    if not len(xs):
        raise NoVisibleSample(f"No opaque pixels: {label}")
    left, top = xs.min(), ys.min()
    current = mask[top:ys.max()+1, left:xs.max()+1]
    depth = 0
    while depth < 16:
        p = np.pad(current, 1)
        h, w = current.shape
        eroded = (p[:h, :w] & p[:h, 1:w+1] & p[:h, 2:] &
                  p[1:h+1, :w] & p[1:h+1, 1:w+1] & p[1:h+1, 2:] &
                  p[2:, :w] & p[2:, 1:w+1] & p[2:, 2:])
        if not eroded.any():
            break
        current = eroded
        depth += 1
    if depth < 1:
        raise NoVisibleSample(f"No 3x3 opaque sample: {label}")
    yy, xx = np.nonzero(current)
    yy += top
    xx += left
    rgb = image[:, :, :3].astype(np.int16)
    delta = sum(np.abs(rgb[yy + dy, xx + dx] - rgb[yy, xx]).sum(axis=1)
                for dx, dy in ((-1, 0), (0, -1), (1, 0), (0, 1)))
    centre = (xx - xs.mean()) ** 2 + (yy - ys.mean()) ** 2
    score = delta + centre / max(1, centre.max()) * 2.0
    best = np.argmin(score)
    # The AS2 camera translation is integral and getPixel32 rounds to the nearest pixel.
    return [round((int(xx[best]) - ox) / scale, 3), round((int(yy[best]) - oy) / scale, 3)]


SERIES_LIBRARIES = ("公共素材位0", "偷吃屑鱼坟头贡品")
SERIES_PACKAGES = PACKAGES + tuple(f"flashswf/arts/new/{name}.swf" for name in SERIES_LIBRARIES)
# SWF paths and RSL linkage IDs differ for one of these packages.
EXTENDED_LIBRARIES = {
    "flashswf/arts/new/3102&Leave.swf": "3102&Leave",
    "flashswf/arts/new/Au的素材.swf": "Au的素材",
    "flashswf/arts/new/Codex专用素材.swf": "Codex专用素材",
    "flashswf/arts/new/PTXOA馆长_JohnWick系列.swf": "PTXOA馆长_JohnWick系列",
    "flashswf/arts/new/fs配置素材.swf": "fs配置素材",
    "flashswf/arts/new/乔恩.swf": "乔恩",
    "flashswf/arts/new/伊恩的素材.swf": "伊恩的素材",
    "flashswf/arts/new/侨仔.swf": "侨仔",
    "flashswf/arts/new/公共素材位1.swf": "公共素材位1",
    "flashswf/arts/new/公共素材位2.swf": "公共素材位2",
    "flashswf/arts/new/变体武器.swf": "变体武器",
    "flashswf/arts/new/天网豪华单间.swf": "天网豪华单间",
    "flashswf/arts/new/无名氏的宝库.swf": "无名氏的宝库",
    "flashswf/arts/new/雾人装备调整.swf": "雾人调整装备",
    "flashswf/arts/new/黑洞军工.swf": "黑洞军工",
    "flashswf/arts/things切割.swf": "things切割"
}
SERIES_MECHANISMS = set("bolt box break canister cylinder drum energy gate grip internal lever pump rear rock top topbreak tube up".split())


def series_jobs(root, read, inputs, atlas, extended):
    """Static placements from five real RSLs. Record omissions, never skip a failed point."""
    # Keep the geometry of the reviewed donor and probe the actual variant
    # bitmap at the same registration, including transparent cut boundaries.
    sys.path.insert(0, str(ROOT / "tools/gun-performance"))
    from gun_coatings import expand
    read("tools/gun-performance/coating-variants.json")
    rows = expand(root, json.loads(read("tools/gun-performance/series.json"))["profiles"], profiles=True)
    libraries = SERIES_PACKAGES + (tuple(EXTENDED_LIBRARIES) if extended else ())
    for path in libraries:
        if path not in inputs:
            read(path)
    jobs, omitted, kinds = [], {}, set()
    for name, row in sorted(rows.items()):
        skin = atlas[name]
        source = skin["provenance"]
        reason = None
        if row["library"] not in libraries:
            reason = "outside_selected_rsl"
        elif source["sourceConflict"]:
            reason = "ambiguous_linkage"
        elif row.get("liveTexture") or row.get("nativeBore") or row.get("nativeFire"):
            reason = "native_timeline_or_emitter"
        if reason:
            omitted[name] = reason
            continue
        origin = [source["originX"], source["originY"], source["zoom"]]
        uri = source["pngUri"]
        read(uri)
        if not (source["swf"] == row["library"] and
                row["librarySha256"] == inputs[source["swf"]] == source["swfSha256"] and
                origin == row["registration"] and inputs[uri] == row["sha256"] and
                source["existingMarkers"]["枪口位置"] == row["marker"]):
            raise ValueError(f"Stale native series fixture: {name}")
        with Image.open(root / uri) as frame:
            image = np.asarray(frame.convert("RGBA"))
        union = np.zeros(image.shape[:2], dtype=bool)
        parts = []
        for role, coords in row["paths"].items():
            if not coords and role == "mag" and row.get("hiddenLength", 0) > 0:
                continue  # no visible area to punch; test the drawn column separately
            shape = raster(coords, union.shape)
            if (shape & union).any():
                raise ValueError(f"Overlapping contours: {name} {role}")
            union |= shape
            try:
                point = select_point(shape, image, origin, f"{name} {role}")
            except NoVisibleSample as exc:
                omitted[name] = f"no_safe_3x3_probe: {role}: {exc}"
                break
            parts.append([role.rstrip("23"), *point])
        if name in omitted:
            continue
        if not parts:
            omitted[name] = "no_visible_cut: emitter or entirely hidden part"
            continue
        try:
            control = select_point(~union, image, origin, f"{name} body")
        except NoVisibleSample as exc:
            omitted[name] = f"no_static_3x3_control: {exc}"
            continue
        kind = row["mechanism"]
        kinds.add(kind)
        pin = row["marker"]
        ox, oy, zoom = origin
        tx, ty = row["tipPx"]
        bore = [pin["x"], pin["y"], round((tx-ox)/zoom, 3), round((ty-oy)/zoom, 3)]
        jobs.append([name, control, parts, len(row["paths"]), skin["identity"]["slotUse"],
                     kind, row.get("hiddenLength", 0), bore])
    if not SERIES_MECHANISMS <= kinds or len(jobs) < 104:
        raise ValueError(f"Series coverage regressed: {len(jobs)} cases, missing {sorted(SERIES_MECHANISMS-kinds)}")
    if extended:
        # The seventh pilot is a separate RSL appearance, not a second
        # probe of the base M4. Reference points are in its own skin space.
        label = "枪-长枪-M4A1狱火"
        source = atlas[label]["provenance"]
        pilot = json.loads(read("tools/gun-performance/pilot-sources.json"))[label]
        read(source["pngUri"])
        if (inputs[source["pngUri"]] != pilot["sha256"] or
                source["swfSha256"] != inputs[source["swf"]] or
                pilot["registration"] != [252.2, 144.6, 2.0]):
            raise ValueError("The additional pilot needs its own reference samples")
        probes = [["mag", 56.9, 21.7], ["port", 54.4, -39.3], ["bolt", -17.6, -49.3]]
        jobs.append([label, [21.4, -40.3], probes, 3, "长枪", "pilot", 0, None])
    stats = {"guns": len(jobs), "cuts": sum(len(job[2]) for job in jobs), "mechanisms": len(kinds),
             "hidden": sum(bool(job[6]) for job in jobs), "kinds": sorted(kinds), "omitted": omitted}
    return jobs, stats


def build(root=ROOT, series=False, extended=False):
    inputs = {}

    def read(path):
        data = (root / path).read_bytes()
        inputs[path] = hashlib.sha256(data).hexdigest()
        return data

    atlas = json.loads(read("data/gun-atlas/atlas.v1.json"))["dressups"]
    batch = json.loads(read("tools/gun-performance/batch32.json"))
    ids = [name for wave in batch["waves"] for name in wave]
    if len(ids) != 32 or len(set(ids)) != 32 or set(ids) != set(batch["profiles"]):
        raise ValueError("Expected 32 unique batch skin IDs")
    for path in PACKAGES:
        read(path)
    jobs, drops = [], []
    for name in ids:
        profile = batch["profiles"][name]
        source = atlas[name]["provenance"]
        uri = source["pngUri"]
        if source["swf"] not in PACKAGES or source["swfSha256"] != inputs[source["swf"]]:
            raise ValueError(f"Missing RSL import or stale source: {name}")
        read(uri)
        origin = [source["originX"], source["originY"], source["zoom"]]
        if inputs[uri] != profile["sha256"] or origin != profile["registration"]:
            raise ValueError(f"Stale contour source: {name}")
        with Image.open(root / uri) as frame:
            image = np.asarray(frame.convert("RGBA"))
        union = np.zeros(image.shape[:2], dtype=bool)
        parts = []
        paths = profile["paths"]
        if not {"mag", "bolt"} <= set(paths) or set(paths) - {"mag", "bolt", "port"}:
            raise ValueError(f"Unsupported part set: {name}")
        for role, contour in paths.items():
            mask = raster(contour, union.shape)
            if (mask & union).any():
                raise ValueError(f"Overlapping contours: {name} {role}")
            union |= mask
            xy = select_point(mask, image, origin, f"{name} {role}")
            parts.append([role, *xy])
            if role == "mag" and name in DROP_CASES:
                slot, sign = DROP_CASES[name]
                drops.append([name, slot, sign, *xy, "land"])
        control = select_point(~union, image, origin, f"{name} body")
        jobs.append([name, control, parts])
    if len(drops) != len(DROP_CASES):
        raise ValueError("Missing representative drop cases")
    counts = {"guns": len(jobs), "cuts": sum(len(row[2]) for row in jobs), "drops": len(drops)}
    template = read("scripts/test-runners/gun-part-pixels/TestLoader.as.template").decode("utf-8-sig")
    marker = "// __GUN_BATCH32_FIXTURE__"
    if template.count(marker) != 1:
        raise ValueError("Expected one batch-probe injection point")
    payload = json.dumps([jobs, drops, counts["cuts"]], ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    template = template.replace(marker, "_root.__gunBatch32Fixture=" + payload + ";")
    if series or extended:
        series_rows, stats = series_jobs(root, read, inputs, atlas, extended)
        stats["packages"] = len(SERIES_PACKAGES) + (len(EXTENDED_LIBRARIES) if extended else 0)
        counts["series"] = stats
        # Keep literal sizes bounded in the AS2 frame script.
        cases = json.dumps([[], stats["guns"], stats["cuts"], stats["mechanisms"], stats["hidden"]])
        lines = ["_root.__gunSeriesFixture=" + cases + ";"]
        for index in range(0, len(series_rows), 32):
            # Avoid large function bodies in the AVM1 test runner.
            # CS6 can drop an anonymous expression used as a statement.
            # Give each page an explicit receiver, then release it at once.
            lines.append("_root.__appendGunProbes=function():Void {")
            for row in series_rows[index:index + 32]:
                literal = json.dumps(row, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
                lines.append("_root.__gunSeriesFixture[0].push(" + literal + ");")
            lines.append("};_root.__appendGunProbes();delete _root.__appendGunProbes;")
        marker = "// __GUN_SERIES_FIXTURE__"
        if template.count(marker) != 1:
            raise ValueError("Expected one series injection point")
        template = template.replace(marker, "\n".join(lines))
    return template.encode("utf-8-sig"), inputs, counts


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--series", action="store_true")
    parser.add_argument("--extended", action="store_true")
    args = parser.parse_args()
    print(json.dumps(build(series=args.series, extended=args.extended)[2], ensure_ascii=False))
