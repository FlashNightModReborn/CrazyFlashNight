#!/usr/bin/env python3
"""R02 single long-gun animation master. Run with Python 3.10+, Pillow and Node sharp.

All cues and labels below use one-based frames. Coordinates of feet, the sight
datum and the free palm are in rig game space. The recoil channel is measured
in clip pixels, as in xfl_rig. Nothing is written into workbench or skins.
"""
from __future__ import annotations

import argparse
from dataclasses import dataclass, replace
from functools import lru_cache
import hashlib
import json
import math
import os
from pathlib import Path
import tempfile
from xml.dom import minidom

from PIL import Image, ImageDraw, ImageFont

from workbench import xfl_render as render
from workbench import xfl_rig as rig


BASE = Path(__file__).resolve().parent
OUT = BASE / "output"
PRE = BASE / "previews"
REF = BASE / "reference_xfl"
SKINS = ("outlands_surv", "t600_iron")
IDLE, WALK, MOVING = "长枪站立", "长枪行走", "长枪移动射击"
KNEEL, BURST, RELOAD = "蹲姿狙击", "重火压制扫射", "长枪战术换弹"
SEGMENTS = (("平射行进", "移动射击", 0), ("上抬行进", "移动射击上抬", 18),
            ("下压行进", "移动射击下压", -18))
DONE = "_parent.动画完毕();"
RIGHT = ("远脚", "远小腿", "远大腿", "远腿连杆")  # foreground, 122
LEFT = ("近脚", "近小腿", "近大腿", "近腿连杆")   # background, 120
LOWER = (*RIGHT, "胯", *LEFT)
MAIN_ARM = ("主手", "主前臂", "主上臂")
S = rig.MASTER_SCALE
Pair = tuple[float, float]
STAND = 2.8
R_REST, L_REST = -16.0, 35.0
READY = (19.0, -113.0)
SUPPORT = (37.5, 5.8)  # S116 palm in barrel coordinates, clip px


def rot(p: Pair, deg: float) -> Pair:
    r = math.radians(deg)
    c, s = math.cos(r), math.sin(r)
    return c * p[0] - s * p[1], s * p[0] + c * p[1]


def add(p: Pair, q: Pair) -> Pair:
    return p[0] + q[0], p[1] + q[1]


def sub(p: Pair, q: Pair) -> Pair:
    return p[0] - q[0], p[1] - q[1]


def scaled(p: Pair, scale: float) -> Pair:
    return p[0] * scale, p[1] * scale


def angle(m):
    return math.degrees(math.atan2(m[1], m[0]))


def wrap(deg):
    return (deg + 180) % 360 - 180


def ramp(f, *keys):
    """Straight segments. Equal keys on consecutive beats are hard stops."""
    if f <= keys[0][0]:
        return keys[0][1]
    for (a, x), (b, y) in zip(keys, keys[1:]):
        if f <= b:
            t = (f - a) / (b - a)
            return x + (y - x) * t
    return keys[-1][1]


def pose(**kw):
    defaults = dict(weapon="long_gun", far_grip_gun=True, far_open_hand=True,
                    root_dy=STAND, far_foot_ik=(R_REST, 0), near_foot_ik=(L_REST, 0),
                    gun_pitch=-2)
    return rig.Pose(**(defaults | kw))


@dataclass
class Frame:
    p: rig.Pose
    mount: Pair = READY               # before the impulse
    level: float | None = None        # independent height of the upper assembly
    free: tuple[float, float, float] | None = None  # S116 palm x, y, orientation
    lock_neck: Pair | None = None     # optional neck pin, clip coords


@dataclass
class Clip:
    name: str
    frames: list[Frame]
    labels: dict[int, str]
    finish: bool = False
    segment: bool = False

    @property
    def path(self):
        folder = OUT / "segments" if self.segment else OUT
        return folder / (self.name + ".xml")


def idle(f):
    # Only the head moves within the scan window. The piston has 0.8 px travel.
    settle = ramp(f, (1, 0), (5, 0), (12, .8), (24, .8), (33, 0))
    scan = ramp(f, (13, 0), (15, -6), (20, -6), (22, 0))
    return Frame(pose(head_pitch=scan), level=STAND + settle)


# F1 is the right boot's impact. The left boot follows on F17. There are
# three full frames of double support, a loaded stroke and a short low swing.
LOAD = (5, 5, 5, 4, 4, 3.25, 2.5, 1.75, 1, 1, 1, 1, 1, 1, 1.6, 2.8)


def stride(t, center):
    if t <= 19:
        x = ramp(t, (3, 23), (17, -21))
        return (center + x, 0), 0
    # Displacement, lift and toe angle relative to the ankle's neutral pose.
    x, h, toe = (
        (-23, 4, 9), (-23, 8, 17), (-21, 11, 20), (-18, 12, 20),
        (-14, 12, 18), (-9, 12, 13), (-3, 12, 8), (4, 12, 2),
        (11, 11, -4), (17, 10, -7), (21, 9, -7), (23, 8, -5),
        (23, 5, -2),
    )[t - 20]
    return (center + x, -h), toe


def advance(f, elevation=None):
    t = (f - 1) % 32
    # Slightly offset the two tracks toward the centre in this 3/4 projection.
    # The same 44 px stroke is retained on both sides.
    right, rt = stride(t + 1, 2.55)
    left, lt = stride((t + 16) % 32 + 1, 18.8)
    p = pose(root_dy=LOAD[t % 16], spine_pitch=1, head_pitch=-1,
             far_foot_ik=right, far_foot=rt, near_foot_ik=left, near_foot=lt)
    if elevation is None:
        return Frame(p, READY, level=3)
    beat = t % 8
    p.gun_pitch = elevation + (2.5 if beat == 2 else 0)
    p.gun_recoil = (0, 0, 7.5, 6.25, 4.2, 2.1, 0, 0)[beat]
    p.head_pitch = 1 - .55 * elevation
    return Frame(p, (23.0, -129.0 - min(elevation, 0) * .18), level=3)


