#!/usr/bin/env python3
"""Bounded hurtbox dynamic-use index and declared source/SWF closure (read only).

These records are review evidence, not reachability or native behavior proofs.
Tokenization and safe reads reuse camera_write_scan; no production code is run.
"""
from collections import Counter, defaultdict, deque
import hashlib
import json
import posixpath
import re
import subprocess
from pathlib import Path
from urllib.parse import unquote, urlsplit

import camera_write_scan as source

TRANSFORMS = {"_rotation", "_xscale", "_yscale", "_x", "_y", "_width", "_height", "matrix"}
GEOMETRY_READS = {"getRect", "getBounds", "hitTest", "localToGlobal", "globalToLocal"}
LIFECYCLE = {"removeMovieClip", "unloadMovie", "attachMovie", "createEmptyMovieClip",
             "duplicateMovieClip", "gotoAndStop", "gotoAndPlay", "loadMovie", "loadClip"}
GENERATOR_SUFFIXES = {".py", ".js", ".jsfl", ".ts", ".ps1", ".sh"}
TEMPLATE_SUFFIXES = {".template", ".tpl"}
GENERATOR_OBJECT_HINT = re.compile(r"area|man")
GENERATOR_TRANSFORM_HINT = re.compile(r"_rotation|_xscale|_yscale|\.matrix")
MAX_ALIAS_PATH = 4096
LIMITATIONS = [
    "Dynamic records use bounded lexical paths and script-local aliases; lexical scopes, control flow and object identity remain unproved.",
    "Source linkage and compiled Import/Export agreement does not prove source/product behavioral equivalence.",
    "ImportAssets and source placements establish a declared load closure, not an observed successful game boot.",
    "No static no-reference result is treated as proof that an asset is obsolete.",
    "Template, extracted AS text and non-AS2 tool records are lexical REVIEW only; their presence does not establish an active production generator or runtime path.",
]


def _role(name, aliases, context):
    if not name:
        return None, name
    visited = set()
    for _ in range(8):
        first, sep, rest = name.partition(".")
        if first not in aliases or first in visited:
            break
        visited.add(first)
        newer = aliases[first] + (sep + rest if sep else "")
        if newer == name or len(newer) > MAX_ALIAS_PATH:
            break
        name = newer
    parts = name.split(".")
    # Nested instances are recorded with the whole path; a shared name is not a shared identity.
    for part in reversed(parts):
        if part in ("area", "man"):
            return part, name
    instance = (context or {}).get("instance", (context or {}).get("instanceName"))
    if name in ("this", "_this") and instance in ("area", "man"):
        return instance, name
    return None, name


