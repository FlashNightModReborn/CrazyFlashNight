"""Derive the three native T600 rigs from the maintained things1 timelines and the R02 drawings."""
import argparse
from copy import deepcopy
from functools import cache
from hashlib import sha256
from pathlib import Path
import importlib.util
import xml.etree.ElementTree as Std
from lxml import etree as ET

ROOT = Path(__file__).resolve().parents[2]
ART = ROOT / "flashswf/arts"
DONOR = ART / "things1"
SOURCE = ART / "new/Codex素材源稿/T600-R02"
ANCHOR = "Codex终结者素材"
OWNER = ART / "new" / ANCHOR
FULL = "敌人-终结者T800"
HALF = "敌人-终结者T800上半身完整mc"
TIERS = ("纯钢骨", "橡胶头", "织物伪装")
SHEETS = ("L0_iron", "L1_rubber", "L2_ragged")
N = "{http://ns.adobe.com/xfl/2008/}"
PARSER = ET.XMLParser(strip_cdata=False, resolve_entities=False)


def module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


native = module("t600_native", ROOT / "tools/cf6-zombie-assets/build.py")
vector = module("t600_vector", ROOT / "tools/tesla-map-assets/native_vector/svg_to_xfl_legacy.py")
mouse_guard = module("t600_mouse_guard", ROOT / "scripts/tools/xfl/legacy_mouse.py")
g36 = module("t600_g36", ROOT / "tools/t600-assets/g36_aim.py")
dual_aim = module("t600_dual_aim", ROOT / "tools/t600-assets/dual_aim.py")


def item_id(name):
    value = int(sha256(name.encode("utf-8")).hexdigest()[:8], 16) & 0x7FFFFFFF
    return f"6cfd0600-{value or 1:08x}"


def linkage(tier, half=False):
    return "敌人-终结者T600" + TIERS[tier] + ("半截" if half else "")


@cache
def donor(name):
    return ET.parse(str(DONOR / "LIBRARY" / (name + ".xml")), PARSER).getroot()


@cache
def children(name):
    return tuple(sorted({node.get("libraryItemName") for node in donor(name).iter(N + "DOMSymbolInstance")}))


def stabilize_nameplate(actor, severed):
    """The template unloads the old label once. Keep that same empty instance across pose jumps."""
    anchors = actor.xpath('.//*[local-name()="DOMSymbolInstance" and @name="人物文字信息"]')
    if len(anchors) != 2:
        raise ValueError("Review the full-body nameplate spans")
    old, dual = anchors
    frames = old.getparent().getparent().getparent()
    # Do not flatten an animation or erase future script keys if the donor changes.
    if ([(f.get("index"), f.get("duration")) for f in frames] != [("0", "130"), ("130", "7"), ("137", "5")]
            or dual.getparent().getparent() != frames[-1]
            or any(len(f) != 1 or f[0].tag != N + "elements" for f in frames)
            or [len(f[0]) for f in frames] != [1, 0, 1]
            or ET.tostring(old, with_tail=False) != ET.tostring(dual, with_tail=False)):
        raise ValueError("Review the dual-gun nameplate transition")
    frames[0].set("duration", "142")
    frames[0].tail = frames[-1].tail
    del frames[1:]

    # A fresh clip can be drawn before the first frame's template runs (spawn and severing).
    # Use the donor's coordinates only. The attached modern nameplate is a separate sibling.
    lower, = severed.xpath('.//*[local-name()="DOMSymbolInstance" and @name="人物文字信息"]')
    for anchor in (old, lower):
        if anchor.find(N + "color") is not None:
            raise ValueError("Review the legacy nameplate tint")
        color = ET.SubElement(anchor, N + "color")
        color.tail, anchor[-2].tail = anchor[-2].tail, anchor.text
        ET.SubElement(color, N + "Color", alphaMultiplier="0")


def encode(root):
    return ET.tostring(root, encoding="utf-8", xml_declaration=True, pretty_print=True)


