import org.flashNight.arki.unit.Action.Shoot.WeaponAmmoRuntime;
import org.flashNight.arki.item.*;
import org.flashNight.arki.unit.Action.Shoot.WeaponStateManager;
import org.flashNight.arki.unit.Action.Shoot.ReloadManager;
import org.flashNight.arki.unit.Action.Shoot.ShootCore;
import org.flashNight.arki.unit.Action.Shoot.LongGunSubWeaponCore;
import org.flashNight.arki.unit.UnitComponent.Targetcache.FactionManager;
import org.flashNight.arki.unit.UnitComponent.Targetcache.TargetCacheManager;
import org.flashNight.arki.unit.UnitComponent.Aggro.SilenceStrategyFactory;
import org.flashNight.arki.bullet.BulletComponent.Type.BulletTypeUtil;
import org.flashNight.arki.component.StatHandler.DodgeHandler;
import org.flashNight.neur.ScheduleTimer.EnhancedCooldownWheel;
import org.flashNight.gesh.object.*;
import org.flashNight.naki.RandomNumberEngine.LinearCongruentialEngine;

/**
 * ShootInitCore.as
 * 
 * 武器初始化核心类，将武器系统的初始化逻辑统一封装
 * 完全重构后不再依赖_root.主角函数，直接使用各功能类
 * 
 * 主要职责：
 * 1. 单武器和双武器系统的初始化逻辑
 * 2. 武器属性的设置与子弹属性的生成
 * 3. 射击和换弹等功能函数的创建与绑定
 * 4. 使用武器状态管理器统一管理双枪状态逻辑
 * 
 * 设计原则：
 * - 模块化：每个方法专注于单一职责
 * - 低耦合：减少对全局对象的依赖
 * - 高内聚：相关功能集中在一起
 * - 可扩展：便于添加新武器类型和属性
 */
class org.flashNight.arki.unit.Action.Shoot.ShootInitCore {

    /**
     * 通用武器系统初始化函数
     * @param target    目标 MovieClip（原先依赖时间轴的 clip）
     * @param parentRef 父级引用（原 _parent 引用）
     * @param config    配置对象：
     *    - weaponType      : 武器类型 ("长枪"、"手枪"、"手枪2"、"双枪")
     *    - isDualGun       : 是否为双枪模式（true/false）
     *    - weaponData      : 单武器模式下的属性数组（双枪模式下忽略）
     *    - mainWeaponData  : 双枪模式下主手属性数组
     *    - subWeaponData   : 双枪模式下副手属性数组
     *    - extraParams     : 特殊属性参数（如毒、吸血、暴击、斩杀等）
     */
    public static function initWeaponSystem(target:MovieClip, parentRef:Object, config:Object):Void {
        // 使用闭包绑定 target 引用
        var self:MovieClip = target;
        
        // 检查攻击模式是否匹配
        if (parentRef.攻击模式 != config.weaponType) {
            return;
        }
        
        if (config.isDualGun) {
            WeaponAmmoRuntime.ensure(parentRef, "手枪");
            WeaponAmmoRuntime.ensure(parentRef, "手枪2");
        } else WeaponAmmoRuntime.ensure(parentRef, config.weaponType);

        // 绑定核心函数到目标对象，传入必要的引用
        _bindCoreFunctions(self, parentRef, _root);
        
        // 处理双枪/单枪模式
        if (config.isDualGun) {
            _initDualGunSystem(self, parentRef, _root, config);
        } else {
            _initSingleGunSystem(self, parentRef, _root, config);
        }
    }

    /**
     * 弹匣库存只属于主角。AI/佣兵/战宠以正哨兵驱动标准换弹动画，实际换弹由
     * ReloadManager 的非主角分支直接复位 shot，不读取或扣除主角背包。
     */
    public static function resolveMagazineStock(parentRef:Object, magazineName:String):Number {
        var hero:MovieClip = TargetCacheManager.findHero();
        var isHero:Boolean = hero != undefined
            ? parentRef === hero
            : (parentRef != null && _root.控制目标 == parentRef._name);
        return isHero ? ItemUtil.getTotal(magazineName) : 1;
    }

    /**
     * 绑定核心函数到目标对象
     * 直接使用各功能类的方法，不再依赖_root.主角函数
     * 
     * @param target     目标 MovieClip
     * @param parentRef  父级引用
     * @param rootRef    根引用（用于传递给功能类）
     */
    private static function _bindCoreFunctions(target:MovieClip, parentRef:Object, rootRef:Object):Void {
        // ShootCore 相关函数
        target.开始射击 = function(request:Object) {
            ShootCore.startShooting(parentRef, target, ShootCore.primaryParams, request);
        };

        target.开始副武器射击 = function() {
            if (!ReloadManager.tryCancelForFire(target, parentRef, "长枪副武器")) return;
            LongGunSubWeaponCore.requestShoot(parentRef);
        };
        
        // 持续射击函数（targetRef 为双枪调用方传入的主角函数引用，此处不使用；
        // effectiveInterval 为本次实际生效间隔，枪械师点按/连按场合与基础间隔不同，缺省回退 shootSpeed）
        target.主手持续射击 = function(core, attackMode, shootSpeed, targetRef, effectiveInterval, reportAccepted) {
            return ShootCore.continuousShoot(core, attackMode, shootSpeed, ShootCore.primaryParams,
                (effectiveInterval > 0) ? effectiveInterval : shootSpeed, reportAccepted);
        };

        target.副手持续射击 = function(core, attackMode, shootSpeed, targetRef, effectiveInterval, reportAccepted) {
            return ShootCore.continuousShoot(core, attackMode, shootSpeed, ShootCore.secondaryParams,
                (effectiveInterval > 0) ? effectiveInterval : shootSpeed, reportAccepted);
        };
        
        // ReloadManager 相关函数
        target.开始换弹 = function() {
            if (ReloadManager.handleReloadInput(target, parentRef)) return;
            ReloadManager.startReload(target, parentRef, rootRef);
        };

        // F 副武器换弹的显式 man 入口。
        // 该函数只会在 man 第 0 帧初始化完成后存在，状态机以其作为就绪握手，
        // 避免跑姿切换当帧提前 gotoAndPlay("换弹匣") 跳过本初始化帧。
        target.开始副武器换弹 = function():Boolean {
            return LongGunSubWeaponCore.startManualReloadAnimation(parentRef);
        };
        
        target.换弹匣 = function() {
            ReloadManager.reloadMagazine(target, parentRef, rootRef);
        };
        
        target.结束换弹 = function() {
            ReloadManager.finishReload(target);
        };
        
        target.刷新弹匣数显示 = function() {
            ReloadManager.updateAmmoDisplay(target, parentRef, rootRef);
        };
    }

