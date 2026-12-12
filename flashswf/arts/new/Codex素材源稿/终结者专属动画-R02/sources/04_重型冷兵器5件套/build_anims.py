#!/usr/bin/env python3
"""R02 / 终结者兵器. Rebuild local XFL, audit the serialized tracks and render at 30 fps."""
from __future__ import annotations

import argparse
import json
import math
import os
import tempfile
from dataclasses import replace
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from workbench import xfl_render as render
from workbench import xfl_rig as rig


OUT, PREVIEW, REF = Path("output"), Path("previews"), Path("reference_xfl")
BASE = "终结者兵器/"
END = "_parent.动画完毕();"
START = rig.ATTACK_MOVE_INIT_AS2 + '\ngotoAndPlay("a" + random(3));'
SEGMENTS = (("a0_断头重劈", 2, 35), ("a1_斜劈重斩", 36, 69), ("a2_拖地上挑", 70, 104))
JUMP_LABELS = {1: "起跳", 9: "滞空", 20: "砸地死停", 25: "液压起立"}
HITS = {15: -40, 16: 65, 17: 122, 49: -34, 50: 54, 51: 118, 83: 45, 84: -45, 85: -95}
BLADE = ((16, -26), (24, -255), (-14, -295), (-32, -240), (-26, -26))
TIP = BLADE[2]
SCALE = .35
# Asset names are historical. Symbol 122 (far_*) is the foreground right leg.
RIGHT, LEFT = (-17, 0), (36, 0)
POMMEL = (0, 31)
REST = (0, 3, 1, 1, 1, 8, 3, 57)
M = rig.MASTER_SCALE


def linear(track, f):
    """Piecewise actuator stroke in joint space. Repeated knots are mechanical stops."""
    prev = None
    for at, values in track.items():
        if at == f:
            return values
        if at > f:
            t, start = prev
            w = (f - t) / (at - t)
            return tuple(a + (b - a) * w for a, b in zip(start, values, strict=True))
        prev = at, values
    raise ValueError(f"Frame {f} outside authored track")


def game(mat, local=(0, 0)):
    return rig.clip_to_game(*rig._xf(mat, *local))


def axis(m):
    # The rig faces left. In the reflected game view, blade local -Y maps to (c,-d).
    return math.degrees(math.atan2(-m[3], m[2]))


def wrap(a):
    return (a + 180) % 360 - 180


def pose(values, *, support=True, free=(-8, 26), right=RIGHT, left=LEFT, toes=(0, 0),
         gaze=2, tremor=0, wrist_bias=0):
    """Body, shoulder lift, world forearm direction and world blade direction, in degrees."""
    dx, dy, pelvis, spine, chest, lift, forearm, edge = values
    # The neutral wrist extends the forearm. A small bias clears the visor on the cut.
    # blade_angle is relative to the hand, not a world angle.
    _, grip0 = rig._bone_vec(rig.LOC_N_HD_WR, rig.LOC_N_HD_GRIP)
    wrist = rig.ANG0_N_FA - grip0 - wrist_bias
    hd_rot = 180 - forearm - rig.ANG0_N_FA + wrist
    # Use the chord to the actual off-axis tip. Reserve 0.0002 px for XFL rounding.
    radius = M * SCALE * math.hypot(*TIP)
    shake = math.degrees(2 * math.asin(min(tremor, 1.5 - .0002) / (2 * radius)))
    p = rig.Pose(root_dx=dx, root_dy=dy, pelvis_pitch=pelvis, spine_pitch=spine,
                 chest_pitch=chest, head_pitch=gaze - (pelvis + spine + chest),
                 far_foot_ik=right, near_foot_ik=left, far_foot=toes[0], near_foot=toes[1],
                 near_shoulder=lift, near_elbow=90 - lift - forearm, near_wrist=wrist,
                 far_shoulder=free[0], far_elbow=90 - free[0] - free[1], far_wrist=-10,
                 weapon="blade", blade_scale=SCALE, two_hand_blade=support,
                 blade_angle=edge + 25 + hd_rot + shake)
    if support:
        # Solve to the second palm, not the origin of its wrist. The rig's generic
        # pommel offset is only approximate when a blade inverts during a cut.
        ev = rig.evaluate_pose(p)
        sh = rig._xf(ev["胸"][1], *rig.LOC_CHEST_FAR_SH)
        goal = rig._xf(ev["主武器"][1], *POMMEL)
        palm, palm0 = rig._bone_vec(rig.LOC_F_HD_WR, rig.LOC_F_HD_GRIP)
        p.far_wrist = rig.ANG0_F_FA - palm0
        length = rig.LEN_F_FA + palm
        _, _, el = rig.solve_2bone_ik(sh, goal, rig.LEN_F_UA, length, -1)
        wr = tuple(x + (y-x) * rig.LEN_F_FA / length for x, y in zip(el, goal))
        p.far_hand_ik = rig.clip_to_game(*wr)
    return p


