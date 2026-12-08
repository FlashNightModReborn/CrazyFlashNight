#!/usr/bin/env node
'use strict';
// Source-backed EnemyDualGunService adapter tests. ShootCore is a boundary stub;
// its authority is exercised separately by the core suite. Phase bodies are real AS2.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {createTimerContext,loadClass} = require('./timer-source');
const env = createTimerContext();
const root = path.resolve(__dirname, '../..');
const rel = 'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/EnemyDualGunService.as';
let checks = 0;
const cases = [];
function eq(a,b,label) {checks++;assert.deepEqual(a,b,label);}
function ok(value,label) {checks++;assert(value,label);}
function test(name,fn) {const start=checks;fn();cases.push({name,checks:checks-start,status:'passed'});}
const primary = {actionFlagName:'动作A'};
const secondary = {actionFlagName:'动作B'};
let calls, accepted, retired, laneCleanup, states;
function reset() {calls=[];accepted=[];retired=0;laneCleanup=0;states=new WeakMap();env.root.server.gameFrame=0;env.root.暂停=false;}
env.context.ShootCore = {
  primaryParams:primary,secondaryParams:secondary,
  continuousShootAs(unit,lane,interval,report) {
    calls.push({frame:env.root.server.gameFrame,lane,interval,report});
    let state=states.get(lane);
    if (!state) {state={phase:new env.FireCadenceState(),due:0,last:-1};states.set(lane,state);}
    const now=env.root.server.gameFrame;
    if (now < state.due || now === state.last) return false;
    if (!state.phase.prepare(interval,state.last>=0 && now===state.due)) return false;
    state.phase.commit();state.last=now;state.due=now+state.phase.plannedFrames;
    unit[lane.weaponType].value.shot++;
    accepted.push({slot:lane.weaponType,frame:now,delay:state.phase.plannedFrames});
    return true;
  },
  cleanupLane(){laneCleanup++;}, cleanup(){retired++;}, stopForReload(){}
};
env.context.ReloadManager={cancelReload(){}};
const service=loadClass(env.context,path.join(root,rel),'EnemyDualGunService');
function fixture(limit=120) {
  const unit={_parent:{},hp:100,状态:'双枪攻击',攻击模式:'双枪',_x:0,Z轴坐标:0,方向:'右',攻击目标:'enemy',y轴攻击范围:50,
    手枪:{value:{shot:0}},手枪2:{value:{shot:0}},手枪弹匣容量:10000,手枪2弹匣容量:10000};
  const man={_parent:unit,_totalframes:1,_currentframe:1,stop(){},gotoAndStop(){}};unit.man=man;
  const session={man,elapsed:0,limit,reloading:false,finishing:false,mobileCapable:false,strideBlend:0,
    main:service.createLane(man,'手枪',primary,75),sub:service.createLane(man,'手枪2',secondary,80),clock:{removeMovieClip(){}}};
  unit.__enemyDualGunSession=session;man.__enemyDualGunSession=session;
  env.root.gameworld={enemy:{hp:1,_x:200,Z轴坐标:0}};
  return {unit,man,session};
}
test('AI lane owns no duplicate period/deadline; delegates every authorized heartbeat',()=>{
  reset();const {unit,session}=fixture();unit.动作A=true;
  ok(!Object.hasOwn(session.main,'due')&&!Object.hasOwn(session.main,'cadence'),'no duplicate timing scalars');
  // Even an obsolete serialized/test property has no authority over the shared channel.
  session.main.due=999999;session.main.cadence=999999;
  for(let frame=0;frame<=120;frame++) {
    env.root.server.gameFrame=frame;
    service.fireHand(unit,session,session.main);
    service.fireHand(unit,session,session.main);
  }
  eq(calls.length,242,'existing heartbeat calls shared gate, without private ceil prefilter');
  eq(accepted.map(s=>s.frame),Array.from({length:54},(_,n)=>Math.ceil(n*2.25)),'75ms full phase sequence');
  ok(calls.every(x=>x.interval===75&&x.report===true),'delegation preserves interval and success result');
  unit.动作A=false;service.fireHand(unit,session,session.main);eq(calls.length,242,'no intent does not invoke core');
});
test('existing AI advance preserves dual-channel phase, pause, finite window and ammo rules',()=>{
  reset();const {unit,session}=fixture(122);
  service.advance(unit,session,false);
  for(let frame=1;frame<=120;frame++){env.root.server.gameFrame=frame;service.advance(unit,session,true);}
  eq(accepted.filter(s=>s.slot==='手枪').map(s=>s.frame),Array.from({length:54},(_,n)=>Math.ceil(n*2.25)),'main exact deadline series');
  eq(accepted.filter(s=>s.slot==='手枪2').map(s=>s.frame),Array.from({length:51},(_,n)=>Math.ceil(n*2.4)),'offhand exact deadline series');
  env.root.暂停=true;const count=calls.length;
  for(let i=0;i<40;i++)service.advance(unit,session,true);
  eq(calls.length,count,'pause does not reach firing gate');eq(session.elapsed,120,'pause does not spend attack window');
  env.root.暂停=false;env.root.server.gameFrame=121;service.advance(unit,session,true);
  env.root.server.gameFrame=122;service.advance(unit,session,true);
  eq(retired,1,'finite AI attack window still retires once');
  eq(unit.__enemyDualGunSession,undefined,'session owner cleared');
  reset();const f=fixture();f.unit.手枪弹匣容量=1;f.unit.动作A=true;
  service.fireHand(f.unit,f.session,f.session.main);
  eq(f.unit.动作A,false,'last bullet stops that hand');eq(laneCleanup,1,'last bullet retires only that lane');
});
test('existing range and lifecycle guard precede all firing',()=>{
  reset();const f=fixture();env.root.gameworld.enemy._x=-10;
  service.advance(f.unit,f.session,false);
  eq(calls.length,0,'range window rejection never submits');eq(retired,1,'range window terminates');
  reset();const g=fixture();g.unit.hp=0;
  service.advance(g.unit,g.session,true);
  eq(calls.length,0,'dead owner never submits');eq(retired,1,'dead session retires');
});
const source=fs.readFileSync(path.join(root,rel));
console.log(JSON.stringify({suite:'fire-cadence-enemy-adapter',evidence:'source-backed Node; real EnemyDualGunService/FireCadenceState bodies, ShootCore boundary stub; not AVM1',
  checks,cases,status:'passed',source:{path:rel,sha256:crypto.createHash('sha256').update(source).digest('hex')},
  pending:['integrated ShootCore source suite','Flash CS6 compiler','native heavy scavenger timeline and event ordering']},null,2));
