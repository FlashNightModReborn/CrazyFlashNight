'use strict';
// 执行提取的生产函数；Node 证据不代签 AVM1、完整模板或游戏旅程。
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const {createSource}=require('../player-stat-refresh/source');
const root=path.resolve(__dirname,'../..'), source=createSource(root), results=[];
const rootObject={gameworld:{},服务器:{},控制目标:'hero',玩家信息界面:{},技能点数:10};
const numberPath='scripts/类定义/org/flashNight/arki/unit/Action/Regeneration/ResourceNumber.as';
const number=source.methods(numberPath,['finite','nonnegative','positive','reject','canPayMp','payMp'],{_root:rootObject,trace(){}});
const globals={_root:rootObject,trace(){},ResourceNumber:number};
const healPath='scripts/类定义/org/flashNight/arki/unit/Action/Regeneration/HealApplier.as';
const heal=source.methods(healPath,['requestHeroHpDisplayRefresh','applyHpCapped','applyHpOverflow','applyMpCapped','applyMpOverflow'],
    {...globals,OVERFLOW_CAP_RATIO:0.5,OVERFLOW_INITIAL_EFFICIENCY:1});
const transferPath='scripts/类定义/org/flashNight/arki/scene/PlayerResourceTransfer.as';
const names=['PlayerResourceTransfer','status','sourceRun','sourceContext','fail','retire','identity','pair','capture','commit','abort','bind','matches','project','consume'];
const fields=[...source.read(transferPath).text.matchAll(/(?:private|public) var (\w+):/g)].map(m=>m[1]);
const factory=vm.runInNewContext('(function(){var '+fields.join(',')+';'+
    names.map(n=>'var '+n+'='+source.extract(transferPath,'function '+n+'(')+';').join('\n')+
    'PlayerResourceTransfer();return {'+names.filter(n=>n!=='PlayerResourceTransfer').map(n=>n+':'+n).join(',')+'};})',globals);
function check(name,fn){fn();results.push({name,status:'passed'});}
function identity(stage=0){return {context:{},run:{},world:{},actor:{},slot:'fixture',name:'hero',kind:'player',stage};}
function next(i){return {...i,world:{},actor:{},stage:i.stage+1};}
function actor(i,hp=1000,mp=500,hpMax=1000,mpMax=500){return {_name:'hero',hp,mp,hp满血值:hpMax,mp满血值:mpMax,__playerSceneActorIdentity:i.actor};}
function ready(value={hp:900,mp:0,hpMax:1000,mpMax:500},src=identity()){
    const t=factory(),ticket={frame:'wuxianguotu_1'};assert.equal(t.capture(ticket,src,value,src.stage+1),true);assert.equal(t.commit(ticket),true);
    const dest=next(src),token=t.bind(dest);assert(token);return {t,ticket,src,dest,token};
}
for(const [label,hp,mp,oldHp,oldMp,newHp,newMp,caps,expectedHp,expectedMp] of [
    ['mp_zero',2700,0,3000,1000,3000,1000,{},2700,0],
    ['overflow',3600,1800,3000,1000,3000,1000,{},3600,1800],
    ['growth',2700,500,3000,1000,4000,2000,{},2700,500],
    ['ordinary_shrink',2700,500,3000,1000,2000,400,{},2000,400],
    ['overflow_no_cap',3600,1800,3000,1000,2000,400,{},3600,1800],
    ['overflow_explicit_cap',3600,1800,3000,1000,2000,400,{hp:2500,mp:900},2500,900],
    ['invalid_caps',3600,1800,3000,1000,2000,400,{hp:NaN,mp:'900'},3600,1800],
    ['cap_below_max',3600,1800,3000,1000,2000,400,{hp:100,mp:100},3600,1800]
]) check(label,()=>{const {t,dest,token}=ready({hp,mp,hpMax:oldHp,mpMax:oldMp}),u=actor(dest,newHp,newMp,newHp,newMp);
    assert.equal(t.consume(token,u,dest,caps),true);assert.deepEqual([u.hp,u.mp],[expectedHp,expectedMp]);
    assert.equal(t.consume(token,u,dest,caps),false);assert.deepEqual([u.hp,u.mp],[expectedHp,expectedMp]);});
