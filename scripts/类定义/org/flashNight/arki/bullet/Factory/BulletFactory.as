import org.flashNight.gesh.depth.DepthManager;
import org.flashNight.naki.RandomNumberEngine.LinearCongruentialEngine;
import flash.filters.ColorMatrixFilter;
import flash.filters.GlowFilter;

/**
 * BulletFactory.as
 * 位于 org.flashNight.arki.bullet.BulletComponent.Factory 包下
 *
 * 提供创建子弹及更新子弹统计的静态方法接口，便于平滑迁移原有 _root 方法。
 */
import org.flashNight.neur.Event.*;
import org.flashNight.arki.bullet.BulletComponent.Movement.*;
import org.flashNight.arki.bullet.BulletComponent.Lifecycle.*;
import org.flashNight.arki.bullet.BulletComponent.Init.*;
import org.flashNight.arki.bullet.BulletComponent.Type.*;
import org.flashNight.arki.bullet.BulletComponent.Chain.HalfPierceBudget;
import org.flashNight.arki.component.Damage.*;
import org.flashNight.arki.bullet.Factory.*;
import org.flashNight.arki.bullet.BulletComponent.Movement.Util.*;
import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.Sam4PierceDetonate;
import org.flashNight.arki.render.Sam4ProjectileTrail;
import org.flashNight.arki.render.Sam4DisplayLayer;

class org.flashNight.arki.bullet.Factory.BulletFactory {

    // 私有构造函数，禁止实例化
    private function BulletFactory() {
    }

    private static var count:Number = 0;
    private static var bladeQiFilterSet:Array = null;

    /** 幻影剑舞派生剑气：按透明度把素材映射为猎影十字同款深蓝→白渐变。 */
    private static function getBladeQiFilters():Array {
        if (bladeQiFilterSet == null) {
            // 输入剑气素材核心为白色、边缘低透明度；用 alpha 驱动深蓝(#001499)→白(#FFFFFF)，
            // 并提亮透明度与叠加蓝色外发光，贴合猎影十字的深蓝/白配色。
            var matrix:Array = [
                0, 0, 0, 3.4, 0,
                0, 0, 0, 3.128, 20,
                0, 0, 0, 1.02, 179,
                0, 0, 0, 2.0, 0
            ];
            bladeQiFilterSet = [
                new ColorMatrixFilter(matrix),
                new GlowFilter(0x0044CC, 0.8, 10, 10, 2, 2, false, false)
            ];
        }
        return bladeQiFilterSet.slice();
    }

    public static function resetCount():Void
    {
        // _root.服务器.发布服务器消息("子弹计数已重置:" + BulletFactory.count);
        BulletFactory.count = 0;
    }
    
