"""Bounded simplification of already clipped, closed twip contours.

Only straight native fill contours are eligible. Retain extrema, the first
point, winding and tiny details. Reject crossing rings and changed nesting
of holes. A rejected paint uses its original geometry in full.
"""
import re


def _area2(points):
    return sum(a[0] * b[1] - a[1] * b[0] for a, b in zip(points, points[1:]))


def _orient(a, b, c):
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])


def _reduce(ring):
    # Integer RDP: require distance to the bounded segment <= 1 twip,
    # including the endpoint case. Split first at every axis extremum.
    if len(ring) < 9 or ring[0] != ring[-1]:
        return ring
    fixed = {0, len(ring) - 1}
    for axis in (0, 1):
        values = [p[axis] for p in ring]
        fixed.update((values.index(min(values)), values.index(max(values))))
    ordered = sorted(fixed)
    stack = list(zip(ordered, ordered[1:]))
    while stack:
        lo, hi = stack.pop()
        x, y = ring[lo]
        dx, dy = ring[hi][0] - x, ring[hi][1] - y
        length2 = dx*dx + dy*dy
        if not length2:
            return ring
        largest = length2
        split = None
        for i in range(lo + 1, hi):
            u, v = ring[i][0] - x, ring[i][1] - y
            dot = u*dx + v*dy
            if dot < 0:
                d = length2 * (u*u + v*v)
            elif dot > length2:
                d = length2 * ((u-dx)**2 + (v-dy)**2)
            else:
                d = (u*dy - v*dx)**2
            if d > largest:
                largest, split = d, i
        if split is not None:
            fixed.add(split)
            stack.extend(((lo, split), (split, hi)))
    out = [ring[i] for i in sorted(fixed)]
    before, after = _area2(ring), _area2(out)
    if len(out) < 4 or before * after <= 0 or abs(after - before)*20 > abs(before):
        return ring
    return out


def _intersections(rings):
    # Sweep bounding boxes by x. The neighbouring edges of each contour
    # share a vertex by definition but must never double back on each other.
    edges = []
    for k, ring in enumerate(rings):
        for i, (a, b) in enumerate(zip(ring, ring[1:])):
            c = ring[i-1] if i else ring[-2]
            if a == b or (_orient(c, a, b) == 0 and
                          (c[0]-a[0])*(b[0]-a[0]) + (c[1]-a[1])*(b[1]-a[1]) > 0):
                return True
            edges.append((min(a[0], b[0]), max(a[0], b[0]), min(a[1], b[1]),
                          max(a[1], b[1]), k, i, a, b))
    active = []
    for edge in sorted(edges):
        left, _, low, high, k, i, a, b = edge
        active = [row for row in active if row[1] >= left]
        for _, _, bottom, top, l, j, c, d in active:
            if top < low or bottom > high or (k == l and abs(i - j) in (1, len(rings[k])-2)):
                continue
            if _orient(a, b, c) * _orient(a, b, d) <= 0 and _orient(c, d, a) * _orient(c, d, b) <= 0:
                return True
        active.append(edge)
    return False


def _inside(p, ring):
    return sum((a[1] > p[1]) != (b[1] > p[1]) and
               ((_orient(a, b, p) > 0) == (b[1] > a[1]))
               for a, b in zip(ring, ring[1:])) % 2


def simplify(rings):
    if not rings or any(len(r) < 4 or r[0] != r[-1] for r in rings):
        return rings
    reduced = [_reduce(r) for r in rings]
    if reduced == rings or _intersections(reduced) or _intersections(rings):
        return rings
    for i, r in enumerate(rings):
        for j, other in enumerate(rings):
            if i != j and _inside(r[0], other) != _inside(r[0], reduced[j]):
                return rings
    return reduced


def reduce_symbol(symbol):
    """Each input DOMShape is an independent paint from ClippedPart."""
    before = after = reduced_paints = 0
    for shape in symbol.findall('.//{*}DOMShape'):
        edges = shape.findall('{*}edges/{*}Edge')
        if not edges or any(e.get('fillStyle0') != '1' or e.get('strokeStyle') or
                            not re.fullmatch(r'!-?\d+ -?\d+(?: \|-?\d+ -?\d+)*', e.get('edges', ''))
                            for e in edges):
            raise ValueError('Expected preclipped twip fill contours')
        rings = [[tuple(map(int, p.split())) for p in e.get('edges')[1:].split('|')] for e in edges]
        reduced = simplify(rings)
        before += sum(len(p)-1 for p in rings)
        after += sum(len(p)-1 for p in reduced)
        if reduced is not rings:
            reduced_paints += 1
            for edge, ring in zip(edges, reduced):
                edge.set('edges', '!' + ' |'.join(f'{x} {y}' for x, y in ring))
    return {'before': before, 'after': after, 'reducedPaints': reduced_paints, 'toleranceTwips': 1}
