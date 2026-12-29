#!/usr/bin/env node
'use strict';
// Executes the checked-in release transaction, BuffManager and routing methods.
// The attach adapter explicitly models initObject copying. It does NOT prove
// AVM1 load/first-frame ordering, MovieClip path rebinding or frame termination.
const fs=require('node:fs'), path=require('node:path'), vm=require('node:vm'), crypto=require('node:crypto');
const {createRuntime,ROOT}=require('./as2-source-runtime');
const {functionBody,eraseTypes}=require('../cf6-soldier-assets/offline/as2-source');
const rt=createRuntime(), c=rt.context, root=c._root;
const skill='scripts/类定义/org/flashNight/arki/unit/Action/Skill/';
const routing='scripts/类定义/org/flashNight/arki/unit/UnitComponent/Routing/';
for(const name of ['BladeCombo','FistCombo','ComboEligibility','ComboExecution'])rt.load(skill+name+'.as');
for(const name of ['RoutingRuntime','ContainerSpec','ContainerAttachAction','RoutingIntent','RoutingLifecycleCore','RoutingLifecycle','StateTransitionCore','StateTransitionPlan','StateTransition','MovementSkillDirection','RoutingFieldMap','ContainerInitScratch','JumpDerivePredicate','JumpDerivePlan','JumpDeriveAction'])rt.load(routing+name+'.as');
rt.load('scripts/类定义/org/flashNight/arki/unit/HeroUtil.as');
rt.load('scripts/类定义/org/flashNight/arki/unit/UnitUtil.as');
rt.load('scripts/类定义/org/flashNight/arki/unit/CombatLoad.as');
rt.load('scripts/类定义/org/flashNight/arki/unit/Action/Shoot/GunRigPolicy.as');
rt.load(routing+'PersistentGunMan.as');
rt.load('scripts/类定义/org/flashNight/arki/unit/Action/Melee/BasicAttackClock.as');
rt.load('scripts/类定义/org/flashNight/arki/unit/UnitComponent/Initializer/BuffManagerInitializer.as');
rt.load('scripts/类定义/org/flashNight/arki/unit/UnitComponent/Deinitializer/StaticDeinitializer.as');
rt.load('scripts/类定义/org/flashNight/arki/unit/Action/Regeneration/ResourceNumber.as');
rt.load('scripts/类定义/org/flashNight/arki/skill/SkillResourceService.as');
for(const name of ['SkillReleaseGuard','ManualCooldownService','QuickSkillInputService'])rt.load(skill+name+'.as');
let checks=0;const groups=[];
function check(value,label){checks++;if(!value)throw Error(label);}
function eq(a,b,label){check(a===b,label+' expected='+b+' actual='+a);}
function near(a,b,label){check(Math.abs(a-b)<1e-9,label+' expected='+b+' actual='+a);}
function group(name,fn){const from=checks;fn();groups.push({name,assertions:checks-from});}
const C=c.ComboExecution,B=c.BladeCombo,F=c.FistCombo,A=c.ContainerAttachAction,R=c.RoutingRuntime;
const counters={containerSignals:0,stateSignals:0,resourceBegin:0,resourceFinish:0,cooldownCallbacks:0};
rt.setPackage('org.flashNight.arki.unit.Action.Huofeng.HuofengNative',{linkage:(u,k,a,l)=>l,snapshot:()=>null});
rt.setPackage('org.flashNight.arki.unit.Action.Huofeng.HuofengRules',{coldMode:u=>u.攻击模式==='兵器',profileActive:()=>false});
rt.setPackage('org.flashNight.arki.unit.Action.Huofeng.HuofengInput',{locked:u=>u.inputLocked===true});
rt.setPackage('org.flashNight.arki.scene.Cf6SoldierSignals',{playerContainer:()=>counters.containerSignals++,playerState:()=>counters.stateSignals++});
rt.setPackage('org.flashNight.arki.unit.Action.Shoot.ShootCore',{cleanup:()=>{}});
rt.setPackage('org.flashNight.arki.unit.Action.Shoot.ReloadManager',{cancelReload:()=>{}});
rt.setPackage('org.flashNight.arki.unit.Action.Shoot.LongGunSubWeaponCore',{cancelPendingFire:()=>{}});
rt.setPackage('org.flashNight.arki.unit.Action.Shoot.ShootInitCore',{refreshWeaponPower:()=>{}});
rt.setPackage('org.flashNight.arki.unit.Action.Shoot.EnemyDualGunService',{stopForUnit:()=>{}});
rt.setPackage('org.flashNight.arki.unit.Action.Input.EnemyActionRuntime',{releaseUnit:()=>{}});
rt.load('scripts/类定义/org/flashNight/arki/scene/WaveSpawnLedger.as');
c.TargetCacheManager={removeUnit:()=>{}};
let equipped=[],descriptor=null,learned=true;
c.SkillLoadoutService={root:()=>root,isReleaseAllowed:()=>learned,findEquippedSlots:()=>equipped,
  getSlotDescriptor:()=>descriptor,getSkillDescriptor:()=>({mp:10,cooldownMs:1000})};
