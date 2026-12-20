"""Pure-vector (2A) VFX generator for the five CF6 Bladebot variants.

All effects stay strictly native vector (0 bitmaps) with zero blendMode='add'
offscreen buffers and a single small BlurFilter on the powered sweep vortex
hero aura (gated by the single on-screen __bladeCast slot). Crowds / unpowered
attacks stay at 0 filters with lightweight single-shape ghost trails.

Ophiuchus (XIII) layers deep obsidian-crimson outer silhouettes with arterial
crimson bodies and molten gold/white-gold cores so every stroke cuts cleanly
across bright, mid, and dark backgrounds.
"""
from copy import deepcopy
import math
from lxml import etree as E

# Hue-shifted palettes: (hot, mid, spark, deep, tail)
STEEL = ('#F4F7FC', '#9BA8BC', '#C7D2E3', '#526075', '#242C3A')
ION   = ('#F6FFFF', '#38E8FF', '#A8FAFF', '#095FD4', '#041C4F')
AMBER = ('#FFFDF0', '#FFB020', '#FFE27A', '#CC3308', '#520E02')
BLOOD = ('#FFF9EE', '#FF1C3A', '#FF8E42', '#A80624', '#4A0318')

# Ophiuchus (XIII) accent inks: luminous ruby-plum shadow (never dead brown-black) & molten gold
RUBY  = '#6E0420'
GOLD  = '#FFD870'

# Single small blur on the hero vortex aura (only 1 unit active on screen via __bladeCast).
VORTEX_HERO_BLUR_X = 10
VORTEX_HERO_BLUR_Y = 12

PHASE5_BODY_SCRIPT = (
    'stop();\n'
    'var u:MovieClip=this._parent._parent;\n'
    'if(u.bladebotPhase==5 || Number(u.\u5355\u4f4d\u7f16\u53f7)==482'
    ' || u.\u5355\u4f4d\u952e=="cf6.\u5927\u5200\u673a\u5668\u4eba.\u86c7\u592b\u5ea7"'
    ' || u.\u86c7\u592b\u5ea7\u53d8\u4f53===true) gotoAndStop(2);\n'
)

PHASE5_BODY13_SCRIPT = (
    'stop();\n'
    'var u:MovieClip=this._parent._parent;\n'
    'if(u.bladebotPhase==5 || Number(u.\u5355\u4f4d\u7f16\u53f7)==482'
    ' || u.\u5355\u4f4d\u952e=="cf6.\u5927\u5200\u673a\u5668\u4eba.\u86c7\u592b\u5ea7"'
    ' || u.\u86c7\u592b\u5ea7\u53d8\u4f53===true) gotoAndStop(13);\n'
)


def _tw(v):
    return str(int(round(v * 20.0)))


def _fmt(v):
    if abs(v) < 1e-6:
        return '0'
    return format(round(v, 5), '.5f').rstrip('0').rstrip('.')


def _edges_str(cmds):
    """Build an XFL edge string from ('M',x,y), ('L',x,y), ('Q',cx,cy,x,y)."""
    parts = []
    for cmd in cmds:
        op = cmd[0]
        if op == 'M':
            parts.append('!' + _tw(cmd[1]) + ' ' + _tw(cmd[2]))
        elif op == 'L':
            parts.append('|' + _tw(cmd[1]) + ' ' + _tw(cmd[2]))
        elif op == 'Q':
            parts.append('[' + _tw(cmd[1]) + ' ' + _tw(cmd[2]) + ' '
                         + _tw(cmd[3]) + ' ' + _tw(cmd[4]))
        else:
            raise ValueError('Unknown edge op: ' + op)
    return ''.join(parts)


def _smooth_open(pts, start_move=True):
    """Convert a polyline (len >= 2) into C1 midpoint-quadratic commands."""
    n = len(pts)
    cmds = []
    if start_move:
        cmds.append(('M', pts[0][0], pts[0][1]))
    if n == 2:
        cmds.append(('L', pts[1][0], pts[1][1]))
        return cmds
    if n == 3:
        cmds.append(('Q', pts[1][0], pts[1][1], pts[2][0], pts[2][1]))
        return cmds
    for i in range(1, n - 2):
        mx = (pts[i][0] + pts[i + 1][0]) * 0.5
        my = (pts[i][1] + pts[i + 1][1]) * 0.5
        cmds.append(('Q', pts[i][0], pts[i][1], mx, my))
    cmds.append(('Q', pts[-2][0], pts[-2][1], pts[-1][0], pts[-1][1]))
    return cmds


def _poly_open(pts, start_move=True):
    """Convert a polyline into crisp straight-segment commands (for jagged teeth/arcs)."""
    cmds = []
    if start_move:
        cmds.append(('M', pts[0][0], pts[0][1]))
    for p in pts[1:]:
        cmds.append(('L', p[0], p[1]))
    return cmds


def _crescent(outer, inner):
    """Closed sharp-tipped smooth crescent from outer[0]->outer[-1]->inner[0]."""
    cmds = _smooth_open(outer, start_move=True)
    if math.hypot(outer[-1][0] - inner[-1][0], outer[-1][1] - inner[-1][1]) > 0.05:
        cmds.append(('L', inner[-1][0], inner[-1][1]))
    cmds.extend(_smooth_open(list(reversed(inner)), start_move=False))
    if math.hypot(outer[0][0] - inner[0][0], outer[0][1] - inner[0][1]) > 0.05:
        cmds.append(('L', outer[0][0], outer[0][1]))
    return cmds


def _jagged_crescent(outer, inner_jagged, smooth_outer=True):
    """Closed crescent with razor-sharp polygonal jagged trailing edge."""
    cmds = (_smooth_open if smooth_outer else _poly_open)(outer, start_move=True)
    if math.hypot(outer[-1][0] - inner_jagged[-1][0], outer[-1][1] - inner_jagged[-1][1]) > 0.05:
        cmds.append(('L', inner_jagged[-1][0], inner_jagged[-1][1]))
    cmds.extend(_poly_open(list(reversed(inner_jagged)), start_move=False))
    if math.hypot(outer[0][0] - inner_jagged[0][0], outer[0][1] - inner_jagged[0][1]) > 0.05:
        cmds.append(('L', outer[0][0], outer[0][1]))
    return cmds


def _ribbon(pts, wl, wr=None, jagged=False):
    """Closed tapered ribbon around centerline pts with left/right widths."""
    if wr is None:
        wr = wl
    n = len(pts)
    left, right = [], []
    for i, (x, y) in enumerate(pts):
        p0 = pts[max(0, i - 1)]
        p1 = pts[min(n - 1, i + 1)]
        tx, ty = p1[0] - p0[0], p1[1] - p0[1]
        ln = math.hypot(tx, ty) or 1.0
        nx, ny = -ty / ln, tx / ln
        left.append((x + nx * wl[i], y + ny * wl[i]))
        right.append((x - nx * wr[i], y - ny * wr[i]))
    if jagged:
        return _jagged_crescent(left, right, smooth_outer=False)
    return _crescent(left, right)


def _needle(x0, y0, x1, y1, half_w, bend=0.0):
    """Razor-sharp 3-point tapered needle/spark ribbon with optional curve bend."""
    mx, my = (x0 + x1) * 0.5, (y0 + y1) * 0.5
    if abs(bend) > 1e-4:
        dx, dy = x1 - x0, y1 - y0
        ln = math.hypot(dx, dy) or 1.0
        mx += -dy / ln * bend
        my += dx / ln * bend
    return _ribbon([(x0, y0), (mx, my), (x1, y1)], [0.0, half_w, 0.0])


def _arc_pts(cx, cy, rx, ry, a0_deg, a1_deg, steps, r_drift=0.0):
    pts = []
    for i in range(steps):
        t = i / (steps - 1)
        ang = math.radians(a0_deg + (a1_deg - a0_deg) * t)
        sc = 1.0 + r_drift * t
        pts.append((cx + rx * sc * math.cos(ang), cy + ry * sc * math.sin(ang)))
    return pts


def _ellipse_cmds(cx, cy, rx, ry, rot=0.0, segs=16):
    """Smooth closed rotated ellipse approximated with quadratic segments."""
    cr, sr = math.cos(rot), math.sin(rot)
    k = 1.0 / math.cos(math.pi / segs)
    cmds = []
    for i in range(segs):
        a0 = 2.0 * math.pi * i / segs
        a1 = 2.0 * math.pi * (i + 1) / segs
        am = (a0 + a1) * 0.5
        x0, y0 = rx * math.cos(a0), ry * math.sin(a0)
        xc, yc = rx * k * math.cos(am), ry * k * math.sin(am)
        x1, y1 = rx * math.cos(a1), ry * math.sin(a1)
        px0, py0 = cx + x0 * cr - y0 * sr, cy + x0 * sr + y0 * cr
        pxc, pyc = cx + xc * cr - yc * sr, cy + xc * sr + yc * cr
        px1, py1 = cx + x1 * cr - y1 * sr, cy + x1 * sr + y1 * cr
        if i == 0:
            cmds.append(('M', px0, py0))
        cmds.append(('Q', pxc, pyc, px1, py1))
    return cmds


def _signed_area2(cmds):
    """Twice the signed area in Y-down coordinates (>0 means clockwise)."""
    area = 0.0
    cx = cy = 0.0
    for cmd in cmds:
        op = cmd[0]
        if op == 'M':
            cx, cy = cmd[1], cmd[2]
        elif op == 'L':
            nx, ny = cmd[1], cmd[2]
            area += cx * ny - nx * cy
            cx, cy = nx, ny
        elif op == 'Q':
            qx, qy, nx, ny = cmd[1], cmd[2], cmd[3], cmd[4]
            mx = 0.25 * cx + 0.5 * qx + 0.25 * nx
            my = 0.25 * cy + 0.5 * qy + 0.25 * ny
            area += (cx * my - mx * cy) + (mx * ny - nx * my)
            cx, cy = nx, ny
    return area


def _make_shape(b, cmds, fill_el):
    # isDrawingObject='true' prevents Flash CS6 from merge-flattening / XOR-cutting
    # overlapping DOMShapes inside the same DOMFrame.
    shape = E.Element(b.N + 'DOMShape', isDrawingObject='true')
    fills = E.SubElement(shape, b.N + 'fills')
    fs = E.SubElement(fills, b.N + 'FillStyle', index='1')
    fs.append(fill_el)
    edges = E.SubElement(shape, b.N + 'edges')
    side = 'fillStyle1' if _signed_area2(cmds) >= 0.0 else 'fillStyle0'
    E.SubElement(edges, b.N + 'Edge', **{side: '1', 'edges': _edges_str(cmds)})
    return shape


def _set_stops(grad, b, stops):
    for ratio, color, alpha in stops:
        attrs = {'ratio': _fmt(ratio), 'color': color}
        if alpha < 0.9999:
            attrs['alpha'] = _fmt(max(0.0, alpha))
        E.SubElement(grad, b.N + 'GradientEntry', **attrs)


def _linear_fill(b, axis, stops):
    x, y, u, v = axis
    dx, dy = (u - x) / 1638.4, (v - y) / 1638.4
    if abs(dx) < 1e-7 and abs(dy) < 1e-7:
        dx = 1e-4
    grad = E.Element(b.N + 'LinearGradient', spreadMethod='pad')
    E.SubElement(E.SubElement(grad, b.N + 'matrix'), b.N + 'Matrix',
                 a=_fmt(dx), b=_fmt(dy), c=_fmt(-dy), d=_fmt(dx),
                 tx=_fmt((u + x) * 0.5), ty=_fmt((v + y) * 0.5))
    _set_stops(grad, b, stops)
    return grad


def _radial_fill(b, cx, cy, rx, ry, stops, rot=0.0, focal=0.0):
    attrs = {'spreadMethod': 'pad'}
    if abs(focal) > 1e-4:
        attrs['focalPointRatio'] = _fmt(focal)
    grad = E.Element(b.N + 'RadialGradient', **attrs)
    cr, sr = math.cos(rot), math.sin(rot)
    sx, sy = max(rx, 0.5) / 819.2, max(ry, 0.5) / 819.2
    E.SubElement(E.SubElement(grad, b.N + 'matrix'), b.N + 'Matrix',
                 a=_fmt(sx * cr), b=_fmt(sx * sr),
                 c=_fmt(-sy * sr), d=_fmt(sy * cr),
                 tx=_fmt(cx), ty=_fmt(cy))
    _set_stops(grad, b, stops)
    return grad


def _lin(b, cmds, axis, stops):
    return _make_shape(b, cmds, _linear_fill(b, axis, stops))


def _rad(b, cmds, cx, cy, rx, ry, stops, rot=0.0, focal=0.0):
    return _make_shape(b, cmds, _radial_fill(b, cx, cy, rx, ry, stops, rot, focal))


def _solid(b, cmds, color, alpha=1.0):
    attrs = {'color': color}
    if alpha < 0.9999:
        attrs['alpha'] = _fmt(max(0.0, alpha))
    return _make_shape(b, cmds, E.Element(b.N + 'SolidColor', **attrs))


def _adv_color(b, node, hex_color, alpha=1.0):
    """Apply tint + alpha using Flash XFL's Advanced ColorTransform attributes.

    Flash CS6 silently drops alphaMultiplier when combined with tintColor /
    tintMultiplier on the same <Color> element; explicit multipliers + offsets
    compile to a faithful CXFORMWITHALPHA in SWF.
    """
    for child in list(node):
        if child.tag == b.N + 'color':
            node.remove(child)
    r = int(hex_color[1:3], 16)
    g = int(hex_color[3:5], 16)
    bl = int(hex_color[5:7], 16)
    E.SubElement(
        E.SubElement(node, b.N + 'color'), b.N + 'Color',
        redMultiplier='0', greenMultiplier='0', blueMultiplier='0',
        redOffset=str(r), greenOffset=str(g), blueOffset=str(bl),
        alphaMultiplier=_fmt(max(0.0, alpha)),
    )


def _sample_quad(p0, c, p1, steps):
    out = []
    for i in range(steps):
        t = i / (steps - 1)
        mt = 1.0 - t
        out.append((mt * mt * p0[0] + 2 * mt * t * c[0] + t * t * p1[0],
                    mt * mt * p0[1] + 2 * mt * t * c[1] + t * t * p1[1]))
    return out


# ---------------------------------------------------------------------------
# 1. Inner & outer spinning blade arcs (刀光 / 刀光外弧 / 旋转刀光 / 旋冲气流)
# ---------------------------------------------------------------------------