const bad=[undefined,null,NaN,Infinity,-Infinity,'5',true,-1];
for(const [index,value] of bad.entries()){
    check('bad_sample_pair_'+index,()=>{const t=factory(),i=identity();assert.equal(t.capture({},i,{hp:500,mp:value,hpMax:1000,mpMax:500},1),false);});
    check('bad_destination_atomic_'+index,()=>{const {t,dest,token}=ready(),u=actor(dest);u.mp=value;assert.equal(t.consume(token,u,dest,{}),false);assert.equal(u.hp,1000);});
    check('bad_heal_amount_'+index,()=>{const u={hp:100,mp:60};assert.equal(heal.applyMpCapped(u,value,100),0);assert.equal(u.mp,60);});
    check('bad_cost_'+index,()=>{const u={hp:100,mp:60};assert.equal(number.payMp(u,value),false);assert.equal(u.mp,60);});
}
for(const key of ['context','run','world','actor','slot','name','kind','stage']) check('consume_identity_'+key,()=>{
    const {t,dest,token}=ready(),u=actor(dest);dest[key]={};assert.equal(t.consume(token,u,dest,{}),false);assert.equal(u.hp,1000);assert.equal(u.mp,500);});
for(const key of ['context','run','slot','name','kind','stage']) check('bind_identity_'+key,()=>{
    const t=factory(),i=identity(),ticket={};t.capture(ticket,i,{hp:500,mp:0,hpMax:1000,mpMax:500},1);t.commit(ticket);
    const d=next(i);d[key]={};assert.equal(t.bind(d),null);});
check('duplicate_cannot_replace',()=>{const t=factory(),i=identity(),tk={frame:'same'},v={hp:500,mp:0,hpMax:1000,mpMax:500};
    assert(t.capture(tk,i,v,1));v.hp=999;assert.equal(t.capture({},identity(),v,1),false);assert.equal(t.commit({frame:'same'}),false);assert(t.commit(tk));
    const d=next(i),token=t.bind(d),u=actor(d);assert.equal(t.consume({},u,d,{}),false);assert(t.consume(token,u,d,{}));assert.equal(u.hp,500);});
check('failed_teardown',()=>{const t=factory(),i=identity(),tk={};t.capture(tk,i,{hp:500,mp:0,hpMax:1000,mpMax:500},1);t.abort(tk,'failed');assert.equal(t.commit(tk),false);assert.equal(t.bind(next(i)),null);});
check('terminal_ticket_not_replayed',()=>{const t=factory(),i=identity(),tk={};const v={hp:500,mp:NaN,hpMax:1000,mpMax:500};assert.equal(t.capture(tk,i,v,1),false);v.mp=0;assert.equal(t.capture(tk,i,v,1),false);assert.equal(t.commit(tk),false);assert.equal(t.capture({},i,v,1),true);});
check('old_abort_cannot_clear_new_candidate',()=>{const t=factory(),i=identity(),first={},second={},v={hp:500,mp:0,hpMax:1000,mpMax:500};assert(t.capture(first,i,v,1));assert(t.abort(first,'cancelled'));assert(t.capture(second,i,v,1));assert.equal(t.abort(first,'late'),false);assert.equal(t.commit(first),false);assert(t.commit(second));const d=next(i),tok=t.bind(d),u=actor(d);assert(t.consume(tok,u,d,{}));assert.equal(u.hp,500);});
check('negative_zero_mp',()=>{const {t,dest,token}=ready({hp:1,mp:-0,hpMax:1000,mpMax:500}),u=actor(dest);assert(t.consume(token,u,dest,{}));assert.equal(u.hp,1);assert(Object.is(u.mp,-0));});
check('lee_zero_max',()=>{const i=identity();i.kind='lee';const {t,dest,token}=ready({hp:333,mp:0,hpMax:500,mpMax:0},i),u=actor(dest,500,0,500,0);assert(t.consume(token,u,dest,{}));assert.deepEqual([u.hp,u.mp],[333,0]);});
check('numeric_healing',()=>{const u={hp:100,mp:60};assert.equal(heal.applyMpCapped(u,5,100),5);assert.equal(u.mp,65);assert.equal(number.payMp(u,0),true);assert.equal(u.mp,65);});
check('dead_healing_is_quiet',()=>{const u={hp:0,mp:60};assert.equal(heal.applyMpCapped(u,5,100),0);assert.equal(u.__resourceFirstFault,undefined);});

