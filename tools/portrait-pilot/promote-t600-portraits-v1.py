#!/usr/bin/env python3
"""Publish the six approved T600 portraits over the frozen CF6 portrait pack."""

from __future__ import annotations

import argparse
import copy
import importlib.util
import io
import json
from pathlib import Path, PurePosixPath
import shutil
import tempfile
import xml.etree.ElementTree as ET
from zipfile import ZipFile

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / "launcher/web/assets/enemy-portraits"
EVIDENCE = Path(__file__).with_name("evidence") / "t600-portraits-20261210"
KEY = "t600SupplementalPromotion"
URL_PREFIX = "assets/enemy-portraits/subjects/"
COUNT_FIELDS = ("identityCount", "variantCount", "humanAcceptedIdentityCount", "humanAcceptedVariantCount")
UNIT_IDS = {
    "敌人-终结者T600纯钢骨": ("steel", 486, None),
    "敌人-终结者T600纯钢骨半截": ("steel-broken", 487, 516),
    "敌人-终结者T600橡胶头": ("rubber", 488, None),
    "敌人-终结者T600橡胶头半截": ("rubber-broken", 489, 352),
    "敌人-终结者T600织物伪装": ("disguise", 490, None),
    "敌人-终结者T600织物伪装半截": ("disguise-broken", 491, 13),
}
SVG = "http://www.w3.org/2000/svg"
XLINK = "http://www.w3.org/1999/xlink"
FFDEC = "https://www.free-decompiler.com/flash"
ET.register_namespace("", SVG)
ET.register_namespace("xlink", XLINK)
ET.register_namespace("ffdec", FFDEC)

spec = importlib.util.spec_from_file_location("cf7_t600_shared_publisher", Path(__file__).with_name("promote-enemy-portraits-v1.py"))
publisher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(publisher)
T = publisher.T


def read(path: Path) -> dict:
    return json.loads(path.read_bytes())


def write(path: Path, value: dict) -> None:
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")


def digest(value, key=None) -> str:
    data = {name: field for name, field in value.items() if name != key} if key else value
    return T.sha256_bytes(T.stable_bytes(data))


def content_record(blob: bytes) -> dict:
    return {"bytes": len(blob), "sha256": T.sha256_bytes(blob)}


def path_record(path: Path) -> dict:
    return {"path": T.repo_rel(path), "bytes": path.stat().st_size, "sha256": T.sha256_file(path)}


def replay_frame_crop(blob: bytes, view_box: list) -> bytes:
    frame = ET.fromstring(blob)
    scene = frame.find(f"{{{SVG}}}g")
    shadow = [node for node in scene
              if node.get(f"{{{FFDEC}}}characterId") == "2"
              and node.get(f"{{{XLINK}}}href") == "#sprite0"]
    if len(shadow) != 1:
        raise ValueError("半截原帧缺少预期地面阴影实例")
    scene.remove(shadow[0])
    for parent in list(frame.iter()):
        for node in list(parent):
            if node.get("id") in {"sprite0", "shape0", "gradient0", "filter0"}:
                parent.remove(node)
    frame.set("viewBox", " ".join(map(str, view_box)))
    frame.set("width", "512")
    frame.set("height", "512")
    frame.set("overflow", "hidden")
    return ET.tostring(frame, encoding="utf-8") + b"\n"


def replay_composition(parts: list, vectors: ZipFile) -> bytes:
    source_root = PurePosixPath("flashswf/arts/new/Codex素材源稿/T600-R02")
    placements = []
    for part in parts:
        source = PurePosixPath(part["part"])
        if not source.is_relative_to(source_root) or ".." in source.parts:
            raise ValueError(f"T600 矢量分件来源无效：{source}")
        raw = vectors.read(source.as_posix())
        if T.sha256_bytes(raw) != part["sourceSha256"].upper():
            raise ValueError(f"T600 矢量分件哈希漂移：{source}")
        paths = "".join(ET.tostring(node, encoding="unicode") for node in ET.fromstring(raw))
        placements.append(f'<g transform="{part["placement"]}">{paths}</g>')
    drawing = "".join(placements)
    return f'<svg xmlns="{SVG}" width="512" height="512" viewBox="0 0 512 512">\n{drawing}\n</svg>\n'.encode("utf-8")


