'use strict';
// #396 production-source differential and Buff integration tests. Original AS2
// bodies run with real MetaBuff/BuffManager/PodBuff/PropertyContainer/timers.
// Numeric results here are source-level evidence, not CS6/AVM1 receipts.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {ROOT,createRuntime}=require('./as2-source-runtime');
const args=process.argv.slice(2), baseline=args.includes('--baseline');
const sourceRef=baseline?'90e8e6d73e8b457ee11891cf3861e0168062e0f1':undefined;
const r=createRuntime({sourceRef}), c=r.context;
const folder='scripts/类定义/org/flashNight/arki/unit/Action/Skill/';
for(const name of ['BladeCombo','FistCombo'])r.load(folder+name+'.as');
let checks=0,events=0,sequences=0;
const groups=[],allocations={};
function same(actual,expected,message){assert.equal(actual,expected,message);checks++;}
function near(actual,expected,message){assert.ok(Math.abs(actual-expected)<1e-9,message+': '+actual+' vs '+expected);checks++;}
function truth(value,message){assert.ok(value,message);checks++;}
function test(name,fn){const before=checks;fn();groups.push({name,checks:checks-before});}
function combo(u,name){return u.buffManager.getBuffById(name==='BladeCombo'?'skill.weapon.bladeCombo':'skill.fist.combo');}
// Read actual ID. The choice of ID is not the algorithm under test.
const idFor={BladeCombo:c.BladeCombo.ID,FistCombo:c.FistCombo.ID};
function get(u,name){return u.buffManager.getBuffById(idFor[name]);}
function oracle(history,previousCount,skill){
  history.push(skill);
  // Deliberately independent: full-history backwards scan, no scalar slots,
  // distances or recurrence from the production implementation.
  const seen=new Set();
  for(let i=history.length-1;i>=0;i--){if(seen.has(history[i]))break;seen.add(history[i]);}
  const streak=Math.min(5,seen.size);
  return {streak,count:Math.min(20,previousCount===0?1:previousCount+streak-1)};
}
function runSequence(name,sequence,validateEvery=true){
  const unit=r.unit(),history=[];let count=0;
  for(const skill of sequence){
    const expected=oracle(history,count,skill);count=expected.count;c[name].record(unit,skill);events++;
    const current=get(unit,name);
    if(validateEvery){same(current.count,expected.count,name+' '+sequence+' count at '+history.length);
      if(!baseline)same(current.streak,expected.streak,name+' '+sequence+' streak at '+history.length);
      same(current.getPrimaryTimer().getRemaining(),600,name+' eligible event refreshes timer');}
  }
  unit.buffManager.destroy();sequences++;return count;
}
if(baseline){
  const observed={};
  for(const name of ['BladeCombo','FistCombo']){
    const unit=r.unit();observed[name]={};
    for(const skill of 'ABCDE'){c[name].record(unit,skill);(observed[name].ABCDE||(observed[name].ABCDE=[])).push(get(unit,name).count);}
    const normal=get(unit,name);unit.buffManager.update(37);c[name].record(unit,'E');
    observed[name].sameSkillRefresh=get(unit,name).getPrimaryTimer().getRemaining();
    observed[name].sameSkillSameInstance=normal===get(unit,name);
    for(let i=0;i<30;i++)c[name].record(unit,i%2?'A':'B');
    const capped=get(unit,name),before=r.allocation[name];c[name].record(unit,'Z');
    observed[name].cappedNovelSameInstance=capped===get(unit,name);
    observed[name].cappedNovelAllocations=r.allocation[name]-before;
    unit.buffManager.destroy();
  }
  assert.deepEqual(observed.BladeCombo.ABCDE,[1,2,3,4,5]);
  assert.deepEqual(observed.FistCombo.ABCDE,[1,2,3,4,5]);
  assert.equal(observed.BladeCombo.cappedNovelSameInstance,false);
  const report={kind:'baseline-production-source-reproduction',sourceRef,observed,
    nativeAVM1:false,adapters:['Object.addProperty','EventDispatcher observation port'],sources:r.sources};
  console.log(JSON.stringify(report,null,2));process.exit(0);
}
for(const name of ['BladeCombo','FistCombo']){
  test(name+' fixed D1/D2 sequences',()=>{
    for(const s of ['A','AAAA','ABABABABABABABABABAB','ABCABCABCAB','ABCDABCDA','ABCDEABC','ABCBD','ABAC','ABCCD'])runSequence(name,s);
    same(runSequence(name,'ABCABCABCA'),18,'ABC not full before 11th');
    same(runSequence(name,'ABCDABCD'),19,'ABCD not full before 9th');
    same(runSequence(name,'ABCDEAB'),19,'ABCDE not full before 8th');
  });
  test(name+' exhaustive short sequences',()=>{
    for(const alphabet of ['ABC','ABCDEF']){
      const max=alphabet.length===3?7:5;
      for(let length=1;length<=max;length++){
        const total=alphabet.length**length;
        for(let n=0;n<total;n++){let q=n,s='';for(let i=0;i<length;i++){s+=alphabet[q%alphabet.length];q=Math.floor(q/alphabet.length);}runSequence(name,s);}
      }
    }
  });
  test(name+' seeded random histories and expiry',()=>{
    let seed=0x396005;
    const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed;};
    for(let trial=0;trial<48;trial++){
      const unit=r.unit();let history=[],count=0;
      for(let i=0;i<256;i++){
        if(random()%19===0){unit.buffManager.update(600);unit.buffManager.update(0);history=[];count=0;}
        const skill='ABCDEFGH'[random()%8],expected=oracle(history,count,skill);count=expected.count;
        c[name].record(unit,skill);events++;same(get(unit,name).count,count,'seeded count');
        same(get(unit,name).streak,expected.streak,'seeded suffix');
      }
      unit.buffManager.destroy();sequences++;
    }
  });
  test(name+' instance reuse and source allocation counts',()=>{
    const unit=r.unit();let adds=0,updates=0;
    const rawAdd=unit.buffManager.addBuffImmediate,rawUpdate=unit.buffManager.update;
    unit.buffManager.addBuffImmediate=function(){adds++;return rawAdd.apply(this,arguments);};
    unit.buffManager.update=function(){updates++;return rawUpdate.apply(this,arguments);};
    c[name].record(unit,'A');const first=get(unit,name),firstAllocation={...r.allocation};
    rawUpdate.call(unit.buffManager,37);const beforeUpdates=updates;
    for(let i=0;i<1000;i++)c[name].record(unit,'A');
    same(get(unit,name),first,'same skill preserves Meta identity');same(first.count,1,'same skill does not stack');
    same(first.streak,1,'same skill resets suffix');same(first.getPrimaryTimer().getRemaining(),600,'same skill refreshes time');
    same(updates,beforeUpdates,'same skill adds no update(0)');
    for(const key of [name,'TimeLimitComponent','PodBuff'])same(r.allocation[key]||0,firstAllocation[key]||0,'same skill no '+key+' allocations');
    for(const skill of 'BCDEABCDE')c[name].record(unit,skill);
    const capped=get(unit,name),before={...r.allocation},beforeAdds=adds,beforeCapUpdates=updates;
    same(capped.count,20,'reach full stacks');
    for(let i=0;i<1000;i++)c[name].record(unit,'ABCDEF'[i%6]);
    same(get(unit,name),capped,'full-stack new skills reuse Meta');same(adds,beforeAdds,'full-stack no replacement');
    same(updates,beforeCapUpdates,'full-stack no update(0)');
    for(const key of [name,'TimeLimitComponent','PodBuff'])same(r.allocation[key]||0,before[key]||0,'full-stack no '+key+' allocations');
    allocations[name]={sameSkillEvents:1000,fullStackEvents:1000,additionalMeta:0,additionalTimer:0,additionalPod:0,additionalUpdateZero:0};
    unit.buffManager.destroy();
  });
  test(name+' timer boundary, explicit clear, independent instance',()=>{
    const unit=r.unit();c[name].record(unit,'A');c[name].record(unit,'B');const old=get(unit,name);
    unit.buffManager.update(600);c[name].record(unit,'C');
    const fresh=get(unit,name);truth(fresh!==old,'expired pending-deactivate is not revived');same(fresh.count,1,'expiry new first stack');same(fresh.streak,1,'expiry clears history');
    c[name].clear(unit);c[name].record(unit,'D');same(get(unit,name).count,1,'explicit clear then immediate first stack');
    const held=get(unit,name);held.getPrimaryTimer().pause();unit.buffManager.update(300);same(held.getPrimaryTimer().getRemaining(),600,'paused game timer does not advance');
    held.getPrimaryTimer().resume();unit.buffManager.update(599);same(held.getPrimaryTimer().getRemaining(),1,'599 game frames');
    unit.buffManager.destroy();
  });
  test(name+' exact-instance explosion, rollback, long execution, stale finish',()=>{
    for(const stacks of [0,1,20]){
      const unit=r.unit();for(let i=0;i<stacks;i++)c[name].record(unit,i%2?'B':'A');
      const before=get(unit,name),burst=c[name].beginDetonation(unit);
      if(stacks===0){same(burst,null,'zero stacks yields no burst');unit.buffManager.destroy();continue;}
      same(burst,before,'explosion owns exact existing instance');
      if(name==='BladeCombo')near(unit.刀属性.power,100*(1+stacks*.04),'blade explosion replaces normal contribution');
      else{near(burst.getSkillMultiplier(),1+stacks*.01,'fist multiplier');same(unit.空手攻击力,137,'fist attack untouched');same(unit.内力,239,'inner power untouched');}
      same(burst.getPrimaryTimer(),null,'explosion HUD has no fake finite timer');
      unit.buffManager.update(701);same(get(unit,name),burst,'legal execution survives 700 frames');
      c[name].record(unit,'Z');same(get(unit,name).count,stacks,'running explosion refuses record');
      truth(c[name].rollbackDetonation(unit,burst),'failed commit restores original instance');same(get(unit,name),before,'rollback exact identity');
      same(before.getPrimaryTimer().getRemaining(),600,'rollback preserves original deadline');
      if(name==='BladeCombo')near(unit.刀属性.power,100*(1+stacks*.02),'rollback normal blade contribution');
      const second=c[name].beginDetonation(unit);truth(c[name].finish(unit,second),'finish matches instance');
      c[name].record(unit,'N');const next=get(unit,name);same(next.count,1,'immediate next action first stack');
      same(c[name].finish(unit,second),false,'late old finish cannot touch replacement');same(get(unit,name),next,'replacement survives late callback');
      unit.buffManager.destroy();
    }
  });
}
test('two schools, attribute aggregation and pending replacement',()=>{
  const unit=r.unit();c.BladeCombo.record(unit,'A');c.BladeCombo.record(unit,'B');c.FistCombo.record(unit,'X');
  unit.buffManager.update(31);c.FistCombo.record(unit,'Y');
  same(get(unit,'BladeCombo').getPrimaryTimer().getRemaining(),569,'fist does not refresh blade');
  same(get(unit,'FistCombo').getPrimaryTimer().getRemaining(),600,'fist owns own timer');
  same(get(unit,'BladeCombo').streak,2,'blade history remains independent');same(get(unit,'FistCombo').streak,2,'fist independent history');
  unit.buffManager.addBuffImmediate(new c.PodBuff('刀属性.power',c.BuffCalculationType.MULTIPLY,1.5),'fixture.other');
  near(unit.刀属性.power,154,'MULTIPLY contribution remains additive to other multiplicative buffs');
  const held=get(unit,'BladeCombo');unit.buffManager.removeBuff(idFor.BladeCombo);
  same(unit.buffManager.getBuffById(idFor.BladeCombo),held,'production pending removal still exposes old instance');
  const replacement=new c.BladeCombo(1,.02,false);unit.buffManager.addBuffImmediate(replacement,idFor.BladeCombo);unit.buffManager.update(0);
  same(get(unit,'BladeCombo'),replacement,'same-ID replacement cancels pending delete');
  unit.buffManager.destroy();
});
test('real BuffManager reentrant admission is rejected',()=>{
  const unit=r.unit();let checked=false;
  unit.buffManager.eventDispatcher.subscribe('add',function(){
    if(this._inUpdate){checked=true;same(this.canCommitImmediately(),false,'reentrant release denied');}
  },unit.buffManager);
  // Trigger add during a genuine manager update by using the existing component
  // interface; this tests the real pending-add/drain order, not a hand-set flag.
  let once=false;
  const component={onAttach(){},onDetach(){},isLifeGate(){return true;},update(){
    if(!once){once=true;unit.buffManager.addBuffImmediate(new c.PodBuff('内力',c.BuffCalculationType.ADD,1),'fixture.pending');}
    return true;}};
  unit.buffManager.addBuff(new c.MetaBuff([], [component],0),'fixture.component');
  unit.buffManager.update(1);truth(checked,'observed actual deferred flush callback');
  same(unit.buffManager.canCommitImmediately(),true,'normal release accepted after update');unit.buffManager.destroy();
});
test('synchronous finish shields the child-Pod removal callback',()=>{
  const unit=r.unit();c.BladeCombo.record(unit,'A');const burst=c.BladeCombo.beginDetonation(unit);
  let attempted=false;
  unit.buffManager.eventDispatcher.subscribe('remove',function(id){
    if(!attempted&&id!==idFor.BladeCombo){attempted=true;
      same(this.canCommitImmediately(),false,'mid-ejection callback must not commit next action');
      c.BladeCombo.record(unit,'N');}
  },unit.buffManager);
  c.BladeCombo.finish(unit,burst);truth(attempted,'actual injected-Pod removal callback executed');
  same(get(unit,'BladeCombo'),undefined,'no orphaned replacement at same ID');
  near(unit.刀属性.power,100,'finished blade contribution fully removed');
  same(unit.buffManager._metaBuffs.length,0,'membership and ID lookup agree');
  c.BladeCombo.record(unit,'N');same(get(unit,'BladeCombo').count,1,'next normal boundary starts first stack');
  unit.buffManager.destroy();
});
test('finish during update cannot swallow the next first stack',()=>{
  const unit=r.unit();c.BladeCombo.record(unit,'A');const burst=c.BladeCombo.beginDetonation(unit);
  let once=false;
  const component={onAttach(){},onDetach(){},isLifeGate(){return true;},update(){
    if(!once){once=true;truth(c.BladeCombo.finish(unit,burst),'finish queues exact consumed instance during update');
      c.BladeCombo.record(unit,'denied');}return true;}};
  unit.buffManager.addBuff(new c.MetaBuff([],[component],0),'fixture.finish');unit.buffManager.update(1);
  c.BladeCombo.record(unit,'N');same(get(unit,'BladeCombo').count,1,'consumed pending state flushed before record');
  same(get(unit,'BladeCombo').first,'N','reentrant denied record does not advance history');
  near(unit.刀属性.power,102,'first stack cannot inherit old explosion');unit.buffManager.destroy();
});
test('burst path rebind, rollback and original remaining time',()=>{
  const unit=r.unit();c.BladeCombo.record(unit,'A');unit.buffManager.update(37);
  const normal=get(unit,'BladeCombo'),burst=c.BladeCombo.beginDetonation(unit);
  unit.刀属性=r.plain({power:200});unit.buffManager.notifyPathRootChanged('刀属性');unit.buffManager.update(0);
  near(unit.刀属性.power,208,'burst follows existing path rebind authority');
  c.BladeCombo.rollbackDetonation(unit,burst);same(get(unit,'BladeCombo'),normal,'rebind rollback same owner');
  same(normal.getPrimaryTimer().getRemaining(),563,'failed attach does not refresh deadline');
  near(unit.刀属性.power,204,'rollback reinstates normal contribution on new base');
  c.BladeCombo.finish(unit,c.BladeCombo.beginDetonation(unit));near(unit.刀属性.power,200,'finish respects replacement base');
  unit.buffManager.destroy();
});
const report={kind:'production-source-combo-contract',checks,events,sequences,groups,allocations,
  nativeAVM1:false,nativeAssetsExecuted:false,adapters:['Object.addProperty','EventDispatcher observation port'],
  sources:r.sources,limitations:['JS arithmetic/object execution; no AVM1 comparison quirks or MovieClip rebinding',
    'No CS6 compile, FP20 frame order, game-input or gameplay acceptance claimed']};
const output=args.includes('--output')?args[args.indexOf('--output')+1]:null;
if(output){fs.mkdirSync(path.dirname(path.resolve(output)),{recursive:true});fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n');}
console.log(JSON.stringify({...report,sources:report.sources.map(s=>({path:s.path,sha256:s.sha256}))},null,2));
