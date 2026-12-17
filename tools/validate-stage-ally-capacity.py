#!/usr/bin/env python3
"""Validate optional stage ally budgets; optionally export a branch-aware spawn audit.

No expressions are evaluated. The audit enumerates authored CaseSwitch alternatives
per SubStage, separates difficulties, and never labels cumulative quota as a peak.
Uses only the standard library and the existing unit identity resolver.
"""
import argparse
from collections import Counter, defaultdict
import csv
import hashlib
import itertools
import json
import math
from pathlib import Path
import subprocess
import sys
import xml.etree.ElementTree as ET
from xml.parsers import expat

from unit_registry import UnitRegistry

ROOT = Path(__file__).resolve().parents[1]
DIFFICULTIES = {"简单": 1, "冒险": 1.5, "修罗": 2, "地狱": 2.5}
MAX_VARIANTS = 4096
MAX_CAPACITY = 2147483647
META = {}


class AuthoredObject(dict):
    """Dictionary with audit-only source identity, never inserted into game data."""
    def __init__(self, data=(), *, source="", line=None):
        super().__init__(data)
        self.source = source
        self.line = line


def array(value):
    return [] if value is None or value == "" else value if isinstance(value, list) else [value]


def scalar(text):
    """XMLParser.convertDataTypeFast's authored number/bool subset."""
    if text is None or text == "":
        return ""
    if text in ("true", "True", "TRUE"):
        return True
    if text in ("false", "False", "FALSE"):
        return False
    try:
        value = float(text)
        if math.isfinite(value):
            return int(value) if value.is_integer() else value
    except (ValueError, TypeError):
        pass
    return text


def numeric(value):
    return type(value) in (int, float) and math.isfinite(value)


def number_or(value, default):
    if type(value) is bool:
        return int(value)
    parsed = scalar(value) if isinstance(value, str) else value
    return parsed if numeric(parsed) else default


def parse_xml(path, raw=None):
    # Optional exact bytes let related audits inspect a frozen Git tree without
    # creating another checkout; the normal on-disk validation path is unchanged.
    raw = path.read_bytes() if raw is None else raw
    parser = expat.ParserCreate()
    lines = []
    parser.StartElementHandler = lambda tag, attrs: lines.append((tag, parser.CurrentLineNumber))
    parser.Parse(raw, True)
    tree = ET.fromstring(raw, parser=ET.XMLParser(target=ET.TreeBuilder(insert_comments=True)))
    for node, (tag, line) in zip((n for n in tree.iter() if isinstance(n.tag, str)), lines):
        assert node.tag == tag
        META[id(node)] = {"line": line}

    def locate(node, prefix):
        META[id(node)]["path"] = prefix
        counts = Counter()
        for child in node:
            if not isinstance(child.tag, str):
                continue
            counts[child.tag] += 1
            locate(child, f"{prefix}/{child.tag}[{counts[child.tag]}]")

    locate(tree, "/" + tree.tag)
    return tree, hashlib.sha256(raw).hexdigest()


def variants(node):
    """Return (parsed value, chosen branch map); preserve shared ancestor choices."""
    children = [child for child in node if isinstance(child.tag, str)]
    if not children:
        return [(scalar(node.text), {})] if not node.attrib else [(
            AuthoredObject({key: scalar(value) for key, value in node.attrib.items()},
                           source=META[id(node)]["path"], line=META[id(node)]["line"]), {})]
    # A comment before CaseSwitch blocks the runtime's firstChild shortcut too.
    if len(node) and node[0].tag == "CaseSwitch":
        switch = node[0]
        result = []
        cases = [c for c in switch if c.tag == "Case"]
        for case in cases:
            for value, choices in variants(case):
                # Scalar cases have casevalue attributes but return their text.
                if not [c for c in case if isinstance(c.tag, str)]:
                    value = scalar(case.text)
                choices = dict(choices)
                choices[META[id(switch)]["path"]] = {
                    "expression": switch.get("expression"), "params": switch.get("params"),
                    "casevalue": case.get("casevalue"), "line": META[id(case)]["line"]}
                result.append((value, choices))
        return result
    result = [(AuthoredObject({key: scalar(value) for key, value in node.attrib.items()},
                              source=META[id(node)]["path"], line=META[id(node)]["line"]), {})]
    for child in children:
        next_result = []
        options = variants(child)
        if len(result) * len(options) > MAX_VARIANTS:
            raise ValueError(f"{META[id(node)]['path']}: more than {MAX_VARIANTS} variants; audit needs an explicit bound")
        for (data, choices), (value, child_choices) in itertools.product(result, options):
            merged = AuthoredObject(data, source=data.source, line=data.line)
            if child.tag in merged:
                prior = merged[child.tag]
                merged[child.tag] = prior + [value] if isinstance(prior, list) else [prior, value]
            else:
                merged[child.tag] = value
            next_result.append((merged, dict(choices, **child_choices)))
        result = next_result
    return result


