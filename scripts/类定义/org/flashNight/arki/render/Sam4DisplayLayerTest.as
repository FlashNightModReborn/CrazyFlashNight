import org.flashNight.gesh.depth.DepthManager;
import org.flashNight.gesh.depth.WorldDepthSpace;
import org.flashNight.arki.render.Sam4DisplayLayer;
import org.flashNight.arki.render.Sam4SbcFlameVisual;

/**
 * Isolated real-AVM1 fixture. This exercises display ownership and native same-path handles.
 * It does not certify authored linkage, renderer pixels, #470 host composition, sound or FPS.
 */
class org.flashNight.arki.render.Sam4DisplayLayerTest {
    private static var passed:Number;
    private static var failed:Number;
    private static var world:MovieClip;
    private static var space:WorldDepthSpace;
    private static function check(ok:Boolean, label:String):Void {
        if (ok) passed++; else { failed++; trace("[TEST_FAIL] Sam4DisplayLayerTest: " + label); }
    }
    private static function near(a:Number, b:Number):Boolean { return Math.abs(a-b) < 0.05; }
    private static function makeWorld(depth:Number):Void {
        world = _root.createEmptyMovieClip("__sam4DisplayTestWorld", depth);
        _root.gameworld = world;
        world.createEmptyMovieClip("子弹区域", WorldDepthSpace.BULLET_DEPTH);
        space = new WorldDepthSpace(world);
        DepthManager.instance = new DepthManager(world,undefined,undefined,undefined,space);
    }
    private static function shell(name:String):Object {
        var b:MovieClip = world.createEmptyMovieClip(name, world.getNextHighestDepth());
        b.发射者名 = "shooter"; b.samChargeStage = 3; b.sam4BallRadius = 22;
        b.xmov = 30; b.ymov = 0;
        var flame:MovieClip = b.createEmptyMovieClip("烈焰层",1);
        var ball:MovieClip = b.createEmptyMovieClip("球体",2);
        ball.beginFill(0x665544,100);ball.moveTo(-22,-22);ball.lineTo(22,-22);
        ball.lineTo(22,22);ball.lineTo(-22,22);ball.lineTo(-22,-22);ball.endFill();
        b.createEmptyMovieClip("area",3);
        var state:Object = {done:false,phase:0,distance:700,radius:22};
        b.__sam4Sbc = state;
        return {bullet:b,state:state};
    }
    public static function runAllTests():Void {
        passed = failed = 0;
        var oldWorld:Object = _root.gameworld, oldServer:Object = _root.server;
        var oldPause:Object = _root.暂停, oldManager:DepthManager = DepthManager.instance;
        var depth:Number = _root.getNextHighestDepth();
        _root.server = {gameFrame:1,gameFrameAdvanced:true}; _root.暂停 = false;
        try {
            makeWorld(depth);
            var zone:MovieClip = world.子弹区域;
            var layer:MovieClip = Sam4DisplayLayer.projectileHost(world);
            check(layer !== zone && layer._parent === world, "legal explicit direct-world parent");
            check(layer.getDepth() >= 1048200 && layer.getDepth() <= 1048299, "declared Overlay band");
            check(space.fixedBand(layer.getDepth()) === undefined, "map fixedDepth has no Overlay permission");
            check(layer.getDepth() > WorldDepthSpace.EFFECT_DEPTH
                && layer.getDepth() > WorldDepthSpace.CORPSE_STAMP_DEPTH, "relative native depth ordering");
            var reusableDepth:Number = layer.getDepth();
            for (var cycle:Number = 0; cycle < 120; cycle++) {
                layer.removeMovieClip();
                layer = Sam4DisplayLayer.projectileHost(world);
                check(layer !== zone && layer.getDepth() == reusableDepth,
                    "vacant exact lease recycles in native layer loop " + cycle);
            }
            var p:Object = {x:41,y:-17}, q:Object = {x:41,y:-17};
            zone.localToGlobal(p); layer.localToGlobal(q);
            check(near(p.x,q.x) && near(p.y,q.y), "admitted physical planes are equivalent");
            zone._x = 3;
            check(Sam4DisplayLayer.projectileHost(world) === zone, "translated region stays in original plane");
            zone._x = 0; zone._rotation = 25;
            check(Sam4DisplayLayer.projectileHost(world) === zone, "rotated region stays in original plane");
            zone._rotation = 0; zone._xscale = -100;
            check(Sam4DisplayLayer.projectileHost(world) === zone, "mirrored region stays in original plane");
            zone._xscale = 100;
            check(world.子弹区域 === zone && Sam4DisplayLayer.getStats(world).fallback == 3,
                "no global zone replacement; fallback denominator recorded");
            var lease:Object = world.__sam4DisplayLease;
            var layerDepth:Number = layer.getDepth(); layer.removeMovieClip();
            var successor:MovieClip = world.createEmptyMovieClip("__sam4ProjectileDisplay",layerDepth);
            successor.__sam4DisplayLease = {replacement:true};
            check(layer === successor, "real AVM1 same-path presentation reference rebinding");
            check(Sam4DisplayLayer.projectileHost(world) === zone && successor._parent === world,
                "ordinary token rejects replacement without removing it");
            var prior:MovieClip = world; var priorSpace:WorldDepthSpace = space;
            space.close(); world.removeMovieClip(); makeWorld(depth);
            check(prior === world && !priorSpace.isOpen(), "same-name world has a fresh ordinary space identity");
            var next:MovieClip = Sam4DisplayLayer.projectileHost(world);
            check(next.__sam4DisplayLease !== lease && next._parent === world, "fresh scene lease");

            var shooter:MovieClip = world.createEmptyMovieClip("shooter",30);
            var man:MovieClip = shooter.createEmptyMovieClip("man",1);
            man.beginFill(0x334455,100);man.moveTo(0,0);man.lineTo(10,0);
            man.lineTo(10,120);man.lineTo(0,120);man.lineTo(0,0);man.endFill();
            var first:Object = shell("sameShell");
            first.bullet._rotation = 180; first.bullet._xscale = first.bullet._yscale = 90;
            first.state.radius = 19.8;
            check(Sam4SbcFlameVisual.bind(first.bullet,first.state), "native child flame binding");
            var fire:Object = first.state.flameVisual;
            var center:Object = {x:0,y:0};first.bullet.球体.localToGlobal(center);world.globalToLocal(center);
            check(near(center.y + first.state.visualRadius, first.bullet._y + first.state.radius),
                "90 percent rotated root keeps visual bottom at physical ground row");
            check(first.bullet._xscale == 90 && first.bullet._yscale == 90,
                "body projection does not scale collision root");
            check(fire.root._parent === first.bullet.烈焰层 && fire.variants.length == 3 && fire.dots.length == 10,
                "bounded native child hierarchy");
            var damaged:Object = shell("damagedFire");
            Sam4SbcFlameVisual.bind(damaged.bullet,damaged.state);
            var damagedScale:Number = damaged.bullet.球体._yscale;
            damaged.state.flameVisual.root.removeMovieClip();
            Sam4SbcFlameVisual.update(damaged.bullet,damaged.state);
            check(Sam4SbcFlameVisual.getStats(world).degraded == 1
                && damaged.bullet.球体._yscale == damagedScale && !damaged.state.flameVisual.live,
                "lost native fire child chooses counted fallback without shrinking live body");
            // This isolated empty clip has one frame. Actual stage 3 artwork is a separate asset gate.
            Sam4SbcFlameVisual.dispose(damaged.state);damaged.bullet.removeMovieClip();
            var age:Number = fire.age; _root.暂停 = true;
            Sam4SbcFlameVisual.update(first.bullet,first.state);
            check(fire.age == age, "pause freezes existing presentation state");
            _root.暂停 = false;
            var oldBullet:MovieClip = first.bullet;
            first.bullet.removeMovieClip();
            _root.server.gameFrame++;
            var fresh:Object = shell("sameShell");Sam4SbcFlameVisual.bind(fresh.bullet,fresh.state);
            var freshFire:Object = fresh.state.flameVisual;
            check(oldBullet === fresh.bullet, "real AVM1 same-path projectile reference rebinding");
            Sam4SbcFlameVisual.dispose(first.state);
            check(freshFire.root.__sam4SbcFlameOwner === freshFire && freshFire.root._parent != null,
                "old projectile disposer preserves successor fire");
            _root.暂停 = true;Sam4SbcFlameVisual.dispose(fresh.state);Sam4SbcFlameVisual.dispose(fresh.state);
            check(Sam4SbcFlameVisual.getStats(world).active == 0, "explicit paused teardown needs no final tick");
            check(Sam4SbcFlameVisual.getStats(world).drivers == 0
                && Sam4SbcFlameVisual.getStats(world).subscriptions == 0, "no presentation scheduler");
        } catch (error) { check(false,"unexpected exception: " + error); }
        finally {
            if (space != null) space.close();
            if (world != null) world.removeMovieClip();
            _root.gameworld = oldWorld; _root.server = oldServer; _root.暂停 = oldPause;
            DepthManager.instance = oldManager; world = null; space = null;
        }
        trace("--- Sam4DisplayLayerTest: " + passed + "/" + (passed+failed)
            + " passed, " + failed + " failed ---");
    }
}
