#!/usr/bin/env python3
"""Inventory growth facts and consumers without rewriting sources or fetching Git blobs.

The JSON is a search ledger, not proof that every candidate is runtime reachable.
Missing sparse-checkout text paths are explicit; binary SWFs are never source proof.
"""
import argparse
import collections
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
import zlib


TEXT = {".as", ".cs", ".js", ".ts", ".tsx", ".py", ".ps1", ".xml", ".json", ".html", ".toml", ".config", ".ini",
        ".mjs", ".cjs", ".jsx", ".mts", ".cts", ".psm1", ".sh", ".bat", ".cmd", ".jsfl", ".yaml", ".yml",
        ".csv", ".tsv", ".csproj", ".props", ".targets", ".rs", ".lua"}
TOKENS = re.compile(r"经验|技能点|身价|等级|(?:experience|skill.?points?|level.?cap|player.?level|starting.?level|growth.?policy|pending.?growth|level.?up.?policy|unlock.?level|unlock.?sp|upgrade.?sp)\b|\b(?:xp|exp|lv|sp|level|worth)\b", re.I)
FACTS = re.compile(r"(?<!\w)(?:_root|root|r)\s*(?:\.\s*(经验值|等级|技能点数|身价)(?!\w)|\[\s*['\"](经验值|等级|技能点数|身价)['\"]\s*\])")
ROOT_WRITES = re.compile(FACTS.pattern + r"\s*(?:\+\+|--|[+\-*/]=|=(?!=))")
WRITES = re.compile(r"(?:经验值|等级|技能点数|身价|experience|skillPoints|playerLevel)(?:['\"]\s*\])?\s*(?:\+\+|--|[+\-*/]=|=(?!=))")
FUNCTION = re.compile(r"(?:function\s+([\w\u0080-\uffff]+)|([\w.\u0080-\uffff]+)\s*=\s*function)\s*\(")
CDATA = re.compile(r"<!\[CDATA\[(.*?)\]\]>", re.S)
# Independently identified CWS v8 resources, despite their historical .bat names.
# Never decode these through a permissive character encoding to manufacture text coverage.
SWF_BINARY_ALIASES = {"flashswf/ComicTool/things" + suffix + ".bat"
                      for suffix in ("", "1", "2", "3", "4", "5", "6", "7", "BG", "JT", "_hthBG")}


def git(repo, *args):
    return subprocess.check_output(["git", "-C", str(repo), *args])


def function_hint(source):
    # Minified sources may contain multi-megabyte identifier-like strings before
    # a function. Unanchored identifier matching on the entire line is quadratic.
    # This is an explanatory hint only; facts/tokens still inspect the full line.
    at = source.find("function")
    return None if at < 0 else FUNCTION.search(source, max(0, at - 192), at + 192)


def swf_alias_record(path, data):
    if path not in SWF_BINARY_ALIASES or data[:3] != b"CWS":
        return None
    if len(data) < 8:
        raise ValueError("truncated_cws_header")
    declared = int.from_bytes(data[4:8], "little")
    decoder = zlib.decompressobj()
    body = decoder.decompress(data[8:]) + decoder.flush()
    if not decoder.eof or decoder.unused_data or decoder.unconsumed_tail or len(body) + 8 != declared:
        raise ValueError("invalid_cws_length_or_stream")
    return {"path": path, "sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data),
            "reason": "validated_compressed_swf_with_bat_extension", "signature": "CWS",
            "swfVersion": data[3], "uncompressedBytes": declared}


def role(path):
    lower = path.lower()
    if any(x in lower for x in ("/unused/", "/archive/", "弃用", "废弃")):
        return "legacy_or_archive"
    if any(x in lower for x in ("test", "fixture", "probe", "/dev/", "/harness")):
        return "test_or_fixture"
    if "asloadermanifest/" in lower or "generated" in lower or "productionbindings" in lower:
        return "generated_or_assembly"
    if path.startswith(("tools/", "automation/")) or path.endswith((".ps1", ".py")):
        return "tool_or_validator"
    if path.startswith(("data/", "config/")):
        return "data_or_configuration"
    if path.startswith("docs/"):
        return "evidence_or_document"
    return "production_candidate"


def surfaces(path, text):
    # All XFL action blocks retain their original physical line numbers.
    is_xfl = path.endswith(".xml") and any(marker in text[:4096]
                 for marker in ("<DOMDocument", "<DOMSymbolItem", "<DOMTimeline"))
    if is_xfl:
        previous = 0
        line_offset = 0
        for match in CDATA.finditer(text):
            line_offset += text.count("\n", previous, match.start(1))
            yield "xfl_cdata", line_offset, match.group(1)
            previous = match.start(1)
    else:
        yield "text", 0, text


