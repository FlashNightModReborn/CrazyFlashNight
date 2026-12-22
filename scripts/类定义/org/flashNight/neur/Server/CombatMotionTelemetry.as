import org.flashNight.neur.Event.Delegate;

/** Read-only combat samples enabled by the qualification Host. */
class org.flashNight.neur.Server.CombatMotionTelemetry {
    public static var enabled:Boolean = false;
    // Explicit, bounded observer. No timer, registry scan or per-unit idle work.
    public static var enemyObserverEnabled:Boolean = false;
    private static var _enemyObserver:Object;
    private static var _enemyObservationSequence:Number = 0;

    private static var MAX_QUEUE_LENGTH:Number = 64;
    private static var MAX_FIELD_LENGTH:Number = 160;
    private static var MAX_BODY_BYTES:Number = 8192;
    private static var _timer:Number;
    private static var _port:Number;
    private static var _configured:Boolean = false;
    private static var _busy:Boolean = false;
    private static var _queue:Array = null;
    private static var _token:String = null;
    private static var _seq:Number = 0;
    private static var _active:Object;
    private static var _lastReady:Number = -1000;

    // Each missile keeps the immutable identity sampled by its own timeline.
    public static function phaseStarted(action:MovieClip, skill:String, phase:String):Void {
        if (!enabled || (skill != "追踪五连" && skill != "兽王崩拳")) return;
        var unit:MovieClip = action._parent;
        if (_root.控制目标 !== unit._name || unit.man !== action) return;
        checkLifecycle();
        var stamp:Object = {actor:unit._name, actorUID:unit.__dictUID, action:action._name,
            actionUID:action.__dictUID, owner:action.motionAction, worldUID:action.motionWorld,
            skill:skill, phase:phase, controlled:"true", priorUID:action.追踪编号};
        action.motionEvidence = stamp;
        _active = stamp;
    }

    public static function rankCandidates(stamp:Object, list:Array, ids:Array):Void {
        if (stamp == null || list == null) return;
        var nearest:Number = Infinity, highest:Number = -Infinity;
        for (var i:Number = 0; i < list.length; i++) {
            if (!isFiniteNumber(ids[i])) continue;
            var row:Object = list[i];
            if (row.距离 < nearest) { nearest = row.距离; stamp.nearestUID = ids[i]; }
            if (row.血量 > highest) { highest = row.血量; stamp.highestUID = ids[i]; }
        }
    }

    public static function actionFinished(action:MovieClip):Void {
        var stamp:Object = action.motionEvidence;
        if (!enabled || stamp == null || _active !== stamp) return;
        record("actionEnd", action, action._parent, undefined, "COMPLETED", "timeline-end",
            NaN, NaN, NaN, NaN, NaN, NaN, NaN, NaN, stamp.phase, undefined, stamp);
        _active = undefined;
        delete action.motionEvidence;
    }

    private static function checkLifecycle():Void {
        var stamp:Object = _active;
        if (stamp == null) return;
        var world:MovieClip = _root.gameworld;
        var unit:MovieClip = world[stamp.actor];
        var action:MovieClip = unit[stamp.action];
        if (world.__dictUID === stamp.worldUID && unit.__dictUID === stamp.actorUID
                && unit.hp > 0 && action.__dictUID === stamp.actionUID) return;
        record("actionEnd", undefined, undefined, undefined, "INTERRUPTED", "owner-ended",
            NaN, NaN, NaN, NaN, NaN, NaN, NaN, NaN, stamp.phase, undefined, stamp);
        _active = undefined;
    }

    public static function settlement(stamp:Object, shooter:MovieClip, target:MovieClip,
            actual:Boolean, geometric:Boolean, before:Number):Void {
        if (stamp.enemyObserverToken !== undefined) {
            enemySettlement(stamp, shooter, target, actual, geometric, before);
            return;
        }
        if (!enabled || stamp == null || stamp.actorUID !== shooter.__dictUID
                || stamp.worldUID !== _root.gameworld.__dictUID) return;
        record("settlement", undefined, shooter, target, actual ? "HIT" : (geometric ? "GEOMETRY_ONLY" : "MISS"),
            "damage-settlement", NaN, NaN, NaN, NaN, actual ? 1 : 0, NaN, NaN, NaN,
            stamp.phase, undefined, stamp, before);
    }
    private static var _dropped:Number = 0;

