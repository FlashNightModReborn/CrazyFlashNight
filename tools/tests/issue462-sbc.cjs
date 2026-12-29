'use strict';
// Executes production AS2 controller, projectile, BQP settlement, damage managers
// and Shield bodies. Flash display/coordinates, audio and entropy are explicit
// ports; this runner does not emulate AVM1 frame construction or publish a SWF.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const crypto=require('node:crypto');
const vm=require('node:vm');
const {performance}=require('node:perf_hooks');
const {eraseTypes}=require('../cf6-soldier-assets/offline/as2-source');
const path=require('node:path');
const {ROOT,createRuntime}=require('../issue462/as2-runtime.cjs');
const {flashClip:baseFlashClip,itemData}=require('./issue462-xpml-a24.cjs');
// Native attachment is an explicit port; it proves calls/ownership, not symbol resolution.
function flashClip(parent,name){
 const clip=baseFlashClip(parent,name);
 clip.stop=function(){this.playing=false;};
 clip.play=function(){this.playing=true;};
 clip.createEmptyMovieClip=function(childName,depth){const child=flashClip(this,childName);child.depth=depth;return child;};
 clip.attachMovie=function(linkage,childName,depth){
  if(linkage!=='Sam4SbcAudioAnchor'||this.rejectAudioAnchor)return undefined;
  return this.createEmptyMovieClip(childName,depth);
 };
 return clip;
}
const BASE='2cfc5a737b7247e07d3fb9bcf817cb05bb4a8d95';
const P='scripts/类定义/org/flashNight/';
// Independent diagnostic input, frozen from the recorded historical sample. Exact
// damage/history comparisons use this fixture, never today's author XML values.
const FIXED_STAGE_PARAMS=Object.freeze({stage2Frames:21,stage3Frames:45,
 stage1PowerMult:1,stage2PowerMult:2,stage3PowerMult:3,
 stage1Velocity:18,stage2Velocity:24,stage3Velocity:30,
 stage1PierceLimit:4,stage2PierceLimit:8,stage3PierceLimit:15,
 stage1TimeoutMs:900,stage2TimeoutMs:1350,stage3TimeoutMs:1800});
