#!/usr/bin/env python3
"""Rebuild the R02 XFL clips, review sheets, GIFs and audit_report.json.

Run with Python 3.10+, Pillow, and the rasterizer used by workbench/xfl_render.
All authoring times below are one-based. Positions are right-facing game pixels.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import re
import tempfile
from dataclasses import dataclass
from pathlib import Path
from xml.dom import minidom

from PIL import Image, ImageChops, ImageDraw, ImageFont

from workbench import xfl_render as render
from workbench import xfl_rig as rig


HERE = Path(__file__).resolve().parent
OUT = HERE / "output"
PREVIEWS = HERE / "previews"
REF = HERE / "reference_xfl"
END = "_parent.动画完毕();"
JUMP_MARKS = {1: "起跳", 9: "滞空", 19: "砸地死停", 24: "液压起立"}
ATTACK_MARKS = {1: "射击", 15: "上射击", 29: "下射击", 43: "换弹匣", 60: "换弹点"}
PICK_MARKS = {1: "下蹲", 11: "拾取点", 16: "液压起立"}
IRON = {"手枪行走", "手枪攻击", "双枪跳"}
SEGMENT = "单手换弹"
SCALE = rig.S * rig.MASTER_SCALE


def lerp(a, b, t):
    if isinstance(a, tuple):
        return tuple(x + (y - x) * t for x, y in zip(a, b))
    return a + (b - a) * t


def track(f, keys):
    """Hard stops use repeated values. Travel between stops has constant velocity."""
    before = max((i for i in keys if i <= f), default=min(keys))
    after = min((i for i in keys if i >= f), default=max(keys))
    if before == after:
        return keys[before]
    return lerp(keys[before], keys[after], (f - before) / (after - before))


def point(m, local=(0, 0)):
    return rig.clip_to_game(*rig._xf(m, *local))


def angle(m):
    return math.degrees(math.atan2(m[1], m[0]))


def wrap(a):
    return (a + 180) % 360 - 180


def orient(p, main, sub=None):
    """Solve wrist rotations *after* two-bone IK. Mount and fingers stay together."""
    ev = rig.evaluate_pose(p)
    p.near_wrist = wrap(p.near_wrist + main - angle(ev["主手"][1]))
    if sub is not None:
        p.far_wrist = wrap(p.far_wrist + sub - angle(ev["副手"][1]))
    return p


def stance(dy=2.4, weapon="pistol"):
    # far_* = foreground RIGHT hip (Symbol 122), near_* = rear LEFT (120).
    return rig.Pose(root_dy=dy, weapon=weapon, pelvis_pitch=0.5, spine_pitch=0.8,
                    chest_pitch=0.4, head_pitch=-1.7, far_foot_ik=(-15, 0),
                    near_foot_ik=(34, 0), far_shoulder=4, far_elbow=17,
                    far_wrist=-18, gun_pitch=-8, near_shoulder=26, near_elbow=43)


def idle(f):
    servo = track(f, {1: 0, 5: 0, 15: .8, 21: .8, 31: 0})
    return orient(stance(2.4 + servo), 54)


def boot(p, right, x, y, pitch):
    """Pose accepts sole targets relative to a flat foot. Undo the ankle orbit."""
    ankle, sole = ((rig.LOC_F_FT_AN, rig.LOC_F_FT_SOLE) if right else
                   (rig.LOC_N_FT_AN, rig.LOC_N_FT_SOLE))
    dx, dy = (ankle[0] - sole[0]) * SCALE, (sole[1] - ankle[1]) * SCALE
    sn, cs = math.sin(math.radians(pitch)), math.cos(math.radians(pitch))
    target = x + dx * (1 - cs) + dy * sn, y + dy * (1 - cs) - dx * sn
    if right:
        p.far_foot, p.far_foot_ik = pitch, target
    else:
        p.near_foot, p.near_foot_ik = pitch, target


def gait(f, run=False):
    half = 11 if run else 16
    t = (f - 1) % (2 * half)
    phase = t % half
    if run:
        sink = (6, 4.6, 5.2, 4.5, 3.5, 2.5, 1.5, 1, 1, 1.6, 2.6)[phase]
        p = stance(sink)
        p.pelvis_pitch, p.spine_pitch, p.chest_pitch, p.head_pitch = 1, 3.4, 1.8, -5.8
        # Close carry. The wrist stays in world space while the elbow takes the hit.
        p.near_hand_ik = (26, -116)
        p.gun_pitch = 5
        p.far_shoulder = track(t, {0: 4, 2: 4, 6: -14, 10: -46, 13: -46,
                                   17: -18, 21: 4})
        p.far_elbow, p.far_wrist = 90, -28
        # Distance from each lane centre, clearance and toe angle.
        swing = {0: (24, 0, 0), 10: (-19, 0, 0), 11: (-24, -3, 10),
                 12: (-28, -12, 21), 13: (-32, -23, 29),
                 15: (-22, -34, 24), 17: (1, -32, 13),
                 19: (22, -22, 0), 20: (28, -15, -6), 21: (28, -9, -5)}
    else:
        sink = track(phase, {0: 4.6, 1: 3.4, 2: 4, 3: 3.8, 9: 1.4, 12: 1.4, 15: 2.8})
        p = stance(sink)
        p.gun_pitch = 0
        sx, sy = point(rig.evaluate_pose(p)["胸"][1], rig.LOC_CHEST_NEAR_SH)
        p.near_hand_ik = (sx + 50, sy - sink + 3)
        p.far_shoulder = track(t, {0: 13, 3: 13, 8: 0, 14: -23, 18: -23,
                                   23: -8, 30: 13})
        p.far_elbow = track(t, {0: 21, 5: 21, 14: 29, 19: 29, 30: 21})
        p.far_wrist = -12
        swing = {0: (20, 0, 0), 16: (-20, 0, 0), 17: (-22.5, -3, 7),
                 20: (-24, -10, 14), 22: (-18, -13, 12), 25: (1, -14, 5),
                 28: (18, -11, -4), 30: (24, -7, -7), 31: (22.5, -4, -4)}
    for right, offset, lane in ((True, 0, 0), (False, half, 18)):
        x, y, a = track((t + offset) % (2 * half), swing)
        boot(p, right, x + lane, y, a)
    return orient(p, 62 + p.gun_pitch)


def jump(f, dual=False):
    # Preload, launch, short ballistic arc, five locked samples, straight lift.
    drop = track(f, {1: 2.4, 2: 2.4, 4: 16, 5: 16, 6: 7, 7: -11, 8: -25,
                     9: -35, 10: -42, 11: -47, 12: -49, 13: -49, 14: -47,
                     15: -43, 16: -36, 17: -26, 18: -12,
                     19: 22, 20: 20.5, 21: 21.4, 22: 20.8, 23: 21, 30: 2.4})
    p = stance(drop, "dual_gun" if dual else "pistol")
    if 7 <= f <= 18:
        # Right boot leads. The two legs fold on different lines in projection.
        front = track(f, {7: (-14, -2, 5), 9: (11, -16, 6), 11: (24, -19, 1),
                          14: (24, -19, 1), 16: (9, -12, 0), 18: (-14, -1, 0)})
        rear = track(f, {7: (25, -2, 6), 9: (-6, -7, 14), 11: (-17, -13, 19),
                         14: (-17, -13, 19), 16: (-3, -8, 12), 18: (32, -1, 0)})
        for right, (x, y, a) in ((True, front), (False, rear)):
            boot(p, right, x, drop + y, a)
    locked = track(f, {1: 0, 5: 0, 8: 1, 23: 1, 29: 0})
    p.head_pitch += 4 * locked
    if dual:
        p.dual_main_pitch = p.dual_sub_pitch = lerp(-5, -10, locked)
        p.near_hand_ik = lerp((30, -108 + drop), (42, -116 + drop), locked)
        p.far_hand_ik = lerp((59, -125 + drop), (73, -133 + drop), locked)
        return orient(p, 62 + p.dual_main_pitch, 65 + p.dual_sub_pitch)
    p.gun_pitch = lerp(-8, -15, locked)
    p.near_shoulder = lerp(26, 71, locked)
    p.near_elbow = lerp(43, 8, locked)
    p.far_shoulder = lerp(4, -4, locked)
    p.far_elbow = lerp(17, 49, locked)
    return orient(p, 62 + p.gun_pitch)


def wrist_for(target, rotation, main):
    """Invert the grip socket. Pose.*_hand_ik actually targets the wrist."""
    pivot, handle = ((rig.LOC_N_HD_WR, rig.LOC_N_HD_GRIP) if main else
                     (rig.LOC_F_HD_WR, rig.LOC_F_HD_GRIP))
    offset = rig._rot_mat(SCALE, SCALE, rotation, 0, 0)
    x, y = rig._xf(offset, handle[0] - pivot[0], handle[1] - pivot[1])
    return target[0] + x, target[1] - y


def sight(base, kick=False):
    # Rotate the entire aiming line. One displaced frame, no residual oscillation.
    theta = math.radians(base)
    reach = 59.65 - (5.5 if kick else 0)
    return (-3.82 + reach * math.cos(theta), -133.07 - reach * math.sin(theta),
            base + (10 if kick else 0))


def attack(f):
    p = stance()
    if f < 43:
        base = track(f, {1: 0, 10: 0, 13: 22, 23: 22, 27: -22, 37: -22, 40: 0})
        x, y, a = sight(base, f in (1, 15, 29))
        p.head_pitch -= base * .38
    else:
        x, y, a = track(f, {43: sight(0), 44: sight(0), 47: (46, -129, 23),
                            49: (46, -129, 23), 51: (42, -126, 38),
                            59: (42, -126, 38), 60: (42, -127.5, 38),
                            61: (42, -126, 38), 66: (42, -126, 38),
                            69: (49, -130, 14), 70: (49, -130, 14), 73: sight(0)})
        # The far palm tracks the belt, clears the silhouette for 2f, then closes
        # the gap in 3 samples. It shares the exact one-frame impact of the grip.
        belt = (29, -91, 28)
        out = (46, -93, 52)
        rest = (41.385, -76.076, 3.213)
        sx, sy, rot = track(f, {43: rest, 47: rest, 52: belt, 53: belt, 56: out, 57: out,
                                60: (51, -115.5, 64), 61: (51, -114, 64),
                                62: (51, -114, 64), 65: (44, -100, 47),
                                67: (44, -100, 47), 73: rest})
        if 47 < f < 73:
            p.far_hand_ik = wrist_for((sx, sy), rot, False)
        p.head_pitch += track(f, {44: 0, 48: 5, 62: 5, 67: 0})
    p.gun_pitch = a
    p.near_hand_ik = wrist_for((x, y), 62 + a, True)
    return orient(p, 62 + a, rot if p.far_hand_ik else None)


FINGERTIP = (22.4, 40.8)  # end of the long finger in the supplied 128 drawing
TOUCH_Y = -(FINGERTIP[1] - rig.LOC_N_HD_WR[1]) * SCALE


def pickup(f):
    # Feet never change lane. Solve the low position from the hand and knee,
    # rather than folding the spine to put the knuckles within reach.
    depth = track(f, {1: 4, 2: 4, 5: 37, 6: 37, 9: 75, 15: 75, 24: 4, 26: 4})
    u = (depth - 4) / 71
    p = stance(depth, "none")
    p.far_foot_ik, p.near_foot_ik = (-.9, 0), (39, 0)
    p.pelvis_pitch, p.spine_pitch, p.chest_pitch = 1 + 11*u, 1 + 2*u, 2*u
    p.head_pitch = -2 + 9*u
    p.far_shoulder, p.far_elbow = lerp(-9, -12, u), lerp(23, 119, u)
    p.far_wrist = lerp(-11, -61, u)
    # Final reach is on a plumb line. Hold 11..13, then retract before standing.
    x, y, hand = track(f, {1: (2, -84, 0), 2: (2, -84, 0), 5: (15, -61, 15),
                            6: (15, -61, 15), 8: (14, -42, 0),
                            11: (14, TOUCH_Y, 0), 13: (14, TOUCH_Y, 0),
                            15: (17, -28, 21), 18: (17, -28 - 71/3, 21),
                            22: (12, -86, 15), 24: (2, -84, 0)})
    p.near_hand_ik = (x, y)
    return orient(p, hand)


def inserts(f, pose):
    """Two small animated graphic accents, in the existing symbol layers.

    Coordinates are in game space, just like the hands. No new library items
    or actions are required. The ejected piece settles on its side.
    """
    if 48 <= f <= 63:
        t = min(f - 48, 12)
        yield "主武器", 52 + 2.6*t, -114 + 4.8*t + .36*t*t, 23 + 67*t/12, min(1, (64-f)/4)
    if 53 <= f <= 59:
        palm = rig.evaluate_pose(pose)["副手"][1]
        x, y = point(palm, rig.LOC_F_HD_GRIP)
        yield "副手", x-1, y-3, track(f, {53: 4, 57: 11, 59: 32}), 1


def finish_timeline(path, poses, offset, reload):
    """Keep planted translations exact and add native floating Flash shapes."""
    doc = minidom.parse(str(path))
    layers = {l.getAttribute("name"): l for l in doc.getElementsByTagName("DOMLayer")}
    if "Labels Layer" in layers:
        for fr in layers["Labels Layer"].getElementsByTagName("DOMFrame"):
            if fr.hasAttribute("name"):
                fr.setAttribute("labelType", "name")
    # The workbench's four-decimal export splits 166.80425 between two
    # adjacent values. Use the same exact flat-sole Y on every contact.
    for layer, sole in (("远脚", rig.LOC_F_FT_SOLE), ("近脚", rig.LOC_N_FT_SOLE)):
        for fr in layers[layer].getElementsByTagName("DOMFrame"):
            p = poses[int(fr.getAttribute("index"))]
            target = p.far_foot_ik if layer == "远脚" else p.near_foot_ik
            if target[1] == 0:
                m = fr.getElementsByTagName("Matrix")[0]
                require(float(m.getAttribute("b")) == 0, "Non-flat contact")
                m.setAttribute("ty", f"{rig.GROUND_CLIP_Y - rig.S * sole[1]:.6f}")
    for i, p in enumerate(poses if reload else ()):
        for layer, x, y, a, alpha in inserts(i + offset + 1, p):
            fr = next(fr for fr in layers[layer].getElementsByTagName("DOMFrame")
                      if int(fr.getAttribute("index")) == i)
            elements = fr.getElementsByTagName("elements")[0]
            instance = elements.getElementsByTagName("DOMSymbolInstance")[0]
            transform = rig._rot_mat(1, 1, -a, x, y)
            for color, left, top, right, bottom in (
                    ("#111820", -3.9, -8, 3.9, 8), ("#65727F", -2.9, -7, 2.9, 6.2),
                    ("#B4C5CA", -2.9, -7, -1.5, 6.2), ("#E29846", -3, 3.1, 3, 5.1)):
                corners = [(left,top), (left,bottom), (right,bottom), (right,top)]
                vertices = []
                for v in corners:
                    cx, cy = rig.game_to_clip(*rig._xf(transform, *v))
                    vertices.append(f"{round(cx*20)} {round(cy*20)}")
                edges = "".join(f"!{v}|{vertices[(j+1)%4]}" for j,v in enumerate(vertices))
                shape = minidom.parseString(
                    f'<DOMShape isFloating="true"><fills><FillStyle index="1">'
                    f'<SolidColor color="{color}" alpha="{alpha:.3f}"/></FillStyle></fills>'
                    f'<edges><Edge fillStyle1="1" edges="{edges}"/></edges></DOMShape>')
                elements.insertBefore(doc.importNode(shape.documentElement, True), instance)
                elements.insertBefore(doc.createTextNode("\n                "), instance)
    path.write_text(doc.documentElement.toxml() + "\n", encoding="utf-8")


@dataclass
class Motion:
    file: str
    name: str
    poses: list[rig.Pose]
    marks: dict[int, str]

    @property
    def path(self):
        return (OUT / "segments" if self.file == SEGMENT else OUT) / (self.file + ".xml")

    @property
    def looping(self):
        return not self.marks

    def export(self):
        # Bake nonlinear IK per frame. Consecutive identical poses are genuine
        # holds, and label/script boundaries always get an explicit key.
        keys = []
        offset = 42 if self.file == SEGMENT else 0
        reload = self.file in ("手枪攻击", SEGMENT)
        for f, pose in enumerate(self.poses, 1):
            label = self.marks.get(f, "")
            script = END if not self.looping and f == len(self.poses) else ""
            drawing = reload and 48 <= f + offset <= 64
            if keys and keys[-1].pose == pose and not (script or label or drawing):
                continue
            keys.append(rig.Keyframe(f, pose, tween=False, label=label, script=script))
        rig.export_xfl_clip(self.name, keys, self.path, total_frames=len(self.poses))
        finish_timeline(self.path, self.poses, offset, reload)


def motions():
    def frames(fn, count, *args):
        return [fn(i, *args) for i in range(1, count + 1)]

    action = frames(attack, 78)
    return [
        Motion("手枪站立", "终结者手枪/站立", frames(idle, 32), {}),
        Motion("手枪行走", "终结者手枪/行走", frames(gait, 32), {}),
        Motion("手枪跑", "终结者手枪/跑", frames(gait, 22, True), {}),
        Motion("手枪跳", "终结者手枪/跳", frames(jump, 30), JUMP_MARKS),
        Motion("手枪攻击", "终结者手枪/攻击", action, ATTACK_MARKS),
        Motion("双枪跳", "终结者动作/双枪跳", frames(jump, 30, True), JUMP_MARKS),
        Motion("拾取", "终结者动作/拾取", frames(pickup, 26), PICK_MARKS),
        Motion(SEGMENT, "终结者手枪/单手换弹", action[42:], {1: "换弹匣", 18: "换弹点"}),
    ]


# Render only the exported timeline. Keep the same camera within each motion,
# including all of the take-off, landing and reload frames.
INK, PANEL, TEXT, DIM = "#10181f", "#283640", "#f3f5f5", "#b1c3cb"
AMBER, BLUE, GROUND = "#ffb552", "#79dcd8", "#52616b"


def face(kind, size):
    family = {"regular": "msyh.ttc", "bold": "msyhbd.ttc",
              "mono": "consola.ttf", "number": "consolab.ttf"}[kind]
    for name in ("C:/Windows/Fonts/" + family, family, "NotoSansCJK-Regular.ttc",
                 "DejaVuSans.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default()


def render_inserts(frame, clip, cache, f, zoom, ox, oy):
    """The workbench draws symbol instances. Also read our straight XFL edges
    from disk and draw them immediately below their corresponding instance."""
    ns = render.NS
    for layer in clip.layers:
        name = layer.get("name")
        if name not in ("副手", "主武器"):
            continue
        shapes = layer.findall(f'./x:frames/x:DOMFrame[@index="{f}"]/x:elements/x:DOMShape', ns)
        if not shapes:
            continue
        polygons = []
        for shape in shapes:
            fill = shape.find(".//x:SolidColor", ns)
            edge = shape.find(".//x:Edge", ns).get("edges")
            coords = re.findall(r"!(-?\d+) (-?\d+)", edge)
            if len(coords) != 4:
                raise ValueError(f"Invalid outline on {name}, frame {f+1}")
            points = " ".join(f"{int(x)/20},{int(y)/20}" for x, y in coords)
            polygons.append(f'<polygon fill="{fill.get("color")}" opacity="{fill.get("alpha")}" points="{points}"/>')
        art = (cache["s128"] if name == "副手" else render.WEAPON_PROPS["终结者双持/主手枪架"])
        # The off hand is the first 128 in bottom-to-top draw order.
        at = frame.rindex('<g transform="matrix(', 0, frame.index(art))
        root = (-rig.MASTER_SCALE, 0, 0, rig.MASTER_SCALE, rig.MASTER_TX, rig.MASTER_TY)
        m = render.mat_mul((zoom, 0, 0, zoom, ox, oy), root)
        svg = f'<g transform="matrix({" ".join(map(str,m))})">{"".join(polygons)}</g>'
        frame = frame[:at] + svg + frame[at:]
    return frame


def stage_svg(clip, cache, f, w, h, zoom, ox, oy):
    frame = render.build_frame_svg(clip, f, cache, width=w, height=h,
                                   origin_x=ox, origin_y=oy, zoom=zoom,
                                   bg=GROUND, show_guides=False)
    if "换弹匣" in clip.labels.values():
        frame = render_inserts(frame, clip, cache, f, zoom, ox, oy)
    # Ground is at the ankle registration depth of the 3/4 boots. A soft
    # contact shadow covers the drawn toe caps in front of that plane.
    level = oy + zoom * (rig.GROUND_CLIP_Y * rig.MASTER_SCALE + rig.MASTER_TY)
    ground = f'''<rect y="{level}" width="{w}" height="{h-level}" fill="#44525b"/>
    <path d="M0 {level} H{w}" stroke="#74838b" stroke-width="1"/>
    <ellipse cx="{ox+10*zoom}" cy="{level+5*zoom}" rx="{46*zoom}" ry="{6*zoom}" fill="#1b272f" opacity=".48"/>'''
    return frame.replace("/>", "/>" + ground, 1)


def phase_notes(motion):
    notes = dict(motion.marks)
    if motion.file in ("手枪行走", "手枪跑"):
        half = len(motion.poses) // 2
        notes = {1: "右脚落地", 2: "", half+1: "左脚落地", half+2: ""}
    elif motion.file in ("手枪攻击", SEGMENT):
        start = 42 if motion.file == SEGMENT else 0
        notes.update({i-start: s for i, s in [(48, "退匣"), (52, "取匣"), (56, "锁停"),
                                               (58, "送入"), (63, "收手"), (68, "回瞄")]})
    elif motion.file == "拾取":
        notes.update({14: "收手", 24: "立定"})
    return notes


def chart(draw, motion, clip, x, y, width, height):
    """Use the spare cells at the end of a partial row to show measured motion."""
    aiming = motion.file == "手枪攻击"
    points = []
    for i in range(clip.total_frames):
        mats = {k: m for k, _, _, m in clip.eval_frame(i)}
        points.append(wrap(angle(mats["主武器"])-180) if aiming else
                      point(mats["胯"], rig.LOC_PELVIS_WAIST)[1] -
                      rig.clip_to_game(*rig._W_WAIST)[1])
    low, high = min(points), max(points)
    ylabel = "枪架仰角" if aiming else "重心下沉"
    units = "°" if aiming else " px"
    draw.text((x+44, y+48), ylabel, fill=TEXT, font=face("bold", 34))
    draw.text((x+width-44, y+74), f"{low:.1f} .. {high:.1f}{units}", anchor="rm",
              fill=BLUE, font=face("mono", 32))
    line = []
    for i, value in enumerate(points):
        t = (value-low)/(high-low)
        line.append((x+48+(width-96)*i/(len(points)-1),
                     y+150+(height-274)*(1-t if aiming else t)))
    for j in (0, .5, 1):
        v = y+150+j*(height-274)
        draw.line((x+44, v, x+width-44, v), fill=PANEL, width=2)
    draw.line(line, fill=BLUE, width=4)
    for key in motion.marks or {1: "", 12: ""}:
        a, b = line[key-1]
        draw.ellipse((a-6, b-6, a+6, b+6), fill=AMBER)
        draw.text((a, y+height-64), f"F{key:02}", anchor="mm", font=face("mono", 28), fill=DIM)


def preview(motion, clip, skin):
    PREVIEWS.mkdir(exist_ok=True)
    stem = motion.file if skin == "city_boss" else motion.file + "_" + skin
    png, gif = PREVIEWS / (stem + "_sheet.png"), PREVIEWS / (stem + ".gif")
    cache = {p.stem: render.load_svg_inner(p) for p in (HERE / "skins" / skin).glob("s*.svg")}
    used = {s for f in range(clip.total_frames) for _, s, _, _ in clip.eval_frame(f)}
    missing = {s for s in used if s not in render.WEAPON_PROPS and
               render.SYMBOL_TO_SVG.get(s) not in cache}
    if missing:
        raise ValueError(f"{skin}: missing art {missing}")
    n = clip.total_frames
    cols = {22: 6, 26: 7, 30: 6, 32: 8, 36: 6, 78: 10}[n]
    jump_clip = motion.marks == JUMP_MARKS
    w, h = (440, 528) if jump_clip else (400, 442)
    rows, bar, header, gap = math.ceil(n/cols), 48, 136, 6
    cw, ch = w + gap, h + bar + gap
    zoom = 2.08
    ox = w * (.325 if motion.file == "双枪跳" else .38)
    oy = h - 48
    sheet = Image.new("RGB", (cw*cols-gap, header+rows*ch-gap), INK)
    d = ImageDraw.Draw(sheet)
    d.rectangle((32, 30, 40, 100), fill=AMBER)
    d.text((64, 62), motion.file, font=face("bold", 50), anchor="lm", fill=TEXT)
    d.text((422, 64), f"R02   /   {skin.upper()}   /   {clip.name}",
           font=face("regular", 32), anchor="lm", fill=DIM)
    d.text((sheet.width-40, 64), f"{n:02d} FRAMES    30 FPS    {n/30:.2f} s",
           font=face("mono", 36), fill=BLUE, anchor="rm")
    num, tag = face("number", 30), face("regular", 26)
    hud, title, badge = face("number", 20), face("bold", 19), face("regular", 17)
    frames = []
    notes = phase_notes(motion)
    active = ""
    with tempfile.TemporaryDirectory() as td:
        svgs = [Path(td) / f"f{i:02d}.svg" for i in range(n)]
        rasters = [p.with_suffix(".png") for p in svgs]
        for i, path in enumerate(svgs):
            path.write_text(stage_svg(clip, cache, i, w, h, zoom, ox, oy), encoding="utf-8")
        render.rasterize_svgs(svgs, rasters)
        for i, path in enumerate(rasters):
            f = i + 1
            label = clip.labels.get(i, "")
            active = notes.get(f, active)
            accent = AMBER if label else BLUE
            row, col = divmod(i, cols)
            x, y = col*cw, header + row*ch
            d.rectangle((x, y, x+w-1, y+bar-1), fill=PANEL)
            d.rectangle((x, y, x+7, y+bar-1), fill=accent)
            d.text((x+22, y+24), f"F{f:02d}", font=num, fill=accent, anchor="lm")
            if active:
                d.text((x+w-22, y+22), active, font=tag,
                       fill=AMBER if label else DIM, anchor="rm")
            with Image.open(path) as source:
                img = source.convert("RGB")
            sheet.paste(img, (x, y+bar))
            panel = Image.new("RGB", (w, h+80), INK)
            panel.paste(img, (0, 43))
            g = ImageDraw.Draw(panel)
            g.text((14, 20), motion.file, font=title, anchor="lm", fill=TEXT)
            g.text((w-14, 21), f"R02 / {skin.upper()}", font=hud, anchor="rm", fill=DIM)
            g.rectangle((0, h+43, int(w*f/n)-1, h+45), fill=accent)
            g.text((14, h+62), active or "LOOP", font=badge, anchor="lm", fill=accent)
            g.text((w-14, h+63), f"{f:02d} / {n:02d}", font=hud, anchor="rm", fill=TEXT)
            frames.append(panel)
    if rows*cols > n:
        chart(d, motion, clip, (n % cols)*cw, header+(rows-1)*ch,
              (cols-n%cols)*cw-gap, ch-gap)
    sheet.save(png)
    # GIF delays are centiseconds. Accumulate rounded timestamps (30,40,30 ms)
    # so an exported second remains one second including repeated holds.
    times = [round(i * 100/30) for i in range(n+1)]
    delays = [10*(b-a) for a, b in zip(times, times[1:])]
    # One palette per clip keeps the colour of the locked panels constant.
    samples = Image.new("RGB", (w, 12*(h+80)))
    for j in range(12):
        samples.paste(frames[round(j*(n-1)/11)], (0, j*(h+80)))
    palette = samples.quantize(256)
    frames = [panel.quantize(palette=palette, dither=Image.Dither.NONE) for panel in frames]
    frames[0].save(gif, save_all=True, append_images=frames[1:], duration=delays,
                   loop=0, optimize=False, disposal=1)
    with Image.open(gif) as check:
        if check.n_frames != n:
            raise ValueError(f"{gif}: {check.n_frames} GIF frames, expected {n}")
        for i in range(n):
            check.seek(i)
            if check.info["duration"] != delays[i]:
                raise ValueError(f"{gif}: unexpected delay at frame {i+1}")
    print(f"{skin:10}  {motion.file}  {n}f", flush=True)
    return dict(skin=skin, sheet_png=png.relative_to(HERE).as_posix(),
                gif=gif.relative_to(HERE).as_posix(), frames=n, duration_ms=sum(delays))


def require(condition, message):
    if not condition:
        raise ValueError(message)


def bounds(values):
    values = list(values)
    return [round(min(values), 4), round(max(values), 4)]


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def audit_motion(motion, clip):
    """Supplement XFLClip.audit(), which checks rotation only on tween spans.

    Re-read every baked exposure, including each loop seam. Compare signed
    rotations, both feet's own sole sockets, and IK targets in game pixels.
    """
    report = clip.audit()
    file, n = motion.file, len(motion.poses)
    require(report["ok"], str(report["warnings"]))
    require(clip.name == motion.name and n == clip.total_frames, file + " name/length")
    require(report["labels"] == motion.marks, file + " labels")
    require(clip.scripts == ({} if motion.looping else {n-1: [END]}), file + " callback")
    names = [l for l, _ in clip.layer_tracks if l not in ("Labels Layer", "Script Layer")]
    expected = rig.evaluate_pose(motion.poses[0])
    require(names == [k for k in rig.DEFAULT_LAYER_ORDER if k in expected], file + " layers")
    require(names.index("远大腿") < names.index("胯") < names.index("近大腿"), file + " hips")
    for layer, frames in clip.layer_tracks:
        end = 0
        for fr in frames:
            require(fr["index"] == end and fr["duration"] > 0, file + " frame gap " + layer)
            end += fr["duration"]
        require(end == n, file + " span " + layer)

    all_mats = []
    errors, planted, roots, heads, shoulders = [], [], [], [], []
    pitches, muzzles, sub_pitches = [], [], []
    joints = {"pelvis": [], "spine": [], "chest": [], "sum": []}
    is_jump = motion.marks == JUMP_MARKS
    moving = file in ("手枪行走", "手枪跑")
    for f, p in enumerate(motion.poses, 1):
        draw = clip.eval_frame(f-1)
        ref = rig.evaluate_pose(p)
        mats = {l: m for l, s, inst, m in draw}
        require(list(mats) == names[::-1] and len(draw) == len(names), f"{file} draws F{f}")
        for l, s, inst, m in draw:
            sym, target, instance = ref[l]
            require((s, inst) == (sym, instance), f"{file} {l} attachment F{f}")
            require(max(abs(a-b) for a,b in zip(m, target)) < .00006,
                    f"{file} {l} matrix F{f}")
        all_mats.append(mats)
        waist = point(mats["胯"], rig.LOC_PELVIS_WAIST)
        roots.append(waist[1] - rig.clip_to_game(*rig._W_WAIST)[1])
        heads.append(point(mats["头"], rig.LOC_HEAD_NECK)[1])
        shoulders.append(point(mats["胸"], rig.LOC_CHEST_NEAR_SH)[1])
        pelvis = -angle(mats["胯"])
        spine = -angle(mats["腹"]) - 3.1 - pelvis
        total = -angle(mats["胸"]) - 6.6
        chest = total - spine - pelvis
        for k, value, lo, hi in (("pelvis", pelvis, -6, 12), ("spine", spine, -5, 6),
                                 ("chest", chest, -5, 6)):
            require(lo-.001 <= value <= hi+.001, f"{file} {k} F{f}")
            joints[k].append(value)
        joints["sum"].append(total)

        contacts = []
        for name, sole, ankle, goal in (
                ("远脚", rig.LOC_F_FT_SOLE, rig.LOC_F_FT_AN, p.far_foot_ik),
                ("近脚", rig.LOC_N_FT_SOLE, rig.LOC_N_FT_AN, p.near_foot_ik)):
            target = (goal[0] + (sole[0]-ankle[0])*SCALE, goal[1] - (sole[1]-ankle[1])*SCALE)
            errors.append(math.dist(point(mats[name], ankle), target))
            _, y = rig._xf(mats[name], *sole)
            require(y <= rig.GROUND_CLIP_Y+.001, f"{file} foot penetration F{f}")
            if abs(y-rig.GROUND_CLIP_Y) < .001:
                contacts.append(name)
                planted.append(y)
        if is_jump and 7 <= f <= 18:
            require(not contacts, f"{file} airborne F{f}")
        else:
            require(len(contacts) >= (1 if moving else 2), f"{file} stance F{f}")
        for name, wrist, goal in (("主手", rig.LOC_N_HD_WR, p.near_hand_ik),
                                  ("副手", rig.LOC_F_HD_WR, p.far_hand_ik)):
            if goal is not None:
                errors.append(math.dist(point(mats[name], wrist), goal))
        if "主武器" in mats:
            m = mats["主武器"]
            pitches.append(wrap(angle(m)-180))
            muzzles.append(point(m, (102, -8)))
            errors.append(math.dist(point(m), point(mats["主手"], rig.LOC_N_HD_GRIP)))
        if "副武器" in mats:
            m = mats["副武器"]
            sub_pitches.append(wrap(angle(m)-180))
            errors.append(math.dist(point(m), point(mats["副手"], rig.LOC_F_HD_GRIP)))
    require(max(errors) < .001, f"{file} IK or grip error {max(errors)}")
    worst, seam = (0, "", 0), 0
    for i in range(0 if motion.looping else 1, n):
        for name, m in all_mats[i].items():
            before = all_mats[i-1][name]
            det = render.decompose_2d(m)[-1]
            require(det * render.decompose_2d(before)[-1] > 0, f"{file} flip {name} F{i+1}")
            change = abs(wrap(angle(m)-angle(before)))
            worst = max(worst, (change, name, i+1))
            if i == 0:
                seam = max(seam, change)
    require(worst[0] <= 120, f"{file} rotation jump {worst}")
    metrics = dict(weapon=motion.poses[0].weapon, loop=motion.looping,
                   layer_order=names, max_ik_and_grip_error_px=round(max(errors), 6),
                   planted_socket_clip_y=bounds(planted), root_dy_px=bounds(roots),
                   head_pivot_y_px=bounds(heads), shoulder_y_px=bounds(shoulders),
                   torso_degrees={k: bounds(v) for k,v in joints.items()},
                   max_frame_rotation_deg=round(worst[0], 3), max_rotation_layer=worst[1],
                   max_rotation_at_frame=worst[2], determinant_flips=0, unknown_symbols=[])
    if motion.looping:
        metrics["seam_max_rotation_deg"] = round(seam, 3)
    if pitches:
        metrics["main_pitch_deg"] = bounds(pitches)
        metrics["preview_muzzle_y_px"] = bounds(y for x,y in muzzles)
    if sub_pitches:
        metrics["sub_pitch_deg"] = bounds(sub_pitches)
    if moving:
        require(min(roots) >= .999 and max(roots) <= 6.001, file + " root range")
        require(max(joints["sum"]) < 13, file + " forward lean")
        require(max(math.dist(muzzles[0], m) for m in muzzles) < .001, file + " aim drift")
        if file == "手枪行走":
            require(max(roots)-min(roots) <= 4 and max(map(abs,pitches)) <= .5, file + " walk")
    elif file == "手枪站立":
        require(abs(max(roots)-min(roots)-.8) < .001 and max(abs(a+8) for a in pitches) < .001,
                file + " servo")
    elif is_jump:
        air = pitches[8:18] + sub_pitches[8:18]
        require(max(abs(a + (10 if sub_pitches else 15)) for a in air) < .001, file + " air aim")
        metrics["landing_f19_f23_px"] = [round(x, 3) for x in roots[18:23]]
        require(abs(max(roots[18:23]) - min(roots[18:23]) - 1.5) < .001, file + " impact")
        verify_lift(roots[22:], file)
    elif file == "拾取":
        tip = [point(m["主手"], FINGERTIP) for m in all_mats]
        require(max(abs(y) for x,y in tip[10:13]) < .001, file + " ground reach")
        require(max(abs(x-tip[10][0]) for x,y in tip[7:13]) < .001, file + " straight reach")
        require(all_mats[10] == all_mats[11] == all_mats[12], file + " pickup lock")
        for foot in ("远脚", "近脚"):
            require(all(m[foot] == all_mats[0][foot] for m in all_mats), file + " foot slide")
        verify_lift(roots[14:24], file)
        metrics["tip_at_f11_game_px"] = [round(v, 4) for v in tip[10]]
        metrics["both_feet_locked_frames"] = n
    elif file == "手枪攻击":
        shots = []
        for i, base in [(0, 0), (14, 22), (28, -22)]:
            require(abs(pitches[i]-base-10) < .001 and abs(pitches[i+1]-base) < .001,
                    f"{file} kick F{i+1}")
            d = math.dist(*[point(m["主武器"]) for m in all_mats[i:i+2]])
            require(abs(d-5.5) < .001, f"{file} recoil F{i+1}")
            shots.append(dict(frame=i+1, pitch_deg=[base+10,base], shift_px=round(d,3)))
        metrics["shots"] = shots
        for hand in ("主手", "副手"):
            require(all_mats[55][hand] == all_mats[56][hand], file + " draw hold")
            lock = [m[hand] for m in all_mats[59:62]]
            require(lock[1] == lock[2] and abs(math.dist(point(lock[0]),point(lock[1]))-1.5) < .001,
                    file + " hand lock")
        metrics["wrist_impact_px"] = 1.5
    report.update(path=motion.path.relative_to(HERE).as_posix(), sha256=sha256(motion.path),
                  role="segment" if file == SEGMENT else "clip", measurements=metrics)
    return report


def verify_lift(values, file):
    steps = [a-b for a,b in zip(values, values[1:])]
    require(min(steps) > 0 and max(steps)-min(steps) < .001, file + " linear lift")


def verify_segment(attack_clip, segment):
    def shapes(clip):
        return [(layer.get("name"), int(fr.get("index")), shape.find(".//x:Edge", render.NS).get("edges"),
                 shape.find(".//x:SolidColor", render.NS).attrib)
                for layer in clip.layers for fr in layer.findall(".//x:DOMFrame", render.NS)
                for shape in fr.findall(".//x:DOMShape", render.NS)]
    for i in range(36):
        require(attack_clip.eval_frame(i+42) == segment.eval_frame(i), f"Reload frame {i+1}")
    full = [(l, f-42, edge, color) for l,f,edge,color in shapes(attack_clip)]
    require(full and full == shapes(segment), "Reload drawings")


def verify_preview(item):
    """Compare decoded GIF frames to the sheet in the same indexed palette."""
    with Image.open(HERE / item["gif"]) as gif, Image.open(HERE / item["sheet_png"]) as sheet:
        n = item["frames"]
        w, h = gif.width, gif.height - 80
        cols = (sheet.width+6) // (w+6)
        require(gif.n_frames == n and sheet.width == cols*(w+6)-6 and
                sheet.height == 136+math.ceil(n/cols)*(h+54)-6, item["sheet_png"])
        palette, elapsed = gif.copy(), 0
        for i in range(n):
            gif.seek(i)
            elapsed += gif.info["duration"]
            row, col = divmod(i, cols)
            x, y = col*(w+6), 184+row*(h+54)
            panel = sheet.crop((x, y, x+w, y+h))
            indexed = panel.quantize(palette=palette, dither=Image.Dither.NONE).convert("RGB")
            actual = gif.convert("RGB").crop((0, 43, w, h+43))
            require(not ImageChops.difference(actual, indexed).getbbox() and
                    abs(elapsed-1000*(i+1)/30) < 5, f'{item["gif"]} mismatch F{i+1}')
        require(elapsed == item["duration_ms"], item["gif"])


def build(check_only=False):
    package = motions()
    report_path = HERE / "audit_report.json"
    records, clips = [], {}
    for m in package:
        if not check_only:
            m.export()
        clip = clips[m.file] = render.XFLClip(m.path, REF)
        records.append(audit_motion(m, clip))
    verify_segment(clips["手枪攻击"], clips[SEGMENT])
    require(len({cl.root.get("itemID") for cl in clips.values()}) == len(package), "Item ID collision")
    files = []
    if check_only:
        previous = json.loads(report_path.read_text(encoding="utf-8"))
        for name, digest in previous["workbench_sha256"].items():
            require(sha256(HERE / "workbench" / name) == digest, "Changed workbench " + name)
        require(previous["clips"] == json.loads(json.dumps(records)), "Audit report out of date")
        files = previous["previews"]
        for item in files:
            for key in ("sheet_png", "gif"):
                require(sha256(HERE / item[key]) == item[key+"_sha256"], "Changed " + item[key])
    else:
        for m in package:
            skins = ["city_boss", "t600_iron"] if m.file in IRON else ["city_boss"]
            for skin in skins:
                item = preview(m, clips[m.file], skin)
                item["clip"] = m.name
                for key in ("sheet_png", "gif"):
                    item[key+"_sha256"] = sha256(HERE / item[key])
                files.append(item)
    expected = {(m.name, s) for m in package for s in
                (["city_boss", "t600_iron"] if m.file in IRON else ["city_boss"])}
    require({(item["clip"], item["skin"]) for item in files} == expected, "Preview coverage")
    for item in files:
        verify_preview(item)
    if not check_only:
        report = dict(ok=True, warnings=[], fps=30, clips=records, previews=files,
                      primary_clips=7, segments=1, reload_matches_attack_frames=[43, 78],
                      primary_frames=sum(len(m.poses) for m in package if m.file != SEGMENT),
                      preview_frames=sum(item["frames"] for item in files),
                      workbench_sha256={p.name: sha256(p) for p in
                                        [Path(rig.__file__), Path(render.__file__)]},
                      scope="XFLClip.audit + per-frame matrix checks + rendered GIF playback timing. No CS6 publish or runtime test.",
                      foot_note="lowest_foot_y_range uses the renderer's common (18,17.5) probe. "
                                "planted_socket_clip_y uses (18,17.5) on the right and (18,22.4) on the left.",
                      art_note="Mount silhouettes use xfl_render.WEAPON_PROPS. The preview also draws the embedded XFL magazine shapes.")
        report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"PASS  {len(records)} XFL | {len(files)} sheets + GIFs | 0 warnings | reload F43-F78 matched")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="verify the existing package without writing")
    build(parser.parse_args().check)
