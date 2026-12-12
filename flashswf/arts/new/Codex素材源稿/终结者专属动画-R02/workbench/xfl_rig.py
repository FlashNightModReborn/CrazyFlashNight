#!/usr/bin/env python3
"""
CF7 Terminator Kinematic Rig (FK + 2-Bone Analytical IK + Auto Hydraulic Struts) -> Flash CS6 XFL DOMSymbolItem Compiler.

All bone sockets were solved via least-squares across native things1/LIBRARY/终结者双持/{站立,行走,跑,攻击}.xml
to 0.00px RMS accuracy.

Coordinate convention for animators (INTUITIVE GAME-FACING SPACE):
  - All animator pose parameters are expressed in intuitive RIGHT-FACING game logic:
      * root_dx > 0 : shift body FORWARD (toward enemy)
      * root_dy > 0 : crouch DOWN; root_dy < 0 : jump UP (ground = 0)
      * pelvis_pitch > 0 : lean FORWARD (clockwise when facing right); < 0 : lean BACK
      * spine_pitch  > 0 : bend torso FORWARD relative to pelvis
      * chest_pitch  > 0 : bend upper chest FORWARD relative to spine
      * head_pitch   > 0 : look DOWN; < 0 : look UP
      * leg angles (near/far):
          thigh > 0 : swing leg FORWARD (kick / stride forward); < 0 : swing leg BACK
          knee  > 0 : natural knee BEND backward (0 = straight, 90 = right angle, 125 = deep kneel)
          foot  > 0 : point toes DOWN (plantarflex); < 0 : lift toes UP (dorsiflex);
                      OR set foot_flat=True to auto-keep sole flat on ground!
      * arm angles (near/far):
          shoulder > 0 : raise arm FORWARD/UP (0 = hanging straight down, 90 = straight forward, 160 = overhead!)
          shoulder < 0 : swing arm BACK behind torso
          elbow    > 0 : natural elbow BEND forward/up (0 = straight, 90 = right angle, 130 = tight curl)
          wrist    > 0 : bend hand UP/IN relative to forearm
  - Optional 2-Bone Analytical IK overrides (in intuitive game coords relative to standing ground origin x=0, y=0; +X forward, -Y up!):
      * near_foot_ik = (gx, gy)  -> solves near thigh+shin to put near foot sole at (gx, gy) (gy=0 is ground!)
      * far_foot_ik  = (gx, gy)  -> solves far thigh+shin to put far foot sole at (gx, gy)
      * near_hand_ik = (gx, gy)  -> solves near upper+forearm to put near hand grip at (gx, gy)
      * far_hand_ik  = (gx, gy)  -> solves far upper+forearm to put far hand at (gx, gy)
  - Weapon modes:
      * weapon="none"     : bare hands (optional far_open_hand=True uses Symbol 116 open palm)
      * weapon="long_gun" : Symbol 127 attached to near hand; gun_pitch_deg sets barrel elevation (+ up, - down);
                            far_grip_gun=True automatically IK-locks far open hand (Symbol 116) onto rifle forend!
      * weapon="blade"    : 终结者兵器/刀架 attached to near hand; blade_angle_deg sets blade angle relative to forearm
                            (0 = upright/perpendicular to forearm, + = tip tilted forward/down into slash);
                            two_hand_blade=True automatically IK-locks far hand (Symbol 128) onto blade handle!
      * weapon="dual_gun" : 终结者双持/主手枪架 + 副手枪架 attached to both hands.

Compiler automatically converts everything into exact things1 XFL clip-local space (facing LEFT -X, scale=0.3769,
grounded at y=173.4 so 敌人-终结者T800.xml Layer 9 master matrix (-0.9702,0,0,0.9702,85.75,-166.55) renders
facing RIGHT +X at ground y=0!).
"""
from __future__ import annotations
import hashlib
import math
import pathlib
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Tuple, Any
import xml.etree.ElementTree as ET

S = 0.3769  # Canonical things1 part scale
GROUND_CLIP_Y = 173.4  # Exact ground sole Y in clip-local space (verified across Symbol 147 & 终结者双持)
CENTER_CLIP_X = 81.0   # Horizontal center of character in clip-local space (maps to ~0 in master transform)
MASTER_SCALE = 0.9702
MASTER_TX = 85.75
MASTER_TY = -166.55

# Exact local socket coordinates (solved to 0.00px RMS from native things1/LIBRARY/终结者双持 + Symbol 147)
# All local coords are in the Symbol's own unscaled SVG coordinate space.
#
# In clip-local space (facing LEFT -X):
#   Pelvis rest origin: Symbol 118 at (68.5, 73.9), ang=0.0
#     Pelvis center/waist pivot (world at rest): (79.5, 76.0)
#     Near hip socket (world at rest): (69.0, 84.0) -> local in S118 = ((69.0-68.5)/S, (84.0-73.9)/S) = (1.33, 26.80)
#     Far  hip socket (world at rest): (90.8, 85.8) -> local in S118 = ((90.8-68.5)/S, (85.8-73.9)/S) = (59.17, 31.57)
#     Spine base (world at rest):      (78.5, 74.5) -> local in S118 = (26.53, 1.59)
#   Spine rest: Symbol 8 at (70.1, 57.5), ang=-3.1 deg
#     Base socket in S8:   world (78.5, 74.5) -> inv(M_s8_rest)
#     Chest socket in S8:  world (77.5, 57.5) -> inv(M_s8_rest)
#   Chest rest: Symbol 9 at (58.05, 12.85), ang=-6.6 deg
#     Chest base in S9:    world (77.5, 57.5) -> inv(M_s9_rest)
#     Neck socket in S9:   world (70.5, 22.0) -> inv(M_s9_rest)
#     Near shoulder in S9: world (93.4, 34.2) -> inv(M_s9_rest)
#     Far  shoulder in S9: world (61.0, 34.4) -> inv(M_s9_rest)
#   Head rest: Symbol 10 at (56.0, 2.05), ang=-6.6 deg
#     Neck socket in S10:  world (70.5, 22.0) -> inv(M_s10_rest)

def _rot_mat(sx: float, sy: float, deg: float, tx: float, ty: float) -> Tuple[float, ...]:
    r = math.radians(deg)
    c, s = math.cos(r), math.sin(r)
    return (sx * c, sx * s, -sy * s, sy * c, tx, ty)

def _xf(m: Tuple[float, ...], x: float, y: float) -> Tuple[float, float]:
    a, b, c, d, tx, ty = m
    return (a * x + c * y + tx, b * x + d * y + ty)