rt.setPackage('org.flashNight.arki.skill.SkillLoadoutService',c.SkillLoadoutService);
c.StageReturnFlow={worldIdentity:world=>world};
const resourceBegin=c.SkillResourceService.begin,resourceFinish=c.SkillResourceService.finish;
c.SkillResourceService.begin=function(){counters.resourceBegin++;return resourceBegin.apply(c.SkillResourceService,arguments);};
c.SkillResourceService.finish=function(){counters.resourceFinish++;return resourceFinish.apply(c.SkillResourceService,arguments);};
Object.assign(root,{控制目标:'hero',gameworld:{},敌人函数:{死亡检测(){}},主角函数:{死亡检测(){}},服务器:{},玩家信息界面:{},
  根据技能名查找主角技能等级:()=>learned?1:0,根据技能名查找全部属性:()=>({}),
  技能函数:{释放行为:{},释放条件:{默认:function(){return this.releaseAllowed!==false;}}}});
c.getTimer=()=>100000;
c.Key={isDown:()=>false};
const releasePath='scripts/逻辑/单位函数/单位函数_fs_aka_玩家模板迁移.as';
const releaseSource=fs.readFileSync(path.join(ROOT,releasePath),'utf8');
vm.runInContext('var productionRelease='+eraseTypes(functionBody(releaseSource.replace('_root.主角函数.释放技能 = function(', 'productionRelease=function('),'productionRelease'))+';',c,{filename:releasePath});
rt.sources.push({path:releasePath,sha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT,releasePath))).digest('hex'),methods:1});
function assigned(file,lhs,label){const source=fs.readFileSync(path.join(ROOT,file),'utf8'),start=source.indexOf(lhs+' = function');
  if(start<0)throw Error('Missing production assignment '+lhs);
  const fn=functionBody(source.slice(start).replace(lhs+' = function','entry=function'),'entry');
  vm.runInContext(label+'='+eraseTypes(fn),c,{filename:file});
}
root.技能路由=rt.plain({});
const routePath='scripts/引擎/引擎_fs_技能路由.as';
for(const key of ['__job_载入后跳转','技能标签跳转_旧','技能man载入后跳转_旧','载入后跳转技能容器','动画完毕'])assigned(routePath,'_root.技能路由.'+key,'_root.技能路由.'+key);
assigned('scripts/逻辑/单位函数/单位函数_lsy_主角技能.as','_root.技能函数.释放行为.默认','productionDefaultBehavior');
for(const sourcePath of [routePath,'scripts/逻辑/单位函数/单位函数_lsy_主角技能.as'])rt.sources.push({path:sourcePath,sha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT,sourcePath))).digest('hex')});
for(const [prefix,keys]of [['空手攻击',['__job_载入后跳转','空手攻击标签跳转','构建空手攻击容器初始化对象','载入后跳转空手攻击容器']],
  ['兵器攻击',['__job_载入后跳转','兵器攻击标签跳转','构建兵器攻击容器初始化对象','载入后跳转兵器攻击容器']]]){
  const file='scripts/引擎/引擎_fs_'+prefix+'路由.as';root[prefix+'路由']=rt.plain({});
  for(const key of keys)assigned(file,'_root.'+prefix+'路由.'+key,'_root.'+prefix+'路由.'+key);
  rt.sources.push({path:file,sha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT,file))).digest('hex')});
}

