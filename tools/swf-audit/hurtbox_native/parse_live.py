#!/usr/bin/env python3
"""Summarize E03 raw evidence. Complete observations never imply native acceptance."""
from __future__ import annotations
import argparse
from collections import Counter
import hashlib
import importlib.util
import json
from pathlib import Path
import re

_spec = importlib.util.spec_from_file_location("cfn514_native_raw", Path(__file__).with_name("parse_trace.py"))
raw = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(raw)


def summarize(text: str, manifest: dict, run_id: str) -> dict:
    report = {"schema": "cfn514-live-observations.v1", "run_id": run_id, "status": "INCONCLUSIVE",
              "native_acceptance": "PENDING", "observation_integrity": "INCOMPLETE", "errors": [],
              "missing_evidence": [], "limits": "Raw E03 observer summary; no automatic gameplay, visual or repair PASS."}
    window = next((entry for entry in manifest.get("windows", []) if entry.get("run_id") == run_id), None)
    if manifest.get("schema") != "cfn514-e03-overlay.v1" or window is None:
        report["errors"].append("run is not a declared overlay window")
        return report
    report["window"] = window
    try:
        rows = raw.records(text, run_id)
    except ValueError as error:
        report["errors"].append(str(error))
        return report
    starts = [row for row in rows if row["kind"] == "live-start"]
    ends = [row for row in rows if row["kind"] == "live-complete"]
    samples = [row for row in rows if row["kind"] == "live-sample"]
    report["records"] = len(rows)
    if len(starts) != 1 or len(ends) != 1 or not rows or rows[0] != starts[0] or rows[-1] != ends[0]:
        report["errors"].append("require one live-start and final live-complete")
        return report
    start, end = starts[0], ends[0]
    report["runtime"] = {key: start.get(key) for key in ("playerVersion", "movieUrl")}
    report["native_end"] = end
    if not re.fullmatch(r"WIN 20,\d+,\d+,\d+", start.get("playerVersion", "")):
        report["errors"].append("runtime is not required Windows FP20")
    if start.get("sourceCommit") != manifest.get("source_commit"):
        report["errors"].append("runtime declared source commit differs from overlay")
    if any(row.get("case") != window["case_id"] for row in rows):
        report["errors"].append("case identity drift")
    if start.get("variant") != manifest.get("variant") or any(row.get("variant") != manifest.get("variant") for row in samples):
        report["errors"].append("baseline/candidate identity drift")
    if end.get("samples") != str(len(samples)):
        report["errors"].append("end count contradicts actual live samples")
    def positive(row, key):
        value = raw.number(row, key)
        return value is not None and value > 0 and value.is_integer()
    required = {"phase", "unitId", "worldId", "unitType", "unitHeight", "unitLevel", "unitXScale", "unitYScale",
                "unitRotation", "unitFrame", "unitX", "unitY", "unitZ", "state", "direction", "manPresent", "areaPresent",
                "cacheLeft", "cacheRight", "cacheTop", "cacheBottom"}
    if not samples or any(not required.issubset(row) for row in samples):
        report["errors"].append("required target/control/geometry observations missing")
    if any(not positive(row, "unitId") or not positive(row, "worldId") or row.get("unitType") != window["unit_type"] for row in samples):
        report["errors"].append("target identity/type missing or drifted")
    if len({(row.get("unitId"), row.get("worldId")) for row in samples}) != 1:
        report["errors"].append("unit/world token changed within observation window")
    clip_fields = ("Id", "Rotation", "XScale", "YScale", "A", "B", "C", "D", "Tx", "Ty", "XMin", "XMax", "YMin", "YMax")
    for prefix in ("man", "area"):
        if any(row.get(prefix + "Present") not in ("true", "false") or
               row.get(prefix + "Present") == "true" and any(prefix + field not in row for field in clip_fields)
               for row in samples):
            report["errors"].append(prefix + " raw identity/getter/matrix/getRect fields omitted")
    phases = Counter(row.get("phase") for row in samples)
    report["observed_phases"] = dict(phases)
    expected_phases = {"observer-frame", "state-exit", "before-cache-update", "after-cache-update"}
    sync = [hook for hook in manifest.get("hooks", []) if hook.get("path", "").endswith("/" + window["unit_type"] + ".xml")]
    if any(hook.get("hook") == "original-rotation-sync-before-after" and hook.get("matches", 0) > 0 for hook in sync):
        expected_phases |= {"before-area-enterFrame", "after-area-enterFrame"}
    if window["case_id"] != "legal-thrown-negative-control":
        expected_phases |= {"queue-cache-ready", "before-hit-test", "after-hit-and-damage"}
    report["missing_evidence"] += ["unobserved phase: " + phase for phase in sorted(expected_phases - set(phases))]
    report["state_direction_samples"] = [dict(zip(("state", "direction", "unitFrame", "unitHeight", "unitLevel", "unitXScale", "unitYScale"), key), count=count)
        for key, count in Counter(tuple(row.get(field) for field in ("state", "direction", "unitFrame", "unitHeight", "unitLevel", "unitXScale", "unitYScale")) for row in samples).items()]
    # Incomplete observations are useful (e.g. a genuine miss can have no settlement).
    # Keep them distinct from complete records, never require a hit to prove rejection.
    shot_rows = []
    streams = {}
    for row in samples:
        phase = row.get("phase", "")
        if not (phase in ("projectile-scan", "before-hit-test", "after-hit-and-damage") or
                phase.startswith(("reject-", "settle-skipped-"))):
            continue
        if not positive(row, "projectileId"):
            report["errors"].append("unbound projectile at seq " + row["seq"])
            continue
        if phase.startswith("reject-") or phase == "projectile-scan":
            need = ["bulletLeft", "bulletRight", "bulletTop", "bulletBottom", "scanL", "scanR"]
            if phase in ("reject-aabb", "reject-z", "reject-polygon"):
                need.extend(["zDiff", "zLimit"])
            if any(raw.number(row, key) is None for key in need):
                report["errors"].append("missing projectile geometry at seq " + row["seq"])
        if phase.startswith("reject-") and "projectile-scan" not in streams.get((row["tick"],row["projectileId"]), []):
            report["missing_evidence"].append("unbound rejection at seq " + row["seq"])
        streams.setdefault((row["tick"],row["projectileId"]), []).append(phase)
        shot_rows.append({key:row.get(key) for key in (
            "tick","seq","phase","projectileId","shooterId","attackKind","moveName","state","unitFrame",
            "manFrame","manRotation","areaRotation","areaYMin","areaYMax","unitY","unitZ","sourceZ",
            "muzzleWorldY","bulletY","bulletZ","bulletLeft","bulletRight","bulletTop","bulletBottom",
            "cacheLeft","cacheRight","cacheTop","cacheBottom","cachedLeftKey","cachedRightPrefixKey",
            "scanL","scanR","scanIndex","cacheIndex","zDiff","zLimit","observedHit","observedDamage")})
    report["projectile_observations"] = shot_rows
    report["rejections"] = {p:c for p,c in phases.items() if p.startswith("reject-")}
    report["projectile_ticks"] = [{"tick":k[0], "projectileId":k[1], "phases":v} for k,v in streams.items()]
    report["phase_coverage"] = "INCOMPLETE" if report["missing_evidence"] else "OBSERVED"
    settlements = []
    cache_differences = []
    for row in samples:
        phase = row.get("phase", "")
        if phase == "after-hit-and-damage" or phase.startswith("settle-skipped-"):
            entry = {key: row.get(key) for key in ("seq", "tick", "phase", "projectileId", "projectileName", "attackKind", "observedHit",
                "damageDodgeStatus", "dodgeState", "damageResultNull", "hpBefore", "hpAfter", "observedDamage", "sourceZ", "muzzleWorldY", "bulletZ", "bulletY")}
            before, after, reported = (raw.number(row, key) for key in ("hpBefore", "hpAfter", "observedDamage"))
            entry["calculated_hp_delta"] = before - after if before is not None and after is not None else None
            if not positive(row, "projectileId") or row.get("observedHit") not in ("true", "false"):
                report["errors"].append("settlement projectile/actualHit evidence missing at seq " + row["seq"])
            if not raw.near(entry["calculated_hp_delta"], reported, 0.0001):
                report["errors"].append("HP delta missing or contradictory at seq " + row["seq"])
            settlements.append(entry)
        if row.get("areaPresent") == "true":
            pairs = (("cacheLeft", "areaXMin"), ("cacheRight", "areaXMax"), ("cacheTop", "areaYMin"), ("cacheBottom", "areaYMax"))
            if any(not raw.near(raw.number(row, cache), raw.number(row, rect)) for cache, rect in pairs):
                cache_differences.append({"seq": row["seq"], "tick": row["tick"], "phase": phase,
                    "owner": row.get("refreshOwner"), "raw": {key: row.get(key) for pair in pairs for key in pair}})
    report["settlements"] = settlements
    report["hit_counts"] = {"actual_hit": sum(row.get("observedHit") == "true" for row in settlements),
        "MISS": sum(row.get("damageDodgeStatus") == "MISS" for row in settlements),
        "NULL": sum(row.get("damageResultNull") == "true" for row in settlements),
        "positive_hp_delta": sum((row["calculated_hp_delta"] or 0) > 0 for row in settlements)}
    report["cache_getRect_differences"] = cache_differences
    report["cache_difference_limit"] = "Differences at arbitrary phases are observations; do not automatically classify them as collision defects."
    if not report["errors"]:
        report["observation_integrity"] = ("RAW_COMPLETE_IDENTITY_PENDING" if report["phase_coverage"] == "OBSERVED"
                                           else "PARTIAL_IDENTITY_PENDING")
    report["missing_evidence"].append("native identity and manual gameplay/visual/state-exit acceptance remain separate")
    return report


