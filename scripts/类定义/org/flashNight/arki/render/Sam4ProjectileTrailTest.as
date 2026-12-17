import org.flashNight.neur.Event.EventBus;
import org.flashNight.arki.render.Sam4ProjectileTrail;

/** Run only in the isolated TestLoader world; no asset/FP20 performance claim is implied. */
class org.flashNight.arki.render.Sam4ProjectileTrailTest {
    private static var passed:Number;
    private static var failed:Number;
    private static var bus:EventBus;
    private static var trail:Object;
    private static function check(ok:Boolean, label:String):Void {
        if (ok) passed++; else { failed++; trace("[TEST_FAIL] Sam4ProjectileTrailTest: " + label); }
    }
    private static function step(count:Number):Void {
        for (var i:Number = 0; i < count; i++) {
            _root.server.gameFrameAdvanced = !_root.暂停;
            if (_root.server.gameFrameAdvanced) _root.server.gameFrame++;
            bus.publish0("frameUpdate");
        }
    }
    public static function runAllTests():Void {
        passed = failed = 0;
        trail = Sam4ProjectileTrail;
        var oldWorld:Object = _root.gameworld, oldServer:Object = _root.server;
        var oldPause:Object = _root.暂停, oldVisual:Object = _root.是否视觉元素;
        var oldBus:EventBus = EventBus.instance;
        var busType:Function = EventBus;
        bus = new busType();
        EventBus.instance = bus;
        var world:MovieClip = _root.createEmptyMovieClip("__sam4TrailTest", _root.getNextHighestDepth());
        world.createEmptyMovieClip("效果",1); world.createEmptyMovieClip("子弹区域",2);
        try {
            Sam4ProjectileTrail.resetScene();
            _root.gameworld = world; _root.server = {gameFrame:0,gameFrameAdvanced:false};
            _root.暂停 = false; _root.是否视觉元素 = true;
            for (var i:Number = 0; i < 33; i++) {
                // Both authored XPML assets attach to the world, outside the normal region.
                var b:MovieClip = world.createEmptyMovieClip("b"+i,100+i);
                var admitted:Boolean = Sam4ProjectileTrail.bind(b, i % 2 == 0 ? "萨姆制导火箭弹" : "萨姆地狱火箭弹");
                check(admitted == (i < 32), "bounded flame admission " + i);
            }
            for (i = 0; i < 80; i++) {
                step(1);
                check(trail.rockets.length == 32 && trail.puffs.length <= 96
                    && trail.puffs.length + trail.pool.getPoolSize() <= 96, "smoke hard bound " + i);
            }
            var first:Object = trail.rockets[0]; var age:Number = first.age;
            var puffAge:Number = trail.puffs[0].age;
            _root.暂停 = true; step(50);
            check(first.age == age && trail.puffs[0].age == puffAge, "pause freezes animation and smoke age");
            bus.publish0("SceneChanged");
            check(trail.rockets.length == 0 && trail.puffs.length == 0 && !trail.listening,
                "scene event removes effects while paused");
            _root.暂停 = false;
            var old:MovieClip = world.子弹区域.createEmptyMovieClip("samePath",40);
            Sam4ProjectileTrail.bind(old,"毁灭者穿刺榴弹");
            var oldRecord:Object = old.__sam4TrailOwner;
            old.removeMovieClip();
            var fresh:MovieClip = world.子弹区域.createEmptyMovieClip("samePath",40);
            Sam4ProjectileTrail.bind(fresh,"毁灭者穿刺榴弹");
            var freshRecord:Object = fresh.__sam4TrailOwner;
            step(1);
            check(oldRecord.index == -1 && fresh.__sam4TrailOwner === freshRecord
                && fresh.__sam4ProjectileFlame._parent === fresh, "old native path handle cannot delete recreated flame");
            Sam4ProjectileTrail.release(fresh); step(40);
            check(!trail.listening && trail.rockets.length == 0 && trail.puffs.length == 0,
                "idle retires frame listener after smoke drains");
        } catch (error) { check(false,"unexpected exception: " + error); }
        finally {
            Sam4ProjectileTrail.resetScene(); world.removeMovieClip();
            EventBus.instance = oldBus; _root.gameworld = oldWorld; _root.server = oldServer;
            _root.暂停 = oldPause; _root.是否视觉元素 = oldVisual; bus = null; trail = null;
        }
        trace("--- Sam4ProjectileTrailTest: " + passed + "/" + (passed + failed) + " passed, " + failed + " failed ---");
    }
}