def idle():
    # 0.8 px total stroke with a short, damped valve tick. Keep the boots fixed.
    ticks = {0:(0,), 4:(0,), 6:(.45,), 8:(.8,), 9:(.54,), 10:(.72,), 14:(.72,),
             18:(.48,), 22:(.24,), 24:(.24,), 26:(0,), 27:(.13,), 28:(0,), 32:(0,)}
    return [pose((0, 3+linear(ticks, i)[0], *REST[2:])) for i in range(32)]


# Profiles are sampled cyclically. Each support phase translates at constant speed.
# Toe angle is only applied off the ground. The extra shoe offset is a perspective
# offset between the two hip sockets, not a layer swap during the passing pose.
WALK_LOAD = (3.6,4,3.4,3.8,3.55,3.15,2.8,2.45,2.05,1.8,1.6,1.5,1.5,1.6,1.9,2.45)
RUN_LOAD = (5.7,6,4.7,5.35,4.5,3,1.65,1,1.8,2.95,4.35)
WALK_RETURN = {0:(-22.5,0,0), 2:(-27,4,10), 4:(-26,8,16), 7:(-14,11,9),
               9:(-1,12,2), 12:(18,10,-7), 14:(25,6,-8), 15:(25,4,-5), 16:(22.5,0,0)}
RUN_RETURN = {0:(-28,0,0), 1:(-34,6,15), 2:(-36,14,29), 3:(-35,20,32),
              4:(-30,23,28), 5:(-19,24,17), 6:(-5,24,7), 7:(10,21,0),
              8:(24,16,-9), 9:(32,11,-12), 10:(33,7,-8), 11:(28,0,0)}


def travel(run):
    load, swing, reach = (RUN_LOAD, RUN_RETURN, 28) if run else (WALK_LOAD, WALK_RETURN, 22.5)
    half = len(load)

    def boot(phase, center):
        if phase < half:
            return (center + reach * (1 - 2 * phase / half), 0), 0
        x, up, tilt = linear(swing, phase - half)
        return (center + x, -up), tilt

    poses = []
    for i in range(2 * half):
        right, toes_r = boot(i, -1.6)
        left, toes_l = boot((i + half) % (2*half), 19.8)
        t = i % half
        # Off arm counters the right boot. Main arm remains loaded even at full reach.
        sway = math.cos(math.pi * (i - .6) / half)
        trail = math.cos(math.pi * (i - 1.8) / half)
        if run:
            body = (0, load[t], 4, 4.5, 4.5, -49 - 4*sway, 101 + 1.3*trail, 127 + 1.2*trail)
            free = (11 + 26*sway, -25 - 21*sway)
        else:
            body = (0, load[t], 2, 1, 2, 5 - 5*sway, 3 + 2*trail, 62 + 2*trail)
            free = (-10 + 19*sway, 28 - 15*sway)
        poses.append(pose(body, support=False, free=free, right=right, left=left,
                          toes=(toes_r, toes_l), gaze=3 if run else 2))
    return poses


def jump():
    # f6..19 are airborne. Rapid vertical descent; no rebound after f20.
    body = {
        1:REST, 3:(0,11,3,2,1,8,-3,53), 4:(0,11,3,2,1,8,-3,53),
        5:(0,2,2,1,1,8,-10,49), 6:(0,-13,1,1,0,6,-16,45), 9:(0,-44,0,1,0,4,-24,40),
        11:(0,-50,0,1,0,3,-25,38), 13:(0,-51,0,1,0,3,-25,38),
        15:(0,-46,1,1,1,4,-23,40), 17:(0,-31,2,1,1,5,-19,44),
        18:(0,-20,2,1,1,6,-15,46), 19:(0,-7,2,1,1,7,-10,49),
        20:(0,16,5,2,2,12,-4,53), 24:(0,16,5,2,2,12,-4,53),
        32:REST,
    }
    # Relative to the moving root. Foreground boot tucks first and farther.
    legs = {6:(-14,4,5,34,2,4), 9:(-8,18,10,30,6,4),
            12:(-6,20,9,29,8,4), 14:(-6,20,8,29,8,4), 17:(-9,10,4,30,5,4),
            19:(-17,3,0,36,3,0)}
    poses = []
    for f in range(1, 33):
        values = linear(body, f)
        dy = values[1]
        if 6 <= f <= 19:
            x, up, a, x2, up2, b = linear(legs, f)
            kw = dict(right=(x,dy-up), left=(x2,dy-up2), toes=(a,b))
        else:
            kw = {}
        shock = {20:0, 21:1.5, 22:-.85, 23:.45, 24:0}.get(f, 0)
        # Brief lateral shudder with zero vertical rebound. Boots remain planted.
        poses.append(pose((shock, *values[1:]), **kw))
    return poses