def kneeling(f):
    # The foreground right knee goes down. The left foot takes the forward
    # load. There is no horizontal travel of the waist during the press-up.
    dy = ramp(f, (2, STAND), (4, 10), (6, 21), (8, 21), (11, 44),
              (12, 42.8), (13, 44), (40, 44), (48, STAND))
    lx = ramp(f, (2, L_REST), (6, 61), (44, 61), (47, L_REST))
    ly = ramp(f, (2, 0), (4, -7), (5, -6), (6, 0), (44, 0),
              (45, -6), (46, -5), (47, 0))
    lt = ramp(f, (2, 0), (4, -6), (6, 0), (44, 0), (45, 6), (47, 0))
    rt = ramp(f, (6, 0), (8, 24), (11, 66), (40, 66), (44, 0))
    rx = ramp(f, (6, R_REST), (9, -38), (40, -38), (44, R_REST))
    ry = ramp(f, (6, 0), (8, -5), (11, 0), (40, 0), (42, -5), (44, 0))
    aim = ramp(f, (2, 0), (7, .6), (8, .6), (11, 1), (40, 1), (48, 0))
    recoil = ramp(f, (23, 0), (24, 12), (27, 12), (31, 0))
    jolt = 1.25 if f == 25 else 0
    chest = -5 * recoil / 12
    p = pose(root_dy=dy, far_foot_ik=(rx, ry), far_foot=rt,
             near_foot_ik=(lx, ly), near_foot=lt, gun_pitch=-2 * (1 - aim),
             chest_pitch=chest, head_pitch=2 * aim - chest, gun_recoil=recoil)
    return Frame(p, (READY[0] + 5 * aim, READY[1] + dy - STAND - 19 * aim + jolt),
                 level=dy + jolt)


def suppress(f):
    beat = (f - 1) % 4
    p = pose(root_dy=5.8, pelvis_pitch=1.5, spine_pitch=.5, chest_pitch=2,
             head_pitch=-1, far_foot_ik=(-24, 0), near_foot_ik=(44, 0),
             gun_pitch=0, gun_recoil=(2, 8.5, 7.25, 4.625)[beat])
    neck = rig._xf(rig.evaluate_pose(p)["胸"][1], *rig.LOC_CHEST_NECK)
    load = (0, -.9, -.7, -.35)[beat]
    p.chest_pitch += load
    p.head_pitch -= load
    return Frame(p, (24, -124), lock_neck=neck)


def reload_clip(f):
    lower = ramp(f, (3, 0), (6, 1))
    raise_up = ramp(f, (38, 0), (41, 1))
    kick = -1.5 if f in (26, 27) else 0
    tap = {32: -1.2, 33: -.5}.get(f, 0)
    mount = (READY[0] + 12 * lower - 8 * raise_up + tap,
             READY[1] - lower - 15 * raise_up + kick)
    p = pose(gun_pitch=-2 - 18 * lower + 20 * raise_up, far_grip_gun=not 9 <= f <= 36,
             head_pitch=ramp(f, (4, 0), (6, 4), (31, 4), (34, 0)))
    if p.far_grip_gun:
        return Frame(p, mount)
    # Free hand cues refer to the centre of the open palm, not the wrist.
    # Interpolate that point in straight lines between the mechanical stops.
    lock = add((31, -114), scaled(rot(SUPPORT, 20), S))
    keys = [
        (8, *lock, -14), (11, 42, -92, -14), (13, 42, -92, -14),
        (15, 41, -81, -26), (18, 24, -86, -42), (19, 24, -86, -42),
        (22, 41, -81, -22), (23, 41, -81, -22),
        (26, 41, -96.5, -10), (27, 41, -96.5, -10), (28, 41, -95, -10),
        (30, 57, -120, 28), (31, 57, -120, 28),
        (32, 42, -117, 16), (33, 42.7, -117, 16), (34, 43.2, -117, 16),
        (37, *lock, -14),
    ]
    palm = tuple(ramp(f, *((row[0], row[i]) for row in keys)) for i in (1, 2, 3))
    return Frame(p, mount, free=palm)


def clips():
    def seq(fn, n):
        return [fn(f) for f in range(1, n + 1)]

    parts = [Clip(name, [advance(f, elev) for f in range(1, 33)], {1: label}, segment=True)
             for name, label, elev in SEGMENTS]
    return [
        Clip(IDLE, seq(idle, 36), {}),
        Clip(WALK, seq(advance, 32), {}),
        Clip(MOVING, [f for part in parts for f in part.frames],
             {i * 32 + 1: label for i, (_, label, _) in enumerate(SEGMENTS)}),
        Clip(KNEEL, seq(kneeling, 48), {1: "跪姿架枪", 14: "稳定瞄准", 24: "重狙击发",
                                     32: "回稳", 40: "起身"}, finish=True),
        Clip(BURST, seq(suppress, 32), {}),
        Clip(RELOAD, seq(reload_clip, 46), {1: "压枪退匣", 14: "取新弹匣",
                                          26: "装填上膛", 38: "抬枪复射"}, finish=True),
        *parts,
    ]


def arm_angle(shoulder, wrist, main):
    """Use the same elbow branch as the rig. Never accept silent IK clamping."""
    l1, l2, zero = ((rig.LEN_N_UA, rig.LEN_N_FA, rig.ANG0_N_FA) if main else
                    (rig.LEN_F_UA, rig.LEN_F_FA, rig.ANG0_F_FA))
    d = math.dist(shoulder, wrist)
    if not abs(l1 - l2) + 1.5 <= d <= (l1 + l2) * .998:
        raise ValueError(f"wrist unreachable: main={main}, d={d:.3f} target={wrist}")
    return rig.solve_2bone_ik(shoulder, wrist, l1, l2, -1)[1] - zero


def hand_offset(pin, wrist, deg):
    return rot(scaled(sub(pin, wrist), rig.S), deg)


