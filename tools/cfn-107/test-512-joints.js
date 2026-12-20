'use strict';
// #512: real authored joint coordinates and production branch selection.
// Source execution is not CS6/AVM1, display-list or visual acceptance.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {pistolFixture,equippedRifle,armParts,elbowSide}=require('./test-aim-rig-integration');
const {sourceTransform,option}=require('./issue512-source');
const mutant=sourceTransform(option('--baseline'),option('--snapshot'));
let checks=0;const cases=[];
function ok(v,m){checks++;assert.ok(v,m);}
function near(a,b,m,tolerance=1e-6){ok(Number.isFinite(a)&&Math.abs(a-b)<tolerance,m+' ('+a+' / '+b+')');}
function test(name,fn){const start=checks,metrics={};try{fn(metrics);cases.push({name,passed:true,checks:checks-start,metrics});}
 catch(error){cases.push({name,passed:false,checks:checks-start,metrics,error:error.message});}}
function fixture(mode,cowboy=false,mirror=false){
 if(mode!=='长枪')return pistolFixture(mode,cowboy,mirror,mutant);
 const x=equippedRifle(cowboy?'cowboy':'hero',mirror,mutant),input={x:400*x.dir,y:-70,valid:true,turn:2,trigger:0,secondary:0};
 x.c.ServerManager.instance.sampleWorldAim=(o,w,p)=>{if(!input.valid)return false;Object.assign(p,input);return true;};
 return {...x,rig:x.f.rig,input};
}
function arm(x,hand,cowboyRifle=false){return armParts(cowboyRifle?'cowboy':'hero',x.rig,hand);}
function neutral(x){x.input.valid=false;x.u.动作A=false;x.u.动作B=false;x.pose();}
function distance(a,b){return Math.hypot(a.tx-b.tx,a.ty-b.ty);}
function liveJoints(x,hand,cowboyRifle=false){return arm(x,hand,cowboyRifle).live.map(m=>({tx:m.tx,ty:m.ty}));}
function assertSides(x,cowboyRifle=false){
 for(const hand of [0,1]){const row=arm(x,hand,cowboyRifle);ok(elbowSide(row.live)===elbowSide(row.bind),'arm '+hand+' stays on authored local side');}
}

for(const cowboy of [false,true])for(const mode of ['长枪','手枪','手枪2','双枪'])for(const mirror of [false,true]){
 const label=(cowboy?'cowboy ':'hero ')+mode+' '+(mirror?'left':'right'),special=cowboy&&mode==='长枪';
 test(label+' zero target restores shoulder, elbow and wrist',metrics=>{
  const x=fixture(mode,cowboy,mirror);neutral(x);
  ok(x.m.__gunPoseProbe.ready,'neutral production pose is ready');
  metrics.arms=[0,1].map(hand=>{const r=arm(x,hand,special);return {
   hand,bind:r.bind.map(m=>[m.tx,m.ty]),live:r.live.map(m=>[m.tx,m.ty]),
   errors:r.bind.map((b,i)=>distance(b,r.live[i])),bindSide:elbowSide(r.bind),liveSide:elbowSide(r.live)};});
  for(const row of metrics.arms){for(const error of row.errors)ok(error<1e-6,'authored arm '+row.hand+' point error '+error);
   ok(row.bindSide===row.liveSide,'same authored elbow side');}
 });
 test(label+' same bore keyboard/mouse handover keeps all three joints',metrics=>{
  const x=fixture(mode,cowboy,mirror),dual=mode==='双枪';neutral(x);
  metrics.hands=[];
  for(const hand of dual?[0,1]:[0]){
   neutral(x);const before=liveJoints(x,hand,special),gun=hand?x.m.枪2:x.m.枪,skin=gun.枪.装扮,tip=skin.枪口位置;
   const point=x.xy(skin,tip._x+10000,tip._y);
   Object.assign(x.input,{valid:true,x:point.x,y:point.y,trigger:hand===0?1:0,secondary:hand===1?1:0});
   // Only the selected mouse hand takes ownership; the other hand stays keyboard-owned.
   x.u.动作A=hand===1;x.u.动作B=dual&&hand===0;x.pose();
   const active=liveJoints(x,hand,special),basis=hand?x.b.second:x.b;
   const delta=before.map((a,i)=>distance(a,active[i]));metrics.hands.push({hand,angle:basis.plan&&basis.plan.angle,jointDeltas:delta});
   ok(x.m.__gunPoseProbe.ready&&basis.plan,'selected hand has a current plan');
   for(const v of delta)ok(v<1e-5,'zero-turn handover must not move joints: '+v);
   assertSides(x,special);
   neutral(x);const after=liveJoints(x,hand,special);for(let i=0;i<3;i++)ok(distance(after[i],before[i])<1e-5,'plan exit returns same local joints');
  }
 });
}