def field_values(node):
    """Validate scalar branches without evaluating the expression or accepting shape drift."""
    elements = [c for c in node if isinstance(c.tag, str)]
    if not elements:
        if node.attrib:
            raise ValueError("scalar field cannot have attributes")
        return [scalar(node.text)]
    if len(node) != 1 or node[0].tag != "CaseSwitch":
        raise ValueError("only a sole first-child CaseSwitch is allowed")
    switch = node[0]
    if set(switch.attrib) - {"expression", "params"} or not switch.get("expression"):
        raise ValueError("CaseSwitch requires expression and only supports expression/params")
    cases = [c for c in switch if isinstance(c.tag, str)]
    if not cases or any(c.tag != "Case" for c in cases):
        raise ValueError("CaseSwitch must contain Case branches")
    keys = [c.get("casevalue") for c in cases]
    if any(key is None for key in keys) or len(set(keys)) != len(keys):
        raise ValueError("Case branches require unique casevalue")
    if "default" in keys[:-1]:
        raise ValueError("default must be the last Case")
    values = []
    for case in cases:
        if any(isinstance(c.tag, str) for c in case) or set(case.attrib) != {"casevalue"}:
            raise ValueError("Case must return one scalar")
        values.append(scalar(case.text))
    return values


def validate_fields(tree, label):
    errors = []
    parents = {child: parent for parent in tree.iter() for child in parent}

    def logical_parent(node):
        owner = parents.get(node)
        while owner is not None and owner.tag in ("Case", "CaseSwitch"):
            owner = parents.get(owner)
        return owner

    for node in tree.iter():
        if any(key in node.attrib for key in ("AllyQuantityMax", "AllyCapacityExempt")):
            errors.append(label + ": use child elements, not attributes, for ally capacity fields")
        if node.tag not in ("AllyQuantityMax", "AllyCapacityExempt"):
            continue
        location = label + ":" + str(META.get(id(node), {}).get("line", "?"))
        parent = parents.get(node)
        owner_parent = logical_parent(node)
        try:
            if tree.tag != "GameStage":
                raise ValueError("field is only valid in a GameStage")
            siblings = [n for n in parent if n.tag == node.tag]
            if len(siblings) != 1:
                raise ValueError("duplicate field")
            if node.tag == "AllyQuantityMax":
                if owner_parent.tag != "BasicInformation" or logical_parent(owner_parent).tag != "SubStage":
                    raise ValueError("AllyQuantityMax belongs to SubStage/BasicInformation")
                for value in field_values(node):
                    if type(value) is not int or not 0 <= value <= MAX_CAPACITY:
                        raise ValueError("AllyQuantityMax must be an integer 0..2147483647; 0 means unlimited")
            else:
                if owner_parent.tag != "Enemy":
                    raise ValueError("AllyCapacityExempt belongs to a wave Enemy, not Parameters")
                owner = logical_parent(owner_parent)
                while owner is not None and owner.tag not in ("Event", "SubWave", "SubStage"):
                    owner = parents.get(owner)
                if owner is None or owner.tag != "SubWave":
                    raise ValueError("AllyCapacityExempt applies only to wave entries; event actors use separate admission")
                if any(type(value) is not bool for value in field_values(node)):
                    raise ValueError("AllyCapacityExempt must be an explicit boolean")
        except (ValueError, AttributeError) as error:
            errors.append(location + ": " + str(error))
    return errors


def parameters(value):
    if isinstance(value, dict):
        return value
    result = {}
    if isinstance(value, str):
        for item in value.split(","):
            pair = item.split(":")
            if len(pair) == 2:
                # cloneParameters does not trim and only accepts lower-case bool text.
                val = pair[1]
                if val not in ("True", "TRUE", "False", "FALSE"):
                    val = scalar(val)
                result[pair[0]] = val
    return result


