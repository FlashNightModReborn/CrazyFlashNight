'use strict';
// #512: execute the production AS2 transition through the existing source port.
// --baseline <commit> reruns the SAME assertions against an immutable Git source.
// Matrix/MovieClip and Host transport remain test adapters, not native evidence.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {equippedRifle,pistolFixture}=require('./test-aim-rig-integration');
const {sourceTransform,option}=require('./issue512-source');
const ref=option('--baseline'),reportPath=option('--output');
const source=sourceTransform(ref,option('--snapshot'));
const cases=[];let checks=0;
function ok(value,message){checks++;assert.ok(value,message);}
function eq(a,b,message){checks++;assert.deepEqual(a,b,message);}
function test(name,fn){
 const metrics={};const before=checks;
 try{fn(metrics);cases.push({name,passed:true,checks:checks-before,metrics});}
 catch(error){cases.push({name,passed:false,checks:checks-before,metrics,error:error.message});}
}
const fields=['a','b','c','d','tx','ty'];
const poseRows=tr=>Array.from(tr._live,m=>fields.map(k=>m[k]));
const turn=(a,b)=>Math.atan2(a[0]*b[1]-a[1]*b[0],a[0]*b[0]+a[1]*b[1])*180/Math.PI;
const poseError=(a,b)=>Math.max(...a.flatMap((row,i)=>row.map((v,j)=>Math.abs(v-b[i][j]))));
function fixture(mode,mirror=false,cowboy=false){
 const x=mode==='长枪'?equippedRifle(cowboy?'cowboy':'hero',mirror,source):pistolFixture(mode,cowboy,mirror,source);
 const {c,f,u,m}=x,rig=f.rig,tr=rig._transition;
 c.TargetCacheManager.findHero=()=>u;
 if(cowboy && mode!=='长枪'){
  // Explicit native lower-body/key ports; use real PersistentGunRig.tick().
  u.__pistolLower={man2:{anchor:null}};c.Key={isDown(){return false;}};
 }
 const input={x:400*(mirror?-1:1),y:-70,turn:0,trigger:0,secondary:0,valid:true};
 c.ServerManager.instance.sampleWorldAim=(_,world,out)=>{Object.assign(out,input);return input.valid;};
 const step=(count=1)=>{for(let i=0;i<count;i++){c._root.帧计时器.当前帧数++;rig.tick();}return poseRows(tr);};
 return {...x,rig,tr,input,step};
}
function raising(mode,start,end,mirror){
 const x=fixture(mode,mirror),{tr,input,step,m}=x,dir=mirror?-1:1;
 input.valid=false;step(100);ok(m.__gunPoseProbe.restPhase===2,'settled rest before raising');
 input.valid=true;input.y=-320;input.x=dir*start;
 let previous=poseRows(tr),maxHand=0,maxGun=0,atSix;
 for(let frame=1;frame<=10;frame++){
  if(frame===6)input.x=dir*end;
  const current=step();
  ok(m.__gunPoseProbe.ready,'raising frame '+frame+' is valid, not a frozen fallback');
  const hand=turn(previous[tr._far.h],current[tr._far.h]);
  const gun=turn(previous[tr._id['枪']],current[tr._id['枪']]);
  maxHand=Math.max(maxHand,Math.abs(hand));maxGun=Math.max(maxGun,Math.abs(gun));
  if(frame===6)atSix={hand,gun};
  previous=current;
 }
 eq(m.__gunPoseProbe.transitionFallbacks,0,'the rotation fix does not hide the discontinuity with a fallback');
 return {maxHand,maxGun,atSix};
}
for(const [mode,start,end] of [['长枪',38,39],['手枪',64,65],['手枪2',8,9]])for(const mirror of [false,true]){
 test(mode+' '+(mirror?'left':'right')+' moving far wrist shares the gun rotation path',metrics=>{
  const fixedA=raising(mode,start,start,mirror),fixedB=raising(mode,end,end,mirror);
  const forward=raising(mode,start,end,mirror),reverse=raising(mode,end,start,mirror);
  Object.assign(metrics,{fixedA,fixedB,forward,reverse});
  const limit=Math.max(fixedA.maxHand,fixedB.maxHand)+1;
  ok(forward.maxHand<=limit,'forward wrist '+forward.maxHand+' exceeds fixed controls '+limit);
  ok(reverse.maxHand<=limit,'reverse wrist '+reverse.maxHand+' exceeds fixed controls '+limit);
  ok(forward.maxGun<35 && reverse.maxGun<35,'gun retains its existing front arc');
 });
}
for(const mirror of [false,true])test('second-slot braced grip before release '+(mirror?'left':'right'),metrics=>{
 const {tr,input,step,m}=fixture('手枪2',mirror),dir=mirror?-1:1;
 input.x=150*dir;input.y=-220;step(100);input.valid=false;step(2);
 const a=tr._near,hand=tr._live[a.h],gun=tr._live[tr._id['枪']];
 const originalGun=tr._from[tr._id['枪']],originalHand=tr._from[a.h];
 const det=originalGun.a*originalGun.d-originalGun.b*originalGun.c;
 const dx=originalHand.tx-originalGun.tx,dy=originalHand.ty-originalGun.ty;
 const gx=(originalGun.d*dx-originalGun.c*dy)/det,gy=(-originalGun.b*dx+originalGun.a*dy)/det;
 const expected={x:gun.a*gx+gun.c*gy+gun.tx,y:gun.b*gx+gun.d*gy+gun.ty};
 const error=Math.hypot(hand.tx-expected.x,hand.ty-expected.y);
 Object.assign(metrics,{time:tr._time,duration:tr._duration,phase:m.__gunPoseProbe.restPhase,reachable:a.sol.reachable,error,
  targetError:Math.hypot(hand.tx-a.wx,hand.ty-a.wy)});
 ok(tr._time<0.12,'still in the authored two-hand bracing interval');
 ok(a.sol.valid && a.sol.reachable,'the held arm has a current reachable solution');
 ok(error<1e-5,'still-held trigger wrist detached by '+error);
 for(const arm of [tr._near,tr._far])ok(Math.hypot(tr._live[arm.h].tx-arm.wx,tr._live[arm.h].ty-arm.wy)<1e-5,'both wrists match their staged gun grips');
});

