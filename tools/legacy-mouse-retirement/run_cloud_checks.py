#!/usr/bin/env python3
"""Run the bounded #438 source/structure gates; never compile or run a SWF."""
from __future__ import annotations
import argparse
import datetime
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
BASE = "45dab34440d34a7e6b3aebd7f4ba86cc2d1d35d1"
HERE = "tools/legacy-mouse-retirement/"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", type=Path, default=ROOT / "tmp/reports/cfn438-cloud")
    parser.add_argument("--candidate-parent", default=BASE,
                        help="Base for the integrated source-only diff; frozen counterexamples are unchanged.")
    args = parser.parse_args()
    candidate_parent = subprocess.check_output(
        ["git", "rev-parse", "--verify", "--end-of-options", args.candidate_parent + "^{commit}"],
        cwd=ROOT, text=True).strip()
    subprocess.run(["git", "merge-base", "--is-ancestor", BASE, candidate_parent], cwd=ROOT, check=True)
    subprocess.run(["git", "merge-base", "--is-ancestor", candidate_parent, "HEAD"], cwd=ROOT, check=True)
    output = args.output_dir.resolve()
    output.mkdir(parents=True, exist_ok=True)
    env = dict(os.environ, PYTHONUTF8="1", PYTHONDONTWRITEBYTECODE="1")
    py = [sys.executable, "-B"]
    rows = []

    def run(name, command, expected_exit=0, expected_text=None):
        result = subprocess.run(command, cwd=ROOT, env=env, stdout=subprocess.PIPE,
                                stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace")
        data = result.stdout.replace(str(ROOT), "<repo>")
        # Keep stdout content; normalize transport paths and final line ending.
        if data:
            data = data.rstrip("\r\n") + "\n"
        log = output / (name + ".log")
        log.write_text(data, encoding="utf-8", newline="\n")
        passed = result.returncode == expected_exit and (expected_text is None or expected_text in data)
        row = {"name": name, "command": command, "exit_code": result.returncode,
               "expected_exit": expected_exit, "expected_text": expected_text,
               "status": "passed" if passed else "failed", "log": log.name,
               "log_sha256": hashlib.sha256(log.read_bytes()).hexdigest()}
        rows.append(row)
        print(name + ": " + row["status"], flush=True)

    run("asset-unit", py + [HERE + "test_assets.py"])
    run("generator-guard", py + [HERE + "test_generator_guard.py"])
    run("source-as2", ["node", HERE + "tests_as2.js"], expected_text='"passed":73,"failed":0')
    run("source-as2-baseline-counterexample", ["node", HERE + "tests_as2.js", "--ref", BASE],
        expected_exit=1, expected_text='"passed":54,"failed":19')
    run("frame-as2", ["node", HERE + "as2_frame_tests.js"], expected_text='"passed":49,"failed":0')
    run("frame-as2-baseline-counterexample", ["node", HERE + "as2_frame_tests.js", "--baseline"],
        expected_exit=1, expected_text='"passed":19,"failed":30')
    run("frame-candidate-identity", py + [HERE + "as2_frame_rules.py", "--verify-candidate"])
    run("existing-door-input", ["node", "tools/test-battle-door-input.js"])
    run("existing-resource-transfer", ["node", "tools/resource-transfer/run-source-tests.js"])
    run("native-fixture-structure", py + [HERE + "native-fixture/build_fixture.py", "--check"])
    run("asset-frozen-replay", py + [HERE + "retire_assets.py", "--inventory",
        HERE + "inventories/asset-inventory.json.gz", "--verify-base", BASE,
        "--output", str(output / "asset-replay.json")])
    run("generator-determinism", py + [HERE + "verify_generators.py"])
    for script in ("swf-closure-reachability", "swf-closure-source-less", "swf-closure"):
        run(script, py + ["docs/reports/CFN-438/" + script + ".py", "--check"])
    run("asloader-generate", py + ["tools/build-asloader-modules.py"])
    run("asloader-check", py + ["tools/build-asloader-modules.py", "--check"])
    run("asloader-projects", py + ["tools/build-asloader-modules.py", "--check-projects"])
    run("diff-whitespace", ["git", "diff", "--check", candidate_parent])

    changed = subprocess.check_output(["git", "diff", "--name-only", "-z", candidate_parent], cwd=ROOT).decode().split("\0")
    added = subprocess.check_output(["git", "ls-files", "--others", "--exclude-standard", "-z"], cwd=ROOT).decode().split("\0")
    changed = sorted(set(changed + added) - {""})
    as_files = [p for p in changed if p.endswith(".as")]
    bom_failures = [p for p in as_files if not (ROOT / p).read_bytes().startswith(b"\xef\xbb\xbf")]
    protected = ("PickUpManager.as", "SceneInteractionManager.as", "BoxInteractionArbiter.as",
                 "PlayerAssetTransaction.as", "NativeMenuBridge.as", "DepthManager.as", "PauseManager.as",
                 "ServerManager.as")
    scope_failures = [p for p in changed if p.endswith(".swf") or p.startswith("launcher/")
                      or any(p.endswith("/" + name) for name in protected)]
    manifest = json.loads((ROOT / HERE / "inventories/asset-mutations.json").read_text(encoding="utf-8"))
    expected_assets = {f["path"] for f in manifest["files"]}
    actual_assets = {p for p in changed if p.startswith("flashswf/")}
    scope_failures.extend(sorted(expected_assets ^ actual_assets))
    identity = {"name": "source-boundaries", "status": "passed" if not bom_failures and not scope_failures else "failed",
                "changed_as_files_with_BOM": as_files, "BOM_failures": bom_failures,
                "reviewed_asset_files": len(expected_assets), "changed_asset_files": len(actual_assets),
                "protected_path_changes": scope_failures, "swf_written": False,
                "boundary": "No .swf, Host source or listed pickup/transaction/input-owner implementation changed."}
    rows.append(identity)
    report = {"schema": "cfn438.cloud-checks.v1", "baseline": BASE, "candidate_parent": candidate_parent,
              "worktree_head": subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip(),
              "observed_utc": datetime.datetime.now(datetime.timezone.utc).isoformat(),
              "evidence_level": "source_and_cloud_execution", "native_compiled": False,
              "native_executed": False, "e2e_verified": False, "promoted": False,
              "cases": rows, "passed": sum(r["status"] == "passed" for r in rows),
              "failed": sum(r["status"] != "passed" for r in rows)}
    (output / "results.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"passed": report["passed"], "failed": report["failed"], "output": str(output)}, ensure_ascii=False))
    return int(report["failed"] != 0)


if __name__ == "__main__":
    raise SystemExit(main())