def allegiance(entry, registry):
    reference = entry.get("Type")
    if isinstance(reference, list):
        reference = reference[-1] if reference else None
    unit = {}
    unknown = None
    if reference not in (None, ""):
        try:
            unit = registry.get(reference)
        except (ValueError, TypeError) as error:
            unknown = str(error)
    explicit_faction = "IsHostile" in entry and (not unit or entry["IsHostile"] is not None)
    value = entry.get("IsHostile") if explicit_faction else unit.get("is_hostile", "")
    source = "IsHostile" if explicit_faction else "unit-template" if unit else "inline-default"
    para = parameters(entry.get("Parameters"))
    if "是否为敌人" in para:
        value, source = para["是否为敌人"], "Parameters.是否为敌人"
    side = "hostile" if value is True or value == "true" else "ally" if value is False or value == "false" else "unclassified"
    reason = "unknown-template" if unknown else "explicit-third-party-null" if value == "null" else "template-third-party-null" if value is None else "missing-or-legacy-faction" if side == "unclassified" else None
    return {"side": side, "hostility_value": value, "hostility_source": source, "unclassified_reason": reason,
            "type": reference, "unit_id": unit.get("id"),
            "name": para.get("名字", entry.get("Name", unit.get("name"))),
            "npc": para.get("NPC", unit.get("NPC", False) if unit else entry.get("NPC", False)),
            "sprite": unit.get("spritename", entry.get("spritename")), "unknown": unknown}, para


def difficulty_names(entry, direct=False):
    if direct:
        return list(DIFFICULTIES)
    return [name for name, level in DIFFICULTIES.items()
            if not (entry.get("DifficultyMax") and DIFFICULTIES.get(entry["DifficultyMax"], 1) < level)
            and not (entry.get("DifficultyMin") and DIFFICULTIES.get(entry["DifficultyMin"], 1) > level)]


def source_of(obj, fallback):
    return getattr(obj, "source", fallback), getattr(obj, "line", None)