def build():
    sections = [{f"Symbol {int(svg.stem[1:])}": svg for svg in (SOURCE / directory).glob("s*.svg")}
                for directory in SHEETS]
    if [len(s) for s in sections] != [18, 4, 5] or any(not s.keys() <= sections[0].keys() for s in sections):
        raise ValueError("Incomplete R02 body or overlay")

    @cache
    def affected(name, tier):
        return (name in (FULL, HALF, "Symbol 395") or name in sections[tier]
                or any(affected(child, tier) for child in children(name)))

    def specialize(name, tier):
        for level in range(tier, -1, -1):
            if affected(name, level):
                return level
        return -1

    def address(name, tier):
        if name in (FULL, HALF):
            return linkage(tier, name == HALF)
        group = TIERS[tier] if tier >= 0 else "共用"
        if name in sections[0]:
            short = sections[0][name].stem
        else:
            short = name.replace("终结者双持/", "双持-").replace("Symbol ", "元件")
        return f"T600/{group}/{group}-{short}"

    files = {}
    symbols = {}
    sounds = set()

    def emit(name, tier):
        tier = specialize(name, tier)
        dest = address(name, tier)
        if dest in symbols:
            return dest
        root = deepcopy(donor(name))
        # Review donor regressions before copying, including implicit Button types.
        mouse_guard.assert_clean(root, {ref: donor(ref).get("symbolType", "movie clip")
                                       for ref in children(name)}, DONOR / name)
        root.set("name", dest)
        root.set("itemID", item_id(dest))
        root.attrib.pop("lastModified", None)
        timeline = root.find(f"{N}timeline/{N}DOMTimeline")
        timeline.set("name", dest.rsplit("/", 1)[-1])
        if name in (FULL, HALF):
            root.set("linkageIdentifier", dest)
        if tier >= 0 and name in sections[tier]:
            if root.get("symbolType") != "graphic" or children(name) or root.find(".//" + N + "Actionscript") is not None:
                raise ValueError("R02 input is no longer a static donor leaf: " + name)
            layers = timeline.find(N + "layers")
            for child in list(layers):
                layers.remove(child)
            writer = vector.Writer(sections[tier][name])
            shapes = writer.walk(writer.root)
            if not shapes or not writer.segment_count:
                raise ValueError("Empty R02 drawing: " + dest)
            for number, shape in reversed(list(enumerate(shapes, 1))):
                layer = writer.layer("分件笔画" + str(number), [shape])
                layers.append(ET.fromstring(Std.tostring(layer, encoding="utf-8")))
        else:
            for node in root.iter(N + "DOMSymbolInstance"):
                node.set("libraryItemName", emit(node.get("libraryItemName"), tier))
        if name == FULL:
            # things1 与独立素材库的 XFL 根目录不同，装配时展开同一份动作脚本。
            include = '#include "../../../tools/t600-assets/Carry.as"'
            init, = (node for node in root.iter(N + "script") if include in (node.text or ""))
            carry = (ROOT / "tools/t600-assets/Carry.as").read_text("utf-8-sig")
            init.text = ET.CDATA(init.text.replace(include, carry.rstrip()))
        if name == "Symbol 395":
            # Both severing branches create a live child. The third death branch is terminal.
            scripts = [s for s in root.iter(N + "script") if HALF in (s.text or "")]
            if len(scripts) != 2:
                raise ValueError("Review the donor's severing paths")
            for script in scripts:
                key = "终结者.T600." + TIERS[tier] + ".半截"
                script.text = ET.CDATA(
                    'var 半截属性:Object = org.flashNight.arki.scene.StageInfo.parseEnemyAttribute({Type:"' + key + '"});\n'
                    '半截属性._x = _parent._x;\n'
                    '半截属性._y = _parent._y;\n'
                    '半截属性.等级 = _parent.等级;\n'
                    '半截属性.身高 = _parent.身高;\n'
                    '半截属性.是否为敌人 = _parent.是否为敌人;\n'
                    '半截属性.产生源 = _parent._name;\n'
                    'if (_parent.名字) 半截属性.名字 = "损毁" + _parent.名字;\n'
                    '_root.加载游戏世界人物(半截属性.兵种名, _parent._name + 半截属性.兵种名,\n'
                    '    _root.gameworld.getNextHighestDepth(), 半截属性);\n')
        sounds.update(el.get("soundName") for el in root.iter() if el.get("soundName"))
        symbols[dest] = root
        return dest

    entries = [emit(name, tier) for tier in range(len(TIERS)) for name in (FULL, HALF)]
    for tier, skin in enumerate(TIERS):
        prefix = f"T600/{skin}/"
        actor = symbols[linkage(tier)]
        stabilize_nameplate(actor, symbols[linkage(tier, half=True)])
        pose = g36.STEEL_G36_POSE if tier == 0 else prefix + skin + "-长枪瞄准"
        g36.install(symbols, actor, native, item_id, pose, prefix + ("G36-" if tier == 0 else "长枪-"))
        dual_aim.install(symbols, actor, native, item_id)
    bank_url = "flashswf/arts/new/" + ANCHOR + ".swf"
    anchor = native.symbol(ANCHOR, [native.layer("导出", [
        native.frame(script="stop();"),
        native.frame(1, elements=[native.instance(entry, symbol_type="movie clip") for entry in entries])
    ])], symbol_type="movie clip", linkage=ANCHOR, export_rs=True, url=bank_url)
    anchor.set("itemID", item_id(ANCHOR))
    symbols[ANCHOR] = anchor

    template = ART / "new/Codex大机器人素材"
    doc = ET.parse(str(template / "DOMDocument.xml"), PARSER).getroot()
    for child in list(doc):
        doc.remove(child)
    folders = ET.SubElement(doc, N + "folders")
    for folder in sorted({str(p).replace("\\", "/") for key in symbols for p in Path(key).parents if str(p) != "."}):
        ET.SubElement(folders, N + "DOMFolderItem", name=folder, itemID=item_id(folder))
    source_doc = ET.parse(str(DONOR / "DOMDocument.xml"), PARSER)
    media = ET.SubElement(doc, N + "media")
    for sound in sorted(sounds):
        rows = source_doc.xpath('//*[local-name()="DOMSoundItem" and @name=$name]', name=sound)
        if len(rows) != 1:
            raise ValueError("Missing source audio: " + sound)
        row = deepcopy(rows[0])
        media.append(row)
        for directory, field in (("LIBRARY", "href"), ("bin", "soundDataHRef")):
            path = Path(directory, row.get(field))
            files[path] = (DONOR / path).read_bytes()
    index = ET.SubElement(doc, N + "symbols")
    for key, symbol in sorted(symbols.items()):
        ET.SubElement(index, N + "Include", href=key + ".xml", itemID=symbol.get("itemID"), loadImmediate="false")
        files[Path("LIBRARY", key + ".xml")] = encode(symbol)
    timelines = ET.SubElement(doc, N + "timelines")
    scene = ET.SubElement(timelines, N + "DOMTimeline", name="场景 1")
    ET.SubElement(scene, N + "layers").append(native.layer("共享入口", [
        native.frame(script="stop();", elements=[native.instance(ANCHOR, symbol_type="movie clip")])]))
    files[Path("DOMDocument.xml")] = encode(doc)
    files[Path(ANCHOR + ".xfl")] = (template / (template.name + ".xfl")).read_bytes()
    files[Path("MobileSettings.xml")] = (template / "MobileSettings.xml").read_bytes()
    settings = ET.parse(str(template / "PublishSettings.xml"), PARSER)
    for element in settings.iter():
        if element.text and template.name in element.text:
            element.text = element.text.replace(template.name, ANCHOR)
    # Match things1's AS2 global lookup; do not embed a second copy of the shooting services.
    settings.find(".//PackagePaths").text = ET.parse(str(DONOR / "PublishSettings.xml")).findtext(".//PackagePaths")
    files[Path("PublishSettings.xml")] = encode(settings)
    return files


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true", help="materialize XFL from R02 and the current T800 rig")
    args = parser.parse_args()
    result = build()
    for relative, content in result.items():
        path = OWNER / relative
        current = path.read_bytes() if path.is_file() else None
        if current is not None and path.suffix in (".xml", ".xfl"):
            current = current.replace(b"\r\n", b"\n")
            content = content.replace(b"\r\n", b"\n")
        if current == content:
            continue
        if not args.write:
            raise SystemExit(f"XFL is stale: {relative}")
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)
    orphans = set((OWNER / "LIBRARY").rglob("*.xml")) - {OWNER / p for p in result}
    if orphans:
        raise SystemExit("Unexpected library symbols: " + ", ".join(map(str, sorted(orphans))))
    print(f"{len(result)} native source files; three full bodies and three severed variants")
