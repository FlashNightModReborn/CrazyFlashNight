"""Geometry differential reporting. Damage and gameplay policy are separate experiments."""
import copy
import json
import math
from collections import Counter,defaultdict
from pathlib import Path

EPS=1e-7

def contacts_by_target(result):
    groups=defaultdict(list)
    for c in result.get('contacts',[]):groups[str(c['target_id'])].append(c)
    return groups

def union_duration(contacts):
    spans=sorted((float(c['time']),float(c.get('exit_time',c['time']))) for c in contacts)
    total=0.;hi=-math.inf
    for low,high in spans:
        if high>hi:total+=max(0.,high-max(low,hi));hi=high
    return total

def compare(scene, reference, candidate, name):
    rg,cg=contacts_by_target(reference),contacts_by_target(candidate)
    rows=[]
    for t in scene.get('targets',[]):
        tid=str(t['id']);rc,cc=rg[tid],cg[tid]
        rf=min((c['time'] for c in rc),default=None);cf=min((c['time'] for c in cc),default=None)
        rcounts=Counter();ccounts=Counter()
        for c in rc:rcounts[int(c['frame'])]+=c.get('weight',1)
        for c in cc:ccounts[int(c['frame'])]+=c.get('weight',1)
        allframes=sorted(set(rcounts)|set(ccounts))
        frame_diff=next((f for f in allframes if abs(rcounts[f]-ccounts[f])>EPS),None)
        rm=defaultdict(list);cm=defaultdict(list)
        for c in rc:rm[(int(c['frame']),str(c.get('birth_id'))) ].append(c)
        for c in cc:cm[(int(c['frame']),str(c.get('birth_id'))) ].append(c)
        differing_frames=set();identity_mismatches=0;max_time_error=0.0
        for key in set(rm)|set(cm):
            aa=sorted(rm[key],key=lambda c:(c['time'],c.get('exit_time',c['time'])))
            bb=sorted(cm[key],key=lambda c:(c['time'],c.get('exit_time',c['time'])))
            if len(aa)!=len(bb):
                differing_frames.add(key[0]);identity_mismatches+=abs(len(aa)-len(bb))
            for ca,cb in zip(aa,bb):
                error=max(abs(ca['time']-cb['time']),abs(ca.get('exit_time',ca['time'])-cb.get('exit_time',cb['time'])))
                max_time_error=max(max_time_error,error)
                if error>EPS or abs(ca.get('weight',1)-cb.get('weight',1))>EPS:differing_frames.add(key[0])
        first=min(differing_frames,default=None)
        rows.append({'case_id':scene.get('id',scene.get('input_id')),'model':name,'target_id':tid,
           'tags':scene.get('tags',{}),'reference_contact':bool(rc),'candidate_contact':bool(cc),
           'whole_shot_miss':bool(rc) and not cc,'phantom_shot':bool(cc) and not rc,
           'reference_first':rf,'candidate_first':cf,
           'first_delta':cf-rf if rf is not None and cf is not None else None,
           'reference_duration':union_duration(rc),'candidate_duration':union_duration(cc),
           'reference_frame_unit_contacts':sum(rcounts.values()),
           'candidate_frame_unit_contacts':sum(ccounts.values()),
           'absolute_frame_count_error':sum(abs(rcounts[f]-ccounts[f]) for f in allframes),
           'first_divergence_frame':first,'frame_count_divergence_frame':frame_diff,
           'identity_mismatch_records':identity_mismatches,'max_matched_enter_exit_error':max_time_error,
           'reference_counts':dict(rcounts),'candidate_counts':dict(ccounts),
           'interpretation':'Geometry residence/contact count; not HP, proc count or approved damage segments.'})
    return rows

