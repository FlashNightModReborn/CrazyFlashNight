import flash.display.BitmapData;
import org.flashNight.gesh.depth.*;

class org.flashNight.gesh.depth.DepthManagerTest {
    private var passed:Number;
    private var failed:Number;
    private var world:MovieClip;
    private var manager:DepthManager;
    private var space:WorldDepthSpace;
    private var server:Object;
    private var nextClip:Number;

    public static function runAllTests():Void {
        new org.flashNight.gesh.depth.DepthManagerTest().runTests();
    }

    public function runTests():Void {
        passed = failed = nextClip = 0;
        var priorClock:Object = _root.帧计时器;
        server = {currentFrame: 100};
        _root.帧计时器 = {server: server};
        testCalibration();
        testOrderingAndRecalibration();
        testNativeOperations();
        testRenameAndSamePath();
        testReservationAndClear();
        testRetirement();
        testCapacityAndPromotion();
        testWorldRemovalReceipt();
        _root.帧计时器 = priorClock;
        trace("DepthManagerTest Tests Passed: " + passed);
        trace("DepthManagerTest Tests Failed: " + failed);
    }

    private function check(result:Boolean, message:String):Void {
        if (result) passed++;
        else {
            failed++;
            trace("[FAIL] " + message);
        }
    }

    private function open(capacity:Number, lo:Number, hi:Number):Void {
        world = _root.createEmptyMovieClip("depthFixture", _root.getNextHighestDepth());
        manager = new DepthManager(world, lo, hi, capacity);
        space = manager.addressSpace();
    }

    private function close():Void {
        manager.beginTeardown();
        var depth:Number = world.getDepth();
        var requested:Boolean = manager.removeWorldContainer();
        var vacant:Boolean = _root.getInstanceAtDepth(depth) === undefined;
        check(requested && manager.finishTeardown() === vacant,
            "closed world uses physical vacancy to discard its address registry");
    }

    private function create(name:String):MovieClip {
        return world.createEmptyMovieClip(name, space.reserveAnonymous());
    }

    private function dot(mc:MovieClip, color:Number):Void {
        mc.beginFill(color, 100);
        mc.moveTo(0, 0);
        mc.lineTo(8, 0);
        mc.lineTo(8, 8);
        mc.lineTo(0, 8);
        mc.endFill();
    }

    private function testWorldRemovalReceipt():Void {
        open(16, 4096, 874751);
        manager.calibrate(0,1200);
        manager.updateDepth(create("child"), 100);
        var addr:Number = world.getDepth();
        manager.beginTeardown();
        check(!manager.finishTeardown() && manager.size() === 1,
            "closed non-empty namespace retains its ledger until native removal");
        check(manager.removeWorldContainer() && _root.getInstanceAtDepth(addr) === undefined,
            "native whole-world removal has a physically vacant root slot");

        var replacement:MovieClip = _root.createEmptyMovieClip("depthFixture", addr);
        check(_root.getInstanceAtDepth(addr) === replacement && !manager.finishTeardown(),
            "occupied slot with an unstamped replacement holds the old retirement receipt");
        var fresh:DepthManager = new DepthManager(replacement, 4096, 874751, 16);
        check(manager.finishTeardown() && manager.finishTeardown() && manager.size() === 0
            && replacement.__worldDepthSpace === fresh.addressSpace() && fresh.addressSpace().isOpen(),
            "verified new namespace permits idempotent confirmation of the old receipt");
        fresh.beginTeardown();
        fresh.removeWorldContainer();
        fresh.finishTeardown();
    }

    private function testCalibration():Void {
        var capacities:Array = [256, 512, 1024];
        for (var i:Number = 0; i < capacities.length; i++) {
            open(capacities[i]);
            check(manager.calibrate(0, 1200) === (capacities[i] !== 1024), "strict initial span, N=" + capacities[i]);
            close();
        }
        open(512, 4096, 4607);
        check(manager.calibrate(-12, -12), "exactly one complete bucket supports zero span");
        var single:MovieClip = create("single");
        check(manager.updateDepth(single, 900) && single.getDepth() === 4096, "one-bucket placement");
        check(!manager.calibrate(0, 1) && manager.getDepth(single) === 4096, "no automatic band expansion");
        close();
    }

