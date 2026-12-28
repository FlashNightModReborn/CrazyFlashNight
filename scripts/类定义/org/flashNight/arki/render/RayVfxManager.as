import org.flashNight.arki.render.VisualRandom;
import org.flashNight.arki.render.RayVisualBridge;
import org.flashNight.arki.render.Sam4DeathRayVisual;
import org.flashNight.arki.render.LkwdEnergyBeamVisual;
import org.flashNight.arki.bullet.BulletComponent.Config.TeslaRayConfig;
import org.flashNight.arki.spatial.transform.SceneCoordinateManager;
import org.flashNight.arki.render.RayStyleRegistry;

/**
 * RayVfxManager - 射线视觉效果管理器 (路由器)
 *
 * 统一管理所有射线渲染风格，提供：
 * • 风格路由：根据 vfxStyle 分发到对应渲染器
 * • 延迟队列：支持 chainDelay 分帧播放
 * • LOD 管理：根据加权渲染成本自动降级
 * • 对象池：减少 GC 压力
 *
 * 架构图：
 *   spawn() → 延迟队列判断 → createArc() → 活跃列表
 *   update() → 处理延迟队列 → 更新活跃电弧 → LOD 检查
 *
 * 支持的视觉风格：
 * • tesla    - 磁暴风格（高频抖动电弧 + 随机分叉）
 * • prism    - 光棱风格（稳定直束 + 呼吸动画）
 * • spectrum - 光谱风格（彩虹渐变 + 颜色滚动）
 * • wave     - 波能风格（正弦波路径 + 脉冲膨胀）
 *
 * SegmentMeta 结构：
 * {
 *     segmentKind: "main" | "chain" | "fork" | "pierce",
 *     hitIndex: 0,           // 当前是第几个命中 (0-based)
 *     intensity: 1.0,        // 强度因子 (可来自 damageMult)
 *     isHit: true,           // 是否命中目标
 *     parentEndX: 100,       // chain/fork: 上一段终点
 *     parentEndY: 200,
 *     hitPoints: []          // pierce 专用：所有命中点坐标
 * }
 *
 * @author FlashNight
 * @version 1.0
 * @see TeslaRayConfig
 * @see TeslaRenderer
 * @see PrismRenderer
 * @see SpectrumRenderer
 * @see WaveRenderer
 */
class org.flashNight.arki.render.RayVfxManager {
    // 仅离线原版参考/测试显式启用；生产不会自动回退到 Flash renderer。
    public static var referenceRenderingForTests:Boolean = false;

    // ════════════════════════════════════════════════════════════════════════
    // 活跃列表与延迟队列
    // ════════════════════════════════════════════════════════════════════════

    /** 活跃电弧列表 */
    private static var _activeArcs:Array = [];

    /** 延迟队列（chainDelay 分帧播放） */
    private static var _delayedSegments:Array = [];

    /** 喷火视觉通道索引：同一喷口的连续火焰复用一个 arc */
    private static var _flameArcByKey:Object = {};

    /** 电弧绘制容器 */
    private static var _container:MovieClip = null;

    /** 电弧 ID 自增计数器 */
    private static var _arcIdCounter:Number = 0;

    /** 初始化标志 */
    private static var _initialized:Boolean = false;

    // ════════════════════════════════════════════════════════════════════════
    // LOD 状态
    // ════════════════════════════════════════════════════════════════════════

    /** 当前 LOD 等级 (0=高, 1=中, 2=低) */
    private static var _currentLOD:Number = 0;

    /** 当前加权渲染成本 */
    private static var _renderCost:Number = 0;

    // 风格渲染成本权重已迁入 RayStyleRegistry（单一事实来源）

    /** LOD 阈值 */
    private static var LOD_THRESHOLD_MEDIUM:Number = 8;   // cost >= 8 → LOD 1
    private static var LOD_THRESHOLD_LOW:Number = 25;     // cost >= 25 → LOD 2

    /** 喷火视觉复用几何门槛 */
    private static var FLAME_REUSE_DEFAULT_ORIGIN_DIST:Number = 32; // px
    private static var FLAME_REUSE_MIN_DIR_DOT:Number = 0.965925826; // cos(15°)

    // ════════════════════════════════════════════════════════════════════════
    // 对象池
    // ════════════════════════════════════════════════════════════════════════

    /** 路径点对象池 {x, y, t} */
    private static var _ptPool:Array = [];
    private static var _ptIdx:Number = 0;

    /** 路径数组池 */
    private static var _arrPool:Array = [];
    private static var _arrIdx:Number = 0;

    /** 路径描述对象池 {path, isMain, isFork} */
    private static var _pdPool:Array = [];
    private static var _pdIdx:Number = 0;

