import org.flashNight.arki.scene.WaveSpawnWheel;
import org.flashNight.arki.scene.WaveSpawner;
import org.flashNight.neur.Event.EventDispatcher;

/** 真实时间轮的准入端口测试；生成/退场组合另由 WaveCapacityLifecycleTest 覆盖。 */
class org.flashNight.arki.scene.WaveSpawnWheelLivenessTest {
    private static var passed:Number;
    private static var failed:Number;
    private static var calls:Array;
    private static var wheel:WaveSpawnWheel;
    private static var allowBlocked:Boolean;
    private static var pauseOn:String;
    private static var resetOn:String;
    private static var failures:Number;
    private static var accepted:Array;
    private static var capacity:Number;
    private static var live:Number;
    private static var slotStep:Number;

    private static function check(value:Boolean, label:String):Void {
        if (value) passed++;
        else { failed++; trace("WaveSpawnWheelLivenessTest FAIL: " + label); }
    }

    private static function fixture():Void {
        calls = [];
        allowBlocked = false;
        pauseOn = "";
        resetOn = "";
        failures = 0;
        accepted = [];
        capacity = -1;live = 0;slotStep = 0;
        _root.暂停 = false;
        var api:Object = org.flashNight.arki.scene.WaveSpawner;
        api.instance = {
            gameworld:_root.gameworld,
            isCurrentScene:function():Boolean { return true; },
            spawn:function(attribute:Object, index:Number, waveIndex:Number, quantity:Number, ordinal:Number):Boolean {
                return org.flashNight.arki.scene.WaveSpawnWheelLivenessTest.accept(attribute, index, waveIndex, quantity, ordinal);
            },
            failSpawnConfiguration:function(reason:String, waveIndex:Number, index:Number):Void {
                org.flashNight.arki.scene.WaveSpawnWheelLivenessTest.failConfiguration();
            }
        };
        wheel.init();
    }

    private static function failConfiguration():Void {
        failures++;
        wheel.clear();
    }

    private static function accept(attribute:Object, index:Number, waveIndex:Number, quantity:Number, ordinal:Number):Boolean {
        var row:Object = {id:attribute.id, attribute:attribute, index:index, waveIndex:waveIndex,
            quantity:quantity, ordinal:ordinal, frame:wheel["fastFrame"], slotStep:slotStep, admitted:false};
        calls.push(row);
        if (pauseOn == attribute.id) { pauseOn = ""; _root.暂停 = true; }
        if (resetOn == attribute.id) {
            resetOn = "";
            wheel.clear();wheel.init();
            wheel.addTask(1, 100, 0, {id:"fresh"}, 1, 0);
            return false;
        }
        row.admitted = (attribute.blocked !== true || allowBlocked) && (capacity < 0 || live < capacity);
        if (row.admitted) { live++;accepted.push(row); }
        return row.admitted;
    }

    private static function fastTicks(n:Number):Void {
        for (var i:Number = 0; i < n; i++) wheel.minHeapTick();
    }

    private static function acceptedValues(key:String):String {
        var values:Array = [];
        for (var i:Number = 0; i < accepted.length; i++) values.push(accepted[i][key]);
        return values.join(",");
    }

