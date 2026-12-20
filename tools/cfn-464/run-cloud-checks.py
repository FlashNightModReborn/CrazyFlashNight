#!/usr/bin/env python3
"""Reproduce #464 cloud evidence. Never compile/run Flash or contact a dev machine.

Generated project files must already be current. Only after that gate passes may
the normal generator refresh its ignored tmp/ classpaths. Every child has a
bounded timeout, a separate log and a recorded exit code; no failure is skipped.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[2]
BASELINE = "090146ec153209ebb09f4f8e026ba5a710e90b82"
BASE_TREE = "879e636c748d3802fc55ea0617b6f785e0c62f7f"
BOM = b"\xef\xbb\xbf"
UNCHANGED = [
    "scripts/类定义/org/flashNight/arki/scene/WaveSpawnLedger.as",
    "scripts/类定义/org/flashNight/arki/scene/WaveSpawnWheel.as",
    "scripts/类定义/org/flashNight/arki/pause/PauseManager.as",
    "scripts/类定义/org/flashNight/arki/scene/Cf6SoldierRoster.as",
    "scripts/类定义/org/flashNight/arki/scene/Cf6SoldierActions.as",
    "scripts/类定义/org/flashNight/arki/scene/Cf6SoldierSignals.as",
    "data/stages/books/cf6-type61.json",
    "data/stages/books/cf6-sting.json",
]


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT, timeout=90)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", "utf-8")


def scope_check(output):
    """Check the real delta, including not-yet-tracked files during development."""
    paths = set(git("diff", "--name-only", "-z", BASELINE).decode("utf-8").split("\0"))
    paths.update(git("ls-files", "--others", "--exclude-standard", "-z").decode("utf-8").split("\0"))
    paths.discard("")
    errors, files, contracts = [], [], []
    for rel in sorted(paths):
        p = ROOT / rel
        if p.suffix.lower() in (".xfl", ".fla", ".swf"):
            errors.append("Forbidden asset delta: " + rel)
        if not p.is_file():
            files.append({"path": rel, "deleted": True})
            continue
        raw = p.read_bytes()
        row = {"path": rel, "bytes": len(raw), "sha256": sha(raw)}
        if p.suffix.lower() == ".as":
            row.update(single_utf8_bom=raw.startswith(BOM) and raw.count(BOM) == 1,
                       below_32k_source_bytes=len(raw) < 32768)
            if not row["single_utf8_bom"]:
                errors.append("Missing/repeated AS2 BOM: " + rel)
            if not row["below_32k_source_bytes"]:
                errors.append("AS2 source exceeds task's 32KiB budget: " + rel)
        files.append(row)
    for rel in UNCHANGED:
        old, current = git("show", BASELINE + ":" + rel), (ROOT / rel).read_bytes()
        match = old == current
        contracts.append({"path": rel, "baseline_sha256": sha(old),
                          "candidate_sha256": sha(current), "identical": match})
        if not match:
            errors.append("Protected contract changed: " + rel)
    record = {"status": "PASS" if not errors else "FAIL", "errors": errors,
              "changed_files": files, "unchanged_contracts": contracts,
              "note": "Source-byte/BOM limits do not prove CS6 compiler bytecode size."}
    write_json(output / "scope-and-bom.json", record)
    return record


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--jobs", type=int, default=3, choices=range(1, 5))
    args = parser.parse_args()
    output = args.output.expanduser().resolve()
    if output == ROOT or output == ROOT / "data" or (ROOT / "data") in output.parents:
        parser.error("Evidence output must not overwrite the runtime data tree")
    output.mkdir(parents=True, exist_ok=True)
    logs = output / "logs"
    logs.mkdir(exist_ok=True)
    py = [sys.executable, "-X", "utf8", "-B"]
    started = datetime.now(timezone.utc).isoformat()
    results = []

    def run(name, command, timeout=180):
        begin = time.monotonic()
        env = dict(os.environ, PYTHONUTF8="1", PYTHONDONTWRITEBYTECODE="1")
        try:
            p = subprocess.run(command, cwd=ROOT, env=env, stdout=subprocess.PIPE,
                               stderr=subprocess.STDOUT, timeout=timeout)
            raw, code = p.stdout, p.returncode
        except subprocess.TimeoutExpired as exc:
            raw, code = (exc.stdout or b"") + b"\nTIMEOUT\n", 124
        except OSError as exc:
            raw, code = str(exc).encode("utf-8"), 127
        (logs / (name + ".log")).write_bytes(raw)
        row = {"name": name, "status": "PASS" if code == 0 else "FAIL", "exit_code": code,
               "command": [str(v) for v in command], "seconds": round(time.monotonic() - begin, 3),
               "log": "logs/" + name + ".log", "log_sha256": sha(raw)}
        print(row["status"] + " " + name, flush=True)
        return row

    # Do not silently repair stale tracked outputs as part of verification.
    projects = run("asloader-projects", py + ["tools/build-asloader-modules.py", "--check-projects"])
    results.append(projects)
    if projects["status"] == "PASS":
        results.append(run("asloader-prepare-cache", py + ["tools/build-asloader-modules.py"]))

    jobs = [
        ("spawn-audit-baseline", py + ["tools/audit-stage-spawn-visibility.py", "--revision", BASELINE,
                                      "--output", str(output / "audit-baseline"), "--check"], 300),
        ("spawn-audit-candidate", py + ["tools/audit-stage-spawn-visibility.py",
                                       "--output", str(output / "audit-candidate"), "--check"], 300),
        ("spawn-audit-negatives", py + ["tools/test-stage-spawn-visibility.py"], 180),
        ("ally-capacity-data", py + ["tools/validate-stage-ally-capacity.py"], 180),
        ("ally-capacity-parser", py + ["tools/test-stage-ally-capacity.py"], 180),
        ("collapsed-frame", ["node", "tools/assemble-collapsed-frame.js", "--check"], 180),
        ("asloader-all", py + ["tools/build-asloader-modules.py", "--check"], 180),
        ("placement-source", ["node", "tools/cfn-464/test-placement-source.js", "--json-out",
                              str(output / "placement-source.json")], 180),
        ("placement-depth-source", ["node", "tools/cfn-464/test-placement-depth-source.js", "--json-out",
                                    str(output / "placement-depth-source.json")], 180),
        ("wave-transactions-source", ["node", "tools/cfn-451-452/test-wave-transactions.js"], 180),
        ("wave-capacity-source", ["node", "tools/cfn-451-452/test-wave-capacity-lifecycle.js"], 180),
        ("cf6-materialized", py + ["tools/cf6-type61/fixed_roster.py"], 180),
        ("cf6-fixed-roster", py + ["tools/cf6-type61/test-fixed-roster.py"], 180),
        ("native-sampler-boundaries", ["node", "--test", "tools/cfn-464/native-sample.test.js"], 180),
        ("whitespace", ["git", "diff", "--check", BASELINE], 180),
    ]
    with ThreadPoolExecutor(max_workers=args.jobs) as pool:
        pending = [pool.submit(run, *job) for job in jobs]
        for completed in as_completed(pending):
            results.append(completed.result())
    try:
        scope = scope_check(output)
        results.append({"name": "scope-and-bom", "status": scope["status"],
                        "evidence": "scope-and-bom.json"})
    except Exception as exc:
        results.append({"name": "scope-and-bom", "status": "FAIL", "error": str(exc)})
    summary = {
        "schema": "cfn-464.cloud-checks.v1", "started_utc": started,
        "finished_utc": datetime.now(timezone.utc).isoformat(),
        "baseline": {"commit": BASELINE, "tree": BASE_TREE},
        "candidate": {"head": git("rev-parse", "HEAD").decode().strip(),
                      "head_tree": git("rev-parse", "HEAD^{tree}").decode().strip(),
                      "source_manifest": "scope-and-bom.json",
                      "note": "HEAD/tree identify the checkout; the manifest binds any uncommitted delta."},
        "native_compiled": False, "native_executed": False,
        "status": "PASS" if all(r["status"] == "PASS" for r in results) else "FAIL",
        "checks": results,
        "known_open_items": [
            "Rock SubStage 4 PlayerX-only change reduces proximity but cannot remove all visible births.",
            "CS6/FP20 TestLoader and isolated AgentHarness screenshots remain local work.",
            "Source execution ports cannot prove MovieClip event order, native hitTest or final visuals.",
        ],
    }
    write_json(output / "summary.json", summary)
    print(json.dumps({"status": summary["status"], "checks": len(results), "summary": str(output / "summary.json"),
                      "native_compiled": False, "native_executed": False}, ensure_ascii=False), flush=True)
    return 0 if summary["status"] == "PASS" else 1


if __name__ == "__main__":
    raise SystemExit(main())
