'use strict';
// Cross-adapter proof: both real production rigs consume the real scope sampler.
// Display transforms, Host transport and input admission remain explicit ports.
const assert=require('node:assert/strict');
const cowboy=require('./rig-tests'),persistent=require('./persistent-tests');
const BASE='scripts/类定义/org/flashNight/';
let checks=0;const cases=[];
const ok=(v,m)=>{checks++;assert.ok(v,m);};
const eq=(a,b,m)=>{checks++;assert.deepEqual(a,b,m);};
function setup(kind,mirror,mutant){
 const e=(kind==='cowboy'?cowboy:persistent).environment(mutant),{c,rt}=e;
 if(kind==='cowboy')rt.load(BASE+'arki/unit/Action/Shoot/GunRigPolicy.as');
 for(const f of ['arki/scene/StageReturnFlow.as','arki/unit/UnitUtil.as','arki/unit/Action/Shoot/AimPointResolver.as','arki/unit/Action/Shoot/TacticalAimController.as'])rt.load(BASE+f);
 const world=e.clip('gameworld',null);c._root.gameworld=world;world.__combatAdmitted=true;
 c.ShootCore={isPresentationControlled(){return false;},cleanup(){}};
 c.ServerManager={instance:{sampleWorldAim(owner,w,out){c.polls++;out.x=mirror?-400:400;out.y=-65;return c.valid;},revokeWorldAim(){c.revoked++;}}};
 c.TargetCacheManager={findHero(){return null;},getCachedEnemy(){return [];}};c.polls=0;c.revoked=0;c.valid=true;
 const f=e.fixture('长枪'),u=f.unit,m=f.man;
 u.兵种=kind==='cowboy'?'主角-牛仔':'主角-男';
 u._parent=world;world.hero=u;u._matrix.a=mirror?-1:1;
 Object.assign(u,{hp:100,Z轴坐标:0,方向:mirror?'左':'右',移动射击:true,自瞄中:true,
   攻击目标:'target',自瞄特效:{索敌距离:1000}});
 c._root.控制目标='hero';const buff={};u.buffManager={getBuffById(){return c.scopeLive?buff:null;}};c.scopeLive=true;
 world.target={_name:'target',_x:mirror?-500:500,_y:5,Z轴坐标:70,hp:100,身高:175};
 c.TacticalAimController.begin(u);
 return {e,c,f,u,m,world,pose(){m.prepareStandardShotPose('射击');}};
}
function equippedRifle(kind,mirror,mutant){
 const e=setup(kind,mirror,mutant),{m,u,c,world}=e,holder=m.枪.枪,skin=holder.装扮,tip=skin.枪口位置;
 const put=(o,x,y)=>{o._x=o._matrix.tx=x;o._y=o._matrix.ty=y;};
 // Local pivots from M4A1 + things0 long gun, and AK47 + cowboy's mirrored 80% skin.
 if(kind==='cowboy')put(tip,223.6,-39.15);else{put(tip,246.95,-37.55);put(holder,44.95,-5.5);}
 const dir=mirror?-1:1;u._xscale=100*dir;
 const aim=c.TacticalAimController,b=m.__gunAimBasis;
 u.被动技能={战术目镜:{启用:true,等级:10}};c._root.快捷技能栏2='战术目镜';
 aim.end(u);u.自瞄中=false;c.scopeLive=false;
 const xy=(o,x=0,y=0)=>{const p={x,y};o.localToGlobal(p);world.globalToLocal(p);return p;};
 return {...e,aim,b,skin,tip,dir,xy};
}
function test(name,fn){if(require.main!==module)return;const before=checks;fn();cases.push({name,checks:checks-before});}
// Compare the displayed shoulder, elbow and wrist against the authored rack in
// man space. Mirroring the parent must never choose the other elbow locally.
function armParts(kind,rig,hand){
 const a=kind==='cowboy'?null:rig._arms[hand];
 const ids=a?[a.upperIndex,a.foreIndex,a.handIndex]:[4*hand,4*hand+1,4*hand+2];
 return {bind:ids.map(i=>(a?rig._bind:rig._bindMats)[i]),live:ids.map(i=>rig._parts[i]._matrix)};
}
function elbowSide([s,e,w]){
 return Math.sign((w.tx-s.tx)*(e.ty-s.ty)-(w.ty-s.ty)*(e.tx-s.tx));
}
for(const kind of ['cowboy','persistent'])for(const mirror of [false,true]){
 test(kind+' '+(mirror?'left':'right')+' scope primary mirrors before computing the prepared muzzle',()=>{
  const {u,c,m,aim,world,tip,xy,pose,dir,skin}=equippedRifle(kind,mirror);
  u.自瞄中=c.scopeLive=true;u.动作A=true;aim.begin(u);
  const s=u.__tacticalAimSession;let changes=0;
  m.子弹属性={子弹种类:'纵向机枪联弹-加强普通子弹'};
  u.方向改变=d=>{changes++;u.方向=d;u._matrix.a=d==='左'?-1:1;u._xscale=u._matrix.a*100;};
  world.target._x=-dir*420;
  pose();eq(changes,0,'pose without primary authorization cannot turn');
  s.turnToken=m.__gunPoseToken;pose();pose();s.turnToken=null;
  eq(changes,1);eq(u._matrix.a,-dir);ok(m.__gunPoseProbe.ready&&m.__gunAimBasis.plan);ok(s.point.x>0);
  const a=xy(tip),d=xy(skin,tip._x+256,tip._y);
  const bore=Math.atan2(d.y-a.y,-dir*(d.x-a.x)),path=Math.atan2(s.point.worldY-a.y,-dir*(s.point.worldX-a.x));
  ok(Math.abs(bore-path)*180/Math.PI<0.12,'mirrored muzzle matches target');
 });
 test(kind+' '+(mirror?'left':'right')+' M134 selected area and post-pose muzzle agree',()=>{
  const {u,c,m,aim,world,tip,xy,pose,dir,skin}=equippedRifle(kind,mirror);
  // things/LIBRARY/1.枪械相关/长枪/枪-长枪-M134.xml, frame 1.
  tip._x=tip._matrix.tx=320.5;tip._y=tip._matrix.ty=38.25;
  u.自瞄中=c.scopeLive=true;u.动作A=true;aim.begin(u);
  m.子弹属性={子弹种类:'纵向机枪联弹-加强普通子弹'};
  const s=u.__tacticalAimSession,t=world.target;
  let reads=0;
  Object.assign(t,{_x:dir*210,_y:220,Z轴坐标:220,area:{getRect(w){
   eq(w,world);reads++;return {xMin:mirror?-265:224,xMax:mirror?-224:265,yMin:161,yMax:221};
  }}});
  pose();
  eq(reads,1,'one live box per preparation');ok(m.__gunPoseProbe.ready);
  eq([s.point.worldX,s.point.worldY,s.point.worldZ],[dir*228,165,220]);
  const a=xy(tip),d=xy(skin,tip._x+256,tip._y);
  const bore=Math.atan2(d.y-a.y,dir*(d.x-a.x)),path=Math.atan2(165-a.y,228-dir*a.x);
  ok(Math.abs(bore-path)*180/Math.PI<0.12,'prepared barrel follows the corrected point');
  if(kind==='persistent')ok(a.y>u.Z轴坐标,'fixture produces a low tip after preparation');
 });
 test(kind+' '+(mirror?'left':'right')+' automatic facing, deadband and keyboard/scope ownership',()=>{
  const {c,u,m,pose,world}=setup(kind,mirror),aim=c.TacticalAimController,dir=mirror?-1:1;
  let x=dir*400,turn=2,trigger=0,changes=0;
  u.被动技能={战术目镜:{启用:true,等级:10}};c._root.快捷技能栏2='战术目镜';
  c.ServerManager.instance.sampleWorldAim=(o,w,p)=>{ok(o.worldBoth);p.x=x;p.y=-340;p.turn=turn;p.trigger=trigger;return true;};
  u.方向改变=d=>{changes++;u.方向=d;u._matrix.a=d==='左'?-1:1;u._xscale=u._matrix.a*100;};
  aim.end(u);u.自瞄中=false;c.scopeLive=false;pose();
  x=-dir*4;pose();eq(changes,0);eq(u.__tacticalAimSession.point.worldX,0);
  x=-dir*400;pose();eq(changes,1);ok(m.__gunAimBasis.plan&&m.__gunPoseProbe.ready);
  eq(u._matrix.a,-dir);ok(u.__tacticalAimSession.point.x>0,'new mirror before same tick solve');
  x=dir*6;pose();eq(changes,1);x=dir*400;turn=0;trigger=1;pose();eq(changes,1);eq(aim.held(u),false);
  turn=1;trigger=0;pose();eq(changes,1);trigger=1;pose();eq(changes,2);ok(aim.manualShotPoint(u,m,'长枪'));
  x=-dir*400;u.锁定方向=true;pose();eq(changes,2);u.锁定方向=false;u.动作A=true;pose();eq(changes,2);
  u.动作A=false;c.scopeLive=true;u.自瞄中=true;trigger=0;turn=2;aim.begin(u);pose();
  eq(changes,2);eq(u.__tacticalAimSession.point.source,'scope-auto');
  trigger=1;pose();eq(changes,3);eq(u.攻击目标,'target');eq(world.target.Z轴坐标,70);
 });
 test(kind+' '+(mirror?'left':'right')+' both actions stay admitted through full mouse circles',()=>{
  const {u,c,m,f,pose,aim,b,skin,tip,dir,xy}=equippedRifle(kind,mirror);
  const cow=kind==='cowboy';
  let x=dir*400,y=0,changes=0,sub=false;
  c.ServerManager.instance.sampleWorldAim=(o,w,p)=>{Object.assign(p,{x,y,turn:2,trigger:+!sub,secondary:+sub});return true;};
  u.长枪副武器配置={};u.长枪副武器状态={};
  u.方向改变=name=>{changes++;u._matrix.a=name==='左'?-1:1;u.方向=name;u._xscale=100*u._matrix.a;};
  pose();
  const origin=xy(m,b.pivotX,b.pivotY);
  for(const slot of ['长枪','长枪副武器'])for(const back of [0,cow?7.5:20])for(const distance of [100,130,225,510]){
   const start=changes;sub=slot==='长枪副武器';
   for(let i=0;i<=360;i++){
    x=dir*distance*Math.cos(i*Math.PI/180);y=origin.y+distance*Math.sin(i*Math.PI/180);
    const recoil=cow?f.rig._recoil:f.rig._recoil[0];recoil.back=back;recoil.pitch=-2;
    pose();
    const p=aim.manualShotPoint(u,m,slot),sign=u._matrix.a;
    ok(m.__gunPoseProbe.ready&&b.plan&&!b.plan.limited&&p,'no gap through vertical');
    ok(Math.abs(x)<=8||sign===Math.sign(x),'facing tracks raw pointer');
    ok(Math.abs(p.worldX-x)<=8,'only the deadband may clamp X');
    const a=xy(tip),t=xy(skin,tip._x+256,tip._y);
    const bore=Math.atan2(t.y-a.y,sign*(t.x-a.x)),path=Math.atan2(p.worldY-a.y,sign*(p.worldX-a.x));
    ok(Math.abs(bore-path)*180/Math.PI<0.12,'projected direction follows the live muzzle');
   }
   eq(changes-start,2,'one flip per crossing');
  }
 });
 test(kind+' '+(mirror?'left':'right')+' level shot restores both authored arms',()=>{
  const {u,c,f,m,pose}=setup(kind,mirror);
  c.TacticalAimController.end(u);u.自瞄中=false;c.scopeLive=false;
  pose();
  ok(m.__gunPoseProbe.ready&&!m.__gunAimBasis.plan,'neutral rack without a target');
  for(const hand of [0,1]){
   const {bind,live}=armParts(kind,f.rig,hand);
   for(const i of [0,1,2]){
    const err=Math.hypot(live[i].tx-bind[i].tx,live[i].ty-bind[i].ty);
    ok(err<1e-6,kind+' arm '+hand+' '+['shoulder','elbow','wrist'][i]+' bind error '+err);
   }
  }
 });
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
  const {u,c,m,f,pose,aim,b,skin,tip,dir,xy}=equippedRifle(kind,mirror);
  let px=400*dir,py=0,trigger=1;
  c.ServerManager.instance.sampleWorldAim=(owner,w,p)=>{ok(owner.worldBoth,'two lanes negotiated');p.x=px;p.y=py;p.trigger=trigger;return true;};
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
   for(const hand of [0,1]){
    const {bind,live}=armParts(kind,f.rig,hand);
    eq(elbowSide(live),elbowSide(bind),'elbow stays on authored side through pitch and kick');
   }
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

// Real M1911 and Glock 18 muzzle and holder pivots from things + things0.
// Use the generated cowboy author matrices, including the actual revolver scale.
// Flash display and transport remain explicit adapters. Native tests cover ownership.
function cowboyPistols(c,f,mode){
 const fs=require('node:fs'),m=f.man;
 const xml=fs.readFileSync('flashswf/arts/new/素材库-牛仔支线/LIBRARY/主角模板牛仔/动作/CFN107-'+mode+'.xml','utf8');
 const names=['nearHand','nearUpper','nearFore','枪','head','body','farHand','farFore','farUpper'];
 if(mode==='双枪')names.push('枪2');
 for(const name of names){
  const row=xml.match(new RegExp('<DOMSymbolInstance [^>]*name="'+name+'">\\s*<matrix>\\s*<Matrix ([^>]*)/>'));
  ok(row,'first authored transform for '+name);
  const values=Object.fromEntries([...row[1].matchAll(/(\w+)="([^"]+)"/g)].map(m=>[m[1],Number(m[2])]));
  m[name]._matrix=Object.assign(new c.Matrix(),values);
 }
 Object.assign(m._matrix,{a:1,b:0,c:0,d:1,tx:0,ty:0});
 f.unit.兵种='主角-牛仔';
 m.__gunPoseToken.cowboy=true;
 f.rig=m.__persistentGunRig=new c.PersistentGunRig(f.unit,m,mode,m.__gunPoseToken);
}
// Shared real-geometry fixture for focused regression suites. Transport and
// MovieClip matrices remain explicit ports; no copied production solver here.
function pistolFixture(mode='双枪',isCowboy=false,mirror=false,mutant){
 const e=persistent.environment(mutant),{c,rt}=e,r=c._root;
 for(const file of ['arki/scene/StageReturnFlow.as','arki/unit/UnitUtil.as','arki/unit/Action/Shoot/TacticalAimController.as'])rt.load(BASE+file);
 const world=e.clip('gameworld',null);r.gameworld=world;world.__combatAdmitted=true;
 c.ShootCore={isPresentationControlled(){return false;},cleanup(){}};
 c.TargetCacheManager={getCachedEnemy:()=>[]};
 const f=e.fixture(mode),u=f.unit,m=f.man,aim=c.TacticalAimController;
 if(isCowboy)cowboyPistols(c,f,mode);
 const b=m.__gunAimBasis,dual=mode==='双枪',slots=dual?['手枪','手枪2']:[mode];
 const put=(o,x,y)=>{o._x=o._matrix.tx=x;o._y=o._matrix.ty=y;};
 for(let k=0;k<slots.length;k++){
  const holder=(k?m.枪2:m.枪).枪,skin=holder.装扮;
  if(isCowboy){put(holder,0,0);put(skin.枪口位置,99.35,-28);}
  else if(slots[k]==='手枪'){put(holder,28.5,-4.5);put(skin.枪口位置,67.9,-25.2);}
  else {put(holder,0,0);put(skin.枪口位置,77.5,-23.7);}
 }
 const dir=mirror?-1:1;u._parent=world;world.hero=u;u._matrix.a=dir;u._xscale=100*dir;
 Object.assign(u,{hp:100,Z轴坐标:0,方向:mirror?'左':'右',移动射击:true,自瞄中:false,被动技能:{战术目镜:{启用:true,等级:10}}});
 const input={x:200*dir,y:-90,turn:2,trigger:0,secondary:0,valid:true,changes:0};
 u.方向改变=side=>{u.方向=side;u._matrix.a=side==='左'?-1:1;u._xscale=100*u._matrix.a;input.changes++;};
 c.ServerManager={instance:{sampleWorldAim(owner,w,out){if(!input.valid)return false;Object.assign(out,input);return true;},revokeWorldAim(){}}};
 r.控制目标=u._name;r.快捷技能栏2='战术目镜';
 const xy=(o,x=0,y=0)=>{const p={x,y};o.localToGlobal(p);world.globalToLocal(p);return p;};
 return {e,c,rt,f,u,m,rig:f.rig,world,aim,b,dir,xy,input,pose(){m.prepareStandardShotPose('射击');}};
}
// Both hands project to the same pointer through their own transforms.
for(const isCowboy of [true,false])for(const mode of ['手枪','手枪2','双枪'])for(const mirror of [false,true]){
 test((isCowboy?'cowboy ':'hero ')+mode+' '+(mirror?'left':'right')+' two directions and independent live origins',()=>{
  const {c,f,u,m,aim,b,world,dir,xy,input}=pistolFixture(mode,isCowboy,mirror);
  const dual=mode==='双枪',slots=dual?['手枪','手枪2']:[mode];
  let x=200,y=-90,changes=0;
  u.方向改变=side=>{u.方向=side;u._matrix.a=side==='左'?-1:1;u._xscale=100*u._matrix.a;changes++;};
  c.ServerManager.instance.sampleWorldAim=(owner,w,out)=>{Object.assign(out,{x,y,turn:2,trigger:1,secondary:dual?1:0});return true;};
  let misses=0,max=0,worst;
  for(const distance of [130,260,510])for(const walking of [false,true])for(const kick of [0,isCowboy?4.5:15]){
   const before=changes;
   u.状态=mode+(walking?'行走':'站立');
   for(let i=0;i<=360;i+=2){
    x=dir*distance*Math.cos(i*Math.PI/180);y=-98+distance*Math.sin(i*Math.PI/180);
    f.rig._recoil[0].back=kick;f.rig._recoil[1].back=kick/2;
    f.rig._recoil[0].pitch=-2;f.rig._recoil[1].pitch=-1;
    m.prepareStandardShotPose('射击');
    if(!dual&&!isCowboy&&Math.abs(x)<8&&y>0){
     // Project the bind-pose belt centre through the live chest. Its horizontal
     // offset from the pelvis catches a gap even when both wrists hit the gun.
     const { _bind:bind,_index:idx }=f.rig,body=bind[idx.body],hip=bind[idx.pelvis];
     const dx=hip.tx-body.tx,dy=hip.ty-body.ty,det=body.a*body.d-body.b*body.c;
     const waist=xy(m.body,(body.d*dx-body.c*dy)/det,(body.a*dy-body.b*dx)/det);
     const error=Math.abs(waist.x-xy(m.pelvis).x);
     ok(error<2,'belt alignment at vertical aim '+mode+' '+error);
    }
    for(let k=0;k<slots.length;k++){
     const p=aim.manualShotPoint(u,m,slots[k]),gun=k?m.枪2:m.枪,skin=gun.枪.装扮,tip=skin.枪口位置;
     if(!p||!m.__gunPoseProbe.ready){if(!misses)worst={mode,i,k,walking,kick,distance,why:u.__tacticalAimSession?.lastReason};misses++;continue;}
     const a=xy(tip),t=xy(skin,tip._x+256,tip._y),vx=t.x-a.x,vy=t.y-a.y,ax=p.worldX-a.x,ay=p.worldY-a.y;
     const err=Math.abs(Math.atan2(vx*ay-vy*ax,vx*ax+vy*ay))*180/Math.PI;
     if(err>max){max=err;if(!misses)worst={mode,i,k,walking,kick,distance,max};}
     ok(Math.abs(x)<=8||Math.sign(x)===u._matrix.a,'turn against raw pointer');
    }
   }
   eq(changes-before,2,'one turn per crossing');
  }
  ok(!misses && max<0.15,JSON.stringify({misses,max,worst}));
 });
}

// Real rigs, including the separate cowboy rifle. Time advances independently
// of render count so a gun cannot fall asleep between prepare and emission.
for(const kind of ['hero','cowboy'])for(const mode of ['长枪','手枪','手枪2','双枪']){
 test(kind+' '+mode+' cursor sleep, grip identity, keyboard and first mouse wake',()=>{
  const cow=kind==='cowboy', rifle=mode==='长枪', special=cow&&rifle;
  const ctx=equippedRifle(special?'cowboy':'hero',false),{e,c,world,aim}=ctx;
  const f=rifle?ctx.f:e.fixture(mode),{unit:u,man:m}=f;
  if(!rifle&&cow)cowboyPistols(c,f,mode);
  const rig=f.rig,probe=m.__gunPoseProbe,clock=c._root.帧计时器;
  const gun=m.枪,skin=gun.枪.装扮,token=m.__gunPoseToken;
  u._parent=world;world.hero=u;c._root.控制目标=u._name;
  Object.assign(u,{hp:100,Z轴坐标:0,方向:'右',移动射击:true,自瞄中:false,被动技能:{战术目镜:{启用:true,等级:10}}});
  let live=false,trigger=0,secondary=0,x=380,turns=0;
  u.方向改变=side=>{u.方向=side;u._matrix.a=side==='左'?-1:1;turns++;};
  c.ServerManager.instance.sampleWorldAim=(_,w,out)=>{
   if(!live)return false;
   Object.assign(out,{x,y:-70,turn:2,trigger,secondary});return true;
  };
  const step=(n=0)=>{clock.当前帧数+=n;special?rig.applyPose():rig.syncPose();ok(probe.ready,'ready at '+clock.当前帧数);return probe.restPhase;};
  const coord=()=>[gun._matrix.tx,gun._matrix.ty,gun._matrix.a,gun._matrix.b];
  const lead=rifle?44:43,tail=13;
  eq(step(),0);const initial=coord();
  eq(step(lead-1),0);eq(step(1),1);eq(step(tail-1),1);eq(step(1),2);
  const low=coord();ok(low[1]>initial[1]+1,'gun lowers on a live grip');
  eq(step(16),2);const half=coord()[1];eq(step(16),2);ok(low[1]>half&&half>coord()[1],'continuous breath');eq(step(32),2);eq(coord(),low);
  eq(m.枪===gun&&gun.枪.装扮===skin&&m.__gunPoseToken===token,true);
  const fallback=probe.fallbacks;
  if(!rifle&&mode!=='双枪'){
   u.__手枪搓招方向守卫={};eq(step(),0);delete u.__手枪搓招方向守卫;
   u.__手枪搓招输入={};eq(step(90),0);delete u.__手枪搓招输入;
  }
  live=true;x=-400;eq(step(100),!rifle&&mode!=='双枪'?0:3);eq(turns,1);eq(step(100),0);
  live=false;x=400;eq(step(1),1);eq(step(17),2);eq(turns,1);
  const s=u.__tacticalAimSession;ok(!s.manualValid&&!s.trigger&&!s.secondary&&!s.mouseFacing);
  u.动作A=true;eq(step(),0);eq(step(115),0);u.动作A=false;
  u.动作B=true;eq(step(115),0);u.动作B=false;
  eq(step(lead),1);u.状态=mode+'行走';eq(step(1),0);
  u.状态=mode+'站立';eq(step(lead),1);eq(step(tail),2);
  m.prepareStandardShotPose(mode==='双枪'?'射击2':'射击');
  eq(probe.restPhase,0);ok(probe.ready);eq(coord(),initial,'keyboard restores firing matrix before muzzle lookup');
  if(special){rig._upperState='idle';}
  eq(step(lead),1);eq(step(tail),2);
  live=true;trigger=1;secondary=mode==='双枪'?1:0;
  m.prepareStandardShotPose('射击');
  eq(probe.restPhase,0);eq(turns,2);ok(s.trigger&&s.manualValid);if(secondary)ok(s.secondary);
  eq(step(300),0);eq(probe.fallbacks,fallback,'no authored fallback on rest or wake');
  if(rifle){
   live=false;trigger=0;u.自瞄中=true;c.scopeLive=true;aim.end(u);aim.begin(u);
   eq(step(120),0);eq(step(120),0);ok(u.__tacticalAimSession.scope!=null);
  }
 });
}

// Compare each sampled pose against its real source/destination, including
// both sides of the mirror. The simulated display port counts local matrices.
for(const kind of ['hero','cowboy'])for(const mode of ['长枪','手枪','手枪2','双枪']){
 test(kind+' '+mode+' continuous rest, moving grip, reverse and same-tick interruption',()=>{
  const cow=kind==='cowboy',rifle=mode==='长枪',special=cow&&rifle,dual=mode==='双枪';
  const ctx=equippedRifle(special?'cowboy':'hero',false),{e,c,world,aim}=ctx;
  const f=rifle?ctx.f:e.fixture(mode),{unit:u,man:m}=f;
  if(!rifle&&cow)cowboyPistols(c,f,mode);
  const r=f.rig,tr=r._transition,pr=m.__gunPoseProbe,clock=c._root.帧计时器,token=m.__gunPoseToken;
  const guns=dual?[m.枪,m.枪2]:[m.枪],skins=guns.map(g=>g.枪.装扮);
  u._parent=world;world.hero=u;c._root.控制目标=u._name;
  Object.assign(u,{hp:100,Z轴坐标:0,方向:'右',移动射击:true,自瞄中:false,被动技能:{战术目镜:{启用:true,等级:10}}});
  let live=true,x=400,y=-70,button=0;
  c.ServerManager.instance.sampleWorldAim=(_,w,p)=>{
   if(!live)return false;
   Object.assign(p,{x,y,turn:2,trigger:button===1?1:0,secondary:button===2?1:0});return true;
  };
  const pose=(n=1)=>{
   clock.当前帧数+=n;
   special?r.applyPose():r.syncPose();
   ok(pr.ready && token===m.__gunPoseToken && guns.every((g,i)=>g.枪.装扮===skins[i]),'same placement ready');
   return pr.restPhase;
  };
  const take=()=>guns.map(g=>{const a=g._matrix;return [a.a,a.b,a.c,a.d,a.tx,a.ty];});
  const turn=(a,b)=>Math.atan2(a[0]*b[1]-a[1]*b[0],a[0]*b[0]+a[1]*b[1])*180/Math.PI;
  const poseError=(a,b)=>Math.max(...a.flatMap((row,i)=>row.map((v,j)=>Math.abs(b[i][j]-v))));
  const validate=()=>{
   for(const mat of tr._live)ok(Number.isFinite(mat.tx+mat.ty)&&Math.abs(mat.a*mat.d-mat.b*mat.c)>0.01,'no collapsed or invalid part');
   for(const arm of [tr._near,tr._far]){
    const [a,b,h]=[arm.u,arm.f,arm.h].map(i=>tr._live[i]);
    ok(Math.abs(Math.hypot(a.tx-b.tx,a.ty-b.ty)-arm.upper)<.0001,'upper length');
    ok(Math.abs(Math.hypot(h.tx-b.tx,h.ty-b.ty)-arm.lower)<.0001,'forearm length');
    if(rifle)ok(Math.hypot(h.tx-arm.wx,h.ty-arm.wy)<.0001,'shared foregrip');
   }
   if(!cow){
    const [a,b]=[tr._id.nearFoot,tr._id.farFoot];
    const locked=i=>[tr._from[i],tr._to[i]].some(v=>Math.hypot(v.tx-tr._live[i].tx,v.ty-tr._live[i].ty)<1e-6);
    ok(locked(a)||locked(b),'a foot remains planted');
   }
  };
  function interrupt(buttonId,goal){
   const now=clock.当前帧数;
   live=true;button=buttonId;
   m.prepareStandardShotPose(button===2?'射击2':'射击');
   ok(pr.ready&&pr.restPhase===0&&clock.当前帧数===now,'no wait for a firing pose');
   ok(poseError(take(),goal)<1e-5,'matches uninterrupted live aim before muzzle query');
   ok(button===2?u.__tacticalAimSession.secondary:u.__tacticalAimSession.trigger,'first admitted input survives');
   button=0;
   if(special)r._upperState='idle';
   eq(pose(100),0);
  }
  pose();
  for(const side of [1,-1])for(const sign of [-1,1]){
   x=side*10;y=-80+sign*510;u.方向=side===1?'右':'左';u._matrix.a=side;u._xscale=100*side;
   live=true;eq(pose(100),0);
   const goal=take(),ticks=sign<0?18:14;
   let prev=goal;
   live=false;
   for(let i=1;i<=ticks;i++){
    const phase=pose();
    eq(phase,i===ticks?2:1);
    const cur=take();
    for(let h=0;h<cur.length;h++){
     const d=turn(prev[h],cur[h]);
     ok(Math.abs(d)<17 && sign*d<=.0001,'front arc without an upward bounce or snap '+[sign,i,h,d]);
    }
    if(phase===1)validate();
    pose(0);ok(poseError(take(),cur)<1e-7,'same frame has no second advance');
    prev=cur;
   }
   const settled=take();
   eq(pose(32),2);ok(Math.abs(take()[0][5]-settled[0][5])>.4);
   eq(pose(32),2);ok(poseError(take(),settled)<1e-6);
   live=true;prev=take();
   for(let i=1;i<=10;i++){
    eq(pose(),i===10?0:3);
    const cur=take();
    ok(cur.every((v,h)=>Math.abs(turn(prev[h],v))<31),'hover recovery smooth');
    if(i!==10)validate();
    prev=cur;
   }
   ok(poseError(take(),goal)<1e-5,'live destination recovered');
   live=false;pose();pose(6);const mid=take();
   live=true;eq(pose(),3);
   const reverse=take();ok(Math.abs(turn(mid[0],reverse[0]))<17,'reversal from current grip');
   live=false;eq(pose(),1);ok(Math.abs(turn(reverse[0],take()[0]))<17,'reverse again');
   interrupt(dual?2:1,goal);
   for(const frame of [1,5,ticks-1,ticks,ticks+1,ticks+5]){
    live=false;eq(pose(),1);
    if(frame>1)pose(Math.min(ticks,frame)-1);
    if(frame>ticks){live=true;eq(pose(),3);if(frame>ticks+1)pose(frame-ticks-1);}
    interrupt(dual&&frame%2?2:1,goal);
   }
  }
  eq(pr.transitionFallbacks,0,'no impossible foregrip');
  live=false;eq(pose(),1);pose(8);u.动作A=true;eq(pose(0),0);u.动作A=false;
  if(!rifle&&!dual){
   eq(pose(50),1);u.__手枪搓招方向守卫={};eq(pose(0),0);delete u.__手枪搓招方向守卫;
  }
  if(rifle){
   eq(pose(50),1);u.自瞄中=true;c.scopeLive=true;aim.end(u);aim.begin(u);
   eq(pose(0),0);ok(u.__tacticalAimSession.scope!=null,'scope immediately owns presentation');
  }
 });
}

if(require.main===module)console.log(JSON.stringify({suite:'cfn107-real-aim-rig-integration',passed:true,cases,checks,
 evidence:'Real Cowboy/Persistent/GunPoseMath/TacticalAimController bodies; explicit display and Host ports, not AVM1'}));

module.exports={setup,equippedRifle,cowboyPistols,pistolFixture,armParts,elbowSide};
