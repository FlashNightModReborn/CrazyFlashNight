'use strict';

// Production AS2 source executor. MovieClip/watch, display and transport are ports;
// it is not a substitute for the native TestLoader/CS6 evidence.
const vm = require('node:vm');
const {createRuntime} = require('../cfn-396/as2-source-runtime');
const BASE = 'scripts/类定义/org/flashNight/';

function createFixture(options = {}) {
    const sourceRef = options.sourceRef;
    const rt = createRuntime({sourceRef});
    const c = rt.context, r = c._root;
    const facts = {events:[], hud:[], wire:[], births:[], clears:0, failures:0, runFrames:0};
    c.getTimer = () => 1;
    c.length = s => String(s).length;
    c.random = () => 0;
    // Preserve AS2 native casts used by ObjectUtil.clone.
    c.Object = vm.runInContext('Object', c);
    c.Object.__instanceNames = [];
    c.Object.__initialize = function() {};
    // Dictionary extends native Object. The source executor resolves super() via its type table.
    c.__as2Types.Object = c.Object;
    c.Function = value => value;
    r.watch = function(name, callback) {
        let value = this[name];
        Object.defineProperty(this, name, {configurable:true, enumerable:true,
            get:() => value, set:next => { value = callback.call(this, name, value, next); }});
    };
    c._global.ASSetPropFlags = (obj, names, set) => {
        if (!(set & 1)) return;
        for (const name of Array.isArray(names) ? names : String(names).split(',')) {
            const d = Object.getOwnPropertyDescriptor(obj, name);
            if (d) Object.defineProperty(obj, name, {...d, enumerable:false});
        }
    };
    const globalBus = new c.EventDispatcher();
    c.EventBus = {instance:globalBus, getInstance:() => globalBus};
    rt.setPackage('org.flashNight.neur.Event.EventBus', c.EventBus);
    c.EventCoordinator = {addUnloadCallback(unit, fn) { unit.__unload = fn; }};
    rt.setPackage('org.flashNight.aven.Coordinator.EventCoordinator', c.EventCoordinator);
    rt.load(BASE + 'naki/DataStructures/Dictionary.as');
    rt.load(BASE + 'gesh/object/ObjectUtil.as');
    rt.load(BASE + 'arki/scene/StageReturnFlow.as');
    rt.load(BASE + 'arki/interaction/NativeInteractionContext.as');
    rt.load(BASE + 'arki/pause/PauseManager.as');
    rt.load(BASE + 'arki/dialogue/NativeDialogueAppearance.as');
    rt.load(BASE + 'arki/dialogue/NativeDialogueService.as');
    rt.load(BASE + 'arki/scene/StageTimePoolController.as');
    if (!sourceRef) {
        rt.load(BASE + 'arki/scene/WaveSpawnLedger.as');
        // #464 adds production placement dependencies. Display hitTest remains
        // a port; the resolver and Mover decision bodies are executed as source.
        rt.load(BASE + 'sara/util/Vector.as');
        rt.load(BASE + 'arki/spatial/move/Mover.as');
        rt.load(BASE + 'arki/camera/HorizontalScroller.as');
        rt.load(BASE + 'arki/scene/SpawnPlacementResolver.as');
    }
    rt.load(BASE + 'arki/scene/WaveSpawnWheel.as');
    rt.load(BASE + 'arki/scene/WaveSpawner.as');
    rt.load(BASE + 'arki/scene/StageManager.as');
    rt.load(BASE + 'arki/scene/StageInfo.as');
    rt.load(BASE + 'arki/scene/StageEvent.as');

    r.server = {isSocketConnected:true, gameFrameAdvanced:true, xmlSocket:{},
        sendSocketMessage(value) { facts.hud.push(value); },
        sendTaskToNode(type, value) { facts.wire.push({type, value}); return this.isSocketConnected; }};
    r.暂停 = false;
    r.组装单次对话 = rows => rt.plain(Array.from(rows, row =>
        [row.name, row.title, row.char, row.text, '普通', row.target, row.imageurl]));
    r.发布消息 = value => rt.logs.push(value);
    r.最上层发布文字提示 = value => rt.logs.push(value);
    r.获得翻译 = value => value;
    r.难度等级 = 1;
    r.计算难度等级 = () => 1;
    r.Xmin = 0; r.Xmax = 1000; r.Ymin = 0; r.Ymax = 500;
    const world = rt.plain({_name:'world', 地图:{_name:'地图',僵尸型敌人总个数:0,僵尸型敌人场上实际人数:0,友军场上实际人数:0}});
    world.dispatcher = new c.EventDispatcher();
    const publish = world.dispatcher.publish;
    world.dispatcher.publish = function(name, ...args) {
        facts.events.push([name, ...args]);
        return publish.call(this, name, ...args);
    };
    world.dispatcher.subscribeOnce = function(name, fn, scope) {
        const once = (...args) => { this.unsubscribe(name, once); fn.apply(scope,args); };
        this.subscribe(name, once, scope);
    };
    let depth = 0;
    world.getNextHighestDepth = () => ++depth;
    r.控制目标 = 'hero';
    world.hero = rt.plain({_name:'hero',_x:500,_y:250,Z轴坐标:250,_xscale:100});
    world.hero._parent = world;
    r.gameworld = world;
    c.SceneManager = {instance:{gameworld:world}};
    c.LinearCongruentialEngine = {getInstance:() => ({randomIntegerStrict:(a,b)=>a,nextFloat:()=>0.5})};
    rt.setPackage('org.flashNight.naki.RandomNumberEngine.LinearCongruentialEngine', c.LinearCongruentialEngine);
    const sp = c.WaveSpawner.getInstance(), wheel = c.WaveSpawnWheel.getInstance();
    const manager = c.StageManager.getInstance();
    Object.assign(manager, {gameworld:world, environment:{}, spawnPoints:[], currentStage:0,
        isActive:true, isFinished:false, isFailed:false, isCleared:false, spawner:sp,
        clearStage() { facts.clears++; this.isCleared = true; },
        failStage() { facts.failures++; this.isFailed = true; sp.close(); },
        refreshSecondaryObjective() {}, flushTimePoolUi() {}});
    const sceneNS = c.org.flashNight.arki.scene;
    c.StageIntroService = sceneNS.StageIntroService = {deferStart:() => world.__stageIntroExecutionHeld===true, noteStart() {}};
    c.PlayerSceneLifecycle = sceneNS.PlayerSceneLifecycle = {isReady:gate => gate === world.__playerSceneGate && gate.ready === true};
    sceneNS.Cf6Type61Service = {queueField() {}, finishField() {}};
    sceneNS.Cf6SoldierRoster = {prepare() {}};
    sceneNS.WarlordActionEncounterService = {retryPendingTerminal() {}};
    if (sourceRef) {
        c.StageRunSession = sceneNS.StageRunSession = {supportsStageHub:() => true};
    } else {
        // Keep the v5 fixture but exercise the production wave projection, including opt-in room frames.
        rt.load(BASE + 'arki/scene/StageRunSession.as');
        c.StageRunSession._projectionVersion = 5;
        c.StageRunSession._stageHubSocket = r.server.xmlSocket;
    }
    c.StageRunSession.tick = () => { facts.runFrames++; };
    rt.setPackage('org.flashNight.arki.hud.FocusTargetHudService', {stampSpawn() {}});
    rt.setPackage('org.flashNight.arki.key.KeyManager', {getKeySetting:() => 69});
    r.加载游戏世界人物 = (id, name, d, init) => {
        const unit = Object.assign(rt.plain({_name:name}), init, {_parent:world});
        world[name] = unit;
        facts.births.push(unit);
        if (facts.onBirth) facts.onBirth(unit);
        return unit;
    };
    c.PauseManager.install();
    c.NativeDialogueService.install();
    const info = rt.plain({basicInfo:{PlayerX:0,PlayerY:0}, waveInfo:[]});
    manager.currentStageInfo = info;
    function entry(extra={}) {
        return rt.plain({Attribute:{兵种名:'enemy',名字:'敌人',是否为敌人:true}, Parameters:{},
            Quantity:1,Interval:100,Delay:0,Level:1,SpawnIndex:'left',TriggerEvent:{},...extra});
    }
    function wave(entries=[], extra={}) { return rt.plain([{Duration:0,FinishRequirement:-1,...extra},...entries]); }
    function start(waves, startListener) {
        info.waveInfo = waves;
        const gate = {manager, ready:true, published:true};
        world.__playerSceneGate = gate;
        if (startListener) world.dispatcher.subscribe('Start', startListener, null);
        sp.prepareScene(info);
        manager.onPlayerReady(gate);
        return gate;
    }
    function step(count=1) { for(let i=0;i<count;i++) { sp.tick(); manager.tick(); } }
    function dialogue(follow) {
        c.NativeDialogueService.beginStage(rt.plain([{name:'speaker',title:'',char:'test',text:'text',target:{}}]),
            follow ? {name:follow,args:null} : null);
    }
    function stageEvent(data) {
        const event = new c.StageEvent(rt.plain({Animation:{},BGM:{},Callback:{},PerformanceControl:{},FollowingEvent:{},...data}));
        event.execute();
        return event;
    }
    return {rt,c,r,world,sp,wheel,manager,info,facts,entry,wave,start,step,dialogue,stageEvent};
}

module.exports = {createFixture};
