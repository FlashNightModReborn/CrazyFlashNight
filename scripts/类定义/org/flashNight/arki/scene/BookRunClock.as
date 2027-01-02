import org.flashNight.arki.pause.PauseManager;
import org.flashNight.arki.scene.BookRunRules;

/** 竞速只累计可执行且未暂停的游戏时间；不取得或释放任何暂停租约。 */
class org.flashNight.arki.scene.BookRunClock {
    private static var _installed:Boolean = false;
    private static var _session:Object;
    private static var _watch:MovieClip;
    private static function held():Boolean {
        return _root.暂停 === true || _root.gameworld.__stageIntroExecutionHeld === true
            || _root.gameworld.__combatAdmitted === false;
    }

    public static function install():Void {
        if (_installed) return;
        _installed = true;
        PauseManager.install();
        PauseManager.subscribe(onPause, null);
    }
    public static function ensureStarted(run:Object):Void {
        if (!matches(run)) start(run);
    }
    public static function start(run:Object):Void {
        install();
        run.playTimeMs = 0;
        run.clockVersion = 1;
        bind(run,0);
    }
    public static function resume(run:Object):Boolean {
        if (run.slot !== String(_root.savePath) || run.outcome !== "active" || run.clockVersion !== 1
                || typeof run.playTimeMs != "number" || !isFinite(run.playTimeMs) || run.playTimeMs<0) return false;
        install();
        bind(run,run.playTimeMs);
        return true;
    }
    private static function bind(run:Object,elapsedMs:Number):Void {
        _session = {slot:String(_root.savePath), seed:run.seed, startedAt:run.startedAt, routeId:run.routeId,
            bookId:run.bookId, last:getTimer(), elapsed:elapsedMs, paused:held()};
        if (_watch == null || _watch._name == undefined)
            _watch = _root.createEmptyMovieClip("__bookRunClock", _root.getNextHighestDepth());
        _watch.onEnterFrame = function():Void { org.flashNight.arki.scene.BookRunClock.tick(); };
    }
    private static function matches(run:Object):Boolean {
        var s:Object = _session;
        return s != null && run != null && s.slot === String(_root.savePath) && run.slot === s.slot
            && run.seed === s.seed && run.startedAt === s.startedAt && run.bookId === s.bookId && run.routeId === s.routeId;
    }
    /** 只认当前竞速计时器刚结算的增量。是否还有别的差异由整份快照裁决。 */
    public static function advancedSince(before:Object, current:Object):Boolean {
        return matches(current) && BookRunRules.sameActiveRun(before, current)
            && before.outcome === "active" && before.clockVersion === 1 && current.clockVersion === 1
            && typeof before.playTimeMs == "number" && before.playTimeMs >= 0
            && current.playTimeMs === _session.elapsed && isFinite(current.playTimeMs)
            && current.playTimeMs > before.playTimeMs;
    }
    /** 供外部 Web 玩法（如 CF6 A07 公路突围）在结束时回补 Host 单调活跃计时，只累加一次由调用方守卫。 */
    public static function addExternalActiveMs(run:Object, deltaMs:Number):Boolean {
        if (run == null || run.outcome !== "active" || run.clockVersion !== 1) return false;
        if (typeof deltaMs != "number" || (deltaMs - deltaMs) != 0 || deltaMs < 0 || deltaMs > 3600000) return false;
        if (!matches(run) && !resume(run)) return false;
        var delta:Number = Math.floor(deltaMs);
        if (delta > 0) {
            _session.elapsed += delta;
            run.playTimeMs = _session.elapsed;
        }
        return true;
    }
    /** 单独的积分函数让暂停边界可用确定性毫秒序列测试，无需真实等待。 */
    public static function accumulate(state:Object, now:Number, nextPaused:Boolean):Number {
        var delta:Number = now - state.last;
        if (!state.paused && delta > 0) state.elapsed += delta;
        state.last = now; state.paused = nextPaused;
        return state.elapsed;
    }
    private static function sample(nextPaused:Boolean):Void {
        var run:Object = _root._saveExt.bookRun;
        if (!matches(run) || run.outcome != "active") { _session = null; return; }
        run.playTimeMs = accumulate(_session, getTimer(), nextPaused);
    }
    private static function onPause(value:Boolean, previous:Boolean, owner:String):Void {
        // 此订阅只记时间；不可嵌套增减暂停租约。
        if (_session != null) sample(value === true || _root.gameworld.__stageIntroExecutionHeld === true
            || _root.gameworld.__combatAdmitted === false);
    }
    public static function tick():Void {
        if (_session == null) { delete _watch.onEnterFrame; return; }
        sample(held());
    }
    public static function elapsed(run:Object):Number {
        if (matches(run)) sample(held());
        if (run.clockVersion === 1 && typeof run.playTimeMs == "number" && !isNaN(run.playTimeMs)
                && run.playTimeMs >= 0) return Math.max(1, run.playTimeMs);
        // 老版本的临时角色没有可恢复的暂停账；保留旧算法，不能伪造更快纪录。
        return Math.max(1, new Date().getTime() - Number(run.startedAt));
    }
}
