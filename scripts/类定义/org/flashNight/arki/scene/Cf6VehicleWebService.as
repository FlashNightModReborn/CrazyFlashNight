import org.flashNight.arki.pause.PauseManager;
import org.flashNight.arki.interaction.NativeInteractionContext;
import org.flashNight.arki.scene.StageReturnFlow;
import org.flashNight.arki.scene.BookRunRules;
import org.flashNight.arki.scene.BookDefinition;
import org.flashNight.arki.scene.BookRunClock;

/**
 * CF6 A07 公路突围 Web 面板桥接服务（史实线 / 61 计划双路线同步）。
 * 规则冻结：进入 A07 时通过暂停租约冻结 AS2 自机状态；Web 端运行独立耐久车战，
 * 支持自由重试、直接跳过与撤退返回基地；终态结算、历史 40000 金币拾取与
 * 61 计划持久 checkpoint 仍由 AS2 权威链承担；Web 启动前失败自动无缝回退旧原生车战。
 */
class org.flashNight.arki.scene.Cf6VehicleWebService {
    private static var _installed:Boolean = false;
    private static var _seq:Number = 0;
    private static var _active:Object;
    private static var _records:Object;
    private static var _order:Array;

    public static function install():Void {
        if (_installed) return;
        _installed = true;
        _records = {};
        _order = [];
        PauseManager.install();
        NativeInteractionContext.install();
        NativeInteractionContext.onSceneTeardown(onSceneTeardown);
        if (_root.gameCommands == undefined) _root.gameCommands = {};
        _root.gameCommands["cf6HighwayPrepared"] = function(p:Object):Void {
            org.flashNight.arki.scene.Cf6VehicleWebService.handle("prepared", p);
        };
        _root.gameCommands["cf6HighwayFinish"] = function(p:Object):Void {
            org.flashNight.arki.scene.Cf6VehicleWebService.handle("finish", p);
        };
    }

    private static function safeKeyCode(raw, fallback:Number):Number {
        var n:Number = Number(raw);
        if ((n - n) != 0 || n < 8 || n > 222 || Math.floor(n) != n) return fallback;
        return n;
    }

    private static function collectKeys():Object {
        return {
            up: safeKeyCode(_root.上键, 87),
            down: safeKeyCode(_root.下键, 83),
            left: safeKeyCode(_root.左键, 65),
            right: safeKeyCode(_root.右键, 68),
            fire: safeKeyCode(_root.A键, 74),
            boost: safeKeyCode(_root.B键, 75)
        };
    }

    /** 若当前环境支持 WebSocket 面板，则返回受管会话；否则返回 null 由调用方直走旧原生车战。 */
    public static function begin(room:Object, spec:Object):Object {
        install();
        var server:Object = _root.server;
        var run:Object = _root._saveExt.bookRun;
        if (room == null || room.mapId != "A07" || room.world == undefined
                || room.world !== _root.gameworld || room.owner == undefined
                || room.owner !== StageReturnFlow.worldIdentity(room.world)
                || run == null || run.bookId != "cf6-sting" || run.outcome != "active"
                || !BookDefinition.isCf6Route(run.routeId)
                || run.slot !== String(_root.savePath)
                || !BookRunRules.sameCf6Run(room.runIdentity, run)
                || server == null || server.isSocketConnected !== true
                || typeof server.sendTaskWithCallback != "function") {
            return null;
        }
        if (_active != null) dispose(_active);

        var sceneId:String = NativeInteractionContext.getSceneId();
        if (typeof sceneId != "string" || sceneId.length == 0) sceneId = "scene:a07:" + String(_seq + 1);
        var seedNum:Number = Number(run.seed);
        if ((seedNum - seedNum) != 0) seedNum = 0;
        else seedNum = Math.floor(seedNum);

        var s:Object = {
            v: 1,
            sessionId: "cf6hw:" + (++_seq),
            slot: String(_root.savePath),
            sceneId: sceneId,
            routeId: String(run.routeId),
            seed: seedNum,
            panelInstanceId: "",
            room: room,
            world: room.world,
            owner: room.owner,
            stageManager: room.stageManager,
            stageIndex: room.stageIndex,
            runIdentity: room.runIdentity,
            spec: spec,
            status: "waiting_intro",
            reason: "",
            began: 0,
            openAttempts: 0,
            retryCountdown: 0,
            openInFlight: false,
            hero: null,
            heroHidden: false,
            heroVisible: true,
            lease: undefined,
            clockCredited: false,
            goldCollected: false,
            closed: false
        };
        _active = s;
        _records[s.sessionId] = s;
        _order.push(s.sessionId);
        if (_order.length > 32) delete _records[String(_order.shift())];
        room.world.__cf6VehicleSession = s;
        return s;
    }

