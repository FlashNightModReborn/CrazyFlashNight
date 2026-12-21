// CfxXl2Patch -- XL2 laser gun runtime patch (MTASC build).
//
// Ship-state XL2 has one authored muzzle marker, so every pulse leaves from the upper barrel and
// the death ray leaves from that same tip. The wanted feel:
//   * pulse shots alternate between the two long barrels (matches the art's upper/lower kick);
//   * the death ray leaves the short emitter between the barrels;
//   * the death ray's voice follows the trigger (ignition + seamless loop), keeps the weapon's own
//     muzzle flash (铁枪能量弹枪火, the same burst the pulse shot uses), only twitches the arms one
//     frame per shot instead of pumping the whole shot animation, and holds a dead straight line
//     while standing;
//   * letting go of the trigger plays the author's Laser_Cooldown tail instead of cutting dead.
//
// THE BEAM IS THE ENGINE'S OWN RAY. There used to be a hand-drawn green beam here, on top of a ray
// config that had been turned into a 0.1 px black hairline. That gave two independent visuals for
// one shot: the engine's scatter lines (which read as white, the ray keeps a white core whatever
// the configured colours are) and one green line that could only ever follow the newest shot -- so
// walking fire always looked like "a beam with white lines either side of it". No amount of extra
// copies could fix that, because the copies never covered the white core.
//
// So the fix is the direct one: the ray config is back to a real prism beam (green primary, pale
// secondary, thickness ~3) and the engine's scattered rays ARE the visible laser. One visual, one
// angle source, nothing to misalign. All this patch still does for the ray is aim it at the short
// emitter, keep standing fire dead straight, voice it, and hold the recoil pose.
//
// WeaponFireCore is NOT exported by asLoaderLogic (it is inlined into its callers), so it cannot be
// wrapped from the outside. The exported class that owns every XL2 fire path is Sam4Xl2Controller:
// its init() installs unit[slot + "射击"], and ShootCore calls that through a dynamic lookup. So we
// wrap init() once, then wrap each controller's fire function, nudge the authored marker for the
// duration of the call (the engine converts it synchronously) and put it straight back.

class CfxXl2Patch {

    static var BOOT_FLAG:String = "__cfxXl2Boot";
    static var HOOK_FLAG:String = "__cfxXl2InitHook";
    static var WRAP_FLAG:String = "__cfxXl2FireWrapped";

    static var PULSE:String = "XL2慢光脉冲弹";

    // The engine has no "stop SFX" call, so a held beam is voiced by a short seamless loop cut from
    // the author's sample: one ignition when the trigger goes down, then a 0.42 s loop every ~0.4 s.
    // Each piece ends on its own within a loop length, so the sound actually follows the trigger.
    static var RAY_START_SOUND:String = "Laser_DeathRay_Start.wav";
    static var RAY_LOOP_SOUND:String = "Laser_DeathRay_Loop.wav";
    static var RAY_STOP_SOUND:String = "Laser_Cooldown.wav";
    static var RAY_BURST_GAP:Number = 420;
    static var RAY_LOOP_GAP:Number = 380;
    static var lastRaySound:Number = -100000;

    // The tail: once the trigger has been up for RAY_TAIL_MS the beam is already fading, so the
    // cooldown sample lands right on top of the fade instead of in dead silence. MIN_GAP keeps rapid
    // tap-fire from stacking the tail on itself.
    // The beam only: the pulse mode keeps the gun's authored cadence (100 ms = 10 shots/s), while
    // the ray is meant to sweep at 20 shots/s. The item interval itself has to stay at the pulse
    // value, otherwise Q-switching to slow light would come back twice as fast. The engine's
    // cadence reads owner.__pendingFireInterval first, so the wrapper stamps it for one shot.
    static var RAY_INTERVAL_MS:Number = 50;
    static var RAY_TAIL_MS:Number = 130;
    static var RAY_STOP_MIN_GAP:Number = 320;
    static var rayHot:Boolean = false;
    static var lastRayFire:Number = -100000;
    static var lastRayStop:Number = -100000;

    // Marker offsets in the dressup wrapper's own pixel space (art scale 0.491333).
    // The authored marker sits exactly on the upper barrel flash; the lower flash is 42 x 53 art px
    // away, the short central emitter is 122 art px behind it.
    static var LOWER_DX:Number = -20.2;
    static var LOWER_DY:Number = 26.2;
    static var SHORT_DX:Number = -70.6;
    // 2026-12-15: 发射点整体上移约 4px（12.3 -> 8.2），更贴近短枪口中心。
    static var SHORT_DY:Number = 8.2;

