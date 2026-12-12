"""R02 servo studies. Run with Python 3 and Pillow from the supplied workbench.

All timing here is one-based. The exported XFL uses the document's 30 fps.
The authored curves drive the rig, then we bake the actual hinges at display
rate. Only identical poses are held. No interpolation is left to the player.
"""
from __future__ import annotations

import hashlib
import json
import math
import re
import tempfile
from dataclasses import dataclass, replace
from pathlib import Path
from xml.dom import minidom

from PIL import Image, ImageDraw, ImageFont

from workbench import xfl_render as render
from workbench import xfl_rig as rig


ROOT = Path(__file__).resolve().parent
OUT, PRE = ROOT / "output", ROOT / "previews"
SKINS = ("t600_iron", "city_boss")
FPS = 30
END = "_parent.动画完毕();"
DISPATCH = 'gotoAndPlay("a" + random(2));'
LENGTH = {"登场": 52, "被击": 28, "躲闪": 22}
LABEL = {
    "登场": {1: "雕塑静默", 12: "伺服抬头", 24: "猎杀锁定", 30: "一段提臂", 37: "二段顶起", 52: "就绪"},
    "被击": {2: "a0", 15: "a1"},
    "躲闪": {1: "装甲起盾", 5: "铁壁硬抗", 15: "回锁"},
}
SCRIPT = {"登场": {52: END}, "被击": {1: DISPATCH, 14: END, 28: END}, "躲闪": {22: END}}
FRONT, REAR = 26.0, -11.5
GUARD = (10.0, 119.0, -28.0)
BRACE = (-6.0, 6.0, -9.0)
SHIELD = (84.0, 91.0, -6.0)
OFFSIDE = (-12.0, 115.0, -10.0)
TUCKED = (-37.0, 150.0, -20.0)
SHIELD_TRAVEL = 9.5
ARM = ("主上臂", "主前臂", "主手")
UPPER = ("胸", "头", "副上臂", "副前臂", "副手", *ARM)
PAD = (17.6, 31.2)  # contact edge of the Symbol 128 knuckle plate


def mix(a, b, u):
    return a + (b - a) * u


def mix_pair(a, b, u):
    return tuple(mix(x, y, u) for x, y in zip(a, b))


def angle(m):
    return math.degrees(math.atan2(m[1], m[0]))


def wrap(a):
    return (a + 180) % 360 - 180


def pos(m, local):
    return rig.clip_to_game(*rig._xf(m, *local))


def pose(dx=0.0, dy=0.0, pelvis=0.0, spine=0.0, chest=0.0, head=0.0,
         arm=GUARD, far=OFFSIDE, rear=REAR):
    return rig.Pose(
        weapon="none", root_dx=dx, root_dy=dy, pelvis_pitch=pelvis,
        spine_pitch=spine, chest_pitch=chest, head_pitch=head,
        near_foot_ik=(FRONT + dx, 0.0), far_foot_ik=(rear + dx, 0.0),
        near_shoulder=arm[0], near_elbow=arm[1], near_wrist=arm[2],
        far_shoulder=far[0], far_elbow=far[1], far_wrist=far[2],
    )


def kneeling_heel():
    """Solve the back foot from the ground-level knee and the two rigid links."""
    m = rig.evaluate_pose(pose(dy=48, pelvis=12))["胯"][1]
    x, y = pos(m, rig.LOC_PELVIS_FAR_HIP)
    kx = x - math.sqrt((rig.LEN_F_TH * rig.MASTER_SCALE) ** 2 - y ** 2)
    ax, ay = [(s - a) * rig.S * rig.MASTER_SCALE
              for s, a in zip(rig.LOC_F_FT_SOLE, rig.LOC_F_FT_AN)]
    return kx - math.sqrt((rig.LEN_F_SH * rig.MASTER_SCALE) ** 2 - ay ** 2) - ax


KNEEL_REAR = kneeling_heel()


@dataclass(frozen=True)
class Sample:
    p: rig.Pose
    # Axial travel under the breastplate and planar travel of the shoulder
    # carriage. Each symbol keeps its native uniform scale, even at full load.
    compression: float = 0.0
    carriage: tuple[float, float] = (0.0, 0.0)
    neck_tick: float = 0.0

    def matrices(self):
        m = {layer: data[1] for layer, data in rig.evaluate_pose(self.p).items()}

        def slide(layers, dx, dy):
            for layer in layers:
                t = m[layer]
                m[layer] = t[:4] + (t[4] - dx / rig.MASTER_SCALE, t[5] + dy / rig.MASTER_SCALE)

        tilt = self.p.pelvis_pitch + self.p.spine_pitch + self.p.chest_pitch
        slide(UPPER, -self.compression * math.tan(math.radians(tilt)), self.compression)
        slide(ARM, *self.carriage)
        slide(("头",), 0, self.neck_tick)

        # Both supplied skins draw the actual ram on a diagonal in Symbol 88.
        # Aim its two visible pins at the sockets, keeping its original length.
        for side, pin, knee in (("近", rig.LOC_PELVIS_NEAR_ROD, rig.LOC_N_TH_KN),
                                ("远", rig.LOC_PELVIS_FAR_ROD, rig.LOC_F_TH_KN)):
            a = rig._xf(m["胯"], *pin)
            b = rig._xf(m[side + "大腿"], *knee)
            deg = rig._aim_deg(a, b) - rig._aim_deg((4, 4), (34.5, 100))
            m[side + "腿连杆"] = rig._place_by_socket(*a, 4, 4, deg)
        return m


