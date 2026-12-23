'use strict';
// #541: executes historical and candidate production AS2 bodies. Flash Sound,
// MovieClip and host calls remain declared ports; no AVM1/native/audio PASS.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {runtime, P, FIXED_STAGE_PARAMS} = require('../tests/issue462-sbc.cjs');
const {ROOT} = require('../issue462/as2-runtime.cjs');
const FORMAL = '93a94c570c62e90c83c56c76a77727ea154ef7c7';
const RESTORE = '91138f409eb14ba09890f13b76e4c67297dc4345';
const RESTORE_FIRST_FRAME = '97abd7f3f5e96d49eb0485c3469dc61ae9096ddb';
const BASELINE = '18750bf6eb399d6aa5d4b982e82d984c2e31c8ec';
const candidateOnly = process.argv.includes('--candidate-only');
const mode = candidateOnly ? 'candidate-only' : 'full-history';
let assertions = 0;
const observations = [];
function eq(actual, expected, label) { assert.deepEqual(actual, expected, label); assertions++; }
function ok(value, label) { assert.ok(value, label); assertions++; }
function near(actual, expected, label) { ok(Math.abs(actual - expected) < 1e-7, label + ': ' + actual + '/' + expected); }
function test(name, fn) { fn(); observations.push({name,status:'PASS'}); console.log('PASS ' + name); }
function skipHistory(name) {
  observations.push({name,status:'SKIPPED_HISTORY',reason:'--candidate-only does not require historical Git objects'});
  console.log('SKIPPED_HISTORY ' + name);
}
function f(sourceRef, transform) {
  const h = runtime(sourceRef, transform);
  if (sourceRef) {
    h.load('arki/component/Damage/Sam4SbcDamageManager');
    h.load('arki/bullet/BulletComponent/Lifecycle/Sam4SbcProjectile');
  }
  return h;
}
function gameplay(h) {
  const {c,r,rt,load} = h;
  rt.setPackage('org.flashNight.arki.input.IsolatedInputPolicy',{forbidsLegacyDrivers:()=>false});
  if (!c.PauseManager) load('arki/pause/PauseManager');
  c.PauseManager.install();
  for (const n of ['FireCadenceState','WeaponAmmoRuntime','ShootCore','ShootInitCore','WeaponSpreadRuntime','BorrowedLongGunShot','LongGunSubWeaponCore','ReloadManager','WeaponFireCore']) load('arki/unit/Action/Shoot/'+n);
  for (const n of ['GunLifecycleBinding','EquipmentFireIntent']) load('arki/unit/UnitComponent/Dressup/EquipmentUtil/'+n);
  load('arki/unit/UnitComponent/Dressup/DressupSubscriber');
  load('arki/unit/UnitComponent/Initializer/EventComponent/FireEventComponent');
  load('arki/render/WorkerProjectionPolicy'); load('arki/render/RayVisualBridge');
  c.ItemUtil={}; c.TargetCacheManager={findHero:()=>r.gameworld[r.控制目标]};
  load('arki/unit/UnitComponent/Dressup/EquipmentUtil/Sam4SbcCannonTest');
  const t=c.Sam4SbcCannonTest;
  t.passed=t.failed=0;t.serial=0;t.sounds=[];
  r.玩家信息界面={玩家必要信息界面:{}};
  r.子弹区域shoot传递=t.captureProjectile;
  c.ItemUtil.singleContain=t.availableStock;c.ItemUtil.singleSubmit=t.spendStock;c.ItemUtil.getTotal=t.countStock;
  c.ShootCore._lastShotTimes={};
  return t;
}
function localVoice(h, looping=false) {
  const owner=h.shooter;
  const v=new h.c.Sam4SbcSoundVoice(owner,looping?'Sam4CannonRollLoop':'Sam4CannonChargeFull',looping,looping?0.62:1);
  ok(v.isAvailable(),'declared Sound port has the expected linkage');
  ok(v.start(),'voice starts');
  return {v, native:h.nativeSounds[h.nativeSounds.length-1]};
}
function contacts(sourceRef, installLegacy) {
  const h=f(sourceRef), b=h.projectile(2), target=h.target();
  if (installLegacy) {
    h.rt.load('scripts/类定义/CfxSbcPatch.as');
    h.rt.load('scripts/类定义/CfxSbcDiag.as');
    h.c._global.org=h.c.org;
    h.c.CfxSbcDiag.live=false;
    // Rendering has a separate native gate. Only the native drawing allocation
    // boundary is disabled; real arm, step, hit, ledger and BQP bodies execute.
    h.c.CfxSbcPatch.bindFire=function(){};
    h.c.CfxSbcPatch.arm(b,b,h.shooter);
  }
  h.settle(b,target);const first=100000-target.hp;
  h.settle(b,target);const second=100000-target.hp-first;
  return {first,second,hits:target.hits,formalLedger:b.__sam4Sbc.hits,
    legacyLedger:b.__cfxSbc?b.__cfxSbc.hits:null,
    delayedBonus:installLegacy?Array.from(h.c.CfxSbcPatch.bonusQueue,x=>x.power):[]};
}

