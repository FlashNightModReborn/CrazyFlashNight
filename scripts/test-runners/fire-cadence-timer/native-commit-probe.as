// 仅由本地隔离 TestLoader 显式 include；生产代码不引用，不用于性能采样。
// 显式声明 channels，例如 ["keepshooting"] 或 ["keepshooting","keepshootingSubweapon"]。
// continuous只用于无阻断的完整连续实验；在最后一个完整游戏tick之后detach，BEGIN/END缺失不能验收。
_root.attachFireCadenceProbe = function(unit:Object, runId:String, kind:String, channels:Array):Object {
    if (unit == null || unit.dispatcher == null || typeof unit.dispatcher.subscribe != "function") return null;
    if (kind != "continuous" && kind != "tap" && kind != "lifecycle") return null;
    if (typeof runId != "string" || runId.length == 0 || runId.indexOf("\t") >= 0
            || runId.indexOf("\n") >= 0 || runId.indexOf("\r") >= 0) return null;
    if (channels == null || channels.length < 1 || channels.length > 3) return null;
    var declared:Object = {};
    for (var i:Number = 0; i < channels.length; i++) {
        var task:String = channels[i];
        if ((task != "keepshooting" && task != "keepshooting2" && task != "keepshootingSubweapon") || declared[task]) return null;
        declared[task] = true;
    }
    if (_root.__cadenceProbeSerial == undefined) _root.__cadenceProbeSerial = 0;
    var probe:Object = {unit:unit, dispatcher:unit.dispatcher, runId:runId, kind:kind,
        id:++_root.__cadenceProbeSerial, lanes:{}, detached:false};
    for (i = 0; i < channels.length; i++) {
        task = channels[i];
        var owner:Object = unit["_fireCadence_" + task];
        var initialCount:Number = owner != null ? owner.count : 0;
        var seen:Object = {owner:owner, weapon:owner != null ? owner.weapon : null, id:++_root.__cadenceProbeSerial,
            lastFrame:owner != null ? owner.lastFrame : -1, lastCount:initialCount, initialCount:initialCount, changed:false};
        probe.lanes[task] = seen;
        trace("CFN_CADENCE_BEGIN\t" + probe.runId + "\t" + probe.kind + "\t" + probe.id +
            "\t" + task + "\t" + seen.id + "\t" + _root.server.gameFrame +
            "\t" + _root.server.currentFrame + "\t" + initialCount);
    }
    probe.callback = function(owner:Object, stateName:String, remaining:Number, uiField:String, slot:String):Void {
        if (probe.detached || owner !== probe.unit) return;
        // 单持手枪2仍为主手射击中；实际通道由提交者给出的stateName决定，不能按slot猜测。
        var task:String = stateName == "主手射击中" ? "keepshooting" :
            (stateName == "副手射击中" ? "keepshooting2" :
                (stateName == "副武器射击中" ? "keepshootingSubweapon" : null));
        var seen:Object = probe.lanes[task];
        if (seen == null) return; // 未声明通道不计入本实验。
        var lane:Object = owner["_fireCadence_" + task];
        if (lane == null || lane.busy || lane.retired || lane.lastFrame != _root.server.gameFrame) return;
        if (seen.owner == null) { seen.owner = lane;seen.weapon = lane.weapon; }
        else if (seen.owner !== lane || (seen.weapon != null && seen.weapon !== lane.weapon)
                || (lane.lastFrame > seen.lastFrame && lane.count <= seen.lastCount)) {
            seen.owner = lane;seen.weapon = lane.weapon;seen.id = ++_root.__cadenceProbeSerial;
            seen.lastFrame = -1;seen.lastCount = 0;seen.changed = true;
        }
        if (seen.weapon == null) seen.weapon = lane.weapon;
        // BEGIN包含安装时已提交的count；只去重同一commit的重复updateBullet，不掩盖同帧第二次成功。
        if (seen.lastFrame == lane.lastFrame && lane.count == seen.lastCount) return;
        seen.lastFrame = lane.lastFrame;seen.lastCount = lane.count;
        trace("CFN_CADENCE\t" + probe.runId + "\t" + probe.kind + "\t" + probe.id + "\t" + seen.id +
            "\t" + task + "\t" + lane.lastFrame + "\t" + _root.server.currentFrame +
            "\t" + lane.count + "\t" + lane.mode + "\t" + lane.phase.intervalMs +
            "\t" + lane.phase.plannedFrames + "\t" + lane.phase.remainder +
            "\t" + lane.due + "\t" + lane.manualDue + "\t" + owner[slot].value.shot);
    };
    probe.detach = function():Void {
        if (probe.detached) return;
        probe.detached = true;
        // 绑定安装时的dispatcher，避免MovieClip同路径重建后错误退订新实例。
        probe.dispatcher.unsubscribe("updateBullet", probe.callback, probe);
        for (var task:String in probe.lanes) {
            var seen:Object = probe.lanes[task];
            var lane:Object = seen.owner;
            var count:Number = lane != null ? lane.count : 0;
            var lastFrame:Number = lane != null ? lane.lastFrame : -1;
            var due:Number = lane != null ? lane.due : 0;
            var current:Boolean = lane != null && !seen.changed && !lane.retired
                && probe.unit["_fireCadence_" + task] === lane;
            trace("CFN_CADENCE_END\t" + probe.runId + "\t" + probe.kind + "\t" + probe.id +
                "\t" + task + "\t" + seen.id + "\t" + _root.server.gameFrame +
                "\t" + _root.server.currentFrame + "\t" + count + "\t" + lastFrame +
                "\t" + due + "\t" + (current ? 1 : 0));
        }
        probe.unit = null;probe.dispatcher = null;
    };
    probe.dispatcher.subscribe("updateBullet", probe.callback, probe);
    return probe;
};
