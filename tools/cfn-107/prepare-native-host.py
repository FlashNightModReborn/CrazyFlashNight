"""Materialize the existing native RSL host recipe into this suite's scratch tree.

The frozen CF6 fixture predates changes to its copied scope-mask shape. Reusing
the recipe avoids updating that unrelated tracked fixture or compiling stale
copied source. This adapter never compiles or writes a SWF.
"""
from pathlib import Path
import argparse
import hashlib
import importlib.util
import json
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parents[2]
DEST = ROOT / "scripts/tmp-cfn107-gun-pose-host"
RECIPE = ROOT / "tools/cf6-scene-completion/build_actor_appearance_fixture.py"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--gun-batch32", action="store_true", help="Include the batch-only equipment RSLs and pixel fixture")
    parser.add_argument("--series", action="store_true", help="Also exercise the static GunSeries skins")
    parser.add_argument("--extended", action="store_true", help="All unambiguous static equipment libraries")
    args = parser.parse_args()
    args.series = args.series or args.extended
    args.gun_batch32 = args.gun_batch32 or args.series
    spec = importlib.util.spec_from_file_location("cfn107_native_host_recipe", RECIPE)
    recipe = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(recipe)
    outputs, source_manifest = recipe.build()
    mapped = {DEST / path.relative_to(recipe.DEST): data for path, data in outputs.items()}
    # Match run-shoot-reload-timeline-tests.ps1. CS6 resolves ../macros from
    # the XFL directory. Keep the SWF in the repository root for the two RSLs.
    def replace(name, old, new):
        key = DEST / name
        if mapped[key].count(old.encode()) != 1:
            raise ValueError(f"unexpected {name} setting: {old}")
        mapped[key] = mapped[key].replace(old.encode(), new.encode())

    replace("DOMDocument.xml", "../scripts/TestLoader.as", "../TestLoader.as")
    for old, new in (
        ("<PackagePaths>scripts/类定义;scripts;</PackagePaths>", "<PackagePaths>类定义;</PackagePaths>"),
        ("<defaultNames>1</defaultNames>", "<defaultNames>0</defaultNames>"),
        ("<flashDefaultName>1</flashDefaultName>", "<flashDefaultName>0</flashDefaultName>"),
        ("<flashFileName>Cf6ActorAppearanceNativeHost.swf</flashFileName>",
         "<flashFileName>../Cf6ActorAppearanceNativeHost.swf</flashFileName>"),
    ):
        replace("PublishSettings.xml", old, new)
    # Exercise the exact cowboy library and exported revolver skins in CS6.
    template = mapped[DEST / "LIBRARY/Import1.xml"].decode("utf-8")
    libraries = [(2, "素材库-牛仔支线"), (3, "公共素材位0")]
    if args.gun_batch32:
        libraries.extend([(4, "原体融合生物"), (5, "3XD的素材")])
    if args.series:
        libraries.append((6, "偷吃屑鱼坟头贡品"))
    paths = [(index, f"flashswf/arts/new/{name}.swf", name) for index, name in libraries]
    if args.gun_batch32:
        probe_script = ROOT / "tools/gun-performance/build-pixel-probes.py"
        spec = importlib.util.spec_from_file_location("gun_batch_pixel_probes", probe_script)
        probes = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(probes)
        if args.extended:
            for path, linkage in probes.EXTENDED_LIBRARIES.items():
                paths.append((len(paths) + 2, path, linkage))
    for index, path, linkage in paths:
        name = f"Import{index}"
        xml = (template.replace("Import1", name).replace("加载MC库0", escape(linkage))
               .replace("6af00000-16400002", f"6af00000-{0x16400001+index:08x}")
               .replace("flashswf/arts/things.swf", escape(path)))
        if escape(linkage) not in xml or escape(path) not in xml:
            raise ValueError("Native equipment RSL template changed")
        mapped[DEST / "LIBRARY" / (name+".xml")] = xml.encode("utf-8")
        replace("DOMDocument.xml", "</symbols>", f'<Include href="{name}.xml" loadImmediate="false" /></symbols>')
        marker = 'name="__appearanceEquipmentRsl" />'
        prefix = "__cowboyRsl" if index <= 3 else "__gunBatchRsl"
        replace("DOMDocument.xml", marker, marker+f'<DOMSymbolInstance libraryItemName="{name}" name="{prefix}{index}" />')
    inputs = dict(source_manifest["inputs"])
    if args.gun_batch32:
        runner, probe_inputs, counts = probes.build(ROOT, series=args.series, extended=args.extended)
        inputs.update(probe_inputs)
        inputs[probe_script.relative_to(ROOT).as_posix()] = hashlib.sha256(probe_script.read_bytes()).hexdigest()
        mapped[DEST / "GunPartPixels.as.template"] = runner
    adapter = Path(__file__).resolve()
    inputs[adapter.relative_to(ROOT).as_posix()] = hashlib.sha256(adapter.read_bytes()).hexdigest()
    manifest = {
        "schema": "cfn107-native-host.v1",
        "recipe": RECIPE.relative_to(ROOT).as_posix(),
        "inputs": inputs,
        "limits": "Source preparation only; actual RSL SWFs, CS6 and FP20 remain separate native gates.",
        "outputs": {
            path.relative_to(ROOT).as_posix(): {
                "sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data)
            } for path, data in mapped.items()
        },
    }
    if args.gun_batch32:
        manifest["gunBatch32"] = counts
    mapped[DEST / "source-manifest.json"] = (
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n"
    ).encode("utf-8")
    for path, data in mapped.items():
        if args.check:
            if not path.exists() or path.read_bytes() != data:
                raise ValueError("stale CFN-107 scratch host: " + str(path))
        elif not path.exists() or path.read_bytes() != data:
            # A clean owned CS6 host may still have the exact XFL open on a rerun.
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
    print(json.dumps({"host": DEST.relative_to(ROOT).as_posix(), "sourceFiles": len(mapped),
                      "check": args.check, "swfWritten": False}))


if __name__ == "__main__":
    main()