let attachMode='success',duringAttach=null,lastInit=null,attachCount=0;
R.setAttachMovieAdapterForTest({attachMovie(unit,linkage,name,depth,init){
  attachCount++;lastInit=init;
  if(attachMode==='throw')throw Error('fixture native attach fault');
  if(attachMode==='missing')return undefined;
  const man=rt.plain({_name:name,__isDynamicMan:true});
  Object.assign(man,init);man._parent=unit;
  man.removeMovieClip=function(){if(this.onUnload)this.onUnload();if(unit.man===this)delete unit.man;};
  man.gotoAndPlay=function(label){this.observedLabel=label;};
  unit.man=man;
  if(duringAttach)duringAttach(unit,man,linkage);
  return man;
}});
function behavior(name){
  if(!C.routeStarted(this,name))return;
  this.技能名=name;
  const result=A.attach(this,'skill',name,rt.plain({}));
  if(result.man)c.RoutingLifecycle.bindEndCleanup(result.man,this,'技能','技能结束','技能浮空');
}
root.技能函数.释放行为.默认=behavior;
function unit(mode='空手',callbacks){
  const u=rt.unit(callbacks);Object.assign(u,{_parent:root.gameworld,_name:'hero',兵种:'主角-男',攻击模式:mode,状态:'技能',__stateGotoLabel:'容器',mp:100,
    _y:0,Z轴坐标:0,技能按键值:99,技能浮空:false,释放技能:c.productionRelease});
  u.UpdateBigSmallState=function(big,small){this.lastBig=big;this.lastSmall=small;};
  u.根据模式重新读取武器加成=function(){};u.存储当前飞行状态=function(){};u.读取当前飞行状态=function(){};
  u.gotoAndStop=function(label){this.lastGoto=label;};
  u.状态改变=function(state){c.StateTransition.apply(this,state);};
  u.dispatcher=new c.EventDispatcher();
  u.container=rt.plain({_x:0,_y:0,_xscale:100,_yscale:100});u.__air=rt.plain({sources:{jetpack:{active:false}}});
  u.被动技能=rt.plain({});
  u.动画完毕=function(){this.状态改变(this.攻击模式+'站立');};u.unitAI={destroy:()=>{}};u.已加经验值=true;
  return u;
}
function seed(u,type,n){for(let i=0;i<n;i++)type.record(u,'seed'+i);return type.getCurrent(u);}
function capped(u,type){for(let i=0;i<10;i++)type.record(u,'cap'+i);eq(type.getCurrent(u).count,20,'seed capped');return type.getCurrent(u);}
function snap(buff){return buff&&JSON.stringify([buff.count,buff.streak,buff.first,buff.second,buff.third,buff.fourth,buff.getPrimaryTimer().getRemaining()]);}
function release(u,name,fromCommand=false){return C.release(u,name,1,10,65,behavior,fromCommand);}
function reset(){attachMode='success';duringAttach=null;equipped=[];descriptor=null;learned=true;c.Key.isDown=()=>false;root.gameworld.__combatAdmitted=true;c.ManualCooldownService.resetForTests();c.ManualCooldownService.setSchedulerForTests(()=>counters.cooldownCallbacks++);}

group('seven finishers: 0/1/20 stacks, preload, 701 frames, exact completion',()=>{
  for(const name of ['龙斩','六连','空间斩','龟派气功','径庭拳/黑闪','一瞬千击','觉醒震地'])for(const n of [0,1,20]){
    reset();const blade=c.ComboEligibility.detonationStyle(name)==='blade',type=blade?B:F,u=unit(blade?'兵器':'空手');
    let normal=null;if(n===1)normal=seed(u,type,1);if(n===20)normal=capped(u,type);
    u.buffManager.update(83);let sample=0;
    duringAttach=(parent,man)=>{sample++;const token=man.__comboExecution;
      check(token===u.__comboExecution,'initObject identity visible during attach');eq(token.attached,false,'sample is before afterAttach');
      eq(type.getCurrent(u),normal,'same instance before first-frame producer');
      if(normal)check(normal.isDetonated(),'detonation already installed before attach returns');
      if(blade)near(u.刀属性.power,100*(1+.04*n),'blade replacement rate before first producer');
      else near(C.fistMultiplier(man,name),1+.01*n,'fist multiplier before first producer');
      eq(u.空手攻击力,137,'global fist stat untouched');eq(u.内力,239,'global inner power untouched');
    };
    eq(release(u,name),true,'finisher accepted');eq(sample,1,'one preload sample');eq(u.mp,90,'one MP debit');
    check(!Object.prototype.hasOwnProperty.call(lastInit,'__comboExecution'),'scratch token cleared');
    const token=u.__comboExecution,man=u.man;check(token.attached,'successful attach recorded');
    u.buffManager.update(701);eq(type.getCurrent(u),normal,'no 700-frame watchdog');
    if(normal)eq(normal.getPrimaryTimer(),null,'no misleading burst countdown');
    if(!blade)near(C.fistMultiplier(man,name),1+.01*n,'long execution retains multiplier');
    man.onUnload();eq(type.getCurrent(u),null,'captured unload consumes exact instance');
    near(u.刀属性.power,100,'knife power restored');eq(C.fistMultiplier(man,name),1,'retired producer neutral');
    u.buffManager.destroy();
  }
});

