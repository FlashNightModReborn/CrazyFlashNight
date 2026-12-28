import org.flashNight.arki.scene.*;
import org.flashNight.arki.dialogue.NativeDialogueService;
import org.flashNight.arki.interaction.NativeInteractionContext;
import org.flashNight.arki.pause.PauseManager;
import org.flashNight.arki.unit.PlayerStatRefreshCoordinator;
import org.flashNight.neur.Event.EventDispatcher;
import org.flashNight.neur.Event.EventBus;

/**
 * 原生事务回归：生产 manager/ready 校验、spawner、wheel、PauseManager、对白和
 * StageEvent/TimePool。MovieClip 真实创建；仅素材加载、Host 出站和通关导航是端口夹具。
 * hero 资源就绪由夹具提供；完整初始化桥另跑 resource-transfer 套件。
 * 不用替代调度器，不直接改 alive 计数。所有 singleton/方法/根字段在 finally 恢复。
 */
class org.flashNight.arki.scene.WaveTransactionTest {
    private static var passed:Number;
    private static var failed:Number;
    private static var world:MovieClip;
    private static var sp:WaveSpawner;
    private static var wheel:WaveSpawnWheel;
    private static var manager:StageManager;
    private static var info:StageInfo;
    private static var gate:Object;
    private static var facts:Object;
    private static var pauseOnBirth:Boolean;
    private static var ROOT_KEYS:Array = ["gameworld","server","暂停","_saveExt","savePath","存档系统",
        "控制目标","新出生","组装单次对话","加载游戏世界人物","发布消息","最上层发布文字提示",
        "获得翻译","计算难度等级","难度等级","Xmin","Xmax","Ymin","Ymax","互动键",
        "对话框界面","__nativeDialogueCompat","gameCommands","淡出动画","最上层加载外部动画","外部动画加载壳mc"];
    private static var LIFECYCLE_KEYS:Array = ["transfer","mercs","mercWorld","installed","generation",
        "activeIntent","captureFailure","captureDetail"];
    private static var COORDINATOR_KEYS:Array = ["instance","spawnSeedHook","spawnResourceHook",
        "spawnReadyHook","spawnRetireHook","spawnFailedHook"];
    private static var RUN_KEYS:Array = ["_run","_returnRequested","_projectionVersion","_stageHubSocket"];
    private static var DIALOGUE_KEYS:Array = ["_installed","_reqSeq","_session","_stageCompletionDepth","_compat","_clipCloseStub",
        "_capsModes","_capsConn","forceSnapshot","_recentFinished"];
    private static var INTERACTION_KEYS:Array = ["_installed","_sceneSeq","_sceneId","_sceneIdentity","_reqSeq","_teardowns"];
    private static var PAUSE_KEYS:Array = ["_initialized","_rewardCommitPending","_basePauseIsManual","_rewardResumeValue",
        "_subscribers","_leases","_writerTag","_claims","_claimCount","_legacyAnimationCount","_unownedPause",
        "_claimWriting","_nextLeaseId","_nextSubId","_dispatching","_dispatchTarget"];

