"""Stage 2 deterministic geometric, enum, alpha-mask, fiducial, and mod-tag validator.

Runs with 0 model cost on any shard or full atlas to catch coordinate drift,
hallucinated out-of-silhouette anchors, and schema violations before Critic/Arbiter.
"""
from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
SCHEMA_PATH = Path(__file__).resolve().parent / "schema.json"
SCHEMA = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))
ENUMS = SCHEMA["enums"]

_ALPHA_CACHE: dict[str, np.ndarray] = {}


def _get_alpha(png_uri: str) -> np.ndarray:
    arr = _ALPHA_CACHE.get(png_uri)
    if arr is None:
        im = Image.open(ROOT / png_uri).convert("RGBA")
        arr = np.array(im)[:, :, 3]
        _ALPHA_CACHE[png_uri] = arr
    return arr


def _near_foreground(rec: dict, fx: float, fy: float, radius_flash_px: float = 12.0) -> bool:
    """Check whether (fx, fy) lies on or within radius_flash_px of non-transparent gun pixels."""
    asset = rec["asset"]
    alpha = _get_alpha(asset["pngUri"])
    zoom = float(asset["zoom"])
    px = int(round(float(asset["originX"]) + fx * zoom))
    py = int(round(float(asset["originY"]) + fy * zoom))
    r = max(1, int(round(radius_flash_px * zoom)))
    h, w = alpha.shape
    x1, x2 = max(0, px - r), min(w, px + r + 1)
    y1, y2 = max(0, py - r), min(h, py + r + 1)
    if x1 >= x2 or y1 >= y2:
        return False
    return bool((alpha[y1:y2, x1:x2] > 16).any())


def _is_finite_pt(pt: Any) -> bool:
    return (
        isinstance(pt, dict)
        and type(pt.get("x")) in (int, float)
        and type(pt.get("y")) in (int, float)
        and math.isfinite(pt["x"])
        and math.isfinite(pt["y"])
    )


