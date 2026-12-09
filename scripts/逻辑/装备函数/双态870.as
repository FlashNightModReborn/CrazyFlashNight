_root.装备生命周期函数.双态870初始化 = function(ref:Object):Void {
    if (!org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding.requireLongGunAction(ref)) return;
    org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.Dual870Controller.init(ref);
};
_root.装备生命周期函数.双态870周期 = function(ref:Object):Void {
    org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.Dual870Controller.tick(ref);
};
