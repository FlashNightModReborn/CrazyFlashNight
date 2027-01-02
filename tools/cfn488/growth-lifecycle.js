'use strict';
// Executes current production AS2 bodies with explicit memory/display/save ports.
// Node is not AVM1: timeline unloading, bytecode and real SOL/Host remain native gates.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const cp = require('node:child_process');
const assert = require('node:assert/strict');
const {createSource, eraseTypes} = require('../player-stat-refresh/source');
const repo = path.resolve(__dirname, '../..');
const source = createSource(repo);
const prefix = 'scripts/类定义/org/flashNight/';
const engine = 'scripts/引擎/引擎_lsy_等级与经验值.as';
const baseline = '9ea2a04af6b508eedc337e793954f28b1d137cc8';
const results = [];
const negativeControls = [];
function test(name, body) { body(); results.push({name, status:'passed'}); }
const E = l => Math.floor(13*l*l*l*l+500);
function environment(policy='immediate', old=false) {
    const counters = {projection:0, effects:0, saves:0, dirty:0, order:[]};
    const token = {};
    const hero = {hp:41,mp:7,hp满血值:100,mp满血值:50,等级:40,内力:1000,防御力:100,
        dispatcher:{},buffManager:{},__playerStatBody:{},_name:'hero',_x:10,_y:20};
    const root = {等级:40,经验值:E(40)-1,技能点数:3,基础身价值:10,身价:400,
        levelUpPolicy:policy,当前为战斗地图:true,savePath:'cf7_agent_growth_fixture',_saveExt:{bookRun:{}},
        控制目标:'hero',gameworld:{hero,__stageReturnWorldIdentity:{}},出战宠物id库:[],宠物mc库:[],宠物信息:[],
        难度等级:1,isChallengeMode(){return false;},存档系统:{dirtyMark:false},
        玩家信息界面:{主角经验值显示界面:{},刷新经验值显示(){},刷新hp显示(){},刷新mp显示(){}},
        主角hp显示界面:{刷新显示(){}},发布消息(){}};
    const coordinator = {contextToken:()=>token};
    const stat = {production:()=>coordinator,inputsReadable:()=>true,detachSceneBinding(){counters.order.push('detach');}};
    const recovery = {captureIntentOwner:()=>({context:token,actor:hero,body:hero.__playerStatBody,world:root.gameworld.__stageReturnWorldIdentity}),refresh(actor,level){counters.projection++;actor.等级=level;actor.hp=actor.hp满血值;actor.mp=actor.mp满血值;return {playEffect:true};}};
    const transaction = {markDirtyRequired(owner){assert(owner);owner.dirtyMark=true;counters.dirty++;},
        requestStrongSave(){counters.saves++;return false;}}; // failed save leaves committed memory facts
    const org = {flashNight:{arki:{scene:{},item:{PlayerAssetTransaction:transaction},unit:{PlayerStatRefreshCoordinator:stat,
        Action:{Regeneration:{LevelUpRecovery:recovery}}},camera:{},render:{},merc:{}},neur:{Server:{}}}};
    const dirty=source.methods(prefix+'neur/Server/SaveManager.as',['markDirty','markDirtyForOwner'],{
        _root:root,_dirtyGeneration:0,_dirtyMark:false,getInstance:()=>dirty});
    org.flashNight.neur.Server.SaveManager={markDirtyForOwner:dirty.markDirtyForOwner,
        getInstance:()=>({hasRewardCommitPending:()=>false,settingsWriteAllowed:()=>true})};
    const globals = {_root:root,org,Math,isFinite,isNaN,Number,trace(){},TargetCacheManager:{findHero:()=>hero},
        EffectSystem:{Effect(){counters.effects++;}},BookDefinition:{isCf6Route:r=>['historical','type61'].includes(r)}};
    org.flashNight.arki.scene.WastelandRecruitService={isBook:b=>b==='wasteland-recruit'};
    const book = source.methods(prefix+'arki/scene/BookRunService.as',['playerLevelLimit','playerLevelCapReached'],globals);
    org.flashNight.arki.scene.BookRunService=book;
    const rules = source.methods(prefix+'arki/unit/PlayerGrowthRules.as',
        ['whole','isDeferred','currentLimit','reachableLevel','experienceLevel','plan'],globals);
    org.flashNight.arki.unit.PlayerGrowthRules=rules;
    const text = old ? cp.execFileSync('git',['show',baseline+':'+engine],{cwd:repo,encoding:'utf8'}) : source.read(engine).text;
    vm.runInNewContext(eraseTypes(text),globals,{timeout:3000,filename:engine});
    // Record exact source identity even when the whole engine is loaded.
    if (!old) source.extract(engine,'_root.主角是否升级 =');
    return {root,hero,rules,counters,globals,org,token,coordinator,stat};
}
function state(e) {return [e.root.经验值,e.root.等级,e.root.技能点数,e.root.身价];}
function useActualRecovery(e) {
    // Actual LevelUpRecovery refresh/execute and BuffManagerInitializer.reset;
    // initialization coordinator and display containers remain memory ports.
    const g={...e.globals,context:e.token,claimedLevel:-1,latest:{phase:'completed'},queued:null};
    g.currentContext=()=>{g.context=e.coordinator.contextToken();return g.context;};
    e.org.flashNight.arki.scene.StageReturnFlow={worldIdentity:w=>w.__stageReturnWorldIdentity};
    e.coordinator.invalidate=()=>{};
    e.stat.beginOuterInitialization=actor=>{
        actor.__playerStatBody={};return {plan:{body:actor.__playerStatBody,complete:false}};
    };
    e.stat.endOuterInitialization=scope=>{scope.plan.complete=true;return {status:'applied'};};
    e.stat.failOuterInitialization=()=>{};
    e.org.flashNight.arki.unit.Action.Skill={ComboExecution:{finishCurrent(){}}};
    const reset=source.fn(prefix+'arki/unit/UnitComponent/Initializer/BuffManagerInitializer.as','function reset(',{
        ...e.globals,createManager:()=>({newManager:true})});
    e.hero.hasDressup=true;e.hero.buffManager={destroy(){e.counters.order.push('old_manager_destroy');}};
    e.hero.根据等级初始数值=()=>{e.counters.projection++;reset(e.hero);};
    const api=source.methods(prefix+'arki/unit/Action/Regeneration/LevelUpRecovery.as',
        ['captureIntentOwner','refresh','execute','outcome','unfinished','consumeEffect','resume'],g);
    e.org.flashNight.arki.unit.Action.Regeneration.LevelUpRecovery=api;
    return api;
}

