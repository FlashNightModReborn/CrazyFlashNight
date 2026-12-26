import org.flashNight.arki.unit.Action.Skill.*;
import org.flashNight.arki.component.Buff.BuffManager;

/**
 * #396：释放事务与容器之间的局部执行凭据。普通 Object 身份不随 MovieClip 路径重用。
 * BuffManager 仍独占数值/层数/计时；此处仅持有本次执行、准入来源和空手威力快照。
 * 不订阅无身份 skillEnd，不新增逐帧任务、600/700 帧看门狗或第二套连招历史。
 */
class org.flashNight.arki.unit.Action.Skill.ComboExecution {
    /** 单次攻击链内限制切入一次的受限招式族（切招重挂容器不刷新额度）。 */
    private static var chainFamilies:Object = {
        次元斩:"次元斩", 追地祀:"次元斩",
        十六夜月华:"十六夜月华", 千山破晓钟:"十六夜月华", 双龙连斩:"十六夜月华",
        日曜三段突:"十六夜月华", 迅捷连斩:"十六夜月华",
        粉碎切割:"粉碎切割", 狂乱龙卷:"粉碎切割", 双旋轮切:"粉碎切割", 疾空旋风破:"粉碎切割"
    };

    /** 兵器普攻连招容器（含各段 *连招 标签）：期间禁止方向键翻转朝向，避免破坏后向搓招输入。 */
    public static function isBasicAttackContainer(unit:Object):Boolean {
        if (unit == null) return false;
        return String(unit.兵器攻击名).indexOf("连招") >= 0;
    }

    /** 冷兵器模组名 -> 对应进阶普攻解锁技能名。 */
    private static var advancedBasicAttackSkills:Object = {
        重斩:"重斩进阶模组", 直剑:"直剑进阶模组", 长枪:"长枪进阶模组",
        长柄:"长柄进阶模组", 长棍:"长棍进阶模组", 疾影:"疾影进阶模组"
    };

    /** 返回模组对应的进阶普攻解锁技能名；无进阶普攻的模组返回空串。 */
    public static function advancedBasicAttackSkill(module:String):String {
        if (module == null) return "";
        var skill = advancedBasicAttackSkills[module];
        return typeof skill == "string" ? String(skill) : "";
    }

    /**
     * 进阶普攻启用条件：已学习并启用「进阶模组开关」，且已学习并启用对应模组的解锁技能。
     * 不再检查刀剑攻击等级；未解锁/任一开关关闭时回到普通平A。
     */
    public static function isAdvancedBasicAttackEnabled(unit:Object, module:String):Boolean {
        if (unit == null) return false;
        var passive:Object = unit.被动技能;
        if (passive == null) return false;
        var globalSwitch:Object = passive["进阶模组开关"];
        if (globalSwitch == null || !globalSwitch.启用) return false;
        var skillName:String = advancedBasicAttackSkill(module);
        if (skillName == "") return false;
        var unlock:Object = passive[skillName];
        return unlock != null && unlock.启用 === true;
    }

    /** 月华族 DFA 通用命令按武器动作类型归一化为实际变体名。 */
    public static function normalizeYuehuaCommand(current:String, actionType:String):String {
        if (current == "十六夜月华" || current == "双龙连斩" || current == "迅捷连斩") {
            if (actionType == "狂野" || actionType == "重斩" || actionType == "棍棒") return "千山破晓钟";
            if (actionType == "长柄" || actionType == "长枪" || actionType == "长棍") return "日曜三段突";
            if (actionType == "直剑" || actionType == "迅捷") return "迅捷连斩";
            if (actionType == "双刀") return "双龙连斩";
            return "十六夜月华";
        }
        return current;
    }

    public static function chainFamily(actionName:String):String {
        var name:String = ComboEligibility.canonicalName(actionName);
        var family = chainFamilies[name];
        return typeof family == "string" ? String(family) : "";
    }

    public static function canEnterChainCommand(unit:Object, actionName:String):Boolean {
        if (!unit) return false;
        var family:String = chainFamily(actionName);
        if (family == "") return true;
        return !(unit.__comboChainUsed != null && unit.__comboChainUsed[family] === true);
    }

    public static function recordChainCommand(unit:Object, actionName:String, fromCommand:Boolean):Void {
        if (!unit || fromCommand !== true) return;
        var family:String = chainFamily(actionName);
        if (family == "") return;
        if (unit.__comboChainUsed == null) unit.__comboChainUsed = {};
        unit.__comboChainUsed[family] = true;
    }

    public static function resetChainCommands(unit:Object):Void {
        if (unit != null && unit.__comboChainUsed != null) {
            delete unit.__comboChainUsed;
        }
    }

    public static function canRelease(unit:Object):Boolean {
        if (!unit || unit.__comboReleasePending != null) return false;
        var manager:BuffManager = unit.buffManager;
        return manager == null || manager.canCommitImmediately();
    }

