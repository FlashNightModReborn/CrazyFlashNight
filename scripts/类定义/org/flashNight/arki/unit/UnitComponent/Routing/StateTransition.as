import org.flashNight.arki.unit.*;
import org.flashNight.arki.unit.UnitComponent.Routing.*;

/**
 * StateTransition — `_root.主角函数.状态改变` 的 class 化编排
 *
 * 三层结构：
 *   StateTransitionCore   — 6 真值表纯函数
 *   StateTransitionPlan   — snapshot(self) + build(snapshot, newStateName) 纯函数决策
 *   StateTransition.apply — 拿 plan 执行副作用，是唯一持有 self 写权限的层
 *
 * 生产路径： `_root.主角函数.状态改变 = function(n) { StateTransition.apply(this, n); }`
 *
 * 测试路径：plain object spy + StateTransition.apply(u, "X")，跳过 _root.主角函数 facade。
 * 端到端契约（producer-set → 状态改变 → gotoAndStop → executeStateTransitionJob → callback）
 * 保持原行为不变，由 StateTransitionTest 覆盖。
 */
class org.flashNight.arki.unit.UnitComponent.Routing.StateTransition {
    private static var retiredManSerial:Number = 0;

    // #503 只处理已进入静态站立、从未就绪且没有运行钩子的失败持枪实例。
    // 此时同名 man 已经属于时间轴，不能对它执行清理，也不能清空单位的新射击任务。
    private static function releaseFailedGun(unit:MovieClip, token:Object):Void {
        if (token == null || token !== unit.__persistentGunToken || token.actor !== unit
                || !(unit.hp > 0) || token.retired || token.ready !== false || token.cowboy || unit.__gunRigUnavailable !== true
                || unit.兵种 != "主角-男" || unit._name != _root.控制目标 || _root.gameworld[_root.控制目标] !== unit
                || unit.__stateTransitionJob.callback != null || unit.__stateTransitionJob.gotoLabel != null) return;
        var mode:String = token.mode;
        if ((mode != "长枪" && mode != "手枪" && mode != "手枪2" && mode != "双枪")
                || unit.攻击模式 != mode || unit.状态 != mode + "站立" || unit.__stateGotoLabel != unit.状态
                || token.failure == null || token.failure.indexOf("init:true:false:") != 0
                || unit.__gunRigFault != mode + ":" + token.failure) return;
        var live:MovieClip = unit.man;
        var gun:MovieClip = unit.getInstanceAtDepth(0);
        if (live._parent !== unit || live._name != "man" || !(live.getDepth() < 0)
                || live.__isDynamicMan === true || live.__gunPoseToken != null
                || gun._parent !== unit || gun._name != "man" || gun.getDepth() != 0
                || gun.__gunPoseToken !== token || gun.__persistentGunMode != mode || gun.__isDynamicMan !== true
                || gun._currentframe != 1 || gun.__persistentGunRig != null || gun.__comboExecution != null || gun.onUnload != null
                || gun.onEnterFrame != null || gun.换弹标签 || gun.reloadFrameControlActive || gun.reloadFrameControlRequest) return;
        // 已有挂点的身体仍交给原有生命周期处理。
        for (var key:String in unit.dressupRegistry) {
            if (unit.dressupRegistry[key].manToken === token) return;
        }
        if (unit.__persistentGunToken !== token || unit.getInstanceAtDepth(0).__gunPoseToken !== token
                || gun.__gunPoseToken !== token || gun._parent !== unit || gun.getDepth() != 0) return;
        token.retired = true;
        delete unit.__persistentGunToken;
        var name:String;
        do { name = "__retiredMan" + (++retiredManSerial); } while (unit[name] != undefined);
        gun._name = name;
        gun.removeMovieClip();
    }

