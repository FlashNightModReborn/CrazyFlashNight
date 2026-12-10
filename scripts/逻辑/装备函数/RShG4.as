

_root.装备生命周期函数.RShG4初始化 = function(ref:Object, param:Object) {
    var target:MovieClip = ref.自机;
    ref.gunString = ref.装备类型 + "_引用";
    PlacementVisual.hookVisualUpdate(target, ref.gunString, ref, _root.装备生命周期函数.RShG4视觉更新);
};

_root.装备生命周期函数.RShG4周期 = function(ref:Object, param:Object) {
    if (!EquipmentTick.open(ref)) return;

    _root.装备生命周期函数.RShG4视觉更新(ref);
};

_root.装备生命周期函数.RShG4视觉更新 = function(ref:Object) {
    var target:MovieClip = ref.自机;
    var gun:MovieClip = target[ref.gunString];
    if (gun == null) return;
    if (gun.弹头 != null) gun.弹头._visible = MagazineFrameSync.remaining(ref) > 0;
    gun.gotoAndStop(EquipmentFireIntent.isHeld(target, ref.装备类型) ? 1 : 2);
    if(target._xscale > 0) {
        gun.文字1._xscale = 100;
        gun.文字2._xscale = 100;
    } else {
        gun.文字1._xscale = -100;
        gun.文字2._xscale = -100;
    }
};