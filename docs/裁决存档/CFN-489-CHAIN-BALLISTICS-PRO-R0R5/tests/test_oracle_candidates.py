"""Independent numerical and contract checks; no production file is mutated."""
import copy
import math
from pathlib import Path
import random
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
import candidates
import reference


def contact_map(result):
    return {(c["frame"], c["target_id"], c["birth_id"]): (c["time"], c["exit_time"])
            for c in result["contacts"]}


def simple(**changes):
    scene = {"origin": [0, 125, 200], "velocity": [50, 7, 7],
             "births": [{"id": i, "time": t} for i, t in enumerate([0, 3, 5, 7, 9])],
             "targets": [{"id": "A", "box": [272, 92, 328, 242], "z": 242}],
             "radius_xy": 12.5, "z_range": 25, "frames": 32, "range": 900}
    scene.update(changes)
    return scene


def random_scene(seed):
    rng = random.Random(seed)
    vx = rng.choice([-1, 1]) * rng.uniform(1, 140)
    vy, vz = rng.uniform(-35, 35), rng.uniform(-15, 15)
    scene = simple(velocity=[vx, vy, vz], frames=20, frame_dt=rng.choice([0.25, 0.5, 1.0]),
                   births=[{"id": i, "time": round(rng.uniform(0, 6), 3)}
                           for i in range(rng.randint(1, 12))])
    if seed % 3 == 0:
        for birth in scene["births"]:
            birth["velocity"] = [vx + rng.uniform(-3, 3), vy + rng.uniform(-4, 4), vz]
            birth["origin"] = [rng.uniform(-8, 8), 125, 200]
    scene["targets"] = []
    for index in range(rng.randint(1, 6)):
        x, z = rng.uniform(-600, 600), rng.uniform(120, 280)
        width, height = rng.uniform(0.2, 120), rng.uniform(5, 180)
        target = {"id": index, "box": [x - width / 2, z - height, x + width / 2, z], "z": z}
        if seed % 2:
            target["velocity"] = [rng.uniform(-10, 10), rng.uniform(-5, 5), rng.uniform(-5, 5)]
        scene["targets"].append(target)
    if seed % 5 == 0:
        scene["walls"] = [{"id": "thin", "box": [125, 100, 125.1, 280]}]
    scene["ground"] = seed % 7 == 0
    return scene


