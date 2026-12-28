import org.flashNight.arki.unit.Action.Shoot.WeaponAmmoRuntime;
import org.flashNight.arki.unit.Action.Shoot.FireCadenceState;
// 文件路径：org/flashNight/arki/unit/Action/Shoot/ShootCore.as

import org.flashNight.naki.DataStructures.*;
import org.flashNight.neur.Event.*;
import org.flashNight.neur.ScheduleTimer.EnhancedCooldownWheel;
import org.flashNight.arki.unit.UnitComponent.Targetcache.TargetCacheManager;
import org.flashNight.arki.unit.Action.Shoot.ReloadManager;
import org.flashNight.arki.unit.Action.Shoot.LongGunSubWeaponCore;

class org.flashNight.arki.unit.Action.Shoot.ShootCore {

    /** Do not expose world clicks as keyboard input to combos, skills or other weapons. */
    private static function triggerHeld(core:Object, flag:String):Boolean {
        if (core[flag]) return true;
        return core.__tacticalAimSession!=null && (flag=="动作A" || flag=="动作B")
            && org.flashNight.arki.unit.Action.Shoot.TacticalAimController.held(core,flag=="动作B");
    }

    // 缓存的参数对象，仅有两种配置：主手与副手（保持原样）
    public static var primaryParams:Object = {
        shootingStateName: "主手射击中",
        actionFlagName: "动作A",
        prefix: "",
        bulletAttrKeys: ["子弹属性"],
        shootBulletAttrKey: "子弹属性",
        gunPath: "枪.枪.装扮.枪口位置",
        taskName: "keepshooting",
        playerBulletField: "子弹数"
    };

    public static var secondaryParams:Object = {
        shootingStateName: "副手射击中",
        actionFlagName: "动作B",
        prefix: "2",
        bulletAttrKeys: ["子弹属性", "子弹属性2"],
        shootBulletAttrKey: "子弹属性2",
        gunPath: "枪2.枪.装扮.枪口位置",
        taskName: "keepshooting2",
        playerBulletField: "子弹数_2"
    };

    // 牛仔双枪单 J 键交替火控的副手通道：绑定动作A（及战术目镜左键），独立于原版 K 键副手。
    public static var cowboySecondaryParams:Object = {
        shootingStateName: "副手射击中",
        actionFlagName: "动作A",
        prefix: "2",
        bulletAttrKeys: ["子弹属性", "子弹属性2"],
        shootBulletAttrKey: "子弹属性2",
        gunPath: "枪2.枪.装扮.枪口位置",
        taskName: "keepshooting2",
        playerBulletField: "子弹数_2"
    };

    public static var subweaponParams:Object = {
        shootingStateName: "副武器射击中",
        actionFlagName: "动作B",
        prefix: "",
        bulletAttrKeys: ["副武器子弹属性"],
        shootBulletAttrKey: "副武器子弹属性",
        gunPath: "枪.枪.装扮.枪口位置",
        taskName: "keepshootingSubweapon",
        playerBulletField: "子弹数_2",
        weaponType: "长枪副武器",
        fireMethodName: "长枪副武器射击",
        preFireEventName: null,
        postShotEventName: "长枪副武器射击",
        emptyPolicy: "denyNoReload",
        useSemiAuto: false,
        useGunslinger: false,
        useGlobalRecoilTask: false,
        recoilPolicy: "aggregate"
    };

    /**
     * 全局缓存池：以 params 对象的 UID 作为键，存储解析后的配置
     */
    private static var _paramsCache:Object = {};

    /** 半自动锁属性名前缀，拼接 taskName 后存储在 core 上 */
    private static var SEMI_LOCK_PREFIX:String = "_semiLock_";

    /** 旧测试/扩展引用的空兼容表；生产不写全局强引用，期限只在单位通道。 */
    public static var _lastShotTimes:Object = {};

    private static var CADENCE_PREFIX:String = "_fireCadence_";

    /** 枪械师半自动：按键释放轮询任务属性名前缀（存储在 core 上） */
    private static var GUNSLINGER_RELEASE_POLL_PREFIX:String = "_gunslingerReleasePoll_";

    /** 枪械师半自动：连射链任务属性名前缀（存储在 core 上，避免污染 keepshooting/keepshooting2） */
    private static var GUNSLINGER_CHAIN_PREFIX:String = "_gunslingerChain_";

    /** 各射击通道的后摇 owner；普通对象身份不会随同路径 MovieClip 重建而重绑定。 */
    private static var RECOIL_LANE_PREFIX:String = "_shootRecoil_";

    /**
     * 根据枪械师等级计算半自动点按倍率
     * @param level 枪械师等级（1-10）
     * @return 点按倍率（1级=1.0，10级=0.85，线性插值）
     */
    public static function calcGunslingerTapMultiplier(level:Number):Number {
        if (level <= 0 || isNaN(level)) return 1.0;
        if (level >= 10) return 0.85;
        // 线性插值：1级=1.0，10级=0.85
        return 1.0 - (level - 1) * 0.15 / 9;
    }

    /**
     * 根据枪械师等级计算半自动连按倍率
     * @param level 枪械师等级（1-10）
     * @return 连按倍率（1级=1.5，10级=1.25，线性插值）
     */
    public static function calcGunslingerHoldMultiplier(level:Number):Number {
        if (level <= 0 || isNaN(level)) return 1.5;
        if (level >= 10) return 1.25;
        // 线性插值：1级=1.5，10级=1.25
        return 1.5 - (level - 1) * 0.25 / 9;
    }

    /**
     * 根据枪械师等级计算半自动后摇时间倍率
     * @param level 枪械师等级（1-10）
     * @return 后摇倍率（1级=1.0，10级=0.85，线性插值）
     */
    public static function calcGunslingerRecoilMultiplier(level:Number):Number {
        if (level <= 0 || isNaN(level)) return 1.0;
        if (level >= 10) return 0.85;
        // 线性插值：1级=1.0，10级=0.85
        return 1.0 - (level - 1) * 0.15 / 9;
    }

    private static function getParamsConfig(params:Object):Object {
        var uid:Number = Dictionary.getStaticUID(params);
        var config:Object = _paramsCache[uid];
        if (!config) {
            config = {
                shootingStateName:  params.shootingStateName,
                actionFlagName:     params.actionFlagName,
                prefix:             params.prefix,
                bulletAttrKeys:     params.bulletAttrKeys,
                shootBulletAttrKey: params.shootBulletAttrKey,
                taskName:           params.taskName,
                playerBulletField:  params.playerBulletField,
                gunPathArray:       params.gunPath.split("."),
                baseShootFrame:     "射击" + params.prefix
            };
            _paramsCache[uid] = config;
        }
        return config;
    }

    public static function createDefaultShootContext(core:Object, protagonist:Object, params:Object):Object {
        var attackMode:String = core.攻击模式;
        return {
            params: params,
            weaponType: (params.weaponType != null) ? params.weaponType : attackMode,
            fireMethodName: (params.fireMethodName != null) ? params.fireMethodName : attackMode + "射击",
            preFireEventName: (params.preFireEventName != undefined) ? params.preFireEventName : attackMode + "射击",
            postShotEventName: params.postShotEventName,
            interval: protagonist.射击速度,
            emptyPolicy: params.emptyPolicy,
            useSemiAuto: (params.useSemiAuto != false),
            useGunslinger: (params.useGunslinger != false),
            useGlobalRecoilTask: (params.useGlobalRecoilTask != false),
            recoilPolicy: params.recoilPolicy,
            blockOnReload: true
        };
    }

    /** Presentation ownership also gates queued fire callbacks after native input refresh. */
    public static function isPresentationControlled(core:Object):Boolean {
        return _root.gameworld.__combatAdmitted === false
            || core.__cf6VehicleOwner!==undefined || core.__cf6TraversalOwner!==undefined
            || core.__cf6ElevatorPoseOwner!==undefined || core.__d12TurretRooted === true;
    }
    public static function isAnyShooting(core:Object):Boolean {
        if (!core) return false;
        return Boolean(
            core[primaryParams.shootingStateName] ||
            core[secondaryParams.shootingStateName] ||
            core[subweaponParams.shootingStateName]
        );
    }

    private static function updateAggregateRecoil(core:Object):Void {
        var primary:Object = core[RECOIL_LANE_PREFIX + primaryParams.taskName];
        var secondary:Object = core[RECOIL_LANE_PREFIX + secondaryParams.taskName];
        var sub:Object = core[RECOIL_LANE_PREFIX + subweaponParams.taskName];
        core.射击最大后摇中 = !!(primary && primary.active || secondary && secondary.active || sub && sub.active);
    }

