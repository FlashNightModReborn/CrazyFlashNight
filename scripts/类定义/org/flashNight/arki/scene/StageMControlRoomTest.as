import org.flashNight.arki.scene.WaveSpawner;
import org.flashNight.arki.scene.StageEvent;
import org.flashNight.neur.Event.EventDispatcher;

/** M 控制室的关卡门槛契约；对白/容量组合由专用生产路径套件覆盖。 */
class org.flashNight.arki.scene.StageMControlRoomTest {
    private static var passed:Number = 0;
    private static var failed:Number = 0;

    private static function check(value:Boolean, label:String):Void {
        if (value) passed++;
        else { failed++; trace("StageMControlRoomTest FAIL: " + label); }
    }

    private static function finishesAtGate(trigger:Boolean):Number {
        // 禁止在常驻 singleton 上留下被替换的 finishWave 或伪造的世界字段。
        var oldSpawner:WaveSpawner = WaveSpawner.instance;
        var oldWorld:MovieClip = _root.gameworld;
        var oldPause = _root.暂停;
        var oldServer:Object = _root.server;
        var world:MovieClip = _root.createEmptyMovieClip("__StageMControlRoomTest", _root.getNextHighestDepth());
        var sp:WaveSpawner;
        var realFinish:Function;
        var finishes:Number = 0;
        try {
            WaveSpawner.instance = null;
            sp = WaveSpawner.getInstance();
            realFinish = sp.finishWave;
            _root.gameworld = world;
            _root.暂停 = false;
            _root.server = {isSocketConnected:false};
            world.dispatcher = new EventDispatcher();
            world.地图 = {僵尸型敌人总个数:0};
            sp.gameworld = world;
            sp["waveInfo"] = [[{Duration:0, FinishRequirement:-1}], [{}]];
            sp.spawnPoints = [{NoCount:true, 僵尸型敌人总个数:0}];
            sp.currentWave = 0;
            sp.totalWave = 2;
            sp.finishRequirement = -1;
            sp.waveTime = 0;
            sp.countDownTime = 0;
            sp.isActive = true;
            sp.isFinished = false;
            // 此套件只观察门槛是否请求完成；真实完成事务在 WaveTransactionTest。
            sp.finishWave = function():Void { finishes++; };
            world.dispatcher.subscribe("ForceFinishWave", sp.forceFinishWave, sp);
            if (trigger) {
                var event:StageEvent = new StageEvent({EventName:"TriggerPressed", StageProgress:"ForceFinishWave"});
                event.execute();
            }
            sp.clockTick();
        } finally {
            if (sp != null) {
                sp.finishWave = realFinish;
                sp.close();
            }
            world.removeMovieClip();
            WaveSpawner.instance = oldSpawner;
            _root.gameworld = oldWorld;
            _root.server = oldServer;
            _root.暂停 = oldPause;
        }
        return finishes;
    }

    public static function runAllTests():Void {
        passed = 0; failed = 0;
        check(finishesAtGate(true) == 1, "gate interaction requests completion through real StageEvent and dispatcher");
        check(finishesAtGate(false) == 0, "first wave cannot finish without interaction");
        trace("StageMControlRoomTest Tests Passed: " + passed);
        trace("StageMControlRoomTest Tests Failed: " + failed);
    }
}
