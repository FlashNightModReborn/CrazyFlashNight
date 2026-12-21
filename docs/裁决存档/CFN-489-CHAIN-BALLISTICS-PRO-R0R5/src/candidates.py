"""Indexed emission-cohort candidates, independent collision algebra.

Transport normalization is shared with reference.py; no geometric, terminal,
or hit function is shared. Static targets use age-space clipping; moving
targets use Fourier-Motzkin elimination of global time, projecting simultaneous
X / (Y-Z) / Z constraints to a single interval of eligible birth times.
The index queries actual births and therefore does not fill firing gaps.
"""
from __future__ import annotations

import bisect
import math
import time
from collections import defaultdict
from reference import normalize

EPS = 1e-10
VERSION = "indexed-emission-cohort-1.0"
FALLBACK_PACKET_LIMIT = 8


def _end_age(birth, scene):
    o, v = birth["origin"], birth["velocity"]
    metric = scene.get("range_metric", "linf_xy")
    if metric == "linf_xy":
        rate = max(abs(v[0]), abs(v[1]))
    elif metric == "path_xy":
        rate = math.sqrt(v[0] * v[0] + v[1] * v[1])
    else:
        raise ValueError("range_metric must be linf_xy or path_xy")
    candidates = [(scene["range"] / rate if rate > EPS else math.inf, "range")]
    if "cancel_time" in birth:
        candidates.append((max(0.0, float(birth["cancel_time"]) - birth["time"]), "cancel"))
    if scene["ground"]:
        h, dv = o[1] - o[2], v[1] - v[2]
        if h > EPS:
            candidates.append((0.0, "ground"))
        elif dv > EPS:
            candidates.append((max(0.0, -h / dv), "ground"))
    if not scene["map_penetrates"]:
        for wall in scene["walls"]:
            if wall.get("penetrable", False):
                continue
            low_x, low_z, high_x, high_z = map(float, wall["box"])
            lower, upper, possible = [0.0], [], True
            for pos, rate_axis, minimum, maximum in ((o[0], v[0], low_x, high_x),
                                                     (o[2], v[2], low_z, high_z)):
                if abs(rate_axis) < EPS:
                    if not (minimum + EPS < pos < maximum - EPS):
                        possible = False
                else:
                    r0, r1 = (minimum - pos) / rate_axis, (maximum - pos) / rate_axis
                    lower.append(min(r0, r1))
                    upper.append(max(r0, r1))
            arrival = max(lower)
            departure = min(upper) if upper else math.inf
            if possible and departure - arrival > EPS:
                candidates.append((arrival, "wall:" + str(wall.get("id", "wall"))))
    return min(candidates, key=lambda x: x[0])


def _axes(cohort, target, scene):
    o, v, u = cohort["origin"], cohort["velocity"], target["velocity"]
    xmin, ymin, xmax, ymax = target["box"]
    radius = scene["radius_xy"]
    z_range = scene["z_range"] + float(target.get("z_half", 0))
    return ((o[0], v[0], u[0], xmin - radius, xmax + radius),
            (o[1] - o[2], v[1] - v[2], u[1] - u[2],
             ymin - target["z"] - radius, ymax - target["z"] + radius),
            (o[2], v[2], u[2], target["z"] - z_range, target["z"] + z_range))


def _static_window(cohort, target, scene, counters):
    # Independent age-space line/interval algebra. Returns permissible ages.
    lower, upper = 0.0, cohort["life"]
    for position, step, movement, minimum, maximum in _axes(cohort, target, scene):
        counters["query_steps"] += 1
        if abs(step) < EPS:
            if not (minimum + EPS < position < maximum - EPS):
                return None
        else:
            first = (minimum - position) / step
            last = (maximum - position) / step
            if step < 0:
                first, last = last, first
            if first > lower:
                lower = first
            if last < upper:
                upper = last
            if upper - lower <= EPS:
                return None
    return lower, upper


def _constraints(cohort, target, scene, start, stop):
    # a*t + c*birth <= d. Interior epsilon implements strict spatial overlap.
    inequalities = [(1.0, 0.0, stop), (-1.0, 0.0, -start), (-1.0, 1.0, 0.0)]
    if math.isfinite(cohort["life"]):
        inequalities.append((1.0, -1.0, cohort["life"]))
    for position, step, motion, minimum, maximum in _axes(cohort, target, scene):
        inequalities.append((step - motion, -step, maximum - position - EPS))
        inequalities.append((motion - step, step, position - minimum - EPS))
    return inequalities


