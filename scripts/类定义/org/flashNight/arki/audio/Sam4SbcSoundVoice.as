import org.flashNight.arki.pause.PauseManager;
import org.flashNight.arki.scene.StageReturnFlow;

/**
 * SBC 局部声音。只使用现役 Antigravity 库的可重建音源及空音频锚点。
 * 每个 owner 独占 Sound；没有全局声道、外部 carrier、轮询或 SFX 假停止。
 */
class org.flashNight.arki.audio.Sam4SbcSoundVoice {
    private static var serial:Number = 0;
    private var anchor:MovieClip;
    private var identity:Object;
    private var world:Object;
    private var sound:Sound;
    private var linkage:String;
    private var looping:Boolean;
    private var gain:Number;
    private var active:Boolean;
    private var paused:Boolean;
    private var disposed:Boolean;
    private var offset:Number;
    private var subscription:String;
    private var generation:Object;
    private var failure:String;

    public function Sam4SbcSoundVoice(owner:MovieClip, soundLinkage:String, repeat:Boolean, volumeScale:Number) {
        linkage = soundLinkage;
        looping = repeat;
        gain = volumeScale;
        active = paused = disposed = false;
        offset = 0;
        identity = {};
        world = StageReturnFlow.worldIdentity(_root.gameworld);
        if (owner == null || owner._parent == null || typeof owner.attachMovie != "function") {
            block("missing_owner");
            return;
        }
        // exported empty symbol carries the same library as the two DefineSound entries.
        anchor = owner.attachMovie("Sam4SbcAudioAnchor", "__sam4SbcVoice" + (++serial), owner.getNextHighestDepth());
        if (anchor == null) {
            block("missing_anchor_linkage");
            return;
        }
        anchor.__sam4SbcVoiceIdentity = identity;
        anchor.onUnload = unloadCallback(this, identity);
        sound = new Sound(anchor);
        sound.attachSound(linkage);
        var duration:Number = Number(sound.duration);
        if (!(duration > 0) || !isFinite(duration)) {
            block("missing_sound_linkage");
            dispose();
        }
    }

    private function block(reason:String):Void {
        failure = reason + ":" + linkage;
        trace("[SBC_AUDIO_BLOCKED] " + failure);
    }

    public function isAvailable():Boolean { return sound != null && !disposed && failure == null; }
    public function isActive():Boolean { return active; }
    public function isPaused():Boolean { return paused; }
    public function getFailure():String { return failure; }
    /** 当前挂载音源的真实毫秒数；供原生夹具/只读诊断使用，不固定作者音源时长。 */
    public function getDuration():Number { return sound == null ? 0 : Number(sound.duration); }

    public function getPosition():Number {
        if (paused || !active || sound == null) return offset;
        var value:Number = Number(sound.position);
        return value > 0 && isFinite(value) ? value : 0;
    }

    public function start():Boolean {
        if (!isAvailable()) return false;
        if (!ownsAnchor()) { block("stale_owner"); dispose(); return false; }
        // CS6 compiles unqualified stop() as timeline ActionStop, even inside this class.
        this.stop();
        generation = {};
        sound.onSoundComplete = completeCallback(this, generation);
        active = true;
        paused = false;
        offset = 0;
        PauseManager.install();
        subscription = PauseManager.subscribe(onPause, this);
        updateVolume();
        if (_root.暂停 || _root.gameworld.__stageIntroExecutionHeld === true) paused = true;
        else sound.start(0, looping ? 9999 : 1);
        return true;
    }

    private function ownsAnchor():Boolean {
        return !disposed && anchor._parent != null && anchor.__sam4SbcVoiceIdentity === identity
            && world === StageReturnFlow.worldIdentity(_root.gameworld);
    }

    /** Called by PauseManager even when equipment/game-frame ticks are stopped. */
    private function onPause(value:Boolean):Void {
        setPaused(value || _root.gameworld.__stageIntroExecutionHeld === true);
    }

    /** Existing owner precheck also calls this at stage-intro hold boundaries. */
    public function setPaused(value:Boolean):Void {
        if (!active) return;
        if (!ownsAnchor()) { dispose(); return; }
        if (paused === value) return;
        if (value) {
            offset = getPosition();
            sound.stop();
            paused = true;
            return;
        }
        var duration:Number = Number(sound.duration);
        if (looping && duration > 0 && isFinite(duration)) offset %= duration;
        else if (duration > 0 && offset >= duration) { this.stop(); return; }
        paused = false;
        updateVolume();
        // Sound.position is milliseconds; Sound.start takes seconds.
        sound.start(offset / 1000, looping ? 9999 : 1);
    }

    private function updateVolume():Void {
        var volume:Number = 100;
        var manager:Object = _root.soundEffectManager;
        if (typeof manager.getGlobalVolume == "function") {
            var configured:Number = Number(manager.getGlobalVolume());
            if (isFinite(configured) && configured >= 0 && configured <= 100) volume = configured;
        }
        sound.setVolume(Math.round(volume * gain));
    }

    public function stop():Void {
        if (sound != null) {
            if (active) sound.stop();
            delete sound.onSoundComplete;
        }
        active = paused = false;
        offset = 0;
        generation = null;
        if (subscription != null) {
            PauseManager.unsubscribe(subscription);
            subscription = null;
        }
    }

    public function dispose():Void {
        if (disposed) return;
        this.stop();
        disposed = true;
        if (anchor != null && anchor.__sam4SbcVoiceIdentity === identity) {
            delete anchor.onUnload;
            delete anchor.__sam4SbcVoiceIdentity;
            anchor.removeMovieClip();
        }
        anchor = null;
        sound = null;
        world = null;
        identity = null;
    }

    private static function completeCallback(voice:Sam4SbcSoundVoice, token:Object):Function {
        return function():Void {
            if (voice.generation !== token || !voice.active) return;
            voice.stop();
        };
    }

    private static function unloadCallback(voice:Sam4SbcSoundVoice, token:Object):Function {
        return function():Void {
            if (voice.identity === token) voice.dispose();
        };
    }
}
