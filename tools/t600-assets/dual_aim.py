"""Add independent arm steering to a full body's native dual-wield attack timeline."""
from copy import deepcopy
from cmath import rect
from math import cos, sqrt, pi, sin
from pathlib import Path
from lxml import etree as ET

N = "{http://ns.adobe.com/xfl/2008/}"
HERE = Path(__file__).resolve().parent
GUIDE = "T600/共用/双持瞄准基准"
PARTS = (("上臂", "Upper"), ("前臂", "Lower"), ("手", "Palm"), ("枪", "Gun"))


# The donor faces left. Keep the pelvis sockets and both segment lengths.
# Phase zero plants the near foot in front, matching the narrower ready pose.
LEGS = {"近": (69+84j, 65.3+127.4j, 60.3+168j, 0, -1),
        "远": (90.8+85.8j, 100+128.4j, 102.2+170j, 16, 1)}
WAIST = 79.9+84.9j


def stride(layers, height):
    def track(name):
        frames = layers[name].find(N + "frames")
        keys = {int(f.get("index")): f for f in frames}
        if set(keys) != {0, 48} | {49+band*32+k for band in range(3) for k in (*range(0, 32, 4), 31)}:
            raise ValueError("Review the mobile stride keyframes: " + name)
        # Half-speed playback gives each of the 32 poses two ticks. Bake the
        # pivots rather than tween through a straight knee or a planted ankle.
        for at in range(49, 145):
            if at not in keys:
                key = deepcopy(keys[at-1])
                key.set("index", str(at))
                keys[at-1].addnext(key)
                keys[at] = key
            for attr in ("duration", "tweenType", "motionTweenSnap"):
                keys[at].attrib.pop(attr, None)
            keys[at].set("keyMode", "9728")
        return {at: f.find(f"{N}elements/{N}DOMSymbolInstance/{N}matrix/{N}Matrix") for at, f in keys.items()}

    def xy(m, a="tx", b="ty", x=0, y=0):
        return complex(float(m.get(a, x)), float(m.get(b, y)))

    def fit(track, at, origin, target, turn):
        # Process frame 1 last so it stays the original bind until then.
        base, out = track[0].attrib, track[at]
        a = xy(base, "a", "b", 1, 0) * turn
        b = xy(base, "c", "d", 0, 1) * turn
        t = target + (xy(base) - origin) * turn
        for key, val in zip(("a", "b", "c", "d", "tx", "ty"),
                            (a.real, a.imag, b.real, b.imag, t.real, t.imag)):
            out.set(key, f"{val:.7f}")

    body = track("躯干")
    legs = {side: [track(side + name) for name in ("大腿", "腿连杆", "小腿", "脚")] for side in LEGS}
    # At 0.6 world px/tick, plant for 16 poses. Transition banks interpolate
    # targets, not joint rotations, so the feet remain on the floor at rest.
    step = 2 * 0.6 / (0.9702 * height / 175)
    for at in sorted(body, reverse=True):
        band, p = divmod(at - 49, 32) if at >= 49 else (3, 0)
        weight = (1, 0.36, 0.69, 0)[band]
        beat = pi*p/16
        # Sink just after contact, rise on one leg, roll the torso over the
        # support side. Shoulder and pelvis sockets follow this same matrix.
        load = (1 + cos(2*beat - 0.18)) * 0.5
        shift = complex((2.4*cos(beat)-2.25*sin(beat))*weight, 1.15 + weight*(2.53*load - 0.02))
        lean = rect(1, -pi/180 * (3.9 + weight*(1.05*load + 0.48*sin(beat) + 0.7*(cos(beat)-1))))
        fit(body, at, WAIST, WAIST+shift, lean)
        for side, (hip, knee, foot, offset, sign) in LEGS.items():
            upper, rod, lower, shoe = legs[side]
            q = (p + offset) % 32
            t = max(0, (q-16) / 16)
            lift = sin(pi*t)**2 if t else 0
            travel = q-8 if q <= 16 else 8-16*t*t*(3-2*t)
            # Offset the projected tracks slightly against the 22 px hip
            # spacing. This keeps the rear shin visible through the pass.
            center = 80.45 - sign*1.7
            ready = center + sign*8*step
            x = center + travel*step + 0.3*sin(2*pi*t)*lift
            ankle = complex(ready + (x-ready)*weight, foot.imag - weight*11.5*lift)
            pivot = WAIST + shift + (hip-WAIST)*lean
            thigh, shin = abs(knee-hip), abs(foot-knee)
            length = abs(ankle-pivot)
            if not abs(thigh-shin) < length < thigh+shin:
                raise ValueError(f"Unreachable ankle: {height}, {side}, {at}, {length}")
            direction = (ankle-pivot)/length
            along = (thigh**2 - shin**2 + length**2)/(2*length)
            hinge = pivot + direction*complex(along, sqrt(thigh**2-along**2))
            turn = (hinge-pivot)/(knee-hip)
            fit(upper, at, hip, pivot, turn)
            fit(rod, at, hip, pivot, turn)
            fit(lower, at, knee, hinge, (ankle-hinge)/(foot-knee))
            fit(shoe, at, foot, ankle, rect(1, weight*lift*(0.58*t - 0.38)))