def _birth_projection(cohort, target, scene, start, stop, counters):
    # Eliminate time, not individual projectiles. Any surviving b has one
    # simultaneous valid t; extrema from unrelated segments cannot mix.
    uppers, lowers, scalar = [], [], []
    for a, c, d in _constraints(cohort, target, scene, start, stop):
        if a > EPS:
            uppers.append((-c / a, d / a))
        elif a < -EPS:
            lowers.append((-c / a, d / a))
        else:
            scalar.append((c, d))
    for slope_l, intercept_l in lowers:
        for slope_u, intercept_u in uppers:
            scalar.append((slope_l - slope_u, intercept_u - intercept_l))
    left, right = -math.inf, math.inf
    for c, d in scalar:
        counters["query_steps"] += 1
        if c > EPS:
            right = min(right, d / c)
        elif c < -EPS:
            left = max(left, d / c)
        elif d < -EPS:
            return None
        if left > right + EPS:
            return None
    return left, right


def _diagnostic_contact(cohort, target, scene, birth_time, start, stop):
    # Evaluate the candidate's inequalities with fixed birth. This is not
    # reference._contact and is not called by static indexed production query.
    lower, upper = start, stop
    for a, c, d in _constraints(cohort, target, scene, start, stop):
        residual = d - c * birth_time
        if a > EPS:
            upper = min(upper, residual / a)
        elif a < -EPS:
            lower = max(lower, residual / a)
        elif residual < -EPS:
            return None
    return (lower, upper) if upper - lower > EPS else None


def prepare(scene):
    scene = normalize(scene)
    groups = {}
    retirements = []
    for birth in scene["births"]:
        life, reason = _end_age(birth, scene)
        # A cohort is exact: neither angular quantization nor median velocity.
        key = (birth["origin"], birth["velocity"], life)
        cohort = groups.setdefault(key, {"origin": birth["origin"], "velocity": birth["velocity"],
                                         "life": life, "births": []})
        cohort["births"].append(birth)
        when = birth["time"] + life
        retirements.append({"birth_id": birth["id"], "time": when if math.isfinite(when) else None,
                            "reason": reason})
    cohorts = list(groups.values())
    for cohort in cohorts:
        cohort["births"].sort(key=lambda b: (b["time"], str(b["id"])))
        cohort["times"] = [b["time"] for b in cohort["births"]]
    return scene, cohorts, retirements


