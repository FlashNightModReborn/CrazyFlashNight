from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
import subprocess
import sys
import tempfile
import time
import xml.etree.ElementTree as ET
import zlib
from collections import Counter, OrderedDict, defaultdict
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import swf_placements
from swf_placements import checked_sprite, first_frame_instance, remove_direct_layer_children
from asset_timeline_export import FrameDedupeIndex, compressed_timeline_entries

try:
    from PIL import Image, ImageChops, ImageFilter
except ImportError as exc:
    raise SystemExit(
        "Pillow is required. Install it in the active Python environment before running this tool."
    ) from exc


# Static icon canvas size. Item icons display at <=48px in the UI, so 128 is the principled
# "2x of the 48px max display" retina size; 256 over-renders ~5x. Settable via --icon-size.
# (The committed icon corpus was migrated 256->128 WebP; keeping this at 128 keeps re-bakes
# consistent. Vector source is reproducible, so a larger view can re-bake at a bigger --icon-size.)
ICON_SIZE = 128
# Animated/nested-canvas frames are composed+normalized at this canvas size (set from
# --animated-icon-size). Long animations (e.g. 强化石 ~120 frames) at 256 over-render and blow
# the animated byte budget; at 128 they fit (强化石 256^2=2.4MB over budget vs 128^2~0.6MB).
ANIMATED_ICON_SIZE = 128
ICON_PREFIX = "图标-"

# Output image format for newly-written icons. Set once from --image-format in main();
# the static-write and animated-assembly helpers read it to pick the file extension and
# the PIL save path. "webp" is the default migration target (lossless static frames +
# single animated WebP for full-canvas animations); "png" keeps the legacy behavior.
IMAGE_FORMAT = "webp"
STATIC_BAKE_PROVENANCE_SCHEMA = 1
STATIC_RENDER_RECIPE_VERSION = "ffdec-static-normalize-v1"
# Lossy quality for assembled animated WebP icons; set from --animated-webp-quality in main().
ANIMATED_WEBP_QUALITY = 80
# WebP encoder effort for assembled animated WebP icons; set from --animated-webp-method in main().
ANIMATED_WEBP_METHOD = 6
# QA-only contact sheets for animated icons (Windows-Explorer visual confirmation channel).
# Animated .webp only previews frame-1 in Explorer, so we tile every unique frame here.
ANIM_CONTACT_SHEET_DIRNAME = "icon-anim-contact-sheets"
CONTACT_SHEET_BG = (24, 24, 28, 255)
CONTACT_SHEET_TILE = 128
CONTACT_SHEET_MAX_COLS = 12

MICRO_DIFF_MAX_CHANGED_PIXELS = 18000
MICRO_DIFF_MAX_SINGLE_CHANNEL_DELTA = 255
MICRO_DIFF_MAX_TOTAL_CHANNEL_DELTA = 450000
MICRO_DIFF_MAX_CHANGED_ALPHA_PIXELS = 1250
PROJECTION_MAX_CHANGED_PIXELS = 42000
PROJECTION_MAX_CHANGED_ALPHA_PIXELS = 30000
PROJECTION_MAX_TOTAL_CHANNEL_DELTA = 1800000

DEFAULT_TIER_KEYS = ["data_2", "data_3", "data_4", "data_ice", "data_fire"]
BARE_AMPERSAND_RE = re.compile(r"&(?!#\d+;|#x[0-9A-Fa-f]+;|[A-Za-z][A-Za-z0-9_.:-]*;)")
STOP_CALL_RE = re.compile(r"\bstop\s*\(\s*\)\s*;?")
SCRIPT_DEFINE_DIR_RE = re.compile(r"^DefineSprite_(\d+)(?:_|$)")
SCRIPT_FRAME_DIR_RE = re.compile(r"^frame_(\d+)$")
BLOCK_COMMENT_RE = re.compile(r"/\*.*?\*/", re.S)
LINE_COMMENT_RE = re.compile(r"//.*?(?=\r?\n|$)")


@dataclass(frozen=True)
class IconTarget:
    name: str
    linkage_id: str
    scope: str
    source_hint: str


@dataclass
class AssetSource:
    swf: str
    symbol_name: str | None = None
    conflict: bool = False


@dataclass
class DiffStats:
    exact: bool = False
    micro: bool = False
    changed_pixels: int = 0
    changed_alpha_pixels: int = 0
    max_channel_delta: int = 0
    total_channel_delta: int = 0


@dataclass(frozen=True)
class Matrix:
    a: float = 1.0
    b: float = 0.0
    c: float = 0.0
    d: float = 1.0
    tx: float = 0.0
    ty: float = 0.0

    def to_json(self) -> dict[str, float]:
        return {
            "a": round(self.a, 6),
            "b": round(self.b, 6),
            "c": round(self.c, 6),
            "d": round(self.d, 6),
            "tx": round(self.tx, 6),
            "ty": round(self.ty, 6),
        }


IDENTITY = Matrix()


def multiply(left: Matrix, right: Matrix) -> Matrix:
    return Matrix(
        a=left.a * right.a + left.c * right.b,
        b=left.b * right.a + left.d * right.b,
        c=left.a * right.c + left.c * right.d,
        d=left.b * right.c + left.d * right.d,
        tx=left.a * right.tx + left.c * right.ty + left.tx,
        ty=left.b * right.tx + left.d * right.ty + left.ty,
    )


def parse_args() -> argparse.Namespace:
    project_root = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(
        description=(
            "Offline-bake launcher/web icon PNGs from Flash linkage symbols via FFDec. "
            "This bypasses AS2 BitmapData sampling and XMLSocket chunk transport."
        )
    )
    parser.add_argument(
        "--scope",
        choices=["items", "skills", "all"],
        default="all",
        help="Which runtime icon set to derive. Default: all.",
    )
    parser.add_argument("--limit", type=int, default=0, help="Only bake the first N derived targets.")
    parser.add_argument(
        "--name",
        action="append",
        default=[],
        help="Bake only this naked icon name. May be repeated. Comma-separated values are also accepted.",
    )
    parser.add_argument(
        "--output-dir",
        default=str(project_root / "launcher" / "web" / "icons"),
        help="Icon output directory. Default: launcher/web/icons.",
    )
    parser.add_argument(
        "--tmp-dir",
        default=str(project_root / "tmp" / "icon-bake-offline"),
        help="Temporary FFDec export directory. Default: tmp/icon-bake-offline.",
    )
    parser.add_argument(
        "--report",
        default=str(project_root / "tmp" / "icon-bake-offline-report.json"),
        help="JSON report path. Default: tmp/icon-bake-offline-report.json.",
    )
    parser.add_argument(
        "--asset-map",
        default=str(project_root / "data" / "items" / "asset_source_map.xml"),
        help="Linkage source map XML path.",
    )
    parser.add_argument(
        "--ffdec",
        default=str(project_root / "tools" / "ffdec" / "ffdec-cli.exe"),
        help="FFDec CLI executable path.",
    )
    parser.add_argument("--zoom", type=int, default=10, help="FFDec sprite export zoom. Default: 10.")
    parser.add_argument(
        "--image-format",
        choices=["webp", "png"],
        default="webp",
        help=(
            "Output image format for newly-written icons. Default: webp. Static frames are written as "
            "lossless WebP and full-canvas animated icons as a single animated WebP; png falls back to the "
            "legacy PNG / png-sequence behavior. Existing on-disk PNGs are not transcoded by this tool."
        ),
    )
    parser.add_argument(
        "--animated-webp-quality",
        type=int,
        default=80,
        help=(
            "Lossy quality (0-100) for assembled animated WebP icons. Default: 80. Lower it to bring a "
            "heavy long animation under --max-animated-icon-bytes before it downgrades to a static frame."
        ),
    )
    parser.add_argument(
        "--animated-webp-method",
        type=int,
        default=6,
        help=(
            "WebP encoder effort (0-6) for assembled animated WebP icons. Default: 6 (smallest for short "
            "animations). For very long animations a lower method can encode much faster and, in some "
            "Pillow builds, smaller; tune alongside --animated-webp-quality to fit the byte budget."
        ),
    )
    parser.add_argument(
        "--icon-size",
        type=int,
        default=128,
        help=(
            "Canvas size (px) for STATIC icon frames + the diff-gate. Default: 128 (= 2x the "
            "<=48px UI display; 256 over-renders ~5x). Use 160/256 if a larger item-icon view "
            "appears (vector source re-bakes at any size)."
        ),
    )
    parser.add_argument(
        "--animated-icon-size",
        type=int,
        default=128,
        help=(
            "Canvas size (px) for composing/normalizing ANIMATED and nested-canvas icon frames. "
            "Default: 128. Animated frames render at a display-appropriate size so long animations "
            "stay under --max-animated-icon-bytes (e.g. 强化石 256^2=2.4MB over budget vs 128^2~0.6MB)."
        ),
    )
    parser.add_argument(
        "--animation-fps",
        type=float,
        default=24.0,
        help="Frame rate metadata for exported animated icon frame sequences. Default: 24.",
    )
    parser.add_argument(
        "--export-animated-frames",
        action="store_true",
        help=(
            "When a symbol's own exported PNG frames contain more than one unique frame, write frames[]/"
            "timelineFrames[] metadata and all unique PNG frame files. Single-child nested-only MovieClip "
            "animation with an empty stripped base is exported as full-canvas child frames instead of LCM "
            "precomposition."
        ),
    )
    parser.add_argument("--dry-run", action="store_true", help="Do not write PNGs or manifest.")
    parser.add_argument(
        "--nested-frame1-viewport",
        action="store_true",
        help=(
            "For stopped item icons with a semantic second frame and one direct animated layer, "
            "fit the layered animation to the first frame's visible bounds. Other icons keep "
            "their existing canvas behavior."
        ),
    )
    parser.add_argument(
        "--force-overwrite-existing",
        action="store_true",
        help=(
            "Allow FFDec output to overwrite existing PNGs. By default existing icons are layout-protected: "
            "large diffs are reported but the old PNG is kept, so offline bake only fills missing icons safely."
        ),
    )
    parser.add_argument(
        "--no-source-aware-refresh",
        action="store_true",
        help=(
            "Disable the default provenance-aware refresh for static f1 icons. Normally an existing icon is "
            "auto-refreshed only when its prior trusted bake provenance matches the on-disk pixels and render "
            "recipe, while both the source SWF digest and the normalized rendered pixels changed."
        ),
    )
    parser.add_argument(
        "--allow-layout-regression-risk",
        action="store_true",
        help=(
            "Required when combining --force-overwrite-existing with an unfiltered full bake. "
            "Full FFDec overwrites can shift/crop existing icons versus Flash/AS2 runtime rendering; "
            "prefer leaving layout protection enabled for production refreshes."
        ),
    )
    parser.add_argument(
        "--resolve-only",
        action="store_true",
        help="Only resolve XML targets against asset_source_map.xml and write the report; skip FFDec export.",
    )
    parser.add_argument(
        "--animation-structure-audit-only",
        action="store_true",
        help=(
            "Resolve symbols and audit SWF timeline structure with script/xml exports only. This skips PNG "
            "sprite export and reports first-frame stop, nested animation, and layered export candidates."
        ),
    )
    parser.add_argument(
        "--animation-candidates-only",
        action="store_true",
        help=(
            "After structure analysis, export only nested animation candidates that can be represented as "
            "single-child canvas or direct layered icon sequences. Requires --export-animated-frames."
        ),
    )
    parser.add_argument(
        "--animation-candidate-report",
        default="",
        help=(
            "Optional structure-audit report to seed --animation-candidates-only. When provided, the bake "
            "filters targets from animationStructureCandidates before exporting scripts/xml/png, so promotion "
            "runs do not rescan every resolved icon."
        ),
    )
    parser.add_argument(
        "--animation-candidate-strategy",
        choices=["all", "direct-layered", "single-child"],
        default="all",
        help=(
            "Limit --animation-candidates-only to a candidate strategy. Default: all."
        ),
    )
    parser.add_argument(
        "--animated-candidate-max-source-frames",
        type=int,
        default=0,
        help=(
            "Optional source-frame ceiling for --animation-candidates-only. Candidates whose longest "
            "animated descendant exceeds this value are skipped before PNG export. Use 0 to disable."
        ),
    )
    parser.add_argument(
        "--keep-tmp",
        action="store_true",
        help="Keep temporary FFDec exports after completion.",
    )
    parser.add_argument(
        "--purge",
        action="store_true",
        help="After a full all-scope bake, remove manifest entries/files not in the derived target set.",
    )
    parser.add_argument(
        "--conflict-policy",
        choices=["skip", "first", "last"],
        default="skip",
        help="How to handle linkage ids with multiple source SWFs. Default: skip.",
    )
    parser.add_argument(
        "--ffdec-timeout-seconds",
        type=int,
        default=120,
        help="Timeout for each FFDec subprocess. Use 0 to disable. Default: 120.",
    )
    parser.add_argument(
        "--max-animated-icon-bytes",
        type=int,
        default=0,
        help=(
            "Optional per-icon byte budget for animated outputs. Entries over the budget are "
            "reported and downgraded to a static first-frame icon. Use 0 to disable. Default: 0."
        ),
    )
    parser.add_argument(
        "--strict",
        action="store_true",
        help="Exit nonzero if any target cannot be resolved/exported.",
    )
    return parser.parse_args()


def xml_root(path: Path) -> ET.Element:
    text = path.read_text(encoding="utf-8")
    # Some shipped data descriptions contain prose like "C&T"; keep source files untouched.
    text = BARE_AMPERSAND_RE.sub("&amp;", text)
    try:
        return ET.fromstring(text)
    except ET.ParseError as exc:
        raise ET.ParseError(f"{path}: {exc}") from exc


def child_text(element: ET.Element, tag: str) -> str | None:
    child = element.find(tag)
    if child is None or child.text is None:
        return None
    text = child.text.strip()
    return text or None


def crc32_hex(text: str) -> str:
    return f"{zlib.crc32(text.encode('utf-8')) & 0xFFFFFFFF:08x}"


def normalized_names(raw_names: list[str]) -> set[str]:
    names: set[str] = set()
    for raw in raw_names:
        for part in raw.split(","):
            name = part.strip()
            if name:
                names.add(name)
    return names


def add_target(targets: OrderedDict[str, IconTarget], name: str | None, scope: str, source_hint: str) -> None:
    if not name:
        return
    # Runtime code always calls attachMovie("图标-" + iconName). Manifest keys stay naked.
    naked = name.removeprefix(ICON_PREFIX)
    if naked and naked not in targets:
        targets[naked] = IconTarget(
            name=naked,
            linkage_id=ICON_PREFIX + naked,
            scope=scope,
            source_hint=source_hint,
        )


def load_tier_keys(project_root: Path) -> list[str]:
    config_path = project_root / "data" / "equipment" / "equipment_config.xml"
    if not config_path.exists():
        return list(DEFAULT_TIER_KEYS)
    root = xml_root(config_path)
    keys: list[str] = []
    for mapping in root.findall(".//TierMapping"):
        key = (mapping.get("key") or "").strip()
        if key and key not in keys:
            keys.append(key)
    return keys or list(DEFAULT_TIER_KEYS)


def load_item_targets(project_root: Path) -> OrderedDict[str, IconTarget]:
    targets: OrderedDict[str, IconTarget] = OrderedDict()
    items_dir = project_root / "data" / "items"
    list_root = xml_root(items_dir / "list.xml")
    tier_keys = load_tier_keys(project_root)

    for node in list_root.findall("items"):
        if node.text is None:
            continue
        rel = node.text.strip()
        if not rel:
            continue
        source_path = items_dir / rel
        if not source_path.exists():
            raise FileNotFoundError(f"Missing item XML referenced by list.xml: {source_path}")
        file_root = xml_root(source_path)
        for item in file_root.findall("item"):
            item_name = child_text(item, "name") or rel
            add_target(targets, child_text(item, "icon"), "item", f"{rel}:{item_name}")
            # Equipment-granted battle skills use the item manifest too. Include
            # alternate definitions loaded by a lifecycle (e.g. D-12's Q switch).
            for skill in [*item.findall("skill"), *item.findall("lifecycle/*/init/initParam/*")]:
                if skill.find("skillname") is not None:
                    add_target(targets, child_text(skill, "iconKey"), "item", f"{rel}:{item_name}:{skill.tag}")
            for tier_key in tier_keys:
                tier = item.find(tier_key)
                if tier is not None:
                    add_target(
                        targets,
                        child_text(tier, "icon"),
                        "item-tier",
                        f"{rel}:{item_name}:{tier_key}",
                    )
    return targets


def load_skill_targets(project_root: Path) -> OrderedDict[str, IconTarget]:
    targets: OrderedDict[str, IconTarget] = OrderedDict()
    skills_path = project_root / "data" / "skills" / "skills.xml"
    if not skills_path.exists():
        return targets
    root = xml_root(skills_path)
    for skill in root.findall("Skill"):
        name = child_text(skill, "Name")
        add_target(targets, name, "skill", f"skills.xml:{skill.get('id', '?')}")
    return targets


def derive_targets(project_root: Path, scope: str) -> OrderedDict[str, IconTarget]:
    targets: OrderedDict[str, IconTarget] = OrderedDict()
    if scope in ("items", "all"):
        targets.update(load_item_targets(project_root))
    if scope in ("skills", "all"):
        for name, target in load_skill_targets(project_root).items():
            if name not in targets:
                targets[name] = target
    return targets


def apply_target_filters(
    targets: OrderedDict[str, IconTarget], names: set[str], limit: int
) -> OrderedDict[str, IconTarget]:
    filtered: OrderedDict[str, IconTarget] = OrderedDict()
    for name, target in targets.items():
        if names and name not in names:
            continue
        filtered[name] = target
        if limit > 0 and len(filtered) >= limit:
            break
    return filtered


def parse_asset_map(path: Path) -> tuple[dict[str, AssetSource], dict[str, list[AssetSource]]]:
    root = xml_root(path)
    assets: dict[str, AssetSource] = {}
    conflicts: dict[str, list[AssetSource]] = {}

    for node in root.findall("asset"):
        linkage_id = node.get("id")
        swf = node.get("swf")
        if linkage_id and swf:
            assets[linkage_id] = AssetSource(swf=swf, symbol_name=node.get("symbolName"))

    for node in root.findall("conflict"):
        linkage_id = node.get("id")
        if not linkage_id:
            continue
        sources: list[AssetSource] = []
        for source in node.findall("source"):
            swf = source.get("swf")
            if swf:
                sources.append(
                    AssetSource(swf=swf, symbol_name=source.get("symbolName"), conflict=True)
                )
        if sources:
            conflicts[linkage_id] = sources
    return assets, conflicts


def resolve_target_source(
    target: IconTarget,
    assets: dict[str, AssetSource],
    conflicts: dict[str, list[AssetSource]],
    conflict_policy: str,
) -> tuple[AssetSource | None, str | None]:
    if target.linkage_id in conflicts:
        sources = conflicts[target.linkage_id]
        if conflict_policy == "skip":
            return None, "conflict"
        if conflict_policy == "first":
            return sources[0], "conflict:first"
        return sources[-1], "conflict:last"

    source = assets.get(target.linkage_id)
    if source is None:
        return None, "missing_asset"
    return source, None


def run_command(
    args: list[str],
    cwd: Path,
    timeout_seconds: int | None = None,
) -> subprocess.CompletedProcess[str]:
    timeout = timeout_seconds if timeout_seconds and timeout_seconds > 0 else None
    # Windows 的 .bat 会再启动 Java。先清理进程树，再结束父进程；
    # 临时文件承接输出，避免孤儿进程持有 PIPE 让超时后的 communicate 永久等待。
    with tempfile.TemporaryFile() as output:
        process = subprocess.Popen(
            args,
            cwd=str(cwd),
            stdout=output,
            stderr=subprocess.STDOUT,
            creationflags=subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0,
        )
        timed_out = False
        try:
            process.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            timed_out = True
            if sys.platform == "win32":
                try:
                    subprocess.run(["taskkill", "/PID", str(process.pid), "/T", "/F"],
                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                   creationflags=subprocess.CREATE_NO_WINDOW, timeout=10)
                except (OSError, subprocess.TimeoutExpired):
                    pass
            if process.poll() is None:
                process.kill()
            process.wait(timeout=10)
        output.seek(0)
        text = output.read().decode("utf-8", errors="replace")
        if timed_out:
            text += f"\n[timeout after {timeout_seconds}s]"
        return subprocess.CompletedProcess(args, 124 if timed_out else process.returncode, text)


def remove_tree(path: Path, *, retries: int = 3, delay_seconds: float = 0.2) -> bool:
    for attempt in range(max(1, retries)):
        if not path.exists():
            return True
        try:
            shutil.rmtree(path)
            return True
        except OSError:
            if attempt >= retries - 1:
                return False
            time.sleep(delay_seconds)
    return not path.exists()


def safe_key(value: str) -> str:
    return f"{zlib.crc32(value.encode('utf-8')) & 0xFFFFFFFF:08x}"