    private static function check(value:Boolean, label:String):Void {
        if (value) passed++;
        else { failed++; trace("WaveTransactionTest FAIL: " + label); }
    }
    private static function snapshot(target:Object, keys:Array):Object {
        var result:Object = {};
        for (var i:Number = 0; i < keys.length; i++) result[keys[i]] = target[keys[i]];
        return result;
    }
    private static function restore(target:Object, keys:Array, values:Object):Void {
        for (var i:Number = 0; i < keys.length; i++) {
            var key:String = keys[i];
            if (values[key] === undefined) delete target[key];
            else target[key] = values[key];
        }
    }
    private static function destroyFixture():Void {
        NativeDialogueService.cancelActive("wave_transaction_fixture");
        if (sp != null) sp.close();
        if (world != null) {
            WaveSpawnLedger.retireWorld(world);
            world.removeMovieClip();
        }
        world = null;
        sp = null;
    }
    private static function fixture():Void {
        destroyFixture();
        _root.暂停 = false;
        _root._saveExt = {};
        _root.savePath = "wave-transaction-test";
        _root.存档系统 = {};
        _root.控制目标 = "__hero";
        _root.新出生 = false;
        _root.难度等级 = 1;
        _root.Xmin = 0; _root.Xmax = 1000; _root.Ymin = 0; _root.Ymax = 500;
        facts = {events:[], hud:[], births:[], clears:0, failures:0};
        pauseOnBirth = false;
        _root.server = {
            isSocketConnected:true, gameFrameAdvanced:true, xmlSocket:{},
            sendSocketMessage:function(value:String):Void { WaveTransactionTest.facts.hud.push(value); },
            sendTaskToNode:function(type:String, value:Object):Boolean { return this.isSocketConnected; }
        };
        _root.组装单次对话 = function(rows:Array):Array {
            var result:Array = [];
            for (var i:Number = 0; i < rows.length; i++) {
                var row:Object = rows[i];
                result.push([row.name,row.title,row.char,row.text,"普通",row.target,row.imageurl]);
            }
            return result;
        };
        _root.获得翻译 = function(value:String):String { return value; };
        _root.发布消息 = function():Void {};
        _root.最上层发布文字提示 = function():Void {};
        _root.计算难度等级 = function():Number { return 1; };
        _root.加载游戏世界人物 = function(id:String, name:String, depth:Number, init:Object):MovieClip {
            var unit:MovieClip = WaveTransactionTest.world.createEmptyMovieClip(name, depth);
            for (var key:String in init) unit[key] = init[key];
            unit.dispatcher = new EventDispatcher();
            WaveTransactionTest.facts.births.push(unit);
            if (WaveTransactionTest.pauseOnBirth) {
                WaveTransactionTest.pauseOnBirth = false;
                WaveTransactionTest.dialogue(null);
            }
            return unit;
        };
        world = _root.createEmptyMovieClip("__WaveTransactionWorld", _root.getNextHighestDepth());
        _root.gameworld = world;
        world.dispatcher = new EventDispatcher();
        world.地图 = world.createEmptyMovieClip("地图", world.getNextHighestDepth());
        world.地图.僵尸型敌人总个数 = 0;
        world.地图.僵尸型敌人场上实际人数 = 0;
        world.地图.友军场上实际人数 = 0;
        world.dispatcher.subscribe("Start", function():Void { WaveTransactionTest.facts.events.push("Start"); }, null);
        world.dispatcher.subscribe("WaveStarted", function():Void { WaveTransactionTest.facts.events.push("WaveStarted"); }, null);
        world.dispatcher.subscribe("WaveFinished", function():Void { WaveTransactionTest.facts.events.push("WaveFinished"); }, null);
        var sceneApi:Object = org.flashNight.arki.scene.SceneManager;
        sceneApi.instance = {gameworld:world};
        WaveSpawner.instance = null;
        WaveSpawnWheel.instance = null;
        StageManager.instance = null;
        sp = WaveSpawner.getInstance();
        wheel = WaveSpawnWheel.getInstance();
        manager = StageManager.getInstance();
        manager.gameworld = world;
        manager.environment = {};
        manager.spawnPoints = [];
        manager.currentStage = 0;
        manager.isActive = true;
        manager.isFinished = false;
        manager.isFailed = false;
        manager.isCleared = false;
        manager.spawner = sp;
        manager.clearStage = function():Void { WaveTransactionTest.facts.clears++; this.isCleared = true; };
        manager.failStage = function():Void { WaveTransactionTest.facts.failures++; this.isFailed = true; this.spawner.close(); };
        manager["flushTimePoolUi"] = function():Void {};
        manager["refreshSecondaryObjective"] = function():Void {};
        info = new StageInfo({BasicInformation:{Environment:{},PlayerX:0,PlayerY:0}});
        manager["currentStageInfo"] = info;
        manager["stageInfoList"] = [info,info];
        var runApi:Object = org.flashNight.arki.scene.StageRunSession;
        runApi._run = {outcome:"active",life:"alive",activeFrames:0};
        runApi._returnRequested = false;
        runApi._projectionVersion = 5;
        runApi._stageHubSocket = _root.server.xmlSocket;
        // 使用现役 ready 身份校验；资源初始化本身由另一专项覆盖。
        PlayerSceneLifecycle.retire("wave_transaction_fixture");
        gate = PlayerSceneLifecycle.beginStage(world, 0, manager);
        var heroSeed:Object = {__enemyActionPlayer:true};
        PlayerSceneLifecycle.prepareSpawn("敌人-李小龙", "__hero", heroSeed);
        var hero:MovieClip = world.createEmptyMovieClip("__hero", world.getNextHighestDepth());
        for (var key:String in heroSeed) hero[key] = heroSeed[key];
        hero.hp = 10; hero.hp满血值 = 10; hero.mp = 0; hero.mp满血值 = 0;
        gate.hero.resourcesReady = true;
        gate.actorReady = true;
        gate.setup = true;
        gate.published = true;
        NativeDialogueService.forceSnapshot = true;
    }
    private static function enemy(quantity:Number, delay:Number):Object {
        return {Attribute:{兵种名:"enemy",名字:"敌人",是否为敌人:true},Parameters:{},
            Quantity:quantity,Interval:100,Delay:delay,Level:1,SpawnIndex:"left",TriggerEvent:{}};
    }
    private static function wave(entry:Object, duration:Number):Array {
        var result:Array = [{Duration:duration,FinishRequirement:-1}];
        if (entry != null) result.push(entry);
        return result;
    }
    private static function start(waves:Array, opening:Function):Void {
        info.waveInfo = waves;
        if (opening != null) world.dispatcher.subscribe("Start", opening, null);
        sp.prepareScene(info);
        manager.onPlayerReady(gate);
    }
    private static function step(count:Number):Void {
        for (var i:Number = 0; i < count; i++) { sp.tick(); manager.tick(); }
    }
    private static function dialogue(follow:String):Void {
        var data:Object = {Dialogue:{Name:"speaker",Title:"",Char:"test",Text:"text"}};
        if (follow != null) data.FollowingEvent = {EventName:follow};
        var event:StageEvent = new StageEvent(data);
        event.execute();
    }
    private static function countEvent(name:String):Number {
        var result:Number = 0;
        for (var i:Number = 0; i < facts.events.length; i++) if (facts.events[i] == name) result++;
        return result;
    }
    // #592 用生产 U12 clear、暂停、播放器、本图 gate 和波次提交。只替代 Host 传输和根时间轴壳。
    private static function entryFixture(pause:Boolean, token:String):Object {
        fixture();
        var u:Object = org.flashNight.arki.ui.SceneTransitionService;
        var projection:Object = {};
        gate.arrivalToken = world.__stageReturnToken = token;
        _root.淡出动画 = {_currentframe:30,__transitionProjectionIdentity:projection};
        u._session = {fade:_root.淡出动画, identity:projection, phase:"reveal", revealed:true,
            worldReady:true, readyWorld:world, readyIdentity:gate.world, arrivalToken:token, revision:4};
        _root.server.sendTaskWithCallback = function(task:String, payload:Object, ignored:Object, cb:Function):Void {
            if (payload.cmd != "open") return;
            WaveTransactionTest.facts.events.push("open");
            WaveTransactionTest.facts.request = payload.initData;
            WaveTransactionTest.facts.reply = cb;
            WaveTransactionTest.facts.heldAtOpen = PauseManager.diagnostics().total;
            WaveTransactionTest.manager.onPlayerReady(WaveTransactionTest.gate);
        };
        _root.最上层加载外部动画 = function(path:String, paused:Boolean, entry:Object):Boolean {
            return CutsceneService.play(path, paused, entry);
        };
        manager["beginEntryAnimation"]({Path:"flashswf/movies/故障转场.swf",Pause:pause ? 1 : 0});
        return projection;
    }