    /** 池容量上限（超出时在 resetPools 截断，防止爆发场景后内存泄漏） */
    private static var MAX_PT_POOL:Number  = 512;  // 路径点：典型 ~100, 峰值 ~300
    private static var MAX_ARR_POOL:Number = 64;   // 路径数组：典型 ~10, 峰值 ~30
    private static var MAX_PD_POOL:Number  = 64;   // 路径描述：典型 ~10, 峰值 ~30

    // ════════════════════════════════════════════════════════════════════════
    // drawCircle 预计算查表
    // ════════════════════════════════════════════════════════════════════════

    /** 8 段 curveTo 控制点/端点的 cos/sin 预计算表，消除每次 drawCircle 的 32 次 Math.cos/sin */
    private static var _ccCos:Array = null;
    private static var _ccSin:Array = null;
    private static var _ecCos:Array = null;
    private static var _ecSin:Array = null;

    private static function isFiniteNumber(value:Number):Boolean {
        return ((value - value) == 0);
    }

    private static function ensureCircleLUT():Void {
        if (_ccCos != null) return;
        var seg:Number = 0.7853981633974483; // π/4
        var mcos:Function = Math.cos; // H11: 缓存引用
        var msin:Function = Math.sin;
        _ccCos = []; _ccSin = []; _ecCos = []; _ecSin = [];
        for (var i:Number = 0; i < 8; i++) {
            var midA:Number = (i + 0.5) * seg;
            var endA:Number = (i + 1) * seg;
            _ccCos[i] = mcos(midA);  _ccSin[i] = msin(midA);
            _ecCos[i] = mcos(endA);  _ecSin[i] = msin(endA);
        }
    }

    // ════════════════════════════════════════════════════════════════════════
    // 初始化
    // ════════════════════════════════════════════════════════════════════════

    /**
     * 使用指定容器初始化（供测试和外部系统使用）
     *
     * 允许调用方自行指定 VFX 绘制容器，而非依赖 ensureInitialized 的
     * _root.gameworld 查找链。这对以下场景有价值：
     * • 单元测试：在无 gameworld 的 TestLoader 中创建临时 MC
     * • 外部系统：将射线渲染到自定义图层
     *
     * 如果已初始化，先执行 reset() 再重新初始化。
     *
     * @param mc 父级 MovieClip（将在其中创建 rayVfxContainer 子 MC）
     */
    public static function initWithContainer(mc:MovieClip):Void {
        if (_initialized) reset();
        _container = mc.createEmptyMovieClip("rayVfxContainer", mc.getNextHighestDepth());
        _activeArcs = [];
        _delayedSegments = [];
        _flameArcByKey = {};
        _initialized = true;
    }

    /**
     * 确保渲染器已初始化
     */
    private static function ensureInitialized():Void {
        if (_initialized) return;

        var parent:MovieClip = _root.gameworld.效果;
        if (parent == null) parent = _root.gameworld.deadbody;
        if (parent == null) parent = _root.gameworld;

        _container = parent.createEmptyMovieClip("rayVfxContainer", parent.getNextHighestDepth());
        _activeArcs = [];
        _delayedSegments = [];
        _flameArcByKey = {};
        _initialized = true;
    }

    // ════════════════════════════════════════════════════════════════════════
    // 公共 API
    // ════════════════════════════════════════════════════════════════════════

