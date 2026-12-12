#!/usr/bin/env python3
"""Build the four R02 Boss symbols and inspect the exported XFL at 30 fps.

Run from this directory with Python 3.10+, Pillow and the workbench renderer.
Frame numbers in this file and in the report start at 1. Distances in the
choreography use game coordinates. XFL matrices use the rig's clip space.
"""
from __future__ import annotations

import hashlib
import json
import math
import re
import tempfile
from xml.dom import minidom
from dataclasses import asdict, dataclass
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from workbench import xfl_render as render
from workbench import xfl_rig as rig
from workbench.xfl_rig import HitboxEvent, MoveEvent, Pose

HERE = Path(__file__).resolve().parent
OUT = HERE / "output"
PREVIEWS = HERE / "previews"
SKINS = ("city_heavy", "t600_iron")
DONE = "_parent.动画完毕();"
RATE = 30


@dataclass
class Skill:
    name: str
    frames: int
    labels: dict
    poses: dict
    holds: list
    moves: tuple = ()
    hits: tuple = ()

    @property
    def path(self):
        return OUT / (self.name + ".xml")

    def export(self):
        keys = []
        for f, p in self.poses.items():
            # A true duration on a lock. No tween across an IK solution or an impact.
            if f not in self.labels and f != self.frames and p == self.poses.get(f-1):
                continue
            keys.append(rig.Keyframe(f, p, tween=False, label=self.labels.get(f, ""),
                                     script=DONE if f == self.frames else ""))
        rig.export_xfl_clip("终结者战技/" + self.name, keys, self.path, self.frames,
                            hitboxes=list(self.hits), moves=list(self.moves),
                            init_script=rig.ATTACK_MOVE_INIT_AS2 if self.moves else "")
        finish_matrices(self)


def sample(frame, *keys):
    """Piecewise-linear tracks. Repeated values set the actual dwell times."""
    if frame <= keys[0][0]:
        return keys[0][1:]
    for a, b in zip(keys, keys[1:]):
        if frame == b[0]:
            return b[1:]
        if frame < b[0]:
            t = (frame - a[0]) / (b[0] - a[0])
            return tuple(x + (y-x)*t for x, y in zip(a[1:], b[1:]))
    return keys[-1][1:]


def chassis(body, right, left):
    # Right leg = foreground 122 = far_* in the leg solver. The foreground
    # right ARM is near_*. Keep the original Flash draw order in every clip.
    x, y, pelvis, spine, chest, head = body
    return Pose(root_dx=x, root_dy=y, pelvis_pitch=pelvis, spine_pitch=spine,
                chest_pitch=chest, head_pitch=head, far_foot_ik=right,
                near_foot_ik=left, weapon="none")


def arms(p, right, left):
    p.near_shoulder, p.near_elbow, p.near_wrist = right
    p.far_shoulder, p.far_elbow, p.far_wrist = left


def finish_matrices(skill):
    """Keep CDATA, layer order and joint pins intact when writing contact keys."""
    with minidom.parse(str(skill.path)) as doc:
        for layer in doc.getElementsByTagName("DOMLayer"):
            name = layer.getAttribute("name")
            if name not in rig.DEFAULT_LAYER_ORDER:
                continue
            last, previous = None, None
            for key in layer.getElementsByTagName("DOMFrame"):
                f = int(key.getAttribute("index"))+1
                m = key.getElementsByTagName("Matrix")[0]
                attrs = ("a", "b", "c", "d", "tx", "ty")
                raw = tuple(float(m.getAttribute(k)) for k in attrs)
                if name in ("远脚", "近脚"):
                    # The right boot's rest ty is exactly 166.80425. Exporting
                    # it at four decimals would alternate between .8042/.8043.
                    # Only snap rounding residue on a verified, attainable IK.
                    p = skill.poses[f]
                    target, pin = ((p.far_foot_ik, rig.LOC_F_FT_SOLE) if name == "远脚"
                                   else (p.near_foot_ik, rig.LOC_N_FT_SOLE))
                    require(math.dist(point(raw, pin), target) < .0001, (skill.name, name, f))
                    x, y = rig.game_to_clip(*target)
                    m.setAttribute("tx", f"{x - rig.S*pin[0]:.9f}")
                    m.setAttribute("ty", f"{y - rig.S*pin[1]:.9f}")
                elif skill.name == "过载咆哮" and name in ("主手", "副手"):
                    # No finger track on Symbol 128. Foreshorten only the palm
                    # around its wrist as the grip closes, keeping positive scale.
                    wx, wy = rig.LOC_N_HD_WR if name == "主手" else rig.LOC_F_HD_WR
                    pressure, = sample(f, (1, 0), (7, .32), (14, 1), (29, 1),
                                       (30, .78), (32, .78), (34, .46), (36, .46), (38, 0))
                    a, b, c, d, x, y = raw
                    sx, sy = 1+.09*pressure, 1-.30*pressure
                    x += a*wx*(1-sx) + c*wy*(1-sy)
                    y += b*wx*(1-sx) + d*wy*(1-sy)
                    for k, v in zip(attrs, (a*sx,b*sx,c*sy,d*sy,x,y)):
                        m.setAttribute(k, f"{v:.7f}")
                # Keep a single editable exposure for a constant bone.
                current = key.getElementsByTagName("DOMSymbolInstance")[0].toxml()
                if current == previous:
                    duration = int(last.getAttribute("duration") or 1) + int(key.getAttribute("duration") or 1)
                    last.setAttribute("duration", str(duration))
                    space = key.previousSibling
                    if space and space.nodeType == space.TEXT_NODE and not space.data.strip():
                        key.parentNode.removeChild(space)
                    key.parentNode.removeChild(key)
                else:
                    previous, last = current, key
        skill.path.write_text(doc.documentElement.toxml()+"\n", encoding="utf-8")


def point(matrix, socket):
    return rig.clip_to_game(*rig._xf(matrix, *socket))