def verify_svg(blob: bytes, view_box: list) -> None:
    svg = ET.fromstring(blob)
    if [float(value) for value in svg.get("viewBox", "").split()] != view_box:
        raise ValueError("正式 SVG 视区与已验收裁切不一致")
    nodes = list(svg.iter())
    ids = {node.get("id") for node in nodes if node.get("id")}
    for node in nodes:
        if node.tag not in {f"{{{SVG}}}{name}" for name in ("svg", "defs", "g", "path", "use")}:
            raise ValueError(f"不支持的 T600 SVG 元素：{node.tag}")
        for name, value in node.attrib.items():
            if name.lower().startswith("on") or (name.endswith("href") and (not value.startswith("#") or value[1:] not in ids)):
                raise ValueError(f"不支持的 T600 SVG 引用：{name}")


def inspect_approved_assets(asset_root: Path, *, candidate: bool) -> tuple[dict, dict]:
    review_path, approval_path = EVIDENCE / "review.json", EVIDENCE / "approval.json"
    review, approval = read(review_path), read(approval_path)
    refs = [row["portraitRef"] for row in review["subjects"]]
    if (
        review["reviewDigest"] != digest(review, "reviewDigest")
        or len(refs) != len(UNIT_IDS) or set(refs) != set(UNIT_IDS)
        or approval["reviewDigest"] != review["reviewDigest"]
        or approval["decision"] != "accepted"
        or approval["reviewSheetSha256"] != review["sheetSha256"]
        or set(approval["portraitRefs"]) != set(UNIT_IDS)
        or not approval["userReply"].strip()
    ):
        raise ValueError("T600 人审回执与六个头像的证据不匹配")

    units = {unit["id"]: unit["spritename"] for unit in json.loads((ROOT / "data/units/units.json").read_bytes())}
    entries, paths = {}, {}
    with ZipFile(EVIDENCE / "source-vectors.zip") as frames:
        for row in review["subjects"]:
            ref, key = row["portraitRef"], row["id"]
            expected_key, unit_id, sprite_id = UNIT_IDS[ref]
            if key != expected_key or units.get(unit_id) != ref:
                raise ValueError(f"T600 单位身份漂移：{ref}")

            box = row["viewBox"]
            if sprite_id is None:
                expected = replay_composition(row["parts"], frames)
            else:
                native = row["nativeFrame"]
                raw = frames.read("frames/" + key + ".svg")
                if (
                    native["spriteId"] != sprite_id or native["frame"] != 1 or native["exportZoom"] != 16
                    or native["transform"] != "crop_only" or native["floorShadowRemoved"] is not True
                    or content_record(raw) != {"bytes": native["frameSvgBytes"], "sha256": native["frameSvgSha256"]}
                ):
                    raise ValueError(f"T600 半截原帧证据漂移：{ref}")
                expected = replay_frame_crop(raw, box)

            subject = {"preferredFormat": "svg"}
            for ext, field in (("svg", "svg"), ("png", "pngFallback")):
                approved = row[ext]
                filename = approved["sha256"][:24].lower() + "." + ext
                asset = asset_root / "subjects" / (key + "." + ext if candidate else filename)
                blob = asset.read_bytes()
                record = content_record(blob)
                if record != {name: approved[name] for name in ("bytes", "sha256")}:
                    raise ValueError(f"T600 验收资源字节漂移：{ref} {ext}")
                paths[filename] = asset
                record["url"] = URL_PREFIX + filename
                if ext == "svg":
                    if blob != expected:
                        raise ValueError(f"T600 矢量生成结果漂移：{ref}")
                    verify_svg(blob, box)
                    record.update(viewBox=box, flipX=False, embeddedRasterCount=0,
                                  isRasterHeavy=False, runtimeAllowed=True, convolutionFilterCount=0)
                else:
                    with Image.open(io.BytesIO(blob)) as image:
                        if image.format != "PNG" or image.mode != "RGBA" or image.size != (512, 512):
                            raise ValueError(f"T600 PNG 尺寸或通道漂移：{ref}")
                        alpha = image.getchannel("A")
                        if alpha.getextrema() != (0, 255) or list(alpha.getbbox()) != approved["visibleBounds"]:
                            raise ValueError(f"T600 PNG 透明边界漂移：{ref}")
                    record.update(size=[512, 512], alphaExtrema=[0, 255], visibleBounds=approved["visibleBounds"])
                subject[field] = record

            entries[ref] = {
                "portraitRef": ref, "petIds": [], "enemyIds": [ref], "status": "ready", "defaultVariant": "default",
                "variants": {"default": {"status": "human_accepted", "subject": subject, "provenance": {
                    "reviewKey": ref + "::default", "resolution": row["method"],
                    "decisionStatus": "explicitly_accepted_in_portrait_review",
                    "orientationAction": "keep", "orientationSource": "approved_portrait",
                    "rasterOrientationTransform": "none", "reviewDigest": review["reviewDigest"],
                    "humanReceipt": path_record(approval_path), "sourceEvidence": path_record(review_path),
                }}},
            }
    if len(paths) != 2 * len(UNIT_IDS):
        raise ValueError("T600 头像文件共享或内容寻址碰撞")
    return entries, paths