for(const path of ['apply','reload'])for(const hand of ['near','far'])for(const defect of ['zero-length','non-finite-target']){
 test(path+' '+hand+' '+defect+' rejects atomically then recovers',metrics=>{
  const {tr,input,step,m,rig}=fixture('手枪2');input.x=150;input.y=-220;step(100);
  if(path==='reload'){
   m.换弹标签=true;m.startReloadPose('换弹匣');step(2);
  }else{input.valid=false;step(2);}
  const before=poseRows(tr),saved=tr.armPath,probe=m.__gunPoseProbe;
  const arm=hand==='near'?tr._near:tr._far;
  ok(arm.sol.valid,'a successful solve precedes the fault');
  // Observe a read-after-failure without reimplementing the solver. Its output
  // bag deliberately retains last-frame coordinates when it returns false.
  let staleReads=0;
  for(const field of ['elbowX','elbowY','wristX','wristY']){
   let value=arm.sol[field];
   Object.defineProperty(arm.sol,field,{configurable:true,get(){if(!arm.sol.valid)staleReads++;return value;},set(v){value=v;}});
  }
  tr.armPath=function(target,p){saved.call(this,target,p);if(target===arm){if(defect==='zero-length')target.upper=0;else target.wx=NaN;}};
  const identity=m.__gunPoseToken,display=Array.from(rig._parts,p=>fields.map(k=>p._matrix[k]));
  step();
  const after=poseRows(tr),writes=Array.from(rig._parts,p=>fields.map(k=>p._matrix[k]));
  Object.assign(metrics,{ready:probe.ready,poseError:poseError(before,after),displayError:poseError(display,writes),
   solutionValid:arm.sol.valid,fallbacks:probe.transitionFallbacks,staleReads});
  eq(staleReads,0,'a failed solve must not read cached coordinates');
  ok(!probe.ready,'failed transition cannot retain firing readiness');
  ok(m.__gunPoseToken===identity,'one transient solver failure does not retire a healthy instance');
  ok(metrics.poseError<1e-9 && metrics.displayError<1e-9,'the complete last verified pose is retained');
  tr.armPath=saved;rig.syncPose();
  ok(arm.sol.valid,'valid input recomputes the failed arm');
  if(path!=='reload')ok(probe.ready,'normal pose recovers firing readiness');
  else {ok(!probe.ready,'reload remains non-firing');ok(probe.reloadSamples>0,'reload continues on the same instance');}
 });
}