    /**
     * 初始化双枪系统
     * 完整配置双枪模式下的武器属性、状态管理和函数绑定
     * 
     * @param target    目标 MovieClip
     * @param parentRef 父级引用
     * @param rootRef   根引用
     * @param config    双枪配置对象
     */
    private static function _initDualGunSystem(target:MovieClip, parentRef:Object, rootRef:Object, config:Object):Void {
        // 创建武器状态管理器
        var stateManager:WeaponStateManager = new WeaponStateManager(
            parentRef, 
            "手枪",    // 主手武器类型
            "手枪2"    // 副手武器类型
        );
        
        // 将状态管理器保存到目标对象中，方便其他方法访问
        target.weaponStateManager = stateManager;
        
        // 主手配置
        var mainHandConfig:Object = {
            handPrefix: "主手",
            weaponType: "手枪",
            otherHandPrefix: "副手", 
            otherWeaponType: "手枪2",
            weaponData: config.mainWeaponData,
            extraParams: (config.extraParams && config.extraParams.main) ? config.extraParams.main : {},
            timerProperty: "keepshooting",
            bulletProperty: "子弹属性"
        };
        
        // 副手配置
        var subHandConfig:Object = {
            handPrefix: "副手",
            weaponType: "手枪2",
            otherHandPrefix: "主手",
            otherWeaponType: "手枪",
            weaponData: config.subWeaponData,
            extraParams: (config.extraParams && config.extraParams.sub) ? config.extraParams.sub : {},
            timerProperty: "keepshooting2",
            bulletProperty: "子弹属性2"
        };
        
        // 初始化两把手枪
        _initWeaponHand(target, parentRef, mainHandConfig);
        _initWeaponHand(target, parentRef, subHandConfig);
        
        // 绑定射击函数
        target.主手开始射击 = _createHandShootFunction(target, parentRef, mainHandConfig, stateManager);
        target.副手开始射击 = _createHandShootFunction(target, parentRef, subHandConfig, stateManager);
        
        // 使用ReloadManager创建换弹函数
        target.主手换弹匣 = ReloadManager.createHandReloadFunction(target, parentRef, rootRef, mainHandConfig, stateManager);
        target.副手换弹匣 = ReloadManager.createHandReloadFunction(target, parentRef, rootRef, subHandConfig, stateManager);
        
        // 使用ReloadManager创建开始换弹函数
        target.开始换弹 = ReloadManager.createDualGunReloadStartFunction(target, parentRef, rootRef, stateManager);
        
        // 刷新界面显示
        target.刷新弹匣数显示();
    }
    
    /**
     * 初始化武器手的属性
     * 设置特定手持武器的基本属性和子弹属性
     *
     * @param target    目标 MovieClip
     * @param parentRef 父级引用
     * @param config    武器手配置对象
     */
    private static function _initWeaponHand(target:MovieClip, parentRef:Object, config:Object):Void {
        var prefix:String = config.handPrefix;
        var weaponType:String = config.weaponType;
        var speedProp:String = prefix + "射击速度";
        var magNameProp:String = prefix + "使用弹匣名称";
        var singleShotProp:String = prefix + "是否单发";
        var remainingMagProp:String = prefix + "剩余弹匣数";

        // 设置属性
        target[speedProp] = config.weaponData.interval;
        target[magNameProp] = config.weaponData.clipname;
        target[singleShotProp] = config.weaponData.singleshoot;
        target[remainingMagProp] = resolveMagazineStock(parentRef, target[magNameProp]);

        // 生成子弹属性
        target[config.bulletProperty] = generateBulletProps(
            parentRef,
            config.weaponType,
            config.weaponData,
            config.extraParams, target, config.bulletProperty
        );
    }
    
