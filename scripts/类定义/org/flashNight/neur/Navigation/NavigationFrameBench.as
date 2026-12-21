import org.flashNight.neur.Navigation.SceneNavigation;

/**
 * #516 独立原生规划尾部微测；云端提供夹具，原生执行状态由本轮 runner 回执决定。
 * 真实 onEnterFrame、MovieClip 形状 hitTest、getTimer；不操作 gameworld、玩家或生产碰撞层。
 * pump_ms 只测 SceneNavigation.pump，既不含请求准入/统计，也不是完整游戏 CPU 时间。
 * interval_ms 是相邻真实 onEnterFrame 的墙钟间隔，包含渲染/宿主调度/夹具及可能的 GC。
 * getTimer 仅毫秒分辨率，0ms 不代表零成本；分位数为 nearest-rank，不作亚毫秒推断。
 * result=PASS 只表示请求完成和工作计数门通过；毫秒分位没有预置通过阈值，不代表性能验收。
 * 点/数组计数是逻辑分配次数，不能证明 VM 堆占用或 GC 暂停；所有单位保持静止，仅测规划。
 * 每 case 先用一帧建夹具，随后每帧只 pump 一次。frames 包括建夹具帧，上限 2000。
 * case 转换/统计输出不计入下一个 case 的 interval 样本；建夹具到首个 pump 的真实间隔计入。
 */
class org.flashNight.neur.Navigation.NavigationFrameBench {
    private static var _REQUEST_COUNTS:Array = [1, 4, 12, 24, 48];
    private static var _MAX_CASE_FRAMES:Number = 2000;
    private static var _EXPECTED_WORK:Number = 128;
    private static var _driver:MovieClip;
    private static var _world:MovieClip;
    private static var _layer:MovieClip;
    private static var _service:SceneNavigation;
    private static var _requests:Array;
    private static var _completionLine:String;
    private static var _caseIndex:Number;
    private static var _caseName:String;
    private static var _requested:Number;
    private static var _casesFinished:Number;
    private static var _casesFailed:Number;
    private static var _phase:Number;
    private static var _frames:Number;
    private static var _gameFrame:Number;
    private static var _lastFrameTime:Number;
    private static var _pumpMs:Array;
    private static var _intervalMs:Array;
    private static var _workTotal:Number;
    private static var _workPeak:Number;
    private static var _hitTotal:Number;
    private static var _hitPeak:Number;
    private static var _expandedTotal:Number;
    private static var _expandedPeak:Number;
    private static var _pointTotal:Number;
    private static var _pointPeak:Number;
    private static var _arrayTotal:Number;
    private static var _arrayPeak:Number;
    private static var _budgetFailures:Number;
    private static var _clockFailures:Number;

    public static function run(completionLine:String):Void {
        disposeCase();
        if (_driver != null) _driver.removeMovieClip();
        _completionLine = completionLine;
        _caseIndex = _casesFinished = _casesFailed = 0;
        _phase = 0;
        trace("NavigationFrameBench BEGIN pump_microbenchmark milliseconds nearest_rank NOT_full_game_CPU");
        _driver = _root.createEmptyMovieClip("__nav516BenchDriver", 31013);
        _driver.onEnterFrame = function():Void {
            org.flashNight.neur.Navigation.NavigationFrameBench.tick();
        };
    }

    /** 每次由真实 onEnterFrame 进入；独立逻辑 gameFrame 只随本夹具实际 pump 递增。 */
    public static function tick():Void {
        var now:Number = getTimer();
        if (_phase === 0) {
            beginCase();
            _lastFrameTime = now;
            _phase = 1;
            return;
        }
        var interval:Number = now - _lastFrameTime;
        _lastFrameTime = now;
        _intervalMs[_intervalMs.length] = interval;
        var started:Number = getTimer();
        _service.pump(_gameFrame++, false, 1);
        var elapsed:Number = getTimer() - started;
        _pumpMs[_pumpMs.length] = elapsed;
        _frames++;
        if (interval < 0 || elapsed < 0) _clockFailures++;
        var used:Number = _service.lastWorkUsed;
        var hits:Number = _service.lastHitTests;
        var expanded:Number = _service.lastExpanded;
        var points:Number = _service.lastPointAllocations;
        var arrays:Number = _service.lastPathArrays;
        _workTotal += used; if (used > _workPeak) _workPeak = used;
        _hitTotal += hits; if (hits > _hitPeak) _hitPeak = hits;
        _expandedTotal += expanded; if (expanded > _expandedPeak) _expandedPeak = expanded;
        _pointTotal += points; if (points > _pointPeak) _pointPeak = points;
        _arrayTotal += arrays; if (arrays > _arrayPeak) _arrayPeak = arrays;
        if (!(used >= 0 && used <= _EXPECTED_WORK) || hits > used || expanded > used) _budgetFailures++;
        var i:Number = 0, pending:Number = 0, ready:Number = 0, failed:Number = 0;
        var req:Object;
        while (i < _requests.length) {
            req = _requests[i++];
            if (req.status === "waiting") pending++;
            else if (req.status === "ready") ready++;
            else failed++;
        }
        if (pending === 0 || _frames >= _MAX_CASE_FRAMES) {
            finishCase(ready, failed, pending > 0);
        }
    }