    public static function apply(self:MovieClip, newStateName:String):Void {
        // 1. 一次性 snapshot
        var snap:Object = StateTransitionPlan.snapshot(self);

        // 2. 纯函数 buildPlan
        var plan:Object = StateTransitionPlan.build(snap, newStateName);

        // 3. executor — 唯一持有 self 写权限和外部副作用调用权限的代码段
        if (plan.storeFlyState) {
            self.存储当前飞行状态("状态改变");
        }
        if (plan.earlyReturn) {
            return;
        }

        // 回退可能发生在同名旧技能仍等待卸载的帧。跨 goto 只捕获普通令牌。
        var failedGun:Object;
        if (self.__gunRigUnavailable === true && self.__persistentGunToken != null
                && snap.__stateGotoLabel == "容器" && snap.状态 == newStateName
                && plan.gotoLabel == newStateName && snap.jobGotoOverride == null) {
            failedGun = self.__persistentGunToken;
        }
        var retiring:Object = self.man;
        // #503 击倒中小跳，若同帧又被击倒，AVM1 的同名 man 仍可能是待卸载的静态身体。
        // 只认当前浮空来源实际占用的技能槽，沿用下方统一退役路径，不能删除时间轴或后继实例。
        if (plan.transition && !plan.removeDynamicMan && newStateName == "击倒" && plan.gotoLabel == "击倒"
                && snap.状态 == "技能" && snap.__stateGotoLabel == "容器" && snap.兵种 == "主角-男"
                && (self.技能名 == "小跳" || self.技能名 == "闪现")) {
            var source:Object = self.__air.sources.skillFloat;
            var skill:MovieClip = self.getInstanceAtDepth(0);
            if (source != null && skill.__skillFloatSource === source && skill.__isDynamicMan === true
                    && skill._parent === self && skill._name == "man" && skill.getDepth() == 0) {
                retiring = skill;
                plan.removeDynamicMan = true;
            }
        }
        var replacing:Boolean = (plan.transition && !plan.poseOnly) || plan.removeDynamicMan;
        // 已接受的交接先消费旧执行，不依赖被抑制或延迟的旧 onUnload。
        if (replacing && self.__tacticalAimSession!=null && self.__tacticalAimSession.comboRun!=null)
            org.flashNight.arki.unit.Action.Shoot.TacticalAimController.suspend(self);
        if (replacing) org.flashNight.arki.unit.Action.Skill.ComboExecution.finishCurrent(self);
        if (replacing && self.长枪副武器状态 != null && self.长枪副武器状态.pendingFire != null) {
            org.flashNight.arki.unit.Action.Shoot.LongGunSubWeaponCore.cancelPendingFire(self);
        }
        // An accepted skill transition owns the action. A refused/same-state request cannot retire a live firing lane.
        if (replacing && retiring != null && (newStateName == "技能" || newStateName == "战技")) {
            org.flashNight.arki.unit.Action.Shoot.ShootCore.cleanup(self, true);
        }
        if (replacing && retiring != null
                && (retiring.换弹标签 || retiring.reloadFrameControlActive || retiring.reloadFrameControlRequest)) {
            org.flashNight.arki.unit.Action.Shoot.ReloadManager.cancelReload(retiring, false);
        }
        self.攻击模式 = plan.attackMode;
        self.旧状态   = plan.oldState;

        if (replacing && retiring != null && retiring.__persistentGunMode != undefined) {
            PersistentGunMan.retire(self, retiring);
        }

        // AVM1 在卸载阶段才释放同名路径（#167）。落地从时间轴上的空手跳切入
        // 动态持枪时也须先让出 man。静态元件仍由下面的 gotoAndStop 自然卸下。
        if (plan.removeDynamicMan || (plan.persistentGun && !plan.retainPersistentMan)) {
            if (typeof retiring == "movieclip" && retiring._parent === self && retiring._name == "man") {
                var retiredName:String;
                do { retiredName = "__retiredMan" + (++retiredManSerial); }
                while (self[retiredName] != undefined);
                retiring._name = retiredName;
            }
            if (plan.removeDynamicMan) retiring.removeMovieClip();
        }

        self.__stateGotoLabel = plan.gotoLabel;

        if (plan.retainPersistentMan) {
            self.状态 = plan.newLogicalState;
            PersistentGunMan.updatePose(self);
            self.读取当前飞行状态();
            RoutingIntent.clearStateTransitionJob(self);
            if (plan.transition) org.flashNight.arki.scene.Cf6SoldierSignals.playerState(self, plan.newLogicalState);
            return;
        }
        if (plan.poseOnly && snap.hasUnifiedGunRig && !snap.hasDynamicMan
                && typeof self.man.syncCowboyBodyState == "function") {
            self.状态 = plan.newLogicalState;
            self.man.syncCowboyBodyState();
            self.读取当前飞行状态();
            RoutingIntent.clearStateTransitionJob(self);
            if (plan.transition) org.flashNight.arki.scene.Cf6SoldierSignals.playerState(self, plan.newLogicalState);
            return;
        }

        if (plan.transition) {
            self.状态 = plan.newLogicalState;
            self.gotoAndStop(plan.gotoLabel);
            self.读取当前飞行状态();
            if (plan.persistentGun && !PersistentGunMan.enter(self, plan.attackMode)) {
                // Missing native candidate is an explicit return to the maintained
                // author timeline, never a half-ready persistent body.
                self.__stateGotoLabel = plan.newLogicalState;
                self.gotoAndStop(plan.newLogicalState);
            }
            RoutingIntent.executeStateTransitionJob(self);
            if(self.状态===plan.newLogicalState)
                org.flashNight.arki.scene.Cf6SoldierSignals.playerState(self,plan.newLogicalState);
            if (failedGun != null) releaseFailedGun(self, failedGun);
        } else {
            RoutingIntent.clearStateTransitionJob(self);
        }
    }
}