def inspect_script(text, path, line=1, context=None):
    """Index direct/aliased writes and ambiguous transforms in one script scope.

    All hits have verdict=REVIEW. Callers may make a separate, stronger timeline
    rule, but must not promote this lexical index to a runtime-defect finding.
    """
    result = {key: [] for key in ("writes", "consumers", "dynamic", "loads")}
    ts = source.tokens(text)
    aliases = {}
    ambiguous_aliases = set()
    for _ in range(4):
        previous = aliases.copy()
        for i, item in enumerate(ts):
            if i and ts[i - 1][0] == ".":
                continue
            lhs, end = source.chain(ts, i)
            if lhs is None or "." in lhs:
                continue
            if end < len(ts) and ts[end][0] == ":":
                _, end = source.chain(ts, end + 1)
            if end < len(ts) and ts[end][0] == "=":
                rhs, stop = source.chain(ts, end + 1)
                if rhs and (stop == len(ts) or ts[stop][0] in (";", ",", ")", "}")):
                    role, canonical = _role(rhs, aliases, context)
                    if role:
                        if canonical.partition(".")[0] == lhs or len(canonical) > MAX_ALIAS_PATH:
                            ambiguous_aliases.add((item[1], ts[max(end, stop - 1)][2], lhs))
                        else:
                            aliases[lhs] = canonical
        if aliases == previous:
            break
    seen = set()

    def add(bucket, kind, start, end, target="", **extra):
        expr = text[start:end].strip()
        key = (bucket, kind, start, end, target)
        if key in seen:
            return
        seen.add(key)
        identity = [path, kind, target, re.sub(r"\s+", " ", expr), context or {}]
        result[bucket].append(dict(
            path=path, line=line + text.count("\n", 0, start), kind=kind,
            target=target, expression=expr[:600], context=context or {}, verdict="REVIEW",
            evidence="bounded_lexical", fingerprint=hashlib.sha256(
                json.dumps(identity, ensure_ascii=False, sort_keys=True).encode()).hexdigest(), **extra))

    def expression_end(index):
        end = index
        while end < len(ts) and ts[end][0] not in (";", "}"):
            end += 1
        return ts[min(end, len(ts) - 1)][2]

    def call_end(index):
        return ts[min(index, len(ts) - 1)][2]

    for start, end, target in sorted(ambiguous_aliases):
        add("dynamic", "alias_cycle_or_scope_review", start, end, target)

    for i, (token, start, stop) in enumerate(ts):
        if token in ("with", "eval", "Transform") and re.search(r"\b(?:area|man)\b", text):
            add("dynamic", "computed_target_or_transform", start, min(len(text), stop + 160), token)
        if i and ts[i - 1][0] == ".":
            continue
        name, end = source.chain(ts, i)
        if name:
            obj, _, prop = name.rpartition(".")
            role, canonical = _role(obj, aliases, context)
            operation = ts[end][0] if end < len(ts) else ""
            previous = ts[i - 1][0] if i else ""
            if prop in TRANSFORMS and (operation in source.WRITES or previous in source.INCREMENTS):
                if role:
                    add("writes", role + "_transform_write", start, expression_end(end), canonical,
                        property=prop, operator=operation or previous)
                elif obj:
                    add("dynamic", "outer_or_unknown_instance_transform", start, expression_end(end), obj,
                        property=prop)
            if prop in ("area", "man") and operation in source.WRITES:
                add("writes", "instance_replacement", start, expression_end(end), name,
                    property=prop, operator=operation)
            if role and prop in GEOMETRY_READS and operation == "(":
                _, end_call = source.call_arguments(ts, end + 1)
                add("consumers", role + "_geometry_consumer", start, call_end(end_call), canonical, method=prop)
            if role and prop in LIFECYCLE and operation == "(":
                _, end_call = source.call_arguments(ts, end + 1)
                add("dynamic", role + "_lifecycle", start, call_end(end_call), canonical, method=prop)
            if operation == "[":
                member_role, member_target = _role(name, aliases, context)
                if member_role:
                    add("dynamic", "computed_member_review", start, expression_end(end), member_target)
            method = prop or name
            if method in ("attachMovie", "loadMovie", "loadClip", "duplicateMovieClip") and operation == "(":
                arguments, end_call = source.call_arguments(ts, end + 1)
                value = None
                if arguments:
                    arg_start, arg_stop = arguments[0]
                    value, cursor = source.constant_string(ts, arg_start)
                    if cursor != arg_stop:
                        value = None
                add("loads", "literal_load" if value is not None else "dynamic_load", start,
                    call_end(end_call), obj, method=method, literal=value)
            if not obj and method in ("removeMovieClip", "unloadMovie") and operation == "(":
                arguments, end_call = source.call_arguments(ts, end + 1)
                if arguments:
                    target, cursor = source.chain(ts, arguments[0][0])
                    if cursor == arguments[0][1]:
                        target_role, target = _role(target, aliases, context)
                        if target_role:
                            add("dynamic", target_role + "_lifecycle", start, call_end(end_call), target, method=method)
        if token == "setProperty" and i + 1 < len(ts) and ts[i + 1][0] == "(":
            arguments, end_call = source.call_arguments(ts, i + 2)
            if len(arguments) >= 3:
                arg_start, arg_end = arguments[0]
                target, cursor = source.chain(ts, arg_start)
                if cursor != arg_end:
                    target = None
                if target is None:
                    target, cursor = source.constant_string(ts, arg_start)
                    if cursor != arg_end:
                        target = None
                role, canonical = _role((target or "").replace("/", "."), aliases, context)
                p_start, p_end = arguments[1]
                prop = source.property_name(source.literal(ts[p_start][0]) or ts[p_start][0]) if p_end == p_start + 1 else None
                if role:
                    add("writes" if prop in TRANSFORMS else "dynamic", "setProperty", start,
                        call_end(end_call), canonical, property=prop)
    return result


def _input_format(path):
    lower = path.lower()
    suffix = Path(lower).suffix
    if suffix == ".as":
        return "as", "actionscript_source"
    if lower.endswith(".as.txt"):
        return "as.txt", "extracted_or_template_actionscript"
    if suffix in TEMPLATE_SUFFIXES:
        return suffix[1:], "template_not_executed"
    if suffix in GENERATOR_SUFFIXES:
        return suffix[1:], "generator_or_tool_source"
    if suffix == ".json" and (path.startswith("tools/") or path == "data/units/units.json"):
        return "json", "tool_manifest_or_configuration"
    return None