test('reachable, held-clamped and released-clamped results stay distinct',metrics=>{
 const {tr,input,step}=fixture('手枪2');input.x=150;input.y=-220;step(100);input.valid=false;step(3);
 const arm=tr._near,before=poseRows(tr),p=tr.ease(tr._time);
 arm.wx=arm.sx+arm.upper+arm.lower+10;arm.wy=arm.sy;
 const held=tr.solve(arm,p,true),afterHeld=poseRows(tr);
 Object.assign(metrics,{held,reachable:arm.sol.reachable,heldPoseError:poseError(before,afterHeld)});
 eq(held,false,'a mathematically successful but truncated held target is rejected');
 eq(arm.sol.valid,true,'truncation differs from a solver failure');
 eq(arm.sol.reachable,false,'the target is outside the reachable annulus');
 ok(metrics.heldPoseError<1e-9,'held rejection does not stage the truncated wrist');
 const free=tr.solve(arm,p,false);metrics.free=free;
 eq(free,true,'an explicitly released hand may use the current clamped solution');
 const wrist=tr._live[arm.h];
 ok(Number.isFinite(wrist.tx+wrist.ty),'free-arm result remains finite');
 ok(Math.abs(Math.hypot(wrist.tx-arm.sx,wrist.ty-arm.sy)-(arm.upper+arm.lower))<0.00002,'free wrist obeys bone reach');
});

for(const [mode,hand] of [['手枪2','near'],['双枪','far']])test('reload '+mode+' '+hand+' held wrist rejects a finite unreachable target',metrics=>{
 const {tr,input,step,m,rig}=fixture(mode);input.x=150;input.y=-220;step(100);
 m.换弹标签=true;m.startReloadPose('换弹匣');step(2);
 const arm=hand==='near'?tr._near:tr._far,saved=tr.armPath,previous=poseRows(tr);
 const old=m.__gunPoseProbe.transitionFallbacks;
 tr.armPath=function(target,p){saved.call(this,target,p);if(target===arm){target.wx=target.sx+(target.upper+target.lower)*3;target.wy=target.sy;}};
 step();
 Object.assign(metrics,{valid:arm.sol.valid,reachable:arm.sol.reachable,fallbackDelta:m.__gunPoseProbe.transitionFallbacks-old,
  poseError:poseError(previous,poseRows(tr))});
 eq(arm.sol.valid,true,'this is a valid current mathematical solve');
 eq(arm.sol.reachable,false,'the actual grip target is truncated');
 eq(metrics.fallbackDelta,1,'a carrier clamp rejects the complete reload pose');
 ok(metrics.poseError<1e-9,'the last verified complete pose remains');
 tr.armPath=saved;rig.syncPose();ok(arm.sol.valid&&arm.sol.reachable,'carrier recovers with the next valid target');
});