function readSbcItem(xml){
 const relative='data/items/武器_长枪_发射器.xml';
 if(xml===undefined)xml=fs.readFileSync(path.join(ROOT,relative),'utf8');
 const item=[...xml.matchAll(/<item(?:\s[^>]*)?>[\s\S]*?<\/item>/g)].map(m=>m[0]).find(s=>s.includes('<name>SBC 大炮</name>'));
 assert.ok(item,'actual SBC item block');
 const block=/<initParam>([\s\S]*?)<\/initParam>/.exec(item);assert.ok(block,'SBC lifecycle parameters');
 const params={};for(const m of block[1].matchAll(/<(\w+)>([^<]+)<\/\1>/g))params[m[1]]=Number(m[2]);
 return {data:itemData(relative,'SBC 大炮',xml),params,xml:item};
}
let assertions=0;
const observations=[], sourceRows=new Map();
function check(v,label){assert.ok(v,label);assertions++;}
function equal(a,b,label){assert.deepEqual(a,b,label);assertions++;}
function near(a,b,label){check(Math.abs(a-b)<1e-6,label+': '+a+' vs '+b);}
function test(name,fn){fn();observations.push({test:name,status:'pass'});console.log('PASS '+name);}
function runtime(sourceRef,sourceTransform,options={}){
 const rt=createRuntime({sourceRef,transformSource(source,relative){
  if(sourceTransform)source=sourceTransform(source,relative);
  // AVM1 permits a read through undefined; JS does not. This one read is an
  // existing legacy-ammunition path, not a replacement for its arithmetic.
  if(relative.endsWith('/WeaponAmmoRuntime.as'))return source.replace('unit[slot].value.ammoState.ghost','unit[slot].value.ammoState?.ghost');
  if(relative.endsWith('/LongGunSubWeaponCore.as'))return source.replace(/request\.kind ==/g, 'request?.kind ==');
  return source;
 }}),c=rt.context,r=c._root;
 Object.assign(r,flashClip(null,'_root'));c.length=value=>value==null?0:String(value).length;
 r.gameworld=flashClip(r,'gameworld');r.暂停=false;r.帧计时器.帧率=30;
 r.GameInput={passiveActive:false};r.对象浅拷贝=o=>Object.assign({},o);
 const sounds=[],dust=[],nativeSounds=[];
 c.Sound=function(anchor){
  this.anchor=anchor;this.position=0;this.duration=0;this.starts=[];this.stops=0;this.playing=false;
  this.attachSound=function(id){this.linkage=id;this.duration=anchor.rejectSound?0:((options.soundDurations||{Sam4CannonChargeFull:2150,Sam4CannonRollLoop:800})[id]||0);};
  this.start=function(seconds,loops){this.starts.push({seconds,loops});this.position=seconds*1000;this.playing=true;};
  this.stop=function(){this.stops++;this.playing=false;};
  this.setVolume=function(value){this.volume=value;};
  nativeSounds.push(this);
 };
 r.watch=function(key,fn){let value=this[key];Object.defineProperty(this,key,{get(){return value;},set(next){value=fn(key,value,next);},configurable:true,enumerable:true});};
 rt.setPackage('org.flashNight.arki.input.IsolatedInputPolicy',{forbidsLegacyDrivers:()=>false});
 r.soundEffectManager={playSound:(id,owner)=>sounds.push({id,owner,frame:r.帧计时器.当前帧数})};
 r.效果=(id,x,y,scale)=>dust.push({id,x,y,scale});r.受击变红=()=>{};
 const load=p=>rt.load(P+p+'.as');
 load('naki/DataStructures/Dictionary');load('neur/Event/EventBus');load('neur/Event/EventDispatcher');
 load('neur/ScheduleTimer/CooldownWheel');load('neur/ScheduleTimer/EnhancedCooldownWheel');
 load('arki/scene/StageReturnFlow');
 load('arki/bullet/BulletComponent/Init/BulletInitializer');load('arki/bullet/BulletComponent/Type/BulletTypeUtil');load('arki/bullet/BulletComponent/Type/BulletTypesetter');
 load('naki/RandomNumberEngine/BaseRandomNumberEngine');
 load('naki/RandomNumberEngine/LinearCongruentialEngine');
 load('naki/RandomNumberEngine/PinkNoiseEngine');
 c.PinkNoiseEngine.getInstance();
 // A fixed entropy port makes arithmetic/duplicate-roll assertions exact. The
 // entropy injection does not replace any damage/resistance/HP calculation.
 let randomCalls=0;c.PinkNoiseEngine.instance.randomFluctuation=()=>{randomCalls++;return 1;};
 load('arki/component/StatHandler/DodgeStatus');
 for(const n of ['MagicDamageTypes','DamageResult','BaseDamageHandle','CritResolver',
  'CritDamageHandle','UniversalDamageHandle','DodgeStateDamageHandle','MultiShotDamageHandle',
  'NanoToxicDamageHandle','LifeStealDamageHandle','CrumbleDamageHandle','ExecuteDamageHandle',
  'ActualTerminalDamageHandle','DamageManager','DamageManagerFactory','DamageCalculator'])load('arki/component/Damage/'+n);
 load('arki/unit/Action/Regeneration/ResourceNumber');load('arki/unit/Action/Regeneration/HealApplier');
 load('arki/component/Shield/ShieldIdAllocator');load('arki/component/Shield/BaseShield');load('arki/component/Shield/Shield');
 load('sara/util/Vector');load('arki/component/Collider/CollisionResult');
 load('arki/bullet/BulletComponent/Queue/BulletHitEffectRegistry');
 load('arki/bullet/BulletComponent/Queue/BulletQueueProcessor');
 c.HitNumberBatchProcessor={isHostEnabled:()=>false};
 c.DamageManagerFactory.init();
 if(!sourceRef){load('arki/pause/PauseManager');load('arki/audio/Sam4SbcSoundVoice');load('arki/render/Sam4SbcFlameVisual');load('arki/component/Damage/Sam4SbcDamageManager');load('arki/bullet/BulletComponent/Lifecycle/Sam4SbcProjectile');}
 load('arki/unit/UnitComponent/Dressup/EquipmentUtil/Sam4PierceDetonate');
 load('arki/unit/UnitComponent/Dressup/EquipmentUtil/Sam4SbcCannonController');
 // ReloadManager samples equipment weight on first entry. Historical revisions predate CombatLoad.
 if(!sourceRef){load('arki/unit/UnitUtil');load('arki/unit/CombatLoad');}
  if(!sourceRef&&options.fixedPolicy!==false){
   Object.assign(c.Sam4PierceDetonate,{SBC_PIERCE_HP_BASE:13500,SBC_DAMAGE_FALLBACK:13500,
    SBC_ELITE_LIMIT_MULT:[0,1,1.5,3],SBC_NORMAL_LIMIT_MULT:[0,1.8,3,6],SBC_GIANT_LIMIT_MULT:[0,0,1.5,3],
    SBC_PIERCE_POWER_MULTIPLIER:1.2,DEVASTATOR_BASE_POWER:2800,ELITE_POWER_MULTIPLIER:3.25,
    NORMAL_BASE_HP_LIMIT:21000,PIERCE_POWER_MULTIPLIER:1.5});
  }
 const shooter=flashClip(r.gameworld,'shooter');
 Object.assign(shooter,{hp:10000,hp满血值:10000,伤害加成:0,Z轴坐标:100,dispatcher:new c.EventDispatcher()});
 const layer=flashClip(r.gameworld,'子弹区域');let serial=0;
  const stageParams=options.stageParams||FIXED_STAGE_PARAMS;
  function param(stage,key){const value=stageParams['stage'+stage+key];assert.notEqual(value,undefined,'supplied stage param '+key);return Number(value);}
 function projectile(stage=1,overrides={}){
  const b=flashClip(layer,'shell'+(++serial));
  Object.assign(b,{_x:0,_y:30,_rotation:0,_xscale:90,_yscale:90,xmov:18,ymov:0,
   子弹种类:'SBC穿刺铀制炮弹',发射者名:shooter._name,子弹威力:1200,子弹速度:18,
   伤害类型:'物理',魔法伤害属性:'能',固伤:0,百分比伤害:0,斩杀:5,击溃:0,吸血:0,nanoToxic:0,
   霰弹值:1,最小霰弹值:1,flags:4,stateFlags:0,hitCount:0,additionalEffectDamage:0,
   hitBehavior:{},chainGroup:{},Z轴坐标:100,...overrides});
  if(b.子弹种类==='SBC穿刺铀制炮弹')Object.assign(b,c.Sam4SbcCannonController.stagePayload(b,{stage,
   powerMult:param(stage,'PowerMult'),velocity:param(stage,'Velocity'),pierceLimit:param(stage,'PierceLimit'),
   timeoutMs:param(stage,'TimeoutMs'),knockbackMult:1}));
  else if(b.子弹种类==='毁灭者穿刺榴弹') c.Sam4PierceDetonate.attachToProps(b,3,0,stage);
  b.flags=overrides.flags===undefined?c.BulletTypesetter.getFlags({子弹种类:b.子弹种类}):overrides.flags;
  if('rawStage' in overrides)b.samChargeStage=overrides.rawStage;
  if('rawBudget' in overrides)b.sam4PierceLimit=overrides.rawBudget;
  b.damageManager=c.DamageManagerFactory.resolveForBullet(b);
  b.球体=flashClip(b,'球体');b.烈焰层=flashClip(b,'烈焰层');
  b.prechecks=0;b.onEnterFrame=function(){this.prechecks++;return true;};
  b.vanishes=0;b.gotoAndPlay=function(label){this.lastAnimation=label;this.vanishes++;this._currentframe=2;};
  b.removals=0;const remove=b.removeMovieClip;b.removeMovieClip=function(){this.removals++;remove.call(this);};
  if(b.sam4PierceLimit!==undefined)c.Sam4PierceDetonate.bindFlight(b);return b;
 }
 function target(overrides={}){
  const t=flashClip(r.gameworld,'target'+(++serial));
  // Default target is an arena mercenary so pre-existing pipeline assertions keep 1x damage
  // and multi-hit continuation; explicit cases below override this for staged pierce checks.
  Object.assign(t,{hp:100000,hp满血值:100000,防御力:300,魔法抗性:{冲:0,基础:0},等级:1,
   man:{},buffManager:{},韧性:100,damageTakenMultiplier:1,shield:new c.Shield(0,0,0,0),
   兵种:'主角-男',hp_min:100,__mercArenaOpponent:true,
   dispatcher:new c.EventDispatcher(),hits:0,kills:0,...overrides});
  t.dispatcher.subscribe('hit',()=>t.hits++);
  t.dispatcher.subscribe('kill',()=>{t.kills++;t._killed=true;});
  return t;
 }
 function settle(b,t,dodge='未躲闪'){
  b.additionalEffectDamage=0;
  const ctx={bullet:b,shooter,Damage:c.DamageCalculator,flags:b.flags,meleeMask:1|32};
  const result=c.BulletQueueProcessor.settleHit(ctx,t,{overlapCenter:{x:t._x,y:t._y}},1,dodge,true,null,0);
  return {ctx,result};
 }
 function tick(b,n=1){for(let i=0;i<n;i++){r.帧计时器.当前帧数++;r.server.gameFrameAdvanced=!r.暂停;if(r.server.gameFrameAdvanced)r.server.gameFrame++;if(b.updateMovement)b.updateMovement(b);}}
 function record(){for(const s of rt.sources)sourceRows.set(s.path+'@'+(sourceRef||'candidate'),{...s,sourceRef:sourceRef||'candidate'});}
  return {rt,c,r,load,shooter,layer,sounds,nativeSounds,dust,projectile,target,settle,tick,record,stageParams,randomCalls:()=>randomCalls};
}

