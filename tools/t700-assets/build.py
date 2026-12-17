"""Build the T700 variant of the things1 rig. Run with --write after changing its donor.

Deep Zone uses the stage 5 T700 linkage 敌人-终结者T700禁区型 (501..504).
Both T700 exports share the same stats. Legacy hostile kits 25 and 162..177
keep their stable keys, loadouts and heights while using the stage 2 T600.
"""
import argparse
from cmath import phase, rect
from copy import deepcopy
from bisect import bisect_left
from hashlib import sha256
from pathlib import Path
import importlib.util

from lxml import etree as ET


BANK = Path(__file__).resolve().parents[2] / "flashswf/arts/things1"
LIBRARY = BANK / "LIBRARY"
X = "{http://ns.adobe.com/xfl/2008/}"
OLD_FULL = "敌人-终结者T800"
OLD_HALF = "敌人-终结者T800上半身完整mc"
FULL = "敌人-终结者T700"
ZONE_FULL = "敌人-终结者T700禁区型"
HALF = "敌人-终结者T700半截"
REPLACEMENTS = {OLD_FULL: FULL, OLD_HALF: HALF,
                "Symbol 230": "终结者T700近战", "Symbol 395": "终结者T700断身"}
AIM_FOLDER = "终结者T700"
# Zero-based held frames, grouped by move. Every drawn key, sound, hit and exit is retained.
TRIM = (5, 7, 11, 13, 15, 24, 26,
        36, 38, 40, 43, 50, 53, 58, 62,
        66, 69, 73, 78, 85, 88, 90, 97)


def item_id(name):
    value = int(sha256(name.encode("utf-8")).hexdigest()[:8], 16) & 0x7FFFFFFF
    return f"6cfd0700-{value or 1:08x}"


def retime_melee(root):
    def boundary(frame):
        return frame - bisect_left(TRIM, frame)

    frames = list(root.iter(X + "DOMFrame"))
    if set(TRIM).intersection(int(frame.get("index")) for frame in frames):
        raise ValueError("The donor gained a key on a trimmed frame")
    timeline = root.find(".//" + X + "DOMTimeline")
    if timeline.get("currentFrame") is not None:
        timeline.set("currentFrame", str(boundary(int(timeline.get("currentFrame")))))
    impact = [s for s in root.iter(X + "script") if "_root.子弹区域shoot(" in (s.text or "")]
    if len(impact) != 6:
        raise ValueError("Review the donor's melee hit windows")
    for script in impact:
        script.text = ET.CDATA('''onClipEvent(load){
    var actor:MovieClip = _parent._parent;
    var point:Object = {x:this._x, y:this._y};
    _parent.localToGlobal(point);
    _root.gameworld.globalToLocal(point);
    _root.子弹区域shoot("", 1, 0, "", "近战子弹", actor.空手攻击力, 0, 30, "",
        actor._name, point.x, point.y, actor.Z轴坐标, actor.是否为敌人 != true, 3, "空手攻击火花");
}
''')
    for frame in frames:
        start = int(frame.get("index"))
        end = start + int(frame.get("duration", 1))
        frame.set("index", str(boundary(start)))
        if "duration" in frame.attrib:
            frame.set("duration", str(boundary(end) - boundary(start)))

    # Only split drawings after the second contact of each move. The labels,
    # hit instances, sounds, and the last frame of each action stay untouched.
    for start, release, end in ((14, 17, 20), (37, 39, 43), (60, 64, 70)):
        release_pose(root, start, release, end)