    private function testOrderingAndRecalibration():Void {
        open(512);
        check(manager.calibrate(-100, 1100), "nonzero band and negative minimum");
        var back:MovieClip = create("back");
        var front:MovieClip = create("front");
        dot(back, 0x0000FF);
        dot(front, 0xFF0000);
        check(manager.updateDepth(front, -98.95) && manager.updateDepth(back, -99.05), "register higher Y first");
        check(front.getDepth() > back.getDepth(), "Y ordering across adjacent buckets opposes ID order");
        check((front.getDepth() - WorldDepthSpace.WORLD_LOW) % 512 === 0
            && (back.getDepth() - WorldDepthSpace.WORLD_LOW) % 512 === 1, "nonzero-base residues");
        var pixels:BitmapData = new BitmapData(8, 8, false, 0);
        pixels.draw(world);
        check(pixels.getPixel(4, 4) === 0xFF0000, "native occlusion agrees with sort order");
        pixels.dispose();
        var floor:MovieClip = create("floor");
        var floorOwner:Object = space.ownerFor(floor);
        var sourceDepth:Number = floorOwner.depth;
        var floorDepth:Number = space.reserve("Ground", floorOwner);
        check(space.claim(floor, floorDepth, floorOwner) && space.release(sourceDepth, floorOwner), "fixed lease handoff");
        floorOwner.policy = "Ground";
        check(!manager.updateDepth(floor, 50) && floor.getDepth() === floorDepth, "fixed policy stays outside WorldY");
        check(manager.updateDepth(front, 1500) && manager.updateDepth(back, -500), "save unclamped anchors");
        var clipped:Number = front.getDepth();
        check(!manager.calibrate(8, 7) && !manager.calibrate(Number.NaN, 50)
            && !manager.calibrate(0, Number.POSITIVE_INFINITY) && !manager.calibrate(Number.NEGATIVE_INFINITY, 10)
            && front.getDepth() === clipped, "invalid calibration leaves native state untouched");
        check(manager.calibrate(1000, 1600), "recalibration succeeds");
        check(front.getDepth() === manager.getDepth(front) && front.getDepth() === 4096 + 500 * 2 * 512
            && back.getDepth() === 4097 && floor.getDepth() === floorDepth, "immediate static recalibration retains unclamped anchors");
        check(manager.calibrate(-2.5, -2.25) && manager.updateDepth(back, -2.375), "narrow finite range");
        check(!manager.updateDepth(back, Number.NaN), "reject invalid anchor");
        close();
    }

    private function testNativeOperations():Void {
        open(8);
        manager.calibrate(0, 1200);
        var probe:MovieClip = create("probe");
        check(manager.updateDepth(probe, 400), "probe registered");
        var baseline:Number = manager.getDepth(probe);
        MovieClip.prototype.swapDepths.call(probe, 513);
        check(manager.updateDepth(probe, 400) && manager.getDepth(probe) === baseline && probe.getDepth() === 513,
            "native bypass leaves cache stale, diagnostic compares actual depth");
        check(manager.calibrate(0, 1200) && probe.getDepth() === baseline, "cold recalibration restores unmanaged native write");
        var a:MovieClip = world.createEmptyMovieClip("rawA", 120);
        var b:MovieClip = world.createEmptyMovieClip("rawB", 121);
        a.swapDepths(121);
        check(a.getDepth() === 121 && b.getDepth() === 120, "native numeric swap exchanges occupants");
        a.swapDepths(b);
        check(a.getDepth() === 120 && b.getDepth() === 121, "native MC swap exchanges occupants");
        var attached:MovieClip = world.attachMovie("TestProbeSkin", "attached", 120);
        check(attached._name === "attached" && world.getInstanceAtDepth(120) === attached && a._name === undefined,
            "native attach replaces the occupied slot");
        var made:MovieClip = world.createEmptyMovieClip("made", 121);
        check(b._name === undefined && world.getInstanceAtDepth(121) === made, "native create replaces the occupied slot");
        var duplicate:MovieClip = attached.duplicateMovieClip("duplicate", 121);
        check(made._name === undefined && world.getInstanceAtDepth(121) === duplicate, "native duplicate replaces the occupied slot");
        close();
    }

    private function testRenameAndSamePath():Void {
        open(512);
        manager.calibrate(0, 1200);
        var previous:MovieClip = create("stageInstance0");
        manager.updateDepth(previous, 300);
        var oldOwner:Object = previous.__dmOwner;
        var initial:Number = previous.getDepth();
        var conflict:MovieClip = create("blocked");
        check(!manager.renameMovieClip(previous, conflict._name, oldOwner) && previous.getDepth() === initial
            && previous._name === "stageInstance0", "unregistered live name blocks rename");
        check(manager.renameMovieClip(previous, "finalNpc", oldOwner), "NPC atomic rekey");
        var renamed:MovieClip = world.finalNpc;
        check(renamed.__dmOwner === oldOwner && manager.getDepth(renamed) === initial && renamed.getDepth() === initial,
            "rename preserves slot and lifecycle");
        var next:MovieClip = create("stageInstance0");
        check(manager.updateDepth(next, 300) && next.__dmOwner !== oldOwner && manager.size() === 2, "old name reused while NPC lives");
        next.__dmIdx = renamed.__dmIdx;
        check(manager.updateDepthBatch([next], [300.1], 0, 1) === 1 && manager.getDepth(renamed) === initial
            && next.getDepth() === manager.getDepth(next), "cold batch repair preserves the other owner");
        check(manager.destroyMovieClip(renamed, oldOwner), "explicit native retirement");
        var same:MovieClip = create("finalNpc");
        check(manager.updateDepth(same, 300) && same.__dmOwner !== oldOwner && same.getDepth() === manager.getDepth(same),
            "same path and Y registers and writes anew");
        check(!manager.destroyMovieClip(renamed, oldOwner) && !manager.removeMovieClip(same, oldOwner)
            && same._name === "finalNpc", "old token cannot delete the new incarnation");
        close();
    }