def _generator_hint(text):
    # Two linear scans avoid quadratic wildcard backtracking on minified tool JS.
    return GENERATOR_OBJECT_HINT.search(text) and GENERATOR_TRANSFORM_HINT.search(text)


def _decode_source(data, file_format):
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        return data.decode("utf-16"), "utf-16-bom", False
    try:
        return data.decode("utf-8-sig"), "utf-8-sig", False
    except UnicodeDecodeError:
        # Windows PowerShell historically stores local ANSI scripts. Keep the
        # inference explicit and review-only; never rewrite or execute the file.
        if file_format == "ps1" and b"\0" not in data:
            return data.decode("gb18030"), "gb18030", True
        raise


def scan_runtime(repo, paths=None):
    """Enumerate tracked AS2, templates and common generator code across the repo.

    File-role labels describe the input format, never whether an entry is a live
    production owner. JSON scope remains tools manifests/configs plus units.json.
    All selected bytes are read and hashed, including files with no lexical hit.
    """
    repo = Path(repo).resolve()
    if paths is None:
        paths = subprocess.check_output(["git", "ls-files", "-z", "--cached"], cwd=repo).decode().split("\0")
    selected = sorted({str(p).replace("\\", "/") for p in paths if p and
                       _input_format(str(p).replace("\\", "/")) is not None})
    out = {key: [] for key in ("writes", "consumers", "dynamic", "loads", "generatorConsumers", "unitConsumers", "files", "failures")}
    counts = Counter()
    formats = defaultdict(Counter)
    for path in selected:
        file_format, source_role = _input_format(path)
        counts["enumerated"] += 1
        formats[file_format]["enumerated"] += 1
        candidate = (repo / path).resolve()
        try:
            if not candidate.is_relative_to(repo):
                raise ValueError("input path escapes repository")
            data = source.bounded_read(candidate)
            if data.startswith(b"version https://git-lfs.github.com/spec/v1"):
                raise ValueError("Git LFS pointer; input bytes unavailable")
            counts["read"] += 1
            formats[file_format]["read"] += 1
            out["files"].append(dict(path=path, sha256=hashlib.sha256(data).hexdigest(), bytes=len(data),
                                     format=file_format, sourceRole=source_role))
            text, encoding, inferred = _decode_source(data, file_format)
            out["files"][-1].update(encoding=encoding, encodingInferred=inferred)
            if file_format == "as" or file_format == "as.txt" or "." + file_format in TEMPLATE_SUFFIXES:
                template = file_format != "as"
                context = {"sourceRole": source_role, "format": file_format} if template else None
                result = inspect_script(text, path, context=context)
                for key in result:
                    if template:
                        for row in result[key]:
                            row["evidence"] = "bounded_template_lexical"
                    out[key].extend(result[key])
                out["files"][-1]["parser"] = "template_lexical_review" if template else "actionscript_lexical_review"
                # Quoted generated AS2 is deliberately opaque to the AS2 lexer;
                # preserve candidate lines separately rather than execute strings.
                if template:
                    for number, text_line in enumerate(text.splitlines(), 1):
                        if _generator_hint(text_line):
                            out["generatorConsumers"].append(dict(path=path, line=number, format=file_format,
                                sourceRole=source_role, kind="generator_transform_template_review",
                                expression=text_line.strip()[:600], evidence="source_template", verdict="REVIEW"))
            elif file_format == "json":
                json_text = text
                if Path(path).name.startswith(("tsconfig", "jsconfig")):
                    # TypeScript configuration permits comments. Reuse the lexer to
                    # preserve quoted URLs/strings while blanking comment spans.
                    chars = list(text)
                    for match in source.TOKEN.finditer(text):
                        if match[0].startswith(("//", "/*")):
                            chars[match.start():match.end()] = " " * (match.end() - match.start())
                    json_text = "".join(chars)
                    json_tokens = source.tokens(json_text)
                    for index, (token, start, _) in enumerate(json_tokens[:-1]):
                        if token == "," and json_tokens[index + 1][0] in ("]", "}"):
                            chars[start] = " "
                    json_text = "".join(chars)
                    out["files"][-1]["parser"] = "jsonc_configuration"
                value = json.loads(json_text)
                if path == "data/units/units.json":
                    units = value if isinstance(value, list) else value.get("units", []) if isinstance(value, dict) else []
                    for unit in units:
                        if isinstance(unit, dict) and isinstance(unit.get("spritename"), str):
                            out["unitConsumers"].append(dict(path=path, key=unit.get("key"),
                                id=unit.get("id"), name=unit.get("name"), height=unit.get("height"), level=unit.get("level"),
                                linkage=unit["spritename"], evidence="unit_catalog_declaration"))
                if isinstance(value, dict) and isinstance(value.get("owner"), str) and isinstance(value.get("outputs"), list):
                    owner = value["owner"]
                    outputs = [v.get("path") for v in value["outputs"] if isinstance(v, dict) and isinstance(v.get("path"), str)]
                    out["generatorConsumers"].append(dict(path=path, owner=owner, outputs=outputs,
                        characters=value.get("characters", []), kind="declared_generator_manifest", evidence="manifest_only"))
            else:
                # Generator strings are source templates, not executable AS2 at this scope.
                out["files"][-1]["parser"] = "generator_text_review"
                matched = False
                for number, text_line in enumerate(text.splitlines(), 1):
                    if _generator_hint(text_line):
                        matched = True
                        out["generatorConsumers"].append(dict(path=path, line=number,
                            format=file_format, sourceRole=source_role, verdict="REVIEW",
                            kind="generator_transform_template_review", expression=text_line.strip()[:600], evidence="source_template"))
                out["files"][-1]["semanticReview"] = "candidate_lines_recorded" if matched else "no_transform_template_hint"
        except (OSError, UnicodeError, ValueError, RuntimeError) as error:
            counts["failed"] += 1
            formats[file_format]["failed"] += 1
            out["failures"].append(dict(path=path, error=str(error), classification="E"))
            if out["files"] and out["files"][-1]["path"] == path:
                out["files"][-1]["semanticReview"] = "analysis_failed"
    out["coverage"] = dict(counts)
    out["coverageByFormat"] = {key: dict(value) for key, value in sorted(formats.items())}
    out["limitations"] = LIMITATIONS
    return out


