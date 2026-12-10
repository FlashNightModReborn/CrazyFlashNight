import org.flashNight.arki.component.Buff.*;
import org.flashNight.arki.component.Buff.Component.TimeLimitComponent;

/**
 * #396 D1/D2：每个实例持有最长无重复后缀（最多五招），所有合法计层出招续 600 游戏帧。
 * 常态每层 +2% 刀属性.power；D4 引爆在同一实例上改为每层 +4%，不与常态相叠。
 * 引爆存活由 ComboExecution 的真实执行身份负责，旧倒计时暂停且不投影为爆发时长。
 */
class org.flashNight.arki.unit.Action.Skill.BladeCombo extends MetaBuff {
    private static var ID:String = "skill.weapon.bladeCombo";
    private static var RATE:Number = 0.02;
    private static var DETONATE_RATE:Number = 0.04;
    private static var MAX_STACKS:Number = 20;
    private static var DURATION:Number = 600;

    public var count:Number;
    private var first:String;
    private var second:String;
    private var third:String;
    private var fourth:String;
    private var streak:Number;
    private var detonated:Boolean;
    private var consumed:Boolean;
    private var comboTimer:TimeLimitComponent;
    private var injectedPodId:String;

    public function BladeCombo(stacks:Number, perStackRate:Number, isDetonate:Boolean) {
        super([new PodBuff("刀属性.power", BuffCalculationType.MULTIPLY,
                          1 + stacks * (isDetonate ? DETONATE_RATE : RATE))],
              [new TimeLimitComponent(DURATION)], 0);
        count = stacks;
        streak = 0;
        detonated = isDetonate === true;
        consumed = false;
        comboTimer = super.getPrimaryTimer();
        if (detonated) comboTimer.pause();
        refreshHud();
    }

    /** 爆发没有固定 600/700 帧上限；HUD 不得把暂停的常态倒计时冒充技能时长。 */
    public function getPrimaryTimer():TimeLimitComponent {
        return detonated ? null : super.getPrimaryTimer();
    }

    public function isDetonated():Boolean { return detonated; }

    private function refreshHud():Void {
        if (detonated) {
            hudInfo = {name:"冷兵器连携·引爆", polarity:"benefit", stacks:count, icon:"buff_combo_blade_detonate",
                description:"本次技能刀威力 +" + (count * 4) + "%（" + count + " 层，每层 4%，替代常态加成）。执行结束或中断后清空。"};
        } else {
            hudInfo = {name:"冷兵器连携", polarity:"benefit", stacks:count, icon:"buff_combo_blade",
                description:"刀威力 +" + (count * 2) + "%（" + count + " 层，每层 2%，上限 20 层）。连续不同招式越多叠层越快，单次最多 +4；同招不加层，合法计层出招均续时 20 秒。"};
        }
    }

    /** 到期的 PENDING_DEACTIVATE 也已失效，不允许因仍能按 ID 查到而续活旧历史。 */
    public static function getCurrent(unit:Object):BladeCombo {
        var manager:BuffManager = unit.buffManager;
        if (!manager) return null;
        var current:BladeCombo = BladeCombo(manager.getBuffById(ID));
        if (current && current.consumed && manager.canCommitImmediately()) {
            manager.update(0);
            current = BladeCombo(manager.getBuffById(ID));
        }
        if (!current || current.consumed || current.isDestroyed() || current.getCurrentState() != 1) return null;
        if (!current.detonated && !(current.comboTimer.getRemaining() > 0)) return null;
        return current;
    }

    /** 火凤虚拟刀只投影本 Buff 已提交的 Pod 权威值，不复制叠层/爆发公式。 */
    public static function virtualPowerMultiplier(unit:Object):Number {
        var current:BladeCombo = getCurrent(unit);
        return current ? PodBuff(current.getChildBuff(0)).getValue() : 1;
    }

