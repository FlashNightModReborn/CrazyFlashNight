/**
 * C# 地图域的有界事实桥。同步 getter 只读已确认投影；准入意图必须 fresh RPC + 执行前同帧复验。
 */
import org.flashNight.neur.Server.ServerManager;

class org.flashNight.arki.map.MapDomainBridge {
    private static var _installed:Boolean = false;
    private static var _bootstrap:Object;
    private static var _projection:Object;
    private static var _json:LiteJSON;
    private static var _loadedDigest:String = "";
    private static var _sessionToken:String = "";
    private static var _helloFlight:Boolean = false;
    private static var _flight:Object;
    private static var _navigationFlight:Object;
    private static var _waiters:Array;
    // 仅保留已接受投影的采样范围，供 isCurrent 按同一范围复核；不是历史关注缓存。
    private static var _interests:Array;
    private static var _knownTasks:Object;
    private static var _revision:Number = 0;
    private static var _acceptedRevision:Number = -1;
    private static var _sceneEpoch:Number = 0;
    private static var _lastWorld:Object;
    private static var _lastSlot:String;
    private static var _lastSaveOwner:Object;
    private static var _sceneCurrent:Object = {};
    private static var _scenePrevious:Object;
    private static var _signature:String = "";
    private static var _confirmedSignature:String = "";
    private static var _lastAttempt:Number = 0;
    private static var _helloAttempt:Number = 0;
    private static var _navigationBusyUntil:Number = 0;
    private static var _force:Boolean = false;
    // 定义摘要单独判定「必须重启」；内容摘要随任务目录热重载变化，不触发重启。
    private static var _loadedDefinitionDigest:String = "";
    private static var _syncFlight:Object;
    private static var _syncBootstrap:Object;

    public static function initialize():Void {
        if (_installed) return;
        _installed = true; _json = new LiteJSON(); _waiters = []; _interests = []; _knownTasks = {};
        _root.__boot.mapDomainReady = false;
        _root.__boot.mapDomainFailed = false;
        _root.gameCommands["mapDomainCollect"] = function(params:Object):Void {
            org.flashNight.arki.map.MapDomainBridge.collect(params);
        };
        if (_root.__mapDomainTick != undefined) _root.__mapDomainTick.removeMovieClip();
        var tick:MovieClip = _root.createEmptyMovieClip("__mapDomainTick", _root.getNextHighestDepth());
        tick.onEnterFrame = function():Void { org.flashNight.arki.map.MapDomainBridge.tick(); };
        observeScene();
        hello();
    }

    private static function log(message:String):Void {
        if (_root.server != undefined) _root.server.sendServerMessage("[MapDomain] " + message);
    }
    private static function hello():Void {
        if (_helloFlight || !ServerManager.getInstance().isSocketConnected) return;
        _helloFlight = true; _helloAttempt = getTimer();
        ServerManager.getInstance().sendTaskWithCallback("map_domain", {version:2, op:"hello"}, null, function(response:Object):Void {
            org.flashNight.arki.map.MapDomainBridge.onHello(response);
        }, 4000);
    }
    private static function onHello(response:Object):Void {
        _helloFlight = false;
        var result:Object = response.result;
        if (response.success !== true || !validBootstrap(result)) {
            _root.__boot.mapDomainFailed = true;
            log("静态地图加载失败：" + String(response.error || "invalid_bootstrap"));
            return;
        }
        if (_loadedDefinitionDigest != "" && _loadedDefinitionDigest != result.definitionDigest) {
            _root.__boot.mapDomainFailed = true;
            log("地图定义已变化，必须重启游戏，不混用已加载任务与新地图。");
            return;
        }
        installBootstrap(result);
        log("地图静态投影已安装，人物/驻点与任务端点同源。");
    }
    private static function validBootstrap(result:Object):Boolean {
        return result != undefined && result.version === 2 && typeof result.sessionToken == "string"
            && result.sessionToken.length == 32 && typeof result.contentDigest == "string"
            && result.contentDigest.length == 64 && typeof result.definitionDigest == "string"
            && result.definitionDigest.length == 64 && result.taskIds instanceof Array
            && result.chains instanceof Array && result.worldBindings instanceof Array
            && result.infrastructureKeys instanceof Array && result.availableTaskIds instanceof Array
            && result.taskNpcLabels != undefined && result.locationByHotspot != undefined && result.frames != undefined;
    }
    private static function installBootstrap(result:Object):Void {
        _loadedDigest = result.contentDigest; _loadedDefinitionDigest = result.definitionDigest;
        _sessionToken = result.sessionToken; _bootstrap = result;
        _knownTasks = {};
        for (var i:Number = 0; i < result.taskIds.length; i++) _knownTasks["$" + String(result.taskIds[i])] = true;
        _projection = undefined; _confirmedSignature = ""; _acceptedRevision = -1;
        _root.__boot.mapDomainReady = true;
        _root.__boot.mapDomainFailed = false;
        _force = true;
    }

