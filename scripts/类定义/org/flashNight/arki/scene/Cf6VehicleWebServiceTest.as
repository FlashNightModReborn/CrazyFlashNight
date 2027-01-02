import org.flashNight.arki.scene.Cf6VehicleWebService;
import org.flashNight.arki.scene.BookRunClock;
import org.flashNight.arki.pause.PauseManager;
import org.flashNight.arki.interaction.NativeInteractionContext;
import org.flashNight.arki.ui.SceneTransitionService;

/** Focused AVM1 tests for Cf6VehicleWebService & BookRunClock.addExternalActiveMs. */
class org.flashNight.arki.scene.Cf6VehicleWebServiceTest {
    private static var passed:Number;
    private static var failed:Number;
    private static var ports:Array;

    private static function check(ok:Boolean, label:String):Void {
        if (ok) passed++;
        else { failed++; trace("[FAIL] Cf6VehicleWebServiceTest: " + label); }
    }

    private static function port(api:Object, key:String, value):Void {
        ports.push({api:api, key:key, value:api[key]});
        api[key] = value;
    }

    private static function makeFixture(routeId:String, socketReady:Boolean):Object {
        if (_root.gameworld != undefined && _root.gameworld._name == "__cf6HwWebFixture") {
            _root.gameworld.removeMovieClip();
        }
        _root.savePath = "cf6.highway.web.test";
        _root.当前关卡名 = "书中历险-毒刺行动";
        _root.控制目标 = "hero";
        _root.暂停 = false;
        _root.上键 = 73; // I
        _root.下键 = 75; // K
        _root.左键 = 74; // J
        _root.右键 = 76; // L
        _root.A键 = 90;  // Z
        _root.B键 = 88;  // X

        var run:Object = {
            bookId: "cf6-sting",
            routeId: routeId,
            outcome: "active",
            slot: String(_root.savePath),
            seed: 9123,
            startedAt: 1793000000000,
            playTimeMs: 12000,
            clockVersion: 1
        };
        _root._saveExt = {bookRun: run};

        var w:MovieClip = _root.createEmptyMovieClip("__cf6HwWebFixture", _root.getNextHighestDepth());
        _root.gameworld = w;
        var owner:Object = {};
        w.__stageReturnWorldIdentity = owner;
        w.__stageIntroExecutionHeld = true;
        w.__combatAdmitted = false;
        BookRunClock.resume(run);

        var h:MovieClip = w.createEmptyMovieClip("hero", 1);
        h.hp = 100;
        h.hp满血值 = 100;
        h._visible = true;

        var manager:Object = {
            gameworld: w,
            currentStage: 6,
            isActive: true,
            isFailed: false,
            isFinished: false,
            isCleared: false
        };

        var sentReq:Array = [];
        var sentResp:Array = [];
        var callbacks:Array = [];
        _root.server = {
            isSocketConnected: socketReady,
            sendTaskWithCallback: function(task:String, payload:Object, extra, cb:Function, timeout:Number):Void {
                sentReq.push({task:task, payload:payload});
                callbacks.push(cb);
            },
            sendTaskToNode: function(task:String, payload:Object, extra):Void {
                sentResp.push({task:task, payload:payload});
            }
        };

        var goldItem:MovieClip = w.createEmptyMovieClip("gold1", 2);
        goldItem.物品名 = "金钱";
        goldItem.数量 = 40000;
        goldItem.__pickupClaimed = false;
        var pickups:Array = [];
        var dict:Object = {};
        dict["0"] = goldItem;
        _root.pickupItemManager = {
            getPickupItemDict: function():Object { return dict; },
            pickup: function(item:MovieClip, actor:Object, anim:Boolean):Object {
                if (item.__pickupClaimed === true) return {success:false};
                item.__pickupClaimed = true;
                pickups.push({item:item, actor:actor, anim:anim});
                return {success:true};
            }
        };

        var retreats:Array = [];
        _root.返回基地 = function():Boolean {
            retreats.push(1);
            return _root.__cf6HwRetreatResult !== false;
        };
        _root.__cf6HwRetreatResult = true;

        var room:Object = {
            mapId: "A07",
            world: w,
            owner: owner,
            stageManager: manager,
            stageIndex: 6,
            runIdentity: {
                bookId: run.bookId,
                routeId: run.routeId,
                slot: run.slot,
                seed: run.seed,
                startedAt: run.startedAt
            }
        };
        return {
            run: run,
            world: w,
            hero: h,
            room: room,
            sentReq: sentReq,
            sentResp: sentResp,
            callbacks: callbacks,
            pickups: pickups,
            retreats: retreats
        };
    }

