#!/usr/bin/env python3
"""Apply issue 438's reviewed Button-only source transformations.

The input inventory and reviewed complete scripts bind each change to an exact
instance. Unknown scripts are retained for review. Pure legacy instances are
physically removed; mixed self-hit Buttons keep their original effective body.
No SWF, runtime listener, collision shape or generic hit policy is changed.
"""
from __future__ import annotations
import argparse
import collections
import copy
import gzip
import json
from pathlib import Path
import re
import subprocess
from lxml import etree as E
import asset_inventory as A
import fla_zip

HERE = Path(__file__).resolve().parent
TOKEN = re.compile(r'"(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'|/\*.*?\*/|//[^\r\n]*|\s+|[^\s]', re.S)
INSTANCE = re.compile(r'<DOMSymbolInstance\b[^>]*(?:/>|>.*?</DOMSymbolInstance>)', re.S)
LAYER = re.compile(r'<DOMLayer\b[^>]*(?:/>|>.*?</DOMLayer>)', re.S)
CDATA = re.compile(r'(<script\b[^>]*><!\[CDATA\[)(.*?)(\]\]></script>)', re.S)


def script_key(source):
    tokens = [m[0] for m in TOKEN.finditer(source)
              if not m[0].isspace() and not m[0].startswith(("/*", "//"))]
    return A.sha("".join(tokens).encode("utf-8"))


def reviewed_rules(path=HERE / "reviewed-scripts.json"):
    rules = json.loads(path.read_text(encoding="utf-8"))
    result = {}
    for rule in rules["rules"]:
        key = script_key(rule["before_script"])
        if key in result:
            raise ValueError("Duplicate reviewed behavior")
        result[key] = rule
    return result


def transparent_definition(reference, definitions, visited=None):
    """Conservative proof for deleting an entire invisible native Button."""
    visited = set() if visited is None else visited
    if reference in visited:
        raise ValueError("Cyclic visual definition needs review: " + reference)
    if reference not in definitions:
        raise ValueError("Missing visual definition: " + reference)
    root = definitions[reference]
    if any((s.text or "").strip() for s in root.iter(A.Q + "script")):
        raise ValueError("Button definition contains behavior: " + reference)
    if any(E.QName(n).localname in ("DOMBitmapInstance", "DOMStaticText", "DOMDynamicText",
                                   "DOMInputText", "DOMVideoInstance", "BitmapFill") for n in root.iter()):
        raise ValueError("Visible/unknown visual node: " + reference)
    if any(E.QName(n).localname.endswith("Filter") for n in root.iter()):
        raise ValueError("Visual filter needs native review: " + reference)
    for color in root.iter():
        if E.QName(color).localname in ("SolidColor", "GradientEntry") and float(color.get("alpha", "1")) != 0:
            raise ValueError("Nontransparent paint: " + reference)
    child_names = {x.get("libraryItemName") for x in root.iter(A.Q + "DOMSymbolInstance")}
    closure = {reference}
    for name in child_names:
        closure.update(transparent_definition(name, definitions, visited | {reference}))
    return sorted(closure)


def normalized_xml(root):
    parser = E.XMLParser(remove_blank_text=True, resolve_entities=False, no_network=True,
                         strip_cdata=False, huge_tree=True)
    return E.tostring(E.fromstring(E.tostring(root), parser), method="c14n")


def timeline_contract(root):
    result = []
    for timeline in root.iter(A.Q + "DOMTimeline"):
        frames = timeline.findall("x:layers/x:DOMLayer/x:frames/x:DOMFrame", A.NS)
        result.append((timeline.get("name"),
                       max((int(f.get("index", "0")) + int(f.get("duration", "1"))
                            for f in frames), default=0),
                       sorted((f.get("name"), f.get("labelType"), int(f.get("index", "0")))
                              for f in frames if f.get("name"))))
    return result


def deletion_span(source, span):
    start, end = span.start(), span.end()
    line_start = source.rfind("\n", 0, start) + 1
    line_end = source.find("\n", end)
    if line_end != -1 and not source[line_start:start].strip() and not source[end:line_end].strip():
        return line_start, line_end + 1, ""
    return start, end, ""


def removable_layer(root, layer, targets):
    if layer is None or any("parentLayerIndex" in n.attrib for n in root.iter(A.Q + "DOMLayer")):
        return False
    elements = layer.findall(".//x:elements/*", A.NS)
    if not elements or any(e not in targets for e in elements):
        return False
    for frame in layer.iter(A.Q + "DOMFrame"):
        if any(k in frame.attrib for k in ("name", "labelType", "soundName", "tweenType")):
            return False
        if frame.find("x:Actionscript", A.NS) is not None:
            return False
    own_end = max((int(f.get("index", "0")) + int(f.get("duration", "1"))
                   for f in layer.findall("x:frames/x:DOMFrame", A.NS)), default=0)
    sibling_end = max((int(f.get("index", "0")) + int(f.get("duration", "1"))
                       for sibling in layer.getparent() if sibling is not layer
                       for f in sibling.findall("x:frames/x:DOMFrame", A.NS)), default=0)
    if own_end > sibling_end:
        return False  # Keep its empty frame span so the timeline cannot shrink.
    return True


def mutate_xml(raw, rows, definitions, rules):
    source = raw.decode("utf-8-sig")
    bom = raw.startswith(b"\xef\xbb\xbf")
    root = A.parse(raw)
    before_timeline = timeline_contract(root)
    instances = list(root.iter(A.Q + "DOMSymbolInstance"))
    spans = list(INSTANCE.finditer(source))
    layers = list(root.iter(A.Q + "DOMLayer"))
    layer_spans = list(LAYER.finditer(source))
    if len(spans) != len(instances) or len(layers) != len(layer_spans):
        raise ValueError("Raw XML/DOM span mismatch; no mutation performed")
    changes = []
    deletions = set()
    replacements = []
    for row in rows:
        node = instances[row["instance_index"]]
        texts = node.findall("x:Actionscript/x:script", A.NS)
        script = "\n".join(s.text or "" for s in texts)
        if A.sha(script.encode()) != row["script_sha256"] or node.get("libraryItemName") != row["reference_symbol"]:
            raise ValueError("Inventory is stale for " + row["member"])
        rule = rules.get(script_key(script))
        if rule is None or rule["action"] == "retain":
            continue
        record = {k: v for k, v in row.items() if k != "script"}
        record.update(category=rule["category"], action=rule["action"], reason=rule["reason"])
        if rule["action"] == "remove_instance":
            record["transparent_definition_closure"] = transparent_definition(row["reference_symbol"], definitions)
            deletions.add(node)
        elif rule["action"] == "retain_self_hit":
            if len(texts) != 1:
                raise ValueError("Mixed Button has multiple script nodes")
            span = spans[row["instance_index"]]
            raw_node = span[0]
            matches = list(CDATA.finditer(raw_node))
            if len(matches) != 1:
                raise ValueError("Mixed Button script representation needs review")
            hit = matches[0]
            line_end = "\r\n" if "\r\n" in hit[2] else "\n"
            replacement = rule["after_script"].replace("\n", line_end)
            raw_node = raw_node[:hit.start(2)] + replacement + raw_node[hit.end(2):]
            replacements.append((span.start(), span.end(), raw_node))
            texts[0].text = E.CDATA(rule["after_script"])
            record["after_script_sha256"] = A.sha(rule["after_script"].encode())
        else:
            raise ValueError("Unknown reviewed action")
        changes.append(record)
    removed_layers = set()
    for node in deletions:
        layer = A.nearest(node, "DOMLayer")
        if removable_layer(root, layer, deletions):
            removed_layers.add(layer)
    for layer in removed_layers:
        span = layer_spans[layers.index(layer)]
        replacements.append(deletion_span(source, span))
    for node in deletions:
        layer = A.nearest(node, "DOMLayer")
        if layer not in removed_layers:
            span = spans[instances.index(node)]
            replacements.append(deletion_span(source, span))
            node.getparent().remove(node)
    for layer in removed_layers:
        layer.getparent().remove(layer)
    for change in changes:
        if change["action"] == "remove_instance":
            original_layer = next((n for n in layers if n.get("name") == change["layer"]), None)
            change["exclusive_layer_removed"] = original_layer in removed_layers
    previous_end = len(source)
    for start, end, replacement in sorted(replacements, reverse=True):
        if end > previous_end:
            raise ValueError("Overlapping XML mutation spans")
        source = source[:start] + replacement + source[end:]
        previous_end = start
    candidate = (b"\xef\xbb\xbf" if bom else b"") + source.encode("utf-8")
    if normalized_xml(A.parse(candidate)) != normalized_xml(root):
        raise ValueError("Non-target XML structure changed")
    if timeline_contract(root) != before_timeline:
        raise ValueError("Timeline duration/action labels changed; retain the empty layer")
    return candidate, changes


def mutate_frame_scripts(raw, rows, rules):
    if not rows:
        return raw, []
    source = raw.decode("utf-8-sig")
    root = A.parse(raw)
    nodes = list(root.iter(A.Q + "script"))
    spans = list(CDATA.finditer(source))
    if len(nodes) != len(spans):
        raise ValueError("Frame script representation requires manual review")
    replacements, changes = [], []
    for row in rows:
        node = nodes[row["script_index"]]
        before = node.text or ""
        if A.sha(before.encode()) != row["script_sha256"]:
            raise ValueError("Stale frame script inventory")
        rule = rules[row["script_sha256"]]
        if before != rule["before_script"]:
            raise ValueError("Frame rule before text mismatch")
        span = spans[row["script_index"]]
        line_end = "\r\n" if "\r\n" in span[2] else "\n"
        replacements.append((span.start(2), span.end(2), rule["after_script"].replace("\n", line_end)))
        node.text = E.CDATA(rule["after_script"])
        record = {k: v for k, v in row.items() if k != "script"}
        record.update(category="B", action="retire_frame_full_mouse", reason=rule["reason"],
                      behavior_kind=rule["kind"], after_script_sha256=rule["after_sha256"],
                      reference_symbol=None, owner_linkage="")
        changes.append(record)
    for start, end, replacement in sorted(replacements, reverse=True):
        source = source[:start] + replacement + source[end:]
    candidate = (b"\xef\xbb\xbf" if raw.startswith(b"\xef\xbb\xbf") else b"") + source.encode("utf-8")
    if normalized_xml(A.parse(candidate)) != normalized_xml(root):
        raise ValueError("Frame script edit changed unrelated XML")
    if timeline_contract(A.parse(raw)) != timeline_contract(root):
        raise ValueError("Frame edit changed timeline contracts")
    return candidate, changes


def execute(repo, inventory, rules, apply=False, verify_base=None):
    if apply and verify_base:
        raise ValueError("Verification cannot write sources")
    baseline_changes = set()
    if verify_base:
        baseline_changes = {p.decode() for p in subprocess.check_output(
            ["git", "-C", str(repo), "diff", "--name-only", "-z", verify_base]).split(b"\0") if p}
    def read_source(path):
        if path in baseline_changes:
            return subprocess.check_output(["git", "-C", str(repo), "show", verify_base + ":" + path])
        return (repo / path).read_bytes()
    scope_file = HERE / "inventories/retained-projects.json"
    retained = json.loads(scope_file.read_text(encoding="utf-8"))["projects"] if scope_file.exists() else {}
    consumers_file = HERE / "retained-button-consumers.json"
    retained_consumers = {(r["project"], r["member"], r["instance_index"], r["script_sha256"])
                          for r in json.loads(consumers_file.read_text(encoding="utf-8"))["consumers"]} if consumers_file.exists() else set()
    frame_file = HERE / "as2_frame_scripts.json"
    frame_rules = {r["before_sha256"]: r for r in json.loads(frame_file.read_text(encoding="utf-8"))["rules"]} if frame_file.exists() else {}
    for row in inventory["buttons"]:
        if (row["project"].startswith("flashswf/") and A.source_scope(row["project"])[0] != "nonproduction"
                and row["project"] not in retained and any(t in row["legacy_markers"] for t in A.LEGACY[:-1])
                and script_key(row["script"]) not in rules
                and (row["project"], row["member"], row["instance_index"], row["script_sha256"]) not in retained_consumers):
            raise ValueError("Unreviewed legacy Button behavior; no sources written: " + row["project"] + "::" + row["member"])
    candidates = [b for b in inventory["buttons"]
                  if b["project"].startswith("flashswf/") and b["legacy_markers"] and
                  A.source_scope(b["project"])[0] != "nonproduction" and
                  b["project"] not in retained and
                  script_key(b["script"]) in rules and rules[script_key(b["script"])]["action"] != "retain"]
    frame_candidates = [s for s in inventory["legacy_nonbutton_scripts"]
                        if s["project"].startswith("flashswf/") and
                        A.source_scope(s["project"])[0] != "nonproduction" and
                        s["project"] not in retained and s["script_sha256"] in frame_rules]
    by_project = collections.defaultdict(list)
    for row in candidates + frame_candidates:
        by_project[row["project"]].append(row)
    pending, files = {}, []
    tracked_paths = A.tracked(repo)
    for project, rows in sorted(by_project.items()):
        is_fla = project.lower().endswith(".fla")
        if is_fla:
            original_archive = read_source(project)
            members, _ = A.local_zip_members(original_archive)
        else:
            prefix = project + "/"
            members = {p[len(prefix):]: read_source(p) for p in tracked_paths
                       if p.startswith(prefix) and p.endswith(".xml") and
                       p[len(prefix):].startswith("LIBRARY/")}
        definitions = {}
        for member, data in members.items():
            if member.startswith("LIBRARY/") and member.endswith(".xml"):
                element = A.parse(data)
                if element.tag == A.Q + "DOMSymbolItem":
                    definitions[element.get("name")] = element
        by_member = collections.defaultdict(list)
        for row in rows:
            by_member[row["member"]].append(row)
        updates, changes = {}, []
        for member, member_rows in sorted(by_member.items()):
            original = members[member]
            frame_rows = [r for r in member_rows if "script_index" in r]
            button_rows = [r for r in member_rows if "instance_index" in r]
            candidate, records = mutate_frame_scripts(original, frame_rows, frame_rules)
            if button_rows:
                candidate, button_changes = mutate_xml(candidate, button_rows, definitions, rules)
                records.extend(button_changes)
            if candidate != original:
                if is_fla:
                    updates[member] = candidate
                    changes.extend(records)
                else:
                    path = project + "/" + member
                    pending[path] = (original, candidate)
                    files.append({"path": path, "project": project, "format": "XFL",
                                  "before_sha256": A.sha(original), "after_sha256": A.sha(candidate),
                                  "changes": records, "non_target_structure_equivalent": True})
        if updates:
            candidate, preservation = fla_zip.patch_members(original_archive, updates)
            pending[project] = (original_archive, candidate)
            files.append({"path": project, "project": project, "format": "FLA",
                          "before_sha256": A.sha(original_archive), "after_sha256": A.sha(candidate),
                          "changes": changes, "archive_preservation": preservation,
                          "non_target_structure_equivalent": True})
    # Validate every source before the first write, then compare again per write.
    for path, (before, after) in pending.items():
        expected = after if verify_base else before
        if (repo / path).read_bytes() != expected:
            raise ValueError(("Candidate does not equal frozen-source replay: " if verify_base else
                              "Source changed concurrently: ") + path)
    if apply:
        for path, (before, after) in pending.items():
            target = repo / path
            if target.read_bytes() != before:
                raise ValueError("Source changed concurrently: " + path)
            target.write_bytes(after)
    return {"schema": "cfn438.asset-mutations.v1", "applied": apply,
            "verified_against_base": verify_base, "files": files,
            "retained_projects": retained,
            "counts": {"files": len(files), "xfl_xml": sum(f["format"] == "XFL" for f in files),
                       "fla": sum(f["format"] == "FLA" for f in files),
                       "buttons_removed": sum(c["action"] == "remove_instance" for f in files for c in f["changes"]),
                       "mixed_buttons_split": sum(c["action"] == "retain_self_hit" for f in files for c in f["changes"]),
                       "frame_scripts_retired": sum(c["action"] == "retire_frame_full_mouse" for f in files for c in f["changes"])}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, default=HERE.parents[1])
    parser.add_argument("--inventory", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--verify-base", help="Read original changed files from this Git commit and verify exact candidate bytes without writing")
    args = parser.parse_args()
    inventory_text = gzip.decompress(args.inventory.read_bytes()).decode("utf-8") if args.inventory.suffix == ".gz" else args.inventory.read_text(encoding="utf-8")
    result = execute(args.repo, json.loads(inventory_text),
                     reviewed_rules(), args.apply, args.verify_base)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(result["counts"]))


if __name__ == "__main__":
    main()
