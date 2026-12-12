"""R02 重型近战. Run with Python 3 + Pillow, Node/sharp and the supplied workbench."""
from __future__ import annotations

import base64
import hashlib
import io
import json
import math
import pathlib
import tempfile
import xml.dom.minidom as dom
from dataclasses import asdict, dataclass, replace
from functools import lru_cache

from PIL import Image, ImageDraw, ImageFont

from workbench import xfl_rig as rig, xfl_render as render


BASE = pathlib.Path(__file__).resolve().parent
OUT, PRE, REF = BASE / "output", BASE / "previews", BASE / "reference_xfl"
SKINS = ("t600_iron", "city_boss")
POOL = "重型近战"
SEGMENTS = (("a0_直线液压重拳", 2, 31), ("a1_沉肩碾撞反手横扫", 32, 62),
            ("a2_双拳液压断头砸", 63, 94))
CLIPS = ((POOL, 1, 94),) + SEGMENTS
DISPATCH = rig.ATTACK_MOVE_INIT_AS2 + '\ngotoAndPlay("a" + random(3));'
DONE = "_parent.动画完毕();"
MOVES = (rig.MoveEvent(10, 6, 20), rig.MoveEvent(39, 12, 32), rig.MoveEvent(74, 5, 16))
HITS = (rig.HitboxEvent(12, 3, 78, -108, .68, .48, knockdown=5),
        rig.HitboxEvent(40, 2, 58, -106, .62, .72, knockdown=4),
        rig.HitboxEvent(48, 3, 76, -102, .76, .52, knockdown=6),
        rig.HitboxEvent(76, 3, 72, -68, .88, .76, knockdown=8))


@dataclass(frozen=True)
class Stance:
    # All lengths here are in game pixels. The two hand targets are grip centres.
    body: tuple = (0, 4, 2, 0, 0)  # dx, dy, pelvis, spine, chest
    near: tuple = (36, -102)
    far: tuple = (44, -90)
    shoulders: tuple = (0, 0)  # projection along the two chest sockets
    wrists: tuple = (24, 24)  # deviation from a straight wrist-to-grip line
    feet: tuple = (39, -16)
    drop: tuple = (0, 0)  # vertical travel of the shoulder carriage

    def pose(self):
        dx, dy, p, s, c = self.body
        return rig.Pose(root_dx=dx, root_dy=dy, pelvis_pitch=p, spine_pitch=s,
                        chest_pitch=c, head_pitch=-(p + s + c) - 7,
                        near_hand_ik=self.near, far_hand_ik=self.far,
                        near_foot_ik=(self.feet[0], 0), far_foot_ik=(self.feet[1], 0))


def score():
    """One-based director's frames. Only explicit straight strokes between stops."""
    idle = Stance()
    cock = Stance(near=(4, -104), feet=(45, -16))
    punch = Stance((9, 4, 4, 1, 1), (84, -108), (41, -90), (.62, -.38),
                   (39, 24), feet=cock.feet, drop=(6.75, 0))
    brace = Stance((1, 8, 5, 1, 1), (39, -124), (40, -97), (.49, -.26))
    ram = Stance((18, 8, 8, 2, 2), (63, -124), (49, -93), (.75, -.66))
    draw = Stance((13, 8, 8, 2, 2), (34, -102), (42, -91), (.09, -.17))
    sweep = Stance((14, 8, 8, 2, 2), (83, -102), (43, -91), (.62, -.25), (16, 24))
    high = Stance((10.5, 4, 2, 1, -4), (57, -180), (71, -177), (.77, 0))
    crush = Stance((12, 18, 10, 2, 2), (57, -66), (71, -68), (.45, -.2))
    keys = {
        1: idle, 2: idle,
        # Advance the lead boot once, keep the trailing boot loaded.
        3: replace(idle, near=(36-32/6, -102-2/6), feet=(42, -16)),
        4: replace(idle, near=(36-64/6, -102-4/6), feet=cock.feet),
        8: cock, 9: cock,
        10: replace(cock, near=(4, -108)),
        11: Stance((4.5, 4, 3, .5, .5), (44, -108), (42.5, -90),
                   (.15, -.19), (16, 24), feet=cock.feet, drop=(3.375, 0)),
        12: punch, 13: replace(punch, near=(82, -108)),
        14: replace(punch, near=(83.5, -108)), 16: replace(punch, near=(83.5, -108)),
        28: replace(idle, feet=cock.feet), 30: idle, 31: idle,
        # The shoulder shield and the sweep have separate, short pressure strokes.
        32: idle, 36: brace, 38: brace, 40: ram, 42: ram,
        46: draw, 47: draw,
        48: Stance((13.5, 8, 8, 2, 2), (61, -102), (42.5, -91),
                   (.42, -.22), (20, 24)),
        49: sweep, 50: replace(sweep, near=(81.5, -102)),
        51: replace(sweep, near=(82.5, -102)), 53: replace(sweep, near=(82.5, -102)),
        60: idle, 62: idle,
        # Paired vertical rails. Break the lock on 74, take the last 2 px on 78.
        63: idle, 71: high, 73: high,
        74: Stance((11, 5, 3, 1, -2), (57, -168), (71, -170), (.65, -.08)),
        75: Stance((11.5, 9, 5, 2, 0), (57, -131), (71, -133), (.45, -.20)),
        76: Stance((12, 14, 8, 2, 1), (57, -94), (71, -96), (.34, -.25)),
        77: replace(crush, near=(57, -68), far=(71, -70)),
        78: crush, 79: replace(crush, near=(57, -64.5), far=(71, -66.5)),
        80: crush, 83: crush, 93: idle, 94: idle,
    }
    result = dict(keys)
    stops = sorted(keys)
    for start, end in zip(stops, stops[1:]):
        a, b = keys[start], keys[end]
        for f in range(start + 1, end):
            t = (f - start) / (end - start)
            result[f] = Stance(**{
                key: tuple(x + (y-x)*t for x, y in zip(getattr(a, key), getattr(b, key)))
                for key in vars(a)
            })
    return result