def validate_gun_annotation(rec: dict, ann: dict, base_ann: dict | None = None) -> dict:
    """Validate one gun annotation against deterministic hard invariants & soft warnings."""
    errors: list[str] = []
    warnings: list[str] = []

    if ann.get("dressupId") != rec["dressupId"]:
        errors.append(f"dressupId mismatch: {ann.get('dressupId')} != {rec['dressupId']}")

    # 1. Enum checks
    cls = ann.get("classification") or {}
    for field, enum_key in [
        ("feedMechanism", "feedMechanism"),
        ("actionType", "actionType"),
        ("reloadFamilyId", "reloadFamilyId"),
        ("shellEjectionTiming", "shellEjectionTiming"),
    ]:
        val = cls.get(field)
        if val not in ENUMS[enum_key]:
            errors.append(f"invalid classification.{field}: {val!r}")

    if cls.get("facingX") not in (1, -1):
        errors.append(f"invalid facingX: {cls.get('facingX')!r}")

    # 2. Fiducial calibration check against exact SWF 枪口位置
    markers = rec.get("existingMarkers") or {}
    swf_mz = markers.get("枪口位置") or markers.get("枪口位置0")
    fid = ann.get("fiducialMuzzleReadback")
    if swf_mz:
        if not _is_finite_pt(fid):
            errors.append("missing or non-finite fiducialMuzzleReadback")
        else:
            fid_err = math.hypot(fid["x"] - swf_mz["x"], fid["y"] - swf_mz["y"])
            if fid_err > 5.0:
                errors.append(f"fiducial calibration drift {fid_err:.1f}px (reported=({fid['x']},{fid['y']}) vs SWF=({swf_mz['x']},{swf_mz['y']}))")
            elif fid_err > 2.5:
                warnings.append(f"minor fiducial offset {fid_err:.1f}px")

    # 3. Anchor coordinate finiteness & muzzle alignment
    anc = ann.get("anchors") or {}
    mz = anc.get("muzzle")
    if not _is_finite_pt(mz):
        errors.append("missing or non-finite anchors.muzzle")
    else:
        if not swf_mz or (mz["x"], mz["y"]) != (swf_mz["x"], swf_mz["y"]):
            errors.append("muzzle must equal the original SWF marker (枪口位置 or 枪口位置0)")
        tip = mz.get("visualTip")
        socket = (anc.get("modSockets") or {}).get("muzzleDevice") or {}
        if not _is_finite_pt(tip) or tip != socket.get("mountPoint"):
            errors.append("visualTip must be finite and agree with muzzleDevice.mountPoint")

    # 4. Foreground alpha silhouette checks
    ep = anc.get("ejectionPort")
    if not _is_finite_pt(ep):
        errors.append("missing or non-finite anchors.ejectionPort")
    else:
        if ep.get("side") not in ENUMS["ejectionSide"]:
            errors.append(f"invalid ejectionPort.side: {ep.get('side')!r}")
        if cls.get("hasShellEjection") and not _near_foreground(rec, ep["x"], ep["y"], radius_flash_px=14.0):
            errors.append(f"ejectionPort ({ep['x']},{ep['y']}) is outside gun silhouette (>14px from pixels)")

    mag = anc.get("magazine") or {}
    for k in ("wellCenter", "topSeat", "bottomTip"):
        pt = mag.get(k)
        if not _is_finite_pt(pt):
            errors.append(f"missing or non-finite anchors.magazine.{k}")
        elif mag.get("visibleInArt", True) and not _near_foreground(rec, pt["x"], pt["y"], radius_flash_px=16.0):
            warnings.append(f"magazine.{k} ({pt['x']},{pt['y']}) is >16px from gun pixels")

    hands = anc.get("hands") or {}
    for k in ("mainHandGrip", "offHandSupport", "reloadHandTarget"):
        pt = hands.get(k)
        if not _is_finite_pt(pt):
            errors.append(f"missing or non-finite anchors.hands.{k}")
        elif (k != "offHandSupport" or pt.get("role") != "none") and not _near_foreground(rec, pt["x"], pt["y"], radius_flash_px=18.0):
            warnings.append(f"hands.{k} ({pt['x']},{pt['y']}) is >18px from gun pixels")
    if isinstance(hands.get("offHandSupport"), dict) and hands["offHandSupport"].get("role") not in ENUMS["offHandRole"]:
        errors.append(f"invalid offHandSupport.role: {hands['offHandSupport'].get('role')!r}")

    rbb = anc.get("receiverBbox")
    if not (isinstance(rbb, dict) and all(isinstance(rbb.get(k), (int, float)) for k in ("xMin", "yMin", "xMax", "yMax")) and rbb["xMax"] > rbb["xMin"] and rbb["yMax"] > rbb["yMin"]):
        errors.append("invalid anchors.receiverBbox")

    # 5. Mod socket & inherentTags consistency
    socks = anc.get("modSockets") or {}
    req_socks = ("opticRail", "muzzleDevice", "underbarrelRail", "sideRail", "magExtension", "railBase", "barrelPeripheral", "charm")
    for sk in req_socks:
        s = socks.get(sk)
        if not isinstance(s, dict) or not _is_finite_pt(s.get("mountPoint")):
            errors.append(f"missing or invalid modSockets.{sk}")
        elif s.get("supported") and not _near_foreground(rec, s["mountPoint"]["x"], s["mountPoint"]["y"], radius_flash_px=20.0):
            warnings.append(f"modSockets.{sk}.mountPoint ({s['mountPoint']['x']},{s['mountPoint']['y']}) is >20px from pixels")

    inherent = set(rec["gameplayFlags"].get("inherentTags") or [])
    if "下导轨挂点" in inherent and isinstance(socks.get("underbarrelRail"), dict) and not socks["underbarrelRail"].get("supported"):
        warnings.append("item has inherentTag 下导轨挂点 but underbarrelRail.supported is false")
    if "侧导轨挂点" in inherent and isinstance(socks.get("sideRail"), dict) and not socks["sideRail"].get("supported"):
        warnings.append("item has inherentTag 侧导轨挂点 but sideRail.supported is false")

    # 6. Gameplay reloadType consistency
    if rec["gameplayFlags"].get("reloadType") == "tube" and cls.get("feedMechanism") not in (
        "tubular_mag", "revolver_cylinder", "break_action", "internal_clip_or_bolt", "launcher_tube_or_pod", "hybrid_or_custom"
    ):
        warnings.append(f"gameplay reloadType=tube but feedMechanism={cls.get('feedMechanism')}")

    # 7. Reload events enum check
    revs = ann.get("reloadEvents") or {}
    stages = revs.get("stages") or []
    if not stages:
        errors.append("empty reloadEvents.stages")
    for st in stages:
        if st not in ENUMS["reloadStage"]:
            errors.append(f"invalid reloadStage: {st!r}")

    # 8. Variant inheritance consistency check
    if base_ann and rec.get("variantRole") == "static_variant" and not ann.get("variantGeometryChanged"):
        try:
            b_ep = base_ann["anchors"]["ejectionPort"]
            d_ep = math.hypot(ep["x"] - b_ep["x"], ep["y"] - b_ep["y"])
            if d_ep > 12.0:
                warnings.append(f"static_variant ejectionPort jumped {d_ep:.1f}px from base without variantGeometryChanged=true")
        except Exception:
            pass

    return {
        "passed": len(errors) == 0,
        "errors": errors,
        "warnings": warnings,
    }


