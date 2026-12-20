"""Bounded production-fixture observations. Capture PASS is never a behavioral PASS."""
from __future__ import annotations

def evaluate_production(cases, events):
    definitions={c['case_id']:c for c in cases}
    by={}
    for e in events:by.setdefault(e.get('case_id'),[]).append(e)
    def event(cid,name):
        found=[e for e in by.get(cid,[]) if e.get('event')==name]
        return found[-1] if found else None
    def fields(cid,name):
        e=event(cid,name);return e.get('fields',{}) if e else {}
    def complete(cid):return fields(cid,'case_end').get('status')=='PASS'
    facts=[]
    def add(fid,required,predicate,meaning,observe=None):
        missing=[x for x in required if x not in definitions or not complete(x)]
        status='INCONCLUSIVE' if missing else ('PASS' if predicate() is True else 'FAIL' if predicate() is False else 'INCONCLUSIVE')
        evidence=[{'case_id':cid,'event':e['event'],'sequence':e.get('sequence')} for cid in required for e in by.get(cid,[]) if e.get('event') in ['before','after_cast','after','new_source','late_old_unload','settled','case_end']]
        facts.append({'id':fid,'status':status,'meaning':meaning,'required_cases':required,'missing_or_incomplete_cases':missing,'evidence':evidence,'observations':observe() if observe else {}})
    def interference(cid):
        before=fields(cid,'before');old=before.get('captured_old_source')
        final=fields(cid,'settled');ticks=final.get('tick_events')
        if not isinstance(old,int) or old<=0 or not isinstance(ticks,list) or not ticks:return None
        required=['ordinal','frame','phase','operation','before_state','after_state','before_kb','after_kb','before_y','after_y']
        if any(not isinstance(t,dict) or any(k not in t or t[k] is None for k in required) or not isinstance(t['after_state'],str) for t in ticks):return None
        return any(t.get('before_kb')==old and t.get('before_state')=='技能' and t.get('after_state')!='技能' for t in ticks)
    pairs=['E05-hop-tick-after-baseline','E05-hop-tick-after-air-owned-intervention',
           'E05-flash-tick-after-baseline','E05-flash-tick-after-air-owned-intervention']
    def controlled():
        values=[interference(x) for x in pairs[::2]]
        return None if None in values else any(values)
    add('E05.old_source_interference',pairs,controlled,
        'At least one controlled near-ground baseline tick left skill state while holding the captured old knockback source; not a claim about every real input phase.')
    def rescue():
        supported=False
        for base,candidate in zip(pairs[::2],pairs[1::2]):
            if interference(base) is not True:continue
            data=fields(candidate,'after');before=fields(candidate,'before')
            if not isinstance(data.get('skill_float'),int) or data['skill_float']<=0:return None
            if data.get('state')!='技能' or data.get('knockback')==before.get('captured_old_source'):return False
            ticks=fields(candidate,'settled').get('tick_events',[])
            if not any(t.get('operation')=='manual-tick-after' and t.get('before_state')=='技能' for t in ticks):return None
            if interference(candidate) is None:return None
            if interference(candidate) is True:return False
            supported=True
        return supported
    add('E05.owned_intervention_rescues',pairs,rescue,
        'Deleting only the captured old source after successful takeover prevents the observed bounded preemption. This does not qualify late callback cleanup or authorize a one-line production patch.')
    native=['E05-native-'+d+'-'+v for d in ['below-wheel','above-wheel'] for v in ['baseline','air-owned-intervention']]
    def native_support():
        witnessed=False
        for base,candidate in zip(native[::2],native[1::2]):
            for cid in [base,candidate]:
                stimulus=fields(cid,'stimulus');ticks=fields(cid,'settled').get('tick_events')
                if stimulus.get('manual_boundary_tick') is not False or not isinstance(ticks,list):return None
                if not any(t.get('operation')=='native-dispatch-window' for t in ticks):return None
            if interference(base) is True:
                witnessed=True
                if interference(candidate) is not False:return False
        return witnessed
    add('E05.native_dispatch_support',native,native_support,
        'Real CooldownWheel dispatch under both fixture driver depths reproduced a controlled witness, with no manually requested boundary tick. It is still not standard-entry keyboard/AI acceptance.')
    refused=['E05-refused']
    def refusal():
        b=fields(refused[0],'before');a=fields(refused[0],'after_cast')
        if 'state' not in a or 'knockback' not in a:return None
        return a.get('state')==b.get('state') and a.get('knockback')==b.get('knockback')
    add('E05.refusal_preserves_owner',refused,refusal,'The deliberately rejected route preserves the current logical state and captured knockback source before the separately requested tick.')
    late=['E05-new-knockback-late-old-unload']
    def crossed():
        n=fields(late[0],'new_source').get('knockback');a=fields(late[0],'late_old_unload')
        if not isinstance(n,int) or n<=0 or 'knockback' not in a:return None
        return a['knockback']!=n
    add('E05.late_callback_clears_new_source',late,crossed,
        'A manually replayed captured production unload closure cleared a newer source. This proves closure-side ownership risk only; natural callback scheduling is independently gated by E04.')
    trans=['E07-T-'+str(i)+'-unequip' for i in range(4)]
    def tx_gap():
        witnessed=False
        for cid in trans:
            d=fields(cid,'settled')
            if d.get('full_transaction_proof') is not True or d.get('mode_matches') is not True or d.get('resources_preserved') is not True:return None
            if d.get('mode_label_agree') is False:witnessed=True
            elif d.get('mode_label_agree') is not True:return None
        return witnessed
    add('E07.transaction_invalidation_observed',trans,tx_gap,
        'A successful real full-refresh transaction produced the expected fallback mode and preserved HP/MP but left a contradictory pose/label contract. Bare validator tests alone cannot establish this.')
    reuse=['E07-T-'+str(i)+'-stand_walk' for i in range(4)]
    def reuse_ok():
        vals=[fields(x,'settled').get('reuse_control_preserved') for x in reuse]
        return None if None in vals else all(v is True for v in vals)
    add('E07.pose_reuse_control',reuse,reuse_ok,'All four authored gun stand/walk controls retained token, independent marker, dispatcher/BuffManager and zero attach delta.')
    clothing=['E07-T-'+str(i)+'-clothing' for i in range(4)]
    def clothes_ok():
        required=['resources_preserved','full_transaction_proof','clothing_native_placement_observed','mode_matches']
        rows=[fields(c,'settled') for c in clothing]
        if any(any(k not in r for k in required) for r in rows):return None
        return all(all(r[k] is True for k in required) for r in rows)
    add('E07.clothing_control',clothing,clothes_ok,'Real linked clothing placement and complete transaction/resource postconditions were observed; no blanket equipment-freeze assumption.')
    e06=[c['case_id'] for c in cases if c.get('experiment')=='E06']
    def doubled():
        found=False
        for cid in e06:
            d=fields(cid,'settled')
            if any(k not in d for k in ['slot0','static_slot','actor']):return None
            a=d.get('slot0');b=d.get('static_slot')
            if not isinstance(a,dict) or not isinstance(b,dict):return None
            if (a.get('present') is True and b.get('present') is True and a.get('depth')==0 and isinstance(b.get('depth'),(int,float)) and b['depth']<0
                    and a.get('parent')==d.get('actor') and b.get('parent')==d.get('actor') and isinstance(a.get('marker'),int) and a['marker']>0
                    and isinstance(b.get('marker'),int) and b['marker']>0 and a['marker']!=b['marker']):found=True
        return found if e06 else None
    add('E06.two_owned_slots_observed',e06,doubled,
        'Two different marker-bearing static/dynamic slots remained addressable after the bounded settle window. This is a scoped structural witness, not final physical-delete proof or the player accident identity.')
    e08=[c['case_id'] for c in cases if c.get('experiment')=='E08']
    add('E08.capture_complete',e08,lambda:True if e08 else None,
        'Failure/reentry/receipt observations captured. This collection fact does not certify transactional business correctness; candidate-specific assertions remain mandatory.')
    facts.append({'id':'E09.full_gameplay_acceptance','status':'INCONCLUSIVE','meaning':'Isolated loops do not implement real scene teardown, full pause authority, complete subscriptions/physical counts or production GC/performance acceptance. Existing native regressions and a short standard-entry journey are mandatory.', 'required_cases':[], 'evidence':[]})
    present={c.get('experiment') for c in cases}
    return [f for f in facts if f['id'].split('.')[0] in present]