function run(){
test('SBC fixed three-stage fixture enters real BQP + Calculator + Universal + Shield',()=>{
 const f=runtime();
 for(const [stage,damage,limit] of [[1,600,4],[2,1800,8],[3,3000,15]]){
  const b=f.projectile(stage),t=f.target();const before=f.randomCalls();f.settle(b,t);
  equal(100000-t.hp,damage,'fixed stage '+stage+' damage');
  equal([b.samChargeStage,b.__sam4HitsRemaining,t.hits,t.韧性],[stage,limit-1,1,60],'single stage ledger/impact');
  equal(f.randomCalls()-before,1,'no second variance roll');
  f.settle(b,t);equal([t.hp,t.hits,b.__sam4HitsRemaining],[100000-damage,1,limit-1],'repeat overlap is rejected before damage/event');
 }
 f.record();
});

test('SBC MISS, invulnerability, element, dispatcher reincarnation and terminal budget',()=>{
 const f=runtime(),b=f.projectile(2),t=f.target();
 f.settle(b,t,'躲闪');equal([t.hp,t.hits,b.__sam4Sbc.hits],[100000,0,0],'MISS does not claim');
 t.无敌=true;f.settle(b,t);equal([t.hp,b.__sam4Sbc.hits],[100000,0],'invulnerable geometry does not claim');
 t.无敌=false;f.settle(b,t);equal(t.hp,98200,'valid later contact works');
 const incarnation=f.target();incarnation._name=t._name;f.settle(b,incarnation);equal(incarnation.hp,98200,'same name new dispatcher gets its own hit');
 const element=f.target({element:'metal'});f.settle(b,element);equal(element.hp,98800,'element excludes bonus');
 const cap=f.projectile(1);for(let i=0;i<4;i++)f.settle(cap,f.target());
 equal([cap.vanishes,cap._samDetonated],[1,true],'four actual configured contacts claim one vanish');
 check(!f.c.Sam4SbcProjectile.detonate(cap),'duplicate explosion denied');
 const late=f.target();f.settle(cap,late);equal([late.hp,late.hits],[100000,0],'same frame target after terminal claim denied');
 f.record();
});

test('SBC root, collision and rendered floor keep the authored fixed 149px shell',()=>{
 for(const height of [40,149,200,400]){
  const f=runtime();f.shooter.man={_height:height};
  const b=f.projectile(1,{sam4BallRadius:74.5}),s=b.__sam4Sbc;
  near(b._yscale,100,'fixed authored root scale ignores body height');
  near(s.radius,74.5,'collision radius remains the local authored radius');
  f.shooter.man._height=666;f.shooter.上行=true;
  f.c.Sam4SbcFlameVisual.rememberBodyHeight(f.shooter);
  b._xscale=b._yscale=90; f.tick(b,15);
  near(b._y+s.radius,s.ground,'floor reached without an invisible offset');
  near(b._xscale,100,'factory scale write repaired');
  near(b._yscale,100,'root stays round');
  const other=f.projectile(2,{sam4BallRadius:74.5});near(other._yscale,100,'next shot keeps the fixed size');
 }
});

test('SBC finite arc/roll, effective pause, exact range, map termination and owner cleanup',()=>{
 const f=runtime();
 for(const [stage,end] of [[1,400],[2,900],[3,1500]]){
  const b=f.projectile(stage),state=b.__sam4Sbc;f.tick(b,5);const saved=[b._x,b._y,state.age];
  f.r.暂停=true;f.tick(b,200);equal([b._x,b._y,state.age],saved,'pause freezes movement');f.r.暂停=false;
  f.tick(b,150);near(b._x,end,'stage '+stage+' authored range');near(b._y,state.restY,'floor follows source radius');
  equal(b.vanishes,1,'one terminal animation');check(state.dustCount<=24,'bounded dust budget');
  check(!b.onEnterFrame,'terminal owns no per-frame callback');
 }
 for(const [stage,end,total] of [[1,400,41],[2,900,47],[3,1500,44]])for(const dir of [-1,1]){
  const q=f.projectile(stage,{xmov:dir*18});f.tick(q,15);
  near(q._y+q.__sam4Sbc.radius,q.__sam4Sbc.ground,'shell meets floor with matching radius');
  f.tick(q,total-16);equal(q.vanishes,0,'not early at stage '+stage);f.tick(q);
  equal(q.vanishes,1,'author brake duration at stage '+stage);near(q._x,end*dir,'exact signed coast endpoint');
 }
 const b=f.projectile(3);const oldFrame=b.onEnterFrame;f.c.Sam4PierceDetonate.bindFlight(b);equal(b.onEnterFrame,oldFrame,'bind idempotent');
 check(b.onEnterFrame(),'formal precheck delegated');f.r.暂停=true;check(!b.onEnterFrame(),'pause blocks queue');f.r.暂停=false;
 b.击中地图时触发函数();equal(b.vanishes,1,'map claim');b.removeMovieClip();b.removeMovieClip();equal(b.removals,1,'safe remove idempotent');
 const stale=f.projectile(2),callback=stale.onEnterFrame;f.r.gameworld.__stageReturnWorldIdentity={};callback.call(stale);
 equal([stale.removals,stale.vanishes],[1,0],'world retirement removes without late blast');
 const ownerStale=f.projectile(1);f.r.gameworld[ownerStale.发射者名]={dispatcher:{}};ownerStale.onEnterFrame();equal(ownerStale.removals,1,'reused shooter name retires old shell');
 f.record();
});

test('SBC real shield, slay, crumble and true-damage compatibility decisions',()=>{
 const f=runtime(),b=f.projectile(2),t=f.target({shield:new f.c.Shield(10000,1300,0,0)});
 f.settle(b,t);equal([t.hp,t.shield.getCapacity(),t.hits],[99500,8700,1],'combined 1800 consumes one 1300 strength slice');
 const slay=f.projectile(2,{子弹威力:120}),victim=f.target({hp:10,hp满血值:1000});let awards=0;
 f.shooter.dispatcher.subscribe('enemyKilled',()=>awards++);f.settle(slay,victim);f.settle(slay,victim);
 equal([victim.hp,victim.kills,awards],[0,1,1],'direct kill and reward once, no bonus reentry');
 const crumble=f.projectile(2,{击溃:10}),ceiling=f.target({hp:5000,hp满血值:5000,shield:new f.c.Shield(10000,100,0,0)});
 f.settle(crumble,ceiling);equal([ceiling.hp满血值,ceiling.hp,ceiling.shield.getCapacity()],[4500,2800,9900],'real crumble paired HP survives shared shield settlement');
 const truth=f.projectile(2,{伤害类型:'真伤'}),shielded=f.target({shield:new f.c.Shield(10000,10000,0,0)});
 f.settle(truth,shielded);equal([shielded.hp,shielded.shield.getCapacity()],[97600,10000],'explicit true-primary exclusion does not turn magic bonus into shield bypass');
 f.record();
});

test('SBC effective-frame idempotence, malformed budgets, UID bounds and stale closure',()=>{
 const f=runtime();
 for(const budget of [0,-1,NaN,Infinity,-Infinity]){
  const b=f.projectile(2,{rawBudget:budget});equal(b.__sam4HitsRemaining,8,'invalid budget uses actual item stage fallback');
 }
 const malformed=f.projectile(2,{rawStage:NaN,rawBudget:0});
 equal([malformed.samChargeStage,malformed.__sam4HitsRemaining,malformed.烈焰层._currentframe],[1,4,1],'finite stage fallback also controls authored flame');
 const big=f.projectile(2,{rawBudget:65536});equal(big.__sam4HitsRemaining,65536,'positive custom budget preserved');
 const a=f.target(),other=f.target();f.settle(big,a);f.settle(big,a);f.settle(big,other);
 equal([big.__sam4Sbc.hits,Object.keys(big.__sam4Sbc.seen).length,big.__sam4HitsRemaining],[2,2,65534],'ledger allocates only actual unique contacts, no budget-sized storage');
 f.c.Sam4PierceDetonate.bindFlight(big);equal(big.__sam4HitsRemaining,65534,'rebinding cannot reset spent budget');
 const b=f.projectile(1),st=b.__sam4Sbc;
 f.r.server.gameFrameAdvanced=false;b.updateMovement(b);equal(st.age,0,'non-advancing render frame is inert');
 f.r.server.gameFrameAdvanced=true;f.r.server.gameFrame=20;b.updateMovement(b);b.updateMovement(b);
 equal(st.age,1,'same effective frame advances once');
 f.r.帧计时器.当前帧数+=500;b.updateMovement(b);equal(st.age,1,'raw frame jumps cannot bypass clock');
 f.r.暂停=true;check(!b.onEnterFrame(),'late pause claim blocks even with advanced flag');f.r.暂停=false;
 check(b.onEnterFrame(),'pause did not consume queue admission');check(!b.onEnterFrame(),'same effective frame queues once');
 f.r.gameworld.__stageIntroExecutionHeld=true;f.r.server.gameFrame++;b.updateMovement(b);equal(st.age,1,'stage hold blocks');
 f.r.gameworld.__stageIntroExecutionHeld=false;b.updateMovement(b);equal(st.age,2,'hold did not consume movement frame');
 const replacement=f.projectile(1),oldFrame=b.onEnterFrame,oldRemove=b.removeMovieClip;
 check(!oldFrame.call(replacement),'old callback cannot enter another projectile');oldRemove.call(replacement);equal(replacement.removals,0,'old remove cannot retire new projectile');
 f.record();
});

test('SBC actual Universal resistance mapping, one shooter/plugin application and non-SBC controls',()=>{
 const f=runtime();
 for(const [resistance,damage] of [[0,1800],[95,1230],[106,1224],[150,1200],[999,1200],[-2000,7800],[NaN,1680]]){
  const b=f.projectile(2),t=f.target({魔法抗性:{冲:resistance}});f.settle(b,t);
  equal(100000-t.hp,damage,'real impact resistance '+resistance);
 }
 f.shooter.伤害加成=100;const p=f.projectile(2,{固伤:200,百分比伤害:1}),t=f.target({damageTakenMultiplier:0.5});
 const before=f.randomCalls();f.settle(p,t);equal([100000-t.hp,f.randomCalls()-before],[1225,1],'one primary shooter/fixed/percent application and one bonus taken multiplier');
 f.shooter.伤害加成=0;
 for(const kind of ['普通子弹','萨姆地狱火箭弹','萨姆制导火箭弹','毁灭者穿刺榴弹','透明子弹','普通联弹']){
  const b=f.projectile(1,{子弹种类:kind}),victim=f.target();
  equal(b.__sam4Sbc,undefined,kind+' has no SBC lifecycle');
  check(!(b.damageManager instanceof f.c.Sam4SbcDamageManager),kind+' keeps its own damage manager');
  f.settle(b,victim);equal(victim.hp,99400,kind+' retains ordinary physical settlement');
 }
 const dead=f.projectile(2),corpse=f.target({hp:0});f.settle(dead,corpse);equal([dead.__sam4Sbc.hits,corpse.hp],[0,0],'dead target claims no ledger');
 f.record();
});

test('A24 versus SBC execute threshold uses real BQP, Calculator, Execute and Shield together',()=>{
 const f=runtime();
 const slay=8; // Fixed comparison input; current XML and its variants have their own relation suite.
 const a=f.projectile(1,{子弹种类:'毁灭者穿刺榴弹',子弹威力:100,斩杀:slay}),victim=f.target({hp:129,hp满血值:1000,兵种:'敌人-测试普通',hp_min:1000,__mercArenaOpponent:false});
 f.settle(a,victim);equal([victim.hp,victim.kills,a.vanishes],[0,1,0],'below 8 percent executes and A24 continues through killed pierceable target');
 const s=f.projectile(1,{子弹威力:100}),survivor=f.target({hp:129,hp满血值:1000});f.settle(s,survivor);
 equal([survivor.hp,survivor.kills,s.vanishes],[79,0,0],'SBC5 remains distinct and rolls through living contact');
 const at=f.projectile(1,{子弹种类:'毁灭者穿刺榴弹',子弹威力:100,斩杀:slay}),edge=f.target({hp:130,hp满血值:1000,兵种:'敌人-测试普通',hp_min:21000,__mercArenaOpponent:false});f.settle(at,edge);
 equal([edge.hp,at.vanishes],[80,1],'exact8 percent does not execute; unpierceable A24 contact explodes once');
 const blocked=f.projectile(1,{子弹种类:'毁灭者穿刺榴弹',子弹威力:100,斩杀:slay}),shielded=f.target({hp:129,hp满血值:1000,兵种:'敌人-测试普通',hp_min:21000,__mercArenaOpponent:false,shield:new f.c.Shield(1000,100,0,0)});f.settle(blocked,shielded);
 equal([shielded.hp,shielded.kills,shielded.shield.getCapacity()],[129,0,950],'equal raw-power shield strength blocks execute and absorbs ordinary damage');
 const allowed=f.projectile(1,{子弹种类:'毁灭者穿刺榴弹',子弹威力:100,斩杀:slay}),weak=f.target({hp:129,hp满血值:1000,兵种:'敌人-测试普通',hp_min:21000,__mercArenaOpponent:false,shield:new f.c.Shield(50,99,0,0)});f.settle(allowed,weak);
 equal([weak.hp,weak.kills,weak.shield.getCapacity()],[0,1,0],'lower-strength shield consumed once by real execute path');
 f.record();
});

test('SBC fixed 13500 HP-policy fixture: staged thresholds and 1.2x pre-hit compensation',()=>{
 const f=runtime();
 const can=(t,s)=>f.c.Sam4PierceDetonate.canSbcPierceTarget(t,s);
 const normal=(hp,extra)=>f.target(Object.assign({兵种:'敌人-测试普通',hp_min:hp,魔法抗性:{冲:0,基础:0},__mercArenaOpponent:false},extra||{}));
 const boss=normal(100,{魔法抗性:{首领:1}}),jk=normal(100,{兵种:'敌人-武装JK'}),sniper=normal(100,{兵种:'敌人-狙击女仆',魔法抗性:{精英:1}}),medic=normal(100,{兵种:'敌人-医疗女仆',魔法抗性:{精英:1}});
 for(const s of [1,2,3])check(!can(boss,s)&&!can(jk,s)&&!can(sniper,s)&&!can(medic,s),'stage '+s+' boss/armed JK/maids never pierce');
 const pig={兵种:'主角-男',名字:'Pig',hp_min:100,魔法抗性:{},__mercArenaOpponent:false};
 const blue={兵种:'主角-男',名字:'Blue',hp_min:100,魔法抗性:{},__mercArenaOpponent:false};
 for(const s of [1,2,3])check(!can(pig,s)&&!can(blue,s),'challenge human bosses block all stages');
 const thief={兵种:'主角-男',名字:'盗贼',hp_min:100,魔法抗性:{},__mercArenaOpponent:false};
 check(can(thief,1)&&can(thief,2)&&can(thief,3),'ordinary 主角-男 preset still pierces');

 // Stage 1: elite > 13500; giant unconditional; non-giant > 24300.
 check(can(normal(13500,{魔法抗性:{精英:1}}),1)&&!can(normal(13501,{魔法抗性:{精英:1}}),1),'stage1 elite threshold 13500');
 check(!can(normal(1,{魔法抗性:{巨体:40}}),1)&&can(normal(24300),1)&&!can(normal(24301),1),'stage1 giant unconditional and non-giant threshold 24300');
 // Stage 2: elite > 20250; giant > 20250; non-giant > 40500.
 check(can(normal(20250,{魔法抗性:{精英:1}}),2)&&!can(normal(20251,{魔法抗性:{精英:1}}),2),'stage2 elite threshold 20250');
 check(can(normal(20250,{魔法抗性:{巨体:40}}),2)&&!can(normal(20251,{魔法抗性:{巨体:40}}),2),'stage2 giant threshold 20250');
 check(can(normal(40500),2)&&!can(normal(40501),2),'stage2 non-giant threshold 40500');
 // Stage 3: elite > 40500; giant > 40500; non-giant > 81000.
 check(can(normal(40500,{魔法抗性:{精英:1}}),3)&&!can(normal(40501,{魔法抗性:{精英:1}}),3),'stage3 elite threshold 40500');
 check(can(normal(40500,{魔法抗性:{巨体:40}}),3)&&!can(normal(40501,{魔法抗性:{巨体:40}}),3),'stage3 giant threshold 40500');
 check(can(normal(81000),3)&&!can(normal(81001),3),'stage3 non-giant threshold 81000');

 const merc=f.target({兵种:'主角-男',名字:'波多尔多',hp_min:1000000,魔法抗性:{巨体:50},__mercArenaOpponent:true});
 for(const s of [1,2,3])check(can(merc,s),'arena mercenary always pierces stage '+s);
 const pp=(b,t)=>{const fn=b.命中前伤害参数函数;const o=typeof fn==='function'?fn.call(b,t):null;return o&&o.子弹威力!==undefined?Number(o.子弹威力):NaN;};
 const b1=f.projectile(1),b2=f.projectile(2),b3=f.projectile(3);
 near(pp(b1,normal(24300)),1200*1.2,'stage1 pierce power 1.2x');near(pp(b1,normal(24301)),1200,'stage1 blocked power 1x');
 near(pp(b2,normal(20250,{魔法抗性:{精英:1}})),2400*1.2,'stage2 pierce power 1.2x');near(pp(b2,normal(20251,{魔法抗性:{精英:1}})),2400,'stage2 blocked power 1x');
 near(pp(b3,normal(81000)),3600*1.2,'stage3 pierce power 1.2x');near(pp(b3,normal(81001)),3600,'stage3 blocked power 1x');
 for(const b of [b1,b2,b3])near(pp(b,merc),b.__sam4BasePower,'arena mercenary keeps 1x pre-hit power');

 for(const spec of [{hp_min:50000},{兵种:'敌人-武装JK'},{魔法抗性:{首领:1,冲:0,基础:0}}]){
  const shell=f.projectile(2), enemy=normal(50000,spec);
  f.settle(shell,enemy,'躲闪');equal([enemy.韧性,enemy.hits,shell.vanishes],[100,0,0],'miss cannot claim terminal crush');
  f.settle(shell,enemy);f.settle(shell,enemy);
  equal([enemy.韧性,enemy.hits,shell.vanishes,shell.__sam4HitsRemaining],[60,1,1,8],'terminal direct crush once, no pierce debit');
 }
 const ok=f.projectile(2),eliteEdge=normal(20250,{魔法抗性:{精英:1}});f.settle(ok,eliteEdge);
 equal([ok.vanishes,ok.__sam4HitsRemaining,ok.子弹威力,eliteEdge.hp<100000],[0,7,2880,true],'stage2 elite at exact threshold pierces with projected 1.2x power and spends one budget');
 const ok2=f.projectile(2),edge2=normal(20250,{魔法抗性:{精英:1}});f.settle(ok2,edge2);f.settle(ok2,normal(20250,{魔法抗性:{精英:1}}));
 near(ok2.子弹威力,2400*1.2,'projected power never compounds across pierce hits');equal([ok2.vanishes,ok2.__sam4HitsRemaining],[0,6],'second pierce hit keeps flying');
 const stop=f.projectile(2),eliteOver=normal(20251,{魔法抗性:{精英:1}});f.settle(stop,eliteOver);
 equal([stop.vanishes,stop.__sam4HitsRemaining,stop.子弹威力,stop._samDetonated],[1,8,2400,true],'stage2 elite above threshold detonates immediately at 1x with restored base power');
 f.record();
});

test('SBC current XFL initial/disappear scripts follow the author recipe and own one locked blast',()=>{
 const f=runtime(),relative='flashswf/arts/new/Antigravity专用素材/LIBRARY/Antigravity/英雄萨姆4/SBC穿刺铀制炮弹.xml';
 const xml=fs.readFileSync(path.join(ROOT,relative),'utf8'),scripts=[...xml.matchAll(/<script><!\[CDATA\[([\s\S]*?)\]\]><\/script>/g)].map(m=>m[1]);
 equal(scripts.length,2,'two authored action frames');
 // AVM1 timeline scope and display methods are ports; execute the actual CDATA.
 // Bullet-property construction/emission is captured at its existing host boundary.
 const blasts=[];f.r.子弹属性初始化=()=>({});f.r.子弹区域shoot传递=prop=>blasts.push(prop);
 function frame(b,source){
  const globals=new Set(['_root','Math','Number','String','isFinite','undefined']);
  f.c.__timeline=new Proxy(b,{has:(obj,key)=>typeof key==='string'&&!globals.has(key),get:(obj,key)=>key===Symbol.unscopables?undefined:Reflect.get(obj,key)});
  vm.runInContext('(function(){with(this){'+eraseTypes(source)+'}}).call(__timeline);',f.c,{filename:relative+'#action'});
  delete f.c.__timeline;
 }
 const recipe=JSON.parse(fs.readFileSync(path.join(ROOT,'tools/sam4-weapons-assets/assembly.json'),'utf8'));
 const ball=recipe.bullets.cannonball,contour=recipe.sources[ball.source].contour,blastRecipe=ball.explosion;
 const b=f.projectile(3,{斩杀:7,吸血:9,防御粉碎:2,百分比伤害:4});b.stop=()=>{};frame(b,scripts[0]);near(b.sam4BallRadius,(contour[3]-contour[1])*ball.scale/2,'radius derives from current contour and scale, not the area dimensions');
 b.gotoAndPlay=function(label){this.vanishes++;this.lastAnimation=label;if(label==='消失')frame(this,scripts[1]);};
 const originalPower=b.子弹威力;check(f.c.Sam4SbcProjectile.detonate(b),'first terminal claim');
 check(!f.c.Sam4SbcProjectile.detonate(b),'repeat terminal denied');
 equal([blasts.length,b.vanishes,b.removals],[1,1,1],'one disappearance, payload and safe removal');
 const blast=blasts[0];equal([blast.子弹种类,blast.子弹威力,blast.Z轴攻击范围,blast.lockShooterAttributes],[blastRecipe.kind,Math.round((originalPower||blastRecipe.fallbackPower)*blastRecipe.powerMultiplier),blastRecipe.zRange,true],'current authored power/type/Z and shot lock in real XFL');
 equal([blast.斩杀,blast.吸血,blast.防御粉碎,blast.百分比伤害],[7,9,2,4],'authored shot traits survive disappearance');
 check(!blast.__sam4Sbc&&!blast.damageManager&&!blast.sam4PierceLimit,'blast remains ordinary independent payload');
 equal(f.sounds.filter(s=>s.id==='ExplosionHuge01.wav').length,1,'one finite explosion sound');
 f.record();
});

test('SBC 128 concurrent source projectiles have bounded work and complete finite retirement',()=>{
 const f=runtime(),start=performance.now(),bullets=Array.from({length:128},(_,i)=>f.projectile(i%3+1));
 for(let n=0;n<150;n++){
  f.r.server.gameFrameAdvanced=true;f.r.server.gameFrame++;f.r.帧计时器.当前帧数++;
  for(const b of bullets)b.updateMovement(b);
 }
 check(bullets.every(b=>b.vanishes===1&&b.__sam4Sbc.done&&b.__sam4Sbc.seen===null),'every projectile retired once with identity references released');
 check(bullets.every(b=>b.__sam4Sbc.dustCount<=24),'dust bounded per projectile');
 equal(f.sounds.filter(s=>s.id==='ExplosionHuge01.wav').length,128,'one boom per concurrent projectile');
 equal(f.sounds.filter(s=>s.id==='ProjectileFly06_mono.wav').length,0,'rolling no longer emits unstoppable short SFX');
 equal(f.nativeSounds.filter(s=>s.linkage==='Sam4CannonRollLoop').length,128,'one local rolling voice per projectile');
 check(f.nativeSounds.every(s=>!s.playing),'all rolling voices stop on terminal ownership release');
 observations.push({stress:{projectiles:128,renderSteps:150,maxDust:Math.max(...bullets.map(b=>b.__sam4Sbc.dustCount)),elapsedNodeMs:Math.round(performance.now()-start),note:'Node source execution timing only; not AVM1 frame-rate evidence'}});f.record();
});

test('Existing AS2 Sam4SbcCannonTest runs real ShootCore/reload/half-auto with new projectile cases',()=>{
 const f=runtime(),{c,r,rt,load}=f;
 r.watch=function(key,fn){let value=this[key];Object.defineProperty(this,key,{get(){return value;},set(next){value=fn(key,value,next);},configurable:true,enumerable:true});};
 rt.setPackage('org.flashNight.arki.input.IsolatedInputPolicy',{forbidsLegacyDrivers:()=>false});
 load('arki/pause/PauseManager');c.PauseManager.install();
 for(const n of ['FireCadenceState','WeaponAmmoRuntime','ShootCore','ShootInitCore','WeaponSpreadRuntime','BorrowedLongGunShot','LongGunSubWeaponCore','ReloadManager','WeaponFireCore'])load('arki/unit/Action/Shoot/'+n);
 for(const n of ['GunLifecycleBinding','EquipmentFireIntent'])load('arki/unit/UnitComponent/Dressup/EquipmentUtil/'+n);
 load('arki/unit/UnitComponent/Dressup/DressupSubscriber');
 load('arki/unit/UnitComponent/Initializer/EventComponent/FireEventComponent');
 load('arki/bullet/BulletComponent/Type/BulletTypeUtil');
 load('arki/render/WorkerProjectionPolicy');load('arki/render/RayVisualBridge');
 c.ItemUtil={singleContain(){},singleSubmit(){},getTotal(){}};
 c.TargetCacheManager={findHero:()=>r.gameworld[r.控制目标]};
 load('arki/unit/UnitComponent/Dressup/EquipmentUtil/Sam4SbcCannonTest');
 vm.runInContext('Error.prototype.toString=function(){return this.stack;}',c);
 c.Sam4SbcCannonTest.runAllTests();
 const failures=rt.logs.filter(s=>s.includes('[TEST_FAIL]'));
 equal(failures,[],'source-run native suite failure details');
 check(rt.logs.some(s=>/Sam4SbcCannonTest: \d+\/\d+ passed, 0 failed/.test(s)),'native suite source summary exists');
 observations.push({suiteTrace:rt.logs.filter(s=>s.includes('Sam4SbcCannonTest:'))});f.record();
});

if(!process.argv.includes('--candidate-only'))test('Frozen formal/Cfx SBC independent counterexamples reproduce premature vanish and duplicate base hits',()=>{
 const formal=runtime(BASE),b=formal.projectile(2),t=formal.target();formal.settle(b,t);
 equal([100000-t.hp,b.vanishes],[1200,1],'frozen formal alive hit immediately vanishes and lacks impact component');formal.record();
 const old=runtime(BASE);old.rt.load('scripts/类定义/CfxSbcPatch.as');old.c._global.org=old.c.org;
 const shell=old.projectile(1),victim=old.target();
 shell.__cfxSbc={stage:0,done:false,seen:{},hits:0,maxHits:4,shooter:old.shooter,ground:100};
 shell.击中时触发函数=function(){return old.c.CfxSbcPatch.onHit(this);};
 old.settle(shell,victim);old.settle(shell,victim);
 equal([100000-victim.hp,victim.hits,shell.__cfxSbc.hits],[1200,2,1],'old name ledger runs after BQP: repeated contact still pays direct damage twice');
 const newer=old.target();newer._name=victim._name;old.settle(shell,newer);
 equal([newer.hp,shell.__cfxSbc.hits],[99400,1],'old name ledger conflates separate dispatcher incarnation');old.record();
});

const inputs=['data/items/武器_长枪_发射器.xml','data/items/武器_长枪_狙击步枪.xml','tools/sam4-weapons-assets/assembly.json','tools/sam4-weapons-assets/build.py',
 'flashswf/arts/new/Antigravity专用素材/LIBRARY/Antigravity/英雄萨姆4/SBC穿刺铀制炮弹.xml',
 ...['Cannon_Charging_04_Start.wav','Cannon_Charging_04_Loop.wav','Cannon_Charging_04_Peak.wav','Cannon_Projectile_Impact_1.wav','ProjectileFly06_mono.wav','ExplosionHuge01.wav'].map(n=>'sounds/export/武器/'+n)]
 .map(relative=>{const bytes=fs.readFileSync(path.join(ROOT,relative));return {path:relative,bytes:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex')};});
console.log(JSON.stringify({suite:'issue462-sbc',candidateOnly:process.argv.includes('--candidate-only'),runtime:{node:process.version,v8:process.versions.v8},assertions,observations,inputs,sources:[...sourceRows.values()],evidence:'AS2 source execution; no AVM1/CS6/native/render/audio claim'},null,2));

}
if(require.main===module)run();
module.exports={runtime,readSbcItem,FIXED_STAGE_PARAMS,BASE,P,run};
