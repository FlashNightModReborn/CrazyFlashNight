import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.EquipmentTick;

/** M249 与 PKM 共用弹链，各装备槽各自持有一份订阅。 */
class org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.M249BeltAnimation {
    private var ref:Object;
    private var dispatcher:Object;
    private var slot:String;
    private var refKey:String;
    private var legacyEvent:String;
    private var installedBinding:Object;
    private var item:Object;
    private var lastLegacyFrame:Number;
    private var lastLegacyAnimation:MovieClip;

    public function M249BeltAnimation(ref:Object) {
        this.ref = ref;
        var target:Object = ref.自机;
        var slot:String = (ref.装备类型 != undefined && ref.装备类型 != "") ? ref.装备类型 : "长枪";
        this.installedBinding = ref.gunBinding;
        this.item = target[slot];
        this.slot = slot;
        this.refKey = slot + "_引用";
        this.legacyEvent = slot + "射击";
        this.dispatcher = target.dispatcher;
        this.dispatcher.subscribe(this.legacyEvent, handleLegacyShot, this);
        this.dispatcher.subscribe("processShot", handleProcessShot, this);
    }

    public static function initialize(ref:Object, param:Object):Void {
        teardown(ref);
        if (!ref.自机.dispatcher) return;
        ref.M249弹链 = new M249BeltAnimation(ref);
        if (!ref.生命周期函数列表) ref.生命周期函数列表 = [];
        if (!ref.M249卸载) ref.M249卸载 = {动作:teardown, 额外参数:ref};
        for (var i:Number = 0; i < ref.生命周期函数列表.length; i++) {
            if (ref.生命周期函数列表[i] === ref.M249卸载) return;
        }
        ref.生命周期函数列表.push(ref.M249卸载);
    }

    public static function teardown(ref:Object):Void {
        var binding:M249BeltAnimation = ref.M249弹链;
        delete ref.M249弹链;
        if (binding != null) binding.unsubscribe();
    }

    private function unsubscribe():Void {
        dispatcher.unsubscribe(legacyEvent, handleLegacyShot, this);
        dispatcher.unsubscribe("processShot", handleProcessShot, this);
        dispatcher = null;
        lastLegacyAnimation = null;
    }

    private function animation():MovieClip {
        return ref.自机[refKey].动画;
    }

    private function handleLegacyShot(owner:Object, weaponType:String):Void {
        if (ref.M249弹链 !== this || (installedBinding != null && !org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding.isLive(installedBinding))
            || (owner != undefined && owner !== ref.自机) || (weaponType != undefined && weaponType !== slot)) return;
        var anim:MovieClip = animation();
        if (anim == null) return;
        lastLegacyAnimation = anim;
        lastLegacyFrame = _root.帧计时器.当前帧数;
        anim.play();
    }

    private function handleProcessShot(owner:Object, weaponType:String, muzzle:MovieClip,
                                      props:Object, firedWeapon:Object):Void {
        if (ref.M249弹链 !== this || owner !== ref.自机 || weaponType !== slot
            || (installedBinding != null && (!org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding.isLive(installedBinding)
                || firedWeapon !== item))) return;
        var anim:MovieClip = animation();
        if (anim == null) return;
        // 标准路径先发旧事件再提交；枪口姿势换了装扮实例时仍刷新新实例。
        if (lastLegacyAnimation === anim && lastLegacyFrame === _root.帧计时器.当前帧数) {
            lastLegacyAnimation = null;
            return;
        }
        anim.play();
    }

    public static function cycle(ref:Object, param:Object):Void {
        EquipmentTick.cleanup(ref);
        var binding:M249BeltAnimation = ref.M249弹链;
        if (binding == null) return;
        var anim:MovieClip = binding.animation();
        if (anim != null) anim._visible = org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.MagazineFrameSync.remaining(ref) > 0;
    }
}
