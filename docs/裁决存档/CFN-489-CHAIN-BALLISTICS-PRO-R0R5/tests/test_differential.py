import copy
from pathlib import Path
import sys
import unittest
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'src'))
import differential

class DifferentialEvidenceTests(unittest.TestCase):
    def setUp(self):
        self.scene={'id':'sentinel','targets':[{'id':'t'}]}
        self.good={'contacts':[{'frame':2,'target_id':'t','birth_id':0,'time':1.2,'exit_time':1.8,'weight':1},
                               {'frame':3,'target_id':'t','birth_id':1,'time':2.3,'exit_time':2.9,'weight':1}]}
    def result(self,other):return differential.compare(self.scene,self.good,other,'candidate')[0]
    def test_identical_control(self):
        self.assertIsNone(self.result(copy.deepcopy(self.good))['first_divergence_frame'])
    def test_identity_swap_cannot_hide_behind_equal_frame_counts(self):
        bad=copy.deepcopy(self.good);bad['contacts'][0]['birth_id']=1;bad['contacts'][1]['birth_id']=0
        row=self.result(bad)
        self.assertEqual(row['absolute_frame_count_error'],0)
        self.assertEqual(row['first_divergence_frame'],2)
        self.assertGreater(row['identity_mismatch_records'],0)
    def test_later_exit_drift_cannot_hide_behind_same_first_arrival(self):
        bad=copy.deepcopy(self.good);bad['contacts'][1]['exit_time']-=.2
        row=self.result(bad)
        self.assertEqual(row['first_delta'],0)
        self.assertEqual(row['first_divergence_frame'],3)
        self.assertAlmostEqual(row['max_matched_enter_exit_error'],.2)
    def test_duplicate_identity_is_detected(self):
        bad=copy.deepcopy(self.good);bad['contacts'].append(copy.deepcopy(bad['contacts'][0]))
        self.assertEqual(self.result(bad)['first_divergence_frame'],2)
    def test_duration_uses_union_not_double_counted_units(self):
        records=[{'time':1,'exit_time':3},{'time':2,'exit_time':4},{'time':8,'exit_time':9}]
        self.assertEqual(differential.union_duration(records),4)
    def test_first_rejection_has_replayable_frame(self):
        bad={'contacts':self.good['contacts'][1:]}
        self.assertEqual(self.result(bad)['first_divergence_frame'],2)
    def test_legacy_multiplicity_is_unobserved_not_zero_or_a_failure_count(self):
        legacy={'frames':[{'tick':2,'observations':[{'id':'t','contact':True}]}],
                'summary':{}}
        rows=differential.compare_legacy(self.scene,self.good,legacy,'legacy')
        summary=differential.summary(rows)['legacy']
        self.assertIsNone(rows[0]['absolute_frame_count_error'])
        self.assertIsNone(rows[0]['candidate_duration'])
        self.assertEqual(summary['count_comparison_denominator'],0)
        self.assertIsNone(summary['different_frame_counts'])
        self.assertIsNone(summary['sum_absolute_frame_count_error'])
        self.assertEqual(summary['different_sampled_existence_windows'],1)

if __name__=='__main__':unittest.main()