    private static function observeScene():Void {
        if (!_installed) return;
        var scene:Object = _sceneCurrent;
        org.flashNight.arki.map.MapFactsSampler.writeScene(_root, scene);
        var previous:Object = _scenePrevious;
        if (_lastWorld !== _root.gameworld || _lastSlot !== String(_root.savePath)
                || _lastSaveOwner !== _root.存档系统 || previous == null
                || scene.stageFlag !== previous.stageFlag || scene.frameLabel !== previous.frameLabel
                || scene.entrance !== previous.entrance || scene.mapFrame !== previous.mapFrame
                || scene.inCombat !== previous.inCombat) {
            _lastWorld = _root.gameworld;
            _lastSlot = String(_root.savePath); _lastSaveOwner = _root.存档系统;
            // current 会被下次观察重写；previous 只在场景实际变化时更新，禁止共用引用。
            _scenePrevious = {stageFlag:scene.stageFlag, frameLabel:scene.frameLabel,
                entrance:scene.entrance, mapFrame:scene.mapFrame, inCombat:scene.inCombat};
            _sceneEpoch++;
            _projection = undefined; _confirmedSignature = ""; _force = true;
        }
    }
    private static function context(interests:Array):Object {
        observeScene();
        if (interests == undefined) interests = _interests;
        var sampled:Object = org.flashNight.arki.map.MapFactsSampler.capture(_bootstrap, interests);
        var signature:String = _json.stringifySafe({sceneEpoch:_sceneEpoch, ready:sampled.ready, facts:sampled.facts});
        if (signature != _signature) { _signature = signature; _revision++; }
        return {signature:signature, revision:_revision, sceneEpoch:_sceneEpoch, ready:sampled.ready, facts:sampled.facts,
            sessionToken:_sessionToken, contentDigest:_loadedDigest, deadline:getTimer() + 3000, interests:interests.slice()};
    }
    private static function payload(ctx:Object):Object {
        var interests:Array = [];
        for (var i:Number = 0; i < ctx.interests.length; i++) interests.push(ctx.interests[i]);
        return {version:2, op:"project", sessionToken:ctx.sessionToken, contentDigest:ctx.contentDigest,
            revision:ctx.revision, sceneEpoch:ctx.sceneEpoch, ready:ctx.ready, facts:ctx.facts,
            interestTaskIds:interests, captureIds:[], intent:null};
    }