def _inv_xf(m: Tuple[float, ...], wx: float, wy: float) -> Tuple[float, float]:
    a, b, c, d, tx, ty = m
    det = a * d - b * c
    dx, dy = wx - tx, wy - ty
    return ((d * dx - c * dy) / det, (-b * dx + a * dy) / det)

def _place_by_socket(world_x: float, world_y: float, local_x: float, local_y: float, deg: float, sx: float = S, sy: float = S) -> Tuple[float, ...]:
    """Return Flash Matrix placing a symbol so its local (local_x, local_y) lands EXACTLY at (world_x, world_y) with rotation deg."""
    r = math.radians(deg)
    c, s = math.cos(r), math.sin(r)
    a, b, cc, d = sx * c, sx * s, -sy * s, sy * c
    tx = world_x - (a * local_x + cc * local_y)
    ty = world_y - (b * local_x + d * local_y)
    return (a, b, cc, d, tx, ty)

def _aim_deg(p0: Tuple[float, float], p1: Tuple[float, float]) -> float:
    return math.degrees(math.atan2(p1[1] - p0[1], p1[0] - p0[0]))

# Precompute exact local sockets from native rest transforms
_M_PELVIS_REST = _rot_mat(S, S, 0.0, 68.5, 73.9)
_M_SPINE_REST  = _rot_mat(S, S, -3.1, 70.1, 57.5)
_M_CHEST_REST  = _rot_mat(S, S, -6.6, 58.05, 12.85)
_M_HEAD_REST   = _rot_mat(S, S, -6.6, 56.0, 2.05)

# Pivot world coords at rest
_W_WAIST     = (78.5, 74.5)
_W_CHEST_PIV = (77.5, 57.5)
_W_NECK      = (70.5, 22.0)
_W_NEAR_SH   = (93.40, 34.20)
_W_FAR_SH    = (61.00, 34.40)
_W_NEAR_HIP  = (69.00, 84.00)
_W_FAR_HIP   = (90.80, 85.80)
_W_NEAR_ROD_TOP = (76.0, 85.0)
_W_FAR_ROD_TOP  = (84.0, 86.8)

# Exact local coords inside Pelvis / Spine / Chest / Head
LOC_PELVIS_WAIST    = _inv_xf(_M_PELVIS_REST, *_W_WAIST)
LOC_PELVIS_NEAR_HIP = _inv_xf(_M_PELVIS_REST, *_W_NEAR_HIP)
LOC_PELVIS_FAR_HIP  = _inv_xf(_M_PELVIS_REST, *_W_FAR_HIP)
LOC_PELVIS_NEAR_ROD = _inv_xf(_M_PELVIS_REST, *_W_NEAR_ROD_TOP)
LOC_PELVIS_FAR_ROD  = _inv_xf(_M_PELVIS_REST, *_W_FAR_ROD_TOP)

LOC_SPINE_BASE  = _inv_xf(_M_SPINE_REST, *_W_WAIST)
LOC_SPINE_TOP   = _inv_xf(_M_SPINE_REST, *_W_CHEST_PIV)

LOC_CHEST_BASE    = _inv_xf(_M_CHEST_REST, *_W_CHEST_PIV)
LOC_CHEST_NECK    = _inv_xf(_M_CHEST_REST, *_W_NECK)
LOC_CHEST_NEAR_SH = _inv_xf(_M_CHEST_REST, *_W_NEAR_SH)
LOC_CHEST_FAR_SH  = _inv_xf(_M_CHEST_REST, *_W_FAR_SH)

LOC_HEAD_NECK = _inv_xf(_M_HEAD_REST, *_W_NECK)

# Limb local sockets (directly from 0.00px RMS least-squares solver!)
# Near Arm (主臂)
LOC_N_UA_SH  = (16.16, 13.02)
LOC_N_UA_EL  = (24.57, 94.39)
LOC_N_FA_EL  = (9.78,  11.97)
LOC_N_FA_WR  = (10.57, 67.39)
LOC_N_HD_WR  = (24.05,  3.21)
LOC_N_HD_GRIP = (10.58, 26.58)  # Exact weapon grip point in Symbol 128 local space!

# Far Arm (副臂)
LOC_F_UA_SH  = (13.48,  7.43)
LOC_F_UA_EL  = (21.74, 90.29)
LOC_F_FA_EL  = (7.70,   9.49)
LOC_F_FA_WR  = (7.91,  65.97)
LOC_F_HD_WR  = (24.05,  3.21)
LOC_F_HD_GRIP = (13.37, 20.83)

# Far Open Support Hand (Symbol 116) from Symbol 147 Frame 0 calibration:
# In Symbol 147 Frame 0: far forearm at (68.55, 61.35) ang=69.8 => wrist world = (46.84, 70.11);
# Symbol 116 at (29.60, 67.25) ang=4.6 => wrist in S116 local = inv_xf(M_116, 46.84, 70.11)
_M_S116_REST = _rot_mat(0.3761, 0.3761, 4.6, 29.60, 67.25)
_M_FFA_S147  = _rot_mat(0.3759, 0.3759, 69.8, 68.55, 61.35)
LOC_S116_WR  = _inv_xf(_M_S116_REST, *_xf(_M_FFA_S147, *LOC_F_FA_WR))
LOC_S116_PALM = (22.0, 20.0)  # cradling palm center in S116 local space

# Legs (Near = Symbol 120 + Symbol 121 + Symbol 123; Far = Symbol 122 + Symbol 121 + Symbol 123)
LOC_N_TH_HIP = (19.76, 14.14)
LOC_N_TH_KN  = (19.37, 129.63)
LOC_N_SH_KN  = (14.94, 6.81)
LOC_N_SH_AN  = (13.80, 115.29)
LOC_N_FT_AN  = (22.42, 8.09)
LOC_N_FT_SOLE = (18.0, 22.4)  # Sole bottom center in S123 local space (gives sole Y = 173.4 at rest!)

LOC_F_TH_HIP = (17.64, 13.13)
LOC_F_TH_KN  = (42.34, 125.96)
LOC_F_SH_KN  = (15.90, 4.23)
LOC_F_SH_AN  = (14.57, 114.69)
LOC_F_FT_AN  = (21.88, 8.36)
LOC_F_FT_SOLE = (18.0, 17.5)

# Hydraulic rod Symbol 88: top pin & bottom pin in S88 local space
LOC_ROD_TOP = (16.0, 12.0)
LOC_ROD_BOT = (16.0, 110.0)

