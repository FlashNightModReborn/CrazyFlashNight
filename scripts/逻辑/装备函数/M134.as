_root.装备生命周期函数.M134初始化 = function(ref:Object, param:Object) {
    var target:MovieClip = ref.自机;
    ref.gunString = ref.装备类型 + "_引用";

    ref.maxSpinCount = param.maxSpinCount || 29;
    ref.spinUpAmount = param.spinUpAmount || 5;
    ref.spinSpeedFactor = param.spinSpeedFactor || 0.1;
    ref.spinDownRate = param.spinDownRate || 0.33;
    ref.gunFrame = 1;
    ref.fireCount = 0;
    ref.isFiring = false;

    BladeFireSpinController.listen(ref);
    PlacementVisual.hookVisualUpdate(target, ref.gunString, ref, _root.装备生命周期函数.M134视觉更新);
};

_root.装备生命周期函数.M134周期 = function(ref:Object, param:Object) {
    if (!EquipmentTick.open(ref)) return;

    BladeFireSpinController.tick(ref, ref.自机[ref.gunString].动画);
    _root.装备生命周期函数.M134视觉更新(ref);
};

_root.装备生命周期函数.M134视觉更新 = function(ref:Object) {
    var gun:MovieClip = ref.自机[ref.gunString];
    if (gun == undefined || gun.动画 == undefined) return;
    var gunAnim:MovieClip = gun.动画;

    if (ref.fireCount > 0) {
        gunAnim.gotoAndStop(Math.floor(ref.gunFrame));
    } else if (gunAnim._currentFrame != 1) {
        gunAnim.gotoAndStop(1);
    }
};