    public static function tick():Void {
        if (!_installed) return;
        observeScene();
        if (!ServerManager.getInstance().isSocketConnected) {
            _sessionToken = ""; _bootstrap = undefined; _projection = undefined; _confirmedSignature = "";
            // 暂存的握手属于已死的会话世代；在飞的同步请求由 ServerManager 的关闭/超时回调收口。
            _syncBootstrap = undefined;
        }
        // 热重载提交前不发新投影：宿主已换会话令牌，旧包必然被判 invalid_session。
        if (_syncBootstrap != undefined) {
            expireWaiters();
            org.flashNight.arki.map.MapWorldNpcController.refresh();
            return;
        }
        if (_bootstrap == undefined) {
            if (getTimer() - _helloAttempt > 1000) hello();
            expireWaiters();
            org.flashNight.arki.map.MapWorldNpcController.refresh();
            return;
        }
        expireWaiters();
        if (_flight == undefined && (getTimer() - _lastAttempt > 200 || _force || _waiters.length > 0)) {
            var ctx:Object = projectionContext();
            if (ctx.ready || ctx.captureRequests.length > 0) {
                if (_force || _waiters.length > 0 || ctx.signature != _confirmedSignature) sendProjection(ctx);
                else _lastAttempt = getTimer();
            }
        }
        org.flashNight.arki.map.MapWorldNpcController.refresh();
    }
    private static function sendProjection(ctx:Object):Void {
        _flight = ctx; _force = false; _lastAttempt = getTimer();
        var request:Object = payload(ctx);
        // 采样 receipt 只随包含其完整需求的一包发出；发送前移出，防同步回调重入。
        for (var i:Number = 0; i < ctx.captureRequests.length; i++) {
            var capture:Object = ctx.captureRequests[i];
            request.captureIds.push(capture.captureId);
            for (var j:Number = _waiters.length - 1; j > -1; j--) {
                if (_waiters[j] === capture) { _waiters.splice(j, 1); break; }
            }
        }
        ServerManager.getInstance().sendTaskWithCallback("map_domain", request, null, function(response:Object):Void {
            org.flashNight.arki.map.MapDomainBridge.onProjection(ctx, response);
        }, 3000);
    }
    private static function installResult(ctx:Object, response:Object):Boolean {
        var result:Object = response.result;
        if (response.success !== true) {
            // 热重载窗口内旧包必然被判 invalid_session，此时暂存握手才是权威，不清已安装内容。
            if (response.error == "invalid_session" && _syncBootstrap == undefined) { _bootstrap = undefined; _sessionToken = ""; _projection = undefined; _helloAttempt = 0; }
            return false;
        }
        observeScene();
        if (getTimer() > ctx.deadline || ctx.sceneEpoch !== _sceneEpoch || ctx.sessionToken != _sessionToken
                || result.sessionToken != ctx.sessionToken || result.contentDigest != ctx.contentDigest
                || result.sceneEpoch !== ctx.sceneEpoch || result.revision !== ctx.revision
                || result.projection.snapshot.version !== 4) return false;
        var current:Object = context(ctx.interests);
        if (current.signature != ctx.signature || ctx.revision < _acceptedRevision) return false;
        _projection = result.projection; _interests = ctx.interests; _confirmedSignature = ctx.signature; _acceptedRevision = ctx.revision;
        return true;
    }
    private static function onProjection(ctx:Object, response:Object):Void {
        if (_flight !== ctx) return;
        _flight = undefined;
        if (!installResult(ctx, response)) { expireWaiters(); return; }
        var pending:Array = _waiters; _waiters = [];
        for (var i:Number = 0; i < pending.length; i++) {
            var waiter:Object = pending[i];
            if (waiter.captureId != undefined) { _waiters.push(waiter); continue; }
            if (getTimer() > waiter.deadline || waiter.sceneEpoch != _sceneEpoch) {
                waiter.callback(false, "map_facts_stale"); continue;
            }
            var ready:Boolean = true;
            for (var j:Number = 0; j < waiter.ids.length; j++) if (_projection.taskEndpoints[String(waiter.ids[j])] == undefined) ready = false;
            if (ready) waiter.callback(true, "");
            else _waiters.push(waiter);
        }
        org.flashNight.arki.scene.StageReturnOptions.onMapProjection();
        org.flashNight.arki.task.TaskDeliverySelection.onMapProjection();
        if (_root.__pushMapHudState != undefined) _root.__pushMapHudState(true);
        org.flashNight.arki.map.MapPanelService.publishDeliveryHint();
    }
    private static function expireWaiters():Void {
        var pending:Array = _waiters; _waiters = [];
        for (var i:Number = 0; i < pending.length; i++) {
            var waiter:Object = pending[i];
            if (waiter.captureId != undefined) {
                // Host 拥有采样的四秒超时；旧会话 receipt 不能送入新会话。
                if (!(getTimer() > waiter.deadline) && waiter.sessionToken == _sessionToken) _waiters.push(waiter);
            } else if (getTimer() > waiter.deadline || waiter.sceneEpoch != _sceneEpoch) waiter.callback(false, "map_facts_stale");
            else _waiters.push(waiter);
        }
    }
    // 单请求复制并校验；非法需求必须明确拒绝，不登记永远不可能满足的 waiter。
    private static function copyInterests(ids:Array):Array {
        var result:Array = [];
        if (ids == undefined) return result;
        if (!(ids instanceof Array) || ids.length > 128) return undefined;
        var seen:Object = {};
        for (var i:Number = 0; i < ids.length; i++) {
            var id:String = String(ids[i]);
            if (_knownTasks["$" + id] !== true) return undefined;
            if (seen["$" + id] !== true) { seen["$" + id] = true; result.push(id); }
        }
        return result;
    }
    // 每个需求整体加入或整体留待下包；不截断某一 capture/回调所依赖的任务集合。
    private static function appendInterests(batch:Array, ids:Array):Boolean {
        var seen:Object = {}, added:Array = [];
        var i:Number;
        for (i = 0; i < batch.length; i++) seen["$" + batch[i]] = true;
        for (i = 0; i < ids.length; i++) {
            if (seen["$" + ids[i]] !== true) { seen["$" + ids[i]] = true; added.push(ids[i]); }
        }
        if (batch.length + added.length > 128) return false;
        for (i = 0; i < added.length; i++) batch.push(added[i]);
        return true;
    }
    private static function projectionContext():Object {
        var interests:Array = [], captures:Array = [];
        for (var i:Number = 0; i < _waiters.length; i++) {
            var waiter:Object = _waiters[i];
            if (appendInterests(interests, waiter.ids) && waiter.captureId != undefined) captures.push(waiter);
        }
        var ctx:Object = context(interests);
        ctx.captureRequests = captures;
        return ctx;
    }
    // 只读地图可复用同一会话内、同一场景的已确认投影。每次仍从当前存档重新采样；
    // 不把命中作为导航准入，也不截走采集回执、带任务关注的读取或待提交的热重载。
    private static function canPresentMap(connected:Boolean):Boolean {
        if (!connected || _force || _flight != undefined || _helloFlight || _navigationFlight != undefined
                || _syncFlight != undefined || _syncBootstrap != undefined || _waiters.length != 0
                || getTimer() < _navigationBusyUntil || _projection == undefined
                || _projection.snapshot.version !== 4 || _confirmedSignature == ""
                || _acceptedRevision != _revision || _interests.length != 0) return false;
        var current:Object = context([]);
        return current.ready === true && _projection != undefined && !_force
            && current.revision == _acceptedRevision && current.signature == _confirmedSignature;
    }
    public static function snapshot(callback:Function, ids:Array, displayMap:Boolean):Void {
        observeScene();
        if (_bootstrap == undefined || _sessionToken == "") { callback(false, "map_domain_not_ready"); return; }
        var interests:Array = copyInterests(ids);
        if (interests == undefined) { callback(false, "invalid_task_ids"); return; }
        if (displayMap === true && ids == undefined && canPresentMap(ServerManager.getInstance().isSocketConnected)) {
            callback(true, "");
            return;
        }
        _waiters.push({callback:callback, ids:interests, sceneEpoch:_sceneEpoch, deadline:getTimer() + 3000});
        _force = true;
        tick();
    }
    private static function collect(params:Object):Void {
        if (_bootstrap == undefined || params.sessionToken != _sessionToken || params.contentDigest != _loadedDigest
                || typeof params.captureId != "string" || params.captureId.length != 32 || !(params.interestTaskIds instanceof Array)) return;
        var interests:Array = copyInterests(params.interestTaskIds);
        if (interests == undefined) return;
        var pendingCaptures:Number = 0;
        for (var i:Number = 0; i < _waiters.length; i++) {
            if (_waiters[i].captureId == params.captureId) return;
            if (_waiters[i].captureId != undefined) pendingCaptures++;
        }
        if (pendingCaptures >= 8) return;
        _waiters.push({captureId:params.captureId,ids:interests,sessionToken:_sessionToken,deadline:getTimer() + 4000});
        _force = true;
        tick();
    }