    private static function current(s:Object):Boolean {
        if (s == null || s.closed === true) return false;
        var run:Object = _root._saveExt.bookRun;
        return _active === s
            && s.slot === String(_root.savePath)
            && BookRunRules.sameCf6Run(s.runIdentity, run)
            && run != null && run.outcome == "active"
            && s.world === _root.gameworld
            && s.owner === StageReturnFlow.worldIdentity(s.world)
            && s.world.__cf6VehicleSession === s
            && s.stageManager != null
            && s.stageManager.gameworld === s.world
            && s.stageIndex === s.stageManager.currentStage
            && s.stageManager.isActive !== false
            && s.stageManager.isFailed !== true
            && s.stageManager.isFinished !== true;
    }

    private static function findHero(s:Object):MovieClip {
        if (s == null || s.world == undefined) return null;
        var hero:MovieClip = s.world[_root.控制目标];
        return hero != undefined && hero._parent === s.world ? hero : null;
    }

    private static function hideHero(s:Object):Void {
        if (s.heroHidden === true) return;
        var hero:MovieClip = findHero(s);
        if (hero != null) {
            s.hero = hero;
            s.heroVisible = hero._visible !== false;
            hero._visible = false;
            s.heroHidden = true;
        }
    }

    private static function restoreHero(s:Object):Void {
        if (s == null || s.heroHidden !== true) return;
        s.heroHidden = false;
        var hero:MovieClip = s.hero;
        s.hero = null;
        if (hero != undefined && s.world === _root.gameworld
                && s.owner === StageReturnFlow.worldIdentity(s.world)
                && hero._parent === s.world) {
            hero._visible = s.heroVisible !== false;
        }
    }

    private static function releaseLease(s:Object):Void {
        if (s != null && s.lease != undefined) {
            PauseManager.releaseLease(s.lease);
            s.lease = undefined;
        }
    }

    private static function acquireLease(s:Object):Void {
        if (s != null && s.lease == undefined) {
            s.lease = PauseManager.lease(true, "cf6_highway_web");
        }
    }

    private static function sendOpenRequest(s:Object):Void {
        var server:Object = _root.server;
        if (server == null || server.isSocketConnected !== true
                || typeof server.sendTaskWithCallback != "function") {
            enterFallback(s, "socket_unavailable");
            return;
        }
        s.openInFlight = true;
        s.openAttempts++;
        if (s.began == 0) s.began = getTimer();
        var openData:Object = {
            v: 1,
            sessionId: s.sessionId,
            slot: s.slot,
            sceneId: s.sceneId,
            routeId: s.routeId,
            seed: s.seed,
            keys: collectKeys()
        };
        server.sendTaskWithCallback(
            "panel_request",
            {panel: "cf6-highway", source: "cf6_a07", initData: openData},
            null,
            admissionCallback(s),
            20000
        );
    }

    private static function admissionCallback(s:Object):Function {
        return function(reply:Object):Void {
            org.flashNight.arki.scene.Cf6VehicleWebService.admitted(s, reply);
        };
    }

    public static function admitted(s:Object, reply:Object):Void {
        if (s == null || s.closed === true) return;
        s.openInFlight = false;
        if (_active !== s || s.status != "opening") return;
        if (!current(s)) {
            expire(s, "scene_changed");
            return;
        }
        if (reply != null && reply.success === true && reply.accepted === true
                && reply.panel === "cf6-highway" && reply.sessionId === s.sessionId) {
            return;
        }
        if (reply != null && reply.error === "panel_busy" && s.openAttempts < 15) {
            s.retryCountdown = 6;
            return;
        }
        enterFallback(s, reply != null && typeof reply.error == "string" && reply.error != ""
            ? reply.error : "open_rejected");
    }

    private static function enterFallback(s:Object, reason:String):Void {
        if (s == null || s.status == "complete" || s.status == "retreating"
                || s.status == "failed" || s.status == "fallback") return;
        s.status = "fallback";
        s.reason = reason;
        restoreHero(s);
        releaseLease(s);
        notifyExpired(s, reason);
        trace("[Cf6HighwayWeb] fallback to legacy AS2: " + s.sessionId + " " + reason);
    }