    /**
     * 创建手枪射击函数
     * 封装了特定手枪的射击逻辑和状态判断
     * 
     * @param target        目标 MovieClip
     * @param parentRef     父级引用
     * @param config        武器手配置对象
     * @param stateManager  武器状态管理器
     * @return 返回特定手的开始射击函数
     */
    private static function _createHandShootFunction(target:MovieClip, parentRef:Object, config:Object, stateManager:WeaponStateManager):Function {
        var self:MovieClip = target;
        var handPrefix:String = config.handPrefix;
        var shootingFlagProp:String = handPrefix + "射击中";
        var speedProp:String = handPrefix + "射击速度";
        var remainingMagProp:String = handPrefix + "剩余弹匣数";
        var weaponType:String = config.weaponType;
        var timerProp:String = config.timerProperty;
        var continueMethodName:String = handPrefix + "持续射击";
        var singleShotProp:String = handPrefix + "是否单发";
        // 半自动锁属性名（存储在 parentRef 上，随 MC 生命周期自动释放）
        var semiLockProp:String = "_semiLock_" + timerProp;
        var actionFlagName:String = (handPrefix == "主手") ? "动作A" : "动作B";
        // 枪械师技能属性名
        var gunslingerChainProp:String = "_gunslingerChain_" + timerProp;
        var gunslingerReleasePollProp:String = "_gunslingerReleasePoll_" + timerProp;

        return function():Void {
            var that:MovieClip = self;

            // 检查是否可以射击
            if (parentRef[shootingFlagProp]) return;
            if (that.换弹标签 && !ReloadManager.tryCancelForFire(that, parentRef, weaponType)) return;

            // 半自动冷却检查（锁标记存储在 parentRef 上）
            // 空匣先触发换弹。

            // 获取当前手的弹夹状态（直接检查射击次数是否超过弹匣容量）
            var magazineCapName:String = weaponType + "弹匣容量";
            var currentShot:Number = parentRef[weaponType].value.shot;
            var currentHandIsEmpty:Boolean = currentShot >= parentRef[magazineCapName];

            // 双枪模式下的换弹逻辑：
            // 1. 如果当前手弹夹空了且有剩余弹匣 → 触发换弹
            // 2. 如果当前手弹夹空了但无剩余弹匣 → 静默返回，不射击
            // 3. 如果当前手弹夹未空 → 继续射击流程
            if (currentHandIsEmpty) {
                var otherType:String = weaponType == "手枪" ? "手枪2" : "手枪";
                var otherAction:Boolean = weaponType == "手枪" ? parentRef.动作B : parentRef.动作A;
                if (parentRef.__reloadFireHeld && otherAction
                        && parentRef[otherType + "弹匣容量"] - parentRef[otherType].value.shot > 0) return;
                // 延迟更新状态：仅在需要判断换弹策略时才刷新
                stateManager.updateState();

                var isHeroControlled:Boolean = (_root.控制目标 == parentRef._name);
                var passiveSkills:Object = parentRef.被动技能;
                var hasImpactChain:Boolean = org.flashNight.arki.skill.SkillFeaturePolicy.isEnabled(parentRef, "impact_chain.half_reload");
                var rMP:Number = Math.max(that[remainingMagProp], WeaponAmmoRuntime.reserve(parentRef, weaponType) > 0 ? 1 : 0);

                // 使用状态管理器的决策 API 判断是否应该换弹
                // 枪械师战术换弹：0弹匣但回收池够免费换弹时也允许自动换弹
                if (stateManager.shouldAutoReloadOnEmpty(isHeroControlled, hasImpactChain, rMP)
                    || (isHeroControlled && rMP <= 0
                        && parentRef[weaponType + "属性"].reloadType != "tube"
                        && parentRef.被动技能.枪械师 && parentRef.被动技能.枪械师.启用
                        && ReloadManager.canTacticalFreeReload(parentRef, weaponType, parentRef.被动技能.枪械师.等级 || 1))) {
                    that.开始换弹();
                }
                // 弹夹已空，无论是否换弹都不能继续射击
                return;
            }

            // 检查射击许可
            if (!that.射击许可标签) {
                // _root.发布消息("主角函数.射击许可", "不允许射击");
                return;
            }

            // 半自动射速间隔防御（仅玩家控制单位）
            var isSemiAuto:Boolean = that[singleShotProp] && (TargetCacheManager.findHero() === parentRef);
            if (parentRef[semiLockProp]) return;
            var rateKey:String = parentRef._name + "_" + timerProp;
            if (ShootCore._lastShotTimes[rateKey]) return;

            // 双枪入口与单武器、持续回调共用等级公式，首次续发和重新点按不能提前取得满级倍率。
            var hasGunslingerSkill:Boolean = isSemiAuto && parentRef.被动技能 && parentRef.被动技能.枪械师 && parentRef.被动技能.枪械师.启用;
            var interval:Number = that[speedProp];
            var gunslingerLevel:Number = hasGunslingerSkill ? (parentRef.被动技能.枪械师.等级 || 1) : 1;
            var tapInterval:Number = hasGunslingerSkill ? (interval * ShootCore.calcGunslingerTapMultiplier(gunslingerLevel)) : interval;
            var holdInterval:Number = hasGunslingerSkill ? (interval * ShootCore.calcGunslingerHoldMultiplier(gunslingerLevel)) : interval;

            // 枪械师半自动：当连射链存在时，交由链任务驱动下一发
            if (hasGunslingerSkill && parentRef[gunslingerChainProp] != null) {
                return;
            }

            var dispatchInterval:Number = hasGunslingerSkill && parentRef[gunslingerChainProp + "_handoff"] === "held" ? holdInterval : tapInterval;
            var continueShooting:Boolean = that[continueMethodName](parentRef, weaponType, interval, that, dispatchInterval, true);
            if (continueShooting) {
                if (hasGunslingerSkill) {
                    delete parentRef[gunslingerChainProp + "_handoff"];
                    // 枪械师技能：半自动可连射
                    // 1) 点按收益：以 tapInterval 作为最小射击间隔
                    ShootCore.armRateLimit(parentRef, timerProp, tapInterval);
                    parentRef[shootingFlagProp] = false;
                    var recoilTime:Number = Math.min(interval, 300) * ShootCore.calcGunslingerRecoilMultiplier(gunslingerLevel);
                    ShootCore.scheduleRecoil(parentRef, timerProp, recoilTime, shootingFlagProp);

                    // 2) 按住自动：注册连射链（固定 holdInterval 间隔）
                    parentRef[gunslingerChainProp] = EnhancedCooldownWheel.I().addTask(
                        ShootCore._gunslingerDualGunContinuousShoot,
                        holdInterval,
                        false,
                        parentRef,
                        that,
                        weaponType,
                        interval,
                        continueMethodName,
                        shootingFlagProp,
                        actionFlagName,
                        timerProp,
                        gunslingerChainProp
                    );

                    // 3) 轮询检测按键释放
                    var existingPoll = parentRef[gunslingerReleasePollProp];
                    if (existingPoll != null) {
                        EnhancedCooldownWheel.I().removeTask(existingPoll);
                        delete parentRef[gunslingerReleasePollProp];
                    }
                    parentRef[gunslingerReleasePollProp] = EnhancedCooldownWheel.I().addTask(
                        ShootCore._pollGunslingerRelease,
                        33,
                        true,
                        parentRef,
                        gunslingerReleasePollProp,
                        gunslingerChainProp,
                        actionFlagName
                    );
                } else if (isSemiAuto) {
                    // 普通半自动模式：仅射击一发，使用两阶段冷却防止连续触发
                    ShootCore.armRateLimit(parentRef, timerProp, interval);
                    parentRef[shootingFlagProp] = false;
                    ShootCore.scheduleRecoil(parentRef, timerProp, Math.min(interval, 300), shootingFlagProp);
                    ShootCore.armSemiLock(parentRef, timerProp, interval, actionFlagName);
                } else if (parentRef[shootingFlagProp]) {
                    // 全自动模式：注册持续射击循环任务
                    ShootCore.removeStoredTask(parentRef, timerProp);
                    parentRef[timerProp] = EnhancedCooldownWheel.I().addTask(
                        that[continueMethodName],
                        interval,
                        true,
                        parentRef, weaponType, interval
                    );
                }
            }
        };
    }
    