def grips(p, right, left):
    """Solve to the center of Symbol 128, including the hand beyond the wrist.

    Combine forearm and bent wrist into one virtual link. The visible grip,
    rather than the wrist flange, follows the line. The three original parts
    keep their exact lengths, sockets and positive uniform scales.
    """
    chest = rig.evaluate_pose(p)["胸"][1]
    palm, base = rig._bone_vec(rig.LOC_N_HD_WR, rig.LOC_N_HD_GRIP)

    def arm(shoulder, upper, fore, rest, target):
        x, y, curl = target
        sx, sy = point(chest, shoulder)
        x, y = x-sx, y-sy
        h = math.radians(curl)
        u, v = palm*math.sin(h), fore + palm*math.cos(h)
        second = math.hypot(u, v)
        distance = math.hypot(x, y) / rig.MASTER_SCALE
        if not abs(upper-second) < distance < upper+second:
            raise ValueError(f"Grip {target} out of reach from {sx,sy} by "
                             f"{(distance-upper-second)*rig.MASTER_SCALE:.3f}px")
        bend = math.acos((distance**2 - upper**2 - second**2) / (2*upper*second))
        back = math.atan2(second*math.sin(bend), upper + second*math.cos(bend))
        return (math.degrees(math.atan2(x, y)-back),
                math.degrees(bend - math.atan2(u, v)), curl - (base-rest))

    arms(p, arm(rig.LOC_CHEST_NEAR_SH, rig.LEN_N_UA, rig.LEN_N_FA, rig.ANG0_N_FA, right),
         arm(rig.LOC_CHEST_FAR_SH, rig.LEN_F_UA, rig.LEN_F_FA, rig.ANG0_F_FA, left))


def throw():
    poses = {}
    for f in range(1, 35):
        body = sample(f,  # frame, x, sink, pelvis, spine, breastplate, neck
            (1, 0, 3, 1, 1, 0, 1), (3, 0, 3, 1, 2, 1, 2),
            (6, 0, 3, 1, 2, 1, 2), (8, 0, 3, 1, 1, 0, -2),
            (10, 0, 3, 1, 1, 0, -2), (15, -2, 3, -1, -1, -2, 4),
            (17, -2, 3, -1, -1, -2, 4), (18, -1, 3, 0, 0, 0, 0),
            (19, 2, 4, 2, 1, 1, -4), (20, 5, 5, 3, 2, 3, -8),
            (24, 5, 5, 3, 2, 3, -8), (34, 0, 3, 1, 1, 0, -2))
        p = chassis(body, (-13, 0), (32, 0))
        # Pinch, pull, two-frame check, then retract the ram on one rail.
        hand = sample(f,  # center x, y, wrist curl relative to forearm
            (1, 28, -102, 5), (3, 38, -119, 13), (4, 38, -119, 13),
            (6, 33, -116, 17), (8, 33, -110, 18), (9, 33, -110, 18),
            (10, 33, -110, 18), (15, -68.9, -131, 0), (17, -68.9, -131, 0),
            (18, -30, -116, 18), (19, 13, -116, 0),
            (20, 64.6, -132.5, 0), (21, 64.6, -131.1, 0), (22, 64.6, -132.5, 0),
            (23, 64.6, -131.5, 0), (24, 64.6, -132.5, 0), (34, 18, -97, 1))
        if 11 <= f <= 14:
            hand = (*hand[:2], {11:34, 12:50, 13:50, 14:29}[f])
        support = sample(f,
            (1, 51, -97, 5), (3, 46, -118, 16), (4, 46, -118, 16),
            (6, 62, -116, 14), (7, 62, -116, 14), (8, 51, -106, 8),
            (9, 51, -106, 8), (15, 63, -105, 3), (17, 63, -105, 3),
            (20, 45, -83, 0), (24, 45, -83, 0), (34, 49, -94, 4))
        grips(p, hand, support)
        poses[f] = p
    return Skill("投掷手雷", 34, {1:"拉环", 10:"蓄力锁膛", 20:"出手点", 28:"回架"},
                 poses, [(3, 4), (8, 9), (15, 17)])


def overload():
    poses = {}
    for f in range(1, 41):
        body = sample(f,
            (1, 0, 2.5, 0, 0, 0, 0), (7, 0, 5, 1, 1, 2, 3),
            (11, 0, 6, 2, 2, 3, 4), (14, 0, 6, 2, 2, 3, 4),
            (15, 0, 3, 1, 0, -2, -8), (16, 0, 1.25, 0, 0, -5, -16),
            (27, 0, 1.25, 0, 0, -5, -16),
            (28, 0, 1.6, 0, 0, -3, -10), (29, 0, 1.6, 0, 0, -3, -10),
            (30, 0, 2, 1, 0, -1, -4), (32, 0, 2, 1, 0, -1, -4),
            (34, 0, 2.5, 1, 1, 0, -2), (36, 0, 2.5, 1, 1, 0, -2),
            (38, 0, 2.5, 0, 0, 0, 0))
        p = chassis(body, (-17, 0), (35, 0))
        if 8 <= f <= 14 or 17 <= f <= 26:
            p.root_dx = (-.5 if f % 2 else .5)  # 1 px peak to peak, both feet pinned
        joints = sample(f,  # main shoulder / elbow / wrist, then secondary
            (1, -17, 23, -27, 8, 26, -27),
            (7, -24, 27, -14, 4, 32, -14), (14, -31, 34, 2, -2, 40, 2),
            (15, -31, 20, -12, 15, 21, -13),
            (16, -32, 4, -25, 32, 4, -27), (27, -32, 4, -25, 32, 4, -27),
            (28, -26, 7, -25, 27, 6, -28), (29, -26, 7, -25, 27, 6, -28),
            (30, -21, 10, -22, 21, 9, -24), (32, -21, 10, -22, 21, 9, -24),
            (34, -16, 18, -23, 13, 14, -25), (36, -16, 18, -23, 13, 14, -25),
            (38, -17, 23, -27, 8, 26, -27))
        arms(p, joints[:3], joints[3:])
        poses[f] = p
    return Skill("过载咆哮", 40, {1:"核心蓄能", 16:"超频爆发", 30:"威压锁定"},
                 poses, [(28, 29), (30, 32), (34, 36), (38, 40)])