// 直接提取真实释放入口，检查许可回调之后的最终写入边界。
const skillPath='scripts/类定义/org/flashNight/arki/unit/Action/Skill/SkillReleaseGuard.as';
const skill=source.methods(skillPath,['normalizeSkillName','resolve','isEquippedSlot'],{ResourceNumber:number,SkillLoadoutService:{root:()=>rootObject,isReleaseAllowed:()=>true}});
rootObject.根据技能名查找主角技能等级=()=>1;rootObject.根据技能名查找全部属性=()=>({});
let effects=0;rootObject.技能函数={释放条件:{默认:()=>true},释放行为:{默认:()=>{effects++;}}};
// main 的释放入口已经委托给 ComboExecution；仍执行真实扣费事务，不用成功桩代替。
const eligibilityPath='scripts/类定义/org/flashNight/arki/unit/Action/Skill/ComboEligibility.as';
const commands=source.read(eligibilityPath).text.match(/private static var commands:Object\s*=\s*({[\s\S]*?});/)[1];
const eligibility=source.methods(eligibilityPath,['canonicalName','commandStyle','shortcutStyle','detonationStyle'],
    {commands:vm.runInNewContext('('+commands+')')});
const combo=source.methods('scripts/类定义/org/flashNight/arki/unit/Action/Skill/ComboExecution.as',
    ['canRelease','release','fail'],{_root:rootObject,ComboEligibility:eligibility});
const org={flashNight:{arki:{
    unit:{Action:{Regeneration:{ResourceNumber:number},Huofeng:{HuofengInput:{locked:()=>false}},Skill:{ComboExecution:combo}}},
    skill:{SkillResourceService:{reject:()=>false}}
}}};
const frame='scripts/逻辑/单位函数/单位函数_fs_aka_玩家模板迁移.as';
const release=source.fn(frame,'_root.主角函数.释放技能 =',{_root:rootObject,org,SkillReleaseGuard:skill});
const weapon=source.fn(frame,'_root.主角函数.释放主动战技 =',{_root:rootObject,org});
check('skill_permission_poisoned_balance',()=>{effects=0;rootObject.技能函数.释放条件.默认=function(){this.mp=NaN;return true;};const u={hp:100,mp:60};assert.equal(release.call(u,'skill',5,'K'),false);assert.equal(effects,0);assert(Number.isNaN(u.mp));});
check('skill_typed_balance',()=>{effects=0;rootObject.技能函数.释放条件.默认=()=>true;const u={hp:100,mp:'60'};assert.equal(release.call(u,'skill',5,'K'),false);assert.equal(effects,0);assert.equal(u.mp,'60');});
check('skill_normal_payment',()=>{effects=0;const u={hp:100,mp:60};assert.equal(release.call(u,'skill',5,'K'),true);assert.equal(u.mp,55);assert.equal(effects,1);});
check('weapon_permission_poisoned_cost',()=>{effects=0;const slot={消耗hp:0,消耗mp:5,消耗sp:0};slot.战技函数={释放许可判定:()=>{slot.消耗mp=NaN;return true;},释放:()=>effects++};const u={hp:100,mp:60,攻击模式:'兵器',主动战技:{兵器:slot}};
    assert.equal(weapon.call(u),false);assert.deepEqual([u.hp,u.mp,effects],[100,60,0]);});
