"""Rebuild #438's two affected producers in memory/temporary directories.

The optional manifest refresh is limited to the reviewed Manman change. It
requires every regenerated symbol and project file to equal the candidate;
it cannot bless arbitrary authored drift by copying current hashes.
"""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[2]
BASE = "45dab34440d34a7e6b3aebd7f4ba86cc2d1d35d1"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def load(name, relative):
    spec = importlib.util.spec_from_file_location(name, ROOT / relative)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def verify(refresh=False):
    t = load("cfn438_t600", "tools/t600-assets/build.py")
    generated = t.build()
    for relative, data in generated.items():
        actual = (t.OWNER / relative).read_bytes()
        if relative.suffix in (".xml", ".xfl"):
            actual, data = actual.replace(b"\r\n", b"\n"), data.replace(b"\r\n", b"\n")
        if actual != data:
            raise ValueError("T600 generation mismatch: " + str(relative))
    orphan = set((t.OWNER / "LIBRARY").rglob("*.xml")) - {t.OWNER / p for p in generated}
    if orphan:
        raise ValueError("T600 has unowned library outputs")
    result = {"baseline": BASE, "native_execution": False,
              "t600": {"files_rebuilt_and_matched": len(generated), "written_production_files": 0}}

    m = load("cfn438_manman", "tools/cf6-manman-assets/build.py")
    actual_owner = m.OWNER
    manifest_path = m.HERE / "native-manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    symbols, root_name, donor = m.build_symbols()
    # R2 has no art overlay. Resolve the R4 module against this exact local
    # producer and preserve the byte-for-byte workspace check below.
    if "artInput" in manifest or "artInputs" in manifest:
        previous = sys.modules.get("build")
        sys.modules["build"] = m
        try:
            art = load("cfn438_manman_r4", "tools/cf6-manman-assets/art_r4.py")
        finally:
            if previous is None:
                del sys.modules["build"]
            else:
                sys.modules["build"] = previous
        if (manifest.get("artInput") != art.ART.relative_to(ROOT).as_posix()
                or manifest.get("artInputs") != art.art_inputs()):
            raise ValueError("Manman R4 drawing source mismatch")
        symbols = {k: v for k, v in symbols.items() if not k.startswith(art.PARTS)}
        symbols.update(art.drawings())
    audio = m.audio.apply(symbols, actual_owner, m.native.make_sparse_layer)
    with tempfile.TemporaryDirectory(prefix="cfn438-manman-") as temporary:
        m.OWNER = Path(temporary) / m.ANCHOR
        try:
            m.write_workspace(symbols, root_name)
            produced = sorted(p.relative_to(m.OWNER) for p in m.OWNER.rglob("*") if p.is_file())
            for relative in produced:
                if (m.OWNER / relative).read_bytes() != (actual_owner / relative).read_bytes():
                    raise ValueError("Manman byte-exact generation mismatch: " + str(relative))
            expected_library = {p for p in produced if p.parts[0] == "LIBRARY"}
            actual_library = {p.relative_to(actual_owner) for p in (actual_owner / "LIBRARY").rglob("*") if p.is_file()}
            if expected_library != actual_library:
                raise ValueError("Manman library membership differs from regenerated source")
        finally:
            m.OWNER = actual_owner
    old_inputs = {row["path"]: row["sha256"] for row in manifest["buildInputs"]}
    inputs = m.build_inputs()
    changed_inputs = [row["path"] for row in inputs if old_inputs.get(row["path"]) != row["sha256"]]
    changed_outputs = [row["path"] for row in manifest["outputs"]
                       if m.sha(actual_owner / row["path"]) != row["sha256"]]
    if refresh:
        allowed = {"tools/cf6-manman-assets/build.py", "scripts/tools/xfl/legacy_mouse.py",
                   "tools/cf6-zombie-assets/build.py"}
        if not set(changed_inputs) <= allowed or not set(changed_outputs) <= {"LIBRARY/Codex/蛮蛮/敌人-CF6蛮蛮.xml"}:
            raise ValueError("Manifest change exceeds #438 reviewed closure")
        # The shared generator had an older receipt on main; it is not changed
        # by this task. Only a full byte-exact regeneration may reconcile it.
        shared = "tools/cf6-zombie-assets/build.py"
        frozen = subprocess.check_output(["git", "show", BASE + ":" + shared], cwd=ROOT)
        if (ROOT / shared).read_bytes() != frozen:
            raise ValueError("Shared generator changed outside the reviewed task")
        mutations = json.loads((ROOT / "tools/legacy-mouse-retirement/inventories/asset-mutations.json").read_text(encoding="utf-8"))
        expected = next(row for row in mutations["files"] if row["path"] == m.DONOR.relative_to(ROOT).as_posix())
        if m.sha(m.DONOR) != expected["after_sha256"]:
            raise ValueError("Donor does not match reviewed asset mutation")
        manifest["buildInputs"] = inputs
        manifest["donor"]["sha256"] = m.sha(m.DONOR)
        manifest["donor"]["members"] = donor
        for row in manifest["outputs"]:
            row["sha256"] = m.sha(actual_owner / row["path"])
            row["bytes"] = (actual_owner / row["path"]).stat().st_size
        manifest["audio"] = audio
        manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    m.check()
    result["manman"] = {"files_rebuilt_and_byte_matched": len(produced),
                        "symbol_outputs": len(expected_library), "donor_members": len(donor),
                        "written_production_art_files": 0, "manifest_refreshed": refresh,
                        "changed_receipt_inputs": changed_inputs,
                        "changed_receipt_outputs": changed_outputs,
                        "manifest_sha256": digest(manifest_path.read_bytes())}
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--refresh-reviewed-manifest", action="store_true")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    result = verify(args.refresh_reviewed_manifest)
    text = json.dumps(result, ensure_ascii=False, indent=2) + "\n"
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(text, encoding="utf-8")
    print(text, end="")
