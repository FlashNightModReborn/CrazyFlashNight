#!/usr/bin/env python3
"""#396 eligibility/source inventory. No Flash/AVM1 or compiled-asset claim.

The approved policy is checked against independently parsed input tables and
frozen production dispatchers. The output is an evidence snapshot, not a second
runtime eligibility registry. Re-run after candidate changes with --output.
"""
import argparse
import csv
import hashlib
import json
import re
import subprocess
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BASELINE = "90e8e6d73e8b457ee11891cf3861e0168062e0f1"
SKILL_DIR = "scripts/类定义/org/flashNight/arki/unit/Action/Skill/"
LOGIC = "scripts/逻辑/单位函数/"
FIST = LOGIC + "单位函数_雾人_空手搓招指令.as"
BLADE = LOGIC + "单位函数_雾人_兵器搓招指令.as"
COLD = LOGIC + "单位函数_黑猫_技能搓招指令.as"
PISTOL = LOGIC + "单位函数_雾人_手枪搓招指令.as"
MAIN_SKILL = LOGIC + "单位函数_lsy_主角技能.as"
NS = {"x": "http://ns.adobe.com/xfl/2008/"}
EVASION = {"诛杀步", "后撤步", "见切", "疾影后撤", "交叠", "重架", "微风拂柳"}
SHORTCUTS = {"地震", "升龙拳"}
GRAY = {"不卸之力", "背摔", "抱腿摔"}
FINISHERS = {"龙斩": "blade", "六连": "blade", "空间斩": "blade",
             "龟派气功": "fist", "径庭拳/黑闪": "fist", "一瞬千击": "fist", "觉醒震地": "fist"}
VARIANTS = {"疾影十字": "猎影十字", "日曜三段突": "十六夜月华", "千山破晓钟": "十六夜月华"}
ALIASES = {"能量喷泉1段": "能量喷泉", "气功波": "气动波", "径庭拳": "径庭拳/黑闪", "黑闪": "径庭拳/黑闪"}


def published_assets(document):
    """Keep a duplicate only when one published source survives. Never choose by order."""
    assets, ambiguous, seen = {}, set(), set()
    for row in document:
        name = row.get('id')
        if not name or row.tag not in ('asset', 'duplicate', 'conflict'):
            continue
        if name in seen or row.tag == 'conflict':
            assets.pop(name, None)
            ambiguous.add(name)
        else:
            candidates = [row] if row.tag == 'asset' else row.findall('source')
            live = [x for x in candidates if x.get('orphan', 'false').lower() == 'false']
            if len(live) == 1 and live[0].get('swf'):
                assets[name] = dict(live[0].attrib, id=name)
            elif len(live) > 1:
                ambiguous.add(name)
        seen.add(name)
    return assets, ambiguous


