import org.flashNight.gesh.object.ObjectUtil;
import org.flashNight.neur.Event.LifecycleEventDispatcher;
import org.flashNight.gesh.depth.DepthManager;
import org.flashNight.gesh.depth.WorldDepthSpace;
import flash.display.BitmapData;
import flash.geom.Point;

import org.flashNight.arki.scene.SharedScenePlacement;
import org.flashNight.arki.scene.SceneInteractionManager;
import org.flashNight.arki.scene.SceneCollisionManager;
import org.flashNight.arki.unit.UnitComponent.Initializer.ElementComponent.BoxInteractionArbiter;
import org.flashNight.arki.item.LootContainerService;

/**
SceneManager.as
——————————————————————————————————————————
*/
class org.flashNight.arki.scene.SceneManager {
    public static var instance:SceneManager; // 单例引用

    public var gameworld:MovieClip; // 当前gameworld
    private var cleanupWorldIdentity:Object;
    private var depthSpace:WorldDepthSpace;
    private var depthManager:DepthManager;
    private var loadReceipts:Object;
    private var retiringWorlds:Array;
    private var retiringWorldCursor:Number = 0;
    public var cleanupBlockedReason:String;
    private var active:Boolean; // 控制更新函数是否执行
    
    /**
     * 单例获取：返回全局唯一实例
     */
    public static function getInstance():SceneManager {
        return instance || (instance = new SceneManager());
    }
    
    // ————————————————————————
    // 构造函数（私有）
    // ————————————————————————
    private function SceneManager() {
        gameworld = null;
    }

    /*
     * 对新附加的gameworld进行初始化，并附加必要组件。
     */
    public function initGameWorld(_gw:MovieClip):Void {
        var worldIdentity:Object = org.flashNight.arki.scene.StageReturnFlow.worldIdentity(_gw);
        if (worldIdentity === cleanupWorldIdentity && depthSpace !== undefined && depthSpace.isOpen()
                && _gw.__worldDepthSpace === depthSpace && DepthManager.instance === depthManager) return;
        gameworld = _gw;
        org.flashNight.neur.Server.Issue205SourceProbe.attached(_gw);
        cleanupWorldIdentity = worldIdentity;
        cleanupBlockedReason = "";
        org.flashNight.arki.item.MapChestStashService.beginWorld(gameworld);

        pinAuthoredLayers(gameworld);
        ensureParentLayer("地图", WorldDepthSpace.MAP_DEPTH);
        ensureParentLayer("子弹区域", WorldDepthSpace.BULLET_DEPTH);
        ensureParentLayer("效果", WorldDepthSpace.EFFECT_DEPTH);
        gameworld.dispatcher = new LifecycleEventDispatcher(gameworld);
        depthSpace = new WorldDepthSpace(gameworld);
        depthManager = new DepthManager(gameworld, WorldDepthSpace.WORLD_LOW, WorldDepthSpace.WORLD_HIGH,
            WorldDepthSpace.WORLD_CAPACITY, depthSpace);
        DepthManager.instance = depthManager;
        loadReceipts = {};
        loadReceipts.__proto__ = null;
        gameworld.getNextHighestDepth = createReservationHook(depthSpace);
        var lo:Number = _root.Ymin;
        var hi:Number = _root.Ymax;
        if (!depthManager.calibrate(isNaN(lo) ? 0 : lo, isNaN(hi) ? 1200 : hi)) {
            publishSceneLifecycleDiagnostic("depth_calibration_fallback", lo + ".." + hi);
            depthManager.calibrate(0, 1200);
        }
        _global.ASSetPropFlags(gameworld, ["效果", "子弹区域", "地图", "dispatcher", "getNextHighestDepth"], 1, 0);
        for (var key:String in gameworld) {
            var child:MovieClip = gameworld[key];
            if (child._parent !== gameworld) continue;
            var declared:Object = child.__worldDepthDeclaration;
            if (child.__dmOwner.intent !== undefined) refreshDepth(child);
            else if (declared !== undefined) declareDepth(child, declared.policy, declared.offset, declared.priority, false);
        }
        SceneInteractionManager.getInstance().init();
        SceneCollisionManager.getInstance().init();
        _root.帧计时器.eventBus.publish("SceneChanged");
        active = true;
    }

    private function ensureParentLayer(name:String, depth:Number):Void {
        var child:MovieClip = gameworld[name];
        var occupied:MovieClip = gameworld.getInstanceAtDepth(depth);
        if (occupied != undefined && occupied !== child) throw new Error("Occupied world parent layer: " + name);
        if (child == undefined) gameworld.createEmptyMovieClip(name, depth);
        else if (child.getDepth() !== depth) MovieClip.prototype.swapDepths.call(child, depth);
    }

    private function createReservationHook(space:WorldDepthSpace):Function {
        return function():Number { return space.reserveAnonymous(); };
    }