def release_pose(root, start, release, end):
    def components(key):
        m = key.find(f"{X}elements/{X}DOMSymbolInstance/{X}matrix/{X}Matrix")
        return tuple(complex(float(m.get(a, x)), float(m.get(b, y))) for a,b,x,y in (
            ("a","b",1,0), ("c","d",0,1), ("tx","ty",0,0)))

    def rotate(a, b, t):
        return rect(abs(a)*(1-t)+abs(b)*t, phase(a)+phase(b/a)*t)

    # Project child pivots through their moving parents so the boot follows
    # the knee in an arc instead of cutting across the shin during retraction.
    parents = {74: 84, 84: 83, 90: 83, 91: 92} if start == 60 else {}
    drawings, shapes = {}, []
    for layer in root.iter(X + "DOMLayer"):
        key = layer.find(f'{X}frames/{X}DOMFrame[@index="{start}"]')
        if key is None or int(key.get("duration", 1)) != end-start:
            continue
        target = key.getnext()
        if int(target.get("index")) != end or key.find(".//"+X+"script") is not None:
            raise ValueError("Review the T700 recovery keys")
        if key.find(".//"+X+"DOMShape") is not None:
            shapes.append((key, target))
            continue
        a, = key.find(X+"elements")
        b, = target.find(X+"elements")
        if a.get("libraryItemName") != b.get("libraryItemName") or a.get("libraryItemName") == "Symbol 195":
            raise ValueError("Unexpected change of segment inside recovery")
        drawings[int(layer.get("name").split()[-1])] = (key, components(key), components(target))
        key.set("duration", str(release-start))
    for key, target in shapes:
        # These two small joint details are loose shapes. Switch at mid-travel.
        mid = (release + end) // 2
        key.set("duration", str(mid-start))
        detail = deepcopy(target)
        detail.set("index", str(mid))
        detail.set("duration", str(end-mid))
        key.addnext(detail)
    for at in reversed(range(release, end)):
        f = (at-release+1)/(end-release+1)
        t = f*f*(3-2*f)
        def pose(i):
            _, a, b = drawings[i]
            pos = a[2]*(1-t) + b[2]*t
            if i in parents:
                parent = parents[i]
                turn, _, origin = pose(parent)
                _, u, v = drawings[parent]
                pos = origin + turn*((a[2]-u[2])/u[0]*(1-t) + (b[2]-v[2])/v[0]*t)
            return rotate(a[0], b[0], t), rotate(a[1], b[1], t), pos

        for i, (key, _, _) in drawings.items():
            frame = deepcopy(key)
            frame.set("index", str(at))
            frame.attrib.pop("duration", None)
            m = frame.find(f"{X}elements/{X}DOMSymbolInstance/{X}matrix/{X}Matrix")
            for (x, y), value in zip((("a","b"),("c","d"),("tx","ty")), pose(i)):
                m.set(x, f"{value.real:.7f}")
                m.set(y, f"{value.imag:.7f}")
            key.addnext(frame)


def specialize(old, new):
    root = ET.parse(str(LIBRARY / (old + ".xml")), ET.XMLParser(strip_cdata=False)).getroot()
    root.set("name", new)
    root.set("itemID", item_id(new))
    root.find(".//" + X + "DOMTimeline").set("name", new)
    if root.get("linkageIdentifier") == old:
        root.set("linkageIdentifier", new)
    for node in root.iter(X + "DOMSymbolInstance"):
        item = node.get("libraryItemName")
        if item in REPLACEMENTS:
            node.set("libraryItemName", REPLACEMENTS[item])
    if old == "Symbol 230":
        retime_melee(root)
    elif old == OLD_FULL:
        triggers = [s for s in root.iter(X + "script") if "this.hitTest(" in (s.text or "")]
        if len(triggers) != 2:
            raise ValueError("Review both long-gun and dual-gun contact triggers")
        for script in triggers:
            script.text = ET.CDATA('''onClipEvent(enterFrame){
    var actor:MovieClip = _parent;
    var target:MovieClip = _root.gameworld[actor.攻击目标];
    if (target.area && Math.abs(actor._y - target.Z轴坐标) <= actor.y轴攻击范围 && this.hitTest(target.area)) {
        actor.状态改变("近战");
    }
}
''')
    elif old == "Symbol 395":
        branches = [s for s in root.iter(X + "script") if OLD_HALF in (s.text or "")]
        if len(branches) != 2:
            raise ValueError("Review both live severing branches")
        for script in branches:
            script.text = ET.CDATA('''var 半截属性:Object = org.flashNight.arki.scene.StageInfo.parseEnemyAttribute({Type:"终结者.T700.半截"});
半截属性._x = _parent._x;
半截属性._y = _parent._y;
半截属性.等级 = _parent.等级;
半截属性.身高 = _parent.身高;
半截属性.是否为敌人 = _parent.是否为敌人;
半截属性.产生源 = _parent._name;
if (_parent.名字) 半截属性.名字 = "损毁" + _parent.名字;
_root.加载游戏世界人物(半截属性.兵种名, _parent._name + 半截属性.兵种名,
    _root.gameworld.getNextHighestDepth(), 半截属性);
''')
    return root