def scan_route_files(pattern, roots, suffixes):
    """等价于 `rg -l`：返回命中正则的相对路径（posix）集合；无法读取时返回 None。

    用内置扫描替代对 rg 二进制的依赖，保证该证据工具在无 rg 的 Windows 环境仍可复现。
    正则按单行语义匹配（调用方用 [^\\r\\n]* 限定），与 rg 默认行为一致。
    """
    try:
        rx = re.compile(pattern)
    except re.error:
        return None
    hits = set()
    for root in roots:
        base = ROOT / root
        if not base.is_dir():
            return None
        for path in base.rglob("*"):
            if not path.is_file() or path.suffix.lower() not in suffixes:
                continue
            try:
                text = path.read_text(encoding="utf-8", errors="ignore")
            except OSError:
                return None
            if rx.search(text):
                hits.add(path.relative_to(ROOT).as_posix())
    return hits


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--csv-output", type=Path)
    args = parser.parse_args()
    sources = {}
    errors = []

    def read(path, frozen=False):
        if frozen:
            data = subprocess.check_output(["git", "show", BASELINE + ":" + path], cwd=ROOT)
        else:
            data = (ROOT / path).read_bytes()
        sources[("baseline:" if frozen else "candidate:") + path] = hashlib.sha256(data).hexdigest()
        return data.decode("utf-8-sig")

    catalog = ET.fromstring(read("data/skills/skills.xml"))
    skills = {s.findtext("Name"): s for s in catalog.findall("Skill")}
    policy = read(SKILL_DIR + "ComboEligibility.as")
    body = policy.split("private static var commands:Object = {", 1)[1].split("};", 1)[0]
    command_policy = {name: int(kind) for name, kind in re.findall(r"([\w\u4e00-\u9fff]+):([012])", body)}
    command_sets = []
    declared = {}
    list_root = ET.fromstring(read("data/inputCommand/list.xml"))
    for order, entry in enumerate(list_root.findall("Set")):
        path = entry.get("file")
        text = read(path)
        parse_error = None
        try:
            config = ET.fromstring(text)
            commands = config.findall("./Commands/Command")
        except ET.ParseError as exc:
            parse_error = str(exc)
            errors.append(path + ": " + parse_error)
            # A malformed file is reported, not silently accepted as a live table.
            # Individual complete Command elements still document declared names.
            commands = [ET.fromstring(x) for x in re.findall(r"<Command\s[^>]*>.*?</Command>", text, re.S)]
        command_sets.append({"path": path, "listId": entry.get("id"), "loadOrder": order,
                             "xmlValid": parse_error is None, "parseError": parse_error,
                             "declaredCommandCount": len(commands)})
        for command in commands:
            name = command.get("name")
            req = command.find("Requirements")
            requirements = [] if req is None else [{"kind": x.tag, **x.attrib} for x in req]
            declared.setdefault(name, []).append({"source": path, "sequence": [x.text for x in command.findall("Sequence/Event")],
                                                  "action": command.get("action"), "requirements": requirements,
                                                  "xmlValid": parse_error is None})

    # Frozen dispatchers supply the actual emitted action names, parent skill
    # ownership, and function context. This is independent of the new whitelist.
    producer_by_name = {}
    for source in (FIST, BLADE):
        text = read(source, True)
        functions = list(re.finditer(r"_root\.技能函数\.([^\s=]+)\s*=\s*function\s*\(", text))
        for i, fn in enumerate(functions):
            block = text[fn.start():functions[i + 1].start() if i + 1 < len(functions) else len(text)]
            parent = re.search(r'被动技能(?:\["([^\"]+)"\]|\.([\w\u4e00-\u9fff]+))', block)
            for match in re.finditer(r'搓招监控\("([^\"]+)"\s*,\s*([12])\)', block):
                name = match.group(1)
                gate = [s.strip() for s in block.splitlines() if "if(" in s or "if (" in s]
                producer_by_name.setdefault(name, []).append({"source": source, "ref": BASELINE,
                    "function": fn.group(1), "line": text.count("\n", 0, fn.start() + match.start()) + 1,
                    "channel": "DFA" if match.group(2) == "1" else "same_frame_fallback",
                    "parentSkill": (parent.group(1) or parent.group(2)) if parent else None,
                    "routeActionNames": sorted(set(re.findall(r'攻击标签跳转\(自机,\s*"([^\"]+)"', block))),
                    "guardStatements": gate[:8]})

    # An ordinary 回旋踢 and a knocked-down recovery use the same action name.
    # Check origin at actual call sites, rather than assuming every route call
    # is an input command. Preserve order and move names from the frozen source.
    origin_checks = []
    for source in (FIST, BLADE):
        old = read(source, True)
        candidate = read(source)
        pattern = r'攻击标签跳转\(自机,\s*"([^\"]+)"\s*(,\s*true)?\)'
        previous = re.findall(pattern, old)
        actual = re.findall(pattern, candidate)
        matched = [x[0] for x in previous] == [x[0] for x in actual] and all(x[1] for x in actual)
        origin_checks.append({"source": source, "calls": len(actual), "namesAndOrderUnchanged": matched,
                              "allActualCommandCallsExplicitTrue": all(bool(x[1]) for x in actual)})
        if not matched:
            errors.append("Explicit passive command origins differ from frozen dispatch calls: " + source)
    explicit_files = scan_route_files(r"攻击标签跳转\([^\r\n]*, true\)", ["scripts", "flashswf"],
                                      {".as", ".xml"})
    if explicit_files is None:
        errors.append("Cannot enumerate passive origin call sites: unreadable source tree")
    elif explicit_files != {FIST, BLADE}:
        errors.append("Unexpected true passive-command route producer: " + ", ".join(sorted(explicit_files)))
    for school in ("空手", "兵器"):
        route = read("scripts/引擎/引擎_fs_" + school + "攻击路由.as")
        if not all(s in route for s in ("job.arg_comboCommand = fromCommand === true;",
            "u.__stateTransitionJob.arg_comboCommand = false;",
            "ComboExecution.recordPassive(unit, actionName, fromCommand);")):
            errors.append("Missing passive origin transport in " + school + " route")
    intent = read("scripts/类定义/org/flashNight/arki/unit/UnitComponent/Routing/RoutingIntent.as")
    if intent.count("job.arg_comboCommand = false;") != 2:
        errors.append("Reused job create and clear must both reset passive command origin")
    recovery = read("flashswf/arts/things0/LIBRARY/sprite/Symbol 144.xml")
    if re.search(r'攻击标签跳转\([^\n]*"回旋踢"\s*,\s*true', recovery):
        errors.append("Knocked-down recovery must not claim ordinary command eligibility")

    expected = {}
    for name, configs in declared.items():
        expected[name] = 0 if name in EVASION else (2 if any(x["source"].endswith("barehand.xml") for x in configs) else 1)
    for name in VARIANTS:
        expected[name] = 1
        if not producer_by_name.get(name):
            errors.append("Missing frozen production producer for variant " + name)
    if command_policy != expected:
        errors.append("ComboEligibility.commands differs from input tables + three verified weapon variants: "
                      + str({k: [expected.get(k), command_policy.get(k)] for k in expected.keys() | command_policy.keys()
                             if expected.get(k) != command_policy.get(k)}))

    feature_text = read("scripts/类定义/org/flashNight/arki/skill/SkillFeatureRegistry.as")
    features = {}
    for fid, label in re.findall(r'\{id:"((?:fistcombo|bladecombo)\.[^\"]+)"[^\n]*?label:"([^\"]+)"', feature_text):
        features[label.split(" ")[0]] = fid
    active_blade = {"迅斩", "瞬步斩", "凶斩", "火舞旋风", "拔刀术"}
    active_fist = {"寸拳", "震地", "气动波", "踩人", "日字冲拳", "组合拳"}
    if set(features) != active_blade | active_fist:
        errors.append("ordinary active command names must agree with SkillFeatureRegistry")

    pistol_text = read(PISTOL, True)
    pistol_names = dict(re.findall(r'\{技能:\s*"([^\"]+)",\s*键:\s*"([^\"]+)"\}', pistol_text))
    registry = json.loads(read("tools/things0/modules.json"))
    libraries = [registry["base"], *(v["path"] for v in registry["modules"].values())]
    includes = set()
    for library in libraries:
        doc = ET.fromstring(read(library + "/DOMDocument.xml"))
        includes.update(library + "/LIBRARY/" + x.attrib["href"] for x in doc.findall(".//x:Include", NS)
                        if x.attrib["href"].startswith("容器/"))
    asset_map, ambiguous = published_assets(ET.fromstring(read("data/items/asset_source_map.xml")))
    container_index = {}
    for rel in sorted(includes):
        path = ROOT / rel
        data = path.read_text(encoding="utf-8-sig")
        linkage = re.search(r'\blinkageIdentifier="([^\"]+)"', data[:1500])
        if linkage and 'linkageExportForAS="true"' in data[:1500]:
            if linkage.group(1) in container_index:
                raise ValueError("Duplicate exported container " + linkage.group(1))
            container_index[linkage.group(1)] = rel

    def container_evidence(linkage):
        if linkage not in container_index:
            return {"linkage": linkage, "status": "not_in_things0_container_source_index"}
        path = container_index[linkage]
        text = read(path)
        tree = ET.fromstring(text)
        owner = path.split("/LIBRARY/", 1)[0]
        if linkage in ambiguous:
            errors.append("ambiguous asset map owner for " + linkage)
        elif asset_map.get(linkage, {}).get("swf") != owner + ".swf":
            errors.append("wrong asset map owner for " + linkage)
        calls, writes, exits, derived = {}, [], [], set()
        for frame in tree.findall(".//x:DOMFrame", NS):
            for script in frame.findall(".//x:Actionscript/x:script", NS):
                code = script.text or ""
                index = int(frame.get("index", "0"))
                for call in re.findall(r"(?:_root\.技能函数\.|=\s*_root\.技能函数\.)([\w\u4e00-\u9fff]+)", code):
                    calls.setdefault(call, set()).add(index)
                if re.search(r"(?:子弹威力|觉醒震地威力|伤害)\s*[*+\-/]?=", code):
                    writes.append(index)
                if "动画完毕" in code or "removeMovieClip" in code or "状态改变" in code:
                    exits.append(index)
                derived.update(re.findall(r'(?:attachMovie|重复射击|技能标签跳转|空手攻击标签跳转)\([^\n]*?"([^\"]+)"', code))
        return {"linkage": linkage, "source": path, "status": "source_export_resolved",
            "includedInDOMDocument": path in includes, "exportForAS": tree.get("linkageExportForAS"),
            "declaredPublishAsset": asset_map.get(linkage), "nativeSWFFreshness": "not_verified",
            "skillFunctionCalls": {k: sorted(v) for k, v in calls.items()},
            "directDamageWriteXflIndices": sorted(set(writes)), "endOrStateChangeXflIndices": sorted(set(exits)),
            "directDerivedNames": sorted(derived),
            "damageCoverage": "direct container scripts only; four fist finishers use cfn-396-damage-ledger.json for transitive audit"}

    rows = []
    names = list(skills) + sorted(command_policy.keys() - skills.keys())
    for name in names:
        skill = skills.get(name)
        kind = command_policy.get(name)
        style = {1: "blade", 2: "fist"}.get(kind, FINISHERS.get(name, ""))
        if name in SHORTCUTS:
            style = "fist"
        if name in FINISHERS:
            rule, reason = "detonator_only", "D4/D5 explicit finisher; never records an ordinary stack"
        elif kind in (1, 2):
            rule, reason = "native_command_only", "D3 actual successful command counts; direct shortcut never counts"
        elif name in SHORTCUTS:
            rule, reason = "ordinary_shortcut", "D3 audited no-command ordinary fist output"
        elif name in GRAY:
            rule, reason = "gray_excluded_pending_decision", "Distinct dragon-shout/throw metadata; D3 does not authorize automatic fist membership"
        elif kind == 0 or name in {"小跳", "闪现"}:
            rule, reason = "excluded_evasion_or_defense", "D3 no ordinary stacks, no refresh; small jump/flash never detonates"
        elif name in pistol_names or (skill is not None and "枪术" in skill.findtext("Type", "")):
            rule, reason = "excluded_gun_style", "Not one of the two D3 styles"
        elif skill is not None and skill.findtext("Type") == "被动":
            rule, reason = "excluded_passive_or_basic_derive", "No separate authorized ordinary command event; modifier/basic attack/learned feature"
        else:
            rule, reason = "excluded_auxiliary_or_other_style", "No explicit ordinary blade/fist eligibility; support, technology or supernatural effect"
        producer = producer_by_name.get(name, [])
        parent = next((x["parentSkill"] for x in producer if x["parentSkill"]), VARIANTS.get(name))
        if name in active_blade | active_fist:
            pipeline = "active_command"
            producer = [{"source": COLD if name in active_blade else FIST, "ref": BASELINE,
                         "function": "_技能释放" if name in active_blade else "_空手技能释放",
                         "channel": "DFA / same-frame / last-frame -> releaseBySkillName",
                         "featureId": features[name]}]
        elif producer:
            pipeline = "passive_command"
        elif name in pistol_names:
            pipeline = "pistol_command_excluded"
            producer = [{"source": PISTOL, "ref": BASELINE, "channel": "hardcoded direction + B", "keys": pistol_names[name]}]
        else:
            pipeline = "shortcut_or_non_action"
        linkages = []
        if pipeline == "passive_command":
            prefix = "兵器攻击容器" if any(x["source"] == BLADE for x in producer) else "空手攻击容器"
            # XML action may name a timeline label (能量喷泉1段). The actual
            # production dispatcher attaches 能量喷泉, then its own frame labels
            # handle later segments; those segments are not fresh combo events.
            routed = {action for p in producer for action in p["routeActionNames"]}
            linkages.extend(prefix + "-" + action for action in sorted(routed or {name}))
        if skill is not None and skill.findtext("Type") != "被动":
            linkages.append("技能容器-" + name)
        if name in pistol_names:
            linkages.extend(["手枪搓招容器-" + name, "手枪搓招容器-" + name + "2"])
        evidence = [container_evidence(x) for x in linkages]
        if rule in {"native_command_only", "ordinary_shortcut", "detonator_only"}:
            for item in evidence:
                if item["status"] != "source_export_resolved" or not item["includedInDOMDocument"]:
                    errors.append("Eligible action asset unresolved: " + name + " -> " + item["linkage"])
        row = {"name": name, "canonicalName": ALIASES.get(name, name),
            "catalogId": int(skill.get("id")) if skill is not None else None,
            "unlockLevel": skill.findtext("UnlockLevel") if skill is not None else None,
            "type": skill.findtext("Type") if skill is not None else "weapon-module action variant",
            "parentSkill": parent, "parentCatalogId": int(skills[parent].get("id")) if parent in skills else None,
            "hasAuditedNativeCommand": name in command_policy, "nativeCommandSources": declared.get(name, []),
            "nativeGunCommandOutsideComboAPI": pistol_names.get(name), "commandFeature": features.get(name),
            "style": style, "eligibility": rule, "reason": reason, "pipeline": pipeline,
            "baselineProductionEntries": producer, "containers": evidence,
            "cooldownMs": skill.findtext("CD") if skill is not None else None,
            "mpCost": skill.findtext("MP") if skill is not None else None,
            "runtimeReachability": "source_linked_not_native_executed" if evidence else "non_container_or_not_resolved_in_this_scope"}
        rows.append(row)
    report = {"schema": "CFN-396-eligibility-inventory-v1", "baseline": BASELINE,
        "evidenceLevel": "candidate source inventory with frozen baseline dispatcher references; no CS6/AVM1 claim",
        "catalogCount": len(skills), "rowCount": len(rows),
        "policyCounts": {"bladeCommand": sum(x == 1 for x in command_policy.values()),
                         "fistCommand": sum(x == 2 for x in command_policy.values()),
                         "excludedCommand": sum(x == 0 for x in command_policy.values()),
                         "shortcut": len(SHORTCUTS), "finishers": len(FINISHERS)},
        "passiveOriginChecks": origin_checks,
        "aliases": ALIASES, "grayExcluded": sorted(GRAY), "inputSets": command_sets,
        "sourceClassifications": {
            "production": "skills.xml, valid registered command XML, real dispatch functions and linked things0 containers",
            "compatibility": "earlier heavyWeapon XML entry when later load fails; CommandConfig built-in XML fallback; UI/name release shares authoritative slot-or-name cooldown",
            "historical": "f3e3394574ccfaa51cfceb0104a204da336b83e4 scalar suffix/reuse reference; its no-refresh repeat behavior is superseded by D2",
            "test": "ComboContractTest.as, tools/cfn-396/test-combo.js; not live skill producers",
            "unknown": "CS6/AVM1 first-frame order and actual published SWF freshness require native acceptance; three gray skills remain excluded"},
        "nonIndependentDerivedActions": {"names": ["上勾拳", "裂地拳", "狼炮", "能量喷泉2段", "能量喷泉3段"],
            "decision": "No extra counted event is added for basic jump-derived attacks or internal follow-up segments; only the explicit audited ordinary command commit records once",
            "source": "引擎_fs_空手攻击路由 JumpDeriveAction and the relevant unarmed container timeline",
            "activeShoryuken": "catalog 48 distinguishes J+K 上勾拳 from equipped active 升龙拳; only the latter is the no-command shortcut whitelist member"},
        "inputLoading": {"source": "scripts/类定义/org/flashNight/gesh/xml/LoadXml/InputCommandListXMLLoader.as",
            "rule": "sequential configs[setInfo.id]=config; later successful duplicate id overwrites earlier",
            "normalHeavySource": "data/inputCommand/cold_arms_weapon.xml",
            "heavyCompatibilitySource": "data/inputCommand/heavy_weapon.xml",
            "lightSource": "data/inputCommand/light_weapon.xml",
            "fallback": "CommandConfig.getBarehanded/getLightWeapon/getHeavyWeapon use built-in defaults if XML config absent",
            "activeMerge": "通信_fs_帧计时器.构建搓招模组 merges playerColdSkill into light/heavy; current switches do not alter native identity"},
        "pipelines": {
            "active_command": {"entry": "DFA/same-frame/last-frame -> explicit command context -> QuickSkillInputService.releaseBySkillName",
                "gates": "learned skill, style (HuofengRules.coldMode for blade), master/feature switches, input consumption, slot-or-name cooldown, finite MP, SkillReleaseGuard, actual container commit",
                "release": "equipped -> releaseSlot, cooling equipped slots never fall back; unequipped -> skill:<name> cooldown",
                "accounting": "ComboExecution candidate commit is sole ordinary producer; input feedback must not record again"},
            "passive_command": {"entry": "per-move 使用... function -> route label -> ContainerAttachAction (or guarded same-man goto)",
                "gates": "parent learned/enabled, exact direction/DFA or fallback, move-specific mode/MP; source gateStatements per row",
                "accounting": "count only after legal action commit; no post-goto accounting authority"},
            "shortcut_or_non_action": {"entry": "QuickSkillInputService.updateSlot/releaseSlot -> unit.释放技能 for equippable active skills",
                "gates": "SkillReleaseGuard learning/resource validity + own release condition + cooldown + real container commit",
                "accounting": "only 地震/升龙拳 whitelist records; seven finishers detonate; all other rows preserve ordinary state"},
            "pistol_command_excluded": {"entry": "单位函数_雾人_手枪搓招指令 hardcoded table", "accounting": "outside both combo styles"}},
        "endOwnership": "candidate ComboExecution identity + RoutingLifecycle/ContainerAttachAction/explicit takeover; global skillEnd is not combo authority",
        "publication": {"logic": "affected asLoader boot/logic/shared modules per tools/asloader-modules.json",
                        "containerProjects": [lib + "/" + Path(lib).name + ".xfl" for lib in libraries],
                        "containerSWFs": [lib + ".swf" for lib in libraries],
                        "status": "candidate source only; existing SWF is not rebuilt evidence"},
        "rows": rows, "sources": sources, "errors": errors}
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    if args.csv_output:
        args.csv_output.parent.mkdir(parents=True, exist_ok=True)
        columns = ["catalogId", "unlockLevel", "name", "type", "style", "eligibility", "pipeline", "nativeSequences",
                   "commandFeature", "parentSkill", "cooldownMs", "mpCost", "linkages", "runtimeReachability"]
        with args.csv_output.open("w", encoding="utf-8-sig", newline="") as stream:
            writer = csv.DictWriter(stream, fieldnames=columns)
            writer.writeheader()
            for row in rows:
                values = {k: row.get(k) for k in columns}
                values["nativeSequences"] = " | ".join(sorted({"+".join(x["sequence"]) for x in row["nativeCommandSources"]}))
                values["linkages"] = " | ".join(x["linkage"] for x in row["containers"])
                writer.writerow(values)
    print(json.dumps({k: report[k] for k in ("schema", "baseline", "catalogCount", "rowCount", "policyCounts", "errors")}, ensure_ascii=False, indent=2))
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