test('near-collinear defaults are per arm; significant negative bind remains negative',metrics=>{
 const x=fixture('双枪'),r=x.rig;
 const s=r._bind[r._index.nearUpper],e=r._bind[r._index.nearFore],w=r._bind[r._index.nearHand];
 s.tx=s.ty=0;e.tx=10;w.tx=20;w.ty=0;metrics.samples=[];
 for(const tiny of [-0.000001,0,0.000001])for(const expected of [-1,1]){
  e.ty=tiny;const a=r.makeArm('nearUpper','nearFore','nearHand',expected);
  metrics.samples.push({tiny,expected,actual:a.bend});ok(a.bend===expected,'tiny drawing error cannot choose the refolding side');
 }
 for(const y of [-5,5]){e.ty=y;const a=r.makeArm('nearUpper','nearFore','nearHand',-Math.sign(y));
  ok(a.bend===Math.sign(y),'clear authored side wins over a default');}
});

test('nearly straight dual far arm refolds on cached side and never admits clipped wrist',metrics=>{
 const x=fixture('双枪'),r=x.rig,a=r._arms[1];neutral(x);
 metrics.bindMargin=a.upper+a.lower-Math.hypot(a.wx-a.sx,a.wy-a.sy);
 near(metrics.bindMargin,0.0016833963630631388,'real dual far-arm stretch margin',1e-9);
 const vx=a.wx-a.sx,vy=a.wy-a.sy,len=Math.hypot(vx,vy),target=a.target,side=a.bend;
 for(const inset of [0.0001,0.001,0.1,8,0.1,0.0001]){
  const reach=a.upper+a.lower-inset;
  Object.assign(target,{sx:a.sx,sy:a.sy,wx:a.sx+vx*reach/len,wy:a.sy+vy*reach/len});
  ok(r.solveArm(1,0,0),'reachable refold');
  const sol=a.solution;
  near(Math.hypot(sol.elbowX-target.sx,sol.elbowY-target.sy),a.upper,'upper length');
  near(Math.hypot(sol.wristX-sol.elbowX,sol.wristY-sol.elbowY),a.lower,'lower length');
  ok(Math.sign((sol.wristX-target.sx)*(sol.elbowY-target.sy)-(sol.wristY-target.sy)*(sol.elbowX-target.sx))===side,'cached side after extension');
 }
 const before=r._write.map(m=>[m.a,m.b,m.c,m.d,m.tx,m.ty]);
 target.wx=a.sx+vx*(a.upper+a.lower+0.001)/len;target.wy=a.sy+vy*(a.upper+a.lower+0.001)/len;
 ok(!r.solveArm(1,0,0),'successful but clipped math solution is not a valid held arm');
 ok(a.solution.valid&&!a.solution.reachable,'distinguish math success from strict reachability');
 assert.deepEqual(r._write.map(m=>[m.a,m.b,m.c,m.d,m.tx,m.ty]),before);checks++;
});

for(const mirror of [false,true])test('rifle knee threshold both directions '+(mirror?'left':'right'),metrics=>{
 const x=fixture('长枪',false,mirror),r=x.rig;metrics.rows=[];
 for(const y of [-21,-20,-21,-20]){
  Object.assign(x.input,{x:180*x.dir,y,valid:true});x.pose();
  ok(x.m.__gunPoseProbe.ready,'standing down-aim remains ready');
  const knees=[],sides=[],footErrors=[];
  for(const ids of [[3,1,2],[6,4,5]]){
   const bind=ids.map(i=>({tx:r._lower.bind[i][4],ty:r._lower.bind[i][5]}));
   const live=ids.map(i=>x.m[r._lower.names[i]]._matrix);
   knees.push([live[1].tx,live[1].ty]);
   footErrors.push(distance(live[2],bind[2]));
   sides.push({bind:elbowSide(bind),live:elbowSide(live)});
  }
  metrics.rows.push({y,drop:x.b.plan.dy*0.8,knees,sides,footErrors});
 }
 metrics.maxJump=[0,1].map(h=>Math.max(...metrics.rows.slice(1).map((v,i)=>Math.hypot(v.knees[h][0]-metrics.rows[i].knees[h][0],v.knees[h][1]-metrics.rows[i].knees[h][1]))));
 for(const row of metrics.rows){for(const v of row.footErrors)ok(v<1e-6,'both feet remain planted');
  for(const side of row.sides)ok(side.bind===side.live,'knee side follows the standing artwork');}
 for(const jump of metrics.maxJump)ok(jump<0.1,'one-pixel threshold crossing cannot flip a knee: '+jump);
});