    public function calibrateDepth(lo:Number, hi:Number):Boolean {
        var ok:Boolean = depthManager.calibrate(lo, hi);
        if (!ok) publishSceneLifecycleDiagnostic("depth_calibration_rejected", lo + ".." + hi);
        return ok;
    }

    /**
     * 把 authored 实例 背景 / deadbody 钉到 gameworld 最底两层。
     * 背景严格最底、deadbody 次底，消除对 FLA 摆层规范的依赖。
     *
     * 主路径：以「其余子级最小深度 minOther」与 -2 的较小值为锚点 anchor，
     *         把 deadbody / 背景 重定位到 anchor-1 / anchor-2（在所有内容之下
     *         且空闲，纯重定位、零位移）。锚点封顶到 -2 是为了让 deadbody/背景
     *         同时低于本方法返回后 createEmptyMovieClip 创建的 地图(-2)/
     *         子弹区域(-1) 两个保留层，避免与之深度撞槽。
     * 降级：无其它子级或底部已贴时间轴下限(-16384)时，直接钉到 -16384/-16383
     *       两槽（最底两层，排序必然正确；占用者经 swapDepths 互换自然上移）。
     * 调用时机有两条硬约束，缺一不可：
     *   1) 必须在创建 地图/子弹区域 等运行时层之前——确保 minOther 只统计
     *      FLA authored 子级，不被运行时层干扰。
     *   2) 必须在 DepthManager 创建之前——DM 会劫持子级的 swapDepths 并
     *      重定向到 updateDepth（把入参当 Y 坐标）；若反序调用，本方法的
     *      swapDepths(anchor-1) 会被当成 Y 坐标而非深度，钉定彻底失效。
     */
    private function pinAuthoredLayers(gw:MovieClip):Void {
        var deadbody:MovieClip = gw.deadbody;
        if (deadbody == undefined) return;
        var bg:MovieClip = gw.背景; // 部分无背景室内图为 undefined

        var TIMELINE_FLOOR:Number = -16384;

        // 求其余子级（排除 背景/deadbody 自身）的最小深度
        var minOther:Number = Number.MAX_VALUE;
        var child:MovieClip;
        var d:Number;
        for (var nm in gw) {
            child = gw[nm];
            if (child == deadbody || child == bg) continue;
            if (child._parent !== gw || child.getDepth == undefined) continue;
            d = child.getDepth();
            if (!isNaN(d) && d < minOther) minOther = d;
        }

        // 锚点封顶到 -2：保证 deadbody/背景 同时低于其它 authored 子级，
        // 与本方法返回后创建的 地图(-2)/子弹区域(-1) 保留层。
        // minOther==MAX_VALUE 时 anchor 取 -2，但下方条件不会走主路径。
        var anchor:Number = (minOther < -2) ? minOther : -2;

        if (minOther != Number.MAX_VALUE && (anchor - 2) >= TIMELINE_FLOOR) {
            // 主路径：anchor-1 / anchor-2 在所有内容之下且空闲，纯重定位、零位移
            deadbody.swapDepths(anchor - 1);
            if (bg != undefined) bg.swapDepths(anchor - 2);
        } else {
            // 降级：无其它子级，或底部已贴时间轴下限、无连续空位。
            // 钉到深度下限两槽——-16384/-16383 即最底两层，排序必然正确。
            if (bg != undefined) {
                bg.swapDepths(TIMELINE_FLOOR);
                deadbody.swapDepths(TIMELINE_FLOOR + 1);
            } else {
                deadbody.swapDepths(TIMELINE_FLOOR);
            }
        }
    }



    /*
     * 每帧执行的更新函数
     */
    public function update():Void{
        if (retiringWorlds !== undefined) finishRetiringWorlds();
        if (_root.cheatFlags.retainedForegroundCache === true || org.flashNight.arki.scene.StaticForegroundCache.hasWork)
            org.flashNight.arki.scene.StaticForegroundCache.update();
        if(!this.active) return;
        
        depthManager.maintain(WorldDepthSpace.serviceFrame());
        SceneCollisionManager.instance.update();
    }

    private function finishRetiringWorlds():Void {
        var budget:Number = Math.min(retiringWorlds.length, 8);
        while (budget-- > 0) {
            if (retiringWorldCursor >= retiringWorlds.length) retiringWorldCursor = 0;
            var retiring:DepthManager = retiringWorlds[retiringWorldCursor];
            if (retiring.finishTeardown()) {
                var last = retiringWorlds.pop();
                if (last !== retiring) retiringWorlds[retiringWorldCursor] = last;
            } else {
                retiringWorldCursor++;
            }
        }
        if (retiringWorlds.length === 0) retiringWorlds = undefined;
    }