    private static function setLaneRecoil(core:Object, taskName:String, active:Boolean):Void {
        var laneProp:String = RECOIL_LANE_PREFIX + taskName;
        var lane:Object = core[laneProp];
        if (active) {
            if (lane == null) {
                lane = {taskName: taskName};
                core[laneProp] = lane;
            }
            lane.active = true;
        } else if (lane != null) {
            lane.active = false;
            EnhancedCooldownWheel.I().removeTaskByLabel(lane, "结束射击后摇");
        }
        ShootCore.updateAggregateRecoil(core);
    }

    /** 两手/副武器各持有自己的任务；null 状态名仅解除后摇，不提前释放全自动射速门。 */
    public static function scheduleRecoil(core:Object, taskName:String, delayMs:Number, shootingStateName:String):Void {
        ShootCore.setLaneRecoil(core, taskName, true);
        var lane:Object = core[RECOIL_LANE_PREFIX + taskName];
        EnhancedCooldownWheel.I().addOrUpdateTask(
            lane, "结束射击后摇", ShootCore._endSemiRecoil,
            delayMs, false, 0, [core, shootingStateName, lane]
        );
    }

    private static function resolveMagazineShot(core:Object, weaponType:String, context:Object):Number {
        if (context.shotOwner != null && context.shotOwner.value != null) {
            return context.shotOwner.value.shot;
        }
        return core[weaponType].value.shot;
    }

    private static function resolveMagazineCapacity(core:Object, weaponType:String, context:Object):Number {
        if (context.magazineCapacity != undefined) {
            return Number(context.magazineCapacity);
        }
        return Number(core[weaponType + "弹匣容量"]);
    }

    private static function resolveMagazineRemaining(core:Object, weaponType:String, bulletAttr:Object, context:Object):Number {
        if (typeof context.magazineRemainingProvider == "function") {
            return context.magazineRemainingProvider(core, weaponType, bulletAttr, context);
        }
        var capacity:Number = ShootCore.resolveMagazineCapacity(core, weaponType, context);
        var shot:Number = ShootCore.resolveMagazineShot(core, weaponType, context);
        return bulletAttr.ammoCost * (capacity - shot);
    }

    private static function resolveBulletAttr(core:Object, man:Object, config:Object, context:Object):Object {
        if (typeof context.bulletPropsProvider == "function") {
            return context.bulletPropsProvider(core, man, config, context);
        }
        return man[config.shootBulletAttrKey];
    }