    // A held beam must not pump the whole shot animation ten times a second: hold the pose the
    // engine just jumped to and only step it one frame per shot (a small arm twitch), then let the
    // timeline finish once the beam has been quiet for a moment.
    static var POSE_HOLD_MS:Number = 260;
    static var poseList:Array = null;

    static var lastFail:String = "";
    static var beats:Number = 0;

    static var diagSo:SharedObject = null;
    static var diagLog:String = "";
    static var diagSeq:Number = 0;

    static function diag(s:String):Void {
        CfxXl2Patch.diagSeq = CfxXl2Patch.diagSeq + 1;
        if (CfxXl2Patch.diagSeq > 60) return;
        CfxXl2Patch.diagLog = CfxXl2Patch.diagLog + " | " + s;
        if (CfxXl2Patch.diagSo == null) CfxXl2Patch.diagSo = SharedObject.getLocal("cfxXl2Diag");
        CfxXl2Patch.diagSo.data.log = CfxXl2Patch.diagLog;
        CfxXl2Patch.diagSo.flush();
    }

    // ------------------------------------------------------------------ lookup

    /** Resolve a package path from _global, tolerating any missing segment. */
    static function pkg(path:String):Object {
        var node:Object = _global;
        var parts:Array = path.split(".");
        var i:Number = 0;
        for (i = 0; i < parts.length; i++) {
            // Strict checks: AVM1's _global itself compares loosely equal to null.
            if (node === undefined || node === null) return null;
            node = node[parts[i]];
        }
        if (node === undefined) return null;
        return node;
    }

    // ------------------------------------------------------------------ bootstrap

    static function boot(scope:Object):Void {
        if (scope == undefined || scope == null) scope = _root;
        scope._lockroot = false;
        CfxXl2Patch.diag("boot");
        CfxXl2Patch.ensureTick();
        var first:Boolean = _root[CfxXl2Patch.BOOT_FLAG] != true;
        _root[CfxXl2Patch.BOOT_FLAG] = true;
        if (!first) {
            // Module reloaded: class objects are fresh, re-attach once.
            CfxXl2Patch.tryInstall();
            return;
        }
        var tick:MovieClip = _root["createEmptyMovieClip"]("__cfxXl2Poll", 55322);
        tick.onEnterFrame = function():Void {
            if (CfxXl2Patch.tryInstall() == true) {
                delete this.onEnterFrame;
                this.removeMovieClip();
                CfxXl2Patch.diag("installed beats=" + CfxXl2Patch.beats);
                return;
            }
            CfxXl2Patch.beats = CfxXl2Patch.beats + 1;
            if (CfxXl2Patch.beats > 3000) {
                delete this.onEnterFrame;
                this.removeMovieClip();
                CfxXl2Patch.diag("giveup " + CfxXl2Patch.lastFail);
            }
        };
    }

    /** One clip on the root pumps the held man animations back on and watches the trigger. */
    static function ensureTick():Void {
        var tick:MovieClip = _root.__cfxXl2Tick;
        if (tick != null) return;
        tick = _root["createEmptyMovieClip"]("__cfxXl2Tick", 55323);
        tick.onEnterFrame = function():Void {
            CfxXl2Patch.pump();
            if (_root["暂停"] != true) CfxXl2Patch.tickTail(getTimer());
        };
    }

    // --------------------------------------------------------------------- helpers

    static function equip():Object {
        var node:Object = _global.org;
        if (node == undefined || node == null) return null;
        var path:Array = ["flashNight", "arki", "unit", "UnitComponent", "Dressup", "EquipmentUtil"];
        var i:Number = 0;
        for (i = 0; i < path.length; i++) {
            node = node[path[i]];
            if (node == undefined || node == null) return null;
        }
        return node;
    }

    static function isRay(ref:Object):Boolean {
        if (ref == null || ref["hasDeathRay"] != true) return false;
        var item:Object = ref["item"];
        if (item == null || item.value == null) return false;
        return item.value.xl2DeathRayMode === true;
    }

    static function stateOf(unit:MovieClip):String {
        return (unit == null) ? "" : String(unit["状态"]);
    }

    static function isMoving(unit:MovieClip):Boolean {
        var s:String = CfxXl2Patch.stateOf(unit);
        return (s.indexOf("行走") > -1) || (s.indexOf("移动") > -1);
    }