def grip_solution(side, chest, stance, f):
    """Solve the projected shoulder, elbow and grip without lengthening any part.

    The workbench's hand IK stops at the wrist. Fold the wrist-to-grip vector
    into the second link, solve for that endpoint, then unroll the fixed wrist
    angle. Shoulder travel follows the chest plane. At full extension the
    elbow stays straight through the single-frame horizontal recoil.
    """
    near = side == 0
    l1, l2, wrist_local, grip_local = (
        (rig.LEN_N_UA, rig.LEN_N_FA, rig.LOC_N_HD_WR, rig.LOC_N_HD_GRIP) if near else
        (rig.LEN_F_UA, rig.LEN_F_FA, rig.LOC_F_HD_WR, rig.LOC_F_HD_GRIP))
    hand_len, grip_angle = rig._bone_vec(wrist_local, grip_local)
    fa0 = rig.ANG0_N_FA if near else rig.ANG0_F_FA
    tilt = stance.wrists[side]
    combined = l2 + hand_len * complex(math.cos(math.radians(tilt)), math.sin(math.radians(tilt)))
    fore = abs(combined)
    flex = math.degrees(math.atan2(combined.imag, combined.real))
    wrist = fa0 - grip_angle + tilt
    n, b = [rig._xf(chest, *loc) for loc in (rig.LOC_CHEST_NEAR_SH, rig.LOC_CHEST_FAR_SH)]
    base = (n, b)[side]
    offset = tuple((b[i]-n[i])*stance.shoulders[side] for i in (0, 1))
    offset = (offset[0], offset[1] + stance.drop[side] / rig.MASTER_SCALE)
    if f == 79:
        offset = (offset[0], offset[1] + 1.5 / rig.MASTER_SCALE)
    if near and 49 <= f <= 53:
        offset = (offset[0] + (83 - stance.near[0]) / rig.MASTER_SCALE, offset[1])
    sh = tuple(base[i] + offset[i] for i in (0, 1))
    target = rig.game_to_clip(*(stance.near, stance.far)[side])
    if near and 12 <= f <= 16:
        # A straight elbow and a fixed wrist define a rigid assembly.
        extent = abs(l1 + combined)
        sh = (target[0] + math.sqrt(extent**2 - (target[1]-sh[1])**2), sh[1])
        offset = (sh[0]-base[0], sh[1]-base[1])
        a1 = rig._aim_deg(sh, target) - math.degrees(math.atan2(combined.imag, l1+combined.real))
        return (a1 - 90, 0, wrist), offset
    d = math.dist(sh, target)
    if not abs(l1-fore)+1.5 <= d <= .998*(l1+fore):
        raise ValueError(f"F{f} arm {side} grip distance {d:.3f}, max {.998*(l1+fore):.3f}")
    a, b, _ = rig.solve_2bone_ik(sh, target, l1, fore, bend_sign=-1)
    return (a-90, (b-flex-a) % 360, wrist), offset


def solve(f, stance):
    p = stance.pose()
    chest = rig.evaluate_pose(p)["胸"][1]
    (ns, ne, nw), dn = grip_solution(0, chest, stance, f)
    (fs, fe, fw), df = grip_solution(1, chest, stance, f)
    return replace(p, near_hand_ik=None, far_hand_ik=None,
                   near_shoulder=ns, near_elbow=ne, near_wrist=nw,
                   far_shoulder=fs, far_elbow=fe, far_wrist=fw), {"主": dn, "副": df}


def knuckle_plate(hand):
    """Fixed local armour over Symbol 128's open fingers, using the skin's own cuff."""
    wx, wy = rig._xf(hand, *rig.LOC_N_HD_WR)
    turn = math.degrees(math.atan2(hand[1], hand[0])) - 84
    centre = rig._xf(rig._rot_mat(1, 1, turn, wx, wy), -10.25, -.65)
    return rig._place_by_socket(*centre, 10, 34, turn+272, rig.S*1.30, rig.S*.37)


def align_rod(m):
    # The rig's nominal Symbol 88 runs down local Y. Both supplied skins draw
    # its pins along a diagonal. Retain the pelvis pin, target and rigid scale.
    top = rig._xf(m, *rig.LOC_ROD_TOP)
    tip = rig._xf(m, *rig.LOC_ROD_BOT)
    angle = rig._aim_deg(top, tip) - rig._aim_deg(ROD_HEAD, ROD_TIP)
    return rig._place_by_socket(*top, *ROD_HEAD, angle)


def transform_part(inst, operation):
    m = inst.getElementsByTagName("Matrix")[0]
    attrs = ("a","b","c","d","tx","ty")
    original = tuple(float(m.getAttribute(k)) for k in attrs)
    for k, value in zip(attrs, operation(original)):
        m.setAttribute(k, f"{value:.7f}")


