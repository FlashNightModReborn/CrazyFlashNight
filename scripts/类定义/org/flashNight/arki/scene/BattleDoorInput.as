import org.flashNight.arki.key.KeyManager;
import org.flashNight.arki.pause.PauseManager;
import org.flashNight.arki.scene.PlayerSceneLifecycle;
import org.flashNight.arki.scene.StageRunSession;
import org.flashNight.arki.weather.WorldLightingBridge;

/** Keyboard movement across one accepted ordinary battlefield exit. */
class org.flashNight.arki.scene.BattleDoorInput {
    private static var current:Object;
    private static var entry:Object;
    private static var pauseGeneration:Object={};
    private static var observingPause:Boolean=false;
    private static function observePause():Void {
        if (observingPause) return;
        PauseManager.install();
        PauseManager.subscribe(onPause,null);
        observingPause=true;
    }
    private static function onPause(value, previous, writer):Void {
        if (value === true) {
            if (current != null) report("retired",current.requestId,"reason=pause writer="+String(writer)
                +" previous="+previous+" scene="+WorldLightingBridge.sceneNumber()
                +" frame="+_root.GameInput.snapshot.systemFrame);
            cancel();
        }
    }
    public static function cancel():Void {
        current=null;
        entry=null;
        pauseGeneration={};
    }
    private static function uintField(value, minimum:Number):Boolean {
        return typeof value == "number" && value >= minimum && value <= 2147483647 && Math.floor(value) === value;
    }
    private static function ordinaryActor(actor:Object):Boolean {
        return actor != null && actor.__playerSceneSpawn.kind === "player" && actor.hp > 0
            && actor.__cf6TraversalOwner === undefined && actor.__cf6ElevatorPoseOwner === undefined
            && actor.__cf6VehicleOwner === undefined && actor.__enemyActionRuntime.enabled !== true;
    }
    private static function report(event:String, request:String, detail:String):Void {
        var message:String="[BattleDoor] "+event+" request="+request+" "+detail;
        trace(message);
        var server:Object=_root.server;
        if (server != null && typeof server.sendServerMessage == "function") server.sendServerMessage(message);
    }
    private static function rejectControl(ticket:Object,frame:Number,reason:String):Number {
        report("control_rejected",ticket.requestId,"reason="+reason+" frame="+frame
            +" sourceEpoch="+ticket.descriptor.epoch+" snapshotEpoch="+_root.GameInput.snapshot.keyboardEpoch);
        current=null;
        return 0;
    }
    public static function offer(manager:Object):Object {
        var cell:Object = _root.GameInput;
        var world:Object = _root.gameworld;
        var actor:Object = world[_root.控制目标];
        var gate:Object = world.__playerSceneGate;
        var snapshot:Object = cell.snapshot;
        var scene:Number = WorldLightingBridge.sceneNumber();
        if (cell.passiveActive !== true || cell.bound !== true || cell.doorCarryVersion !== 1
                || !cell.isInputAdmitted() || _root.暂停 || _root.全鼠标控制
                || world.__stageIntroExecutionHeld === true || world.__combatAdmitted === false
                || !ordinaryActor(actor) || !PlayerSceneLifecycle.isReady(gate) || gate.published !== true
                || gate.manager !== manager || gate.run !== StageRunSession.getRunAuthority()
                || !uintField(scene,1) || !uintField(gate.stage,0) || gate.stage >= 2147483647
                || !uintField(snapshot.keyboardEpoch,1) || !uintField(snapshot.observationGeneration,1)
                || !uintField(snapshot.observedThrough,0)) return null;
        var keys:Array = [actor.左键, actor.右键, actor.上键, actor.下键, _root.奔跑键];
        for (var i:Number=0; i<keys.length; i++) {
            if (!uintField(keys[i],1) || keys[i] > 255) return null;
        }
        observePause();
        var prior:Object=actionScope(actor,snapshot.systemFrame);
        return {gate:gate, manager:manager, pauseGeneration:pauseGeneration, session:cell.sessionId, connection:cell.connectionIncarnation,
            keyRevision:KeyManager.getKeySettingsRevision(), actor:actor.__playerSceneActorIdentity,
            descriptor:{runId:StageRunSession.getCurrentRunId(),sourceScene:scene,sourceStage:gate.stage,
                targetStage:gate.stage+1,epoch:snapshot.keyboardEpoch,keys:keys,
                generation:snapshot.observationGeneration,through:snapshot.observedThrough,carried:prior == null ? 0 : prior.mask}};
    }
    /** Each first cover supersedes any preceding room's local authorization. */
    public static function cover(requestId:String, offer:Object):Object {
        current = null;
        entry = null;
        if (offer == null || offer.pauseGeneration !== pauseGeneration || _root.GameInput.doorCarryVersion !== 1
                || offer.gate !== _root.gameworld.__playerSceneGate || !PlayerSceneLifecycle.isReady(offer.gate)
                || _root.gameworld[_root.控制目标].__playerSceneActorIdentity !== offer.actor
                || offer.descriptor.sourceScene !== WorldLightingBridge.sceneNumber()) return null;
        offer.requestId=requestId;
        offer.fade=_root.淡出动画;
        offer.fadeIdentity=offer.fade.__transitionProjectionIdentity;
        current=offer;
        return offer.descriptor;
    }
    public static function reject(offer:Object):Void {
        if (offer != null && current === offer) current=null;
    }
    /** SceneChanged is emitted before the target's actor gate is built. Bind its
     * reset to the same admitted fade and the first distinct shared world. */
    public static function sceneResetWire():String {
        var t:Object=current;
        var world:Object=_root.gameworld;
        if (t == null || t.target != null || t.resetWorld != null || t.fade !== _root.淡出动画
                || t.fadeIdentity == null || t.fade.__transitionProjectionIdentity !== t.fadeIdentity
                || t.fade.跳转帧 !== "wuxianguotu_1" || _root.关卡标志 !== "wuxianguotu_1"
                || world.场景名 !== "wuxianguotu_1"
                || t.gate.run !== StageRunSession.getRunAuthority()
                || world.__stageReturnWorldIdentity == null || world.__stageReturnWorldIdentity === t.gate.world
                || _root.GameInput.doorCarryVersion !== 1) return "R";
        var scene:Number=WorldLightingBridge.sceneNumber();
        if (scene !== t.descriptor.sourceScene+1 || !uintField(scene,1)) return "R";
        t.resetWorld=world;
        t.resetIdentity=world.__stageReturnWorldIdentity;
        t.resetScene=scene;
        return "R|D1|"+t.requestId.substr(3)+"|"+t.descriptor.sourceScene+"|"+scene;
    }

