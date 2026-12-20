'use strict';
// Count production method transitions through explicit display ports. No wall-
// clock benchmark and no extrapolation to AVM1 Matrix setter allocation or FPS.
const assert=require('node:assert/strict'),cp=require('node:child_process'),path=require('node:path');
const {environment}=require('./rig-tests');
const ROOT=path.resolve(__dirname,'../..'),BASE='68bc44be588dd42e735ce3a078ad14bdcc0d2a24';
const file='scripts/类定义/org/flashNight/arki/unit/Action/Shoot/CowboyLongGunRig.as';
const frozen=cp.execFileSync('git',['show',BASE+':'+file],{cwd:ROOT,encoding:'utf8'});
function measure(baseline){
 const e=environment((s,p)=>baseline&&p===file?frozen:s),f=e.fixture(),r=f.rig;
 f.unit.状态='长枪行走';r.syncBodyState();
 let advances=0,calls=0,writes=0;
 const step=r.stepBodyState;
 r.stepBodyState=function(...args){const before=this._bodyFrame;calls++;const value=step.apply(this,args);if(this._bodyFrame!==before)advances++;return value;};
 const pose=r.applyPose;
 r.applyPose=function(...args){writes++;return pose.apply(this,args);};
 const allocations=e.matrixAllocations();
 for(let i=0;i<30;i++){
  f.tick();r.syncBodyState();r.syncBodyState();
  for(let j=0;j<3;j++)f.man.prepareStandardShotPose('射击');
 }
 const row={variant:baseline?'frozen-baseline':'candidate',gameFrames:30,sameFramePosePreparations:90,
   bodyStepCalls:calls,bodyFrameChanges:advances,poseCalls:writes,
   matrixCtorCallsInDisplayPort:e.matrixAllocations()-allocations,
   activityAdvances:f.man.__gunPoseProbe?.advances??null};
 e.c._root.暂停=true;const before=e.matrixAllocations(),oldAdvance=advances;
 f.tick(5);row.pausedBodyChanges=advances-oldAdvance;row.pausedMatrixPortCalls=e.matrixAllocations()-before;
 return row;
}
const baseline=measure(true),candidate=measure(false);
assert.ok(baseline.bodyFrameChanges>baseline.gameFrames,'frozen sync requests reproduce redundant advancement');
assert.equal(candidate.bodyFrameChanges,candidate.gameFrames,'candidate has one body advance per active frame');
assert.equal(candidate.pausedBodyChanges,0);assert.equal(candidate.pausedMatrixPortCalls,0);
console.log(JSON.stringify({suite:'cfn107-source-operation-counts',passed:true,baselineCommit:BASE,
 scenarios:[baseline,candidate],
 limits:'Matrix constructor count includes explicit fixture clone/setter behavior and is NOT native allocation count. Repeated same-frame sync is an adversarial source scenario, not a measured production frequency. No runtime FPS/performance claim.',
 nativeRequired:['same scenario attach/rebuild counts','observer-off FP20 p50/p95/p99 and GC','actual Matrix setter costs']},null,2));