def export(name, first, last, poses):
    is_pool = first == 1
    keys, offsets = [], {}
    for f in range(first, last+1):
        pose, offsets[f-first] = solve(f, poses[f])
        label = next((title[:2] for title, lo, _ in SEGMENTS if f == lo), "")
        script = DONE if any(f == hi for _, _, hi in SEGMENTS) else ""
        keys.append(rig.Keyframe(f-first+1, pose, tween=False, label=label, script=script))

    def local(events):
        return [replace(e, frame=e.frame-first+1) for e in events if first <= e.frame <= last]

    path = (OUT if is_pool else OUT/"segments") / (name + ".xml")
    rig.export_xfl_clip(name, keys, path, total_frames=last-first+1,
                        hitboxes=local(HITS), moves=local(MOVES),
                        init_script=DISPATCH if is_pool else rig.ATTACK_MOVE_INIT_AS2)
    # Translate each arm assembly as a whole. Preserve the graphic type of
    # native parts and the MovieClip event instances, including their CDATA.
    doc = dom.parse(str(path))
    for layer in doc.getElementsByTagName("DOMLayer"):
        lname = layer.getAttribute("name")
        for frame in layer.getElementsByTagName("DOMFrame"):
            if frame.hasAttribute("name"):
                frame.setAttribute("labelType", "name")
            for inst in frame.getElementsByTagName("DOMSymbolInstance"):
                if inst.getAttribute("libraryItemName") == "Symbol 195":
                    hit = next(h for h in HITS if h.frame == first+int(frame.getAttribute("index")))
                    m = inst.getElementsByTagName("Matrix")[0]
                    for axis, v in zip(("tx", "ty"), rig.game_to_clip(hit.gx, hit.gy)):
                        m.setAttribute(axis, f"{v:.7f}")
                if inst.getAttribute("libraryItemName") not in render.SYMBOL_TO_SVG:
                    continue
                inst.setAttribute("symbolType", "graphic")
                inst.setAttribute("loop", "loop")
                if lname in SOLES:
                    m = inst.getElementsByTagName("Matrix")[0]
                    m.setAttribute("ty", f"{rig.GROUND_CLIP_Y - rig.S*SOLES[lname][1]:.7f}")
                if lname.endswith("腿连杆"):
                    transform_part(inst, align_rod)
                if lname[:1] in ("主", "副"):
                    m = inst.getElementsByTagName("Matrix")[0]
                    delta = offsets[int(frame.getAttribute("index"))][lname[0]]
                    for attr, diff in zip(("tx", "ty"), delta):
                        m.setAttribute(attr, f"{float(m.getAttribute(attr))+diff:.5f}")
        if lname in ("主手", "副手"):
            plate = layer.cloneNode(True)
            plate.setAttribute("name", lname[0] + "拳甲")
            for inst in plate.getElementsByTagName("DOMSymbolInstance"):
                inst.setAttribute("libraryItemName", "Symbol 6")
                transform_part(inst, knuckle_plate)
            layer.parentNode.insertBefore(plate, layer)
            layer.parentNode.insertBefore(doc.createTextNode("\n        "), layer)
    path.write_bytes(doc.documentElement.toxml(encoding="utf-8") + b"\n")
    doc.unlink()
    return render.XFLClip(path, REF)


HOLDS = ((8, 9), (14, 16), (30, 31), (36, 38), (40, 42), (46, 47),
         (51, 53), (60, 62), (71, 73), (80, 83), (93, 94))
SOLES = {"近脚": rig.LOC_N_FT_SOLE, "远脚": rig.LOC_F_FT_SOLE}
GRIPS = {"主手": rig.LOC_N_HD_GRIP, "副手": rig.LOC_F_HD_GRIP}
ROD_HEAD, ROD_TIP = (4, 3), (34, 99)
NS = render.NS


def require(condition, what):
    if not condition:
        raise ValueError(what)


def relative(path):
    return path.relative_to(BASE).as_posix()


def point(matrices, layer, local):
    return rig.clip_to_game(*rig._xf(matrices[layer], *local))


def check_events(clip, start, end):
    labels = {a-start: n[:2] for n, a, _ in SEGMENTS if start <= a <= end}
    scripts = {0: [DISPATCH if start == 1 else rig.ATTACK_MOVE_INIT_AS2]}
    scripts.update({b-start: [DONE] for _, _, b in SEGMENTS if start <= b <= end})
    require(clip.labels == labels and clip.scripts == scripts, f"{clip.name} AS2 or labels")
    actual_moves, actual_hits = [], []
    for layer in clip.layers:
        cursor = 0
        for frame in layer.findall("x:frames/x:DOMFrame", NS):
            dur = int(frame.get("duration", 1))
            require(cursor == int(frame.get("index")) and dur > 0 and not frame.get("tweenType"),
                    f"{clip.name} unexpected tween or gap at {cursor+1}")
            f = start + cursor
            cursor += dur
            for inst in frame.findall("x:elements/x:DOMSymbolInstance", NS):
                sym = inst.get("libraryItemName")
                code = inst.findtext("x:Actionscript/x:script", "", NS)
                if sym == "Symbol 19":
                    mv = next(m for m in MOVES if m.frame == f)
                    require(dur == 1 and "onClipEvent(load)" in code and
                            f"_parent.攻击时移动({mv.slow_speed},{mv.fast_speed});" in code, f"Move F{f}")
                    actual_moves.append(f)
                elif sym == "Symbol 195":
                    hb = next(h for h in HITS if h.frame == f)
                    a, b, c, d, tx, ty = render.parse_matrix(inst)
                    require(dur == hb.duration and (a,b,c,d) == (hb.scale_x,0,0,hb.scale_y) and
                            math.dist(rig.clip_to_game(tx, ty), (hb.gx, hb.gy)) < .0001 and
                            inst.get("name") == "攻击点" and "onClipEvent(load)" in code and
                            f"击倒率 = {hb.knockdown};" in code and hb.damage_expr in code and
                            code.count("_root.子弹区域shoot(") == 1, f"Hit F{f}")
                    actual_hits.append(f)
                else:
                    require(sym in render.SYMBOL_TO_SVG and not code, f"Unexpected part {sym}")
        require(cursor == end-start+1, f"{clip.name} truncated layer")
    require(actual_moves == [m.frame for m in MOVES if start <= m.frame <= end], "Move count")
    require(actual_hits == [h.frame for h in HITS if start <= h.frame <= end], "Hit count")