    /**
     * 初始化单武器系统
     * 设置单武器的基本属性和子弹生成
     *
     * @param target    目标 MovieClip
     * @param parentRef 父级引用
     * @param rootRef   根引用
     * @param config    单武器配置对象
     */
    private static function _initSingleGunSystem(target:MovieClip, parentRef:Object, rootRef:Object, config:Object):Void {
        var weaponData:Array = config.weaponData;
        var extraParams:Object = config.extraParams || {};
        var weaponType:String = config.weaponType;

        // 设置基础属性
        target.射击速度      = weaponData.interval;
        target.使用弹匣名称  = weaponData.clipname;
        target.是否单发      = weaponData.singleshoot;
        target.剩余弹匣数    = resolveMagazineStock(parentRef, target.使用弹匣名称);

        // 更新弹药UI显示
        target.刷新弹匣数显示();

        // 生成子弹属性
        target.子弹属性 = generateBulletProps(parentRef, config.weaponType, weaponData, extraParams, target, "子弹属性");
        if (config.weaponType == "长枪") {
            LongGunSubWeaponCore.prepareManBulletProps(parentRef, target);
        }

        // 单武器使用标准的开始射击和换弹匣函数，已在_bindCoreFunctions中绑定
    }

    /** Recalculate only the emitted power. The incoming value is the completed
     * property calculation; reading that accessor inside its callback can recurse. */
    public static function refreshWeaponPower(unit:Object, slot:String, value:Number):Void {
        if (unit.__statProjectionCommit === true) return;
        unit.估算 = null;  // PlayerInfoProvider lazily rebuilds this cache on the next read.
        var man:Object = unit.man;
        if (!man || slot == "刀" || !isFinite(value)) return;
        var mode:String = unit.攻击模式;
        if (typeof unit.cf6UnitIdentity == "string") {
            refreshRecordedPower(unit, slot, value, man.子弹属性, man.__cf6PrimaryPower);
            refreshRecordedPower(unit, slot, value, man.子弹属性2, man.__cf6SecondaryPower);
            return;
        }
        if (mode != slot && !(mode == "双枪" && (slot == "手枪" || slot == "手枪2"))) return;
        var props:Object = mode == "双枪" && slot == "手枪2" ? man.子弹属性2 : man.子弹属性;
        if (props) props.子弹威力 = calculateWeaponPower(unit, slot, value, BulletTypeUtil.isRay(props.子弹种类));
    }

    private static function refreshRecordedPower(unit:Object, slot:String, value:Number, props:Object, source:Object):Void {
        if (!props || !source || source.slot !== slot || source.template !== props) return;
        var ray:Boolean = BulletTypeUtil.isRay(props.子弹种类);
        props.子弹威力 = calculateWeaponPower(unit, slot, value, ray);
        props.毒 = source.poison;
        if (!ray) org.flashNight.arki.scene.Cf6SoldierFirepower.applyPoison(unit, slot, props);
    }

    /** Include cold/unmanaged bases for actors without the player post-commit step. */
    public static function refreshActivePower(unit:Object):Void {
        var mode:String = unit.攻击模式;
        if (typeof unit.cf6UnitIdentity == "string") {
            var primary:Object = unit.man.__cf6PrimaryPower;
            var secondary:Object = unit.man.__cf6SecondaryPower;
            if (primary) refreshWeaponPower(unit, primary.slot, unit[primary.slot+"属性"].power);
            if (secondary && (!primary || secondary.slot !== primary.slot)) refreshWeaponPower(unit, secondary.slot, unit[secondary.slot+"属性"].power);
        } else if (mode == "双枪") {
            refreshWeaponPower(unit, "手枪", unit.手枪属性.power);
            refreshWeaponPower(unit, "手枪2", unit.手枪2属性.power);
        } else {
            refreshWeaponPower(unit, mode, unit[mode+"属性"].power);
        }
    }

    /**
     * 计算武器的最终威力
     * 统一处理武器基础威力、被动技能倍率和额外加成倍率
     * 此方法可被UI显示和子弹生成逻辑共同使用，确保数据一致性
     *
     * 计算公式：finalPower = basePower * (1 + 倍率之和) + 固定加成
     * 采用"加法收集 → 最终乘算"模式，避免乘法叠加导致的数值膨胀
     *
     * @param parentRef   父级引用（单位对象）
     * @param weaponType  武器类型（"长枪"、"手枪"、"手枪2"、"刀"）
     * @param basePower   武器基础威力（weaponData.power）
     * @param isRay       可选，是否为射线子弹（默认 false）
     * @return 返回计算后的最终威力（不含伤害加成）
     */
    public static function calculateWeaponPower(parentRef:Object, weaponType:String, basePower:Number, isRay:Boolean, attackMode:String):Number {
        var passiveSkills:Object = parentRef.被动技能;

        // 预生成武器类型判断结果
        var isLongGun:Boolean = (weaponType == "长枪");
        var isPistol:Boolean = (weaponType == "手枪" || weaponType == "手枪2");
        // The slot stays a pistol. Only the declared single-wield profile borrows
        // long-gun firepower/bonuses; dual wield and off-hand shots stay ordinary.
        if (attackMode == undefined) attackMode = parentRef.攻击模式;
        var profile:Object = parentRef[weaponType + "属性"];
        if (weaponType == "手枪" && attackMode == "手枪"
            && profile.singleHandAttackBonusType == "长枪"
            && isFinite(Number(profile.singleHandPowerBonus))) {
            basePower += Number(profile.singleHandPowerBonus);
            isLongGun = true;
            isPistol = false;
        }

        // 收集所有倍率加成（加法叠加）
        var totalMultiplier:Number = 0;
        // 收集固定加成
        var flatBonus:Number = 0;

        // 枪械攻击被动技能
        if (passiveSkills && passiveSkills.枪械攻击 && passiveSkills.枪械攻击.启用) {
            var attackLevel:Number = passiveSkills.枪械攻击.等级 ? passiveSkills.枪械攻击.等级 : 0;
            if (isLongGun) {
                // 长枪: 基础50%倍率 + 每级3%
                totalMultiplier += 0.5 + attackLevel * 0.03;
                flatBonus += 30;
            } else if (isPistol) {
                // 手枪: 每级1.5%倍率
                totalMultiplier += attackLevel * 0.015;
                flatBonus += 20;
            }
        }

        // 额外攻击加成倍率（装备/buff等来源）
        if (isLongGun && parentRef.长枪额外攻击加成倍率) {
            totalMultiplier += parentRef.长枪额外攻击加成倍率;
        }
        if (isPistol && parentRef.短枪额外攻击加成倍率) {
            totalMultiplier += parentRef.短枪额外攻击加成倍率;
        }

        // 冲击连携被动技能的手枪火力加成：10%→20% 线性插值
        if (org.flashNight.arki.skill.SkillFeaturePolicy.isEnabled(parentRef, "impact_chain.pistol_power")) {
            if (isPistol && weaponType == "手枪") {
                var impactLv:Number = passiveSkills.冲击连携.等级 || 1;
                // 1级10%, 10级20%
                var pistolBonus:Number = 0.10 + (impactLv - 1) * (0.20 - 0.10) / 9;
                totalMultiplier += pistolBonus;
            }
        }

        // 枪械师被动技能的射线子弹火力加成：1级5%→10级25% 线性插值
        if (isRay && passiveSkills && passiveSkills.枪械师 && passiveSkills.枪械师.启用) {
            var gunslingerLv:Number = passiveSkills.枪械师.等级 || 1;
            // 1级5%, 10级25%
            var rayBonus:Number = 0.05 + (gunslingerLv - 1) * (0.25 - 0.05) / 9;
            totalMultiplier += rayBonus;
        }

        // 最终计算：basePower * (1 + 倍率之和) + 固定加成
        if(typeof parentRef.cf6UnitIdentity=="string")
            return org.flashNight.arki.scene.Cf6SoldierFirepower.calculate(parentRef,weaponType,basePower,totalMultiplier,flatBonus,isRay,isLongGun);
        return basePower * (1 + totalMultiplier) + flatBonus;
    }