    private static function testEntryMovie():Void {
        var u:Object = org.flashNight.arki.ui.SceneTransitionService;
        var c:Object = org.flashNight.arki.scene.CutsceneService;
        var uKeys:Array = ["_session","_retired","_lastRetiredSend","sendOverride"];
        var cKeys:Array = ["_installed","_watch","_retired","_active","_sequence","_holder","_shellDepth"];
        var oldU:Object = snapshot(u,uKeys);
        var oldC:Object = snapshot(c,cKeys);
        var bus:EventBus = EventBus.getInstance();
        u.sendOverride = function():Boolean { return true; };
        try {
            var projection:Object = entryFixture(true,undefined);
            start([wave(enemy(1,300),0)],null);
            step(20);
            check(PauseManager.isPaused() && CutsceneService.blocksWorldInteraction()
                && StageRunSession.getRunAuthority().activeFrames == 0, "waiting blocks interaction and combat clock");
            check(!gate.started && !gate.wavesStarted && facts.events.length == 0, "revealed is not timeline release");
            bus.publish("SceneTransitionCancelled",{});
            bus.publish("SceneTransitionReleased",world,undefined,gate.world);
            check(facts.events.length == 0 && PauseManager.isPaused(), "early release and foreign cancellation ignored");
            _root.淡出动画._currentframe = 36;
            u.clear();
            check(facts.heldAtOpen == 2 && PauseManager.diagnostics().total == 1, "motion claims before temporary release");
            check(!gate.started && !gate.wavesStarted && PauseManager.isPaused(), "local acceptance alone cannot reveal dialogue");
            var request:Object = facts.request;
            facts.reply({success:true, accepted:true, presentationId:request.presentationId, sceneId:request.sceneId});
            CutsceneService.motionPresented({presentationId:"other", sceneId:request.sceneId});
            CutsceneService.motionPresented({presentationId:request.presentationId, sceneId:"stale"});
            manager.onPlayerReady(gate);
            check(facts.events.join(",") == "open" && !gate.started, "admission and foreign paint cannot dispatch Start");
            CutsceneService.motionPresented(request);
            CutsceneService.motionPresented(request);
            check(facts.events.join(",") == "open,Start" && gate.wavesStarted && sp.hasPendingWave(), "reentrant ready resumes once after matching paint");
            bus.publish("SceneTransitionReleased",world,undefined,gate.world);
            manager.onPlayerReady(gate);
            step(5);
            check(countEvent("open") == 1 && countEvent("Start") == 1 && countEvent("WaveStarted") == 0,
                "duplicate release and ready cannot advance paused wave");
            CutsceneService.motionClosed(facts.request);
            step(1);
            check(!PauseManager.isPaused() && countEvent("WaveStarted") == 1, "motion closure admits first real wave once");

            entryFixture(true,"old-host");
            start([wave(enemy(1,300),0)],null);
            _root.淡出动画._currentframe = 36;
            u.clear();
            var oldRequest:Object = facts.request;
            facts.reply({success:true, accepted:true, presentationId:oldRequest.presentationId, sceneId:oldRequest.sceneId});
            oldRequest.reason = "ended";
            CutsceneService.motionClosed(oldRequest);
            CutsceneService.motionPresented(oldRequest);
            step(1);
            check(!PauseManager.isPaused() && countEvent("Start") == 1 && countEvent("WaveStarted") == 1,
                "terminal resumes without a paint receipt, late receipt is inert");

            entryFixture(true,"cancel-before-paint");
            start([wave(null,0)],null);
            _root.淡出动画._currentframe = 36;
            u.clear();
            manager.cancelWorldEntryAnimation(gate.world);
            CutsceneService.motionPresented(facts.request);
            CutsceneService.cancelActive();
            check(!PauseManager.isPaused() && !gate.started && !gate.wavesStarted, "retired entry cannot resume on late paint");

            entryFixture(false,"arrival");
            gate.published = false;
            _root.淡出动画._currentframe = 36;
            var savedToken:String = u._session.arrivalToken;
            u._session.arrivalToken = "wrong";
            u.clear();
            bus.publish("SceneTransitionReleased",world,savedToken,{});
            check(facts.events.length == 0 && !PauseManager.isPaused(), "foreign token and owner rejected, Pause=0 preserved");
            bus.publish("SceneTransitionReleased",world,savedToken,gate.world);
            check(facts.events.join(",") == "open" && !CutsceneService.blocksWorldInteraction(), "release before ready opens passive movie only");
            gate.published = true;
            start([wave(enemy(1,300),0)],null);
            check(countEvent("Start") == 1 && gate.wavesStarted, "later player ready resumes original flow");
            CutsceneService.cancelActive();

            projection = entryFixture(true,"cancel");
            start([wave(null,0)],null);
            var other:String = PauseManager.lease(true,"other");
            u.failed(_root.淡出动画);
            u.clear();
            bus.publish("SceneTransitionReleased",world,"cancel",gate.world);
            manager.onPlayerReady(gate);
            check(PauseManager.diagnostics().total == 1 && facts.events.length == 0, "failed U12 retires only its own hold and blocks stale ready");
            PauseManager.releaseLease(other);
            check(!PauseManager.isPaused() && !CutsceneService.blocksWorldInteraction(), "cancel releases input");

            entryFixture(true,"retry");
            u.clear();
            check(!PauseManager.isPaused() && !gate.started && facts.request == null, "clear before 36 is cancellation");
            entryFixture(true,"replacement");
            _root.淡出动画.__transitionProjectionIdentity = {};
            manager.tick();
            check(!PauseManager.isPaused() && !gate.started, "superseded projection retires waiting state");
            entryFixture(true,"wrong-map");
            manager.currentStage++;
            manager.tick();
            check(!PauseManager.isPaused() && !gate.started, "obsolete substage cannot play");
            entryFixture(true,"same-path");
            var oldOwner:Object = gate.world;
            world.removeMovieClip();
            world = _root.createEmptyMovieClip("__WaveTransactionWorld",_root.getNextHighestDepth());
            _root.gameworld = world;
            world.__stageReturnWorldIdentity = {};
            bus.publish("SceneTransitionReleased",world,"same-path",oldOwner);
            check(!PauseManager.isPaused() && facts.events.length == 0 && world.__entryMovieHeld !== true,
                "same-path world replacement discards old movie and lease");

            entryFixture(true,"missing");
            manager["handleInitStageFailure"] = function():Void { WaveTransactionTest.facts.failures++; };
            _root.外部动画加载壳mc = null;
            c._holder = null;
            c._shellDepth = undefined;
            _root.server.isSocketConnected = false;
            _root.淡出动画._currentframe = 36;
            u.clear();
            check(!PauseManager.isPaused() && facts.failures == 1 && !gate.started, "missing legacy holder is explicit failure");
            entryFixture(true,"rejected");
            manager["handleInitStageFailure"] = function():Void { WaveTransactionTest.facts.failures++; };
            start([wave(null,0)],null);
            _root.淡出动画._currentframe = 36;
            u.clear();
            facts.reply({success:false});
            check(!PauseManager.isPaused() && facts.failures == 1 && !gate.started, "host rejection and missing fallback fail explicitly");

            entryFixture(true,"exception");
            manager["handleInitStageFailure"] = function():Void { WaveTransactionTest.facts.failures++; };
            _root.最上层加载外部动画 = function():Void { throw new Error("fixture"); };
            _root.淡出动画._currentframe = 36;
            u.clear();
            check(!PauseManager.isPaused() && facts.failures == 1 && !gate.started, "throwing playback cleans up");
            entryFixture(true,"reenter");
            _root.最上层加载外部动画 = function():Boolean {
                WaveTransactionTest.manager.cancelWorldEntryAnimation(WaveTransactionTest.gate.world);
                return true;
            };
            _root.淡出动画._currentframe = 36;
            u.clear();
            check(!PauseManager.isPaused() && !gate.started && !gate.wavesStarted, "teardown during handoff cannot dispatch Start");
            facts.calls = 0;
            _root.最上层加载外部动画 = function():Void { WaveTransactionTest.facts.calls++; };
            manager["beginEntryAnimation"]({Path:"direct",Pause:1});
            check(facts.calls == 1 && manager["entryAnimation"] == null, "no U12 preserves immediate request");
        } finally {
            manager["cancelEntryAnimation"]();
            CutsceneService.cancelActive();
            if (c._watch != null && c._watch !== oldC._watch) c._watch.removeMovieClip();
            restore(c,cKeys,oldC);
            restore(u,uKeys,oldU);
        }
    }

