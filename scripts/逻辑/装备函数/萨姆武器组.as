import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.*;

Sam4Xpml21Controller.installSkill(_root);

_root.装备生命周期函数.XPML21初始化 = function(ref:Object, param:Object):Void {
    Sam4Xpml21Controller.init(ref, param);
};

_root.装备生命周期函数.XPML21周期 = function(ref:Object, param:Object):Void {
    if (!EquipmentTick.open(ref)) return;
    Sam4Xpml21Controller.tick(ref);
};

_root.装备生命周期函数.A24毁灭者初始化 = function(ref:Object, param:Object):Void {
    Sam4PierceDetonate.initDevastator(ref, param);
};

_root.装备生命周期函数.A24毁灭者周期 = function(ref:Object, param:Object):Void {
    if (!EquipmentTick.open(ref)) return;
    Sam4PierceDetonate.tickDevastator(ref);
};

_root.装备生命周期函数.XL2初始化 = function(ref:Object, param:Object):Void {
    Sam4Xl2Controller.init(ref, param);
};

_root.装备生命周期函数.XL2周期 = function(ref:Object, param:Object):Void {
    if (!EquipmentTick.open(ref)) return;
    Sam4Xl2Controller.tick(ref);
};