def guide_arm(s, start, end, u):
    """Move the palm on a straight track. The rig's arm IK expects the wrist."""
    a, b = (x.matrices()["主手"] for x in (start, end))
    target = mix_pair(pos(a, rig.LOC_N_HD_GRIP), pos(b, rig.LOC_N_HD_GRIP), u)
    deg = angle(a) + u * wrap(angle(b) - angle(a))
    hand = rig._place_by_socket(*rig.game_to_clip(*target), *rig.LOC_N_HD_GRIP, deg)
    wx, wy = pos(hand, rig.LOC_N_HD_WR)
    raw = rig.evaluate_pose(s.p)["主上臂"][1]
    x0, y0 = pos(raw, rig.LOC_N_UA_SH)
    x1, y1 = pos(s.matrices()["主上臂"], rig.LOC_N_UA_SH)
    p = replace(s.p, near_hand_ik=(wx - x1 + x0, wy - y1 + y0))
    forearm = rig.evaluate_pose(p)["主前臂"][1]
    return replace(s, p=replace(p, near_wrist=wrap(deg - angle(forearm))))


def kneel(head, arm=GUARD):
    return Sample(pose(dy=48, pelvis=12, spine=6, chest=6, head=head,
                       arm=arm, rear=KNEEL_REAR), compression=16)


# In the stock standing chain, even a straight arm falls short by ~26 px.
# The waist sleeve closes first. Solve only the remaining shoulder travel.
REST = Sample(pose())
LOW = kneel(-24, BRACE)
SEAT = (5, -pos(LOW.matrices()["主手"], PAD)[1])
PLANTED = replace(LOW, carriage=SEAT)
RAISED = kneel(-24)
WALL = Sample(pose(-12, 7, spine=3, chest=3, head=-6, arm=SHIELD, far=TUCKED),
              carriage=(SHIELD_TRAVEL, 0))


def entrance(f):
    if f <= 29:
        # The only moving layer through frame 29 is the head.
        head = 28 - 7 * min(4, max(0, f - 11)) - 6 * min(4, max(0, f - 17))
        return replace(PLANTED, p=replace(PLANTED.p, head_pitch=head),
                       neck_tick=0.8 if f == 6 else 0)
    if f < 34:
        # Three fast increments, then engage the short-stroke return valve.
        u = (.25, .50, .75, .875)[f-30]
        s = replace(RAISED, carriage=mix_pair(SEAT, (0, 0), u))
        return guide_arm(s, PLANTED, RAISED, u)
    if f <= 36:
        return RAISED
    if f < 48:
        # One 4 px lift per frame. The front boot is the fixed support.
        # The rear sole draws in on the floor and locks before full extension.
        q = (48 - f) / 12
        rear = mix(KNEEL_REAR, REAR, (f - 36) / 11)
        return Sample(pose(dy=48*q, pelvis=12*q, spine=6*q, chest=6*q,
                           head=-24*q, rear=rear), compression=16*q)
    return replace(REST, compression=1) if f == 48 else REST


def impact(f):
    if f < 15:
        # a0. Keep the pelvis level so both boots stay within rigid IK reach.
        # The 3 px skid ends on f4 and never reverses in this branch.
        tilt = {1: 0, 2: 0, 3: -5, 4: -10, 5: -8.5, 6: -9.5}.get(f, -9.5 * max(0, 13-f) / 7)
        dx = -1.5 * min(2, max(0, f - 2))
        return Sample(pose(dx, spine=tilt/2, chest=tilt/2, head=-1.35*tilt))
    # a1. The neck motor returns at precisely 4 degrees per frame.
    head = {15: 0, 16: -14, 17: -28, 18: -27, 19: -28, 20: -28}.get(f, -4 * max(0, 27-f))
    chest = -4 * min(1, (f - 15) / 2, max(0, 27-f) / 7)
    return Sample(pose(chest=chest, head=head))


def deflect(f):
    if f in (1, 22):
        return REST
    if 4 <= f <= 14:
        return replace(WALL, carriage=(SHIELD_TRAVEL - 1, 0)) if f == 8 else WALL
    u = (f - 1) / 3 if f < 4 else (22 - f) / 8
    p = pose(-12*u, 7*u, spine=3*u, chest=3*u, head=-6*u, far=mix_pair(OFFSIDE, TUCKED, u))
    return guide_arm(Sample(p, carriage=(SHIELD_TRAVEL*u, 0)), REST, WALL, u)


MOTION = {"登场": entrance, "被击": impact, "躲闪": deflect}


