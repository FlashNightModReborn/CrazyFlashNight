"""Derive independent native pixel checks from pinned batch geometry and original alpha."""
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


def select_point(mask, image, origin, label):
    """Find an opaque square deep inside the cut, preferring locally uniform colour."""
    # The AS2 fixture moves every part down by 176 local units at 2x.
    ox, oy, scale = origin
    if scale != 2:
        raise ValueError(f"Unexpected preview zoom: {label}")
    height, width = mask.shape
    ys, xs = np.ogrid[:height, :width]
    mask = mask & (image[:, :, 3] >= 190)
    mask &= (xs - ox > -396) & (xs - ox < 696) & (ys - oy > -196) & (ys - oy < 204)
    if height > 352:
        mask[:-352] &= image[352:, :, 3] < 8
    # Erode a tightly cropped support. Keep at least the 3x3 probe patch.
    ys, xs = np.nonzero(mask)
    if not len(xs):
        raise ValueError(f"No opaque pixels: {label}")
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
        raise ValueError(f"No 3x3 opaque sample: {label}")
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


def build(root=ROOT):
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
    return template.encode("utf-8-sig"), inputs, counts


if __name__ == "__main__":
    print(json.dumps(build()[2]))