    public static function install():Void {
        if (_timer != undefined || _configured) return;
        _timer = setInterval(Delegate.create(CombatMotionTelemetry, pulse), 100);
    }

    public static function record(kind:String, action:MovieClip, unit:MovieClip, target:MovieClip,
            result:String, reason:String, startX:Number, startZ:Number, endX:Number, endZ:Number,
            hitCount:Number, candIndex:Number, candLen:Number, candScanned:Number, phase:String, note:String, stamp:Object, before:Number):Void {
        if (!enabled) return;
        if (stamp == null && action != undefined) stamp = action.motionEvidence;
        if (_token != null && _root.控制目标 != undefined && stamp == null && unit._name !== _root.控制目标) return;

        var row:Object = {seq:String(++_seq), kind:cleanKind(kind)};
        var snapshot:Object = _root.GameInput.snapshot;
        putNumber(row, "systemFrame", Number(_root.server.currentFrame));
        putNumber(row, "gameFrame", Number(_root.帧计时器.当前帧数));
        putNumber(row, "inputFrameSeq", Number(snapshot.inputFrameSeq));
        putNumber(row, "keyboardEpoch", Number(snapshot.keyboardEpoch));

        if (unit != undefined) {
            putText(row, "actor", String(unit._name));
            row.controlled = _root.控制目标 === unit._name ? "true" : "false";
            putNumber(row, "actorUID", unit.__dictUID);
            if (unit.攻击目标 != undefined) putText(row, "globalTarget", String(unit.攻击目标));
            putNumber(row, "hp", unit.hp);
        }
        if (action != undefined) {
            putText(row, "action", String(action._name));
            putNumber(row, "actionUID", action.__dictUID);
            putNumber(row, "owner", action.motionAction);
            if (action.motionTargetName != undefined) putText(row, "localTarget", String(action.motionTargetName));
            if (action.是否追踪 !== undefined) row.tracking = action.是否追踪 ? "true" : "false";
        }
        if (target != undefined) {
            putText(row, "target", String(target._name));
            putNumber(row, "targetUID", target.__dictUID);
            putNumber(row, "targetHp", target.hp);
        } else if (action != undefined) {
            putNumber(row, "targetUID", action.追踪编号);
        }
        if (_root.互动键 != undefined) row.eDown = Key.isDown(_root.互动键) ? "true" : "false";
        if (_root.奔跑键 != undefined) row.shiftDown = Key.isDown(_root.奔跑键) ? "true" : "false";

        if (stamp != null) {
            putText(row, "skill", stamp.skill);
            putText(row, "controlled", stamp.controlled);
            putText(row, "actor", stamp.actor);
            putText(row, "action", stamp.action);
            putNumber(row, "actorUID", stamp.actorUID);
            putNumber(row, "actionUID", stamp.actionUID);
            putNumber(row, "owner", stamp.owner);
            if (kind == "selectFollowPhase") {
                putNumber(row, "priorUID", stamp.priorUID);
                putNumber(row, "nearestUID", stamp.nearestUID);
                putNumber(row, "highestUID", stamp.highestUID);
            }
            if (phase == undefined) phase = stamp.phase;
        }
        putNumber(row, "beforeHp", before);
        if (isFiniteNumber(before) && target != undefined) putNumber(row, "damage", before - target.hp);
        putText(row, "phase", phase);
        putText(row, "result", result);
        putText(row, "reason", reason);
        putCoordinate(row, "startX", startX);
        putCoordinate(row, "startZ", startZ);
        putCoordinate(row, "endX", endX);
        putCoordinate(row, "endZ", endZ);
        putNumber(row, "hitCount", hitCount);
        putNumber(row, "candIndex", candIndex);
        putNumber(row, "candLen", candLen);
        putNumber(row, "candScanned", candScanned);
        putText(row, "note", note);

        if (_queue.length == MAX_QUEUE_LENGTH) {
            _queue.shift();
            _dropped++;
        }
        _queue.push(row);
    }