function scene(e, rejected='') {
    const g=e.globals,root=e.root,log=e.counters.order;
    const ticket={frame:'wuxianguotu_1'};
    g.generation={};g.context=()=>e.token;
    g.SceneTransitionGuard={isCurrent:t=>t===ticket,ownsFade:t=>t===ticket};
    g.PlayerStatRefreshCoordinator=e.stat;
    const life=source.methods(prefix+'arki/scene/PlayerSceneLifecycle.as',['captureGrowthCleanup','commitGrowthCleanup'],g);
    life.captureCleanup=()=>rejected==='resource' ? false : null;
    life.cleanupFailureReason=()=> 'resource_invalid';life.cleanupFailureDetail=()=>'';
    life.abortCleanup=()=>log.push('abort');life.commitCleanup=()=>{log.push('resources_commit');return rejected!=='resource_commit';};
    e.org.flashNight.arki.scene.PlayerSceneLifecycle=life;
    e.org.flashNight.arki.scene.StageManager={instance:{currentStage:0,cancelWorldEntryAnimation(){}}};
    e.org.flashNight.arki.scene.StaticForegroundCache={endWorld(world){assert.equal(world,g.cleanupWorldIdentity);}};
    e.org.flashNight.arki.scene.WaveSpawnLedger={retireWorld(){}};
    e.org.flashNight.arki.camera.HorizontalScroller={sceneScope(){return {};},releaseScene(){return rejected!=='placement';}};
    e.org.flashNight.neur.Server.Issue205SourceProbe={disposing(){}};
    g.LootContainerService={expireScene:()=>({success:rejected!=='loot'})};
    g.SharedScenePlacement={returnSlot:()=>true,detached(){}};
    g.SceneCollisionManager={instance:null};g.SceneInteractionManager={instance:null};
    g.BoxInteractionArbiter={cleanup(){}};g.DepthManager={instance:null};
    g.cleanupWorldIdentity=root.gameworld.__stageReturnWorldIdentity;
    g.gameworld=root.gameworld;g.depthSpace={};g.depthManager=undefined;g.loadReceipts={};
    g.preflightCleanup=()=>rejected!=='preflight';g.publishSceneLifecycleDiagnostic=()=>{};
    g.gameworld.dispatcher={destroy(){log.push('dispatcher_destroy');}};
    g.gameworld.swapDepths=()=>{};g.gameworld.removeMovieClip=()=>{log.push('world_remove');root.gameworld=undefined;};
    root.getNextHighestDepth=()=>1;
    const original=root.提交经验成长;
    root.提交经验成长=function(force){log.push('growth_commit');return original(force);};
    const remove=source.fn(prefix+'arki/scene/SceneManager.as','function removeGameWorld(',g);
    return {ticket,life,remove:()=>remove.call({},ticket),g};
}