    /** 在 class activation 中完成扣费/失败撤销，不能依赖被 goto 卸载的旧 man 尾部代码。 */
    public static function release(unit:Object, skillName:String, skillLevel:Number, mpCost:Number,
                                   keyCode:Number, behavior:Function, fromCommand:Boolean):Boolean {
        if (!canRelease(unit)) return false;
        var name:String = ComboEligibility.canonicalName(skillName);
        var token:Object = {
            unit:unit, manager:unit.buffManager, skillName:name,
            style:ComboEligibility.detonationStyle(name),
            recordStyle:fromCommand === true ? ComboEligibility.commandStyle(name) : ComboEligibility.shortcutStyle(name),
            instance:null, fistMultiplier:1, routed:false, attached:false,
            recorded:false, failed:false, finished:false
        };
        // 旁路/兼容单位的时间轴没有本次容器凭据，不能凭名字冒充受控计层动作。
        if (unit._name != _root.控制目标 || unit.兵种 !== "主角-男") {
            token.recordStyle = "";
            token.style = "";
        }
        unit.__comboReleasePending = token;
        var previousKey = unit.技能按键值;
        unit.技能按键值 = keyCode;
        unit.temp_y = (unit.浮空 || unit.倒地) ? unit._y : 0;
        unit.mp -= mpCost;
        var behaviorReturned:Boolean = false;
        try {
            behavior.apply(unit, [skillName, skillLevel]);
            behaviorReturned = true;
        } finally {
            if (unit.__comboReleasePending === token) delete unit.__comboReleasePending;
            // 异常继续抛出，不留下永久释放锁；未提交执行仅撤销自己的准备与成本。
            if (!behaviorReturned && !token.attached) {
                try { fail(unit, token); }
                finally {
                    unit.mp += mpCost;
                    unit.技能按键值 = previousKey;
                }
            }
        }

        var expectsContainer:Boolean = unit.兵种 === "主角-男"
            && (token.routed || behavior === _root.技能函数.释放行为.默认);
        if (token.failed || (expectsContainer && !token.attached)) {
            fail(unit, token);
            // 只撤销本次已扣成本，不覆盖行为期间其他合法资源变化；QuickSkill 看 false 不起 CD。
            unit.mp += mpCost;
            unit.技能按键值 = previousKey;
            return false;
        }
        return true;
    }

    public static function routeStarted(unit:Object, skillName:String):Boolean {
        var token:Object = unit.__comboReleasePending;
        if (token != null) {
            if (token.skillName !== ComboEligibility.canonicalName(skillName) || token.routed) return false;
            token.routed = true;
            return !token.failed;
        }
        return canRelease(unit);
    }

    /** 在 attachMovie 之前安装爆发与 initObject；首帧/子 load 均拿到同一普通对象身份。 */
    public static function beforeAttach(unit:Object, kind:String, skillName:String, initObj:Object):Object {
        if (kind !== "skill") return null;
        var token:Object = unit.__comboReleasePending;
        if (token == null || !token.routed || token.skillName !== ComboEligibility.canonicalName(skillName)) return null;
        var manager:BuffManager = unit.buffManager;
        if (token.manager !== manager || (manager != null && !manager.canCommitImmediately())) {
            token.failed = true;
            return token;
        }
        // 同状态重挂也必须先结束旧执行；失败请求在进入此边界前尚未消费任何新层数。
        finishCurrent(unit);
        unit.__comboExecution = token;
        var existing:Object;
        if (token.style == "blade") {
            existing = BladeCombo.getCurrent(unit);
            token.instance = existing;
            token.instance = BladeCombo.beginDetonation(unit);
        }
        else if (token.style == "fist") {
            existing = FistCombo.getCurrent(unit);
            token.instance = existing;
            token.instance = FistCombo.beginDetonation(unit);
            if (token.instance != null) token.fistMultiplier = token.instance.getSkillMultiplier();
        }
        // begin 会同步兑现属性并触发既有回调。回调可能结束/接管本次执行，
        // 且发生在 RHS 返回、token.instance 赋值之前；此处必须用完整实例再撤销。
        if (token.failed || token.finished || unit.__comboExecution !== token
            || unit.buffManager !== token.manager || (existing != null && token.instance !== existing)) {
            fail(unit, token);
            return token;
        }
        initObj.__comboExecution = token;
        return token;
    }

    public static function afterAttach(unit:Object, token:Object, man:MovieClip):Void {
        if (token == null) return;
        if (man == undefined || token.failed || token.finished || unit.__comboExecution !== token) {
            fail(unit, token);
            return;
        }
        token.attached = true;
        // 引爆技从不先积层；成功挂载是主动指令/快捷栏计层的唯一提交点。
        if (!token.recorded && token.style == "") {
            token.recorded = true;
            if (token.recordStyle == "blade") BladeCombo.record(unit, token.skillName);
            else if (token.recordStyle == "fist") FistCombo.record(unit, token.skillName);
        }
    }

    private static function fail(unit:Object, token:Object):Void {
        token.failed = true;
        token.finished = true;
        if (unit.__comboExecution === token) delete unit.__comboExecution;
        if (unit.buffManager !== token.manager) return;
        // 不按 failed/finished 早退：开始回调首次撤销时 instance 可能尚未赋值；
        // rollback 自身检查同实例/引爆状态，重复调用不会触碰后继 Buff。
        if (token.style == "blade") BladeCombo.rollbackDetonation(unit, token.instance);
        else if (token.style == "fist") FistCombo.rollbackDetonation(unit, token.instance);
    }