    private static function matchesTarget(ticket:Object,gate:Object,owner:Object):Boolean {
        return gate!=null && gate.world===owner && gate.run===ticket.gate.run && gate.manager===ticket.manager
            && gate.stage===ticket.descriptor.targetStage && gate.context===ticket.gate.context && gate.slot===ticket.gate.slot;
    }

    /** The owned curtain still holds input while its new hero is being initialized. */
    public static function ownsCoveredBirth(actor:Object):Boolean {
        var t:Object=current;
        var world:Object=_root.gameworld;
        if (t==null || t.target!=null || world==null) return false;
        var gate:Object=world.__playerSceneGate;
        var spawn:Object=actor.__playerSceneSpawn;
        var inTarget:Boolean=t.resetWorld===world && t.resetIdentity===world.__stageReturnWorldIdentity
            && t.resetScene===WorldLightingBridge.sceneNumber();
        var sameFade:Boolean=t.fade===_root.淡出动画 && t.fade.__transitionProjectionIdentity===t.fadeIdentity;
        var stillCovered:Boolean=sameFade && !_root.GameInput.isInputAdmitted() && !_root.暂停;
        var expectedGate:Boolean=matchesTarget(t,gate,t.resetIdentity) && gate.failed!==true && gate.published!==true;
        var expectedBirth:Boolean=spawn!=null && spawn===gate.hero && spawn.gate===gate && spawn.kind==="player"
            && actor===world[_root.控制目标] && actor.__playerSceneActorIdentity===spawn.identity;
        if (inTarget && stillCovered && expectedGate && expectedBirth) return true;
        report("birth_pause",t.requestId,"targetWorld="+inTarget+" covered="+stillCovered+" sameFade="+sameFade
            +" gate="+expectedGate+" birth="+expectedBirth+" published="+gate.published
            +" frame="+_root.GameInput.snapshot.systemFrame);
        return false;
    }

