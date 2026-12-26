"""Rebuild the gun atlas from the captured annotations, review deltas and live game assets.

No checkpoint, cached inventory, model call, Flash runtime or working directory convention is required.
"""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
from copy import deepcopy
import json
from pathlib import Path
import sys
from tempfile import NamedTemporaryFile

TOOLS_DIR = Path(__file__).resolve().parent
ROOT = TOOLS_DIR.parents[1]
OUT_ROOT = ROOT / "tmp/gun-atlas"
DATA_OUT = ROOT / "data/gun-atlas"

sys.path.insert(0, str(TOOLS_DIR))
import extract_inventory as source  # noqa: E402
import validate_atlas as va  # noqa: E402



def read_json(path: Path) -> dict:
    def unique(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError(f"{path}: duplicate key {key!r}")
            result[key] = value
        return result
    return json.loads(path.read_text(encoding="utf-8-sig"), object_pairs_hook=unique)


def merge_overrides(old: dict, edits: dict) -> dict:
    """Keep edits from other guns and earlier edits to other points of the same gun."""
    if not isinstance(edits, dict) or edits.get("schemaVersion", "1.0.0") != "1.0.0":
        raise ValueError("Invalid review document or version")
    merged = deepcopy(old)
    changes = edits.get("overrides", edits)
    if not isinstance(changes, dict):
        raise ValueError("Expected overrides object")
    for did, edit in changes.items():
        if not isinstance(edit, dict) or set(edit) - {"anchors", "humanStatus", "humanNote"}:
            raise ValueError(f"{did}: invalid review fields")
        current = merged.setdefault(did, {})
        if "anchors" in edit:
            points = edit["anchors"]
            if not isinstance(points, dict):
                raise ValueError(f"{did}: invalid anchors")
            current_points = current.setdefault("anchors", {})
            for key, pt in points.items():
                if (not va._is_finite_pt(pt) or set(pt) != {"x", "y"}
                        or any(isinstance(n, bool) for n in pt.values())):
                    raise ValueError(f"{did}/{key}: expected finite coordinates")
                if key in ("muzzle.visualTip", "modSockets.muzzleDevice"):
                    peer = "modSockets.muzzleDevice" if key == "muzzle.visualTip" else "muzzle.visualTip"
                    if peer in points and points[peer] != pt:
                        raise ValueError(f"{did}: visual tip and muzzle device disagree")
                    current_points[peer] = pt
                current_points[key] = pt
        if "humanStatus" in edit:
            if edit["humanStatus"] not in ("unreviewed", "approved", "edited"):
                raise ValueError(f"{did}: invalid review status")
            current["humanStatus"] = edit["humanStatus"]
        elif edit.get("anchors"):
            current["humanStatus"] = "edited"
        if "humanNote" in edit:
            if not isinstance(edit["humanNote"], str):
                raise ValueError(f"{did}: invalid review note")
            current["humanNote"] = edit["humanNote"]
    return merged


def apply_human_overrides(entries: dict[str, dict], ov_map: dict) -> None:
    for did, ov in ov_map.items():
        if did not in entries:
            raise ValueError(f"Unknown dressup in overrides: {did}")
        ent = entries[did]
        ann = ent["annotation"]
        anc = ann["anchors"]
        if isinstance(ov.get("anchors"), dict):
            path_map = {
                "muzzle.visualTip": lambda: anc["muzzle"].setdefault("visualTip", {"x": 0.0, "y": 0.0}),
                "ejectionPort": lambda: anc["ejectionPort"],
                "chargingHandle": lambda: anc.get("chargingHandle"),
                "magazine.wellCenter": lambda: anc["magazine"]["wellCenter"],
                "magazine.topSeat": lambda: anc["magazine"]["topSeat"],
                "magazine.bottomTip": lambda: anc["magazine"]["bottomTip"],
                "hands.mainHandGrip": lambda: anc["hands"]["mainHandGrip"],
                "hands.offHandSupport": lambda: anc["hands"]["offHandSupport"],
                "hands.reloadHandTarget": lambda: anc["hands"]["reloadHandTarget"],
                "modSockets.opticRail": lambda: anc["modSockets"]["opticRail"]["mountPoint"],
                "modSockets.muzzleDevice": lambda: anc["modSockets"]["muzzleDevice"]["mountPoint"],
                "modSockets.underbarrelRail": lambda: anc["modSockets"]["underbarrelRail"]["mountPoint"],
                "modSockets.sideRail": lambda: anc["modSockets"]["sideRail"]["mountPoint"],
                "modSockets.magExtension": lambda: anc["modSockets"]["magExtension"]["mountPoint"],
                "modSockets.railBase": lambda: anc["modSockets"]["railBase"]["mountPoint"],
                "modSockets.barrelPeripheral": lambda: anc["modSockets"]["barrelPeripheral"]["mountPoint"],
                "modSockets.charm": lambda: anc["modSockets"]["charm"]["mountPoint"],
            }
            for k, pt in ov["anchors"].items():
                getter = path_map.get(k)
                if not getter:
                    raise ValueError(f"{did}: unknown or read-only point {k}")
                tgt = getter()
                if tgt is None and k == "chargingHandle":
                    anc["chargingHandle"] = {"x": pt["x"], "y": pt["y"], "pullDirDeg": 180.0, "pullTravelPx": 12.0}
                elif isinstance(tgt, dict):
                    tgt["x"] = round(float(pt["x"]), 1)
                    tgt["y"] = round(float(pt["y"]), 1)
        if ov.get("humanStatus"):
            ent["audit"]["humanStatus"] = ov["humanStatus"]
            if ov["humanStatus"] in ("approved", "edited"):
                ent["audit"]["needsHumanReview"] = False
        if ov.get("humanNote") is not None:
            ent["audit"]["humanNote"] = ov["humanNote"]


def validate_entries(inv: dict, entries: dict) -> None:
    if inv["missingXmlSource"] or inv["swfAnomalies"]:
        raise ValueError(f"Invalid sources: {inv['missingXmlSource']}, {inv['swfAnomalies']}")
    diff = set(entries) ^ set(inv["dressups"])
    if diff:
        raise ValueError(f"Annotation coverage mismatch: {sorted(diff)}")
    for did, ent in entries.items():
        rec = inv["dressups"][did]
        ann = ent["annotation"]
        base = rec["inheritsFrom"]
        if base != ann.get("inheritsFrom") or (base and base not in entries):
            raise ValueError(f"{did}: annotation inheritance mismatch")
        checks = va.validate_gun_annotation(rec, ann, entries[base]["annotation"] if base else None)
        if not checks["passed"]:
            raise ValueError(f"{did}: {checks['errors']}")
        ent["audit"]["invariantChecks"] = checks
        if rec["svgAudit"]["unresolvedChildren"]:
            raise ValueError(f"{did}: unresolved child symbols {rec['svgAudit']['unresolvedChildren']}")
    for item, row in inv["itemsIndex"].items():
        for form in row["runtimeForms"].values():
            if form["dressupId"] not in entries:
                raise ValueError(f"{item}: runtime form missing from atlas")


def build_reload_families(inv: dict, entries: dict[str, dict]) -> dict:
    by_fam: dict[str, list[tuple[str, dict, dict]]] = defaultdict(list)
    for did, ent in sorted(entries.items()):
        fam = ent["annotation"]["classification"]["reloadFamilyId"]
        by_fam[fam].append((did, inv["dressups"][did], ent))

    families_out = {}
    for fam, members in sorted(by_fam.items(), key=lambda kv: -len(kv[1])):
        feed_ctr = Counter(ent["annotation"]["classification"]["feedMechanism"] for _, _, ent in members)
        act_ctr = Counter(ent["annotation"]["classification"]["actionType"] for _, _, ent in members)
        stage_ctr = Counter(tuple(ent["annotation"]["reloadEvents"]["stages"]) for _, _, ent in members)
        eject_ctr = Counter(ent["annotation"]["classification"]["shellEjectionTiming"] for _, _, ent in members)
        offhand_ctr = Counter(ent["annotation"]["anchors"]["hands"]["offHandSupport"]["role"] for _, _, ent in members)
        wtype_ctr = Counter(rec["weaponType"] for _, rec, _ in members)
        tube_cnt = sum(1 for _, rec, _ in members if rec["gameplayFlags"]["reloadType"] == "tube")
        lc_cnt = sum(1 for _, rec, _ in members if rec["gameplayFlags"]["hasLifecycle"])

        top_stages = list(stage_ctr.most_common(1)[0][0]) if stage_ctr else []
        families_out[fam] = {
            "reloadFamilyId": fam,
            "dressupCount": len(members),
            "itemCount": len({it for _, rec, _ in members for it in rec["items"]}),
            "dominantFeedMechanism": feed_ctr.most_common(1)[0][0] if feed_ctr else None,
            "dominantActionType": act_ctr.most_common(1)[0][0] if act_ctr else None,
            "dominantShellEjectionTiming": eject_ctr.most_common(1)[0][0] if eject_ctr else None,
            "dominantOffHandRole": offhand_ctr.most_common(1)[0][0] if offhand_ctr else None,
            "canonicalStages": top_stages,
            "tubeReloadCount": tube_cnt,
            "customLifecycleCount": lc_cnt,
            "weaponTypes": dict(wtype_ctr),
            "representativeDressups": [did for did, _, _ in members[:6]],
            "members": [
                {
                    "dressupId": did,
                    "primaryItem": rec["primaryItem"],
                    "weaponType": rec["weaponType"],
                    "reloadType": rec["gameplayFlags"]["reloadType"],
                    "hasLifecycle": rec["gameplayFlags"]["hasLifecycle"],
                    "variantRole": rec["variantRole"],
                    "inheritsFrom": rec["inheritsFrom"],
                }
                for did, rec, _ in members
            ],
        }

    return {
        "schemaVersion": "1.0.0",
        "generatedAt": inv["capturedAt"],
        "totalFamilies": len(families_out),
        "totalDressups": len(entries),
        "families": families_out,
    }


def build_svg_feasibility(inv: dict, entries: dict[str, dict]) -> dict:
    by_pkg: dict[str, dict] = {}
    tier_totals = Counter()
    blocker_totals = Counter()
    source_kind_totals = Counter()

    for did, rec in sorted(inv["dressups"].items()):
        swf = rec["asset"]["swf"]
        sa = rec["svgAudit"]
        tier = sa["tier"]
        sk = sa.get("sourceKind", "UNKNOWN")
        tier_totals[tier] += 1
        source_kind_totals[sk] += 1
        for b in sa.get("blockers") or []:
            blocker_totals[b.split(":", 1)[0]] += 1

        pkg = by_pkg.setdefault(swf, {
            "swf": swf,
            "sourceKind": sk,
            "dressupCount": 0,
            "tiers": {"A": 0, "B": 0, "C": 0},
            "existingMagInstances": 0,
            "multiFrameCount": 0,
            "blockers": Counter(),
            "dressups": [],
        })
        pkg["dressupCount"] += 1
        pkg["tiers"][tier] = pkg["tiers"].get(tier, 0) + 1
        if sa.get("hasExistingMagInstance"):
            pkg["existingMagInstances"] += 1
        if rec["asset"]["frameCount"] > 1:
            pkg["multiFrameCount"] += 1
        for b in sa.get("blockers") or []:
            pkg["blockers"][b.split(":", 1)[0]] += 1

        ent = entries.get(did)
        pkg["dressups"].append({
            "dressupId": did,
            "primaryItem": rec["primaryItem"],
            "tier": tier,
            "rootTier": sa["rootTier"],
            "rootBlockers": sa["rootBlockers"],
            "childBlockers": sa["childBlockers"],
            "unresolvedChildren": sa["unresolvedChildren"],
            "sourceConflict": rec["asset"]["sourceConflict"],
            "blockers": sa.get("blockers") or [],
            "xmlEntry": sa.get("xmlEntry"),
            "layerCount": sa.get("layerCount", 0),
            "shapeCount": sa.get("shapeCount", 0),
            "nonMarkerInstanceCount": sa.get("nonMarkerInstanceCount", 0),
            "hasExistingMagInstance": sa.get("hasExistingMagInstance", False),
            "frameCount": rec["asset"]["frameCount"],
            "variantRole": rec["variantRole"],
            "inheritsFrom": rec["inheritsFrom"],
            "feedMechanism": ent["annotation"]["classification"]["feedMechanism"] if ent else None,
            "reloadFamilyId": ent["annotation"]["classification"]["reloadFamilyId"] if ent else None,
        })

    # Convert Counters to plain dicts & sort packages by count desc
    pkg_list = []
    for swf, p in sorted(by_pkg.items(), key=lambda kv: -kv[1]["dressupCount"]):
        p["blockers"] = dict(p["blockers"])
        pkg_list.append(p)

    return {
        "schemaVersion": "1.0.0",
        "generatedAt": inv["capturedAt"],
        "summary": {
            "totalDressups": len(inv["dressups"]),
            "totalPackages": len(pkg_list),
            "tiers": dict(tier_totals),
            "rootTiers": dict(Counter(r["svgAudit"]["rootTier"] for r in inv["dressups"].values())),
            "sourceConflicts": sum(bool(r["asset"]["sourceConflict"]) for r in inv["dressups"].values()),
            "muzzleConflicts": [did for did, r in inv["dressups"].items()
                                if (r["asset"]["sourceConflict"] or {}).get("muzzleMismatch")],
            "scope": "static risk screening only; no segmentation or SVG roundtrip verified",
            "sourceKinds": dict(source_kind_totals),
            "blockerCounts": dict(blocker_totals),
            "swfAnomalies": inv.get("swfAnomalies", []),
            "missingXmlSource": inv.get("missingXmlSource", []),
        },
        "packages": pkg_list,
    }


def build_documents(inv: dict, entries: dict) -> dict:
    validate_entries(inv, entries)
    # Assemble canonical atlas.v1.json
    atlas_dressups = {}
    stats = Counter()
    for did in sorted(entries.keys()):
        rec = inv["dressups"][did]
        ent = entries[did]
        aud = ent["audit"]
        stats["total"] += 1
        if aud["invariantChecks"]["passed"]:
            stats["hardValid"] += 1
        else:
            stats["hardErrors"] += 1
        if aud["needsHumanReview"]:
            stats["needsHumanReview"] += 1
        stats[f"verdict_{aud.get('criticVerdict', 'NONE')}"] += 1
        if aud.get("stage4ArbiterModel"):
            stats["arbiterProcessed"] += 1
        if ent["annotation"]["anchors"]["muzzle"].get("swfMarkerMisaligned"):
            stats["swfMuzzleMisaligned"] += 1

        atlas_dressups[did] = {
            "dressupId": did,
            "identity": {
                "primaryItem": rec["primaryItem"],
                "primaryDisplayName": rec["primaryDisplayName"],
                "items": rec["items"],
                "slotUse": rec["slotUse"],
                "weaponType": rec["weaponType"],
                "variantRole": rec["variantRole"],
                "variantKey": rec["variantKey"],
                "inheritsFrom": rec["inheritsFrom"],
            },
            "provenance": {
                "swf": rec["asset"]["swf"],
                "sourceConflict": rec["asset"]["sourceConflict"],
                "symbolName": rec["asset"]["symbolName"],
                "swfSha256": rec["asset"]["swfSha256"],
                "sourceKind": rec["svgAudit"].get("sourceKind"),
                "xmlEntry": rec["svgAudit"].get("xmlEntry"),
                "frameCount": rec["asset"]["frameCount"],
                "pngUri": rec["asset"]["pngUri"],
                "zoom": rec["asset"]["zoom"],
                "originX": rec["asset"]["originX"],
                "originY": rec["asset"]["originY"],
                "contentBboxFlash": rec["asset"]["contentBboxFlash"],
                "existingMarkers": {k: {"x": v["x"], "y": v["y"]} for k, v in rec["existingMarkers"].items()},
            },
            "gameplayFlags": rec["gameplayFlags"],
            "svgAudit": {
                "tier": rec["svgAudit"]["tier"],
                "rootTier": rec["svgAudit"]["rootTier"],
                "hasChildBlockers": bool(rec["svgAudit"]["childBlockers"]),
                "blockers": rec["svgAudit"].get("blockers") or [],
                "layerCount": rec["svgAudit"].get("layerCount", 0),
                "shapeCount": rec["svgAudit"].get("shapeCount", 0),
                "nonMarkerInstanceCount": rec["svgAudit"].get("nonMarkerInstanceCount", 0),
                "hasExistingMagInstance": rec["svgAudit"].get("hasExistingMagInstance", False),
            },
            "classification": ent["annotation"]["classification"],
            "anchors": ent["annotation"]["anchors"],
            "reloadEvents": ent["annotation"]["reloadEvents"],
            "confidence": ent["annotation"]["confidence"],
            "notes": ent["annotation"].get("notes", ""),
            "audit": aud,
        }

    atlas_doc = {
        "schemaVersion": "1.0.0",
        "generatedAt": inv["capturedAt"],
        "coordinateSystem": json.loads((TOOLS_DIR / "schema.json").read_text(encoding="utf-8"))["coordinateSystem"],
        "scope": inv["scope"],
        "counts": {
            "includedItems": inv["counts"]["includedItems"],
            "excludedItems": inv["counts"]["excludedItems"],
            "expectedDressups": inv["counts"]["uniqueDressups"],
            "annotatedDressups": len(atlas_dressups),
            "missingDressups": 0,
            "hardValid": stats["hardValid"],
            "hardErrors": stats["hardErrors"],
            "needsHumanReview": stats["needsHumanReview"],
            "arbiterProcessed": stats["arbiterProcessed"],
            "swfMuzzleMisaligned": stats["swfMuzzleMisaligned"],
            "criticAdjusted": stats["verdict_ADJUSTED"],
            "criticEscalated": stats["verdict_ESCALATED"],
            "criticPass": stats["verdict_PASS"],
        },
        "excludedItems": inv["excludedItems"],
        "visualMods": inv["visualMods"],
        "itemsIndex": inv["itemsIndex"],
        "dressups": atlas_dressups,
    }
    return {
        "atlas.v1.json": atlas_doc,
        "reload-families.v1.json": build_reload_families(inv, entries),
        "svg-feasibility.v1.json": build_svg_feasibility(inv, entries),
    }


def build_review(inv: dict, entries: dict, directory: Path, skip_sheets: bool) -> None:
    import build_review_ui as bru
    import render_visuals as rv
    directory.mkdir(parents=True, exist_ok=True)
    inv_path = directory / "inventory.json"
    inv_path.write_bytes(encoded_json(inv))
    for did, ent in entries.items():
        rec = inv["dressups"][did]
        packet = directory / "packets" / rec["slug"]
        packet.mkdir(parents=True, exist_ok=True)
        rv.render_grid(rec, packet / "grid.png")
        rv.render_overlay(rec, ent["annotation"], packet / "overlay_v2.png",
                          zoom_png=packet / "overlay_v2_zoom.png", badge=ent["audit"]["humanStatus"])
    bru.build_review_html(inv_path, entries, directory / "fleet_review.html", title=f"CF7 Gun Atlas ({len(entries)})")
    # Per-weaponType contact sheets + Top-24 Risk sheet
    if not skip_sheets and entries:
        sheets_dir = directory / "contact_sheets"
        top_risk = sorted(entries.items(), key=lambda kv: -kv[1]["audit"]["riskScore"])[:24]
        rv.render_contact_sheet(
            [directory / "packets" / inv["dressups"][did]["slug"] / "overlay_v2.png" for did, _ in top_risk],
            sheets_dir / "fleet_top24_risk_sheet.png",
            cols=3,
            tile_w=540,
        )
        by_wt: dict[str, list[Path]] = defaultdict(list)
        for did in sorted(entries.keys()):
            rec = inv["dressups"][did]
            by_wt[rec["weaponType"]].append(directory / "packets" / rec["slug"] / "overlay_v2.png")
        for wt, paths in sorted(by_wt.items()):
            # Cap sheets to 24 tiles per image so each sheet stays crisp and viewable
            for page_i in range(0, len(paths), 24):
                chunk = paths[page_i : page_i + 24]
                sfx = f"_p{page_i//24 + 1}" if len(paths) > 24 else ""
                rv.render_contact_sheet(chunk, sheets_dir / f"family_{wt}{sfx}.png", cols=4, tile_w=460)



def encoded_json(document: dict) -> bytes:
    return (json.dumps(document, ensure_ascii=False, allow_nan=False, indent=2) + "\n").encode("utf-8")


def install(path: Path, payload: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.is_file() and path.read_bytes() == payload:
        return
    with NamedTemporaryFile(dir=path.parent, delete=False) as temp:
        temp.write(payload)
    Path(temp.name).replace(path)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out-dir", type=Path, default=DATA_OUT, help="Destination for four derived documents")
    parser.add_argument("--check", action="store_true", help="Compare complete in-memory rebuild, write nothing")
    parser.add_argument("--apply-overrides", type=Path, help="Merge offline review edits into overrides.v1.json")
    parser.add_argument("--review-dir", type=Path, help="Render optional offline workbench and overlays")
    parser.add_argument("--skip-sheets", action="store_true")
    args = parser.parse_args()
    if args.check and (args.apply_overrides or args.review_dir):
        parser.error("--check cannot be combined with writes")
    if args.apply_overrides and args.out_dir.resolve() != DATA_OUT.resolve():
        parser.error("Review edits must be applied to the canonical source directory")
    review_path = DATA_OUT / "overrides.v1.json"
    source_doc = read_json(DATA_OUT / "annotations.v1.json")
    edits = merge_overrides({}, read_json(review_path))
    if args.apply_overrides:
        edits = merge_overrides(edits, read_json(args.apply_overrides))
    entries = source_doc["entries"]
    apply_human_overrides(entries, edits)
    inv = source.collect_inventory()
    inv["capturedAt"] = source_doc["capturedAt"]
    documents = build_documents(inv, entries)
    payloads = {name: encoded_json(doc) for name, doc in documents.items()}
    payloads["schema.v1.json"] = (TOOLS_DIR / "schema.json").read_text(encoding="utf-8").encode("utf-8")
    if args.check:
        stale = []
        for name, payload in payloads.items():
            path = args.out_dir / name
            if not path.is_file() or path.read_bytes().replace(b"\r\n", b"\n") != payload:
                stale.append(name)
        if stale:
            raise SystemExit(f"Stale or missing atlas documents: {stale}")
    else:
        if args.apply_overrides:
            install(review_path, encoded_json({"schemaVersion": "1.0.0", "overrides": edits}))
        for name, payload in payloads.items():
            install(args.out_dir / name, payload)
        if args.review_dir:
            build_review(inv, entries, args.review_dir, args.skip_sheets)
    print("CHECK PASS" if args.check else "BUILD PASS", documents["atlas.v1.json"]["counts"])
    summary = documents["svg-feasibility.v1.json"]["summary"]
    print("Recursive screen:", summary["tiers"], "Source conflicts:", summary["sourceConflicts"],
          "Muzzle conflicts:", summary["muzzleConflicts"])


if __name__ == "__main__":
    main()
