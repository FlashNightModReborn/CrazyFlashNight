#!/usr/bin/env python3
"""Build 双枪动作模板.xml from 动作模板.xml and CFN107-双枪.xml.

- Removes static holstered 手枪 / 手枪2 layers (keeps empty-holster 腰带).
- Keeps 背后 长枪 dressup layer and adds bottom 阴影 layer.
- Adds 10 flat static bind-pose layers from CFN107-双枪.xml:
  nearHand/nearUpper/nearFore/枪 above body, and 枪2/farHand/farFore/farUpper behind body.
- Derives CFN107-BodyAuthor / CFN107-HeadAuthor read-only native tween tracks
  from the 身体 and 头 layers so scripted matrix writes never overwrite authored easing.
- Idempotent; preserves UTF-8 no-BOM CRLF format without XML declaration.
"""
from argparse import ArgumentParser
from copy import deepcopy
from hashlib import sha256
import math
from pathlib import Path
import re

import xml.etree.ElementTree as ET

HERE = Path(__file__).resolve().parent
DEFAULT_XFL = HERE.parent / "素材库-牛仔支线"
NS = "http://ns.adobe.com/xfl/2008/"
XSI_NS = "http://www.w3.org/2001/XMLSchema-instance"
Q = "{" + NS + "}"
ET.register_namespace("", NS)
ET.register_namespace("xsi", XSI_NS)
CDATA_SENTINEL = "__CFN107_AS_CDATA__"
AS_SCRIPT_BODY = "_root.主角函数.挂载双枪动作模板(this);"

TEMPLATE_REL = Path("LIBRARY/主角模板牛仔/动作/动作模板.xml")
BIND_REL = Path("LIBRARY/主角模板牛仔/动作/CFN107-双枪.xml")
LONG_GUN_REL = Path("LIBRARY/主角模板牛仔/动作/长枪动作模板.xml")
OUT_REL = Path("LIBRARY/主角模板牛仔/动作/双枪动作模板.xml")
GUIDE_SYMBOL = "主角模板牛仔/动作/CFN107-姿态基准"

NEAR_LAYERS = ("nearHand", "nearUpper", "nearFore", "枪")
FAR_LAYERS = ("枪2", "farHand", "farFore", "farUpper")
SKIP_TEMPLATE_LAYERS = {"手枪", "手枪2"}
AUTHOR_TRACKS = (("身体", "__cowboyBodyAuthor"), ("头", "__cowboyHeadAuthor"))
FRAME_ATTRS = {"index", "duration", "tweenType", "motionTweenSnap", "keyMode", "acceleration"}
INSTANCE_ATTRS = {"libraryItemName", "name", "centerPoint3DX", "centerPoint3DY"}
SYMBOL_NAME = "主角模板牛仔/动作/双枪动作模板"


def make_el(tag, attrs=None):
    return ET.Element(Q + tag, attrs or {})


def serialize_symbol(root):
    ET.indent(root, space="  ")
    text = ET.tostring(root, encoding="unicode")
    text = text.replace(CDATA_SENTINEL, f"<![CDATA[{AS_SCRIPT_BODY}]]>")
    text = text.replace("\r\n", "\n").replace("\n", "\r\n") + "\r\n"
    return text.encode("utf-8")


def layer_by_name(root, name):
    layers = root.findall(Q + "timeline/" + Q + "DOMTimeline/" + Q + "layers/" + Q + "DOMLayer")
    matches = [l for l in layers if l.get("name") == name]
    if len(matches) != 1:
        raise ValueError(f"Expected exactly 1 layer named {name!r}, got {len(matches)}")
    return matches[0]


def compute_total_frames(template_root):
    body_layer = layer_by_name(template_root, "身体")
    end = 0
    for f in body_layer.findall(Q + "frames/" + Q + "DOMFrame"):
        idx = int(f.get("index"))
        dur = int(f.get("duration", "1"))
        if idx != end or dur < 1:
            raise ValueError(f"Non-contiguous 身体 layer at idx={idx} expected={end}")
        end += dur
    if end < 2:
        raise ValueError(f"Unexpected template length: {end}")
    return end


def make_as_layer(total_frames):
    layer = make_el("DOMLayer", {"name": "as", "color": "#4FFF4F", "autoNamed": "false"})
    frames = ET.SubElement(layer, Q + "frames")
    f0 = ET.SubElement(frames, Q + "DOMFrame", {"index": "0", "keyMode": "9728"})
    ac = ET.SubElement(f0, Q + "Actionscript")
    sc = ET.SubElement(ac, Q + "script")
    sc.text = CDATA_SENTINEL
    ET.SubElement(f0, Q + "elements")
    f1 = ET.SubElement(frames, Q + "DOMFrame", {"index": "1", "duration": str(total_frames - 1), "keyMode": "9728"})
    ET.SubElement(f1, Q + "elements")
    return layer