def stamp():
    poses = {}
    for f in range(1, 45):
        # Keep the sightline level as the shoulders lock into the shove.
        # Both collisions transfer load below the neck without a head bob.
        x, y, hip, spine, chest = sample(f,
            (1, 0, 3.5, 2, 2, 1), (3, 0, 3.5, 2, 2, 1),
            (6, 0, 4.4, 3, 3, 3), (9, 0, 4.4, 3, 3, 3),
            (11, 3, 4.6, 4, 3, 4), (12, 5, 5.7, 4, 4, 4),
            (15, 5, 5.7, 4, 4, 4), (17, 4, 4.8, 3, 4, 4),
            (19, 4, 4.8, 3, 4, 4), (21, 8, 6, 2, 5.5, 5.5),
            (23, 8, 6, 2, 5.5, 5.5), (25, 8, 6, 2, 4, 4),
            (28, 5.5, 5, 3, 2, 2), (29, 5.5, 5, 3, 2, 2),
            (30, 7, 5.6, 2, 4, 4), (31, 8, 6, 2, 4.5, 5),
            (36, 8, 6, 2, 4.5, 5), (44, 0, 3.5, 2, 2, 1))
        # At each fast MoveEvent the supporting foot offsets 34 px of travel.
        # Switch the loaded side between hits. All toe lifts keep a flat sole.
        right = sample(f,
            (1, -19, 0), (4, -19, 0), (5, -10, -6), (6, 6, -6), (7, 12, 0),
            (11, 12, 0), (12, -22, 0), (15, -22, 0),
            (16, -15, -6), (18, 3, -13), (20, 29, -9), (21, 34, 0),
            (25, 34, 0), (26, 34, -16), (27, 34, -37),
            (28, 34, -55), (29, 34, -55), (30, 34, -12), (31, 34, 0),
            (37, 34, 0), (38, 22, -8), (39, 6, -10), (40, -9, -7), (41, -19, 0))
        left = sample(f,
            (1, 30, 0), (9, 30, 0), (10, 44, -9), (11, 56, -6),
            (12, 31, 0), (20, 31, 0), (21, -3, 0), (41, -3, 0),
            (42, 6, -6), (43, 21, -5), (44, 30, 0))
        pulse = {13:-.65, 14:.65, 22:-.65, 23:.65,
                 32:-.7, 33:.7, 34:-.6, 35:.6, 36:-.5}.get(f, 0)
        p = chassis((x+pulse, y, hip, spine, chest, -hip-spine-chest), right, left)
        joints = sample(f,
            (1, -7, 62, -29, -10, 69, -26), (3, -7, 62, -29, -10, 69, -26),
            (6, -4, 117, -20, 8, 80, -22), (9, -4, 117, -20, 8, 80, -22),
            (12, 42, 81, -27, 53, 46, -28), (15, 42, 81, -27, 53, 46, -28),
            (17, 18, 94, -25, 17, 75, -23), (19, 18, 94, -25, 17, 75, -23),
            (21, 60, 57, -29, 41, 61, -27), (23, 60, 57, -29, 41, 61, -27),
            (25, 22, 102, -20, 23, 75, -27),
            (28, -17, 135, -22, 42, 58, -27), (29, -17, 135, -22, 42, 58, -27),
            (31, -16, 107, -28, 23, 39, -30), (36, -16, 107, -28, 23, 39, -30),
            (44, -7, 62, -29, -10, 69, -26))
        arms(p, joints[:3], joints[3:])
        poses[f] = p
    return Skill("重装冲锋践踏", 44, {1:"装甲锁定", 12:"野蛮平推", 30:"重踏震地"},
                 poses, [(1, 3), (7, 9), (28, 29)],
                 (MoveEvent(12, 14, 34), MoveEvent(21, 14, 34)),
                 (HitboxEvent(12, 2, 65, -102, .75, .78, knockdown=4),
                  HitboxEvent(21, 2, 70, -105, .80, .82, knockdown=5),
                  HitboxEvent(30, 3, 62, -36, 1.2, .6, knockdown=9)))