def _build_inner_blade(b, symbols):
    """Replace the sawtooth R11 刀光 with a smooth tapered multi-layer arc.

    Local frame matches R11 刀光: (0,0) = blade tip, (80,0) = blade guard,
    +y = trailing swept wake curving toward (74, 64).
    """
    key = b.PREFIX + '特效/刀光'
    ghost_key = b.PREFIX + '特效/刀光残影'
    frames, g_frames = [], []
    specs = [('钢', STEEL, False, False), ('青', ION, True, False), ('绯', BLOOD, True, True)]
    for idx, (tag, pal, powered, is_boss) in enumerate(specs):
        hot, mid, spark, deep, tail = pal
        dark = RUBY if is_boss else tail
        aura_o = [(-7, 0.2), (-8, 19), (8, 41), (32, 57), (57, 64), (77, 65)]
        aura_i = [(-7, 0.2), (18, -1.5), (56, -0.3), (83, 2.2), (61, 16), (48, 34), (58, 52), (77, 65)]
        core_o = [(-4.2, 0.5), (-3.8, 17.5), (10, 38), (34, 53), (58, 61), (74, 63)]
        core_i = [(-4.2, 0.5), (22, -0.2), (58, 0.4), (80, 2.0), (60, 12), (48, 28), (56, 48), (74, 63)]

        aura = _lin(b, _crescent(aura_o, aura_i), (34, -1, 48, 62),
                    [(0.0, dark, 0.42 if is_boss else (0.30 if powered else 0.16)),
                     (0.24, deep, 0.52 if powered else 0.28),
                     (0.58, dark, 0.20 if powered else 0.10),
                     (1.0, dark, 0.0)])
        core = _lin(b, _crescent(core_o, core_i), (36, 0, 50, 58),
                    [(0.0, mid, 0.94 if powered else 0.56),
                     (0.22, mid, 0.82 if powered else 0.42),
                     (0.54, deep, 0.56 if powered else 0.22),
                     (0.84, dark, 0.16 if powered else 0.05),
                     (1.0, dark, 0.0)])
        lead_pts = [(-5.6, 0.6), (8, 0.3), (28, 0.2), (52, 0.8), (77, 1.9)]
        lead = _lin(b, _ribbon(lead_pts, [0.0, 1.1, 1.4, 1.0, 0.0], [0.0, 4.5, 5.2, 3.0, 0.0]),
                    (-6, 1, 77, 2),
                    [(0.0, hot, 0.98), (0.32, hot, 0.90), (0.72, GOLD if is_boss else spark, 0.64), (1.0, mid, 0.0)])
        if powered:
            tip_pts = [(-4.8, 0.7), (-2.2, 12), (5.8, 25), (18, 37), (35, 47)]
            tip = _lin(b, _ribbon(tip_pts, [0.0, 0.8, 0.9, 0.6, 0.0], [0.0, 4.2, 3.8, 2.0, 0.0]),
                       (-5, 1, 35, 47),
                       [(0.0, hot, 0.96), (0.30, GOLD if is_boss else spark, 0.80), (0.70, mid, 0.32), (1.0, mid, 0.0)])
            s1 = _lin(b, _ribbon([(11, 4.5), (15, 17), (27, 33), (44, 47), (63, 56)],
                                 [0.0, 2.0, 2.2, 1.2, 0.0]),
                      (11, 5, 63, 56),
                      [(0.0, hot, 0.74), (0.40, spark, 0.54), (0.80, mid, 0.20), (1.0, mid, 0.0)])
            elems = [aura, core, s1, tip, lead]
        else:
            s1 = _lin(b, _ribbon([(12, 4.5), (16, 17), (28, 33), (46, 47), (64, 56)],
                                 [0.0, 1.5, 1.7, 0.9, 0.0]),
                      (12, 5, 64, 56), [(0.0, spark, 0.44), (1.0, mid, 0.0)])
            elems = [aura, core, s1, lead]
        frames.append(b.native.frame(idx, elements=elems, script='stop();'))

        # Lightweight 1-shape soft ghost crescent for L1 (fast on crowds)
        ghost_shape = _lin(b, _crescent(core_o, core_i), (36, 0, 52, 60),
                           [(0.0, mid, 0.76 if powered else 0.50),
                            (0.42, deep, 0.46 if powered else 0.22),
                            (1.0, dark, 0.0)])
        g_frames.append(b.native.frame(idx, elements=[ghost_shape], script='stop();'))

    symbols[key] = b.native.symbol(
        key, [b.native.layer('平滑刀光', frames)], symbol_type='movie clip'
    )
    symbols[ghost_key] = b.native.symbol(
        ghost_key, [b.native.layer('残影刀光', g_frames)], symbol_type='movie clip'
    )

    # Lightweight 1-shape motion-blur blade silhouette for L2 (replaces heavy 80-edge 899)
    sb_key = b.PREFIX + '特效/刀身残影'
    sb_frames = []
    for idx, pal in enumerate((STEEL, ION, BLOOD)):
        hot, mid, spark, deep, tail = pal
        pts = [(-356, 2), (-180, 1), (0, 2), (220, 4), (356, 6)]
        ws = [0.0, 20.0, 14.0, 8.0, 0.0]
        sh = _lin(b, _ribbon(pts, ws), (-356, 2, 356, 6),
                  [(0.0, hot, 0.84), (0.18, mid, 0.76), (0.55, deep, 0.40), (1.0, tail, 0.0)])
        sb_frames.append(b.native.frame(idx, elements=[sh], script='stop();'))
    symbols[sb_key] = b.native.symbol(
        sb_key, [b.native.layer('刀身残影', sb_frames)], symbol_type='movie clip'
    )


def _build_outer_blade(b, symbols):
    """Tightly curved outer supersonic shock-arc using R11's L3/L0 matrices.

    Because L3 scales L4 by 1.71x, (80,0) touches the sword tip (r~194) and
    (0,0) sits at r~332. Keeping the arc curved within x in [30, 102] hugs the
    blade tip cleanly (~65 px reach) instead of protruding as a giant lance,
    while also shrinking FP20 raster overdraw.

    Opacity for sweep vs dash is baked into separate frames so AS2 NEVER writes
    _alpha on timeline-placed bladeArc / bladeArcGhost (AVM1's isScriptMoved
    flag would otherwise freeze their PlaceObject transform on frame 1).
      F1: blank | F2: ION sweep | F3: BLOOD sweep | F4: ION dash | F5: BLOOD dash
    """
    key = b.PREFIX + '特效/刀光外弧'
    ghost_key = b.PREFIX + '特效/刀光外弧残影'
    frames = [b.native.frame(0, script='stop();')]
    g_frames = [b.native.frame(0, script='stop();')]

    # Sleek curved scythe-shockwave hugging the outer rim (sweeps backward in +y)
    outer_o = [(40, -0.5), (30, 13), (36, 30), (54, 48), (78, 60), (96, 64)]
    outer_i = [(40, -0.5), (68, 0.0), (102, 4.2), (82, 16), (66, 32), (72, 49), (86, 58), (96, 64)]
    core_o  = [(44, 0.2), (35, 13), (41, 29), (58, 45), (79, 56), (92, 61)]
    core_i  = [(44, 0.2), (72, 1.0), (98, 4.4), (78, 14), (62, 28), (68, 45), (92, 61)]
    rim_pts = [(94, 4.0), (68, 1.0), (46, 0.8), (37, 13), (44, 29), (60, 44), (80, 56)]
    fil_pts = [(86, 12), (62, 12), (48, 22), (52, 36), (68, 49), (84, 57)]

    # (pal, is_boss, main_alpha, ghost_alpha)
    variants = [
        (ION,   False, 0.60, 0.24),  # F2: ION sweep
        (BLOOD, True,  0.64, 0.26),  # F3: BLOOD sweep
        (ION,   False, 0.90, 0.38),  # F4: ION dash
        (BLOOD, True,  0.94, 0.42),  # F5: BLOOD dash
    ]
    for idx, (pal, is_boss, ma, ga) in enumerate(variants, 1):
        hot, mid, spark, deep, tail = pal
        dark = RUBY if is_boss else tail
        wake = _lin(b, _crescent(outer_o, outer_i), (42, 4, 86, 60),
                    [(0.0, deep, 0.44 * ma), (0.34, deep, 0.40 * ma),
                     (0.74, tail, 0.14 * ma), (1.0, tail, 0.0)])
        band = _lin(b, _crescent(core_o, core_i), (44, 4, 86, 58),
                    [(0.0, mid, 0.88 * ma), (0.30, mid, 0.72 * ma),
                     (0.64, deep, 0.42 * ma), (1.0, dark, 0.0)])
        rim = _lin(b, _ribbon(rim_pts,
                              [0.0, 0.8, 1.2, 1.2, 0.9, 0.6, 0.0],
                              [0.0, 2.2, 3.6, 3.8, 3.0, 1.8, 0.0]),
                   (94, 4, 52, 50),
                   [(0.0, mid, 0.0), (0.18, GOLD if is_boss else spark, 0.80 * ma),
                    (0.42, hot, 0.98 * ma), (0.76, spark, 0.48 * ma), (1.0, mid, 0.0)])
        fil = _lin(b, _ribbon(fil_pts, [0.0, 1.0, 1.8, 1.6, 0.9, 0.0]),
                   (86, 12, 84, 57),
                   [(0.0, spark, 0.0), (0.28, hot, 0.68 * ma),
                    (0.68, mid, 0.28 * ma), (1.0, mid, 0.0)])
        frames.append(b.native.frame(idx, elements=[wake, band, fil, rim], script='stop();'))

        # Dedicated 1-shape ghost for L0 (replaces heavy 4-5 shape duplicate)
        gh = _lin(b, _crescent(core_o, core_i), (44, 4, 86, 58),
                  [(0.0, mid, 0.78 * ga), (0.45, deep, 0.48 * ga), (1.0, dark, 0.0)])
        g_frames.append(b.native.frame(idx, elements=[gh], script='stop();'))

    symbols[key] = b.native.symbol(
        key, [b.native.layer('外弧风刃', frames)], symbol_type='movie clip'
    )
    symbols[ghost_key] = b.native.symbol(
        ghost_key, [b.native.layer('外弧残影', g_frames)], symbol_type='movie clip'
    )


def _build_dash_wind(b, symbols):
    """6-frame centrifugal crimson-gold cyclone exclusive to powered XIII 旋刃冲刺.

    Mounted with the exact same transform as 旋转刀光 inside 动作/旋刃冲刺 so
    the spiraling ribbons stay locked to the 30-deg tilted spin plane. Uses
    outward radial drift + sharp tangential sparks instead of a rigid hula-hoop.
    F1 blank; F2..F7 match phases 0..5.
    """
    key = b.PREFIX + '特效/旋冲气流'
    hot, mid, spark, deep, _ = BLOOD
    cx, cy = 171.0, 13.0
    frames = [b.native.frame(0, script='stop();')]

    # (rx, ry, phase_off_deg, span_deg, max_w, drift, kind, alpha)
    arc_specs = [
        (198, 44,  10, 225, 13.5, 0.14, 'shadow', 0.44),
        (202, 45,   6, 190,  5.2, 0.11, 'bright', 0.88),
        (168, 37, 190, 210, 10.5, 0.13, 'shadow', 0.34),
        (172, 38, 186, 170,  4.0, 0.10, 'bright', 0.72),
    ]
    for phase in range(6):
        base_deg = 180.0 + phase * 60.0
        shapes = []
        # Soft luminous crimson outer pressure wisps (gradient-faded, no gray wireframe line)
        for off, span, rx, ry, w, al in [
            (base_deg + 32, 175, 220, 49, 4.2, 0.34),
            (base_deg + 212, 160, 214, 48, 3.6, 0.28),
        ]:
            pts = _arc_pts(cx, cy, rx, ry, off, off - span, 11, r_drift=0.09)
            ws = [w * (math.sin(i / 10.0 * math.pi) ** 0.7) for i in range(11)]
            shapes.append(_lin(
                b, _ribbon(pts, ws), (pts[0][0], pts[0][1], pts[-1][0], pts[-1][1]),
                [(0.0, mid, 0.0), (0.30, mid, al), (0.70, deep, al * 0.62), (1.0, RUBY, 0.0)],
            ))

        for rx, ry, off, span, mw, drift, kind, alpha in arc_specs:
            steps = 12
            pts = _arc_pts(cx, cy, rx, ry, base_deg + off, base_deg + off - span, steps, r_drift=drift)
            ws = []
            for s in range(steps):
                t = s / (steps - 1)
                ws.append(mw * (math.sin(t * math.pi) ** 0.58) * (1.35 - 1.05 * t))
            ph, pt = pts[0], pts[-1]
            cmds = _ribbon(pts, ws)
            if kind == 'bright':
                shapes.append(_lin(
                    b, cmds, (ph[0], ph[1], pt[0], pt[1]),
                    [(0.0, hot, alpha), (0.20, GOLD, alpha * 0.90),
                     (0.48, mid, alpha * 0.62), (0.82, deep, alpha * 0.22), (1.0, RUBY, 0.0)],
                ))
            else:
                shapes.append(_lin(
                    b, cmds, (ph[0], ph[1], pt[0], pt[1]),
                    [(0.0, mid, alpha * 0.72), (0.24, mid, alpha * 0.96),
                     (0.58, deep, alpha * 0.64), (1.0, RUBY, 0.0)],
                ))

        # 3 sharp tangential spark-needles flung off the spinning blade rim
        for s_off, r_mult, slen, sw, col in [
            (-18, 1.04, 46, 2.0, GOLD),
            (162, 1.02, 38, 1.7, hot),
            (-78, 1.12, 32, 1.5, spark),
        ]:
            ang = math.radians(base_deg + s_off)
            x0 = cx + 204 * r_mult * math.cos(ang)
            y0 = cy + 46 * r_mult * math.sin(ang)
            # Tangent (pointing backward along spin wake with slight outward fling)
            tx = 204 * math.sin(ang) + 28 * math.cos(ang)
            ty = -46 * math.cos(ang) + 10 * math.sin(ang)
            ln = math.hypot(tx, ty) or 1.0
            shapes.append(_solid(b, _needle(x0, y0, x0 + tx / ln * slen, y0 + ty / ln * slen, sw, bend=3.0), col, 0.86))

        frames.append(b.native.frame(phase + 1, elements=shapes, script='stop();'))

    symbols[key] = b.native.symbol(
        key, [b.native.layer('旋冲气流', frames)], symbol_type='movie clip'
    )


def _set_instance_alpha(b, inst, alpha):
    for child in list(inst):
        if child.tag == b.N + 'color':
            inst.remove(child)
    if alpha < 0.999:
        E.SubElement(E.SubElement(inst, b.N + 'color'), b.N + 'Color',
                     alphaMultiplier=_fmt(alpha))