    // Preserve the valid CF6 fixed-roster contracts from the retired 36-case
    // suite, while replacing its old same-frame busy-retry expectations.
    private static function testCf6FixedSourceRecovery():Void {
        fixture();capacity = 2;
        var attributes:Object = {id:"CF6 A03 doorway"};
        wheel.addTask(5, 100, 0, attributes, 7, 4);
        wheel.minHeapTick();
        var pending:Object = wheel["retryHead"];
        check(accepted.length == 2 && live == 2 && calls.length == 3, "CF6 capacity two admits two entries and defers the rejected tail once");
        fastTicks(29);
        check(calls.length == 3 && pending.quantity == 3 && pending.spawnOrdinal == 2, "CF6 cooldown preserves all three reservations and their fixed ordinal");
        wheel.minHeapTick();
        check(accepted.length == 2 && calls[3].quantity == 3 && calls[3].ordinal == 2, "a still-full retry keeps the same fixed source ordinal");
        live = 1;fastTicks(30);
        check(accepted.length == 3 && live == 2 && pending.quantity == 2 && pending.spawnOrdinal == 3, "one freed CF6 slot admits exactly one reserved source entry");
        live = 0;fastTicks(30);
        check(accepted.length == 5 && live == 2 && wheel["minHeap"].length == 0 && wheel["retryCount"] == 0, "all five CF6 reservations exhaust after capacity becomes available");
        check(acceptedValues("quantity") == "5,4,3,2,1" && acceptedValues("ordinal") == "0,1,2,3,4", "CF6 accepted quantities and fixed ordinals have no gaps or duplicates");
        var portIdentity:Boolean = true;
        var ordinalStable:Boolean = true;
        var nextOrdinal:Number = 0;
        for (var i:Number = 0; i < calls.length; i++) {
            var row:Object = calls[i];
            if (row.attribute !== attributes || row.index != 7 || row.waveIndex != 4) portIdentity = false;
            if (row.quantity != 5 - nextOrdinal || row.ordinal != nextOrdinal) ordinalStable = false;
            if (row.admitted) nextOrdinal++;
        }
        check(portIdentity, "every accepted or rejected CF6 call preserves attribute identity, queue index and wave index");
        check(ordinalStable && nextOrdinal == 5, "rejections never consume a fixed roster ordinal before the next admission");
        var attempts:Number = calls.length;fastTicks(60);
        check(calls.length == attempts, "a drained CF6 source cannot be admitted or retried again");
    }

    private static function testCf6TimedRosterContract():Void {
        fixture();wheel.addTask(3, 400, 0, {id:"timed"}, 0, 0);
        for (var i:Number = 0; i < 40; i++) { slotStep = i;wheel.slotTick();wheel.minHeapTick(); }
        check(accepted.length == 3 && calls.length == 3, "400ms queue exhausts its finite quota without replay");
        check(acceptedValues("quantity") == "3,2,1" && acceptedValues("ordinal") == "0,1,2", "timed CF6 source preserves quantity transitions and independent ordinals");
        check(acceptedValues("slotStep") == "4,9,14", "400ms interval retains the authored first-400ms then-500ms wheel quantum");
        var slots:Object = wheel["slots"];
        check(slots instanceof Array && slots["NaN"] == undefined, "actual timed scheduler has no orphaned NaN slot");
        trace("[WAVE_SLOT_REPEAT] created=" + accepted.length + " steps=" + acceptedValues("slotStep") + " nanSlot=" + (slots["NaN"] != undefined));

        fixture();capacity = 1;wheel.addTask(3, 400, 0, {id:"timed"}, 0, 0);
        for (i = 0; i < 20; i++) { slotStep = i;wheel.slotTick(); }
        check(accepted.length == 1 && live == 1 && calls[calls.length - 1].quantity == 2 && calls[calls.length - 1].ordinal == 1, "full timed capacity preserves both remaining reservations and their ordinal");
        for (i = 20; i < 60; i++) { slotStep = i;live = 0;wheel.slotTick(); }
        check(accepted.length == 3 && acceptedValues("quantity") == "3,2,1" && acceptedValues("ordinal") == "0,1,2", "timed capacity release resumes every reserved CF6 source exactly once");

        fixture();
        wheel.addTask(2, 400, 0, {id:"first"}, 0, 5);
        wheel.addTask(2, 400, 200, {id:"second"}, 1, 5);
        for (i = 0; i < 40; i++) { slotStep = i;wheel.slotTick(); }
        check(accepted.length == 4 && calls.length == 4, "both staggered same-wave queues exhaust without duplicate attempts");
        check(acceptedValues("slotStep") == "4,6,9,11", "200ms phase offset preserves distinct recurring admission slots");
        check(acceptedValues("index") == "0,1,0,1", "staggering preserves the original queue identity");
        check(acceptedValues("ordinal") == "0,0,1,1", "interleaved CF6 sources advance their own fixed ordinals independently");

        fixture();wheel.addTask(2, 400, 6000, {id:"delayed"}, 0, 0);
        for (i = 0; i < 6; i++) wheel.longDelaySlotTick();
        check(accepted.length == 1 && wheel["longDelaySlot"].length == 0, "long initial delay admits only its first reservation before migrating to the 400ms slot");
        for (i = 0; i < 20; i++) { slotStep = i;wheel.slotTick(); }
        check(accepted.length == 2 && acceptedValues("quantity") == "2,1" && acceptedValues("ordinal") == "0,1", "long-to-400ms migration retains its finite tail and fixed ordinal");
    }