def solve(frame: Frame):
    """Solve upper and lower rigid groups at the sliding waist interface."""
    p = frame.p
    lower = rig.evaluate_pose(p)
    upper = replace(p, root_dy=p.root_dy if frame.level is None else frame.level)
    chest = rig.evaluate_pose(upper)["胸"][1]
    if frame.lock_neck is not None:
        dx, dy = sub(frame.lock_neck, rig._xf(chest, *rig.LOC_CHEST_NECK))
        upper.root_dx -= dx * S
        upper.root_dy += dy * S
        chest = rig.evaluate_pose(upper)["胸"][1]
    sh = rig._xf(chest, *rig.LOC_CHEST_NEAR_SH)
    aux = rig._xf(chest, *rig.LOC_CHEST_FAR_SH)
    pitch = p.gun_pitch
    anchor = rig.game_to_clip(*frame.mount)
    kick = rot((p.gun_recoil, 0), pitch)
    gun = add(anchor, kick)
    hand = 66 + pitch
    wrist = sub(anchor, hand_offset(rig.LOC_S128_LONGGUN, rig.LOC_N_HD_WR, hand))
    upper.near_hand_ik = rig.clip_to_game(*wrist)
    upper.near_wrist = wrap(hand - arm_angle(sh, wrist, True))

    if p.far_grip_gun:
        # Invert the built-in (+10,+2) wrist proxy so the actual S116 palm
        # stays at one point in the mount, even at the +/-18 degree settings.
        palm_angle = 6 + pitch
        off = hand_offset(rig.LOC_S116_PALM, rig.LOC_S116_WR, palm_angle)
        delta = sub(rot((-SUPPORT[0], SUPPORT[1]), pitch), off)
        dx, dy = rot(sub(delta, (10, 2)), -pitch)
        upper.gun_forend_dist, upper.gun_forend_drop = -dx, -dy
        aux_wrist = add(gun, delta)
    else:
        x, y, palm_angle = frame.free
        off = hand_offset(rig.LOC_S116_PALM, rig.LOC_S116_WR, palm_angle)
        aux_wrist = sub(rig.game_to_clip(x, y), off)
        upper.far_hand_ik = rig.clip_to_game(*aux_wrist)
    upper.far_wrist = wrap(palm_angle - arm_angle(aux, aux_wrist, False) + 65)
    matrices = rig.evaluate_pose(upper)
    # rig applies gun_recoil to S127 after solving the primary wrist. Refit
    # just that arm to the kicked mount, keeping the original recoil exactly once.
    if p.gun_recoil:
        target = add(wrist, kick)
        refit = replace(upper, near_hand_ik=rig.clip_to_game(*target), gun_recoil=0,
                        near_wrist=wrap(hand - arm_angle(sh, target, True)))
        arm = rig.evaluate_pose(refit)
        matrices.update({k: arm[k] for k in MAIN_ARM})
    matrices.update({k: lower[k] for k in LOWER})
    return upper, matrices


def export(c):
    keys, solved = [], []
    for i, frame in enumerate(c.frames, 1):
        try:
            p, mats = solve(frame)
        except ValueError as exc:
            raise ValueError(f"{c.name} F{i:02d}: {exc}") from exc
        keys.append(rig.Keyframe(i, p, tween=False, label=c.labels.get(i, ""),
                                 script=DONE if c.finish and i == len(c.frames) else ""))
        solved.append(mats)
    # Let the unmodified CS6 compiler own the timeline, scripts and layer order.
    # Bake only the solved matrices. Merge equal neighbours into lossless holds.
    with tempfile.TemporaryDirectory() as tmp:
        raw = rig.export_xfl_clip("终结者动作/" + c.name, keys, Path(tmp) / c.path.name)
        doc = minidom.parse(str(raw))
    for layer in doc.getElementsByTagName("DOMLayer"):
        name = layer.getAttribute("name")
        if name not in solved[0]:
            continue
        prev = first = None
        for i, fr in enumerate(layer.getElementsByTagName("DOMFrame")):
            sym, mat, _ = solved[i][name]
            vals = tuple(f"{v:.6f}" if j < 4 else f"{v:.4f}" for j, v in enumerate(mat))
            if (sym, vals) == prev:
                first.setAttribute("duration", str(i + 1 - int(first.getAttribute("index"))))
                if fr.previousSibling and fr.previousSibling.nodeType == fr.TEXT_NODE:
                    fr.parentNode.removeChild(fr.previousSibling)
                fr.parentNode.removeChild(fr)
                continue
            first, prev = fr, (sym, vals)
            m = fr.getElementsByTagName("Matrix")[0]
            for k, v in zip(("a", "b", "c", "d", "tx", "ty"), vals):
                m.setAttribute(k, v)
    c.path.parent.mkdir(parents=True, exist_ok=True)
    c.path.write_bytes(doc.documentElement.toxml(encoding="utf-8") + b"\n")
    doc.unlink()
    return render.XFLClip(c.path, REF)


# A common camera for every sheet and GIF. All art and transformations come
# from the exported timeline through workbench.xfl_render, including S127's
# preview silhouette. The backdrop and captions are confined to the previews.
CW, CH, GAP, HEAD = 224, 250, 2, 68
INK, PANEL, TEXT = "#12212b", "#253640", "#e6f0f2"
TEAL, ORANGE = "#71ded9", "#ffac52"


@lru_cache(None)
def font(size, mono=False):
    win = Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts"
    choices = ([win / "consolab.ttf", "DejaVuSansMono.ttf"] if mono else
               [win / "msyhbd.ttc", win / "msyh.ttc", "NotoSansCJK-Bold.ttc",
                "wqy-zenhei.ttc", "DejaVuSans.ttf"])
    for name in choices:
        try:
            return ImageFont.truetype(str(name), size)
        except OSError:
            pass
    return ImageFont.load_default()


