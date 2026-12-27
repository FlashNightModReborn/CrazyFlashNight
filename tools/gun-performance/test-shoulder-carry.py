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
WEB = ROOT / "launcher/web/assets/dressup"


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


def affine(a, b, c, d, tx, ty):
    return np.array([[a, c, tx], [b, d, ty], [0., 0., 1.]])


def arm_pixels():
    """Return opaque near-arm pixel centres in the original unit bind space."""
    manifest = json.loads((WEB / "manifest.json").read_text("utf-8"))
    rig = manifest["rigs"]["battle"]["genders"]["男"]["states"]["长枪站立"]
    socket = rig["holders"][16]
    if socket["field"] != "上臂":
        raise SystemExit("near upper-arm holder changed")
    arm = manifest["skinKeys"]["男变装-黑色功夫装上臂"]
    frame = arm["frames"][0]
    zoom = arm["export"]["zoom"]
    with Image.open(WEB / frame["uri"]) as image:
        y, x = np.where(np.asarray(image.getchannel("A")) > 128)
    if not len(x):
        raise SystemExit("empty near arm")
    return affine(**socket["matrix"]) @ np.stack((
        (x + .5 - frame["originX"]) / zoom,
        (y + .5 - frame["originY"]) / zoom,
        np.ones_like(x),
    ))


def arm_overlap(alpha, row, registration, pixels):
    """Measure actual upper-arm overlap independently of the old shoulder-pivot proxy."""
    arm = row["arm"]
    origin = np.array(row["shoulder"])
    dx = np.array(arm["x"]) - origin
    dy = np.array(arm["y"]) - origin
    to_skin = affine(*dx, *dy, *origin)
    bind = affine(*arm["unit"]) @ affine(*arm["bind"])
    local = (to_skin @ np.linalg.inv(bind) @ pixels)[:2]
    ox, oy, zoom = registration
    x, y = np.floor(local * zoom + np.array([[ox], [oy]])).astype(int)
    hit = (x >= 0) & (y >= 0) & (x < alpha.shape[1]) & (y < alpha.shape[0])
    hit[hit] = alpha[y[hit], x[hit]]
    # The FLASH's vertical handle continues behind the near arm. Its tube
    # ends at local Y = -22. Report both regions so a lost handle stays visible.
    tube = hit & (local[1] < -22) if row["id"].endswith("FLASH") else hit
    return float(tube.mean()), float(hit.mean())


def stock_coverage(atlas, poses):
    """Compare the near-shoulder and eye bands with the pre-stock pose."""
    rows = json.loads(subprocess.check_output(
        ["node", str(BASE / "test-shoulder-stock.cjs"), "--masks"], cwd=ROOT))
    results = {}
    masks = {}
    pixels = arm_pixels()
    for row in rows:
        key = row["id"]
        if key not in masks:
            with Image.open(ROOT / atlas[key]["provenance"]["pngUri"]) as img:
                masks[key] = np.array(img.getchannel("A")) > 128
        dx = np.array(row["x"]) - row["origin"]
        dy = np.array(row["y"]) - row["origin"]

        def sample(part, rect):
            pt = np.array(row[part])
            local = {"origin": pt, "x": pt + dx, "y": pt + dy}
            return coverage(masks[key], local, poses[key]["registration"], rect)

        group = results.setdefault((key, row["event"]), {})
        if "M202" in key:
            overlap, full = arm_overlap(masks[key], row, poses[key]["registration"], pixels)
        else:
            overlap = full = sample("shoulder", (-12, 12, -12, 12))
        group[row["phase"]] = (overlap, sample("head", (8, 33, -25, -8)), full)
    if len(results) != 36:
        raise SystemExit("incomplete shoulder family")
    for (key, event), pair in results.items():
        before, old_eye, old_full = pair["prior"]
        after, eye, full = pair["current"]
        label = "upper arm/tube" if "M202" in key else "shoulder"
        print(f"{key} {event} {label} {before:.1%} -> {after:.1%}, eye {old_eye:.1%} -> {eye:.1%}")
        if eye > old_eye + .01 or after > before + .01:
            raise SystemExit("new head or stock obstruction: " + key + " " + event)
        if "M202" in key:
            print(f"  full upper arm overlap {old_full:.1%} -> {full:.1%}")
            if after > .10 or after > before / 2 or full >= old_full or eye > .01:
                raise SystemExit("M202 crossed the arm or eye band: " + key + " " + event)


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
        results.setdefault(key, {})["carry" if row["fitted"] else "baseline"] = (eye, region)
    if len(results) != 5:
        raise SystemExit("missing launcher poses")
    for key, values in results.items():
        old_eye, old_area = values["baseline"]
        eye, area = values["carry"]
        print(f"{key} eye {old_eye:.1%} -> {eye:.1%}, surrounding {old_area:.1%} -> {area:.1%}")
        # FLASH already cleared the eye band before the new two-hand brace.
        baseline = old_area > .20 if key.endswith("FLASH") else old_eye > .25
        if not (baseline and eye < .01 and area < old_area / 4):
            raise SystemExit("head band still obstructed: " + key)
    stock_coverage(atlas, poses)


if __name__ == "__main__":
    main()