def export(name, samples):
    path = OUT / (name + ".xml")
    keys = [rig.Keyframe(f, s.p, tween=False, label=LABEL[name].get(f, ""),
                         script=SCRIPT[name].get(f, "")) for f, s in enumerate(samples, 1)]
    rig.export_xfl_clip("终结者动作/" + name, keys, path, total_frames=len(samples))
    # Keep the stock XFL layout, library IDs, script CDATA and label tracks.
    # Bake the carriage, then fold runs of identical matrices into real holds
    # per layer, so a neck step does not re-key the other seventeen symbols.
    doc = minidom.parse(str(path))
    poses = [s.matrices() for s in samples]
    boundaries = set(LABEL[name]) | set(SCRIPT[name])
    for layer in doc.getElementsByTagName("DOMLayer"):
        key = layer.getAttribute("name")
        if key not in poses[0]:
            continue
        previous = None
        for node in list(layer.getElementsByTagName("DOMFrame")):
            i = int(node.getAttribute("index"))
            # The rear sole has a half unit at the fifth decimal place. A
            # four-decimal ty can alternate between two values at the same IK target.
            attr = tuple(format(x if abs(x) > 1e-9 else 0, ".8f") for x in poses[i][key])
            if attr == previous and i + 1 not in boundaries:
                last.setAttribute("duration", str(i + 1 - int(last.getAttribute("index"))))
                node.parentNode.removeChild(node)
                continue
            mat = node.getElementsByTagName("Matrix")[0]
            for prop, val in zip(("a", "b", "c", "d", "tx", "ty"), attr):
                mat.setAttribute(prop, val)
            last, previous = node, attr
    xml = "\n".join(line.rstrip() for line in doc.documentElement.toxml().splitlines() if line.strip())
    path.write_text(xml + "\n", encoding="utf-8", newline="\n")
    doc.unlink()
    return render.XFLClip(path, ref_dir=ROOT / "reference_xfl")


def read_frame(clip, f):
    return {k: m for k, sym, inst, m in clip.eval_frame(f - 1)}


