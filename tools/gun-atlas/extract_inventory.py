"""Stage 0 deterministic inventory, SWF matrix, XFL/FLA structure & shard factory.

Pure read-only over repo assets (no CS6, no edits to existing repo files).
Writes all generated working artifacts to tmp/gun-atlas/.
"""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
from hashlib import sha256
import html
import json
import math
from pathlib import Path
import re
import sys
import xml.etree.ElementTree as ET
import zipfile

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
from skill_catalog.swf import _Reader, _movie, _skip_bits  # noqa: E402

DRESSUP_DIR = ROOT / "launcher/web/assets/dressup"
DRESSUP_MANIFEST = DRESSUP_DIR / "manifest.json"
ITEMS_DIR = ROOT / "data/items"
MODS_DIR = ITEMS_DIR / "equipment_mods"
OUT_ROOT = ROOT / "tmp/gun-atlas"

EXCLUDED_WEAPON_TYPES = {"近战", "压制近战", "弓弩"}
VISUAL_MOD_TAGS = {
    "下导轨", "瞄具", "枪口", "挂饰", "导轨基座", "侧导轨", "枪管外设", "弹匣"
}
KNOWN_MARKER_NAMES = {
    "枪口位置", "枪口位置0", "枪口位置1", "枪口位置2", "枪口位置3",
    "激光模组", "激光发射器", "弹匣", "手电口", "瞄具光源", "动画", "枪口",
}

PILOT_12_ITEMS = [
    "AK47",
    "AUG",
    "P90",
    "M249",
    "Mossberg500",
    "Webley",
    "双管猎枪",
    "毛瑟98k",
    "M79式榴弹发射器",
    "M4A1",          # 4-variant + standard AR + underbarrel mod host
    "铁枪",          # dual-muzzle + custom lifecycle
    "Glock 18",      # 4-variant pistol-slot SMG
]


def slugify(text: str) -> str:
    h = sha256(text.encode("utf-8")).hexdigest()[:8]
    safe = re.sub(r"[^A-Za-z0-9]+", "_", text).strip("_")
    if len(safe) > 40:
        safe = safe[:40].rstrip("_")
    return f"{safe}_{h}" if safe else f"gun_{h}"