    static function restore(muzzle:MovieClip):Void {
        if (muzzle == null) return;
        if (muzzle.__cfxBaseX == undefined) return;
        muzzle._x = Number(muzzle.__cfxBaseX);
        muzzle._y = Number(muzzle.__cfxBaseY);
    }

    // ------------------------------------------------------------------ trigger tail

    /**
     * The engine can start a sound but never stop one, so the beam's voice is a chain of short pieces.
     * When the trigger has been up for RAY_TAIL_MS the ray is already fading out; this drops the
     * author's cooldown sample there so the beam powers down instead of cutting off mid-hum.
     */
    static function tickTail(now:Number):Void {
        if (CfxXl2Patch.rayHot != true) return;
        if (now - CfxXl2Patch.lastRayFire <= CfxXl2Patch.RAY_TAIL_MS) return;
        CfxXl2Patch.rayHot = false;
        if (now - CfxXl2Patch.lastRayStop < CfxXl2Patch.RAY_STOP_MIN_GAP) return;
        var sm:Object = _root["soundEffectManager"];
        if (sm == null || typeof sm.playSound != "function") return;
        sm.playSound(CfxXl2Patch.RAY_STOP_SOUND);
        CfxXl2Patch.lastRayStop = now;
    }

    // ---------------------------------------------------------------- beam pose hold

    /**
     * The shot timeline is what gives the gun its recoil, but at 10 Hz a full "射击" swing is a
     * violent shake. Keep the pose the engine just jumped to and only step one frame per shot, so
     * the arms twitch a little while the heavy gun stays almost still.
     */
    /**
     * Which shot pose the engine is about to play for this shot (same rule as ShootCore):
     * forward (0), aiming up (-30) or aiming down (+30). The pose hold must only lock the
     * timeline INSIDE one pose; when the player presses up/down while firing the engine
     * jumps to the 上射击 / 下射击 label and that new pose has to be adopted, base frame
     * and all, instead of being dragged back to the forward stand frames.
     */
    static function aimKey(unit:MovieClip):String {
        if (unit == null) return "f";
        if (unit["上下移动射击"] == true) return "f";
        if (_root["控制目标"] !== unit._name) return "f";
        if (unit["下行"] == true) return "d";
        if (unit["上行"] == true) return "u";
        return "f";
    }

    static function clampShotPose(ref:Object, unit:MovieClip):Void {
        var man:MovieClip = MovieClip(unit["man"]);
        if (man == null || man["换弹标签"] == true) return;
        if (typeof man.gotoAndStop != "function") return;
        // Walking / climbing poses drive the legs from the same timeline; holding it there would
        // turn the beam into a moonwalk, so only the standing aim is clamped.
        if (CfxXl2Patch.isMoving(unit)) return;
        var now:Number = getTimer();
        var f:Number = Number(man._currentframe);
        if (!(f > 0)) f = 1;
        var key:String = CfxXl2Patch.aimKey(unit);
        var last:Number = Number(ref.__cfxBeamAt);
        var prevKey:String = String(ref.__cfxBeamDir);
        var base:Number = Number(ref.__cfxBeamBase);
        var prevStep:Number = Number(ref.__cfxBeamStep);
        if (!(prevStep > 0)) prevStep = 0;
        var reset:Boolean = (key != prevKey) || !(base > 0) || !(last > 0) || now - last > 400;
        if (!reset) {
            // Even if the flag above missed it, a jump to a different frame than the label
            // frame we were holding means the engine switched poses (上/下射击): adopt it.
            if (f != base && f != base + prevStep && f != base + 1) reset = true;
        }
        if (reset) {
            ref.__cfxBeamBase = f;
            ref.__cfxBeamStep = 0;
        }
        ref.__cfxBeamDir = key;
        ref.__cfxBeamAt = now;
        base = Number(ref.__cfxBeamBase);
        if (!(base > 0)) base = f;
        var step:Number = (Number(ref.__cfxBeamStep) + 1) % 2;
        ref.__cfxBeamStep = step;
        man.stop();
        man.gotoAndStop(base + step);
        CfxXl2Patch.track(man, ref);
    }

