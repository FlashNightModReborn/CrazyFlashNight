import org.flashNight.arki.component.Buff.*;
import org.flashNight.arki.component.Buff.Component.TimeLimitComponent;

/** Owners of the attribute changes authored on equipment and combat timelines. */
class org.flashNight.arki.unit.Action.Skill.CombatAttributeEffects {
    public static function perform(unit:Object, property:String, step:Number):Void {
        var manager:BuffManager = unit.buffManager;
        if (!manager || !isFinite(step)) return;
        var id:String = "skill.performance." + property;
        var pod:PodBuff = PodBuff(manager.getBuffById(id));
        var value:Number = Math.min(2.5, Math.max(0.1, (pod ? pod.getValue() : 1) + step));
        write(manager, id, property, BuffCalculationType.MULTIPLY, value);
    }

    public static function rageSpeed(unit:Object, multiplier:Number):Void {
        // Speed has always shared its strongest grant and subsequent instrument increments.
        strongest(unit.buffManager, "skill.performance.行走X速度", "行走X速度", BuffCalculationType.MULTIPLY, multiplier);
    }

    public static function concentrate(unit:Object, amount:Number):Void {
        strongest(unit.buffManager, "skill.concentrate", "内力", BuffCalculationType.ADD, amount);
    }

    public static function brace(unit:Object, multiplier:Number):Void {
        timed(unit.buffManager, "skill.meleeBrace", "韧性系数", multiplier, 1.5);
    }

    public static function crocStrike(unit:Object):Void {
        timed(unit.buffManager, "skill.crocStrike", "空手攻击力", 1.5, 10);
    }

    private static function strongest(manager:BuffManager, id:String, property:String, type:String, value:Number):Void {
        if (!manager || !isFinite(value)) return;
        var old:PodBuff = PodBuff(manager.getBuffById(id));
        if (!old || value > old.getValue()) write(manager, id, property, type, value);
    }

    private static function write(manager:BuffManager, id:String, property:String, type:String, value:Number):Void {
        if (manager.getBuffById(id)) manager.setPodBuffValue(id, value);
        else manager.addBuffImmediate(new PodBuff(property, type, value), id);
    }

    private static function timed(manager:BuffManager, id:String, property:String, multiplier:Number, seconds:Number):Void {
        if (!manager) return;
        var fps:Number = _root.帧计时器.帧率 || 30;
        var clock:TimeLimitComponent = new TimeLimitComponent(Math.ceil(seconds * fps));
        manager.addBuffImmediate(new MetaBuff([new PodBuff(property, BuffCalculationType.MULTIPLY, multiplier)], [clock], 0), id);
    }
}
