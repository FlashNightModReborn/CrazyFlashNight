#!/usr/bin/env python3
"""Branch-aware spawn geometry audit. Static source evidence, never a Flash verdict.

Uses validate-stage-ally-capacity's XML/CaseSwitch/provenance/identity parser and
source-boundary-check's even-odd geometry. Outputs are explicit and portable.
Historical exceptions match a spatial fingerprint, not an entire filename.
"""
import argparse
import bisect
from collections import Counter, defaultdict
import hashlib
import html
import importlib.util
import json
import math
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
TOOLS = Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS))


def module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


CAP = module("spawn_capacity_parser", TOOLS / "validate-stage-ally-capacity.py")
GEO = module("spawn_boundary_geometry", TOOLS / "cf6-roguelike-content/placement-review/source-boundary-check.py")
BASELINE = "090146ec153209ebb09f4f8e026ba5a710e90b82"
BASELINE_TREE = "879e636c748d3802fc55ea0617b6f785e0c62f7f"
EXCEPTIONS = "data/stages/spawn-visibility-exceptions.json"
ACTIVE_BOOKS = ("cf6-sting.runtime.json", "cf6-type61.runtime.json", "repair-campus.runtime.json",
                "lee-trial.json", "wasteland-recruit.json")
DEFAULT_ENV = dict(Xmin=50, Xmax=1750, Ymin=330, Ymax=600, Width=1750, Height=600,
                   collisionPolygons=[], LeftSpawnLine=None, RightSpawnLine=None)
HIGH = {"beyond_ring", "inside_collision_polygon", "invalid_coordinate", "start_fixed_visible",
        "legacy_front", "narrow_back_outside"}
SCENE = "scripts/类定义/org/flashNight/arki/scene/"
SOURCES = [SCENE + name + ".as" for name in (
    "WaveSpawner", "WaveSpawnWheel", "WaveSpawnLedger", "StageManager", "StageInfo", "StageEvent",
    "StageEventHandler", "SceneManager", "SceneCollisionManager", "BookRunRules", "BookDefinition",
    "Cf6BossEncounter", "Cf6SoldierRoster", "Cf6SoldierActions", "Cf6SoldierSignals", "Cf6FieldCombatData",
    "WastelandRecruitService", "WastelandRecruitRules")]
SOURCES += ["scripts/类定义/org/flashNight/arki/" + path for path in (
    "camera/HorizontalScroller.as", "camera/ZoomController.as", "spatial/move/Mover.as",
    "collision/CollisionLayerRenderer.as", "weather/EnvironmentConfig.as")]
SOURCES += ["scripts/逻辑/关卡系统/关卡系统_lsy_场景转换.as", "tools/asloader-modules.json"]


def digest(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True,
                                    separators=(",", ":")).encode()).hexdigest()


def obj(value):
    return value if isinstance(value, dict) else {}


def finite(value):
    return type(value) in (int, float) and math.isfinite(value)


class Inputs:
    """Read current files or a frozen Git tree; no second checkout or disk copy."""
    def __init__(self, root, revision=None):
        self.root, self.revision, self.cache = root, revision, {}
        self.names = None
        self.tree = None
        if revision:
            self.revision = subprocess.check_output(["git", "-C", str(root), "rev-parse", revision + "^{commit}"], text=True).strip()
            self.tree = subprocess.check_output(["git", "-C", str(root), "rev-parse", self.revision + "^{tree}"], text=True).strip()
            names = subprocess.check_output(["git", "-C", str(root), "ls-tree", "-rz", "--name-only", self.revision]).decode().split("\0")
            self.names = set(filter(None, names))
            wanted = sorted(n for n in self.names if n.endswith(".as") or (n.startswith("data/stages/") and n.endswith(".xml")) or
                            n in SOURCES or n in {"data/environment/stage_environment.xml", "data/units/units.json", "data/arena/meta_teams.json",
                            EXCEPTIONS, "data/stages/books/cf6-sting.json", "data/stages/books/cf6-type61.json"} or
                            n in {"data/stages/books/" + b for b in ACTIVE_BOOKS})
            if any("\n" in n for n in wanted):
                raise ValueError("newline in Git input path")
            request = "".join(self.revision + ":" + n + "\n" for n in wanted).encode()
            result = subprocess.run(["git", "-C", str(root), "cat-file", "--batch"], input=request,
                                    capture_output=True, check=True, timeout=120).stdout
            at = 0
            for name in wanted:
                end = result.index(b"\n", at)
                header = result[at:end].split()
                if len(header) != 3 or header[1] != b"blob":
                    raise ValueError("unavailable frozen input: " + name)
                size = int(header[2]); at = end + 1
                self.cache[name] = result[at:at + size]; at += size + 1

    def read(self, path):
        rel = path.relative_to(self.root).as_posix()
        if self.revision and rel in self.names:
            if rel not in self.cache:
                self.cache[rel] = subprocess.check_output(["git", "-C", str(self.root), "show", self.revision + ":" + rel])
            return self.cache[rel]
        if self.revision:
            raise FileNotFoundError(rel + " is absent from frozen input tree")
        return path.read_bytes()

    def exists(self, path):
        return path.relative_to(self.root).as_posix() in self.names if self.revision else path.exists()

    def files(self, prefix, suffix):
        return ([self.root / n for n in sorted(self.names) if n.startswith(prefix + "/") and n.endswith(suffix)]
                if self.revision else sorted((self.root / prefix).rglob("*" + suffix)))

    def xml(self, path):
        return CAP.parse_xml(path, self.read(path))


