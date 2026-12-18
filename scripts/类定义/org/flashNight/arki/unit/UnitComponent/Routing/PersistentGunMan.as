import org.flashNight.arki.unit.UnitComponent.Routing.*;
import org.flashNight.arki.unit.Action.Shoot.*;
import org.flashNight.arki.unit.UnitComponent.Dressup.DressupReferenceManager;

/**
 * Opt-in route adapter for the maintained player firearm sample. The native gate
 * is deliberately explicit; old/shared templates retain their existing frames.
 * This owns one man identity, not input, ammo, reload or cadence state.
 */
class org.flashNight.arki.unit.UnitComponent.Routing.PersistentGunMan {
    public static function eligible(unit:Object):Boolean {
        if (unit.兵种 != "主角-男") return false;
        if (unit.__persistentGunPilot !== undefined) return unit.__persistentGunPilot === true;
        return _root._agentHarnessBridge != null && _root._agentHarnessBridge.gunPoseTrial(unit) > 0;
    }

    public static function matches(unit:Object):Boolean {
        var token:Object = unit.__persistentGunToken;
        var man:Object = unit.man;
        if (token == null || token.retired || token.actor !== unit || token.mode != unit.攻击模式
                || man == null || man.__gunPoseToken !== token || man.__persistentGunMode != token.mode
                || man._parent !== unit) return false;
        if (token.mode == "双枪") return token.primary === unit.手枪 && token.secondary === unit.手枪2;
        return token.primary === unit[token.mode];
    }

    public static function enter(unit:MovieClip, mode:String):Boolean {
        if (!eligible(unit) || unit.攻击模式 != mode) return false;
        var profile:Object = PlayerGunPoseProfile.get(mode);
        if (profile == undefined) return false;
        var transform:Array = profile.unitBind;
        var token:Object = {actor:unit, mode:mode, retired:false, ready:false,
            primary:mode == "双枪" ? unit.手枪 : unit[mode], secondary:unit.手枪2};
        unit.__persistentGunToken = token;
        var init:Object = {__isDynamicMan:true, __gunPoseToken:token, __persistentGunMode:mode,
            _x:transform[4], _y:transform[5], _xscale:transform[0]*100, _yscale:transform[3]*100};
        var result:Object = ContainerAttachAction.attach(unit, ContainerSpec.KIND_FIREARM, mode, init);
        if (result.status != ContainerAttachAction.STATUS_OK) {
            token.retired = true;
            if (unit.__persistentGunToken === token) delete unit.__persistentGunToken;
            // A missing candidate SWF falls back once; no frame-by-frame attach retry.
            unit.__persistentGunPilot = false;
            return false;
        }
        unit.__persistentGunAttachCount = (Number(unit.__persistentGunAttachCount) || 0) + 1;
        return true;
    }

    /** Called by the generated native first frame, before the idle jump. */
    public static function initialize(man:MovieClip, mode:String):Void {
        var unit:MovieClip = man._parent;
        var token:Object = man.__gunPoseToken;
        if (token == null || token.retired || token.actor !== unit || unit.__persistentGunToken !== token
                || unit.man !== man || token.mode != mode || unit.攻击模式 != mode) return;
        if (token.ready) return;
        var initName:String = "初始化" + mode + "射击函数";
        var fn:Function = _root.主角函数[initName];
        if (typeof fn != "function") {fallback(unit,token);return;}
        man[initName] = fn;
        man[initName]();
        var ready:Boolean = typeof man.开始换弹 == "function";
        if (mode == "双枪") ready = ready && typeof man.主手开始射击 == "function" && typeof man.副手开始射击 == "function";
        else ready = ready && typeof man.开始射击 == "function";
        if (!ready || !matches(unit)) {fallback(unit,token);return;}
        token.ready = true;
        // Constructor hooks are class closures, not closures on a retiring frame.
        var rig:PersistentGunRig = new PersistentGunRig(unit, man, mode, token);
        man.__persistentGunRig = rig;
        rig.syncPose();
        if (token.retired || unit.__persistentGunToken !== token || man.__gunPoseToken !== token) return;
        man.gotoAndStop("空闲");
    }

    /** Missing initialization is a one-way fallback, never an attach retry loop. */
    public static function fallback(unit:MovieClip, token:Object):Void {
        if (unit.__persistentGunToken !== token || token.retired) return;
        unit.__persistentGunPilot=false;
        StateTransition.apply(unit,unit.状态);
    }

    public static function updatePose(unit:MovieClip):Void {
        if (!matches(unit)) return;
        var rig:PersistentGunRig = unit.man.__persistentGunRig;
        if (rig != undefined) rig.syncPose();
    }

    public static function retire(unit:MovieClip, man:Object):Void {
        var token:Object = man.__gunPoseToken;
        if (token == null || man.__persistentGunMode == undefined) return;
        token.retired = true;
        token.ready = false;
        if (unit.__persistentGunToken === token) delete unit.__persistentGunToken;
        ShootCore.cleanup(unit, true);
        var rig:PersistentGunRig = man.__persistentGunRig;
        if (rig != undefined) rig.dispose();
        DressupReferenceManager.retirePersistentMan(unit, token);
    }
}
