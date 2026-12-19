#!/usr/bin/env python3
"""Derive two empty native tween tracks from the maintained Cowboy action XFL.

This is the source-only final stage of build_long_gun_pose_table.ps1. It copies
authored matrices/easing verbatim; it neither samples tweens nor publishes SWFs.
"""
from argparse import ArgumentParser
from copy import deepcopy
from hashlib import sha256
import json
import math
from pathlib import Path
import re

from lxml import etree as ET

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[3]
DEFAULT_XFL = HERE.parent / "素材库-牛仔支线"
NS = "http://ns.adobe.com/xfl/2008/"
Q = "{" + NS + "}"
ACTION = Path("LIBRARY/主角模板牛仔/动作/长枪动作模板.xml")
SYMBOL = "主角模板牛仔/动作/CFN107-姿态基准"
SYMBOL_PATH = Path("LIBRARY") / (SYMBOL + ".xml")
MANIFEST = HERE / "long_gun_author_guides.manifest.json"
TRACKS = (("身体", "__cowboyBodyAuthor"), ("头", "__cowboyHeadAuthor"))
FRAME_ATTRS = {"index", "duration", "tweenType", "motionTweenSnap", "keyMode", "acceleration"}
INSTANCE_ATTRS = {"libraryItemName", "name", "centerPoint3DX", "centerPoint3DY"}


def strip_block(data, kind):
    begin = ("<!-- CFN107_" + kind + "_BEGIN -->").encode()
    end = ("<!-- CFN107_" + kind + "_END -->").encode()
    if data.count(begin) != data.count(end) or data.count(begin) > 1:
        raise ValueError("Ambiguous generated block: " + kind)
    return re.sub(re.escape(begin) + b"[\\s\\S]*?" + re.escape(end), b"", data)


def insert_block(data, close, kind, contents):
    if data.count(close) != 1:
        raise ValueError("Expected one " + close.decode())
    block = ("<!-- CFN107_" + kind + "_BEGIN -->\n").encode() + contents
    block += ("<!-- CFN107_" + kind + "_END -->").encode()
    return data.replace(close, block + close)


def element(name, attrs=None):
    return ET.Element(Q + name, attrs or {}, nsmap={None: NS})


def fragment(node):
    # The maintained parent already declares this namespace. Match its ordinary
    # <Include href=...> form so the existing XFL audit/indexer sees the new item.
    ET.cleanup_namespaces(node)
    return ET.tostring(node, encoding="utf-8").replace((' xmlns="' + NS + '"').encode(), b"", 1)


def derive_track(root, authored_name, guide_name):
    layers = root.findall(Q + "timeline/" + Q + "DOMTimeline/" + Q + "layers/" + Q + "DOMLayer")
    candidates = [layer for layer in layers if layer.get("name") == authored_name]
    if len(candidates) != 1:
        raise ValueError("Missing/ambiguous author track: " + authored_name)
    layer = element("DOMLayer", {"name": "CFN107-" + guide_name[8:], "color": "#6B8EAF", "autoNamed": "false"})
    frames = ET.SubElement(layer, Q + "frames")
    end = 0
    count = 0
    for source in candidates[0].findall(Q + "frames/" + Q + "DOMFrame"):
        if set(source.attrib) - FRAME_ATTRS or [child.tag for child in source] != [Q + "elements"]:
            raise ValueError("Review new author frame behavior before copying guides")
        if int(source.get("index")) != end or int(source.get("duration", "1")) < 1:
            raise ValueError("Author guide track is not contiguous")
        end += int(source.get("duration", "1"))
        instances = list(source.find(Q + "elements"))
        if len(instances) != 1 or instances[0].tag != Q + "DOMSymbolInstance":
            raise ValueError("Author guide expects exactly one native MovieClip")
        original = instances[0]
        if original.get("name") != authored_name or set(original.attrib) - INSTANCE_ATTRS:
            raise ValueError("Review changed author placement contract")
        if original.get("libraryItemName") != "主角模板牛仔/牛仔素材-骨骼/" + authored_name:
            raise ValueError("Author placement has changed library identity")
        if set(child.tag for child in original) - {Q + "matrix", Q + "transformationPoint", Q + "persistentData"}:
            raise ValueError("Do not copy scripts/effects/content to author guides")
        matrices = original.findall(Q + "matrix/" + Q + "Matrix")
        points = original.findall(Q + "transformationPoint/" + Q + "Point")
        if len(matrices) != 1 or len(points) != 1:
            raise ValueError("Author matrix/transformationPoint missing")
        values = {key: float(matrices[0].get(key, default)) for key, default in
                  (("a", "1"), ("b", "0"), ("c", "0"), ("d", "1"), ("tx", "0"), ("ty", "0"))}
        numbers = list(values.values()) + [float(value) for value in points[0].attrib.values()]
        det = values["a"] * values["d"] - values["b"] * values["c"]
        if not all(math.isfinite(value) for value in numbers) or not math.isfinite(det) or abs(det) < 1e-8:
            raise ValueError("Nonfinite/singular author transform")
        frame = ET.SubElement(frames, Q + "DOMFrame", dict(source.attrib))
        contents = ET.SubElement(frame, Q + "elements")
        attrs = dict(original.attrib)
        attrs.update(libraryItemName=SYMBOL, name=guide_name)
        instance = ET.SubElement(contents, Q + "DOMSymbolInstance", attrs)
        # persistentData contains EDAPT rig IDs and must never be duplicated.
        for tag in ("matrix", "transformationPoint"):
            copy = deepcopy(original.find(Q + tag))
            for descendant in copy.iter():
                descendant.tail = None
                if descendant.text is not None and not descendant.text.strip():
                    descendant.text = None
            instance.append(copy)
        count += 1
    if end != 130:
        raise ValueError("Review Cowboy body-state frame constants before changing the 130-frame author track")
    return layer, {"sourceLayer": authored_name, "instance": guide_name, "keyframes": count, "frames": end}