def json_with_locations(path, inputs=None):
    """Use the stdlib decoder; attach object-start lines to the shared AuthoredObject."""
    text = (inputs.read(path) if inputs else path.read_bytes()).decode("utf-8-sig")
    decoder, starts = json.JSONDecoder(), [0] + [m.end() for m in re.finditer("\n", text)]

    def skip(index):
        while index < len(text) and text[index].isspace():
            index += 1
        return index

    def read(index, source):
        index = skip(index)
        if text[index] == "{":
            result = CAP.AuthoredObject(source=source, line=bisect.bisect_right(starts, index))
            index = skip(index + 1)
            while text[index] != "}":
                key, index = decoder.raw_decode(text, index)
                index = skip(index)
                if text[index] != ":":
                    raise ValueError("invalid JSON object separator")
                result[key], index = read(index + 1, source + "." + key)
                index = skip(index)
                if text[index] == ",":
                    index = skip(index + 1)
                elif text[index] != "}":
                    raise ValueError("invalid JSON object terminator")
            return result, index + 1
        if text[index] == "[":
            result, index = [], skip(index + 1)
            while text[index] != "]":
                value, index = read(index, source + "[" + str(len(result)) + "]")
                result.append(value)
                index = skip(index)
                if text[index] == ",":
                    index = skip(index + 1)
                elif text[index] != "]":
                    raise ValueError("invalid JSON array terminator")
            return result, index + 1
        return decoder.raw_decode(text, index)

    # Validate the complete input (also rejects trailing bytes), then locate it.
    json.loads(text)
    return read(0, "$")[0]


def load_environments(root, inputs):
    tree, _ = inputs.xml(root / "data/environment/stage_environment.xml")
    result = {}
    for node in tree.findall("Environment"):
        raw = CAP.variants(node)[0][0]
        env = dict(DEFAULT_ENV)
        for key in DEFAULT_ENV:
            if key != "collisionPolygons" and key in raw:
                env[key] = raw[key]
        env["collisionPolygons"] = polygons(raw.get("Collision"))
        result[str(raw.get("BackgroundURL", "")).split("/")[-1]] = env
    return result


def polygons(raw):
    result = []
    for collision in CAP.array(raw):
        points = []
        for point in CAP.array(obj(collision).get("Point")):
            if not isinstance(point, str):
                raise ValueError("Collision.Point must be an x,y string")
            xy = [float(v) for v in point.split(",")]
            if len(xy) != 2 or not all(math.isfinite(v) for v in xy):
                raise ValueError("invalid Collision.Point: " + point)
            points.append(xy)
        if points:
            result.append(points)
    return result


def environment_for(basic, environments):
    background = str(basic.get("Background", "")).split("/")[-1]
    env = dict(environments.get(background, DEFAULT_ENV))
    env["background"] = background
    env["environment_origin"] = "stage_environment.xml" if background in environments else "EnvironmentConfig default"
    override = obj(basic.get("Environment"))
    if override.get("Default") is True:
        # StageInfo supplies Chinese Width/Height keys; parseEnvironmentInfo uses
        # English keys and therefore inherits the existing background dimensions.
        override = {k: DEFAULT_ENV[k] for k in ("Xmin", "Xmax", "Ymin", "Ymax")}
    for key in ("Xmin", "Xmax", "Ymin", "Ymax", "Width", "Height"):
        if key in override and finite(override[key]):
            env[key] = override[key]
    for key in ("LeftSpawnLine", "RightSpawnLine"):
        if override.get(key):
            env[key] = override[key]
    if override.get("Collision"):
        env["collisionPolygons"] = polygons(override["Collision"])
    if override:
        env["environment_origin"] += " + BasicInformation.Environment"
    return env


def viewport(env, px, py, width=1024, scale=1.0, facing="right", height=576):
    """HorizontalScroller.composeFrame initial snap, bounds and integer writeback."""
    stage_h = height - 64
    offset = 100 / max(scale * .5, 1)
    x = width * .5 + (-offset if facing == "right" else offset) - px * scale
    y = stage_h - 100 - py * scale
    x = min(0, max(math.ceil(width - env["Width"] * scale), x)) if width < env["Width"] * scale else 0
    y = min(0, max(math.ceil(stage_h - env["Height"] * scale), y)) if stage_h < env["Height"] * scale else 0
    x = math.ceil(x - .5) if x < 0 else math.floor(x + .5)
    y = math.ceil(y - .5) if y < 0 else math.floor(y + .5)
    return dict(left=-x / scale, right=(width - x) / scale, top=-y / scale,
                bottom=(stage_h - y) / scale, scale=scale, width=width, facing=facing,
                followingPlayer=True, available=True)


def visible(x, y, view):
    return view["left"] <= x <= view["right"] and view["top"] <= y <= view["bottom"]


def near_player(x, y, px, py):
    # A declared audit risk envelope, not a claim about every weapon's lethal range.
    return abs(x - px) < 160 and abs(y - py) < 64


def line_points(env, side):
    line = obj(env.get("LeftSpawnLine" if side == "left" else "RightSpawnLine"))
    if line:
        box = [line.get(k) for k in ("x0", "y0", "x1", "y1")]
    else:
        box = ([env["Xmin"], env["Ymin"], env["Xmin"] + 50, env["Ymax"]] if side == "left" else
               [env["Xmax"] - 50, env["Ymin"], env["Xmax"], env["Ymax"]])
    if not all(finite(x) for x in box):
        return []
    x0, y0, x1, y1 = box
    return [[x0, y0], [x1, y1], [x0, y1], [x1, y0], [(x0 + x1) / 2, (y0 + y1) / 2]]


def legacy_dynamic_points(row, stage):
    """Finite probes of the frozen legacy formula; not an exhaustive random proof."""
    e, p, index = stage["environment"], stage["player"], row["spawn_index"]
    if index == "front":
        margin = 30 if e["Ymax"] - e["Ymin"] > 200 else 0
        ys = [e["Ymin"] + margin, e["Ymin"] + margin + max(0, e["Ymax"] - e["Ymin"] - 60 - 2 * margin - 1)]
        return [[min(e["Xmax"], x), y + 60 if abs(p[1] - y) < 30 else y]
                for x in (p[0] + 150, p[0] + 699) for y in ys]
    if index == "back":
        xs = [1024, e["Xmax"] - 201] if e["Xmax"] > 1224 else [e["Xmax"] - 49, e["Xmax"]]
        return [[x, y] for x in xs for y in (e["Ymin"] + 30, e["Ymax"] - 30)]
    sides = [index] if index in ("left", "right") else ["left", "right"]
    return [p for side in sides for p in line_points(e, side)]