    private static function testOpening():Void {
        fixture();
        start([wave(enemy(1,300),0)], function():Void { WaveTransactionTest.dialogue("OpeningDone"); });
        check(PlayerSceneLifecycle.isReady(gate) && gate.wavesStarted && sp.isActive && sp.hasPendingWave(), "Start pause retains a real initialized resume driver");
        check(world.地图.僵尸型敌人总个数 == 0 && facts.hud.length == 0 && countEvent("WaveStarted") == 0, "opening dialogue defers quota HUD and WaveStarted");
        var pointer:Number = wheel.getTimeWheelData().currentPointer;
        step(300);
        check(sp.tickCount == 0 && sp.countDownTime == 0 && wheel.getTimeWheelData().currentPointer == pointer, "three hundred paused frames leave the real wheel unchanged");
        world.dispatcher.subscribe("OpeningDone", function():Void { WaveTransactionTest.facts.events.push("OpeningDone"); }, null);
        var extra:String = PauseManager.lease(true,"transaction_test_web");
        NativeDialogueService.finishSession();
        step(30);
        check(sp.hasPendingWave() && facts.births.length == 0 && countEvent("OpeningDone") == 1, "second claim retains pending work after one FollowingEvent");
        PauseManager.releaseLease(extra);
        check(sp.hasPendingWave(), "lease release does not synchronously commit the wave");
        _root.server.gameFrameAdvanced = false; step(1);
        check(sp.tickCount == 0 && sp.hasPendingWave(), "release during a non-game frame waits for admission");
        _root.server.gameFrameAdvanced = true; step(1);
        check(!sp.hasPendingWave() && sp.tickCount == 1 && world.地图.僵尸型敌人总个数 == 1, "first admitted frame commits the preserved quota once");
        check(countEvent("Start") == 1 && countEvent("WaveStarted") == 1 && facts.births.length == 0, "events are once-only and the authored initial delay remains");
    }
    private static function testBoundaries():Void {
        fixture();
        start([wave(null,0),wave(enemy(1,0),0)],null);
        world.dispatcher.subscribe("WaveFinished", function():Void {
            WaveTransactionTest.dialogue("FollowOne"); WaveTransactionTest.sp.finishWave();
        },null);
        world.dispatcher.subscribe("FollowOne", function():Void {
            WaveTransactionTest.facts.events.push("FollowOne");
            WaveTransactionTest.step(1);
            WaveTransactionTest.dialogue("FollowTwo");
        },null);
        world.dispatcher.subscribe("FollowTwo", function():Void { WaveTransactionTest.facts.events.push("FollowTwo"); },null);
        sp.finishWave();
        check(sp.currentWave == 0 && sp.hasPendingWave() && world.地图.僵尸型敌人总个数 == 0, "wave end creates a reentry fence before dialogue publication");
        NativeDialogueService.finishSession(); step(90);
        check(sp.currentWave == 0 && _root.暂停 === true, "chained FollowingEvent dialogue retains the same pending boundary");
        check(facts.births.length == 0 && countEvent("WaveStarted") == 1, "synchronous tick cannot enter a pending wave during FollowingEvent");
        NativeDialogueService.finishSession();
        check(sp.currentWave == 0, "dialogue completion finishes its event stack before the next wave");
        step(1);
        check(sp.currentWave == 1 && facts.births.length == 1, "released boundary commits and births once");
        check(facts.events.join(",") == "Start,WaveStarted,WaveFinished,FollowOne,FollowTwo,WaveStarted", "event order preserves both FollowingEvents before WaveStarted");
        sp.finishWave();
        check(!sp.isFinished && facts.clears == 0, "final wave also waits for its dialogue");
        NativeDialogueService.finishSession(); NativeDialogueService.finishSession(); step(2);
        check(sp.isFinished && facts.clears == 1, "terminal clear commits exactly once");
    }
    private static function testDoorPause():Void {
        fixture();
        var door:MovieClip = world.createEmptyMovieClip("door0",world.getNextHighestDepth());
        door.Identifier = "door"; door.QuantityMax = 2; door.僵尸型敌人总个数 = 0;
        facts.opens = 0;
        door.开门 = function():Void {
            WaveTransactionTest.facts.opens++;
            WaveTransactionTest.dialogue("DoorDone");
        };
        manager.spawnPoints = [door];
        var e:Object = enemy(1,0);e.SpawnIndex = 0;
        start([wave(e,0)],null);step(3);
        check(facts.opens == 1 && facts.births.length == 0 && _root.暂停 === true && sp.getEnemyCount() == 1, "pause inside ordinary door preserves quota without attaching");
        NativeDialogueService.finishSession();step(4);
        check(facts.opens == 1 && facts.births.length == 1 && facts.births[0].cf6SpawnOrdinal == 0, "resume after door callback attaches once without reopening");
    }
    private static function testClockAndMidFrame():Void {
        fixture();
        var pool:StageTimePoolController = new StageTimePoolController();
        check(pool.initialize([{Id:"route",DurationSeconds:60,DisplayName:"route",TimeoutResult:"FailStage"}],[["route"]]), "production TimePool initializes");
        pool.enterStage(0); manager["timePoolController"] = pool;
        start([wave(enemy(20,0),10)],null); step(4);
        var before:Object = {tick:sp.tickCount,pointer:wheel.getTimeWheelData().currentPointer,
            pool:pool.getRemainingFrames("route"),run:StageRunSession.getRunAuthority().activeFrames,births:facts.births.length};
        dialogue(null); step(300);
        check(sp.tickCount == before.tick && wheel.getTimeWheelData().currentPointer == before.pointer
            && pool.getRemainingFrames("route") == before.pool && StageRunSession.getRunAuthority().activeFrames == before.run,
            "mid-wave dialogue freezes wave wheel cross-stage pool and actual run clock");
        NativeDialogueService.finishSession(); step(1);
        check(sp.tickCount == before.tick+1 && pool.getRemainingFrames("route") == before.pool-1
            && facts.births.length-before.births <= 5, "resume consumes one game frame without catchup debt");
        NativeDialogueService.handleAssign([["n","","test","ordinary","普通",{},""]],true); step(1);
        check(_root.暂停 === false && pool.getRemainingFrames("route") == before.pool-2, "ordinary dialogue does not pause the game");
        fixture(); start([wave(enemy(20,0),10)],null);
        sp.tickCount = 29; pauseOnBirth = true;
        var pointer:Number = wheel.getTimeWheelData().currentPointer;
        step(1);
        check(facts.births.length == 1 && sp.countDownTime == 0 && wheel.getTimeWheelData().currentPointer == pointer, "pause inside a real birth blocks later fast slot long and clock work");
        NativeDialogueService.finishSession(); step(1);
        check(facts.births.length == 1 && sp.tickCount == 30 && sp.countDownTime == 1, "resume finishes only the interrupted suffix without replaying fast work");
    }
    private static function testCancellationAndReplacement():Void {
        fixture(); start([wave(enemy(1,0),0)],function():Void { WaveTransactionTest.dialogue("MustNotFollow"); });
        world.dispatcher.subscribe("MustNotFollow",function():Void { WaveTransactionTest.facts.events.push("MustNotFollow"); },null);
        NativeDialogueService.cancelActive("test_scene_cancel"); sp.close(); NativeDialogueService.finishSession(); step(2);
        check(!sp.hasPendingWave() && facts.births.length == 0 && countEvent("MustNotFollow") == 0, "cancel plus scene close revokes the wave and cannot publish completion");
        fixture(); start([wave(enemy(1,0),0)],function():Void { WaveTransactionTest.dialogue("MustNotFollow"); });
        var owner:Object = StageReturnFlow.worldIdentity(world);
        var depth:Number = world.getDepth();
        world.removeMovieClip();
        world = _root.createEmptyMovieClip("__WaveTransactionWorld",depth);
        _root.gameworld = world;
        world.dispatcher = new EventDispatcher();
        world.dispatcher.subscribe("MustNotFollow",function():Void { WaveTransactionTest.facts.events.push("MustNotFollow"); },null);
        world.地图 = world.createEmptyMovieClip("地图",world.getNextHighestDepth());
        world.地图.僵尸型敌人总个数 = 0;
        StageReturnFlow.worldIdentity(world);
        manager.gameworld = world;
        NativeDialogueService.finishSession(); step(2);
        check(owner !== world.__stageReturnWorldIdentity && !sp.isCurrentScene() && facts.births.length == 0, "real same-path MovieClip replacement rejects the captured plain owner");
        check(countEvent("MustNotFollow") == 0 && world.地图.僵尸型敌人总个数 == 0, "stale dialogue cannot finish into the replacement dispatcher");
    }
    private static function testEventModes():Void {
        fixture(); start([wave(null,0),wave(null,0)],null); step(60);
        check(sp.currentWave == 0 && facts.clears == 0, "pure event wave retains negative finish requirement");
        var event:StageEvent = new StageEvent({Dialogue:{Name:"speaker",Char:"test",Text:"text"},StageProgress:"ForceFinishWave"});
        event.execute(); step(90);
        check(sp.currentWave == 0 && sp.finishRequirement == 999, "ForceFinishWave records intent but cannot cross active dialogue");
        NativeDialogueService.finishSession(); step(30);
        check(sp.currentWave == 1 && countEvent("WaveStarted") == 2, "ForceFinishWave resumes through the existing clock gate");
        fixture(); start([wave(null,1)],null); step(29);
        check(!sp.isFinished, "timed hold wave does not finish before thirty game frames");
        step(1);
        check(sp.isFinished && facts.clears == 1, "timed hold wave commits at its original boundary");
        fixture(); start([wave(null,0)],null);
        var finished:Number = 0;
        world.dispatcher.subscribe("StageFinished",function():Void { finished++; },null);
        world.dispatcher.subscribe("DialogueDone",function():Void {
            var end:StageEvent = new StageEvent({StageProgress:"Finish"}); end.execute();
        },null);
        dialogue("DialogueDone");
        check(finished == 0, "FollowingEvent-based terminal remains behind the dialogue");
        NativeDialogueService.finishSession(); NativeDialogueService.finishSession();
        check(finished == 1, "FollowingEvent publishes the authored terminal once");
    }
    public static function runAllTests():Void {
        passed = 0; failed = 0;
        if (NativeDialogueService.hasActiveSession()) throw new Error("WaveTransactionTest requires an idle dedicated TestLoader");
        if (PauseManager.diagnostics().total > 0) throw new Error("WaveTransactionTest requires no external pause claims");
        var saved:Object = snapshot(_root,ROOT_KEYS);
        var oldSpawner:WaveSpawner = WaveSpawner.instance;
        var oldWheel:WaveSpawnWheel = WaveSpawnWheel.instance;
        var oldManager:StageManager = StageManager.instance;
        var sceneApi:Object = org.flashNight.arki.scene.SceneManager;
        var oldScene:Object = sceneApi.instance;
        var lifecycle:Object = org.flashNight.arki.scene.PlayerSceneLifecycle;
        var coordinator:Object = org.flashNight.arki.unit.PlayerStatRefreshCoordinator;
        var runApi:Object = org.flashNight.arki.scene.StageRunSession;
        var oldLifecycle:Object = snapshot(lifecycle,LIFECYCLE_KEYS);
        var oldCoordinator:Object = snapshot(coordinator,COORDINATOR_KEYS);
        var oldRun:Object = snapshot(runApi,RUN_KEYS);
        var dialogueApi:Object = org.flashNight.arki.dialogue.NativeDialogueService;
        var interaction:Object = org.flashNight.arki.interaction.NativeInteractionContext;
        var pauseApi:Object = org.flashNight.arki.pause.PauseManager;
        var oldDialogue:Object = snapshot(dialogueApi,DIALOGUE_KEYS);
        var oldInteraction:Object = snapshot(interaction,INTERACTION_KEYS);
        var oldPause:Object = snapshot(pauseApi,PAUSE_KEYS);
        coordinator.instance = null;
        lifecycle.installed = false;
        try {
            // Service hooks may already be installed by another focused suite. Isolate
            // mutable facade/teardown arrays without replacing production methods.
            _root.gameCommands = {};
            _root.对话框界面 = null;
            _root.__nativeDialogueCompat = null;
            dialogueApi._compat = null;
            dialogueApi._recentFinished = [];
            if (interaction._teardowns != null) interaction._teardowns = interaction._teardowns.concat();
            PauseManager.install();
            pauseApi._subscribers = [];
            NativeDialogueService.install();
            NativeDialogueService.ensureCompat();
            testEntryMovie();
            testOpening();
            testBoundaries();
            testDoorPause();
            testClockAndMidFrame();
            testCancellationAndReplacement();
            testEventModes();
        } finally {
            destroyFixture();
            WaveSpawner.instance = oldSpawner;
            WaveSpawnWheel.instance = oldWheel;
            StageManager.instance = oldManager;
            sceneApi.instance = oldScene;
            restore(lifecycle,LIFECYCLE_KEYS,oldLifecycle);
            restore(coordinator,COORDINATOR_KEYS,oldCoordinator);
            restore(runApi,RUN_KEYS,oldRun);
            if (oldDialogue._installed !== true) _root.unwatch("互动键");
            if (oldInteraction._installed !== true)
                EventBus.getInstance().unsubscribe("SceneChanged",interaction.onSceneChanged,interaction);
            restore(dialogueApi,DIALOGUE_KEYS,oldDialogue);
            restore(interaction,INTERACTION_KEYS,oldInteraction);
            if (oldPause._initialized !== true) _root.unwatch("暂停");
            restore(pauseApi,PAUSE_KEYS,oldPause);
            restore(_root,ROOT_KEYS,saved);
        }
        trace("WaveTransactionTest Tests Passed: " + passed);
        trace("WaveTransactionTest Tests Failed: " + failed);
    }
}
