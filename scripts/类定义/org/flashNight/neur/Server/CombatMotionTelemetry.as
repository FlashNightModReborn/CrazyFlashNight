import org.flashNight.neur.Event.Delegate;

/** Read-only combat samples enabled by the qualification Host. */
class org.flashNight.neur.Server.CombatMotionTelemetry {
    public static var enabled:Boolean = false;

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
}