class OracleCandidatesTests(unittest.TestCase):
    def assert_equivalent(self, scene, mode="indexed"):
        a = contact_map(reference.simulate(scene))
        b = contact_map(candidates.simulate(scene, mode=mode))
        self.assertEqual(set(a), set(b), msg=str(scene))
        for key in a:
            self.assertAlmostEqual(a[key][0], b[key][0], delta=2e-8)
            self.assertAlmostEqual(a[key][1], b[key][1], delta=2e-8)

    def test_e1_known_hand_solution(self):
        scene = simple()
        result = reference.simulate(scene)
        self.assertEqual(result["summary"]["targets"]["A"]["frames"], [6, 7, 9, 10, 11, 12, 13, 14, 15, 16])
        self.assertAlmostEqual(result["contacts"][0]["time"], 5.19)
        self.assertAlmostEqual(result["contacts"][1]["exit_time"], 6.81)
        self.assert_equivalent(scene)

    def test_seeded_independent_worldline_and_projection(self):
        for seed in range(1, 513):
            with self.subTest(seed=seed):
                self.assert_equivalent(random_scene(seed))

    def test_sweep_index_random_exactness(self):
        for seed in range(513, 769):
            with self.subTest(seed=seed):
                self.assert_equivalent(random_scene(seed), mode="sweep_index")

    def test_actual_m134_scatter_does_not_collapse_into_one_cohort(self):
        import baseline
        scene = baseline.export_births(baseline.make_e1(D=9, spread=7, seed=1))
        indexed = candidates.simulate(scene)
        swept = candidates.simulate(scene, mode="sweep_index")
        self.assertEqual(indexed["counters"]["cohorts"], 5)
        self.assertEqual(indexed["counters"]["fallback_queries"], indexed["counters"]["candidate_queries"])
        self.assertLess(swept["counters"]["exact_tests"], indexed["counters"]["exact_tests"])
        self.assert_equivalent(scene, mode="sweep_index")

    def test_timing_is_observation_only(self):
        for mode in ("indexed", "sweep_index"):
            timed = candidates.simulate(simple(), mode=mode, timing=True)
            untimed = candidates.simulate(simple(), mode=mode)
            self.assertEqual(contact_map(timed), contact_map(untimed))
            self.assertEqual(len(timed["frame_times_ns"]), 32)
            self.assertGreater(timed["setup_ns"], 0)
        self.assertEqual(len(reference.simulate(simple(), timing=True)["frame_times_ns"]), 32)

    def test_map_wall_is_xz_and_catches_subframe_thin_barrier(self):
        scene = simple(velocity=[300, 0, 0], walls=[{"id": "thin", "box": [149, 190, 149.1, 210]}],
                       targets=[{"id": "front", "box": [90, 50, 110, 210], "z": 200},
                                {"id": "back", "box": [190, 50, 210, 210], "z": 200}])
        result = reference.simulate(scene)
        self.assertIn("front", result["summary"]["targets"])
        self.assertNotIn("back", result["summary"]["targets"])
        self.assertEqual([r["reason"] for r in result["retirements"]], ["wall:thin"] * 5)
        self.assert_equivalent(scene)

    def test_each_tail_unit_has_own_terminal_age(self):
        scene = simple(velocity=[50, 0, 0], ground=False, walls=[{"id": "wall", "box": [150, 190, 151, 210]}])
        r = reference.simulate(scene)
        self.assertEqual([x["time"] for x in r["retirements"]], [3, 6, 8, 10, 12])
        self.assert_equivalent(scene)

    def test_range_metric_preserves_project_linf_definition(self):
        scene = simple(velocity=[30, 40, 0], range=100)
        r = reference.simulate(scene)
        self.assertEqual(r["retirements"][0]["time"], 2.5)
        scene["range_metric"] = "path_xy"
        self.assertEqual(reference.simulate(scene)["retirements"][0]["time"], 2.0)
        self.assert_equivalent(scene)

    def test_ground_does_not_allow_post_terminal_contact(self):
        scene = simple(velocity=[50, 25, 0], ground=True,
                       targets=[{"id": "back", "box": [190, 0, 210, 350], "z": 200}])
        self.assertEqual(reference.simulate(scene)["contacts"], [])
        self.assert_equivalent(scene)

    def test_mirror_and_target_order(self):
        scene = random_scene(13)
        scene["targets"].append({"id": "near", "box": [-60, 0, 60, 250], "z": 200})
        mirror = copy.deepcopy(scene)
        mirror["origin"][0] *= -1
        mirror["velocity"][0] *= -1
        for birth in mirror["births"]:
            if "origin" in birth:
                birth["origin"][0] *= -1
            if "velocity" in birth:
                birth["velocity"][0] *= -1
        for target in mirror["targets"]:
            left, top, right, bottom = target["box"]
            target["box"] = [-right, top, -left, bottom]
            if "velocity" in target:
                target["velocity"][0] *= -1
        mirror["targets"].reverse()
        a, b = contact_map(candidates.simulate(scene)), contact_map(candidates.simulate(mirror))
        self.assertEqual(set(a), set(b))
        for key in a:
            self.assertAlmostEqual(a[key][0], b[key][0], delta=2e-8)
        self.assert_equivalent(mirror)

    def test_nested_target_never_loses_geometric_contact(self):
        scene = simple()
        narrow = candidates.simulate(scene)
        scene["targets"][0]["box"] = [200, 0, 400, 300]
        broad = candidates.simulate(scene)
        self.assertTrue(set(contact_map(narrow)).issubset(contact_map(broad)))

    def test_irrelevant_target_cannot_change_motion_or_retirement(self):
        scene = simple(ground=True)
        base = candidates.simulate(scene)
        scene["targets"].append({"id": "irrelevant", "box": [0, 0, 10000, 10000], "z": 10000})
        extra = candidates.simulate(scene)
        self.assertEqual(base["retirements"], extra["retirements"])
        self.assertEqual(contact_map(base), contact_map(extra))

    def test_density_mutant_is_detected_in_a_real_gap(self):
        scene = simple(origin=[0, -75, 0], velocity=[10, 0, 0], radius_xy=0,
                       births=[{"id": 0, "time": 0}, {"id": 1, "time": 10}],
                       targets=[{"id": "gap", "box": [149, -150, 151, 0], "z": 0}],
                       frames=300, frame_dt=0.1)
        exact = {c["frame"] for c in reference.simulate(scene)["contacts"]}
        density = {c["frame"] for c in candidates.simulate(scene, mode="density")["contacts"]}
        self.assertNotIn(200, exact)
        self.assertIn(200, density)
        self.assertGreater(len(density - exact), 80)
        self.assert_equivalent(scene)

    def test_hard_fallback_limit_is_not_disguised_as_constant_cost(self):
        scene = simple(births=[{"id": i, "time": 0, "velocity": [50, float(i), 0]} for i in range(9)])
        result = candidates.simulate(scene)
        self.assertEqual(result["summary"]["production_eligibility"], "REJECT_UNBOUNDED_FALLBACK")
        self.assertGreater(result["counters"]["fallback_queries"], 0)
        self.assert_equivalent(scene)

    def test_simultaneous_births_at_moving_target_frame_endpoint(self):
        scene = simple(velocity=[0, 0, 0], births=[{"id": i, "time": 0} for i in range(5)],
                       targets=[{"id": "moving-end", "box": [22.5, 0, 32.5, 200], "z": 200,
                                 "velocity": [-10, 0, 0]}], frames=1)
        self.assertEqual(reference.simulate(scene)["contacts"], [])
        self.assert_equivalent(scene)
        self.assert_equivalent(scene, mode="sweep_index")

    def test_endpoint_only_spatial_touch_is_not_damage(self):
        scene = simple(origin=[0, 125, 200], velocity=[0, 0, 0], births=[{"id": 0, "time": 0}],
                       targets=[{"id": "tangent", "box": [12.5, 100, 25, 200], "z": 200}])
        self.assertEqual(reference.simulate(scene)["contacts"], [])
        self.assert_equivalent(scene)


if __name__ == "__main__":
    unittest.main()