group('failed attach rollback keeps history, deadline and unrelated MP delta',()=>{
  for(const [type,name,mode]of [[B,'龙斩','兵器'],[F,'龟派气功','空手']]){
    reset();const u=unit(mode),normal=seed(u,type,4);u.buffManager.update(127);const before=snap(normal),power=u.刀属性.power;
    attachMode='missing';
    const fn=function(n){this.mp-=3;behavior.call(this,n);};
    eq(C.release(u,name,1,10,65,fn,false),false,'missing linkage fails');eq(u.mp,97,'refund only current cost');
    eq(u.技能按键值,99,'failed key restored');eq(type.getCurrent(u),normal,'normal identity preserved');eq(snap(normal),before,'history/deadline preserved');near(u.刀属性.power,power,'normal value restored');
    eq(u.__comboExecution,undefined,'failed execution retired');eq(u.__comboReleasePending,undefined,'pending transaction cleared');
    check(!Object.prototype.hasOwnProperty.call(lastInit,'__comboExecution'),'failed scratch cleared');u.buffManager.destroy();
  }
});

group('source identity: command, shortcut, excluded, same command and duplicate receipt',()=>{
  for(const [name,command,expected]of [['迅斩',true,'blade'],['迅斩',false,''],['地震',false,'fist'],['升龙拳',false,'fist'],['后撤步',true,''],['重架',true,''],['小跳',false,''],['闪现',false,'']]){
    reset();const u=unit(name==='迅斩'?'兵器':'空手');eq(release(u,name,command),true,'source release accepted '+name);
    eq(B.getCurrent(u)!=null,expected==='blade','blade source classification '+name);eq(F.getCurrent(u)!=null,expected==='fist','fist source classification '+name);
    if(expected){const type=expected==='blade'?B:F,normal=type.getCurrent(u);eq(normal.count,1,'exactly one first record');u.buffManager.update(59);C.afterAttach(u,u.__comboExecution,u.man);eq(normal.getPrimaryTimer().getRemaining(),541,'duplicate receipt cannot refresh');release(u,name,command);eq(type.getCurrent(u),normal,'same command reuses buff');eq(normal.count,1,'repeat contributes zero');eq(normal.getPrimaryTimer().getRemaining(),600,'repeat refreshes');}
    u.buffManager.destroy();
  }
  reset();const u=unit('兵器');u._name='npc';release(u,'迅斩',true);eq(B.getCurrent(u),null,'uncontrolled actor cannot record');
  u.buffManager.destroy();
});