def subject_closure(directory: Path, appended: dict) -> dict:
    retained = {}
    for path in directory.iterdir():
        if path.name in appended:
            if T.sha256_file(path) != T.sha256_file(appended[path.name]):
                raise ValueError(f"内容寻址 subject 碰撞：{path.name}")
        else:
            retained[path.name] = {"bytes": path.stat().st_size, "sha256": T.sha256_file(path)}
    return {"count": len(retained), "digest": digest(retained)}


def contract() -> tuple[dict, dict, str]:
    base = read(EVIDENCE / "base.json")
    review = read(EVIDENCE / "review.json")
    approval = read(EVIDENCE / "approval.json")
    closure = {
        "schema": "cf7.t600-portrait-supplement.v1",
        "baseManifestDigest": base["manifestDigest"],
        "preservedSubjectClosure": base["subjects"],
        "portraitRefs": sorted(UNIT_IDS),
        "reviewDigest": review["reviewDigest"],
        "inputs": {name: path_record(EVIDENCE / name)
                   for name in ("base.json", "review.json", "approval.json", "source-vectors.zip")},
    }
    closure["closureDigest"] = digest(closure)
    return base, closure, approval["observedAt"]


def validate_base(manifest: dict, receipt: dict, base: dict) -> None:
    if (
        manifest["manifestDigest"] != base["manifestDigest"] or T.manifest_digest(manifest) != base["manifestDigest"]
        or receipt["receiptDigest"] != base["receiptDigest"] or digest(receipt, "receiptDigest") != base["receiptDigest"]
    ):
        raise ValueError("既有头像 manifest 或发布回执保持集漂移")


def baseline_receipt(receipt: dict, old_manifest: dict, base: dict, new_closure: str) -> dict:
    result = copy.deepcopy(receipt)
    if "t600SupplementalClosureDigest" in result:
        if result.pop("t600SupplementalClosureDigest") != new_closure:
            raise ValueError("T600 发布回执闭包漂移")
        result.update(counts=old_manifest["counts"], manifest=base["manifest"],
                      manifestDigest=base["manifestDigest"], generatedAt=base["generatedAt"])
        result["receiptDigest"] = digest(result, "receiptDigest")
    return result


def new_receipt(previous: dict, manifest: dict, manifest_path: Path) -> dict:
    result = copy.deepcopy(previous)
    result.update(counts=manifest["counts"], generatedAt=manifest["generatedAt"],
                  manifestDigest=manifest["manifestDigest"],
                  t600SupplementalClosureDigest=manifest[KEY]["closureDigest"],
                  manifest={"path": T.repo_rel(OUTPUT / "manifest.json"), **content_record(manifest_path.read_bytes())})
    result["receiptDigest"] = digest(result, "receiptDigest")
    return result