    /**
     * 生成射线视觉效果
     *
     * 【关键】config 应已在 fromXML() 阶段完成预设解析，
     * spawn 时仅读取，不做 for-in 合并（避免高频 spawn 的 GC 开销）。
     *
     * @param startX 起点 X 坐标（游戏世界坐标）
     * @param startY 起点 Y 坐标
     * @param endX   终点 X 坐标
     * @param endY   终点 Y 坐标
     * @param config 射线配置对象 (TeslaRayConfig)
     * @param meta   段上下文 (SegmentMeta)，可为 null 使用默认值
     */
    /** BQP supplies only frozen presentation identity/topology; all hit work has its old owner. */
    public static function spawnForBullet(bullet:Object, startX:Number, startY:Number,
                                          endX:Number, endY:Number,
                                          config:TeslaRayConfig, meta:Object):Void {
        if (org.flashNight.arki.render.WorkerProjectionPolicy.isNone("ray")) return;
        // XL2 alone needs authored gun occlusion. Success consumes only presentation;
        // no capability/space/budget means the visible native prism remains the fallback.
        if (bullet.子弹种类 == "XL2死亡激光射线"
                && Sam4DeathRayVisual.trySpawn(bullet, startX, startY, endX, endY)) return;
        // 激光动力枪能量激光束：蓝色光束 + 蓝色闪电螺旋缠绕；池满/无深度空间时回退原生 prism。
        if (bullet.子弹种类 == "能量激光束"
                && LkwdEnergyBeamVisual.trySpawn(bullet, startX, startY, endX, endY)) return;
        spawn(startX, startY, endX, endY, config, RayVisualBridge.channelMeta(bullet, meta));
    }
    public static function spawn(startX:Number, startY:Number,
                                  endX:Number, endY:Number,
                                  config:TeslaRayConfig, meta:Object):Void {
        if (org.flashNight.arki.render.WorkerProjectionPolicy.isNone("ray")) return;
        if (!isFiniteNumber(startX) || !isFiniteNumber(startY) ||
            !isFiniteNumber(endX) || !isFiniteNumber(endY)) {
            return;
        }

        // 构建默认 meta
        if (meta == null) {
            meta = {
                segmentKind: "main",
                hitIndex: 0,
                intensity: 1.0,
                isHit: true,
                parentEndX: startX,
                parentEndY: startY,
                hitPoints: null
            };
        }

        // Native receives copied metadata before any MC/path allocation or renderer RNG.
        if (!referenceRenderingForTests) {
            if (!RayVisualBridge.trySpawn(startX, startY, endX, endY, config, meta))
                RayVisualBridge.requireNative();
            return;
        }
        ensureInitialized();
        meta = RayVisualBridge.copyMeta(meta, 0, 0);

        // 延迟策略：按 segmentKind 区分
        var delay:Number = computeSegmentDelay(config, meta);

        if (delay > 0) {
            var delayedStyle:String = (config.vfxStyle != null) ? config.vfxStyle : "tesla";
            _delayedSegments.push({
                startX: startX,
                startY: startY,
                endX: endX,
                endY: endY,
                config: config,
                meta: meta,
                styleCost: getStyleCost(delayedStyle),
                delayRemaining: delay
            });
            return;
        }

        if (tryUpdatePersistentFlameArc(startX, startY, endX, endY, config, meta)) {
            return;
        }

        createArc(startX, startY, endX, endY, config, meta);
    }

    /**
     * 计算段的延迟帧数（供 spawn 与测试复用）
     *
     * 规则：
     * - chain: hitIndex * chainDelay（主命中 hitIndex=0 不延迟）
     * - fork:  统一延迟 1 帧（主命中先，折射后）
     * - 其他模式不延迟
     */
    public static function computeSegmentDelay(config:TeslaRayConfig, meta:Object):Number {
        if (meta == null) return 0;

        var chainDelay:Number = cfgNum(config, "chainDelay", 0);
        if (chainDelay <= 0) return 0;

        if (meta.segmentKind == "chain") {
            var hitIndex:Number = (meta.hitIndex != undefined && !isNaN(meta.hitIndex))
                ? Number(meta.hitIndex) : 0;
            if (hitIndex <= 0) return 0;
            return chainDelay * hitIndex;
        }

        if (meta.segmentKind == "fork") {
            // fork 统一延迟 1 帧：所有折射段都在主命中后显示
            return 1;
        }

        return 0;
    }

    /**
     * 每帧更新
     *
     * 处理顺序：
     * 1. 处理延迟队列 (chainDelay 逐段推进)
     * 2. 更新活跃电弧 (age++, 重绘/淡出)
     * 3. LOD 检查 (基于加权成本)
     */
    public static function update():Void {
        if (!_initialized) return;

        // 1. 处理延迟队列
        processDelayedSegments();

        // 2. 更新活跃电弧
        updateActiveArcs();

        // 3. LOD 检查
        updateLOD();
    }

    /**
     * 重置渲染器，清理所有活跃电弧
     */
    public static function reset():Void {
        LkwdEnergyBeamVisual.reset();
        Sam4DeathRayVisual.reset();
        RayVisualBridge.resetScene();
        if (!_initialized) return;

        // 清理活跃电弧
        for (var i:Number = _activeArcs.length - 1; i >= 0; --i) {
            if (_activeArcs[i].mc != null) {
                _activeArcs[i].mc.removeMovieClip();
            }
        }
        _activeArcs = [];
        _delayedSegments = [];
        _flameArcByKey = {};

        // 清理容器
        if (_container != null) {
            _container.removeMovieClip();
            _container = null;
        }

        _initialized = false;
        _currentLOD = 0;
        _renderCost = 0;
    }

    /**
     * 获取当前活跃电弧数量
     */
    public static function getActiveCount():Number {
        return _activeArcs.length;
    }

    /**
     * 获取当前 LOD 等级
     */
    public static function getCurrentLOD():Number {
        return _currentLOD;
    }

    /**
     * 获取当前渲染成本
     */
    public static function getRenderCost():Number {
        return _renderCost;
    }

    /**
     * 获取当前延迟队列长度
     */
    public static function getDelayedCount():Number {
        return _delayedSegments.length;
    }

    // ════════════════════════════════════════════════════════════════════════
    // 内部方法：电弧创建与更新
    // ════════════════════════════════════════════════════════════════════════