    private static function testBookRunClockExternalAdd():Void {
        var f:Object = makeFixture("historical", true);
        check(BookRunClock.addExternalActiveMs(f.run, 23450) === true, "valid external active ms accepted");
        check(f.run.playTimeMs === 35450, "external active ms accumulated onto playTimeMs");
        check(BookRunClock.addExternalActiveMs(f.run, 0) === true && f.run.playTimeMs === 35450, "zero external ms is valid no-op");
        check(BookRunClock.addExternalActiveMs(f.run, -5) === false, "negative external ms rejected");
        check(BookRunClock.addExternalActiveMs(f.run, 3600001) === false, "overflow external ms rejected");
        check(BookRunClock.addExternalActiveMs(f.run, Number.NaN) === false, "NaN external ms rejected");
    }

    private static function testOfflineReturnsNull():Void {
        var f:Object = makeFixture("historical", false);
        var s:Object = Cf6VehicleWebService.begin(f.room, {});
        check(s == null, "disconnected socket returns null for immediate legacy fallback");
    }

    private static function testCompleteFlowCollectsGoldAndCreditsClockOnce():Void {
        var f:Object = makeFixture("historical", true);
        var s:Object = Cf6VehicleWebService.begin(f.room, {});
        check(s != null && s.status == "waiting_intro", "session starts in waiting_intro");

        // Held by S4 intro comic -> must stay waiting without sending panel_request.
        check(Cf6VehicleWebService.tick(s) == "loading", "waits while stage intro holds execution");
        check(f.sentReq.length == 0 && f.hero._visible === true, "does not open panel or hide hero during S4");

        // S4 finishes and combat admitted -> opens cf6-highway with custom keys.
        f.world.__stageIntroExecutionHeld = false;
        f.world.__combatAdmitted = true;
        check(Cf6VehicleWebService.tick(s) == "loading", "transitions to opening once intro releases");
        check(f.sentReq.length == 1 && f.hero._visible === false, "sends panel_request and hides hero");
        check(f.sentReq[0].task == "panel_request" && f.sentReq[0].payload.panel == "cf6-highway"
            && f.sentReq[0].payload.source == "cf6_a07", "panel_request envelope exact");
        check(f.sentReq[0].payload.initData.keys.up == 73 && f.sentReq[0].payload.initData.keys.fire == 90
            && f.sentReq[0].payload.initData.keys.boost == 88, "forwards player custom keybindings");

        // Simulate panel_busy retry then accept.
        f.callbacks[0]({success:false, accepted:false, error:"panel_busy"});
        for (var i:Number = 0; i < 6; i++) Cf6VehicleWebService.tick(s);
        check(f.sentReq.length == 2, "retries panel_request after panel_busy backoff");
        f.callbacks[1]({success:true, accepted:true, panel:"cf6-highway", sessionId:s.sessionId});

        // Prepared binds panelInstanceId and marks playing.
        _root.gameCommands["cf6HighwayPrepared"]({
            v:1, callId:11, sessionId:s.sessionId, slot:s.slot, sceneId:s.sceneId,
            routeId:s.routeId, panelInstanceId:"panel:7"
        });
        check(Cf6VehicleWebService.tick(s) == "playing", "enters playing after prepared");
        check(f.sentResp.length == 1 && f.sentResp[0].payload.phase == "playing", "replies playing to prepared");

        // Foreign panelInstanceId finish must be rejected.
        _root.gameCommands["cf6HighwayFinish"]({
            v:1, callId:12, sessionId:s.sessionId, slot:s.slot, sceneId:s.sceneId,
            routeId:s.routeId, panelInstanceId:"panel:foreign", reason:"complete", activePlayMs:9999
        });
        check(s.status == "playing" && f.pickups.length == 0, "foreign instance cannot finish session");

        // Real complete credits clock once, collects 40k spawn gold once, restores hero & lease.
        _root.gameCommands["cf6HighwayFinish"]({
            v:1, callId:13, sessionId:s.sessionId, slot:s.slot, sceneId:s.sceneId,
            routeId:s.routeId, panelInstanceId:"panel:7", reason:"complete", activePlayMs:22500
        });
        check(Cf6VehicleWebService.tick(s) == "complete", "complete transitions session to complete");
        check(f.run.playTimeMs === 34500, "complete credits Host activePlayMs");
        check(f.pickups.length == 1 && f.hero._visible === true, "complete collects historical gold once and restores hero");
        check(f.sentResp[f.sentResp.length - 1].payload.phase == "finished", "complete responds finished");

        // Duplicate complete must not double-credit clock or pickup.
        _root.gameCommands["cf6HighwayFinish"]({
            v:1, callId:14, sessionId:s.sessionId, slot:s.slot, sceneId:s.sceneId,
            routeId:s.routeId, panelInstanceId:"panel:7", reason:"complete", activePlayMs:22500
        });
        check(f.run.playTimeMs === 34500 && f.pickups.length == 1, "duplicate complete is idempotent");
        Cf6VehicleWebService.dispose(s);
    }

