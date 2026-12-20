import org.flashNight.arki.unit.*;
import org.flashNight.arki.unit.UnitComponent.Routing.*;

/**
 * StateTransitionPlan — unit.状态改变 的"决策计划"层
 *
 * 职责分层（自下而上）：
 *   StateTransitionCore   — 6 个真值表纯函数，零依赖
 *   StateTransitionPlan   — snapshot 字段提取 + buildPlan 组合 Core，纯函数
 *   StateTransition.apply — 拿 snapshot/plan，做副作用（gotoAndStop / executeJob / ...）
 *
 * 设计要点：
 * 1) snapshot(self) 一次性把 buildPlan 所需的 unit 字段 + _root.控制目标 + job override
 *    抽出来。job override 不走 RoutingIntent.getJobGotoOverride（方法调用 ~1340ns），
 *    inline 两行成员读（~330ns），同时拿到"流程纯净 + 性能最优"。
 * 2) buildPlan(snapshot, newStateName) 100% 纯函数：不读 _root、不调 instance method、
 *    不写 unit 字段，返回 plan:Object。
 * 3) Plan 是 union-like：earlyReturn=true 分支下其余决策字段保持 undefined；
 *    validatePlan() 静态断言这个不变式。
 *
 * AS2 strict 注意（见 [[feedback-as2-strict-function-param-dynamic-path]]）：
 *   snapshot 的形参 :MovieClip 仅对生产路径成立；testloader 路径用 untyped fake unit，
 *   编译期类型擦除，运行时一致。buildPlan 形参 :Object 兼容真实 snapshot 与 fake snapshot。
 */
class org.flashNight.arki.unit.UnitComponent.Routing.StateTransitionPlan {

    // ====================================================================
    // snapshot — 从 self + _root 一次性抽取 buildPlan 所需的全部值。
    // ====================================================================

    public static function snapshot(self:MovieClip):Object {
        // job override inline lookup —— 不调 RoutingIntent.getJobGotoOverride，
        // 直接 2 次成员读 + null check，省 1 次方法调用税。
        var job:Object = self.__stateTransitionJob;
        var jobOverride:String = null;
        if (job != undefined && job.gotoLabel != undefined) {
            jobOverride = job.gotoLabel;
        }

        var manRef:Object = self.man;
        var hasDynamicMan:Boolean = false;
        var hasUnifiedGunRig:Boolean = false;
        var hasAllowRunShoot:Boolean = false;
        if (manRef != undefined) {
            if (manRef.__isDynamicMan === true) hasDynamicMan = true;
            if (manRef.__unifiedGunRig === true) hasUnifiedGunRig = true;
            if (manRef.__allowRunShoot === true) hasAllowRunShoot = true;
        }

        return {
            name:             self._name,
            兵种:             self.兵种,
            攻击模式:         self.攻击模式,
            状态:             self.状态,
            __stateGotoLabel: self.__stateGotoLabel,
            飞行浮空:         self.飞行浮空,
            controlTarget:    _root.控制目标,
            hasDynamicMan:    hasDynamicMan,
            hasUnifiedGunRig: hasUnifiedGunRig,
            hasAllowRunShoot: hasAllowRunShoot,
            cowboyPistols: self.兵种=="主角-牛仔" && (self.攻击模式=="手枪" || self.攻击模式=="手枪2")
                && org.flashNight.arki.unit.Action.Shoot.GunRigPolicy.controls(self),
            usePersistentGun: PersistentGunMan.eligible(self),
            hasPersistentGunMan: self.__persistentGunToken != undefined && PersistentGunMan.matches(self),
            jobGotoOverride:  jobOverride
        };
    }

    // ====================================================================
    // buildPlan — 纯函数：snapshot + newStateName → plan
    //
    // plan 字段（union-like）：
    //   storeFlyState     : Boolean   总是定义
    //   earlyReturn       : Boolean   总是定义
    //   ───── 以下字段仅当 earlyReturn=false 时定义；earlyReturn=true 时为 undefined ─────
    //   attackMode        : String    self.攻击模式 兜底结果
    //   oldState          : String    snapshot.状态
    //   removeDynamicMan  : Boolean   是否需要 self.man.removeMovieClip()
    //   gotoLabel         : String    本次 gotoAndStop 实际帧标签
    //   transition        : Boolean   是否真发生 transition（gotoAndStop + executeJob）
    //   poseOnly          : Boolean   已证明保留同一静态 man 的四火器站走转换
    //   newLogicalState   : String    transition=true 时写入 self.状态 的值
    // ====================================================================