def _project_spin(b, symbols):
    """Restore R11's 6-layer spin structure without live filters.

    L0 外弧残影 (bladeArcGhost, 1-shape dedicated ghost, blank on F1)
    L1 贴刀残影 (bladeGhost, 0.34 alpha)
    L2 刀身残影 (刀身残影, 0.24 alpha)
    L3 外弧刀光 (bladeArc, 5-frame baked alpha, blank on F1)
    L4 贴刀光   (bladeInner)
    L5 刀身     (899 current)
    """
    spin_layers = b.art.layers(symbols[b.PREFIX + '特效/旋转刀光'], b.NS)
    if [l.get('name') for l in spin_layers] != [
        '图层_3_复制', '图层_5', '图层_4', '图层_3_复制', '图层_3', '图层_2'
    ]:
        raise ValueError('Unexpected R11 spin layers')
    l0, l1, l2, l3, l4, l5 = list(spin_layers)
    configs = [
        (l0, '外弧残影', b.PREFIX + '特效/刀光外弧残影', 'bladeArcGhost', 1.00),
        (l1, '贴刀残影', b.PREFIX + '特效/刀光残影',     'bladeGhost',    0.34),
        (l2, '刀身残影', b.PREFIX + '特效/刀身残影',     'bladeBodyGhost', 0.24),
        (l3, '外弧刀光', b.PREFIX + '特效/刀光外弧',     'bladeArc',      1.00),
        (l4, '贴刀光',   b.PREFIX + '特效/刀光',         'bladeInner',    1.00),
        (l5, '图层_2',   None,                           None,            1.00),
    ]
    for layer, new_name, ref, inst_name, alpha in configs:
        layer.set('name', new_name)
        for node in layer.findall('.//x:DOMSymbolInstance', b.NS):
            node.attrib.pop('blendMode', None)
            if ref is not None:
                node.set('libraryItemName', ref)
                node.set('symbolType', 'movie clip')
                for attr in ('loop', 'firstFrame', 'lastFrame'):
                    node.attrib.pop(attr, None)
            if inst_name is not None:
                node.set('name', inst_name)
            _set_instance_alpha(b, node, alpha)

    # Mount 旋冲气流 strictly at 旋转刀光's transform inside 动作/旋刃冲刺
    dash = symbols[b.PREFIX + '动作/旋刃冲刺']
    dash_layers = b.art.layers(dash, b.NS)
    spin_inst = next(
        e for e in dash.findall('.//x:DOMSymbolInstance', b.NS)
        if e.get('libraryItemName') == b.PREFIX + '特效/旋转刀光'
    )
    spin_mat_el = spin_inst.find('x:matrix/x:Matrix', b.NS)
    mat = tuple(
        float(spin_mat_el.get(k, dv)) if spin_mat_el is not None else dv
        for k, dv in [('a', 1), ('b', 0), ('c', 0), ('d', 1), ('tx', 0), ('ty', 0)]
    )
    wind_clip = b.native.instance(
        b.PREFIX + '特效/旋冲气流', matrix=mat,
        symbol_type='movie clip', name='bladeDashWind',
    )
    spin_layer = spin_inst.getparent().getparent().getparent().getparent()
    spin_idx = list(dash_layers).index(spin_layer)
    dash_layers.insert(
        spin_idx + 1,
        b.native.make_sparse_layer('旋冲气流', 54, {0: {'duration': 54, 'elements': [wind_clip]}}),
    )


# ---------------------------------------------------------------------------
# 2. Sweep vortex (牙通牙): 2A pure-vector single-pass normal strokes
# ---------------------------------------------------------------------------

def _unwrap_leaf(b, symbols, wrapper_name):
    wrapper = symbols[wrapper_name]
    leaf, = wrapper.findall('.//x:DOMSymbolInstance', b.NS)
    if (leaf.get('symbolType') != 'graphic'
            or len(wrapper.findall('.//x:DOMFrame', b.NS)) != 1
            or any(child.tag != b.N + 'transformationPoint' for child in leaf)):
        raise ValueError('Unexpected wind component ' + wrapper.get('name'))
    return leaf.get('libraryItemName')


def _scale_matrix_about_pivot(node, b, factor, dx=0.0, dy=0.0):
    if abs(factor - 1.0) < 1e-4 and abs(dx) < 1e-4 and abs(dy) < 1e-4:
        return
    m_el = node.find('x:matrix/x:Matrix', b.NS)
    if m_el is None:
        m_el = E.SubElement(E.SubElement(node, b.N + 'matrix'), b.N + 'Matrix')
    a = float(m_el.get('a', '1'))
    bv = float(m_el.get('b', '0'))
    c = float(m_el.get('c', '0'))
    d = float(m_el.get('d', '1'))
    tx = float(m_el.get('tx', '0'))
    ty = float(m_el.get('ty', '0'))
    tp = node.find('x:transformationPoint/x:Point', b.NS)
    px = float(tp.get('x', '0')) if tp is not None else 0.0
    py = float(tp.get('y', '0')) if tp is not None else 0.0
    cx = a * px + c * py + tx
    cy = bv * px + d * py + ty
    na, nb, nc, nd = a * factor, bv * factor, c * factor, d * factor
    ntx = cx - (na * px + nc * py) + dx
    nty = cy - (nb * px + nd * py) + dy
    for k, val in [('a', na), ('b', nb), ('c', nc), ('d', nd), ('tx', ntx), ('ty', nty)]:
        m_el.set(k, _fmt(val))


def _wind_node(b, symbols, src, tone, alpha, blend='normal', scale=1.0, dx=0.0, dy=0.0, bx=0, by=0):
    node = deepcopy(src)
    for child in list(node):
        if child.tag in (b.N + 'color', b.N + 'filters'):
            node.remove(child)
    _adv_color(b, node, tone, alpha)
    if scale != 1.0 or dx != 0.0 or dy != 0.0:
        _scale_matrix_about_pivot(node, b, scale, dx, dy)
    if blend == 'add' or bx > 0 or by > 0:
        node.set('symbolType', 'movie clip')
        for attr in ('loop', 'firstFrame', 'lastFrame'):
            node.attrib.pop(attr, None)
        if blend and blend != 'normal':
            node.set('blendMode', blend)
        else:
            node.attrib.pop('blendMode', None)
        if bx > 0 or by > 0:
            E.SubElement(E.SubElement(node, b.N + 'filters'), b.N + 'BlurFilter',
                         blurX=str(bx), blurY=str(by), quality='1')
    else:
        node.attrib.pop('blendMode', None)
        leaf_name = _unwrap_leaf(b, symbols, node.get('libraryItemName'))
        node.set('libraryItemName', leaf_name)
        node.set('symbolType', 'graphic')
        node.set('loop', 'single frame')
    return node


def _wind_frame_nodes(b, symbols, moves, pal, is_boss):
    """Build layered single-pass normal-blended strokes for one R11 vortex pose."""
    hot, mid, spark, deep, tail = pal
    if not moves:
        return []
    heads = {n.get('libraryItemName'): n for n in moves.values() if n.get('blendMode') == 'add'}
    paired_shadows = [
        n for n in moves.values()
        if n.get('blendMode') != 'add' and n.get('libraryItemName') in heads
    ]
    hero_shadow = next(
        (n for n in paired_shadows if n.get('blendMode') == 'hardlight'),
        paired_shadows[-1] if paired_shadows else None,
    )
    hero_head = heads[hero_shadow.get('libraryItemName')] if hero_shadow is not None else None
    sec_shadows = [n for n in paired_shadows if n is not hero_shadow][: (2 if is_boss else 1)]
    sec_heads = {heads[s.get('libraryItemName')] for s in sec_shadows}

    wisps = [
        n for n in moves.values()
        if n.get('blendMode') != 'add' and n not in paired_shadows
    ]
    keep_wisps = set(wisps[: (3 if is_boss else 2)])

    unpaired_add = [
        (d, n) for d, n in moves.items()
        if n.get('blendMode') == 'add' and n is not hero_head and n not in sec_heads
    ]
    cap = 6 if is_boss else 4
    if len(unpaired_add) > cap:
        unpaired_sorted = sorted(unpaired_add, key=lambda kv: kv[0])
        step = (len(unpaired_sorted) - 1) / (cap - 1)
        picked = {unpaired_sorted[round(i * step)][1] for i in range(cap)}
    else:
        picked = {n for _, n in unpaired_add}

    low_backed = False
    out = []
    for d, n in moves.items():
        if n in keep_wisps:
            out.append(_wind_node(b, symbols, n, mid if is_boss else deep,
                                  0.24 if is_boss else 0.20))
        elif n is hero_head:
            out.append(_wind_node(b, symbols, n, '#FF1838' if is_boss else '#18DCFF',
                                  0.68 if is_boss else 0.64))
        elif n is hero_shadow:
            out.append(_wind_node(
                b, symbols, n, deep, 0.72 if is_boss else 0.64,
                bx=VORTEX_HERO_BLUR_X, by=VORTEX_HERO_BLUR_Y,
            ))
        elif n in sec_heads:
            out.append(_wind_node(b, symbols, n, spark, 0.42 if is_boss else 0.38))
        elif n in sec_shadows:
            out.append(_wind_node(b, symbols, n, RUBY if is_boss else deep, 0.28 if is_boss else 0.22))
        elif n in picked:
            if d <= 10 and not low_backed:
                low_backed = True
                out.append(_wind_node(b, symbols, n, mid, 0.42 if is_boss else 0.38))
                out.append(_wind_node(b, symbols, n, deep, 0.28 if is_boss else 0.24))
            elif d < 14:
                out.append(_wind_node(b, symbols, n, spark, 0.54 if is_boss else 0.48))
            else:
                out.append(_wind_node(b, symbols, n, hot, 0.72 if d <= 20 else 0.80))
    return out


def _project_wind(b, symbols):
    key = b.PREFIX + '特效/特效与子弹/牙通牙/牙通牙'
    action = symbols[b.PREFIX + '动作/横扫']
    inst, = [
        i for i in action.findall('.//x:DOMSymbolInstance', b.NS)
        if i.get('libraryItemName') == key
    ]
    frame = inst.getparent().getparent()
    if (frame.get('index'), frame.get('duration'), inst.get('firstFrame')) != ('15', '65', '4'):
        raise ValueError('Unexpected R11 vortex timing')
    for attr in ('firstFrame', 'symbolType', 'loop'):
        inst.attrib.pop(attr, None)
    inst.set('name', 'bladeWind')
    old_color = inst.find('x:color', b.NS)
    if old_color is not None:
        inst.remove(old_color)
    frame.getparent().getparent().set('name', '横扫旋风')

    poses = [dict() for _ in range(65)]
    for layer in b.art.layers(symbols[key], b.NS):
        depth = int(layer.get('name').split('_')[-1])
        for f in layer.findall('./x:frames/x:DOMFrame', b.NS):
            index = int(f.get('index')) - 4
            clips = f.findall('x:elements/x:DOMSymbolInstance', b.NS)
            if not clips:
                continue
            if not 0 <= index < len(poses) or f.get('duration', '1') != '1':
                raise ValueError('Unexpected R11 vortex pose')
            poses[index][depth], = clips

    # Frame 0 (F1) = blank; 1..65 (F2..F66) = γ ION; 66..130 (F67..F131) = XIII BLOOD
    total = 131
    max_slots = 20
    slots = [{} for _ in range(max_slots)]
    for offset, pal, is_boss in [(1, ION, False), (66, BLOOD, True)]:
        for p_idx, pose in enumerate(poses):
            nodes = _wind_frame_nodes(b, symbols, pose, pal, is_boss)
            if len(nodes) > max_slots:
                raise ValueError(f'Vortex slot overflow: {len(nodes)}')
            for s_idx, node in enumerate(nodes):
                slots[s_idx][offset + p_idx] = {'elements': [node]}

    layers = [b.native.layer('动作同步', [b.native.frame(0, total, script='stop();')])]
    layers += [b.native.make_sparse_layer('风痕' + str(i), total, keys)
               for i, keys in enumerate(slots) if keys]
    symbols[key] = b.native.symbol(key, layers, symbol_type='movie clip')


# ---------------------------------------------------------------------------
# 3. Elemental edge (属性外沿): sharp fissure warning + 7-frame dynamic bursts
# ---------------------------------------------------------------------------

def _brush_stroke(b, pts, max_w, stops, skew=0.34):
    """Smooth anime ink-brush / 牙通牙-style curved crescent stroke.

    Tapers cleanly to 0 px needle tips at both ends with asymmetric peak width
    near t = skew; gradient runs from leading tip pts[0] to vanishing tail pts[-1].
    """
    n = len(pts)
    ws = []
    for i in range(n):
        t = i / (n - 1)
        if t <= 0.0 or t >= 1.0:
            ws.append(0.0)
        else:
            env = math.sin(t * math.pi) ** 0.56
            bias = (1.36 - 1.08 * t) if skew < 0.5 else (0.28 + 1.08 * t)
            ws.append(max_w * env * max(0.18, bias))
    p0, p1 = pts[0], pts[-1]
    return _lin(b, _ribbon(pts, ws), (p0[0], p0[1], p1[0], p1[1]), stops)


def _warning_elements(b, tag, pal, is_boss):
    """Local space: x in [0, 60], y = 0 ground, y = -120 top of hitbox column.

    Sleek crouching luminous ground-fissure crack + soft inward-sweeping curved
    wind-wisps + angled rising sparks (no hard black outline, no tall bowtie).
    """
    hot, mid, spark, deep, tail = pal
    # Soft luminous ground-fissure halo fading smoothly to 0
    gnd_o = [(-14, 0.0), (8, -9.5), (30, -13.0), (52, -9.5), (74, 0.0)]
    gnd_i = [(-14, 0.0), (10, 5.5), (30, 7.5), (50, 5.5), (74, 0.0)]
    gnd_rim = _rad(b, _crescent(gnd_o, gnd_i), 30, -1.5, 44, 10,
                   [(0.0, mid, 0.68), (0.45, deep, 0.52), (0.82, tail, 0.18), (1.0, tail, 0.0)])
    # Razor glowing crack across the floor
    crack_pts = [(-8, -1.2), (10, -2.8), (22, -0.8), (32, -3.2), (44, -1.0), (68, -1.2)]
    crack = _lin(b, _ribbon(crack_pts, [0.0, 2.0, 2.6, 2.8, 2.2, 0.0]), (-8, -1, 68, -1),
                 [(0.0, mid, 0.0), (0.28, GOLD if is_boss else spark, 0.90),
                  (0.52, hot, 0.98), (0.76, GOLD if is_boss else spark, 0.88), (1.0, mid, 0.0)])
    # Low sleek crouching inward brackets marking exact horizontal span
    fl = _brush_stroke(b, [(-4, 2), (2, -9), (16, -22)], 3.0,
                       [(0.0, deep, 0.0), (0.35, mid, 0.84), (0.78, hot, 0.90), (1.0, spark, 0.0)])
    fr = _brush_stroke(b, [(64, 2), (58, -9), (44, -22)], 3.0,
                       [(0.0, deep, 0.0), (0.35, mid, 0.84), (0.78, hot, 0.90), (1.0, spark, 0.0)])
    # 2 gentle asymmetric rising wind-wisps (lower & wider, hints energy gathering)
    w1 = _brush_stroke(b, [(6, -2), (34, -20), (50, -48), (26, -86)], 2.8,
                       [(0.0, mid, 0.56), (0.45, spark, 0.44), (1.0, hot, 0.0)])
    w2 = _brush_stroke(b, [(54, -2), (28, -18), (12, -46), (34, -78)], 2.2,
                       [(0.0, deep, 0.44), (0.50, mid, 0.34), (1.0, spark, 0.0)])
    shapes = [gnd_rim, w2, w1, crack, fl, fr]
    for x0, y0, dx, dy, sw, col in [
        (14, -10, -5, -16, 1.4, hot),
        (42, -18, 6, -22, 1.6, GOLD if is_boss else spark),
        (24, -42, 7, -18, 1.2, spark),
        (38, -58, -4, -16, 1.1, hot),
    ]:
        shapes.append(_solid(b, _needle(x0, y0, x0 + dx, y0 + dy, sw, bend=1.6), col, 0.78))
    return shapes