def spatial_row(raw, stage, entry=None, slot=None):
    row = dict(raw)
    row.pop("parameters", None)
    entry = obj(entry)
    para = raw.get("parameters", {})
    row["stage_key"] = stage["key"]
    row["reachability"] = stage["reachability"]
    row["background"] = stage["environment"]["background"]
    row["entry_animation"] = para.get("登场动画")
    row["focus_hud_role"] = para.get("focusHudRole")
    row["origin"] = stage["origin"]
    row["map_id"] = stage.get("map_id")
    row["fixed_slot"] = slot is not None
    if slot is not None:
        row["x"], row["y"] = slot.get("x"), slot.get("y")
        row["source"] = getattr(slot, "source", raw["source"] + ".Parameters.cf6FixedSlots")
        row["line"] = getattr(slot, "line", raw.get("line"))
        row["slot_identity"] = obj(slot.get("parameters")).get("cf6UnitIdentity")
        row["slot_ordinal"] = slot.get("ordinal")
        row["parent_spawn_index"] = row["spawn_index"]
    point = {}
    index = row["spawn_index"]
    if finite(index) and int(index) == index and 0 <= index < len(stage["spawn_points"]):
        point = stage["spawn_points"][int(index)]
    row["point_identifier"] = point.get("Identifier")
    row["point_bias"] = [point.get("BiasX", 0), point.get("BiasY", 0)]
    fixed = finite(row.get("x")) and finite(row.get("y"))
    has_slots = bool(para.get("cf6FixedSlots")) and slot is None
    row["semantic"] = "fixed" if fixed or row["owner"] == "event" or row["entry_animation"] or has_slots else (
        "portal" if point.get("Identifier") or index == "door" or entry.get("podId") else
        "fixed" if point else "edge_dynamic")
    samples, risks = [], []
    if fixed:
        samples = [[row["x"], row["y"]]]
        row["resolution"] = "verbatim-fixed-slot" if slot is not None else "verbatim-explicit"
    elif has_slots:
        row["resolution"] = "fixed-slot-parent-see-child-records"
    elif point:
        row["resolution"] = "authored-point"
        px, py = point.get("x"), point.get("y")
        if finite(px) and finite(py):
            py += CAP.number_or(point.get("Offset"), 2) if point.get("Identifier") else 0
            samples = [[px, py]]
            bx, by = point.get("BiasX", 0), point.get("BiasY", 0)
            if finite(bx) and finite(by) and bx and by:
                samples += [[px + dx, py + dy] for dx in (-bx, bx) for dy in (-by, by)]
        else:
            risks.append("invalid_coordinate")
    elif index == "door":
        row["resolution"] = "runtime-exit-bounds"
    elif finite(index) and index >= 0:
        row["resolution"] = "missing-point"
        risks.append("invalid_coordinate")
    else:
        row["resolution"] = "legacy-dynamic-probes"
        samples = legacy_dynamic_points(row, stage)
    # Non-numeric authored coordinates trigger legacy fallback; retain this as an
    # explicit configuration defect rather than silently treating them as absent.
    if ("x" in entry and not finite(entry["x"])) or ("y" in entry and not finite(entry["y"])):
        risks.append("invalid_coordinate")
    if ("x" in entry) != ("y" in entry):
        risks.append("invalid_coordinate")
    env = stage["environment"]
    probes = []
    for x, y in samples:
        if not finite(x) or not finite(y):
            risks.append("invalid_coordinate")
            continue
        zone, collision = GEO.classify_point(x, y, env)
        probes.append(dict(x=x, y=y, zone=zone, inside_collision_polygon=collision))
        if zone != "inside_walk":
            risks.append(zone)
        if collision:
            risks.append("inside_collision_polygon")
    row["samples"] = probes
    row["world"] = samples[0] if samples and row["resolution"] != "legacy-dynamic-probes" else None
    row["distance"] = (dict(abs_dx=round(abs(samples[0][0] - stage["player"][0]), 4),
                             abs_dy=round(abs(samples[0][1] - stage["player"][1]), 4),
                             euclidean=round(math.hypot(samples[0][0] - stage["player"][0], samples[0][1] - stage["player"][1]), 4))
                       if samples else None)
    view_risks = dict(visible=[], near_player=[])
    for key, view in stage["viewports"].items():
        pos = stage["standpoints"][key.split("/")[0]]
        vis = any(visible(p["x"], p["y"], view) for p in probes)
        near = any(near_player(p["x"], p["y"], *pos) for p in probes)
        if vis:
            view_risks["visible"].append(key)
        if near:
            view_risks["near_player"].append(key)
    row["view_risks"] = view_risks
    initial = stage["viewports"]["initial/1024/1/right"]
    initial_visible = any(visible(p["x"], p["y"], initial) for p in probes)
    row["blocking_dialogue"] = stage["dialogue_waves"].get(str(row["wave_index"])) if row["owner"] == "wave" else None
    if fixed and row["blocking_dialogue"] and row["delay_ms"] <= 1000 and initial_visible:
        risks.append("start_fixed_visible" if row["blocking_dialogue"] == "Start" else "wave_dialogue_fixed_visible")
    if row["semantic"] == "edge_dynamic" and any(view_risks.values()):
        risks.append("dynamic_visible_or_near")
    if index == "front" and not fixed:
        risks.append("legacy_front")
    if index == "back" and env["Width"] <= 1440 and any(p["zone"] != "inside_walk" for p in probes):
        risks.append("narrow_back_outside")
    repeated = row.get("wave_index", 0) > 0 or row.get("delay_ms", 0) > 1000 or row.get("quantity_effective", 1) > 1
    if (fixed or point) and not point.get("Identifier") and not row["entry_animation"] and repeated and not slot:
        risks.append("unexplained_fixed_or_point")
    row["risks"] = sorted(set(risks))
    row["recommendation"] = ("保留固定席位与 cf6BirthX/Z；原生核验" if row["fixed_slot"] else
                             "保留显式坐标；待演出/玩法裁决" if fixed else
                             "保留出口中心；检查载体和偏移" if point else
                             "统一 resolver；原生核验可见性与安全间距")
    return row