    public static function tick(s:Object):String {
        if (s == null || s.closed === true) return "cancelled";
        if (s.status == "fallback") return "fallback";
        if (s.status == "retreating") return "retreating";
        if (s.status == "failed") return "failed";
        if (!current(s)) {
            expire(s, "scene_changed");
            return "cancelled";
        }
        if (s.status == "complete") return "complete";

        if (s.status == "waiting_intro") {
            if (s.world.__stageIntroExecutionHeld === true
                    || s.world.__combatAdmitted === false
                    || org.flashNight.arki.ui.SceneTransitionService.isPresentationPending()) {
                return "loading";
            }
            acquireLease(s);
            hideHero(s);
            s.status = "opening";
            s.began = getTimer();
            sendOpenRequest(s);
            return s.status == "fallback" ? "fallback" : "loading";
        }

        if (s.status == "opening") {
            if (!s.openInFlight && s.retryCountdown > 0) {
                s.retryCountdown--;
                if (s.retryCountdown == 0) sendOpenRequest(s);
            }
            if (s.status == "opening" && getTimer() - s.began >= 25000) {
                enterFallback(s, "open_timeout");
                return "fallback";
            }
            return s.status == "fallback" ? "fallback" : "loading";
        }

        return s.status == "playing" ? "playing" : "loading";
    }

    private static function valid(p:Object):Boolean {
        return p != null && p.v === 1 && typeof p.callId == "number" && p.callId > 0
            && p.callId < 2147483647 && Math.floor(p.callId) == p.callId
            && typeof p.sessionId == "string" && p.sessionId.length > 0 && p.sessionId.length <= 80
            && typeof p.slot == "string" && p.slot.length > 0 && p.slot.length <= 160
            && typeof p.sceneId == "string" && p.sceneId.length > 0 && p.sceneId.length <= 160
            && BookDefinition.isCf6Route(p.routeId)
            && typeof p.panelInstanceId == "string" && p.panelInstanceId.length > 0 && p.panelInstanceId.length <= 160;
    }

    private static function matches(s:Object, p:Object):Boolean {
        return s != null && s.sessionId === p.sessionId && s.slot === p.slot
            && s.sceneId === p.sceneId && s.routeId === p.routeId
            && (s.panelInstanceId == "" || s.panelInstanceId === p.panelInstanceId);
    }

    /**
     * 史实线 A07 出生点默认投放 40000 金币可拾取物；Web 面板暂停 Flash 时
     * 玩家无法走上去拾取，此处在通关/跳过结算前经正式 PickUpManager 权威拾取一次。
     */
    private static function collectSpawnGold(s:Object):Void {
        if (s == null || s.goldCollected === true) return;
        s.goldCollected = true;
        var mgr:Object = _root.pickupItemManager;
        if (mgr == null || typeof mgr.getPickupItemDict != "function"
                || typeof mgr.pickup != "function") return;
        var dict:Object = mgr.getPickupItemDict();
        if (dict == null) return;
        var hero:MovieClip = findHero(s);
        if (hero == null) return;
        var list:Array = [];
        for (var k:String in dict) {
            var item:MovieClip = dict[k];
            if (item != null && item._parent === s.world && item.__pickupClaimed !== true
                    && (item.物品名 === "金钱" || item.物品名 === "金币")) {
                list.push(item);
            }
        }
        for (var i:Number = 0; i < list.length; i++) {
            try {
                mgr.pickup(list[i], hero, false);
            } catch (pickupErr) {
                trace("[Cf6HighwayWeb] spawn gold pickup error: " + pickupErr);
            }
        }
    }

