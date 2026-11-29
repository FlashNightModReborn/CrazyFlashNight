import org.flashNight.arki.item.itemCollection.EquipmentInventory;

/** 金牛之力的爆率加成随本次共享战技冷却结束，也随施放用的刀离槽而结束。 */
class org.flashNight.arki.unit.Action.Skill.TaurusBattleSkillEffect {
    private static var activeCast:Object;

    public static function prepare(unit:Object):Object {
        var equipment:EquipmentInventory = _root.物品栏.装备栏;
        if (equipment == null) return null;
        var axe:Object = equipment.getItem("刀");
        if (axe == null || axe.name !== "光斧金牛" || unit.刀 !== axe) return null;

        var cast:Object = {equipment:equipment, axe:axe, finished:false};
        return {
            activate:function():Void { TaurusBattleSkillEffect.activate(cast); },
            finish:function():Void { TaurusBattleSkillEffect.finish(cast); }
        };
    }

    private static function activate(cast:Object):Void {
        if (cast.finished || activeCast != null || cast.equipment !== _root.物品栏.装备栏
                || cast.equipment.getItem("刀") !== cast.axe) return;
        if (!cast.equipment.bindSlotRemovalObserver("刀", function():Void {
            if (this.equipment.getItem("刀") !== this.axe) TaurusBattleSkillEffect.finish(this);
        }, cast)) return;
        activeCast = cast;
        _root.打怪掉钱机率 = 2;
        _root.发布消息("金牛之力发动，金币与K点爆率提升至50%，换下武器即解除。");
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
