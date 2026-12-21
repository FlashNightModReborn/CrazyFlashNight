#!/usr/bin/env python3
"""Replay the isolated CFN-532 evidence; no native build or game execution."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys

EXPECTED_ROWS = "566662deeecacc18a1f8f4626975fdc7e5d8e4e174e5f31de98750210671df23"
parser = argparse.ArgumentParser()
parser.add_argument("--game-root", required=True)
parser.add_argument("--out", required=True)
args = parser.parse_args()
game = Path(args.game_root).resolve()
out = Path(args.out).resolve()
research = Path(__file__).resolve().parent
package = research.parent
if out == game or game in out.parents:
    raise SystemExit("Choose --out outside the frozen source root")
out.mkdir(parents=True, exist_ok=True)

jobs = [
    ("verify", [research / "freeze-inputs.cjs", "--game-root", game,
                "--manifest", package / "evidence/input-manifest.json", "--verify", "true"]),
    ("oracle", [research / "oracle.cjs"]),
    ("main", [research / "run.cjs", "--game-root", game, "--out", out / "main"]),
    ("transactions", [research / "transactions.cjs", "--game-root", game,
                      "--out", out / "transactions.json", "--seed", "1394627360"]),
    ("budget", [research / "budget.cjs", "--game-root", game,
                "--out", out / "budget.json", "--seed", "1394627360"]),
    ("reuse", [research / "reuse.cjs", "--game-root", game, "--out", out / "reuse.json"]),
    ("native-source-check", [package / "native/check-source.cjs", out / "native-source-check.json"]),
]
for name, arguments in jobs:
    command = ["node", *map(str, arguments)]
    with (out / (name + ".log")).open("w", encoding="utf-8") as log:
        result = subprocess.run(command, cwd=out, stdout=log, stderr=subprocess.STDOUT)
    if result.returncode:
        print((out / (name + ".log")).read_text(encoding="utf-8"), file=sys.stderr)
        raise SystemExit(f"{name} failed with exit code {result.returncode}")
    print(name + ": executed", flush=True)

def read(name):
    return json.loads((out / name).read_text(encoding="utf-8"))

main = read("main/summary.json")
rows = hashlib.sha256((out / "main/pairs.jsonl").read_bytes()).hexdigest()
if rows != EXPECTED_ROWS or main["cases"] != 1894 or main["results"] != 9470:
    raise SystemExit("Matrix differs from frozen delivery; retain output and investigate")
parts = {key: read(key + ".json")["summary"] for key in ("transactions", "budget", "reuse")}
native = read("native-source-check.json")
receipt = {
    "schema": "cfn532-one-command-replay-v1",
    "commit": main["baselineCommit"], "tree": main["baselineTree"],
    "inputClosure": "VERIFIED", "matrixCases": main["cases"],
    "matrixRoutes": main["results"], "matrixRowsSha256": rows,
    "frozenRowsMatch": True, "parts": parts,
    "oracleSelfTests": 55, "geometryControls": len(main["controls"]),
    "nativeSourceAssertions": native["assertions"],
    "NOT_RUN": main["NOT_RUN"],
    "note": "Known candidate defects are retained; this is research reproducibility, not production acceptance."
}
(out / "replay-receipt.json").write_text(json.dumps(receipt, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(json.dumps(receipt, ensure_ascii=False))