    /*
     * 移除gameworld及其组件
     */
    public function preflightCleanup():Boolean {
        if (gameworld == null) return true;
        return SharedScenePlacement.preflightDetach(gameworld,cleanupWorldIdentity)
            && org.flashNight.arki.camera.HorizontalScroller.canReleaseScene(gameworld,cleanupWorldIdentity);
    }
    public function removeGameWorld(cleanupTicket:Object):Boolean{
        cleanupBlockedReason = "";
        // transient loot 必须先于 target/dispatcher 销毁进入 EXPIRED，并释放 recovery 强引用。
        // pending journal / mandatory effect / transport handoff 尚未收敛时必须保持整个
        // gameworld 存活，让 socket/query 与下一帧重试仍有机会完成权威事务。
        var lootExpiry:Object = LootContainerService.expireScene("scene_cleanup");
        if (lootExpiry == null || lootExpiry.success !== true) {
            cleanupBlockedReason = "loot_pending";
            if (gameworld != null
                    && gameworld.__sceneCleanupBlockedReported !== true) {
                gameworld.__sceneCleanupBlockedReported = true;
                publishSceneLifecycleDiagnostic("cleanup_blocked",
                    lootExpiry == null ? "null"
                        : String(lootExpiry.error || lootExpiry.reason
                            || lootExpiry.state || "unknown"));
            }
            return false;
        }

        if (!preflightCleanup()) {
            cleanupBlockedReason = "placement_invariant";
            publishSceneLifecycleDiagnostic(cleanupBlockedReason,SharedScenePlacement.lastError);
            return false;
        }
        // Loot 与 placement 预检通过后，第一项不可逆 teardown 之前读取最终 HP/MP。
        var resourceTicket:Object=org.flashNight.arki.scene.PlayerSceneLifecycle.captureCleanup(
            cleanupTicket,gameworld,org.flashNight.arki.scene.StageManager.instance.currentStage);
        if(resourceTicket===false) {
            cleanupBlockedReason=org.flashNight.arki.scene.PlayerSceneLifecycle.cleanupFailureReason();
            publishSceneLifecycleDiagnostic(cleanupBlockedReason,
                org.flashNight.arki.scene.PlayerSceneLifecycle.cleanupFailureDetail());
            return false;
        }
        var growthProof:Object=org.flashNight.arki.scene.PlayerSceneLifecycle.captureGrowthCleanup(cleanupTicket);
        if (growthProof === false) {
            org.flashNight.arki.scene.PlayerSceneLifecycle.abortCleanup(resourceTicket);
            cleanupBlockedReason="growth_inputs_pending";
            return false;
        }
        try {
        var releasedIdentity:Object = cleanupWorldIdentity;
        var scope:Object = org.flashNight.arki.camera.HorizontalScroller.sceneScope(gameworld,releasedIdentity);
        if (gameworld != null && (!SharedScenePlacement.returnSlot(gameworld,releasedIdentity)
                || !org.flashNight.arki.camera.HorizontalScroller.releaseScene(gameworld,releasedIdentity,scope))) {
            cleanupBlockedReason = "placement_invariant";
            org.flashNight.arki.scene.PlayerSceneLifecycle.abortCleanup(resourceTicket);
            return false;
        }

        // 先停止帧更新，再在 gameworld/area 仍存活时清理碰撞层与 MC 引用。
        // 即使 gameworld 已为 null，也要收敛可能遗留的管理器状态。
        this.active = false;
        org.flashNight.arki.scene.StageManager.instance.cancelWorldEntryAnimation(cleanupWorldIdentity);
        org.flashNight.arki.scene.StaticForegroundCache.endWorld(cleanupWorldIdentity);
        org.flashNight.arki.scene.WaveSpawnLedger.retireWorld(gameworld);
        if (SceneCollisionManager.instance) {
            SceneCollisionManager.instance.dispose();
        }

        // 幂等检查
        if (gameworld == null) {
            return true;
        }

        if (gameworld.__sceneCleanupBlockedReported === true) {
            publishSceneLifecycleDiagnostic("cleanup_resumed", "ok");
        }

        var retiringDepth:DepthManager = depthManager;
        if (retiringDepth !== undefined) {
            publishSceneLifecycleDiagnostic("depth_summary",
                "peak=" + retiringDepth.peakRegistered + ",degraded=" + retiringDepth.peakDegraded
                + ",degrades=" + retiringDepth.capacityDegradeCount + ",sweeps=" + retiringDepth.sweepCount
                + ",removed=" + retiringDepth.sweptDeadCount + ",calibrationFailures=" + retiringDepth.calibrationFailureCount
                + ",invalid=" + retiringDepth.invalidPlacementCount);
            for (var depthKey:String in loadReceipts) cancelLoad(loadReceipts[depthKey].owner);
            retiringDepth.beginTeardown();
        }
        BoxInteractionArbiter.cleanup(gameworld);
        if (gameworld === _root.gameworld && SceneInteractionManager.instance != null)
            SceneInteractionManager.instance.dispose();

        // 手动退出可能跳过 clearStage。只撤下本世界的定位，旧 W隐藏 仍服务兼容端。
        if (org.flashNight.arki.scene.StageManager.instance.gameworld === gameworld) {
            org.flashNight.arki.scene.StageRunSession.leaveStageLocation();
        }
        var sm:Object = _root.server;
        if (sm != null && sm.isSocketConnected) {
            sm.sendSocketMessage("W隐藏");
        }

        // 销毁事件分发器
        if (gameworld.dispatcher != null) {
            gameworld.dispatcher.destroy();
            gameworld.dispatcher = null;
        }

        // Capture happens before teardown. Retire any still-live weapon
        // textures even when nested MovieClip.onUnload is never delivered.
        var artPool:Object=gameworld.__gunArtPool;
        if (artPool!=null && typeof artPool.retire=="function") {
            artPool.retire(artPool);
            if (gameworld.__gunArtPool===artPool) delete gameworld.__gunArtPool;
        }
        // 释放BitmapData资源
        if (gameworld.deadbody != null && gameworld.deadbody.layers != null) {
            if (gameworld.deadbody.layers[0] != null) {
                gameworld.deadbody.layers[0].dispose();
            }
            if (gameworld.deadbody.layers[1] != null) {
                gameworld.deadbody.layers[1].dispose();
            }
            if (gameworld.deadbody.layers[2] != null) {
                gameworld.deadbody.layers[2].dispose();
            }
            gameworld.deadbody.layers = null;
        }

        if (gameworld.__sharedScenePlacementLease == undefined)
            gameworld.swapDepths(_root.getNextHighestDepth());
        // The resource snapshot is already captured. Retire the old stat binding
        // before unload or the next scene can ask for a projection with no hero.
        org.flashNight.arki.unit.PlayerStatRefreshCoordinator.detachSceneBinding(releasedIdentity);
        org.flashNight.neur.Server.Issue205SourceProbe.disposing();
        if (retiringDepth === undefined) {
            gameworld.removeMovieClip();
        } else {
            if (!retiringDepth.removeWorldContainer()) throw new Error("Cannot verify the retiring world display slot");
            if (!retiringDepth.finishTeardown()) {
                if (retiringWorlds === undefined) retiringWorlds = [];
                retiringWorlds.push(retiringDepth);
            }
        }
        SharedScenePlacement.detached(gameworld,releasedIdentity);
        if (DepthManager.instance === retiringDepth) DepthManager.instance = null;
        depthManager = undefined;
        depthSpace = undefined;
        loadReceipts = undefined;
        gameworld = null;
        cleanupWorldIdentity = undefined;
        if (org.flashNight.arki.scene.PlayerSceneLifecycle.commitCleanup(resourceTicket)) {
            org.flashNight.arki.scene.PlayerSceneLifecycle.commitGrowthCleanup(growthProof);
        }
        return true;
        } catch(resourceTeardownError) {
            org.flashNight.arki.scene.PlayerSceneLifecycle.abortCleanup(resourceTicket);
            throw resourceTeardownError;
        }
    }