function cowboyDisplay(rig,m){return [...rig._parts,m.身体,m.头].map(part=>fields.map(k=>part._matrix[k]));}
for(const mirror of [false,true])for(const fault of ['fit','near-solve','far-solve','near-clamp','far-clamp']){
 test('cowboy rifle '+(mirror?'left ':'right ')+fault+' rejects the complete core pose and recovers',metrics=>{
  const {tr,input,step,m,rig,c}=fixture('长枪',mirror,true);
  input.x=40*(mirror?-1:1);input.y=-320;step(100);
  const displayed=cowboyDisplay(rig,m),math=c.GunPoseMath,fit=math.fitSharedGrip,solve=math.solveTwoBone;
  const target=fault.startsWith('near')?rig._rightSolve:rig._leftSolve;
  if(fault==='fit')math.fitSharedGrip=()=>false;
  else math.solveTwoBone=function(out,sx,sy,wx,wy,upper,lower,bend){
   if(out===target){
    if(fault.endsWith('solve')){out.valid=false;return false;}
    wx=sx+3*(upper+lower);wy=sy;
   }
   return solve(out,sx,sy,wx,wy,upper,lower,bend);
  };
  try{step();}finally{math.fitSharedGrip=fit;math.solveTwoBone=solve;}
  Object.assign(metrics,{ready:m.__gunPoseProbe.ready,basisValid:m.__gunAimBasis.valid,
   displayError:poseError(displayed,cowboyDisplay(rig,m)),stagingError:poseError(displayed,poseRows(tr)),
   solveValid:target.valid,reachable:target.reachable});
  ok(!metrics.ready&&!metrics.basisValid,'a failed core solve revokes both pose and aim readiness');
  ok(metrics.displayError<1e-9&&metrics.stagingError<1e-9,'neither display nor staging commits half a core pose');
  rig.applyPose();ok(m.__gunPoseProbe.ready&&m.__gunAimBasis.valid,'the first valid retry recovers');
 });
}
for(const mirror of [false,true])for(const authored of ['unbound-weapon','run']){
 test('cowboy rifle '+(mirror?'left ':'right ')+authored+' becomes the rollback and next transition source',metrics=>{
  const {tr,input,step,m,rig,c,u}=fixture('长枪',mirror,true);
  input.x=40*(mirror?-1:1);input.y=-320;step(100);
  const weapon=u.长枪_引用;
  if(authored==='run'){rig._bodyState='长枪跑';rig._upperState='run';}
  else u.长枪_引用={};
  rig.applyPose();
  const displayed=cowboyDisplay(rig,m);
  ok(!m.__gunPoseProbe.ready&&!m.__gunAimBasis.valid,'authored fallback is not a new firing grant');
  if(authored==='run'){rig._bodyState='长枪站立';rig._upperState='idle';}
  else u.长枪_引用=weapon;
  const math=c.GunPoseMath,saved=math.fitSharedGrip;
  math.fitSharedGrip=()=>false;
  try{rig.applyPose();}finally{math.fitSharedGrip=saved;}
  const stagingError=poseError(displayed,poseRows(tr));
  const displayError=poseError(displayed,cowboyDisplay(rig,m));
  let captureSource=displayed;
  if(authored==='run'){
   // Running intentionally resets the rest clock. Recover one normal idle
   // pose first, then reach its existing rest deadline; do not change that rule.
   rig.applyPose();captureSource=cowboyDisplay(rig,m);
   c._root.帧计时器.当前帧数+=44;
  }
  input.valid=false;step();
  const captured=Array.from(tr._from,row=>fields.map(k=>row[k]));
  const captureError=poseError(captureSource,captured);
  Object.assign(metrics,{stagingError,displayError,captureError,phase:m.__gunPoseProbe.restPhase,
   wrongCapturedRows:captured.filter((row,i)=>row.some((value,j)=>Math.abs(value-captureSource[i][j])>1e-6)).length});
  ok(stagingError<1e-9&&displayError<1e-9,'core failure preserves the latest complete authored pose');
  ok(tr._blending,'recovery actually starts a standing transition');
  ok(captureError<1e-9,'begin captures what was last displayed, not an earlier procedural pose');
  input.valid=true;step(20);ok(m.__gunPoseProbe.ready,'valid hover recovers after authored fallback and failure');
 });
}

for(const mode of ['长枪','手枪','手枪2','双枪'])for(const cowboy of [false,true]){
 test((cowboy?'cowboy ':'hero ')+mode+' release, reverse, shot interruption and reload entry/exit',metrics=>{
  const {tr,input,step,m,rig,c}=fixture(mode,false,cowboy);
  input.x=30;input.y=-510;step(100);const raised=poseRows(tr);
  input.valid=false;let maximum=0,previous=raised;
  for(let i=0;i<7;i++){
   const current=step();maximum=Math.max(maximum,Math.abs(turn(previous[tr._id['枪']],current[tr._id['枪']])));
   previous=current;
  }
  input.valid=true;input.x=40;input.y=-500;step(3);
  const frame=c._root.帧计时器.当前帧数;
  m.prepareStandardShotPose('射击');
  ok(m.__gunPoseProbe.ready && m.__gunPoseProbe.restPhase===0,'shot preparation interrupts transition synchronously');
  eq(c._root.帧计时器.当前帧数,frame,'preparation does not advance time');
  const first=poseRows(tr);m.prepareStandardShotPose('射击');ok(poseError(first,poseRows(tr))<1e-8,'repeated preparation is idempotent');
  m.换弹标签=true;m.startReloadPose('换弹匣');step(4);ok(!m.__gunPoseProbe.ready,'reload never gains firing readiness');
  m.换弹标签=false;m.cancelReloadPose();step(10);
  ok(m.__gunPoseProbe.ready,'reload exit restores a valid pose');
  const matrices=tr._live;
  for(const matrix of matrices)ok(fields.every(k=>Number.isFinite(matrix[k])),'every displayed part is finite');
  Object.assign(metrics,{maximumLoweringGunStep:maximum,fallbacks:m.__gunPoseProbe.transitionFallbacks,parts:matrices.length});
  ok(maximum<35,'high-aim lowering retains the authored front arc');
 });
}
const report={suite:'cfn-512-transition-production-source',sourceRef:ref||'working-tree',passed:cases.every(x=>x.passed),checks,cases,
 evidence:'Original AS2 methods; actual matrix output in the source port. Does not claim CS6, AVM1, FP20 or human visual acceptance.'};
if(reportPath)fs.writeFileSync(reportPath,JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));
if(!report.passed)process.exitCode=1;
