import org.flashNight.neur.Navigation.AStarGrid;
import org.flashNight.neur.Navigation.SceneNavigation;

/** 独立 TestLoader suite。真实 hitTest/MC 夹具；不操作玩家档、gameworld 或生产碰撞层。 */
class org.flashNight.neur.Navigation.SceneNavigationTest {
    private static var _passed:Number = 0;
    private static var _failed:Number = 0;
    private static var _probe:Object;

    public static function runAllTests():Void {
        _passed = _failed = 0;
        trace("SceneNavigationTest BEGIN");
        testIncrementalAStar();
        testShortPaths();
        testGridAndAnchors();
        testQueueAndIdentity();
        trace("SceneNavigationTest Tests Passed: " + _passed);
        trace("SceneNavigationTest Tests Failed: " + _failed);
    }

    private static function check(ok:Boolean, label:String):Void {
        if (ok) { _passed++; trace("PASS [NAV516] " + label); }
        else { _failed++; trace("FAIL [NAV516] " + label); }
    }

    private static function testIncrementalAStar():Void {
        var nav:AStarGrid = new AStarGrid(1, 1, false, false);
        nav.beginResize(200, 1); nav.setHeuristic(0);
        var status:Number = 0, loops:Number = 0, used:Number = 0;
        var bounded:Boolean = true;
        while (status === 0 && loops++ < 1000) {
            status = nav.resizeStep(7); used += nav.getLastMaintenance();
            bounded = bounded && nav.getLastMaintenance() < 8;
        }
        check(status === 1 && used === 200 && bounded, "分片初始化恰好200格且每片不超过7格");
        check(nav.findInitBudgeted(0, 0, 199, 0) === 0, "预算寻路启动");
        status = 0; loops = 0; bounded = true;
        while (status === 0 && loops++ < 1000) {
            status = nav.findStep(3); bounded = bounded && nav.getLastMaintenance() < 4;
        }
        check(status === 1 && bounded && nav.getResult().length === 0, "找到终点仍未同步回溯全路径");
        status = 0; loops = 0; bounded = true;
        while (status === 0 && loops++ < 1000) {
            status = nav.buildResultStep(7); bounded = bounded && nav.getLastMaintenance() < 8;
        }
        var result:Array = nav.getResult();
        check(status === 1 && bounded && result.length === 200
            && result[0].x === 0 && result[199].x === 199, "分片回溯与正序路径");
        status = 0; loops = 0; used = 0;
        while (status === 0 && loops++ < 1000) {
            status = nav.prepareSearchStep(5); used += nav.getLastMaintenance();
        }
        check(status === 1 && used === 200, "dirty清理也按预算推进");
        check(nav.find(3, 0, 3, 0).length === 1, "旧同步同点接口仍成立");
        nav.findInit(0, 0, 199, 0); nav.findStep(1); nav.cancelSearch();
        check(!nav.isSearchActive() && nav.findStep(1) === -1, "取消不遗留活跃搜索");
    }

    private static function fixture(width:Number, height:Number):Object {
        var world:MovieClip = _root.createEmptyMovieClip("__nav516World", 31001);
        var layer:MovieClip = _root.createEmptyMovieClip("__nav516Collision", 31002);
        var service:SceneNavigation = SceneNavigation.forWorld(world, layer, 1, 0, 0, width, height);
        return {world:world, layer:layer, service:service, frame:0, requests:[]};
    }

    private static function rectangle(layer:MovieClip, x0:Number, z0:Number, x1:Number, z1:Number):Void {
        layer.beginFill(0x334455, 100);
        layer.moveTo(x0, z0); layer.lineTo(x1, z0); layer.lineTo(x1, z1);
        layer.lineTo(x0, z1); layer.lineTo(x0, z0); layer.endFill();
    }

    private static function request(f:Object, sx:Number, sz:Number, gx:Number, gz:Number):Object {
        var owner:Object = {__navigationGeneration:1};
        var req:Object = f.service.request(owner, 1, sx, sz, gx, gz, 2, 1);
        f.requests[f.requests.length] = req;
        return req;
    }

    private static function runUntil(f:Object, req:Object, maximum:Number):Void {
        var loops:Number = 0;
        var bounded:Boolean = true;
        while (req.status === "waiting" && loops++ < maximum) {
            f.service.pump(f.frame++, false, 1);
            bounded = bounded && f.service.lastWorkUsed < SceneNavigation.WORK_PER_FRAME + 1;
        }
        check(req.status !== "waiting" && bounded, "请求有限完成且每帧工作量守界");
    }

    private static function dispose(f:Object):Void {
        var i:Number = 0;
        while (i < f.requests.length) f.service.cancel(f.requests[i++]);
        f.layer.removeMovieClip(); f.world.removeMovieClip();
    }