    /**
     * 创建子弹 (约定 fireCount 为正整数)
     * 1. 属性缓存：应对AS2的高昂查表开销。
     * 2. 约定大于规范：约定 fireCount >= 1，从而简化了快速通道的逻辑判断。
     * 3. 快速通道：使用一次判断 `== 1` 代替了之前的嵌套判断，逻辑更少，速度更快。
     * 4. do-while 优化：在多重发射时，减少一次循环判断。
     * @param Obj 子弹配置对象
     * @param shooter 发射者
     * @param shootingAngle 发射角度
     * @return 创建的子弹实例
     */
    public static function createBullet(Obj, shooter, shootingAngle, shotReceipt:Object){
        // === 宏展开 + 位掩码性能优化：联弹类型快速检测 ===
        //
        // 核心优化策略：编译时宏注入实现零属性索引开销的联弹检测
        //
        // 传统方式的性能瓶颈：
        // • 类属性查找：BulletTypesetter.FLAG_CHAIN 需要运行时哈希表检索
        // • 字符串匹配：Obj.子弹种类.indexOf("联弹") 需要逐字符比较（~O(n)复杂度）
        // • 重复计算：每次创建子弹都需要重新进行类型判断
        //
        // 宏展开优化原理：
        // • 编译时注入：#include 在编译阶段将 "var FLAG_CHAIN:Number = 1 << 1;" 直接插入
        // • 局部常量化：FLAG_CHAIN 成为当前作用域的栈变量，访问成本几乎为零
        // • 零索引开销：完全绕过类静态属性的哈希表查找机制
        // • 编译器友好：静态常量便于编译器进行激进优化
        //
        // 位掩码检测原理：
        // • FLAG_CHAIN = 1 << 1 = 2 (二进制: 00000010)  
        // • 位运算检测：(Obj.flags & FLAG_CHAIN) 使用按位与快速判断标志位状态
        // • 单周期运算：位运算在CPU级别仅需1-2个时钟周期
        // • 批量检测友好：多个标志位可组合检测，如 (flags & (FLAG_CHAIN | FLAG_PIERCE))
        //
        // 性能提升量化分析：
        // • 消除属性索引：减少 ~15-25 CPU周期的哈希查找开销
        // • 消除字符串匹配：避免 ~10-50 CPU周期的字符串遍历开销（取决于字符串长度）
        // • 位运算效率：单次 & 操作仅需 1-2 CPU周期，性能提升 10-30倍
        // • 内存访问优化：局部栈变量访问比对象属性访问快 3-5倍
        //
        // 业务逻辑含义：
        // • isCombinedShot = true：联弹类型，一次发射多发子弹（如散弹枪效果）
        // • isCombinedShot = false：单发类型，根据霰弹值决定发射次数
        // • 这个判断直接影响后续的 fireCount 计算和发射逻辑分支
        //
        // 编译后等效代码：
        // var FLAG_CHAIN:Number = 2;  // 编译时直接注入的局部常量
        // var isCombinedShot:Boolean = (Obj.flags & 2) != 0;  // 运行时的高效位运算
        //
        #include "../macros/FLAG_CHAIN.as"
        var isCombinedShot:Boolean = (Obj.flags & FLAG_CHAIN) != 0;
        var shotgunValue:Number = Obj.霰弹值;

        // 2. 使用局部变量计算
        var fireCount:Number = isCombinedShot ? 1 : shotgunValue;
        Obj.联弹霰弹值 = isCombinedShot ? shotgunValue : 1;
        Obj.初始霰弹值 = (shotgunValue > 0) ? (shotgunValue >> 0) : 1;

        // 只在请求实际耗弹回执时逐个累计。一个已创建的联弹代表其携带的全部发数。
        if (shotReceipt != null) {
            var created:Object;
            do {
                created = createBulletInstance(Obj, shooter, shootingAngle);
                if (created != null) shotReceipt.rounds += isCombinedShot ? shotgunValue : 1;
            } while (--fireCount > 0);
            return created;
        }

        // 3. 简化的快速通道 (核心优化)
        // 基于约定 fireCount >= 1，我们不再需要处理 <= 0 的情况。
        // 将之前的嵌套判断 `if(<=1){ if(==1){...} }` 直接简化为一次 `if(==1){...}`。
        // 这是最常见的路径，我们让它拥有最少的逻辑开销。
        if (fireCount == 1) {
            return createBulletInstance(Obj, shooter, shootingAngle);
        }

        // 4. do-while 循环
        // 能执行到这里，基于约定，我们100%确定 fireCount >= 2。
        // 这个隐含的条件让我们可以安全地使用 do-while，无需任何额外检查。
        do {
            createBulletInstance(Obj, shooter, shootingAngle);
        } while (--fireCount > 1);
        
        // 5. 返回最后一个实例
        return createBulletInstance(Obj, shooter, shootingAngle);
    }
        