def _wave_burst_elements(b, pal, is_boss, step):
    """7-frame roaring concave plasma-sickle cleave eruption (波属性短波).

    Local x = 0 sits right at the sword-tip impact crater (191.8 px in body).
    Deeply concave, forward-sweeping razor crescent crest with wild sweeping
    feathered anime brushstrokes erupting past the silhouette (no plump leaf,
    no cardboard sawtooth, no hard black outline, no abrupt breakup pop).
    """
    hot, mid, spark, deep, tail = pal
    fade   = [1.00, 0.96, 0.84, 0.64, 0.44, 0.26, 0.12][step]
    reach  = [108.0, 148.0, 168.0, 180.0, 188.0, 194.0, 198.0][step]
    h      = [116.0, 162.0, 182.0, 190.0, 195.0, 198.0, 200.0][step]
    bx     = [-24.0, -10.0, 10.0, 28.0, 48.0, 66.0, 82.0][step]
    thin   = [1.00, 0.92, 0.78, 0.62, 0.46, 0.30, 0.16][step]
    spread = step / 6.0
    shapes = []

    # 1. Wide razor-sharp luminous ground-rupture shock-slice along y = 0
    gl = -66.0 - step * 10.0
    gr = reach + 42.0 + step * 6.0
    gh = max(2.0, 12.0 * thin)
    gnd_o = [(gl, 2.0), (gl * 0.25, -gh * 0.8), (bx + 40, -gh * 1.15), (gr * 0.74, -gh * 0.65), (gr, 2.0)]
    gnd_i = [(gl, 2.0), (bx + 24, gh * 0.50), (gr * 0.68, gh * 0.40), (gr, 2.0)]
    shapes.append(_rad(
        b, _crescent(gnd_o, gnd_i), (gl + gr) * 0.44, -1.0, (gr - gl) * 0.56, gh * 1.2,
        [(0.0, spark, 0.80 * fade), (0.36, mid, 0.72 * fade),
         (0.72, deep, 0.42 * fade), (1.0, tail, 0.0)],
    ))
    if step <= 5:
        shapes.append(_brush_stroke(
            b, [(bx + 4, -1.5), (gr * 0.50, -2.5), (gr * 0.96, 0.8)], max(1.0, 4.8 * thin),
            [(0.0, hot, 0.98 * fade), (0.42, GOLD if is_boss else spark, 0.80 * fade), (1.0, mid, 0.0)],
            skew=0.20,
        ))
        # Fierce backward recoil slash-curl off the impact crater
        shapes.append(_brush_stroke(
            b, [(bx - 2, -1.0), (gl * 0.56, -15.0 - step * 3.0), (gl * 1.02, -32.0 - step * 5.0)],
            max(1.2, 6.8 * thin),
            [(0.0, mid, 0.78 * fade), (0.46, deep, 0.48 * fade), (1.0, tail, 0.0)],
            skew=0.26,
        ))

    # 2. Sleek, DEEPLY CONCAVE razor-hooked sickle wave-wash (NOT a plump teardrop leaf!)
    # Sweeps far forward low, whips steeply up-forward, hooks sharply back-up at top horn!
    outer = [
        (bx - 12.0, 4.0),
        (bx + (reach - bx) * 0.58, -h * 0.14),
        (reach * 0.96, -h * 0.40),
        (reach * 1.04, -h * 0.72),
        (reach * 0.62, -h * 1.04),
    ]
    if step <= 5:
        # Narrow, deeply hollowed inner curve -> ferocious glowing crescent blade silhouette
        belly = 38.0 * (1.0 - 0.56 * spread)
        wash_i = [
            (bx - 12.0, 4.0),
            (bx + (reach - bx) * 0.58 - belly * 0.68, -h * 0.22),
            (reach * 0.96 - belly * 1.08, -h * 0.48),
            (reach * 1.04 - belly * 0.92, -h * 0.76),
            (reach * 0.62, -h * 1.04),
        ]
        wa = fade * (0.94 - 0.40 * spread)
        shapes.append(_lin(
            b, _crescent(outer, wash_i), (reach + 6, -h * 0.44, bx + 18, -h * 0.56),
            [(0.0, mid, 0.94 * wa), (0.34, deep, 0.76 * wa),
             (0.72, deep, 0.34 * wa), (1.0, tail, 0.0)],
        ))

    # 3. 7 WILD, diverging sweeping feathered brushstrokes breaking boldly past the concave hollow!
    # Head sits near/ahead of the wave crest; sleek tails whip fiercely backward & downward!
    plumes = [
        # Soaring whip-horn tail flicking way back-up from the top crest
        ((0.62, -1.04), (0.92, -0.78), (0.14, -0.82), 14.5, 16, -24, 'hot'),
        # Long fierce upper-mid sweeping flame-streamer bursting far back
        ((1.03, -0.70), (0.68, -0.58), (-0.34, -0.50), 15.0, 26, -12, 'mid'),
        # Roaring central ripping plasma-ribbon connecting back across the crater
        ((0.96, -0.40), (0.48, -0.34), (-0.42, -0.18), 16.5, 30, -4, 'mid'),
        # High-velocity low ground-skimming cutting jet
        ((1.02, -0.12), (0.52, -0.10), (-0.32,  0.02), 12.0, 38, 0, 'hot'),
        # Secondary wild arcing upward plume tearing off the inner back (breaks silhouette!)
        ((0.86, -0.88), (0.46, -0.68), (-0.18, -0.62), 9.5,  14, -20, 'spark'),
        # High-speed diagonal forward-shooting fang-streak piercing past the prow!
        ((1.14, -0.56), (0.82, -0.36), (0.16, -0.10), 8.2,   34, -10, 'hot'),
        # Slender twisting vortex curl bridging inner hollow to floor
        ((0.76, -0.26), (0.28, -0.22), (-0.38, -0.02), 9.0,  22, -2, 'deep'),
    ]
    for pi, ((hx, hy), (mx_r, my_r), (tx_r, ty_r), mw, dx_d, dy_d, tone) in enumerate(plumes):
        if step == 6 and pi in (1, 2, 6):
            continue
        sx_off = spread * dx_d
        sy_off = spread * dy_d
        tail_pull = spread * 0.56
        p_h = (reach * hx + sx_off, h * hy + sy_off)
        p_m = (reach * mx_r + sx_off * 0.8 + tail_pull * 28.0, h * my_r + sy_off * 0.72)
        p_t = (reach * tx_r + sx_off * 0.4 + tail_pull * 86.0, h * ty_r + sy_off * 0.44)
        w = max(1.0, mw * thin)
        if tone == 'hot':
            stops = [(0.0, hot, 0.96 * fade), (0.22, GOLD if is_boss else spark, 0.84 * fade),
                     (0.54, mid, 0.44 * fade), (1.0, deep, 0.0)]
        elif tone == 'spark':
            stops = [(0.0, GOLD if is_boss else spark, 0.90 * fade), (0.34, mid, 0.62 * fade),
                     (0.70, deep, 0.22 * fade), (1.0, tail, 0.0)]
        elif tone == 'deep':
            stops = [(0.0, mid, 0.78 * fade), (0.44, deep, 0.46 * fade), (1.0, tail, 0.0)]
        else:
            stops = [(0.0, spark, 0.92 * fade), (0.26, mid, 0.80 * fade),
                     (0.62, deep, 0.34 * fade), (1.0, tail, 0.0)]
        shapes.append(_brush_stroke(b, [p_h, p_m, p_t], w, stops, skew=0.22))

    # 4. Razor-sharp primary & secondary incandescent leading shock-crests (with vibrant mid backing)
    if step <= 3:
        lw = [7.4, 5.8, 4.2, 2.6][step]
        shapes.append(_lin(
            b, _ribbon(outer, [0.0, lw * 0.22, lw * 0.32, lw * 0.22, 0.0],
                       [0.0, lw * 0.80, lw * 1.15, lw * 0.80, 0.0]),
            (bx + 24, 0, reach * 0.64, -h),
            [(0.0, spark, 0.0), (0.12, hot, 1.0 * fade),
             (0.70, hot, 0.98 * fade), (0.88, GOLD if is_boss else spark, 0.56 * fade), (1.0, mid, 0.0)],
        ))
    else:
        lw = max(1.0, 2.6 * (1.0 - (step - 4) * 0.28))
        for seg in (outer[:4], outer[1:]):
            n = len(seg)
            ws = [lw * math.sin(i / (n - 1) * math.pi) for i in range(n)]
            shapes.append(_lin(
                b, _ribbon(seg, [w * 0.28 for w in ws], ws),
                (seg[0][0], seg[0][1], seg[-1][0], seg[-1][1]),
                [(0.0, spark, 0.0), (0.48, hot, 0.92 * fade), (1.0, mid, 0.0)],
            ))

    # Sleek chasing inner shock-arc erupting tightly 1 beat behind
    if 1 <= step <= 5:
        k = (step - 1) / 4.0
        bx2 = -18.0 + k * 60.0
        rx2 = 72.0 + k * 78.0
        h2 = 104.0 + k * 64.0
        pts2 = [(bx2, -2), (bx2 + (rx2 - bx2) * 0.64, -h2 * 0.22), (rx2, -h2 * 0.58), (rx2 - 54, -h2)]
        mw2 = 5.4 * (1.0 - 0.56 * k)
        shapes.append(_lin(
            b, _ribbon(pts2, [0.0, mw2 * 0.20, mw2 * 0.28, 0.0], [0.0, mw2 * 0.85, mw2, 0.0]),
            (rx2, -h2 * 0.5, bx2, 0),
            [(0.0, hot, 0.90 * fade), (0.38, GOLD if is_boss else spark, 0.64 * fade),
             (0.76, mid, 0.24 * fade), (1.0, deep, 0.0)],
        ))

    # 5. Step 0..1 explosive crater-impact flash rays right at sword tip (4, -4)
    if step <= 1:
        sf = 1.0 if step == 0 else 0.52
        sc = 1.0 if step == 0 else 1.32
        for ang_deg, rlen, rw, col in [
            (-10, 140, 4.6, hot),
            (-32, 132, 3.8, GOLD if is_boss else spark),
            (-58, 108, 3.0, mid),
            (-92,  66, 2.2, spark),
            (-156, 74, 2.8, mid),
        ]:
            ang = math.radians(ang_deg)
            x1, y1 = 4 + math.cos(ang) * rlen * sc, -4 + math.sin(ang) * rlen * sc
            shapes.append(_brush_stroke(
                b, [(4, -4), (4 + math.cos(ang) * rlen * sc * 0.5, -4 + math.sin(ang) * rlen * sc * 0.5 - 5 * sf), (x1, y1)],
                rw * sf, [(0.0, hot, 0.98 * sf), (0.38, col, 0.84 * sf), (1.0, deep, 0.0)], skew=0.18,
            ))

    # 6. 10 varied-size curving ballistic sparks & molten flecks
    sparks = [
        (16, -12, 1.66, -0.28, 40, 2.4, True),
        (28, -36, 1.36, -0.80, 24, 2.0, False),
        (10, -48, 0.66, -1.42, 16, 1.6, True),
        (56, -20, 1.84, -0.14, 46, 2.2, True),
        (44, -76, 1.22, -0.96, 28, 1.9, False),
        (22, -92, 0.38, -1.48, 14, 1.5, False),
        (-8, -24, -1.08, -0.78, 22, 1.8, False),
        (72, -52, 1.58, -0.58, 18, 1.4, True),
        (36, -112, 0.92, -1.26, 20, 1.5, True),
        (88, -84, 1.48, -0.74, 32, 1.6, False),
    ]
    for sx, sy, vx, vy, slen, sw, bright in sparks:
        dist = (step ** 0.78) * 22.0
        x0, y0 = sx + vx * dist, sy + vy * dist + step * step * 1.1
        ln = math.hypot(vx, vy) or 1.0
        cur_len = slen * (1.0 - 0.09 * step)
        x1, y1 = x0 + vx / ln * cur_len, y0 + vy / ln * cur_len
        col = (hot if bright else (GOLD if is_boss else spark)) if step <= 2 else (GOLD if is_boss else spark)
        shapes.append(_solid(b, _needle(x0, y0, x1, y1, max(0.65, sw * (1.0 - 0.10 * step)), bend=2.4), col, 0.92 * fade))
    return shapes