def make_bind_layer(bind_root, name, total_frames):
    src = layer_by_name(bind_root, name)
    src_f0 = src.find(Q + "frames/" + Q + "DOMFrame")
    if src_f0 is None:
        raise ValueError(f"Missing frame 0 in bind layer {name!r}")
    src_elems = src_f0.find(Q + "elements")
    if src_elems is None or len(src_elems) != 1:
        raise ValueError(f"Expected 1 element in bind layer {name!r}")
    layer = make_el("DOMLayer", {"name": name, "color": src.get("color", "#557799"), "autoNamed": "false"})
    frames = ET.SubElement(layer, Q + "frames")
    f0 = ET.SubElement(frames, Q + "DOMFrame", {"index": "0", "duration": str(total_frames), "keyMode": "9728"})
    elems = ET.SubElement(f0, Q + "elements")
    elems.append(deepcopy(src_elems[0]))
    return layer


def make_shadow_layer(long_gun_root, total_frames):
    src = layer_by_name(long_gun_root, "阴影")
    copy = deepcopy(src)
    # Ensure shadow covers all total_frames contiguously
    frames = copy.find(Q + "frames")
    f0 = frames.find(Q + "DOMFrame")
    f0.set("index", "0")
    f0.set("duration", str(total_frames))
    for extra in list(frames)[1:]:
        frames.remove(extra)
    return copy


def derive_author_track(template_root, authored_name, guide_name, total_frames):
    src_layer = layer_by_name(template_root, authored_name)
    layer = make_el("DOMLayer", {"name": "CFN107-" + guide_name[8:], "color": "#6B8EAF", "autoNamed": "false"})
    frames = ET.SubElement(layer, Q + "frames")
    end = 0
    for source in src_layer.findall(Q + "frames/" + Q + "DOMFrame"):
        if set(source.attrib) - FRAME_ATTRS:
            raise ValueError(f"Unexpected frame attr on {authored_name}: {set(source.attrib) - FRAME_ATTRS}")
        idx = int(source.get("index"))
        dur = int(source.get("duration", "1"))
        if idx != end or dur < 1:
            raise ValueError(f"Non-contiguous track {authored_name} at index={idx} expected={end}")
        end += dur
        instances = list(source.find(Q + "elements"))
        if len(instances) != 1 or instances[0].tag != Q + "DOMSymbolInstance":
            raise ValueError(f"Expected 1 DOMSymbolInstance on {authored_name} f{idx}")
        original = instances[0]
        if original.get("name") != authored_name or set(original.attrib) - INSTANCE_ATTRS:
            raise ValueError(f"Unexpected instance attr on {authored_name} f{idx}")
        matrices = original.findall(Q + "matrix/" + Q + "Matrix")
        points = original.findall(Q + "transformationPoint/" + Q + "Point")
        if len(matrices) != 1 or len(points) != 1:
            raise ValueError(f"Missing matrix/transformationPoint on {authored_name} f{idx}")
        values = {k: float(matrices[0].get(k, d)) for k, d in
                  (("a", "1"), ("b", "0"), ("c", "0"), ("d", "1"), ("tx", "0"), ("ty", "0"))}
        det = values["a"] * values["d"] - values["b"] * values["c"]
        if not all(math.isfinite(v) for v in values.values()) or not math.isfinite(det) or abs(det) < 1e-8:
            raise ValueError(f"Nonfinite/singular matrix on {authored_name} f{idx}")
        frame = ET.SubElement(frames, Q + "DOMFrame", dict(source.attrib))
        contents = ET.SubElement(frame, Q + "elements")
        attrs = dict(original.attrib)
        attrs.update(libraryItemName=GUIDE_SYMBOL, name=guide_name)
        inst = ET.SubElement(contents, Q + "DOMSymbolInstance", attrs)
        for tag in ("matrix", "transformationPoint"):
            inst.append(deepcopy(original.find(Q + tag)))
    if end != total_frames:
        raise ValueError(f"Track {authored_name} has {end} frames, expected {total_frames}")
    return layer


def verify_contiguous(root, total_frames):
    layers = root.findall(Q + "timeline/" + Q + "DOMTimeline/" + Q + "layers/" + Q + "DOMLayer")
    for layer in layers:
        name = layer.get("name")
        end = 0
        for f in layer.findall(Q + "frames/" + Q + "DOMFrame"):
            idx = int(f.get("index"))
            dur = int(f.get("duration", "1"))
            if idx != end or dur < 1:
                raise ValueError(f"Layer {name!r} gap/overlap at idx={idx} expected={end}")
            end += dur
        if end != total_frames:
            raise ValueError(f"Layer {name!r} length={end} expected={total_frames}")
    return len(layers)


