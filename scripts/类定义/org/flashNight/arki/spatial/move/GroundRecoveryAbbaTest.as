import org.flashNight.arki.spatial.move.GroundTargetMotion;
import org.flashNight.arki.unit.UnitComponent.Targetcache.FactionManager;
import org.flashNight.naki.DataStructures.Dictionary;

/** Same-player S0a/final ABBA. Cursor observation is installed for counting only. */
class org.flashNight.arki.spatial.move.GroundRecoveryAbbaTest {
    private static var world:MovieClip, hero:MovieClip, action:MovieClip, ticker:MovieClip;
    private static var api:Object, refs:Array, entries:Array, times:Array, intervals:Array;
    private static var owner:Number, candidateCount:Number, scans:Number, sizeIndex:Number, block:Number;
    private static var warm:Number, batches:Number, lastFrame:Number, previous:Object, encoder:LiteJSON;
    private static var sizes:Array = [16,64,128];
    private static var names:Array = ["A1","B1","B2","A2"];

    public static function runAllTests():Void {
        previous = {world:_root.gameworld,wall:_root.collisionLayer,x0:_root.Xmin,x1:_root.Xmax,
            z0:_root.Ymin,z1:_root.Ymax};
        encoder = new LiteJSON();
        world = _root.createEmptyMovieClip("__recoveryBench",_root.getNextHighestDepth());
        Dictionary.getStaticUID(world);
        _root.gameworld = world;
        _root.collisionLayer = world.createEmptyMovieClip("wall",1);
        _root.Xmin = _root.Ymin = 0; _root.Xmax = _root.Ymax = 1200;
        hero = world.createEmptyMovieClip("hero",2);
        hero.hp = 1000; hero.是否为敌人 = false;
        hero._x = hero._y = hero.Z轴坐标 = 128;
        hero.dispatcher = {publish:function(topic:String, unit:MovieClip, selected:MovieClip):Void {
            unit.攻击目标 = selected._name;
        }};
        action = hero.createEmptyMovieClip("man",1);
        refs = [_root.groundRecoveryReference,org.flashNight.arki.spatial.move.GroundTargetMotion,
                org.flashNight.arki.spatial.move.GroundTargetMotion,_root.groundRecoveryReference];
        ticker = _root.createEmptyMovieClip("__recoveryTick",_root.getNextHighestDepth());
        block = sizeIndex = 0;
        prepare();
        ticker.onEnterFrame = function():Void { GroundRecoveryAbbaTest.tick(); };
    }

    private static function prepare():Void {
        api = refs[block]; candidateCount = sizes[sizeIndex];
        entries = [];
        for (var i:Number=0; i<candidateCount; i++) {
            var target:MovieClip = world["e"+i];
            if (target == undefined) target = world.createEmptyMovieClip("e"+i,10+i);
            target.hp = 100; target.是否为敌人 = true;
            target._x = 278; target._y = target.Z轴坐标 = 128 + i%12;
            entries.push({敌人:target});
        }
        hero.索敌目标列表 = entries;
        owner = api.beginContext(action);
        api.captureCandidates(action,owner);
        for (i=1; i<candidateCount-1; i++) entries[i].敌人.hp = 0;
        scans = 0;
        action.watch("敌人顺序", function(field:String, oldVal, newVal):Number {
            if (newVal > 0 && newVal < GroundRecoveryAbbaTest.candidateCount) GroundRecoveryAbbaTest.scans++;
            return newVal;
        });
        rearm();
        api.advanceFollowCandidate(action,owner);
        var recovered:Boolean = action.敌方目标 === entries[candidateCount-1].敌人 && action.敌人顺序 == candidateCount-1;
        var firstScans:Number = scans;
        entries[candidateCount-1].敌人.hp = 0;
        api.advanceFollowCandidate(action,owner);
        var exhausted:Boolean = action.敌人顺序 == candidateCount && action.motionTargetName === undefined;
        api.advanceFollowCandidate(action,owner); api.advanceFollowCandidate(action,owner);
        action.unwatch("敌人顺序");
        var ok:Boolean = recovered && exhausted && firstScans == candidateCount-1 && scans == firstScans;
        emit({type:"count", block:names[block], n:candidateCount, recovered:recovered, exhausted:exhausted,
            scans:firstScans, after:scans-firstScans, ok:ok});
        if (!ok) { finish(false); return; }
        // Fixed across both implementations and both repeats at each size.
        var batchSizes:Array = [256,192,128];
        batches = batchSizes[sizeIndex];
        warm = 0; times = []; intervals = []; lastFrame = getTimer();
    }

    private static function rearm():Void {
        var first:MovieClip = entries[0].敌人;
        first.hp = entries[candidateCount-1].敌人.hp = 100;
        hero.攻击目标 = first._name;
        api.captureTarget(action,first,owner);
        action.敌人顺序 = 0;
        first.hp = 0;
    }
    private static function exercise():Void {
        rearm(); api.advanceFollowCandidate(action,owner);
        entries[candidateCount-1].敌人.hp = 0; api.advanceFollowCandidate(action,owner);
        api.advanceFollowCandidate(action,owner); api.advanceFollowCandidate(action,owner);
    }
    public static function tick():Void {
        if (warm < 50) { exercise(); warm++; lastFrame=getTimer(); return; }
        var start:Number=getTimer();
        var frame:Number=start-lastFrame; lastFrame=start;
        for (var i:Number=0; i<batches; i++) exercise();
        var elapsed:Number=getTimer()-start;
        times.push(elapsed); intervals.push(frame);
        if (times.length < 30) return;
        var sorted:Array=times.concat(); sorted.sort(Array.NUMERIC);
        emit({type:"timing", block:names[block], n:candidateCount, rounds:batches,
            warmFrames:warm, batchMs:times, frameMs:intervals, p50:sorted[14]/batches,
            p95:sorted[28]/batches, max:sorted[29]/batches, minBatch:sorted[0]});
        if (sorted[0]<16) { finish(false); return; }
        sizeIndex++;
        if (sizeIndex == sizes.length) { sizeIndex=0; block++; }
        if (block == names.length) finish(true); else prepare();
    }
    private static function emit(row:Object):Void { trace("RECOVERY_ABBA " + encoder.stringifySafe(row)); }
    private static function finish(ok:Boolean):Void {
        delete ticker.onEnterFrame; ticker.removeMovieClip(); world.removeMovieClip();
        _root.gameworld=previous.world; _root.collisionLayer=previous.wall;
        _root.Xmin=previous.x0; _root.Xmax=previous.x1; _root.Ymin=previous.z0; _root.Ymax=previous.z1;
        trace("GroundRecoveryAbbaTest " + (ok ? "PASS" : "FAIL"));
        _root.recoveryAbbaComplete();
    }
}
