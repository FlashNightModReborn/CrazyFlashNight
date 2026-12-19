#!/usr/bin/env python3
"""Run #499 focused cloud evidence against production code; never publish or touch player SOL.

Requires Node >=24, Python, .NET 10, and the two recorded Git baseline objects.
AS2 source execution is explicitly not AVM1/CS6 or persistence evidence.
"""
from __future__ import annotations
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[2]
BASE = "035a76f1eab3644a5ba6d23597b2da831c4aff5d"
GROWTH_BASE = "9ea2a04af6b508eedc337e793954f28b1d137cc8"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "tmp/cfn499-cloud")
    args = parser.parse_args()
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    node = shutil.which("node")
    dotnet = os.environ.get("CF7_DOTNET_EXE") or shutil.which("dotnet")
    if not node or not dotnet:
        parser.error("Node >=24 and .NET 10 are required; no skipped portable/PE tests can count as pass")
    for oid in (BASE, GROWTH_BASE):
        subprocess.run(["git", "cat-file", "-e", oid + "^{commit}"], cwd=ROOT, check=True)
    env = {**os.environ, "PYTHONUTF8": "1", "CF7_DOTNET_EXE": dotnet,
           "DOTNET_CLI_TELEMETRY_OPTOUT": "1"}
    checks = []

    def run(name: str, command: list[str], timeout: int = 420) -> None:
        print("RUN " + name, flush=True)
        start = time.monotonic()
        log = output / (name + ".log")
        error = None
        with log.open("wb") as stream:
            try:
                result = subprocess.run(command, cwd=ROOT, env=env, stdout=stream,
                                        stderr=subprocess.STDOUT, timeout=timeout)
                code = result.returncode
            except subprocess.TimeoutExpired:
                code, error = 124, "timeout"
        checks.append({"name": name, "command": command, "exitCode": code,
                       "status": "passed" if code == 0 else "failed", "error": error,
                       "seconds": round(time.monotonic() - start, 3), "log": log.name,
                       "logSha256": hashlib.sha256(log.read_bytes()).hexdigest()})
        print(f"END {name}: {code}", flush=True)

    run("schema", [node, "tools/generate-settings-authority-schema.js", "--check"])
    run("contract-generation", [node, "tools/cfn499/test-contract-generation.js"])
    run("protocol-source", [node, "tools/cfn499/test-settings-protocol.js", "--json", str(output / "protocol-source.json")])
    run("read-counterexamples", [node, "tools/cfn499/read-semantics-counterexamples.js", "--baseline", BASE])
    run("settings-web", [node, "tools/run-settings-panel-harness.js"])
    run("quota-web", [node, "tools/test-flash-storage-ui.js"])
    for name in ("Quota", "Semantics"):
        run(name.lower() + "-portable", [dotnet, "test", f"tools/cfn499/{name}.Portable/{name}.Portable.csproj",
            "-p:RestoreLockedMode=true", "--logger", "console;verbosity=minimal"])
    for name in ("asloader_settings_compat", "publish_asloader_incremental"):
        run(name, [sys.executable, "-m", "unittest", "discover", "-s", "tools", "-p", f"test_{name}.py"])
    for name in ("save-conservation", "settings-contract"):
        run("488-" + name, [node, f"tools/cfn488/{name}.js", "--json", str(output / (name + ".json"))])
    run("panel-contract-tests", [node, "tools/test-panel-contracts.js"])
    run("kshop-recovery", [node, "tools/test-kshop-recovery.js"])
    run("diff-check", ["git", "diff", "--check", BASE])
    # Verify precisely the touched AS2 sources, including newly tracked test fixtures.
    changed = subprocess.check_output(["git", "diff", "--name-only", "-z", BASE], cwd=ROOT).decode().split("\0")
    changed += subprocess.check_output(["git", "ls-files", "--others", "--exclude-standard", "-z"], cwd=ROOT).decode().split("\0")
    bad_bom = []
    for name in sorted(set(changed)):
        file = ROOT / name
        if name.endswith(".as") and file.is_file():
            data = file.read_bytes()
            if not data.startswith(b"\xef\xbb\xbf") or data.startswith(b"\xef\xbb\xbf\xef\xbb\xbf"):
                bad_bom.append(name)
    checks.append({"name": "changed-as2-single-bom", "status": "failed" if bad_bom else "passed", "badFiles": bad_bom})
    passed = all(x["status"] == "passed" for x in checks)
    receipt = {"schema": "cfn499.cloud.v1", "baseline": BASE, "growthRegressionBaseline": GROWTH_BASE,
               "candidateChecksPassed": passed, "checks": checks,
               "notProven": ["CS6/AVM1", "WebView2/native socket lifecycle", "Windows file sharing",
                             "real SOL restart durability", "compiled candidate compatibility", "promotion"]}
    (output / "receipt.json").write_text(json.dumps(receipt, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{'PASS' if passed else 'FAIL'} {len(checks)} focused gates; receipt={output / 'receipt.json'}")
    return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