    /** 只结束捕获的执行和 Buff；旧 onUnload 不得重新读取 unit 上的新执行身份。 */
    public static function finish(unit:Object, expected:Object):Void {
        if (expected == null || expected.finished) return;
        if (!expected.attached) {
            fail(unit, expected);
            return;
        }
        expected.finished = true;
        if (unit.__comboExecution === expected) delete unit.__comboExecution;
        if (unit.buffManager !== expected.manager) return;
        if (expected.style == "blade") BladeCombo.finish(unit, expected.instance);
        else if (expected.style == "fist") FistCombo.finish(unit, expected.instance);
    }

    /** 只在已接受的状态替换/单位销毁边界调用；不放在试探性的 suppressOldManUnload 中。 */
    public static function finishCurrent(unit:Object):Void {
        finish(unit, unit.__comboExecution);
    }

    /** 被动指令经过 attach 与跳跃派生门后提交；通知/DFA兜底/末帧不再各自记账。 */
    public static function recordPassive(unit:Object, skillName:String, fromCommand:Boolean):Void {
        // 回旋踢也被倒地受身复用；名字相同不等于普通搓招，来源由实际指令入口传递。
        if (fromCommand !== true || unit._name != _root.控制目标 || unit.兵种 !== "主角-男") return;
        var man:Object = unit.man;
        if (man == undefined || man.__comboPassiveRecorded === true) return;
        var name:String = ComboEligibility.canonicalName(skillName);
        // 见切/贯穿等有闪避阶段的动作挂载时不计层，等真实反击/攻击帧再提交。
        if (ComboEligibility.attackPhaseOnly(name)) return;
        var style:String = ComboEligibility.commandStyle(name);
        if (style == "blade" && org.flashNight.arki.unit.Action.Huofeng.HuofengRules.coldMode(unit)) {
            man.__comboPassiveRecorded = true;
            BladeCombo.record(unit, name);
        } else if (style == "fist" && unit.攻击模式 == "空手") {
            man.__comboPassiveRecorded = true;
            FistCombo.record(unit, name);
        }
    }

    /**
     * 见切/贯穿族只在真实攻击/反击帧提交一次计层。
     * - 见切族：后撤/闪避段（含首帧消弹弱判定）不计；见切后撤/疾影后撤从第13帧追斩起、
     *   微风拂柳/重架/交叠从第19帧反击斩起算。
     * - 贯穿突刺族：容器进入即攻击帧，按实际攻击弹提交。
     */
    public static function isAttackPhaseShot(skillName:String, shooter:Object):Boolean {
        var name:String = ComboEligibility.canonicalName(skillName);
        var man:Object = shooter != null ? shooter.man : null;
        if (name == "见切" || name == "见切后撤" || name == "疾影后撤") {
            var f1:Number = Number(man != null ? man._currentframe : NaN);
            return isFinite(f1) && f1 >= 13;
        }
        if (name == "微风拂柳" || name == "重架" || name == "交叠") {
            var f2:Number = Number(man != null ? man._currentframe : NaN);
            return isFinite(f2) && f2 >= 19;
        }
        return name == "贯穿突刺" || name == "飞跃砸击" || name == "疾影突进";
    }

    /**
     * 延后计层动作的统一提交点：空手二段追击在跨容器追击挂载成功后调用，
     * 见切反击/贯穿攻击在实际发弹时调用。同一动作容器只记一次，复用平A动画不计。
     */
    public static function recordFollowup(unit:Object, skillName:String):Void {
        if (!unit || unit._name != _root.控制目标 || unit.兵种 !== "主角-男") return;
        var man:Object = unit.man;
        if (man == undefined || man.__comboPassiveRecorded === true) return;
        var name:String = ComboEligibility.canonicalName(skillName);
        var style:String = ComboEligibility.followupStyle(name);
        if (style == "blade" && org.flashNight.arki.unit.Action.Huofeng.HuofengRules.coldMode(unit)) {
            man.__comboPassiveRecorded = true;
            BladeCombo.record(unit, name);
        } else if (style == "fist" && unit.攻击模式 == "空手") {
            man.__comboPassiveRecorded = true;
            FistCombo.record(unit, name);
        }
    }

    /** XFL/技能生产端唯一倍率入口；弹体只保存乘完的数值，不在命中端再次查询。 */
    public static function fistMultiplier(container:Object, expectedSkillName:String):Number {
        var token:Object = container.__comboExecution;
        if (token == null || token.finished || token.failed || token.style != "fist"
            || token.skillName !== expectedSkillName) return 1;
        var unit:Object = token.unit;
        if (unit.__comboExecution !== token || unit.buffManager !== token.manager
            || container._parent !== unit || token.instance == null || token.instance.isDestroyed()) return 1;
        return token.fistMultiplier;
    }
}
