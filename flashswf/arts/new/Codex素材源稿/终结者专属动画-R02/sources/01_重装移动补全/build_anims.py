#!/usr/bin/env python3
"""Rebuild R02A from the supplied rig, XFL reader and skin vectors.

Run with Python 3.10+, Pillow, Node and sharp. No changes to the workbench,
reference library or the skins are needed. All timeline numbers are 1-based.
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

from PIL import GifImagePlugin, Image, ImageDraw, ImageFont

from workbench import xfl_render as view
from workbench import xfl_rig as rig

BASE = Path(__file__).resolve().parent
OUT, PREV = BASE / "output", BASE / "previews"
SKINS = ("t600_iron", "city_boss")
BARE, LONG, JUMP = "空手跑", "长枪跑", "重装跳"
FPS = 30
LABELS = {1: "起跳", 9: "滞空", 16: "下落", 21: "砸地死停", 27: "液压起立"}
DONE = "_parent.动画完毕();"
M = rig.MASTER_SCALE


def rotation(matrix):
    return math.degrees(math.atan2(matrix[1], matrix[0]))


def tilt(p):
    return p.pelvis_pitch + p.spine_pitch + p.chest_pitch


# Index 0 is impact, F03 on the near side and F14 on the far side. The
# ground moves 7.5 game pixels per frame under a fixed camera. No extra
# copy of F01 at F22. Both legs use this same 22-sample clock.
SINK = (6, 6, 5.5, 4.5, 3.5, 2.5, 1.5, 1, 1, 1, 1)
STRIDE = (
    # near x, far x, sole y, toe down from the flat steel plate
    (51, 33, 0, 0), (43.5, 25.5, 0, 0), (36, 18, 0, 0), (28.5, 10.5, 0, 0),
    (21, 3, 0, 0), (13.5, -4.5, 0, 0), (6, -12, 0, 0), (-1.5, -19.5, 0, 0),
    (-9, -27, -3.25, 5), (-17.5, -34, -6.25, 11), (-27, -41.5, -11.5, 17),
    (-36.5, -48, -17.5, 22), (-40, -51, -22, 27), (-40, -51, -26, 27),
    (-35, -46, -29, 25), (-24, -33, -30, 22), (-7, -16, -30, 16),
    (14, 3, -27, 10), (35, 22, -22, 2), (51.5, 37, -16, -2),
    (60, 43.5, -11.5, -2), (58, 37.25, -6.4, 0),
)
# Shoulder and elbow are coupled. Each direction has a short indexing
# stroke, one dead frame, then three frames under power and a hard catch.
ARM = (
    (-22, 101), (-22, 101), (-19, 101), (-11, 100), (-5, 99), (-5, 99),
    (6, 97), (19, 95), (29, 94), (28, 94), (29, 94),
    (29, 94), (29, 94), (26, 94), (20, 95), (13, 96), (13, 96),
    (2, 98), (-12, 100), (-22, 101), (-21, 101), (-22, 101),
)


def run_pose(f, carrying):
    n, b = (f - 3) % 22, (f - 14) % 22
    phase = n % 11
    p = rig.Pose(
        root_dy=SINK[phase], pelvis_pitch=7.25,
        spine_pitch=2.75 if carrying else 3.25, chest_pitch=1.5 if carrying else 2.5,
        near_foot_ik=(STRIDE[n][0], STRIDE[n][2]), near_foot=STRIDE[n][3],
        far_foot_ik=(STRIDE[b][1], STRIDE[b][2]), far_foot=STRIDE[b][3],
    )
    p.head_pitch = -tilt(p) - 1.75
    if not carrying:
        p.near_shoulder, p.near_elbow = ARM[n]
        p.far_shoulder, p.far_elbow = ARM[b]
        p.near_wrist, p.far_wrist = 6, 4
        return p

    # Drive the wrists in game space. Cancel the variable forearm angle in
    # each wrist servo so that the entire prop moves by one pure translation.
    p.weapon, p.far_grip_gun, p.gun_pitch = "long_gun", True, -1.35
    p.near_hand_ik = (31.5, -115.5 + (1 if phase == 0 else 0))
    p.gun_forend_dist, p.gun_forend_drop = 41.0, -1.25
    p.near_wrist = 66 - rotation(rig.evaluate_pose(p)["主前臂"][1])
    p.far_wrist = 8 - (rotation(rig.evaluate_pose(p)["副前臂"][1]) - 65)
    return p


def jump_pose(f):
    # (sink, pelvis, spine, chest, near shoulder/elbow, far shoulder/elbow)
    stand = (0, 5, 2.25, 1.75, -6, 94, -9, 82)
    brace = (24, 8, 3.5, 2.5, 14, 114, -3, 125)
    near, far = (34.5, 0), (-16, 0)
    toes = (0, 0)
    if f <= 5:
        charge = (14, 7, 3, 2, -12, 103, -14, 102)
        row = {1: stand, 2: stand, 3: (8, 6, 2.75, 2, -9, 99, -12, 94),
               4: charge, 5: charge}[f]
    elif f == 6:
        row = (1, 5, 2.25, 1.75, -10, 100, -12, 100)
    elif f <= 15:
        # Hard extension, then a short guard. Positive depth below is the
        # distance by which a boot clears its normal position under the hip.
        dy, clearance, shift, toe = (
            (-13, 0.5, 0, 2), (-24.5, 2.5, 1, 5), (-33, 5.5, 2.5, 8),
            (-39, 7, 4, 10), (-43, 7, 4, 10), (-45.25, 7, 4, 10),
            (-46, 7, 4, 10), (-45.5, 6, 3, 7), (-44, 5, 1.5, 3),
        )[f - 7]
        arm = {7: (2, 105, -6, 108), 8: (12, 111, -2, 120)}.get(f, (17, 114, 0, 125))
        pitch = {7: (5, 2.25, 1.75), 8: (5.5, 2.5, 2),
                 14: (6.5, 3, 2.25), 15: (7.25, 3.25, 2.5)}.get(f, (6, 2.75, 2))
        row = (dy, *pitch, *arm)
        near, far = (34.5 - shift, dy - clearance), (-16 + shift, dy - clearance)
        toes = (toe, toe)
    elif f in (16, 21):
        # Identical joint angles at both ends of the only classic tween.
        # F17..20 are calculated by Flash with ease=-75, no joint shear.
        dy = -42 if f == 16 else 4
        row = (dy, 8, 3.5, 2.5, 17, 114, 0, 125)
        near, far = (34.5, dy - 4), (-16, dy - 4)
    elif 22 <= f <= 26:
        row = (22.5 if f == 23 else 24, *brace[1:])
    elif 27 <= f <= 34:
        t = min(1, (f - 27) / 6)
        row = tuple(a + t * (b - a) for a, b in zip(brace, stand))
    else:
        raise ValueError(f)
    dy, pelvis, spine, chest, ns, ne, fs, fe = row
    return rig.Pose(
        root_dy=dy, pelvis_pitch=pelvis, spine_pitch=spine, chest_pitch=chest,
        head_pitch=-(pelvis + spine + chest) - 1.75,
        near_foot_ik=near, far_foot_ik=far, near_foot=toes[0], far_foot=toes[1],
        near_shoulder=ns, near_elbow=ne, near_wrist=6,
        far_shoulder=fs, far_elbow=fe, far_wrist=4,
    )


def keys(name):
    if name != JUMP:
        return [rig.Keyframe(f, run_pose(f, name == LONG), tween=False) for f in range(1, 23)]
    # F24 has a three-frame exposure. F27 is a separate lift key at the
    # same stop. Keep F34 as an explicit stationary callback frame.
    return [
        rig.Keyframe(f, jump_pose(f), tween=(f == 16), ease=-75 if f == 16 else 0,
                     label=LABELS.get(f, ""), script=DONE if f == 34 else "")
        for f in range(1, 35) if f not in (17, 18, 19, 20, 25, 26)
    ]


# S123 is drawn in perspective. The heel-to-toe lines in the two SVGs
# are tilted 29.4 and 31.1 degrees in symbol space. Use their common flat
# orientation and xfl_render's S123 registration point on BOTH sides.
SOLE, FLAT = (18.0, 17.5), 30.0
ROD_TOP, ROD_END = (3.7, 3.0), (34.3, 99.0)


@dataclass(frozen=True)
class Leg:
    side: str
    hip: tuple
    rod: tuple
    thigh_hip: tuple
    thigh_knee: tuple
    calf_knee: tuple
    calf_ankle: tuple
    boot_ankle: tuple

    @property
    def bearing(self):
        # Fixed proximal bearing in the thigh cap. Sit it 4 clip px higher
        # to account for the new flat boot registration. No bone scaling.
        length, _ = rig._bone_vec(self.thigh_hip, self.thigh_knee)
        return tuple(x + (x - y) * 4 / length for x, y in zip(self.thigh_hip, self.thigh_knee))

    def matrices(self, pelvis, point, toe):
        boot = rig._place_by_socket(*rig.game_to_clip(*point), *SOLE, FLAT - toe)
        ankle = rig._xf(boot, *self.boot_ankle)
        hip = rig._xf(pelvis, *self.hip)
        l1, zero1 = rig._bone_vec(self.bearing, self.thigh_knee)
        l2, zero2 = rig._bone_vec(self.calf_knee, self.calf_ankle)
        if math.dist(hip, ankle) > (l1 + l2) * 0.998:
            raise ValueError(f"{self.side} leg outside IK reach at {point}")
        a, b, knee = rig.solve_2bone_ik(hip, ankle, l1, l2, bend_sign=1)
        thigh = rig._place_by_socket(*hip, *self.bearing, a - zero1)
        calf = rig._place_by_socket(*knee, *self.calf_knee, b - zero2)
        pin = rig._xf(pelvis, *self.rod)
        angle = rig._aim_deg(pin, knee) - rig._aim_deg(ROD_TOP, ROD_END)
        rod = rig._place_by_socket(*pin, *ROD_TOP, angle)
        return {self.side + "大腿": thigh, self.side + "小腿": calf,
                self.side + "脚": boot, self.side + "腿连杆": rod}


NEAR = Leg("近", rig.LOC_PELVIS_NEAR_HIP, rig.LOC_PELVIS_NEAR_ROD,
           rig.LOC_N_TH_HIP, rig.LOC_N_TH_KN, rig.LOC_N_SH_KN, rig.LOC_N_SH_AN, rig.LOC_N_FT_AN)
FAR = Leg("远", rig.LOC_PELVIS_FAR_HIP, rig.LOC_PELVIS_FAR_ROD,
          rig.LOC_F_TH_HIP, rig.LOC_F_TH_KN, rig.LOC_F_SH_KN, rig.LOC_F_SH_AN, rig.LOC_F_FT_AN)


def profile(p, running):
    parts = rig.evaluate_pose(p)
    pelvis = parts["胯"][1]
    # Keep the full-precision torso and hand matrices through serialization.
    updates = {layer: entry[1] for layer, entry in parts.items()}
    updates.update(NEAR.matrices(pelvis, p.near_foot_ik, p.near_foot))
    updates.update(FAR.matrices(pelvis, p.far_foot_ik, p.far_foot))
    if running:
        # Slide only the neck post, keeping the head at a fixed absolute
        # height and orientation while the rigid thorax follows the pelvis.
        updates["头"] = rig.evaluate_pose(replace(p, root_dy=2.5))["头"][1]
    return updates


def export(name, timeline):
    # The native compiler owns symbol references, durations, labels, events
    # and easing. Apply the flat-boot / neck sockets to its actual matrices.
    order = list(rig.DEFAULT_LAYER_ORDER)
    for side in ("近", "远"):
        a, b = order.index(side + "大腿"), order.index(side + "小腿")
        order[a], order[b] = order[b], order[a]  # bearing covers the shin flange
    updates = {k.frame - 1: profile(k.pose, name != JUMP) for k in timeline}
    path = OUT / (name + ".xml")
    with tempfile.TemporaryDirectory() as td:
        raw = rig.export_xfl_clip("终结者动作/" + name, timeline,
                                  Path(td) / path.name, layer_order=order)
        doc = minidom.parse(str(raw))
    for layer in doc.getElementsByTagName("DOMLayer"):
        key = layer.getAttribute("name")
        if key not in updates[0]:
            continue
        for fr in layer.getElementsByTagName("DOMFrame"):
            matrix = fr.getElementsByTagName("Matrix")[0]
            values = updates[int(fr.getAttribute("index"))][key]
            for attr, value in zip(("a", "b", "c", "d", "tx", "ty"), values):
                matrix.setAttribute(attr, f"{value:.12f}".rstrip("0").rstrip("."))
    path.write_text(doc.documentElement.toxml() + "\n", encoding="utf-8", newline="\n")
    return view.XFLClip(path, ref_dir=BASE / "reference_xfl")


def read_tracks(clip):
    """Measure the exported (and interpolated) matrices, including held frames."""
    result = []
    for i in range(clip.total_frames):
        mats = {layer: mat for layer, _, _, mat in clip.eval_frame(i)}
        wx, wy = rig._xf(mats["胯"], *rig.LOC_PELVIS_WAIST)
        result.append(dict(
            f=i + 1, mats=mats, dx=(rig._W_WAIST[0] - wx) * M,
            dy=(wy - rig._W_WAIST[1]) * M,
            feet=[rig._xf(mats[side + "脚"], *SOLE) for side in ("近", "远")],
        ))
    return result


def contact(row):
    return tuple(abs(y - rig.GROUND_CLIP_Y) < 0.0001 for x, y in row["feet"])


def bounds(values):
    values = list(values)
    return [round(min(values), 6), round(max(values), 6)]


def joints(mat):
    pelvis = -rotation(mat["胯"])
    trunk = -3.1 - rotation(mat["腹"])
    total = -6.6 - rotation(mat["胸"])
    angles = {"pelvis": pelvis, "spine": trunk - pelvis, "chest": total - trunk,
              "total": total, "head": -6.6 - rotation(mat["头"]) - total}
    for side, up, lower in (("主", rig.ANG0_N_UA, rig.ANG0_N_FA), ("副", rig.ANG0_F_UA, rig.ANG0_F_FA)):
        ua = rotation(mat[side + "上臂"]) + up
        forearm = rotation(mat[side + "前臂"]) + lower
        angles[side + "肩"] = ua - 90
        angles[side + "肘"] = forearm - ua
    return angles


def joint_error(m):
    distances = []

    def match(l1, p1, l2, p2):
        distances.append(math.dist(rig._xf(m[l1], *p1), rig._xf(m[l2], *p2)))

    for leg in (NEAR, FAR):
        s = leg.side
        match("胯", leg.hip, s+"大腿", leg.bearing)
        match("胯", leg.rod, s+"腿连杆", ROD_TOP)
        match(s+"大腿", leg.thigh_knee, s+"小腿", leg.calf_knee)
        match(s+"小腿", leg.calf_ankle, s+"脚", leg.boot_ankle)
    match("胯", rig.LOC_PELVIS_WAIST, "腹", rig.LOC_SPINE_BASE)
    match("腹", rig.LOC_SPINE_TOP, "胸", rig.LOC_CHEST_BASE)
    match("胸", rig.LOC_CHEST_NEAR_SH, "主上臂", rig.LOC_N_UA_SH)
    match("胸", rig.LOC_CHEST_FAR_SH, "副上臂", rig.LOC_F_UA_SH)
    match("主上臂", rig.LOC_N_UA_EL, "主前臂", rig.LOC_N_FA_EL)
    match("副上臂", rig.LOC_F_UA_EL, "副前臂", rig.LOC_F_FA_EL)
    match("主前臂", rig.LOC_N_FA_WR, "主手", rig.LOC_N_HD_WR)
    match("副前臂", rig.LOC_F_FA_WR, "副手", rig.LOC_S116_WR if "主武器" in m else rig.LOC_F_HD_WR)
    if "主武器" in m:
        match("主手", rig.LOC_S128_LONGGUN, "主武器", (0, 0))
    return max(distances)


def audit_clip(clip, rows):
    """Extend the unmodified workbench audit to discrete keys and wraparound."""
    report = clip.audit()
    problems = report["warnings"]

    def check(test, msg):
        if not test:
            problems.append(msg)

    name = clip.xml_path.stem
    run = name != JUMP
    count = 22 if run else 34
    check(len(rows) == count and clip.name == "终结者动作/" + name, "Name or length")
    check(report["labels"] == ({} if run else LABELS), "Frame labels")
    check(clip.scripts == ({} if run else {33: [DONE]}), "End callback")
    for layer, track in clip.layer_tracks:
        cursor = 0
        for frame in track:
            check(frame["index"] == cursor, f"Gap or overlap in {layer}")
            cursor += frame["duration"]
        check(cursor == count, f"Incomplete span in {layer}")
        if layer in rows[0]["mats"]:
            tweens = [(fr["index"] + 1, fr["duration"], fr["ease"]) for fr in track if fr["tween"]]
            check(tweens == ([] if run else [(16, 5, -75)]), f"Unexpected tween in {layer}")
    mats = [r["mats"] for r in rows]
    check(all(m.keys() == mats[0].keys() for m in mats), "Layer dropout")
    check(("主武器" in mats[0]) == (name == LONG), "Prop visibility")
    flips, peak, seam, worst_scale = [], 0, 0, 0
    for i, m in enumerate(mats):
        for layer, matrix in m.items():
            sx, sy, _, _, _, det = view.decompose_2d(matrix)
            scale = .2777 if layer == "主武器" else rig.S
            worst_scale = max(worst_scale, abs(sx - scale), abs(abs(sy) - scale))
            check(abs(det) > 1e-6 and abs(matrix[0]*matrix[2] + matrix[1]*matrix[3]) < 1e-7,
                  f"Degenerate matrix or shear in {layer} F{i+1}")
            if not run and i == 0:
                continue
            prev = mats[i-1][layer]
            if det * view.decompose_2d(prev)[-1] < 0:
                flips.append([layer, i or count, i+1])
            delta = abs((rotation(matrix) - rotation(prev) + 180) % 360 - 180)
            peak = max(peak, delta)
            if i == 0:
                seam = max(seam, delta)
            if delta > 120:
                report["angle_jumps_over_120"].append([layer, i or count, i+1, round(delta, 3)])
    error = max(joint_error(m) for m in mats)
    check(not flips, "Determinant flip")
    check(not report["angle_jumps_over_120"], "Rotation jump over 120 degrees")
    check(worst_scale < 1e-7 and error < 1e-6, "Scale or pin alignment")
    report.update(determinant_flips=flips, max_angle_step_deg=round(peak, 4),
                  max_pin_error_clip_px=round(error, 10), max_scale_error=round(worst_scale, 10),
                  sha256=hashlib.sha256(clip.xml_path.read_bytes()).hexdigest())
    dy = [round(r["dy"], 6) or 0 for r in rows]
    angles = [joints(m) for m in mats]
    ranges = {key: bounds(a[key] for a in angles) for key in angles[0]}
    report.update(root_dy=dy, root_dy_range=bounds(dy), angles_deg=ranges)
    check(max(abs(r["dx"]) for r in rows) < 1e-6, "Root shifted sideways")
    limits = {"pelvis": (-6, 12), "spine": (-5, 6), "chest": (-5, 6)}
    if name == BARE:
        limits.update(pelvis=(7, 9), spine=(3, 4), chest=(2, 3), total=(12, 15), head=(-15, -13),
                      主肩=(-24, 36), 副肩=(-24, 36), 主肘=(88, 102), 副肘=(88, 102))
    for key, (lo, hi) in limits.items():
        check(lo <= ranges[key][0] <= ranges[key][1] <= hi, f"Out of range: {key}")
    report["support"] = {}
    for j, s in enumerate(("近", "远")):
        planted = [r for r in rows if contact(r)[j]]
        actual = [r["f"] for r in planted]
        expected = (list(range(3 + 11*j, 11 + 11*j)) if run else
                    list(range(1, 7)) + list(range(21, 35)))
        check(actual == expected, f"Contact times for {s}脚")
        check(max(r["feet"][j][1] for r in rows) < rig.GROUND_CLIP_Y + 1e-6, f"{s}脚 underground")
        check(all(abs(rotation(r["mats"][s+"脚"]) - FLAT) < 1e-6 for r in planted), f"Tilted {s}脚")
        xs = [rig.clip_to_game(*r["feet"][j])[0] for r in planted]
        check(all(abs(v-u+(7.5 if run else 0)) < 1e-6 for u, v in zip(xs, xs[1:])), f"{s}脚 slip")
        report["support"][s+"脚"] = dict(frames=actual, footY=bounds(r["feet"][j][1] for r in planted),
                                        gx=[round(x, 4) for x in xs])
    if run:
        check(dy == [SINK[(i-2) % 11] for i in range(22)], "Landing clock")
        head = [m["头"] for m in mats]
        check(all(h == head[0] for h in head), "Head drift")
        report["head_y_travel_px"] = round((max(h[5] for h in head)-min(h[5] for h in head))*M, 7)
        report["wrap_angle_step_deg"] = round(seam, 4)
        check(seam < 30 and mats[-1] != mats[0], "Discontinuous or duplicate wrap pose")
        if name == LONG:
            check(ranges["total"][1] <= 13, "Lean exceeds 13 degrees")
            check(all(any(sym == "Symbol 116" and layer == "副手"
                          for layer, sym, _, _ in clip.eval_frame(i)) for i in range(count)), "Support hand")
            pitches = [rotation(m["主武器"]) - 180 for m in mats]
            check(min(pitches) >= -2 and max(pitches) <= -.8 and max(pitches)-min(pitches) < 1.2,
                  "Prop pitch")
            for layer in ("主武器", "主手", "副手"):
                rest = mats[0][layer]
                offsets = [round((m[layer][5]-rest[5])*M, 6) or 0 for m in mats]
                check(all(m[layer][:5] == rest[:5] for m in mats), f"Rotation or lateral drift in {layer}")
                check(offsets == [int(f in (3, 14)) for f in range(1, 23)], f"Vertical drift in {layer}")
                if layer == "主武器":
                    report.update(gun_pitch_deg=bounds(pitches), gun_y_delta_px=offsets)
    else:
        check(dy[:5] == [0, 0, 8, 14, 14] and min(dy) == dy[12] == -46, "Launch and apex")
        check(dy[15:21] == [-42, -38.32, -31.88, -22.68, -10.72, 4], "Ease -75 descent")
        check(dy[20:26] == [4, 24, 22.5, 24, 24, 24], "Landing and single shudder")
        check(dy[26:] == [24, 20, 16, 12, 8, 4, 0, 0], "Linear lift")
        check(all(abs(a["total"]-14) < 1e-6 for a in angles[20:27]), "Landing tilt")
        check(all(mats[i] == mats[21] for i in (23, 24, 25, 26)), "Landing hold")
        check(mats[-1] == mats[-2] == mats[0], "Standing pose lock")
        report.update(hold_frames=[24, 25, 26, 27], ease_from_16=-75, end_script=DONE)
    report["ok"] = not problems
    return report


def svg_stills(clip, skin):
    """Fixed orthographic view. Only the XFL matrices move the character."""
    name = clip.xml_path.stem
    jump = name == JUMP
    cache = {p.stem: view.load_svg_inner(p) for p in (BASE / "skins" / skin).glob("s*.svg")}
    missing = set(view.SYMBOL_TO_SVG.values()) - cache.keys()
    if missing:
        raise ValueError(f"Missing vectors in {skin}: {missing}")
    cw, ch = (248, 362) if jump else (304, 296)
    w, h = cw * 2, ch * 2
    zoom = 2.68
    cx = {BARE: 10, LONG: 22, JUMP: 17}[name]
    ox, floor = w / 2 - cx * zoom, h - 38
    # The ground sensor is inside the drawn boot. Put the floor guide at
    # the painted outsole, a constant offset for the whole skin and shot.
    outsole = 7.95 if skin == "t600_iron" else 8.55
    oy = floor - zoom * (rig.GROUND_CLIP_Y * M + rig.MASTER_TY + outsole)
    stage = f"""
        <rect width="{w}" height="{h}" fill="#38495a"/>
        <rect y="{floor}" width="{w}" height="38" fill="#24303c"/>
        <path d="M0 {floor}h{w}" stroke="#7f909e" stroke-width="1.4"/>
        <ellipse cx="{ox + 10 * zoom}" cy="{floor+1}" rx="{zoom * 54}" ry="7"
                 fill="#0d151c" opacity=".42"/>
    """
    svgs, pngs = [], []
    with tempfile.TemporaryDirectory() as td:
        for i in range(clip.total_frames):
            svg = view.build_frame_svg(clip, i, cache, width=w, height=h, show_guides=False,
                                       origin_x=ox, origin_y=oy, zoom=zoom, bg="none")
            shadows = []
            for layer, symbol, _, mat in clip.eval_frame(i):
                if symbol == "Symbol 123":
                    x, y = rig.clip_to_game(*rig._xf(mat, *SOLE))
                    if y > -8:
                        shadows.append(f'<ellipse cx="{ox+zoom*x}" cy="{floor+1}" rx="31" ry="3.5" '
                                       f'fill="#071019" opacity="{.84*(1+y/8):.3f}"/>')
            start = svg.index(">") + 1
            src = Path(td) / f"f{i:02}.svg"
            src.write_text(svg[:start] + stage + "".join(shadows) + svg[start:], encoding="utf-8")
            svgs.append(src)
            pngs.append(src.with_suffix(".png"))
        view.rasterize_svgs(svgs, pngs)
        images = []
        for png in pngs:
            with Image.open(png) as im:
                images.append(im.convert("RGB"))
    return images


def gif_delays(count):
    # GIF clocks are integer centiseconds. Quantize cumulative timestamps
    # so that every third exposure ends exactly on a 30 Hz frame boundary.
    return [10 * (round((f + 1) * 100 / FPS) - round(f * 100 / FPS)) for f in range(count)]


def save_gif(images, path):
    # One shared palette prevents shimmer in the stationary head and plate.
    # Emit every exposure, including identical holds that save_all coalesces.
    w, h = images[0].size
    sample = Image.new("RGB", (w, 4 * h))
    for j, im in enumerate(images[::max(1, len(images) // 4)][:4]):
        sample.paste(im, (0, h * j))
    # Small red LEDs and copper highlights occupy too few pixels to survive
    # a frequency-only palette. Include the high-contrast outliers as well.
    palette = sample.quantize(colors=192, method=Image.Quantize.MEDIANCUT)
    accents = sample.quantize(colors=64, method=Image.Quantize.MAXCOVERAGE)
    palette.putpalette(palette.getpalette()[:192*3] + accents.getpalette()[:64*3])
    with path.open("wb") as stream:
        for i, (im, delay) in enumerate(zip(images, gif_delays(len(images)))):
            indexed = im.quantize(palette=palette, dither=Image.Dither.NONE)
            if i == 0:
                header, _ = GifImagePlugin.getheader(indexed, info={"loop": 0, "optimize": False})
                stream.writelines(header)
            stream.writelines(GifImagePlugin.getdata(indexed, duration=delay, disposal=1))
        stream.write(b";")


BG, PANEL = "#101822", "#1b2734"
INK, MUTED, ACCENT, COOL = "#f0f4fa", "#b0c1d1", "#ffb354", "#86d4dc"


def font(px, bold=False, mono=False):
    family = ("consolab.ttf" if bold else "consola.ttf") if mono else (
        "msyhbd.ttc" if bold else "msyh.ttc")
    return ImageFont.truetype(str(Path("C:/Windows/Fonts") / family), px)


def number(x):
    return "0" if abs(x) < .001 else f"{round(x, 2):+g}"


def save_sheet(images, path, clip, skin, rows, audit):
    name = clip.xml_path.stem
    cols, count, pad, gap, top = 6, len(rows), 14, 4, 76
    cw, ch = (n // 2 for n in images[0].size)
    w = pad * 2 + cols * (cw + gap) - gap
    y_plot = top + math.ceil(count / cols) * (ch + gap)
    out = Image.new("RGB", (w, y_plot + 182), BG)
    draw = ImageDraw.Draw(out)
    title, sub = font(28, True), font(16)
    small, smbold, fixed = font(13), font(13, True), font(15, True, True)
    draw.rectangle((pad, 21, pad + 5, 55), fill=ACCENT)
    draw.text((pad + 22, 37), name, font=title, anchor="lm", fill=INK)
    draw.text((pad + 152, 39), f"R02   /   {skin}     ·     {count} 帧    /    30 FPS    /    {count/FPS:.2f} s",
              font=sub, anchor="lm", fill=MUTED)
    draw.text((w-pad, 39), "整掌支撑    Y 173.40 px      /      " + ("QA  PASS" if audit["ok"] else "QA  FAIL"),
              font=font(16, True), anchor="rm", fill=COOL if audit["ok"] else ACCENT)
    marks = {1: "起跳", 9: "滞空", 13: "最高点", 16: "下落", 21: "砸地死停",
             22: "压沉", 23: "微震", 24: "锁止", 27: "液压起立", 33: "立定", 34: "完成"}
    for i, (im, row) in enumerate(zip(images, rows)):
        f = i + 1
        x, y = pad + (i % cols) * (cw + gap), top + (i // cols) * (ch + gap)
        out.paste(im.resize((cw, ch), Image.Resampling.LANCZOS), (x, y))
        n, b = contact(row)
        label = "双脚" if n and b else "近脚" if n else "远脚" if b else "离地"
        if name == JUMP and f in marks:
            label = marks[f] + "  /  " + label
        if name != JUMP and f in (3, 14):
            label = "落地  /  " + label
        color = ACCENT if n or b else MUTED
        draw.rectangle((x, y, x+cw-1, y+27), fill=PANEL)
        draw.text((x+10, y+14), f"F{f:02}", font=fixed, anchor="lm", fill=INK)
        draw.text((x+cw-10, y+13), label, font=smbold, anchor="rm", fill=color)
        if n or b:
            draw.rectangle((x, y+ch-3, x+cw-1, y+ch-1), fill=ACCENT)

    # The last two cells form a compact motion readout. Units refer to game
    # coordinates except for the XFL registration height in the header.
    x, y = pad + 4 * (cw + gap), y_plot - gap - ch
    draw.rectangle((x, y, w-pad-1, y+ch-1), fill=PANEL)
    draw.text((x+24, y+30), "动作读数", fill=INK, font=font(20, True), anchor="lm")
    metrics = {
        BARE: [("半程", "11 帧换脚"), ("接地", "F03–10   /   F14–21"),
               ("躯干前倾", "13°"), ("肘角", "94° – 101°"), ("头部高度变化", "0 px")],
        LONG: [("半程", "11 帧换脚"), ("接地", "F03–10   /   F14–21"),
               ("躯干前倾", "11.5°"), ("枪身俯仰", "−1.35°"), ("枪身下沉", "仅 F03、F14 各 1 px")],
        JUMP: [("最高点", "F13    −46 px"), ("下落", "F16    Ease −75"), ("双脚落地", "F21"),
               ("压沉与微震", "+24  /  +22.5  /  +24 px"), ("全身锁止", "F24–27"),
               ("液压起立", "F27–33    每帧 4 px")],
    }[name]
    for j, (key, val) in enumerate(metrics):
        line = y + 60 + j * ((ch - 70) // len(metrics))
        draw.line((x+24, line, w-pad-25, line), fill="#374756")
        draw.text((x+24, line+20), key, fill=MUTED, font=sub, anchor="lm")
        draw.text((w-pad-25, line+20), val, fill=INK, font=font(16, True), anchor="rm")

    draw.rectangle((pad, y_plot, w-pad-1, y_plot+166), fill=PANEL)
    draw.text((pad+22, y_plot+21), "腰部位移    /    px    向下为正", fill=INK, font=sub, anchor="lm")
    draw.text((w-pad-22, y_plot+21), "橙色底线表示整掌支撑", fill=MUTED, font=small, anchor="rm")
    ds = [round(r["dy"], 2) for r in rows]
    step = (w - pad*2 - 54) / count
    points = [(pad+27+(i+.5)*step, y_plot+69+51*(d-min(ds))/(max(ds)-min(ds)))
              for i, d in enumerate(ds)]
    for i, (xp, yp) in enumerate(points):
        draw.line((xp, y_plot+47, xp, y_plot+130), fill="#364655")
        draw.text((xp, y_plot+151), f"{i+1:02}", font=fixed, fill=MUTED, anchor="mm")
        if any(contact(rows[i])):
            draw.rectangle((xp-step/2, y_plot+133, xp+step/2, y_plot+137), fill=ACCENT)
    draw.line(points, width=2, fill=ACCENT)
    highlight = (1, 4, 6, 9, 13, 16, 20, 21, 22, 23, 24, 27, 30, 33) if name == JUMP else (
        1, 3, 4, 6, 8, 10, 13, 14, 15, 17, 19, 21)
    for i, (xp, yp) in enumerate(points):
        draw.ellipse((xp-3, yp-3, xp+3, yp+3), fill=INK)
        if i+1 in highlight:
            draw.text((xp, yp-14), number(ds[i]), fill=INK, font=fixed, anchor="mm")
    out.save(path)


def player_track(clip, rows):
    """Pack the actual XFL draw order and game-space matrices for the viewer."""
    master = (-M, 0, 0, M, rig.MASTER_TX, -rig.GROUND_CLIP_Y * M)
    symbols = {**view.SYMBOL_TO_SVG, "Symbol 127": "s127"}
    frames = []
    for i, row in enumerate(rows):
        draw = clip.eval_frame(i)
        ids = [symbols[sym] for _, sym, _, _ in draw]
        if i == 0:
            initial = ids
        if initial != ids:
            raise ValueError("Layer order changed during playback")
        n, b = contact(row)
        tag = "双脚支撑" if n and b else "近脚支撑" if n else "远脚支撑" if b else "离地"
        label = next((v for k, v in reversed(list(clip.labels.items())) if k <= i), "")
        frames.append(dict(y=round(row["dy"], 2) or 0, support=tag, label=label,
                           tilt=round(joints(row["mats"])["total"], 2),
                           m=[[round(x, 7) for x in view.mat_mul(master, m)] for _, _, _, m in draw]))
    return dict(symbols=initial, frames=frames)


def make_player(tracks):
    # Inline both skin libraries for offline playback without local-file fetch.
    panels = []
    for skin in SKINS:
        defs = []
        for stem in sorted({s for track in tracks.values() for s in track["symbols"]}):
            art = (view.WEAPON_PROPS["Symbol 127"] if stem == "s127" else
                   view.load_svg_inner(BASE / "skins" / skin / (stem+".svg")))
            # These vectors have no external references. Remove repeated author
            # IDs so each <use> points at exactly one library symbol.
            art = re.sub(r'\s+id="[^"]*"', "", art)
            defs.append(f'<g id="{skin}-{stem}">{art}</g>')
        panels.append(f'''<section><h2>{skin}</h2>
        <svg class="stage" data-skin="{skin}" data-sole="{7.95 if skin == SKINS[0] else 8.55}"
             xmlns="http://www.w3.org/2000/svg" role="img" aria-label="{skin}">
        <defs>{"".join(defs)}</defs>
        <rect x="-150" y="0" width="350" height="35" fill="#253341"/>
        <path d="M-150 0H200" stroke="#899bac" stroke-width=".55"/>
        <ellipse cx="10" cy=".4" rx="54" ry="2.4" opacity=".36" fill="#08131e"/>
        <g class="body"/><path class="guide" stroke="#87e3ed" opacity=".8"
             stroke-width=".5" stroke-dasharray="2 2" fill="none"/></svg></section>''')
    html = PLAYER.replace("@@PANELS@@", "".join(panels)).replace(
        "@@DATA@@", json.dumps(tracks, separators=(",", ":"), ensure_ascii=False))
    (PREV / "R02_审片.html").write_text(html, encoding="utf-8", newline="\n")


PLAYER = r'''<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>R02 · 移动与重量感</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#0e151d;color:#e9eef5;font:15px "Microsoft YaHei",sans-serif}
main{margin:auto;max-width:1160px;padding:20px}header,nav,.tools,.status{display:flex;gap:9px;align-items:center;flex-wrap:wrap}
header{justify-content:space-between;margin-bottom:16px}h1{font-size:22px;margin:0}b{color:#ffb355}small,label{color:#adbdca}
button,select{color:inherit;background:#202f3d;border:1px solid #35485a;border-radius:5px;padding:8px 16px;font:inherit;cursor:pointer}
button:hover{border-color:#ffb355}button[aria-pressed=true],#play{background:#ffb355;color:#152330;font-weight:700;border-color:transparent}
article{display:grid;grid-template-columns:1fr 1fr;gap:8px}section{min-width:0;background:#1f2c39}
h2{font:600 14px Consolas,monospace;letter-spacing:1px;color:#a4dce3;margin:0;padding:10px 16px}
.stage{display:block;width:100%;height:clamp(260px,53vh,550px);background:#38495a}
.status{margin:15px 0;gap:22px;font-variant-numeric:tabular-nums}#frame{font:700 20px Consolas,monospace;color:#ffb355}
#strip{display:flex;gap:3px;margin-bottom:18px}#strip button{flex:1;min-width:0;padding:9px 0;border-radius:2px;
font:14px Consolas,monospace;border:0;border-bottom:3px solid #63839e}#strip button.stance{border-color:#ffb355}
#strip button[aria-pressed=true]{border-color:white}label{margin-left:auto}input{accent-color:#ffb355}
footer{margin-top:14px;color:#9ab0c2;font-size:13px;line-height:1.8}
@media(max-width:760px){main{padding:10px}.stage{height:46vw}#strip{display:grid;grid-template-columns:repeat(11,1fr)}
.status{gap:9px;font-size:13px}button,select{padding:7px 10px}label{margin:0}h1{font-size:18px}}
</style>
<main><header><h1><b>R02</b>　移动与重量感　<small>30 FPS</small></h1><nav></nav></header>
<article>@@PANELS@@</article>
<div class="status"><span id="frame"></span><span id="phase"></span><span id="dy"></span><span id="lean"></span></div>
<div id="strip" aria-label="按帧定位"></div>
<div class="tools">
<button id="play">暂停</button><button id="back">← 上一帧</button><button id="next">下一帧 →</button>
<select id="speed" aria-label="速度"><option value="1">1×</option><option value="0.5">0.5×</option><option value="0.25">0.25×</option></select>
<label><input type="checkbox" id="guides"> 首帧视线</label></div>
<footer>橙色底线表示钢靴支撑。点击帧号停在该帧，空格切换播放和暂停，左右方向键逐帧查看。重装跳在此循环供复看。</footer>
</main>
<script>
const takes=@@DATA@@;
const $=s=>document.querySelector(s), stages=[...document.querySelectorAll('.stage')];
let take, index=0, playing=true, t0, base, speed=1;
const num=n=>String(n).padStart(2,'0');
function show(i){
  index=i;
  const f=take.frames[i];
  for(const svg of stages){
    const list=svg.querySelector('.body').children;
    f.m.forEach((m,k)=>list[k].setAttribute('transform','matrix('+m.join(' ')+')'));
  }
  $('#frame').textContent='F'+num(i+1)+' / '+take.frames.length;
  $('#phase').textContent=[f.label,f.support].filter(Boolean).join(' · ');
  $('#dy').textContent='腰部 '+(f.y>0?'+':'')+f.y+' px';
  $('#lean').textContent='前倾 '+f.tilt+'°';
  [...$('#strip').children].forEach((b,j)=>b.setAttribute('aria-pressed',j===i));
}
function reset(){base=index;t0=performance.now();$('#play').textContent=playing?'暂停':'播放'}
function seek(i){playing=false;show((i+take.frames.length)%take.frames.length);reset()}
function button(parent,name,action){
  const b=document.createElement('button');b.textContent=name;b.onclick=action;$(parent).append(b);return b;
}
function choose(name){
  take=takes[name];
  for(const b of $('nav').children)b.setAttribute('aria-pressed',b.textContent===name);
  for(const svg of stages){
    svg.setAttribute('viewBox',name==='重装跳'?'-108 -237 248 253':name==='长枪跑'?'-94 -196 232 212':'-106 -196 232 212');
    const group=svg.querySelector('.body');
    group.setAttribute('transform','translate(0 '+(-svg.dataset.sole)+')');
    group.innerHTML=take.symbols.map(s=>'<use href="#'+svg.dataset.skin+'-'+s+'"></use>').join('');
    const m=take.frames[0].m[take.symbols.indexOf('s010')];
    const [ex,ey]=svg.dataset.skin==='t600_iron'?[20.15,34.5]:[20.9,32.1];
    svg.querySelector('.guide').setAttribute('d','M-150 '+(m[1]*ex+m[3]*ey+m[5]-svg.dataset.sole)+'H200');
  }
  $('#strip').replaceChildren();
  take.frames.forEach((f,j)=>{
    const b=button('#strip',num(j+1),()=>seek(j));
    b.title='F'+num(j+1)+' · '+f.support+' · '+f.y+' px';
    b.classList.toggle('stance',f.support!=='离地');
  });
  show(0);reset();
}
for(const name of Object.keys(takes))button('nav',name,()=>choose(name));
$('#play').onclick=()=>{playing=!playing;reset()};
$('#next').onclick=()=>seek(index+1);$('#back').onclick=()=>seek(index-1);
$('#speed').onchange=e=>{speed=Number(e.target.value);e.target.blur();reset()};
$('#guides').onchange=()=>stages.forEach(s=>s.querySelector('.guide').style.display=$('#guides').checked?'':'none');
document.addEventListener('keydown',e=>{
  if(e.target.matches('select')||e.altKey||e.ctrlKey||e.metaKey)return;
  if(e.target.matches('input')&&e.code==='Space')return;
  if(e.code==='Space')$('#play').click();
  else if(e.code==='ArrowRight')seek(index+1);
  else if(e.code==='ArrowLeft')seek(index-1);
  else return;
  e.preventDefault();
});
function tick(now){
  if(playing){
    const i=(base+Math.floor(Math.max(0,now-t0)*30*speed/1000))%take.frames.length;
    if(i!==index)show(i);
  }
  requestAnimationFrame(tick);
}
choose('空手跑');$('#guides').onchange();requestAnimationFrame(tick);
</script></html>'''


def render_and_check(clip, skin, rows, report):
    stem = clip.xml_path.stem
    sheet = PREV / f"{stem}_{skin}_sheet.png"
    gif = PREV / f"{stem}_{skin}.gif"
    images = svg_stills(clip, skin)
    save_sheet(images, sheet, clip, skin, rows, report)
    save_gif(images, gif)
    delays, fingerprints, errors = [], [], []
    with Image.open(sheet) as png:
        png.verify()
    with Image.open(gif) as anim:
        for i in range(anim.n_frames):
            anim.seek(i)
            delays.append(anim.info["duration"])
            rgb = anim.convert("RGB")
            fingerprints.append(hashlib.sha256(rgb.tobytes()).digest())
            if skin == "t600_iron" and not any(r > 150 and g < 65 and b < 65
                                               for _, (r, g, b) in rgb.getcolors(256)):
                errors.append(f"{gif.name} F{i+1} lost red eye highlights")
    if delays != gif_delays(len(rows)):
        errors.append(f"Timing mismatch in {gif.name}")
    if stem == JUMP:
        if any(fingerprints[i] != fingerprints[21] for i in (23, 24, 25, 26)):
            errors.append(f"Unstable landing hold in {gif.name}")
        if fingerprints[22] == fingerprints[21] or fingerprints[-1] != fingerprints[-2]:
            errors.append(f"Shudder or end lock missing from {gif.name}")
    elif len(set(fingerprints)) != 22:
        errors.append(f"Repeated pose in {gif.name}")
    return dict(skin=skin, sheet_png=sheet.relative_to(BASE).as_posix(),
                gif=gif.relative_to(BASE).as_posix(), frames=len(delays),
                duration_ms=sum(delays), frame_delays_ms=delays, ok=not errors, warnings=errors)


def main():
    OUT.mkdir(exist_ok=True)
    PREV.mkdir(exist_ok=True)
    reports, tracks = [], {}
    for name in (BARE, LONG, JUMP):
        clip = export(name, keys(name))
        rows = read_tracks(clip)
        report = audit_clip(clip, rows)
        tracks[name] = player_track(clip, rows)
        report["previews"] = [render_and_check(clip, s, rows, report) for s in SKINS]
        for item in report["previews"]:
            report["warnings"].extend(item["warnings"])
        report["ok"] = not report["warnings"]
        print(name, clip.total_frames, "frames", "PASS" if report["ok"] else report["warnings"], flush=True)
        reports.append(report)
    make_player(tracks)
    warnings = [r["file"] + " " + w for r in reports for w in r["warnings"]]
    result = dict(ok=not warnings, warnings=warnings, fps=FPS, clips=reports,
                  angle_jumps_over_120=[j for r in reports for j in r["angle_jumps_over_120"]],
                  determinant_flips=[j for r in reports for j in r["determinant_flips"]],
                  player="previews/R02_审片.html", support_socket_s123=SOLE,
                  ground_clip_y=rig.GROUND_CLIP_Y, boot_flat_rotation_deg=FLAT,
                  run_support_speed_px_per_frame=7.5)
    (BASE / "audit_report.json").write_text(
        json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    if warnings:
        raise SystemExit("Audit failed")


if __name__ == "__main__":
    main()
