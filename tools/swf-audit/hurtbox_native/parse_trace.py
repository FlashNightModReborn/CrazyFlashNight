#!/usr/bin/env python3
"""Check native observation completeness without assuming an AVM1 decomposition."""
from __future__ import annotations
import argparse
from collections import Counter
import hashlib
import json
import math
from pathlib import Path
import re
from urllib.parse import unquote

STATES = ("normal", "mirror", "restore", "thrown", "exitThrown", "missingMan", "replacement", "restoreReplacement")
VARIANTS = ("legacy", "retired", "scoped", "zeroDiagnostic")
E01_CASES = {f"{path}-{i}" for path in ("timeline", "properties", "matrix") for i in range(4)} | {"rotation-0", "rotation-1", "rotation-2", "matrix-nonuniform"}
E01_DIAGONALS = {f"{path}-{i}": diagonal for path in ("timeline", "properties", "matrix")
                 for i, diagonal in enumerate(((1, 1), (-1, 1), (1, -1), (-1, -1)))}
E01_DIAGONALS.update({"rotation-0": (-1, -1), "rotation-1": (-1, -1),
                      "rotation-2": (1, 1), "matrix-nonuniform": (-2, 0.5)})


def records(text: str, run_id: str) -> list[dict]:
    result = []
    for number, line in enumerate(text.splitlines(), 1):
        if not line.startswith("CFN514"):
            continue
        if not line.startswith("CFN514\t"):
            raise ValueError(f"line {number}: malformed prefix")
        row = {}
        for field in line.split("\t")[1:]:
            if "=" not in field:
                raise ValueError(f"line {number}: malformed field")
            key, value = field.split("=", 1)
            if key in row:
                raise ValueError(f"line {number}: duplicate field {key}")
            row[key] = unquote(value)
        if row.get("run") != run_id:
            raise ValueError(f"line {number}: run identity mismatch")
        if row.get("seq") != str(len(result) + 1):
            raise ValueError(f"line {number}: missing, duplicate or reordered record")
        if "kind" not in row or not re.fullmatch(r"\d+", row.get("tick", "")):
            raise ValueError(f"line {number}: missing record discriminator")
        result.append(row)
    return result


def number(row, key):
    try:
        value = float(row[key])
        return value if math.isfinite(value) else None
    except (ValueError, KeyError, TypeError):
        return None


def near(value, expected, tolerance=0.06):
    return value is not None and expected is not None and abs(value - expected) < tolerance