group('actual release guard and QuickSkill cooldown boundaries',()=>{
  for(const cause of ['mp','condition','unlearned','combat','input','missing']){
    reset();const u=unit();F.record(u,'甲');u.buffManager.update(61);const before=snap(F.getCurrent(u));
    const slot=rt.plain({是否装备:1,已装备名:'地震',消耗mp:10,冷却时间:1000});
    if(cause==='mp')u.mp=9;if(cause==='condition')u.releaseAllowed=false;if(cause==='unlearned')learned=false;
    if(cause==='combat')root.gameworld.__combatAdmitted=false;if(cause==='input')u.inputLocked=true;if(cause==='missing')attachMode='missing';
    const mp=u.mp,result=c.QuickSkillInputService.releaseSlot(u,1,slot,65,false);
    eq(result.released,false,'guard denied '+cause);eq(u.mp,mp,'denied preserves MP '+cause);eq(c.ManualCooldownService.isReady('quick:1'),true,'denied no cooldown '+cause);eq(snap(F.getCurrent(u)),before,'denied no record/refresh '+cause);u.buffManager.destroy();
  }
  reset();const u=unit('兵器');descriptor=rt.plain({__domainDescriptor:true,equipped:true,skillKey:'迅斩',mp:10,cooldownMs:1000,stateHealth:'ok',writeBlocked:false});equipped=[1];
  let result=c.QuickSkillInputService.releaseBySkillName(u,'迅斩',65);eq(result.released,true,'equipped command uses slot');eq(B.getCurrent(u).count,1,'equipped command preserves command provenance');eq(u.mp,90,'equipped command single debit');
  u.buffManager.update(23);const before=snap(B.getCurrent(u));result=c.QuickSkillInputService.releaseBySkillName(u,'迅斩',65);
  eq(result.reason,'cooldown','equipped cooldown cannot fall through');eq(u.mp,90,'cooldown no MP');eq(snap(B.getCurrent(u)),before,'cooldown no refresh');u.buffManager.destroy();
  reset();const v=unit('兵器');result=c.QuickSkillInputService.releaseBySkillName(v,'迅斩',65);eq(result.released,true,'unequipped name path accepted');eq(B.getCurrent(v).count,1,'name path preserves provenance');check(!c.ManualCooldownService.isReady('skill:迅斩'),'name cooldown started');v.buffManager.destroy();
});

group('accepted state handoff, speculative suppression, late old callback and no global skillEnd',()=>{
  reset();const u=unit('兵器');const original=seed(u,B,3);release(u,'龙斩');const oldToken=u.__comboExecution,oldMan=u.man,oldEnd=oldMan.onUnload;
  u.dispatcher.publish('skillEnd',u);eq(B.getCurrent(u),original,'global skillEnd has no consumption authority');
  c.RoutingIntent.suppressOldManUnload(u);eq(B.getCurrent(u),original,'speculative suppress does not retire execution');
  u.飞行浮空=true;c.StateTransition.apply(u,'兵器跑');eq(B.getCurrent(u),original,'rejected flying transition keeps execution');u.飞行浮空=false;
  c.StateTransition.apply(u,'兵器攻击');check(oldToken.finished,'accepted passive takeover retires old token');eq(B.getCurrent(u),null,'accepted handoff consumes burst before next action');
  const passive=rt.plain({__isDynamicMan:true});passive._parent=u;u.man=passive;C.recordPassive(u,'剑气释放',true);eq(B.getCurrent(u).count,1,'passive next action starts from one');C.recordPassive(u,'剑气释放',true);eq(B.getCurrent(u).count,1,'same passive container recorded once');
  const next=B.getCurrent(u);release(u,'六连');const nextToken=u.__comboExecution;oldEnd.call(oldMan);
  eq(B.getCurrent(u),next,'late old unload cannot consume new instance');eq(u.__comboExecution,nextToken,'late old token cannot clear new token');check(!nextToken.finished,'new execution remains live');
  C.finish(u,oldToken);eq(B.getCurrent(u),next,'repeated old completion remains harmless');
  C.finishCurrent(u);eq(B.getCurrent(u),null,'explicit state/exit completion');u.buffManager.destroy();
});

group('active-to-active and cross-school handoff preserve independent normal history',()=>{
  reset();const u=unit('兵器');seed(u,B,2);const f=seed(u,F,4);u.buffManager.update(29);release(u,'龙斩');const bladeToken=u.__comboExecution;
  u.攻击模式='空手';release(u,'龟派气功');check(bladeToken.finished,'new active attachment retires old execution');eq(B.getCurrent(u),null,'blade burst consumed');eq(F.getCurrent(u),f,'fist consumes its independent normal instance');
  const fistToken=u.__comboExecution;u.攻击模式='兵器';release(u,'迅斩',true);check(fistToken.finished,'ordinary active handoff retires fist burst');eq(F.getCurrent(u),null,'fist burst consumed');eq(B.getCurrent(u).count,1,'new blade command starts fresh');u.buffManager.destroy();
});