def apply_critic_patch(ann: dict, patch: dict) -> tuple[dict, float]:
    """Apply structured Critic delta/override patch to a Stage 1 annotation; return (new_ann, max_delta_px)."""
    import copy
    out = copy.deepcopy(ann)
    max_delta = 0.0

    # Apply classification fixes if provided
    cls_fix = patch.get("classificationOverrides")
    if isinstance(cls_fix, dict):
        for k, v in cls_fix.items():
            if v is not None:
                out["classification"][k] = v

    # Apply coordinate delta/absolute adjustments
    # Accepted format: [{"path": "ejectionPort", "dx": 5, "dy": -3, "angleDeg": -50, ...}, ...]
    anc = out["anchors"]
    PATH_MAP = {
        "muzzle": lambda: anc["muzzle"],
        "muzzle.visualTip": lambda: anc["muzzle"].setdefault("visualTip", {"x": anc["muzzle"]["x"], "y": anc["muzzle"]["y"]}),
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

    for adj in patch.get("anchorAdjustments") or []:
        p = adj.get("path")
        getter = PATH_MAP.get(p)
        if getter is None:
            continue
        target = getter()
        if target is None and p == "chargingHandle":
            anc["chargingHandle"] = {"x": 0.0, "y": 0.0, "pullDirDeg": 180.0, "pullTravelPx": 12.0}
            target = anc["chargingHandle"]
        if not isinstance(target, dict):
            continue
        old_x, old_y = float(target.get("x", 0.0)), float(target.get("y", 0.0))
        if isinstance(adj.get("newX"), (int, float)) and isinstance(adj.get("newY"), (int, float)):
            nx, ny = float(adj["newX"]), float(adj["newY"])
        else:
            nx = old_x + float(adj.get("dx") or 0.0)
            ny = old_y + float(adj.get("dy") or 0.0)
        delta = math.hypot(nx - old_x, ny - old_y)
        max_delta = max(max_delta, delta)
        target["x"] = round(nx, 1)
        target["y"] = round(ny, 1)
        # Optional extra angle/dir updates
        for extra_k in ("angleDeg", "ejectDirDeg", "pullDirDeg", "insertDirDeg", "emitDirDeg"):
            if isinstance(adj.get(extra_k), (int, float)):
                if extra_k == "insertDirDeg":
                    anc["magazine"]["insertDirDeg"] = round(float(adj[extra_k]), 1)
                elif extra_k == "emitDirDeg" and p == "modSockets.sideRail":
                    anc["modSockets"]["sideRail"]["emitDirDeg"] = round(float(adj[extra_k]), 1)
                else:
                    target[extra_k] = round(float(adj[extra_k]), 1)

    # Shift magBbox if magazine wellCenter shifted and no explicit newMagBbox given
    if isinstance(patch.get("newMagBbox"), dict):
        anc["magazine"]["magBbox"] = patch["newMagBbox"]
    if isinstance(patch.get("newReceiverBbox"), dict):
        anc["receiverBbox"] = patch["newReceiverBbox"]
    if isinstance(patch.get("newOpticSpan"), dict):
        anc["modSockets"]["opticRail"]["railSpan"] = patch["newOpticSpan"]
    if isinstance(patch.get("newUnderbarrelSpan"), dict):
        anc["modSockets"]["underbarrelRail"]["railSpan"] = patch["newUnderbarrelSpan"]

    # Support boolean flag overrides on modSockets (e.g. {"underbarrelRail": true})
    if isinstance(patch.get("socketSupportOverrides"), dict):
        for sk, val in patch["socketSupportOverrides"].items():
            if sk in anc["modSockets"] and isinstance(val, bool):
                anc["modSockets"][sk]["supported"] = val

    if patch.get("confidence"):
        out["confidence"] = patch["confidence"]
    if patch.get("notes"):
        prev = out.get("notes") or ""
        out["notes"] = (prev + " | Critic: " + patch["notes"]).strip(" |")

    return out, round(max_delta, 2)
