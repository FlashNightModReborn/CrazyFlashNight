#!/usr/bin/env python3
"""Independent CFN-525 continuous geometry oracle (Python >=3.9, stdlib only).

Input coordinates are gameworld X, projected Y and world Z. Collision lives in
(X, H=Y-Z, Z), because the production target rectangle is shifted by bulletZ-
targetZ. This module does not import candidate aim code or choose an aim point.

It gives exact continuous intervals for a stationary rectangular target and a
fixed-orientation rectangular bullet proxy. It does NOT simulate AVM1, group
refill, broad-phase ordering, random spread, moving targets, damage or input
intent. Those must remain separate observations. Native status: NOT_RUN.
"""
from __future__ import annotations

import argparse
import json
import math
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

EPSILON = 1e-9
ORACLE_VERSION = "cfn525-prism-sat-v1"


@dataclass(frozen=True)
class _Interval:
    start: float
    end: float
    start_open: bool = False
    end_open: bool = False

    def intersect(self, other: "_Interval") -> Optional["_Interval"]:
        lo, hi = max(self.start, other.start), min(self.end, other.end)
        lo_open = ((lo == self.start and self.start_open) or
                   (lo == other.start and other.start_open))
        hi_open = ((hi == self.end and self.end_open) or
                   (hi == other.end and other.end_open))
        if lo > hi or (lo == hi and (lo_open or hi_open)):
            return None
        return _Interval(lo, hi, lo_open, hi_open)

    def as_dict(self):
        return {"enter": self.start, "exit": self.end,
                "enter_open": self.start_open, "exit_open": self.end_open}


def _finite(values):
    return all(isinstance(v, (float, int)) and math.isfinite(v) for v in values)


def _slab(position, velocity, low, high, strict=True):
    """Solve low < p+v*t < high; closed variant is used for map walls."""
    if not _finite((position, velocity, low, high)) or low > high:
        raise ValueError("nonfinite or reversed slab")
    if velocity == 0:
        inside = low < position < high if strict else low <= position <= high
        return _Interval(-math.inf, math.inf) if inside else None
    a, b = (low-position)/velocity, (high-position)/velocity
    return _Interval(min(a, b), max(a, b), strict, strict)


def prism_interval(origin, velocity, target, t_min=0.0, t_max=math.inf,
                   half_size=(0.0, 0.0), angle=0.0):
    """Return contact interval dict or None; all times are in input frame units.

    target: left,right,top,bottom are projected world rectangle bounds, z is
    target world depth, z_range is bullet's strict Z tolerance. half_size is
    bullet local half-width/half-height, e.g. (12.5,12.5); angle is radians.
    Continuous SAT in X/H plus a Z slab is independent of the production code's
    per-frame collision walk. No candidate aim point is accepted as an oracle.
    """
    ox, oy, oz = map(float, origin)
    vx, vy, vz = map(float, velocity)
    left, right, top, bottom, tz, zr = (float(target[k]) for k in
                                      ("left", "right", "top", "bottom", "z", "z_range"))
    bw, bh = map(float, half_size)
    if not _finite((ox, oy, oz, vx, vy, vz, left, right, top, bottom, tz, zr,
                    bw, bh, angle, t_min)) or math.isnan(t_max):
        raise ValueError("finite coordinates required")
    if right <= left or bottom <= top or zr <= 0 or bw < 0 or bh < 0 or t_max < t_min:
        raise ValueError("invalid extents or time window")
    cx, ch = (left+right)*0.5, (top+bottom)*0.5-tz
    tw, th = (right-left)*0.5, (bottom-top)*0.5
    dx, dh = ox-cx, oy-oz-ch
    vh = vy-vz
    c, s = math.cos(angle), math.sin(angle)
    # Two target axes and two proxy axes: exact 2D translational rectangle SAT.
    axes = ((1.0, 0.0), (0.0, 1.0), (c, s), (-s, c))
    interval = _Interval(float(t_min), float(t_max))
    for ax, ah in axes:
        support = abs(ax)*tw + abs(ah)*th
        support += abs(ax*c+ah*s)*bw + abs(-ax*s+ah*c)*bh
        slab = _slab(ax*dx+ah*dh, ax*vx+ah*vh, -support, support)
        if slab is None:
            return None
        interval = interval.intersect(slab)
        if interval is None:
            return None
    slab = _slab(oz, vz, tz-zr, tz+zr)
    if slab is None:
        return None
    interval = interval.intersect(slab)
    return interval.as_dict() if interval else None