group('reentrancy, mismatched routes, manager replacement and identity denial',()=>{
  reset();const u=unit();seed(u,F,2);let nestedResult=true;
  duringAttach=(parent,man)=>{nestedResult=release(parent,'地震');near(C.fistMultiplier(man,'龟派气功'),1.02,'outer multiplier remains intact');};
  eq(release(u,'龟派气功'),true,'outer release succeeds');eq(nestedResult,false,'nested release rejected');eq(u.mp,90,'nested release cannot double debit');
  const token=u.__comboExecution,man=u.man;eq(C.fistMultiplier(man,'一瞬千击'),1,'wrong skill identity neutral');
  const impostor=rt.plain({});impostor.__comboExecution=token;impostor._parent=unit();eq(C.fistMultiplier(impostor,'龟派气功'),1,'wrong parent neutral');impostor._parent.buffManager.destroy();
  const oldManager=u.buffManager;u.buffManager=new c.BuffManager(u);F.record(u,'new');const current=F.getCurrent(u);C.finish(u,token);eq(F.getCurrent(u),current,'old manager completion cannot consume replacement');eq(C.fistMultiplier(man,'龟派气功'),1,'old manager producer neutral');u.buffManager.destroy();oldManager.destroy();
  reset();const v=unit();const normal=seed(v,F,2),before=snap(normal);v.buffManager._inUpdate=true;eq(release(v,'地震'),false,'manager transaction rejects release');eq(v.mp,100,'manager denial has no debit');eq(snap(normal),before,'manager denial has no refresh');v.buffManager._inUpdate=false;
  const mismatch=function(name){eq(C.routeStarted(this,'other'),false,'wrong route rejected');};
  eq(C.release(v,'地震',1,10,65,mismatch,false),true,'custom no-container behavior keeps legacy acceptance');eq(F.getCurrent(v),normal,'unrouted custom behavior cannot record');
  v.buffManager.destroy();
});

group('real default behavior, skill route and StateTransition callback job',()=>{
  for(const mode of ['success','missing']){
    reset();root.技能函数.释放行为.默认=c.productionDefaultBehavior;attachMode=mode;
    const u=unit('兵器'),normal=seed(u,B,2);u.buffManager.update(77);const before=snap(normal);
    const accepted=u.释放技能('龙斩',10,65,false);eq(accepted,mode==='success','real routing release '+mode);
    eq(u.__stateTransitionJob.callback,undefined,'real class callback job consumed');eq(u.__comboReleasePending,undefined,'real routing pending cleared');
    if(mode==='success'){eq(u.__comboExecution.instance,normal,'real job installs exact instance');check(normal.isDetonated(),'real route bursts');eq(u.mp,90,'real routing cost');u.man.onUnload();eq(B.getCurrent(u),null,'real route end consumes');}
    else {eq(snap(normal),before,'real missing linkage preserves normal');eq(u.mp,100,'real missing linkage refunds');eq(u.状态,'兵器站立','real missing linkage recovery leaves container state');}
    u.buffManager.destroy();root.技能函数.释放行为.默认=behavior;
  }
});

group('actual state hit/death, manager reset and unit teardown boundaries',()=>{
  for(const state of ['受击','死亡']){
    reset();const u=unit();seed(u,F,2);release(u,'龟派气功');const token=u.__comboExecution;
    c.StateTransition.apply(u,state);check(token.finished,'accepted '+state+' retires execution');eq(F.getCurrent(u),null,state+' consumes burst');u.buffManager.destroy();
  }
  for(const action of ['reset','deinitialize']){
    reset();const u=unit('兵器');seed(u,B,2);release(u,'龙斩');const token=u.__comboExecution,old=u.buffManager;
    if(action==='reset')c.BuffManagerInitializer.reset(u);else c.StaticDeinitializer.deInitializeUnit(u);
    check(token.finished,action+' retires token');eq(u.__comboExecution,undefined,action+' clears current execution');check(u.buffManager!==old,action+' retires old manager');
    if(action==='reset'){B.record(u,'N');const next=B.getCurrent(u);C.finish(u,token);eq(B.getCurrent(u),next,'late pre-reset callback cannot clear new instance');u.buffManager.destroy();}
    else eq(u.buffManager,null,'teardown removes manager');
  }
});

