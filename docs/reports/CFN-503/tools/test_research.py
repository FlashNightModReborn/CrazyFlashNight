"""Offline tooling tests only. All event streams here are explicitly SYNTHETIC, never AVM1 evidence."""
from __future__ import annotations
import copy,json,socket,sys,tempfile,time,unittest,uuid
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from common import BASELINE,TREE,PACKAGE,extract_assignment,fixture_digest,sha256,write_json,read_json
from prepare import prepare,select_cases
from analyze import analyze_run
from decide import decide_runs,validate_attestations
from production_facts import evaluate_production
from collector import Collector
REPO=PACKAGE.parents[2]

def synthetic_run(root):
    ident={'run_id':'offline-synthetic-run','build_id':'offline-synthetic-build','source_commit':BASELINE,'baseline_commit':BASELINE,'baseline_tree':TREE,'fixture_digest':fixture_digest(),'collector_nonce':'offline-synthetic-nonce'}
    cases=select_cases('production','smoke');events=[]
    def event(cid,experiment,name,fields):
        e={k:ident[k] for k in ['run_id','build_id','source_commit','fixture_digest']}
        e.update(case_id=cid,experiment=experiment,event=name,variant='baseline',sequence=len(events)+1,frame=0,phase='SYNTHETIC',fields=fields);events.append(e)
    event('production','SUITE','suite_begin',{'version':'WIN 20,0,0,0','player_type':'SYNTHETIC'})
    for c in cases:
        for name in c['required_events']:event(c['case_id'],c['experiment'],name,{'status':'PASS','reason':'SYNTHETIC tooling shape test'} if name=='case_end' else {})
    event('production','SUITE','suite_end',{'status':'PASS'})
    write_json(root/'identity.json',ident)
    manifest={'schema_version':1,'identity':ident,'lane':'production','scope':'smoke','cases':cases,'build':{},'generated_inputs':[{'path':'identity.json','sha256':sha256(root/'identity.json')}]}
    raw={'synthetic':True,'run_id':ident['run_id'],'nonce':ident['collector_nonce'],'version':'WIN 20,0,0,0','events':events}
    receipt={'identity':ident,'synthetic':True,'evidence_kind':'offline_synthetic_test','observed_version':raw['version']}
    write_json(root/'manifest.json',manifest);write_json(root/'raw-native.json',raw);receipt['raw_native_sha256']=sha256(root/'raw-native.json');write_json(root/'receipt.json',receipt)
    return manifest,receipt,raw

class EvidenceTests(unittest.TestCase):
    def test_missing_native_cannot_qualify(self):
        with tempfile.TemporaryDirectory() as d:
            r=analyze_run(d);self.assertFalse(r['native_qualified']);self.assertTrue(r['errors'])
    def test_synthetic_complete_capture_not_native(self):
        with tempfile.TemporaryDirectory() as d:
            synthetic_run(Path(d));r=analyze_run(d)
            self.assertFalse(r['native_qualified']);self.assertTrue(all(f['status']=='INCONCLUSIVE' for f in r['facts']))
            self.assertTrue(any('synthetic' in e for e in r['errors']))
    def test_case_contract_cannot_relax_itself(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d);m,_,_=synthetic_run(p);m['cases'][0]['required_events']=[];write_json(p/'manifest.json',m)
            r=analyze_run(p);self.assertIn('case manifest does not equal canonical lane/scope contract',r['errors'])
    def test_missing_nonce_and_input_manifest_rejected(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d);m,receipt,raw=synthetic_run(p)
            del m['identity']['collector_nonce'];raw.pop('nonce');m['generated_inputs']=[]
            write_json(p/'manifest.json',m);write_json(p/'raw-native.json',raw);write_json(p/'receipt.json',receipt)
            r=analyze_run(p);self.assertIn('collector run/nonce mismatch',r['errors']);self.assertIn('generated input manifest absent/empty',r['errors'])
    def test_duplicate_sequence_and_post_suite_observations(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d);m,_,raw=synthetic_run(p)
            raw['events'][2]['sequence']=raw['events'][1]['sequence']
            raw['events'][-1]['sequence']=2
            write_json(p/'raw-native.json',raw);r=analyze_run(p)
            self.assertIn('event sequence duplicate/out of order',r['errors'])
            self.assertTrue(any(c['collection_status']=='INCONCLUSIVE' for c in r['cases']))
    def test_case_event_order_is_not_presence(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d);_,_,raw=synthetic_run(p)
            a=raw['events'];a[3]['event'],a[4]['event']=a[4]['event'],a[3]['event']
            write_json(p/'raw-native.json',raw);r=analyze_run(p)
            self.assertEqual(r['cases'][0]['collection_status'],'INCONCLUSIVE')
    def test_source_fixture_drift_rejected(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d);m,_,_=synthetic_run(p);m['identity']['fixture_digest']='0'*64;write_json(p/'manifest.json',m)
            self.assertTrue(any('digest drift' in e for e in analyze_run(p)['errors']))
    def test_no_native_runs_never_select_route(self):
        r=decide_runs([]);self.assertFalse(r['production_authorized'])
        self.assertTrue(all(x['state']!='ELIGIBLE_FOR_SEPARATELY_AUTHORIZED_IMPLEMENTATION' for x in r['options']))
    def test_resource_binding_must_cover_all_runs_and_bytes(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d);(p/'SYNTHETIC.txt').write_text('tooling-only resource binding shape')
            artifact={'path':'SYNTHETIC.txt','sha256':sha256(p/'SYNTHETIC.txt')}
            base={'native_qualified':True,'resources':[{'repository_path':'test-resource','sha256':'1'*64}]}
            analyses=[dict(base,identity={'run_id':'a'}),dict(base,identity={'run_id':'b'})]
            claim={'gate_id':'RSL_SOURCE_BINDING','status':'PASS','run_ids':['a'],'observations':'SYNTHETIC','artifacts':[artifact],'resource_bindings':[{'repository_path':'test-resource','binary_sha256':'1'*64,'source_commit':BASELINE,'compiler_zero_zero':True}]}
            obj={'baseline_commit':BASELINE,'baseline_tree':TREE,'fixture_digest':fixture_digest(),'claims':[claim]};write_json(p/'attestation.json',obj)
            got,errors=validate_attestations(p/'attestation.json',analyses);self.assertNotIn('RSL_SOURCE_BINDING',got);self.assertTrue(errors)
            claim['run_ids']=['a','b'];analyses[1]['resources']=[{'repository_path':'test-resource','sha256':'2'*64}];write_json(p/'attestation.json',obj)
            got,errors=validate_attestations(p/'attestation.json',analyses);self.assertNotIn('RSL_SOURCE_BINDING',got);self.assertTrue(any('conflicting' in e for e in errors))
    def test_duplicate_claim_invalidates_first(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d);(p/'SYNTHETIC.txt').write_text('shape only')
            claim={'gate_id':'TEST','status':'PASS','run_ids':['a'],'observations':'SYNTHETIC','artifacts':[{'path':'SYNTHETIC.txt','sha256':sha256(p/'SYNTHETIC.txt')}]}
            obj={'baseline_commit':BASELINE,'baseline_tree':TREE,'fixture_digest':fixture_digest(),'claims':[claim,dict(claim,status='FAIL')]};write_json(p/'a.json',obj)
            got,errors=validate_attestations(p/'a.json',[{'native_qualified':True,'identity':{'run_id':'a'}}]);self.assertNotIn('TEST',got);self.assertTrue(errors)

