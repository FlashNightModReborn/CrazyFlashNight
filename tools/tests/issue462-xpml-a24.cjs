'use strict';
// Production-source regressions. MovieClip transforms/watch and inventory are
// explicit host ports; controller, wheel, event bus, pause and damage are source.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const cp=require('node:child_process');
const {ROOT,createRuntime}=require('../issue462/as2-runtime.cjs');
const BASE='2cfc5a737b7247e07d3fb9bcf817cb05bb4a8d95';
const P='scripts/类定义/org/flashNight/';
const observations=[];
let assertions=0;
function check(value,label){assert.ok(value,label);assertions++;}
function equal(actual,expected,label){assert.deepEqual(actual,expected,label);assertions++;}
function flashClip(parent,name){
  const clip={_parent:parent,_name:name,_x:0,_y:0,_xscale:100,_yscale:100,_rotation:0,_currentframe:1,_totalframes:3,_visible:true,_alpha:100,_depth:0};
  if(parent)parent[name]=clip;
  clip.getNextHighestDepth=function(){return ++this._depth;};
  clip.createEmptyMovieClip=function(n,depth){const c=flashClip(this,n);c.depth=depth;return c;};
  clip.removeMovieClip=function(){if(this._parent&&this._parent[this._name]===this)delete this._parent[this._name];this._parent=undefined;};
  clip.localToGlobal=function(p){for(let c=this;c;c=c._parent){const x=p.x*c._xscale/100,y=p.y*c._yscale/100,a=c._rotation*Math.PI/180;p.x=x*Math.cos(a)-y*Math.sin(a)+c._x;p.y=x*Math.sin(a)+y*Math.cos(a)+c._y;}};
  clip.globalToLocal=function(p){const nodes=[];for(let c=this;c;c=c._parent)nodes.push(c);for(const c of nodes.reverse()){const x=p.x-c._x,y=p.y-c._y,a=-c._rotation*Math.PI/180;p.x=(x*Math.cos(a)-y*Math.sin(a))*100/c._xscale;p.y=(x*Math.sin(a)+y*Math.cos(a))*100/c._yscale;}};
  clip.gotoAndStop=function(f){this._currentframe=f;};
  clip.gotoAndPlay=function(f){this.lastAnimation=f;if(f==='消失')this._currentframe=3;};
  for(const m of ['beginFill','moveTo','lineTo','endFill','clear'])clip[m]=function(){this.drawCalls=(this.drawCalls||0)+1;};
  return clip;
}
function fixture(sourceRef,transformSource){
  const rt=createRuntime({sourceRef,transformSource}),c=rt.context,r=c._root;
  Object.assign(r,flashClip(null,'_root'));
  r.暂停=false;r.存档系统={dirtyMark:false};r.服务器={};r.主动战技函数={长枪:{existing:{}}};r.帧计时器.帧率=30;
  r.gameworld=flashClip(r,'gameworld');r.GameInput={};
  r.watch=function(key,fn){let v=this[key];Object.defineProperty(this,key,{get(){return v;},set(n){v=fn(key,v,n);},configurable:true,enumerable:true});};
  rt.setPackage('org.flashNight.arki.input.IsolatedInputPolicy',{forbidsLegacyDrivers:()=>false});
  const load=(p)=>rt.load(P+p+'.as');
  load('naki/DataStructures/Dictionary');load('neur/Event/EventBus');load('neur/Event/EventDispatcher');
  load('neur/ScheduleTimer/CooldownWheel');load('neur/ScheduleTimer/EnhancedCooldownWheel');
  load('arki/pause/PauseManager');c.PauseManager.install();
  load('arki/scene/StageReturnFlow');load('arki/unit/Action/Regeneration/ResourceNumber');
  load('arki/unit/Action/Shoot/WeaponAmmoRuntime');load('arki/unit/Action/Shoot/ShootCore');load('arki/unit/Action/Shoot/ShootInitCore');
  load('arki/skill/SkillResourceService');
  for(const f of ['GunLifecycleBinding','EquipmentFireIntent','MuzzleWorldShoot','Sam4Xpml21Controller'])load('arki/unit/UnitComponent/Dressup/EquipmentUtil/'+f);
  let packs=0,submissions=0,submitAllowed=true,serial=0;
  const shots=[],targets=[],rawTasks=[];
  c.ItemUtil={singleContain:()=>packs>0?{}:null,singleSubmit:(n,q,context)=>{submissions++;equal([n,q,context.source,context.reason],['火箭弹弹药',1,'weapon_cost','sam4_xpml21_salvo'],'inventory authority arguments');if(!submitAllowed||packs<1)return false;packs--;r.存档系统.dirtyMark=true;return true;}};
  r.对象浅拷贝=o=>Object.assign({},o);
  r.子弹区域shoot传递=(prop,receipt)=>{shots.push({frame:r.server.gameFrame,raw:r.帧计时器.当前帧数,prop});if(receipt)receipt.rounds++;return prop;};
  r.帧计时器.获取敌人缓存=()=>targets;
  const wheel=c.EnhancedCooldownWheel.I(),bus=c.EventBus.getInstance();
  r.帧计时器.添加单次任务=function(fn,ms,...args){rawTasks.push({due:r.帧计时器.当前帧数+Math.ceil(ms/wheel.每帧毫秒),fn,args});return rawTasks.length;};
  function tick(count=1){for(let i=0;i<count;i++){r.帧计时器.当前帧数++;r.server.gameFrameAdvanced=!r.暂停;if(r.server.gameFrameAdvanced)r.server.gameFrame++;bus.publish0('frameUpdate');const due=rawTasks.filter(t=>t.due<=r.帧计时器.当前帧数);for(const t of due){rawTasks.splice(rawTasks.indexOf(t),1);t.fn(...t.args);}}}
  function actor(cap=5,remaining=5,{hero=true,guided=true,binding=true}={}){
    const u=flashClip(r.gameworld,'actor'+(++serial));u.hp=100;u.mp=50;u.攻击模式='长枪';u.长枪={name:'XPML21测试',value:{shot:cap-remaining}};u.长枪属性={clipname:'火箭弹弹药',overload:{}};u.长枪弹匣容量=cap;u.Z轴坐标=100;u.version=1;u.dispatcher=new c.EventDispatcher();u.主动战技={长枪:{名字:'制导火箭',消耗mp:7}};
    u.man=flashClip(u,'man');u.man.子弹属性={子弹种类:'萨姆地狱火箭弹',子弹威力:100,子弹速度:40,霰弹值:1,声音:'Rocket.wav',发射效果:'火箭枪火'};
    u.长枪_引用=flashClip(u,'gun');u.长枪_引用.动画=flashClip(u.长枪_引用,'动画');u.长枪_引用.枪口位置=flashClip(u.长枪_引用,'枪口位置');u.长枪_引用.枪口位置._x=12;
    const ref={自机:u,装备类型:'长枪',版本号:1,inputItem:u.长枪,标签名:'xpml',inputPressFloor:0,生命周期函数列表:[]};if(binding)c.GunLifecycleBinding.begin(ref);
    c.Sam4Xpml21Controller.init(ref,{guidedUpgrade:guided,targetRange:900});r.控制目标=hero?u._name:'otherHero';return {u,ref};
  }
  function enemy(x){const e=flashClip(r.gameworld,'enemy'+(++serial));e.hp=100;e._x=x;e.dispatcher=new c.EventDispatcher();return e;}
  c.Sam4Xpml21Controller.installSkill(r);
  return {rt,c,r,wheel,bus,shots,targets,rawTasks,tick,actor,enemy,fire:u=>r.主动战技函数.长枪.制导火箭.释放(u),setInventory:(n,allow=true)=>{packs=n;submitAllowed=allow;submissions=0;},getInventory:()=>({packs,submissions}),load};
}
function test(name,fn){fn();observations.push({test:name,status:'pass'});console.log('PASS '+name);}
function assertNativeSourceReplay(f,name){
 const trace=f.rt.logs.find(s=>s.startsWith('--- '+name+':'));
 check(trace&&trace.includes(', 0 failed ---')&&!f.rt.logs.some(s=>s.includes('[TEST_FAIL]')),name+' source assertions pass');
 observations.push({sourceSuite:name,trace,nativeExecuted:false});
}
function runXpml(){
 test('XPML production descriptor + fractional effective-frame cadence + snapshot/muzzle/target',()=>{
  const f=fixture(),{c,r,shots,tick,actor,enemy,targets,bus,wheel}=f,{u,ref}=actor();
  const e1=enemy(100),e2=enemy(200);targets.push(e2,e1,e1);u.man.子弹属性.flags=123;u.man.子弹属性.pierceLimit=9;
  check(f.fire(u),'registered skill release');equal(shots.map(s=>s.frame),[0],'first shot immediate');check(!f.fire(u),'same cast cannot double charge');
  u.man.子弹属性.子弹威力=999;u.man.子弹属性.声音='changed';u.长枪_引用.枪口位置._x=31;tick(3);equal(shots.length,1,'not early');
  const a=c.PauseManager.lease(true,'menu'),b=c.PauseManager.lease(true,'dialog');tick(200);c.PauseManager.releaseLease(a);tick(30);equal(shots.length,1,'nested claim still blocks');c.PauseManager.releaseLease(b);tick();bus.publish0('frameUpdate');equal(shots.length,2,'one resumed shot');
  e2.dispatcher=new c.EventDispatcher();tick(11);equal(shots.map(s=>s.frame),[0,4,8,11,15],'120ms cumulative rounding');
  equal(shots.map(s=>s.prop.子弹威力),[100,100,100,100,100],'release template snapshot');equal(shots.map(s=>s.prop.shootX),[12,31,31,31,31],'per-shot current muzzle');
  check(shots.every(s=>s.prop.声音==='Rocket.wav'&&s.prop.发射效果==='火箭枪火'),'each projectile retains per-shot sound and muzzle');
  check(shots.every(s=>s.prop.角度偏移>=-4&&s.prop.角度偏移<=4&&s.prop.flags===undefined&&s.prop.pierceLimit===undefined),'jitter and new type flags');
  check(shots[0].prop.sam4BoundTarget===e1&&shots[1].prop.sam4BoundTarget===e2&&shots[3].prop.sam4BoundTarget===null,'round robin with incarnation rejection');
  equal([u.mp,u.长枪.value.shot,wheel.getActiveTaskCount(),ref.salvoInProgress],[43,5,0,false],'one transaction and complete cleanup');
  equal(u.dispatcher._subCount,0,'unit listeners retired');equal(bus.listeners.SceneChanged?.count||0,0,'world listener retired');
 });
 test('XPML standard movement pose hook and mid-dispatch pause preserve authority',()=>{
  const f=fixture(),{u}=f.actor();const poses=[];u.man.prepareStandardShotPose=label=>{poses.push(label);u.长枪_引用.枪口位置._x=20+poses.length;};u.man.gotoAndPlay=()=>{throw Error('legacy pose must not override rig');};
  check(f.fire(u),'rig release');equal(f.shots[0].prop.shootX,21,'pose precedes muzzle sampling');f.tick(3);
  const scope={};let claim;const pause=()=>{claim=f.c.PauseManager.lease(true,'mid-frame');f.bus.unsubscribe('frameUpdate',pause,scope);};f.bus.subscribe('frameUpdate',pause,scope);
  f.tick();equal(f.shots.length,1,'claim acquired after server sample still blocks delayed emit');f.tick(20);f.c.PauseManager.releaseLease(claim);f.tick();equal(f.shots.length,2,'resume emits one pending shot');f.tick(20);equal(poses,['射击','射击','射击','射击','射击'],'each shot uses standard rig hook without forced idle');
 });
 test('XPML inventory/MP/mercenary/capacity contracts',()=>{
  for(const [cap,remaining,bag,hero,allow,count,left,sub] of [[5,5,1,true,true,5,0,0],[5,2,1,true,true,5,2,1],[5,0,1,true,true,5,0,1],[5,3,0,true,true,3,0,0],[5,0,0,true,true,0,0,0],[5,1,0,false,true,5,1,0],[3,3,0,true,true,3,0,0],[8,7,0,true,true,5,2,0],[5,2,1,true,false,0,2,1]]){
   const f=fixture(),{u}=f.actor(cap,remaining,{hero});f.setInventory(bag,allow);equal(f.fire(u),count>0,'accepted inventory case');f.tick(20);equal([f.shots.length,u.长枪.value.shot,u.mp,f.getInventory().submissions],[count,cap-left,count?43:50,sub],'exact economy contract');
  }
  for(const mp of [0,6,NaN,Infinity,'50']){const f=fixture(),{u}=f.actor();u.mp=mp;check(!f.fire(u),'invalid or insufficient MP denied');equal([u.长枪.value.shot,f.shots.length,f.wheel.getActiveTaskCount()],[0,0,0],'MP denial no effects');}
 });
 test('XPML cancellation matrix and stale callback/scene identity',()=>{
  const mutations=[['death event',(f,u)=>u.dispatcher.publish0('death')],['unload event',(f,u)=>u.dispatcher.publish0('unload')],['scene event',(f,u)=>{f.r.暂停=true;f.bus.publish0('SceneChanged');}],['death state',(f,u)=>u.hp=0],['weapon switch',(f,u)=>u.攻击模式='手枪'],['same-name equipment replacement',(f,u)=>u.长枪={name:u.长枪.name,value:{shot:0}}],['dispatcher replacement',(f,u)=>u.dispatcher=new f.c.EventDispatcher()],['body reload',(f,u)=>u.man.换弹标签=true],['presentation',(f,u)=>u.__cf6VehicleOwner={}],['stage hold',(f,u)=>f.r.gameworld.__stageIntroExecutionHeld=true],['world token replacement',(f,u)=>f.r.gameworld.__stageReturnWorldIdentity={}],['world actor replacement',(f,u)=>f.r.gameworld[u._name]={}]];
  for(const [name,mutate] of mutations){const f=fixture(),{u,ref}=f.actor();check(f.fire(u),name+' release');mutate(f,u);if(f.r.暂停){equal(f.wheel.getActiveTaskCount(),0,'pause-time scene cancellation');f.r.暂停=false;}f.tick(20);equal([f.shots.length,u.mp,ref.salvoInProgress,f.wheel.getActiveTaskCount()],[1,43,false,0],name+' cancels without replay/refund');}
  const f=fixture(),{u,ref}=f.actor();f.fire(u);const task=f.wheel.activeTasks[ref.salvo.task],stale=task.trigger;f.c.Sam4Xpml21Controller.dispose(ref);u.长枪.value.shot=0;
  const newer={自机:u,装备类型:'长枪',版本号:u.version,inputItem:u.长枪,标签名:'replacement',生命周期函数列表:[]};f.c.GunLifecycleBinding.begin(newer);f.c.Sam4Xpml21Controller.init(newer,{guidedUpgrade:true});check(f.fire(u),'new instance release');stale();equal(f.shots.length,2,'stale task inert against new binding');f.tick(20);equal(f.shots.length,6,'new instance completes independently');
 });
 test('XPML scheduler rejection/throw and post-commit fault retirement',()=>{
  for(const fn of [()=>null,()=>{throw Error('registration fault');}]){const f=fixture(),{u,ref}=f.actor();f.wheel.addGameFrameTask=fn;check(!f.fire(u),'task failure denied');equal([u.mp,u.长枪.value.shot,ref.salvoInProgress,f.shots.length],[50,0,false,0],'failure before first effect');equal(u.dispatcher._subCount,0,'failure listeners removed');}
  const f=fixture(),{u,ref}=f.actor();const sender=f.r.子弹区域shoot传递;f.fire(u);f.r.子弹区域shoot传递=()=>{throw Error('creation fault');};f.tick(20);equal([u.mp,u.长枪.value.shot,ref.salvoInProgress,f.wheel.getActiveTaskCount()],[43,5,false,0],'committed fault cleans and does not refund');f.r.子弹区域shoot传递=sender;
 });
 test('XPML two units, repeated frame and large jump have no global lock/no flood',()=>{
  const f=fixture(),a=f.actor(),b=f.actor(5,5,{hero:false});check(f.fire(a.u)&&f.fire(b.u),'two units coexist');equal(f.wheel.getActiveTaskCount(),2,'one task per equipment');f.r.server.gameFrame=132;f.r.server.gameFrameAdvanced=true;f.bus.publish0('frameUpdate');equal(f.shots.length,4,'each cast emits at most one after jump');f.bus.publish0('frameUpdate');equal(f.shots.length,4,'same frame idempotent');f.tick(20);equal(f.shots.length,10,'both finish without catchup burst');
 });
 test('Sam4Weapons native TestLoader suite source replay (not native execution)',()=>{
  const f=fixture();
  // WeaponSkillInputService reads CombatLoad before attempting the real release.
  f.load('arki/unit/UnitUtil'); f.load('arki/unit/CombatLoad');
  // Explicit HUD lookup port; the input, intent, cooldown and skill methods are real source.
  f.c.TargetCacheManager={findHero:()=>f.r.gameworld[f.r.控制目标]};
  for(const p of ['arki/unit/Action/Huofeng/HuofengRules','arki/unit/Action/Huofeng/HuofengInput',
    'arki/unit/Action/Input/UnitActionIntentService','arki/unit/Action/Skill/ContextControlService',
    'arki/unit/Action/Skill/ManualCooldownService','arki/unit/Action/Skill/WeaponSkillInputService',
    'arki/bullet/BulletComponent/Movement/Util/SearchForTargetCallbacks','arki/bullet/BulletComponent/Movement/Util/TrackTargetCallbacks',
    'arki/unit/UnitComponent/Dressup/EquipmentUtil/Sam4PierceDetonate','arki/unit/UnitComponent/Dressup/EquipmentUtil/Sam4WeaponsTest'])f.load(p);
  f.c.Sam4WeaponsTest.runAllTests();assertNativeSourceReplay(f,'Sam4WeaponsTest');
 });
}
function baselineCounterexamples(){
 const f=fixture(BASE),{u}=f.actor();f.fire(u);u.man.子弹属性.子弹威力=999;f.r.暂停=true;f.tick(30);f.r.暂停=false;f.tick(6);
 const frames=f.shots.map(s=>s.frame),power=f.shots.map(s=>s.prop.子弹威力);
 check(new Set(frames).size<frames.length,'baseline resume has same-frame burst');check(power.slice(1).every(v=>v===999),'baseline mutable template counterexample');
 const g=fixture(BASE),a=g.actor();g.fire(a.u);a.u.攻击模式='手枪';g.tick(20);equal(g.shots.length,5,'baseline weapon switch does not cancel');
 observations.push({test:'frozen baseline negative controls',status:'counterexamples reproduced',baseline:BASE,pausedResumeFrames:frames,mutableTemplatePower:power,shotsAfterSwitch:g.shots.length});console.log('PASS frozen baseline negative controls');
}
function oldPatchCounterexamples(){
 test('CfxSalvo independent source counterproof: one captured shot, double pose, exception poisons sender',()=>{
  const f=fixture(BASE),{c,r,rt}=f;let flushes=0; c.SharedObject={getLocal:()=>({data:{},flush(){flushes++;}})};
  rt.load('scripts/类定义/CfxSalvoPatch.as');const {u}=f.actor();let poses=0;u.man.gotoAndPlay=()=>poses++;u.man.prepareStandardShotPose=()=>poses++;
  const patch=c.CfxSalvoPatch;patch.rewrite(r.主动战技函数.长枪.制导火箭);check(f.fire(u),'old wrapper around already-sequential formal source');f.tick(20);
  equal([f.shots.length,poses,patch.busy],[5,6,false],'q=1 capture cannot own formal delayed shots and repeats first pose');check(patch.diagLog.includes('q=1 notIntercepted')&&flushes>0,'old wrapper diagnostic proves capture mismatch');
  const broken={释放:()=>{throw Error('release failure');}};patch.rewrite(broken);const original=r.子弹区域shoot传递;assert.throws(()=>broken.释放(u),/release failure/);check(r.子弹区域shoot传递!==original,'exception leaves global sender swapped in old patch');
 });
 test('CfxA24 independent floor conflicts with deliberate zero; official source retains explicit values',()=>{
  const f=fixture(BASE),{c,rt}=f;f.load('arki/unit/UnitComponent/Dressup/EquipmentUtil/Sam4PierceDetonate');rt.load('scripts/类定义/CfxA24Patch.as');c._global.org=c.org;check(c.CfxA24Patch.tryInstall(),'old floor installed for counterproof only');
  const a={子弹种类:'毁灭者穿刺榴弹',斩杀:0,sam4PierceLimit:6,sam4TimeoutMs:0};const sbc={子弹种类:'SBC穿刺铀制炮弹',斩杀:5,sam4PierceLimit:6,sam4TimeoutMs:0};
  c.Sam4PierceDetonate.bindFlight(a);c.Sam4PierceDetonate.bindFlight(sbc);equal([a.斩杀,sbc.斩杀],[8,5],'old floor overrides explicit0 yet leaves SBC5');
 });
}
function itemData(relative,name,xml){
 const text=xml===undefined?fs.readFileSync(path.join(ROOT,relative),'utf8'):xml;
 const item=[...text.matchAll(/<item\b[^>]*>[\s\S]*?<\/item>/g)].map(m=>m[0]).find(m=>m.includes('<name>'+name+'</name>'));
 assert.ok(item,'real XML item '+name);const data=/<data>([\s\S]*?)<\/data>/.exec(item)[1],out={};
 for(const m of data.matchAll(/<([A-Za-z_][\w-]*)>([^<>]*)<\/\1>/g))out[m[1]]=/^-?\d+(?:\.\d+)?$/.test(m[2].trim())?Number(m[2]):m[2];
 return out;
}
function runA24(transformSource){
 test('A24 current XML and 30 authored variants -> three slots -> once-only inheritance and execute',()=>{
  const f=fixture(undefined,transformSource),{c,load}=f;
  load('arki/component/Damage/CritResolver');load('arki/unit/UnitComponent/Aggro/SilenceStrategyFactory');
  load('arki/unit/UnitComponent/Initializer/DressupInitializer');load('arki/bullet/BulletComponent/Init/BulletInitializer');load('arki/item/equipment/PropertyOperators');
  for(const x of ['BaseDamageHandle','DamageResult','ExecuteDamageHandle'])load('arki/component/Damage/'+x);
  const a24Path='data/items/武器_长枪_狙击步枪.xml',a24Xml=fs.readFileSync(path.join(ROOT,a24Path),'utf8');
  const a24=itemData(a24Path,'A-24 毁灭者',a24Xml);
  const sbc=itemData('data/items/武器_长枪_发射器.xml','SBC 大炮');
  check(Number.isFinite(a24.slay)&&a24.slay>=0,'current authored A24 slay is a nonnegative input, not a historical 8 lock');
  const mods=fs.readFileSync(path.join(ROOT,'data/items/equipment_mods/高等材料_枪械专用.xml'),'utf8');
  const km=[...mods.matchAll(/<mod>[\s\S]*?<\/mod>/g)].map(m=>m[0]).find(m=>m.includes('<name>KM型消声器</name>'));
  const slay=Number(/<merge>[\s\S]*?<slay>(\d+)<\/slay>/.exec(km)[1]);
  check(Number.isFinite(slay)&&slay>=0,'KM merge input comes from current mod XML');
  const handler=c.ExecuteDamageHandle.getInstance(),rows=[];
  function settle(bullet,remaining){
   const shield={capacity:50,calls:0,getStrength(){return 0;},getCapacity(){return this.capacity;},consumeCapacity(n){this.calls++;this.capacity-=n;return n;}};
   const target={hp:remaining+20,hp满血值:1000,损伤值:20,shield},result=new c.DamageResult();
   handler.handleBulletDamage(bullet,null,target,null,result);
   return {target,result,shield};
  }
  function verify(data,slot,plugin,label){
   const original=JSON.stringify(data),calculated={...data};
   if(plugin)c.PropertyOperators.merge(calculated,{slay});
   const weaponSlay=plugin?Math.max(data.slay,slay):data.slay;
   equal(calculated.slay,weaponSlay,label+' independent max rule (not addition)');
   const actor={基础斩杀:2,斩杀:99};
   for(const other of ['长枪','手枪','手枪2'])c.DressupInitializer.updateProperty(actor,other,{slay:31});
   c.DressupInitializer.updateProperty(actor,slot,calculated);
   const bullet={子弹种类:data.bullet,子弹威力:100};
   c.ShootInitCore.projectWeaponTraits(bullet,actor,slot,calculated,{},true);
   c.BulletInitializer.inheritShooterAttributes(bullet,actor);c.BulletInitializer.inheritShooterAttributes(bullet,actor);
   const expected=2+weaponSlay;
   equal([actor[slot+'斩杀'],bullet.斩杀],[weaponSlay,expected],label+' exact source slot + base once; generic99/other31 ignored');
   const explicit={子弹威力:100};c.ShootInitCore.projectWeaponTraits(explicit,actor,slot,calculated,{斩杀:0},true);c.BulletInitializer.inheritShooterAttributes(explicit,actor);
   equal(explicit.斩杀,0,label+' explicit caller0 survives even with plugin');
   equal(settle(explicit,1).target.hp,21,label+' explicit0 never executes');
   const edge=1000*expected/100;
   equal(settle(bullet,edge).target.hp,edge+20,label+' exact threshold does not execute');
   equal(settle(bullet,edge+1).target.hp,edge+21,label+' above threshold does not execute');
   const below=settle(bullet,edge-1);
   equal([below.target.hp,below.target.损伤值,below.shield.capacity,below.shield.calls],[0,edge+69,0,1],label+' below threshold spends shield once');
   const damage=below.target.损伤值;handler.handleBulletDamage(bullet,null,below.target,null,below.result);
   equal([below.target.损伤值,below.shield.calls],[damage,1],label+' repeated execute handler does not repay capacity or remaining HP');
   const borrowed={};c.ShootInitCore.projectWeaponTraits(borrowed,actor,slot,calculated,{},false);c.BulletInitializer.inheritShooterAttributes(borrowed,{斩杀:0});
   equal(borrowed.斩杀,expected,label+' borrowed slot projection uses the same authored input');
   equal(JSON.stringify(data),original,label+' authored source is immutable');
   rows.push({xmlSlay:data.slay,slot,plugin,weaponSlay,projectedSlay:bullet.斩杀});
  }
  const item=[...a24Xml.matchAll(/<item\b[^>]*>[\s\S]*?<\/item>/g)].map(m=>m[0]).find(m=>m.includes('<name>A-24 毁灭者</name>'));
  equal((item.match(/<slay>[^<]*<\/slay>/g)||[]).length,1,'one authored slay input in this item');
  for(const value of [0,3,5,8,12]){
   const variant=a24Xml.replace(item,item.replace(/<slay>[^<]*<\/slay>/,'<slay>'+value+'</slay>'));
   const data=itemData(a24Path,'A-24 毁灭者',variant);
   equal(data.slay,value,'XML variant parses the supplied author value');
   for(const slot of ['长枪','手枪','手枪2'])for(const plugin of [false,true])verify(data,slot,plugin,'XML'+value+'/'+slot+'/KM'+plugin);
  }
  equal(rows.length,30,'all 5 x 3 x 2 variants executed');
  const variants=rows.slice();
  for(const slot of ['长枪','手枪','手枪2'])for(const plugin of [false,true])verify(a24,slot,plugin,'current XML/'+slot+'/KM'+plugin);
  const actor={基础斩杀:2,斩杀:99};
  for(const [slot,data] of [['手枪2',sbc],['手枪',{slay:0}]]){
   c.DressupInitializer.updateProperty(actor,slot,data);const other={};c.ShootInitCore.projectWeaponTraits(other,actor,slot,data,{},true);c.BulletInitializer.inheritShooterAttributes(other,actor);
   equal(other.斩杀,2+(Number(data.slay)||0),'non-target '+slot+' keeps its own source; no A24 floor');
  }
  const zero={基础斩杀:0,斩杀:99};c.DressupInitializer.updateProperty(zero,'长枪',{slay:0});const shot={};c.ShootInitCore.projectWeaponTraits(shot,zero,'长枪',{slay:0},{},true);c.BulletInitializer.inheritShooterAttributes(shot,zero);
  equal(shot.斩杀,0,'authored XML0 with zero base stays0 without plugin');
  observations.push({authorVariants:variants,currentXml:{slay:a24.slay,kmSlay:slay},oracle:'independent max(plugin,weapon) + nonweapon base; explicit override0; strict HP threshold and single shield consumption'});
 });
 test('A24 execute strict threshold, shield power, MISS and chain-hit authority',()=>{
  const f=fixture(),{c,load}=f;for(const x of ['BaseDamageHandle','DamageResult','CritResolver','ExecuteDamageHandle'])load('arki/component/Damage/'+x);
  const handler=c.ExecuteDamageHandle.getInstance();
  function hit(remaining,{slay=8,power=100,strength=0,capacity=0,status='',miss=0,scatter=0,nil=false}={}){
   const shield={capacity,strength,consumed:0,getStrength(){return this.strength;},getCapacity(){return this.capacity;},consumeCapacity(n){this.consumed+=n;this.capacity-=n;return n;}};
   const target={hp:remaining+20,hp满血值:1000,损伤值:20,shield};const result=nil?c.DamageResult.NULL:new c.DamageResult();
   if(!nil){result.dodgeStatus=status;result.scatterModelEnabled=scatter>0;result.actualScatterUsed=scatter||1;result.scatterMissCount=miss;}
   handler.handleBulletDamage({斩杀:slay,子弹威力:power,暴击:()=>100},null,target,null,result);return {target,result,shield};
  }
  equal(hit(80).target.hp,100,'exact8 percent does not execute');equal(hit(81).target.hp,101,'above8 percent does not execute');equal(hit(79).target.hp,0,'below8 percent executes');
  const shielded=hit(79,{power:101,strength:100,capacity:50});equal([shielded.target.hp,shielded.target.损伤值,shielded.shield.consumed],[0,149,50],'shield consumed once plus remaining HP');
  equal(hit(79,{power:100,strength:100}).target.hp,99,'equal shield strength blocks');equal(hit(79,{power:99,strength:100}).target.hp,99,'critical multiplier cannot bypass raw-power shield gate');
  for(const opts of [{status:'MISS'},{status:'躲闪'},{scatter:3,miss:3},{nil:true},{slay:0}])equal(hit(1,opts).target.hp,21,'no actual hit/explicitzero cannot execute');
  equal(hit(79,{scatter:3,miss:2}).target.hp,0,'at least one chain segment hit can execute');equal(hit(79,{slay:5}).target.hp,99,'SBC5 negative boundary remains distinct');
 });
 test('A24 native TestLoader suite source replay (not native execution)',()=>{
  const f=fixture();for(const p of ['arki/item/equipment/PropertyOperators','arki/component/Damage/BaseDamageHandle','arki/component/Damage/DamageResult','arki/component/Damage/CritResolver','arki/component/Damage/ExecuteDamageHandle','arki/bullet/BulletComponent/Init/BulletInitializer','arki/unit/UnitComponent/Dressup/EquipmentUtil/Sam4A24Test'])f.load(p);
  f.c.Sam4A24Test.runAllTests();assertNativeSourceReplay(f,'Sam4A24Test');
 });
}
function run(){runXpml();runA24();if(!process.argv.includes('--candidate-only')){baselineCounterexamples();oldPatchCounterexamples();}console.log(JSON.stringify({suite:'issue462-xpml-a24',assertions,observations},null,2));}
if(require.main===module)run();
module.exports={fixture,flashClip,itemData,check,equal,test,assertNativeSourceReplay,observations,BASE,P,runXpml,runA24,baselineCounterexamples,getAssertions:()=>assertions};
