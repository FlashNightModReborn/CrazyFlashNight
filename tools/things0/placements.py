"""Compare native timelines when CS6 chose an alternate origin for a shared shape.

Use only for the move out of things0. Raw behaviorHash differences stay in the
report. This verifies placement, labels and action bytes; artwork still requires
the source comparison and the independent player draw tests.
"""
from pathlib import Path
import sys
from tools.skill_catalog.swf import _movie, _Sprite
from .layout import ROOT

sys.path.insert(0, str(ROOT/'tools/swf-audit'))
try:
    from swfscan import Bits
    from hurtbox_swf import _matrix
finally:
    sys.path.pop(0)

IDENTITY = (1.,0.,0.,1.,0.,0.)
SHAPES = (2,22,32,83)


def bounds(data):
    reader = Bits(data)
    bits = reader.u(5)
    return tuple(reader.s(bits) for _ in range(4))


def rectangle(tag, data, rect):
    """Return the solid color only for a single closed, axis-aligned rectangle."""
    if tag not in (2,22,32):
        return None
    r = Bits(data)
    r.u(4*r.u(5))
    r.align()
    if r.u(8)!=1 or r.u(8)!=0:
        return None
    color = r.u(32 if tag==32 else 24)
    if r.u(8) or r.u(8)!=0x10:
        return None
    flags = r.u(6)
    if flags not in (3,5):
        return None
    n = r.u(5)
    x,y = r.s(n),r.s(n)
    if r.u(1)!=1:
        return None
    origin = (x,y)
    corners = {origin}
    for _ in range(4):
        if r.u(2)!=3:
            return None
        n = r.u(4)+2
        if r.u(1):
            return None
        if r.u(1):
            y += r.s(n)
        else:
            x += r.s(n)
        corners.add((x,y))
    if (x,y)==origin and r.u(6)==0 and corners=={(x,y) for x in rect[:2] for y in rect[2:]}:
        return color
    return None


def points(rect, matrix):
    a,b,c,d,x,y = matrix
    left,right,top,bottom = rect
    return tuple(v for u in (left,right) for w in (top,bottom)
                 for v in (a*u+c*w+20*x, b*u+d*w+20*y))


def placement(payload, active):
    # _Sprite.place already removed the numerical CharacterID.
    flags = payload[0]
    depth = int.from_bytes(payload[1:3],'little')
    matrix = active.get(depth,IDENTITY) if flags & 1 else IDENTITY
    pos = 3
    if flags & 4:
        decoded,pos = _matrix(payload,3,len(payload))
        matrix = tuple(decoded[n] for n in ('a','b','c','d','tx','ty'))
    active[depth] = matrix
    return matrix,bytes((flags & ~4,))+payload[1:3]+payload[pos:]


def inventory(path):
    version, stream = _movie(path.read_bytes())
    stream.number()
    exports, sprites, shapes = {},{},{}
    for tag,rec in stream.tags():
        if tag == 56:
            for _ in range(rec.number()):
                sid = rec.number()
                exports[rec.string()] = sid
        elif tag in SHAPES:
            sid = rec.number()
            shapes[sid] = (tag,bounds(rec.data[2:]),rec.data[2:])
        elif tag == 39:
            sid = rec.number()
            sp = _Sprite(rec.number())
            rows = []
            active = {}
            frame = 1
            for kind,row in rec.tags():
                if kind in (4,5,26,28,70):
                    size = len(sp.refs)
                    data = sp.place(kind,row,version,frame)
                    child = sp.refs[-1] if len(sp.refs)>size else None
                    if kind == 28:
                        active.pop(int.from_bytes(data,'little'),None)
                    elif kind == 5:
                        active.pop(int.from_bytes(data,'little'),None)
                    matrix = None
                    if kind == 26:
                        matrix,data = placement(data,active)
                    rows.append((frame,kind,data,child,matrix))
                elif kind in (1,12,43):
                    rows.append((frame,kind,row.data,None,None))
                    if kind == 1:
                        frame += 1
            sprites[sid] = rows
    return exports,sprites,shapes


def verify(original: Path, current: Path, names):
    old, a, shapes = inventory(original)
    new, b, leaves = inventory(current)
    checked, deltas, cache = {},[],set()

    def walk(x,y):
        if (x,y) in cache:
            return
        cache.add((x,y))
        if (x in a) != (y in b):
            raise ValueError(f'Changed child type {x}/{y}')
        if x not in a:
            return
        if len(a[x]) != len(b[y]):
            raise ValueError(f'Changed sprite record count {x}/{y}')
        for left,right in zip(a[x],b[y]):
            frame,kind,data,i,m = left
            f2,t2,d2,j,n = right
            if (frame,kind,data) != (f2,t2,d2) or (i is None) != (j is None):
                raise ValueError(f'Non-matrix timeline change {x}/{y} F{frame} tag {kind}/{t2}')
            if m != n:
                if kind != 26 or i not in shapes or j not in leaves or shapes[i][0] != leaves[j][0]:
                    raise ValueError(f'Unexpected transform {x}/{y} F{frame} {i}/{j}')
                r,s = shapes[i][1],leaves[j][1]
                resized = (r[1]-r[0],r[3]-r[2]) != (s[1]-s[0],s[3]-s[2]) or m[:4]!=n[:4]
                if resized:
                    fill = rectangle(shapes[i][0],shapes[i][2],r)
                    if fill is None or fill != rectangle(leaves[j][0],leaves[j][2],s):
                        raise ValueError(f'Changed scale or shape dimensions {i}/{j}')
                err = max(abs(u-v) for u,v in zip(points(r,m),points(s,n)))
                if err > 1.0000001:
                    raise ValueError(f'Placement error {err} twips at {x}/{y} F{frame}')
                deltas.append(dict(parent=[x,y],frame=frame,shape=[i,j],before=m,after=n,
                                   oldBounds=r,newBounds=s,solidRectangleResized=resized,errorTwips=err))
            if i is not None:
                walk(i,j)

    for name in sorted(names):
        walk(old[name],new[name])
        checked[name] = [old[name],new[name]]
    return dict(sprites=checked,changedPlacements=len(deltas),
                maxErrorTwips=max((i['errorTwips'] for i in deltas),default=0),details=deltas)
