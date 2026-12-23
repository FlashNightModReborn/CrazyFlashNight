#!/usr/bin/env python3
"""Deterministic importer and integrity/size auditor for Buff/Debuff HUD icons.

Converts 128x128 PNG icons from an external CF7 Buff Icons pack into tracked
lossless WebP assets under launcher/web/assets/buff-icons/ and generates a
PlayerHudIconCache-compatible manifest.json with SHA-256 and size metadata.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path

from PIL import Image

REPO_ROOT = Path(__file__).resolve().parent.parent
ASSET_DIR = REPO_ROOT / "launcher" / "web" / "assets" / "buff-icons"
MANIFEST_PATH = ASSET_DIR / "manifest.json"
PACK_COUNT = 47
LOCAL_HEAT_KEY = "buff_weapon_commune_heat"
EXPECTED_COUNT = PACK_COUNT + 1
EXPECTED_SIZE = 128
MAX_TOTAL_BYTES = 1048576  # 1 MiB
KEY_PATTERN = re.compile(r"^[a-z0-9_]{1,64}$")
ALLOWED_POLARITIES = {"benefit", "harm", "neutral"}


def sha256_upper(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest().upper()


def validate_key(key: object) -> str:
    if not isinstance(key, str) or not KEY_PATTERN.match(key):
        raise ValueError(f"Invalid icon key: {key!r}")
    return key


def import_pack(source_dir: Path) -> int:
    source_manifest_path = source_dir / "buff_icons_manifest.json"
    if not source_manifest_path.is_file():
        raise FileNotFoundError(f"Source manifest not found: {source_manifest_path}")

    pack = json.loads(source_manifest_path.read_text(encoding="utf-8"))
    if pack.get("total") != PACK_COUNT:
        raise ValueError(f"Expected pack total={PACK_COUNT}, got {pack.get('total')!r}")
    icons = pack.get("icons")
    if not isinstance(icons, list) or len(icons) != PACK_COUNT:
        raise ValueError(f"Expected {PACK_COUNT} icon entries in source manifest")

    icons_sorted = sorted(icons, key=lambda item: int(item["index"]))
    # Reimporting the upstream pack must retain the project-authored spear icon.
    if any(icon.get("icon_key") == LOCAL_HEAT_KEY for icon in icons_sorted):
        raise ValueError("Duplicate local heat icon in upstream pack")
    icons_sorted.append({"icon_key": LOCAL_HEAT_KEY, "buff_name_zh": "灼热运转",
                         "category": "火力与输出类", "polarity": "benefit",
                         "files": {"icon_128": LOCAL_HEAT_KEY + ".png"}})
    ASSET_DIR.mkdir(parents=True, exist_ok=True)

    manifest: dict[str, object] = {}
    entries: dict[str, dict[str, object]] = {}
    expected_files: set[str] = set()
    total_bytes = 0

    for item in icons_sorted:
        key = validate_key(item.get("icon_key"))
        if key in entries:
            raise ValueError(f"Duplicate icon_key in source manifest: {key}")

        rel_png = item.get("files", {}).get("icon_128")
        if not isinstance(rel_png, str) or not rel_png:
            raise ValueError(f"Missing files.icon_128 for {key}")
        folder = REPO_ROOT / "tools" / "buff-icons" if key == LOCAL_HEAT_KEY else source_dir
        png_path = (folder / rel_png).resolve()
        if not str(png_path).startswith(str(folder.resolve())) or not png_path.is_file():
            raise FileNotFoundError(f"Source PNG missing for {key}: {png_path}")

        with Image.open(png_path) as img:
            if img.size != (EXPECTED_SIZE, EXPECTED_SIZE):
                raise ValueError(
                    f"Source PNG {png_path} size is {img.size}, expected {(EXPECTED_SIZE, EXPECTED_SIZE)}"
                )
            if img.mode not in ("RGB", "RGBA"):
                img = img.convert("RGBA")
            out_name = f"{key}.webp"
            out_path = ASSET_DIR / out_name
            img.save(out_path, format="WEBP", lossless=True, method=6)

        raw = out_path.read_bytes()
        if raw[:4] != b"RIFF" or raw[8:12] != b"WEBP":
            raise ValueError(f"Encoded file is not valid WEBP: {out_path}")

        byte_len = len(raw)
        total_bytes += byte_len
        expected_files.add(out_name)

        polarity = item.get("polarity", "neutral")
        if polarity not in ALLOWED_POLARITIES:
            raise ValueError(f"Invalid polarity for {key}: {polarity!r}")

        entries[key] = {
            "f1": out_name,
            "w": EXPECTED_SIZE,
            "h": EXPECTED_SIZE,
            "bytes": byte_len,
            "sha256": sha256_upper(raw),
            "name": str(item.get("buff_name_zh", "")),
            "category": str(item.get("category", "")),
            "polarity": polarity,
        }

    # Remove any stray .webp/.png files not in expected set
    for candidate in ASSET_DIR.iterdir():
        if candidate.is_file() and candidate.suffix.lower() in (".webp", ".png"):
            if candidate.name not in expected_files:
                candidate.unlink()

    if total_bytes > MAX_TOTAL_BYTES:
        raise ValueError(
            f"Total lossless WebP bytes {total_bytes} exceeds budget {MAX_TOTAL_BYTES}"
        )

    manifest["_meta"] = {
        "schema": "cf7-buff-icons.v1",
        "generator": "tools/import-buff-icons.py",
        "sourcePack": "CF7_Buff_Icons_Pack_v1",
        "count": len(entries),
        "format": "webp-lossless",
        "width": EXPECTED_SIZE,
        "height": EXPECTED_SIZE,
        "totalBytes": total_bytes,
    }
    manifest.update(entries)

    payload = json.dumps(manifest, ensure_ascii=False, indent=2) + "\n"
    with MANIFEST_PATH.open("w", encoding="utf-8", newline="\n") as fh:
        fh.write(payload)

    print(f"IMPORTED: {len(entries)} buff icons, {total_bytes} bytes -> {ASSET_DIR}")
    return 0


def check_assets() -> int:
    if not MANIFEST_PATH.is_file():
        print(f"FAIL: Manifest missing: {MANIFEST_PATH}", file=sys.stderr)
        return 1

    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    meta = manifest.get("_meta")
    if not isinstance(meta, dict):
        print("FAIL: Manifest missing _meta object", file=sys.stderr)
        return 1

    if meta.get("schema") != "cf7-buff-icons.v1":
        print(f"FAIL: Unexpected schema: {meta.get('schema')!r}", file=sys.stderr)
        return 1
    if meta.get("count") != EXPECTED_COUNT:
        print(f"FAIL: Expected count={EXPECTED_COUNT}, got {meta.get('count')!r}", file=sys.stderr)
        return 1
    if meta.get("width") != EXPECTED_SIZE or meta.get("height") != EXPECTED_SIZE:
        print(
            f"FAIL: Expected dimensions {EXPECTED_SIZE}x{EXPECTED_SIZE}, got {meta.get('width')}x{meta.get('height')}",
            file=sys.stderr,
        )
        return 1

    entries = {k: v for k, v in manifest.items() if k != "_meta"}
    if len(entries) != EXPECTED_COUNT:
        print(f"FAIL: Expected {EXPECTED_COUNT} entries, got {len(entries)}", file=sys.stderr)
        return 1

    if LOCAL_HEAT_KEY not in entries:
        print(f"FAIL: Missing local icon {LOCAL_HEAT_KEY}", file=sys.stderr)
        return 1

    expected_files: set[str] = set()
    sum_bytes = 0

    for key, entry in entries.items():
        try:
            validate_key(key)
        except ValueError as exc:
            print(f"FAIL: {exc}", file=sys.stderr)
            return 1
        if not isinstance(entry, dict):
            print(f"FAIL: Entry for {key} must be an object", file=sys.stderr)
            return 1

        f1 = entry.get("f1")
        expected_name = f"{key}.webp"
        if f1 != expected_name:
            print(f"FAIL: Entry {key} f1={f1!r}, expected {expected_name!r}", file=sys.stderr)
            return 1

        img_path = ASSET_DIR / expected_name
        if not img_path.is_file():
            print(f"FAIL: Missing WebP file for {key}: {img_path}", file=sys.stderr)
            return 1

        raw = img_path.read_bytes()
        if raw[:4] != b"RIFF" or raw[8:12] != b"WEBP":
            print(f"FAIL: Invalid WEBP header in {img_path}", file=sys.stderr)
            return 1

        with Image.open(img_path) as img:
            if img.size != (EXPECTED_SIZE, EXPECTED_SIZE):
                print(
                    f"FAIL: {img_path} size is {img.size}, expected {(EXPECTED_SIZE, EXPECTED_SIZE)}",
                    file=sys.stderr,
                )
                return 1

        byte_len = len(raw)
        if entry.get("bytes") != byte_len:
            print(f"FAIL: {key} bytes mismatch: manifest={entry.get('bytes')} actual={byte_len}", file=sys.stderr)
            return 1

        actual_sha = sha256_upper(raw)
        if entry.get("sha256") != actual_sha:
            print(f"FAIL: {key} sha256 mismatch: manifest={entry.get('sha256')} actual={actual_sha}", file=sys.stderr)
            return 1

        sum_bytes += byte_len
        expected_files.add(expected_name)

    for candidate in ASSET_DIR.iterdir():
        if candidate.is_file() and candidate.suffix.lower() in (".webp", ".png"):
            if candidate.name not in expected_files:
                print(f"FAIL: Stray image file in {ASSET_DIR}: {candidate.name}", file=sys.stderr)
                return 1

    if meta.get("totalBytes") != sum_bytes:
        print(
            f"FAIL: _meta.totalBytes mismatch: manifest={meta.get('totalBytes')} actual={sum_bytes}",
            file=sys.stderr,
        )
        return 1

    if sum_bytes > MAX_TOTAL_BYTES:
        print(f"FAIL: Total size {sum_bytes} exceeds limit {MAX_TOTAL_BYTES}", file=sys.stderr)
        return 1

    print(f"PASS: {len(entries)} buff icons, {sum_bytes} bytes")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Import and audit CF7 Buff/Debuff HUD icons.")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--source", type=Path, help="Source CF7_Buff_Icons_Pack directory")
    mode.add_argument("--check", action="store_true", help="Verify tracked WebP assets and manifest")
    args = parser.parse_args(argv)

    if args.source is not None:
        return import_pack(args.source)
    return check_assets()


if __name__ == "__main__":
    raise SystemExit(main())
