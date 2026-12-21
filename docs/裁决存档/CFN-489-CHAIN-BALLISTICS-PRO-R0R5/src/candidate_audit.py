"""Portable, small candidate evidence bundle. Root run.py is the full runner."""
import argparse
import collections
import copy
import json
from pathlib import Path
import subprocess
import sys

import baseline
import candidates
import reference


def audit(repo, out):
    repo, out = Path(repo).resolve(), Path(out).resolve()
    if not (repo / "AGENTS.md").is_file():
        raise SystemExit("--repo must point to the game source checkout")
    out.mkdir(parents=True, exist_ok=True)
    cohort_counts, totals = collections.Counter(), collections.Counter()
    pair_failures, worst_k = [], 0
    for seed in range(1, 257):
        scene = baseline.export_births(baseline.make_e1(D=9, spread=7, seed=seed))
        oracle = reference.simulate(scene)
        indexed = candidates.simulate(scene)
        swept = candidates.simulate(scene, mode="sweep_index")
        keys = lambda r: {(c["frame"], c["target_id"], c["birth_id"]) for c in r["contacts"]}
        if keys(oracle) != keys(indexed) or keys(oracle) != keys(swept):
            pair_failures.append(seed)
        cohort_counts[indexed["counters"]["cohorts"]] += 1
        for label, result in (("indexed", indexed), ("sweep", swept)):
            for key in ("candidate_queries", "exact_tests", "sorts"):
                totals[label + "_" + key] += result["counters"][key]
        worst_k = max(worst_k, swept["counters"]["max_precise_per_target"])
    gap = {"origin": [0, -75, 0], "velocity": [10, 0, 0],
           "births": [{"id": 0, "time": 0}, {"id": 1, "time": 10}],
           "targets": [{"id": "gap", "box": [149, -150, 151, 0], "z": 0}],
           "radius_xy": 0, "z_range": 25, "range": 900, "frames": 300, "frame_dt": 0.1}
    a = reference.simulate(gap)
    b = candidates.simulate(gap, mode="density")
    af, bf = ({c["frame"] for c in r["contacts"]} for r in (a, b))
    gap_path = out / "density-gap-minimal.json"
    gap_path.write_text(json.dumps(gap, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    source_head = subprocess.run(["git", "-C", str(repo), "rev-parse", "HEAD"], text=True,
                                 capture_output=True, check=True).stdout.strip()
    result = {"schema": "CFN489-candidate-audit-v1", "source_head": source_head,
              "oracle_version": reference.VERSION, "candidate_version": candidates.VERSION,
              "M134_D9_spread7": {"seeds": [1, 256], "denominator": 256,
                                  "geometry_pair_failures": pair_failures,
                                  "cohort_distribution": dict(cohort_counts), "counts": dict(totals),
                                  "swept_max_precise_per_target_frame": worst_k},
              "density_gap": {"oracle_contact_frames": sorted(af),
                              "density_contact_frames": sorted(bf),
                              "false_positive_frames": sorted(bf - af),
                              "false_positive_frame_denominator": 300,
                              "first_divergence_frame": min(bf ^ af),
                              "input": gap_path.name},
              "native_avm1": "NOT_RUN", "damage_and_events": "NOT_MODELED",
              "timing_claim": "algorithmic counts only; not AVM1 timing",
              "not_covered": ["dynamic wall changes", "rotating/scaling target boxes",
                              "reflection mid-segment", "true shot settlement", "native GC"],
              "command": "python3 src/candidate_audit.py --repo <game-repo> --out <output-dir>"}
    (out / "candidate-audit.json").write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"passed": len(pair_failures) == 0, "paired_scenes": 256,
                      "density_false_positive_frames": len(bf - af), "out": str(out)}, ensure_ascii=False))
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", required=True)
    parser.add_argument("--out", required=True)
    args = parser.parse_args()
    audit(args.repo, args.out)
