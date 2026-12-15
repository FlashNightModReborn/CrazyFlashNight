import org.flashNight.arki.scene.WaveSpawner;
import org.flashNight.arki.scene.StageEvent;
import org.flashNight.neur.Event.EventDispatcher;

class org.flashNight.arki.scene.StageMControlRoomTest {
    private static var passed:Number = 0;
    private static var failed:Number = 0;

    private static function check(value:Boolean, label:String):Void {
        if (value) passed++;
        else { failed++; trace("StageMControlRoomTest FAIL: " + label); }
    }

    private static function finishesAtThreshold(threshold:Number):Number {
        var sp:WaveSpawner = WaveSpawner.getInstance();
        var finishes:Number = 0;
        var world:MovieClip = _root.createEmptyMovieClip("StageMControlRoomWorld", 30000);
        world.地图 = {僵尸型敌人总个数:0};
        sp.gameworld = world;
        sp["waveInfo"] = [[{Duration:0, FinishRequirement:threshold}], [{}]];
        sp.spawnPoints = [{NoCount:true, 僵尸型敌人总个数:0}];
        sp.currentWave = 0;
        sp.totalWave = 2;
        sp.finishRequirement = threshold;
        sp.waveTime = 0;
        sp.countDownTime = 0;
        sp.isActive = true;
        sp.isFinished = false;
        sp.finishWave = function():Void { finishes++; };
        sp.clockTick();
        sp.isActive = false;
        world.removeMovieClip();
        return finishes;
    }

    private static function finishesOnTrigger():Number {
        var sp:WaveSpawner = WaveSpawner.getInstance();
        var finishes:Number = 0;
        var world:MovieClip = _root.createEmptyMovieClip("StageMControlRoomTriggerWorld", 30010);
        _root.gameworld = world;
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
        sp.finishWave = function():Void { finishes++; };
        world.dispatcher.subscribe("ForceFinishWave", sp.forceFinishWave, sp);
        var event:StageEvent = new StageEvent({EventName:"TriggerPressed", StageProgress:"ForceFinishWave"});
        event.execute();
        trace("StageMControlRoomTest trigger requirement=" + sp.finishRequirement
            + " active=" + sp.isActive + " enemies=" + sp.getEnemyCount());
        sp.clockTick();
        sp.isActive = false;
        world.removeMovieClip();
        return finishes;
    }