test('default immediate matches frozen engine on identical kill sequences',()=>{
    for (const level of [1,10,40,59,99,100]) {
        const current=environment(),old=environment('immediate',true);
        for (const e of [current,old]) {e.root.等级=level;e.root.经验值=level===1?0:E(level)-50;e.root.身价=level*10;}
        for(let i=0;i<250;i++) for(const e of [current,old]) e.root.经验值计算(1000,1000,40,60);
        assert.deepEqual(state(current),state(old));
        for(const k of ['projection','effects','saves']) assert.equal(current.counters[k],old.counters[k]);
    }
});
test('deferred yield matches immediate per kill without releasing level or SP',()=>{
    for (const level of [1,10,40,59,99]) {
        const immediate=environment(),deferred=environment('transition');
        for(const e of [immediate,deferred]) {e.root.等级=level;e.root.经验值=level===1?0:E(level)-50;e.root.身价=level*10;}
        for(let i=0;i<1000;i++) {
            immediate.root.经验值计算(2500,2500,level,60);deferred.root.经验值计算(2500,2500,level,60);
            assert.equal(deferred.root.经验值,immediate.root.经验值);
            assert.equal(deferred.root.等级,level);assert.equal(deferred.root.技能点数,3);
        }
        assert.equal(deferred.counters.projection,0);assert.equal(deferred.counters.effects,0);
        deferred.root.提交经验成长(true);assert.deepEqual(state(deferred),state(immediate));
    }
});
test('actual growth recovery preserves default full rebuild and never resurrects dead actor',()=>{
    for(const hp of [41,0,-7]) {
        const e=environment();useActualRecovery(e);e.hero.hp=hp;e.root.经验值=40000000;
        const manager=e.hero.buffManager;e.root.主角是否升级(40,40000000);
        assert.equal(e.root.等级,42);assert.equal(e.hero.等级,42);assert.equal(e.counters.projection,1);
        assert.notEqual(e.hero.buffManager,manager);assert.equal(e.counters.order.filter(x=>x==='old_manager_destroy').length,1);
        assert.equal(e.hero.hp,hp>0?100:hp);assert.equal(e.hero.mp,hp>0?50:7);assert.equal(e.counters.effects,1);
        e.hero.hp=13;e.root.主角是否升级(40,40000000);assert.equal(e.hero.hp,13);assert.equal(e.counters.effects,1);
    }
});
test('save callback actor or context replacement cannot receive old growth healing',()=>{
    for(const replace of ['actor','context']) {
        const e=environment();useActualRecovery(e);e.root.经验值=40000000;
        const born={hp:11,mp:2,__playerStatBody:{}};
        e.org.flashNight.arki.item.PlayerAssetTransaction.requestStrongSave=()=>{
            e.counters.saves++;
            if(replace==='actor') e.root.gameworld.hero=born;
            else e.coordinator.contextToken=()=>born.__playerStatBody;
        };
        e.root.主角是否升级(40,40000000);
        assert.equal(e.counters.saves,1);assert.equal(e.counters.projection,0);assert.equal(e.counters.effects,0);
        assert.equal(born.hp,11);assert.equal(e.hero.hp,41);assert.equal(e.root.技能点数,143);
    }
});
test('actual skill production bodies survive delayed XP without manager/actor mutation',()=>{
    const e=environment('transition'),g=e.globals,hero=e.hero;
    const buffs={};hero.buffManager={addBuff(b,k){buffs[k]=b;},addBuffImmediate(b,k){buffs[k]=b;}};
    g.PodBuff=function(property,calculation,value){Object.assign(this,{property,calculation,value});};
    g.MetaBuff=function(children,components,priority){Object.assign(this,{children,components,priority});};
    g.TimeLimitComponent=function(frames){this.frames=frames;};
    g.BuffCalculationType={ADD_POSITIVE:1,MULT_POSITIVE:2,MULT_NEGATIVE:3};
    const skills='scripts/逻辑/单位函数/单位函数_lsy_主角技能.as';
    for(const name of ['兴奋剂释放','铁布衫释放']) assert(source.fn(skills,'_root.技能函数.'+name+' =',g)(hero,10));
    const armor=source.fn(skills,'_root.技能函数.霸体减伤 =',g);
    armor(hero,50,0,'霸体');armor(hero,80,0,'觉醒霸体');
    assert.equal(Object.keys(buffs).length,4);
    const manager=hero.buffManager,dispatcher=hero.dispatcher,body=hero.__playerStatBody,snapshot=JSON.stringify(hero),buffSnapshot=JSON.stringify(buffs);
    e.root.经验值=40000000;e.root.主角是否升级(40,40000000);
    assert.equal(e.root.等级,40);assert.equal(hero.buffManager,manager);assert.equal(hero.dispatcher,dispatcher);assert.equal(hero.__playerStatBody,body);
    assert.equal(JSON.stringify(hero),snapshot);assert.equal(JSON.stringify(buffs),buffSnapshot);
});
test('first HUD sample after deferred growth uses the new interval even without a kill',()=>{
    const e=environment('transition'),r=e.root;
    r.经验值=40000000;r.主角是否升级(40,r.经验值);
    assert.equal(r.升级需要经验值,E(40));
    assert.equal(scene(e).remove(),true);
    const file=prefix+'arki/hud/PlayerHudService.as';
    const methods=source.methods(file,['finiteValue','text']);
    const body=source.extract(file,'function readVitals(').replace(/(,\s*\w+):(Number|Boolean|String)(?=\s*=)/g,'$1');
    const sample=vm.runInNewContext('('+body+')',{...methods,_root:r,rawGroups:{},
        poiseDetailsEnabled:false,poiseVisualsEnabled:false,shieldDetailsEnabled:false});
    const v=sample({shield:{}});
    assert.equal(v.level,42);assert.equal(v.sp,143);
    assert.deepEqual(Array.from(v.experience),[40000000,E(41),E(42)]);
    const refresh=source.fn('scripts/展现/UI交互/UI交互_fs_玩家信息界面.as','_root.UI系统.防御性刷新等级经验 =',e.globals);
    // The preceding role already set valid numeric thresholds. A slot change must still replace them.
    r.等级=35;r.经验值=0;refresh();
    assert.deepEqual(Array.from(sample({shield:{}}).experience),[0,E(34),E(35)]);
    assert.equal(e.counters.projection,0);
});
test('successful real SceneManager body commits once after teardown with no recovery',()=>{
    const e=environment('transition');e.root.经验值=40000000;const s=scene(e);
    assert.equal(s.remove(),true);assert.deepEqual(state(e),[40000000,42,143,420]);
    assert(e.counters.order.indexOf('growth_commit')>e.counters.order.indexOf('world_remove'));
    assert.equal(e.counters.projection,0);assert.equal(e.counters.effects,0);assert.equal(e.counters.saves,1);
    assert.equal(s.remove(),true);assert.equal(e.root.技能点数,143);assert.equal(e.counters.saves,1);
});
for (const rejection of ['loot','preflight','resource','placement']) test('cleanup '+rejection+' rejection never commits pending growth',()=>{
    const e=environment('transition');e.root.经验值=40000000;const before=state(e);const s=scene(e,rejection);
    assert.equal(s.remove(),false);assert.deepEqual(state(e),before);assert.equal(e.counters.saves,0);
    assert(!e.counters.order.includes('world_remove'));
});
test('candidate consumption barrier rejects teardown, no level/SP writes',()=>{
    const e=environment('transition');e.root.经验值=40000000;e.stat.inputsReadable=()=>false;
    const s=scene(e);assert.equal(s.remove(),false);assert.equal(e.root.等级,40);assert.equal(e.counters.saves,0);
});
test('pending reward candidate is not consumed by scene growth',()=>{
    const e=environment('transition');e.root.经验值=40000000;
    e.org.flashNight.neur.Server.SaveManager.getInstance=()=>({hasRewardCommitPending:()=>true,settingsWriteAllowed:()=>true});
    const s=scene(e);assert.equal(s.remove(),false);assert.equal(e.root.等级,40);assert.equal(e.counters.saves,0);
});
test('settings write recovery blocks new growth before teardown and at late commit',()=>{
    const e=environment('transition');e.root.经验值=40000000;
    let allowed=true;e.org.flashNight.neur.Server.SaveManager.getInstance=()=>({hasRewardCommitPending:()=>false,settingsWriteAllowed:()=>allowed});
    const s=scene(e),proof=s.life.captureGrowthCleanup(s.ticket);allowed=false;
    s.life.commitGrowthCleanup(proof);assert.equal(e.root.等级,40);
    assert.equal(s.remove(),false);assert(!e.counters.order.includes('world_remove'));assert.equal(e.root.技能点数,3);
});
test('dirty admission failure does not partially commit growth or abort finished teardown',()=>{
    const e=environment('transition');e.root.经验值=40000000;
    e.org.flashNight.arki.item.PlayerAssetTransaction.markDirtyRequired=()=>{throw Error('dirty failure');};
    assert.equal(e.root.提交经验成长(true),null);assert.deepEqual(state(e),[40000000,40,3,400]);
    const s=scene(e);assert.equal(s.remove(),true);assert.equal(e.root.等级,40);assert(!e.counters.order.includes('abort'));
});
test('return-base flag changes do not release deferred growth on the retiring world',()=>{
    const e=environment('transition');e.root.经验值=40000000;
    e.root.gameworld.__playerSceneGate={stage:0,world:e.root.gameworld.__stageReturnWorldIdentity,slot:e.root.savePath};
    e.root.当前为战斗地图=false;e.root.主角是否升级(40,40000000);
    assert.equal(e.root.等级,40);assert.equal(e.counters.projection,0);
    e.root.gameworld.__playerSceneGate.stage=-1;e.root.主角是否升级(40,40000000);
    assert.equal(e.root.等级,42);assert.equal(e.counters.projection,1);
});
test('save throw after completed teardown cannot abort resource transfer or repeat growth',()=>{
    const e=environment('transition');e.root.经验值=40000000;
    e.org.flashNight.arki.item.PlayerAssetTransaction.requestStrongSave=()=>{throw Error('injected save failure');};
    const s=scene(e);assert.equal(s.remove(),true);assert.equal(e.root.等级,42);
    assert.equal(e.root.技能点数,143);assert(!e.counters.order.includes('abort'));assert.equal(e.root.存档系统.dirtyMark,true);
});
test('projection failure cannot prevent strong-save attempt for committed growth',()=>{
    const e=environment();e.root.经验值=40000000;
    e.org.flashNight.arki.unit.Action.Regeneration.LevelUpRecovery.refresh=()=>{throw Error('injected pre-execute failure');};
    e.root.主角是否升级(40,40000000);assert.equal(e.root.等级,42);assert.equal(e.counters.saves,1);
    e.root.主角是否升级(40,40000000);assert.equal(e.root.技能点数,143);assert.equal(e.counters.saves,1);
});
test('new candidate during teardown retires consumption of captured growth',()=>{
    for(const owner of ['reward','projection']) {
        const e=environment('transition');e.root.经验值=40000000;const s=scene(e);
        const proof=s.life.captureGrowthCleanup(s.ticket);
        if(owner==='reward') e.org.flashNight.neur.Server.SaveManager.getInstance=()=>({hasRewardCommitPending:()=>true,settingsWriteAllowed:()=>true});
        else e.stat.inputsReadable=()=>false;
        s.life.commitGrowthCleanup(proof);assert.equal(e.root.等级,40);assert.equal(e.root.技能点数,3);assert.equal(e.root.经验值,40000000);
    }
});
test('resource commit rejection cannot consume pending levels',()=>{
    const e=environment('transition');e.root.经验值=40000000;const s=scene(e,'resource_commit');
    assert.equal(s.remove(),true);assert(e.counters.order.includes('world_remove'));
    assert.equal(e.root.等级,40);assert.equal(e.root.经验值,40000000);assert.equal(e.counters.saves,0);
});
test('deferred and below-threshold notifications do not allocate growth plans',()=>{
    for(const policy of ['immediate','transition']) {
        const e=environment(policy);let calls=0;const plan=e.rules.plan;e.rules.plan=(...args)=>{calls++;return plan(...args);};
        e.root.主角是否升级(e.root.等级,e.root.经验值);assert.equal(calls,0);
        if(policy==='transition') {e.root.经验值=40000000;e.root.主角是否升级(40,40000000);assert.equal(calls,0);}
    }
});
test('old context, same-slot reread, generation and stale fade retire the scene proof',()=>{
    for(const change of ['context','generation','fade','slot']) {
        const e=environment('transition');e.root.经验值=40000000;const s=scene(e);
        const proof=s.life.captureGrowthCleanup(s.ticket);
        if(change==='context') s.g.context=()=>({});
        if(change==='generation') s.g.generation={};
        if(change==='fade') s.g.SceneTransitionGuard.ownsFade=()=>false;
        if(change==='slot') e.root.savePath='other';
        s.life.commitGrowthCleanup(proof);assert.equal(e.root.等级,40);assert.equal(e.root.技能点数,3);
    }
});
test('repeated entry and unknown save never replay natural SP or recovery',()=>{
    const e=environment();e.root.经验值=40000000;
    e.root.主角是否升级(40,40000000);const saved=state(e);
    for(let i=0;i<5;i++) {e.root.主角是否升级(40,999999999);e.root.健身房主角是否升级();}
    assert.deepEqual(state(e),saved);assert.equal(e.counters.projection,1);assert.equal(e.counters.saves,1);assert.equal(e.counters.effects,1);
});
function basePrepare(e) {
    const g={...e.globals,generation:{},install(){},context:()=>e.coordinator.contextToken()};
    g.retire=()=>{g.generation={};};
    g.StageReturnFlow={worldIdentity:w=>w.__stageReturnWorldIdentity};
    g.StageRunSession={getRunAuthority:()=>({})};g.PlayerStatRefreshCoordinator=e.stat;
    e.org.flashNight.arki.scene.StageManager={instance:{getWarlordActionEncounterSnapshot:()=>undefined}};
    const prepare=source.fn(prefix+'arki/scene/PlayerSceneLifecycle.as','function prepareScene(',g);
    e.org.flashNight.arki.scene.PlayerSceneLifecycle={prepareScene:prepare};
    return {prepare,g};
}
test('cold base settles before spawn while midbattle restore keeps pending facts',()=>{
    for(const [kind,pending] of [['base',false],['stage',false],['base',true]]) {
        const e=environment('transition');e.root.经验值=40000000;e.root.当前为战斗地图=kind==='stage';
        if(kind==='stage') e.root.gameworld.__playerSceneGate={stage:2};
        e.org.flashNight.neur.Server.SaveManager.getInstance=()=>({hasRewardCommitPending:()=>pending,settingsWriteAllowed:()=>true});
        const {prepare}=basePrepare(e);assert.equal(prepare(e.root.gameworld,true),true);
        const settles=kind==='base'&&!pending;
        assert.equal(e.root.等级,settles?42:40);assert.equal(e.counters.projection,0);assert.equal(e.counters.effects,0);
        assert.equal(e.counters.saves,settles?1:0);assert.equal(e.root.经验值,40000000);
        prepare(e.root.gameworld,true);assert.equal(e.root.技能点数,settles?143:3);
    }
});
test('cold base save reentry cannot create a mixed-context spawn gate',()=>{
    for(const change of ['world','context','slot','generation']) {
        const e=environment('transition');e.root.经验值=40000000;e.root.当前为战斗地图=false;
        const before=e.root.gameworld;const {prepare,g}=basePrepare(e);
        e.org.flashNight.arki.item.PlayerAssetTransaction.requestStrongSave=()=>{
            if(change==='world') e.root.gameworld={__stageReturnWorldIdentity:{}};
            if(change==='context') e.coordinator.contextToken=()=>before;
            if(change==='slot') e.root.savePath='replacement';
            if(change==='generation') g.generation={};
        };
        assert.equal(prepare(before,true),false);assert.equal(before.__playerSceneGate,undefined);
    }
});
test('real hero-loading entries stop when scene preparation became stale',()=>{
    const e=environment();e.org.flashNight.arki.scene.PlayerSceneLifecycle={prepareScene:()=>false};
    e.stat.beginSceneInitialization=()=>assert.fail('stale preparation cannot begin initialization');
    for(const name of ['加载我方人物','加载主角和战宠']) {
        const fn=source.fn('scripts/逻辑/关卡系统/关卡系统_lsy_场景转换.as','_root.'+name+' =',e.globals);
        assert.equal(fn(10,20),false);
    }
});
test('settings switch has no effect until next production growth entry',()=>{
    const e=environment('transition');e.root.经验值=40000000;e.root.主角是否升级(40,40000000);
    e.root.levelUpPolicy='immediate';assert.equal(e.root.等级,40);assert.equal(e.counters.projection,0);
    e.root.主角是否升级(40,40000000);assert.equal(e.root.等级,42);assert.equal(e.counters.projection,1);
});
test('challenge mode and bookRun defer in combat while preserving mode caps, low-XP loadouts and challenge SP',()=>{
    for(const [book,level,cap] of [['cf6-sting',59,60],['wasteland-recruit',19,20],['repair-campus',59,100],['lee-trial',35,100],['cowboy-test',40,100]]) {
        const e=environment('transition');Object.assign(e.root,{等级:level,经验值:1e12});
        e.root._saveExt.bookRun={bookId:book,routeId:'historical',slot:e.root.savePath};
        assert.equal(e.rules.isDeferred(),true);
        assert.equal(e.rules.currentLimit(),cap);
        assert.equal(e.rules.experienceLevel(),cap);
        e.root.主角是否升级(level,e.root.经验值);
        assert.equal(e.root.等级,level);assert.equal(e.counters.projection,0);assert.equal(e.counters.saves,0);
        assert.equal(scene(e).remove(),true);
        assert.equal(e.root.等级,cap);assert.equal(e.counters.projection,0);assert.equal(e.counters.saves,1);
        e.root.经验值=0;assert.equal(e.rules.reachableLevel(cap,0,cap),cap);
    }
    const e=environment('transition');e.root.isChallengeMode=()=>true;e.root.经验值=40000000;
    assert.equal(e.rules.isDeferred(),true);
    e.root.主角是否升级(40,40000000);
    assert.equal(e.root.等级,40);assert.equal(e.root.技能点数,3);assert.equal(e.counters.projection,0);assert.equal(e.counters.saves,0);
    assert.equal(scene(e).remove(),true);
    assert.equal(e.root.等级,42);assert.equal(e.root.技能点数,33);assert.equal(e.counters.projection,0);assert.equal(e.counters.saves,1);
    const immediateChallenge=environment('immediate');immediateChallenge.root.isChallengeMode=()=>true;immediateChallenge.root.经验值=40000000;
    immediateChallenge.root.主角是否升级(40,40000000);
    assert.equal(immediateChallenge.root.等级,42);assert.equal(immediateChallenge.root.技能点数,33);assert.equal(immediateChallenge.counters.projection,1);
});
test('task and gym planners use actual production bodies and preserve their owner boundary',()=>{
    const e=environment('transition');e.root.经验值=40000000;
    const task=source.fn(prefix+'arki/task/TaskRewardCommit.as','function applyGrowth(',{...e.globals,RewardStashStore:{whole:e.rules.whole}});
    assert(task());assert.equal(e.root.等级,40);assert.equal(e.counters.projection,0);assert.equal(e.counters.saves,0);
    e.root.当前为战斗地图=false;assert(task());assert.deepEqual(state(e),[40000000,42,143,420]);assert(task());assert.equal(e.root.技能点数,143);
    const gym=source.fn(prefix+'arki/ui/GymTrainingPanelService.as','function planLevelGrowth(',e.globals);
    e.root.等级=99;const plan=gym(1e12);assert.equal(plan.level,100);assert.equal(plan.skillPoints,100);assert.equal(e.root.等级,99);
});
test('invalid progression and safe integer overflow are refused without partial writes',()=>{
    for(const value of [NaN,Infinity,-1,1.5,9007199254740992]) {
        const e=environment();e.root.经验值=value;const level=e.root.等级,sp=e.root.技能点数;
        assert.equal(e.root.提交经验成长(true),null);assert.equal(e.root.等级,level);assert.equal(e.root.技能点数,sp);
    }
    const e=environment();e.root.经验值=40000000;e.root.技能点数=9007199254740991;
    assert.equal(e.root.提交经验成长(true),null);assert.equal(e.root.等级,40);
});
test('no pending growth does not save, rebuild, heal or create a cleanup proof',()=>{
    const e=environment('transition'),s=scene(e);
    assert.equal(s.life.captureGrowthCleanup(s.ticket),null);e.root.主角是否升级(40,e.root.经验值);
    assert.equal(e.counters.projection,0);assert.equal(e.counters.saves,0);assert.equal(e.hero.hp,41);assert.equal(e.hero.mp,7);
});
test('negative control detects repeated SP when committed-level watermark is removed',()=>{
    const e=environment();e.root.经验值=40000000;
    const body=source.extract(engine,'_root.提交经验成长 =');
    const bad=body.replace('_root.等级 = 计划.level;', '// injected fault: level watermark omitted');
    assert.notEqual(bad,body);e.root.提交经验成长=vm.runInNewContext('('+bad+')',e.globals);
    e.root.提交经验成长(true);const once=e.root.技能点数;e.root.提交经验成长(true);
    assert.throws(()=>assert.equal(e.root.技能点数,once));
    negativeControls.push({fault:'omit_level_watermark',firstSP:once,repeatedSP:e.root.技能点数,detected:true});
});
test('negative control detects growth moved ahead of rejectable scene teardown',()=>{
    const e=environment('transition');e.root.经验值=40000000;const s=scene(e,'placement');
    const file=prefix+'arki/scene/SceneManager.as';const body=source.extract(file,'function removeGameWorld(');
    const bad=body.replace('var releasedIdentity', 'org.flashNight.arki.scene.PlayerSceneLifecycle.commitGrowthCleanup(growthProof); var releasedIdentity');
    assert.notEqual(bad,body);const run=vm.runInNewContext('('+bad+')',s.g);
    assert.equal(run.call({},s.ticket),false);assert.throws(()=>assert.equal(e.root.等级,40));
    negativeControls.push({fault:'commit_before_rejectable_release',levelAfterRejectedScene:e.root.等级,detected:true});
});
const report={schema:'cfn488.growth-source.v1',baseline,evidenceTier:'node-production-source-with-memory-ports',
    limitation:'Buff constructors/manager storage, save/scene display/initialization coordinator ports are doubles; real skill, LevelUpRecovery refresh/execute, BuffManagerInitializer reset and SceneManager order execute. This is not AVM1, actual CS6, native Host, SOL durability or full skill timeline evidence.',
    results,negativeControls,sourceEvidence:source.evidence};
const dest=process.argv.indexOf('--json');if(dest>=0) fs.writeFileSync(process.argv[dest+1],JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({suite:'growth-lifecycle',passed:results.length,failed:0}));
