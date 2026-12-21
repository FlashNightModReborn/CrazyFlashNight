"""Select only previously adjudicated implementation scopes from qualified B evidence.
No function here edits production, grants permission, or declares release readiness.
"""
from __future__ import annotations
from pathlib import Path
from common import BASELINE,TREE,PACKAGE,fixture_digest,read_json,sha256
from analyze import analyze_run

def validate_attestations(path,analyses):
    if path is None:return {},['No native review/asset-source binding supplied.']
    path=Path(path).resolve();value=read_json(path);errors=[];accepted={}
    identities=[a.get('identity',{}) for a in analyses if a.get('native_qualified')]
    valid_runs={x.get('run_id') for x in identities}
    if value.get('baseline_commit')!=BASELINE or value.get('baseline_tree')!=TREE or value.get('fixture_digest')!=fixture_digest():
        return {},['Attestation baseline/fixture identity mismatch.']
    seen_claims=set()
    for claim in value.get('claims',[]):
        cid=claim.get('gate_id');runs=claim.get('run_ids',[]);artifacts=claim.get('artifacts',[])
        if cid in seen_claims:
            accepted.pop(cid,None);errors.append(str(cid)+': duplicate gate claim');continue
        seen_claims.add(cid)
        if not cid or claim.get('status')!='PASS' or not runs or not set(runs).issubset(valid_runs) or not claim.get('observations') or not artifacts:
            errors.append(str(cid)+': missing qualified runs, explicit observations or artifacts');continue
        good=True
        for record in artifacts:
            p=(path.parent/record.get('path','')).resolve()
            if not p.is_relative_to(path.parent) or not p.is_file() or sha256(p)!=record.get('sha256'):
                good=False;errors.append(str(cid)+': artifact absent/hash mismatch');break
        if not good:continue
        if cid=='RSL_SOURCE_BINDING':
            matches={};conflict=False
            dependency_runs={a.get('identity',{}).get('run_id') for a in analyses if a.get('native_qualified') and a.get('resources')}
            if not dependency_runs.issubset(set(runs)):
                errors.append(cid+': binding omits a dependent native run');continue
            for analysis in analyses:
                if analysis.get('identity',{}).get('run_id') in runs:
                    for resource in analysis.get('resources',[]):
                        p=resource['repository_path'];digest=resource.get('sha256')
                        if p in matches and matches[p]!=digest:conflict=True
                        matches[p]=digest
            if conflict:
                errors.append(cid+': conflicting resource bytes across runs');continue
            bindings=claim.get('resource_bindings',[])
            supplied={r.get('repository_path'):r for r in bindings}
            if not matches or any(p not in supplied or supplied[p].get('binary_sha256')!=digest or supplied[p].get('source_commit')!=BASELINE or supplied[p].get('compiler_zero_zero') is not True for p,digest in matches.items()):
                errors.append(cid+': exact frozen source and actual resource binary bindings incomplete');continue
        # This is an explicit native-agent review with linked bytes, not a cryptographic trust claim.
        accepted[cid]={'qualification':'reviewed_native_evidence','run_ids':runs,'observations':claim['observations'],'artifacts':artifacts}
    return accepted,errors

def decide_runs(run_dirs,repo=None,attestations=None):
    analyses=[analyze_run(p,repo) for p in run_dirs]
    table=read_json(PACKAGE/'decision-table.json')
    claims,claim_errors=validate_attestations(attestations,analyses)
    facts={};cases={};errors=[]
    qualified=[a for a in analyses if a.get('native_qualified')]
    for a in qualified:
        for f in a['facts']:
            fid=f['id'];status=f['status']
            if status=='INCONCLUSIVE':continue
            if fid in facts and facts[fid]!=status:errors.append('Contradictory native fact: '+fid)
            else:facts[fid]=status
        for c in a['cases']:
            cases.setdefault(c['experiment'],[]).append(c)
    if len({(a['identity']['source_commit'],a['identity']['fixture_digest']) for a in qualified})>1:errors.append('Mixed source/fixture identities')
    from prepare import select_cases
    expected={}
    for lane in ['micro','production','gear']:
        for c in select_cases(lane,'full'):expected.setdefault(c['experiment'],set()).add(c['case_id'])
    coverage={}
    for experiment,ids in expected.items():
        passed={c['case_id'] for c in cases.get(experiment,[]) if c['collection_status']=='PASS'}
        failed={c['case_id'] for c in cases.get(experiment,[]) if c['collection_status'] in ['FAIL','INCONCLUSIVE']}
        coverage[experiment]={'complete':ids.issubset(passed) and not failed,'expected':len(ids),'completed':len(ids & passed),'missing':sorted(ids-passed),'conflicting_or_failed':sorted(failed)}
    options=[]
    for route in table['routes']:
        blockers=[]
        if route.get('always_requires_new_adjudication'):
            state='REVIEW_REQUIRED';blockers.append(route['stop_reason'])
        else:
            for exp in route.get('required_full_experiments',[]):
                if not coverage[exp]['complete']:blockers.append(exp+': complete qualified baseline/control set absent')
            for fid in route.get('required_native_facts',[]):
                if facts.get(fid)!='PASS':blockers.append(fid+': '+facts.get(fid,'INCONCLUSIVE'))
            for gate in route.get('required_native_reviews',[]):
                if gate not in claims:blockers.append(gate+': native evidence review absent')
            if errors:blockers+=errors
            state='ELIGIBLE_FOR_SEPARATELY_AUTHORIZED_IMPLEMENTATION' if not blockers else 'BLOCKED'
        options.append({'route_id':route['route_id'],'state':state,'blockers':blockers,
            'allowed_scope':route['allowed_scope'],'minimal_patch':route['minimal_patch'],
            'postpatch_gates':route['postpatch_gates'],'production_ready':False,'authorization_granted':False})
    return {'schema_version':1,'baseline_commit':BASELINE,'fixture_digest':fixture_digest(),
        'stage':'A_RESEARCH_OR_B_EVIDENCE_REVIEW','native_runs_qualified':len(qualified),
        'analysis_errors':[{'run':str(p),'errors':a.get('errors',[])} for p,a in zip(run_dirs,analyses) if a.get('errors')],
        'cross_run_errors':errors,'native_review_errors':claim_errors,'native_fact_statuses':facts,
        'experiment_coverage':coverage,'options':options,
        'production_authorized':False,'production_ready':False,
        'rule':'A route can become eligible for implementation only; existing separate C authorization and all candidate/standard-entry gates are still required. This tool never mutates production.'}