    private static function testDirectSkipOnType61Route():Void {
        var f:Object = makeFixture("type61", true);
        f.world.__stageIntroExecutionHeld = false;
        f.world.__combatAdmitted = true;
        var s:Object = Cf6VehicleWebService.begin(f.room, {});
        Cf6VehicleWebService.tick(s);
        f.callbacks[0]({success:true, accepted:true, panel:"cf6-highway", sessionId:s.sessionId});
        _root.gameCommands["cf6HighwayPrepared"]({
            v:1, callId:21, sessionId:s.sessionId, slot:s.slot, sceneId:s.sceneId,
            routeId:"type61", panelInstanceId:"panel:21"
        });
        _root.gameCommands["cf6HighwayFinish"]({
            v:1, callId:22, sessionId:s.sessionId, slot:s.slot, sceneId:s.sceneId,
            routeId:"type61", panelInstanceId:"panel:21", reason:"skip", activePlayMs:0
        });
        check(Cf6VehicleWebService.tick(s) == "complete" && s.reason == "skip", "type61 direct skip completes A07 cleanly");
        check(f.run.playTimeMs === 12000, "zero-ms title skip preserves exact clock");
        Cf6VehicleWebService.dispose(s);
    }

    private static function testRetreatAndFailureBoundaries():Void {
        // 1. Retreat invokes _root.返回基地 and never sets complete.
        var f:Object = makeFixture("historical", true);
        f.world.__stageIntroExecutionHeld = false;
        f.world.__combatAdmitted = true;
        var s:Object = Cf6VehicleWebService.begin(f.room, {});
        Cf6VehicleWebService.tick(s);
        _root.gameCommands["cf6HighwayPrepared"]({
            v:1, callId:31, sessionId:s.sessionId, slot:s.slot, sceneId:s.sceneId,
            routeId:"historical", panelInstanceId:"panel:31"
        });
        _root.gameCommands["cf6HighwayFinish"]({
            v:1, callId:32, sessionId:s.sessionId, slot:s.slot, sceneId:s.sceneId,
            routeId:"historical", panelInstanceId:"panel:31", reason:"retreat", activePlayMs:5000
        });
        check(Cf6VehicleWebService.tick(s) == "retreating" && f.retreats.length == 1, "retreat invokes 返回基地 without completing");
        check(f.pickups.length == 0 && f.run.playTimeMs === 12000, "retreat does not credit gold or clock");
        Cf6VehicleWebService.dispose(s);

        // 2. Pre-ready failure falls back to legacy AS2.
        f = makeFixture("historical", true);
        f.world.__stageIntroExecutionHeld = false;
        f.world.__combatAdmitted = true;
        s = Cf6VehicleWebService.begin(f.room, {});
        Cf6VehicleWebService.tick(s);
        _root.gameCommands["cf6HighwayFinish"]({
            v:1, callId:41, sessionId:s.sessionId, slot:s.slot, sceneId:s.sceneId,
            routeId:"historical", panelInstanceId:"panel:41", reason:"failed", activePlayMs:0
        });
        check(Cf6VehicleWebService.tick(s) == "fallback" && f.hero._visible === true, "pre-ready failure falls back to legacy AS2");
        Cf6VehicleWebService.dispose(s);

        // 3. Mid-play close fails closed (never grants complete or silent fallback).
        f = makeFixture("historical", true);
        f.world.__stageIntroExecutionHeld = false;
        f.world.__combatAdmitted = true;
        s = Cf6VehicleWebService.begin(f.room, {});
        Cf6VehicleWebService.tick(s);
        _root.gameCommands["cf6HighwayPrepared"]({
            v:1, callId:51, sessionId:s.sessionId, slot:s.slot, sceneId:s.sceneId,
            routeId:"historical", panelInstanceId:"panel:51"
        });
        _root.gameCommands["cf6HighwayFinish"]({
            v:1, callId:52, sessionId:s.sessionId, slot:s.slot, sceneId:s.sceneId,
            routeId:"historical", panelInstanceId:"panel:51", reason:"closed", activePlayMs:8000
        });
        check(Cf6VehicleWebService.tick(s) == "failed" && f.pickups.length == 0, "mid-play unexpected close fails closed without clear");
        Cf6VehicleWebService.dispose(s);
    }