def slam():
    poses = {}
    for f in range(1, 43):
        body = sample(f,
            (1, 0, 3, 1, 1, 0, -2), (3, 0, 3, 1, 1, 0, -2),
            (6, 4, 4, 3, 2, 2, -7), (9, 10, 5, 4, 3, 4, -8),
            (11, 10, 5, 4, 3, 4, -8), (14, 10, 4, 2, 0, -2, -2),
            (17, 10, 4, 2, 0, -2, -10), (21, 10, 4, 2, 0, -2, -10),
            (23, 10, 4, 2, 1, 1, -4), (24, 10, 5, 2, 2, 3, 0),
            (25, 10, 9, 3, 3, 4, 6), (26, 10, 18, 5, 3, 5, 7),
            (32, 10, 18, 5, 3, 5, 7), (42, 10, 3.5, 1, 1, 0, -2))
        # The initial step spends the slow 5 px displacement at f7.
        right = (-7 if f < 7 else -12, 0)
        left = sample(f, (1, 30, 0), (4, 30, 0), (5, 34, -6),
                      (6, 41, -9), (7, 43, -5), (8, 44, 0))
        p = chassis(body, right, left)
        # Close the clamps. Bring the load over the shoulder line, then lift.
        # Re-index on 22/23 before the three equally spaced downstroke samples.
        main = sample(f,
            (1, 18, -92, 1), (3, 18, -92, 1), (6, 37, -102, 1),
            (9, 69, -117, 4), (11, 69, -117, 4),
            (12, 53, -117, 7), (13, 37, -120, 11),
            (14, 24, -132, 12), (15, 13, -151, 12), (16, 13, -184, 6),
            (17, 13, -190, 3), (21, 13, -190, 3),
            (22, 14, -189, 2), (23, 16, -186, 0),
            (26, 49, -73, 0), (32, 49, -73, 0), (42, 27, -86, 1))
        other = sample(f,
            (1, 49, -92, 4), (3, 49, -92, 4), (6, 66, -101, 4),
            (9, 98, -115, 6), (11, 98, -115, 6),
            (12, 82, -116, 8), (13, 68, -120, 11),
            (14, 56, -132, 12), (15, 45, -151, 12), (16, 45, -184, 6),
            (17, 45, -190, 3), (21, 45, -190, 3),
            (22, 46, -189, 2), (23, 49, -186, 0),
            (26, 82, -68, 0), (32, 82, -68, 0), (42, 59, -86, 4))
        q = {27:-.75, 28:.75, 29:-.65, 30:.65, 31:-.5, 32:.5}.get(f, 0)
        p.root_dx += q
        grips(p, (main[0]+q, *main[1:]), (other[0]+q, *other[1:]))
        poses[f] = p
    return Skill("处决重摔", 42, {1:"直线擒拿", 14:"液压托举", 26:"毁灭砸地"},
                 poses, [(1, 3), (9, 11), (17, 21)], (MoveEvent(7, 5, 25),),
                 (HitboxEvent(9, 2, 72, -104, .57, .60, knockdown=0),
                  HitboxEvent(26, 3, 74, -54, 1.05, .80, knockdown=10)))


# Keep the camera fixed for the whole clip. The GIF is a clean performance
# view. Only the full-frame inspection sheet carries collision brackets.
W, H = 248, 242
CAMERA = {  # viewport origin x/y, zoom, sheet columns
    "投掷手雷": (124, 215, 1.17, 6),
    "过载咆哮": (111, 215, 1.17, 8),
    "重装冲锋践踏": (88, 215, 1.17, 8),
    "处决重摔": (90, 216, 1.03, 7),
}
INK, PANEL, WHITE, SUB = "#0e151d", "#18232f", "#edf4fa", "#a9bccc"
AMBER, CYAN, HIT = "#ffb04e", "#80e5dd", "#ff875d"


def font(file, size):
    path = Path("C:/Windows/Fonts") / file
    return ImageFont.truetype(str(path), size) if path.exists() else ImageFont.load_default(size)


def phase(c, i):
    return c.labels[max(f for f in c.labels if f <= i)]


def stage(c, i, cache, guide=False):
    """Rasterize unmodified skin shapes from the emitted matrices at 3x."""
    ox, oy, zoom, _ = CAMERA[c.xml_path.stem]
    svg = render.build_frame_svg(c, i, cache, width=W*3, height=H*3, bg=INK,
                                 show_guides=False, show_weapons=False,
                                 origin_x=ox*3, origin_y=oy*3, zoom=zoom*3)
    # Perspective boot artwork extends below the rig's ground datum.
    # Ground shadows are a preview aid only and follow each sole separately.
    floor = f"""
    <defs>
      <linearGradient id="wall" x1="0" x2="0" y1="0" y2="1">
        <stop offset="0" stop-color="#34414f"/>
        <stop offset="1" stop-color="#637281"/>
      </linearGradient>
      <linearGradient id="slab" x1="0" x2="0" y1="0" y2="1">
        <stop offset="0" stop-color="#424f5c"/>
        <stop offset="1" stop-color="#283442"/>
      </linearGradient>
    </defs>
    <g transform="scale(3)">
      <rect width="{W}" height="{oy-9}" fill="url(#wall)"/>
      <rect y="{oy-9}" width="{W}" height="{H-oy+9}" fill="url(#slab)"/>
      <path d="M0 {oy-9}H{W}" stroke="#80919e" stroke-width=".55"/>
      <path d="M0 {oy+8}H{W}" stroke="#73808a" stroke-width=".42"/>
    """
    for n, sym, _, m in c.eval_frame(i):
        if sym != "Symbol 123":
            continue
        front = n == "远脚"
        gx, gy = point(m, rig.LOC_F_FT_SOLE if front else rig.LOC_N_FT_SOLE)
        fade = 1 / (1 + max(0, -gy)*.09)
        floor += (f'<ellipse cx="{ox+(gx-1)*zoom}" cy="{oy+(9 if front else 7)*zoom}" '
                  f'rx="{14*zoom}" ry="{3.4*zoom}" fill="#0e151d" opacity="{.65*fade}"/>')
    if guide:
        floor += brackets(c, i)
    return svg.replace("/>", "/>" + floor + "</g>", 1)


def brackets(c, i):
    """Show the renderer's 100-unit guide behind the armor, clear of the eyes."""
    ox, oy, zoom, _ = CAMERA[c.xml_path.stem]
    path = ""
    for _, sym, _, m in c.eval_frame(i):
        if sym != "Symbol 195":
            continue
        for a in (-1, 1):
            for b in (-1, 1):
                gx, gy = point(m, (50*a, 50*b))
                vx = ox+zoom*gx
                vy = oy+zoom*(gy+rig.GROUND_CLIP_Y*rig.MASTER_SCALE+rig.MASTER_TY)
                path += f"M{vx+10*a} {vy}h{-10*a}v{-10*b} "
    return f'<path d="{path}" fill="none" stroke="{HIT}" stroke-width="2"/>'


