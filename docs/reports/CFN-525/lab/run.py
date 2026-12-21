#!/usr/bin/env python3
"""CFN-525 isolated differential runner, Python stdlib + Node; no game writes."""
import argparse, collections, csv, hashlib, json, math, os, platform, subprocess, sys, time
from pathlib import Path
from cases import generate, CAL_SEED, HOLDOUT_SEED
from compare_oracle import evaluate_source_result
from oracle_geometry import run_self_tests

HERE=Path(__file__).resolve().parent
FROZEN='7ecf4872aba7fe6f4a1333c6ab707042e0e33e1e'
TREE='e46e486039ffbf140f887ae81b8c65bb781ee932'

def digest(p):return hashlib.sha256(Path(p).read_bytes()).hexdigest()
def write(p,obj):
    Path(p).write_text(json.dumps(obj,ensure_ascii=False,indent=2,allow_nan=False)+'\n',encoding='utf-8')
def git(repo,*args):return subprocess.check_output(['git','-C',str(repo),*args],text=True).strip()
def quantile(a,p):
    if not a:return None
    a=sorted(a);return a[min(len(a)-1,int((len(a)-1)*p))]

def intent_observation(s,r):
    """Input intent is labelled independently; a geometric contact is not a success label."""
    intent=s.get('intent','unspecified');p=r['point']
    if not p['valid']:return 'NO_VALID_AIM_SAMPLE'
    if 'ambiguous' in intent:return 'AMBIGUOUS_NOT_SCORABLE'
    if intent in ('ground','intentional-ground'):
        return 'DEPTH_BORROWED_AGAINST_LABEL' if p['source']=='mouse-target' else 'NO_TARGET_DEPTH_BORROW'
    if intent=='rear-target':
        return 'DIFFERENT_TARGET_SELECTED' if p.get('selected')!=s['target']['id'] else 'LABELLED_TARGET_SELECTED'
    if intent in ('edge-target','target') and s['mode']=='manual':
        return 'TARGET_DEPTH_ASSIST' if p['source']=='mouse-target' else 'NO_TARGET_DEPTH_ASSIST'
    if intent=='wall-must-not-be-bypassed':return 'REQUIRES_PATH_COMPARISON'
    return 'ACTIVE_POINT_POLICY_ONLY'