    /**
     * 内核函数：处理持续射击的通用逻辑
     * @param core           当前作战对象（自机）
     * @param attackMode     攻击模式（用作方法名称拼接）
     * @param shootSpeed     射击速度
     * @param params         参数对象，包含各个包装函数不同的配置项：
     *   - shootingStateName: String, 如 "主手射击中" 或 "副手射击中"
     *   - actionFlagName   : String, 如 "动作A" 或 "动作B"
     *   - prefix           : String, 帧名称后缀（主手为空，副手为 "2"）
     *   - bulletAttrKeys   : Array, 需要重置角度偏移的子弹属性键，如 ["子弹属性"] 或 ["子弹属性", "子弹属性2"]
     *   - shootBulletAttrKey: String, 实际用于射击时的子弹属性键
     *   - gunPath          : String, 指定枪口位置的路径，如 "枪.枪.装扮.枪口位置"
     *   - taskName         : String, 帧计时器中任务的名称，如 "keepshooting" 或 "keepshooting2"
     *   - playerBulletField: String, 玩家界面中需要更新的子弹数属性，如 "子弹数" 或 "子弹数_2"
     * @param effectiveInterval 可选，本次射击的实际生效间隔（毫秒）。枪械师点按/连按等
     *                          与基础间隔不一致的场合传入；缺省回退 shootSpeed。
     *                          经 core.__pendingFireInterval 由 WeaponFireCore.executeShot
     *                          消费后盖戳到子弹属性（发射间隔毫秒），供纵向联弹推导补弹速率。
     * @return Boolean       返回是否处于持续射击状态
     */
    public static function continuousShoot(core:Object, attackMode:String, shootSpeed:Number, params:Object, effectiveInterval:Number, reportAccepted:Boolean, request:Object):Boolean {
        if(ShootCore.isPresentationControlled(core)) {ShootCore.cleanupLane(core,params,true);return false;}
        if (_root.暂停 || core.hp <= 0) return false;
        // 缓存常用全局对象和属性引用
        var root:Object = _root;
        var man:Object  = core.man;
        // 动作准入撤销须先结束本通道表现，不能被“尚在冷却”早退吞掉；正预算保留。
        if (man.换弹标签 || !man.射击许可标签
                || (attackMode == "长枪" && request == null && params === ShootCore.primaryParams
                    && core.unitAI != null && core.unitAI.data != null && typeof core.unitAI.data.permitsPrimaryShot == "function"
                    && !core.unitAI.data.permitsPrimaryShot())) {
            ShootCore.cleanupLane(core, params, true);
            return false;
        }
        var cadence:Object = ShootCore.getCadence(core, params);
        if (!ShootCore.prepareCadence(core, cadence, attackMode, shootSpeed, effectiveInterval)) return false;
        var preparedPoseToken:Object = null;
        try {

        var controlTarget:Object = root.控制目标;

        // 利用 Dictionary.getStaticUID 为 params 建立或获取缓存配置
        var uid:Number = Dictionary.getStaticUID(params);
        var config:Object = _paramsCache[uid];
        if (!config) {
            config = {
                shootingStateName:  params.shootingStateName,
                actionFlagName:     params.actionFlagName,
                prefix:             params.prefix,
                bulletAttrKeys:     params.bulletAttrKeys,
                shootBulletAttrKey: params.shootBulletAttrKey,
                taskName:           params.taskName,
                playerBulletField:  params.playerBulletField,
                gunPathArray:       params.gunPath.split("."),
                baseShootFrame:     "射击" + params.prefix
            };
            _paramsCache[uid] = config;
        }

        // 缓存配置中的关键字段到局部变量
        var shootStateName:String = config.shootingStateName;
        var actionFlagName:String = config.actionFlagName;
        var bulletAttrKeys:Array = config.bulletAttrKeys;
        var len:Number = bulletAttrKeys.length;

        // 只重置当前通道，不能释放另一只手的后摇。
        ShootCore.setLaneRecoil(core, config.taskName, false);
        // 根据当前状态预设角度偏移和动画帧名称
        var offset:Number = 0;
        var jumpFrameName:String = config.baseShootFrame;
        var isControlTarget:Boolean = (controlTarget === core._name);
        var dispatcher:EventDispatcher = core.dispatcher;
        if (isControlTarget && !core.上下移动射击) {
            if (core.下行) {
                offset = 30;
                jumpFrameName = "下射击" + config.prefix;
            } else if (request != null && request.kind == "stone" ? core.isRocketMode : core.上行) {
                offset = -30;
                jumpFrameName = "上射击" + config.prefix;
            }
        }

        // _root.发布消息(core.下行, core.上行, offset, jumpFrameName)

        // 更新所有需要重置的子弹属性角度偏移
        for (var i:Number = 0; i < len; i++) {
            man[bulletAttrKeys[i]].角度偏移 = offset;
        }

        // 预计算需要调用的函数和属性名
        var shootMethodName:String  = attackMode + "射击";
        var magazineCapName:String  = attackMode + "弹匣容量";

        // 执行射击逻辑
        core[shootStateName] = false;

        var fired:Boolean = false;
        var volleyRemain:Number = Number(cadence.volleyRemain);
        if (!(volleyRemain > 0) || !isFinite(volleyRemain)) volleyRemain = 0;
        volleyRemain = Math.floor(volleyRemain);
        cadence.volleyRemain = 0;
        var volleyTotal:Number = 1 + volleyRemain;
        var gunRef:Object = null;
        var bulletAttr:Object = null;
        var pointerShot:Boolean = false;
        for (var volleyIndex:Number = 0; volleyIndex < volleyTotal; volleyIndex++) {
            var followUp:Boolean = volleyIndex > 0;
            pointerShot = false;
            if (followUp) {
                // 同一次扣扳机内同步补射：每发仍独立扣弹/散射/表现，但复用同一通道当帧提交。
                if (_root.暂停 || core.hp <= 0 || ShootCore.isPresentationControlled(core)) break;
                if (man.换弹标签 || !man.射击许可标签) break;
                if (core[CADENCE_PREFIX + params.taskName] !== cadence || cadence.retired || cadence.clock !== _root.server) break;
                if (core[attackMode] == null || core[attackMode] !== cadence.candidateWeapon) break;
                cadence.busy = true;
                cadence.consumed = false;
                cadence.stopAfterCommit = false;
                cadence.weaponType = attackMode;
                cadence.candidateCount = cadence.count + 1;
            } else {
                pointerShot = request==null && core.__tacticalAimSession!=null
                    && (core.攻击模式=="双枪"
                        ? ((attackMode=="手枪" && params===ShootCore.primaryParams)
                            || (attackMode=="手枪2" && (params===ShootCore.secondaryParams || params===ShootCore.cowboySecondaryParams)))
                        : (core.攻击模式==attackMode && params===ShootCore.primaryParams))
                    && !core[actionFlagName] && ShootCore.triggerHeld(core,actionFlagName);
                if (!(request != null || core[actionFlagName] || pointerShot)) break;

                // Capture an ordinary identity before callbacks or prepare can retire
                // this placement. MovieClip path rebinding must not authorize a shot.
                preparedPoseToken = man.__gunPoseToken;
                dispatcher.publish(attackMode + "射击");
                // _root.发布消息(attackMode + "射击");
                // #530 仅本次键盘长枪主攻借出转身许可。不能让待机、借枪或副武器的姿势采样转身。
                var scope:Object = core.__tacticalAimSession;
                if (scope!=null && scope.scope!=null && preparedPoseToken!=null && !preparedPoseToken.retired
                        && attackMode=="长枪" && params===ShootCore.primaryParams && request==null
                        && !pointerShot && core.动作A && man.__gunPoseToken===preparedPoseToken && core.man===man) {
                    scope.turnToken=preparedPoseToken;
                } else scope=null;
                if (typeof man.prepareStandardShotPose == "function") man.prepareStandardShotPose(jumpFrameName);
                else man.gotoAndPlay(jumpFrameName);

                var turnLost:Boolean = scope!=null && scope.turnToken!==preparedPoseToken;
                if (scope!=null) scope.turnToken=null;
                if (turnLost || (preparedPoseToken != null && (preparedPoseToken.retired === true
                        || man.__gunPoseToken !== preparedPoseToken || core.man !== man))
                        || (man.__gunPoseProbe != null && man.__gunPoseProbe.ready !== true)) {
                    break;
                }

                // 利用缓存的 gunPathArray 快速获取枪口位置引用
                gunRef = man;
                var gunPath:Array = config.gunPathArray;
                var pathLen:Number = gunPath.length;
                for (var p:Number = 0; p < pathLen; p++) {
                    gunRef = gunRef[gunPath[p]];
                }
                // 调用具体射击方法，并将结果缓存
                var shootBulletAttrKey:String = config.shootBulletAttrKey;
                bulletAttr = man[shootBulletAttrKey];
                // Validate after preparation but before processShot can debit ammo or commit a weapon effect.
                if (pointerShot && (!ShootCore.triggerHeld(core,actionFlagName)
                        || bulletAttr.固定枪口方向===true || isFinite(bulletAttr.fixedRotation)
                        || org.flashNight.arki.unit.Action.Shoot.TacticalAimController.manualShotPoint(core,man,attackMode,true)==null)) {
                    break;
                }
            }
            // _root.发布消息(bulletAttr.子弹种类, bulletAttr.击中地图)
            // ShootingAngleCalculator 对左朝向射手会改写共享 bulletAttr.角度偏移（取反），
            // 同帧齐射复用同一 bulletAttr 时须逐发恢复本次姿态偏移，否则后续枪管角度翻转。
            for (var oi:Number = 0; oi < len; oi++) {
                man[bulletAttrKeys[oi]].角度偏移 = offset;
            }
            ShootCore.exposeCadence(core, cadence);
            var shotFired:Boolean = core[shootMethodName](gunRef, bulletAttr);
            if (core.__pendingFireCadence === cadence) {
                delete core.__pendingFireCadence;
                core.__pendingFireInterval = 0;
            }
            if (shotFired) fired = true;
            if (!shotFired || cadence.stopAfterCommit) {
                if (cadence.busy) ShootCore.finishCadence(core, cadence, false);
                break;
            }
        }
        if (cadence.busy) ShootCore.finishCadence(core, cadence, false);
        cadence.consumed = false;

        if (!fired) {
            core[shootStateName] = false;
            ShootCore.removeStoredTask(core, config.taskName);
            return false;
        }
        core[shootStateName] = !cadence.stopAfterCommit;
        if (core[shootStateName]) ShootCore.setLaneRecoil(core, config.taskName, true);

        // 更新弹匣剩余子弹数量
        var magazineRemaining:Number = bulletAttr.ammoCost * (core[magazineCapName] - core[attackMode].value.shot);
        dispatcher.publish("updateBullet", core, shootStateName, magazineRemaining, config.playerBulletField, attackMode);
        if (!cadence.stopAfterCommit && !core[shootStateName]) {
            ShootCore.scheduleRecoil(core, config.taskName, Math.min(shootSpeed, 300), null);
        } else if (core[shootStateName] && shootSpeed > 300) {
            ShootCore.scheduleRecoil(core, config.taskName, 300, null);
        }

        // 根据当前状态返回是否仍在持续射击中，并清理任务
        if (core[shootStateName]) {
            return true;
        }
        // 移除现有射击任务
        ShootCore.removeStoredTask(core, config.taskName);
        return reportAccepted === true && fired;
        } catch (error) {
            // Also cover pose/pre-fire callbacks after the lane was claimed.
            // A fire core that already committed creation made this lane idle;
            // finishCadence cannot discard that accepted phase a second time.
            try { ShootCore.finishCadence(core, cadence, false); }
            catch (cleanupError) { trace("[ShootCore] cadence cleanup fault: " + cleanupError); }
            throw error;
        } finally {
            // The ballistic pose is a synchronous sample. A rejected pointer,
            // empty transaction or delegated shot may have no pose receipt.
            if (preparedPoseToken!=null && !preparedPoseToken.retired && core.man===man
                    && man.__gunPoseToken===preparedPoseToken && typeof man.restoreGunPresentation=="function")
                man.restoreGunPresentation();
        }
    }