def analyze(text: str, run_id: str) -> dict:
    out = {"schema": "cfn514-native-observations.v1", "run_id": run_id, "status": "INCONCLUSIVE",
           "gameplay_status": "NOT_RUN", "errors": [], "limits": "E01/E02 isolated native observations; no E03 or production repair claim."}
    try:
        rows = records(text, run_id)
    except ValueError as error:
        out["errors"].append(str(error))
        return out
    out["records"] = len(rows)
    starts = [r for r in rows if r["kind"] == "start"]
    ends = [r for r in rows if r["kind"] == "complete"]
    if len(starts) != 1 or len(ends) != 1 or not rows or rows[0] != starts[0] or rows[-1] != ends[0]:
        out["errors"].append("require exactly one start and one final complete record")
        return out
    start, end = starts[0], ends[0]
    out["runtime"] = {key: start.get(key) for key in ("playerVersion", "isDebugger", "movieUrl")}
    if not re.fullmatch(r"WIN 20,\d+,\d+,\d+", start.get("playerVersion", "")):
        out["errors"].append("runtime is not the required Windows FP20; observations retained")
    if start.get("suite") != "CFN-514-E01-E02":
        out["errors"].append("unexpected suite")
    samples = [r for r in rows if r["kind"] == "sample"]
    e01 = [r for r in samples if r.get("experiment") == "E01"]
    if Counter(r.get("case") for r in e01) != Counter({key: 1 for key in E01_CASES}):
        out["errors"].append("E01 case coverage missing, duplicated or unexpected")
    getter_fields = ("manRotation", "manXScale", "manYScale", "manA", "manB", "manC", "manD", "manTx", "manTy",
                     "manXMin", "manXMax", "manYMin", "manYMax")
    if any(r.get("manExists") != "true" or any(number(r, key) is None for key in getter_fields) for r in e01):
        out["errors"].append("E01 native getters, matrices or bounds are missing/nonfinite")
    e02 = [r for r in samples if r.get("experiment") == "E02"]
    expected = {(variant + "-" + str(face), state, phase, tick)
                for variant in VARIANTS for face in (0, 1) for state_id, state in enumerate(STATES)
                for tick in range(state_id * 4 + 1, state_id * 4 + 5)
                for phase in ("root-before-cache", "root-after-cache")}
    actual = Counter((r.get("case"), r.get("state"), r.get("phase"), int(r["tick"]))
                     for r in e02 if r.get("phase") in ("root-before-cache", "root-after-cache"))
    if actual != Counter({key: 1 for key in expected}):
        out["errors"].append("E02 root phase/state/case coverage mismatch")
    required_e02 = {"areaExists", "manExists", "unitFrame", "unitId", "unitX", "unitY",
                    "cacheLeft", "cacheRight", "cacheTop", "cacheBottom"}
    if any(not required_e02.issubset(r) for r in e02):
        out["errors"].append("E02 sample omitted required raw observations")
    settled = [r for r in e02 if r.get("phase") == "root-after-cache" and int(r["tick"]) % 4 == 0]
    required_area = {"areaId", "areaRotation", "areaA", "areaB", "areaC", "areaD", "areaXMin", "areaXMax", "areaYMin", "areaYMax"}
    if any(not required_area.issubset(r) for r in settled):
        out["errors"].append("settled E02 area omitted required raw observations")
    def positive_id(row, key):
        value = number(row, key)
        return value is not None and value > 0 and value.is_integer()
    if any(not positive_id(r, "unitId") for r in e02) or any(
            not positive_id(r, "areaId") or r.get("areaExists") != "true" for r in settled):
        out["errors"].append("E02 unit/area scalar identity is missing or invalid")
    clip_numeric = ("Frame", "Rotation", "XScale", "YScale", "A", "B", "C", "D", "Tx", "Ty",
                    "XMin", "XMax", "YMin", "YMax")
    for sample in settled:
        if sample.get("manExists") not in ("true", "false"):
            out["errors"].append("E02 man existence observation is missing")
            break
        if sample.get("manExists") == "true" and (not positive_id(sample, "manId") or
                any(number(sample, "man" + key) is None for key in clip_numeric)):
            out["errors"].append("E02 present man lacks scalar identity/getter/matrix/getRect observations")
            break
    # Verify actual placements, not their labels. Getter decomposition is an output.
    seen_man = {}
    for row in settled:
        state = row.get("state")
        case = row.get("case", "")
        expected_direction = -100 if case.endswith("-1") else 100
        if not near(number(row, "direction"), expected_direction):
            out["errors"].append("wrong outer facing " + case)
        if row.get("manExists") != ("false" if state == "missingMan" else "true"):
            out["errors"].append("unexpected man presence " + case + "/" + str(state))
            continue
        if state == "missingMan":
            continue
        mat = (-1, 0, 0, 1) if state in ("mirror", "replacement") else (1, 0, 0, 1)
        if state == "thrown":
            mat = (math.sqrt(3) / 2, 0.5, -0.5, math.sqrt(3) / 2)
        if any(not near(number(row, "man" + key), expected, 0.002)
               for key, expected in zip("ABCD", mat)) or not near(number(row, "manTx"), 88.6) or not near(number(row, "manTy"), -170.1):
            out["errors"].append("wrong E02 input placement " + case + "/" + str(state))
        seen_man[(case, state)] = number(row, "manId")
    for case in {key[0] for key in seen_man}:
        replacement = seen_man.get((case, "replacement"))
        if replacement is None or any(value == replacement for (label, state), value in seen_man.items()
                                      if label == case and state != "replacement"):
            out["errors"].append("replacement identity missing or reused " + case)
    unit_ids = {case: {r.get("unitId") for r in e02 if r.get("case") == case}
                for case in {r.get("case") for r in e02}}
    if any(len(ids) != 1 for ids in unit_ids.values()) or len({next(iter(ids)) for ids in unit_ids.values() if ids}) != len(unit_ids):
        out["errors"].append("E02 cases are not bound to independent stable unit identities")
    clip_phases = {(r.get("case"), r.get("state"), r.get("phase")) for r in e02}
    required_clip = {(variant + "-" + str(face), state, phase)
                     for variant in ("legacy", "zeroDiagnostic") for face in (0, 1) for state in STATES
                     for phase in ("clip-before", "clip-after")}
    required_clip |= {("scoped-" + str(face), "thrown", phase) for face in (0, 1) for phase in ("clip-before", "clip-after")}
    if not required_clip.issubset(clip_phases):
        out["errors"].append("native instance enterFrame phase observations are incomplete")
    assertions = [r for r in rows if r["kind"] == "assert"]
    expected_assertions = Counter({"matrix-diagonal": 16, "production-cache-exact": 224})
    if Counter(r.get("test") for r in assertions) != expected_assertions:
        out["errors"].append("assertion identities/counts do not match the fixture")
    assertion_keys = Counter((r.get("test"), r.get("case"), int(r["tick"])) for r in assertions)
    required_assertions = {("matrix-diagonal", case, 0) for case in E01_CASES}
    required_assertions |= {("production-cache-exact", variant + "-" + str(face), tick)
                            for variant in VARIANTS for face in (0, 1) for tick in range(1, 33) if not 21 <= tick <= 24}
    if assertion_keys != Counter({key: 1 for key in required_assertions}):
        out["errors"].append("assertion case/tick coverage mismatch")
    failures = [r for r in assertions if r.get("status") != "PASS"]
    if end.get("assertions") != str(len(assertions)) or end.get("failures") != str(len(failures)):
        out["errors"].append("complete assertion counts contradict observed records")
    out["assertions"] = {"total": len(assertions), "failures": failures}
    for sample in e01:
        diagonal = E01_DIAGONALS.get(sample.get("case"))
        if diagonal and any(not near(number(sample, key), expected) for key, expected in
                            (("manA", diagonal[0]), ("manB", 0), ("manC", 0), ("manD", diagonal[1]))):
            failures.append({"test": "raw-E01-input-matrix", "case": sample.get("case"), "status": "FAIL"})
    for sample in e02:
        if sample.get("phase") != "root-after-cache" or sample.get("state") == "missingMan":
            continue
        if any(not near(number(sample, cached), number(sample, native))
               for cached, native in (("cacheLeft", "areaXMin"), ("cacheRight", "areaXMax"),
                                      ("cacheTop", "areaYMin"), ("cacheBottom", "areaYMax"))):
            failures.append({"test": "raw-cache-getRect-agreement", "case": sample.get("case"),
                             "tick": sample["tick"], "status": "FAIL"})
    timeline_mirror = next((r for r in e01 if r.get("case") == "timeline-1"), None)
    if timeline_mirror:
        rotation = number(timeline_mirror, "manRotation")
        sx, sy = number(timeline_mirror, "manXScale"), number(timeline_mirror, "manYScale")
        valid_input = all(near(number(timeline_mirror, key), value) for key, value in
                          (("manA", -1), ("manB", 0), ("manC", 0), ("manD", 1)))
        valid_getters = rotation is not None and sx is not None and sy is not None
        supported = rotation is not None and near(abs(rotation), 180) and sx is not None and sx > 0 and sy is not None and sy < 0
        out["timeline_half_turn"] = ("INCONCLUSIVE" if not valid_input or not valid_getters else
                                     "OBSERVED" if near(abs(rotation), 180) else "NOT_OBSERVED")
        out["gemini_timeline_decomposition"] = {"status": "INCONCLUSIVE" if not valid_input or not valid_getters else "SUPPORTED" if supported else "REFUTED",
            "raw": timeline_mirror, "scope": "This FP20 build, this compiler and direct timeline placement only."}
    # One settled sample per state/variant/facing. Never infer an enterFrame order.
    if any(r.get("unitFrame") != str(STATES.index(r["state"]) + 1) for r in settled if r.get("state") in STATES):
        out["errors"].append("native timeline did not settle at the requested keyframe")
    out["settled_samples"] = settled
    out["identity_observations"] = [{key: r.get(key) for key in
        ("case", "state", "tick", "unitId", "areaId", "manExists", "manId", "manTarget", "areaTarget")}
        for r in settled]
    out["phase_order"] = [{key: r.get(key) for key in ("seq", "tick", "case", "state", "phase", "unitFrame")}
                          for r in e02 if r.get("case") in ("legacy-0", "scoped-0")]
    for facing in (0, 1):
        case = "scoped-" + str(facing)
        thrown = next((r for r in settled if r.get("case") == case and r.get("state") == "thrown"), None)
        exited = next((r for r in settled if r.get("case") == case and r.get("state") == "exitThrown"), None)
        if not thrown or not exited:
            continue
        if not near(number(thrown, "areaRotation"), 30) or not near(number(exited, "areaRotation"), 0):
            failures.append({"test": "scoped-real-rotation-and-reset", "case": case, "status": "FAIL",
                             "detail": "Scoped candidate did not preserve the actual rotation or reset on exit."})
    out["status"] = "INCONCLUSIVE" if out["errors"] else "FAIL" if failures or end.get("status") != "PASS" else "PASS"
    return out


