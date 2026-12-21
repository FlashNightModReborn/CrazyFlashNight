"""Portable tool-only regression checks. No PS, CS6, projector, or native claim.

Run: python -B docs/reports/CFN-503/tools/test_native_runner.py [--repo PATH]
     [--output PATH/to/tool-selftest.json]
The collector tests use loopback and disposable synthetic data. A process-launch
sentinel prevents any accidental native action even when this test runs on Windows.
"""
from pathlib import Path
import argparse, ast, copy, importlib, json, os, socket, sys, tempfile, time, types


def run_checks(root: Path) -> dict:
    tools=root/'docs/reports/CFN-503/tools'
    sys.path.insert(0,str(tools));sys.dont_write_bytecode=True
    native=importlib.import_module('native');collection=importlib.import_module('collector')
    # Any accidental process launch fails this tool test before reaching a host.
    process_module=native.subprocess
    def forbidden_process(*args,**kwargs):
        raise AssertionError('TOOL_SELFTEST_MUST_NOT_LAUNCH_ANY_PROCESS')
    native.subprocess=types.SimpleNamespace(run=forbidden_process,Popen=forbidden_process,
        TimeoutExpired=process_module.TimeoutExpired,DEVNULL=process_module.DEVNULL)
    checks=[]
    for name in ['native.py','collector.py']:
        ast.parse((tools/name).read_text())
    checks.append('python_ast')
    ps=(tools/'compile-native.ps1').read_bytes()
    assert ps[:3]==b'\xef\xbb\xbf' and ps.count(b'\xef\xbb\xbf')==1
    checks.append('ps_single_bom')
    with tempfile.TemporaryDirectory(prefix='cfn503-runner-tool-selfcheck-') as tmp:
        base=Path(tmp)
        c=collection.Collector('UNIT_TEST_NOT_NATIVE','nonce',base/'never-started.json',8)
        c.close();c.close()
        assert c.server.fileno()==-1 and not c.thread.is_alive() and not (base/'never-started.json').exists()
        checks.append('collector_close_before_start_idempotent')
        c=collection.Collector('UNIT_TEST_NOT_NATIVE','nonce',base/'transport-unit-only.json',10);c.start()
        with socket.create_connection(('127.0.0.1',c.port)) as s:
            s.sendall(b'{')
            deadline=time.monotonic()+2
            while c._connection is None and time.monotonic()<deadline:time.sleep(.01)
            assert c._connection is not None
            time.sleep(3.15)
        with socket.create_connection(('127.0.0.1',c.port)) as s:
            s.sendall(b'not-json\0')
        with socket.create_connection(('127.0.0.1',c.port)) as s:
            s.sendall(b'<policy-file-request/>\0');assert b'cross-domain-policy' in s.recv(2048)
        packet={'run_id':'UNIT_TEST_NOT_NATIVE','nonce':'nonce','events':[{'transport_unit_test_only':True}],'version':'NOT_A_PLAYER'}
        with socket.create_connection(('127.0.0.1',c.port)) as s:
            s.sendall(json.dumps(packet).encode()+b'\0');assert b'CFN503_ACCEPTED' in s.recv(512)
        assert c.done.wait(2) and c.envelope==packet and c.error is None and c.rejected_connections>=2 and c.last_connection_error is not None
        c.close();assert not c.thread.is_alive()
        checks.append('slow_malformed_policy_then_valid_transport')
        c=collection.Collector('UNIT_TEST_NOT_NATIVE','nonce',base/'stop-active.json',10);c.start()
        client=socket.create_connection(('127.0.0.1',c.port));client.sendall(b'{');time.sleep(.05)
        begin=time.monotonic();c.close();client.close()
        assert time.monotonic()-begin<4.5 and not c.thread.is_alive()
        checks.append('collector_close_active_connection')
        identity=dict(run_id='unit',build_id='build',source_commit='source',fixture_digest='fixture')
        rows=[]
        for n,event in enumerate(['suite_begin','case_begin','case_end','suite_end'],1):
            rows.append(dict(identity,event=event,sequence=n,case_id='case' if event.startswith('case_') else 'suite',fields={'version':'WIN 20,0,0,0','player_type':'StandAlone'}))
        envelope=dict(run_id='unit',nonce='n',version='WIN 20,0,0,0',player_type='StandAlone',events=rows)
        manifest=dict(identity=identity,cases=[{'case_id':'case'}])
        assert native._envelope_problems(envelope,manifest,'n')==[]
        bad=copy.deepcopy(envelope);bad['events'][1]['build_id']='foreign'
        assert 'NATIVE_EVENT_IDENTITY_MISMATCH' in native._envelope_problems(bad,manifest,'n')
        bad=copy.deepcopy(envelope);bad['events'][2]['sequence']=8
        assert 'NATIVE_EVENT_SEQUENCE_NOT_EXACT' in native._envelope_problems(bad,manifest,'n')
        bad=copy.deepcopy(envelope);bad['events'].pop(2)
        assert 'EXACT_CASE_SET_MISSING_case_end' in native._envelope_problems(bad,manifest,'n')
        checks.append('envelope_build_sequence_exact_case_negative_controls')
        p=base/'input.as';p.write_text('UNIT_TEST_ONLY')
        guard_manifest={'generated_inputs':[dict(path='input.as',sha256=native.sha256(p))]}
        assert native._input_checks(base,guard_manifest)[0]['matches']
        p.write_text('changed');assert not native._input_checks(base,guard_manifest)[0]['matches']
        try:native._input_checks(base,{'generated_inputs':[dict(path='../outside',sha256='x')]})
        except ValueError:pass
        else:raise AssertionError('escape accepted')
        checks.append('generated_source_hash_and_path_guards')
        fake_repo=base/'repo';fake_repo.mkdir()
        original_platform=native.os
        # The unsupported-platform branch is also checked on Windows without launching native work.
        native.os=types.SimpleNamespace(name='unit-nonwindows',replace=os.replace)
        outside=base/'forbidden-output'
        try:native.run_native(fake_repo,'gear','smoke',base/'no-player',outside,'unit')
        except ValueError as e:assert 'OUTPUT_MUST_BE' in str(e)
        else:raise AssertionError('failure receipt path escaped repo/tmp/cfn-503')
        assert not outside.exists()
        out=fake_repo/'tmp/cfn-503/nonwindows'
        try:native.run_native(fake_repo,'gear','smoke',base/'no-player',out,'UNIT TEST DOES NOT AUTHORIZE NATIVE')
        except ValueError as e:assert 'WINDOWS_CS6' in str(e)
        else:raise AssertionError('cloud allowed native')
        receipt=json.loads((out/'receipt.json').read_text());original=(out/'receipt.json').read_bytes()
        assert 'WINDOWS_CS6' in receipt['first_error']['message'] and not receipt['native_started'] and not receipt['production_authorized']
        assert receipt['evidence_kind']=='native_environment_inconclusive' and not (out/'raw-native.json').exists()
        try:native.run_native(fake_repo,'gear','smoke',base/'no-player',out,'unit')
        except ValueError as e:assert 'OUTPUT_EXISTS' in str(e)
        else:raise AssertionError('old output accepted')
        assert (out/'receipt.json').read_bytes()==original
        native.os=original_platform
        checks.append('platform_failure_receipt_confined_and_existing_attempt_preserved')
        saved=(native.os,native.baseline_guard,native.prepare,native.Collector)
        captured=[]
        def new_collector(*args,**kw):
            c=collection.Collector(*args,**kw);captured.append(c);return c
        native.os=types.SimpleNamespace(name='nt',replace=os.replace)
        native.baseline_guard=lambda repo:dict(source_commit='UNIT_TEST_NOT_NATIVE',source_tree='tree',baseline_commit='base',baseline_tree='tree',fixture_digest='fixture')
        native.Collector=new_collector
        fakeplayer=base/'not-a-player.txt';fakeplayer.write_text('UNIT TEST: NOT AN EXECUTABLE')
        def prepare_fail(repo,out,lane,scope,run_id,port,nonce,resources=None):
            out.mkdir(parents=True);(out/'identity.json').write_text(json.dumps({'run_id':run_id}))
            raise OSError('INJECTED_PREPARATION_FIRST_CAUSE')
        native.prepare=prepare_fail
        out=fake_repo/'tmp/cfn-503/prepare-failure'
        try:native.run_native(fake_repo,'gear','smoke',fakeplayer,out,'UNIT TEST NO NATIVE')
        except OSError as e:assert str(e)=='INJECTED_PREPARATION_FIRST_CAUSE'
        else:raise AssertionError('injection missed')
        receipt=json.loads((out/'receipt.json').read_text())
        assert receipt['first_error']['message']=='INJECTED_PREPARATION_FIRST_CAUSE'
        assert receipt['collector_closed'] and captured[-1].server.fileno()==-1 and not captured[-1].thread.is_alive()
        assert receipt['cleanup_errors']==[] and receipt['resource_source_verified'] is False
        checks.append('prepare_first_cause_and_unstarted_socket_cleanup')
        def competitor(repo,out,lane,scope,run_id,port,nonce,resources=None):
            out.mkdir(parents=True);(out/'identity.json').write_text(json.dumps({'run_id':'OTHER_RUN'}))
            (out/'receipt.json').write_text('OTHER_RUN_EVIDENCE')
            raise FileExistsError('SIMULATED_CONCURRENT_OWNER')
        native.prepare=competitor;out=fake_repo/'tmp/cfn-503/competing-owner'
        try:native.run_native(fake_repo,'gear','smoke',fakeplayer,out,'UNIT TEST NO NATIVE')
        except FileExistsError as e:assert str(e)=='SIMULATED_CONCURRENT_OWNER'
        else:raise AssertionError('race injection missed')
        assert (out/'receipt.json').read_text()=='OTHER_RUN_EVIDENCE' and captured[-1].server.fileno()==-1
        checks.append('concurrent_prepare_failure_cannot_overwrite_foreign_receipt')
        native.os,native.baseline_guard,native.prepare,native.Collector=saved
        prep=importlib.import_module('prepare')
        map_dir=fake_repo/'tmp/cfn-503/resource-config';map_dir.mkdir(parents=True)
        map_file=map_dir/'resources.json'
        logical='flashswf/arts/things0.swf'
        sample={'schema_version':1,'baseline_commit':prep.BASELINE,'resources':{
            logical:{'path':'tmp/cfn-503/resource-config/missing.swf','sha256':'0'*64}}}
        # These controls create JSON only. No SWF bytes are fabricated, copied, compiled or executed.
        def rejected_map(value,reason,path=map_file):
            path.write_text(json.dumps(value),encoding='utf-8')
            try:prep.load_resource_map(fake_repo,path)
            except ValueError as e:assert reason in str(e),(reason,str(e))
            else:raise AssertionError('invalid resource map accepted: '+reason)
        assert prep.load_resource_map(fake_repo) is None
        rejected_map(sample,'RESOURCE_MAP_OUTSIDE_RESEARCH_TMP',base/'outside-map.json')
        rejected_map(sample,'RESOURCE_MAP_EXTENSION_REQUIRED_',map_dir/'wrong-extension.txt')
        checks.append('resource_map_path_and_extension_confined')
        bad=copy.deepcopy(sample);bad['resources'][logical]['path']='flashswf/arts/things0.swf'
        rejected_map(bad,'RESOURCE_SOURCE_OUTSIDE_RESEARCH_TMP')
        bad=copy.deepcopy(sample);bad['resources'][logical]['path']='tmp/cfn-503/resource-config/source.txt'
        rejected_map(bad,'RESOURCE_SOURCE_EXTENSION_REQUIRED_')
        rejected_map(sample,'RESOURCE_SOURCE_MISSING')
        checks.append('resource_source_path_extension_and_missing_file_rejected')
        bad=copy.deepcopy(sample);bad['schema_version']=True
        rejected_map(bad,'RESOURCE_MAP_SCHEMA_VERSION_1_REQUIRED')
        bad=copy.deepcopy(sample);bad['baseline_commit']='0'*40
        rejected_map(bad,'RESOURCE_MAP_BASELINE_MISMATCH')
        bad=copy.deepcopy(sample);bad['resources']={'flashswf/arts/unapproved.swf':sample['resources'][logical]}
        rejected_map(bad,'RESOURCE_MAP_LOGICAL_KEY_NOT_ALLOWED')
        bad=copy.deepcopy(sample);bad['resources'][logical]['sha256']='not-a-sha256'
        rejected_map(bad,'RESOURCE_MAP_SHA256_INVALID')
        checks.append('resource_map_schema_baseline_keys_and_hash_format_rejected')
    native.subprocess=process_module
    return {'schema':'cfn503.native-runner-tool-selftest.v1','evidence_kind':'synthetic_tool_selftest',
        'checks':checks,'passed':len(checks),'powershell_executed':False,'cs6_executed':False,
        'player_executed':False,'native_behavior':'NOT_TESTED','production_authorized':False}


def main() -> None:
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repo',type=Path,default=Path(__file__).resolve().parents[4])
    parser.add_argument('--output',type=Path)
    args=parser.parse_args()
    result=run_checks(args.repo.resolve())
    content=json.dumps(result,ensure_ascii=False,indent=2)+'\n'
    if args.output:
        args.output.parent.mkdir(parents=True,exist_ok=True)
        args.output.write_text(content,encoding='utf-8')
    print(content,end='')


if __name__=='__main__':
    main()