def summary(rows):
    out={}
    for name in sorted(set(r['model'] for r in rows)):
        group=[r for r in rows if r['model']==name]
        rp=sum(r['reference_contact'] for r in group)
        rn=len(group)-rp
        deltas=[abs(r['first_delta']) for r in group if r['first_delta'] is not None]
        comparable=[r for r in group if r.get('count_comparison','COMPARABLE')=='COMPARABLE']
        sampled=[r for r in group if r.get('count_comparison','COMPARABLE')!='COMPARABLE']
        out[name]={'target_shots':len(group),'reference_contact_denominator':rp,
            'reference_empty_denominator':rn,'whole_shot_misses':sum(r['whole_shot_miss'] for r in group),
            'phantom_shots':sum(r['phantom_shot'] for r in group),
            'count_comparison_denominator':len(comparable),
            'count_comparison_status':'COMPARABLE' if not sampled else 'NOT_COMPARABLE: group query vs per-pellet physical contact',
            'different_frame_counts':sum(r['frame_count_divergence_frame'] is not None for r in comparable) if comparable else None,
            'different_geometry_records':sum(r['first_divergence_frame'] is not None for r in comparable) if comparable else None,
            'identity_mismatch_records':sum(r['identity_mismatch_records'] or 0 for r in comparable) if comparable else None,
            'max_matched_enter_exit_error':max((r['max_matched_enter_exit_error'] or 0 for r in comparable),default=None),
            'different_sampled_existence_windows':sum(r['first_divergence_frame'] is not None for r in sampled) if sampled else None,
            'max_contact_union_duration_abs_error':max((abs(r['candidate_duration']-r['reference_duration']) for r in comparable),default=None),
            'max_first_contact_abs_error_frames':max(deltas,default=None),
            'sum_absolute_frame_count_error':sum(r['absolute_frame_count_error'] for r in comparable) if comparable else None}
    return out

def stratify(rows):
    result={}
    for field in ('split','distance','angle','dz','width','bullet','D','spread','speed','direction','family'):
        buckets=defaultdict(list)
        for row in rows:buckets[str(row['tags'].get(field,'UNSPECIFIED'))].append(row)
        result[field]={key:summary(values) for key,values in sorted(buckets.items())}
    return result

def legacy_contacts(result):
    contacts=[]
    for row in result['frames']:
        for obs in row['observations']:
            if obs['contact']:
                span=obs.get('continuous_interval') or [float(row['tick']),float(row['tick'])]
                contacts.append({'frame':row['tick'],'target_id':obs['id'],'time':span[0],
                                 'exit_time':span[1],'weight':1})
    return {'contacts':contacts,'frames':result['frames'],
            'counters':result['summary'],
            'metric_limit':'Legacy contacts represent one group query, not individual projectile count; count error is not compared to physical multiplicity.'}

def compare_legacy(scene, ref, legacy, name):
    # Existence and first arrival are comparable. Physical pellet counts vs legacy
    # contact rows are not: publish UNOBSERVED rather than invent a conversion.
    rows=compare(scene,ref,legacy_contacts(legacy),name)
    for row in rows:
        row['candidate_group_query_contacts']=row.pop('candidate_frame_unit_contacts')
        row['candidate_sampled_contact_frames']=sorted(row['candidate_counts'])
        row['candidate_proxy_duration']=row['candidate_duration'] if name=='local_z_swept' else None
        row['candidate_duration']=None
        row['duration_comparison']='UNOBSERVED: instantaneous source samples do not define physical contact duration; swept-center proxy duration is separate'
        row['absolute_frame_count_error']=None
        row['first_divergence_frame']=next((f for f in sorted(set(row['reference_counts'])|set(row['candidate_counts']))
             if bool(row['reference_counts'].get(f))!=bool(row['candidate_counts'].get(f))),None)
        row['count_comparison']='UNOBSERVED: different units; group query vs per-pellet physical contact'
        row['frame_count_divergence_frame']=row['first_divergence_frame']
        row['identity_mismatch_records']=None;row['max_matched_enter_exit_error']=None
        row['interpretation']='Source-transcribed group geometry vs physical-reference existence/arrival. Baseline suppresses lifetime and damage.'
    return rows

def canonical_contacts(result, target_id=None):
    return sorted((c['frame'],str(c['target_id']),str(c.get('birth_id','aggregate')),
                   round(c['time'],7),round(c.get('exit_time',c['time']),7),c.get('weight',1))
                  for c in result.get('contacts',[]) if target_id is None or str(c['target_id'])==str(target_id))