def render(action, document):
    action = strip_block(action, "AUTHOR_GUIDES")
    document = strip_block(document, "AUTHOR_GUIDE_INCLUDE")
    root = ET.fromstring(action)
    doc = ET.fromstring(document)
    if any(node.get("name") in dict(TRACKS).values() for node in root.iter()):
        raise ValueError("Unmanaged placement already uses an author-guide name")
    if any(node.get("href") == SYMBOL + ".xml" for node in doc.iter()):
        raise ValueError("Unmanaged Include already uses the author-guide symbol")
    item_id = "6b206900-" + format(int(sha256(SYMBOL.encode()).hexdigest()[:8], 16) & 0x7fffffff, "08x")
    if any(node.get("itemID") == item_id for node in doc.iter()):
        raise ValueError("Author-guide itemID collision; stop for explicit repair")
    tracks, metadata = [], []
    for author, guide in TRACKS:
        track, info = derive_track(root, author, guide)
        tracks.append(fragment(track) + b"\n")
        metadata.append(info)
    action_output = insert_block(action, b"</layers>", "AUTHOR_GUIDES", b"".join(tracks))
    symbol = element("DOMSymbolItem", {"name": SYMBOL, "itemID": item_id,
                     "lastModified": root.get("lastModified"), "symbolType": "movie clip"})
    timeline = ET.SubElement(ET.SubElement(symbol, Q + "timeline"), Q + "DOMTimeline", name=SYMBOL.rsplit("/", 1)[-1])
    layers = ET.SubElement(timeline, Q + "layers")
    layer = ET.SubElement(layers, Q + "DOMLayer", name="empty", color="#6B8EAF")
    frame = ET.SubElement(ET.SubElement(layer, Q + "frames"), Q + "DOMFrame", index="0", keyMode="9728")
    ET.SubElement(frame, Q + "elements")
    include = element("Include", {"href": SYMBOL + ".xml", "loadImmediate": "false", "itemID": item_id,
                                 "lastModified": root.get("lastModified")})
    document_output = insert_block(document, b"</symbols>", "AUTHOR_GUIDE_INCLUDE",
                                   fragment(include) + b"\n")
    outputs = {ACTION: action_output, Path("DOMDocument.xml"): document_output,
               SYMBOL_PATH: ET.tostring(symbol, encoding="utf-8", pretty_print=True)}
    return outputs, metadata, action, document


