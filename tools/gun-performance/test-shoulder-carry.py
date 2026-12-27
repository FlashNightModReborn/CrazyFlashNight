"""Project first-frame gun alpha into the neutral head region using the AS2 pose fixture.

The rectangle near the head pivot approximates the eye area in the baseline
player pose. This is a geometry regression, not a native or avatar-specific mask.
"""
from pathlib import Path
import json
import subprocess
import numpy as np
from PIL import Image

BASE = Path(__file__).resolve().parent
ROOT = BASE.parents[1]


def coverage(alpha, row, registration, rect):
    ox, oy, scale = registration
    origin = np.array(row["origin"])
    axis_x = np.array(row["x"]) - origin
    axis_y = np.array(row["y"]) - origin
    x0, x1, y0, y1 = rect
    y, x = np.mgrid[y0:y1:.5, x0:x1:.5]
    local = origin + (x[..., None] + .25) * axis_x + (y[..., None] + .25) * axis_y
    pixels = np.floor([ox, oy] + scale * local).astype(int)
    ix, iy = pixels[..., 0], pixels[..., 1]
    valid = (ix >= 0) & (iy >= 0) & (ix < alpha.shape[1]) & (iy < alpha.shape[0])
    return float(alpha[iy[valid], ix[valid]].sum()) / ix.size


def main():
    rows = json.loads(subprocess.check_output(
        ["node", str(BASE / "test-shoulder-carry.cjs"), "--masks"], cwd=ROOT))
    atlas = json.loads((ROOT / "data/gun-atlas/atlas.v1.json").read_text("utf-8-sig"))["dressups"]
    poses = json.loads((BASE / "series.json").read_text("utf-8-sig"))["profiles"]
    results = {}
    for row in rows:
        key = row["id"]
        with Image.open(ROOT / atlas[key]["provenance"]["pngUri"]) as img:
            alpha = np.array(img.getchannel("A")) > 128
        registration = poses[key]["registration"]
        # Actor units relative to the head pivot. The wider area guards against
        # clearing a single scanline but covering the surrounding face instead.
        eye = coverage(alpha, row, registration, (8, 33, -25, -8))
        region = coverage(alpha, row, registration, (-3, 37, -26, 4))
        results.setdefault(key, {})["carry" if row["roll"] else "baseline"] = (eye, region)
    if len(results) != 4:
        raise SystemExit("missing launcher poses")
    for key, values in results.items():
        old_eye, old_area = values["baseline"]
        eye, area = values["carry"]
        print(f"{key} eye {old_eye:.1%} -> {eye:.1%}, surrounding {old_area:.1%} -> {area:.1%}")
        if not (old_eye > .25 and eye < .01 and area < old_area / 4):
            raise SystemExit("head band still obstructed: " + key)


if __name__ == "__main__":
    main()