def collect_stage(stage, file, index, choices, scenario, registry, envs, reach, origin, map_data=None):
    basic = obj(stage.get("BasicInformation"))
    env = environment_for(basic, envs)
    px, py = basic.get("PlayerX"), basic.get("PlayerY")
    if not finite(px) or not finite(py):
        px, py = env["Xmin"] + 50, env["Ymin"] + 60
    key = file + "#" + str(index) + "/" + str(scenario)
    points = [obj(p) for p in CAP.array(obj(stage.get("SpawnPoint")).get("Point"))]
    dialogue_waves = {}
    for event in CAP.array(stage.get("Event")):
        if not isinstance(event, dict) or not event.get("Dialogue"):
            continue
        if event.get("EventName") == "Start":
            dialogue_waves["0"] = "Start"
        elif event.get("EventName") == "WaveFinished":
            params = CAP.array(event.get("Parameter"))
            if params and finite(params[0]):
                dialogue_waves[str(int(params[0]) + 1)] = "WaveFinished"
    context = dict(key=key, file=file, substage_index=index, substage_id=stage.get("id", index),
                   scenario=scenario, choices=choices, reachability=reach, origin=origin,
                   map_id=obj(map_data).get("id"), environment=env, player=[px, py],
                   animation=basic.get("Animation"), dialogue_waves=dialogue_waves, spawn_points=points,
                   standpoints=dict(initial=[px, py], left=[env["Xmin"] + 1, py], right=[env["Xmax"] - 1, py]), viewports={})
    for stand, position in context["standpoints"].items():
        for width in (1024, 1366):
            for scale in (1.0, .85, 1.25):
                for facing in ("right", "left"):
                    ident = f"{stand}/{width}/{scale:g}/{facing}"
                    context["viewports"][ident] = viewport(env, *position, width, scale, facing)
    raw, events = CAP.substage_records(stage, file, index, choices, registry, scenario)
    entries = {}
    for wave in CAP.array(obj(stage.get("Wave")).get("SubWave")):
        for entry in CAP.array(obj(obj(wave).get("EnemyGroup")).get("Enemy")):
            if isinstance(entry, dict):
                entries[getattr(entry, "source", "")] = entry
    for event in CAP.array(stage.get("Event")):
        for entry in CAP.array(obj(event).get("Enemy")):
            if isinstance(entry, dict):
                entries[getattr(entry, "source", "")] = entry
    rows = []
    for r in raw:
        entry = entries.get(r["source"], {})
        rows.append(spatial_row(r, context, entry))
        for slot in CAP.array(obj(r.get("parameters")).get("cf6FixedSlots")):
            rows.append(spatial_row(r, context, entry, slot))
    # CF6 support groups use StageEvent.executeEnemy, including nextPhase groups.
    def support(plan):
        for group in CAP.array(obj(plan).get("groups")):
            for i, entry in enumerate(CAP.array(obj(group).get("enemies"))):
                side, para = CAP.allegiance(entry, registry)
                r = dict(file=file, substage_index=index, substage_id=context["substage_id"], scenario=scenario,
                         choices=choices, owner="boss-support", wave_index=-1, entry_index=i,
                         source=getattr(entry, "source", "$.bossEncounter"), line=getattr(entry, "line", None),
                         spawn_index=entry.get("SpawnIndex", -1), x=entry.get("x"), y=entry.get("y"),
                         quantity_effective=entry.get("Quantity", 1), interval_ms=0, delay_ms=0,
                         active_difficulties=list(CAP.DIFFICULTIES), parameters=para, **side)
                rows.append(spatial_row(r, context, entry))
                for slot in CAP.array(para.get("cf6FixedSlots")):
                    rows.append(spatial_row(r, context, entry, slot))
        if obj(plan).get("nextPhase"):
            support(plan["nextPhase"])
    support(obj(map_data).get("bossEncounter"))
    # Geometry coverage includes actors without Enemy entries (empty CF6 rooms,
    # player/merchant anchors and unreferenced SpawnPoints). Keep their side and
    # owner distinct, so they never count as enemy quotas or R1 fixed actors.
    anchors = [("player", basic, dict(x=px, y=py))]
    anchors += [("spawn-point", p, p) for p in points]
    anchors += [("instance", p, p) for p in CAP.array(obj(stage.get("Instances")).get("Instance")) if isinstance(p, dict)]
    for ai, (kind, authored, entry) in enumerate(anchors):
        source, line = CAP.source_of(authored, f"$.SubStage[{index}].{kind}[{ai}]")
        r = dict(file=file, substage_index=index, substage_id=context["substage_id"], scenario=scenario,
                 choices=choices, owner=kind, wave_index=-1, entry_index=ai, source=source, line=line,
                 spawn_index=-1, x=entry.get("x"), y=entry.get("y"), side="non-combat-anchor", name=entry.get("Identifier"),
                 quantity_effective=1, interval_ms=0, delay_ms=0, active_difficulties=[], parameters={})
        row = spatial_row(r, context, entry)
        row["recommendation"] = "仅几何台账；核对原始载体/玩家出生与场景初始化，不当作敌军配额"
        rows.append(row)
    return context, rows, events


