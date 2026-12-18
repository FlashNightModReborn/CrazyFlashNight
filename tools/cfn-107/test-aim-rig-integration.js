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
 test(kind+' '+(mirror?'left':'right')+' equipped passive, both extremes, tuck and muzzle closure',()=>{
  const {u,m,c,f,world,pose}=setup(kind,mirror), holder=m.枪.枪, skin=holder.装扮, tip=skin.枪口位置;
  const put=(o,x,y)=>{o._x=o._matrix.tx=x;o._y=o._matrix.ty=y;};
  // Local pivots from M4A1 + things0 long gun, and AK47 + cowboy's mirrored 80% skin.
  if(kind==='cowboy')put(tip,223.6,-39.15);else{put(tip,246.95,-37.55);put(holder,44.95,-5.5);}
  const dir=mirror?-1:1;u._xscale=100*dir;
  const aim=c.TacticalAimController, b=m.__gunAimBasis;
  let px=400*dir,py=0,trigger=1;
  c.ServerManager.instance.sampleWorldAim=(owner,w,p)=>{ok(owner.worldLeft,'left query negotiated');p.x=px;p.y=py;p.trigger=trigger;return true;};
  c._root._agentHarnessBridge={gunPoseTrial:()=>2};
  u.被动技能={战术目镜:{启用:true,等级:10}};c._root.快捷技能栏2='战术目镜';
  aim.end(u);u.自瞄中=false;c.scopeLive=false;
  const xy=(o,x=0,y=0)=>{const p={x,y};o.localToGlobal(p);world.globalToLocal(p);return p;};
  pose();const pivot=xy(m,b.pivotX,b.pivotY);
  let tucked=false;
  function solve(x,y,back){
   px=x;py=y;
   const recoil=kind==='cowboy'?f.rig._recoil:f.rig._recoil[0];recoil.back=back;recoil.pitch=-2;
   pose();
   const a=xy(tip),d=xy(skin,tip._x+256,tip._y);
   const barrel=Math.atan2(d.y-a.y,dir*(d.x-a.x))*180/Math.PI;
   const path=Math.atan2(py-a.y,dir*(px-a.x))*180/Math.PI;
   ok(m.__gunPoseProbe.ready && b.plan && !b.plan.limited,'ready, within profile');
   if(b.plan.tuck>0)tucked=true;
   ok(aim.manualShotPoint(u,m,'长枪'),'admitted actual muzzle');
   ok(Math.abs(barrel-path)<0.12,'bore ray reaches cursor');
   ok(Math.abs(aim.muzzleRotation(u,tip)-barrel*dir)<0.001,'signed FX after mirror');
   return barrel;
  }
  for(const back of [0,kind==='cowboy'?7.5:20])for(const distance of [100,130,225,510]){
   let last;
   for(let i=-90;i<=90;i++){
    const angle=i*Math.PI/180;
    const value=solve(dir*distance*Math.cos(angle),pivot.y+distance*Math.sin(angle),back);
    ok(last===undefined||Math.abs(value-last)<2.2,'continuous shoulder transition');
    last=value;
   }
  }
  if(kind==='persistent')ok(tucked,'short reach retracts the M4A1');
  const sandbag=solve(dir*118,90,0);ok(sandbag>56&&sandbag<62,'training sandbag');
  trigger=0;pose();eq(aim.held(u),false,'hover cannot shoot');
  u.动作A=true;pose();eq(b.plan,null,'no idle cursor influence on J');
  c.scopeLive=true;u.自瞄中=true;aim.begin(u);pose();eq(u.__tacticalAimSession.point.source,'scope-auto');
  u.动作A=false;c.scopeLive=false;u.自瞄中=false;pose();
  eq(u.__tacticalAimSession.scope,null,'passive recovers after active ends');
  c._root.快捷技能栏2='';pose();eq(u.__tacticalAimSession,null,'unequip ends passive immediately');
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