def travel_plot(d, c, l, t, r, b):
    """Use the unused cells on the last row for a trace from the XML."""
    foot = c.xml_path.stem == "重装冲锋践踏"
    n, anchor = ("远脚", rig.LOC_F_FT_SOLE) if foot else ("主手", rig.LOC_N_HD_GRIP)
    data = []
    for f in range(c.total_frames):
        mat = next(m for name, _, _, m in c.eval_frame(f) if name == n)
        x, y = point(mat, anchor)
        data.append(-y if foot else x)
    lo, hi = (0, 60) if foot else (-75, 75)
    d.rectangle((l, t, r, b), fill=PANEL)
    label, mono = font("msyhbd.ttc", 16), font("consolab.ttf", 15)
    title = "右脚离地高度" if foot else "主手横向位置"
    d.text((l+22, t+22), title, font=label, fill=WHITE, anchor="lm")
    d.text((r-22, t+22), f"{max(data):.1f} px" if foot else f"{min(data):+.1f} / {max(data):+.1f} px",
           font=mono, fill=CYAN, anchor="rm")
    def pos(f, v):
        return (l+42 + (r-l-68)*(f-1)/(len(data)-1), b-38 - (b-t-95)*(v-lo)/(hi-lo))
    for v in (lo, (lo+hi)/2, hi):
        a, y = pos(1, v)
        d.text((a-7, y), str(int(v)), anchor="rm", font=mono, fill=SUB)
        d.line((a, y, r-26, y), fill="#3c5165")
    trace = [pos(f, z) for f, z in enumerate(data, 1)]
    d.line(trace, fill=CYAN, width=3, joint="curve")
    for f in ((1, 12, 21, 28, 31, 36, 44) if foot else (1, 10, 15, 20, 24, 34)):
        x, y = trace[f-1]
        d.ellipse((x-3, y-3, x+3, y+3), fill=AMBER)
        d.text((x, b-17), f"F{f:02}", font=mono, fill=SUB, anchor="mm")