    /**
     * 场景切换阻塞属于跨帧故障，release Flash 的 trace 不可见。这里只在每个
     * gameworld 首次阻塞及随后恢复时各发布一次，避免重试热路径刷屏。
     */
    private function publishSceneLifecycleDiagnostic(
            code:String, detail:String):Void {
        var logger:Object = _root.服务器;
        if (logger == undefined
                || typeof logger.发布服务器消息 != "function") return;
        logger.发布服务器消息("[SceneLifecycle] " + code
            + " detail=" + detail);
    }

    /**
     * 完整清理方法（幂等）
     * 用于游戏重启时的彻底清理
     */
    public function dispose():Boolean {
        return removeGameWorld();
    }

    /**
     * 重置单例状态（用于游戏重启后重新初始化）
     */
    public function reset():Boolean {
        return dispose();
    }


    public function addBodyLayers(w:Number ,h:Number):Void{
        var deadbody = gameworld.deadbody;
        if(deadbody.layers != null) return;
        // 位图层尺寸钳制：下限保最小可用；上限是防御性护栏，不是设计天花板。
        // 旧值 2880x1024 是 Flash 8 时代 BitmapData 上限的遗留常量，已实测推翻——
        // 本运行时(FP11.2 projector) AVM1 BitmapData 无 2880/8191/16M 硬墙，
        // 真实约束是内存（实测档案见 scripts/优化随笔/AS2-BitmapData-尺寸上限实测.md）。
        // 8192x4096 仅用于挡住 XML 异常尺寸值，正常手作地图远小于此。
        if (isNaN(w)) w = 1024;
        if (isNaN(h)) h = 512;
        var originX:Number = 0;
        var originY:Number = 0;
        var right:Number = w;
        var bottom:Number = h;
        if (!isNaN(_root.Xmin) && _root.Xmin < originX) originX = _root.Xmin;
        if (!isNaN(_root.Ymin) && _root.Ymin < originY) originY = _root.Ymin;
        if (!isNaN(_root.Xmax) && _root.Xmax > right) right = _root.Xmax;
        if (!isNaN(_root.Ymax) && _root.Ymax > bottom) bottom = _root.Ymax;

        w = Math.ceil(right - originX);
        h = Math.ceil(bottom - originY);
        if(w < 1024) w = 1024;
        else if(w >= 8192) w = 8192;
        if(h < 512) h = 512;
        else if(h >= 4096) h = 4096;

        deadbody.layerOriginX = originX;
        deadbody.layerOriginY = originY;
        deadbody._x = originX;
        deadbody._y = originY;
        deadbody.layers = new Array(3);
        deadbody.layers[0] = new BitmapData(w, h, true, 13421772);
        deadbody.layers[1] = null; // 从未被使用的deadbody1不添加
        deadbody.layers[2] = new BitmapData(w, h, true, 13421772);
        // layers BD 的像素 (0,0) 对应 gameworld(layerOriginX, layerOriginY)。
        // deadbody 自身移动到该世界坐标，因此无需额外 wrapper MC；所有直接写 BD
        // 的调用方必须写入 world - layerOrigin 后的像素坐标。
        deadbody.attachBitmap(deadbody.layers[0], 0);
        deadbody.attachBitmap(deadbody.layers[2], 2);

        _global.ASSetPropFlags(deadbody, ["layers", "layerOriginX", "layerOriginY"], 1, false);

        // 将 'deadbody' 设置为不可枚举
        _global.ASSetPropFlags(gameworld, ["deadbody"], 1, false);
    }