    private static function cleanKind(kind:String):String {
        if (typeof kind != "string") return "unknown";
        var first:Number = 0;
        while (first < kind.length && isKindPadding(kind.charCodeAt(first))) first++;
        var end:Number = Math.min(kind.length, first + MAX_FIELD_LENGTH);
        while (end > first && isKindPadding(kind.charCodeAt(end - 1))) end--;
        return end > first ? kind.substring(first, end) : "unknown";
    }

    private static function isKindPadding(code:Number):Boolean {
        // Include the Unicode whitespace the Host treats as a missing kind.
        return code <= 0x20 || code == 0x85 || code == 0xA0 || code == 0x1680
            || (code >= 0x2000 && code <= 0x200A) || code == 0x2028 || code == 0x2029
            || code == 0x202F || code == 0x205F || code == 0x3000;
    }

    private static function putText(row:Object, field:String, value:String):Void {
        if (typeof value == "string" && value.length > 0) row[field] = value.substr(0, MAX_FIELD_LENGTH);
    }

    private static function isFiniteNumber(value:Number):Boolean {
        return typeof value == "number" && isFinite(value);
    }

    private static function putNumber(row:Object, field:String, value:Number):Void {
        if (isFiniteNumber(value)) row[field] = value;
    }

    private static function putCoordinate(row:Object, field:String, value:Number):Void {
        if (!isFiniteNumber(value)) return;
        row[field] = Math.abs(value) < 1e13 ? Math.round(value * 100) / 100 : value;
    }

    private static function configuration(raw:String):Void {
        _busy = false;
        _configured = true;
        var config:Object;
        if (raw != null && raw.indexOf('"token"') >= 0) {
            var json:LiteJSON = new LiteJSON();
            config = json.parse(raw);
        }
        var token:String = config != null && config.enabled === true ? config.token : null;
        // The Host encodes 16 random bytes as 32 hex characters.
        if (typeof token == "string" && token.length == 32) {
            for (var i:Number = 0; i < token.length; i++) {
                if ("0123456789abcdefABCDEF".indexOf(token.charAt(i)) < 0) {
                    token = null;
                    break;
                }
            }
        } else {
            token = null;
        }

        _token = token;
        if (_token == null) {
            enabled = false;
            clearInterval(_timer);
            _timer = undefined;
            _queue = null;
            return;
        }
        _queue = [];
        enabled = true;
    }

    private static function acknowledged(raw:String):Void {
        _busy = false;
    }

    private static function pulse():Void {
        if (_busy) return;
        if (!_configured) {
            var port:Number = Number(_root.server.currentPort);
            if (!(port > 0)) return;
            _port = port;
            _busy = true;
            var config:LoadVars = new LoadVars();
            config.onData = Delegate.create(CombatMotionTelemetry, configuration);
            config.load("http://localhost:" + _port + "/combat-telemetry/config");
            return;
        }
        if (!enabled || _token == null) return;
        checkLifecycle();
        // Establish the pre-input cursor without requiring an unrelated attack to prime the recorder.
        var unit:MovieClip = _root.gameworld[_root.控制目标];
        if (unit != undefined && unit.hp > 0 && getTimer() - _lastReady >= 750) {
            _lastReady = getTimer();
            record("actorReady", undefined, unit, undefined, "READY", undefined,
                unit._x, unit.Z轴坐标, NaN, NaN, NaN, NaN, NaN, NaN, undefined, undefined);
        }
        if (_queue.length == 0) return;

        var row:Object = _queue.shift();
        var form:LoadVars = new LoadVars();
        form.token = _token;
        var field:String;
        for (field in row) {
            if (row.hasOwnProperty(field) && row[field] != undefined && row[field] !== "") {
                form[field] = String(row[field]).substr(0, MAX_FIELD_LENGTH);
            }
        }
        if (form.toString().length > MAX_BODY_BYTES) {
            // Halving long fields leaves room for percent-encoding within the Host limit.
            var longFormFieldLimit:Number = MAX_FIELD_LENGTH / 2;
            for (field in row) {
                if (form[field].length > longFormFieldLimit) {
                    form[field] = form[field].substr(0, longFormFieldLimit);
                }
            }
        }
        var reply:LoadVars = new LoadVars();
        reply.onData = Delegate.create(CombatMotionTelemetry, acknowledged);
        _busy = true;
        form.sendAndLoad("http://localhost:" + _port + "/combat-telemetry/event", reply, "POST");
    }