def _slash_burst_elements(b, pal, is_boss, step):
    """7-frame whip-cracking hawk-wing crescent wind-blade (冲属性刀风).

    Bridges straight out of the spinning vortex rim (tail at local x = -172 on F0)
    with sweeping curved feathered brushstrokes matching 牙通牙's exact painterly
    style — razor-tapered needle tips at top horn & bottom heel, zero black
    Sharpie outline, zero flat sawtooth cutout, zero abrupt breakup pop.
    """
    hot, mid, spark, deep, tail = pal
    fade = [1.00, 0.96, 0.82, 0.62, 0.42, 0.24, 0.11][step]
    head_x = [40.0, 94.0, 116.0, 128.0, 136.0, 141.0, 145.0][step]
    tail_x = [-172.0, -112.0, -48.0, 0.0, 38.0, 68.0, 92.0][step]
    h      = [126.0, 142.0, 152.0, 158.0, 162.0, 164.0, 166.0][step]
    thin   = [1.00, 0.92, 0.78, 0.62, 0.46, 0.30, 0.16][step]
    spread = step / 6.0
    shapes = []

    # 1. Long sweeping curved feathered wind-plumes bridging from vortex right into the prow
    plumes = [
        # (x_head_off, y_head_r, y_mid_r, y_tail_r, tail_mul, max_w, tone)
        (  6, -0.44, -0.54, -0.40, 1.00, 22.0, 'mid'),
        ( -8, -0.70, -0.84, -0.74, 0.92, 16.0, 'spark'),
        (-38, -0.96, -1.06, -0.92, 0.74, 12.5, 'hot'),
        ( -6, -0.22, -0.10, -0.18, 0.96, 17.5, 'mid'),
        (-24, -0.54, -0.36, -0.58, 0.84, 10.5, 'deep'),
        (-16, -0.34, -0.44, -0.26, 0.78, 12.0, 'hot'),
    ]
    for pi, (xho, yhr, ymr, ytr, tmul, mw, tone) in enumerate(plumes):
        if step == 6 and pi in (0, 3, 4):
            continue
        xh = head_x + xho + spread * (10.0 if pi % 2 == 0 else -4.0)
        xt = tail_x * tmul + spread * (16.0 if pi >= 3 else 0.0)
        xm = xh * 0.56 + xt * 0.44
        yh = h * yhr + spread * (-8.0 if yhr < -0.55 else 4.0)
        ym = h * ymr + spread * (-6.0 if ymr < -0.50 else 5.0)
        yt = h * ytr
        w = max(1.0, mw * thin)
        if tone == 'hot':
            stops = [(0.0, hot, 0.92 * fade), (0.22, GOLD if is_boss else spark, 0.80 * fade),
                     (0.56, mid, 0.42 * fade), (1.0, deep, 0.0)]
        elif tone == 'spark':
            stops = [(0.0, GOLD if is_boss else spark, 0.86 * fade), (0.34, mid, 0.58 * fade),
                     (0.72, deep, 0.22 * fade), (1.0, tail, 0.0)]
        elif tone == 'deep':
            stops = [(0.0, mid, 0.68 * fade), (0.45, deep, 0.38 * fade), (1.0, tail, 0.0)]
        else:
            stops = [(0.0, spark, 0.86 * fade), (0.26, mid, 0.72 * fade),
                     (0.62, deep, 0.32 * fade), (1.0, tail, 0.0)]
        shapes.append(_brush_stroke(b, [(xh, yh), (xm, ym), (xt, yt)], w, stops, skew=0.24))

    # 2. Sleek asymmetric hawk-wing crescent wash (razor needle tips sweeping far back, alpha->0 rear!)
    foot_x = tail_x * 0.46 - 14.0
    top_x  = head_x - 76.0 - (1.0 - spread) * 20.0
    outer = [
        (foot_x, 5.0),
        (head_x - 4.0,  -h * 0.14),
        (head_x + 20.0, -h * 0.42),
        (head_x + 2.0,  -h * 0.76),
        (top_x,         -h * 1.04),
    ]
    if step <= 5:
        belly = 46.0 * (1.0 - 0.58 * spread)
        inner = [
            (foot_x, 5.0),
            (head_x - 16.0 - belly * 0.72, -h * 0.18),
            (head_x + 4.0  - belly * 1.02, -h * 0.44),
            (head_x - 18.0 - belly * 0.78, -h * 0.74),
            (top_x,                        -h * 1.04),
        ]
        wa = fade * (0.86 - 0.40 * spread)
        shapes.append(_lin(
            b, _crescent(outer, inner), (head_x + 20, -h * 0.44, head_x - belly - 26, -h * 0.44),
            [(0.0, mid, 0.92 * wa), (0.28, mid, 0.74 * wa),
             (0.62, deep, 0.36 * wa), (0.88, tail, 0.08 * wa), (1.0, tail, 0.0)],
        ))

    # 3. Ground-skimming sweeping air-curl wake (soft feathered curve, zero dark hard stroke)
    if step <= 5:
        gx0 = tail_x * 0.52 - 22.0
        gx3 = head_x + 30.0
        shapes.append(_brush_stroke(
            b, [(gx3, 3.0), (gx0 * 0.30 + gx3 * 0.70, -10.0), (gx0 * 0.72 + gx3 * 0.28, -20.0), (gx0, -4.0)],
            max(1.2, 8.8 * thin),
            [(0.0, hot if step <= 1 else spark, 0.86 * fade), (0.32, mid, 0.64 * fade),
             (0.70, deep, 0.28 * fade), (1.0, tail, 0.0)],
            skew=0.26,
        ))

    # 4. Primary razor incandescent swept cutting edge (splits gracefully on steps 4..6)
    if step <= 3:
        ew = [8.4, 6.6, 4.8, 3.0][step]
        shapes.append(_lin(
            b, _ribbon(outer, [0.0, ew * 0.22, ew * 0.32, ew * 0.22, 0.0],
                       [0.0, ew * 0.78, ew * 1.16, ew * 0.80, 0.0]),
            (head_x, 4, head_x - 36, -h * 1.04),
            [(0.0, spark, 0.0), (0.14, hot, 1.0 * fade),
             (0.72, hot, 0.98 * fade), (0.88, GOLD if is_boss else spark, 0.52 * fade), (1.0, mid, 0.0)],
        ))
    else:
        ew = max(1.0, 2.8 * (1.0 - (step - 4) * 0.28))
        for seg in (outer[:4], outer[1:]):
            n = len(seg)
            ws = [ew * math.sin(i / (n - 1) * math.pi) for i in range(n)]
            shapes.append(_lin(
                b, _ribbon(seg, [w * 0.28 for w in ws], ws),
                (seg[0][0], seg[0][1], seg[-1][0], seg[-1][1]),
                [(0.0, spark, 0.0), (0.50, hot, 0.90 * fade), (1.0, mid, 0.0)],
            ))

    # 5. Secondary chasing nested curved shock-arc behind the primary blade
    if step <= 5:
        k = step / 5.0
        ox = head_x - (38.0 - k * 14.0)
        pts2 = [(ox - 78, -2), (ox - 12, -h * 0.22), (ox + 6, -h * 0.52), (ox - 24, -h * 0.82), (ox - 88, -h * 1.00)]
        mw2 = 4.6 * (1.0 - 0.58 * k)
        shapes.append(_lin(
            b, _ribbon(pts2, [0.0, mw2 * 0.22, mw2 * 0.30, mw2 * 0.22, 0.0],
                       [0.0, mw2 * 0.85, mw2, mw2 * 0.78, 0.0]),
            (ox + 8, -h * 0.48, ox - 82, -h * 0.48),
            [(0.0, hot, 0.88 * fade), (0.36, GOLD if is_boss else spark, 0.64 * fade),
             (0.74, mid, 0.26 * fade), (1.0, deep, 0.0)],
        ))

    # 6. Step 0 whip-crack flash crescent
    if step == 0:
        shapes.append(_lin(
            b, _needle(head_x - 52, 8, head_x - 42, -h * 1.06, 5.2, bend=-62.0),
            (head_x, 0, head_x, -h),
            [(0.0, spark, 0.0), (0.46, hot, 0.98), (1.0, spark, 0.0)],
        ))

    # 7. 7 chaotic diverging sharp wind-shards & bright sparks
    shards = [
        (-34, -26, 1.90, -0.14, 46, 2.3, True),
        (  4, -64, 1.68, -0.34, 32, 2.1, False),
        (-20, -98, 1.44, -0.58, 24, 1.8, True),
        ( 26, -42, 2.02,  0.08, 52, 1.9, True),
        (-58, -52, 1.76, -0.04, 38, 1.8, False),
        ( 16, -118, 1.26, -0.74, 18, 1.4, False),
        (-44, -84, 1.56, -0.44, 28, 1.6, True),
    ]
    for sx, sy, vx, vy, slen, sw, bright in shards:
        dist = (step ** 0.72) * 28.0
        x0, y0 = sx + vx * dist, sy + vy * dist
        ln = math.hypot(vx, vy) or 1.0
        cur_len = slen * (1.0 - 0.10 * step)
        x1, y1 = x0 + vx / ln * cur_len, y0 + vy / ln * cur_len
        col = (hot if bright else (GOLD if is_boss else spark)) if step <= 2 else (GOLD if is_boss else spark)
        shapes.append(_solid(b, _needle(x0, y0, x1, y1, max(0.6, sw * (1.0 - 0.11 * step)), bend=2.6), col, 0.90 * fade))
    return shapes


def _project_signal(b, symbols):
    """Build 32-frame 属性外沿: 1 blank, 2..4 warnings, 5..32 7-frame bursts."""
    key = b.PREFIX + '特效/属性外沿'
    frames = [b.native.frame(0, script='stop();')]
    # Frames 2, 3, 4 (idx 1, 2, 3): prewarning (amber, ion, blood)
    for idx, (tag, pal, is_boss) in enumerate([
        ('琥', AMBER, False), ('青', ION, False), ('绯', BLOOD, True),
    ], 1):
        frames.append(b.native.frame(idx, elements=_warning_elements(b, tag, pal, is_boss), script='stop();'))
    # 5..11 amber wave; 12..18 blood wave; 19..25 ion slash; 26..32 blood slash
    cursor = 4
    for pal, is_boss in [(AMBER, False), (BLOOD, True)]:
        for step in range(7):
            frames.append(b.native.frame(cursor, elements=_wave_burst_elements(b, pal, is_boss, step), script='stop();'))
            cursor += 1
    for pal, is_boss in [(ION, False), (BLOOD, True)]:
        for step in range(7):
            frames.append(b.native.frame(cursor, elements=_slash_burst_elements(b, pal, is_boss, step), script='stop();'))
            cursor += 1

    symbols[key] = b.native.symbol(
        key, [b.native.layer('外沿演出', frames)], symbol_type='movie clip'
    )
    for label, hit, sides, tail_frames in [
        ('重劈', 23, 'F', 7),       # F11..F29 (total 37)
        ('横扫', 76, 'FB', 7),      # F64..F82 (total 93)
        ('旋刃冲刺', 50, 'F', 4),   # F38..F54 (total 54)
    ]:
        body_layers = b.art.layers(symbols[b.PREFIX + '动作/' + label], b.NS)
        count = max(
            int(f.get('index', '0')) + int(f.get('duration', '1'))
            for f in body_layers.findall('.//x:DOMFrame', b.NS)
        )
        start_idx = hit - 13
        dur = min(13 + tail_frames, count - start_idx)
        for side in sides:
            clip = b.native.instance(key, symbol_type='movie clip', name='bladeLamp' + side)
            body_layers.insert(
                3,
                b.native.make_sparse_layer(
                    '属性外沿' + side, count,
                    {start_idx: {'duration': dur, 'elements': [clip]}},
                ),
            )


# ---------------------------------------------------------------------------
# 4. Beam (分件/905, 分件/903, 特效/元件 6, 特效/光束蓄力, 分件/可瞄准光束)
# ---------------------------------------------------------------------------

def _beam_shaft_cmds(mx, my, length, hw_muzzle, hw_mid, jitter_amp, phase):
    """Smooth, bell-flared, organically pulsing beam shaft with slender lance taper."""
    n = 16
    top, bot = [], []
    for i in range(n):
        u = i / (n - 1)
        x = mx + length * u
        if u == 0.0:
            top.append((mx - 4.0, my))
            bot.append((mx - 4.0, my))
            continue
        if u == 1.0:
            top.append((x, my))
            bot.append((x, my))
            continue
        if u < 0.08:
            env = hw_muzzle * math.sin((u / 0.08) * math.pi * 0.5)
        elif u < 0.16:
            k = (u - 0.08) / 0.08
            env = hw_muzzle * (1.0 - k) + hw_mid * 0.88 * k
        elif u < 0.74:
            k = (u - 0.16) / 0.58
            env = hw_mid * (0.94 + 0.08 * math.sin(k * math.pi))
        else:
            k = (u - 0.74) / 0.26
            env = hw_mid * 0.94 * ((1.0 - k) ** 1.65)
        w1 = math.sin(u * 19.0 - phase * 2.2)
        w2 = math.sin(u * 35.0 - phase * 3.5 + 1.0)
        fade_j = 1.0 if u < 0.74 else (1.0 - (u - 0.74) / 0.26)
        j = jitter_amp * (0.65 * w1 + 0.35 * w2) * fade_j
        hw = max(0.30, env + j)
        top.append((x, my - hw))
        bot.append((x, my + hw))
    return _crescent(top, bot)


def _mach_ring_shapes(b, cx, cy, rx, ry, pal, is_boss, alpha, thick=3.8):
    """Sleek luminous hollow elliptical Mach shock-ring (no muddy dark stripe)."""
    hot, mid, spark, deep, tail = pal
    out = []
    back_pts = _arc_pts(cx, cy, rx, ry, 96, 264, 11)
    bw = [thick * 0.62 * (math.sin(i / 10.0 * math.pi) ** 0.75) for i in range(11)]
    out.append(_lin(
        b, _ribbon(back_pts, bw), (cx, cy - ry, cx, cy + ry),
        [(0.0, deep, 0.0), (0.50, mid, 0.42 * alpha), (1.0, deep, 0.0)],
    ))
    front_pts = _arc_pts(cx, cy, rx, ry, -86, 86, 13)
    fw_glow = [thick * 1.25 * (math.sin(i / 12.0 * math.pi) ** 0.75) for i in range(13)]
    fw_hot  = [thick * 0.50 * (math.sin(i / 12.0 * math.pi) ** 0.80) for i in range(13)]
    out.append(_lin(
        b, _ribbon(front_pts, fw_glow), (cx, cy - ry, cx, cy + ry),
        [(0.0, deep, 0.0), (0.28, deep, 0.38 * alpha), (0.50, mid, 0.58 * alpha),
         (0.72, deep, 0.38 * alpha), (1.0, deep, 0.0)],
    ))
    out.append(_lin(
        b, _ribbon(front_pts, fw_hot), (cx, cy - ry, cx, cy + ry),
        [(0.0, spark, 0.0), (0.30, GOLD if is_boss else spark, 0.78 * alpha),
         (0.50, hot, 0.98 * alpha), (0.70, GOLD if is_boss else spark, 0.78 * alpha), (1.0, spark, 0.0)],
    ))
    return out


