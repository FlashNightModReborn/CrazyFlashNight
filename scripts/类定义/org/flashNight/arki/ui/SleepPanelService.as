import org.flashNight.arki.weather.WeatherSystem;
import org.flashNight.neur.Event.EventBus;
import org.flashNight.neur.Server.SaveManager;
import org.flashNight.neur.Server.SettingsAuthority;

/** 床铺授权的睡眠会话。Web 只编辑目标分钟，AS2 一次性提交运行态时刻。 */
class org.flashNight.arki.ui.SleepPanelService {
    private static var _installed:Boolean = false;
    private static var _sequence:Number = 0;
    private static var _active:Object;
    private static var _records:Object = {};
    private static var _order:Array = [];
    private static var _json:LiteJSON;

    public static function install():Void {
        if (_installed) return;
        _installed = true;
        if (_root.gameCommands == undefined) _root.gameCommands = {};
        _root.gameCommands["sleepSnapshot"] = function(params) { org.flashNight.arki.ui.SleepPanelService.handle("snapshot", params); };
        _root.gameCommands["sleepCommit"] = function(params) { org.flashNight.arki.ui.SleepPanelService.handle("commit", params); };
        _root.gameCommands["sleepQuery"] = function(params) { org.flashNight.arki.ui.SleepPanelService.handle("query", params); };
        _root.gameCommands["openSleepForAgent"] = function():Boolean { return _root._agentHarnessActive === true && org.flashNight.arki.ui.SleepPanelService.openPanel(); };
        EventBus.getInstance().subscribe("SceneChanged", onSceneChanged, org.flashNight.arki.ui.SleepPanelService);
    }

    public static function openPanel():Boolean {
        if (typeof _root.server.sendSocketMessage != "function" || _root.gameworld == undefined
                || (_active != null && _active.phase == "saving")) return false;
        retireActive();
        var weather:WeatherSystem = WeatherSystem.getInstance();
        var time:Number = weather.getCurrentTime();
        if (isNaN(time) || time < 0 || time >= 24) return false;
        var owner:Object = {};
        _root.gameworld.__sleepPanelOwner = owner;
        var scene:String = String(_root.关卡标志);
        var progress:Number = Number(_root.主线任务进度);
        var bed:String = scene == "地图-大学宿舍" ? "university" : (progress > 19 ? "deluxe" : "normal");
        _active = {
            token:"sleep." + getTimer() + "." + (++_sequence), phase:"editing",
            currentMinutes:WeatherSystem.minuteOfDay(time), targetMinutes:WeatherSystem.minuteOfDay(time),
            owner:owner, slot:String(_root.savePath), scene:scene,
            cycleEnabled:weather.enableDayNightCycle === true, cyclePaused:weather.isClockFrozen(),
            mode:prefMode(weather), modeChanged:false, modeSaved:false,
            bed:bed, keepsake:bed == "deluxe" && progress >= 33,
            reason:""
        };
        _records[_active.token] = _active;
        _order.push(_active.token);
        // 仅保留本次进程的最近操作收据；不引入存档字段。
        if (_order.length > 32) delete _records[_order.shift()];
        var payload:String = org.flashNight.arki.ui.PanelRequestEnvelope.build(
            "sleep", "world_sleep", [], [{name:"token", value:_active.token}]
        );
        if (_root.server.sendSocketMessage(payload) === false) { retireActive(); return false; }
        return true;
    }

    public static function handle(command:String, params:Object):Void {
        var response:Object = execute(command, params);
        if (response != null) send(response, Number(params.callId));
    }
    private static function send(response:Object, id:Number):Void {
        response.task = "sleep_response";
        response.callId = id;
        if (_json == undefined) _json = new LiteJSON();
        if (typeof _root.server.sendSocketMessage == "function") _root.server.sendSocketMessage(_json.stringifySafe(response));
    }