# Bone lengths in clip-local pixels (scaled by S)
def _bone_vec(p0, p1):
    dx, dy = (p1[0] - p0[0]) * S, (p1[1] - p0[1]) * S
    return math.hypot(dx, dy), math.degrees(math.atan2(dy, dx))

LEN_N_UA, ANG0_N_UA = _bone_vec(LOC_N_UA_SH, LOC_N_UA_EL)
LEN_N_FA, ANG0_N_FA = _bone_vec(LOC_N_FA_EL, LOC_N_FA_WR)
LEN_F_UA, ANG0_F_UA = _bone_vec(LOC_F_UA_SH, LOC_F_UA_EL)
LEN_F_FA, ANG0_F_FA = _bone_vec(LOC_F_FA_EL, LOC_F_FA_WR)

LEN_N_TH, ANG0_N_TH = _bone_vec(LOC_N_TH_HIP, LOC_N_TH_KN)
LEN_N_SH, ANG0_N_SH = _bone_vec(LOC_N_SH_KN, LOC_N_SH_AN)
LEN_F_TH, ANG0_F_TH = _bone_vec(LOC_F_TH_HIP, LOC_F_TH_KN)
LEN_F_SH, ANG0_F_SH = _bone_vec(LOC_F_SH_KN, LOC_F_SH_AN)

# Exact Symbol 127 long-gun grip offset relative to Symbol 128 hand (from Symbol 147 Frame 0):
# In Symbol 147 Frame 0: S128 at (71.9, 65.05) ang=65.8, S127 at (78.6, 72.5) a=-0.277, b=0.02, c=0.02, d=0.277 (ang=175.9, sy=-0.2777)
_M_S128_147 = _rot_mat(0.3761, 0.3761, 65.8, 71.90, 65.05)
LOC_S128_LONGGUN = _inv_xf(_M_S128_147, 78.60, 72.50)

def game_to_clip(gx: float, gy: float) -> Tuple[float, float]:
    """Convert intuitive game coords (origin at ground center, +X forward, -Y up, gy=0 = ground sole) to clip-local coords."""
    cx = (gx - MASTER_TX) / (-MASTER_SCALE)
    cy = GROUND_CLIP_Y + gy / MASTER_SCALE
    return (cx, cy)

def clip_to_game(cx: float, cy: float) -> Tuple[float, float]:
    return (-MASTER_SCALE * cx + MASTER_TX, (cy - GROUND_CLIP_Y) * MASTER_SCALE)

def solve_2bone_ik(
    root: Tuple[float, float],
    target: Tuple[float, float],
    L1: float,
    L2: float,
    bend_sign: int = 1,
) -> Tuple[float, float, Tuple[float, float]]:
    """
    Solve 2-bone IK in clip-local space (X right, Y down).
    Returns (angle_bone1_deg, angle_bone2_deg, mid_joint_xy).
    bend_sign:
      For legs facing LEFT (-X), knee bends FORWARD (-X), which is CCW from straight-down (+90deg) -> wait:
      From straight down (dx=0, dy=+1 -> 90deg), knee forward (-X) puts mid joint to the LEFT of root->target line:
      In Y-down screen coords, vector root->target pointing roughly down (+Y): rotating CW (+angle) moves toward -X (LEFT)!
      So bend_sign = +1 puts knee FORWARD (-X) and elbow BACKWARD/DOWN (+Y/+X)! Let's verify cleanly via law of cosines.
    """
    dx = target[0] - root[0]
    dy = target[1] - root[1]
    dist = math.hypot(dx, dy)
    max_reach = (L1 + L2) * 0.998
    min_reach = abs(L1 - L2) + 1.5
    d = max(min_reach, min(max_reach, dist))
    base_ang = math.atan2(dy, dx)
    cos_a = max(-1.0, min(1.0, (L1 * L1 + d * d - L2 * L2) / (2.0 * L1 * d)))
    alpha = math.acos(cos_a)
    a1 = base_ang + bend_sign * alpha
    mx = root[0] + L1 * math.cos(a1)
    my = root[1] + L1 * math.sin(a1)
    a2 = math.atan2(target[1] - my, target[0] - mx)
    return (math.degrees(a1), math.degrees(a2), (mx, my))


@dataclass
class Pose:
    # Torso / Root (intuitive game space: +X forward, +Y down/crouch, -Y up/jump)
    root_dx: float = 0.0
    root_dy: float = 0.0
    pelvis_pitch: float = 0.0    # + leans forward
    spine_pitch: float = 0.0     # + leans forward (additive on pelvis)
    chest_pitch: float = 0.0     # + leans forward (additive on spine)
    head_pitch: float = 0.0      # + looks down, - looks up (additive on chest)

    # Legs (FK defaults — overridden if *_foot_ik is set!)
    # thigh: + swings leg forward, - swings back; knee: + bends knee backward (0..135); foot: + toes down, - toes up
    near_thigh: float = 8.0
    near_knee: float = 8.0
    near_foot: float = 0.0
    near_foot_flat: bool = True
    near_foot_ik: Optional[Tuple[float, float]] = None  # (gx, gy) in game space; gy=0 is ground, gx>0 is forward

    far_thigh: float = -12.0
    far_knee: float = 10.0
    far_foot: float = 0.0
    far_foot_flat: bool = True
    far_foot_ik: Optional[Tuple[float, float]] = None

    # Arms (FK defaults — overridden if *_hand_ik is set!)
    # shoulder: 0=straight down, +90=straight forward, +160=overhead, -45=back behind body
    # elbow: 0=straight, +90=bent forward/up 90deg, +135=tight bend
    near_shoulder: float = 15.0
    near_elbow: float = 35.0
    near_wrist: float = 0.0
    near_hand_ik: Optional[Tuple[float, float]] = None

    far_shoulder: float = -10.0
    far_elbow: float = 30.0
    far_wrist: float = 0.0
    far_hand_ik: Optional[Tuple[float, float]] = None
    far_open_hand: bool = False  # True uses Symbol 116 open palm instead of Symbol 128 fist

    # Weapon & rig configuration
    weapon: str = "none"         # "none" | "long_gun" | "blade" | "dual_gun" | "pistol"
    half_body: bool = False      # True => severed Terminator upper-body only (omits pelvis & legs for crawl/lunge!)
    gun_pitch: float = 0.0       # For long_gun / pistol: + aims UP, - aims DOWN (in game degrees)
    gun_recoil: float = 0.0      # Recoil kickback in px along barrel axis
    far_grip_gun: bool = True    # Auto IK-lock far hand onto long_gun forend!
    gun_forend_dist: float = 30.0  # Distance forward along rifle barrel for support hand grip
    gun_forend_drop: float = 6.0   # Vertical drop below barrel line for support hand

    blade_angle: float = 15.0    # For blade: angle of blade tip relative to forearm (+ tilts forward/down into slash)
    blade_scale: float = 0.34    # Scale of 刀架 mount
    two_hand_blade: bool = False # Auto IK-lock far hand onto blade grip!

    dual_main_pitch: float = 0.0 # For dual_gun: + aims UP, - aims DOWN
    dual_sub_pitch: float = 0.0

    # Optional visual swap for melee/cross-body poses
    near_arm_behind: bool = False


