"""Roll Phantom turn continuity, local head channel only. Keys are one-based."""
import math
from xml.etree import ElementTree as ET

# Head centre offset in body pixels and change in roll in screen-space degrees.
# Each turn is an independent action bank. Full-strength occlusion is retained
# where the arm or shoulder naturally passes in front of the face.
TRACKS = (
    ((131, 0, 0, 0), (135, -0.6, -1.4, -1.5), (139, -1.9, -4.9, -2.0),
     (141, -0.9, -6.0, -1.5), (143, -0.3, -6.2, 0.5),
     (145, -1.0, -4.3, 1.0), (148, 0, 0, 0)),
    ((153, 0, 0, 0), (154, -0.4, -0.7, -1.7), (155, -0.8, -1.7, -7.8),
     (156, -0.7, -1.9, -5.4), (158, 0, -1.5, -1.7),
     (162, 0, -1.0, -1.0), (166, 0.5, -0.7, 0.5), (169, 0, 0, 0)),
    ((180, 0, 0, 0), (184, 1.8, -1.7, -1.0), (187, 1.3, -1.9, -2.4),
     (189, 0.4, -1.8, -1.6), (191, -1.1, -1.1, 0),
     (193, -2.45, -1.75, 1.1), (194, -2.55, -2.15, 1.4),
     (195, -2.15, -1.95, 1.5), (197, -0.55, -0.8, 0.5), (200, 0, 0, 0)),
)

# Exact local centres of the 989 silhouettes. The datum is unchanged even on
# mirrored exposures. The caller supplies the same pre-existing plate indices.
CENTRES = {
    989: (12.1, -26.75),
    'p989_13': (61.5, 64.5), 'p989_18': (61, 64.5),
    'p989_24': (61, 64.5), 'p989_28': (60.5, 64.5),
    'p989_30': (61, 64.5), 'p989_33': (61.5, 64.5),
    'p989_37': (62, 64.5), 'p989_43': (62, 64.5),
    'p989_48': (62, 64.5), 'p989_51': (62, 64.5),
    'p989_55': (62, 64.5), 'p989_58': (62.5, 64.5),
    'p989_64': (62.5, 64.5), 'p989_68': (62, 64.5),
    'p989_89': (62, 64.5), 'p989_91': (62, 64.5),
    'p989_93': (62, 64.5), 'p989_98': (62, 64.5),
    'p989_100': (63, 64.5), 'p989_107': (62.5, 64.5),
    'p989_132': (61.5, 64.5), 'p989_135': (61.5, 64.5),
    'p989_138': (60.5, 64.5), 'p989_141': (61, 64.5),
    'p989_144': (61.5, 64.5), 'p989_147': (62, 64.5),
    'p989_150': (62, 64.5), 'p989_152': (62, 64.5),
    'p989_155': (63, 64.5), 'p989_160': (63, 64.5),
    'p989_163': (63, 64.5), 'p989_166': (62, 64.5),
}
REDRAW = {
    'p989_58': 143, 'p989_141': 189, 'p989_144': 190,
    'p989_152': 193, 'p989_155': 194, 'p989_160': 196,
}


def ease(track, key):
    """Cubic interpolation with flat ends at the endpoints of each local motion."""
    for i, (lo, hi) in enumerate(zip(track, track[1:])):
        if lo[0] <= key <= hi[0]:
            before, after = track[max(0, i-1)], track[min(i+2, len(track)-1)]
            width = hi[0] - lo[0]
            t = (key-lo[0])/width
            for j in (1, 2, 3):
                u = (hi[j]-before[j])/(hi[0]-before[0]) if before != lo else 0
                v = (after[j]-lo[j])/(after[0]-lo[0]) if after != hi else 0
                yield ((1-t*t*(3-2*t))*lo[j] + t*t*(3-2*t)*hi[j] +
                       width*t*(1-t)*((1-t)*u-t*v))
            return
    raise ValueError('Pose outside local track')


def apply(frames):
    if len(frames) != 205:
        raise ValueError('Expected the 205-key pose library')
    selected = [next((p for p in pose['parts'] if p[0] == 989), None) for pose in frames]
    for skin, key in REDRAW.items():
        if [j for j, p in enumerate(selected, 1) if p and p[1] == skin] != [key]:
            raise ValueError('Unexpected exposure for '+skin)
    for track in TRACKS:
        for key in range(track[0][0]+1, track[-1][0]):
            row = selected[key-1]
            x, y = CENTRES[row[1]]
            a, b, c, d, tx, ty = row[2:]
            dx, dy, angle = ease(track, key)
            co, si = math.cos(math.radians(angle)), math.sin(math.radians(angle))
            aa, bb, cc, dd = a*co-b*si, b*co+a*si, c*co-d*si, d*co+c*si
            row[2:] = [round(v, 7) for v in (
                aa, bb, cc, dd, tx+dx+(a-aa)*x+(c-cc)*y, ty+dy+(b-bb)*x+(d-dd)*y)]


def apply_art(symbol, keys, source, turn_r9):
    """After the R9 guard, replace six exclusive head poses only."""
    root = ET.parse(source).getroot()
    poses = symbol.findall('.//{*}DOMFrame')
    if (len(poses) != 174 or len(keys) != 174 or root.tag != turn_r9.S+'svg' or root.attrib or
            len(root) != len(REDRAW) or {g.get('id') for g in root} != set(REDRAW)):
        raise ValueError('Review the original head plate index')
    for group in root:
        key = group.get('id')
        index = keys[key]
        frame = poses[index]
        if (group.tag != turn_r9.S+'g' or set(group.attrib) != {'id'} or
                index != int(key.split('_')[1]) or int(frame.get('index')) != index):
            raise ValueError('Head key moved: '+key)
        before = turn_r9.bounds(frame)
        paints = [turn_r9.native_paint(path) for path in group]
        frame.find('{*}elements')[:] = paints
        if len(paints) < 2 or turn_r9.bounds(frame) != before:
            raise ValueError('Changed head bounds: '+key)
