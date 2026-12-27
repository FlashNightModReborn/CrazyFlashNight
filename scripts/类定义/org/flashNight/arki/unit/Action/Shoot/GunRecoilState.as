import org.flashNight.arki.unit.Action.Shoot.GunAtlasPilot;
/**
 * One equipment slot's visual recoil. Never reads ammo, damage, RNG or cadence.
 * A commit is one real emission transaction; createdCount is evidence, not a
 * pellet multiplier. Several transactions in a tick accumulate before one step.
 */
class org.flashNight.arki.unit.Action.Shoot.GunRecoilState {
    public var back:Number;
    public var pitch:Number;
    public var advances:Number;
    public var commits:Number;
    public var projectiles:Number;
    private var _backSpeed:Number;
    private var _pitchSpeed:Number;
    private var _lastFrame:Number;
    private var _lastCommitFrame:Number;
    private var _profile:Object;

    // Sampled only by the display actuator. The launch solution continues
    // to use back/pitch below with its original cadence and spring constants.
    // A pulse starts at zero: the pose at the emission receipt and the preview
    // used by the muzzle effect agree even for a new burst on the same tick.
    // Authored family, recoil curve and placement overrides are loaded
    // once at bind. Only the geometry-dependent offsets are derived here.
    public static function handling(p:Object,mode:String):Object {
        var config:Object=GunAtlasPilot.tuning(p.id);
        if (config==null || config.family=="authored" || !(config.arc instanceof Array)) return null;
        var profile:Object=p.profile;
        var anchors:Object=profile.anchors;
        var tip:Object=anchors.muzzle.visualTip;
        var longGun:Boolean=mode=="长枪";
        var dual:Boolean=mode=="双枪";
        var rest:Number=config.rest;
        var lift:Number=config.lift;
        var support:Boolean=config.support;
        var family:String=config.family;
        var heel:Number=0;
        if (family=="low") {
            rest+=longGun ? 16 : 37;
            lift+=Math.max(12,Math.min(43,17-tip.y));
        } else if (family=="shoulder") {
            lift+=Math.max(-34,Math.min(10,-51-tip.y));
        } else if (family=="pump") {
            // Put the palm inside the rear third of the actual moving guard.
            var cuts:Array=profile.cuts;
            heel=p.pump._x;
            for (var i:Number=0;i<cuts.length;i++) {
                if (cuts[i][0]!="pump") continue;
                var vertices:Array=cuts[i][3];
                for (var j:Number=0;j<vertices.length;j+=2) heel=Math.min(heel,vertices[j]);
            }
            heel=Math.min(p.pump._x,heel+11);
            rest+=longGun ? Math.max(17,Math.min(68,heel-115)) : Math.max(31,Math.min(119,heel-58));
            if (!longGun) lift+=6;
        } else if (family=="compact") {
            rest+=tip.x>198 ? 43 : (tip.x>125 ? 33 : 25);
        }
        if (dual) {
            rest=Math.min(rest,9);lift=Math.min(lift,4);
            support=false;
        }
        var hold:Object=anchors.hands.offHandSupport;
        var brace:Object=null;
        if (support && hold!=null && hold.role!="none") {
            var minimum:Number=longGun ? 48 : 20;
            var maximum:Number=(longGun ? 113 : 57)+rest;
            brace={x:Math.max(minimum,Math.min(maximum,hold.x)),y:hold.y};
        }
        // An override is a registered contact, after the reach clamp.
        var fit:Object=config.fit;
        var trigger:Object=null;
        if (fit!=null) {
            if (fit.rest!==undefined) rest=fit.rest;
            if (fit.lift!==undefined) lift=fit.lift;
            if (fit.trigger!=null) trigger=fit.trigger;
            if (fit.grip!=null) brace=fit.grip;
        }
        var stance:Object={deployed:fit!=null && fit.deployed==true,trigger:trigger,family:family,rest:rest,lift:lift,
            travel:config.travel,climb:config.climb,arc:config.arc,decay:config.decay,grip:brace,heel:heel};
        // A fitted shoulder angle uses both authored contacts. Never infer it from barrel size.
        if (fit!=null && typeof fit.roll=="number" && fit.roll!=0 && Math.abs(fit.roll)<=12
                && trigger!=null && brace!=null && longGun && !stance.deployed)
            stance.rollRad=fit.roll*0.0174532925199433;
        if (longGun && family=="shoulder" && fit!=null && !stance.deployed && fit.stock!=null)
            stance.stock=fit.stock;
        if (longGun && family=="shoulder" && fit!=null && !stance.deployed && fit.brace!=null)
            stance.brace=fit.brace;
        return stance;
    }

    public function GunRecoilState(profile:Object) {
        _profile = profile;
        advances = commits = projectiles = 0;
        reset();
    }

    public function reset():Void {
        back = pitch = _backSpeed = _pitchSpeed = 0;
        _lastFrame = _lastCommitFrame = -1;
    }

    public function commit(frame:Number, createdCount:Number):Boolean {
        if ((frame-frame) != 0 || (createdCount-createdCount) != 0 || !(createdCount > 0)
                || frame < _lastCommitFrame || frame < _lastFrame) return false;
        var p:Object = _profile;
        if ((p.kickBack-p.kickBack) != 0 || (p.kickPitch-p.kickPitch) != 0
                || (p.maxBack-p.maxBack) != 0 || (p.maxPitch-p.maxPitch) != 0
                || !(p.maxBack > 0) || !(p.maxPitch > 0)) return false;
        _lastCommitFrame = frame;
        commits++;
        projectiles += createdCount;
        back += p.kickBack;
        pitch += p.kickPitch;
        if (back > p.maxBack) back = p.maxBack;
        if (back < 0) back = 0;
        if (pitch > p.maxPitch) pitch = p.maxPitch;
        else if (pitch < -p.maxPitch) pitch = -p.maxPitch;
        return true;
    }

    public function advance(frame:Number, paused:Boolean):Boolean {
        if (paused || (frame-frame) != 0 || !(frame > _lastFrame)) return false;
        var p:Object = _profile;
        if ((p.spring-p.spring) != 0 || (p.damping-p.damping) != 0
                || !(p.spring > 0) || !(p.spring < 1.01)
                || !(p.damping > 0) || !(p.damping < 1)) return false;
        _lastFrame = frame;
        advances++;
        _backSpeed = (_backSpeed-back*p.spring)*p.damping;
        _pitchSpeed = (_pitchSpeed-pitch*p.spring)*p.damping;
        back += _backSpeed;
        pitch += _pitchSpeed;
        if (back < 0.001) {back=0;_backSpeed=0;}
        // Avoid the opposite-signed bounce extending an authored fire pose.
        if (pitch*p.kickPitch < 0 || (pitch < 0.001 && pitch > -0.001)) {
            pitch=0;_pitchSpeed=0;
        }
        return true;
    }
}