def read_sources(repo, paths):
    """Overlap small-file I/O in bounded batches, retaining the exact sorted traversal."""
    def load(path):
        try:
            return path, (repo / path).read_bytes()
        except (FileNotFoundError, IsADirectoryError):
            return path, None

    with ThreadPoolExecutor(max_workers=6) as pool:
        for start in range(0, len(paths), 24):
            yield from pool.map(load, paths[start:start + 24])


def run(repo):
    paths = sorted(set(git(repo, "ls-files", "-z").decode("utf-8").split("\0")) - {""})
    # New task sources belong in the scan before staging as well.
    extra = git(repo, "ls-files", "--others", "--exclude-standard", "-z").decode("utf-8").split("\0")
    paths = sorted(set(paths).union(x for x in extra if x))
    ledger, missing, invalid, files, excluded_binary = [], [], [], [], []
    counts = collections.Counter()
    attempted = 0
    paths = [p for p in paths if Path(p).suffix.lower() in TEXT and not p.startswith("docs/reports/CFN-488/")]
    for path, data in read_sources(repo, paths):
        attempted += 1
        if attempted % 5000 == 0:
            print(f"[growth-audit] visited={attempted} text={len(files)} path={path}", file=sys.stderr, flush=True)
        if data is None:
            missing.append(path)
            continue
        try:
            binary = swf_alias_record(path, data)
        except (ValueError, zlib.error) as error:
            invalid.append({"path": path, "reason": "invalid_swf_binary_alias", "detail": str(error)})
            continue
        if binary is not None:
            excluded_binary.append(binary)
            continue
        try:
            encoding = "utf-16" if data.startswith((b"\xff\xfe", b"\xfe\xff")) else "utf-8-sig"
            text = data.decode(encoding)
        except UnicodeDecodeError:
            # These legacy text inputs were independently inspected; do not use a
            # permissive fallback for arbitrary undecodable/binary files.
            if path in {"tools/split.ps1", "flashswf/ComicTool/equipment.xml"}:
                encoding = "gb18030-legacy-allowlist"
                text = data.decode("gb18030")
            else:
                invalid.append({"path": path, "reason": "unknown_text_encoding"})
                continue
        origin = role(path)
        files.append({"path": path, "sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data), "role": origin, "encoding": encoding})
        counts[origin] += 1
        for surface, offset, code in surfaces(path, text):
            owner = "<file>"
            for line, source in enumerate(code.splitlines(), offset + 1):
                fn = function_hint(source)
                if fn:
                    owner = fn.group(1) or fn.group(2)
                if not TOKENS.search(source):
                    continue
                direct = [a or b for a, b in FACTS.findall(source)]
                direct_writes = [a or b for a, b in ROOT_WRITES.findall(source)]
                kind = "fact_write_candidate" if WRITES.search(source) else "read_or_rule_candidate"
                ledger.append({"path": path, "line": line, "role": origin, "surface": surface,
                    "owner_hint": owner, "kind": kind, "root_facts": direct, "root_write_candidates":direct_writes,
                    "comment": source.lstrip().startswith(("//", "*", "<!--", "#")),
                    "source": source.strip()[:600]})
    identities = "\n".join(f["path"] + "\0" + f["sha256"]
                           for f in sorted(files + excluded_binary, key=lambda f: f["path"])).encode("utf-8")
    summary = {"scannedFiles": len(files), "hitLines": len(ledger), "roles": dict(sorted(counts.items())),
        "missingTextFiles": len(missing), "unreadableTextFiles": len(invalid),
        "binaryAliasExcluded": len(excluded_binary),
        "productionRootFactWrites": sum(r["role"] == "production_candidate" and bool(r["root_write_candidates"])
                                     and not r["comment"] for r in ledger),
        "completeMaterializedTextCoverage": not missing and not invalid}
    return {"schema": "cfn488.growth-audit.v1", "head": git(repo, "rev-parse", "HEAD").decode().strip(),
        "tree": git(repo, "rev-parse", "HEAD^{tree}").decode().strip(),
        "worktreeInputSha256": hashlib.sha256(identities).hexdigest(),
        "evidenceKind": "static-source-inventory", "includedExtensions":sorted(TEXT), "summary": summary,
        "limitations": ["Regex candidates require reachability review; actor and equipment levels are not player facts.",
            "XML XFL analysis inspects every materialized CDATA block; non-script drawing data is excluded.",
            "Coverage applies only to includedExtensions. Markdown narrative and binary artifacts require separate review.",
            "This work order's docs/reports/CFN-488 outputs are excluded to avoid recursive evidence/self-hashing.",
            "Validated CWS resources with historical .bat extensions are hashed in excludedBinary, not source-audited.",
            "Missing sparse or undecodable text remains an explicit gap; no implicit fetch or binary decompilation."],
        "missingPaths": missing, "unreadable": invalid, "excludedBinary": excluded_binary, "files": files, "hits": ledger}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, default=Path(__file__).resolve().parents[2])
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    result = run(args.repo.resolve())
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(result["summary"], ensure_ascii=False))


if __name__ == "__main__":
    main()