def _read_swf_matrix(rec: _Reader) -> dict[str, float]:
    """Decode SWF MATRIX record (v19 spec) into Flash px (a, b, c, d, tx, ty)."""
    bit = rec.pos * 8
    data = rec.data

    def uread(n: int) -> int:
        nonlocal bit
        if n == 0:
            return 0
        val = 0
        for _ in range(n):
            byte_i, off = divmod(bit, 8)
            bit += 1
            val = (val << 1) | ((data[byte_i] >> (7 - off)) & 1)
        return val

    def sread(n: int) -> int:
        if n == 0:
            return 0
        u = uread(n)
        if u & (1 << (n - 1)):
            u -= 1 << n
        return u

    a = d = 1.0
    b = c = 0.0
    if uread(1):  # HasScale
        nb = uread(5)
        a = sread(nb) / 65536.0
        d = sread(nb) / 65536.0
    if uread(1):  # HasRotate
        nb = uread(5)
        b = sread(nb) / 65536.0
        c = sread(nb) / 65536.0
    tb = uread(5)
    tx = sread(tb) / 20.0
    ty = sread(tb) / 20.0
    rec.take((bit + 7) // 8 - rec.pos)
    return {
        "a": round(a, 6),
        "b": round(b, 6),
        "c": round(c, 6),
        "d": round(d, 6),
        "tx": round(tx, 2),
        "ty": round(ty, 2),
    }


def extract_swf_markers(swf_path: Path, dressup_names: set[str]) -> tuple[dict[str, dict], list[dict]]:
    """Extract frame-1 named instance transforms & SWF linkage anomalies for each dressup."""
    raw = swf_path.read_bytes()
    swf_sha = sha256(raw).hexdigest()
    _, stream = _movie(raw)
    stream.number()  # FrameCount (header)
    sprites: dict[int, bytes] = {}
    exports: dict[str, list[int]] = defaultdict(list)
    for tag, rec in stream.tags():
        if tag == 39:
            cid = rec.number()
            sprites[cid] = rec.data[rec.pos:]
        elif tag in (56, 76):
            for _ in range(rec.number()):
                cid = rec.number()
                exports[rec.string()].append(cid)

    results: dict[str, dict] = {}
    anomalies: list[dict] = []

    for name in sorted(dressup_names):
        cids = exports.get(name, [])
        if not cids:
            anomalies.append({"swf": str(swf_path.relative_to(ROOT)).replace("\\", "/"), "dressupId": name, "kind": "missing_export"})
            continue
        unique_cids = list(dict.fromkeys(cids))
        if len(cids) > 1:
            anomalies.append({
                "swf": str(swf_path.relative_to(ROOT)).replace("\\", "/"),
                "dressupId": name,
                "kind": "duplicate_export",
                "cids": cids,
            })
        cid = unique_cids[0]
        if cid not in sprites:
            anomalies.append({"swf": str(swf_path.relative_to(ROOT)).replace("\\", "/"), "dressupId": name, "kind": "export_not_sprite", "cid": cid})
            continue

        sp = _Reader(sprites[cid])
        total_frames = sp.number()
        live: dict[int, dict] = {}
        frame1_markers: dict[str, list[dict]] = defaultdict(list)
        all_named_instances: set[str] = set()
        frame_no = 0

        for tag, rec in sp.tags():
            if tag == 1:  # ShowFrame
                frame_no += 1
                if frame_no == 1:
                    for depth, info in sorted(live.items()):
                        nm = info.get("name", "")
                        if nm:
                            all_named_instances.add(nm)
                            frame1_markers[nm].append({
                                "depth": depth,
                                "x": info["matrix"]["tx"],
                                "y": info["matrix"]["ty"],
                                "matrix": info["matrix"],
                            })
            elif tag in (5, 28):  # RemoveObject / RemoveObject2
                if tag == 5:
                    rec.number()
                live.pop(rec.number(), None)
            elif tag == 4:  # PlaceObject
                ch = rec.number()
                depth = rec.number()
                mat = _read_swf_matrix(rec)
                live[depth] = {"cid": ch, "name": "", "matrix": mat}
            elif tag in (26, 70, 94):  # PlaceObject2 / 3 / 4
                flags = rec.number(1)
                extra = rec.number(1) if tag in (70, 94) else 0
                depth = rec.number()
                if extra & 8 or (extra & 16 and flags & 2):
                    rec.string()
                prev = live.get(depth, {"cid": None, "name": "", "matrix": {"a": 1.0, "b": 0.0, "c": 0.0, "d": 1.0, "tx": 0.0, "ty": 0.0}})
                ch = prev["cid"]
                nm = prev["name"]
                mat = dict(prev["matrix"])
                if flags & 2:
                    ch = rec.number()
                if flags & 4:
                    mat = _read_swf_matrix(rec)
                if flags & 8:
                    _skip_bits(rec, False)
                if flags & 16:
                    rec.take(2)
                if flags & 32:
                    nm = rec.string()
                    if nm:
                        all_named_instances.add(nm)
                live[depth] = {"cid": ch, "name": nm, "matrix": mat}

        markers_summary = {}
        for nm, lst in sorted(frame1_markers.items()):
            if len(lst) == 1:
                markers_summary[nm] = {"x": lst[0]["x"], "y": lst[0]["y"], "matrix": lst[0]["matrix"]}
            else:
                markers_summary[nm] = {
                    "x": lst[0]["x"],
                    "y": lst[0]["y"],
                    "matrix": lst[0]["matrix"],
                    "duplicates": [{"depth": d["depth"], "x": d["x"], "y": d["y"]} for d in lst],
                }
                anomalies.append({
                    "swf": str(swf_path.relative_to(ROOT)).replace("\\", "/"),
                    "dressupId": name,
                    "kind": "duplicate_marker_in_frame1",
                    "marker": nm,
                    "count": len(lst),
                })

        results[name] = {
            "swfSha256": swf_sha,
            "swfFrames": total_frames,
            "frame1Markers": markers_summary,
            "allNamedInstances": sorted(all_named_instances),
        }

    return results, anomalies


def _strip_ns(tag: str) -> str:
    return tag.rsplit("}", 1)[-1] if "}" in tag else tag


def _inspect_symbol_xml_bytes(xml_bytes: bytes, source_kind: str, rel_entry: str,
                              *, full_children: bool = False) -> dict:
    """Analyze a DOMSymbolItem XML for structural composition & SVG-roundtrip feasibility."""
    root = ET.fromstring(xml_bytes)
    sym_name = root.get("name", "")
    linkage = root.get("linkageIdentifier", "")
    layers = [el for el in root.iter() if _strip_ns(el.tag) == "DOMLayer"]
    shapes = [el for el in root.iter() if _strip_ns(el.tag) == "DOMShape"]
    groups = [el for el in root.iter() if _strip_ns(el.tag) == "DOMGroup"]
    insts = [el for el in root.iter() if _strip_ns(el.tag) == "DOMSymbolInstance"]
    bitmaps = [el for el in root.iter() if _strip_ns(el.tag) == "DOMBitmapInstance"]
    filters = [el for el in root.iter() if _strip_ns(el.tag) == "filters" and len(list(el)) > 0]
    actions = [el for el in root.iter() if _strip_ns(el.tag) == "Actionscript"]

    has_masks = any(l.get("layerType") in ("mask", "masked") for l in layers)
    has_guides = any(l.get("layerType") == "guide" for l in layers)
    has_blend = any(i.get("blendMode") not in (None, "", "normal") for i in insts)
    has_color_xf = any(_strip_ns(el.tag) == "Color" for el in root.iter())
    frames = [el for el in root.iter() if _strip_ns(el.tag) == "DOMFrame"]
    has_tweens = any(f.get("tweenType") not in (None, "", "none") for f in frames)
    max_frame_end = 1
    for f in frames:
        idx = int(f.get("index", "0"))
        dur = int(f.get("duration", "1"))
        max_frame_end = max(max_frame_end, idx + dur)

    child_instances = []
    for inst in insts:
        mat_el = None
        for ch in inst.iter():
            if _strip_ns(ch.tag) == "Matrix":
                mat_el = ch
                break
        tx = float(mat_el.get("tx", "0")) if mat_el is not None else 0.0
        ty = float(mat_el.get("ty", "0")) if mat_el is not None else 0.0
        a = float(mat_el.get("a", "1")) if mat_el is not None else 1.0
        d = float(mat_el.get("d", "1")) if mat_el is not None else 1.0
        child_instances.append({
            "libraryItemName": inst.get("libraryItemName", ""),
            "instanceName": inst.get("name", ""),
            "symbolType": inst.get("symbolType", "movieclip"),
            "tx": round(tx, 2),
            "ty": round(ty, 2),
            "a": round(a, 4),
            "d": round(d, 4),
        })

    # Top-level structural hints, never a roundtrip or segmentation verdict.
    # Tier C: multi-frame (>1), masks, filters, blendModes, tweens, ActionScript, or bitmaps
    # Preserve the original root-only heuristic for comparisons. inspect_dependencies
    # upgrades the risk if a child timeline is complex or unresolved.
    non_marker_insts = [c for c in child_instances if c["instanceName"] not in ("枪口位置", "枪口位置0", "枪口位置1", "枪口位置3")]
    has_existing_mag = any("弹匣" in c["instanceName"] or "弹匣" in c["libraryItemName"] or "mag" in c["libraryItemName"].lower() for c in child_instances)

    blockers = []
    if max_frame_end > 1:
        blockers.append(f"multi_frame:{max_frame_end}")
    if has_masks:
        blockers.append("masks")
    if filters:
        blockers.append("filters")
    if has_blend:
        blockers.append("blend_mode")
    if has_tweens:
        blockers.append("tweens")
    if actions:
        blockers.append("actionscript")
    if bitmaps:
        blockers.append(f"bitmaps:{len(bitmaps)}")

    if blockers:
        tier = "C"
    elif has_existing_mag or len(non_marker_insts) >= 2:
        tier = "A"
    else:
        tier = "B"

    return {
        "sourceKind": source_kind,
        "xmlEntry": rel_entry,
        "symbolName": sym_name,
        "linkageIdentifier": linkage,
        "tier": tier,
        "blockers": blockers,
        "layerCount": len(layers),
        "layerNames": [l.get("name", "") for l in layers],
        "frameSpan": max_frame_end,
        "shapeCount": len(shapes),
        "groupCount": len(groups),
        "bitmapCount": len(bitmaps),
        "symbolInstanceCount": len(insts),
        "nonMarkerInstanceCount": len(non_marker_insts),
        "hasMasks": has_masks,
        "hasGuides": has_guides,
        "hasFilters": bool(filters),
        "hasBlendModes": has_blend,
        "hasColorTransform": has_color_xf,
        "hasTweens": has_tweens,
        "hasActionscript": bool(actions),
        "hasExistingMagInstance": has_existing_mag,
        "childInstances": child_instances if full_children else child_instances[:20],
    }


def _read_cs6_fla_entries(fla_p: Path) -> dict[str, tuple[int, int, int]]:
    """Parse CS6 FLA ZIP central directory directly (handles Adobe's cd_size mismatch)."""
    import struct
    raw = fla_p.read_bytes()
    eocd = raw.rfind(b"PK\x05\x06")
    if eocd < 0:
        return {}
    cd_off = struct.unpack_from("<I", raw, eocd + 16)[0]
    pos = cd_off
    if raw[pos:pos + 4] != b"PK\x01\x02":
        pos = raw.find(b"PK\x01\x02")
        if pos < 0:
            return {}
    entries: dict[str, tuple[int, int, int]] = {}
    while pos + 46 <= len(raw) and raw[pos:pos + 4] == b"PK\x01\x02":
        method, _, _, _, comp_sz, uncomp_sz, fn_len, ex_len, cm_len, _, _, _, loc_off = struct.unpack_from(
            "<HHHIIIHHHHHII", raw, pos + 10
        )
        name_bytes = raw[pos + 46 : pos + 46 + fn_len]
        try:
            name = name_bytes.decode("utf-8")
        except UnicodeDecodeError:
            name = name_bytes.decode("gbk", errors="replace")
        entries[name] = (method, comp_sz, loc_off)
        pos += 46 + fn_len + ex_len + cm_len
    return entries


def _extract_cs6_fla_member(raw: bytes, entry_meta: tuple[int, int, int]) -> bytes:
    import struct, zlib
    method, comp_sz, loc_off = entry_meta
    if raw[loc_off:loc_off + 4] != b"PK\x03\x04":
        raise ValueError("Invalid local header")
    fn_len, ex_len = struct.unpack_from("<HH", raw, loc_off + 26)
    data_start = loc_off + 30 + fn_len + ex_len
    blob = raw[data_start : data_start + comp_sz]
    if method == 0:
        return blob
    if method == 8:
        return zlib.decompress(blob, -zlib.MAX_WBITS)
    raise ValueError(f"Unsupported ZIP method {method}")


def inspect_package_sources(swf_rel: str, needed_dressups: dict[str, str]) -> dict[str, dict]:
    """Read XFL directory or ZIP-format FLA to inspect symbol XMLs for needed_dressups.

    needed_dressups: {dressupId: hint_symbol_name}
    """
    swf_p = ROOT / swf_rel
    xfl_dir = swf_p.with_suffix("")
    fla_p = swf_p.with_suffix(".fla")
    found: dict[str, dict] = {}
    remaining = set(needed_dressups.keys())

    if (xfl_dir / "LIBRARY").is_dir():
        lib_dir = xfl_dir / "LIBRARY"
        for did, sym_hint in list(needed_dressups.items()):
            if sym_hint:
                cand = lib_dir / (sym_hint + ".xml")
                if cand.is_file():
                    try:
                        info = _inspect_symbol_xml_bytes(cand.read_bytes(), "XFL", str(cand.relative_to(ROOT)).replace("\\", "/"))
                        if info["linkageIdentifier"] == did:
                            found[did] = info
                            remaining.discard(did)
                    except Exception:
                        pass
        if remaining:
            for xml_p in sorted(lib_dir.rglob("*.xml")):
                raw = xml_p.read_bytes()
                if b"linkageIdentifier" not in raw:
                    continue
                head = raw[:1200].decode("utf-8", errors="ignore")
                m = re.search(r'linkageIdentifier="([^"]+)"', head)
                if m and html.unescape(m.group(1)) in remaining:
                    did = html.unescape(m.group(1))
                    found[did] = _inspect_symbol_xml_bytes(raw, "XFL", str(xml_p.relative_to(ROOT)).replace("\\", "/"))
                    remaining.discard(did)
                    if not remaining:
                        break
    elif fla_p.is_file():
        use_fallback = False
        try:
            with zipfile.ZipFile(fla_p, "r") as zf:
                names = zf.namelist()
                name_set = set(names)
                for did, sym_hint in list(needed_dressups.items()):
                    if sym_hint:
                        entry = f"LIBRARY/{sym_hint}.xml"
                        if entry in name_set:
                            try:
                                info = _inspect_symbol_xml_bytes(zf.read(entry), "FLA", f"{fla_p.relative_to(ROOT).as_posix()}::{entry}")
                                if info["linkageIdentifier"] != did:
                                    continue
                                found[did] = info
                                remaining.discard(did)
                            except Exception:
                                pass
                if remaining:
                    for entry in names:
                        if not (entry.startswith("LIBRARY/") and entry.endswith(".xml")):
                            continue
                        raw = zf.read(entry)
                        if b"linkageIdentifier" not in raw:
                            continue
                        head = raw[:1200].decode("utf-8", errors="ignore")
                        m = re.search(r'linkageIdentifier="([^"]+)"', head)
                        if m and m.group(1) in remaining:
                            did = m.group(1)
                            found[did] = _inspect_symbol_xml_bytes(raw, "FLA", f"{fla_p.relative_to(ROOT).as_posix()}::{entry}")
                            remaining.discard(did)
                            if not remaining:
                                break
        except zipfile.BadZipFile:
            use_fallback = True
        if use_fallback:
            raw_fla = fla_p.read_bytes()
            cd_entries = _read_cs6_fla_entries(fla_p)
            for did, sym_hint in list(needed_dressups.items()):
                if sym_hint:
                    entry = f"LIBRARY/{sym_hint}.xml"
                    if entry in cd_entries:
                        try:
                            blob = _extract_cs6_fla_member(raw_fla, cd_entries[entry])
                            info = _inspect_symbol_xml_bytes(blob, "FLA", f"{fla_p.relative_to(ROOT).as_posix()}::{entry}")
                            if info["linkageIdentifier"] != did:
                                continue
                            found[did] = info
                            remaining.discard(did)
                        except Exception:
                            pass
            if remaining:
                for entry, meta in cd_entries.items():
                    if not (entry.startswith("LIBRARY/") and entry.endswith(".xml")):
                        continue
                    try:
                        blob = _extract_cs6_fla_member(raw_fla, meta)
                    except Exception:
                        continue
                    if b"linkageIdentifier" not in blob:
                        continue
                    head = blob[:1200].decode("utf-8", errors="ignore")
                    m = re.search(r'linkageIdentifier="([^"]+)"', head)
                    if m and m.group(1) in remaining:
                        did = m.group(1)
                        found[did] = _inspect_symbol_xml_bytes(blob, "FLA", f"{fla_p.relative_to(ROOT).as_posix()}::{entry}")
                        remaining.discard(did)
                        if not remaining:
                            break
    return found


def inspect_dependencies(roots: dict[str, dict]) -> None:
    """Follow the selected source's symbol graph, including nested, hidden and multi-frame art."""
    if not roots:
        return
    first = next(iter(roots.values()))
    kind = first["sourceKind"]
    prefix = first["xmlEntry"].split("LIBRARY/", 1)[0]
    if kind == "FLA":
        fla = ROOT / prefix.removesuffix("::")
        directory = _read_cs6_fla_entries(fla)
        raw = fla.read_bytes()
    else:
        library = (ROOT / prefix / "LIBRARY").resolve()
    cache: dict[str, dict | None] = {}

    def lookup(name: str) -> dict | None:
        if name in cache:
            return cache[name]
        # CS6 encodes literal &# in library paths. In a folder name Windows strips trailing spaces.
        for key in dict.fromkeys((name, name.replace("&#", "&#038&#035"), name.replace(" /", "/"))):
            entry = "LIBRARY/" + key + ".xml"
            if kind == "FLA":
                if entry not in directory:
                    continue
                data = _extract_cs6_fla_member(raw, directory[entry])
            else:
                path = (ROOT / prefix / entry).resolve()
                if not path.is_relative_to(library) or not path.is_file():
                    continue
                data = path.read_bytes()
            cache[name] = _inspect_symbol_xml_bytes(data, kind, prefix + entry, full_children=True)
            return cache[name]
        cache[name] = None
        return None

    for did, root in roots.items():
        if root["linkageIdentifier"] != did:
            raise ValueError(f"{did}: linkage mismatch in {root['xmlEntry']}")
        root_key = root["xmlEntry"].split("LIBRARY/", 1)[1][:-4]
        queue = [(root_key, [root_key])]
        seen = set()
        children, missing = [], []
        while queue:
            key, chain = queue.pop()
            if key in seen:
                continue
            seen.add(key)
            info = lookup(key)
            if info is None:
                missing.append(chain)
                continue
            if len(chain) > 1 and info["blockers"]:
                children.append({"path": info["xmlEntry"], "chain": chain, "blockers": info["blockers"]})
            for inst in info["childInstances"]:
                if not inst["instanceName"].startswith(("枪口位置", "刀口位置")):
                    child = inst["libraryItemName"]
                    queue.append((child, chain + [child]))
        root["rootTier"] = root["tier"]
        root["rootBlockers"] = list(root["blockers"])
        root["childBlockers"] = children
        root["unresolvedChildren"] = missing
        if children or missing:
            root["tier"] = "C"
            root["blockers"].extend(sorted({"child_" + b.split(":")[0]
                                            for child in children for b in child["blockers"]}))
            if missing:
                root["blockers"].append("child_unresolved")


def inspect_conflicts(dressups: set[str]) -> dict:
    """The dressup bake manifest selects an image, not necessarily the combat linkage."""
    conflicts, by_package = {}, defaultdict(set)
    for node in ET.parse(ITEMS_DIR / "asset_source_map.xml").iter("conflict"):
        did = node.get("id")
        if did not in dressups:
            continue
        candidates = [dict(src.attrib) for src in node.findall("source")]
        conflicts[did] = {"requiresRuntimeVerification": True, "candidates": candidates}
        for candidate in candidates:
            by_package[candidate["swf"]].add(did)
    for path, ids in sorted(by_package.items()):
        available = (ROOT / path).is_file()
        exports = extract_swf_markers(ROOT / path, ids)[0] if available else {}
        for did in ids:
            for candidate in conflicts[did]["candidates"]:
                if candidate["swf"] != path:
                    continue
                record = exports.get(did)
                candidate["status"] = "missingSwf" if not available else "found" if record else "missingExport"
                if record:
                    candidate["swfSha256"] = record["swfSha256"]
                    candidate["muzzles"] = {
                        key: {"x": pt["x"], "y": pt["y"]} for key, pt in record["frame1Markers"].items()
                        if key.startswith("枪口位置")
                    }
    for conflict in conflicts.values():
        conflict["muzzleMismatch"] = len({json.dumps(c["muzzles"], sort_keys=True)
                                          for c in conflict["candidates"] if "muzzles" in c}) > 1
    return conflicts


def compute_content_bbox_flash(png_path: Path, origin_x: float, origin_y: float, zoom: float) -> dict[str, float]:
    """Compute tight non-transparent pixel bbox in Flash local coordinates."""
    im = Image.open(png_path).convert("RGBA")
    alpha = np.array(im)[:, :, 3]
    ys, xs = np.where(alpha > 16)
    if len(xs) == 0:
        return {"xMin": 0.0, "yMin": 0.0, "xMax": 0.0, "yMax": 0.0}
    return {
        "xMin": round((float(xs.min()) - origin_x) / zoom, 2),
        "yMin": round((float(ys.min()) - origin_y) / zoom, 2),
        "xMax": round((float(xs.max()) - origin_x) / zoom, 2),
        "yMax": round((float(ys.max()) - origin_y) / zoom, 2),
    }


def tag_list(node: ET.Element, key: str) -> list[str] | None:
    """TagManager distinguishes absent from explicitly empty/malformed allow lists."""
    tag = node.find(key)
    if tag is None:
        return None
    if len(tag) or tag.attrib:
        return []
    return list(dict.fromkeys(t.strip() for t in (tag.text or "").split(",") if t.strip()))


def extract_visual_mods() -> list[dict]:
    mods = []
    files = [(e.text or "").strip() for e in ET.parse(MODS_DIR / "list.xml").findall("items")]
    for xml_p in sorted(MODS_DIR / filename for filename in files):
        root = ET.parse(xml_p).getroot()
        for m in root.findall("mod"):
            tag = (m.findtext("tag") or "").strip()
            if tag not in VISUAL_MOD_TAGS:
                continue
            mods.append({
                "file": xml_p.name,
                "name": (m.findtext("name") or "").strip(),
                "tag": tag,
                "use": (m.findtext("use") or "").strip(),
                "weapontype": (m.findtext("weapontype") or "").strip() or None,
                "requireTags": (m.findtext("requireTags") or "").strip() or None,
                "provideTags": (m.findtext("provideTags") or "").strip() or None,
                "excludeWeapontype": m.findtext("excludeWeapontype"),
                "grantsUse": m.findtext("grantsUse"),
                "grantsWeapontype": m.findtext("grantsWeapontype"),
                "hasSubweapon": m.find("subweapon") is not None,
                "hasLifecycle": m.find("lifecycle") is not None,
                "useSwitchTags": [
                    {"name": branch.get("name"), "requireTags": branch.findtext("requireTags"),
                     "provideTags": branch.findtext("provideTags")}
                    for branch in m.findall("stats/useSwitch/use")
                ],
            })
    return mods


def build_family_shards(dressups: dict[str, dict]) -> list[dict]:
    """Group all 386 dressups into coherent ~6-10 gun shards, keeping base+variants together."""
    # Group by (weaponType, sub_bucket) with base + variants strictly in the same atomic cluster
    clusters: dict[str, list[str]] = defaultdict(list)
    # Build inheritance groups first
    children_by_base: dict[str, list[str]] = defaultdict(list)
    roots: list[str] = []
    for did, rec in sorted(dressups.items()):
        parent = rec["inheritsFrom"]
        if parent and parent in dressups:
            children_by_base[parent].append(did)
        else:
            roots.append(did)

    # Sort roots by weaponType + sub-family keyword so siblings (AK, M4, MP5, P90, 870, etc.) stay adjacent
    FAMILY_PATTERNS = [
        ("AK", r"AK|ak|RPK"),
        ("AR15_M4", r"M4|M16|MK18|HK416|Noveske|SAI|TTI TR1|CAR"),
        ("HK_G36_MP5", r"HK|MP5|G36|G3|UMP|SL8|XM8"),
        ("QBZ_CN", r"QBZ|QBU|QJZ|TYPE79|53式|54式|56|88式|92"),
        ("P90_BULLPUP", r"P90|AUG|FAMAS|L85|F2000|WA2000|Kel-Tec"),
        ("KRISS_SMG", r"KRISS|UZI|MAC10|MP7|MP40|TMP|OPDW|PP|M3SMG|M1A1|汤姆逊|LS06"),
        ("GLOCK_PISTOL", r"Glock|Beretta|M9|M1911|2011|Walther|Luger|鲁格|SIG|USP|MK23|PPK|毛瑟手枪"),
        ("REVOLVER", r"Webley|韦森|PYTHON|Anaconda|左轮|M500|转管|LCR|FR506|法外狂徒"),
        ("DEAGLE_HEAVY", r"Desert Eagle|沙鹰|恒宇|N99|Automag|FKBRNO|Podbyrin"),
        ("SHOTGUN_PUMP", r"870|Mossberg|莫斯伯格|SPAS|SAPS|XM1014|Benelli|矮子|温切斯特|杠杆|单管|双管|猎枪|725|火铳"),
        ("SHOTGUN_MAG", r"AA12|Vepr|Origin|KHAOS|Gen 12|Jackhammer|Six12|黄金QBZ"),
        ("LMG_MINIGUN", r"M249|M60|PKM|MK48|MG42|M134|XM556|XM214|NEGEV|HK23|Chauchat|M1918|Valmet|ZB-26|链炮"),
        ("SNIPER_BOLT", r"98k|KaiShek|M24|AWM|AWP|巴雷特|M82|SVD|M14|Scout|HSR|T181|GM6|LYNX|061|ASH12|SRS|Sniper|芬兰|NA45|mini14|Marlin"),
        ("LAUNCHER", r"RPG|M79|MGL|M202|XM25|FIM92|FM92|NLAW|PF98|RShG|中国湖|土豆炮|手炮|火箭|发射器|巨炮|反坦克|大炮|AMML3|XPML|FSC7"),
        ("ENERGY_SPECIAL", r"量子|激光|能量|诺亚|光子|烈焰|炎魔|诛神|天使|雷神|喷火|铁枪|wa90|毒蛛|狂鲨|龙炎|糖果|退路|Killer|象牙|檀木|dominator|紫色|XL2|高斯|混沌|毁灭者"),
    ]

    def sub_key(rec: dict) -> str:
        name = rec["primaryItem"] + " " + rec["dressupId"]
        for tag, pat in FAMILY_PATTERNS:
            if re.search(pat, name, re.IGNORECASE):
                return f"{rec['weaponType']}__{tag}"
        return f"{rec['weaponType']}__OTHER"

    by_bucket: dict[str, list[list[str]]] = defaultdict(list)
    for root_did in roots:
        group = [root_did] + sorted(children_by_base.get(root_did, []))
        by_bucket[sub_key(dressups[root_did])].append(group)

    shards = []
    # First: dedicated pilot_12 shard (already calibrated & verified separately)
    pilot_dressups = []
    for item_name in PILOT_12_ITEMS:
        for did, rec in dressups.items():
            if rec["primaryItem"] == item_name and rec["variantRole"] == "base":
                pilot_dressups.append(did)
                break
    pilot_set = set(pilot_dressups)

    # Group remaining non-pilot dressups into atomic base+variant groups (variants of pilot bases stay grouped together)
    by_bucket_fleet: dict[str, list[list[str]]] = defaultdict(list)
    for root_did in roots:
        children = sorted(children_by_base.get(root_did, []))
        grp = ([root_did] if root_did not in pilot_set else []) + [c for c in children if c not in pilot_set]
        if grp:
            by_bucket_fleet[sub_key(dressups[root_did])].append(grp)

    # Group buckets by weaponType so small buckets merge cleanly into shards of max 6 dressups
    by_wtype: dict[str, list[tuple[str, list[list[str]]]]] = defaultdict(list)
    for bkey, groups in sorted(by_bucket_fleet.items()):
        wtype = bkey.split("__", 1)[0]
        by_wtype[wtype].append((bkey, groups))

    shard_idx = 0
    for wtype, bucket_list in sorted(by_wtype.items()):
        cur_dids: list[str] = []
        cur_tags: list[str] = []
        for bkey, groups in bucket_list:
            btag = bkey.split("__", 1)[1]
            for grp in groups:
                if cur_dids and len(cur_dids) + len(grp) > 6:
                    shard_idx += 1
                    shards.append({
                        "shardId": f"S{shard_idx:02d}_{slugify(wtype + '_' + cur_tags[0])}",
                        "weaponType": wtype,
                        "subFamilies": sorted(set(cur_tags)),
                        "dressupIds": cur_dids,
                        "count": len(cur_dids),
                        "hasSpecial": any(
                            dressups[d]["gameplayFlags"]["hasLifecycle"]
                            or dressups[d]["gameplayFlags"]["reloadType"] == "tube"
                            or dressups[d]["asset"]["frameCount"] > 1
                            for d in cur_dids
                        ),
                    })
                    cur_dids = []
                    cur_tags = []
                cur_dids.extend(grp)
                cur_tags.append(btag)
        if cur_dids:
            shard_idx += 1
            shards.append({
                "shardId": f"S{shard_idx:02d}_{slugify(wtype + '_' + cur_tags[0])}",
                "weaponType": wtype,
                "subFamilies": sorted(set(cur_tags)),
                "dressupIds": cur_dids,
                "count": len(cur_dids),
                "hasSpecial": any(
                    dressups[d]["gameplayFlags"]["hasLifecycle"]
                    or dressups[d]["gameplayFlags"]["reloadType"] == "tube"
                    or dressups[d]["asset"]["frameCount"] > 1
                    for d in cur_dids
                ),
            })

    return {
        "pilot12": {
            "shardId": "PILOT_12",
            "dressupIds": pilot_dressups,
            "count": len(pilot_dressups),
        },
        "fleetShards": shards,
        "totalFleetShards": len(shards),
        "totalFleetDressups": sum(s["count"] for s in shards),
        "totalDressups": len(pilot_dressups) + sum(s["count"] for s in shards),
    }


def gameplay_flags(item: ET.Element, base: ET.Element, block: ET.Element) -> dict:
    # ItemUtil fills the BASE modslot before tier attributes override selected data.
    def field(key: str) -> str:
        source = block if block.find(key) is not None else base
        return (source.findtext(key) or "").strip()

    base_level = int(base.findtext("level"))
    default_slots = 3 if base_level < 12 else 2 if base_level < 30 else 1
    explicit = field("modslot") or None
    allowed = tag_list(item, "allowedModTags")
    capacity = field("capacity")
    lifecycle = item.find("lifecycle")
    return {
        **{key: field(key) for key in ("clipname", "bullet", "interval", "singleshoot",
                                      "power", "split", "reloadPenalty", "muzzle")},
        "reloadType": field("reloadType") or "default",
        "level": int(field("level")),
        "capacity": int(capacity) if capacity.isdigit() else capacity,
        "hasLifecycle": lifecycle is not None,
        "lifecycleName": (item.findtext("lifecycle/name") or item.findtext("lifecycle/attr_0/init/initRoutines")),
        "hasSkill": item.find("skill") is not None,
        "skillName": item.findtext("skill/skillname"),
        "hasSubweapon": item.find("subweapon") is not None,
        "subweaponName": item.findtext("subweapon/name"),
        "inherentTags": tag_list(item, "inherentTags") or [],
        "allowedModTags": allowed,
        "blockedTags": tag_list(item, "blockedTags") or [],
        "allowedModPolicy": "allowlist" if allowed is not None else None,
        "modslot": explicit,
        "effectiveModslot": int(explicit) if explicit is not None else default_slots,
    }


def collect_inventory(out_dir: Path | None = None) -> dict:
    """Rebuild from live assets. No outputs are written in canonical/check mode."""
    if out_dir is not None:
        (out_dir / "packets").mkdir(parents=True, exist_ok=True)

    manifest = json.loads(DRESSUP_MANIFEST.read_text(encoding="utf-8"))
    skin_keys = manifest["skinKeys"]

    # 1. Parse all firearm item XMLs
    list_root = ET.parse(ITEMS_DIR / "list.xml").getroot()
    item_files = [
        el.text.strip()
        for el in list_root.findall("items")
        if el.text and el.text.strip().startswith("武器_") and "_刀_" not in el.text
    ]

    items_index: dict[str, dict] = {}
    excluded_items: list[dict] = []
    dressup_to_items: dict[str, list[dict]] = defaultdict(list)

    for fname in item_files:
        root = ET.parse(ITEMS_DIR / fname).getroot()
        for item in root.findall("item"):
            use = (item.findtext("use") or "").strip()
            if use not in ("长枪", "手枪", "手枪2"):
                continue
            name = (item.findtext("name") or "").strip()
            displayname = (item.findtext("displayname") or name).strip()
            wtype = (item.get("weapontype") or item.findtext("weapontype") or "").strip()
            base_data = item.find("data")
            base_dressup = (base_data.findtext("dressup") or "").strip() if base_data is not None else ""
            if wtype in EXCLUDED_WEAPON_TYPES:
                excluded_items.append({"name": name, "use": use, "weapontype": wtype, "baseDressup": base_dressup, "file": fname})
                continue

            if not base_dressup or name in items_index:
                raise ValueError(f"Missing dressup or duplicate item: {name!r} in {fname}")
            item_rec = {"name": name, "displayname": displayname, "file": fname,
                        "use": use, "weaponType": wtype}
            forms = {}
            for ch in item:
                if ch.tag == "data" or ch.tag.startswith("data_"):
                    if ch.tag in forms:
                        raise ValueError(f"Duplicate tier: {name}/{ch.tag}")
                    forms[ch.tag] = {
                        "blockTag": ch.tag, "dressupId": (ch.findtext("dressup") or base_dressup).strip(),
                        "gameplayFlags": gameplay_flags(item, base_data, ch),
                    }
            items_index[name] = {
                "itemName": name, "baseDressup": base_dressup,
                "variants": {k: v["dressupId"] for k, v in forms.items() if k != "data"},
                "sourceFile": fname, "slotUse": use, "weaponType": wtype, "forms": forms,
                "runtimeForms": {
                    form.tag: {"dressupId": form.findtext("dressup"), "icon": form.findtext("icon")}
                    for form in item.findall("slugForm")
                },
            }
            for blk in forms.values():
                dressup_to_items[blk["dressupId"]].append({
                    "item": item_rec,
                    "block": blk,
                    "isBase": blk["blockTag"] == "data",
                    "baseDressupOfItem": base_dressup,
                })

    # 2. Group dressups by SWF package from dressup manifest (canonical baked source)
    swf_to_dressups: dict[str, dict[str, str]] = defaultdict(dict)
    for did in dressup_to_items:
        sk = skin_keys[did]
        swf_rel = sk["asset"]["swf"]
        sym_hint = sk["asset"].get("symbolName") or ""
        swf_to_dressups[swf_rel][did] = sym_hint

    # 3. Extract SWF binary frame-1 markers & XFL/FLA XML structural audit per package
    swf_markers_all: dict[str, dict] = {}
    swf_anomalies: list[dict] = []
    source_xml_all: dict[str, dict] = {}

    conflicts = inspect_conflicts(set(dressup_to_items))
    for swf_rel, did_map in sorted(swf_to_dressups.items()):
        markers, anoms = extract_swf_markers(ROOT / swf_rel, set(did_map.keys()))
        swf_markers_all.update(markers)
        swf_anomalies.extend(anoms)
        xml_infos = inspect_package_sources(swf_rel, did_map)
        inspect_dependencies(xml_infos)
        source_xml_all.update(xml_infos)

    # 4. Assemble unified dressup records & write per-gun context.json packets
    dressups: dict[str, dict] = {}
    tier_counts = Counter()
    missing_xml_source = []

    for did, usages in sorted(dressup_to_items.items()):
        # Prefer a usage where this dressup is the base dressup
        usages_sorted = sorted(usages, key=lambda u: (0 if u["isBase"] else 1, u["item"]["name"]))
        primary = usages_sorted[0]
        p_item = primary["item"]
        p_blk = primary["block"]
        sk = skin_keys[did]
        f0 = sk["frames"][0]
        png_rel = f0["uri"]
        png_path = DRESSUP_DIR / png_rel
        zoom = float(sk["export"].get("zoom", 2))
        origin_x = float(f0["originX"])
        origin_y = float(f0["originY"])
        content_bbox = compute_content_bbox_flash(png_path, origin_x, origin_y, zoom)

        is_base_anywhere = any(u["isBase"] for u in usages)
        if not is_base_anywhere:
            variant_role = "static_variant"
            variant_key = p_blk["blockTag"]
            inherits_from = primary["baseDressupOfItem"]
        elif len({u["item"]["name"] for u in usages}) > 1:
            variant_role = "shared_skin"
            variant_key = None
            inherits_from = None
        else:
            variant_role = "base"
            variant_key = None
            inherits_from = None

        swf_info = swf_markers_all.get(did, {"swfSha256": None, "swfFrames": 1, "frame1Markers": {}, "allNamedInstances": []})
        xml_info = source_xml_all.get(did)
        if xml_info is None:
            missing_xml_source.append(did)
            svg_audit = {
                "sourceKind": "UNKNOWN",
                "xmlEntry": None,
                "tier": "C",
                "blockers": ["missing_xml_source"],
                "layerCount": 0,
                "layerNames": [],
                "frameSpan": swf_info["swfFrames"],
                "shapeCount": 0,
                "symbolInstanceCount": 0,
                "hasMasks": False,
                "hasFilters": False,
                "hasBlendModes": False,
                "hasTweens": False,
                "hasExistingMagInstance": "弹匣" in swf_info["frame1Markers"],
                "childInstances": [],
            }
        else:
            svg_audit = xml_info

        tier_counts[svg_audit["tier"]] += 1
        slug = slugify(did)

        # A dressup describes art, not the union of its owners' permissions.
        all_items = sorted({u["item"]["name"] for u in usages})

        rec = {
            "dressupId": did,
            "slug": slug,
            "primaryItem": p_item["name"],
            "primaryDisplayName": p_item["displayname"],
            "items": all_items,
            "slotUse": p_item["use"],
            "weaponType": p_item["weaponType"],
            "variantRole": variant_role,
            "variantKey": variant_key,
            "inheritsFrom": inherits_from,
            "asset": {
                "sourceConflict": conflicts.get(did),
                "swf": sk["asset"]["swf"],
                "symbolName": sk["asset"].get("symbolName") or svg_audit.get("symbolName") or "",
                "swfSha256": swf_info["swfSha256"],
                "frameCount": int(sk["export"].get("sourceFrameCount", swf_info["swfFrames"])),
                "pngUri": f"launcher/web/assets/dressup/{png_rel}",
                "pngWidth": int(f0["width"]),
                "pngHeight": int(f0["height"]),
                "zoom": zoom,
                "originX": origin_x,
                "originY": origin_y,
                "contentBboxFlash": content_bbox,
            },
            "existingMarkers": swf_info["frame1Markers"],
            "allNamedInstances": swf_info["allNamedInstances"],
            "gameplayFlags": p_blk["gameplayFlags"],
            "svgAudit": svg_audit,
        }
        dressups[did] = rec

        # Write compact per-gun context.json for worker consumption
        if out_dir is None:
            continue
        pkt_dir = out_dir / "packets" / slug
        pkt_dir.mkdir(parents=True, exist_ok=True)
        compact_ctx = {
            "dressupId": did,
            "slug": slug,
            "primaryItem": rec["primaryItem"],
            "items": rec["items"],
            "slotUse": rec["slotUse"],
            "weaponType": rec["weaponType"],
            "variantRole": rec["variantRole"],
            "variantKey": rec["variantKey"],
            "inheritsFrom": rec["inheritsFrom"],
            "frameCount": rec["asset"]["frameCount"],
            "contentBboxFlash": rec["asset"]["contentBboxFlash"],
            "existingMarkers": {
                k: {"x": v["x"], "y": v["y"]} for k, v in rec["existingMarkers"].items()
            },
            "gameplayFlags": rec["gameplayFlags"],
            "svgTier": svg_audit["tier"],
            "svgBlockers": svg_audit.get("blockers", []),
            "childSymbolHints": [
                {"inst": c["instanceName"], "lib": c["libraryItemName"], "tx": c["tx"], "ty": c["ty"]}
                for c in svg_audit.get("childInstances", [])
                if c["instanceName"] or "弹匣" in c["libraryItemName"] or "枪" in c["libraryItemName"]
            ][:10],
        }
        (pkt_dir / "context.json").write_text(json.dumps(compact_ctx, ensure_ascii=False, indent=2), encoding="utf-8")

    # 5. Build visual mods list & family shards plan
    visual_mods = extract_visual_mods()

    inventory_payload = {
        "schemaVersion": "1.0.0",
        "scope": "firearms_excluding_melee_and_bows",
        "counts": {
            "includedItems": len(items_index),
            "excludedItems": len(excluded_items),
            "uniqueDressups": len(dressups),
            "swfPackages": len(swf_to_dressups),
            "visualMods": len(visual_mods),
            "svgTiers": dict(tier_counts),
            "missingXmlSource": len(missing_xml_source),
            "swfAnomalies": len(swf_anomalies),
        },
        "excludedItems": excluded_items,
        "itemsIndex": dict(sorted(items_index.items())),
        "visualMods": visual_mods,
        "swfAnomalies": swf_anomalies,
        "missingXmlSource": missing_xml_source,
        "dressups": dressups,
    }

    return inventory_payload


def main() -> None:
    parser = argparse.ArgumentParser(description="Stage 0 deterministic gun atlas inventory extractor.")
    parser.add_argument("--out-dir", type=Path, default=OUT_ROOT)
    out_dir = parser.parse_args().out_dir
    inventory_payload = collect_inventory(out_dir)
    shards_plan = build_family_shards(inventory_payload["dressups"])
    swf_anomalies = inventory_payload["swfAnomalies"]
    missing_xml_source = inventory_payload["missingXmlSource"]
    (out_dir / "inventory.json").write_text(json.dumps(inventory_payload, ensure_ascii=False, indent=2), encoding="utf-8")
    (out_dir / "shards_plan.json").write_text(json.dumps(shards_plan, ensure_ascii=False, indent=2), encoding="utf-8")

    print(json.dumps(inventory_payload["counts"], ensure_ascii=False, indent=2))
    print(f"Pilot12: {shards_plan['pilot12']['count']} guns -> {shards_plan['pilot12']['dressupIds']}")
    print(f"Fleet shards: {shards_plan['totalFleetShards']} shards covering {shards_plan['totalDressups']} dressups")
    if swf_anomalies:
        print(f"SWF anomalies ({len(swf_anomalies)}):", swf_anomalies[:8])
    if missing_xml_source:
        print(f"Missing XML source ({len(missing_xml_source)}):", missing_xml_source[:10])


if __name__ == "__main__":
    main()
