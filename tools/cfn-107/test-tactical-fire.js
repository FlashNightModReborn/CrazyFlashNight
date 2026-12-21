'use strict';
// Production AS2 method bodies. Display transforms, input transport and inventory
// ports are fixtures; this is deliberately not an AVM1/native timing claim.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),cp=require('node:child_process');
const {env}=require('../fire-cadence/shoot-tests');
const {loadClass}=require('../fire-cadence/timer-source');
const {functionBody,eraseTypes}=require('../cf6-soldier-assets/offline/as2-source');
const ROOT=path.resolve(__dirname,'../..'),BASE='68bc44be588dd42e735ce3a078ad14bdcc0d2a24';
const PREFIX='scripts/类定义/org/flashNight/';
const mutation=process.argv.find(x=>x.startsWith('--mutation='))?.split('=')[1];
const mutations={
 'basis':['TacticalAimController.as','basis.valid !== true','false','invalidated pose basis'],
 'endpoint':['WeaponFireCore.as','if (poseReceipt != null && heldMuzzle !== muzzlePosition) poseReceipt = null;','','special replacement endpoint'],
 'receipt':['WeaponFireCore.as','poseReceipt != null && createdRounds > 0','poseReceipt != null','ordinary emission observer'],
 'ready':['ShootCore.as','man.__gunPoseProbe != null && man.__gunPoseProbe.ready !== true','false','new rigs reject missing readiness'],
 'prepared-generation':['ShootCore.as','preparedPoseToken != null','false','retired prepared placement cannot continue']
};
if(require.main===module && mutation){
 const change=mutations[mutation];assert.ok(change,'known mutation');const read=fs.readFileSync;
 fs.readFileSync=function(file,...args){const value=read.call(fs,file,...args);if(typeof value==='string'&&path.basename(String(file))===change[0]){assert.ok(value.includes(change[1]),'mutation applies');return value.split(change[1]).join(change[2]);}return value;};
}
let checks=0;const cases=[];
const eq=(a,b,label)=>{assert.deepEqual(a,b,label);checks++;},ok=(a,label)=>{assert.ok(a,label);checks++;};
function close(a,b,label){ok(Number.isFinite(a)&&Math.abs(a-b)<1e-8,label+': '+a+' vs '+b);}
function test(name,body){cases.push([name,body]);}
function setup(options={}){
 const e=env(),{c,r}=e;
 c.GunLifecycleBinding={isLive:b=>b.live!==false};c.EquipmentFireIntent={isHeld:()=>true};
 const samples={valid:true,x:500,y:-75,revocations:[],owners:[],targets:[]};
 c.ServerManager={instance:{sampleWorldAim(owner,world,out){samples.owners.push(owner);if(!samples.valid)return false;Object.assign(out,{x:samples.x,y:samples.y,pointerEpoch:5,geometryVersion:2,sequence:4,lastReleaseSequence:samples.lastReleaseSequence,trigger:samples.trigger||0,secondary:samples.secondary||0,turn:samples.turn||0});return true;},revokeWorldAim(owner){samples.revocations.push(owner);}}};
 c.TargetCacheManager.getCachedEnemy=()=>samples.targets;
 for(const [name,folder] of [['StageReturnFlow','arki/scene/'],['UnitUtil','arki/unit/'],['GunRigPolicy','arki/unit/Action/Shoot/'],['GunPoseMath','arki/unit/Action/Shoot/'],['AimPointResolver','arki/unit/Action/Shoot/'],['TacticalAimController','arki/unit/Action/Shoot/']])loadClass(c,path.join(ROOT,PREFIX,folder,name+'.as'),name,['Matrix']);
 c.org.flashNight.arki.unit.Action.Shoot.TacticalAimController=c.TacticalAimController;
 const f=e.fixture(options),{u,m}=f;
 u.兵种="主角-男";r.gameworld[r.控制目标]=u;
 r.gameworld.localToGlobal=()=>{};m.globalToLocal=()=>{};
 const scope={};u.buffManager={getBuffById:()=>scope};u.自瞄特效={索敌距离:1000};u.自瞄中=true;u.方向='右';u._x=0;u._y=0;u.移动射击=true;
 m.__gunPoseToken={};m.__gunAimBasis={valid:true,token:m.__gunPoseToken,item:u.长枪,pivotX:0,pivotY:0,boreOffset:0,bindBoreAngle:0,minAngle:-70,maxAngle:70};
 const feedback=[];m.commitGunPoseShot=(...args)=>feedback.push(args);
 m.子弹属性.子弹速度=30;m.子弹属性2.子弹速度=30;
 f.handlers.get('processShot')[0]=(...args)=>c.FireEventComponent.processShot(...args);
 const original=r.子弹区域shoot传递;const emissions=[];
 r.子弹区域shoot传递=(props,receipt)=>{original(props);emissions.push({...props});if(receipt)receipt.rounds=1;return undefined;};
 const target={_name:'target',_x:500,_y:0,Z轴坐标:80,hp:100,身高:175};r.gameworld.target=target;u.攻击目标='target';
 return Object.assign(e,{f,u,m,samples,scope,target,feedback,emissions,begin(){c.TacticalAimController.begin(u);return u.__tacticalAimSession;}});
}
test('ordinary controlled actors use gun input without a save allowlist, harness or debug flag',()=>{
 for(const kind of ['主角-男','主角-牛仔']){
  for(const slot of ['ordinary','cf7_agent_other','bookrun_new',undefined]){
   const e=setup(),{r,u,c}=e;
   r.savePath=slot;u.兵种=kind;delete r._agentHarnessBridge;
   u.被动技能.战术目镜={启用:true,等级:10};
   eq(c.TacticalAimController.equipped(u),false,'learned only');
   r.快捷技能栏2='战术目镜';e.begin();
   eq(u.__tacticalMouseAim,true);eq(r._agentHarnessActive,undefined);
   eq(c.GunRigPolicy.controls({...u}),false,'actor identity');
   r.gameworld[r.控制目标]={};eq(c.TacticalAimController.samplePoint(u,e.m,'长枪',{}),false);
   eq(u.__tacticalAimSession,null);eq(u.__tacticalMouseAim,undefined);
  }
 }
 const {r,c,u}=setup();
 r._agentHarnessBridge={};r.快捷技能栏1='战术目镜';u.被动技能.战术目镜={启用:true,等级:10};
 for(const kind of ['佣兵','敌人-牛仔',undefined]){
  u.兵种=kind;eq(c.TacticalAimController.equipped(u),false);
 }
 u.兵种='主角-男';u.__gunRigUnavailable=true;eq(c.TacticalAimController.equipped(u),false);
});
test('cowboy notebook equips the active temporary character regardless of origin',()=>{
 const {r,c}=setup();
 const source=fs.readFileSync(path.join(ROOT,PREFIX,'arki/scene/CowboyTestDefinition.as'),'utf8')
  .replace(/^[ \t]*public static function initializeActor\(run:Object\):Void/m,'initializeActor=function(run)');
 c._data=JSON.parse(fs.readFileSync(path.join(ROOT,'data/stages/books/cowboy-test.json'),'utf8'));
 c.org.flashNight.arki.item={BaseItem:{create:(name,value)=>({name,value})}};
 const init=vm.runInContext('('+eraseTypes(functionBody(source,'initializeActor'))+')',c);
 const items={};r.物品栏={装备栏:{add:(k,v)=>items[k]=v},背包:{add:(k,v)=>items[k]=v}};
 r.技能表对象={枪弹专家:{Type:'被动&主动'}};r.savePath='bookrun_107';let rebuild=0;
 r.重建主角被动技能领域=()=>rebuild++;
 const run={bookId:'cowboy-test',slot:r.savePath,originSlot:'ordinary',debug:false,outcome:'active'};
 for(const delta of [{slot:'bookrun_wrong'},{outcome:'done'},{bookId:'other'}]){
  r.主角技能表=[];init({...run,...delta});eq(r.主角技能表.length,0);eq(rebuild,0);
 }
 eq(items.手枪,undefined);eq(items.手枪2,undefined);
 for(const originSlot of [run.originSlot,'cf7_agent_other',undefined]){
  for(const key in items)delete items[key];
  rebuild=0;r.主角技能表=[];r.快捷技能栏2=null;
  init({...run,originSlot});
  eq(items.手枪.name,'牛仔的左轮');eq(items.手枪2.name,'牛仔的左轮');ok(items.手枪!==items.手枪2);
  eq(items[1].name,'马格南手枪弹药');eq(items[1].value,30);
  eq(items.长枪.name,'AK47');eq(items[0].value,5);eq(r.快捷技能栏2,'枪弹专家');
  eq(Array.from(r.主角技能表[0]),['枪弹专家',1,true,'被动&主动',true]);eq(rebuild,1);
 }
});
test('shared auto-aim flag cannot create a scope session or pointer owner',()=>{
 const e=setup();eq(e.c.TacticalAimController.sampleAngle(e.u,e.m,'长枪'),NaN);eq(e.samples.owners.length,0);eq(e.u.__tacticalAimSession,undefined);
});
test('scope begin is explicit and binds current buff reticle and world',()=>{
 const e=setup(),s=e.begin();ok(s);eq(s.scope,e.scope);eq(s.reticle,e.u.自瞄特效);eq(s.world,e.r.gameworld.__stageReturnWorldIdentity);
 close(e.c.TacticalAimController.sampleAngle(e.u,e.m,'长枪'),Math.atan2(-75,500)*180/Math.PI,'continuous automatic pitch');
 eq(e.samples.owners.length,0);eq(e.u.攻击目标,'target');eq(e.u.动作A,false);
});
test('floating prone target and real transformed local coordinate are sampled',()=>{
 const e=setup();e.begin();e.target.浮空高度=30;e.target.状态='倒地';
 e.m.globalToLocal=p=>{p.x=-p.x;p.y=p.y*2;};const out={};
 ok(e.c.TacticalAimController.samplePoint(e.u,e.m,'长枪',out));eq(out.worldY,-65);eq(out.x,-500);eq(out.y,-130);eq(out.worldZ,80);
});
test('manual sky above the floor retains shooter Z without writing target or fire intent',()=>{
 const e=setup();const s=e.begin();e.c.TacticalAimController.setMouseAim(e.u,true);const out={};
 ok(e.c.TacticalAimController.samplePoint(e.u,e.m,'长枪',out));eq(out.source,'mouse-corridor');eq(out.worldZ,0);eq(e.u.攻击目标,'target');eq(e.u.动作A,false);ok(s.pointerOwner);
});
test('hover locks actual target depth and overlapping ties are deterministic',()=>{
 const e=setup();e.begin();e.c.TacticalAimController.setMouseAim(e.u,true);
 const other={...e.target,_name:'aaa',Z轴坐标:-40};e.samples.targets=[e.target,other];const out={};
 ok(e.c.TacticalAimController.samplePoint(e.u,e.m,'长枪',out));eq(out.source,'mouse-target');eq(out.worldZ,-40);eq(e.u.__tacticalAimSession.hoverName,'aaa');eq(e.u.攻击目标,'target');
 e.samples.x+=28;ok(e.c.TacticalAimController.samplePoint(e.u,e.m,'长枪',out));eq(out.source,'mouse-target','center fallback inside 32');
 e.samples.x+=30;ok(e.c.TacticalAimController.samplePoint(e.u,e.m,'长枪',out));eq(out.source,'mouse-corridor');
});
test('invalid pointer falls back to current automatic target, never stale pointer',()=>{
 const e=setup();e.begin();e.c.TacticalAimController.setMouseAim(e.u,true);const out={};e.c.TacticalAimController.samplePoint(e.u,e.m,'长枪',out);
 e.samples.valid=false;e.target._x=230;ok(e.c.TacticalAimController.samplePoint(e.u,e.m,'长枪',out));eq(out.source,'scope-auto');eq(out.worldX,230);eq(e.u.__tacticalAimSession.manualValid,false);
});
test('pause reload running skill ownership and mode change revoke pointer owner',()=>{
 for(const alter of [e=>e.r.暂停=true,e=>e.m.换弹标签=true,e=>e.m.reloadFrameControlActive=true,e=>e.u.状态='长枪跑',e=>e.u.__d12TurretRooted=true,e=>e.u.攻击模式='手枪',e=>{e.u.状态='长枪行走';e.u.移动射击=false;}]){
  const e=setup();const s=e.begin();e.c.TacticalAimController.setMouseAim(e.u,true);const out={};e.c.TacticalAimController.samplePoint(e.u,e.m,'长枪',out);const owner=s.pointerOwner;alter(e);
  eq(e.c.TacticalAimController.samplePoint(e.u,e.m,'长枪',out),false);eq(s.pointerOwner,null);ok(e.samples.revocations.includes(owner));
 }
});
test('expiry death scene replacement reticle replacement and control transfer terminate the scope consumer',()=>{
 for(const alter of [e=>e.u.buffManager.getBuffById=()=>null,e=>e.u.hp=0,e=>e.r.gameworld.__stageReturnWorldIdentity={},e=>e.u.自瞄特效={},e=>e.r.控制目标='other']){
  const e=setup();e.begin();alter(e);eq(e.c.TacticalAimController.samplePoint(e.u,e.m,'长枪',{}),false);eq(e.u.__tacticalAimSession,null);
 }
});
test('same-name replacement and weapon changes receive fresh input owner identity',()=>{
 const e=setup();const s=e.begin();e.c.TacticalAimController.setMouseAim(e.u,true);e.c.TacticalAimController.samplePoint(e.u,e.m,'长枪',{});const first=s.pointerOwner;
 e.m.__gunPoseToken={};e.m.__gunAimBasis.token=e.m.__gunPoseToken;e.c.TacticalAimController.samplePoint(e.u,e.m,'长枪',{});ok(s.pointerOwner!==first);ok(e.samples.revocations.includes(first));const second=s.pointerOwner;
 e.u.长枪={value:{shot:0}};e.m.__gunAimBasis.item=e.u.长枪;e.c.TacticalAimController.samplePoint(e.u,e.m,'长枪',{});ok(s.pointerOwner!==second);
});
test('invalidated pose basis revokes still-fresh manual input for both visual and shot sampling',()=>{
 for(const invalid of [e=>e.m.__gunAimBasis.valid=false,e=>e.m.__gunAimBasis.token={},e=>e.m.__gunAimBasis.item={}]){
  const e=setup(),s=e.begin();e.c.TacticalAimController.setMouseAim(e.u,true);e.c.TacticalAimController.sampleAngle(e.u,e.m,'长枪');const old=s.pointerOwner;ok(old);invalid(e);
  eq(e.c.TacticalAimController.manualShotPoint(e.u,e.m,'长枪'),null);eq(s.pointerOwner,null);ok(e.samples.revocations.includes(old));eq(e.c.TacticalAimController.sampleAngle(e.u,e.m,'长枪'),NaN);
 }
});
test('manual point beyond the posture angle window cannot take ballistic ownership',()=>{
 const e=setup();const s=e.begin();e.c.TacticalAimController.setMouseAim(e.u,true);e.samples.x=20;e.samples.y=-1000;
 eq(e.c.TacticalAimController.manualShotPoint(e.u,e.m,'长枪'),null);eq(s.lastReason,'manual-outside-profile');
});
test('behind/near target does not force direction or grant manual ballistic control',()=>{
 const e=setup();e.begin();e.c.TacticalAimController.setMouseAim(e.u,true);e.samples.x=-300;
 eq(e.c.TacticalAimController.samplePoint(e.u,e.m,'长枪',{}),false);eq(e.u.方向,'右');eq(e.u.__tacticalAimSession.manualValid,false);
});
function passive(options={}){
 const e=setup(options),{u,m,c,r,samples}=e;
 u.自瞄中=false;u.被动技能.战术目镜={启用:true,等级:10};r.快捷技能栏2='战术目镜';
 m.__gunPoseProbe={ready:true};m.prepareStandardShotPose=()=>c.TacticalAimController.sampleAngle(u,m,'长枪');
 e.drive=()=>{m.prepareStandardShotPose();c.TacticalAimController.driveMouse(u,m);};
 e.drive();return e;
}
function subTrial(){
 const e=passive(),{u,c}=e;
 let paid=0,allow=true;
 e.r.玩家信息界面.刷新mp显示=()=>{};
 c.ItemUtil={getTotal:()=>1000-paid,singleContain:()=>({}),singleSubmit:()=>{if(!allow)return false;paid++;return true;}};
 c.SubweaponDataUtil={getSubweaponData:data=>data.subweapon};
 c.UnitActionIntentService={cancelKind(){}};
 c.org.flashNight.arki.skill={SkillFeaturePolicy:{isEnabled:()=>false}};
 loadClass(c,path.join(ROOT,PREFIX,'arki/unit/Action/Shoot/LongGunSubWeaponCore.as'),'LongGunSubWeaponCore');
 c.org.flashNight.arki.unit.Action.Shoot.LongGunSubWeaponCore=c.LongGunSubWeaponCore;
 c.org.flashNight.arki.unit.Action.Shoot.ReloadManager=c.ReloadManager;
 u.mp=1000;
 ok(c.LongGunSubWeaponCore.configureUnit(u,{data:{},weapontype:'突击步枪',
  subweapon:{cd:100,capacity:100,initialLoaded:100,mp:3,velocity:25,split:1,range:50,bullet:'榴弹',
  consumeMode:'onFire',fireCost:1,hitBehavior:{},power:100,impact:1}}));
 return Object.assign(e,{paid:()=>paid,pay:v=>{allow=v;},frames:slot=>e.f.shots.filter(x=>x.slot===slot).map(x=>x.frame)});
}
function shotMovement(e,p) {
 const file=path.join(ROOT,PREFIX,'arki/bullet/BulletComponent/Movement/LinearBulletMovement.as');
 const linear=e.c.LinearBulletMovement || loadClass(e.c,file,'LinearBulletMovement',['LinearBulletMovement']);
 const b={_x:p.shootX,_y:p.shootY,Z轴坐标:p.shootZ};
 const m=linear.create(p.速度X,p.速度Y,p.ZY比例,p.Z偏移,p.__tacticalDepth);
 return {b,m,step:()=>m.updateMovement(b)};
}
test('manual depth never moves aim XY, keeps no sticky victim and uses the airborne hit box',()=>{
 const e=passive(),{u,m,samples:s,r,target:t}=e;
 r.Ymin=-100;r.Ymax=600;
 Object.assign(t,{_x:445,_y:142,Z轴坐标:142,浮空高度:350,aabbCollider:{left:410,right:480,top:-145,bottom:-8}});
 const aim=e.c.TacticalAimController;
 const out={}; s.targets=[t]; s.trigger=1;
 const sample=(x,y,z,source)=>{
  s.x=x;s.y=y;ok(aim.samplePoint(u,m,'长枪',out));
  eq(out.source,source);eq([out.worldX,out.worldY,out.worldZ],[x,y,z]);
 };
 sample(412,-43,142,'mouse-target');
 sample(487,-15,142,'mouse-target');
 sample(497,-15,-15,'mouse-ground');
 sample(466,-141,142,'mouse-target');
 t.aabbCollider.left+=140;t.aabbCollider.right+=140;t._x+=140;
 sample(466,-141,0,'mouse-corridor');
 sample(589,-142,142,'mouse-target');
 const other={...t,_name:'second',Z轴坐标:99,aabbCollider:{left:588,right:595,top:-144,bottom:-140}};
 s.targets=[t,other];sample(590,-142,99,'mouse-target');
 other.hp=0; sample(590,-142,142,'mouse-target');
 t.hp=0;sample(590,-142,0,'mouse-corridor');
 sample(213,218,218,'mouse-ground');sample(213,628,600,'mouse-ground');eq(u.攻击目标,'target');
});
test('real primary shot lands at the pointed floor across depths, independent of muzzle height',()=>{
 for(const [x,y,z] of [[361,167,80],[293,54,120],[510,0,125],[180,190,125]]){
  const e=passive(); e.r.Ymin=0;e.r.Ymax=700;e.u.Z轴坐标=z;
  Object.assign(e.samples,{x,y,trigger:1});e.drive(); eq(e.emissions.length,1);
  const p=e.emissions[0],{step,b}=shotMovement(e,p),a=p.__tacticalDepth;
  ok(a.ground);eq(a.z,y);eq(e.m.子弹属性.__tacticalDepth,undefined);
  for(let i=1;i<Math.ceil(a.frames);i++){
   step();ok(b._y<=b.Z轴坐标,'no premature floor');
   close(b.Z轴坐标,z+(y-z)*i/a.frames,'Z from travel progress');
  }
  step();close(b._x,x,'impact x');close(b.Z轴坐标,y,'impact depth');
  ok(b._y>b.Z轴坐标 && b._y-b.Z轴坐标<0.051);
 }
});
test('horizontal lead and near-level airborne shots cross depth without homing or XY correction',()=>{
 for(const y of [0,0.05,-0.25,1,-45]){
  const e=passive();const s=e.samples;
  Object.assign(e.target,{_x:335,_y:140,Z轴坐标:140,aabbCollider:{left:280,right:350,top:-70,bottom:15}});
  Object.assign(s,{targets:[e.target],x:300,y,trigger:1});e.drive();eq(e.emissions.length,1);
  const p=e.emissions[0];ok(p.__tacticalDepth);eq(p.__tacticalDepth.ground,false);
  const {step,b}=shotMovement(e,p);
  e.target._x=1200;e.target.Z轴坐标=456;s.x=80;s.y=62;
  for(let i=1;i<=12;i++){
   step();close(b._x,p.shootX+i*p.速度X,'unmodified X');
   close(b._y,p.shootY+i*p.速度Y,'unmodified Y');
   close(b.Z轴坐标,140*Math.min(i/p.__tacticalDepth.frames,1),'snapshot depth');
  }
  close(p.速度Y/p.速度X,(y-p.shootY)/(300-p.shootX),'manual angle');
 }
});
test('a depressed muzzle that passes below the foot plane can reach a farther floor point',()=>{
 const e=passive(),{u,m}=e;
 const tip=m.枪.枪.装扮.枪口位置;
 tip._x=1;tip._y=4.23;
 m.__gunAimBasis.maxAngle=90;
 Object.assign(e.samples,{x:27,y:216,trigger:1});e.drive();
 eq(e.emissions.length,1);
 const p=e.emissions[0],{b,step}=shotMovement(e,p);
 ok(p.__tacticalDepth.ground);
 eq([p.shootX,p.shootY],[1,4.23]);
 ok(b.Z轴坐标>=b._y,'muzzle starts above its local ground');
 for(let i=1;i<Math.ceil(p.__tacticalDepth.frames);i++){step();ok(b._y<=b.Z轴坐标,'clear on every earlier step');}
 step();eq(b._x,27);eq(b.Z轴坐标,216);ok(b._y>216);
 eq(m.子弹属性.shootZ,u.Z轴坐标,'shared template restored');
});
test('manual depth is per bullet and never persists on the shared keyboard or scope template',()=>{
 const e=passive();Object.assign(e.samples,{trigger:1,x:375,y:120}); e.drive();
 const p=e.emissions[0];ok(p.__tacticalDepth);
 const first=shotMovement(e,p),second=shotMovement(e,p);first.step();first.step();second.step();
 ok(first.b.Z轴坐标>second.b.Z轴坐标);
 e.samples.trigger=0;e.drive();e.tick(8,{input:e.drive});e.u.动作A=true;e.f.start();
 ok(e.emissions.length>=2);eq(e.emissions.at(-1).__tacticalDepth,undefined);
});

