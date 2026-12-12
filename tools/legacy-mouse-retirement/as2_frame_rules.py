#!/usr/bin/env python3
"""Build reviewed, exact-text #438 frame-script changes. Never writes an asset.

The allowlist is manual review of 15 frozen source bodies, not a generic keyword
rewrite. Asset surgery consumes this manifest and preserves ZIP/XML structure.
"""
import argparse
import collections
import hashlib
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[2]
BASELINE = "45dab34440d34a7e6b3aebd7f4ba86cc2d1d35d1"
REVIEWED = {
    "c2b0187e642662c38aec09370810cd35efcb31051c78ce4a1179ef018fa83e35": "cowboy",
    "82a9c323bf4c5892d6750a19a805d976fddfa22771959c6d55a30e2741a5070b": "door",
    "77623161833f5de874258aa1fbc7cdd5f656a05b1e1b3f436e82648f10872048": "walking",
    "ec29a69c18369713cb1caef827f13b3c8e72babfa19aba1bd0f179718df9b531": "walking",
    "97fcc86be6ba6886284369a0c339b0e131bf722212bf763100c346f9de0d4c9b": "walking",
    "5ecd607a9ba6cec2b518fc2170592c90fb34fbb5413da5f23e92663f75181b09": "walking",
    "0057387331e603e2c185fb36b96789139b617b8bb6dff98237d18deaf6aa239c": "walking",
    "a987c2de7ae68c5731eebed0345bca18211716fe3623540d0cce6a3a820f906f": "walking",
    "f663f04260fdd650c5cca7a0c5a76d28b33f167ba565ad3fdd0f72ac705b8706": "walking",
    "17ad31c1895550ba51e1453ed2b102c5d40aba91bbb26a3e261fd15c73fadf5e": "walking",
    "8e4597c24f914c5435bca8fd6acf0bbd1ac91f949f08660f38ae77e0b064a4b9": "combo",
    "fec07e201e157db40462f2422e455679aa9590baaf07c325918be6e3b919cb6c": "walking",
    "11c29c8cf6427695b708ea89f0413cb2568fed709eac58048e90896b1ca81976": "walking",
    "ac8674e4914367eb42b7f5cf3361b58b714018abfb781b3508aeacf96d9e07e5": "walking",
    "e14f43c4c3f8ba6d91fc26765c459c113233e549b9c26ed598c2bab96951f641": "door",
}
REASONS = {
    "cowboy": "Remove obsolete mode veto; preserve pause, controlled-unit and full-auto authority.",
    "walking": "Remove mouse-directed movement and obsolete keyboard veto; preserve AI, pause, attacks and networking.",
    "door": "Remove legacy click/hover admission and mode veto; preserve key mapping, geometry, HP and transition effects.",
    "combo": "Remove mouse double-click running; preserve ordinary-keyboard click history interruption and passive-input exclusion.",
}


