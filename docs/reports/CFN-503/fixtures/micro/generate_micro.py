#!/usr/bin/env python3
"""Generate an isolated CS6 XFL. This tool never compiles or modifies a SWF.

Import generate_micro(repo_root, out_dir, identity, sink_source=None), or use
--repo-root --output --identity. Output must be absent or empty. The returned
mapping gives the exact XFL/SWF paths for the existing CS6 runner.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
from pathlib import Path
import xml.etree.ElementTree as ET

NS = "http://ns.adobe.com/xfl/2008/"
ET.register_namespace("", NS)
HERE = Path(__file__).resolve().parent


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def tag(name: str) -> str:
    return f"{{{NS}}}{name}"


def node(parent, tag_name: str, **attributes):
    return ET.SubElement(parent, tag(tag_name), {key: str(value) for key, value in attributes.items()})


def script(frame, source: str) -> None:
    node(node(frame, "Actionscript"), "script").text = source


def symbol(name: str, initial_static: bool | None = None):
    root = ET.Element(tag("DOMSymbolItem"), {
        "name": name, "linkageExportForAS": "true",
        "linkageExportInFirstFrame": "true", "linkageIdentifier": name,
    })
    timeline = node(node(root, "timeline"), "DOMTimeline", name=name)
    layers = node(timeline, "layers")
    actions = node(node(layers, "DOMLayer", name="actions", color="#808080"), "frames")
    count = 1 if initial_static is None else 3
    labels = ["staticA" if initial_static else "blankInitial", "blank", "staticB"]
    for index in range(count):
        frame = node(actions, "DOMFrame", index=index, keyMode=9728,
                     name=labels[index], labelType="name")
        script(frame, "stop();")
        node(frame, "elements")
    body = node(node(layers, "DOMLayer", name="body", color="#30B040"), "frames")
    for index in range(count):
        elements = node(node(body, "DOMFrame", index=index, keyMode=9728), "elements")
        if initial_static is not None and ((initial_static and index == 0) or index == 2):
            instance = node(elements, "DOMSymbolInstance", libraryItemName="CFN503Leaf", name="man")
            node(node(instance, "matrix"), "Matrix", tx=0, ty=0)
            script(instance,
                   'onClipEvent(load) {\n'
                   '    if (_root.__cfn503Probe != undefined) {\n'
                   '        _root.__cfn503Probe.onCallback(this, "ide_load");\n'
                   '    }\n}\n'
                   'onClipEvent(unload) {\n'
                   '    if (_root.__cfn503Probe != undefined) {\n'
                   '        _root.__cfn503Probe.onCallback(this, "ide_unload");\n'
                   '    }\n}\n')
    return root


def write_xml(root, destination: Path) -> None:
    ET.indent(root, space="  ")
    ET.ElementTree(root).write(destination, encoding="utf-8", xml_declaration=True)


def generate_micro(repo_root: Path | str, out_dir: Path | str, identity: dict,
                   sink_source: str | None = None) -> dict:
    repo_root = Path(repo_root).resolve()
    out_dir = Path(out_dir).resolve()
    for field in ("run_id", "build_id", "source_commit", "fixture_digest"):
        if not isinstance(identity.get(field), str) or not identity[field]:
            raise ValueError(f"identity.{field} must be a nonempty string")
    if not re.fullmatch(r"[0-9a-f]{40}", identity["source_commit"]):
        raise ValueError("source_commit must be a full lowercase Git SHA")
    if not re.fullmatch(r"[0-9a-f]{64}", identity["fixture_digest"]):
        raise ValueError("fixture_digest must be a lowercase SHA-256")
    if identity.get("micro_profile", "full") not in {"smoke", "full"}:
        raise ValueError("micro_profile must be smoke or full")
    identity = dict(identity)
    identity.setdefault("micro_profile", "full")
    if out_dir.exists() and any(out_dir.iterdir()):
        raise FileExistsError(f"Refusing to replace a nonempty fixture directory: {out_dir}")
    publish_source = repo_root / "scripts/TestLoader/PublishSettings.xml"
    if not publish_source.is_file():
        raise FileNotFoundError("Tracked TestLoader PublishSettings.xml is required")
    manifest = json.loads((HERE / "cases.json").read_text(encoding="utf-8"))
    definitions = manifest["cases"]
    if len({row["case_id"] for row in definitions}) != len(definitions):
        raise ValueError("Duplicate micro case IDs")
    out_dir.mkdir(parents=True, exist_ok=True)
    library = out_dir / "LIBRARY"
    classes = out_dir / "classes/cfn503"
    library.mkdir()
    classes.mkdir(parents=True)
    source_hashes = {"scripts/TestLoader/PublishSettings.xml": digest(publish_source)}
    for source in sorted((HERE / "cfn503").glob("*.as")):
        content = source.read_bytes()
        if not content.startswith(b"\xef\xbb\xbf") or content[3:6] == b"\xef\xbb\xbf":
            raise ValueError(f"Invalid AS2 BOM: {source.name}")
        shutil.copyfile(source, classes / source.name)
        source_hashes[str(source.relative_to(HERE))] = digest(source)
    source_hashes["cases.json"] = digest(HERE / "cases.json")
    source_hashes["generate_micro.py"] = digest(Path(__file__))

    case_fields = ("experiment", "case_id", "variant", "requested_phase", "operation",
                   "initial_static", "control_role", "profile")
    lines = ["// Generated only from the tracked micro case manifest.",
             "class cfn503.Cases {", "    public static function get():Array {",
             "        var items:Array = [];"]
    for definition in definitions:
        members = [f"{key}:{json.dumps(definition[key], ensure_ascii=True)}" for key in case_fields]
        lines.append("        items.push({" + ",".join(members) + "});")
    lines.extend(["        return items;", "    }", "}", ""])
    (classes / "Cases.as").write_text("\n".join(lines), encoding="utf-8-sig")

    if sink_source is None and identity.get("sink_as_path"):
        sink_path = Path(identity["sink_as_path"]).resolve()
        sink_source = sink_path.read_text(encoding="utf-8-sig")
        source_hashes["external_sink_source"] = digest(sink_path)
    elif sink_source is not None:
        sink_source = sink_source.removeprefix("\ufeff")
        source_hashes["external_sink_source"] = hashlib.sha256(sink_source.encode("utf-8")).hexdigest()
    entry = ["stop();", "var cfn503Identity:Object = new Object();"]
    for key, value in sorted(identity.items()):
        if not isinstance(value, (str, int, float, bool, type(None))):
            raise ValueError(f"Only primitive identity fields are allowed: {key}")
        entry.append("cfn503Identity[" + json.dumps(key) + "] = " + json.dumps(value, ensure_ascii=True) + ";")
    entry.append("_root.cfn503Identity = cfn503Identity;")
    if sink_source:
        entry.extend(["// Begin generated in-memory evidence sink.", sink_source,
                      "// End generated evidence sink."])
    entry.append("cfn503.NativeSuite.run(cfn503Identity);")
    entry_source = "\n".join(entry) + "\n"
    (out_dir / "Entry.as").write_text(entry_source, encoding="utf-8-sig")

    symbols = {"CFN503Leaf": None, "CFN503PhaseDriver": None,
               "CFN503Timeline": True, "CFN503BlankFirst": False}
    document = ET.Element(tag("DOMDocument"), {
        "width": "128", "height": "48", "frameRate": "30", "backgroundColor": "#202020",
        "xflVersion": "2.2", "creatorInfo": "Adobe Flash Professional CS6",
        "platform": "Windows", "majorVersion": "12", "buildNumber": "481",
        "versionInfo": "Generated isolated CFN-503 research fixture for real CS6 compilation",
    })
    includes = node(document, "symbols")
    for name, initial in symbols.items():
        node(includes, "Include", href=name + ".xml")
        write_xml(symbol(name, initial), library / (name + ".xml"))
    timeline = node(node(document, "timelines"), "DOMTimeline", name="CFN503_micro")
    layer = node(node(timeline, "layers"), "DOMLayer", name="entry", color="#808080")
    frame = node(node(layer, "frames"), "DOMFrame", index=0, keyMode=9728)
    script(frame, entry_source)
    node(frame, "elements")
    write_xml(document, out_dir / "DOMDocument.xml")
    (out_dir / "Native503.xfl").write_text("PROXY-CS5", encoding="ascii")

    profile = ET.parse(publish_source)
    output_swf = out_dir / "Native503.swf"
    replacements = {
        "defaultNames": "0", "flashDefaultName": "0", "flashFileName": output_swf.as_posix(),
        "html": "0", "projectorWin": "0", "projectorMac": "0", "swc": "0",
        "Width": "128", "Height": "48", "OmitTraceActions": "0",
        "ActionScriptVersion": "2", "Version": "15", "UseNetwork": "1",
        "PackagePaths": (out_dir / "classes").as_posix() + ";",
    }
    for element in profile.iter():
        if element.tag in replacements:
            element.text = replacements[element.tag]
    profile.write(out_dir / "PublishSettings.xml", encoding="utf-8", xml_declaration=True)
    shutil.copyfile(HERE / "cases.json", out_dir / "cases.json")
    selected = [row["case_id"] for row in definitions
                if identity["micro_profile"] == "full" or row["profile"] == "smoke"]
    result = {
        "schema_version": 1, "identity": identity, "fixture_kind": "isolated_micro",
        "xfl": str(out_dir / "Native503.xfl"), "swf": str(output_swf),
        "cases": selected, "case_count": len(selected), "source_hashes": source_hashes,
        "generated_files": {str(path.relative_to(out_dir)): digest(path)
                            for path in sorted(out_dir.rglob("*")) if path.is_file()},
        "compiled": False, "native_executed": False,
        "production_contract_qualified": False,
    }
    (out_dir / "generation.json").write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo-root", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--identity", required=True, type=Path)
    args = parser.parse_args()
    result = generate_micro(args.repo_root, args.output,
                            json.loads(args.identity.read_text(encoding="utf-8-sig")))
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