def substage_records(stage, path, sub_index, choices, registry, scenario):
    records, events = [], []
    sub_id = stage.get("id", sub_index)
    event_list = array(stage.get("Event"))
    death_names = set()
    emergency_names = set()
    for event in event_list:
        if not isinstance(event, dict):
            continue
        params = array(event.get("Parameter"))
        if event.get("EventName") == "UnitDeath" and params:
            death_names.add(str(params[0]))
        if event.get("EventName") == "UnitEmergency" and params:
            emergency_names.add(str(params[0]))
    points = array(stage.get("SpawnPoint", {}).get("Point")) if isinstance(stage.get("SpawnPoint"), dict) else []
    basic = stage.get("BasicInformation", {})
    shared_cap = basic.get("AllyQuantityMax", 0) if isinstance(basic, dict) else 0
    waves = array(stage.get("Wave", {}).get("SubWave")) if isinstance(stage.get("Wave"), dict) else []

    def record(entry, owner, wave_index, entry_index, wave_info):
        if not isinstance(entry, dict):
            return
        side, para = allegiance(entry, registry)
        source, line = source_of(entry, f"$.SubStage[{sub_index}].{owner}[{wave_index}].Enemy[{entry_index}]")
        point = entry.get("SpawnIndex", -1)
        point_info = points[int(point)] if numeric(point) and point >= 0 and int(point) == point and point < len(points) else {}
        fixed = numeric(entry.get("x")) and numeric(entry.get("y"))
        spawn_path = "fixed-coordinates" if fixed else "numeric-point" if numeric(point) and point >= 0 else str(point) if point in ("left", "right", "front", "back", "door") else "default-side"
        instance = entry.get("InstanceName")
        role = "ordinary"
        reasons = []
        if instance:
            role = "named-only"
        if para.get("focusHudRole") == "protect" or str(instance) in death_names:
            role = "protected-or-task-actor"
            reasons.append("focusHudRole=protect" if para.get("focusHudRole") == "protect" else "UnitDeath reference")
        if str(instance) in emergency_names:
            reasons.append("UnitEmergency reference")
        if side["npc"] is True:
            reasons.append("NPC from template/inline attribute/Parameters")
            if role in ("ordinary", "named-only"):
                role = "npc-actor"
        quantity = entry.get("Quantity", 1)
        effective_quantity = number_or(quantity, 1)
        quota = 1 if owner == "event" else effective_quantity if int(effective_quantity) == effective_quantity and effective_quantity >= 0 else None
        record_data = dict(file=path, substage_index=sub_index, substage_id=sub_id,
                           scenario=scenario, choices=choices, owner=owner, wave_index=wave_index,
                           entry_index=entry_index, source=source, line=line, **side,
                           quantity_authored=quantity, quantity_effective=effective_quantity, effective_finite_quota=quota,
                           interval_ms=number_or(entry.get("Interval"), 100), delay_ms=number_or(entry.get("Delay"), 0),
                           active_difficulties=difficulty_names(entry, owner == "event"),
                           difficulty_min=entry.get("DifficultyMin"), difficulty_max=entry.get("DifficultyMax"),
                           spawn_index=point, spawn_path=spawn_path, x=entry.get("x"), y=entry.get("y"),
                           local_cap=point_info.get("QuantityMax", 0), shared_cap=shared_cap,
                           shared_exempt=entry.get("AllyCapacityExempt") is True,
                           local_no_count=point_info.get("NoCount", False), map_no_count=wave_info.get("MapNoCount", False),
                           unit_no_count=para.get("noCount", False), instance_name=instance,
                           actor_role=role, actor_reasons=reasons, parameters=para,
                           trigger_event=entry.get("TriggerEvent"), duration=wave_info.get("Duration", 0),
                           finish_requirement=wave_info.get("FinishRequirement", 0),
                           hidden_point=point_info.get("Hide", False),
                           risk="event-separate-admission" if owner == "event" else "unclassified" if side["side"] == "unclassified"
                           else "actor-review" if side["side"] == "ally" and role != "ordinary" else "ordinary-wave")
        records.append(record_data)

    for wave_index, wave in enumerate(waves):
        if not isinstance(wave, dict):
            continue
        group = wave.get("EnemyGroup", {})
        for index, entry in enumerate(array(group.get("Enemy")) if isinstance(group, dict) else []):
            record(entry, "wave", wave_index, index, wave.get("WaveInformation", {}) or {})
    for index, event in enumerate(event_list):
        if not isinstance(event, dict):
            continue
        enemies = array(event.get("Enemy"))
        dialogue = array(event.get("Dialogue"))
        source, line = source_of(event, f"$.SubStage[{sub_index}].Event[{index}]")
        events.append(dict(file=path, substage_index=sub_index, substage_id=sub_id,
                           scenario=scenario, source=source, line=line,
                           event_name=event.get("EventName"), parameters=array(event.get("Parameter")),
                           dialogue_count=len(dialogue), enemy_count=len(enemies),
                           following_event=event.get("FollowingEvent"), stage_progress=event.get("StageProgress"),
                           callback=event.get("Callback"), min_alive_enemies=event.get("MinAliveEnemies"),
                           animation=event.get("Animation"), guidance=event.get("Guidance"),
                           bgm=event.get("BGM"), performance_control=event.get("PerformanceControl"),
                           same_event_dialogue_enemy=bool(dialogue and enemies),
                           same_event_dialogue_terminal=bool(dialogue and event.get("StageProgress"))))
        for enemy_index, entry in enumerate(enemies):
            record(entry, "event", index, enemy_index, {})
    return records, events


