"""R02H | XFL 姿势、事件、双皮肤预览及从导出文件回读的验收。帧号均从 1 起。"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import tempfile
from dataclasses import dataclass, replace
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont
from workbench import xfl_render as xr
from workbench import xfl_rig as rig


BASE = Path(__file__).resolve().parent
OUT = BASE / "output"
PREVIEW = BASE / "previews"
SKINS = ("t600_iron", "city_boss")
WX, WY = rig.clip_to_game(*rig._W_WAIST)
END = "_parent.动画完毕();"
DISPATCH = rig.ATTACK_MOVE_INIT_AS2 + '\ngotoAndPlay("a" + random(2));'
# 手背绝对转角用 XFL 局部方向。腕高按两套 SVG 的指爪外轮廓定标。
PALM = (-13.65, 14.0)     # 近景右手 128
CLAW = (-12.1, -25.0)    # 远景左手 116，透视深度差约 2 px


def sample(f, stops):
    """按关节或约束目标线性采样。相同端点间完全锁死。"""
    for (start, *a), (end, *b) in zip(stops, stops[1:]):
        if start <= f <= end:
            if f == end:
                return tuple(b)
            t = (f-start) / (end-start)
            return tuple(x + (y-x)*t for x, y in zip(a, b, strict=True))
    raise ValueError(f"Unkeyed frame {f}")


def xy(ev, layer, local):
    return rig.clip_to_game(*rig._xf(ev[layer][1], *local))


def deg(m):
    return math.degrees(math.atan2(m[1], m[0]))


def delta(a, b):
    return (a - b + 180) % 360 - 180


def hands(p, main, sub):
    """IK 目标是腕轴。抵消前臂的绝对角，使指尖在拖拽及落锁时保持方向。"""
    p = replace(p, near_hand_ik=main[:2], far_hand_ik=sub[:2], near_wrist=0, far_wrist=0)
    ev = rig.evaluate_pose(p)
    return replace(p, near_wrist=delta(main[2], deg(ev["主手"][1])),
                   far_wrist=delta(sub[2], deg(ev["副手"][1])))


def feet(p, right, left):
    """传入踝轴和鞋面角，换算为工作台的足底 IK。右前层始终用 far_*。"""
    def target(a, sole, ankle):
        return tuple(x+(s-k)*rig.S*rig.MASTER_SCALE*sign
                     for x, s, k, sign in zip(a[:2], sole, ankle, (-1, 1)))
    return replace(p, far_foot_ik=target(right, rig.LOC_F_FT_SOLE, rig.LOC_F_FT_AN),
                   near_foot_ik=target(left, rig.LOC_N_FT_SOLE, rig.LOC_N_FT_AN),
                   far_foot=-right[2], near_foot=-left[2])


def whole(x, y, hip, back, look):
    # 击倒和折起时只开腰铰链。胸与腹始终作为一块钢板同转，头颅另行稳定。
    return rig.Pose(root_dx=x-WX, root_dy=y-WY, pelvis_pitch=hip,
                    spine_pitch=back-hip, chest_pitch=0, head_pitch=look-back,
                    weapon="none", far_open_hand=True)


R_BOOT = (34, -11.8, 15)
L_BOOT = (-26.0, -13.65, 15)
REST_X, REST_Y = 4.5, WY + 3.6
GROUND_X, GROUND_Y = -31.0, -25.2


def ready():
    p = whole(REST_X, REST_Y, 3, 6, 0)
    p = feet(p, R_BOOT, L_BOOT)
    return replace(p, near_shoulder=-6, near_elbow=35, near_wrist=-11,
                   far_shoulder=12, far_elbow=25, far_wrist=-8)


def down(dx=0, lift=0, look=-105):
    p = whole(GROUND_X+dx, GROUND_Y-lift, -48, -92, look)
    return replace(p, far_thigh=96.0, far_knee=12.0, far_foot=-110,
                   near_thigh=88.0, near_knee=15.0, near_foot=-71,
                   near_shoulder=86.5, near_elbow=12, near_wrist=-21,
                   far_shoulder=73, far_elbow=16, far_wrist=-16)


def leg_angles(p):
    ev = rig.evaluate_pose(p)
    def leg(side, a, b):
        th = deg(ev[side+"大腿"][1])+a-90
        sh = deg(ev[side+"小腿"][1])+b-90
        return th, th-sh, deg(ev[side+"脚"][1])
    return (*leg("远", rig.ANG0_F_TH, rig.ANG0_F_SH),
            *leg("近", rig.ANG0_N_TH, rig.ANG0_N_SH))


def fall(f):
    if f == 1:
        return ready()
    if f >= 15:
        # 首次着地以切向微震刹住。第二次仅垂直移动，不改一个关节。
        t = [(15, -.9, 0), (16, .45, .45), (17, -.28, 0), (18, 0, 0),
             (19, 0, 2.9), (20, 0, 5.1), (21, 0, 6), (22, 0, 4.1),
             (23, -.65, 0), (24, .35, 0), (25, 0, 0), (30, 0, 0)]
        return down(*sample(f, t))

    x, y, hip, back, look = sample(f, [
        (1, REST_X, REST_Y, 3, 6, 0), (2, 0, -99, -3, -7, -14),
        (4, -6, -109, -14, -27, -38), (6, -14, -112, -24, -46, -56),
        (8, -21, -108, -33, -64, -76), (10, -26, -96, -41, -78, -89),
        (12, -29, -76, -46, -88, -101), (14, -31, -46, -48, -92, -105),
        (15, GROUND_X-.9, GROUND_Y, -48, -92, -105)])
    rt, rk, rf, lt, lk, lf = sample(f, [
        (1, *leg_angles(ready())), (4, 47, 24, 32, 19, 20, 16),
        (8, 73, 16, 66, 56, 17, 45), (12, 92, 12, 103, 83, 15, 67),
        (14, 96, 12, 110, 88, 15, 71)])
    ns, ne, nw, fs, fe, fw = sample(f, [
        (1, -6, 35, -11, 12, 25, -8), (4, 18, 26, -13, 31, 21, -10),
        (8, 56, 18, -19, 57, 16, -14), (12, 86, 12, -21, 71, 16, -16),
        (14, 86.5, 12, -21, 73, 16, -16)])
    return replace(whole(x, y, hip, back, look),
                   far_thigh=rt, far_knee=rk, far_foot=-rf,
                   near_thigh=lt, near_knee=lk, near_foot=-lf,
                   near_shoulder=ns, near_elbow=ne, near_wrist=nw,
                   far_shoulder=fs, far_elbow=fe, far_wrist=fw)


def arm_targets(p):
    ev = rig.evaluate_pose(p)
    return (*xy(ev, "主手", rig.LOC_N_HD_WR), deg(ev["主手"][1]),
            *xy(ev, "副手", rig.LOC_S116_WR), deg(ev["副手"][1]))


def seat(f):
    # f7..9 步进抬头，随后锁视。f13..19 以相同的腰轴折起整块胸背 90°。
    if f <= 12:
        return down(look=sample(f, [(1,-105),(6,-105),(7,-82),(8,-56),
                                    (9,-32),(12,-32)])[0])
    back, look, ns, ne, nw, fs, fe, fw = sample(f, [
        (12, -92, -32, 86.5, 12, -21, 73, 16, -16),
        (13, -85, -30, 88, 13, -21, 71, 17, -16),
        (15, -54, -17, 59, 20, -21, 49, 22, -18),
        (17, -21, -6, 23, 27, -16, 30, 24, -16),
        (19, -2, 1, -9, 26, -6, 19, 22, -10),
        (21, -2, 1, -9, 26, -6, 19, 22, -10)])
    return replace(down(), spine_pitch=back+48, head_pitch=look-back,
                   near_shoulder=ns, near_elbow=ne, near_wrist=nw,
                   far_shoulder=fs, far_elbow=fe, far_wrist=fw)


def rise(f):
    if f <= 21:
        return seat(f)
    if f >= 39:
        return ready()
    start = seat(21)
    ev = rig.evaluate_pose(start)
    # 右靴先收住承重，左腿从胯后收叠。左手、左膝、右脚压地。
    x, y, hip, back, look = sample(f, [
        (21, GROUND_X, GROUND_Y, -48, -2, 1),
        (22, -27, -27.6, -39, 13, 5), (23, -20, -31, -28, 29, 11),
        (24, -10, -40, -17, 48, 17), (25, -2, -52, -8, 61, 21),
        (26, 3, -59.2, -2, 70, 22), (27, REST_X, -61.3, 0, 72, 22),
        (28, REST_X, -60.2, 0, 72, 22), (29, REST_X, -61.3, 0, 72, 22),
        (30, REST_X, -61.3, 0, 72, 22), (38, REST_X, REST_Y, 3, 6, 0)])
    if f > 30:
        hip, back, look = sample(f, [(31,1,55,14), (32,2,31,6), (33,3,14,2),
                                     (34,3,9,1), (37,3,6,0), (38,3,6,0)])
        if f == 38:
            y += 1
    a = sample(f, [
        (21, *xy(ev, "远脚", rig.LOC_F_FT_AN), 110, *xy(ev, "近脚", rig.LOC_N_FT_AN), 71),
        (22, 45.5, -11.3, 84, 53, -14, 62), (23, 39, -11.7, 51, 37, -16, 44),
        (24, *R_BOOT, 14, -16, 19), (25, *R_BOOT, -5, -18, -14),
        (26, *R_BOOT, -20, -16, -38), (27, *R_BOOT, -26, -15.3, -52),
        (30, *R_BOOT, -26, -15.3, -52), (34, *R_BOOT, *L_BOOT),
        (38, *R_BOOT, *L_BOOT)])
    p = feet(whole(x, y, hip, back, look), a[:3], a[3:])
    wrists = sample(f, [
        (21, *arm_targets(start)),
        (22, -35, -20, 18, 22, -19, -43), (23, -16, -28, 24, 38, -17, -47),
        (24, 6, -40, 29, 51, *CLAW), (25, 22, -49, 30, 62, *CLAW),
        (26, 28, -56, 29, 66, *CLAW), (27, 30, -60, 26, 66, *CLAW),
        (30, 30, -60, 26, 66, *CLAW), (31, 28, -61, 24, 65, -31, -39),
        (32, 25, -68, 22, 60, -49, -34), (33, 17, -72, 20, 53, -62, -33),
        (34, 10, -73, 18, 49, -70, -34), (38, *arm_targets(ready()))])
    return hands(p, wrists[:3], wrists[3:])


# 半截只有九层。朝向由残腰、腹段和胸甲分摊，扫视和锁视用世界角。
def half(x, y, lean, look, main, sub):
    hip = min(12, lean * .55)
    joint = (lean-hip)*.5
    p = rig.Pose(root_dx=x-WX, root_dy=y-WY, pelvis_pitch=hip, spine_pitch=joint,
                 chest_pitch=joint, head_pitch=look-lean,
                 half_body=True, weapon="none", far_open_hand=True)
    return hands(p, main, sub)


BRACE = (-7, -18, 14)
MAIN = (3, *PALM)
SUB = (34, -13.4, -36)


def idle(f):
    look, = sample(f, [(1, 0), (11, 0), (12, -4), (13, -9), (18, -9),
                       (19, -4), (20, 0), (32, 0)])
    return half(*BRACE, look, MAIN, SUB)


def crawl(f):
    # 两套相差半周期的腕轨迹。拍实的两帧锁死，之后爪向后刨、躯体前送。
    t = (f-5) % 24
    x, y = sample(t % 12, [
        (0, -11, -6.35), (1, -11, -6.35), (2, -9, -7.4),
        (7, 2, -7.4), (8, 2, -7.4), (11, -11, -7.4)])
    n = sample(t, [
        (0, 33, *PALM), (1, 33, *PALM),
        (7, 2, *PALM), (8, 2, *PALM), (12, -7, *PALM), (13, -7, *PALM),
        (16, -13, -20, 24), (19, -10, -21, 34), (20, -10, -21, 34),
        (21, 6, -22, 39), (22, 24, -22, 42), (23, 33, -20, 36)])
    s = sample((t+12) % 24, [
        (0, 70, *CLAW), (1, 70, *CLAW),
        (7, 49, *CLAW), (8, 49, *CLAW), (12, 44, *CLAW), (13, 44, *CLAW),
        (16, 39, -18, -20), (19, 39, -19, -13), (20, 39, -19, -13),
        (21, 50, -20, -10), (22, 64, -20, -9), (23, 70, -19, -12)])
    return half(x, y, 19, 1, (x+n[0], *n[1:]), (x+s[0], *s[1:]))


def rush(f):
    # 残腰一直擦地，两腕同时压下；插地后的推进量全部留在水平方向。
    x, y, n, ny, na, s, sy, sa = sample(f, [
        (1, -14, -5.45, -10, -18, 25, 37, -16, -20),
        (3, -14, -5.45, -10, -18, 25, 37, -16, -20),
        (4, -14, -5.45, 12, -21, 45, 55, -19, -12),
        (5, -14, -5.45, 38, -19, 43, 75, -19, -11),
        (6, -14, -5.3, 35, *PALM, 73, *CLAW),
        (7, -14, -5.3, 35, *PALM, 73, *CLAW),
        (8, -11, -5.4, 30, *PALM, 67, *CLAW),
        (11, 10, -5.4, -3, *PALM, 40, *CLAW),
        (12, 14, -5.3, -10, *PALM, 35, *CLAW),
        (13, 12.75, -5.4, -10, *PALM, 35, *CLAW),
        (14, 13.4, -5.3, -10, *PALM, 35, *CLAW),
        (15, 13, -5.4, -10, *PALM, 35, *CLAW),
        (16, 7.6, -5.4, -10, *PALM, 35, *CLAW),
        (20, -14, -5.45, -10, -18, 25, 37, -16, -20)])
    lean, = sample(f, [(1, 18), (3, 18), (5, 22), (7, 22), (10, 18), (20, 18)])
    return half(x, y, lean, 0, (x+n, ny, na), (x+s, sy, sa))


def attack(f):
    if f <= 33:
        # 右臂两拍出击。副臂三层整段固定，制动的切向震动只落在主臂。
        n = sample(f, [
            (1, *MAIN), (4, *MAIN), (8, -1, -27, 38),
            (12, -5, -40.5, 66), (13, -5, -40.5, 66),
            (14, 14.5, -43, 76), (15, 34, -45.5, 86),
            (16, 34, -44.2, 86), (17, 34, -45.65, 86),
            (18, 34, -45.25, 86), (19, 34, -45.5, 86),
            (27, 2, -27, 43), (31, *MAIN), (33, *MAIN)])
        return half(*BRACE, 0, n, SUB)

    # 双爪前扑时残腰只下压，头保持向前。接地后用定腕 IK 吸收 5 帧制动。
    x, y, lean, look, nx, ny, na, sx, sy, sa = sample(f, [
        (34, *BRACE, 0, *MAIN, *SUB), (36, *BRACE, 0, *MAIN, *SUB),
        (42, -17, -5.4, 19, 2, -12, *PALM, 22, *CLAW),
        (44, -17, -5.4, 19, 2, -12, *PALM, 22, *CLAW),
        (45, 1, -5.45, 22, 0, 29, -28, 50, 65, -17, -16),
        (46, 25, -5.45, 24, -1, 74, -38, 79, 102, -19, -7),
        (47, 25, -5.4, 24, 0, 68, -27, 47, 100, -15, -19),
        (48, 25, -5.3, 24, 2, 60, *PALM, 98, *CLAW),
        (49, 23.7, -5.45, 24, 2, 60, *PALM, 98, *CLAW),
        (50, 25.15, -5.3, 24, 2, 60, *PALM, 98, *CLAW),
        (51, 24.6, -5.4, 24, 2, 60, *PALM, 98, *CLAW),
        (52, 25, -5.4, 24, 2, 60, *PALM, 98, *CLAW),
        (53, 25, -5.4, 24, 2, 60, *PALM, 98, *CLAW),
        (57, 12, -8.2, 20, 1, 31, *PALM, 75, *CLAW),
        (62, *BRACE, 0, *MAIN, *SUB), (64, *BRACE, 0, *MAIN, *SUB)])
    return half(x, y, lean, look, (nx, ny, na), (sx, sy, sa))


# 主时间轴是唯一事件源。独立段复用同一组姿势，重排帧号并保留移动函数。
MOVES = (rig.MoveEvent(14, 1, 3), rig.MoveEvent(45, 5, 12))
HITS = (rig.HitboxEvent(15, 3, 43, -45, .34, .29),
        rig.HitboxEvent(46, 3, 90, -22, .70, .46))


@dataclass
class Clip:
    key: str
    name: str
    poses: list[rig.Pose]
    labels: dict[int, str]
    phases: dict[int, str]
    ends: tuple = ()
    init: str = ""
    hits: tuple = ()
    moves: tuple = ()
    offset: int = 0
    loop: bool = False

    @property
    def path(self):
        return OUT / (self.key + ".xml")

    def export(self):
        keys = []
        for f, p in enumerate(self.poses, 1):
            label = self.labels.get(f, "")
            script = END if f in self.ends else ""
            if keys and p == keys[-1].pose and not (label or script):
                continue
            # IK 在每个运动帧求解，防止矩阵补间使指爪滑动或关节脱开。
            keys.append(rig.Keyframe(f, p, tween=False, label=label, script=script))
        rig.export_xfl_clip(self.name, keys, self.path, total_frames=len(self.poses),
                            hitboxes=list(self.hits), moves=list(self.moves), init_script=self.init)
        return xr.XFLClip(self.path, BASE / "reference_xfl")


def clips():
    def seq(fn, n):
        return [fn(f) for f in range(1, n+1)]

    fall_labels = {1:"掀飞", 15:"重砸触地", 21:"硬金属弹地", 30:"仰卧"}
    rise_labels = {1:"死静仰卧", 7:"颈部锁视", 13:"合页折腰", 24:"单膝撑起", 31:"垂直顶起", 40:"就绪"}
    phases = {1:"分派", 2:"a0  支撑", 5:"收臂", 12:"蓄膛锁定", 14:"横扫", 15:"挥爪", 18:"制动",
              20:"线性回收", 31:"复位", 34:"a1  支撑", 37:"下压", 42:"压紧锁定", 45:"前扑",
              46:"双爪擒撕", 49:"触地锁止", 54:"撑回", 62:"复位"}
    attacks = seq(attack, 64)
    out = [
        Clip("击倒", "终结者动作/击倒", seq(fall, 30), fall_labels,
             {**fall_labels, 9:"下坠", 19:"二次离地", 23:"拍地", 25:"静止"}),
        Clip("倒地起身", "终结者动作/倒地起身", seq(rise, 40), rise_labels,
             {**rise_labels, 10:"锁定", 19:"坐姿锁止", 22:"收腿", 29:"三点锁止", 38:"落锁"}, (40,)),
        Clip("半截站立", "终结者半截/站立", seq(idle, 32), {},
             {1:"双手支撑", 12:"扫视", 14:"锁视", 19:"回正", 21:"双手支撑"}, loop=True),
        Clip("半截爬行", "终结者半截/爬行", seq(crawl, 24), {},
             {1:"主臂蓄力", 2:"主臂前伸", 5:"主爪砸停", 7:"主臂拖拽",
              13:"副臂蓄力", 14:"副臂前伸", 17:"副爪砸停", 19:"副臂拖拽"}, loop=True),
        Clip("半截急爬", "终结者半截/急爬", seq(rush, 20), {},
             {1:"压低", 4:"双臂前插", 6:"双爪砸停", 8:"同步硬拽", 12:"制动", 16:"贴地收臂"}, loop=True),
        Clip("半截攻击", "终结者半截/攻击", attacks, {2:"a0", 34:"a1"}, phases,
             (33, 64), DISPATCH, HITS, MOVES)]
    for start, last, stem in [(2, 33, "a0_挥爪"), (34, 64, "a1_前扑")]:
        offset = start-1

        def rebase(events):
            return tuple(replace(e, frame=e.frame-offset) for e in events if start <= e.frame <= last)

        out.append(Clip("segments/"+stem, "终结者半截/"+stem, attacks[offset:last],
                        {1:stem[:2]}, {f-offset:v for f, v in phases.items() if start <= f <= last},
                        (last-offset,), rig.ATTACK_MOVE_INIT_AS2, rebase(HITS), rebase(MOVES), offset))
    return out


# 网格布局和镜头保持固定。击倒和起身共用同一镜头，半截放大便于看见腕部。
# 列数、单格宽/高、世界中心 X、倍率
CAMERA = {
    "击倒": (6, 236, 238, -12, 1.09), "倒地起身": (8, 236, 238, -12, 1.09),
    "半截站立": (8, 198, 184, 14, 1.64), "半截爬行": (6, 227, 157, 17, 1.50),
    "半截急爬": (5, 242, 157, 15, 1.52), "半截攻击": (8, 235, 149, 42, 1.26),
    "segments/a0_挥爪": (8, 210, 184, 10, 1.64),
    "segments/a1_前扑": (8, 242, 153, 42, 1.3)
}


def font(size, mono=False, bold=False):
    faces = ["consolab.ttf" if bold else "consola.ttf"] if mono else [
        "msyhbd.ttc" if bold else "msyh.ttc", "Deng.ttf", "simhei.ttf"]
    faces += ["NotoSansCJK-Regular.ttc", "DejaVuSans.ttf"]
    for name in faces:
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default(size=size)


def active(frame, starts):
    return max(k for k in starts if k <= frame)


def preview(c, clip, skin, gif=True):
    """从 XFL 文件回读后使用工作台拼装 SVG 和批量光栅化，保留每一帧。"""
    cache = {p.stem:xr.load_svg_inner(p) for p in (BASE / "skins" / skin).glob("s*.svg")}
    stem = c.path.stem + "_" + skin
    cols, w, h, center, zoom = CAMERA[c.key]
    count = clip.total_frames
    rows = math.ceil(count / cols)
    gap, top = 3, 58
    width, height = cols*(w+gap)+gap, top+rows*(h+gap)
    paper, dark, fg, steel, hot = "#111923", "#192533", "#f0f5fc", "#adc1d5", "#ffb664"
    sheet = Image.new("RGB", (width, height), paper)
    title = ImageDraw.Draw(sheet)
    title.rectangle((14, 12, 18, 43), fill=hot)
    title.text((31, 11), "R02", font=font(24, True, True), fill=hot)
    title.text((92, 10), clip.name, font=font(22, bold=True), fill=fg)
    mark = "LOOP" if c.loop else f"F{c.offset+1:02d}-{c.offset+count:02d}" if c.offset else "XFL"
    title.text((width-16, 27), f"{skin.upper()}    /    {mark}    /    {count} F    /    30 FPS",
               anchor="rm", font=font(16, True), fill=steel)
    ox, gy = w/2 - center*zoom, h-11
    # 对准工作台 GROUND_CLIP_Y；不平移任何骨骼。两套皮肤同一相机。
    oy = gy - (rig.GROUND_CLIP_Y*rig.MASTER_SCALE+rig.MASTER_TY)*zoom
    guides = f'<path d="M0 {2*gy}H{2*w}" stroke="#8395a6" stroke-width="1.5"/>'
    guides += f'<rect x="0" y="{2*gy+1}" width="{2*w}" height="24" fill="#344456"/>'
    for x in range(-120, 141, 20):
        t = (ox+x*zoom)*2
        guides += f'<path d="M{t} {2*gy+1}v{10 if x == 0 else 5}" stroke="{"#ffb664" if not x else "#65798e"}" stroke-width="2"/>'
    images = []
    lookup = {}
    with tempfile.TemporaryDirectory() as td:
        # 重复的死锁帧共享一次渲染，帧号和 GIF 时间仍逐帧写入。
        folder = Path(td)
        ids = []
        for i in range(count):
            draws = tuple(clip.eval_frame(i))
            if draws not in lookup:
                n = len(lookup)
                lookup[draws] = n
                svg = xr.build_frame_svg(clip, i, cache, width=2*w, height=2*h,
                                         bg="#435366", show_guides=False, show_weapons=False,
                                         origin_x=2*ox, origin_y=2*oy, zoom=2*zoom)
                at = svg.index("/>")+2
                (folder/f"{n}.svg").write_text(svg[:at]+guides+svg[at:], encoding="utf8")
            ids.append(lookup[draws])
        inputs = [folder/f"{i}.svg" for i in range(len(lookup))]
        outputs = [p.with_suffix(".png") for p in inputs]
        xr.rasterize_svgs(inputs, outputs)
        rasters = []
        for path in outputs:
            with Image.open(path) as image:
                rasters.append(image.convert("RGB"))

    label_font, frame_font, tiny = font(12), font(14, True, True), font(12, True, True)
    gif_font, gif_count = font(21, bold=True), font(22, True, True)
    for i in range(count):
        f = i+1
        phase = active(f, c.phases)
        label = c.phases[phase]
        accent = hot if phase == f else steel
        image = rasters[ids[i]]
        tile = image.resize((w,h), Image.Resampling.LANCZOS)
        d = ImageDraw.Draw(tile, "RGBA")
        d.rectangle((0, 0, w, 20), fill=dark)
        d.text((7, 10), f"F{f:02d}", font=frame_font, fill=accent, anchor="lm")
        d.text((48, 9), label, font=label_font, fill=fg if phase == f else steel, anchor="lm")
        hit = False
        for layer, sym, _, mat in clip.eval_frame(i):
            if sym == "Symbol 195":
                # 与工作台的 100×100 参考框一致。仅接触表标记，动图留净画面。
                x, y = rig.clip_to_game(*mat[4:])
                cx, cy = ox+x*zoom, gy+y*zoom
                dx, dy = (abs(mat[k])*50*zoom*rig.MASTER_SCALE for k in (0,3))
                d.rectangle((cx-dx, cy-dy, cx+dx, cy+dy), fill=(255,66,48,36),
                            outline="#ff766a", width=2)
                d.ellipse((cx-2,cy-2,cx+2,cy+2), fill="#ff9b83")
                d.text((w-8,10), "HIT", font=tiny, fill="#ff796d", anchor="rm")
                hit = True
            if sym == "Symbol 19":
                d.text((w-8,10), "MOVE", font=tiny, fill="#80e6da", anchor="rm")
        if f in c.ends:
            d.text((w-8,10), "END", font=tiny, fill=hot, anchor="rm")
        row, col = divmod(i, cols)
        sheet.paste(tile, (gap+col*(w+gap), top+row*(h+gap)))
        if gif:
            canvas = image.copy()
            d = ImageDraw.Draw(canvas)
            d.rectangle((0,0,2*w,38), fill=dark)
            d.text((12,18), f"{f:02d}/{count:02d}", font=gif_count, fill=hot, anchor="lm")
            d.text((102,17), c.path.stem, font=gif_font, fill=fg, anchor="lm")
            d.text((2*w-12,17), label, font=gif_font, fill="#ff8573" if hit else steel, anchor="rm")
            d.rectangle((0,2*h-4,round(2*w*f/count),2*h), fill=hot)
            images.append(canvas)
    png = PREVIEW/(stem+"_sheet.png")
    anim = PREVIEW/(stem+".gif")
    sheet.save(png)
    result = {"skin": skin, "sheet_png":png.relative_to(BASE).as_posix(), "sheet_frames":count}
    if gif:
        # GIF 时间单位为 10ms，交替 30/40ms，累计时间与 30fps 相差不到 5ms。
        durations = [10*(round((j+1)*100/30)-round(j*100/30)) for j in range(count)]
        images[0].save(anim, save_all=True, append_images=images[1:], duration=durations,
                       loop=0, optimize=False, disposal=1)
        with Image.open(anim) as check:
            assert check.n_frames == count
            for j, duration in enumerate(durations):
                check.seek(j)
                check.load()
                assert check.info["duration"] == duration
        result.update(gif=anim.relative_to(BASE).as_posix(), gif_frames=count,
                      gif_duration_ms=sum(durations))
    return result



def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def verify_clip(c, clip):
    """补充工作台只对补间段做的跳角检查，并校验事件实际占帧。"""
    result = clip.audit()
    assert result["ok"] and not result["angle_jumps_over_120"], result
    assert clip.name == c.name and clip.total_frames == len(c.poses)
    assert result["labels"] == c.labels
    expected_scripts = {f-1:[END] for f in c.ends}
    if c.init:
        expected_scripts[0] = [c.init]
    assert clip.scripts == expected_scripts
    for name, track in clip.layer_tracks:
        end = 0
        for k in track:
            assert k["index"] == end and k["duration"] > 0, (name, end)
            end += k["duration"]
        assert end == clip.total_frames, name

    half_body = c.poses[0].half_body
    layers = [name for name, _ in clip.layer_tracks if name in rig.DEFAULT_LAYER_ORDER]
    assert layers == [name for name in rig.DEFAULT_LAYER_ORDER if name in rig.evaluate_pose(c.poses[0])]
    assert len(layers) == (9 if half_body else 18)
    if not half_body:
        assert layers.index("远大腿") < layers.index("胯") < layers.index("近大腿")
    hit, movement, angles, wrist_slip = [], [], [], []
    prev = {}
    for i, p in enumerate(c.poses):
        f = i+1
        assert p.weapon == "none" and p.half_body == half_body
        if half_body or (c.key == "击倒" and f == 1) or (c.key == "倒地起身" and f >= 34):
            assert -6 <= p.pelvis_pitch <= 12 and -5 <= p.spine_pitch <= 6 and -5 <= p.chest_pitch <= 6
        expected = rig.evaluate_pose(p)
        rows = clip.eval_frame(i)
        body = {l:(s, m, n) for l,s,n,m in rows if l in layers}
        assert list(body) == layers[::-1]
        if not half_body:
            assert body["远大腿"][0] == "Symbol 122" and body["近大腿"][0] == "Symbol 120"
        for l, s, name, m in rows:
            assert all(math.isfinite(v) for v in m) and m[0]*m[3]-m[1]*m[2] > 0
            if s == "Symbol 195":
                hit.append(f)
                assert name == "攻击点"
                continue
            if s == "Symbol 19":
                movement.append(f)
                continue
            assert s in xr.SYMBOL_TO_SVG and expected[l][0] == s
            assert math.dist(m, expected[l][1]) < .0001, (c.key, f, l)
            if l in prev:
                angles.append((abs(delta(deg(m),prev[l])),l,f))
            prev[l] = deg(m)
        for layer, pivot, goal in (("主手",rig.LOC_N_HD_WR,p.near_hand_ik),
                                   ("副手",rig.LOC_S116_WR,p.far_hand_ik)):
            if goal:
                wrist_slip.append(math.dist(xy(body,layer,pivot), goal))
    assert hit == [f for hb in c.hits for f in range(hb.frame, hb.frame+hb.duration)]
    assert movement == [mv.frame for mv in c.moves]
    assert result["hitbox_frames"] == [hb.frame for hb in c.hits]
    as2 = [node.text for node in clip.root.findall(".//x:DOMSymbolInstance/x:Actionscript/x:script", xr.NS)]
    assert sum(s.count("_root.子弹区域shoot(") for s in as2) == len(c.hits)
    for mv in c.moves:
        assert sum(f"_parent.攻击时移动({mv.slow_speed},{mv.fast_speed});" in s for s in as2) == 1
    worst, layer, frame = max(angles)
    assert worst <= 120 and max(wrist_slip, default=0) < .001
    if c.loop:
        assert clip.eval_frame(0) == clip.eval_frame(clip.total_frames-1)
    result.update(xml=c.path.relative_to(BASE).as_posix(), sha256=sha(c.path),
                  half_body=half_body, body_layers=layers, loop=c.loop,
                  move_frames=movement, hitbox_active_frames=hit,
                  max_step_deg=round(worst, 3), max_step_layer=layer, max_step_to_frame=frame,
                  max_wrist_ik_error_px=round(max(wrist_slip, default=0), 6),
                  determinant_flips=[], unknown_symbols=[], previews=[])
    return result


def verify_motion(files):
    # 使用导出矩阵而非动画曲线计算停顿、弹高和接缝。
    def frame(key, f):
        return {l:m for l,s,n,m in files[key].eval_frame(f-1) if s in xr.SYMBOL_TO_SVG}

    def lock(key, start, end, exclude=()):
        ref = frame(key, start)
        for f in range(start+1, end+1):
            now = frame(key, f)
            assert all(now[l] == m for l,m in ref.items() if l not in exclude), (key, f)

    def pivot(key, f):
        return rig.clip_to_game(*rig._xf(frame(key, f)["腹"], *rig.LOC_SPINE_BASE))

    def hand(key, f, layer="主手"):
        pt = rig.LOC_N_HD_WR if layer == "主手" else rig.LOC_S116_WR
        return rig.clip_to_game(*rig._xf(frame(key, f)[layer], *pt))

    assert [c.total_frames for c in files.values()] == [30,40,32,24,20,64,32,31]
    assert len({c.root.get("itemID") for c in files.values()}) == 8
    lock("击倒", 25, 30)
    assert frame("击倒", 30) == frame("倒地起身", 1)
    lift = [round(pivot("击倒", 30)[1] - pivot("击倒", f)[1], 3) for f in range(19,24)]
    assert lift == [2.9,5.1,6.0,4.1,0.0]
    for f in range(15,31):
        for l, m in frame("击倒", f).items():
            assert m[:4] == frame("击倒", 30)[l][:4]
    lock("倒地起身", 1, 6)
    lock("倒地起身", 1, 12, ("头",))
    lock("倒地起身", 9, 12)
    lock("倒地起身", 19, 21)
    lock("倒地起身", 29, 30)
    hinge = abs(delta(deg(frame("倒地起身", 19)["胸"]), deg(frame("倒地起身", 12)["胸"])))
    assert abs(hinge-90) < .001
    for f in range(13,22):
        assert math.dist(pivot("倒地起身", f), pivot("倒地起身", 12)) < .001
    pelvis = [pivot("倒地起身", f) for f in range(30,41)]
    assert max(x for x,y in pelvis)-min(x for x,y in pelvis) < .001
    for i, (x, y) in enumerate(pelvis[:9]):
        target = pelvis[0][1] + (pelvis[-1][1]-pelvis[0][1])*i/8
        assert abs(y-target-(i == 8)) < .001
    assert all(frame("倒地起身", f)["远脚"] == frame("倒地起身", 24)["远脚"]
               for f in range(25,41))
    lock("半截站立",1,32,("头",))
    scan = [f for f in range(2,33) if frame("半截站立",f) != frame("半截站立",f-1)]
    assert scan == [12,13,19,20]
    for key, start in (("半截爬行",5),("半截爬行",17),("半截急爬",6)):
        lock(key, start, start+1)
        assert frame(key, start-1) != frame(key, start) != frame(key, start+2)
    rush_y = [pivot("半截急爬",f)[1] for f in range(1,21)]
    assert max(rush_y)-min(rush_y) < .16
    lock("半截攻击",2,33,("主手","主前臂","主上臂"))
    lock("半截攻击",12,13)
    lock("半截攻击",42,44)
    assert files["半截攻击"].scripts == {0:[DISPATCH],32:[END],63:[END]}
    assert files["半截攻击"].labels == {1:"a0",33:"a1"}
    for f in (1,2,33,34,64):
        assert frame("半截攻击",f) == frame("半截站立",1)
    for f in range(49,54):
        for l in ("主手","副手"):
            assert frame("半截攻击",f)[l] == frame("半截攻击",48)[l]
    for key, offset in (("segments/a0_挥爪",1),("segments/a1_前扑",33)):
        for i in range(files[key].total_frames):
            assert files[key].eval_frame(i) == files["半截攻击"].eval_frame(i+offset)
    return dict(supine_end_start_identical=True, rigid_bounce_lift_f19_23_px=lift,
                hinge_deg=round(hinge,3), head_only_before_f13=True,
                right_boot_locked_f24_40=True, vertical_waist_f30_40_y_px=[round(y,3) for x,y in pelvis],
                scan_change_frames=scan, loops_exact=["半截站立","半截爬行","半截急爬"],
                crawl_stops=[[5,6],[17,18]], rush_stop=[6,7],
                rush_waist_y_span_px=round(max(rush_y)-min(rush_y),3),
                fixed_a0_support_arm=True, locked_a1_hands_f48_53=True,
                claw_wrist_f13_15_px=[[round(v,2) for v in hand("半截攻击",f)] for f in range(13,16)],
                pounce_wrist_separation_f46_y_px=round(hand("半截攻击",46,"副手")[1]-hand("半截攻击",46)[1],3),
                attack_segments_match_including_events=True)



def review_page(jobs, files):
    """生成无网络依赖的双皮肤同步审片页。复用逐帧 XFL 矩阵与皮肤矢量。"""
    definitions, timeline = [], []
    for n, skin in enumerate(SKINS):
        for key in xr.SYMBOL_TO_SVG.values():
            art = xr.load_svg_inner(BASE/"skins"/skin/(key+".svg"))
            definitions.append(f'<g id="s{n}{key}">{art}</g>')
    for c in jobs:
        clip = files[c.key]
        frames = []
        for i in range(clip.total_frames):
            visible = [(xr.SYMBOL_TO_SVG[s],m) for _,s,_,m in clip.eval_frame(i)
                       if s in xr.SYMBOL_TO_SVG]
            box = next((m for _,s,_,m in clip.eval_frame(i) if s=="Symbol 195"), None)
            frames.append([visible, box])
        _, w, _, center, z = CAMERA[c.key]
        span = max(133, w/z + 16) if c.poses[0].half_body else 234
        height = max(114, span*.72) if c.poses[0].half_body else 210
        timeline.append(dict(name=c.path.stem, phases=c.phases, frames=frames, offset=c.offset,
                             view=[center-span/2, 12-height, span, height],
                             moves=[mv.frame for mv in c.moves]))
    page = r"""<!doctype html>
