import org.flashNight.arki.component.Buff.*;
import org.flashNight.arki.component.Buff.Component.TimeLimitComponent;

/**
 * #396 D1/D2：四标量最长无重复后缀，与 BladeCombo 各自独立、统一计层/续期。
 * D5：常态只积层；四个授权终结技使用执行持有的 1+count*0.01 技能威力倍率。
 * 本类从不修改空手攻击力、内力或任何全局属性。
 */
class org.flashNight.arki.unit.Action.Skill.FistCombo extends MetaBuff {
    private static var ID:String = "skill.fist.combo";
    private static var RATE:Number = 0.01;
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

    public function FistCombo(stacks:Number, isDetonate:Boolean) {
        super([], [new TimeLimitComponent(DURATION)], 0);
        count = stacks;
        streak = 0;
        detonated = isDetonate === true;
        consumed = false;
        comboTimer = super.getPrimaryTimer();
        if (detonated) comboTimer.pause();
        refreshHud();
    }

    /** 内部 timer 暂停以维持无 Pod Meta 的存活；爆发 HUD 不显示虚假的固定期限。 */
    public function getPrimaryTimer():TimeLimitComponent {
        return detonated ? null : super.getPrimaryTimer();
    }

    public function isDetonated():Boolean { return detonated; }

    /** 执行 token 在首次伤害前采样一次；绝不当作全局空手/内力乘区。 */
    public function getSkillMultiplier():Number {
        return detonated && !consumed ? 1 + count * RATE : 1;
    }

    private function refreshHud():Void {
        if (detonated) {
            hudInfo = {name:"空手连携·爆发", polarity:"benefit", stacks:count, icon:"buff_combo_fist_burst",
                description:"本次指定技能威力 +" + count + "%（" + count + " 层，每层 1%）。不改变全局空手攻击力或内力；执行结束或中断后清空。"};
        } else {
            hudInfo = {name:"空手连携", polarity:"benefit", stacks:count, icon:"buff_combo_fist",
                description:"常态无属性加成（" + count + " 层，上限 20 层）。连续不同招式越多叠层越快，单次最多 +4；同招不加层，合法计层出招均续时 20 秒。龟派气功、径庭拳/黑闪、一瞬千击、觉醒震地按每层 1% 提升本次技能威力，结束后清空。"};
        }
    }

    public static function getCurrent(unit:Object):FistCombo {
        var manager:BuffManager = unit.buffManager;
        if (!manager) return null;
        var current:FistCombo = FistCombo(manager.getBuffById(ID));
        if (current && current.consumed && manager.canCommitImmediately()) {
            manager.update(0);
            current = FistCombo(manager.getBuffById(ID));
        }
        if (!current || current.consumed || current.isDestroyed() || current.getCurrentState() != 1) return null;
        if (!current.detonated && !(current.comboTimer.getRemaining() > 0)) return null;
        return current;
    }

    public static function record(unit:Object, skill:String):Void {
        var manager:BuffManager = unit.buffManager;
        if (!manager || !skill || !manager.canCommitImmediately()) return;
        var old:FistCombo = getCurrent(unit);
        if (old && old.detonated) return;
        var suffix:Number = 1;
        var stacks:Number = 1;
        if (old) {
            var gap:Number = skill == old.first ? 1 : skill == old.second ? 2 : skill == old.third ? 3 : skill == old.fourth ? 4 : 5;
            suffix = old.streak + 1;
            if (suffix > gap) suffix = gap;
            if (suffix > 5) suffix = 5;
            stacks = old.count + suffix - 1;
            if (stacks > MAX_STACKS) stacks = MAX_STACKS;
        }
        var next:FistCombo = old && old.count == stacks ? old : new FistCombo(stacks, false);
        if (old) {
            next.fourth = old.third;
            next.third = old.second;
            next.second = old.first;
        }
        next.first = skill;
        next.streak = suffix;
        if (next !== old) manager.addBuffImmediate(next, ID);
        else next.comboTimer.setRemaining(DURATION);
    }

    public static function beginDetonation(unit:Object):FistCombo {
        var manager:BuffManager = unit.buffManager;
        if (!manager || !manager.canCommitImmediately()) return null;
        var current:FistCombo = getCurrent(unit);
        if (!current || current.detonated || !(current.count > 0)) return null;
        current.detonated = true;
        current.comboTimer.pause();
        current.refreshHud();
        return current;
    }

    public static function rollbackDetonation(unit:Object, expected:FistCombo):Boolean {
        var manager:BuffManager = unit.buffManager;
        if (!manager || !manager.canCommitImmediately() || !expected || expected.consumed
            || expected.isDestroyed() || !expected.detonated || manager.getBuffById(ID) !== expected) return false;
        expected.detonated = false;
        expected.comboTimer.resume();
        expected.refreshHud();
        return true;
    }

    public static function finish(unit:Object, expected:FistCombo):Boolean {
        var manager:BuffManager = unit.buffManager;
        if (!manager || !expected || expected.consumed || manager.getBuffById(ID) !== expected) return false;
        expected.consumed = true;
        return manager.removeBuffIfCurrent(ID, expected);
    }

    public static function clear(unit:Object):Void {
        var manager:BuffManager = unit.buffManager;
        if (manager) finish(unit, FistCombo(manager.getBuffById(ID)));
    }
}
