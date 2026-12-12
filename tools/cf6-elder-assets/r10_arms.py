"""Roll Phantom's auxiliary arm pose pass, authored in shoulder-local screen angles.

Rows are one-based presentation keys. Each holds the upper arm and forearm
directions in the back of the hand's x-axis angle and the free-hand
blend. Rotations keep the original sleeve orientation relative to its joint,
including the artist's mirrored drawings and small affine skew.
"""
from math import atan2, cos, degrees, hypot, radians, sin


# Ease out of support and let the hand swing down in front of the hip.
_SIDE = (
    (8, -68, -78, .04),       # 119
    (21, -58, -69, .26),
    (44, -31, -45, .60),
    (67, 6, -9, .85),
    (85, 43, 29, .97),
    (93, 68, 56, 1),
)

# At the first mirror change, use the other elbow branch for one key.
# The palm and shoulder remain at their authored positions.
_CROSS = ((184.11869, 146.23470, 148, 0),)

# Maintain the palm's contact while flexing the elbow a little earlier.
_FRONT = (
    (-174, -168, -159, 0),    # 139
    (-176, -165, -157, 0),
    (-179, -161, -154, 0),
    (174, -156, -149, 0),
    (160, -147, -140, 0),
    (141, -138, -130, 0),
    (121, -133, -124, 0),
)

# Turn the arm past the shoulder over a continuous arc. The wrist is free
# during the folded poses so the existing support solver keeps that arc
# instead of choosing the opposite bend when the hand crosses the body.
_BACK = (
    (-116, 100, 90, .12),     # 184
    (-120, 91, 81, .38),
    (-128, 72, 68, .75),
    (-137, 51, 48, 1),
    (-144, 29, 31, 1),
    (-153, 11, 22, 1),
    (-163, 0, 13, 1),
    (-173, -12, 4, 1),
    (-181, -21, -4, 1),
    (-189, -29, -11, 1),
    (-196, -36, -18, 1),
    (-204, -43, -24, 1),
    (-212, -50, -31, 1),
    (-220, -56, -39, 1),
    (-226, -63, -49, 1),
    (-230, -71, -60, 1),
    (-232, -79, -69, .96),
    (-234, -85, -75, .76),
    (-236, -91, -81, .48),
    (-239, -99, -89, .20),
    (-240, -107, -97, .05),
)


def _rotate(row, delta, pivot):
    a, b, c, d = row[2:6]
    x, y = cos(delta), sin(delta)
    row[2:6] = [round(n, 5) for n in (x*a-y*b, y*a+x*b, x*c-y*d, y*c+x*d)]
    row[6:8] = pivot


def _chain(row, old_end, pivot, angle):
    dx, dy = old_end[0]-row[6], old_end[1]-row[7]
    span = hypot(dx, dy)
    direction = radians(angle)
    _rotate(row, direction-atan2(dy, dx), pivot)
    return [round(pivot[0]+span*cos(direction), 5),
            round(pivot[1]+span*sin(direction), 5)]


def apply(frames):
    """Adjust only the auxiliary arm and its guides on a copied pose list."""
    if len(frames) != 205:
        raise ValueError('Expected the 205 authored poses')
    for first, curves in ((119, _SIDE), (134, _CROSS), (139, _FRONT), (184, _BACK)):
        for key, (upper, lower, wrist, loose) in enumerate(curves, first):
            pose = frames[key-1]
            parts = [part for part in pose['parts'] if part[0] in (977, 984, 985)]
            if (sorted((part[0], part[1]) for part in parts)
                    != [(977, 977), (984, 984), (985, 985)]):
                raise ValueError('Unexpected auxiliary arm drawings at key '+str(key))
            arm, palm, cuff = sorted(parts, key=lambda part: part[0])
            elbow = _chain(arm, cuff[6:8], arm[6:8], upper)
            hand = _chain(cuff, palm[6:8], elbow, lower)
            _rotate(palm, radians(wrist)-atan2(palm[3], palm[2]), hand)
            pose['guide'][6:9] = [loose, *hand]
