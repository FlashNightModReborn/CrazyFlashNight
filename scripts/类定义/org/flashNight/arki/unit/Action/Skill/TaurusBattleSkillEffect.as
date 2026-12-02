import org.flashNight.arki.item.itemCollection.EquipmentInventory;
import org.flashNight.arki.unit.Action.Skill.ManualCooldownService;

/** 金牛之力的爆率加成随本次共享战技冷却结束，也随施放用的刀离槽而结束。 */
class org.flashNight.arki.unit.Action.Skill.TaurusBattleSkillEffect {
    private static var activeCast:Object;

    public static function prepare(unit:Object):Object {
        var equipment:EquipmentInventory = _root.物品栏.装备栏;
        if (equipment == null) return null;
        var axe:Object = equipment.getItem("刀");
        if (axe == null || axe.name !== "光斧金牛" || unit.刀 !== axe) return null;

        var cast:Object = {equipment:equipment, axe:axe, slot:String(_root.savePath), finished:false};
        return {
            activate:function():Void { TaurusBattleSkillEffect.bindEffect(cast,true); },
            finish:function():Void { TaurusBattleSkillEffect.finish(cast); }
        };
    }

    /** A name and a live cooldown cannot distinguish a committed, same-name replacement. */
    public static function captureActive():Object {
        var cast:Object=activeCast;
        if (cast == null) return false;
        if (cast.finished || cast.slot !== String(_root.savePath) || cast.equipment !== _root.物品栏.装备栏
                || cast.equipment.getItem("刀") !== cast.axe || ManualCooldownService.isReady(ManualCooldownService.WEAPON_SKILL_KEY)) return null;
        return true;
    }
    public static function restoreActive(unit:Object):Function {
        var equipment:EquipmentInventory=_root.物品栏.装备栏;
        var axe:Object=equipment.getItem("刀");
        if (unit == null || axe == null || axe.name !== "光斧金牛" || unit.刀 !== axe) return null;
        var cast:Object={equipment:equipment, axe:axe, slot:String(_root.savePath), finished:false};
        if (!bindEffect(cast,false)) return null;
        return function():Void { TaurusBattleSkillEffect.finish(cast); };
    }
    public static function retireContext():Void {
        if (activeCast != null) finish(activeCast);
    }
    private static function bindEffect(cast:Object,announce:Boolean):Boolean {
        if (cast.finished || activeCast != null || cast.equipment !== _root.物品栏.装备栏
                || cast.equipment.getItem("刀") !== cast.axe) return false;
        if (!cast.equipment.bindSlotRemovalObserver("刀", function():Void {
            if (this.equipment.getItem("刀") !== this.axe) TaurusBattleSkillEffect.finish(this);
        }, cast)) return false;
        activeCast = cast;
        _root.打怪掉钱机率 = 2;
        if (announce) _root.发布消息("金牛之力发动，金币与K点爆率提升至50%。");
        return true;
    }

    private static function finish(cast:Object):Void {
        cast.finished = true;
        if (activeCast !== cast) return;
        activeCast = null;
        cast.equipment.unbindSlotRemovalObserver(cast);
        _root.打怪掉钱机率 = 6;
    }

    /** 整栏替换会创建新的容器，主角装载装备时校验原刀是否还在。 */
    public static function reconcileEquipment():Void {
        var cast:Object = activeCast;
        if (cast != null && (cast.equipment !== _root.物品栏.装备栏
                || cast.equipment.getItem("刀") !== cast.axe)) finish(cast);
    }
}