def validate_identity(directory: Path, report: dict) -> None:
    identity_path = directory / "native-identity.json"
    if not identity_path.is_file():
        report["errors"].append("native-identity.json missing; compiler/executable identity unbound")
        report["status"] = "INCONCLUSIVE"
        return
    identity = json.loads(identity_path.read_text(encoding="utf-8-sig"))
    report["identity"] = identity
    if identity.get("run_id") != report["run_id"] or identity.get("compile_exit") != 0:
        report["errors"].append("compile/run identity mismatch or compile failure")
    for key in ("source_manifest", "swf", "cs6", "player", "compiler_errors", "compile_output"):
        item = identity.get(key, {})
        path = Path(item.get("path", ""))
        if not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != item.get("sha256", "").lower():
            report["errors"].append(key + " bytes missing or drifted")
    if not re.match(r"^12[.,]", str(identity.get("cs6", {}).get("version", ""))):
        report["errors"].append("compiler identity is not CS6 version 12")
    movie_url = unquote(report.get("runtime", {}).get("movieUrl") or "").replace("\\", "/").replace("|", ":")
    movie_url = re.sub(r"^file:/+", "", movie_url, flags=re.I).lower()
    actual_swf = str(identity.get("swf", {}).get("path", "")).replace("\\", "/").lstrip("/").lower()
    if identity.get("movie_url"):
        url = identity["movie_url"]
        served = json.loads((directory / "served.json").read_text(encoding="utf-8"))
        if (not re.fullmatch(r"http://127\.0\.0\.1:\d+/" + re.escape(report["run_id"]) + r"/HurtboxOracle\.swf", url)
                or report.get("runtime", {}).get("movieUrl") != url or served.get("url") != url
                or served.get("run_id") != report["run_id"] or served.get("sha256") != identity["swf"]["sha256"]
                or served.get("bytes") != identity["swf"]["bytes"]):
            report["errors"].append("loopback movie was not the exact compiler output")
    elif movie_url != actual_swf:
        report["errors"].append("running movie URL is not the hashed SWF")
    source_path = Path(identity.get("source_manifest", {}).get("path", ""))
    if source_path.is_file():
        source = json.loads(source_path.read_text(encoding="utf-8-sig"))
        if source.get("run_id") != report["run_id"]:
            report["errors"].append("source manifest run ID mismatch")
        for relative, digest in source.get("output_sha256", {}).items():
            path = source_path.parent / relative
            if not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != digest:
                report["errors"].append("generated source changed: " + relative)
        source_root = Path(identity.get("source_root", ""))
        if not source_root.is_dir() or not source.get("input_sha256"):
            report["errors"].append("compiler source closure is unbound")
        else:
            for relative, digest in source["input_sha256"].items():
                path = source_root / relative
                if not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != digest:
                    report["errors"].append("compiler input changed: " + relative)
        tool_root = Path(source.get("tool_root", ""))
        if not source.get("tool_input_sha256"):
            report["errors"].append("source preparation tool identity is missing")
        for name, digest in source.get("tool_input_sha256", {}).items():
            path = tool_root / name
            if not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != digest:
                report["errors"].append("preparation tool changed: " + name)
    errors_path = Path(identity.get("compiler_errors", {}).get("path", ""))
    if errors_path.is_file() and not re.fullmatch(r"\s*0\s+[^,\r\n]+,\s*0\s+[^,\r\n]+\s*", errors_path.read_text(encoding="utf-8-sig")):
        report["errors"].append("fresh compiler result is not 0/0")
    if report["errors"]:
        report["status"] = "INCONCLUSIVE"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--trace", type=Path, required=True)
    parser.add_argument("--run-id", required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--identity-dir", type=Path)
    args = parser.parse_args()
    try:
        report = analyze(args.trace.read_text(encoding="utf-8-sig"), args.run_id)
    except (OSError, UnicodeError) as error:
        report = analyze("", args.run_id)
        report["errors"].append("trace unreadable: " + str(error))
    if args.identity_dir:
        try:
            validate_identity(args.identity_dir, report)
        except (OSError, ValueError, TypeError) as error:
            report["errors"].append("identity unreadable: " + str(error))
            report["status"] = "INCONCLUSIVE"
    else:
        report["errors"].append("identity validation not requested; raw observation analysis only")
        report["status"] = "INCONCLUSIVE"
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"status": report["status"], "errors": report["errors"], "output": str(args.out)}))
    return {"PASS": 0, "FAIL": 2, "INCONCLUSIVE": 3}[report["status"]]


if __name__ == "__main__":
    raise SystemExit(main())