def build_symbol(xfl_root):
    tmpl_bytes = (xfl_root / TEMPLATE_REL).read_bytes()
    bind_bytes = (xfl_root / BIND_REL).read_bytes()
    lg_bytes = (xfl_root / LONG_GUN_REL).read_bytes()
    tmpl_root = ET.fromstring(tmpl_bytes)
    bind_root = ET.fromstring(bind_bytes)
    lg_root = ET.fromstring(lg_bytes)
    total_frames = compute_total_frames(tmpl_root)

    item_id = "6b206900-" + format(int(sha256(SYMBOL_NAME.encode("utf-8")).hexdigest()[:8], 16) & 0x7fffffff, "08x")
    last_mod = tmpl_root.get("lastModified", "1797368274")

    root = make_el("DOMSymbolItem", {
        "name": SYMBOL_NAME,
        "itemID": item_id,
        "lastModified": last_mod,
        "symbolType": "movie clip",
    })
    timeline = ET.SubElement(ET.SubElement(root, Q + "timeline"), Q + "DOMTimeline", {"name": "双枪动作模板"})
    layers_el = ET.SubElement(timeline, Q + "layers")

    # 1. as layer
    layers_el.append(make_as_layer(total_frames))

    tmpl_layers = tmpl_root.findall(Q + "timeline/" + Q + "DOMTimeline/" + Q + "layers/" + Q + "DOMLayer")
    # 2. 标签 & 注释
    for l in tmpl_layers:
        if l.get("name") in ("标签", "注释"):
            layers_el.append(deepcopy(l))

    # 3. Near hand + gun (in front of body/holster/legs)
    for name in NEAR_LAYERS:
        layers_el.append(make_bind_layer(bind_root, name, total_frames))

    # 4. Body & legs from 动作模板 (without holstered 手枪 / 手枪2, and 长枪 goes behind far arm)
    for l in tmpl_layers:
        name = l.get("name")
        if name in ("标签", "注释", "长枪") or name in SKIP_TEMPLATE_LAYERS:
            continue
        layers_el.append(deepcopy(l))

    # 5. Far hand + gun2 (behind torso/legs)
    for name in FAR_LAYERS:
        layers_el.append(make_bind_layer(bind_root, name, total_frames))

    # 6. Back 长枪 & bottom 阴影
    layers_el.append(deepcopy(layer_by_name(tmpl_root, "长枪")))
    layers_el.append(make_shadow_layer(lg_root, total_frames))

    # 7. Read-only CFN107 author guides
    for author_name, guide_name in AUTHOR_TRACKS:
        layers_el.append(derive_author_track(tmpl_root, author_name, guide_name, total_frames))

    layer_count = verify_contiguous(root, total_frames)
    return serialize_symbol(root), item_id, last_mod, layer_count, total_frames


def ensure_dom_include(xfl_root, item_id, last_mod):
    dom_path = xfl_root / "DOMDocument.xml"
    data = dom_path.read_bytes()
    href = SYMBOL_NAME + ".xml"
    if href.encode("utf-8") in data:
        return False
    include_line = (
        f'          <Include href="{href}" loadImmediate="false" itemID="{item_id}" lastModified="{last_mod}"/>\r\n'
    ).encode("utf-8")
    marker = b"     </symbols>"
    if data.count(marker) != 1:
        marker = b"</symbols>"
        if data.count(marker) != 1:
            raise ValueError("Cannot locate unique </symbols> in DOMDocument.xml")
    updated = data.replace(marker, include_line + marker, 1)
    dom_path.write_bytes(updated)
    return True


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--xfl-root", type=Path, default=DEFAULT_XFL)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    xfl_root = args.xfl_root.resolve()
    out_bytes, item_id, last_mod, layer_count, total_frames = build_symbol(xfl_root)
    out_path = xfl_root / OUT_REL
    if args.check:
        # CS6 emits CRLF. Git checks out *.xml with eol=lf. Only allow those two exact forms.
        expected = (out_bytes, out_bytes.replace(b"\r\n", b"\n"))
        if not out_path.exists() or out_path.read_bytes() not in expected:
            raise SystemExit(f"Stale or missing: {out_path}")
        print(f"OK {OUT_REL.as_posix()} layers={layer_count} frames={total_frames} bytes={len(out_bytes)}")
        return
    out_path.write_bytes(out_bytes)
    dom_changed = ensure_dom_include(xfl_root, item_id, last_mod)
    print(f"WROTE {OUT_REL.as_posix()} layers={layer_count} frames={total_frames} bytes={len(out_bytes)} itemID={item_id} domUpdated={dom_changed}")


if __name__ == "__main__":
    main()
