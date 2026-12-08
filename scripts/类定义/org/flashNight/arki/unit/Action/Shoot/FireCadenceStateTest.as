import org.flashNight.arki.unit.Action.Shoot.FireCadenceState;
import org.flashNight.neur.ScheduleTimer.EnhancedCooldownWheel;
import org.flashNight.neur.Event.EventBus;

/** 在隔离 TestLoader 内运行；真实 MovieClip 身份用例不能由 Node mock 代签。 */
class org.flashNight.arki.unit.Action.Shoot.FireCadenceStateTest {
    private static var passed:Number;
    private static var failed:Number;
    private static var calls:Number;
    private static var taskId:Number;
    private static var callbackFrames:Array;

    private static function check(ok:Boolean, label:String):Void {
        if (ok) passed++;
        else { failed++; trace("[TEST_FAIL] FireCadenceStateTest: " + label); }
    }
    private static function advance(count:Number, paused:Boolean):Void {
        for (var i:Number = 0; i < count; i++) {
            _root.server.currentFrame++;
            _root.server.gameFrameAdvanced = !paused;
            if (!paused) _root.server.gameFrame++;
            EventBus.getInstance().publish1("frameUpdate", _root.server.currentFrame);
        }
    }
    private static function recordOnce():Number {
        calls++;
        callbackFrames[callbackFrames.length] = _root.server.gameFrame;
        return 0;
    }
    private static function cancelInside():Number {
        calls++;
        EnhancedCooldownWheel.I().removeTask(taskId);
        return 1;
    }
    private static function identityCallback(unit:MovieClip, owner:Object):Number {
        if (unit.__cadenceTestIdentity !== owner) return 0;
        calls++;
        return 1;
    }
    private static function arithmetic():Void {
        var intervals:Array = [40,75,80,100,150,250,4275];
        var patterns:Array = [[2,1,1,1,1],[3,2,2,2],[3,2,3,2,2],[3],[5,4],[8,7],[129,128,128,128]];
        for (var i:Number = 0; i < intervals.length; i++) {
            var state:FireCadenceState = new FireCadenceState();
            var pattern:Array = patterns[i];
            var actual:Number = 0;
            for (var shot:Number = 0; shot < 1000; shot++) {
                check(state.prepare(intervals[i], true), "合法周期 " + intervals[i]);
                check(state.candidateFrames == pattern[shot % pattern.length], "Never-Early 序列 " + intervals[i]);
                actual += state.candidateFrames;
                state.commit();
                var ideal:Number = (shot + 1) * intervals[i] * 30 / 1000;
                check(actual >= ideal && actual - ideal < 1, "累计期限 " + intervals[i]);
            }
        }
        state = new FireCadenceState();
        state.prepare(75, true); state.commit();
        var lag:Number = state.remainder;
        state.prepare(80, true); state.discard(); state.commit();
        check(state.remainder == lag, "失败候选不推进");
        state.prepare(75, false);
        check(state.candidateFrames == 3, "独立点射不使用连续相位");
        state.discard();
        var invalid:Array = [0,-1,NaN,Infinity,-Infinity,2000001];
        for (i = 0; i < invalid.length; i++) {
            check(!state.prepare(invalid[i], true), "无效周期拒绝 " + i);
            state.commit();
            check(state.remainder == lag, "无效周期不消费旧候选 " + i);
        }
        state.prepare(10, true);state.commit();
        check(state.plannedFrames == 1 && state.remainder == 0, "超帧频饱和且不积债");
        state.resetPhase();state.prepare(75, true);
        check(state.candidateFrames == 3, "停火相位退休");
        state.discard();
        var idealUnits:Number = 0;
        actual = 0;
        for (i = 0; i < 400; i++) {
            var value:Number = 100 + (i % 17) * 6.25;
            state.prepare(value, true);
            idealUnits += Math.ceil(value * 30000);
            actual += state.candidateFrames;state.commit();
            check(actual * 1000000 >= idealUnits && actual * 1000000 - idealUnits < 1000000, "动态累计期限 " + i);
        }
    }
    private static function scheduling():Void {
        var wheel:EnhancedCooldownWheel = EnhancedCooldownWheel.I();
        wheel.reset();calls=0;callbackFrames=[];
        wheel.addGameFrameTask(recordOnce, 2, []);
        advance(1, false);advance(60, true);
        check(calls == 0, "暂停不推进战斗任务");
        advance(1, false);check(calls == 1, "恢复只推进一拍");
        EventBus.getInstance().publish1("frameUpdate", _root.server.currentFrame);
        check(calls == 1, "重复事件不二次执行");
        var delays:Array = [1,126,127,128,129,255,256];
        for (var i:Number = 0; i < delays.length; i++) {
            var start:Number = _root.server.gameFrame;
            var before:Number = calls;
            wheel.addGameFrameTask(recordOnce, delays[i], []);
            advance(delays[i] - 1, false);check(calls == before, "分段不提前 " + delays[i]);
            advance(1, false);
            check(calls == before + 1 && callbackFrames[callbackFrames.length-1] == start + delays[i], "分段期限 " + delays[i]);
        }
        taskId = wheel.addGameFrameTask(cancelInside, 1, []);
        before = calls;advance(10, false);
        check(calls == before + 1 && wheel.getActiveTaskCount() == 0, "回调内取消不复活");
        wheel.addGameFrameTask(recordOnce, 127, []);before=calls;
        wheel.deactivateAll();advance(130, false);
        check(calls == before, "场景失活退休旧任务");
        check(wheel.addGameFrameTask(recordOnce, 60001, []) == null, "越界拒绝");
        check(wheel.addGameFrameTask(recordOnce, 1.5, []) == null, "非整数帧拒绝");
    }
    private static function movieClipIdentity():Void {
        var wheel:EnhancedCooldownWheel = EnhancedCooldownWheel.I();
        var container:MovieClip = _root.createEmptyMovieClip("fireCadenceIdentityFixture", _root.getNextHighestDepth());
        var unit:MovieClip = container.createEmptyMovieClip("samePath", 1);
        var oldRef:MovieClip = unit;
        var owner:Object = {};
        unit.__cadenceTestIdentity = owner;
        var before:Number = calls;
        wheel.addGameFrameTask(identityCallback, 2, [unit,owner]);
        unit.removeMovieClip();
        unit = container.createEmptyMovieClip("samePath", 1);
        unit.__cadenceTestIdentity = {};
        trace("[FireCadenceStateTest] samePathReferenceRebound=" + (oldRef === unit));
        advance(3, false);
        check(calls == before, "旧闭包不得污染同路径新实例");
        check(wheel.getActiveTaskCount() == 0, "同路径旧身份任务退休");
        container.removeMovieClip();
    }
    public static function runAllTests():Void {
        passed=0;failed=0;calls=0;
        var previousServer:Object = _root.server;
        _root.server = {currentFrame:0, gameFrame:0, gameFrameAdvanced:false};
        try {
            arithmetic();scheduling();movieClipIdentity();
        } finally {
            EnhancedCooldownWheel.I().deactivateAll();
            _root.server = previousServer;
        }
        trace("--- FireCadenceStateTest: " + passed + "/" + (passed + failed) + " passed, " + failed + " failed ---");
    }
}
