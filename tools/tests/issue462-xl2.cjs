'use strict';
// Actual AS2 method bodies, with only display/shot-exit/audio/network primitives
// supplied by ports. Not AVM1/CS6/pixel/audio/performance qualification.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const cp=require('node:child_process');
const {ROOT,createRuntime}=require('../issue462/as2-runtime.cjs');
const {createDisplayPort,adaptMovieClipType}=require('../issue462/flash-display-port.cjs');
const BASE='2cfc5a737b7247e07d3fb9bcf817cb05bb4a8d95';
const P='scripts/类定义/org/flashNight/';
const DIR='arki/unit/UnitComponent/Dressup/EquipmentUtil/';
// Fixed visual diagnostic input for exact trajectory/damage/history cases.
// The current XML and nondefault author inputs are exercised separately below.
const FIXED_RAY_INPUT={rayLength:'900',rayMode:'pierce',vfxStyle:'prism',vfxPreset:'ra2_prism',
 primaryColor:'0x39FF14',secondaryColor:'0xD8FFD8',thickness:'5',visualDuration:'8',fadeOutDuration:'3',
 flickerEnabled:'true',flickerMin:'86',flickerMax:'100',damageFalloff:'0.95'};
function rayInputFromXml(sourceRef){
 const xml=sourceRef?cp.execFileSync('git',['show',sourceRef+':data/items/bullets_cases.xml'],{cwd:ROOT,encoding:'utf8'}):fs.readFileSync(path.join(ROOT,'data/items/bullets_cases.xml'),'utf8');
 const block=xml.match(/<name>XL2死亡激光射线<\/name>[\s\S]*?<rayConfig>([\s\S]*?)<\/rayConfig>/)[1],input={};
 for(const match of block.matchAll(/<([A-Za-z]+)>([^<]+)<\/\1>/g))input[match[1]]=match[2];
 return input;
}
let assertions=0;
const observations=[],sourceEvidence=new Map();
function check(value,label){assert.ok(value,label);assertions++;}
function equal(actual,expected,label){assert.deepEqual(actual,expected,label);assertions++;}
function near(actual,expected,label){check(Number.isFinite(actual)&&Math.abs(actual-expected)<1e-7,label+': '+actual+' vs '+expected);}
function test(name,fn){fn();observations.push({test:name,status:'pass'});console.log('PASS '+name);}
function fixture({sourceRef,native=true,legacyReuseGuard=false,rayInput}={}){
  const rt=createRuntime({sourceRef,transformSource:(source,relative)=>{
    source=adaptMovieClipType(source).replace(/new AABB\(/g,'new org.flashNight.sara.util.AABB(');
    if(legacyReuseGuard&&relative.endsWith('/Sam4DeathRayVisual.as')){
      // Explicit negative control only: reproduce the rejected first candidate's latest-shot
      // ownership guard. The normal suite executes the unmodified production method body.
      source=source.replace('var shot:Object = bullet.sam4RayShot;',
        'var shot:Object = bullet.sam4RayShot; if (shot.visualRecord != null && shot.visualRecord.latestShot !== shot) return true;');
    }
    return source;
  }}),c=rt.context;
  const display=createDisplayPort();c.MovieClip=display.MovieClip;c.__flashType=display.type;c.length=s=>s.length;
  vm.runInContext('Array.NUMERIC=16;Array.prototype.sortOn=function(key){return this.sort(function(a,b){return a[key]-b[key];});};',c);
  const root=new display.MovieClip(undefined,'_root',0);c._root=root;
  const load=p=>rt.load(P+p+'.as');
  root.暂停=false;root.server={gameFrame:0,currentFrame:0,gameFrameAdvanced:false};
  root.帧计时器={当前帧数:0,帧率:30,server:root.server};root.存档系统={dirtyMark:false};
  root.玩家信息界面={玩家必要信息界面:{}};root.GameInput={passiveActive:false};root.武器变形键=81;
  root.gameworld=root.createEmptyMovieClip('gameworld',1);root.对象浅拷贝=p=>({...p});
  let pressed=false,created=true,serial=0;
  const sounds=[],shots=[],refs=[];
  root.按键输入检测=()=>pressed;root.soundEffectManager={playSound:id=>sounds.push({id,frame:root.server.gameFrame})};
  root.子弹区域shoot传递=(prop,receipt)=>{
    if(!created)return;
    // Boundary of the real AS2 shooting transaction; only successful creation
    // acknowledges the receipt, as the production bullet emitter does.
    if(receipt)receipt.rounds++;
    const bullet={...prop};shots.push({prop:bullet,frame:root.server.gameFrame});
    c.RayVisualBridge.bindBulletIdentity(bullet);
  };
  load('naki/DataStructures/Dictionary');load('neur/Event/EventBus');load('neur/Event/EventDispatcher');
  load('arki/input/IsolatedInputPolicy');load('neur/ScheduleTimer/CooldownWheel');load('neur/ScheduleTimer/EnhancedCooldownWheel');
  load('sara/util/Vector');load('gesh/depth/WorldDepthSpace');load('gesh/depth/DepthManager');
  load('arki/spatial/transform/SceneCoordinateManager');
  load('arki/unit/Action/Shoot/WeaponAmmoRuntime');load('arki/unit/Action/Shoot/FireCadenceState');
  load('arki/unit/Action/Shoot/ShootCore');load('arki/unit/Action/Shoot/WeaponSpreadRuntime');
  load(DIR+'GunLifecycleBinding');load(DIR+'EquipmentFireIntent');load(DIR+'KeyEdgeTrigger');
  load('naki/RandomNumberEngine/BaseRandomNumberEngine');load('naki/RandomNumberEngine/SeededLinearCongruentialEngine');
  load('arki/render/VisualRandom');load('arki/render/VfxPresets');
  load('arki/bullet/BulletComponent/Config/TeslaRayConfig');
  for(const name of ['Tesla','Prism','Radiance','Spectrum','Wave','PhaseResonance','Thermal','Vortex','Plasma','Convergence','BaguaRod','FlameStream'])
    load('arki/render/renderer/'+name+'Renderer');
  load('arki/render/RayStyleRegistry');load('arki/render/RayVisualBridge');
  // Projection policy and bullet-attribute lookup are external data/capability
  // ports. They do not replace cadence, geometry, lifecycle or transaction code.
  rt.setPackage('org.flashNight.arki.render.WorkerProjectionPolicy',{isNone:()=>false,isCommitted:()=>false,adoptedCatalogDigest:v=>v});
  c.BulletInitializer={getAttributeData:type=>type==='XL2死亡激光射线'?{rayConfig:{}}:{}};
  load('arki/unit/Action/Shoot/WeaponFireCore');
  load('arki/unit/UnitComponent/Initializer/EventComponent/FireEventComponent');
  if(!sourceRef){
    load(DIR+'WeaponFormIntent');
    load('arki/render/Sam4DeathRayVisual');
  }
  load('arki/render/RayVfxManager');load(DIR+'Sam4Xl2Controller');
  const space=new c.WorldDepthSpace(root.gameworld);
  const manager=new c.DepthManager(root.gameworld,undefined,undefined,undefined,space);c.DepthManager.instance=manager;
  if(native){
    const names=Array.from(c.RayStyleRegistry.getStyleNames());
    const caps=rt.plain({version:1,generation:1,styles:names.map((id,index)=>({id,index})),maxArcs:1024,drawLimit:4096,
      configLimit:1024,channelVersion:1,lightingVersion:1,native:true,digest:'source-port'});
    c.RayVisualBridge.configure(caps);
  }
  const input=rayInput||(sourceRef?rayInputFromXml(sourceRef):{...FIXED_RAY_INPUT});
  const config=c.TeslaRayConfig.fromXML(rt.plain(input));
  c.CooldownWheel.I=c.CooldownWheel.createDriven;
  const bus=c.EventBus.getInstance(),wheel=c.EnhancedCooldownWheel.I();
  function tick(n=1){for(let i=0;i<n;i++){
    root.server.currentFrame++;root.帧计时器.当前帧数=root.server.currentFrame;
    root.server.gameFrameAdvanced=!root.暂停;if(root.server.gameFrameAdvanced)root.server.gameFrame++;
    bus.publish0('frameUpdate');for(const ref of refs)c.Sam4Xl2Controller.tick(ref);
  }}
  function actor({slot='长枪',mode=slot,ray=false,name='actor'+(++serial),hp=100,hasRay=true}={}){
    const u=root.gameworld.createEmptyMovieClip(name,root.gameworld.getNextHighestDepth());
    Object.assign(u,{hp,version:1,攻击模式:mode,状态:mode+'站立',Z轴坐标:0,动作A:true,动作B:true,
      被动技能:{枪械师:{启用:false,等级:1}},上下移动射击:false});
    const item={name:'XL2原型激光枪',value:{shot:0,xl2DeathRayMode:ray,ammoState:{v:1,capacity:1000,chamber:0,ghost:0,reward:0,paidNormal:0,paidChamber:0,reserve:0,reserveName:'test'}}};
    u[slot]=item;u[slot+'属性']={interval:100,capacity:1000,clipname:'test',split:1,singleshoot:false,overload:{}};
    u[slot+'弹匣容量']=1000;u[slot+'数据']={weapontype:'突击步枪'};
    u.__gunShotBindings={};u.dispatcher=new c.EventDispatcher();u.dispatcher.subscribe('processShot',c.FireEventComponent.processShot,u);
    u[slot+'射击']=c.WeaponFireCore.createWeaponFireFunction(slot);
    const man=u.createEmptyMovieClip('man',1);Object.assign(man,{射击许可标签:true,换弹标签:false,是否单发:false,射击速度:100,剩余弹匣数:10});
    const holder=man.createEmptyMovieClip('gunHolder',1),muzzle=holder.createEmptyMovieClip('muzzle',1);muzzle._x=373.15;muzzle._y=-57.5;
    man.枪={枪:{装扮:{枪口位置:muzzle}}};man.枪2=man.枪;
    const props={子弹种类:'XL2慢光脉冲弹',子弹威力:100,子弹速度:30,霰弹值:1,ammoCost:1,
      站立子弹散射度:4,移动子弹散射度:8,声音:'Laser_Fire_01.wav',发射效果:'铁枪能量弹枪火',发射者:name,发射者名:name};
    man.子弹属性=props;man.子弹属性2=props;
    const gun=u.createEmptyMovieClip('gunArt',2);gun.动画=gun.createEmptyMovieClip('动画',1);u[slot+'_引用']=gun;
    const ref={自机:u,装备类型:slot,版本号:1,inputItem:item,标签名:'xl2-'+slot,生命周期函数列表:[]};
    c.GunLifecycleBinding.begin(ref);c.Sam4Xl2Controller.init(ref,{hasDeathRay:hasRay});refs.push(ref);root.控制目标=name;
    return {u,item,ref,props,muzzle,holder,man,gun,slot};
  }
  function fire(a,interval=100){return c.ShootCore.continuousShoot(a.u,a.slot,interval,a.ref.cadenceParams||(a.slot==='手枪2'&&a.u.攻击模式==='双枪'?c.ShootCore.secondaryParams:c.ShootCore.primaryParams),undefined,true);}
  function beam(a,x=500,y=0,bullet){
    if(!bullet)bullet={子弹种类:'XL2死亡激光射线',sam4RaySource:a.ref.gunBinding,sam4RayWorld:space,sam4RayEpoch:a.ref.gunBinding.sam4RayVisualEpoch,sam4RayShot:{}};
    c.RayVfxManager.spawnForBullet(bullet,0,0,x,y,config,null);return bullet;
  }
  for(const source of rt.sources)sourceEvidence.set((sourceRef||'candidate')+':'+source.path,{...source,sourceRef:sourceRef||'candidate-working-tree'});
  return {rt,c,r:root,sourceRef,rayXmlInput:input,display,space,manager,bus,wheel,refs,sounds,shots,config,actor,fire,beam,tick,
    setPressed:v=>pressed=v,setCreated:v=>created=v};
}
function installRayPipeline(f){
  const {rt,c,r}=f,load=p=>rt.load(P+p+'.as');
  load('naki/RandomNumberEngine/LinearCongruentialEngine');load('naki/RandomNumberEngine/PinkNoiseEngine');
  c.PinkNoiseEngine.getInstance();let damageRolls=0;
  c.PinkNoiseEngine.instance.randomFluctuation=()=>{damageRolls++;return 1;}; // fixed entropy, real damage arithmetic
  load('arki/component/StatHandler/DodgeStatus');load('arki/component/StatHandler/DodgeHandler');
  for(const name of ['MagicDamageTypes','DamageResult','BaseDamageHandle','CritResolver',
    'CritDamageHandle','UniversalDamageHandle','DodgeStateDamageHandle','MultiShotDamageHandle',
    'NanoToxicDamageHandle','LifeStealDamageHandle','CrumbleDamageHandle','ExecuteDamageHandle',
    'ActualTerminalDamageHandle','DamageManager','DamageManagerFactory','DamageCalculator'])load('arki/component/Damage/'+name);
  load('arki/unit/Action/Regeneration/ResourceNumber');load('arki/unit/Action/Regeneration/HealApplier');
  for(const name of ['ShieldIdAllocator','BaseShield','Shield'])load('arki/component/Shield/'+name);
  load('sara/util/AABB');load('sara/util/Ray');load('arki/component/Collider/CollisionResult');
  for(const name of ['AABBCollider','CoverageAABBCollider','RayCollider','BandRayCollider'])load('arki/bullet/BulletComponent/Collider/'+name);
  load('arki/bullet/BulletComponent/Queue/RayComboCursor');
  load('arki/bullet/BulletComponent/Queue/BulletHitEffectRegistry');load('arki/bullet/BulletComponent/Queue/BulletQueueProcessor');
  c.HitNumberBatchProcessor={isHostEnabled:()=>false};r.受击变红=()=>{};
  load('arki/bullet/BulletComponent/Type/BulletTypeUtil');load('arki/bullet/BulletComponent/Type/BulletTypesetter');
  load('arki/bullet/BulletComponent/Loader/AttributeLoader');load('arki/bullet/BulletComponent/Init/BulletInitializer');
  const attributes=new c.AttributeLoader().load(rt.plain({name:'XL2死亡激光射线',attribute:{pierceLimit:20,hitMark:'灼烧弹坑',rayConfig:f.rayXmlInput}}));
  c.InfoLoader={getInstance:()=>({onLoad:fn=>fn({attributeData:{'XL2死亡激光射线':attributes}})})};
  c.BulletInitializer.initializeAttributes();
  c.DamageManagerFactory.init();let effects=0;
  c.EffectSystem={Effect:()=>effects++};
  // External scene candidate cache is a finite fixture; actual binary window,
  // AABB/Ray narrow phase, greedy pierce selection and all settlement code run.
  c.FactionManager={getFactionFromUnit:()=> 'fixture'};
  const targets=[],bullets=[];let cache={data:[],leftValues:[],rightMaxValues:[]};
  c.TargetCacheManager={acquireEnemyCache:()=>cache};c.BulletQueueProcessor.fakeUnits={fixture:{}};
  function target(x,y=-49.3,hp=100000){
    const t=r.gameworld.createEmptyMovieClip('rayTarget'+targets.length,r.gameworld.getNextHighestDepth());
    Object.assign(t,{_x:x,_y:y,hp,hp满血值:hp,防御力:1,魔法抗性:{能:0,基础:0},等级:1,重量:60,躲闪率:0,
      懒闪避:0,version:1,Z轴坐标:0,damageTakenMultiplier:1,man:{},buffManager:{},
      shield:new c.Shield(0,0,0,0),dispatcher:new c.EventDispatcher(),hits:0,kills:0,ratios:[]});
    t.aabbCollider=new c.AABBCollider(x-10,x+10,y-10,y+10);
    t.dispatcher.subscribe('hit',(target,shooter,bullet,collision)=>{t.hits++;t.ratios.push(collision.overlapRatio);});
    t.dispatcher.subscribe('kill',()=>{t.kills++;t._killed=true;});
    targets.push(t);targets.sort((a,b)=>a._x-b._x);
    cache={data:targets,leftValues:targets.map(t=>t.aabbCollider.left),rightMaxValues:targets.map(t=>t.aabbCollider.right)};
    return t;
  }
  const originalSender=r.子弹区域shoot传递;
  r.子弹区域shoot传递=(props,receipt)=>{
    originalSender(props,receipt);const b=f.shots.at(-1).prop;
    Object.assign(b,{_x:b.shootX,_y:b.shootY,_rotation:b.角度偏移||0,stateFlags:0,flags:0,
      Z轴坐标:0,Z轴攻击范围:50,
      伤害类型:'魔法',魔法伤害属性:'能',命中率:80,固伤:0,百分比伤害:0,霰弹值:1,
      nanoToxic:0,吸血:0,击溃:0,斩杀:0,additionalEffectDamage:0,hitCount:0,hitBehavior:{},chainGroup:{},removals:0});
    c.BulletInitializer.initializeBulletProperties(b);c.BulletTypesetter.setTypeFlags(b);
    b.damageManager=c.DamageManagerFactory.resolveForBullet(b);
    const angle=b._rotation*Math.PI/180;
    b.aabbCollider=new c.RayCollider(new c.Vector(b._x,b._y),new c.Vector(Math.cos(angle),Math.sin(angle)),f.config.rayLength);
    b.removeMovieClip=function(){this.removals++;};bullets.push(b);
    c.BulletQueueProcessor.preCheckRay(b);
  };
  function step(){c.BulletQueueProcessor.processRayBullets();}
  function record(){for(const source of rt.sources)sourceEvidence.set((f.sourceRef||'candidate')+':'+source.path,{...source,sourceRef:f.sourceRef||'candidate-working-tree'});}
  return {target,targets,bullets,step,record,damageRolls:()=>damageRolls,effects:()=>effects};
}
function run({candidateOnly=false}={}){
 test('XL2 current, thinner and black author inputs retain a nondegenerate standard fallback',()=>{
   const current=rayInputFromXml(),variants=[current,{...current,rayLength:'1300',primaryColor:'0xFF8844',secondaryColor:'0xFFF0CC',thickness:'1.25',visualDuration:'5'},{...current,primaryColor:'0',secondaryColor:'0'}];
   function usable(config){return Number.isFinite(config.thickness)&&config.thickness>0&&Number.isFinite(config.visualDuration)&&config.visualDuration>0
     &&[config.primaryColor,config.secondaryColor].every(v=>Number.isInteger(v)&&v>=0&&v<=0xFFFFFF);}
   for(const input of variants){
     const f=fixture({rayInput:input}),a=f.actor({ray:true});
     for(const key of ['rayLength','primaryColor','secondaryColor','thickness','visualDuration'])near(f.config[key],Number(input[key]),'current author input reaches standard config '+key);
     check(usable(f.config),'fallback retains legal RGB, positive width/lifetime; black is allowed, pixels remain native');
     const b={子弹种类:'XL2死亡激光射线'};f.beam(a,Math.min(100,f.config.rayLength),0,b);
     check(b.sam4RayNative===true&&f.c.RayVisualBridge.getStats().active===1,'ineligible local owner reaches the real standard ray bridge');
   }
   for(const input of [{...current,thickness:'0'},{...current,visualDuration:'0'}]){
     const f=fixture({rayInput:input});check(!usable(f.config),'degenerate fallback geometry/lifetime is still rejected');
   }
   observations.push({currentRayInput:current,alternateRayInput:variants[1],nativePixels:'NOT_RUN'});
 });
 test('XL2 standard shot transaction alternates/commits heat and never mutates authored muzzle/template',()=>{
   const f=fixture(),a=f.actor();check(f.fire(a),'first pulse accepted');equal(f.shots.length,1,'one projectile');
   equal(a.item.value.shot,1,'one normal round');check(!a.ref.nearUpperNext,'alternates only on commit');
   equal(a.gun.动画._currentframe,2,'upper kick');near(a.ref.heat,.05,'heat after first 100ms pulse');
   near(f.shots[0].prop.shootX,373.15,'upper endpoint');check(f.shots[0].prop!==a.props,'independent payload');
   f.tick(3);check(f.fire(a),'second pulse accepted');equal(a.gun.动画._currentframe,3,'lower kick');
   near(f.shots[1].prop.shootX,352.95,'lower offset x');near(f.shots[1].prop.shootY,-31.3,'lower offset y');
   near(f.shots[1].prop.子弹威力,101.75,'heat applies before next successful commit');
   equal([a.muzzle._x,a.muzzle._y,a.props.子弹种类,a.props.子弹威力,a.props.声音,a.props.发射效果],
     [373.15,-57.5,'XL2慢光脉冲弹',100,'Laser_Fire_01.wav','铁枪能量弹枪火'],'authored marker and template invariant');
   f.tick(3);const heat=a.ref.heat,barrel=a.ref.nearUpperNext;f.setCreated(false);
   check(!f.fire(a),'zero-created receipt rejects shot');equal([a.item.value.shot,a.ref.heat,a.ref.nearUpperNext,f.sounds.length],
     [2,heat,barrel,0],'failure has no ammo/heat/barrel/voice commit');
   f.setCreated(true);check(f.fire(a),'failed cadence is retryable');equal(a.item.value.shot,3,'retry consumes once');
 });
 test('XL2 obeys the current mercenary primary-shot gate across reload and pause',()=>{
   const f=fixture(),a=f.actor({ray:true});
   f.r.控制目标='player';
   let admitted=false,calls=0;
   // The AI owns reach/target selection. Exercise its decision at ShootCore's actual entry.
   a.u.unitAI={data:{permitsPrimaryShot(){calls++;return admitted;}}};
   check(!f.fire(a)&&calls>0,'rejected mercenary shot reaches the AI boundary');
   equal([f.shots.length,a.item.value.shot,f.sounds.length],[0,0,0],'veto precedes dispatch, cost and sound');
   admitted=true;
   check(f.fire(a),'admission can recover in the same frame');
   f.tick(3);a.man.换弹标签=true;
   check(!f.fire(a),'reload blocks the permitted lane');
   a.man.换弹标签=false;f.r.暂停=true;f.tick(10);
   check(!f.fire(a),'paused lane stays quiet');
   equal([f.shots.length,a.item.value.shot],[1,2],'no deferred burst or duplicate cost');
   f.r.暂停=false;f.tick();
   check(f.fire(a),'post-reload and post-pause emission resumes');
   equal([f.shots.length,a.item.value.shot],[2,4],'exactly one new paid ray');
 });
 test('XL2 ray quotes half the pulse interval through standard cadence, bounded 2-round payment and per-equipment voice',()=>{
   const f=fixture(),a=f.actor({ray:true});
   for(let i=0;i<=30;i++){f.fire(a);if(i<30)f.tick();}
   const expected=Array.from({length:21},(_,i)=>Math.ceil(i*1.5));
   equal(f.shots.map(s=>s.frame),expected,'cumulative fractional effective-frame cadence');
   equal(a.item.value.shot,42,'max two rounds per successful death ray');
   check(f.shots.every((s,i)=>s.prop.发射间隔毫秒===50 && s.prop.发射计划帧数===(i%2?1:2)),'50ms mean period, one receipt per 2/1 step');
   check(f.shots.every(s=>s.prop.子弹种类==='XL2死亡激光射线'&&s.prop.子弹威力===400&&s.prop.霰弹值===1
     &&s.prop.子弹散射度===0&&s.prop.声音===''&&s.prop._rayVisualShot?.source>0),'production FireEvent/Bridge sees ray payload');
   equal([a.u.长枪属性.interval,a.man.射击速度,a.props.子弹种类,a.props.子弹威力],[100,100,'XL2慢光脉冲弹',100],'base cadence and template intact');
   equal(f.sounds.map(s=>[s.id,s.frame]),[['Laser_DeathRay_Start.wav',0],['Laser_DeathRay_Loop.wav',12],['Laser_DeathRay_Loop.wav',24]],'start/loop successful-commit clock');
   f.tick(5);equal(f.sounds.at(-1).id,'Laser_Cooldown.wav','release tail once');f.tick(10);equal(f.sounds.length,4,'tail never repeats');
   a.item.value.shot=999;check(f.fire(a),'last single round remains usable');equal(a.item.value.shot,1000,'one remaining round cannot overdraft');
   f.tick(2);const before=f.sounds.length;check(!f.fire(a),'empty chamber denies');equal(f.sounds.length,before,'empty chamber has no voice');
   const b=f.actor({ray:true});check(f.fire(b),'second actor independent');equal(f.sounds.at(-1).id,'Laser_DeathRay_Start.wav','each equipment starts its own voice');
 });
 test('Q changes only the next valid payload, preserving spent time, slot ownership and exact debit',()=>{
   const f=fixture(),a=f.actor();
   const form=()=>f.c.WeaponFormIntent.current(a.u);
   const id=form().id;
   equal([form().label,form().seq],['慢光',0],'equipping XL2 reads the initial mode without a switch');
   check(f.fire(a),'initial pulse'); f.setPressed(true); f.tick();
   check(a.item.value.xl2DeathRayMode&&!f.fire(a),'Q cannot erase the previous 100ms cooldown');
   equal([form().id,form().label,form().seq],[id,'死光',1],'first switch updates the equipped form once');
   f.setPressed(false);f.tick();check(!f.fire(a),'still inside the pulse window');
   f.tick(); f.setCreated(false); check(!f.fire(a),'failed ray creation');
   equal([a.item.value.shot,f.sounds.length],[1,0],'no debit or sound on rejection');
   f.setCreated(true); check(f.fire(a),'same-frame retry commits one beam');
   f.tick();check(!f.fire(a),'ray does not fire early');f.tick();check(f.fire(a),'second ray');
   f.setPressed(true);f.tick();check(!a.item.value.xl2DeathRayMode&&f.fire(a),'return to pulse at the prior ray deadline');
   equal([form().id,form().label,form().seq],[id,'慢光',2],'return to pulse keeps the same binding');
   f.tick(2);check(!f.fire(a),'pulse 100ms deadline remains in force');
   f.tick(); check(f.fire(a),'pulse deadline reached');
   equal(f.shots.map(q=>[q.frame,q.prop.发射间隔毫秒]),[[0,100],[3,50],[5,50],[6,100],[9,100]],'no mode interval leakage');
   equal(a.item.value.shot,7,'pulse-2xray-2xpulse actual receipt sum');
   const other=fixture(),b=other.actor({ray:true});b.ref.rayIntervalScale=.75;
   check(other.fire(b),'alternate mode multiplier accepted');
   equal(other.shots[0].prop.发射间隔毫秒,75,'custom multiplier can evolve');
   other.c.Sam4Xl2Controller.dispose(b.ref);
   check(!b.u.__gunShotBindings[b.slot],'slot registration retired');
 });
 test('base XL2 cannot gain upgraded ray mode and non-XL2 payload keeps the normal shot path',()=>{
   const f=fixture(),base=f.actor({hasRay:false,ray:true});f.setPressed(true);f.tick();
   equal(f.c.WeaponFormIntent.current(base.u),null,'ordinary XL2 has no form label even with a saved ray flag');
   check(f.fire(base),'base variant still fires');equal(f.shots[0].prop.子弹种类,'XL2慢光脉冲弹','stored upgrade mode cannot grant ray capability');
   equal(f.shots[0].prop.发射间隔毫秒,100,'base variant keeps its own cadence');equal(base.item.value.shot,1,'base variant retains one-round cost');equal(f.sounds.length,0,'base variant has no ray voice');
   const other=f.actor({ray:true});other.props.子弹种类='普通子弹';f.setPressed(false);f.tick();check(f.fire(other),'other payload remains fireable');
   equal(f.shots.at(-1).prop.发射间隔毫秒,100,'non-XL2 bullet has no ray interval');equal([f.shots.at(-1).prop.子弹种类,other.item.value.shot,other.ref.heat,other.ref.projectedMuzzle],['普通子弹',1,0,null],'non-XL2 payload has no XL2 heat, offset or extra cost');
 });
 test('XL2 transforms both directions/three aim directions and preserves moving spread/dual timeline ownership',()=>{
   const f=fixture();
   for(const sign of [-1,1])for(const angle of [-30,0,30])for(const ray of [false,true]){
     const a=f.actor({ray});a.holder._xscale=100*sign;a.holder._rotation=angle;a.u._x=81;a.u._y=27;
     a.u.上行=angle<0;a.u.下行=angle>0;
     check(f.fire(a),'direction/aim shot accepted');
     const p={x:373.15+(ray?-70.6:0),y:-57.5+(ray?8.2:0)};a.holder.localToGlobal(p);f.r.gameworld.globalToLocal(p);
     near(f.shots.at(-1).prop.shootX,p.x,'projected muzzle world X');near(f.shots.at(-1).prop.shootY,p.y,'projected muzzle world Y');
     equal(f.shots.at(-1).prop.角度偏移,angle,'standard aim offset retained');
   }
   const moving=f.actor({ray:true});moving.u.standardShotMoving=true;moving.u.状态='长枪行走';
   check(f.fire(moving),'moving ray accepted');equal(f.shots.at(-1).prop.子弹散射度,8,'moving spread retained');equal(moving.ref.poseMan,null,'moving body remains timeline-owned');
   for(const slot of ['手枪','手枪2']){const a=f.actor({slot,mode:'双枪',ray:true});check(f.fire(a),'dual '+slot+' accepted');
     equal(a.item.value.shot,2,'own slot charged');equal(a.ref.poseMan,null,'dual hands do not clamp shared man');}
 });
 test('XL2 paused raw frames do not cool, consume Q, expire ray or resume pose; switch retires immediately',()=>{
   const f=fixture(),a=f.actor();f.fire(a);const heat=a.ref.heat;f.r.暂停=true;f.setPressed(true);f.tick(100);
   equal([f.r.server.gameFrame,a.ref.heat,a.item.value.xl2DeathRayMode],[0,heat,false],'pause freezes heat and edge');
   f.r.暂停=false;f.tick();check(a.item.value.xl2DeathRayMode,'Q edge consumed once after resume');
   f.tick(2);f.fire(a);const ray=f.shots.at(-1).prop;f.beam(a,500,0,ray);
   const state=f.c.Sam4DeathRayVisual.state,rec=state.pool[0],frame=rec.frame,sounds=f.sounds.length,alpha=rec.mc._alpha;
   check(alpha>=86&&alpha<=100,'restored authored flicker remains in its bounded range');
   f.r.暂停=true;f.tick(300);equal([rec.frame,rec.mc._alpha,a.ref.poseMan,f.sounds.length],[frame,alpha,a.man,sounds],'pause freezes visual TTL/body/audio schedule');
   check(!f.fire(a),'paused shoot rejected');f.r.暂停=false;a.u.攻击模式='手枪';f.tick();
   equal([f.c.Sam4DeathRayVisual.getStats().active,f.c.Sam4DeathRayVisual.getStats().subscriptions,a.ref.poseMan],[0,0,null],'switch actively retires visuals and pose');
   check(a.man.playing,'current pose released');check(f.r.存档系统.dirtyMark,'mode persistence dirtied through existing save path');
 });
 test('XL2 lifecycle rejects same-name item/dispatcher/version/world and old pose/muzzle callbacks',()=>{
   for(const [label,mutate] of [
     ['item',(f,a)=>a.u.长枪={name:a.item.name,value:{shot:0}}],
     ['dispatcher',(f,a)=>a.u.dispatcher=new f.c.EventDispatcher()],
     ['version',(f,a)=>a.u.version++],
     ['world',(f)=>new f.c.WorldDepthSpace(f.r.gameworld)],
     ['clock',(f)=>f.r.server={gameFrame:f.r.server.gameFrame,currentFrame:0}],
   ]){
     const f=fixture(),a=f.actor({ray:true});f.fire(a);f.beam(a);const oldEndpoint=a.ref.projectedMuzzle;
     mutate(f,a);f.c.Sam4Xl2Controller.tick(a.ref);check(a.ref.xl2Disposed,label+' disposes');
     equal(f.c.Sam4DeathRayVisual.getStats().active,0,label+' no orphan beams');equal(a.ref.projectedMuzzle,null,label+' endpoint reference released');
     check(oldEndpoint._parent===undefined,label+' owned endpoint removed');
     const heat=a.ref.heat;f.c.Sam4Xl2Controller.commitShot(a.ref,{ray:false,props:{发射间隔毫秒:100}});equal(a.ref.heat,heat,label+' late commit inert');
   }
   for(const event of ['death','unload']){const f=fixture(),a=f.actor({ray:true});f.fire(a);f.beam(a);f.r.暂停=true;
     a.u.dispatcher.publish0(event);check(a.ref.xl2Disposed,event+' cancellation while paused');equal(f.c.Sam4DeathRayVisual.getStats().active,0,event+' active cleanup');
     equal(a.u.dispatcher._subCount,1,event+' only original processShot listener remains');}
   const f=fixture(),a=f.actor({ray:true});f.fire(a);const pose=a.man,endpoint=a.ref.projectedMuzzle;
   const other={};pose.__sam4Xl2PoseOwner=other;endpoint.__sam4Xl2MuzzleOwner=other;pose.playing=false;
   f.c.Sam4Xl2Controller.dispose(a.ref);check(!pose.playing&&endpoint._parent===a.holder,'old disposer cannot touch new stamped owner');
 });
 test('death ray production routing coalesces one attack, bounds pool/cold builds and falls back visibly',()=>{
   const f=fixture(),a=f.actor({ray:true});f.fire(a);const shot=f.shots[0].prop;
   for(const distance of [100,250,600,400])f.beam(a,distance,0,shot);
   const visual=f.c.Sam4DeathRayVisual,first=visual.state.pool[0];
   equal(visual.getStats().active,1,'four target endpoints merge into one active beam');near(first.len,600,'farthest valid endpoint wins');
   equal(f.c.RayVisualBridge.getStats().active,0,'accepted attack suppresses only native presentation');
   equal(a.item.value.shot,2,'multiple visuals do not charge ammo');
   const oldDraw=f.display.stats.drawCalls;f.tick(2);f.beam(a,500,0);equal(visual.getStats().active,1,'same equipment/heading reuses warm geometry');
   equal(f.display.stats.drawCalls,oldDraw,'warm path has no draw rebuilding');
   // Each independent actor needs a distinct beam even when its display name is equal.
   for(let batch=0;batch<5;batch++){f.tick();for(let j=0;j<2;j++){const b=f.actor({ray:true,name:'sameName'});f.beam(b,500,j?200:100);}}
   equal([visual.getStats().pooled,visual.getStats().active],[10,10],'hard pool limit exercised by ten simultaneous live lines');
   equal(1+visual.state.pool.reduce((sum,rec)=>sum+1+rec.mc.children.size,0),51,'at most 51 display clips including layer and flare/arc children');
   const b=f.actor({ray:true}),before=f.c.RayVisualBridge.getStats().active;const fallback=f.beam(b,700,-200);
   check(fallback.sam4RayNative===true,'full/cold-limited pool chooses native');check(f.c.RayVisualBridge.getStats().active>before,'real native bridge receives fallback');
   check(f.config.primaryColor!==0&&f.config.thickness>0,'fixed ray fixture provides visible fallback');
   const active=visual.getStats().active;f.tick(20);f.beam(b,800,-200,fallback);
   equal(visual.getStats().active,0,'frozen native route does not switch after resources become free');
   check(active>0,'test exercises active pool');
 });
 test('death ray fallback rejects missing/dead world/reservation/creation and unrelated green prism stays native',()=>{
   for(const fault of ['reserve','create','world']){
     const f=fixture(),a=f.actor({ray:true});
     if(fault==='reserve')f.space.reserve=()=>undefined; // allocator failure port
     if(fault==='create')f.r.gameworld.rejectCreate=true;
     if(fault==='world')f.space.close();
     const b=f.beam(a);check(b.sam4RayNative===true,fault+' falls back');equal(f.c.Sam4DeathRayVisual.getStats().active,0,fault+' no hidden local consumer');
     equal(f.c.RayVisualBridge.getStats().active,1,fault+' visible normal bridge route');
   }
   const f=fixture(),a=f.actor({ray:true});const unrelated={子弹种类:'其他绿色光棱枪',sam4RaySource:a.ref.gunBinding,sam4RayWorld:f.space,sam4RayEpoch:a.ref.gunBinding.sam4RayVisualEpoch,sam4RayShot:{}};
   f.beam(a,400,0,unrelated);equal(f.c.Sam4DeathRayVisual.getStats().active,0,'same color has no ownership');equal(f.c.RayVisualBridge.getStats().active,1,'non-XL2 remains native');
 });
 test('death ray late callbacks cannot revive retired attack or mutate a new same-name world',()=>{
   const f=fixture(),a=f.actor({ray:true}),oldBullet=f.beam(a);
   const visual=f.c.Sam4DeathRayVisual,oldState=visual.state,oldScope=oldState;
   visual.retireSource(a.ref.gunBinding);f.beam(a,900,0,oldBullet);equal(visual.getStats().active,0,'retired local owner cannot reacquire a local beam');
   equal(f.c.RayVisualBridge.getStats().active,1,'same-world already emitted shot retains a visible native continuation');
   visual.reset();const oldWorld=f.r.gameworld;oldWorld.removeMovieClip();
   f.r.gameworld=f.r.createEmptyMovieClip('gameworld',1);const space=new f.c.WorldDepthSpace(f.r.gameworld);
   f.c.DepthManager.instance=new f.c.DepthManager(f.r.gameworld,undefined,undefined,undefined,space);
   const next=f.actor({ray:true,name:a.u._name});const b={子弹种类:'XL2死亡激光射线',sam4RaySource:next.ref.gunBinding,sam4RayWorld:space,sam4RayEpoch:next.ref.gunBinding.sam4RayVisualEpoch,sam4RayShot:{}};
   f.beam(next,800,0,b);const state=visual.state,active=visual.getStats().active;oldScope.onFrame();
   check(visual.state===state&&visual.getStats().active===active,'old ordinary callback token rejected');
   visual.reset();equal([visual.getStats().active,visual.getStats().pooled,visual.getStats().subscriptions],[0,0,0],'reset closes pool and subscription');
   check(f.r.gameworld.__sam4DeathRayVisual===undefined,'DepthManager removes owned ground allocation');
 });
 test('death ray 5000-frame sustained/repeated-world stress has stable allocations, no game RNG and no idle driver',()=>{
   const f=fixture(),a=f.actor({ray:true}),b=f.actor({ray:true});
   f.beam(a,700,0);f.beam(b,500,100);const baseline={...f.display.stats};
   const safeMath=Object.create(Math);safeMath.random=()=>{throw Error('visual consumed gameplay RNG');};f.c.Math=safeMath;
   const begin=process.hrtime.bigint();
   for(let frame=0;frame<5000;frame++){f.tick();f.beam(a,700+frame%11,0);f.beam(b,500,100);}
   const elapsedMs=Number(process.hrtime.bigint()-begin)/1e6;
   equal([f.display.stats.created-baseline.created,f.display.stats.drawCalls-baseline.drawCalls],[0,0],'steady fire allocates no new display clips or vector draws');
   const visual=f.c.Sam4DeathRayVisual;equal([visual.getStats().active,visual.getStats().pooled,visual.getStats().subscriptions,visual.getStats().drivers],[2,2,1,0],'one active subscriber and zero driver MC');
   f.c.Sam4Xl2Controller.dispose(a.ref);f.c.Sam4Xl2Controller.dispose(b.ref);equal(visual.getStats().subscriptions,0,'idle pool does not drive frames');
   for(let n=0;n<30;n++){
     const a=f.actor({ray:true});f.beam(a);f.c.Sam4Xl2Controller.dispose(a.ref);visual.reset();
     equal([visual.getStats().active,visual.getStats().pooled,visual.getStats().subscriptions],[0,0,0],'repeat lifecycle closure '+n);
   }
   observations.push({test:'resource pressure measurements',frames:5000,routedSegments:10000,
     steadyDisplayAllocations:0,steadyVectorCalls:0,activeLines:2,poolBound:10,displayClipBound:61,
     subscriptions:1,driverMovieClips:0,nodeElapsedMs:elapsedMs,
     interpretation:'Node source-execution wall time only; not AVM1 frame time or FPS evidence'});
 });
 test('actual BQP persistent pierce performs one settlement per target and drives one visible merged attack',()=>{
   const f=fixture(),pipeline=installRayPipeline(f),a=f.actor({ray:true});
   for(const x of [400,600,800])pipeline.target(x);
   check(f.fire(a),'production shot creates queued ray');
   for(let i=0;i<4;i++){pipeline.step();if(i<3)f.tick();}
   equal(pipeline.targets.map(t=>[t.hp,t.hits]),[[99600,1],[99600,1],[99600,1]],'real non-chain damage manager settles 400 once per target; no new falloff rule');
   equal(pipeline.bullets[0].flags,264,'real XML AttributeLoader/Initializer/Typesetter supply ray+transparent flags');
   pipeline.targets.forEach((t,i)=>near(t.ratios[0],Math.pow(.95,i),'BQP forwards unchanged per-target overlap multiplier'));
   equal([pipeline.bullets[0].hitCount,pipeline.bullets[0].removals,pipeline.damageRolls(),a.item.value.shot],[3,1,3,2],'one bullet lifetime and one shot ammo transaction');
   equal([f.c.Sam4DeathRayVisual.getStats().active,f.c.Sam4DeathRayVisual.getStats().accepted,f.c.RayVisualBridge.getStats().active],[1,4,0],'BQP hit segments and final tail feed same local beam');
   near(f.c.Sam4DeathRayVisual.state.pool[0].len,900,'BQP final pierce tail reaches frozen full length');
   check(f.c.BulletQueueProcessor._raySettleProbe===null,'no settlement short-circuit');pipeline.record();
 });
 test('actual BQP interleaved 20Hz rays retain old-shot far segments and legal late segments reacquire visuals',()=>{
   const f=fixture(),pipeline=installRayPipeline(f),a=f.actor({ray:true});
   for(const x of [400,500,600,700,800,900])pipeline.target(x);
   for(let i=0;i<6;i++){f.fire(a);pipeline.step();if(i<5)f.tick();}
   const oldest=pipeline.bullets[0],rec=f.c.Sam4DeathRayVisual.state.pool[0];
   check(rec.sx+rec.len>=oldest._rayPrevVfxX-0.001,'new successful shots cannot truncate older persistent far endpoints');
   equal(f.c.Sam4DeathRayVisual.getStats().active,1,'standing identical channel reuses a single beam');
   for(let i=0;i<12;i++){f.tick();pipeline.step();}
   check(pipeline.targets.every(t=>t.hits===pipeline.bullets.length),'all interleaved logical rays hit each target once');
   equal(a.item.value.shot,pipeline.bullets.length*2,'visual coalescing has no extra ammo authority');
   const g=fixture(),late=installRayPipeline(g),owner=g.actor({ray:true});late.target(400);late.target(800);
   g.fire(owner);late.step();g.tick(12);equal(g.c.Sam4DeathRayVisual.getStats().active,0,'old display TTL actually retired');
   const accepted=g.c.Sam4DeathRayVisual.getStats().accepted;late.step();
   check(g.c.Sam4DeathRayVisual.getStats().accepted>accepted||g.c.RayVisualBridge.getStats().active>0,'same-world live late hit must remain visibly represented');
   equal(late.targets.map(t=>t.hits),[1,1],'late target settles only once');pipeline.record();late.record();
 });
 test('XL2 does not take interval authority from existing equipment or haste cadence',()=>{
   const f=fixture(),a=f.actor({ray:true});a.u.长枪属性.interval=75;a.man.射击速度=75;
   for(let i=0;i<=18;i++){f.fire(a,75);if(i<18)f.tick();}
   equal(f.shots.map(s=>s.frame),Array.from({length:17},(_,i)=>Math.ceil(i*1.125)),'75ms base retains its haste, 37.5ms ray period');
   equal(a.item.value.shot,34,'altered base cadence still has one two-round transaction per accepted ray');
   check(f.shots.every(q=>q.prop.发射间隔毫秒===37.5),'posted interval follows modified base');
   const g=fixture(),p=g.actor({ray:false});p.u.长枪属性.interval=75;p.man.射击速度=75;
   for(let i=0;i<=18;i++){g.fire(p,75);if(i<18)g.tick();}
   equal(g.shots.map(s=>s.frame),[0,3,5,7,9,12,14,16,18],'75ms pulse unchanged by ray support');
 });
 test('beam aggregation separates distinct same-frame attacks and ages old far endpoints',()=>{
   const f=fixture(),a=f.actor({ray:true});f.beam(a,500,0);f.beam(a,500,0);
   equal(f.c.Sam4DeathRayVisual.getStats().active,2,'same source/name/frame is insufficient to merge distinct attacks');
   const g=fixture(),b=g.actor({ray:true});g.beam(b,900,0);
   for(let i=0;i<12;i++){g.tick();g.beam(b,100,0);}
   near(g.c.Sam4DeathRayVisual.state.pool[0].len,100,'old maximum endpoint ages out after eleven effective frames');
   equal(g.c.Sam4DeathRayVisual.getStats().pooled,1,'endpoint aging retains no per-shot array or extra clips');
 });
 test('negative control proves the rejected latest-shot guard loses real persistent BQP endpoints',()=>{
   const f=fixture({legacyReuseGuard:true}),pipeline=installRayPipeline(f),a=f.actor({ray:true});
   for(const x of [400,500,600,700,800,900])pipeline.target(x);
   for(let i=0;i<6;i++){f.fire(a);pipeline.step();if(i<5)f.tick();}
   const oldest=pipeline.bullets[0],rec=f.c.Sam4DeathRayVisual.state.pool[0];
   check(rec.sx+rec.len<oldest._rayPrevVfxX-.001,'negative-only legacy ownership guard must fail far-end preservation');
   check(pipeline.targets.every(t=>t.hits>0),'counterexample still performs the real target settlements');
   observations.push({test:'first-candidate independent falsification',mode:'explicit test-only rejected guard mutation',
     displayedEnd:rec.sx+rec.len,settledOldestEnd:oldest._rayPrevVfxX,
     conclusion:'latest shot cannot be the lifetime owner of a reused persistent-pierce beam'});
 });
 test('actual BQP moving origins remain separate and a reused expired record cannot steal a late shot',()=>{
   const f=fixture(),pipeline=installRayPipeline(f),a=f.actor({ray:true});a.u.standardShotMoving=true;a.u.状态='长枪行走';
   for(const x of [400,600,800])pipeline.target(x);
   for(let i=0;i<10;i++){a.u._x=i*4;f.fire(a);pipeline.step();if(i<9)f.tick();}
   equal(pipeline.bullets.length,7,'50ms cadence emits seven rays in frames 0..9');
   equal(f.c.Sam4DeathRayVisual.getStats().active,1,'moving origins fold into one pooled moving channel');
   check(f.c.Sam4DeathRayVisual.getStats().merged>=6,'moving shots merge into the existing beam');
   const rec=f.c.Sam4DeathRayVisual.state.pool[0],last=pipeline.bullets[pipeline.bullets.length-1];
   const offset=f.c.SceneCoordinateManager.effectOffset;
   near(rec.sx,last._x+(Number(offset.x)||0),'coalesced moving beam origin follows the latest muzzle');
   check(rec.sx>2,'moving origin actually advanced with the shooter');
   check(rec.len>=850,'coalesced moving beam keeps its reach without truncation');
   for(let i=0;i<4;i++){f.tick();pipeline.step();}
   check(pipeline.targets.every(t=>t.hits===7&&t.hp===97200),'each real target takes seven settlements, independent of visual records');
   const g=fixture(),late=installRayPipeline(g),b=g.actor({ray:true});late.target(400);late.target(800);
   g.fire(b);late.step();const shot=late.bullets[0],oldGeneration=shot.sam4RayShot.visualGeneration;
   g.tick(12);g.beam(b,0,500);const reused=g.c.Sam4DeathRayVisual.state.pool[0];
   check(reused.generation!==oldGeneration,'the old display slot has genuinely been reused for another heading');
   late.step();check(g.c.Sam4DeathRayVisual.getStats().active===2||g.c.RayVisualBridge.getStats().active>0,'old legal shot reacquires independent geometry or visible fallback');
   near(reused.uy,1,'late old horizontal segment cannot corrupt the new vertical occupant');
   equal(late.targets.map(t=>t.hits),[1,1],'late BQP segment settles exactly once');pipeline.record();late.record();
 });
 test('actual BQP already-emitted ray stays visible after release, holster, replacement or death',()=>{
   for(const mode of ['release','holster','replacement','death']){
     const f=fixture(),pipeline=installRayPipeline(f),a=f.actor({ray:true});pipeline.target(400);pipeline.target(800);
     f.fire(a);pipeline.step();const accepted=f.c.Sam4DeathRayVisual.getStats().accepted;
     if(mode==='release'){a.u.动作A=false;f.tick(5);}
     if(mode==='holster'){a.u.攻击模式='手枪';f.tick();}
     if(mode==='replacement'){a.u.长枪={name:a.item.name,value:{shot:0}};f.tick();}
     if(mode==='death'){a.u.hp=0;a.u.dispatcher.publish0('death');f.tick();}
     const voiceCount=f.sounds.length;pipeline.step();
     equal(pipeline.targets.map(t=>t.hits),[1,1],mode+' does not cancel or repeat already emitted ray damage');
     check(f.c.Sam4DeathRayVisual.getStats().accepted>accepted||f.c.RayVisualBridge.getStats().active>0,mode+' later target has visible local/native presentation');
     equal(f.sounds.length,voiceCount,mode+' continuation cannot restart voice');equal(a.ref.poseMan,null,mode+' continuation cannot regain body pose');
     if(mode!=='release')equal(f.c.Sam4DeathRayVisual.getStats().active,0,mode+' retired local owner remains retired');
     equal(a.item.value.shot,2,mode+' continuation has no extra ammunition authority');pipeline.record();
   }
 });
 test('stale old-world or same-name actor input cannot revive either presentation route',()=>{
   for(const mode of ['world','actor']){
     const f=fixture(),a=f.actor({ray:true});f.fire(a);const old=f.shots[0].prop;f.beam(a,500,0,old);
     const visual=f.c.Sam4DeathRayVisual,oldState=visual.state;visual.reset();
     let currentSpace=f.space;
     if(mode==='world'){f.r.gameworld.removeMovieClip();f.r.gameworld=f.r.createEmptyMovieClip('gameworld',1);
       currentSpace=new f.c.WorldDepthSpace(f.r.gameworld);f.c.DepthManager.instance=new f.c.DepthManager(f.r.gameworld,undefined,undefined,undefined,currentSpace);}
     else a.u.removeMovieClip();
     const next=f.actor({ray:true,name:a.u._name});
     const newBullet={子弹种类:'XL2死亡激光射线',sam4RaySource:next.ref.gunBinding,sam4RayWorld:currentSpace,
       sam4RayEpoch:next.ref.gunBinding.sam4RayVisualEpoch,sam4RayShot:{}};
     f.beam(next,600,0,newBullet);const before=[visual.getStats().accepted,f.c.RayVisualBridge.getStats().active];
     f.beam(a,900,0,old);oldState.onFrame();
     equal([visual.getStats().accepted,f.c.RayVisualBridge.getStats().active],before,mode+' stale inputs cannot rebuild local or native visuals');
     equal(visual.getStats().active,1,mode+' new owner remains intact');
   }
 });
 test('native suite source executes portable assertions and explicitly exposes unmodeled AVM1 identity checks',()=>{
   const f=fixture(),a=f.actor({ray:true});f.beam(a,500,0);
   const oldWorld=f.r.gameworld,oldState=f.c.Sam4DeathRayVisual.state,oldBus=f.c.EventBus.instance;
   f.rt.load(P+DIR+'Sam4Xl2Test.as');const failed=f.c.Sam4Xl2Test.runAllTests();
   const failures=f.rt.logs.filter(line=>line.startsWith('[TEST_FAIL]'));
   equal(failed,2,'object display port must not pretend to implement AVM1 same-path rebinding');
   equal(failures,['[TEST_FAIL] Sam4Xl2Test: actual AVM1 same-path world rebinding is exercised',
     '[TEST_FAIL] Sam4Xl2Test: real actor/body reference rebinding exercised'],'only the two declared native-only identity assertions remain unmodeled');
   check(f.r.gameworld===oldWorld&&f.c.Sam4DeathRayVisual.state===oldState&&f.c.EventBus.instance===oldBus,'native-suite cleanup restores previous world, active pool and bus');
   equal(f.c.Sam4DeathRayVisual.getStats().active,1,'prior active source fixture remains owned after isolated suite');
   for(const source of f.rt.sources)sourceEvidence.set('candidate:'+source.path,{...source,sourceRef:'candidate-working-tree'});
   const suiteTrace=f.rt.logs.find(line=>line.startsWith('--- Sam4Xl2Test:'));
   const suiteCounts=suiteTrace&&/--- Sam4Xl2Test: (\d+)\/(\d+) passed, (\d+) failed ---/.exec(suiteTrace);
   check(suiteCounts&&Number(suiteCounts[3])===failed,'fresh suite trace agrees with actual source-port failure count');
   observations.push({test:'Sam4Xl2Test source-port inspection',portableAssertionsPassed:Number(suiteCounts[1]),unmodeledNativeAssertions:failed,trace:suiteTrace,
     nativeSuiteRun:false,explanation:'Actual AS2 test bodies run; the object port intentionally does not emulate AVM1 same-path MovieClip rebinding. No native pass is claimed.'});
 });
 if(!candidateOnly)test('frozen Cfx execution proves two-round cost/offsets but 50ms remains an ineffective historical intent',()=>{
   const f=fixture({sourceRef:BASE});f.rt.load('scripts/类定义/CfxXl2Patch.as');f.c._global.org=f.c.org;f.c.getTimer=()=>1000;
   f.c.CfxXl2Patch.patchRayCost(f.c.Sam4Xl2Controller);const a=f.actor({ray:true});f.c.CfxXl2Patch.attach(a.ref);
   for(let i=0;i<=6;i++){f.fire(a);if(i<6)f.tick();}
   equal(f.shots.map(s=>s.frame),[0,3,6],'frozen standard cadence overrides the old 50ms stamp');
   equal([a.item.value.shot,f.c.CfxXl2Patch.RAY_INTERVAL_MS],[6,50],'two rounds really execute; fifty is merely the overwritten stamp');
   check(f.shots.every(s=>s.prop.发射间隔毫秒===100&&s.prop.子弹散射度===0),'all real old-wrapper receipts retain 100ms and standing zero spread');
   near(f.shots[0].prop.shootX,302.55,'old-wrapper short-emitter X');near(f.shots[0].prop.shootY,-49.3,'old-wrapper short-emitter Y');
   const g=fixture({sourceRef:BASE});g.rt.load('scripts/类定义/CfxXl2Patch.as');g.c._global.org=g.c.org;g.c.getTimer=()=>1000;
   const b=g.actor({ray:true});check(!g.c.CfxXl2Patch.shot(b.ref,()=>false,b.muzzle,b.props),'old wrapper receives a failed inner shot');
   check(g.c.CfxXl2Patch.rayHot===true,'old failed shot arms global voice state before success');
   g.c.CfxXl2Patch.tickTail(1200);equal(g.sounds.length,1,'old failed shot can emit cooldown despite no projectile');
   const h=fixture({sourceRef:BASE}),pipeline=installRayPipeline(h),owner=h.actor({ray:true});
   for(const x of [400,600,800])pipeline.target(x);h.fire(owner);
   for(let i=0;i<4;i++){pipeline.step();if(i<3)h.tick();}
   equal(pipeline.targets.map(t=>t.hp),[99600,99600,99600],'frozen BQP and DamageCalculator already leave non-chain power at 400 for each target');
   pipeline.record();for(const old of [f,g])for(const source of old.rt.sources)sourceEvidence.set(BASE+':'+source.path,{...source,sourceRef:BASE});
   observations.push({test:'numeric adjudication',baseIntervalMs:100,formalBaselineRounds:3,patchedBaselineRounds:2,
     oldPatchStampMs:50,patchedActualFrames:[0,3,6],candidate:'no private interval provider; existing equipment/haste cadence, max two rounds',
     authorizedChange:'R8 death ray applies half the current pulse interval through the standard cadence transaction'});
 });
 if(!candidateOnly)test('frozen baseline reproduces lost alternation/paused heat and invisible ray configuration',()=>{
   const f=fixture({sourceRef:BASE}),a=f.actor();check(f.fire(a),'baseline first pulse');f.tick(3);check(f.fire(a),'baseline second pulse');
   near(f.shots[0].prop.shootX,f.shots[1].prop.shootX,'baseline lower barrel never changes muzzle');
   check(a.ref.heat>0,'baseline starts hot');f.r.暂停=true;f.tick();equal(a.ref.heat,0,'baseline resets heat on pause');
   const g=fixture({sourceRef:BASE}),ray=g.actor({ray:true});check(g.fire(ray),'baseline ray');
   equal([ray.item.value.shot,g.shots[0].prop.发射间隔毫秒,g.shots[0].prop.子弹散射度],[3,100,4],'formal baseline differs from final author patch');
   g.beam(ray,900,0,g.shots[0].prop);equal(g.c.RayVisualBridge.getStats().active,1,'frozen standard ray route does run');
   equal([g.config.primaryColor,g.config.secondaryColor,g.config.thickness],[0,0,.1],'standard route receives invisible placeholder');
   observations.push({test:'frozen baseline negative controls',baseline:BASE,
     pulseMuzzleX:f.shots.slice(0,2).map(s=>s.prop.shootX),pausedHeat:a.ref.heat,
     ray:{rounds:ray.item.value.shot,interval:g.shots[0].prop.发射间隔毫秒,standingSpread:g.shots[0].prop.子弹散射度,
       primaryColor:g.config.primaryColor,thickness:g.config.thickness},evidence:'source execution, not historical SWF execution'});
 });
 console.log(JSON.stringify({suite:'issue462-xl2',assertions,observations,sources:Array.from(sourceEvidence.values())},null,2));
}
if(require.main===module)run({candidateOnly:process.argv.includes('--candidate-only')});
module.exports={fixture,installRayPipeline,rayInputFromXml,run};