def sample_interval(interval, phase=0.0, step=1.0, index_min=0):
    """First n>=index_min with t=phase+n*step inside contact interval.

    This reports discrete sampling visibility, not the production queue order.
    Boundary tests use exact inequalities; EPSILON is not a hitbox expansion.
    """
    if interval is None:
        return None
    if not _finite((phase, step)) or step <= 0:
        raise ValueError("step must be positive and finite")
    lo, hi = interval["enter"], interval["exit"]
    n = max(index_min, math.ceil((lo-phase)/step))
    t = phase+n*step
    if t < lo or (t == lo and interval.get("enter_open", False)):
        n += 1
        t = phase+n*step
    if t > hi or (t == hi and interval.get("exit_open", False)):
        return None
    return {"time": t, "index": n}


def ground_event(origin, velocity):
    """Infimum of times at which projected Y exceeds Z (strict ground rule)."""
    gap = float(origin[1])-float(origin[2])
    speed = float(velocity[1])-float(velocity[2])
    if not _finite((gap, speed)):
        raise ValueError("finite ground coordinates required")
    if gap > 0:
        return {"time": 0.0, "open": False, "kind": "GROUND", "already_illegal": True}
    if speed > 0:
        return {"time": -gap/speed, "open": True, "kind": "GROUND", "already_illegal": False}
    return None


def range_event(origin, velocity, range_limit=900.0, range_origin=None):
    """Centerline exits the Chebyshev X/Y square; never Euclidean distance.

    Production gunReachable checks an overlap point, not necessarily the proxy
    center. With nonzero half_size this event is a centerline path budget and
    must not be advertised as exact production overlap-center range behavior.
    """
    if range_limit is None:
        return None
    if not _finite((range_limit,)) or range_limit < 0:
        raise ValueError("finite nonnegative range required")
    base = origin if range_origin is None else range_origin
    times = []
    for axis in (0, 1):
        p, v = float(origin[axis])-float(base[axis]), float(velocity[axis])
        if not _finite((p, v)):
            raise ValueError("finite range coordinates required")
        if abs(p) > range_limit:
            return {"time": 0.0, "open": False, "kind": "RANGE", "already_illegal": True}
        if v != 0:
            boundary = range_limit if v > 0 else -range_limit
            times.append((boundary-p)/v)
    return ({"time": min(times), "open": True, "kind": "RANGE", "already_illegal": False}
            if times else None)


def obstacle_interval(origin, velocity, obstacle, t_min=0.0, t_max=math.inf):
    """Point-map obstruction in X/Z against an explicit closed rectangle.

    Actual MovieClip hitTest contours may differ; rectangles here are controlled
    inputs. Wall thickness is not reduced to the production 12px sample grid.
    """
    interval = _Interval(float(t_min), float(t_max))
    for axis, low_key, high_key in ((0, "x_min", "x_max"), (2, "z_min", "z_max")):
        slab = _slab(float(origin[axis]), float(velocity[axis]),
                     float(obstacle[low_key]), float(obstacle[high_key]), strict=False)
        if slab is None:
            return None
        interval = interval.intersect(slab)
        if interval is None:
            return None
    return interval.as_dict()


def first_event(origin, velocity, target=None, obstacles=(), range_limit=900.0,
                ground=True, t_max=math.inf, half_size=(0.0, 0.0), angle=0.0,
                range_origin=None):
    """Compare analytic proxy contact with continuous centerline stop events."""
    contact = (prism_interval(origin, velocity, target, t_max=t_max,
                              half_size=half_size, angle=angle) if target else None)
    events = []
    for enabled, event in ((ground, ground_event(origin, velocity) if ground else None),
                           (True, range_event(origin, velocity, range_limit, range_origin))):
        if enabled and event is not None and event["time"] <= t_max:
            events.append(event)
    for i, obstacle in enumerate(obstacles):
        iv = obstacle_interval(origin, velocity, obstacle, t_max=t_max)
        if iv is not None:
            events.append({"time": iv["enter"], "open": iv["enter_open"],
                           "kind": "OBSTACLE", "id": obstacle.get("id", str(i))})
    events.sort(key=lambda e: (e["time"], e["kind"]))
    stop = events[0] if events else None
    visible = contact is not None
    status = "NO_GEOMETRIC_CONTACT" if contact is None else "CONTACT_BEFORE_STOP"
    if contact is not None and stop is not None:
        if stop["time"] < contact["enter"]:
            visible, status = False, "BLOCKED_BEFORE_CONTACT"
        elif stop["time"] == contact["enter"]:
            # Do not resolve FP20 collision/lifecycle event ordering by fiat.
            visible, status = False, "BOUNDARY_TIE"
    return {"interval": contact, "stop": stop, "stop_events": events,
            "continuous_contact_before_stop": visible, "status": status,
            "range_semantics": "centerline-chebyshev-xy",
            "native": "NOT_RUN"}


