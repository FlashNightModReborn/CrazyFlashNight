'use strict';
// Actual AS2 source methods + actual source wheel. JS collaborators provide display,
// inventory and event delivery only. This is not Flash/AVM1/GUI performance evidence.
const assert = require('node:assert/strict');
const path = require('node:path');
const {createTimerContext,loadClass}=require('./timer-source');
const folder=path.resolve(__dirname,'../../scripts/类定义/org/flashNight');
let assertions=0;
function eq(a,b,label){assert.deepEqual(a,b,label);assertions++;}
function ok(a,label){assert.ok(a,label);assertions++;}
function env(){
 const e=createTimerContext(),c=e.context,r=e.root;
 const ids=new WeakMap(),bulletOwners=new WeakMap();let uid=0;
 Object.assign(r,{暂停:false,控制目标:'hero',gameworld:{},帧计时器:{当前帧数:0},
   玩家信息界面:{玩家必要信息界面:{}},存档系统:{},soundEffectManager:{playSound(){}}});
 Object.assign(c,{
  length:x=>x.length,Vector:function(){},
  Dictionary:{getStaticUID(o){if(!ids.has(o))ids.set(o,++uid);return ids.get(o);}},
  TargetCacheManager:{findHero:()=>e.hero},
  WeaponAmmoRuntime:{ensure(){},ghostMultiplier:()=>1,reserve:()=>0,
    consume(u,slot){u[slot].value.shot++;}},
  WeaponSpreadRuntime:{applyShot(){}},RayVisualBridge:{captureShot(){}},
  ReloadManager:{tryCancelForFire(m){return !m.换弹标签;},canTacticalFreeReload:()=>false},
  BorrowedLongGunShot:{commit(u,b){if(b.committed)return false;b.committed=true;return true;},
    dispatched(u,b){b.fired=true;}},
  LongGunSubWeaponCore:{cancelPendingFire(){}}
 });
 for(const name of ['ShootCore','ShootInitCore','WeaponFireCore'])
  loadClass(c,path.join(folder,'arki/unit/Action/Shoot',name+'.as'),name,['EventDispatcher','WeaponStateManager','Vector']);
 loadClass(c,path.join(folder,'arki/unit/UnitComponent/Initializer/EventComponent/FireEventComponent.as'),
  'FireEventComponent',['EventDispatcher']);
 c.org.flashNight.arki.unit={Action:{Shoot:{ShootCore:c.ShootCore,WeaponFireCore:c.WeaponFireCore}}};
 function fixture({name='hero',interval=75,semi=false,gs=false,level=10,dual=false,offInterval=80,hero=true}={}){
  const handlers=new Map(),shots=[];
  const u={_name:name,hp:100,__gunShotBindings:{},Z轴坐标:0,状态:dual?'双枪站立':'长枪站立',攻击模式:dual?'双枪':'长枪',
   动作A:false,动作B:false,上下移动射击:false,被动技能:{枪械师:{启用:gs,等级:level}},
   长枪:{name:'main',value:{shot:0}},手枪:{name:'pistol',value:{shot:0}},手枪2:{name:'off',value:{shot:0}},
   长枪弹匣容量:1000000,手枪弹匣容量:1000000,手枪2弹匣容量:1000000,
   长枪属性:{interval,singleshoot:semi},手枪属性:{interval,singleshoot:semi},手枪2属性:{interval:offInterval,singleshoot:semi}};
  const muzzle={_x:0,_y:0,_parent:{localToGlobal(){}}};
  const props=side=>({子弹种类:side,ammoCost:1,霰弹值:1,站立子弹散射度:1,移动子弹散射度:2});
  const m={_parent:u,换弹标签:false,射击许可标签:true,是否单发:semi,射击速度:interval,
    主手是否单发:semi,副手是否单发:semi,主手射击速度:interval,副手射击速度:offInterval,
    主手剩余弹匣数:10,副手剩余弹匣数:10,剩余弹匣数:10,
    子弹属性:props('main'),子弹属性2:props('off'),
    枪:{枪:{装扮:{枪口位置:muzzle}}},枪2:{枪:{装扮:{枪口位置:muzzle}}},
    gotoAndPlay(label){this.label=label;},开始换弹(){this.换弹标签=true;c.ShootCore.stopForReload(u);}};
  u.man=m;u.长枪射击=c.WeaponFireCore.LONG_GUN_SHOOT;u.手枪射击=c.WeaponFireCore.PISTOL_SHOOT;u.手枪2射击=c.WeaponFireCore.PISTOL2_SHOOT;
  u.dispatcher={publish(event,...args){for(const fn of (handlers.get(event)||[]).slice())fn(...args);},
    subscribe(event,fn){if(!handlers.has(event))handlers.set(event,[]);handlers.get(event).push(fn);}};
  u.dispatcher.subscribe('processShot',(owner,slot,muz,p)=>c.FireEventComponent.processShot(owner,slot,muz,p));
  u.dispatcher.subscribe('processShot',(owner,slot,muz,p)=>{bulletOwners.set(p,{owner,slot});});
  r.gameworld.globalToLocal=()=>{};r.gameworld[name]=u;
  r.子弹区域shoot传递=p=>{const shot=bulletOwners.get(p);const row={frame:r.server.gameFrame,slot:shot.slot,interval:p.发射间隔毫秒,planned:p.发射计划帧数};
    shot.owner.shots.push(row);};
  u.shots=shots;if(hero)e.hero=u;
  m.开始射击=request=>c.ShootCore.startShooting(u,m,c.ShootCore.primaryParams,request);
  for(const [side,slot,timer] of [['主手','手枪','keepshooting'],['副手','手枪2','keepshooting2']]){
   m[side+'开始射击']=c.ShootInitCore._createHandShootFunction(m,u,{handPrefix:side,weaponType:slot,timerProperty:timer},
    {updateState(){},shouldAutoReloadOnEmpty:()=>false});
  }
  return {u,m,shots,handlers,start(side=0){u[side?'动作B':'动作A']=true;(dual?m[side?'副手开始射击':'主手开始射击']:m.开始射击)();},
   release(side=0){u[side?'动作B':'动作A']=false;}};
 }
 function tick(count=1,{pause=false,input=null,before=false}={}){
  for(let i=0;i<count;i++){
   r.暂停=pause;r.帧计时器.当前帧数++;
   if(before&&input)input();
   e.step(!pause);e.wheel.tick();
   if(!before&&input)input();
  }
 }
 return Object.assign(e,{c,r,fixture,tick});
}
const cases=[];function test(name,fn){cases.push([name,fn]);}
function frames(f,slot){return f.shots.filter(s=>!slot||s.slot===slot).map(s=>s.frame);}
function sequence(ms,count){return Array.from({length:count},(_,n)=>Math.ceil(n*Math.ceil(ms*30000)/1000000));}
function subFixture(e,{interval=80,capacity=1000,mp=0,consumeMode='onLoadGroup'}={}){
 const {c,r}=e;let balance=1000,paid=0,allowCommit=true;
 c.ItemUtil={singleContain:()=>balance>0?{}:null,singleSubmit:()=>{if(!allowCommit||balance<1)return false;balance--;paid++;return true;}};
 c.SubweaponDataUtil={getSubweaponData:data=>data.subweapon};
 c.UnitActionIntentService={cancelKind(){}};
 c.org.flashNight.arki.skill={SkillFeaturePolicy:{isEnabled:()=>false}};
 loadClass(c,path.join(folder,'arki/unit/Action/Shoot/LongGunSubWeaponCore.as'),'LongGunSubWeaponCore');
 c.org.flashNight.arki.unit.Action.Shoot.LongGunSubWeaponCore=c.LongGunSubWeaponCore;
 c.org.flashNight.arki.unit.Action.Shoot.ReloadManager=c.ReloadManager;
 const f=e.fixture({name:'subprobe',interval:75,hero:false});f.u.mp=1000;
 const data={data:{},weapontype:'突击步枪',subweapon:{cd:interval,capacity,initialLoaded:capacity,mp,
  consumeMode,consumeTiming:'onReloadCommit',fireCost:1,hitBehavior:{},power:100,impact:1}};
 ok(c.LongGunSubWeaponCore.configureUnit(f.u,data));
 return Object.assign(f,{data,sub(){f.u.动作B=true;return c.LongGunSubWeaponCore.requestShoot(f.u);},
  getPaid:()=>paid,setCommit(v){allowCommit=v;}});
}
test('fixed automatic whole-source cadence and exact accepted ammo',()=>{
 for(const ms of [40,75,80,100,150,250,1000,4275,10,15,30,Number.MIN_VALUE]){
  const e=env(),f=e.fixture({interval:ms});f.start();e.tick(3000);
  const seq=frames(f),expected=ms<1000/30?Array.from({length:3001},(_,i)=>i):sequence(ms,seq.length);
  eq(seq,expected,'global never-early '+ms);eq(f.u.长枪.value.shot,seq.length);
  eq(new Set(seq).size,seq.length,'one full commit per channel/frame');
  f.release();e.tick(150);eq(e.wheel.getActiveTaskCount(),0,'released firing tasks retire');
 }
});
test('same game frame start/callback ordering cannot double submit',()=>{
 for(const before of [false,true]){
  const e=env(),f=e.fixture({interval:75});f.start();
  e.tick(120,{before,input:()=>{f.m.开始射击();f.m.开始射击();}});
  eq(frames(f),sequence(75,54));eq(f.u.长枪.value.shot,54);
 }
});
test('independent semiauto clicks retain ceil minimum',()=>{
 for(const gs of [false,true]){
  const e=env(),f=e.fixture({interval:75,semi:true,gs});
  for(let i=0;i<120;i++){f.start();f.release();e.tick();}
  const minimum=Math.ceil(75*(gs?.85:1)*30/1000);
  const seq=frames(f);ok(seq.length>10);
  for(let i=1;i<seq.length;i++)ok(seq[i]-seq[i-1]>=minimum,'tap minimum');
 }
});
test('gunslinger hold phase, then release and tap, does not borrow fractional credit',()=>{
 const e=env(),f=e.fixture({interval:75,semi:true,gs:true});f.start();e.tick(90);
 const seq=frames(f);eq(seq,sequence(93.75,33));eq(f.shots[0].interval,63.75);
 f.release();e.tick();f.start();
 if(frames(f).at(-1)===91)ok(91-seq.at(-1)>=2);
 e.tick(60);ok(f.shots.every(s=>s.planned>=1));
});
test('dual lanes use independent phase and scoped interval stamps',()=>{
 const e=env(),f=e.fixture({dual:true,interval:75,offInterval:80});f.start(0);f.start(1);e.tick(120);
 eq(frames(f,'手枪'),sequence(75,54));eq(frames(f,'手枪2'),sequence(80,51));
 ok(f.shots.filter(s=>s.slot==='手枪').every(s=>s.interval===75));
 ok(f.shots.filter(s=>s.slot==='手枪2').every(s=>s.interval===80));
 eq(f.u.手枪.value.shot,54);eq(f.u.手枪2.value.shot,51);
});
test('actual subweapon and primary interleave independently under input/callback competition',()=>{
 for(const before of [false,true]){
  const e=env(),f=subFixture(e);f.start();f.sub();
  const weapon=f.u.长枪副武器,method=f.u.长枪副武器射击;
  e.tick(120,{before,input:()=>f.sub()});
  eq(frames(f,'长枪'),sequence(75,54));eq(frames(f,'长枪副武器'),sequence(80,51));
  eq(f.u.长枪副武器,weapon,'input preserves configured virtual weapon identity');
  eq(f.u.长枪副武器射击,method,'no per-request wrapper recreation');
  eq(f.u.长枪副武器.value.shot,51);eq(f.u.长枪.value.subweaponShot,51);
 }
});
test('subweapon payment failure has no ammo/phase success and cannot leak to primary',()=>{
 const e=env(),f=subFixture(e,{interval:150,mp:3,consumeMode:'onFire'});f.setCommit(false);
 eq(f.sub(),false);const lane=e.c.ShootCore.getCadence(f.u,e.c.ShootCore.subweaponParams);
 eq(f.shots.length,0);eq(f.u.mp,1000);eq(f.u.长枪副武器.value.shot,0);eq(lane.lastFrame,-1);eq(lane.due,0);eq(lane.busy,false);
 f.start();eq(frames(f,'长枪'),[0]);f.setCommit(true);eq(f.sub(),true);
 eq(frames(f,'长枪副武器'),[0]);eq(f.u.mp,997);eq(f.getPaid(),1);
 e.c.ShootCore.stopForReload(f.u);e.tick(1);eq(f.sub(),false);eq(f.getPaid(),1);
 e.tick(4);eq(f.sub(),true);eq(f.getPaid(),2);eq(f.u.长枪副武器.value.shot,2);
});
test('subweapon configure replacement retains channel positive cooldown and retires old scheduled identity',()=>{
 const e=env(),f=subFixture(e,{interval:150});f.sub();const old=f.u.长枪副武器;
 e.tick();e.c.ShootCore.cleanupLane(f.u,e.c.ShootCore.subweaponParams,true);
 ok(e.c.LongGunSubWeaponCore.configureUnit(f.u,f.data));ok(f.u.长枪副武器!==old);
 eq(f.sub(),false);e.tick(4);eq(f.sub(),true);eq(frames(f,'长枪副武器'),[0,5]);
});
test('failed shot does not move deadline/phase or leak candidate to next lane',()=>{
 const e=env(),f=e.fixture({dual:true});f.u.手枪射击=()=>false;f.start();
 const lane=e.c.ShootCore.getCadence(f.u,e.c.ShootCore.primaryParams);
 eq(lane.lastFrame,-1);eq(lane.due,0);eq(lane.phase.remainder,0);eq(lane.busy,false);
 eq(f.u.__pendingFireInterval,0);eq(f.u.__pendingFireCadence,undefined);
 f.start(1);eq(f.shots.length,1);eq(f.shots[0].interval,80);
 f.u.手枪射击=e.c.WeaponFireCore.PISTOL_SHOOT;f.start(0);eq(f.shots.length,2);
});
test('missing muzzle and empty magazine have no debit or cadence success',()=>{
 const e=env(),f=e.fixture();f.m.枪.枪.装扮.枪口位置=null;f.start();
 eq(f.shots.length,0);eq(f.u.长枪.value.shot,0);eq(f.u.__pendingFireInterval,0);
 f.u.长枪.value.shot=f.u.长枪弹匣容量;f.start();eq(f.shots.length,0);
});
test('reload cleanup retains positive deadline; denied interrupt cannot open early',()=>{
 const e=env(),f=e.fixture({interval:150});f.start();e.tick();
 e.c.ShootCore.stopForReload(f.u);f.m.换弹标签=true;e.tick();f.m.换弹标签=false;
 f.start();eq(frames(f),[0]);e.tick(2);f.start();eq(frames(f),[0]);e.tick();f.start();eq(frames(f),[0,5]);
});
test('pause freezes deadlines, no wall clock catch-up or paused retries',()=>{
 const e=env(),f=e.fixture({interval:75});f.start();e.tick();
 const taskCount=e.wheel.getActiveTaskCount();e.tick(300,{pause:true,input:()=>f.m.开始射击()});
 eq(frames(f),[0]);eq(e.r.server.gameFrame,1);ok(e.wheel.getActiveTaskCount()<=taskCount);
 e.tick(2);eq(frames(f),[0,3]);e.tick(2);eq(frames(f),[0,3,5]);
});
test('same-path replacement identity rejects old task callbacks',()=>{
 const e=env(),f=e.fixture();f.start();const old=e.c.ShootCore.getCadence(f.u,e.c.ShootCore.primaryParams);
 // Plain-object analog only: the AS2 suite exercises actual MovieClip rebinding.
 delete f.u._fireCadence_keepshooting;f.u.主手射击中=false;delete f.u.keepshooting;
 const fresh=e.c.ShootCore.getCadence(f.u,e.c.ShootCore.primaryParams);
 eq(e.c.ShootCore.cadenceTick(f.u,old),0);eq(fresh.lastFrame,-1);eq(f.shots.length,1);
});
test('stale gunslinger release poll cannot cancel a same-path replacement chain',()=>{
 const e=env(),old=e.fixture({name:'hero',semi:true,gs:true});old.start();
 const core=e.c.ShootCore,owner=core.getCadence(old.u,core.primaryParams),oldPoll=owner.releasePollId;
 const fresh=e.fixture({name:'hero',semi:true,gs:true});fresh.start();
 const next=core.getCadence(fresh.u,core.primaryParams),poll=fresh.u._gunslingerReleasePoll_keepshooting;
 const chain=fresh.u._gunslingerChain_keepshooting,phase=next.phase.remainder;
 core._pollGunslingerRelease(fresh.u,'_gunslingerReleasePoll_keepshooting','_gunslingerChain_keepshooting','动作A',owner);
 eq(fresh.u._gunslingerReleasePoll_keepshooting,poll);eq(fresh.u._gunslingerChain_keepshooting,chain);
 eq(next.chain,true);eq(next.phase.remainder,phase);eq(owner.releasePollId,null);
 ok(!e.wheel.activeTasks[oldPoll],'obsolete polling task retires itself');
 fresh.release();e.tick();eq(fresh.u._gunslingerReleasePoll_keepshooting,undefined);
});
test('deadline survives weapon identity replacement; old task cannot fire new item',()=>{
 const e=env(),f=e.fixture({interval:150});f.start();e.tick();
 const old=e.c.ShootCore.getCadence(f.u,e.c.ShootCore.primaryParams);f.u.长枪={value:{shot:0}};
 e.c.ShootCore.cleanup(f.u,false);f.start();eq(frames(f),[0]);
 e.tick(4);f.start();eq(frames(f),[0,5]);eq(old.weapon,f.u.长枪);
});
test('pre-fire and processShot reentrancy cannot consume twice',()=>{
 const e=env(),f=e.fixture();
 f.u.dispatcher.subscribe('长枪射击',()=>f.m.开始射击());
 f.u.dispatcher.subscribe('processShot',()=>e.c.WeaponFireCore.executeShot(f.u,'长枪',f.m.枪.枪.装扮.枪口位置,f.m.子弹属性));
 f.start();eq(f.shots.length,1);eq(f.u.长枪.value.shot,1);e.tick(15);eq(frames(f),sequence(75,7));
});
test('cross-channel nested event preserves its own quote and rejects mismatched pending ownership',()=>{
 const e=env(),f=e.fixture({dual:true,interval:75,offInterval:80});
 f.u.dispatcher.subscribe('processShot',(owner,slot)=>{if(slot==='手枪')f.start(1);});
 f.start();e.tick(30);
 eq(frames(f,'手枪'),sequence(75,14));eq(frames(f,'手枪2'),sequence(80,13));
 ok(f.shots.filter(s=>s.slot==='手枪').every(s=>s.interval===75));
 ok(f.shots.filter(s=>s.slot==='手枪2').every(s=>s.interval===80));
 eq(f.u.__pendingFireCadence,undefined);eq(f.u.__pendingFireInterval,0);
 const other=env(),g=other.fixture({dual:true});
 g.u.手枪射击=(m,p)=>other.c.WeaponFireCore.executeShot(g.u,'手枪2',m,p);g.start();
 eq(g.shots.length,0);eq(g.u.手枪2.value.shot,0);eq(g.u.__pendingFireCadence,undefined);
 g.start(1);eq(g.shots.length,1);eq(g.shots[0].slot,'手枪2');eq(g.shots[0].interval,80);
});
test('dynamic next-period evaluator commits only success, live base and legal identity',()=>{
 const e=env(),f=e.fixture({interval:200});let committed=0;
 const provider={evaluate:(u,slot,base,frame,count)=>200-10*Math.min(count-1,10),committed(){committed++;}};
 ok(e.c.ShootCore.setIntervalProvider(f.u,e.c.ShootCore.primaryParams,f.u.长枪,provider));
 f.start();e.tick(180);let ideal=0;
 for(let i=1;i<f.shots.length;i++){ideal+=Math.ceil((200-10*Math.min(i-1,10))*30000);eq(f.shots[i].frame,Math.ceil(ideal/1e6));}
 eq(committed,f.shots.length);const before=committed;
 f.u.长枪射击=()=>false;e.tick(20);eq(committed,before);
});
test('late denied lane resumes without overdue firing debt',()=>{
 const e=env(),f=e.fixture({interval:75});f.start();e.tick(3);f.m.射击许可标签=false;e.tick(60);
 eq(frames(f),[0,3]);f.m.射击许可标签=true;f.start();const at=e.r.server.gameFrame;
 e.tick(3);eq(frames(f).slice(-2),[at,at+3]);
});
test('finite invalid periods reject without allocating active firing tasks',()=>{
 for(const interval of [0,-1,NaN,Infinity,-Infinity,2000001]){
  const e=env(),f=e.fixture({interval});f.start();eq(f.shots.length,0);eq(e.wheel.getActiveTaskCount(),0);
 }
});
test('borrowed single shot shares manual budget and never leaves an auto firing loop',()=>{
 const e=env(),f=e.fixture({interval:75});const request={weapon:f.u.长枪,kind:'eye',man:null};
 f.u.__borrowedLongGunShot=request;f.m.开始射击(request);delete f.u.__borrowedLongGunShot;
 eq(f.shots.length,1);f.start();eq(f.shots.length,1);e.tick(10);eq(f.shots.length,1);
 f.start();eq(f.shots.length,2);
});
test('processShot cleanup and reentry preserve emitted budget and stop the old continuation',()=>{
 const e=env(),f=e.fixture({interval:150});let nested=false;
 f.u.dispatcher.subscribe('processShot',()=>{if(!nested){nested=true;e.c.ShootCore.cleanup(f.u,true);f.m.开始射击();}});
 f.start();eq(frames(f),[0]);const lane=e.c.ShootCore.getCadence(f.u,e.c.ShootCore.primaryParams);
 eq(lane.lastFrame,0);eq(lane.due,5);eq(lane.count,1);eq(lane.busy,false);
 e.tick(1);f.start();eq(frames(f),[0]);e.tick(4);f.start();eq(frames(f),[0,5]);
});
test('direct emitter cannot escape a standard channel positive cooldown',()=>{
 const e=env(),f=e.fixture({interval:150});f.start();e.tick();
 eq(e.c.WeaponFireCore.executeShot(f.u,'长枪',f.m.枪.枪.装扮.枪口位置,f.m.子弹属性),false);
 eq(frames(f),[0]);eq(f.u.长枪.value.shot,1);
});
test('single pistol2 direct emission shares its actual primary channel budget',()=>{
 const e=env(),f=e.fixture({interval:150});f.u.攻击模式='手枪2';f.u.状态='手枪2站立';f.u.手枪2属性.interval=150;
 f.start();e.tick();
 eq(e.c.WeaponFireCore.executeShot(f.u,'手枪2',f.m.枪.枪.装扮.枪口位置,f.m.子弹属性),false);
 eq(frames(f),[0]);eq(e.c.ShootCore.getCadence(f.u,e.c.ShootCore.primaryParams).manualDue,5);
 eq(f.u._fireCadence_keepshooting2,undefined,'single pistol2 cannot create a competing offhand authority');
 e.tick(4);eq(frames(f),[0,5]);
});
test('external armRateLimit is stack-external and cannot corrupt an in-flight candidate',()=>{
 const e=env(),f=e.fixture({interval:150});
 f.u.dispatcher.subscribe('processShot',()=>e.c.ShootCore.armRateLimit(f.u,'keepshooting',1000));
 f.start();const lane=e.c.ShootCore.getCadence(f.u,e.c.ShootCore.primaryParams);
 eq([lane.lastFrame,lane.due,lane.manualDue,lane.phase.plannedFrames,lane.count],[0,5,5,5,1]);
 eq(lane.phase.remainder,500000);e.tick(5);eq(frames(f),[0,5]);
 f.release();e.c.ShootCore.cleanup(f.u,true);e.c.ShootCore.armRateLimit(f.u,'keepshooting',1000);
 eq(lane.manualDue,35);eq(lane.due,35);eq(lane.phase.candidateValid,false);
 f.start();eq(frames(f),[0,5]);
});
test('provider replacement/removal is rejected in-flight and allowed after committed',()=>{
 const e=env(),f=e.fixture({interval:150});let originalCommits=0,newCommits=0,rejected;
 const replacement={evaluate:(u,s,b)=>b,committed(){newCommits++;}};
 const original={evaluate:(u,s,b)=>b,committed(){originalCommits++;
  eq(e.c.ShootCore.setIntervalProvider(f.u,e.c.ShootCore.primaryParams,f.u.长枪,replacement),true,'post-commit replacement is legal');}};
 e.c.ShootCore.setIntervalProvider(f.u,e.c.ShootCore.primaryParams,f.u.长枪,original);
 f.u.dispatcher.subscribe('processShot',()=>{
  if(originalCommits===0){
   rejected=e.c.ShootCore.setIntervalProvider(f.u,e.c.ShootCore.primaryParams,f.u.长枪,replacement);
   e.c.ShootCore.clearIntervalProvider(f.u,e.c.ShootCore.primaryParams,original);
   eq(e.c.ShootCore.getCadence(f.u,e.c.ShootCore.primaryParams).provider,original,'in-flight original owner retained');
  }
 });
 f.start();eq(rejected,false);eq(originalCommits,1);eq(newCommits,0);
 const lane=e.c.ShootCore.getCadence(f.u,e.c.ShootCore.primaryParams);
 eq(lane.provider,replacement);eq(lane.count,0);eq(lane.due,5);
 e.tick(5);eq(newCommits,1);eq(lane.count,1);eq(frames(f),[0,5]);
});
test('authored direct frame periods retain legacy exact frames without bypassing channel budget',()=>{
 for(const period of [1,2,4,8]){
  const e=env(),f=e.fixture({interval:period*1000/30});
  const fire=()=>{f.u.__pendingFireInterval=period*1000/30;
   return e.c.WeaponFireCore.executeShot(f.u,'长枪',f.m.枪.枪.装扮.枪口位置,f.m.子弹属性);};
  eq(fire(),true);eq(fire(),false,'same-frame direct duplicate');
  for(let i=1;i<=5;i++){e.tick(period);eq(fire(),true,'authored '+period+' frames');}
  eq(frames(f),[0,1,2,3,4,5].map(i=>i*period));
  ok(f.shots.every(s=>s.planned===undefined),'legacy producer has no migrated plan stamp');
 }
});
test('independent manual exact-frame periods retain their old minimum conversion',()=>{
 for(const period of [1,2,4,8]){
  const e=env(),f=e.fixture({interval:period*1000/30,semi:true});
  for(let i=0;i<=period*8;i++){f.start();f.release();if(i<period*8)e.tick();}
  eq(frames(f),Array.from({length:9},(_,i)=>i*period));
  ok(f.shots.every(s=>s.planned===period),'manual plan matches legacy minimum');
 }
});
test('provider committed cleanup cannot resurrect the just-stopped chain',()=>{
 const e=env(),f=e.fixture({interval:150});
 e.c.ShootCore.setIntervalProvider(f.u,e.c.ShootCore.primaryParams,f.u.长枪,
  {evaluate:(u,s,b)=>b,committed(){e.c.ShootCore.cleanup(f.u,true);}});
 f.start();eq(frames(f),[0]);eq(f.u.主手射击中,false);
 const lane=e.c.ShootCore.getCadence(f.u,e.c.ShootCore.primaryParams);
 eq(lane.due,5);eq(lane.manualDue,5);eq(lane.stopAfterCommit,true);eq(e.wheel.getActiveTaskCount(),0);
 e.tick(20);eq(frames(f),[0]);eq(e.wheel.getActiveTaskCount(),0);
});
test('revoked action permission cancels only its lane even while cooldown is active',()=>{
 const e=env(),f=e.fixture({dual:true,interval:150,offInterval:250});f.start();f.start(1);
 const a=e.c.ShootCore.getCadence(f.u,e.c.ShootCore.primaryParams),b=e.c.ShootCore.getCadence(f.u,e.c.ShootCore.secondaryParams);
 f.m.射击许可标签=false;
 eq(e.c.ShootCore.continuousShoot(f.u,'手枪',150,e.c.ShootCore.primaryParams),false);
 eq(f.u.主手射击中,false);eq(f.u.副手射击中,true);eq(a.due,5);eq(b.due,8);
 eq(f.u.射击最大后摇中,true);eq(f.shots.length,2);eq(a.stopAfterCommit,true);
});
test('new equipment provider starts with its own successful count; failure never advances it',()=>{
 const e=env(),f=e.fixture({interval:75});f.start();e.tick(9);f.release();e.tick(5);
 f.u.长枪={value:{shot:0}};const seen=[];
 e.c.ShootCore.setIntervalProvider(f.u,e.c.ShootCore.primaryParams,f.u.长枪,{evaluate:(u,s,b,n,count)=>{seen.push(count);return b;}});
 f.start();eq(seen,[1]);e.tick(3);eq(seen,[1,2]);
 eq(Object.keys(e.c.ShootCore._lastShotTimes).length,0,'no globally retained actor lanes');
});
test('direct fire after equipment swap retires the previous provider',()=>{
 const e=env(),f=e.fixture({interval:150}),core=e.c.ShootCore;
 const oldWeapon=f.u.长枪,oldNotifications=[];
 core.setIntervalProvider(f.u,core.primaryParams,oldWeapon,{
  evaluate:(u,slot,base)=>base,committed:(u,slot)=>oldNotifications.push(u[slot])
 });
 f.start();f.release();e.tick(8);core.cleanup(f.u,true);
 const replacement={name:'replacement',value:{shot:0}};f.u.长枪=replacement;
 const muzzle=f.m.枪.枪.装扮.枪口位置;
 eq(e.c.WeaponFireCore.executeShot(f.u,'长枪',muzzle,f.m.子弹属性),true);
 eq(replacement.value.shot,1);
 eq(oldNotifications,[oldWeapon]);
 const lane=core.getCadence(f.u,core.primaryParams);
 eq(lane.weapon,replacement);eq(lane.provider,undefined);eq(lane.providerWeapon,undefined);
 let newNotifications=0;
 core.setIntervalProvider(f.u,core.primaryParams,replacement,{
  evaluate:(u,slot,base)=>base,committed(){newNotifications++;}
 });
 eq(e.c.WeaponFireCore.executeShot(f.u,'长枪',muzzle,f.m.子弹属性),false);
 e.tick(5);
 eq(e.c.WeaponFireCore.executeShot(f.u,'长枪',muzzle,f.m.子弹属性),true);
 eq(newNotifications,1);
});
test('weapon replacement during dispatch preserves the shot without notifying an obsolete provider',()=>{
 const e=env(),f=e.fixture({interval:150}),core=e.c.ShootCore;
 const oldWeapon=f.u.长枪,replacement={name:'replacement',value:{shot:0}};
 let notifications=0;
 core.setIntervalProvider(f.u,core.primaryParams,oldWeapon,{
  evaluate:(u,slot,base)=>base,committed(){notifications++;}
 });
 f.u.dispatcher.subscribe('processShot',()=>{f.u.长枪=replacement;});
 f.start();
 const lane=core.getCadence(f.u,core.primaryParams);
 eq(frames(f),[0]);eq(oldWeapon.value.shot,1);eq(replacement.value.shot,0);
 eq(lane.manualDue,5);eq(lane.provider,undefined);eq(notifications,0);
});
let failed=0;
if(require.main===module){
for(const [name,fn] of cases){try{fn();console.log('PASS '+name);}catch(error){failed++;console.error('FAIL '+name+'\n'+error.stack);}}
console.log(JSON.stringify({suite:'source-shoot-cadence',cases:cases.length,passed:cases.length-failed,failed,assertions,
 evidence:'actual AS2 method bodies in Node; not AVM1 or SWF execution'}));
if(failed)process.exitCode=1;
}
module.exports={env};
