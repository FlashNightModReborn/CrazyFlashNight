#!/usr/bin/env python3
"""Rebuild CFN-503's bounded lexical/XFL inventory without changing game inputs.

Only materialized, revision-tracked AS2/XFL text is read. Missing sparse files,
parse errors, dynamic calls and source drift are reported, never silently passed.
This is a source census, not an AVM1 interpreter or a reachability proof.
"""
from __future__ import annotations

import argparse
import bisect
import codecs
import collections
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
import xml.etree.ElementTree as ET

BASELINE = "f568eaab27699bedbab6d2900ec5be61c3264739"
NATIVE = re.compile(r"(?<![\w])(?:(?:[\w$]+\.)*)(?:attachMovie|removeMovieClip|gotoAndStop|gotoAndPlay|swapDepths|getInstanceAtDepth|duplicateMovieClip|play|stop)\s*\(")
OWNER = re.compile(r"(?:StateTransition(?:Plan|Core)?|Routing(?:Intent|Runtime|Lifecycle(?:Core)?)|ContainerAttachAction|ContainerInitScratch|ContainerSpec|JumpDeriveAction|PersistentGunMan|DressupReferenceManager|PlayerStatRefreshCoordinator|ComboExecution|Huofeng(?:Action|Native))\.[\w]+\s*\(")
FACADE = re.compile(r"_root\.(?:空中控制器|技能路由|战技路由|空手攻击路由|兵器攻击路由|路由基础|装备引用配置)\.[\w]+\s*\(")
EVENT = re.compile(r"(?:\b(?:onUnload|onLoad|onEnterFrame)\s*=|\bonClipEvent\s*\(\s*(?:load|unload|enterFrame)\s*\))")
AIR = re.compile(r"(?:sources\.(?:knockback|skillFloat|jumpFloat|naturalFall|fastFall|jetpack)|__preserveFloatFlagOnUnload|__stateGotoLabel|__isDynamicMan|__gunPoseToken|__comboExecution)")
UNIT_WRITE = re.compile(r"\.(?:状态|攻击模式|浮空|无敌|防止无限飞|技能浮空|战技浮空|temp_y)\s*=(?!=)")
RENAME = re.compile(r"\._name\s*=(?!=)")
INCLUDE = re.compile(r'#include\s+["\']([^"\']+)["\']')
CONTAINER = re.compile(r"(?:空手攻击容器|兵器攻击容器|技能容器|战技容器|手枪搓招容器|持枪容器|火凤套装_|前治安官动作-)")
PARENT_CONTRACT = re.compile(r"(?:_parent\.){2,}|getRect\s*\(|刀口|攻击区域|[""']?area[""']?")
PATTERNS = {"native": NATIVE, "owner_call": OWNER, "facade_call": FACADE,
            "event": EVENT, "air_identity": AIR, "unit_write": UNIT_WRITE,
            "rename": RENAME}
IDENTITY_NAMES = ["knockback", "skillFloat", "jumpFloat", "naturalFall", "fastFall", "jetpack"]


def git(repo: Path, *args: str) -> bytes:
    return subprocess.check_output(["git", "-C", str(repo), *args], timeout=60)


def source_tree(repo: Path, revision: str) -> dict[str, str]:
    result = {}
    # No -l: querying blob sizes in a partial clone can fetch unrelated binaries.
    for row in git(repo, "ls-tree", "-rz", revision).split(b"\0"):
        if not row:
            continue
        meta, raw_path = row.split(b"\t", 1)
        _, kind, blob = meta.decode().split()
        path = raw_path.decode("utf-8")
        if kind == "blob":
            result[path] = blob
    return result


def strip_comments(text: str) -> str:
    """Preserve offsets/newlines and strings; remove AS2 comments only."""
    out = list(text)
    i, size, quote = 0, len(text), None
    while i < size:
        c = text[i]
        if quote:
            if c == "\\":
                i += 2
                continue
            if c == quote:
                quote = None
            i += 1
            continue
        if c in "\"'":
            quote = c
            i += 1
            continue
        if text[i:i+2] == "//":
            end = text.find("\n", i)
            if end < 0:
                end = size
            for j in range(i, end):
                out[j] = " "
            i = end
            continue
        if text[i:i+2] == "/*":
            end = text.find("*/", i+2)
            end = size if end < 0 else end+2
            for j in range(i, end):
                if out[j] not in "\r\n":
                    out[j] = " "
            i = end
            continue
        i += 1
    return "".join(out)


