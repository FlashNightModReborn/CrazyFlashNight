"""Contract tests: causality, order, budget, and negative controls."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"src"))
from lifecycle import simulate_e3, settle_e4, segment_count, reachable_e4


class LifecycleContractTests(unittest.TestCase):
    def test_e3_irrelevant_candidate_changes_only_branch_timing(self):
        empty=simulate_e3(False)
        extra=simulate_e3(True)
        self.assertEqual((empty["retire_frame"],empty["born"]),(10,5))
        self.assertEqual((extra["retire_frame"],extra["born"]),(3,2))
        self.assertTrue(all(not r["geometry_contact"] for r in empty["trace"]+extra["trace"]))
        self.assertEqual(empty["trace"][2]["parent_pre_move"],extra["trace"][2]["parent_pre_move"])
        self.assertEqual(empty["trace"][2]["parent_post"],extra["trace"][2]["parent_post"])
        self.assertNotEqual(empty["trace"][2]["retired"],extra["trace"][2]["retired"])

    def test_e3_order_patch_has_exact_mutation_sentinel(self):
        for present in (False,True):
            fixed=simulate_e3(present,post_move_empty=True)
            self.assertEqual((fixed["retire_frame"],fixed["born"]),(3,2))
        self.assertNotEqual(simulate_e3(False)["retire_frame"],simulate_e3(False,True)["retire_frame"])

    def test_e3_finite_births_are_canceled_not_invented(self):
        self.assertEqual(simulate_e3(False)["birth_frames"],[0,3,5,7,9])
        self.assertEqual(simulate_e3(True)["birth_frames"],[0,3])
        self.assertEqual(simulate_e3(True)["trace"][-1]["pending"],3)

    def test_e4_mirror_order_and_enumeration(self):
        self.assertEqual(settle_e4(1)["ledger"][0]["target"],"near")
        self.assertEqual(settle_e4(-1)["ledger"][0]["target"],"far")
        for d in (-1,1):
            self.assertEqual(settle_e4(d)["ledger"],settle_e4(d,enumeration=("far","near"))["ledger"])
            self.assertEqual(settle_e4(d,"directional")["ledger"][0]["target"],"near")

    def test_e4_budget_policy_is_an_independent_choice(self):
        self.assertEqual(segment_count(),4)
        current=settle_e4()
        strict=settle_e4(budget_policy="strict_clip")
        self.assertEqual((current["hitCount"],current["overshoot"]),(16,1))
        self.assertEqual((strict["hitCount"],strict["overshoot"]),(15,0))
        self.assertEqual(current["ledger"][0]["granted"],4)
        self.assertEqual(strict["ledger"][0]["granted"],3)

    def test_all_miss_is_budget_use_without_actual_event(self):
        row=settle_e4(misses=True)["ledger"][0]
        self.assertEqual((row["granted"],row["actual_hits"],row["hitCount"]),(4,0,16))
        self.assertEqual((row["hit_events"],row["legacy_hooks"],row["shield_calls"],row["shield_input"]),(0,0,1,0))

    def test_e4_reachability_is_not_arbitrary_initialization(self):
        out=reachable_e4()
        self.assertTrue(out["reaches12_alive"])
        contacts=[r for r in out["trace"] if r["contact"]]
        self.assertEqual([r["frame"] for r in contacts],[5,6,7,8])
        self.assertEqual([r["hitCount"] for r in contacts],[4,8,12,16])
        self.assertTrue(all(r["ratio"]==1 for r in contacts))


if __name__=="__main__": unittest.main()
