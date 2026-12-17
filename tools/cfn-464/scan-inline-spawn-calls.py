#!/usr/bin/env python3
"""Read only cached XFL XML Git blobs; never fetch or materialize an asset.

The main stage gate stays independent. A partial clone reports unknown blobs,
not a clean result. See the report for the bounded frozen-tree acquisition used
for CFN-464. The output records every inspected/missing object for replay review.
"""
import argparse
from collections import Counter, defaultdict
import hashlib
import html
import json
import os
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[2]


def run(root, args, data=None):
    return subprocess.check_output(["git", "-C", str(root), *args], input=data,
                                   env={**os.environ, "GIT_NO_LAZY_FETCH": "1"}, timeout=45)


def source_kind(path):
    if path.startswith("scripts/") and any(p in path for p in ("Host/", "TestLoader/", "test-runners/")):
        return "test-host"
    if path.startswith("scripts/asLoader"):
        return "generated-loader-container"
    if any(p in path.lower() for p in ("/unused/", "/backup/", "/old/", "/废弃/", "/旧版/")):
        return "historical-directory"
    return "asset-inline-release-use-unverified"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo-root", type=Path, default=ROOT)
    parser.add_argument("--revision", required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    root, out = args.repo_root.resolve(), args.output.resolve()
    revision = run(root, ["rev-parse", args.revision + "^{commit}"]).decode().strip()
    tree = run(root, ["rev-parse", revision + "^{tree}"]).decode().strip()
    entries = run(root, ["ls-tree", "-rz", revision, "--", "flashswf", "scripts"])
    paths = defaultdict(list)
    for entry in entries.split(b"\0"):
        if not entry:
            continue
        header, name = entry.split(b"\t", 1)
        mode, kind, sha = header.decode().split()
        file = name.decode("utf-8")
        if kind == "blob" and file.endswith(".xml"):
            paths[sha].append(file)
    inventory = [dict(blob_sha=sha, files=sorted(names)) for sha, names in sorted(paths.items())]
    request = "".join(sha + "\n" for sha in sorted(paths)).encode()
    sizes = run(root, ["cat-file", "--batch-check=%(objectname) %(objecttype) %(objectsize)"], request)
    known, unknown = {}, []
    for line in sizes.decode().splitlines():
        fields = line.split()
        if fields[-1] == "missing":
            unknown.append(dict(blob_sha=fields[0], files=sorted(paths[fields[0]])))
        elif fields[1] == "blob":
            known[fields[0]] = int(fields[2])
        else:
            raise RuntimeError("Unexpected object response: " + line)
    # Single batch read uses only already-present blobs. No unbounded lazy fetch.
    process = subprocess.Popen(["git", "-C", str(root), "cat-file", "--batch"],
                               stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                               env={**os.environ, "GIT_NO_LAZY_FETCH": "1"})
    inspected, hits = [], []
    pattern = r'"(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'|/\*[\s\S]*?\*/|//[^\n]*'
    for sha in sorted(known):
        process.stdin.write((sha + "\n").encode()); process.stdin.flush()
        got, kind, size = process.stdout.readline().decode().split()
        size = int(size)
        if got != sha or kind != "blob" or size != known[sha]:
            raise RuntimeError("Mismatched cached object " + sha)
        raw = process.stdout.read(size)
        if len(raw) != size or process.stdout.read(1) != b"\n":
            raise RuntimeError("Truncated cached object " + sha)
        checksum = hashlib.sha256(raw).hexdigest()
        inspected.append(dict(blob_sha=sha, sha256=checksum, bytes=size, files=sorted(paths[sha])))
        if "加载游戏世界人物".encode() not in raw and b"&#" not in raw:
            continue
        text = raw.decode("utf-8-sig")
        for block in re.finditer(r"<script\b[^>]*>([\s\S]*?)</script>", text):
            source = html.unescape(block[1])
            # Preserve lines; strip comments and string literals so examples do not count.
            code = re.sub(pattern, lambda m: re.sub(r"[^\n]", " ", m[0]), source)
            for call in re.finditer(r"_root\.加载游戏世界人物\s*\(", code):
                line = text[:block.start(1)].count("\n") + code[:call.start()].count("\n") + 1
                for file in sorted(paths[sha]):
                    hits.append(dict(file=file, line=line, blob_sha=sha, sha256=checksum,
                                     source_kind=source_kind(file),
                                     snippet=" ".join(source[call.start():].splitlines()[:5])[:360]))
    process.stdin.close()
    if process.wait(timeout=45):
        raise RuntimeError("Cached object reader failed")
    summary = dict(schema="cfn464-inline-spawn-inventory.v1", revision=revision, tree=tree,
                   scanner_sha256=hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
                   inventory_sha256=hashlib.sha256(json.dumps(inventory, sort_keys=True, ensure_ascii=False).encode()).hexdigest(),
                   xml_paths=sum(map(len, paths.values())), unique_xml_blobs=len(paths),
                   inspected_paths=sum(len(x["files"]) for x in inspected), inspected_blobs=len(inspected),
                   inspected_unique_bytes=sum(x["bytes"] for x in inspected),
                   unknown_paths=sum(len(x["files"]) for x in unknown), unknown_blobs=len(unknown),
                   calls=len(hits), hit_files=len({h["file"] for h in hits}),
                   source_kind_counts=dict(Counter(h["source_kind"] for h in hits)),
                   boundary="Cached frozen XML only; no network, no asset writes; unknown is not clear. Direct calls in script blocks only; dynamic aliases and FLA/SWF-only bodies are not proven absent. Asset release status requires source-chain review.")
    out.mkdir(parents=True, exist_ok=True)
    for name, value in (("summary", summary), ("inspected", inspected), ("unknown", unknown), ("calls", hits)):
        (out / (name + ".json")).write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(summary, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