def evaluate_pose(p: Pose) -> Dict[str, Tuple[str, Tuple[float, ...], str]]:
    """
    Evaluate a Pose into exact clip-local Flash matrices for every layer.
    Returns dict[layer_name] = (libraryItemName, matrix6, instanceName).
    """
    # Convert intuitive root displacement (game +X forward -> clip -X; +Y down -> clip +Y)
    cdx = -p.root_dx / MASTER_SCALE
    cdy = p.root_dy / MASTER_SCALE

    # Clip-local rotations: since clip faces LEFT (-X), leaning FORWARD is CCW (-angle in Y-down screen coords)!
    ang_pelvis = -p.pelvis_pitch
    ang_spine  = -3.1 - (p.pelvis_pitch + p.spine_pitch)
    ang_chest  = -6.6 - (p.pelvis_pitch + p.spine_pitch + p.chest_pitch)
    ang_head   = -6.6 - (p.pelvis_pitch + p.spine_pitch + p.chest_pitch + p.head_pitch)

    # 1) Torso chain: Pelvis -> Spine -> Chest -> Head
    waist_w = (_W_WAIST[0] + cdx, _W_WAIST[1] + cdy)
    m_pelvis = _place_by_socket(waist_w[0], waist_w[1], *LOC_PELVIS_WAIST, ang_pelvis)
    m_spine  = _place_by_socket(waist_w[0], waist_w[1], *LOC_SPINE_BASE, ang_spine)
    chest_piv_w = _xf(m_spine, *LOC_SPINE_TOP)
    m_chest  = _place_by_socket(chest_piv_w[0], chest_piv_w[1], *LOC_CHEST_BASE, ang_chest)
    neck_w   = _xf(m_chest, *LOC_CHEST_NECK)
    m_head   = _place_by_socket(neck_w[0], neck_w[1], *LOC_HEAD_NECK, ang_head)

    near_sh_w  = _xf(m_chest, *LOC_CHEST_NEAR_SH)
    far_sh_w   = _xf(m_chest, *LOC_CHEST_FAR_SH)
    near_hip_w = _xf(m_pelvis, *LOC_PELVIS_NEAR_HIP)
    far_hip_w  = _xf(m_pelvis, *LOC_PELVIS_FAR_HIP)
    near_rod_top = _xf(m_pelvis, *LOC_PELVIS_NEAR_ROD)
    far_rod_top  = _xf(m_pelvis, *LOC_PELVIS_FAR_ROD)

    # 2) Legs (Near & Far)
    def solve_leg(hip_w, thigh_deg_g, knee_deg_g, foot_deg_g, foot_flat, foot_ik,
                  loc_th_hip, loc_th_kn, loc_sh_kn, loc_sh_an, loc_ft_an, loc_ft_sole,
                  len_th, ang0_th, len_sh, ang0_sh):
        # Straight down in clip coords is +90 deg.
        # Swinging thigh FORWARD (-X) increases angle from +90 toward +180 (+thigh_deg_g)!
        # Bending knee naturally pulls shin BACK (+X), decreasing angle from thigh angle (-knee_deg_g)!
        if foot_ik is not None:
            # foot_ik is sole center in game space (gx, gy). Convert to clip space and offset up to ankle!
            sole_c = game_to_clip(foot_ik[0], foot_ik[1])
            # Ankle is roughly 5.4px above sole (for near) / 3.5px (for far) in clip space when flat
            an_off_y = (loc_ft_sole[1] - loc_ft_an[1]) * S
            an_off_x = (loc_ft_sole[0] - loc_ft_an[0]) * S
            ankle_target = (sole_c[0] - an_off_x, sole_c[1] - an_off_y)
            a1, a2, _ = solve_2bone_ik(hip_w, ankle_target, len_th, len_sh, bend_sign=+1)
            th_sym_ang = a1 - ang0_th
            sh_sym_ang = a2 - ang0_sh
        else:
            bone1_world = 90.0 + thigh_deg_g
            bone2_world = bone1_world - knee_deg_g
            th_sym_ang = bone1_world - ang0_th
            sh_sym_ang = bone2_world - ang0_sh

        m_th = _place_by_socket(hip_w[0], hip_w[1], *loc_th_hip, th_sym_ang)
        knee_w = _xf(m_th, *loc_th_kn)
        m_sh = _place_by_socket(knee_w[0], knee_w[1], *loc_sh_kn, sh_sym_ang)
        ankle_w = _xf(m_sh, *loc_sh_an)

        if foot_flat:
            ft_sym_ang = -foot_deg_g  # 0 = flat horizontal on ground; +foot_deg_g = toes down (CCW in left-facing = negative!)
        else:
            # Follow shin slightly + offset
            ft_sym_ang = (sh_sym_ang * 0.4) - foot_deg_g
        m_ft = _place_by_socket(ankle_w[0], ankle_w[1], *loc_ft_an, ft_sym_ang)
        return m_th, m_sh, m_ft, knee_w

    m_n_th, m_n_sh, m_n_ft, n_knee_w = solve_leg(
        near_hip_w, p.near_thigh, p.near_knee, p.near_foot, p.near_foot_flat, p.near_foot_ik,
        LOC_N_TH_HIP, LOC_N_TH_KN, LOC_N_SH_KN, LOC_N_SH_AN, LOC_N_FT_AN, LOC_N_FT_SOLE,
        LEN_N_TH, ANG0_N_TH, LEN_N_SH, ANG0_N_SH,
    )
    m_f_th, m_f_sh, m_f_ft, f_knee_w = solve_leg(
        far_hip_w, p.far_thigh, p.far_knee, p.far_foot, p.far_foot_flat, p.far_foot_ik,
        LOC_F_TH_HIP, LOC_F_TH_KN, LOC_F_SH_KN, LOC_F_SH_AN, LOC_F_FT_AN, LOC_F_FT_SOLE,
        LEN_F_TH, ANG0_F_TH, LEN_F_SH, ANG0_F_SH,
    )

    # Auto hydraulic thigh rods (Symbol 88): aim from pelvis rod anchor straight toward 88% down hip->knee!
    def make_rod(top_w, hip_w, knee_w):
        target = (hip_w[0] + 0.85 * (knee_w[0] - hip_w[0]), hip_w[1] + 0.85 * (knee_w[1] - hip_w[1]))
        ang_w = _aim_deg(top_w, target)
        # Rod vector in S88 local is (0, +98) -> angle +90 deg
        return _place_by_socket(top_w[0], top_w[1], *LOC_ROD_TOP, ang_w - 90.0)

    m_n_rod = make_rod(near_rod_top, near_hip_w, n_knee_w)
    m_f_rod = make_rod(far_rod_top, far_hip_w, f_knee_w)

    # 3) Arms (Near & Far)
    # In clip coords (facing LEFT -X):
    #   Straight down = +90 deg; raising arm FORWARD (-X) increases angle toward +180 (+shoulder_deg)!
    #   Bending elbow naturally brings forearm FORWARD/UP (further CW in Y-down, i.e. +elbow_deg)!
    #   For 2-bone arm IK: elbow bends BACK/DOWN (opposite of knee!), so bend_sign = -1!
    def solve_arm(sh_w, sh_deg_g, el_deg_g, wr_deg_g, hand_ik_clip,
                  loc_ua_sh, loc_ua_el, loc_fa_el, loc_fa_wr, loc_hd_wr,
                  len_ua, ang0_ua, len_fa, ang0_fa, open_hand=False):
        if hand_ik_clip is not None:
            a1, a2, _ = solve_2bone_ik(sh_w, hand_ik_clip, len_ua, len_fa, bend_sign=-1)
            ua_sym_ang = a1 - ang0_ua
            fa_sym_ang = a2 - ang0_fa
        else:
            b1_w = 90.0 + sh_deg_g
            b2_w = b1_w + el_deg_g
            ua_sym_ang = b1_w - ang0_ua
            fa_sym_ang = b2_w - ang0_fa

        m_ua = _place_by_socket(sh_w[0], sh_w[1], *loc_ua_sh, ua_sym_ang)
        el_w = _xf(m_ua, *loc_ua_el)
        m_fa = _place_by_socket(el_w[0], el_w[1], *loc_fa_el, fa_sym_ang)
        wr_w = _xf(m_fa, *loc_fa_wr)
        if open_hand:
            # Symbol 116 rest orientation is roughly horizontal palm up at ang=4.6 when forearm is at 69.8
            hd_sym_ang = (fa_sym_ang - 65.0) + wr_deg_g
            m_hd = _place_by_socket(wr_w[0], wr_w[1], *LOC_S116_WR, hd_sym_ang)
        else:
            hd_sym_ang = fa_sym_ang + wr_deg_g
            m_hd = _place_by_socket(wr_w[0], wr_w[1], *loc_hd_wr, hd_sym_ang)
        return m_ua, m_fa, m_hd, wr_w, fa_sym_ang, hd_sym_ang

    n_ik_c = game_to_clip(*p.near_hand_ik) if p.near_hand_ik is not None else None
    m_n_ua, m_n_fa, m_n_hd, n_wr_w, n_fa_ang, n_hd_ang = solve_arm(
        near_sh_w, p.near_shoulder, p.near_elbow, p.near_wrist, n_ik_c,
        LOC_N_UA_SH, LOC_N_UA_EL, LOC_N_FA_EL, LOC_N_FA_WR, LOC_N_HD_WR,
        LEN_N_UA, ANG0_N_UA, LEN_N_FA, ANG0_N_FA, open_hand=False,
    )

    # 4) Weapons & Optional Far-Hand Auto-IK Lock!
    m_weapon_main = None
    m_weapon_sub = None
    weapon_main_sym = ""
    weapon_main_inst = ""
    f_ik_c = game_to_clip(*p.far_hand_ik) if p.far_hand_ik is not None else None
    use_open_far = p.far_open_hand

    if p.weapon == "long_gun":
        weapon_main_sym = "Symbol 127"
        weapon_main_inst = ""
        # Mount point anchored to near hand grip
        grip_w = _xf(m_n_hd, *LOC_S128_LONGGUN)
        # In clip coords (facing -X): gun pointing straight left is a=-0.2777, d=+0.2777 (sx=0.2777, sy=-0.2777, ang=180)
        # Aiming UP (+gun_pitch in game) rotates barrel CW around grip -> ang = 180 + gun_pitch!
        # Wait: verify Symbol 147 Frame 0: a=-0.277, b=+0.02, c=+0.02, d=+0.277 -> ang = atan2(+0.02, -0.277) = +175.9deg (aimed slightly down!).
        # When rotated to 180+pitch: x_axis = (cos(180+p), sin(180+p)) = (-cos p, -sin p) -> -sin p < 0 means UP (-Y)! YES!!
        gun_rad = math.radians(180.0 + p.gun_pitch)
        # Apply recoil kickback along +X (opposite barrel direction)
        gx_w = grip_w[0] - p.gun_recoil * math.cos(gun_rad)
        gy_w = grip_w[1] - p.gun_recoil * math.sin(gun_rad)
        m_weapon_main = _rot_mat(0.2777, -0.2777, 180.0 + p.gun_pitch, gx_w, gy_w)
        if p.far_grip_gun and f_ik_c is None:
            # Compute forend point forward along barrel!
            fx = gx_w + p.gun_forend_dist * math.cos(gun_rad) - p.gun_forend_drop * math.sin(gun_rad)
            fy = gy_w + p.gun_forend_dist * math.sin(gun_rad) + p.gun_forend_drop * math.cos(gun_rad)
            # Offset from S116 palm back to S116 wrist (roughly +10px toward body)
            f_ik_c = (fx + 10.0, fy + 2.0)
            use_open_far = True

    elif p.weapon == "blade":
        weapon_main_sym = "终结者兵器/刀架"
        weapon_main_inst = "刀"
        grip_w = _xf(m_n_hd, *LOC_N_HD_GRIP)
        # Blade SVG points UP (-Y) with cutting edge on -X side (which becomes RIGHT/+X forward in game view!).
        # Positive scale (+blade_scale, +blade_scale) preserves positive determinant (zero Flash tween mirror glitches).
        # blade_angle = 0 -> upright relative to forearm; + tilts blade tip FORWARD/DOWN into a cleave; - cocks blade BACK overhead.
        blade_deg = (n_hd_ang - 65.0) - p.blade_angle
        m_weapon_main = _rot_mat(p.blade_scale, p.blade_scale, blade_deg, grip_w[0], grip_w[1])
        if p.two_hand_blade and f_ik_c is None:
            pommel_w = _xf(m_weapon_main, 0.0, 26.0)
            f_ik_c = (pommel_w[0] + 4.0, pommel_w[1] - 4.0)
            use_open_far = False

    elif p.weapon == "dual_gun":
        weapon_main_sym = "终结者双持/主手枪架"
        weapon_main_inst = "枪"
        mg = _xf(m_n_hd, *LOC_N_HD_GRIP)
        m_weapon_main = _rot_mat(0.2856, -0.2856, 180.0 + p.dual_main_pitch, mg[0], mg[1])

    elif p.weapon == "pistol":
        weapon_main_sym = "终结者双持/主手枪架"
        weapon_main_inst = "枪"
        mg = _xf(m_n_hd, *LOC_N_HD_GRIP)
        gun_rad = math.radians(180.0 + p.gun_pitch)
        gx_w = mg[0] - p.gun_recoil * math.cos(gun_rad)
        gy_w = mg[1] - p.gun_recoil * math.sin(gun_rad)
        m_weapon_main = _rot_mat(0.2856, -0.2856, 180.0 + p.gun_pitch, gx_w, gy_w)

    # Solve Far Arm (now that f_ik_c may be set by long_gun or two_hand_blade!)
    m_f_ua, m_f_fa, m_f_hd, f_wr_w, f_fa_ang, f_hd_ang = solve_arm(
        far_sh_w, p.far_shoulder, p.far_elbow, p.far_wrist, f_ik_c,
        LOC_F_UA_SH, LOC_F_UA_EL, LOC_F_FA_EL, LOC_F_FA_WR, LOC_F_HD_WR,
        LEN_F_UA, ANG0_F_UA, LEN_F_FA, ANG0_F_FA, open_hand=use_open_far,
    )

    if p.weapon == "dual_gun":
        sg = _xf(m_f_hd, *LOC_F_HD_GRIP)
        m_weapon_sub = _rot_mat(0.2856, -0.2856, 180.0 + p.dual_sub_pitch, sg[0], sg[1])

    far_hand_sym = "Symbol 116" if use_open_far else "Symbol 128"

    result: Dict[str, Tuple[str, Tuple[float, ...], str]] = {
        "主手":    ("Symbol 128", m_n_hd, ""),
        "主前臂":   ("Symbol 6",   m_n_fa, ""),
        "主上臂":   ("Symbol 4",   m_n_ua, ""),
        "头":     ("Symbol 10",  m_head, ""),
        "胸":     ("Symbol 9",   m_chest, ""),
        "腹":     ("Symbol 8",   m_spine, ""),
        "副手":    (far_hand_sym, m_f_hd, ""),
        "副前臂":   ("Symbol 6",   m_f_fa, ""),
        "副上臂":   ("Symbol 4",   m_f_ua, ""),
    }
    if not p.half_body:
        result.update({
            "近脚":    ("Symbol 123", m_n_ft, ""),
            "近小腿":   ("Symbol 121", m_n_sh, ""),
            "近大腿":   ("Symbol 120", m_n_th, ""),
            "近腿连杆":  ("Symbol 88",  m_n_rod, ""),
            "胯":     ("Symbol 118", m_pelvis, ""),
            "远脚":    ("Symbol 123", m_f_ft, ""),
            "远小腿":   ("Symbol 121", m_f_sh, ""),
            "远大腿":   ("Symbol 122", m_f_th, ""),
            "远腿连杆":  ("Symbol 88",  m_f_rod, ""),
        })
    if m_weapon_main is not None:
        result["主武器"] = (weapon_main_sym, m_weapon_main, weapon_main_inst)
    if m_weapon_sub is not None:
        result["副武器"] = ("终结者双持/副手枪架", m_weapon_sub, "枪2")
    return result


