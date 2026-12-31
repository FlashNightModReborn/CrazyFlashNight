import org.flashNight.neur.PerformanceOptimizer.IntervalSampler;
import org.flashNight.neur.PerformanceOptimizer.PerformanceScheduler;
import org.flashNight.neur.Server.ServerManager;
import org.flashNight.neur.Event.EventBus;
import org.flashNight.arki.render.FrameBroadcaster;

/**
 * Wave 2 AS2 F \x02 v3 帧拆解遥测单元测试：
 *   1. 默认 v2 兼容（未收 Pv3 保持 15 字段 v2）
 *   2. Pv3 直接启用、幂等性、构造前 _pendingTelemetryV3 锁存与断连回退 v2
 *   3. 6 戳严格伸缩划分 p[17..22] 精确求和等于 maxFrameMs (p[8]) 与 500ms 正常滚动链延续
 *   4. epoch/切场重置、缺失 frameEnd、时钟回退时的安全 v2 回退（绝不发射失真拆解）
 *   5. AS2 安全数值守卫（as2CurrentFrame 无 JS || 0 陷阱）与 EventBus LIFO 顺序下 L894 旁路验证
 */
class org.flashNight.neur.PerformanceOptimizer.test.FrameTelemetryV3Test {
    private static var passed:Number;
    private static var failed:Number;

    private static function check(ok:Boolean, name:String):Void {
        if (ok) {
            passed++;
        } else {
            failed++;
            trace("FAIL FrameTelemetryV3Test: " + name);
        }
    }

    private static function makeMockServer(connected:Boolean):Object {
        var srv:Object = {};
        srv.__proto__ = ServerManager.prototype;
        srv._pendingTelemetryV3 = false;
        srv.isSocketConnected = connected;
        srv.xmlSocket = null;
        srv._state = connected ? 4 : 0;
        srv._pendingCallbacks = {};
        srv.currentFrame = 0;
        srv.gameFrame = 0;
        srv.gameFrameAdvanced = false;
        return srv;
    }

    private static function makeScheduler(rootObj:Object, hostObj:Object):PerformanceScheduler {
        var sched:PerformanceScheduler = new PerformanceScheduler(hostObj, 30, 26, "MEDIUM", {root:rootObj});
        var act:Object = {
            root:rootObj,
            apply:function(t:Number, u:Number, q:String):Boolean {
                this.root._quality = q;
                return true;
            }
        };
        sched.setActuator(act);
        return sched;
    }

    public static function runAllTests():Void {
        passed = 0;
        failed = 0;

        var origSetFpsPayload:Function = FrameBroadcaster.setFpsPayload;
        var origRootTimer:Object = _root.帧计时器;
        var captured:Array = [];
        FrameBroadcaster.setFpsPayload = function(payload:String):Void {
            captured.push(payload);
        };

        try {
            testV2Default(captured);
            testPv3DirectEnableAndIdempotence(captured);
            testPendingLatchBeforeSchedulerInit(captured);
            testExactSixBucketTelescopingAndRollover(captured);
            testEpochResetAndIncompleteChainFallback(captured);
            testNumericGuardsAndRollback(captured);
            testEventBusLifoBypassOrder(captured);
        } finally {
            FrameBroadcaster.setFpsPayload = origSetFpsPayload;
            _root.帧计时器 = origRootTimer;
        }

        trace("FrameTelemetryV3Test Tests Passed: " + passed);
        trace("FrameTelemetryV3Test Tests Failed: " + failed);
    }

    private static function testV2Default(captured:Array):Void {
        captured.length = 0;
        var rootObj:Object = {_quality:"MEDIUM", 暂停:false};
        var hostObj:Object = {当前帧数:100};
        var sched:PerformanceScheduler = makeScheduler(rootObj, hostObj);

        check(!sched.isTelemetryV3Enabled() && sched.getTelemetryVersion() == 2,
            "default telemetry version is v2");

        sched.getSampler().resetInterval(0, 0, false);
        sched.recordFrameEndStamps(10, 15);
        sched.evaluate(250);
        sched.evaluate(500);
        check(captured.length == 1, "v2 evaluate emits once at 500ms");
        var parts:Array = String(captured[0]).split("|");
        check(parts.length == 15 && parts[4] == "v2",
            "v2 payload stays 15 fields with version marker v2");
    }

