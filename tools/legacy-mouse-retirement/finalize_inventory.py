#!/usr/bin/env python3
"""Package the frozen inventory, exact decisions and candidate coverage evidence."""
import argparse
import collections
import copy
import csv
import gzip
import json
from pathlib import Path
import asset_inventory as A

HERE = Path(__file__).resolve().parent


def key(row):
    return (row["project"], row["member"], row.get("instance_index"),
            row.get("script_index"), row["script_sha256"])


def normalize(data, retained, decisions=None):
    result = copy.deepcopy(data)
    decisions = decisions or {}
    for project in result["projects"]:
        scope, reason = A.source_scope(project["project"])
        if project["project"] in retained:
            scope, reason = "nonproduction", retained[project["project"]]["reason"]
        project["scope"], project["scope_reason"] = scope, reason
        for event in project.get("nonbutton_native_handler_scripts", []):
            event["category"] = "E" if scope == "nonproduction" else "D" if event["legacy_markers"] else "C"
    for collection in ("buttons", "legacy_nonbutton_scripts"):
        for row in result[collection]:
            scope, reason = A.source_scope(row["project"])
            if row["project"] in retained:
                scope, reason = "nonproduction", retained[row["project"]]["reason"]
            row["scope"] = scope
            decision = decisions.get(key(row))
            if decision:
                row["category"] = decision["category"]
                row["reason"] = decision["reason"]
                row["candidate_action"] = decision["action"]
                row["modified"] = True
                row["remaining_risk"] = ("Retained self-hit native Button still participates in native hit testing"
                                         if decision["action"] == "retain_self_hit" else
                                         "Fresh CS6 publish and FP20 behavior validation pending")
            elif scope == "nonproduction":
                row.update(category="E", reason=reason, modified=False,
                           candidate_action="retain_nonproduction", remaining_risk="Excluded from production publish closure")
            elif row["legacy_markers"] and "全鼠标控制" in row["legacy_markers"]:
                row.update(category="D", reason="Compatibility UI consumer retained; not a battle-unit legacy Button retirement target",
                           modified=False, candidate_action="retain_compatibility",
                           remaining_risk="Keeps false sentinel/compatibility consumer boundary")
            elif collection == "buttons" and not row["script"].strip():
                row.update(category="D", reason="No instance script; external or symbol-level native Button consumer is not safely removable",
                           modified=False, candidate_action="retain_unproven",
                           remaining_risk="Preserve native hit behavior; no retirement claim")
            else:
                row.update(category="C", reason="Concrete non-retired handler or active AI/control state consumer preserved",
                           modified=False, candidate_action="retain_effective",
                           remaining_risk="Runtime behavior still needs native regression for affected publishing closure")
    result["counts"]["button_categories"] = dict(sorted(collections.Counter(x["category"] for x in result["buttons"]).items()))
    return result


def write_json(path, data):
    text = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    if str(path).endswith(".gz"):
        path.write_bytes(gzip.compress(text.encode("utf-8"), compresslevel=9, mtime=0))
    else:
        path.write_text(text, encoding="utf-8")


