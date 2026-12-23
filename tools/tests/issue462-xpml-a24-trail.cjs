'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {performance}=require('node:perf_hooks');
const {ROOT}=require('../issue462/as2-runtime.cjs');
const {functionBody,eraseTypes}=require('../cf6-soldier-assets/offline/as2-source.js');
const {fixture,flashClip,check,equal,test,assertNativeSourceReplay,observations,BASE,getAssertions}=require('./issue462-xpml-a24.cjs');
const costs=[];
function trails(){
 const f=fixture(),{c,r,load,rt}=f;
 for(const p of ['naki/RandomNumberEngine/BaseRandomNumberEngine','naki/RandomNumberEngine/SeededLinearCongruentialEngine','arki/render/VisualRandom','neur/Event/Delegate','sara/util/ObjectPool','arki/render/Sam4ProjectileTrail'])load(p);
 r.gameworld.效果=flashClip(r.gameworld,'效果');
 r.gameworld.子弹区域=flashClip(r.gameworld,'子弹区域');
 c.VisualRandom.getEngine().setSeed(462);
 const trail=c.Sam4ProjectileTrail;
 function bullet(kind='萨姆地狱火箭弹') {const b=flashClip(r.gameworld.子弹区域,'projectile'+r.gameworld.子弹区域.getNextHighestDepth());b.子弹种类=kind;b.子弹威力=100;b.flags=64;b.stateFlags=0;return b;}
 return {...f,trail,bullet};
}
function drawCount(clip,seen=new Set()){if(!clip||seen.has(clip))return 0;seen.add(clip);let sum=clip.drawCalls||0;for(const [k,v] of Object.entries(clip))if(v&&v._parent===clip)sum+=drawCount(v,seen);return sum;}
function runTrails(){
 test('trail static geometry, effective pause, bounded births/pool, zero idle driver',()=>{
  for(const n of [0,1,5,32,128]){
   const f=trails(),{trail,r,bus,tick}=f;
   let admitted=0;const bullets=[];for(let i=0;i<n;i++){const b=f.bullet();bullets.push(b);if(trail.bind(b,b.子弹种类))admitted++;}
   equal(admitted,Math.min(n,32),'active flame admission cap');
   const birthDraws=drawCount(r.gameworld);let maxPuffs=0,maxBirths=0,previousTotal=0;const samples=[];
   for(let i=0;i<120;i++){const start=performance.now();tick();samples.push((performance.now()-start)*1000);const total=trail.puffs.length+(trail.pool?.getPoolSize()||0);maxPuffs=Math.max(maxPuffs,trail.puffs.length);maxBirths=Math.max(maxBirths,total-previousTotal);previousTotal=total;check(trail.puffs.length<=96&&total<=96,'active + pooled hard bound');}
   const warmDraws=drawCount(r.gameworld);tick(60);equal(drawCount(r.gameworld),warmDraws,'warmed frames transform only, no redraw');
   check(maxBirths<=4,'max4 created smoke per effective frame');
   const ages=Array.from(trail.rockets,x=>x.age),smokeAge=Array.from(trail.puffs,x=>x.age);r.暂停=true;tick(90);equal(Array.from(trail.rockets,x=>x.age),ages,'pause freezes flames');equal(Array.from(trail.puffs,x=>x.age),smokeAge,'pause freezes smoke');r.暂停=false;
   for(const b of bullets)trail.release(b);tick(40);equal([trail.rockets.length,trail.puffs.length,trail.listening],[0,0,false],'idle unsubscribes frame driver');
   check(!bus.listeners.frameUpdate||bus.listeners.frameUpdate.count===0,'no unowned frame subscription');
   samples.sort((a,b)=>a-b);costs.push({sourceVmTimingOnly:true,medianUs:Number(samples[60].toFixed(2)),p95Us:Number(samples[114].toFixed(2)),requested:n,admitted,maxPuffs,maxNewClipsInFrame:maxBirths,birthDrawCalls:birthDraws,warmDrawCalls:warmDraws,poolHighWater:trail.pool?.getPoolSize()||0});
   bus.publish0('SceneChanged');check(trail.pool==null&&trail.smoke==null&&trail.bus==null,'scene drops warm pool and listener');
  }
 });
 test('trail scene/bullet ordinary token rejects stale handles and duplicate frame/callback',()=>{
  const f=trails(),{trail,r,bus,tick}=f;const b=f.bullet();check(trail.bind(b,b.子弹种类),'bind');const record=b.__sam4TrailOwner,oldSession=trail.session,oldTick=oldSession.onFrame,oldScene=oldSession.onSceneChanged;
  check(trail.bind(b,b.子弹种类)&&trail.rockets.length===1,'idempotent binding');tick();const age=record.age,puffs=trail.puffs.length;bus.publish0('frameUpdate');equal([record.age,trail.puffs.length],[age,puffs],'duplicate same frame inert');
  // Model the AVM1 alias hazard explicitly: old record now reads a foreign owner.
  const fresh={foreign:true};b.__sam4TrailOwner=fresh;record.flame.__sam4TrailOwner=fresh;tick();equal(trail.rockets.length,0,'old ownership retires');check(b.__sam4TrailOwner===fresh&&record.flame===null,'new owner is not removed');
  bus.publish0('SceneChanged');r.gameworld.__stageReturnWorldIdentity={};const b2=f.bullet();trail.bind(b2,b2.子弹种类);const newRecord=b2.__sam4TrailOwner;
  oldTick.call(oldSession);oldScene.call(oldSession);check(b2.__sam4TrailOwner===newRecord&&trail.rockets.length===1,'old scene callback cannot clear new scene');
  r.暂停=true;bus.publish0('SceneChanged');equal([trail.rockets.length,trail.puffs.length,trail.listening],[0,0,false],'scene cleanup independent of combat pause');
 });
 test('trail vanish, missing effects layer and visual-disabled/foreign bullet fallbacks',()=>{
  const f=trails(),{trail,r,tick}=f;let b=f.bullet();trail.bind(b,b.子弹种类);b._currentframe=3;tick();equal(trail.rockets.length,0,'rocket authored vanish frame3 removes flame');
  b=f.bullet('毁灭者穿刺榴弹');trail.bind(b,b.子弹种类);b._currentframe=2;tick();equal(trail.rockets.length,0,'A24 authored vanish frame2 removes flame');
  trail.resetScene();delete r.gameworld.效果;b=f.bullet('毁灭者穿刺榴弹');check(trail.bind(b,b.子弹种类),'flame visible without smoke layer');tick(10);equal(trail.puffs.length,0,'missing effects layer produces no smoke allocation');
  r.是否视觉元素=false;const disabled=f.bullet();check(!trail.bind(disabled,disabled.子弹种类)&&disabled._visible,'effect preference retains original bullet');r.是否视觉元素=true;check(!trail.bind(f.bullet('SBC穿刺铀制炮弹'),'SBC穿刺铀制炮弹'),'SBC has no rocket exhaust');
 });
 test('trail native TestLoader suite source replay (not AVM1 alias proof)',()=>{
  const f=trails();f.load('arki/render/Sam4ProjectileTrailTest');f.c.Sam4ProjectileTrailTest.runAllTests();assertNativeSourceReplay(f,'Sam4ProjectileTrailTest');
 });
}
function productionFixture(){
 const f=trails(),{c,r,load,rt}=f;
 // The production sender checks the melee hook before creating a bullet.
 load('arki/unit/Action/Skill/BladeCombo');
 load('arki/render/Sam4DisplayLayer');
 for(const p of ['arki/component/Damage/CritResolver','arki/bullet/BulletComponent/Init/BulletInitializer','arki/bullet/BulletComponent/Type/BulletTypeUtil','arki/bullet/BulletComponent/Type/BulletTypesetter','arki/bullet/BulletComponent/Lifecycle/BulletLifecycle','arki/bullet/BulletComponent/Lifecycle/NormalBulletLifecycle','arki/bullet/BulletComponent/Lifecycle/PierceBulletProfile','arki/bullet/BulletComponent/Utils/ShootingAngleCalculator','arki/bullet/Factory/BulletFactory'])load(p);
 load('arki/bullet/BulletComponent/Loader/AttributeLoader');
 load('arki/bullet/BulletComponent/Lifecycle/UnitBulletLifecycle');
 // Use the installed XML and AS2 loader. Without its additional flags rockets
 // silently exercise the ordinary MC branch instead of the world unit path.
 const input=JSON.parse(require('node:child_process').execFileSync('python',['-c',`
import json,xml.etree.ElementTree as ET
print(json.dumps({b.findtext('name'):{e.tag:e.text for e in b.find('attribute/unitBullet')}
    for b in ET.parse('data/items/bullets_cases.xml').iter('bullet')
    if b.find('attribute/unitBullet') is not None}))
`],{cwd:ROOT,encoding:'utf8'}));
 const loader=new c.AttributeLoader();
 for(const key of ['萨姆地狱火箭弹','萨姆制导火箭弹','毒刺']){
  assert.ok(input[key],key+' requires the real unitBullet XML');
  c.BulletInitializer.attributeMap[key]=loader.load({name:key,attribute:{unitBullet:input[key]}});
 }
 const metrics={created:[],colliderReleases:0,damageManagers:0,muzzles:0,sounds:[],shells:0};
 const colliderFactory={createFromBullet:()=>({getFactory:()=>colliderFactory}),releaseCollider:()=>metrics.colliderReleases++};
 c.ChainDetector={processChainDetection:()=>colliderFactory};c.DamageManagerFactory={resolveForBullet:()=>{metrics.damageManagers++;return {};}};c.BulletQueueProcessor={createNormalPreCheck:()=>function(){return true;}};
 c.MovementSystem={createMovementForBullet:()=>({updateMovement(){}})};c.LinearCongruentialEngine={getInstance:()=>({randomOffset:()=>0})};
 r.联弹系统={对象化模板:{}};r.collisionLayer={hitTest:()=>false};
 rt.setPackage('org.flashNight.arki.render.BulletVisualProbe',{registerNormal(){}});
 rt.setPackage('org.flashNight.arki.render.CombatFxBridge',{tryBulletShake(){},tryMuzzle:()=>false});
 rt.setPackage('org.flashNight.arki.render.EquipmentLightBridge',{registerBullet(){}});
 rt.setPackage('org.flashNight.arki.render.WorkerProjectionPolicy',{isCommitted:()=>false});
 c.EffectSystem={Effect:()=>{metrics.muzzles++;return {};}};c.ShellSystem={launchShell:()=>metrics.shells++};r.soundEffectManager={playSound:id=>metrics.sounds.push(id)};
 c._hiddenWeaponRelayMap={};
 const attach=function(kind,name,depth,props){const b=flashClip(this,name);Object.assign(b,props);b.play=function(){this.playing=true;};b.addProperty=function(key,get,set){Object.defineProperty(this,key,{get,set,enumerable:true,configurable:true});};b.area=flashClip(b,'area');metrics.created.push(b);return b;};
 r.gameworld.子弹区域.attachMovie=r.gameworld.attachMovie=attach;
 c.DepthManager={instance:{
   reserveAttachment:(world,props)=>({depth:world.getNextHighestDepth(),initial:props}),
   acceptAttachment:(b)=>{b.__dmOwner={};return b._parent===r.gameworld;},
   destroyMovieClip:(b,owner)=>{assert.equal(b.__dmOwner,owner);delete b._parent[b._name];b._parent=undefined;}
 }};
 c.BasicAttributeInitializer={initializeWithoutPosition:()=>{}};
 c.StaticInitializer={initializeUnit:b=>{b.dispatcher={subscribeSingle(){},destroy(){}};}};
 c.TargetCacheManager={removeUnit(){}};
 r.帧计时器.unitUpdateWheel={remove(){}};

 const script='scripts/逻辑/战斗系统/战斗系统_fs_lsy_aka_重写子弹生成逻辑.as';
 const normalized=fs.readFileSync(path.join(ROOT,script),'utf8').replace('_root.子弹区域shoot传递 = function(','_root.子弹区域shoot传递=function(');
 const body=eraseTypes(functionBody(normalized,'_root.子弹区域shoot传递'));
 vm.runInContext('_root.子弹区域shoot传递='+body,c,{filename:script});
 return {...f,metrics};
}
function runProduction(){
 test('XPML production registered skill -> sender -> type/init -> factory -> lifecycle -> render',()=>{
  const f=productionFixture(),{c,r,tick,metrics,trail}=f,{u}=f.actor();u.方向='右';u.命中率=100;u.man.子弹属性.Z轴攻击范围=30;
  check(f.fire(u),'production registered release');tick(20);equal(metrics.created.length,5,'factory creates5 actual clip-port instances');equal(metrics.sounds,['Rocket.wav','Rocket.wav','Rocket.wav','Rocket.wav','Rocket.wav'],'production sender dispatches each sound');equal([metrics.muzzles,metrics.shells,metrics.damageManagers],[5,5,5],'one factory lifecycle/effect/shell per shot');
  check(metrics.created.every(b=>b._parent===r.gameworld && b.hitPoint===3 && b.unitBulletZTolerance===25),
   'all guided rockets use the configured interceptable unit lifecycle');
  check(metrics.created.every(b=>b.__sam4TrailOwner&&typeof b.onEnterFrame==='function'&&typeof b.removeMovieClip==='function'),'all rockets reach formal trail/lifecycle');
  const one=metrics.created[0],record=one.__sam4TrailOwner;one.removeMovieClip();equal([trail.rockets.length,metrics.colliderReleases,record.index],[4,1,-1],'safe remove releases collider and trail immediately');
  const props={子弹种类:'普通子弹',子弹威力:100,子弹速度:40,霰弹值:1,子弹散射度:0,发射者:u._name,shootX:12,shootY:0,shootZ:100,声音:'',发射效果:''};
  const direct=r.子弹区域shoot传递({...props,子弹种类:'萨姆地狱火箭弹'});
  check(direct._parent===r.gameworld&&direct.hitPoint===3&&!!direct.__sam4TrailOwner,'ordinary XPML rocket uses WorldY and owns a trail');
  direct.removeMovieClip();direct.removeMovieClip();
  equal([trail.rockets.length,metrics.colliderReleases],[4,2],'reentrant unit cleanup retires once');
  const stinger=r.子弹区域shoot传递({...props,子弹种类:'毒刺'});
  check(stinger._parent===r.gameworld&&!stinger.__sam4TrailOwner&&stinger.hitPoint===1,'unrelated interceptable missile has no Sam4 effect');
  const ordinary=r.子弹区域shoot传递(props);check(!ordinary.__sam4TrailOwner&&trail.rockets.length===4,'ordinary factory path does not allocate trail');equal([ordinary.子弹威力,ordinary.霰弹值],[100,1],'damage/shotgun preserved');
  const a24=r.子弹区域shoot传递({...props,子弹种类:'毁灭者穿刺榴弹',斩杀:8});check(!!a24.__sam4TrailOwner&&a24.斩杀===8,'A24 factory retains slay and binds small trail');
 });
}
function oldTrailCounterexamples(){
 test('CfxRocketTrail independent source counterproof: unbounded rockets/raw-clock/vanish leak',()=>{
  const f=fixture(BASE),{rt,c,r}=f;rt.load('scripts/类定义/CfxRocketTrailPatch.as');const patch=c.CfxRocketTrailPatch;const layer=flashClip(r.gameworld,'子弹区域'),bullets=[];
  for(let i=0;i<128;i++){const b=flashClip(layer,'old'+i);patch.arm(b,patch.ROCKET_CFG);bullets.push(b);}
  equal(patch.rockets.length,128,'old plume work has no active rocket cap');
  r.server.gameFrameAdvanced=false;patch.tick();patch.tick();equal(patch.rockets[0].t,2,'old root driver animates without effective-frame advance');
  const flame=bullets[0].__cfxRkFlame;bullets[0]._currentframe=3;patch.updateRockets();check(flame._parent===bullets[0],'old vanish removes list entry but not attached flame');
  observations.push({test:'historical trail structural cost',activeRockets:128,flameLayers:128*5,rawTicksWithoutGameAdvance:2,vanishFlameRetained:true});
 });
}
function run(){runTrails();runProduction();if(!process.argv.includes('--candidate-only'))oldTrailCounterexamples();console.log(JSON.stringify({suite:'issue462-projectile-trail',assertions:getAssertions(),costs,observations},null,2));}
if(require.main===module)run();
module.exports={trails,productionFixture,runTrails,runProduction};
