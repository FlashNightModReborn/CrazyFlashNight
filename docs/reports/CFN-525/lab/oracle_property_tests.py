#!/usr/bin/env python3
"""Independent polygon-clipping checks for the interval oracle (stdlib only).

The implementation under test uses interval SAT. This checker instead clips
four explicit moving OBB corners against the target rectangle at sampled times
and tests polygon area, plus the independent strict Z gate. No candidate aim
solver or production RNG is called.
"""
import json
import math
import random
from oracle_geometry import prism_interval


def clip(poly, axis, boundary, keep_less):
    out = []
    if not poly:
        return out
    previous = poly[-1]
    previous_inside = previous[axis] <= boundary if keep_less else previous[axis] >= boundary
    for current in poly:
        inside = current[axis] <= boundary if keep_less else current[axis] >= boundary
        if inside != previous_inside:
            ratio = (boundary-previous[axis])/(current[axis]-previous[axis])
            out.append((previous[0]+ratio*(current[0]-previous[0]),
                        previous[1]+ratio*(current[1]-previous[1])))
        if inside:
            out.append(current)
        previous, previous_inside = current, inside
    return out


def clipping_hit(origin, velocity, target, half_size, angle, time):
    x, y, z = [origin[i]+time*velocity[i] for i in range(3)]
    if not target["z"]-target["z_range"] < z < target["z"]+target["z_range"]:
        return False
    co, si = math.cos(angle), math.sin(angle)
    width, height = half_size
    poly = [(x+co*cx-si*cy, y+si*cx+co*cy)
            for cx, cy in ((-width, -height), (width, -height), (width, height), (-width, height))]
    shift = z-target["z"]
    for axis, boundary, less in ((0, target["left"], False), (0, target["right"], True),
                                  (1, target["top"]+shift, False), (1, target["bottom"]+shift, True)):
        poly = clip(poly, axis, boundary, less)
    area = abs(sum(poly[i][0]*poly[(i+1) % len(poly)][1]-poly[(i+1) % len(poly)][0]*poly[i][1]
                   for i in range(len(poly))))*0.5 if poly else 0.0
    return area > 1e-8


def interval_hit(interval, time):
    if interval is None:
        return False
    return ((time > interval["enter"] or (time == interval["enter"] and not interval["enter_open"]))
            and (time < interval["exit"] or (time == interval["exit"] and not interval["exit_open"])))


def run_tests():
    rng = random.Random(525041)
    checks, failures, positives = 0, [], 0
    for case_id in range(500):
        cx, cy, z = (rng.uniform(-100, 100) for _ in range(3))
        width, height = rng.uniform(1, 60), rng.uniform(1, 60)
        target = {"left": cx-width, "right": cx+width, "top": cy-height, "bottom": cy+height,
                  "z": z, "z_range": rng.uniform(1, 40)}
        origin = [cx+rng.uniform(-100, 100), cy+rng.uniform(-100, 100), z+rng.uniform(-30, 30)]
        velocity = [rng.uniform(-30, 30) for _ in range(3)]
        half_size = (rng.uniform(.1, 20), rng.uniform(.1, 20))
        angle = rng.uniform(-math.pi, math.pi)
        interval = prism_interval(origin, velocity, target, t_max=20,
                                  half_size=half_size, angle=angle)
        times = [rng.uniform(0, 20) for _ in range(5)]
        if interval:
            times.append((interval["enter"]+interval["exit"])*.5)
        for time in times:
            checks += 1
            expected = clipping_hit(origin, velocity, target, half_size, angle, time)
            actual = interval_hit(interval, time)
            positives += int(expected)
            if expected != actual:
                failures.append({"id": case_id, "time": time, "expected": expected, "actual": actual,
                                 "origin": origin, "velocity": velocity, "target": target,
                                 "half_size": half_size, "angle": angle, "interval": interval})
    return {"seed": 525041, "cases": 500, "checks": checks, "positive_contacts": positives,
            "failed": len(failures), "failures": failures,
            "reference": "explicit-corner-polygon-clipping-area+strict-Z",
            "under_test": "continuous-time-SAT-interval", "native": "NOT_RUN"}


if __name__ == "__main__":
    result = run_tests()
    print(json.dumps(result, ensure_ascii=False, indent=2))
    if result["failed"]:
        raise SystemExit(1)