    public static function handle(operation:String, p:Object):Void {
        if (!valid(p) || (operation != "prepared" && operation != "finish")) return;
        var s:Object = _records[p.sessionId];
        if (!matches(s, p)) {
            respond(p, operation, false, "expired", "stale_identity");
            return;
        }
        if (s.status == "complete" || s.status == "retreating"
                || s.status == "failed" || s.status == "fallback" || s.closed === true) {
            var terminalPhase:String = s.status == "complete" ? "finished"
                : s.status == "retreating" ? "retreated" : "expired";
            respond(p, operation, true, terminalPhase, "");
            return;
        }
        if (s !== _active || !current(s)) {
            expire(s, "scene_changed");
            respond(p, operation, true, "expired", "");
            return;
        }

        if (operation == "prepared") {
            if (s.panelInstanceId == "") s.panelInstanceId = p.panelInstanceId;
            if (s.status == "opening") s.status = "playing";
            respond(p, "prepared", true, "playing", "");
            return;
        }

        var reason:String = p.reason;
        if (reason != "complete" && reason != "skip" && reason != "retreat"
                && reason != "failed" && reason != "closed") {
            respond(p, "finish", false, s.status, "invalid_reason");
            return;
        }
        if (s.panelInstanceId == "") s.panelInstanceId = p.panelInstanceId;

        if (reason == "complete" || reason == "skip") {
            if (s.clockCredited !== true) {
                s.clockCredited = true;
                var ms:Number = Number(p.activePlayMs);
                if ((ms - ms) == 0 && ms >= 0 && ms <= 3600000) {
                    BookRunClock.addExternalActiveMs(_root._saveExt.bookRun, ms);
                }
            }
            collectSpawnGold(s);
            restoreHero(s);
            releaseLease(s);
            s.status = "complete";
            s.reason = reason;
            respond(p, "finish", true, "finished", "");
            return;
        }

        if (reason == "retreat") {
            var prevStatus:String = s.status;
            s.status = "retreating";
            s.reason = "retreat";
            restoreHero(s);
            releaseLease(s);
            var retreated:Boolean = false;
            try {
                if (typeof _root.返回基地 == "function" && _root.返回基地() !== false) {
                    retreated = true;
                }
            } catch (retreatErr) {
                retreated = false;
            }
            if (!retreated) {
                if (_active === s && !s.closed) {
                    s.status = prevStatus;
                    s.reason = "";
                    acquireLease(s);
                    hideHero(s);
                }
                respond(p, "finish", false, s.status, "return_base_failed");
                return;
            }
            respond(p, "finish", true, "retreated", "");
            return;
        }

        // reason == "failed" || reason == "closed"
        if (s.status == "waiting_intro" || s.status == "opening") {
            s.status = "fallback";
            s.reason = reason == "closed" ? "web-panel-closed-before-ready" : "web-panel-load-failed";
            restoreHero(s);
            releaseLease(s);
            respond(p, "finish", true, "expired", "");
            return;
        }
        // 已进入正式游玩后的异常关窗或故障不得授予通关，须 fail-closed 保留出口关闭。
        s.status = "failed";
        s.reason = reason == "closed" ? "web-panel-closed" : "web-panel-failed";
        restoreHero(s);
        releaseLease(s);
        respond(p, "finish", true, "expired", "");
    }

    private static function respond(p:Object, operation:String, success:Boolean, phase:String, error:String):Void {
        var server:Object = _root.server;
        if (server == null || server.isSocketConnected !== true
                || typeof server.sendTaskToNode != "function") return;
        server.sendTaskToNode("cf6_highway_response", {
            callId: p.callId,
            v: 1,
            sessionId: p.sessionId,
            slot: p.slot,
            sceneId: p.sceneId,
            routeId: p.routeId,
            panelInstanceId: p.panelInstanceId,
            operation: operation,
            success: success,
            phase: phase,
            error: error
        }, null);
    }

    private static function notifyExpired(s:Object, reason:String):Void {
        if (s == null || s.expiredNotified === true) return;
        s.expiredNotified = true;
        respond({
            callId: 0,
            sessionId: s.sessionId,
            slot: s.slot,
            sceneId: s.sceneId,
            routeId: s.routeId,
            panelInstanceId: s.panelInstanceId
        }, "finish", true, "expired", reason);
    }

    private static function expire(s:Object, reason:String):Void {
        if (s == null || s.closed === true) return;
        restoreHero(s);
        releaseLease(s);
        if (s.status != "complete" && s.status != "retreating" && s.status != "fallback") {
            s.status = "failed";
            s.reason = reason;
        }
        s.closed = true;
        if (_active === s) _active = null;
        if (s.world != undefined && s.world.__stageReturnWorldIdentity === s.owner
                && s.world.__cf6VehicleSession === s) {
            delete s.world.__cf6VehicleSession;
        }
        notifyExpired(s, reason);
    }

    public static function dispose(s:Object):Void {
        if (s == null || s.closed === true) return;
        var shouldNotify:Boolean = s.status != "complete" && s.status != "retreating";
        restoreHero(s);
        releaseLease(s);
        s.closed = true;
        if (_active === s) _active = null;
        if (s.world != undefined && s.world.__stageReturnWorldIdentity === s.owner
                && s.world.__cf6VehicleSession === s) {
            delete s.world.__cf6VehicleSession;
        }
        if (shouldNotify) notifyExpired(s, "disposed");
    }

    private static function onSceneTeardown():Void {
        if (_active != null && _active.status != "retreating") {
            expire(_active, "scene_changed");
        } else if (_active != null) {
            dispose(_active);
        }
    }

    public static function onTransportDisconnected():Void {
        var s:Object = _active;
        if (s == null || s.closed === true) return;
        if (s.status == "waiting_intro" || s.status == "opening") {
            enterFallback(s, "disconnected");
        } else if (s.status == "playing") {
            s.status = "failed";
            s.reason = "disconnected";
            restoreHero(s);
            releaseLease(s);
        }
    }
}