    /**
     * 创建电弧对象并立即渲染
     */
    private static function createArc(startX:Number, startY:Number,
                                       endX:Number, endY:Number,
                                       config:TeslaRayConfig, meta:Object):Void {
        // 应用场景坐标偏移
        var offset:Object = SceneCoordinateManager.effectOffset;
        var offsetX:Number = (offset.x != undefined) ? Number(offset.x) : 0;
        var offsetY:Number = (offset.y != undefined) ? Number(offset.y) : 0;
        if (!isFiniteNumber(offsetX)) offsetX = 0;
        if (!isFiniteNumber(offsetY)) offsetY = 0;

        // 获取 vfxStyle
        var vfxStyle:String = (config.vfxStyle != null) ? config.vfxStyle : "tesla";

        var arcId:Number = _arcIdCounter++;
        var arcMc:MovieClip = _container.createEmptyMovieClip("arc_" + arcId, _container.getNextHighestDepth());

        // 普通射线整体加色；喷火束内部自行拆 body/glow 层，父级保持 normal 以保留暗部纹理。
        if (arcMc.blendMode !== undefined) {
            arcMc.blendMode = (vfxStyle == "flame_stream") ? "normal" : "add";
        }

        // 构建电弧数据对象
        var arc:Object = {
            id: arcId,
            mc: arcMc,
            startX: startX + offsetX,
            startY: startY + offsetY,
            endX: endX + offsetX,
            endY: endY + offsetY,
            config: config,
            meta: meta,
            vfxStyle: vfxStyle,
            styleCost: getStyleCost(vfxStyle),
            age: 0,
            phaseAge: 0
        };

        // 对命中点应用相同坐标偏移（与 start/end 保持一致）
        offsetMetaPoints(meta, offsetX, offsetY);

        // 从 config 读取时间参数
        arc.visualDuration = cfgNum(config, "visualDuration", 5);
        arc.fadeDuration = cfgNum(config, "fadeOutDuration", 3);
        arc.totalDuration = arc.visualDuration + arc.fadeDuration;

        // 预缓存 flicker 参数（避免 updateActiveArcs 每帧 cfgNum 函数调用）
        arc.flickerEnabled = (config.flickerEnabled === true);
        if (arc.flickerEnabled) {
            arc.flickerMin = cfgNum(config, "flickerMin", 70);
            arc.flickerRange = cfgNum(config, "flickerMax", 100) - arc.flickerMin;
        }

        // 首帧立即渲染
        renderArc(arc);
        _activeArcs.push(arc);

        if (meta != null && meta.flameVfxKey != undefined && vfxStyle == "flame_stream") {
            var key:String = String(meta.flameVfxKey);
            arc.flameVfxKey = key;
            if (meta.shotSeed != undefined) arc.flameShotSeed = meta.shotSeed;
            if (meta.flameVfxSerial != undefined) {
                var flameSerial:Number = Number(meta.flameVfxSerial);
                if (isFiniteNumber(flameSerial) && flameSerial > 0) arc.flameVfxSerial = flameSerial;
            }
            _flameArcByKey[key] = arc;
        }
    }