    /**
     * 请宿主重读任务目录并回报变化清单。宿主是变更权威：它决定哪些文件真的变了，
     * 游戏侧只按清单重载。changed 为真时内容与会话令牌已在宿主侧交换，本桥进入
     * 提交窗口，直到调用方在游戏侧重载完成后调用 commitTaskSync。
     */
    public static function syncTasks(callback:Function):Void {
        observeScene();
        if (!_installed || _bootstrap == undefined || _sessionToken == "") { callback(false, "map_domain_not_ready", undefined); return; }
        if (_syncFlight != undefined || _syncBootstrap != undefined) { callback(false, "task_sync_busy", undefined); return; }
        var flight:Object = {callback:callback};
        _syncFlight = flight;
        // savePath 一并上报：宿主据此把当前存档的覆盖层增量（data/rag/agent_saves/<slot>/）
        // 纳入变化清单；无存档或形态非法时传空串，宿主按无覆盖层处理。
        var savePath:String = (_root.savePath == undefined || _root.savePath == null) ? "" : String(_root.savePath);
        ServerManager.getInstance().sendTaskWithCallback("map_domain", {version:2, op:"task_sync", savePath:savePath}, null, function(response:Object):Void {
            org.flashNight.arki.map.MapDomainBridge.onTaskSync(flight, response);
        }, 5000);
    }
    private static function onTaskSync(flight:Object, response:Object):Void {
        if (_syncFlight !== flight) return;
        _syncFlight = undefined;
        var callback:Function = flight.callback;
        if (response.success !== true || response.result == undefined) { callback(false, String(response.error || "task_sync_failed"), undefined); return; }
        if (response.result.changed !== true) { callback(true, "", undefined); return; }
        if (!validBootstrap(response.result.bootstrap)) { callback(false, "invalid_bootstrap", undefined); return; }
        // 任务热重载永远不能成为换地图定义的后门：定义摘要必须与已装内容一致。
        if (_loadedDefinitionDigest != "" && _loadedDefinitionDigest != response.result.bootstrap.definitionDigest) {
            callback(false, "definition_changed", undefined); return;
        }
        // 在飞投影一律作废，其回调到达时因 _flight 已换而自行丢弃。
        _flight = undefined;
        _syncBootstrap = response.result.bootstrap;
        callback(true, "", response.result);
    }
    /**
     * 游戏侧任务数据重载完成后原子提交宿主回传的握手。提交前旧投影仍然生效，
     * 不出现「新任务目录 + 旧投影」或「新投影 + 旧任务数据」的混用瞬间。
     */
    public static function commitTaskSync():Boolean {
        var pending:Object = _syncBootstrap;
        if (pending == undefined) return false;
        _syncBootstrap = undefined;
        if (!validBootstrap(pending)) {
            _root.__boot.mapDomainFailed = true;
            log("任务热重载回执不正确，等待下次握手重建投影。");
            return false;
        }
        // 已接受投影的关注集合可能引用已被删除的任务，交给宿主复核会永久失败。
        _interests = [];
        var waiting:Array = _waiters; _waiters = [];
        for (var i:Number = 0; i < waiting.length; i++) {
            // 采样回执由宿主超时收口，这里只让本地回调立即拿到明确原因。
            if (waiting[i].captureId == undefined) waiting[i].callback(false, "map_content_reloaded");
        }
        installBootstrap(pending);
        log("任务目录已热重载，地图投影换到新会话。");
        return true;
    }

