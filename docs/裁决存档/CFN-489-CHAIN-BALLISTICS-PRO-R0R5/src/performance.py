"""Paired source/repair/candidate diagnostic-model timing; never an AVM1 claim."""
import statistics
import math
import time
import baseline
import candidates
import scenarios

def quantile(values,fraction):
    ordered=sorted(values)
    return ordered[max(0,min(len(ordered)-1,math.ceil(len(ordered)*fraction)-1))] if ordered else None

def run(quick=False):
    output=[]
    for spec in scenarios.performance_scenes():
        b=baseline.make_e1(9,300,200,spec['tags']['spread'],489,frames=16)
        b['n']=len(spec['births']);b['targets']=spec['targets']
        if spec['tags']['workload']=='worst_all_overlap':b['D']=1
        physical=baseline.export_births(b)
        funcs=[('legacy',lambda:baseline.simulate(b,timing=True)),
               ('local_z',lambda:baseline.simulate(b,'local_z',timing=True)),
               ('local_z_swept',lambda:baseline.simulate(b,'local_z_swept',timing=True)),
               ('indexed',lambda:candidates.simulate(physical,diagnostics=True,timing=True)),
               ('sweep_index',lambda:candidates.simulate(physical,mode='sweep_index',diagnostics=True,timing=True))]
        samples={name:[] for name,_ in funcs};frames={name:[] for name,_ in funcs};noise={};cost={};post={}
        for name,f in funcs:
            f();f();measurements=[]
            for repeat in range(5):
                begin=time.perf_counter_ns();f();measurements.append((time.perf_counter_ns()-begin)/1e6)
            med=statistics.median(measurements)
            noise[name]={'ms':measurements,'median_ms':med,'mad_ms':statistics.median(abs(x-med) for x in measurements)}
        for repeat in range(7 if quick else 15):
            rotated=funcs[repeat%len(funcs):]+funcs[:repeat%len(funcs)]
            for name,f in rotated:
                begin=time.perf_counter_ns();result=f();samples[name].append((time.perf_counter_ns()-begin)/1e6)
                # Swept center has an additional complete post-pass. Do not label
                # its inner base-model timing as the final per-frame measurement.
                if name!='local_z_swept':frames[name].extend(t/1e6 for t in result['frame_times_ns'])
                cost[name]=result.get('counters',result['summary'])
                post[name]=result.get('postprocess_ns')
        for name,_ in funcs:
            output.append({'workload':spec['tags']['workload'],'model':name,'groups':1,'planned_units':b['n'],
                'targets':len(b['targets']),'frames':16,'diagnostics':True,'run_samples_ms':samples[name],
                'run_p50_ms':quantile(samples[name],.5),'run_p95_ms':quantile(samples[name],.95),'run_p99_ms':quantile(samples[name],.99),
                'max_sample_ms':max(samples[name]),'quantile_method':'nearest-rank ceil(n*p)-1',
                'low_sample_warning':'15 repeats (7 in quick mode); P95/P99 may equal max. Not a stable tail-latency estimate.',
                'simulated_frame_p50_ms':quantile(frames[name],.5),'simulated_frame_p95_ms':quantile(frames[name],.95),
                'simulated_frame_p99_ms':quantile(frames[name],.99),'additional_postprocess_ns':post[name],
                'prior_same_version_noise':noise[name],'counters':cost[name],
                'measurement':'CPython complete diagnostic-model calls including output allocation; identical birth schedule and targets.',
                'limits':'Source ghost always constructs diagnostic polygons, unlike lazy production. Candidate models differ in geometry and lifetime. These timings cannot rank native production implementations.',
                'native_avm1':'NOT_RUN','whole_game_frame':'NOT_RUN','native_GC':'NOT_RUN'})
    return output
