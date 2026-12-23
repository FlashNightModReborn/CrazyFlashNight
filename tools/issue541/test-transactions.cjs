'use strict';
// #541 original AS2 method bodies, explicit display/inventory/creation ports.
// This is not an AVM1 emulator, CS6 compiler, audio or native timing result.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const vm = require('node:vm');
const crypto = require('node:crypto');
const {fixture: xpmlFixture, runA24} = require('../tests/issue462-xpml-a24.cjs');
const {fixture: xl2Fixture} = require('../tests/issue462-xl2.cjs');
const {productionFixture} = require('../tests/issue462-xpml-a24-trail.cjs');
const {ROOT} = require('../issue462/as2-runtime.cjs');
const {functionBody, eraseTypes} = require('../cf6-soldier-assets/offline/as2-source');
const MERGE = '93a94c570c62e90c83c56c76a77727ea154ef7c7';
const RESTORE_START = '91138f409eb14ba09890f13b76e4c67297dc4345';
const RESTORE = '97abd7f3f5e96d49eb0485c3469dc61ae9096ddb';
const FROZEN = '18750bf6eb399d6aa5d4b982e82d984c2e31c8ec';
const R0_R6_CANDIDATE = '2a1f5239c930559e7883c95ef30dea3ab518cbc0';
const P = 'scripts/类定义/org/flashNight/';
const D = 'arki/unit/UnitComponent/Dressup/EquipmentUtil/';
let assertions = 0;
const rows = [], inputs = new Map();
function check(ok, label) { assert.ok(ok, label); assertions++; }
function eq(actual, expected, label) { assert.deepEqual(actual, expected, label); assertions++; }
function test(name, action) { const details = action(); rows.push({name, status:'PASS', details:details || null}); console.log('PASS ' + name); }
function source(relative, ref) {
  const bytes = ref ? cp.execFileSync('git', ['show', ref + ':' + relative], {cwd:ROOT}) : fs.readFileSync(path.join(ROOT, relative));
  inputs.set((ref || 'candidate') + ':' + relative, crypto.createHash('sha256').update(bytes).digest('hex'));
  return bytes.toString('utf8').replace(/^\uFEFF/, '');
}
function capture(f, label) { for (const row of f.rt.sources) inputs.set(label + ':' + row.path, row.sha256); }
function mutateMethod(f, owner, method, needle, replacement) {
  const original=f.c[owner][method].toString();
  eq(original.split(needle).length,2,'mutation matches one actual source method fragment');
  f.c[owner][method]=vm.runInContext('('+original.replace(needle,replacement)+')',f.c,
    {filename:'negative-control:'+owner+'.'+method});
}
function killed(name, oracle) {
  let observed;
  try { oracle(); } catch(error) { observed=error; }
  check(observed&&observed.code==='ERR_ASSERTION','independent oracle kills '+name);
  return {mutation:name,status:'KILLED',oracle:observed.message.split('\n')[0]};
}
function entropy(f) { let state=0x541; const m=Object.create(Math); let calls=0; m.random=()=>{calls++;state=(Math.imul(state,1664525)+1013904223)>>>0;return state/4294967296;}; f.c.Math=m; return ()=>calls; }
function stubLegacy(f) { f.c.SharedObject={getLocal:()=>({data:{},flush(){}})}; f.c._global.org=f.c.org; }
function loadHistoricalVisual(f) {
  // Historical #462 and restored checkpoints already contain the formal class.
  f.rt.load(P+'arki/render/Sam4DeathRayVisual.as');
}
function a24Fixture(sourceRef, slot='长枪') {
  const f=xl2Fixture({sourceRef}); if(sourceRef)loadHistoricalVisual(f);
  const a=f.actor({slot,mode:slot==='长枪'?'长枪':'双枪'});
  f.c.Sam4Xl2Controller.dispose(a.ref); f.refs.length=0;
  f.rt.load(P+D+'Sam4PierceDetonate.as');
  a.props.子弹种类='毁灭者穿刺榴弹'; a.props.斩杀=8;
  a.ref.标签名='a24-'+slot;
  f.c.GunLifecycleBinding.begin(a.ref);
  const fire=a.u[slot+'射击']; f.c.Sam4PierceDetonate.initDevastator(a.ref,{pierceLimit:6});
  return {f,a,fire};
}
function xpmlDuplicate(sourceRef) {
  const f=xpmlFixture(sourceRef),a=f.actor(); f.fire(a.u);
  const cast=a.ref.salvo,oldCancel=cast.cancel,taskCount=f.wheel.getActiveTaskCount();
  f.c.Sam4Xpml21Controller.init(a.ref,{guidedUpgrade:true});
  const duplicate={sameCast:a.ref.salvo===cast,tasks:f.wheel.getActiveTaskCount(),listeners:a.u.dispatcher._subCount,accepted:f.c.Sam4Xpml21Controller.canFireSalvo(a.u)};
  if(!duplicate.sameCast){a.u.长枪.value.shot=0;f.fire(a.u);oldCancel();}
  capture(f,sourceRef||'candidate');
  return {taskCount,...duplicate};
}
function xl2Duplicate(sourceRef) {
  const f=xl2Fixture({sourceRef});if(sourceRef)loadHistoricalVisual(f);
  const a=f.actor({ray:true});f.fire(a);const endpoint=a.ref.projectedMuzzle;
  const listSize=a.ref.生命周期函数列表.length,subscriberCount=a.ref.gunBinding.subscriptions.length;
  f.c.Sam4Xl2Controller.init(a.ref,{hasDeathRay:true});
  capture(f,sourceRef||'candidate');
  return {endpointRetained:a.ref.projectedMuzzle===endpoint,subscriptions:a.ref.gunBinding.subscriptions.length,
    lifecycleGrowth:a.ref.生命周期函数列表.length-listSize,expectedSubscriptions:subscriberCount};
}
function xpmlInventoryIncarnation(sourceRef,mutator) {
  const f=xpmlFixture(sourceRef),a=f.actor(5,1);f.setInventory(1);let uiWrites=0;
  if(mutator)mutator(f);
  f.c.TargetCacheManager={findHero:()=>a.u};f.c.ItemUtil.getTotal=()=>f.getInventory().packs; // HUD inventory lookup ports
  a.u.man.刷新弹匣数显示=()=>uiWrites++;
  const submit=f.c.ItemUtil.singleSubmit;
  f.c.ItemUtil.singleSubmit=(...args)=>{
    const accepted=submit(...args);
    // Explicit plain-object incarnation port; native MC same-path semantics are NOT_RUN.
    a.u.version++;a.u.dispatcher=new f.c.EventDispatcher();a.u.__gunLifecycleBindings={};a.u.mp=91;
    a.u.长枪={name:'successor-launcher',value:{shot:0}};a.ref.版本号=a.u.version;a.ref.inputItem=a.u.长枪;
    a.ref.gunBinding.shotBindings={};f.c.GunLifecycleBinding.begin(a.ref);
    f.c.Sam4Xpml21Controller.init(a.ref,{guidedUpgrade:true});
    return accepted;
  };
  const accepted=f.fire(a.u);capture(f,sourceRef||'candidate');
  return {accepted,mp:a.u.mp,uiWrites,inventory:f.getInventory(),shots:f.shots.length,receipt:a.ref.lastSalvoReceipt};
}
function historical() {
  test('merge/both restoration commits/frozen: actual q=1 wrapper does not duplicate salvo',()=>{
    const observations=[];
    for(const [ref,patch] of [[MERGE,false],[RESTORE_START,true],[RESTORE,true],[FROZEN,true]]){
      const f=xpmlFixture(ref),a=f.actor(),randomCalls=entropy(f);let poses=0;
      a.u.man.prepareStandardShotPose=()=>poses++;
      if(patch){stubLegacy(f);f.rt.load('scripts/类定义/CfxSalvoPatch.as');f.c.CfxSalvoPatch.rewrite(f.r.主动战技函数.长枪.制导火箭);}
      check(f.fire(a.u),'checkpoint accepts cast');f.tick(20);
      eq(f.shots.map(s=>s.frame),[0,4,8,11,15],'same five real production emissions');
      eq([a.u.长枪.value.shot,a.u.mp],[5,43],'one economy transaction');
      eq([poses,randomCalls()],[patch?6:5,patch?6:5],'restored q=1 repeats only first pose/random sample');
      if(patch)check(f.c.CfxSalvoPatch.diagLog.includes('q=1 notIntercepted'),'real wrapper follows q=1 branch');
      observations.push({ref,patch,frames:f.shots.map(s=>s.frame),poses,randomCalls:randomCalls(),angles:f.shots.map(s=>s.prop.角度偏移)});capture(f,ref);
    }
    return observations;
  });
  test('restored XL2 wrapper is installed but ref.fire and 50ms path remain unreachable',()=>{
    const f=xl2Fixture({sourceRef:FROZEN});loadHistoricalVisual(f);stubLegacy(f);
    f.rt.load('scripts/类定义/CfxXl2Patch.as');check(f.c.CfxXl2Patch.tryInstall(),'init wrapper installed');
    const a=f.actor({ray:true});
    eq([typeof a.ref.fire,a.ref.__cfxXl2FireWrapped],["undefined",undefined],'formal GLB controller provides no legacy fire consumer');
    for(let i=0;i<7;i++){f.fire(a);if(i<6)f.tick();}
    eq(f.shots.map(s=>s.frame),[0,3,6],'restored formal rate remains 100ms');eq(a.item.value.shot,6,'three rays each use two rounds');
    eq(f.c.CfxXl2Patch.lastRaySound,-100000,'dead wrapper emits no duplicate legacy voice');capture(f,FROZEN);
  });
  test('actual restored A24 floor kills 0/3/5; official data path preserves exact values',()=>{
    const out=[];
    for(const patch of [false,true]){
      const f=xpmlFixture(FROZEN);f.load(D+'Sam4PierceDetonate');
      f.rt.setPackage('org.flashNight.arki.bullet.BulletComponent.Lifecycle.Sam4SbcProjectile',{bind(){}});
      if(patch){stubLegacy(f);f.rt.load('scripts/类定义/CfxA24Patch.as');check(f.c.CfxA24Patch.tryInstall(),'real floor installed');}
      for(const value of [0,3,5,8,12]){
        const b={子弹种类:'毁灭者穿刺榴弹',斩杀:value,sam4PierceLimit:6,sam4TimeoutMs:0};f.c.Sam4PierceDetonate.bindFlight(b);
        eq(b.斩杀,patch?Math.max(8,value):value,'exact floor counterexample');out.push({patch,input:value,output:b.斩杀});
      }
      for(const kind of ['普通子弹','SBC穿刺铀制炮弹']){const b={子弹种类:kind,斩杀:5,sam4PierceLimit:4,sam4TimeoutMs:0};f.c.Sam4PierceDetonate.bindFlight(b);eq(b.斩杀,5,'non-A24 kept exact');}
      capture(f,FROZEN);
    }
    return out;
  });
  test('frozen runtime counterexamples: repeated XPML and XL2 init leak ownership',()=>{
    const xpml=xpmlDuplicate(FROZEN),xl2=xl2Duplicate(FROZEN);
    eq([xpml.sameCast,xpml.listeners],[false,2],'old init clears cast state without removing original listeners');
    // The duplicate release has already added another pair/task in this snapshot.
    check(xpml.accepted,'old duplicate init erroneously opens another cast');
    eq([xl2.endpointRetained,xl2.subscriptions,xl2.lifecycleGrowth],[false,4,1],'old XL2 leaks tracked endpoint and duplicates listeners');
    return {xpml,xl2};
  });
  test('A24 frozen failed creation commits ammo whereas candidate receipt rejects',()=>{
    const {f,a}=a24Fixture(FROZEN);f.setCreated(false);check(f.fire(a),'old no-receipt entry reports success');
    eq([a.item.value.shot,f.shots.length],[1,0],'old long-gun wrapper consumes before failed creation');capture(f,FROZEN);
  });
  test('frozen sender exception strands cadence and inventory callback debits successor incarnation',()=>{
    const f=xl2Fixture({sourceRef:FROZEN});loadHistoricalVisual(f);const a=f.actor(),sender=f.r.子弹区域shoot传递;
    const fault=Error('frozen emission fault');f.r.子弹区域shoot传递=()=>{throw fault;};
    assert.throws(()=>f.fire(a),error=>error===fault);assertions++;
    f.r.子弹区域shoot传递=sender;check(!f.fire(a),'frozen same-frame retry remains blocked');f.tick(3);
    check(!f.fire(a),'frozen later-frame retry remains blocked');eq([f.shots.length,a.item.value.shot],[0,0],'stranded before creation/payment');
    const swap=xpmlInventoryIncarnation(FROZEN);eq([swap.mp,swap.uiWrites],[84,1],'frozen stack debits/refreshes new incarnation after inventory returns');
    capture(f,FROZEN);return {sender:{sameFrameRetry:false,laterRetry:false},inventorySwap:swap};
  });
}
function candidates() {
  test('XPML installation is idempotent and replacement rejects old cleanup/cancel/task',()=>{
    const d=xpmlDuplicate();eq([d.sameCast,d.tasks,d.listeners,d.accepted],[true,1,2,false],'same binding does not reset an in-flight cast');
    const f=xpmlFixture(),a=f.actor();f.fire(a.u);
    const oldCast=a.ref.salvo,oldCancel=oldCast.cancel,oldTask=f.wheel.activeTasks[oldCast.task].trigger;
    const oldDispose=a.ref.生命周期函数列表.at(-1);
    // AVM1 permits the absent shot map read; an empty map is the JS host port.
    a.ref.gunBinding.shotBindings={};
    f.c.GunLifecycleBinding.begin(a.ref); f.c.Sam4Xpml21Controller.init(a.ref,{guidedUpgrade:true});
    eq([f.wheel.getActiveTaskCount(),a.u.dispatcher._subCount],[0,0],'replacement retires old cast before publishing');
    a.u.长枪.value.shot=0;check(f.fire(a.u),'new binding starts');const newCast=a.ref.salvo;
    oldDispose.动作(oldDispose.额外参数);oldCancel();oldTask();
    check(a.ref.salvo===newCast&&a.ref.salvoInProgress,'old installation cannot cancel successor');
    eq(f.shots.length,2,'old callback cannot emit');f.tick(20);eq(f.shots.length,6,'successor emits exactly five');
    eq([f.wheel.getActiveTaskCount(),a.u.dispatcher._subCount],[0,0],'all listener/task roots released');capture(f,'candidate');
  });
  test('XPML duplicate bind/late callback stress keeps one task and exact emission count',()=>{
    const f=xpmlFixture(),a=f.actor();let emitted=0;
    for(let i=0;i<100;i++){
      a.u.长枪.value.shot=0;a.u.mp=50;check(f.fire(a.u),'cycle begins');emitted++;
      const cast=a.ref.salvo,late=cast.cancel;
      for(let j=0;j<5;j++)f.c.Sam4Xpml21Controller.init(a.ref,{guidedUpgrade:true});
      eq(f.wheel.getActiveTaskCount(),1,'one outstanding task');f.tick(20);emitted+=4;
      late();eq([f.shots.length,f.wheel.getActiveTaskCount(),a.u.dispatcher._subCount],[emitted,0,0],'cycle closes without callback residue');
    }
    return {cycles:100,emissions:emitted,maxTasks:1};
  });
  test('XPML resource receipt never claims actual emission on zero/null/exception',()=>{
    for(const fault of ['null','throw','pose-switch']){
      const f=xpmlFixture(),a=f.actor();
      if(fault==='null')f.r.子弹区域shoot传递=()=>null;
      if(fault==='throw')f.r.子弹区域shoot传递=()=>{throw Error('factory fault');};
      if(fault==='pose-switch')a.u.man.prepareStandardShotPose=()=>{a.u.攻击模式='手枪';};
      check(f.fire(a.u),'already committed cost retains atomic skill acceptance');
      const rec=a.ref.lastSalvoReceipt;
      eq([rec.resourceCommitted,rec.plannedRounds,rec.emittedRounds,rec.terminal],[true,5,0,true],'zero emissions is explicit, never upgraded from payment');
      eq([a.u.长枪.value.shot,a.u.mp,f.wheel.getActiveTaskCount()],[5,43,0],'no refund/replay after accepted payment');
      check(['exception','emission_rejected'].includes(rec.reason),'fault termination named');
    }
    const f=xpmlFixture(),a=f.actor();f.wheel.addGameFrameTask=()=>null;
    check(!f.fire(a.u),'precommit registration failure returns false');
    eq([a.ref.lastSalvoReceipt.resourceCommitted,a.ref.lastSalvoReceipt.emittedRounds,a.u.长枪.value.shot,a.u.mp],[false,0,0,50],'precommit rejection no payment');
  });
  test('XPML synchronous inventory/sender reentry cannot overwrite the successor cast',()=>{
    const observed=[];
    for(const site of ['inventory','sender']){
      const f=xpmlFixture(),a=f.actor(5,site==='inventory'?1:5);f.setInventory(1);
      let oldCast,reentered=false;
      function replace(){
        if(reentered)return;reentered=true;oldCast=a.ref.salvo;
        a.ref.gunBinding.shotBindings={};f.c.GunLifecycleBinding.begin(a.ref);
        f.c.Sam4Xpml21Controller.init(a.ref,{guidedUpgrade:true});
        a.u.长枪.value.shot=0;
        check(f.fire(a.u),'successor accepted during synchronous '+site+' callback');
      }
      if(site==='inventory'){
        const submit=f.c.ItemUtil.singleSubmit;
        f.c.ItemUtil.singleSubmit=(...args)=>{const ok=submit(...args);replace();return ok;};
      }else{
        const send=f.r.子弹区域shoot传递;
        f.r.子弹区域shoot传递=(prop,receipt)=>{const bullet=send(prop,receipt);replace();return bullet;};
      }
      check(f.fire(a.u),'original resource transaction stays accepted after '+site+' callback');
      const successor=a.ref.salvo;
      check(successor!==oldCast&&successor===a.ref.salvo,'successor identity remains current');
      eq([a.ref.salvoPending,successor.index,f.wheel.getActiveTaskCount()],[4,1,1],'old stack cannot stomp successor count or task');
      eq([oldCast.receipt.resourceCommitted,oldCast.receipt.emittedRounds,oldCast.receipt.terminal],
        [true,site==='sender'?1:0,true],'old receipt keeps actual emission separate from payment');
      eq(a.u.mp,36,'exact two accepted transactions, no compensation/replay');
      f.tick(20);eq([successor.receipt.emittedRounds,f.wheel.getActiveTaskCount(),a.u.dispatcher._subCount],[5,0,0],'successor alone completes');
      observed.push({site,old:oldCast.receipt,successor:successor.receipt});
    }
    return observed;
  });
  test('XPML exact resource/MP/emission receipts survive incarnation and post-creation faults',()=>{
    const swap=xpmlInventoryIncarnation();eq([swap.mp,swap.uiWrites,swap.shots],[91,0,0],'successor MP/UI never touched');
    eq([swap.receipt.resourceCommitted,swap.receipt.mpCommitted,swap.receipt.actorRetiredAfterResource],[true,false,true],'accepted inventory and uncommitted MP are explicit');
    eq(swap.inventory.submissions,1,'old inventory request is never replayed/refunded');
    {
      const f=xpmlFixture(),a=f.actor(5,1);f.setInventory(1);const submit=f.c.ItemUtil.singleSubmit;
      f.c.ItemUtil.singleSubmit=(...args)=>{const ok=submit(...args);a.u.mp=0;return ok;};
      check(f.fire(a.u),'inventory accepted remains a resource/CD transaction');
      eq([a.u.mp,f.shots.length,a.ref.lastSalvoReceipt.mpCommitted,a.ref.lastSalvoReceipt.reason],[0,0,false,'mp_changed_after_resource'],'no negative MP or unfunded emission after synchronous balance change');
    }
    {
      const f=xpmlFixture(),a=f.actor(5,1);f.setInventory(1);const submit=f.c.ItemUtil.singleSubmit;
      f.c.ItemUtil.singleSubmit=(...args)=>{submit(...args);throw Error('listener after actual write');};
      check(!f.fire(a.u),'unknown submit is not asserted as accepted');
      eq([f.getInventory().packs,f.getInventory().submissions,a.u.mp],[0,1,50],'actual inventory debit retained, no speculative MP/refund');
      eq([a.ref.lastSalvoReceipt.resourceOutcome,a.ref.lastSalvoReceipt.emittedRounds],['unknown',0],'throw after possible write explicitly unknown');
    }
    {
      const f=productionFixture(),a=f.actor();a.u.方向='右';a.u.命中率=100;a.u.man.子弹属性.Z轴攻击范围=30;
      f.r.soundEffectManager.playSound=()=>{throw Error('native sound port after creation');};
      check(f.fire(a.u),'post-creation sound fault retains committed acceptance');
      eq([f.metrics.created.length,a.ref.lastSalvoReceipt.emittedRounds,a.ref.lastSalvoReceipt.rounds],[1,1,1],'real sender and Factory report the already-created unit bullet exactly once');
      eq([a.ref.lastSalvoReceipt.reason,f.wheel.getActiveTaskCount()],['exception',0],'post-create fault terminates later shots');capture(f,'candidate');
    }
    {
      const f=xpmlFixture(),a=f.actor(5,1);f.setInventory(1);const submit=f.c.ItemUtil.singleSubmit;
      f.c.ItemUtil.singleSubmit=(...args)=>{f.tick(4);eq(f.shots.length,0,'scheduled callback cannot precede resource return');return submit(...args);};
      check(f.fire(a.u),'committed cast emits after reentrant frame');f.tick(20);eq(f.shots.length,5,'no speculative extra round');
    }
    return swap;
  });
  test('standard special-shot faults finalize exact created-round cost and preserve the original exception',()=>{
    for(const kind of ['a24','pulse','ray'])for(const slot of ['长枪','手枪','手枪2'])for(const timing of ['before','after']){
      const pair=kind==='a24'?a24Fixture(undefined,slot):(()=>{const f=xl2Fixture();return {f,a:f.actor({slot,mode:slot==='长枪'?'长枪':'双枪',ray:kind==='ray'})};})();
      const {f,a}=pair,sender=f.r.子弹区域shoot传递,fault=Error(kind+' '+slot+' '+timing);
      f.r.子弹区域shoot传递=(...args)=>{if(timing==='after')sender(...args);throw fault;};
      assert.throws(()=>f.fire(a),error=>error===fault);assertions++;
      const paid=timing==='after'?(kind==='ray'?2:1):0;
      eq([a.item.value.shot,f.shots.length],[paid,timing==='after'?1:0],'cost matches one actual accepted creation');
      f.r.子弹区域shoot传递=sender;
      eq(f.fire(a),timing==='before','zero-created retries; created fault keeps committed cadence');
      if(timing==='after'){f.tick(3);check(f.fire(a),'next paid cadence remains usable');}
      eq(a.item.value.shot,paid+(kind==='ray'?2:1),'retry never reapplies previous cost');
    }
    {
      const f=xl2Fixture(),a=f.actor(),commit=a.ref.gunBinding.commitShot,fault=Error('commit presentation');
      a.ref.gunBinding.commitShot=(...args)=>{commit(...args);throw fault;};
      assert.throws(()=>f.fire(a),error=>error===fault);assertions++;
      eq([a.item.value.shot,a.ref.heat],[1,0.05],'created/payment/commit stay exactly once despite presentation fault');
      a.ref.gunBinding.commitShot=commit;check(!f.fire(a),'commit fault is not a free immediate retry');f.tick(3);check(f.fire(a),'commit fault releases busy for next cadence');
    }
    {
      const {f,a}=a24Fixture(),prepare=a.ref.gunBinding.prepareShot;
      a.ref.gunBinding.prepareShot=(...args)=>{const shot=prepare(...args);shot.perRound=true;return shot;};
      const fault=Error('partial per-round');f.r.子弹区域shoot传递=(prop,receipt)=>{receipt.rounds=2;throw fault;};
      assert.throws(()=>f.fire(a),error=>error===fault);assertions++;
      eq(a.item.value.shot,2,'existing perRound contract pays exactly the two observed creations');
      check(!f.fire(a),'partial creation cannot replay the transaction in the same frame');
    }
    {
      const f=xl2Fixture(),a=f.actor(),sender=f.r.子弹区域shoot传递,fault=Error('ordinary sender');
      a.props.子弹种类='普通子弹';f.r.子弹区域shoot传递=()=>{throw fault;};
      assert.throws(()=>f.fire(a),error=>error===fault);assertions++;
      eq(a.item.value.shot,1,'ordinary pre-debit contract retained, no invented compensation');
      f.r.子弹区域shoot传递=sender;check(f.fire(a),'ordinary error no longer strands its cadence lane');
    }
    {
      const f=xl2Fixture(),a=f.actor(),sender=f.r.子弹区域shoot传递,fault=Error('explicit shoot context');
      const context={params:f.c.ShootCore.primaryParams,weaponType:a.slot,fireMethodName:a.slot+'射击',man:a.u.man,interval:100};
      f.r.子弹区域shoot传递=()=>{throw fault;};
      assert.throws(()=>f.c.ShootCore.continuousShootAs(a.u,context,100,true),error=>error===fault);assertions++;
      f.r.子弹区域shoot传递=sender;check(f.c.ShootCore.continuousShootAs(a.u,context,100,true),'explicit-context lane recovers from zero-created failure');
    }
    {
      const f=xl2Fixture(),a=f.actor(),fault=Error('pose callback');
      a.u.man.prepareStandardShotPose=()=>{throw fault;};
      assert.throws(()=>f.fire(a),error=>error===fault);assertions++;
      eq([a.item.value.shot,f.shots.length],[0,0],'pose fault precedes debit and creation');
      delete a.u.man.prepareStandardShotPose;check(f.fire(a),'pose callback also releases the claimed lane');
    }
  });
  test('XPML actual skill caller interprets bool as resource/CD acceptance, not projectile count',()=>{
    const file='scripts/逻辑/单位函数/单位函数_fs_aka_玩家模板迁移.as';
    const src=source(file).replace('_root.主角函数.释放主动战技 = function(', 'release541=function(');
    const body=eraseTypes(functionBody(src,'release541'));
    for(const created of [true,false]){
      const f=xpmlFixture(),a=f.actor();
      a.u.主动战技.长枪.战技函数=f.r.主动战技函数.长枪.制导火箭;
      f.rt.setPackage('org.flashNight.arki.unit.Action.Skill.ContextControlService',{
        resolve:(u,mode)=>u.主动战技[mode],isCurrent:(u,skill,mode)=>u.主动战技[mode]===skill});
      vm.runInContext('var release541='+body,f.c,{filename:file});
      let events=0;a.u.dispatcher.subscribe('WeaponSkill',()=>events++);
      if(!created)f.r.子弹区域shoot传递=()=>null;
      check(f.c.release541.call(a.u),'actual upper entry consumes accepted transaction');
      eq(events,1,'exact one shared WeaponSkill event for cost acceptance');
      eq(a.ref.lastSalvoReceipt.emittedRounds,created?1:0,'independent actual emission receipt');
      if(created)check(!f.c.release541.call(a.u),'active cast rejects second acceptance');
      else {f.wheel.addGameFrameTask=()=>null;check(!f.c.release541.call(a.u),'precommit denial returns false');}
      eq(events,1,'rejected call consumes no shared event');capture(f,'candidate');
    }
  });
  test('XL2 repeated init is idempotent and an old binding cannot dispose/commit successor',()=>{
    const d=xl2Duplicate();eq([d.endpointRetained,d.subscriptions,d.lifecycleGrowth],[true,2,0],'same installed binding preserved');
    const f=xl2Fixture(),a=f.actor({ray:true});f.fire(a);
    const cleanup=a.ref.生命周期函数列表.at(-1),endpoint=a.ref.projectedMuzzle,binding=a.ref.gunBinding;
    const pending=f.c.Sam4Xl2Controller.prepareShot(a.ref,a.muzzle,a.props);
    f.c.GunLifecycleBinding.begin(a.ref);f.c.Sam4Xl2Controller.init(a.ref,{hasDeathRay:true});
    check(!endpoint._parent,'old endpoint removed during explicit reinstallation');
    check(!binding.active&&f.c.GunLifecycleBinding.isLive(a.ref.gunBinding),'successor binding not accidentally retired');
    cleanup.动作(cleanup.额外参数);check(f.c.Sam4Xl2Controller.owns(a.ref),'old destructor inert');
    const before=[a.ref.heat,a.ref.rayHot,f.sounds.length];f.c.Sam4Xl2Controller.commitShot(a.ref,pending);
    eq([a.ref.heat,a.ref.rayHot,f.sounds.length],before,'old attempted shot cannot commit in successor');capture(f,'candidate');
  });
  test('XL2 commit is exact once, both forms/three slots keep defaults and denial untouched',()=>{
    for(const slot of ['长枪','手枪','手枪2'])for(const ray of [false,true]){
      const f=xl2Fixture(),a=f.actor({slot,mode:slot==='长枪'?'长枪':'双枪',ray});
      const prepared=f.c.Sam4Xl2Controller.prepareShot(a.ref,a.muzzle,a.props);
      f.c.Sam4Xl2Controller.commitShot(a.ref,prepared);
      const state=[a.ref.heat,a.ref.nearUpperNext,a.ref.poseStep,f.sounds.length];
      f.c.Sam4Xl2Controller.commitShot(a.ref,prepared);eq([a.ref.heat,a.ref.nearUpperNext,a.ref.poseStep,f.sounds.length],state,'same receipt cannot replay effects');
      eq(a.u[slot+'属性'].interval,100,'mode-specific cadence does not overwrite the shared pulse interval');
    }
  });
  test('A24 standard Core commits all three slots with exact 0/3/5/8/12, never wraps sender/fire',()=>{
    for(const slot of ['长枪','手枪','手枪2'])for(const value of [0,3,5,8,12]){
      const {f,a,fire}=a24Fixture(undefined,slot),send=f.r.子弹区域shoot传递;
      a.props.斩杀=value;check(a.u[slot+'射击']===fire,'no per-slot function replacement');
      check(f.fire(a),'real ShootCore/WeaponFireCore emission');
      eq([a.item.value.shot,f.shots.length,f.shots[0].prop.斩杀],[1,1,value],'exact inherited payload');
      eq([f.shots[0].prop.sam4PierceLimit,typeof f.shots[0].prop.命中前伤害参数函数],[6,'function'],'current pierce contract retained');
      check(f.r.子弹区域shoot传递===send,'global sender never replaced');
      f.c.Sam4PierceDetonate.disposeDevastator(a.ref);check(a.u[slot+'射击']===fire,'retirement has no fire restoration');capture(f,'candidate');
    }
  });
  test('A24 zero creation/reentrant preparation and stale receipt never commit pose/ammo',()=>{
    for(const slot of ['长枪','手枪','手枪2']){
      const {f,a}=a24Fixture(undefined,slot);f.setCreated(false);
      check(!f.fire(a),'creation receipt rejects');eq([a.item.value.shot,a.ref.kickUntil],[0,0],'no speculative ammo/pose commit');
      f.setCreated(true);check(f.fire(a),'same-frame retry accepted');eq(a.item.value.shot,1,'retry commits one round');
      const old=a.ref.devastatorBinding,pending=old.prepareShot(a.ref,a.muzzle,a.props),cleanup=a.ref.生命周期函数列表.at(-1);
      f.c.GunLifecycleBinding.begin(a.ref);f.c.Sam4PierceDetonate.initDevastator(a.ref,{pierceLimit:6});
      cleanup.动作(cleanup.额外参数);check(f.c.GunLifecycleBinding.isLive(a.ref.gunBinding),'old cleanup keeps successor');
      old.commitShot(a.ref,pending);eq(a.ref.kickUntil,0,'old receipt cannot animate new installation');
    }
  });
  test('A24 historical preservation sample and current author-policy behavior remain distinct',()=>{
    const file=P+D+'Sam4PierceDetonate.as';
    if(!process.argv.includes('--candidate-only')){
      // This exact-form observation belongs only to two immutable R0-R6 versions.
      // Current methods may evolve; their target/budget/damage relationships run below.
      const frozen=source(file,FROZEN),historicalCandidate=source(file,R0_R6_CANDIDATE);
      const normalize=text=>text.replace(/\b(?:public|private)\s+static\s+function\s+(\w+)\s*\(/g,(_,name)=>'\n'+name+'=function(');
      for(const method of ['attachToProps','bindFlight','canPierceTarget','canSbcPierceTarget','beforeHit','handleHit','triggerVanish'])
        eq(functionBody(normalize(historicalCandidate),method),functionBody(normalize(frozen),method),'historical R0-R6 sample preserved '+method+' from its freeze');
    }
    const {f,a}=a24Fixture(),C=f.c.Sam4PierceDetonate;
    function target(hp,resist={},extra={}){return {hp:hp,hp_min:hp,hp满血值:hp,兵种:'敌人',魔法抗性:resist,...extra};}
    function verifyPolicy(label){
      // Author-owned static INPUTS, not method outputs or permanent 6/1.5/21000 goldens.
      // The shot power 100 and requested limit 99 are explicit diagnostic inputs.
      const policy={max:C.MAX_PIERCE,multiplier:C.PIERCE_POWER_MULTIPLIER,
        normal:C.NORMAL_BASE_HP_LIMIT,elite:C.DEVASTATOR_BASE_POWER*C.ELITE_POWER_MULTIPLIER};
      for(const [t,expected] of [[target(policy.normal-1),true],[target(policy.normal),false],
        [target(1,{巨体:1}),false],[target(policy.elite,{精英:1}),true],[target(policy.elite+1,{精英:1}),false],
        [target(1,{}, {兵种:'主角-男',名字:'Pig'}),false],
        [target(1000000,{首领:1,巨体:1},{__mercArenaOpponent:true}),true]])
        eq(C.canPierceTarget(t),expected,label+' target eligibility and exact boundaries');
      const bullet={子弹种类:'毁灭者穿刺榴弹',子弹威力:100};C.attachToProps(bullet,99,0,1);C.bindFlight(bullet);
      eq(bullet.sam4PierceLimit,Math.min(99,policy.max),label+' requested budget respects current cap');
      eq(C.beforeHit(bullet,target(policy.normal-1)).子弹威力,100*policy.multiplier,label+' pierceable direct hit uses current multiplier');
      eq(C.beforeHit(bullet,target(100,{}, {__mercArenaOpponent:true})).子弹威力,100,label+' arena keeps 1x');
      eq(C.beforeHit(bullet,target(policy.normal)).子弹威力,100,label+' blocked target keeps 1x');
      return policy;
    }
    const currentPolicy=verifyPolicy('current');
    eq(a.ref.pierceLimit,Math.min(6,currentPolicy.max),'explicit initialization request 6 respects current cap');
    // Positive control: legitimate policy edits and a local-variable rename retain the oracle.
    Object.assign(C,{MAX_PIERCE:9,PIERCE_POWER_MULTIPLIER:1.75,NORMAL_BASE_HP_LIMIT:32000,
      DEVASTATOR_BASE_POWER:3600,ELITE_POWER_MULTIPLIER:2.5});
    const original=C.attachToProps.toString(),renamed=original.replace(/\bbasePower\b/g,'diagnosticPayloadPower');
    check(renamed!==original,'legal implementation-form control changes the actual method body');
    C.attachToProps=vm.runInContext('('+renamed+')',f.c,{filename:'positive-control:A24-local-variable-rename'});
    const authoredPolicy=verifyPolicy('authored variant');
    mutateMethod(f,'Sam4PierceDetonate','attachToProps','if (isDevastator && limit > MAX_PIERCE) limit = MAX_PIERCE;','');
    const negative=killed('remove A24 current-policy budget cap',()=>{
      const bullet={子弹种类:'毁灭者穿刺榴弹',子弹威力:100};C.attachToProps(bullet,99,0,1);
      assert.equal(bullet.sam4PierceLimit,Math.min(99,authoredPolicy.max),'over-budget request must remain bounded by the authored input');
    });
    capture(f,'candidate');
    return {historicalSample:process.argv.includes('--candidate-only')?null:{freeze:FROZEN,candidate:R0_R6_CANDIDATE},
      currentPolicy,authoredPolicy,formControl:'in-process local-variable rename',negative};
  });
  test('A24 recoil freezes on pause and ordinary payload keeps generic fire authority',()=>{
    const {f,a}=a24Fixture();f.fire(a);eq(a.gun.动画._currentframe,2,'accepted shot recoils');
    f.r.暂停=true;f.tick(90);f.c.Sam4PierceDetonate.tickDevastator(a.ref);eq(a.gun.动画._currentframe,2,'effective frame pause preserves recoil');
    f.r.暂停=false;f.tick(2);f.c.Sam4PierceDetonate.tickDevastator(a.ref);eq(a.gun.动画._currentframe,1,'two effective frames retire recoil');
    a.props.子弹种类='普通子弹';a.props.斩杀=3;f.tick(1);check(f.fire(a),'non-A24 remains normal shot');
    const prop=f.shots.at(-1).prop;eq([prop.斩杀,prop.sam4PierceLimit],[3,undefined],'non-target is not decorated');
  });
  // Existing independent data/initializer/shield/execute oracles remain active.
  test('actual data -> dressup -> three-slot traits -> BulletInitializer/execute/shield regression',()=>{runA24();});
  test('deliberate production-method mutations are killed by independent transaction oracles',()=>{
    const results=[];
    {
      const f=xpmlFixture(),a=f.actor();check(f.fire(a.u),'mutation control has an active cast');
      const cast=a.ref.salvo;
      mutateMethod(f,'Sam4Xpml21Controller','init',
        'if (ref.xpmlInstalled === true && ref.xpmlBinding === ref.gunBinding) return;','');
      f.c.Sam4Xpml21Controller.init(a.ref,{guidedUpgrade:true});
      results.push(killed('remove XPML same-binding init guard',()=>assert.equal(a.ref.salvo,cast,'same-binding cast identity must survive')));
    }
    {
      const f=xl2Fixture(),a=f.actor();
      mutateMethod(f,'Sam4Xl2Controller','commitShot',' || shot.committed === true','');
      const shot=f.c.Sam4Xl2Controller.prepareShot(a.ref,a.muzzle,a.props);
      f.c.Sam4Xl2Controller.commitShot(a.ref,shot);const state=[a.ref.heat,a.ref.nearUpperNext];
      f.c.Sam4Xl2Controller.commitShot(a.ref,shot);
      results.push(killed('remove XL2 exact-once receipt guard',()=>assert.deepEqual([a.ref.heat,a.ref.nearUpperNext],state,'one receipt must produce one heat/pose commit')));
    }
    {
      const {f,a}=a24Fixture();
      mutateMethod(f,'Sam4PierceDetonate','initDevastator','prepareDevastator, commitDevastator','prepareDevastator, null');
      f.c.Sam4PierceDetonate.disposeDevastator(a.ref);f.c.GunLifecycleBinding.begin(a.ref);
      f.c.Sam4PierceDetonate.initDevastator(a.ref,{pierceLimit:6});f.setCreated(false);
      const accepted=f.fire(a);
      results.push(killed('disconnect A24 standard commit receipt',()=>assert.deepEqual([accepted,a.item.value.shot,f.shots.length],[false,0,0],'zero created bullets must reject without ammo')));
    }
    {
      const swap=xpmlInventoryIncarnation(undefined,f=>mutateMethod(f,'Sam4Xpml21Controller','sameActor',
        'return unit._parent != undefined','return true || unit._parent != undefined'));
      results.push(killed('remove XPML actor-incarnation payment guard',()=>assert.deepEqual([swap.mp,swap.uiWrites],[91,0],'old resource callback must not debit or refresh successor')));
    }
    {
      const f=xl2Fixture(),a=f.actor(),send=f.r.子弹区域shoot传递;
      mutateMethod(f,'WeaponFireCore','rethrowAfterCadence',
        'ShootCore.finishCadence(owner, cadence, accepted);','');
      f.r.子弹区域shoot传递=(...args)=>{send(...args);throw Error('after creation');};
      try{f.fire(a);}catch(error){}
      f.r.子弹区域shoot传递=send;
      results.push(killed('remove partial-creation cadence commit',()=>assert.equal(f.fire(a),false,'already-paid partial creation must retain its cadence')));
    }
    return results;
  });
}
function main(){
  if(!process.argv.includes('--candidate-only'))historical();
  candidates();
  const outputIndex=process.argv.indexOf('--output');
  const out=outputIndex>=0?path.resolve(ROOT,process.argv[outputIndex+1]):path.join(ROOT,'tmp/issue541-transactions');
  fs.mkdirSync(out,{recursive:true});
  const report={schema:'cfn541-transactions.v1',frozen:FROZEN,anchors:{merge:MERGE,restoreStart:RESTORE_START,restore:RESTORE,r0r6Candidate:R0_R6_CANDIDATE},
    mode:process.argv.includes('--candidate-only')?'candidate-only':'historical-and-candidate',node:process.version,
    runner:{path:path.relative(ROOT,__filename),sha256:crypto.createHash('sha256').update(fs.readFileSync(__filename)).digest('hex')},
    evidenceKind:'production method-body execution with explicit host ports',nativeExecuted:false,
    assertions,groups:rows.length,rows,inputs:Object.fromEntries(inputs),
    nativePending:['AVM1 same-path MC rebinding','pose/muzzle animation sequence','eight-weapon live audio','CS6 publication and native timing']};
  fs.writeFileSync(path.join(out,'summary.json'),JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify({assertions,groups:rows.length,nativeExecuted:false,output:path.join(out,'summary.json')}));
}
if(require.main===module)main();
module.exports={historical,candidates};