# Every row is in game space. dx, dy, pelvis, spine, chest, shoulder, forearm, blade.
# Use independent pressure strokes. No interpolated frames between impact angles.
DOWN = {
    2:REST, 3:REST, 4:(-1,3.4,1,0,0,13,2,30), 5:(-2,3.8,0,0,0,24,2,-25),
    6:(-3,4,-1,0,0,46,-24,-54), 7:(-3,4,-2,-1,0,78,-47,-77),
    8:(-3,4,-2,-1,0,91,-63,-97), 9:(-3,4,-2,-1,-1,144,-85,-115),
    10:(-3,4,-2,-1,-1,150,-91,-131),
    11:(-3,4,-2,-1,-1,161,-94,-142), 13:(-3,4,-2,-1,-1,161,-94,-142),
    14:(-1,3.5,0,0,0,147,-81,-108),
    15:(3,4,2,2,1,75,-73,-40), 16:(7,7,4,3,2,60,6,65),
    17:(9,10,5,3,2,32,36,122), 22:(9,10,5,3,2,32,36,122),
    24:(8,9,5,3,2,35,16,110), 27:(6,7,4,2,2,38,3,92),
    30:(4,5,3,2,1,28,1,77), 35:REST,
}
CROSS = {
    36:REST, 37:REST, 38:(-1,4,1,1,1,4,1,30), 39:(-2,5,1,1,0,0,2,-25),
    40:(-3,5,0,1,0,4,-24,-53), 41:(-4,5,0,0,0,8,-63,-99),
    42:(-4,5,-1,0,-1,24,-88,-117), 43:(-4,5,-1,0,-1,50,-105,-136),
    44:(-4,5,-1,0,-1,65,-118,-147),
    45:(-4,5,-1,0,-1,82,-125,-157), 47:(-4,5,-1,0,-1,82,-125,-157),
    48:(-1,5,1,1,0,88,-66,-102),
    49:(4,6,3,2,1,57,-69,-34), 50:(8,8,5,3,2,43,12,54),
    51:(10,11,6,3,2,40,30,118), 56:(10,11,6,3,2,40,30,118),
    58:(9,10,5,3,2,41,14,108), 61:(7,8,4,2,2,36,1,93),
    65:(4,5,2,2,1,22,1,75), 69:REST,
}
RISE = {
    70:REST, 71:REST, 73:(-1,5,2,1,1,10,-2,75), 75:(-2,6,2,1,1,11,-5,94),
    77:(-3,8,3,2,1,9,16,116), 78:(-3,9,3,2,1,5,47,130),
    79:(-3,10,3,2,1,3,78,138), 81:(-3,10,3,2,1,3,78,138),
    82:(-2,9,3,2,1,9,38,127),
    83:(2,7,3,2,2,52,-10,45), 84:(5,5,2,1,1,75,-78,-45),
    85:(4,4,0,0,0,100,-54,-95), 90:(4,4,0,0,0,100,-54,-95),
    94:(3,4,1,0,0,90,-48,-81), 98:(2,4,1,1,0,57,-24,-54),
    100:(1,3.5,1,1,1,37,0,-31), 101:(1,3.5,1,1,1,27,-2,25),
    104:REST,
}
OFF_ARM = {36:(-71,30), 38:(-54,16), 42:(-17,-14), 45:(3,-44), 47:(3,-44),
           48:(-3,-38), 49:(-16,-12), 50:(-30,21), 51:(-42,43), 56:(-42,43),
           62:(-56,36), 69:(-71,30)}


def attacks():
    poses = [pose(REST)]
    for (name, start, end), track in zip(SEGMENTS, (DOWN, CROSS, RISE)):
        for f in range(start, end+1):
            # Movement is arrested at contact. Only the edge chatters about the bolted grip.
            j = f - (start + 16)
            shock = (1.5, -.94, .56, -.25, 0)[j] if 0 <= j < 5 else 0
            alt = track is CROSS and f not in (36, 69)
            kwargs = dict(support=False, free=linear(OFF_ARM, f)) if alt else {}
            bias = {14:8, 15:28, 16:10, 42:-8, 43:-15, 44:-24, 45:-35, 46:-35, 47:-35,
                    48:10, 49:18, 50:8, 83:7, 84:28, 85:8,
                    86:8, 87:8, 88:8, 89:8, 90:8, 91:6, 92:4, 93:2}.get(f, 0)
            poses.append(pose(linear(track, f), tremor=shock, wrist_bias=bias, **kwargs))
    return poses


def hitbox(frame, p):
    # Use one projected blade envelope per active frame. Symbol 195 is represented
    # by the workbench as a centred 100 x 100 template. Include the edge stroke.
    mat = rig.evaluate_pose(p)["主武器"][1]
    xs, ys = zip(*(game(mat, pt) for pt in BLADE))
    return rig.HitboxEvent(frame, duration=1, gx=(max(xs)+min(xs))/2, gy=(max(ys)+min(ys))/2,
                           scale_x=(max(xs)-min(xs)+6)/(100*M), scale_y=(max(ys)-min(ys)+6)/(100*M),
                           damage_expr="_parent._parent.刀攻击力", hit_fx="刀砍火花")