def audit(name, clip):
    """Independently measure the baked file, including non-tweened frame pairs."""
    report = clip.audit()
    warnings = report["warnings"]

    def check(condition, reason):
        if not condition:
            warnings.append(reason)

    n = LENGTH[name]
    check(clip.name == "终结者动作/" + name and clip.total_frames == n, "Clip name or duration")
    check(report["labels"] == LABEL[name], "Frame labels")
    check(clip.scripts == {i-1: [s] for i, s in SCRIPT[name].items()}, "ActionScript dispatch or callback")
    check(not report["hitbox_frames"], "Unexpected hitbox")
    for key, frames in clip.layer_tracks:
        cursor = 0
        for fr in frames:
            check(fr["index"] == cursor and not fr["tween"], f"{key} timeline at {cursor+1}")
            cursor += fr["duration"]
        check(cursor == n, f"{key} track length")

    expected = {k: v[0] for k, v in rig.evaluate_pose(REST.p).items()}
    frames = {i: read_frame(clip, i) for i in range(1, n+1)}
    turns, flips, scale_error, joins = [], [], [], []
    feet = {"近脚": [], "远脚": []}
    data = []
    for f, M in frames.items():
        symbols = {k: sym for k, sym, _, m in clip.eval_frame(f - 1)}
        check(symbols == expected and len(clip.eval_frame(f-1)) == len(expected), f"Unarmed layers f{f}")
        for k, m in M.items():
            sx, sy, rot, tx, ty, det = render.decompose_2d(m)
            scale_error.extend((abs(sx - rig.S), abs(sy - rig.S)))
            if det <= 0:
                flips.append([k, f])
            if f > 1:
                delta = abs(wrap(angle(m) - angle(frames[f-1][k])))
                turns.append(delta)
                if delta > 120:
                    report["angle_jumps_over_120"].append([k, f-1, round(delta, 3)])
        for side, sole in (("近脚", rig.LOC_N_FT_SOLE), ("远脚", rig.LOC_F_FT_SOLE)):
            x, y = rig._xf(M[side], *sole)
            feet[side].append(y)
            check(abs(y - rig.GROUND_CLIP_Y) < .001 and abs(angle(M[side])) < .001,
                  f"Boot contact {side} f{f}")
        for a, pa, b, pb in (
            ("胯", rig.LOC_PELVIS_WAIST, "腹", rig.LOC_SPINE_BASE),
            ("副上臂", rig.LOC_F_UA_SH, "胸", rig.LOC_CHEST_FAR_SH),
            ("主上臂", rig.LOC_N_UA_EL, "主前臂", rig.LOC_N_FA_EL),
            ("主前臂", rig.LOC_N_FA_WR, "主手", rig.LOC_N_HD_WR),
            ("副上臂", rig.LOC_F_UA_EL, "副前臂", rig.LOC_F_FA_EL),
            ("副前臂", rig.LOC_F_FA_WR, "副手", rig.LOC_F_HD_WR),
            ("胯", rig.LOC_PELVIS_NEAR_HIP, "近大腿", rig.LOC_N_TH_HIP),
            ("胯", rig.LOC_PELVIS_FAR_HIP, "远大腿", rig.LOC_F_TH_HIP),
            ("近大腿", rig.LOC_N_TH_KN, "近小腿", rig.LOC_N_SH_KN),
            ("远大腿", rig.LOC_F_TH_KN, "远小腿", rig.LOC_F_SH_KN),
            ("近小腿", rig.LOC_N_SH_AN, "近脚", rig.LOC_N_FT_AN),
            ("远小腿", rig.LOC_F_SH_AN, "远脚", rig.LOC_F_FT_AN),
        ):
            joins.append(math.dist(pos(M[a], pa), pos(M[b], pb)))
        waist = pos(M["胯"], rig.LOC_PELVIS_WAIST)
        dx, dy = (v - w for v, w in zip(waist, rig.clip_to_game(*rig._W_WAIST)))
        pelvis = -angle(M["胯"])
        spine = -3.1 - angle(M["腹"]) - pelvis
        tilt = -6.6 - angle(M["胸"])
        chest = tilt - spine - pelvis
        head = angle(M["胸"]) - angle(M["头"])
        # The three sliding connections are checked against their own travel,
        # separately from the fixed hinge residual above.
        def shift(a, pa, b, pb):
            return tuple(x-y for x, y in zip(pos(M[a], pa), pos(M[b], pb)))

        neck = shift("头", rig.LOC_HEAD_NECK, "胸", rig.LOC_CHEST_NECK)
        carriage = shift("主上臂", rig.LOC_N_UA_SH, "胸", rig.LOC_CHEST_NEAR_SH)
        sleeve = shift("胸", rig.LOC_CHEST_BASE, "腹", rig.LOC_SPINE_TOP)
        check(math.dist(neck, (0, .8 if name == "登场" and f == 6 else 0)) < .001, f"Neck travel f{f}")
        depth = (dy / 3 + (f == 48)) if name == "登场" else 0
        check(math.dist(sleeve, (-depth*math.tan(math.radians(tilt)), depth)) < .001, f"Sleeve f{f}")
        if name == "登场":
            travel = 1 if f < 30 else {30: .75, 31: .5, 32: .25, 33: .125}.get(f, 0)
            seat = mix_pair((0, 0), SEAT, travel)
        else:
            seat = (-dx * SHIELD_TRAVEL/12 - (f == 8), 0) if name == "躲闪" else (0, 0)
        check(math.dist(carriage, seat) < .001, f"Shoulder travel f{f}")
        check(-6.001 <= pelvis <= 12.001 and all(-5.001 <= a <= 6.001 for a in (spine, chest)),
              f"Joint limit f{f}")
        data.append([round(x, 3) or 0 for x in (dx, dy, pelvis, spine, chest, tilt, head)])

    def still(start, end, allowed=()):
        moving = {k for f in range(start+1, end+1) for k in frames[f] if frames[f][k] != frames[start][k]}
        check(moving <= set(allowed), f"Unwanted motion f{start}..{end}: {sorted(moving-set(allowed))}")

    def tick(f, layers, displacement):
        check(frames[f-1] == frames[f+1], f"Tick return f{f}")
        for k, m in frames[f].items():
            ref = frames[f-1][k]
            v = tuple(a-b for a, b in zip(pos(m, (0, 0)), pos(ref, (0, 0))))
            check(m[:4] == ref[:4] and math.dist(v, displacement if k in layers else (0, 0)) < .001,
                  f"Tick {k} f{f}")

    def straight(first, last):
        pts = [pos(frames[f]["主手"], rig.LOC_N_HD_GRIP) for f in range(first, last+1)]
        err = max(math.dist(p, mix_pair(pts[0], pts[-1], i/(last-first))) for i, p in enumerate(pts))
        check(err < .001, f"Hand line f{first}..{last} ({err:.4f} px)")
        return round(err, 6)

    dx, dy, pelvis, spine, chest, torso, head = map(list, zip(*data))
    if name == "登场":
        still(1, 29, ("头",))
        still(1, 5)
        tick(6, ("头",), (0, .8))
        still(7, 11)
        still(15, 17)
        still(21, 29)
        still(29, 36, ARM)
        still(34, 36)
        still(49, 52)
        check(head[:21] == [28]*11 + [21, 14, 7, 0, 0, 0, -6, -12, -18, -24], "Neck steps")
        check(all(abs(a+b) < .001 for a, b in zip(torso[20:], head[20:])), "Gaze moved after lock")
        check(dx == [0]*n and dy == [48]*36 + list(range(44, -1, -4)) + [0]*4, "Vertical lift")
        check(torso[:36] == [24]*36, "Kneeling rake")
        still(1, n, set(expected) - {"近脚"})
        contacts = [pos(frames[1][k], pt)[1] for k, pt in (("主手", PAD), ("远小腿", rig.LOC_F_SH_KN))]
        check(max(map(abs, contacts)) < .001, "Fist or knee off floor")
        for k, m in frames[48].items():
            m2 = frames[49][k]
            check(m[:5] == m2[:5] and abs((m[5]-m2[5])*rig.MASTER_SCALE - (1 if k in UPPER else 0)) < .001,
                  f"Lock seat f48 {k}")
        report["kneel_gy_px"] = dict(zip(("fist_pad", "rear_knee"), [round(x, 5) or 0 for x in contacts]))
        report["max_hand_line_error_px"] = max(straight(29, 32), straight(32, 34))
    elif name == "被击":
        still(1, 2)
        still(13, 14)
        still(15, 28, ("胸", "头", *ARM, "副上臂", "副前臂", "副手"))
        still(17, 20, ("头",))
        still(27, 28)
        check(dx == [0, 0, -1.5] + [-3]*11 + [0]*14 and not any(dy), "Impact displacement")
        check(torso[1:6] == [0, -5, -10, -8.5, -9.5] and
              torso[6:13] == [round(-9.5*i/7, 3) for i in range(6, -1, -1)], "Chest drive a0")
        check(head[14:] == [0, -14, -28, -27, -28, -28, -24, -20, -16, -12, -8, -4, 0, 0]
              and min(torso[14:]) == -4, "Head drive a1")
        for k in (*ARM, "副上臂", "副前臂", "副手", "近脚", "远脚"):
            check(len({m[k][:4] for m in frames.values()}) == 1, f"Impact swing {k}")
    else:
        still(4, 7)
        tick(8, ARM, (-1, 0))
        still(9, 14)
        check(frames[1] == frames[22], "Guard mismatch")
        check(dx == [0, -4, -8] + [-12]*11 + [1.5*i for i in range(-7, 1)] and
              max(dy) == 7 and min(dy) == 0 and max(torso) == 6, "Shield stroke")
        check(all(abs(a+b) < .001 for a, b in zip(torso, head)), "Shield gaze")
        elbow = pos(frames[5]["主前臂"], rig.LOC_N_FA_EL)
        wrist = pos(frames[5]["主前臂"], rig.LOC_N_FA_WR)
        vertical = abs(math.degrees(math.atan2(wrist[0] - elbow[0], elbow[1] - wrist[1])))
        check(vertical < 5.01, "Shield angle")
        report["shield_degrees_from_vertical"] = round(vertical, 3)
        report["max_hand_line_error_px"] = max(straight(1, 4), straight(14, 22))

    check(not flips and not report["angle_jumps_over_120"], "Determinant flip or angle jump")
    check(max(scale_error) < .000001 and max(joins) < .001, "Part scale or disconnected hinge")
    report.update(
        ok=not warnings, weapon="none", tweens=0, determinant_flips=flips,
        max_adjacent_angle_deg=round(max(turns), 3), max_hinge_error_px=round(max(joins), 6),
        max_scale_error=round(max(scale_error), 8),
        foot_y_by_side={k: [round(min(v), 4), round(max(v), 4)] for k, v in feet.items()},
        motion={k: v for k, v in zip(("root_dx", "root_dy", "pelvis_pitch", "spine_pitch",
                                       "chest_pitch", "torso_total", "head_pitch"), zip(*data))},
    )
    return report