def source_kind(path: str) -> str:
    lower = path.lower()
    filename = path.rsplit("/", 1)[-1]
    top = path.split("/")[1] if "/" in path else ""
    if (any(part in lower for part in ("/test/", "/tests/", "/test-runners/", "/dev/", "/archive/"))
            or (path.startswith("scripts/") and (top.endswith("Host") or top == "TestLoader"))
            or re.search(r"(?:Test(?:Suite)?|Tests|Fixture)\.(?:as|xml)$", filename)
            or filename.startswith(("Test", "Mock"))):
        return "test_or_archive"
    if path == "tools/asloader-modules.json":
        return "module_catalog"
    if path.startswith("scripts/asLoaderManifest/"):
        return "module_manifest"
    if path.startswith("scripts/asLoader") and path.endswith(".xml"):
        return "module_xfl"
    if path.startswith("scripts/") and path.endswith(".xml"):
        return "host_or_auxiliary_xfl"
    if path.startswith("scripts/"):
        return "as2_source"
    if path.startswith("flashswf/arts/new/"):
        return "asset_source_library"
    if path.startswith("flashswf/arts/things"):
        return "asset_assembled_library"
    return "other_xfl"


def mask_strings(text: str) -> str:
    out = list(text)
    quote, i = None, 0
    while i < len(text):
        c = text[i]
        if quote:
            if c not in "\r\n":
                out[i] = " "
            if c == "\\" and i+1 < len(text):
                i += 1
                if text[i] not in "\r\n":
                    out[i] = " "
            elif c == quote:
                quote = None
        elif c in "\"'":
            quote = c
            out[i] = " "
        i += 1
    return "".join(out)


def eligible(path: str) -> bool:
    if path.startswith("docs/reports/CFN-503/"):
        return False
    return ((path.startswith("scripts/") and path.endswith((".as", ".xml")))
            or ((path.startswith("flashswf/") or path.startswith("CRAZYFLASHER7MercenaryEmpire/"))
                and path.endswith(".xml")) or path == "tools/asloader-modules.json")


def script_sections(text: str, is_xml: bool):
    if not is_xml:
        yield 1, strip_comments(text)
        return
    for m in re.finditer(r"<script(?:\s[^>]*)?>\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*</script>", text):
        yield text.count("\n", 0, m.start(1)) + 1, strip_comments(m.group(1))


def scan_calls(text: str, is_xml: bool):
    hits, includes = [], []
    for start_line, section in script_sections(text, is_xml):
        code = mask_strings(section)
        line_ends = [m.start() for m in re.finditer("\n", section)]
        for kind, pattern in PATTERNS.items():
            for m in pattern.finditer(code):
                line = start_line + bisect.bisect_left(line_ends, m.start())
                tail_end = section.find("\n", m.start())
                if tail_end < 0:
                    tail_end = len(section)
                tail = section[m.start():min(tail_end, m.start()+180)].strip()
                hits.append({"line": line, "kind": kind, "expression": tail})
        for m in INCLUDE.finditer(section):
            includes.append({"line": start_line + section.count("\n", 0, m.start()), "include": m.group(1)})
    hits.sort(key=lambda h: (h["line"], h["kind"], h["expression"]))
    return hits, includes


def tag(element: ET.Element) -> str:
    return element.tag.rsplit("}", 1)[-1]