    /**
     * 扩展 deadbody 位图画布，支持背景或玩法边界落在负坐标。
     * 只扩不缩；重建 BitmapData 时按新旧 layerOrigin 偏移复制旧像素。
     */
    public function ensureBodyLayerBounds(originX:Number, originY:Number, right:Number, bottom:Number):Void {
        var deadbody:MovieClip = gameworld.deadbody;
        if (deadbody == null || deadbody.layers == null || deadbody.layers[0] == null) return;

        var oldOriginX:Number = isNaN(deadbody.layerOriginX) ? 0 : deadbody.layerOriginX;
        var oldOriginY:Number = isNaN(deadbody.layerOriginY) ? 0 : deadbody.layerOriginY;
        if (isNaN(originX) || originX > oldOriginX) originX = oldOriginX;
        if (isNaN(originY) || originY > oldOriginY) originY = oldOriginY;

        var currentRight:Number = oldOriginX + deadbody.layers[0].width;
        var currentBottom:Number = oldOriginY + deadbody.layers[0].height;
        if (isNaN(right) || right < currentRight) right = currentRight;
        if (isNaN(bottom) || bottom < currentBottom) bottom = currentBottom;

        var newW:Number = Math.ceil(right - originX);
        var newH:Number = Math.ceil(bottom - originY);
        if (newW < 1024) newW = 1024;
        else if (newW >= 8192) newW = 8192;
        if (newH < 512) newH = 512;
        else if (newH >= 4096) newH = 4096;

        if (originX == oldOriginX && originY == oldOriginY &&
            newW == deadbody.layers[0].width && newH == deadbody.layers[0].height) {
            return;
        }

        deadbody.layers[0] = resizeBodyBitmap(deadbody.layers[0], newW, newH, oldOriginX, oldOriginY, originX, originY);
        if (deadbody.layers[2] != null) {
            deadbody.layers[2] = resizeBodyBitmap(deadbody.layers[2], newW, newH, oldOriginX, oldOriginY, originX, originY);
        }

        deadbody.layerOriginX = originX;
        deadbody.layerOriginY = originY;
        deadbody._x = originX;
        deadbody._y = originY;
        deadbody.attachBitmap(deadbody.layers[0], 0);
        if (deadbody.layers[2] != null) deadbody.attachBitmap(deadbody.layers[2], 2);
        _global.ASSetPropFlags(deadbody, ["layers", "layerOriginX", "layerOriginY"], 1, false);
    }

    private function resizeBodyBitmap(oldBD:BitmapData, newW:Number, newH:Number,
                                      oldOriginX:Number, oldOriginY:Number,
                                      newOriginX:Number, newOriginY:Number):BitmapData {
        var newBD:BitmapData = new BitmapData(newW, newH, true, 13421772);
        if (oldBD != null) {
            newBD.copyPixels(
                oldBD,
                oldBD.rectangle,
                new Point(oldOriginX - newOriginX, oldOriginY - newOriginY),
                null,
                null,
                true
            );
            oldBD.dispose();
        }
        return newBD;
    }


