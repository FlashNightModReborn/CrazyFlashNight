#!/usr/bin/env python3
"""Materialize the existing T700 portrait choices without changing artwork or review decisions."""
from __future__ import annotations

import argparse
import copy
import importlib.util
from pathlib import Path
import shutil
import tempfile

spec = importlib.util.spec_from_file_location("cf7_t600", Path(__file__).with_name("promote-t600-portraits-v1.py"))
base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)

# These are the exact choices authored in the deep-zone merge. The merge added
# aliases to the T600 manifest but did not regenerate its receipt.
SOURCE = "2cc423b6bf2197cbc3e89c05cf3080c63a39c853"
SOURCE_SHA = "805FE897188FE4123B4FF5C912C6242D86EE62AF4C63E71A9F0B2777BC47BEA1"
RECEIPT_SHA = "9161F985A4807AD0A246356A550695B0886F22AADB3389313C3BC5F74D8ED895"
BINDINGS = {
    "敌人-终结者T700": "敌人-终结者T800",
    "敌人-终结者T700禁区型": "敌人-终结者T800",
    "敌人-终结者T700半截": "敌人-终结者T800上半身完整mc",
}
KEY = "t700PortraitBindings"
RECEIPT = "promotion-receipt.json"


def bind(manifest):
    result = copy.deepcopy(manifest)
    for ref, target in BINDINGS.items():
        if ref in result["entries"] or result["aliases"].pop(ref) != {"targetPortraitRef": target, "variantKey": "default"}:
            raise ValueError(f"Unexpected T700 binding: {ref}")
        variant = result["entries"][target]["variants"]["default"]
        if variant["status"] != "human_accepted" or variant["provenance"]["reviewKey"] != target + "::default":
            raise ValueError(f"Missing reviewed subject: {target}")
        result["entries"][ref] = {
            "portraitRef": ref, "petIds": [], "enemyIds": [ref], "status": "ready",
            "defaultVariant": "default", "variants": {"default": copy.deepcopy(variant)},
        }
    # The same reviewed variants are reused. No new human approvals or pet IDs.
    result["counts"]["aliasedIdentityCount"] -= len(BINDINGS)
    result["counts"]["variantCount"] += len(BINDINGS)
    result["counts"]["reusedIdentityCount"] = len(BINDINGS)
    result[KEY] = {"sourceCommit": SOURCE, "sourceSha256": SOURCE_SHA, "subjectsFrom": BINDINGS}
    result["manifestDigest"] = base.T.manifest_digest(result)
    return result


def check_manifest(path: Path, *, logical_output: Path | None = None):
    if logical_output is not None and logical_output.resolve() != base.OUTPUT.resolve():
        raise ValueError("Unexpected portrait target")
    (base.ROOT / "tmp").mkdir(exist_ok=True)
    current = base.read(path)
    receipt = base.read(path.with_name(RECEIPT))
    # Replay the source and the exact pre-alias T600 pack, including the
    # previous publisher's full subject-set and approval verification.
    source = copy.deepcopy(current)
    del source[KEY], source["counts"]["reusedIdentityCount"]
    source["counts"]["variantCount"] -= len(BINDINGS)
    source["counts"]["aliasedIdentityCount"] += len(BINDINGS)
    for ref, target in BINDINGS.items():
        del source["entries"][ref]
        source["aliases"][ref] = {"targetPortraitRef": target, "variantKey": "default"}
    prior = copy.deepcopy(source)
    for ref in BINDINGS:
        del prior["aliases"][ref]
    prior["counts"]["identityCount"] -= len(BINDINGS)
    prior["counts"]["aliasedIdentityCount"] -= len(BINDINGS)
    source["manifestDigest"] = prior["manifestDigest"] = base.T.manifest_digest(prior)
    with tempfile.TemporaryDirectory(dir=base.ROOT / "tmp") as tmp:
        frozen = Path(tmp) / "manifest.json"
        base.write(frozen, source)
        if base.T.sha256_file(frozen) != SOURCE_SHA or current != bind(source):
            raise ValueError("T700 source or exact mapping drift")
        base.write(frozen, prior)
        old_receipt = base.new_receipt(receipt, prior, frozen)
        base.write(frozen.with_name(RECEIPT), old_receipt)
        if base.T.sha256_file(frozen.with_name(RECEIPT)) != RECEIPT_SHA:
            raise ValueError("Prior portrait receipt drift")
        shutil.copytree(path.parent / "subjects", frozen.parent / "subjects")
        base.check_manifest(frozen)
        if receipt != base.new_receipt(old_receipt, current, path):
            raise ValueError("T700 portrait receipt drift")
    return current


def promote():
    path = base.OUTPUT / "manifest.json"
    if KEY in base.read(path):
        return check_manifest(path)
    if base.T.sha256_file(path) != SOURCE_SHA or base.T.sha256_file(path.with_name(RECEIPT)) != RECEIPT_SHA:
        raise ValueError("Expected the exact deep-zone release inputs")
    current = bind(base.read(path))
    with tempfile.TemporaryDirectory(dir=base.ROOT / "tmp") as tmp:
        stage = Path(tmp) / "stage"
        shutil.copytree(path.parent / "subjects", stage / "subjects")
        base.write(stage / path.name, current)
        base.write(stage / RECEIPT, base.new_receipt(base.read(path.with_name(RECEIPT)), current, stage / path.name))
        base.publisher.check_manifest = check_manifest
        return base.publisher.publish_staged_pack(stage, path.parent, Path(tmp) / "backup")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["check", "promote"])
    args = parser.parse_args()
    (base.ROOT / "tmp").mkdir(exist_ok=True)
    manifest = promote() if args.command == "promote" else check_manifest(base.OUTPUT / "manifest.json")
    print(f"T700 verified: {len(BINDINGS)} exact keys, unchanged subject files, {manifest['manifestDigest']}")
