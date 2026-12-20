import org.flashNight.arki.component.Buff.*;
import org.flashNight.arki.component.Buff.Component.TimeLimitComponent;
import org.flashNight.arki.unit.Action.Shoot.TacticalAimController;

/** Weapon skill sources use the same modifier and clock for damage and HUD. */
class org.flashNight.arki.unit.Action.Skill.WeaponSkillPower {
    public static function scope(unit:Object, level:Number, frames:Number):Void {
        var manager:BuffManager = unit.buffManager;
        if (!manager || !isFinite(level) || !(frames > 0)) return;
        var id:String = "skill.weapon.tacticalScope";
        var value:Number = Math.max(1.2 + 0.03 * level, previous(manager, id, 1));
        timed(manager, id, "战术目镜", BuffCalculationType.MULTIPLY, value, frames);
        TacticalAimController.begin(unit);
    }

    public static function roll(unit:Object, level:Number):Void {
        var manager:BuffManager = unit.buffManager;
        if (!manager || !isFinite(level) || unit.长枪属性.power === undefined) return;
        var id:String = "skill.weapon.rollReload";
        var limit:Number = Math.abs(manager.getBaseValue("长枪属性.power")) * 0.5;
        var value:Number = Math.max(-limit, Math.min(limit, Math.max(15 * level, previous(manager, id, 0))));
        timed(manager, id, "翻滚换弹", BuffCalculationType.ADD, value, 150);
    }

    public static function rage(unit:Object, value:Number):Void {
        var manager:BuffManager = unit.buffManager;
        if (!manager || !isFinite(value)) return;
        var id:String = "skill.weapon.ramboRage";
        var old:PodBuff = PodBuff(manager.getBuffById(id));
        if (old) manager.setPodBuffValue(id, Math.max(old.getValue(), value));
        else manager.addBuffImmediate(new PodBuff("刀属性.power", BuffCalculationType.ADD, value), id);
    }

    public static function setGunsmith(unit:Object, value:Number):Void {
        if (!unit.buffManager || !isFinite(value)) return;
        setPistolBonus(unit.buffManager, "手枪", value);
        setPistolBonus(unit.buffManager, "手枪2", value);
    }

    private static function setPistolBonus(manager:BuffManager, slot:String, value:Number):Void {
        var id:String = "skill.gunsmith." + slot;
        var old:IBuff = manager.getBuffById(id);
        if (value > 0) {
            if (old) manager.setPodBuffValue(id, value);
            else manager.addBuffImmediate(new PodBuff(slot+"属性.power", BuffCalculationType.ADD_POSITIVE, value), id);
        } else if (old) {
            manager.removeBuff(id);
            manager.update(0);
        }
    }

    private static function previous(manager:BuffManager, id:String, fallback:Number):Number {
        var active:MetaBuff = MetaBuff(manager.getBuffById(id));
        return active ? PodBuff(active.getChildBuff(0)).getValue() : fallback;
    }

    private static function timed(manager:BuffManager, id:String, label:String, type:String, value:Number, frames:Number):Void {
        var modifier:PodBuff = new PodBuff("长枪属性.power", type, value);
        var effect:MetaBuff = new MetaBuff([modifier], [new TimeLimitComponent(frames)], 0);
        effect.hudInfo = {name:label, polarity:"benefit", icon:"buff_atk_weapon_power", description:"长枪威力" + (type == BuffCalculationType.ADD ? " +" : " ×") + value};
        manager.addBuffImmediate(effect, id);
    }
}