    private static function testPv3DirectEnableAndIdempotence(captured:Array):Void {
        captured.length = 0;
        var rootObj:Object = {_quality:"MEDIUM", 暂停:false};
        var hostObj:Object = {当前帧数:500};
        var sched:PerformanceScheduler = makeScheduler(rootObj, hostObj);
        var srv:Object = makeMockServer(true);
        _root.帧计时器 = {scheduler:sched, 当前帧数:500};

        // 未知短 P 包不会误启用 v3
        srv.onSocketData("Pv2");
        srv.onSocketData("Pv3|extra");
        check(!sched.isTelemetryV3Enabled(), "non-Pv3 P packets do not enable v3");

        // 精确 Pv3 启用 v3 且不留 pending 锁存
        srv.onSocketData("Pv3");
        check(sched.isTelemetryV3Enabled() && sched.getTelemetryVersion() == 3,
            "exact Pv3 enables v3 on live scheduler");
        check(!srv.consumePendingTelemetryV3(),
            "direct Pv3 enable does not set pending latch");

        // 重复 Pv3 幂等，不破坏已建立的 frameEnd 链
        var sampler:IntervalSampler = sched.getSampler();
        sampler.resetInterval(1000, 0, true);
        sched.recordFrameEndStamps(1005, 1012);
        srv.onSocketData("Pv3");
        sampler.observeWithStamps(1020, 1025, 1035, 1050);
        check(sampler.hasValidWorstBreakdown(),
            "duplicate Pv3 is idempotent and preserves active frame chain");

        // 断连回退 v2 并清空 _fpsPayload
        captured.length = 0;
        sched.onTransportDisconnected();
        check(!sched.isTelemetryV3Enabled() && sched.getTelemetryVersion() == 2,
            "disconnect resets scheduler back to v2");
        check(captured.length == 1 && captured[0] == null,
            "disconnect clears FrameBroadcaster fps payload");
    }

    private static function testPendingLatchBeforeSchedulerInit(captured:Array):Void {
        captured.length = 0;
        var srv:Object = makeMockServer(true);
        _root.帧计时器 = null;

        // 情况 A: Pv3 先于 scheduler 构造到达，且构造时 socket 已连接
        srv.onSocketData("Pv3");
        var rootA:Object = {_quality:"MEDIUM", 暂停:false, server:srv};
        var hostA:Object = {当前帧数:10};
        var schedA:PerformanceScheduler = makeScheduler(rootA, hostA);
        check(schedA.isTelemetryV3Enabled(),
            "constructor consumes pending Pv3 latch when socket already connected");
        check(!srv.consumePendingTelemetryV3(),
            "pending latch cleared after constructor consumption");
        schedA.onTransportConnected();
        check(schedA.isTelemetryV3Enabled(),
            "subsequent onTransportConnected keeps v3 enabled");

        // 情况 B: 构造时未连接，连接后由 onTransportConnected 消费锁存
        _root.帧计时器 = null;
        srv.isSocketConnected = false;
        srv.onSocketData("Pv3");
        var rootB:Object = {_quality:"MEDIUM", 暂停:false, server:srv};
        var hostB:Object = {当前帧数:20};
        var schedB:PerformanceScheduler = makeScheduler(rootB, hostB);
        check(!schedB.isTelemetryV3Enabled(),
            "constructor does not consume pending latch while disconnected");
        srv.isSocketConnected = true;
        schedB.onTransportConnected();
        check(schedB.isTelemetryV3Enabled(),
            "onTransportConnected consumes pending Pv3 latch");
        check(!srv.consumePendingTelemetryV3(),
            "pending latch cleared after onTransportConnected consumption");

        // 情况 C: 断连前遗留的 pending 锁存在重连初始化时被清零
        _root.帧计时器 = null;
        srv.onSocketData("Pv3");
        srv.transitionTo = function(next:Number):Void {};
        srv.onSocketClose();
        check(!srv.consumePendingTelemetryV3(),
            "onSocketClose clears stale pending Pv3 latch");
    }

