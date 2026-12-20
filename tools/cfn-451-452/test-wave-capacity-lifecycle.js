'use strict';

// Production WaveSpawner/ledger/parser/deinitializer and BOTH frame death paths.
// Display attach/remove and external reward sinks are ports. No test decrements
// capacity and no replacement admission algorithm is used. AVM1 name retargeting,
// Adobe compilation and native timeline ordering still require the native suite.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const cp = require('node:child_process');
const crypto = require('node:crypto');
const {createFixture} = require('./source-fixture');
const {ROOT} = require('../cfn-396/as2-source-runtime');
const {functionBody, eraseTypes} = require('../cf6-soldier-assets/offline/as2-source');
const BASE = 'scripts/类定义/org/flashNight/';
const ENEMY = 'scripts/逻辑/单位函数/单位函数_lsy_敌人模板迁移.as';
const PLAYER = 'scripts/逻辑/单位函数/单位函数_fs_aka_玩家模板迁移.as';
const LOADER = 'scripts/逻辑/关卡系统/关卡系统_lsy_场景转换.as';
const arg = name => process.argv.includes(name) ? process.argv[process.argv.indexOf(name)+1] : undefined;
const sourceRef = arg('--baseline-ref');
let passed = 0;
const scenarios = [], sourceMap = new Map();
function check(ok, label) { assert.ok(ok, label); passed++; }
function scenario(name, run) { const before=passed;run();scenarios.push({name,passed:passed-before}); }