    public static function continuousShootAs(core:Object, context:Object, effectiveInterval:Number, reportAccepted:Boolean):Boolean {
        if(ShootCore.isPresentationControlled(core)) {ShootCore.cleanupLane(core,context.params,true);return false;}
        var root:Object = _root;
        var man:Object = (context.man != null) ? context.man : core.man;
        if (context.refreshManEachTick == true && context.__continuousShootStarted === true && core.man != null) {
            man = core.man;
            context.man = man;
        }
        context.__continuousShootStarted = true;
        if (context.shootingManFieldName != null) {
            core[context.shootingManFieldName] = man;
        }
        var params:Object = context.params;
        var config:Object = ShootCore.getParamsConfig(params);
        var shootStateName:String = config.shootingStateName;
        var actionFlagName:String = config.actionFlagName;
        var weaponType:String = context.weaponType;
        var interval:Number = (context.interval > 0) ? context.interval : effectiveInterval;
        if (_root.暂停 || core.hp <= 0) return false;
        if (man.换弹标签 || !man.射击许可标签
                || (weaponType == "长枪" && params === ShootCore.primaryParams
                    && core.unitAI != null && core.unitAI.data != null && typeof core.unitAI.data.permitsPrimaryShot == "function"
                    && !core.unitAI.data.permitsPrimaryShot())) {
            ShootCore.cleanupLane(core, params, true);
            return false;
        }
        var cadence:Object = ShootCore.getCadence(core, params);
        if (!ShootCore.prepareCadence(core, cadence, weaponType, interval, effectiveInterval)) return false;
        var preparedPoseToken:Object = null;
        try {
        ShootCore.setLaneRecoil(core, config.taskName, false);

        var offset:Number = 0;
        var jumpFrameName:String = config.baseShootFrame;
        var isControlTarget:Boolean = (root.控制目标 === core._name);
        var dispatcher:EventDispatcher = core.dispatcher;
        if (isControlTarget && !core.上下移动射击) {
            if (core.下行) {
                offset = 30;
                jumpFrameName = "下射击" + config.prefix;
            } else if (core.上行) {
                offset = -30;
                jumpFrameName = "上射击" + config.prefix;
            }
        }

        var bulletAttrKeys:Array = config.bulletAttrKeys;
        var len:Number = bulletAttrKeys.length;
        for (var i:Number = 0; i < len; i++) {
            if (man[bulletAttrKeys[i]] != null) {
                man[bulletAttrKeys[i]].角度偏移 = offset;
            }
        }

        core[shootStateName] = false;
        var fired:Boolean = false;
        var pointerShot:Boolean=weaponType=="长枪副武器" && params===ShootCore.subweaponParams
            && !core[actionFlagName] && ShootCore.triggerHeld(core,actionFlagName);
        if (core[actionFlagName] || pointerShot) {
            preparedPoseToken = man.__gunPoseToken;
            if (context.preFireEventName != null) {
                dispatcher.publish(context.preFireEventName, core, weaponType, context);
            }
            if (typeof man.prepareStandardShotPose == "function") man.prepareStandardShotPose(jumpFrameName);
            else man.gotoAndPlay(jumpFrameName);

            if ((preparedPoseToken != null && (preparedPoseToken.retired === true
                    || man.__gunPoseToken !== preparedPoseToken || core.man !== man))
                    || (man.__gunPoseProbe != null && man.__gunPoseProbe.ready !== true)) {
                ShootCore.finishCadence(core, cadence, false);
                ShootCore.removeStoredTask(core, config.taskName);
                return false;
            }

            var gunRef:Object = man;
            var gunPath:Array = config.gunPathArray;
            var pathLen:Number = gunPath.length;
            for (var p:Number = 0; p < pathLen; p++) {
                gunRef = gunRef[gunPath[p]];
            }

            var bulletAttr:Object = ShootCore.resolveBulletAttr(core, man, config, context);
            // 与主手同样在姿态准备后复核。未通过时不得进入副武器扣弹、付费和特效。
            if (pointerShot && (!ShootCore.triggerHeld(core,actionFlagName)
                    || bulletAttr.固定枪口方向===true || isFinite(bulletAttr.fixedRotation)
                    || org.flashNight.arki.unit.Action.Shoot.TacticalAimController.manualShotPoint(core,man,weaponType,true)==null)) {
                ShootCore.finishCadence(core,cadence,false);
                ShootCore.removeStoredTask(core,config.taskName);
                return false;
            }
            ShootCore.exposeCadence(core, cadence);
            fired = core[context.fireMethodName](gunRef, bulletAttr);
            ShootCore.finishCadence(core, cadence, fired);
            core[shootStateName] = fired && !cadence.stopAfterCommit;

            if (core[shootStateName]) {
                ShootCore.setLaneRecoil(core, config.taskName, true);
                if (context.postShotEventName != null) {
                    dispatcher.publish(context.postShotEventName, core, weaponType, bulletAttr, context);
                }
                // 单发/长间隔 lane 的动作状态不能跟完整射击间隔同寿命。
                // 射速门禁由同通道 due/manualDue 继续持有；这里只在上限到达时
                // 清 shootingState，让移动射击转向与最大后摇恢复。
                var shootingStateCapMs:Number = Number(context.shootingStateCapMs);
                if (!isNaN(shootingStateCapMs) && shootingStateCapMs > 0 && interval > shootingStateCapMs) {
                    ShootCore.scheduleRecoil(core, config.taskName, shootingStateCapMs, shootStateName);
                }
            }

            var magazineRemaining:Number = ShootCore.resolveMagazineRemaining(core, weaponType, bulletAttr, context);
            dispatcher.publish("updateBullet", core, shootStateName, magazineRemaining, config.playerBulletField, weaponType);
            if (fired && !cadence.stopAfterCommit && !core[shootStateName]) {
                ShootCore.scheduleRecoil(core, config.taskName, Math.min(interval, context.shootingStateCapMs > 0 ? Math.min(300, context.shootingStateCapMs) : 300), null);
            } else if (core[shootStateName] && context.useGlobalRecoilTask && interval > 300) {
                ShootCore.scheduleRecoil(core, config.taskName, 300, null);
            }
        }

        if (!fired) ShootCore.finishCadence(core, cadence, false);
        if (core[shootStateName]) {
            return true;
        }

        ShootCore.removeStoredTask(core, config.taskName);
        if (context.recoilPolicy == "aggregate") ShootCore.updateAggregateRecoil(core);
        return reportAccepted === true && fired;
        } catch (error) {
            try { ShootCore.finishCadence(core, cadence, false); }
            catch (cleanupError) { trace("[ShootCore] cadence cleanup fault: " + cleanupError); }
            throw error;
        } finally {
            if (preparedPoseToken!=null && !preparedPoseToken.retired && core.man===man
                    && man.__gunPoseToken===preparedPoseToken && typeof man.restoreGunPresentation=="function")
                man.restoreGunPresentation();
        }
    }

    /**
     * 处理射击的启动逻辑（主手/副手通用）
     *
     * 职责：
     * 1. 状态检查：射击中/换弹中状态快速返回
     * 2. 弹匣容量验证：触发自动换弹逻辑
     * 3. 射击许可检查：验证是否允许射击
     * 4. 启动持续射击任务：通过帧计时器驱动射击循环
     *
     * @param core         自机对象的 MovieClip 引用（通常为 this._parent）
     * @param protagonist  主角功能对象（包含换弹标签、射击速度等属性）
     * @param params       射击配置参数对象（主副手参数对象）
     *
     * @see ShootCore.continuousShoot  实际执行持续射击的核心逻辑
     * @see ShootCore.primaryParams    主手射击的标准配置
     * @see ShootCore.secondaryParams  副手射击的标准配置
     *
     * @example 典型调用方式（主手）：
     * ShootCore.startShooting(
     *     _parent,
     *     this,
     *     ShootCore.primaryParams
     * );
     *
     * @internal 关键流程说明：
     * 1. 通过 params.shootingStateName 获取当前武器的射击状态字段名
     * 2. 使用 attackMode 动态拼接弹匣容量字段（如"突击弹匣容量"）
     * 3. 当弹匣打空且满足条件时，调用 protagonist.开始换弹()
     * 4. 通过帧计时器添加持续射击任务，任务名由 params.taskName 定义
     * 5. 长射击间隔（>300ms）时添加后摇状态解除任务
     */

    public static function startShooting(
        core:Object,           // 自机对象（原 parent）
        protagonist:Object,       // 原主角函数对象（原 this）
        params:Object,            // 主副手参数（primaryParams/secondaryParams）
        request:Object            // 战技可携带一个本次调用独占的单发请求
    ):Void {
        if(ShootCore.isPresentationControlled(core)) {ShootCore.cleanupLane(core,params,true);return;}
        if (request != null && (request !== core.__borrowedLongGunShot || request.weapon !== core.长枪
                || core.攻击模式 != "长枪" || params !== primaryParams || request.man != null)) return;
        // 若正在该状态射击中或正在换弹，直接返回
        if (core[params.shootingStateName]) return;
        if (protagonist.换弹标签 && !ReloadManager.tryCancelForFire(protagonist, core, core.攻击模式)) return;

        // 半自动冷却检查：锁标记存储在 core 上，随 MC 生命周期自动释放
        var semiLockProp:String = SEMI_LOCK_PREFIX + params.taskName;
        // 空匣长按可换弹；有弹时仍要求普通半自动松键。

        // 缓存攻击模式与射击速度
        var attackMode:String = core.攻击模式;
        var interval:Number = protagonist.射击速度;
        // 弹匣容量键名
        var magazineCapName:String = attackMode + "弹匣容量";


        // 检查弹匣是否打空
        if (core[attackMode].value.shot >= core[magazineCapName]) {
            // 若剩余弹匣>0 或非控制目标，触发换弹
            // 枪械师战术换弹：0弹匣但回收池够免费换弹时也允许自动换弹
            if (protagonist.剩余弹匣数 > 0 || WeaponAmmoRuntime.reserve(core, attackMode) > 0 || _root.控制目标 != core._name
                || (core[attackMode + "属性"].reloadType != "tube"
                    && core.被动技能.枪械师 && core.被动技能.枪械师.启用
                    && ReloadManager.canTacticalFreeReload(core, attackMode, core.被动技能.枪械师.等级 || 1))) {
                protagonist.开始换弹();
            }
            return;
        }

        // 检查射击许可标签
        if (core[semiLockProp]) return;
        if (!protagonist.射击许可标签) {
            // _root.发布消息("主角函数.射击许可", "不允许射击");
            return;
        }

        ShootCore.startChannel(core, protagonist, params, attackMode, interval,
            protagonist.是否单发 && TargetCacheManager.findHero() === core, request);
    }