def check_manifest(path: Path, *, logical_output: Path | None = None) -> dict:
    if logical_output is not None and logical_output.resolve() != OUTPUT.resolve():
        raise ValueError("T600 补充批次的发布目标无效")
    value, receipt = read(path), read(path.with_name("promotion-receipt.json"))
    base, closure, approved_at = contract()
    entries, paths = inspect_approved_assets(path.parent, candidate=False)
    if (value[KEY] != closure or value["generatedAt"] != approved_at
            or value["manifestDigest"] != T.manifest_digest(value)
            or value["counts"]["t600SupplementalIdentityCount"] != len(entries)):
        raise ValueError("T600 增补 manifest 元数据漂移")
    previous = copy.deepcopy(value)
    del previous[KEY]
    for ref, entry in entries.items():
        if previous["entries"].pop(ref, None) != entry:
            raise ValueError(f"T600 正式头像绑定漂移：{ref}")
    del previous["counts"]["t600SupplementalIdentityCount"]
    for name in COUNT_FIELDS:
        previous["counts"][name] -= len(entries)
    previous.update(generatedAt=base["generatedAt"], manifestDigest=base["manifestDigest"])
    prior_receipt = baseline_receipt(receipt, previous, base, closure["closureDigest"])
    validate_base(previous, prior_receipt, base)
    if receipt != new_receipt(prior_receipt, value, path):
        raise ValueError("T600 manifest-last 发布回执漂移")
    if subject_closure(path.parent / "subjects", paths) != base["subjects"]:
        raise ValueError("既有头像资源文件集合或哈希漂移")
    return value


def promote(candidate: Path) -> dict:
    manifest_path = OUTPUT / "manifest.json"
    value = read(manifest_path)
    if KEY in value:
        return check_manifest(manifest_path)
    base, closure, approved_at = contract()
    entries, paths = inspect_approved_assets(candidate, candidate=True)
    prior_receipt = baseline_receipt(read(OUTPUT / "promotion-receipt.json"), value, base, closure["closureDigest"])
    validate_base(value, prior_receipt, base)
    if value["entries"].keys() & entries.keys() or path_record(manifest_path) != base["manifest"]:
        raise ValueError("当前头像 manifest 不属于本批次基础包")
    if subject_closure(OUTPUT / "subjects", paths) != base["subjects"]:
        raise ValueError("既有头像资源文件集合或哈希漂移")

    tmp = ROOT / "tmp"
    tmp.mkdir(exist_ok=True)
    staging = Path(tempfile.mkdtemp(prefix="t600-portrait-staging-", dir=tmp))
    backup = Path(tempfile.mkdtemp(prefix="t600-portrait-backup-", dir=tmp))
    shutil.copytree(OUTPUT / "subjects", staging / "subjects", copy_function=shutil.copyfile)
    shutil.copyfile(manifest_path, backup / "manifest.json")
    write(backup / "promotion-receipt.json", prior_receipt)
    for name, path in paths.items():
        shutil.copyfile(path, staging / "subjects" / name)
    value["entries"].update(entries)
    for name in COUNT_FIELDS:
        value["counts"][name] += len(entries)
    value["counts"]["t600SupplementalIdentityCount"] = len(entries)
    value.update({KEY: closure, "generatedAt": approved_at})
    value["manifestDigest"] = T.manifest_digest(value)
    staged_manifest = staging / "manifest.json"
    write(staged_manifest, value)
    write(staging / "promotion-receipt.json", new_receipt(prior_receipt, value, staged_manifest))
    publisher.check_manifest = check_manifest
    return publisher.publish_staged_pack(staging, OUTPUT, backup)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("check", "promote"))
    parser.add_argument("--candidate", type=Path, help="解包后的验收资源目录")
    args = parser.parse_args()
    if args.command == "promote" and args.candidate is None:
        parser.error("promote requires --candidate")
    value = promote(args.candidate) if args.command == "promote" else check_manifest(OUTPUT / "manifest.json")
    print(json.dumps({"manifestDigest": value["manifestDigest"], "counts": value["counts"]}, ensure_ascii=False))


if __name__ == "__main__":
    main()