def _helix_segments(b, mx, my, length, amp, step, phase_shift, pal, is_boss, is_gold, fade):
    """Build graceful, elongated, translucent 3D-layered helical plasma ribbons.

    Uses long sweeping wavelengths (~255-305 px, ~2 wide arcs across the shaft)
    and soft translucent luminous fills with zero opaque dark backing — ethereal
    serpentine energy coiling in the aura instead of tight candy-cane tape.
    """
    hot, mid, spark, deep, tail = pal
    n = 36
    x0 = mx + 12.0
    span = max(80.0, length - 20.0)
    if is_boss:
        wavelength = 255.0 if is_gold else 305.0
        speed = 2.05 if is_gold else 1.85
    else:
        wavelength = 235.0
        speed = 2.25

    samples = []
    for i in range(n):
        u = i / (n - 1)
        x = x0 + span * u
        ph = (x / wavelength) * 2.0 * math.pi - step * speed + phase_shift
        env = (math.sin(u * math.pi) ** 0.38) * (1.22 - 0.52 * u) * amp
        y = my + math.sin(ph) * env
        z = math.cos(ph)
        samples.append((x, y, z, u))

    runs = []
    cur = [samples[0]]
    cur_front = samples[0][2] >= 0.0
    for s in samples[1:]:
        is_f = s[2] >= 0.0
        cur.append(s)
        if is_f != cur_front:
            if len(cur) >= 3:
                runs.append((cur_front, cur))
            cur = [s]
            cur_front = is_f
    if len(cur) >= 3:
        runs.append((cur_front, cur))

    back_out, front_out = [], []
    base_w = (3.1 if is_gold else 4.6) if is_boss else 3.8
    for is_f, run in runs:
        m = len(run)
        pts = [(p[0], p[1]) for p in run]
        ws = []
        for idx, (_, _, z, u) in enumerate(run):
            t = idx / (m - 1)
            depth_scale = (0.78 + 0.34 * abs(z)) if is_f else (0.48 + 0.22 * abs(z))
            ws.append(base_w * depth_scale * (math.sin(t * math.pi) ** 0.72) * (1.12 - 0.42 * u))
        pa, pb = pts[0], pts[-1]
        cmds = _ribbon(pts, ws)
        if is_boss and is_gold:
            al = fade * (0.82 if is_f else 0.32)
            sh = _lin(
                b, cmds, (pa[0], pa[1], pb[0], pb[1]),
                [(0.0, spark, 0.0), (0.28, GOLD, 0.88 * al), (0.50, hot, 1.0 * al),
                 (0.74, GOLD, 0.82 * al), (1.0, spark, 0.0)],
            )
        elif is_boss:
            al = fade * (0.66 if is_f else 0.28)
            sh = _lin(
                b, cmds, (pa[0], pa[1], pb[0], pb[1]),
                [(0.0, deep, 0.0), (0.26, mid, 0.86 * al), (0.50, spark, 0.96 * al),
                 (0.76, mid, 0.80 * al), (1.0, RUBY, 0.0)],
            )
        else:
            al = fade * (0.80 if is_f else 0.36)
            sh = _lin(
                b, cmds, (pa[0], pa[1], pb[0], pb[1]),
                [(0.0, deep, 0.0), (0.30, mid, 0.84 * al), (0.52, hot if is_f else spark, 0.96 * al), (1.0, deep, 0.0)],
            )
        (front_out if is_f else back_out).append(sh)
    return back_out, front_out


def _build_charge_fx(b, symbols):
    """24-frame dedicated beam charge effect mounted at eye pivot (7.1, -31.9).

    F1..F12 (idx 0..11): β cyan tactical segmented reticle + suction needles.
    F13..F24 (idx 12..23): XIII Ophiuchus luminous twin spiraling serpentine
    suction streams + crimson-gold contracting arcs + blazing F13 snap glint.
    """
    key = b.PREFIX + '特效/光束蓄力'
    frames = []
    for p_i, (pal, is_boss) in enumerate([(ION, False), (BLOOD, True)]):
        hot, mid, spark, deep, tail = pal
        for s in range(12):
            t = s / 11.0
            shapes = []
            if is_boss:
                if s <= 10:
                    r_outer = 96.0 * (1.0 - 0.72 * t)
                    r_inner = max(3.0, 26.0 * (1.0 - t))
                    base_rot = s * 34.0
                    al_s = min(1.0, 0.30 + t * 0.92)
                    for arm, is_gold in [(0.0, False), (180.0, True)]:
                        pts, ws = [], []
                        steps = 11
                        for k_i in range(steps):
                            u = k_i / (steps - 1)
                            rr = r_outer * ((1.0 - u) ** 1.15) + r_inner * u
                            ang = math.radians(base_rot + arm + u * 150.0)
                            pts.append((rr * math.cos(ang), rr * math.sin(ang)))
                            mw = (5.0 if not is_gold else 3.6) * (1.15 - 0.32 * t)
                            ws.append(mw * math.sin(u * math.pi) ** 0.7)
                        p0, p1 = pts[0], pts[-1]
                        shapes.append(_lin(
                            b, _ribbon(pts, ws), (p0[0], p0[1], p1[0], p1[1]),
                            [(0.0, deep, 0.0), (0.36, GOLD if is_gold else mid, 0.86 * al_s),
                             (0.80, hot if is_gold else spark, 0.98 * al_s), (1.0, hot, 0.0)],
                        ))

                for s_start, s_len, r0 in [(0, 8, 84.0), (4, 7, 68.0)]:
                    if s_start <= s < s_start + s_len:
                        u = (s - s_start) / max(1, s_len - 1)
                        rr = max(5.0, r0 * ((1.0 - u) ** 1.25))
                        al = math.sin(u * math.pi) ** 0.5 * 0.90
                        rot = -s * 22.0 + s_start * 40.0
                        for seg in range(3):
                            a0 = rot + seg * 120.0
                            pts = _arc_pts(0, 0, rr, rr, a0, a0 + 78.0, 9)
                            ws = [3.2 * (1.0 - 0.35 * u) * math.sin(i / 8.0 * math.pi) for i in range(9)]
                            shapes.append(_solid(b, _ribbon(pts, [w * 1.45 for w in ws]), deep, 0.42 * al))
                            shapes.append(_solid(b, _ribbon(pts, ws), GOLD if u > 0.58 else mid, al))

                if s <= 10:
                    for ni in range(8):
                        ang0 = ni * 45.0 + s * 14.0
                        u = ((s + ni * 1.7) % 6.0) / 6.0
                        r_far = (86.0 - u * 66.0) * (1.08 - 0.30 * t)
                        r_near = max(4.0, r_far - (26.0 - 10.0 * u))
                        a_far, a_near = math.radians(ang0), math.radians(ang0 + 18.0)
                        x0, y0 = r_far * math.cos(a_far), r_far * math.sin(a_far)
                        x1, y1 = r_near * math.cos(a_near), r_near * math.sin(a_near)
                        col = GOLD if ni % 2 == 0 else hot
                        shapes.append(_solid(b, _needle(x0, y0, x1, y1, 1.5 + 0.5 * u, bend=2.2), col, 0.85 * (0.4 + 0.6 * u)))

                # F12..F13 (s=10..11) dramatic blazing implosion snap & anamorphic glint
                if s >= 9:
                    gt = (s - 8) / 3.0
                    vr = 30.0 if s == 10 else (24.0 if s == 11 else 34.0)
                    shapes.append(_rad(b, _ellipse_cmds(0, 0, vr, vr), 0, 0, vr, vr,
                                       [(0.0, hot, 0.98 * gt), (0.38, GOLD, 0.82 * gt),
                                        (0.70, mid, 0.54 * gt), (1.0, deep, 0.0)]))
                    gx = 96.0 if s == 11 else 44.0 * gt
                    gy = 52.0 if s == 11 else 24.0 * gt
                    gw = 3.8 if s == 11 else 2.0
                    for x0, y0, x1, y1, w, col in [
                        (-gx, 0, gx, 0, gw * 1.4, mid),
                        (-gx, 0, gx, 0, gw * 0.72, hot),
                        (0, -gy, 0, gy, gw * 1.1, GOLD),
                        (0, -gy, 0, gy, gw * 0.56, hot),
                    ]:
                        shapes.append(_lin(b, _needle(x0, y0, x1, y1, w), (x0, y0, x1, y1),
                                           [(0.0, col, 0.0), (0.5, col, 1.0), (1.0, col, 0.0)]))
            else:
                for s_start, s_len, r0 in [(0, 8, 72.0), (5, 7, 56.0)]:
                    if s_start <= s < s_start + s_len:
                        u = (s - s_start) / max(1, s_len - 1)
                        rr = max(5.0, r0 * ((1.0 - u) ** 1.2))
                        al = math.sin(u * math.pi) ** 0.48 * 0.88
                        rot = s * 15.0 + s_start * 45.0
                        for seg in range(4):
                            a0 = rot + seg * 90.0
                            pts = _arc_pts(0, 0, rr, rr, a0, a0 + 48.0, 7)
                            ws = [2.8 * (1.0 - 0.3 * u) * math.sin(i / 6.0 * math.pi) for i in range(7)]
                            shapes.append(_solid(b, _ribbon(pts, [w * 1.4 for w in ws]), deep, 0.48 * al))
                            shapes.append(_solid(b, _ribbon(pts, ws), hot if u > 0.65 else mid, al))

                if s <= 10:
                    for ni in range(6):
                        ang = math.radians(ni * 60.0 + s * 10.0)
                        u = ((s + ni * 1.3) % 5.0) / 5.0
                        r_far = (68.0 - u * 50.0) * (1.05 - 0.25 * t)
                        r_near = max(4.0, r_far - 20.0)
                        shapes.append(_solid(
                            b, _needle(r_far * math.cos(ang), r_far * math.sin(ang),
                                       r_near * math.cos(ang), r_near * math.sin(ang), 1.4),
                            hot if ni % 2 == 0 else spark, 0.80 * (0.4 + 0.6 * u),
                        ))

                if s >= 10:
                    gx = 58.0 if s == 11 else 30.0
                    gy = 30.0 if s == 11 else 16.0
                    shapes.append(_lin(b, _needle(-gx, 0, gx, 0, 2.6), (-gx, 0, gx, 0),
                                       [(0.0, mid, 0.0), (0.5, hot, 1.0), (1.0, mid, 0.0)]))
                    shapes.append(_lin(b, _needle(0, -gy, 0, gy, 2.0), (0, -gy, 0, gy),
                                       [(0.0, mid, 0.0), (0.5, spark, 0.94), (1.0, mid, 0.0)]))

            cr = 4.0 + 9.5 * (t ** 1.4)
            shapes.append(_rad(b, _ellipse_cmds(0, 0, cr, cr), 0, 0, cr, cr,
                               [(0.0, hot, 0.98), (0.52, GOLD if is_boss else spark, 0.74), (1.0, mid, 0.0)]))

            f_idx = p_i * 12 + s
            scr = PHASE5_BODY13_SCRIPT if f_idx == 0 else 'stop();'
            frames.append(b.native.frame(f_idx, elements=shapes, script=scr))

    symbols[key] = b.native.symbol(
        key, [b.native.layer('光束蓄力', frames)], symbol_type='movie clip'
    )
    return key


