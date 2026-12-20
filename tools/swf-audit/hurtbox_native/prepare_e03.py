#!/usr/bin/env python3
"""Build explicit E03 observation overlays only; never apply, compile or run them."""
from __future__ import annotations
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import xml.etree.ElementTree as ET

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
BASE = "scripts/类定义/org/flashNight/"
UNIT_SOURCE = {"敌人-方舟兽王虎": "things5", "敌人-方舟兽王": "things5", "敌人-军阀将军": "things3"}


def build(repo: Path, run_id: str, slot: str, variant: str, case_id: str, commit: str,
          port: int, unit_type: str = "敌人-方舟兽王虎") -> dict[str, bytes]:
    if not re.fullmatch(r"[A-Za-z0-9-]{1,58}", run_id):
        raise ValueError("invalid run ID")
    if not re.fullmatch(r"cf7_agent_[A-Za-z0-9_]{1,60}", slot):
        raise ValueError("an explicit cf7_agent_* isolated slot is required")
    plan = json.loads((HERE / "live-plan.json").read_text(encoding="utf-8"))
    if variant not in plan["variants"] or case_id not in {r["id"] for r in plan["cases"]}:
        raise ValueError("variant/case is not in the declared live plan")
    if not re.fullmatch(r"[0-9a-f]{40}", commit) or not 1024 <= port <= 65535:
        raise ValueError("full Git commit and localhost port are required")
    if unit_type not in UNIT_SOURCE:
        raise ValueError("this adapter only selects the declared tiger and legal-rotation controls")
    if (case_id == "legal-thrown-negative-control") != (unit_type != "敌人-方舟兽王虎"):
        raise ValueError("the legal control case requires its actual normal-warlord/warlord-general unit")
    case_ids = [case_id]
    if unit_type == "敌人-方舟兽王虎":
        case_ids += [r["id"] for r in plan["cases"] if r["id"] != case_id]
    windows = [{"run_id": run_id + "-w" + str(i + 1), "case_id": case,
                "port": port + i, "unit_type": ("敌人-方舟兽王" if case == "legal-thrown-negative-control" else unit_type)}
               for i, case in enumerate(case_ids)]
    if windows[-1]["port"] > 65535:
        raise ValueError("window collector ports exceed 65535")
    if unit_type != "敌人-方舟兽王虎":
        windows[0]["unit_type"] = unit_type
    unit_rows = json.loads((repo / "data/units/units.json").read_text(encoding="utf-8-sig"))
    matches = [{k: row.get(k) for k in ("id", "name", "spritename")} for row in unit_rows if row.get("spritename") == unit_type]
    if not matches:
        raise ValueError("unit type has no actual units.json source identity")
    texts, originals, hooks = {}, {}, []

    def read(relative):
        raw = (repo / relative).read_bytes()
        originals[relative] = raw
        texts[relative] = raw.decode("utf-8-sig").replace("\r\n", "\n")
        return texts[relative]

    def replace(relative, old, new, label, expected=1):
        current = texts[relative]
        count = current.count(old)
        if count != expected:
            raise ValueError(f"source anchor drift: {relative} / {label}: {count} != {expected}")
        original = originals[relative].decode("utf-8-sig").replace("\r\n", "\n")
        hooks.append({"path": relative, "hook": label, "matches": count,
                      "source_anchor": old, "source_line": original[:original.index(old)].count("\n") + 1})
        texts[relative] = current.replace(old, new)

    agent = "scripts/通信/通信_aka_Agent联动.as"
    read(agent)
    adapter = (HERE / "E03Adapter.as").read_text(encoding="utf-8-sig")
    values = {"RUN_ID": run_id, "SLOT": slot, "VARIANT": variant, "CASE_ID": case_id,
              "SOURCE_COMMIT": commit, "UNIT_TYPE": unit_type, "PORT": str(port)}
    for key, value in values.items():
        adapter = adapter.replace("__" + key + "__", value)
    # AS2 object literals use identifiers as keys. Values are bounded by the plan.
    adapter = adapter.replace("__WINDOWS_JSON__", "[" + ",".join(
        "{" + ",".join(k + ":" + json.dumps(v, ensure_ascii=False) for k, v in row.items()) + "}"
        for row in windows) + "]")
    texts[agent] += "\n// CFN514 DISPOSABLE OBSERVATION OVERLAY BEGIN\n" + (HERE / "LiveProbe.as").read_text(encoding="utf-8-sig") + "\n" + adapter
    hooks.append({"path": agent, "hook": "explicit-test-bootstrap", "matches": 1})

    service = BASE + "neur/Server/AgentHarnessService.as"
    read(service)
    anchor = "        var gw:MovieClip = _root.gameworld;"
    replace(service, anchor, anchor + '\n        if (_root.cfn514E03 != undefined) _root.cfn514E03.discover(gw);', "existing-world-snapshot-arm")

    collider = BASE + "arki/bullet/BulletComponent/Collider/AABBCollider.as"
    read(collider)
    anchor = "    public function updateFromUnitArea(unit:MovieClip):Void {"
    replace(collider, anchor, anchor + '\n        if (_root.cfn514E03 != undefined) _root.cfn514E03.refresh(unit, "before-cache-update");', "native-getRect-before")
    anchor = "        this.top    = unitRect.yMin;\n        this.bottom = unitRect.yMax;"
    replace(collider, anchor, anchor + '\n        if (_root.cfn514E03 != undefined) _root.cfn514E03.refresh(unit, "after-cache-update");', "native-cache-assignment-after")

    queue = BASE + "arki/bullet/BulletComponent/Queue/BulletQueueProcessor.as"
    read(queue)
    anchor = "            unitLeftKeys = cache.leftValues;            // 目标左边界数组（用于碰撞窗口判断）"
    replace(queue, anchor, anchor + '\n            if (_root.cfn514E03 != undefined) _root.cfn514E03.queue(unitMap, unitLeftKeys, unitRightKeys);', "queue-cache-ready-even-if-sweep-rejects-target")
    anchor = "                        hitTarget = unitMap[unitIndex];  // 只读取目标，延迟写入"
    replace(queue, anchor, anchor + '\n                        if (_root.cfn514E03 != undefined) _root.cfn514E03.hit(hitTarget, "before-hit-test", bullet, shooter, undefined, undefined, undefined);', "ordinary-sweep-before-filter-Z-and-AABB")
    # Attach the observation to the existing branch. No second collision call or cache refresh.
    for label, token, watched, args in (
        ("projectile-scan", "                unitScanRight = shotCoverage != null && !noUnitContact ? shotCoverage.right : Rb;",
         "undefined", "undefined, undefined, Lb, unitScanRight, undefined"),
        ("reject-window", "                    if (startIndex >= len || effectiveRb < unitLeftKeys[startIndex]) {",
         "undefined", "undefined, undefined, queryLeft, unitScanRight, startIndex"),
        ("reject-marker", "                                && (!filterArmed || hitTarget.目标标记 !== filterMarker)) {",
         "hitTarget", "undefined, undefined, queryLeft, unitScanRight, unitIndex"),
        ("reject-z", "                        if (zOffset >= effectiveRange || zOffset <= -effectiveRange) {",
         "hitTarget", "zOffset, effectiveRange, queryLeft, unitScanRight, unitIndex"),
        ("reject-aabb", "                                areaAABB.top >= uBottom)) {",
         "hitTarget", "zOffset, effectiveRange, queryLeft, unitScanRight, unitIndex"),
        ("reject-polygon", "                                if (!collisionResult.isColliding) {",
         "hitTarget", "zOffset, effectiveRange, queryLeft, unitScanRight, unitIndex"),
    ):
        indent = token[:len(token) - len(token.lstrip())] + ("    " if token.endswith("{") else "")
        extra = f'if (_root.cfn514E03 != undefined) _root.cfn514E03.scan({watched}, "{label}", bullet, shooter, {args});'
        replace(queue, token, token + "\n" + indent + extra, label)
    token = "                        if (hitTarget.hp > 0 && hitTarget.防止无限飞 != true && hitTarget !== bullet) {"
    skip = ('                        if (_root.cfn514E03 != undefined && !(hitTarget.hp > 0 && hitTarget.防止无限飞 != true && hitTarget !== bullet)) '
            '_root.cfn514E03.scan(hitTarget, "reject-lifecycle", bullet, shooter, zOffset, effectiveRange, queryLeft, unitScanRight, unitIndex);')
    replace(queue, token, skip + "\n" + token, "reject-lifecycle")
    anchor = "            fireLegacyHitHook:Boolean, halfPierce:HalfPierceBudget, lockedCarry:Number):Object {"
    replace(queue, anchor, anchor + '\n        var cfn514HpBefore:Number = hitTarget.hp;', "settleHit-hp-before-existing-damage")
    anchor = "        ctx.actualHit = actualHit;"
    replace(queue, anchor, anchor + '\n        if (_root.cfn514E03 != undefined) _root.cfn514E03.hit(hitTarget, "after-hit-and-damage", bullet, shooter, cfn514HpBefore, actualHit, damageResult, dodgeState);', "settleHit-after-actualHit-before-MISS-return")
    for label, anchor in (
            ("selection-probe", "            _raySettleProbe(hitTarget, dmgMult);"),
            ("huofeng-pulse", "        if (bullet.__huofengPulse != undefined && !org.flashNight.arki.unit.Action.Huofeng.HuofengCombat.claimPulse(bullet, hitTarget)) {"),
            ("sbc-contact", "                && !org.flashNight.arki.bullet.BulletComponent.Lifecycle.Sam4SbcProjectile.acceptsContact(bullet, hitTarget)) {")):
        replace(queue, anchor, anchor + '\n            if (_root.cfn514E03 != undefined) _root.cfn514E03.hit(hitTarget, "settle-skipped-' + label + '", bullet, shooter, cfn514HpBefore, false, DamageResult.NULL, dodgeState);', "settleHit-early-" + label)

    enemy = "scripts/逻辑/单位函数/单位函数_lsy_敌人模板迁移.as"
    read(enemy)
    anchor = "    this.gotoAndStop(this.状态 = 新状态名);"
    replace(enemy, anchor, '    if (_root.cfn514E03 != undefined) _root.cfn514E03.observe(this, "state-exit", undefined);\n' + anchor
            + '\n    if (_root.cfn514E03 != undefined) _root.cfn514E03.observe(this, "state-enter-requested", undefined);', "real-state-change-no-forced-state")
    # Preserve every original call verbatim; tags identify actual owner sites.
    for relative, expected in ((BASE + "arki/spatial/move/Mover.as", 8),
                               (BASE + "arki/unit/UnitComponent/Targetcache/TargetCacheUpdater.as", 2), (enemy, 3)):
        if relative not in texts:
            read(relative)
        pattern = re.compile(r"^(\s*)([^\n]*\.aabbCollider\.updateFromUnitArea\([^\n]+\);[^\n]*)$", re.M)
        found = list(pattern.finditer(texts[relative]))
        if len(found) != expected:
            raise ValueError("refresh-owner source count drift: " + relative)
        current = texts[relative]
        original = originals[relative].decode("utf-8-sig").replace("\r\n", "\n")
        original_matches = list(pattern.finditer(original))
        for match, original_match in reversed(list(zip(found, original_matches))):
            line = original[:original_match.start(2)].count("\n") + 1
            indent, call = match.group(1), match.group(2)
            tag = Path(relative).stem + ":" + str(line)
            replacement = (indent + 'if (_root.cfn514E03 != undefined) _root.cfn514E03.refreshOwner = "' + tag + '";\n'
                           + indent + call + '\n' + indent + 'if (_root.cfn514E03 != undefined) _root.cfn514E03.refreshOwner = undefined;')
            current = current[:match.start()] + replacement + current[match.end():]
            hooks.append({"path": relative, "hook": "refresh-owner", "source_line": line, "owner": tag, "matches": 1})
        texts[relative] = current

    asset_owners = set()
    for observed_type in sorted({window["unit_type"] for window in windows}):
        asset_owner = "flashswf/arts/" + UNIT_SOURCE[observed_type]
        asset_owners.add(asset_owner)
        asset = asset_owner + "/LIBRARY/" + observed_type + ".xml"
        read(asset)
        if observed_type == "敌人-方舟兽王":
            local_state = "   状态 = 新状态名;\n   this.gotoAndStop(新状态名);"
            replace(asset, local_state,
                    '   if (_root.cfn514E03 != undefined) _root.cfn514E03.observe(this, "state-exit", undefined);\n'
                    + local_state + '\n   if (_root.cfn514E03 != undefined) _root.cfn514E03.observe(this, "state-enter-requested", undefined);',
                    "custom-boss-state-change")
        pattern = re.compile(r"this\._rotation\s*=\s*_parent\.man\._rotation\s*;")
        count = len(pattern.findall(texts[asset]))
        if count < 1 and (variant != "candidate" or observed_type != "敌人-方舟兽王虎"):
            raise ValueError("declared source has no exact sync statement; review rather than inventing one")
        texts[asset] = pattern.sub(lambda match: 'if (_root.cfn514E03 != undefined) _root.cfn514E03.observe(_parent, "before-area-enterFrame", undefined);\n'
                                  + match.group() + '\nif (_root.cfn514E03 != undefined) _root.cfn514E03.observe(_parent, "after-area-enterFrame", undefined);', texts[asset])
        ET.fromstring(texts[asset])
        hooks.append({"path": asset, "hook": "original-rotation-sync-before-after" if count else "candidate-has-no-original-sync-to-observe", "matches": count})
    output = {}
    for relative, text in texts.items():
        original = originals[relative]
        if b"\r\n" in original:
            text = text.replace("\n", "\r\n")
        output["overlay/" + relative] = text.encode("utf-8-sig" if relative.endswith(".as") else "utf-8")
    tool_inputs = [HERE / "prepare_e03.py", HERE / "E03Adapter.as", HERE / "LiveProbe.as", HERE / "live-plan.json"]
    extra = [repo / "data/units/units.json"]
    extra += [repo / owner / "PublishSettings.xml" for owner in sorted(asset_owners)]
    hashes = {relative: hashlib.sha256(raw).hexdigest() for relative, raw in originals.items()}
    hashes.update({p.relative_to(repo).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest() for p in extra})
    try:
        actual_head = subprocess.check_output(["git", "-C", str(repo), "rev-parse", "HEAD"], text=True, stderr=subprocess.DEVNULL).strip()
        actual_tree = subprocess.check_output(["git", "-C", str(repo), "rev-parse", "HEAD^{tree}"], text=True, stderr=subprocess.DEVNULL).strip()
        dirty = subprocess.check_output(["git", "-C", str(repo), "diff", "--name-only", "HEAD", "--", *hashes], text=True).splitlines()
        if actual_head != commit:
            raise ValueError("declared source commit does not match actual source repository HEAD")
        if dirty and variant == "baseline":
            raise ValueError("baseline production inputs have tracked changes: " + ", ".join(dirty))
        source_identity = {"status": "HEAD_WITH_SCOPED_WORKTREE_CHANGES" if dirty else "HEAD_MATCH",
                           "actual_head": actual_head, "actual_tree": actual_tree, "scoped_dirty_paths": dirty}
    except (OSError, subprocess.CalledProcessError):
        source_identity = {"status": "UNVERIFIED_NO_GIT", "actual_head": None, "actual_tree": None}
    manifest = {"schema": "cfn514-e03-overlay.v1", "status": "NOT_INTEGRATED_NOT_RUN", "run_id": run_id,
                "frozen_baseline_commit": plan["baseline_commit"],
                "slot": slot, "variant": variant, "case_id": case_id, "source_commit": commit,
                "source_identity": source_identity,
                "unit_type": unit_type, "unit_catalog_rows": matches, "collector_port": port,
                "windows": windows,
                "asset_targets": [{"xfl": owner + "/" + Path(owner).name + ".xfl", "swf": owner + ".swf"} for owner in sorted(asset_owners)],
                "original_sha256": hashes, "overlay_sha256": {p: hashlib.sha256(b).hexdigest() for p, b in output.items()},
                "tool_root": str(HERE), "tool_input_sha256": {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in tool_inputs},
                "hooks": hooks, "source_mutations": False, "compiled": False, "executed": False,
                "limits": "Disposable observer only. Ordinary queue prefilter and normal/explicit early-return settleHit paths; thrown exceptions and ray/chain prefilter selection need additional evidence. No automatic E03 PASS."}
    output["overlay-manifest.json"] = (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    return output


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, default=REPO)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--run-id", required=True)
    parser.add_argument("--slot", required=True)
    parser.add_argument("--variant", required=True)
    parser.add_argument("--case", required=True)
    parser.add_argument("--source-commit", required=True)
    parser.add_argument("--port", type=int, default=25141)
    parser.add_argument("--unit-type", default="敌人-方舟兽王虎")
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--verify-copy", type=Path)
    args = parser.parse_args()
    repo, out = args.repo.resolve(), args.out.resolve()
    if out == repo or (repo in out.parents and (repo / "tmp") not in out.parents):
        parser.error("output must be outside the repository or under tmp/")
    result = build(repo, args.run_id, args.slot, args.variant, args.case, args.source_commit, args.port, args.unit_type)
    for name, raw in result.items():
        path = out / name
        if args.verify_copy and name.startswith("overlay/"):
            path = args.verify_copy.resolve() / name.removeprefix("overlay/")
            if not path.is_file() or path.read_bytes() != raw:
                raise SystemExit("OVERLAY NOT INTEGRATED: " + str(path))
        elif args.check:
            if not path.is_file() or path.read_bytes() != raw:
                raise SystemExit("STALE E03 overlay: " + str(path))
        elif not args.verify_copy:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(raw)
    print(json.dumps({"output": str(out), "status": "SOURCE_COPY_VERIFIED_NOT_COMPILED" if args.verify_copy else "NOT_INTEGRATED_NOT_RUN", "files": len(result)}))


if __name__ == "__main__":
    main()