    /**
     * 计算武器的最终击倒率（影响冲击力）
     * 统一处理武器基础击倒率和被动技能加成
     * 此方法可被UI显示和子弹生成逻辑共同使用，确保数据一致性
     *
     * 冲击力公式：冲击力 = 伤害值 × 50 ÷ 击倒率
     * 因此降低击倒率 = 提升冲击力
     *
     * @param parentRef     父级引用（单位对象）
     * @param weaponType    武器类型（"长枪"、"手枪"、"手枪2"）
     * @param baseImpact    武器基础击倒率（weaponData.impact）
     * @param weaponTypeTag 武器类型标签（来自XML的weapontype属性，如"霰弹枪"、"冲锋枪"等）
     * @return 返回计算后的最终击倒率
     */
    public static function calculateWeaponImpact(parentRef:Object, weaponType:String, baseImpact:Number, weaponTypeTag:String):Number {
        var finalImpact:Number = baseImpact;
        var passiveSkills:Object = parentRef.被动技能;

        // 冲击连携被动技能：冲击力加成
        if (passiveSkills && passiveSkills.冲击连携 && passiveSkills.冲击连携.启用) {
            var lv:Number = passiveSkills.冲击连携.等级 || 1;
            var isShotgun:Boolean = (weaponTypeTag == "霰弹枪");

            // 冲击力加成（加法叠加）
            var totalImpactBonus:Number = 0;

            // 基础冲击加成：20%→50% 线性插值
            // 适用范围：手枪2 + 霰弹长枪（补弱定位，避免长枪整体数值膨胀）
            if ((weaponType == "手枪2" || (weaponType == "长枪" && isShotgun))
                    && org.flashNight.arki.skill.SkillFeaturePolicy.isEnabled(parentRef, "impact_chain.offhand_impact")) {
                totalImpactBonus += 0.20 + (lv - 1) * (0.50 - 0.20) / 9;
            }

            // 霰弹枪额外冲击加成：固定50%（手枪/手枪2/长枪 霰弹枪可触发）
            if (isShotgun && org.flashNight.arki.skill.SkillFeaturePolicy.isEnabled(parentRef, "impact_chain.shotgun_impact")) {
                totalImpactBonus += 0.50;
            }

            // 应用冲击加成（降低击倒率 = 提升冲击力）
            if (totalImpactBonus > 0) {
                finalImpact = baseImpact / (1 + totalImpactBonus);
            }
        }

        return finalImpact;
    }

    /**
     * 计算武器的最终水平击退速度
     * 优先采用武器数据或调用方显式配置的 knockback（>= 0）；
     * 未显式配置时按方案 A1 分档：
     * - 手枪槽（"手枪"、"手枪2"）中的手枪/大威力手枪/冲锋枪/压制冲锋枪/特殊手枪：默认 14
     *   （借用手枪槽的霰弹枪、突击步枪、发射器、压制机枪、反器材武器保持默认 10）
     * - 长枪槽（"长枪"）中的冲锋枪/压制冲锋枪：默认 12
     * - 其余武器类型：默认 10
     *
     * @param parentRef     父级引用（单位对象）
     * @param weaponType    武器类型（"长枪"、"手枪"、"手枪2"）
     * @param baseKnockback 显式配置的水平击退速度（weaponData.knockback）
     * @param weaponTypeTag 武器类型标签（来自XML的weapontype属性，如"手枪"、"冲锋枪"等）
     * @return 返回计算后的水平击退速度
     */
    public static function calculateWeaponKnockback(parentRef:Object, weaponType:String, baseKnockback:Number, weaponTypeTag:String):Number {
        var explicitKb:Number = Number(baseKnockback);
        if (explicitKb >= 0 && isFinite(explicitKb)) {
            return explicitKb;
        }
        if (weaponType == "手枪" || weaponType == "手枪2") {
            if (weaponTypeTag == "霰弹枪"
                || weaponTypeTag == "突击步枪"
                || weaponTypeTag == "发射器"
                || weaponTypeTag == "压制机枪"
                || weaponTypeTag == "反器材武器") {
                return 10;
            }
            return 14;
        }
        if (weaponType == "长枪" && (weaponTypeTag == "冲锋枪" || weaponTypeTag == "压制冲锋枪")) {
            return 12;
        }
        return 10;
    }