def _segments(case):
    if "segments" in case:
        return case["segments"]
    origin, velocity = list(case["origin"]), list(case["velocity"])
    t_max = float(case.get("t_max", 120.0))
    stop = case.get("depth_stop")
    if stop is None or float(stop) >= t_max:
        return [{"start": 0.0, "end": t_max, "origin": origin, "velocity": velocity}]
    stop = float(stop)
    if stop < 0 or not math.isfinite(stop):
        raise ValueError("invalid depth_stop")
    end = [origin[i]+stop*velocity[i] for i in range(3)]
    return [{"start": 0.0, "end": stop, "origin": origin, "velocity": velocity},
            {"start": stop, "end": t_max, "origin": end,
             "velocity": [velocity[0], velocity[1], 0.0]}]


def evaluate_case(case):
    """JSON-friendly piecewise affine actual-trajectory evaluation.

    Required origin/velocity, target or targets. Optional depth_stop freezes
    velocity.z after that many frames. General segments use absolute start/end
    and origin at segment start. All geometry remains stationary per segment.
    """
    targets = case.get("targets", [case["target"]] if "target" in case else [])
    segments = _segments(case)
    results = []
    for ti, target in enumerate(targets):
        intervals, stop_events = [], []
        for segment in segments:
            start, end = float(segment["start"]), float(segment["end"])
            if end <= start:
                continue
            one = first_event(segment["origin"], segment["velocity"], target,
                              case.get("obstacles", ()), case.get("range_limit", 900.0),
                              case.get("ground", True), end-start,
                              case.get("half_size", (0.0, 0.0)), case.get("angle", 0.0),
                              case.get("range_origin", case.get("origin", segments[0]["origin"])))
            if one["interval"] is not None:
                iv = dict(one["interval"])
                iv["enter"] += start
                iv["exit"] += start
                intervals.append(iv)
            for stop in one["stop_events"]:
                stop_events.append(dict(stop, time=stop["time"]+start))
        stop_events.sort(key=lambda e: (e["time"], e["kind"]))
        stop = stop_events[0] if stop_events else None
        legal = []
        boundary_ties = []
        for interval in intervals:
            if stop and stop["time"] < interval["enter"]:
                continue
            if stop and stop["time"] == interval["enter"]:
                boundary_ties.append(interval["enter"])
                continue
            clipped = dict(interval)
            if stop and stop["time"] < clipped["exit"]:
                clipped["exit"] = stop["time"]
                clipped["exit_open"] = not stop["open"]
            legal.append(clipped)
        samples = [sample_interval(iv, case.get("phase", 0.0), case.get("step", 1.0),
                                    case.get("index_min", 0)) for iv in legal]
        samples = [s for s in samples if s is not None]
        results.append({"target_id": target.get("id", str(ti)), "geometric_intervals": intervals,
                        "legal_intervals": legal, "stop": stop,
                        "continuous_contact_before_stop": bool(legal),
                        "first_contact_infimum": min((iv["enter"] for iv in legal), default=None),
                        "first_sample": min(samples, key=lambda x: x["time"]) if samples else None,
                        "boundary_ties": boundary_ties})
    return {"oracle_version": ORACLE_VERSION, "case_id": case.get("id"), "targets": results,
            "coordinate_axes": ["X", "H=Y-Z", "Z"], "xy_boundary": "strict",
            "z_boundary": "strict", "map_boundary": "closed-controlled-rectangle",
            "range_semantics": "centerline-chebyshev-xy",
            "unobserved": ["AVM1", "moving-target", "chain-refill", "queue-order", "damage", "input-intent"],
            "native": "NOT_RUN"}


