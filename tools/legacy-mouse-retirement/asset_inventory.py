#!/usr/bin/env python3
"""Issue 438 structural inventory. Read-only; no runtime mouse policy.

Walk tracked XFL projects and ZIP-FLA XML, resolve native Button types through
their definitions, and retain exact owner/layer/frame/reference provenance.
The inventory does not interpret arbitrary AS2 as proof of retirement.
"""
from __future__ import annotations

import argparse
import collections
from functools import lru_cache
import hashlib
import json
from pathlib import Path
import re
import struct
import subprocess
import zlib
from lxml import etree as E

NS = {"x": "http://ns.adobe.com/xfl/2008/"}
Q = "{" + NS["x"] + "}"
LEGACY = ("全鼠标控制", "查看详细菜单", "修改详细菜单", "查看用户ID",
          "菜单MC对应名", "手型攻击", "控制目标全自动")
XML_PARSER = E.XMLParser(remove_blank_text=False, strip_cdata=False,
                         resolve_entities=False, no_network=True, huge_tree=True)


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def parse(data: bytes):
    return E.fromstring(data, XML_PARSER)


def tracked(repo: Path, ref: str = "HEAD") -> list[str]:
    data = subprocess.check_output(["git", "-C", str(repo), "ls-tree", "-r", "-z",
                                    "--name-only", ref])
    return sorted(p.decode("utf-8") for p in data.split(b"\0") if p)


def decode_zip_name(raw: bytes, flags: int) -> str:
    # Adobe FLA files commonly use UTF-8 names without the ZIP UTF-8 bit.
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        if flags & 0x800:
            raise
        return raw.decode("cp437")


def local_zip_members(raw: bytes) -> tuple[dict[str, bytes], dict]:
    """CRC-check local records, including Adobe archives with legacy directories.

    Like tools/cf6-manman-assets/build.py:read_fla_members, this does not rely
    on Python's interpretation of old Adobe central-directory filename flags.
    No archive is rewritten by this reader.
    """
    if not raw.startswith(b"PK\x03\x04"):
        raise ValueError("not a ZIP-FLA")
    result = {}
    pos = 0
    count = 0
    duplicates = []
    while raw[pos:pos + 4] == b"PK\x03\x04":
        flags, method = struct.unpack_from("<2H", raw, pos + 6)
        if flags & 1:
            raise ValueError("encrypted ZIP-FLA")
        crc, size, usize = struct.unpack_from("<3I", raw, pos + 14)
        nlen, xlen = struct.unpack_from("<2H", raw, pos + 26)
        name = decode_zip_name(raw[pos + 30:pos + 30 + nlen], flags)
        start = pos + 30 + nlen + xlen
        if method == 8:
            dec = zlib.decompressobj(-15)
            payload = raw[start:start + size] if size else raw[start:]
            data = dec.decompress(payload)
            if not dec.eof:
                raise ValueError("truncated deflate entry: " + name)
            used = len(payload) - len(dec.unused_data)
        elif method == 0 and not flags & 8:
            data = raw[start:start + size]
            used = size
        else:
            raise ValueError("unsupported ZIP-FLA entry: " + name)
        pos = start + used
        if flags & 8:
            descriptor = pos + (4 if raw[pos:pos + 4] == b"PK\x07\x08" else 0)
            crc, size, usize = struct.unpack_from("<3I", raw, descriptor)
            pos = descriptor + 12
        if used != size or len(data) != usize or zlib.crc32(data) & 0xffffffff != crc:
            raise ValueError("ZIP-FLA CRC/size mismatch: " + name)
        if name in result:
            if result[name] != data:
                raise ValueError("conflicting duplicate ZIP-FLA entry: " + name)
            duplicates.append(name)
        result[name] = data
        count += 1
    if raw[pos:pos + 4] not in (b"PK\x01\x02", b"PK\x05\x06"):
        raise ValueError("unexpected bytes after ZIP-FLA local records")
    return result, {"member_records": count, "duplicate_identical_members": duplicates,
                    "local_records_end": pos, "member_crc_verified": True}


def symbol_info(root, path: str) -> dict:
    return {
        "member": path,
        "name": root.get("name", ""),
        "symbol_type": root.get("symbolType", "movie clip"),
        "item_id": root.get("itemID", ""),
        "linkage": root.get("linkageIdentifier", ""),
        "export_as": root.get("linkageExportForAS", "false"),
        "export_rsl": root.get("linkageExportForRS", "false"),
        "import_rsl": root.get("linkageImportForRS", "false"),
        "linkage_url": root.get("linkageURL", ""),
        "references": sorted(set(x.get("libraryItemName") for x in
                                  root.iter(Q + "DOMSymbolInstance")
                                  if x.get("libraryItemName"))),
    }