def audit(clip, start, end, poses, pool):
    report = clip.audit()
    require(report["ok"] and clip.total_frames == end-start+1, str(report))
    check_events(clip, start, end)
    prev, samples, frames = {}, [], {}
    max_jump, max_error, max_sole, min_det = 0, 0, 0, math.inf
    worst = None
    for f in range(start, end+1):
        draw = clip.eval_frame(f-start)
        require(draw == pool.eval_frame(f-1), f"Segment mismatch F{f}")
        mats = {l: m for l, sym, _, m in draw if sym in render.SYMBOL_TO_SVG}
        frames[f] = mats
        require(len(mats) == 20, f"Part count F{f}")
        for layer, _, _, m in draw:
            sx, sy, rot, _, _, det = render.decompose_2d(m)
            require(det > 0 and all(map(math.isfinite, m)), f"Orientation F{f} {layer}")
            min_det = min(min_det, det)
            if layer in mats:
                scales = (rig.S*1.30, rig.S*.37) if layer.endswith("拳甲") else (rig.S,rig.S)
                require(math.dist((sx,sy), scales) < .000002 and abs(m[0]*m[2]+m[1]*m[3]) < 1.e-6,
                        f"Scale or skew F{f} {layer}")
            if layer in prev:
                jump = abs(math.degrees(math.remainder(rot-prev[layer], 2*math.pi)))
                if jump > max_jump:
                    max_jump, worst = jump, [layer, f-1, f]
                require(jump <= 120, f"Rotation F{f} {layer}")
            prev[layer] = rot
        p = poses[f]
        pp = -math.degrees(prev["胯"])
        sp = -math.degrees(prev["腹"]) - 3.1 - pp
        total = -math.degrees(prev["胸"]) - 6.6
        cp = total-pp-sp
        dx, dy = (x-y for x,y in zip(point(mats,"胯",rig.LOC_PELVIS_WAIST),
                                      rig.clip_to_game(*rig._W_WAIST)))
        require(math.dist((dx, dy, pp, sp, cp), p.body) < .001 and
                -6.001 <= pp <= 12.001 and -5.001 <= sp <= 6.001 and -5.001 <= cp <= 6.001
                and total <= 16.001 and -.001 <= dy <= 18.001 and
                abs(math.degrees(prev["头"]) - .4) < .001, f"Posture F{f}")
        for i,(layer,sole) in enumerate(SOLES.items()):
            fy = rig._xf(mats[layer], *sole)[1]
            max_sole = max(max_sole, abs(fy-rig.GROUND_CLIP_Y))
            require(math.dist(point(mats,layer,sole), (p.feet[i],0)) < .001 and prev[layer] == 0,
                    f"Plant F{f} {layer}")
        for side, anchor, hip, knee in (
            ("近",rig.LOC_PELVIS_NEAR_ROD,rig.LOC_N_TH_HIP,rig.LOC_N_TH_KN),
            ("远",rig.LOC_PELVIS_FAR_ROD,rig.LOC_F_TH_HIP,rig.LOC_F_TH_KN)
        ):
            pin = point(mats,side+"腿连杆",ROD_HEAD)
            tip = point(mats,side+"腿连杆",ROD_TIP)
            a,b = (point(mats,side+"大腿",q) for q in (hip,knee))
            axis = tuple(.15*x+.85*y for x,y in zip(a,b))
            require(math.dist(pin, point(mats,"胯",anchor)) < .001 and
                    abs(rig._aim_deg(pin,tip)-rig._aim_deg(pin,axis)) < .001, f"Rod F{f} {side}")
        grips = [point(mats, l, loc) for l,loc in GRIPS.items()]
        for g, target in zip(grips, (p.near,p.far)):
            max_error = max(max_error, math.dist(g,target))
        require(max_error < .001, f"Grip F{f}")
        for hand in GRIPS:
            require(math.dist(knuckle_plate(mats[hand]), mats[hand[0]+"拳甲"]) < .0001,
                    f"Loose plate F{f}")
        hb = next((e for e in HITS if e.frame <= f < e.frame+e.duration), None)
        if hb:
            for g in grips[:2 if hb.frame == 76 else 1]:
                require(abs(g[0]-hb.gx) <= hb.scale_x*50*rig.MASTER_SCALE and
                        abs(g[1]-hb.gy) <= hb.scale_y*50*rig.MASTER_SCALE, f"Hit coverage F{f}")
        samples.append([f] + [round(x,3) for x in
                        (dx,dy,pp,sp,cp,total,*grips[0],*grips[1])])
    holds = [(a,b) for a,b in HOLDS if start <= a <= b <= end]
    for a,b in holds:
        require(all(frames[i] == frames[a] for i in range(a+1,b+1)), f"Hold F{a}..{b}")
    for lo, hi in ((12,16), (49,53), (78,83)):
        if start <= lo <= hi <= end:
            for i in range(lo+1,hi+1):
                for l,m in frames[lo].items():
                    check = 4 if l[0] == "主" or (lo == 78 and l[0] == "副") else 6
                    require(m[:check] == frames[i][l][:check], f"Unwanted recoil rotation F{i} {l}")
    report.update(path=relative(clip.xml_path), pool_range=[start,end],
                  move_frames=[m.frame-start+1 for m in MOVES if start <= m.frame <= end],
                  determinant_flips=[], min_determinant=round(min_det,6), motion_tweens=0,
                  max_frame_rotation_deg=round(max_jump,3), max_rotation_layer_pool_frames=worst,
                  max_grip_error_px=round(max_error,6), max_sole_error_px=round(max_sole,6),
                  fixed_pose_pool_frames=holds, max_torso_pitch_deg=max(a[6] for a in samples),
                  max_root_dy_px=max(a[2] for a in samples))
    return report, samples