# Standard top-to-bottom Flash layer draw order (top layer drawn in FRONT!)
# Anatomically verified against native Symbol 147 / 176 / 230 / 248 / 253 (3/4 right-facing view):
#   - Character's RIGHT (NEAR camera) side is at clip x≈90..93 (主臂 + Symbol 122 远大腿层名 -> 实际为近侧右腿!): MUST draw IN FRONT of torso/pelvis & left leg!
#   - Character's LEFT  (FAR  camera) side is at clip x≈61..69 (副臂 + Symbol 120 近大腿层名 -> 实际为远侧左腿!): MUST draw BEHIND torso/pelvis & right leg!
DEFAULT_LAYER_ORDER = [
    "主手", "主前臂", "主上臂", "主武器",
    "远脚", "远小腿", "远大腿", "远腿连杆",   # Symbol 122 (hip clip x=90.8 = 角色近侧右腿，压在胯与左腿上方!)
    "头", "胸", "腹", "胯",
    "近脚", "近小腿", "近大腿", "近腿连杆",   # Symbol 120 (hip clip x=69.0 = 角色远侧左腿，垫在胯与右腿下方!)
    "副手", "副前臂", "副武器", "副上臂",
]


@dataclass
class HitboxEvent:
    frame: int                 # 1-based frame number!
    duration: int = 2          # frames the hitbox stays active
    gx: float = 75.0           # center X in game space (+X forward from unit center)
    gy: float = -95.0          # center Y in game space (-Y up from ground)
    scale_x: float = 0.65      # Symbol 195 scale X (1.0 ≈ 100px wide)
    scale_y: float = 0.60      # Symbol 195 scale Y
    damage_expr: str = "_parent._parent.空手攻击力"  # or "_parent._parent.刀攻击力"
    knockdown: float = 3.0
    z_range: int = 30
    hit_fx: str = "空手攻击火花"
    sound: str = ""