def generated_book_stages(data, name):
    """Enumerate spatial alternatives, not generated counts or a sampled random run."""
    for index, map_data in enumerate(data.get("maps", data.get("stages", []))):
        stage = map_data.get("stage", map_data if "Wave" in map_data else None)
        if stage is not None:
            yield index, stage, map_data, "authored-book"
            continue
        source = getattr(map_data, "source", f"$.maps[{index}]")
        if name == "repair-campus.runtime.json":
            refs = [dict(SpawnIndex="right", IsHostile=True)]
            if obj(data.get("bossEncounter")).get("mapIndex") == index:
                refs += [dict(SpawnIndex=side, IsHostile=True) for side in ("right", "left")]
            point_list = []
        else:
            refs = [dict(SpawnIndex=r.get("spawnIndex", -1), IsHostile=True,
                         **{k: r[k] for k in ("x", "y") if k in r}) for r in map_data.get("spawnRefs", [])]
            if not refs:
                refs = [dict(SpawnIndex="right", IsHostile=True)]
            point_list = list(map_data.get("spawnPoints", []))
            if not any(p.get("Identifier") == "出生点-钻头" for p in point_list):
                # Every possible selected anchor, not one lucky seed.
                for anchor in map_data.get("spawnRefs", [{}]):
                    refs.append(dict(SpawnIndex=len(point_list), IsHostile=True))
                    point_list.append(dict(x=anchor.get("x", 900), y=anchor.get("y", 550), Identifier="出生点-钻头"))
        enemies = [CAP.AuthoredObject(dict(r, Quantity=1, Interval=900, Delay=0),
                   source=source + ".generatedSpatialAlternative[" + str(i) + "]", line=getattr(map_data, "line", 1))
                   for i, r in enumerate(refs)]
        stage = dict(BasicInformation=dict(Background=map_data.get("background", "")),
                     SpawnPoint=dict(Point=point_list), Wave=dict(SubWave=[dict(EnemyGroup=dict(Enemy=enemies))]))
        yield index, stage, map_data, "generator-spatial-alternatives-not-quota"


def source_kind(path):
    if any(part in path for part in ("/evidence/", "/unused/", "/backup/", "/exports/")):
        return "historical"
    if "Test" in Path(path).name or "test-" in path or "fixture" in path or "test_loader" in path.lower():
        return "test"
    if any(part in path for part in ("asLoaderManifest/", "asLoaderModules/", "asLoader/frame")):
        return "generated"
    return "asset-source" if path.startswith("tools/") else "production"


def strip_comments(text):
    # Preserve line numbers and strings; no commented-out calls enter the inventory.
    pattern = r'"(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'|/\*[\s\S]*?\*/|//[^\n]*'
    return re.sub(pattern, lambda m: "\n" * m[0].count("\n") if m[0].startswith(("//", "/*")) else m[0], text)


def bypass_category(file, line, text):
    if source_kind(file) == "test":
        return "test"
    if "作弊" in file or "ModifierPanel" in file:
        return "cheat"
    if "Transform" in file or "ArmorBreak" in file:
        return "transform"
    if "NewcomerRescue" in file:
        return "performance"
    if "场景转换" in file:
        return "protagonist" if "出生配置.identifier" in text else "combat-enemy" if "敌人同伴" in text or line >= 175 else "mercenary"
    if any(name in file for name in ("MercSpawner", "佣兵刷新", "战宠")):
        return "mercenary"
    if any(name in file for name in ("主唱光剑", "敌人特殊函数", "NoahMother")):
        return "summon"
    if "ArenaCalibration" in file:
        return "calibration"
    return "combat-enemy"


def source_inventory(root, manifests, inputs):
    inventory, bypasses, missing = [], [], []
    for rel in SOURCES:
        path = root / rel
        if inputs.exists(path):
            manifests[rel] = hashlib.sha256(inputs.read(path)).hexdigest()
            inventory.append(dict(file=rel, kind=source_kind(rel), sha256=manifests[rel]))
        else:
            missing.append(rel)
    for folder in ("scripts", "tools", "flashswf", "launcher", "data"):
        for path in inputs.files(folder, ".as"):
            rel = path.relative_to(root).as_posix()
            raw = inputs.read(path)
            text = raw.decode("utf-8-sig")
            code = strip_comments(text)
            for match in re.finditer(r"_root\.加载游戏世界人物\s*\(", code):
                line = code[:match.start()].count("\n") + 1
                snippet = code[match.start():].splitlines()[:4]
                if rel == SCENE + "WaveSpawner.as":
                    continue
                manifests[rel] = hashlib.sha256(raw).hexdigest()
                bypasses.append(dict(file=rel, line=line, kind=source_kind(rel),
                                     category=bypass_category(rel, line, " ".join(snippet)),
                                     call=" ".join(snippet)[:260], sha256=manifests[rel],
                                     disposition="保留自管契约；不强行接入普通波次配额或挪动坐标"))
    return inventory, bypasses, missing


def findings_for(rows, stages):
    findings = {}
    by_stage = {s["key"]: s for s in stages}
    for r in rows:
        s = by_stage[r["stage_key"]]
        for risk in sorted(HIGH.intersection(r["risks"])):
            # A path/branch locator stays stable when unrelated text/lines change.
            ident = digest([r["file"], r["source"], r["choices"], risk])[:24]
            spatial = {k: r.get(k) for k in ("x", "y", "spawn_index", "samples", "point_identifier", "point_bias",
                       "side", "entry_animation", "fixed_slot", "active_difficulties", "delay_ms", "quantity_effective")}
            spatial.update(environment=s["environment"], player=s["player"], dialogue=r["blocking_dialogue"])
            finding = dict(id=ident, fingerprint=digest(spatial), category=risk, file=r["file"], source=r["source"],
                           line=r["line"], substage=r["substage_id"], choices=r["choices"], side=r["side"],
                           recommendation=r["recommendation"])
            findings[ident] = finding
    return sorted(findings.values(), key=lambda f: (f["file"], f["source"], f["category"], f["id"]))