test('secondary world press enters real subweapon payment and cadence without writing K',()=>{
 const e=subTrial(),k=subTrial(),{u,samples}=e;
 samples.secondary=1;e.drive();
 k.u.动作B=true;const fire=()=>k.c.LongGunSubWeaponCore.requestShoot(k.u);fire();
 e.tick(40,{input:e.drive});k.tick(40,{input:fire});
 const times=e.frames('长枪副武器');ok(times.length>1);eq(times,k.frames('长枪副武器'));
 eq(e.paid(),times.length);eq(u.mp,1000-times.length*3);eq(u.长枪.value.subweaponShot,times.length);
 eq(u.长枪.value.shot,0);eq(u.动作A,false);eq(u.动作B,false);
 ok(e.emissions.every(p=>Number.isFinite(p.fixedRotation)&&p.速度Y<0),'right lane follows the pointed muzzle');
 samples.secondary=0;e.drive();e.tick(8,{input:e.drive});eq(e.paid(),times.length);
});
test('chord release leaves the other lane firing and inactive hand has no ammo effect',()=>{
 for(const release of ['trigger','secondary']){
  const e=subTrial();e.samples.trigger=e.samples.secondary=1;e.drive();e.tick(15,{input:e.drive});
  const a=e.frames('长枪').length,b=e.paid();ok(a>1&&b>1);
  e.samples[release]=0;e.drive();e.tick(15,{input:e.drive});
  eq(e.frames('长枪').length>a,release!=='trigger');eq(e.paid()>b,release!=='secondary');
  eq(e.u.长枪.value.subweaponShot,e.paid());
 }
 const e=passive();e.samples.secondary=2;e.drive();eq(e.f.shots.length,0);
});
test('right release, invalid muzzle, loss of admission and failed cost never commit a phantom round',()=>{
 for(const veto of [e=>e.samples.valid=false,e=>e.samples.secondary=0,e=>e.pay(false),e=>e.u.mp=1,
     e=>e.m.枪.枪.装扮.枪口位置._x=600,e=>e.m.换弹标签=true]){
  const e=subTrial();e.samples.secondary=1;veto(e);e.drive();eq(e.paid(),0);eq(e.u.长枪副武器.value.shot,0);eq(e.emissions.length,0);
 }
});
test('walking opposite a live aim strafes only with moving fire and gives way to running',()=>{
 const {c,u,m,samples,drive}=passive();
 const source=fs.readFileSync(path.join(ROOT,'scripts/逻辑/单位函数/单位函数_fs_aka_玩家模板迁移.as'),'utf8')
  .replace('_root.主角函数.行走公共体 = function(', 'walk=function(');
 const walk=vm.runInContext('('+eraseTypes(functionBody(source,'walk'))+')',c);
 c.org.flashNight.arki.scene={StageRunSession:{observeMovementDecision(){}}};
 u.方向改变=dir=>{u.方向=dir;};u.状态改变=state=>{u.状态=state;};
 const moves=[];u.移动=dir=>moves.push(dir);u.左行=true;samples.turn=2;
 drive();walk(u,true);eq(u.方向,'右');eq(u.状态,'长枪行走');eq(u.移动射击倒退,true);
 eq(moves,['左']);eq(u.动作A,false);eq(u.动作B,false);
 u.强制奔跑=true;walk(u,true);eq(u.方向,'左');eq(u.状态,'长枪跑');eq(u.移动射击倒退,false);
 u.状态='长枪站立';u.强制奔跑=false;u.方向='右';drive();
 m.__gunPoseToken={};walk(u,true);eq(u.方向,'左','retired pose cannot steer');
 u.状态='长枪站立';u.方向='右';u.移动射击=false;walk(u,true);eq(u.方向,'左');eq(u.移动射击倒退,false);
});
test('matching keyboard action keeps its trajectory and never double debits under mixed input',()=>{
 const e=subTrial(),{u,samples}=e;
 u.动作A=true;samples.trigger=samples.secondary=1;
 e.drive();e.f.start();
 eq(e.frames('长枪'),[0]);eq(e.frames('长枪副武器'),[0]);eq(e.paid(),1);
 eq(e.emissions.filter(p=>Number.isFinite(p.fixedRotation)).length,1);
 const k=subTrial();k.u.动作B=true;k.samples.trigger=k.samples.secondary=1;
 k.drive();k.c.LongGunSubWeaponCore.requestShoot(k.u);
 eq(k.frames('长枪'),[0]);eq(k.frames('长枪副武器'),[0]);eq(k.paid(),1);
 eq(k.emissions.filter(p=>Number.isFinite(p.fixedRotation)).length,1);
});
test('left hold uses keyboard cadence, paired release, semi lock and no synthetic A',()=>{
 for(const options of [{},{semi:true},{semi:true,gs:true}]){
  const e=passive(options),j=setup(options);
  eq(e.emissions.length,0,'hover never fires');
  e.samples.trigger=1;e.drive();j.f.start();
  e.tick(50,{input:e.drive});j.tick(50,{input:()=>j.f.start()});
  eq(e.f.shots.map(v=>v.frame),j.f.shots.map(v=>v.frame),'identical trigger schedule');
  ok(e.f.shots.length>0,'at least one admitted');
  if(!options.semi||options.gs)ok(e.f.shots.length>2,'hold fires');
  eq(e.u.动作A,false);eq(e.u.长枪.value.shot,e.emissions.length);
  ok(e.emissions.every(p=>Number.isFinite(p.fixedRotation)),'only actual left shots projected');
  const total=e.emissions.length;e.samples.trigger=0;e.tick(12,{input:e.drive});
  eq(e.emissions.length,total,'release clears repeat');
  e.samples.trigger=1;e.drive();eq(e.emissions.length,total+1,'fresh down after release');
  e.samples.valid=false;e.tick(20,{input:e.drive});eq(e.emissions.length,total+1,'HUD leave cancels');
 }
});
test('invalid left never spends ammo and J keeps scope Z even behind the muzzle',()=>{
 const e=passive();e.samples.trigger=1;e.m.枪.枪.装扮.枪口位置._x=90;
 e.samples.x=70;e.samples.y=0;e.drive();eq(e.u.长枪.value.shot,0);
 e.samples.x=-80;e.drive();eq(e.emissions.length,0);
 e.u.自瞄中=true;e.begin();e.target._x=-250;e.target.Z轴坐标=-135;
 e.samples.x=500;e.samples.y=550;e.f.start();
 const p=e.emissions[0];ok(p.速度X<0,'original auto fire still reaches rear target');
 close(p.ZY比例*(-75)+p.Z偏移,-135,'auto depth preserved');eq(p.fixedRotation,undefined);
 eq(e.u.攻击目标,'target');
});
test('unequip, reload, stale owner and replaced book sessions cannot keep a trigger',()=>{
 for(const change of [e=>e.r.快捷技能栏2='',e=>e.u.被动技能.战术目镜.启用=false,e=>e.m.换弹标签=true,
  e=>e.r.gameworld.__stageReturnWorldIdentity={},e=>e.r.控制目标='other',e=>e.r.暂停=true]){
  const e=passive();e.samples.trigger=1;e.drive();eq(e.emissions.length,1);change(e);
  eq(e.c.TacticalAimController.held(e.u),false);
 }
});
test('ordinary emission observer does not treat legacy return or ammo debit as creation success',()=>{
 const e=setup();e.r.子弹区域shoot传递=()=>({fakeLastBullet:true});e.f.start();eq(e.u.长枪.value.shot,1,'legacy debit unchanged');eq(e.feedback.length,0,'no positive creation receipt');
 e.f.release();e.tick(10);e.r.子弹区域shoot传递=(p,receipt)=>{receipt.rounds=2;return undefined;};e.f.start();eq(e.feedback.length,1);eq(e.feedback[0][3],2);
});

