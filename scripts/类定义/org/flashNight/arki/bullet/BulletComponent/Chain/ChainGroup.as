import org.flashNight.arki.bullet.BulletComponent.Chain.ShotgunPattern;
import org.flashNight.naki.DataStructures.Dictionary;

// ChainGroup —— 联弹组状态对象（P5 class 化）
//
// 取代帧脚本中的 {} 字面量组对象：非 dynamic 类，全部字段静态声明，
// 经 ChainGroup 类型引用的字段名拼写错误在编译期即报错——这是 class 化的主要目的
// （AVM1 运行时类实例与普通对象同为哈希访问，性能中性；类型注解运行时擦除）。
// 新增字段必须在此声明（sealed 契约）。
//
// 生命周期：每次射击创建一发联弹时 new 一次（约 30 次/秒量级，非每帧路径，
// 按 S02 不池化）；构造函数引用全部参数（DF2 快速路径）。
class org.flashNight.arki.bullet.BulletComponent.Chain.ChainGroup {

    // ---------- 结构/标识 ----------
    // ⚠ tick 的分支判别依据（对象化联弹 = true）。勿改回判 area == null：
    // 悬挂 MC 引用与 null 的 loose equality 在 AVM1 中无可靠语义
    public var isObject:Boolean;
    // MC 壳模式的碰撞代理子剪辑；对象化联弹恒为 null
    public var area:MovieClip;
    // 宿主子弹：MC 壳模式为 MovieClip，对象化模式为纯对象——保持无类型
    public var bullet;
    // 单元体数据对象列表（元素为 ChainUnitData）
    public var 单元体列表:Array;
    public var shotgun:ShotgunPattern;
    public var halfPierce:org.flashNight.arki.bullet.BulletComponent.Chain.HalfPierceBudget;
    // 枪式横向穿刺改用布尔路由统一接入 7/18 覆盖率惩罚；特殊横向弹型仍保留各自计数账本。
    public var pierceRemaining:Object;
    public var horizontalPierce:Boolean;
    public var shotCoverage:org.flashNight.arki.bullet.BulletComponent.Chain.HorizontalShotCoverage;
    // 每帧模拟函数（ChainUnitManager.tick 以 f(group) 形态调用，不依赖 this）
    public var update:Function;
    // 渲染函数引用（联弹系统.渲染组；落组避免每帧链式查找）
    public var render:Function;
    // removeGroup 幂等标记
    public var __removed:Boolean;
    // 首批枪式联弹单元体在生成时选定的显示端；碰撞/衰减仍由本组维护。
    // 新组协议只在出生时选定；与旧逐 MC 采样所有权分开。
    public var nativeGroupOwned:Boolean;
    // none retains exactly the live simulation ledger; full keeps legacy event order.
    public var nativeProjectionNone:Boolean;
    public var nativeDenseIndex:Number;
    public var nativeStarved:Boolean;
    public var nativeGroupId:Number;
    public var nativeStyle:Number;
    public var nativeReserved:Number;
    public var nativeNextUnit:Number;
    public var nativeStep:Number;
    public var nativeAdvance:Number;
    public var nativeAdvanceX:Boolean;
    // 聚合不改变任何运动公式：非边界单元按恒增量段懒算，事件才物化。
    public var aggregate:Boolean;
    public var aggregateRuns:Array;
    public var aggregateSorted:Array;
    public var aggregateMin:org.flashNight.arki.bullet.BulletComponent.Chain.ChainUnitData;
    public var aggregateMax:org.flashNight.arki.bullet.BulletComponent.Chain.ChainUnitData;
    public var aggregateSafe:Number;
    public var aggregateAdvance:Number;
    public var aggregateVisits:Number;

    // ---------- 渲染矩阵/显示状态缓存（渲染组维护，碰撞器数据路径复用） ----------
    // 显示状态版本（差量下发 scale/alpha/visible 用）；⚠ 必须初始化为数值 0：
    // undefined++ 得 NaN，而异变量 NaN != NaN 恒 true，差量机制会静默退化为每帧全写
    public var rVer:Number;
    public var rRot:Number;
    public var rXs:Number;
    public var rYs:Number;
    public var rA:Number;
    public var rV:Boolean;
    // 子弹旋转的未缩放三角函数（PolygonCollider OBB 轴展开复用）
    public var rcos:Number;
    public var rsin:Number;
    // 子弹仿射矩阵（含缩放；AABBCollider 复合 zone 仿射复用）
    public var ma:Number;
    public var mb:Number;
    public var mc2:Number;
    public var md:Number;
    // 镜像/负缩放标记（渲染走矩阵复合求显示角的兜底分支）
    public var rMir:Boolean;

    // ---------- 本地碰撞盒（area 矩形等价语义；对象化联弹由碰撞器直接读取） ----------
    public var 盒x:Number;
    public var 盒y:Number;
    public var 盒宽:Number;
    public var 盒高:Number;
    // 联弹area 固有 25×25 形状之半（多边形路径用，不随实例缩放）
    public var 盒固有半宽:Number;
    public var 盒固有半高:Number;
    // 盒尺寸下限（基准 * -2 预计算，更新热路径免每帧乘算）
    public var 最小盒高:Number;
    public var 最小盒宽:Number;

