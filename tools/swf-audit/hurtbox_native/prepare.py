#!/usr/bin/env python3
"""Prepare isolated CFN-514 native E01/E02 source. Never compiles or writes SWF."""
from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess
import xml.etree.ElementTree as ET
from xml.sax.saxutils import escape

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
NS = "http://ns.adobe.com/xfl/2008/"
STATES = ("normal", "mirror", "restore", "thrown", "exitThrown", "missingMan", "replacement", "restoreReplacement")
VARIANTS = ("legacy", "retired", "scoped", "zeroDiagnostic")
MATRICES = ((1, 1), (-1, 1), (1, -1), (-1, -1))


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def load_recipe(repo: Path):
    path = repo / "tools/legacy-mouse-retirement/native-fixture/build_fixture.py"
    spec = importlib.util.spec_from_file_location("cfn514_xfl_recipe", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module, path


def build(repo: Path, out: Path, run_id: str, port: int) -> dict[str, bytes]:
    if not re.fullmatch(r"[a-zA-Z0-9-]{1,64}", run_id):
        raise ValueError("run-id must be 1..64 ASCII letters/digits/hyphens")
    if not 1024 <= port <= 65535:
        raise ValueError("collector port must be 1024..65535")
    recipe, recipe_path = load_recipe(repo)
    q = lambda name: "{" + NS + "}" + name
    files: dict[str, str] = {}

    def frame(index, elements="", script="", duration=1, label=None):
        result = recipe.frame(index, elements, script)
        attrs = f' duration="{duration}"'
        if label:
            attrs += f' name="{label}" labelType="name"'
        return result.replace(' keyMode="9728"', attrs + ' keyMode="9728"', 1)

    def instance(symbol, name, matrix="", script=""):
        result = recipe.instance(symbol, name)
        result = result.replace('<Matrix tx="0" ty="0"/>', "<Matrix " + matrix + "/>")
        if symbol == "HurtArea":
            extra = ' '.join(f'{key}="{escape(value)}"' for key, value in sorted(production_area.attrib.items())
                             if key not in ("name", "libraryItemName"))
            result = result.replace('name="area"', 'name="area" ' + extra, 1)
        if script:
            result = result.replace("</DOMSymbolInstance>", "<Actionscript><script><![CDATA[" + script + "]]></script></Actionscript></DOMSymbolInstance>")
        return result

    def symbol(name, layers, export=False):
        extra = f' linkageExportForAS="true" linkageIdentifier="{name}" linkageExportInFirstFrame="true"' if export else ""
        item_index = ("Man", "ManReplacement", *("Unit_" + v for v in VARIANTS)).index(name) + 1
        return (f'<DOMSymbolItem xmlns="{NS}" name="{name}" itemID="51400000-{item_index:08x}"{extra}><timeline><DOMTimeline name="{name}">'
                f'<layers>{layers}</layers></DOMTimeline></timeline></DOMSymbolItem>\n')

    def layer(name, frames):
        return f'<DOMLayer name="{name}"><frames>{frames}</frames></DOMLayer>'

    # Preserve the actual transparent Graphic -> MovieClip chain and put its
    # nonuniform scale on area itself, exactly as in the production unit.
    library = repo / "flashswf/arts/things5/LIBRARY"
    shape_path, area_path, unit_path = (library / name for name in ("Symbol 22.xml", "Symbol 48.xml", "敌人-方舟兽王虎.xml"))
    shape_source = shape_path.read_text(encoding="utf-8-sig")
    area_source = area_path.read_text(encoding="utf-8-sig")
    unit_xml = ET.fromstring(unit_path.read_bytes())
    production_area = next(x for x in unit_xml.iter(q("DOMSymbolInstance")) if x.get("name") == "area")
    scale_node = production_area.find(q("matrix") + "/" + q("Matrix"))
    area_matrix = ' '.join(f'{key}="{escape(value)}"' for key, value in sorted(scale_node.attrib.items()))
    if scale_node.get("a") != "2.11715698242188" or scale_node.get("d") != "5.48651123046875":
        raise ValueError("tiger source scale changed; review E02 fixture instead of silently changing the oracle")
    shape_xml = ET.fromstring(shape_source)
    if any(x.get("alpha") != "0" for x in shape_xml.iter(q("SolidColor"))):
        raise ValueError("tiger source transparency changed")
    files["LIBRARY/HurtShape.xml"] = shape_source.replace("Symbol 22", "HurtShape")
    files["LIBRARY/HurtArea.xml"] = area_source.replace("Symbol 48", "HurtArea").replace("Symbol 22", "HurtShape")
    visible = recipe.shape(-250, -468, 250, 32, "#FFAA22", "0.6")
    for name in ("Man", "ManReplacement"):
        files[f"LIBRARY/{name}.xml"] = symbol(name, layer("geometry", frame(0, visible)), True)

    load_id = 'onClipEvent(load) { this.__hbId = _root.hbNewId(); }'
    sync = ('onClipEvent(enterFrame) {\n'
            '    _root.hbClipSample(_parent, "clip-before");\n'
            '    this._rotation = _parent.man._rotation;\n'
            '    _root.hbClipSample(_parent, "clip-after");\n'
            '}')
    zero = sync.replace('this._rotation = _parent.man._rotation;', 'this._rotation = 0;')
    for variant in VARIANTS:
        actions = "".join(frame(i, script='stop();\n_root.hbTimeline(this);', label=name) for i, name in enumerate(STATES))
        man_frames = []
        for i, state in enumerate(STATES):
            matrix = 'tx="88.6" ty="-170.1"'
            if state in ("mirror", "replacement"):
                matrix += ' a="-1"'
            elif state == "thrown":
                matrix += ' a="0.866025403784" b="0.5" c="-0.5" d="0.866025403784"'
            elements = "" if state == "missingMan" else instance("ManReplacement" if state == "replacement" else "Man", "man", matrix, load_id)
            man_frames.append(frame(i, elements))
        if variant == "scoped":
            area_frames = (frame(0, instance("HurtArea", "area", area_matrix, load_id), duration=3)
                           + frame(3, instance("HurtArea", "area", area_matrix, load_id + "\n" + sync))
                           + frame(4, instance("HurtArea", "area", area_matrix, load_id), duration=4))
        else:
            script = load_id + ("\n" + sync if variant == "legacy" else "\n" + zero if variant == "zeroDiagnostic" else "")
            area_frames = frame(0, instance("HurtArea", "area", area_matrix, script), duration=8)
        name = "Unit_" + variant
        files[f"LIBRARY/{name}.xml"] = symbol(name, layer("actions", actions) + layer("area", area_frames)
                                                       + layer("man", "".join(man_frames)), True)

    direct = "".join(instance("Man", "e01_" + str(i), f'a="{a}" d="{d}"') for i, (a, d) in enumerate(MATRICES))
    template = recipe.generated()
    prefix = template["DOMDocument.xml"].split("<symbols>", 1)[0]
    includes = "".join(f'<Include href="{name.removeprefix("LIBRARY/")}"/>' for name in sorted(files))
    files["DOMDocument.xml"] = (prefix + "<symbols>" + includes + '</symbols><timelines><DOMTimeline name="HurtboxOracle"><layers>'
        + layer("actions", frame(0, script='#include "Probe.as"')) + layer("E01 timeline placements", frame(0, direct))
        + '</layers></DOMTimeline></timelines></DOMDocument>\n')
    files["HurtboxOracle.xfl"] = "PROXY-CS5"
    # Package paths are relative to this XFL document, not to the shell CWD.
    classpath = os.path.relpath(repo / "scripts/类定义", out / "movie").replace(os.sep, "/")
    settings = template["PublishSettings.xml"].replace("NativeButtonOracle.swf", "HurtboxOracle.swf")
    settings = settings.replace("<PackagePaths>.</PackagePaths>", "<PackagePaths>. ;" + escape(classpath) + ";</PackagePaths>")
    settings = settings.replace(". ;", ".;").replace("<UseNetwork>0</UseNetwork>", "<UseNetwork>1</UseNetwork>")
    files["PublishSettings.xml"] = settings
    output = {"movie/" + name: text.encode("utf-8") for name, text in files.items()}
    probe = (HERE / "Probe.as").read_text(encoding="utf-8-sig")
    probe = probe.replace("__RUN_ID__", run_id).replace("__PORT__", str(port))
    output["movie/Probe.as"] = probe.encode("utf-8-sig")
    # Actual AABBCollider -> ChainGroup compile closure uses ../macros includes.
    # Copy only macro sources beside movie/, leaving the production tree untouched.
    macros = sorted((repo / "scripts/macros").rglob("*.as"))
    if not macros:
        raise ValueError("scripts/macros source bytes are required for native preparation")
    for macro in macros:
        output["macros/" + macro.relative_to(repo / "scripts/macros").as_posix()] = macro.read_bytes()
    for name, data in output.items():
        if name.endswith(".xml"):
            ET.fromstring(data)
    doc = ET.fromstring(output["movie/DOMDocument.xml"])
    assert len(list(doc.iter(q("Include")))) == 8
    assert len(list(doc.iter(q("DOMSymbolInstance")))) == 4
    # Hash the available classpath as a conservative compiler input superset;
    # source HEAD alone would not bind uncommitted native-test dependencies.
    class_sources = sorted((repo / "scripts/类定义").rglob("*.as"))
    inputs = [recipe_path, shape_path, area_path, unit_path] + macros + class_sources
    tool_inputs = [HERE / "prepare.py", HERE / "Probe.as"]
    try:
        commit = subprocess.check_output(["git", "-C", str(repo), "rev-parse", "HEAD"], text=True).strip()
        tree = subprocess.check_output(["git", "-C", str(repo), "rev-parse", "HEAD^{tree}"], text=True).strip()
    except (subprocess.CalledProcessError, OSError):
        commit, tree = None, None
    manifest = {
        "schema": "cfn514-native-source.v1", "run_id": run_id, "commit": commit, "tree": tree,
        "native_status": "NOT_RUN", "swf_written": False,
        "collector": {"host": "127.0.0.1", "port": port},
        "states": list(STATES), "variants": list(VARIANTS),
        "input_sha256": {p.relative_to(repo).as_posix(): sha(p.read_bytes()) for p in inputs},
        "tool_root": str(HERE), "tool_input_sha256": {p.name: sha(p.read_bytes()) for p in tool_inputs},
        "output_sha256": {name: sha(data) for name, data in sorted(output.items())},
        "limits": "Source/XFL structure only. CS6 compilation and actual FP20 observations are separate gates. E03 required.",
    }
    output["source-manifest.json"] = (json.dumps(manifest, ensure_ascii=False, indent=2, sort_keys=True) + "\n").encode("utf-8")
    return output


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, default=REPO)
    parser.add_argument("--out", type=Path)
    parser.add_argument("--run-id", required=True)
    parser.add_argument("--port", type=int, default=25140)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    repo = args.repo.resolve()
    out = (args.out or repo / "tmp/cfn514-native" / args.run_id).resolve()
    if out == repo or (repo in out.parents and (repo / "tmp") not in out.parents):
        parser.error("output must be outside the repository or under repository tmp/")
    for name, data in build(repo, out, args.run_id, args.port).items():
        path = out / name
        if args.check:
            if not path.is_file() or path.read_bytes() != data:
                raise SystemExit("STALE native source: " + str(path))
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
    print(json.dumps({"source": str(out), "check": args.check, "compiled": False, "executed": False}))


if __name__ == "__main__":
    main()