def summarize(cases,rows,out):
    caseby={x['id']:x for x in cases};by=collections.defaultdict(dict)
    for r in rows:by[r['id']][r['variant']]=r
    variants=list(by[next(iter(by))]);splits=sorted({s.get('split','independent-holdout') for s in cases})
    summaries=[];strata=collections.defaultdict(lambda:collections.Counter());failures=[];firstdiff=[]
    orows=[];ostats=collections.Counter();per_target=[];target_contacts=[];intent_rows=[]
    for s in cases:
        baseline=by[s['id']]['current'];bt={x['target'] for x in baseline.get('contacts',[])};wanted=s['target']['id']
        b= wanted in bt
        for v,r in by[s['id']].items():
            targets={x['target'] for x in r.get('contacts',[])};hit=wanted in targets
            split=s.get('split','independent-holdout');group=s.get('group',split)
            if not r.get('projectionAvailable'):status='AIM_PROJECTION_NOT_AVAILABLE'
            elif hit:status='GEOMETRIC_CONTACT_OPPORTUNITY'
            else:status=r['reason']
            off_target=bool(targets-{wanted})
            row={'id':s['id'],'variant':v,'split':split,'group':group,'mode':s['mode'],'weapon':s['weapon'],
                 'primary_contact_opportunity':hit,'baseline_contact':b,'recovered':hit and not b,'new_lost':b and not hit,
                 'other_target_opportunity':off_target,'source':r['point']['source'],'selected':r['point'].get('selected'),
                 'status':status,'first_frame':next((c['frame']for c in r.get('contacts',[])if c['target']==wanted),None),
                 'settlement':'NOT_RUN'}
            row['intent']=s.get('intent','unspecified');row['intent_observation']=intent_observation(s,r)
            if s['mode']=='manual':intent_rows.append({k:row[k]for k in ['id','variant','intent','intent_observation','selected','source','primary_contact_opportunity','other_target_opportunity']})
            for t in s.get('targets',[s['target']]):
                contact=next((c for c in r.get('contacts',[])if c['target']==t['id']),None)
                target_contacts.append(dict(id=s['id'],variant=v,target=t['id'],primary=t['id']==wanted,contact=contact,
                    selected=r['point'].get('selected')==t['id'],settlement='NOT_RUN'))
            for dim,value in [('split',split),('group',group),('shape',s.get('shape',s.get('geometry_kind','controlled'))),
                              ('weapon',s['weapon']),('mode',s['mode']),*s.get('strata',{}).items()]:
                key=(dim,str(value),v);st=strata[key];st['n']+=1;st['contact']+=hit;st['baseline']+=b
                st['recovered']+=hit and not b;st['new_lost']+=b and not hit;st['other_target']+=off_target
            per_target.append(row)
            if row['new_lost'] or row['other_target_opportunity']:failures.append(row)
            if v!='current':
                checks=[('selected',baseline['point'].get('selected'),r['point'].get('selected')),
                        ('aim-xy',[baseline['point'].get('worldX'),baseline['point'].get('worldY')],[r['point'].get('worldX'),r['point'].get('worldY')]),
                        ('aim-z',baseline['point'].get('worldZ'),r['point'].get('worldZ')),
                        ('pose',baseline['pose'].get('allowed'),r['pose'].get('allowed')),
                        ('muzzle',baseline.get('muzzleAfter'),r.get('muzzleAfter')),
                        ('birth-z',baseline.get('birthZ'),r.get('birthZ')),
                        ('velocity',baseline.get('velocity'),r.get('velocity')),
                        ('first-contact',baseline.get('firstContact'),r.get('firstContact'))]
                first=next(((name,a,bv) for name,a,bv in checks if a!=bv),None)
                if first and (s.get('trace') or row['new_lost']):firstdiff.append(dict(id=s['id'],variant=v,stage=first[0],before=first[1],after=first[2]))
            oracle=evaluate_source_result(s,r)
            if oracle['status']=='EVALUATED_NOMINAL_PATH':
                pts=oracle['point']['targets'];obbs=oracle['fixed_25px_obb']['targets']
                p=any(x['continuous_contact_before_stop'] for x in pts);ob=any(x['continuous_contact_before_stop'] for x in obbs)
                sampling=any(x.get('first_sample') for x in obbs)
                orows.append(dict(id=s['id'],variant=v,nominal_point_legal=p,nominal_25px_legal=ob,nominal_sample_visible=sampling,
                                 source_contact=hit,interpretation='not a full-chain accuracy denominator'))
                ostats['nominal_ray_rows']+=1;ostats['source_contact_and_nominal_obb_no_contact']+=hit and not ob
                ostats['source_no_contact_and_nominal_obb_contact']+=not hit and ob
                ostats['nominal_continuous_but_discrete_gap']+=ob and not sampling
    for split in ['all']+splits:
        for v in variants:
            rs=[r for r in per_target if r['variant']==v and (split=='all' or r['split']==split)]
            diffs=[]
            for r in rs:
                base=by[r['id']]['current'];cur=by[r['id']][v]
                wanted=caseby[r['id']]['target']['id']
                bc=next((c for c in base.get('contacts',[])if c['target']==wanted),None)
                cc=next((c for c in cur.get('contacts',[])if c['target']==wanted),None)
                if bc and cc:diffs.append(cc['frame']-bc['frame'])
            summaries.append(dict(split=split,variant=v,n=len(rs),contact=sum(r['primary_contact_opportunity'] for r in rs),
                recovered=sum(r['recovered'] for r in rs),new_lost=sum(r['new_lost'] for r in rs),
                net=sum(r['recovered']-r['new_lost'] for r in rs),other_target=sum(r['other_target_opportunity'] for r in rs),
                both_contact_n=len(diffs),first_contact_delta_min=min(diffs,default=None),first_contact_delta_max=max(diffs,default=None),
                first_contact_delta_median=quantile(diffs,.5)))
    sequences=[]
    for name in sorted({s['sequence'] for s in cases if 'sequence'in s}):
        seq=sorted([s for s in cases if s.get('sequence')==name],key=lambda x:x['sequenceIndex'])
        for v in variants:
            rseq=[by[s['id']][v] for s in seq];switches=[];last=None;jumps=[]
            for i,r in enumerate(rseq):
                key=(r['point']['source'],r['point'].get('selected'))
                if last is not None:
                    if key!=last[0]:switches.append(dict(index=i,pointer=seq[i]['pointer'],before=last[0],after=key))
                    jumps.append(abs(r['point']['worldZ']-last[1]))
                last=(key,r['point']['worldZ'])
            sequences.append(dict(name=name,variant=v,n=len(seq),branch_switches=len(switches),max_depth_jump=max(jumps,default=0),
                borrowed_outside_box=sum(r['point'].get('ambiguous',False) and r['point']['source']=='mouse-target' for r in rseq),
                exit_delay_samples=0,stateful_hysteresis=False,switches=switches))
    write(out/'summary.json',{'metric':'source-method geometric contact opportunity; NOT HP/hit rate','rows':summaries,
        'seeds':{'calibration':CAL_SEED,'holdout':HOLDOUT_SEED},'native':'NOT_RUN','flagged_rows':len(failures),
        'flagged_definition':'new primary contact loss or other-target contact; not runtime test failures',
        'runtime_failures':0,'skipped':0})
    write(out/'strata.json',[dict(dimension=k[0],value=k[1],variant=k[2],**v)for k,v in sorted(strata.items())])
    write(out/'failures.json',failures);write(out/'first-divergence.json',firstdiff);write(out/'pointer-sequences.json',sequences)
    write(out/'intent-observations.json',dict(boundary='Labelled interpretations, not inferred human intent or HP. Identical input ambiguity retained.',rows=intent_rows))
    with (out/'target-contacts.jsonl').open('w',encoding='utf-8')as f:
        for row in target_contacts:f.write(json.dumps(row,ensure_ascii=False)+'\n')
    write(out/'oracle-summary.json',dict(ostats,interpretation='nominal ray opportunities; NOT full-shot accuracy',self_tests=run_self_tests()))
    with (out/'oracle-compact.jsonl').open('w',encoding='utf-8') as f:
        for row in orows:f.write(json.dumps(row,ensure_ascii=False)+'\n')
    with (out/'per-target.csv').open('w',encoding='utf-8',newline='')as f:
        w=csv.DictWriter(f,fieldnames=list(per_target[0]));w.writeheader();w.writerows(per_target)
    # Full reproducible inputs for worst rows; no hash-only pseudo replay.
    chosen=[];seen=set()
    for row in sorted(failures,key=lambda r:(r['split']!='holdout',r['id'])):
        if (row['id'],row['variant'])in seen:continue
        seen.add((row['id'],row['variant']));chosen.append(dict(input=caseby[row['id']],current=by[row['id']]['current'],candidate=by[row['id']][row['variant']]))
        if len(chosen)==24:break
    write(out/'worst-replays.json',chosen)
    return summaries

