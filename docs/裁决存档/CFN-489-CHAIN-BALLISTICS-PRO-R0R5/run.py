#!/usr/bin/env python3
"""Reproduce CFN-489 cloud experiments. Only reads --repo; all outputs go to --out."""
import argparse
import copy
import csv
import gc
import importlib
import json
import math
import platform
import statistics
import sys
import time
from pathlib import Path

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE/'src'))
import baseline
import metadata
import scenarios
import differential
import reference
import candidates
import horizontal

def percentile(values,p):
    s=sorted(values)
    return s[max(0,min(len(s)-1,math.ceil(len(s)*p)-1))] if s else None

def source_cases(quick=False):
    result=[]
    for distance in (150,300,450):
        for dz in (-42,0,42):
            for D in (4,5,9):
                for direction in (-1,1):
                    for spread in (0,7):
                        b=baseline.make_e1(D,distance,200+dz,spread,42,direction)
                        b['id']='source-%03d'%len(result)
                        c=baseline.export_births(b);c['id']=b['id']
                        c['tags']={'family':'source_e1','distance':distance,'dz':dz,'D':D,'width':56,
                             'direction':direction,'spread':spread,'speed':50,'angle':b['rotation'],
                             'bullet':'secondary','split':'discovery'}
                        result.append((b,c))
    # Explicit holdout: never used to choose tolerances or local-Z formula.
    for i,(distance,dz,width,D) in enumerate(((225,20,8,6),(375,-65,20,11),(600,65,72,3),(875,0,140,6))):
        for direction in (-1,1):
            b=baseline.make_e1(D,distance,200+dz,7,9000+i,direction,frames=48)
            b['target']['width']=width;b['id']='source-holdout-%d-%d'%(i,direction)
            c=baseline.export_births(b);c['id']=b['id'];c['tags']={'family':'source_e1','distance':distance,
                 'dz':dz,'D':D,'width':width,'direction':direction,'spread':7,'speed':50,
                 'angle':b['rotation'],'bullet':'secondary','split':'holdout'}
            result.append((b,c))
    # Actual static recipe vs bullet-only and period-only counterfactuals.
    for kind in ('ordinary','probability','secondary','true'):
        for D in (4,5,9):
            b=baseline.make_e1(D,300,242,0,1);b['ballistic_type']=kind;b['id']='factorial-%s-%d'%(kind,D)
            c=baseline.export_births(b);c['id']=b['id'];c['tags']={'family':'type_period','distance':300,
                  'dz':42,'D':D,'width':56,'direction':1,'spread':0,'speed':50,
                  'angle':b['rotation'],'bullet':kind,'split':'discovery'}
            result.append((b,c))
    for label,D,width,ymin,ymax,motion in (
            ('thin-static',4,20,95,155,[0,0,0]),
            ('moving-gap',9,2,-876,-874,[0,100,0])):
        b=baseline.make_e1(D,300,200,0,1)
        b['id']='source-counterexample-'+label
        b['target'].update(width=width,y_min=ymin,y_max=ymax,velocity=motion)
        c=baseline.export_births(b);c['id']=b['id'];c['tags']={'family':'adversarial','distance':300,
             'dz':0,'D':D,'width':width,'direction':1,'spread':0,'speed':50,
             'angle':0,'bullet':'secondary','split':'discovery'}
        result.append((b,c))
    return result

def test_metamorphics():
    results=[]
    for kind,a,b in scenarios.metamorphic_pairs():
        for name,fn in [('reference',reference.simulate),('indexed',candidates.simulate),
                        ('sweep_index',lambda scene:candidates.simulate(scene,mode='sweep_index'))]:
            ra,rb=fn(a),fn(b)
            ca=differential.canonical_contacts(ra);cb=differential.canonical_contacts(rb)
            if kind=='irrelevant':cb=differential.canonical_contacts(rb,'target')
            if kind=='nested':
                aset={(c['frame'],str(c['target_id']),str(c.get('birth_id'))) for c in ra['contacts']}
                bset={(c['frame'],str(c['target_id']),str(c.get('birth_id'))) for c in rb['contacts']}
                passed=aset<=bset
            else:passed=ca==cb
            results.append({'kind':kind,'model':name,'a':a['id'],'b':b['id'],'passed':passed,
                'input_a':a,'input_b':b,'scope':'geometric contacts; budgets separately exercised by lifecycle suite'})
    return results