function pistol(mode,options={}){
 const dual=mode==='双枪';
 const e=setup({dual,...options}),{m,u,c,r,samples}=e;
 const first=dual?'手枪':mode;
 u.攻击模式=mode;u.状态=mode+'站立';u.自瞄中=false;u.兵种='主角-男';m.__persistentGunMode=mode;
 u.被动技能.战术目镜={启用:true,等级:10};r.快捷技能栏2='战术目镜';
 const basis=(slot,y)=>({valid:true,token:m.__gunPoseToken,item:u[slot],pivotX:0,pivotY:y,
  boreOffset:0,bindBoreAngle:0,minAngle:-70,maxAngle:70,span:50,lengthAlong:15,independent:dual});
 m.__gunPoseProbe={ready:true};m.__gunAimBasis=basis(first,0);
 if(dual)m.__gunAimBasis.second=basis('手枪2',-22);
 m.枪2.枪.装扮.枪口位置={_x:27,_y:-22,_parent:{localToGlobal(){}}};
 m.prepareStandardShotPose=()=>c.TacticalAimController.sampleAngle(u,m,first);
 e.drive=(left=0,right=0)=>{samples.trigger=left;samples.secondary=right;m.prepareStandardShotPose();c.TacticalAimController.driveMouse(u,m);};
 e.drive();
 return e;
}
test('single primary pistol stays on A for either slot and never spends the other magazine',()=>{
 for(const mode of ['手枪','手枪2']){
  const e=pistol(mode);e.samples.y=186;e.drive(0,1);eq(e.emissions.length,0);
  e.drive(1,0);eq(e.u[mode].value.shot,1);eq(e.feedback[0][0],mode);ok(e.emissions[0].__tacticalDepth.ground);
  eq(e.u[mode==='手枪'?'手枪2':'手枪'].value.shot,0);
  e.drive();e.tick(8);eq(e.emissions.length,1);
 }
});
test('dual real A/B dispatch, mixed keyboard input, independent muzzle origins, depth and recoil receipts',()=>{
 for(const [l,r] of [[2,0],[0,2],[1,1],[2,2]]){
  const e=pistol('双枪');e.samples.y=120;e.drive(l,r);
  eq(e.u.手枪.value.shot,+!!l);eq(e.u.手枪2.value.shot,+!!r);
  eq(e.emissions.length,+!!l + +!!r);
  for(let i=0;i<e.feedback.length;i++){
   const [slot,item,token]=e.feedback[i],p=e.emissions[i],sub=slot==='手枪2';
   eq(item,e.u[slot]);eq(token,e.m.__gunPoseToken);ok(p.__tacticalDepth.ground);
   close(p.shootX,sub?27:0,'own muzzle');close(p.shootY,sub?-22:0,'own vertical origin');
   close(p.速度Y/p.速度X,(120-p.shootY)/(500-p.shootX),'gun axis slope');
  }
  eq(e.m.子弹属性2.__tacticalDepth,undefined);eq(e.m.子弹属性.__tacticalDepth,undefined);
  e.drive();e.tick(12);eq(e.emissions.length,+!!l + +!!r);
 }
 for(const key of [0,1]){
  const e=pistol('双枪');e.f.start(key);e.drive(1,1);
  eq(e.u.手枪.value.shot,1);eq(e.u.手枪2.value.shot,1);
  eq(e.emissions[0].__tacticalDepth,undefined);ok(e.emissions[1].__tacticalDepth);
 }
});
test('releasing either trigger keeps opposite cadence, switching hands revokes both, no stale shot after skill',()=>{
 for(const sub of [true,false]){
  const e=pistol('双枪');e.drive(1,1);e.drive(+!sub,+sub);e.tick(18);
  ok(e.u[sub?'手枪2':'手枪'].value.shot>2);eq(e.u[sub?'手枪':'手枪2'].value.shot,1);
  e.u.状态='技能';e.drive(1,1);const n=e.emissions.length;e.tick(15);eq(e.emissions.length,n);
  eq(e.u.__tacticalAimSession.pointerOwner,null);
 }
 for(const slot of ['手枪','手枪2']){
  const e=pistol('双枪');e.u[slot]={value:{shot:0}};e.drive(1,1);
  eq(e.emissions.length,0);eq(e.u.__tacticalAimSession.pointerOwner,null);
 }
});
function installCombos(e,passive){
 const {r,c,u,m}=e,base=path.join(ROOT,'scripts/逻辑/单位函数');
 const source=fs.readFileSync(path.join(base,'单位函数_雾人_手枪搓招指令.as'),'utf8');
 const names=['手枪搓招枪类型','手枪搓招发射器允许','_手枪按后','_手枪后键有效','_手枪后键采样','_手枪是否移动中','_手枪前冲奔跑修饰','_手枪方向命中','_手枪后向朝向回正','手枪搓招单持允许','手枪搓招模式允许','手枪搓招已学习','手枪搓招检查','手枪搓招发数上限','手枪搓招弹丸免费',
  '手枪搓招标签跳转','__job_挂载手枪搓招容器','释放手枪搓招方向守卫'];
 const fn=r.技能函数={被动技能启用:s=>s.启用};
 for(const n of [...names,'_按前']){
  const text=n==='_按前'?fs.readFileSync(path.join(base,'单位函数_黑猫_技能搓招指令.as'),'utf8'):source;
  const code=text.replace('_root.技能函数.'+n+' = function(', 'inputHook=function(');
  fn[n]=vm.runInContext('('+eraseTypes(functionBody(code,'inputHook'))+')',c);
 }
 fn.手枪搓招表=vm.runInContext(source.match(/_root\.技能函数\.手枪搓招表\s*=\s*(\[[\s\S]+?\]);/)[1],c);
 r.帧计时器.当前帧数=14;r.帧计时器.readBattleDoorAttackRun=()=>null;
 r.GameInput={passiveActive:passive,getActorPress:()=>12,isInputAdmitted:()=>true,isCurrentActor:()=>true};
 r.getItemData=()=>({weapontype:'手枪'});
 u.手枪属性.power=u.手枪2属性.power=100;u.__comboBPressConsumed=7;
 for(const row of fn.手枪搓招表)u.被动技能[row.技能]={启用:true,等级:1};
 const actions=[],route=fn.手枪搓招标签跳转;
 const input=r.GameInput;
 Object.assign(input,{getKeyboardEpoch:()=>10,cancelSerial:3,configInc:2,
  isInputCurrent:(epoch,cancel,config)=>epoch===10&&cancel===input.cancelSerial&&config===input.configInc});
 // Keep the real command, container choice, input identity checks and direction guard.
 // The router and the Flash attach are the two test ports.
 const state={recovered:0,attached:null};
 const unit=c.org.flashNight.arki.unit;
 unit.UnitComponent=unit.UnitComponent||{};
 unit.UnitComponent.Routing={
  RoutingIntent:{LABEL_CONTAINER:'容器',suppressOldManUnload(){},
   triggerStateTransitionJob(actor,key,label,job){eq(key,'技能');eq(label,'容器');if(state.beforeAttach)state.beforeAttach();job(actor);}},
  RoutingLifecycle:{ensureTempY(){},buildPublicContainerInit(){return {};},handleFloat(){},bindEndCleanup(){},recoverMissingSkillContainer(){state.recovered++;}},
  ContainerSpec:{KIND_PISTOL_SKILL:7},ContainerAttachAction:{STATUS_OK:1,
   attach(actor,kind,name){eq(actor,u);eq(kind,7);actions.push(name);return {status:1,man:state.attached={}};}}
 };
 u.__cf7InputIdentity={};u.dispatcher=null;
 fn.手枪搓招标签跳转=(_,name)=>{actions.push(name);return true;};
 state.useRouter=()=>{fn.手枪搓招标签跳转=route;};
 return {check:()=>fn.手枪搓招检查(u),actions,state};
}
test('an explicit idle revocation rearms K once, a missing sample never repeats K',()=>{
 for(const mode of ['手枪','手枪2'])for(const passive of [true,false]){
  const e=pistol(mode),{u,samples}=e,{check,actions}=installCombos(e,passive);
  samples.secondary=1;eq(check(),2);
  samples.valid=false;eq(check(),0);
  samples.valid=true;eq(check(),0);
  samples.valid=false;eq(check(),0);
  samples.lastReleaseSequence=10;samples.valid=true;
  eq(check(),2);eq(check(),0);eq(actions,['换弹打击','换弹打击']);
  ok(!u.动作B);eq(u.__comboBPressConsumed,7);eq(e.emissions.length,0);
 }
});
test('six pistol commands on both single grips use the production table, one press, untouched keyboard serial',()=>{
 for(const mode of ['手枪','手枪2'])for(const passive of [false,true])for(const face of ['左','右']){
  for(const [name,dir,shift] of [['后跳射击',-1,true],['多重打击',1,true],['后射',-1,false],['瞬踢追射',1,false],['后撩上射',2,false],['换弹打击',0,false]]){
   const e=pistol(mode),{u,samples}=e,{check,actions}=installCombos(e,passive);
   u.方向=face;u.按住奔跑键=shift;u.上行=dir===2;
   u.左行=dir===(face==='左'?1:-1);u.右行=dir===(face==='左'?-1:1);
   samples.secondary=1;eq(check(),2);eq(check(),0);eq(actions,[name]);
   eq(u.__comboBPressConsumed,7);ok(!u.动作B);eq(e.emissions.length,0);
   samples.secondary=0;eq(check(),0);u.动作B=true;samples.secondary=1;
   eq(check(),2);eq(check(),0);eq(actions,[name,name]);
   if(passive)eq(u.__comboBPressConsumed,12);
  }
 }
});
test('mid-reload six pistol commands on both single grips use the production table, one press, untouched keyboard serial',()=>{
 for(const mode of ['手枪','手枪2'])for(const passive of [false,true])for(const face of ['左','右']){
  for(const [name,dir,shift] of [['后跳射击',-1,true],['多重打击',1,true],['后射',-1,false],['瞬踢追射',1,false],['后撩上射',2,false],['换弹打击',0,false]]){
   const e=pistol(mode),{u,samples}=e,{check,actions}=installCombos(e,passive);
   e.m.换弹标签=true;e.m.__gunPoseProbe.ready=false;e.m.__gunAimBasis.valid=false;
   e.m.__reloadDriver={active:()=>true};
   u.方向=face;u.按住奔跑键=shift;u.上行=dir===2;
   u.左行=dir===(face==='左'?1:-1);u.右行=dir===(face==='左'?-1:1);
   samples.secondary=1;eq(check(),2);eq(check(),0);eq(actions,[name]);
   eq(u.__comboBPressConsumed,7);ok(!u.动作B);eq(e.emissions.length,0);
   samples.secondary=0;eq(check(),0);u.动作B=true;samples.secondary=1;
   eq(check(),2);eq(check(),0);eq(actions,[name,name]);
   if(passive)eq(u.__comboBPressConsumed,12);
  }
 }
});
test('mouse B enters the selected single-hand skill container and returns direction ownership on unload',()=>{
 for(const mode of ['手枪','手枪2'])for(const passive of [false,true]){
  for(const [name,dir,shift] of [['后跳射击',-1,true],['多重打击',1,true],['后射',-1,false],['瞬踢追射',1,false],['后撩上射',2,false],['换弹打击',0,false]]){
   const e=pistol(mode),{u,samples}=e,{check,actions,state}=installCombos(e,passive);state.useRouter();
   u.方向='右';u.左行=dir===-1;u.右行=dir===1;u.上行=dir===2;u.按住奔跑键=shift;
   samples.secondary=2;eq(check(),2);eq(actions,[name+(mode==='手枪2'?'2':'')]);
   eq(u.__手枪搓招启用枪1,mode==='手枪');eq(u.__手枪搓招启用枪2,mode==='手枪2');
   eq(u.__comboBPressConsumed,7);eq(u.__手枪搓招输入,undefined);ok(u.锁定方向);
   const facing=u.方向;u.方向=facing==='左'?'右':'左';state.attached.onUnload();
   eq(u.方向,facing);ok(!u.锁定方向);eq(u.__手枪搓招方向守卫,undefined);
  }
 }
});
test('late weapon, actor and input changes abort the queued mouse skill without consuming keyboard B',()=>{
 for(const mode of ['手枪','手枪2'])for(const invalidate of [
  e=>{e.u[mode]={};},e=>{e.u.__cf7InputIdentity={};},e=>{e.r.GameInput.cancelSerial++;},e=>{e.r.GameInput.configInc++;}
 ]){
  const e=pistol(mode),{check,actions,state}=installCombos(e,true);state.useRouter();
  e.samples.secondary=1;state.beforeAttach=()=>invalidate(e);
  eq(check(),2);eq(actions,[]);eq(state.recovered,1);eq(e.u.__手枪搓招输入,undefined);eq(e.u.__comboBPressConsumed,7);
 }
});
test('native running pistol man only lends B to the combo, never authorizes firing without a ready gun',()=>{
 for(const mode of ['手枪','手枪2']){
  const e=pistol(mode),{check,actions}=installCombos(e,true),{c,u,samples}=e;
  c.TacticalAimController.suspend(u);u.状态=mode+'跑';u.man={};u.右行=true;u.按住奔跑键=true;
  samples.trigger=samples.secondary=1;eq(check(),2);eq(check(),0);
  eq(actions,['多重打击']);eq(c.TacticalAimController.held(u,false),false);eq(e.emissions.length,0);
  const old=u.__tacticalAimSession.pointerOwner;e.r.暂停=true;eq(check(),0);
  eq(u.__tacticalAimSession.pointerOwner,null);ok(samples.revocations.includes(old));
 }
});
test('unlearned, special guns, launchers, dual, stale input and skill guards cannot bypass combo rules',()=>{
 for(const [mode,block] of [['双枪',()=>{}],['手枪',e=>e.u.被动技能.换弹打击.启用=false],
  ['手枪',e=>e.r.getItemData=()=>({weapontype:'特殊'})],['手枪2',e=>e.r.getItemData=()=>({weapontype:'发射器'})],
  ['手枪',e=>e.r.GameInput.isInputAdmitted=()=>false],['手枪',e=>e.u.__手枪搓招方向守卫={}],
  ['手枪',e=>e.samples.valid=false],['手枪2',e=>e.m.换弹标签=true]]){
  const e=pistol(mode),{check,actions}=installCombos(e,true);block(e);e.samples.secondary=1;
  eq(check(),0);eq(actions,[]);eq(e.emissions.length,0);eq(e.u.__comboBPressConsumed,7);
 }
});

