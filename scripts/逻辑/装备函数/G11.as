_root.装备生命周期函数.G11初始化 = function(ref:Object, param:Object) {
    ref.gunString = ref.装备类型 + "_引用";
    org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding.onPreFire(ref, function(current:Object):Void {
        var gun:MovieClip = current.自机[current.gunString];
        if (gun != null) gun.gotoAndPlay(2);
    });
};