def self_test(action, document):
    # Reject exactly the source drifts which could silently grant new write authority.
    source = ET.fromstring(strip_block(action, "AUTHOR_GUIDES"))
    mutations = []
    body_path = ".//" + Q + "DOMLayer[@name='身体']"
    frame_path = body_path + "/" + Q + "frames/" + Q + "DOMFrame"
    bad = deepcopy(source)
    bad.find(frame_path + "/" + Q + "elements/" + Q + "DOMSymbolInstance/" + Q + "matrix/" + Q + "Matrix").set("tx", "NaN")
    mutations.append(bad)
    bad = deepcopy(source)
    ET.SubElement(bad.find(frame_path), Q + "Actionscript")
    mutations.append(bad)
    bad = deepcopy(source)
    bad.find(body_path).set("name", "missing")
    mutations.append(bad)
    bad = deepcopy(source)
    bad.find(frame_path).set("index", "1")
    mutations.append(bad)
    for mutated in mutations:
        try:
            render(ET.tostring(mutated), document)
        except ValueError:
            continue
        raise AssertionError("Malformed author guide source was accepted")
    output, _, author, doc = render(action, document)
    again, _, _, _ = render(output[ACTION], output[Path("DOMDocument.xml")])
    assert output == again, "Generation must be byte-idempotent"
    assert strip_block(output[ACTION], "AUTHOR_GUIDES") == author
    assert strip_block(output[Path("DOMDocument.xml")], "AUTHOR_GUIDE_INCLUDE") == doc
    derived = ET.fromstring(output[ACTION])
    copied_keys = 0
    for authored_name, guide_name in TRACKS:
        old = source.find(".//" + Q + "DOMLayer[@name='" + authored_name + "']/" + Q + "frames")
        new = derived.find(".//" + Q + "DOMLayer[@name='CFN107-" + guide_name[8:] + "']/" + Q + "frames")
        assert len(old) == len(new)
        for authored, guide in zip(old, new):
            assert dict(authored.attrib) == dict(guide.attrib), "Native tween/easing attributes changed"
            original = authored.find(Q + "elements/" + Q + "DOMSymbolInstance")
            instance = guide.find(Q + "elements/" + Q + "DOMSymbolInstance")
            for tag in ("matrix/" + Q + "Matrix", "transformationPoint/" + Q + "Point"):
                assert dict(original.find(Q + tag).attrib) == dict(instance.find(Q + tag).attrib)
            for attr in ("centerPoint3DX", "centerPoint3DY"):
                assert original.get(attr) == instance.get(attr)
            assert instance.get("name") == guide_name and instance.get("libraryItemName") == SYMBOL
            assert [child.tag for child in instance] == [Q + "matrix", Q + "transformationPoint"]
            copied_keys += 1
    empty = ET.fromstring(output[SYMBOL_PATH])
    assert not list(empty.iter(Q + "Actionscript")) and not list(empty.iter(Q + "DOMSymbolInstance"))
    return {"negativeControls": len(mutations), "copiedKeys": copied_keys,
            "idempotent": True, "authorBytesPreserved": True}


def plan(root, document, exercise=False):
    """Derive both tracks against the same library that will be saved."""
    source = (root / ACTION).read_bytes()
    output, tracks, author, doc = render(source, document)
    tests = self_test(source, document) if exercise else None
    paths = {path.as_posix(): {"sha256": sha256(data).hexdigest(), "bytes": len(data)} for path, data in output.items()}
    manifest = {"schema": 1, "generator": Path(__file__).resolve().relative_to(REPO).as_posix(),
                "generatorSha256": sha256(Path(__file__).read_bytes()).hexdigest(),
                "parentGeneratorSha256": sha256((HERE / "build_long_gun_pose_table.ps1").read_bytes()).hexdigest(),
                "normalizedAuthorSha256": sha256(author).hexdigest(), "normalizedDocumentSha256": sha256(doc).hexdigest(),
                "tracks": tracks, "outputs": paths, "physicalMovieClips": 2, "sharedEmptySymbols": 1,
                "nativeTweenResampled": False, "scriptsOrDressupCopied": False, "swfWritten": False}
    generated = {root / path: data for path, data in output.items()}
    generated[MANIFEST] = (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode()
    return generated, tracks, tests


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--xfl-root", type=Path, default=DEFAULT_XFL)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()
    root = args.xfl_root.resolve()
    generated, tracks, tests = plan(root, (root / "DOMDocument.xml").read_bytes(), args.self_test)
    stale = []
    for path, expected in generated.items():
        if args.check:
            if not path.exists() or path.read_bytes() != expected:
                stale.append(str(path.relative_to(REPO)))
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(expected)
    if stale:
        raise SystemExit("Stale author-guide source: " + ", ".join(stale))
    print(json.dumps({"check": args.check, "outputs": len(generated), "tracks": tracks, "tests": tests,
                      "swfWritten": False}, ensure_ascii=False))


if __name__ == "__main__":
    main()
