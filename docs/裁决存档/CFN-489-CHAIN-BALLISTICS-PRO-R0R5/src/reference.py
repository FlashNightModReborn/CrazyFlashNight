"""Independent per-projectile continuous oracle for CFN-489.

This is a declared geometric reference, not an AVM1 emulator or damage model.
Screen Y is compared after the production-style Z projection, equivalently
height = screen_y - depth_z. Map walls live in X/Z, not screen X/Y.
Every projectile is born at its explicit time, travels from its own origin,
and ends independently at range, ground or an opaque static map wall.
"""
from __future__ import annotations

import math
import time
from collections import defaultdict

EPS = 1e-10
VERSION = "reference-worldline-1.0"


def _vec(value, default):
    result = list(default if value is None else value)
    if len(result) != 3 or not all(math.isfinite(float(v)) for v in result):
        raise ValueError("position/velocity must contain three finite numbers")
    return tuple(float(v) for v in result)


def normalize(scene):
    """Normalize transport data only; no collision or scheduling decisions."""
    origin = _vec(scene.get("origin", scene.get("muzzle")), (0, 125, 200))
    velocity = _vec(scene.get("velocity"), (50, 0, 0))
    result = dict(scene)
    result["origin"], result["velocity"] = origin, velocity
    result["radius_xy"] = float(scene.get("radius_xy", 12.5))
    result["z_range"] = float(scene.get("z_range", 25))
    result["range"] = float(scene.get("range", 900))
    result["frames"] = int(scene.get("frames", 40))
    result["frame_dt"] = float(scene.get("frame_dt", 1))
    result["time_origin"] = float(scene.get("time_origin", 0))
    result["ground"] = bool(scene.get("ground", False))
    result["map_penetrates"] = bool(scene.get("map_penetrates", False))
    births = scene.get("births", [{"id": 0, "time": 0}])
    result["births"] = []
    ids = set()
    for index, source in enumerate(births):
        item = dict(source) if isinstance(source, dict) else {"time": source}
        bid = item.get("id", index)
        if bid in ids:
            raise ValueError("duplicate birth identity")
        ids.add(bid)
        item.update(id=bid, time=float(item["time"]),
                    origin=_vec(item.get("origin"), origin),
                    velocity=_vec(item.get("velocity"), velocity))
        if not math.isfinite(item["time"]):
            raise ValueError("birth time must be finite")
        result["births"].append(item)
    result["targets"] = []
    ids.clear()
    for index, source in enumerate(scene.get("targets", [])):
        target = dict(source)
        tid = target.get("id", index)
        if tid in ids:
            raise ValueError("duplicate target identity")
        ids.add(tid)
        box = list(map(float, target["box"]))
        if len(box) != 4 or not all(math.isfinite(x) for x in box):
            raise ValueError("target box must be [xmin,ymin,xmax,ymax]")
        if not (box[0] < box[2] and box[1] < box[3]):
            raise ValueError("target box must have positive extents")
        target.update(id=tid, box=box, z=float(target["z"]),
                      velocity=_vec(target.get("velocity"), (0, 0, 0)))
        result["targets"].append(target)
    result["walls"] = [dict(w) for w in scene.get("walls", [])]
    if result["frames"] < 0 or result["frame_dt"] <= 0:
        raise ValueError("invalid frame horizon")
    if result["radius_xy"] < 0 or result["z_range"] <= 0 or result["range"] < 0:
        raise ValueError("invalid geometric extent/range")
    return result


def _slab(position, speed, low, high, start, stop):
    """Open spatial interval, closed time interval; positive duration required."""
    if abs(speed) < EPS:
        return (start, stop) if low + EPS < position < high - EPS else None
    a = (low - position) / speed
    b = (high - position) / speed
    if a > b:
        a, b = b, a
    start, stop = max(start, a), min(stop, b)
    return (start, stop) if stop - start > EPS else None


def terminal(birth, scene):
    """Compute static per-ray stop in age coordinates, independent of targets."""
    origin, velocity = birth["origin"], birth["velocity"]
    metric = scene.get("range_metric", "linf_xy")
    if metric not in ("linf_xy", "path_xy"):
        raise ValueError("range_metric must be linf_xy or path_xy")
    speed_xy = (max(abs(velocity[0]), abs(velocity[1])) if metric == "linf_xy"
                else math.hypot(velocity[0], velocity[1]))
    stop = scene["range"] / speed_xy if speed_xy > EPS else math.inf
    reason = "range" if speed_xy > EPS else "stationary"
    if "cancel_time" in birth:
        age = max(0.0, float(birth["cancel_time"]) - birth["time"])
        if age < stop:
            stop, reason = age, "cancel"
    if scene["ground"]:
        height = origin[1] - origin[2]
        vertical = velocity[1] - velocity[2]
        if height > EPS:
            stop, reason = 0.0, "ground"
        elif vertical > EPS:
            age = -height / vertical
            if age < stop:
                stop, reason = max(0.0, age), "ground"
    if not scene["map_penetrates"]:
        for wall in scene["walls"]:
            if wall.get("penetrable", False):
                continue
            x0, z0, x1, z1 = map(float, wall["box"])
            if not (x0 < x1 and z0 < z1):
                raise ValueError("wall box is [xmin,zmin,xmax,zmax]")
            interval = _slab(origin[0], velocity[0], x0, x1, 0.0, stop)
            if interval is not None:
                interval = _slab(origin[2], velocity[2], z0, z1, *interval)
            if interval is not None and interval[0] < stop:
                stop, reason = max(0.0, interval[0]), "wall:" + str(wall.get("id", "wall"))
    return stop, reason