    public static function startShootingAs(
        core:Object,
        protagonist:Object,
        params:Object,
        context:Object
    ):Boolean {
        if(ShootCore.isPresentationControlled(core)) {ShootCore.cleanupLane(core,params,true);return false;}
        if (!context) {
            context = ShootCore.createDefaultShootContext(core, protagonist, params);
        }
        context.params = params;
        context.man = protagonist;
        if (context.weaponType == null) context.weaponType = params.weaponType;
        if (context.fireMethodName == null) context.fireMethodName = params.fireMethodName;
        if (context.interval <= 0) context.interval = protagonist.射击速度;

        if (core[params.shootingStateName]) return false;
        if (context.blockOnReload != false && protagonist.换弹标签) return false;

        var weaponType:String = context.weaponType;
        var currentShot:Number = ShootCore.resolveMagazineShot(core, weaponType, context);
        var magazineCapacity:Number = ShootCore.resolveMagazineCapacity(core, weaponType, context);
        if (currentShot >= magazineCapacity) {
            if (context.emptyPolicy == "denyNoReload") return false;
            if (protagonist.剩余弹匣数 > 0 || WeaponAmmoRuntime.reserve(core, weaponType) > 0 || _root.控制目标 != core._name
                || (core[weaponType + "属性"].reloadType != "tube"
                    && core.被动技能.枪械师 && core.被动技能.枪械师.启用
                    && ReloadManager.canTacticalFreeReload(core, weaponType, core.被动技能.枪械师.等级 || 1))) {
                protagonist.开始换弹();
            }
            return false;
        }

        if (!protagonist.射击许可标签) return false;

        var interval:Number = Number(context.interval);
        if (interval <= 0 || isNaN(interval)) interval = protagonist.射击速度;

        if (context.useSemiAuto != false || context.useGunslinger != false) {
            ShootCore.startShooting(core, protagonist, params);
            return false;
        }

        var cadence:Object = ShootCore.getCadence(core, params);
        if (ShootCore.isRateLimited(core, params.taskName, false) || core[params.taskName] != null) return false;
        cadence.mode = "auto";
        cadence.manual = true;
        cadence.context = context;
        cadence.weaponType = context.weaponType;
        if (!ShootCore.continuousShootAs(core, context, interval, true)) return false;
        if (core[params.shootingStateName] && !cadence.stopAfterCommit) ShootCore.scheduleCadence(core, cadence);
        return true;
    }

    /** 旧回调兼容入口：已经不再注册此回调，迟到调用无权清除新期限。 */
    public static function _clearRateLimit(key:String, owner:Object):Void {}

    /**
     * 栈外兼容 API：显式最小冷却归入同一通道，没有解锁任务，也不缩短既有预算。
     * 射击提交栈内的请求明确拒绝，不能覆盖该发尚未结算的 phase 候选。
     */
    public static function armRateLimit(core:Object, taskName:String, interval:Number):Void {
        var params:Object = taskName == secondaryParams.taskName ? secondaryParams :
            (taskName == subweaponParams.taskName ? subweaponParams : primaryParams);
        var lane:Object = ShootCore.getCadence(core, params);
        var now:Number = EnhancedCooldownWheel.nowGameFrame();
        if (lane.busy || !ShootCore.validFrame(now) || !lane.phase.prepare(interval, false)) return;
        var due:Number = now + lane.phase.candidateFrames;
        lane.phase.discard();
        if (due > lane.manualDue) lane.manualDue = due;
        if (due > lane.due) lane.due = due;
    }

    private static function retireRateLimit(core:Object, taskName:String):Void {
        var prop:String = CADENCE_PREFIX + taskName;
        var lane:Object = core[prop];
        if (lane == null) return;
        lane.retired = true;
        delete core[prop];
    }

    /** 最小间隔与松键两阶段共用一个普通对象身份，覆盖延迟回调和轮询。 */
    public static function armSemiLock(core:Object, taskName:String, interval:Number, actionFlagName:String):Void {
        var lockProp:String = SEMI_LOCK_PREFIX + taskName;
        var wheel:EnhancedCooldownWheel = EnhancedCooldownWheel.I();
        ShootCore._cleanupSemiLock(core, wheel, lockProp);
        var owner:Object = {};
        core[lockProp + "_owner"] = owner;
        core[lockProp] = true;
        owner.pendingId = wheel.addTask(ShootCore._onSemiCooldownDone, interval, false,
            core, lockProp, actionFlagName, owner);
    }

    /**
     * 半自动点射（burst>1）按住连发锁：lockMs 到期后若按键仍按住，自动再打下一组同帧点射；
     * 若已松键则仅清锁。与 armSemiLock 共用锁标记/owner 清理路径。
     */
    public static function armBurstLock(core:Object, taskName:String, interval:Number, actionFlagName:String, params:Object):Void {
        var lockProp:String = SEMI_LOCK_PREFIX + taskName;
        var wheel:EnhancedCooldownWheel = EnhancedCooldownWheel.I();
        ShootCore._cleanupSemiLock(core, wheel, lockProp);
        var owner:Object = {};
        core[lockProp + "_owner"] = owner;
        core[lockProp] = true;
        owner.pendingId = wheel.addTask(ShootCore._onBurstCooldownDone, interval, false,
            core, lockProp, actionFlagName, owner, params);
    }

    public static function _onBurstCooldownDone(core:Object, lockProp:String, actionFlagName:String, owner:Object, params:Object):Void {
        if (core[lockProp + "_owner"] !== owner) return;
        owner.pendingId = null;
        if (!core[lockProp]) return;
        delete core[lockProp];
        delete core[lockProp + "_owner"];
        if (core.hp <= 0 || params == null || !ShootCore.triggerHeld(core, actionFlagName)) return;
        var man:Object = core.man;
        if (man == null) return;
        ShootCore.startShooting(core, man, params, null);
    }

    /**
     * 半自动后摇结束回调：清除后摇状态和射击状态
     * @param core 自机对象
     * @param shootingStateName 射击状态属性名（如"主手射击中"）
     */
    public static function _endSemiRecoil(core:Object, shootingStateName:String, lane:Object):Void {
        if (!core) return;
        if (lane == null || core[RECOIL_LANE_PREFIX + lane.taskName] !== lane) return;
        if (shootingStateName != null) core[shootingStateName] = false;
        ShootCore.setLaneRecoil(core, lane.taskName, false);
    }
    /**
     * 半自动Phase1回调：最小射击间隔已过
     * 检查按键是否已释放。若已释放则立即解锁；
     * 若仍被按住则启动轮询，等待释放后再解锁。
     *
     * @param core           自机对象引用（MC重建后引用失效，锁属性随之消失）
     * @param lockProp       锁标记属性名（存储在 core 上）
     * @param actionFlagName 动作标志属性名（如"动作A"）
     */
    public static function _onSemiCooldownDone(core:Object, lockProp:String, actionFlagName:String, owner:Object):Void {
        if (core[lockProp + "_owner"] !== owner) return;
        owner.pendingId = null;
        if (!core[lockProp]) return; // MC已重建或被cleanup清理

        // 按键已释放，直接解锁
        if (!ShootCore.triggerHeld(core,actionFlagName)) {
            delete core[lockProp];
            delete core[lockProp + "_owner"];
            return;
        }

        // 按键仍被按住，启动轮询检测释放（~30fps频率）
        core[lockProp] = EnhancedCooldownWheel.I().addTask(
            ShootCore._pollRelease,
            33,
            true,
            core,
            lockProp,
            actionFlagName,
            owner
        );
        owner.pollId = core[lockProp];
    }

    /**
     * 半自动Phase2轮询：检测按键释放
     * 当按键释放（或core引用失效）时，清除冷却锁定并停止轮询
     *
     * @param core           自机对象引用
     * @param lockProp       锁标记属性名
     * @param actionFlagName 动作标志属性名
     */
    public static function _pollRelease(core:Object, lockProp:String, actionFlagName:String, owner:Object):Void {
        if (core[lockProp + "_owner"] !== owner) {
            if (owner.pollId != null) EnhancedCooldownWheel.I().removeTask(owner.pollId);
            return;
        }
        if (!ShootCore.triggerHeld(core,actionFlagName)) {
            var task = core[lockProp];
            delete core[lockProp];
            delete core[lockProp + "_owner"];
            if (task != null && typeof task == "number") {
                EnhancedCooldownWheel.I().removeTask(task);
            }
        }
    }