// AVM1 Key.isDown 不能替换；用明确的 Node 输入端口测试生产门回调的按键映射和受理行为。
const stagePath='scripts/类定义/org/flashNight/arki/scene/StageManager.as';
function exitFixture(){
    const exitRoot={GameInput:{passiveActive:false},控制目标:'hero',全鼠标控制:false,上键:38,下键:40,左键:37,右键:39,鼠标:{gotoAndPlay(){}}};
    const state={key:null,pressed:false,advanced:0,stopped:0};
    const world={允许通行:true,__identity:{},hero:{hp:4092,area:{},localToGlobal(){}}};
    const door={_parent:world,hitTest:()=>true,gotoAndStop(){state.stopped++;},被点击:false};world.门1=door;exitRoot.gameworld=world;
    const methods=source.methods(stagePath,['bindStageExit'],{_root:exitRoot,Key:{isDown(code){state.key=code;return state.pressed;}},StageReturnFlow:{worldIdentity:w=>w.__identity}});
    const manager={gameworld:world,nextStage(){state.advanced++;return true;}};
    methods.bindStageExit.call(manager,world);
    return {root:exitRoot,world,door,state,manager,call:(direction='右',frame='wuxianguotu_1')=>door.切换场景('出生地',frame,'',direction)};
}
for(const [direction,code] of [['上',38],['下',40],['左',37],['右',39]])for(const pressed of [true,false])
    check('stage_exit_key_'+direction+'_'+pressed,()=>{const f=exitFixture();f.state.pressed=pressed;f.call(direction);assert.equal(f.state.key,code);assert.equal(f.state.advanced,pressed?1:0);assert.equal(f.state.stopped,pressed?1:0);});