def substage_topology(stage, path, sub_index, choices, scenario):
    """Record non-enemy gates too: empty waves, hidden doors, time pools and terminals."""
    source, line = source_of(stage, f"$.SubStage[{sub_index}]")
    points = stage.get("SpawnPoint", {})
    waves = stage.get("Wave", {})
    wave_rows = []
    for index, wave in enumerate(array(waves.get("SubWave")) if isinstance(waves, dict) else []):
        if not isinstance(wave, dict):
            continue
        wave_source, wave_line = source_of(wave, source + f".Wave[{index}]")
        group = wave.get("EnemyGroup", {})
        entries = array(group.get("Enemy")) if isinstance(group, dict) else []
        info = wave.get("WaveInformation", {})
        wave_rows.append(dict(index=index, id=wave.get("id"), source=wave_source, line=wave_line,
                              information=info, enemy_entries=len(entries),
                              empty_enemy_group=not entries,
                              duration=number_or(info.get("Duration"), 0) if isinstance(info, dict) else 0))
    point_rows = []
    for index, point in enumerate(array(points.get("Point")) if isinstance(points, dict) else []):
        point_source, point_line = source_of(point, source + f".SpawnPoint[{index}]")
        point_rows.append(dict(index=index, source=point_source, line=point_line, value=point))
    evs = [event for event in array(stage.get("Event")) if isinstance(event, dict)]
    follows = []
    for event in evs:
        following = event.get("FollowingEvent")
        if isinstance(following, dict):
            target = following.get("EventName")
            event_source, event_line = source_of(event, source + ".Event")
            follows.append(dict(source=event_source, line=event_line,
                                trigger=event.get("EventName"), following=following,
                                local_targets=[dict(source=source_of(other, source + ".Event")[0],
                                                    parameters=array(other.get("Parameter")),
                                                    stage_progress=other.get("StageProgress"))
                                               for other in evs if other.get("EventName") == target],
                                note="No local target can mean a built-in published event; inspect StageEventHandler before treating it as missing"))
    return dict(file=path, substage_index=sub_index, substage_id=stage.get("id", sub_index),
                scenario=scenario, source=source, line=line, choices=choices,
                driver=stage.get("driver", "Action"), scenario_ref=stage.get("scenarioRef"),
                basic_information=stage.get("BasicInformation"), time_pool_refs=array(stage.get("TimePoolRef")),
                auto_advance_on_clear=stage.get("AutoAdvanceOnClear"), triggers=array(stage.get("Trigger")),
                spawn_points=point_rows, waves=wave_rows, following_dependencies=follows)


def reachability(root, files, parse_tree=None):
    indexed = defaultdict(list)
    missing, duplicates = [], []
    read_tree = parse_tree or (lambda path: ET.parse(path).getroot())
    list_root = read_tree(root / "data/stages/list.xml")
    folders = [node.text for node in list_root.findall("stages")]
    counts = Counter(folders)
    duplicates = [{"folder": folder, "count": count} for folder, count in counts.items() if count > 1]
    for folder in dict.fromkeys(folders):
        index_file = root / "data/stages" / folder / "__list__.xml"
        for entry in read_tree(index_file).findall("StageInfo"):
            relative = f"data/stages/{folder}/{entry.findtext('Name')}.xml"
            indexed[relative].append({"index": index_file.relative_to(root).as_posix(), "type": entry.findtext("Type")})
            if not (root / relative).exists() and entry.findtext("Type") != "外交地图":
                missing.append(relative)
    roster_path = root / "data/arena/meta_teams.json"
    roster_sources = set()
    if roster_path.exists():
        roster_sources = {"data/stages/" + team["sourceStage"] for team in json.loads(roster_path.read_text("utf-8-sig")).get("teams", [])}
    result = []
    for relative in files:
        if relative in indexed:
            mode, evidence = "indexed", indexed[relative]
        elif relative == "data/stages/特殊/教学关卡.xml":
            mode, evidence = "direct-load", ["scripts/类定义/org/flashNight/neur/Server/SaveManager.as:2628"]
        else:
            mode, evidence = "unindexed-needs-entry-proof", []
        result.append(dict(file=relative, reachability=mode, evidence=evidence,
                           derived_arena_roster_source=relative in roster_sources))
    return dict(files=result, duplicate_folder_entries=duplicates, non_diplomacy_missing=missing)


def json_sources(value, source):
    if isinstance(value, dict):
        return AuthoredObject({key: json_sources(child, source + "." + key) for key, child in value.items()}, source=source)
    if isinstance(value, list):
        return [json_sources(child, source + f"[{index}]") for index, child in enumerate(value)]
    return value