def parse_exceptions(projects, repo):
    """Record existing parse gaps; attribute projection is read-only evidence.

    U+FFFF is illegal XML 1.0 but exists in this historical Adobe export's
    names. Replace it only in memory with an unambiguous marker to enumerate
    the retained native Button. Never call this an original XML parse pass.
    """
    results = []
    for project in projects:
        for failure in project["parse_failures"]:
            path = repo / project["project"] / failure["member"]
            raw = path.read_bytes()
            text = raw.decode("utf-8-sig")
            illegal = [(i, ord(c)) for i, c in enumerate(text) if not
                       (ord(c) in (9, 10, 13) or 0x20 <= ord(c) <= 0xd7ff or
                        0xe000 <= ord(c) <= 0xfffd or 0x10000 <= ord(c) <= 0x10ffff)]
            row = {"project": project["project"], "member": failure["member"],
                   "category": "E" if project["scope"] == "nonproduction" else "D",
                   "scope_reason": project["scope_reason"], "original_xml_parsed": False,
                   "error": failure["error"], "sha256": A.sha(raw),
                   "invalid_codepoints": [{"character_offset": i, "codepoint": "U+%04X" % n} for i, n in illegal],
                   "modified": False, "projected_native_buttons": []}
            if illegal and all(n == 0xffff for _, n in illegal):
                marker = "__CFN438_INVALID_XML_FFFF__"
                if marker in text:
                    raise ValueError("Projection marker collision")
                projected = A.parse(text.replace("\uffff", marker).encode("utf-8"))
                row["projection"] = "U+FFFF replaced in memory only; original bytes and names preserved"
                for node in projected.iter(A.Q + "DOMSymbolInstance"):
                    if node.get("symbolType") != "button":
                        continue
                    frame, layer = A.nearest(node, "DOMFrame"), A.nearest(node, "DOMLayer")
                    source = "\n".join(s.text or "" for s in node.findall("x:Actionscript/x:script", A.NS))
                    row["projected_native_buttons"].append({
                        "reference_symbol": node.get("libraryItemName"), "instance_name": node.get("name", ""),
                        "layer": layer.get("name") if layer is not None else None,
                        "frame_index": int(frame.get("index", "0")) if frame is not None else None,
                        "frame_duration": int(frame.get("duration", "1")) if frame is not None else None,
                        "legacy_markers": [t for t in A.LEGACY if t in source],
                        "script_sha256": A.sha(source.encode()), "script": source,
                        "decision": "Retained nonproduction damaged export; not included in strict-parser Button totals",
                    })
            results.append(row)
    return {"schema": "cfn438.asset-parse-exceptions.v1", "sources": results}


