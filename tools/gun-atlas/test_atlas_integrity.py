"""Deterministic integrity & schema regression suite for data/gun-atlas/ canonical deliverables.

Run: python -X utf8 -B tools/gun-atlas/test_atlas_integrity.py
"""
from __future__ import annotations

import json
from copy import deepcopy
from hashlib import sha256
import math
from pathlib import Path
import sys
import xml.etree.ElementTree as ET

TOOLS_DIR = Path(__file__).resolve().parent
ROOT = TOOLS_DIR.parents[1]
DATA_DIR = ROOT / "data/gun-atlas"
ITEMS_DIR = ROOT / "data/items"

sys.path.insert(0, str(TOOLS_DIR))
import compile_atlas_deliverables as compiler  # noqa: E402
import extract_inventory as source  # noqa: E402


def require(cond: bool, msg: str) -> None:
    if not cond:
        raise AssertionError(msg)


def check_reviews() -> None:
    did = "枪-长枪-AK47"
    base = compiler.read_json(DATA_DIR / "annotations.v1.json")["entries"][did]
    old = {did: {"anchors": {"hands.mainHandGrip": {"x": 1.5, "y": 2}}, "humanNote": "keep"}}
    new = {did: {"anchors": {"muzzle.visualTip": {"x": 3, "y": 4}}}}
    merged = compiler.merge_overrides(old, {"schemaVersion": "1.0.0", "overrides": new})
    require(compiler.merge_overrides(merged, merged) == merged, "review merge not idempotent")
    edits = {did: deepcopy(base)}
    compiler.apply_human_overrides(edits, merged)
    anc = edits[did]["annotation"]["anchors"]
    require(anc["hands"]["mainHandGrip"]["x"] == 1.5 and edits[did]["audit"]["humanNote"] == "keep",
            "earlier review lost")
    require(anc["muzzle"]["x"] == base["annotation"]["anchors"]["muzzle"]["x"]
            and anc["modSockets"]["muzzleDevice"]["mountPoint"] == anc["muzzle"]["visualTip"]
            and anc["muzzle"]["visualTip"]["y"] == 4, "visual tip update modified SWF pin or lost socket")
    for bad in [{"invalid": {}}, {did: {"anchors": {"muzzle": {"x": 0, "y": 0}}}},
                {did: {"anchors": {"bad": {"x": 0, "y": 0}}}},
                {did: {"anchors": {"ejectionPort": {"x": float("nan"), "y": 0}}}}]:
        try:
            compiler.apply_human_overrides({did: deepcopy(base)}, compiler.merge_overrides({}, bad))
        except ValueError:
            continue
        raise AssertionError(f"invalid review accepted: {bad}")


