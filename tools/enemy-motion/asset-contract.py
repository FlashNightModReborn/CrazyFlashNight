#!/usr/bin/env python3
"""CFN-521 narrow XFL contract: unchanged art/timing/combat scripts plus 11 wires.

Reads frozen Git bytes and current source. No Flash execution, no source mutation.
Uses the existing swf-audit lexer rather than a second AS2 tokenizer.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
from lxml import etree

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "tools/swf-audit"))
from camera_write_scan import tokens

PREFIX = "_global.org.flashNight.arki.spatial.move.GroundTargetMotion."
BEGIN = PREFIX + "beginEnemyAction(this);"
END = PREFIX + "endEnemyAction(this,enemyMotionOwner);"
FOLLOW = PREFIX + "followEnemyAxes(this,160,enemyMotionOwner,%d);"
CDATA = re.compile(rb"<!\[CDATA\[[\s\S]*?\]\]>")


def digest(data):
    return hashlib.sha256(data).hexdigest()


def norm(code):
    return [x[0] for x in tokens(code)]


def remove_function(code, name):
    ts = tokens(code)
    for i, item in enumerate(ts[:-1]):
        if item[0] == "function" and ts[i + 1][0] == name:
            j = i + 2
            while j < len(ts) and ts[j][0] != "{":
                j += 1
            depth = 0
            for k in range(j, len(ts)):
                if ts[k][0] == "{":
                    depth += 1
                elif ts[k][0] == "}":
                    depth -= 1
                    if depth == 0:
                        return code[:item[1]] + code[ts[k][2]:]
            raise AssertionError("unterminated retired wrapper")
    raise AssertionError("expected retired wrapper missing")


def scripts(data):
    root = etree.fromstring(data)
    out = []
    for node in root.iter():
        if etree.QName(node).localname != "script":
            continue
        frame = next(x for x in node.iterancestors() if etree.QName(x).localname == "DOMFrame")
        out.append((int(frame.get("index", "0")), node.text or ""))
    return out


def check_asset(before, after, spec):
    # Only the movement hook changes parent (instance -> same DOMFrame).
    def visual(data, migrated):
        def strip(block):
            text = block[0]
            needle = b"followEnemyAxes(" if migrated else "移动距离 = Math.abs".encode()
            return b"" if needle in text else b"\n<Actionscript/>"
        return re.sub(rb"\n +<Actionscript>\s*<script><!\[CDATA\[[\s\S]*?\]\]></script>\s*</Actionscript>", strip, data)
    assert visual(before, False) == visual(after, True), "art/frame/label or unrelated script placement changed"
    for node in etree.fromstring(after).iter():
        if etree.QName(node).localname == "script" and "followEnemyAxes(" in (node.text or ""):
            assert etree.QName(node.getparent().getparent()).localname == "DOMFrame", "deferred child call"
    old_scripts, new_scripts = scripts(before), scripts(after)
    assert len(old_scripts) == len(new_scripts), "script placement count changed"
    moved, begins, exits, unchanged = [], 0, 0, 0
    for (old_frame, old), (new_frame, new) in zip(old_scripts, new_scripts):
        assert old_frame == new_frame, "script moved to another frame"
        if old == new:
            unchanged += 1
            continue
        if "移动距离 = Math.abs" in old and "_parent._parent.Z轴坐标 =" in old:
            assert old_frame in spec["frames0"], "unexpected legacy movement placement"
            assert norm(new) == norm(FOLLOW % (old_frame + 1)), "follow wire changed attack spacing, event or owner"
            moved.append(old_frame)
            continue
        if BEGIN in new:
            assert old_frame == 0 and new.count(BEGIN) == 1, "begin must occur once at action entry"
            begins += 1
            name = Path(spec["path"]).stem
            if name in ("Symbol 2300", "Symbol 2332"):
                old = remove_function(old, "攻击时移动")
            elif name == "兽王格挡反击":
                old = old.replace("攻击时移动 = _root.敌人二级函数.攻击时移动;", "")
            new = new.replace(BEGIN, "")
        if END in new:
            assert new.count(END) == 1, "duplicate action retirement"
            # Cleanup must precede the unchanged completion call, including guarded exits.
            assert new.index(END) < new.index("_parent.动画完毕();"), "owner retired after a state-changing exit"
            exits += 1
            new = new.replace(END, "")
        assert norm(old) == norm(new), "unapproved combat/lifecycle script change at frame " + str(old_frame)
    assert sorted(moved) == sorted(spec["frames0"]), "missing or duplicated follow placement"
    assert begins == spec["begin_count"] and exits == spec["exit_count"], "action entry/exit coverage mismatch"
    return {"path": spec["path"], "status": "PASS", "follow_frames0": sorted(moved),
            "begin_count": begins, "exit_count": exits, "unchanged_script_blocks": unchanged,
            "before_sha256": digest(before), "after_sha256": digest(after),
            "art_and_frame_bytes": "IDENTICAL_EXCEPT_MOTION_SCRIPT_PARENT", "entry": "DOMFrame"}


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--repo", type=Path, default=REPO)
    ap.add_argument("--output", type=Path, required=True)
    ap.add_argument("--self-test", action="store_true")
    args = ap.parse_args()
    repo = args.repo.resolve()
    manifest = json.loads((repo / "docs/reports/CFN-521/P0_MANIFEST.json").read_text(encoding="utf-8"))
    result = {"schema": "cfn521-asset-contract-v1", "baseline": manifest["baseline"],
              "scope": "FROZEN_VS_CANDIDATE_XFL_SOURCE_ONLY", "assets": [], "negative_controls": [],
              "native": "NOT_RUN"}
    first = None
    for spec in manifest["assets"]:
        before = subprocess.check_output(["git", "show", manifest["baseline"] + ":" + spec["path"]], cwd=repo)
        after = (repo / spec["path"]).read_bytes()
        assert digest(before) == spec["source_before_sha256"], "frozen identity mismatch"
        assert digest(after) == spec["source_after_sha256"], "candidate identity mismatch; review manifest explicitly"
        result["assets"].append(check_asset(before, after, spec))
        if first is None:
            first = before, after, spec
    if args.self_test:
        ordinary = next(a for a in manifest["assets"] if a["path"].endswith("Symbol 1945.xml"))
        initial = subprocess.check_output(["git","show",manifest["baseline"]+":"+ordinary["path"]],cwd=repo)
        broken = (repo / ordinary["path"]).read_bytes().replace("Z轴追踪移动 = _root.敌人二级函数.Z轴追踪移动;".encode(), b"")
        try:
            check_asset(initial,broken,ordinary)
        except AssertionError:
            result["negative_controls"].append({"name":"missing-live-z-binding","status":"DETECTED"})
        else:
            raise AssertionError("missing enterFrame dependency escaped review")
        before, after, spec = first
        mutations = {
            "timeline-frame": after.replace(b'index="7"', b'index="8"', 1),
            "follow-spacing": after.replace(b'followEnemyAxes(this,160,', b'followEnemyAxes(this,159,', 1),
            "wrong-action-frame": after.replace(b'EnemyAxes(this,160,enemyMotionOwner,8)', b'EnemyAxes(this,160,enemyMotionOwner,9)', 1),
            "attack-completion": after.replace("_parent.动画完毕();".encode(), "_parent.无敌=true;_parent.动画完毕();".encode(), 1),
            "action-retirement": after.replace(END.encode(), b"", 1),
        }
        for name, mutated in mutations.items():
            assert mutated != after, "mutation did not reach source: " + name
            rejected = False
            try:
                check_asset(before, mutated, spec)
            except AssertionError:
                rejected = True
            assert rejected, "contract missed mutation: " + name
            result["negative_controls"].append({"name": name, "status": "DETECTED"})
    result["status"] = "PASS"
    result["follow_placements"] = sum(len(x["follow_frames0"]) for x in result["assets"])
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"status": result["status"], "assets": len(result["assets"]),
                      "follow_placements": result["follow_placements"],
                      "negative_controls": len(result["negative_controls"])}))


if __name__ == "__main__":
    main()