def test_mutants():
    cases=[]
    base=scenarios.aimed_scene('mutant-anchor-z',300,42,56,9)
    bad=copy.deepcopy(base)
    for b in bad['births']:b['velocity'][2]=0
    cases.append(('freeze_depth_at_muzzle',base,bad))
    base=scenarios.aimed_scene('mutant-collapse-births',300,0,8,9)
    bad=copy.deepcopy(base)
    for b in bad['births']:b['time']=0
    cases.append(('collapse_delayed_births',base,bad))
    output=[]
    for label,a,b in cases:
        good=reference.simulate(a);wrong=reference.simulate(b)
        rows=differential.compare(a,good,wrong,label)
        output.append({'mutation':label,'detected':any(r['first_divergence_frame'] is not None for r in rows),
             'rows':rows,'input':a,'mutant_internal_input':b})
    good=reference.simulate(base)
    output.append({'mutation':'negative_control_identical','detected':any(
        r['first_divergence_frame'] is not None for r in differential.compare(base,good,copy.deepcopy(good),'same')),
        'expected_detected':False})
    return output

def benchmark(quick=False):
    results=[]
    repeats=7 if quick else 15
    for s in scenarios.performance_scenes():
        funcs=[('reference',lambda:reference.simulate(s,diagnostics=False,timing=True)),
               ('indexed',lambda:candidates.simulate(s,diagnostics=False,timing=True)),
               ('sweep_index',lambda:candidates.simulate(s,mode='sweep_index',diagnostics=False,timing=True))]
        samples={name:[] for name,_ in funcs};frame_samples={name:[] for name,_ in funcs};counters={}
        gc_before=gc.get_stats()
        for _,f in funcs:
            for j in range(3):f()
        noise={}
        for name,f in funcs:
            ns=[]
            for j in range(5):
                begin=time.perf_counter_ns();f();ns.append((time.perf_counter_ns()-begin)/1e6)
            med=statistics.median(ns)
            noise[name]={'same_version_samples_ms':ns,'median_ms':med,
                         'median_absolute_deviation_ms':statistics.median(abs(x-med) for x in ns)}
        # Interleaved AB/BA avoids making all later models inherit warmed host state.
        for r in range(repeats):
            order=funcs if r%2==0 else list(reversed(funcs))
            for name,f in order:
                start=time.perf_counter_ns();res=f();elapsed=(time.perf_counter_ns()-start)/1e6
                samples[name].append(elapsed);counters[name]=res.get('counters',{})
                frame_samples[name].extend(t/1e6 for t in res.get('frame_times_ns',[]))
        for name,values in samples.items():
            results.append({'workload':s['id'],'model':name,'groups':1,'birth_units':len(s['births']),
                'targets':len(s['targets']),'frames':s['frames'],'samples_ms':values,'repeats':repeats,
                'run_p50_ms':percentile(values,.5),'run_p95_ms':percentile(values,.95),'run_p99_ms':percentile(values,.99),
                'max_sample_ms':max(values),'quantile_method':'nearest-rank ceil(n*p)-1',
                'low_sample_warning':'15 repeats (7 in quick mode); P95/P99 may equal max. Not a stable tail-latency estimate.',
                'amortized_ms_per_simulated_frame_p50':statistics.median(values)/s['frames'],
                'simulated_query_frame_p50_ms':percentile(frame_samples[name],.5),
                'simulated_query_frame_p95_ms':percentile(frame_samples[name],.95),
                'simulated_query_frame_p99_ms':percentile(frame_samples[name],.99),
                'simulated_query_frame_samples':len(frame_samples[name]),
                'counters':counters[name],'gc_collections_workload_total':[b['collections']-a['collections'] for a,b in zip(gc_before,gc.get_stats())],
                'gc_scope':'Shared workload total includes all models, warmup and noise; not attributable to this model.',
                'prior_same_version_noise':noise[name],
                'runtime':'CPython '+platform.python_version(),'native_avm1':'NOT_RUN',
                'output_contract_not_equal':'diagnostics=False: indexed emits aggregate records, reference/sweep preserve per-unit records. Counts are useful; elapsed ratios are not a fair implementation speedup.',
                'scope':'Whole synthetic query run including setup, Python allocations and outputs; not game-frame time. Percentiles are per-run, not per-frame.'})
    return results