    private static function testExactSixBucketTelescopingAndRollover(captured:Array):Void {
        captured.length = 0;
        var timerHost:Object = {当前帧数:4201};
        var rootObj:Object = {_quality:"LOW", 暂停:false, 帧计时器:timerHost};
        var sched:PerformanceScheduler = makeScheduler(rootObj, timerHost);
        sched.onTransportConnected();
        sched.enableTelemetryV3();
        sched.getSampler().resetInterval(1000, 0, false);

        // 第 1 帧（重置后冷启动无前帧 frameEnd）：dt = 30，不产生有效拆解
        sched.evaluateWithStamps(1005, 1010, 1015, 1030);
        check(sched.getSampler().maxFrameMs == 30 && !sched.getSampler().hasValidWorstBreakdown(),
            "cold frame after reset records maxFrameMs without valid breakdown");
        sched.recordFrameEndStamps(1034, 1040); // between=4, fxFlush=6

        // 第 2 帧（慢帧 dt = 200）：
        // between=4 (1034-1030), fxFlush=6 (1040-1034), renderIdle=30 (1070-1040),
        // task=12 (1082-1070), unitsNav=130 (1212-1082), sceneWave=18 (1230-1212)
        // sum = 4 + 6 + 30 + 12 + 130 + 18 = 200 == dt
        sched.evaluateWithStamps(1070, 1082, 1212, 1230);
        var sampler:IntervalSampler = sched.getSampler();
        check(sampler.maxFrameMs == 200 && sampler.longFrames == 1 && sampler.hasValidWorstBreakdown(),
            "worst frame latches valid 6-bucket breakdown and longFrames");
        sched.recordFrameEndStamps(1235, 1241);

        // 第 3 帧（较快帧 dt = 100）：不覆盖最慢帧且 100ms 严格不计入 longFrames (>100)
        sched.evaluateWithStamps(1260, 1270, 1300, 1330);
        check(sampler.maxFrameMs == 200 && sampler.longFrames == 1,
            "100ms frame is not >100 longFrame and does not overwrite worst breakdown");
        sched.recordFrameEndStamps(1332, 1336);

        // 第 4 帧（跨过 500ms 窗口，t3 = 1520，dt = 190 < 200）
        captured.length = 0;
        sched.evaluateWithStamps(1400, 1420, 1490, 1520);
        check(captured.length == 1, "window emits exactly one payload at >=500ms");

        var p:Array = String(captured[0]).split("|");
        check(p.length == 23 && p[4] == "v3", "v3 wire has exactly 23 fields with p[4]==v3");
        check(p[5] == "4" && p[6] == "520" && p[7] == "2" && p[8] == "200",
            "v3 preserves frames=4 durationMs=520 longFrames=2 maxFrameMs=200");
        check(p[15] == "4201" && p[16] == "1520",
            "v3 carries as2CurrentFrame=4201 and as2TimerMs=1520");
        check(p[17] == "12" && p[18] == "130" && p[19] == "18"
                && p[20] == "4" && p[21] == "6" && p[22] == "30",
            "v3 buckets match exact task/unitsNav/sceneWave/between/fxFlush/renderIdle");
        var sum1:Number = Number(p[17]) + Number(p[18]) + Number(p[19])
            + Number(p[20]) + Number(p[21]) + Number(p[22]);
        check(sum1 === Number(p[8]), "v3 6-bucket sum equals maxFrameMs exactly");

        // 500ms 正常滚动后 (preserveFrameChain=true)，同帧 frameEnd 衔接下一窗口首帧
        sched.recordFrameEndStamps(1523, 1529); // between=3, fxFlush=6
        timerHost.当前帧数 = 4202;
        sched.evaluateWithStamps(1550, 1560, 1600, 1620); // renderIdle=21, task=10, unitsNav=40, sceneWave=20, dt=100
        check(sampler.hasValidWorstBreakdown() && sampler.maxFrameMs == 100,
            "normal 500ms rollover preserves frame chain for very first frame of next window");
        check(sampler.worstTaskMs == 10 && sampler.worstUnitsNavMs == 40 && sampler.worstSceneWaveMs == 20
                && sampler.worstBetweenMs == 3 && sampler.worstFxFlushMs == 6 && sampler.worstRenderIdleMs == 21,
            "post-rollover first frame has exact telescoping buckets summing to 100");
        sched.recordFrameEndStamps(1622, 1625);

        // 完成第 2 窗口（t3 = 2020，dt = 400 为新最慢帧）
        captured.length = 0;
        timerHost.当前帧数 = 4203;
        sched.evaluateWithStamps(1725, 1750, 1950, 2020);
        var p2:Array = String(captured[0]).split("|");
        var sum2:Number = Number(p2[17]) + Number(p2[18]) + Number(p2[19])
            + Number(p2[20]) + Number(p2[21]) + Number(p2[22]);
        check(p2.length == 23 && p2[4] == "v3" && p2[8] == "400" && sum2 === 400 && p2[15] == "4203",
            "second window emits valid v3 with exact sum=400 and incremented as2CurrentFrame");
    }

