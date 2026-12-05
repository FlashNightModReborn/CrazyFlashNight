"""Assemble an isolated projectile gallery with the five exported slug frames."""

import argparse
import hashlib
import json
import math
import shutil
from pathlib import Path

from PIL import Image, __version__ as pillow_version


SLOTS = (16, 63, 127, 223, 255)
CATALOG = Path("data/combat_visuals/bullet_styles.v2.json")
ATLAS = Path("data/combat_visuals/bullets-atlas.v2.png")
BACKDROP = (18, 24, 35)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def rendered_probe(atlas, visual, pose, x, y):
    ax, ay, angle, sx, sy, alpha = pose
    cosine, sine = math.cos(math.radians(angle)), math.sin(math.radians(angle))
    ox, oy = visual["offsetPx"]
    dx, dy = x + 0.5 - ax, y + 0.5 - ay
    local_x = (dx * cosine + dy * sine) / sx - ox
    local_y = (-dx * sine + dy * cosine) / sy - oy
    left, top, width, height = visual["atlasRectPx"]
    if not (0 <= local_x < width / 2 and 0 <= local_y < height / 2):
        return BACKDROP
    fx, fy = left + 2 * local_x - 0.5, top + 2 * local_y - 0.5
    ix, iy = math.floor(fx), math.floor(fy)
    tx, ty = fx - ix, fy - iy
    pre = [0.0] * 4
    for px, py, weight in ((ix, iy, (1 - tx) * (1 - ty)), (ix + 1, iy, tx * (1 - ty)),
                           (ix, iy + 1, (1 - tx) * ty), (ix + 1, iy + 1, tx * ty)):
        rgba = atlas.getpixel((px, py))
        for channel in range(3):
            pre[channel] += round(rgba[channel] * rgba[3] / 255) * weight
        pre[3] += rgba[3] * weight
    opacity = pre[3] * alpha / 255
    if opacity < 0.002:
        return BACKDROP
    return tuple(round(c * alpha + back * (1 - opacity)) for c, back in zip(pre[:3], BACKDROP))


def build_cases(catalog, atlas):
    for index, case in enumerate([(mask, SLOTS) for mask in range(16)] + [(0, (slot,)) for slot in SLOTS]):
        mask, ids = case
        angle = -18.5 if mask & 1 else 0
        sx, sy = (-1.25 if mask & 2 else 1), (-0.875 if mask & 4 else 1)
        alpha = 0.375 if mask & 8 else 1
        rows, samples = [], []
        for line, slot in enumerate(ids):
            ax, ay = 512, 110 + 86 * line if len(ids) > 1 else 275
            pose = ax, ay, angle, sx, sy, alpha
            visual = catalog["styles"][slot]["visual"]
            hit = []
            for x in range(150, 875, 5):
                for y in range(ay - 93, ay + 94):
                    color = rendered_probe(atlas, visual, pose, x, y)
                    if max(abs(actual - back) for actual, back in zip(color, BACKDROP)) >= 12:
                        hit.append((x, y, *color))
            if len(hit) < 8:
                raise ValueError(f"insufficient lateral coverage for {slot} with mask {mask}")
            samples.extend(hit[int(i * (len(hit) - 1) / 7)] for i in range(8))
            row = [slot + 256 * mask, ax, ay]
            for bit, value in enumerate((angle, 100 * sx, 100 * sy, 100 * alpha)):
                if mask & (1 << bit):
                    row.append(value)
            rows.append(",".join(map(str, row)))
        tick = 600 + index
        yield dict(mask=mask, count=len(ids), frame=tick, styles=ids,
                   ordinary=f"Q2|1|7|{index + 1}|{tick}|{len(ids)}|0|R;" + ";".join(rows),
                   chain=f"1|40|{index + 1}|{tick}", samples=samples)


def make_gallery(base, raster_root, output):
    output.joinpath(CATALOG).parent.mkdir(parents=True, exist_ok=True)
    catalog = json.loads((base / CATALOG).read_text(encoding="utf-8"))
    artifacts = json.loads((raster_root / "slug-raster-results.json").read_text(encoding="utf-8"))
    atlas = Image.new("RGBA", (1024, 88))
    atlas.paste((47, 103, 179, 255), (2, 2, 26, 18))
    for row in catalog["styles"]:
        row["visual"]["atlasRectPx"] = [2, 2, 24, 16]
    sheet = Image.open(raster_root / "slug-five-stage-atlas.png").convert("RGBA")
    atlas.paste(sheet, (0, 20))
    slots = []
    for slot, exported, box in zip(SLOTS, artifacts["frames"], artifacts["atlas"]["rects"], strict=True):
        x, y, w, h = box
        assert digest(sheet.crop((x, y, x + w, y + h)).tobytes()) == exported["pixelSha256"], exported["stage"]
        visual = catalog["styles"][slot]["visual"]
        visual["atlasRectPx"] = [x, y + 20, w, h]
        visual["offsetPx"] = exported["registrationOffsetPx"]
        visual["sizePx"] = [w / 2, h / 2]
        slots.append(dict(style=slot, stage=exported["stage"], pixelSha256=exported["pixelSha256"]))
    atlas.save(output / ATLAS, optimize=False, compress_level=9)
    catalog["atlas"].update(width=atlas.width, height=atlas.height,
                            sha256=digest((output / ATLAS).read_bytes()), pillowVersion=pillow_version)
    catalog_bytes = (json.dumps(catalog, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    (output / CATALOG).write_bytes(catalog_bytes)
    (output / "expected.json").write_text(json.dumps({
        "slots": slots, "catalog_sha256": digest(catalog_bytes), "png_sha256": catalog["atlas"]["sha256"],
        "evidence": "Five SWF frame rasters tested via synthetic gallery slots."
    }, indent=2) + "\n", encoding="utf-8")
    shutil.copyfile(raster_root / "slug-raster-results.json", output / "raster-source.json")
    (output / "cases.json").write_text(json.dumps(list(build_cases(catalog, atlas))), encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("base", type=Path)
    parser.add_argument("rasters", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    make_gallery(args.base, args.rasters, args.output)