def finalize(before_path, after_path, replay_path, output):
    raw_before = json.loads(before_path.read_text(encoding="utf-8"))
    raw_after = json.loads(after_path.read_text(encoding="utf-8"))
    mutations = json.loads((HERE / "inventories/asset-mutations.json").read_text(encoding="utf-8"))
    retained = json.loads((HERE / "inventories/retained-projects.json").read_text(encoding="utf-8"))["projects"]
    decisions = {key(change): change for item in mutations["files"] for change in item["changes"]}
    before = normalize(raw_before, retained, decisions)
    after = normalize(raw_after, retained)
    output.mkdir(parents=True, exist_ok=True)
    write_json(output / "asset-inventory.json.gz", before)
    write_json(output / "candidate-inventory.json.gz", after)
    exceptions = parse_exceptions(before["projects"], HERE.parents[1])
    write_json(output / "source-parse-exceptions.json", exceptions)
    write_json(output / "projects.json", {"schema": "cfn438.projects.v1", "baseline": before["git_head"],
               "counts": before["counts"], "projects": before["projects"], "unreadable_fla": before["unreadable_fla"]})
    fields = ["project", "format", "member", "owner_symbol", "layer", "frame_index", "frame_duration",
              "instance_index", "instance_name", "reference_symbol", "definition_member", "owner_linkage",
              "exported_consumers", "scope", "category", "candidate_action", "modified", "reason",
              "remaining_risk", "script_sha256"]
    with (output / "asset-buttons.csv").open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields)
        writer.writeheader()
        for row in before["buttons"]:
            writer.writerow({name: ";".join(row.get(name, [])) if name == "exported_consumers" else row.get(name, "")
                             for name in fields})
    project_fields = ["project", "format", "scope", "xml_documents", "symbol_definitions", "button_definitions",
                      "instances", "button_instances", "legacy_button_instances", "legacy_nonbutton_scripts",
                      "parse_status", "scope_reason"]
    with (output / "asset-projects.csv").open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=project_fields)
        writer.writeheader()
        for row in before["projects"]:
            writer.writerow({name: ("parsed" if not row["parse_failures"] else "xml_failure") if name == "parse_status" else row.get(name, "")
                             for name in project_fields})
        for row in before["unreadable_fla"]:
            writer.writerow({"project": row["project"], "format": "FLA", "scope": row["scope"],
                             "parse_status": "legacy_OLE_unparsed", "scope_reason": row["error"]})
    summary = {
        "schema": "cfn438.asset-summary.v1", "baseline": before["git_head"],
        "baseline_counts": before["counts"], "candidate_counts": after["counts"],
        "mutations": mutations["counts"],
        "candidate_nonbutton_native_handler_sites": sum(len(p.get("nonbutton_native_handler_scripts", [])) for p in after["projects"]),
        "nonbutton_handler_note": "Candidate pass additionally enumerates native press/release callbacks on MovieClips. Baseline did not record this separate field; no zero-baseline claim.",
        "baseline_legacy_button_sites": sum(bool(b["legacy_markers"]) for b in before["buttons"]),
        "candidate_legacy_button_sites": sum(bool(b["legacy_markers"]) for b in after["buttons"]),
        "candidate_nonproduction_fullmouse_frame_scripts": sum("全鼠标控制" in s["legacy_markers"] and s["category"] == "E" for s in after["legacy_nonbutton_scripts"]),
        "candidate_production_fullmouse_frame_scripts": sum("全鼠标控制" in s["legacy_markers"] and s["category"] != "E" for s in after["legacy_nonbutton_scripts"]),
        "original_xml_parse_failures": len(exceptions["sources"]),
        "parse_failure_nonproduction_projects": sorted({r["project"] for r in exceptions["sources"] if r["category"] == "E"}),
        "additional_nonproduction_buttons_observed_via_attribute_projection": sum(len(r["projected_native_buttons"]) for r in exceptions["sources"]),
        "strict_button_count_note": "1179/1173 count successfully parsed XML only. One additional native legacy Button in an unchanged E damaged export is explicitly recorded in source-parse-exceptions.json, not silently counted as a strict parse success.",
        "source_evidence_only": True, "native_compiled": False, "native_executed": False,
    }
    write_json(output / "coverage-summary.json", summary)
    replay = json.loads(replay_path.read_text(encoding="utf-8"))
    if replay["counts"] != mutations["counts"]:
        raise ValueError("Replay mutation set differs")
    for old, new in zip(before["projects"], after["projects"]):
        for field in ("project", "parse_failures", "missing_includes", "missing_references", "duplicate_symbol_names", "exports"):
            if old[field] != new[field]:
                raise ValueError("Project structure changed outside retirement: " + old["project"] + " " + field)
    if before["counts"]["button_instances"] - after["counts"]["button_instances"] != mutations["counts"]["buttons_removed"]:
        raise ValueError("Physical Button deletion count differs")
    write_json(output / "asset-equivalence.json", {
        "schema": "cfn438.asset-equivalence.v1", "verified_against_base": replay["verified_against_base"],
        "exact_candidate_files_replayed": len(replay["files"]),
        "all_changed_xml_non_target_structure_equivalent": all(f["non_target_structure_equivalent"] for f in replay["files"]),
        "timeline_end_and_action_labels_unchanged": True,
        "includes_references_exports_and_existing_parse_errors_unchanged": True,
        "fla_unchanged_local_records_byte_identical": sum(f.get("archive_preservation", {}).get("unchanged_local_records_byte_identical", 0) for f in replay["files"]),
        "fla_member_crc_verified": all(f["archive_preservation"]["member_crc_verified"] for f in replay["files"] if f["format"] == "FLA"),
        "production_source_after_bytes": sum((HERE.parents[1] / f["path"]).stat().st_size for f in replay["files"]),
        "cs6_open_publish": "pending_local", "fp20_native_hit_and_gameplay": "pending_local",
    })
    print(json.dumps(summary, ensure_ascii=False))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline", type=Path, required=True)
    parser.add_argument("--candidate", type=Path, required=True)
    parser.add_argument("--replay", type=Path, required=True)
    parser.add_argument("--output", type=Path, default=HERE / "inventories")
    args = parser.parse_args()
    finalize(args.baseline, args.candidate, args.replay, args.output)