def audit_books(root, registry):
    """Keep generated StageInfo inputs separate from authoring sources and pools."""
    catalog, records, events, pools, topology = [], [], [], [], []
    active_files = {"cf6-sting.runtime.json", "cf6-type61.runtime.json", "repair-campus.runtime.json",
                    "lee-trial.json", "wasteland-recruit.json"}
    for path in sorted((root / "data/stages/books").glob("*.json")):
        raw = path.read_bytes()
        data = json.loads(raw.decode("utf-8-sig"))
        relative = path.relative_to(root).as_posix()
        active = path.name in active_files
        catalog.append(dict(file=relative, sha256=hashlib.sha256(raw).hexdigest(), schema=data.get("schema"),
                            kind="active-definition" if active else "authoring-source-not-counted-again",
                            maps=len(data.get("maps", data.get("stages", []))),
                            load_evidence="BookDefinition.as" if ".runtime." in path.name else "LeeTrialDefinition.as" if path.name == "lee-trial.json" else "WastelandRecruitDefinition.as" if path.name == "wasteland-recruit.json" else "data/stages/books/README.md"))
        if not active:
            continue
        materialized = json_sources(data, "$")
        for index, map_data in enumerate(materialized.get("maps", materialized.get("stages", []))):
            stage = map_data.get("stage", map_data if "Wave" in map_data else None)
            if stage is not None:
                rows, evs = substage_records(stage, relative, index, {}, registry, 0)
                records.extend(rows)
                events.extend(evs)
                topology.append(substage_topology(stage, relative, index, {}, 0))
            else:
                lists = {"enemies": map_data.get("enemies", [])}
                for key in ("addTypes", "eliteTypes"):
                    lists["wavePlan." + key] = map_data.get("wavePlan", {}).get(key, [])
                for key, references in lists.items():
                    for reference in references:
                        unit = registry.get(reference)
                        pools.append(dict(file=relative, map_index=index, field=key, reference=reference,
                                          unit_id=unit["id"], is_hostile=unit.get("is_hostile"),
                                          source_xml=map_data.get("source"), source_substage=map_data.get("subStage"),
                                          quota="seeded generator; pool alternative, not one spawn per reference"))
    return dict(catalog=catalog, stage_records=records, events=events, generator_pools=pools, topology=topology,
                summary=dict(active_definitions=sum(item["kind"] == "active-definition" for item in catalog),
                             stage_records=len(records), authored_allied_stage_records=sum(row["side"] == "ally" for row in records),
                             generator_pool_references=len(pools), allied_pool_references=sum(row["is_hostile"] is False for row in pools),
                             note="BookBossEncounter/vehicle/arena/Warlord actors are separate runtime admissions, not inferred as ordinary wave reinforcements."))


def write_csv(path, rows, columns):
    with path.open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=columns, extrasaction="ignore")
        writer.writeheader()
        for row in rows:
            writer.writerow({key: json.dumps(row.get(key), ensure_ascii=False) if isinstance(row.get(key), (dict, list)) else row.get(key) for key in columns})