    /**
     * 生成子弹属性对象
     * 根据武器类型、数据和额外参数生成完整的子弹属性配置
     *
     * @param parentRef   父级引用
     * @param weaponType  武器类型
     * @param weaponData  武器属性对象
     * @param extraParams 额外参数对象
     * @return 返回子弹属性对象
     */
    public static function generateBulletProps(parentRef:Object, weaponType:String, weaponData:Object, extraParams:Object, man:Object, field:String, existing:Object):Object {
        var bulletProps:Object = {};

        // 缓存常用的对象属性，减少重复查找
        var passiveSkills:Object = parentRef.被动技能;
        var isEnemy:Boolean = Boolean(parentRef.是否为敌人);

        // 缓存 weaponData 数组中各个关键数据，使用具名属性提高可读性
        var wd:Object = {
            霰弹值:         weaponData.split,
            子弹散射度:     weaponData.diffusion,
            子弹种类:       weaponData.bullet,
            子弹速度:       weaponData.velocity,
            子弹威力Base:   weaponData.power,
            Z轴攻击范围:    weaponData.bulletsize,
            击倒率:        weaponData.impact,
            水平击退速度:   weaponData.knockback
        };

        // 设置基础属性
        bulletProps.发射者 = parentRef._name;
        bulletProps.霰弹值 = wd.霰弹值;
        bulletProps.子弹散射度 = wd.子弹散射度;
        bulletProps.站立子弹散射度 = wd.子弹散射度;

        // 计算移动射击等级（如果启用则取等级，否则为0）
        var 移动射击等级:Number = (passiveSkills.移动射击 && passiveSkills.移动射击.启用 && passiveSkills.移动射击.等级)
                                ? passiveSkills.移动射击.等级 : 0;
        bulletProps.移动子弹散射度 = wd.子弹散射度 + 10 - 移动射击等级;

        bulletProps.子弹种类       = wd.子弹种类;
        var lightKey = extraParams.lightBinding != undefined ? extraParams.lightBinding : weaponData.lightBinding;
        if (typeof lightKey == "string") {
            bulletProps.lightBinding = lightKey;
            bulletProps.lightCastId = extraParams.lightCastId;
            bulletProps.lightSourceSlot = extraParams.lightSourceSlot != undefined ? extraParams.lightSourceSlot : weaponData.lightSourceSlot;
            bulletProps.lightFacing = extraParams.lightFacing;
        }
        bulletProps.ammoCost      = BulletTypeUtil.isVertical(wd.子弹种类) ? wd.霰弹值 : 1;

        // 补弹率（可选覆盖）：纵向联弹默认按本次实际射击间隔自适应推导补弹率
        // （全武器普及，无需配置；fillrate=auto 为历史 opt-in 写法，现等同缺省）。
        // 配置正数时为显式每帧补弹率，允许小数——发射端向上定点化至 1/4096，
        // 最小有效正数为 1/4096；<1 即隔帧补弹，帧内插值恒 ≤1 不会超出当帧位移
        var fillRate = weaponData.fillrate;
        if (fillRate != undefined && String(fillRate) != "auto") {
            var fillRateNum:Number = Number(fillRate);
            if (fillRateNum > 0) {
                bulletProps.每帧补弹数 = fillRateNum;
            }
        }
        bulletProps.子弹速度       = wd.子弹速度;
        bulletProps.Z轴攻击范围    = wd.Z轴攻击范围;
        if (weaponData.slugHitPowerRetention !== undefined) {
            bulletProps.slugHitPowerRetention = weaponData.slugHitPowerRetention;
        }

        // 计算子弹威力（使用统一的武器威力计算函数）
        var basePower:Number = wd.子弹威力Base;
        var bulletIsRay:Boolean = BulletTypeUtil.isRay(wd.子弹种类);
        bulletProps.子弹威力 = calculateWeaponPower(parentRef, weaponType, basePower, bulletIsRay);

        // 获取武器类型标签（weapontype），用于判断是否为霰弹枪、冲锋枪等特殊武器类型
        // weapontype 存储在武器数据对象中（如 长枪数据.weapontype），缺省回退 weaponData.weapontype
        var weaponDataKey:String = weaponType + "数据";
        var weaponTypeTag:String = (parentRef[weaponDataKey] && parentRef[weaponDataKey].weapontype != undefined)
            ? parentRef[weaponDataKey].weapontype
            : (weaponData ? weaponData.weapontype : null);

        // 仅非敌方霰弹枪登记组级分配；最终弹种仍由横向组装排除穿刺/透明弹。
        bulletProps.霰弹分配模式 = (!isEnemy && weaponTypeTag == "霰弹枪") ? 1 : 0;

        // 计算击倒率（使用统一的武器冲击力计算函数）
        bulletProps.击倒率 = calculateWeaponImpact(parentRef, weaponType, wd.击倒率, weaponTypeTag);

        // 计算水平击退速度（优先使用武器显式 knockback，缺省按手枪 14 / 长枪冲锋枪 12 / 其余 10 分档）
        var baseKnockback:Number = (extraParams && extraParams.水平击退速度 !== undefined)
            ? Number(extraParams.水平击退速度)
            : ((extraParams && extraParams.knockback !== undefined) ? Number(extraParams.knockback) : Number(wd.水平击退速度));
        bulletProps.水平击退速度 = calculateWeaponKnockback(parentRef, weaponType, baseKnockback, weaponTypeTag);

        // 换装/双枪武器槽显式固化「基础属性 + 当前武器槽属性」，避免 BulletInitializer 从单位通用字段跨手回填；
        // 无任何槽位或基础字段的旧版非换装敌人保持 legacy 回退。
        var hasSlotProjection:Boolean = (weaponType == "长枪" || weaponType == "手枪" || weaponType == "手枪2")
            && (parentRef.hasDressup === true
                || parentRef.基础伤害类型 !== undefined
                || parentRef.基础毒 !== undefined
                || parentRef.基础吸血 !== undefined
                || parentRef.基础击溃 !== undefined
                || parentRef.基础斩杀 !== undefined
                || hasOwnWeaponSlotTraits(parentRef, weaponType)
                || (weaponType == "手枪" && (parentRef.手枪2 !== undefined || hasOwnWeaponSlotTraits(parentRef, "手枪2")))
                || (weaponType == "手枪2" && (parentRef.手枪 !== undefined || hasOwnWeaponSlotTraits(parentRef, "手枪"))));

        projectWeaponTraits(bulletProps, parentRef, weaponType, weaponData, extraParams, hasSlotProjection);

        if (typeof parentRef.cf6UnitIdentity == "string") {
            if (man) {
                var source:Object = {slot:weaponType, template:existing || bulletProps, poison:bulletProps.毒};
                if (field == "子弹属性2") man.__cf6SecondaryPower = source;
                else man.__cf6PrimaryPower = source;
            }
            if (!bulletIsRay) org.flashNight.arki.scene.Cf6SoldierFirepower.applyPoison(parentRef,weaponType,bulletProps);
        }
        return bulletProps;
    }