def digest(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def block_end(text, opening):
    token = re.compile(r'"(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'|//[^\n]*|/\*[\s\S]*?\*/|[{}]')
    depth = 0
    for match in token.finditer(text, opening):
        if match.group() == "{":
            depth += 1
        elif match.group() == "}":
            depth -= 1
            if depth == 0:
                return match.end()
    raise ValueError("Unclosed reviewed script block")


def drop_block(text, pattern):
    match = re.search(pattern, text, re.M)
    if not match:
        raise ValueError("Reviewed block missing: " + pattern)
    opening = text.index("{", match.end())
    end = block_end(text, opening)
    # Whole-line deletion preserves surrounding authored whitespace.
    while end < len(text) and text[end] in " \t;":
        end += 1
    if end < len(text) and text[end] == "\n":
        end += 1
    return text[:match.start()] + text[end:]


def transform(before, kind):
    text = before
    if kind == "combo":
        old = 'if((_root.cf7R1PassiveInput == "1" || _root.GameInput.passiveActive === true) && _root.全鼠标控制 !== true) return;'
        new = 'if(_root.cf7R1PassiveInput == "1" || _root.GameInput.passiveActive === true) return;'
        if text.count(old) != 1:
            raise ValueError("Mixed click-history entry drift")
        text = text.replace(old, new)
        text = drop_block(text, r"^[ \t]*if\(_root\.全鼠标控制 == true\)")
        old = 'else if(_root.cf7R1PassiveInput != "1" && _root.GameInput.passiveActive !== true)'
        if text.count(old) != 1:
            raise ValueError("Keyboard combo authority drift")
        text = text.replace(old, old[len("else "):])
    else:
        text = re.sub(r"[ \t]+and[ \t]+_root\.全鼠标控制[ \t]*==[ \t]*false", "", text)
        text = text.replace(" and !_root.全鼠标控制", "")
        text = text.replace(" || _root.全鼠标控制", "")
        positive = r"^[ \t]*if[ \t]*\([^\n]*_root\.全鼠标控制[^\n]*\)"
        while re.search(positive, text, re.M):
            text = drop_block(text, positive)
        if kind == "door":
            for event in ("onMouseDown", "onMouseUp"):
                pattern = r"^[ \t]*this\." + event + r"[ \t]*=[ \t]*function\(\)"
                if re.search(pattern, text, re.M):
                    text = drop_block(text, pattern)
    if "全鼠标控制" in text or text == before:
        raise ValueError("Reviewed transformation did not retire every obsolete mode reference")
    return text


def build(inventories):
    rules = {}
    for inventory in inventories:
        data = json.loads(inventory.read_text(encoding="utf-8"))
        for row in data["legacy_nonbutton_scripts"]:
            before = row["script"]
            if "全鼠标控制" not in before:
                continue
            source_hash = digest(before)
            kind = REVIEWED.get(source_hash)
            if kind is None:
                raise ValueError("Unreviewed full-mouse frame script: " + row["project"] + " :: " + row["member"])
            if source_hash not in rules:
                after = transform(before, kind)
                rules[source_hash] = {
                    "before_sha256": source_hash, "after_sha256": digest(after),
                    "kind": kind, "before_script": before, "after_script": after,
                    "reason": REASONS[kind], "locations": [],
                }
            location = {key: row[key] for key in
                        ("project", "format", "member", "owner_symbol", "script_index",
                         "layer", "frame_index", "frame_duration", "scope", "exported_consumers")}
            if location not in rules[source_hash]["locations"]:
                rules[source_hash]["locations"].append(location)
    return {
        "schema": "cf7.438.reviewed-frame-scripts.v1", "baseline": BASELINE,
        "boundary": "Exact reviewed source transformations; native AVM1 and asset publication remain separate gates.",
        "unique_scripts": len(rules),
        "script_occurrences": sum(len(rule["locations"]) for rule in rules.values()),
        "rules": sorted(rules.values(), key=lambda rule: rule["before_sha256"]),
    }


def verify_candidate(manifest):
    # Read exactly the authored candidate, including Flash's historical UTF-8
    # ZIP names whose general-purpose ZIP decoder may interpret as CP437.
    from asset_inventory import local_zip_members, parse, Q
    grouped = collections.defaultdict(list)
    for rule in manifest["rules"]:
        for location in rule["locations"]:
            grouped[(location["project"], location["format"], location["member"])].append(rule)
    cache = {}
    evidence = []
    for (project, format_name, member), rules in sorted(grouped.items()):
        if format_name == "FLA":
            if project not in cache:
                cache[project] = local_zip_members((ROOT / project).read_bytes())[0]
            raw = cache[project][member]
        else:
            raw = (ROOT / project / member).read_bytes()
        bodies = [node.text or "" for node in parse(raw).iter(Q + "script")]
        counts = collections.Counter(bodies)
        expected = collections.Counter(rule["after_script"] for rule in rules)
        for before in {rule["before_script"] for rule in rules}:
            if before in counts:
                raise ValueError("Frozen old script remains: " + project + " :: " + member)
        for after, count in expected.items():
            if counts[after] < count:
                raise ValueError("Reviewed candidate script missing: " + project + " :: " + member)
        evidence.append({
            "project": project, "member": member, "verified_occurrences": len(rules),
            "member_sha256": hashlib.sha256(raw).hexdigest(),
        })
    return {
        "schema": "cf7.438.frame-candidate-identity.v1", "evidenceTier": "candidate-source-identity",
        "members": len(evidence), "verified_occurrences": sum(x["verified_occurrences"] for x in evidence),
        "results": evidence,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--inventory", type=Path, action="append")
    parser.add_argument("--output", type=Path, default=Path(__file__).with_name("as2_frame_scripts.json"))
    parser.add_argument("--verify-candidate", action="store_true")
    parser.add_argument("--evidence", type=Path)
    args = parser.parse_args()
    if args.verify_candidate:
        report = verify_candidate(json.loads(args.output.read_text(encoding="utf-8")))
        if args.evidence:
            args.evidence.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(json.dumps({key: value for key, value in report.items() if key != "results"}, ensure_ascii=False))
    else:
        if not args.inventory:
            parser.error("--inventory is required to build rules")
        report = build(args.inventory)
        args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(json.dumps({key: value for key, value in report.items() if key != "rules"}, ensure_ascii=False))


if __name__ == "__main__":
    main()
