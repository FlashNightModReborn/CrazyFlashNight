"""Add the shared single-rifle hold to a full body's own firing and reload timeline."""
from copy import deepcopy
from math import hypot
from pathlib import Path
from lxml import etree as ET

NS = "{http://ns.adobe.com/xfl/2008/}"
ASSETS = Path(__file__).resolve().parent
STEEL_G36_POSE = "T600/纯钢骨/纯钢骨-G36瞄准"
# Names are in the original single-rifle timeline. Both hands stay in its draw order.
LIMBS = {
    "Layer 19": "lookHead", "Layer 20": "lookChest",
    "Layer 5": "triggerPalm", "Layer 6": "triggerLower", "Layer 7": "triggerUpper",
    "Layer 22": "supportLower", "Layer 23": "supportPalm", "Layer 24": "supportUpper",
}


def elder_support_source():
    source = (ASSETS.parent / "cf6-elder-assets/ElderBeam.as").read_text("utf-8-sig")
    def section(first, following):
        begin = source.index(first + "=function(")
        return source[begin:source.index(following + "=function(", begin)]
    return section("elderBeamWrap", "elderBeamSmooth") + section("elderBeamSetMatrix", "elderBeamPose")


def install(symbols, actor, native, item_id, pose_name, limb_prefix):
    def register(name, symbol):
        symbol.set("name", name)
        symbol.set("itemID", item_id(name))
        symbol.find(f"{NS}timeline/{NS}DOMTimeline").set("name", name.rsplit("/", 1)[-1])
        symbols[name] = symbol

    # Only this actor points at its aiming copy. The shared donor keeps its old action.
    mount, = actor.xpath('.//*[local-name()="DOMFrame" and @index="50"]/*[local-name()="elements"]'
                         '/*[local-name()="DOMSymbolInstance" and @name="man"]')
    pose = deepcopy(symbols[mount.get("libraryItemName")])
    mount.set("libraryItemName", pose_name)
    register(pose_name, pose)
    runtime = (elder_support_source() + (ASSETS / "T600Aim.as").read_text("utf-8-sig")
               + (ASSETS / "SteelG36.as").read_text("utf-8-sig"))
    layers = pose.find(f"{NS}timeline/{NS}DOMTimeline/{NS}layers")
    # AS2 transform writes take ownership of a placed clip across timeline jumps.
    # Keep the equipment instance alive but sample the untouched CS6 tween on a blank track.
    track = deepcopy(layers.find(f'{NS}DOMLayer[@name="Layer 8"]'))
    track.set("name", "换弹原位")
    guide = limb_prefix + "reloadGuide"
    register(guide, native.symbol(guide, [native.layer("基准", [native.frame(script="stop();")])],
                                  symbol_type="movie clip"))
    keys = track.find(NS + "frames")
    for key in list(keys):
        if int(key.get("index")) < 37:
            keys.remove(key)
            continue
        ref, = key.find(NS + "elements")
        if ref.get("name") != "枪":
            raise ValueError("Review the equipment mount on the reload timeline")
        ref.set("libraryItemName", guide)
        ref.set("name", "reloadGuide")
    if int(keys[0].get("index")) != 37:
        raise ValueError("Missing reload entry key")
    keys.insert(0, native.frame(0, 37))
    hold = deepcopy(layers.find(f'{NS}DOMLayer[@name="Layer 8"]/{NS}frames/{NS}DOMFrame/{NS}elements/{NS}DOMSymbolInstance'))
    hold.set("libraryItemName", guide)
    hold.set("name", "reloadGuide")
    keys.append(native.frame(84, elements=[hold]))
    layers.append(track)
    for layer in list(layers)[:-1]:
        name = layer.get("name")
        frames = layer.find(NS + "frames")
        last = frames[-1]
        end = int(last.get("index")) + int(last.get("duration", "1"))
        if name == "Labels Layer" and end < 84:
            frames.append(native.frame(end, 84-end))
        elif end != 84:
            raise ValueError("Check the single-rifle reload/hold boundary: " + name)
        frame = native.frame(84)
        if name == "Labels Layer":
            frame.set("name", "钢骨持枪")
            frame.set("labelType", "name")
        elif name == "Script Layer":
            script = frames.find(f'{NS}DOMFrame[@index="1"]/{NS}Actionscript/{NS}script')
            script.text = ET.CDATA('if (_parent.长枪.name && !this.steelBypass) {\n    gotoAndStop("钢骨持枪");\n} else {\n' + script.text + '}')
            reload_entry = frames.find(f'{NS}DOMFrame[@index="37"]/{NS}Actionscript/{NS}script')
            reload_entry.text = ET.CDATA('if (steelRig != undefined) steelFinishAim();\n' + reload_entry.text)
            # Keep the original magazine event and exit, including frame scripts on held keys.
            for key in list(frames):
                start = int(key.get("index"))
                if 37 <= start < 83:
                    duration = int(key.get("duration", 1))
                    original = key.findtext(f"{NS}Actionscript/{NS}script", "")
                    pos = frames.index(key)
                    frames.remove(key)
                    for i in range(duration):
                        action = (original if not i else "") + "\nthis.枪.transform.matrix = this.reloadGuide.transform.matrix;"
                        frames.insert(pos+i, native.frame(start+i, script=action))
            frame = native.frame(84, script=runtime)
        elif name in LIMBS:
            # The solver transforms bind-space artwork. The untouched inner matrix keeps the
            # drawing's original handedness, scale and registration point.
            instance, = frames[0].find(NS + "elements")
            short = LIMBS[name]
            wrapper = limb_prefix + short
            register(wrapper, native.symbol(wrapper, [native.layer("分件", [
                native.frame(elements=[deepcopy(instance)])])], symbol_type="movie clip"))
            frame = native.frame(84, elements=[native.instance(wrapper, symbol_type="movie clip", name=short)])
        elif name.startswith("Sound Layer"):
            pass
        else:
            for el in frames[0].find(NS + "elements"):
                frame.find(NS + "elements").append(deepcopy(el))
        if name == "Layer 8":
            # The first placement is already visible to sibling enterFrame handlers
            # before the hold script starts. Author it level around the wrist pivot.
            matrix = frame.find(f"{NS}elements/{NS}DOMSymbolInstance/{NS}matrix/{NS}Matrix")
            a, b, c, d, x, y = (float(matrix.get(k)) for k in ("a","b","c","d","tx","ty"))
            scale = hypot(a, b)
            cos, sin = -a/scale, b/scale
            matrix.set("a", str(-scale))
            matrix.set("b", "0")
            matrix.set("c", str(c*cos - d*sin))
            matrix.set("d", str(c*sin + d*cos))
            matrix.set("tx", str(60.25 + (x-60.25)*cos - (y-73.1)*sin))
            matrix.set("ty", str(73.1 + (x-60.25)*sin + (y-73.1)*cos))
        frames.append(frame)