check('stage_exit_retired_mouse_flag_keeps_keyboard',()=>{const f=exitFixture();f.root.全鼠标控制=true;f.door.被点击=true;f.call();assert.equal(f.state.advanced,0);f.state.pressed=true;f.call();assert.equal(f.state.advanced,1);assert.equal(f.state.key,39);});
check('stage_exit_closed_rejected',()=>{const f=exitFixture();f.state.pressed=true;f.world.允许通行=false;f.call();assert.equal(f.state.advanced,0);});
check('stage_exit_replacement_identity_rejected',()=>{const f=exitFixture();f.state.pressed=true;f.world.__identity={};f.call();assert.equal(f.state.advanced,0);});
check('stage_exit_rejected_admission_does_not_stop',()=>{const f=exitFixture();f.state.pressed=true;f.manager.nextStage=()=>{f.state.advanced++;return false;};f.call();assert.equal(f.state.advanced,1);assert.equal(f.state.stopped,0);});
// Exercise the same AS2 functions with independent room, actor and wire identities.
const carryPath='scripts/类定义/org/flashNight/arki/scene/BattleDoorInput.as';
function doorJourney(battle=true) {
    const destination=battle ? 'wuxianguotu_1' : '基地房顶';
    const entrance=battle ? '出生地' : '门2';
    const root={控制目标:'hero',奔跑键:16,savePath:'isolated',当前为战斗地图:battle,
        关卡标志:battle ? destination : '基地1层',
        淡出动画:{跳转帧:destination,__transitionProjectionIdentity:{}}};
    const run={runId:'run.1',outcome:'active',life:'alive'};
    const manager={currentStage:0};
    const keys=[65,68,87,83,16], context={}, ready={value:true}, clip={inside:true,x:20};
    let scene=8;
    function room(stage) {
        const identity={}, body={}, gate={manager:battle ? manager : null,world:identity,
            stage:battle ? stage : -1,context,run,slot:root.savePath,
            published:true,setup:true,started:battle,hero:{identity:body}};
        const actor={左键:65,右键:68,上键:87,下键:83,hp:20,_x:20,Z轴坐标:30,area:{},
            __playerSceneSpawn:{kind:'player'},__enemyActionRuntime:{},__playerSceneActorIdentity:body,
            localToGlobal(point){point.x=clip.x;point.y=30;}};
        const door={__battleDoorGeometry:{},_width:30,_height:60,hitTest(){return clip.inside;},getBounds(){return {xMin:15,yMin:15,xMax:30,yMax:60};}};
        return {hero:actor,门1:door,门2:door,场景名:battle ? destination : '基地场景-'+(stage>0 ? destination : '基地1层'),globalToLocal(){},
            __stageReturnWorldIdentity:identity,__playerSceneGate:gate};
    }
    const cell=root.GameInput={sessionId:'S',connectionIncarnation:1,bound:true,passiveActive:true,
        doorCarryVersion:1,gateOpen:true,pressSerial:13,getActorPress(){return this.pressSerial;},isInputAdmitted(){return this.gateOpen;},
        snapshot:{systemFrame:32,keyboardEpoch:1,observationGeneration:2,observedThrough:3}};
    const globals={_root:root,trace(){},current:null,entry:null,observingPause:false,pauseGeneration:{},PauseManager:{install(){},subscribe(fn){root.pause=fn;}},KeyManager:{getKeySettingsRevision:()=>1},
        PlayerSceneLifecycle:{isReady:gate=>ready.value && gate===root.gameworld.__playerSceneGate},
        StageReturnFlow:{matchesScene:(name,frame)=>name===frame || name==='基地场景-'+frame},
        WorldLightingBridge:{sceneNumber:()=>scene}};
    const api=source.methods(carryPath,['cancel','observePause','onPause','uintField','ordinaryActor','report','rejectControl','offer','cover',
        'sceneResetWire','matchesTarget','started','carriedRunDirection','finish','observeEntry','controlMask',
        'actionScope','allowsExit'],globals);
    root.gameworld=room(0);
    if(!battle) root.gameworld.hero.doubleTapRunDirection=1;
    const sourceWorld=root.gameworld.__stageReturnWorldIdentity;
    const offer=api.offer(destination,entrance);
    assert.equal(offer.descriptor.carried,0);
    assert.deepEqual(Array.from(offer.descriptor.keys),keys);
    api.cover('tr:7',offer);
    function arrive({sendReset=true,replace=false,revealed=true}={}) {
        scene++;root.当前为战斗地图=false;root.gameworld=room(manager.currentStage+1);
        root.关卡标志=destination;
        const wire=sendReset ? api.sceneResetWire() : null;
        manager.currentStage++;root.当前为战斗地图=battle;
        if(replace)root.gameworld=room(manager.currentStage);
        if(revealed) api.finish('tr:7',true,root.gameworld,root.gameworld.__stageReturnWorldIdentity,scene);
        cell.snapshot.keyboardEpoch++;
        cell.battleDoor={requestId:'tr:7',sourceScene:8,targetScene:scene,epoch:2,
            observationGeneration:2,observedThrough:4,firstMask:battle ? 130 : 2,mask:battle ? 130 : 2,runUp:0};
        return wire;
    }
    const project=(frame,admitted=true)=>{cell.snapshot.systemFrame=frame;
        return api.controlMask(root.gameworld.hero,frame,admitted);};
    const exit=(frame,pressed=false)=>api.allowsExit(root.gameworld.hero,root.gameworld.门1,68,pressed,frame);
    return {root,cell,api,manager,ready,clip,offer,arrive,project,exit,destination,entrance,sourceWorld};
}
check('door_carry_revealed_first_frame_and_repeat',()=>{const f=doorJourney();assert.equal(f.project(33),0);
    assert.equal(f.api.sceneResetWire(),'R');assert.equal(f.arrive(),'R|D1|7|8|9');
    assert.equal(f.project(34),130);assert.equal(f.project(34),130);assert.equal(f.exit(34),false);
    assert.equal(f.api.actionScope(f.root.gameworld.hero,34),f.cell.battleDoor);});
check('door_carry_reset_must_bind_the_released_world',()=>{
    const missing=doorJourney();missing.arrive({sendReset:false});assert.equal(missing.project(34),0);
    const other=doorJourney();other.arrive({replace:true});assert.equal(other.project(34),0);
    const fade=doorJourney();fade.root.淡出动画.__transitionProjectionIdentity={};
    assert.equal(fade.arrive(),'R');assert.equal(fade.project(34),0);});
check('door_carry_overlap_then_reentry',()=>{const f=doorJourney();f.arrive();f.project(34);f.project(35);
    assert.equal(f.exit(35),false);f.clip.inside=false;f.clip.x=10;f.project(36);f.clip.inside=true;f.clip.x=20;
    assert.equal(f.exit(36),false);f.project(37);assert.equal(f.exit(37),true);
    const next=f.api.offer(f.destination,f.entrance);assert.equal(next.descriptor.carried,130);});