    private static var SLOT_SCALAR_TRAITS:Array = ["毒", "吸血", "击溃", "斩杀"];

    /** 原位投影实际槽的发射者属性，保留调用者组装的威力、弹种、运动及射击窗口。 */
    public static function projectWeaponTraits(bulletProps:Object, parentRef:Object, weaponType:String,
                                               weaponData:Object, extraParams:Object, hasSlotProjection:Boolean):Void {
        // 未配置表现时保留技能已有的默认值；命中行为则始终以实际枪槽为准。
        if (weaponData.sound != undefined) bulletProps.声音 = weaponData.sound;
        if (weaponData.muzzle != undefined) bulletProps.发射效果 = weaponData.muzzle;
        if (weaponData.bullethit != undefined) bulletProps.击中地图效果 = weaponData.bullethit;
        if (weaponData.targethit != undefined) bulletProps.击中后子弹的效果 = weaponData.targethit;
        bulletProps.hitBehavior = weaponData.hitBehavior;

        // 纸娃娃槽的策略在装备投影时创建。旧单位或普通射击的显式参数走模板冷路径。
        var silence:Function = parentRef[weaponType + "消音策略"];
        if (extraParams.消音 !== undefined) {
            silence = SilenceStrategyFactory.create(extraParams.消音);
        } else if (silence === undefined && parentRef[weaponType + "消音"] != undefined) {
            silence = SilenceStrategyFactory.create(parentRef[weaponType + "消音"]);
        }
        bulletProps.消音策略 = silence;

        // 子弹固化实际发射武器的命中率，避免双枪两手都回退到单位最后一次写入的
        // generic 命中率。基础加成来自非武器装备，手枪/手枪2加成分别独立投影。
        var baseAccuracy:Number = Number(parentRef.基础命中率);
        if (baseAccuracy > 0 && isFinite(baseAccuracy)) {
            var baseAccuracyBonus:Number = Number(parentRef.基础命中加成);
            if (!isFinite(baseAccuracyBonus)) baseAccuracyBonus = 0;
            var weaponAccuracyBonus:Number = Number(parentRef[weaponType + "命中加成"]);
            if (!isFinite(weaponAccuracyBonus)) weaponAccuracyBonus = 0;
            bulletProps.命中率 = Math.max(
                baseAccuracy * (1 + (baseAccuracyBonus + weaponAccuracyBonus) / 100),
                DodgeHandler.HIT_RATE_LIMIT
            );
        } else if (isFinite(Number(parentRef.命中率))) {
            // 非纸娃娃旧单位没有基底字段时保持 legacy generic 回退。
            bulletProps.命中率 = Number(parentRef.命中率);
        }

        var explicitDamagePair:Boolean = weaponData.damageTypeAuthoritative === true;
        if (hasSlotProjection) {
            if (!explicitDamagePair) {
                if (extraParams.伤害类型) {
                    bulletProps.伤害类型 = extraParams.伤害类型;
                } else {
                    var slotDmgType:Object = parentRef[weaponType + "伤害类型"];
                    bulletProps.伤害类型 = slotDmgType
                        ? ((slotDmgType == "物理" && parentRef.基础伤害类型) ? parentRef.基础伤害类型 : slotDmgType)
                        : (parentRef.基础伤害类型 || "物理");
                }

                if (extraParams.魔法伤害属性 !== undefined) {
                    bulletProps.魔法伤害属性 = extraParams.魔法伤害属性;
                } else {
                    bulletProps.魔法伤害属性 = parentRef[weaponType + "魔法伤害属性"]
                        ? parentRef[weaponType + "魔法伤害属性"]
                        : parentRef.基础魔法伤害属性;
                }
            }

            var scalarKeys:Array = SLOT_SCALAR_TRAITS;
            var scalarCount:Number = scalarKeys.length;
            for (var si:Number = 0; si < scalarCount; si++) {
                var sKey:String = scalarKeys[si];
                var sTargetKey:String = (sKey == "击溃") ? "血量上限击溃" : sKey;
                var sVal:Number;
                if (extraParams[sKey] !== undefined) {
                    sVal = Number(extraParams[sKey]);
                    bulletProps[sTargetKey] = (isFinite(sVal) && sVal > 0) ? sVal : 0;
                } else {
                    var baseBonus:Number = Number(parentRef["基础" + sKey]);
                    var slotBonus:Number = Number(parentRef[weaponType + sKey]);
                    sVal = (isFinite(baseBonus) && baseBonus > 0 ? baseBonus : 0)
                        + (isFinite(slotBonus) && slotBonus > 0 ? slotBonus : 0);
                    bulletProps[sTargetKey] = sVal;
                }
            }

            var slotCritValue:Object = (extraParams.暴击 !== undefined) ? extraParams.暴击 : parentRef[weaponType + "暴击"];
            var slotCritFn:Function = slotCritValue ? ShootInitCore.createCritLogic(slotCritValue) : null;
            bulletProps.暴击 = slotCritFn;
            bulletProps.__slotBaseCrit = slotCritFn;
            bulletProps.slotWeaponProjected = true;
        } else {
            // 处理动态参数：伤害类型、魔法伤害属性、毒、吸血、击溃（击溃对应 bulletProps.血量上限击溃）
            var optionalKeys:Array = ["伤害类型", "魔法伤害属性", "毒", "吸血", "击溃"];
            for (var i:Number = 0; i < optionalKeys.length; i++) {
                var key:String = optionalKeys[i];
                var targetKey:String = (key == "击溃") ? "血量上限击溃" : key;
                if (extraParams[key]) {
                    bulletProps[targetKey] = extraParams[key];
                } else if (parentRef[weaponType + key]) {
                    bulletProps[targetKey] = parentRef[weaponType + key];
                }
            }

            // 处理暴击逻辑，使用严格检查以确保不漏掉 false 以外的有效值
            var critValue:Object = (extraParams.暴击 !== undefined) ? extraParams.暴击 : parentRef[weaponType + "暴击"];
            if (critValue) {
                bulletProps.暴击 = ShootInitCore.createCritLogic(critValue);
            }

            // 处理斩杀属性，确保数值有效后转换为 Number；非武器装备(项链/防具等)的基础斩杀与武器斩杀叠加
            var killValue:Object;
            if (extraParams.斩杀 !== undefined) {
                killValue = extraParams.斩杀;
            } else {
                var weaponSlay:Number = Number(parentRef[weaponType + "斩杀"]);
                if (isNaN(weaponSlay)) weaponSlay = 0;
                var baseSlay:Number = Number(parentRef.基础斩杀);
                if (isNaN(baseSlay)) baseSlay = 0;
                killValue = weaponSlay + baseSlay;
            }
            if (killValue && !isNaN(Number(killValue))) {
                bulletProps.斩杀 = Number(killValue);
            }
        }

        if (explicitDamagePair) {
            bulletProps.伤害类型 = weaponData.damagetype;
            bulletProps.魔法伤害属性 = weaponData.damagetype == "物理" ? undefined : weaponData.magictype;
        }
        // 旧无槽路径单独传递已裁定标记；重复投影时清除上一发的残留。
        if (explicitDamagePair && !hasSlotProjection) bulletProps.damageTypeAuthoritative = true;
        else delete bulletProps.damageTypeAuthoritative;
    }