    public function placeStageInstances(environment:Object, instanceInfo:Array, spawnPointInfo:Array,
            spawnPoints:Array, lightInfo:Array, sceneKey:String):Array {
        var names:Array = [];
        var instName;
        // 放置环境地图元件
        if(environment.背景元素){
            for(var i = 0; i < environment.背景元素.length; i++){
                names.push(instName = environment.背景元素[i].name ? environment.背景元素[i].name : "bgInstance" + i);
                addInstance(environment.背景元素[i], instName);
            }
        }
        // 放置关卡地图元件
        for (var i = 0; i < instanceInfo.length; i++) {
            names.push(instName = "stageInstance" + i);
            addInstance(instanceInfo[i], instName);
        }

        // 放置出生点，初始化各个刷怪点的总个数和场上人数
        org.flashNight.arki.render.SceneLightBridge.configure(environment.场景灯, lightInfo, sceneKey,
            environment.基地供电项目 === "基地供电与照明");
        for (var i = 0; i < spawnPointInfo.length; i++) {
            var spinfo = spawnPointInfo[i];
            names.push(instName = "door" + i);
            var sp = spawnPoints[i] = addInstance(spinfo, instName);
            if (sp === undefined) {
                publishSceneLifecycleDiagnostic("spawn_placement_failed", instName);
                return undefined;
            }
            sp.僵尸型敌人总个数 = 0;
            sp.僵尸型敌人场上实际人数 = 0;
            sp.友军场上实际人数 = 0;
            if(spinfo.Identifier){
                sp.Identifier = spinfo.Identifier;
                if(!isNaN(spinfo.Offset)) sp.Offset = spinfo.Offset;
            }
            sp.QuantityMax = spinfo.QuantityMax;
            sp.NoCount = spinfo.NoCount === true ? true : false;
            sp.Hide = spinfo.Hide === true ? true : false;
            if(spinfo.BiasX > 0 && spinfo.BiasY > 0){
                sp.BiasX = spinfo.BiasX;
                sp.BiasY = spinfo.BiasY;
            }
        }
        return names;
    }

    public function addInstance(info:Object, name:String):MovieClip {
        if (!depthSpace.isOpen() || gameworld[name]._parent === gameworld) return undefined;
        var parameters:Object = {};
        if (info.Parameters !== undefined) {
            var source = org.flashNight.gesh.object.PersistedSnapshot.clone(info.Parameters);
            ObjectUtil.cloneParameters(parameters, source);
        }
        for (var key:String in parameters) {
            if (key.indexOf("__dm") === 0 || key.indexOf("__worldDepth") === 0
                    || key === "_name" || key === "swapDepths") delete parameters[key];
        }
        var intent:Object = {ready: false, priority: 0};
        var fixedDepth:Number = info.Depth === undefined ? undefined : Number(info.Depth);
        if (fixedDepth !== undefined) {
            intent.policy = depthSpace.fixedBand(fixedDepth);
            if (intent.policy === undefined || (info.DepthPolicy !== undefined && info.DepthPolicy !== intent.policy)) {
                depthManager.invalidPlacementCount++;
                return undefined;
            }
            intent.fixedDepth = fixedDepth;
        } else if (info.DepthPolicy !== undefined) {
            intent.policy = info.DepthPolicy;
            if (!validPolicy(intent.policy)) {
                depthManager.invalidPlacementCount++;
                return undefined;
            }
        }
        if (intent.policy !== undefined) intent.priority = 2;
        if (info.SortY !== undefined) intent.anchor = Number(info.SortY);
        if (info.SortYOffset !== undefined) intent.instanceOffset = Number(info.SortYOffset);
        var x:Number = instanceCoordinate(parameters._x, info.x);
        var y:Number = instanceCoordinate(parameters._y, info.y);
        var owner:Object = depthSpace.newOwner();
        owner.intent = intent;
        var place:Number = depthSpace.reserve("creation", owner);
        if (place === undefined) {
            depthManager.invalidPlacementCount++;
            return undefined;
        }
        var inst:MovieClip;
        if (info.url == undefined && info.Identifier != undefined) {
            var initial:Object = {};
            if (info.InitializeParametersBeforeAttach === true) ObjectUtil.cloneParameters(initial, parameters);
            initial._x = x;
            initial._y = y;
            initial.__dmOwner = owner;
            inst = gameworld.attachMovie(info.Identifier, name, place, initial);
        } else {
            inst = gameworld.createEmptyMovieClip(name, place);
        }
        if (!depthSpace.claim(inst, place, owner)) {
            depthSpace.release(place, owner);
            return undefined;
        }
        ObjectUtil.cloneParameters(inst, parameters);
        inst._x = x;
        inst._y = y;
        if (info.url != undefined) {
            startWorldLoad(inst, owner, info.url, info.LightKey, parameters, x, y, false, undefined);
        } else {
            intent.ready = true;
            if (!finalizeDepth(inst, owner)) {
                destroyWorldClip(inst, owner);
                return undefined;
            }
            org.flashNight.arki.render.SceneLightBridge.track(inst, info.LightKey);
        }
        return inst;
    }