def simulate(scene, mode="indexed", diagnostics=True, timing=False):
    if mode == "sweep_index":
        return _simulate_sweep_index(scene, diagnostics, timing)
    setup_start = time.perf_counter_ns() if timing else 0
    if mode not in ("indexed", "density"):
        raise ValueError("mode must be indexed or density")
    scene, cohorts, retires = prepare(scene)
    counts = {"candidate_queries": 0, "exact_tests": 0, "sorts": len(cohorts),
              "allocations_estimated": len(cohorts) * 2 + len(scene["births"]),
              "active_units": 0, "peak_active_units": 0, "query_steps": 0,
              "diagnostic_expansions": 0, "fallback_queries": 0,
              "cohorts": len(cohorts), "fallback_packet_limit": FALLBACK_PACKET_LIMIT,
              "max_packets_per_target": math.ceil(len(cohorts) / FALLBACK_PACKET_LIMIT),
              "indexed_birth_searches": 0}
    contacts, frame_rows = [], []
    by_target = defaultdict(lambda: {"frames": [], "unit_contacts": 0,
                                     "first_time": None, "contact_duration": 0.0})
    setup_ns = time.perf_counter_ns() - setup_start if timing else None
    frame_times_ns = []
    for frame in range(1, scene["frames"] + 1):
        frame_start_ns = time.perf_counter_ns() if timing else 0
        start = scene["time_origin"] + (frame - 1) * scene["frame_dt"]
        stop = start + scene["frame_dt"]
        active, frame_events = 0, []
        for cohort in cohorts:
            times = cohort["times"]
            active_left = bisect.bisect_right(times, start - cohort["life"] + EPS)
            active_right = bisect.bisect_left(times, stop - EPS)
            if active_right <= active_left:
                continue
            active += active_right - active_left
            for target in scene["targets"]:
                counts["candidate_queries"] += 1
                moving = any(abs(x) > EPS for x in target["velocity"])
                # Scatter/forked motion cannot be collapsed into a fake cohort.
                fallback = len(cohorts) > 1
                if fallback:
                    counts["fallback_queries"] += 1
                    counts["exact_tests"] += 1
                if moving:
                    window = _birth_projection(cohort, target, scene, start, stop, counts)
                    if window is None:
                        continue
                    left, right = window
                    lo = max(active_left, bisect.bisect_left(times, left - EPS))
                    hi = min(active_right, bisect.bisect_right(times, right + EPS))
                    # Only interval boundaries need duration verification.
                    if hi > lo and _diagnostic_contact(cohort, target, scene, times[lo], start, stop) is None:
                        # Simultaneous births can repeat a projected endpoint;
                        # remove the entire equal-time boundary with one search.
                        lo = bisect.bisect_right(times, times[lo] + EPS, lo, hi)
                    if hi > lo and _diagnostic_contact(cohort, target, scene, times[hi - 1], start, stop) is None:
                        hi = bisect.bisect_left(times, times[hi - 1] - EPS, lo, hi)
                else:
                    window = _static_window(cohort, target, scene, counts)
                    if window is None:
                        continue
                    age0, age1 = window
                    left, right = start - age1, stop - age0
                    lo = max(active_left, bisect.bisect_right(times, left + EPS))
                    hi = min(active_right, bisect.bisect_left(times, right - EPS))
                counts["indexed_birth_searches"] += 2
                if mode == "density":
                    # Deliberately lossy comparator: fills gaps between births.
                    intersects = max(left, times[active_left]) < min(right, times[active_right - 1]) + EPS
                    if not intersects:
                        continue
                    virtual_birth = (max(left, times[active_left]) + min(right, times[active_right - 1])) * 0.5
                    interval = _diagnostic_contact(cohort, target, scene, virtual_birth, start, stop)
                    if interval is None:
                        continue
                    events = [{"frame": frame, "target_id": target["id"], "birth_id": "density",
                               "time": interval[0], "exit_time": interval[1], "weight": max(1, hi - lo)}]
                elif hi <= lo:
                    continue
                elif diagnostics:
                    events = []
                    for index in range(lo, hi):
                        counts["diagnostic_expansions"] += 1
                        interval = _diagnostic_contact(cohort, target, scene, times[index], start, stop)
                        if interval is None:
                            # This assertion is a real disagreement inside the
                            # candidate, never silently treated as no contact.
                            raise AssertionError("projected birth interval contains an impossible contact")
                        events.append({"frame": frame, "target_id": target["id"],
                                       "birth_id": cohort["births"][index]["id"], "time": interval[0],
                                       "exit_time": interval[1], "weight": 1})
                else:
                    first = _diagnostic_contact(cohort, target, scene, times[lo], start, stop)
                    last = _diagnostic_contact(cohort, target, scene, times[hi - 1], start, stop)
                    events = [{"frame": frame, "target_id": target["id"], "birth_id": None,
                               "time": first[0], "exit_time": last[1], "weight": hi - lo}]
                for event in events:
                    contacts.append(event)
                    frame_events.append(event)
                    stats = by_target[target["id"]]
                    stats["frames"].append(frame)
                    stats["unit_contacts"] += event["weight"]
                    # Aggregate mode does not invent per-unit summed duration.
                    if diagnostics:
                        stats["contact_duration"] += event["exit_time"] - event["time"]
                    if stats["first_time"] is None or event["time"] < stats["first_time"]:
                        stats["first_time"] = event["time"]
        counts["active_units"] += active
        counts["peak_active_units"] = max(counts["peak_active_units"], active)
        frame_rows.append({"frame": frame, "active_units": active,
                           "contacts": frame_events if diagnostics else len(frame_events)})
        if timing:
            frame_times_ns.append(time.perf_counter_ns() - frame_start_ns)
    for stats in by_target.values():
        stats["frames"] = sorted(set(stats["frames"]))
        if not diagnostics:
            stats["contact_duration"] = None
    contacts.sort(key=lambda e: (e["time"], str(e["target_id"]), str(e["birth_id"])))
    return {"model": VERSION if mode == "indexed" else "density-hull-negative-control-1.0",
            "contacts": contacts, "frames": frame_rows, "counters": counts, "retirements": retires,
            "setup_ns": setup_ns, "frame_times_ns": frame_times_ns,
            "summary": {"targets": dict(by_target), "total_contact_records": len(contacts),
                        "damage_model": "NOT_MODELED", "native_avm1": "NOT_RUN",
                        "unbounded_fallback": len(cohorts) > FALLBACK_PACKET_LIMIT,
                        "production_eligibility": ("NATIVE_PERF_REQUIRED" if len(cohorts) <= FALLBACK_PACKET_LIMIT
                                                   else "REJECT_UNBOUNDED_FALLBACK"),
                        "counter_scope": "algorithmic kernel estimates, excludes Python diagnostic allocations"}}


