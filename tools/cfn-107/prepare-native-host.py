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

ROOT = Path(__file__).resolve().parents[2]
DEST = ROOT / "scripts/tmp-cfn107-gun-pose-host"
RECIPE = ROOT / "tools/cf6-scene-completion/build_actor_appearance_fixture.py"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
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
    inputs = dict(source_manifest["inputs"])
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
    mapped[DEST / "source-manifest.json"] = (
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n"
    ).encode("utf-8")
    for path, data in mapped.items():
        if args.check:
            if not path.exists() or path.read_bytes() != data:
                raise ValueError("stale CFN-107 scratch host: " + str(path))
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
    print(json.dumps({"host": DEST.relative_to(ROOT).as_posix(), "sourceFiles": len(mapped),
                      "check": args.check, "swfWritten": False}))


if __name__ == "__main__":
    main()
