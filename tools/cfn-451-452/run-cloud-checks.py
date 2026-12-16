#!/usr/bin/env python3
"""Re-run this work order's available gates; never label native tools as run."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import time
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]
BASE = "0f9229fa13f1777dd849354b5f804e9a22e7989d"
parser = argparse.ArgumentParser()
parser.add_argument("--output", type=Path, required=True)
parser.add_argument("--diff-base", default="0b500d2b0d5e935226f138ba0822f6de679de920",
                    help="Integration base for diff/BOM checks. Historical counterexamples always use BASE.")
args = parser.parse_args()
diff_base = subprocess.check_output(["git", "rev-parse", "--verify", "--end-of-options", args.diff_base + "^{commit}"], cwd=ROOT, text=True).strip()
out = args.output.resolve()
out.mkdir(parents=True, exist_ok=True)

checks = [
    ("stage-author-contract", [sys.executable, "tools/validate-stage-ally-capacity.py"]),
    ("stage-census-regressions", [sys.executable, "tools/test-stage-ally-capacity.py"]),
    ("stage-census", [sys.executable, "tools/validate-stage-ally-capacity.py", "--audit-output", str(out / "census")]),
    ("six-stage-replay", ["node", "tools/cfn-451-452/test-stage-replay.js", str(out / "census" / "spawn-records.json")]),
    ("wheel-production", ["node", "tools/cfn-451-452/test-wave-spawn-wheel.js", "--baseline-ref", BASE, "--json-out", str(out / "wheel-evidence.json")]),
    ("capacity-production", ["node", "tools/cfn-451-452/test-wave-capacity-lifecycle.js", "--json-out", str(out / "capacity-evidence.json")]),
    ("armor-break-production-handoff", ["node", "tools/cfn-451-452/test-armor-break-handoff.js", "--json-out", str(out / "armor-break-evidence.json")]),
    ("capacity-baseline-counterexamples", ["node", "tools/cfn-451-452/test-wave-capacity-lifecycle.js", "--baseline-ref", BASE, "--json-out", str(out / "capacity-baseline.json")]),
    ("handoff-and-reentry", ["node", "tools/cfn-451-452/test-handoff-and-reentry.js"]),
    ("wave-transactions", ["node", "tools/cfn-451-452/test-wave-transactions.js"]),
    ("transactions-baseline-counterexamples", ["node", "tools/cfn-451-452/test-wave-transactions.js", "--baseline-ref", BASE]),
    ("native-fixture-source-consistency", ["node", "tools/cfn-451-452/build-capacity-native-fixture.js", "--check"]),
    ("existing-cf6-playtest-fixture-consistency", [sys.executable, "tools/cf6-elder-assets/build-playtest-fixture.py", "--check"]),
    ("native-suite-source-control-flow", ["node", "tools/cfn-451-452/test-native-capacity-surface.js"]),
    ("transform-handoff-boundaries", [sys.executable, "tools/cfn-451-452/check-transform-handoffs.py"]),
    ("asset-counter-edit-regressions", [sys.executable, "tools/cfn-451-452/test-wave-counter-assets.py"]),
    ("asset-counter-reachable-audit", [sys.executable, "tools/cfn-451-452/audit-wave-counter-assets.py", "--output", str(out / "asset-audit.json"), "--check"]),
    ("asset-counter-donor-check", [sys.executable, "tools/cfn-451-452/verify-wave-counter-donors.py", "--output", str(out / "donor-verification.json")]),
    ("existing-stage-intro", ["node", "tools/test-stage-intro-admission.js"]),
    ("existing-game-frame-pause", ["node", "tools/test-game-frame-pause.js"]),
    ("frame-assembly-check", ["node", "tools/assemble-collapsed-frame.js", "--check"]),
    ("asloader-module-source-check", [sys.executable, "tools/build-asloader-modules.py", "--check"]),
    ("doc-governance", ["node", "tools/validate-doc-governance.js", "--doc-only"]),
    ("diff-whitespace", ["git", "diff", "--check", diff_base]),
]
results = []
for name, command in checks:
    started = time.monotonic()
    try:
        run = subprocess.run(command, cwd=ROOT, capture_output=True, text=True, timeout=1800 if name == "asset-counter-reachable-audit" else 600)
        log = run.stdout + run.stderr
        code = run.returncode
    except subprocess.TimeoutExpired as error:
        log = f"TIMEOUT after {error.timeout} seconds\n" + str(error)
        code = 124
    (out / (name + ".log")).write_text(log, encoding="utf-8")
    status = "PASS" if code == 0 else "FAIL"
    if name == "asloader-module-source-check" and code != 0 and "ValueError: Missing owned class: CfxA24Patch" in log:
        status = "BLOCKED_BASELINE_MISSING_SOURCE"
    results.append({"name": name, "command": command, "exit_code": code, "status": status,
                    "seconds": round(time.monotonic()-started, 3), "log": name + ".log"})
    print(name + ": " + status, flush=True)

# Only changed/new AS2 and XML, never a silent global reformat.
paths = set(subprocess.check_output(["git", "diff", "--name-only", "-z", diff_base], cwd=ROOT).decode().split("\0"))
paths.update(subprocess.check_output(["git", "ls-files", "--others", "--exclude-standard", "-z"], cwd=ROOT).decode().split("\0"))
identities, failures = [], []
for relative in sorted(paths - {""}):
    path = ROOT / relative
    if not path.is_file():
        continue
    data = path.read_bytes()
    identities.append({"path": relative, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()})
    if path.suffix == ".as" and (not data.startswith(b"\xef\xbb\xbf") or data.startswith(b"\xef\xbb\xbf\xef\xbb\xbf")):
        failures.append(relative + ": expected exactly one leading UTF-8 BOM")
    if path.suffix == ".xml":
        try:
            ET.fromstring(data)
        except ET.ParseError as error:
            failures.append(relative + ": " + str(error))
results.append({"name": "changed-source-bom-xml", "status": "FAIL" if failures else "PASS", "errors": failures})
(out / "input-identities.json").write_text(json.dumps(identities, ensure_ascii=False, indent=2)+"\n", encoding="utf-8")
report = {"baseline": BASE, "diff_base": diff_base, "mode": "cloud_source_only", "native_compiled": False, "native_executed": False,
          "results": results, "failed": sum(x["status"] == "FAIL" for x in results),
          "blocked": sum(x["status"].startswith("BLOCKED") for x in results)}
(out / "results.json").write_text(json.dumps(report, ensure_ascii=False, indent=2)+"\n", encoding="utf-8")
print(json.dumps({"failed": report["failed"], "blocked": report["blocked"], "source_files": len(identities)}))
sys.exit(1 if report["failed"] else 2 if report["blocked"] else 0)
