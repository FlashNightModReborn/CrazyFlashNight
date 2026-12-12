"""Roll Phantom sweep weight transfer. Frame numbers in comments are one-based.

Apply exactly once to a fresh copy of the 205 pose records. The archive, turn
selectors, drawing order, upper-body controls and all other channels stay intact.
"""
from math import cos, sin, hypot, sqrt


def _point(row, p):
    a, b, c, d, tx, ty = row[2:]
    x, y = p
    return a*x + c*y + tx, b*x + d*y + ty


def _add(a, b):
    return a[0]+b[0], a[1]+b[1]


def _sub(a, b):
    return a[0]-b[0], a[1]-b[1]


def _rotate(row, pivot, shift, angle):
    if angle == 0 and shift == (0., 0.):
        return
    a, b, c, d, tx, ty = row[2:]
    s, q = sin(angle), cos(angle)
    x, y = tx-pivot[0], ty-pivot[1]
    row[2:] = [round(v, 7) for v in (
        q*a-s*b, s*a+q*b, q*c-s*d, s*c+q*d,
        pivot[0]+shift[0]+q*x-s*y, pivot[1]+shift[1]+s*x+q*y)]


def _fit(row, local_a, local_b, delta_a, delta_b):
    """Move both joint centres, preserving the painted transverse thickness."""
    p, q = _point(row, local_a), _point(row, local_b)
    u, v = _sub(q, p)
    x, y = _add((u,v), _sub(delta_b, delta_a))
    size, new_size = hypot(u,v), hypot(x,y)
    if min(size, new_size) < 1:
        raise ValueError('Degenerate sweep limb')
    rot_cos = (u*x + v*y)/(size*new_size)
    rot_sin = (u*y - v*x)/(size*new_size)
    a, b = row[2:4]
    a, b = rot_cos*a-rot_sin*b, rot_sin*a+rot_cos*b
    c, d = x/(local_b[1]-local_a[1]), y/(local_b[1]-local_a[1])
    ax, ay = local_a
    tx, ty = p[0]+delta_a[0]-a*ax-c*ay, p[1]+delta_a[1]-b*ax-d*ay
    row[2:] = [round(v,7) for v in (a,b,c,d,tx,ty)]


def _side_knee(hip, knee, ankle, delta):
    """Stay on the original bend of the two-link triangle, with a fixed ankle."""
    a, b = hypot(*_sub(hip,knee)), hypot(*_sub(knee,ankle))
    h = _add(hip, delta)
    dx, dy = _sub(ankle,h)
    span = hypot(dx,dy)
    if not abs(a-b) < span < a+b:
        raise ValueError('Sweep stance extended beyond its authored reach')
    along = (a*a-b*b+span*span)/(2*span)
    rise = sqrt(max(0., a*a-along*along))
    if dx*(knee[1]-hip[1]) - dy*(knee[0]-hip[0]) < 0:
        rise = -rise
    new = (h[0]+(along*dx-rise*dy)/span, h[1]+(along*dy+rise*dx)/span)
    return _sub(new,knee)


def _curve(index, marks):
    """Cubic interpolation of display-pose offsets, in local design pixels."""
    if index <= marks[0][0]:
        return marks[0][1:]
    for a,b in zip(marks,marks[1:]):
        if index<=b[0]:
            t=(index-a[0])/(b[0]-a[0])
            w=t*t*(3-2*t)
            return tuple(p+(q-p)*w for p,q in zip(a[1:],b[1:]))
    return marks[-1][1:]


# Forward and reverse use the same stride and different depth order. The
# leading heel plants at 136 / 189, the trailing heel at 145 / 198. The pelvis
# briefly loads the new support leg instead of freezing when the shoe stops.
_TURN = (
    (127,-2.8,-1.55,-.013), (129,-1.5,-.65,-.009), (131,.55,1.35,.013),
    (133,1.15,-.60,.022), (135,1.12,.38,.019), (137,1.7,2.93,-.022),
    (139,.87,-.36,-.013), (141,-.1,-1.03,.003), (143,-.92,.11,.018),
    (145,-1.66,2.91,.027), (147,-1.25,.88,.014), (149,-.64,-.55,0.),
    (152,-1.,-.55,0.),
)
_SKY = (
    (153,0.,0.,0.), (156,-.34,.8,.003), (159,.5,1.65,.014),
    (163,1.4,-.71,.019), (166,.95,.04,-.002), (168,1.63,2.85,-.021),
    (170,.52,-.12,-.008), (173,-.47,-.76,.004), (175,-.88,.18,.01),
    (177,-1.64,2.54,.019), (179,-1.39,-.78,0.),
)


def _lift(key, rear):
    # The two foot registrations change on the frontal toe drawings. Keep
    # their authored transverse centres, lifting only the swinging foot.
    if key<153:
        start,end=(129,136) if rear else (138,145)
        height=1.1 if rear else 1.55
    else:
        start,end=(159,167) if rear else (169,178)
        height=1.35 if rear else 1.65
    if not start<key<end:
        return (0.,0.)
    w=sin((key-start)*3.141592653589793/(end-start))
    return (0.,-height*w*w)


