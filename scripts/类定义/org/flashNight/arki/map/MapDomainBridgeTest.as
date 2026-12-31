/**
 * 有界地图桥的执行新鲜度与真实 NPC 适配 focused 测试；不连接运行中的游戏。
 */
import org.flashNight.arki.map.MapDomainBridge;
import org.flashNight.arki.map.MapFactsSampler;
import org.flashNight.arki.map.MapHotspotResolver;
import org.flashNight.arki.map.MapPanelService;
import org.flashNight.arki.map.MapWorldNpcController;
import org.flashNight.arki.scene.StageRunSession;
import org.flashNight.arki.task.TaskUtil;
import org.flashNight.neur.Server.ServerManager;
import org.flashNight.neur.Server.SaveManager;
import org.flashNight.neur.Server.test.ArchiveFixture;
import org.flashNight.neur.Server.test.LegacySettingsAdmissionFixture;

class org.flashNight.arki.map.MapDomainBridgeTest {
    private static var _passed:Number;
    private static var _failed:Number;
    private static var _wire:Array;
    private static var _facts:Object;
    private static var _blocked:String;
    private static var _result:Object;
    private static var _fadeCount:Number;
    private static var _frame:String;
    private static var _panelResponses:Array;
    private static var _panelCallbacks:Array;
    private static var _acceptedTasks:Array;
    private static var _interestResults:Array;
    private static var _syncCalls:Number;
    private static var _lastSync:Object;
    private static var _mockScene:Object;