def main():
    ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('--repo',type=Path,required=True);ap.add_argument('--out',type=Path,required=True)
    ap.add_argument('--replay',type=Path);ap.add_argument('--case');ap.add_argument('--node',default='node')
    args=ap.parse_args();repo=args.repo.resolve();out=args.out.resolve()
    if out.exists() and any(out.iterdir()):raise SystemExit('Output must be absent or empty: retain existing evidence')
    out.mkdir(parents=True,exist_ok=True)
    if args.replay:
        data=json.loads(args.replay.read_text(encoding='utf-8'));cases=data.get('cases',[]) if isinstance(data,dict) else data
    else:
        cases=generate()+json.loads((HERE.parent/'inputs/independent-holdout.json').read_text(encoding='utf-8'))['cases']
    if args.case:cases=[s for s in cases if s['id']==args.case]
    if not cases:raise SystemExit('No selected cases')
    payload=json.dumps({'cases':cases},ensure_ascii=False,sort_keys=True,separators=(',',':')).encode()
    (out/'inputs.json').write_bytes(payload)
    started=time.time();cmd=[args.node,str(HERE/'source_adapter.js'),'--repo',str(repo),'--input',str(out/'inputs.json'),'--out',str(out/'results.json')]
    p=subprocess.run(cmd,capture_output=True,text=True,timeout=300);(out/'adapter.log').write_text(p.stdout+p.stderr,encoding='utf-8')
    if p.returncode:raise SystemExit(p.stderr)
    report=json.loads((out/'results.json').read_text(encoding='utf-8'))
    paths=report['sourceFiles']+['tools/cf6-soldier-assets/offline/as2-source.js','tools/fire-cadence/timer-source.js',
      'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Queue/BulletQueueProcessor.as',
      'data/items/武器_长枪_压制机枪.xml','data/items/equipment_mods/高等材料_枪械专用.xml','data/items/bullets_cases.xml']
    manifest={'frozen_commit':FROZEN,'frozen_tree':TREE,'actual_checkout':git(repo,'rev-parse','HEAD'),
      'actual_checkout_tree':git(repo,'rev-parse','HEAD^{tree}'),'inputs_sha256':digest(out/'inputs.json'),
      'generator_sha256':digest(HERE/'cases.py'),'adapter_sha256':digest(HERE/'source_adapter.js'),
      'lab_files_sha256':{p.name:digest(p)for p in sorted(HERE.iterdir())if p.suffix in ('.js','.py')},
      'python':sys.version,'node':subprocess.check_output([args.node,'--version'],text=True).strip(),
      'platform':platform.platform(),'files':[],'command':cmd}
    for name in sorted(set(paths)):
        actual=digest(repo/name);blob=git(repo,'rev-parse',FROZEN+':'+name)
        baseline=subprocess.check_output(['git','-C',str(repo),'show',FROZEN+':'+name])
        expected=hashlib.sha256(baseline).hexdigest()
        if actual!=expected:raise SystemExit('Production input drift: '+name)
        manifest['files'].append(dict(path=name,blob=blob,sha256=actual))
    rows=summarize(cases,report['results'],out)
    manifest['elapsed_seconds']=time.time()-started;manifest['status']='OFFLINE_COMPLETED';manifest['native']='NOT_RUN'
    write(out/'manifest.json',manifest)
    print(json.dumps(dict(cases=len(cases),results=len(report['results']),seconds=manifest['elapsed_seconds'],out=str(out),native='NOT_RUN')))
    for r in rows:
        if r['split']in ['calibration','holdout','independent-holdout']:print(json.dumps(r,ensure_ascii=False))

if __name__=='__main__':main()