for(const mode of ['长枪','手枪','手枪2','双枪'])test(mode+' standing down-aim keeps knees and walking retains authored legs',metrics=>{
 const x=fixture(mode),r=x.rig;metrics.samples=0;
 for(const y of [-40,-21,-20,0,80,150]){
  Object.assign(x.input,{valid:true,x:180,y});x.pose();ok(x.m.__gunPoseProbe.ready,'valid down-aim');
  for(const ids of [[3,1,2],[6,4,5]]){
   const bind=ids.map(i=>({tx:r._lower.bind[i][4],ty:r._lower.bind[i][5]})),live=ids.map(i=>x.m[r._lower.names[i]]._matrix);
   ok(elbowSide(live)===elbowSide(bind),'standing knee side');
   near(live[2].tx,bind[2].tx,'standing foot X');near(live[2].ty,bind[2].ty,'standing foot Y');
  }
  metrics.samples++;
 }
 x.u.状态=mode+'行走';
 for(const frame of [0,3,7,11,17,21]){
  r._walkFrame=frame;x.pose();ok(x.m.__gunPoseProbe.ready,'walking pose');
  for(let i=0;i<r._lower.names.length;i++){
   const live=x.m[r._lower.names[i]]._matrix,row=r._lower.walk[i][frame];
   ['a','b','c','d','tx','ty'].forEach((k,j)=>near(live[k],row[j],'unchanged authored walk '+frame+' '+i+' '+k));
  }
 }
});

for(const mode of ['长枪','手枪','手枪2','双枪'])test(mode+' standing/walking keyboard tiers and repeated recoil keep selected side',metrics=>{
 const x=fixture(mode),r=x.rig,clock=x.c._root.帧计时器,dual=mode==='双枪';x.input.valid=false;x.u.动作A=true;x.u.动作B=dual;
 const targets=r._arms.map(a=>a.target),outputs=r._arms.map(a=>a.solution),writes=r._write.slice();metrics.frames=0;
 for(const walking of [false,true])for(const tier of ['射击','上射击','下射击']){
  x.u.状态=mode+(walking?'行走':'站立');
  for(let frame=0;frame<12;frame++){
   x.m.prepareStandardShotPose(tier);if(dual)x.m.prepareStandardShotPose(tier+'2');
   ok(x.m.__gunPoseProbe.ready,'tier pose reachable');assertSides(x);
   if(frame%3===0){const slot=dual?'手枪':mode;x.m.commitGunPoseShot(slot,x.u[slot],x.m.__gunPoseToken,1);
    if(dual)x.m.commitGunPoseShot('手枪2',x.u.手枪2,x.m.__gunPoseToken,1);}
   clock.当前帧数++;r.tick();ok(x.m.__gunPoseProbe.ready,'recoil recovery pose reachable');assertSides(x);metrics.frames++;
  }
 }
 for(let i=0;i<2;i++){ok(r._arms[i].target===targets[i]&&r._arms[i].solution===outputs[i],'output bags reused');}
 for(let i=0;i<writes.length;i++)ok(r._write[i]===writes[i],'matrix outputs reused');
});

test('rejected arm staging cannot become the next transition capture',metrics=>{
 const x=fixture('手枪2'),r=x.rig,clock=x.c._root.帧计时器;
 Object.assign(x.input,{x:150,y:-220,valid:true});x.pose();clock.当前帧数++;r.syncPose();
 const values=m=>['a','b','c','d','tx','ty'].map(k=>m[k]);
 const before=r._parts.map(p=>values(p._matrix)),baseAngle=x.b.appliedAngle;
 const a=r._arms[0],upper=a.upper,token=x.m.__gunPoseToken;
 a.upper=0;clock.当前帧数++;r.syncPose();
 metrics.dirtyRows=r._write.map((m,i)=>JSON.stringify(values(m))===JSON.stringify(before[i])?null:i).filter(i=>i!==null);
 ok(!x.m.__gunPoseProbe.ready&&!x.b.valid,'arm solve failure revokes current pose');
 assert.deepEqual(r._parts.map(p=>values(p._matrix)),before,'failed staging cannot partially write the display');checks++;
 near(x.b.appliedAngle,baseAngle,'failed staging cannot publish a new angle');
 // Restoring the input starts a settle edge: begin() reads the previous live
 // output before staging the next target, so that output must also be restored.
 a.upper=upper;x.input.valid=false;clock.当前帧数++;r.syncPose();
 metrics.wrongCaptureRows=r._transition._from.slice(0,r._write.length)
  .map((m,i)=>JSON.stringify(values(m))===JSON.stringify(before[i])?null:i).filter(i=>i!==null);
 ok(x.m.__gunPoseToken===token&&x.m.__gunPoseProbe.ready,'same instance recovers');
 ok(metrics.dirtyRows.length===0,'failed staging restores the complete verified output');
 ok(metrics.wrongCaptureRows.length===0,'transition begins from actual last display');
});

const report={suite:'cfn-512-joint-side-production-source',baseline:option('--baseline')||null,
 passed:cases.every(x=>x.passed),checks,cases,
 evidence:'Production AS2 methods executed by #396 source runtime with real player and cowboy bindings; Matrix/Host are explicit ports.',
 unverified:['CS6 compiler and SWF readback','FP20 display transforms and real child lifetime','actual-game visual joint continuity and frame time']};
if(option('--output'))fs.writeFileSync(option('--output'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));if(!report.passed)process.exitCode=1;