    public static function enableForTest(value:Boolean):Void {
        resetForTest();
        if (value) {
            _queue = [];
            enabled = true;
        }
    }

    public static function configureForTest(raw:String):Void {
        configuration(raw);
    }

    public static function resetForTest():Void {
        enabled = false;
        _queue = null;
        _token = null;
        _configured = false;
        _busy = false;
        _seq = 0;
        _dropped = 0;
        _active = undefined;
    }

    public static function inspectForTest():Object {
        return {enabled:enabled, seq:_seq, dropped:_dropped,
            queued:_queue == null ? 0 : _queue.length, events:_queue == null ? null : _queue.concat()};
    }

    /**
     * Qualification-only setup. sink receives detached scalar observations.
     * Existing UIDs are required: observation never signs a live business object.
     * Emitter decoration uses the already-supported motionEvidence field only
     * during the synchronous call, then restores the caller's original field.
     */
    public static function installEnemyObserver(actor:MovieClip, options:Object):Object {
        var world:MovieClip = _root.gameworld;
        if (enemyObserverEnabled || actor == null || actor._parent !== world
                || world[actor._name] !== actor || !isFiniteNumber(world.__dictUID)
                || !isFiniteNumber(actor.__dictUID) || typeof options.sink != "function"
                || typeof options.runId != "string" || options.runId == ""
                || !isFiniteNumber(options.limit) || options.limit < 1 || options.limit > 512) return undefined;
        var lease:Object = {token:{}, actorName:actor._name, actorUID:actor.__dictUID,
            worldUID:world.__dictUID, runId:options.runId, inputDigest:options.inputDigest,
            sink:options.sink, limit:Math.floor(options.limit), count:0, updates:0,
            stopped:false, dispatch:actor.dispatcher, actor:actor, cleanupConflict:false, ownerReferences:[]};
        _enemyObserver = lease;
        enemyObserverEnabled = true;
        if (typeof lease.dispatch.publish == "function") {
            lease.hadOwnPublish = lease.dispatch.hasOwnProperty("publish");
            lease.originalPublish = lease.dispatch.publish;
            lease.publishWrapper = enemyUpdateWrapper(lease);
            lease.dispatch.publish = lease.publishWrapper;
        }
        if (options.emissions === true) {
            if (typeof _root.子弹区域shoot传递 == "function") {
                lease.originalTransfer = _root.子弹区域shoot传递;
                lease.transferWrapper = enemyTransferWrapper(lease);
                // 现役 CfxAncientTurretPatch 会轮询最外层门标识。只透传已存在的门，
                // 避免重复套门使观察器无法卸载，未安装的门仍由原补丁负责。
                if (lease.originalTransfer["__cfxAncientShotGate"] === true)
                    lease.transferWrapper["__cfxAncientShotGate"] = true;
                _root.子弹区域shoot传递 = lease.transferWrapper;
            }
            if (typeof _root.子弹区域shoot == "function") {
                lease.originalLegacy = _root.子弹区域shoot;
                lease.legacyWrapper = enemyLegacyWrapper(lease);
                _root.子弹区域shoot = lease.legacyWrapper;
            }
        }
        emitEnemy(lease, {kind:"observer-installed", actorUID:lease.actorUID, worldUID:lease.worldUID});
        return lease;
    }