    public static function navigate(intent:Object, callback:Function, guard:Function):Void {
        observeScene();
        var lifecycleReason:String = org.flashNight.arki.scene.StageRunSession.getSceneExitBlockReason();
        if (lifecycleReason != "") { callback(false, lifecycleReason); return; }
        if (_bootstrap == undefined || _sessionToken == "") { callback(false, "map_domain_not_ready"); return; }
        if (_navigationFlight != undefined || getTimer() < _navigationBusyUntil) { callback(false, "navigation_busy"); return; }
        var interests:Array = copyInterests((intent.kind == "task_finish" || intent.kind == "task_delivery") ? [String(intent.taskId)] : []);
        if (interests == undefined) { callback(false, "invalid_task_ids"); return; }
        var ctx:Object = context(interests);
        if (!ctx.ready) { callback(false, "game_not_ready"); return; }
        ctx.callback = callback; ctx.guard = guard; _navigationFlight = ctx;
        var request:Object = payload(ctx); request.intent = intent;
        ServerManager.getInstance().sendTaskWithCallback("map_domain", request, null, function(response:Object):Void {
            org.flashNight.arki.map.MapDomainBridge.onNavigate(ctx, response);
        }, 3000);
    }
    /** 胜利返回只解析正式目的地，绝不绕过关卡返回事务执行地图导航。 */
    public static function resolveReturnPlan(intent:Object, callback:Function, guard:Function):Void {
        observeScene();
        if (_bootstrap == undefined || _sessionToken == "") { callback(false, "map_domain_not_ready"); return; }
        var interests:Array = copyInterests([String(intent.taskId)]);
        if (interests == undefined) { callback(false, "invalid_task_ids"); return; }
        var ctx:Object = context(interests);
        if (!ctx.ready || guard() !== true) { callback(false, "return_selection_stale"); return; }
        ctx.callback = callback; ctx.guard = guard;
        var request:Object = payload(ctx); request.intent = intent;
        ServerManager.getInstance().sendTaskWithCallback("map_domain", request, null, returnPlanCallback(ctx), 3000);
    }
    private static function returnPlanCallback(ctx:Object):Function {
        return function(response:Object):Void {
            org.flashNight.arki.map.MapDomainBridge.onReturnPlan(ctx, response);
        };
    }
    private static function onReturnPlan(ctx:Object, response:Object):Void {
        if (!installResult(ctx, response) || ctx.guard() !== true) { ctx.callback(false, "return_selection_stale"); return; }
        var plan:Object = response.result.admission;
        if (plan.admitted !== true || _bootstrap.frames[String(plan.locationId)] !== plan.frame) {
            ctx.callback(false, String(plan.error || "not_navigable")); return;
        }
        ctx.callback(true, "", plan);
    }