    // ---------- 通用运动 ----------
    public var 运动方向系数:Number;
    public var 余弦值:Number;
    public var 子弹种类:String;
    public var y_基准:Number;
    public var x_基准:Number;

    // ---------- 横向（霰弹齐射） ----------
    public var 衰竭计数器:Number;

    // ---------- 纵向（机枪扫射，逐帧补弹） ----------
    public var count:Number;
    public var 原始坐标x:Number;
    public var 原始坐标y:Number;
    // #489 仅对象化的纵向机枪。父弹是补弹/退场锚点，命中取实际代理所在的射线位置。
    public var verticalGun:Boolean;
    public var axialAdvance:Number;
    public var depthSlope:Number;
    public var depthStop:Number;
    // #525 低枪口俯射在首步内与地面相交的位置。仅该点之后有可命中弹道。
    public var gunEntry:Number;
    private var checkedTravel:Number;
    private var blockedTravel:Number;

    public function bindVerticalGun():Void {
        var b:Object = bullet;
        var vx:Number = b.速度X, vy:Number = b.速度Y;
        // 与 LinearBulletMovement 的显式速度一致。方向分量和 ZY比例 都允许为零。
        var explicit:Boolean = typeof vx == "number" && typeof vy == "number"
            && isFinite(vx) && isFinite(vy) && (vx != 0 || vy != 0);
        if (explicit) {
            b._rotation = (Math.atan2(vy, vx) * 180 / Math.PI + 360) % 360;
            b.xmov = vx;
            b.ymov = vy;
        } else {
            vx = b.xmov;
            vy = b.ymov;
        }
        verticalGun = true;
        checkedTravel = 0;
        blockedTravel = Infinity;
        gunEntry = 0;
        axialAdvance = vy == 0 ? Math.abs(vx) : Math.sqrt(vx * vx + vy * vy);
        depthSlope = 0;
        if (!explicit || !(axialAdvance > 0)) return;
        var aim:Object = b.__tacticalDepth;
        if (aim != null && aim.frames > 0 && isFinite(aim.step)) {
            depthStop = aim.frames * axialAdvance;
            depthSlope = aim.step / axialAdvance;
            if (aim.birthContact===true && aim.automatic && !aim.ground && b.shootY<=b.shootZ) {
                // 行程 0 会命中 checkedTravel 的快径，先守住真实枪口的实体与地图边界。
                var layer:MovieClip=_root.collisionLayer;
                if (b.shootX<_root.Xmin || b.shootX>_root.Xmax || b.shootZ<_root.Ymin || b.shootZ>_root.Ymax
                        || layer==null || typeof layer.hitTest!="function" || layer.hitTest(b.shootX,b.shootZ,true)) {
                    blockedTravel=-Infinity;
                } else {
                    update=_root.联弹系统.纵向枪口首帧;
                }
            }
            // 身体 Z 固定，长枪枪口的屏幕投影可能低于脚底。保留真实枪口、原 X/Z
            // 和射程。只裁掉首步内不在地面之上的区段，不抬 Z，也不延长射线。
            if (aim.scopeGun && aim.automatic && vy > 0 && aim.frames >= 1 && b.shootY > b.shootZ) {
                var below:Number = b.shootY - b.shootZ;
                var rise:Number = aim.step - vy;
                if (rise > below) {
                    var t:Number = below / rise;
                    var map:MovieClip = _root.collisionLayer;
                    // 起点、交点也查实体。其余沿程采样仍从原枪口按 12px 推进。
                    if (map.hitTest(b.shootX,b.shootZ,true)
                            || map.hitTest(b.shootX+t*vx,b.shootZ+t*aim.step,true)) {
                        blockedTravel = -Infinity;
                    } else {
                        gunEntry = t * axialAdvance;
                    }
                }
            }
        } else if (isFinite(b.ZY比例)) {
            depthStop = Infinity;
            depthSlope = vy * b.ZY比例 / axialAdvance;
        }
    }

    // 投到枪管轴上，避免把散射的垂直偏移再次放大为纵深。
    // 多边形仍取原25×25代理中心；平射普通弹用长盒与目标相交处。
    public function gunContactZ(b:Object, along:Number):Number {
        var travel:Number = (b._x - 原始坐标x) * rcos + (b._y - 原始坐标y) * rsin + along;
        if (travel < 0) travel = 0;
        if (travel > depthStop) travel = depthStop;
        return b.shootZ + travel * depthSlope;
    }

    public function resetGunPath(b:Object, speed:Number):Void {
        depthSlope = 0;
        gunEntry = 0;
        axialAdvance = speed;
        运动方向系数 = b.xmov < 0 ? -1 : 1;
        原始坐标x = b._x;
        原始坐标y = b._y;
        checkedTravel = 0;
        blockedTravel = Infinity;
    }

