#!/usr/bin/env python3
"""Deterministic XFL asset builder, SWF verifier, and WebP icon baker
for CrazyFlashNight's 38 blade / fist / gun passive & combo skill icons.

Usage:
    python -B -X utf8 tools/skill-icon-assets/build.py --build-xfl
    python -B -X utf8 tools/skill-icon-assets/build.py --bake-web
    python -B -X utf8 tools/skill-icon-assets/build.py --check
"""
from __future__ import annotations

import argparse
import importlib.util
import io
import json
import re
import struct
import sys
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
TOOL_DIR = Path(__file__).resolve().parent
MANIFEST_PATH = TOOL_DIR / "manifest.json"
WEB_ICONS_DIR = ROOT / "launcher" / "web" / "icons"
WEB_MANIFEST_PATH = WEB_ICONS_DIR / "manifest.json"


def _load_module(name: str, path: Path):
    parent = str(path.parent)
    if parent not in sys.path:
        sys.path.insert(0, parent)
    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Cannot load module: {path}")
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


def load_manifest() -> dict[str, Any]:
    return json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))


def build_wrapper_xml(row: dict[str, Any], school_tints: dict[str, Any]) -> bytes:
    """Build deterministic 2-layer 1-frame skill icon wrapper XML.

    First layer (top in Flash Z-order) is the tinted bevel frame `技能背景`;
    second layer (bottom) is the 128x128 bitmap scaled to 24.4x24.4px centered
    inside the ~25.6x25.6px frame window.
    """
    sym_name = row["symbol_name"]
    leaf_name = row["linkage"]
    item_id = row["wrapper_item_id"]
    bmp_name = row["bitmap_lib_name"]
    tint = school_tints[row["school"]]
    tint_mult = tint["tintMultiplier"]
    tint_color = tint["tintColor"]

    text = (
        f'<DOMSymbolItem xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" '
        f'xmlns="http://ns.adobe.com/xfl/2008/" name="{sym_name}" itemID="{item_id}" '
        f'linkageExportForAS="true" linkageIdentifier="{leaf_name}" '
        f'lastModified="1797606000" lastUniqueIdentifier="3">\n'
        f'  <timeline>\n'
        f'    <DOMTimeline name="{leaf_name}">\n'
        f'      <layers>\n'
        f'        <DOMLayer name="图层 3" color="#FF800A" locked="true">\n'
        f'          <frames>\n'
        f'            <DOMFrame index="0" keyMode="9728">\n'
        f'              <elements>\n'
        f'                <DOMSymbolInstance libraryItemName="技能相关/图标素材/技能背景" centerPoint3DX="0.25" centerPoint3DY="0.15">\n'
        f'                  <matrix>\n'
        f'                    <Matrix a="0.124298095703125" d="0.121612548828125" tx="-12.95" ty="-13.4"/>\n'
        f'                  </matrix>\n'
        f'                  <transformationPoint>\n'
        f'                    <Point x="104.6" y="109.75"/>\n'
        f'                  </transformationPoint>\n'
        f'                  <color>\n'
        f'                    <Color tintMultiplier="{tint_mult}" tintColor="{tint_color}"/>\n'
        f'                  </color>\n'
        f'                </DOMSymbolInstance>\n'
        f'              </elements>\n'
        f'            </DOMFrame>\n'
        f'          </frames>\n'
        f'        </DOMLayer>\n'
        f'        <DOMLayer name="Layer 1" color="#3C7DFD" current="true" isSelected="true">\n'
        f'          <frames>\n'
        f'            <DOMFrame index="0" keyMode="9728">\n'
        f'              <elements>\n'
        f'                <DOMBitmapInstance libraryItemName="{bmp_name}">\n'
        f'                  <matrix>\n'
        f'                    <Matrix a="0.190625" d="0.190625" tx="-12.2" ty="-12.2"/>\n'
        f'                  </matrix>\n'
        f'                  <transformationPoint>\n'
        f'                    <Point x="64" y="64"/>\n'
        f'                  </transformationPoint>\n'
        f'                </DOMBitmapInstance>\n'
        f'              </elements>\n'
        f'            </DOMFrame>\n'
        f'          </frames>\n'
        f'        </DOMLayer>\n'
        f'      </layers>\n'
        f'    </DOMTimeline>\n'
        f'  </timeline>\n'
        f'</DOMSymbolItem>\n'
    )
    return text.encode("utf-8")