    public static function removeEnemyObserver(lease:Object):Object {
        if (lease == undefined || lease !== _enemyObserver || lease.stopped === true)
            return {stopped:false, conflict:false};
        lease.stopped = true;
        enemyObserverEnabled = false;
        _enemyObserver = undefined;
        var conflict:Boolean = false;
        if (lease.publishWrapper != undefined) {
            if (lease.dispatch.publish === lease.publishWrapper) {
                if (lease.hadOwnPublish) lease.dispatch.publish = lease.originalPublish;
                else delete lease.dispatch.publish;
            }
            else conflict = true;
        }
        if (lease.transferWrapper != undefined) {
            if (_root.子弹区域shoot传递 === lease.transferWrapper) _root.子弹区域shoot传递 = lease.originalTransfer;
            else conflict = true;
        }
        if (lease.legacyWrapper != undefined) {
            if (_root.子弹区域shoot === lease.legacyWrapper) _root.子弹区域shoot = lease.originalLegacy;
            else conflict = true;
        }
        lease.cleanupConflict = conflict;
        lease.sink = undefined;
        lease.dispatch = lease.actor = lease.pendingEmission = lease.ownerReferences = undefined;
        return {stopped:true, conflict:conflict, count:lease.count, updates:lease.updates};
    }

    private static function observedEnemy(lease:Object):MovieClip {
        var world:MovieClip = _root.gameworld;
        var actor:MovieClip = world[lease.actorName];
        return !lease.stopped && world.__dictUID === lease.worldUID
            && actor.__dictUID === lease.actorUID && actor._parent === world ? actor : undefined;
    }

    private static function emitEnemy(lease:Object, row:Object):Void {
        if (lease == undefined || lease.stopped || lease !== _enemyObserver) return;
        if (lease.count >= lease.limit) { removeEnemyObserver(lease); return; }
        row.schema = "enemy-motion-observation/v1";
        row.runId = lease.runId;
        row.inputDigest = lease.inputDigest;
        row.seq = ++lease.count;
        row.gameFrame = Number(_root.帧计时器.当前帧数);
        row.systemFrame = Number(_root.server.currentFrame);
        row.wallMilliseconds = getTimer();
        // Diagnostic errors must not replace the production method's result.
        try { lease.sink(row); }
        catch (observerError) { removeEnemyObserver(lease); return; }
        if (lease.count >= lease.limit) removeEnemyObserver(lease);
    }

    // Plain owner references do not inherit MovieClip path rebinding. Bounded by
    // the observer event cap, this table never adds fields to business owners.
    private static function enemyOwnerGeneration(lease:Object, owner:Object):Number {
        if (owner === undefined || owner === null) return 0;
        var references:Array = lease.ownerReferences;
        for (var i:Number = 0; i < references.length; i++) if (references[i] === owner) return i + 1;
        references.push(owner);
        return references.length;
    }