def run_self_tests():
    """Hand-derived positives, negatives and symmetry/metamorphic checks."""
    tests = []

    def check(name, condition):
        tests.append({"name": name, "pass": bool(condition)})

    box = {"left": 10.0, "right": 20.0, "top": -10.0, "bottom": 0.0,
           "z": 0.0, "z_range": 2.0}
    iv = prism_interval((0, -5, 0), (2, 0, 0), box)
    check("hand_interval_5_to_10", iv and iv["enter"] == 5 and iv["exit"] == 10)
    check("strict_xy_entry", iv and iv["enter_open"] and sample_interval(iv)["time"] == 6)
    check("strict_z_boundary_reject", prism_interval((0, -3, 2), (2, 0, 0), box) is None)
    check("z_interior_projected_height", prism_interval((0, -4, 1), (2, 0, 0), box) is not None)
    check("wrong_screen_y_reference_detected", prism_interval((0, 5, 10), (2, 0, 0), dict(box, z_range=11)) is not None)
    check("reversed_ray_miss", prism_interval((0, -5, 0), (-2, 0, 0), box) is None)
    proxy = prism_interval((0, -5, 0), (2, 0, 0), box, half_size=(1, 1))
    check("finite_proxy_expands_contact", proxy and proxy["enter"] == 4.5 and proxy["exit"] == 10.5)
    mirrored = dict(box, left=-20.0, right=-10.0)
    mirror = prism_interval((0, -5, 0), (-2, 0, 0), mirrored)
    check("left_right_mirror", iv == mirror)
    translated = dict(box, top=90.0, bottom=100.0, z=100.0)
    check("common_y_z_translation", iv == prism_interval((0, 95, 100), (2, 0, 0), translated))
    rot0 = prism_interval((0, -5, 0), (2, 0, 0), box, half_size=(2, 1))
    rot90 = prism_interval((0, -5, 0), (2, 0, 0), box, half_size=(1, 2), angle=math.pi/2)
    check("obb_quarter_turn_swap", rot0 and rot90 and abs(rot0["enter"]-rot90["enter"]) < 1e-8)
    check("ground_equal_parallel_survives", ground_event((0, 0, 0), (1, 0, 0)) is None)
    check("ground_equal_rising_survives", ground_event((0, 0, 0), (1, -1, 0)) is None)
    check("ground_equal_downward_open", ground_event((0, 0, 0), (1, 1, 0)) ==
          {"time": 0.0, "open": True, "kind": "GROUND", "already_illegal": False})
    check("birth_below_ground", ground_event((0, 1, 0), (1, -1, 0))["already_illegal"])
    check("diagonal_chebyshev_not_euclidean", range_event((0, 0, 0), (30, 30, 0), 900)["time"] == 30)
    thin = {"id": "thin", "x_min": 6, "x_max": 7, "z_min": -1, "z_max": 1}
    event = first_event((0, -5, 0), (2, 0, 0), box, [thin])
    check("thin_wall_blocks_continuous", event["status"] == "BLOCKED_BEFORE_CONTACT" and event["stop"]["time"] == 3)
    check("behind_wall_does_not_block_first_contact", first_event((0, -5, 0), (2, 0, 0), box,
          [dict(thin, x_min=30, x_max=31)])["continuous_contact_before_stop"])
    tiny = {"enter": 5.1, "exit": 5.3, "enter_open": True, "exit_open": True}
    check("phase_can_skip_contact", sample_interval(tiny, 0) is None)
    check("phase_can_recover_contact", sample_interval(tiny, .2)["time"] == 5.2)
    case = {"origin": [0, -5, 0], "velocity": [2, 0, 1], "target": dict(box, z=5, top=-10, bottom=0),
            "depth_stop": 5, "ground": False, "t_max": 20}
    result = evaluate_case(case)["targets"][0]
    check("depth_stop_piecewise_contact", result["continuous_contact_before_stop"])
    # Negative control explicitly denies a fake height-only point at X=0.
    check("no_candidate_point_shortcut", prism_interval((0, -5, 0), (0, 0, 0), box) is None)
    bad = False
    try:
        prism_interval((math.nan, 0, 0), (1, 0, 0), box)
    except ValueError:
        bad = True
    check("nonfinite_rejected", bad)
    return {"oracle_version": ORACLE_VERSION, "count": len(tests),
            "passed": sum(t["pass"] for t in tests), "failed": [t for t in tests if not t["pass"]],
            "tests": tests, "native": "NOT_RUN"}


def _json_safe(value):
    if isinstance(value, float) and not math.isfinite(value):
        return None
    if isinstance(value, dict):
        return {key: _json_safe(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json_safe(item) for item in value]
    return value


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--self-test", action="store_true")
    parser.add_argument("--case", type=Path)
    args = parser.parse_args()
    if args.self_test:
        result = run_self_tests()
    elif args.case:
        case = json.loads(args.case.read_text(encoding="utf-8"))
        result = [evaluate_case(c) for c in case] if isinstance(case, list) else evaluate_case(case)
    else:
        parser.error("use --self-test or --case FILE")
    print(json.dumps(_json_safe(result), ensure_ascii=False, indent=2, allow_nan=False))
    if args.self_test and result["failed"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