    private static function check(ok:Boolean, label:String):Void {
        if (ok) { _passed++; trace("[PASS] " + label); }
        else { _failed++; trace("[FAIL] " + label); }
    }
    private static function snapshotFields(object:Object, fields:Array):Object {
        var result:Object = {};
        for (var i:Number = 0; i < fields.length; i++) result[fields[i]] = object[fields[i]];
        return result;
    }
    private static function restoreFields(object:Object, fields:Array, saved:Object):Void {
        for (var i:Number = 0; i < fields.length; i++) object[fields[i]] = saved[fields[i]];
    }
    private static function captureResult(ok:Boolean, error:String):Void { _result = {ok:ok, error:error}; }
    private static function start():Number {
        var bridge:Object = MapDomainBridge; bridge._navigationBusyUntil = 0; _result = {};
        MapDomainBridge.navigate({kind:"deliverable"}, captureResult);
        return _wire.length - 1;
    }
    private static function reply(index:Number, override:Object):Void {
        var request:Object = _wire[index].request;
        var result:Object = {sessionToken:request.sessionToken, contentDigest:request.contentDigest,
            sceneEpoch:request.sceneEpoch, revision:request.revision,
            projection:{snapshot:{version:4,currentHotspotId:"beta"}, currentLocationId:"beta",taskEndpoints:{},placements:{}},
            admission:{admitted:true, hotspotId:"alpha", locationId:"alpha",frame:"甲场景"}};
        for (var key:String in override) result[key] = override[key];
        _wire[index].callback({success:true,result:result});
    }
    private static function checkRemainingStageSampling():Void {
        var rootFields:Array = ["gameworld", "控制目标", "tasks_to_do", "tasks_finished", "task_chains_progress",
            "taskCompleteCheck", "taskAvailable", "基建系统", "性别"];
        var savedRoot:Object = snapshotFields(_root, rootFields);
        var stage:Object = StageRunSession;
        var oldBlock:Function = stage.getSceneExitBlockReason;
        var oldScene:Function = MapFactsSampler.scene;
        try {
            var world:Object = {};
            var hero:Object = {_parent:world, _name:"hero"};
            world.hero = hero;
            _root.gameworld = world;
            _root.控制目标 = "hero";
            _root.tasks_finished = {};
            _root.task_chains_progress = {};
            _root.基建系统 = {infrastructure:{}};
            _root.性别 = "男";
            _root.taskCompleteCheck = function(idx:Number):Boolean { return false; };
            _root.taskAvailable = function(id:String):Boolean { return false; };
            stage.getSceneExitBlockReason = function():String { return ""; };
            MapFactsSampler.scene = function():Object { return {stageFlag:"", frameLabel:"", entrance:"", mapFrame:"", inCombat:false}; };
            _root.tasks_to_do = [
                {id:1, requirements:{stages:[{name:"新手练习场", difficulty:"简单"}, {name:"超市废墟", difficulty:"冒险"}]}},
                {id:2, requirements:{stages:[{name:"新手练习场", difficulty:"冒险"}]}},
                {id:4, requirements:{stages:[]}},
                {id:999, requirements:{stages:[{name:"未知任务关卡", difficulty:"简单"}]}}
            ];
            var legacyBoot:Object = {chains:[], taskIds:["1","2","4"], availableTaskIds:[], infrastructureKeys:[]};
            var legacyOut:Object = MapFactsSampler.capture(legacyBoot, []);
            check(legacyOut.ready === true && legacyOut.facts.remainingStageNames === undefined,
                "legacy bootstrap omits remainingStageNames to stay compatible with older formal runtime");

            var capableBoot:Object = {chains:[], taskIds:["1","2","4"], availableTaskIds:[], infrastructureKeys:[], supportsRemainingStages:true};
            var out:Object = MapFactsSampler.capture(capableBoot, []);
            var names:Array = out.facts.remainingStageNames;
            check(names instanceof Array && names.length == 2 && names[0] == "新手练习场" && names[1] == "超市废墟",
                "capable bootstrap captures deduplicated remaining stage names from known active tasks only");

            _root.tasks_to_do = [{id:4, requirements:{stages:[]}}];
            var clearedOut:Object = MapFactsSampler.capture(capableBoot, []);
            check(clearedOut.facts.remainingStageNames instanceof Array && clearedOut.facts.remainingStageNames.length == 0,
                "cleared stage requirement with unfinished item task reports an empty stage list");

            _root.gameworld = undefined;
            var notReadyOut:Object = MapFactsSampler.capture(capableBoot, []);
            check(notReadyOut.ready === false && notReadyOut.facts.remainingStageNames instanceof Array
                && notReadyOut.facts.remainingStageNames.length == 0,
                "unready state emits an empty remainingStageNames array when enabled");
        } finally {
            restoreFields(_root, rootFields, savedRoot);
            stage.getSceneExitBlockReason = oldBlock;
            MapFactsSampler.scene = oldScene;
        }
    }
    private static function checkPanelResponses():Void {
        var bridge:Object = MapDomainBridge, panel:Object = MapPanelService;
        var oldSnapshot:Function = bridge.snapshot, oldNavigate:Function = bridge.navigate;
        var oldProjection:Object = bridge._projection, oldJson:Object = panel._json, oldRootServer:Object = _root.server;
        _panelResponses = []; _panelCallbacks = [];
        try {
            bridge._projection = {snapshot:{version:4,currentHotspotId:"alpha"}}; panel._json = new LiteJSON();
            bridge.snapshot = function(callback:Function):Void { org.flashNight.arki.map.MapDomainBridgeTest._panelCallbacks.push(callback); };
            bridge.navigate = function(intent:Object, callback:Function):Void { org.flashNight.arki.map.MapDomainBridgeTest._panelCallbacks.push(callback); };
            _root.server = {sendSocketMessage:function(wire:String):Void {
                org.flashNight.arki.map.MapDomainBridgeTest._panelResponses.push((new JSON(false)).parse(wire));
                trace("MapPanelServiceTest wire: " + wire);
            }};
            var first:Object = {callId:71};
            MapPanelService.handleSnapshot(first); MapPanelService.handleSnapshot({callId:72}); first.callId = 999;
            check(_panelResponses.length == 0 && _panelCallbacks.length == 2, "panel snapshot waits for its asynchronous result");
            _panelCallbacks[1](true, ""); _panelCallbacks[0](true, "");
            check(_panelResponses[0].callId === 72 && _panelResponses[1].callId === 71,
                "out-of-order snapshot callbacks preserve separate numeric callIds after the caller returns");
            check(_panelResponses[0].task == "map_response" && _panelResponses[0].snapshot.version === 4,
                "snapshot wire contains the production response envelope");
            MapPanelService.handleSnapshot({callId:73}); _panelCallbacks[2](false, "map_facts_stale");
            check(_panelResponses[2].callId === 73 && _panelResponses[2].success === false
                && _panelResponses[2].snapshot === null && _panelResponses[2].error == "map_facts_stale", "snapshot failure retains its original callId");
            MapPanelService.handleNavigate({callId:74,targetId:"alpha"}); MapPanelService.handleNavigate({callId:75,targetId:"beta"});
            _panelCallbacks[4](false, "not_navigable"); _panelCallbacks[3](true, "");
            check(_panelResponses[3].callId === 75 && _panelResponses[3].closePanel === false
                && _panelResponses[3].error == "not_navigable", "rejected navigation keeps its callId and does not close the panel");
            check(_panelResponses[4].callId === 74 && _panelResponses[4].success === true && _panelResponses[4].closePanel === true,
                "successful navigation keeps its callId and exact close result");
            MapPanelService.handleSnapshot({callId:2147483647}); _panelCallbacks[5](true, "");
            check(_panelResponses[5].callId === 2147483647, "panel wire preserves the maximum positive Host callId without string coercion");
        } finally {
            bridge.snapshot = oldSnapshot; bridge.navigate = oldNavigate; bridge._projection = oldProjection;
            panel._json = oldJson; _root.server = oldRootServer;
        }
    }
    private static function checkMapReturn():Void {
        var stage:Object = StageRunSession, panel:Object = MapPanelService;
        var stageFields:Array = ["_run", "_returnRequested", "_stageStartReservation"];
        var panelFields:Array = ["_returnContext", "_returnReply", "_acceptedReturnToken", "_returnSequence", "_json"];
        var rootFields:Array = ["gameworld", "当前为战斗地图", "场景转换中", "返回基地", "server", "__mapReturnCalls", "__mapReturnFailure"];
        var savedStage:Object = snapshotFields(stage, stageFields);
        var savedPanel:Object = snapshotFields(panel, panelFields);
        var savedRoot:Object = snapshotFields(_root, rootFields);
        try {
            _blocked = "";
            _panelResponses = [];
            panel._json = new LiteJSON(); panel._returnContext = null; panel._returnReply = null; panel._acceptedReturnToken = "";
            panel._returnSequence = 0;
            _root.server = {sendSocketMessage:function(json:String):Void {
                org.flashNight.arki.map.MapDomainBridgeTest._panelResponses.push(new LiteJSON().parse(json));
            }};
            _root.gameworld = {identity:"first"}; _root.当前为战斗地图 = true; _root.场景转换中 = false;
            _root.__mapReturnCalls = 0; _root.__mapReturnFailure = "";
            _root.返回基地 = function():Boolean {
                _root.__mapReturnCalls++;
                if (_root.__mapReturnFailure == "throw") throw new Error("test fade failure");
                if (_root.__mapReturnFailure == "reject") return false;
                return true;
            };
            stage._run = {runId:"map-run-1", revision:1, life:"alive", outcome:"active", settlement:"none"};
            stage._returnRequested = false; stage._stageStartReservation = null;
            var state:Object = MapPanelService.getReturnBaseState();
            check(state.available === true && state.mode == "retreat", "alive combat exposes explicit retreat capability");
            check(StageRunSession.requestReturnBaseLocal("hud").success === false && _root.__mapReturnCalls == 0,
                "normal HUD return keeps its alive-combat restriction");
            check(MapPanelService.getReturnBaseState().token === state.token, "unchanged return capability keeps its short-lived token");
            stage._stageStartReservation = {token:"start"};
            check(!StageRunSession.getMapReturnBaseState().available && StageRunSession.getMapReturnBaseState().mode == "entering",
                "entry reservation never exposes retreat");
            stage._stageStartReservation = null;
            stage._run.outcome = "victory";
            check(StageRunSession.getMapReturnBaseState().mode == "victory", "victory projects return and settlement instead of retreat");
            stage._run.life = "dead";
            check(StageRunSession.getMapReturnBaseState().mode == "return", "dead actor retains canonical medical return routing");
            stage._run.life = "alive"; stage._run.outcome = "active";
            state = MapPanelService.getReturnBaseState();
            MapPanelService.handleReturnBase({v:1,callId:81,token:state.token,targetId:"other"});
            var response:Object = _panelResponses.pop();
            check(response.error == "invalid_payload" && _root.__mapReturnCalls == 0, "return rejects a supplied destination before authority effects");
            stage._run.revision++;
            MapPanelService.handleReturnBase({v:1,callId:82,token:state.token}); response = _panelResponses.pop();
            check(response.error == "map_return_stale" && _root.__mapReturnCalls == 0, "changed run revision rejects the previous return token");
            state = MapPanelService.getReturnBaseState();
            _root.gameworld = {identity:"replacement"};
            MapPanelService.handleReturnBase({v:1,callId:83,token:state.token}); response = _panelResponses.pop();
            check(response.error == "map_return_stale" && _root.__mapReturnCalls == 0, "world replacement invalidates the return token");
            state = MapPanelService.getReturnBaseState();
            _root.__mapReturnFailure = "reject";
            MapPanelService.handleReturnBase({v:1,callId:84,token:state.token}); response = _panelResponses.pop();
            check(!response.success && response.closePanel !== true && response.error == "return_base_failed",
                "failed settlement or flush does not close the map");
            check(response.returnBase.acceptedToken != state.token && response.returnBase.available,
                "rejected return remains retryable and is never an accepted receipt");
            _root.__mapReturnFailure = "throw";
            MapPanelService.handleReturnBase({v:1,callId:85,token:state.token}); response = _panelResponses.pop();
            check(response.error == "return_base_failed" && response.closePanel !== true, "throwing transition preserves the map and retry right");
            _root.__mapReturnFailure = "";
            MapPanelService.handleReturnBase({v:1,callId:2147483647,token:state.token}); response = _panelResponses.pop();
            check(response.success && response.closePanel && response.callId === 2147483647,
                "accepted return retains exact numeric correlation and confirmed close");
            check(MapPanelService.getReturnBaseState().acceptedToken === state.token,
                "fresh read can prove acceptance after a lost return response");
            var calls:Number = _root.__mapReturnCalls;
            MapPanelService.handleReturnBase({v:1,callId:86,token:state.token}); response = _panelResponses.pop();
            check(response.success && _root.__mapReturnCalls == calls, "duplicate accepted return cannot repeat a scene transition");
            stage._returnRequested = true; stage._run.settlement = "prepared"; _root.当前为战斗地图 = false;
            check(!StageRunSession.getMapReturnBaseState().available && StageRunSession.getMapReturnBaseState().mode == "settlement_pending",
                "pending settlement cannot expose another escape");
            _root.当前为战斗地图 = true;
            check(StageRunSession.getMapReturnBaseState().available && StageRunSession.getMapReturnBaseState().mode == "retry_return",
                "frozen return with a failed fade remains retryable");
            _root.场景转换中 = true;
            check(!StageRunSession.getMapReturnBaseState().available, "in-progress transition hides escape");
            _root.场景转换中 = false; stage._run = null; stage._returnRequested = false;
            check(StageRunSession.getMapReturnBaseState().available, "legacy battle without a run can use canonical rescue");
            _root.当前为战斗地图 = false;
            check(!StageRunSession.getMapReturnBaseState().available, "base scene offers no redundant rescue");
        } finally {
            restoreFields(stage, stageFields, savedStage); restoreFields(panel, panelFields, savedPanel); restoreFields(_root, rootFields, savedRoot);
        }
    }
    private static function interestIds(count:Number, start:Number):Array {
        var result:Array = [];
        for (var i:Number = 0; i < count; i++) result.push(String(start + i));
        return result;
    }
    private static function captureInterestResult(ok:Boolean, error:String):Void {
        _interestResults.push({ok:ok,error:error});
    }
    private static function replyInterests(index:Number):Void {
        var endpoints:Object = {}, autoAccept:Object = {};
        var ids:Array = _wire[index].request.interestTaskIds;
        for (var i:Number = 0; i < ids.length; i++) {
            endpoints[ids[i]] = {};
            autoAccept[ids[i]] = {allowed:true,nextTaskId:String(Number(ids[i]) + 1)};
        }
        reply(index, {projection:{snapshot:{version:4},taskEndpoints:endpoints,
            autoAccept:autoAccept,placements:{}}});
    }
    private static function checkInterestLifetimes():Void {
        var bridge:Object = MapDomainBridge, sampler:Object = MapFactsSampler;
        var world:Object = MapWorldNpcController;
        var oldObserve:Function = bridge.observeScene, oldRefresh:Function = world.refresh;
        var oldCapture:Function = sampler.capture, oldTasks:Object = TaskUtil.tasks;
        var rootFields:Array = ["taskAvailable", "GetTask", "tasks_to_do", "存档系统", "savePath", "允许存档", "角色名", "等级", "基础身价值", "mydata", "_saveExt"];
        var savedRoot:Object = snapshotFields(_root, rootFields);
        var archive:Object;
        var admission:Object=LegacySettingsAdmissionFixture.begin();
        try {
            bridge.observeScene = function():Void {};
            world.refresh = function():Void {};
            bridge._installed = true;
            bridge._bootstrap = {frames:{alpha:"甲场景"},worldBindings:[]};
            bridge._sessionToken = "interest-session"; bridge._loadedDigest = "interest-content";
            bridge._flight = undefined; bridge._navigationFlight = undefined;
            bridge._waiters = []; bridge._knownTasks = {}; bridge._interests = [];
            _acceptedTasks = []; _interestResults = []; TaskUtil.tasks = {};
            for (var i:Number = 0; i < 301; i++) {
                bridge._knownTasks["$" + i] = true;
                TaskUtil.tasks[String(i)] = {id:String(i)};
            }
            sampler.capture = function(bootstrap:Object, ids:Array):Object {
                var available:Object = {};
                for (var i:Number = 0; i < ids.length; i++) available[String(ids[i])] = true;
                return {ready:true,facts:{base:org.flashNight.arki.map.MapDomainBridgeTest._facts,available:available}};
            };
            _root.taskAvailable = function(id:String):Boolean { return true; };
            _root.tasks_to_do = [];
            _root.savePath = "auto-accept-isolated";
            var store:Object={calls:0,dirtyMark:false};
            _root.存档系统=store;
            _root.允许存档=true;_root.角色名="map.auto.fixture";_root.等级=1;_root.基础身价值=1000;_root._saveExt={};
            archive=ArchiveFixture.begin();
            archive.onCapture=function(attempt:Object):Void {
                store.calls++;store.reason=attempt.reason;
                var active:Array=attempt.image.tasks.tasks_to_do;
                store.lastTask=active[active.length-1].id;
            };
            _root.GetTask = function(id:String):Void {
                org.flashNight.arki.map.MapDomainBridgeTest._acceptedTasks.push(id);
                _root.tasks_to_do.push({id:id});
            };

            // 原事故反例：历史关注满额，已完成任务不在 activeOrder 补齐集合中。
            bridge._interests = interestIds(128, 0);
            TaskUtil.requestAutoAcceptAfterFinish("200");
            var first:Number = _wire.length - 1;
            check(_wire[first].request.interestTaskIds.length <= 128
                && _wire[first].request.interestTaskIds.join(",").indexOf("200") >= 0,
                "completed task interest survives a full historical list");
            replyInterests(first);
            check(_acceptedTasks.length == 1 && _acceptedTasks[0] == "201",
                "real auto-accept callback advances the chain after interest saturation");
            replyInterests(first);
            check(_acceptedTasks.length == 1, "duplicate completed projection cannot accept the next task twice");

            var held:Boolean=store.dirtyMark===true && archive.count===1 && archive.last.kind=="manual";
            if (!ArchiveFixture.complete(archive,"confirmed")) throw new Error("map_auto_unsettled");
            check(held && store.calls==1 && store.reason=="task.auto_accept" && store.lastTask=="201"
                && !store.dirtyMark, "the new task is submitted once and remains dirty until confirmed");
            var accept:Function = _root.GetTask;
            _root.GetTask = function(id:String):Boolean { return false; };
            TaskUtil.requestAutoAcceptAfterFinish("200");
            replyInterests(_wire.length - 1);
            check(store.calls == 1, "rejected duplicate acceptance does not save again");
            _root.GetTask = accept;
            TaskUtil.requestAutoAcceptAfterFinish("201");
            _root.savePath = "other-isolated";
            replyInterests(_wire.length - 1);
            check(store.calls == 1 && _acceptedTasks.length == 1, "changed slot drops the stale auto-accept reply");
            _root.savePath = "auto-accept-isolated";
            TaskUtil.requestAutoAcceptAfterFinish("201");
            _root.存档系统 = {};
            replyInterests(_wire.length - 1);
            check(store.calls == 1 && _acceptedTasks.length == 1, "changed save owner drops the stale reply");
            _root.存档系统 = store;
            TaskUtil.requestAutoAcceptAfterFinish("201");
            replyInterests(_wire.length - 1);
            ArchiveFixture.loseReply(archive);
            if (!ArchiveFixture.complete(archive,"not_committed")) throw new Error("map_auto_rejected");
            check(store.calls == 2 && archive.queries===1 && archive.count===2 && store.dirtyMark && store.lastTask == "202" && _acceptedTasks.length == 2,
                "a lost reply is queried exactly and rejection leaves the accepted task dirty");
            archive.failCapture=true;
            TaskUtil.requestAutoAcceptAfterFinish("202");
            replyInterests(_wire.length - 1);
            if (!ArchiveFixture.complete(archive,"not_committed")) throw new Error("map_auto_capture");
            check(store.calls==2 && archive.count===2 && store.dirtyMark && _root.tasks_to_do[2].id=="203" && _acceptedTasks.length==3,
                "capture exception leaves the appended task dirty without sending another image");

            // 长会话超过单包容量；每次只保留当前需要的任务事实。
            _acceptedTasks = [];
            for (i = 0; i < 130; i++) {
                TaskUtil.requestAutoAcceptAfterFinish(String(i));
                replyInterests(_wire.length - 1);
            }
            var queued:Boolean=archive.count===3 && archive.sm.saveStatus().pendingRequest && store.lastTask=="1";
            if (!ArchiveFixture.complete(archive,"confirmed")) throw new Error("map_auto_prior");
            var stillDirty:Boolean=store.dirtyMark===true;
            SaveManager.pump();
            if (!ArchiveFixture.complete(archive,"confirmed")) throw new Error("map_auto_tail");
            check(_acceptedTasks.length==130 && _acceptedTasks[129]=="130" && queued && stillDirty
                && store.lastTask=="130" && archive.count===4 && !store.dirtyMark,
                "130 sequential completions coalesce behind a pending save and the last task is confirmed");

            // 并发超过容量须分批；新增需求不得改变在途请求的采样签名。
            _interestResults = [];
            var ids:Array = interestIds(128, 0);
            MapDomainBridge.snapshot(captureInterestResult, ids);
            first = _wire.length - 1; ids[0] = "299";
            MapDomainBridge.snapshot(captureInterestResult, ["200"]);
            check(_wire.length - 1 == first && _wire[first].request.interestTaskIds[0] == "0",
                "snapshot clones caller ids and preserves its in-flight request");
            replyInterests(first);
            check(_interestResults.length == 1 && _interestResults[0].ok === true,
                "later interest demand does not invalidate the first projection signature");
            MapDomainBridge.tick();
            check(_wire.length - 1 > first && _wire[_wire.length - 1].request.interestTaskIds.length <= 128,
                "overflow snapshot demand is dispatched in a bounded second batch");
            replyInterests(_wire.length - 1);
            check(_interestResults.length == 2 && _interestResults[1].ok === true,
                "overflow waiter completes instead of silently timing out");

            // 工作台两个采样各需 128 个不同编号，不得把其中一份 receipt 配到半份事实。
            MapDomainBridge.snapshot(captureInterestResult);
            first = _wire.length - 1;
            var captureA:String = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", captureB:String = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
            ids = interestIds(128, 0);
            bridge.collect({sessionToken:bridge._sessionToken,contentDigest:bridge._loadedDigest,captureId:captureA,interestTaskIds:ids});
            ids[0] = "299";
            bridge.collect({sessionToken:bridge._sessionToken,contentDigest:bridge._loadedDigest,captureId:captureB,interestTaskIds:interestIds(128,128)});
            replyInterests(first); MapDomainBridge.tick();
            var batch:Object = _wire[_wire.length - 1].request;
            check(batch.captureIds.length == 1 && batch.captureIds[0] == captureA
                && batch.interestTaskIds.length == 128 && batch.interestTaskIds[0] == "0",
                "first capture keeps its complete immutable interest set and only its own receipt");
            replyInterests(_wire.length - 1); MapDomainBridge.tick();
            batch = _wire[_wire.length - 1].request;
            check(batch.captureIds.length == 1 && batch.captureIds[0] == captureB
                && batch.interestTaskIds.length == 128 && batch.interestTaskIds[0] == "128",
                "second capture is deferred with all its interests instead of truncated");
            replyInterests(_wire.length - 1);

            var before:Number = _acceptedTasks.length;
            TaskUtil.requestAutoAcceptAfterFinish("200");
            first = _wire.length - 1; bridge._sceneEpoch++;
            replyInterests(first);
            check(_acceptedTasks.length == before, "scene change prevents late automatic task acceptance");
            TaskUtil.requestAutoAcceptAfterFinish("200");
            first = _wire.length - 1; bridge._waiters[0].deadline = -1;
            replyInterests(first);
            check(_acceptedTasks.length == before && bridge._waiters.length == 0,
                "expired automatic task acceptance releases demand and ignores a late success");

            _interestResults = []; before = _wire.length;
            MapDomainBridge.snapshot(captureInterestResult, ["unknown"]);
            MapDomainBridge.snapshot(captureInterestResult, interestIds(129,0));
            check(_wire.length == before && _interestResults.length == 2
                && _interestResults[0].ok === false && _interestResults[1].ok === false,
                "unknown or individually oversized interests reject explicitly without a pending waiter");
        } finally {
            bridge._installed = false; bridge._waiters = []; bridge._flight = undefined;
            bridge.observeScene = oldObserve; world.refresh = oldRefresh; sampler.capture = oldCapture;
            TaskUtil.tasks = oldTasks;
            restoreFields(_root,rootFields,savedRoot);
            try {if (archive!=null) ArchiveFixture.end(archive);}
            finally {LegacySettingsAdmissionFixture.end(admission);}
        }
    }
    private static function hex(length:Number, seed:String):String {
        var out:String = "";
        while (out.length < length) out += seed;
        return out.substring(0, length);
    }
    private static function bootOf(token:String, content:String, definition:String, ids:Array):Object {
        return {version:2, sessionToken:token, contentDigest:content, definitionDigest:definition,
            taskIds:ids, chains:[], worldBindings:[], infrastructureKeys:[], availableTaskIds:[],
            structuredTaskIds:[], taskNpcLabels:{}, locationByHotspot:{alpha:"alpha"}, pageByHotspot:{},
            locationByFrame:{}, frames:{alpha:"甲场景"}, locationLabels:{}};
    }
    private static function captureSync(ok:Boolean, error:String, result:Object):Void {
        _syncCalls++;
        _lastSync = {ok:ok, error:error, result:result};
    }
    private static function checkTaskSync():Void {
        var bridge:Object = MapDomainBridge, world:Object = MapWorldNpcController;
        var server:Object = ServerManager.getInstance();
        var bridgeFields:Array = ["_installed","_bootstrap","_projection","_sessionToken","_loadedDigest","_loadedDefinitionDigest",
            "_knownTasks","_interests","_waiters","_flight","_navigationFlight","_syncFlight","_syncBootstrap",
            "_force","_acceptedRevision","_confirmedSignature","_helloFlight"];
        var savedBridge:Object = snapshotFields(bridge, bridgeFields);
        var oldObserve:Function = bridge.observeScene, oldRefresh:Function = world.refresh;
        var oldConnected:Boolean = server.isSocketConnected, oldBoot:Object = _root.__boot, oldSavePath:Object = _root.savePath;
        try {
            bridge.observeScene = function():Void {};
            world.refresh = function():Void {};
            server.isSocketConnected = true;
            _root.__boot = {mapDomainReady:false, mapDomainFailed:false};
            var base:Number = _wire.length;
            var tokenA:String = hex(32,"a"), contentA:String = hex(64,"c"), definition:String = hex(64,"d");
            bridge._installed = true; bridge._bootstrap = bootOf(tokenA, contentA, definition, ["1","2"]);
            bridge._sessionToken = tokenA; bridge._loadedDigest = contentA; bridge._loadedDefinitionDigest = definition;
            bridge._knownTasks = {}; bridge._knownTasks["$1"] = true; bridge._knownTasks["$2"] = true;
            bridge._interests = ["1"]; bridge._waiters = [];
            bridge._flight = undefined; bridge._navigationFlight = undefined; bridge._helloFlight = false;
            bridge._syncFlight = undefined; bridge._syncBootstrap = undefined;
            bridge._projection = {snapshot:{version:4}}; bridge._force = false;
            _syncCalls = 0; _lastSync = {};

            bridge._sessionToken = "";
            MapDomainBridge.syncTasks(captureSync);
            check(_syncCalls == 1 && _lastSync.ok === false && _lastSync.error == "map_domain_not_ready" && _wire.length == base,
                "task sync refuses to reach the wire without an installed session");
            bridge._sessionToken = tokenA;

            _root.savePath = "";
            MapDomainBridge.syncTasks(captureSync);
            var request:Object = _wire[base].request;
            var keyCount:Number = 0;
            for (var key:String in request) keyCount++;
            check(_wire.length == base + 1 && request.op == "task_sync" && request.version === 2
                && keyCount == 3 && request.savePath == "",
                "task sync reports the versioned operation, an empty savePath without a slot and no sampled game facts");
            MapDomainBridge.syncTasks(captureSync);
            check(_wire.length == base + 1 && _lastSync.ok === false && _lastSync.error == "task_sync_busy",
                "a second task sync is rejected while the first is still in flight");

            _wire[base].callback({success:true, result:{version:2, changed:false}});
            check(_lastSync.ok === true && _syncCalls == 3 && bridge._syncBootstrap == undefined
                && bridge._sessionToken == tokenA && bridge._loadedDigest == contentA,
                "an unchanged task catalog leaves the running session and content alone");

            _root.savePath = "slot_test_a";
            MapDomainBridge.syncTasks(captureSync);
            check(_wire[_wire.length - 1].request.savePath == "slot_test_a",
                "task sync reports the current save slot for the overlay source switch");
            _wire[_wire.length - 1].callback({success:true, result:{version:2, changed:false}});
            check(_lastSync.ok === true && bridge._syncBootstrap == undefined,
                "a slot change without host-side deltas keeps the running session");

            var staged:Object = bootOf(hex(32,"b"), hex(64,"e"), definition, ["1","2","3"]);
            bridge._flight = {stale:true};
            MapDomainBridge.syncTasks(captureSync);
            _wire[_wire.length - 1].callback({success:true, result:{version:2, changed:true, listChanged:false,
                changedFiles:["data/task/agent_tasks.json"], bootstrap:staged}});
            check(_lastSync.ok === true && _lastSync.result.changedFiles.length == 1 && bridge._syncBootstrap === staged
                && bridge._flight == undefined && bridge._sessionToken == tokenA && bridge._loadedDigest == contentA
                && bridge._bootstrap.taskIds.length == 2,
                "a changed catalog is staged without swapping the live session mid-reload");

            var sent:Number = _wire.length;
            bridge._waiters = [{ids:[], sceneEpoch:bridge._sceneEpoch, deadline:getTimer() + 3000,
                callback:function(ok:Boolean, error:String):Void {
                    org.flashNight.arki.map.MapDomainBridgeTest._interestResults.push(error);
                }}];
            _interestResults = [];
            MapDomainBridge.tick();
            check(_wire.length == sent && bridge._waiters.length == 1,
                "the pending commit window submits no projection and keeps its waiter");
            check(bridge.installResult({}, {success:false, error:"invalid_session"}) === false && bridge._bootstrap != undefined,
                "a stale invalid_session reply cannot drop the installed bootstrap during the window");

            check(MapDomainBridge.commitTaskSync() === true && bridge._sessionToken == staged.sessionToken
                && bridge._loadedDigest == staged.contentDigest && bridge._loadedDefinitionDigest == definition
                && bridge._bootstrap === staged && bridge._knownTasks["$3"] === true && bridge._knownTasks["$4"] == undefined
                && bridge._interests.length == 0 && bridge._syncBootstrap == undefined && bridge._projection == undefined
                && bridge._force === true && _root.__boot.mapDomainReady === true
                && _interestResults.length == 1 && _interestResults[0] == "map_content_reloaded",
                "commit swaps session, content digest and known tasks together and releases local waiters");
            check(MapDomainBridge.commitTaskSync() === false, "a second commit without a staged bootstrap changes nothing");

            MapDomainBridge.syncTasks(captureSync);
            _wire[_wire.length - 1].callback({success:false, error:"任务源目录为空或过大。"});
            check(_lastSync.ok === false && _lastSync.error == "任务源目录为空或过大。"
                && bridge._syncBootstrap == undefined && bridge._sessionToken == staged.sessionToken,
                "a rejected host reload keeps the previous catalog live");

            MapDomainBridge.syncTasks(captureSync);
            _wire[_wire.length - 1].callback({success:true, result:{version:2, changed:true, bootstrap:{version:2}}});
            check(_lastSync.ok === false && _lastSync.error == "invalid_bootstrap" && bridge._syncBootstrap == undefined,
                "a malformed staged bootstrap is rejected instead of half-installed");

            MapDomainBridge.syncTasks(captureSync);
            _wire[_wire.length - 1].callback({success:true, result:{version:2, changed:true,
                bootstrap:bootOf(hex(32,"e"), hex(64,"f"), hex(64,"9"), ["1"])}});
            check(_lastSync.ok === false && _lastSync.error == "definition_changed" && bridge._syncBootstrap == undefined,
                "task sync can never smuggle in a different map definition");

            var reloaded:Object = bootOf(hex(32,"c"), hex(64,"f"), definition, ["1","2","3"]);
            bridge.onHello({success:true, result:reloaded});
            check(bridge._sessionToken == reloaded.sessionToken && _root.__boot.mapDomainFailed === false,
                "a new task catalog under the same definition installs without a restart");
            bridge.onHello({success:true, result:bootOf(hex(32,"d"), hex(64,"f"), hex(64,"9"), ["1","2","3"])});
            check(bridge._sessionToken == reloaded.sessionToken && _root.__boot.mapDomainFailed === true,
                "a changed map definition still fails closed and demands a restart");

            MapDomainBridge.syncTasks(captureSync);
            _wire[_wire.length - 1].callback({success:true, result:{version:2, changed:true, bootstrap:staged}});
            server.isSocketConnected = false;
            MapDomainBridge.tick();
            check(bridge._syncBootstrap == undefined && bridge._bootstrap == undefined,
                "a dropped connection discards the staged bootstrap of a dead session generation");
        } catch(error) { _failed++; trace("[FAIL] unexpected task sync test exception: " + error); }
        finally {
            restoreFields(bridge, bridgeFields, savedBridge);
            bridge.observeScene = oldObserve; world.refresh = oldRefresh;
            server.isSocketConnected = oldConnected; _root.__boot = oldBoot; _root.savePath = oldSavePath;
        }
    }
    public static function runAllTests():Void {
        _passed = 0; _failed = 0; _wire = []; _facts = {chains:{主线:0},tasks:{},scene:{stageFlag:"甲场景"}}; _blocked = "";
        _fadeCount = 0; _frame = "";
        trace("=== MapDomainBridgeTest start ===");
        var bridge:Object = MapDomainBridge, sampler:Object = MapFactsSampler, stage:Object = StageRunSession;
        var panel:Object = MapPanelService, resolver:Object = MapHotspotResolver, world:Object = MapWorldNpcController;
        var server:Object = ServerManager.getInstance();
        var fields:Array = ["_installed","_bootstrap","_projection","_json","_loadedDigest","_sessionToken","_helloFlight","_flight",
            "_navigationFlight","_waiters","_interests","_knownTasks","_revision","_acceptedRevision","_sceneEpoch",
            "_lastWorld","_sceneCurrent","_scenePrevious","_signature","_confirmedSignature","_lastAttempt","_helloAttempt","_navigationBusyUntil","_force",
            "_loadedDefinitionDigest","_syncFlight","_syncBootstrap"];
        var saved:Object = snapshotFields(bridge,fields);
        var rootFields:Array = ["淡出动画","关卡结束界面","场景进入位置名","__pushMapHudState","gameworld","初始化NPC"];
        var rootSaved:Object = snapshotFields(_root,rootFields);
        var worldFields:Array = ["_entries","_permit","_permitPresence"];
        var worldSaved:Object = snapshotFields(world,worldFields);
        var oldCapture:Function = sampler.capture, oldBlock:Function = stage.getSceneExitBlockReason;
        var oldSend:Function = server.sendTaskWithCallback, oldHint:Function = panel.publishDeliveryHint, oldPending:Function = resolver.beginPending;
        try {
            bridge._installed = false; bridge._json = new LiteJSON(); bridge._bootstrap = {frames:{alpha:"甲场景",beta:"乙场景"},
                locationByHotspot:{alpha:"alpha",beta:"beta"},worldBindings:[]}; bridge._projection = undefined;
            bridge._loadedDigest = "content-a"; bridge._sessionToken = "session-a"; bridge._sceneEpoch = 1;
            bridge._revision = 0; bridge._acceptedRevision = -1; bridge._signature = ""; bridge._confirmedSignature = "";
            bridge._navigationFlight = undefined; bridge._flight = undefined; bridge._waiters = []; bridge._interests = [];
            bridge._knownTasks = {};
            sampler.capture = function():Object { return {ready:true,facts:org.flashNight.arki.map.MapDomainBridgeTest._facts}; };
            stage.getSceneExitBlockReason = function():String { return org.flashNight.arki.map.MapDomainBridgeTest._blocked; };
            server.sendTaskWithCallback = function(kind:String, request:Object, third:Object, callback:Function):Void {
                org.flashNight.arki.map.MapDomainBridgeTest._wire.push({request:request,callback:callback});
            };
            panel.publishDeliveryHint = function():Void {};
            resolver.beginPending = function():Void {};
            _root.__pushMapHudState = function():Void {};
            _root.关卡结束界面 = {_visible:1};
            _root.淡出动画 = {淡出跳转帧:function(frame:String):Boolean {
                org.flashNight.arki.map.MapDomainBridgeTest._fadeCount++;
                org.flashNight.arki.map.MapDomainBridgeTest._frame = frame;
                return true;
            }};

            var oldB:Number = start();
            _facts = {chains:{主线:1},tasks:{},scene:{stageFlag:"甲场景"}};
            reply(oldB, {admission:{admitted:true,hotspotId:"beta",locationId:"beta",frame:"乙场景"}});
            check(_result.ok === false && _fadeCount == 0, "reward changed facts rejects the old B admission");
            var freshA:Number = start(); reply(freshA, {});
            check(_result.ok === true && _fadeCount == 1 && _frame == "甲场景", "fresh A executes exactly once");
            reply(oldB, {}); check(_fadeCount == 1, "late duplicate B cannot override A");

            var scene:Number = start(); bridge._sceneEpoch++; reply(scene,{});
            check(_result.ok === false && _fadeCount == 1, "scene epoch change rejects an in-flight result");
            var session:Number = start(); bridge._sessionToken = "session-b"; reply(session,{});
            check(_result.ok === false, "session change rejects an in-flight result");
            var content:Number = start(); reply(content,{contentDigest:"other-content"});
            check(_result.ok === false, "content mismatch rejects execution");
            var lifecycle:Number = start(); _blocked = "combat_active"; reply(lifecycle,{});
            check(_result.ok === false && _fadeCount == 1, "late lifecycle lock is checked before fade");
            var count:Number = _wire.length; start();
            check(_result.ok === false && _wire.length == count, "active lifecycle stops even submitting a navigation RPC");
            _blocked = ""; var badFrame:Number = start();
            reply(badFrame,{admission:{admitted:true,hotspotId:"alpha",locationId:"alpha",frame:"伪造帧"}});
            check(_result.ok === false && _fadeCount == 1, "host admission must match the frozen physical route");
            bridge._navigationBusyUntil = 0;
            MapDomainBridge.navigate({kind:"navigate",targetId:"alpha"},captureResult,function():Boolean { return false; });
            reply(_wire.length-1,{}); check(_result.ok === false, "caller exact-operation guard runs before execution");

            var sameLocation:Number = start();
            reply(sameLocation, {projection:{snapshot:{version:4,currentHotspotId:"alpha"}, currentLocationId:"alpha", taskEndpoints:{}, placements:{}}});
            check(_result.ok === true && _fadeCount == 1, "same-location ordinary navigation succeeds without another fade");

            var acceptedFade:Function=_root.淡出动画.淡出跳转帧;
            var pendingCount:Number=0;
            resolver.beginPending=function():Void { pendingCount++; };
            _root.淡出动画.淡出跳转帧=function():Boolean { return false; };
            _root.场景进入位置名="原入口"; _root.关卡结束界面._visible=1;
            var rejectedFade:Number=start(); reply(rejectedFade,{});
            check(_result.ok===false && _result.error=="navigation_busy" && pendingCount==0
                && _root.场景进入位置名=="原入口" && _root.关卡结束界面._visible==1,
                "rejected fade keeps map open, entrance and pending destination unchanged");
            _root.淡出动画.淡出跳转帧=acceptedFade;
            var firstWaiter:Number = 0, secondWaiter:Number = 0;
            bridge._waiters = [{sceneEpoch:bridge._sceneEpoch,ids:[],callback:function():Void {
                firstWaiter++; MapDomainBridge.snapshot(function():Void { secondWaiter++; });
            }}];
            bridge.sendProjection(bridge.context()); reply(_wire.length-1,{});
            check(firstWaiter == 1 && secondWaiter == 0 && bridge._waiters.length == 1, "reentrant fresh waiter is retained, not overwritten by the completing batch");
            bridge.sendProjection(bridge.context()); reply(_wire.length-1,{});
            check(secondWaiter == 1 && bridge._waiters.length == 0, "new waiter consumes its own fresh projection");

            bridge._navigationBusyUntil = 0;
            check(bridge.canPresentMap(true), "unchanged map can display confirmed v4 snapshot");
            check(!bridge.canPresentMap(false), "disconnection rejects a cached map");
            bridge._syncBootstrap = {};
            check(!bridge.canPresentMap(true), "pending content swap prevents display reuse");
            bridge._syncBootstrap = undefined;
            bridge._waiters.push({captureId:"queued"});
            check(!bridge.canPresentMap(true), "display read never takes a pending capture");
            bridge._waiters.pop();
            bridge._navigationFlight = {};
            check(!bridge.canPresentMap(true), "navigation in flight requires a fresh map");
            bridge._navigationFlight = undefined;
            bridge._force = true;
            check(!bridge.canPresentMap(true), "explicit invalidation requires refresh");
            bridge._force = false;
            _facts.remainingStageNames = ["郊区"];
            check(!bridge.canPresentMap(true), "new stage target invalidates old map");
            delete _facts.remainingStageNames;
            check(!bridge.canPresentMap(true), "return to same facts does not reuse an older revision");

            world._entries = []; world._permit = undefined; world._permitPresence = false;
            _root.gameworld = {};
            var initialized:Number = 0, managedPermit:Boolean = false;
            _root.初始化NPC = function(npc:Object):Void { initialized++; managedPermit = MapWorldNpcController.hasPresencePermit(npc); npc.NPC初始化完毕 = true; };
            bridge._bootstrap.worldBindings = [{placementId:"place",locationId:"alpha",runtimeName:"甲",taskName:"甲",instanceName:"npc",ready:true}];
            var npc:Object = {_parent:_root.gameworld,_name:"npc",名字:"甲"};
            bridge._projection = {currentLocationId:"",placements:{place:{present:true,worldReady:true}}};
            check(MapWorldNpcController.intercept(npc), "explicit world identity is intercepted");
            MapWorldNpcController.refresh();
            check(npc._visible === false && initialized == 0, "unknown location cannot fall back to legacy initialization");
            bridge._projection.currentLocationId = "alpha"; MapWorldNpcController.refresh();
            check(npc._visible === true && initialized == 1 && managedPermit, "present bound NPC initializes with the scoped presence permit");
            MapWorldNpcController.refresh(); check(initialized == 1, "bound NPC initialization is exactly once");
            bridge._projection.placements.place.present = false; MapWorldNpcController.refresh();
            check(npc._visible === false && !MapWorldNpcController.canInteract(npc), "absent bound NPC is hidden and cannot interact");
            bridge._projection.placements.place.present = true; bridge._projection.placements.place.worldReady = false; MapWorldNpcController.refresh();
            check(npc._visible === true && MapWorldNpcController.canInteract(npc), "unready published source degrades to present instead of hiding NPC");
            var unmanaged:Object = {_parent:_root.gameworld,_name:"freeNpc",名字:"路人"};
            check(MapWorldNpcController.isManaged(npc) && !MapWorldNpcController.isManaged(unmanaged), "only world-bound NPCs require managed projection gating");
            var elsewhere:Object = {_parent:_root.gameworld,_name:"npc",名字:"甲"};
            bridge._projection.currentLocationId = "beta"; MapWorldNpcController.intercept(elsewhere); MapWorldNpcController.refresh();
            check(initialized == 2 && !managedPermit, "same name at an unbound location keeps legacy initialization");
            var savedTasks:Object = TaskUtil.tasks;
            var oldSceneFn:Function = sampler.scene;
            try {
                var mockTasks:Object = {};
                mockTasks["10"] = {id:10,get_npc:"路人",get_npc_hotspot:"",priority:1,_loadOrder:0};
                mockTasks["11"] = {id:11,get_endpoint:{mode:"fixed"},priority:5,_loadOrder:1};
                mockTasks["30003"] = {id:30003,get_npc:"前治安官",get_npc_hotspot:"base_lobby",finish_npc:"前治安官",finish_npc_hotspot:"base_lobby",priority:2,_loadOrder:2};
                mockTasks["70001"] = {id:70001,get_npc:"前治安官",get_npc_hotspot:"first_defense",finish_npc:"前治安官",finish_npc_hotspot:"first_defense",priority:3,_loadOrder:3};
                TaskUtil.tasks = mockTasks;
                bridge._bootstrap.structuredTaskIds = ["11"];
                bridge._bootstrap.locationByHotspot.base_lobby = "base_lobby";
                bridge._bootstrap.locationByHotspot.first_defense = "first_defense";
                bridge._bootstrap.locationByHotspot.lobby_entry = "base_lobby";
                bridge._bootstrap.locationByFrame = {};
                var mockLabels:Object = {};
                var lbl11:Object = {getRuntimeName:"专员",finish:"专员",finishRuntimeName:"专员"};
                lbl11["get"] = "专员";
                mockLabels["11"] = lbl11;
                bridge._bootstrap.taskNpcLabels = mockLabels;
                bridge._projection = undefined;
                _mockScene = {stageFlag:"",frameLabel:"",entrance:"",mapFrame:"",inCombat:false};
                sampler.scene = function():Object { return org.flashNight.arki.map.MapDomainBridgeTest._mockScene; };
                var fallbackIds:Array = TaskUtil.getTasksForNpc("路人", "");
                check(fallbackIds.length == 1 && fallbackIds[0] == 10 && !TaskUtil.requiresCurrentMapProjection("路人") && TaskUtil.requiresCurrentMapProjection("专员"),
                    "legacy unbound tasks resolve without projection while structured endpoints still require current projection");
                var unknownIds:Array = TaskUtil.getTasksForNpc("前治安官", "");
                check(unknownIds.length == 0
                    && !TaskUtil.taskNpcMatches(mockTasks["30003"], "finish", "前治安官", "")
                    && !TaskUtil.taskNpcMatches(mockTasks["70001"], "finish", "前治安官", "")
                    && TaskUtil.requiresCurrentMapProjection("前治安官"),
                    "hotspot-restricted legacy tasks never match an unknown location and wait for projection");
                var lobbyExplicit:Array = TaskUtil.getTasksForNpc("前治安官", "lobby_entry");
                check(lobbyExplicit.length == 1 && lobbyExplicit[0] == 30003
                    && TaskUtil.taskNpcMatches(mockTasks["30003"], "finish", "前治安官", "lobby_entry")
                    && !TaskUtil.taskNpcMatches(mockTasks["70001"], "finish", "前治安官", "lobby_entry")
                    && TaskUtil.taskNpcMatches(mockTasks["70001"], "finish", "前治安官", "first_defense"),
                    "explicit hotspot or alias resolves only the matching scene's task");
                var byFrame:Object = {};
                byFrame["基地大堂"] = "base_lobby";
                byFrame["地图-第一防线"] = "first_defense";
                bridge._bootstrap.locationByFrame = byFrame;
                _mockScene = {stageFlag:"",frameLabel:"基地地图",entrance:"基地大堂",mapFrame:"",inCombat:false};
                var lobbySync:Array = TaskUtil.getTasksForNpc("前治安官", "");
                check(lobbySync.length == 1 && lobbySync[0] == 30003
                    && TaskUtil.taskNpcMatches(mockTasks["30003"], "finish", "前治安官", "")
                    && !TaskUtil.taskNpcMatches(mockTasks["70001"], "finish", "前治安官", "")
                    && !TaskUtil.requiresCurrentMapProjection("前治安官"),
                    "bootstrap locationByFrame resolves current base scene synchronously without cross-scene misfire");
                _mockScene = {stageFlag:"",frameLabel:"外部地图",entrance:"基地大堂",mapFrame:"地图-第一防线",inCombat:false};
                var defenseSync:Array = TaskUtil.getTasksForNpc("前治安官", "");
                check(defenseSync.length == 1 && defenseSync[0] == 70001
                    && !TaskUtil.taskNpcMatches(mockTasks["30003"], "finish", "前治安官", "")
                    && TaskUtil.taskNpcMatches(mockTasks["70001"], "finish", "前治安官", ""),
                    "outdoor frameLabel skips stale base entrance and resolves outdoor mapFrame");
                _mockScene = {stageFlag:"",frameLabel:"外部地图",entrance:"",mapFrame:"地图-第一防线",inCombat:true};
                check(TaskUtil.getTasksForNpc("前治安官", "").length == 0
                    && TaskUtil.requiresCurrentMapProjection("前治安官"),
                    "combat scene never resolves non-combat hotspot tasks");
            } finally {
                TaskUtil.tasks = savedTasks;
                sampler.scene = oldSceneFn;
            }
            checkPanelResponses();
            checkMapReturn();
            checkInterestLifetimes();
            checkTaskSync();
        } catch(error) { _failed++; trace("[FAIL] unexpected bridge test exception: " + error); }
        finally {
            restoreFields(bridge,fields,saved); restoreFields(world,worldFields,worldSaved); restoreFields(_root,rootFields,rootSaved);
            sampler.capture = oldCapture; stage.getSceneExitBlockReason = oldBlock; server.sendTaskWithCallback = oldSend;
            panel.publishDeliveryHint = oldHint; resolver.beginPending = oldPending;
        }
        try { checkRemainingStageSampling(); }
        catch(sampleError) { _failed++; trace("[FAIL] unexpected remaining stage sampling exception: " + sampleError); }
        trace("MapDomainBridgeTest Tests Passed: " + _passed);
        trace("MapDomainBridgeTest Tests Failed: " + _failed);
        trace("=== MapDomainBridgeTest end ===");
    }
}