group('actual passive routes distinguish command from same-name recovery/AI and clear reused job provenance',()=>{
  for(const [mode,prefix,name,type,derive]of [['空手','空手攻击','回旋踢',F,'升龙拳'],['兵器','兵器攻击','剑气释放',B,'上挑']]){
    reset();const u=unit(mode),normal=seed(u,type,1);u.buffManager.update(37);const before=snap(normal);
    const route=root[prefix+'路由'][prefix+'标签跳转'];
    route(u,name);eq(snap(normal),before,'same-name recovery/default route does not refresh '+name);
    eq(u.__stateTransitionJob.arg_comboCommand,false,'default job consumes provenance '+name);
    route(u,name,true);eq(type.getCurrent(u).count,2,'actual passive command increments once '+name);
    eq(type.getCurrent(u).getPrimaryTimer().getRemaining(),600,'actual passive command refreshes '+name);
    const committed=type.getCurrent(u);u.buffManager.update(41);const committedBefore=snap(committed);
    route(u,name);eq(snap(committed),committedBefore,'reused prior-command job cannot qualify recovery '+name);
    u._name='npc';route(u,name,true);eq(snap(committed),committedBefore,'AI source does not stack '+name);u._name='hero';
    attachMode='missing';route(u,name,true);eq(snap(committed),committedBefore,'missing passive linkage has no commit '+name);
    eq(u.__stateTransitionJob.arg_comboCommand,false,'failed job consumes provenance '+name);
    attachMode='success';u.被动技能[derive]={启用:true};c.Key.isDown=()=>true;route(u,name,true);
    eq(snap(committed),committedBefore,'jump-derived alternative cannot count requested passive '+name);
    const job=c.RoutingIntent.createStateTransitionJob(u,'容器',function(){});job.arg_comboCommand=true;
    eq(c.RoutingIntent.createStateTransitionJob(u,'容器',function(){}),job,'job object reused');eq(job.arg_comboCommand,false,'create clears source provenance');
    job.arg_comboCommand=true;c.RoutingIntent.clearStateTransitionJob(u);eq(job.arg_comboCommand,false,'clear removes source provenance');
    u.buffManager.destroy();
  }
});

group('H1 real blade route takeover returns to free state without a stale burst',()=>{
  for(const name of ['龙斩','六连']){
    reset();const u=unit('兵器');seed(u,B,4);release(u,name);const token=u.__comboExecution;
    root.兵器攻击路由.兵器攻击标签跳转(u,'剑气释放',true);
    check(token.finished,'actual passive route retires '+name);eq(B.getCurrent(u).count,1,'actual passive takeover immediately starts first stack '+name);
    const first=B.getCurrent(u);u.动画完毕();eq(B.getCurrent(u),first,'return to free state preserves new normal combo '+name);
    root.兵器攻击路由.兵器攻击标签跳转(u,'飞沙走石',true);eq(B.getCurrent(u).count,2,'next real command is not stuck in burst '+name);u.buffManager.destroy();
  }
});

group('small jump and flash preserve normal stacks and cannot inherit old fist execution',()=>{
  reset();const u=unit(),blade=seed(u,B,3),fist=seed(u,F,3);u.buffManager.update(51);
  const beforeBlade=snap(blade),beforeFist=snap(fist);
  for(const name of ['小跳','闪现']){
    eq(release(u,name),true,'movement release accepted '+name);eq(snap(B.getCurrent(u)),beforeBlade,'movement preserves blade suffix/deadline '+name);
    eq(snap(F.getCurrent(u)),beforeFist,'movement preserves fist suffix/deadline '+name);eq(C.fistMultiplier(u.man,name),1,'movement never receives fist multiplier '+name);
  }
  release(u,'龟派气功');const previous=u.__comboExecution;release(u,'闪现');
  check(previous.finished,'movement takeover retires preceding burst');eq(F.getCurrent(u),null,'previous burst consumed');eq(C.fistMultiplier(u.man,'龟派气功'),1,'new flash cannot inherit old burst identity');
  eq(snap(B.getCurrent(u)),beforeBlade,'other school normal history still preserved');u.buffManager.destroy();
});

group('existing normal layers cannot silently degrade to zero-layer execution',()=>{
  reset();const u=unit('兵器'),normal=seed(u,B,1);u.buffManager.update(37);
  const id=u.buffManager.getInjectedPodIds(normal.getId())[0],pod=u.buffManager.getBuffById(id);
  check(u.buffManager.removeBuffIfCurrent(id,pod),'fixture removes only injected Pod');
  eq(B.getCurrent(u),normal,'normal Meta still present before denied detonation');
  eq(release(u,'龙斩'),false,'existing-layer detonation failure aborts release');eq(u.mp,100,'failed detonation refunds cost');
  eq(normal.isDetonated(),false,'failed Pod update leaves normal lifetime');u.buffManager.destroy();
});