    /**
     * 枪械师半自动：按键释放轮询（用于取消连射链）
     *
     * @param core            自机对象引用
     * @param pollProp        轮询任务ID存储属性名（存储在 core 上）
     * @param chainTaskProp   连射链任务ID存储属性名（通常为 params.taskName）
     * @param actionFlagName  动作标志属性名（如"动作A"）
     */
    public static function _pollGunslingerRelease(
        core:Object,
        pollProp:String,
        chainTaskProp:String,
        actionFlagName:String,
        owner:Object
    ):Void {
        var taskName:String = chainTaskProp.substr(length(GUNSLINGER_CHAIN_PREFIX));
        // MovieClip 同路径重建会重绑定 core；旧 poll 只能退休自己，不能取消新单位的链。
        if (owner == null) return;
        if (core[CADENCE_PREFIX + taskName] !== owner || owner.retired) {
            if (owner.releasePollId != null) EnhancedCooldownWheel.I().removeTask(owner.releasePollId);
            owner.releasePollId = null;
            return;
        }
        if (ShootCore.triggerHeld(core,actionFlagName)) return;
        var lane:Object = core[CADENCE_PREFIX + taskName];
        if (lane != null) { lane.chain = false; lane.handoff = false; lane.phase.resetPhase(); }

        var wheel:EnhancedCooldownWheel = EnhancedCooldownWheel.I();

        // 1) 取消轮询自身
        var pollTaskId = core[pollProp];
        delete core[pollProp];
        if (pollTaskId != null && typeof pollTaskId == "number") {
            wheel.removeTask(pollTaskId);
        }
        owner.releasePollId = null;

        // 2) 取消连射链（若仍挂起）
        var chainTaskId = core[chainTaskProp];
        delete core[chainTaskProp];
        delete core[chainTaskProp + "_handoff"];
        if (chainTaskId != null && typeof chainTaskId == "number") {
            wheel.removeTask(chainTaskId);
        }
    }

    /** One bounded state per legal actor/channel; it is also the callback identity. */
    public static function getCadence(core:Object, params:Object):Object {
        var prop:String = CADENCE_PREFIX + params.taskName;
        var lane:Object = core[prop];
        if (lane == null || lane.clock !== _root.server) {
            if (lane != null) {
                lane.volleyRemain = 0;
                ShootCore.removeStoredTask(core, params.taskName);
                ShootCore.retireRateLimit(core, params.taskName);
            }
            lane = {params:params, phase:new FireCadenceState(), clock:_root.server,
                due:0, manualDue:0, lastFrame:-1, count:0, busy:false, chain:false,
                mode:"auto", manual:false, retired:false, volleyRemain:0};
            core[prop] = lane;
        }
        return lane;
    }

    private static function validFrame(frame:Number):Boolean {
        return typeof frame == "number" && (frame - frame) == 0 && frame >= 0 && frame < 9007199254680000;
    }

    // 只读已提交的射击节拍。射击动作标志在两发之间可能已清掉。
    // 这里不能调用 getCadence，它会建立通道、创建相位或清理旧任务。
    public static function isShotWindowQuiet(core:Object, frames:Number):Boolean {
        var now:Number = EnhancedCooldownWheel.nowGameFrame();
        if (core == null || !(frames > 0) || !ShootCore.validFrame(now)) return false;
        for (var i:Number = 0; i < 3; i++) {
            var config:Object = i == 0 ? primaryParams : (i == 1 ? secondaryParams : subweaponParams);
            var lane:Object = core[CADENCE_PREFIX + config.taskName];
            if (lane == null || lane.retired || lane.clock !== _root.server) continue;
            var last:Number = lane.lastFrame;
            if (lane.busy || !(last == -1 || (ShootCore.validFrame(last) && now - last >= frames))) return false;
        }
        return true;
    }

    /** continuous=true is reserved for the already-owned continuation, never a fresh manual press. */
    public static function isRateLimited(core:Object, taskName:String, continuous:Boolean):Boolean {
        var now:Number = EnhancedCooldownWheel.nowGameFrame();
        if (!ShootCore.validFrame(now)) return true;
        var lane:Object = core[CADENCE_PREFIX + taskName];
        if (lane == null || lane.clock !== _root.server) return false;
        return lane.busy || lane.lastFrame == now || now < (continuous ? lane.due : lane.manualDue);
    }

    /**
     * Equipment owns provider/state. evaluate is pure; committed runs only after actual dispatch.
     * Provider installation/removal is stack-external: an in-flight candidate retains its original owner.
     * committed runs after busy is released and may install the next provider without rescheduling this period.
     */
    public static function setIntervalProvider(core:Object, params:Object, weapon:Object, provider:Object):Boolean {
        if (weapon == null || typeof provider.evaluate != "function") return false;
        var lane:Object = ShootCore.getCadence(core, params);
        if (lane.busy) return false;
        if (lane.provider !== provider || lane.providerWeapon !== weapon) lane.count = 0;
        lane.provider = provider;
        lane.providerWeapon = weapon;
        return true;
    }

    public static function clearIntervalProvider(core:Object, params:Object, provider:Object):Void {
        var lane:Object = core[CADENCE_PREFIX + params.taskName];
        if (lane != null && !lane.busy && lane.provider === provider) {
            delete lane.provider; delete lane.providerWeapon;
        }
    }

    private static function prepareCadence(core:Object, lane:Object, weaponType:String, base:Number, effective:Number):Boolean {
        var now:Number = EnhancedCooldownWheel.nowGameFrame();
        if (!ShootCore.validFrame(now) || lane.retired || lane.busy || lane.lastFrame == now) return false;
        var manual:Boolean = lane.manual === true;
        if (now < (manual ? lane.manualDue : lane.due)) return false;
        var weapon:Object = core[weaponType];
        if (weapon == null) return false;
        var sameWeapon:Boolean = lane.weapon === weapon;
        var value:Number = base;
        var provider:Object = lane.provider;
        if (provider != null && lane.providerWeapon !== weapon) {
            delete lane.provider; delete lane.providerWeapon; provider = null;
        }
        var count:Number = sameWeapon ? lane.count + 1 : 1;
        if (provider != null) value = provider.evaluate(core, weaponType, base, now, count);
        // 同一通道可以切槽。仅当前槽位的绑定能调整本次标准发射，借用动作保留自身节拍。
        // 先报价，再统一处理增益、分数帧和失败回滚，不安装另一个计时器。
        var slots:Object = core.__gunShotBindings;
        var binding:Object = slots == null ? null : slots[weaponType];
        if (binding != null && binding.intervalForShot != null && binding.item === weapon
                && binding.active && lane.context == null && core.man != null) {
            value = binding.intervalForShot(binding.ref, core.man[lane.params.shootBulletAttrKey], value);
        }
        if (typeof value != "number" || (value-value) != 0 || !(value > 0) || !(base > 0)) return false;
        var stamp:Number = effective > 0 ? value * (effective / base) : value;
        var tap:Number = stamp;
        var next:Number = stamp;
        if (lane.mode == "hold") {
            var level:Number = core.被动技能.枪械师.等级 || 1;
            tap = value * calcGunslingerTapMultiplier(level);
            next = value * calcGunslingerHoldMultiplier(level);
        }
        var phase:FireCadenceState = lane.phase;
        // A late/blocked chain starts from this accepted frame: no catch-up debt.
        if (!phase.prepare(next, !manual && sameWeapon && lane.chain && now == lane.due)) return false;
        // 独立点按沿用旧毫秒→帧转换；动作脚本传入 n*1000/30 时不得多等一帧。
        var manualFrames:Number = Math.ceil(tap / (1000 / 30)) || 1;
        if (!(manualFrames > 0) || manualFrames > FireCadenceState.MAX_DELAY_FRAMES || (manualFrames-manualFrames)!=0) {
            phase.discard(); return false;
        }
        if (lane.mode == "tap") {
            phase.candidateFrames = manualFrames;
            phase.candidateRemainder = 0;
        }
        lane.weaponType = weaponType; lane.candidateWeapon = weapon; lane.candidateCount = count;
        lane.stopAfterCommit = false;
        lane.candidateFrame = now; lane.candidateManual = manualFrames;
        lane.candidateStamp = stamp; lane.busy = true; lane.consumed = false;
        return true;
    }