def export():
    source = {}
    mount = rig.write_blade_mount_xml(Path("output/刀架.xml"))
    source[mount] = []
    for name, poses in (("站立",idle()), ("行走",travel(False)), ("跑",travel(True)), ("跳",jump())):
        keys = [rig.Keyframe(f,p,tween=False) for f,p in enumerate(poses,1)]
        if name == "跳":
            for k in keys:
                k.label = JUMP_LABELS.get(k.frame,"")
            keys[-1].script = END
        path = rig.export_xfl_clip(BASE+name, keys, OUT/("兵器"+name+".xml"), len(poses))
        source[path] = poses

    action = attacks()
    labels = {start:n[:2] for n,start,_ in SEGMENTS}
    ends = {end for _,_,end in SEGMENTS}
    keys = [rig.Keyframe(f,p,tween=False, label=labels.get(f,""), script=END if f in ends else "")
            for f,p in enumerate(action,1)]
    boxes = [hitbox(f,action[f-1]) for f in HITS]
    moves = [rig.MoveEvent(start+12, slow_speed=5, fast_speed=25) for _,start,_ in SEGMENTS]
    path = rig.export_xfl_clip(BASE+"攻击",keys,OUT/"兵器攻击.xml",104,boxes,moves,init_script=START)
    source[path] = action
    for name, start, end in SEGMENTS:
        def relative(events):
            return [replace(e,frame=e.frame-start+1) for e in events if start <= e.frame <= end]
        path = rig.export_xfl_clip(BASE+name,relative(keys),OUT/"segments"/(name+".xml"),
                                   end-start+1,relative(boxes),relative(moves),init_script=rig.ATTACK_MOVE_INIT_AS2)
        source[path] = action[start-1:end]
    return source


# XFL is the only input to the preview. Use the supplied SVG renderer at 2x, with
# a fixed camera per clip and enough headroom for the 280 px overhead arc.
BACK = "#222c37"
STEEL = "#9db2c2"
AMBER = "#ffb24d"
WHITE = "#edf3f5"
BLUE = "#61c6ce"
PANEL = "#101821"
SKIN_A, SKIN_B = "city_heavy", "t600_iron"
FONT = Path(os.environ.get("WINDIR", r"C:\Windows")) / "Fonts"


def font(px, chinese=False):
    path = FONT / ("msyhbd.ttc" if chinese else "consolab.ttf")
    return ImageFont.truetype(str(path) if path.exists() else "DejaVuSans.ttf", px)


def camera(stem):
    # tile w, h, anchor x, logical ground y, zoom, columns
    if stem == "刀架":
        return (420, 310, 210, 239, .67, 1)
    if stem == "兵器跑":
        return (266, 260, 139, 227, 1.17, 6)
    if stem == "兵器跳":
        return (230, 318, 70, 283, 1.12, 8)
    if stem in ("兵器站立","兵器行走"):
        return (200, 264, 72, 228, 1.18, 8)
    return (294, 360, 121, 326, 1.09, 8 if stem=="兵器攻击" else 7)


def master_f(stem, f):
    return next((f + start - 1 for name,start,end in SEGMENTS if stem == name), f)


def stage_tag(stem, f):
    t = master_f(stem, f)
    if stem=="兵器攻击" or stem.startswith("a"):
        if t == 1:
            return "INIT", STEEL
        for name,start,end in SEGMENTS:
            if start<=t<=end:
                phase = t-start
                state, color = (("LOAD", STEEL) if phase<9 else ("LOCK", BLUE) if phase<=11
                                else ("CUT", AMBER) if phase==12 else ("HIT", AMBER) if phase<=15
                                else ("STOP", BLUE) if phase<=20 else ("RESET", STEEL))
                return name[:2].upper()+" "+state, color
    if stem=="兵器跳":
        return ("LIFT", STEEL) if t<9 else ("AIR", STEEL) if t<20 else ("LOCK", AMBER) if t<25 else ("RISE", BLUE)
    return {"刀架":"MOUNT", "兵器站立":"IDLE", "兵器行走":"WALK", "兵器跑":"RUN"}[stem], STEEL


def svg(clip, i, cache, cam):
    cw,ch,x,y,z,_ = cam
    w,h,ox,oy,zoom = 2*cw,2*ch,2*x,2*y,2*z
    if clip.name == BASE+"刀架":
        # Symbol 126 loads equipment at runtime. Only the workbench stand-in exists here.
        body = render.WEAPON_PROPS[clip.name]
        return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}">'
                f'<rect width="100%" height="100%" fill="{BACK}"/>'
                f'<path d="M0 {oy}h{w} M{ox} 0v{h}" stroke="#455865" stroke-width="2" stroke-dasharray="6 8"/>'
                f'<g transform="translate({ox} {oy}) scale({-zoom} {zoom})">{body}</g>'
                f'<circle cx="{ox}" cy="{oy}" r="8" fill="none" stroke="{AMBER}" stroke-width="3"/></svg>')
    art = render.build_frame_svg(clip,i,cache,width=w,height=h,bg=BACK,show_guides=False,
                                  origin_x=ox,origin_y=oy-zoom*(M*rig.GROUND_CLIP_Y + rig.MASTER_TY),zoom=zoom)
    feet = [game(mat,rig.LOC_F_FT_SOLE if lname=="远脚" else rig.LOC_N_FT_SOLE)
            for lname,sym,inst,mat in clip.eval_frame(i) if sym=="Symbol 123"]
    ground = oy + 5*zoom
    shadow = "".join(f'<ellipse cx="{ox+(gx-2)*zoom:.2f}" cy="{ground:.1f}" rx="{zoom*(14-gy*.1):.1f}" '
                     f'ry="{3.6*zoom}" fill="#080e14" opacity="{.64/(1+abs(gy)/7):.2f}"/>' for gx,gy in feet)
    base = (f'<path d="M0 {ground}h{w}v{h-ground}H0Z" fill="#1b242e"/>'
            f'<path d="M0 {ground}h{w}" fill="none" stroke="#455662" stroke-width="1.8"/>'+shadow)
    return art.replace("/>", "/>"+base, 1)