check('door_carry_waits_for_first_controlled_tick',()=>{const f=doorJourney();f.arrive();f.ready.value=false;
    assert.equal(f.project(34,false),0);f.ready.value=true;assert.equal(f.project(35),130);});
check('covered_birth_uses_the_same_exact_world_owner_without_a_carry',()=>{
    const f=doorJourney(false);
    f.arrive({revealed:false});
    const hero=f.root.gameworld.hero, gate=f.root.gameworld.__playerSceneGate;
    const spawn=hero.__playerSceneSpawn;
    spawn.gate=gate;spawn.identity=hero.__playerSceneActorIdentity;
    gate.hero=spawn;gate.published=false;
    const fade=f.root.淡出动画;
    const session={fade,identity:fade.__transitionProjectionIdentity,phase:'loading',covered:true,oldWorld:f.sourceWorld};
    const service='scripts/类定义/org/flashNight/arki/ui/SceneTransitionService.as';
    const api=source.methods(service,['owns','ownsCoveredBirth'],{_root:f.root,_session:session});
    assert.equal(api.ownsCoveredBirth(hero),false);
    f.cell.gateOpen=false;
    assert.equal(api.ownsCoveredBirth(hero),true);
    gate.published=true;
    assert.equal(api.ownsCoveredBirth(hero),false);
    gate.published=false;
    fade.__transitionProjectionIdentity={};
    assert.equal(api.ownsCoveredBirth(hero),false);
});
check('ordinary_door_preserves_double_tap_run_until_the_direction_is_released',()=>{
    const f=doorJourney(false);
    assert.equal(f.arrive(),'R|D1|7|8|9');
    assert.equal(f.project(34),2);
    assert.equal(f.api.carriedRunDirection(2),1);
    assert.equal(f.exit(34),false);
    f.cell.battleDoor.mask=0;
    assert.equal(f.project(35),0);
    assert.equal(f.api.carriedRunDirection(0),0);
});
check('only_the_admitted_door_supplies_the_landing_marker',()=>{
    const service='scripts/类定义/org/flashNight/arki/ui/SceneTransitionService.as';
    const fade={__transitionProjectionIdentity:{}};
    const session={fade,identity:fade.__transitionProjectionIdentity,covered:true,door:{frame:'武器库',entrance:'门1'}};
    const root={场景进入位置名:'门2'};
    const api=source.methods(service,['owns','applyDoorArrival'],{_root:root,_session:session});
    api.applyDoorArrival(fade,'基地1层');
    assert.equal(root.场景进入位置名,'门2');
    api.applyDoorArrival(fade,'武器库');
    assert.equal(root.场景进入位置名,'门1');
});
check('a_second_door_cannot_replace_an_animated_departure',()=>{
    const guardPath='scripts/类定义/org/flashNight/arki/scene/SceneTransitionGuard.as';
    const lifecyclePath='scripts/类定义/org/flashNight/arki/scene/PlayerSceneLifecycle.as';
    const fade={},sourceWorld={},movement={};
    let animations=0,records=0;
    const root={淡出动画:fade,gameworld:{identity:sourceWorld},场景进入位置名:'出生地',转场景记录数据(){records++;}};
    const flow={canBeginSceneLoad:()=>true,worldIdentity:world=>world.identity};
    const guard=source.methods(guardPath,['prepareDoor'],{_root:root,org:{flashNight:{arki:{scene:{StageReturnFlow:flow}}}}});
    const ports={_root:root,StageReturnFlow:flow,SceneTransitionGuard:guard,makeIntent:()=>null,canAdmitIntent:()=>true,
        org:{flashNight:{arki:{scene:{BattleDoorInput:{offer:()=>movement}}}}}};
    const lifecycle=source.methods(lifecyclePath,['requestDoor'],ports);
    assert.equal(lifecycle.requestDoor('武器库','门1',{play(){animations++;}},true),true);
    const first=fade.__sceneDoorRequest;
    assert.equal(lifecycle.requestDoor('基地1层','门2',{play(){animations++;}},true),false);
    assert.equal(fade.__sceneDoorRequest,first);
    assert.equal(first.entrance,'门1');
    assert.equal(first.source,sourceWorld);
    assert.equal(first.movement,movement);
    assert.equal(root.场景进入位置名,'出生地');
    assert.equal(animations,1);
    assert.equal(records,1);
});
check('door_carry_late_reveal_cannot_restore_first_frame',()=>{
    const f=doorJourney();
    f.arrive({revealed:false});assert.equal(f.project(34),0);
    f.api.finish('tr:7',true,f.root.gameworld,f.root.gameworld.__stageReturnWorldIdentity,9);
    assert.equal(f.project(35),0);
});
check('door_carry_missing_at_first_frame_fails_closed',()=>{const f=doorJourney();f.arrive();
    const retained=f.cell.battleDoor;f.cell.battleDoor=null;assert.equal(f.project(34),0);
    f.cell.battleDoor=retained;assert.equal(f.project(35),0);assert.equal(f.api.offer(f.destination,f.entrance).descriptor.carried,0);});