def apply_exceptions(findings, path):
    errors, lookup = [], {}
    if path.exists():
        data = json.loads(path.read_text("utf-8-sig"))
        if data.get("schema") != "spawn-visibility-exceptions.v1":
            errors.append("invalid exceptions schema")
        for e in data.get("entries", []):
            if not all(e.get(k) for k in ("id", "fingerprint", "reason", "category", "review_status")):
                errors.append("exception missing required governance fields")
                continue
            if e["id"] in lookup:
                errors.append("duplicate exception " + e["id"])
            for variant in [e] + e.get("reviewed_variants", []):
                if not re.fullmatch(r"[0-9a-f]{64}", str(variant.get("fingerprint", ""))) or not isinstance(variant.get("reason"), str) or not variant["reason"].strip():
                    errors.append("invalid exception fingerprint/reason " + e["id"])
                if variant.get("review_status") not in ("source-reviewed-native-pending", "pending-native", "design-confirmed", "native-verified"):
                    errors.append("invalid exception review status " + e["id"])
            lookup[e["id"]] = e
    for f in findings:
        e = lookup.get(f["id"])
        match = next((v for v in [e] + e.get("reviewed_variants", []) if v["fingerprint"] == f["fingerprint"]), None) if e else None
        f["excepted"] = bool(match and e["category"] == f["category"])
        f["review_status"] = match.get("review_status") if f["excepted"] else "new-or-changed"
    return errors


def r1_decision(rows, stages):
    result = []
    for s in stages:
        if s["reachability"] not in ("indexed", "direct-load"):
            continue
        group = [r for r in rows if r["stage_key"] == s["key"] and "start_fixed_visible" in r["risks"]
                 and r["side"] == "hostile" and r["quantity_effective"] == 1]
        if not group:
            continue
        env, py = s["environment"], s["player"][1]
        # Existence proof within the exact camera model. Sample each critical
        # horizontal point plus both extremes; never call a geometric answer art approval.
        candidates = [env["Xmin"] + 1, env["Xmax"] - 1]
        candidates += [env["Xmin"] + (env["Xmax"] - env["Xmin"]) * i / 20 for i in range(1, 20)]
        solutions = []
        for px in candidates:
            if GEO.classify_point(px, py, env) != ("inside_walk", False):
                continue
            all_hidden = True
            for width in (1024, 1366):
                for scale in (1.0, .85, 1.25):
                    for facing in ("right", "left"):
                        v = viewport(env, px, py, width, scale, facing)
                        if any(visible(*r["world"], v) for r in group):
                            all_hidden = False
            if all_hidden:
                solutions.append(round(px, 4))
        # A point in the intersection of the leftmost and rightmost viewports
        # at a reference size is impossible to hide by PlayerX anywhere in between.
        unavoidable = []
        for width in (1024, 1366):
            for scale in (1.0, .85, 1.25):
                a = viewport(env, env["Xmin"], py, width, scale)
                b = viewport(env, env["Xmax"], py, width, scale)
                for r in group:
                    if visible(*r["world"], a) and visible(*r["world"], b):
                        unavoidable.append(dict(source=r["source"], width=width, scale=scale))
        result.append(dict(file=s["file"], substage=s["substage_id"], scenario=s["scenario"],
                           actor_count=len(group), boss_without_entry_animation=sum(r["focus_hud_role"] == "boss" and not r["entry_animation"] for r in group),
                           animation=s["animation"], sources=[r["source"] for r in group],
                           player_x_only_solvable="impossible-in-reference-view" if unavoidable else "geometric-candidate-native-pending" if solutions else "no-solution-in-bounded-scan",
                           candidate_player_x=solutions, impossibility_witnesses=unavoidable))
    unique = lambda rs: len({(r["file"], r["substage"]) for r in rs})
    count = unique(result)
    return dict(analogous_substages=count, strict_boss_without_entry_animation_substages=unique([r for r in result if r["boss_without_entry_animation"]]),
                threshold_triggered=count >= 5 or any(r["impossibility_witnesses"] for r in result),
                threshold_branch="A-requires-freeze-feasibility-review", cases=result,
                definition="indexed/direct-load; blocking Start; first wave; hostile explicit singleton; Delay<=1000; nominal 1024/scale1/right visible; scenarios deduplicated by file/SubStage",
                boundary="Position-only candidates are geometric, not visual/art approval. A->B safety downgrade is documented separately.")