def captions(c, i):
    """Current phase for the GIF, and selective marks for contact frames."""
    label = next((v for k, v in reversed(list(c.labels.items())) if k <= i), "")
    if c.name == IDLE:
        phase = "头部扫描" if 14 <= i <= 22 else "戒备"
        mark = {1: "戒备", 14: "微仰", 15: "锁停", 21: "回正", 22: "锁停"}.get(i)
    elif c.name == WALK:
        phase = "右脚承重" if i <= 16 else "左脚承重"
        mark = {1: "右脚落地", 17: "左脚落地"}.get(i)
    elif c.name == BURST:
        phase = f"第 {(i - 1) // 4 + 1} 拍"
        mark = "后坐" if i % 4 == 2 else None
    elif c.name == RELOAD:
        phase = label
        mark = c.labels.get(i) or {6: "压停", 9: "离手", 18: "腰侧锁停", 32: "拍击",
                                   37: "扣回", 41: "锁平", 46: "完毕"}.get(i)
    elif c.name == KNEEL:
        phase = label
        mark = c.labels.get(i) or {11: "落膝", 25: "微颤", 31: "锁止", 48: "完毕"}.get(i)
    else:
        phase = label
        mark = c.labels.get(i) or {3: "后坐", 4: "压回"}.get((i - 1) % 8 + 1)
    hot = mark in ("后坐", "重狙击发", "装填上膛", "拍击", "右脚落地", "左脚落地")
    return phase, mark, hot


def stage(clip, i, cache):
    zoom, x, y = 2.38, 140, 447
    svg = render.build_frame_svg(clip, i, cache, width=CW * 2, height=CH * 2,
                                 bg="#c4cfd4", show_guides=False, show_weapons=True,
                                 origin_x=x, origin_y=y, zoom=zoom)
    # Shallow shadows follow the actual boot projections. No added layers
    # in the XFL and no change to the renderer's master transform.
    shadows = []
    for ln, sym, _, mat in clip.eval_frame(i):
        if sym != "Symbol 123":
            continue
        sole = rig.LOC_F_FT_SOLE if ln == RIGHT[0] else rig.LOC_N_FT_SOLE
        gx, gy = rig.clip_to_game(*rig._xf(mat, *sole))
        cx, cy = x + gx * zoom, y + (10 if ln == RIGHT[0] else 8.2) * zoom
        strength = .29 * max(.15, 1 + gy / 14)
        shadows.append(f'<ellipse cx="{cx:.2f}" cy="{cy:.2f}" rx="35" ry="6" '
                       f'fill="#203542" opacity="{strength:.2f}"/>')
    floor = ('<path d="M0 455 H448 V500 H0Z" fill="#b6c2c9"/>'
             '<path d="M0 455.5H448" stroke="#93a6b0"/>')
    return svg.replace("/>", "/>" + floor + "".join(shadows), 1)


def preview_files(c, skin):
    return PRE / f"{c.name}_{skin}_sheet.png", PRE / f"{c.name}_{skin}.gif"


def layout(c):
    cols = 6 if c.name == IDLE else 8
    rows = math.ceil(len(c.frames) / cols)
    return cols, ((CW + GAP) * cols + GAP, HEAD + (CH + GAP) * rows)


def save_sheet(c, skin, imgs, path):
    cols, size = layout(c)
    sheet = Image.new("RGB", size, PANEL)
    dr = ImageDraw.Draw(sheet)
    dr.rectangle((0, 0, size[0], HEAD - GAP), INK)
    dr.rectangle((0, 0, 6, HEAD - GAP), TEAL)
    dr.text((25, 16), "R02", TEAL, font=font(29, True))
    dr.text((104, 12), c.name, TEXT, font=font(28))
    dr.text((size[0] - 24, 31), f"{skin}    /    {len(imgs):02d} F    /    30 FPS",
            TEXT, font=font(20, True), anchor="rm")
    for j, img in enumerate(imgs):
        row, col = divmod(j, cols)
        x, y = GAP + col * (CW + GAP), HEAD + row * (CH + GAP)
        sheet.paste(img.resize((CW, CH), Image.Resampling.LANCZOS), (x, y))
        _, mark, hot = captions(c, j + 1)
        dr.rectangle((x, y, x + 41, y + 21), ORANGE if hot else TEAL if mark else PANEL)
        dr.text((x + 6, y + 2), f"F{j+1:02d}", INK if mark else TEXT, font=font(15, True))
        if mark:
            dr.text((x + 50, y + 2), mark, INK, font=font(13))
    if c.name == RELOAD:
        x, y = size[0] - 2 * (CW + GAP) + 24, size[1] - CH + 82
        dr.text((x, y), "F46    /    END", TEAL, font=font(21, True))
        dr.text((x, y + 34), DONE, TEXT, font=font(17))
    sheet.save(path)


def timing(n):
    # GIF stores centiseconds. Carry the fraction to the next frame.
    return [10 * (round(100 * (i + 1) / 30) - round(100 * i / 30)) for i in range(n)]