def stamp(tile, stem, f, count, angle):
    w,h = tile.size
    d = ImageDraw.Draw(tile)
    tag, color = stage_tag(stem, f)
    t = master_f(stem, f)
    d.rectangle((0,0,w-1,4),fill=color if color!=STEEL else "#33424f")
    d.rectangle((0,h-40,w,h),fill=PANEL)
    d.text((16,h-21), f"F{f:03}",font=font(25),fill=WHITE,anchor="lm")
    if stem.startswith("a"):
        d.text((96,h-21), f"/ {t:03}",font=font(21),fill=STEEL,anchor="lm")
    d.text((w//2,h-21), tag,font=font(23),fill=color,anchor="mm")
    if angle is not None:
        d.text((w-14,h-21), f"{angle:+.0f}°",font=font(24),fill=color,anchor="rm")
    else:
        d.text((w-16,h-21), "0,0",font=font(23),fill=AMBER,anchor="rm")
    d.rectangle((0,h-3,int(w*f/count),h-1), fill=color)


def sheet_header(board, title, subtitle):
    d=ImageDraw.Draw(board)
    d.rectangle((0,0,7,50), fill=AMBER)
    d.text((21,24), title, font=font(19,True), fill=WHITE, anchor="lm")
    d.text((board.width-18,26), subtitle, font=font(14), fill=STEEL, anchor="rm")


def gif_ms(n):
    # GIF stores centiseconds. Distribute rounding over the sequence (30,40,30...).
    return [10*(round((i+1)*100/30)-round(i*100/30)) for i in range(n)]


def preview(clip, skin, dest, *, gif=True):
    dest.mkdir(parents=True,exist_ok=True)
    stem = clip.xml_path.stem
    prefix = stem if skin == SKIN_A else f"{skin}_{stem}"
    cache = {p.stem:render.load_svg_inner(p) for p in (Path("skins")/skin).glob("s*.svg")}
    cam = camera(stem)
    cw,ch,_,_,_,cols = cam
    n = clip.total_frames
    board=Image.new("RGB",(cols*cw+2*(cols-1),52+(ch+2)*math.ceil(n/cols)),PANEL)
    name = stem if stem.startswith("a") or stem == "刀架" else clip.name
    title = "R02    /    " + name.replace("_","   ")
    sub = f"{skin.upper()}   /   {n:03} F   /   30 FPS"
    if stem == "刀架":
        sub = "SYMBOL 126   /   PROXY"
    elif stem.startswith("a"):
        sub = "LOCAL / MASTER    +    BLADE AXIS      |      "+sub
    sheet_header(board,title,sub)
    seq=[]
    with tempfile.TemporaryDirectory(prefix="r02_") as td:
        svgs = [Path(td)/f"{i:03}.svg" for i in range(n)]
        pngs = [s.with_suffix(".png") for s in svgs]
        for i,src in enumerate(svgs):
            src.write_text(svg(clip,i,cache,cam), encoding="utf-8")
        render.rasterize_svgs(svgs,pngs)
        for i,png in enumerate(pngs):
            with Image.open(png) as img:
                tile = img.convert("RGB")
            theta = next((axis(m) for k,_,_,m in clip.eval_frame(i) if k=="主武器"),None)
            stamp(tile,stem,i+1,n,theta)
            row,col=divmod(i,cols)
            board.paste(tile.resize((cw,ch),Image.Resampling.LANCZOS),(col*(cw+2),52+row*(ch+2)))
            if gif:
                seq.append(tile.quantize(colors=256,dither=Image.Dither.NONE))
    sheet = dest/(prefix+"_sheet.png")
    board.save(sheet)
    result = {"skin":skin,"sheet_png":sheet.as_posix(),"sheet_frames":n}
    if gif:
        movie = dest/(prefix+".gif")
        seq[0].save(movie,save_all=True,append_images=seq[1:],loop=0,duration=gif_ms(n),optimize=False)
        with Image.open(movie) as g:
            assert g.n_frames==n
            elapsed=0
            for i in range(n):
                g.seek(i)
                elapsed += g.info["duration"]
        assert elapsed==sum(gif_ms(n))
        result.update(gif=movie.as_posix(),gif_ms=elapsed)
    return result


def blade_metrics(draw):
    m = draw["主武器"]
    phi = rig._aim_deg(game(draw["主前臂"],rig.LOC_N_FA_EL),game(draw["主前臂"],rig.LOC_N_FA_WR))
    theta = axis(m)
    diff = abs(wrap(theta-phi))
    return {"axis_deg":round(theta,3), "forearm_deg":round(phi,3),
            "acute_deg":round(min(diff,180-diff),3),
            "tip_game":[round(x,3) for x in game(m,TIP)]}


def frame_mats(clip, f):
    return {k:m for k,_,_,m in clip.eval_frame(f-1)}


def impact_sheet(clip, out):
    """Draw exported hit regions independently of the uncluttered animation previews."""
    cache = {p.stem:render.load_svg_inner(p) for p in (Path("skins")/SKIN_A).glob("s*.svg")}
    cam = (215,319,57,281,1,3)
    w,h,ox,oy,z = [v*2 for v in cam[:5]]
    board = Image.new("RGB",(3*w+4,52+3*(h+2)),PANEL)
    sheet_header(board, "R02    /    兵器攻击    /    命中帧", "CITY_HEAVY    /    SYMBOL 195    /    BLADE AXIS    /    ACUTE ANGLE")
    with tempfile.TemporaryDirectory() as td:
        ss = [Path(td)/f"hit{f}.svg" for f in HITS]
        ps = [s.with_suffix(".png") for s in ss]
        for f,s in zip(HITS,ss):
            s.write_text(svg(clip,f-1,cache,cam),encoding="utf-8")
        render.rasterize_svgs(ss,ps)
        for idx,(f,png) in enumerate(zip(HITS,ps)):
            with Image.open(png) as img:
                tile = img.convert("RGB")
            d=ImageDraw.Draw(tile)
            mats=frame_mats(clip,f)
            def pt(k, local):
                x,y=game(mats[k],local)
                return (round(ox+x*z),round(oy+y*z))
            box=[pt("打击判定",(50,-50)),pt("打击判定",(-50,50))]
            d.rectangle(box,outline=AMBER,width=2)
            line = [pt("主前臂",a) for a in (rig.LOC_N_FA_EL,rig.LOC_N_FA_WR)]
            d.line(line,fill=BLUE,width=3)
            for x,y in line:
                d.ellipse((x-4,y-4,x+4,y+4),fill=BLUE)
            data=blade_metrics(mats)
            tag,_=stage_tag("兵器攻击",f)
            d.rectangle((0,h-47,w,h),fill=PANEL)
            d.text((14,h-24),f"{tag[:2]}  F{f:03}",fill=WHITE,font=font(20),anchor="lm")
            d.text((w-147,h-24),f"{data['axis_deg']:+.0f}°",fill=AMBER,font=font(23),anchor="lm")
            d.text((w-17,h-24),f"{data['acute_deg']:.0f}°",fill=BLUE,font=font(23),anchor="rm")
            row,col=divmod(idx,3)
            board.paste(tile,((w+2)*col,52+(h+2)*row))
    board.save(out)


def bounds(values):
    a=list(values)
    return [round(min(a),4),round(max(a),4)]


def rotation(mat):
    return math.degrees(math.atan2(mat[1],mat[0]))


def verify_action(c, start, end, combined):
    # Compare the deserialized symbol, matrix, draw order, and instance name on
    # every frame. Standalone cuts have local labels and no random branch.
    full = c.name==BASE+"攻击"
    sections = SEGMENTS if full else [s for s in SEGMENTS if s[1]==start]
    local = lambda t: t-start+1
    assert c.total_frames==end-start+1
    assert c.labels=={a-start:n[:2] for n,a,_ in sections}
    assert c.scripts=={0:[START if full else rig.ATTACK_MOVE_INIT_AS2],
                       **{b-start:[END] for n,a,b in sections}}
    if not full:
        for i in range(c.total_frames):
            assert c.eval_frame(i)==combined.eval_frame(start-1+i)
    scripts={}
    for layer in c.layers:
        name=layer.get("name")
        if name in ("打击判定","攻击位移"):
            scripts[name]={}
            for fr in layer.findall(".//x:DOMFrame",render.NS):
                code=fr.find(".//x:script", render.NS)
                if code is not None:
                    assert int(fr.get("duration","1"))==1
                    scripts[name][int(fr.get("index"))+1]=code.text
    assert list(scripts["攻击位移"])==[local(a+12) for _,a,_ in sections]
    assert list(scripts["打击判定"])==[local(t) for t in HITS if start<=t<=end]
    for code in scripts["攻击位移"].values():
        assert "_parent.攻击时移动(5,25);" in code
    for code in scripts["打击判定"].values():
        assert "子弹威力 = _parent._parent.刀攻击力;" in code and '击中后子弹的效果 = "刀砍火花";' in code
    holds=[]
    hits={}
    for name,a,b in sections:
        first=local(a)
        lock,contact=first+9,first+15
        assert c.eval_frame(lock-1)==c.eval_frame(lock)==c.eval_frame(lock+1)
        if name.startswith("a2"):
            assert abs(axis(frame_mats(c,lock)["主武器"])-138)<.001
        else:
            assert axis(frame_mats(c,lock)["主武器"])<-110
        for i in range(contact-2,contact+1):
            mats=frame_mats(c,i)
            meta=blade_metrics(mats)
            assert abs(meta["axis_deg"]-HITS[start+i-1])<.001
            assert abs(meta["axis_deg"])>20 and meta["acute_deg"]>=30
            box=mats["打击判定"]
            corners=[game(box,pt) for pt in ((50,-50),(-50,50))]
            for pt in BLADE:
                x,y=game(mats["主武器"],pt)
                assert corners[0][0]+2.95<x<corners[1][0]-2.95
                assert corners[0][1]+2.95<y<corners[1][1]-2.95
            meta.update(master_frame=start+i-1,box_game=[[round(x,3),round(y,3)] for x,y in corners])
            hits[i]=meta
        base=frame_mats(c,contact)
        stop=[]
        for i in range(contact+1,contact+6):
            other=frame_mats(c,i)
            for k in ("胯","胸","头","主上臂","主前臂","主手","远脚","近脚"):
                assert other[k]==base[k], (k,i)
            displacement=math.dist(game(base["主武器"],TIP),game(other["主武器"],TIP))
            assert displacement<=1.5
            stop.append(round(displacement,3))
        assert stop[0]==1.5 and all(a>b for a,b in zip(stop,stop[1:]))
        holds.append({"label":name[:2],"lock":[lock,lock+2],"brake":[contact+1,contact+5],
                      "tip_displacement_px":stop})
    return {"moves":list(scripts["攻击位移"]), "hits":hits, "holds":holds,
            "standalone_matches_combined":True if not full else None}


def verify(c, ps, combined):
    data=c.audit()
    assert data["ok"] and not data["angle_jumps_over_120"], data
    stem=c.xml_path.stem
    data["xml"]=c.xml_path.as_posix()
    if not ps:
        assert c.name==BASE+"刀架" and c.total_frames==1
        assert c.eval_frame(0)[0][1:3]==("Symbol 126","刀")
        assert 'unit.刀_装扮' in c.xml_path.read_text(encoding="utf-8")
        return data
    expected={"兵器站立":32,"兵器行走":32,"兵器跑":22,"兵器跳":32,"兵器攻击":104,
              **{n:b-a+1 for n,a,b in SEGMENTS}}
    assert c.name==BASE+stem.removeprefix("兵器")
    assert c.total_frames==len(ps)==expected[stem]
    order = [k for k,_ in c.layer_tracks if k in rig.DEFAULT_LAYER_ORDER]
    assert order==[k for k in rig.DEFAULT_LAYER_ORDER if k!="副武器"]
    assert order.index("远大腿")<order.index("胯")<order.index("近大腿")
    for name,frames in c.layer_tracks:
        pos=0
        for fr in frames:
            assert fr["index"]==pos and fr["duration"]>=1 and not fr["tween"]
            pos+=fr["duration"]
        assert pos==c.total_frames
    loop=stem in ("兵器站立","兵器行走","兵器跑")
    attack=stem=="兵器攻击" or stem.startswith("a")
    prev=frame_mats(c,c.total_frames) if loop else {}
    turns=[]
    yvals=[]; angles=[]; gaps=[]; grips=[]; palms=[]; pinned=[]; contact=[]
    tips=[]; torso=[]; head=[]; shoulder=[]
    cw,ch,xo,yo,z,_=camera(stem)
    for f,p in enumerate(ps,1):
        draws=c.eval_frame(f-1)
        byname={k:(sym,ins) for k,sym,ins,_ in draws}
        assert byname["远大腿"][0]=="Symbol 122" and byname["近大腿"][0]=="Symbol 120"
        assert byname["主武器"]==(BASE+"刀架","刀") and p.weapon=="blade"
        m=frame_mats(c,f)
        for k,mat in m.items():
            assert all(math.isfinite(v) for v in mat)
            assert mat[0]*mat[3]-mat[1]*mat[2]>0
            if k in prev:
                turns.append((abs(wrap(rotation(mat)-rotation(prev[k]))),k,f))
        prev=m
        # Reconstruct absolute and relative torso angles from the XML.
        pelvis=-rotation(m["胯"])
        abdomen=-rotation(m["腹"])-3.1
        total=-rotation(m["胸"])-6.6
        spine=abdomen-pelvis
        chest=total-abdomen
        assert -6.001<=pelvis<=12.001 and -5.001<=spine<=6.001 and -5.001<=chest<=6.001
        assert abs(total)<=14.001
        torso.append((pelvis,spine,chest,total))
        dy=(rig._xf(m["胯"],*rig.LOC_PELVIS_WAIST)[1]-rig._W_WAIST[1])*M
        assert abs(dy-p.root_dy)<.001
        yvals.append(dy)
        head.append(game(m["头"],rig.LOC_HEAD_NECK)[1])
        shoulder.append(game(m["胸"],rig.LOC_CHEST_NEAR_SH)[1])
        soles=[]
        for k,socket,target in (("远脚",rig.LOC_F_FT_SOLE,p.far_foot_ik), ("近脚",rig.LOC_N_FT_SOLE,p.near_foot_ik)):
            soles.append(rig._xf(m[k],*socket)[1])
            if target[1]==0:
                pinned.append(math.dist(game(m[k],socket),target))
                assert abs(soles[-1]-rig.GROUND_CLIP_Y)<.001
        if attack or stem=="兵器站立":
            assert p.far_foot_ik==RIGHT and p.near_foot_ik==LEFT
        if loop or attack or (stem=="兵器跳" and (f<=5 or f>=20)):
            assert abs(max(soles)-rig.GROUND_CLIP_Y)<.001
        contact.append(max(soles))
        a=blade_metrics(m)
        angles.append(a["axis_deg"])
        gaps.append(a["acute_deg"])
        grips.append(math.dist(game(m["主手"],rig.LOC_N_HD_GRIP),game(m["主武器"])))
        if p.two_hand_blade:
            palms.append(math.dist(game(m["副手"],rig.LOC_F_HD_GRIP),game(m["主武器"],POMMEL)))
        if attack and not 36<=master_f(stem,f)<=69:
            assert p.two_hand_blade
        tips.append(game(m["主武器"],TIP)[1])
        for pt in BLADE:
            x,y=game(m["主武器"],pt)
            assert y<0 and 2<xo+z*x<cw-2 and 3<yo+z*y<ch-20, (stem,f,x,y)
    peak,k,frame=max(turns)
    assert peak<120 and max(grips+palms+pinned)<.001
    assert min(abs(a) for a in angles)>20
    if attack:
        assert min(gaps)>25
        first=master_f(stem,1)
        data["action"]=verify_action(c,first,first+c.total_frames-1,combined)
    elif stem=="兵器跳":
        assert c.labels=={f-1:l for f,l in JUMP_LABELS.items()} and c.scripts=={31:[END]}
        assert bounds(yvals[19:24])==[16,16] and all(a>b for a,b in zip(yvals[23:],yvals[24:]))
        assert max(yvals[23+i]-yvals[24+i] for i in range(8))<1.626
        data["landing"]={"lock":[20,24],"shock_x_px":[p.root_dx for p in ps[19:24]],"lift":[25,32]}
    elif loop:
        assert min(yvals)>.999 and max(yvals)<6.001
        assert max(yvals)-min(yvals)<={"兵器站立":.801,"兵器行走":4.001,"兵器跑":5.001}[stem]
        assert not c.scripts
    data["checks"]={
        "foreground_122_above_pelvis_above_120":True,
        "loop_boundary_included":loop, "determinant_flips":0,
        "max_adjacent_rotation":{"deg":round(peak,3),"layer":k,"to_frame":frame},
        "root_dy_px":bounds(yvals), "head_y_span_px":round(max(head)-min(head),3),
        "shoulder_y_span_px":round(max(shoulder)-min(shoulder),3),
        "pitch_deg":dict(zip(("pelvis","spine","chest","total"),map(bounds,zip(*torso)))),
        "lowest_foot_y_by_rig_sockets":bounds(contact), "max_planted_error_px":round(max(pinned),6),
        "blade_tip_height_px":bounds(-y for y in tips),"min_abs_axis_deg":min(map(abs,angles)),
        "min_acute_deg":min(gaps), "max_grip_error_px":round(max(grips),6),
        "two_hand_frames":len(palms),"max_support_grip_error_px":round(max(palms),6) if palms else None}
    return data


def main():
    os.chdir(Path(__file__).resolve().parent)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check",action="store_true",help="Rebuild and validate XML only, without overwriting previews or report")
    args=parser.parse_args()
    if not __debug__:
        raise RuntimeError("Use Python without -O so that validation stays enabled.")
    source=export()
    clips={path:render.XFLClip(path,REF) for path in source}
    master=clips[OUT/"兵器攻击.xml"]
    data=[]
    for path,c in clips.items():
        row=verify(c,source[path],master)
        print(f"{row['clip']}  {row['frames']}f  OK",flush=True)
        data.append(row)
    if args.check:
        return
    report={"ok":all(row["ok"] for row in data), "fps":30, "warnings":[],
            "angle_jumps_over_120":[], "determinant_flips":[], "unknown_symbols":[],
            "scope":"XFLClip.audit + per-frame serialized transforms + sharp/Pillow previews. No CS6 or in-game playback.",
            "camera":"Game facing right. Positive blade angles are clockwise from +X, using mount local -Y.",
            "foot_note":"Raw XFLClip.audit uses (18,17.5) for both soles. Rig sockets use (18,17.5) for Symbol 122 and (18,22.4) for Symbol 120.",
            "clips":data, "previews":[]}
    for path,c in clips.items():
        skins=[SKIN_A,SKIN_B] if path.stem in ("兵器跑",SEGMENTS[0][0]) else [SKIN_A]
        for skin in skins:
            print("Rendering",path,skin,flush=True)
            item=preview(c,skin,PREVIEW)
            report["previews"].append({"xml":path.as_posix(),**item})
    overlay=PREVIEW/"命中帧_sheet.png"
    impact_sheet(master,overlay)
    report["hit_overlay"]=overlay.as_posix()
    Path("audit_report.json").write_text(json.dumps(report,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    print(f"Verified {len(data)} XML files and {len(report['previews'])} previews.",flush=True)


if __name__=="__main__":
    main()