    /**
     * 尝试把同一喷口的新喷火帧合并到既有视觉 arc。
     * 伤害结算不走这里；这里只刷新显示对象的几何、meta 和淡出计时。
     */
    private static function tryUpdatePersistentFlameArc(startX:Number, startY:Number,
                                                        endX:Number, endY:Number,
                                                        config:TeslaRayConfig, meta:Object):Boolean {
        if (meta == null || meta.segmentKind != "flame" || meta.flameVfxKey == undefined) return false;

        var vfxStyle:String = (config.vfxStyle != null) ? config.vfxStyle : "tesla";
        if (vfxStyle != "flame_stream") return false;

        var key:String = String(meta.flameVfxKey);
        var arc:Object = _flameArcByKey[key];
        if (arc == null || arc.mc == null) {
            _flameArcByKey[key] = null;
            return false;
        }
        if (arc.vfxStyle != vfxStyle) return false;

        var offset:Object = SceneCoordinateManager.effectOffset;
        var offsetX:Number = (offset.x != undefined) ? Number(offset.x) : 0;
        var offsetY:Number = (offset.y != undefined) ? Number(offset.y) : 0;
        if (!isFiniteNumber(offsetX)) offsetX = 0;
        if (!isFiniteNumber(offsetY)) offsetY = 0;

        var sx:Number = startX + offsetX;
        var sy:Number = startY + offsetY;
        var ex:Number = endX + offsetX;
        var ey:Number = endY + offsetY;

        var ndx:Number = ex - sx;
        var ndy:Number = ey - sy;
        var newLenSq:Number = ndx * ndx + ndy * ndy;
        if (!(newLenSq > 1)) return false;

        var newSerial:Number = 0;
        if (meta.flameVfxSerial != undefined) {
            newSerial = Number(meta.flameVfxSerial);
            if (!isFiniteNumber(newSerial) || !(newSerial > 0)) newSerial = 0;
        }

        var oldSerial:Number = 0;
        if (arc.flameVfxSerial != undefined) {
            oldSerial = Number(arc.flameVfxSerial);
            if (!isFiniteNumber(oldSerial) || !(oldSerial > 0)) oldSerial = 0;
        }

        if (oldSerial > 0 && newSerial > 0 && newSerial < oldSerial) {
            return true;
        }

        var odx:Number = arc.endX - arc.startX;
        var ody:Number = arc.endY - arc.startY;
        var oldLenSq:Number = odx * odx + ody * ody;
        if (!(oldLenSq > 1)) return false;

        var newLen:Number = Math.sqrt(newLenSq);
        var oldLen:Number = Math.sqrt(oldLenSq);
        var dot:Number = (odx * ndx + ody * ndy) / (oldLen * newLen);
        if (dot < FLAME_REUSE_MIN_DIR_DOT) return false;

        var takeoverByNewShot:Boolean = (oldSerial > 0 && newSerial > oldSerial);
        if (!takeoverByNewShot) {
            var osx:Number = sx - arc.startX;
            var osy:Number = sy - arc.startY;
            var maxOriginDist:Number = cfgNum(config, "flameReuseMaxOriginDist", FLAME_REUSE_DEFAULT_ORIGIN_DIST);
            if (!(maxOriginDist > 0)) maxOriginDist = FLAME_REUSE_DEFAULT_ORIGIN_DIST;
            if (osx * osx + osy * osy > maxOriginDist * maxOriginDist) return false;
        }

        // 新发射的短起始长度不应在无新阻挡时截短上一束已经展开的视觉。
        var newTarget:Number = (meta.targetLength != undefined) ? Number(meta.targetLength) : 0;
        var oldTarget:Number = (arc.meta.targetLength != undefined) ? Number(arc.meta.targetLength) : 0;
        if (newLen < oldLen && (!(newTarget > 0) || !(oldTarget > 0) || newTarget >= oldTarget - 1)) {
            ex = sx + ndx / newLen * oldLen;
            ey = sy + ndy / newLen * oldLen;
            meta.visualLengthKept = true;
        }

        offsetMetaPoints(meta, offsetX, offsetY);

        if (arc.flameShotSeed == undefined && meta.shotSeed != undefined) {
            arc.flameShotSeed = meta.shotSeed;
        }
        if (arc.flameShotSeed != undefined) {
            meta.shotSeed = arc.flameShotSeed;
        }
        if (newSerial > 0) {
            arc.flameVfxSerial = newSerial;
        }

        arc.startX = sx;
        arc.startY = sy;
        arc.endX = ex;
        arc.endY = ey;
        arc.config = config;
        arc.meta = meta;
        arc.styleCost = getStyleCost(vfxStyle);
        arc.age = 0;
        arc.visualDuration = cfgNum(config, "visualDuration", 5);
        arc.fadeDuration = cfgNum(config, "fadeOutDuration", 3);
        arc.totalDuration = arc.visualDuration + arc.fadeDuration;

        arc.flickerEnabled = (config.flickerEnabled === true);
        if (arc.flickerEnabled) {
            arc.flickerMin = cfgNum(config, "flickerMin", 70);
            arc.flickerRange = cfgNum(config, "flickerMax", 100) - arc.flickerMin;
        }

        arc.mc._alpha = 100;
        renderArc(arc);
        return true;
    }

    private static function offsetMetaPoints(meta:Object, offsetX:Number, offsetY:Number):Void {
        if (meta == null || (offsetX == 0 && offsetY == 0)) return;
        offsetPointArray(meta.hitPoints, offsetX, offsetY);
        offsetPointArray(meta.damageHitPoints, offsetX, offsetY);
    }

    private static function offsetPointArray(points:Array, offsetX:Number, offsetY:Number):Void {
        if (points == null) return;
        for (var i:Number = points.length - 1; i >= 0; --i) {
            points[i].x += offsetX;
            points[i].y += offsetY;
        }
    }

    /**
     * 处理延迟队列 (swap-delete 避免 O(n) splice)
     */
    private static function processDelayedSegments():Void {
        var len:Number = _delayedSegments.length;
        for (var i:Number = len - 1; i >= 0; i--) {
            var seg:Object = _delayedSegments[i];
            seg.delayRemaining--;

            if (seg.delayRemaining <= 0) {
                createArc(seg.startX, seg.startY, seg.endX, seg.endY, seg.config, seg.meta);
                // swap-delete: O(1) 删除
                var last:Number = _delayedSegments.length - 1;
                if (i < last) {
                    _delayedSegments[i] = _delayedSegments[last];
                }
                _delayedSegments.length = last;
            }
        }
    }