    private static function testDialoguePauseAndAllyCap():Void {
        var sp:WaveSpawner = WaveSpawner.getInstance();
        var oldPause = _root.暂停;
        var oldWorld:MovieClip = _root.gameworld;
        var oldLoader:Function = _root.加载游戏世界人物;
        var oldGameworld:MovieClip = sp.gameworld;
        var oldActive:Boolean = sp.isActive;
        var oldFinished:Boolean = sp.isFinished;
        var oldWheel:Object = sp["waveSpawnWheel"];
        var oldSpawnPoints:Array = sp.spawnPoints;
        var oldWaveInfo:Array = sp["waveInfo"];
        var oldCurrentWave:Number = sp.currentWave;
        var oldTotalWave:Number = sp.totalWave;
        var oldTickCount:Number = sp.tickCount;
        var oldCountDown:Number = sp.countDownTime;
        var oldWaveTime:Number = sp.waveTime;
        var oldFinishReq:Number = sp.finishRequirement;

        var world:MovieClip = _root.createEmptyMovieClip("StageMWaveFeatureWorld", 30020);
        try {
            _root.gameworld = world;
            world.dispatcher = new EventDispatcher();
            world.地图 = {僵尸型敌人总个数:0};
            var door0:MovieClip = world.createEmptyMovieClip("door0", 1);
            door0._x = 120;
            door0._y = 420;
            door0.QuantityMax = 2;
            door0.NoCount = false;
            door0.Hide = false;
            door0.僵尸型敌人总个数 = 0;
            door0.僵尸型敌人场上实际人数 = 0;
            door0.友军场上实际人数 = 0;

            var minTicks:Number = 0;
            var slotTicks:Number = 0;
            var longTicks:Number = 0;
            var addedTasks:Number = 0;
            sp["waveSpawnWheel"] = {
                minHeapTick:function():Void { minTicks++; },
                slotTick:function():Void { slotTicks++; },
                longDelaySlotTick:function():Void { longTicks++; },
                addTask:function():Void { addedTasks++; }
            };

            var allyEntry:Object = {
                Attribute:{兵种名:"testAlly", 名字:"友军测试", 是否为敌人:false},
                Quantity:4,
                Interval:100,
                Delay:0,
                Level:1,
                SpawnIndex:0
            };
            sp.gameworld = world;
            sp.spawnPoints = [door0];
            sp["waveInfo"] = [[{Duration:10, FinishRequirement:0}, allyEntry]];
            sp.currentWave = 0;
            sp.totalWave = 1;
            sp.isActive = true;
            sp.isFinished = false;
            sp.finishWave = function():Void {};

            // 1. Pause freezes WaveSpawner.tick(), timer and spawn wheel (#452)
            _root.暂停 = true;
            sp.tickCount = 0;
            sp.countDownTime = 0;
            sp.waveTime = 10;
            for (var p:Number = 0; p < 30; p++) sp.tick();
            check(sp.tickCount == 0 && sp.countDownTime == 0 && minTicks == 0 && slotTicks == 0 && longTicks == 0,
                "pause freezes WaveSpawner tick, timer countdown and spawn wheel");

            // 2. Unpause resumes tick, spawn wheel and clockTick (#452)
            _root.暂停 = false;
            for (var u:Number = 0; u < 30; u++) sp.tick();
            check(sp.tickCount == 30 && sp.countDownTime == 1 && minTicks == 30 && slotTicks == 10 && longTicks == 1,
                "unpause resumes WaveSpawner tick, spawn wheel and countdown timer");

            // 3. Ally wave never inflates enemy count and enforces QuantityMax in-field cap (#451)
            sp.startWave();
            check(addedTasks == 1 && door0.僵尸型敌人总个数 == 0 && sp.getEnemyCount() == 0,
                "ally wave schedules tasks without inflating enemy count");

            var spawns:Number = 0;
            _root.加载游戏世界人物 = function(id:String, name:String, depth:Number, initObj:Object):MovieClip {
                spawns++;
                var mc:MovieClip = world.createEmptyMovieClip(name, depth);
                mc.产生源 = initObj.产生源;
                mc.是否为敌人 = initObj.是否为敌人;
                return mc;
            };
            var s1:Boolean = sp.spawn(allyEntry.Attribute, 1, 0, 4, 0);
            var s2:Boolean = sp.spawn(allyEntry.Attribute, 1, 0, 3, 1);
            var s3:Boolean = sp.spawn(allyEntry.Attribute, 1, 0, 2, 2);
            check(s1 && s2 && !s3 && spawns == 2 && door0.友军场上实际人数 == 2,
                "ally spawn caps concurrent alive allies at QuantityMax");

            // 4. Releasing one dead ally slot allows subsequent ally respawn without touching enemy count (#451)
            door0.友军场上实际人数--;
            var s4:Boolean = sp.spawn(allyEntry.Attribute, 1, 0, 2, 2);
            check(s4 && spawns == 3 && door0.友军场上实际人数 == 2 && door0.僵尸型敌人总个数 == 0,
                "dead ally frees capacity for next spawn without touching enemy count");
        } finally {
            sp.isActive = oldActive;
            sp.isFinished = oldFinished;
            sp.gameworld = oldGameworld;
            sp["waveSpawnWheel"] = oldWheel;
            sp.spawnPoints = oldSpawnPoints;
            sp["waveInfo"] = oldWaveInfo;
            sp.currentWave = oldCurrentWave;
            sp.totalWave = oldTotalWave;
            sp.tickCount = oldTickCount;
            sp.countDownTime = oldCountDown;
            sp.waveTime = oldWaveTime;
            sp.finishRequirement = oldFinishReq;
            _root.暂停 = oldPause;
            _root.gameworld = oldWorld;
            _root.加载游戏世界人物 = oldLoader;
            world.removeMovieClip();
        }
    }

    public static function runAllTests():Void {
        passed = 0; failed = 0;
        check(finishesOnTrigger() == 1, "gate interaction finishes the first wave");
        check(finishesAtThreshold(-1) == 0, "first wave cannot finish without interaction");
        testDialoguePauseAndAllyCap();
        trace("StageMControlRoomTest Tests Passed: " + passed);
        trace("StageMControlRoomTest Tests Failed: " + failed);
    }
}