class FactTests(unittest.TestCase):
    def test_missing_tick_fields_and_empty_candidate_are_inconclusive(self):
        ids=['E05-hop-tick-after-baseline','E05-hop-tick-after-air-owned-intervention','E05-flash-tick-after-baseline','E05-flash-tick-after-air-owned-intervention']
        cases=[{'experiment':'E05','case_id':x} for x in ids];events=[]
        for cid in ids:
            fields={'before':{'captured_old_source':1},'settled':{'tick_events':[{'before_kb':1,'before_state':'技能'}] if cid.endswith('baseline') else []},'after':{'state':'技能','knockback':0,'skill_float':2},'case_end':{'status':'PASS'}}
            events += [{'case_id':cid,'event':name,'sequence':i,'fields':value} for i,(name,value) in enumerate(fields.items())]
        result={x['id']:x for x in evaluate_production(cases,events)}
        self.assertEqual(result['E05.old_source_interference']['status'],'INCONCLUSIVE')
        self.assertNotEqual(result['E05.owned_intervention_rescues']['status'],'PASS')
    def test_empty_e06_is_not_negative_evidence(self):
        facts=evaluate_production([{'experiment':'E06','case_id':'x'}],[{'case_id':'x','event':'case_end','fields':{'status':'PASS'}}])
        self.assertEqual(facts[0]['status'],'INCONCLUSIVE')
    def test_lexical_function_extract_ignores_comment_braces(self):
        source='x = function() { var s="}"; /* } */ if(true){s="{";} }; trailing'
        self.assertEqual(extract_assignment(source,'x = function'),source.split('; trailing')[0]+';')

class GenerationAndCollectorTests(unittest.TestCase):
    def test_three_lanes_generate_without_any_swf(self):
        import xml.etree.ElementTree as ET
        for lane in ['micro','production','gear']:
            for scope in ['smoke','full']:
                out=REPO/'tmp/cfn-503'/('offline-test-'+lane+'-'+uuid.uuid4().hex)
                m=prepare(REPO,out,lane,scope)
                self.assertEqual(len(m['cases']),len(select_cases(lane,scope)))
                self.assertFalse(list(out.rglob('*.swf')))
                for p in out.rglob('*.xml'):ET.parse(p)
                for p in out.rglob('*.as'):
                    raw=p.read_bytes();self.assertTrue(raw.startswith(b'\xef\xbb\xbf'));self.assertNotEqual(raw[3:6],b'\xef\xbb\xbf')
                before=sha256(out/'manifest.json')
                with self.assertRaises(ValueError):prepare(REPO,out,lane,scope)
                self.assertEqual(before,sha256(out/'manifest.json'))
    def test_collector_rejects_wrong_nonce_and_accepts_only_synthetic_packet(self):
        with tempfile.TemporaryDirectory() as d:
            out=Path(d)/'synthetic-collector.json';c=Collector('r','n',out,5);c.start()
            for nonce in ['wrong','n']:
                with socket.create_connection(('127.0.0.1',c.port),timeout=2) as s:
                    s.sendall(json.dumps({'synthetic':True,'run_id':'r','nonce':nonce,'events':[]}).encode()+b'\0')
                    if nonce=='n':self.assertIn(b'CFN503_ACCEPTED:r',s.recv(1024))
            self.assertTrue(c.done.wait(2));c.close();self.assertTrue(read_json(out)['synthetic'])
    def test_collector_can_close_before_start(self):
        with tempfile.TemporaryDirectory() as d:
            c=Collector('r','n',Path(d)/'x.json');c.close()

if __name__=='__main__':unittest.main(verbosity=2)
