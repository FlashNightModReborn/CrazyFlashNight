_root.装备生命周期函数.NEGEV初始化 = function(ref:Object, param:Object) {
    ref.gunString = ref.装备类型 + "_引用";
    org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding.onPreFire(ref, function(current:Object):Void {
        var animation:MovieClip = current.自机[current.gunString].动画;
        if (animation != null) animation.play();
    });
};

_root.装备生命周期函数.NEGEV周期 = function(ref:Object, param:Object) {
    EquipmentTick.cleanup(ref);
    var target:MovieClip = ref.自机;
    var gun:MovieClip = target[ref.gunString];
    if (gun == null) return;
    var hasAmmo:Boolean = MagazineFrameSync.remaining(ref) > 0;
    if (gun.动画 != null) gun.动画._visible = hasAmmo;
    if (gun.激光模组 != null) {
        gun.激光模组._visible = hasAmmo && EquipmentFireIntent.isHeld(target, ref.装备类型);
    }
};