    public static function finish(requestId:String, released:Boolean, world:Object, owner:Object, scene:Number):Void {
        var ticket:Object=current;
        if (ticket == null || ticket.requestId !== requestId) {
            report("finish_rejected",requestId,"reason=scope_missing scene="+scene+" released="+released);
            return;
        }
        var gate:Object=world == null ? null : world.__playerSceneGate;
        if (!released || world !== _root.gameworld || world !== ticket.resetWorld || owner !== ticket.resetIdentity
                || scene !== ticket.resetScene || owner == null || owner === ticket.gate.world
                || !matchesTarget(ticket,gate,owner) || !uintField(scene,0)
                || scene <= ticket.descriptor.sourceScene || scene !== WorldLightingBridge.sceneNumber()) {
            report("finish_rejected",requestId,"released="+released+" currentWorld="+(world===_root.gameworld)
                +" resetWorld="+(world===ticket.resetWorld)+" resetOwner="+(owner===ticket.resetIdentity)
                +" resetScene="+ticket.resetScene+" scene="+scene+" lightingScene="+WorldLightingBridge.sceneNumber()
                +" gate="+(gate!=null)+" gateOwner="+(gate.world===owner)+" sameRun="+(gate.run===ticket.gate.run)
                +" sameManager="+(gate.manager===ticket.manager)+" stage="+gate.stage+" expectedStage="+ticket.descriptor.targetStage
                +" sameContext="+(gate.context===ticket.gate.context)+" sameSlot="+(gate.slot===ticket.gate.slot));
            current=null;return;
        }
        ticket.target=gate;
        ticket.targetActor=gate.hero.identity;
        ticket.targetScene=scene;
        ticket.doorIdentity=world.门1.__battleDoorGeometry;
        entry=ticket;
        report("finish_ready",requestId,"scene="+scene+" stage="+gate.stage+" frame="+_root.GameInput.snapshot.systemFrame
            +" snapshotEpoch="+_root.GameInput.snapshot.keyboardEpoch+" admitted="+_root.GameInput.isInputAdmitted());
    }
    /** A newly pressed direction on the arrival frame is also fenced if the hero was born inside the exit. */
    private static function observeEntry(actor:Object, frame:Number, admitted:Boolean):Void {
        var t:Object=entry;
        if (t == null) return;
        var world:Object=_root.gameworld;
        if (t.target !== world.__playerSceneGate || t.target.world !== world.__stageReturnWorldIdentity
                || actor == null || t.targetActor !== actor.__playerSceneActorIdentity) {entry=null;return;}
        if (t.outsideFrame !== undefined && frame > t.outsideFrame) {entry=null;return;}
        if (t.entrySample === frame || !admitted || !_root.GameInput.isInputAdmitted() || _root.暂停
                || !t.target.started || t.target.startDispatching === true || !PlayerSceneLifecycle.isReady(t.target)
                || !ordinaryActor(actor) || world.__stageIntroExecutionHeld === true || world.__combatAdmitted === false
                || !uintField(frame,1) || frame !== _root.GameInput.snapshot.systemFrame) return;
        t.entrySample=frame;
        if (t.birthFrame === undefined) {t.birthFrame=frame;t.birthPressFloor=_root.GameInput.pressSerial;}
        var door:Object=world.门1;
        if (t.doorIdentity == null || door.__battleDoorGeometry !== t.doorIdentity
                || actor.area == null || !(door._width > 0 && door._height > 0)) return;
        var point:Object={x:0,y:0};
        actor.localToGlobal(point);
        if (door.hitTest(actor.area) && door.hitTest(point.x,point.y,true)) return;
        world.globalToLocal(point);
        var bounds:Object=door.getBounds(world);
        // Require the foot outside the exit's bounds by two world pixels; boundary jitter cannot arm a held key.
        if (point.x < bounds.xMin-2 || point.x > bounds.xMax+2
                || point.y < bounds.yMin-2 || point.y > bounds.yMax+2) t.outsideFrame=frame;
    }
    /** Both actor projections use the same committed system-frame snapshot. */
    public static function controlMask(actor:Object, frame:Number, admitted:Boolean):Number {
        if (entry != null) observeEntry(actor,frame,admitted);
        var t:Object=current;
        if (t == null) return 0;
        if (t.frame !== undefined && t.frame !== frame && t.mask === 0) {current=null;return 0;}
        var cell:Object=_root.GameInput;
        var gate:Object=t.target;
        var world:Object=_root.gameworld;
        if (gate == null) {
            // The first admitted frame may not be repaired by a later reveal receipt.
            if (admitted && world === t.resetWorld && cell.snapshot.keyboardEpoch > t.descriptor.epoch)
                return rejectControl(t,frame,"reveal_receipt_missing");
            return 0;
        }
        if (world.__playerSceneGate !== gate || world.__stageReturnWorldIdentity !== gate.world)
            return rejectControl(t,frame,"world");
        if (gate.run !== StageRunSession.getRunAuthority() || gate.run.outcome !== "active" || gate.run.life === "dead"
                || t.manager.currentStage !== gate.stage || t.targetScene !== WorldLightingBridge.sceneNumber())
            return rejectControl(t,frame,"stage");
        if (cell.doorCarryVersion !== 1 || cell.sessionId !== t.session || cell.connectionIncarnation !== t.connection)
            return rejectControl(t,frame,"connection");
        if (KeyManager.getKeySettingsRevision() !== t.keyRevision || String(_root.savePath) !== gate.slot)
            return rejectControl(t,frame,"binding_or_slot");
        if (gate.hero.identity !== t.targetActor || actor !== world[_root.控制目标]
                || actor.__playerSceneActorIdentity !== t.targetActor) return rejectControl(t,frame,"actor_identity");
        if (!ordinaryActor(actor)) return rejectControl(t,frame,"actor_owner");
        var keys:Array=t.descriptor.keys;
        if (actor.左键 !== keys[0] || actor.右键 !== keys[1] || actor.上键 !== keys[2]
                || actor.下键 !== keys[3] || _root.奔跑键 !== keys[4]) return rejectControl(t,frame,"keys_changed");
        if (!admitted || !cell.isInputAdmitted() || _root.暂停 || _root.全鼠标控制
                || gate.published !== true || !gate.setup || !gate.started || gate.startDispatching === true
                || world.__stageIntroExecutionHeld === true || world.__combatAdmitted === false
                || !PlayerSceneLifecycle.isReady(gate)) {
            if (t.frame !== undefined) return rejectControl(t,frame,"control_closed");
            if (t.waitLogged !== true) {
                t.waitLogged=true;
                report("control_waiting",t.requestId,"frame="+frame+" admitted="+admitted
                    +" snapshotEpoch="+cell.snapshot.keyboardEpoch+" paused="+_root.暂停
                    +" gateStarted="+gate.started+" gatePublished="+gate.published+" setup="+gate.setup);
            }
            return 0;
        }
        if (!uintField(frame,1) || cell.snapshot.systemFrame !== frame || !isFinite(actor._x) || !isFinite(actor.Z轴坐标))
            return rejectControl(t,frame,"snapshot_frame_or_foot");
        var wire:Object=cell.battleDoor;
        if (wire == null) return rejectControl(t,frame,"wire_missing");
        if (wire.requestId !== t.requestId || wire.sourceScene !== t.descriptor.sourceScene
                || wire.targetScene !== t.targetScene || wire.epoch !== cell.snapshot.keyboardEpoch
                || wire.epoch <= t.descriptor.epoch || wire.observationGeneration !== t.descriptor.generation
                || !uintField(wire.firstMask,0) || (wire.firstMask & 143) !== wire.firstMask
                || !uintField(wire.mask,0) || (wire.mask & 143) !== wire.mask)
            return rejectControl(t,frame,"wire_scope");
        if (t.frame === frame) return t.mask;
        if (t.frame === undefined) {
            t.firstFrame=frame;
            t.epoch=wire.epoch;
            t.mask=wire.firstMask;
        } else if (frame !== t.frame+1 || wire.epoch !== t.epoch) {current=null;return 0;}
        if ((wire.mask & t.mask) !== wire.mask) {current=null;return 0;}
        t.mask=wire.mask;
        t.frame=frame;
        t.wire=wire;
        return t.mask;
    }
    public static function actionScope(actor:Object, frame:Number):Object {
        var t:Object=current;
        if (t == null || t.frame !== frame || t.target !== _root.gameworld.__playerSceneGate
                || actor == null || t.targetActor !== actor.__playerSceneActorIdentity || actor !== _root.gameworld[_root.控制目标]) return null;
        var cell:Object=_root.GameInput;
        if (!cell.isInputAdmitted() || _root.暂停 || _root.全鼠标控制 || cell.snapshot.systemFrame !== frame
                || cell.snapshot.keyboardEpoch !== t.epoch || cell.battleDoor !== t.wire
                || cell.sessionId !== t.session || cell.connectionIncarnation !== t.connection
                || KeyManager.getKeySettingsRevision() !== t.keyRevision) return null;
        return t.wire;
    }
    /** Real new presses keep their normal behavior. A carried level must approach the exit in the new room. */
    public static function allowsExit(actor:Object, door:Object, vk:Number, pressed:Boolean, frame:Number):Boolean {
        var initial:Object=entry;
        if (initial != null && initial.target === _root.gameworld.__playerSceneGate && door.__battleDoorGeometry === initial.doorIdentity) {
            if (initial.birthFrame === undefined || frame <= initial.birthFrame) return false;
            if (initial.outsideFrame === undefined || frame <= initial.outsideFrame) {
                if (!pressed || !(_root.GameInput.getActorPress(actor,vk) > initial.birthPressFloor)) return false;
            }
        }
        var t:Object=current;
        if (t == null || t.target == null || t.target !== _root.gameworld.__playerSceneGate) return pressed;
        if (t.frame === undefined || frame <= t.firstFrame) return false;
        if (pressed) return true;
        if (t.frame !== frame || t.outsideFrame === undefined || frame <= t.outsideFrame
                || t.doorIdentity == null || door.__battleDoorGeometry !== t.doorIdentity
                || actionScope(actor,frame) == null) return false;
        var keys:Array=t.descriptor.keys;
        for (var i:Number=0; i<4; i++) if (vk === keys[i] && (t.mask & (1 << i)) != 0) return true;
        return false;
    }

