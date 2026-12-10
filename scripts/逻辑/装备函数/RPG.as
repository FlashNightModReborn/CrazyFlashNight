_root.装备生命周期函数.RPG初始化 = function(ref:Object, param:Object) {
    ref.gunString = ref.装备类型 + "_引用";
    PlacementVisual.hookVisualUpdate(ref.自机, ref.gunString, ref, _root.装备生命周期函数.RPG视觉更新);
};

_root.装备生命周期函数.RPG周期 = function(ref:Object, param:Object) {
    if (!EquipmentTick.open(ref)) return;
    _root.装备生命周期函数.RPG视觉更新(ref);
};

_root.装备生命周期函数.RPG视觉更新 = function(ref:Object):Void {
    var head:MovieClip = ref.自机[ref.gunString].弹头;
    if (head != null) head._visible = MagazineFrameSync.remaining(ref) > 0;
};