    private static function testEpochResetAndIncompleteChainFallback(captured:Array):Void {
        captured.length = 0;
        var timerHost:Object = {当前帧数:5000};
        var rootObj:Object = {_quality:"MEDIUM", 暂停:false, 帧计时器:timerHost};
        var sched:PerformanceScheduler = makeScheduler(rootObj, timerHost);
        sched.onTransportConnected();
        sched.enableTelemetryV3();

        // 场景 A: 切场/epoch 重置后紧接着的 frameEnd 不能伪造完整链，首个不完整窗口必须回退 v2
        sched.onSceneChanged();
        sched.getSampler().resetInterval(2000, 0, false);
        sched.recordFrameEndStamps(2005, 2010); // _hasPrevT3=false，必须被拒绝
        captured.length = 0;
        sched.evaluateWithStamps(2020, 2030, 2040, 2510); // dt=510，窗口即刻完成但无有效拆解
        check(captured.length == 1, "incomplete reset window still emits a sample");
        var pA:Array = String(captured[0]).split("|");
        check(pA.length == 15 && pA[4] == "v2",
            "incomplete post-reset window cleanly falls back to 15-field v2");

        // 场景 B: 窗口前段有有效拆解 (dt=50)，但后段最慢帧缺失 frameEnd (dt=150) -> 必须清空并回退 v2
        sched.getSampler().resetInterval(3000, 0, true);
        sched.recordFrameEndStamps(3005, 3010);
        sched.evaluateWithStamps(3020, 3030, 3040, 3050); // valid worst dt=50
        check(sched.getSampler().hasValidWorstBreakdown(),
            "earlier valid frame establishes worst breakdown");
        // 故意不调用 recordFrameEndStamps，模拟缺失 frameEnd
        sched.evaluateWithStamps(3100, 3120, 3170, 3200); // dt=150 > 50, invalid chain!
        check(!sched.getSampler().hasValidWorstBreakdown() && sched.getSampler().maxFrameMs == 150,
            "new worst frame without valid chain clears stale worst breakdown");
        sched.recordFrameEndStamps(3205, 3210);
        // 后续慢于 150 的帧使窗口凑满 500ms
        captured.length = 0;
        sched.evaluateWithStamps(3220, 3230, 3260, 3300); // dt=100 < 150
        sched.recordFrameEndStamps(3305, 3310);
        sched.evaluateWithStamps(3320, 3350, 3400, 3420); // dt=120 < 150
        sched.recordFrameEndStamps(3425, 3430);
        sched.evaluateWithStamps(3440, 3460, 3490, 3520); // dt=100 < 150, duration=520 >= 500
        var pB:Array = String(captured[0]).split("|");
        check(pB.length == 15 && pB[4] == "v2" && pB[8] == "150",
            "window whose worst frame lacked frameEnd falls back to v2 without stale sum mismatch");
    }