    private static function hasOwnWeaponSlotTraits(parentRef:Object, slot:String):Boolean {
        return parentRef[slot + "伤害类型"] !== undefined
            || parentRef[slot + "魔法伤害属性"] !== undefined
            || parentRef[slot + "毒"] !== undefined
            || parentRef[slot + "吸血"] !== undefined
            || parentRef[slot + "击溃"] !== undefined
            || parentRef[slot + "暴击"] !== undefined
            || parentRef[slot + "斩杀"] !== undefined;
    }

    /**
     * 根据暴击参数生成暴击判断函数
     * 支持数值暴击率和特殊条件暴击（如满血暴击）
     *
     * @param critValue 数值（例如 20 表示 20% 暴击率）或字符串（例如 "满血暴击"）
     * @return 返回暴击判断函数
     */
    public static function createCritLogic(critValue:Object):Function {
        // 允许外部直接传入暴击判断函数（DressupInitializer 已将 XML 映射为函数的场景）
        if (typeof critValue == "function") {
            return Function(critValue);
        }
        if (!isNaN(Number(critValue))) {
            var critRate:Number = Number(critValue);
            return function(当前子弹:Object):Number {
                if (_root.成功率(critRate)) {
                    return 1.5;
                }
                return 1.0;
            };
        } else if (critValue == "满血暴击") {
            return function(当前子弹:Object):Number {
                if (当前子弹.hitTarget.hp >= 当前子弹.hitTarget.hp满血值) {
                    return 1.5;
                }
                return 1.0;
            };
        }
        return function(当前子弹:Object):Number {
            return 1.0;
        };
    }

    /**
     * 根据消音参数生成消音策略函数
     * 支持距离消音和概率消音
     *
     * @deprecated 此方法已被重构到 SilenceStrategyFactory.create()
     *            保留此方法仅为向后兼容，新代码请使用 SilenceStrategyFactory
     *
     * @param v 消音值（例如 300 表示距离，"50%" 表示概率）
     * @return 返回消音策略函数，签名：Function(shooter:Object, target:Object, distance:Number):Boolean
     *         返回true表示触发仇恨，false表示消音成功不触发
     *
     * @see org.flashNight.arki.unit.UnitComponent.Aggro.SilenceStrategyFactory#create
     */
    public static function createSilenceStrategy(v:Object):Function {
        // 委托给新的工厂类处理，保持向后兼容
        return SilenceStrategyFactory.create(v);
    }
    
    // ======================================================
    // 各武器初始化包装方法，兼容原调用方式
    // ======================================================
    
    /**
     * 初始化长枪
     * 为长枪武器创建标准配置并调用通用初始化方法
     * 
     * @param target    目标 MovieClip
     * @param parentRef 父级引用
     */
    public static function initLongGun(target:MovieClip, parentRef:Object):Void {
        var config:Object = {
            weaponType: "长枪",
            weaponData: parentRef.长枪属性,
            isDualGun : false,
            extraParams: {}
        };
        ShootInitCore.initWeaponSystem(target, parentRef, config);
    }
    
    /**
     * 初始化手枪
     * 为手枪武器创建标准配置并调用通用初始化方法
     * 
     * @param target    目标 MovieClip
     * @param parentRef 父级引用
     */
    public static function initPistol(target:MovieClip, parentRef:Object):Void {
        var config:Object = {
            weaponType: "手枪",
            weaponData: parentRef.手枪属性,
            isDualGun : false,
            extraParams: {}
        };
        ShootInitCore.initWeaponSystem(target, parentRef, config);
    }
    
    /**
     * 初始化手枪2
     * 为副手手枪创建标准配置并调用通用初始化方法
     * 
     * @param target    目标 MovieClip
     * @param parentRef 父级引用
     */
    public static function initPistol2(target:MovieClip, parentRef:Object):Void {
        var config:Object = {
            weaponType: "手枪2",
            weaponData: parentRef.手枪2属性,
            isDualGun : false,
            extraParams: {}
        };
        ShootInitCore.initWeaponSystem(target, parentRef, config);
    }
    
    /**
     * 初始化双枪
     * 创建双枪系统的完整配置并调用通用初始化方法
     * 包括主副手的所有特殊属性配置
     * 
     * @param target    目标 MovieClip
     * @param parentRef 父级引用
     */
    public static function initDualGun(target:MovieClip, parentRef:Object):Void {
        // 创建双枪配置：特殊属性统一由 generateBulletProps 按 "基础* + 槽位*" 投影，避免额外参数遮蔽非武器基础加成
        var config:Object = {
            weaponType     : "双枪",
            isDualGun      : true,
            mainWeaponData : parentRef.手枪属性,
            subWeaponData  : parentRef.手枪2属性,
            extraParams    : {}
        };

        /*
        _root.服务器.发布服务器消息(target._name + " 初始化双枪系统 " + parentRef + " " + 
        ObjectUtil.stringify(config));
        */

        // 调用通用初始化函数
        ShootInitCore.initWeaponSystem(target, parentRef, config);
    }
}