def validate_identity(identity_path: Path, manifest_path: Path, manifest: dict, report: dict) -> None:
    identity = json.loads(identity_path.read_text(encoding="utf-8-sig"))
    report["identity"] = identity
    def file_ok(item, label):
        path = Path(item.get("path", ""))
        if not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != item.get("sha256", "").lower():
            report["errors"].append("missing/drifted native evidence: " + label)
    if identity.get("schema") != "cfn514-live-identity.v1" or identity.get("run_id") != report["run_id"]:
        report["errors"].append("native identity schema/run mismatch")
    source = manifest.get("source_identity", {})
    if source.get("status") not in ("HEAD_MATCH", "HEAD_WITH_SCOPED_WORKTREE_CHANGES"):
        report["errors"].append("overlay source has no verified Git identity")
    if identity.get("source_commit") != source.get("actual_head") or identity.get("source_tree") != source.get("actual_tree"):
        report["errors"].append("native source commit/tree mismatch")
    if identity.get("overlay_manifest_sha256") != hashlib.sha256(manifest_path.read_bytes()).hexdigest():
        report["errors"].append("native identity is not bound to this overlay manifest")
    session = identity.get("session", {})
    if session.get("runtime_mode") != "isolated_candidate" or session.get("isolated_slot") != manifest.get("slot") or not session.get("session_epoch") or not isinstance(session.get("pid"), int) or session["pid"] <= 0:
        report["errors"].append("exact isolated Harness session identity missing")
    artifacts = identity.get("artifacts", {})
    keys = {"cs6", "fp20", "core", "entry_movie", "asLoader", "asLoaderShared", "asLoaderLogic", "loading_closure"}
    keys |= {Path(item["swf"]).stem for item in manifest.get("asset_targets", [])}
    for key in sorted(keys):
        file_ok(artifacts.get(key, {}), key)
    if not re.match(r"^12[.,]", str(artifacts.get("cs6", {}).get("version", ""))):
        report["errors"].append("actual CS6 executable version missing")
    movie = raw.unquote(report.get("runtime", {}).get("movieUrl") or "").replace("\\", "/").replace("|", ":")
    movie = re.sub(r"^file:/+", "", movie, flags=re.I).lower()
    expected = str(artifacts.get("entry_movie", {}).get("path", "")).replace("\\", "/").lstrip("/").lower()
    if movie != expected:
        report["errors"].append("running movie is not the hashed isolated entry")
    consumer = Path(identity.get("consumer_root", ""))
    for name, digest in manifest.get("overlay_sha256", {}).items():
        file_ok({"path": str(consumer / name.removeprefix("overlay/")), "sha256": digest}, name)
    for name, digest in manifest.get("original_sha256", {}).items():
        if "overlay/" + name not in manifest.get("overlay_sha256", {}):
            file_ok({"path": str(consumer / name), "sha256": digest}, "unchanged input / " + name)
    receipts = identity.get("compiler_receipts", [])
    required_receipts = {"asLoader", "asLoaderShared", "asLoaderLogic"} | {Path(item["swf"]).stem for item in manifest.get("asset_targets", [])}
    if Counter(receipt.get("artifact") for receipt in receipts) != Counter({key:1 for key in required_receipts}):
        report["errors"].append("compiler receipts do not cover the exact module/asset closure")
    for index, receipt in enumerate(receipts):
        for key in ("compiler_errors", "compile_output"):
            file_ok(receipt.get(key, {}), "compiler receipt " + str(index) + " / " + key)
        error_file = Path(receipt.get("compiler_errors", {}).get("path", ""))
        if error_file.is_file() and not re.fullmatch(r"\s*0\s+[^,\r\n]+,\s*0\s+[^,\r\n]+\s*", error_file.read_text(encoding="utf-8-sig")):
            report["errors"].append("compiler receipt is not 0/0")
    report["observation_integrity"] = ("INCOMPLETE" if report["errors"] else
        "BOUND_RAW_COMPLETE" if report.get("phase_coverage") == "OBSERVED" else "BOUND_RAW_PARTIAL")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--trace", type=Path, required=True)
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--run-id", required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--identity", type=Path)
    args = parser.parse_args()
    try:
        manifest = json.loads(args.manifest.read_text(encoding="utf-8-sig"))
        report = summarize(args.trace.read_text(encoding="utf-8-sig"), manifest, args.run_id)
        if args.identity:
            validate_identity(args.identity, args.manifest, manifest, report)
        else:
            report["errors"].append("native identity receipt not supplied")
            report["observation_integrity"] = "INCOMPLETE"
    except (OSError, ValueError, TypeError, KeyError) as error:
        report = {"schema":"cfn514-live-observations.v1", "run_id":args.run_id, "status":"INCONCLUSIVE",
                  "native_acceptance":"PENDING", "observation_integrity":"INCOMPLETE", "errors":[str(error)]}
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"status":report["status"], "observation_integrity":report["observation_integrity"], "output":str(args.out)}))
    return 3  # E03 has no automated native-acceptance success exit.


if __name__ == "__main__":
    raise SystemExit(main())