    private static function enemySnapshot(lease:Object, kind:String, action:MovieClip, owner:Object):Object {
        var actor:MovieClip = observedEnemy(lease);
        var row:Object = {kind:kind, actor:lease.actorName, actorUID:lease.actorUID,
            worldUID:lease.worldUID, actorCurrent:actor != undefined, updateOrdinal:lease.updates};
        if (actor == undefined) return row;
        row.x = actor._x; row.z = actor.Z轴坐标; row.y = actor._y;
        row.height = actor.Z轴坐标 - actor._y; row.startY = actor.起始Y;
        row.facing = actor.方向; row.state = actor.状态; row.hp = actor.hp;
        row.air = actor.浮空; row.flying = actor.飞行浮空; row.flyID = actor.flyID;
        row.visible = actor._visible; row.outCount = actor.__cullState.outCount;
        row.outerFrame = actor._currentframe; row.innerFrame = action._currentframe;
        row.actionUID = action.__dictUID;
        row.actionOwnerCurrent = owner !== undefined && action.enemyMotionOwner === owner;
        row.actionOwnerActive = owner.active;
        row.ownerGeneration = enemyOwnerGeneration(lease, owner);
        row.requestX = owner.targetX; row.requestZ = owner.targetZ;
        row.requestStartX = owner.startX; row.requestStartZ = owner.startZ;
        row.reason = owner.reason;
        row.collisionRevision = _global.org.flashNight.arki.collision.CollisionLayerRenderer.revision;
        row.xMin = _root.Xmin; row.xMax = _root.Xmax; row.zMin = _root.Ymin; row.zMax = _root.Ymax;
        row.onMap = isFiniteNumber(row.x) && isFiniteNumber(row.z)
            && isFiniteNumber(row.xMin) && isFiniteNumber(row.xMax)
            && isFiniteNumber(row.zMin) && isFiniteNumber(row.zMax)
            && row.x >= row.xMin && row.x <= row.xMax && row.z >= row.zMin && row.z <= row.zMax;
        var bounds:Object = actor.getBounds(_root);
        row.boundsXMin = bounds.xMin; row.boundsXMax = bounds.xMax;
        row.boundsYMin = bounds.yMin; row.boundsYMax = bounds.yMax;
        row.viewportWidth = Stage.width; row.viewportHeight = Stage.height;
        row.aabbLeft = actor.aabbCollider.left; row.aabbRight = actor.aabbCollider.right;
        row.aabbTop = actor.aabbCollider.top; row.aabbBottom = actor.aabbCollider.bottom;
        var depthOwner:Object = actor.__dmOwner;
        var manager:Object = _global.org.flashNight.gesh.depth.DepthManager.instance;
        row.actualDepth = actor.getDepth();
        row.ownerMode = depthOwner.mode; row.ownerPolicy = depthOwner.policy;
        row.ownerIndex = depthOwner.idx;
        row.hookInstalled = depthOwner.hook !== undefined && actor.swapDepths === depthOwner.hook;
        // Public read-only lookup; never ownerFor(), updateDepth() or swapDepths().
        if (typeof manager.getDepth == "function") row.ledgerDepth = manager.getDepth(actor, depthOwner);
        row.depthMatches = isFiniteNumber(row.ledgerDepth) && row.ledgerDepth === row.actualDepth;
        var target:MovieClip = _root.gameworld[actor.攻击目标];
        row.target = actor.攻击目标; row.targetUID = target.__dictUID;
        row.targetX = target._x; row.targetZ = target.Z轴坐标; row.targetY = target._y;
        return row;
    }

    public static function observeEnemyMotion(phase:String, action:MovieClip, owner:Object, result):Void {
        var lease:Object = _enemyObserver;
        if (!enemyObserverEnabled || action._parent.__dictUID !== lease.actorUID) return;
        var row:Object = enemySnapshot(lease, phase, action, owner);
        row.result = result;
        emitEnemy(lease, row);
    }

    // Class-method sink remains valid if a temporary bootstrap timeline unloads.
    // A diagnostic build must retain trace actions; normal publish may strip them.
    public static function traceEnemyObservation(row:Object):Void {
        var json:LiteJSON = new LiteJSON();
        trace("ENEMY_MOTION_OBSERVER " + json.stringifySafe(row));
    }

    private static function enemyUpdateWrapper(lease:Object):Function {
        return function(eventName:String):Object {
            var original:Function = lease.originalPublish;
            var observed:Boolean = eventName === "UpdateEventComponent" && observedEnemy(lease) !== undefined;
            if (observed) {
                lease.updates++;
                var actor:MovieClip = observedEnemy(lease);
                emitEnemy(lease, enemySnapshot(lease, "update-before", actor.man, actor.man.enemyMotionOwner));
            }
            var answer:Object = original.apply(this, arguments);
            if (observed && !lease.stopped) {
                actor = observedEnemy(lease);
                emitEnemy(lease, enemySnapshot(lease, "update-after", actor.man, actor.man.enemyMotionOwner));
            }
            return answer;
        };
    }

    /** Capture once at emission. All identity fields below remain emission-time values. */
    public static function captureEnemyEmission(action:MovieClip, target:MovieClip, channel:String):Object {
        var lease:Object = _enemyObserver;
        if (!enemyObserverEnabled) return undefined;
        var actor:MovieClip = observedEnemy(lease);
        if (actor == undefined || action._parent !== actor) return undefined;
        // 观察者不补签业务 UID。无身份的发射可计数，不能参加归因。
        if (!isFiniteNumber(action.__dictUID) || !isFiniteNumber(target.__dictUID)
                || action.enemyMotionOwner == undefined || action.enemyMotionOwner.active !== true) {
            emitEnemy(lease, enemySnapshot(lease, "emission-unattributed", action, action.enemyMotionOwner));
            return undefined;
        }
        var stamp:Object = {enemyObserverToken:lease.token, emissionId:++_enemyObservationSequence,
            worldUID:lease.worldUID, actorUID:lease.actorUID, actor:lease.actorName,
            actionUID:action.__dictUID, action:action._name, ownerGeneration:enemyOwnerGeneration(lease, action.enemyMotionOwner), targetUID:target.__dictUID,
            target:target._name, channel:channel, innerFrame:action._currentframe,
            outerFrame:actor._currentframe, sourceX:actor._x, sourceZ:actor.Z轴坐标,
            sourceY:actor._y, sourceFrame:Number(_root.帧计时器.当前帧数)};
        var row:Object = enemySnapshot(lease, "emission-before", action, action.enemyMotionOwner);
        row.emissionId = stamp.emissionId; row.channel = channel;
        emitEnemy(lease, row);
        return stamp;
    }

