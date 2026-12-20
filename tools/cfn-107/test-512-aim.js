'use strict';
// Executes the production sampler and persistent rig against the same M1911 /
// Glock 18 geometry as the integration suite. Display and Host remain ports.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const tactical=require('./test-tactical-fire');
const {pistolFixture}=require('./test-aim-rig-integration');
const {sourceTransform,option}=require('./issue512-source');
const baseline=option('--baseline');
const output=option('--output');
const transform=sourceTransform(baseline,option('--snapshot'));
let checks=0;const cases=[];const metrics={};
const ok=(value,label)=>{checks++;assert.ok(value,label);};
const eq=(value,want,label)=>{checks++;assert.deepEqual(value,want,label);};
function test(name,fn){const start=checks;try{const result=fn();cases.push({name,passed:true,checks:checks-start,...(result&&result.skipped?{skipped:result.skipped}:{})});}catch(e){cases.push({name,passed:false,checks:checks-start,error:e.message});}}
const fixture=(mirror=false,cowboy=false,mode='双枪')=>pistolFixture(mode,cowboy,mirror,transform);
const angle=m=>Math.atan2(m.b,m.a)*180/Math.PI;
const turn=(a,b)=>Math.atan2(a.a*b.b-a.b*b.a,a.a*b.a+a.b*b.b)*180/Math.PI;
const take=o=>({...o._matrix});
function fireState(e){return ['手枪','手枪2'].map(slot=>!!e.aim.manualShotPoint(e.u,e.m,slot));}
function advance(e,x,y){e.input.x=e.dir*x;e.input.y=y;e.c._root.帧计时器.当前帧数++;e.pose();}
function poseRows(e){return ['nearUpper','nearFore','nearHand','枪','farUpper','farFore','farHand','枪2'].map(k=>take(e.m[k]));}
for(const mirror of [false,true]){
 const side=mirror?'left':'right';
 test(side+' rejects the backward offhand plan before it can drive the gun',()=>{
  const e=fixture(mirror);e.input.trigger=e.input.secondary=1;
  advance(e,200,-90);const before=take(e.m.枪2);
  advance(e,2,-90);
  const states=fireState(e);
  const row={subAngle:e.b.second.appliedAngle,displayAngle:angle(e.m.枪2._matrix),subPlan:e.b.second.plan!==null,
   fire:states,reason:e.u.__tacticalAimSession.lastReason,delta:turn(before,e.m.枪2._matrix)};
  metrics[side+'Backward']=row;
  ok(e.m.__gunPoseProbe.ready,'invalid target does not corrupt the geometric basis');
  eq(e.b.second.plan,null,'backward candidate has no firing plan');
  ok(e.b.second.displayPlan,'invalid hand has a display-only fallback');
  ok(e.b.second.displayPlan.cos>0,'this close invalid point cannot turn the gun backward');
  ok(Math.abs(row.delta)<60,'an abrupt invalid point cannot cause the old half-turn');
  eq(states[1],false,'invalid offhand cannot project a shot');
 });
 test(side+' enters and leaves both close targets without a flat-shot snap',()=>{
  let maximum=0;
  for(const y of [-90,-105]){
   const e=fixture(mirror);e.input.trigger=e.input.secondary=1;
   let last=null,max=0,invalid=0,valid=0;
   for(const x of [...Array.from({length:199},(_,i)=>200-i),...Array.from({length:199},(_,i)=>2+i)]){
    advance(e,x,y);const now=take(e.m.枪2);
    if(last)max=Math.max(max,Math.abs(turn(last,now)));last=now;
    if(e.b.second.plan)valid++;else invalid++;
    ok(e.m.__gunPoseProbe.ready,'per-hand target loss keeps a usable whole pose');
    const rows=poseRows(e);for(let i=0;i<4;i++)e.pose();
    const repeatError=Math.max(...poseRows(e).flatMap((m,i)=>Object.keys(m).map(k=>Math.abs(m[k]-rows[i][k]))));
    ok(repeatError<1e-8,'same frame/input never accumulates fallback transforms '+repeatError);
   }
   metrics[side+'Track'+y]={maxGunStep:max,invalid,valid};
   ok(invalid>0 && valid>0,'track crosses the invalid region and recovers');
   maximum=Math.max(maximum,max);
  }
  ok(maximum<10,'continuous one-pixel path does not snap the gun '+maximum);
 });
 test(side+' vertical passes and small loops remain continuous through both sides of the invalid region',()=>{
  let maximum=0,samples=0,invalid=0;
  const tracks=[];
  for(const x of [0,2,10,20]){
   const line=Array.from({length:311},(_,i)=>[x,-250+i]);
   tracks.push([...line,...line.slice().reverse()]);
  }
  for(const centre of [[2,-90],[10,-105]])for(const radius of [3,8,20]){
   const circle=Array.from({length:181},(_,i)=>[Math.max(0,centre[0]+radius*Math.cos(i*Math.PI/90)),centre[1]+radius*Math.sin(i*Math.PI/90)]);
   tracks.push([...circle,...circle.slice().reverse()]);
  }
  for(const points of tracks){
   const e=fixture(mirror);e.input.trigger=e.input.secondary=1;
   let last=null;
   for(const [x,y] of points){
    advance(e,x,y);const now=[take(e.m.枪),take(e.m.枪2)];
    ok(e.m.__gunPoseProbe.ready,'near-target display projection remains geometrically valid');
    if(last)for(let hand=0;hand<2;hand++)maximum=Math.max(maximum,Math.abs(turn(last[hand],now[hand])));
    if(!e.b.second.plan){invalid++;eq(e.aim.manualShotPoint(e.u,e.m,'手枪2'),null,'projected display point grants no firing permission');}
    last=now;samples++;
   }
  }
  metrics[side+'VerticalLoops']={samples,invalid,maxGunStep:maximum};
  ok(invalid>0,'loops exercise the no-solution and behind-muzzle regions');
  ok(maximum<8,'continuous near-target paths cannot leave a half-turn on recovery '+maximum);
 });
 test(side+' losing the close pointer lowers from the displayed forward pose without an extra rotation',()=>{
  const e=fixture(mirror);e.input.trigger=e.input.secondary=0;
  advance(e,2,-90);
  for(let i=0;i<100;i++){e.c._root.帧计时器.当前帧数++;e.rig.tick();}
  let previous=take(e.m.枪2),total=0,maximum=0;
  e.input.valid=false;
  for(let i=0;i<18;i++){
   e.c._root.帧计时器.当前帧数++;e.rig.tick();
   const current=take(e.m.枪2),delta=turn(previous,current);
   total+=delta;maximum=Math.max(maximum,Math.abs(delta));previous=current;
   ok(e.m.__gunPoseProbe.ready,'lowering close invalid aim remains a valid display pose');
  }
  metrics[side+'CloseLower']={totalGunTurn:total,maxGunStep:maximum};
  ok(Math.abs(total)<100 && maximum<30,'no old 249-degree lower arc after rejected near aim');
 });
 test(side+' one invalid hand cannot suppress the other legal hand or debit either invalid magazine',()=>{
  const e=fixture(mirror);e.input.trigger=e.input.secondary=1;
  const starts=[0,0];e.m.主手开始射击=()=>{starts[0]++;};e.m.副手开始射击=()=>{starts[1]++;};
  let isolated=null;
  for(let x=30;x<=120;x++){
   advance(e,x,-105);
   const can=fireState(e);
   if(can[0]&&!can[1]){isolated={x,main:e.b.plan?.angle,sub:e.b.second.appliedAngle};break;}
  }
  ok(isolated,'fixture includes a legal main hand beside invalid offhand');
  const before=e.u.手枪2.value.shot;
  e.aim.driveMouse(e.u,e.m);
  metrics[side+'Isolated']={...isolated,starts:starts.slice()};
  eq(starts,[1,0],'no invalid shooting entry; valid opposite hand continues');
  eq(e.u.手枪2.value.shot,before,'invalid hand cannot reach a magazine mutation');
  advance(e,200,-105);e.aim.driveMouse(e.u,e.m);
  eq(starts,[2,1],'the first recovered valid input starts both hands');
 });
 test(side+' the legal 102-degree offhand and same-frame resampling keep the final muzzle authority',()=>{
  const e=fixture(mirror);e.input.trigger=e.input.secondary=1;
  advance(e,0,32);metrics[side+'LegalSteep']={subAngle:e.b.second.appliedAngle,fire:fireState(e)};
  ok(e.b.second.plan && e.b.second.appliedAngle>100 && e.b.second.appliedAngle<105,'legal angle must not be cut at 95 degrees');
  ok(e.aim.manualShotPoint(e.u,e.m,'手枪2'),'steep legal shot remains admitted');
  advance(e,250,-90);e.input.x=e.dir*250;e.input.y=200;
  eq(e.aim.manualShotPoint(e.u,e.m,'手枪2'),null,'a newly sampled point cannot use the old pose plan');
  e.pose();ok(e.aim.manualShotPoint(e.u,e.m,'手枪2'),'same-frame preparation re-solves the fresh point');
 });
 test(side+' fallback ownership ends at keyboard, pause and weapon replacement',()=>{
  const e=fixture(mirror);e.input.trigger=e.input.secondary=1;
  advance(e,200,-90);advance(e,2,-90);
  e.u.动作A=true;e.u.动作B=true;e.pose();
  eq(e.b.plan,null);eq(e.b.second.plan,null);ok(e.b.displayPlan==null,'keyboard owns primary display');ok(e.b.second.displayPlan==null,'keyboard owns secondary display');
  e.u.动作A=e.u.动作B=false;advance(e,200,-90);
  e.c._root.暂停=true;
  eq(e.aim.manualShotPoint(e.u,e.m,'手枪'),null,'pause immediately removes old shot permission');
  e.c._root.暂停=false;e.pose();ok(e.aim.manualShotPoint(e.u,e.m,'手枪'),'first post-pause sample can recover');
  const old=e.u.手枪2;e.u.手枪2={name:'replacement',value:{shot:0}};
  eq(e.aim.manualShotPoint(e.u,e.m,'手枪2'),null,'replacement identity invalidates the cached sampler');
  e.u.手枪2=old;e.pose();ok(e.aim.manualShotPoint(e.u,e.m,'手枪2'),'original restored attachment recovers through fresh preparation');
 });
}
test('mixed keyboard and mouse keep the existing per-hand priority and body-follow rule',()=>{
 let samples=0,maxError=0;
 for(const keyboard of [0,1]){
  const e=fixture();e.u[keyboard?'动作B':'动作A']=true;e.input.trigger=e.input.secondary=1;
  for(const distance of [130,260,510])for(let degrees=0;degrees<=360;degrees+=2){
   const a=degrees*Math.PI/180;e.rig._recoil[0].back=15;e.rig._recoil[1].back=7.5;
   advance(e,distance*Math.cos(a),-98+distance*Math.sin(a));
   const key=keyboard?e.b.second:e.b,mouse=keyboard?e.b:e.b.second;
   ok(key.plan==null && key.displayPlan==null,'same-hand keyboard wins without a display fallback');
   ok(mouse.plan,'the other real mouse attack retains its own current plan');
   const hand=1-keyboard,p=e.aim.manualShotPoint(e.u,e.m,hand?'手枪2':'手枪');
   ok(p,'mixed input keeps the valid mouse hand admitted');
   const skin=(hand?e.m.枪2:e.m.枪).枪.装扮,tip=skin.枪口位置,m=e.xy(tip),q=e.xy(skin,tip._x+256,tip._y);
   const vx=q.x-m.x,vy=q.y-m.y,dx=p.worldX-m.x,dy=p.worldY-m.y;
   const error=Math.abs(Math.atan2(vx*dy-vy*dx,vx*dx+vy*dy))*180/Math.PI;
   maxError=Math.max(maxError,error);ok(error<0.15,'no P2 body-follow displacement after aim plan');samples++;
  }
  e.input.trigger=e.input.secondary=0;e.input.x=-1000;e.pose();
  const previous=e.u.方向;e.pose();eq(e.u.方向,previous,'an idle behind cursor cannot take keyboard facing');
  ok(e.b.plan==null && e.b.second.plan==null,'no P2 idle-hand mouse hover while either keyboard attack is held');
 }
 metrics.mixedInput={samples,maxError};
});
test('the projected-circle anchor remains outside the current forward input domain for both authored pistol templates',()=>{
 let maximum=-Infinity,checked=0;
 for(const cowboy of [false,true])for(const mode of ['手枪','手枪2','双枪'])for(const mirror of [false,true])
 {
  const e=fixture(mirror,cowboy,mode);
  for(const walking of [false,true])for(const back of [0,cowboy?4.5:15]){
  e.u.状态=mode+(walking?'行走':'站立');
  e.input.trigger=1;e.input.secondary=mode==='双枪'?1:0;
  e.rig._recoil[0].back=e.rig._recoil[1].back=back;e.pose();
  // Hero singles are shared-grip long-aim plans and do not use handPlan.
  if(!e.b.independent)continue;
  for(const b of mode==='双枪'?[e.b,e.b.second]:[e.b]){
   const radius=Math.hypot(b.boreOffset,Math.max(0.0001,b.lengthAlong-back-0.52*b.span)+0.0001);
   const anchor=e.xy(e.m,b.pivotX-radius,b.pivotY);
   const forward=(anchor.x-e.u._x)*e.u._matrix.a;
   maximum=Math.max(maximum,forward);checked++;
   ok(forward<0,'the projection singularity stays behind the actor '+[cowboy,mode,walking,back,forward]);
  }
 }
 }
 metrics.anchorDomain={checked,closestForwardWorldX:maximum};
});
test('degenerate and non-finite hand projection cannot manufacture a firing plan or mutate cached geometry',()=>{
 const e=fixture();advance(e,200,-90);
 if(typeof e.aim.handPlan!=='function')return {skipped:'Baseline has no projected display helper; covered by external near-target regressions.'};
 const cache={valid:true,angle:20,tuck:1,cos:Math.cos(Math.PI/9),sin:Math.sin(Math.PI/9)};
 const original={...cache};
 const b={...e.b.second,plan:null,displayPlan:null};
 const radius=Math.hypot(b.boreOffset,b.lengthAlong-0.52*b.span)-0.000001;
 eq(e.aim.handPlan({},cache,b,b.pivotX-radius,b.pivotY),false,'back-edge degeneracy is never a firing plan');
 eq(b.plan,null);eq(cache,original,'degenerate ray keeps the verified display tuple');
 b.displayPlan=null;
 eq(e.aim.handPlan({},cache,b,NaN,Infinity),false,'invalid coordinate is never a firing plan');
 eq(b.plan,null);eq(cache,original,'non-finite input cannot contaminate cached display geometry');
});
// The existing source-driven fire fixture executes ShootInitCore, ShootCore,
// WeaponFireCore and cadence; ammo storage and bullet creation are explicit ports.
function fireFixture(){
 const read=fs.readFileSync;
 if(transform)fs.readFileSync=function(file,...args){
  const text=read.call(fs,file,...args);
  return typeof text==='string' && String(file).endsWith('.as')
   ? transform(text,path.relative(path.resolve(__dirname,'../..'),file).split(path.sep).join('/')):text;
 };
 try{return tactical.pistol('双枪');}finally{fs.readFileSync=read;}
}
test('real fire core rejects an invalid secondary ray before debit and admits the first recovered short press',()=>{
 const e=fireFixture(),b=e.m.__gunAimBasis;
 e.samples.x=10;e.samples.y=-22;b.second.boreOffset=20;
 e.drive(2,2);
 eq(e.emissions.length,1,'only the main muzzle emits in the close target case');
 eq([e.u.手枪.value.shot,e.u.手枪2.value.shot],[1,0],'only the legal magazine is debited');
 eq(e.feedback.map(row=>row[0]),['手枪'],'no offhand recoil commit without a projectile');
 e.drive(0,0);e.tick(8);eq(e.emissions.length,1,'released invalid hand cannot leave a delayed shot');
 e.samples.x=500;e.drive(0,2);
 eq(e.u.手枪2.value.shot,1,'first recovered short press is consumed on the same frame');
 eq(e.emissions.length,2);eq(e.feedback[1][0],'手枪2');
 e.drive(0,0);e.tick(8);eq(e.emissions.length,2,'release after recovery does not leave a held cadence');
 metrics.fireCore={main:e.u.手枪.value.shot,sub:e.u.手枪2.value.shot,emissions:e.emissions.length};
});
test('real fire core cannot debit a new same-frame point using the previous hand plan',()=>{
 const e=fireFixture();e.samples.x=300;e.samples.y=-22;
 e.samples.trigger=0;e.samples.secondary=2;e.m.prepareStandardShotPose('射击2');
 const prepare=e.m.prepareStandardShotPose;
 // Simulate a newer Host sample arriving after preparation, before the real
 // pre-debit gate. The pose itself remains the verified previous point.
 e.m.prepareStandardShotPose=()=>{e.samples.y=120;};
 e.c.TacticalAimController.driveMouse(e.u,e.m);
 eq(e.emissions.length,0,'stale hand plan cannot project the newer input');
 eq(e.u.手枪2.value.shot,0,'pre-debit guard refuses the stale projection');
 e.m.prepareStandardShotPose=prepare;e.drive(0,2);
 eq(e.emissions.length,1,'same-frame fresh prepare immediately recovers');
 eq(e.u.手枪2.value.shot,1,'recovered short press debits exactly once');
});
for(const cowboy of [false,true])for(const mirror of [false,true]){
 test((cowboy?'cowboy':'hero')+' '+(mirror?'left':'right')+' full-circle independent muzzle closure, standing/walking and recoil',()=>{
  const e=fixture(mirror,cowboy);e.input.trigger=e.input.secondary=1;
  let maxError=0,samples=0;
  for(const distance of [130,260,510])for(const moving of [false,true])for(const back of [0,cowboy?4.5:15]){
   e.u.状态='双枪'+(moving?'行走':'站立');
   for(let degrees=0;degrees<=360;degrees+=2){
    const a=degrees*Math.PI/180;e.rig._recoil[0].back=back;e.rig._recoil[1].back=back/2;
    e.rig._recoil[0].pitch=-2;e.rig._recoil[1].pitch=-1;
    advance(e,distance*Math.cos(a),-98+distance*Math.sin(a));
    for(const hand of [0,1]){
     const p=e.aim.manualShotPoint(e.u,e.m,hand?'手枪2':'手枪'),skin=(hand?e.m.枪2:e.m.枪).枪.装扮,tip=skin.枪口位置;
     ok(p&&e.m.__gunPoseProbe.ready,'existing full circle remains admitted');
     const m=e.xy(tip),q=e.xy(skin,tip._x+256,tip._y),vx=q.x-m.x,vy=q.y-m.y,dx=p.worldX-m.x,dy=p.worldY-m.y;
     const err=Math.abs(Math.atan2(vx*dy-vy*dx,vx*dx+vy*dy))*180/Math.PI;
     maxError=Math.max(maxError,err);ok(err<0.15,'live muzzle axis remains within 0.15 degrees');samples++;
    }
   }
  }
  metrics[(cowboy?'cowboy':'hero')+(mirror?'Left':'Right')+'Circle']={samples,maxError};
 });
}
const report={suite:'cfn512-independent-close-aim',baseline:baseline||null,passed:cases.every(c=>c.passed),checks,cases,metrics,
 evidence:'Production AS2 sampler and rig bodies; explicit Matrix/MovieClip/Host ports, not CS6 or AVM1.'};
if(output)fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));if(!report.passed)process.exitCode=1;