def load_symbol_class(
    ffdec: Path, project_root: Path, tmp_dir: Path, swf_rel: str, timeout_seconds: int | None = None
) -> tuple[dict[str, int], dict[str, Any] | None]:
    swf_path = project_root / swf_rel
    if not swf_path.exists():
        return {}, {"swf": swf_rel, "error": "missing_swf"}

    out_dir = tmp_dir / "symbols" / safe_key(swf_rel)
    if out_dir.exists():
        remove_tree(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    result = run_command([str(ffdec), "-export", "symbolClass", str(out_dir), str(swf_path)], project_root, timeout_seconds)
    if result.returncode != 0:
        return {}, {
            "swf": swf_rel,
            "error": "symbolClass_failed",
            "exitCode": result.returncode,
            "outputTail": result.stdout[-2000:],
        }

    csv_path = out_dir / "symbols.csv"
    if not csv_path.exists():
        return {}, {"swf": swf_rel, "error": "symbols_csv_missing"}

    mapping: dict[str, int] = {}
    for raw in csv_path.read_text(encoding="utf-8-sig", errors="replace").splitlines():
        line = raw.strip()
        if not line or ";" not in line:
            continue
        char_id_text, linkage_id = line.split(";", 1)
        try:
            mapping[linkage_id] = int(char_id_text)
        except ValueError:
            continue
    return mapping, None


def export_sprites(
    ffdec: Path,
    project_root: Path,
    tmp_dir: Path,
    swf_rel: str,
    character_ids: list[int],
    zoom: int,
    timeout_seconds: int | None = None,
) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    if not character_ids:
        return None, None
    swf_path = project_root / swf_rel
    out_dir = raw_export_dir(tmp_dir, swf_rel)
    if out_dir.exists():
        remove_tree(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    unique_ids = sorted(set(character_ids))
    select_id = ",".join(str(i) for i in unique_ids)
    result = run_command(
        [
            str(ffdec),
            "-zoom",
            str(zoom),
            "-format",
            "sprite:png",
            "-selectid",
            select_id,
            "-export",
            "sprite",
            str(out_dir),
            str(swf_path),
        ],
        project_root,
        timeout_seconds,
    )
    if result.returncode == 0:
        return None, None

    failed: list[dict[str, Any]] = []
    recovered = 0
    for character_id in unique_ids:
        retry = run_command(
            [
                str(ffdec),
                "-zoom",
                str(zoom),
                "-format",
                "sprite:png",
                "-selectid",
                str(character_id),
                "-export",
                "sprite",
                str(out_dir),
                str(swf_path),
            ],
            project_root,
            timeout_seconds,
        )
        if retry.returncode == 0:
            recovered += 1
        else:
            failed.append(
                {
                    "characterId": character_id,
                    "exitCode": retry.returncode,
                    "outputTail": retry.stdout[-1200:],
                }
            )

    fallback = {
        "swf": swf_rel,
        "batchExitCode": result.returncode,
        "requested": len(unique_ids),
        "recovered": recovered,
        "failed": len(failed),
    }
    if failed:
        fallback["failedCharacterIds"] = [item["characterId"] for item in failed]
        fallback["failedSamples"] = failed[:5]
        return {
            "swf": swf_rel,
            "error": "sprite_export_partial_failed",
            "batchExitCode": result.returncode,
            "requested": len(unique_ids),
            "recovered": recovered,
            "failed": len(failed),
            "failedCharacterIds": fallback["failedCharacterIds"],
            "outputTail": result.stdout[-2000:],
        }, fallback
    return None, fallback


def export_sprites_from_swf_path(
    ffdec: Path,
    project_root: Path,
    swf_path: Path,
    out_dir: Path,
    swf_label: str,
    character_ids: list[int],
    zoom: int,
    timeout_seconds: int | None = None,
) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    if not character_ids:
        return None, None
    if out_dir.exists():
        remove_tree(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    unique_ids = sorted(set(character_ids))
    select_id = ",".join(str(i) for i in unique_ids)
    result = run_command(
        [
            str(ffdec),
            "-zoom",
            str(zoom),
            "-format",
            "sprite:png",
            "-selectid",
            select_id,
            "-export",
            "sprite",
            str(out_dir),
            str(swf_path),
        ],
        project_root,
        timeout_seconds,
    )
    if result.returncode == 0:
        return None, None

    failed: list[dict[str, Any]] = []
    recovered = 0
    for character_id in unique_ids:
        retry = run_command(
            [
                str(ffdec),
                "-zoom",
                str(zoom),
                "-format",
                "sprite:png",
                "-selectid",
                str(character_id),
                "-export",
                "sprite",
                str(out_dir),
                str(swf_path),
            ],
            project_root,
            timeout_seconds,
        )
        if retry.returncode == 0:
            recovered += 1
        else:
            failed.append(
                {
                    "characterId": character_id,
                    "exitCode": retry.returncode,
                    "outputTail": retry.stdout[-1200:],
                }
            )

    fallback = {
        "swf": swf_label,
        "batchExitCode": result.returncode,
        "requested": len(unique_ids),
        "recovered": recovered,
        "failed": len(failed),
    }
    if failed:
        fallback["failedCharacterIds"] = [item["characterId"] for item in failed]
        fallback["failedSamples"] = failed[:5]
        return {
            "swf": swf_label,
            "error": "sprite_export_partial_failed",
            "batchExitCode": result.returncode,
            "requested": len(unique_ids),
            "recovered": recovered,
            "failed": len(failed),
            "failedCharacterIds": fallback["failedCharacterIds"],
            "outputTail": result.stdout[-2000:],
        }, fallback
    return None, fallback


def raw_export_dir(tmp_dir: Path, swf_rel: str) -> Path:
    return tmp_dir / "raw" / safe_key(swf_rel)


def raw_script_export_dir(tmp_dir: Path, swf_rel: str) -> Path:
    return tmp_dir / "scripts" / safe_key(swf_rel)


def is_safe_export_dir_name(directory_name: str, character_id: int) -> bool:
    prefix = f"DefineSprite_{character_id}"
    return directory_name == prefix or directory_name.startswith(prefix + "_")


def find_exported_frame_dir(tmp_dir: Path, swf_rel: str, character_id: int) -> Path | None:
    base = raw_export_dir(tmp_dir, swf_rel)
    if not base.exists():
        return None
    for directory in base.iterdir():
        if directory.is_dir() and is_safe_export_dir_name(directory.name, character_id):
            return directory
    return None


def find_exported_frame(tmp_dir: Path, swf_rel: str, character_id: int, frame_number: int) -> Path | None:
    directory = find_exported_frame_dir(tmp_dir, swf_rel, character_id)
    if directory is None:
        return None
    candidate = directory / f"{frame_number}.png"
    return candidate if candidate.exists() else None


def find_exported_frame_paths(tmp_dir: Path, swf_rel: str, character_id: int) -> list[Path]:
    directory = find_exported_frame_dir(tmp_dir, swf_rel, character_id)
    if directory is None:
        return []
    return find_exported_frame_paths_in_dir(directory)


def find_exported_frame_dir_in_base(base: Path, character_id: int) -> Path | None:
    if not base.exists():
        return None
    for directory in base.iterdir():
        if directory.is_dir() and is_safe_export_dir_name(directory.name, character_id):
            return directory
    return None


def find_exported_frame_paths_in_dir(directory: Path | None) -> list[Path]:
    if directory is None:
        return []
    frames: list[tuple[int, Path]] = []
    for path in directory.glob("*.png"):
        try:
            frames.append((int(path.stem), path))
        except ValueError:
            continue
    frames.sort(key=lambda item: item[0])
    return [path for _index, path in frames]


def raw_xml_export_path(tmp_dir: Path, swf_rel: str) -> Path:
    return tmp_dir / "raw-xml" / safe_key(swf_rel) / "swf.xml"


def export_swf_xml(
    ffdec: Path,
    project_root: Path,
    tmp_dir: Path,
    swf_rel: str,
    timeout_seconds: int | None = None,
) -> tuple[Path | None, dict[str, Any] | None]:
    swf_path = project_root / swf_rel
    out_path = raw_xml_export_path(tmp_dir, swf_rel)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    if out_path.exists():
        return out_path, None
    result = run_command([str(ffdec), "-swf2xml", str(swf_path), str(out_path)], project_root, timeout_seconds)
    if result.returncode != 0 or not out_path.exists():
        error = "swf_xml_timeout" if result.returncode == 124 else "swf_xml_failed"
        return None, {
            "swf": swf_rel,
            "error": error,
            "exitCode": result.returncode,
            "outputTail": result.stdout[-2000:],
        }
    return out_path, None


def xml2swf(
    ffdec: Path,
    project_root: Path,
    xml_path: Path,
    swf_path: Path,
    swf_label: str,
    timeout_seconds: int | None = None,
) -> dict[str, Any] | None:
    swf_path.parent.mkdir(parents=True, exist_ok=True)
    if swf_path.exists():
        swf_path.unlink()
    result = run_command([str(ffdec), "-xml2swf", str(xml_path), str(swf_path)], project_root, timeout_seconds)
    if result.returncode == 0 and swf_path.exists():
        return None
    return {
        "swf": swf_label,
        "error": "xml2swf_failed",
        "exitCode": result.returncode,
        "outputTail": result.stdout[-2000:],
    }


def export_scripts(
    ffdec: Path,
    project_root: Path,
    tmp_dir: Path,
    swf_rel: str,
    timeout_seconds: int | None = None,
) -> dict[str, Any] | None:
    swf_path = project_root / swf_rel
    out_dir = raw_script_export_dir(tmp_dir, swf_rel)
    if out_dir.exists():
        remove_tree(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    result = run_command(
        [
            str(ffdec),
            "-format",
            "script:as",
            "-export",
            "script",
            str(out_dir),
            str(swf_path),
        ],
        project_root,
        timeout_seconds,
    )
    if result.returncode == 0:
        return None
    return {
        "swf": swf_rel,
        "error": "script_export_failed",
        "exitCode": result.returncode,
        "outputTail": result.stdout[-2000:],
    }


def first_child_named(element: ET.Element, tag: str) -> ET.Element | None:
    for child in list(element):
        if child.tag == tag:
            return child
    return None


def parse_xml_matrix(element: ET.Element | None) -> Matrix:
    if element is None:
        return IDENTITY
    has_scale = element.get("hasScale") == "true"
    has_rotate = element.get("hasRotate") == "true"
    a = float(element.get("scaleX") or 1) if has_scale else 1.0
    d = float(element.get("scaleY") or 1) if has_scale else 1.0
    c = float(element.get("rotateSkew0") or 0) if has_rotate else 0.0
    b = float(element.get("rotateSkew1") or 0) if has_rotate else 0.0
    tx = float(element.get("translateX") or 0) / 20.0
    ty = float(element.get("translateY") or 0) / 20.0
    return Matrix(a=a, b=b, c=c, d=d, tx=tx, ty=ty)


def parse_rgba(element: ET.Element | None) -> dict[str, int] | None:
    if element is None:
        return None
    return {
        "red": int(float(element.get("red") or 0)),
        "green": int(float(element.get("green") or 0)),
        "blue": int(float(element.get("blue") or 0)),
        "alpha": int(float(element.get("alpha") or 255)),
    }


def parse_color_transform(element: ET.Element | None) -> dict[str, Any] | None:
    if element is None:
        return None
    return {
        "type": "colorTransform",
        "redMultTerm": int(float(element.get("redMultTerm") or 256)),
        "greenMultTerm": int(float(element.get("greenMultTerm") or 256)),
        "blueMultTerm": int(float(element.get("blueMultTerm") or 256)),
        "alphaMultTerm": int(float(element.get("alphaMultTerm") or 256)),
        "redAddTerm": int(float(element.get("redAddTerm") or 0)),
        "greenAddTerm": int(float(element.get("greenAddTerm") or 0)),
        "blueAddTerm": int(float(element.get("blueAddTerm") or 0)),
        "alphaAddTerm": int(float(element.get("alphaAddTerm") or 0)),
    }


def parse_filter_list(element: ET.Element) -> list[dict[str, Any]]:
    filters: list[dict[str, Any]] = []
    for flag in ("HasClipDepth", "HasClipActions", "OpaqueBackground", "HasCacheAsBitmap"):
        if element.get("placeFlag" + flag) == "true":
            filters.append({"type": "unsupported", "reason": "placement_boundary", "filterType": flag})
    if element.get("placeFlagHasVisible") == "true" and element.get("visible") not in ("1", "true"):
        filters.append({"type": "unsupported", "reason": "hidden_placement", "filterType": "visibility"})
    if element.get("placeFlagHasBlendMode") == "true" and element.get("blendMode") not in ("0", "1"):
        filters.append({"type": "unsupported", "reason": "placement_boundary", "filterType": "blendMode"})
    color_transform = parse_color_transform(first_child_named(element, "colorTransform"))
    if color_transform is not None:
        filters.append(color_transform)

    surface_filter_list = first_child_named(element, "surfaceFilterList")
    if surface_filter_list is None:
        return filters

    for item in list(surface_filter_list):
        filter_type = item.get("type") or ""
        if filter_type == "COLORMATRIXFILTER":
            matrix_element = first_child_named(item, "matrix")
            values: list[float] = []
            if matrix_element is not None:
                for value_item in list(matrix_element):
                    if value_item.text is None:
                        continue
                    values.append(float(value_item.text.strip()))
            if len(values) == 20:
                filters.append({"type": "colorMatrix", "matrix": values})
            else:
                filters.append({"type": "unsupported", "filterType": filter_type, "reason": "invalid_matrix"})
        elif filter_type == "GLOWFILTER":
            filters.append(
                {
                    "type": "glow",
                    "blurX": float(item.get("blurX") or 0),
                    "blurY": float(item.get("blurY") or 0),
                    "strength": float(item.get("strength") or 1),
                    "innerGlow": item.get("innerGlow") == "true",
                    "knockout": item.get("knockout") == "true",
                    "compositeSource": item.get("compositeSource") != "false",
                    "passes": int(float(item.get("passes") or 1)),
                    "color": parse_rgba(first_child_named(item, "glowColor")) or {
                        "red": 0,
                        "green": 0,
                        "blue": 0,
                        "alpha": 255,
                    },
                }
            )
        else:
            filters.append({"type": "unsupported", "filterType": filter_type or "<unknown>"})
    return filters


def parse_sprite_graph(xml_path: Path) -> dict[int, dict[str, Any]]:
    def placement_fields(tag):
        return {"matrix": parse_xml_matrix(tag.find("matrix")), "filters": parse_filter_list(tag)}
    return swf_placements.parse_sprite_graph(xml_path, placement_fields)


def script_define_id(path_part: str) -> int | None:
    match = SCRIPT_DEFINE_DIR_RE.match(path_part)
    if not match:
        return None
    return int(match.group(1))


def script_frame_number(path_part: str) -> int | None:
    match = SCRIPT_FRAME_DIR_RE.match(path_part)
    if not match:
        return None
    return int(match.group(1))


def compact_action_script(script: str) -> str:
    without_block = BLOCK_COMMENT_RE.sub("", script)
    without_line = LINE_COMMENT_RE.sub("", without_block)
    return re.sub(r"\s+", "", without_line)


def is_plain_stop_script(script: str) -> bool:
    compact = compact_action_script(script)
    return compact in ("stop();", "stop()")


def collect_timeline_scripts(tmp_dir: Path, swf_rel: str) -> dict[int, dict[str, Any]]:
    base = raw_script_export_dir(tmp_dir, swf_rel) / "scripts"
    controls: dict[int, dict[str, Any]] = defaultdict(lambda: {"frameScripts": defaultdict(list), "clipActions": []})
    if not base.exists():
        return {}
    for path in base.rglob("*.as"):
        rel_parts = path.relative_to(base).parts
        char_id: int | None = None
        frame_number: int | None = None
        for part in rel_parts:
            if char_id is None:
                char_id = script_define_id(part)
            if frame_number is None:
                frame_number = script_frame_number(part)
        if char_id is None:
            continue
        try:
            script = path.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        is_clip_action = any("CLIPACTIONRECORD" in part or "onClipEvent" in part for part in rel_parts)
        if is_clip_action:
            controls[char_id]["clipActions"].append({"frame": frame_number, "path": path.name})
        else:
            controls[char_id]["frameScripts"][frame_number or 0].append(script)
    return controls


def has_plain_frame1_stop(controls: dict[int, dict[str, Any]], character_id: int) -> bool:
    control = controls.get(character_id) or {}
    frame_scripts = control.get("frameScripts") or {}
    return any(is_plain_stop_script(script) for script in (frame_scripts.get(1) or []))


def animated_descendants(
    graph: dict[int, dict[str, Any]],
    controls: dict[int, dict[str, Any]],
    character_id: int,
    *,
    max_depth: int = 8,
) -> tuple[list[dict[str, Any]], int]:
    descendants: list[dict[str, Any]] = []
    stopped_descendants = 0

    def child_ids_for(info: dict[str, Any], frame1_only: bool) -> list[int]:
        if frame1_only:
            return list((info.get("childrenByFrame") or {}).get("1") or [])
        return list(info.get("children") or [])

    def visit(sprite_id: int, depth: int, path: list[int], frame1_only: bool) -> None:
        nonlocal stopped_descendants
        if depth > max_depth or sprite_id in path[:-1]:
            return
        info = checked_sprite(graph, sprite_id)
        if not info:
            return
        for child_id in child_ids_for(info, frame1_only):
            child = graph.get(child_id)
            if not child:
                continue
            child_frames = int(child.get("frameCount") or 0)
            child_path = path + [child_id]
            child_stopped = has_plain_frame1_stop(controls, child_id)
            if child_frames > 1:
                if child_stopped:
                    stopped_descendants += 1
                else:
                    descendants.append(
                        {
                            "characterId": child_id,
                            "frameCount": child_frames,
                            "depth": depth + 1,
                            "path": child_path,
                        }
                    )
            visit(child_id, depth + 1, child_path, child_stopped)

    visit(character_id, 0, [character_id], has_plain_frame1_stop(controls, character_id))
    descendants.sort(key=lambda item: (item["depth"], -item["frameCount"], item["characterId"]))
    return descendants, stopped_descendants


def nested_animation_audit(
    graph: dict[int, dict[str, Any]],
    controls: dict[int, dict[str, Any]],
    character_id: int,
    *,
    max_depth: int = 8,
) -> dict[str, Any]:
    descendants, stopped_descendants = animated_descendants(
        graph,
        controls,
        character_id,
        max_depth=max_depth,
    )
    max_frame_count = max((item["frameCount"] for item in descendants), default=0)
    return {
        "nestedAnimatedDescendantCount": len(descendants),
        "nestedStoppedDescendantCount": stopped_descendants,
        "maxNestedDescendantFrameCount": max_frame_count,
        "sampleNestedDescendants": descendants[:5],
    }


def accumulated_frame1_matrix(
    graph: dict[int, dict[str, Any]],
    path: list[int],
) -> Matrix | None:
    matrix = IDENTITY
    for index in range(len(path) - 1):
        instance = first_frame_instance(graph, path[index], path[index + 1])
        if not instance:
            return None
        matrix = multiply(matrix, instance.get("matrix") or IDENTITY)
    return matrix


def accumulated_frame1_filters(
    graph: dict[int, dict[str, Any]],
    path: list[int],
) -> list[dict[str, Any]]:
    filters: list[dict[str, Any]] = []
    complete_surface = True
    for index in reversed(range(len(path) - 1)):
        instance = first_frame_instance(graph, path[index], path[index + 1])
        if not instance:
            return [{"type": "unsupported", "reason": "missing_placement", "path": path}]
        stage = instance.get("filters") or []
        if stage and not complete_surface:
            return [{"type": "unsupported", "reason": "split_filtered_group", "path": path,
                     "groupId": path[index + 1]}]
        if index < len(path) - 2 and any(f.get("type") == "glow" for f in stage):
            return [{"type": "unsupported", "reason": "ancestor_spatial_filter", "path": path,
                     "groupId": path[index + 1]}]
        # Each FilterList is already ordered. Flatten only across single-child,
        # static wrappers whose whole painted surface is the exported leaf.
        filters.extend(stage)
        group = graph[path[index]]
        active = [item for item in group["childInstances"] if item["frame"] == 1]
        complete_surface = complete_surface and group.get("frameCount") == 1 and len(active) == 1
    return filters


def single_nested_icon_canvas_plan(
    graph: dict[int, dict[str, Any]],
    controls: dict[int, dict[str, Any]],
    character_id: int,
) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    descendants, _stopped_descendants = animated_descendants(graph, controls, character_id)
    if not descendants:
        return None, None
    if len(descendants) != 1:
        return None, {
            "reason": "multiple_animated_descendants",
            "descendantCount": len(descendants),
            "sample": descendants[:5],
        }

    descendant = descendants[0]
    path = [int(part) for part in descendant.get("path") or []]
    if len(path) < 2:
        return None, {"reason": "invalid_descendant_path", "path": path}

    matrix = accumulated_frame1_matrix(graph, path)
    if matrix is None:
        return None, {"reason": "missing_frame1_matrix", "path": path}
    if matrix.b != 0 or matrix.c != 0 or matrix.a <= 0 or matrix.d <= 0:
        return None, {
            "reason": "unsupported_matrix",
            "path": path,
            "matrix": matrix.to_json(),
        }
    filters = accumulated_frame1_filters(graph, path)
    filters_supported, filter_error = supported_icon_filters(filters)
    if not filters_supported:
        return None, filter_error

    child_id = path[-1]
    source_parent_id = path[-2]
    selected = first_frame_instance(graph, source_parent_id, child_id)
    return {
        "characterId": child_id,
        "sourceParentId": source_parent_id,
        "removal": (source_parent_id, selected["depth"], selected.get("generation", 1), child_id),
        "sourceFrameCount": int(descendant.get("frameCount") or 1),
        "path": path,
        "matrix": matrix,
        "filters": filters,
    }, None


def matrix_is_icon_canvas_supported(matrix: Matrix) -> bool:
    return matrix.a > 0 and matrix.d > 0 and matrix.b == 0 and matrix.c == 0


def direct_layered_icon_canvas_plan(
    graph: dict[int, dict[str, Any]],
    controls: dict[int, dict[str, Any]],
    character_id: int,
) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    descendants, _stopped_descendants = animated_descendants(graph, controls, character_id)
    if not descendants:
        return None, None
    direct_descendants: list[dict[str, Any]] = []
    for descendant in descendants:
        path = [int(part) for part in descendant.get("path") or []]
        if len(path) != 2 or path[0] != character_id:
            return None, {
                "reason": "non_direct_animated_descendant",
                "path": path,
                "sample": descendants[:5],
            }
        direct_descendants.append(descendant)

    layer_ids = {int(descendant["characterId"]) for descendant in direct_descendants}
    parent_info = graph.get(character_id) or {}
    base_depths = [
        int(instance["depth"])
        for instance in (parent_info.get("childInstances") or [])
        if instance.get("frame") == 1
        and int(instance.get("characterId") or 0) not in layer_ids
        and "depth" in instance
    ]
    max_base_depth = max(base_depths, default=None)
    layers: list[dict[str, Any]] = []
    for descendant in direct_descendants:
        child_id = int(descendant["characterId"])
        instance = first_frame_instance(graph, character_id, child_id)
        if instance is None:
            return None, {"reason": "missing_direct_instance", "characterId": child_id}
        depth = instance.get("depth")
        if depth is None:
            return None, {"reason": "missing_layer_depth", "characterId": child_id}
        matrix = instance.get("matrix") or IDENTITY
        if not matrix_is_icon_canvas_supported(matrix):
            return None, {
                "reason": "unsupported_matrix",
                "characterId": child_id,
                "matrix": matrix.to_json(),
            }
        filters = list(instance.get("filters") or [])
        filters_supported, filter_error = supported_icon_filters(filters)
        if not filters_supported:
            payload = {"characterId": child_id}
            payload.update(filter_error or {"reason": "unsupported_filter"})
            return None, payload
        if max_base_depth is not None and int(depth) <= max_base_depth:
            return None, {
                "reason": "layer_interleaves_static_base",
                "characterId": child_id,
                "layerDepth": int(depth),
                "maxBaseDepth": max_base_depth,
            }
        layers.append(
            {
                "characterId": child_id,
                "sourceParentId": character_id,
                "sourceFrameCount": int(descendant.get("frameCount") or 1),
                "path": [character_id, child_id],
                "matrix": matrix,
                "filters": filters,
                "depth": int(depth),
                "generation": instance.get("generation", 1),
            }
        )

    layers.sort(key=lambda layer: int(layer.get("depth") or 0))
    return {
        "layers": layers,
        "removals": {(character_id, layer["depth"], layer["generation"], layer["characterId"]) for layer in layers},
        "baseDepthCount": len(base_depths),
    }, None


def matrix_payload(matrix: Any) -> dict[str, float] | None:
    return matrix.to_json() if isinstance(matrix, Matrix) else None


def nested_plan_payload(plan: dict[str, Any]) -> dict[str, Any]:
    payload = {
        "characterId": int(plan.get("characterId") or 0),
        "sourceParentId": int(plan.get("sourceParentId") or 0),
        "sourceFrameCount": int(plan.get("sourceFrameCount") or 0),
        "path": plan.get("path") or [],
    }
    matrix = matrix_payload(plan.get("matrix"))
    if matrix is not None:
        payload["matrix"] = matrix
    filters = plan.get("filters") or []
    if filters:
        payload["filters"] = filters
    return payload


def layered_plan_payload(plan: dict[str, Any]) -> dict[str, Any]:
    layers = []
    for layer in plan.get("layers") or []:
        payload = nested_plan_payload(layer)
        if "depth" in layer:
            payload["depth"] = int(layer.get("depth") or 0)
        layers.append(payload)
    return {
        "strategy": "direct-layered-icon-canvas",
        "layerCount": len(layers),
        "baseDepthCount": int(plan.get("baseDepthCount") or 0),
        "layers": layers[:8],
    }


def nested_plan_failure(single_error, layered_error):
    # A rejected split/placement effect is more specific than the alternative
    # strategy being inapplicable (for example, not a direct child).
    for error in (single_error, layered_error):
        if error and error.get("type") == "unsupported":
            return error
    return layered_error or single_error or {"reason": "no_nested_icon_canvas_plan"}


def default_nested_audit() -> dict[str, Any]:
    return {
        "nestedAnimatedDescendantCount": 0,
        "nestedStoppedDescendantCount": 0,
        "maxNestedDescendantFrameCount": 0,
        "sampleNestedDescendants": [],
    }


def icon_animation_structure_payload(
    target: IconTarget,
    swf_rel: str,
    character_id: int,
    graph: dict[int, dict[str, Any]],
    controls: dict[int, dict[str, Any]],
) -> dict[str, Any]:
    parent_info = graph.get(character_id) if graph else None
    parent_frame_count = int((parent_info or {}).get("frameCount") or 0)
    parent_plain_stop = has_plain_frame1_stop(controls, character_id)
    nested_audit = nested_animation_audit(graph, controls, character_id) if parent_info else default_nested_audit()
    payload: dict[str, Any] = {
        "name": target.name,
        "linkageId": target.linkage_id,
        "scope": target.scope,
        "swf": swf_rel,
        "characterId": character_id,
        "parentFrameCount": parent_frame_count,
        "parentPlainFrame1Stop": bool(parent_plain_stop),
        **nested_audit,
    }
    if not parent_info:
        payload["classification"] = "sprite-graph-missing"
        return payload

    if nested_audit["nestedAnimatedDescendantCount"] > 0:
        layered_plan, layered_error = direct_layered_icon_canvas_plan(graph, controls, character_id)
        single_plan, single_error = single_nested_icon_canvas_plan(graph, controls, character_id)
        layered_candidate = layered_plan is not None and (
            len(layered_plan.get("layers") or []) > 1
            or int(layered_plan.get("baseDepthCount") or 0) > 0
        )
        if parent_plain_stop:
            payload["parentPlayback"] = "static-first-frame"
        if layered_candidate:
            payload["classification"] = "direct-layered-candidate"
            payload["exportPlan"] = layered_plan_payload(layered_plan)
        elif single_plan is not None:
            payload["classification"] = "single-child-canvas-candidate"
            payload["exportPlan"] = {
                "strategy": "single-child-icon-canvas",
                **nested_plan_payload(single_plan),
            }
        else:
            error = nested_plan_failure(single_error, layered_error)
            payload["classification"] = "nested-animation-unsupported"
            payload["unsupportedReason"] = error
        return payload

    if parent_frame_count > 1:
        if parent_plain_stop:
            payload["classification"] = "plain-stop-static"
            payload["staticReason"] = "frame1_plain_stop"
            payload["collapsedFrameCount"] = max(0, parent_frame_count - 1)
        else:
            payload["classification"] = "parent-timeline-needs-png-audit"
    else:
        payload["classification"] = "static"
    return payload


def animation_candidate_filter_decision(
    payload: dict[str, Any],
    *,
    strategy: str,
    max_source_frames: int,
) -> tuple[bool, str]:
    classification = str(payload.get("classification") or "unknown")
    if classification not in ("direct-layered-candidate", "single-child-canvas-candidate"):
        return False, classification
    if strategy == "direct-layered" and classification != "direct-layered-candidate":
        return False, "strategy_not_direct_layered"
    if strategy == "single-child" and classification != "single-child-canvas-candidate":
        return False, "strategy_not_single_child"
    max_frames = int(payload.get("maxNestedDescendantFrameCount") or 0)
    # With animated-webp output, long animations compress to one small WebP and are gated by
    # the assembled byte budget instead — so the source-frame ceiling is effectively off.
    # In legacy png-sequence mode the per-frame ceiling still applies as before.
    if IMAGE_FORMAT != "webp" and max_source_frames > 0 and max_frames > max_source_frames:
        return False, "source_frame_budget"
    return True, "selected"


def collect_animation_structure_payloads(
    by_swf: dict[str, list[tuple[IconTarget, AssetSource]]],
    char_ids_by_swf: dict[str, dict[str, int]],
    sprite_graphs: dict[str, dict[int, dict[str, Any]]],
    timeline_controls_by_swf: dict[str, dict[int, dict[str, Any]]],
) -> dict[tuple[str, str], dict[str, Any]]:
    payloads: dict[tuple[str, str], dict[str, Any]] = {}
    for swf_rel, entries in by_swf.items():
        char_ids = char_ids_by_swf.get(swf_rel, {})
        sprite_graph = sprite_graphs.get(swf_rel) or {}
        timeline_controls = timeline_controls_by_swf.get(swf_rel) or {}
        for target, _source in entries:
            char_id = char_ids.get(target.name)
            if char_id is None:
                continue
            payloads[(swf_rel, target.name)] = icon_animation_structure_payload(
                target,
                swf_rel,
                char_id,
                sprite_graph,
                timeline_controls,
            )
    return payloads


def load_animation_candidate_report_targets(
    path: Path,
    *,
    strategy: str,
    max_source_frames: int,
) -> tuple[set[str], dict[str, Any]]:
    data = json.loads(path.read_text(encoding="utf-8-sig"))
    names: set[str] = set()
    counts: Counter[str] = Counter()
    selected: list[dict[str, Any]] = []
    skipped: list[dict[str, Any]] = []
    for payload in data.get("animationStructureCandidates") or []:
        name = str(payload.get("name") or "")
        if not name:
            counts["missing_name"] += 1
            continue
        keep, reason = animation_candidate_filter_decision(
            payload,
            strategy=strategy,
            max_source_frames=max_source_frames,
        )
        counts["checked"] += 1
        if keep:
            names.add(name)
            counts["selected"] += 1
            selected.append(
                {
                    "name": name,
                    "linkageId": payload.get("linkageId"),
                    "swf": payload.get("swf"),
                    "classification": payload.get("classification"),
                    "maxNestedDescendantFrameCount": payload.get("maxNestedDescendantFrameCount"),
                    "parentPlainFrame1Stop": payload.get("parentPlainFrame1Stop"),
                }
            )
        else:
            counts["skipped"] += 1
            counts["skipped_" + reason] += 1
            skipped.append(
                {
                    "name": name,
                    "linkageId": payload.get("linkageId"),
                    "swf": payload.get("swf"),
                    "classification": payload.get("classification"),
                    "maxNestedDescendantFrameCount": payload.get("maxNestedDescendantFrameCount"),
                    "reason": reason,
                }
            )
    return names, {
        "path": str(path),
        "counts": dict(counts),
        "selected": selected[:200],
        "skipped": skipped[:200],
    }


def alpha_bbox(image: Image.Image) -> tuple[int, int, int, int] | None:
    return image.convert("RGBA").getchannel("A").getbbox()


def bbox_size(bbox: tuple[int, int, int, int] | None) -> tuple[int, int] | None:
    if bbox is None:
        return None
    left, top, right, bottom = bbox
    width = max(0, int(right - left))
    height = max(0, int(bottom - top))
    if width <= 0 or height <= 0:
        return None
    return width, height


def image_content_profile(image: Image.Image) -> tuple[tuple[int, int] | None, tuple[int, int, int, int] | None]:
    bbox = alpha_bbox(image)
    return bbox_size(bbox), bbox


def normalize_icon_image(
    img: Image.Image,
    profile_size: tuple[int, int] | None = None,
    canvas_size: int | None = None,
    preserve_canvas: bool = False,
) -> Image.Image:
    # canvas_size defaults to the static ICON_SIZE. Animated/nested frame paths pass
    # ANIMATED_ICON_SIZE so long animations render at a display-appropriate, byte-budget-friendly
    # resolution; the composed canvas is still LANCZOS-resampled, so quality scales cleanly.
    #
    # FFDec sprite PNGs often include a large symbol-stage canvas. The retired AS2 bitmap exporter built
    # its matrix from MovieClip.getBounds(mc), so the offline static path must use the alpha
    # content bounds rather than the exported PNG dimensions. Nested/layered canvas paths pass
    # preserve_canvas=True because their offsets are meaningful inside the parent canvas.
    size = canvas_size if canvas_size is not None else ICON_SIZE
    source = img.convert("RGBA")
    raw_width, raw_height = source.size
    if raw_width <= 0 or raw_height <= 0:
        return Image.new("RGBA", (size, size), (0, 0, 0, 0))

    if preserve_canvas:
        working = source
        width, height = raw_width, raw_height
    else:
        bbox = alpha_bbox(source)
        if bbox is None:
            return Image.new("RGBA", (size, size), (0, 0, 0, 0))
        working = source.crop(bbox)
        width, height = working.size

    basis_w, basis_h = profile_size if profile_size is not None else (width, height)
    if basis_w <= 0 or basis_h <= 0:
        basis_w, basis_h = width, height
    if not preserve_canvas:
        # A supplied profile is only a sizing hint. Never let it crop a wider/taller
        # FFDec export; new weapon symbols can legitimately exceed the template.
        basis_w = max(basis_w, width)
        basis_h = max(basis_h, height)
    scale = size / float(max(basis_w, basis_h))
    target_w = max(1, int(round(width * scale)))
    target_h = max(1, int(round(height * scale)))
    resized = working.resize((target_w, target_h), Image.Resampling.LANCZOS)

    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    offset_x = int(round((size - target_w) / 2.0))
    offset_y = int(round((size - target_h) / 2.0))
    src_left = max(0, -offset_x)
    src_top = max(0, -offset_y)
    dst_left = max(0, offset_x)
    dst_top = max(0, offset_y)
    paste_w = min(target_w - src_left, size - dst_left)
    paste_h = min(target_h - src_top, size - dst_top)
    if paste_w > 0 and paste_h > 0:
        crop = resized.crop((src_left, src_top, src_left + paste_w, src_top + paste_h))
        canvas.alpha_composite(crop, (dst_left, dst_top))
    return canvas


def normalize_icon(
    source_png: Path,
    profile_size: tuple[int, int] | None = None,
    canvas_size: int | None = None,
    preserve_canvas: bool = False,
) -> Image.Image:
    with Image.open(source_png) as raw:
        return normalize_icon_image(raw.convert("RGBA"), profile_size, canvas_size, preserve_canvas)


def normalize_shared_animation_canvas(
    canvases: list[Image.Image],
    reference_frame: Image.Image,
    profile_size: tuple[int, int] | None,
    canvas_size: int,
) -> list[Image.Image]:
    """Use one crop/scale for the complete cycle; never crop each pose alone.

    Include all poses in the bounds so a moving child cannot be clipped. The
    actual parent reference supplies frame one, but uses the same view as every
    child frame. A separate static cover can retain the legacy f1 crop.
    """
    if not canvases:
        return []
    frames = [reference_frame.convert("RGBA")] + [im.convert("RGBA") for im in canvases[1:]]
    boxes = [box for im in frames if (box := alpha_bbox(im)) is not None]
    if not boxes:
        return [Image.new("RGBA", (canvas_size, canvas_size)) for _ in frames]
    box = (min(b[0] for b in boxes), min(b[1] for b in boxes),
           max(b[2] for b in boxes), max(b[3] for b in boxes))
    width, height = box[2] - box[0], box[3] - box[1]
    basis = (max(width, profile_size[0] if profile_size else 0),
             max(height, profile_size[1] if profile_size else 0))
    return [normalize_icon_image(im.crop(box), basis, canvas_size, preserve_canvas=True) for im in frames]


def paste_clipped(canvas: Image.Image, image: Image.Image, left: int, top: int) -> None:
    src_left = max(0, -left)
    src_top = max(0, -top)
    dst_left = max(0, left)
    dst_top = max(0, top)
    paste_w = min(image.width - src_left, canvas.width - dst_left)
    paste_h = min(image.height - src_top, canvas.height - dst_top)
    if paste_w <= 0 or paste_h <= 0:
        return
    crop = image.crop((src_left, src_top, src_left + paste_w, src_top + paste_h))
    canvas.alpha_composite(crop, (dst_left, dst_top))


def clamp_u8(value: float) -> int:
    if value <= 0:
        return 0
    if value >= 255:
        return 255
    return int(round(value))


def apply_color_transform_filter(image: Image.Image, filter_def: dict[str, Any]) -> Image.Image:
    source = image.convert("RGBA")
    data = source.tobytes()
    out = bytearray(len(data))
    red_mult = float(filter_def.get("redMultTerm", 256)) / 256.0
    green_mult = float(filter_def.get("greenMultTerm", 256)) / 256.0
    blue_mult = float(filter_def.get("blueMultTerm", 256)) / 256.0
    alpha_mult = float(filter_def.get("alphaMultTerm", 256)) / 256.0
    red_add = float(filter_def.get("redAddTerm", 0))
    green_add = float(filter_def.get("greenAddTerm", 0))
    blue_add = float(filter_def.get("blueAddTerm", 0))
    alpha_add = float(filter_def.get("alphaAddTerm", 0))
    for index in range(0, len(data), 4):
        red = data[index]
        green = data[index + 1]
        blue = data[index + 2]
        alpha = data[index + 3]
        out[index] = clamp_u8(red * red_mult + red_add)
        out[index + 1] = clamp_u8(green * green_mult + green_add)
        out[index + 2] = clamp_u8(blue * blue_mult + blue_add)
        out[index + 3] = clamp_u8(alpha * alpha_mult + alpha_add)
    return Image.frombytes("RGBA", source.size, bytes(out))


def apply_color_matrix_filter(image: Image.Image, filter_def: dict[str, Any]) -> Image.Image:
    matrix = list(filter_def.get("matrix") or [])
    if len(matrix) != 20:
        return image.convert("RGBA")
    source = image.convert("RGBA")
    data = source.tobytes()
    out = bytearray(len(data))
    for index in range(0, len(data), 4):
        red = data[index]
        green = data[index + 1]
        blue = data[index + 2]
        alpha = data[index + 3]
        out[index] = clamp_u8(
            red * matrix[0] + green * matrix[1] + blue * matrix[2] + alpha * matrix[3] + matrix[4]
        )
        out[index + 1] = clamp_u8(
            red * matrix[5] + green * matrix[6] + blue * matrix[7] + alpha * matrix[8] + matrix[9]
        )
        out[index + 2] = clamp_u8(
            red * matrix[10] + green * matrix[11] + blue * matrix[12] + alpha * matrix[13] + matrix[14]
        )
        out[index + 3] = clamp_u8(
            red * matrix[15] + green * matrix[16] + blue * matrix[17] + alpha * matrix[18] + matrix[19]
        )
    return Image.frombytes("RGBA", source.size, bytes(out))


def apply_glow_filter(image: Image.Image, filter_def: dict[str, Any]) -> Image.Image:
    source = image.convert("RGBA")
    supported, reason = supported_icon_filters([filter_def])
    if not supported:
        raise ValueError(reason)
    color = filter_def.get("color") or {}
    opacity = clamp_u8(float(color.get("alpha", 255))) / 255.0
    strength = max(0.0, float(filter_def.get("strength", 1.0)))
    if opacity == 0 or strength == 0:
        return source
    blur_x = float(filter_def.get("blurX") or 0)
    blur_y = float(filter_def.get("blurY") or 0)
    radius = max(0.0, (blur_x + blur_y) / 4.0)
    alpha = source.getchannel("A")
    if radius > 0:
        alpha = alpha.filter(ImageFilter.GaussianBlur(radius=radius))
    glow = Image.new(
        "RGBA",
        source.size,
        (
            clamp_u8(float(color.get("red", 0))),
            clamp_u8(float(color.get("green", 0))),
            clamp_u8(float(color.get("blue", 0))),
            0,
        ),
    )
    glow.putalpha(alpha.point(lambda value: clamp_u8(value * strength * opacity)))
    out = Image.new("RGBA", source.size, (0, 0, 0, 0))
    out.alpha_composite(glow)
    out.alpha_composite(source)
    return out


def supported_icon_filters(filters: list[dict[str, Any]]) -> tuple[bool, dict[str, Any] | None]:
    for filter_def in filters:
        filter_type = filter_def.get("type")
        if filter_type in ("colorTransform", "colorMatrix"):
            continue
        if filter_type == "glow":
            if (not filter_def.get("innerGlow") and not filter_def.get("knockout")
                    and filter_def.get("compositeSource", True) and filter_def.get("passes", 1) == 1
                    and filter_def.get("blurX", 0) == filter_def.get("blurY", 0)):
                continue
        if filter_type == "unsupported":
            return False, dict(filter_def)
        return False, {
            "type": "unsupported",
            "reason": "unsupported_filter",
            "filterType": filter_def.get("filterType") or filter_type or "<unknown>",
        }
    return True, None


def apply_icon_filters(image: Image.Image, filters: list[dict[str, Any]] | None) -> Image.Image:
    out = image.convert("RGBA")
    for filter_def in filters or []:
        filter_type = filter_def.get("type")
        if filter_type == "colorTransform":
            out = apply_color_transform_filter(out, filter_def)
        elif filter_type == "glow":
            out = apply_glow_filter(out, filter_def)
        elif filter_type == "colorMatrix":
            out = apply_color_matrix_filter(out, filter_def)
    return out


def nested_layer_frame_canvas(
    source_png: Path,
    parent_profile_size: tuple[int, int],
    matrix: Matrix,
    filters: list[dict[str, Any]] | None = None,
    offset: tuple[int, int] = (0, 0),
) -> Image.Image:
    with Image.open(source_png) as raw:
        layer = apply_icon_filters(raw.convert("RGBA"), filters)
    target_w = max(1, int(round(layer.width * matrix.a)))
    target_h = max(1, int(round(layer.height * matrix.d)))
    layer = layer.resize((target_w, target_h), Image.Resampling.LANCZOS)

    parent_canvas = Image.new("RGBA", parent_profile_size, (0, 0, 0, 0))
    # FFDec exports sprite PNGs cropped to transformed bounds; for an empty stripped base,
    # the child layer's transformed bbox defines the parent sprite bbox, so its local origin is (0, 0).
    paste_clipped(parent_canvas, layer, int(offset[0]), int(offset[1]))
    return parent_canvas


def nested_layer_frame_icon(
    source_png: Path,
    parent_profile_size: tuple[int, int],
    matrix: Matrix,
    filters: list[dict[str, Any]] | None = None,
    offset: tuple[int, int] = (0, 0),
    canvas_size: int | None = None,
    projection_viewport: tuple[int, int, int, int] | None = None,
) -> Image.Image:
    parent_canvas = nested_layer_frame_canvas(source_png, parent_profile_size, matrix, filters, offset)
    if projection_viewport is not None:
        parent_canvas = parent_canvas.crop(projection_viewport)
        parent_profile_size = parent_canvas.size
    # canvas_size=None keeps the static 256 output (diff-gate path); animated frame composition
    # passes ANIMATED_ICON_SIZE for the smaller, byte-budget-friendly animated stream.
    return normalize_icon_image(
        parent_canvas,
        parent_profile_size,
        canvas_size,
        preserve_canvas=True,
    )


def stopped_frame1_projection(
    parent_frame: Path,
    stripped_frame: Path,
    source_frame: Path,
    parent_profile_size: tuple[int, int],
    matrix: Matrix,
    filters: list[dict[str, Any]],
) -> tuple[tuple[int, int, int, int], tuple[int, int], Image.Image, Image.Image]:
    """Recover the first-frame viewport and child origin from the rasterized parent.

    A stopped icon's semantic full-weapon frame can enlarge every FFDec PNG canvas.
    Locate the eye's actual placement before cropping; child PNG bounds have their
    own origin, so the SWF instance translation alone is not a raster offset.
    """
    with Image.open(parent_frame) as raw:
        parent = raw.convert("RGBA")
    with Image.open(stripped_frame) as raw:
        base = raw.convert("RGBA")
    if parent.size != parent_profile_size or base.size != parent_profile_size:
        raise ValueError("frame1_projection_canvas_mismatch")
    viewport = parent.getchannel("A").getbbox()
    if viewport is None:
        raise ValueError("frame1_projection_empty_parent")

    delta = ImageChops.difference(parent, base)
    channels = delta.split()
    changed = channels[0]
    for channel in channels[1:]:
        changed = ImageChops.lighter(changed, channel)
    visible = ImageChops.lighter(parent.getchannel("A"), base.getchannel("A"))
    changed = ImageChops.multiply(changed, visible.point(lambda value: 255 if value else 0))
    changed_bbox = changed.getbbox()
    child = nested_layer_frame_canvas(source_frame, parent_profile_size, matrix, filters)
    child_bbox = child.getchannel("A").getbbox()
    if changed_bbox is None or child_bbox is None:
        raise ValueError("frame1_projection_no_visible_layer_difference")
    initial_offset = (changed_bbox[0] - child_bbox[0], changed_bbox[1] - child_bbox[1])
    base_image = normalize_icon_image(base.crop(viewport), preserve_canvas=True)
    reference = normalize_icon_image(parent.crop(viewport), preserve_canvas=True)
    return viewport, initial_offset, base_image, reference


def projection_score(stats: DiffStats) -> tuple[int, int, int, int]:
    return (
        stats.total_channel_delta,
        stats.changed_pixels,
        stats.changed_alpha_pixels,
        stats.max_channel_delta,
    )


def calibrate_layer_projection_offset(
    *,
    parent_reference: Image.Image,
    base_image: Image.Image,
    source_frame: Path,
    parent_profile_size: tuple[int, int],
    matrix: Matrix,
    filters: list[dict[str, Any]],
    search_radius: int = 6,
    initial_offset: tuple[int, int] = (0, 0),
    projection_viewport: tuple[int, int, int, int] | None = None,
) -> tuple[tuple[int, int], Image.Image, DiffStats, bool]:
    best_offset = initial_offset
    best_image = nested_layer_frame_icon(
        source_frame, parent_profile_size, matrix, filters, best_offset,
        projection_viewport=projection_viewport,
    )
    best_composite = composite_icon_layers(base_image, [best_image])
    best_close, best_stats = full_image_diff_images(parent_reference, best_composite)
    best_score = projection_score(best_stats)
    if projection_viewport is not None and best_stats.exact:
        return best_offset, best_image, best_stats, best_close

    for y_delta in range(-search_radius, search_radius + 1):
        for x_delta in range(-search_radius, search_radius + 1):
            if x_delta == 0 and y_delta == 0:
                continue
            x_offset = initial_offset[0] + x_delta
            y_offset = initial_offset[1] + y_delta
            layer_image = nested_layer_frame_icon(
                source_frame,
                parent_profile_size,
                matrix,
                filters,
                (x_offset, y_offset),
                projection_viewport=projection_viewport,
            )
            composite = composite_icon_layers(base_image, [layer_image])
            close, stats = full_image_diff_images(parent_reference, composite)
            score = projection_score(stats)
            if score < best_score or (projection_viewport is None and close):
                best_offset = (x_offset, y_offset)
                best_image = layer_image
                best_stats = stats
                best_close = close
                best_score = score
                if stats.exact or (projection_viewport is None and close and icon_canvas_projection_close(stats, close)):
                    return best_offset, best_image, best_stats, best_close

    return best_offset, best_image, best_stats, best_close


def image_diff_images(reference: Image.Image, candidate: Image.Image) -> tuple[bool, DiffStats]:
    stats = DiffStats()
    existing = reference.convert("RGBA")
    new_image = candidate.convert("RGBA")
    if existing.size != (ICON_SIZE, ICON_SIZE) or new_image.size != (ICON_SIZE, ICON_SIZE):
        return False, stats

    existing_bytes = existing.tobytes()
    new_bytes = new_image.tobytes()
    if existing_bytes == new_bytes:
        stats.exact = True
        return True, stats

    for i in range(0, len(existing_bytes), 4):
        both_fully_transparent = existing_bytes[i + 3] == 0 and new_bytes[i + 3] == 0
        r_delta = 0 if both_fully_transparent else abs(existing_bytes[i] - new_bytes[i])
        g_delta = 0 if both_fully_transparent else abs(existing_bytes[i + 1] - new_bytes[i + 1])
        b_delta = 0 if both_fully_transparent else abs(existing_bytes[i + 2] - new_bytes[i + 2])
        a_delta = abs(existing_bytes[i + 3] - new_bytes[i + 3])
        if r_delta == 0 and g_delta == 0 and b_delta == 0 and a_delta == 0:
            continue

        stats.changed_pixels += 1
        if a_delta != 0:
            stats.changed_alpha_pixels += 1
        max_delta = max(r_delta, g_delta, b_delta, a_delta)
        stats.max_channel_delta = max(stats.max_channel_delta, max_delta)
        stats.total_channel_delta += r_delta + g_delta + b_delta + a_delta

        if (
            stats.changed_pixels > MICRO_DIFF_MAX_CHANGED_PIXELS
            or stats.max_channel_delta > MICRO_DIFF_MAX_SINGLE_CHANNEL_DELTA
            or stats.total_channel_delta > MICRO_DIFF_MAX_TOTAL_CHANNEL_DELTA
            or stats.changed_alpha_pixels > MICRO_DIFF_MAX_CHANGED_ALPHA_PIXELS
        ):
            return False, stats

    if stats.changed_pixels == 0:
        stats.exact = True
        return True, stats
    stats.micro = True
    return True, stats


def full_image_diff_images(reference: Image.Image, candidate: Image.Image) -> tuple[bool, DiffStats]:
    stats = DiffStats()
    existing = reference.convert("RGBA")
    new_image = candidate.convert("RGBA")
    if existing.size != (ICON_SIZE, ICON_SIZE) or new_image.size != (ICON_SIZE, ICON_SIZE):
        return False, stats

    existing_bytes = existing.tobytes()
    new_bytes = new_image.tobytes()
    if existing_bytes == new_bytes:
        stats.exact = True
        return True, stats

    for index in range(0, len(existing_bytes), 4):
        both_fully_transparent = existing_bytes[index + 3] == 0 and new_bytes[index + 3] == 0
        red_delta = 0 if both_fully_transparent else abs(existing_bytes[index] - new_bytes[index])
        green_delta = 0 if both_fully_transparent else abs(existing_bytes[index + 1] - new_bytes[index + 1])
        blue_delta = 0 if both_fully_transparent else abs(existing_bytes[index + 2] - new_bytes[index + 2])
        alpha_delta = abs(existing_bytes[index + 3] - new_bytes[index + 3])
        if red_delta == 0 and green_delta == 0 and blue_delta == 0 and alpha_delta == 0:
            continue
        stats.changed_pixels += 1
        if alpha_delta != 0:
            stats.changed_alpha_pixels += 1
        max_delta = max(red_delta, green_delta, blue_delta, alpha_delta)
        stats.max_channel_delta = max(stats.max_channel_delta, max_delta)
        stats.total_channel_delta += red_delta + green_delta + blue_delta + alpha_delta

    if stats.changed_pixels == 0:
        stats.exact = True
        return True, stats
    stats.micro = True
    return False, stats


def image_diff(existing_path: Path, new_image: Image.Image) -> tuple[bool, DiffStats]:
    if not existing_path.exists():
        return False, DiffStats()

    try:
        with Image.open(existing_path) as raw_existing:
            return image_diff_images(raw_existing.convert("RGBA"), new_image)
    except Exception:
        return False, DiffStats()


def icon_canvas_projection_close(stats: DiffStats, close: bool) -> bool:
    return close or (
        stats.changed_pixels <= PROJECTION_MAX_CHANGED_PIXELS
        and stats.changed_alpha_pixels <= PROJECTION_MAX_CHANGED_ALPHA_PIXELS
        and stats.total_channel_delta <= PROJECTION_MAX_TOTAL_CHANNEL_DELTA
        and stats.max_channel_delta <= MICRO_DIFF_MAX_SINGLE_CHANNEL_DELTA
    )


def composite_icon_layers(base: Image.Image, layers: list[Image.Image]) -> Image.Image:
    canvas = base.convert("RGBA").copy()
    for layer in layers:
        canvas.alpha_composite(layer.convert("RGBA"))
    return canvas


def crop_icon_canvas(image: Image.Image) -> tuple[Image.Image, dict[str, int]]:
    source = image.convert("RGBA")
    bbox = source.getbbox()
    if bbox is None:
        crop = Image.new("RGBA", (1, 1), (0, 0, 0, 0))
        return crop, {
            "cropX": 0,
            "cropY": 0,
            "cropWidth": 1,
            "cropHeight": 1,
            "canvasWidth": source.width,
            "canvasHeight": source.height,
        }
    left, top, right, bottom = bbox
    crop = source.crop(bbox)
    return crop, {
        "cropX": int(left),
        "cropY": int(top),
        "cropWidth": int(right - left),
        "cropHeight": int(bottom - top),
        "canvasWidth": source.width,
        "canvasHeight": source.height,
    }


def image_extension() -> str:
    return "webp" if IMAGE_FORMAT == "webp" else "png"


def save_static_icon(image: Image.Image, output_path: Path) -> None:
    # Static frames are written losslessly so the WebP migration is byte-for-byte faithful
    # to what the old PNG path produced (no quantization on single-frame icons).
    if IMAGE_FORMAT == "webp":
        image.convert("RGBA").save(output_path, "WEBP", lossless=True, quality=100, method=6)
    else:
        image.save(output_path, format="PNG", optimize=True)


def unique_frames_in_timeline_order(frames: list[Image.Image]) -> tuple[list[Image.Image], list[int]]:
    # Preserve frame de-dup: assemble only the unique frame images, in first-seen
    # timeline order, and map every logical frame onto its unique-frame index.
    unique_images: list[Image.Image] = []
    digest_to_index: dict[str, int] = {}
    frame_to_unique: list[int] = []
    for frame in frames:
        rgba = frame.convert("RGBA")
        digest = f"{rgba.width}x{rgba.height}:{zlib.crc32(rgba.tobytes()) & 0xFFFFFFFF:08x}"
        index = digest_to_index.get(digest)
        if index is None:
            index = len(unique_images)
            digest_to_index[digest] = index
            unique_images.append(rgba)
        frame_to_unique.append(index)
    return unique_images, frame_to_unique


def per_frame_duration_ms(fps: float, durations: list[int] | None, default_repeat: int = 1) -> list[int]:
    safe_fps = fps if fps and fps > 0 else 24.0
    base_ms = max(1, int(round(1000.0 / safe_fps)))
    if durations is None:
        return [base_ms]
    return [max(1, int(round(repeat))) * base_ms for repeat in durations]


def write_animated_contact_sheet(
    project_root: Path,
    icon_name: str,
    unique_images: list[Image.Image],
    report: dict[str, Any],
    dry_run: bool,
) -> str | None:
    # QA-only: tile every unique frame on a dark background so Windows Explorer (which only
    # previews frame-1 of an animated .webp) can visually confirm the animation. Never under
    # launcher/web, never committed.
    if not unique_images:
        return None
    safe_name = re.sub(r"[^0-9A-Za-z._一-鿿-]+", "_", icon_name).strip("_") or "icon"
    sheet_dir = project_root / "tmp" / ANIM_CONTACT_SHEET_DIRNAME
    sheet_path = sheet_dir / f"{safe_name}.png"
    count = len(unique_images)
    cols = min(CONTACT_SHEET_MAX_COLS, count)
    cols = max(1, cols)
    rows = (count + cols - 1) // cols
    tile = CONTACT_SHEET_TILE
    sheet = Image.new("RGBA", (cols * tile, rows * tile), CONTACT_SHEET_BG)
    for index, frame in enumerate(unique_images):
        thumb = frame.convert("RGBA").copy()
        thumb.thumbnail((tile, tile), Image.Resampling.LANCZOS)
        col = index % cols
        row = index // cols
        offset_x = col * tile + (tile - thumb.width) // 2
        offset_y = row * tile + (tile - thumb.height) // 2
        sheet.alpha_composite(thumb, (offset_x, offset_y))
    if not dry_run:
        sheet_dir.mkdir(parents=True, exist_ok=True)
        sheet.save(sheet_path, format="PNG", optimize=True)
    report["counts"]["animated_contact_sheets"] += 1
    return str(sheet_path)


def assemble_animated_webp_entry(
    *,
    project_root: Path,
    output_dir: Path,
    hash_base: str,
    icon_name: str,
    normalized_frames: list[Image.Image],
    fps: float,
    durations: list[int] | None,
    playback: str,
    dry_run: bool,
    report: dict[str, Any],
    extra: dict[str, Any] | None = None,
    static_first_override: Image.Image | None = None,
) -> dict[str, Any] | None:
    # Assemble the unique full-canvas frames into ONE animated WebP. This replaces the
    # png-sequence for the full-canvas animated case so a 120-frame animation compresses to
    # a few hundred KB and fits --max-animated-icon-bytes instead of summing 119 PNGs.
    if not normalized_frames:
        return None
    unique_images, frame_to_unique = unique_frames_in_timeline_order(normalized_frames)
    if not unique_images:
        return None

    anim_filename = f"{hash_base}.webp"
    output_path = output_dir / anim_filename
    # Also write a standalone static first frame so a graceful byte-budget downgrade has a real
    # single-frame image to fall back to (the animated webp is referenced only by the top-level
    # "uri"; f1 stays a static frame matching the static-icon path).
    static_first_filename = f"{hash_base}_1.{image_extension()}"
    durations_ms = per_frame_duration_ms(fps, durations)
    # Lossy quality (ANIMATED_WEBP_QUALITY, default 80) keeps the animated webp small while
    # staying visually faithful; the timeline collapses duplicate frames so per-unique-frame
    # duration sums repeated holds.
    if durations is not None and len(durations) == len(unique_images):
        unique_durations = durations_ms
    else:
        # Sum the per-logical-frame base duration onto each unique frame it maps to so a
        # de-duplicated hold plays for the right length.
        base_ms = per_frame_duration_ms(fps, None)[0]
        unique_durations = [0] * len(unique_images)
        for unique_index in frame_to_unique:
            unique_durations[unique_index] += base_ms
        unique_durations = [max(1, value) for value in unique_durations]

    if not dry_run:
        output_dir.mkdir(parents=True, exist_ok=True)
        first = unique_images[0]
        if len(unique_images) == 1:
            first.save(
                output_path,
                "WEBP",
                save_all=True,
                lossless=False,
                quality=ANIMATED_WEBP_QUALITY,
                method=ANIMATED_WEBP_METHOD,
                duration=unique_durations[0],
                loop=0,
            )
        else:
            first.save(
                output_path,
                "WEBP",
                save_all=True,
                append_images=unique_images[1:],
                lossless=False,
                quality=ANIMATED_WEBP_QUALITY,
                method=ANIMATED_WEBP_METHOD,
                duration=unique_durations,
                loop=0,
            )
        save_static_icon(static_first_override if static_first_override is not None else unique_images[0],
                         output_dir / static_first_filename)

    sheet_path = write_animated_contact_sheet(project_root, icon_name, unique_images, report, dry_run)

    entry: dict[str, Any] = {
        "f1": static_first_filename,
        "uri": anim_filename,
        "playback": playback,
        "animated": True,
        "format": "webp-animated",
        "fps": fps,
        "frameCount": len(normalized_frames),
        "uniqueFrameImages": len(unique_images),
    }
    if extra:
        entry.update(extra)
    if sheet_path is not None:
        entry["_contactSheet"] = sheet_path
    return entry


def merge_webp_animation_entry(entry: dict[str, Any], fresh: dict[str, Any]) -> None:
    """Replace sequence-owned metadata after a successful native WebP export.

    In particular, a nested-animation rebake must not leave an old semantic f2
    or PNG timeline pointing at the previous artwork. Fresh f2 data, when
    explicitly produced, is applied again below; unrelated metadata is retained.
    """
    if fresh.get("format") != "webp-animated":
        raise ValueError("Expected a freshly exported animated WebP entry")
    for stale_key in ("f2", "frames", "timelineFrames", "nestedAnimation"):
        entry.pop(stale_key, None)
    entry.update(fresh)


def load_manifest(path: Path) -> OrderedDict[str, dict[str, Any]]:
    if not path.exists():
        return OrderedDict()
    raw = json.loads(path.read_text(encoding="utf-8-sig"), object_pairs_hook=OrderedDict)
    manifest: OrderedDict[str, dict[str, Any]] = OrderedDict()
    for key, value in raw.items():
        if isinstance(value, str):
            manifest[key] = {"f1": value}
        elif isinstance(value, dict):
            manifest[key] = OrderedDict((str(k), v) for k, v in value.items())
    return manifest


def save_manifest(path: Path, manifest: OrderedDict[str, dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def order_static_first_frame_entry(entry: dict[str, Any]) -> None:
    ordered_values: list[tuple[str, Any]] = []
    for key in ("playback", "animated", "frameCount", "f1"):
        if key in entry:
            ordered_values.append((key, entry.pop(key)))
    for key, value in ordered_values:
        entry[key] = value


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def rgba_render_digest(image: Image.Image) -> str:
    rgba = image.convert("RGBA")
    pixels = bytearray(rgba.tobytes())
    # Lossless WebP is free to discard RGB carried by fully transparent pixels.
    # Those hidden channels cannot affect the rendered icon and must not make a
    # freshly written file fail its own provenance check.
    for alpha_index in range(3, len(pixels), 4):
        if pixels[alpha_index] == 0:
            pixels[alpha_index - 3:alpha_index] = b"\0\0\0"
    digest = hashlib.sha256()
    digest.update(f"{rgba.width}x{rgba.height}:".encode("ascii"))
    digest.update(pixels)
    return digest.hexdigest()


def decoded_icon_digest(path: Path) -> str | None:
    if not path.exists():
        return None
    try:
        with Image.open(path) as image:
            return rgba_render_digest(image)
    except Exception:
        return None


def static_render_recipe_digest(ffdec_sha256: str, zoom: int, icon_size: int,
                               backend_jars: dict[str, str] | None = None) -> str:
    payload = {
        "schema": STATIC_BAKE_PROVENANCE_SCHEMA,
        "recipeVersion": STATIC_RENDER_RECIPE_VERSION,
        "ffdecSha256": ffdec_sha256,
        "ffdecJars": backend_jars or {},
        "pillowVersion": Image.__version__,
        "toolSha256": {name: hashlib.sha256(Path(__file__).with_name(name).read_bytes()).hexdigest()
                       for name in (Path(__file__).name, "swf_placements.py", "asset_timeline_export.py")},
        "zoom": int(zoom),
        "iconSize": int(icon_size),
    }
    canonical = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def static_bake_provenance(
    *,
    swf_rel: str,
    linkage_id: str,
    character_id: int,
    source_sha256: str,
    source_mtime_ns: int,
    recipe_sha256: str,
    rendered_image: Image.Image,
) -> dict[str, Any]:
    return {
        "schema": STATIC_BAKE_PROVENANCE_SCHEMA,
        "mode": "ffdec-static-f1",
        "sourceSwf": swf_rel,
        "linkageId": linkage_id,
        "characterId": int(character_id),
        "sourceArtifactSha256": source_sha256,
        "sourceArtifactMtimeNs": int(source_mtime_ns),
        "renderRecipeSha256": recipe_sha256,
        "renderRgbaSha256": rgba_render_digest(rendered_image),
    }


def source_aware_layout_refresh_decision(
    previous: Any,
    current: dict[str, Any],
    existing_render_digest: str | None,
) -> tuple[bool, str]:
    if not isinstance(previous, dict):
        return False, "provenance_missing"
    if previous.get("schema") != STATIC_BAKE_PROVENANCE_SCHEMA:
        return False, "provenance_schema_changed"
    for key in ("mode", "sourceSwf", "linkageId", "characterId"):
        if previous.get(key) != current.get(key):
            return False, "source_identity_changed"
    if previous.get("renderRecipeSha256") != current.get("renderRecipeSha256"):
        return False, "render_recipe_changed"
    previous_render = previous.get("renderRgbaSha256")
    if not previous_render or existing_render_digest != previous_render:
        return False, "output_drifted_from_provenance"
    if previous.get("sourceArtifactSha256") == current.get("sourceArtifactSha256"):
        return False, "source_artifact_unchanged"
    if previous_render == current.get("renderRgbaSha256"):
        return False, "rendered_pixels_unchanged"
    return True, "source_and_render_changed"


def write_icon_if_needed(
    output_dir: Path,
    filename: str,
    image: Image.Image,
    dry_run: bool,
    protect_existing_layout: bool,
) -> tuple[str, DiffStats]:
    output_path = output_dir / filename
    unchanged, stats = image_diff(output_path, image)
    if unchanged:
        # The normal layout guard deliberately treats tiny decoder/render noise as
        # unchanged. An explicit or source-authorized refresh is different: it must
        # actually make the on-disk pixels equal the candidate, otherwise a later
        # provenance check can never trust the output it supposedly refreshed.
        if stats.micro and output_path.exists() and not protect_existing_layout:
            if not dry_run:
                save_static_icon(image, output_path)
            return "updated", stats
        return "unchanged", stats
    if output_path.exists() and protect_existing_layout:
        return "layout_protected", stats
    action = "updated" if output_path.exists() else "created"
    if not dry_run:
        output_dir.mkdir(parents=True, exist_ok=True)
        save_static_icon(image, output_path)
    return action, stats


def record_icon_write_result(
    report: dict[str, Any],
    *,
    action: str,
    stats: DiffStats,
    icon_name: str,
    frame_label: str,
    filename: str,
) -> None:
    report["counts"][action] += 1
    if action == "layout_protected":
        record_issue(
            report,
            "layoutProtected",
            {
                "name": icon_name,
                "frame": frame_label,
                "filename": filename,
                "changedPixels": stats.changed_pixels,
                "maxChannelDelta": stats.max_channel_delta,
                "totalChannelDelta": stats.total_channel_delta,
                "changedAlphaPixels": stats.changed_alpha_pixels,
            },
        )
    if stats.micro:
        record_issue(
            report,
            "microdiff",
            {
                "name": icon_name,
                "frame": frame_label,
                "changedPixels": stats.changed_pixels,
                "maxChannelDelta": stats.max_channel_delta,
                "totalChannelDelta": stats.total_channel_delta,
                "changedAlphaPixels": stats.changed_alpha_pixels,
            },
        )


def write_static_icon_image(
    output_dir: Path,
    filename: str,
    image: Image.Image,
    icon_name: str,
    frame_label: str,
    dry_run: bool,
    protect_existing_layout: bool,
    report: dict[str, Any],
) -> None:
    action, stats = write_icon_if_needed(
        output_dir,
        filename,
        image,
        dry_run,
        protect_existing_layout=protect_existing_layout,
    )
    record_icon_write_result(
        report,
        action=action,
        stats=stats,
        icon_name=icon_name,
        frame_label=frame_label,
        filename=filename,
    )


def png_is_fully_transparent(path: Path) -> bool:
    try:
        with Image.open(path) as raw:
            return raw.convert("RGBA").getbbox() is None
    except Exception:
        return False


def normalized_frame_digest(source_png: Path, profile_size: tuple[int, int] | None) -> str:
    normalized = normalize_icon(source_png, profile_size)
    return f"{normalized.width}x{normalized.height}:{rgba_render_digest(normalized)}"


def stopped_item_has_semantic_frame2(
    target: IconTarget,
    *,
    parent_frame1_stop: bool,
    frame1: Path | None,
    frame2: Path | None,
    profile_size: tuple[int, int] | None,
) -> bool:
    """Keep a distinct item f2 addressable without turning it into playback animation."""
    if not parent_frame1_stop or target.scope not in ("item", "item-tier"):
        return False
    if frame1 is None or frame2 is None or png_is_fully_transparent(frame2):
        return False
    return normalized_frame_digest(frame1, profile_size) != normalized_frame_digest(frame2, profile_size)


def static_frame_pairs(parent_frame1_stop: bool, preserve_semantic_frame2: bool) -> tuple[tuple[int, str], ...]:
    if parent_frame1_stop and not preserve_semantic_frame2:
        return ((1, "f1"),)
    return ((1, "f1"), (2, "f2"))


def icon_animation_audit(
    frames: list[Path],
    profile_size: tuple[int, int] | None,
) -> dict[str, Any]:
    digest_to_first_frame: dict[str, int] = {}
    timeline_entries = 0
    duplicate_refs = 0
    longest_hold = 1
    previous_digest: str | None = None
    current_hold = 0

    for index, frame in enumerate(frames, start=1):
        digest = normalized_frame_digest(frame, profile_size)
        if digest in digest_to_first_frame:
            duplicate_refs += 1
        else:
            digest_to_first_frame[digest] = index

        if digest == previous_digest:
            current_hold += 1
        else:
            if current_hold:
                longest_hold = max(longest_hold, current_hold)
            timeline_entries += 1
            previous_digest = digest
            current_hold = 1

    if current_hold:
        longest_hold = max(longest_hold, current_hold)

    return {
        "sourceFrameCount": len(frames),
        "uniqueFrameImages": len(digest_to_first_frame),
        "duplicateFrameRefs": duplicate_refs,
        "timelineFrameEntries": timeline_entries,
        "timelineCompressedFrameRefs": max(0, len(frames) - timeline_entries),
        "longestHoldFrames": longest_hold,
        "animatedCandidate": len(digest_to_first_frame) > 1,
    }


def write_animated_icon_frames(
    frames: list[Path],
    output_dir: Path,
    hash_base: str,
    icon_name: str,
    profile_size: tuple[int, int],
    dry_run: bool,
    protect_existing_layout: bool,
    report: dict[str, Any],
    f1_profile_size: tuple[int, int] | None = None,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    frame_entries: list[dict[str, Any]] = []
    dedupe = FrameDedupeIndex()

    for index, source_frame in enumerate(frames, start=1):
        # When supplied, frame index 1 uses the same per-target content basis as
        # the static fallback; later frames stay per-frame.
        frame_basis = (
            f1_profile_size if index == 1 and f1_profile_size is not None else profile_size
        )
        normalized = normalize_icon(source_frame, frame_basis)
        digest = f"{normalized.width}x{normalized.height}:{zlib.crc32(normalized.tobytes()) & 0xFFFFFFFF:08x}"
        frame_ref = dedupe.resolve(digest, index, f"{hash_base}_{index}.png")
        filename = frame_ref.filename
        if not frame_ref.is_duplicate:
            action, stats = write_icon_if_needed(
                output_dir,
                filename,
                normalized,
                dry_run,
                protect_existing_layout=protect_existing_layout,
            )
            report["counts"][action] += 1
            if action == "layout_protected":
                record_issue(
                    report,
                    "layoutProtected",
                    {
                        "name": icon_name,
                        "frame": f"frames[{index}]",
                        "filename": filename,
                        "changedPixels": stats.changed_pixels,
                        "maxChannelDelta": stats.max_channel_delta,
                        "totalChannelDelta": stats.total_channel_delta,
                        "changedAlphaPixels": stats.changed_alpha_pixels,
                    },
                )
            if stats.micro:
                record_issue(
                    report,
                    "microdiff",
                    {
                        "name": icon_name,
                        "frame": f"frames[{index}]",
                        "changedPixels": stats.changed_pixels,
                        "maxChannelDelta": stats.max_channel_delta,
                        "totalChannelDelta": stats.total_channel_delta,
                        "changedAlphaPixels": stats.changed_alpha_pixels,
                    },
                )

        entry: dict[str, Any] = {
            "frame": index,
            "sourceFrame": index,
            "uri": filename,
        }
        if frame_ref.duplicate_of_frame is not None:
            entry["duplicateOfFrame"] = frame_ref.duplicate_of_frame
        frame_entries.append(entry)

    return frame_entries, compressed_timeline_entries(frame_entries)


def normalize_parent_animation_frames(
    frames: list[Path],
    profile_size: tuple[int, int],
    f1_profile_size: tuple[int, int] | None = None,
) -> list[Image.Image]:
    # Full-canvas parent self-animation frames, normalized exactly as the png-sequence path
    # does: f1 can use the caller's per-target content basis, later frames stay per-frame,
    # so the animated-webp output stays aligned with the static sibling.
    # Composed at ANIMATED_ICON_SIZE (smaller than the static ICON_SIZE) so long animations
    # fit the byte budget; the profile-size basis is unchanged, only the output canvas shrinks.
    normalized_frames: list[Image.Image] = []
    for index, source_frame in enumerate(frames, start=1):
        frame_basis = (
            f1_profile_size if index == 1 and f1_profile_size is not None else profile_size
        )
        normalized_frames.append(normalize_icon(source_frame, frame_basis, ANIMATED_ICON_SIZE))
    return normalized_frames


def write_nested_icon_canvas_frames(
    frames: list[Path],
    output_dir: Path,
    hash_base: str,
    icon_name: str,
    layer_id: int,
    parent_profile_size: tuple[int, int],
    matrix: Matrix,
    filters: list[dict[str, Any]] | None,
    offset: tuple[int, int],
    dry_run: bool,
    protect_existing_layout: bool,
    report: dict[str, Any],
    first_frame_override: Image.Image | None = None,
    crop_frames: bool = False,
    projection_viewport: tuple[int, int, int, int] | None = None,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], int]:
    frame_entries: list[dict[str, Any]] = []
    dedupe = FrameDedupeIndex()

    for index, source_frame in enumerate(frames, start=1):
        normalized = (
            first_frame_override.copy()
            if index == 1 and first_frame_override is not None
            else nested_layer_frame_icon(
                source_frame, parent_profile_size, matrix, filters, offset,
                projection_viewport=projection_viewport,
            )
        )
        image_to_write = normalized
        crop_meta: dict[str, int] = {}
        if crop_frames:
            image_to_write, crop_meta = crop_icon_canvas(normalized)
            report["counts"]["nested_icon_layer_crop_frame_entries"] += 1
            report["counts"]["nested_icon_layer_crop_canvas_pixels"] += normalized.width * normalized.height
            report["counts"]["nested_icon_layer_crop_pixels"] += image_to_write.width * image_to_write.height
            report["counts"]["nested_icon_layer_crop_saved_pixels"] += (
                normalized.width * normalized.height - image_to_write.width * image_to_write.height
            )
            if len(report.get("nestedIconLayerCropSamples", [])) < 20:
                record_issue(
                    report,
                    "nestedIconLayerCropSamples",
                    {
                        "name": icon_name,
                        "layerId": layer_id,
                        "frame": index,
                        **crop_meta,
                    },
                )
        digest_parts = [
            f"{image_to_write.width}x{image_to_write.height}",
            f"{zlib.crc32(image_to_write.tobytes()) & 0xFFFFFFFF:08x}",
        ]
        if crop_meta:
            digest_parts.append(
                "{cropX},{cropY},{cropWidth},{cropHeight},{canvasWidth},{canvasHeight}".format(**crop_meta)
            )
        digest = ":".join(digest_parts)
        frame_ref = dedupe.resolve(digest, index, f"{hash_base}_layer{layer_id}_{index}.png")
        filename = frame_ref.filename
        if not frame_ref.is_duplicate:
            action, stats = write_icon_if_needed(
                output_dir,
                filename,
                image_to_write,
                dry_run,
                protect_existing_layout=protect_existing_layout,
            )
            report["counts"][action] += 1
            if action == "layout_protected":
                record_issue(
                    report,
                    "layoutProtected",
                    {
                        "name": icon_name,
                        "frame": f"nestedLayer[{layer_id}][{index}]",
                        "filename": filename,
                        "changedPixels": stats.changed_pixels,
                        "maxChannelDelta": stats.max_channel_delta,
                        "totalChannelDelta": stats.total_channel_delta,
                        "changedAlphaPixels": stats.changed_alpha_pixels,
                    },
                )
            if stats.micro:
                record_issue(
                    report,
                    "microdiff",
                    {
                        "name": icon_name,
                        "frame": f"nestedLayer[{layer_id}][{index}]",
                        "changedPixels": stats.changed_pixels,
                        "maxChannelDelta": stats.max_channel_delta,
                        "totalChannelDelta": stats.total_channel_delta,
                        "changedAlphaPixels": stats.changed_alpha_pixels,
                    },
                )

        entry: dict[str, Any] = {
            "frame": index,
            "sourceFrame": index,
            "uri": filename,
        }
        if crop_meta:
            entry.update(crop_meta)
        if frame_ref.duplicate_of_frame is not None:
            entry["duplicateOfFrame"] = frame_ref.duplicate_of_frame
        frame_entries.append(entry)

    return frame_entries, compressed_timeline_entries(frame_entries), dedupe.unique_count


def manifest_entry_files(entry: dict[str, Any]) -> set[str]:
    files: set[str] = set()
    for key in ("f1", "f2"):
        value = entry.get(key)
        if isinstance(value, str) and value:
            files.add(value)
    # webp-animated entries reference the assembled animated WebP via the top-level "uri";
    # the byte budget and purge must account for that single file too.
    if entry.get("format") == "webp-animated":
        uri = entry.get("uri")
        if isinstance(uri, str) and uri:
            files.add(Path(uri).name)
    for key in ("frames", "timelineFrames"):
        values = entry.get(key)
        if isinstance(values, list):
            for item in values:
                if isinstance(item, dict) and isinstance(item.get("uri"), str):
                    files.add(Path(item["uri"]).name)
    nested = entry.get("nestedAnimation")
    if isinstance(nested, dict):
        base = nested.get("base")
        if isinstance(base, dict) and isinstance(base.get("uri"), str):
            files.add(Path(base["uri"]).name)
        for layer in nested.get("layers") or []:
            if not isinstance(layer, dict):
                continue
            for key in ("frames", "timelineFrames"):
                values = layer.get(key)
                if isinstance(values, list):
                    for item in values:
                        if isinstance(item, dict) and isinstance(item.get("uri"), str):
                            files.add(Path(item["uri"]).name)
    return files


def manifest_entry_bytes(output_dir: Path, entry: dict[str, Any]) -> tuple[int, list[str]]:
    total = 0
    missing: list[str] = []
    for filename in sorted(manifest_entry_files(entry)):
        path = output_dir / filename
        if path.exists():
            total += path.stat().st_size
        else:
            missing.append(filename)
    return total, missing


def downgrade_to_static_first_frame(entry: dict[str, Any]) -> dict[str, Any]:
    downgraded = dict(entry)
    for stale_key in (
        "f2",
        "frames",
        "timelineFrames",
        "fps",
        "format",
        "uniqueFrameImages",
        "nestedAnimation",
        # webp-animated entries reference the animated WebP via "uri"; on downgrade the
        # static first-frame "f1" is kept and the animated-webp reference is dropped.
        "uri",
        "_contactSheet",
    ):
        downgraded.pop(stale_key, None)
    downgraded["playback"] = "static-first-frame"
    downgraded["animated"] = False
    downgraded["frameCount"] = 1
    return downgraded


def unlink_unreferenced_entry_files(
    output_dir: Path,
    before: dict[str, Any],
    after: dict[str, Any],
    *,
    dry_run: bool,
    report: dict[str, Any],
    count_key: str = "animated_budget_purged_files",
) -> None:
    before_files = manifest_entry_files(before)
    after_files = manifest_entry_files(after)
    for filename in sorted(before_files - after_files):
        path = output_dir / filename
        if path.exists() and not dry_run:
            path.unlink()
        report["counts"][count_key] += 1


def frame_visual_key(frame: dict[str, Any]) -> tuple[Any, ...]:
    return (
        frame.get("uri"),
        frame.get("cropX"),
        frame.get("cropY"),
        frame.get("cropWidth"),
        frame.get("cropHeight"),
        frame.get("canvasWidth"),
        frame.get("canvasHeight"),
    )


def frame_sequence_has_temporal_motion(frames: list[dict[str, Any]]) -> bool:
    keys = {frame_visual_key(frame) for frame in frames if frame.get("uri")}
    return len(keys) > 1


def manifest_entry_has_temporal_motion(entry: dict[str, Any]) -> bool:
    # webp-animated entries hold their frames inside the single animated WebP (no per-frame
    # list in the manifest); they animate iff there is more than one unique frame image.
    if entry.get("format") == "webp-animated":
        return int(entry.get("uniqueFrameImages") or 0) > 1
    frames = entry.get("timelineFrames") or entry.get("frames") or []
    if frame_sequence_has_temporal_motion(frames):
        return True
    nested = entry.get("nestedAnimation") or {}
    for layer in nested.get("layers") or []:
        layer_frames = layer.get("timelineFrames") or layer.get("frames") or []
        if frame_sequence_has_temporal_motion(layer_frames):
            return True
    return False


def downgrade_visually_static_animation(
    *,
    output_dir: Path,
    entry: dict[str, Any],
    icon_name: str,
    linkage_id: str,
    dry_run: bool,
    report: dict[str, Any],
) -> dict[str, Any]:
    if not entry.get("animated") or manifest_entry_has_temporal_motion(entry):
        return entry
    downgraded = downgrade_to_static_first_frame(entry)
    unlink_unreferenced_entry_files(
        output_dir,
        entry,
        downgraded,
        dry_run=dry_run,
        report=report,
        count_key="animated_visual_static_purged_files",
    )
    report["counts"]["animated_visual_static_downgraded"] += 1
    record_issue(
        report,
        "animatedVisualStaticDowngraded",
        {
            "name": icon_name,
            "linkageId": linkage_id,
            "fileCount": len(manifest_entry_files(entry)),
            "keptFiles": sorted(manifest_entry_files(downgraded)),
        },
    )
    return downgraded


def apply_animated_icon_budget(
    *,
    output_dir: Path,
    entry: dict[str, Any],
    icon_name: str,
    linkage_id: str,
    max_bytes: int,
    dry_run: bool,
    report: dict[str, Any],
) -> dict[str, Any]:
    if max_bytes <= 0 or not entry.get("animated"):
        return entry
    total_bytes, missing = manifest_entry_bytes(output_dir, entry)
    report["counts"]["animated_icon_budget_checked"] += 1
    report["counts"]["animated_icon_bytes"] += total_bytes
    report["counts"]["animated_icon_missing_byte_files"] += len(missing)
    report["counts"]["animated_icon_max_bytes"] = max(
        int(report["counts"].get("animated_icon_max_bytes", 0)),
        total_bytes,
    )
    if len(report.get("animatedIconSizeSamples", [])) < 50:
        record_issue(
            report,
            "animatedIconSizeSamples",
            {
                "name": icon_name,
                "linkageId": linkage_id,
                "bytes": total_bytes,
                "fileCount": len(manifest_entry_files(entry)),
                "missingFiles": missing[:5],
            },
        )
    if missing or total_bytes <= max_bytes:
        return entry

    downgraded = downgrade_to_static_first_frame(entry)
    unlink_unreferenced_entry_files(output_dir, entry, downgraded, dry_run=dry_run, report=report)
    report["counts"]["animated_icon_budget_skipped"] += 1
    record_issue(
        report,
        "animatedIconBudgetSkipped",
        {
            "name": icon_name,
            "linkageId": linkage_id,
            "bytes": total_bytes,
            "maxBytes": max_bytes,
            "fileCount": len(manifest_entry_files(entry)),
            "keptFiles": sorted(manifest_entry_files(downgraded)),
        },
    )
    return downgraded


def record_issue(report: dict[str, Any], category: str, payload: dict[str, Any]) -> None:
    report.setdefault(category, []).append(payload)


def source_to_json(source: AssetSource) -> dict[str, Any]:
    return {
        "swf": source.swf,
        "symbolName": source.symbol_name or "",
    }


def export_nested_icon_canvas_entry(
    *,
    ffdec: Path,
    project_root: Path,
    tmp_dir: Path,
    output_dir: Path,
    swf_rel: str,
    xml_path: Path,
    target: IconTarget,
    character_id: int,
    parent_frame: Path,
    parent_profile_size: tuple[int, int],
    hash_base: str,
    plan: dict[str, Any],
    zoom: int,
    fps: float,
    dry_run: bool,
    protect_existing_layout: bool,
    freeze_parent_frame1: bool,
    report: dict[str, Any],
    timeout_seconds: int | None = None,
    f1_profile_size: tuple[int, int] | None = None,
) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    child_id = int(plan["characterId"])
    source_parent_id = int(plan["sourceParentId"])
    matrix = plan["matrix"]
    if not isinstance(matrix, Matrix):
        return None, {"reason": "missing_matrix", "characterId": child_id}
    filters = list(plan.get("filters") or [])

    work_dir = tmp_dir / "nested-icon-canvas" / safe_key(f"{swf_rel}:{target.name}:{character_id}:{child_id}")
    stripped_xml = work_dir / "stripped.xml"
    removed = remove_direct_layer_children(
        xml_path,
        stripped_xml,
        {tuple(plan["removal"])},
    )
    if removed <= 0:
        return None, {
            "reason": "strip_removed_no_children",
            "characterId": child_id,
            "sourceParentId": source_parent_id,
        }

    stripped_swf = work_dir / "stripped.swf"
    xml_error = xml2swf(
        ffdec,
        project_root,
        stripped_xml,
        stripped_swf,
        f"{swf_rel}#nested-icon-stripped",
        timeout_seconds,
    )
    if xml_error is not None:
        return None, {"reason": "xml2swf_failed", "detail": xml_error}

    stripped_out_dir = work_dir / "stripped-png"
    stripped_error, stripped_fallback = export_sprites_from_swf_path(
        ffdec,
        project_root,
        stripped_swf,
        stripped_out_dir,
        f"{swf_rel}#nested-icon-stripped",
        [character_id],
        zoom,
        timeout_seconds,
    )
    if stripped_fallback is not None:
        record_issue(report, "export_fallbacks", stripped_fallback)
        report["counts"]["export_fallbacks"] += 1
    if stripped_error is not None:
        return None, {"reason": "stripped_parent_export_failed", "detail": stripped_error}

    stripped_parent_dir = find_exported_frame_dir_in_base(stripped_out_dir, character_id)
    stripped_parent_frames = find_exported_frame_paths_in_dir(stripped_parent_dir)
    if not stripped_parent_frames:
        return None, {"reason": "stripped_parent_missing_frames", "characterId": character_id}
    base_frames_to_check = stripped_parent_frames[:1] if freeze_parent_frame1 else stripped_parent_frames
    non_empty_base = [path.name for path in base_frames_to_check if not png_is_fully_transparent(path)]
    if non_empty_base:
        return None, {
            "reason": "stripped_base_not_empty",
            "characterId": character_id,
            "nonEmptyFrameSamples": non_empty_base[:5],
        }

    child_out_dir = work_dir / "child-png"
    child_error, child_fallback = export_sprites_from_swf_path(
        ffdec,
        project_root,
        project_root / swf_rel,
        child_out_dir,
        f"{swf_rel}#nested-icon-child",
        [child_id],
        zoom,
        timeout_seconds,
    )
    if child_fallback is not None:
        record_issue(report, "export_fallbacks", child_fallback)
        report["counts"]["export_fallbacks"] += 1
    if child_error is not None:
        return None, {"reason": "child_export_failed", "detail": child_error}

    child_dir = find_exported_frame_dir_in_base(child_out_dir, child_id)
    child_frames = find_exported_frame_paths_in_dir(child_dir)
    if not child_frames:
        return None, {"reason": "child_missing_frames", "characterId": child_id}

    parent_reference = normalize_icon(parent_frame, parent_profile_size, preserve_canvas=True)
    generated_first = nested_layer_frame_icon(child_frames[0], parent_profile_size, matrix, filters)
    close, stats = full_image_diff_images(parent_reference, generated_first)
    if not icon_canvas_projection_close(stats, close):
        return None, {
            "reason": "generated_frame1_diff_too_large",
            "characterId": child_id,
            "changedPixels": stats.changed_pixels,
            "changedAlphaPixels": stats.changed_alpha_pixels,
            "maxChannelDelta": stats.max_channel_delta,
            "totalChannelDelta": stats.total_channel_delta,
        }

    # The written f1 (frame[0]) must scale against the same per-target content
    # basis as the static sibling; the diff-check above stays on the raw parent
    # canvas because layer offsets are meaningful there.
    f1_override = (
        normalize_icon(parent_frame, f1_profile_size)
        if f1_profile_size is not None
        else parent_reference
    )

    nested_meta: dict[str, Any] = {
        "strategy": "single-child-icon-canvas",
        "base": "empty-stripped-parent",
        "characterId": child_id,
        "sourceParentId": source_parent_id,
        "sourceFrameCount": int(plan.get("sourceFrameCount") or len(child_frames)),
        "matrix": matrix.to_json(),
        "filters": filters,
        "offset": {"x": 0, "y": 0},
        "path": plan.get("path") or [],
        "frame1Diff": {
            "exact": bool(stats.exact),
            "micro": bool(stats.micro),
            "changedPixels": stats.changed_pixels,
            "changedAlphaPixels": stats.changed_alpha_pixels,
            "maxChannelDelta": stats.max_channel_delta,
            "totalChannelDelta": stats.total_channel_delta,
        },
    }

    if IMAGE_FORMAT == "webp":
        # Full-canvas single-stream animated case (e.g. 强化石, 120 child frames): compose
        # every child frame onto the empty-stripped parent canvas and assemble ONE animated
        # WebP. f1 uses the same per-target basis as the png-sequence path. Frame de-dup
        # happens inside the assembler.
        # Every frame (including f1) is composed at ANIMATED_ICON_SIZE so the whole animated
        # stream stays small; the 256-sized f1_override above is reserved for the diff-gate /
        # png-sequence path and is NOT mixed into this smaller webp stream.
        f1_animated = (
            normalize_icon(parent_frame, f1_profile_size, ANIMATED_ICON_SIZE)
            if f1_profile_size is not None
            else normalize_icon(parent_frame, parent_profile_size, ANIMATED_ICON_SIZE)
        )
        raw_canvases = [nested_layer_frame_canvas(frame, parent_profile_size, matrix, filters)
                        for frame in child_frames]
        with Image.open(parent_frame) as raw_parent:
            normalized_frames = normalize_shared_animation_canvas(
                raw_canvases, raw_parent.convert("RGBA"), f1_profile_size, ANIMATED_ICON_SIZE
            )
        webp_entry = assemble_animated_webp_entry(
            project_root=project_root,
            output_dir=output_dir,
            hash_base=hash_base,
            icon_name=target.name,
            normalized_frames=normalized_frames,
            fps=fps,
            durations=None,
            playback="nested-animation",
            dry_run=dry_run,
            report=report,
            extra={"nestedAnimation": nested_meta},
            static_first_override=f1_animated,
        )
        if webp_entry is None:
            return None, {"reason": "no_frame_entries_written", "characterId": child_id}
        return webp_entry, None

    frame_entries, timeline_entries, unique_count = write_nested_icon_canvas_frames(
        child_frames,
        output_dir,
        hash_base,
        target.name,
        child_id,
        parent_profile_size,
        matrix,
        filters,
        (0, 0),
        dry_run,
        protect_existing_layout,
        report,
        first_frame_override=f1_override,
    )
    if not frame_entries:
        return None, {"reason": "no_frame_entries_written", "characterId": child_id}

    entry: dict[str, Any] = {
        "f1": frame_entries[0]["uri"],
        "frames": frame_entries,
        "playback": "nested-animation",
        "animated": True,
        "fps": fps,
        "format": "png-sequence",
        "frameCount": len(frame_entries),
        "uniqueFrameImages": unique_count,
        "nestedAnimation": nested_meta,
    }
    if len(frame_entries) > 1:
        entry["f2"] = frame_entries[1]["uri"]
    if len(timeline_entries) < len(frame_entries):
        entry["timelineFrames"] = timeline_entries

    return entry, None


def diff_payload(stats: DiffStats) -> dict[str, Any]:
    return {
        "exact": bool(stats.exact),
        "micro": bool(stats.micro),
        "changedPixels": stats.changed_pixels,
        "changedAlphaPixels": stats.changed_alpha_pixels,
        "maxChannelDelta": stats.max_channel_delta,
        "totalChannelDelta": stats.total_channel_delta,
    }


def export_layered_icon_canvas_entry(
    *,
    ffdec: Path,
    project_root: Path,
    tmp_dir: Path,
    output_dir: Path,
    swf_rel: str,
    xml_path: Path,
    target: IconTarget,
    character_id: int,
    parent_frame: Path,
    parent_profile_size: tuple[int, int],
    hash_base: str,
    plan: dict[str, Any],
    zoom: int,
    fps: float,
    dry_run: bool,
    protect_existing_layout: bool,
    report: dict[str, Any],
    timeout_seconds: int | None = None,
    f1_profile_size: tuple[int, int] | None = None,
    frame1_viewport: bool = False,
) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    layers = list(plan.get("layers") or [])
    if not layers:
        return None, {"reason": "no_layers"}
    if frame1_viewport and len(layers) != 1:
        return None, {"reason": "frame1_viewport_requires_single_layer"}
    removals = set(plan.get("removals") or [])
    if not removals:
        return None, {"reason": "no_layer_removals"}

    work_dir = tmp_dir / "layered-icon-canvas" / safe_key(f"{swf_rel}:{target.name}:{character_id}")
    stripped_xml = work_dir / "stripped.xml"
    removed = remove_direct_layer_children(xml_path, stripped_xml, removals)
    if removed < len(removals):
        return None, {
            "reason": "strip_removed_too_few_children",
            "removed": removed,
            "expected": len(removals),
        }

    stripped_swf = work_dir / "stripped.swf"
    xml_error = xml2swf(
        ffdec,
        project_root,
        stripped_xml,
        stripped_swf,
        f"{swf_rel}#layered-icon-stripped",
        timeout_seconds,
    )
    if xml_error is not None:
        return None, {"reason": "xml2swf_failed", "detail": xml_error}

    stripped_out_dir = work_dir / "stripped-png"
    stripped_error, stripped_fallback = export_sprites_from_swf_path(
        ffdec,
        project_root,
        stripped_swf,
        stripped_out_dir,
        f"{swf_rel}#layered-icon-stripped",
        [character_id],
        zoom,
        timeout_seconds,
    )
    if stripped_fallback is not None:
        record_issue(report, "export_fallbacks", stripped_fallback)
        report["counts"]["export_fallbacks"] += 1
    if stripped_error is not None:
        return None, {"reason": "stripped_parent_export_failed", "detail": stripped_error}

    stripped_parent_dir = find_exported_frame_dir_in_base(stripped_out_dir, character_id)
    stripped_parent_frames = find_exported_frame_paths_in_dir(stripped_parent_dir)
    if not stripped_parent_frames:
        return None, {"reason": "stripped_parent_missing_frames", "characterId": character_id}

    child_ids = [int(layer["characterId"]) for layer in layers]
    child_out_dir = work_dir / "child-png"
    child_error, child_fallback = export_sprites_from_swf_path(
        ffdec,
        project_root,
        project_root / swf_rel,
        child_out_dir,
        f"{swf_rel}#layered-icon-child",
        child_ids,
        zoom,
        timeout_seconds,
    )
    if child_fallback is not None:
        record_issue(report, "export_fallbacks", child_fallback)
        report["counts"]["export_fallbacks"] += 1
    if child_error is not None:
        return None, {"reason": "child_export_failed", "detail": child_error}

    base_image = normalize_icon(stripped_parent_frames[0], parent_profile_size, preserve_canvas=True)
    parent_reference = normalize_icon(parent_frame, parent_profile_size, preserve_canvas=True)
    first_layer_images: list[Image.Image] = []
    layer_frame_paths: dict[int, list[Path]] = {}
    layer_offsets: dict[int, tuple[int, int]] = {}
    projection_viewport = None
    for layer in layers:
        child_id = int(layer["characterId"])
        child_dir = find_exported_frame_dir_in_base(child_out_dir, child_id)
        child_frames = find_exported_frame_paths_in_dir(child_dir)
        if not child_frames:
            return None, {"reason": "child_missing_frames", "characterId": child_id}
        matrix = layer.get("matrix")
        if not isinstance(matrix, Matrix):
            return None, {"reason": "missing_layer_matrix", "characterId": child_id}
        layer_frame_paths[child_id] = child_frames
        filters = list(layer.get("filters") or [])
        if len(layers) == 1:
            initial_offset = (0, 0)
            if frame1_viewport:
                try:
                    projection_viewport, initial_offset, base_image, parent_reference = stopped_frame1_projection(
                        parent_frame, stripped_parent_frames[0], child_frames[0],
                        parent_profile_size, matrix, filters,
                    )
                except ValueError as exc:
                    return None, {"reason": str(exc)}
            offset, layer_image, _offset_stats, _offset_close = calibrate_layer_projection_offset(
                parent_reference=parent_reference,
                base_image=base_image,
                source_frame=child_frames[0],
                parent_profile_size=parent_profile_size,
                matrix=matrix,
                filters=filters,
                initial_offset=initial_offset,
                projection_viewport=projection_viewport,
            )
            layer_offsets[child_id] = offset
            first_layer_images.append(layer_image)
        else:
            layer_offsets[child_id] = (0, 0)
            first_layer_images.append(
                nested_layer_frame_icon(child_frames[0], parent_profile_size, matrix, filters)
            )

    generated_first = composite_icon_layers(base_image, first_layer_images)
    close, stats = full_image_diff_images(parent_reference, generated_first)
    if not icon_canvas_projection_close(stats, close):
        return None, {
            "reason": "layered_frame1_diff_too_large",
            **diff_payload(stats),
        }

    fallback_filename = f"{hash_base}_1.png"
    base_filename = f"{hash_base}_base.png"
    # The static-fallback f1 must scale against the same per-target content basis
    # as its static sibling. Layered images use the raw parent canvas by default;
    # an explicit stopped-frame viewport crops base and all phases together.
    fallback_image = (
        normalize_icon(parent_frame, f1_profile_size)
        if f1_profile_size is not None
        else parent_reference
    )
    write_static_icon_image(
        output_dir,
        fallback_filename,
        fallback_image,
        target.name,
        "layeredFallback[1]",
        dry_run,
        protect_existing_layout,
        report,
    )
    write_static_icon_image(
        output_dir,
        base_filename,
        base_image,
        target.name,
        "layeredBase",
        dry_run,
        protect_existing_layout,
        report,
    )

    layer_entries: list[dict[str, Any]] = []
    total_frames = 0
    total_timeline = 0
    total_unique = 0
    for layer in layers:
        child_id = int(layer["characterId"])
        matrix = layer["matrix"]
        child_frames = layer_frame_paths[child_id]
        filters = list(layer.get("filters") or [])
        offset = layer_offsets.get(child_id, (0, 0))
        frame_entries, timeline_entries, unique_count = write_nested_icon_canvas_frames(
            child_frames,
            output_dir,
            hash_base,
            target.name,
            child_id,
            parent_profile_size,
            matrix,
            filters,
            offset,
            dry_run,
            protect_existing_layout,
            report,
            crop_frames=True,
            projection_viewport=projection_viewport,
        )
        layer_entry: dict[str, Any] = {
            "characterId": child_id,
            "sourceParentId": int(layer.get("sourceParentId") or character_id),
            "sourceFrameCount": int(layer.get("sourceFrameCount") or len(child_frames)),
            "depth": int(layer.get("depth") or 0),
            "path": layer.get("path") or [character_id, child_id],
            "matrix": matrix.to_json(),
            "filters": filters,
            "offset": {"x": int(offset[0]), "y": int(offset[1])},
            "fps": fps,
            "frameCount": len(frame_entries),
            "uniqueFrameImages": unique_count,
            "frames": frame_entries,
        }
        if len(timeline_entries) < len(frame_entries):
            layer_entry["timelineFrames"] = timeline_entries
        layer_entries.append(layer_entry)
        total_frames += len(frame_entries)
        total_timeline += len(timeline_entries)
        total_unique += unique_count

    entry: dict[str, Any] = {
        "f1": fallback_filename,
        "playback": "nested-animation",
        "animated": True,
        "fps": fps,
        "format": "layered-png-sequence",
        "nestedAnimation": {
            "strategy": "direct-layered-icon-canvas",
            "base": {"uri": base_filename},
            "layers": layer_entries,
            "frame1Diff": diff_payload(stats),
        },
    }
    entry["_layeredStats"] = {
        "frameEntries": total_frames,
        "timelineEntries": total_timeline,
        "uniqueFrameImages": total_unique,
        "layerCount": len(layer_entries),
    }
    if projection_viewport is not None:
        entry["nestedAnimation"]["frame1Viewport"] = list(projection_viewport)
    return entry, None


def summarize_unresolved(entries: list[dict[str, Any]]) -> dict[str, Any]:
    by_reason: Counter[str] = Counter()
    by_scope: Counter[str] = Counter()
    by_source_file: Counter[str] = Counter()
    for entry in entries:
        by_reason[str(entry.get("reason") or "<unknown>")] += 1
        by_scope[str(entry.get("scope") or "<unknown>")] += 1
        source_hint = str(entry.get("sourceHint") or "<unknown>")
        by_source_file[source_hint.split(":", 1)[0]] += 1
    return {
        "byReason": dict(sorted(by_reason.items())),
        "byScope": dict(sorted(by_scope.items())),
        "bySourceFile": dict(sorted(by_source_file.items())),
    }


def resolve_cli_path(path_text: str, project_root: Path) -> Path:
    path = Path(path_text)
    if path.is_absolute():
        return path
    return project_root / path


def is_relative_to(path: Path, parent: Path) -> bool:
    try:
        path.relative_to(parent)
    except ValueError:
        return False
    return True


def validate_tmp_dir(tmp_dir: Path, project_root: Path) -> None:
    resolved_tmp = tmp_dir.resolve()
    resolved_root = project_root.resolve()
    allowed_parent = (project_root / "tmp").resolve()
    if not is_relative_to(resolved_tmp, allowed_parent):
        raise SystemExit(f"--tmp-dir must stay under {allowed_parent}")
    if resolved_tmp == resolved_root or resolved_tmp == allowed_parent:
        raise SystemExit("--tmp-dir must name a dedicated subdirectory under tmp/.")


def main() -> int:
    args = parse_args()
    global IMAGE_FORMAT, ANIMATED_WEBP_QUALITY, ANIMATED_WEBP_METHOD, ANIMATED_ICON_SIZE, ICON_SIZE
    IMAGE_FORMAT = args.image_format
    if not 0 <= args.animated_webp_quality <= 100:
        raise SystemExit("--animated-webp-quality must be between 0 and 100.")
    if not 0 <= args.animated_webp_method <= 6:
        raise SystemExit("--animated-webp-method must be between 0 and 6.")
    if args.animated_icon_size <= 0:
        raise SystemExit("--animated-icon-size must be positive.")
    if args.icon_size <= 0:
        raise SystemExit("--icon-size must be positive.")
    ANIMATED_WEBP_QUALITY = args.animated_webp_quality
    ANIMATED_WEBP_METHOD = args.animated_webp_method
    ANIMATED_ICON_SIZE = args.animated_icon_size
    ICON_SIZE = args.icon_size
    project_root = Path(__file__).resolve().parents[1]
    output_dir = resolve_cli_path(args.output_dir, project_root)
    tmp_dir = resolve_cli_path(args.tmp_dir, project_root)
    report_path = resolve_cli_path(args.report, project_root)
    ffdec = resolve_cli_path(args.ffdec, project_root)
    asset_map = resolve_cli_path(args.asset_map, project_root)

    if args.purge and (args.scope != "all" or args.limit > 0 or args.name):
        raise SystemExit("--purge is only allowed with a full --scope all bake and no --limit/--name filter.")
    if (
        args.force_overwrite_existing
        and args.scope == "all"
        and args.limit <= 0
        and not args.name
        and not args.allow_layout_regression_risk
    ):
        raise SystemExit(
            "--force-overwrite-existing on a full --scope all bake can introduce FFDec layout regressions. "
            "Run without --force-overwrite-existing to fill missing icons safely, or pass "
            "--allow-layout-regression-risk for a deliberately destructive visual refresh after review."
        )
    if args.resolve_only and args.animation_structure_audit_only:
        raise SystemExit("--resolve-only and --animation-structure-audit-only are mutually exclusive.")
    if args.resolve_only and args.animation_candidates_only:
        raise SystemExit("--resolve-only and --animation-candidates-only are mutually exclusive.")
    if args.animation_structure_audit_only and args.animation_candidates_only:
        raise SystemExit("--animation-structure-audit-only and --animation-candidates-only are mutually exclusive.")
    if args.animation_candidates_only and not args.export_animated_frames:
        raise SystemExit("--animation-candidates-only requires --export-animated-frames.")
    if args.animation_candidate_report and not args.animation_candidates_only:
        raise SystemExit("--animation-candidate-report requires --animation-candidates-only.")
    if args.purge and args.animation_structure_audit_only:
        raise SystemExit("--purge cannot be used with --animation-structure-audit-only.")
    if args.purge and args.animation_candidates_only:
        raise SystemExit("--purge cannot be used with --animation-candidates-only.")
    if args.zoom <= 0:
        raise SystemExit("--zoom must be positive.")
    if args.animated_candidate_max_source_frames < 0:
        raise SystemExit("--animated-candidate-max-source-frames must be non-negative.")
    if not ffdec.exists():
        raise SystemExit(f"Missing FFDec CLI: {ffdec}")
    if not asset_map.exists():
        raise SystemExit(f"Missing asset source map: {asset_map}")
    validate_tmp_dir(tmp_dir, project_root)

    start = time.time()
    if tmp_dir.exists() and not args.keep_tmp:
        remove_tree(tmp_dir)
    tmp_dir.mkdir(parents=True, exist_ok=True)

    derived_targets = derive_targets(project_root, args.scope)
    filters = normalized_names(args.name)
    targets = apply_target_filters(derived_targets, filters, args.limit)
    candidate_report_info: dict[str, Any] | None = None
    if args.animation_candidate_report:
        candidate_report_path = resolve_cli_path(args.animation_candidate_report, project_root)
        if not candidate_report_path.exists():
            raise SystemExit(f"Missing animation candidate report: {candidate_report_path}")
        candidate_names, candidate_report_info = load_animation_candidate_report_targets(
            candidate_report_path,
            strategy=args.animation_candidate_strategy,
            max_source_frames=args.animated_candidate_max_source_frames,
        )
        targets = OrderedDict((name, target) for name, target in targets.items() if name in candidate_names)
    assets, conflicts = parse_asset_map(asset_map)
    manifest_path = output_dir / "manifest.json"
    manifest = load_manifest(manifest_path)

    report: dict[str, Any] = {
        "tool": "tools/bake-icons-offline.py",
        "scope": args.scope,
        "dryRun": bool(args.dry_run),
        "zoom": args.zoom,
        "imageFormat": args.image_format,
        "protectExistingLayout": not bool(args.force_overwrite_existing),
        "sourceAwareRefresh": not bool(args.no_source_aware_refresh),
        "targetCount": len(targets),
        "derivedTargetCount": len(derived_targets),
        "outputDir": str(output_dir),
        "tmpDir": str(tmp_dir),
        "counts": defaultdict(int),
    }
    if candidate_report_info is not None:
        report["animationCandidateReport"] = candidate_report_info["path"]
        report["animationCandidateReportSelected"] = candidate_report_info["selected"]
        report["animationCandidateReportSkipped"] = candidate_report_info["skipped"]
        for key, value in candidate_report_info["counts"].items():
            report["counts"]["animation_candidate_report_" + key] = value

    by_swf: dict[str, list[tuple[IconTarget, AssetSource]]] = defaultdict(list)
    target_names = set(targets.keys())

    for target in targets.values():
        source, issue = resolve_target_source(target, assets, conflicts, args.conflict_policy)
        if source is None:
            conflict_sources = conflicts.get(target.linkage_id, [])
            payload = {
                "name": target.name,
                "linkageId": target.linkage_id,
                "scope": target.scope,
                "sourceHint": target.source_hint,
                "reason": issue or "unresolved",
                "conflictCount": len(conflict_sources),
            }
            if conflict_sources:
                payload["conflictSources"] = [source_to_json(item) for item in conflict_sources]
            record_issue(
                report,
                "unresolved",
                payload,
            )
            report["counts"]["unresolved"] += 1
            continue
        if issue:
            record_issue(
                report,
                "resolved_conflicts",
                {
                    "name": target.name,
                    "linkageId": target.linkage_id,
                    "policy": args.conflict_policy,
                    "swf": source.swf,
                },
            )
        by_swf[source.swf].append((target, source))

    if args.resolve_only:
        report["counts"] = dict(report["counts"])
        report["unresolvedSummary"] = summarize_unresolved(report.get("unresolved", []))
        report["resolvedTargetCount"] = sum(len(entries) for entries in by_swf.values())
        report["swfCount"] = len(by_swf)
        report["elapsedSeconds"] = round(time.time() - start, 3)
        report_path.parent.mkdir(parents=True, exist_ok=True)
        report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(
            "[icon-bake-offline] resolve-only targets={targetCount} swfs={swfCount} "
            "resolved={resolved} unresolved={unresolved} report={report}".format(
                targetCount=report["targetCount"],
                swfCount=report["swfCount"],
                resolved=report["resolvedTargetCount"],
                unresolved=report["counts"].get("unresolved", 0),
                report=report_path,
            )
        )
        if args.strict and report["counts"].get("unresolved", 0) > 0:
            return 1
        return 0

    char_ids_by_swf: dict[str, dict[str, int]] = {}
    for swf_rel, entries in by_swf.items():
        symbol_map, error = load_symbol_class(
            ffdec,
            project_root,
            tmp_dir,
            swf_rel,
            args.ffdec_timeout_seconds,
        )
        if error is not None:
            record_issue(report, "symbol_errors", error)
            report["counts"]["symbol_errors"] += 1
            continue
        char_ids: dict[str, int] = {}
        for target, _source in entries:
            char_id = symbol_map.get(target.linkage_id)
            if char_id is None:
                record_issue(
                    report,
                    "missing_symbol",
                    {"name": target.name, "linkageId": target.linkage_id, "swf": swf_rel},
                )
                report["counts"]["missing_symbol"] += 1
                continue
            char_ids[target.name] = char_id
        char_ids_by_swf[swf_rel] = char_ids

    sprite_graphs: dict[str, dict[int, dict[str, Any]]] = {}
    xml_paths_by_swf: dict[str, Path] = {}
    timeline_controls_by_swf: dict[str, dict[int, dict[str, Any]]] = {}
    ffdec_sha256 = sha256_file(ffdec)
    # The Windows launcher delegates rendering to these JARs. Updating the
    # renderer without replacing its launcher must still change the recipe.
    backend_jars = {jar.relative_to(ffdec.parent).as_posix(): sha256_file(jar)
                    for jar in [ffdec.with_name("ffdec.jar"), ffdec.with_name("ffdec-cli.jar"),
                                *sorted((ffdec.parent / "lib").glob("*.jar"))]
                    if jar.is_file() and jar != ffdec}
    static_recipe_sha256 = static_render_recipe_digest(ffdec_sha256, args.zoom, ICON_SIZE, backend_jars)
    source_artifact_states: dict[str, dict[str, Any]] = {}
    for swf_rel in by_swf:
        source_path = project_root / swf_rel
        if source_path.exists():
            source_stat = source_path.stat()
            source_artifact_states[swf_rel] = {
                "sha256": sha256_file(source_path),
                "mtimeNs": int(source_stat.st_mtime_ns),
            }
    report["staticRenderRecipeSha256"] = static_recipe_sha256

    for swf_rel, char_ids in char_ids_by_swf.items():
        if not char_ids:
            continue
        script_error = export_scripts(ffdec, project_root, tmp_dir, swf_rel, args.ffdec_timeout_seconds)
        if script_error is not None:
            record_issue(report, "script_errors", script_error)
            report["counts"]["script_errors"] += 1
            timeline_controls_by_swf[swf_rel] = {}
        else:
            timeline_controls_by_swf[swf_rel] = collect_timeline_scripts(tmp_dir, swf_rel)

        xml_path, graph_error = export_swf_xml(
            ffdec,
            project_root,
            tmp_dir,
            swf_rel,
            args.ffdec_timeout_seconds,
        )
        if graph_error is not None:
            record_issue(report, "sprite_graph_errors", graph_error)
            report["counts"]["sprite_graph_errors"] += 1
            sprite_graphs[swf_rel] = {}
        elif xml_path is not None:
            xml_paths_by_swf[swf_rel] = xml_path
            try:
                sprite_graphs[swf_rel] = parse_sprite_graph(xml_path)
            except Exception as exc:
                record_issue(
                    report,
                    "sprite_graph_errors",
                    {"swf": swf_rel, "error": "swf_xml_parse_failed", "message": str(exc)},
                )
                report["counts"]["sprite_graph_errors"] += 1
                sprite_graphs[swf_rel] = {}

    structure_payloads: dict[tuple[str, str], dict[str, Any]] = {}
    if args.animation_structure_audit_only or args.animation_candidates_only:
        structure_payloads = collect_animation_structure_payloads(
            by_swf,
            char_ids_by_swf,
            sprite_graphs,
            timeline_controls_by_swf,
        )

    if args.animation_candidates_only:
        filtered_by_swf: dict[str, list[tuple[IconTarget, AssetSource]]] = defaultdict(list)
        filtered_char_ids_by_swf: dict[str, dict[str, int]] = {}
        filtered_target_names: set[str] = set()
        for swf_rel, entries in by_swf.items():
            char_ids = char_ids_by_swf.get(swf_rel, {})
            kept_char_ids: dict[str, int] = {}
            for target, source in entries:
                char_id = char_ids.get(target.name)
                payload = structure_payloads.get((swf_rel, target.name))
                if char_id is None or payload is None:
                    report["counts"]["animation_candidate_filter_skipped"] += 1
                    record_issue(
                        report,
                        "animationCandidateFilterSkipped",
                        {
                            "name": target.name,
                            "linkageId": target.linkage_id,
                            "swf": swf_rel,
                            "reason": "missing_symbol_or_structure",
                        },
                    )
                    continue
                keep, reason = animation_candidate_filter_decision(
                    payload,
                    strategy=args.animation_candidate_strategy,
                    max_source_frames=args.animated_candidate_max_source_frames,
                )
                report["counts"]["animation_candidate_filter_checked"] += 1
                if keep:
                    filtered_by_swf[swf_rel].append((target, source))
                    kept_char_ids[target.name] = char_id
                    filtered_target_names.add(target.name)
                    report["counts"]["animation_candidate_filter_selected"] += 1
                    record_issue(
                        report,
                        "animationCandidateFilterSelected",
                        {
                            "name": target.name,
                            "linkageId": target.linkage_id,
                            "swf": swf_rel,
                            "classification": payload.get("classification"),
                            "maxNestedDescendantFrameCount": payload.get("maxNestedDescendantFrameCount"),
                            "parentPlainFrame1Stop": payload.get("parentPlainFrame1Stop"),
                        },
                    )
                else:
                    report["counts"]["animation_candidate_filter_skipped"] += 1
                    report["counts"]["animation_candidate_filter_skipped_" + reason] += 1
                    record_issue(
                        report,
                        "animationCandidateFilterSkipped",
                        {
                            "name": target.name,
                            "linkageId": target.linkage_id,
                            "swf": swf_rel,
                            "classification": payload.get("classification"),
                            "maxNestedDescendantFrameCount": payload.get("maxNestedDescendantFrameCount"),
                            "reason": reason,
                        },
                    )
            if kept_char_ids:
                filtered_char_ids_by_swf[swf_rel] = kept_char_ids
        by_swf = filtered_by_swf
        char_ids_by_swf = filtered_char_ids_by_swf
        target_names = filtered_target_names
        report["animationCandidateStrategy"] = args.animation_candidate_strategy
        report["animatedCandidateMaxSourceFrames"] = args.animated_candidate_max_source_frames
        report["filteredTargetCount"] = len(filtered_target_names)
        report["filteredSwfCount"] = len(by_swf)

    if args.animation_structure_audit_only:
        unsupported_reasons: Counter[str] = Counter()
        for swf_rel, entries in by_swf.items():
            char_ids = char_ids_by_swf.get(swf_rel, {})
            for target, _source in entries:
                char_id = char_ids.get(target.name)
                if char_id is None:
                    continue
                payload = structure_payloads.get((swf_rel, target.name))
                if payload is None:
                    continue
                classification = str(payload.get("classification") or "unknown")
                report["counts"]["structure_audit_processed"] += 1
                report["counts"]["structure_" + classification.replace("-", "_")] += 1
                if int(payload.get("parentFrameCount") or 0) > 1:
                    report["counts"]["structure_parent_multiframe"] += 1
                if payload.get("parentPlainFrame1Stop"):
                    report["counts"]["structure_parent_plain_frame1_stop"] += 1
                nested_count = int(payload.get("nestedAnimatedDescendantCount") or 0)
                if nested_count > 0:
                    report["counts"]["structure_nested_animation_candidates"] += 1
                    report["counts"]["structure_nested_animation_descendants"] += nested_count
                    report["counts"]["structure_nested_stopped_descendants"] += int(
                        payload.get("nestedStoppedDescendantCount") or 0
                    )
                    if payload.get("parentPlainFrame1Stop"):
                        report["counts"]["structure_parent_stop_with_nested_animation"] += 1
                if classification != "static":
                    record_issue(report, "animationStructureAudit", payload)
                if classification in ("direct-layered-candidate", "single-child-canvas-candidate"):
                    record_issue(report, "animationStructureCandidates", payload)
                if payload.get("parentPlainFrame1Stop") and nested_count > 0:
                    record_issue(report, "animationStructureParentStopNested", payload)
                if classification == "plain-stop-static":
                    record_issue(report, "animationStructurePlainStop", payload)
                if classification == "parent-timeline-needs-png-audit":
                    record_issue(report, "animationStructureParentTimeline", payload)
                if classification == "nested-animation-unsupported":
                    reason = str((payload.get("unsupportedReason") or {}).get("reason") or "unknown")
                    unsupported_reasons[reason] += 1
                    record_issue(report, "animationStructureUnsupported", payload)

        for list_key in (
            "animationStructureAudit",
            "animationStructureCandidates",
            "animationStructureParentStopNested",
            "animationStructurePlainStop",
            "animationStructureParentTimeline",
            "animationStructureUnsupported",
        ):
            if list_key in report:
                report[list_key] = report[list_key][:300]
        report["animationStructureUnsupportedSummary"] = dict(unsupported_reasons)
        report["counts"] = dict(report["counts"])
        report["unresolvedSummary"] = summarize_unresolved(report.get("unresolved", []))
        report["resolvedTargetCount"] = sum(len(entries) for entries in by_swf.values())
        report["swfCount"] = len(by_swf)
        report["elapsedSeconds"] = round(time.time() - start, 3)
        report_path.parent.mkdir(parents=True, exist_ok=True)
        report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        if not args.keep_tmp and tmp_dir.exists() and not remove_tree(tmp_dir):
            report["tmpCleanupWarning"] = {"path": str(tmp_dir), "reason": "remove_failed"}
        counts = report["counts"]
        print(
            "[icon-bake-offline] animation-structure-audit targets={targetCount} swfs={swfCount} "
            "processed={processed} parent_stop={parentStop} nested={nested} layered={layered} "
            "single={single} unsupported={unsupported} report={report}".format(
                targetCount=report["targetCount"],
                swfCount=report["swfCount"],
                processed=counts.get("structure_audit_processed", 0),
                parentStop=counts.get("structure_parent_plain_frame1_stop", 0),
                nested=counts.get("structure_nested_animation_candidates", 0),
                layered=counts.get("structure_direct_layered_candidate", 0),
                single=counts.get("structure_single_child_canvas_candidate", 0),
                unsupported=counts.get("structure_nested_animation_unsupported", 0),
                report=report_path,
            )
        )
        if args.strict and (
            counts.get("unresolved", 0) > 0
            or counts.get("symbol_errors", 0) > 0
            or counts.get("missing_symbol", 0) > 0
            or counts.get("sprite_graph_errors", 0) > 0
            or counts.get("script_errors", 0) > 0
        ):
            return 1
        return 0

    for swf_rel, char_ids in char_ids_by_swf.items():
        if not char_ids:
            continue
        error, fallback = export_sprites(
            ffdec,
            project_root,
            tmp_dir,
            swf_rel,
            list(char_ids.values()),
            args.zoom,
            args.ffdec_timeout_seconds,
        )
        if fallback is not None:
            record_issue(report, "export_fallbacks", fallback)
            report["counts"]["export_fallbacks"] += 1
        if error is not None:
            record_issue(report, "export_errors", error)
            report["counts"]["export_errors"] += 1

    # Record the first derived f1 content profile for audit. Actual offline writes
    # use each target's own alpha content profile so full bakes and filtered --name
    # bakes produce the same pixels for a given icon.
    swf_by_target_name: dict[str, str] = {}
    for swf_rel, entries in by_swf.items():
        for target, _source in entries:
            swf_by_target_name.setdefault(target.name, swf_rel)

    reported_f1_profile_size: tuple[int, int] | None = None
    for target in targets.values():
        swf_rel = swf_by_target_name.get(target.name)
        if swf_rel is None:
            continue
        char_id = char_ids_by_swf.get(swf_rel, {}).get(target.name)
        if char_id is None:
            continue
        f1_basis_frame = find_exported_frame(tmp_dir, swf_rel, char_id, 1)
        if f1_basis_frame is None:
            continue
        with Image.open(f1_basis_frame) as profile_image:
            raw_size = profile_image.size
            content_size, content_bbox = image_content_profile(profile_image)
            reported_f1_profile_size = content_size or raw_size
        report["f1Profile"] = {
            "name": target.name,
            "linkageId": target.linkage_id,
            "swf": swf_rel,
            "characterId": char_id,
            "rawSize": list(raw_size),
            "contentBBox": list(content_bbox) if content_bbox is not None else None,
            "contentProfileSize": list(reported_f1_profile_size),
        }
        break

    for swf_rel, entries in by_swf.items():
        char_ids = char_ids_by_swf.get(swf_rel, {})
        sprite_graph = sprite_graphs.get(swf_rel) or {}
        xml_path = xml_paths_by_swf.get(swf_rel)
        timeline_controls = timeline_controls_by_swf.get(swf_rel) or {}
        for target, _source in entries:
            char_id = char_ids.get(target.name)
            if char_id is None:
                continue

            f1 = find_exported_frame(tmp_dir, swf_rel, char_id, 1)
            if f1 is None:
                record_issue(
                    report,
                    "missing_frame",
                    {"name": target.name, "linkageId": target.linkage_id, "swf": swf_rel, "frame": 1},
                )
                report["counts"]["missing_frame"] += 1
                continue

            with Image.open(f1) as profile_image:
                target_profile_size = profile_image.size
                target_content_profile_size, _ = image_content_profile(profile_image)
            if target_content_profile_size is None:
                target_content_profile_size = target_profile_size

            exported_frames = find_exported_frame_paths(tmp_dir, swf_rel, char_id)
            audit = icon_animation_audit(exported_frames, target_content_profile_size)
            nested_audit = (
                nested_animation_audit(sprite_graph, timeline_controls, char_id)
                if sprite_graph
                else {
                    "nestedAnimatedDescendantCount": 0,
                    "nestedStoppedDescendantCount": 0,
                    "maxNestedDescendantFrameCount": 0,
                    "sampleNestedDescendants": [],
                }
            )
            parent_info = sprite_graph.get(char_id) if sprite_graph else None
            parent_frame_count = int((parent_info or {}).get("frameCount") or len(exported_frames) or 0)
            parent_frame1_stop = has_plain_frame1_stop(timeline_controls, char_id)
            exported_f2 = find_exported_frame(tmp_dir, swf_rel, char_id, 2)
            preserve_semantic_frame2 = stopped_item_has_semantic_frame2(
                target,
                parent_frame1_stop=parent_frame1_stop,
                frame1=f1,
                frame2=exported_f2,
                profile_size=target_content_profile_size,
            )
            if len(exported_frames) > 1 or nested_audit["nestedAnimatedDescendantCount"] > 0:
                audit_payload = {
                    "name": target.name,
                    "linkageId": target.linkage_id,
                    "swf": swf_rel,
                    "characterId": char_id,
                    "parentFrameCount": parent_frame_count,
                    "parentPlainFrame1Stop": bool(parent_frame1_stop),
                    **audit,
                    **nested_audit,
                }
                if parent_frame1_stop and len(exported_frames) > 1:
                    audit_payload["staticReason"] = "frame1_plain_stop"
                    audit_payload["collapsedFrameCount"] = len(exported_frames) - 1
                    audit_payload["semanticFrame2Preserved"] = bool(preserve_semantic_frame2)
                record_issue(report, "animationAudit", audit_payload)
                report["counts"]["multi_frame_symbols"] += 1 if len(exported_frames) > 1 else 0
                report["counts"]["animation_candidates"] += (
                    1
                    if (audit["animatedCandidate"] and not parent_frame1_stop)
                    or nested_audit["nestedAnimatedDescendantCount"] > 0
                    else 0
                )
                report["counts"]["static_multi_frame_symbols"] += (
                    1
                    if len(exported_frames) > 1 and (parent_frame1_stop or not audit["animatedCandidate"])
                    else 0
                )
                report["counts"]["frame1_stop_multi_frame_symbols"] += (
                    1 if len(exported_frames) > 1 and parent_frame1_stop else 0
                )
                report["counts"]["nested_animation_candidates"] += (
                    1 if nested_audit["nestedAnimatedDescendantCount"] > 0 else 0
                )
                report["counts"]["nested_animation_descendants"] += int(
                    nested_audit["nestedAnimatedDescendantCount"]
                )
                report["counts"]["nested_stopped_descendants"] += int(
                    nested_audit["nestedStoppedDescendantCount"]
                )
                report["counts"]["animation_duplicate_frame_refs"] += int(audit["duplicateFrameRefs"])
                report["counts"]["animation_timeline_compressed_frame_refs"] += int(
                    audit["timelineCompressedFrameRefs"]
                )
                report["counts"]["animation_max_source_frame_count"] = max(
                    int(report["counts"].get("animation_max_source_frame_count", 0)),
                    int(audit["sourceFrameCount"]),
                )

            hash_base = crc32_hex(target.name)
            entry = dict(manifest.get(target.name, {}))
            export_parent_animation = (
                args.export_animated_frames
                and not parent_frame1_stop
                and len(exported_frames) > 1
                and bool(audit["animatedCandidate"])
            )
            nested_canvas_entry: dict[str, Any] | None = None
            nested_canvas_plan_error: dict[str, Any] | None = None
            layered_canvas_entry: dict[str, Any] | None = None
            layered_canvas_plan_error: dict[str, Any] | None = None
            if (not args.export_animated_frames and (entry.get("animated") or entry.get("frames") or entry.get("nestedAnimation"))
                    and nested_audit["nestedAnimatedDescendantCount"] > 0):
                assessment = icon_animation_structure_payload(target, swf_rel, char_id, sprite_graph, timeline_controls)
                refusal = assessment.get("unsupportedReason") or {}
                if refusal.get("type") == "unsupported":
                    record_issue(report, "nestedIconCanvasUnsupported", {"name": target.name, "swf": swf_rel,
                                 "linkageId": target.linkage_id, "characterId": char_id, **refusal})
                    report["counts"]["nested_icon_effect_refused"] += 1
                    continue
            export_nested_canvas_animation = (
                args.export_animated_frames
                and not export_parent_animation
                and nested_audit["nestedAnimatedDescendantCount"] > 0
                and xml_path is not None
                and (len(exported_frames) == 1 or parent_frame1_stop)
            )
            if export_nested_canvas_animation:
                report["counts"]["nested_icon_canvas_candidates"] += 1
                layered_plan, layered_plan_error = direct_layered_icon_canvas_plan(
                    sprite_graph,
                    timeline_controls,
                    char_id,
                )
                if layered_plan is not None and (
                    len(layered_plan.get("layers") or []) > 1
                    or int(layered_plan.get("baseDepthCount") or 0) > 0
                ):
                    report["counts"]["nested_icon_layered_candidates"] += 1
                    layered_canvas_entry, layered_canvas_plan_error = export_layered_icon_canvas_entry(
                        ffdec=ffdec,
                        project_root=project_root,
                        tmp_dir=tmp_dir,
                        output_dir=output_dir,
                        swf_rel=swf_rel,
                        xml_path=xml_path,
                        target=target,
                        character_id=char_id,
                        parent_frame=f1,
                        parent_profile_size=target_profile_size,
                        hash_base=hash_base,
                        plan=layered_plan,
                        zoom=args.zoom,
                        fps=args.animation_fps,
                        dry_run=args.dry_run,
                        protect_existing_layout=not args.force_overwrite_existing,
                        report=report,
                        timeout_seconds=args.ffdec_timeout_seconds,
                        f1_profile_size=target_content_profile_size,
                        frame1_viewport=bool(
                            args.nested_frame1_viewport and parent_frame1_stop and preserve_semantic_frame2
                        ),
                    )
                    if layered_canvas_entry is None:
                        record_issue(
                            report,
                            "nestedIconLayeredUnsupported",
                            {
                                "name": target.name,
                                "linkageId": target.linkage_id,
                                "swf": swf_rel,
                                "characterId": char_id,
                                **(layered_canvas_plan_error or {"reason": "unknown"}),
                            },
                        )
                        report["counts"]["nested_icon_layered_unsupported"] += 1

                if layered_canvas_entry is None:
                    plan, plan_error = single_nested_icon_canvas_plan(sprite_graph, timeline_controls, char_id)
                    if plan is None:
                        nested_canvas_plan_error = nested_plan_failure(plan_error, layered_plan_error)
                    else:
                        nested_canvas_entry, nested_canvas_plan_error = export_nested_icon_canvas_entry(
                            ffdec=ffdec,
                            project_root=project_root,
                            tmp_dir=tmp_dir,
                            output_dir=output_dir,
                            swf_rel=swf_rel,
                            xml_path=xml_path,
                            target=target,
                            character_id=char_id,
                            parent_frame=f1,
                            parent_profile_size=target_profile_size,
                            hash_base=hash_base,
                            plan=plan,
                            zoom=args.zoom,
                            fps=args.animation_fps,
                            dry_run=args.dry_run,
                            protect_existing_layout=not args.force_overwrite_existing,
                            freeze_parent_frame1=parent_frame1_stop,
                            report=report,
                            timeout_seconds=args.ffdec_timeout_seconds,
                            f1_profile_size=target_content_profile_size,
                        )
                if layered_canvas_entry is None and nested_canvas_entry is None:
                    payload = {
                        "name": target.name,
                        "linkageId": target.linkage_id,
                        "swf": swf_rel,
                        "characterId": char_id,
                        **(nested_canvas_plan_error or {"reason": "unknown"}),
                    }
                    record_issue(report, "nestedIconCanvasUnsupported", payload)
                    report["counts"]["nested_icon_canvas_unsupported"] += 1
                    if payload.get("type") == "unsupported":
                        # Keep the previous images and entry together. Quietly
                        # writing static f1 here would discard the requested animation.
                        report["counts"]["nested_icon_effect_refused"] += 1
                        continue

            if export_parent_animation or layered_canvas_entry is not None or nested_canvas_entry is not None:
                # Static-f1 provenance must never authorize replacing an animated or layered entry.
                entry.pop("bakeProvenance", None)

            if export_parent_animation and IMAGE_FORMAT == "webp":
                normalized_parent_frames = normalize_parent_animation_frames(
                    exported_frames,
                    target_content_profile_size,
                    f1_profile_size=target_content_profile_size,
                )
                webp_entry = assemble_animated_webp_entry(
                    project_root=project_root,
                    output_dir=output_dir,
                    hash_base=hash_base,
                    icon_name=target.name,
                    normalized_frames=normalized_parent_frames,
                    fps=args.animation_fps,
                    durations=None,
                    playback="loop",
                    dry_run=args.dry_run,
                    report=report,
                )
                if webp_entry is not None:
                    merge_webp_animation_entry(entry, webp_entry)
                    report["counts"]["animated_manifest_entries"] += 1
                    report["counts"]["animated_webp_entries"] += 1
                    report["counts"]["animated_unique_frame_images"] += int(
                        webp_entry.get("uniqueFrameImages") or 0
                    )
            elif export_parent_animation:
                frame_entries, timeline_entries = write_animated_icon_frames(
                    exported_frames,
                    output_dir,
                    hash_base,
                    target.name,
                    target_content_profile_size,
                    args.dry_run,
                    protect_existing_layout=not args.force_overwrite_existing,
                    report=report,
                    f1_profile_size=target_content_profile_size,
                )
                if frame_entries:
                    entry["f1"] = frame_entries[0]["uri"]
                    if len(frame_entries) > 1:
                        entry["f2"] = frame_entries[1]["uri"]
                    else:
                        entry.pop("f2", None)
                    entry["frames"] = frame_entries
                    if len(timeline_entries) < len(frame_entries):
                        entry["timelineFrames"] = timeline_entries
                    else:
                        entry.pop("timelineFrames", None)
                    entry["playback"] = "loop"
                    entry["animated"] = True
                    entry["fps"] = args.animation_fps
                    entry["format"] = "png-sequence"
                    entry["frameCount"] = len(frame_entries)
                    entry["uniqueFrameImages"] = int(audit["uniqueFrameImages"])
                    entry.pop("nestedAnimation", None)
                    report["counts"]["animated_manifest_entries"] += 1
                    report["counts"]["animated_frame_entries"] += len(frame_entries)
                    report["counts"]["animated_timeline_entries"] += len(timeline_entries)
                    report["counts"]["animated_unique_frame_images"] += int(audit["uniqueFrameImages"])
            elif layered_canvas_entry is not None:
                layered_stats = layered_canvas_entry.pop("_layeredStats", {})
                entry.update(layered_canvas_entry)
                report["counts"]["nested_icon_layered_manifest_entries"] += 1
                report["counts"]["nested_icon_layered_layers"] += int(layered_stats.get("layerCount") or 0)
                report["counts"]["nested_icon_layered_frame_entries"] += int(layered_stats.get("frameEntries") or 0)
                report["counts"]["nested_icon_layered_timeline_entries"] += int(
                    layered_stats.get("timelineEntries") or 0
                )
                report["counts"]["nested_icon_layered_unique_frame_images"] += int(
                    layered_stats.get("uniqueFrameImages") or 0
                )
                record_issue(
                    report,
                    "nestedIconLayered",
                    {
                        "name": target.name,
                        "linkageId": target.linkage_id,
                        "swf": swf_rel,
                        "characterId": char_id,
                        "layerCount": layered_stats.get("layerCount"),
                        "frameEntries": layered_stats.get("frameEntries"),
                        "uniqueFrameImages": layered_stats.get("uniqueFrameImages"),
                        "frame1Diff": layered_canvas_entry.get("nestedAnimation", {}).get("frame1Diff"),
                    },
                )
            elif nested_canvas_entry is not None:
                if nested_canvas_entry.get("format") == "webp-animated":
                    merge_webp_animation_entry(entry, nested_canvas_entry)
                else:
                    entry.update(nested_canvas_entry)
                report["counts"]["nested_icon_canvas_manifest_entries"] += 1
                report["counts"]["nested_icon_canvas_frame_entries"] += len(nested_canvas_entry.get("frames") or [])
                report["counts"]["nested_icon_canvas_timeline_entries"] += len(
                    nested_canvas_entry.get("timelineFrames") or nested_canvas_entry.get("frames") or []
                )
                report["counts"]["nested_icon_canvas_unique_frame_images"] += int(
                    nested_canvas_entry.get("uniqueFrameImages") or 0
                )
                record_issue(
                    report,
                    "nestedIconCanvas",
                    {
                        "name": target.name,
                        "linkageId": target.linkage_id,
                        "swf": swf_rel,
                        "characterId": char_id,
                        "childCharacterId": nested_canvas_entry.get("nestedAnimation", {}).get("characterId"),
                        "frameCount": nested_canvas_entry.get("frameCount"),
                        "uniqueFrameImages": nested_canvas_entry.get("uniqueFrameImages"),
                        "frame1Diff": nested_canvas_entry.get("nestedAnimation", {}).get("frame1Diff"),
                    },
                )
            else:
                for stale_key in (
                    "frames",
                    "timelineFrames",
                    "playback",
                    "animated",
                    "fps",
                    "format",
                    "frameCount",
                    "uniqueFrameImages",
                    "nestedAnimation",
                ):
                    entry.pop(stale_key, None)
                if parent_frame1_stop:
                    stale_f2 = None if preserve_semantic_frame2 else entry.pop("f2", None)
                    entry["playback"] = "static-first-frame"
                    entry["animated"] = False
                    entry["frameCount"] = 1
                    report["counts"]["frame1_stop_static_entries"] += 1
                    if preserve_semantic_frame2:
                        record_issue(
                            report,
                            "frame1StopSemanticF2",
                            {
                                "name": target.name,
                                "linkageId": target.linkage_id,
                                "scope": target.scope,
                                "swf": swf_rel,
                                "characterId": char_id,
                                "preservedFrame": "f2",
                            },
                        )
                        report["counts"]["frame1_stop_semantic_f2_preserved"] += 1
                    elif stale_f2:
                        record_issue(
                            report,
                            "frame1StopStatic",
                            {
                                "name": target.name,
                                "linkageId": target.linkage_id,
                                "swf": swf_rel,
                                "characterId": char_id,
                                "removedFrame": "f2",
                                "removedFilename": stale_f2,
                            },
                        )
                        report["counts"]["frame1_stop_removed_f2_manifest"] += 1
                frame_pairs = static_frame_pairs(parent_frame1_stop, preserve_semantic_frame2)
                for frame_number, frame_key in frame_pairs:
                    source_frame = find_exported_frame(tmp_dir, swf_rel, char_id, frame_number)
                    if source_frame is None:
                        if frame_number == 2 and frame_key in entry:
                            if not args.force_overwrite_existing:
                                record_issue(
                                    report,
                                    "layoutProtected",
                                    {
                                        "name": target.name,
                                        "frame": frame_key,
                                        "filename": entry[frame_key],
                                        "reason": "stale_frame_kept",
                                    },
                                )
                                report["counts"]["layout_protected"] += 1
                                continue
                            stale_name = entry.pop(frame_key)
                            stale_path = output_dir / stale_name
                            if stale_path.exists() and not args.dry_run:
                                stale_path.unlink()
                            report["counts"]["purged_frames"] += 1
                        continue

                    filename = f"{hash_base}_{frame_number}.{image_extension()}"
                    normalized = normalize_icon(
                        source_frame,
                        target_content_profile_size if frame_number == 1 else None,
                    )
                    current_provenance: dict[str, Any] | None = None
                    smart_refresh = False
                    protection_reason = "layout_guard_default"
                    previous_provenance = entry.get("bakeProvenance")
                    existing_render_digest = decoded_icon_digest(output_dir / filename)
                    previous_output_trusted = (
                        isinstance(previous_provenance, dict)
                        and bool(previous_provenance.get("renderRgbaSha256"))
                        and previous_provenance.get("renderRgbaSha256") == existing_render_digest
                    )
                    if frame_number == 1:
                        source_state = source_artifact_states.get(swf_rel)
                        if source_state is not None:
                            current_provenance = static_bake_provenance(
                                swf_rel=swf_rel,
                                linkage_id=target.linkage_id,
                                character_id=char_id,
                                source_sha256=str(source_state["sha256"]),
                                source_mtime_ns=int(source_state["mtimeNs"]),
                                recipe_sha256=static_recipe_sha256,
                                rendered_image=normalized,
                            )
                            if args.no_source_aware_refresh:
                                protection_reason = "source_aware_refresh_disabled"
                            elif entry.get(frame_key) != filename:
                                protection_reason = "output_filename_changed"
                            else:
                                smart_refresh, protection_reason = source_aware_layout_refresh_decision(
                                    previous_provenance,
                                    current_provenance,
                                    existing_render_digest,
                                )
                    action, stats = write_icon_if_needed(
                        output_dir,
                        filename,
                        normalized,
                        args.dry_run,
                        protect_existing_layout=not args.force_overwrite_existing and not smart_refresh,
                    )
                    entry[frame_key] = filename
                    report["counts"][action] += 1
                    if smart_refresh:
                        report["counts"]["source_aware_refreshed"] += 1
                        record_issue(
                            report,
                            "sourceAwareRefreshed",
                            {
                                "name": target.name,
                                "frame": frame_key,
                                "filename": filename,
                                "reason": protection_reason,
                                "previousSourceArtifactSha256": (previous_provenance or {}).get(
                                    "sourceArtifactSha256"
                                ),
                                "sourceArtifactSha256": current_provenance.get("sourceArtifactSha256")
                                if current_provenance else None,
                                "previousSourceArtifactMtimeNs": (previous_provenance or {}).get(
                                    "sourceArtifactMtimeNs"
                                ),
                                "sourceArtifactMtimeNs": current_provenance.get("sourceArtifactMtimeNs")
                                if current_provenance else None,
                            },
                        )
                    if action == "layout_protected":
                        record_issue(
                            report,
                            "layoutProtected",
                            {
                                "name": target.name,
                                "frame": frame_key,
                                "filename": filename,
                                "changedPixels": stats.changed_pixels,
                                "maxChannelDelta": stats.max_channel_delta,
                                "totalChannelDelta": stats.total_channel_delta,
                                "changedAlphaPixels": stats.changed_alpha_pixels,
                                "protectionReason": protection_reason,
                            },
                        )
                    if current_provenance is not None and action != "layout_protected":
                        if action in ("created", "updated") or stats.exact:
                            entry["bakeProvenance"] = current_provenance
                            if not isinstance(previous_provenance, dict):
                                report["counts"]["static_provenance_seeded"] += 1
                            elif previous_provenance != current_provenance:
                                report["counts"]["static_provenance_updated"] += 1
                        elif stats.micro and not previous_output_trusted:
                            # Never bless a near-match as an exact provenance root.
                            # A valid earlier root remains valid; a missing or stale
                            # root must be bootstrapped by an explicit forced bake.
                            if entry.pop("bakeProvenance", None) is not None:
                                report["counts"]["static_provenance_untrusted_removed"] += 1
                    if stats.micro:
                        record_issue(
                            report,
                            "microdiff",
                            {
                                "name": target.name,
                                "frame": frame_key,
                                "changedPixels": stats.changed_pixels,
                                "maxChannelDelta": stats.max_channel_delta,
                                "totalChannelDelta": stats.total_channel_delta,
                                "changedAlphaPixels": stats.changed_alpha_pixels,
                            },
                        )
                if parent_frame1_stop:
                    order_static_first_frame_entry(entry)

            entry = downgrade_visually_static_animation(
                output_dir=output_dir,
                entry=entry,
                icon_name=target.name,
                linkage_id=target.linkage_id,
                dry_run=args.dry_run,
                report=report,
            )
            entry = apply_animated_icon_budget(
                output_dir=output_dir,
                entry=entry,
                icon_name=target.name,
                linkage_id=target.linkage_id,
                max_bytes=args.max_animated_icon_bytes,
                dry_run=args.dry_run,
                report=report,
            )

            # _contactSheet is QA-only (tmp/) bookkeeping; surface it in the report but never
            # leak the internal key into the committed manifest.
            contact_sheet = entry.pop("_contactSheet", None)
            if contact_sheet and len(report.get("animatedContactSheets", [])) < 200:
                record_issue(
                    report,
                    "animatedContactSheets",
                    {
                        "name": target.name,
                        "linkageId": target.linkage_id,
                        "contactSheet": contact_sheet,
                        "format": entry.get("format"),
                        "frameCount": entry.get("frameCount"),
                        "uniqueFrameImages": entry.get("uniqueFrameImages"),
                    },
                )

            if not args.dry_run:
                manifest[target.name] = entry
            report["counts"]["processed"] += 1

    refused_effect = report["counts"].get("nested_icon_effect_refused", 0) > 0
    if args.purge and not refused_effect:
        all_files = {"manifest.json"}
        for name in list(manifest.keys()):
            if name not in target_names:
                entry = manifest.pop(name)
                for filename in manifest_entry_files(entry):
                    path = output_dir / filename
                    if path.exists() and not args.dry_run:
                        path.unlink()
                    report["counts"]["purged_files"] += 1
                report["counts"]["purged_manifest"] += 1
            else:
                all_files.update(manifest_entry_files(manifest[name]))

        if output_dir.exists():
            for path in output_dir.iterdir():
                if path.is_file() and path.name not in all_files:
                    if not args.dry_run:
                        path.unlink()
                    report["counts"]["purged_files"] += 1

    if not args.dry_run and (not refused_effect or report["counts"].get("processed", 0)):
        save_manifest(manifest_path, manifest)

    for list_key in (
        "animationAudit",
        "nestedIconCanvas",
        "nestedIconLayered",
        "nestedIconCanvasUnsupported",
        "nestedIconLayeredUnsupported",
        "frame1StopStatic",
        "frame1StopSemanticF2",
        "animatedIconSizeSamples",
        "animatedIconBudgetSkipped",
        "animatedVisualStaticDowngraded",
        "animatedContactSheets",
        "animationCandidateFilterSelected",
        "animationCandidateFilterSkipped",
        "nestedIconLayerCropSamples",
        "sourceAwareRefreshed",
        "layoutProtected",
        "microdiff",
    ):
        if list_key in report:
            report[list_key] = report[list_key][:200]

    report["counts"] = dict(report["counts"])
    report["unresolvedSummary"] = summarize_unresolved(report.get("unresolved", []))
    report["swfCount"] = len(by_swf)
    report["elapsedSeconds"] = round(time.time() - start, 3)
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    if not args.keep_tmp and tmp_dir.exists() and not remove_tree(tmp_dir):
        report["tmpCleanupWarning"] = {"path": str(tmp_dir), "reason": "remove_failed"}

    counts = report["counts"]
    print(
        "[icon-bake-offline] targets={targetCount} swfs={swfCount} "
        "processed={processed} created={created} updated={updated} source_refreshed={sourceRefreshed} "
        "unchanged={unchanged} protected={protected} "
        "unresolved={unresolved} missing_symbol={missing_symbol} missing_frame={missing_frame} "
        "report={report}".format(
            targetCount=report["targetCount"],
            swfCount=report["swfCount"],
            processed=counts.get("processed", 0),
            created=counts.get("created", 0),
            updated=counts.get("updated", 0),
            sourceRefreshed=counts.get("source_aware_refreshed", 0),
            unchanged=counts.get("unchanged", 0),
            protected=counts.get("layout_protected", 0),
            unresolved=counts.get("unresolved", 0),
            missing_symbol=counts.get("missing_symbol", 0),
            missing_frame=counts.get("missing_frame", 0),
            report=report_path,
        )
    )

    if counts.get("nested_icon_effect_refused", 0):
        return 1
    if args.strict:
        strict_keys = ["unresolved", "symbol_errors", "missing_symbol", "export_errors", "missing_frame"]
        if any(counts.get(key, 0) > 0 for key in strict_keys):
            return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