    private static function testNumericGuardsAndRollback(captured:Array):Void {
        captured.length = 0;
        var timerHost:Object = {当前帧数:undefined};
        var rootObj:Object = {_quality:"MEDIUM", 暂停:false, 帧计时器:timerHost};
        var sched:PerformanceScheduler = makeScheduler(rootObj, timerHost);
        sched.enableTelemetryV3();

        // 非法当前帧数（undefined / NaN / Infinity / 负数）均安全归一为 0
        var badValues:Array = [undefined, null, "abc", Number("bad"), Infinity, -5];
        for (var i:Number = 0; i < badValues.length; i++) {
            timerHost.当前帧数 = badValues[i];
            var baseT:Number = 10000 + i * 1000;
            sched.getSampler().resetInterval(baseT, 0, true);
            sched.recordFrameEndStamps(baseT + 5, baseT + 10);
            captured.length = 0;
            sched.evaluateWithStamps(baseT + 20, baseT + 100, baseT + 300, baseT + 500);
            var parts:Array = String(captured[0]).split("|");
            check(parts.length == 23 && parts[4] == "v3" && parts[15] == "0",
                "invalid as2CurrentFrame case #" + i + " safely guards to 0");
        }

        // 时钟回退 (dt < 0) 重置窗口且不崩溃
        var sampler:IntervalSampler = sched.getSampler();
        sampler.resetInterval(500, 0, true);
        sampler.recordFrameEndStamps(505, 510);
        check(!sampler.observeWithStamps(520, 525, 530, 400) && sampler.sampleFrames == 0
                && !sampler.hasValidWorstBreakdown(),
            "negative dt clock rollback resets sampler and clears chain");

        // NaN 戳不触发 AVM1 NaN>=x 误通过
        sampler.resetInterval(600, 0, true);
        sampler.recordFrameEndStamps(605, 610);
        sampler.observeWithStamps(Number("bad"), 620, 630, 650);
        check(!sampler.hasValidWorstBreakdown(),
            "NaN stamp rejected despite AVM1 NaN>=x quirk");
    }

    private static function testEventBusLifoBypassOrder(captured:Array):Void {
        captured.length = 0;
        var rootObj:Object = {_quality:"MEDIUM", 暂停:false};
        var hostObj:Object = {当前帧数:1};
        var sched:PerformanceScheduler = makeScheduler(rootObj, hostObj);
        var bus:EventBus = EventBus.getInstance();
        var evName:String = "__test_v3_lifo_frameUpdate";
        var order:Array = [];
        var simTime:Number = 1000;

        // 先订阅 L101-style（LIFO 下后执行）
        var subL101:Function = function():Void {
            order.push("L101");
            if (sched.isTelemetryV3Enabled()) {
                sched.evaluateWithStamps(simTime + 10, simTime + 15, simTime + 25, simTime + 35);
            }
        };
        // 后订阅 L893-style（LIFO 下先执行）
        var subL893:Function = function():Void {
            order.push("L893");
            if (!sched.isTelemetryV3Enabled()) {
                sched.evaluate(simTime + 5);
            }
        };

        bus.subscribe(evName, subL101, null);
        bus.subscribe(evName, subL893, null);
        try {
            // v2 模式下仅 L893 采样
            sched.getSampler().resetInterval(1000, 0, false);
            bus.publish0(evName);
            check(order.join(",") == "L893,L101" && sched.getSampler().sampleFrames == 1,
                "v2 LIFO executes L893 first and samples once in L893");

            // v3 模式下 L893 旁路，仅 L101 采样一次
            order.length = 0;
            sched.enableTelemetryV3();
            sched.getSampler().resetInterval(1000, 0, true);
            sched.recordFrameEndStamps(1002, 1005);
            bus.publish0(evName);
            check(order.join(",") == "L893,L101" && sched.getSampler().sampleFrames == 1
                    && sched.getSampler().hasValidWorstBreakdown(),
                "v3 LIFO bypasses L893 evaluate and samples once in L101 with valid breakdown");
        } finally {
            bus.unsubscribe(evName, subL101, null);
            bus.unsubscribe(evName, subL893, null);
        }
    }
}
