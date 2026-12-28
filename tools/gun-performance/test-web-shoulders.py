"""Offline CPU checks for the neutral portrait, near arm and held launcher.

Coordinates refer to expression-frame pixels, not the unrotated head bone.
The near arm sits above the gun in the drawing order. The ratio below is the
overlap of their projected silhouettes, not the visible arm loss.
"""
import json
from pathlib import Path

import numpy as np
from PIL import Image


WEB = Path(__file__).resolve().parents[2] / "launcher/web/assets/dressup"
# The two pupils are separate. A high handle over the far eye was missed
# by the old single eye band centred on the original head pose.
EYES = {
    "男": ((118, 152, 171, 174), (218, 161, 236, 175)),
    "女": ((126, 171, 184, 195), (237, 177, 255, 198)),
}


def affine(a, b, c, d, tx, ty):
    return np.array([[a, c, tx], [b, d, ty], [0, 0, 1]])


def sprite(manifest, name):
    skin = manifest["skinKeys"][name]
    frame = skin["frames"][0]
    zoom = skin["export"]["zoom"]
    with Image.open(WEB / frame["uri"]) as image:
        alpha = np.asarray(image.getchannel("A")) > 128
    return alpha, affine(zoom, 0, 0, zoom, frame["originX"], frame["originY"])


def masks(manifest, gender):
    alpha, origin = sprite(manifest, gender + "变装-基本脸型")
    for n, (left, top, right, bottom) in enumerate(EYES[gender]):
        mask = np.zeros_like(alpha)
        mask[top:bottom, left:right] = alpha[top:bottom, left:right]
        yield str(n), "脸型", origin, mask
    yield "face", "脸型", origin, alpha
    arm, origin = sprite(manifest, gender + "变装-黑色功夫装上臂")
    yield "arm", "上臂", origin, arm


def coverage(art, gun, sockets):
    alpha, registration = gun
    project = registration @ np.linalg.inv(sockets["长枪_装扮"])
    result = {}
    for name, field, pixels, mask in art:
        y, x = np.nonzero(mask)
        if not x.size:
            raise ValueError("empty body mask: " + name)
        tx, ty, _ = project @ sockets[field] @ np.linalg.inv(pixels) @ np.stack((x + .5, y + .5, np.ones_like(x)))
        ix, iy = np.floor(tx).astype(int), np.floor(ty).astype(int)
        valid = (ix >= 0) & (iy >= 0) & (ix < alpha.shape[1]) & (iy < alpha.shape[0])
        result[name] = float(alpha[iy[valid], ix[valid]].sum()) / x.size
    return max(result["0"], result["1"]), result["face"], result["arm"]


def main():
    manifest = json.loads((WEB / "manifest.json").read_text("utf-8"))
    poses = json.loads((WEB / "gun-mods.json").read_text("utf-8"))["poses"]
    if not {"枪-长枪-M202火箭发射器", "枪-长枪-M202FLASH"}.issubset(poses):
        raise SystemExit("Missing M202 variant")
    for gender in EYES:
        art = list(masks(manifest, gender))
        for key, rows in poses.items():
            # The second upper arm is the foreground one. Select it from the
            # actual display order rather than assuming the data is pre-sorted.
            sockets = {field: affine(*m) for _, field, *m in sorted(rows)}
            if "身体" not in sockets:
                raise SystemExit("Missing torso matrix for " + key)
            gun = sprite(manifest, key)
            eyes, face, arm = coverage(art, gun, sockets)
            if eyes > .01 or face > .33:
                raise SystemExit(f"{key} {gender} face obstruction: eyes {eyes:.1%} face {face:.1%}")
            text = f"{gender} {key} eyes {eyes:.1%} face {face:.1%} upper {arm:.1%}"
            if key == "枪-长枪-M202FLASH":
                # The rear vertical handle can pass behind the arm. Also test
                # the receiver independently, ending at row 134 on the 2x art.
                alpha, registration = gun
                if alpha.shape != (266, 909):
                    raise SystemExit("Review FLASH receiver band for revised art")
                tube = coverage(art, (alpha[:135], registration), sockets)[2]
                text += f" receiver {tube:.1%}"
                if arm > .33 or tube > .12:
                    raise SystemExit("FLASH shoulder overlap: " + text)
            elif key == "枪-长枪-M202火箭发射器" and arm > .15:
                raise SystemExit("M202 shoulder overlap: " + text)
            print(text)


if __name__ == "__main__":
    main()