    private static function exposeCadence(core:Object, lane:Object):Void {
        core.__pendingFireCadence = lane;
        // Legacy equipment hooks may inspect this synchronous quote. It is always cleared on return.
        core.__pendingFireInterval = lane.candidateStamp;
    }

    /** Called by the emitter before any debit; an in-flight lane cannot be claimed twice. */
    public static function claimCadence(core:Object, weaponType:String):Object {
        var lane:Object = core.__pendingFireCadence;
        if (lane != null) {
            if (!lane.busy || lane.consumed || lane.stopAfterCommit || lane.weaponType != weaponType || lane.candidateWeapon !== core[weaponType]
                || core[CADENCE_PREFIX + lane.params.taskName] !== lane) return null;
            lane.consumed = true;
            delete core.__pendingFireCadence;
            return lane;
        }
        return null;
    }

    /** Authored actions retain the old integer conversion and join the same positive channel budget. */
    public static function claimDirectCadence(core:Object, weaponType:String, interval:Number):Object {
        // 单持手枪2由 _bindCoreFunctions 使用 primaryParams；只有双枪副手使用 secondary。
        var params:Object = weaponType == "手枪2" && core.攻击模式 == "双枪" ? secondaryParams :
            (weaponType == "长枪副武器" ? subweaponParams : primaryParams);
        var lane:Object = ShootCore.getCadence(core, params);
        var now:Number = EnhancedCooldownWheel.nowGameFrame();
        if (!ShootCore.validFrame(now) || lane.busy || lane.lastFrame == now || now < lane.manualDue
                || core.hp <= 0 || core[weaponType] == null) return null;
        if (!lane.phase.prepare(interval, false)) return null;
        var legacyFrames:Number = Math.ceil(interval / (1000 / 30)) || 1;
        // 不迁移旁路生产者的相位；如 Sheriff 的 8*1000/30 仍是 8 帧，不做 epsilon 吸附。
        lane.phase.candidateFrames = legacyFrames;
        lane.phase.candidateRemainder = 0;
        lane.weaponType = weaponType; lane.candidateWeapon = core[weaponType];
        lane.candidateCount = lane.weapon === lane.candidateWeapon ? lane.count + 1 : 1;
        lane.stopAfterCommit = false;
        lane.candidateFrame = now; lane.candidateManual = legacyFrames;
        lane.candidateStamp = interval; lane.busy = true; lane.consumed = true; lane.direct = true;
        return lane;
    }

    public static function finishCadence(core:Object, lane:Object, fired:Boolean):Void {
        if (lane == null || !lane.busy) return;
        if (core.__pendingFireCadence === lane) delete core.__pendingFireCadence;
        core.__pendingFireInterval = 0;
        var direct:Boolean = lane.direct === true;
        lane.busy = false; lane.direct = false; lane.manual = false;
        if (!fired || core[CADENCE_PREFIX + lane.params.taskName] !== lane || lane.retired) {
            lane.phase.discard(); lane.chain = false; return;
        }
        lane.phase.commit();
        if (core._aiAudit != null && core._arenaCalibrationUnit === true) {
            var audit:Object = core._aiAudit;
            if (audit.fires == 0) audit.firstFire = Math.max(0, _root.帧计时器.当前帧数 - audit.start);
            audit.fires++;
            if (core._aiTrial != null && audit.driver == "auto") core._aiTrial.recordShot(core);
            audit.silence = 0;
        }
        lane.lastFrame = lane.candidateFrame;
        lane.due = lane.lastFrame + lane.phase.plannedFrames;
        lane.manualDue = lane.lastFrame + lane.candidateManual;
        lane.chain = !direct && !lane.stopAfterCommit && lane.mode != "tap";
        lane.weapon = lane.candidateWeapon;
        lane.count = lane.candidateCount;
        var provider:Object = lane.provider;
        if (provider != null) {
            // 直射会绕过周期求值。派发回调也可能在本发结算期间替换装备。
            if (lane.providerWeapon !== lane.weapon || core[lane.weaponType] !== lane.weapon) {
                delete lane.provider;
                delete lane.providerWeapon;
            } else if (typeof provider.committed == "function") {
                provider.committed(core, lane.weaponType, lane.lastFrame, lane.count, lane.phase.intervalMs);
            }
        }
    }

    /** 单发提交入口：供 CowboyDualGunRig 等外部节拍器按精确帧数驱动双枪交替射击。 */
    public static function fireSingleChannel(core:Object, man:Object, params:Object, weaponType:String, intervalMs:Number):Boolean {
        if (ShootCore.isPresentationControlled(core)) { ShootCore.cleanupLane(core, params, true); return false; }
        if (_root.暂停 || core.hp <= 0 || man.换弹标签 || !man.射击许可标签) return false;
        var lane:Object = ShootCore.getCadence(core, params);
        if (ShootCore.isRateLimited(core, params.taskName, false)) return false;
        lane.mode = "tap";
        lane.manual = true;
        lane.handoff = false;
        lane.context = null;
        lane.weaponType = weaponType;
        var fired:Boolean = ShootCore.continuousShoot(core, weaponType, intervalMs, params, intervalMs, true, null);
        if (fired) {
            lane.stopAfterCommit = true;
            ShootCore.removeStoredTask(core, params.taskName);
            ShootCore.scheduleRecoil(core, params.taskName, Math.min(intervalMs, 300), params.shootingStateName);
        }
        return fired;
    }

    public static function startChannel(core:Object, man:Object, params:Object, weaponType:String,
            interval:Number, semi:Boolean, request:Object):Void {
        var lane:Object = ShootCore.getCadence(core, params);
        var burst:Number = (semi && request == null) ? ShootCore.resolveBurstCount(core, weaponType) : 1;
        var gs:Boolean = semi && burst <= 1 && core.被动技能.枪械师 && core.被动技能.枪械师.启用;
        var held:Boolean = lane.handoff && ShootCore.triggerHeld(core,params.actionFlagName);
        if (core[params.taskName] != null || core[GUNSLINGER_CHAIN_PREFIX + params.taskName] != null
            || lane.volleyRemain > 0
            || ShootCore.isRateLimited(core, params.taskName, held)) return;
        lane.mode = gs ? "hold" : (semi ? "tap" : "auto");
        lane.manual = !held; lane.handoff = false; lane.context = null;
        lane.weaponType = weaponType;
        var level:Number = gs ? (core.被动技能.枪械师.等级 || 1) : 1;
        var stamp:Number = interval * (gs ? (held ? calcGunslingerHoldMultiplier(level) : calcGunslingerTapMultiplier(level)) : 1);
        if (request != null) {
            request.man = man; request.template = man.子弹属性;
            if (request.template == null) return;
            var projectile:Object = {};
            for (var field:String in request.template) projectile[field] = request.template[field];
            request.projectile = projectile; man.子弹属性 = projectile;
        }
        lane.volleyRemain = burst > 1 ? burst - 1 : 0;
        var volleyOk:Boolean = ShootCore.continuousShoot(core, weaponType, interval, params, stamp, true, request);
        lane.volleyRemain = 0;
        if (!volleyOk || lane.stopAfterCommit) return;
        if (semi) {
            // XML interval 为等效单发间隔（平衡公式按每发间隔建模），burst 发同帧齐射，
            // 因此半自动扳机锁 = interval × burst，一次扣扳机打出 burst 发、整体节奏仍为 1/interval 发每秒。
            var lockMs:Number = Number(interval) * (burst > 1 ? burst : 1);
            ShootCore.scheduleRecoil(core, params.taskName, Math.min(interval, 300) * (gs ? calcGunslingerRecoilMultiplier(level) : 1), params.shootingStateName);
            if (!gs) {
                if (burst > 1 && request == null) ShootCore.armBurstLock(core, params.taskName, lockMs, params.actionFlagName, params);
                else ShootCore.armSemiLock(core, params.taskName, lockMs, params.actionFlagName);
            }
        }
        if (request != null) {
            lane.chain = false;
            lane.handoff = gs && ShootCore.triggerHeld(core,params.actionFlagName);
            if (lane.handoff) ShootCore.ensureHoldReleasePoll(core, params);
            ShootCore.scheduleRecoil(core, params.taskName, Math.min(interval,300), params.shootingStateName);
            return;
        }
        if (gs || !semi && core[params.shootingStateName]) ShootCore.scheduleCadence(core, lane);
    }