<html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>R02 · 机械终结者 | 双皮肤审片</title>
<style>
*{box-sizing:border-box}body{background:#0d141d;color:#e7edf5;font:15px/1.5 "Microsoft YaHei",sans-serif;margin:0}
main{max-width:1240px;margin:auto;padding:24px 3vw} header,nav,.row,.tools,.cap,footer{display:flex;align-items:center;gap:9px;flex-wrap:wrap}
header,.row,.cap,footer{justify-content:space-between}header{padding-bottom:18px}b,output{color:#ffbd72;font:bold 17px Consolas,monospace}
h1{letter-spacing:.06em;font-size:21px;margin:0}small,footer,.cap{color:#b0c3d7;font-size:13px}nav{padding:14px 0;border-block:1px solid #2a3c4e}
button,select{font:inherit;font-size:14px;color:inherit;border:1px solid #3c5267;border-radius:5px;padding:7px 12px;background:#182431;cursor:pointer}
button:hover,select:hover,a:hover{color:#ffcc8b;border-color:#edb36a}button[aria-pressed=true],#play{background:#ffc07b;border-color:#ffc07b;color:#111b26;font-weight:700}
.row{margin:15px 0 10px}#now{font-weight:700}#phase{margin-left:10px;color:#95d4d2}#event{color:#ff897b;margin-left:12px}
.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}article{border:1px solid #354659;border-radius:7px;overflow:hidden;background:#1a2735}
.cap{padding:8px 13px}.cap strong{font:600 15px Consolas,monospace;color:#e0e8f3}.cap a{margin-left:12px;color:#b6cddd;text-decoration:none}
.stage{width:100%;height:clamp(260px,49vh,495px);background:linear-gradient(#354658,#47586b);display:block}
input{accent-color:#ffb96a;cursor:pointer}#scrub{width:100%;margin:17px 0 9px}#stops{display:flex;gap:6px;flex-wrap:wrap}
#stops button{padding:3px 8px;font-size:12px;color:#aec1d7}#stops button.current{border-color:#efb167;color:#ffce8f}
.tools{margin:16px 0;gap:12px}.tools label{margin-left:auto}footer{border-top:1px solid #2a3c4e;padding-top:12px}
@media(max-width:760px){.stage{height:38vw}.cap{padding:6px}.cap strong{font-size:13px}.cap a{margin-left:4px}
button,select{padding:5px 8px}.grid{gap:5px}main{padding:12px}.tools{gap:6px}}
</style>
<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>__ART__</defs></svg>
<main>
<header><h1><b>R02</b>　机械终结者 · 动作对照</h1><small>双皮肤同步　/　30 FPS　/　元件本地坐标</small></header>
<nav aria-label="动作"></nav>
<div class="row"><div><span id="now"></span><span id="phase"></span><span id="event"></span></div><output id="counter"></output></div>
<div class="grid"></div>
<input type="range" min="1" step="1" id="scrub" aria-label="帧号">
<div id="stops"></div>
<div class="tools">
<button id="play">暂停</button><button id="back">上一帧</button><button id="next">下一帧</button>
<select id="speed" aria-label="播放速度"><option value=".25">0.25×</option><option value=".5">0.5×</option><option value="1" selected>1×</option></select>
<label><input type="checkbox" id="guides" checked> 显示判定参考框</label>
</div>
<footer><span>空格 播放或暂停　·　← → 逐帧　·　点击阶段跳转</span><span>攻击按时间轴顺序展示，预览不执行 AS2。</span></footer>
</main>
<script>
const list=__DATA__, skins=['t600_iron','city_boss'], $=sel=>document.querySelector(sel);
const scale=__SCALE__, matrix="matrix("+[-scale,0,0,scale,__TX__,__TY__].join(" ")+")";
let sequence=[], cursor=0, playing=false, clock=0, lastClip=null;
const panels=skins.map((skin,n)=>{
  const card=document.createElement('article');
  card.innerHTML='<div class="cap"><strong>'+skin.toUpperCase()+'</strong><span><a target="_blank">接触表</a><a target="_blank">GIF</a></span></div>'+
    '<svg class="stage" role="img" aria-label="'+skin+'"><path d="M-250 0 H250" stroke="#92a6b9" stroke-width=".55"/>'+
    '<path d="M0 0v4" stroke="#ffc585" stroke-width="1"/><g class="bones" transform="'+matrix+'"></g></svg>';
  $('.grid').append(card);
  return card;
});
const pad=n=>String(n).padStart(2,'0');
function paint(){
  const [c,i]=sequence[cursor], f=i+1, [body,box]=c.frames[i];
  const phase=Object.keys(c.phases).map(Number).filter(x=>x<=f).pop();
  $('#now').textContent=c.name+'　F'+pad(f);
  $('#phase').textContent=c.phases[phase];
  $('#event').textContent=box?'HIT':c.moves.includes(f)?'MOVE':'';
  $('#counter').textContent=(c.offset?'主轴 F'+(f+c.offset)+'　':'')+pad(cursor+1)+' / '+sequence.length;
  $('#scrub').value=cursor+1;
  for(const el of $('#stops').children)el.classList.toggle('current',el.dataset.phase===c.name+phase);
  panels.forEach((panel,n)=>{
    if(lastClip!==c){
      panel.querySelector('svg').setAttribute('viewBox',c.view.join(' '));
      panel.querySelectorAll('a').forEach((a,j)=>a.href=c.name+'_'+skins[n]+(j?'.gif':'_sheet.png'));
    }
    let parts=body.map(([k,m])=>'<use href="#s'+n+k+'" transform="matrix('+m.join(' ')+')"/>').join('');
    if(box && $('#guides').checked)parts+='<g transform="matrix('+box.join(' ')+')"><rect x="-50" y="-50" width="100" height="100" stroke="#ff7565" stroke-width="2.5" fill="#ff4f40" fill-opacity=".12"/><circle r="3" fill="#ff8d75"/></g>';
    panel.querySelector('.bones').innerHTML=parts;
  });
  lastClip=c;
}
function run(value){
  playing=value;clock=performance.now();$('#play').textContent=playing?'暂停':'播放';
}
function seek(index){
  run(false);cursor=(index+sequence.length)%sequence.length;paint();
}
function choose(n){
  sequence=[];cursor=0;$('#stops').replaceChildren();
  [...$('nav').children].forEach((b,i)=>b.setAttribute('aria-pressed',String(i===n)));
  for(const c of n?[list[n-1]]:list.slice(0,2)){
    const base=sequence.length;
    c.frames.forEach((_,i)=>sequence.push([c,i]));
    for(const [key,label] of Object.entries(c.phases)){
      const b=document.createElement('button');
      b.textContent='F'+pad(+key)+'  '+label;b.dataset.phase=c.name+key;
      b.onclick=()=>seek(base+Number(key)-1);$('#stops').append(b);
    }
  }
  $('#scrub').max=sequence.length;clock=performance.now();paint();
}
['击倒 → 起身',...list.map(c=>c.name)].forEach((x,n)=>{
  const b=document.createElement('button');b.textContent=x;b.onclick=()=>choose(n);$('nav').append(b);
});
$('#scrub').oninput=e=>seek(+e.target.value-1);$('#play').onclick=()=>run(!playing);
$('#next').onclick=()=>seek(cursor+1);$('#back').onclick=()=>seek(cursor-1);$('#guides').onchange=paint;
document.onkeydown=e=>{
  if(e.target.matches('select,input[type=checkbox]'))return;
  if(e.code==='Space'){e.preventDefault();run(!playing)}
  if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();seek(cursor+(e.key==='ArrowRight'?1:-1))}
};
function tick(now){
  if(playing){
    const step=1000/(30*Number($('#speed').value)), k=Math.floor((now-clock)/step);
    if(k>0){clock+=step*k;cursor=(cursor+k)%sequence.length;paint()}
  }
  requestAnimationFrame(tick);
}
choose(0);run(!matchMedia('(prefers-reduced-motion: reduce)').matches);requestAnimationFrame(tick);
</script></html>"""
    page = page.replace("__ART__", "".join(definitions)).replace("__DATA__", json.dumps(timeline, ensure_ascii=False))
    page = page.replace("__TX__",str(rig.MASTER_TX)).replace("__TY__",str(-rig.MASTER_SCALE*rig.GROUND_CLIP_Y))
    return page.replace("__SCALE__",str(rig.MASTER_SCALE))


def build(check_only=False):
    if not __debug__:
        raise RuntimeError("Run without -O so the XFL checks are enabled.")
    manifest = BASE/"audit_report.json"
    jobs = clips()
    if check_only:
        saved = json.loads(manifest.read_text(encoding="utf8"))
        files = {c.key:xr.XFLClip(c.path, BASE/"reference_xfl") for c in jobs}
    else:
        PREVIEW.mkdir(exist_ok=True)
        files = {c.key:c.export() for c in jobs}
    results = [verify_clip(c,files[c.key]) for c in jobs]
    motion = verify_motion(files)
    for i, (c, audit) in enumerate(zip(jobs,results,strict=True)):
        for j, skin in enumerate(SKINS):
            for l,s,n,m in files[c.key].eval_frame(0):
                if s in xr.SYMBOL_TO_SVG:
                    assert (BASE/"skins"/skin/(xr.SYMBOL_TO_SVG[s]+".svg")).is_file()
            if check_only:
                item = saved["clips"][i]["previews"][j]
                assert item["skin"] == skin
                for name in ("gif","sheet_png"):
                    assert sha(BASE/item[name]) == item[name+"_sha256"], item[name]
            else:
                item = preview(c, files[c.key], skin)
                for name in ("gif","sheet_png"):
                    item[name+"_sha256"] = sha(BASE/item[name])
                item.update(ok=True, warnings=[])
            audit["previews"].append(item)
        print(f'{c.key}   {audit["frames"]}f   {len(audit["body_layers"])} layers   '
              f'max {audit["max_step_deg"]:.3f} deg   OK', flush=True)
    index = PREVIEW/"index.html"
    html = review_page(jobs, files)
    if check_only:
        assert index.read_text(encoding="utf8") == html
    else:
        index.write_text(html, encoding="utf8")
    report = dict(ok=True, warnings=[], angle_jumps_over_120=[], determinant_flips=[],
                  unknown_symbols=[], fps=30, skins=SKINS, main_clips=6, segments=2,
                  sheets=2*len(results), gifs=2*len(results),
                  frames_per_skin=sum(v["frames"] for v in results),
                  max_step_deg=max(v["max_step_deg"] for v in results),
                  workbench_sha256={p.name:sha(p) for p in sorted((BASE/"workbench").glob("*.py"))},
                  checks=motion, clips=results, review_page="previews/index.html",
                  scope="XFLClip.audit + per-frame XML readback + dual-skin rendering. No CS6 publish or live AS2 runtime test.")
    payload = json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False)
    if check_only:
        assert json.loads(payload) == saved, "Audit manifest differs from files on disk"
    else:
        manifest.write_text(payload+"\n", encoding="utf8")
    print(f'PASS   {len(results)} XML   {report["frames_per_skin"]} frames/skin   0 warnings')


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--check", action="store_true", help="只回读现有 XFL 并校验交付物摘要")
    build(cli.parse_args().check)