def _beam_frame_layers(b, pal, is_boss, s):
    """Build (core_layer, front_layer, muzzle_layer) for beam frame s in 0..11.

    Eye pivot inside 分件/可瞄准光束 is (-9.4, -16.35).
    Soft-edged luminous beam body + rushing internal particle streaks + feathered
    dissolving spear-plume tip (no sharpened pencil, no hard black border) +
    graceful translucent 3D twin-serpent helix (XIII) + razor muzzle blast.
    Vertical radius <= 74 px and x <= 684 px for Cf6BladebotBeamRenderTest margin.
    """
    hot, mid, spark, deep, tail = pal
    mx, my = -9.4, -16.35

    w_env = (
        [1.46, 1.08, 1.32, 0.96, 1.16, 0.86, 0.96, 0.70, 0.48, 0.30, 0.16, 0.07][s]
        if is_boss else
        [1.40, 1.06, 1.22, 0.92, 1.06, 0.80, 0.88, 0.62, 0.44, 0.26, 0.14, 0.06][s]
    )
    alpha = [1.00, 1.00, 0.98, 0.96, 0.92, 0.86, 0.78, 0.66, 0.50, 0.34, 0.20, 0.10][s]
    length = [632.0, 648.0, 640.0, 652.0, 636.0, 626.0, 612.0, 590.0, 560.0, 518.0, 462.0, 392.0][s]

    shaft_back, shaft_core, fx_back, fx_front, muzzle = [], [], [], [], []

    # 1. Soft-edged luminous outer aura + scarlet/cyan plasma body + incandescent white-gold core
    hw_outer = (19.5 if is_boss else 15.5) * w_env
    hw_mid   = (12.0 if is_boss else  9.6) * w_env
    hw_core  = ( 6.8 if is_boss else  4.8) * w_env * (1.28 if s in (0, 2, 4) else 1.0)
    jit_o = (2.1 if is_boss else 1.2) * min(1.0, w_env)
    jit_c = (1.3 if is_boss else 0.6) * min(1.0, w_env)

    # Staggered smooth exponential lengths dissolve the far end naturally (no pencil cone!)
    outer_cmds = _beam_shaft_cmds(mx, my, length + 26.0, hw_outer * 1.28, hw_outer, jit_o, s)
    shaft_back.append(_lin(
        b, outer_cmds, (mx, my - hw_outer * 1.38, mx, my + hw_outer * 1.38),
        [(0.0, RUBY if is_boss else tail, 0.0),
         (0.18, RUBY if is_boss else tail, 0.24 * alpha),
         (0.36, deep, 0.62 * alpha),
         (0.50, mid, 0.72 * alpha),
         (0.64, deep, 0.62 * alpha),
         (0.82, RUBY if is_boss else tail, 0.24 * alpha),
         (1.0, RUBY if is_boss else tail, 0.0)],
    ))
    mid_cmds = _beam_shaft_cmds(mx, my, length - 12.0, hw_mid * 1.26, hw_mid, jit_o * 0.68, s + 0.4)
    shaft_back.append(_lin(
        b, mid_cmds, (mx, my - hw_mid * 1.30, mx, my + hw_mid * 1.30),
        [(0.0, deep, 0.0),
         (0.22, mid, 0.90 * alpha),
         (0.42, spark, 0.98 * alpha),
         (0.58, spark, 0.98 * alpha),
         (0.78, mid, 0.90 * alpha),
         (1.0, deep, 0.0)],
    ))
    core_cmds = _beam_shaft_cmds(mx, my, length - 68.0, hw_core * 1.32, hw_core, jit_c, s + 1.1)
    shaft_core.append(_lin(
        b, core_cmds, (mx, my - hw_core * 1.25, mx, my + hw_core * 1.25),
        [(0.0, GOLD if is_boss else spark, 0.0),
         (0.26, hot, 0.98 * alpha),
         (0.50, hot, 1.00 * alpha),
         (0.74, hot, 0.98 * alpha),
         (1.0, GOLD if is_boss else spark, 0.0)],
    ))

    # 2. High-velocity internal longitudinal plasma flow streaks (roaring particle motion!)
    if s <= 9:
        for fi in range(5 if is_boss else 4):
            fx_len = 135.0 + (fi % 3) * 52.0
            fx0 = mx + 14.0 + ((s * 138 + fi * 127) % max(100, int(length - fx_len - 10)))
            fx1 = min(mx + length - 18.0, fx0 + fx_len)
            off_y = (((fi * 7) % 5) - 2) * hw_core * 0.42 * (1 if (s + fi) % 2 == 0 else -1)
            fw = max(0.8, (2.8 if fi % 2 == 0 else 1.8) * min(1.15, w_env))
            col = hot if fi % 3 == 0 else (GOLD if (is_boss and fi % 3 == 1) else spark)
            shaft_core.append(_lin(
                b, _needle(fx0, my + off_y, fx1, my + off_y, fw), (fx0, my, fx1, my),
                [(0.0, col, 0.0), (0.35, col, 0.88 * alpha), (0.72, hot, 0.96 * alpha), (1.0, col, 0.0)],
            ))

    # 3. Feathered longitudinal-fade incandescent spear-plume tip (dissolves cleanly, never blunt!)
    if s <= 9:
        tip_x = mx + length
        # Soft luminous glowing tip mantle fading smoothly to 0 along x
        m_pts = [(tip_x - 185.0, my), (tip_x - 70.0, my), (min(686.0, tip_x + 48.0), my)]
        shaft_core.append(_lin(
            b, _ribbon(m_pts, [0.0, max(2.0, hw_mid * 0.72), 0.0]),
            (m_pts[0][0], my, m_pts[2][0], my),
            [(0.0, mid, 0.0), (0.28, spark, 0.66 * alpha), (0.60, mid, 0.40 * alpha), (1.0, deep, 0.0)],
        ))
        # Razor piercing white-gold tip flare needle
        c_pts = [(tip_x - 140.0, my), (tip_x - 45.0, my), (min(688.0, tip_x + 56.0), my)]
        shaft_core.append(_lin(
            b, _ribbon(c_pts, [0.0, max(1.0, hw_core * 0.62), 0.0]),
            (c_pts[0][0], my, c_pts[2][0], my),
            [(0.0, hot, 0.0), (0.32, hot, 0.96 * alpha), (0.68, GOLD if is_boss else spark, 0.56 * alpha), (1.0, mid, 0.0)],
        ))
        # 4 diverging slender dispersion wisps peeling off the far tip
        for side, dy_f, dx_b in [(-1, 1.35, 130), (1, 1.35, 130), (-1, 0.78, 86), (1, 0.78, 86)]:
            wx0 = tip_x - dx_b + (s % 2) * 14.0
            wx1 = min(684.0, tip_x + 28.0)
            wy0 = my + side * hw_mid * 0.45
            wy1 = my + side * (hw_outer * dy_f + 4.0)
            fx_front.append(_lin(
                b, _needle(wx0, wy0, wx1, wy1, max(0.7, 2.2 * alpha), bend=side * 4.0),
                (wx0, wy0, wx1, wy1),
                [(0.0, spark, 0.0), (0.36, GOLD if is_boss else hot, 0.78 * alpha), (1.0, mid, 0.0)],
            ))

    # 4. Graceful translucent 3D helical plasma ribbons (XIII: elongated twin crimson+gold serpents)
    if s <= 10:
        h_amp = (hw_outer * 1.18 + 6.0) if is_boss else (hw_outer * 0.92 + 3.0)
        h_amp = min(42.0, h_amp)
        bk1, fr1 = _helix_segments(b, mx, my, length, h_amp, s, 0.0, pal, is_boss, False, alpha)
        fx_back.extend(bk1)
        fx_front.extend(fr1)
        if is_boss:
            bk2, fr2 = _helix_segments(b, mx, my, length, h_amp * 0.92, s, math.pi, pal, True, True, alpha)
            fx_back.extend(bk2)
            fx_front.extend(fr2)

    # 5. Rapidly traveling sleek glowing Mach shock-rings rocketing down the beam shaft
    if s <= 9:
        ring_period = 3 if is_boss else 4
        for spawn in range(0, s + 1, ring_period):
            age = s - spawn
            if age > 5:
                continue
            rx_pos = mx + 28.0 + age * (126.0 if is_boss else 132.0)
            if rx_pos > mx + length - 48.0:
                continue
            r_x = (9.5 if is_boss else 8.5) + age * 1.6
            r_y = ((28.0 if is_boss else 22.0) + age * (5.2 if is_boss else 4.0)) * (0.68 + 0.32 * min(1.2, w_env))
            r_y = min(56.0, r_y)
            r_al = alpha * (1.0 - 0.14 * age) * (0.94 if age == 0 else 0.86)
            fx_front.extend(_mach_ring_shapes(b, rx_pos, my, r_x, r_y, pal, is_boss, r_al,
                                              thick=(4.0 if is_boss else 3.2) * (1.0 - 0.10 * age)))

    # 6. Crackling golden-white plasma arcs & high-velocity flank speed-streaks
    if s <= 7:
        if is_boss:
            for arc_i in range(2):
                ax0 = mx + 44.0 + ((s * 107 + arc_i * 245) % 340)
                if ax0 > mx + length - 150.0:
                    continue
                side = -1.0 if (s + arc_i) % 2 == 0 else 1.0
                pts = []
                for k_i in range(7):
                    ku = k_i / 6.0
                    xx = ax0 + ku * 145.0
                    kink = math.sin(ku * math.pi) * (16.0 + ((k_i * 37 + s * 13 + arc_i * 7) % 20))
                    if k_i in (2, 4):
                        kink *= 0.44
                    pts.append((xx, my + side * kink))
                ws = [1.65 * math.sin(k_i / 6.0 * math.pi) for k_i in range(7)]
                fx_front.append(_lin(b, _ribbon(pts, ws, jagged=True), (pts[0][0], my, pts[-1][0], my),
                                     [(0.0, mid, 0.0), (0.35, GOLD if arc_i == 0 else spark, 0.88 * alpha),
                                      (0.65, hot if arc_i == 0 else GOLD, 0.86 * alpha), (1.0, mid, 0.0)]))
        for st_i in range(5 if is_boss else 3):
            sx0 = mx + 26.0 + ((s * 151 + st_i * 157) % max(120, int(length - 120)))
            slen = 62.0 + (st_i % 3) * 32.0
            side = -1.0 if (st_i + s) % 2 == 0 else 1.0
            sy = my + side * (hw_outer + 5.0 + (st_i * 5) % 14)
            fx_front.append(_lin(
                b, _needle(sx0, sy, min(684.0, sx0 + slen), sy + side * 2.0, 1.5),
                (sx0, sy, sx0 + slen, sy),
                [(0.0, spark, 0.0), (0.50, (GOLD if st_i % 2 == 0 else hot) if is_boss else hot, 0.84 * alpha), (1.0, mid, 0.0)],
            ))

    # 7. Late dissipation wisps (s = 8..11): graceful unraveling residual plasma curls
    if s >= 8:
        k = (s - 8) / 3.0
        for wx, side, wlen in [(70, -1, 155), (210, 1, 175), (340, -1, 125)]:
            if wx + wlen > length + 50:
                continue
            x0 = mx + wx + k * 52.0
            x1 = x0 + wlen
            xm = (x0 + x1) * 0.5
            drift = side * (12.0 + k * 22.0)
            pts = [(x0, my + drift * 0.35), (xm, my + drift), (x1, my + drift * 0.55)]
            fx_front.append(_lin(
                b, _ribbon(pts, [0.0, 3.6 * (1.0 - 0.5 * k), 0.0]), (x0, my, x1, my),
                [(0.0, deep, 0.0), (0.5, mid if is_boss else spark, 0.80 * alpha), (1.0, deep, 0.0)],
            ))

    # 8. Seamless explosive luminous muzzle blast (zero muddy dark seam!)
    if s <= 8:
        mf = [1.00, 0.90, 0.78, 0.60, 0.44, 0.30, 0.18, 0.10, 0.05][s]
        msc = [1.10, 0.96, 1.02, 0.84, 0.72, 0.58, 0.44, 0.32, 0.22][s]
        bx = mx + 5.0

        # Warm soft luminous bloom fusing visor aperture seamlessly into the beam throat
        crx = (54.0 if is_boss else 38.0) * msc
        cry = (34.0 if is_boss else 24.0) * msc
        muzzle.append(_rad(b, _ellipse_cmds(bx + 12.0, my, crx, cry), bx + 12.0, my, crx, cry,
                           [(0.0, hot, 0.86 * mf), (0.28, GOLD if is_boss else spark, 0.68 * mf),
                            (0.60, mid, 0.40 * mf), (0.86, deep, 0.16 * mf), (1.0, deep, 0.0)]))

        # Twin sleek glowing muzzle shock-rings right in front of the visor (s = 0..4)
        if s <= 4:
            r_u = s / 4.0
            ry1 = (38.0 if is_boss else 30.0) + r_u * 26.0
            rx1 = (9.5 if is_boss else 7.5) + r_u * 5.0
            muzzle.extend(_mach_ring_shapes(b, bx + 6.0 + r_u * 14.0, my, rx1, min(68.0, ry1),
                                            pal, is_boss, mf * 0.96, thick=4.0 * (1.0 - 0.35 * r_u)))
            if s <= 2:
                ry2 = (22.0 if is_boss else 17.0) + s * 10.0
                muzzle.extend(_mach_ring_shapes(b, bx + 22.0 + s * 10.0, my, 7.5, ry2,
                                                pal, is_boss, mf * 0.86, thick=3.0))

        # Swept-forward feathered muzzle-brake plasma crown (s = 0..4)
        if s <= 4:
            crown_angles = (-44, -24, -10, 10, 24, 44) if is_boss else (-36, -16, 16, 36)
            for ci, ang_deg in enumerate(crown_angles):
                ang = math.radians(ang_deg + (s * 2.5 if ang_deg > 0 else -s * 2.5))
                clen = ((88.0 if abs(ang_deg) < 28 else 62.0) if is_boss else (66.0 if abs(ang_deg) < 24 else 46.0)) * msc
                cw = (4.2 if abs(ang_deg) < 28 else 3.0) * mf
                x1, y1 = bx + math.cos(ang) * clen, my + math.sin(ang) * clen
                muzzle.append(_lin(
                    b, _needle(bx - 2.0, my, x1, y1, cw, bend=3.2 if ang_deg > 0 else -3.2),
                    (bx, my, x1, y1),
                    [(0.0, hot, 0.98 * mf), (0.36, GOLD if (is_boss and ci % 2 == 0) else mid, 0.84 * mf),
                     (0.76, deep, 0.34 * mf), (1.0, deep, 0.0)],
                ))

        # Ultra-thin razor anamorphic cross-glint needles locked strictly at visor apex
        hx_fwd = (156.0 if is_boss else 116.0) * msc
        hx_bwd = (50.0 if is_boss else 36.0) * msc
        vy = (66.0 if is_boss else 52.0) * msc
        px_apex = bx + 3.0
        for pts, wb, wh, c_out in [
            ([(bx - hx_bwd, my), (px_apex, my), (bx + hx_fwd, my)], 5.6 * mf, 2.6 * mf, GOLD if is_boss else mid),
            ([(px_apex, my - vy), (px_apex, my), (px_apex, my + vy)], 4.2 * mf, 2.0 * mf, mid if is_boss else spark),
            ([(bx - 24 * msc, my - 18 * msc), (px_apex, my), (bx + 62 * msc, my + 42 * msc)], 2.8 * mf, 1.2 * mf, mid),
            ([(bx - 24 * msc, my + 18 * msc), (px_apex, my), (bx + 62 * msc, my - 42 * msc)], 2.8 * mf, 1.2 * mf, mid),
        ]:
            x0, y0 = pts[0]
            x1, y1 = pts[2]
            t_apex = math.hypot(px_apex - x0, my - y0) / max(1.0, math.hypot(x1 - x0, y1 - y0))
            muzzle.append(_lin(b, _ribbon(pts, [0.0, wb, 0.0]), (x0, y0, x1, y1),
                               [(0.0, c_out, 0.0), (max(0.08, t_apex - 0.14), c_out, 0.78 * mf),
                                (t_apex, c_out, 0.92 * mf),
                                (min(0.92, t_apex + 0.24), c_out, 0.58 * mf), (1.0, c_out, 0.0)]))
            muzzle.append(_lin(b, _ribbon(pts, [0.0, wh, 0.0]), (x0, y0, x1, y1),
                               [(0.0, hot, 0.0), (max(0.06, t_apex - 0.10), hot, 0.96 * mf),
                                (t_apex, hot, 1.00 * mf),
                                (min(0.90, t_apex + 0.20), hot, 0.70 * mf), (1.0, hot, 0.0)]))

        # Blazing white-gold blast kernel at visor aperture
        krx, kry = (14.0 if is_boss else 10.5) * msc, (10.5 if is_boss else 8.0) * msc
        muzzle.append(_rad(b, _ellipse_cmds(px_apex, my, krx, kry), px_apex, my, krx, kry,
                           [(0.0, hot, 1.0 * mf), (0.56, GOLD if is_boss else spark, 0.82 * mf), (1.0, mid, 0.0)]))

        # 5 flying muzzle spark streaks bursting rapidly outward
        if s <= 6:
            m_sparks = [
                (-34, 24, 34, 1.9, True), (-15, 32, 44, 1.8, False),
                ( 17, 30, 40, 1.9, True), ( 38, 22, 30, 1.6, False),
                (-158, 14, 22, 1.4, False),
            ]
            for ang_deg, spd, slen, sw, bright in m_sparks:
                ang = math.radians(ang_deg)
                dist = 8.0 + (s ** 0.78) * spd
                x0 = bx + math.cos(ang) * dist
                y0 = my + math.sin(ang) * dist
                cl = slen * (1.0 - 0.10 * s)
                x1, y1 = x0 + math.cos(ang) * cl, y0 + math.sin(ang) * cl
                if abs(y1 - my) > 74.0:
                    continue
                col = hot if bright else (GOLD if is_boss else spark)
                muzzle.append(_solid(b, _needle(x0, y0, x1, y1, max(0.6, sw * (1.0 - 0.11 * s))), col, 0.94 * mf))

    return shaft_back + fx_back + shaft_core, fx_front, muzzle