# The review camera stays fixed through each take. All poses, including the
# detail views, come from the exported XML via xfl_render.
W, H, ZOOM, FLOOR = 520, 646, 3.18, 590
INK, PALE, AMBER = "#12232f", "#dce8ed", "#ffb756"


def face(size, mono=False):
    family = "consolab.ttf" if mono else "msyhbd.ttc"
    return ImageFont.truetype(str(Path("C:/Windows/Fonts") / family), size)


def caption(name, f):
    if name == "被击":
        return "分流" if f == 1 else ("a0  胸甲" if f <= 14 else "a1  颈轴")
    return next(v for i, v in reversed(LABEL[name].items()) if f >= i)


def draw_svg(clip, name, f, cache):
    # The artwork is drawn in perspective. Indicate the calibrated sole
    # plane and the contact patches separately. Neither is a symbol in XFL.
    cx = 260 if name == "登场" else 201
    zero = rig.GROUND_CLIP_Y * rig.MASTER_SCALE + rig.MASTER_TY
    svg = render.build_frame_svg(clip, f - 1, cache, width=W, height=H,
                                 origin_x=cx, origin_y=FLOOR - zero * ZOOM, zoom=ZOOM,
                                 show_weapons=False, show_guides=False, bg="#b6c6d0")
    guides = [
        f'<path d="M0 {FLOOR}H{W}V{H}H0Z" fill="#9bafbc"/>',
        f'<path d="M0 {FLOOR}H{W}" stroke="#748f9f" stroke-width="2"/>',
    ]
    for i in range(-5, 6):
        x = cx + i*16*ZOOM
        guides.append(f'<path d="M{x} {FLOOR}v{8 if i else 14}" stroke="#6a8292" stroke-width="2"/>')

    def patch(x, y, w, h):
        for size, alpha in ((1.18, .09), (1, .16), (.76, .24)):
            guides.append(f'<ellipse cx="{cx+x*ZOOM:.2f}" cy="{FLOOR+y*ZOOM:.2f}" '
                          f'rx="{w*ZOOM*size:.2f}" ry="{h*ZOOM*size:.2f}" '
                          f'fill="#10202b" opacity="{alpha}"/>')

    m = read_frame(clip, f)
    for side, pin, y in (("远脚", rig.LOC_F_FT_SOLE, 6), ("近脚", rig.LOC_N_FT_SOLE, 4.5)):
        x, _ = pos(m[side], pin)
        patch(x - 2, y, 12, 3.3)
    for layer, pin, w in (("远小腿", rig.LOC_F_SH_KN, 11), ("主手", PAD, 7)):
        x, y = pos(m[layer], pin)
        if y > -5:
            patch(x, 3, w, 2.7 * (1 + y / 5))
    return svg.replace("/>\n<g ", "/>\n" + "".join(guides) + "\n<g ", 1)


