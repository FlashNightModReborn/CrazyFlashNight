#!/usr/bin/env python3
"""Attach independent nominal-path geometry to source_adapter.js result rows.

This comparison does not equate a 25px single proxy with a dynamic chain group.
The extracted source adapter's contact list remains a separate observation.
"""
from __future__ import annotations
import argparse
import json
import math
from pathlib import Path
from oracle_geometry import evaluate_case, run_self_tests


def oracle_input(case, result, half_size):
    """Convert only observed shot output to oracle coordinates; no aim solving."""
    if not result.get("projectionAvailable"):
        return None
    velocity, muzzle, birth_z = result.get("velocity"), result.get("muzzleAfter"), result.get("birthZ")
    if velocity is None or muzzle is None or birth_z is None:
        return None
    if not all(isinstance(v, (int, float)) and math.isfinite(v)
               for v in [*velocity, *muzzle[:2], birth_z]):
        return None
    vx, vy = velocity
    depth, stop = result.get("depth"), None
    if depth is not None and depth.get("frames", 0) > 0 and math.isfinite(depth["step"]):
        vz, stop = depth["step"], depth["frames"]
    else:
        zy = result.get("zy")
        if zy is None or zy[0] is None:
            return None
        vz = vy*zy[0]
    targets = []
    for t in case.get("targets", [case["target"]]):
        if t.get("alive") is False or not t.get("box"):
            continue
        targets.append(dict(t["box"], id=t.get("id", "target"), z=t["z"], z_range=case.get("zRange", 25)))
    return {
        "id": str(case["id"])+":"+str(result["variant"]),
        "origin": [muzzle[0], muzzle[1], birth_z], "velocity": [vx, vy, vz],
        "depth_stop": stop, "targets": targets, "half_size": list(half_size),
        "angle": math.atan2(vy, vx), "ground": True,
        "range_limit": case.get("range", 900), "range_origin": list(muzzle),
        "obstacles": [{"id": "wall-"+str(i), "x_min": w["left"], "x_max": w["right"],
                       "z_min": w["zmin"], "z_max": w["zmax"]}
                      for i, w in enumerate(case.get("walls", []))],
        "t_max": case.get("maxFrames", 40), "phase": case.get("phase", 0), "step": 1
    }


def evaluate_source_result(case, result):
    point_input, box_input = oracle_input(case, result, (0, 0)), oracle_input(case, result, (12.5, 12.5))
    if point_input is None:
        return {"id": case["id"], "variant": result["variant"],
                "status": "NO_EMITTED_FINITE_PATH", "source_reason": result.get("reason"), "native": "NOT_RUN"}
    source_contacts = result.get("contacts", [])
    return {
        "id": case["id"], "variant": result["variant"], "status": "EVALUATED_NOMINAL_PATH",
        "source_path": point_input,
        "point": evaluate_case(point_input), "fixed_25px_obb": evaluate_case(box_input),
        "source_contact_ids": [c["target"] for c in source_contacts],
        "source_first_contact_frame": min((c["frame"] for c in source_contacts), default=None),
        "source_input_kind": result.get("evidence"),
        "interpretation": "continuous opportunity / independent upper geometry; full-shot hit NOT inferred",
        "differences_not_automatically_failures": [
            "chain aggregate changes proxy length and has refill units",
            "native queue order and collision/lifecycle phase are unobserved",
            "continuous map rectangles can catch paths missed by 12px samples",
            "origin below ground is continuously invalid but may escape before first source sample",
            "production checks overlapCenter range; oracle clips centerline range",
            "ordinary source adapter parses its nominal 10px XFL area and uses source display heading; the oracle 25px probe is deliberately different and not an accuracy denominator"
        ], "native": "NOT_RUN"
    }


def compare(cases, results):
    by_id = {case["id"]: case for case in cases}
    rows = [evaluate_source_result(by_id[result["id"]], result) for result in results]
    return {"rows": rows, "cases": len(cases), "rows_count": len(rows),
            "oracle_self_tests": run_self_tests(), "native": "NOT_RUN",
            "full_shot_hit_accuracy": "NOT_INFERRED_FROM_NOMINAL_RAY"}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--results", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    cases = json.loads(args.input.read_text(encoding="utf-8"))
    results = json.loads(args.results.read_text(encoding="utf-8"))
    report = compare(cases.get("cases", cases) if isinstance(cases, dict) else cases,
                     results["results"] if isinstance(results, dict) else results)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False)+"\n", encoding="utf-8")
    print(json.dumps({"cases": report["cases"], "rows": report["rows_count"],
                      "oracle_tests_passed": report["oracle_self_tests"]["passed"], "native": "NOT_RUN"}))


if __name__ == "__main__":
    main()
