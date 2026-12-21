"""Fail-closed qualification of recorded native evidence; never promotes source/mock to FP20."""
from __future__ import annotations
import re
from pathlib import Path
from common import BASELINE,TREE,fixture_digest,read_json,sha256,write_json,baseline_guard
from production_facts import evaluate_production
KEYS=('run_id','build_id','source_commit','fixture_digest','baseline_commit','baseline_tree')

def analyze_run(run_dir,repo=None):
    run=Path(run_dir).resolve();errors=[];warnings=[];manifest={};receipt={};raw={}
    def load(name):
        try:return read_json(run/name)
        except (OSError,ValueError,UnicodeError) as e:errors.append(name+': '+str(e));return {}
    manifest=load('manifest.json');receipt=load('receipt.json');raw=load('raw-native.json')
    if not all(isinstance(x,dict) for x in [manifest,receipt,raw]):
        return {'schema_version':1,'status':'INCONCLUSIVE','native_qualified':False,'errors':['object documents required'],'cases':[],'facts':[],'production_authorized':False}
    identity=manifest.get('identity',{});reported=receipt.get('identity',{})
    for key in KEYS:
        if not identity.get(key) or identity.get(key)!=reported.get(key):errors.append('receipt identity mismatch: '+key)
    if identity.get('baseline_commit')!=BASELINE or identity.get('baseline_tree')!=TREE:errors.append('frozen baseline mismatch')
    if identity.get('fixture_digest')!=fixture_digest():errors.append('fixture/tool digest drift; re-review affected cases before reusing evidence')
    if repo is not None:
        try:
            current=baseline_guard(repo)
            if current['source_commit']!=identity.get('source_commit'):errors.append('current source commit differs from run')
        except (ValueError,OSError) as e:errors.append('repository gate: '+str(e))
    if receipt.get('evidence_kind')!='native_fp20':errors.append('not an actual native_fp20 receipt')
    if receipt.get('synthetic') is True or raw.get('synthetic') is True:errors.append('synthetic evidence cannot qualify native behavior')
    for flag in ['compiler_zero_zero','generated_inputs_verified','native_started','native_completed','player_unchanged','swf_unchanged','generated_inputs_unchanged','resources_unchanged','manifest_unchanged','repository_identity_unchanged','compiler_unchanged']:
        if receipt.get(flag) is not True:errors.append('native receipt gate absent/false: '+flag)
    if receipt.get('compile_exit')!=0:errors.append('compile exit is not zero')
    atomic=run/'evidence/compile-receipt.json'
    if not atomic.is_file() or sha256(atomic)!=receipt.get('atomic_compile_sha256'):errors.append('atomic compile receipt hash absent/mismatch')
    if (run/'manifest.json').is_file() and sha256(run/'manifest.json')!=receipt.get('manifest_sha256'):errors.append('manifest receipt binding absent/mismatch')
    if str(raw.get('player_type','')).lower()!='standalone' or raw.get('player_type')!=receipt.get('observed_player_type'):errors.append('actual standalone projector identity absent/mismatch')
    if receipt.get('function_size_exit')!=0:errors.append('read-only SWF function size gate missing/failed')
    for owner in ['compiler','player','swf']:
        if not isinstance(receipt.get(owner),dict) or not re.fullmatch('[0-9a-fA-F]{64}',str(receipt.get(owner,{}).get('sha256',''))):errors.append(owner+' hash absent')
    version=str(raw.get('version',''))
    if not re.match(r'^(WIN|MAC|LNX) 20,',version) or version!=receipt.get('observed_version'):errors.append('observed FP20 version mismatch')
    if not isinstance(identity.get('collector_nonce'),str) or not identity.get('collector_nonce') or raw.get('run_id')!=identity.get('run_id') or raw.get('nonce')!=identity.get('collector_nonce'):errors.append('collector run/nonce mismatch')
    rawpath=run/'raw-native.json'
    if rawpath.is_file() and sha256(rawpath)!=receipt.get('raw_native_sha256'):errors.append('raw native hash mismatch')
    if not isinstance(manifest.get('generated_inputs'),list) or not manifest.get('generated_inputs'):errors.append('generated input manifest absent/empty')
    for row in manifest.get('generated_inputs',[]):
        p=(run/row.get('path','')).resolve()
        if not p.is_relative_to(run) or not p.is_file() or sha256(p)!=row.get('sha256'):errors.append('generated input drift: '+row.get('path',''))
    swf=manifest.get('build',{}).get('swf_relative')
    if swf:
        p=(run/swf).resolve()
        if not p.is_relative_to(run) or not p.is_file() or sha256(p)!=receipt.get('swf',{}).get('sha256'):errors.append('archived SWF mismatch')
    else:errors.append('portable SWF path absent')
    logs=run/'evidence/compiler_errors.txt'
    if not logs.is_file() or sha256(logs)!=receipt.get('compiler_errors_sha256'):errors.append('compiler diagnostics hash absent/mismatch')
    elif not re.search(r'(?i)(?:0\s*(?:个)?\s*(?:错误|errors?)[,，\s]+0\s*(?:个)?\s*(?:警告|warnings?))',logs.read_text(encoding='utf-8-sig',errors='replace')):errors.append('compiler 0/0 not present in actual diagnostics')
    events=raw.get('events',[])
    if not isinstance(events,list) or not events:events=[];errors.append('native event stream missing')
    prior=0
    for e in events:
        if not isinstance(e,dict):errors.append('event is not object');continue
        for key in ['run_id','build_id','source_commit','fixture_digest']:
            if e.get(key)!=identity.get(key):errors.append('event identity mismatch '+key);break
        seq=e.get('sequence')
        if not isinstance(seq,int) or isinstance(seq,bool) or seq<=prior:errors.append('event sequence duplicate/out of order')
        else:prior=seq
        if not isinstance(e.get('fields'),dict):errors.append('event fields absent')
        if not isinstance(e.get('frame'),(int,float)) or not isinstance(e.get('phase'),str):errors.append('frame/phase metadata absent')
    events=[e for e in events if isinstance(e,dict)]
    starts=[e for e in events if e.get('event')=='suite_begin'];ends=[e for e in events if e.get('event')=='suite_end']
    if len(starts)!=1 or len(ends)!=1:errors.append('exactly one suite_begin/suite_end required')
    else:
        if starts[0].get('fields',{}).get('version')!=version:errors.append('suite observed version differs')
        if starts[0].get('sequence',0)>=ends[0].get('sequence',0):errors.append('suite ordering invalid')
        end_status=ends[0].get('fields',{}).get('status')
        if end_status not in ['PASS','INCONCLUSIVE']:errors.append('suite completion status absent/invalid')
        elif end_status=='INCONCLUSIVE':warnings.append('suite incomplete: only individually complete cases can support facts')
    definitions=manifest.get('cases',[]);results=[]
    from prepare import select_cases
    try:
        canonical=select_cases(manifest.get('lane'),manifest.get('scope'))
        if definitions!=canonical:errors.append('case manifest does not equal canonical lane/scope contract')
        definitions=canonical
    except (OSError,ValueError,TypeError) as e:
        errors.append('invalid canonical case selection: '+str(e));definitions=[]
    if not isinstance(definitions,list) or not definitions:definitions=[];errors.append('expected case manifest missing')
    if len({c.get('case_id') for c in definitions})!=len(definitions):errors.append('duplicate expected case ids')
    for c in definitions:
        cid=c['case_id'];seen=[e for e in events if e.get('case_id')==cid];names=[e.get('event') for e in seen]
        required=c.get('required_events',['case_begin','before','stimulus','after','settled','case_end'])
        missing=[x for x in required if x not in names];end=[e for e in seen if e.get('event')=='case_end']
        status='INCONCLUSIVE';reason='missing observations: '+','.join(missing)
        if len(end)==1 and names.count('case_begin')==1 and not missing:
            status=end[0].get('fields',{}).get('status','INCONCLUSIVE');reason=end[0].get('fields',{}).get('reason','')
            if status not in ['PASS','FAIL','INCONCLUSIVE','SKIPPED']:status='INCONCLUSIVE';reason='unknown case status'
            # Each required observation must occur exactly once, in its own case and suite window.
            core=[next((e for e in seen if e.get('event')==name),None) for name in required]
            sequences=[e.get('sequence',-1) for e in core if e is not None]
            if any(names.count(name)!=1 for name in required) or sequences!=sorted(set(sequences)):
                status='INCONCLUSIVE';reason='required observations duplicated or out of order'
            elif starts and ends and (not sequences or sequences[0]<=starts[0].get('sequence',0) or sequences[-1]>=ends[0].get('sequence',0)):
                status='INCONCLUSIVE';reason='case outside suite boundary'
            # Case collection cannot be PASS if its own recorder reports a failure/error.
            if any(e.get('event')=='error' for e in seen):status='INCONCLUSIVE';reason='fixture/environment error recorded'
        results.append({'case_id':cid,'experiment':c.get('experiment'),'collection_status':status,'reason':reason,'missing_events':missing})
    # Predicate modules see only cases whose capture itself is complete; others remain INCONCLUSIVE.
    complete={r['case_id'] for r in results if r['collection_status']=='PASS'}
    qualified_events=[e for e in events if e.get('case_id') in complete]
    facts=[]
    if manifest.get('lane')=='micro':
        try:
            from micro_facts import evaluate_micro
            facts=evaluate_micro(definitions,qualified_events)
        except ImportError:errors.append('micro predicate module absent')
    else:facts=evaluate_production(definitions,qualified_events)
    native_ok=not errors
    for f in facts:
        f['observed_status']=f.get('status','INCONCLUSIVE');f['native_qualified']=native_ok
        if not native_ok:f['status']='INCONCLUSIVE'
    bindings=manifest.get('build',{}).get('resources',[])
    result={'schema_version':1,'status':'PASS' if native_ok and all(r['collection_status']=='PASS' for r in results) else 'INCONCLUSIVE',
        'native_qualified':native_ok,'evidence_kind':'verified_native_fp20' if native_ok else 'unqualified',
        'identity':identity,'lane':manifest.get('lane'),'scope':manifest.get('scope'),'errors':list(dict.fromkeys(errors)),
        'warnings':warnings,'cases':results,'facts':facts,'resources':bindings,
        'resource_source_binding_required':bool(bindings),'resource_source_verified':False if bindings else True,
        'analysis_meaning':'PASS means native identity and requested capture are qualified; evaluate individual fact statements separately.',
        'production_authorized':False,'production_ready':False,'raw_native_sha256':receipt.get('raw_native_sha256')}
    return result