function run() {
if (candidateOnly) {
  skipHistory('Historical #462, restoration and frozen source-method contact comparisons');
  test('Candidate production contact input settles once without a historical checkout',()=>{
    const row={label:'candidate',commit:'working-tree',...contacts(null,false)};
    eq(row.first,1800,'candidate first contact composite amount');
    eq(row.second,0,'candidate duplicate contact is rejected');
    eq(row.hits,1,'candidate publishes one event');
    observations.push({candidateContact:row,history:'SKIPPED_HISTORY'});
  });
} else test('Historical #462, both restoration commits, frozen baseline and candidate execute the same contact input',()=>{
  const rows=[];
  for(const [label,ref,legacy] of [
    ['formal-462',FORMAL,false],['restoration',RESTORE,true],
    ['restoration-first-frame',RESTORE_FIRST_FRAME,true],['frozen-baseline-dual',BASELINE,true],
    ['candidate',null,false]]) {
    const row={label,commit:ref||'working-tree',...contacts(ref,legacy)};rows.push(row);
    eq(row.first,1800,label+' first contact composite amount');
    eq(row.second,legacy?1800:0,label+' duplicate contact counterexample');
    eq(row.hits,legacy?2:1,label+' event count');
    if(legacy)eq(row.delayedBonus,[600],label+' also queues an extra impact component');
  }
  observations.push({threeWayContactRows:rows,
    scope:'actual arm/onHit/BQP/Calculator methods; rendering port only; not full native boot'});
});

test('Recorded 21/45-frame fixture preserves auto fire and target-specific pierce evolution',()=>{
  const h=f(),t=gameplay(h),u=t.fixture(true,3,0,FIXED_STAGE_PARAMS);
  t.press(u,false);t.ticks(u,44);
  eq([t.shots.length,t.shots[0].samChargeStage,u.长枪.value.shot],[1,3,1],'current frame 45 auto shot');
  t.ticks(u,45);eq([t.shots.length,u.长枪.value.shot],[2,2],'same held press recharges once');
  t.release(u);eq(t.shots.length,2,'release adds no extra stage-one shot');
  const normal=h.target({兵种:'敌人-测试普通',hp_min:20250,魔法抗性:{精英:1},__mercArenaOpponent:false});
  ok(h.c.Sam4PierceDetonate.canSbcPierceTarget(normal,2),'exact elite boundary stays pierceable');
  normal.hp_min++;ok(!h.c.Sam4PierceDetonate.canSbcPierceTarget(normal,2),'one above boundary stays terminal');
  t.closeFixture();
});

test('One owner can stop without silencing another; pause resumes milliseconds as seconds',()=>{
  const h=f(),a=localVoice(h),b=localVoice(h,true);
  a.native.position=375;b.native.position=650;
  const before=a.native.stops;
  a.v.stop();
  eq(a.native.stops,before+1,'real local stop call');
  ok(!a.native.playing&&b.native.playing,'another owner remains live');
  h.r.暂停=true;
  ok(!b.native.playing&&b.v.isPaused(),'PauseManager stops even with no equipment tick');
  near(b.v.getPosition(),650,'paused position captured');
  h.r.暂停=false;
  near(b.native.starts[b.native.starts.length-1].seconds,0.65,'resume unit conversion');
  eq(b.native.starts[b.native.starts.length-1].loops,9999,'local rolling loop resumes');
  a.v.dispose();b.v.dispose();
  eq(h.c.PauseManager._subscribers.length,0,'voice-only pause subscriptions retire');
});

test('Old completion/unload, same-name replacement and missing linkage are fail-closed',()=>{
  const h=f(),a=localVoice(h),lateComplete=a.native.onSoundComplete,oldAnchor=a.native.anchor;
  a.v.stop();a.v.start();lateComplete();
  ok(a.v.isActive()&&a.native.playing,'old completion cannot stop restarted generation');
  const replacement=h.shooter.createEmptyMovieClip(oldAnchor._name,oldAnchor.depth);
  replacement.__sam4SbcVoiceIdentity={};
  a.v.dispose();
  eq(h.shooter[replacement._name],replacement,'stale voice cannot remove same-path replacement');
  const badOwner=h.shooter.createEmptyMovieClip('missingAudioOwner',50);badOwner.rejectAudioAnchor=true;
  const missing=new h.c.Sam4SbcSoundVoice(badOwner,'Sam4CannonChargeFull',false,1);
  ok(!missing.start()&&missing.getFailure().startsWith('missing_anchor_linkage'),'missing symbol produces explicit blocker');
  missing.dispose();
  const b=localVoice(h,true);
  h.r.gameworld.__stageReturnWorldIdentity={};h.r.暂停=true;
  ok(!b.v.isActive()&&!b.native.playing,'late pause event cannot resume retired world');
  eq(h.c.PauseManager._subscribers.length,0,'failure and stale world leave no subscription');
});

test('Controller cancellation, refused/throwing shot and pose rebuild keep one audio owner',()=>{
  const h=f(),t=gameplay(h),u=t.fixture(true,4,0,{__rejectFirst:true});
  t.press(u,true);t.ticks(u,10);
  const first=h.nativeSounds[0],originalAnchor=first.anchor;
  eq(first.starts.length,1,'start once');
  t.pose(u);u.dispatcher.publish('长枪_引用',u);
  eq([h.nativeSounds.length,first.anchor],[1,originalAnchor],'upper-body rebuild keeps stable unit audio owner');
  t.ticks(u,34);eq(t.shots.length,0,'rejected auto shot has not committed');
  ok(!first.playing,'parked payload stops charge immediately');
  t.ticks(u,1);eq([t.shots.length,u.长枪.value.shot],[1,1],'retry commits once');
  t.release(u);t.closeFixture();
  const victim=t.fixture(true,4,0,{});t.press(victim,false);
  const voice=h.nativeSounds[h.nativeSounds.length-1];
  h.r.暂停=true;
  ok(!voice.playing,'pause cancels active charge without waiting for equipment loop');
  h.r.暂停=false;
  eq(t.shots.length,0,'pause is not release firing');
  t.closeFixture();
  const exploding=t.fixture(true,4,0,{});
  const control=exploding.__sam4SbcCannon;
  t.press(exploding,false);t.ticks(exploding,5);
  control.oldAttack=function(){throw Error('injected fire boundary');};
  exploding.攻击=function(){if(control.committing)throw Error('injected fire boundary');return control.oldAttack();};
  exploding.动作A=false;
  assert.throws(()=>control.tick(),/injected fire boundary/);assertions++;
  eq([control.gesture,control.pendingShot,control.committing],[null,null,false],'exception cancels owned payload');
  ok(!h.nativeSounds[h.nativeSounds.length-1].playing,'exception stops voice');
  t.closeFixture();
});

test('Landing loop pauses on stage hold and terminates before map/lifetime removal',()=>{
  const h=f(),b=h.projectile(3),state=b.__sam4Sbc;
  h.tick(b,15);
  eq(h.nativeSounds.length,1,'one landing loop voice');
  const native=h.nativeSounds[0];ok(native.playing,'roll starts');
  h.r.gameworld.__stageIntroExecutionHeld=true;b.onEnterFrame();
  ok(!native.playing,'intro hold stops audio as well as movement');
  h.r.gameworld.__stageIntroExecutionHeld=false;h.r.server.gameFrame++;b.onEnterFrame();
  ok(native.playing,'intro release resumes owned voice');
  h.c.Sam4SbcProjectile.detonate(b);
  ok(!native.playing&&state.rollVoice===null,'detonation stops loop before disappear frame');
  const late=h.projectile(2);h.tick(late,15);const second=h.nativeSounds[1];
  late.removeMovieClip();late.removeMovieClip();
  eq(late.removals,1,'duplicate removal remains idempotent');ok(!second.playing,'external safe removal stops loop');
});

test('Asynchronous native audio fixture executes against the declared Sound port',()=>{
  const h=f(),t=gameplay(h);
  ok(t.beginNativeAudioProbe(h.shooter),'native probe starts when both linkages resolve');
  for(let frame=0;frame<18;frame++){
    for(const sound of h.nativeSounds)if(sound.playing)sound.position=(sound.position+1000/30)%sound.duration;
    t.nativeAudioProbe.driver.onEnterFrame();
  }
  eq(t.nativeAudioProbe,null,'native probe owns and retires its driver');
  ok(h.rt.logs.some(line=>/SBC541_NATIVE_AUDIO: 7\/7 passed, 0 failed/.test(line)),'same fixture has a real result protocol');
  ok(h.nativeSounds.every(sound=>!sound.playing),'fixture cleanup stops both voices');
  observations.push({nativeFixtureSourceReplay:'PASS',actualAVM1Execution:'NOT_RUN'});
});

test('Native library runner loads the named artifact and closes both owner cases',()=>{
  const h=f(),t=gameplay(h),originalWorld=h.r.gameworld,loads=[];
  let complete=0,loadListener,loadHost;
  h.r.sbc541AudioComplete=()=>complete++;
  h.c.MovieClipLoader=function(){
    this.addListener=listener=>{loadListener=listener;};
    this.removeListener=()=>{};
    this.loadClip=(url,host)=>{
      loads.push(url);loadHost=host;
      const attach=host.attachMovie;
      host.attachMovie=function(id,name,depth){
        if(id==='SBC穿刺铀制炮弹')return this.createEmptyMovieClip(name,depth);
        return attach.call(this,id,name,depth);
      };
      return true;
    };
  };
  h.load('arki/audio/test/Sam4SbcAudioNativeTest');
  const suite=h.c.Sam4SbcAudioNativeTest;suite.runAllTests();
  loadListener.onLoadInit(loadHost);
  for(let frame=0;frame<40&&!suite.done;frame++){
    for(const sound of h.nativeSounds)if(sound.playing)sound.position=(sound.position+1000/30)%sound.duration;
    if(t.nativeAudioProbe)t.nativeAudioProbe.driver.onEnterFrame();
  }
  eq(loads,['../flashswf/arts/new/Antigravity专用素材.swf'],'exact production resource URL');
  eq([complete,suite.done,h.r.gameworld],[1,true,originalWorld],'one completion and root identity restored');
  ok(h.rt.logs.some(line=>/Sam4SbcAudioNativeTest: 6\/6 passed, 0 failed/.test(line)),'both native owner cases have terminal receipt');
  ok(h.nativeSounds.every(sound=>!sound.playing),'runner closes all native voices');
});

if (candidateOnly) skipHistory('Legacy solveHolster/applyMatrix source-method oracle');
test(candidateOnly ? 'Known author back-matrix fixture writes only at placement/pose edges' :
    'Back matrix matches legacy source but writes only at placement/pose edges',()=>{
  const h=f(),t=gameplay(h),u=t.fixture(true,4,0,{});
  const skin=u.长枪_引用;u.长枪.value.dressup='枪-长枪-Antigravity-SBC大炮';
  u.man._height=160;u._height=200;skin._width=336.5;
  if (!candidateOnly) {
    skin._parent._rotation=21;skin._parent._xscale=73;skin._parent._yscale=-73;
  }
  skin._x=3;skin._y=-2;skin._rotation=11;skin._xscale=skin._yscale=100;
  const original=[skin._x,skin._y,skin._rotation,skin._xscale,skin._yscale];
  // Independent authored fixture: 160px body, 336.5px artwork, identity parent.
  // These constants encode the signed author dimensions, not a call to the candidate solver.
  let expected={_x:-20.944,_y:-86.304,_rotation:-91.1,
    _xscale:23.084695393759286,_yscale:-23.084695393759286};
  if (!candidateOnly) {
    const old=f(BASELINE);old.rt.load('scripts/类定义/CfxSbcPatch.as');old.c._global.org=old.c.org;old.c.CfxSbcPatch.diag=function(){};
    const predicted=old.c.CfxSbcPatch.solveHolster(u,skin);
    expected=h.shooter.createEmptyMovieClip('expected',88);
    old.c.CfxSbcPatch.applyMatrix(expected,predicted);
  }
  let probes=0;const local=skin._parent.localToGlobal;
  skin._parent.localToGlobal=function(p){probes++;return local.call(this,p);};
  u.状态='空手站立';u.攻击模式='空手';u.__sam4SbcCannon.tick();
  for(const field of ['_x','_y','_rotation','_xscale','_yscale'])near(skin[field],expected[field],'author projection '+field);
  eq(probes,3,'one three-point solve');
  for(let i=0;i<20;i++)u.__sam4SbcCannon.tick();
  eq(probes,3,'stable pose does not recompute or scan');
  u.状态='长枪站立';u.攻击模式='长枪';u.__sam4SbcCannon.tick();
  eq([skin._x,skin._y,skin._rotation,skin._xscale,skin._yscale],original,'held transform restored');
  u.状态='空手站立';u.攻击模式='空手';u.__sam4SbcCannon.tick();
  const newer={};skin.__dressupPlacementIdentity=newer;skin._x=999;
  u.__sam4SbcCannon.dispose();eq(skin._x,999,'old owner does not restore successor placement');
  t.closeFixture();
});

function killed(name,replace,oracle) {
  let edits=0;
  const h=f(null,(source,relative)=>{
    if(!relative.endsWith(replace.file))return source;
    ok(source.includes(replace.before),name+' mutation target exists');
    edits++;return source.replace(replace.before,replace.after);
  });
  let caught=false;
  try{oracle(h);}catch(error){if(!(error instanceof assert.AssertionError))throw error;caught=true;}
  ok(edits===1&&caught,name+' mutant killed by independent oracle');
}
test('Independent negative controls kill missing stop, wrong time unit, late callback and ledger mutations',()=>{
  killed('remove native stop',{file:'Sam4SbcSoundVoice.as',before:'if (active) sound.stop();',after:'if (active) {}'},h=>{
    const a=localVoice(h);a.v.stop();eq(a.native.playing,false,'stopped voice must be silent');
  });
  killed('milliseconds passed as seconds',{file:'Sam4SbcSoundVoice.as',before:'sound.start(offset / 1000,',after:'sound.start(offset,'},h=>{
    const a=localVoice(h,true);a.native.position=600;h.r.暂停=true;h.r.暂停=false;near(a.native.starts.at(-1).seconds,0.6,'correct resume offset');
  });
  killed('old completion accepted',{file:'Sam4SbcSoundVoice.as',before:'if (voice.generation !== token || !voice.active) return;',after:'if (!voice.active) return;'},h=>{
    const a=localVoice(h),late=a.native.onSoundComplete;a.v.stop();a.v.start();late();ok(a.v.isActive(),'new generation stays active');
  });
  killed('ledger removed',{file:'Sam4SbcProjectile.as',before:'return state.seen[Dictionary.getStaticUID(target.dispatcher)] !== true;',after:'return true;'},h=>{
    const b=h.projectile(2),target=h.target();h.settle(b,target);h.settle(b,target);eq(target.hp,98200,'repeat contact pays once');
  });
  killed('voice retirement removed',{file:'Sam4SbcProjectile.as',before:'state.rollVoice.dispose();',after:'state.rollVoice.isActive();'},h=>{
    const b=h.projectile(3);h.tick(b,15);const voice=h.nativeSounds[0];h.c.Sam4SbcProjectile.detonate(b);eq(voice.playing,false,'terminal stops rolling voice');
  });
  killed('successor identity ignored',{file:'Sam4SbcCannonController.as',before:'holsterSkin.__dressupPlacementIdentity === holsterIdentity',after:'true'},h=>{
    const t=gameplay(h),u=t.fixture(true,4,0,{}),skin=u.长枪_引用;
    u.长枪.value.dressup='枪-长枪-Antigravity-SBC大炮';u.man._height=160;skin._width=336.5;
    u.状态='空手站立';u.攻击模式='空手';u.__sam4SbcCannon.tick();
    skin.__dressupPlacementIdentity={};skin._x=999;u.__sam4SbcCannon.dispose();eq(skin._x,999,'successor matrix survives');
  });
});

const files=[
  P+'arki/audio/Sam4SbcSoundVoice.as',
  P+'arki/unit/UnitComponent/Dressup/EquipmentUtil/Sam4SbcCannonController.as',
  P+'arki/bullet/BulletComponent/Lifecycle/Sam4SbcProjectile.as',
  P+'arki/component/Damage/Sam4SbcDamageManager.as',
  P+'arki/unit/UnitComponent/Dressup/EquipmentUtil/Sam4SbcCannonTest.as',
  P+'arki/audio/test/Sam4SbcAudioNativeTest.as'
];
for(const relative of files){
  const b=fs.readFileSync(path.join(ROOT,relative));
  ok(b.subarray(0,3).equals(Buffer.from([239,187,191]))&&!b.subarray(3,6).equals(Buffer.from([239,187,191])),'single BOM '+relative);
}
console.log(JSON.stringify({suite:'issue541-sbc',mode,
  history:{status:candidateOnly?'SKIPPED_HISTORY':'EXECUTED',
    reason:candidateOnly?'explicit shallow-checkout mode; historical comparisons require full-history run':null},
  assertions,observations,
  inputs:files.concat([
    P+'arki/render/Sam4SbcFlameVisual.as',
    P+'arki/unit/UnitComponent/Dressup/EquipmentUtil/Sam4PierceDetonate.as',
    'scripts/run-sam4-sbc-audio-tests.ps1',
    'scripts/test-runners/sam4-sbc-audio/TestLoader.as.template',
    'tools/issue541/test-sbc.cjs',
    'tools/tests/issue462-sbc.cjs',
    'tools/issue462/as2-runtime.cjs',
    'data/items/武器_长枪_发射器.xml'
  ]).map(relative=>{const bytes=fs.readFileSync(path.join(ROOT,relative));return {
    path:relative,bytes:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex')};}),
  evidence:'production AS2 source bodies plus declared native API ports',
  native:{cs6:'NOT_RUN',avm1:'NOT_RUN',audioLinkage:'NOT_RUN',audioListening:'NOT_RUN',posePixels:'NOT_RUN',frameTiming:'NOT_RUN'},
  retainedEvolution:['7dec25f1acabc77ae7a2dad04075d83f9700a5bf','4fcea2e739deea510c0b1e81f1af8c3dae597ec5']},null,2));
}
if (require.main===module) run();
module.exports={gameplay,localVoice,run};