def save_gif(c, imgs, path):
    w, h = imgs[0].size
    frames = []
    for i, im in enumerate(imgs, 1):
        phase, _, hot = captions(c, i)
        page = Image.new("RGB", (w, h + 54), INK)
        page.paste(im)
        dr = ImageDraw.Draw(page)
        dr.rectangle((0, h, round(i * w / len(imgs)) - 1, h + 2), ORANGE if hot else TEAL)
        dr.text((14, h + 15), c.name, TEXT, font=font(19))
        dr.text((158, h + 17), phase, ORANGE if hot else TEAL, font=font(16))
        dr.text((w - 14, h + 28), f"{i:02d} / {len(imgs):02d}", TEXT, font=font(18, True), anchor="rm")
        frames.append(page)
    # One shared palette prevents the locked head from flickering during a step.
    sample = Image.new("RGB", (4 * w, 3 * (h + 54)))
    for i in range(12):
        sample.paste(frames[round(i * (len(frames) - 1) / 11)], (i % 4 * w, i // 4 * (h + 54)))
    palette = sample.quantize(colors=256)
    indexed = [im.quantize(palette=palette, dither=Image.Dither.NONE) for im in frames]
    indexed[0].save(path, save_all=True, append_images=indexed[1:], loop=0, optimize=False,
                    duration=timing(len(frames)), disposal=1)


def render_previews(c, clip, skin):
    cache = {p.stem: render.load_svg_inner(p) for p in (BASE / "skins" / skin).glob("s*.svg")}
    missing = set(render.SYMBOL_TO_SVG.values()) - cache.keys()
    if missing:
        raise ValueError(f"{skin}: missing SVGs {sorted(missing)}")
    PRE.mkdir(exist_ok=True)
    sheet, gif = preview_files(c, skin)
    with tempfile.TemporaryDirectory() as tmp:
        files = [Path(tmp) / f"{i:03d}.svg" for i in range(clip.total_frames)]
        pngs = [p.with_suffix(".png") for p in files]
        for i, sf in enumerate(files):
            sf.write_text(stage(clip, i, cache), encoding="utf-8")
        render.rasterize_svgs(files, pngs)
        images = []
        for png in pngs:
            with Image.open(png) as im:
                images.append(im.convert("RGB"))
    save_sheet(c, skin, images, sheet)
    save_gif(c, images, gif)


def require(ok, why):
    if not ok:
        raise ValueError(why)


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def bounds(values):
    return [round(min(values), 3) + 0., round(max(values), 3) + 0.]


def span(values):
    return round(max(values) - min(values), 4)


def test_preview(c, skin):
    sheet, gif = preview_files(c, skin)
    with Image.open(sheet) as png:
        require(png.format == "PNG" and png.size == layout(c)[1], str(sheet))
        png.verify()
    with Image.open(gif) as im:
        require(im.format == "GIF" and im.n_frames == len(c.frames) and im.info["loop"] == 0,
                f"Invalid GIF {gif}")
        for i, ms in enumerate(timing(len(c.frames))):
            im.seek(i)
            im.load()
            require(im.info["duration"] == ms, f"GIF timing {gif} F{i+1}")
    return dict(ok=True, sheet_png=sheet.relative_to(BASE).as_posix(),
                gif=gif.relative_to(BASE).as_posix(), sheet_frames=len(c.frames),
                gif_frames=len(c.frames), gif_ms=sum(timing(len(c.frames))),
                sheet_sha256=sha(sheet), gif_sha256=sha(gif))


def inspect_clip(c, clip):
    """Audit the actual XML. Check baked keys and seams in addition to classic tweens."""
    report = clip.audit()
    n = len(c.frames)
    name = c.name
    require(report["ok"] and not report["angle_jumps_over_120"], str(report))
    require(clip.name == "终结者动作/" + name and clip.total_frames == n, name)
    require(report["labels"] == c.labels, f"{name} labels")
    require(clip.scripts == ({n - 1: [DONE]} if c.finish else {}), f"{name} scripts")
    order = [ln for ln in rig.DEFAULT_LAYER_ORDER if ln != "副武器"]
    actual = [ln for ln, _ in clip.layer_tracks if ln not in ("Labels Layer", "Script Layer")]
    require(actual == order and order.index("远大腿") < order.index("胯") < order.index("近大腿"),
            f"{name} layer order")
    for ln, track in clip.layer_tracks:
        end = 0
        for key in track:
            require(key["index"] == end and key["duration"] > 0, f"{name} {ln} gap at {end}")
            end += key["duration"]
        require(end == n, f"{name} {ln} duration")

    frames, roots, floor, torso, pitches, kicks, muzzle, errors = [], [], [], [], [], [], [], []
    for i, f in enumerate(c.frames):
        tag = f"{name} F{i+1}"
        draws = clip.eval_frame(i)
        syms = {ln: sym for ln, sym, _, _ in draws}
        m = {ln: mat for ln, _, _, mat in draws}
        require(list(reversed(m)) == order and len(draws) == len(order), tag + " layer coverage")
        require((syms["远大腿"], syms["近大腿"], syms["主武器"], syms["副手"]) ==
                ("Symbol 122", "Symbol 120", "Symbol 127", "Symbol 116"), tag + " mounts")
        # Each part is a rigid body. S127 has a constant negative determinant.
        for ln, mat in m.items():
            sx, sy, _, _, _, det = render.decompose_2d(mat)
            scale = .2777 if ln == "主武器" else rig.S
            require((det < 0) == (ln == "主武器") and abs(sx - scale) < .000002
                    and abs(abs(sy) - scale) < .000002, f"{tag} {ln} scale or reflection")
        _, baked = solve(f)
        for ln, (sym, mat, _) in baked.items():
            require(syms[ln] == sym and max(abs(a-b) for a, b in zip(m[ln], mat)) < .000051,
                    f"{tag} {ln} stale matrix")
        frames.append(m)
        waist = rig._xf(m["胯"], *rig.LOC_PELVIS_WAIST)
        dy = (waist[1] - rig._W_WAIST[1]) * S
        require(abs(dy - f.p.root_dy) < .001, tag + " root height")
        roots.append(round(dy, 3))
        # S120 and S122 legs share the boot drawing, but use distinct sole sockets.
        ys = [rig._xf(m["近脚"], *rig.LOC_N_FT_SOLE)[1],
              rig._xf(m["远脚"], *rig.LOC_F_FT_SOLE)[1]]
        require(abs(max(ys) - rig.GROUND_CLIP_Y) < .001, tag + " support lost")
        if name in (IDLE, BURST, RELOAD):
            require(abs(min(ys) - rig.GROUND_CLIP_Y) < .001, tag + " boot lift")
        floor.append(max(ys))
        hip = -angle(m["胯"])
        back = -3.1 - angle(m["腹"])
        total = -6.6 - angle(m["胸"])
        spine, chest = back - hip, total - back
        require(-6.001 <= hip <= 12.001 and -5.001 <= spine <= 6.001
                and -5.001 <= chest <= 6.001, tag + " torso limits")
        torso.append((hip, spine, chest, total))
        gun = m["主武器"]
        pitch = wrap(angle(gun) - 180)
        recoil, drift = rot(sub(gun[4:], rig.game_to_clip(*f.mount)), -pitch)
        require(abs(pitch - f.p.gun_pitch) < .001 and abs(drift) < .001
                and abs(recoil - f.p.gun_recoil) < .001, tag + " impulse")
        pitches.append(round(pitch, 3))
        kicks.append(round(recoil, 3))
        muzzle.append(rig._xf(gun, 278, -18)[1])  # xfl_render S127 marker
        palm = rig._xf(m["副手"], *rig.LOC_S116_PALM)
        target = (rig._xf(gun, SUPPORT[0] / .2777, SUPPORT[1] / .2777)
                  if f.p.far_grip_gun else rig.game_to_clip(*f.free[:2]))
        errors.append((math.dist(rig._xf(m["主手"], *rig.LOC_S128_LONGGUN), gun[4:]),
                       math.dist(palm, target)))
    primary, support = (max(channel) for channel in zip(*errors))
    require(max(primary, support) < .001, name + " grip")
    jump, idx, layer = max((abs(wrap(angle(m[ln]) - angle(frames[i-1][ln]))), i + 1, ln)
                           for i, m in enumerate(frames) if i or not c.finish for ln in order)
    require(jump <= 120, f"{name} F{idx} {layer} {jump} degrees")
    checks = dict(
        root_dy_game_px=bounds(roots), support_sole_y_clip_px=bounds(floor),
        torso_deg=dict(zip(("pelvis", "spine", "chest", "sum"), map(bounds, zip(*torso)))),
        head_y_span_game_px=span([m["头"][5] * S for m in frames]),
        shoulder_y_span_game_px=span([rig._xf(m["胸"], *rig.LOC_CHEST_NEAR_SH)[1] * S for m in frames]),
        muzzle_y_span_game_px=span([y * S for y in muzzle]), gun_pitch_deg=bounds(pitches),
        gun_recoil_clip_px=bounds(kicks), max_grip_error_clip_px=round(primary, 6),
        max_palm_error_clip_px=round(support, 6), determinant_flips=0,
        max_adjacent_turn_deg=round(jump, 4), max_turn_to_frame=idx, max_turn_layer=layer,
        checked_loop_seam=not c.finish, layer_order_matches_default=True,
    )

    def locked(layers, start=1, end=n):
        return all(m[k] == frames[start-1][k] for k in layers for m in frames[start:end])

    if name in (IDLE, BURST, RELOAD):
        require(locked(LOWER), name + " drifting base")
    if name == IDLE:
        travel = span([m["胸"][5] * S for m in frames])
        require(locked(["主武器"]) and set(pitches) == {-2} and abs(travel - .8) < .001,
                name + " idle")
        require(locked(set(order) - {"头"}, 13, 22) and frames[0] == frames[-1], name + " scan")
        checks.update(chest_travel_game_px=travel, scan_frames=[14, 15, 21, 22])
    if name in (WALK, MOVING) or c.segment:
        require(bounds(roots) == [1, 5] and locked(["胸", "腹"]), name + " stabilization")
        require(max(abs(angle(m["胸"])) for m in frames) <= 8, name + " lean")
        for j in range(0, n, 32):
            require(locked(["头"], j+1, j+32) and locked(LOWER, j+1, j+3)
                    and locked(LOWER, j+17, j+19), name + " three-frame plant")
        checks.update(double_support_frames_per_step=3, head_locked_per_32f=True)
        if name == WALK:
            require(locked(["主武器"]) and span(muzzle) == 0, name + " barrel drift")
        else:
            elev = [e for part, _, e in SEGMENTS if not c.segment or name == part]
            peaks = []
            for j in range(n):
                hit = j % 8 == 2
                require(pitches[j] == elev[j//32] + (2.5 if hit else 0)
                        and (kicks[j] == 7.5 if hit else 0 <= kicks[j] < 7.5), name + " cadence")
                if hit:
                    peaks.append(j + 1)
            checks.update(peak_frames=peaks, base_pitch_deg=elev, pitch_reset_after_frames=1)
    if name == KNEEL:
        require(locked(order, 14, 23) and roots[13:40] == [44] * 27, name + " kneel hold")
        require(kicks[23:31] == [12, 12, 12, 12, 9, 6, 3, 0] and frames[30] == frames[13]
                and locked(order, 31, 40) and frames[0] == frames[-1], name + " reset")
        require(all(abs(roots[i] - roots[i+1] - 5.15) < .001 for i in range(39, 47)),
                name + " press-up")
        checks.update(still_frames=[14, 23], peak_frames=[24, 25, 26, 27], rise_game_px_per_frame=5.15)
    if name == BURST:
        require(locked(["头"]) and frames == frames[:4] * 8 and bounds(kicks) == [2, 8.5]
                and span(muzzle) == 0, name + " four-frame impulse")
        checks["peak_frames"] = [i+1 for i, k in enumerate(kicks) if k == 8.5]
        require(len(checks["peak_frames"]) == 8, name + " count")
    if name == RELOAD:
        free = [i+1 for i, f in enumerate(c.frames) if not f.p.far_grip_gun]
        require(free == list(range(9, 37)) and locked(["副手"], 18, 19)
                and pitches[5:38] == [-20] * 33 and pitches[40:] == [0] * 6
                and locked(order, 41, 46), name + " reload")
        impulse = [(frames[i]["主武器"][5] - frames[24]["主武器"][5]) * S for i in [25, 26]]
        require(all(abs(v + 1.5) < .001 for v in impulse), name + " seat impulse")
        checks.update(free_hand_frames=[9, 36], waist_hold=[18, 19], regrip=37,
                      seat_impulse_game_px=[round(v, 3) for v in impulse])
    report.update(path=c.path.relative_to(BASE).as_posix(), sha256=sha(c.path), checks=checks)
    return report, frames


def review_page(catalog, readback):
    """Standalone dual-skin player. Reuse the same 19 matrix tracks at any zoom."""
    defs, stages = [], []
    order = list(readback[IDLE][0])  # XFLClip.eval_frame already returned back to front
    symbols = rig.evaluate_pose(pose())
    for skin in SKINS:
        for symbol in sorted({symbols[ln][0] for ln in order}):
            if symbol in render.WEAPON_PROPS:
                art = render.WEAPON_PROPS[symbol]
            else:
                key = render.SYMBOL_TO_SVG[symbol]
                art = render.load_svg_inner(BASE / "skins" / skin / (key + ".svg"))
            # Skin group names can repeat across parts. Namespace these IDs.
            ident = skin + symbol.split()[-1]
            art = art.replace(' id="', f' id="{ident}-').replace('url(#', f'url(#{ident}-')
            defs.append(f'<g id="{ident}">{art}</g>')
        parts = "".join(f'<use href="#{skin}{symbols[ln][0].split()[-1]}"/>' for ln in order)
        stages.append(f'''<article data-skin="{skin}">
          <header><b>{skin}</b><a class="gif">GIF</a><a class="sheet">接触表</a></header>
          <svg viewBox="-59 -188 188 210" aria-label="{skin}">
            <path d="M-600 3.5H600V22H-600Z" fill="#b6c2c9"/>
            <path d="M-600 3.5H600" stroke="#93a6b0" stroke-width=".4"/>
            <g fill="#203542"><ellipse cy="8.2" rx="14" ry="2.5"/><ellipse cy="10" rx="14" ry="2.5"/></g>
            <g transform="matrix({-S} 0 0 {S} {rig.MASTER_TX} {rig.MASTER_TY})">{parts}</g>
          </svg></article>''')
    data = []
    for c in catalog:
        frames = []
        for i, m in enumerate(readback[c.name]):
            frame = c.frames[i]
            feet = []
            for ln, pt in (("近脚", rig.LOC_N_FT_SOLE), ("远脚", rig.LOC_F_FT_SOLE)):
                x, y = rig.clip_to_game(*rig._xf(m[ln], *pt))
                feet.append([round(x, 3), round(.29 * max(.15, 1 + y / 14), 3)])
            frames.append(dict(m=[m[ln] for ln in order], feet=feet, cue=captions(c, i + 1),
                               dy=round(frame.p.root_dy, 2), pitch=round(frame.p.gun_pitch, 2),
                               kick=round(frame.p.gun_recoil, 2), lock=frame.p.far_grip_gun))
        data.append(dict(name=c.name, xml="../" + c.path.relative_to(BASE).as_posix(),
                         labels=c.labels, frames=frames))
    return (PLAYER.replace("$DEFS", "".join(defs)).replace("$STAGES", "".join(stages))
            .replace("$DATA", json.dumps(data, ensure_ascii=False, separators=(",", ":"))))


PLAYER = r'''<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>R02 · 终结者单持长枪双皮审片</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#0e181f;color:#e6f0f2;font:15px "Microsoft YaHei",sans-serif}
main{max-width:1100px;padding:16px 22px;margin:auto}header,nav,footer,.bar{display:flex;gap:12px;align-items:center;flex-wrap:wrap}
h1{margin:0 auto 0 0;font-size:21px}strong{color:#71ded9;font:700 24px Consolas,monospace;margin-right:14px}
button,a,select{cursor:pointer;background:none;color:inherit;border:1px solid #40545e;padding:7px 11px;border-radius:4px;font:inherit;text-decoration:none}
a:hover,button:hover,button[aria-pressed=true]{background:#71ded9;color:#0e181f;border-color:#71ded9}a,small{font-size:13px}
nav{margin:14px 0;gap:5px}nav button{font-size:14px;padding:7px 10px}nav button:nth-child(7){margin-left:auto}
section{display:grid;grid-template-columns:1fr 1fr;gap:3px;background:#18262e}
article{background:#c4cfd4;min-width:0;overflow:hidden}article header{background:#253640;padding:7px 14px;gap:8px}
article b{margin-right:auto;font:600 16px Consolas,monospace}article a{border:0;padding:4px 7px;color:#b7ced4}
article svg{display:block;overflow:visible;width:100%;height:min(54vh,51vw,590px)}
footer{justify-content:space-between;padding:10px 14px;background:#1d2d37;gap:7px;color:#bfd2d8;font:14px Consolas,monospace}
footer b{color:#e6f0f2}#phase{min-width:165px;color:#71ded9}#phase.hot{color:#ffac52}
#rail{position:relative;margin:6px 8px 0;height:42px}input{margin:0 -8px;width:calc(100% + 16px);accent-color:#71ded9;height:22px;cursor:pointer}
#rail button{position:absolute;top:20px;transform:translateX(-50%);padding:0;width:11px;height:16px;border:0}
#rail button:after{content:"";display:block;width:3px;height:9px;margin:auto;background:#67a8ac}
#rail button.hot:after{background:#ffac52;height:13px}#rail button:hover:after{background:#12212b}
.bar{gap:7px}select{background:#1d2d37}#count{min-width:100px;font:700 17px Consolas,monospace;text-align:center}
#play{background:#71ded9;color:#10242b;font-weight:bold;min-width:70px}small{margin-left:auto;color:#9bb2bd}
#jump{margin:10px 0 0}#jump button{border:none;background:#223541;font-size:13px}#jump button:hover{background:#71ded9}
@media(max-width:830px){main{padding:9px}h1{font-size:17px}nav button:nth-child(7){margin-left:0}article header{padding:5px;gap:2px}
article b{font-size:13px}article a{font-size:11px;padding:3px}footer{font-size:12px}small{display:none}.bar{gap:4px}button,select{padding:6px}}
</style>
<svg width="0" height="0" style="position:absolute"><defs>$DEFS</defs></svg>
<main>
<header><h1><strong>R02</strong>终结者 · 单持长枪</h1><small>双皮同步审片　30 FPS</small><a id="xml" download>当前 XML</a><a href="../audit_report.json">体检报告</a></header>
<nav id="tabs" aria-label="动作"></nav>
<section>$STAGES</section>
<footer><b id="phase"></b><span>重心 <b id="dy"></b> px</span><span>俯仰 <b id="pitch"></b>°</span><span>后坐 <b id="kick"></b> px</span><span id="lock"></span></footer>
<div id="rail"><input id="time" type="range" min="1" aria-label="当前帧"></div>
<div class="bar"><button id="play">暂停</button><button id="prev" aria-label="上一帧">◀</button><output id="count"></output><button id="next" aria-label="下一帧">▶</button>
<select id="rate" aria-label="速度"><option value="1">1.0 ×</option><option value=".5">0.5 ×</option><option value=".25">0.25 ×</option></select>
<small>空格暂停或播放　← → 逐帧　点击刻度定位</small></div>
<nav id="jump" aria-label="关键帧"></nav>
</main>
<script>
const clips=$DATA;
const $=id=>document.getElementById(id),views=[...document.querySelectorAll('article')].map(el=>({
  el, parts:[...el.querySelectorAll('use')], feet:[...el.querySelectorAll('ellipse')]}));
const two=n=>String(n).padStart(2,'0');
let clip, pos=0, run=!matchMedia('(prefers-reduced-motion: reduce)').matches, last=0, carry=0;
function button(parent,text,fn){
  const b=document.createElement('button'); b.textContent=text; b.onclick=fn; $(parent).append(b); return b;
}
function draw(i){
  const n=clip.frames.length; pos=(i+n)%n; const f=clip.frames[pos];
  for(const v of views){
    v.parts.forEach((p,k)=>p.setAttribute('transform','matrix('+f.m[k].join(' ')+')'));
    v.feet.forEach((p,k)=>{p.setAttribute('cx',f.feet[k][0]); p.setAttribute('opacity',f.feet[k][1])});
  }
  $('time').value=pos+1; $('count').textContent='F'+two(pos+1)+' / '+n;
  $('phase').textContent=[...new Set(f.cue.slice(0,2).filter(Boolean))].join(' · ');
  $('phase').className=f.cue[2]?'hot':'';
  for(const key of ['dy','pitch','kick']) $(key).textContent=f[key];
  $('lock').textContent=f.lock?'副手已锁定':'副手已离开';
}
function play(on){run=on; last=0; carry=0; $('play').textContent=on?'暂停':'播放'}
function seek(i){play(false);draw(i)}
function choose(c){
  clip=c; $('time').max=c.frames.length; $('xml').href=c.xml;
  for(const b of $('tabs').children)b.setAttribute('aria-pressed',String(b.textContent===c.name));
  for(const {el} of views){
    const stem=c.name+'_'+el.dataset.skin;
    el.querySelector('.gif').href=stem+'.gif'; el.querySelector('.sheet').href=stem+'_sheet.png';
  }
  $('jump').replaceChildren(); document.querySelectorAll('#rail button').forEach(e=>e.remove());
  c.frames.forEach((f,i)=>{
    if(!f.cue[1])return;
    const title='F'+two(i+1)+'  '+f.cue[1],go=()=>seek(i),b=button('rail','',go);
    b.style.left=i*100/(c.frames.length-1)+'%'; b.title=title; b.setAttribute('aria-label',title);
    if(f.cue[2])b.className='hot';
    if(c.labels[i+1]||Object.keys(c.labels).length<2||f.cue[1]==='拍击'||f.cue[1]==='扣回')button('jump',title,go);
  });
  play(run); draw(0);
}
clips.forEach(c=>button('tabs',c.name,()=>choose(c)));
$('time').oninput=e=>seek(+e.target.value-1); $('prev').onclick=()=>seek(pos-1); $('next').onclick=()=>seek(pos+1);
$('play').onclick=()=>play(!run);
document.addEventListener('keydown',e=>{
  if(e.target.tagName==='SELECT'||e.altKey||e.ctrlKey||e.metaKey)return;
  if(e.code==='Space')play(!run);
  else if(e.key==='ArrowLeft')seek(pos-1);
  else if(e.key==='ArrowRight')seek(pos+1);
  else return;
  e.preventDefault();
});
function tick(now){
  if(run&&last){carry+=Math.min(100,now-last)*.03*Number($('rate').value);
    if(carry>=1){draw(pos+Math.floor(carry));carry%=1}}
  last=now;requestAnimationFrame(tick);
}
choose(clips[2]);requestAnimationFrame(tick);
</script></html>'''


def build(check_only=False):
    reports, readback, ids = [], {}, set()
    catalog = clips()
    for c in catalog:
        xfl = render.XFLClip(c.path, REF) if check_only else export(c)
        ident = xfl.root.attrib["itemID"]
        require(ident not in ids, "Duplicate XFL itemID " + ident)
        ids.add(ident)
        report, readback[c.name] = inspect_clip(c, xfl)
        report["previews"] = {}
        for skin in SKINS:
            if not check_only:
                render_previews(c, xfl, skin)
            report["previews"][skin] = test_preview(c, skin)
        reports.append(report)
        print(f"OK  {c.name}  {xfl.total_frames}f  {len(SKINS)} skins", flush=True)
    for i, (name, _, _) in enumerate(SEGMENTS):
        require(readback[name] == readback[MOVING][32*i:32*(i+1)], name + " segment mismatch")
        for a, b in zip(readback[WALK], readback[name]):
            require(all(a[k] == b[k] for k in LOWER), name + " gait mismatch")
    player = PRE / "index.html"
    page = review_page(catalog, readback).encode("utf-8")
    if check_only:
        require(player.read_bytes() == page, "Review page is stale")
    else:
        player.write_bytes(page)
    result = dict(ok=True, warnings=[], angle_jumps_over_120=[], determinant_flips=0,
                  player=player.relative_to(BASE).as_posix(), player_sha256=sha(player),
                  unknown_symbols=[], fps=30, main_clips=6, segments=3,
                  evaluated_frames=sum(len(f) for f in readback.values()),
                  sheets=len(reports) * len(SKINS), gifs=len(reports) * len(SKINS),
                  segments_match_master=True, lower_body_matches_walk=True,
                  layer_order=[k for k in rig.DEFAULT_LAYER_ORDER if k != "副武器"],
                  workbench_sha256={p.name: sha(p) for p in (BASE / "workbench").glob("*.py")},
                  validation="XFLClip.audit + baked matrix checks + PNG and GIF readback",
                  ground_note="渲染器统一取 (18,17.5)。精检按骨架分别取右脚 (18,17.5) 和左脚 (18,22.4)。",
                  clips=reports)
    path = BASE / "audit_report.json"
    data = json.dumps(result, ensure_ascii=False, indent=2) + "\n"
    if check_only:
        require(json.loads(path.read_text("utf-8")) == json.loads(data), "Audit manifest mismatch")
    else:
        path.write_text(data, encoding="utf-8")
    print(f"Verified {len(reports)} XMLs, {result['sheets']} sheets, {result['gifs']} GIFs")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Verify existing output without rewriting files")
    build(parser.parse_args().check)