def update_dom_document(manifest: dict[str, Any], dom_text: str) -> str:
    """Idempotently add folder, 38 DOMBitmapItem entries, and missing symbol Includes."""
    folder_name = manifest["folder_name"]
    folder_id = manifest["folder_item_id"]
    ts = manifest["source_last_imported"]

    folder_tag = f'          <DOMFolderItem name="{folder_name}" itemID="{folder_id}"/>'
    if f'name="{folder_name}"' not in dom_text:
        assert dom_text.count("</folders>") == 1
        dom_text = re.sub(
            r"^[ \t]*</folders>",
            lambda m: f"{folder_tag}\n{m.group(0)}",
            dom_text,
            count=1,
            flags=re.M,
        )

    media_lines = []
    for row in manifest["items"]:
        bname = row["bitmap_lib_name"]
        bid = row["bitmap_item_id"]
        crc = row["png_crc32"]
        sz = row["png_bytes"]
        dat = row["dat_name"]
        attrs = (
            f'<DOMBitmapItem name="{bname}" itemID="{bid}" '
            f'sourceExternalFilepath="../素材库-物品技能图标/LIBRARY/{bname}" '
            f'sourceLastImported="{ts}" externalFileCRC32="{crc}" externalFileSize="{sz}" '
            f'allowSmoothing="true" useImportedJPEGData="false" compressionType="lossless" '
            f'originalCompressionType="lossless" quality="50" href="{bname}" '
            f'bitmapDataHRef="{dat}" frameRight="2560" frameBottom="2560"/>'
        )
        pattern = re.compile(rf'^([ \t]*)<DOMBitmapItem\b[^>]*name="{re.escape(bname)}"[^>]*/>\r?\n?', re.M)
        m = pattern.search(dom_text)
        if m:
            dom_text = dom_text[: m.start()] + f"{m.group(1)}{attrs}\n" + dom_text[m.end() :]
        else:
            media_lines.append(f"          {attrs}")

    if media_lines:
        assert dom_text.count("</media>") == 1
        block = "\n".join(media_lines)
        dom_text = re.sub(
            r"^[ \t]*</media>",
            lambda m: f"{block}\n{m.group(0)}",
            dom_text,
            count=1,
            flags=re.M,
        )

    inc_lines = []
    for row in manifest["items"]:
        href = f"{row['symbol_name']}.xml"
        if f'href="{href}"' not in dom_text:
            inc_lines.append(
                f'          <Include href="{href}" loadImmediate="false" itemID="{row["wrapper_item_id"]}" lastModified="{ts}"/>'
            )
    if inc_lines:
        assert dom_text.count("</symbols>") == 1
        block = "\n".join(inc_lines)
        dom_text = re.sub(
            r"^[ \t]*</symbols>",
            lambda m: f"{block}\n{m.group(0)}",
            dom_text,
            count=1,
            flags=re.M,
        )

    return dom_text


def build_or_check_xfl(manifest: dict[str, Any], write: bool) -> dict[str, Any]:
    cooking_mod = _load_module("cooking_build", ROOT / "tools" / "cooking-icon-assets" / "build.py")
    bitmap_mod = _load_module("cf2_bitmap", ROOT / "tools" / "cf2-boss-assets" / "bitmap.py")
    xfl_dir = ROOT / manifest["xfl_dir"]
    drifts: list[str] = []

    for row in manifest["items"]:
        png_path = xfl_dir / "LIBRARY" / row["bitmap_lib_name"]
        if not png_path.exists():
            raise FileNotFoundError(f"Missing PNG: {png_path}")
        png_bytes = png_path.read_bytes()
        if cooking_mod.sha256_bytes(png_bytes) != row["png_sha256"]:
            raise RuntimeError(f"PNG sha256 mismatch for {png_path}")

        im = Image.open(png_path).convert("RGBA")
        dat_bytes = cooking_mod.encode_cs6_dat(im)
        decoded = bitmap_mod.decode(dat_bytes, 128, 128)
        if decoded.size != (128, 128):
            raise RuntimeError(f"Decoded size mismatch for {row['dat_name']}")

        dat_path = xfl_dir / "bin" / row["dat_name"]
        if not dat_path.exists() or dat_path.read_bytes() != dat_bytes:
            drifts.append(str(dat_path.relative_to(ROOT)))
            if write:
                dat_path.parent.mkdir(parents=True, exist_ok=True)
                dat_path.write_bytes(dat_bytes)

        sym_path = xfl_dir / "LIBRARY" / f"{row['symbol_name']}.xml"
        sym_bytes = build_wrapper_xml(row, manifest["school_tints"])
        if not sym_path.exists() or sym_path.read_bytes() != sym_bytes:
            drifts.append(str(sym_path.relative_to(ROOT)))
            if write:
                sym_path.parent.mkdir(parents=True, exist_ok=True)
                sym_path.write_bytes(sym_bytes)

    dom_path = xfl_dir / "DOMDocument.xml"
    dom_before = dom_path.read_text(encoding="utf-8")
    dom_after = update_dom_document(manifest, dom_before)
    if dom_before != dom_after:
        drifts.append(str(dom_path.relative_to(ROOT)))
        if write:
            dom_path.write_bytes(dom_after.encode("utf-8"))

    return {"xfl_drifts": drifts}