# As the second toe leaves the floor, the cropped frontal plate gives way
# to a reflected native boot with a different origin. Interpolate the pivot
# explicitly across this seam. Roll the toe around the projected ankle.
# Each row is registration x, vertical ankle lift, rotation in radians.
_TOE = {
    139:(3.7, -.90, .135),
    140:(2.95, -2.62, -.355),
    141:(-3.20, -2.65, -.194),
    142:(-9.79, -1.64, -.093),
    143:(-15.13, -.92, -.032),
}


def _swing(foot, ankle, key, rear):
    if not rear and key in _TOE:
        target, dy, angle = _TOE[key]
        x,y = _sub(foot[6:8],ankle)
        dx = target - (ankle[0]+cos(angle)*x-sin(angle)*y)
        delta = dx,dy
        _rotate(foot,ankle,delta,angle)
        return delta
    delta = _lift(key,rear)
    if delta[1]:
        foot[7]=round(foot[7]+delta[1],7)
    return delta


def _pose(parts, pose, neutral):
    legs=[r for r in parts if 979<=r[0]<=983]
    if [r[0] for r in legs] not in ([979,980,981,982,982,983,983],[981,983,982,979,983,982,980]):
        raise ValueError('Unexpected lower-body draw order at pose '+str(pose))
    belt=next(r for r in legs if r[0]==980)
    shins=[r for r in legs if r[0]==983]
    feet=[r for r in legs if r[0]==982]
    if legs[0][0]==979:
        feet.reverse()
    # A shared reference for both legs. The R9 waist plate is an atlas crop,
    # so its equivalent pivot is at (67, 66), not at the local origin.
    seat=_point(belt, (67.,66.) if isinstance(belt[1],str) else (0.,0.))
    key=pose-53 if pose>=180 else pose
    if key<=126:
        t=(key-114)/(7 if key<=114 else 12)
        shift=(2.1*t if t<0 else 2.3*t, (2.5 if t<0 else 1.95)*t*t)
        tilt=-.042*t
    else:
        x,y,tilt=_curve(key,_TURN if key<153 else _SKY)
        shift=(x,y)
    _rotate(belt,seat,shift,tilt)
    for index,part in enumerate((981,979)):
        thigh=next(r for r in legs if r[0]==part)
        shin,foot=shins[index],feet[index]
        # Native parts register at the joint. Turn plates use crop-local
        # coordinates with a fixed anchor at each end of the centre strip.
        if isinstance(thigh[1],str):
            x=40. if part==979 else 30.
            ta,tb=(x,11.),(x,113.)
        else:
            ta,tb=(0.,0.),(0.,136.)
        if isinstance(shin[1],str):
            sa,sb=(30.,20.),(30.,114.)
        else:
            sa,sb=(0.,0.),(0.,158.)
        hip=_point(thigh,ta)
        knee,ankle=_point(shin,sa),_point(shin,sb)
        u,v=_sub(hip,seat)
        dh=(shift[0]+u*(cos(tilt)-1)-v*sin(tilt), shift[1]+v*(cos(tilt)-1)+u*sin(tilt))
        if key<=126:
            da=(0.,0.)
            dk=_side_knee(hip,knee,ankle,dh)
        else:
            da=_swing(foot,ankle,key,index==0)
            # During the crossing the foreshortened shin is as short as
            # seven pixels. Preserve its knee direction and limit strain.
            facing=max(-1.,min(1.,((135.5 if key<153 else 165.)-key)/4))
            dx=.62*dh[0]+.53*dh[1]*facing+.29*da[0]
            dy=.61*dh[1]+.39*da[1]
            delta=_sub((dx,dy),da)
            factor=min(1.,.074*hypot(*_sub(ankle,knee))/max(.001,hypot(*delta)))
            dk=_add(da,(delta[0]*factor,delta[1]*factor))
            # A thigh seen edge-on in the rear crossover is foreshortened
            # to about 13 px. Carry some of the load through the longer shin.
            leg=_sub(_point(thigh,tb),hip)
            turn=_add(leg,_sub(dk,dh))
            ratio=hypot(*turn)/hypot(*leg)
            if ratio<.933:
                dk=_add(dk,((.933/ratio-1)*turn[0],(.933/ratio-1)*turn[1]))
            # Blend the end of each bank into the reflected neutral knees.
            if key in (150,151,152,178,179):
                blend={150:.16,151:.55,152:1.,178:.42,179:1.}[key]
                tx,ty=neutral[index]
                dk=((1-blend)*dk[0]+blend*(-tx-knee[0]),
                    (1-blend)*dk[1]+blend*(ty-knee[1]))
        _fit(thigh,ta,tb,dh,dk)
        _fit(shin,sa,sb,dk,da)


def apply(frames):
    """Apply to the lower body in the four sweep banks only, in place."""
    if len(frames)!=205:
        raise ValueError('Expected 205 authored Roll Phantom poses')
    neutral=[tuple(row[6:8]) for row in frames[113]['parts'] if row[0]==983]
    for i in range(106,205):
        _pose(frames[i]['parts'],i+1,neutral)