    public static function runAllTests():Void {
        passed = 0;
        failed = 0;
        ports = [];
        PauseManager.install();
        var keys:Array = ["gameworld","控制目标","savePath","_saveExt","当前关卡名","暂停","server","pickupItemManager",
            "返回基地","__cf6HwRetreatResult","上键","下键","左键","右键","A键","B键"];
        var saved:Object = {};
        for (var i:Number = 0; i < keys.length; i++) saved[keys[i]] = _root[keys[i]];

        var transApi:Object = SceneTransitionService;
        port(transApi, "isPresentationPending", function():Boolean { return false; });
        var ctxApi:Object = NativeInteractionContext;
        port(ctxApi, "getSceneId", function():String { return "scene:a07:test"; });

        try {
            testBookRunClockExternalAdd();
            testOfflineReturnsNull();
            testCompleteFlowCollectsGoldAndCreditsClockOnce();
            testDirectSkipOnType61Route();
            testRetreatAndFailureBoundaries();
        } catch (err) {
            check(false, "exception: " + err);
        } finally {
            if (_root.gameworld != undefined && _root.gameworld._name == "__cf6HwWebFixture") {
                _root.gameworld.removeMovieClip();
            }
            for (i = ports.length - 1; i >= 0; i--) ports[i].api[ports[i].key] = ports[i].value;
            for (i = 0; i < keys.length; i++) _root[keys[i]] = saved[keys[i]];
        }
        trace("Cf6VehicleWebServiceTest Tests Passed: " + passed);
        trace("Cf6VehicleWebServiceTest Tests Failed: " + failed);
    }
}