def _simulate_sweep_index(scene, diagnostics=True, timing=False):
    """Scattered-ray alternative: one sorted swept-X index per group/frame.

    Exact-query count is bounded by overlaps returned by the index, not all
    units times all targets. The offline implementation allocates Python
    lists; a production port must reuse arrays and pass a native benchmark.
    It never truncates query results when a cost threshold is exceeded.
    """
    setup_start = time.perf_counter_ns() if timing else 0
    scene, cohorts, retires = prepare(scene)
    units = [(birth, cohort) for cohort in cohorts for birth in cohort["births"]]
    counters = {"candidate_queries": 0, "exact_tests": 0, "sorts": 0,
                "allocations_estimated": 3 * len(units), "active_units": 0,
                "peak_active_units": 0, "query_steps": 0, "diagnostic_expansions": 0,
                "fallback_queries": 0, "index_candidates": 0,
                "max_precise_per_target": 0, "fallback_packet_limit": FALLBACK_PACKET_LIMIT,
                "python_frame_container_allocations": 0, "broadphase_rejections": 0}
    contacts, frames, by_target = [], [], defaultdict(lambda: {
        "frames": [], "unit_contacts": 0, "first_time": None, "contact_duration": 0.0})
    setup_ns = time.perf_counter_ns() - setup_start if timing else None
    frame_times_ns = []
    for frame in range(1, scene["frames"] + 1):
        frame_start_ns = time.perf_counter_ns() if timing else 0
        start = scene["time_origin"] + (frame - 1) * scene["frame_dt"]
        stop = start + scene["frame_dt"]
        intervals = []
        # This unit loop is once per group/frame, never nested inside targets.
        for birth, cohort in units:
            begin = max(start, birth["time"])
            end = min(stop, birth["time"] + cohort["life"])
            counters["query_steps"] += 1
            if end - begin <= EPS:
                continue
            px0 = cohort["origin"][0] + cohort["velocity"][0] * (begin - birth["time"])
            px1 = cohort["origin"][0] + cohort["velocity"][0] * (end - birth["time"])
            intervals.append((min(px0, px1) - scene["radius_xy"],
                              max(px0, px1) + scene["radius_xy"], birth, cohort))
        intervals.sort(key=lambda row: row[0])
        if intervals:
            counters["sorts"] += 1
        lefts, prefix_right = [], []
        maximum = -math.inf
        for item in intervals:
            lefts.append(item[0])
            maximum = max(maximum, item[1])
            prefix_right.append(maximum)
        counters["python_frame_container_allocations"] += 3 + len(intervals)
        counters["active_units"] += len(intervals)
        counters["peak_active_units"] = max(counters["peak_active_units"], len(intervals))
        events = []
        for target in scene["targets"]:
            counters["candidate_queries"] += 1
            movement = target["velocity"][0]
            displacement0, displacement1 = movement * start, movement * stop
            minimum = target["box"][0] + min(displacement0, displacement1)
            maximum = target["box"][2] + max(displacement0, displacement1)
            lo = bisect.bisect_right(prefix_right, minimum + EPS)
            hi = bisect.bisect_left(lefts, maximum - EPS)
            counters["query_steps"] += 2
            exact_for_target = 0
            for index in range(lo, hi):
                item = intervals[index]
                counters["index_candidates"] += 1
                if item[1] <= minimum + EPS:
                    counters["broadphase_rejections"] += 1
                    continue
                birth, cohort = item[2], item[3]
                counters["exact_tests"] += 1
                exact_for_target += 1
                interval = _diagnostic_contact(cohort, target, scene, birth["time"], start, stop)
                if interval is None:
                    continue
                event = {"frame": frame, "target_id": target["id"], "birth_id": birth["id"],
                         "time": interval[0], "exit_time": interval[1], "weight": 1}
                events.append(event)
                contacts.append(event)
                stats = by_target[target["id"]]
                stats["frames"].append(frame)
                stats["unit_contacts"] += 1
                stats["contact_duration"] += interval[1] - interval[0]
                if stats["first_time"] is None or event["time"] < stats["first_time"]:
                    stats["first_time"] = event["time"]
            counters["max_precise_per_target"] = max(counters["max_precise_per_target"], exact_for_target)
            if exact_for_target > FALLBACK_PACKET_LIMIT:
                counters["fallback_queries"] += 1
        frames.append({"frame": frame, "active_units": len(intervals),
                       "contacts": events if diagnostics else len(events)})
        if timing:
            frame_times_ns.append(time.perf_counter_ns() - frame_start_ns)
    for stats in by_target.values():
        stats["frames"] = sorted(set(stats["frames"]))
    contacts.sort(key=lambda e: (e["time"], str(e["target_id"]), str(e["birth_id"])))
    return {"model": "swept-x-interval-index-1.0", "contacts": contacts, "frames": frames,
            "counters": counters, "retirements": retires, "setup_ns": setup_ns,
            "frame_times_ns": frame_times_ns,
            "summary": {"targets": dict(by_target), "total_contact_records": len(contacts),
                        "damage_model": "NOT_MODELED", "native_avm1": "NOT_RUN",
                        "unbounded_fallback": counters["max_precise_per_target"] > FALLBACK_PACKET_LIMIT,
                        "production_eligibility": ("REJECT_OVER_BUDGET" if counters["fallback_queries"]
                                                   else "NATIVE_PERF_REQUIRED"),
                        "counter_scope": "algorithm counts; Python allocates frame containers, not zero-allocation"}}
