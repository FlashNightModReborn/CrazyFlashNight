'use strict';
// R7.1 executes the real XML descriptor, intent/context selection, player release,
// WeaponSkillInputService and ManualCooldownService. Flash display, inventory,
// projectile creation and native timer delivery are explicitly declared ports.
// This is neither an AVM1 emulator nor a native cooldown/audio acceptance.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const vm = require('node:vm');
const crypto = require('node:crypto');
const {fixture: xpmlFixture} = require('../tests/issue462-xpml-a24.cjs');
const {fixture: shootFixture} = require('../tests/issue462-xl2.cjs');
const {ROOT} = require('../issue462/as2-runtime.cjs');
const {functionBody, eraseTypes} = require('../cf6-soldier-assets/offline/as2-source');
const PRIOR = '2a1f5239c930559e7883c95ef30dea3ab518cbc0';
const INTEGRATED = 'aa68c9e4764379352f8b111c78094ba16caed4da';
const P = 'scripts/类定义/org/flashNight/';
const PLAYER = 'scripts/逻辑/单位函数/单位函数_fs_aka_玩家模板迁移.as';
const TIMER = 'scripts/通信/通信_fs_帧计时器.as';
const ITEMS = 'data/items/武器_长枪_发射器.xml';
const ITEM = 'XPML21 制导火箭发射器';
const rows = [], mutations = [], inputs = new Map();
let assertions = 0;
function check(value, label) { assert.ok(value, label); assertions++; }
function equal(actual, expected, label) { assert.deepEqual(actual, expected, label); assertions++; }
function test(name, run) { const details = run(); rows.push({name, status:'PASS', details:details || null}); console.log('PASS ' + name); }
function source(file, ref) {
  const bytes = ref ? cp.execFileSync('git', ['show', ref + ':' + file], {cwd:ROOT}) : fs.readFileSync(path.join(ROOT, file));
  inputs.set((ref || 'candidate') + ':' + file, crypto.createHash('sha256').update(bytes).digest('hex'));
  return bytes.toString('utf8').replace(/^\uFEFF/, '');
}
function scalarFields(text) {
  const result = {};
  for (const m of text.matchAll(/<([A-Za-z_][\w-]*)>([^<>]*)<\/\1>/g)) {
    const value = m[2].trim();
    result[m[1]] = /^-?\d+(?:\.\d+)?$/.test(value) ? Number(value) : value === 'true' ? true : value === 'false' ? false : value;
  }
  return result;
}
function realItem(ref) {
  const text = source(ITEMS, ref);
  const item = [...text.matchAll(/<item\b[^>]*>[\s\S]*?<\/item>/g)].map(m => m[0]).find(s => s.includes('<name>' + ITEM + '</name>'));
  assert.ok(item, 'real guided item exists');
  const section = name => { const match = new RegExp('<' + name + '>([\\s\\S]*?)<\\/' + name + '>').exec(item); assert.ok(match, name); return scalarFields(match[1]); };
  return {name:ITEM, data:section('data'), skill:section('skill'), init:section('initParam')};
}
function rootMethod(f, name, ref, transform) {
  const original = source(PLAYER, ref), text = transform ? transform(original,PLAYER) : original;
  const marker = '_root.主角函数.' + name + ' = function(';
  const at = text.indexOf(marker); assert.ok(at >= 0, 'actual root method ' + name);
  const body = eraseTypes(functionBody('r7Callable=function(' + text.slice(at + marker.length), 'r7Callable'));
  return vm.runInContext('(' + body + ')', f.c, {filename:PLAYER + ':' + name});
}
function capture(f, ref) { for (const row of f.rt.sources) inputs.set((ref || 'candidate') + ':' + row.path, row.sha256); }
function inputFixture(ref, options = {}) {
  const f = xpmlFixture(ref,options.transformSource), {c,r} = f, item = realItem(ref);
  if (!ref) { f.load('arki/unit/UnitUtil'); f.load('arki/unit/CombatLoad'); }
  for (const name of ['arki/unit/Action/Huofeng/HuofengRules', 'arki/unit/Action/Huofeng/HuofengInput',
    'arki/unit/Action/Input/UnitActionIntentService', 'arki/unit/Action/Skill/ContextControlService',
    'arki/unit/Action/Skill/ManualCooldownService', 'arki/unit/Action/Skill/WeaponSkillInputService']) f.load(name);
  // Fault matrices are explicit 5-round/0-MP/3000-ms samples. A separate
  // currentContent run follows all present XML values without pinning authors.
  const fixed = !ref && options.currentContent !== true;
  const capacity = fixed ? 5 : Number(item.data.capacity);
  const skillInput = fixed ? {...item.skill,mp:0,hp:0,cd:3000} : item.skill;
  const a = f.actor(capacity, options.remaining === undefined ? capacity : options.remaining);
  a.u.hp满血值=100;a.u.mp满血值=50;
  a.u.长枪.name = item.name;
  a.u.长枪属性.clipname = item.data.clipname;
  Object.assign(a.u.man.子弹属性, {子弹种类:item.data.bullet, 子弹威力:item.data.power, 子弹速度:item.data.velocity,
    霰弹值:item.data.split, 声音:item.data.sound, 发射效果:item.data.muzzle});
  a.u.__cf7InputIdentity = {};
  a.u.__attackModeSwitchSerial = 0;
  a.u.手枪 = {}; a.u.手枪2 = {};
  a.u.man.使用弹匣名称 = item.data.clipname;
  const counts = {events:0, listenerDeliveries:0, ui:0, startCalls:0, starts:0, schedulerCalls:0};
  a.u.man.刷新弹匣数显示 = () => { counts.ui++; };
  // These two are the documented HUD-only lookup ports, not skill authority.
  c.TargetCacheManager = {findHero:() => r.gameworld[r.控制目标]};
  c.ItemUtil.getTotal = () => f.getInventory().packs;
  r.当前玩家总数 = 1; r.技能点数 = 10; r.gameworld.__combatAdmitted = true;
  r.GameInput = {passiveActive:true, gateOpen:true, cancelSerial:1, configInc:1,
    isInputAdmitted() { return this.gateOpen; },
    isCurrentActor(unit) { return r.gameworld[r.控制目标] === unit && unit.__cf7InputIdentity != null; },
    getKeyboardEpoch() { return 1; },
    isInputCurrent(epoch, serial, config) { return this.gateOpen && epoch === 1 && serial === this.cancelSerial && config === this.configInc; }};
  a.u.释放主动战技 = rootMethod(f, '释放主动战技', ref, options.transformSource);
  rootMethod(f, '装载主动战技', ref).call(a.u, skillInput, '长枪', a.u.长枪);
  if(options.currentContent && Number.isFinite(Number(a.u.主动战技.长枪.消耗mp)))
    a.u.mp=Math.max(50,Number(a.u.主动战技.长枪.消耗mp)+1);
  const events = [];
  a.u.dispatcher.subscribe('WeaponSkill', () => { counts.listenerDeliveries++; });
  const publish = a.u.dispatcher.publish;
  a.u.dispatcher.publish = function(name, ...args) {
    if (name === 'WeaponSkill') { counts.events++; events.push(args[0]); }
    return publish.call(this, name, ...args);
  };
  c.ManualCooldownService.resetForTests();
  const cooldownTasks = [];
  c.ManualCooldownService.setSchedulerForTests(fn => { counts.schedulerCalls++; cooldownTasks.push(fn); });
  const start = c.ManualCooldownService.startWithCompletion;
  c.ManualCooldownService.startWithCompletion = function(key, duration, onEnd) {
    counts.startCalls++;
    const accepted = start.call(this, key, duration, onEnd);
    if (accepted) counts.starts++;
    return accepted;
  };
  const update = (down = true) => c.WeaponSkillInputService.updateUnit(a.u, down, true, null, r.帧计时器.当前帧数);
  const snapshot = () => c.ManualCooldownService.getSnapshot(c.ManualCooldownService.WEAPON_SKILL_KEY);
  capture(f, ref);
  return {f,a,item,parameters:{role:fixed?'fixed fault fixture':'actual XML',capacity,mpCost:a.u.主动战技.长枪.消耗mp,cooldownMs:a.u.主动战技.长枪.冷却时间},counts,events,cooldownTasks,update,snapshot,initialMp:a.u.mp};
}
function observeFault(kind, ref, options) {
  const h = inputFixture(ref,options), {f,a,counts} = h;
  const fault = new Error('R7_POST_ACCEPT_' + kind);
  let fired = false;
  const once = next => function(...args) { if (!fired) { fired = true; throw fault; } return next.apply(this, args); };
  if (kind === 'refresh') a.u.man.刷新弹匣数显示 = once(a.u.man.刷新弹匣数显示);
  if (kind === 'stock') f.c.ItemUtil.getTotal = once(f.c.ItemUtil.getTotal);
  if (kind === 'pose') a.u.长枪_引用.动画.gotoAndStop = once(a.u.长枪_引用.动画.gotoAndStop);
  if (kind === 'event') a.u.dispatcher.subscribe('WeaponSkill', once(() => {}));
  let result, error;
  try { result = h.update(); } catch (caught) { error = caught; }
  f.tick(20);
  const receipt = a.ref.lastSalvoReceipt;
  return {kind,source:ref || 'candidate',parameters:h.parameters,ammo:a.u.长枪.value.shot,mpDelta:h.initialMp-a.u.mp,
    emitted:f.shots.length,events:counts.events,listenerDeliveries:counts.listenerDeliveries,starts:counts.starts,startCalls:counts.startCalls,
    schedulerCalls:counts.schedulerCalls,ready:h.snapshot().ready,totalSteps:h.snapshot().totalSteps,
    injected:kind === 'normal' ? false : fired,escaped:error === fault,
    unexpectedError:error && error !== fault ? String(error.stack || error) : null,
    resultReleased:result?.released === true,resourceOutcome:receipt?.resourceOutcome,
    logs:f.rt.logs.filter(x => x.includes('R7_POST_ACCEPT')),h};
}
function compact(value) { const {h,...data} = value; return data; }
function historical(ref, label) {
  test(label + ': actual input and cooldown reproduce all four postaccept faults', () => {
    const results = [];
    for (const kind of ['normal','refresh','stock','pose','event']) {
      const observed = observeFault(kind, ref);
      equal(observed.unexpectedError, null, kind + ': no unrelated adapter failure');
      equal([observed.ammo,observed.mpDelta,observed.emitted], [5,0,5], kind + ': real fixed historical item economy and emissions');
      equal([observed.events,observed.starts,observed.ready], kind === 'normal' ? [1,1,false] : [kind === 'event' ? 1 : 0,0,true], kind + ': true event/cooldown counterexample');
      equal(observed.escaped, kind !== 'normal', kind + ': same injected exception escapes');
      results.push(compact(observed));
    }
    return results;
  });
}
function observeAdjacent(kind, ref, options = {}) {
  const h = inputFixture(ref, {...options,remaining:kind.startsWith('incarnation') ? 1 : 5});
  const {f,a,counts} = h, fault = new Error('R7_ADJACENT_' + kind);
  let fired = false, error, result, successorEvents = 0, successorEffects = 0;
  const nextAttempt = {kind:'weapon',slot:0,reason:'successor'};
  let port = null;
  if (kind === 'effect') a.u.主动战技.长枪.战技函数.冷却效果 = () => { fired = true; throw fault; };
  if (kind === 'duration') port = {getCooldownTime() { fired = true; throw fault; }};
  if (kind === 'renderer-start' || kind === 'renderer-advance') {
    const targetStep = kind === 'renderer-start' ? 0 : 1;
    f.c.ManualCooldownService.bindRenderer(f.c.ManualCooldownService.WEAPON_SKILL_KEY, {
      应用冷却投影(ready,total,current) { if (!ready && current === targetStep && !fired) { fired = true; throw fault; } }
    });
  }
  if (kind.startsWith('incarnation')) {
    f.setInventory(1);
    const submit = f.c.ItemUtil.singleSubmit;
    f.c.ItemUtil.singleSubmit = (...args) => {
      const accepted = submit(...args);
      a.u.version++; a.u.__cf7InputIdentity = {}; a.u.__gunLifecycleBindings = {};
      a.u.dispatcher = new f.c.EventDispatcher();
      a.u.dispatcher.subscribe('WeaponSkill', () => { successorEvents++; });
      a.u.mp = 91;
      if (kind === 'incarnation-held') a.u.__weaponSkillUntilExit = {};
      if (kind === 'incarnation-attempt') a.u.__skillResourceAttempt = nextAttempt;
      a.u.主动战技.长枪.战技函数.冷却效果 = () => { successorEffects++; return null; };
      return accepted;
    };
  }
  try { result = port ? f.c.WeaponSkillInputService.updateUnit(a.u,true,true,port,0) : h.update(); }
  catch (caught) { error = caught; }
  if (kind === 'renderer-advance' && h.cooldownTasks.length) {
    try { h.cooldownTasks.shift()(); } catch (caught) { error = caught; }
  }
  f.tick(20);
  return {kind,source:ref || 'candidate',parameters:h.parameters,ammo:a.u.长枪.value.shot,stock:f.getInventory(),mp:a.u.mp,
    emitted:f.shots.length,events:counts.events,successorEvents,successorEffects,starts:counts.starts,
    startCalls:counts.startCalls,scheduled:h.cooldownTasks.length,snapshot:{...h.snapshot()},
    injected:fired,escaped:error === fault,unexpectedError:error && error !== fault ? String(error.stack || error) : null,
    resultReleased:result?.released === true,refreshMp:result?.refreshMp === true,
    successorAttemptPreserved:a.u.__skillResourceAttempt === nextAttempt,
    resourceOutcome:a.ref.lastSalvoReceipt?.resourceOutcome,
    logs:f.rt.logs.filter(x => x.includes('R7_ADJACENT')),h};
}
function historicalAdjacent(ref,label) {
  test(label + ': adjacent accepted transaction failures and owner alias', () => {
    const results = [];
    for (const kind of ['effect','duration','renderer-start','renderer-advance','incarnation','incarnation-held','incarnation-attempt']) {
      const v = observeAdjacent(kind,ref);
      equal(v.unexpectedError,null,kind + ': no unrelated host-port error');
      equal(v.resourceOutcome,'committed',kind + ': accepted resource receipt');
      if (kind.startsWith('incarnation')) {
        equal([v.stock.submissions,v.stock.packs,v.emitted,v.mp,v.successorEvents],[1,0,0,91,1],kind + ': real accepted old owner does not emit but wrongly notifies successor');
        equal(v.starts,kind === 'incarnation-held' ? 0 : 1,kind + ': successor held state wrongly controls old transaction cooldown');
        if (kind === 'incarnation-attempt') equal(v.successorAttemptPreserved,false,'old finally deletes successor resource attempt');
      } else {
        equal([v.ammo,v.emitted,v.events],[5,5,1],kind + ': accepted economy and notification');
        equal(v.escaped,true,kind + ': injected optional fault escapes');
        equal(v.scheduled,0,kind + ': no future actual cooldown callback');
        equal(v.snapshot.ready,!kind.startsWith('renderer-'),kind + ': ready or stranded authoritative state');
      }
      results.push(compact(v));
    }
    return results;
  });
  test(label + ': mutable atomic flag disguises unknown inventory result as ordinary acceptance',()=>{
    const v=resourceCase('inventory-unknown-atomic',{},ref);
    equal(v.unexpectedError,null,'no unrelated source-adapter failure');
    equal([v.stock.packs,v.receipt.resourceOutcome,v.emitted],[0,'unknown',0],'historical true write then throw has unknown result');
    equal([v.released,v.events,v.starts],[true,1,1],'historical re-read atomic flag invents ordinary acceptance');
    return compact(v);
  });
}
function drainCooldown(h, expectedError) {
  let ticks = 0, errors = 0;
  while (h.cooldownTasks.length) {
    assert.ok(++ticks < 1000,'bounded official cooldown callback queue');
    const callback = h.cooldownTasks.shift();
    try { callback(); }
    catch (error) { if (error !== expectedError) throw error; errors++; }
  }
  return {ticks,errors,ready:h.snapshot().ready,currentStep:h.snapshot().currentStep};
}
function actualCooldownWheel(h, driver) {
  const {f}=h,M=f.c.ManualCooldownService,wheel=f.c.CooldownWheel.createDriven();
  M.setSchedulerForTests(null);
  const text=source(TIMER),marker='_root.帧计时器.添加冷却任务 = function(';
  equal(text.split(marker).length,2,'one actual production cooldown bridge');
  const callable=eraseTypes(functionBody('cooldownBridge=function('+text.slice(text.indexOf(marker)+marker.length),'cooldownBridge'));
  f.r.帧计时器.cooldownWheel=wheel;
  f.r.帧计时器.添加冷却任务=vm.runInContext('('+callable+')',f.c,{filename:TIMER+':添加冷却任务'});
  let frame=-1;
  return {wheel,step(){frame++;if(driver==='tickAt')wheel.tickAt(frame);else wheel.tick();},
    add(delay,callback){f.r.帧计时器.添加冷却任务(delay,callback);}};
}
function observeSharedWheel(phase,driver,options={}) {
  const h=inputFixture(undefined,options),{f}=h,M=f.c.ManualCooldownService,key=M.WEAPON_SKILL_KEY;
  const driven=actualCooldownWheel(h,driver),wheel=driven.wheel,fault=new Error('R7_SHARED_WHEEL_'+phase);
  let armed=false,injected=0,completed=0,replacementCalls=0,unbindAttempts=0;
  const sentinels=[],errors=[],renderer={},replacement={应用冷却投影(){replacementCalls++;}};
  const project=()=>{
    if(!armed)return;
    const current=renderer.当前进度,ready=renderer.冷却;
    const wanted=phase==='projection-repeat'?!ready:phase==='completion-projection'?ready:!ready&&current===1;
    if(!wanted||!phase.startsWith('projection')&&phase!=='completion-projection'
        ||injected>0&&phase!=='projection-repeat')return;
    injected++;
    if(phase==='projection-rebind')M.bindRenderer(key,replacement);
    if(phase==='projection-restart') {M.reset(key);M.startWithCompletion(key,66,()=>completed++);}
    throw fault;
  };
  if(phase==='projection-fallback')renderer.动画={gotoAndStop:project};
  else renderer.应用冷却投影=project;
  if(phase!=='no-renderer')M.bindRenderer(key,renderer);
  let onEnd=()=>{completed++;if(phase==='completion'){injected++;throw fault;}};
  if(phase==='taurus-completion') {
    f.load('arki/unit/Action/Skill/TaurusBattleSkillEffect');
    const axe={name:'光斧金牛'};
    f.r.物品栏={装备栏:{getItem:()=>axe,bindSlotRemovalObserver:()=>true,
      unbindSlotRemovalObserver(){unbindAttempts++;injected++;throw fault;}}};
    f.r.savePath='r7-shared-wheel-fixture';f.r.发布消息=()=>{};
    const effect=f.c.TaurusBattleSkillEffect.prepare({刀:axe});effect.activate();onEnd=effect.finish;
  }
  // Insert peers before ManualCooldown schedules its callbacks. The actual
  // wheel is LIFO, so each peer can reveal a preceding service fault.
  for(let frame=0;frame<6;frame++)driven.add(frame+1,()=>sentinels.push(frame));
  armed=true;
  const started=M.startWithCompletion(key,phase==='taurus-completion'?1:66,onEnd);
  const frames=[];
  for(let frame=0;frame<=128;frame++) {
    // Catch only the complete real wheel turn. Never catch its individual
    // callbacks: a thrown callback must still starve peers in a mutant.
    try{driven.step();}catch(error){if(error!==fault)throw error;errors.push(frame);}
    if(frame<6||frame===128)frames.push({frame,sentinels:[...sentinels],slotLength:wheel.slots[wheel.pos].length,
      ready:M.isReady(key),currentStep:M.getSnapshot(key).currentStep});
  }
  capture(f);
  return {phase,driver,started,injected,completed,errors,frames,sentinels,
    slotsRemaining:wheel.slots.reduce((sum,slot)=>sum+slot.length,0),ready:M.isReady(key),
    bindingPreserved:M.renderers[key]===(phase==='projection-rebind'?replacement:phase==='no-renderer'?undefined:renderer),
    replacementCalls,unbindAttempts,taurusActive:phase==='taurus-completion'?f.c.TaurusBattleSkillEffect.activeCast:undefined,
    taurusDropRate:f.r.打怪掉钱机率,logs:f.rt.logs.filter(row=>row.includes('R7_SHARED_WHEEL_'))};
}
function sharedWheelBoundaries() {
  test('candidate: actual CooldownWheel tick/tickAt and production timer bridge isolate optional faults from same-slot peers',()=>{
    const results=[];
    for(const driver of ['tick','tickAt'])for(const phase of ['no-renderer','normal','projection-method','projection-fallback',
      'projection-repeat','completion-projection','projection-rebind','projection-restart','completion','taurus-completion']) {
      const v=observeSharedWheel(phase,driver);
      equal([v.started,v.ready,v.slotsRemaining,v.errors.length],[true,true,0,0],driver+'/'+phase+': actual wheel drains without an escaped service fault');
      equal(v.frames.slice(0,6).map(row=>row.sentinels.length),[1,2,3,4,5,6],driver+'/'+phase+': every unrelated peer executes in its original slot');
      check(v.frames.every(row=>row.slotLength===0),driver+'/'+phase+': no abandoned list survives until wrap');
      equal(v.sentinels,[0,1,2,3,4,5],driver+'/'+phase+': peers execute exactly once through a full wrap');
      equal(v.completed,phase==='taurus-completion'?0:phase==='projection-restart'?2:1,driver+'/'+phase+': exact generation completion');
      equal(v.logs.length,v.injected,driver+'/'+phase+': original fault diagnosed once per thrown projection/completion');
      equal(v.bindingPreserved,true,driver+'/'+phase+': catch never detaches current or reentrant replacement binding');
      if(phase==='projection-rebind')check(v.replacementCalls>=2,'replacement projection continues after old renderer throws');
      if(phase==='taurus-completion')equal([v.unbindAttempts,v.taurusActive,v.taurusDropRate],[1,null,2],
        'real Taurus partial cleanup remains diagnosed, not retried or falsely reported as completed');
      results.push(v);
    }
    return results;
  });
  test('candidate: synchronous reset preserves its completion-error contract outside the shared wheel',()=>{
    const h=inputFixture(),M=h.f.c.ManualCooldownService,key=M.WEAPON_SKILL_KEY,fault=new Error('R7_RESET_COMPLETION');let calls=0;
    M.startWithCompletion(key,66,()=>{calls++;throw fault;});
    assert.throws(()=>M.reset(key),error=>error===fault);assertions++;
    equal([calls,M.isReady(key),M.states[key].onEnd],[1,true,null],'reset commits ready and consumes callback without hiding its explicit caller error');
    equal(drainCooldown(h).errors,0,'stale queued generation cannot repeat failed synchronous completion');
  });
}
function acceptedCandidate() {
  test('candidate: current authored XML reaches actual skill loader/input with a relational resource/CD oracle',()=>{
    const h=inputFixture(undefined,{currentContent:true}),{f,a,parameters}=h;
    const cap=Number(parameters.capacity),expectedRounds=Number.isFinite(cap)?Math.max(0,Math.min(5,Math.floor(cap))):0;
    const result=h.update();f.tick(20);
    const expectedAccepted=expectedRounds>0;
    equal([result.released,a.u.长枪.value.shot,f.shots.length],[expectedAccepted,expectedRounds,expectedRounds],'current capacity flows through actual transaction and creation receipt');
    equal(h.initialMp-a.u.mp,expectedAccepted?Number(parameters.mpCost):0,'current authored MP cost is paid once');
    const cooldown=expectedAccepted&&Number.isFinite(Number(parameters.cooldownMs))&&Number(parameters.cooldownMs)>0;
    equal([h.counts.events,h.counts.starts],[expectedAccepted?1:0,cooldown?1:0],'actual confirmed acceptance controls event and shared CD');
    if(cooldown)equal(h.snapshot().totalSteps,Math.ceil(Number(parameters.cooldownMs)/f.c.ManualCooldownService.FRAME_MS),'current descriptor duration reaches real quantizer');
    return {parameters,expectedRounds,emitted:f.shots.length,mpDelta:h.initialMp-a.u.mp,cooldown:{...h.snapshot()},nativeExecuted:false};
  });
  test('candidate: four postaccept faults retain one resource, notification attempt and actual cooldown', () => {
    const results = [];
    for (const kind of ['normal','refresh','stock','pose','event']) {
      const v = observeFault(kind),h=v.h;
      equal(v.unexpectedError,null,kind + ': source chain has no unrelated host error');
      equal([v.ammo,v.mpDelta,v.emitted,v.events,v.starts,v.startCalls],[5,0,5,1,1,1],kind + ': exact accepted business and CD counters');
      equal([v.resultReleased,v.ready,v.escaped],[true,false,false],kind + ': confirmed acceptance survives optional callback');
      equal(v.totalSteps,Math.ceil(Number(h.parameters.cooldownMs)/h.f.c.ManualCooldownService.FRAME_MS),kind + ': explicit fixed sample reaches official quantizer');
      equal(v.logs.length,kind === 'normal' ? 0 : 1,kind + ': fault diagnosed once, no replay');
      equal(v.listenerDeliveries,kind === 'event' ? 0 : 1,kind + ': attempted event is distinct from every listener completing');
      const before=[h.a.u.长枪.value.shot,h.f.shots.length,h.counts.events,h.counts.starts];
      equal(h.update(),null,kind + ': same held input does not retry accepted transaction');
      h.update(false);equal(h.update(),null,kind + ': new edge cannot bypass active shared cooldown');
      equal([h.a.u.长枪.value.shot,h.f.shots.length,h.counts.events,h.counts.starts],before,kind + ': no repeated charge/emission/notification/CD');
      const progressed=drainCooldown(h);
      equal([progressed.ticks,progressed.errors,progressed.ready],[v.totalSteps,0,true],kind + ': real advance reaches ready');
      results.push({...compact(v),progressed});
    }
    return results;
  });
  test('candidate: accepted optional duration/effect/projection faults are diagnosed and shared cooldown still advances', () => {
    const results=[];
    for(const kind of ['effect','duration','renderer-start','renderer-advance']) {
      const v=observeAdjacent(kind),h=v.h;
      equal(v.unexpectedError,null,kind + ': no unrelated adapter error');
      equal([v.resourceOutcome,v.ammo,v.emitted,v.events,v.starts,v.startCalls],['committed',5,5,1,1,1],kind + ': exact accepted transaction');
      equal([v.snapshot.ready,v.scheduled],[false,1],kind + ': authority owns a pending callback before optional projection');
      equal(v.escaped,false,kind + ': optional failure remains inside its local diagnostic boundary');
      equal(v.logs.length,1,kind + ': bounded diagnostics');
      const progressed=drainCooldown(h);
      equal([progressed.ticks,progressed.ready],[v.snapshot.totalSteps-v.snapshot.currentStep,true],kind + ': real callback queue finishes');
      results.push({...compact(v),progressed});
    }
    return results;
  });
  test('candidate: committed actor replacement cannot notify/debit/refresh successor or borrow its held-CD state', () => {
    const results=[];
    for(const kind of ['incarnation','incarnation-held','incarnation-attempt']) {
      const v=observeAdjacent(kind),h=v.h;
      equal(v.unexpectedError,null,kind + ': no unrelated error');
      equal([v.stock.submissions,v.stock.packs,v.emitted,v.mp,v.successorEvents,v.successorEffects],[1,0,0,91,0,0],kind + ': accepted old resource and successor isolation');
      equal([v.starts,v.startCalls,v.resultReleased,v.refreshMp],[1,1,true,false],kind + ': global old CD survives identity loss');
      if(kind==='incarnation-attempt')equal(v.successorAttemptPreserved,true,'old finally preserves exact successor resource attempt');
      equal(h.a.ref.lastSalvoReceipt.actorRetiredAfterResource,true,'separate receipt records post-resource actor loss');
      equal(drainCooldown(h).ready,true,kind + ': old shared CD completes independently of successor');
      results.push(compact(v));
    }
    return results;
  });
}
function resourceCase(kind,options={},ref) {
  const reserve=kind.startsWith('inventory'),h=inputFixture(ref,{...options,remaining:reserve?1:5}),{f,a}=h;
  const fault=new Error('R7_RESOURCE_'+kind);
  let error,result,injected=false;
  if(reserve)f.setInventory(1,kind!=='inventory-reject');
  if(kind==='permission-reject')a.u.主动战技.长枪.战技函数.释放许可判定=()=>false;
  if(kind==='permission-throw')a.u.主动战技.长枪.战技函数.释放许可判定=()=>{injected=true;throw fault;};
  if(kind==='registration-reject')f.wheel.addGameFrameTask=()=>null;
  if(kind==='registration-throw')f.wheel.addGameFrameTask=()=>{injected=true;throw fault;};
  if(kind==='mp-reject') {a.u.主动战技.长枪.消耗mp=51; a.u.mp=50;}
  if(kind.startsWith('inventory-unknown')) {
    const submit=f.c.ItemUtil.singleSubmit;
    f.c.ItemUtil.singleSubmit=(...args)=>{
      injected=true;if(kind!=='inventory-unknown-before')submit(...args);
      if(kind==='inventory-unknown-atomic')a.u.主动战技.长枪.战技函数.原子释放=false;
      throw fault;
    };
  }
  if(kind==='create-reject')f.r.子弹区域shoot传递=()=>null;
  if(kind==='create-throw-before'||kind==='create-throw-after') {
    const send=f.r.子弹区域shoot传递;
    f.r.子弹区域shoot传递=(...args)=>{injected=true;if(kind==='create-throw-after')send(...args);throw fault;};
  }
  try{result=h.update();}catch(caught){error=caught;}
  f.tick(20);
  return {kind,parameters:h.parameters,ammo:a.u.长枪.value.shot,mp:a.u.mp,stock:f.getInventory(),emitted:f.shots.length,
    events:h.counts.events,starts:h.counts.starts,startCalls:h.counts.startCalls,ready:h.snapshot().ready,
    released:result?.released===true,escaped:error===fault,injected,
    unexpectedError:error&&error!==fault?String(error.stack||error):null,
    receipt:a.ref.lastSalvoReceipt?{...a.ref.lastSalvoReceipt}:null,
    attemptCleared:a.u.__skillResourceAttempt===undefined,logs:f.rt.logs.filter(s=>s.includes('R7_RESOURCE_')),h};
}
function rejectionAndUnknown() {
  test('candidate: preaccept rejection, registration failure and unknown inventory never become fake accepted cooldowns',()=>{
    const results=[];
    for(const kind of ['permission-reject','permission-throw','registration-reject','registration-throw','mp-reject','inventory-reject','inventory-unknown-before','inventory-unknown-after','inventory-unknown-atomic']){
      const v=resourceCase(kind);
      equal(v.unexpectedError,null,kind+': no unrelated error');
      equal([v.emitted,v.events,v.starts,v.startCalls,v.released,v.ready],[0,0,0,0,false,true],kind+': no acceptance means no notification/CD');
      equal(v.escaped,kind==='permission-throw',kind+': pre-business callback exception contract remains');
      equal(v.mp,50,kind+': no MP debit on unconfirmed resource outcome');
      equal(v.attemptCleared,true,kind+': own feedback context retired');
      if(kind.startsWith('inventory-unknown')){
        equal([v.receipt.resourceOutcome,v.receipt.resourceCommitted,v.receipt.emittedRounds],['unknown',false,0],kind+': absence of confirmation is not a refund');
        equal(v.stock.packs,kind==='inventory-unknown-before'?1:0,kind+': actual port inventory differs while outcome stays unknown');
        equal(v.logs.length,1,kind+': original exception remains diagnosed');
      }
      results.push(compact(v));
    }
    return results;
  });
  test('candidate: accepted first-creation rejection or throw keeps exactly one paid cooldown and honest emission receipt',()=>{
    const results=[];
    for(const kind of ['create-reject','create-throw-before','create-throw-after']){
      const v=resourceCase(kind),emitted=kind==='create-throw-after'?1:0;
      equal(v.unexpectedError,null,kind+': no unrelated error');
      equal([v.ammo,v.mp,v.emitted,v.receipt.emittedRounds],[5,50,emitted,emitted],kind+': resource/actual creation separated');
      equal([v.receipt.resourceOutcome,v.released,v.events,v.starts,v.ready],['committed',true,1,1,false],kind+': acceptance retained without synthetic emission');
      equal([v.h.f.wheel.getActiveTaskCount(),v.h.a.ref.salvoInProgress],[0,false],kind+': no delayed replay');
      equal(drainCooldown(v.h).ready,true,kind+': actual cooldown reaches ready');
      results.push(compact(v));
    }
    return results;
  });
}
function ownerAndReentry() {
  test('candidate: callback reentry uses held latch; own finally cannot erase a nested resource attempt',()=>{
    const results=[];
    for(const phase of ['stock','refresh','notification','effect']){
      const h=inputFixture(),{f,a}=h;let reentries=0,nestedResult,attempt;
      const callback=()=>{reentries++;nestedResult=h.update();f.c.SkillResourceService.begin(a.u,'weapon',9);attempt=a.u.__skillResourceAttempt;};
      if(phase==='stock'){const get=f.c.ItemUtil.getTotal;f.c.ItemUtil.getTotal=(...args)=>{callback();return get(...args);};}
      if(phase==='refresh')a.u.man.刷新弹匣数显示=callback;
      if(phase==='notification')a.u.dispatcher.subscribe('WeaponSkill',callback);
      if(phase==='effect')a.u.主动战技.长枪.战技函数.冷却效果=()=>{callback();return null;};
      const result=h.update();f.tick(20);
      equal([result.released,reentries,nestedResult],[true,1,null],phase+': real input latch rejects same held reentry');
      equal([a.u.长枪.value.shot,f.shots.length,h.counts.events,h.counts.starts],[5,5,1,1],phase+': no second accepted transaction');
      equal(a.u.__skillResourceAttempt,attempt,phase+': outer cleanup does not finish newer attempt');
      results.push({phase,reentries,events:h.counts.events,cooldowns:h.counts.starts});
    }
    return results;
  });
  test('candidate: preaccept actor/input changes reject, while postcommit switch/world changes preserve global CD',()=>{
    const results=[];
    for(const phase of ['permission-identity','permission-world','inventory-mode','inventory-world','stock-identity','refresh-identity','pose-identity','notification-identity','effect-identity']){
      const h=inputFixture(undefined,{remaining:phase.startsWith('inventory')?1:5}),{f,a}=h;
      let successorEvents=0,successorRefreshes=0,successorEffects=0;
      const retire=()=>{a.u.version++;a.u.__cf7InputIdentity={};a.u.dispatcher=new f.c.EventDispatcher();a.u.dispatcher.subscribe('WeaponSkill',()=>successorEvents++);a.u.mp=91;a.u.man.刷新弹匣数显示=()=>successorRefreshes++;a.u.__weaponSkillUntilExit={};};
      if(phase.startsWith('permission')){
        const allow=a.u.主动战技.长枪.战技函数.释放许可判定;
        a.u.主动战技.长枪.战技函数.释放许可判定=unit=>{const ok=allow(unit);if(phase.endsWith('world'))f.r.gameworld={__combatAdmitted:true};else a.u.__cf7InputIdentity={};return ok;};
      }
      if(phase.startsWith('inventory')){
        f.setInventory(1);const submit=f.c.ItemUtil.singleSubmit;
        f.c.ItemUtil.singleSubmit=(...args)=>{const ok=submit(...args);if(phase.endsWith('mode'))a.u.攻击模式='手枪';else f.r.gameworld.__stageReturnWorldIdentity={};return ok;};
      }
      if(phase==='stock-identity'){const get=f.c.ItemUtil.getTotal;f.c.ItemUtil.getTotal=(...args)=>{const result=get(...args);retire();return result;};}
      if(phase==='refresh-identity')a.u.man.刷新弹匣数显示=retire;
      if(phase==='pose-identity')a.u.长枪_引用.动画.gotoAndStop=retire;
      if(phase==='notification-identity')a.u.dispatcher.subscribe('WeaponSkill',retire);
      a.u.主动战技.长枪.战技函数.冷却效果=()=>{if(phase==='effect-identity')retire();successorEffects++;return null;};
      const result=h.update();f.tick(20);
      const accepted=!phase.startsWith('permission');
      equal([result?.released===true,h.counts.starts],[accepted,accepted?1:0],phase+': precise acceptance / shared-CD decision');
      if(phase.startsWith('permission'))equal([a.u.长枪.value.shot,f.shots.length,h.counts.events],[0,0,0],phase+': no prior resource or emission');
      else {
        equal(successorEvents,0,phase+': no inherited notification');
        equal(successorRefreshes,0,phase+': no old HUD callback on replacement');
        if(phase!=='inventory-mode')equal(result.refreshMp,false,phase+': no old owner refresh signal');
        equal(successorEffects,phase==='inventory-mode'||phase==='effect-identity'?1:0,phase+': effect constructed only while original owner is live');
        equal(drainCooldown(h).ready,true,phase+': global accepted CD completes');
      }
      results.push({phase,accepted,cooldowns:h.counts.starts,emitted:f.shots.length,events:h.counts.events,successorEvents,successorRefreshes,successorEffects});
    }
    return results;
  });
  test('candidate: pause stops salvo but raw shared cooldown retains its existing progression contract',()=>{
    const h=inputFixture(),{f,a}=h;check(h.update().released,'initial acceptance');
    const lease=f.c.PauseManager.lease(true,'r7 cooldown boundary');
    f.tick(100);equal(f.shots.length,1,'effective-frame salvo stays paused');
    const progressed=drainCooldown(h);equal(progressed.ready,true,'raw timer cooldown finishes during pause');
    f.c.PauseManager.releaseLease(lease);f.tick(20);
    equal([f.shots.length,a.u.长枪.value.shot,h.counts.starts],[5,5,1],'resume completes remaining rounds without a second cost or cooldown');
    return progressed;
  });
}
function cooldownBoundaries() {
  test('candidate: renderer method/fallback exceptions cannot strand active cooldown; completion runs exactly once',()=>{
    const results=[];
    for(const rendererKind of ['method','gotoAndStop'])for(const phase of ['start','advance','complete']){
      const h=inputFixture(),{f}=h,M=f.c.ManualCooldownService,key=M.WEAPON_SKILL_KEY;
      const fault=new Error('R7_RENDERER_'+rendererKind+'_'+phase);let injected=false,armed=false,finished=0,escaped;
      const renderer={};
      const project=function(){
        const wanted=phase==='start'?(!this.冷却&&this.当前进度===0):phase==='advance'?(!this.冷却&&this.当前进度===1):this.冷却;
        if(armed&&wanted&&!injected){injected=true;throw fault;}
      };
      if(rendererKind==='method')renderer.应用冷却投影=project;
      else renderer.动画={gotoAndStop:()=>project.call(renderer)};
      M.bindRenderer(key,renderer);armed=true;
      check(M.startWithCompletion(key,66,()=>finished++),phase+': official start accepts');
      equal(h.cooldownTasks.length,1,phase+': callback registered despite optional start projection');
      const stale=h.cooldownTasks[0];
      const progress=drainCooldown(h,fault);
      equal([progress.ready,progress.ticks,progress.errors,finished,injected],[true,2,0,1,true],rendererKind+'/'+phase+': ready and one completion despite locally diagnosed fault');
      equal(f.rt.logs.filter(row=>row.includes(String(fault))).length,1,rendererKind+'/'+phase+': original projection failure diagnosed');
      stale();M.advance(key,-99);equal([finished,h.cooldownTasks.length,h.snapshot().ready],[1,0,true],phase+': stale/duplicate callback cannot repeat completion');
      results.push({rendererKind,phase,...progress,finished});
    }
    return results;
  });
  test('candidate: completion exception/reentrant restart preserves each generation and exact completion',()=>{
    const results=[];
    for(const phase of ['start-projection','advance-projection','completion','completion-throw']){
      const h=inputFixture(),{f}=h,M=f.c.ManualCooldownService,key=M.WEAPON_SKILL_KEY;
      let oldDone=0,newDone=0,reentered=false;
      const fault=new Error('R7_COMPLETION');
      const restart=()=>{reentered=true;M.reset(key);check(M.startWithCompletion(key,66,()=>newDone++),phase+': reentrant replacement generation accepted');};
      M.bindRenderer(key,{应用冷却投影(ready,total,current){
        if(!reentered&&!ready&&((phase==='start-projection'&&current===0)||(phase==='advance-projection'&&current===1)))restart();
      }});
      check(M.startWithCompletion(key,99,()=>{oldDone++;if(phase==='completion')restart();if(phase==='completion-throw')throw fault;}),phase+': first generation accepted');
      const progress=drainCooldown(h,fault);
      equal([oldDone,newDone,h.snapshot().ready],[1,phase==='completion-throw'?0:1,true],phase+': each logical completion runs once');
      equal(progress.errors,0,phase+': completion fault cannot escape the wheel callback');
      equal(f.rt.logs.filter(row=>row.includes('R7_COMPLETION')).length,phase==='completion-throw'?1:0,phase+': original completion error remains diagnosed');
      equal(h.cooldownTasks.length,0,phase+': no stale generation keeps scheduling');
      results.push({phase,...progress,oldDone,newDone});
    }
    return results;
  });
  test('candidate: accepted duration fallback is captured descriptor data, bounded finite and independent of a later mutation',()=>{
    const results=[];
    for(const value of [0,1,66,1234,NaN,Infinity,-1,undefined]){
      const h=inputFixture(),{f,a}=h,skill=a.u.主动战技.长枪,original=value;
      skill.冷却时间=value;
      a.u.dispatcher.subscribe('WeaponSkill',()=>{skill.冷却时间=99999;});
      const port={getCooldownTime(){throw new Error('R7_DURATION_FALLBACK');}};
      const result=f.c.WeaponSkillInputService.updateUnit(a.u,true,true,port,0);
      const expected=Number.isFinite(Number(original))&&Number(original)>0?Number(original):0;
      equal([result.released,result.cooldownTime,h.counts.starts],[true,expected,expected>0?1:0],String(value)+': fallback belongs to accepted original descriptor');
      if(expected>0)equal(h.snapshot().totalSteps,Math.ceil(expected/f.c.ManualCooldownService.FRAME_MS),'same formal duration quantizer');
      equal(f.rt.logs.filter(s=>s.includes('R7_DURATION_FALLBACK')).length,1,'query failure is diagnosed even when no duration is configured');
      results.push({descriptor:String(original),duration:result.cooldownTime,starts:h.counts.starts});
    }
    for(const override of [66,0,-1,Infinity,NaN]){
      const h=inputFixture(),result=h.f.c.WeaponSkillInputService.updateUnit(h.a.u,true,true,{getCooldownTime:()=>override},0);
      equal(result.cooldownTime,Number.isFinite(override)&&override>0?override:h.parameters.cooldownMs,'valid override or actual original descriptor');
    }
    return results;
  });
}
function ordinaryAndContext() {
  test('candidate: ordinary skill success/reject/throw, held skills and context actions retain their distinct contracts',()=>{
    const results=[];
    for(const kind of ['ordinary','ordinary-false','ordinary-undefined','atomic-reject','callback-throw','held','context']){
      const h=inputFixture(),{f,a}=h;let calls=0,activation=0,finishes=0;const fault=new Error('R7_ORDINARY_CALLBACK');
      const skill={名字:'R7 ordinary',消耗hp:2,消耗mp:3,消耗sp:0,冷却时间:66,战技函数:{
        原子释放:kind==='atomic-reject',释放许可判定:()=>true,
        释放(unit){calls++;if(kind==='callback-throw')throw fault;if(kind==='held')unit.__weaponSkillUntilExit={};if(kind==='ordinary-undefined')return;return kind!=='atomic-reject'&&kind!=='ordinary-false';},
        冷却效果:()=>({activate(){activation++;},finish(){finishes++;}})}};
      a.u.主动战技.长枪=skill;
      if(kind==='context'){
        const owner={},selection={名字:'R7 recall control',冷却时间:66};
        check(f.c.ContextControlService.register(a.u,owner,'长枪',100,selection,()=>true,()=>true,()=>{calls++;return true;}),'real context registry accepts local control');
      }
      let result,error;try{result=h.update();}catch(caught){error=caught;}
      equal(error,kind==='callback-throw'?fault:undefined,kind+': callback errors before confirmed acceptance are not swallowed');
      equal(calls,1,kind+': selected business called once');
      const accepted=kind.startsWith('ordinary')||['held','context'].includes(kind),cd=kind.startsWith('ordinary')?1:0;
      equal([result?.released===true,h.counts.starts],[accepted,cd],kind+': acceptance/CD routing');
      equal(h.counts.events,kind.startsWith('ordinary')||kind==='held'?1:0,kind+': ordinary event excludes reject/context/unconfirmed throw');
      equal([a.u.hp,a.u.mp],['atomic-reject','context'].includes(kind)?[100,50]:[98,47],kind+': existing ordinary pre-debit contract retained');
      if(cd){equal(activation,1,'accepted prepared effect activates once');drainCooldown(h);equal(finishes,1,'effect finish is tied to actual shared-CD completion');}
      else equal([activation,finishes],[0,0],kind+': no fabricated cooldown effect');
      results.push({kind,accepted,cooldowns:h.counts.starts,calls,events:h.counts.events,activation,finishes});
    }
    return results;
  });
  test('candidate: ordinary long gun, dual-pistol lanes and borrowed long-gun context keep true ShootCore/WeaponFireCore authority',()=>{
    const results=[];
    for(const slot of ['长枪','手枪','手枪2']){
      const f=shootFixture(),a=f.actor({slot,mode:slot==='长枪'?'长枪':'双枪'});a.props.子弹种类='普通子弹';
      check(f.fire(a),slot+': first ordinary shot accepted');check(!f.fire(a),slot+': cadence rejects same-frame repeat');
      equal([a.item.value.shot,f.shots.length],[1,1],slot+': one resource/creation');
      f.tick(4);check(f.fire(a),slot+': cadence remains reusable');equal([a.item.value.shot,f.shots.length],[2,2],slot+': independent next shot');
      capture(f);results.push({slot,shots:f.shots.length,ammo:a.item.value.shot});
    }
    const f=shootFixture(),a=f.actor({slot:'长枪',mode:'长枪'});a.props.子弹种类='普通子弹';
    const context={params:f.c.ShootCore.primaryParams,weaponType:'长枪',fireMethodName:'长枪射击',man:a.u.man,interval:100};
    check(f.c.ShootCore.continuousShootAs(a.u,context,100,true),'explicit borrowed context uses real shared shoot lane');
    check(!f.c.ShootCore.continuousShootAs(a.u,context,100,true),'borrowed context cannot double create same frame');
    equal([a.item.value.shot,f.shots.length],[1,1],'borrowed shot has exact normal debit');capture(f);
    return results;
  });
}
function nativeFixtureSourceReplay() {
  test('candidate: existing native fixture source replays standalone and actual-player entry with explicit scope, without native claims',()=>{
    const h=inputFixture(),{f}=h,M=f.c.ManualCooldownService,key=M.WEAPON_SKILL_KEY;
    for(const p of ['arki/bullet/BulletComponent/Movement/Util/SearchForTargetCallbacks',
      'arki/bullet/BulletComponent/Movement/Util/TrackTargetCallbacks',
      'arki/unit/UnitComponent/Dressup/EquipmentUtil/Sam4PierceDetonate',
      'arki/unit/UnitComponent/Dressup/EquipmentUtil/Sam4WeaponsTest'])f.load(p);
    const world=f.r.gameworld;
    let originalCompletion=0;
    M.startWithCompletion(key,66,()=>originalCompletion++);
    const state=M.states,renderer=M.renderers,scheduler=M.schedulerForTests,generation=M.nextGeneration,revision=M.hudRevision;
    const results=[];
    f.r.主角函数={};
    equal(f.c.Sam4WeaponsTest.runAcceptanceWithPlayerRelease(),false,'absent actual player method cannot report success');
    check(f.rt.logs.some(s=>s.includes('[R7_NATIVE_ACCEPTANCE] NOT_RUN: actual')),'absent real player method is explicitly NOT_RUN, never a success stub');
    for(const fullPlayer of [false,true]){
      const start=f.rt.logs.length;
      if(fullPlayer){f.r.主角函数.释放主动战技=rootMethod(f,'释放主动战技');check(f.c.Sam4WeaponsTest.runAcceptanceWithPlayerRelease(),'full fixture reports success only after its source assertions');}
      else f.c.Sam4WeaponsTest.runAllTests();
      const logs=f.rt.logs.slice(start),label=fullPlayer?'Sam4PlayerAcceptanceTest':'Sam4WeaponsTest',summary=logs.find(s=>s.startsWith('--- '+label+':'));
      check(summary&&summary.includes(', 0 failed ---')&&!logs.some(s=>s.includes('[TEST_FAIL]')),String(fullPlayer)+': native fixture actual source has zero assertion failures');
      check(logs.some(s=>s.includes(fullPlayer?'actual player release -> XPML':'argument bridge only; player notification wrapper NOT_RUN')),String(fullPlayer)+': source trace declares exact entry scope');
      check(f.r.gameworld===world&&M.states===state&&M.renderers===renderer&&M.schedulerForTests===scheduler,'test restores original world and cooldown authority objects');
      equal([M.nextGeneration,M.hudRevision,originalCompletion],[generation,revision,0],'test never advances/replaces real authority generation/completion');
      results.push({fullPlayer,summary,nativeExecuted:false});
    }
    equal(drainCooldown(h).ready,true,'original cooldown remains resumable after isolated fixture');
    equal(originalCompletion,1,'original completion survives isolation exactly once');
    capture(f);return results;
  });
  test('candidate: native preparation preserves exact typed player method and six-suite host entry; stale generated input is rejected',()=>{
    const prep=require('./prepare-r7-native.cjs');
    const originalPlayer=fs.readFileSync(path.join(ROOT,PLAYER)),originalTemplate=fs.readFileSync(path.join(ROOT,prep.TEMPLATE));
    const scratchRoot=path.join(ROOT,'tmp');
    fs.mkdirSync(scratchRoot,{recursive:true});
    const output=fs.mkdtempSync(path.join(scratchRoot,'issue541-r7-native-probe-'));
    try{
      const prepared=prep.prepare({output}),generated=fs.readFileSync(path.join(output,'TestLoader.as.template'),'utf8');
      const method=prep.render(originalPlayer,originalTemplate).method;
      check(originalPlayer.toString('utf8').includes(method),'native method retains original signature, types and every source character');
      equal((generated.match(/\.runAllTests\(\);/g)||[]).length,6,'six existing suite calls retained');
      equal((generated.match(/__FOCUSED_RUN_ID__/g)||[]).length,2,'same reviewed host run-token boundaries');
      check(generated.includes(prep.FQN+'.runAcceptanceWithPlayerRelease()) trace("[TEST_FAIL]'),'actual method and test class are reachable with an explicit failure sentinel');
      prep.prepare({output,check:true});
      fs.appendFileSync(path.join(output,'TestLoader.as.template'),'// stale generated fixture\n');
      assert.throws(()=>prep.prepare({output,check:true}),/prepared input is current/);assertions++;
      equal(fs.readFileSync(path.join(ROOT,PLAYER)),originalPlayer,'preparation never changes tracked player source');
      equal(fs.readFileSync(path.join(ROOT,prep.TEMPLATE)),originalTemplate,'preparation never changes tracked native template');
      inputs.set('candidate:tools/issue541/prepare-r7-native.cjs',crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT,'tools/issue541/prepare-r7-native.cjs'))).digest('hex'));
      inputs.set('candidate:'+prep.TEMPLATE,crypto.createHash('sha256').update(originalTemplate).digest('hex'));
      return {...prepared.manifest,staleGeneratedInputRejected:true};
    }finally{fs.rmSync(output,{recursive:true,force:true});}
  });
}
function mutationControl(id,file,before,after,run) {
  let applied=0,sourceBefore,sourceAfter;
  const transformSource=(text,relative)=>{
    if(relative!==file)return text;
    // Match multiline anchors on both CRLF checkouts and LF Git blobs.
    const anchor=before.replace(/\n/g,text.includes('\r\n')?'\r\n':'\n');
    assert.equal(text.split(anchor).length,2,id+': unique source mutation anchor');
    const changed=text.replace(anchor,after);applied++;
    sourceBefore=crypto.createHash('sha256').update(text).digest('hex');
    sourceAfter=crypto.createHash('sha256').update(changed).digest('hex');
    return changed;
  };
  const observation=run({transformSource});
  equal(applied,1,id+': exact production source mutated in process only');
  check(observation.detected,id+': behavioral oracle must reject intentional mutant');
  const record={id,file,sourceBefore,sourceAfter,classification:'INTENTIONAL_MUTATION_EXPECTED_REJECTION',...observation};
  mutations.push(record);return record;
}
function negativeControls() {
  test('candidate: in-process negative controls independently reject missing acceptance/identity/CD guards',()=>{
    const xpml=P+'arki/unit/UnitComponent/Dressup/EquipmentUtil/Sam4Xpml21Controller.as';
    const input=P+'arki/unit/Action/Skill/WeaponSkillInputService.as';
    const cooldown=P+'arki/unit/Action/Skill/ManualCooldownService.as';
    const records=[];
    records.push(mutationControl('rethrow-accepted-XPML-presentation',xpml,
      'trace("[Sam4Xpml21] committed presentation failed: " + presentationError);',
      'trace("[Sam4Xpml21] committed presentation failed: " + presentationError); throw presentationError;',options=>{
        const v=observeFault('refresh',undefined,options);return {detected:v.escaped&&v.starts===0,observed:compact(v)};
      }));
    records.push(mutationControl('rethrow-accepted-notification',PLAYER,
      'catch (战技通知错误) { trace("[WeaponSkill] accepted notification failed: " + 战技通知错误); }',
      'catch (战技通知错误) { trace("[WeaponSkill] accepted notification failed: " + 战技通知错误); throw 战技通知错误; }',options=>{
        const v=observeFault('event',undefined,options);return {detected:v.escaped&&v.events===1&&v.starts===0,observed:compact(v)};
      }));
    records.push(mutationControl('rethrow-accepted-effect-preparation',input,
      'catch (effectError) { trace("[WeaponSkillInput] accepted cooldown effect failed: " + effectError); }',
      'catch (effectError) { trace("[WeaponSkillInput] accepted cooldown effect failed: " + effectError); throw effectError; }',options=>{
        const v=observeAdjacent('effect',undefined,options);return {detected:v.escaped&&v.starts===0,observed:compact(v)};
      }));
    records.push(mutationControl('inventory-unknown-is-not-accepted',xpml,
      'return committed;', 'return committed || cast.receipt.resourceOutcome == "unknown";',options=>{
        const v=resourceCase('inventory-unknown-after',options);return {detected:v.receipt.resourceOutcome==='unknown'&&v.starts===1&&v.events===1,observed:compact(v)};
      }));
    records.push(mutationControl('atomic-contract-cannot-be-changed-after-callback',PLAYER,
      'if (原子战技 && 释放结果 === false) return false;',
      'if (战技函数.原子释放 === true && 释放结果 === false) return false;',options=>{
        const v=resourceCase('inventory-unknown-atomic',options);return {detected:v.receipt.resourceOutcome==='unknown'&&v.starts===1&&v.events===1,observed:compact(v)};
      }));
    records.push(mutationControl('unconditional-finally-cooldown-is-rejected',input,
      'if (unit.__skillResourceAttempt === attempt) {',
      'ManualCooldownService.startWithCompletion(ManualCooldownService.WEAPON_SKILL_KEY, descriptorCooldown, null); if (unit.__skillResourceAttempt === attempt) {',options=>{
        const v=resourceCase('inventory-unknown-after',options);return {detected:!v.released&&v.starts===1,observed:compact(v)};
      }));
    records.push(mutationControl('successor-attempt-cleanup-is-rejected',input,
      'if (unit.__skillResourceAttempt === attempt) {','if (true) {',options=>{
        const v=observeAdjacent('incarnation-attempt',undefined,options);return {detected:!v.successorAttemptPreserved,observed:compact(v)};
      }));
    records.push(mutationControl('successor-owner-is-not-old-release',input,
      'return unit != null && unit._parent != undefined && unit.version === result.ownerVersion\n            && unit.dispatcher === result.ownerDispatcher && unit.__cf7InputIdentity === result.ownerInputIdentity\n            && StageReturnFlow.worldIdentity(_root.gameworld) === result.ownerWorld\n            && _root.gameworld[result.ownerName] === unit;',
      'return true;',options=>{
        const v=observeAdjacent('incarnation-held',undefined,options);return {detected:v.starts===0&&v.refreshMp,observed:compact(v)};
      }));
    records.push(mutationControl('successor-notification-is-rejected',PLAYER,
      'if (this._parent != undefined && this.version === 释放者版本 && this.dispatcher === 释放者派发器\n                && this.__cf7InputIdentity === 释放者输入身份\n                && org.flashNight.arki.scene.StageReturnFlow.worldIdentity(_root.gameworld) === 释放世界身份\n                && _root.gameworld[释放者名字] === this) {',
      'if (true) {',options=>{
        const v=observeAdjacent('incarnation',undefined,options);
        // Captured dispatcher prevents publishing to the replacement; removing
        // admission nevertheless revives the retired owner's notification.
        return {detected:v.events===1,observed:compact(v)};
      }));
    records.push(mutationControl('start-callback-registration-is-required',cooldown,
      'scheduleNext(key, state.generation);',
      '// intentional mutation: drop committed start callback',options=>{
        const v=observeAdjacent('renderer-start',undefined,options);return {detected:!v.snapshot.ready&&v.scheduled===0,observed:compact(v)};
      }));
    records.push(mutationControl('advance-callback-registration-is-required',cooldown,
      'scheduleNext(key, generation);',
      '// intentional mutation: drop next generation callback',options=>{
        const v=observeAdjacent('renderer-advance',undefined,options);return {detected:!v.snapshot.ready&&v.scheduled===0,observed:compact(v)};
      }));
    records.push(mutationControl('projection-escape-starves-real-shared-wheel',cooldown,
      'trace("[ManualCooldownService] optional projection failed: " + projectionError);',
      'trace("[ManualCooldownService] optional projection failed: " + projectionError); throw projectionError;',options=>{
        const v=observeSharedWheel('projection-method','tick',options);
        return {detected:v.errors.length===1&&v.frames[0].sentinels.length===0&&v.frames[0].slotLength===2
          &&v.frames.at(-1).sentinels.at(-1)===0,observed:v};
      }));
    records.push(mutationControl('completion-escape-starves-real-shared-wheel',cooldown,
      'trace("[ManualCooldownService] completion callback failed: " + completionError);',
      'trace("[ManualCooldownService] completion callback failed: " + completionError); throw completionError;',options=>{
        const v=observeSharedWheel('taurus-completion','tickAt',options);
        return {detected:v.errors.length===1&&v.frames[0].sentinels.length===0&&v.frames[0].slotLength===2
          &&v.frames.at(-1).sentinels.at(-1)===0&&v.unbindAttempts===1,observed:v};
      }));
    records.push(mutationControl('completion-not-cleared-is-rejected',cooldown,
      'state.onEnd = null;','// intentional mutation: retain old callback',options=>{
        const h=inputFixture(undefined,options),M=h.f.c.ManualCooldownService,key=M.WEAPON_SKILL_KEY;let count=0;
        M.startWithCompletion(key,1,()=>count++);drainCooldown(h);M.reset(key);
        return {detected:count===2,observed:{completionCalls:count,ready:h.snapshot().ready}};
      }));
    records.push(mutationControl('live-mutated-descriptor-is-not-fallback',input,
      'return descriptorCooldown;','return Number(skill.冷却时间);',options=>{
        const h=inputFixture(undefined,options),skill=h.a.u.主动战技.长枪;
        h.a.u.dispatcher.subscribe('WeaponSkill',()=>{skill.冷却时间=99999;});
        const v=h.f.c.WeaponSkillInputService.updateUnit(h.a.u,true,true,{getCooldownTime:()=>NaN},0);
        return {detected:v.cooldownTime!==h.parameters.cooldownMs,observed:{originalDuration:h.parameters.cooldownMs,duration:v.cooldownTime,starts:h.counts.starts}};
      }));
    return records;
  });
}
function main() {
  const args = process.argv.slice(2), at = args.indexOf('--output');
  const out = path.resolve(ROOT, at >= 0 ? args[at+1] : 'tmp/issue541-r7-transactions');
  if(args.includes('--observe-integration')) { historical(undefined,'pre-R7 integration'); historicalAdjacent(undefined,'pre-R7 integration'); }
  else {
    if(!args.includes('--candidate-only')) {historical(PRIOR,'prior PR');historicalAdjacent(PRIOR,'prior PR');historical(INTEGRATED,'main-integrated candidate before R7');historicalAdjacent(INTEGRATED,'main-integrated candidate before R7');}
    if(!args.includes('--historical-only')) {acceptedCandidate();rejectionAndUnknown();ownerAndReentry();cooldownBoundaries();sharedWheelBoundaries();ordinaryAndContext();nativeFixtureSourceReplay();negativeControls();}
  }
  const report = {schema:'cfn541-r7-transactions.v1',mode:args.includes('--observe-integration')?'before-current':args.includes('--candidate-only')?'candidate-only':args.includes('--historical-only')?'historical-only':'full-differential',
    prior:PRIOR,integrated:INTEGRATED,assertions,groups:rows.length,rows,inputs:Object.fromEntries(inputs),
    fixtureRoles:{currentContent:'current XML capacity, loaded MP and CD; relational oracle',faultMatrix:'explicit 5-round, 0-MP, 3000-ms sample; not an author-value constraint',historical:'actual XML and source at each pinned Git ref'},
    runner:{path:path.relative(ROOT,__filename).replaceAll(path.sep,'/'),sha256:crypto.createHash('sha256').update(fs.readFileSync(__filename)).digest('hex')},
    mutations,evidence:'actual AS2 methods; real CooldownWheel tick/tickAt and production timer bridge with whole-turn delivery; explicit MovieClip/inventory/projectile and other timer ports',nativeExecuted:false};
  fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'summary.json'),JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify({assertions,groups:rows.length,expectedMutationRejections:mutations.length,output:path.join(out,'summary.json'),nativeExecuted:false}));
}
if (require.main === module) main();
module.exports = {inputFixture, observeFault, observeAdjacent};