    /**
     * 更新活跃电弧
     */
    private static function updateActiveArcs():Void {
        for (var i:Number = _activeArcs.length - 1; i >= 0; --i) {
            var arc:Object = _activeArcs[i];
            arc.age++;
            if (arc.phaseAge != undefined) arc.phaseAge++;

            if (arc.age <= arc.visualDuration) {
                // 活跃期重绘策略：
                //   LOD < 2: 每帧重绘（支持抖动/动画/随机路径等动态效果）
                //   LOD >= 2: 冻结重绘，首帧已在 createArc 渲染完成，仅做 alpha 控制
                if (_currentLOD < 2) {
                    renderArc(arc);
                }
                // 随机爆闪（使用 createArc 预缓存的参数，零函数调用开销）
                if (arc.flickerEnabled) {
                    arc.mc._alpha = arc.flickerMin + VisualRandom.nextFloat() * arc.flickerRange;
                } else {
                    arc.mc._alpha = 100;
                }
            } else if (arc.age <= arc.totalDuration) {
                // 淡出期：线性递减透明度
                var fadeProgress:Number = (arc.age - arc.visualDuration) / arc.fadeDuration;
                arc.mc._alpha = 100 * (1 - fadeProgress);
            } else {
                // 过期销毁：swap-delete O(1)
                if (arc.flameVfxKey != undefined && _flameArcByKey[arc.flameVfxKey] === arc) {
                    _flameArcByKey[arc.flameVfxKey] = null;
                }
                arc.mc.removeMovieClip();
                var last:Number = _activeArcs.length - 1;
                if (i < last) {
                    _activeArcs[i] = _activeArcs[last];
                }
                _activeArcs.length = last;
            }
        }
    }

    /**
     * 更新 LOD (基于加权成本)
     */
    private static function updateLOD():Void {
        // 计算加权成本 (包含活跃 + 延迟队列)
        // H01: 局部化数组引用，避免循环内静态成员查找
        var arcs:Array = _activeArcs;
        var delayed:Array = _delayedSegments;
        var cost:Number = 0;
        var n:Number = arcs.length;
        var sc:Number;
        var i:Number;
        for (i = 0; i < n; i++) {
            sc = arcs[i].styleCost;
            cost += (sc != undefined) ? sc : 1.0;
        }
        n = delayed.length;
        for (i = 0; i < n; i++) {
            sc = delayed[i].styleCost;
            cost += (sc != undefined) ? sc : 1.0;
        }
        _renderCost = cost;

        // 基于加权成本判定 LOD
        if (cost >= LOD_THRESHOLD_LOW) {
            _currentLOD = 2;
        } else if (cost >= LOD_THRESHOLD_MEDIUM) {
            _currentLOD = 1;
        } else {
            _currentLOD = 0;
        }
    }

    // ════════════════════════════════════════════════════════════════════════
    // 渲染核心：风格路由
    // ════════════════════════════════════════════════════════════════════════

    /**
     * 渲染电弧（通过 RayStyleRegistry 查表路由到对应渲染器）
     */
    private static function renderArc(arc:Object):Void {
        var mc:MovieClip = arc.mc;
        mc.clear();

        // 重置对象池
        resetPools();

        // 通过注册表查表路由（消除 switch/case，新增风格只改 Registry）
        RayStyleRegistry.renderArc(arc.vfxStyle || "tesla", arc, _currentLOD, mc);
    }

    // ════════════════════════════════════════════════════════════════════════
    // 配置读取工具（供渲染器使用，消除样板代码）
    // ════════════════════════════════════════════════════════════════════════

    /**
     * 从 config 读取 Number 字段，null/undefined/NaN/Infinity 返回默认值
     *
     * AS2 中 NaN == NaN 为 true（违反 IEEE 754），不能用 v == v 检测 NaN。
     * 流程：config==null 短路 → == undefined 判空 → Number(v) 转换
     *       → isFiniteNumber() 过滤 NaN/Infinity（利用 (n-n)==0 零代价检测）
     *
     * @param config 配置对象（可为 null）
     * @param field  字段名
     * @param def    默认值
     * @return 有效值或默认值
     */
    public static function cfgNum(config:Object, field:String, def:Number):Number {
        if (config == null) return def;
        var v = config[field];
        if (v == undefined) return def;
        var n:Number = Number(v);
        return isFiniteNumber(n) ? n : def;
    }

    /**
     * 从 config 读取 Array 字段，null 返回默认值
     *
     * @param config 配置对象（可为 null）
     * @param field  字段名
     * @param def    默认数组
     * @return 有效数组或默认值
     */
    public static function cfgArr(config:Object, field:String, def:Array):Array {
        if (config == null) return def;
        var v:Array = config[field];
        return (v != null) ? v : def;
    }

