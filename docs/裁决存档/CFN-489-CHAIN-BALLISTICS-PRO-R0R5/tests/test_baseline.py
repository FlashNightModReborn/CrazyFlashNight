"""Regression checks for the source transcription; no native pass is implied."""
import copy
import math
from pathlib import Path
import sys
import unittest
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'src'))
from baseline import GameLCG,make_e1,simulate,birth_plan,export_births,e2_probe,fill_fraction

class BaselineTests(unittest.TestCase):
    def test_e1_source_sample(self):
        for d,expected in ((4,[7,8]),(5,[8]),(9,[])):
            with self.subTest(D=d):
                r=simulate(make_e1(d))['summary']['targets']['target']
                self.assertEqual(r['contact_ticks'],expected)
        r=simulate(make_e1(9))['frames']
        self.assertTrue(r[9]['observations'][0]['xy_overlap'])
        self.assertEqual(r[9]['observations'][0]['z_offset'],-35)
        self.assertFalse(r[10]['observations'][0]['z_pass'])
        self.assertTrue(r[11]['observations'][0]['z_pass'])

    def test_birth_clock_and_random_stream(self):
        expected={4:[0,1,2,3,4],5:[0,2,3,4,5],9:[0,3,5,7,9]}
        for d in expected:
            events,_=birth_plan(make_e1(d))
            self.assertEqual([e['tick'] for e in events],expected[d])
        arrays=[]
        for d in (4,5,9):
            events,meta=birth_plan(make_e1(d,spread=7,seed=53))
            arrays.append([(e['angle_deg'],e['jitter_x']) for e in events])
            self.assertEqual(len(meta['rng_draws']),9)
        self.assertEqual(arrays[0],arrays[1]);self.assertEqual(arrays[1],arrays[2])

    def test_explicit_rate_and_fallback(self):
        self.assertEqual(fill_fraction(5,9,2.),(8192,4096,'explicit_fixed_4096'))
        self.assertEqual(fill_fraction(5,None,None,150.),(4,5,'ceil_interval_fallback'))
        self.assertEqual(fill_fraction(5,None),(1,1,'one_per_tick_fallback'))
        s=make_e1();s['explicit_rate']=2.
        events,_=birth_plan(s)
        self.assertEqual([e['tick'] for e in events],[0,1,1,2,2])
        self.assertEqual([e['time'] for e in events],[0.,.5,1.,1.5,2.])

    def test_binary64_game_rng_matches_node_capture(self):
        expected=[2206338216,4164483072,4242910208,2344157184,623899648,2716829568,1551374336,486918912,619239040]
        r=GameLCG(1)
        for _ in expected:r.offset(7)
        self.assertEqual([d['state'] for d in r.draws],expected)

    def test_e2_manual_step_mismatch(self):
        e=e2_probe()
        self.assertAlmostEqual(e['old_local_step'],44.7213595499958)
        self.assertAlmostEqual(e['new_local_projection'][0],55.9016994374947)
        self.assertAlmostEqual(e['drift_per_old_step'],11.18033988749895)
        self.assertFalse(e['only_truthy_gate_fix_sufficient'])
        self.assertEqual(e['nativeAdvance'],e['old_local_step'])

    def test_zero_component_and_pose_boundary(self):
        self.assertTrue(e2_probe(600,0)['only_truthy_gate_fix_sufficient'])
        vertical=e2_probe(0,-300,'auto',1)
        self.assertEqual(vertical['rotation'],0)
        self.assertEqual(vertical['explicit_velocity'],[0.,-50.])
        self.assertFalse(vertical['only_truthy_gate_fix_sufficient'])
        self.assertEqual(e2_probe(pose_allowed=False)['projection'],'REJECTED_BEFORE_FACTORY')

    def test_local_z_positive_control(self):
        scene=make_e1(9)
        self.assertEqual(simulate(scene,'local_z')['summary']['targets']['target']['contact_ticks'],[10])
        scene=make_e1(9,target_z=200)
        self.assertEqual(simulate(scene)['summary']['targets']['target']['contact_ticks'],
                         simulate(scene,'local_z')['summary']['targets']['target']['contact_ticks'])

    def test_geometry_ledger_does_not_claim_damage(self):
        r=simulate(make_e1(4))
        self.assertEqual(r['summary']['retirement'],'UNOBSERVED')
        self.assertEqual(r['summary']['native'],'NOT_RUN')
        self.assertTrue(all(o['hp_delta']=='UNOBSERVED' for f in r['frames'] for o in f['observations']))

    def test_nested_target_contact_monotonicity(self):
        s=make_e1(4)
        first=set(simulate(s)['summary']['targets']['target']['contact_ticks'])
        s['target']['width']+=40;s['target']['y_min']-=20;s['target']['y_max']+=20
        second=set(simulate(s)['summary']['targets']['target']['contact_ticks'])
        self.assertTrue(first<=second)

    def test_reach_hitcount12_without_synthetic_start(self):
        s=make_e1(4,target_z=200);s['target'].update(x=250.,width=200.)
        rows=simulate(s)['frames']
        full=[r['tick'] for r in rows if r['observations'][0]['contact'] and r['observations'][0]['overlap_ratio']==1]
        self.assertEqual(full[:4],[5,6,7,8])
        self.assertEqual([r['tick'] for r in rows[:4] if r['observations'][0]['contact']],[])
        self.assertEqual(3*math.ceil(1+(7/18)*5*1.2),12)

    def test_mutation_control_detects_lost_depth_coupling(self):
        scene=make_e1(9)
        expected=simulate(scene,'legacy')
        mutant=copy.deepcopy(scene);mutant['z_range']=10000.
        actual=simulate(mutant,'legacy')
        mismatch=[a['tick'] for a,b in zip(expected['frames'],actual['frames'])
                  if a['observations'][0]['contact']!=b['observations'][0]['contact']]
        self.assertEqual(mismatch[0],10)
        self.assertEqual(mismatch,[10])

    def test_input_export_does_not_copy_bad_parent_clock(self):
        s=make_e1(9)
        e=export_births(s)
        self.assertEqual([b['time'] for b in e['births']],[0.,3.,5.,7.,9.])
        self.assertTrue(all(b['origin']==[0.,125.,200.] for b in e['births']))
        self.assertEqual(e['velocity'],[50.,7.,7.])
        self.assertEqual(e['targets'][0]['box'],[272.,92.,328.,242.])

    def test_static_narrow_target_defeats_local_z(self):
        import reference
        scene=make_e1(4,300,200)
        scene['target'].update(width=20.,y_min=95.,y_max=155.)
        ref=reference.simulate(export_births(scene))
        self.assertAlmostEqual(ref['summary']['targets']['target']['first_time'],5.55)
        self.assertEqual(ref['summary']['total_contact_records'],10)
        for mode in ('legacy','local_z'):
            self.assertEqual(simulate(scene,mode)['summary']['targets']['target']['contact_ticks'],[])
        swept=simulate(scene,'local_z_swept')['summary']['targets']['target']
        self.assertEqual(swept['contact_ticks'],[8])
        self.assertAlmostEqual(swept['first_contact'],7.05)

    def test_moving_gap_phantom_survives_center_sweep(self):
        import reference
        scene=make_e1(9,300,200)
        scene['target'].update(width=2.,y_min=-876.,y_max=-874.,velocity=[0.,100.,0.])
        ref=reference.simulate(export_births(scene))
        self.assertEqual(ref['contacts'],[])
        for mode in ('legacy','local_z'):
            self.assertEqual(simulate(scene,mode)['summary']['targets']['target']['contact_ticks'],[10])
        self.assertEqual(simulate(scene,'local_z_swept')['summary']['targets']['target']['contact_ticks'],[10,11])

if __name__=='__main__':unittest.main(verbosity=2)