def audit(root, revision=None):
    inputs = Inputs(root, revision)
    registry = CAP.UnitRegistry(json.loads(inputs.read(root / "data/units/units.json").decode("utf-8-sig")))
    envs = load_environments(root, inputs)
    manifests, stages, rows, events, xml_files, stage_files = {}, [], [], [], [], []
    for path in inputs.files("data/stages", ".xml"):
        tree, sha = inputs.xml(path)
        rel = path.relative_to(root).as_posix()
        manifests[rel] = sha
        xml_files.append(rel)
        if tree.tag == "GameStage":
            stage_files.append(rel)
            for index, node in enumerate(tree.findall("SubStage")):
                for scenario, (data, choices) in enumerate(CAP.variants(node)):
                    s, rs, es = collect_stage(data, rel, index, choices, scenario, registry, envs, "pending", "xml")
                    stages.append(s); rows.extend(rs); events.extend(es)
    reach = CAP.reachability(root, stage_files, parse_tree=lambda path: inputs.xml(path)[0])
    reach_map = {r["file"]: r["reachability"] for r in reach["files"]}
    for s in stages:
        s["reachability"] = reach_map[s["file"]]
    for r in rows:
        r["reachability"] = reach_map[r["file"]]
    books = []
    for name in ACTIVE_BOOKS:
        path = root / "data/stages/books" / name
        data = json_with_locations(path, inputs)
        rel = path.relative_to(root).as_posix()
        manifests[rel] = hashlib.sha256(inputs.read(path)).hexdigest()
        books.append(dict(file=rel, maps=len(data.get("maps", data.get("stages", []))), sha256=manifests[rel]))
        for index, stage, map_data, origin in generated_book_stages(data, name):
            s, rs, es = collect_stage(stage, rel, index, {}, 0, registry, envs, "active-book-definition", origin, map_data)
            stages.append(s); rows.extend(rs); events.extend(es)
    for rel in ("data/environment/stage_environment.xml", "data/units/units.json", "data/arena/meta_teams.json",
                "data/stages/books/cf6-sting.json", "data/stages/books/cf6-type61.json",
                "tools/validate-stage-ally-capacity.py", "tools/unit_registry.py",
                "tools/cf6-roguelike-content/placement-review/source-boundary-check.py"):
        if inputs.exists(root / rel):
            manifests[rel] = hashlib.sha256(inputs.read(root / rel)).hexdigest()
    inventory, bypasses, missing = source_inventory(root, manifests, inputs)
    findings = findings_for(rows, stages)
    errors = apply_exceptions(findings, root / EXCEPTIONS)
    errors.extend("missing required source " + p for p in missing)
    cf6 = {}
    for book in ("cf6-sting", "cf6-type61"):
        rs = [r for r in rows if r["file"].endswith(book + ".runtime.json")]
        slots = [r for r in rs if r["fixed_slot"]]
        cf6[book] = dict(maps=len({r["map_id"] for r in rs}), map_ids=sorted({str(s["map_id"]) for s in stages if s["file"].endswith(book + ".runtime.json")}),
                        records=len(rs), fixed_slots=len(slots), fixed_slot_identities=len({r["slot_identity"] for r in slots}),
                        fixed_slot_parent_spawn_indices=dict(Counter(str(r["parent_spawn_index"]) for r in slots)),
                        geometry_probe_zones=dict(Counter(p["zone"] for r in rs for p in r["samples"])),
                        fixed_coordinates_sha256=digest([[r["slot_identity"], r["x"], r["y"], r["parent_spawn_index"]] for r in slots]))
    authored = {(r["file"], r["source"]) for r in rows if r["origin"] == "xml" and r["owner"] in ("wave", "event")}
    fronts = {(r["file"], r["source"]) for r in rows if r["spawn_index"] == "front"}
    summary = dict(xml_files=len(xml_files), game_stage_xml_files=len(stage_files),
                   authored_xml_enemy_entries=len(authored), resolved_spatial_rows=len(rows),
                   xml_substages=len({(s["file"], s["substage_index"]) for s in stages if s["origin"] == "xml"}),
                   substage_scenarios=len(stages), active_book_definitions=len(books),
                   front_entries=len(fronts), front_xml_files=len({f for f, _ in fronts if f.endswith(".xml")}),
                   book_front_entries=len([p for p in fronts if p[0].endswith(".json")]),
                   risk_records=dict(Counter(k for r in rows for k in r["risks"])),
                   high_findings=len(findings), new_high_findings=sum(not f["excepted"] for f in findings),
                   active_bypasses=sum(b["kind"] in ("production", "asset-source") for b in bypasses),
                   bypass_categories=dict(Counter(b["category"] for b in bypasses if b["kind"] in ("production", "asset-source"))),
                   cf6=cf6, errors=errors,
                   boundary="Static alternatives and finite coordinate probes; no Flash/CS6 execution; quotas/scenarios never summed as alive peaks.")
    context = dict(schema="spawn-visibility-audit.v1", input_manifest_sha256=digest(manifests),
                   input_root=str(root), input_commit=inputs.revision, input_tree=inputs.tree,
                   input_mode="frozen-git-tree" if revision else "working-tree",
                   baseline_reference_commit=BASELINE, baseline_reference_tree=BASELINE_TREE,
                   exceptions_sha256=hashlib.sha256((root / EXCEPTIONS).read_bytes()).hexdigest() if (root / EXCEPTIONS).exists() else None,
                   exceptions_mode="working-tree-governance (also when auditing a frozen input revision)",
                   audit_tool_sha256=hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
                   executed_helpers=[dict(file=Path(m.__file__).resolve().relative_to(ROOT).as_posix(),
                                          sha256=hashlib.sha256(Path(m.__file__).read_bytes()).hexdigest())
                                     for m in (CAP, GEO, sys.modules[CAP.UnitRegistry.__module__])],
                   executed_helpers_mode="current audit checkout code; input_manifest helper entries are historical input bytes when --revision is used",
                   viewport_model="HorizontalScroller.composeFrame initial snap; 1024/1366 x576, scales1/.85/1.25, both facings; Stage.height-64",
                   gate="new or spatially changed high findings; baseline exceptions do not certify runtime correctness")
    return dict(summary=summary, context=context, records=rows, stages=stages, events=events, reachability=reach,
                books=books, source_inventory=inventory, bypasses=bypasses,
                input_manifest=[dict(file=p, sha256=h) for p, h in sorted(manifests.items())],
                findings=findings, r1=r1_decision(rows, stages))


def svg(stage, rows, findings):
    e = stage["environment"]
    pad, x0, y0 = 30, min(0, e["Xmin"]), min(0, e["Ymin"] - 30)
    w, h = max(e["Width"], e["Xmax"]) - x0 + pad, max(e["Height"], e["Ymax"]) - y0 + pad
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{x0-pad} {y0-pad} {w+pad} {h+pad}" role="img">',
           f'<rect x="{e["Xmin"]}" y="{e["Ymin"]}" width="{e["Xmax"]-e["Xmin"]}" height="{e["Ymax"]-e["Ymin"]}" fill="#e7f1e8" stroke="#334155" stroke-width="3"/>']
    for poly in e["collisionPolygons"]:
        out.append('<polygon points="' + " ".join(f"{x},{y}" for x, y in poly) + '" fill="#64748b" opacity=".55"/>')
    for side in ("left", "right"):
        ps = line_points(e, side)
        if ps:
            a, b = ps[:2]
            out.append(f'<rect x="{min(a[0],b[0])}" y="{min(a[1],b[1])}" width="{max(1,abs(a[0]-b[0]))}" height="{max(1,abs(a[1]-b[1]))}" fill="none" stroke="#0891b2" stroke-width="4"/>')
    for stand, color in (("initial", "#2563eb"), ("left", "#7c3aed"), ("right", "#c026d3")):
        v = stage["viewports"][stand + "/1024/1/right"]
        out.append(f'<rect x="{v["left"]}" y="{v["top"]}" width="{v["right"]-v["left"]}" height="{v["bottom"]-v["top"]}" fill="none" stroke="{color}" stroke-dasharray="12 10" stroke-width="3"/>')
    px, py = stage["player"]
    out.append(f'<circle cx="{px}" cy="{py}" r="13" fill="#2563eb"/><text x="{px+18}" y="{py}" font-size="25">P</text>')
    allowed = {f["source"] for f in findings if f.get("excepted") and f["file"] == stage["file"]}
    drawn = set()
    for r in rows:
        for p in r["samples"]:
            color = "#dc2626" if HIGH.intersection(r["risks"]) else "#ca8a04" if r["risks"] else "#15803d"
            mark = (p["x"], p["y"], color, r["source"] in allowed)
            if mark in drawn:
                continue
            drawn.add(mark)
            title = html.escape(f'{r["source"]} / wave {r["wave_index"]} / {r["side"]} / {r["semantic"]} / {r["risks"]}')
            out.append(f'<circle cx="{p["x"]}" cy="{p["y"]}" r="8" fill="{color}" stroke="{"#111827" if r["source"] in allowed else color}" stroke-width="3"><title>{title}</title></circle>')
    out.append('</svg>')
    return "\n".join(out)


