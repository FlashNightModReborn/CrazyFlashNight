import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.*;

_root.装备生命周期函数.SBC大炮初始化 = function(ref:Object, param:Object):Void {
    Sam4SbcCannonController.initialize(ref, param);
};

_root.装备生命周期函数.SBC大炮周期 = function(ref:Object, param:Object):Void {
    if (!EquipmentTick.open(ref)) return;
    if (ref.sbcCannonController != null) ref.sbcCannonController.tick();
};