    // 同一弹组沿枪管只向前补查地图，空场不扫描。命中点不可越过已知障碍或射程；
    // 不把扫掠包络当作受击范围，也不因为前端被挡就删除墙前尚可接触的部分。
    public function gunReachable(b:Object, point:Object):Boolean {
        #include "../macros/STATE_LONG_RANGE.as"
        var distance:Number = (point.x - 原始坐标x) * rcos + (point.y - 原始坐标y) * rsin;
        if (distance >= blockedTravel || (gunEntry > 0 && distance <= gunEntry)) return false;
        if (!(b.stateFlags & STATE_LONG_RANGE)) {
            var limit:Number = org.flashNight.arki.bullet.BulletComponent.Lifecycle.ChainObjectLifecycle.BASIC_RANGE;
            if (Math.abs(point.x - b.shootX) > limit || Math.abs(point.y - b.shootY) > limit) return false;
        }
        if (distance <= checkedTravel) return true;
        var map:MovieClip = _root.collisionLayer;
        var step:Number = checkedTravel;
        var z:Number = depthSlope == 0 ? b.Z轴坐标 : b.shootZ;
        // 地图以 X/Z 采样。12px 为半穿刺续段现有 24px 采样间距的一半。
        while (step < distance) {
            step += 12;
            if (step > distance) step = distance;
            if (depthSlope != 0) z = b.shootZ + (step < depthStop ? step : depthStop) * depthSlope;
            if ((原始坐标y + step * rsin > z && step > gunEntry)
                    || map.hitTest(原始坐标x + step * rcos, z, true)) {
                blockedTravel = step;
                return false;
            }
            checkedTravel = step;
        }
        return true;
    }
    // 补弹率 = 分子/分母（整数 Bresenham 误差累加；禁用浮点率累加——
    // 4/6 之类在 double 下累加可停在 3.999…，最后一发会延到下一射击周期之后）
    public var 补弹分子:Number;
    public var 补弹分母:Number;
    public var 补弹累计:Number;
    // 纵向枪式联弹出生时冻结；所有补弹共用，不从角色或可复用模板追读。
    public var 武器扩散倍率:Number;

    // ---------- 滑翔 ----------
    public var 下滑速度:Number;

    // ---------- 横向拖尾（轴向螺旋 + 收束 + 伪Z） ----------
    public var 聚拢延迟:Number;
    public var 聚拢时长:Number;
    public var 目标角:Number;
    public var 速度自适应系数:Number;
    public var 尾段延展指数:Number;
    public var 收束残留角:Number;
    public var 螺旋初半径:Number;
    public var 螺旋残留半径:Number;
    public var 螺旋阻尼指数:Number;
    public var 螺旋圈数:Number;
    public var 螺旋相位扰动:Number;
    public var 螺旋背面暗化:Number;
    public var 螺旋近景增粗:Number;
    public var 拖尾扩散增益:Number;

    public function canJudgePierce(target:Object):Boolean {
        var identity:Object = target.dispatcher != null ? target.dispatcher : target;
        return pierceRemaining[identity.__dictUID] !== 0;
    }

    // 首次有效结算时记录到达该目标的弹丸数。逐段闪避也消耗次数，其他目标另算。
    public function takePierceSegments(target:Object, live:Number, requested:Number):Number {
        var identity:Object = target.dispatcher != null ? target.dispatcher : target;
        var uid:Number = identity.__dictUID;
        if (uid === undefined) uid = Dictionary.getStaticUID(identity);
        var remaining:Number = pierceRemaining[uid];
        if (remaining === undefined) remaining = 2 * live;
        var used:Number = requested < live ? requested : live;
        if (used > remaining) used = remaining;
        pierceRemaining[uid] = remaining - used;
        return used;
    }

    // @param areaClip  MC 壳模式的 area 子剪辑；对象化联弹传 null
    // @param bulletRef 宿主子弹（MC 或纯对象）
    // @param updateFn  每帧模拟函数
    // @param renderFn  渲染函数（联弹系统.渲染组）
    public function ChainGroup(areaClip:MovieClip, bulletRef, updateFn:Function, renderFn:Function) {
        area = areaClip;
        bullet = bulletRef;
        #include "../macros/FLAG_PIERCE.as"
        horizontalPierce = false;
        // 工厂已解析 baseAsset；枪式横向穿刺路由到逐帧覆盖模型，特殊横向弹型继续持账。纵向、单发均不分配。
        if ((bulletRef.flags & FLAG_PIERCE) != 0 && bulletRef.baseAsset.indexOf("横向") == 0) {
            if (bulletRef.baseAsset == "横向联弹" || bulletRef.baseAsset == "横向手枪联弹" || bulletRef.baseAsset == "横向机枪联弹") {
                horizontalPierce = true;
            } else {
                pierceRemaining = {};
            }
            bulletRef.chainGroup = this;
        }
        update = updateFn;
        render = renderFn;
        单元体列表 = [];
        shotgun = null;
        武器扩散倍率 = 1;
        rVer = 0;
        nativeGroupOwned = false;
        nativeStarved = false;
        nativeNextUnit = 0;
        nativeStep = 0;
        nativeAdvance = 0;
        nativeAdvanceX = false;
        aggregate = false;
        aggregateRuns = [];
        aggregateSorted = [];
        aggregateSafe = 0;
        aggregateVisits = 0;
    }
}