    private static function testLiveness():Void {
        fixture();
        wheel.addTask(3, 100, 0, {id:"enemy"}, 1, 0);
        wheel.addTask(8, 100, 0, {id:"ally", blocked:true}, 2, 0);
        var blocked:Object = wheel["minHeap"][1];
        wheel.minHeapTick();
        check(calls.length == 4 && calls[1].id == "enemy" && calls[3].id == "enemy", "full ally yields to three queued enemies within the same five-attempt frame");
        check(blocked.quantity == 8 && blocked.spawnOrdinal == 0, "capacity rejection preserves quantity and ordinal");
        check(wheel["retryHead"] === blocked && blocked.interval == 1, "retry reuses the wrapper and every route initializes interval");
        fastTicks(29);
        check(calls.length == 4 && wheel["retryCount"] == 1, "full capacity is not busy-retried before thirty effective frames");
        _root.暂停 = true;fastTicks(100);
        check(wheel["fastFrame"] == 30 && calls.length == 4, "pause freezes retry clock as well as admission");
        _root.暂停 = false;allowBlocked = true;wheel.minHeapTick();
        check(calls.length == 9 && blocked.quantity == 3 && blocked.spawnOrdinal == 5, "release resumes with at most five successful admissions");
        wheel.minHeapTick();
        check(calls.length == 12 && wheel["minHeap"].length == 0 && wheel["retryCount"] == 0, "finite quota drains exactly once");
    }

    private static function testNormalAndFairness():Void {
        fixture();
        wheel.addTask(4, 100, 0, {id:"A"}, 1, 0);
        wheel.addTask(3, 100, 0, {id:"B"}, 2, 0);
        wheel.addTask(1, 100, 0, {id:"C"}, 3, 0);
        wheel.minHeapTick();
        check(calls.length == 5 && calls[0].id == "C" && calls[1].id == "B" && calls[3].id == "B" && calls[4].id == "A", "unblocked LIFO order and five-attempt budget remain unchanged");
        wheel.minHeapTick();
        check(calls.length == 8 && calls[7].id == "A" && wheel["minHeap"].length == 0, "unblocked continuation keeps its original order");
        check(calls[1].quantity == 3 && calls[1].ordinal == 0 && calls[3].quantity == 1 && calls[3].ordinal == 2, "successful admissions alone advance stable spawn ordinals");

        fixture();
        wheel.addTask(10000, 100, 0, {id:"enemy"}, 1, 0);
        for (var i:Number = 0; i < 20; i++) wheel.addTask(1, 100, 0, {id:"blocked" + i, blocked:true}, i + 2, 0);
        fastTicks(50);
        var first:Object = {};
        var second:Object = {};
        var perFrame:Object = {};
        var allRetried:Boolean = true;
        var bounded:Boolean = true;
        var cooled:Boolean = true;
        var quota:Boolean = true;
        for (i = 0; i < calls.length; i++) {
            var row:Object = calls[i];
            perFrame[row.frame] = (perFrame[row.frame] || 0) + 1;
            if (perFrame[row.frame] > 5) bounded = false;
            if (row.id != "enemy") {
                if (first[row.id] == undefined) first[row.id] = row.frame;
                else {
                    second[row.id] = row.frame;
                    if (row.frame - first[row.id] < 30) cooled = false;
                }
                if (row.quantity != 1 || row.ordinal != 0) quota = false;
            }
        }
        for (i = 0; i < 20; i++) if (second["blocked" + i] == undefined) allRetried = false;
        check(allRetried, "twenty blocked entries all retry by frame fifty despite a continuously nonempty quick stack");
        check(bounded, "retry and fast work share the same five-attempt frame budget");
        check(cooled, "FIFO retries observe the thirty-frame lower bound");
        check(quota, "long-lived blocked entries never consume quota or ordinal");
    }