def verify_swf_and_extract_bitmaps(manifest: dict[str, Any]) -> dict[str, Image.Image]:
    """Verify all 38 skill linkage exports and 128x128 DefineBitsLossless2 bitmaps inside SWF."""
    cooking_mod = _load_module("cooking_build", ROOT / "tools" / "cooking-icon-assets" / "build.py")
    bitmap_mod = _load_module("cf2_bitmap", ROOT / "tools" / "cf2-boss-assets" / "bitmap.py")
    swf_path = ROOT / manifest["swf_path"]
    xfl_dir = ROOT / manifest["xfl_dir"]
    tags = cooking_mod._parse_swf_tags(swf_path.read_bytes())

    exports: dict[str, int] = {}
    sprites: dict[int, list[list[int]]] = {}
    shapes: dict[int, list[int]] = {}
    lossless2: dict[int, bytes] = {}

    for code, pl in tags:
        if code == 56:
            cnt = struct.unpack_from("<H", pl, 0)[0]
            p = 2
            for _ in range(cnt):
                cid = struct.unpack_from("<H", pl, p)[0]
                p += 2
                end = pl.index(0, p)
                nm = pl[p:end].decode("utf-8")
                p = end + 1
                exports[nm] = cid
        elif code == 39:
            sid = struct.unpack_from("<H", pl, 0)[0]
            sprites[sid] = cooking_mod._sprite_children_by_frame(pl)
        elif code in (2, 22, 32, 83):
            shid = struct.unpack_from("<H", pl, 0)[0]
            shapes[shid] = cooking_mod._shape_bitmap_ids(code, pl)
        elif code == 36:
            cid = struct.unpack_from("<H", pl, 0)[0]
            lossless2[cid] = pl

    extracted: dict[str, Image.Image] = {}
    for row in manifest["items"]:
        lid = row["linkage"]
        if lid not in exports:
            raise RuntimeError(f"SWF missing ExportAssets symbol: {lid}")
        sid = exports[lid]
        frames = sprites.get(sid)
        if not frames or len(frames) != 1 or len(frames[0]) != 2:
            raise RuntimeError(f"SWF sprite {lid} (sid={sid}) unexpected frame structure: {frames}")

        bmps: list[int] = []
        for c in frames[0]:
            bmps.extend(shapes.get(c, []))
            if c in lossless2:
                bmps.append(c)
        bmps = [b for b in bmps if b in lossless2]
        if len(bmps) != 1:
            raise RuntimeError(f"SWF sprite {lid} expected 1 subject bitmap, got {bmps}")

        swf_im = cooking_mod._decode_lossless2(lossless2[bmps[0]])
        if swf_im.size != (128, 128):
            raise RuntimeError(f"SWF bitmap {lid} expected 128x128, got {swf_im.size}")

        dat_bytes = (xfl_dir / "bin" / row["dat_name"]).read_bytes()
        dat_im = bitmap_mod.decode(dat_bytes, 128, 128)
        if swf_im.tobytes() != dat_im.tobytes():
            raise RuntimeError(f"SWF bitmap pixels differ from XFL .dat for {lid}")

        extracted[row["skill_name"]] = swf_im
    return extracted


def _tint_frame(bg_rgba: Image.Image, tint_mult: float, tint_hex: str) -> Image.Image:
    """Apply Flash ColorTransform tint to RGBA bevel frame and resize to 128x128."""
    hex_str = tint_hex.lstrip("#")
    tr = int(hex_str[0:2], 16)
    tg = int(hex_str[2:4], 16)
    tb = int(hex_str[4:6], 16)
    arr = np.array(bg_rgba, dtype=np.float32)
    arr[:, :, 0] = np.clip(np.round(arr[:, :, 0] * (1.0 - tint_mult) + tr * tint_mult), 0, 255)
    arr[:, :, 1] = np.clip(np.round(arr[:, :, 1] * (1.0 - tint_mult) + tg * tint_mult), 0, 255)
    arr[:, :, 2] = np.clip(np.round(arr[:, :, 2] * (1.0 - tint_mult) + tb * tint_mult), 0, 255)
    tinted = Image.fromarray(arr.astype(np.uint8), "RGBA")
    return tinted.resize((128, 128), Image.Resampling.LANCZOS)