check('door_carry_pause_retires_active',()=>{const f=doorJourney();f.arrive();f.project(34);
    assert.equal(f.project(35,false),0);assert.equal(f.project(36),0);});
check('door_carry_edge_order_zero_mask_visible_once',()=>{const f=doorJourney();f.arrive();f.project(34);
    f.cell.battleDoor={...f.cell.battleDoor,mask:0,runUp:5,observedThrough:5};
    assert.equal(f.project(35),0);assert.equal(f.api.actionScope(f.root.gameworld.hero,35).runUp,5);
    assert.equal(f.project(36),0);assert.equal(f.api.actionScope(f.root.gameworld.hero,36),null);});
check('door_carry_never_regrows',()=>{const f=doorJourney();f.arrive();f.project(34);
    f.cell.battleDoor.mask=2;assert.equal(f.project(35),2);f.cell.battleDoor.mask=130;
    assert.equal(f.project(36),0);assert.equal(f.api.actionScope(f.root.gameworld.hero,36),null);});
check('door_carry_stale_wire_dies',()=>{const f=doorJourney();f.arrive();f.cell.battleDoor.requestId='tr:6';
    assert.equal(f.project(34),0);f.cell.battleDoor.requestId='tr:7';assert.equal(f.project(35),0);});
check('door_carry_replacement_actor_dies',()=>{const f=doorJourney();f.arrive();f.project(34);
    f.root.gameworld.hero.__playerSceneActorIdentity={};assert.equal(f.project(35),0);});
check('door_carry_changed_key_dies',()=>{const f=doorJourney();f.arrive();f.project(34);
    f.root.gameworld.hero.右键=39;assert.equal(f.project(35),0);});
check('door_carry_pause_during_cover_stays_retired',()=>{const f=doorJourney();f.root.pause(true,false,'menu');
    f.root.pause(false,true,'menu');f.arrive();assert.equal(f.project(34),0);
    assert.equal(f.api.actionScope(f.root.gameworld.hero,34),null);});
check('door_carry_cancel_invalidates_unconsumed_offer',()=>{const f=doorJourney();f.api.cancel();
    assert.equal(f.api.cover('tr:8',f.offer),null);});
check('door_carry_missing_F0_no_old_press_at_spawn',()=>{const f=doorJourney();f.arrive();f.cell.battleDoor=null;
    assert.equal(f.project(34),0);assert.equal(f.exit(34,true),false);f.project(35);assert.equal(f.exit(35,true),false);
    ++f.cell.pressSerial;assert.equal(f.exit(35,true),true);});
check('door_carry_door_boundary_jitter_does_not_rearm',()=>{const f=doorJourney();f.arrive();f.project(34);
    f.clip.inside=false;f.clip.x=31;f.project(35);f.clip.inside=true;f.clip.x=20;f.project(36);
    assert.equal(f.exit(36),false);});
check('door_carry_no_capability_uses_original_transition',()=>{const f=doorJourney();f.cell.doorCarryVersion=0;
    assert.equal(f.api.offer(f.destination,f.entrance),null);assert.equal(f.api.cover('tr:9',f.offer),null);});