    /**
     * 创建子弹实例
     * @param Obj 子弹配置对象
     * @param shooter 发射者
     * @param shootingAngle 发射角度
     * @return 创建的子弹实例
     */
    public static function createBulletInstance(Obj, shooter, shootingAngle) {
        // === 多重宏展开 + 位掩码优化：子弹类型批量检测系统 ===
        //
        // 优化架构设计：
        // 本函数需要同时检测多种子弹类型（透明、联弹、近战），传统方式需要多次
        // 属性查找或字符串匹配。通过批量宏注入，将所有需要的FLAG常量一次性
        // 引入到当前作用域，实现多类型检测的零索引开销。
        //
        // 宏注入策略：
        // • FLAG_TRANSPARENCY：透明子弹检测 (位值: 1 << 3 = 8)
        // • FLAG_CHAIN：联弹子弹检测       (位值: 1 << 1 = 2)  
        // • FLAG_MELEE：近战子弹检测       (位值: 1 << 0 = 1)
        //
        // 编译时展开等效：
        // var FLAG_TRANSPARENCY:Number = 8;  // 编译时注入
        // var FLAG_CHAIN:Number = 2;         // 编译时注入  
        // var FLAG_MELEE:Number = 1;         // 编译时注入
        //
        // 位掩码组合检测的威力：
        // • 单次检测多标志：(flags & (FLAG_CHAIN | FLAG_MELEE)) 可同时检测联弹和近战
        // • 排除检测：(flags & ~FLAG_TRANSPARENCY) 检测除透明外的所有类型
        // • 精确匹配：(flags & MASK) == MASK 检测同时满足多个条件的类型
        //
        // 性能优化要点：
        // • 批量注入：一次性注入多个常量，减少include开销
        // • 局部缓存：所有位运算结果缓存在局部变量中，避免重复计算
        // • 分支优化：基于位标志的快速分支，替代复杂的字符串条件判断
        //
        // 业务逻辑映射：
        // • isTransparent：影响子弹创建方式（浅拷贝 vs attachMovie）
        // • isChain：影响霰弹值设置和散射角度计算
        // • isMelee：影响散射角度计算（近战子弹无随机散射）
        //
        #include "../macros/FLAG_CHAIN.as"
        #include "../macros/FLAG_MELEE.as"
        #include "../macros/FLAG_TRANSPARENCY.as"
        #include "../macros/FLAG_RAY.as"
        #include "../macros/FLAG_UNIT_BULLET.as"
        #include "../macros/FLAG_PIERCE.as"

        var gameWorld:MovieClip = _root.gameworld,
            // === 位掩码批量检测：四种核心子弹类型快速识别 ===
            // 使用编译时注入的局部常量进行高效位运算检测
            isTransparent:Boolean = (Obj.flags & FLAG_TRANSPARENCY) != 0,  // 透明子弹标志检测
            isRay:Boolean = (Obj.flags & FLAG_RAY) != 0,                    // 射线子弹标志检测
            isUnitBullet:Boolean = (Obj.flags & FLAG_UNIT_BULLET) != 0,    // 可拦截单位子弹标志检测
            isChain:Boolean = (Obj.flags & FLAG_CHAIN) != 0,                // 联弹子弹标志检测  
            zyRatio:Number = Obj.ZY比例,
            // Z 仿射偏移（2026-12-04 吞子弹修复）：锁定弹道锚定出生深度用，undefined 按 0 处理
            zOffset:Number = Obj.Z偏移,
            speedX:Number = Obj.速度X,
            speedY:Number = Obj.速度Y,
            velocity:Number = Obj.子弹速度,
            isMelee:Boolean = (Obj.flags & FLAG_MELEE) != 0,                // 近战子弹：用于散射角度计算（不用于生命周期选择，近战子弹走透明分支）
            

            // === 基于位掩码标志的智能散射角度计算 ===
            // 利用之前检测的位标志结果，避免重复的类型判断
            // • isMelee = true: 近战子弹无散射，角度为0
            // • isChain = true: 联弹子弹无随机偏移，使用精确射击角度
            // • 其他情况: 应用随机散射偏移，模拟武器精度
            scatteringAngle:Number = isMelee ? 0 : (shootingAngle + (isChain ? 0 : sampleScatterOffset(Obj))),

            angleRadians = scatteringAngle * (Math.PI / 180),
            bulletInstance;

        // 对象化联弹（P3 去影片剪辑化）：联弹且非透明/射线/单位子弹，
        // 且前缀（baseAsset）已在对象化模板注册表登记。
        // 命中 → 纯对象子弹（无 MC 壳，视觉单元体由 ChainUnitManager 共享层承载）；
        // 删除注册条目即整型回退 MC 壳路径，逐模板可灰度
        var isChainObject:Boolean = isChain && !isTransparent && !isRay && !isUnitBullet
            && _root.联弹系统.对象化模板[Obj.baseAsset] != undefined;
        // 三种直接穿刺共享默认生命周期；联弹的组级结算不向视觉单元派发命中。
        var pierceProfile:PierceBulletProfile = (!isChain && !isTransparent && !isRay && !isUnitBullet)
            ? PierceBulletProfile.resolve(Obj.baseAsset) : null;

        // 设置旋转角度

        // 优化后的条件判断和角度计算
        Obj._rotation = (zyRatio && speedX && speedY)
            ? (Math.atan2(speedY, speedX) * (180 / Math.PI) + 360) % 360
            : scatteringAngle;

        // CF6 固定射手的直射弹使用显式水平速度，随机散射角不参与这条运动。
        // 外观沿实际飞行方向；保留上面的抽样、xmov/ymov 及运动组件选择。
        // 射线、联弹和单位弹仍由各自的几何/运动合同决定朝向。
        if (Obj.cf6DamageGroup != null && !isTransparent && !isChain && !isUnitBullet
                && speedY === 0 && isFinite(speedX) && speedX != 0 && !zyRatio) {
            Obj._rotation = speedX < 0 ? 180 : 0;
        }

        // 创建子弹实例
        // 透明子弹（含射线）使用浅拷贝；FLAG_RAY 已在 BulletTypesetter 中蕴含 FLAG_TRANSPARENCY
        if (isTransparent) {
            bulletInstance = _root.对象浅拷贝(Obj);
        } else if (isChainObject) {
            // 对象化联弹：浅拷贝纯对象 + 渲染映射所需的显示属性默认值
            // （渲染组/碰撞器读取 _xscale/_yscale，单元体继承 _alpha/_visible）
            bulletInstance = _root.对象浅拷贝(Obj);
            bulletInstance._xscale = 100;
            bulletInstance._yscale = 100;
            bulletInstance._alpha = 100;
            bulletInstance._visible = true;
        } else if (isUnitBullet) {
            // 单位弹仍挂在世界直接子级。创建预约交给同一 WorldY 管理器。
            var manager:DepthManager = DepthManager.instance;
            var receipt:Object = manager.reserveAttachment(gameWorld, Obj);
            if (receipt === undefined) return undefined;
            bulletInstance = gameWorld.attachMovie(Obj.baseAsset, "b" + count++, receipt.depth, receipt.initial);
            if (!manager.acceptAttachment(bulletInstance, receipt)) return undefined;
        } else {
            // 实例路径只用序号。小数角度的点号会使 area.getRect 的目标路径失效，
            // 产生 NaN 碰撞框，继而被队列拒收并跳过运动/清理；角度仅保留在变换中。
            // 可选层资格由现役弹型数据投影；新增弹型不扩写公共热路径的名字链。
            var attachHost:MovieClip = gameWorld.子弹区域;
            if (Obj.displayOverlay === true) {
                attachHost = Sam4DisplayLayer.projectileHost(gameWorld);
            }
            bulletInstance = attachHost.attachMovie(
                Obj.baseAsset,
                "b" + count,
                count++,
                pierceProfile ? PierceBulletLifecycle.prepareInit(Obj, pierceProfile) : Obj);
        }

        if (!bulletInstance) return bulletInstance;

        // 幻影剑舞族派生剑气的蓝白滤镜（仅影响表现，不改伤害/碰撞）。
        if (Obj.剑气滤镜 == "猎影蓝白") {
            bulletInstance.filters = getBladeQiFilters();
        }
        // 连携追踪剑气由导弹运动组件用 _rotation 对准飞行方向；素材自带左向 _xscale 镜像
        // 会与 180° 旋转双重翻转，导致向左飞行时视觉朝右，这里标记并恢复正向镜像。
        if (Obj.子弹种类 == "连携追踪剑气") {
            bulletInstance.__faceByRotation = true;
            bulletInstance._xscale = 100;
        } else if (Obj.子弹种类 == "连携追踪剑气竖") {
            // 竖向剑气左向只能水平镜像，交给运动组件按速度方向同步镜像与旋转，避免上下颠倒。
            bulletInstance.__verticalQiRotation = true;
        }

        // count = (++count) % 100;
        // 计数器改为在外部重置

        // ========== 霰弹值初始化保证（性能优化：2025年9月） ==========
        // 确保联弹霰弹值为有效正整数，避免运行时防御检查
        if (isChain) {
            var scatterValue:Number = Obj.霰弹值;
            // 强制转换为正整数（位运算实现向下取整 + 边界检查）
            bulletInstance.霰弹值 = (scatterValue > 0) ? (scatterValue >> 0) : 1;
        } else {
            bulletInstance.霰弹值 = 1;
        }

        // 初始化纳米毒性功能
        BulletInitializer.initializeNanoToxicfunction(Obj, bulletInstance, shooter);

        var lifecycle:ILifecycle;

        // === 生命周期选择：基于位标志的快速分支 ===
        // 优先级顺序：射线 > 单位子弹 > 透明（含近战）> 普通
        //
        // 设计约定：
        // • FLAG_RAY 蕴含 FLAG_TRANSPARENCY（BulletTypesetter:199），必须在 isTransparent 前捕获
        // • 近战子弹（近战子弹/近战联弹）也属于透明子弹（BulletTypeUtil.TRANSPARENCY_MAP），
        //   走 TransparentBulletLifecycle（单帧检测后立即销毁）
        if (isRay) {
            // 射线子弹：单帧检测，使用 RayCollider
            lifecycle = TeslaRayLifecycle.BASIC;
        }
        else if (isUnitBullet) {
            // 可拦截单位子弹：同时具备子弹运动和单位属性
            lifecycle = UnitBulletLifecycle.BASIC;

            bulletInstance.xmov = velocity * Math.cos(angleRadians);
            bulletInstance.ymov = velocity * Math.sin(angleRadians);

            var ubMovement:IMovement = MovementSystem.createMovementForBullet(
                Obj.子弹种类, shooter, speedX, speedY, zyRatio, velocity, Obj._rotation, zOffset, Obj.__tacticalDepth
            );
            bulletInstance.updateMovement = Delegate.create1(ubMovement, ubMovement.updateMovement);
            bulletInstance.shouldDestroy = Delegate.create1(lifecycle, lifecycle.shouldDestroy);
        }
        else if (isTransparent) {
            // 透明子弹（含近战子弹/近战联弹）：单帧检测后立即销毁
            lifecycle = TransparentBulletLifecycle.BASIC;
            bulletInstance.shouldDestroy = lifecycle.shouldDestroy;
        }
        else if (isChainObject) {
            // 对象化联弹：多帧存活的纯对象子弹，运动绑定与普通子弹一致，
            // 帧泵/碰撞器/销毁由 ChainObjectLifecycle 提供对象化实现
            lifecycle = ChainObjectLifecycle.BASIC;

            bulletInstance.xmov = velocity * Math.cos(angleRadians);
            bulletInstance.ymov = velocity * Math.sin(angleRadians);

            var coMovement:IMovement = MovementSystem.createMovementForBullet(
                Obj.子弹种类, shooter, speedX, speedY, zyRatio, velocity, Obj._rotation, zOffset, Obj.__tacticalDepth
            );
            bulletInstance.updateMovement = Delegate.create1(coMovement, coMovement.updateMovement);
            bulletInstance.shouldDestroy = Delegate.create1(lifecycle, lifecycle.shouldDestroy);
        }
        else {
            // 普通子弹（含自定义运动类型）
            lifecycle = pierceProfile ? PierceBulletLifecycle.BASIC : NormalBulletLifecycle.BASIC;

            bulletInstance.xmov = velocity * Math.cos(angleRadians);
            bulletInstance.ymov = velocity * Math.sin(angleRadians);

            var movement:IMovement = MovementSystem.createMovementForBullet(
                Obj.子弹种类, shooter, speedX, speedY, zyRatio, velocity, Obj._rotation, zOffset, Obj.__tacticalDepth
            );
            bulletInstance.updateMovement = Delegate.create1(movement, movement.updateMovement);
            bulletInstance.shouldDestroy = Delegate.create1(lifecycle, lifecycle.shouldDestroy);
        }

        // 对象化联弹：先构建单元体组（bindCollider 需读取组碰撞盒字段）
        if (isChainObject) {
            _root.联弹系统.对象联弹初始化(bulletInstance);
        }

        // 绑定生命周期逻辑
        lifecycle.bindLifecycle(bulletInstance);
        if (isUnitBullet && gameWorld._arenaCalibrationStage === true && gameWorld._arenaUnitCreated != undefined) {
            gameWorld._arenaUnitCreated(bulletInstance, shooter);
        }
        if (Obj.sam4PierceLimit !== undefined && !isTransparent && !isChain && !isUnitBullet
                && (Obj.flags & FLAG_PIERCE) != 0) {
            Sam4PierceDetonate.bindFlight(bulletInstance);
        }
        if (bulletInstance.continuationChance > 0 && !isChain && lifecycle === NormalBulletLifecycle.BASIC
                && HalfPierceBudget.accepts(bulletInstance)
                && Obj.timedDetonation == null && Obj.explosionScatter == null) {
            bulletInstance.__halfPierceSingle = bulletInstance.continuationChance;
        }
        // 只接管有明确配置的普通/可拦截 MovieClip；透明弹、射线和联弹保留原合同。
        if (Obj.timedDetonation != null && !isTransparent && !isChain && !isRay) {
            TimedDetonation.bind(bulletInstance, Obj.timedDetonation, null);
        }
        if (Obj.explosionScatter != null && !isTransparent && !isChain && !isRay) {
            ExplosionScatter.bind(bulletInstance, Obj.explosionScatter);
        }
        if (Obj.ricochet != null && Obj.__noRicochet == undefined && !isTransparent && !isRay) {
            if (isChain) {
                // 联弹形态（对象化联弹）同样支持跳弹：命中经组级钩子弹射，撞墙/地面整组反射
                Ricochet.bindChain(bulletInstance, Obj.ricochet);
            } else {
                Ricochet.bind(bulletInstance, Obj.ricochet);
            }
        }
        if (Obj.cf6DamageGroup != null)
            org.flashNight.arki.scene.Cf6DamageGroups.born(bulletInstance, Obj,
                lifecycle===TransparentBulletLifecycle.BASIC?bulletInstance.__cf6OneFrameDrain:null);
        // Reserve a visual event at the actual ray birth, before consumer/capacity decisions.
        // This isolated stream never replaces gameplay Math.random, scatter or damage RNG.
        if (isRay && org.flashNight.arki.render.WorkerProjectionPolicy.isCommitted())
            bulletInstance._workerVisualSeed = org.flashNight.arki.render.VisualRandom.eventSeed(4);
        // 首批子弹原生表现影子采样；能力未协商时该调用直接返回。
        org.flashNight.arki.render.BulletVisualProbe.registerNormal(bulletInstance);
        org.flashNight.arki.render.CombatFxBridge.tryBulletShake(
            Obj.baseAsset != undefined ? Obj.baseAsset : Obj.子弹种类, bulletInstance._x, bulletInstance._y);
        org.flashNight.arki.render.EquipmentLightBridge.registerBullet(bulletInstance, Obj, shooter);

        // XPML uses the interceptable WorldY unit path. A-24 uses the ordinary region.
        // Wolf2 battle pistol grenades are unit bullets too and share the same runtime trail.
        if (!isTransparent && !isChain && !isRay
                && (Obj.子弹种类 == "萨姆地狱火箭弹" || Obj.子弹种类 == "萨姆制导火箭弹"
                    || Obj.子弹种类 == "小型榴弹" || Obj.子弹种类 == "小型榴弹直射"
                    || Obj.子弹种类 == "柴油动力榴弹罐"
                    || (!isUnitBullet && Obj.子弹种类 == "毁灭者穿刺榴弹"))) {
            Sam4ProjectileTrail.bind(bulletInstance, Obj.子弹种类);
        }

        // === 向后兼容：安装 stateFlags 布尔属性访问器 ===
        // 必须在 bulletInstance 创建后安装，因为 Obj 的 addProperty 不会被浅拷贝
        // 外部修改 bullet.友军伤害/不硬直/水平击退反向/远距离不消失 时会自动同步到 stateFlags
        BulletInitializer.installStateFlagsAccessors(bulletInstance);

        // 统计钩子调用（注释关闭）
        // BulletFactoryDebugger.updateBulletStats(gameWorld, Obj, shooter);
        // 只记已完成创建、威力为正的攻击实例。与开火节拍、实际命中三个指标不相加。
        if (gameWorld._arenaCalibrationStage === true && shooter._aiAudit != null
                && shooter._arenaCalibrationUnit === true && shooter._arenaRound === gameWorld._arenaRound
                && bulletInstance.子弹威力 > 0) {
            var audit:Object = shooter._aiAudit;
            if (audit.instances == 0) audit.firstInstance = Math.max(0, _root.帧计时器.当前帧数 - audit.start);
            audit.instances++;
            audit.silence = 0;
        }

        return bulletInstance;
    };

