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
if(mutation){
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
 c.ServerManager={instance:{sampleWorldAim(owner,world,out){samples.owners.push(owner);if(!samples.valid)return false;Object.assign(out,{x:samples.x,y:samples.y,pointerEpoch:5,geometryVersion:2,sequence:4,trigger:samples.trigger||0});return true;},revokeWorldAim(owner){samples.revocations.push(owner);}}};
 c.TargetCacheManager.getCachedEnemy=()=>samples.targets;
 for(const [name,folder] of [['StageReturnFlow','arki/scene/'],['UnitUtil','arki/unit/'],['GunPoseMath','arki/unit/Action/Shoot/'],['TacticalAimController','arki/unit/Action/Shoot/']])loadClass(c,path.join(ROOT,PREFIX,folder,name+'.as'),name,['Matrix']);
 c.org.flashNight.arki.unit.Action.Shoot.TacticalAimController=c.TacticalAimController;
 const f=e.fixture(options),{u,m}=f;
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
test('review mode is restricted to the selected hero and exact slots, without control grants',()=>{
 const e=setup(),{r,u,c}=e;
 const service=fs.readFileSync(path.join(ROOT,PREFIX,'neur/Server/AgentHarnessService.as'),'utf8');
 const source=service.replace(/^[ \t]*public static function gunPoseTrial\(hero:Object\):Number/m,'gunPoseTrial=function(hero)');
 const fn=vm.runInContext('('+eraseTypes(functionBody(source,'gunPoseTrial'))+')',c);
 u.被动技能.战术目镜={启用:true,等级:10};r.快捷技能栏2='战术目镜';
 c._bound=false;u.兵种='主角-男';r.gameworld[r.控制目标]=u;r._agentHarnessBridge={gunPoseTrial:fn};
 for(const name of ['normal','cf7_agent_normal','cf7_agent_cfn107_mouse_copy','bookrun_cf7_agent_cfn107_mouse']){
  r.savePath=name;eq(fn(u),0,'refuse '+name);
 }
 r.savePath='cf7_agent_cfn107_auto';eq(fn(u),1);e.begin();eq(u.__tacticalMouseAim===true,false);
 r.savePath='cf7_agent_cfn107_wide';eq(fn(u),2);
 r.savePath='cf7_agent_cfn107_mouse';eq(fn(u),2);eq(fn({...u}),0,'identity');
 c._bound=true;c._boundSlot='cf7_agent_unrelated';eq(fn(u),0);c._bound=false;
 e.begin();eq(u.__tacticalMouseAim,true);eq(c._bound,false);eq(r._agentHarnessActive,undefined);
 u.兵种='主角-牛仔';r.savePath='bookrun_107';r._saveExt={bookRun:{bookId:'cowboy-test',slot:r.savePath,debug:true,outcome:'active',originSlot:'cf7_agent_cfn107_wide'}};
 eq(fn(u),2,'cowboy enabled from mouse trial only');
 for(const [key,value] of [['originSlot','normal'],['outcome','settled'],['slot','bookrun_other'],['debug',false],['bookId','lee-trial']]){
  const run=r._saveExt.bookRun,old=run[key];run[key]=value;eq(fn(u),0);run[key]=old;
 }
 u.兵种='主角-男';
 r.savePath='normal';eq(c.TacticalAimController.samplePoint(u,e.m,'长枪',{}),false);eq(u.__tacticalAimSession,null);eq(u.__tacticalMouseAim,undefined);
});
test('cowboy notebook equips only the active temporary character from an exact pilot slot',()=>{
 const {r,c}=setup();
 const source=fs.readFileSync(path.join(ROOT,PREFIX,'arki/scene/CowboyTestDefinition.as'),'utf8')
  .replace(/^[ \t]*public static function initializeActor\(run:Object\):Void/m,'initializeActor=function(run)');
 c._data=JSON.parse(fs.readFileSync(path.join(ROOT,'data/stages/books/cowboy-test.json'),'utf8'));
 c.org.flashNight.arki.item={BaseItem:{create:(name,value)=>({name,value})}};
 const init=vm.runInContext('('+eraseTypes(functionBody(source,'initializeActor'))+')',c);
 const items={};r.物品栏={装备栏:{add:(k,v)=>items[k]=v},背包:{add:(k,v)=>items[k]=v}};
 r.技能表对象={战术目镜:{Type:'被动&主动'}};r.savePath='bookrun_107';let rebuild=0;
 r.重建主角被动技能领域=()=>rebuild++;
 const run={bookId:'cowboy-test',slot:r.savePath,originSlot:'cf7_agent_cfn107_wide',debug:true,outcome:'active'};
 for(const delta of [{originSlot:'ordinary'},{slot:'bookrun_wrong'},{outcome:'done'},{debug:false},{bookId:'other'}]){
  r.主角技能表=[];init({...run,...delta});eq(r.主角技能表.length,0);eq(rebuild,0);
 }
 init(run);eq(items.长枪.name,'AK47');eq(items[0].value,5);eq(r.快捷技能栏2,'战术目镜');
 eq(Array.from(r.主角技能表[0]),['战术目镜',10,true,'被动&主动',true]);eq(rebuild,1);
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
test('manual empty space remains shooter Z without writing target or fire intent',()=>{
 const e=setup();const s=e.begin();e.c.TacticalAimController.setMouseAim(e.u,true);const out={};
 ok(e.c.TacticalAimController.samplePoint(e.u,e.m,'长枪',out));eq(out.source,'mouse-corridor');eq(out.worldZ,0);eq(e.u.攻击目标,'target');eq(e.u.动作A,false);ok(s.pointerOwner);
});
test('hover locks actual target depth and overlapping ties are deterministic',()=>{
 const e=setup();e.begin();e.c.TacticalAimController.setMouseAim(e.u,true);
 const other={...e.target,_name:'aaa',Z轴坐标:-40};e.samples.targets=[e.target,other];const out={};
 ok(e.c.TacticalAimController.samplePoint(e.u,e.m,'长枪',out));eq(out.source,'mouse-target');eq(out.worldZ,-40);eq(e.u.__tacticalAimSession.hoverName,'aaa');eq(e.u.攻击目标,'target');
 e.samples.x+=28;ok(e.c.TacticalAimController.samplePoint(e.u,e.m,'长枪',out));eq(out.source,'mouse-target','hysteresis retains inside 36');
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
 r._agentHarnessBridge={gunPoseTrial:()=>2};
 m.__gunPoseProbe={ready:true};m.prepareStandardShotPose=()=>c.TacticalAimController.sampleAngle(u,m,'长枪');
 e.drive=()=>{m.prepareStandardShotPose();c.TacticalAimController.driveMouse(u,m);};
 e.drive();return e;
}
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
let failures=0;for(const [name,body] of cases){try{body();console.log('PASS '+name);}catch(error){failures++;console.error('FAIL '+name+'\n'+error.stack);}}
let negativeControls=0;
if(!failures&&!mutation)for(const [name,change] of Object.entries(mutations)){
 const result=cp.spawnSync(process.execPath,[__filename,'--mutation='+name],{cwd:ROOT,encoding:'utf8'});
 if(result.status!==0&&(result.stdout+result.stderr).includes('FAIL '+change[3])){negativeControls++;console.log('PASS negative control '+name);}
 else {failures++;console.error('FAIL mutation did not trigger intended assertion: '+name+'\n'+result.stdout+'\n'+result.stderr);}
}
console.log(JSON.stringify({suite:'cfn107-tactical-fire-production-source',cases:cases.length,passed:cases.length-failures,failed:failures,assertions:checks,negativeControls,evidence:'AS2 method bodies with isolated display/transport ports; native CS6/FP20 not executed'}));
if(failures)process.exitCode=1;