    /**
     * 从 SegmentMeta 读取 intensity，null/undefined/NaN/Infinity 返回 1.0
     *
     * @param meta SegmentMeta 对象（可为 null）
     * @return intensity 值或 1.0
     */
    public static function cfgIntensity(meta:Object):Number {
        if (meta == null) return 1.0;
        var v = meta.intensity;
        if (v == undefined) return 1.0;
        var n:Number = Number(v);
        return isFiniteNumber(n) ? n : 1.0;
    }

    // ════════════════════════════════════════════════════════════════════════
    // 对象池操作（供渲染器使用）
    // ════════════════════════════════════════════════════════════════════════

    /** 重置所有池的使用计数，超容时截断防止内存泄漏 */
    public static function resetPools():Void {
        _ptIdx = 0;
        _arrIdx = 0;
        _pdIdx = 0;
        // 容量限制：array.length 赋值在 AS2 中为 O(1)
        if (_ptPool.length > MAX_PT_POOL)   _ptPool.length = MAX_PT_POOL;
        if (_arrPool.length > MAX_ARR_POOL) _arrPool.length = MAX_ARR_POOL;
        if (_pdPool.length > MAX_PD_POOL)   _pdPool.length = MAX_PD_POOL;
    }

    /** 从池中获取或创建路径点对象 */
    public static function pt(x:Number, y:Number, t:Number):Object {
        var p:Object;
        if (_ptIdx < _ptPool.length) {
            p = _ptPool[_ptIdx];
            p.x = x; p.y = y; p.t = t;
        } else {
            p = {x: x, y: y, t: t};
            _ptPool[_ptIdx] = p;
        }
        _ptIdx++;
        return p;
    }

    /** 从池中获取或创建干净数组 */
    public static function poolArr():Array {
        var a:Array;
        if (_arrIdx < _arrPool.length) {
            a = _arrPool[_arrIdx];
            a.length = 0;
        } else {
            a = [];
            _arrPool[_arrIdx] = a;
        }
        _arrIdx++;
        return a;
    }

    /** 从池中获取或创建路径描述对象 */
    public static function pd(path:Array, isMain:Boolean, isFork:Boolean):Object {
        var d:Object;
        if (_pdIdx < _pdPool.length) {
            d = _pdPool[_pdIdx];
            d.path = path; d.isMain = isMain; d.isFork = isFork;
        } else {
            d = {path: path, isMain: isMain, isFork: isFork};
            _pdPool[_pdIdx] = d;
        }
        _pdIdx++;
        return d;
    }

    /**
     * 绘制折线路径（公共方法，供各渲染器使用）
     */
    public static function drawPath(mc:MovieClip, path:Array,
                                     color:Number, thickness:Number, alpha:Number):Void {
        if (path.length < 2) return;

        mc.lineStyle(thickness, color, alpha, true, "normal", "none", "miter", 3);
        mc.moveTo(path[0].x, path[0].y);

        for (var i:Number = 1; i < path.length; i++) {
            mc.lineTo(path[i].x, path[i].y);
        }
    }

    /**
     * 构建起点到终点的直线路径（供各渲染器复用）
     */
    public static function straightPath(startX:Number, startY:Number, endX:Number, endY:Number):Array {
        var path:Array = poolArr();
        path.push(pt(startX, startY, 0.0));
        path.push(pt(endX, endY, 1.0));
        return path;
    }

    /**
     * 获取风格渲染成本权重（委托给 RayStyleRegistry）
     */
    private static function getStyleCost(style:String):Number {
        return RayStyleRegistry.getStyleCost(style);
    }