    /** 保留原整数抽样与 RNG 消耗；小数倍率只缩放结果，未盖戳的旁路仍用原角度。 */
    public static function sampleScatterOffset(Obj:Object):Number {
        var scale:Number = Obj.武器扩散倍率;
        if (!(scale > 0) || scale > 3) scale = 1;
        return LinearCongruentialEngine.getInstance().randomOffset(Obj.子弹散射度) * scale;
    }

    /**
     * 准备子弹数据：执行不依赖 MovieClip 的 6 步初始化（就地 mutate Obj）。
     *
     * 抽取自 _root.子弹区域shoot传递 的内联初始化序列，作为 spawn 路径与
     * "可结算子弹"（injectHit 旁路 / 未来 C# 注入）的【共享】数据准备入口，
     * 消除两处复制 init 逻辑导致的静默数值漂移。
     *
     * 注意：【不含】initializeNanoToxicfunction —— 该步有 shooter.淬毒 -= 的副作用，
     *       必须按"每发实际子弹一次"计，故留在各 finalize 处
     *       （createBulletInstance / createSettlementBullet）调用，避免双扣淬毒。
     *
     * @param Obj     子弹配置对象（就地 mutate）
     * @param shooter 发射者对象
     */
    public static function prepareBulletData(Obj, shooter):Void {
        BulletInitializer.setDefaults(Obj, shooter);
        BulletInitializer.initializeBulletProperties(Obj);
        BulletTypesetter.setTypeFlags(Obj);
        BulletInitializer.setFlagDependentDefaults(Obj);
        BulletInitializer.inheritShooterAttributes(Obj, shooter);
        BulletInitializer.calculateKnockback(Obj);
    }