def install_aim(actor, assets):
    # T700 specializes the same donor family as T600. Refuse to propagate
    # retired native Button responsibilities if a donor is later replaced.
    for name in (*REPLACEMENTS, "Symbol 248", "终结者双持/攻击", "终结者双持/躯干"):
        assets.mouse_guard.assert_clean(assets.donor(name), {
            ref: assets.donor(ref).get("symbolType", "movie clip") for ref in assets.children(name)
        }, LIBRARY / name)
    single = "Symbol 248"
    dual = AIM_FOLDER + "/双持瞄准"
    symbols = {single: assets.donor(single)}
    mount, = actor.xpath('.//*[local-name()="DOMFrame" and @index="141"]/*[local-name()="elements"]'
                         '/*[local-name()="DOMSymbolInstance" and @name="man"]')
    attack = ET.parse(str(LIBRARY / (mount.get("libraryItemName") + ".xml")),
                      ET.XMLParser(strip_cdata=False)).getroot()
    mount.set("libraryItemName", dual)
    attack.set("name", dual)
    attack.set("itemID", item_id(dual))
    attack.find(f"{X}timeline/{X}DOMTimeline").set("name", "双持瞄准")
    symbols[dual] = attack
    assets.g36.install(symbols, actor, assets.native, item_id, AIM_FOLDER + "/长枪瞄准", AIM_FOLDER + "/长枪-")
    assets.dual_aim.install(symbols, actor, assets.native, item_id, AIM_FOLDER + "/双持基准", AIM_FOLDER + "/双持-",
                            assets.donor("终结者双持/躯干"))
    del symbols[single]
    return symbols


def include_once(parent, tag, key, name, ident):
    matches = parent.findall(f'{X}{tag}[@{key}="{name}"]')
    if matches:
        if len(matches) != 1 or matches[0].get("itemID") != ident:
            raise ValueError("Conflicting things1 asset: " + name)
        return
    last = parent[-1]
    closing = last.tail
    last.tail = parent[-2].tail
    ET.SubElement(parent, X + tag, {key: name, "itemID": ident}).tail = closing


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    write = parser.parse_args().write
    doc_path = BANK / "DOMDocument.xml"
    raw = doc_path.read_bytes().replace(b"\r\n", b"\n")
    document = ET.fromstring(raw, ET.XMLParser(strip_cdata=False))
    symbols = {new: specialize(old, new) for old, new in REPLACEMENTS.items()}
    # The two banks retain independent symbol IDs and reuse one authoring implementation.
    path = Path(__file__).resolve().parents[1] / "t600-assets/build.py"
    spec = importlib.util.spec_from_file_location("terminator_aim_assets", path)
    assets = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(assets)
    assets.stabilize_nameplate(symbols[FULL], symbols[HALF])
    symbols.update(install_aim(symbols[FULL], assets))
    zone_actor = deepcopy(symbols[FULL])
    zone_actor.set("name", ZONE_FULL)
    zone_actor.set("itemID", item_id(ZONE_FULL))
    zone_actor.set("linkageIdentifier", ZONE_FULL)
    zone_actor.find(".//" + X + "DOMTimeline").set("name", ZONE_FULL)
    symbols[ZONE_FULL] = zone_actor
    include_once(document.find(X + "folders"), "DOMFolderItem", "name", AIM_FOLDER, item_id(AIM_FOLDER))
    outputs = {}
    for name, symbol in sorted(symbols.items()):
        include_once(document.find(X + "symbols"), "Include", "href", name + ".xml", symbol.get("itemID"))
        outputs[LIBRARY / (name + ".xml")] = ET.tostring(symbol, encoding="utf-8") + b"\n"
    tail = b"\n" if raw.endswith(b"\n") else b""
    outputs[doc_path] = ET.tostring(document, encoding="utf-8") + tail
    for path, data in outputs.items():
        if path.is_file() and path.read_bytes().replace(b"\r\n", b"\n") == data:
            continue
        if not write:
            raise ValueError("Outdated T700 asset: " + str(path.relative_to(BANK)))
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    print(f"T700: {len(symbols)} native assets, single and dual aiming, 3 retimed moves")


if __name__ == "__main__":
    main()
