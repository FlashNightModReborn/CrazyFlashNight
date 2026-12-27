'use strict';
// node tools/gun-performance/test-ik-reuse.cjs
// Pure AS2 source calculation counts and same-frame display comparisons.
// These are not Flash timings. Matrix/clip and event ports come from #107.
const assert=require('node:assert/strict');
const {all,equip,dispose,convert}=require('./test-kinematic-motion.cjs');
const {c}=require('./test-series-motion.cjs');
const totals={guns:all.length,first:0,reused:0,changed:0,fitFirst:0,fitReused:0};
let solves=0,fits=0;
const ik=c.GunPoseMath.solveTwoBone, fit=c.GunPoseMath.fitSharedGrip;
c.GunPoseMath.solveTwoBone=function(...args){solves++;return ik.apply(this,args);};
c.GunPoseMath.fitSharedGrip=function(...args){fits++;return fit.apply(this,args);};
function snapshot(m,arm) {
    const marker=arm.skin.枪口位置;
    return [m.__gunPoseProbe.ready,m.__gunAimBasis.appliedAngle,
        ...[m.枪,m.nearUpper,m.nearFore,m.nearHand,m.farUpper,m.farFore,m.farHand].flatMap(clip=>{
            const q=clip._matrix;
            return [q.a,q.b,q.c,q.d,q.tx,q.ty];
        }),...convert(marker,0,0),...convert(arm.skin,marker._x+256,marker._y),
        arm.parts.displayDx,arm.parts.displayDy];
}
for (const [index,id] of all.entries()) {
    const {f,m,u,mode,arms:[arm]}=equip([id],!!(index%2));
    u[mode].value.shot=0;
    u.动作A=true;
    c.goal=0;
    f.tick();
    solves=fits=0;
    f.tick();
    assert.ok(solves>=2 && fits>=1,id+' new tick solves both arms');
    totals.first+=solves;
    totals.fitFirst+=fits;
    solves=fits=0;
    m.prepareStandardShotPose('射击');
    totals.reused+=solves;
    totals.fitReused+=fits;
    const original=snapshot(m,arm);
    m.restoreGunPresentation();
    solves=fits=0;
    c.goal=-17.3;
    m.prepareStandardShotPose('射击');
    const changed=snapshot(m,arm);
    assert.ok(solves>=2 && fits>=1,id+' changed target needs a fresh fit and both arms');
    totals.changed+=solves;
    assert.notDeepEqual(changed,original,id+' resampled aim');
    m.restoreGunPresentation();
    // Keep clock, pose and recoil unchanged. Only discard the cached keys
    // so the uncached reference can be compared to the repeated sample.
    const motion=f.rig._mechanisms[0];
    for (const entry of [f.rig._fit,...f.rig._arms.map(a=>a.solution),
            motion._solution,motion._farSolution]) entry.frame=-1;
    m.prepareStandardShotPose('射击');
    assert.deepEqual(snapshot(m,arm),changed,id+' uncached pose and bore');
    m.restoreGunPresentation();
    m.prepareStandardShotPose('射击');
    assert.deepEqual(snapshot(m,arm),changed,id+' cached pose and bore');
    m.restoreGunPresentation();
    assert.equal(m.__gunPoseProbe.commits,0,id+' repeated veto never emits');
    c.goal=NaN;
    dispose(f);
}
assert.ok(totals.first-totals.reused>=2*all.length,'one duplicate pair removed per placement');
assert.ok(totals.fitFirst-totals.fitReused>=all.length,'one duplicate shared fit removed per placement');
console.log(JSON.stringify({passed:true,totals,scope:'Node AS2 method calls, no frame-rate claim'}));