def raster_frames(name, skin, clip):
    cache = {p.stem: render.load_svg_inner(p) for p in (ROOT / "skins" / skin).glob("s*.svg")}
    with tempfile.TemporaryDirectory() as td:
        # Reuse the exact same raster for exact holds, down to the last pixel.
        sources, sequence = {}, []
        for f in range(1, clip.total_frames + 1):
            key = tuple(clip.eval_frame(f - 1))
            if key not in sources:
                path = Path(td) / f"frame_{f:02d}.svg"
                path.write_text(draw_svg(clip, name, f, cache), encoding="utf-8")
                sources[key] = path
            sequence.append(sources[key])
        paths = list(sources.values())
        render.rasterize_svgs(paths, [p.with_suffix(".png") for p in paths])
        images = {}
        for p in paths:
            with Image.open(p.with_suffix(".png")) as img:
                images[p] = img.convert("RGB")
        return [images[p] for p in sequence]


def sheet(name, skin, clip, frames, path):
    cw, ch, header = 244, 303, 64
    cols = 7 if name == "被击" else 8
    rows = math.ceil(len(frames)/cols)
    out = Image.new("RGB", (cols*cw, header + rows*ch), INK)
    d = ImageDraw.Draw(out)
    d.rectangle((18, 17, 22, 46), fill=AMBER)
    d.text((38, 31), "R02", font=face(22, True), anchor="lm", fill=AMBER)
    d.text((104, 30), name, font=face(25), anchor="lm", fill="white")
    d.text((194, 31), skin.upper(), font=face(20, True), anchor="lm", fill="#a5c2d1")
    line = f"{len(frames):02d} F     /     30 FPS     /     {len(frames)/FPS:.2f} s            SOLE Y   173.4"
    d.text((out.width-22, 31), line, font=face(18, True), anchor="rm", fill=PALE)
    note = {"登场": {6: "0.8 px", 15: "半程", 21: "锁视", 35: "锁位", 48: "1 px"},
            "被击": {1: "分流", 4: "硬停", 14: "结束", 17: "硬停", 18: "1°", 21: "回正", 28: "结束"},
            "躲闪": {8: "1 px", 22: "就位"}}[name]
    details = {"登场": [1, 15, 21, 48], "躲闪": [1, 5], "被击": []}[name]
    number, chinese = face(15, True), face(13)
    for i in range(len(frames) + len(details)):
        x, y = (i % cols)*cw, header+(i // cols)*ch
        if i < len(frames):
            f = i+1
            tile = frames[i].resize((cw-2, ch-2), Image.Resampling.LANCZOS)
            label = caption(name, f) if f in LABEL[name] else note.get(f, "")
            color = AMBER if f in LABEL[name] else PALE
        else:
            # Extra spaces in the last row show registered head or shield details.
            f = details[i-len(frames)]
            mx, my = pos(read_frame(clip, f)["头"], rig.LOC_HEAD_NECK)
            cx = (260 if name == "登场" else 201) + ZOOM*(mx+5)
            cy = FLOOR + ZOOM*(my+2)
            left, top = int(cx - 102), max(0, int(cy - 125))
            tile = frames[f-1].crop((left, top, left+204, top+254)).resize((cw-2, ch-2), Image.Resampling.LANCZOS)
            label, color = "局部", "#80dfdb"
        out.paste(tile, (x+1, y+1))
        d.rectangle((x+1, y+1, x+42, y+24), fill=INK)
        d.text((x+21, y+12), f"F{f:02d}", font=number, fill=color, anchor="mm")
        if label:
            d.rectangle((x+43, y+1, x+55+d.textlength(label, font=chinese), y+24), fill=color)
            d.text((x+49, y+12), label, font=chinese, fill=INK, anchor="lm")
    out.save(path)


def gif(name, skin, frames, path, clip):
    # GIF stores whole centiseconds. Quantize cumulative timestamps so a
    # three-frame packet always consumes exactly 100 ms. Keep all held frames.
    times = [round(i * 100 / FPS) * 10 for i in range(len(frames) + 1)]
    delays = [b - a for a, b in zip(times, times[1:])]
    zh, mono = face(17), face(17, True)
    film = []
    for f, src in enumerate(frames, 1):
        dst = Image.new("RGB", (W, H+46), INK)
        dst.paste(src, (0, 46))
        d = ImageDraw.Draw(dst)
        d.text((15, 22), "R02", font=mono, fill=AMBER, anchor="lm")
        d.text((62, 21), name, font=zh, fill="white", anchor="lm")
        d.text((119, 22), skin.upper(), font=mono, fill="#a5c2d1", anchor="lm")
        d.text((392, 21), caption(name, f), font=zh, fill=PALE, anchor="rm")
        d.text((W-15, 22), f"{f:02d} / {len(frames):02d}", font=mono, fill=AMBER, anchor="rm")
        film.append(dst)
    # A single palette prevents the still parts from flickering across frames.
    atlas = Image.new("RGB", (W, 5 * (H+46)))
    for j in range(5):
        atlas.paste(film[round(j*(len(film)-1)/4)], (0, j * (H+46)))
    palette = atlas.quantize(256, method=Image.Quantize.MEDIANCUT)
    seq = [im.quantize(palette=palette, dither=Image.Dither.NONE) for im in film]
    seq[0].save(path, save_all=True, append_images=seq[1:], loop=0, duration=delays, optimize=False)
    with Image.open(path) as check:
        actual, decoded = [], []
        for i in range(check.n_frames):
            check.seek(i)
            actual.append(check.info["duration"])
            body = check.convert("RGB").crop((0, 46, W, H + 46))
            decoded.append(hashlib.sha256(body.tobytes()).digest())
        if actual != delays:
            raise ValueError(f"{path}: GIF duration/frame mismatch")
    poses = [tuple(clip.eval_frame(i)) for i in range(clip.total_frames)]
    # Every unique pose must still be visible after palette conversion, and
    # identical matrices must give identical pixels outside the counter strip.
    count = len(set(poses))
    if not count == len(set(decoded)) == len(set(zip(poses, decoded))):
        raise ValueError(f"{path}: a hold flickered or a step was lost")
    return sum(actual), count


def reviewer():
    """Local, frame-addressable dual view. Share the same XML camera and SVG
    geometry as the stills. Store each part and each distinct pose only once.
    """
    defs, views, tracks = [], {}, {}
    parts = {v: f'<use href="#skin_{v}"/>' for v in set(render.SYMBOL_TO_SVG.values())}
    for skin in SKINS:
        for stem in sorted(parts):
            svg = render.load_svg_inner(ROOT / "skins" / skin / (stem + ".svg"))
            # The source part names are local to each drawing.
            svg = re.sub(r' id="[^"]+"', '', svg)
            defs.append(f'<g id="{skin}_{stem}">{svg}</g>')
    for name, n in LENGTH.items():
        clip = render.XFLClip(OUT / (name + ".xml"))
        track = []
        for f in range(1, n+1):
            svg = draw_svg(clip, name, f, parts)
            body = svg.split(">", 1)[1].rsplit("</svg>", 1)[0]
            track.append(views.setdefault(body, len(views)))
        tracks[name] = track
    data = json.dumps([list(views), tracks], ensure_ascii=False, separators=(",", ":"))
    page = r'''<!doctype html>
<html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>R02 · 终结者动作双皮肤审片</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#0c151e;color:#dce8ed;font:15px "Microsoft YaHei",sans-serif}
main{width:min(96vw,1060px,calc(161vh - 380px));min-width:min(96vw,700px);margin:2vh auto}
header,nav,footer,section{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
header{justify-content:space-between;margin-bottom:14px}b{color:#ffb756;font:700 18px Consolas,monospace}
h1{font-size:18px;margin:0;font-weight:600}button,select{color:inherit;background:#192c3b;border:1px solid #304b5c;
font:inherit;padding:6px 12px;border-radius:4px;cursor:pointer}button:hover,select:hover{border-color:#ffb756}
button[aria-pressed=true],#play{color:#12232f;background:#ffb756;border-color:#ffb756;font-weight:600}
article{display:grid;grid-template-columns:1fr 1fr;gap:4px;margin-bottom:10px}
figure{margin:0;background:#162836}figcaption{font:600 14px Consolas,monospace;color:#b9cfdb;letter-spacing:1px;padding:9px 14px}
figure svg{display:block;width:100%;aspect-ratio:520/646}input{flex:1;min-width:130px;accent-color:#ffb756;cursor:pointer}
section{margin:12px 0;gap:6px}section button{font-size:13px;padding:5px 9px}
output{font:600 16px Consolas,monospace;min-width:74px;text-align:right}
footer{justify-content:space-between;color:#a2b9c6;font-size:13px}small{font:14px Consolas,monospace;color:#a2b9c6}
@media(max-width:760px){button,select{padding:5px 8px;font-size:13px}header{margin:8px 0}}
</style>
<svg width="0" height="0" style="position:absolute"><defs>__PARTS__</defs></svg>
<main>
<header><h1><b>R02</b>　双皮肤审片　<small>30 FPS</small></h1><nav id="tabs"></nav></header>
<article>
<figure><figcaption>T600_IRON</figcaption><svg id="t600_iron" viewBox="0 0 520 646"></svg></figure>
<figure><figcaption>CITY_BOSS</figcaption><svg id="city_boss" viewBox="0 0 520 646"></svg></figure>
</article>
<nav><button id="play">播放</button><button id="back" aria-label="上一帧">◀</button>
<button id="next" aria-label="下一帧">▶</button>
<select id="speed" aria-label="倍速"><option value="1">1×</option><option value=".5">0.5×</option>
<option value=".25">0.25×</option></select>
<input id="bar" type="range" aria-label="原时间轴帧号"><output id="time"></output></nav>
<section id="jumps"></section>
<footer><span>空格播放或暂停　← → 单帧　点击节点定位</span><span>帧号沿用 XFL 时间轴 · 被击分支独立循环</span></footer>
</main>
<script>
const [views, tracks] = __DATA__
const modes = [
  ['登场','登场',1,52,{1:'静默',6:'通电',12:'抬头',15:'半程',21:'锁视',24:'猎杀锁定',30:'提臂',37:'顶起',48:'落锁',52:'就绪'}],
  ['被击 · a0','被击',2,14,{2:'胸甲',4:'冲击',5:'微震',7:'回正',14:'结束'}],
  ['被击 · a1','被击',15,28,{15:'颈轴',17:'仰头',18:'微颤',21:'回转',27:'锁视',28:'结束'}],
  ['躲闪','躲闪',1,22,{1:'起盾',5:'铁壁',8:'硬抗',15:'回锁',22:'就位'}]
]
const get = id => document.getElementById(id)
const bar = get('bar'), play = get('play'), speed = get('speed')
let current, frame, start, base, timer = 0
function show(f) {
  const [,name,lo,hi] = current
  frame = f > hi ? lo : f < lo ? hi : f
  const view = views[tracks[name][frame-1]]
  for (const svg of document.querySelectorAll('figure svg')) svg.innerHTML = view.replaceAll('#skin_', '#'+svg.id+'_')
  bar.value = frame
  get('time').textContent = 'F'+String(frame).padStart(2,'0')+' / '+tracks[name].length
}
function pause() {
  cancelAnimationFrame(timer)
  timer = 0
  play.textContent = '播放'
}
function seek(f) { pause(); show(f) }
function tick(now) {
  const [,name,lo,hi] = current
  const f = lo + (base-lo+Math.floor(Math.max(0,now-start)*.03*Number(speed.value)))%(hi-lo+1)
  if (frame !== f) show(f)
  timer = requestAnimationFrame(tick)
}
function run() {
  base = frame
  start = performance.now()
  play.textContent = '暂停'
  timer = requestAnimationFrame(tick)
}
function button(where,text,action) {
  const b = document.createElement('button')
  b.textContent = text
  b.onclick = action
  get(where).append(b)
}
function select(mode) {
  const resume = timer !== 0
  current = mode
  bar.min = mode[2]
  bar.max = mode[3]
  seek(mode[2])
  Array.from(get('tabs').children).forEach((b,i)=>b.setAttribute('aria-pressed',String(modes[i]===mode)))
  get('jumps').replaceChildren()
  for (const [i, text] of Object.entries(mode[4])) button('jumps','F'+i.padStart(2,'0')+'  '+text,()=>seek(+i))
  if (resume) run()
}
modes.forEach(m=>button('tabs',m[0],()=>select(m)))
play.onclick = ()=>timer ? pause() : run()
get('back').onclick = ()=>seek(frame-1)
get('next').onclick = ()=>seek(frame+1)
speed.onchange = ()=>{speed.blur(); if (timer) {pause(); run()}}
bar.oninput = ()=>seek(+bar.value)
document.onkeydown = e=>{
  if (e.altKey || e.ctrlKey || e.metaKey || e.target===speed) return
  if (e.code==='Space') play.click()
  else if (e.key==='ArrowLeft') seek(frame-1)
  else if (e.key==='ArrowRight') seek(frame+1)
  else return
  e.preventDefault()
}
select(modes[0])
</script></html>'''
    (PRE / "双皮肤审片.html").write_text(page.replace("__PARTS__", "".join(defs)).replace("__DATA__", data),
                                       encoding="utf-8")


def main():
    PRE.mkdir(exist_ok=True)
    reports = []
    for name, fn in MOTION.items():
        samples = [fn(f) for f in range(1, LENGTH[name]+1)]
        clip = export(name, samples)
        report = audit(name, clip)
        reports.append(report)
        report["previews"] = {}
        for skin in SKINS:
            frames = raster_frames(name, skin, clip)
            png = PRE / f"{name}_{skin}_sheet.png"
            anim = PRE / f"{name}_{skin}.gif"
            sheet(name, skin, clip, frames, png)
            duration, distinct = gif(name, skin, frames, anim, clip)
            report["previews"][skin] = {
                "sheet_png": png.relative_to(ROOT).as_posix(), "gif": anim.relative_to(ROOT).as_posix(),
                "gif_frames": len(frames), "gif_duration_ms": duration,
                "distinct_poses_verified_after_decode": distinct,
            }
            print(f"{name} / {skin}   {len(frames)} frames   {duration} ms   ok={report['ok']}", flush=True)

    warnings = [f"{r['clip']} {w}" for r in reports for w in r["warnings"]]
    result = {"ok": not warnings, "warnings": warnings, "fps": FPS,
              "angle_jumps_over_120": [j for r in reports for j in r["angle_jumps_over_120"]],
              "determinant_flips": [j for r in reports for j in r["determinant_flips"]],
              "clips": reports}
    (ROOT / "audit_report.json").write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n",
                                          encoding="utf-8")
    if warnings:
        raise SystemExit("\n".join(warnings))
    reviewer()


if __name__ == "__main__":
    main()