    /** 武器 data.burst 声明的点射发数；缺省/非法为 1，不影响既有一发一扣弹。 */
    public static function resolveBurstCount(core:Object, weaponType:String):Number {
        if (core == null || weaponType == null) return 1;
        var profile:Object = core[weaponType + "属性"];
        if (profile == null) return 1;
        var raw = profile.burst;
        if (raw == undefined || raw == null || raw === "") return 1;
        var count:Number = Number(raw);
        if (!isFinite(count) || !(count > 1)) return 1;
        count = Math.floor(count);
        if (count > 16) count = 16;
        return count > 1 ? count : 1;
    }

    private static function scheduleCadence(core:Object, lane:Object):Void {
        var params:Object = lane.params;
        var prop:String = lane.mode == "hold" ? GUNSLINGER_CHAIN_PREFIX + params.taskName : params.taskName;
        lane.taskProp = prop;
        if (core[prop] != null) EnhancedCooldownWheel.I().removeTask(core[prop]);
        core[prop] = EnhancedCooldownWheel.I().addGameFrameTask(ShootCore.cadenceTick,
            lane.due - EnhancedCooldownWheel.nowGameFrame(), [core, lane]);
        if (lane.mode == "hold") ShootCore.ensureHoldReleasePoll(core, params);
    }

    private static function ensureHoldReleasePoll(core:Object, params:Object):Void {
        var poll:String = GUNSLINGER_RELEASE_POLL_PREFIX + params.taskName;
        if (core[poll] == null) {
            var owner:Object = core[CADENCE_PREFIX + params.taskName];
            core[poll] = EnhancedCooldownWheel.I().addTask(ShootCore._pollGunslingerRelease,
                33, true, core, poll, GUNSLINGER_CHAIN_PREFIX + params.taskName, params.actionFlagName, owner);
            owner.releasePollId = core[poll];
        }
    }

    /** One reusable event-driven task; return its next integer delay only after successful emission. */
    public static function cadenceTick(core:Object, lane:Object):Number {
        var params:Object = lane.params;
        if (core[CADENCE_PREFIX + params.taskName] !== lane || lane.retired || lane.clock !== _root.server) return 0;
        var man:Object = core.man;
        if (core.hp <= 0 || !ShootCore.triggerHeld(core,params.actionFlagName) || ShootCore.isPresentationControlled(core)
                || lane.weapon !== core[lane.weaponType] || man.换弹标签 || !man.射击许可标签) {
            ShootCore.cleanupLane(core, params, true); return 0;
        }
        if (lane.mode == "hold" && !core.被动技能.枪械师.启用) {
            ShootCore.cleanupLane(core, params, true); return 0;
        }
        lane.manual = false;
        var interval:Number = core.攻击模式 == "双枪" ? man[params.prefix == "2" ? "副手射击速度" : "主手射击速度"] : man.射击速度;
        var effective:Number = lane.mode == "hold" ? interval * calcGunslingerHoldMultiplier(core.被动技能.枪械师.等级 || 1) : interval;
        var ok:Boolean = lane.context != null ? ShootCore.continuousShootAs(core, lane.context, lane.context.interval, true) :
            ShootCore.continuousShoot(core, lane.weaponType, interval, params, effective, true);
        if (!ok || lane.stopAfterCommit) { ShootCore.cleanupLane(core, params, true); return 0; }
        if (lane.mode == "hold") ShootCore.scheduleRecoil(core, params.taskName,
            Math.min(interval,300) * calcGunslingerRecoilMultiplier(core.被动技能.枪械师.等级 || 1), params.shootingStateName);
        return lane.phase.plannedFrames;
    }

    /**
     * 清理 core 上的半自动锁标记，并移除可能存在的轮询任务
     *
     * @param core     自机对象
     * @param wheel    定时器轮引用
     * @param lockProp 锁标记属性名
     */
    private static function _cleanupSemiLock(core:Object, wheel:EnhancedCooldownWheel, lockProp:String):Void {
        var owner:Object = core[lockProp + "_owner"];
        if (owner != null) {
            if (owner.pendingId != null) wheel.removeTask(owner.pendingId);
            if (owner.pollId != null) wheel.removeTask(owner.pollId);
        }
        delete core[lockProp + "_owner"];
        var val = core[lockProp];
        if (val != null) {
            if (typeof val == "number") wheel.removeTask(val);
            delete core[lockProp];
        }
    }

    /**
     * 移除存储在 core 上的射击循环任务，并同步删除任务 ID。
     *
     * EnhancedCooldownWheel 的重复任务不会消费回调返回值；
     * 停止射击必须显式 removeTask，否则会留下无法通过 core[taskName] 找回的循环任务。
     *
     * @param core     自机对象
     * @param taskName 任务 ID 存储属性名，如 "keepshooting" 或 "keepshooting2"
     */
    public static function removeStoredTask(core:Object, taskName:String):Void {
        if (!core) return;
        var taskId = core[taskName];
        if (taskId != null) {
            EnhancedCooldownWheel.I().removeTask(taskId);
            delete core[taskName];
        }
    }

    public static function cleanupLane(core:Object, params:Object, preserveCooldown:Boolean):Void {
        if (!core || !params) return;
        if (params === subweaponParams) LongGunSubWeaponCore.cancelPendingFire(core);
        var wheel:EnhancedCooldownWheel = EnhancedCooldownWheel.I();

        ShootCore.removeStoredTask(core, params.taskName);
        var cadence:Object = core[CADENCE_PREFIX + params.taskName];
        if (cadence != null) {
            cadence.volleyRemain = 0;
            cadence.chain = false;
            // committed/post-fire 回调也可能停止射击；外层不得在回调返回后复活此链。
            cadence.stopAfterCommit = true;
            if (!cadence.busy) cadence.phase.resetPhase();
            cadence.handoff = preserveCooldown && ShootCore.triggerHeld(core,params.actionFlagName) && cadence.mode == "hold";
            cadence.context = null;
            if (!cadence.busy && core.__pendingFireCadence === cadence) {
                delete core.__pendingFireCadence;
                core.__pendingFireInterval = 0;
            }
            // 活单位换姿/换形态不能清空尚有效的正预算；死亡/卸载身份另行退休。
            if (core.hp <= 0 || !ShootCore.validFrame(EnhancedCooldownWheel.nowGameFrame())) {
                ShootCore.retireRateLimit(core, params.taskName);
            }
        }
        if (!preserveCooldown || !ShootCore.triggerHeld(core,params.actionFlagName)) {
            _cleanupSemiLock(core, wheel, SEMI_LOCK_PREFIX + params.taskName);
        }
        var pollProp:String = GUNSLINGER_RELEASE_POLL_PREFIX + params.taskName;
        var chainProp:String = GUNSLINGER_CHAIN_PREFIX + params.taskName;
        if (core[pollProp] != null) wheel.removeTask(core[pollProp]);
        if (core[chainProp] != null) wheel.removeTask(core[chainProp]);
        delete core[pollProp];
        delete core[chainProp];
        delete core[chainProp + "_handoff"];
        if (cadence != null) cadence.releasePollId = null;
        if (cadence != null && cadence.handoff) ShootCore.ensureHoldReleasePoll(core, params);
        core[params.shootingStateName] = false;
        ShootCore.setLaneRecoil(core, params.taskName, false);
        delete core[RECOIL_LANE_PREFIX + params.taskName];
    }

    /**
     * 清理指定单位的所有射击相关任务
     * 用于在武器切换或刷新装扮时清理遗留的射击任务
     *
     * @param core 需要清理的单位对象
     */
    public static function stopForReload(core:Object):Void {
        ShootCore.cleanup(core, true);
    }

    public static function cleanup(core:Object, preserveCooldown:Boolean):Void {
        if (!core) return;

        if (core.__tacticalAimSession != null)
            org.flashNight.arki.unit.Action.Shoot.TacticalAimController.suspend(core);

        // 清理各射击 lane 任务
        ShootCore.cleanupLane(core, primaryParams, preserveCooldown);
        ShootCore.cleanupLane(core, secondaryParams, preserveCooldown);
        ShootCore.cleanupLane(core, subweaponParams, preserveCooldown);

        // 重置全局后摇标志
        core.射击最大后摇中 = false;
    }
}