def write_jsonl(path,rows):
    path.write_text(''.join(json.dumps(r,ensure_ascii=False,sort_keys=True)+'\n' for r in rows),encoding='utf-8')

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--repo',required=True,type=Path);p.add_argument('--out',required=True,type=Path)
    p.add_argument('--quick',action='store_true');p.add_argument('--replay',type=Path)
    p.add_argument('--skip-benchmark',action='store_true')
    a=p.parse_args();a.out.mkdir(parents=True,exist_ok=True)
    manifest=metadata.manifest(a.repo);metadata.dump(a.out/'inputs.json',manifest)
    metadata.dump(a.out/'recipes.json',metadata.recipes(a.repo))
    metadata.dump(a.out/'horizontal-comparator.json',horizontal.report())
    if not manifest['source_inputs_match_freeze']:
        raise SystemExit('Source inputs do not match frozen blobs; do not silently model changed production code.')
    if a.replay:
        wrapper=json.loads(a.replay.read_text(encoding='utf-8'))
        source=wrapper.get('source_input')
        if source is None and 'muzzle' in wrapper and 'target' in wrapper and 'D' in wrapper:
            source=wrapper
        scene=wrapper.get('reference_input',baseline.export_births(source) if source is not None else wrapper)
        if 'births' not in scene or 'targets' not in scene:
            raise ValueError('Replay expects a canonical births/targets scene, a source muzzle/target/D scene, or a failure wrapper.')
        outputs={'input':scene,'reference':reference.simulate(scene),'indexed':candidates.simulate(scene),
                 'sweep_index':candidates.simulate(scene,mode='sweep_index')}
        if source is not None:
            outputs['source_input']=source
            outputs['legacy']=baseline.simulate(source)
            outputs['local_z']=baseline.simulate(source,'local_z')
            if source.get('ballistic_type','secondary') in ('secondary','true'):
                outputs['local_z_swept']=baseline.simulate(source,'local_z_swept')
        outputs['comparisons']=differential.compare(scene,outputs['reference'],outputs['indexed'],'indexed')
        outputs['comparisons']+=differential.compare(scene,outputs['reference'],outputs['sweep_index'],'sweep_index')
        for mode in ('legacy','local_z','local_z_swept'):
            if mode in outputs:outputs['comparisons']+=differential.compare_legacy(scene,outputs['reference'],outputs[mode],mode)
        metadata.dump(a.out/'replay.json',outputs);print('Replay saved');return
    start=time.monotonic()
    # Tolerances declared before evaluating discovery or holdout results.
    tolerance={'exact_indexed_contacts':'0 whole-shot misses, 0 phantom shots, identical frame multiplicity; time abs<=1e-7',
       'hard_gates':'No illegal wall/ground/range contact, candidate-dependent life, mirrored allocation or uncontrolled budget; otherwise no production recommendation',
       'local_model':'Whole-shot misses/phantom shots are severe; <=1 frame phase difference reported separately; no silent tolerance for broad blind zones',
       'native_performance':'NOT_RUN; no approval from Python timings or asymptotic labels'}
    metadata.dump(a.out/'tolerances.json',tolerance)
    baseline.run_experiments(a.repo,a.out/'baseline')
    life=importlib.import_module('lifecycle')
    life_result=life.run_e3_e4_suite(a.repo,a.out/'lifecycle')
    audit=importlib.import_module('candidate_audit').audit(a.repo,a.out/'candidate-audit')
    rows=[];inputs=[];failures=[]
    for b,s in source_cases(a.quick):
        r=reference.simulate(s)
        for mode in ('indexed','sweep_index'):
            c=candidates.simulate(s,mode=mode)
            rows+=differential.compare(s,r,c,mode+'_source')
        for mode in ('legacy','local_z','local_z_swept'):
            if mode=='local_z_swept' and b['ballistic_type'] not in ('secondary','true'):
                continue
            z=baseline.simulate(b,mode)
            rr=differential.compare_legacy(s,r,z,mode);rows+=rr
            if any(x['whole_shot_miss'] or x['phantom_shot'] or (x['first_delta'] is not None and abs(x['first_delta'])>1) for x in rr):
                failures.append({'case_id':s['id'],'model':mode,'source_input':b,'reference_input':s,'rows':rr})
        inputs.append({'kind':'source','source_input':b,'reference_input':s})
    for s in scenarios.corpus(a.quick):
        r=reference.simulate(s)
        for mode in ('indexed','sweep_index'):
            c=candidates.simulate(s,mode=mode)
            rr=differential.compare(s,r,c,mode);rows+=rr
            if any(x['first_divergence_frame'] is not None or (x['first_delta'] is not None and abs(x['first_delta'])>1e-7) for x in rr):
                failures.append({'case_id':s['id'],'model':mode,'reference_input':s,'rows':rr})
        inputs.append({'kind':'synthetic','reference_input':s})
    metas=test_metamorphics();mutants=test_mutants()
    perf=[] if a.skip_benchmark else benchmark(a.quick)
    source_perf=[] if a.skip_benchmark else importlib.import_module('performance').run(a.quick)
    write_jsonl(a.out/'cases.jsonl',inputs);write_jsonl(a.out/'comparisons.jsonl',rows)
    write_jsonl(a.out/'failures.jsonl',failures)
    metadata.dump(a.out/'stratified.json',differential.stratify(rows))
    metadata.dump(a.out/'metamorphic.json',metas);metadata.dump(a.out/'mutants.json',mutants)
    metadata.dump(a.out/'performance.json',perf)
    metadata.dump(a.out/'source-performance.json',source_perf)
    result={'version':metadata.VERSION,'source_commit':metadata.BASE_COMMIT,'source_tree':metadata.BASE_TREE,
       'source_cases':len(source_cases(a.quick)),'synthetic_cases':len(scenarios.corpus(a.quick)),
       'row_summary':differential.summary(rows),'metamorphic':{'passed':sum(x['passed'] for x in metas),'total':len(metas)},
       'mutation_controls':{'positive_detected':sum(x['detected'] for x in mutants[:-1]),'positive_total':len(mutants)-1,
                            'negative_clean':not mutants[-1]['detected']},
       'exported_failures':len(failures),'elapsed_seconds':time.monotonic()-start,'native':'NOT_RUN',
       'skips':[{'model':'local_z_swept','source_cases':6,'reason':'Ordinary/probabilistic horizontal-angle AABB path is not the longitudinal-pierce center sweep comparator.'}],
       'lifecycle_checks':life_result['counts'],
       'unobserved':['real FP20/CS6 scheduling','player package or replay','game whole-frame P50/P95/P99','AVM1 GC','native compositor timing'],
       'separation':'Source baseline geometry is a ghost without lifetime/settlement; independent reference and candidate model finite units. C10 source settlement is separate.'}
    metadata.dump(a.out/'summary.json',result)
    exact_rows=[r for r in rows if r['model'].startswith(('indexed','sweep_index'))]
    failures_exact=sum(r['whole_shot_miss'] or r['phantom_shot'] or r['first_divergence_frame'] is not None or
                       (r['first_delta'] is not None and abs(r['first_delta'])>1e-7) for r in exact_rows)
    result['unexpected_failures']=failures_exact+sum(not x['passed'] for x in metas)+sum(not x['detected'] for x in mutants[:-1])+int(mutants[-1]['detected'])
    result['unexpected_failures']+=life_result['counts']['failed']+len(audit['M134_D9_spread7']['geometry_pair_failures'])
    result['status']='PASS_OFFLINE_RESEARCH' if result['unexpected_failures']==0 else 'FAIL_OFFLINE_RESEARCH'
    metadata.dump(a.out/'summary.json',result)
    print(json.dumps(result,ensure_ascii=False,indent=2))
    raise SystemExit(bool(result['unexpected_failures']))

if __name__=='__main__':main()