def scan_xfl(text: str):
    root = ET.fromstring(text)
    if tag(root) not in ("DOMSymbolItem", "DOMDocument"):
        return None
    name, linkage = root.get("name"), root.get("linkageIdentifier")
    result = {"name": name, "linkage": linkage, "container": bool(CONTAINER.search((linkage or "")+" "+(name or ""))),
              "man_placements": [], "labels": [], "parent_contract_lines": [], "imports": []}
    for frame in root.iter():
        if tag(frame) != "DOMFrame":
            continue
        if frame.get("name"):
            result["labels"].append({"frame_index": int(frame.get("index", "0")), "label": frame.get("name")})
        for instance in frame.iter():
            if tag(instance) == "DOMSymbolInstance" and instance.get("name") in ("man", "container", "__pistolLower"):
                result["man_placements"].append({"frame_index": int(frame.get("index", "0")), "duration": int(frame.get("duration", "1")),
                    "name": instance.get("name"), "library_item": instance.get("libraryItemName"),
                    "depth": "not encoded as AVM1 depth in XFL; requires native observation"})
    if result["container"] or result["man_placements"]:
        result["parent_contract_lines"] = sorted(set(i for i,line in enumerate(text.splitlines(),1) if PARENT_CONTRACT.search(line)))
    for item in root.iter():
        if tag(item) == "Include" and item.get("href"):
            result["imports"].append(item.get("href"))
    return result


def source_text(raw: bytes, is_xml: bool) -> tuple[str, str]:
    """Honor a declared XML encoding; never replace undecodable bytes silently."""
    encoding = "utf-8-sig"
    if is_xml:
        declared = re.match(br"\s*<\?xml[^>]*encoding=[\"']([^\"']+)[\"']", raw[:256])
        if declared:
            encoding = declared.group(1).decode("ascii")
    return raw.decode(encoding), encoding


