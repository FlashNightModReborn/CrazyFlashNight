_root.装备生命周期函数.Six12_Matryoshka初始化 = function(ref:Object, param:Object) {
    ref.fireCount = 0;
    org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding.configureShot(
        ref, _root.装备生命周期函数.Six12准备射击, _root.装备生命周期函数.Six12提交射击);
};

_root.装备生命周期函数.Six12准备射击 = function(ref:Object, muzzle:MovieClip, props:Object):Object {
    var gun:MovieClip = muzzle._parent;
    var next:MovieClip = ref.fireCount % 2 == 0 ? gun.枪口位置0 : gun.枪口位置1;
    if (next == null || next._parent == undefined) return null;
    return {muzzle:next};
};

_root.装备生命周期函数.Six12提交射击 = function(ref:Object, shot:Object):Void {
    ref.fireCount++;
};

_root.装备生命周期函数.Six12_Matryoshka周期 = function(ref:Object, param:Object) {
    EquipmentTick.cleanup(ref);
};
