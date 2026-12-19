_root.装备生命周期函数.Six12_Matryoshka初始化 = function(ref:Object, param:Object) {
    ref.fireCount = 0;
    ref.gunString = ref.装备类型 + "_引用";
    PlacementVisual.hookVisualUpdate(ref.自机, ref.gunString, ref, _root.装备生命周期函数.Six12同步枪口);
    _root.装备生命周期函数.Six12同步枪口(ref);
    org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding.configureShot(
        ref, _root.装备生命周期函数.Six12准备射击, _root.装备生命周期函数.Six12提交射击);
};

// 资源只导出两个编号枪口。装配和成功发射后暴露下一发端点，拒发保持当前轮次。
_root.装备生命周期函数.Six12同步枪口 = function(ref:Object):Void {
    var gun:MovieClip = ref.自机[ref.gunString];
    if (gun != null) gun.枪口位置 = ref.fireCount % 2 == 0 ? gun.枪口位置0 : gun.枪口位置1;
};

_root.装备生命周期函数.Six12准备射击 = function(ref:Object, muzzle:MovieClip, props:Object):Object {
    var gun:MovieClip = muzzle._parent;
    var next:MovieClip = ref.fireCount % 2 == 0 ? gun.枪口位置0 : gun.枪口位置1;
    if (next == null || next._parent == undefined) return null;
    return {muzzle:next};
};

_root.装备生命周期函数.Six12提交射击 = function(ref:Object, shot:Object):Void {
    ref.fireCount++;
    _root.装备生命周期函数.Six12同步枪口(ref);
};

_root.装备生命周期函数.Six12_Matryoshka周期 = function(ref:Object, param:Object) {
    EquipmentTick.cleanup(ref);
};