    private function testReservationAndClear():Void {
        open(8);
        manager.calibrate(0, 1200);
        var first:Number = space.reserveAnonymous();
        var second:Number = space.reserveAnonymous();
        check(first !== second, "anonymous reservation is held before the native call");
        var helper:MovieClip = world.createEmptyMovieClip("helper", first);
        var unit:MovieClip = world.createEmptyMovieClip("unit", second);
        check(manager.updateDepth(unit, 400) && helper.getDepth() === first && unit.getDepth() !== second, "handoff preserves helper");
        check(space.reserveAnonymous() === second, "confirmed staging slot can be reused");
        var owner:Object = unit.__dmOwner;
        check(manager.clear() && manager.size() === 0 && unit.getDepth() >= 900000
            && unit.__dmOwner === owner && space.owns(unit, owner, unit.getDepth()), "live clear retains moved display and lease");
        check(manager.updateDepth(unit, 400) && unit.__dmOwner === owner && manager.size() === 1, "live object re-enters using same owner");
        var nested:MovieClip = helper.createEmptyMovieClip("nested", 1);
        check(!manager.updateDepth(nested, 400), "nested display list is rejected");
        close();
    }

    private function testRetirement():Void {
        open(1);
        manager.calibrate(0, 1200);
        var old:MovieClip = create("old");
        manager.updateDepth(old, 0);
        var owner:Object = old.__dmOwner;
        var address:Number = old.getDepth();
        manager.confirmUnload(owner);
        check(manager.getMode(old) === "retiring" && manager.size() === 1 && !manager.clear(),
            "callback cannot release an address which is still physically occupied");
        var replacement:MovieClip = create("replacement");
        check(manager.updateDepth(replacement, 0) && manager.getMode(replacement) === "degraded"
            && old.getDepth() === address, "reentrant allocation does not take retiring ID");
        old.removeMovieClip();
        manager.confirmUnload(owner);
        check(manager.size() === 0, "physical exit precedes freeing ID");
        manager.maintain(++server.currentFrame);
        check(manager.getMode(replacement) === "managed" && replacement.getDepth() === address, "released ID becomes eligible for promotion");
        check(!manager.destroyMovieClip(replacement, owner), "duplicate unload does not affect entrant");
        close();
    }

    private function testCapacityAndPromotion():Void {
        open(512);
        manager.calibrate(0, 1200);
        var living:Array = [];
        var degrade:Array = [];
        var i:Number;
        var mc:MovieClip;
        for (i = 0; i < 512; i++) {
            mc = create("registered" + i);
            if (!manager.updateDepth(mc, 100)) break;
            living.push(mc);
        }
        check(living.length === 512 && manager.size() === 512, "fill all Twip IDs using real clips");
        for (i = 0; i < 100; i++) {
            mc = create("overflow" + i);
            if (!manager.updateDepth(mc, 100) || manager.getMode(mc) !== "degraded") break;
            degrade.push(mc);
        }
        check(degrade.length === 100 && manager.degradedCount() === 100 && manager.sweepCount === 1,
            "100 same-frame requests degrade without extra sweep");
        var staticClip:MovieClip = degrade[0];
        var identity:Object = staticClip.__dmOwner;
        var overflow:Number = staticClip.getDepth();
        check(manager.updateDepthBatch([staticClip], [801], 0, 1) === 1 && staticClip.getDepth() === overflow,
            "degraded accepts a new anchor without moving");
        for (i = 0; i < 10; i++) living[i].removeMovieClip();
        manager.maintain(server.currentFrame + 15);
        check(manager.getMode(staticClip) === "degraded" && manager.sweepCount === 1, "maintenance waits for service interval");
        manager.maintain(server.currentFrame + 16);
        check(manager.getMode(staticClip) === "managed" && staticClip.__dmOwner === identity && manager.degradedCount() === 92
            && staticClip.getDepth() === WorldDepthSpace.WORLD_LOW + 801 * 512 + 9,
            "raw deletions without requests release slots, promotion bounded and reuses latest anchor");
        manager.maintain(server.currentFrame + 17);
        check(manager.size() === 512 && manager.degradedCount() === 90, "static queue continues in the next service frame");
        close();
    }
}