def write_outputs(payload, output):
    output.mkdir(parents=True, exist_ok=True)
    for key in ("summary", "context", "records", "stages", "events", "reachability", "books", "source_inventory", "bypasses", "input_manifest", "findings", "r1"):
        (output / (key.replace("_", "-") + ".json")).write_text(json.dumps(payload[key], ensure_ascii=False, indent=2) + "\n", "utf-8")
    CAP.write_csv(output / "records.csv", payload["records"], [
        "file", "line", "source", "substage_id", "scenario", "choices", "active_difficulties", "owner", "wave_index", "entry_index",
        "side", "type", "name", "reachability", "origin", "map_id", "semantic", "spawn_index", "resolution", "x", "y",
        "world", "distance", "samples", "point_identifier", "point_bias", "entry_animation", "view_risks", "risks", "recommendation"])
    by_stage = defaultdict(list)
    for row in payload["records"]:
        by_stage[row["stage_key"]].append(row)
    parts = ['<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>刷怪位置静态审查</title>',
             '<style>body{font:15px system-ui;margin:2em;color:#182231}summary{cursor:pointer}svg{width:100%;max-height:420px;background:#f8fafc}details{border:1px solid #cbd5e1;padding:1em;margin:1em 0}code{word-break:break-all}.legend{position:sticky;top:0;background:white;padding:.8em}</style>',
             '<h1>#464 刷怪位置静态审查</h1><p>云端几何/源码证据，未运行 Flash。红=高风险；黄=待审；黑边=历史例外（未表示安全）。蓝点 P=初始玩家；虚线为初始/左右端 1024×576、scale=1 视口。其他视口见 stages.json。</p>',
             '<p class="legend">灰=碰撞多边形，浅绿=行走区，青框=出生线。显式坐标/固定席位均保持原值。可展开每个子图查看；悬停点显示来源。</p>',
             '<pre>' + html.escape(json.dumps(payload["summary"], ensure_ascii=False, indent=2)) + '</pre>']
    (output / "svg").mkdir(exist_ok=True)
    for i, stage in enumerate(payload["stages"]):
        rs = by_stage[stage["key"]]
        picture = svg(stage, rs, payload["findings"])
        (output / "svg" / f"{i:04d}.svg").write_text(picture, "utf-8")
        title = html.escape(f'{stage["file"]} · {stage["map_id"] or stage["substage_id"]} · 分支 {stage["scenario"]} · {stage["reachability"]}')
        parts.append(f'<details><summary>{title} — {len(rs)} entries</summary>{picture}</details>')
    parts.append('</html>')
    (output / "review.html").write_text("\n".join(parts), "utf-8")
    selections = []
    predicates = [
        lambda s: s["file"].endswith("/摇滚公园.xml") and s["substage_id"] == 4,
        lambda s: any(r["spawn_index"] in ("front", "back") for r in by_stage[s["key"]]),
        lambda s: s["file"].endswith("repair-campus.runtime.json") and s["substage_index"] == 0,
        lambda s: s["environment"]["Width"] <= 1024 and any(r["owner"] == "wave" for r in by_stage[s["key"]]),
        lambda s: any(r["fixed_slot"] for r in by_stage[s["key"]])]
    for predicate in predicates:
        selected = next((s for s in payload["stages"] if predicate(s) and s not in selections), None)
        if selected:
            selections.append(selected)
    overview = parts[:4] + ['<h2>五个代表场景；仅为静态几何，不是游戏截图</h2>']
    for s in selections:
        rs = by_stage[s["key"]]
        overview.append('<h3>' + html.escape(s["key"]) + '</h3>' + svg(s, rs, payload["findings"]))
        overview.append('<p>玩家坐标：' + html.escape(str(s["player"])) + '；背景：' + html.escape(s["environment"]["background"]) + '</p>')
        if s["file"].endswith("/摇滚公园.xml"):
            overview.append('<p><strong>已知未解决：</strong>左移 PlayerX 只增加间距。1024/scale1 仍可见吉他；宽屏/缩小视口还能看见更多演员。必须保留原生感官验收与演出设计裁决。</p>')
    overview.append('</html>')
    (output / "overview.html").write_text("\n".join(overview), "utf-8")


def main():
    parser = argparse.ArgumentParser(__doc__)
    parser.add_argument("--repo-root", type=Path, default=ROOT)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--revision", help="Read exact Git tree bytes, without creating a worktree; exceptions remain current governance")
    args = parser.parse_args()
    payload = audit(args.repo_root.resolve(), args.revision)
    write_outputs(payload, args.output.resolve())
    print(json.dumps(dict(**payload["summary"], r1_analogous_substages=payload["r1"]["analogous_substages"]), ensure_ascii=False))
    if args.check and (payload["summary"]["errors"] or payload["summary"]["new_high_findings"]):
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
