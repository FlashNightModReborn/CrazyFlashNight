#!/usr/bin/env python3
"""Run #488 cloud evidence; never launches Flash, touches player saves, or publishes.

Requires a text-complete checkout, Node >=24 (production TS type erasure), Python,
and the frozen baseline Git object. Outputs stay under ignored tmp/ by default.
Known failing gates are executed and classified against the frozen baseline;
classification success does not relabel the underlying gates as passed.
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

BASE = "9ea2a04af6b508eedc337e793954f28b1d137cc8"
REPO = Path(__file__).resolve().parents[2]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=REPO / "tmp/cfn488-cloud")
    args = parser.parse_args()
    out = args.output.resolve()
    out.mkdir(parents=True, exist_ok=True)
    node = shutil.which("node")
    if not node:
        raise SystemExit("Node >=24 required")
    commands: list[dict] = []

    def git(*arguments: str) -> str:
        return subprocess.check_output(["git", *arguments], cwd=REPO).decode("utf-8").strip()

    def digest(path: Path) -> str:
        return hashlib.sha256(path.read_bytes()).hexdigest()

    def read(name: str) -> dict:
        return json.loads((out / name).read_text(encoding="utf-8"))

    def run(name: str, command: list[str], timeout: int = 420) -> None:
        started = time.monotonic()
        log = out / (name + ".log")
        print("RUN " + name, flush=True)
        with log.open("wb") as handle:
            try:
                result = subprocess.run(command, cwd=REPO, stdout=handle,
                                        stderr=subprocess.STDOUT, timeout=timeout,
                                        env={**os.environ, "PYTHONUTF8": "1"})
                code, error = result.returncode, None
            except subprocess.TimeoutExpired:
                code, error = 124, "timeout"
        commands.append({"name": name, "command": command, "exitCode": code,
                         "status": "passed" if code == 0 else "failed", "error": error,
                         "elapsedSeconds": round(time.monotonic() - started, 3),
                         "log": log.name, "logSha256": digest(log)})
        print(f"END {name}: {code}", flush=True)

    def js(name: str, script: str, *extra: str, timeout: int = 420) -> None:
        run(name, [node, script, *extra], timeout)

    for suite in ["save-conservation", "repair-conservation", "growth-lifecycle",
                  "skill-sp-conservation", "settings-contract"]:
        js(suite, f"tools/cfn488/{suite}.js", "--json", str(out / (suite + ".json")))
    js("balance-probe", "tools/cfn488/balance-probe.js", "--output", str(out / "balance-probe.json"))
    js("settings-schema", "tools/generate-settings-authority-schema.js", "--check")
    js("settings-runtime", "tools/run-settings-panel-harness.js")
    # Generates source mirrors/intrinsics only; no SWF compiler or runtime publication.
    run("module-generate", [sys.executable, "tools/build-asloader-modules.py"])
    run("module-check", [sys.executable, "tools/build-asloader-modules.py", "--check"])
    run("module-api-tests", [sys.executable, "tools/test_asloader_module_api.py"])
    js("boot-assembly", "tools/assemble-collapsed-frame.js", "--check")
    js("bom", "tools/check-bom.js", "--module-scope")
    js("resource-ready", "tools/resource-transfer/test-scene-ready.js", "--output=" + str(out / "resource-ready.json"))
    js("resource-failure", "tools/resource-transfer/test-scene-failure.js")
    js("initial-ready", "tools/player-stat-refresh/test-initial-ready.js")
    js("clean-unblock", "tools/player-stat-refresh/test-clean-unblock.js")
    js("write-checker-tests", "tools/player-stat-refresh/test-check-writes.js")
    js("write-owners", "tools/player-stat-refresh/check-writes.js", "--base", BASE,
       "--output", str(out / "write-owners.json"))
    js("stage-entry", "tools/test-scene-transition-stage-entry.js")
    js("legacy-ui-reachability", "tools/audit-main-legacy-ui-reachability.js", "--source-only", "--json")
    js("documentation", "tools/validate-doc-governance.js")
    # Includes exact baseline/current failing gates and actual Web contract tests.
    js("existing-gate-classification", "tools/cfn488/regression-evidence.js",
       "--output-dir", str(out / "regression"), timeout=900)
    run("full-growth-inventory", [sys.executable, "tools/cfn488/audit-growth.py",
                                "--output", str(out / "growth-inventory.json")], timeout=2100)
    run("diff-check", ["git", "diff", "--check", BASE])

    checks = []
    # The active-memory dead link exists byte-for-byte in the frozen baseline.
    # Preserve the full failing gate result; classify only this exact diagnostic.
    doc_debt = None
    doc_command = next(x for x in commands if x["name"] == "documentation")
    doc_log = (out / doc_command["log"]).read_text(encoding="utf-8")
    expected_doc_error = " - broken local markdown link: aigis-amon-dot-unpack.md [.workbuddy/memory/MEMORY.md:20]"
    doc_errors = [line for line in doc_log.splitlines() if line.startswith(" - ")]
    if doc_command["exitCode"] == 1 and doc_errors == [expected_doc_error]:
        memory = ".workbuddy/memory/MEMORY.md"
        checker = "tools/validate-doc-governance.js"
        frozen_memory = subprocess.check_output(["git", "show", BASE + ":" + memory], cwd=REPO)
        frozen_checker = subprocess.check_output(["git", "show", BASE + ":" + checker], cwd=REPO)
        absent = subprocess.run(["git", "cat-file", "-e", BASE + ":.workbuddy/memory/aigis-amon-dot-unpack.md"],
                                cwd=REPO, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode != 0
        def matches_frozen_text(path, frozen):
            raw = (REPO / path).read_bytes()
            return raw == frozen or raw.replace(b"\r\n", b"\n") == frozen
        if matches_frozen_text(memory, frozen_memory) and matches_frozen_text(checker, frozen_checker) and absent:
            doc_command["status"] = "pre_existing_failure"
            doc_debt = {"status": "pre_existing_active_memory_dead_link", "currentExit": 1,
                        "diagnostic": expected_doc_error.strip(), "baselineCommit": BASE,
                        "evidenceKind": "unchanged_checker_and_memory_text_lf_plus_missing_target_in_frozen_git_tree",
                        "memorySha256": digest(REPO / memory), "checkerSha256": digest(REPO / checker),
                        "frozenTargetMissing": True,
                        "limitation": "This source proof classifies one existing diagnostic; it does not claim a second full baseline documentation run."}
    try:
        inventory = read("growth-inventory.json")
        coverage = inventory["summary"]
        checks.append({"name": "complete-materialized-text-scope", "passed":
                       coverage["completeMaterializedTextCoverage"]
                       and coverage["missingTextFiles"] == 0
                       and coverage["unreadableTextFiles"] == 0})
        regression = read("regression/summary.json")
        checks.append({"name": "existing-failures-independently-classified",
                       "passed": regression["classificationComplete"]})
        suites = {}
        for suite in ["save-conservation", "repair-conservation", "growth-lifecycle",
                      "skill-sp-conservation", "settings-contract"]:
            data = read(suite + ".json")
            suites[suite] = {"passed": data.get("passed", len(data.get("results", []))),
                             "failed": data.get("failed", 0), "evidence": suite + ".json"}
    except (OSError, KeyError, ValueError) as error:
        checks.append({"name": "evidence-present", "passed": False, "error": str(error)})
        inventory, coverage, regression, suites = {}, {}, {}, {}

    # Bind every changed/new production or test input independently of the later
    # evidence-document commit. No generated report includes its own digest.
    changed = set(git("diff", "--name-only", "-z", BASE).split("\0"))
    changed.update(git("ls-files", "--others", "--exclude-standard", "-z").split("\0"))
    inputs = [{"path": rel, "sha256": digest(REPO / rel)} for rel in sorted(changed)
              if rel and (REPO / rel).is_file() and not rel.startswith("docs/reports/CFN-488/")]
    encoded = json.dumps(inputs, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    passed = all(x["exitCode"] == 0 or x["status"] == "pre_existing_failure" for x in commands) and all(x["passed"] for x in checks)
    classifications = regression.get("classifications", {})
    if doc_debt:
        classifications["documentation"] = doc_debt
    report = {
        "schema": "cfn488.cloud-evidence.v1", "workOrder": "CFN-488-GROWTH-LIFECYCLE-PRO-R0R6",
        "baselineCommit": BASE, "baselineTree": git("rev-parse", BASE + "^{tree}"),
        "testedHead": git("rev-parse", "HEAD"), "testedHeadTree": git("rev-parse", "HEAD^{tree}"),
        "worktreeChanges": git("status", "--porcelain", "--untracked-files=all").splitlines(),
        "inputFingerprintSha256": hashlib.sha256(encoded).hexdigest(), "inputFiles": inputs,
        "environment": {"python": sys.version.split()[0], "node": subprocess.check_output([node, "--version"], text=True).strip(),
                        "platform": sys.platform, "dotnet": shutil.which("dotnet"), "powershell": shutil.which("pwsh")},
        "cloudCandidateChecksPassed": passed,
        "status": "cloud_candidate_verified_with_existing_failures_and_native_pending" if passed else "cloud_candidate_gate_failed",
        "suites": suites, "commands": commands, "checks": checks,
        "inventory": {"evidence": "growth-inventory.json", "summary": coverage,
                      "worktreeInputSha256": inventory.get("worktreeInputSha256"),
                      "includedExtensions": inventory.get("includedExtensions", coverage.get("includedExtensions"))},
        "balanceScenarios": 8,
        "existingGateClassifications": classifications,
        "nativeAcceptance": {"status": "not_run", "reason": "No authorized Windows CS6/FP20/Host environment; no real player slots accessed.",
                             "handoff": "docs/reports/CFN-488/NATIVE_HANDOFF.md"},
        "limits": ["Node executes recorded AS2 function bodies with explicit memory ports; it is not AVM1 or SharedObject durability.",
                   "Inventory is text-source evidence, not compiled SWF reachability.",
                   "Classification of existing failures is not a passing result for those gates.",
                   "Evidence-document commits may follow; inputFiles bind the exact tested non-report bytes."]}
    (out / "CLOUD_EVIDENCE.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"status": report["status"], "suites": suites,
                      "output": str(out / "CLOUD_EVIDENCE.json")}, ensure_ascii=False), flush=True)
    return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