function stageAdvance(origin, options={}) {
    const token={}, authored={source:false,base:0,handoffs:[],covers:0}, root={当前为战斗地图:true,
        返回基地(){authored.base++;},转场景记录数据(){}};
    const world={门1:{__battleDoorExit:token},允许通行:true}, optionsScene={};
    const owners={PlayerSceneLifecycle:{requestFade(frame){authored.handoffs.push(frame);return true;},
        requestDoor(frame,entrance,effect,keyboard){if(keyboard) authored.covers++;return true;}},
        LeeAssaultService:{canAdvance:()=>true},
        // 本夹具没有招募书局；执行真实 noteAdvance 的无活跃局分支。
        WastelandRecruitService:source.methods('scripts/类定义/org/flashNight/arki/scene/WastelandRecruitService.as',
            ['noteAdvance'],{current:()=>null})};
    const ports={_root:root,org:{flashNight:{arki:{scene:owners}}},isActive:true,isFinished:false,isFailed:false,
        currentStage:0,stageMode:'action',trace(){},isCleared:true,gameworld:world,
        currentStageInfo:{},stageInfoList:[{}, {basicInfo:optionsScene}],BattleDoorInput:{offer(){authored.covers++;return token;}}};
    if(options.intro) optionsScene.Intro={};
    if(options.final) ports.currentStage=1;
    if(options.auto) ports.currentStageInfo.autoAdvanceOnClear=true;
    if(options.warlord) ports.stageMode='warlord';
    const gate=source.methods(stagePath,['nextStage'],ports);
    gate.nextStage(origin==='manual'? token : origin==='stale'? {} : undefined);
    return authored;
}
check('door_carry_declared_only_by_matching_manual_gate',()=>{assert.equal(stageAdvance('manual').covers,1);
    for(const src of ['stale','script-or-mouse']) assert.equal(stageAdvance(src).covers,0);
    for(const kind of ['intro','auto','warlord','final']) assert.equal(stageAdvance('manual',{[kind]:true}).covers,0);
    assert.equal(stageAdvance('manual',{final:true}).base,1);});
const servicePath='scripts/类定义/org/flashNight/arki/ui/SceneTransitionService.as';
check('door_carry_v4_keeps_frozen_descriptor_through_hide',()=>{const seen=[],desc={runId:'run.1'};
    const owner={},world={__stageReturnWorldIdentity:owner},fade={_currentframe:30,play(){}},finished=[];
    const session={requestId:'tr:9',revision:3,phase:'reveal',doorCarry:desc,actionSent:false,fade,
        revealed:false,worldReady:true,readyWorld:world,readyIdentity:owner,targetScene:9};
    const ports={_root:{gameworld:world,淡出动画:fade},_session:session,_sequence:9,_retired:null,_lastRetiredSend:0,
        getTimer:()=>7,owns:()=>true,send:x=>{seen.push(x);return true;},
        BattleDoorInput:{finish(id,ok){finished.push([id,ok,fade._currentframe]);}},EventBus:{getInstance:()=>({publish(){}})},
        org:{flashNight:{dev:{PanelTiming:{finish(){}}},arki:{scene:{StageIntroService:{handleReceipt:()=>false}}}}}};
    const api=source.methods(servicePath,['publish','presented','clear'],ports);
    for(const phase of ['cover','loading','reveal']) {session.phase=phase;api.publish();}
    const receipt={requestId:'tr:9',revision:3,kind:'revealed'};
    api.presented(receipt);api.presented(receipt);
    fade._currentframe=36;api.clear();
    assert.deepEqual(seen.map(x=>x.version),[4,4,4,4]);
    assert.deepEqual(seen.map(x=>x.phase),['cover','loading','reveal','hide']);
    assert(seen.every(x=>x.doorCarry===desc));assert.deepEqual(finished,[['tr:9',true,30]]);});
const report={schema:'cf7.resource-transfer.source-tests.v1',evidenceTier:'node-source-extraction',
    boundary:'Production function extraction with memory ports. Not AVM1, native template readiness, compile or game E2E evidence.',
    cases:results.length,passed:results.length,results,sourceEvidence:source.evidence};
const output=process.argv[2];if(output) fs.writeFileSync(path.resolve(output),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({evidenceTier:report.evidenceTier,cases:report.cases,passed:report.passed,output}));