    /** The caller has already replayed and validated the original I1 batch. */
    public static function stageWire(state:Object, batch:Object, parts:Array,
                                    version:Number, parse:Function):Object {
        var newEpoch:Boolean = batch.epoch !== state.receivedEpoch;
        var previous:Object = newEpoch ? null : state.doorCarry;
        var ticket:Object=current;
        if (newEpoch && ticket != null && batch.epoch > ticket.descriptor.epoch) {
            report("wire_first",ticket.requestId,"epoch="+batch.epoch+" batch="+batch.seq+" generation="
                +batch.observationGeneration+" carryFields="+(parts == null ? 0 : parts.length));
        }
        if (parts == null) return previous != null && previous.mask === 0 ? previous : null;
        if (version !== 1 || parts.length !== 17) return null;
        if (newEpoch) {
            if (batch.seq !== 1 || batch.edgeCount !== 0) return null;
            for (var i:Number = 0; i < 8; i++) if (batch.words[i] !== 0) return null;
        } else if (previous == null) return null;
        var request:Number = parse(parts[11], 1);
        var source:Number = parse(parts[12], 1);
        var target:Number = parse(parts[13], 1);
        var first:Number = parse(parts[14], 1);
        var mask:Number = parse(parts[15], 0);
        var runUp:Number = parse(parts[16], 0);
        if (request < 1 || source < 1 || target <= source || first < 1 || (first & 143) !== first
                || mask < 0 || (mask & first) !== mask || runUp < 0 || runUp > batch.observedThrough
                || (newEpoch && (first !== mask || runUp !== 0))) return null;
        var lostRun:Boolean = (first & 128) != 0 && (mask & 128) == 0;
        if (lostRun !== (runUp > 0)) return null;
        var id:String = "tr:" + request;
        if (previous != null && (previous.requestId !== id || previous.sourceScene !== source
                || previous.targetScene !== target || previous.firstMask !== first
                || (mask & previous.mask) !== mask || (previous.runUp !== 0 && previous.runUp !== runUp)
                || (previous.runUp === 0 && lostRun && runUp <= state.observedThrough))) return null;
        if (newEpoch) report("wire_ready",id,"epoch="+batch.epoch+" source="+source+" target="+target
            +" generation="+batch.observationGeneration+" mask="+mask);
        return {requestId:id, sourceScene:source, targetScene:target, epoch:batch.epoch, firstMask:first, mask:mask,
            runUp:runUp, observationGeneration:batch.observationGeneration, observedThrough:batch.observedThrough};
    }
}