    static function track(man:MovieClip, ref:Object):Void {
        var list:Array = CfxXl2Patch.poseList;
        if (list == null) {
            list = [];
            CfxXl2Patch.poseList = list;
        }
        var now:Number = getTimer();
        var i:Number = 0;
        for (i = 0; i < list.length; i++) {
            if (list[i].man === man) {
                list[i].until = now + CfxXl2Patch.POSE_HOLD_MS;
                return;
            }
        }
        if (list.length >= 32) return;
        list.push({man:man, ref:ref, until:now + CfxXl2Patch.POSE_HOLD_MS});
    }

    static function pump():Void {
        var list:Array = CfxXl2Patch.poseList;
        if (list == null || list.length == 0) return;
        var now:Number = getTimer();
        for (var i:Number = list.length - 1; i >= 0; i--) {
            if (now <= Number(list[i].until)) continue;
            var man:MovieClip = MovieClip(list[i].man);
            var ref:Object = list[i].ref;
            list.splice(i, 1);
            if (ref != null) ref.__cfxBeamAt = 0;
            if (man != null && typeof man.play == "function") man.play();
        }
    }


    static function ammoRuntime():Object {
        var node:Object = _global.org;
        if (node === undefined || node === null) return null;
        var path:Array = ["flashNight", "arki", "unit", "Action", "Shoot",
            "WeaponAmmoRuntime"];
        var i:Number = 0;
        for (i = 0; i < path.length; i++) {
            node = node[path[i]];
            if (node === undefined || node === null) return null;
        }
        return node;
    }

    /** A beam used to cost three rounds (the shot itself plus two extras). The design wants
     *  two, so the extra charge drops to one. The controller calls this through the class
     *  property on every ray, so replacing the property is enough. */
    static function patchRayCost(C:Object):Void {
        if (C == null || C.__cfxRayCost == true) return;
        C.__cfxRayCost = true;
        var orig:Function = C.consumeExtraRounds;
        C.consumeExtraRounds = function(unit:Object):Void {
            var ammo:Object = CfxXl2Patch.ammoRuntime();
            if (ammo == null || unit == null || typeof ammo.consume != "function") {
                if (orig != null) orig.call(C, unit);
                return;
            }
            var cap:Number = Number(ammo.capacity(unit, "长枪"));
            var left:Number = Number(ammo.count(cap - Number(unit["长枪"].value.shot)));
            if (left >= 1) ammo.consume(unit, "长枪");
            if (_root["控制目标"] === unit._name && _root["存档系统"] != null) {
                _root["存档系统"].dirtyMark = true;
            }
        };
    }

    // ----------------------------------------------------------------------- install

    static function tryInstall():Boolean {
        var util:Object = CfxXl2Patch.equip();
        if (util == null) {
            if (CfxXl2Patch.lastFail != "noEquip") {
                CfxXl2Patch.lastFail = "noEquip";
                CfxXl2Patch.diag("wait noEquip");
            }
            return false;
        }
        var C:Object = util["Sam4Xl2Controller"];
        if (C == undefined || C == null || typeof C.init != "function") {
            if (CfxXl2Patch.lastFail != "noController") {
                CfxXl2Patch.lastFail = "noController";
                CfxXl2Patch.diag("wait noController");
            }
            return false;
        }
        if (C[CfxXl2Patch.HOOK_FLAG] == true) return true;
        C[CfxXl2Patch.HOOK_FLAG] = true;
        var orig:Function = C.init;
        C.init = function(ref:Object, param:Object):Void {
            orig.call(C, ref, param);
            CfxXl2Patch.attach(ref);
        };
        CfxXl2Patch.patchRayCost(C);
        CfxXl2Patch.diag("hooked controller");
        return true;
    }

    /** Wrap the controller's own fire function once it has been installed on a unit. */
    static function attach(ref:Object):Void {
        if (ref == null || ref[CfxXl2Patch.WRAP_FLAG] == true) return;
        var inner:Function = ref["fire"];
        if (typeof inner != "function") return;
        var unit:MovieClip = ref["自机"];
        if (unit == null) return;
        ref[CfxXl2Patch.WRAP_FLAG] = true;
        var wrapped:Function = function(muzzle:MovieClip, props:Object):Boolean {
            return CfxXl2Patch.shot(ref, inner, muzzle, props);
        };
        ref["fire"] = wrapped;
        var slot:String = String(ref["xl2Slot"]);
        if (unit[slot + "射击"] === inner) unit[slot + "射击"] = wrapped;
    }

    // -------------------------------------------------------------------- shot path

    /** Function.call is typed as returning Object; the fire entry reports Boolean. */
    static function callFire(inner:Function, unit:MovieClip, muzzle:MovieClip, props:Object):Boolean {
        var r:Object = inner.call(unit, muzzle, props);
        return r == true;
    }