def _project_beam(b, symbols):
    # 905: keep clean 2-frame tapered native vector symbol (F1=ION cyan, F2=BLOOD crimson)
    beam_key = b.PREFIX + '分件/905'
    src_shape, = symbols[beam_key].findall('.//x:DOMShape', b.NS)
    orig_grad, = src_shape.findall('.//x:LinearGradient', b.NS)
    old_entries = orig_grad.findall('x:GradientEntry', b.NS)
    if len(old_entries) != 3 or {it.get('color') for it in old_entries} != {'#FF0066'}:
        raise ValueError('Changed 905 gradient')
    beam_frames = []
    for idx, pal in enumerate((ION, BLOOD)):
        hot, mid, spark, deep, tail = pal
        cmds = _beam_shaft_cmds(-9.4, -16.35, 628.0, 14.0, 11.0, 0.0, 0.0)
        sh = _lin(b, cmds, (300, -29, 300, -4), [
            (0.0, tail, 0.0), (0.20, deep, 0.80), (0.38, mid, 1.0),
            (0.50, hot, 1.0), (0.62, mid, 1.0), (0.80, deep, 0.80), (1.0, tail, 0.0),
        ])
        beam_frames.append(b.native.frame(idx, elements=[sh], script='stop();'))
    symbols[beam_key] = b.native.symbol(
        beam_key, [b.native.layer('光束色芯', beam_frames)], symbol_type='movie clip'
    )

    # 903: focused 2-frame eye glow bloom (recolored for β cyan & XIII crimson-gold)
    eye_key = b.PREFIX + '分件/903'
    eye_shape, = symbols[eye_key].findall('.//x:DOMShape', b.NS)
    eye_frames = []
    for idx, (pal, is_boss) in enumerate([(ION, False), (BLOOD, True)]):
        hot, mid, spark, deep, tail = pal
        dark = RUBY if is_boss else tail
        art = deepcopy(eye_shape)
        art.set('isDrawingObject', 'true')
        grad, = art.findall('.//x:RadialGradient', b.NS)
        mat, = grad.findall('x:matrix', b.NS)
        grad[:] = [mat]
        _set_stops(grad, b, [(0.0, mid, 0.46), (0.48, deep, 0.30), (0.80, dark, 0.14), (1.0, dark, 0.0)])
        core = _rad(b, _ellipse_cmds(0, 0, 11, 11), 0, 0, 11, 11,
                    [(0.0, hot, 0.96), (0.48, GOLD if is_boss else spark, 0.72), (1.0, mid, 0.0)])
        eye_frames.append(b.native.frame(
            idx, elements=[art, core], script=PHASE5_BODY_SCRIPT if idx == 0 else 'stop();'
        ))
    symbols[eye_key] = b.native.symbol(
        eye_key, [b.native.layer('眼部辉光', eye_frames)], symbol_type='movie clip'
    )

    # 元件 6: razor-thin 2-frame contracting charge ring (paired with new 光束蓄力)
    ring_key = b.PREFIX + '特效/元件 6'
    ring_shape, = symbols[ring_key].findall('.//x:DOMShape', b.NS)
    ring_frames = []
    for idx, (pal, is_boss) in enumerate([(ION, False), (BLOOD, True)]):
        hot, mid, spark, deep, tail = pal
        dark = RUBY if is_boss else tail
        art = deepcopy(ring_shape)
        art.set('isDrawingObject', 'true')
        grad, = art.findall('.//x:RadialGradient', b.NS)
        mat, = grad.findall('x:matrix', b.NS)
        grad[:] = [mat]
        _set_stops(grad, b, [
            (0.0, dark, 0.0), (0.72, dark, 0.0), (0.83, dark, 0.62),
            (0.88, mid, 0.92), (0.93, hot, 0.96), (0.97, deep, 0.38), (1.0, dark, 0.0),
        ])
        ring_frames.append(b.native.frame(
            idx, elements=[art], script=PHASE5_BODY_SCRIPT if idx == 0 else 'stop();'
        ))
    symbols[ring_key] = b.native.symbol(
        ring_key, [b.native.layer('蓄力环', ring_frames)], symbol_type='movie clip'
    )

    charge_key = _build_charge_fx(b, symbols)

    # Rebuild 分件/可瞄准光束 as a 24-frame fully animated MovieClip:
    #   F1..F12 (idx 0..11)  = β ION rail-beam (F14..F25)
    #   F13..F24 (idx 12..23) = XIII Ophiuchus twin-serpent crimson-gold beam (F14..F25)
    # Every frame stops; bladebotLight & bladebotAimPart sync exact frame in lockstep.
    wrapper_key = b.PREFIX + '分件/可瞄准光束'
    muzzle_frames, front_frames, core_frames = [], [], []
    for p_i, (pal, is_boss) in enumerate([(ION, False), (BLOOD, True)]):
        for s in range(12):
            f_idx = p_i * 12 + s
            core_el, front_el, muzzle_el = _beam_frame_layers(b, pal, is_boss, s)
            scr = PHASE5_BODY13_SCRIPT if f_idx == 0 else 'stop();'
            muzzle_frames.append(b.native.frame(f_idx, elements=muzzle_el, script=scr))
            front_frames.append(b.native.frame(f_idx, elements=front_el))
            core_frames.append(b.native.frame(f_idx, elements=core_el))
    symbols[wrapper_key] = b.native.symbol(
        wrapper_key,
        [
            b.native.layer('枪口爆闪', muzzle_frames),
            b.native.layer('螺旋与激波', front_frames),
            b.native.layer('主光柱', core_frames),
        ],
        symbol_type='movie clip',
    )

    # Wire 903, 元件 6, and mount 光束蓄力 on idx 1..12 (F2..F13) inside 动作/波属性光束
    beam_act = symbols[b.PREFIX + '动作/波属性光束']
    for inst in beam_act.findall('.//x:DOMSymbolInstance', b.NS):
        ref = inst.get('libraryItemName')
        if ref == eye_key:
            inst.set('symbolType', 'movie clip')
            inst.set('name', 'bladeEyeGlow')
            for attr in ('loop', 'firstFrame', 'lastFrame'):
                inst.attrib.pop(attr, None)
        elif ref == ring_key:
            inst.set('symbolType', 'movie clip')
            inst.set('name', 'bladeChargeRing')
            inst.attrib.pop('blendMode', None)
            for attr in ('loop', 'firstFrame', 'lastFrame'):
                inst.attrib.pop(attr, None)

    b_layers = b.art.layers(beam_act, b.NS)
    total = max(
        int(f.get('index', '0')) + int(f.get('duration', '1'))
        for f in b_layers.findall('.//x:DOMFrame', b.NS)
    )
    ch_inst = b.native.instance(
        charge_key, matrix=(1, 0, 0, 1, 7.1, -31.9),
        symbol_type='movie clip', name='bladeChargeFx',
    )
    # Insert right after 真实近战判定 (index 3) so charge FX frames the visor crisply
    b_layers.insert(
        3, b.native.make_sparse_layer('光束蓄力', total, {1: {'duration': 12, 'elements': [ch_inst]}}),
    )


# ---------------------------------------------------------------------------
# 5. Heavy cleave (分件/909: 9-frame 3-palette x 3-step tearing slash + impact)
# ---------------------------------------------------------------------------

def _project_cleave(b, symbols):
    slash_key = b.PREFIX + '分件/909'
    # Original R11 909 quadratic crescent in px (matches sword tip impact at (197, 102.8))
    src_shape, = symbols[slash_key].findall('.//x:DOMShape', b.NS)
    outer_pts = _sample_quad((197.0, 102.8), (213.35, -55.9), (50.95, -83.35), 11)
    inner_pts = _sample_quad((132.55, 75.3), (156.95, -36.65), (50.95, -83.35), 11)

    def _blend_pts(k):
        return [(o[0] * k + i[0] * (1 - k), o[1] * k + i[1] * (1 - k))
                for o, i in zip(outer_pts, inner_pts)]

    # 9 frames: 1..3 STEEL, 4..6 AMBER, 7..9 BLOOD (steps 0..2 = F20..F22)
    frames = []
    for p_i, (pal, powered, is_boss) in enumerate([
        (STEEL, False, False), (AMBER, True, False), (BLOOD, True, True),
    ]):
        hot, mid, spark, deep, tail = pal
        dark = RUBY if is_boss else tail
        for step in range(3):
            elems = []
            if step == 0:
                # F20: fierce full impact slash with dark contrast outer rim + impact sparks
                base_shape = deepcopy(src_shape)
                base_shape.set('isDrawingObject', 'true')
                fill, = base_shape.findall('x:fills/x:FillStyle', b.NS)
                fill[:] = [_linear_fill(b, (104, -69, 166, 93), [
                    (0.0, dark, 0.0),
                    (0.28, dark, 0.34 if powered else 0.16),
                    (0.64, deep, 0.68 if powered else 0.36),
                    (0.86, mid, 0.90 if powered else 0.58),
                    (1.0, hot if powered else mid, 0.98 if powered else 0.74),
                ])]
                # Dark-contrast razor outer border hugging the cutting sweep
                outer_rim = _lin(
                    b, _ribbon(outer_pts[:9], [0.0, 2.2, 3.0, 2.8, 2.4, 1.8, 1.2, 0.6, 0.0],
                               [0.0, 5.4, 6.0, 5.0, 3.8, 2.6, 1.6, 0.8, 0.0]),
                    (197, 102, 82, -72),
                    [(0.0, dark, 0.68 if powered else 0.36), (0.65, deep, 0.52 if powered else 0.22), (1.0, dark, 0.0)],
                )
                lead = _ribbon([(128, 74), (164, 89), (204, 105)], [0.0, 7.6, 0.0], [0.0, 2.6, 0.0])
                rim_w = [0.0, 5.8, 5.6, 4.4, 3.2, 2.2, 1.2, 0.0]
                st1 = _blend_pts(0.70)[:9]
                st1_w = [0.0, 3.4, 3.6, 3.0, 2.2, 1.5, 0.9, 0.4, 0.0]
                st2 = _blend_pts(0.38)[:8]
                st2_w = [0.0, 2.2, 2.4, 1.8, 1.2, 0.7, 0.3, 0.0]
                elems.extend([
                    outer_rim, base_shape,
                    _lin(b, lead, (128, 74, 204, 105),
                         [(0.0, spark, 0.68), (0.42, hot, 1.0), (1.0, hot, 0.96)]),
                    _lin(b, _ribbon(outer_pts[:8], [w * 0.25 for w in rim_w], rim_w),
                         (197, 102, 102, -62),
                         [(0.0, hot, 0.98), (0.32, GOLD if is_boss else spark, 0.82), (0.74, mid, 0.32), (1.0, mid, 0.0)]),
                    _lin(b, _ribbon(st1, st1_w), (178, 92, 95, -56),
                         [(0.0, GOLD if is_boss else spark, 0.78), (0.50, mid, 0.38), (1.0, mid, 0.0)]),
                ])
                if powered:
                    elems.append(_lin(b, _ribbon(st2, st2_w), (158, 84, 108, -44),
                                      [(0.0, mid, 0.56), (0.60, deep, 0.24), (1.0, dark, 0.0)]))
                    # Ground-impact spark flash right at blade tip (197, 102.8)
                    for dx, dy, sw, col in [
                        (38, -22, 3.0, hot), (48, 2, 2.6, GOLD if is_boss else spark),
                        (20, -44, 2.2, mid), (-26, -16, 2.0, spark),
                    ]:
                        elems.append(_solid(b, _needle(196, 102, 196 + dx, 102 + dy, sw, bend=2.0), col, 0.92))
            elif step == 1:
                # F21: hollowed tearing after-slash ribbons + rising sparks (not a dull faded copy!)
                for k, end_i, mw, col in [
                    (0.96, 10, 6.2, hot),
                    (0.76,  9, 4.4, GOLD if is_boss else spark),
                    (0.50,  8, 3.2, mid),
                    (0.24,  7, 2.2, deep),
                ]:
                    pts = _blend_pts(k)[:end_i]
                    ws = [mw * math.sin(i / (end_i - 1) * math.pi) * (1.2 - 0.5 * i / (end_i - 1)) for i in range(end_i)]
                    elems.append(_lin(
                        b, _ribbon(pts, ws), (pts[0][0], pts[0][1], pts[-1][0], pts[-1][1]),
                        [(0.0, dark if not powered else col, 0.78 if powered else 0.44),
                         (0.52, mid if powered else deep, 0.46 if powered else 0.24), (1.0, dark, 0.0)],
                    ))
                if powered:
                    # Crisp tearing bottom impact spark streak
                    elems.append(_lin(
                        b, _needle(142, 82, 218, 108, 4.2, bend=-4.0), (142, 82, 218, 108),
                        [(0.0, mid, 0.0), (0.55, hot, 0.88), (1.0, GOLD if is_boss else spark, 0.0)],
                    ))
                    for sx, sy, dx, dy in [(208, 92, 26, -24), (194, 52, 18, -28), (176, 10, 14, -22)]:
                        elems.append(_solid(b, _needle(sx, sy, sx + dx, sy + dy, 1.8),
                                            GOLD if is_boss else hot, 0.84))
            else:
                # F22: thin shredding residual threads bridging straight into F23 burst
                for k, start_i, end_i, mw in [(0.92, 0, 7, 3.6), (0.68, 2, 8, 2.6), (0.42, 0, 6, 2.0)]:
                    pts = _blend_pts(k)[start_i:end_i]
                    ws = [mw * math.sin(i / (len(pts) - 1) * math.pi) for i in range(len(pts))]
                    elems.append(_lin(
                        b, _ribbon(pts, ws), (pts[0][0], pts[0][1], pts[-1][0], pts[-1][1]),
                        [(0.0, mid, 0.56 if powered else 0.28), (1.0, dark, 0.0)],
                    ))
                if powered:
                    for sx, sy, dx, dy in [(224, 78, 20, -20), (206, 28, 14, -24)]:
                        elems.append(_solid(b, _needle(sx, sy, sx + dx, sy + dy, 1.3),
                                            GOLD if is_boss else spark, 0.68))

            frames.append(b.native.frame(p_i * 3 + step, elements=elems, script='stop();'))

    symbols[slash_key] = b.native.symbol(
        slash_key, [b.native.layer('重劈刀光', frames)], symbol_type='movie clip'
    )

    # Extend 动作/重劈 F20 (idx 19) to F20..F22 with 3 animated keyframes
    cleave = symbols[b.PREFIX + '动作/重劈']
    inst, = [
        n for n in cleave.findall('.//x:DOMSymbolInstance', b.NS)
        if n.get('libraryItemName') == slash_key
    ]
    layer = inst.getparent().getparent().getparent().getparent()
    layers = b.art.layers(cleave, b.NS)
    l_idx = list(layers).index(layer)
    total = max(
        int(f.get('index', '0')) + int(f.get('duration', '1'))
        for f in layers.findall('.//x:DOMFrame', b.NS)
    )
    keys = {}
    for f_idx, mat, alpha in [
        (19, (1.00, 0, 0, 1.00, -5.45, -23.55), 1.00),
        (20, (1.02, 0, 0, 0.99, -2.50, -21.50), 0.92),
        (21, (1.05, 0, 0, 0.96,  1.00, -19.00), 0.72),
    ]:
        el = b.native.instance(slash_key, matrix=mat, symbol_type='movie clip', name='bladeChop')
        _set_instance_alpha(b, el, alpha)
        keys[f_idx] = {'elements': [el]}
    layers[l_idx] = b.native.make_sparse_layer(layer.get('name'), total, keys)


def project(b, symbols):
    _build_inner_blade(b, symbols)
    _build_outer_blade(b, symbols)
    _build_dash_wind(b, symbols)
    _project_spin(b, symbols)
    _project_wind(b, symbols)
    _project_signal(b, symbols)
    _project_beam(b, symbols)
    _project_cleave(b, symbols)