    public static function build(snapshot:Object, newStateName:String):Object {
        var plan:Object = {
            storeFlyState: false,
            earlyReturn:   false
        };

        plan.storeFlyState = StateTransitionCore.shouldStoreFlyState(
            snapshot.name, snapshot.controlTarget, newStateName, snapshot.攻击模式
        );

        if (StateTransitionCore.shouldEarlyReturnOnFlyingRun(snapshot.飞行浮空, newStateName)) {
            plan.earlyReturn = true;
            return plan;
        }

        plan.attackMode       = StateTransitionCore.resolveAttackMode(snapshot.攻击模式);
        plan.oldState         = snapshot.状态;
        plan.removeDynamicMan = snapshot.hasDynamicMan === true;

        var prevGotoLabel:String = StateTransitionCore.resolvePrevGotoLabel(
            snapshot.__stateGotoLabel, snapshot.状态
        );
        var isHeroMale:Boolean = (snapshot.兵种 === StateTransitionCore.HERO_KIND_MALE);
        // 短路：仅主角-男容器化场景 jobGotoOverride 才参与计算。
        // snapshot 已 inline lookup 拿到值（杂兵也读，无函数调用税），这里只是策略选择。
        var jobOverride:String = isHeroMale ? snapshot.jobGotoOverride : null;
        plan.gotoLabel = StateTransitionCore.resolveGotoLabel(
            newStateName, isHeroMale, jobOverride
        );
        var mode:String = plan.attackMode;
        plan.persistentGun = snapshot.usePersistentGun === true
            && (mode == "长枪" || mode == "手枪" || mode == "手枪2" || mode == "双枪")
            && (newStateName == mode + "站立" || newStateName == mode + "行走")
            && snapshot.jobGotoOverride == null;
        if (plan.persistentGun) plan.gotoLabel = StateTransitionCore.CONTAINER_LABEL;
        // 同一持法停留在同一主时间轴帧，站走蹲跑只切换牛仔的下身。
        var cowboy:Boolean=snapshot.cowboyPistols===true && snapshot.jobGotoOverride==null
            && (mode=="手枪" || mode=="手枪2" || mode=="双枪")
            && (newStateName==mode+"站立" || newStateName==mode+"行走"
                || newStateName==mode+"跑" || newStateName==mode+"蹲");
        if (cowboy) plan.gotoLabel="持枪"+mode;
        plan.transition = StateTransitionCore.shouldTransition(
            snapshot.状态, newStateName, prevGotoLabel, plan.gotoLabel
        );
        plan.newLogicalState = newStateName;

        var m:String = plan.attackMode;
        var firearm:Boolean = m == "长枪" || m == "手枪"
                           || m == "手枪2" || m == "双枪";
        var stand:String = m + "站立";
        var walk:String = m + "行走";
        var crouch:String = m + "蹲";
        var run:String = m + "跑";
        var isHeroStandWalk:Boolean = snapshot.兵种 == StateTransitionCore.HERO_KIND_MALE
            && ((snapshot.状态 == stand && newStateName == walk)
             || (snapshot.状态 == walk && newStateName == stand));
        var oldUnified:Boolean = snapshot.状态 == stand || snapshot.状态 == walk || snapshot.状态 == crouch
            || (snapshot.hasAllowRunShoot === true && snapshot.状态 == run);
        var newUnified:Boolean = newStateName == stand || newStateName == walk || newStateName == crouch
            || (snapshot.hasAllowRunShoot === true && newStateName == run);
        var isUnifiedRigPose:Boolean = snapshot.hasUnifiedGunRig === true
            && oldUnified && newUnified
            && snapshot.状态 != newStateName;
        plan.poseOnly = plan.transition
            && firearm
            && !snapshot.hasDynamicMan
            && snapshot.jobGotoOverride == null
            && prevGotoLabel == snapshot.状态
            && plan.gotoLabel == newStateName
            && (isHeroStandWalk || isUnifiedRigPose);

        // A verified opt-in dynamic man has an independent ordinary-object token.
        // Only same-mode standing/walking may keep it, including a repeated request
        // while its first frame is still becoming ready. Legacy dynamic bodies keep
        // their historical removal policy.
        plan.retainPersistentMan = snapshot.hasPersistentGunMan === true
            && ((plan.persistentGun && prevGotoLabel == StateTransitionCore.CONTAINER_LABEL
                && (snapshot.状态 == stand || snapshot.状态 == walk))
                || (cowboy && prevGotoLabel == plan.gotoLabel));
        if (plan.retainPersistentMan) {
            plan.removeDynamicMan = false;
            plan.poseOnly = plan.transition;
        } else if (plan.persistentGun) {
            // Equipment identity/late unload can invalidate a same-state body.
            // Recreate it even when the public logical/display labels match.
            plan.transition = true;
        }

        return plan;
    }

    // ====================================================================
    // validatePlan — 结构性不变式（仅测试用，生产不调）。
    // ====================================================================

    public static function validate(plan:Object):Boolean {
        if (plan == undefined) return false;
        if (plan.earlyReturn === true) {
            // earlyReturn 分支：除 storeFlyState/earlyReturn 外字段必须 undefined
            return plan.attackMode === undefined
                && plan.oldState === undefined
                && plan.removeDynamicMan === undefined
                && plan.gotoLabel === undefined
                && plan.transition === undefined
                && plan.poseOnly === undefined
                && plan.newLogicalState === undefined;
        }
        if (typeof plan.poseOnly != "boolean") return false;
        // 正常分支：transition=true 需要 gotoLabel/newLogicalState 非空
        if (plan.transition === true) {
            if (plan.gotoLabel == undefined || plan.gotoLabel === "") return false;
            if (plan.newLogicalState == undefined || plan.newLogicalState === "") return false;
        }
        return true;
    }
}