def run(repo: Path, output: Path, revision: str, check: bool = False) -> dict:
    commit = git(repo, "rev-parse", revision + "^{commit}").decode().strip()
    tree = git(repo, "rev-parse", commit + "^{tree}").decode().strip()
    files = source_tree(repo, commit)
    requested = {path: blob for path, blob in files.items() if eligible(path)}
    coverage = collections.Counter()
    missing, drift, parse_errors, skipped_empty_xml, encodings = [], [], [], [], []
    symbols, modules, records = [], [], []
    module_catalog = None
    full_counts, prod_counts = collections.Counter(), collections.Counter()
    unresolved_dynamic = []
    total_bytes = 0
    for file_index, (path, blob) in enumerate(sorted(requested.items()), 1):
        if file_index % 10000 == 0:
            print(json.dumps({"progress_files": file_index, "expected": len(requested)}), file=sys.stderr, flush=True)
        local = repo / path
        kind = source_kind(path)
        coverage[kind + ":tracked"] += 1
        if not local.is_file():
            missing.append(path)
            continue
        raw = local.read_bytes()
        total_bytes += len(raw)
        actual = hashlib.sha1(b"blob " + str(len(raw)).encode() + b"\0" + raw).hexdigest()
        # autocrlf checkouts may normalize text; retain raw hash as well.
        normalized = raw.replace(b"\r\n", b"\n")
        normalized_blob = hashlib.sha1(b"blob " + str(len(normalized)).encode() + b"\0" + normalized).hexdigest()
        if actual != blob and normalized_blob != blob:
            drift.append({"path": path, "expected_blob": blob, "actual_blob": actual})
        xml = path.endswith(".xml")
        try:
            text, encoding = source_text(raw, xml)
        except (UnicodeDecodeError, LookupError) as error:
            parse_errors.append({"path": path, "blob": blob, "error": str(error), "phase": "decode"})
            continue
        if codecs.lookup(encoding).name not in ("utf-8", "utf-8-sig"):
            encodings.append({"path": path, "blob": blob, "encoding": encoding})
        coverage[kind + ":read"] += 1
        if path == "tools/asloader-modules.json":
            try:
                catalog = json.loads(text)
                module_catalog = {"path": path, "blob": blob, "catalog": catalog}
            except ValueError as error:
                parse_errors.append({"path": path, "blob": blob, "error": str(error), "phase": "module_catalog"})
            continue
        hits, includes = scan_calls(text, xml)
        for hit in hits:
            full_counts[hit["kind"]] += 1
            if kind != "test_or_archive":
                prod_counts[hit["kind"]] += 1
        if hits and kind != "test_or_archive":
            records.append({"path": path, "blob": blob, "scope": kind, "sites": hits})
        if includes and kind == "module_manifest":
            modules.append({"path": path, "blob": blob, "includes": includes})
        if kind != "test_or_archive":
            for hit in hits:
                if hit["kind"] == "native" and re.search(r"(?:attachMovie|gotoAnd(?:Stop|Play))\s*\(", hit["expression"]):
                    expr = hit["expression"].split("(", 1)[-1].lstrip()
                    if not expr.startswith(('"', "'")) or "+" in expr:
                        unresolved_dynamic.append({"path": path, "line": hit["line"], "expression": hit["expression"]})
        if xml:
            if not text.strip():
                skipped_empty_xml.append({"path": path, "blob": blob, "reason": "empty XML; contains no AS2 or placement"})
                continue
            try:
                symbol = scan_xfl(text)
            except (ET.ParseError, ValueError) as error:
                parse_errors.append({"path": path, "blob": blob, "error": str(error), "phase": "xfl", "as2_lexical_scan_completed": True})
                continue
            coverage[kind + ":xml_parsed"] += 1
            if symbol is not None and (symbol["container"] or symbol["man_placements"]):
                symbol.update({"path": path, "blob": blob, "scope": kind})
                symbols.append(symbol)
    source_manifest = "".join(path+"\0"+blob+"\n" for path, blob in sorted(requested.items()))
    generator_sha256 = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
    inventory = {"schema_version": 2, "baseline_commit": commit, "baseline_tree": tree,
        "generator_sha256": generator_sha256,
        "tracked_source_manifest_sha256": hashlib.sha256(source_manifest.encode()).hexdigest(),
        "source_manifest_format": "sorted path + NUL + blob + LF, UTF-8; regenerate from declared git revision/domains",
        "evidence_level": "SOURCE_CENSUS_ONLY", "coverage": dict(sorted(coverage.items())),
        "read_bytes": total_bytes, "missing_materialized_files": missing, "source_drift": drift,
        "parse_errors": parse_errors, "empty_xml": skipped_empty_xml, "declared_non_utf8_xml": encodings,
        "call_site_counts_including_tests": dict(full_counts),
        "call_site_counts_excluding_tests": dict(prod_counts), "symbols": symbols,
        "module_inputs": modules, "module_catalog": module_catalog, "unresolved_dynamic_calls": unresolved_dynamic,
        "limitations": ["Lexical call sites are not a complete semantic call graph; computed members, eval, facade aliases and imported SWFs require native tracing.",
            "All tracked source/XML files in the declared domains are counted; source-library and assembled-library copies remain separate assets, not independent runtime instances.",
            "XFL placement order is not asserted as native negative depth; depth/name resolution must be measured by E01-E04.",
            "Production reachability of every generic UI/FX native call is not proven; call-edges.json retains the raw sites for narrowed follow-up.",
            "No SWF interpretation, execution, compilation, permission or production-promotion claim is made."]}
    edges = {"schema_version": 2, "baseline_commit": commit, "baseline_tree": tree,
        "generator_sha256": generator_sha256,
        "edge_semantics": "lexical consumer -> named API; not runtime reachability", "files": records}
    stale = []
    if not check:
        output.mkdir(parents=True, exist_ok=True)
    for name, value in (("inventory.json", inventory), ("call-edges.json", edges)):
        target = output / name
        rendered = json.dumps(value, ensure_ascii=False, indent=2)+"\n"
        if check:
            if not target.is_file() or target.read_text(encoding="utf-8") != rendered:
                stale.append(name)
        else:
            target.write_text(rendered, encoding="utf-8")
    return {"baseline_commit": commit, "files_expected": len(requested), "files_read": sum(v for k,v in coverage.items() if k.endswith(":read")),
        "symbols": len(symbols), "sites": sum(prod_counts.values()), "unresolved_dynamic_calls": len(unresolved_dynamic),
        "missing": len(missing), "drift": len(drift), "parse_errors": len(parse_errors), "stale_outputs": stale, "check_only": check}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--revision", default=BASELINE)
    parser.add_argument("--check", action="store_true", help="Recompute and compare existing JSON; do not write output")
    args = parser.parse_args()
    result = run(args.repo.resolve(), args.out.resolve(), args.revision, args.check)
    print(json.dumps(result, ensure_ascii=False))
    if result["stale_outputs"]:
        return 3
    return 2 if result["missing"] or result["drift"] or result["parse_errors"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