    private static function testMidFramePause():Void {
        fixture();
        wheel.addTask(1, 100, 0, {id:"later"}, 1, 0);
        wheel.addTask(2, 100, 0, {id:"pause"}, 2, 0);
        pauseOn = "pause";wheel.minHeapTick();
        check(calls.length == 1 && wheel["minHeap"][1].quantity == 1, "successful spawn establishing a pause blocks later same-frame work");
        _root.暂停 = false;wheel.minHeapTick();
        check(calls.length == 3 && calls[2].id == "later", "resume cannot duplicate the already committed spawn");
        fixture();
        wheel.addTask(1, 100, 0, {id:"pause", blocked:true}, 1, 0);
        pauseOn = "pause";wheel.minHeapTick();
        check(wheel["minHeap"].length == 1 && wheel["retryCount"] == 0 && wheel["minHeap"][0].quantity == 1, "pause-only rejection retains the quick item without capacity backoff");
        _root.暂停 = false;allowBlocked = true;wheel.minHeapTick();
        check(calls.length == 2 && wheel["minHeap"].length == 0, "pause-only rejection retries on the next effective quick frame");
    }

    private static function testSlowContinuation():Void {
        fixture();
        wheel.addTask(2, 200, 0, {id:"A"}, 1, 0);
        wheel.addTask(1, 200, 0, {id:"B"}, 2, 0);
        pauseOn = "A";wheel.slotTick();wheel.slotTick();
        var complete:Boolean = wheel.slotTick();
        check(!complete && calls.length == 1 && wheel["pendingSlotIndex"] == 1 && wheel["currentPointer"] == 3, "slot pause keeps its unconsumed suffix and advanced pointer");
        check(wheel.slotTick() === false && calls.length == 1 && wheel["currentPointer"] == 3, "paused slot continuation cannot advance or spawn");
        _root.暂停 = false;
        check(wheel.slotTick() === true && calls.length == 2 && calls[1].id == "B" && wheel["currentPointer"] == 3, "resumed slot consumes only the pending suffix");
        wheel.slotTick();wheel.slotTick();wheel.slotTick();
        check(calls.length == 3 && calls[2].id == "A" && calls[2].ordinal == 1, "normal slot rearm keeps quantity and interval semantics");

        fixture();
        wheel.addTask(2, 6000, 0, {id:"A"}, 1, 0);
        wheel.addTask(2, 6000, 0, {id:"B"}, 2, 0);
        for (var i:Number = 0; i < 5; i++) wheel.longDelaySlotTick();
        pauseOn = "B";complete = wheel.longDelaySlotTick();
        check(!complete && calls.length == 1 && wheel["longDelaySlot"][1].delayCount == 6 && wheel["longDelaySlot"][0].delayCount == 1, "long-slot pause cannot decrement its unprocessed suffix");
        check(wheel.longDelaySlotTick() === false && wheel["longDelaySlot"][0].delayCount == 1, "paused long-slot countdown remains frozen");
        _root.暂停 = false;complete = wheel.longDelaySlotTick();
        check(complete && calls.length == 2 && calls[1].id == "A" && wheel["longDelaySlot"][1].delayCount == 6, "long-slot resume cannot double-decrement processed entries");

        fixture();
        wheel.addTask(2, 100, 6000, {id:"delayed"}, 1, 0);
        for (i = 0; i < 6; i++) wheel.longDelaySlotTick();
        check(calls.length == 1 && wheel["longDelaySlot"].length == 0 && wheel["slots"][1][0].interval == 1, "long initial delay returns to a valid numeric short slot");
        wheel.slotTick();wheel.slotTick();
        check(calls.length == 2 && calls[1].ordinal == 1, "long-to-short migration preserves the remaining finite quota");
    }