# Review graphics. All timings, part matrices and box positions come from the
# exported XFL. The neutral floor and labels are confined to the review media.
PHASES = {
    1: "分派", 2: "蓄膛", 8: "锁压", 10: "推进", 11: "出拳", 12: "贯入",
    13: "反震", 14: "硬停", 17: "回收", 28: "收步", 30: "归位",
    32: "沉肩", 36: "锁甲", 39: "平推", 40: "肩撞", 42: "硬停", 43: "收肘",
    46: "锁压", 48: "横扫", 49: "贯入", 50: "反震", 51: "硬停", 54: "回架", 60: "归位",
    63: "举臂", 71: "顶锁", 74: "下砸", 76: "砸击", 78: "砸底", 79: "微震",
    80: "死锁", 84: "直立", 93: "归位",
}
TITLES = ("重型近战", "直线液压重拳", "沉肩碾撞 · 反手横扫", "双拳液压断头砸")
INK, MUTED, GOLD, RED, ICE = "#eff4fa", "#98adbf", "#ffbd62", "#ff6357", "#71d9d5"
PAPER, BAR, GUTTER = "#101720", "#151f2b", "#0b1119"
W, H, Z = 600, 648, 3
OX, OY = 74*Z, 194*Z
MASTER = (-rig.MASTER_SCALE, 0, 0, rig.MASTER_SCALE, rig.MASTER_TX, rig.MASTER_TY)
VIEW = render.mat_mul((Z, 0, 0, Z, OX, OY), MASTER)


def phase(f):
    return PHASES[max(i for i in PHASES if i <= f)]


def action(f):
    return next((n[:2] for n,a,b in SEGMENTS if a <= f <= b), "IN")


def badge(f):
    if any(h.frame <= f < h.frame+h.duration for h in HITS):
        return "HIT", RED
    if any(f == m.frame for m in MOVES):
        return "MOVE", GOLD
    if any(a <= f <= b for a,b in HOLDS):
        return "LOCK", ICE
    return "", MUTED


@lru_cache(None)
def font(size, mono=False):
    files = ("consolab.ttf", "consola.ttf") if mono else ("msyhbd.ttc", "msyh.ttc", "simhei.ttf")
    for name in files:
        path = pathlib.Path("C:/Windows/Fonts") / name
        if path.exists():
            return ImageFont.truetype(str(path),size)
    return ImageFont.load_default(size)


def label(d, xy, text, size, fill=INK, mono=False, anchor="lm"):
    d.text(xy, text, fill=fill, font=font(size,mono), anchor=anchor)


def review_stage(clip, i, cache):
    svg = render.build_frame_svg(clip, i, cache, width=W, height=H, bg="#25313e",
                                 origin_x=OX, origin_y=OY, zoom=Z, master=MASTER,
                                 show_guides=False, show_weapons=False)
    floor = [f'<rect x="0" y="{OY}" width="{W}" height="{H-OY}" fill="#1c2632"/>',
             f'<path d="M0 {OY}H{W}" stroke="#526479" stroke-width="2"/>',
             f'<path d="M{OX} 18 V{OY}" stroke="#394858" stroke-width="2" stroke-dasharray="6 9"/>']
    box = None
    for layer,sym,_,m in clip.eval_frame(i):
        if layer in SOLES:
            x, y = rig._xf(render.mat_mul(VIEW,m), *SOLES[layer])
            floor.append(f'<ellipse cx="{x:.2f}" cy="{y+17:.2f}" rx="39" ry="10" fill="#080c12" opacity=".78"/>')
        if sym == "Symbol 195":
            # Same 100x100 centred guide as xfl_render. A hollow centre lets
            # the reviewer see the fist on the contact frame.
            fm = render.mat_mul(VIEW, m)
            box = [round(v,3) for v in (*rig._xf(fm,50,-50), *rig._xf(fm,-50,50))]
    bg, body = svg.split("/>",1)
    return bg + "/>" + "".join(floor) + body, box


def render_skin(skin, clips):
    cache = {p.stem: render.load_svg_inner(p) for p in (BASE/"skins"/skin).glob("s*.svg")}
    require(set(render.SYMBOL_TO_SVG.values()) <= cache.keys(), f"Missing parts {skin}")
    with tempfile.TemporaryDirectory() as td:
        directory = pathlib.Path(td)
        jobs, order = {}, []
        for clip in clips:
            track = []
            for i in range(clip.total_frames):
                svg, box = review_stage(clip, i, cache)
                data = svg.encode("utf-8")
                digest = hashlib.sha256(data).hexdigest()
                if digest not in jobs:
                    src = directory/f"{len(jobs):03d}.svg"
                    src.write_bytes(data)
                    jobs[digest] = src
                track.append((digest, box))
            order.append(track)
        for (_,a,b), track in zip(CLIPS[1:],order[1:]):
            require(track == order[0][a-1:b], f"Review mismatch F{a}")
        srcs = list(jobs.values())
        render.rasterize_svgs(srcs, [p.with_suffix(".png") for p in srcs])
        images = {}
        for key,p in jobs.items():
            with Image.open(p.with_suffix(".png")) as img:
                images[key] = img.convert("RGB")
        return [images[k] for k,_ in order[0]], [b for _,b in order[0]]


