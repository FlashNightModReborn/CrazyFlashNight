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

        var retiring:Object = self.man;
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
        } else {
            RoutingIntent.clearStateTransitionJob(self);
        }
    }
}