    private static function testShortPaths():Void {
        var f:Object = fixture(300, 180);
        var req:Object = request(f, 20, 20, 240, 130);
        runUntil(f, req, 30);
        check(req.status === "ready" && req.reason === "short_path" && f.service.gridBuilds === 0,
            "空场短路径不建网格");
        check(req.path[req.path.length - 1].x === 240 && req.path[req.path.length - 1].y === 130,
            "短路径终点保持实际目标");
        check(f.service.request(req.owner, 1, 20, 20, 240, 130, 2, 1) === req, "重复请求不重排");
        dispose(f);

        f = fixture(100, 100); rectangle(f.layer, 41, 45, 44, 55);
        req = request(f, 40, 50, 42, 50); runUntil(f, req, 30);
        check(req.status === "invalid" && req.reason === "blocked_endpoint", "短于采样步长也拒绝障碍内终点");
        dispose(f);

        f = fixture(100, 100); rectangle(f.layer, 53, 48, 54, 52);
        req = request(f, 40, 50, 51, 50); runUntil(f, req, 30);
        check(req.status === "ready", "不会采样到终点之外的障碍");
        dispose(f);
    }

    private static function testGridAndAnchors():Void {
        var f:Object = fixture(300, 210);
        rectangle(f.layer, 90, 30, 105, 180);
        rectangle(f.layer, 90, 165, 225, 180);
        rectangle(f.layer, 210, 30, 225, 180);
        rectangle(f.layer, 274, 123, 280, 130);
        var req:Object = request(f, 150, 120, 270, 120);
        runUntil(f, req, 300);
        check(req.status === "ready" && req.reason === "grid_path", "U形障碍使用有界A星绕行");
        check(req.path[req.path.length - 1].x === 270 && req.path[req.path.length - 1].y === 120,
            "目标点清空而格心受阻时经近邻锚点接回实际终点");
        var outside:Boolean = false;
        var i:Number = 0;
        while (i < req.path.length) { if (req.path[i++].y < 30) outside = true; }
        check(outside, "实际规划经过U形开口");
        check(!f.service.isCurrent(req, 1, 2), "未pump也立即拒绝碰撞revision变化后的结果");
        dispose(f);
    }

    private static function testQueueAndIdentity():Void {
        var f:Object = fixture(300, 180);
        var i:Number = 0;
        var req:Object;
        while (i < 65) { req = request(f, 10 + i, 10, 250, 160); i++; }
        check(req.status === "limit" && req.reason === "queue_full" && f.service.peakQueue === 64,
            "第65请求返回queue_full而非无路");
        f.service.pump(10, false, 1);
        var work:Number = f.service.lastWorkUsed;
        f.service.pump(10, false, 1);
        check(f.service.lastWorkUsed === work, "同帧多调用不增加预算");
        f.service.pump(11, true, 1);
        check(f.service.lastWorkUsed === work, "暂停不推进");
        req = f.requests[63]; req.owner.__navigationGeneration = 2;
        var loops:Number = 0;
        while (req.status === "waiting" && loops++ < 200) f.service.pump(12 + loops, false, 1);
        check(req.status === "invalid", "队列中旧意图代际拒绝");
        var oldService:SceneNavigation = f.service;
        f.layer.__navigationCollisionIdentity = {};
        var replacement:SceneNavigation = SceneNavigation.forWorld(f.world, f.layer, 1, 0, 0, 300, 180);
        check(replacement !== oldService && !oldService.isCurrent(f.requests[0], 1, 1),
            "同一MC引用上的普通碰撞身份更换会淘汰旧服务");
        dispose(f);
    }

    /** 可选真实卸载/同名重建探针。模板应等待 NAV516_REBIND_RESULT，不用同步套件回执代签。 */
    public static function runRebindingProbe(completionLine:String):Void {
        var f:Object = fixture(300, 180);
        var req:Object = request(f, 20, 20, 250, 120);
        runUntil(f, req, 30);
        _probe = {fixture:f, request:req, oldLayer:f.layer, oldWorld:f.world,
            phase:0, failed:0, completionLine:completionLine};
        f.layer.removeMovieClip();
        var driver:MovieClip = _root.createEmptyMovieClip("__nav516Probe", 31003);
        driver.onEnterFrame = function():Void {
            org.flashNight.neur.Navigation.SceneNavigationTest.tickRebindingProbe();
        };
    }

    public static function tickRebindingProbe():Void {
        var state:Object = _probe;
        var f:Object = state.fixture;
        var layer:MovieClip;
        var world:MovieClip;
        if (state.phase === 0) {
            layer = _root.createEmptyMovieClip("__nav516Collision", 31002);
            SceneNavigation.forWorld(f.world, layer, 1, 0, 0, 300, 180);
            f.layer = layer; state.phase = 1;
            return;
        }
        if (state.phase === 1) {
            trace("NAV516_COLLISION_ALIAS_OBSERVED=" + (state.oldLayer === f.layer));
            if (f.service.isCurrent(state.request, 1, 1)) state.failed++;
            f.world.removeMovieClip(); state.phase = 2;
            return;
        }
        if (state.phase === 2) {
            world = _root.createEmptyMovieClip("__nav516World", 31001);
            SceneNavigation.forWorld(world, f.layer, 1, 0, 0, 300, 180);
            f.world = world; state.phase = 3;
            return;
        }
        trace("NAV516_WORLD_ALIAS_OBSERVED=" + (state.oldWorld === f.world));
        if (f.service.isCurrent(state.request, 1, 1)) state.failed++;
        trace("NAV516_REBIND_RESULT Passed: " + (2 - state.failed) + " Failed: " + state.failed);
        dispose(f); _probe = null;
        _root.__nav516Probe.removeMovieClip();
        if (state.completionLine != null && state.completionLine.length > 0) trace(state.completionLine);
    }
}
