

_root.装备生命周期函数.RPG28初始化 = function(ref:Object, param:Object) {
    var target:MovieClip = ref.自机;
    ref.gunString = ref.装备类型 + "_引用";
    PlacementVisual.hookVisualUpdate(target, ref.gunString, ref, _root.装备生命周期函数.RPG28视觉更新);
};

_root.装备生命周期函数.RPG28周期 = function(ref:Object, param:Object) {
    if (!EquipmentTick.open(ref)) return;

    _root.装备生命周期函数.RPG28视觉更新(ref);
};

_root.装备生命周期函数.RPG28视觉更新 = function(ref:Object) {
    var target:MovieClip = ref.自机;
    var gun:MovieClip = target[ref.gunString];
    if (gun == null) return;
    gun.gotoAndStop(EquipmentFireIntent.isHeld(target, ref.装备类型) ? 1 : 2);
};