    private static function enemyLegacyWrapper(lease:Object):Function {
        return function():Object {
            var original:Function = lease.originalLegacy;
            var prior:Object = lease.pendingEmission;
            var actor:MovieClip = observedEnemy(lease);
            if (actor != undefined && arguments[9] === lease.actorName)
                lease.pendingEmission = captureEnemyEmission(actor.man, _root.gameworld[actor.攻击目标], "legacy-shoot");
            var answer:Object;
            try { answer = original.apply(this, arguments); }
            finally { lease.pendingEmission = prior; }
            return answer;
        };
    }

    private static function enemyTransferWrapper(lease:Object):Function {
        return function(props:Object):Object {
            var original:Function = lease.originalTransfer;
            var actor:MovieClip = observedEnemy(lease);
            var stamp:Object;
            if (actor != undefined && props.发射者 === lease.actorName) {
                stamp = lease.pendingEmission;
                if (stamp == undefined)
                    stamp = captureEnemyEmission(actor.man, _root.gameworld[actor.攻击目标], "transfer-shoot");
            }
            var decorated:Boolean = stamp != undefined && props.motionEvidence === undefined;
            var hadEvidence:Boolean = props.hasOwnProperty("motionEvidence");
            var previous:Object = props.motionEvidence;
            if (decorated) props.motionEvidence = stamp;
            var answer:Object;
            try { answer = original.apply(this, arguments); }
            finally {
                if (decorated && props.motionEvidence === stamp) {
                    if (hadEvidence) props.motionEvidence = previous;
                    else delete props.motionEvidence;
                }
            }
            if (stamp != undefined) emitEnemy(lease, {kind:"emission-return", emissionId:stamp.emissionId,
                actorUID:stamp.actorUID, worldUID:stamp.worldUID, actionUID:stamp.actionUID, ownerGeneration:stamp.ownerGeneration,
                projectileType:typeof answer, projectileUID:answer.__dictUID,
                projectileName:answer._name, projectileOwner:answer.发射者名,
                returnedInstanceOnly:true, existingEvidencePreserved:!decorated});
            return answer;
        };
    }

    private static function enemySettlement(stamp:Object, shooter:MovieClip, target:MovieClip,
            actual:Boolean, geometric:Boolean, before:Number):Void {
        var lease:Object = _enemyObserver;
        if (!enemyObserverEnabled || stamp.enemyObserverToken !== lease.token) return;
        emitEnemy(lease, {kind:"settlement", emissionId:stamp.emissionId,
            actor:stamp.actor, actorUID:stamp.actorUID, worldUID:stamp.worldUID,
            actionUID:stamp.actionUID, ownerGeneration:stamp.ownerGeneration, sourceFrame:stamp.sourceFrame,
            sourceX:stamp.sourceX, sourceZ:stamp.sourceZ, sourceY:stamp.sourceY,
            currentShooterUID:shooter.__dictUID, currentWorldUID:_root.gameworld.__dictUID,
            sourceStillCurrent:stamp.actorUID === shooter.__dictUID && stamp.worldUID === _root.gameworld.__dictUID,
            targetUID:target.__dictUID, lockedTargetUID:stamp.targetUID,
            actual:actual, geometric:geometric, beforeHp:before, afterHp:target.hp,
            damage:before-target.hp});
    }
}