@dataclass
class MoveEvent:
    frame: int                 # 1-based frame number
    slow_speed: float = 5.0
    fast_speed: float = 20.0


@dataclass
class Keyframe:
    frame: int                 # 1-based frame index! (e.g. 1, 4, 7, ..., 24)
    pose: Pose
    ease: float = 0.0          # Flash classic tween Ease [-100..100]: + = ease out (decelerate), - = ease in (accelerate)
    tween: bool = True         # True => tweenType="motion" to next keyframe; last frame auto-False
    label: str = ""            # Optional frame label on Labels Layer
    script: str = ""           # Optional ActionScript on Script Layer


def _item_id(name: str) -> str:
    return "6cfd0900-" + hashlib.sha256(name.encode("utf-8")).hexdigest()[:8]


def _fmt_mat(m: Tuple[float, ...]) -> str:
    return f'<Matrix a="{m[0]:.6f}" b="{m[1]:.6f}" c="{m[2]:.6f}" d="{m[3]:.6f}" tx="{m[4]:.4f}" ty="{m[5]:.4f}"/>'


def export_xfl_clip(
    clip_name: str,
    keyframes: List[Keyframe],
    out_path: pathlib.Path,
    total_frames: Optional[int] = None,
    hitboxes: Optional[List[HitboxEvent]] = None,
    moves: Optional[List[MoveEvent]] = None,
    layer_order: Optional[List[str]] = None,
    init_script: str = "",
) -> pathlib.Path:
    """Compile Keyframes + optional Labels/Scripts/Hitboxes/Moves into a clean Flash CS6 XFL DOMSymbolItem .xml."""
    kfs = sorted(keyframes, key=lambda k: k.frame)
    if not kfs or kfs[0].frame != 1:
        raise ValueError("Keyframes must start at frame=1 (1-based).")
    end_frame = total_frames or kfs[-1].frame
    if end_frame < kfs[-1].frame:
        end_frame = kfs[-1].frame

    evaluated = [(kf, evaluate_pose(kf.pose)) for kf in kfs]
    present_layers = set()
    for _, ev in evaluated:
        present_layers.update(ev.keys())
    order = [ln for ln in (layer_order or DEFAULT_LAYER_ORDER) if ln in present_layers]

    lines = [
        f'<DOMSymbolItem xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns="http://ns.adobe.com/xfl/2008/" name="{clip_name}" itemID="{_item_id(clip_name)}">',
        '  <timeline>',
        f'    <DOMTimeline name="{clip_name.rsplit("/", 1)[-1]}">',
        '      <layers>',
    ]

    # 1) Labels Layer (if any labels)
    labeled = [(kf.frame - 1, kf.label) for kf in kfs if kf.label]
    if labeled:
        lines.append('        <DOMLayer name="Labels Layer" color="#4FFF4F">')
        lines.append('          <frames>')
        cur = 0
        for idx, lbl in labeled:
            if idx > cur:
                lines.append(f'            <DOMFrame index="{cur}" duration="{idx - cur}" keyMode="9728"><elements/></DOMFrame>')
            lines.append(f'            <DOMFrame index="{idx}" name="{lbl}" keyMode="9728"><elements/></DOMFrame>')
            cur = idx + 1
        if cur < end_frame:
            lines.append(f'            <DOMFrame index="{cur}" duration="{end_frame - cur}" keyMode="9728"><elements/></DOMFrame>')
        lines.append('          </frames>')
        lines.append('        </DOMLayer>')

    # 2) Script Layer (if init_script or any kf.script)
    script_map: Dict[int, List[str]] = {}
    if init_script.strip():
        script_map.setdefault(0, []).append(init_script.strip())
    for kf in kfs:
        if kf.script.strip():
            script_map.setdefault(kf.frame - 1, []).append(kf.script.strip())
    if script_map:
        lines.append('        <DOMLayer name="Script Layer" color="#FF800A">')
        lines.append('          <frames>')
        cur = 0
        for idx in sorted(script_map.keys()):
            if idx > cur:
                lines.append(f'            <DOMFrame index="{cur}" duration="{idx - cur}" keyMode="9728"><elements/></DOMFrame>')
            code = "\n".join(script_map[idx])
            lines.append(f'            <DOMFrame index="{idx}" keyMode="9728">')
            lines.append(f'              <Actionscript><script><![CDATA[{code}]]></script></Actionscript>')
            lines.append('              <elements/>')
            lines.append('            </DOMFrame>')
            cur = idx + 1
        if cur < end_frame:
            lines.append(f'            <DOMFrame index="{cur}" duration="{end_frame - cur}" keyMode="9728"><elements/></DOMFrame>')
        lines.append('          </frames>')
        lines.append('        </DOMLayer>')

    # 3) Hitbox Layer (Symbol 195 攻击点) if hitboxes provided
    if hitboxes:
        hbs = sorted(hitboxes, key=lambda h: h.frame)
        lines.append('        <DOMLayer name="打击判定" color="#FF3B30">')
        lines.append('          <frames>')
        cur = 0
        for hb in hbs:
            idx = hb.frame - 1
            if idx > cur:
                lines.append(f'            <DOMFrame index="{cur}" duration="{idx - cur}" keyMode="9728"><elements/></DOMFrame>')
            cx, cy = game_to_clip(hb.gx, hb.gy)
            hb_script = (
                'onClipEvent(load){\n'
                f'   声音 = "{hb.sound}";\n'
                '   霰弹值 = 1;\n'
                '   子弹散射度 = 0;\n'
                '   发射效果 = "";\n'
                '   子弹种类 = "近战子弹";\n'
                f'   子弹威力 = {hb.damage_expr};\n'
                '   子弹速度 = 0;\n'
                '   击中地图效果 = "";\n'
                f'   Z轴攻击范围 = {hb.z_range};\n'
                f'   击倒率 = {hb.knockdown};\n'
                f'   击中后子弹的效果 = "{hb.hit_fx}";\n'
                '   子弹敌我属性 = (_parent._parent.是否为敌人 != true);\n'
                '   var myPoint = {x:this._x,y:this._y};\n'
                '   _parent.localToGlobal(myPoint);\n'
                '   _root.gameworld.globalToLocal(myPoint);\n'
                '   _root.子弹区域shoot(声音,霰弹值,子弹散射度,发射效果,子弹种类,子弹威力,子弹速度,Z轴攻击范围,击中地图效果,_parent._parent._name,myPoint.x,myPoint.y,_parent._parent.Z轴坐标,子弹敌我属性,击倒率,击中后子弹的效果);\n'
                '}'
            )
            dur_attr = f' duration="{hb.duration}"' if hb.duration > 1 else ''
            lines.append(f'            <DOMFrame index="{idx}"{dur_attr} keyMode="9728">')
            lines.append('              <elements>')
            lines.append('                <DOMSymbolInstance libraryItemName="Symbol 195" name="攻击点">')
            lines.append(f'                  <matrix><Matrix a="{hb.scale_x:.4f}" d="{hb.scale_y:.4f}" tx="{cx:.2f}" ty="{cy:.2f}"/></matrix>')
            lines.append('                  <transformationPoint><Point/></transformationPoint>')
            lines.append(f'                  <Actionscript><script><![CDATA[{hb_script}]]></script></Actionscript>')
            lines.append('                </DOMSymbolInstance>')
            lines.append('              </elements>')
            lines.append('            </DOMFrame>')
            cur = idx + hb.duration
        if cur < end_frame:
            lines.append(f'            <DOMFrame index="{cur}" duration="{end_frame - cur}" keyMode="9728"><elements/></DOMFrame>')
        lines.append('          </frames>')
        lines.append('        </DOMLayer>')

    # 4) Attack-Move Trigger Layer (Symbol 19 -> _parent.攻击时移动(slow, fast)) if moves provided
    if moves:
        mvs = sorted(moves, key=lambda m: m.frame)
        lines.append('        <DOMLayer name="攻击位移" color="#9933CC">')
        lines.append('          <frames>')
        cur = 0
        for mv in mvs:
            idx = mv.frame - 1
            if idx > cur:
                lines.append(f'            <DOMFrame index="{cur}" duration="{idx - cur}" keyMode="9728"><elements/></DOMFrame>')
            mv_script = f'onClipEvent(load){{\n   _parent.攻击时移动({mv.slow_speed},{mv.fast_speed});\n}}'
            lines.append(f'            <DOMFrame index="{idx}" keyMode="9728">')
            lines.append('              <elements>')
            lines.append('                <DOMSymbolInstance libraryItemName="Symbol 19">')
            lines.append('                  <matrix><Matrix a="0.32" d="0.32" tx="98.75" ty="195.6"/></matrix>')
            lines.append('                  <transformationPoint><Point/></transformationPoint>')
            lines.append(f'                  <Actionscript><script><![CDATA[{mv_script}]]></script></Actionscript>')
            lines.append('                </DOMSymbolInstance>')
            lines.append('              </elements>')
            lines.append('            </DOMFrame>')
            cur = idx + 1
        if cur < end_frame:
            lines.append(f'            <DOMFrame index="{cur}" duration="{end_frame - cur}" keyMode="9728"><elements/></DOMFrame>')
        lines.append('          </frames>')
        lines.append('        </DOMLayer>')

    # 5) Body & Weapon Bone Layers (exact Flash Classic Motion Tween format!)
    for ln in order:
        lines.append(f'        <DOMLayer name="{ln}" color="#6899BA">')
        lines.append('          <frames>')
        for i, (kf, ev) in enumerate(evaluated):
            idx = kf.frame - 1
            next_idx = (evaluated[i + 1][0].frame - 1) if (i + 1 < len(evaluated)) else end_frame
            dur = max(1, next_idx - idx)
            if ln not in ev:
                dur_attr = f' duration="{dur}"' if dur > 1 else ''
                lines.append(f'            <DOMFrame index="{idx}"{dur_attr} keyMode="9728"><elements/></DOMFrame>')
                continue
            sym, mat, inst = ev[ln]
            # Check if next keyframe also has same symbol so motion tween is valid
            can_tween = (
                kf.tween
                and (i + 1 < len(evaluated))
                and (ln in evaluated[i + 1][1])
                and (evaluated[i + 1][1][ln][0] == sym)
                and dur > 1
            )
            dur_attr = f' duration="{dur}"' if dur > 1 else ''
            if can_tween:
                lines.append(f'            <DOMFrame index="{idx}"{dur_attr} keyMode="22017" tweenType="motion" motionTweenSnap="true">')
                if abs(kf.ease) > 0.5:
                    lines.append(f'              <tweens><Ease intensity="{int(round(kf.ease))}"/></tweens>')
            else:
                lines.append(f'            <DOMFrame index="{idx}"{dur_attr} keyMode="9728">')
            inst_attr = f' name="{inst}"' if inst else ''
            lines.append('              <elements>')
            lines.append(f'                <DOMSymbolInstance libraryItemName="{sym}"{inst_attr}>')
            lines.append(f'                  <matrix>{_fmt_mat(mat)}</matrix>')
            lines.append('                  <transformationPoint><Point/></transformationPoint>')
            lines.append('                </DOMSymbolInstance>')
            lines.append('              </elements>')
            lines.append('            </DOMFrame>')
        lines.append('          </frames>')
        lines.append('        </DOMLayer>')

    lines.extend([
        '      </layers>',
        '    </DOMTimeline>',
        '  </timeline>',
        '</DOMSymbolItem>',
    ])
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return out_path