    public static function execute(command:String, params:Object):Object {
        var token:String = typeof params.token == "string" ? params.token : "";
        if (command != "snapshot" && command != "commit" && command != "query") return fail(command, token, "unsupported_cmd");
        if (params.v !== 1) return fail(command, token, "unsupported_version");
        if (!hasOnly(params, command == "commit"
                ? ["v", "token", "targetMinutes", "mode", "task", "action", "callId"]
                : ["v", "token", "task", "action", "callId"]) || token == "") return fail(command, token, "invalid_payload");
        var record:Object = _records[token];
        if (record == undefined) return fail(command, token, "stale_token");
        if (command == "commit" && !minute(params.targetMinutes)) return fail(command, token, "invalid_payload");
        if (command == "commit" && params.mode !== undefined && !validMode(params.mode)) return fail(command, token, "invalid_payload");
        if (record.phase == "editing" && !sameContext(record)) { record.phase = "expired"; record.reason = "context_changed"; }
        if (command == "snapshot" && record !== _active) return fail(command, token, "stale_token");
        if (record.phase == "saving") return fail(command, token, "save_pending");
        if (command != "commit") return project(record, command);
        if (record.phase == "applied") {
            var replayMode:String = params.mode !== undefined ? String(params.mode) : record.mode;
            if (params.targetMinutes !== record.targetMinutes || replayMode != record.mode) return fail(command, token, "token_conflict");
            return project(record, command);
        }
        if (record.phase == "expired") return project(record, command);
        var weather:WeatherSystem = WeatherSystem.getInstance();
        var currentPref:String = prefMode(weather);
        var requestedMode:String = params.mode !== undefined ? String(params.mode) : currentPref;
        var modeChanged:Boolean = requestedMode != currentPref;
        if (!modeChanged && !weather.enableDayNightCycle) return fail(command, token, "cycle_disabled");
        var frameCount:Number = _root.帧计时器.当前帧数;
        if (requestedMode != "always_day"
                && (typeof frameCount != "number" || isNaN(frameCount) || !isFinite(frameCount)))
            return fail(command, token, "clock_unavailable");
        var manager:SaveManager = SaveManager.getInstance();
        // 同模式睡眠也写入游戏时钟；旧快照不能确认这次选择。
        if (!canWriteMode(manager) || !SaveManager.markDirtyForOwner(_root.存档系统))
            return fail(command, token, "settings_unavailable");
        var targetChanged:Boolean = requestedMode != "always_day" && params.targetMinutes !== record.currentMinutes;
        if (modeChanged) {
            var nextEnable:Boolean = requestedMode != "always_day";
            var nextPause:Boolean = requestedMode == "frozen";
            if (!nextEnable) {
                // 恒昼同时清除暂停偏好，避免重开时意外定格（D12）。
                weather.setCyclePaused(false);
                weather.setCycleEnabled(false);
            } else {
                weather.setCycleEnabled(true);
                weather.setCyclePaused(nextPause);
                if (!weather.setSleepTime(params.targetMinutes)) {
                    weather.setCycleEnabled(currentPref != "always_day");
                    weather.setCyclePaused(currentPref == "frozen");
                    return fail(command, token, "clock_unavailable");
                }
            }
        } else {
            if (!weather.setSleepTime(params.targetMinutes)) return fail(command, token, "clock_unavailable");
        }
        record.targetMinutes = params.targetMinutes;
        record.currentMinutes = params.targetMinutes;
        record.cycleEnabled = weather.enableDayNightCycle === true;
        record.cyclePaused = weather.isClockFrozen();
        record.mode = requestedMode;
        record.modeChanged = modeChanged;
        record.modeSaved = false;
        record.phase = modeChanged ? "saving" : "applied";
        record.owner = null;
        if (modeChanged) {
            var context:Object = {record:record, callId:params.callId, targetChanged:targetChanged};
            var accepted:String = manager.checkpoint("settings.apply", {kind:"settings",
                operationId:token, attempt:1, context:context, settle:finishSleep, done:notifySleep,
                patch:'{"mode":"' + requestedMode + '","targetMinutes":' + params.targetMinutes + '}'});
            if (accepted == "pending") return null;
            finishSleep("not_committed", context);
        }
        announceWake(weather, params.targetMinutes, requestedMode, modeChanged, false, targetChanged);
        return project(record, command);
    }
    private static function finishSleep(status:String, context:Object):Boolean {
        context.record.modeSaved = status == "confirmed";
        context.record.phase = "applied";
        return true;
    }
    private static function notifySleep(status:String, proof:Object, context:Object):Void {
        var record:Object = context.record;
        if (!proof.replyLive || context.callId == undefined) return;
        send(project(record, "commit"), Number(context.callId));
        if (_active === record) announceWake(WeatherSystem.getInstance(), record.targetMinutes,
            record.mode, true, record.modeSaved, context.targetChanged);
    }

