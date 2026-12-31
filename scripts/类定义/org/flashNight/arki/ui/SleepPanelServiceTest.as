import org.flashNight.arki.ui.SleepPanelService;
import org.flashNight.neur.Server.test.CheckpointFixture;
import org.flashNight.neur.Server.SaveManager;
import org.flashNight.arki.weather.WeatherSystem;
import org.flashNight.neur.Event.EventBus;

class org.flashNight.arki.ui.SleepPanelServiceTest {
    private static var passed:Number;
    private static var failed:Number;
    private static var _checkpoint:Object;
    private static function check(value:Boolean, message:String):Void {
        if (value) passed++; else { failed++; trace("[FAIL] Sleep: " + message); }
    }
    private static function setup():Void {
        SleepPanelService._resetForTests();
        if (_root.__sleepTestWorld) _root.__sleepTestWorld.removeMovieClip();
        _root.gameworld = _root.createEmptyMovieClip("__sleepTestWorld", 9201);
        _root.savePath = "sleep-test-slot"; _root.关卡标志 = "sleep-test-scene";
        _root.帧计时器 = {当前帧数:100};
        _root.__sleepRefreshes = 0;
        _root.帧计时器.添加或更新任务 = function() { _root.__sleepRefreshes++; };
        _root.server = {sendSocketMessage:function(message) { _root.__sleepWire = message; return !_root.__sleepSendFails; }};
        _root.__sleepSendFails = false;
        var weather:WeatherSystem = WeatherSystem.getInstance();
        weather.enableDayNightCycle = true; weather.pauseDayNightCycle = false; weather.sceneClockHold = false;
        weather.currentTime = 9.5; weather.currentFrame = 100; weather.hourFrames = 1125;
        weather.getNightVisionManager().clear();
        _root._saveExt = {}; _root.主线任务进度 = 10;
        _root.角色名 = "睡眠测试"; _root.等级 = 1;
        _root.存档系统 = {dirtyMark:false}; _root.允许存档 = true;
        _root.__sleepNotices = [];
        _root.最上层发布文字提示 = function(text:String):Void { _root.__sleepNotices.push(text); };
    }
    private static function advanceHours(hours:Number):Void {
        _root.帧计时器.当前帧数 += hours * 1125;
    }
    private static function near(a:Number, b:Number):Boolean {
        return Math.abs(a - b) < 0.00001;
    }
    /** #466/#467：冻结跳时、偏好/场景覆盖分离、投影字段、定格时刻持久化。 */
    private static function runClockTests():Void {
        var weather:WeatherSystem = WeatherSystem.getInstance();
        var token:String, state:Object;
        setup(); token = open(); state = invoke("snapshot", token);
        check(state.lightCurve.length == 48 && state.lightCurve[0] == 0 && state.lightCurve[16] == 7
            && state.lightCurve[24] == 9, "snapshot projects 48 global light samples");
        check(state.bonusCurve.length == 48 && state.bonusCurve[44] == 2 && state.bonusCurve[24] == 1
            && state.bonusThreshold == 2.5, "bonus curve reuses the game multiplier");
        check(state.nightVisionCurve.length == 48 && state.nightVisionCurve[44] === false, "no night vision registered");
        setup(); weather.getNightVisionManager().register({视觉情况:"夜视", 最小启动亮度:0, 最大启动亮度:3});
        token = open(); state = invoke("snapshot", token);
        check(state.nightVisionCurve[44] === true && state.bonusCurve[44] == 1 && state.nightVisionCurve[24] === false,
            "night vision cancels the projected night bonus");
        setup(); _root.关卡标志 = "房间"; _root.主线任务进度 = 40; token = open(); state = invoke("snapshot", token);
        check(state.bed == "deluxe" && state.keepsake === true, "deluxe bed with keepsake after main story 33");
        setup(); _root.关卡标志 = "房间"; _root.主线任务进度 = 25; token = open(); state = invoke("snapshot", token);
        check(state.bed == "deluxe" && state.keepsake === false, "keepsake hidden before main story 33");
        setup(); _root.关卡标志 = "房间"; token = open(); state = invoke("snapshot", token);
        check(state.bed == "normal" && state.keepsake === false, "normal bed before rescue");
        setup(); _root.关卡标志 = "地图-大学宿舍"; token = open(); state = invoke("snapshot", token);
        check(state.bed == "university", "university dorm bed");
        setup(); token = open(); invoke("commit", token, 1320);
        check(_root.__sleepNotices.length == 1 && String(_root.__sleepNotices[0]).indexOf("22:00") >= 0
            && String(_root.__sleepNotices[0]).indexOf("夜色正浓") >= 0, "world wake notice posted");
        invoke("commit", token, 1320);
        check(_root.__sleepNotices.length == 1, "replayed commit does not repeat the notice");

        // D1：冻结期间帧数不再于解冻时一次补算
        setup(); weather.setCyclePaused(true); advanceHours(5);
        check(near(weather.getCurrentTime(), 9.5), "frozen clock holds");
        advanceHours(3); weather.setCyclePaused(false);
        check(near(weather.getCurrentTime(), 9.5), "unfreeze does not jump");
        advanceHours(1);
        check(near(weather.getCurrentTime(), 10.5), "clock flows again after unfreeze");
        setup(); weather.setCycleEnabled(false); advanceHours(6);
        check(weather.getCurrentTime() == 7, "disabled cycle reads constant daytime");
        weather.setCycleEnabled(true);
        check(near(weather.getCurrentTime(), 9.5), "re-enabling does not jump");
        setup(); weather.pauseDayNightCycle = true; advanceHours(4); weather.getCurrentTime();
        weather.pauseDayNightCycle = false;
        check(near(weather.getCurrentTime(), 9.5), "legacy direct unfreeze after a read does not jump");
        setup(); _root.__sleepRefreshes = 0; weather.setCyclePaused(false);
        check(_root.__sleepRefreshes == 0, "no-op preference write does not refresh");
        weather.setCyclePaused(true);
        check(_root.__sleepRefreshes == 1, "mode change refreshes once");

        // D2：场景覆盖与玩家偏好分离
        setup(); weather.setSceneClockHold(true); advanceHours(3);
        check(weather.isClockFrozen() && weather.pauseDayNightCycle === false, "scene hold freezes without touching preference");
        check(near(weather.getCurrentTime(), 9.5), "scene hold stops the clock");
        weather.setSceneClockHold(false);
        check(near(weather.getCurrentTime(), 9.5) && !weather.isClockFrozen(), "scene hold release does not jump");
        setup(); weather.setCyclePaused(true); weather.setSceneClockHold(true); weather.setSceneClockHold(false);
        check(weather.pauseDayNightCycle === true && weather.isClockFrozen(), "releasing the scene hold keeps player freeze");
        setup(); weather.setSceneClockHold(true); token = open(); state = invoke("snapshot", token);
        check(state.cyclePaused === true, "bed reports the effective frozen clock");

        // D13 / §7：定格时刻随 ext 保存并恢复
        setup(); weather.setCyclePaused(true);
        check(_root._saveExt.dayNight.v === 1 && _root._saveExt.dayNight.frozenMinutes == 570, "entering freeze records the frozen time");
        token = open(); invoke("commit", token, 0);
        check(_root._saveExt.dayNight.frozenMinutes == 0, "sleeping while frozen updates the frozen time");
        weather.currentTime = 6; advanceHours(2);
        check(weather.restoreFrozenTime() && weather.currentTime == 0
            && weather.currentFrame == _root.帧计时器.当前帧数, "reload restores the frozen time atomically");
        advanceHours(2); weather.setCyclePaused(false);
        check(near(weather.getCurrentTime(), 0), "restored freeze does not jump when unfrozen");
        check(_root._saveExt.dayNight.frozenMinutes == 0, "flowing mode leaves the last frozen time untouched");
        weather.currentTime = 6;
        check(!weather.restoreFrozenTime() && weather.currentTime == 6, "flowing mode ignores the stored frozen time");
        setup(); weather.pauseDayNightCycle = true;
        check(!weather.restoreFrozenTime() && weather.currentTime == 9.5, "old save without the field keeps the default time");
        _root._saveExt = {dayNight:{v:1, frozenMinutes:1440}};
        check(!weather.restoreFrozenTime() && weather.currentTime == 9.5, "malformed frozen time rejected");

        // 流动时刻持久化：纯读采样不改运行态，读档原子恢复，恒昼保留不覆盖
        setup(); advanceHours(2);
        var packed:Object = weather.exportClockExt({v:1, frozenMinutes:120});
        check(packed.v === 1 && packed.flowMinutes == 690 && packed.frozenMinutes == 120, "exportClockExt samples flowing time and keeps frozenMinutes");
        check(weather.currentTime == 9.5 && weather.currentFrame == 100, "exportClockExt does not mutate runtime clock");
        _root._saveExt = {dayNight:packed}; weather.currentTime = 3;
        check(weather.restoreClockTime() && near(weather.currentTime, 11.5)
            && weather.currentFrame == _root.帧计时器.当前帧数, "flowing reload restores flowMinutes atomically");
        check(near(weather.getCurrentTime(), 11.5), "restored flowing clock does not jump on next read");
        weather.enableDayNightCycle = false; weather.currentTime = 3;
        var kept:Object = weather.exportClockExt(packed);
        check(kept.flowMinutes == 690 && kept.frozenMinutes == 120, "always_day export preserves stored clock fields");
        check(!weather.restoreClockTime() && weather.currentTime == 3, "always_day does not overwrite currentTime on restore");
        weather.enableDayNightCycle = true; _root._saveExt = {dayNight:{v:1, flowMinutes:-5}};
        check(!weather.restoreClockTime() && weather.currentTime == 3, "malformed flowMinutes rejected");
        setup(); _root._saveExt = {dayNight:{v:1, flowMinutes:690}}; weather.setCyclePaused(true);
        check(_root._saveExt.dayNight.frozenMinutes == 570 && _root._saveExt.dayNight.flowMinutes == 690, "recording freeze preserves flowMinutes");

        // 床上直接切模式（#467）
        setup(); token = open();
        check(SleepPanelService.execute("commit", {v:1, token:token, targetMinutes:1260, mode:"night"}).error == "invalid_payload", "invalid mode rejected");
        state = SleepPanelService.execute("commit", {v:1, token:token, targetMinutes:1260, mode:"frozen"});
        check(state == null && _checkpoint.pending.kind == "settings" && _checkpoint.pending.operationId == token
            && _checkpoint.pending.patch == '{"mode":"frozen","targetMinutes":1260}', "mode persists exact intent and original clock in one archive");
        check(SleepPanelService.execute("query", {v:1, token:token}).error == "save_pending"
            && SleepPanelService.execute("commit", {v:1, token:token, targetMinutes:1260, mode:"frozen"}).error == "save_pending"
            && !SleepPanelService.openPanel() && _checkpoint.count == 1, "delayed receipt cannot replay the time change or replace the session");
        CheckpointFixture.complete(_checkpoint,"confirmed",true);
        state = invoke("query",token);
        check(state.modeSaved && state.phase == "applied", "only resolved mode exposes durable=true");
        check(state.phase == "applied" && state.mode == "frozen" && state.modeChanged === true
            && weather.pauseDayNightCycle === true && _root._saveExt.dayNight.frozenMinutes == 1260, "bed commit switches to frozen and sets time");
        check(SleepPanelService.execute("commit", {v:1, token:token, targetMinutes:1260, mode:"frozen"}).phase == "applied"
            && SleepPanelService.execute("commit", {v:1, token:token, targetMinutes:1260, mode:"flowing"}).error == "token_conflict",
            "mode replay is idempotent and rejects conflicting mode");
        token = open();
        state = SleepPanelService.execute("commit", {v:1, token:token, targetMinutes:420, mode:"always_day"});
        CheckpointFixture.complete(_checkpoint,"not_committed",true);
        state = invoke("query",token);
        check(!state.modeSaved && state.modeChanged && _root.存档系统.dirtyMark, "unsaved runtime mode stays dirty");
        check(weather.enableDayNightCycle === false && weather.pauseDayNightCycle === false && state.mode == "always_day",
            "switching to always_day clears pause preference");
        token = open();
        state = SleepPanelService.execute("commit", {v:1, token:token, targetMinutes:390, mode:"flowing"});
        CheckpointFixture.complete(_checkpoint,"confirmed",false);
        check(invoke("query",token).modeSaved && _checkpoint.count == 3, "lost panel reply can query the settled original token");
        check(weather.enableDayNightCycle === true && weather.pauseDayNightCycle === false && near(weather.currentTime, 6.5),
            "switching out of always_day enables cycle and applies target time");
        setup(); _root.存档系统 = {}; _root.允许存档 = false; token = open();
        check(SleepPanelService.execute("commit", {v:1, token:token, targetMinutes:390, mode:"frozen"}).error == "settings_unavailable"
            && weather.pauseDayNightCycle === false, "blocked save gate rejects mode switch without mutation");
        setup(); _root.帧计时器.当前帧数 = Number.NaN; token = open();
        check(SleepPanelService.execute("commit", {v:1, token:token, targetMinutes:390, mode:"frozen"}).error == "clock_unavailable"
            && weather.pauseDayNightCycle === false, "invalid clock rejects mode switch without mutation");
    }
    private static function open():String {
        SleepPanelService.openPanel();
        var parser:LiteJSON = new LiteJSON();
        return parser.parse(_root.__sleepWire).initData.token;
    }
    private static function invoke(command:String, token:String, target):Object {
        var params:Object = {v:1, token:token};
        if (target !== undefined) params.targetMinutes = target;
        return SleepPanelService.execute(command, params);
    }
    public static function runAllTests():Void {
        var fixture:Object = org.flashNight.neur.Server.test.LegacySettingsAdmissionFixture.begin();
        _checkpoint = CheckpointFixture.begin();
        var sm:Object = SaveManager.getInstance();
        sm.canBeginSettingsWrite = function():Boolean { return this.canBeginCheckpoint(); };
        sm.getSettingsAuthority = function():Object {
            return {isUnknown:function(){return false;},hasHostHold:function(){return false;},
                hasPreview:function(){return false;},requiresSave:function(){return false;}};
        };
        try {
        passed = 0; failed = 0;
        SleepPanelService.install(); setup();
        var token:String = open();
        var state:Object = invoke("snapshot", token);
        check(state.phase == "editing" && state.currentMinutes == 570 && state.canSleep, "bed creates editable snapshot");
        check(WeatherSystem.getInstance().currentTime == 9.5 && _root.__sleepRefreshes == 0, "opening does not jump time");
        check(invoke("commit", token, -1).error == "invalid_payload", "negative minute rejected");
        check(invoke("commit", token, 1440).error == "invalid_payload", "24:00 rejected");
        check(invoke("commit", token, 12.5).error == "invalid_payload", "fraction rejected");
        check(invoke("commit", token, "390").error == "invalid_payload", "string minute rejected");
        check(invoke("commit", token, Number.NaN).error == "invalid_payload", "NaN rejected");
        check(SleepPanelService.execute("commit", {v:1, token:token, targetMinutes:390, heal:true}).error == "invalid_payload", "extra write rejected");
        check(invoke("snapshot", "sleep.fake").error == "stale_token", "unauthorized token rejected");
        check(SleepPanelService.execute("snapshot", {v:2,token:token}).error == "unsupported_version", "version rejected");
        _root.帧计时器.当前帧数 = 450;
        state = invoke("commit", token, 390);
        check(state.phase == "applied" && state.targetMinutes == 390 && state.changed, "exact minute applied");
        check(WeatherSystem.getInstance().currentTime == 6.5, "fractional hour written");
        check(WeatherSystem.getInstance().currentFrame == 450, "frame baseline synchronized");
        check(WeatherSystem.getInstance().getCurrentTime() == 6.5, "next read does not add old delta");
        check(_root.__sleepRefreshes == 1, "one weather refresh");
        invoke("commit", token, 390);
        check(_root.__sleepRefreshes == 1, "duplicate commit not replayed");
        check(invoke("commit", token, 391).error == "token_conflict", "changed draft cannot reuse token");
        check(invoke("query", token).phase == "applied", "query recovers applied receipt");
        var previous:String = token; token = open();
        check(token != previous && invoke("query", previous).phase == "applied", "reopen retains completed receipt");
        check(invoke("snapshot", previous).error == "stale_token", "old snapshot cannot claim new bed");
        previous = token; token = open();
        check(invoke("commit", previous, 0).phase == "expired", "superseded editing token cannot write");
        check(invoke("query", previous).changed == false, "expired query proves not applied");
        _root.savePath = "another-slot";
        check(invoke("commit", token, 0).phase == "expired", "save slot change invalidates session");
        setup(); token = open();
        var oldWorld:MovieClip = _root.gameworld;
        _root.gameworld.removeMovieClip();
        _root.gameworld = _root.createEmptyMovieClip("__sleepTestWorld", 9201);
        check(invoke("commit", token, 0).phase == "expired", "real MovieClip same-path replacement invalidated");
        setup(); token = open();
        EventBus.getInstance().publish("SceneChanged");
        check(invoke("commit", token, 0).phase == "expired", "scene event retires bed");
        setup(); WeatherSystem.getInstance().enableDayNightCycle = false; token = open();
        check(!invoke("snapshot", token).canSleep, "disabled cycle displayed");
        check(invoke("commit", token, 0).error == "cycle_disabled", "disabled cycle cannot silently accept");
        setup(); WeatherSystem.getInstance().pauseDayNightCycle = true; token = open();
        state = invoke("commit", token, 1439);
        check(state.phase == "applied" && state.cyclePaused, "frozen cycle allows exact selection");
        check(Math.abs(WeatherSystem.getInstance().currentTime - (23 + 59 / 60)) < 0.00001, "23:59 supported");
        setup(); token = open(); state = invoke("commit", token, 0);
        check(state.phase == "applied" && WeatherSystem.getInstance().currentTime == 0, "midnight supported");
        setup(); token = open(); _root.帧计时器.当前帧数 = Number.NaN;
        check(invoke("commit", token, 360).error == "clock_unavailable", "invalid frame clock rejected");
        setup(); _root.__sleepSendFails = true;
        check(SleepPanelService.openPanel() == false, "failed opener reports failure");
        setup();
        SleepPanelService.handle("snapshot", {v:1,token:open(),callId:42});
        var wire:Object = new LiteJSON().parse(_root.__sleepWire);
        check(wire.task == "sleep_response" && wire.callId == 42, "wire correlation preserved");
        setup(); token = open(); _root.存档系统 = undefined;
        check(invoke("commit", token, 123).error == "settings_unavailable" && WeatherSystem.getInstance().currentTime == 9.5,
            "same mode without owner rejected before touching clock");
        setup(); token = open(); state = invoke("commit", token, 123);
        check(state.phase == "applied" && _root.存档系统.dirtyMark === true
            && invoke("snapshot", open()).currentMinutes == 123, "02:03 survives commit and reopening");
        var exact:Boolean = true;
        for (var minute:Number = 0; minute < 1440; minute++) {
            if (WeatherSystem.minuteOfDay(minute / 60) !== minute) exact = false;
        }
        check(exact, "all 1440 minute boundaries survive serialization");
        runClockTests();
        } finally {
            delete sm.getSettingsAuthority;
            delete sm.canBeginSettingsWrite;
            CheckpointFixture.end(_checkpoint);
            org.flashNight.neur.Server.test.LegacySettingsAdmissionFixture.end(fixture);
        }
        trace("SleepPanelServiceTest Tests Passed: " + passed);
        trace("SleepPanelServiceTest Tests Failed: " + failed);
    }
}