def audit(root, output):
    registry = UnitRegistry.load(root)
    files, records, events, invalid, manifests = [], [], [], [], []
    topology, time_pools = [], []
    substage_count, xml_enemy_nodes = 0, 0
    for path in sorted((root / "data/stages").rglob("*.xml")):
        tree, digest = parse_xml(path)
        relative = path.relative_to(root).as_posix()
        invalid.extend(validate_fields(tree, relative))
        manifests.append(dict(file=relative, sha256=digest, root=tree.tag))
        if tree.tag != "GameStage":
            continue
        files.append(relative)
        xml_enemy_nodes += len(list(tree.iter("Enemy")))
        for pool in tree.findall("TimePools/TimePool"):
            for value, choices in variants(pool):
                time_pools.append(dict(file=relative, source=META[id(pool)]["path"],
                                       line=META[id(pool)]["line"], value=value, choices=choices))
        for index, substage in enumerate(tree.findall("SubStage")):
            substage_count += 1
            for scenario, (data, choices) in enumerate(variants(substage)):
                rows, evs = substage_records(data, relative, index, choices, registry, scenario)
                records.extend(rows)
                events.extend(evs)
                topology.append(substage_topology(data, relative, index, choices, scenario))
    reach = reachability(root, files)
    books = audit_books(root, registry)
    summaries = []
    grouped = defaultdict(list)
    for row in records:
        if row["owner"] == "wave":
            grouped[(row["file"], row["substage_index"], row["substage_id"], row["scenario"])].append(row)
    for (file, sub_index, sub_id, scenario), group in grouped.items():
        for difficulty in DIFFICULTIES:
            active = [row for row in group if difficulty in row["active_difficulties"]]
            allies = [row for row in active if row["side"] == "ally"]
            if not allies:
                continue
            ordinary = [row for row in allies if row["actor_role"] == "ordinary"]
            managed = [row for row in allies if not row["shared_exempt"]]
            quota = lambda rows: sum(row["effective_finite_quota"] or 0 for row in rows)
            counted = lambda row: not row["unit_no_count"] and not (row["local_no_count"] if numeric(row["spawn_index"]) and row["spawn_index"] >= 0 else row["map_no_count"])
            by_wave = defaultdict(list)
            for row in active:
                by_wave[row["wave_index"]].append(row)
            summaries.append(dict(file=file, substage_index=sub_index, substage_id=sub_id,
                                  scenario=scenario, choices=group[0]["choices"], difficulty=difficulty,
                                  cumulative_ally_quota=quota(allies), ordinary_ally_quota=quota(ordinary),
                                  managed_ally_quota=quota(managed), exempt_ally_quota=quota([row for row in allies if row["shared_exempt"]]),
                                  cumulative_enemy_quota=quota([row for row in active if row["side"] == "hostile"]),
                                  counted_enemy_quota=quota([row for row in active if row["side"] == "hostile" and counted(row)]),
                                  shared_cap=allies[0]["shared_cap"],
                                  ally_waves=sorted(set(row["wave_index"] for row in allies)),
                                  ordinary_ally_waves=sorted(set(row["wave_index"] for row in ordinary)),
                                  protected_names=sorted(set(str(row["instance_name"] or row["name"]) for row in allies if row["actor_role"] != "ordinary")),
                                  per_wave=[dict(wave=wi, ally_quota=quota([r for r in rows if r["side"] == "ally"]),
                                                 ordinary_quota=quota([r for r in rows if r["side"] == "ally" and r["actor_role"] == "ordinary"]),
                                                 enemy_quota=quota([r for r in rows if r["side"] == "hostile"]),
                                                 counted_enemy_quota=quota([r for r in rows if r["side"] == "hostile" and counted(r)]),
                                                 duration=rows[0]["duration"], finish_requirement=rows[0]["finish_requirement"])
                                            for wi, rows in sorted(by_wave.items())],
                                  risk="repeated-ordinary-reinforcement" if len(set(row["wave_index"] for row in ordinary)) > 1
                                  else "single-wave-large-allied-group" if quota(ordinary) > 6 else "finite-small-group-or-actors"))
    boundaries = []
    event_groups = defaultdict(list)
    for event in events:
        event_groups[(event["file"], event["substage_index"], event["scenario"])].append(event)
    for group in event_groups.values():
        for before in group:
            if not before["dialogue_count"] or before["event_name"] not in ("Start", "WaveFinished"):
                continue
            target = 0 if before["event_name"] == "Start" else before["parameters"][0] + 1 if before["parameters"] and numeric(before["parameters"][0]) else None
            after = [event for event in group if event["event_name"] == "WaveStarted" and event["parameters"] == [target] and event["dialogue_count"]]
            if after:
                boundaries.append(dict(file=before["file"], substage_index=before["substage_index"],
                                       before=before, after=after, proof="source-reachable; native playback not executed"))
    allies = [row for row in records if row["side"] == "ally"]
    unique = lambda rows: set((row["file"], row["source"]) for row in rows)
    summary = dict(game_stage_xml_count=len(files), substage_count=substage_count,
                   authored_enemy_elements=xml_enemy_nodes, resolved_records=len(records),
                   ally_stage_count=len(set(row["file"] for row in allies)),
                   authored_enemy_elements_with_possible_ally=len(unique(allies)),
                   resolved_ally_records=len(allies),
                   ally_numeric_point_authored_entries=len(unique([row for row in allies if numeric(row["spawn_index"]) and row["spawn_index"] >= 0])),
                   ally_entry_records_by_spawn_path=dict(Counter(row["spawn_path"] for row in allies)),
                   unclassified_entries=len(unique([row for row in records if row["side"] == "unclassified"])),
                   event_count=len(events), events_by_name=dict(Counter(row["event_name"] for row in events)),
                   dialogue_enemy_events=sum(row["same_event_dialogue_enemy"] for row in events),
                   dialogue_terminal_events=sum(row["same_event_dialogue_terminal"] for row in events),
                   dialogue_boundary_collisions=len(boundaries), capacity_validation_errors=invalid,
                   note="Quotas are finite authored totals, not measured alive peaks. Scenarios and difficulties are alternatives, never summed.")
    summary["ally_substages"] = len(set((row["file"], row["substage_index"]) for row in allies))
    summary["wave_ally_substages"] = len(set((row["file"], row["substage_index"]) for row in allies if row["owner"] == "wave"))
    summary["repeated_ordinary_reinforcement_substages"] = len(set(
        (row["file"], row["substage_index"]) for row in summaries if row["risk"] == "repeated-ordinary-reinforcement"))
    summary["topology"] = dict(
        resolved_substage_scenarios=len(topology), time_pool_definitions=len(time_pools),
        time_pool_ref_substages=len(set((r["file"], r["substage_index"]) for r in topology if r["time_pool_refs"])),
        empty_wave_sources=len(set((r["file"], w["source"]) for r in topology for w in r["waves"] if w["empty_enemy_group"])),
        hidden_spawn_point_sources=len(set((r["file"], p["source"]) for r in topology for p in r["spawn_points"]
                                          if isinstance(p["value"], dict) and p["value"].get("Hide"))),
        following_event_sources=len(set((r["file"], f["source"]) for r in topology for f in r["following_dependencies"])))
    for relative in ("data/units/units.json", "data/arena/meta_teams.json"):
        path = root / relative
        if path.exists():
            manifests.append(dict(file=relative, sha256=hashlib.sha256(path.read_bytes()).hexdigest(), root="dependency"))
    manifests.extend(dict(file=item["file"], sha256=item["sha256"], root="book-definition") for item in books["catalog"])
    manifests.sort(key=lambda item: item["file"])
    context = dict(input_root=str(root), input_tree_sha256=hashlib.sha256(
        json.dumps(manifests, ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest(),
        tools=[dict(file=path.name, sha256=hashlib.sha256(path.read_bytes()).hexdigest())
               for path in (Path(__file__), Path(__file__).with_name("unit_registry.py"))],
        runtime_semantics="XMLParser + StageInfo + StageEvent; static alternatives only, no expressions executed",
        source_reference_scan="Use the separate literal-reference evidence for direct loads; index absence alone does not prove unreachability")
    if (root / ".git").exists():
        identity = subprocess.run(["git", "-C", str(root), "rev-parse", "HEAD"], capture_output=True, text=True)
        context["working_tree_head"] = identity.stdout.strip() if identity.returncode == 0 else None
    output.mkdir(parents=True, exist_ok=True)
    summary["special_modes"] = books["summary"]
    payloads = {"summary.json": summary, "spawn-records.json": records, "events.json": events,
                "substage-scenarios.json": summaries, "dialogue-boundaries.json": boundaries,
                "reachability.json": reach, "input-manifest.json": manifests,
                "unclassified-records.json": [row for row in records if row["side"] == "unclassified"],
                "book-definitions.json": books, "audit-context.json": context,
                "substage-topology.json": topology, "time-pools.json": time_pools}
    for name, data in payloads.items():
        (output / name).write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", "utf-8")
    write_csv(output / "spawn-records.csv", records,
              ["file", "substage_index", "substage_id", "scenario", "owner", "wave_index", "entry_index", "source", "line",
               "side", "type", "name", "sprite", "hostility_source", "hostility_value", "quantity_authored", "effective_finite_quota",
               "active_difficulties", "spawn_path", "spawn_index", "x", "y", "local_cap", "shared_cap", "shared_exempt",
               "instance_name", "actor_role", "actor_reasons", "risk", "choices"])
    write_csv(output / "substage-scenarios.csv", summaries,
              ["file", "substage_index", "substage_id", "scenario", "difficulty", "cumulative_ally_quota", "ordinary_ally_quota",
               "managed_ally_quota", "exempt_ally_quota", "cumulative_enemy_quota", "counted_enemy_quota", "shared_cap", "ally_waves", "ordinary_ally_waves",
               "protected_names", "risk", "choices", "per_wave"])
    return summary


def main():
    parser = argparse.ArgumentParser(__doc__)
    parser.add_argument("--repo-root", type=Path, default=ROOT)
    parser.add_argument("--audit-output", type=Path, help="Optional detailed audit outside the runtime data directory")
    args = parser.parse_args()
    root = args.repo_root.resolve()
    if args.audit_output:
        result = audit(root, args.audit_output.resolve())
        print(json.dumps(result, ensure_ascii=False))
        return 1 if result["capacity_validation_errors"] else 0
    errors, count = [], 0
    for path in sorted((root / "data/stages").rglob("*.xml")):
        tree, _ = parse_xml(path)
        errors.extend(validate_fields(tree, path.relative_to(root).as_posix()))
        count += 1
    print(json.dumps(dict(ok=not errors, xml_files=count, errors=errors), ensure_ascii=False))
    return 1 if errors else 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, ET.ParseError, expat.ExpatError) as error:
        raise SystemExit(str(error))
