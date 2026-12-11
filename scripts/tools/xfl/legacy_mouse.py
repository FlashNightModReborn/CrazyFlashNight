"""Opt-in build-time check for the retired combat Button behaviours (#438).

This is deliberately not an all-script keyword gate. Only native Button
placements are inspected, including placements whose type is inherited from
their library definition. A finding requires review; this module never edits
an asset and never disables a runtime object.
"""
import re

N = "{http://ns.adobe.com/xfl/2008/}"
RETIRED_NAMES = ("全鼠标控制", "查看详细菜单", "修改详细菜单", "查看用户ID",
                 "菜单MC对应名", "手型攻击")
COMMENTS = re.compile(r'''("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|//[^\r\n]*|/\*[\s\S]*?\*/''')
TOKENS = re.compile(r'''"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[\w$]+|[^\s]''')
MOUSE_EVENTS = {"press", "release", "releaseOutside", "rollOver", "rollOut", "dragOver", "dragOut"}


def code_without_comments(text):
    return COMMENTS.sub(lambda match: match.group(1) or " ", text)


def retired_accesses(script):
    """Read the small AS2 event/property syntax without matching log strings."""
    tokens = TOKENS.findall(code_without_comments(script))
    has_mouse_event = False
    names = set()
    for i, token in enumerate(tokens):
        if token == "on" and tokens[i + 1:i + 2] == ["("]:
            end = i + 2
            while end < len(tokens) and tokens[end] != ")":
                if tokens[end] in MOUSE_EVENTS:
                    has_mouse_event = True
                end += 1
        if token == "." and i + 1 < len(tokens) and tokens[i + 1] in RETIRED_NAMES:
            names.add(tokens[i + 1])
        if token == "[" and i + 2 < len(tokens) and tokens[i + 2] == "]":
            value = tokens[i + 1]
            if value[:1] in ("'", '"') and value[1:-1] in RETIRED_NAMES:
                names.add(value[1:-1])
        # The old cursor is a timeline label, not an identically named property.
        if token in ("gotoAndStop", "gotoAndPlay") and i > 0 and tokens[i - 1] == ".":
            if tokens[i + 1:i + 2] == ["("] and i + 3 < len(tokens):
                value = tokens[i + 2]
                if value in ('"手型攻击"', "'手型攻击'") and tokens[i + 3] == ")":
                    names.add("手型攻击")
    return [name for name in RETIRED_NAMES if name in names] if has_mouse_event else []


def findings(root, symbol_types):
    """Return placement-level findings; symbol_types maps library name to type.

    A Button declaration at either placement or definition is examined. Missing
    types inherit the library definition. Retained self-hit,
    NPC, recruit, door, box and collision-only placements have no retired name
    and therefore pass. Mixed behaviour is reported rather than auto-deleted.
    """
    rows = []
    for inst in root.iter(N + "DOMSymbolInstance"):
        ref = inst.get("libraryItemName", "")
        if inst.get("symbolType") != "button" and symbol_types.get(ref) != "button":
            continue
        script = "\n".join(node.text or "" for node in
                           inst.findall(N + "Actionscript/" + N + "script"))
        matched = retired_accesses(script)
        if matched:
            rows.append({"symbol": root.get("name", "DOMDocument"),
                         "reference": ref, "instance": inst.get("name", ""),
                         "retired_names": matched})
    return rows


def assert_clean(root, symbol_types, source):
    rows = findings(root, symbol_types)
    if rows:
        detail = "; ".join(row["reference"] + ": " + ",".join(row["retired_names"])
                           for row in rows)
        raise ValueError("Retired native mouse Button requires review in " + str(source) + ": " + detail)
