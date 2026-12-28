'use strict';

// Source port. Distinct records must own distinct profiles, gun parts,
// tuning, casing and socket caches, including a two-hand mixed placement.
const assert=require('node:assert/strict');
const {variants}=require('./coating-profiles.cjs');
const {install,c,atlas,fixture,mount,fire,reload,rest,events}=require('./test-series-motion.cjs');
const {createRuntime}=require('../cfn-396/as2-source-runtime');
const {loadVisuals}=require('./test-visual-fixture.cjs');
const counts={skins:0,cuts:0,mounts:0,cases:0,pairs:0,slots:0};
const cached=loadVisuals(createRuntime());
const {GunVisualData:store,GunAtlasPilot:api,GunModSockets:sockets,GunCasePolicy:cases}=cached;
assert.equal(store.inspect().count,417);
assert.deepEqual(Object.keys(variants).sort(),Object.keys(atlas).filter(k=>k.endsWith('圣骸')).sort());
for(const [id,{source}] of Object.entries(variants)) {
    const donor=store.record(source), target=store.record(id);
    assert.equal(target.kind,'S',id);
    assert.notEqual(donor,target,id+' private record');
    assert.deepEqual({...target},{...donor},id+' all columns inherited');
    const p=api.get(id);
    assert.ok(!donor.profile,id+' decoding a coating must not materialize its donor');
    const q=api.get(source);
    assert.equal(api.get(id),p,id+' profile cache');
    assert.equal(p.dressupId,id);
    assert.deepEqual(structuredClone(p),{...structuredClone(q),dressupId:id},id+' geometry');
    assert.notEqual(p.anchors,q.anchors);
    assert.notEqual(p.cuts,q.cuts);
    for(let n=0;n<p.cuts.length;n++) assert.notEqual(p.cuts[n][3],q.cuts[n][3],id+' polygon ownership');
    const tuning=api.tuning(id);
    assert.ok(tuning);
    assert.equal(api.tuning(id),tuning);
    assert.notEqual(tuning,api.tuning(source));
    assert.deepEqual(tuning,api.tuning(source),id+' carry, cycle and audio');
    if(tuning.arc) assert.notEqual(tuning.arc,api.tuning(source).arc,id+' curve ownership');
    const resolved=sockets.resolve(p), original=sockets.resolve(q);
    assert.notEqual(resolved,original);
    assert.deepEqual(resolved,original,id+' resolved attachment frames');
    const rule=cases.get(id);
    assert.deepEqual(rule,cases.get(source),id+' held and emitted shell policy');
    if(rule) {
        assert.notEqual(rule,cases.get(source));
        counts.cases++;
    }
    counts.mounts+=Number(target.mount!=='-');
    counts.cuts+=p.cuts.length;
    counts.skins++;
}

install();
for(const [id,{source}] of Object.entries(variants)) {
    const pistol=atlas[id].identity.slotUse==='手枪';
    for(const mirror of [false,true]) {
        const mode=pistol?'双枪':'长枪';
        const list=pistol?(mirror?[source,id]:[id,source]):[id];
        const f=fixture(mode);
        for(const log of Object.values(events))log.length=0;
        const arms=mount(f,mode,list,mirror);
        if(pistol) {
            const [a,b]=arms.map(arm=>arm.parts);
            assert.ok(a.root!==b.root && a.texture!==b.texture && a.owner!==b.owner,id+' placement ownership');
            counts.pairs++;
        }
        fire(f,arms);
        reload(f,arms,mirror);
        for(const arm of arms)rest(arm);
        f.rig.dispose();
        assert.equal(c.GunPartRig.counters().live,0,id+' retired textures');
        counts.slots+=arms.length;
    }
}
assert.deepEqual(counts,{skins:19,cuts:43,mounts:5,cases:1,pairs:14,slots:52});
console.log(JSON.stringify({passed:true,counts,scope:'AS2 source, controlled clips and inventory'}));
