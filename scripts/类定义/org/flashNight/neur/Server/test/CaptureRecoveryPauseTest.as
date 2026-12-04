import FastJSON;
import org.flashNight.arki.pause.PauseManager;
import org.flashNight.arki.weather.WorldLightingBridge;
import org.flashNight.neur.Server.ServerManager;

/** Feed real AVM1 socket commands and frame sampling. Only the transport and frame subscribers are replaced. */
class org.flashNight.neur.Server.test.CaptureRecoveryPauseTest {
    private static var passed:Number;
    private static var failed:Number;
    private static function check(ok:Boolean, message:String):Void {
        if (ok) passed++;
        else { failed++; trace("CaptureRecoveryPauseTest FAIL " + message); }
    }

    private static function receiver():Object {
        var s:Object = {};
        s.__proto__ = ServerManager.prototype;
        s.jsonParser = new FastJSON();
        s._capturePauseIntent = null;
        s._capturePauseClaim = "";
        s._capturePauseAckPending = false;
        s._pauseDiagnosticSequence = 0;
        s.sendImmediate = function(line:String):Void { this.lastDiagnostic = line; };
        s.currentFrame = 0;
        s.gameFrame = 0;
        s.gameFrameAdvanced = false;
        s.isSocketConnected = true;
        s.eventBus = {publish:function():Void {}};
        s.sendTaskToNode = function(task:String, payload:Object):Boolean {
            if (task == "capture_recovery_pause_ack") this.lastAck = payload;
            return true;
        };
        return s;
    }

    private static function deliver(s:Object, scene:Number, op:Number, hold:Boolean, changes:Object):Void {
        var req:Object = {task:"cmd", action:"captureRecoveryPause", run:"0123456789abcdef0123456789abcdef",
            connection:1, scene:scene, operation:op, revision:hold ? 1 : 2, hold:hold, source:"1A", embed:4};
        for (var k:String in changes) req[k] = changes[k];
        s.onSocketData(s.jsonParser.stringify(req));
    }

    /** Optional standalone FP20 fixture. Only its loopback HTTP origin may supply the test port. */
    public static function startLoopback(port:Number):Void {
        if (!isFinite(port) || port < 1024 || port > 65535
                || _root._url.indexOf("http://127.0.0.1:" + port + "/") !== 0) return;
        PauseManager.install();
        PauseManager.set(false,"manual");
        _root.允许存档 = false;
        _root.savePath = "cf7_agent_capture_loopback_" + port;
        var peer:XMLSocket = new XMLSocket();
        var s:Object = receiver();
        // Keep port discovery inside the fixture. AS2's actual disconnect cleanup still runs.
        s.transitionTo = function(next:Number):Void {};
        var detached:Object;
        var finished:Boolean = false;
        var json:FastJSON = new FastJSON();
        var mc:MovieClip = _root.createEmptyMovieClip("__captureLoopback",_root.getNextHighestDepth());
        mc.onEnterFrame = function():Void { s.onEnterFrameHandler(); };
        s.sendTaskToNode = function(task:String, payload:Object):Boolean {
            if (task != "capture_recovery_pause_ack") return true;
            peer.send(json.stringify({type:"ack", payload:payload}));
            return true;
        };
        peer.onConnect = function(ok:Boolean):Void {
            if (!ok) return;
            s.xmlSocket = peer;
            s.isSocketConnected = true;
            peer.send(json.stringify({type:"ready", scene:WorldLightingBridge.getScene(), detached:detached}));
        };
        peer.onClose = function():Void {
            if (finished || s.xmlSocket !== peer) return;
            s.onSocketClose();
            detached = s.pauseDiagnostics("snapshot","detached",true,PauseManager.isPaused());
            peer.connect("127.0.0.1",port);
        };
        peer.onData = function(raw:String):Void {
            var msg:Object = json.parse(raw);
            if (msg.task == "cmd" && msg.action == "captureRecoveryPause") {
                s.onSocketData(raw);
            } else if (msg.fixture == "advance" || msg.fixture == "sample") {
                if (msg.fixture == "advance") WorldLightingBridge.sceneChanged();
                peer.send(json.stringify({type:msg.fixture, value:s.pauseDiagnostics("snapshot","requested",true,PauseManager.isPaused())}));
            } else if (msg.fixture == "finish") {
                finished = true;
                delete mc.onEnterFrame;
                mc.removeMovieClip();
                peer.close();
            }
        };
        System.security.loadPolicyFile("xmlsocket://127.0.0.1:" + port);
        peer.connect("127.0.0.1",port);
    }