def sheet(c, skin, frames, marked, path):
    cols = CAMERA[c.xml_path.stem][-1]
    rows = math.ceil(c.total_frames / cols)
    top, bar, gap = 73, 28, 3
    w = (W+gap)*cols+gap
    board = Image.new("RGB", (w, top+rows*(H+bar+gap)+gap), INK)
    d = ImageDraw.Draw(board)
    bold = font("msyhbd.ttc", 24)
    label = font("msyhbd.ttc", 14)
    mono = font("consolab.ttf", 16)
    small = font("consola.ttf", 14)
    d.rectangle((15, 19, 21, 53), fill=AMBER)
    d.text((36, 34), c.xml_path.stem, font=bold, anchor="lm", fill=WHITE)
    d.text((246, 36), "R02  /  "+skin.upper(), font=mono, anchor="lm", fill=CYAN)
    d.text((w-22, 36), f"{c.total_frames:02} FRAMES   /   30 FPS   /   {c.total_frames/30:.2f} s",
           anchor="rm", font=mono, fill=SUB)
    for i, frame in enumerate(frames):
        row, col = divmod(i, cols)
        x = gap + col*(W+gap)
        y = top + gap + row*(H+bar+gap)
        names = {n for n, _, _, _ in c.eval_frame(i)}
        mark = i in c.labels
        d.rectangle((x, y, x+W-1, y+bar-1), fill=("#2c383e" if mark else PANEL))
        if mark:
            d.rectangle((x, y, x+3, y+bar-1), fill=AMBER)
        d.text((x+11, y+bar//2), f"F{i+1:02}", anchor="lm", font=mono, fill=AMBER if mark else WHITE)
        d.text((x+57, y+bar//2-1), phase(c, i), anchor="lm", font=label, fill=AMBER if mark else SUB)
        if "攻击位移" in names:
            d.text((x+W-57, y+bar//2), "MOVE", anchor="rm", font=small, fill=CYAN)
        if "打击判定" in names:
            d.text((x+W-12, y+bar//2), "HIT", anchor="rm", font=mono, fill=HIT)
        y += bar
        board.paste(marked.get(i, frame).resize((W, H), Image.Resampling.LANCZOS), (x, y))
    if c.total_frames % cols:
        travel_plot(d, c, x+W+gap, y-bar, w-gap-1, board.height-gap-1)
    board.save(path)


def gif_palette(slides, cache):
    # A few hot pixels on the optics are easily lost to the much larger
    # backdrop. Reserve the exact SVG colors, then sample antialias shades.
    colors = {INK, PANEL, WHITE, SUB, AMBER, CYAN}
    for sym in render.SYMBOL_TO_SVG.values():
        if sym in cache:
            colors.update(re.findall(r"#[0-9a-f]{6}", cache[sym].lower()))
    if "#e61919" in colors:
        colors.update(("#701015", "#9c1416", "#be1718"))
    fixed = b"".join(bytes.fromhex(s[1:]) for s in sorted(colors))
    w, h = slides[0].size
    swatch = Image.new("RGB", (w*3, h*3))
    for k in range(9):
        swatch.paste(slides[round(k*(len(slides)-1)/8)], (k%3*w, k//3*h))
    # Limit the weight of large flat regions when allocating palette slots.
    pixels = b"".join(bytes(rgb)*min(count, 400)
                      for count, rgb in swatch.getcolors(w*h*9))
    sample_image = Image.frombytes("RGB", (len(pixels)//3, 1), pixels)
    adaptive = sample_image.quantize(256-len(colors)).getpalette()
    palette = Image.new("P", (1, 1))
    palette.putpalette((fixed + bytes(adaptive))[:768])
    return palette


def animation(c, skin, frames, path, cache):
    mono, cn = font("consolab.ttf", 17), font("msyhbd.ttc", 16)
    slides = []
    for i, frame in enumerate(frames):
        w, h = W*2, H*2
        im = Image.new("RGB", (w, h+76), INK)
        im.paste(frame.resize((w, h), Image.Resampling.LANCZOS), (0, 37))
        d = ImageDraw.Draw(im)
        d.text((14, 18), "R02", anchor="lm", fill=AMBER, font=mono)
        d.text((64, 17), c.xml_path.stem, anchor="lm", fill=WHITE, font=cn)
        d.text((w-14, 18), skin.upper(), anchor="rm", fill=SUB, font=mono)
        d.text((14, h+56), f"F{i+1:02}/{len(frames)}", anchor="lm", fill=WHITE, font=mono)
        d.text((w-14, h+55), phase(c, i), anchor="rm", fill=CYAN, font=cn)
        d.rectangle((0, h+37, w, h+39), fill=PANEL)
        d.rectangle((0, h+37, round(w*(i+1)/len(frames)), h+39), fill=AMBER)
        slides.append(im)
    # One palette across every pose prevents flicker on static steel details.
    palette = gif_palette(slides, cache)
    slides = [im.quantize(palette=palette, dither=Image.Dither.NONE) for im in slides]
    # GIF uses centiseconds. Accumulated rounding gives 30/40/30 ms.
    ticks = [round(i*100/RATE) for i in range(len(slides)+1)]
    ms = [10*(b-a) for a, b in zip(ticks, ticks[1:])]
    slides[0].save(path, save_all=True, append_images=slides[1:], duration=ms,
                   loop=0, optimize=False, disposal=1)
    with Image.open(path) as im:
        require(im.n_frames == len(slides), (path, im.n_frames))
        for i, t in enumerate(ms):
            im.seek(i)
            require(im.info["duration"] == t, (path, i, "timing"))
            if skin == "t600_iron":
                ox, oy, zoom, _ = CAMERA[c.xml_path.stem]
                mat = next(m for n, _, _, m in c.eval_frame(i) if n == "头")
                ex, ey = point(mat, (20.9, 32.1))
                x, y = round((ox+ex*zoom)*2), 37+round((oy+ey*zoom)*2)
                eye = im.crop((x-24, y-16, x+24, y+20)).convert("RGB")
                require(any(r > 140 and g < 65 and b < 65 for _, (r,g,b) in eye.getcolors(2048)),
                        (path.name, i+1, "red optics lost"))
    return sum(ms)


def previews(c, skin):
    cache = {p.stem: render.load_svg_inner(p) for p in (HERE/"skins"/skin).glob("*.svg")}
    missing = {render.SYMBOL_TO_SVG[sym] for i in range(c.total_frames)
               for _, sym, _, _ in c.eval_frame(i) if sym in render.SYMBOL_TO_SVG} - cache.keys()
    if missing:
        raise ValueError(f"Missing skin shapes in {skin}: {missing}")
    PREVIEWS.mkdir(exist_ok=True)
    stem = c.xml_path.stem + "_" + skin
    png, gif = PREVIEWS / (stem + "_sheet.png"), PREVIEWS / (stem + ".gif")
    with tempfile.TemporaryDirectory() as temp:
        svgs = [Path(temp)/f"{i:02d}.svg" for i in range(c.total_frames)]
        for i, path in enumerate(svgs):
            path.write_text(stage(c, i, cache), encoding="utf-8")
        guides = {}
        for i in range(c.total_frames):
            if any(sym == "Symbol 195" for _, sym, _, _ in c.eval_frame(i)):
                guides[i] = Path(temp)/f"hit_{i:02d}.svg"
                guides[i].write_text(stage(c, i, cache, guide=True), encoding="utf-8")
        batch = svgs + list(guides.values())
        render.rasterize_svgs(batch, [s.with_suffix(".png") for s in batch])
        def load(path):
            with Image.open(path.with_suffix(".png")) as im:
                return im.convert("RGB")
        frames = [load(p) for p in svgs]
        marked = {i:load(p) for i, p in guides.items()}
    sheet(c, skin, frames, marked, png)
    duration = animation(c, skin, frames, gif, cache)
    print(f"  {stem}  {duration} ms", flush=True)
    return dict(skin=skin, sheet_png=png.relative_to(HERE).as_posix(),
                gif=gif.relative_to(HERE).as_posix(), frames=len(frames), gif_ms=duration)


def require(ok, context):
    if not ok:
        raise ValueError(context)


def span(values, places=3):
    values = list(values)
    return [round(min(values), places), round(max(values), places)]


def check_events(s, c):
    """Check one-based frame spans, centers, scales and instance scripts."""
    expected = {s.frames: [DONE]}
    if s.moves:
        expected[1] = [rig.ATTACK_MOVE_INIT_AS2]
    require({k+1:v for k,v in c.scripts.items()} == expected, (s.name, c.scripts))
    require(c.total_frames == s.frames and c.name == "终结者战技/"+s.name, c.name)
    require({k+1:v for k,v in c.labels.items()} == s.labels, c.labels)
    instances = {}
    for layer in c.layers:
        track = layer.get("name")
        end = 0
        for fr in layer.findall("x:frames/x:DOMFrame", render.NS):
            i, length = int(fr.get("index")), int(fr.get("duration", 1))
            require(i == end and length > 0, (s.name, track, i+1, "gap or overlap"))
            end += length
            for obj in fr.findall("x:elements/x:DOMSymbolInstance", render.NS):
                if track not in ("攻击位移", "打击判定"):
                    continue
                code = obj.findtext("x:Actionscript/x:script", "", render.NS)
                instances[track, i+1] = (length, obj, code)
        require(end == s.frames, (s.name, track, end))
    require(len(instances) == len(s.moves)+len(s.hits), instances)
    for mv in s.moves:
        n, obj, code = instances["攻击位移", mv.frame]
        trigger = f"_parent.攻击时移动({mv.slow_speed},{mv.fast_speed});"
        require(n == 1 and obj.get("libraryItemName") == "Symbol 19"
                and "onClipEvent(load)" in code and trigger in code, mv)
    for hb in s.hits:
        n, obj, code = instances["打击判定", hb.frame]
        a, b, cc, d, tx, ty = render.parse_matrix(obj)
        require(obj.get("libraryItemName") == "Symbol 195" and obj.get("name") == "攻击点", hb)
        require(n == hb.duration and (a, b, cc, d) == (hb.scale_x, 0, 0, hb.scale_y), hb)
        require(math.dist(rig.clip_to_game(tx, ty), (hb.gx, hb.gy)) < .008, hb)
        require("onClipEvent(load)" in code and code.count("_root.子弹区域shoot(") == 1
                and f"击倒率 = {hb.knockdown};" in code
                and f"子弹威力 = {hb.damage_expr};" in code, hb)


# Both boots use Symbol 123, but their solved sole and ankle pins differ.
JOINTS = [
    ("胯", rig.LOC_PELVIS_WAIST, "腹", rig.LOC_SPINE_BASE),
    ("腹", rig.LOC_SPINE_TOP, "胸", rig.LOC_CHEST_BASE),
    ("胸", rig.LOC_CHEST_NECK, "头", rig.LOC_HEAD_NECK),
    ("胸", rig.LOC_CHEST_NEAR_SH, "主上臂", rig.LOC_N_UA_SH),
    ("主上臂", rig.LOC_N_UA_EL, "主前臂", rig.LOC_N_FA_EL),
    ("主前臂", rig.LOC_N_FA_WR, "主手", rig.LOC_N_HD_WR),
    ("胸", rig.LOC_CHEST_FAR_SH, "副上臂", rig.LOC_F_UA_SH),
    ("副上臂", rig.LOC_F_UA_EL, "副前臂", rig.LOC_F_FA_EL),
    ("副前臂", rig.LOC_F_FA_WR, "副手", rig.LOC_F_HD_WR),
    ("胯", rig.LOC_PELVIS_FAR_HIP, "远大腿", rig.LOC_F_TH_HIP),
    ("远大腿", rig.LOC_F_TH_KN, "远小腿", rig.LOC_F_SH_KN),
    ("远小腿", rig.LOC_F_SH_AN, "远脚", rig.LOC_F_FT_AN),
    ("胯", rig.LOC_PELVIS_NEAR_HIP, "近大腿", rig.LOC_N_TH_HIP),
    ("近大腿", rig.LOC_N_TH_KN, "近小腿", rig.LOC_N_SH_KN),
    ("近小腿", rig.LOC_N_SH_AN, "近脚", rig.LOC_N_FT_AN),
    ("胯", rig.LOC_PELVIS_NEAR_ROD, "近腿连杆", rig.LOC_ROD_TOP),
    ("胯", rig.LOC_PELVIS_FAR_ROD, "远腿连杆", rig.LOC_ROD_TOP),
]


def motion_tests(s, mats):
    def track(name, socket, a, b):
        return [point(mats[i][name], socket) for i in range(a, b+1)]

    def straight(points):
        first, last = points[0], points[-1]
        for i, p in enumerate(points):
            t = i/(len(points)-1)
            require(math.dist(p, [x+t*(y-x) for x,y in zip(first,last)]) < .001, points)

    def vibration(a, b):
        xy = track("胯", rig.LOC_PELVIS_WAIST, a, b)
        dx = [round(q[0]-p[0], 3) for p, q in zip(xy, xy[1:])]
        require(all(1 <= abs(x) <= 1.5 for x in dx)
                and all(x*y < 0 for x, y in zip(dx, dx[1:])), (s.name, dx))
        return dx

    if s.name == "投掷手雷":
        pull = track("主手", rig.LOC_N_HD_GRIP, 10, 15)
        straight(pull)
        straight(track("主手", rig.LOC_N_HD_GRIP, 24, 34))
        stop = track("主手", rig.LOC_N_HD_GRIP, 20, 24)
        steps = [round(math.dist(p, q), 3) for p, q in zip(stop, stop[1:])]
        require(steps == [1.4, 1.4, 1, 1], steps)
        return dict(pull_f10_15_px=round(math.dist(pull[0], pull[-1]), 3),
                    grip_f20=[round(z, 3) for z in stop[0]], brake_steps_f21_24_px=steps)
    if s.name == "过载咆哮":
        for f in range(16, 28):
            p = s.poses[f]
            require((p.chest_pitch, p.head_pitch, p.near_shoulder, p.far_shoulder)
                    == (-5, -16, -32, 32), f)
        return dict(core_dx_f8_14=vibration(8, 14), core_dx_f17_26=vibration(17, 26),
                    lock_deg={"chest":-5, "head":-16, "arms":[-32, 32]},
                    grip="Symbol 128, foreshortened about the wrist")
    if s.name == "重装冲锋践踏":
        hammer = track("远脚", rig.LOC_F_FT_SOLE, 25, 36)
        require(span(x for x,y in hammer) == [34,34], hammer)
        heights = [round(abs(y), 3) for x,y in hammer]
        require(heights == [0,16,37,55,55,12,0,0,0,0,0,0], heights)
        for f, part, pin in [(12,"远脚",rig.LOC_F_FT_SOLE), (21,"近脚",rig.LOC_N_FT_SOLE)]:
            pre, post = track(part, pin, f-1, f)
            require(abs(post[0]-pre[0]+34) < .001, (pre, post))
        ranges = {}
        for k, n, pin in [("eye","头",(20.9,32.1)), ("right_shoulder","胸",rig.LOC_CHEST_NEAR_SH),
                          ("left_shoulder","胸",rig.LOC_CHEST_FAR_SH)]:
            ys = [y for x,y in track(n, pin, 6, 23)]
            ranges[k] = round(max(ys)-min(ys), 3)
        require(max(ranges.values()) < 4, ranges)
        return dict(right_leg="远大腿 / Symbol 122", foot_x=34, lift_f25_36_px=heights,
                    y_excursion_f6_23_px=ranges, impact_dx_f32_36=vibration(32, 36))
    for hand in ("主手", "副手"):
        straight(track(hand, rig.LOC_N_HD_GRIP, 23, 26))
    straight(track("胯", rig.LOC_PELVIS_WAIST, 33, 42))
    high = [track(hand, rig.LOC_N_HD_GRIP, 17, 17)[0] for hand in ("主手","副手")]
    require(all(abs(y+190)<.001 for x,y in high), high)
    return dict(above_head_f17_21=[[round(t, 3) for t in p] for p in high],
                downstroke_f24_26="linear", impact_dx_f27_32=vibration(27, 32))


def audit(s, c):
    result = c.audit()
    require(result["ok"] and not result["angle_jumps_over_120"], result)
    check_events(s, c)
    bones = [n for n in rig.DEFAULT_LAYER_ORDER if n not in ("主武器","副武器")]
    require([n for n,t in c.layer_tracks if n in rig.DEFAULT_LAYER_ORDER] == bones, c.name)
    require(bones.index("远大腿") < bones.index("胯") < bones.index("近大腿"), bones)
    peaks, mats, previous = [], {}, {}
    bound = 18 if s.name == "处决重摔" else 6
    tilt = 8 if s.name == "投掷手雷" else 14
    right, left = [], []
    max_pin = max_sole = 0
    for f, p in s.poses.items():
        require(p.weapon == "none" and not p.half_body, (s.name, f))
        require(-6 <= p.pelvis_pitch <= 12 and -5 <= p.spine_pitch <= 6
                and -5 <= p.chest_pitch <= 6 and 1 <= p.root_dy <= bound, (s.name, f))
        require(abs(p.pelvis_pitch+p.spine_pitch+p.chest_pitch) <= tilt, (s.name, f))
        draws = c.eval_frame(f-1)
        m = mats[f] = {n:mat for n, sym, inst, mat in draws if n in bones}
        require(list(m) == bones[::-1], (s.name, f, "draw order"))
        reference = rig.evaluate_pose(p)
        for n, sym, inst, mat in draws:
            require(all(math.isfinite(v) for v in mat), (f,n))
            _, _, angle, _, _, det = render.decompose_2d(mat)
            require(det > 0, (s.name, n, f, "nonpositive determinant"))
            if n not in bones:
                continue
            require(reference[n][0] == sym, (s.name, f, n, sym))
            if not (s.name == "过载咆哮" and n in ("主手", "副手")):
                require(math.dist(reference[n][1], mat) < .0001, (s.name, f, n))
            if n in previous:
                deg = abs(math.degrees(math.remainder(angle - previous[n], 2*math.pi)))
                require(deg <= 120, (s.name, f, n, deg))
                peaks.append((deg, f, n))
            previous[n] = angle
        for a, ap, b, bp in JOINTS:
            max_pin = max(max_pin, math.dist(point(m[a], ap), point(m[b], bp)))
        soles = []
        for n, sock, goal, samples in (("远脚",rig.LOC_F_FT_SOLE,p.far_foot_ik,right),
                                       ("近脚",rig.LOC_N_FT_SOLE,p.near_foot_ik,left)):
            actual = point(m[n], sock)
            samples.append(rig._xf(m[n], *sock))
            max_sole = max(max_sole, math.dist(actual, goal))
            soles.append(actual[1])
            require(m[n][1] == m[n][2] == 0, (s.name, n, f, "tilted sole"))
        require(abs(max(soles)) < .001, (s.name, f, soles))
    require(max_pin < .001 and max_sole < .001, (s.name, max_pin, max_sole))
    if s.name in ("投掷手雷", "过载咆哮"):
        require(len(set(right)) == len(set(left)) == 1, s.name+" foot drift")
    for a, b in s.holds:
        require(all(mats[i] == mats[a] for i in range(a, b+1)), (s.name, a, b))
    peak, f, layer = max(peaks)
    values = list(s.poses.values())
    result.update(
        sha256=hashlib.sha256(s.path.read_bytes()).hexdigest(), weapon="none",
        moves=[asdict(mv) for mv in s.moves], hitboxes=[asdict(hb) for hb in s.hits],
        tail_script=c.scripts[s.frames-1][0], locked_body_frames=s.holds,
        root_dy_px=span(p.root_dy for p in values),
        pitch_deg={k:span(getattr(p, k) for p in values) for k in
                   ("pelvis_pitch","spine_pitch","chest_pitch","head_pitch")},
        total_torso_deg=span(p.pelvis_pitch+p.spine_pitch+p.chest_pitch for p in values),
        largest_adjacent_rotation=dict(layer=layer, frames=[f-1,f], deg=round(peak, 4)),
        unknown_symbols=[], determinant_flips=[], default_order=True,
        max_joint_gap_px=round(max_pin, 6), max_sole_target_error_px=round(max_sole, 6),
        sole_clip_y=dict(right_122=span(y for x,y in right), left_120=span(y for x,y in left),
                         support=span(max(a[1],b[1]) for a,b in zip(right,left))),
        motion=motion_tests(s, mats))
    return result


def main():
    clips = []
    for s in (throw(), overload(), stamp(), slam()):
        s.export()
        c = render.XFLClip(s.path, HERE/"reference_xfl")
        data = audit(s, c)
        print(f"{s.name}  {s.frames}f  {data['largest_adjacent_rotation']}  "
              f"foot error {data['max_sole_target_error_px']} px", flush=True)
        data["previews"] = [previews(c, skin) for skin in SKINS]
        clips.append(data)
    report = dict(ok=all(d["ok"] for d in clips),
                  warnings=[w for d in clips for w in d["warnings"]],
                  frames=sum(d["frames"] for d in clips), fps=RATE, skins=SKINS,
                  rendered_frames=sum(p["frames"] for d in clips for p in d["previews"]),
                  checks="workbench.xfl_render.XFLClip.audit + adjacent frames, sockets, IK, AS2 and GIF timing",
                  foot_note="lowest_foot_y_range uses (18,17.5) for both boots. sole_clip_y uses the rig pins for 122 and 120.",
                  clips=clips)
    (HERE/"audit_report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2)+"\n",
                                           encoding="utf-8")
    print(f"PASS  {len(clips)} clips, {report['rendered_frames']} skin frames")


if __name__ == "__main__":
    main()