    private static function beginCase():Void {
        _requested = _REQUEST_COUNTS[_caseIndex % 5];
        var zigzag:Boolean = _caseIndex >= 5;
        _caseName = (zigzag ? "zigzag_" : "open_") + _requested;
        _world = _root.createEmptyMovieClip("__nav516BenchWorld", 31011);
        _layer = _root.createEmptyMovieClip("__nav516BenchCollision", 31012);
        if (zigzag) {
            rectangle(120, 0, 135, 240);
            rectangle(255, 60, 270, 300);
        }
        _service = SceneNavigation.forWorld(_world, _layer, 1, 0, 0, 450, 300);
        _requests = [];
        _pumpMs = []; _intervalMs = [];
        _frames = 1; _gameFrame = 0;
        _workTotal = _workPeak = _hitTotal = _hitPeak = 0;
        _expandedTotal = _expandedPeak = _pointTotal = _pointPeak = 0;
        _arrayTotal = _arrayPeak = _budgetFailures = _clockFailures = 0;
        if (SceneNavigation.WORK_PER_FRAME !== _EXPECTED_WORK) _budgetFailures++;
        var i:Number = 0, owner:Object;
        while (i < _requested) {
            owner = {__navigationGeneration:1};
            _requests[i] = _service.request(owner, 1, 30, 30 + i, 400, 200, 2, 1);
            i++;
        }
    }

    private static function rectangle(x0:Number, z0:Number, x1:Number, z1:Number):Void {
        _layer.beginFill(0x334455, 100);
        _layer.moveTo(x0, z0); _layer.lineTo(x1, z0); _layer.lineTo(x1, z1);
        _layer.lineTo(x0, z1); _layer.lineTo(x0, z0); _layer.endFill();
    }

    /** 输入已按数字升序排序；nearest-rank 对小样本明确保留最大尾部样本。 */
    private static function percentile(sorted:Array, fraction:Number):Number {
        if (sorted.length === 0) return -1;
        return sorted[Math.ceil(sorted.length * fraction) - 1];
    }

    private static function finishCase(ready:Number, failed:Number, timedOut:Boolean):Void {
        var ok:Boolean = !timedOut && ready === _requested && failed === 0
            && _budgetFailures === 0 && _clockFailures === 0;
        _casesFinished++;
        if (!ok) _casesFailed++;
        _pumpMs.sort(Array.NUMERIC);
        _intervalMs.sort(Array.NUMERIC);
        // 每 case 恰好一行固定键名，供 runner 原样留存，不预填或替原生实验签 PASS。
        trace("NAV516_PERF case=" + _caseName
            + " requests=" + _requested + " result=" + (ok ? "PASS" : "FAIL")
            + " frames=" + _frames + " pump_frames=" + _pumpMs.length
            + " pump_ms_p50=" + percentile(_pumpMs, 0.50)
            + " pump_ms_p95=" + percentile(_pumpMs, 0.95)
            + " pump_ms_p99=" + percentile(_pumpMs, 0.99)
            + " pump_ms_max=" + percentile(_pumpMs, 1)
            + " interval_samples=" + _intervalMs.length
            + " interval_ms_p50=" + percentile(_intervalMs, 0.50)
            + " interval_ms_p95=" + percentile(_intervalMs, 0.95)
            + " interval_ms_p99=" + percentile(_intervalMs, 0.99)
            + " interval_ms_max=" + percentile(_intervalMs, 1)
            + " work_total=" + _workTotal + " work_peak=" + _workPeak
            + " hit_total=" + _hitTotal + " hit_peak=" + _hitPeak
            + " expanded_total=" + _expandedTotal + " expanded_peak=" + _expandedPeak
            + " point_alloc_total=" + _pointTotal + " point_alloc_peak=" + _pointPeak
            + " path_array_total=" + _arrayTotal + " path_array_peak=" + _arrayPeak
            + " grid_builds=" + _service.gridBuilds + " peak_queue=" + _service.peakQueue
            + " max_wait_frames=" + _service.maxWaitFrames
            + " ready=" + ready + " terminal_failures=" + failed
            + " timeout=" + (timedOut ? 1 : 0)
            + " budget_failures=" + _budgetFailures + " clock_failures=" + _clockFailures);
        disposeCase();
        _caseIndex++;
        if (_caseIndex < 10) { _phase = 0; return; }
        _driver.removeMovieClip(); _driver = null;
        _pumpMs = _intervalMs = null;
        trace("NavigationFrameBench Cases: " + _casesFinished);
        trace("NavigationFrameBench Failed: " + _casesFailed);
        if (_completionLine != null && _completionLine.length > 0) trace(_completionLine);
        _completionLine = null;
    }

    private static function disposeCase():Void {
        if (_service != null && _requests != null) {
            var i:Number = 0;
            while (i < _requests.length) _service.cancel(_requests[i++]);
        }
        _requests = null; _service = null;
        if (_layer != null) _layer.removeMovieClip();
        if (_world != null) _world.removeMovieClip();
        _layer = _world = null;
    }
}