def source_scope(project: str) -> tuple[str, str]:
    if project.startswith("flashswf/unused/"):
        return "nonproduction", "explicit archived asset tree; not a runtime publishing input"
    if project.startswith(("tools/cf6-scene-completion/auxiliary-art/",
                           "tools/cf6-scene-completion/interactive-art/",
                           "tools/cf6-scene-completion/transport-art/",
                           "tools/cf6-vehicle/texture-seed/")):
        return "production_template", "upstream production asset generator input"
    if project.startswith("flashswf/") or project == "CRAZYFLASHER7MercenaryEmpire" or project.startswith("CRAZYFLASHER7MercenaryEmpire/"):
        return "production_candidate", "production asset tree; runtime reachability recorded separately"
    if project.startswith("scripts/"):
        if "/test" in project.lower() or "testloader" in project.lower():
            return "nonproduction", "focused test/fixture source"
        return "script_source", "script loader or source; inspect publish consumer"
    return "nonproduction", "tool/research/source archive outside runtime asset tree"


def nearest(element, tag: str):
    for node in element.iterancestors():
        if node.tag == Q + tag:
            return node
    return None


def inspect_project(project: str, kind: str, members: dict[str, bytes], archive_meta=None):
    symbols = {}
    duplicates = []
    failures = []
    roots = {}
    for path, raw in sorted(members.items()):
        if not path.endswith(".xml") or not (path == "DOMDocument.xml" or path.startswith("LIBRARY/")):
            continue
        try:
            root = parse(raw)
        except E.XMLSyntaxError as error:
            failures.append({"member": path, "error": str(error)})
            continue
        roots[path] = root
        if root.tag == Q + "DOMSymbolItem":
            info = symbol_info(root, path)
            if info["name"] in symbols:
                duplicates.append(info["name"])
            symbols[info["name"]] = info
    scope, scope_reason = source_scope(project)
    exports = sorted(name for name, info in symbols.items()
                     if info["export_as"] == "true" or info["export_rsl"] == "true")
    export_names = set(exports)
    # Reverse references permit tracing nested Buttons back to exported units.
    reverse = collections.defaultdict(set)
    for name, info in symbols.items():
        for reference in info["references"]:
            reverse[reference].add(name)

    @lru_cache(maxsize=None)
    def consumers(symbol):
        visited, pending = set(), [symbol]
        while pending:
            name = pending.pop()
            if name in visited:
                continue
            visited.add(name)
            pending.extend(reverse[name] - visited)
        return sorted({symbols[n]["linkage"] or n for n in visited
                       if n in symbols and n in export_names})

    buttons = []
    nonbutton_scripts = []
    native_handler_scripts = []
    all_instances = 0
    missing_references = []
    for path, root in roots.items():
        owner = root.get("name", "<document>")
        for instance_index, instance in enumerate(root.iter(Q + "DOMSymbolInstance")):
            all_instances += 1
            name = instance.get("libraryItemName", "")
            definition = symbols.get(name)
            explicit_type = instance.get("symbolType")
            native_button = explicit_type == "button" or bool(definition and definition["symbol_type"] == "button")
            if name and definition is None:
                missing_references.append({"member": path, "reference": name})
            if not native_button:
                continue
            frame, layer = nearest(instance, "DOMFrame"), nearest(instance, "DOMLayer")
            scripts = instance.findall("x:Actionscript/x:script", NS)
            source = "\n".join(s.text or "" for s in scripts)
            markers = [token for token in LEGACY if token in source]
            if scope == "nonproduction":
                category, reason = "E", scope_reason
            elif markers:
                category, reason = "D", "legacy candidate; exact behavior adjudication required"
            elif source.strip():
                category, reason = "C", "non-legacy event consumer retained; no retirement authorization"
            else:
                category, reason = "D", "native Button without instance handler; external/definition consumer must be retained"
            buttons.append({
                "project": project, "format": kind, "member": path, "owner_symbol": owner,
                "layer": layer.get("name", "") if layer is not None else "",
                "frame_index": int(frame.get("index", "0")) if frame is not None else None,
                "frame_duration": int(frame.get("duration", "1")) if frame is not None else None,
                "instance_index": instance_index, "instance_name": instance.get("name", ""),
                "reference_symbol": name, "explicit_symbol_type": explicit_type,
                "definition_symbol_type": definition["symbol_type"] if definition else None,
                "definition_member": definition["member"] if definition else None,
                "owner_linkage": symbols.get(owner, {}).get("linkage", ""),
                "exported_consumers": consumers(owner), "scope": scope,
                "category": category, "reason": reason, "legacy_markers": markers,
                "events": re.findall(r"\bon\s*\(([^)]*)\)", source),
                "script_sha256": sha(source.encode("utf-8")), "script": source,
            })
        for script_index, script in enumerate(root.iter(Q + "script")):
            source = script.text or ""
            markers = [token for token in LEGACY if token in source]
            inst = nearest(script, "DOMSymbolInstance")
            definition = symbols.get(inst.get("libraryItemName", "")) if inst is not None else None
            if inst is not None and (inst.get("symbolType") == "button" or
                                     definition and definition["symbol_type"] == "button"):
                continue
            frame, layer = nearest(script, "DOMFrame"), nearest(script, "DOMLayer")
            handlers = re.findall(r"\bon\s*\(\s*((?:press|release|releaseOutside|rollOver|rollOut)[^)]*)\)", source)
            assignments = re.findall(r"\b(onPress|onRelease|onReleaseOutside|onRollOver|onRollOut)\s*=", source)
            if handlers or assignments:
                native_handler_scripts.append({
                    "member": path, "owner_symbol": owner, "script_index": script_index,
                    "layer": layer.get("name", "") if layer is not None else "",
                    "frame_index": int(frame.get("index", "0")) if frame is not None else None,
                    "frame_duration": int(frame.get("duration", "1")) if frame is not None else None,
                    "instance_reference": inst.get("libraryItemName", "") if inst is not None else "",
                    "exported_consumers": consumers(owner), "events": handlers,
                    "callback_assignments": assignments, "legacy_markers": markers,
                    "script_sha256": sha(source.encode("utf-8")),
                    "category": "E" if scope == "nonproduction" else "C" if not markers else "D",
                    "decision": "Non-Button native handler retained unless exact reviewed frame-script rule applies",
                })
            if not markers:
                continue
            nonbutton_scripts.append({
                "project": project, "format": kind, "member": path, "owner_symbol": owner,
                "script_index": script_index,
                "layer": layer.get("name", "") if layer is not None else "",
                "frame_index": int(frame.get("index", "0")) if frame is not None else None,
                "frame_duration": int(frame.get("duration", "1")) if frame is not None else None,
                "scope": scope, "exported_consumers": consumers(owner), "legacy_markers": markers,
                "script_sha256": sha(source.encode("utf-8")), "script": source,
            })
    doc = roots.get("DOMDocument.xml")
    includes = [x.get("href") for x in doc.findall("x:symbols/x:Include", NS)] if doc is not None else []
    missing_includes = [p for p in includes if "LIBRARY/" + p not in members]
    publish = None
    if "PublishSettings.xml" in members:
        try:
            pub = parse(members["PublishSettings.xml"])
            publish = {E.QName(x).localname: x.text for x in pub.iter()
                       if "filename" in E.QName(x).localname.lower()}
        except E.XMLSyntaxError:
            pass
    summary = {
        "project": project, "format": kind, "scope": scope, "scope_reason": scope_reason,
        "xml_documents": len(roots), "symbol_definitions": len(symbols),
        "button_definitions": sum(s["symbol_type"] == "button" for s in symbols.values()),
        "instances": all_instances, "button_instances": len(buttons),
        "legacy_button_instances": sum(bool(b["legacy_markers"]) for b in buttons),
        "legacy_nonbutton_scripts": len(nonbutton_scripts), "exports": exports,
        "publish_filenames": publish, "parse_failures": failures,
        "duplicate_symbol_names": duplicates, "missing_includes": missing_includes,
        "missing_references": missing_references, "archive": archive_meta,
        "nonbutton_native_handler_scripts": native_handler_scripts,
    }
    return summary, buttons, nonbutton_scripts