    private function instanceCoordinate(parameter, configured):Number {
        var value:Number = Number(parameter !== undefined ? parameter : configured);
        return isFinite(value) ? value : 0;
    }

    private function validPolicy(policy:String):Boolean {
        return policy === "WorldY" || policy === "Ground" || policy === "Background" || policy === "Foreground";
    }

    private function ownerForDeclaration(mc:MovieClip):Object {
        if (mc._name === undefined || mc._parent === undefined
                || (_root.gameworld !== undefined && mc._parent !== _root.gameworld)) return undefined;
        if (depthSpace.contains(mc)) {
            var pending:Object = loadReceipts[mc.getDepth()];
            if (pending !== undefined && depthSpace.claim(mc, pending.depth, pending.owner)) return pending.owner;
            return depthSpace.ownerFor(mc);
        }
        var owner:Object = mc.__dmOwner;
        if (owner === undefined) {
            owner = {};
            mc.__dmOwner = owner;
            _global.ASSetPropFlags(mc, "__dmOwner", 1, 0);
        }
        return owner.space === undefined ? owner : undefined;
    }

    public function declareDepth(mc:MovieClip, policy:String, offset:Number, priority:Number, legacyY:Boolean):Void {
        if (!validPolicy(policy)) return;
        var owner:Object = ownerForDeclaration(mc);
        if (owner === undefined || owner.mode === "retiring") return;
        var intent:Object = owner.intent;
        if (intent === undefined) owner.intent = intent = {ready: true, priority: 0};
        if (priority === undefined) priority = 1;
        if (priority >= intent.priority) {
            intent.policy = policy;
            intent.offset = offset;
            intent.priority = priority;
        }
        if (legacyY) intent.legacyY = true;
        if (depthSpace.contains(mc) && intent.ready) finalizeDepth(mc, owner);
    }

    public function refreshDepth(mc:MovieClip):Void {
        var owner:Object = ownerForDeclaration(mc);
        if (owner !== undefined && owner.intent.ready && depthSpace.contains(mc)) finalizeDepth(mc, owner);
    }

    private function finalizeDepth(mc:MovieClip, owner:Object):Boolean {
        var intent:Object = owner.intent;
        if (!intent.ready || owner.mode === "retiring") return false;
        var declared:Object = mc.__worldDepthDeclaration;
        if (declared.priority > intent.priority && validPolicy(declared.policy)) {
            intent.priority = declared.priority;
            intent.policy = declared.policy;
            intent.offset = declared.offset;
        }
        var policy:String = intent.policy === undefined ? "WorldY" : intent.policy;
        if (policy !== "WorldY") {
            var placed:Boolean = depthManager.placeFixed(mc, owner, policy, intent.fixedDepth);
            if (placed) org.flashNight.arki.scene.StaticForegroundCache.offerAuthored(gameworld, cleanupWorldIdentity, mc, owner, policy);
            return placed;
        }
        var sortY:Number;
        var presentation:Object = mc.__cf6TraversalDepthOwner;
        if (presentation !== undefined && mc.__cf6TraversalOwner === presentation && isFinite(presentation.sortY))
            sortY = presentation.sortY;
        else if (isFinite(intent.anchor)) sortY = intent.anchor;
        else if (isFinite(intent.instanceOffset)) sortY = mc._y + intent.instanceOffset;
        else if (isFinite(intent.offset)) sortY = mc._y + intent.offset;
        else sortY = isFinite(mc.Z轴坐标) ? mc.Z轴坐标 : mc._y;
        owner.policy = "WorldY";
        if (!depthManager.updateDepth(mc, sortY)) return false;
        return !intent.legacyY || depthManager.installHijack(mc);
    }

    public function renameWorldClip(mc:MovieClip, name:String):MovieClip {
        var parent:MovieClip = mc._parent;
        if (!parent || parent !== _root.gameworld || name === undefined || name.length === 0) return undefined;
        if (mc._name === name) return mc;
        var owner:Object = ownerForDeclaration(mc);
        if (owner === undefined) return undefined;
        if (depthSpace.contains(mc)) {
            if (!depthManager.renameMovieClip(mc, name, owner)) return undefined;
        } else {
            if (parent[name] !== undefined) return undefined;
            for (var key:String in parent) {
                var child:MovieClip = parent[key];
                if (child !== mc && child._parent === parent && child._name === name) return undefined;
            }
            mc._name = name;
            owner.name = name;
        }
        return parent[name];
    }

    public function ownsWorldClip(mc:MovieClip):Boolean {
        return depthSpace !== undefined && depthSpace.contains(mc);
    }

    public function captureWorldClip(mc:MovieClip):Object {
        return ownsWorldClip(mc) ? ownerForDeclaration(mc) : undefined;
    }

    public function unregisterDepth(mc:MovieClip, expectedOwner:Object):Boolean {
        return depthManager !== undefined && depthManager.removeMovieClip(mc, expectedOwner);
    }