    static function shot(ref:Object, inner:Function, muzzle:MovieClip, props:Object):Boolean {
        var unit:MovieClip = ref["自机"];
        var kind:String = (props == null) ? null : String(props["子弹种类"]);
        if (props == null || kind != CfxXl2Patch.PULSE) return CfxXl2Patch.callFire(inner, unit, muzzle, props);

        var ray:Boolean = CfxXl2Patch.isRay(ref);
        var moved:Boolean = false;
        var bx:Number = 0;
        var by:Number = 0;
        if (muzzle != null) {
            if (muzzle.__cfxBaseX == undefined) {
                muzzle.__cfxBaseX = muzzle._x;
                muzzle.__cfxBaseY = muzzle._y;
            }
            bx = Number(muzzle.__cfxBaseX);
            by = Number(muzzle.__cfxBaseY);
            if (ray) {
                muzzle._x = bx + CfxXl2Patch.SHORT_DX;
                muzzle._y = by + CfxXl2Patch.SHORT_DY;
            } else if (ref["nearUpperNext"] == false) {
                muzzle._x = bx + CfxXl2Patch.LOWER_DX;
                muzzle._y = by + CfxXl2Patch.LOWER_DY;
            } else {
                muzzle._x = bx;
                muzzle._y = by;
            }
            moved = true;
        }

        // The controller copies these props for the shot (and for a beam it rewrites 子弹种类), so the
        // template has to carry the beam values while the shot is dispatched, then go back.
        var savedSound:Object = props["声音"];
        var savedSpread:Object = props["子弹散射度"];
        var savedStandSpread:Object = props["站立子弹散射度"];
        var savedMuzzleFx:Object = props["发射效果"];
        if (ray) {
            // 死亡激光的枪口蓝焰改由 CfxBeamLightningPatch 在枪管下方的光束层里池化播放，
            // 这里先拦掉默认的特效层枪火，避免它盖住枪管（脉冲模式不受影响）。
            props["发射效果"] = "";
            // Standing fire is a dead straight line: the engine would otherwise still roll its
            // standing spread. Walking fire is left completely alone -- the engine's own scatter is
            // what the visible rays fan with, so there is nothing left here to keep in sync.
            if (!CfxXl2Patch.isMoving(unit)) {
                props["子弹散射度"] = 0;
                props["站立子弹散射度"] = 0;
            }

            // The beam keeps the weapon's own muzzle burst (铁枪能量弹枪火) so a held ray reads like
            // the pulse shot.
            var now:Number = getTimer();
            var since:Number = now - CfxXl2Patch.lastRaySound;
            if (!(CfxXl2Patch.lastRaySound > -100000) || since > CfxXl2Patch.RAY_BURST_GAP) {
                props["声音"] = CfxXl2Patch.RAY_START_SOUND;
                CfxXl2Patch.lastRaySound = now;
            } else if (since >= CfxXl2Patch.RAY_LOOP_GAP) {
                props["声音"] = CfxXl2Patch.RAY_LOOP_SOUND;
                CfxXl2Patch.lastRaySound = now;
            } else {
                props["声音"] = "";
            }
            // Stamp this shot's cadence: the ray sweeps at 20/s while the pulse keeps the item's
            // authored 10/s. executeShot consumes the stamp and clears it on every exit path.
            unit.__pendingFireInterval = CfxXl2Patch.RAY_INTERVAL_MS;

            // Trigger is down: arm the cooldown tail.
            CfxXl2Patch.rayHot = true;
            CfxXl2Patch.lastRayFire = now;
        }

        var fired:Boolean = CfxXl2Patch.callFire(inner, unit, muzzle, props);

        if (moved == true) CfxXl2Patch.restore(muzzle);
        if (ray) {
            // Anything that does not go through the engine's cadence (a stand-in, a blocked shot)
            // would leave the stamp behind and speed the next pulse up; clear our own value only.
            if (unit.__pendingFireInterval == CfxXl2Patch.RAY_INTERVAL_MS) unit.__pendingFireInterval = 0;
            props["声音"] = savedSound;
            props["子弹散射度"] = savedSpread;
            props["站立子弹散射度"] = savedStandSpread;
            props["发射效果"] = savedMuzzleFx;
            if (fired == true) CfxXl2Patch.clampShotPose(ref, unit);
        }
        return fired;
    }
}