    /** 资格由入口提交；此方法每次调用代表一次已经成功的计层动作。 */
    public static function record(unit:Object, skill:String):Void {
        var manager:BuffManager = unit.buffManager;
        if (!manager || !skill || !manager.canCommitImmediately()) return;
        var old:BladeCombo = getCurrent(unit);
        if (old && old.detonated) return;
        var suffix:Number = 1;
        var stacks:Number = 1;
        if (old) {
            // 最近四招标量槽；最多四次名称比较，不为历史分配 Array/Map。
            var gap:Number = skill == old.first ? 1 : skill == old.second ? 2 : skill == old.third ? 3 : skill == old.fourth ? 4 : 5;
            suffix = old.streak + 1;
            if (suffix > gap) suffix = gap;
            if (suffix > 5) suffix = 5;
            stacks = old.count + suffix - 1;
            if (stacks > MAX_STACKS) stacks = MAX_STACKS;
        }
        var next:BladeCombo = old && old.count == stacks ? old : new BladeCombo(stacks, RATE, false);
        if (old) {
            // 逆序写入保证 next === old（同招或满层）时也保留正确历史。
            next.fourth = old.third;
            next.third = old.second;
            next.second = old.first;
        }
        next.first = skill;
        next.streak = suffix;
        if (next !== old) manager.addBuffImmediate(next, ID);
        else next.comboTimer.setRemaining(DURATION);
    }

    /** 只在执行提交边界调用；原位切换使 attach 失败可恢复同一正常实例。 */
    public static function beginDetonation(unit:Object):BladeCombo {
        var manager:BuffManager = unit.buffManager;
        if (!manager || !manager.canCommitImmediately()) return null;
        var current:BladeCombo = getCurrent(unit);
        if (!current || current.detonated || !(current.count > 0)) return null;
        current.detonated = true;
        current.comboTimer.pause();
        if (!current.setRate(manager, DETONATE_RATE)) {
            current.detonated = false;
            current.comboTimer.resume();
            return null;
        }
        if (manager.getBuffById(ID) !== current || current.consumed || current.isDestroyed()) return null;
        current.refreshHud();
        return current;
    }

    /** 同一 Meta 的模板与注入 Pod 同步，保留现役 BuffManager 的乘区聚合/路径回绑。 */
    private function setRate(manager:BuffManager, rate:Number):Boolean {
        if (injectedPodId == null) {
            var ids:Array = manager.getInjectedPodIds(getId());
            if (ids.length != 1) return false;
            injectedPodId = ids[0];
        }
        if (manager.getBuffById(injectedPodId) == null) return false;
        var value:Number = 1 + count * rate;
        PodBuff(getChildBuff(0)).setValue(value);
        return manager.setPodBuffValue(injectedPodId, value);
    }

    /** 仅撤销尚未提交的同一次执行；不重置层数、四槽历史或常态剩余时间。 */
    public static function rollbackDetonation(unit:Object, expected:BladeCombo):Boolean {
        var manager:BuffManager = unit.buffManager;
        if (!manager || !manager.canCommitImmediately() || !expected || expected.consumed
            || expected.isDestroyed() || !expected.detonated || manager.getBuffById(ID) !== expected) return false;
        expected.detonated = false;
        expected.comboTimer.resume();
        if (!expected.setRate(manager, RATE)) return false;
        if (manager.getBuffById(ID) !== expected || expected.consumed || expected.isDestroyed()) return false;
        expected.refreshHud();
        return true;
    }

    /** 迟到旧回调只可消费捕获的实例，不能按 ID 清掉新一轮叠层。 */
    public static function finish(unit:Object, expected:BladeCombo):Boolean {
        var manager:BuffManager = unit.buffManager;
        if (!manager || !expected || expected.consumed || manager.getBuffById(ID) !== expected) return false;
        expected.consumed = true;
        return manager.removeBuffIfCurrent(ID, expected);
    }

    public static function clear(unit:Object):Void {
        var manager:BuffManager = unit.buffManager;
        if (manager) finish(unit, BladeCombo(manager.getBuffById(ID)));
    }
}