test('free round and independent same-frame hands use real slot receipts',()=>{
 const e=setup({dual:true});e.c.WeaponAmmoRuntime.consume=()=>{};e.f.start(0);e.f.start(1);
 eq(e.feedback.map(x=>x[0]),['手枪','手枪2']);eq(e.u.手枪.value.shot,0);eq(e.u.手枪2.value.shot,0);ok(e.m.__gunPoseToken.手枪!==e.m.__gunPoseToken.手枪2);
});
test('old pose generation or item replacement during dispatch cannot animate a replacement',()=>{
 for(const alter of [e=>e.m.__gunPoseToken={},e=>e.u.长枪={value:{shot:0}}]){
  const e=setup();e.u.dispatcher.subscribe('processShot',()=>alter(e));e.f.start();eq(e.feedback.length,0);
 }
});
test('special prepare/commit receipt keeps actual charge and zero-generation rejection',()=>{
 for(const count of [0,3]){
  const e=setup();let committed=0;const prepared={rounds:0,perRound:true};
  e.u.__gunShotBindings.长枪={item:e.u.长枪,live:true,ref:{},prepareShot:()=>prepared,commitShot:()=>committed++};
  e.r.子弹区域shoot传递=(p,receipt)=>{receipt.rounds=count;};e.f.start();
  eq(e.u.长枪.value.shot,count);eq(committed,count?1:0);eq(e.feedback.length,count?1:0);
 }
});
test('special replacement endpoint retains its receipt without generic held-gun recoil',()=>{
 const e=setup();e.begin();e.c.TacticalAimController.setMouseAim(e.u,true);e.samples.x=900;
 let committed=0;const endpoint={_x:500,_y:0,_parent:{localToGlobal(){}}};
 e.u.__gunShotBindings.长枪={item:e.u.长枪,live:true,ref:{},prepareShot:()=>({rounds:0,muzzle:endpoint}),commitShot:()=>committed++};
 e.f.start();eq(e.feedback.length,0);eq(committed,1);eq(e.u.长枪.value.shot,1);eq(e.emissions[0].fixedRotation,undefined);eq(e.samples.owners.length,0);
});
test('new rigs reject missing readiness before debit while old templates remain compatible',()=>{
 const e=setup();e.m.__gunPoseProbe={ready:false};e.f.start();eq(e.emissions.length,0);eq(e.u.长枪.value.shot,0);eq(e.feedback.length,0);
 e.m.__gunPoseProbe.ready=true;e.f.release();e.tick(10);e.f.start();eq(e.feedback.length,1);
});
test('retired prepared placement cannot continue after callback fallback or same-path rebinding',()=>{
 for(const entry of ['standard','context'])for(const phase of ['event','prepare'])for(const change of ['retired','rebound','new-man']){
  const e=setup();e.m.__gunPoseProbe={ready:true};
  const replace=()=>{
   delete e.m.__gunPoseProbe; // Do not depend on a deleted MovieClip tombstone.
   if(change==='retired')e.m.__gunPoseToken.retired=true;
   else if(change==='rebound')e.m.__gunPoseToken={};
   else e.u.man={...e.m,__gunPoseToken:{}};
  };
  if(phase==='event')e.u.dispatcher.subscribe('长枪射击',replace);
  else e.m.prepareStandardShotPose=replace;
  if(entry==='standard')e.f.start();
  else {
   e.u.动作A=true;
   const ctx=e.c.ShootCore.createDefaultShootContext(e.u,e.m,e.c.ShootCore.primaryParams);
   e.c.ShootCore.continuousShootAs(e.u,ctx,75,true);
  }
  eq(e.emissions.length,0,entry+'/'+phase+'/'+change+' no emission');
  eq(e.u.长枪.value.shot,0,'no debit across retired prepare');
  eq(e.feedback.length,0,'no recoil across retired prepare');
 }
});
test('manual projection samples current muzzle and removes temporary aim fields after dispatch',()=>{
 const e=setup();e.begin();e.c.TacticalAimController.setMouseAim(e.u,true);e.samples.x=400;e.samples.y=-200;e.m.枪.枪.装扮.枪口位置._x=25;e.f.start();
 const p=e.emissions[0];close(p.速度X,30,'primary-axis speed');close(p.速度Y,-16,'muzzle-relative vertical speed');close(p.ZY比例,0,'same corridor');close(p.Z偏移,0,'same depth');ok(Number.isFinite(p.fixedRotation));
 for(const k of ['速度X','速度Y','ZY比例','Z偏移','fixedRotation','__tacticalProjection'])eq(e.m.子弹属性[k],undefined,'ephemeral '+k);
 eq(e.u.攻击目标,'target');eq(e.feedback.length,1);
});
test('same-point, near-tip and reversed manual shots keep keyboard trajectory without reacquiring rear target',()=>{
 for(const delta of [-20,0,0.02,1,200]){
  const e=setup(),s=e.begin();e.c.TacticalAimController.setMouseAim(e.u,true);
  const tip=e.m.枪.枪.装扮.枪口位置;tip._x=50;
  e.samples.x=e.target._x=50+delta;e.samples.y=0;e.target._y=75;
  e.f.start();eq(e.emissions.length,1);eq(e.feedback.length,1);
  const p=e.emissions[0];
  if(delta<1){
   eq(p.fixedRotation,undefined);eq(p.速度X,undefined);eq(s.projectionCount,0);eq(s.lastReason,'manual-behind-muzzle');
  }else{eq(p.速度X,30);eq(p.fixedRotation,0);eq(s.projectionCount,1);}
 }
});
test('scope auto freezes both grenades and vertical machine gun depth and releases the reusable gun template',()=>{
 for(const type of ['榴弹','小榴弹','纵向机枪联弹-加强普通子弹','纵向机枪联弹-次级穿刺子弹'])for(const dz of [0,40,-40]){
  const e=setup(),p=e.m.子弹属性;
  p.子弹种类=type;e.u.Z轴坐标=300;e.target.Z轴坐标=300+dz;e.target._y=300+dz;
  e.f.start();eq(e.emissions.length,1);
  const first=e.emissions[0],a=first.__tacticalDepth;
  ok(a);eq(a.ground,false);eq(a.z,300+dz);eq(a.originalZ,300);
  close(a.frames*a.step,dz,'progress over dominant axis');
  eq(p.__tacticalDepth,undefined);eq(p.__tacticalProjection,undefined);eq(p.速度X,undefined);
  e.target.Z轴坐标+=100;eq(a.z,300+dz,'no target retained');
  e.u.自瞄中=false;e.f.release();e.tick(10);e.f.start();
  eq(e.emissions.length,2);eq(e.emissions[1].__tacticalDepth,undefined);
 }
 for(const type of ['普通子弹','火箭弹','fm92刺弹炮弹','爆炎手里剑','纵向联弹-次级穿刺子弹','横向机枪联弹-加强普通子弹']){
  const e=setup();e.m.子弹属性.子弹种类=type;e.f.start();
  eq(e.emissions[0].__tacticalDepth,undefined);ok(Number.isFinite(e.emissions[0].速度X));
 }
});
test('scope selected area drives reticle, pose and shot without caching a same-frame replacement',()=>{
 const e=setup(),{u,m,c,r,target}=e,s=e.begin(),a=c.TacticalAimController,tip=u.自瞄特效;
 const p=m.子弹属性;Object.assign(p,{子弹种类:'纵向机枪联弹-次级穿刺子弹',shootX:0,shootY:200,shootZ:194,子弹速度:50});
 Object.assign(target,{_x:90,_y:420,Z轴坐标:420,浮空高度:45});
 let reads=0,rect={xMin:110,xMax:140,yMin:315,yMax:364};
 target.area={getRect(w){eq(w,r.gameworld);reads++;return rect;}};
 target.aabbCollider={left:-300,right:-260,top:-100,bottom:5};
 ok(s.placeScopeReticle(u,tip,target));eq([tip._x,tip._y],[114,319]);
 const pose={};ok(a.samplePoint(u,m,'长枪',pose));eq([pose.worldX,pose.worldY,pose.worldZ],[114,319,420]);
 c.WeaponFireCore.applyAimingLogic(u,'长枪',p,null);
 const snap=p.__tacticalDepth;eq([snap.originalZ,snap.z,snap.scopeGun,p.shootZ],[194,420,true,194]);
 close(snap.frames*p.速度X,114,'actual X');close(snap.frames*p.速度Y,119,'actual Y');eq(reads,3);
 rect={xMin:90,xMax:150,yMin:300,yMax:410};
 ok(a.samplePoint(u,m,'长枪',pose));eq([pose.worldX,pose.worldY],[90,300],'keep exact edge');
 const other={...target,_x:200,_y:350,Z轴坐标:350,area:{getRect(){return {xMin:216,xMax:220,yMin:310,yMax:318};}}};
 r.gameworld.target=other;ok(a.samplePoint(u,m,'长枪',pose));eq([pose.worldX,pose.worldY],[217,312]);
 eq(snap.z,420);other.hp=0;eq(a.samplePoint(u,m,'长枪',pose),false);
 a.end(u);eq(s.placeScopeReticle(u,tip,target),false);
});
test('geometry fallback, horizontal Z freeze and safe muzzle direction are independent',()=>{
 const e=setup(),{u,c,target}=e,s=e.begin(),a=c.TacticalAimController;
 let box={xMin:130,xMax:170,yMin:196,yMax:270};
 Object.assign(target,{_x:150,_y:270,Z轴坐标:270,area:{getRect(){return box;}}});
 const p={子弹种类:'普通子弹',shootX:0,shootY:200,shootZ:300,子弹速度:50,Z轴攻击范围:25};
 const fire=()=>c.WeaponFireCore.applyAimingLogic(u,'长枪',p,null);
 fire();eq(s.lockPoint.worldY,200);eq(p.ZY比例,6);eq(p.__tacticalDepth,undefined);
 p.shootZ=280;fire();eq(p.速度Y,0);eq(p.ZY比例,0);
 box={xMin:-60,xMax:-20,yMin:150,yMax:270};fire();eq(p.速度X,50);
 for(const bad of [{},{xMin:0,xMax:0,yMin:0,yMax:1},{xMin:0,xMax:Infinity,yMin:0,yMax:1}]){
  box=bad;const q=a.scopePoint(u,target,p);eq([q.adjusted,q.worldX,q.worldY],[false,150,195]);
 }
 box={xMin:170,xMax:190,yMin:100,yMax:200};target.中心高度=NaN;
 const q=a.scopePoint(u,target,p);eq([q.adjusted,q.worldX,q.worldY],[true,180,150]);
 target.Z轴坐标=NaN;eq(a.scopePoint(u,target,p),null);
});
test('scope independent opt-outs leave manual aim and special emitters alone',()=>{
 const e=setup(),{u,m,c,target}=e,s=e.begin(),a=c.TacticalAimController;
 const p=m.子弹属性;Object.assign(p,{子弹种类:'纵向机枪联弹-加强普通子弹',shootX:0,shootY:200,shootZ:194});
 let reads=0;Object.assign(target,{_x:90,_y:420,Z轴坐标:420,area:{getRect(){reads++;return {xMin:110,xMax:140,yMin:315,yMax:364};}}});
 const fire=()=>c.WeaponFireCore.applyAimingLogic(u,'长枪',p,null);
 s.constrainPoint=false;fire();eq(p.__tacticalDepth.scopeGun,true);eq(reads,0);
 s.clipLowMuzzle=false;s.constrainPoint=true;fire();eq(reads,1);eq(p.__tacticalDepth.scopeGun,undefined);
 for(const kind of ['榴弹','小榴弹','纵向联弹-普通子弹','横向机枪联弹-普通子弹','追踪弹','火箭弹']){
  p.子弹种类=kind;fire();eq(reads,1);eq(p.__tacticalDepth?.scopeGun,undefined);
 }
 p.子弹种类='普通子弹';a.setMouseAim(u,true);
 const out={};ok(a.samplePoint(u,m,'长枪',out));eq(out.source,'mouse-corridor');eq(reads,1);
 e.samples.valid=false;eq(a.manualShotPoint(u,m,'长枪'),null);eq(reads,1,'manual probe skips discarded auto point');
 u.buffManager.getBuffById=()=>({});eq(a.scopePoint(u,target,p),null);eq(reads,1);
});
test('active scope turns only on an admitted keyboard rifle shot, keeping cadence and reads',()=>{
 for(const dir of [1,-1])for(const kind of ['普通子弹','纵向机枪联弹-加强普通子弹','纵向机枪联弹-次级穿刺子弹']){
  const {u,m,f,c,r,begin,target,samples,emissions,tick}=setup({interval:150});
  let turns=0,reads=0;
  u.方向=dir>0?'右':'左';u.被动技能.战术目镜={启用:true,等级:10};r.快捷技能栏2='战术目镜';
  u.方向改变=d=>{turns++;u.方向=d;};
  m.globalToLocal=p=>{p.x*=u.方向==='左'?-1:1;};
  Object.assign(target,{_x:-dir*380,dispatcher:{},area:{getRect(){reads++;return {xMin:target._x-18,xMax:target._x+18,yMin:-145,yMax:0};}}});
  Object.assign(m.子弹属性,{子弹种类:kind,子弹速度:50});
  const s=begin(),a=c.TacticalAimController;samples.turn=2;
  m.__gunPoseProbe={ready:true};
  m.prepareStandardShotPose=()=>{ok(Number.isFinite(a.sampleAngle(u,m,'长枪')));ok(s.point.x>0);};
  a.sampleAngle(u,m,'长枪');eq(turns,0,'no idle turn');reads=0;
  f.start();eq([turns,reads,emissions.length,u.长枪.value.shot],[1,2,1,1]);
  eq(Math.sign(emissions[0].速度X),-dir);eq(s.turnToken,null);
  tick(5);eq(turns,1);target._x=dir*380;tick(5);eq(turns,2);
  eq(emissions.length,3);eq(u.长枪.value.shot,3);eq(Math.sign(emissions[2].速度X),dir);
  eq(u.攻击目标,'target');eq(reads,6,'one pose and one shot per actual firing');
 }
});
test('scope facing respects deadband and protected controls and aborts a stale turn before debit',()=>{
 for(const cause of ['near','locked','air','borrow','authored','fixed','staleTarget','staleToken','dead','expired','released']){
  const {u,m,f,c,r,begin,target,emissions}=setup();let calls=0;
  const s=begin(),a=c.TacticalAimController;
  target._x=cause==='near'?-8:-350;target.dispatcher={};
  m.子弹属性.子弹种类='普通子弹';m.__gunPoseProbe={ready:true};
  if(cause==='locked')u.锁定方向=true;
  if(cause==='air')u.飞行浮空=true;
  if(cause==='authored')m.子弹属性.固定枪口方向=true;
  if(cause==='fixed')m.子弹属性.fixedRotation=0;
  if(cause==='borrow')u.__borrowedLongGunShot={};
  u.方向改变=d=>{
   u.方向=d;calls++;
   if(cause==='staleTarget')r.gameworld.target={...target,dispatcher:{}};
   if(cause==='staleToken')m.__gunPoseToken={};
   if(cause==='dead')target.hp=0;
   if(cause==='expired')u.buffManager.getBuffById=()=>null;
   if(cause==='released')u.动作A=false;
  };
  m.prepareStandardShotPose=()=>a.sampleAngle(u,m,'长枪');
  if(cause==='borrow'){
   s.turnToken=m.__gunPoseToken;u.动作A=true;m.prepareStandardShotPose();eq(calls,0);continue;
  }
  f.start();eq(s.turnToken,null);
  if(['staleTarget','staleToken','dead','expired','released'].includes(cause)){
   eq([calls,emissions.length,u.长枪.value.shot],[1,0,0],cause);
  }else eq(calls,0,cause);
 }
});
test('authored fixed barrel bypasses scope and never consumes manual pointer',()=>{
 const e=setup();e.begin();e.c.TacticalAimController.setMouseAim(e.u,true);const p={固定枪口方向:true,速度X:5,速度Y:6,ZY比例:7,Z偏移:8,fixedRotation:123};
 e.c.WeaponFireCore.applyAimingLogic(e.u,'长枪',p);eq(p.fixedRotation,123);eq(p.速度X,undefined);eq(e.samples.owners.length,0);
});
test('current projection equals frozen automatic formula for all finite nondegenerate outputs',()=>{
 const e=setup(),file=PREFIX+'arki/unit/Action/Shoot/WeaponFireCore.as';
 const original=cp.execFileSync('git',['show',BASE+':'+file],{cwd:ROOT,encoding:'utf8'}).replace(/(?:public|private)\s+(?:static\s+)?function\s+(\w+)\s*\(/g,(_,name)=>'\n'+name+'=function(');
 vm.runInContext('frozenAiming='+eraseTypes(functionBody(original,'applyAimingLogic')),e.c);
 e.c.resetAimingProperties=e.c.WeaponFireCore.resetAimingProperties;
 for(const dx of [-1200,-50,-0.001,0,0.001,50,1200])for(const dy of [-900,-1,-0.99,0,0.99,1,900])for(const speed of [-50,-1,0,1,20,50]){
  if(dx===0&&dy===0)continue;
  const a={shootX:60,shootY:-43,shootZ:100,子弹速度:speed},b={...a};e.target._x=a.shootX+dx;e.target._y=a.shootY+dy+75;e.target.Z轴坐标=-40;
  e.c.frozenAiming(e.u,'长枪',a);
  if(!Number.isFinite(a.速度X)||!Number.isFinite(a.速度Y)){eq(e.c.WeaponFireCore.projectAimPoint(b,e.target._x,e.target._y-75,-40),false);continue;}
  ok(e.c.WeaponFireCore.projectAimPoint(b,e.target._x,e.target._y-75,-40));
  for(const key of ['速度X','速度Y','ZY比例','Z偏移'])close(a[key],b[key],key);
 }
});
test('zero projected distance rejects 0/0; vertical and shallow-Y depth stay bounded',()=>{
 const e=setup(),p={shootX:10,shootY:-50,shootZ:20,子弹速度:30};
 eq(e.c.WeaponFireCore.projectAimPoint(p,10,-50,80),false);
 ok(e.c.WeaponFireCore.projectAimPoint(p,10,50,80));eq(p.速度X,0);eq(p.速度Y,30);close(-50*p.ZY比例+p.Z偏移,20,'birth Z');close(50*p.ZY比例+p.Z偏移,80,'target Z');
 ok(e.c.WeaponFireCore.projectAimPoint(p,500,-49.9,80));eq(p.ZY比例,0);eq(p.Z偏移,20);
 for(const bad of [NaN,Infinity,-Infinity])eq(e.c.WeaponFireCore.projectAimPoint(p,bad,10,20),false);
});
test('real BulletFactory creation loop counts early partial success even when last instance fails',()=>{
 const e=setup(),file=PREFIX+'arki/bullet/Factory/BulletFactory.as';
 const raw=fs.readFileSync(path.join(ROOT,file),'utf8').replace(/(?:public|private)\s+(?:static\s+)?function\s+(\w+)\s*\(/g,(_,name)=>'\n'+name+'=function(');
 const body=functionBody(raw,'createBullet').replace(/#include\s+"\.\.\/macros\/FLAG_CHAIN.as"/,fs.readFileSync(path.join(ROOT,'scripts/macros/FLAG_CHAIN.as'),'utf8'));
 vm.runInContext('sourceFactory='+eraseTypes(body),e.c);
 for(const combined of [false,true])for(const amount of [1,3,12]){
  let calls=0;e.c.createBulletInstance=()=>{calls++;return calls===1?{}:null;};const receipt={rounds:0};
  e.c.sourceFactory({flags:combined?2:0,霰弹值:amount},{},0,receipt);eq(calls,combined?1:amount);eq(receipt.rounds,combined?amount:1);
 }
});
if(require.main===module){
let failures=0;for(const [name,body] of cases){try{body();console.log('PASS '+name);}catch(error){failures++;console.error('FAIL '+name+'\n'+error.stack);}}
let negativeControls=0;
if(!failures&&!mutation)for(const [name,change] of Object.entries(mutations)){
 const result=cp.spawnSync(process.execPath,[__filename,'--mutation='+name],{cwd:ROOT,encoding:'utf8'});
 if(result.status!==0&&(result.stdout+result.stderr).includes('FAIL '+change[3])){negativeControls++;console.log('PASS negative control '+name);}
 else {failures++;console.error('FAIL mutation did not trigger intended assertion: '+name+'\n'+result.stdout+'\n'+result.stderr);}
}
console.log(JSON.stringify({suite:'cfn107-tactical-fire-production-source',cases:cases.length,passed:cases.length-failures,failed:failures,assertions:checks,negativeControls,evidence:'AS2 method bodies with isolated display/transport ports; native CS6/FP20 not executed'}));
if(failures)process.exitCode=1;

}
module.exports={setup,pistol};