def _true(value):
    return value is True or str(value).lower() in ("true", "1")


def resolve_url(url, importer, available_paths, *, xfl_parent=False):
    """Keep ambiguity explicit; lookup never reads beyond the supplied manifest."""
    value = unquote((url or "").replace("\\", "/"))
    split = urlsplit(value)
    if split.scheme or split.netloc or value.startswith("/"):
        return dict(status="external_or_absolute", candidates=[], url=url)
    value = split.path
    bases = ["", posixpath.dirname(importer)]
    if xfl_parent:
        bases.append(posixpath.dirname(posixpath.dirname(importer)))
    candidates = sorted({posixpath.normpath(posixpath.join(base, value)) for base in bases})
    candidates = [p for p in candidates if p in available_paths and not p.startswith("../")]
    return dict(status="resolved" if len(candidates) == 1 else "ambiguous" if candidates else "unresolved",
                candidates=candidates, url=url)


def build_closure(source_records, swf_reports, publish_records=None, roots=None):
    """Join explicit identities and declared imports, without equating source/SWF semantics."""
    reports = list(swf_reports.values()) if isinstance(swf_reports, dict) else list(swf_reports)
    swfs = {r["path"]: r for r in reports if r.get("path")}
    known = set(swfs)
    roots = roots or ["CRAZYFLASHER7MercenaryEmpire.swf"]
    edges, gaps, mappings, bindings, source_imports = [], [], [], [], []
    project_outputs = defaultdict(set)
    for record in publish_records or []:
        path = record["path"]
        container = record.get("container", path.rsplit("/", 1)[0])
        filename = record.get("flash_filename", "")
        # PublishSettings alone may name an XFL sibling output; keep the binding evidence explicit.
        virtual_source = container if container.lower().endswith(".fla") else container + "/entry.xfl"
        resolved = resolve_url(filename, virtual_source, known, xfl_parent=not container.lower().endswith(".fla"))
        row = dict(path=path, container=container, flashFilename=filename, resolution=resolved,
                   evidence="publish_name_and_existing_manifest_path", nativePublishVerified=False)
        mappings.append(row)
        if resolved["status"] == "resolved":
            project_outputs[container].add(resolved["candidates"][0])
        else:
            gaps.append(dict(kind="publish_target_unresolved", **row))
    adjacency = defaultdict(set)
    for path, report in sorted(swfs.items()):
        for item in report.get("imports", []):
            # Support existing avm1_container's flat list, and equivalent grouped records.
            for entry in item.get("entries", [item]):
                name = entry.get("name", "")
                resolved = resolve_url(item.get("url", ""), path, known)
                exported = False
                if resolved["status"] == "resolved":
                    dest = resolved["candidates"][0]
                    exported = any(e.get("name") == name for e in swfs[dest].get("exports", []))
                    adjacency[path].add(dest)
                row = dict(importer=path, url=item.get("url", ""), name=name,
                           characterId=entry.get("characterId"), resolution=resolved,
                           targetExportPresent=exported, evidence="compiled_import_declaration")
                if "importPlacements" in report:
                    row["placements"] = [p for p in report["importPlacements"]
                                         if p.get("characterId") == entry.get("characterId")]
                edges.append(row)
                if resolved["status"] != "resolved" or not exported:
                    gaps.append(dict(kind="compiled_import_unclosed", **row))
    declared = set()
    pending = deque(r for r in roots if r in swfs)
    while pending:
        path = pending.popleft()
        if path in declared:
            continue
        declared.add(path)
        pending.extend(sorted(adjacency[path] - declared))
    grouped_sources = defaultdict(list)
    for record in source_records:
        grouped_sources[(record.get("container", ""), record.get("name", ""))].append(record)
    # Match hurtbox_source.resolve_references: a DOMDocument Include can select
    # the declared definition among stored same-name copies. No True candidate
    # means unresolved authority, not permission to call omitted copies obsolete.
    selected_sources = []
    for _, candidates in sorted(grouped_sources.items()):
        declared_sources = [r for r in candidates if r.get("documentIncluded") is True]
        selected_sources.extend(declared_sources or candidates)
    by_project = defaultdict(dict)
    for record in selected_sources:
        symbols = by_project[record.get("container", "")]
        name = record.get("name", "")
        previous = symbols.get(name)
        if previous and previous.get("path") != record.get("path"):
            gaps.append(dict(kind="source_symbol_identity_ambiguous", container=record.get("container"),
                             name=name, paths=sorted({previous["path"], record["path"]})))
            # Keep the possible graph union, without treating either definition as authoritative.
            symbols[name] = dict(record, references=sorted(set(previous.get("references", [])) | set(record.get("references", []))))
        else:
            symbols[name] = record
        linkage = record.get("linkage") or {}
        identifier = linkage.get("identifier")
        if not identifier:
            continue
        outputs = sorted(project_outputs.get(record.get("container", ""), ()))
        expected_export = _true(linkage.get("export_for_as")) or _true(linkage.get("export_for_rs"))
        if expected_export:
            present = [p for p in outputs if any(e.get("name") == identifier for e in swfs[p].get("exports", []))]
            row = dict(sourcePath=record["path"], container=record.get("container"), identifier=identifier,
                       outputs=outputs, exportPresentIn=present, semanticEquivalence="unproved")
            bindings.append(row)
            if not present:
                gaps.append(dict(kind="source_export_identity_unclosed", **row))
        if _true(linkage.get("import_for_rs")):
            resolved = resolve_url(linkage.get("url", ""), next(iter(outputs), record["path"]), known)
            target_export = (resolved["status"] == "resolved" and
                any(e.get("name") == identifier for e in swfs[resolved["candidates"][0]].get("exports", [])))
            row = dict(sourcePath=record["path"], container=record.get("container"), identifier=identifier,
                       resolution=resolved, targetExportPresent=target_export, evidence="source_import_declaration")
            source_imports.append(row)
            if resolved["status"] != "resolved" or not target_export:
                gaps.append(dict(kind="source_import_unclosed", **row))
    source_reachability = []
    for container, symbols in sorted(by_project.items()):
        visited = set()
        pending = deque(["_document"] if "_document" in symbols else [])
        while pending:
            name = pending.popleft()
            if name in visited:
                continue
            visited.add(name)
            node = symbols.get(name)
            if not node:
                continue
            pending.extend(r for r in node.get("references", []) if isinstance(r, str) and r not in visited)
        source_reachability.append(dict(container=container,
            placedSymbols=sorted(n for n in visited if n in symbols),
            unresolvedPlacedSymbols=sorted(n for n in visited if n not in symbols),
            notStaticallyPlacedCount=len(set(symbols) - visited),
            meaning="timeline_reference_closure_only; dynamic_attach_and_export_roots_not_included"))
    for root in roots:
        if root not in swfs:
            gaps.append(dict(kind="root_swf_unavailable", path=root))
    return dict(schema="cfn514.declared-asset-closure.v1", roots=roots,
                declaredSwfClosure=sorted(declared), importEdges=edges, publishMappings=mappings,
                sourceExportBindings=bindings, sourceImportBindings=source_imports, sourcePlacementClosure=source_reachability,
                coverageGaps=gaps, limitations=LIMITATIONS,
                interpretation="STATIC_DECLARATIONS_ONLY; native load and source/product parity require evidence")