def main() -> None:
    check_reviews()
    atlas_p = DATA_DIR / "atlas.v1.json"
    rf_p = DATA_DIR / "reload-families.v1.json"
    svg_p = DATA_DIR / "svg-feasibility.v1.json"
    schema_p = DATA_DIR / "schema.v1.json"

    for p in (atlas_p, rf_p, svg_p, schema_p):
        require(p.is_file(), f"Missing canonical deliverable: {p}")

    atlas = json.loads(atlas_p.read_text(encoding="utf-8"))
    rf = json.loads(rf_p.read_text(encoding="utf-8"))
    svg = json.loads(svg_p.read_text(encoding="utf-8"))
    schema = json.loads(schema_p.read_text(encoding="utf-8"))
    enums = schema["enums"]

    # 1. Cross-check against live data/items/list.xml
    excluded_types = {"近战", "压制近战", "弓弩"}
    list_root = ET.parse(ITEMS_DIR / "list.xml").getroot()
    live_items = set()
    live_dressups = set()
    for el in list_root.findall("items"):
        fn = (el.text or "").strip()
        if not (fn.startswith("武器_") and "_刀_" not in fn):
            continue
        for item in ET.parse(ITEMS_DIR / fn).getroot().findall("item"):
            if (item.findtext("use") or "").strip() not in ("长枪", "手枪", "手枪2"):
                continue
            if (item.get("weapontype") or "").strip() in excluded_types:
                continue
            live_items.add((item.findtext("name") or "").strip())
            index = atlas["itemsIndex"][item.findtext("name")]
            base = item.find("data")
            require(index["baseDressup"] == base.findtext("dressup"), f"{index['itemName']}: wrong base")
            keys = {child.tag for child in item if child.tag == "data" or child.tag.startswith("data_")}
            require(set(index["forms"]) == keys and set(index["variants"]) == keys - {"data"},
                    f"{index['itemName']}: tier list mismatch")
            for ch in item:
                if ch.tag == "data" or ch.tag.startswith("data_"):
                    d = (ch.findtext("dressup") or base.findtext("dressup")).strip()
                    form = index["forms"][ch.tag]
                    require(form["dressupId"] == d, f"wrong dressup: {index['itemName']}/{ch.tag}")
                    flags = form["gameplayFlags"]
                    for field in ("allowedModTags", "blockedTags", "inherentTags"):
                        expected = [v.strip() for v in (item.findtext(field) or "").split(",") if v.strip()]
                        if field == "allowedModTags" and item.find(field) is None:
                            expected = None
                        require(flags[field] == expected, f"{d}: incorrect {field}")
                    for field in ("interval", "power", "singleshoot", "capacity"):
                        expected = ch.findtext(field, base.findtext(field, ""))
                        require(str(flags[field]) == expected, f"{d}: stale {field}")
                    explicit = ch.findtext("modslot", base.findtext("modslot"))
                    level = int(base.findtext("level"))
                    expected_slot = int(explicit) if explicit is not None else 1 + (level < 30) + (level < 12)
                    require(flags["modslot"] == explicit and flags["effectiveModslot"] == expected_slot,
                            f"{d}: wrong slot count")
                    require(flags["hasSubweapon"] == (item.find("subweapon") is not None),
                            f"{d}: wrong subweapon flag")
                    if d:
                        live_dressups.add(d)

    atlas_dressups = atlas["dressups"]
    atlas_items = set(atlas["itemsIndex"].keys())

    require(live_items == atlas_items, f"Item set mismatch: missing={live_items - atlas_items}, extra={atlas_items - live_items}")
    require(live_dressups == set(atlas_dressups.keys()), f"Dressup set mismatch: missing={live_dressups - set(atlas_dressups.keys())}")
    require(atlas["counts"]["missingDressups"] == 0, "atlas.counts.missingDressups must be 0")
    require(atlas["counts"]["hardErrors"] == 0, f"atlas.counts.hardErrors must be 0, got {atlas['counts']['hardErrors']}")
    require(source.tag_list(ET.fromstring("<item><allowedModTags/></item>"), "allowedModTags") == [],
            "empty allowlist must not grant open installation")
    index = atlas["itemsIndex"]
    uzi, king = [index[n] for n in ("极品UZI战术版", "极品UZI的KING版")]
    require(uzi["baseDressup"] == king["baseDressup"]
            and uzi["forms"]["data"]["gameplayFlags"] != king["forms"]["data"]["gameplayFlags"],
            "shared skin owners collapsed")
    require(index["雷明登870双态型"]["runtimeForms"]["slugForm"]["dressupId"] ==
            index["雷明登870急速型"]["baseDressup"], "slug alias missing")
    swf_hashes = {}

    # 2. Validate every dressup entry's invariants, provenance, inheritance, and enums
    for did, d in sorted(atlas_dressups.items()):
        cls = d["classification"]
        anc = d["anchors"]
        prov = d["provenance"]
        ident = d["identity"]

        require(cls["feedMechanism"] in enums["feedMechanism"], f"{did}: invalid feedMechanism {cls['feedMechanism']}")
        require(cls["actionType"] in enums["actionType"], f"{did}: invalid actionType {cls['actionType']}")
        require(cls["reloadFamilyId"] in enums["reloadFamilyId"], f"{did}: invalid reloadFamilyId {cls['reloadFamilyId']}")
        require(cls["shellEjectionTiming"] in enums["shellEjectionTiming"], f"{did}: invalid shellEjectionTiming")
        path = ROOT / prov["swf"]
        if path not in swf_hashes:
            swf_hashes[path] = sha256(path.read_bytes()).hexdigest()
        require(prov["swfSha256"] == swf_hashes[path], f"{did}: stale swfSha256")
        point = prov["existingMarkers"].get("枪口位置") or prov["existingMarkers"].get("枪口位置0")
        require(point and all(anc["muzzle"][k] == point[k] for k in ("x", "y")), f"{did}: SWF muzzle drift")
        require(anc["muzzle"]["visualTip"] == anc["modSockets"]["muzzleDevice"]["mountPoint"],
                f"{did}: visual tip and socket disagree")
        key = ident["variantKey"] or "data"
        require(d["gameplayFlags"] == index[ident["primaryItem"]]["forms"][key]["gameplayFlags"],
                f"{did}: dressup flags do not reflect primary owner")
        require((ROOT / prov["pngUri"]).is_file(), f"{did}: missing pngUri {prov['pngUri']}")

        # Inheritance link integrity
        if ident["inheritsFrom"]:
            require(ident["inheritsFrom"] in atlas_dressups, f"{did}: broken inheritsFrom {ident['inheritsFrom']}")

        # Coordinate finiteness on all anchors
        for pt_name, pt in [
            ("muzzle", anc["muzzle"]),
            ("visualTip", anc["muzzle"]["visualTip"]),
            ("ejectionPort", anc["ejectionPort"]),
            ("mag.wellCenter", anc["magazine"]["wellCenter"]),
            ("mag.topSeat", anc["magazine"]["topSeat"]),
            ("mag.bottomTip", anc["magazine"]["bottomTip"]),
            ("hands.main", anc["hands"]["mainHandGrip"]),
            ("hands.off", anc["hands"]["offHandSupport"]),
            ("hands.reload", anc["hands"]["reloadHandTarget"]),
        ]:
            require(
                isinstance(pt.get("x"), (int, float)) and isinstance(pt.get("y"), (int, float))
                and math.isfinite(pt["x"]) and math.isfinite(pt["y"]),
                f"{did}: non-finite {pt_name}: {pt}",
            )
        require(len(anc["modSockets"]) == 8, f"{did}: expected 8 modSockets")
        require(len(d["reloadEvents"]["stages"]) >= 1, f"{did}: empty reloadEvents.stages")

    # 3. Validate reload-families.v1.json exact partition
    rf_members = [m["dressupId"] for fam in rf["families"].values() for m in fam["members"]]
    require(len(rf_members) == len(atlas_dressups) and set(rf_members) == set(atlas_dressups.keys()),
            f"reload-families partition mismatch: {len(rf_members)} vs {len(atlas_dressups)}")

    # 4. Validate svg-feasibility.v1.json exact partition & XML coverage
    svg_dids = [d["dressupId"] for p in svg["packages"] for d in p["dressups"]]
    require(len(svg_dids) == len(atlas_dressups) and set(svg_dids) == set(atlas_dressups.keys()),
            f"svg-feasibility partition mismatch: {len(svg_dids)} vs {len(atlas_dressups)}")
    require(len(svg["summary"]["missingXmlSource"]) == 0,
            f"Expected 0 missing XML sources, got {svg['summary']['missingXmlSource']}")
    by_id = {row["dressupId"]: row for pkg in svg["packages"] for row in pkg["dressups"]}
    for did, row in by_id.items():
        require(not row["unresolvedChildren"], f"{did}: unresolved child")
        require(row["tier"] == ("C" if row["childBlockers"] else row["rootTier"]),
                f"{did}: recursive risk ignored")
        require(row["tier"] == atlas_dressups[did]["svgAudit"]["tier"], f"{did}: inconsistent risk")
    for did, blocker in (("枪-手枪-P90", "multi_frame:50"), ("枪-长枪-M249", "multi_frame:4"),
                         ("枪-长枪-铁枪", "multi_frame:41")):
        require(any(blocker in child["blockers"] for child in by_id[did]["childBlockers"]),
                f"{did}: nested animation lost")
    g36 = atlas_dressups["枪-长枪-G36"]["provenance"]["sourceConflict"]
    require(g36 and g36["requiresRuntimeVerification"] and g36["muzzleMismatch"],
            "G36 source conflict missing")
    require("枪-长枪-G36" in svg["summary"]["muzzleConflicts"], "G36 conflict missing from summary")

    print(
        f"PASS: Gun Atlas integrity verified — "
        f"{len(atlas_items)} items, {len(atlas_dressups)} dressups, "
        f"{rf['totalFamilies']} reload families, "
        f"{svg['summary']['totalPackages']} SWF packages, "
        f"SVG tiers={svg['summary']['tiers']}, "
        f"0 hard errors, 0 missing XML sources."
    )


if __name__ == "__main__":
    main()