    private static function testInvalidAndReentry():Void {
        fixture();
        wheel.addTask(0, 100, 0, {id:"zero"}, 1, 0);wheel.minHeapTick();
        check(calls.length == 0 && wheel["minHeap"].length == 0, "authored zero quantity is a no-op");
        wheel.addTask(-1, 100, 0, {id:"invalid"}, 1, 0);
        check(failures == 1 && wheel["runIdentity"] == null, "negative quota is diagnosed through stage failure instead of retried forever");
        var bad:Array = [[1.5,100,0], [1,-1,0], [1,100,-1], [1,Number("bad"),0], [1,Infinity,0]];
        var rejected:Boolean = true;
        for (var i:Number = 0; i < bad.length; i++) {
            fixture();wheel.addTask(bad[i][0], bad[i][1], bad[i][2], {id:"invalid"}, 1, 0);
            if (failures != 1 || wheel["runIdentity"] != null) rejected = false;
        }
        check(rejected, "fractional quota and invalid scheduling times take the diagnostic fail-safe path");

        fixture();resetOn = "old";
        wheel.addTask(5, 100, 0, {id:"old"}, 1, 0);wheel.minHeapTick();
        check(calls.length == 1 && wheel["retryCount"] == 0 && wheel["minHeap"].length == 1 && wheel["minHeap"][0].attribute.id == "fresh", "clear and reinit inside spawn cannot enqueue an old wrapper into the new run");
        wheel.minHeapTick();
        check(calls.length == 2 && calls[1].id == "fresh", "fresh run survives a stale outer invocation");
    }

    private static function testEventsAndClear():Void {
        fixture();
        wheel.subscribeSpawnEvent(2, 100, 0, {id:"event"}, 1, 0, {EventName:"WheelTrigger", Parameters:["unlock"]});
        _root.gameworld.dispatcher.publish("WheelTrigger", "wrong");
        check(wheel["minHeap"].length == 0, "event admission still checks all declared parameters");
        _root.gameworld.dispatcher.publish("WheelTrigger", "unlock");wheel.minHeapTick();
        _root.gameworld.dispatcher.publish("WheelTrigger", "unlock");wheel.minHeapTick();
        check(calls.length == 2 && calls[0].ordinal == 0 && calls[1].ordinal == 1, "one-shot event quota is neither duplicated nor consumed early");
        var oldCallback:Function = wheel["eventCallbacks"].WheelTrigger;
        var dispatcher:Object = _root.gameworld.dispatcher;
        wheel.init();
        check(dispatcher["_subCount"] == 0, "init and clear unsubscribe the old world dispatcher exactly");
        oldCallback.call(wheel, "unlock");
        check(wheel["minHeap"].length == 0 && wheel["retryCount"] == 0, "already captured old callback cannot target a fresh run");
        wheel.dispose();wheel.dispose();
        check(wheel["runIdentity"] == null && wheel["pendingSlot"] == null && wheel["retryHead"] == null && wheel["eventDict"] == null, "terminal disposal is idempotent and leaves no deferred work");
    }

    public static function runAllTests():Void {
        passed = 0;failed = 0;
        var wheelApi:Object = org.flashNight.arki.scene.WaveSpawnWheel;
        var spawnerApi:Object = org.flashNight.arki.scene.WaveSpawner;
        var oldWheel = wheelApi.instance;
        var oldSpawner = spawnerApi.instance;
        var oldWorld:MovieClip = _root.gameworld;
        var oldPause = _root.暂停;
        var world:MovieClip = _root.createEmptyMovieClip("WaveSpawnWheelLivenessWorld", _root.getNextHighestDepth());
        try {
            world.dispatcher = new EventDispatcher();
            _root.gameworld = world;
            wheelApi.instance = null;
            wheel = WaveSpawnWheel.getInstance();
            testLiveness();testNormalAndFairness();testMidFramePause();
            testCf6FixedSourceRecovery();testCf6TimedRosterContract();
            testSlowContinuation();testInvalidAndReentry();testEventsAndClear();
        } finally {
            wheel.dispose();
            world.dispatcher.destroy();world.removeMovieClip();
            wheelApi.instance = oldWheel;spawnerApi.instance = oldSpawner;
            _root.gameworld = oldWorld;_root.暂停 = oldPause;
            wheel = null;calls = null;accepted = null;
        }
        trace("WaveSpawnWheelLivenessTest Tests Passed: " + passed);
        trace("WaveSpawnWheelLivenessTest Tests Failed: " + failed);
        if (failed > 0) throw new Error("WaveSpawnWheelLivenessTest failed");
    }
}