def bake_or_check_web(manifest: dict[str, Any], swf_bitmaps: dict[str, Image.Image], write: bool) -> dict[str, Any]:
    bitmap_mod = _load_module("cf2_bitmap", ROOT / "tools" / "cf2-boss-assets" / "bitmap.py")
    xfl_dir = ROOT / manifest["xfl_dir"]
    bg_raw = bitmap_mod.decode(
        (xfl_dir / "bin" / manifest["bg_dat_name"]).read_bytes(),
        manifest["bg_width"],
        manifest["bg_height"],
    )

    tinted_frames = {
        school: _tint_frame(bg_raw, cfg["tintMultiplier"], cfg["tintColor"])
        for school, cfg in manifest["school_tints"].items()
    }

    web_manifest_before = WEB_MANIFEST_PATH.read_text(encoding="utf-8")
    web_manifest = json.loads(web_manifest_before)
    drifts: list[str] = []

    for row in manifest["items"]:
        key = row["skill_name"]
        crc = row["web_crc"]
        subj = swf_bitmaps[key]

        canvas = Image.new("RGBA", (128, 128), (0, 0, 0, 0))
        subj_scaled = subj.resize((122, 122), Image.Resampling.LANCZOS)
        canvas.paste(subj_scaled, (3, 3))
        canvas.alpha_composite(tinted_frames[row["school"]])

        buf = io.BytesIO()
        canvas.save(buf, format="WEBP", lossless=True, method=6)
        webp_bytes = buf.getvalue()
        out_p = WEB_ICONS_DIR / f"{crc}_1.webp"
        if not out_p.exists() or out_p.read_bytes() != webp_bytes:
            drifts.append(str(out_p.relative_to(ROOT)))
            if write:
                out_p.write_bytes(webp_bytes)

        web_manifest[key] = {"f1": f"{crc}_1.webp"}

    nl = "\r\n" if "\r\n" in web_manifest_before else "\n"
    serialized = json.dumps(web_manifest, ensure_ascii=False, indent=2) + "\n"
    if nl == "\r\n":
        serialized = serialized.replace("\n", "\r\n")
    if serialized != web_manifest_before:
        drifts.append(str(WEB_MANIFEST_PATH.relative_to(ROOT)))
        if write:
            WEB_MANIFEST_PATH.write_bytes(serialized.encode("utf-8"))

    return {"web_drifts": drifts}


def main() -> int:
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--build-xfl", action="store_true", help="Write .dat caches, wrapper XMLs, and DOMDocument.")
    mode.add_argument("--bake-web", action="store_true", help="Verify compiled SWF and derive WebP icons + manifest.")
    mode.add_argument("--check", action="store_true", help="Read-only check across XFL, compiled SWF, and Web icons.")
    args = parser.parse_args()

    manifest = load_manifest()
    if len(manifest["items"]) != 38:
        raise RuntimeError(f"Expected 38 items, got {len(manifest['items'])}")

    if args.build_xfl:
        res = build_or_check_xfl(manifest, write=True)
        print(json.dumps({"mode": "build-xfl", "count": 38, **res}, ensure_ascii=False))
        return 0

    if args.bake_web:
        swf_bitmaps = verify_swf_and_extract_bitmaps(manifest)
        res = bake_or_check_web(manifest, swf_bitmaps, write=True)
        print(json.dumps({"mode": "bake-web", "verified_swf_icons": len(swf_bitmaps), **res}, ensure_ascii=False))
        return 0

    if args.check:
        xfl_res = build_or_check_xfl(manifest, write=False)
        swf_bitmaps = verify_swf_and_extract_bitmaps(manifest)
        web_res = bake_or_check_web(manifest, swf_bitmaps, write=False)
        all_drifts = xfl_res["xfl_drifts"] + web_res["web_drifts"]
        if all_drifts:
            print(json.dumps({"mode": "check", "status": "DRIFT", "xfl": xfl_res, "web": web_res}, ensure_ascii=False, indent=2))
            return 1
        print(json.dumps({"mode": "check", "status": "OK", "count": 38, "verified_swf_icons": len(swf_bitmaps)}, ensure_ascii=False))
        return 0

    return 1


if __name__ == "__main__":
    raise SystemExit(main())