def _contact(birth, target, scene, start, stop):
    """Solve all XYZ constraints on exactly the same global-time interval."""
    b, o, v = birth["time"], birth["origin"], birth["velocity"]
    u = target["velocity"]
    xmin, ymin, xmax, ymax = target["box"]
    radius, zr = scene["radius_xy"], scene["z_range"] + float(target.get("z_half", 0))
    # Relative x(t); relative height h(t)=y(t)-z(t). Target box is at t=0.
    axes = (
        (o[0] - v[0] * b, v[0] - u[0], xmin - radius, xmax + radius),
        (o[1] - o[2] - (v[1] - v[2]) * b,
         v[1] - v[2] - u[1] + u[2], ymin - target["z"] - radius,
         ymax - target["z"] + radius),
        (o[2] - v[2] * b, v[2] - u[2], target["z"] - zr, target["z"] + zr),
    )
    interval = (start, stop)
    for position, speed, low, high in axes:
        interval = _slab(position, speed, low, high, *interval)
        if interval is None:
            return None
    return interval


def simulate(scene, diagnostics=True, timing=False):
    setup_start = time.perf_counter_ns() if timing else 0
    scene = normalize(scene)
    trajectories = [(b, *terminal(b, scene)) for b in scene["births"]]
    contacts, frame_rows, retires = [], [], []
    counts = {"candidate_queries": 0, "exact_tests": 0, "sorts": 0,
              "allocations_estimated": len(trajectories), "active_units": 0,
              "peak_active_units": 0, "query_steps": 0, "diagnostic_expansions": 0}
    by_target = defaultdict(lambda: {"frames": [], "unit_contacts": 0, "first_time": None,
                                     "contact_duration": 0.0})
    setup_ns = time.perf_counter_ns() - setup_start if timing else None
    frame_times_ns = []
    for f in range(1, scene["frames"] + 1):
        frame_start_ns = time.perf_counter_ns() if timing else 0
        start = scene["time_origin"] + (f - 1) * scene["frame_dt"]
        stop = start + scene["frame_dt"]
        frame_contacts, active = [], 0
        for birth, life, reason in trajectories:
            enter, leave = max(start, birth["time"]), min(stop, birth["time"] + life)
            if leave - enter <= EPS:
                continue
            active += 1
            for target in scene["targets"]:
                counts["candidate_queries"] += 1
                counts["exact_tests"] += 1
                counts["query_steps"] += 3
                interval = _contact(birth, target, scene, enter, leave)
                if interval is None:
                    continue
                event = {"frame": f, "target_id": target["id"], "birth_id": birth["id"],
                         "time": interval[0], "exit_time": interval[1], "weight": 1}
                contacts.append(event)
                frame_contacts.append(event)
                stats = by_target[target["id"]]
                stats["unit_contacts"] += 1
                stats["contact_duration"] += interval[1] - interval[0]
                stats["frames"].append(f)
                if stats["first_time"] is None or interval[0] < stats["first_time"]:
                    stats["first_time"] = interval[0]
        counts["active_units"] += active
        counts["peak_active_units"] = max(counts["peak_active_units"], active)
        frame_rows.append({"frame": f, "active_units": active,
                           "contacts": frame_contacts if diagnostics else len(frame_contacts)})
        if timing:
            frame_times_ns.append(time.perf_counter_ns() - frame_start_ns)
    for birth, life, reason in trajectories:
        when = birth["time"] + life
        retires.append({"birth_id": birth["id"], "time": when if math.isfinite(when) else None,
                        "reason": reason})
    for stats in by_target.values():
        stats["frames"] = sorted(set(stats["frames"]))
    contacts.sort(key=lambda e: (e["time"], str(e["target_id"]), str(e["birth_id"])))
    return {"model": VERSION, "contacts": contacts, "frames": frame_rows, "counters": counts,
            "setup_ns": setup_ns, "frame_times_ns": frame_times_ns,
            "retirements": retires, "summary": {"targets": dict(by_target),
             "total_contact_records": len(contacts), "damage_model": "NOT_MODELED",
             "native_avm1": "NOT_RUN", "range_semantics": "per-unit " + scene.get("range_metric", "linf_xy") + " from birth origin; production parent anchor differs",
             "boundary_semantics": "strict spatial overlap; positive time duration; no endpoint-only damage"}}