group('explicit behavior/attach faults release the transaction lock',()=>{
  for(const kind of ['behavior','attach']){
    reset();const u=unit('兵器'),normal=seed(u,B,1);u.buffManager.update(37);const before=snap(normal);
    let thrown=false;const fn=kind==='behavior'?function(){throw Error('fixture behavior fault');}:behavior;
    if(kind==='attach')attachMode='throw';
    try{C.release(u,'龙斩',1,10,65,fn,false);}catch(e){thrown=true;}
    check(thrown,'fault remains observable '+kind);eq(u.__comboReleasePending,undefined,'fault clears pending lock '+kind);
    if(kind==='attach')check(!Object.prototype.hasOwnProperty.call(lastInit,'__comboExecution'),'throw clears reused initObject token');
    eq(u.mp,100,'precommit fault refunds its cost '+kind);eq(snap(normal),before,'precommit fault keeps normal history '+kind);
    attachMode='success';eq(release(u,'龙斩'),true,'next valid release is not permanently locked '+kind);u.buffManager.destroy();
  }
});

group('real QuickSkill resource attempt closes when root release throws',()=>{
  reset();const u=unit(),normal=seed(u,F,2);u.buffManager.update(37);const before=snap(normal);
  const begins=counters.resourceBegin,ends=counters.resourceFinish;
  root.技能函数.释放行为.地震=function(){throw Error('fixture behavior through quick slot');};
  let thrown=false;try{c.QuickSkillInputService.releaseSlot(u,1,rt.plain({是否装备:1,已装备名:'地震',消耗mp:10,冷却时间:1000}),65,false);}catch(e){thrown=true;}
  delete root.技能函数.释放行为.地震;
  check(thrown,'QuickSkill propagates behavior exception');eq(counters.resourceBegin-begins,1,'real resource attempt begins once');eq(counters.resourceFinish-ends,1,'real resource attempt finishes once');
  eq(u.__skillResourceAttempt,undefined,'real resource attempt removed');eq(u.__comboReleasePending,undefined,'root release transaction removed');
  eq(u.mp,100,'root release refunds uncommitted cost');eq(c.ManualCooldownService.isReady('quick:1'),true,'throw starts no cooldown');eq(snap(normal),before,'throw preserves normal combo');u.buffManager.destroy();
});

group('property callback interrupts detonation before RHS instance assignment',()=>{
  reset();let u,interrupted=false;
  u=unit('兵器',{onPropertyChanged:function(property,value){
    if(property==='刀属性.power'&&value>103&&!interrupted){interrupted=true;C.finishCurrent(u);}
  }});
  const normal=seed(u,B,1);u.buffManager.update(37);const before=snap(normal);
  eq(release(u,'龙斩'),false,'interrupted preload cannot report success');check(interrupted,'actual property callback executed');
  eq(u.mp,100,'interrupted preload refunds cost');eq(B.getCurrent(u),normal,'interrupted preload preserves instance');
  eq(normal.isDetonated(),false,'interrupted assignment rolls back burst');eq(snap(normal),before,'interrupted preload preserves history and deadline');near(u.刀属性.power,102,'interrupted preload restores normal power');
  u.buffManager.destroy();
});

const report={schema:'cfn396.execution-source.v1',passed:true,assertions:checks,groups,
  sources:rt.sources,counters,adapters:['EventDispatcher observation port','Flash Object.addProperty descriptor port',
    'RoutingRuntime existing attach adapter: explicit initObject own-property copy and synchronous sample',
    'Huofeng linkage/lock/coldMode and scene signal ports','SkillLoadout fixture descriptors and StageReturnFlow world-identity port',
    'ManualCooldown existing scheduler injection','plain-object gotoAndStop/removeMovieClip observers'],
  nativeExecuted:false,limitations:['No AVM1 MovieClip path rebinding or terminated-frame execution proof',
    'No native first-frame/onClipEvent(load) scheduling proof','Actual FLA compilation and three asLoader module publish still required']};
const out=process.argv.indexOf('--output');if(out>=0){fs.mkdirSync(path.dirname(process.argv[out+1]),{recursive:true});fs.writeFileSync(process.argv[out+1],JSON.stringify(report,null,2)+'\n');}
console.log(JSON.stringify({passed:true,assertions:checks,groups:groups.map(x=>x.name),nativeExecuted:false},null,2));