function loadFrame(f, file, lhs, unitScope=false, reference=sourceRef) {
    const bytes = reference ? cp.execFileSync('git',['show',reference+':'+file],{cwd:ROOT}) : fs.readFileSync(path.join(ROOT,file));
    const source = bytes.toString('utf8');
    const begin = source.indexOf(lhs + ' = function');
    assert.ok(begin>=0, 'frame assignment exists: '+lhs);
    let body = functionBody(source.slice(begin).replace(/^.*?=\s*function\(/,'member=function('), 'member');
    // One existing fully qualified annotation in the player death function.
    body = body.replace(/:\s*org\.flashNight\.[A-Za-z0-9_.]+/g, '');
    body = eraseTypes(body,['FragmentAnimator','StaticDeinitializer','UnitUtil']);
    if (unitScope) {
        const open=body.indexOf('{');
        body=body.slice(0,open+1)+'with(this){'+body.slice(open+1,-1)+'}}';
    }
    const fn=vm.runInContext('('+body+')',f.c,{filename:file});
    sourceMap.set(file+'@'+(reference||'candidate'),{path:file,sourceRef:reference||'working-tree',sha256:crypto.createHash('sha256').update(bytes).digest('hex')});
    return fn;
}

function fixture() {
    const f=createFixture({sourceRef});
    const {r,c,rt,world,facts}=f;
    Object.assign(facts,{xp:0,drops:0,coins:0,corpses:0,removed:0,ai:0,retired:0,down:0,actionRelease:0,attachAttempts:0});
    c.EventCoordinator.addUnloadCallback=(unit,fn)=>(unit.__unloads||(unit.__unloads=[])).push(fn);
    rt.setPackage('org.flashNight.arki.unit.Action.Input.EnemyActionRuntime',{releaseUnit(){facts.actionRelease++;}});
    rt.setPackage('org.flashNight.arki.unit.Action.Shoot.EnemyDualGunService',{stopForUnit(){}});
    rt.setPackage('org.flashNight.arki.unit.Action.Skill.ComboExecution',{finishCurrent(){}});
    rt.setPackage('org.flashNight.arki.unit.UnitBattleRecord',{
        onDown(){facts.down++;},onRetire(){facts.retired++;}});
    c.TargetCacheManager={removeUnit(){}};
    c.AdaptiveShield=function(){};
    c.WeatherSystem={getInstance:()=>({expTimeMultiplier:1})};
    c.FragmentAnimator={stopAnimation(){}};
    rt.load(BASE+'arki/unit/UnitUtil.as');
    rt.load(BASE+'arki/unit/UnitComponent/Deinitializer/StaticDeinitializer.as');
    rt.load(BASE+'arki/unit/UnitComponent/Initializer/ComponentInitializer.as');
    r.敌人动作={handleDeath:()=>false};
    r._saveExt={bookRun:{}};
    r.控制目标='hero';r.同伴数=0;
    r.最大等级=100;r.等级=20;r.经验值=0;
    r.__waveSpawnDiagnostics=true;
    r.经验值计算=()=>{facts.xp++;};r.主角是否升级=()=>{};
    r.效果=()=>{};
    r.add2map=unit=>{facts.corpses++;if(facts.onCorpse)facts.onCorpse(unit);};
    c.org.flashNight.arki.scene.PlayerSceneLifecycle.prepareSpawn=()=>{};
    const enemyDeath=loadFrame(f,ENEMY,'_root.敌人函数.死亡检测',true);
    const playerDeath=loadFrame(f,PLAYER,'_root.主角函数.死亡检测',true);
    const enemyXp=loadFrame(f,ENEMY,'_root.敌人函数.计算经验值',true);
    const playerXp=loadFrame(f,PLAYER,'_root.主角函数.计算经验值',true);
    r.敌人函数={死亡检测:enemyDeath};r.主角函数={死亡检测:playerDeath};
    if(!sourceRef) {
        r.敌人函数.释放波次计数=loadFrame(f,ENEMY,'_root.敌人函数.释放波次计数');
        r.敌人函数.转移波次容量=loadFrame(f,ENEMY,'_root.敌人函数.转移波次容量');
    }
    r.加载游戏世界人物=loadFrame(f,LOADER,'_root.加载游戏世界人物');
    function unit(name, init={}, template='enemy') {
        const u=Object.assign(rt.plain({_name:name,hp:100,hp满血值:100,最小经验值:1,最大经验值:2,等级:1,
            状态:'站立',已加经验值:false,已删除:false,用户ID:null,死亡撤退:false,兵种:'test',
            man:{},人物文字信息:{},新版人物文字信息:{}}),init,{_parent:world,__dmOwner:{}});
        u.用户ID=undefined;u.man.stop=()=>{};
        u.击倒呐喊=()=>{};
        u.随机掉钱=()=>{facts.coins++;};u.掉落物判定=()=>{facts.drops++;};
        u.计算经验值=template==='player'?playerXp:enemyXp;
        u.死亡检测=template==='player'?playerDeath:enemyDeath;
        u.unitAI={destroy(){facts.ai++;}};
        u.dispatcher=new c.EventDispatcher();
        u.removeMovieClip=function(){
            facts.removed++;
            if(world[name]===this)delete world[name];
            const callbacks=(this.__unloads||[]).slice().reverse();
            for(const callback of callbacks)callback.call(this);
        };
        world[name]=u;
        // Real ComponentInitializer's captured identity/StaticDeinitializer path.
        c.EventCoordinator.addUnloadCallback(u,c.ComponentInitializer.unloadUnit(u,{confirmUnload(){}},u.__dmOwner));
        return u;
    }
    world.attachMovie=function(id,name,depth,init){
        facts.attachAttempts++;
        if(facts.attachThrows)throw Error('attach-fixture-error');
        if(facts.attachFails)return undefined;
        if(world[name])world[name].removeMovieClip();
        const born=unit(name,init,facts.template||'enemy');facts.births.push(born);
        if(facts.onAttach)facts.onAttach(born);
        return born;
    };
    world.门1={_x:200,_y:300,_width:60,_height:40};
    f.unit=unit;
    f.spawn=(index=1,wave=0,remaining=1,ordinal=0)=>f.sp.spawn(f.info.waveInfo[wave][index].Attribute,index,wave,remaining,ordinal);
    f.point=(max=1)=>{
        const p=rt.plain({_name:'p'+f.manager.spawnPoints.length,QuantityMax:max,Hide:false,NoCount:false,
            _x:350,_y:250,僵尸型敌人总个数:0,僵尸型敌人场上实际人数:0,友军场上实际人数:0});
        world[p._name]=p;f.manager.spawnPoints.push(p);return p;
    };
    for(const s of rt.sources)sourceMap.set(s.path,s);
    return f;
}

if(require.main===module) {
if(sourceRef) {
    scenario('baseline failed birth falsely commits live count',()=>{
        const f=fixture();f.point(2);const e=f.entry({SpawnIndex:0});f.start([f.wave([e])]);
        f.facts.attachFails=true;
        check(f.spawn()===true && f.world.p0.僵尸型敌人场上实际人数===1,'baseline false-positive admission reproduced');
    });
    scenario('baseline live retreat leaks ally point capacity',()=>{
        const f=fixture();const p=f.point(1);f.start([f.wave([f.entry({SpawnIndex:0,Attribute:{兵种名:'ally',名字:'友军',是否为敌人:false}})])]);
        check(f.spawn()===true,'baseline ally born');f.facts.births[0].removeMovieClip();
        check(p.友军场上实际人数===1,'baseline nondeath unload leaves occupied capacity');
    });
} else {
    scenario('strict parser, parameter faction precedence and neutral compatibility',()=>{
        const f=fixture();
        for(const value of [0,1,6,2147483647])check(f.c.StageInfo.parseBasicInfo(f.rt.plain({BasicInformation:{Environment:{},AllyQuantityMax:value}})).AllyQuantityMax===value,'valid cap '+value);
        check(f.c.StageInfo.parseBasicInfo(f.rt.plain({BasicInformation:{Environment:{}}})).AllyQuantityMax===0,'missing cap stays unlimited');
        for(const value of [null,'','  ','4',true,-1,1.5,2147483648,NaN,Infinity]) {
            const data=f.rt.plain({BasicInformation:{Environment:{}}});data.BasicInformation.AllyQuantityMax=value;
            assert.throws(()=>f.c.StageInfo.parseBasicInfo(data));passed++;
        }
        for(const [raw,want] of [[true,1],['true',1],[false,-1],['false',-1],[null,0],['null',0],['',0],[undefined,0]]) {
            const e=f.entry();e.Attribute.是否为敌人=raw;check(f.c.WaveSpawnLedger.faction(e)===want,'tri-state '+raw);
        }
        const data=f.rt.plain({Enemy:{spritename:'ally',Name:'参数覆盖',IsHostile:true,Quantity:1,Interval:100,Delay:0,SpawnIndex:'left',Parameters:'是否为敌人:false'}});
        const e=f.c.StageInfo.parseEnemyGroup(f.c.ObjectUtil.toArray(data.Enemy))[0];e.TriggerEvent={};
        check(e.Parameters.是否为敌人===false && f.c.WaveSpawnLedger.faction(e)===-1,'parameter string parsed once and overrides IsHostile');
        f.start([f.wave([e])]);check(f.world.地图.僵尸型敌人总个数===0 && f.spawn() && f.facts.births[0].是否为敌人===false,'registration and actual spawn share parameter faction');
    });
    scenario('global plus local cap, independent enemies, explicit exemption, no clone on reject',()=>{
        const f=fixture();const p=f.point(1);f.info.basicInfo.AllyQuantityMax=2;
        const ally=extra=>f.entry({Attribute:{兵种名:'ally',名字:'友军',是否为敌人:false},...extra});
        f.start([f.wave([ally({SpawnIndex:0,Quantity:2}),ally({SpawnIndex:'right'}),f.entry({SpawnIndex:0}),ally({InstanceName:'named'}),ally({AllyCapacityExempt:true,InstanceName:'actor'})])]);
        check(f.spawn(1,0,2) && !f.spawn(1,0,1),'local cap blocks same-side second unit');
        check(f.spawn(2) && f.spawn(3),'other line ally and same-point enemy each admitted');
        const clone=f.c.ObjectUtil.clone;let clones=0;f.c.ObjectUtil.clone=function(){clones++;return clone.apply(this,arguments);};
        check(!f.spawn(4) && clones===0,'named ordinary unit does not bypass cap; rejected path never clones');
        check(f.spawn(5) && f.world.__waveSpawnLedger.allies===2 && f.world.__waveSpawnLedger.totalAllies===3,'explicit actor excluded from shared budget but included in wave ally observation');
        const first=f.facts.births[0];first.是否为敌人=true;first.产生源='other';first.removeMovieClip();
        check(p.友军场上实际人数===0 && p.僵尸型敌人场上实际人数===1 && f.world.__waveSpawnLedger.allies===1,'live retreat uses immutable original ally/source');
        check(f.spawn(4),'retreat releases room for named ordinary reinforcement');
    });
    scenario('all original spawn directions and fixed coordinates use the shared ledger',()=>{
        const f=fixture();f.info.basicInfo.AllyQuantityMax=20;
        const entries=['left','right','front','back','door'].map(SpawnIndex=>f.entry({SpawnIndex,Attribute:{兵种名:'ally',名字:SpawnIndex,是否为敌人:false}}));
        entries.push(f.entry({SpawnIndex:'left',x:777,y:222,Attribute:{兵种名:'ally',名字:'fixed',是否为敌人:false}}));
        f.start([f.wave(entries)]);for(let i=1;i<=entries.length;i++)check(f.spawn(i),'admit line '+i);
        check(f.facts.births.every(x=>Number.isFinite(x._x)&&Number.isFinite(x._y)),'all coordinates resolved');
        const fixed=f.facts.births.at(-1),door=f.facts.births[4];
        check(fixed._x===777 && fixed._y===222 && door._x===230 && door._y===320,'authored fixed position and door geometry preserved');
        check(f.world.__waveSpawnLedger.allies===6,'all six routes share capacity');
    });
    scenario('failed/throwing/synchronously retired births never commit, Noah only retries explicit gate',()=>{
        for(const mode of ['attachFails','attachThrows','retire','world-replace','close']) {
            const f=fixture();f.start([f.wave([f.entry()])]);const ledger=f.world.__waveSpawnLedger;
            if(mode==='retire')f.facts.onAttach=u=>f.c.StaticDeinitializer.deInitializeUnit(u);
            else if(mode==='close')f.facts.onAttach=u=>{u.hp=0;f.sp.close();};
            else if(mode==='world-replace')f.facts.onAttach=()=>{f.r.gameworld={};f.world.__stageReturnWorldIdentity={};};
            else f.facts[mode]=true;
            check(!f.spawn() && ledger.committed===0 && ledger.reserved===0 && f.world.地图.僵尸型敌人场上实际人数===0,'no phantom birth: '+mode);
            check(f.facts.failures===(['world-replace','close'].includes(mode)?0:1),'fail-safe only in still-current world: '+mode);
            if(mode==='close')check(f.facts.removed===1 && f.facts.xp===0 && f.facts.ai===1,'cancelled uncommitted birth is retired without rewards or a ghost body');
        }
        const f=fixture();f.world.__noahMotherEncounter={acceptSpawn:()=>false,registered(){},requiredCount:()=>0};f.start([f.wave([f.entry()])]);
        check(!f.spawn() && f.facts.failures===0 && f.facts.attachAttempts===0 && f.world.地图.僵尸型敌人总个数===1,'Noah explicit refusal retains pending quota without attach');
        f.world.__noahMotherEncounter.acceptSpawn=()=>true;f.facts.attachFails=true;
        check(!f.spawn() && f.facts.failures===1,'missing linkage inside Noah is permanent failure rather than infinite retry');
    });
    scenario('synchronous reentry reservation and idempotent commit',()=>{
        const f=fixture();f.info.basicInfo.AllyQuantityMax=1;f.start([f.wave([f.entry({Quantity:2,Attribute:{兵种名:'ally',名字:'ally',是否为敌人:false}})])]);
        let reentered;f.facts.onAttach=()=>{f.facts.onAttach=null;reentered=f.spawn(1,0,1);};
        check(f.spawn(1,0,2) && reentered===false && f.facts.births.length===1,'reservation covers synchronous attach reentry');
        const u=f.facts.births[0];check(f.c.WaveSpawnLedger.commit(u.__waveSpawnTicket,u) && f.world.__waveSpawnLedger.allies===1,'repeat commit does not inflate alive');
    });
    scenario('enemy death, rewards, remainMovie and deinit fallback are separately idempotent',()=>{
        const f=fixture();f.start([f.wave([f.entry({Quantity:3})])]);f.spawn(1,0,3);const u=f.facts.births[0];
        u.hp=0;u.死亡检测({remainMovie:true});u.死亡检测({});f.c.StaticDeinitializer.deInitializeUnit(u);
        check(f.facts.xp===1 && f.facts.drops===1 && f.facts.coins===1 && f.facts.corpses===0 && f.facts.removed===0,'remainMovie rewards once, retains display, no corpse');
        check(f.facts.ai===1 && u._deInitialized && f.world.地图.僵尸型敌人场上实际人数===0 && f.world.地图.僵尸型敌人总个数===2,'business retire releases once and preserves unspawned hostile quota');
        f.spawn(1,0,2);const v=f.facts.births[1];v.hp=0;v.死亡检测({});
        check(f.facts.corpses===1 && f.facts.removed===1 && f.facts.ai===2 && f.facts.xp===2,'normal death/unload does not produce a second corpse or reward');
        f.spawn(1,0,1);const w=f.facts.births[2];w.hp=0;f.c.StaticDeinitializer.deInitializeUnit(w);
        check(f.facts.xp===3 && f.facts.corpses===1 && f.facts.removed===1 && f.world.地图.僵尸型敌人总个数===0,'zeroHP deinit fallback rewards but never starts another remove or corpse');
    });
    scenario('player-template ally and hostile death, prior XP flag and remainMovie',()=>{
        for(const hostile of [false,true]) {
            const f=fixture();f.facts.template='player';f.info.basicInfo.AllyQuantityMax=1;
            f.start([f.wave([f.entry({Attribute:{兵种名:'player',名字:'NPC',是否为敌人:hostile}})])]);f.spawn();
            const u=f.facts.births[0];u.hp=0;u.死亡检测({remainMovie:true});u.死亡检测({});
            check(f.facts.ai===1 && f.facts.down===1 && f.facts.retired===1 && f.facts.removed===0,'player-template retain-display retires once '+hostile);
            check(f.facts.xp===(hostile?1:0) && f.world.__waveSpawnLedger.allies===0 && f.sp.getEnemyCount()===0,'player-template faction reward and capacity '+hostile);
        }
        const f=fixture();f.facts.template='player';f.start([f.wave([f.entry()])]);f.spawn();const u=f.facts.births[0];u.已加经验值=true;u.hp=0;u.死亡检测({});
        check(f.facts.xp===0 && f.facts.removed===1 && f.facts.ai===1,'prior XP does not block NPC retirement or pay twice');
    });
    scenario('unregistered actors, legacy custom source and old source identity',()=>{
        const f=fixture();const p=f.point(2);f.start([f.wave([f.entry({SpawnIndex:0})])]);
        const actor=f.unit('event',{是否为敌人:true,产生源:'p0'});actor.hp=0;actor.死亡检测({});
        check(p.僵尸型敌人总个数===1 && p.僵尸型敌人场上实际人数===0,'unregistered actor cannot steal pending wave quota before first birth');
        f.world.arena={僵尸型敌人场上实际人数:0,僵尸型敌人总个数:0};const legacy=f.unit('arenaGuy',{是否为敌人:true,产生源:'arena'});
        legacy.hp=0;legacy.死亡检测({});f.c.WaveSpawnLedger.releaseLegacyDeath(legacy,false);
        check(f.world.arena.僵尸型敌人总个数===-1 && f.world.arena.僵尸型敌人场上实际人数===-1,'custom negative-count arena contract retained exactly once');
        const g=fixture();g.info.basicInfo.AllyQuantityMax=1;g.start([g.wave([g.entry({Attribute:{兵种名:'ally',名字:'ally',是否为敌人:false}})])]);g.spawn();
        const u=g.facts.births[0],oldOwner=g.world.地图.__waveSpawnSource;
        g.world.地图.__waveSpawnSource={};g.world.地图.友军场上实际人数=99;u.removeMovieClip();
        check(g.world.地图.友军场上实际人数===99 && g.world.__waveSpawnLedger.allies===0,'changed source token protects replacement counters without leaking world capacity');
        check(oldOwner.allyReserved===0,'retired source has no reservation');
    });
    scenario('captured old world unload and scene teardown do not target new counters or events',()=>{
        const f=fixture();f.start([f.wave([f.entry({InstanceName:'named'})])]);f.spawn();const u=f.facts.births[0];
        const callbacks=u.__unloads.slice();u.hp=0;f.c.WaveSpawnLedger.retireWorld(f.world);
        f.c.StaticDeinitializer.deInitializeUnit(u);
        check(f.facts.xp===0 && !f.facts.events.some(e=>e[0]==='UnitRemoved'),'teardown suppresses old world death rewards and UnitRemoved');
        const newer=f.rt.plain({__stageReturnWorldIdentity:{},地图:{僵尸型敌人总个数:7,僵尸型敌人场上实际人数:7}});
        f.r.gameworld=newer;for(const fn of callbacks)fn.call(u);
        check(newer.地图.僵尸型敌人总个数===7 && newer.地图.僵尸型敌人场上实际人数===7,'old callback cannot decrement new world');
    });
    scenario('noCount body handoff transfers one ticket; previous unload cannot settle successor',()=>{
        for(const hostile of [true,false]) {
            const f=fixture();f.start([f.wave([f.entry({Attribute:{兵种名:'shape',名字:'shape',是否为敌人:hostile}})])]);f.spawn();const u=f.facts.births[0];
            const successor=f.unit('next',{是否为敌人:hostile,产生源:'misleading'});
            check(f.r.敌人函数.转移波次容量(u,successor),'valid successor handoff '+hostile);
            u.hp=0;u.死亡检测({noCount:true,noCorpse:true});
            check(hostile?f.world.地图.僵尸型敌人总个数===1:f.world.__waveSpawnLedger.allies===1,'old noCount body preserves logical capacity '+hostile);
            successor.hp=0;successor.死亡检测({});u.removeMovieClip();
            check(f.world.地图.僵尸型敌人总个数===0 && f.world.__waveSpawnLedger.allies===0,'successor settles exactly once '+hostile);
        }
        const f=fixture();f.start([f.wave([f.entry()])]);f.spawn();const old=f.facts.births[0];
        const successor=f.unit('early-dead',{是否为敌人:true,产生源:'地图'});successor.hp=0;successor.死亡检测({remainMovie:true});
        check(f.r.敌人函数.转移波次容量(old,successor) && f.sp.getEnemyCount()===0,'already initialized/retired successor consumes terminal quota rather than trapping old body');
    });
    scenario('legacy raw-writing death body cannot corrupt ordinary wave authority',()=>{
        const f=fixture();const p=f.point(2);f.start([f.wave([f.entry({SpawnIndex:0,Quantity:2})])]);
        f.spawn(1,0,2);f.spawn(1,0,1);const u=f.facts.births[0];
        const oldDeath=loadFrame(f,ENEMY,'_root.敌人函数.死亡检测',true,'0f9229fa13f1777dd849354b5f804e9a22e7989d');
        let during;
        f.facts.onCorpse=()=>{during=f.sp.getEnemyCount();};
        u.hp=0;oldDeath.call(u,{});
        check(during===2 && f.sp.getEnemyCount()===1 && p.僵尸型敌人总个数===1 && p.僵尸型敌人场上实际人数===1,'actual old death raw decrement plus current unload settles exactly one ticket');
        check(p.__waveSpawnSource.hostileAlive===1 && p.__waveSpawnSource.hostileTotal===1,'ordinary object remains truth despite legacy public writes');
        const next=f.facts.births[1];next.hp=0;oldDeath.call(next,{});
        check(f.sp.getEnemyCount()===0 && p.僵尸型敌人总个数===0 && p.僵尸型敌人场上实际人数===0,'both legacy deaths complete without negatives or phantom quota');
    });
    scenario('callback replacement guards and legacy finalizer compatibility',()=>{
        const f=fixture();f.start([f.wave([f.entry({InstanceName:'eventUnit'})])]);f.spawn();const u=f.facts.births[0];
        let destroyed=0;
        f.world.dispatcher.subscribe('UnitRemoved',()=>{u.__dmOwner={};u.buffManager={destroy(){destroyed++;}};u.dispatcher={destroy(){destroyed++;}};},null);
        f.c.StaticDeinitializer.deInitializeUnit(u);
        check(destroyed===0,'UnitRemoved rebind cannot destroy successor buff/dispatcher');
        for(const template of ['enemy','player']) {
            const g=fixture();g.facts.template=template;g.start([g.wave([g.entry()])]);g.spawn();const v=g.facts.births[0];
            g.facts.onCorpse=()=>{v.__dmOwner={};};v.hp=0;v.死亡检测({});
            check(g.facts.removed===0,'corpse callback replacement protected in '+template+' template');
        }
        const h=fixture();h.start([h.wave([])]);const legacy=h.unit('legacy',{是否为敌人:true});let called=0;
        legacy.hp=0;legacy.已加经验值=true;legacy.死亡检测=()=>{called++;};h.c.StaticDeinitializer.deInitializeUnit(legacy);
        check(called===0,'unknown legacy finalizer retains prior XP guard');
    });
    scenario('production DeathEventComponent still publishes protected actor death before terminal retirement',()=>{
        const f=fixture();
        f.c.ArmorBreakZombieController={tryIntercept:()=>false};
        f.c.ImpactStateHandler={flushPendingDiagnostics(){},shouldTrackCombatDiagnostics:()=>false};
        f.c.MovieClip=function(){};
        f.r.敌人属性表={enemy:{}};
        f.rt.load(BASE+'arki/unit/UnitComponent/Initializer/EventComponent/DeathEventComponent.as');
        for(const s of f.rt.sources)sourceMap.set(s.path,s);
        f.start([f.wave([f.entry({InstanceName:'protectedActor'})])]);f.spawn();
        const u=f.facts.births[0];
        u.dispatcher.subscribeSingle=function(name,fn,scope){
            if(!(this.events[name]||[]).some(row=>row.fn===fn&&row.scope===scope))this.subscribe(name,fn,scope);
        };
        f.c.DeathEventComponent.initialize(u);f.c.DeathEventComponent.initialize(u);
        u.hp=0;u.dispatcher.publish('death',u);u.死亡检测({remainMovie:true});
        check(f.facts.events.filter(row=>row[0]==='UnitDeath'&&row[1]==='protectedActor').length===1,'production death event not swallowed or duplicated by capacity finalization');
        check(f.facts.events.filter(row=>row[0]==='UnitRemoved').length===1&&f.facts.xp===1&&f.facts.drops===1,'UnitRemoved/reward/drop stay once after real DeathEventComponent');
    });
    scenario('cross-wave alive and old finite quota remain scheduled',()=>{
        const f=fixture();f.info.basicInfo.AllyQuantityMax=1;
        const ally=(name,qty)=>f.entry({Quantity:qty,Attribute:{兵种名:'ally',名字:name,是否为敌人:false}});
        f.start([f.wave([ally('old',2)]),f.wave([ally('new',1)])]);f.step();
        check(f.facts.births.length===1 && f.wheel.getTimeWheelStatus().retryCount===1,'old finite quota waits behind live first ally');
        f.sp.finishWave();f.step();check(f.facts.births.length===1,'next wave shares surviving ally budget');
        f.facts.births[0].removeMovieClip();f.step(40);check(f.facts.births.length===2,'release admits one queued old/new quota');
        f.facts.births[1].removeMovieClip();f.step(40);check(f.facts.births.length===3,'both finite waves eventually admitted');
        check(f.facts.births.filter(u=>u.cf6SpawnWave===1).length===2 && f.facts.births.filter(u=>u.cf6SpawnWave===2).length===1,'old wave quota not cancelled or replenished forever');
    });
    scenario('real wheel + pause/dialogue + full ally capacity + production death release',()=>{
        const f=fixture();f.info.basicInfo.AllyQuantityMax=1;
        f.start([f.wave([f.entry({Quantity:2}),f.entry({Quantity:3,Attribute:{兵种名:'ally',名字:'ally',是否为敌人:false}})])]);
        f.step();check(f.facts.births.filter(u=>u.是否为敌人===true).length===2 && f.world.__waveSpawnLedger.allies===1,'full ally task does not starve enemies');
        const ally=f.facts.births.find(u=>u.是否为敌人===false);f.dialogue('AfterCapacityDialogue');
        const fast=f.wheel.getTimeWheelStatus().fastFrame,clock=f.sp.tickCount,pointer=f.wheel.getTimeWheelData().currentPointer;
        ally.hp=0;ally.死亡检测({});f.step(90);
        check(f.world.__waveSpawnLedger.allies===0 && f.facts.births.length===3 && f.sp.tickCount===clock && f.wheel.getTimeWheelStatus().fastFrame===fast && f.wheel.getTimeWheelData().currentPointer===pointer,'death releases while dialogue freezes scheduler and wave clock');
        const lease=f.c.PauseManager.lease(true,'second');f.c.NativeDialogueService.finishSession();f.step(30);
        check(f.facts.births.length===3,'independent pause still blocks newly free capacity');
        f.c.PauseManager.releaseLease(lease);f.step();check(f.facts.births.length===3,'no wall-clock catchup burst on first resumed frame');
        f.step(30);check(f.world.__waveSpawnLedger.allies===1 && f.facts.births.length===4,'finite retry advances after effective frames resume');
        check(f.facts.events.filter(e=>e[0]==='AfterCapacityDialogue').length===1,'FollowingEvent runs exactly once');
    });
}
const result={mode:sourceRef?'baseline-counterexamples':'candidate-production-source',sourceRef:sourceRef||'working-tree',passed,failed:0,scenarios,
    boundary:'Node source execution with display/native ports; not CS6 compilation, AVM1 timeline or playtest evidence',sources:[...sourceMap.values()]};
if(arg('--json-out'))fs.writeFileSync(arg('--json-out'),JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result,null,2));

}
module.exports={fixture,loadFrame};
