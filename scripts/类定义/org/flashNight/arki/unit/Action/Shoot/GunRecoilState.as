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
    private static var quick:Array=[0,0.73,1,0.76,0.46,0.20,0.06,0.01];
    private static var seated:Array=[0,0.56,0.92,1,0.87,0.68,0.49,0.32,0.18,0.08,0.025,0.005];
    private static var slow:Array=[0,0.32,0.65,0.89,1,0.99,0.91,0.78,0.63,0.48,0.35,0.23,0.14,0.07,0.025,0.005];

    /** Classify the placement once. A short-slot carbine still has a stock.
     * Distances follow the local barrel axis, lift is positive toward the belt. */
    public static function handling(p:Object,mode:String):Object {
        var id:String=p.id;
        var profile:Object=p.profile;
        var kind:String=profile.mechanism;
        if (id=="枪-长枪-M249" || id=="枪-手枪-Mossberg500" || id=="枪-手枪-Glock 18") return null;
        var anchors:Object=profile.anchors;
        var tip:Object=anchors.muzzle.visualTip;
        var longGun:Boolean=mode=="长枪";
        var dual:Boolean=mode=="双枪";
        var rest:Number=0;var lift:Number=0;
        var travel:Number=6.4;var climb:Number=-1.1;
        var decay:Number=0.2;var arc:Array=seated;
        var family:String="rifle";
        var support:Boolean=false;
        var heel:Number=0;
        var shoulder:Boolean=kind=="rocket" || kind=="pod" || id=="枪-长枪-FM92刺弹炮";
        var low:Boolean=kind=="rotary" || (kind=="custom" && profile.heavy)
            || (longGun && kind=="canister") || id=="枪-长枪-轰天巨炮" || id=="枪-长枪-怒海狂鲨"
            || id=="枪-手枪-XM556-OC-Overlord";
        if (low) {
            family="low";rest=longGun ? 16 : 37;
            lift=Math.max(12,Math.min(43,17-tip.y));
            travel=4.1;climb=-0.43;arc=slow;decay=0.27;support=true;
        } else if (shoulder) {
            family="shoulder";rest=8;
            lift=Math.max(-34,Math.min(10,-51-tip.y));
            travel=9.8;climb=-1.45;arc=slow;support=true;
        } else if (kind=="pump") {
            family="pump";support=true;travel=8.6;climb=-1.5;
            // Put the palm inside the rear third of the actual moving guard.
            var cuts:Array=profile.cuts;
            heel=p.pump._x;
            for (var i:Number=0;i<cuts.length;i++) {
                if (cuts[i][0]!="pump") continue;
                var vertices:Array=cuts[i][3];
                for (var j:Number=0;j<vertices.length;j+=2) heel=Math.min(heel,vertices[j]);
            }
            heel=Math.min(p.pump._x,heel+11);
            rest=longGun ? Math.max(17,Math.min(68,heel-115)) : Math.max(31,Math.min(119,heel-58));
            if (!longGun) lift=6;
        } else if (!longGun) {
            if (kind=="box" || kind=="top" || kind=="rock" || kind=="drum" || kind=="break"
                || kind=="canister" || profile.heavy || id=="枪-手枪-P90"
                || (kind=="grip" && anchors.hands.offHandSupport.x>25)
                || (kind!="grip" && kind!="cylinder" && tip.x>125)) {
                family="compact";
                rest=tip.x>198 ? 43 : (tip.x>125 ? 33 : 25);
                lift=3;travel=4.5;climb=-0.96;support=true;
            } else if (kind=="cylinder" || kind=="gate" || kind=="topbreak" || tip.x>100) {
                family="handcannon";rest=9;travel=6.4;climb=-2.65;
            } else {
                family="pistol";travel=4.8;climb=-1.86;arc=quick;
            }
        } else if (profile.manualBolt || kind=="bolt" || (kind=="lever" && !profile.flint)) {
            family="manual";rest=5;lift=-4;travel=8.3;climb=-1.56;support=true;
        } else if (kind=="belt" || profile.heavy || id=="枪-长枪-ASH12.7") {
            family="braced";rest=12;lift=3;
            travel=4.35;climb=-0.57;arc=slow;decay=0.22;support=true;
        } else if (kind=="tube" || kind=="break" || kind=="cylinder" || kind=="lever") {
            family="hunting";rest=8;lift=-2;travel=9.4;climb=-1.62;support=true;
        } else if (kind=="rear") {
            family="bullpup";rest=4;lift=-3;travel=5.8;climb=-0.94;support=true;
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
        // Several launchers are registered to a latch, and the rotary
        // receiver is registered between its two handles. Use the deployed
        // grip positions, not the muzzle marker or the stowed display frame.
        var trigger:Object=null;
        if (id=="枪-长枪-RShG4Я") {
            rest=94;lift=19;trigger={x:52,y:17};brace={x:199,y:26};
        } else if (id=="枪-长枪-RShG4") {
            rest=109;lift=19;trigger={x:69,y:17};brace={x:216,y:22};
        } else if (id=="枪-长枪-FSC7") {
            rest=88;lift=15;trigger={x:54,y:-8};brace={x:195,y:-19};
        } else if (id=="枪-长枪-M3 Rocket Launcher") {
            rest=54;lift=0;trigger={x:-4,y:12};brace={x:162,y:-22};
        } else if (id=="枪-长枪-RPG" || id=="枪-长枪-RPG7V2") {
            var rpg:Boolean=id=="枪-长枪-RPG";
            rest=36;lift=-5;
            trigger={x:rpg ? 57 : 36,y:12};
            brace={x:rpg ? -4 : -13,y:1};
        } else if (id=="枪-长枪-M134" || id=="枪-长枪-M134暴力版") {
            rest=0;lift=10;trigger={x:-89,y:3};
        } else if (id=="枪-长枪-XM556" || id=="枪-长枪-XM556-Microgun") {
            rest=10;trigger={x:-29,y:0};
        }
        return {deployed:id=="枪-长枪-RShG4Я",trigger:trigger,family:family,rest:rest,lift:lift,travel:travel,climb:climb,arc:arc,decay:decay,
            grip:brace,heel:heel};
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