def inventory(repo: Path, paths: list[str]):
    project_paths = sorted(p[:-len("/DOMDocument.xml")] for p in paths if p.endswith("/DOMDocument.xml"))
    flas = sorted(p for p in paths if p.lower().endswith(".fla"))
    projects, buttons, scripts, unreadable = [], [], [], []
    for project in project_paths:
        prefix = project + "/"
        members = {p[len(prefix):]: (repo / p).read_bytes() for p in paths
                   if p.startswith(prefix) and p.endswith(".xml") and
                   (p[len(prefix):].startswith("LIBRARY/") or p[len(prefix):] in
                    ("DOMDocument.xml", "PublishSettings.xml"))}
        summary, b, s = inspect_project(project, "XFL", members)
        projects.append(summary); buttons.extend(b); scripts.extend(s)
    for project in flas:
        raw = (repo / project).read_bytes()
        try:
            members, meta = local_zip_members(raw)
            summary, b, s = inspect_project(project, "FLA", members, meta)
        except (ValueError, E.XMLSyntaxError, struct.error, zlib.error) as error:
            unreadable.append({"project": project, "sha256": sha(raw), "size": len(raw),
                               "signature": raw[:8].hex(), "error": str(error),
                               "scope": source_scope(project)[0]})
            continue
        summary["sha256"] = sha(raw)
        projects.append(summary); buttons.extend(b); scripts.extend(s)
    return {"schema": "cfn438.asset-inventory.v1", "projects": projects,
            "buttons": buttons, "legacy_nonbutton_scripts": scripts,
            "unreadable_fla": unreadable,
            "counts": {"xfl_projects": len(project_paths), "fla_files": len(flas),
                       "fla_parsed": len(flas) - len(unreadable),
                       "button_instances": len(buttons), "legacy_nonbutton_scripts": len(scripts)}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, default=Path(__file__).resolve().parents[2])
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    result = inventory(args.repo, tracked(args.repo))
    result["git_head"] = subprocess.check_output(["git", "-C", str(args.repo), "rev-parse", "HEAD"], text=True).strip()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(result["counts"], ensure_ascii=False))


if __name__ == "__main__":
    main()