    public static function runAllTests():Void {
        passed=0; failed=0;
        var oldPause:Boolean = PauseManager.isPaused();
        PauseManager.install();
        PauseManager.set(false,"manual");
        var s:Object = receiver();
        var a:Number = WorldLightingBridge.getScene();
        deliver(s,a,1,true,null);
        var claim:String=s._capturePauseClaim;
        var first:Object=s.pauseDiagnostics("snapshot","requested",true,true);
        var second:Object=s.pauseDiagnostics("snapshot","requested",true,true);
        check(first.pause.total==1 && first.pause.claims[0].id===claim
            && first.pause.claims[0].owner=="capture_recovery","snapshot identifies exact owner");
        check(s.jsonParser.stringify(first.pause)==s.jsonParser.stringify(second.pause)
            && s._capturePauseClaim===claim && s._capturePauseAckPending && s.gameFrame==0,"read does not change authority or clocks");
        first.capture.prior.operation=87; first.pause.claims[0].owner="changed";
        check(s._capturePauseIntent.operation==1 && PauseManager.diagnostics().claims[0].owner=="capture_recovery","snapshot detached from live state");
        s.onEnterFrameHandler();
        check(claim!="" && s.lastAck.claim===claim && s.lastAck.paused && s.gameFrame==0,"current hold frame ACK");
        WorldLightingBridge.sceneChanged();
        var b:Number=WorldLightingBridge.getScene();
        var other:String=PauseManager.lease(true,"webpanel");
        deliver(s,a,1,false,null);
        s.onEnterFrameHandler();
        check(s._capturePauseClaim=="" && s.lastAck.hold===false && s.lastAck.claim=="" && s.lastAck.paused,"old scene exact release ACK with other owner");
        PauseManager.releaseLease(other);
        s.onEnterFrameHandler();
        check(!PauseManager.isPaused() && s.gameFrameAdvanced,"simulation resumes without navigation or a new hold");
        var door:Object=org.flashNight.arki.scene.BattleDoorInput;
        door.observePause();
        var carry:Object={requestId:"next-door"};
        door.current=carry; door.entry=carry;
        deliver(s,a,1,false,{connection:2});
        s.onEnterFrameHandler();
        check(door.current===carry && door.entry===carry,"repeat release preserves next movement handoff");
        door.cancel();
        check(s.lastAck.connection==2 && s.lastAck.hold===false && !s.lastAck.paused,"idempotent retry on a newer connection");
        deliver(s,a,1,true,{connection:2});
        check(s._capturePauseClaim=="" && s._capturePauseIntent.revision==2,"stale hold cannot resurrect");
        if (s._capturePauseClaim!="") PauseManager.releaseLease(s._capturePauseClaim);

        s=receiver();
        deliver(s,a,4,false,null);
        check(s._capturePauseIntent==null,"historical release without prior rejected");
        deliver(s,b,4,false,null);
        check(s._capturePauseClaim=="" && s._capturePauseIntent.operation==4,"current no-op release");
        deliver(s,b,5,true,{connection:3});
        claim=s._capturePauseClaim;
        WorldLightingBridge.sceneChanged();
        var c:Number=WorldLightingBridge.getScene();
        var invalid:Array=[{run:"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"},{source:"1B"},{embed:7},
            {operation:6},{connection:2},{revision:1},{scene:a},{hold:true,revision:1},{operation:2.5},{scene:"wrong"}];
        for (var i:Number=0; i<invalid.length; i++) {
            if (invalid[i].connection == undefined) invalid[i].connection = 3;
            deliver(s,b,5,false,invalid[i]);
            check(s._capturePauseClaim===claim && s._capturePauseIntent.operation==5 && s._capturePauseIntent.hold,"reject foreign/stale packet "+i);
        }
        var logged:Number=s._pauseDiagnosticSequence;
        deliver(s,b,5,false,{scene:"wrong",connection:3});
        check(s._pauseDiagnosticSequence===logged,"same malformed intent is logged once");
        deliver(s,c,6,true,{connection:3});
        deliver(s,b,5,false,{connection:3});
        check(s._capturePauseClaim===claim && s._capturePauseIntent.scene==c && s._capturePauseIntent.operation==6,"new strict hold owns reused claim");
        deliver(s,c,7,false,{connection:3});
        check(s._capturePauseClaim=="" && s._capturePauseIntent.operation==7,"current higher operation release keeps its contract");
        deliver(s,c,8,true,{connection:3});
        WorldLightingBridge.sceneChanged();
        deliver(s,c,8,false,{connection:4});
        s.onEnterFrameHandler();
        check(s._capturePauseClaim=="" && s.lastAck.connection==4,"exact retirement accepts a newer connection");
        if (s._capturePauseClaim!="") PauseManager.releaseLease(s._capturePauseClaim);
        var owned:Array=[];
        for (var j:Number=0;j<66;j++) owned.push(PauseManager.lease(true,"dialogue"));
        var capped:Object=s.reportPauseDiagnostic("snapshot","requested",true,true);
        check(capped.pause.total==66 && capped.pause.truncated && capped.pause.claims.length==64
            && s.lastDiagnostic.length<=8192,"bounded snapshot reports overflow");
        check(PauseManager.isPaused() && PauseManager.diagnostics().total==66,"logging preserves every claim");
        var wire:Object=s.jsonParser.parse(s.lastDiagnostic.substr("[PauseDiagnostic] ".length));
        check(wire.id===capped.id,"emitted event id reflects the final record");
        for (j=0;j<owned.length;j++) PauseManager.releaseLease(owned[j]);
        owned=[];
        var wide:String="界界界界界界界界界界界界界界界界界界界界界界界界界界界界界界界界";
        for (j=0;j<64;j++) owned.push(PauseManager.lease(true,wide));
        capped=s.reportPauseDiagnostic("snapshot","requested",true,true);
        wire=s.jsonParser.parse(s.lastDiagnostic.substr("[PauseDiagnostic] ".length));
        var bytes:Number=0;
        for (j=0;j<s.lastDiagnostic.length;j++) {
            var unit:Number=s.lastDiagnostic.charCodeAt(j);
            bytes += unit<128 ? 1 : (unit<2048 ? 2 : 3);
        }
        check(bytes<=8192 && wire.pause.total==64 && wire.pause.truncated
            && wire.pause.claims.length==capped.pause.claims.length && wire.pause.claims.length<64,"emitted UTF-8 body obeys the same cap as the snapshot");
        for (j=0;j<owned.length;j++) PauseManager.releaseLease(owned[j]);
        PauseManager.set(true,"manual");
        check(!PauseManager.blocksMousePickupByPause() && PauseManager.diagnostics().baseManual,"manual pause permits mouse pickup");
        var firstOwner:String=PauseManager.lease(true,"webpanel");
        var secondOwner:String=PauseManager.lease(true,"dialogue");
        PauseManager.setRewardCommitPending(true);
        PauseManager.set(false,"manual");
        PauseManager.releaseLease(firstOwner);
        check(PauseManager.isPaused() && PauseManager.blocksMousePickupByPause() && PauseManager.diagnostics().total==1,"reward and second owner survive retirement");
        PauseManager.setRewardCommitPending(false);
        check(PauseManager.isPaused() && PauseManager.diagnostics().claims[0].id==secondOwner,"reward completion preserves remaining owner");
        PauseManager.releaseLease(secondOwner);
        check(!PauseManager.isPaused() && !PauseManager.diagnostics().baseManual,"last exact retirement honours manual cancellation");
        PauseManager.set(oldPause,"manual");
        trace("CaptureRecoveryPauseTest Tests Passed: "+passed);
        trace("CaptureRecoveryPauseTest Tests Failed: "+failed);
    }
}