    /**
     * 生成正弦波路径（通用方法，供 Wave/Vortex/Plasma 等渲染器复用）
     *
     * 算法：沿射线方向均匀采样，每个采样点叠加正弦波偏移。
     * 两端使用 smoothstep 包络衰减，避免端点突变。
     *
     * @param arc           电弧数据对象 {startX, startY, endX, endY}
     * @param perpX         垂直方向 X 分量（单位向量）
     * @param perpY         垂直方向 Y 分量（单位向量）
     * @param dist          射线总长度
     * @param waveAmp       波形幅度（像素）
     * @param waveLen       波长（像素）
     * @param waveSpeed     波传播速度（波长/帧）
     * @param age           当前帧龄
     * @param phaseOffset   相位偏移（弧度）
     * @param ptsPerWave    每波长采样点数（Wave/Vortex=24, Plasma=12）
     * @param maxSegments   最大分段数上限（Wave/Vortex=250, Plasma=200）
     * @param noiseRatio    高频噪声比率（0=无噪声, >0=叠加 sin 噪声）
     *                      噪声波长 = waveLen * noiseRatio，噪声幅度 = 0.25
     * @return              路径点数组（池化）
     */
    public static function generateSinePath(
        arc:Object, perpX:Number, perpY:Number, dist:Number,
        waveAmp:Number, waveLen:Number, waveSpeed:Number,
        age:Number, phaseOffset:Number,
        ptsPerWave:Number, maxSegments:Number, noiseRatio:Number
    ):Array {
        // H01: 局部化 arc 成员（消除循环内 GetMember 开销 ~150ns/次）
        var sx:Number = arc.startX;
        var sy:Number = arc.startY;
        var ex:Number = arc.endX;
        var ey:Number = arc.endY;
        var dx:Number = ex - sx;
        var dy:Number = ey - sy;

        var points:Array = poolArr();

        if (waveLen < 5) waveLen = 5;
        var segmentCount:Number = Math.ceil(dist / (waveLen / ptsPerWave));
        if (segmentCount < 10) segmentCount = 10;
        if (segmentCount > maxSegments) segmentCount = maxSegments;

        var step:Number = 1.0 / segmentCount;
        var margin:Number = 0.08;
        var marginHigh:Number = 0.92; // 1.0 - margin，预计算避免循环内减法
        var hasNoise:Boolean = (noiseRatio > 0);
        var TWO_PI:Number = 6.283185307179586; // 2π 直接常量，省一次乘法

        // H11: 缓存 Math.sin 引用（265ns→147ns，省 44%/次，循环 250 次累计 ~29μs）
        var msin:Function = Math.sin;

        // 预计算循环不变量
        var distOverWL:Number = dist / waveLen;
        var phaseBase:Number = age * waveSpeed;

        // 噪声预计算（仅 Plasma 使用）
        var noiseDistOverWL:Number;
        var noisePhaseBase:Number;
        if (hasNoise) {
            noiseDistOverWL = dist / (waveLen * noiseRatio);
            noisePhaseBase = phaseBase * 1.5;
        }

        // 起点（跳过循环首迭代的分支判断）
        points[0] = pt(sx, sy, 0.0);

        // 中间点：i=1..segmentCount-1，t 必在 (0,1) 开区间内
        var pIdx:Number = 1;
        for (var i:Number = 1; i < segmentCount; i++) {
            var t:Number = i * step;

            // smoothstep 包络：两端衰减防止端点突变
            var envelope:Number = 1.0;
            if (t < margin) {
                envelope = t / margin;
            } else if (t > marginHigh) {
                envelope = (1.0 - t) / margin;
            }
            envelope = envelope * envelope * (3 - 2 * envelope);

            var phase:Number = (t * distOverWL - phaseBase) * TWO_PI + phaseOffset;
            var wave:Number = msin(phase);

            // 可选高频噪声叠加（Plasma 专用）
            if (hasNoise) {
                wave += msin((t * noiseDistOverWL - noisePhaseBase) * TWO_PI) * 0.25;
            }

            var offset:Number = waveAmp * envelope * wave;
            points[pIdx++] = pt(
                sx + dx * t + perpX * offset,
                sy + dy * t + perpY * offset, t);
        }

        // 终点
        points[pIdx] = pt(ex, ey, 1.0);

        return points;
    }

    /**
     * 绘制平滑填充圆盘
     *
     * v6 重写：用 8 段二次贝塞尔曲线 + beginFill 替代旧的
     * 8 段 lineTo 八边形描边。旧实现在 additive blend 下
     * 会暴露明显的八边形硬边轮廓（"六边形能量盾"伪影）。
     *
     * 新实现：无描边、纯填充、curveTo 曲线 → 视觉上完美平滑的圆。
     * 8 段二次贝塞尔近似圆的最大误差 < 0.06% 半径，肉眼不可见。
     */
    public static function drawCircle(mc:MovieClip, cx:Number, cy:Number,
                                       radius:Number, color:Number, alpha:Number):Void {
        if (!isFiniteNumber(cx) || !isFiniteNumber(cy)) return;
        if (!isFiniteNumber(radius) || !isFiniteNumber(alpha)) return;
        if (!(radius > 0) || !(alpha > 0)) return;

        ensureCircleLUT();

        // 关闭描边（alpha=0 使 hairline 不可见）
        mc.lineStyle(0, 0, 0);
        mc.beginFill(color, alpha);

        // 8 段 curveTo：每段 45°，控制点距圆心 r/cos(π/8)
        // cos/sin 值已预计算到 _ccCos/_ccSin/_ecCos/_ecSin
        var k:Number = radius * 1.0823922002923940; // 1/cos(π/8)

        mc.moveTo(cx + radius, cy);
        for (var i:Number = 0; i < 8; i++) {
            mc.curveTo(
                cx + k * _ccCos[i],      cy + k * _ccSin[i],
                cx + radius * _ecCos[i], cy + radius * _ecSin[i]
            );
        }
        mc.endFill();
    }
}