    private static function sameContext(record:Object):Boolean {
        return record === _active && record.owner === _root.gameworld.__sleepPanelOwner
            && record.slot === String(_root.savePath) && record.scene === String(_root.关卡标志);
    }
    private static function retireActive():Void {
        if (_active != undefined && _active.phase == "editing") {
            _active.phase = "expired"; _active.reason = "context_changed"; _active.owner = null;
        }
        _active = undefined;
    }
    private static function onSceneChanged():Void { retireActive(); }
    private static function project(record:Object, operation:String):Object {
        var weather:WeatherSystem = WeatherSystem.getInstance();
        var editing:Boolean = record.phase == "editing";
        var enabled:Boolean = editing ? weather.enableDayNightCycle === true : record.cycleEnabled;
        var result:Object = {
            v:1, operation:operation, token:record.token, phase:record.phase,
            success:record.phase != "expired", changed:record.phase == "applied",
            currentMinutes:record.currentMinutes, targetMinutes:record.targetMinutes,
            cycleEnabled:enabled, cyclePaused:editing ? weather.isClockFrozen() : record.cyclePaused,
            canSleep:editing && enabled,
            reason:record.phase == "expired" ? "context_changed" : (editing && !enabled ? "cycle_disabled" : "")
        };
        // 可选只读投影：Host 只校验必需字段并原样透传；Web 按目标时刻查表，不另抄光照公式。
        var lightCurve:Array = [], bonusCurve:Array = [], visionCurve:Array = [];
        var vision:Object = weather.getNightVisionManager();
        for (var i:Number = 0; i < 48; i++) {
            var light:Number = round2(weather.globalLightAt(i / 2));
            var active:Boolean = vision.wouldActivate(light) === true;
            lightCurve.push(light);
            visionCurve.push(active);
            bonusCurve.push(active ? 1 : round2(weather.coinMultiplierAt(light)));
        }
        result.lightCurve = lightCurve;
        result.bonusCurve = bonusCurve;
        result.nightVisionCurve = visionCurve;
        result.bonusThreshold = weather.timeMultiplierStartLevel;
        result.bed = record.bed;
        result.keepsake = record.keepsake === true;
        result.mode = editing ? prefMode(weather) : record.mode;
        if (record.phase == "applied") {
            result.modeChanged = record.modeChanged === true;
            result.modeSaved = record.modeSaved === true;
        }
        return result;
    }
    private static function prefMode(weather:WeatherSystem):String {
        if (weather.enableDayNightCycle !== true) return "always_day";
        return weather.pauseDayNightCycle === true ? "frozen" : "flowing";
    }
    private static function validMode(value):Boolean {
        return value === "flowing" || value === "frozen" || value === "always_day";
    }
    private static function modeLabel(mode:String):String {
        return mode == "always_day" ? "恒昼" : (mode == "frozen" ? "定格" : "流动");
    }
    /** 床上改模式写前门禁：设置权威锁定、未知、预览中或存在未落盘设置变更时拒绝。 */
    private static function canWriteMode(manager:SaveManager):Boolean {
        if (manager == null || _root.允许存档 !== true || !manager.canBeginSettingsWrite()) return false;
        var authority:SettingsAuthority = manager.getSettingsAuthority();
        return authority != null && !authority.isUnknown() && !authority.hasHostHold()
            && !authority.hasPreview() && !authority.requiresSave();
    }
    private static function round2(value:Number):Number {
        return isNaN(value) ? 0 : Math.round(value * 100) / 100;
    }
    /** 宿舍光照恒定，醒来或切模式后在世界内提示。仅首次应用时发一次。 */
    private static function announceWake(weather:WeatherSystem, minutes:Number, mode:String,
            modeChanged:Boolean, modeSaved:Boolean, targetChanged:Boolean):Void {
        if (typeof _root.最上层发布文字提示 != "function") return;
        var saveNote:String = (modeChanged && !modeSaved) ? "（模式尚未保存到存档，请手动保存）" : "";
        if (mode == "always_day" || (modeChanged && !targetChanged)) {
            _root.最上层发布文字提示("昼夜模式已切换为" + modeLabel(mode) + saveNote);
            return;
        }
        var hour:Number = Math.floor(minutes / 60), rest:Number = minutes % 60;
        var clock:String = (hour < 10 ? "0" : "") + hour + ":" + (rest < 10 ? "0" : "") + rest;
        var light:Number = weather.globalLightAt(minutes / 60);
        var mood:String;
        if (light <= weather.timeMultiplierStartLevel) mood = light <= 0.5 ? "夜色正浓" : "夜幕低垂";
        else if (light < 7) mood = hour < 12 ? "天将破晓" : "暮色渐沉";
        else mood = hour < 11 ? "晨光正好" : (hour < 17 ? "日头正盛" : "天色尚明");
        var prefix:String = modeChanged ? "已切为" + modeLabel(mode) + " · " : "";
        _root.最上层发布文字提示(prefix + "一觉醒来 · 已是 " + clock + " · " + mood + saveNote);
    }
    private static function minute(value):Boolean {
        return typeof value == "number" && !isNaN(value) && value >= 0 && value < 1440 && Math.floor(value) == value;
    }
    private static function hasOnly(value:Object, allowed:Array):Boolean {
        for (var key:String in value) {
            var found:Boolean = false;
            for (var i:Number = 0; i < allowed.length; i++) if (allowed[i] == key) found = true;
            if (!found) return false;
        }
        return true;
    }
    private static function fail(operation:String, token:String, error:String):Object {
        return {v:1, success:false, operation:operation, token:token, error:error};
    }
    public static function _resetForTests():Void {
        _active = undefined; _records = {}; _order = [];
    }
}