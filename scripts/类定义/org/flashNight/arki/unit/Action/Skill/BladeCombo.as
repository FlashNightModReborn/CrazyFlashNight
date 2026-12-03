import org.flashNight.arki.component.Buff.*;
import org.flashNight.arki.component.Buff.Component.TimeLimitComponent;

/** Each active combo owns the last four moves. Destroying the manager drops the history. */
class org.flashNight.arki.unit.Action.Skill.BladeCombo extends MetaBuff {
    private static var ID:String = "skill.weapon.bladeCombo";
    private var first:String;
    private var second:String;
    private var third:String;
    private var fourth:String;
    private var streak:Number;
    private var count:Number;

    public function BladeCombo(stacks:Number) {
        super([new PodBuff("刀属性.power", BuffCalculationType.MULTIPLY, 1+stacks*0.02)],
              [new TimeLimitComponent(600)], 0);
        count = stacks;
        hudInfo = {name:"冷兵器连携", polarity:"benefit", stacks:stacks,
            description:"冷兵器威力 +" + (stacks*2) + "%（" + stacks + " 层，每层 2%，上限 20 层）。连续换招叠层，同招连按不续时。"};
    }

    public static function record(unit:Object, skill:String):Void {
        var manager:BuffManager = unit.buffManager;
        if (!manager || !skill) return;
        var old:BladeCombo = BladeCombo(manager.getBuffById(ID));
        var length:Number = 1;
        var stacks:Number = 1;
        if (old) {
            var gap:Number = skill == old.first ? 1 : skill == old.second ? 2 : skill == old.third ? 3 : skill == old.fourth ? 4 : 5;
            length = Math.min(old.streak+1, gap, 5);
            stacks = Math.min(20, old.count+length-1);
        }
        var next:BladeCombo = old && old.count == stacks ? old : new BladeCombo(stacks);
        if (old) {
            next.fourth = old.third;
            next.third = old.second;
            next.second = old.first;
        }
        next.first = skill;
        next.streak = length;
        if (next !== old) manager.addBuffImmediate(next, ID);
        else if (length > 1) next.getPrimaryTimer().setRemaining(600);
    }
}
