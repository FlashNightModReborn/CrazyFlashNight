'use strict';
// The equipment reference and core/timer are actual AS2 source bodies. No AVM1 emulation/performance claim.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {env}=require('./shoot-tests');
const {loadClass}=require('./timer-source');
const source=path.resolve(__dirname,'../../scripts/类定义/org/flashNight/arki/unit/Action/Shoot/tests/FireCadenceWarmupProvider.as');
let checks=0;const results=[];
function equal(actual,expected,label){checks++;assert.deepEqual(actual,expected,label);}
function check(value,label){checks++;assert.ok(value,label);}
function near(actual,expected,label){check(Math.abs(actual-expected)<1e-9,label);}
function test(name,body){const before=checks;body();results.push({name,checks:checks-before,status:'passed'});}
function fixture(mode='time',options={}){
 const e=env(),f=e.fixture({interval:200,...options});
 const Provider=loadClass(e.c,source,'FireCadenceWarmupProvider');
 const lane=e.c.ShootCore.getCadence(f.u,e.c.ShootCore.primaryParams);
 const slot=options.dual?'手枪':'长枪';
 const p=new Provider(lane,f.u[slot],slot,mode);
 check(e.c.ShootCore.setIntervalProvider(f.u,e.c.ShootCore.primaryParams,f.u[slot],p),'provider installed');
 return {e,f,p,lane,Provider,slot};
}
function state(p){return [p.heat,p.lastFrame,p.lastCount,p.stoppedAt,p.lastIntervalMs];}
function cumulative(f){
 let units=0n;
 for(let i=0;i<f.shots.length;i++){
  equal(f.shots[i].frame,Number((units+999999n)/1000000n),'dynamic cumulative represented deadline');
  units+=BigInt(Math.ceil(f.shots[i].interval*30000));
 }
}
test('logic-time warmup reaches 300..600RPM with integer heat and global phase',()=>{
 const {e,f,p}=fixture('time');const attrs=JSON.stringify(f.u.长枪属性);f.start();
 equal(f.shots[0].interval,200,'cold first committed period');
 for(let i=0;i<180;i++){
  const count=f.shots.length;e.tick();
  if(f.shots.length>count){equal(p.heat,Math.min(p.lastFrame,60));near(f.shots.at(-1).interval,12000/(60+p.heat));}
 }
 equal(p.heat,60);equal(f.shots.at(-1).interval,100);equal(p.lastCount,f.shots.length);
 cumulative(f);equal(f.m.射击速度,200);equal(JSON.stringify(f.u.长枪属性),attrs,'shared base attribute unchanged');
 equal(f.u.长枪.value.shot,f.shots.length,'one debit per accepted warmup shot');
});
test('dormant equipment does not warm before its first successful shot',()=>{
 for(const mode of ['time','shots']){
  const {e,f,p}=fixture(mode);e.tick(600);equal(p.heat,0);equal(p.lastFrame,-1);
  equal(e.wheel.getActiveTaskCount(),0,'no periodic warmup timer');
  f.start();equal(p.heat,0);equal(f.shots[0].interval,200);equal(f.shots[0].frame,600);
 }
});
test('successful-shot warmup uses five post-first successful increments; evaluation stays pure',()=>{
 const {e,f,p}=fixture('shots');const thermal=[];f.start();thermal.push(p.heat);
 while(p.lastCount<6){const old=p.lastCount;e.tick();if(p.lastCount>old)thermal.push(p.heat);}
 equal(thermal,[0,12,24,36,48,60]);equal(f.shots.length,6);cumulative(f);
 const before=state(p),next=p.lastCount+1,now=e.r.server.gameFrame;
 for(let i=0;i<50;i++)near(p.evaluate(f.u,'长枪',200,now,next),100);
 equal(state(p),before,'pure candidate evaluation cannot advance warmup');
 p.committed(f.u,'长枪',now,p.lastCount,100);equal(state(p),before,'duplicate committed count ignored');
});
test('failure preserves heat/count/phase and does not create catch-up debt',()=>{
 for(const mode of ['time','shots']){
  const {e,f,p,lane}=fixture(mode);f.start();e.tick(7);
  const heat=p.heat,count=p.lastCount,stamp=p.lastFrame,phase=lane.phase.remainder,due=lane.due;
  const method=f.u.长枪射击;
  f.u.长枪射击=()=>{p.stopAt(e.r.server.gameFrame);return false;};
  e.tick(20);equal([p.heat,p.lastCount,p.lastFrame],[heat,count,stamp]);
  equal(lane.phase.remainder,0,'denied chain retires fractional credit');equal(lane.lastFrame,stamp);
  equal(lane.due,due,'failure does not replace the last committed deadline');
  equal(f.u.长枪.value.shot,count);check(p.stoppedAt>=due,'failed scheduled attempt retires equipment active state');
  equal(e.wheel.getActiveTaskCount(),0,'failed shot leaves no live continuation');
  f.u.长枪射击=method;f.start();equal(f.shots.length,count+1);
  equal(f.shots.at(-1).frame,e.r.server.gameFrame,'resume emits once at current logical time');
  check(lane.due>lane.lastFrame&&phase>=0,'positive next deadline with no debt');
 }
});
test('pause freezes warmup and lazy idle decay; resume inherits remaining heat',()=>{
 const {e,f,p}=fixture('time');f.start();e.tick(120);equal(p.heat,60);
 p.stopAt(e.r.server.gameFrame);f.release();e.c.ShootCore.cleanup(f.u,true);
 const now=e.r.server.gameFrame,count=p.lastCount;
 e.tick(90,{pause:true});equal(e.r.server.gameFrame,now);equal(p.heat,60);
 near(p.evaluate(f.u,'长枪',200,now,count+1),100,'paused idle produces no decay');
 e.tick(30);equal(p.heat,60,'idle decay remains lazy');
 p.stopAt(e.r.server.gameFrame);equal(p.stoppedAt,now,'repeated stop does not postpone decay');
 near(p.evaluate(f.u,'长枪',200,e.r.server.gameFrame,count+1),12000/90);
 f.start();equal(p.heat,30);equal(p.lastCount,count+1);near(f.shots.at(-1).interval,12000/90);
 equal(f.u.长枪.value.shot,f.shots.length);
});
test('reload interruption preserves positive cadence and only decays equipment heat',()=>{
 const {e,f,p,lane}=fixture('time');f.start();e.tick(120);const previous=f.shots.length;
 p.stopAt(e.r.server.gameFrame);e.c.ShootCore.stopForReload(f.u);f.m.换弹标签=true;
 const due=lane.manualDue;f.m.换弹标签=false;f.start();
 equal(f.shots.length,previous,'reload cancellation cannot erase positive cooldown');
 const now=e.r.server.gameFrame;e.tick(10);f.start();
 equal(p.heat,50);equal(f.shots.length,previous+1);check(f.shots.at(-1).frame>=due);
 equal(p.lastFrame,now+10);near(f.shots.at(-1).interval,12000/110);
});
test('live base/form change composes before warmup; replacement equipment resets heat but not gate',()=>{
 const {e,f,p,lane,Provider}=fixture('time');f.start();e.tick(30);
 f.m.射击速度=160;e.tick(7);
 near(f.shots.at(-1).interval,160*60/(60+p.heat),'form/base update takes effect at next successful period');
 equal(f.u.长枪属性.interval,200,'provider never rewrites base weapon data');
 p.stopAt(e.r.server.gameFrame);e.c.ShootCore.cleanup(f.u,true);
 const before=f.shots.length,oldHeat=p.heat,oldDue=lane.manualDue;
 f.u.长枪={name:'replacement',value:{shot:0}};
 const fresh=new Provider(lane,f.u.长枪,'长枪','time');
 check(e.c.ShootCore.setIntervalProvider(f.u,e.c.ShootCore.primaryParams,f.u.长枪,fresh));
 check(Number.isNaN(p.evaluate(f.u,'长枪',160,e.r.server.gameFrame,p.lastCount+1)),'old equipment identity rejected');
 f.start();equal(f.shots.length,before,'replacement cannot spend prior positive budget');
 e.tick(Math.max(0,oldDue-e.r.server.gameFrame));f.start();
 equal(f.shots.length,before+1);equal(fresh.heat,0);equal(fresh.lastCount,1);equal(p.heat,oldHeat);
 equal(f.shots.at(-1).interval,160);
 fresh.retire();e.tick(20);equal(f.shots.length,before+1,'retired provider cannot continue a chain');
});
test('gunslinger skill multiplies the equipment warmup period after evaluation',()=>{
 const {e,f,p}=fixture('shots',{semi:true,gs:true,level:10});f.start();
 equal(f.shots[0].interval,170,'cold tap stamp');equal(p.lastIntervalMs,250,'cold held next period');
 e.tick(30);check(p.heat>0);
 for(let i=1;i<f.shots.length;i++)near(f.shots[i].interval,200*60/(60+Math.min(60,i*12))*1.25);
 equal(f.m.射击速度,200);
});
test('provider identities reject wrong hand, same-path replacement and old clock epoch',()=>{
 const {e,f,p,lane}=fixture('time');f.start();
 check(Number.isNaN(p.evaluate(f.u,'手枪2',200,0,2)));
 const old=f.u._fireCadence_keepshooting;delete f.u._fireCadence_keepshooting;
 e.c.ShootCore.getCadence(f.u,e.c.ShootCore.primaryParams);
 check(Number.isNaN(p.evaluate(f.u,'长枪',200,0,2)),'plain-token analogue; native test uses MovieClip');
 f.u._fireCadence_keepshooting=old;e.r.server={gameFrame:0,gameFrameAdvanced:false};
 check(Number.isNaN(p.evaluate(f.u,'长枪',200,0,2)),'old clock owner rejected');
 equal(p.lastCount,1);equal(lane.lastFrame,0);
});
test('committed stop cannot be resurrected by the outer firing stack',()=>{
 const {e,f,p,lane}=fixture('time');const commit=p.committed;
 p.committed=function(...args){commit.apply(this,args);this.stopAt(e.r.server.gameFrame);e.c.ShootCore.cleanup(f.u,true);};
 f.start();equal(f.shots.map(x=>x.frame),[0]);equal(p.lastCount,1);
 equal([lane.lastFrame,lane.due,lane.manualDue],[0,6,6]);
 equal(e.wheel.getActiveTaskCount(),0,'stop inside committed leaves no continuation/recoil task');
 equal(f.u.主手射击中,false);e.tick(120);equal(f.shots.map(x=>x.frame),[0]);
});
test('invalid inputs cannot mutate sample progress or persistent attributes',()=>{
 const {e,f,p}=fixture('time');f.start();const before=state(p);
 for(const ms of [0,-1,NaN,Infinity,-Infinity,'200',null])
  check(Number.isNaN(p.evaluate(f.u,'长枪',ms,1,2)));
 for(const frame of [NaN,Infinity,-1,1.5]){
  check(Number.isNaN(p.evaluate(f.u,'长枪',200,frame,2)));check(!p.stopAt(frame));
 }
 for(const count of [0,1,1.5,NaN,Infinity])check(Number.isNaN(p.evaluate(f.u,'长枪',200,1,count)));
 equal(state(p),before);equal(fs.readFileSync(source).subarray(0,3).toString('hex'),'efbbbf');
});
const report={suite:'source-fire-cadence-warmup',status:'passed',checks,cases:results,
 contract:{baseIntervalMs:200,rpm:[300,600],heatRange:[0,60],warmupGameFrames:60,postFirstSuccessfulShots:5,idleDecayGameFrames:60},
 evidence:'Actual AS2 equipment provider, ShootCore, WeaponFireCore and timer source methods in Node. Not CS6/AVM1 execution or performance evidence.'};
const out=process.argv.indexOf('--json');if(out>=0)fs.writeFileSync(process.argv[out+1],JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));
