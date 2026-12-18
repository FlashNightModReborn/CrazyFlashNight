'use strict';
// Cross-adapter proof: both real production rigs consume the real scope sampler.
// Display transforms, Host transport and input admission remain explicit ports.
const assert=require('node:assert/strict');
const cowboy=require('./rig-tests'),persistent=require('./persistent-tests');
const BASE='scripts/类定义/org/flashNight/';
let checks=0;const cases=[];
const ok=(v,m)=>{checks++;assert.ok(v,m);};
const eq=(a,b,m)=>{checks++;assert.deepEqual(a,b,m);};
function setup(kind,mirror){
 const e=(kind==='cowboy'?cowboy:persistent).environment(),{c,rt}=e;
 for(const f of ['arki/scene/StageReturnFlow.as','arki/unit/UnitUtil.as','arki/unit/Action/Shoot/TacticalAimController.as'])rt.load(BASE+f);
 const world=e.clip('gameworld',null);c._root.gameworld=world;world.__combatAdmitted=true;
 c.ShootCore={isPresentationControlled(){return false;},cleanup(){}};
 c.ServerManager={instance:{sampleWorldAim(owner,w,out){c.polls++;out.x=mirror?-400:400;out.y=-65;return c.valid;},revokeWorldAim(){c.revoked++;}}};
 c.TargetCacheManager={getCachedEnemy(){return [];}};c.polls=0;c.revoked=0;c.valid=true;
 const f=e.fixture('长枪'),u=f.unit,m=f.man;
 u._parent=world;world.hero=u;u._matrix.a=mirror?-1:1;
 Object.assign(u,{hp:100,Z轴坐标:0,方向:mirror?'左':'右',移动射击:true,自瞄中:true,
   攻击目标:'target',自瞄特效:{索敌距离:1000}});
 c._root.控制目标='hero';const buff={};u.buffManager={getBuffById(){return c.scopeLive?buff:null;}};c.scopeLive=true;
 world.target={_name:'target',_x:mirror?-500:500,_y:5,Z轴坐标:70,hp:100,身高:175};
 c.TacticalAimController.begin(u);
 return {e,c,f,u,m,world,pose(){m.prepareStandardShotPose('射击');}};
}
function test(name,fn){const before=checks;fn();cases.push({name,checks:checks-before});}
for(const kind of ['cowboy','persistent'])for(const mirror of [false,true]){
 test(kind+' '+(mirror?'left':'right')+' real scope basis, ready, pause and expiry',()=>{
  const x=setup(kind,mirror);x.pose();
  ok(x.m.__gunPoseProbe.ready,'actual rig remains ready');ok(x.m.__gunAimBasis.valid,'basis belongs to current solve');
  const s=x.u.__tacticalAimSession;
  eq(s.point.source,'scope-auto');eq(s.point.worldZ,70);ok(Number.isFinite(s.angle.angle),'actual scope computed angle');
  const advances=x.m.__gunPoseProbe.advances;
  for(let i=0;i<6;i++)x.pose();eq(x.m.__gunPoseProbe.advances,advances,'repeated shot preparation never integrates');
  x.c.TacticalAimController.setMouseAim(x.u,true);x.pose();ok(x.c.polls>0,'real rig consumes Host sample');
  const manual=x.c.TacticalAimController.manualShotPoint(x.u,x.m,'长枪');ok(manual,'real solved pose admits manual point');eq(manual.worldZ,0,'empty corridor');
  x.c._root.暂停=true;eq(x.c.TacticalAimController.manualShotPoint(x.u,x.m,'长枪'),null);ok(x.c.revoked>0,'paused pointer revoked');
  x.c._root.暂停=false;x.c.scopeLive=false;x.pose();eq(x.u.__tacticalAimSession,null,'expiry ends the actual rig consumer');
 });
 test(kind+' '+(mirror?'left':'right')+' reject between shoulder and current muzzle, accept distant aim',()=>{
  const x=setup(kind,mirror), {c,u,m,world}=x, tip=m.枪.枪.装扮.枪口位置, point={x:0,y:0};
  tip.localToGlobal(point);world.globalToLocal(point);
  c.ServerManager.instance.sampleWorldAim=(owner,w,out)=>{out.x=point.x;out.y=point.y;return true;};
  c.TacticalAimController.setMouseAim(u,true);
  point.x=mirror?-20:20;x.pose();
  eq(c.TacticalAimController.manualShotPoint(u,m,'长枪'),null,'do not project backwards');
  eq(u.__tacticalAimSession.lastReason,'manual-behind-muzzle');
  point.x=mirror?-400:400;x.pose();
  ok(c.TacticalAimController.manualShotPoint(u,m,'长枪'),'forward point recovers without a new scope');
 });
 test(kind+' '+(mirror?'left':'right')+' canonical replacement and reload handover',()=>{
  const x=setup(kind,mirror);x.c.TacticalAimController.setMouseAim(x.u,true);x.pose();
  const old=x.u.长枪_引用;x.u.长枪_引用={};x.pose();ok(!x.m.__gunPoseProbe.ready,'canonical mismatch blocks firing');
  eq(x.c.TacticalAimController.manualShotPoint(x.u,x.m,'长枪'),null,'cached pointer cannot survive fallback');
  x.u.长枪_引用=old;x.pose();ok(x.m.__gunPoseProbe.ready,'valid attachment can recover');
  x.m.换弹标签=true;x.m.startReloadPose('换弹匣');ok(!x.m.__gunAimBasis.valid,'author reload owns upper');
  eq(x.c.TacticalAimController.manualShotPoint(x.u,x.m,'长枪'),null,'reload has no manual projection');
 });
}
console.log(JSON.stringify({suite:'cfn107-real-aim-rig-integration',passed:true,cases,checks,
 evidence:'Real Cowboy/Persistent/GunPoseMath/TacticalAimController bodies; explicit display and Host ports, not AVM1'}));