def install(symbols, actor, native, item_id, guide_name=GUIDE, wrapper_prefix=None, torso_source=None):
    mount, = actor.xpath('.//*[local-name()="DOMFrame" and @index="141"]/*[local-name()="elements"]'
                         '/*[local-name()="DOMSymbolInstance" and @name="man"]')
    attack = symbols[mount.get("libraryItemName")]
    layers = attack.find(f"{N}timeline/{N}DOMTimeline/{N}layers")
    by_name = {layer.get("name"): layer for layer in layers}

    def register(name, content):
        symbol = native.symbol(name, [native.layer("原画", [content])], symbol_type="movie clip")
        symbol.set("itemID", item_id(name))
        symbols[name] = symbol

    stride(by_name, 180 if torso_source is not None else 224)
    # A private torso keeps the standing/walk/run donor free of scripted poses.
    body = by_name["躯干"]
    source = body.find(".//" + N + "DOMSymbolInstance").get("libraryItemName")
    torso = deepcopy(torso_source if torso_source is not None else symbols[source])
    target = (wrapper_prefix + "躯干" if wrapper_prefix else source + "-瞄准")
    torso.set("name", target)
    torso.set("itemID", item_id(target))
    torso.find(f"{N}timeline/{N}DOMTimeline").set("name", target.rsplit("/", 1)[-1])
    symbols[target] = torso
    for ref in body.iter(N + "DOMSymbolInstance"):
        ref.set("libraryItemName", target)
        ref.set("name", "lookBody")
    for key, short in (("Layer 19", "lookHead"), ("Layer 20", "lookChest")):
        elements, = torso.find(f'.//{N}DOMLayer[@name="{key}"]/{N}frames')
        art, = elements.find(N + "elements")
        wrapper = target + "-" + short
        register(wrapper, native.frame(elements=[deepcopy(art)]))
        art.getparent().replace(art, native.instance(wrapper, symbol_type="movie clip", name=short))
    if guide_name not in symbols:
        register(guide_name, native.frame(script="stop();"))
    for side, lane in (("主", "A"), ("副", "B")):
        for part, code in PARTS:
            layer = by_name[side + part]
            guide = deepcopy(layer)
            guide.set("name", side + part + "基准")
            for ref in guide.iter(N + "DOMSymbolInstance"):
                ref.set("libraryItemName", guide_name)
                ref.set("name", "bind" + lane + code)
            layers.append(guide)
            if part == "枪":
                continue  # The two public mount paths are also the equipment lifecycle owners.
            for part_clip in layer.iter(N + "DOMSymbolInstance"):
                original = part_clip.get("libraryItemName")
                wrapper = (wrapper_prefix + original.rsplit("/", 1)[-1]
                           if wrapper_prefix else original + "-双持瞄准")
                if wrapper not in symbols:
                    register(wrapper, native.frame(elements=[native.instance(original)]))
                part_clip.set("libraryItemName", wrapper)
                part_clip.set("name", "art" + lane + code)

    first = by_name["as"].find(f"{N}frames/{N}DOMFrame[@index='0']")
    if first.find(N + "Actionscript") is not None:
        raise ValueError("Review the dual attack's entry script")
    source = "\n".join((HERE / filename).read_text("utf-8-sig") for filename in ("T600Aim.as", "DualAim.as"))
    first.insert(0, native.frame(script=source + "\n").find(N + "Actionscript"))