    /**
     * 构建"可结算子弹"数据对象（无 MovieClip / 无碰撞器 / 无帧泵）。
     *
     * 用于 BulletQueueProcessor.injectHit 等旁路结算消费者：把一份子弹属性模板
     * 初始化到 DamageCalculator.calculateDamage 可直接消费的程度
     * （damageManager + 子弹威力 + flags + 霰弹值 + 毒 等），但【不】spawn 飞行实体。
     *
     * 忠实复刻 createBulletInstance 的"伤害相关尾部"（其余运动/碰撞器/生命周期/
     * stateFlags 访问器均与伤害无关，injectHit 旁路这些，故略）：
     *   - 霰弹值正整数化（联弹取 floor 正值、非联弹恒 1，与 createBulletInstance 一致）
     *   - initializeNanoToxicfunction（须在 getDamageManager 之前——nanoToxic 影响 canHandle 命中位）
     *   - additionalEffectDamage = 0（对齐 BulletLifecycle）
     *   - damageManager = DamageManagerFactory.resolveForBullet（按声明式能力选择缓存工厂）
     *
     * @param Obj     子弹配置对象（就地 mutate 后即作为结算载体返回）
     * @param shooter 发射者对象
     * @return        可直接传入 injectHit 的子弹数据对象（即入参 Obj）
     */
    public static function createSettlementBullet(Obj, shooter) {
        #include "../macros/FLAG_CHAIN.as"

        // 6 步数据初始化（与 spawn 路径共享 prepareBulletData，杜绝复制漂移）
        prepareBulletData(Obj, shooter);

        // —— 忠实复刻 createBulletInstance 的"伤害相关尾部" ——
        // 1) 霰弹值正整数化：联弹取 floor 正值，非联弹恒 1
        if ((Obj.flags & FLAG_CHAIN) != 0) {
            var scatterValue:Number = Obj.霰弹值;
            Obj.霰弹值 = (scatterValue > 0) ? (scatterValue >> 0) : 1;
        } else {
            Obj.霰弹值 = 1;
        }
        Obj.初始霰弹值 = Obj.霰弹值;

        // 2) 纳米毒性（须在 getDamageManager 之前；无独立实例，bullet 形参传 Obj 自身）
        BulletInitializer.initializeNanoToxicfunction(Obj, Obj, shooter);

        // 3) 对齐 BulletLifecycle：附加效果伤害计数器清零 + 伤害管理器（按 bitmask 缓存）
        Obj.additionalEffectDamage = 0;
        Obj.damageManager = DamageManagerFactory.resolveForBullet(Obj);

        return Obj;
    }
}