def marked(img, box):
    if box is None:
        return img
    img = img.copy()
    d = ImageDraw.Draw(img,"RGBA")
    x,y,u,v = [round(n) for n in box]
    d.rectangle((x,y,u,v), fill=(255,60,54,38), outline=(255,96,81,200), width=3)
    for xx,sx in ((x,1),(u,-1)):
        for yy,sy in ((y,1),(v,-1)):
            d.line((xx+sx*19,yy,xx,yy,xx,yy+sy*19), fill="#ff7762", width=7)
    cx,cy = (x+u)//2,(y+v)//2
    d.ellipse((cx-8,cy-8,cx+8,cy+8), outline="#ff8068", width=4)
    return img


def contact_sheet(path, skin, index, frames):
    _, first, last = CLIPS[index]
    cols, rows = 8, math.ceil(len(frames)/8)
    w,h,strip = (220,238,31) if index == 0 else (300,324,37)
    pad, gap, head, bottom = 15, 3, 75, 40
    width = 2*pad + cols*(w+gap) - gap
    im = Image.new("RGB",(width,head+rows*(h+strip+gap)+bottom),GUTTER)
    d = ImageDraw.Draw(im)
    d.rectangle((0,0,width,head-6),fill=PAPER)
    d.rectangle((pad,19,pad+5,49),fill=GOLD)
    prefix = "R02" if index == 0 else f"R02   /   a{index-1}"
    label(d,(pad+20,33), prefix, 24,GOLD,True)
    label(d,(pad+(86 if not index else 195),32), TITLES[index], 27)
    label(d,(width-pad,33), f"{skin.upper()}     /     F{first:03d} - F{last:03d}     /     30 FPS",
          21,MUTED,True,"rm")
    for j,im0 in enumerate(frames):
        f = first+j
        x,y = pad+j%cols*(w+gap),head+j//cols*(h+strip+gap)
        tag,colour = badge(f)
        d.rectangle((x,y,x+w-1,y+strip-1),fill=BAR)
        d.rectangle((x,y,x+3,y+strip-1),fill=colour if tag else "#415469")
        label(d,(x+12,y+strip//2),f"F{f:03d}",18 if index else 16,INK,True)
        label(d,(x+69,y+strip//2), f"{j+1:02d}/{len(frames)}" if index else action(f),15,MUTED,True)
        label(d,(x+w-62,y+strip//2),tag,16 if index else 14,colour,True,"rm")
        label(d,(x+w-11,y+strip//2-1),phase(f),17 if index else 15,colour if tag else INK,False,"rm")
        im.paste(im0.resize((w,h),Image.Resampling.LANCZOS),(x,y+strip))
    if len(frames)%cols:
        x = pad + len(frames)%cols*(w+gap)
        y = head + (rows-1)*(h+strip+gap)
        d.rectangle((x,y,width-pad-1,y+h+strip-1), fill=PAPER)
        label(d,(x+25,y+45),"CONTACT   /   30 FPS",18,GOLD,True)
        start = y+93
        for hb in HITS:
            if first <= hb.frame <= last:
                label(d,(x+25,start),f"F{hb.frame:03d} - {hb.frame+hb.duration-1:03d}",18,RED,True)
                label(d,(x+172,start),phase(hb.frame),17)
                start += 35
        label(d,(x+25,y+h+strip-35),"SOLE Y    173.40",17,MUTED,True)
    y = im.height-bottom//2
    label(d,(pad,y-2),"F 为总池帧号",15)
    for x,tag,cn,colour in [(175,"MOVE","位移",GOLD),(320,"HIT","判定",RED),(440,"LOCK","锁止",ICE)]:
        label(d,(x,y),tag,16,colour,True)
        label(d,(x+51,y-2),cn,15,MUTED)
    label(d,(width-pad,y),f"{len(frames):02d} FRAMES   /   {len(frames)/30:.2f} S   /   FOOT Y 173.40",
          16,MUTED,True,"rm")
    im.save(path)
    with Image.open(path) as test:
        test.verify()


def gif(path, skin, index, frames):
    _, first, last = CLIPS[index]
    # GIF stores centiseconds. Quantise cumulative time so no drift builds up.
    n = len(frames)
    ticks = [round(i*100/30) for i in range(n+1)]
    delays = [(b-a)*10 for a,b in zip(ticks,ticks[1:])]
    w,h = 500,540
    images = []
    for j,im in enumerate(frames):
        f = first+j
        scene = Image.new("RGB",(w,h+86),PAPER)
        scene.paste(im.resize((w,h),Image.Resampling.LANCZOS),(0,43))
        d = ImageDraw.Draw(scene)
        label(d,(15,21),f"R02  /  {action(f)}",17,GOLD,True)
        label(d,(133,20),TITLES[index],17)
        label(d,(w-15,21),skin.upper(),15,MUTED,True,"rm")
        tag, colour = badge(f)
        y = h+64
        label(d,(15,y),f"F{f:03d}",18,INK,True)
        label(d,(79,y),f"{j+1:02d}/{n}",16,MUTED,True)
        label(d,(172,y-1),phase(f),16,colour if tag else INK)
        label(d,(230,y),tag,16,colour,True)
        label(d,(w-15,y),"30 FPS",16,MUTED,True,"rm")
        d.rectangle((0,h+82,round((j+1)*w/n)-1,h+85),fill=colour if tag else GOLD)
        images.append(scene)
    # Use a stable palette for the stationary parts throughout each GIF.
    swatches = Image.new("RGB",(5*200, math.ceil(n/5)*250),PAPER)
    for i,im in enumerate(images):
        swatches.paste(im.resize((200,250),Image.Resampling.NEAREST),(i%5*200,i//5*250))
    palette = swatches.quantize(256)
    images = [im.quantize(palette=palette,dither=Image.Dither.NONE) for im in images]
    images[0].save(path,save_all=True,append_images=images[1:],duration=delays,
                   optimize=False,loop=0,disposal=1)
    with Image.open(path) as check:
        require(check.n_frames == n, f"Missing GIF frame {path}")
        for i,ms in enumerate(delays):
            check.seek(i)
            require(check.info["duration"] == ms, f"GIF delay {path} frame {i+1}")
    return sum(delays)


def pack_frames(images):
    # Repeated lock poses share a single lossless image in the offline player.
    indices, unique, encoded = [], {}, []
    for im in images:
        if id(im) not in unique:
            stream = io.BytesIO()
            im.save(stream, format="PNG", compress_level=2)
            unique[id(im)] = len(encoded)
            encoded.append("data:image/png;base64,"+base64.b64encode(stream.getvalue()).decode("ascii"))
        indices.append(unique[id(im)])
    return dict(indices=indices, images=encoded)


def player(packs, boxes, samples):
    path = PRE/"R02_双皮肤审片.html"
    data = dict(packs=packs, boxes=boxes, samples=samples, segments=CLIPS,
                tags=[[action(f),phase(f),*badge(f)] for f in range(1,95)])
    path.write_text(PLAYER.replace("__DATA__", json.dumps(data,ensure_ascii=False)),encoding="utf-8")
    return relative(path)


PLAYER = """<!doctype html>
<html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>R02 · 重型近战双皮肤审片</title>
<style>
*{box-sizing:border-box}body{margin:0;color:#ecf1f6;background:#0b1017;font:14px 'Microsoft YaHei',sans-serif}
main{width:min(1100px,98%,max(760px,calc(185vh - 523px)));margin:auto;padding:13px 8px}
header,nav,.controls,.stats,footer,.keys{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
header{justify-content:space-between;margin:0 0 11px}h1{margin:0;font-size:22px;font-weight:650}
header small{color:#a7b9cb;font:14px Consolas,monospace}b{color:#ffbd62;font:700 20px Consolas,monospace}
button,select{color:inherit;font:inherit;cursor:pointer;background:#1a2634;border:1px solid #314152;border-radius:4px;padding:6px 12px}
button:hover,select:hover{border-color:#a7b9cb}button[aria-pressed=true],#play{color:#101821;background:#ffbd62;border-color:#ffbd62}
button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid #79dbd5}
nav label{margin-left:auto;cursor:pointer}input{accent-color:#ffbd62;cursor:pointer;vertical-align:middle}
section{display:grid;grid-template-columns:1fr 1fr;gap:3px;margin:10px 0 0;border-radius:4px;overflow:hidden}
article{position:relative;background:#25313e}canvas{display:block;width:100%;height:auto}
article span{position:absolute;top:5%;left:5%;color:#b6c7d7;font:bold clamp(10px,1.3vw,14px) Consolas,monospace;letter-spacing:1px}
.stats{font:14px Consolas,monospace;min-height:40px;gap:20px;padding:5px 14px;background:#141e29;color:#c2d2e2}
#phase{font-family:'Microsoft YaHei';margin-right:auto;font-weight:bold}#f{font-size:19px}
.timeline{position:relative;margin:8px 0 11px;height:24px}#ticks{display:flex;gap:2px;height:100%}
#ticks i{flex:1;min-width:0;opacity:.64}#ticks i.current{background:white!important;opacity:1;box-shadow:0 0 0 2px #fff}
#seek{position:absolute;inset:0;margin:0;width:100%;height:100%;opacity:0}.timeline:focus-within{outline:1px solid #7a8d9d}
.keys{margin-left:auto}.keys button{font:14px Consolas,monospace;color:#fd948b;padding:7px 10px}
footer{justify-content:space-between;color:#98adbf;margin-top:13px;font-size:12px}#play{min-width:74px;font-weight:bold}
@media(max-width:750px){.keys{margin:0}nav label{margin-left:0}nav button{font-size:13px;padding:6px}.stats{gap:10px}.stats span{font-size:12px}header small{font-size:12px}}
</style>
<main>
<header><h1><b>R02</b>　重型近战</h1><small>94 F　/　30 FPS　/　XFL</small></header>
<nav><button>全段</button><button>a0　液压重拳</button><button>a1　肩撞横扫</button><button>a2　双拳下砸</button>
<label><input type="checkbox" id="guides" checked> 显示判定框</label></nav>
<section><article><span>T600_IRON</span><canvas width="600" height="648"></canvas></article>
<article><span>CITY_BOSS</span><canvas width="600" height="648"></canvas></article></section>
<div class="stats"><b id="f">F012</b><span id="phase">载入中</span><span id="pitch"></span><span id="sink"></span><span id="grip"></span></div>
<div class="timeline"><div id="ticks"></div><input id="seek" type="range" min="1" max="94" value="12" aria-label="总池帧号"></div>
<div class="controls"><button id="play">播放</button><button id="back">上一帧</button><button id="next">下一帧</button>
<select id="rate" aria-label="播放速度"><option value="1">1×</option><option value=".5">0.5×</option><option value=".25">0.25×</option></select>
<div class="keys">判定首帧 <button>F012</button><button>F040</button><button>F048</button><button>F076</button></div></div>
<footer><span>空格 播放或暂停　← → 逐帧　H 切换判定框</span><span>按总池帧序播放，未模拟父级位移或伤害结算</span></footer>
</main>
<script>
const D=__DATA__;
const $=id=>document.getElementById(id), tabs=[...document.querySelectorAll('nav button')];
const views=[...document.querySelectorAll('canvas')].map(c=>c.getContext('2d'));
const imgs=D.packs.map(p=>p.images.map(src=>{const im=new Image();im.src=src;return im}));
let lo=1,hi=94,f=12,running=false,epoch=0,origin=0,ready=false;
const pad=n=>String(n).padStart(3,'0');
function paint(){
 const i=f-1,tag=D.tags[i],s=D.samples[i];
 $('seek').value=f;$('f').textContent='F'+pad(f);
 $('phase').textContent=tag[0]+'　'+tag[1]+'　'+tag[2];$('phase').style.color=tag[3];
 $('pitch').textContent='躯干 '+s[6].toFixed(1)+'°';$('sink').textContent='下沉 '+s[2].toFixed(1)+' px';
 $('grip').textContent='主拳 ('+s[7].toFixed(1)+', '+s[8].toFixed(1)+')';
 for(const [k,node] of [...$('ticks').children].entries())node.classList.toggle('current',lo+k===f);
 if(!ready)return;
 views.forEach((ctx,k)=>{
  ctx.drawImage(imgs[k][D.packs[k].indices[i]],0,0);
  if(!$('guides').checked||!D.boxes[i])return;
  const [x,y,u,v]=D.boxes[i];ctx.fillStyle='#ff403023';ctx.strokeStyle='#ff7762';ctx.lineWidth=4;
  ctx.fillRect(x,y,u-x,v-y);ctx.strokeRect(x,y,u-x,v-y);
  ctx.beginPath();ctx.arc((x+u)/2,(y+v)/2,8,0,Math.PI*2);ctx.stroke();
 });
}
function reset(){epoch=performance.now();origin=f}
function pause(){running=false;$('play').textContent='播放'}
function range(index,at){
 [,lo,hi]=D.segments[index]; f=at??lo;
 tabs.forEach((b,j)=>b.setAttribute('aria-pressed',String(j===index)));
 $('seek').min=lo;$('seek').max=hi;$('ticks').replaceChildren();
 for(let j=lo;j<=hi;j++){
  const n=document.createElement('i'),t=D.tags[j-1];n.style.background=t[2]?t[3]:'#415061';$('ticks').append(n);
 }
 reset();paint();
}
function jump(n){pause();if(n<lo||n>hi)range(0,n);else {f=n;paint()}}
function step(d){jump(lo+(f-lo+d+hi-lo+1)%(hi-lo+1))}
function toggle(){if(running)pause();else{reset();running=true;$('play').textContent='暂停'}}
function clock(now){
 if(running&&ready){
  let next=lo+(origin-lo+Math.floor(Math.max(0,now-epoch)*.03*Number($('rate').value)))%(hi-lo+1);
  if(next!==f){f=next;paint()}
 }
 requestAnimationFrame(clock);
}
tabs.forEach((b,i)=>b.onclick=()=>range(i));
document.querySelectorAll('.keys button').forEach(b=>b.onclick=()=>jump(Number(b.textContent.slice(1))));
$('rate').onchange=reset;$('guides').onchange=paint;$('play').onclick=toggle;
$('seek').oninput=e=>jump(Number(e.target.value));$('back').onclick=()=>step(-1);$('next').onclick=()=>step(1);
document.addEventListener('keydown',e=>{
 if(e.altKey||e.ctrlKey||e.metaKey||e.target.tagName==='SELECT')return;
 if(e.code==='Space')toggle();
 else if(e.key==='ArrowLeft')step(-1);
 else if(e.key==='ArrowRight')step(1);
 else if(e.code==='KeyH')$('guides').click();
 else return;
 e.preventDefault();
});
document.addEventListener('visibilitychange',()=>{if(document.hidden)pause()});
range(0,12);
Promise.all(imgs.flat().map(im=>im.decode())).then(()=>{ready=true;reset();paint();requestAnimationFrame(clock)});
</script></html>"""


def main():
    PRE.mkdir(exist_ok=True)
    ref = render.XFLClip(REF/"Symbol 230.xml")
    require(ref.scripts[0] == [DISPATCH] and ref.scripts[30] == [DONE], "Symbol 230 contract")
    poses = score()
    clips = [export(n,a,b,poses) for n,a,b in CLIPS]
    audits, samples = [], None
    for (name,a,b), clip in zip(CLIPS,clips):
        record, rows = audit(clip,a,b,poses,clips[0])
        audits.append(record)
        if a == 1:
            samples = rows
        else:
            require(rows == samples[a-1:b], name)
        print(f"{name}  {b-a+1}f  OK",flush=True)
    previews, packs = [], []
    for skin in SKINS:
        clean, boxes = render_skin(skin,clips)
        packs.append(pack_frames(clean))
        frames = [marked(img,box) for img,box in zip(clean,boxes)]
        for index,(name,a,b) in enumerate(CLIPS):
            stem = f"{name}_{skin}"
            png, anim = PRE/(stem+"_sheet.png"), PRE/(stem+".gif")
            cut = frames[a-1:b]
            contact_sheet(png,skin,index,cut)
            elapsed = gif(anim,skin,index,cut)
            previews.append(dict(clip=name, skin=skin, sheet_png=relative(png), gif=relative(anim),
                                 frames=len(cut), duration_ms=elapsed, fps=30))
            print(stem,elapsed,"ms",flush=True)
    report = dict(audits[0], clips=audits, previews=previews, viewer=player(packs,boxes,samples),
                  symbol_230_dispatch_match=True, all_segments_match=True,
                  hitboxes=[asdict(e) for e in HITS], moves=[asdict(e) for e in MOVES],
                  sole_y={k:rig.GROUND_CLIP_Y for k in SOLES}, gif_delay_ms=[30,40],
                  scope="XFL matrix and AS2 source checks, offline previews only",
                  guide="Symbol 195 centred 100x100 guide, scaled by its XFL matrix and master",
                  sample_columns="frame dx dy pelvis spine chest total nearX nearY farX farY".split(),
                  samples=samples)
    (BASE/"audit_report.json").write_text(json.dumps(report,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    print("PASS  4 XFL / 8 sheets / 8 GIFs / 0 warnings")


if __name__ == "__main__":
    main()