    public function destroyWorldClip(mc:MovieClip, expectedOwner:Object):Boolean {
        if (expectedOwner === undefined || !depthSpace.contains(mc) || mc.__dmOwner !== expectedOwner) return false;
        cancelLoad(expectedOwner);
        if (mc.getDepth() < 0) {
            var place:Number = depthSpace.reserve("creation", expectedOwner);
            if (place === undefined) return false;
            if (!depthSpace.claim(mc, place, expectedOwner)) {
                depthSpace.release(place, expectedOwner);
                return false;
            }
        }
        return depthManager.destroyMovieClip(mc, expectedOwner);
    }

    /**
     * The existing BaseSiege retry path uses the same load receipt. It can keep
     * the shell on failure and reuse its creation lease in a later attempt.
     */
    public function awaitWorldLoad(mc:MovieClip, sortY:Number, onComplete:Function):Boolean {
        var owner:Object = captureWorldClip(mc);
        var ticket:Object = owner.loading;
        if (ticket === undefined || loadReceipts[ticket.depth] !== ticket) return false;
        owner.intent.anchor = sortY;
        ticket.keepOnFailure = true;
        ticket.onComplete = onComplete;
        return true;
    }

    public function reloadWorldClip(mc:MovieClip, url:String, sortY:Number, onComplete:Function):Boolean {
        var owner:Object = ownerForDeclaration(mc);
        if (owner === undefined || !depthSpace.contains(mc) || owner.mode === "retiring") return false;
        cancelLoad(owner);
        var mode:String = depthManager.getMode(mc);
        if ((mode === "managed" || mode === "degraded") && !depthManager.removeMovieClip(mc, owner)) return false;
        if (!depthSpace.owns(mc, owner, owner.depth)) {
            var place:Number = depthSpace.reserve("creation", owner);
            if (place === undefined) return false;
            if (!depthSpace.claim(mc, place, owner)) {
                depthSpace.release(place, owner);
                return false;
            }
        }
        if (owner.intent === undefined) owner.intent = {};
        owner.intent.ready = false;
        owner.intent.anchor = sortY;
        startWorldLoad(mc, owner, url, undefined, {}, mc._x, mc._y, true, onComplete);
        return true;
    }

    private function startWorldLoad(mc:MovieClip, owner:Object, url:String, key:String,
            parameters:Object, x:Number, y:Number, keepOnFailure:Boolean, onComplete:Function):Void {
        if (owner.loadVisible === undefined) owner.loadVisible = mc._visible;
        var ticket:Object = {manager: this, world: cleanupWorldIdentity, space: depthSpace, owner: owner,
            depth: owner.depth, x: x, y: y, sx: mc._xscale, sy: mc._yscale,
            visible: owner.loadVisible, parameters: parameters, keepOnFailure: keepOnFailure, onComplete: onComplete};
        loadReceipts[ticket.depth] = ticket;
        owner.loading = ticket;
        mc._visible = false;
        ticket.cancel = org.flashNight.arki.render.SceneLightBridge.loadSource(mc, url, key,
            SceneManager.completeWorldLoad, ticket);
    }

    private function cancelLoad(owner:Object):Void {
        var ticket:Object = owner.loading;
        if (ticket === undefined) return;
        if (loadReceipts[ticket.depth] === ticket) delete loadReceipts[ticket.depth];
        delete owner.loading;
        ticket.cancel();
    }

    private static function completeWorldLoad(mc:MovieClip, ticket:Object, ok:Boolean, detail:String):Void {
        ticket.manager.finishWorldLoad(mc, ticket, ok, detail);
    }

    private function finishWorldLoad(mc:MovieClip, ticket:Object, ok:Boolean, detail:String):Void {
        var owner:Object = ticket.owner;
        if (ticket.world !== cleanupWorldIdentity || gameworld.__stageReturnWorldIdentity !== ticket.world
                || ticket.space !== depthSpace || loadReceipts[ticket.depth] !== ticket || owner.loading !== ticket
                || !depthSpace.isAt(mc, ticket.depth) || !depthSpace.claim(mc, ticket.depth, owner)) return;
        delete loadReceipts[ticket.depth];
        delete owner.loading;
        if (ok) {
            ObjectUtil.cloneParameters(mc, ticket.parameters);
            mc._x = ticket.x;
            mc._y = ticket.y;
            mc._xscale = ticket.sx;
            mc._yscale = ticket.sy;
            owner.intent.ready = true;
            ok = finalizeDepth(mc, owner);
            if (ok) {
                mc._visible = ticket.visible;
                delete owner.loadVisible;
            } else detail = "depth_finalize";
        }
        if (!ok && !ticket.keepOnFailure) destroyWorldClip(mc, owner);
        if (ticket.onComplete !== undefined) ticket.onComplete(mc, ok, detail);
    }

}