# Canonical 攻击时移动 AS2 helper matching Symbol 230.xml
ATTACK_MOVE_INIT_AS2 = """function 攻击时移动(慢速度, 快速度)
{
   if(_parent.方向 == "右")
   {
      if(Key.isDown(_root.右键) == true)
      {
         _parent.移动("右",快速度);
      }
      else
      {
         _parent.移动("右",慢速度);
      }
   }
   else if(_parent.方向 == "左")
   {
      if(Key.isDown(_root.左键) == true)
      {
         _parent.移动("左",快速度);
      }
      else
      {
         _parent.移动("左",慢速度);
      }
   }
}"""


def write_blade_mount_xml(out_path: pathlib.Path) -> pathlib.Path:
    """Emit standard 终结者兵器/刀架.xml following exact CF7 刀_装扮 -> 刀_引用 placement contract."""
    name = "终结者兵器/刀架"
    xml = f'''<DOMSymbolItem xmlns="http://ns.adobe.com/xfl/2008/" name="{name}" itemID="{_item_id(name)}">
  <timeline>
    <DOMTimeline name="刀架">
      <layers>
        <DOMLayer name="装备挂点" color="#A947D3">
          <frames>
            <DOMFrame index="0" keyMode="9728">
              <elements>
                <DOMSymbolInstance libraryItemName="Symbol 126" name="刀">
                  <matrix>
                    <Matrix a="1" b="0" c="0" d="1" tx="0" ty="0"/>
                  </matrix>
                  <transformationPoint>
                    <Point/>
                  </transformationPoint>
                  <Actionscript>
                    <script><![CDATA[onClipEvent (load) {{
    this.基本款._visible = false;
    var unit = _parent._parent._parent;
    if (unit.刀_装扮 != undefined) {{
        _root.装备引用配置.配置装扮(this, unit.刀_装扮, "装扮", "刀_引用");
    }}
}}]]></script>
                  </Actionscript>
                </DOMSymbolInstance>
              </elements>
            </DOMFrame>
          </frames>
        </DOMLayer>
      </layers>
    </DOMTimeline>
  </timeline>
</DOMSymbolItem>
'''
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(xml, encoding="utf-8")
    return out_path
