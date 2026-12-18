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