    private static function onNavigate(ctx:Object, response:Object):Void {
        if (_navigationFlight !== ctx) return;
        _navigationFlight = undefined;
        if (!installResult(ctx, response)) { ctx.callback(false, String(response.error || "map_facts_stale")); return; }
        var admission:Object = response.result.admission;
        if (admission.admitted !== true) { ctx.callback(false, String(admission.error || "not_navigable")); return; }
        if (org.flashNight.arki.scene.StageRunSession.getSceneExitBlockReason() != ""
                || (ctx.guard != undefined && ctx.guard() !== true)
                || _bootstrap.frames[String(admission.locationId)] !== admission.frame
                || typeof _root.淡出动画.淡出跳转帧 != "function") {
            ctx.callback(false, "not_navigable"); return;
        }
        // 已在目标地点时只完成动作，不重建场景或重置人物。
        if (String(_projection.currentLocationId) == String(admission.locationId)) {
            ctx.callback(true, ""); return;
        }
        var previousEntrance = _root.场景进入位置名;
        _root.场景进入位置名 = "出生地";
        if (_root.淡出动画.淡出跳转帧(String(admission.frame)) !== true) {
            _root.场景进入位置名 = previousEntrance;
            ctx.callback(false, "navigation_busy"); return;
        }
        _navigationBusyUntil = getTimer() + 1500;
        org.flashNight.arki.map.MapHotspotResolver.beginPending(String(admission.hotspotId));
        _root.关卡结束界面._visible = 0;
        ctx.callback(true, "");
    }

    public static function invalidate():Void { _force = true; }
    public static function getProjection():Object {
        observeScene();
        return _bootstrap == undefined || _sessionToken == "" ? undefined : _projection;
    }
    public static function getBootstrap():Object { return _bootstrap; }
    public static function getProjectionToken():String { return getProjection() == undefined ? "" : _sessionToken + "." + _acceptedRevision; }
    public static function getSceneEpoch():Number { observeScene(); return _sceneEpoch; }
    public static function locationForHotspot(id:String):String { return String(_bootstrap.locationByHotspot[id] || ""); }
    public static function pageForHotspot(id:String):String { return String(_bootstrap.pageByHotspot[id] || ""); }
    public static function endpoint(taskId:String, role:String):Object { return getProjection().taskEndpoints[taskId][role]; }
    public static function taskNpcLabel(taskId:String, role:String):String { return String(_bootstrap.taskNpcLabels[taskId][role] || ""); }
    public static function taskNpcRuntimeName(taskId:String, role:String):String { return String(_bootstrap.taskNpcLabels[taskId][role + "RuntimeName"] || ""); }
    public static function isCurrent():Boolean {
        if (_bootstrap == undefined || _projection == undefined || _sessionToken == "") return false;
        return context().signature == _confirmedSignature;
    }
}
