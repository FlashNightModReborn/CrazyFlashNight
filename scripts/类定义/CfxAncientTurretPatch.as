// CfxAncientTurretPatch -- active skill "auto turret" for 混沌使者 / 王国毁灭者.
//
// Both weapons are data-only item entries. Their <lifecycle> names four global routines in
// _root["装备生命周期函数"] (混沌使者初始化 / 混沌使者周期 / 王国毁灭者初始化 / 王国毁灭者周期)
// and their <skill> names 混沌使者炮塔 / 王国毁灭者炮塔 in _root["主动战技函数"]["长枪"].
// This patch registers both sets while the logic swf boots and keeps a lightweight frame
// watchdog alive, because the game resets _root["装备生命周期函数"] = {} while its own frame
// scripts load (any late reset would otherwise silently drop our routines).
//
// Turret behaviour (armed with the weapon skill key, default F):
//   * deploy: the gun is put down on the ground in front of the hero as its own visible
//     MovieClip (the exported 枪-长枪-混沌使者 / 枪-长枪-王国毁灭者 symbol attached into
//     gameworld, so it stays where it was dropped even if the hero walks away). The hero's
//     hand-held copy is hidden and the hand-held fire gate (man.射击许可标签) is closed while
//     the turret is out; movement stays free;
//   * every turretFireIntervalMs the turret picks the nearest live enemy inside turretRange
//     (2D X+Z grid, measured from the drop point) and fires one volley through the standard
//     _root["子弹区域shoot传递"] pipeline with the weapon's own bullet props
//     (ShootInitCore.generateBulletProps), aimed at the target. One round of the weapon's
//     magazine is consumed per volley (WeaponAmmoRuntime.consume);
//   * magazine empty -> auto reload for turretReloadMs through ReloadManager.commitMagazine
//     (hero spends one 弹匣 pack of clipname, NPC refills for free); if no pack is available
//     the turret packs itself up;
//   * F again recalls it, the 30 s timer runs out, the hero dies / swaps weapon or attack
//     mode, or the map changes (lifecycle dispose). After a recall the weapon skill enters
//     the 10 s shared cooldown (ManualCooldownService for the hero);
//   * 混沌使者 keeps its "longer trigger pull = tighter spread" property: while firing, the
//     effective spread ramps from base diffusion down to minDiffusion at spreadDecayPerSec
//     and recovers symmetrically after the trigger is released. Applied to the hand-held
//     shot template (站立/移动子弹散射度) and to turret volleys.
//
// #541: the normal sender already preserves shotReceipt. No Sam4 patch is installed here.

class CfxAncientTurretPatch {

    static var BOOT_FLAG:String = "__cfxAncientTurretBoot";
    static var HOOK_FLAG:String = "__cfxAncientTurretHook";
    static var FRAME_MS:Number = 33.33333;
    // Deploy settle window: no volley while F is still held, while the 拾取/切换 pose is
    // still playing, and for this long after placing, so the turret never spits rounds at
    // the deploy moment.
    static var DEPLOY_GUARD_MS:Number = 1000;
    // After a recall hands the long gun back, keep hand-held fire closed briefly so a
    // held attack key from 空手 cannot auto-fire the returning gun during the recall anim.
    static var RECALL_HAND_GRACE_MS:Number = 350;
    // 混沌使者炮塔自动换弹时长（用户要求：放置后自动换弹 1 秒）。
    static var CHAOS_TURRET_RELOAD_MS:Number = 1000;
    // Final-pipeline shot shield: a deploy / recall transition must never emit bullets.
    // Any hero shot during the deploy (turret out) or inside this silence window after a
    // recall is dropped before 子弹区域shoot传递 can create it; hero rounds already in
    // flight when a turret is placed are swept too.
    static var DEPLOY_SILENCE_MS:Number = 1400;
    static var RECALL_SILENCE_MS:Number = 800;
    static var HERO_SWEEP_MS:Number = 750;
    static var _gateDepth:Number = 0;
    static var _gateLoggedMs:Number = -99999;
    // Keep the bounded trace local to this run. A global SOL would cross save slots.
    static var _diagLog:String = "";
    static var _diagSeq:Number = 0;

    static var CHAOS:String = "混沌使者";
    static var KING:String = "王国毁灭者";
    static var CHAOS_SKILL:String = "混沌使者炮塔";
    static var KING_SKILL:String = "王国毁灭者炮塔";
    static var CHAOS_INIT:String = "混沌使者初始化";
    static var CHAOS_CYCLE:String = "混沌使者周期";
    static var KING_INIT:String = "王国毁灭者初始化";
    static var KING_CYCLE:String = "王国毁灭者周期";

    // 混沌使者 fire loop. The SFX wire can only play a sample once (no stop, no loop), and the
    // gun's report is a continuous loop: re-triggering it per shot chopped the sound and played
    // the whole 3.5 s sample on a single click. The loop therefore lives in a tiny movie
    // (sounds/cfx/chaos_fire.swf) driven by a Flash Sound object: every shot pulses it (start
    // once, keep playing), and the loop is cut CHAOS_FIRE_HOLD_MS after the last shot, so
    // sustained fire is seamless and a released trigger falls silent immediately, followed by
    // the rotor spin-down sample (Minigun_ancient_rotor_stop). The trimmed wire sample is kept
    // only as a per-shot fallback if that movie never loads.
    static var CHAOS_LIBS:Array = ["sounds/cfx/chaos_fire.swf", "../sounds/cfx/chaos_fire.swf"];
    static var SND_CHAOS_WIRE:String = "minigun_ancient_burst_loop.wav";
    static var SND_CHAOS_STOP:String = "Minigun_ancient_rotor_stop.wav";
    // The loop sample is mastered hot; scale it down (0.56 ~= -5 dB) so it sits with the rest.
    static var CHAOS_FIRE_VOL:Number = 0.56;
    // When a burst ends the stop sample starts immediately while the loop crossfades out
    // over this many ms, so the two overlap instead of hard-cutting into a gap.
    static var CHAOS_FIRE_FADE_MS:Number = 140;
    static var CHAOS_FIRE_HOLD_MS:Number = 260;
    static var chaosLastShotMs:Number = -99999;
    static var chaosLoopLive:Boolean = false;
    // True from the first shot of a burst until the loop is cut and the rotor stop plays.
    static var chaosBurst:Boolean = false;

    static var beats:Number = 0;
    static var lastFail:String = "";
    static var installLogged:Boolean = false;
    static var lastBlockReason:String = "";
    static var lastBlockBeat:Number = -9999;

    static var _glb:Object = null;
    static var _tcm:Object = null;
    static var _ammo:Object = null;
    static var _reloader:Object = null;
    static var _shootInit:Object = null;
    static var _fireCore:Object = null;
    static var _cooldown:Object = null;
    static var _unitUtil:Object = null;
    static var _lastBlockToastMs:Number = -99999;
    static var _tpSeq:Number = 0;

    // one-time closures / descriptors (identity is compared by tryInstall)
    static var _fnInitC:Function = null;
    static var _fnCycleC:Function = null;
    static var _fnInitK:Function = null;
    static var _fnCycleK:Function = null;
    static var _skillChaos:Object = null;
    static var _skillKing:Object = null;

    // ------------------------------------------------------------------ weapon skills
    // 法外狂徒 (outlaw revolver) and 超级跟班 (sidekick SMG) passive skills.  These live in
    // the same loader class because the game only boots this one patch entry; they are
    // completely independent of the turret state machine above.
    static var SKILL_OUTLAW_NAME:String = "法外狂徒";
    static var SKILL_OUTLAW_DRESS:String = "枪-手枪-法外狂徒";
    static var SKILL_SIDEKICK_NAME:String = "超级跟班";
    static var SKILL_SIDEKICK_DRESS:String = "枪-手枪-超级跟班";
    static var SKILL_BLAST_POWER:Number = 1000;
    static var SKILL_BLAST_RADIUS:Number = 160;
    static var SKILL_STREAK_HITS:Number = 6;
    static var SKILL_STREAK_POWER:Number = 2000;
    static var SKILL_CRIT_POWER:Number = 500;
    static var SKILL_TRAP_RADIUS:Number = 100;
    static var SKILL_TRAP_TICK_POWER:Number = 500;
    static var SKILL_TRAP_DURATION_MS:Number = 5000;
    static var SKILL_TRAP_INTERVAL_MS:Number = 1000;
    static var SKILL_TRAP_SOUND:String = "SW3_WEP_SMG_Idle_Electric_Loop_01.wav";
    // 王国毁灭者 rocket explosion sound (the rocket's 消失 frame normally leaves it silent).
    static var KING_BOOM_SOUND:String = "rocket-explosion2.wav";
    // Recall teleport-back sounds (same pair the old teleport vanish/arrive fx played).
    static var TP_VANISH_SOUND:String = "超时空音效.wav";
    static var TP_ARRIVE_SOUND:String = "闪现.wav";
    static var _tpSndSeq:Number = 0;
    static var SKILL_EF_CRIT:Number = 64;

    static var _skillScope:Object = null;
    static var _skillHeroDisp:Object = null;
    static var _skillQueue:Array = null;
    static var _skillTraps:Array = null;
    static var _skillFx:Array = null;
    static var _skillStreakTarget:Object = null;
    static var _skillStreakCount:Number = 0;
    static var _skillPrevMs:Number = -1;
    static var _skillLastSweepBeat:Number = -9999;
    static var _skillBoltSeq:Number = 0;
    static var _skillFxSeq:Number = 0;
    static var _skillTrapSeq:Number = 0;
    static var _skillAddHook:Boolean = false;
    static var _skillRemoveHook:Boolean = false;
    static var _skillDmgClass:Object = null;
    static var _skillFactoryClass:Object = null;
    static var _skillBqpClass:Object = null;
    static var _skillHookLogged:Boolean = false;

    static function pkg(path:String):Object {
        var node:Object = _global;
        var parts:Array = path.split(".");
        var i:Number = 0;
        for (i = 0; i < parts.length; i++) {
            if (node === undefined || node === null) return null;
            node = node[parts[i]];
        }
        if (node === undefined) return null;
        return node;
    }

    static function glb():Object {
        if (_glb == null) _glb = pkg("org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding");
        return _glb;
    }
    static function targetCache():Object {
        if (_tcm == null) _tcm = pkg("org.flashNight.arki.unit.UnitComponent.Targetcache.TargetCacheManager");
        return _tcm;
    }
    static function ammoRuntime():Object {
        if (_ammo == null) _ammo = pkg("org.flashNight.arki.unit.Action.Shoot.WeaponAmmoRuntime");
        return _ammo;
    }
    static function reloader():Object {
        if (_reloader == null) _reloader = pkg("org.flashNight.arki.unit.Action.Shoot.ReloadManager");
        return _reloader;
    }
    static function shootInitCore():Object {
        if (_shootInit == null) _shootInit = pkg("org.flashNight.arki.unit.Action.Shoot.ShootInitCore");
        return _shootInit;
    }
    static function fireCore():Object {
        if (_fireCore == null) _fireCore = pkg("org.flashNight.arki.unit.Action.Shoot.WeaponFireCore");
        return _fireCore;
    }
    static function cooldownService():Object {
        if (_cooldown == null) _cooldown = pkg("org.flashNight.arki.unit.Action.Skill.ManualCooldownService");
        return _cooldown;
    }
    static function unitUtil():Object {
        if (_unitUtil == null) _unitUtil = pkg("org.flashNight.arki.unit.UnitUtil");
        return _unitUtil;
    }

    // ------------------------------------------------------------------ boot

    static function boot(scope:Object):Void {
        if (scope == undefined || scope == null) scope = _root;
        scope._lockroot = false;
        // Wolf2 patches share this independent boot entry; guard for isolated turret fixtures.
        if (typeof CfxBattlePistolPatch != "undefined") CfxBattlePistolPatch.boot(scope);
        if (typeof CfxLkwdkwPatch != "undefined") CfxLkwdkwPatch.boot(scope);
        CfxAncientTurretPatch.ensureShotGate();
        CfxAncientTurretPatch.chaosLib();
        CfxAncientTurretPatch.patchDressupHook();
        CfxAncientTurretPatch.ensureSkillSystem();
        var first:Boolean = _root[CfxAncientTurretPatch.BOOT_FLAG] != true;
        _root[CfxAncientTurretPatch.BOOT_FLAG] = true;
        if (!first) {
            CfxAncientTurretPatch.tryInstall();
            return;
        }
        CfxAncientTurretPatch.diagReset();
        // Persistent watchdog: re-registers our global routines whenever the game rebuilds
        // its tables. Retained turret compatibility is outside the Sam4 retirement scope.
        var poll:MovieClip = _root["createEmptyMovieClip"]("__cfxAncientPoll", 55351);
        poll.onEnterFrame = function():Void {
            CfxAncientTurretPatch.ensureShotGate();
            CfxAncientTurretPatch.patchDressupHook();
            CfxAncientTurretPatch.tryInstall();
            CfxAncientTurretPatch.ensureSkillSystem();
            CfxAncientTurretPatch.tickSkillSystem();
            CfxAncientTurretPatch.chaosFireTick();
            CfxAncientTurretPatch.beats = CfxAncientTurretPatch.beats + 1;
        };
    }

    /**
     * Wrap _root.装备引用配置.配置装扮 so the patch can
     *   * immediately hide every long-gun skin created on the hero while the turret is out
     *     (the 空手 animation timeline instantiates a fresh 主角肢体素材/长枪 per frame), and
     *   * move 王国毁灭者's back-slung copy up a little without touching its hand grip.
     * Re-applied by the poll watchdog because the shim object may be rebuilt.
     */
    static function patchDressupHook():Void {
        var cfg:Object = _root["装备引用配置"];
        if (cfg == null || typeof cfg["配置装扮"] != "function") return;
        var cur:Function = cfg["配置装扮"];
        if (cur["__cfxAncientHook"] === true) return;
        var orig:Function = cur;
        var wrapped:Function = function(container:MovieClip, skinConfig:String, instanceName:String, referenceName:String):MovieClip {
            var res:MovieClip = orig(container, skinConfig, instanceName, referenceName);
            if (referenceName == "长枪_引用" && container != null) {
                var unit:MovieClip = null;
                try { unit = container._parent._parent._parent; } catch (eU:Error) { unit = null; }
                if (unit != null) {
                    var modeNow:String = String(unit["攻击模式"]);
                    if (modeNow != "长枪") {
                        var hideBack:Boolean = CfxAncientTurretPatch.isTurretOut(unit);
                        if (hideBack) {
                            CfxAncientTurretPatch.registerBackGunHide(unit, container, res);
                        } else {
                            var isKing:Boolean = false;
                            if (skinConfig != null && String(skinConfig) == "枪-长枪-王国毁灭者") isKing = true;
                            if (!isKing) isKing = CfxAncientTurretPatch.isKingLongGun(unit);
                            if (isKing) CfxAncientTurretPatch.adjustBackGun(unit, container, res);
                        }
                    }
                }
            }
            return res;
        };
        wrapped["__cfxAncientHook"] = true;
        cfg["配置装扮"] = wrapped;
    }

    static function isKingLongGun(unit:MovieClip):Boolean {
        if (unit == null) return false;
        var it:Object = unit["长枪"];
        if (it != null) {
            if (typeof it == "string") {
                if (String(it) == "王国毁灭者") return true;
            } else if (it.name != undefined && String(it.name) == "王国毁灭者") {
                return true;
            }
        }
        var skin:String = unit["长枪_装扮"] != undefined ? String(unit["长枪_装扮"]) : "";
        if (skin == "枪-长枪-王国毁灭者") return true;
        var attr:Object = unit["长枪属性"];
        if (attr != null && attr.dressup != undefined && String(attr.dressup) == "枪-长枪-王国毁灭者") return true;
        var wd:Object = unit["长枪数据"];
        if (wd != null && wd.data != null && wd.data.dressup != undefined
                && String(wd.data.dressup) == "枪-长枪-王国毁灭者") return true;
        return false;
    }

    /**
     * 王国毁灭者: the grip calibration moved the origin down/right, which also lowered the
     * slung-on-back copy. Raise the holder itself (not the skin, so a dressup refresh keeps
     * the offset) whenever the gun is worn instead of held.
     */
    static function adjustBackGun(unit:MovieClip, container:MovieClip, res:MovieClip):Void {
        if (unit == null || container == null) return;
        if (String(unit["攻击模式"]) == "长枪") return;
        if (!CfxAncientTurretPatch.isKingLongGun(unit)) return;
        if (container["__cfxKingRaised"] === true) return;
        var par:MovieClip = null;
        var man:MovieClip = null;
        try { par = container._parent; } catch (e0:Error) { par = null; }
        if (par == null) return;
        try { man = par._parent; } catch (e1:Error) { man = null; }
        if (man == null) return;
        var upLocal:Number = -108;
        var dx:Number = 0;
        var dy:Number = upLocal;
        try {
            var p0:Object = {x: 0, y: 0};
            var p1:Object = {x: 0, y: upLocal};
            man.localToGlobal(p0);
            man.localToGlobal(p1);
            par.globalToLocal(p0);
            par.globalToLocal(p1);
            dx = Number(p1.x) - Number(p0.x);
            dy = Number(p1.y) - Number(p0.y);
        } catch (e2:Error) {
            dx = 0;
            dy = upLocal;
        }
        if (!isFinite(dx) || !isFinite(dy) || (dx == 0 && dy == 0)) return;
        try {
            container._x = Number(container._x) + dx;
            container._y = Number(container._y) + dy;
            container.__cfxKingRaised = true;
        } catch (e3:Error) {}
    }

    static function registerBackGunHide(unit:MovieClip, container:MovieClip, res:MovieClip):Void {
        var ref:Object = CfxAncientTurretPatch.getLiveRef(unit, "长枪");
        if (ref == null || ref.turretOn !== true) return;
        CfxAncientTurretPatch.noteHidden(ref, container);
        CfxAncientTurretPatch.noteHidden(ref, res);
    }

    /**
     * While a turret is out the long gun itself is lying on the ground: block every
     * long-gun attack-mode switch attempt (key 4, pick-up manager, scene routes...). Units
     * copy the formal template routine at initialization; no dynamic rebinding is needed.
     */
    static function canSwitchToLongGun(unit:MovieClip):Boolean {
        if (!CfxAncientTurretPatch.isTurretOut(unit)) return true;
        var now:Number = getTimer();
        if (now - CfxAncientTurretPatch._lastBlockToastMs > 1500) {
            CfxAncientTurretPatch._lastBlockToastMs = now;
            CfxAncientTurretPatch.notify(CfxAncientTurretPatch.getLiveRef(unit, "长枪"), "炮塔放置中，无法切换长枪");
        }
        return false;
    }



    static function isTurretOut(unit:MovieClip):Boolean {
        if (unit == null || unit.__ancientTurret == null) return false;
        var ref:Object = CfxAncientTurretPatch.getLiveRef(unit, "长枪");
        return ref != null && ref.turretOn === true;
    }

    static function ensureFns():Void {
        if (CfxAncientTurretPatch._fnInitC != null) return;
        CfxAncientTurretPatch._fnInitC = function(ref:Object, param:Object):Void {
            CfxAncientTurretPatch.initWeapon(ref, param, "chaos");
        };
        CfxAncientTurretPatch._fnCycleC = function(ref:Object, param:Object):Void {
            CfxAncientTurretPatch.tick(ref);
        };
        CfxAncientTurretPatch._fnInitK = function(ref:Object, param:Object):Void {
            CfxAncientTurretPatch.initWeapon(ref, param, "king");
        };
        CfxAncientTurretPatch._fnCycleK = function(ref:Object, param:Object):Void {
            CfxAncientTurretPatch.tick(ref);
        };
        CfxAncientTurretPatch._skillChaos = CfxAncientTurretPatch.buildSkill("chaos");
        CfxAncientTurretPatch._skillKing = CfxAncientTurretPatch.buildSkill("king");
    }

    static function registerAll():Boolean {
        var life:Object = _root["装备生命周期函数"];
        var skills:Object = _root["主动战技函数"];
        if (life == null || skills == null) return false;
        CfxAncientTurretPatch.ensureFns();
        if (life[CfxAncientTurretPatch.CHAOS_INIT] !== CfxAncientTurretPatch._fnInitC) {
            life[CfxAncientTurretPatch.CHAOS_INIT] = CfxAncientTurretPatch._fnInitC;
        }
        if (life[CfxAncientTurretPatch.CHAOS_CYCLE] !== CfxAncientTurretPatch._fnCycleC) {
            life[CfxAncientTurretPatch.CHAOS_CYCLE] = CfxAncientTurretPatch._fnCycleC;
        }
        if (life[CfxAncientTurretPatch.KING_INIT] !== CfxAncientTurretPatch._fnInitK) {
            life[CfxAncientTurretPatch.KING_INIT] = CfxAncientTurretPatch._fnInitK;
        }
        if (life[CfxAncientTurretPatch.KING_CYCLE] !== CfxAncientTurretPatch._fnCycleK) {
            life[CfxAncientTurretPatch.KING_CYCLE] = CfxAncientTurretPatch._fnCycleK;
        }
        var lq:Object = skills["长枪"];
        if (lq == null) {
            lq = {};
            skills["长枪"] = lq;
        }
        if (lq[CfxAncientTurretPatch.CHAOS_SKILL] !== CfxAncientTurretPatch._skillChaos) {
            lq[CfxAncientTurretPatch.CHAOS_SKILL] = CfxAncientTurretPatch._skillChaos;
        }
        if (lq[CfxAncientTurretPatch.KING_SKILL] !== CfxAncientTurretPatch._skillKing) {
            lq[CfxAncientTurretPatch.KING_SKILL] = CfxAncientTurretPatch._skillKing;
        }
        return true;
    }

    static function tryInstall():Boolean {
        if (!CfxAncientTurretPatch.registerAll()) {
            CfxAncientTurretPatch.lastFail = "waiting lifecycle/skill tables";
            return false;
        }
        if (CfxAncientTurretPatch.installLogged !== true || _root[CfxAncientTurretPatch.HOOK_FLAG] !== true) {
            CfxAncientTurretPatch.installLogged = true;
            _root[CfxAncientTurretPatch.HOOK_FLAG] = true;
            CfxAncientTurretPatch.diag("hooks installed beat=" + CfxAncientTurretPatch.beats
                + " lifeTable=" + (_root["装备生命周期函数"] != null)
                + " skillTable=" + (_root["主动战技函数"] != null)
                + " lqSkills=" + (_root["主动战技函数"] != null && _root["主动战技函数"]["长枪"] != null));
        }
        return true;
    }

    static function buildSkill(mode:String):Object {
        var s:Object = {};
        s["原子释放"] = true;
        s["初始化"] = null;
        s["释放许可判定"] = function(unit:MovieClip):Boolean {
            return CfxAncientTurretPatch.canUseLongGun(unit, mode);
        };
        s["释放"] = function(unit:MovieClip):Boolean {
            return CfxAncientTurretPatch.useLongGun(unit, mode);
        };
        return s;
    }

    /**
     * 长枪战技只负责部署。强制写回长枪模式也不能将回收当作普通战技提交。
     * 手动回收由空手上下文的独立控制完成。
     */
    static function canUseLongGun(unit:MovieClip, mode:String):Boolean {
        if (unit == null) return false;
        var ref:Object = CfxAncientTurretPatch.getLiveRef(unit, "长枪");
        if (ref == null || ref.ancientIsLongGun !== true) return false;
        if (String(ref.ancientMode) != mode) return false;
        if (ref.turretOn === true) return false;
        return CfxAncientTurretPatch.canTrigger(unit, mode);
    }

    static function useLongGun(unit:MovieClip, mode:String):Boolean {
        var ref:Object = CfxAncientTurretPatch.getLiveRef(unit, "长枪");
        if (ref == null) return false;
        if (ref.turretOn === true) return false;
        return CfxAncientTurretPatch.trigger(unit, mode);
    }

    // ------------------------------------------------------------------ empty-hand mode / recall

    static function switchToLongGun(unit:MovieClip, item:Object):Boolean {
        if (unit == null) return false;
        if (String(unit["攻击模式"]) == "长枪") return true;
        if (item != null && unit["长枪"] !== item) return true;   // gun no longer equipped
        if (unit["长枪"] == null) return true;
        if (typeof unit["攻击模式切换"] != "function") return false;
        try {
            unit["攻击模式切换"]("长枪");
        } catch (e:Error) {}
        return String(unit["攻击模式"]) == "长枪";
    }

    static function queueBack(ref:Object):Void {
        ref.backPending = true;
        ref.backActivation = ref.activation;
        ref.backDeadline = CfxAncientTurretPatch.currentFrame() + 600;
    }

    /** Watchdog: keep retrying the forced switch back to 长枪 until it lands. */
    static function flushBack(ref:Object, unit:MovieClip):Void {
        if (ref.backPending !== true) return;
        if (ref.backActivation !== ref.activation || !CfxAncientTurretPatch.isLive(ref)
                || CfxAncientTurretPatch.currentFrame() > ref.backDeadline || !(unit.hp > 0)) {
            ref.backPending = false;
            ref.backActivation = null;
            return;
        }
        if (unit.倒地 || unit.浮空 || unit.状态 == "击倒" || unit.状态 == "倒地" || unit.状态 == "血腥死") return;
        var activation:Object = ref.backActivation;
        var switched:Boolean = CfxAncientTurretPatch.switchToLongGun(unit, ref.item);
        if (!CfxAncientTurretPatch.continueActivation(ref, activation)) return;
        if (switched && ref.backActivation === activation) {
            ref.backPending = false;
            ref.backActivation = null;
            CfxAncientTurretPatch.startPostRecallGrace(unit, ref);
        }
    }

    /** Bars the deploy press from re-arming the skill (held-skill contract) until F is released. */
    static function clearHeldSkill(unit:MovieClip, ref:Object):Void {
        if (unit != null && unit.__weaponSkillUntilExit === ref) delete unit.__weaponSkillUntilExit;
    }

    static function shootCore():Object {
        return CfxAncientTurretPatch.pkg("org.flashNight.arki.unit.Action.Shoot.ShootCore");
    }

    /**
     * Closes the hand-held fire gate while the turret is out. 拾取 / 空手 pose changes
     * install a fresh man whose 射击许可标签 defaults to true again, so the gate must be
     * re-applied after every pose change and on every tick, not just once in trigger().
     */
    static function blockHandFire(ref:Object, unit:MovieClip):Void {
        if (ref == null || unit == null || ref.turretOn !== true) return;
        var man:Object = unit.man;
        CfxAncientTurretPatch.closeHandFireGate(ref, man);
    }

    /** 炮塔放置中短枪（手枪/双枪）仍可开火：只对长枪/空手姿态关闭手持射击门。 */
    static function isSidearmMode(unit:Object):Boolean {
        if (unit == null) return false;
        var m:String = String(unit["攻击模式"]);
        return m == "手枪" || m == "手枪2" || m == "双枪";
    }

    /** 外部接管或原本关闭的射击门不归本次激活，结束时也不应替其开门。 */
    static function closeHandFireGate(ref:Object, man:Object):Void {
        var activation:Object = ref.activation;
        if (man == null || activation == null) return;
        // 炮塔放置中切到短枪后，新姿态的 man 默认射击许可=true，不能再被本门封住。
        if (CfxAncientTurretPatch.isSidearmMode(ref["自机"])) return;
        var owner:Object = man.__cfxAncientFireOwner;
        if (owner != null && owner !== activation) return;
        if (owner == null && man.射击许可标签 === false) return;
        try {
            man.__cfxAncientFireOwner = activation;
            if (man.射击许可标签 !== false) man.射击许可标签 = false;
            ref.blockedFire = true;
        } catch (eFire:Error) {}
    }

    /** Cancels any 长枪/手枪 cadence already running when the turret is deployed. */
    static function stopHandShooting(unit:MovieClip):Void {
        if (unit == null) return;
        try {
            var sc:Object = CfxAncientTurretPatch.shootCore();
            if (sc != null && typeof sc["cleanup"] == "function") sc["cleanup"](unit, false);
        } catch (eShoot:Error) {}
    }

    /** True while a bullet clip / object-chain projectile is still live in the scene. */
    static function shotAlive(b:Object):Boolean {
        if (b == null) return false;
        try {
            if (b.__chainDead === true) return false;
            if (typeof b == "movieclip" && b._parent == undefined) return false;
            if (typeof b.removeMovieClip != "function") return false;
        } catch (e:Error) {
            return false;
        }
        return true;
    }

    /**
     * Remembers every projectile launched by the turret itself (the return value of
     * 子弹区域shoot传递: a MovieClip clip or a pure object-chain bullet). 联弹 bullets
     * keep growing extra unit bodies for several frames after launch; without this list
     * a recall mid-burst leaves fresh bullets appearing in the air during the recall
     * portal animation.
     */
    static function trackShot(ref:Object, shot:Object):Void {
        if (ref == null || shot == null) return;
        try {
            if (typeof shot.removeMovieClip != "function") return;
            shot.__cfxAncientTurretShot = true;
        } catch (eMark:Error) {}
        var list:Array = ref.shotBullets;
        if (list == null) {
            list = [];
            ref.shotBullets = list;
        }
        for (var i:Number = list.length - 1; i >= 0; i--) {
            if (!CfxAncientTurretPatch.shotAlive(list[i])) list.splice(i, 1);
        }
        shot.__cfxTurretOwner = ref.activation;
        list.push(shot);
        if (list.length > 64) list.splice(0, list.length - 64);
    }

    /** Destroys every turret-launched projectile still in the air (recall / expiry / abort). */
    static function clearShotBullets(ref:Object):Void {
        if (ref == null) return;
        var list:Array = ref.shotBullets;
        var activation:Object = ref.activation;
        if (list != null) {
            for (var i:Number = list.length - 1; i >= 0; i--) {
                var b:Object = list[i];
                if (ref.activation !== activation) break;
                if (!CfxAncientTurretPatch.shotAlive(b) || b.__cfxTurretOwner !== activation) continue;
                try {
                    b.removeMovieClip();
                } catch (eRm:Error) {}
            }
        }
        if (list != null) list.length = 0;
    }

    /** Brief hand-fire grace after a recall returns the long gun (see RECALL_HAND_GRACE_MS). */
    static function startPostRecallGrace(unit:MovieClip, ref:Object):Void {
        if (!CfxAncientTurretPatch.isLive(ref)) return;
        ref.handGraceUntilMs = getTimer() + CfxAncientTurretPatch.RECALL_HAND_GRACE_MS;
        ref.graceActivation = ref.activation;
        CfxAncientTurretPatch.enforcePostRecallGate(ref, unit);
    }

    /** Poll watchdog: keep the hand fire gate shut during the post-recall grace, then restore. */
    static function enforcePostRecallGate(ref:Object, unit:MovieClip):Void {
        if (!(ref.handGraceUntilMs > 0)) return;
        if (ref.graceActivation !== ref.activation || !CfxAncientTurretPatch.isLive(ref) || !(unit.hp > 0)) {
            ref.handGraceUntilMs = 0;
            ref.graceActivation = null;
            return;
        }
        var man:Object = unit.man;
        if (getTimer() < ref.handGraceUntilMs) {
            CfxAncientTurretPatch.closeHandFireGate(ref, man);
            return;
        }
        if (ref.turretOn !== true && man.__cfxAncientFireOwner === ref.activation) {
            man.__cfxAncientFireOwner = null;
            man.射击许可标签 = true;
        }
        ref.handGraceUntilMs = 0;
        ref.graceActivation = null;
    }

    // ------------------------------------------------------------------ shot shield

    static function diagReset():Void {
        CfxAncientTurretPatch._diagLog = "";
        CfxAncientTurretPatch._diagSeq = 0;
    }

    static function diagLog(msg:String):Void {
        if (_root.__cfxAncientDiagnostics !== true || msg == null) return;
        CfxAncientTurretPatch._diagSeq = Number(CfxAncientTurretPatch._diagSeq) + 1;
        if (CfxAncientTurretPatch._diagSeq > 240) return;
        CfxAncientTurretPatch._diagLog = CfxAncientTurretPatch._diagLog + " | " + msg;
    }

    static function heroName():String {
        var nm:Object = _root["控制目标"];
        return nm != null ? String(nm) : "";
    }

    static function isHeroShot(prop:Object):Boolean {
        if (prop == null) return false;
        var nm:String = CfxAncientTurretPatch.heroName();
        if (nm == "") return false;
        return String(prop["发射者"]) == nm;
    }

    static function isTurretDeployed(unit:MovieClip):Boolean {
        if (unit == null) return false;
        var ref:Object = CfxAncientTurretPatch.getLiveRef(unit, "长枪");
        return ref != null && ref.turretOn === true;
    }

    static function silenceHeroFire(unit:MovieClip, ms:Number):Void {
        var ref:Object = CfxAncientTurretPatch.getLiveRef(unit, "长枪");
        if (ref == null) return;
        var until:Number = getTimer() + (ms > 0 ? ms : 0);
        if (until > ref.silenceUntilMs) ref.silenceUntilMs = until;
    }

    /**
     * True for a hand-held hero projectile that must not exist right now: anything while
     * the hero's own turret is deployed (the hero is in 空手), or anything inside the
     * short silence window after a recall while the portal / stance hand-back settles.
     * Marked turret volleys (bp.__cfxAncientTurretShot) always pass.
     */
    static function shouldDropShot(prop:Object):Boolean {
        if (prop == null) return false;
        if (prop["__cfxAncientTurretShot"] === true) return false;
        // Derived/secondary shots (炮弹/火箭命中后的爆炸、爆炸散射子级) carry
        // lockShooterAttributes; they belong to a projectile that already passed the gate
        // (e.g. the kingdom rocket's 消失 frame spawning 普通爆炸) and must never be
        // mistaken for hand-held fire, or turret rockets hit without exploding.
        if (prop["lockShooterAttributes"] === true) return false;
        if (!CfxAncientTurretPatch.isHeroShot(prop)) return false;
        var nm:String = CfxAncientTurretPatch.heroName();
        var now:Number = getTimer();
        var gw:MovieClip = _root["gameworld"];
        var hero:MovieClip = null;
        if (gw != null && nm != "") {
            try { hero = gw[nm]; } catch (eH:Error) { hero = null; }
        }
        if (hero == null) {
            var tcm:Object = CfxAncientTurretPatch.targetCache();
            if (tcm != null && typeof tcm["findHero"] == "function") {
                try { hero = tcm["findHero"](); } catch (eT:Error) { hero = null; }
            }
        }
        var ref:Object = CfxAncientTurretPatch.getLiveRef(hero, "长枪");
        if (ref == null) return false;
        // 炮塔放置中允许短枪（手枪/双枪）照常开火，只拦长枪弹体与部署/回收后的短暂静默窗。
        if (now >= Number(ref.silenceUntilMs) && CfxAncientTurretPatch.isSidearmMode(hero)) return false;
        return ref.turretOn === true || now < ref.silenceUntilMs;
    }

    static function noteDrop(prop:Object):Void {
        var now:Number = getTimer();
        if (now - Number(CfxAncientTurretPatch._gateLoggedMs) < 80) return;
        CfxAncientTurretPatch._gateLoggedMs = now;
        var kind:String = (prop != null && prop["子弹种类"] != null) ? String(prop["子弹种类"]) : "?";
        var msg:String = "shield drop hero shot kind=" + kind + " t=" + now;
        CfxAncientTurretPatch.diag(msg);
        CfxAncientTurretPatch.diagLog(msg);
    }

    /** Remembers recently spawned hero rounds so a deploy can sweep those still in flight. */
    static function noteShot(prop:Object, shot:Object):Void {
        if (prop == null || shot == null) return;
        if (prop["__cfxAncientTurretShot"] === true) return;
        if (prop["lockShooterAttributes"] === true) return;
        if (!CfxAncientTurretPatch.isHeroShot(prop)) return;
        if (typeof shot.removeMovieClip != "function") return;
        var world:MovieClip = _root.gameworld;
        var list:Array = world.__cfxRecentHeroShots;
        if (list == null) {
            list = [];
            world.__cfxRecentHeroShots = list;
        }
        var now:Number = getTimer();
        for (var i:Number = list.length - 1; i >= 0; i--) {
            var e:Object = list[i];
            if (e == null || e.b.__cfxRecentHeroEntry !== e || !CfxAncientTurretPatch.shotAlive(e.b) || now - Number(e.t) > 3000) {
                list.splice(i, 1);
            }
        }
        var entry:Object = {b:shot, t:now};
        shot.__cfxRecentHeroEntry = entry;
        list.push(entry);
        if (list.length > 48) list.splice(0, list.length - 48);
    }

    /** Destroys hero rounds fired within maxAgeMs that are still alive; returns the count. */
    static function clearRecentHeroShots(maxAgeMs:Number):Number {
        var world:MovieClip = _root.gameworld;
        var list:Array = world.__cfxRecentHeroShots;
        if (list == null) return 0;
        var now:Number = getTimer();
        var killed:Number = 0;
        for (var i:Number = list.length - 1; i >= 0; i--) {
            var e:Object = list[i];
            if (e == null || e.b == null || e.b.__cfxRecentHeroEntry !== e || !CfxAncientTurretPatch.shotAlive(e.b)) {
                list.splice(i, 1);
                continue;
            }
            if (now - Number(e.t) > maxAgeMs) continue;
            try {
                e.b.removeMovieClip();
                killed++;
            } catch (eRm:Error) {}
            list.splice(i, 1);
        }
        return killed;
    }

    /**
     * Final-pipeline shot gate around _root.子弹区域shoot传递. Installed at boot and kept
     * in place by the poll watchdog because the game may swap the routine when its own
     * patches load. Every shot in the game passes through here, so this is the one place
     * where no cadence / pending-fire / stale-man edge case can leak a round.
     */
    static function ensureShotGate():Void {
        CfxAncientTurretPatch.ensureInitHook();
        var cur:Function = _root["子弹区域shoot传递"];
        if (typeof cur != "function") return;
        if (cur["__cfxAncientShotGate"] === true) return;
        var orig:Function = cur;
        var gate:Function = function(prop:Object, shotReceipt:Object):Object {
            if (CfxAncientTurretPatch._gateDepth > 0) {
                return orig.call(this, prop, shotReceipt);
            }
            CfxAncientTurretPatch._gateDepth = 1;
            var drop:Boolean = false;
            try {
                drop = CfxAncientTurretPatch.shouldDropShot(prop);
            } catch (eGate:Error) {
                drop = false;
            }
            if (drop) {
                CfxAncientTurretPatch._gateDepth = 0;
                try { CfxAncientTurretPatch.noteDrop(prop); } catch (eDrop:Error) {}
                return null;
            }
            try { CfxAncientTurretPatch.prepareGateSound(prop); } catch (eSnd:Error) {}
            var shot:Object = null;
            try {
                shot = orig.call(this, prop, shotReceipt);
            } catch (eOrig:Error) {
                CfxAncientTurretPatch._gateDepth = 0;
                throw eOrig;
            }
            CfxAncientTurretPatch._gateDepth = 0;
            try { CfxAncientTurretPatch.markKingRocket(prop, shot); } catch (eMark:Error) {}
            try { CfxAncientTurretPatch.noteShot(prop, shot); } catch (eNote:Error) {}
            return shot;
        };
        gate["__cfxAncientShotGate"] = true;
        _root["子弹区域shoot传递"] = gate;
    }

    /**
     * 王国毁灭者 rocket explosion sound. The 重型火箭弹 symbol's own 消失 frame builds a
     * silent 普通爆炸 child (`声音 = ""`), so the sound is carried along the rocket clip:
     * the shot gate tags the rocket when it is fired, the 子弹属性初始化 wrapper copies that
     * tag onto the explosion props, and the gate then sets the explosion's 声音 before the
     * game's own shoot handler plays it.
     */
    static function isKingRocketProp(prop:Object):Boolean {
        if (prop == null) return false;
        if (String(prop["子弹种类"]) != "重型火箭弹") return false;
        if (prop["__cfxAncientTurretShot"] === true) return true;
        if (!CfxAncientTurretPatch.isHeroShot(prop)) return false;
        var nm:String = CfxAncientTurretPatch.heroName();
        var gw:MovieClip = _root["gameworld"];
        var hero:MovieClip = null;
        if (gw != null && nm != "") {
            try { hero = gw[nm]; } catch (e0:Error) { hero = null; }
        }
        if (hero == null) return false;
        return CfxAncientTurretPatch.isKingLongGun(hero);
    }

    static function prepareGateSound(prop:Object):Void {
        if (prop == null) return;
        if (prop["__cfxKingExplode"] === true) {
            prop["声音"] = String(CfxAncientTurretPatch.KING_BOOM_SOUND);
        }
    }

    static function markKingRocket(prop:Object, shot:Object):Void {
        if (shot == null) return;
        if (!CfxAncientTurretPatch.isKingRocketProp(prop)) return;
        shot["__cfxKingRocket"] = true;
    }

    static function ensureInitHook():Void {
        var cur:Function = _root["子弹属性初始化"];
        if (typeof cur != "function") return;
        if (cur["__cfxAncientInitHook"] === true) return;
        var orig:Function = cur;
        var hook:Function = function(mc:Object, kind:Object, owner:Object):Object {
            var props:Object = orig.call(this, mc, kind, owner);
            if (props != null && mc != null && mc["__cfxKingRocket"] === true) {
                props["__cfxKingExplode"] = true;
            }
            return props;
        };
        hook["__cfxAncientInitHook"] = true;
        _root["子弹属性初始化"] = hook;
    }

    static function buildRecallDisplay(ref:Object):Object {
        var desc:Object = {};
        desc.名字 = "炮塔回收";
        desc.冷却时间 = 0;
        desc.消耗hp = desc.消耗mp = desc.消耗sp = 0;
        desc.描述 = "回收已放置的自动炮塔并切回长枪";
        desc.信息 = "回收炮塔";
        var gunSkill:Object = ref.自机.主动战技.长枪;
        desc.iconKey = gunSkill.iconKey;
        desc.装备来源 = gunSkill.装备来源;
        return desc;
    }

    static function validRecall(unit:Object, ref:Object, token:Object):Boolean {
        return ref != null && ref.controlToken === token && ref.turretOn === true
            && ref.自机 === unit && CfxAncientTurretPatch.isLive(ref);
    }

    static function currentActivation(ref:Object, token:Object):Boolean {
        return ref != null && ref.activation === token && CfxAncientTurretPatch.isLive(ref);
    }

    /** 业务重入边界：旧激活失效即局部退役；新激活已接管时完全不触碰它。 */
    static function continueActivation(ref:Object, token:Object):Boolean {
        if (CfxAncientTurretPatch.currentActivation(ref, token)) return true;
        if (ref != null && ref.activation === token) CfxAncientTurretPatch.dispose(ref, "invalid");
        return false;
    }

    static function canRecallEmptyHand(unit:MovieClip, ref:Object, token:Object):Boolean {
        return CfxAncientTurretPatch.validRecall(unit, ref, token)
            && unit.攻击模式 == "空手" && !_root.暂停 && unit.hp > 0
            && !unit.倒地 && !unit.浮空 && ref.waitRelease !== true;
    }

    static function recallEmptyHand(unit:MovieClip, ref:Object, token:Object):Boolean {
        if (!CfxAncientTurretPatch.canRecallEmptyHand(unit, ref, token)) return false;
        var dispatcher:Object = ref.ancientDispatcher;
        CfxAncientTurretPatch.endTurret(ref, true, "炮塔回收", true);
        // 现役肩炮/套装联动显式保留；回收不再伪装普通战技或走战技付款事务。
        if (ref.activation !== token || ref.turretOn === true || ref.ending === true
                || ref.disposed === true || !CfxAncientTurretPatch.ownsUnit(ref)
                || unit.dispatcher !== dispatcher) return false;
        dispatcher.publish("TurretRecall", "空手");
        return true;
    }

    // 空手回收由 ContextControlService 解析，撤销只移除本次激活贡献。




    static function currentFrame():Number {
        var timer:Object = _root["帧计时器"];
        if (timer == null) return 0;
        var f:Number = Number(timer["当前帧数"]);
        return isNaN(f) ? 0 : f;
    }

    static function numParam(param:Object, key:String, fallback:Number):Number {
        if (param == null || param[key] == undefined) return fallback;
        var v:Number = Number(param[key]);
        return isNaN(v) ? fallback : v;
    }

    static function notify(ref:Object, msg:String):Void {
        if (ref == null || msg == null || msg == "") return;
        if (ref["是否为主角"] == true && typeof _root["发布消息"] == "function") {
            _root["发布消息"](msg);
        }
    }

    /** Low-volume trace diagnostics (visible in the launcher log's LogBatch lines). */
    static function diag(msg:String):Void {
        if (_root.__cfxAncientDiagnostics !== true || msg == null) return;
        trace("[cfxAncient] " + msg);
    }

    // ------------------------------------------------------------------ lifecycle init

    static function initWeapon(ref:Object, param:Object, mode:String):Void {
        var unit:MovieClip = ref["自机"];
        if (unit == null) return;
        var installingBinding:Object = ref.gunBinding;
        if (installingBinding == null || !CfxAncientTurretPatch.glb().isLive(installingBinding)) return;
        var slot:String = ref["装备类型"] || "长枪";
        if (slot == null || slot == "") slot = "长枪";
        if (ref.ancientBinding != null && ref.disposed !== true) {
            if (ref.ancientBinding === installingBinding && unit.__ancientTurret[slot] === ref) return;
            // begin 可能先替换同一 ref 上的 gunBinding；仅释放旧安装的本地资源。
            CfxAncientTurretPatch.dispose(ref, "invalid");
            if (ref.gunBinding !== installingBinding || ref.disposed !== true
                    || !CfxAncientTurretPatch.glb().isLive(installingBinding)) return;
        }
        CfxAncientTurretPatch.registerAll();

        ref.ancientMode = mode;
        ref.ancientSlot = slot;
        ref.ancientIsLongGun = (slot == "长枪");
        ref.gunString = slot + "_引用";
        ref.item = ref.inputItem != null ? ref.inputItem : unit[slot];
        ref.skillName = (mode == "king") ? CfxAncientTurretPatch.KING_SKILL : CfxAncientTurretPatch.CHAOS_SKILL;

        ref.turretDurationMs = CfxAncientTurretPatch.numParam(param, "turretDurationMs", 30000);
        ref.turretRange = CfxAncientTurretPatch.numParam(param, "turretRange", 1000);
        ref.turretCooldownMs = CfxAncientTurretPatch.numParam(param, "turretCooldownMs", 10000);
        ref.turretReloadMs = CfxAncientTurretPatch.numParam(param, "turretReloadMs", mode == "king" ? 500 : CfxAncientTurretPatch.CHAOS_TURRET_RELOAD_MS);
        if (mode == "chaos") ref.turretReloadMs = CfxAncientTurretPatch.CHAOS_TURRET_RELOAD_MS;
        ref.turretFireIntervalMs = CfxAncientTurretPatch.numParam(param, "turretFireIntervalMs", mode == "king" ? 1000 : 177);

        // Accuracy ramp (混沌使者). 王国毁灭者 has no authored ramp -> decay 0.
        var attr:Object = unit[slot + "属性"];
        var wdata:Object = unit[slot + "数据"];
        var dataObj:Object = wdata != null ? (wdata.data != null ? wdata.data : wdata) : null;
        var base:Number = NaN;
        if (dataObj != null) base = Number(dataObj.diffusion);
        if (!(isFinite(base) && base >= 0) && attr != null) base = Number(attr.diffusion);
        if (!(isFinite(base) && base >= 0)) base = 3;
        ref.baseDiffusion = base;
        ref.curDiffusion = base;
        ref.rampMs = 0;
        ref.spreadDecayPerSec = Math.max(0, CfxAncientTurretPatch.numParam(param, "spreadDecayPerSec", 0));
        ref.minDiffusion = Math.max(0, CfxAncientTurretPatch.numParam(param, "minDiffusion", base));
        if (ref.minDiffusion > base) ref.minDiffusion = base;
        ref.rampMaxMs = ref.spreadDecayPerSec > 0 ? ((base - ref.minDiffusion) / ref.spreadDecayPerSec) * 1000 : 0;
        if (!(ref.rampMaxMs > 0)) ref.rampMaxMs = 0;

        ref.turretOn = false;
        ref.state = "idle";
        ref.activeStartFrame = 0;
        ref.activeUntilFrame = 0;
        ref.activeStartMs = 0;
        ref.activeUntilMs = 0;
        ref.reloadUntilFrame = 0;
        ref.cooldownUntilFrame = 0;
        ref.cooldownUntilMs = 0;
        ref.cdCleared = true;
        ref.fireAccMs = 0;
        ref.fireGuardUntilMs = 0;
        ref.handGraceUntilMs = 0;
        ref.shotBullets = [];
        ref.lastShotFrame = -9999;
        ref.anchorX = 0;
        ref.anchorY = 0;
        ref.anchorZ = 0;
        ref.turretX = 0;
        ref.turretY = 0;
        ref.turretDir = 1;
        ref.wasKeyDown = false;
        ref.waitRelease = false;
        ref.art = null;
        ref.artParent = null;
        ref.artDress = null;
        ref.artFailed = false;
        ref.artScale = 100;
        ref.controlToken = null;
        ref.activation = null;
        ref.backPending = false;
        ref.backActivation = null;
        ref.handGraceUntilMs = 0;
        ref.graceActivation = null;
        ref.silenceUntilMs = 0;
        ref.guardId = null;
        ref.unloadId = null;
        ref.volleys = 0;
        ref.noTargetTicks = 0;
        ref.tmplOwner = null;
        ref.tmplIdentity = null;
        ref.tmplCaptured = false;
        ref.tmplStand = NaN;
        ref.tmplMove = NaN;
        ref.tmplApplied = false;
        ref.disposed = false;
        ref.tickLogged = false;
        // hover / fx / deploy-anim / back-slung gun bookkeeping
        ref.fx = null;
        ref.artBounds = null;
        ref.hoverLift = 0;
        ref.hoverAmp = 0;
        ref.hoverLocalBaseY = 0;
        ref.hoverPhaseMs = 0;
        ref.hoverStartMs = 0;
        ref.fxWorldW = 0;
        ref.fxWorldH = 0;
        ref.fxGroundX = 0;
        ref.fxGroundY = 0;
        ref.fxUnderH = 0;
        ref.fxTopH = 0;
        ref.fxParts = null;
        ref.fxGeo = null;
        ref.fxSparks = null;
        ref.artFace = 0;
        ref.hoverBob = 0;
        ref.groundY = 0;
        ref.lastFxMs = -1;
        ref.deployFrame = 0;
        ref.pickupPending = false;
        ref.pickupDeadline = 0;
        ref.hiddenGuns = [];

        // Replace a stale instance on the same slot.
        var oldTable:Object = unit.__ancientTurret;
        if (oldTable != null && oldTable[slot] != null && oldTable[slot] !== ref) {
            CfxAncientTurretPatch.dispose(oldTable[slot]);
        }
        if (ref.gunBinding !== installingBinding || !CfxAncientTurretPatch.glb().isLive(installingBinding)) return;
        if (unit.__ancientTurret == null) unit.__ancientTurret = {};
        unit.__ancientTurret[slot] = ref;
        ref.ancientBinding = installingBinding;
        ref.ancientRegistry = unit.__ancientTurret;
        ref.ancientDispatcher = unit.dispatcher;
        ref.ancientWorld = _root.gameworld;
        ref.ancientWorldIdentity = org.flashNight.arki.scene.StageReturnFlow.worldIdentity(_root.gameworld);
        ref.unloadId = org.flashNight.aven.Coordinator.EventCoordinator.addUnloadCallback(
            unit, CfxAncientTurretPatch.unloadHandler(ref));
        ref.coordinatorIdentity = unit.__EC_uid__;

        // Make sure the slot carries our skill descriptor (equipment init may have run before
        // this patch registered the skill functions).
        CfxAncientTurretPatch.equipSkill(ref);
        if (ref.gunBinding !== installingBinding || !CfxAncientTurretPatch.isLive(ref)) return;

        var itemName:String = (ref.item != null && ref.item.name != undefined) ? String(ref.item.name) : "null";
        var curSkill:Object = (unit["主动战技"] != null) ? unit["主动战技"]["长枪"] : null;
        CfxAncientTurretPatch.diag("initWeapon " + mode + " slot=" + slot + " item=" + itemName
            + " isHero=" + (ref["是否为主角"] == true) + " modeNow=" + unit["攻击模式"]
            + " stateNow=" + unit["状态"] + " skill=" + (curSkill != null ? String(curSkill["名字"]) : "null")
            + " fireMs=" + ref.turretFireIntervalMs);

        var entry:Object = {};
        entry["动作"] = CfxAncientTurretPatch.retireEquipment;
        entry["额外参数"] = {ref:ref, binding:installingBinding, registry:ref.ancientRegistry};
        ref["生命周期函数列表"].push(entry);
    }

    static function equipSkill(ref:Object):Void {
        var unit:MovieClip = ref["自机"];
        if (unit == null || ref.ancientIsLongGun !== true) return;
        if (unit["主动战技"] == null) return;
        if (typeof unit["装载主动战技"] != "function") return;
        var data:Object = unit["长枪数据"];
        if (data == null || data.skill == null || data.skill.skillname == null) return;
        var want:String = String(data.skill.skillname);
        var cur:Object = unit["主动战技"]["长枪"];
        if (cur != null && String(cur["名字"]) == want) return;
        var src:Object = ref.item != null ? ref.item : ref["装备名称"];
        unit["装载主动战技"](data.skill, "长枪", src);
        var after:Object = unit["主动战技"]["长枪"];
        var fnTable:Object = (_root["主动战技函数"] != null) ? _root["主动战技函数"]["长枪"] : null;
        CfxAncientTurretPatch.diag("equipSkill want=" + want + " hasFn=" + (fnTable != null && fnTable[want] != null)
            + " after=" + (after != null ? String(after["名字"]) : "null")
            + " hasFunc=" + (after != null && after["战技函数"] != null));
        CfxAncientTurretPatch.refreshSkillBar(ref);
    }

    static function refreshSkillBar(ref:Object):Void {
        if (ref == null || ref["是否为主角"] != true) return;
        var ui:Object = _root["玩家信息界面"];
        if (ui == null) return;
        var need:Object = ui["玩家必要信息界面"];
        if (need == null) return;
        var bar:Object = need["战技栏"];
        if (bar != null && typeof bar["战技栏图标刷新"] == "function") {
            bar["战技栏图标刷新"]();
        }
    }

    // ------------------------------------------------------------------ live / cooldown

    static function ownsUnit(ref:Object):Boolean {
        if (ref == null || ref.ancientWorldIdentity == null) return false;
        var unit:MovieClip = ref.自机;
        return unit._parent != undefined && unit.version === ref.版本号
            && unit.__ancientTurret === ref.ancientRegistry && ref.ancientRegistry[ref.ancientSlot] === ref
            && unit.dispatcher === ref.ancientDispatcher
            && _root.gameworld.__stageReturnWorldIdentity === ref.ancientWorldIdentity
            && unit._parent.__stageReturnWorldIdentity === ref.ancientWorldIdentity;
    }

    static function isLive(ref:Object):Boolean {
        if (ref == null || ref.disposed === true || !CfxAncientTurretPatch.ownsUnit(ref)) return false;
        var binding:Object = ref.gunBinding;
        return binding != null && binding === ref.ancientBinding && CfxAncientTurretPatch.glb().isLive(binding)
            && ref.自机[ref.ancientSlot] === ref.item;
    }

    static function unloadHandler(ref:Object):Function {
        var binding:Object = ref.gunBinding;
        var registry:Object = ref.ancientRegistry;
        return function():Void {
            if (ref.gunBinding === binding && ref.ancientRegistry === registry)
                CfxAncientTurretPatch.dispose(ref, "unload");
        };
    }

    /** 装备安装代际与激活代际分开；旧 teardown 列表不能退役同 ref 的后继安装。 */
    static function retireEquipment(owner:Object):Void {
        var ref:Object = owner.ref;
        if (ref.gunBinding === owner.binding && ref.ancientRegistry === owner.registry)
            CfxAncientTurretPatch.dispose(ref);
    }

    static function activationGuard(ref:Object, token:Object):Function {
        return function():Void {
            if (ref.activation !== token || ref.disposed === true) return;
            if (!CfxAncientTurretPatch.isLive(ref) || ref.自机._deInitialized === true)
                CfxAncientTurretPatch.dispose(ref, "invalid");
            else if (ref.turretOn !== true && ref.ending !== true
                    && ref.backPending !== true && ref.graceActivation == null)
                CfxAncientTurretPatch.retireOwnerGuard(ref);
        };
    }

    static function revokeControl(ref:Object, keepOwnerGuard:Boolean):Void {
        var token:Object = ref.controlToken;
        ref.controlToken = null;
        if (token != null) org.flashNight.arki.unit.Action.Skill.ContextControlService.revoke(token);
        if (keepOwnerGuard !== true) CfxAncientTurretPatch.retireOwnerGuard(ref);
    }

    /** 控制结束后，guard 继续保护回枪/短射击门禁，尾项归还后即摘除。 */
    static function retireOwnerGuard(ref:Object):Void {
        var id:String = ref.guardId;
        ref.guardId = null;
        var unit:MovieClip = ref.自机;
        if (id != null && unit.__EC_uid__ === ref.coordinatorIdentity)
            try { org.flashNight.aven.Coordinator.EventCoordinator.removeEventListener(unit, "onEnterFrame", id); }
            catch (guardError) { CfxAncientTurretPatch.diag("guard retirement failed"); }
    }

    static function commitCooldown(ref:Object):Void {
        var cdMs:Number = ref.turretCooldownMs > 0 ? ref.turretCooldownMs : 10000;
        if (ref.turretLoad > 1) cdMs *= ref.turretLoad;
        delete ref.turretLoad;
        ref.cooldownUntilMs = getTimer() + cdMs;
        ref.cdCleared = false;
        ref.cooldownUntilFrame = CfxAncientTurretPatch.currentFrame() + Math.max(1, Math.ceil(cdMs / CfxAncientTurretPatch.FRAME_MS));
        if (ref.是否为主角 === true) {
            var cd:Object = CfxAncientTurretPatch.cooldownService();
            ref.cdOwner = {};
            if (cd != null && typeof cd.startTracked == "function") {
                if (!cd.startTracked(cd.WEAPON_SKILL_KEY, cdMs, null, ref.cdOwner)) delete ref.cdOwner;
            } else if (cd != null && typeof cd.start == "function") cd.start(cd.WEAPON_SKILL_KEY, cdMs);
        }
    }

    static function getLiveRef(unit:MovieClip, slot:String):Object {
        if (unit == null || unit.__ancientTurret == null) return null;
        var ref:Object = unit.__ancientTurret[slot != null ? slot : "长枪"];
        return CfxAncientTurretPatch.isLive(ref) ? ref : null;
    }

    /** Raw key state (bypasses 按键输入检测 which reports false whenever combat is not admitted). */
    static function rawSkillKeyDown():Boolean {
        var k:Number = Number(_root["武器技能键"]);
        if (isNaN(k) || k <= 0) return false;
        return Key.isDown(k) ? true : false;
    }

    static function blockReason(unit:MovieClip, mode:String):String {
        if (unit == null) return "unit null";
        var ref:Object = CfxAncientTurretPatch.getLiveRef(unit, "长枪");
        if (ref == null || ref.ancientIsLongGun !== true) return "no live ref";
        if (String(ref.ancientMode) != mode) return "mode mismatch " + ref.ancientMode + "/" + mode;
        if (ref.turretOn === true || ref.ending === true) return "already on";
        if (unit.__weaponSkillUntilExit != null) return "skillUntilExit";
        if (_root["暂停"] == true) return "paused";
        var gw:Object = _root["gameworld"];
        if (gw != null && gw.__combatAdmitted === false) return "combat not admitted";
        if (!CfxAncientTurretPatch.turretCooldownReady(ref)) return "cooldown";
        if (unit["攻击模式"] != "长枪") return "attackMode=" + unit["攻击模式"];
        if (unit["倒地"] || unit["浮空"]) return "down/air";
        if (!(Number(unit.hp) > 0)) return "hp";
        if (unit.__cf6TraversalOwner != undefined || unit.__cf6ElevatorPoseOwner != undefined
                || unit.__cf6VehicleOwner != undefined) return "ownerFlag";
        if (unit["换弹中"] == true) return "reloading";
        if (unit.man != null && unit.man["换弹标签"] === true) return "reloadTag";
        var st:String = String(unit["状态"]);
        if (st == "击倒" || st == "倒地" || st == "技能" || st == "战技") return "state=" + st;
        if (st != "长枪站立" && st != "长枪行走" && st != "长枪跑") return "state=" + st;
        return "";
    }

    /** Wall-clock cooldown: getTimer() based so it is exact even when the render frame rate dips. */
    static function turretCooldownReady(ref:Object):Boolean {
        if (ref == null) return false;
        var now:Number = getTimer();
        var until:Number = Number(ref.cooldownUntilMs);
        if (until > 0) {
            if (now < until) return false;
            if (ref.cdCleared !== true) {
                ref.cdCleared = true;
                if (ref["是否为主角"] == true) {
                    var cd0:Object = CfxAncientTurretPatch.cooldownService();
                    if (cd0 != null && typeof cd0.resetOwned == "function")
                        cd0.resetOwned(cd0.WEAPON_SKILL_KEY, ref.cdOwner);
                    delete ref.cdOwner;
                    // 可能已经由另一招占用共享槽，仍须走下方就绪检查。
                }
            }
        }
        if (ref["是否为主角"] == true) {
            var cd:Object = CfxAncientTurretPatch.cooldownService();
            if (cd == null || typeof cd.isReady != "function") return false;
            if (!cd.isReady(cd.WEAPON_SKILL_KEY)) return false;
        }
        return true;
    }

    static function canTrigger(unit:MovieClip, mode:String):Boolean {
        var why:String = CfxAncientTurretPatch.blockReason(unit, mode);
        if (why == "") return true;
        if (why != CfxAncientTurretPatch.lastBlockReason
                || CfxAncientTurretPatch.beats - CfxAncientTurretPatch.lastBlockBeat > 150) {
            CfxAncientTurretPatch.lastBlockReason = why;
            CfxAncientTurretPatch.lastBlockBeat = CfxAncientTurretPatch.beats;
            var gw:Object = _root["gameworld"];
            CfxAncientTurretPatch.diag("blocked [" + why + "] mode=" + mode
                + " state=" + (unit != null ? String(unit["状态"]) : "-")
                + " attackMode=" + (unit != null ? String(unit["攻击模式"]) : "-")
                + " admit=" + (gw != null ? String(gw.__combatAdmitted) : "nogw"));
        }
        return false;
    }

    // ------------------------------------------------------------------ deploy / recall

    /** Switch attack mode to 空手 without playing the 攻击模式切换 stance animation. */
    static function enterBareSilently(unit:MovieClip):Void {
        if (unit == null) return;
        try {
            if (typeof unit["根据模式重新读取武器加成"] == "function") {
                unit["根据模式重新读取武器加成"]("空手");
            }
        } catch (eA:Error) {}
        unit["攻击模式"] = "空手";
        try {
            var ui:Object = _root["玩家信息界面"];
            if (ui != null && typeof ui["刷新攻击模式"] == "function") ui["刷新攻击模式"]("空手");
        } catch (eB:Error) {}
    }

    /** Local-space bounds of the exported turret art, with a known-good fallback per mode. */
    static function resolveArtBounds(ref:Object):Object {
        var mode:String = String(ref != null ? ref.ancientMode : "");
        var fb:Object = (mode == "king")
            ? {xMin: -349.45, xMax: 190.55, yMin: -205.65, yMax: 64.71}
            : {xMin: -101.03, xMax: 355.97, yMin: -57.05, yMax: 162.83};
        if (ref == null || ref.art == null) return fb;
        var bb:Object = null;
        try { bb = ref.art.getBounds(ref.art); } catch (e0:Error) { bb = null; }
        if (bb == null) return fb;
        var xMin:Number = Number(bb.xMin);
        var xMax:Number = Number(bb.xMax);
        var yMin:Number = Number(bb.yMin);
        var yMax:Number = Number(bb.yMax);
        if (!isFinite(xMin) || !isFinite(xMax) || !isFinite(yMin) || !isFinite(yMax)) return fb;
        var bw:Number = xMax - xMin;
        var bh:Number = yMax - yMin;
        if (!(yMax > 0) || !(bw > 50) || !(bh > 30) || bw > 4000 || bh > 4000) return fb;
        return {xMin: xMin, xMax: xMax, yMin: yMin, yMax: yMax};
    }

    /**
     * World Y (gw units) of the hero's soles. The unit anchor sits a few gw px above the
     * boot line (~6 at 100% height), so the turret ground ring is pinned exactly on the same
     * horizontal ground line as the character instead of below his feet.
     */
    static function heroFootY(unit:MovieClip, gw:MovieClip, ay:Number):Number {
        var uScale:Number = 100;
        if (unit != null && gw != null) {
            var s:Number = CfxAncientTurretPatch.worldScale(unit, gw);
            if (isFinite(s) && s > 5 && s < 400) uScale = s;
        }
        return ay + 6 * (uScale / 100);
    }

    /** Hero standing height in gw px (~140 at 100% height; scales with 身高). */
    static function heroWorldHeight(unit:MovieClip, gw:MovieClip):Number {
        var uScale:Number = 100;
        if (unit != null && gw != null) {
            var s:Number = CfxAncientTurretPatch.worldScale(unit, gw);
            if (isFinite(s) && s > 5 && s < 400) uScale = s;
        }
        return 140 * (uScale / 100);
    }

    static function trigger(unit:MovieClip, mode:String):Boolean {
        CfxAncientTurretPatch.diag("trigger called mode=" + mode + " unit=" + (unit != null ? unit._name : "null"));
        if (!CfxAncientTurretPatch.canTrigger(unit, mode)) return false;
        var ref:Object = CfxAncientTurretPatch.getLiveRef(unit, "长枪");
        if (ref == null) return false;
        var token:Object = org.flashNight.arki.unit.Action.Skill.ContextControlService.register(
            unit, ref, "空手", 100, CfxAncientTurretPatch.buildRecallDisplay(ref),
            CfxAncientTurretPatch.validRecall, CfxAncientTurretPatch.canRecallEmptyHand, CfxAncientTurretPatch.recallEmptyHand);
        if (token == null) return false;
        CfxAncientTurretPatch.retireOwnerGuard(ref);
        ref.controlToken = token;
        ref.activation = token;
        ref.backPending = false;
        ref.backActivation = null;
        ref.graceActivation = null;
        ref.guardId = org.flashNight.aven.Coordinator.EventCoordinator.addEnterFrameCallback(
            unit, CfxAncientTurretPatch.activationGuard(ref, token));
        if (ref.guardId == null) {
            CfxAncientTurretPatch.revokeControl(ref);
            return false;
        }
        var frame:Number = CfxAncientTurretPatch.currentFrame();
        var dur:Number = ref.turretDurationMs > 0 ? Number(ref.turretDurationMs) : 30000;
        var nowMs:Number = getTimer();
        ref.turretLoad = org.flashNight.arki.unit.CombatLoad.weaponFactor(unit);
        unit.__weaponSkillUntilExit = ref;
        ref.turretOn = true;
        // The instant the deploy starts, drop every hand-held shot at the final pipeline
        // and sweep the hero's last volley (still in flight when F was pressed while
        // firing) so no round appears while the gun is being set down.
        CfxAncientTurretPatch.silenceHeroFire(unit, CfxAncientTurretPatch.DEPLOY_SILENCE_MS);
        var sweptHero:Number = CfxAncientTurretPatch.clearRecentHeroShots(CfxAncientTurretPatch.HERO_SWEEP_MS);
        if (!CfxAncientTurretPatch.continueActivation(ref, token)) return false;
        CfxAncientTurretPatch.diagLog("deploy " + mode + " swept=" + sweptHero + " state=" + String(unit["状态"]));
        ref.state = "active";
        ref.activeStartFrame = frame;
        ref.activeStartMs = nowMs;
        ref.activeUntilMs = nowMs + dur;
        ref.activeUntilFrame = frame + Math.max(1, Math.ceil(dur / CfxAncientTurretPatch.FRAME_MS));
        ref.reloadUntilFrame = 0;
        ref.fireAccMs = 0;
        // The deploy press is still held and the turret is still settling: hold all volleys
        // until F has been released AND the settle window has elapsed.
        ref.fireGuardUntilMs = nowMs + CfxAncientTurretPatch.DEPLOY_GUARD_MS;
        ref.handGraceUntilMs = 0;
        ref.shotBullets = [];
        ref.rampMs = 0;
        ref.curDiffusion = ref.baseDiffusion;
        ref.lastShotFrame = -9999;
        var ax:Number = Number(unit._x);
        var ay:Number = Number(unit._y);
        var az:Number = Number(unit["Z轴坐标"]);
        if (!isFinite(ax)) ax = 0;
        if (!isFinite(ay)) ay = 0;
        if (!isFinite(az)) az = 0;
        ref.anchorX = ax;
        ref.anchorY = ay;
        ref.anchorZ = az;
        var dir:Number = (String(unit["方向"]) == "左") ? -1 : 1;
        ref.turretDir = dir;
        // Dropped on the ground just in front of the hero; the bottom edge of the art is
        // re-anchored to the hero's ground line after the art is attached (see below).
        ref.turretX = ax + dir * 54;
        ref.turretY = ay - 51;
        // The press that deployed the turret is still held: wait for a release first.
        ref.wasKeyDown = true;
        ref.waitRelease = true;
        ref.artFailed = false;
        ref.volleys = 0;
        ref.noTargetTicks = 0;
        // Deploy immediately (before the first tick) so the turret appears on the same frame.
        CfxAncientTurretPatch.syncTurretArt(ref, unit);
        if (!CfxAncientTurretPatch.continueActivation(ref, token)) return false;
        ref.hoverLift = 0;
        ref.hoverAmp = 0;
        ref.hoverPhaseMs = 0;
        ref.hoverLocalBaseY = 0;
        ref.artBounds = null;
        ref.fx = null;
        // Ground line = the hero's sole line (same horizontal plane as the character).
        var gw:MovieClip = _root["gameworld"];
        var groundBase:Number = CfxAncientTurretPatch.heroFootY(unit, gw, ay);
        var heroH:Number = CfxAncientTurretPatch.heroWorldHeight(unit, gw);
        ref.groundY = groundBase;
        if (ref.art != null) {
            var bb:Object = CfxAncientTurretPatch.resolveArtBounds(ref);
            if (bb != null) {
                var asc:Number = (ref.artScale != null && isFinite(Number(ref.artScale)) && Number(ref.artScale) > 0) ? Number(ref.artScale) : 27.7;
                var sc:Number = asc / 100;
                if (!(sc > 0)) sc = 0.277;
                if (sc > 0.6) sc = 0.6;
                var botLocal:Number = Number(bb.yMax);
                var xMin:Number = Number(bb.xMin);
                var xMax:Number = Number(bb.xMax);
                var yMin:Number = Number(bb.yMin);
                var bhLocal:Number = botLocal - yMin;
                if (!(bhLocal > 0)) bhLocal = 270;
                var bwLocal:Number = xMax - xMin;
                if (!(bwLocal > 0)) bwLocal = bhLocal * 2;
                var worldH:Number = bhLocal * sc;
                if (!(worldH > 0)) worldH = 60;
                var worldW:Number = bwLocal * sc;
                if (!(worldW > 0)) worldW = worldH * 2;
                // Both guns hover at the same waist/hip height: the bottom edge of the art sits
                // half the hero's height above his soles, with a gentle vertical bob.
                var liftW:Number = heroH * 0.50;
                var ampW:Number = heroH * 0.035;
                ref.turretX = ax + dir * (54 + (-xMin - 101) * sc);
                ref.artBounds = {xMin: xMin, xMax: xMax, yMin: yMin, yMax: botLocal};
                ref.hoverLift = liftW;
                ref.hoverAmp = ampW;
                ref.hoverBob = 0;
                ref.fxWorldW = worldW;
                ref.fxWorldH = worldH;
                // Underside of the launcher body at its horizontal centre (local y ≈ -32.7):
                // the 王国 flame strip is rooted right on it so the fire touches the weapon.
                var underLocal:Number = botLocal + 32.7;
                if (!(underLocal > 0)) underLocal = bhLocal * 0.42;
                ref.fxUnderH = liftW + underLocal * sc;
                if (ref.fxUnderH > liftW + worldH * 0.7) ref.fxUnderH = liftW + worldH * 0.7;
                ref.fxTopH = liftW + worldH;            // gun top (混沌 light column cap)
                ref.turretY = groundBase - liftW - botLocal * sc;
                ref.artFace = dir;
                ref.fxGroundX = ref.turretX + dir * sc * ((xMin + xMax) * 0.5);
                ref.fxGroundY = groundBase;
                CfxAncientTurretPatch.placeArt(ref, unit);
                ref.hoverLocalBaseY = Number(ref.art._y);
                ref.hoverStartMs = getTimer();
                ref.lastFxMs = -1;
                CfxAncientTurretPatch.buildTurretFx(ref, unit);
                if (!CfxAncientTurretPatch.continueActivation(ref, token)) return false;
            }
        }
        ref.deployFrame = frame;
        ref.hoverStartMs = getTimer();
        ref.pickupPending = false;
        ref.pickupDeadline = 0;
        ref.hiddenGuns = [];
        // From this instant every 长枪 pose skin attached on the hero is hidden immediately
        // (the 空手 move/run/jump clips instantiate a fresh 主角肢体素材/长枪 every frame).
        // Drop straight into the pick-up/place action: switch the mode field silently (no
        // 攻击模式切换 stance animation), then play 拾取 while 攻击模式 is already 空手.
        // Close the hand-held fire gate and cancel any in-flight long-gun cadence before
        // switching pose; the 拾取/空手 man replacement would otherwise let a few rounds
        // keep firing right at deploy time.
        CfxAncientTurretPatch.blockHandFire(ref, unit);
        CfxAncientTurretPatch.stopHandShooting(unit);
        if (!CfxAncientTurretPatch.continueActivation(ref, token)) return false;
        var modeBefore:String = String(unit["攻击模式"]);
        if (modeBefore != "空手") CfxAncientTurretPatch.enterBareSilently(unit);
        if (!CfxAncientTurretPatch.continueActivation(ref, token)) return false;
        CfxAncientTurretPatch.hideHeldGun(ref, unit);
        try {
            if (typeof unit["状态改变"] == "function") {
                unit["状态改变"]("拾取");
                CfxAncientTurretPatch.diag("pickup direct frame=" + frame);
            }
        } catch (ePick:Error) {}
        if (!CfxAncientTurretPatch.continueActivation(ref, token)) return false;
        CfxAncientTurretPatch.hideHeldGun(ref, unit);
        CfxAncientTurretPatch.blockHandFire(ref, unit);
        CfxAncientTurretPatch.stopHandShooting(unit);
        if (!CfxAncientTurretPatch.continueActivation(ref, token)) return false;
        var sweptLate:Number = CfxAncientTurretPatch.clearRecentHeroShots(160);
        if (!CfxAncientTurretPatch.continueActivation(ref, token)) return false;
        if (sweptLate > 0) {
            CfxAncientTurretPatch.diagLog("deploy swept late=" + sweptLate);
        }
        CfxAncientTurretPatch.updateHover(ref);
        CfxAncientTurretPatch.notify(ref, "自动炮塔已放置 · 空手状态按战技键回收");
        CfxAncientTurretPatch.diag("deploy " + mode + " at " + ref.turretX + "," + ref.turretY
            + " dir=" + dir + " dress=" + ref.artDress + " art=" + (ref.art != null)
            + " scale=" + ref.artScale + " lift=" + ref.hoverLift + " amp=" + ref.hoverAmp
            + " fx=" + (ref.fx != null) + " mode " + modeBefore + "->" + unit["攻击模式"]);
        return true;
    }

    static function cleanupVisual(ref:Object, restoreUnit:Boolean):Void {
        var unit:MovieClip = ref.自机;
        var activation:Object = ref.activation;
        var binding:Object = ref.gunBinding;
        var fx:MovieClip = ref.fx;
        if (fx != null && fx.__cfxTurretOwner === activation) {
            fx.__cfxLiveRef = null;
            fx.onEnterFrame = null;
            try { if (fx._parent != undefined) fx.removeMovieClip(); }
            catch (fxError) { CfxAncientTurretPatch.diag("fx retirement failed"); }
        }
        if (ref.gunBinding !== binding || ref.activation !== activation) return;
        var art:MovieClip = ref.art;
        if (art != null && art.__cfxTurretOwner === activation && art._parent != undefined) {
            try { art.removeMovieClip(); }
            catch (artError) { CfxAncientTurretPatch.diag("art retirement failed"); }
        }
        if (ref.gunBinding !== binding || ref.activation !== activation) return;
        ref.fx = ref.art = ref.artParent = ref.artBounds = null;
        ref.fxParts = ref.fxGeo = ref.fxSparks = null;
        ref.hoverLift = ref.hoverAmp = ref.hoverBob = ref.fxUnderH = ref.fxTopH = ref.groundY = 0;
        ref.artFace = 0;
        ref.lastFxMs = -1;
        ref.pickupPending = false;
        if (restoreUnit && CfxAncientTurretPatch.ownsUnit(ref)) {
            var man:Object = unit.man;
            if (activation != null && man.__cfxAncientFireOwner === activation) {
                man.__cfxAncientFireOwner = null;
                man.射击许可标签 = true;
            }
            CfxAncientTurretPatch.restoreHiddenGuns(ref, true);
            CfxAncientTurretPatch.restoreSpreadTemplate(ref, unit);
        } else CfxAncientTurretPatch.restoreHiddenGuns(ref, false);
        ref.blockedFire = false;
    }

    static function endTurret(ref:Object, startCooldown:Boolean, message:String, forceBack:Boolean):Void {
        if (!CfxAncientTurretPatch.isLive(ref)) { CfxAncientTurretPatch.dispose(ref, "invalid"); return; }
        var unit:MovieClip = ref["自机"];
        var activation:Object = ref.activation;
        var wasOn:Boolean = ref.turretOn === true;
        if (!wasOn || ref.ending === true) return;
        ref.ending = true;
        ref.turretOn = false;
        CfxAncientTurretPatch.revokeControl(ref, true);
        // Drop every turret projectile still in the air first, so nothing keeps flying,
        // growing (联弹) or spawning during the recall portal animation.
        CfxAncientTurretPatch.clearShotBullets(ref);
        if (!CfxAncientTurretPatch.continueActivation(ref, activation)) return;
        ref.fireGuardUntilMs = 0;
        if (wasOn && forceBack == true && unit != null) {
            // Keep the hand gun silent through the recall portal and stance hand-back;
            // any shot attempt in this window is dropped at the final pipeline.
            CfxAncientTurretPatch.silenceHeroFire(unit, CfxAncientTurretPatch.RECALL_SILENCE_MS);
            var sweptEnd:Number = CfxAncientTurretPatch.clearRecentHeroShots(240);
            if (!CfxAncientTurretPatch.continueActivation(ref, activation)) return;
            CfxAncientTurretPatch.diagLog("end " + message + " swept=" + sweptEnd);
        }
        // F-key recall and timer expiry: a portal opens over the placed gun and swallows it.
        var recallTp:Boolean = wasOn && forceBack == true
            && (message == "炮塔回收" || message == "炮塔持续结束");
        var tpStyle:String = ref.ancientMode != null ? String(ref.ancientMode) : "chaos";
        if (recallTp) {
            CfxAncientTurretPatch.playRecallSounds();
            if (!CfxAncientTurretPatch.continueActivation(ref, activation)) return;
            var swallowedArt:MovieClip = CfxAncientTurretPatch.spawnRecallPortal(ref, tpStyle);
            if (!CfxAncientTurretPatch.continueActivation(ref, activation)) return;
            if (swallowedArt != null) {
                ref.art = null;
                ref.artParent = null;
                ref.artBounds = null;
            }
        }
        ref.turretOn = false;
        ref.state = "idle";
        ref.reloadUntilFrame = 0;
        ref.fireAccMs = 0;
        CfxAncientTurretPatch.cleanupVisual(ref, true);
        if (!CfxAncientTurretPatch.continueActivation(ref, activation)) return;
        if (unit.__weaponSkillUntilExit === ref) delete unit.__weaponSkillUntilExit;
        if (wasOn) {
            // Keep the held skill key latched so releasing/long-pressing F cannot re-deploy
            // without a fresh press after the recall.
            unit.__weaponSkillInputConsumed = true;
        }
        if (wasOn && startCooldown == true && CfxAncientTurretPatch.ownsUnit(ref))
            CfxAncientTurretPatch.commitCooldown(ref);
        if (!CfxAncientTurretPatch.continueActivation(ref, activation)) return;
        // Timer expiry / recall always hands the long gun back to the hero, whatever mode
        // they drifted into (空手, 手枪, 冷兵器 ...).
        if (wasOn && forceBack == true) {
            var backItem:Object = ref.item;
            var switched:Boolean = CfxAncientTurretPatch.switchToLongGun(unit, backItem);
            if (!CfxAncientTurretPatch.continueActivation(ref, activation)) return;
            if (!switched) {
                CfxAncientTurretPatch.queueBack(ref);
            } else {
                CfxAncientTurretPatch.startPostRecallGrace(unit, ref);
            }
        }
        if (wasOn) {
            CfxAncientTurretPatch.diag("end(" + message + ") volleys=" + ref.volleys + " roundsLeft="
                + CfxAncientTurretPatch.loadedRounds(unit, "长枪") + " cooldown=" + startCooldown
                + " forceBack=" + forceBack + " modeNow=" + unit["攻击模式"]);
        }
        ref.ending = false;
        CfxAncientTurretPatch.notify(ref, message);
    }

    static function dispose(ref:Object, reason:String):Void {
        if (ref == null || ref.disposed === true) return;
        var current:Boolean = CfxAncientTurretPatch.ownsUnit(ref);
        var unit:MovieClip = ref.自机;
        var binding:Object = ref.gunBinding;
        var installed:Object = ref.ancientBinding;
        var registry:Object = ref.ancientRegistry;
        var activation:Object = ref.activation;
        var unloadId:String = ref.unloadId;
        var coordinatorIdentity:Object = ref.coordinatorIdentity;
        // 明确装备 teardown 沿用防换装刷 CD；旧世界、卸载/失效只退资源。
        var releaseLocal:Boolean = current && reason != "unload"
            && unit._deInitialized !== true && unit.hp > 0
            && ref.ancientWorld.__waveSpawnLedger.open !== false;
        var normalTeardown:Boolean = releaseLocal && reason != "invalid";
        var wasOn:Boolean = ref.turretOn === true;
        ref.disposed = true;
        ref.turretOn = false;
        ref.state = "disposed";
        ref.ending = false;
        ref.unloadId = null;
        if (reason != "unload" && unloadId != null && unit.__EC_uid__ === coordinatorIdentity)
            try { org.flashNight.aven.Coordinator.EventCoordinator.removeEventListener(unit, "onUnload", unloadId); }
            catch (unloadError) { CfxAncientTurretPatch.diag("unload listener retirement failed"); }
        if (ref.gunBinding !== binding || ref.activation !== activation) return;
        CfxAncientTurretPatch.revokeControl(ref);
        ref.backPending = false;
        ref.backActivation = ref.graceActivation = null;
        ref.handGraceUntilMs = ref.silenceUntilMs = 0;
        CfxAncientTurretPatch.clearShotBullets(ref);
        if (ref.gunBinding !== binding || ref.activation !== activation) return;
        CfxAncientTurretPatch.cleanupVisual(ref, releaseLocal);
        if (ref.gunBinding !== binding || ref.activation !== activation) return;
        // 切图可能早于部署键松开。占用归属于 ref，失效时也只清自己的占用，不改输入锁存。
        CfxAncientTurretPatch.clearHeldSkill(unit, ref);
        if (normalTeardown && wasOn && CfxAncientTurretPatch.ownsUnit(ref)) CfxAncientTurretPatch.commitCooldown(ref);
        if (ref.gunBinding !== binding || ref.activation !== activation) return;
        if (installed != null) CfxAncientTurretPatch.glb().retire(installed);
        if (ref.gunBinding !== binding || ref.activation !== activation) return;
        if (registry[ref.ancientSlot] === ref) delete registry[ref.ancientSlot];
        ref.tmplOwner = null;
        ref.tmplIdentity = null;
        ref.activation = null;
        ref.ancientBinding = ref.ancientWorld = ref.ancientDispatcher = ref.ancientRegistry = null;
    }

    // ------------------------------------------------------------------ turret visual

    static function dressupName(unit:Object, slot:String):String {
        if (unit == null) return null;
        var attr:Object = unit[slot + "属性"];
        if (attr != null && attr.dressup != undefined && String(attr.dressup) != "") return String(attr.dressup);
        var wdata:Object = unit[slot + "数据"];
        if (wdata != null && wdata.data != null && wdata.data.dressup != undefined && String(wdata.data.dressup) != "") {
            return String(wdata.data.dressup);
        }
        var dd:Object = unit[slot + "_装扮"];
        if (dd != undefined && String(dd) != "") return String(dd);
        return null;
    }

    static function attachTo(parent:MovieClip, dress:String, depth:Number):MovieClip {
        if (parent == null || dress == null || dress == "") return null;
        var art:MovieClip = null;
        try {
            art = parent.attachMovie(dress, "__cfxAncientTurretArt" + (++CfxAncientTurretPatch._tpSeq), depth);
        } catch (e:Error) {
            art = null;
        }
        if (art == null) return null;
        if (art["枪口位置"] == null) {
            try { art.removeMovieClip(); } catch (e2:Error) {}
            return null;
        }
        return art;
    }

    /** World scale (percent) of an object as seen in the gameworld coordinate space. */
    static function worldScale(gun:MovieClip, gw:MovieClip):Number {
        if (gun == null || gw == null || gun._parent == undefined) return 100;
        var p0:Object = {x: 0, y: 0};
        var p1:Object = {x: 100, y: 0};
        try {
            gun.localToGlobal(p0);
            gun.localToGlobal(p1);
            gw.globalToLocal(p0);
            gw.globalToLocal(p1);
        } catch (e:Error) {
            return 100;
        }
        var dx:Number = Number(p1.x) - Number(p0.x);
        var dy:Number = Number(p1.y) - Number(p0.y);
        var pct:Number = Math.sqrt(dx * dx + dy * dy);
        if (!isFinite(pct) || pct < 5 || pct > 400) return 100;
        return pct;
    }

    /**
     * World scale (percent) used to draw the dropped art. The gun skins live inside man, whose
     * world scale is the true authored scale (≈27.7 for the hero); measuring that keeps both
     * turrets the same size relative to the hero no matter which pose/loadout was active.
     */
    static function heldWorldScale(unit:MovieClip, ref:Object):Number {
        if (unit == null) return 27.7;
        var gw:MovieClip = _root["gameworld"];
        if (unit.man != null) {
            var ms:Number = CfxAncientTurretPatch.worldScale(unit.man, gw);
            if (isFinite(ms) && ms > 10 && ms < 60) return ms;
        }
        var nm:String = ref != null && ref.gunString != null ? String(ref.gunString) : "长枪_引用";
        var gun:MovieClip = unit[nm];
        if (gun == null && unit.man != null) gun = unit.man[nm];
        var s:Number = CfxAncientTurretPatch.worldScale(gun, gw);
        if (!(isFinite(s) && s > 5 && s < 200)) s = 27.7;
        return s;
    }

    static function placeArt(ref:Object, unit:MovieClip):Void {
        var art:MovieClip = ref.art;
        if (art == null) return;
        var par:MovieClip = art._parent;
        var gw:MovieClip = _root["gameworld"];
        var dirBase:Number = ref.turretDir >= 0 ? 1 : -1;
        var face:Number = (ref.artFace == 1 || ref.artFace == -1) ? Number(ref.artFace) : dirBase;
        var sc:Number = (ref.artScale != null && isFinite(Number(ref.artScale))) ? Number(ref.artScale) : 100;
        // Pin the art's visible centre on the fx anchor (fxGroundX) for either facing, so a
        // mirrored gun never slides sideways off its light fx.
        var cx:Number = 0;
        var bb:Object = ref.artBounds;
        if (bb == null) bb = CfxAncientTurretPatch.resolveArtBounds(ref);
        if (bb != null) cx = (Number(bb.xMin) + Number(bb.xMax)) * 0.5;
        if (!isFinite(cx)) cx = 0;
        var px:Number = Number(ref.fxGroundX) - face * (sc / 100) * cx;
        if (!isFinite(px)) px = Number(ref.turretX);
        var py:Number = Number(ref.turretY);
        if (gw != null && par === gw) {
            art._x = px;
            art._y = py;
            art._xscale = face * sc;
            art._yscale = sc;
            art._rotation = 0;
            return;
        }
        // Fallback parent (hero man): convert gameworld point into the parent's local space.
        var pt:Object = {x: px, y: py};
        try {
            if (gw != null) {
                gw.localToGlobal(pt);
                par.globalToLocal(pt);
            }
        } catch (e:Error) {
            pt = {x: px, y: py};
        }
        art._x = pt.x;
        art._y = pt.y;
        art._xscale = face * sc;
        art._yscale = sc;
        art._rotation = 0;
    }

    static function syncTurretArt(ref:Object, unit:MovieClip):Void {
        if (unit == null) return;
        var activation:Object = ref.activation;
        // The 空手/拾取 pose changes instantiate fresh man clips with 射击许可标签=true;
        // keep the hand-held fire gate shut while the turret is out.
        CfxAncientTurretPatch.blockHandFire(ref, unit);
        // make sure the dropped entity exists (hero man may have been swapped)
        var art:MovieClip = ref.art;
        if (art != null && (art._parent == undefined || art.__cfxTurretOwner !== activation)) {
            ref.art = null;
            art = null;
        }
        if (art == null && ref.artFailed !== true) {
            var dress:String = ref.artDress != null ? String(ref.artDress) : CfxAncientTurretPatch.dressupName(unit, ref.ancientSlot);
            if (dress != null && dress != "") {
                ref.artDress = dress;
                var gw:MovieClip = _root["gameworld"];
                var made:MovieClip = null;
                if (gw != null) {
                    var depth:Number = 1;
                    try { depth = gw.getNextHighestDepth(); } catch (e1:Error) { depth = 9000; }
                    made = CfxAncientTurretPatch.attachTo(gw, dress, depth);
                    if (!CfxAncientTurretPatch.continueActivation(ref, activation)) return;
                }
                if (made == null && unit.man != null) {
                    made = CfxAncientTurretPatch.attachTo(unit.man, dress, 7999);
                    if (!CfxAncientTurretPatch.continueActivation(ref, activation)) return;
                }
                if (made != null) {
                    ref.art = made;
                    made.__cfxTurretOwner = ref.activation;
                    ref.artParent = made._parent;
                    ref.artScale = CfxAncientTurretPatch.heldWorldScale(unit, ref);
                    CfxAncientTurretPatch.placeArt(ref, unit);
                    CfxAncientTurretPatch.diag("attach ok " + dress + " parent=" + made._parent._name
                        + " bounds=" + made._width + "x" + made._height + " scale=" + ref.artScale);
                } else {
                    ref.artFailed = true;
                    CfxAncientTurretPatch.diag("attach FAILED " + dress + " hasMan=" + (unit.man != null));
                }
            } else {
                ref.artFailed = true;
                CfxAncientTurretPatch.diag("attach FAILED: no dressup name for " + ref.ancientSlot);
            }
        }
    }

    // ------------------------------------------------------------------ hover / fx / deploy anim / back gun

    /** Safety net only: trigger() starts 拾取 directly; this never waits for a stance. */
    static function maybePickup(ref:Object, unit:MovieClip):Void {
        if (ref == null || unit == null || ref.turretOn !== true || ref.pickupPending !== true) return;
        var frame:Number = CfxAncientTurretPatch.currentFrame();
        if (frame > Number(ref.pickupDeadline)) {
            ref.pickupPending = false;
            return;
        }
        if (String(unit["状态"]) != "空手站立") return;
        ref.pickupPending = false;
        try {
            if (typeof unit["状态改变"] == "function") unit["状态改变"]("拾取");
        } catch (eP:Error) {}
    }

    static function noteHidden(ref:Object, clip:MovieClip):Void {
        if (clip == null || clip._parent == undefined) return;
        var list:Array = ref.hiddenGuns;
        for (var i:Number = list.length - 1; i >= 0; i--) {
            var old:MovieClip = list[i];
            if (old._parent == undefined || old.__cfxHiddenOwner !== ref.activation) list.splice(i, 1);
            else if (old === clip) { clip._visible = false; return; }
        }
        clip.__cfxHiddenOwner = ref.activation;
        clip._visible = false;
        list.push(clip);
    }

    /**
     * While the turret is out the long gun must not render slung on the hero's back. Only the
     * 空手 poses draw that back-slung gun; other weapon poses (手枪/双枪/兵器...) have their own
     * 枪-named holders that must be left alone (touching man["枪"] hid one of the short guns).
     */
    static function hideHeldGun(ref:Object, unit:MovieClip):Void {
        if (ref == null || unit == null || ref.turretOn !== true || unit.攻击模式 != "空手") return;
        var gun:MovieClip = unit.长枪_引用;
        CfxAncientTurretPatch.noteHidden(ref, gun);
        var holder:MovieClip = gun._parent;
        if (holder != null && holder !== unit && holder !== unit.man && holder !== _root && holder !== _root.gameworld)
            CfxAncientTurretPatch.noteHidden(ref, holder);
    }

    static function restoreHiddenGuns(ref:Object, restore:Boolean):Void {
        var list:Array = ref.hiddenGuns;
        if (list == null) return;
        for (var i:Number = list.length - 1; i >= 0; i--) {
            var clip:MovieClip = list[i];
            if (restore && clip._parent != undefined && clip.__cfxHiddenOwner === ref.activation) {
                clip.__cfxHiddenOwner = null;
                clip._visible = true;
            }
        }
        list.length = 0;
    }

    /**
     * Driven both by the weapon tick and by the fx clip's own onEnterFrame. Only moves the
     * bob and animates the pre-drawn fx layers (transform / alpha), never re-tessellating
     * vector art per frame.
     */
    static function animateTurretFx(ref:Object):Void {
        if (ref == null || ref.turretOn !== true) return;
        var fx:MovieClip = ref.fx;
        if (fx == null || fx._parent == undefined) return;
        var now:Number = getTimer();
        if (now - Number(ref.lastFxMs) < 16) return;
        ref.lastFxMs = now;
        var elapsed:Number = now - Number(ref.hoverStartMs);
        if (!isFinite(elapsed) || elapsed < 0) elapsed = 0;
        // vertical bob of the floating gun
        var art:MovieClip = ref.art;
        var amp:Number = Number(ref.hoverAmp);
        var bob:Number = Number(ref.hoverBob);
        if (!isFinite(bob)) bob = 0;
        if (art != null && art._parent != undefined) {
            var baseY:Number = Number(ref.hoverLocalBaseY);
            if (isFinite(baseY) && amp > 0) {
                ref.hoverPhaseMs = elapsed;
                var ph:Number = elapsed * Math.PI / 1300;   // ~2.6 s per bob cycle
                bob = Math.sin(ph) * amp;
                ref.hoverBob = bob;
                art._y = baseY + bob;
            } else {
                bob = 0;
            }
        }
        var tt:Number = elapsed / 1000;
        if (String(ref.ancientMode) == "king") {
            CfxAncientTurretPatch.updateKingFx(ref, tt, bob);
        } else {
            CfxAncientTurretPatch.updateChaosFx(ref, tt, bob);
        }
    }

    static function updateHover(ref:Object):Void {
        if (ref == null || ref.turretOn !== true) return;
        CfxAncientTurretPatch.animateTurretFx(ref);
    }

    /** Keeps the 混沌 fx above a re-created gun art clip. */
    static function ensureFxDepth(ref:Object):Void {
        if (ref == null || String(ref.ancientMode) != "chaos") return;
        var fx:MovieClip = ref.fx;
        var art:MovieClip = ref.art;
        if (fx == null || art == null) return;
        if (fx._parent == undefined || art._parent == undefined || fx._parent !== art._parent) return;
        try {
            var fd:Number = Number(fx.getDepth());
            var ad:Number = Number(art.getDepth());
            if (isFinite(fd) && isFinite(ad) && fd <= ad) fx.swapDepths(ad + 1);
        } catch (e:Error) {}
    }

    // ------------------------------------------------------------------ recall teleport fx

    static function playSoundSafe(id:String):Void {
        if (id == null || id == "") return;
        try {
            if (typeof _root["播放音效"] == "function") _root["播放音效"](id);
        } catch (e:Error) {}
    }

    /**
     * Recall teleport-back audio: the vanish sound as the portal swallows the gun, then the
     * arrive sound a beat later as the long gun lands back in hand. Runs for both the manual
     * F recall and the timer expiry, since both go through the recall portal branch in
     * endTurret.
     */
    static function playRecallSounds():Void {
        CfxAncientTurretPatch.playSnd(CfxAncientTurretPatch.TP_VANISH_SOUND, "特效");
        CfxAncientTurretPatch._tpSndSeq = CfxAncientTurretPatch._tpSndSeq + 1;
        var host:MovieClip = _root["gameworld"];
        if (host == null) host = _root;
        var mc:MovieClip = null;
        try {
            mc = host.createEmptyMovieClip("__cfxAncientTpSnd" + CfxAncientTurretPatch._tpSndSeq,
                host.getNextHighestDepth());
        } catch (e0:Error) {
            mc = null;
        }
        if (mc == null) {
            CfxAncientTurretPatch.playSnd(CfxAncientTurretPatch.TP_ARRIVE_SOUND, "特效");
            return;
        }
        var t0:Number = getTimer();
        mc.onEnterFrame = function():Void {
            if (getTimer() - t0 < 140) return;
            delete this.onEnterFrame;
            try { this.removeMovieClip(); } catch (e1:Error) {}
            CfxAncientTurretPatch.playSnd(CfxAncientTurretPatch.TP_ARRIVE_SOUND, "特效");
        };
    }

    static function teleportColor(style:String, layer:Number):Number {
        if (style == "king") {
            if (layer <= 0) return 0xffb84a;
            if (layer == 1) return 0xffd985;
            return 0xfff6e0;
        }
        if (layer <= 0) return 0x4fc3f7;
        if (layer == 1) return 0x9fe7ff;
        return 0xf0fbff;
    }

    /**
     * 回收传送门: a vertical oval portal opens right over the hovering weapon, swallows the
     * gun art into its centre and collapses with a swirl. Layers are baked once; the
     * onEnterFrame only adjusts transform / alpha / rotation.
     * Returns the gun art clip when the portal has taken ownership of it (caller clears
     * ref.art so cleanupVisual does not delete it early), otherwise null.
     */
    static function spawnRecallPortal(ref:Object, style:String):MovieClip {
        var gw:MovieClip = _root["gameworld"];
        if (gw == null) return null;
        var x:Number = Number(ref.fxGroundX);
        var gy:Number = Number(ref.fxGroundY);
        if (!isFinite(x) || !isFinite(gy)) return null;
        var w:Number = Number(ref.fxWorldW);
        var h:Number = Number(ref.fxWorldH);
        if (!(w > 20)) w = 120;
        if (!(h > 20)) h = 60;
        var lift:Number = Number(ref.hoverLift);
        if (!isFinite(lift) || lift < 0) lift = 0;
        // Gun body centre at its hover height; the portal is centred on the weapon.
        var cy:Number = gy - lift - h * 0.5;
        var art:MovieClip = ref.art;
        var portalActivation:Object = ref.activation;
        if (art != null && (art._parent == undefined || art.__cfxTurretOwner !== portalActivation)) art = null;
        var depth:Number = 55280;
        try {
            var nd:Number = Number(gw.getNextHighestDepth());
            if (isFinite(nd) && nd >= depth) depth = nd + 1;
        } catch (eD:Error) {}
        // The portal must render above the weapon it is swallowing.
        if (art != null && art._parent === gw) {
            try {
                var ad:Number = Number(art.getDepth());
                if (isFinite(ad) && depth <= ad) depth = ad + 1;
            } catch (eD2:Error) {}
        }
        CfxAncientTurretPatch._tpSeq = CfxAncientTurretPatch._tpSeq + 1;
        var mc:MovieClip = null;
        try {
            mc = gw.createEmptyMovieClip("__cfxAncientTp" + CfxAncientTurretPatch._tpSeq, depth);
        } catch (eC:Error) { mc = null; }
        if (mc == null) return null;
        mc._x = x;
        mc._y = cy;
        var colA:Number = CfxAncientTurretPatch.teleportColor(style, 0);
        var colB:Number = CfxAncientTurretPatch.teleportColor(style, 1);
        var colC:Number = CfxAncientTurretPatch.teleportColor(style, 2);
        var pRx:Number = w * 0.52;
        if (pRx < 36) pRx = 36;
        if (pRx > 160) pRx = 160;
        var pRy:Number = h * 1.18;
        if (pRy < 46) pRy = 46;
        if (pRy > 140) pRy = 140;

        // 1) outer halo glow
        var glow:MovieClip = CfxAncientTurretPatch.makeLayer(mc, "glow", 1, 0, 0);
        if (glow != null) {
            CfxAncientTurretPatch.fillEllipse(glow, 0, 0, pRx * 1.45, pRy * 1.32, colA, 20, 28);
            CfxAncientTurretPatch.fillEllipse(glow, 0, 0, pRx * 1.20, pRy * 1.13, colB, 30, 26);
        }
        // 2) portal interior (bright swirling energy disc)
        var core:MovieClip = CfxAncientTurretPatch.makeLayer(mc, "core", 2, 0, 0);
        if (core != null) {
            CfxAncientTurretPatch.fillEllipse(core, 0, 0, pRx, pRy, colA, 60, 32);
            CfxAncientTurretPatch.fillEllipse(core, 0, 0, pRx * 0.84, pRy * 0.88, colB, 52, 28);
            CfxAncientTurretPatch.fillEllipse(core, 0, 0, pRx * 0.60, pRy * 0.66, colC, 42, 24);
            CfxAncientTurretPatch.fillEllipse(core, 0, 0, pRx * 0.32, pRy * 0.36, 0xffffff, 58, 18);
        }
        // 3) rotating swirl arcs
        var swirl:MovieClip = CfxAncientTurretPatch.makeLayer(mc, "swirl", 3, 0, 0);
        if (swirl != null) {
            CfxAncientTurretPatch.fillDashRing(swirl, 0, 0, pRx * 0.70, pRy * 0.74, 4.0, 3, 0.46, 0.15, colC, 88);
            CfxAncientTurretPatch.fillDashRing(swirl, 0, 0, pRx * 0.46, pRy * 0.50, 3.2, 2, 0.48, 1.25, colB, 82);
        }
        // 4) bright rim rings + dashed outer ring
        var rim:MovieClip = CfxAncientTurretPatch.makeLayer(mc, "rim", 4, 0, 0);
        if (rim != null) {
            CfxAncientTurretPatch.fillBand(rim, 0, 0, pRx * 1.06, pRy * 1.05, pRx * 0.94, pRy * 0.94, colB, 86, 32);
            CfxAncientTurretPatch.fillBand(rim, 0, 0, pRx * 0.94, pRy * 0.94, pRx * 0.82, pRy * 0.84, colC, 88, 32);
            CfxAncientTurretPatch.fillBand(rim, 0, 0, pRx * 1.15, pRy * 1.11, pRx * 1.11, pRy * 1.07, colA, 55, 32);
            CfxAncientTurretPatch.fillDashRing(rim, 0, 0, pRx * 1.24, pRy * 1.18, 3.0, 16, 0.42, 0.0, colB, 75);
        }
        // 5) light motes spiralling into the portal
        var portalSparks:Array = [];
        var n:Number = 10;
        var seed:Number = 4211 + CfxAncientTurretPatch._tpSeq * 97;
        var k:Number = 0;
        while (k < n) {
            seed = (seed * 9301 + 49297) % 233280;
            var r1:Number = seed / 233280;
            seed = (seed * 9301 + 49297) % 233280;
            var r2:Number = seed / 233280;
            seed = (seed * 9301 + 49297) % 233280;
            var r3:Number = seed / 233280;
            var sp:MovieClip = null;
            try { sp = mc.createEmptyMovieClip("sp" + k, 10 + k); } catch (eS:Error) { sp = null; }
            if (sp != null) {
                CfxAncientTurretPatch.fillEllipse(sp, 0, 0, 2.6, 2.6, colB, 80, 8);
                CfxAncientTurretPatch.fillEllipse(sp, 0, 0, 1.2, 1.2, 0xffffff, 96, 6);
            }
            portalSparks.push({mc: sp, ang: r1 * 6.283185307, rad: 0.55 + r2 * 0.70, ph: r3});
            k++;
        }
        // gun art fade/shrink into the portal centre
        var artX:Number = 0;
        var artY:Number = 0;
        var artSX:Number = 100;
        var artSY:Number = 100;
        var hasArt:Boolean = false;
        if (art != null && art._parent != undefined) {
            hasArt = true;
            artX = Number(art._x);
            artY = Number(art._y);
            artSX = Number(art._xscale);
            artSY = Number(art._yscale);
        }
        mc._xscale = 12;
        mc._yscale = 34;
        mc._alpha = 0;
        mc["__portal"] = {t0: getTimer(), dur: 560, openMs: 150,
            rx: pRx, ry: pRy, swirl: swirl, glow: glow, rim: rim, sparks: portalSparks};
        mc.onEnterFrame = function():Void {
            var d:Object = this["__portal"];
            if (d == null) return;
            if (hasArt && art.__cfxTurretOwner !== portalActivation) hasArt = false;
            var el:Number = getTimer() - Number(d.t0);
            if (el < 0) el = 0;
            var durMs:Number = Number(d.dur);
            var openMs:Number = Number(d.openMs);
            var closeStart:Number = durMs - 240;
            var pr:Number = el / durMs;
            if (pr > 1) pr = 1;
            var sx:Number;
            var sy:Number;
            var pa:Number;
            if (el < openMs) {
                var op:Number = el / openMs;
                var oe:Number = 1 - (1 - op) * (1 - op);
                sx = 0.12 + 0.88 * oe;
                sy = 0.36 + 0.64 * oe;
                pa = 100 * Math.min(1, op * 2.2);
            } else if (el < closeStart) {
                sx = 1.0;
                sy = 1.0 + Math.sin((el - openMs) * 0.025) * 0.02;
                pa = 100;
            } else {
                var cp:Number = (el - closeStart) / (durMs - closeStart);
                if (cp > 1) cp = 1;
                var ce:Number = cp * cp;
                sx = 1.0 - 0.97 * ce;
                if (sx < 0.03) sx = 0.03;
                sy = 1.0 - 0.86 * ce;
                pa = 100 * (1 - 0.92 * cp);
            }
            this._xscale = sx * 100;
            this._yscale = sy * 100;
            this._alpha = pa;
            var sw:MovieClip = d.swirl;
            if (sw != null && sw._parent != undefined) sw._rotation = el * 0.30;
            var gl:MovieClip = d.glow;
            if (gl != null && gl._parent != undefined) gl._alpha = 70 + 30 * Math.sin(el * 0.02);
            var rm:MovieClip = d.rim;
            if (rm != null && rm._parent != undefined) rm._alpha = 88 + 12 * Math.sin(el * 0.028 + 1);
            var arr:Array = d.sparks;
            if (arr != null) {
                var si:Number = 0;
                while (si < arr.length) {
                    var item:Object = arr[si];
                    var sm:MovieClip = item.mc;
                    if (sm != null && sm._parent != undefined) {
                        var q:Number = (el / durMs + Number(item.ph)) % 1;
                        if (q < 0) q = 0;
                        var radF:Number = 1.22 - 1.08 * q;
                        var ang:Number = Number(item.ang) + q * 3.6;
                        sm._x = Math.cos(ang) * Number(d.rx) * radF * Number(item.rad);
                        sm._y = Math.sin(ang) * Number(d.ry) * radF * Number(item.rad);
                        var ss:Number = Math.sin(q * Math.PI);
                        var sc:Number = 0.45 + 0.85 * ss * (1 - 0.35 * q);
                        sm._xscale = sc * 100;
                        sm._yscale = sc * 100;
                        sm._alpha = 20 + 80 * ss;
                    }
                    si++;
                }
            }
            if (hasArt && art != null && art._parent != undefined) {
                var ap:Number = el / 170;
                if (ap > 1) ap = 1;
                var ae:Number = ap * ap * (3 - 2 * ap);
                var af:Number = 1 - 0.62 * ae;
                art._xscale = artSX * af;
                art._yscale = artSY * af;
                art._x = x + (artX - x) * af;
                art._y = cy + (artY - cy) * af;
                art._alpha = 100 * (1 - ae);
                if (ap >= 1) {
                    try { art.removeMovieClip(); } catch (eA:Error) {}
                    hasArt = false;
                }
            }
            if (pr >= 1) {
                if (hasArt && art != null && art._parent != undefined) {
                    try { art.removeMovieClip(); } catch (eA2:Error) {}
                }
                this.removeMovieClip();
            }
        };
        if (art != null && art._parent != undefined) return art;
        return null;
    }

    // ------------------------------------------------------------------ vector drawing helpers

    static function fillEllipse(mc:MovieClip, cx:Number, cy:Number, rx:Number, ry:Number,
            color:Number, alpha:Number, segs:Number):Void {
        if (mc == null || !(rx > 0) || !(ry > 0) || !(alpha > 0)) return;
        if (!(segs >= 6)) segs = 16;
        mc.beginFill(color, alpha);
        mc.moveTo(cx + rx, cy);
        var i:Number = 1;
        while (i <= segs) {
            var a:Number = i * 2 * Math.PI / segs;
            mc.lineTo(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry);
            i++;
        }
        mc.endFill();
    }

    static function fillBand(mc:MovieClip, cx:Number, cy:Number, rxOut:Number, ryOut:Number,
            rxIn:Number, ryIn:Number, color:Number, alpha:Number, segs:Number):Void {
        if (mc == null || !(rxOut > 0) || !(ryOut > 0) || !(alpha > 0)) return;
        if (!(rxIn > 0) || !(ryIn > 0)) { rxIn = rxOut * 0.9; ryIn = ryOut * 0.9; }
        if (!(segs >= 8)) segs = 24;
        mc.beginFill(color, alpha);
        mc.moveTo(cx + rxOut, cy);
        var i:Number = 1;
        while (i <= segs) {
            var a:Number = i * 2 * Math.PI / segs;
            mc.lineTo(cx + Math.cos(a) * rxOut, cy + Math.sin(a) * ryOut);
            i++;
        }
        i = segs;
        while (i >= 0) {
            var a2:Number = i * 2 * Math.PI / segs;
            mc.lineTo(cx + Math.cos(a2) * rxIn, cy + Math.sin(a2) * ryIn);
            i--;
        }
        mc.endFill();
    }

    static function fillPoly(mc:MovieClip, x1:Number, y1:Number, x2:Number, y2:Number,
            x3:Number, y3:Number, x4:Number, y4:Number, color:Number, alpha:Number):Void {
        if (mc == null || !(alpha > 0)) return;
        mc.beginFill(color, alpha);
        mc.moveTo(x1, y1);
        mc.lineTo(x2, y2);
        mc.lineTo(x3, y3);
        mc.lineTo(x4, y4);
        mc.lineTo(x1, y1);
        mc.endFill();
    }

    /** Ring of evenly spaced short arc dashes (all sub-paths in one fill). */
    static function fillDashRing(mc:MovieClip, cx:Number, cy:Number, rx:Number, ry:Number,
            thick:Number, count:Number, dashFrac:Number, rot:Number, color:Number, alpha:Number):Void {
        if (mc == null || count < 1 || !(rx > 0) || !(ry > 0) || !(alpha > 0)) return;
        if (thick < 0.4) thick = 0.4;
        var step:Number = 2 * Math.PI / count;
        var span:Number = step * dashFrac;
        var sub:Number = 4;
        mc.beginFill(color, alpha);
        var k:Number = 0;
        while (k < count) {
            var a0:Number = k * step + rot;
            var j:Number = 0;
            while (j <= sub) {
                var a:Number = a0 + span * j / sub;
                var ox:Number = cx + Math.cos(a) * (rx + thick);
                var oy:Number = cy + Math.sin(a) * (ry + thick * 0.55);
                if (j == 0) mc.moveTo(ox, oy); else mc.lineTo(ox, oy);
                j++;
            }
            j = sub;
            while (j >= 0) {
                var a2:Number = a0 + span * j / sub;
                mc.lineTo(cx + Math.cos(a2) * (rx - thick), cy + Math.sin(a2) * (ry - thick * 0.55));
                j--;
            }
            k++;
        }
        mc.endFill();
    }

    /** Trapezoid light pillar with a curved base (drawn in fx local coords). */
    static function pillarShape(mc:MovieClip, halfBot:Number, halfTop:Number, yBot:Number, yTop:Number,
            color:Number, alpha:Number):Void {
        if (mc == null || !(alpha > 0) || !(yBot > yTop)) return;
        var midY:Number = (yBot + yTop) * 0.5;
        mc.beginFill(color, alpha);
        mc.moveTo(-halfBot, yBot);
        mc.curveTo(-halfBot * 1.07, midY, -halfTop, yTop);
        mc.lineTo(halfTop, yTop);
        mc.curveTo(halfBot * 1.07, midY, halfBot, yBot);
        mc.curveTo(0, yBot + halfBot * 0.32, -halfBot, yBot);
        mc.endFill();
    }

    /** Flame tongue anchored at its TOP (topY) and leaping DOWN to topY + len (inverted flame). */
    static function flameTongueDown(mc:MovieClip, cx:Number, topY:Number, len:Number,
            halfTop:Number, halfMax:Number, sway:Number, tipDx:Number, color:Number, alpha:Number):Void {
        if (mc == null || !(len > 1) || !(halfTop > 0) || !(halfMax > 0) || !(alpha > 0)) return;
        mc.beginFill(color, alpha);
        mc.moveTo(cx - halfTop, topY);
        mc.curveTo(cx - halfMax * 1.08, topY + len * 0.10, cx - halfMax, topY + len * 0.30);
        mc.curveTo(cx - halfMax * 0.94 + sway * 0.4, topY + len * 0.54, cx - halfMax * 0.44 + sway * 0.85, topY + len * 0.76);
        mc.curveTo(cx - halfMax * 0.18 + sway + tipDx * 0.5, topY + len * 0.90, cx + tipDx, topY + len);
        mc.curveTo(cx + halfMax * 0.16 + sway + tipDx * 0.55, topY + len * 0.88, cx + halfMax * 0.48 + sway * 0.85, topY + len * 0.72);
        mc.curveTo(cx + halfMax * 0.98, topY + len * 0.50, cx + halfMax * 1.05, topY + len * 0.26);
        mc.curveTo(cx + halfMax * 1.02, topY + len * 0.09, cx + halfTop, topY);
        mc.lineTo(cx - halfTop, topY);
        mc.endFill();
    }

    /** Tapered light column with a rounded dome cap; base arc sits on yBot, dome apex at yTop. */
    static function columnShape(mc:MovieClip, yBot:Number, yTop:Number, halfBot:Number, halfTop:Number,
            capH:Number, color:Number, alpha:Number):Void {
        if (mc == null || !(alpha > 0) || !(yBot > yTop) || !(halfTop > 0.5) || !(halfBot > 0.5)) return;
        if (!(capH > 0)) capH = halfTop * 0.45;
        if (capH > (yBot - yTop) * 0.6) capH = (yBot - yTop) * 0.6;
        var shoulderY:Number = yTop + capH;
        mc.beginFill(color, alpha);
        mc.moveTo(-halfBot, yBot);
        mc.curveTo(-halfBot * 1.04, (yBot + shoulderY) * 0.5, -halfTop, shoulderY);
        mc.curveTo(-halfTop * 0.86, yTop + capH * 0.22, 0, yTop);
        mc.curveTo(halfTop * 0.86, yTop + capH * 0.22, halfTop, shoulderY);
        mc.curveTo(halfBot * 1.04, (yBot + shoulderY) * 0.5, halfBot, yBot);
        mc.curveTo(0, yBot + halfBot * 0.30, -halfBot, yBot);
        mc.endFill();
    }

    /**
     * Long slender flame ribbon: rooted at (cx, topY) and hanging down by len with a wavy
     * center line, swelling shortly below the root and tapering to a soft tip.
     */
    static function flameStrip(mc:MovieClip, cx:Number, topY:Number, len:Number, halfMax:Number,
            swayAmp:Number, swayK:Number, phase:Number, tipDx:Number, color:Number, alpha:Number,
            swell:Number, rootFrac:Number, tipFrac:Number):Void {
        if (mc == null || !(alpha > 0) || !(len > 4) || !(halfMax > 0.3)) return;
        if (!(swell > 0.05) || swell > 0.8) swell = 0.22;
        if (!(rootFrac > 0.05)) rootFrac = 0.42;
        if (!(tipFrac > 0.02)) tipFrac = 0.10;
        var steps:Number = 10;
        var xs:Array = [];
        var ws:Array = [];
        var i:Number = 0;
        while (i <= steps) {
            var t:Number = i / steps;
            var sway:Number = Math.sin(phase + t * swayK) * swayAmp * (0.12 + 0.88 * t);
            var xx:Number = cx + sway + tipDx * t * t;
            var ww:Number;
            if (t < swell) {
                var k:Number = t / swell;
                ww = halfMax * (rootFrac + (1 - rootFrac) * Math.sin(k * Math.PI * 0.5));
            } else {
                var k2:Number = (t - swell) / (1 - swell);
                ww = halfMax * (tipFrac + (1 - tipFrac) * Math.sin((1 - k2) * Math.PI * 0.5));
            }
            xs.push(xx);
            ws.push(ww);
            i++;
        }
        mc.beginFill(color, alpha);
        mc.moveTo(Number(xs[0]) - Number(ws[0]), topY);
        i = 1;
        while (i <= steps) {
            mc.lineTo(Number(xs[i]) - Number(ws[i]), topY + len * i / steps);
            i++;
        }
        mc.curveTo(Number(xs[steps]), topY + len + Number(ws[steps]) * 0.9,
                   Number(xs[steps]) + Number(ws[steps]), topY + len);
        i = steps - 1;
        while (i >= 0) {
            mc.lineTo(Number(xs[i]) + Number(ws[i]), topY + len * i / steps);
            i--;
        }
        mc.endFill();
    }

    // ------------------------------------------------------------------ cached fx layers
    //
    // Both levitation fx are drawn ONCE when the turret drops (vector fills baked into child
    // movie clips) and then animated purely through _x/_y/_rotation/_xscale/_yscale/_alpha.
    // The old implementation cleared and re-built dozens of translucent bezier fills on every
    // 12 ms tick, which dominated the frame time while a turret was out.

    static function makeLayer(fx:MovieClip, name:String, depth:Number, px:Number, py:Number):MovieClip {
        if (fx == null) return null;
        var mc:MovieClip = null;
        try { mc = fx.createEmptyMovieClip(name, depth); } catch (e:Error) { mc = null; }
        if (mc != null) {
            mc._x = px;
            mc._y = py;
        }
        return mc;
    }

    /** Trapezoid ray starting at (ax, ay) and fanning out along angDeg from straight up. */
    static function fanBeam(mc:MovieClip, ax:Number, ay:Number, angDeg:Number, len:Number,
            wBase:Number, wTip:Number, color:Number, alpha:Number):Void {
        if (mc == null || !(len > 1) || !(alpha > 0)) return;
        var a:Number = angDeg * 0.017453292519943295;
        var dx:Number = Math.sin(a);
        var dy:Number = -Math.cos(a);
        var px:Number = Math.cos(a);
        var py:Number = Math.sin(a);
        var tx:Number = ax + dx * len;
        var ty:Number = ay + dy * len;
        var hb:Number = wBase * 0.5;
        var ht:Number = wTip * 0.5;
        CfxAncientTurretPatch.fillPoly(mc,
            ax - px * hb, ay - py * hb,
            ax + px * hb, ay + py * hb,
            tx + px * ht, ty + py * ht,
            tx - px * ht, ty - py * ht,
            color, alpha);
    }

    static function initFxSparks(ref:Object, fx:MovieClip, n:Number, mode:String):Array {
        var arr:Array = [];
        var seed:Number = (mode == "king") ? 13371 : 9871;
        var i:Number = 0;
        while (i < n) {
            seed = (seed * 9301 + 49297) % 233280;
            var r1:Number = seed / 233280;
            seed = (seed * 9301 + 49297) % 233280;
            var r2:Number = seed / 233280;
            seed = (seed * 9301 + 49297) % 233280;
            var r3:Number = seed / 233280;
            var mc:MovieClip = null;
            try { mc = fx.createEmptyMovieClip("cfxSpark" + i, 40 + i); } catch (eS:Error) { mc = null; }
            if (mc != null) {
                mc._x = 0;
                mc._y = 0;
                if (mode == "king") {
                    var col:Number = (i % 3 == 0) ? 0xfff2c0 : ((i % 3 == 1) ? 0xffb23a : 0xff8a1e);
                    CfxAncientTurretPatch.fillEllipse(mc, 0, 0, 1.0, 1.35, col, 100, 6);
                } else {
                    CfxAncientTurretPatch.fillEllipse(mc, 0, 0, 1.9, 1.9, 0x66d8ff, 60, 8);
                    CfxAncientTurretPatch.fillEllipse(mc, 0, 0, 0.85, 0.85, 0xffffff, 96, 6);
                }
            }
            arr.push({mc: mc, sx: r1 * 2 - 1, sp: 0.34 + r2 * 0.56, ph: r3, sz: 0.8 + r1 * 1.3});
            i++;
        }
        return arr;
    }

    static function buildFxLayers(ref:Object):Void {
        if (ref == null || ref.fx == null) return;
        if (String(ref.ancientMode) == "king") {
            CfxAncientTurretPatch.buildKingFxLayers(ref);
        } else {
            CfxAncientTurretPatch.buildChaosFxLayers(ref);
        }
    }

    // ------------------------------------------------------------------ 混沌使者: rays fanning out from a ground ring

    static function buildChaosFxLayers(ref:Object):Void {
        var fx:MovieClip = ref.fx;
        if (fx == null) return;
        var H:Number = Number(ref.fxWorldH);
        if (!(H > 10)) H = 61;
        var W:Number = Number(ref.fxWorldW);
        if (!(W > 20)) W = H * 2.2;
        var L:Number = Number(ref.hoverLift);
        if (!(L > 0)) L = 60;
        var topH:Number = Number(ref.fxTopH);
        if (!(topH > L)) topH = L + H;
        // Round 8: the radiating burst was more than twice the gun's width. Scale the whole
        // horizontal footprint (ring radius, fan spread, beam widths, spark spread) to 45%.
        var K:Number = 0.45;
        var yTopAbs:Number = -(topH + 0.04 * H);
        var Rx:Number = W * 0.36 * K;
        if (Rx < 8) Rx = 8;
        var Ry:Number = Rx * 0.28;
        var ringCy:Number = -Ry * 0.95;
        var span:Number = ringCy - yTopAbs;
        if (!(span > 20)) span = 80;
        // Round 9: shorten the rising fan by another third.
        span = span * (2 / 3);
        if (!(span > 16)) span = 16;

        // 1) glowing ground ring / magic disc (drawn once; pulse via _alpha and scale)
        var ringA:MovieClip = CfxAncientTurretPatch.makeLayer(fx, "cfxChaosRingA", 1, 0, ringCy);
        if (ringA != null) {
            CfxAncientTurretPatch.fillEllipse(ringA, 0, 0, Rx * 1.78, Ry * 1.78, 0x3fb6f2, 14, 24);
            CfxAncientTurretPatch.fillEllipse(ringA, 0, 0, Rx * 1.34, Ry * 1.34, 0x6fd6ff, 18, 24);
            CfxAncientTurretPatch.fillBand(ringA, 0, 0, Rx * 1.03, Ry * 1.03, Rx * 0.94, Ry * 0.94, 0x9fe7ff, 78, 32);
        }
        var ringB:MovieClip = CfxAncientTurretPatch.makeLayer(fx, "cfxChaosRingB", 2, 0, ringCy);
        if (ringB != null) {
            CfxAncientTurretPatch.fillBand(ringB, 0, 0, Rx * 0.86, Ry * 0.86, Rx * 0.81, Ry * 0.81, 0x7fe0ff, 55, 28);
            CfxAncientTurretPatch.fillDashRing(ringB, 0, 0, Rx * 0.72, Ry * 0.72, Math.max(0.8, Rx * 0.035), 16, 0.50, 0.3, 0xe2faff, 80);
            CfxAncientTurretPatch.fillEllipse(ringB, 0, 0, Rx * 0.56, Ry * 0.56, 0x3fb6ee, 58, 20);
            CfxAncientTurretPatch.fillEllipse(ringB, 0, 0, Rx * 0.34, Ry * 0.34, 0xcdf3ff, 84, 16);
            CfxAncientTurretPatch.fillEllipse(ringB, 0, 0, Rx * 0.20, Ry * 0.20, 0xffffff, 80, 14);
        }

        // 2) soft outward rays fanning up from the ring (wider + fainter toward the tips)
        var fan:MovieClip = CfxAncientTurretPatch.makeLayer(fx, "cfxChaosFan", 3, 0, ringCy);
        if (fan != null) {
            var angs:Array = [-23, -15, -7, 7, 15, 23];
            var k:Number = 0;
            while (k < angs.length) {
                var ad:Number = Number(angs[k]);
                var rad:Number = ad * 0.017453292519943295;
                var len:Number = span * 0.93 / Math.cos(rad);
                CfxAncientTurretPatch.fanBeam(fan, 0, 0, ad, len, W * 0.075 * K, W * 0.24 * K, 0x5fd4ff, 15);
                CfxAncientTurretPatch.fanBeam(fan, 0, 0, ad, len * 0.97, W * 0.040 * K, W * 0.11 * K, 0xcaf3ff, 15);
                k++;
            }
        }

        // 3) central light column rising from the ring past the gun's top (rounded cap)
        var col:MovieClip = CfxAncientTurretPatch.makeLayer(fx, "cfxChaosColumn", 4, 0, ringCy);
        if (col != null) {
            CfxAncientTurretPatch.columnShape(col, 0, -span, W * 0.21 * K, W * 0.15 * K, W * 0.10 * K, 0x3fbdf2, 16);
            CfxAncientTurretPatch.columnShape(col, 0, -span * 0.992, W * 0.155 * K, W * 0.108 * K, W * 0.08 * K, 0x62d2fb, 22);
            CfxAncientTurretPatch.columnShape(col, 0, -span * 0.975, W * 0.105 * K, W * 0.074 * K, W * 0.06 * K, 0x8fe1ff, 26);
            CfxAncientTurretPatch.columnShape(col, 0, -span * 0.955, W * 0.062 * K, W * 0.042 * K, W * 0.05 * K, 0xd8f6ff, 30);
        }

        // 4) brighter inner rays flickering over the fan
        var rays:MovieClip = CfxAncientTurretPatch.makeLayer(fx, "cfxChaosRays", 5, 0, ringCy);
        if (rays != null) {
            var angs2:Array = [-15, -7, 7, 15];
            var k2:Number = 0;
            while (k2 < angs2.length) {
                var ad2:Number = Number(angs2[k2]);
                var rad2:Number = ad2 * 0.017453292519943295;
                var len2:Number = span * 0.94 / Math.cos(rad2);
                CfxAncientTurretPatch.fanBeam(rays, 0, 0, ad2, len2, W * 0.020 * K, W * 0.058 * K, 0xf0fbff, 26);
                k2++;
            }
        }

        // 5) rising sparkles
        ref.fxSparks = CfxAncientTurretPatch.initFxSparks(ref, fx, 10, "chaos");
        ref.fxGeo = {mode: "chaos", ringCy: ringCy, span: span, W: W, H: H, Rx: Rx, sparkSpan: W * 0.52 * K,
            ringA: ringA, ringB: ringB, fan: fan, col: col, rays: rays};
    }

    static function updateChaosFx(ref:Object, tt:Number, bob:Number):Void {
        var geo:Object = ref.fxGeo;
        if (geo == null) return;
        var pulse:Number = 0.5 + 0.5 * Math.sin(tt * 2.8);
        var pulse2:Number = 0.5 + 0.5 * Math.sin(tt * 2.0 + 1.1);
        var ringA = geo.ringA;
        if (ringA != null && ringA._parent != undefined) {
            var scA:Number = 100 + 3.5 * pulse2;
            ringA._xscale = scA;
            ringA._yscale = scA;
            ringA._alpha = 62 + 24 * pulse;
        }
        var ringB = geo.ringB;
        if (ringB != null && ringB._parent != undefined) {
            ringB._xscale = 100 + 4.0 * Math.sin(tt * 2.3);
            ringB._yscale = 100 + 5.0 * Math.sin(tt * 2.3 + 0.5);
            ringB._alpha = 60 + 28 * pulse2;
        }
        var fan = geo.fan;
        if (fan != null && fan._parent != undefined) {
            fan._xscale = 100 + 3.5 * Math.sin(tt * 2.1);
            fan._yscale = 100 + 5.0 * Math.sin(tt * 2.5 + 0.4);
            fan._alpha = 66 + 28 * pulse2;
        }
        var col = geo.col;
        if (col != null && col._parent != undefined) {
            col._xscale = 100 + 2.5 * Math.sin(tt * 2.4 + 1.2);
            col._yscale = 100 + 5.0 * Math.sin(tt * 3.0 + 0.6);
            col._alpha = 74 + 22 * pulse;
        }
        var rays = geo.rays;
        if (rays != null && rays._parent != undefined) {
            rays._xscale = 100 + 5.0 * Math.sin(tt * 2.7 + 0.3);
            rays._yscale = 100 + 8.0 * Math.sin(tt * 3.3 + 0.9);
            rays._alpha = 55 + 40 * pulse;
        }
        var sparks:Array = ref.fxSparks;
        if (sparks != null) {
            var n:Number = sparks.length;
            var ringCy:Number = Number(geo.ringCy);
            var span:Number = Number(geo.span);
            var sparkSpan:Number = Number(geo.sparkSpan);
            var i:Number = 0;
            while (i < n) {
                var p:Object = sparks[i];
                var mc:MovieClip = p.mc;
                if (mc != null && mc._parent != undefined) {
                    var pf:Number = (Number(p.ph) + tt * Number(p.sp) * 0.45) % 1;
                    if (pf < 0) pf = 0;
                    var ea:Number = Math.sin(pf * Math.PI);
                    var px:Number = Number(p.sx) * sparkSpan * Math.pow(pf, 0.9) + Math.sin(tt * 2.3 + i * 1.7) * sparkSpan * 0.06;
                    var py:Number = ringCy - pf * span * 1.02;
                    var ssc:Number = (0.45 + 0.55 * ea) * (0.65 + 0.5 * Number(p.sz));
                    mc._x = px;
                    mc._y = py;
                    mc._xscale = ssc * 100;
                    mc._yscale = ssc * 100;
                    mc._alpha = 8 + 66 * ea;
                }
                i++;
            }
        }
    }

    // ------------------------------------------------------------------ 王国毁灭者: long inverted flame strip

    static function buildKingFxLayers(ref:Object):Void {
        var fx:MovieClip = ref.fx;
        if (fx == null) return;
        var H:Number = Number(ref.fxWorldH);
        if (!(H > 10)) H = 79;
        var L:Number = Number(ref.hoverLift);
        if (!(L > 0)) L = 60;
        var underH:Number = Number(ref.fxUnderH);
        if (!(underH > L)) underH = L + H * 0.36;
        var botY:Number = -0.8;
        var topY0:Number = -underH - 0.8;
        var len:Number = botY - topY0;
        if (!(len > 8)) len = 30;
        var halfMax:Number = H * 0.135;
        if (halfMax < 5.5) halfMax = 5.5;
        if (halfMax > 12) halfMax = 12;

        // warm halo hugging the launcher belly (follows the gun's bob)
        var halo:MovieClip = CfxAncientTurretPatch.makeLayer(fx, "cfxKingHalo", 1, 0, topY0 + halfMax * 0.15);
        if (halo != null) {
            CfxAncientTurretPatch.fillEllipse(halo, 0, 0, halfMax * 2.5, halfMax * 0.95, 0xff7a1e, 32, 16);
        }
        // glow where the jet meets the ground line
        var ground:MovieClip = CfxAncientTurretPatch.makeLayer(fx, "cfxKingGround", 2, 0, botY);
        if (ground != null) {
            CfxAncientTurretPatch.fillEllipse(ground, 0, 0, halfMax * 2.9, halfMax * 0.70, 0xff6a14, 22, 18);
            CfxAncientTurretPatch.fillEllipse(ground, 0, 0, halfMax * 1.7, halfMax * 0.42, 0xffa42a, 28, 16);
        }
        // flame strip rooted on the belly; origin at the root so _yscale keeps it glued there
        var flRoot:MovieClip = CfxAncientTurretPatch.makeLayer(fx, "cfxKingFlame", 3, 0, topY0);
        var flOuter:MovieClip = null;
        var flCore:MovieClip = null;
        if (flRoot != null) {
            try { flOuter = flRoot.createEmptyMovieClip("outer", 1); } catch (eO:Error) { flOuter = null; }
            if (flOuter != null) {
                CfxAncientTurretPatch.flameStrip(flOuter, -halfMax * 0.72, 2, len * 0.56, halfMax * 0.50,
                    halfMax * 0.85, 4.6, 1.1, -halfMax * 0.5, 0xff6a16, 54, 0.30, 0.30, 0.10);
                CfxAncientTurretPatch.flameStrip(flOuter, halfMax * 0.72, 2, len * 0.50, halfMax * 0.46,
                    halfMax * 0.85, 4.2, 2.4, halfMax * 0.5, 0xff6a16, 52, 0.30, 0.30, 0.10);
                CfxAncientTurretPatch.flameStrip(flOuter, 0, 0, len, halfMax,
                    halfMax * 0.55, 5.4, 0.6, halfMax * 0.4, 0xff4f12, 60, 0.20, 0.42, 0.10);
                CfxAncientTurretPatch.flameStrip(flOuter, 0, 0, len * 0.97, halfMax * 0.82,
                    halfMax * 0.50, 5.8, 1.0, halfMax * 0.32, 0xff7a1c, 68, 0.20, 0.42, 0.10);
                CfxAncientTurretPatch.flameStrip(flOuter, 0, 0, len * 0.92, halfMax * 0.62,
                    halfMax * 0.42, 6.2, 1.5, halfMax * 0.24, 0xffa62a, 78, 0.20, 0.44, 0.10);
            }
            try { flCore = flRoot.createEmptyMovieClip("core", 2); } catch (eC:Error) { flCore = null; }
            if (flCore != null) {
                CfxAncientTurretPatch.flameStrip(flCore, 0, 0, len * 0.84, halfMax * 0.42,
                    halfMax * 0.34, 6.6, 2.0, halfMax * 0.18, 0xffd75e, 90, 0.20, 0.46, 0.10);
                CfxAncientTurretPatch.flameStrip(flCore, 0, 0, len * 0.74, halfMax * 0.24,
                    halfMax * 0.26, 7.0, 2.5, halfMax * 0.12, 0xfff4cc, 96, 0.20, 0.46, 0.10);
            }
        }
        ref.fxSparks = CfxAncientTurretPatch.initFxSparks(ref, fx, 10, "king");
        ref.fxGeo = {mode: "king", botY: botY, topY0: topY0, len: len, halfMax: halfMax,
            halo: halo, ground: ground, flRoot: flRoot, flOuter: flOuter, flCore: flCore};
    }

    static function updateKingFx(ref:Object, tt:Number, bob:Number):Void {
        var geo:Object = ref.fxGeo;
        if (geo == null) return;
        var flRoot = geo.flRoot;
        var topY:Number = Number(geo.topY0) + bob;
        if (flRoot != null && flRoot._parent != undefined) flRoot._y = topY;
        var flick:Number = 0.5 + 0.30 * Math.sin(tt * 13.1) + 0.20 * Math.sin(tt * 7.3 + 1.2);
        if (flick < 0) flick = 0;
        if (flick > 1) flick = 1;
        var flick2:Number = 0.5 + 0.30 * Math.sin(tt * 13.1 + 0.9) + 0.20 * Math.sin(tt * 7.3 + 2.2);
        if (flick2 < 0) flick2 = 0;
        if (flick2 > 1) flick2 = 1;
        var pulse:Number = 0.5 + 0.5 * Math.sin(tt * 4.4);
        var halo = geo.halo;
        if (halo != null && halo._parent != undefined) {
            halo._y = topY + Number(geo.halfMax) * 0.15;
            halo._alpha = 70 + 30 * flick;
        }
        var ground = geo.ground;
        if (ground != null && ground._parent != undefined) {
            ground._xscale = 100 + 5 * Math.sin(tt * 5.1);
            ground._yscale = 100 + 6 * Math.sin(tt * 4.6 + 0.7);
            ground._alpha = 64 + 36 * pulse;
        }
        // stretch so the jet tip stays on the ground line while the gun bobs
        var lenNow:Number = Number(geo.botY) - topY;
        var lenK:Number = lenNow / Number(geo.len) * 100;
        if (!(lenK > 20) || lenK > 300) lenK = 100;
        var o = geo.flOuter;
        if (o != null && o._parent != undefined) {
            o._yscale = lenK * (0.94 + 0.08 * flick);
            o._xscale = 100 + 5.0 * Math.sin(tt * 5.6);
            o._rotation = Math.sin(tt * 4.7) * 1.4;
            o._alpha = 78 + 22 * flick;
        }
        var c = geo.flCore;
        if (c != null && c._parent != undefined) {
            c._yscale = lenK * (0.94 + 0.08 * flick2);
            c._xscale = 100 + 6.5 * Math.sin(tt * 6.3 + 1.0);
            c._rotation = Math.sin(tt * 5.9 + 0.8) * 1.8;
            c._alpha = 80 + 20 * flick2;
        }
        var sparks:Array = ref.fxSparks;
        if (sparks != null) {
            var n:Number = sparks.length;
            var len:Number = Number(geo.len);
            var halfMax:Number = Number(geo.halfMax);
            var i:Number = 0;
            while (i < n) {
                var p:Object = sparks[i];
                var mc:MovieClip = p.mc;
                if (mc != null && mc._parent != undefined) {
                    var pf:Number = (Number(p.ph) + tt * Number(p.sp) * 0.34) % 1;
                    if (pf < 0) pf = 0;
                    var ea:Number = Math.sin(pf * Math.PI);
                    var ex:Number = Number(p.sx) * halfMax * (0.35 + 1.25 * pf) + Math.sin(tt * 2.6 + i * 1.7) * halfMax * 0.16;
                    var ey:Number = topY + len * (0.06 + 0.96 * pf);
                    var esz:Number = (1.35 + 1.0 * Number(p.sz)) * (0.55 + 0.5 * ea);
                    mc._x = ex;
                    mc._y = ey;
                    mc._xscale = esz * 100;
                    mc._yscale = esz * 100;
                    mc._alpha = 8 + 64 * ea;
                }
                i++;
            }
        }
    }

    /** Levitation fx: one dynamic vector layer drawn every tick, pinned to the hero foot line. */
    static function buildTurretFx(ref:Object, unit:MovieClip):Void {
        if (ref == null || ref.art == null) return;
        var gw:MovieClip = _root["gameworld"];
        if (gw == null) return;
        var depth:Number = 55130;
        try {
            var nd:Number = Number(gw.getNextHighestDepth());
            if (isFinite(nd) && nd >= depth) depth = nd + 1;
        } catch (eD:Error) {}
        // 混沌 beams must cover the weapon itself: put the fx above the gun art.
        if (String(ref.ancientMode) == "chaos" && ref.art != null && ref.art._parent === gw) {
            try {
                var ad0:Number = Number(ref.art.getDepth());
                if (isFinite(ad0) && depth <= ad0) depth = ad0 + 1;
            } catch (eD0:Error) {}
        }
        var fx:MovieClip = null;
        try {
            fx = gw.createEmptyMovieClip("__cfxAncientTurretFx" + (++CfxAncientTurretPatch._tpSeq), depth);
        } catch (e1:Error) {
            fx = null;
        }
        if (fx == null) {
            CfxAncientTurretPatch.diag("fx create failed mode=" + ref.ancientMode);
            return;
        }
        ref.fx = fx;
        fx.__cfxTurretOwner = ref.activation;
        fx._x = Number(ref.fxGroundX);
        fx._y = Number(ref.fxGroundY);
        fx._alpha = 100;
        // 王国 flames sit underneath the gun art (tucked behind the weapon); 混沌 stays above it.
        if (String(ref.ancientMode) != "chaos") {
            try {
                if (ref.art != null && ref.art._parent === gw) fx.swapDepths(ref.art);
            } catch (eS:Error) {}
        }
        ref.fxParts = null;
        ref.fxGeo = null;
        ref.fxSparks = null;
        ref.hoverBob = 0;
        ref.lastFxMs = -1;
        CfxAncientTurretPatch.buildFxLayers(ref);
        fx["__cfxLiveRef"] = ref;
        fx.onEnterFrame = function():Void {
            var r:Object = this["__cfxLiveRef"];
            if (r == null || this.__cfxTurretOwner !== r.activation) return;
            CfxAncientTurretPatch.animateTurretFx(r);
        };
        CfxAncientTurretPatch.animateTurretFx(ref);
        CfxAncientTurretPatch.diag("fx built mode=" + ref.ancientMode + " H=" + ref.fxWorldH
            + " lift=" + ref.hoverLift + " amp=" + ref.hoverAmp + " x=" + fx._x + " y=" + fx._y);
    }

    // ------------------------------------------------------------------ accuracy ramp

    static function captureSpreadTemplate(ref:Object, unit:MovieClip):Void {
        if (unit == null || unit.man == null) return;
        var tmpl:Object = unit.man["子弹属性"];
        if (tmpl == null) return;
        if (ref.tmplOwner === unit.man && ref.tmplIdentity === tmpl && ref.tmplCaptured === true) return;
        var s:Number = Number(tmpl["站立子弹散射度"]);
        var m:Number = Number(tmpl["移动子弹散射度"]);
        if (!isFinite(s)) s = Number(ref.baseDiffusion);
        if (!isFinite(m)) m = s;
        ref.tmplOwner = unit.man;
        ref.tmplIdentity = tmpl;
        ref.tmplStand = s;
        ref.tmplMove = m;
        ref.tmplCaptured = true;
        ref.tmplApplied = false;
    }

    static function restoreSpreadTemplate(ref:Object, unit:MovieClip):Void {
        if (ref.tmplCaptured !== true || ref.tmplApplied !== true) return;
        var man:MovieClip = ref.tmplOwner;
        if (man == null || man._parent == undefined) {
            ref.tmplApplied = false;
            return;
        }
        var tmpl:Object = man["子弹属性"];
        if (tmpl != null && tmpl === ref.tmplIdentity) {
            tmpl["站立子弹散射度"] = ref.tmplStand;
            tmpl["移动子弹散射度"] = ref.tmplMove;
        }
        ref.tmplApplied = false;
    }

    static function applySpreadTemplate(ref:Object, unit:MovieClip):Void {
        if (!(ref.spreadDecayPerSec > 0)) return;
        if (unit == null || unit.man == null) return;
        CfxAncientTurretPatch.captureSpreadTemplate(ref, unit);
        if (ref.tmplCaptured !== true || ref.tmplOwner !== unit.man || ref.tmplIdentity !== unit.man.子弹属性) return;
        var tmpl:Object = unit.man["子弹属性"];
        if (tmpl == null) return;
        var base:Number = Number(ref.baseDiffusion);
        var cur:Number = Number(ref.curDiffusion);
        var ratio:Number = 1;
        if (isFinite(base) && base > 0 && isFinite(cur) && cur > 0 && cur < base) ratio = cur / base;
        var s:Number = ref.tmplStand;
        var m:Number = ref.tmplMove;
        if (ratio < 1) {
            var floorV:Number = Number(ref.minDiffusion);
            if (!(floorV > 0)) floorV = 0.0001;
            s = s * ratio;
            if (s < floorV) s = floorV;
            m = m * ratio;
            if (m < floorV) m = floorV;
        }
        tmpl["站立子弹散射度"] = s;
        tmpl["移动子弹散射度"] = m;
        ref.tmplApplied = (ratio < 1);
    }

    // ------------------------------------------------------------------ cycle

    static function tick(ref:Object):Void {
        if (ref == null) return;
        if (!CfxAncientTurretPatch.isLive(ref)) {
            CfxAncientTurretPatch.dispose(ref);
            return;
        }
        var unit:MovieClip = ref["自机"];
        var frame:Number = CfxAncientTurretPatch.currentFrame();
        if (ref.tickLogged !== true) {
            ref.tickLogged = true;
            CfxAncientTurretPatch.diag("tick live " + ref.ancientMode + " on=" + ref.turretOn
                + " frame=" + frame + " state=" + unit["状态"] + " mode=" + unit["攻击模式"]);
        }
        if (ref.turretOn !== true) {
            var idleBinding:Object = ref.gunBinding;
            var idleActivation:Object = ref.activation;
            CfxAncientTurretPatch.flushBack(ref, unit);
            if (ref.gunBinding !== idleBinding || !CfxAncientTurretPatch.continueActivation(ref, idleActivation)) return;
            CfxAncientTurretPatch.enforcePostRecallGate(ref, unit);
            CfxAncientTurretPatch.updateSpread(ref, frame);
            if (String(unit["攻击模式"]) == "长枪") CfxAncientTurretPatch.applySpreadTemplate(ref, unit);
            return;
        }

        // The deploy press must be released before the skill input re-arms (the held-skill
        // lock only lives until that release so 空手 F / other weapon skills work normally).
        if (ref.waitRelease == true) {
            if (!CfxAncientTurretPatch.rawSkillKeyDown()) {
                ref.waitRelease = false;
                ref.wasKeyDown = false;
                CfxAncientTurretPatch.clearHeldSkill(unit, ref);
            } else {
                ref.wasKeyDown = true;
            }
        }

        if (unit[ref.ancientSlot] !== ref.item) {
            CfxAncientTurretPatch.endTurret(ref, true, "炮塔回收", false);
            return;
        }
        if (!(Number(unit.hp) > 0)) {
            CfxAncientTurretPatch.endTurret(ref, true, "炮塔回收", false);
            return;
        }
        if (unit["倒地"] || unit["浮空"]) {
            CfxAncientTurretPatch.endTurret(ref, true, "炮塔回收", true);
            return;
        }
        if (_root["暂停"] == true) return;

        if (Number(ref.activeUntilMs) > 0 ? getTimer() >= Number(ref.activeUntilMs) : frame >= Number(ref.activeUntilFrame)) {
            CfxAncientTurretPatch.endTurret(ref, true, "炮塔持续结束", true);
            return;
        }

        CfxAncientTurretPatch.syncTurretArt(ref, unit);
        CfxAncientTurretPatch.ensureFxDepth(ref);
        CfxAncientTurretPatch.maybePickup(ref, unit);
        CfxAncientTurretPatch.hideHeldGun(ref, unit);
        CfxAncientTurretPatch.blockHandFire(ref, unit);
        CfxAncientTurretPatch.updateHover(ref);

        if (ref.state == "reloading") {
            if (frame >= ref.reloadUntilFrame) {
                if (CfxAncientTurretPatch.reloadWeapon(unit, ref)) {
                    ref.state = "active";
                    ref.fireAccMs = 0;
                    CfxAncientTurretPatch.notify(ref, "炮塔自动换弹完成");
                    CfxAncientTurretPatch.diag("reload done rounds=" + CfxAncientTurretPatch.loadedRounds(unit, "长枪"));
                } else {
                    CfxAncientTurretPatch.diag("reload FAILED (no ammo pack?) clip=" + CfxAncientTurretPatch.clipName(unit));
                    CfxAncientTurretPatch.endTurret(ref, true, "弹药耗尽，炮塔回收", true);
                    return;
                }
            }
            CfxAncientTurretPatch.updateSpread(ref, frame);
            if (String(unit["攻击模式"]) == "长枪") CfxAncientTurretPatch.applySpreadTemplate(ref, unit);
            return;
        }

        // Deploy settle guard: hold all volleys while the skill key is still held, while
        // the 拾取 hand-back pose is still playing, and for DEPLOY_GUARD_MS after placing,
        // so the turret never fires at the deploy moment.
        var stNow:String = String(unit["状态"]);
        var poseBusy:Boolean = (stNow == "拾取" || stNow == "攻击模式切换");
        if (ref.waitRelease == true || poseBusy
                || (Number(ref.fireGuardUntilMs) > 0 && getTimer() < Number(ref.fireGuardUntilMs))) {
            ref.fireAccMs = 0;
            CfxAncientTurretPatch.updateSpread(ref, frame);
            if (String(unit["攻击模式"]) == "长枪") CfxAncientTurretPatch.applySpreadTemplate(ref, unit);
            return;
        }

        // active: reload when dry
        if (CfxAncientTurretPatch.loadedRounds(unit, "长枪") <= 0) {
            ref.state = "reloading";
            var rl:Number = ref.turretReloadMs > 0 ? ref.turretReloadMs : (String(ref.ancientMode) == "king" ? 500 : CfxAncientTurretPatch.CHAOS_TURRET_RELOAD_MS);
            ref.reloadUntilFrame = frame + Math.max(1, Math.ceil(rl / CfxAncientTurretPatch.FRAME_MS));
            ref.fireAccMs = 0;
            CfxAncientTurretPatch.notify(ref, "炮塔自动换弹");
            CfxAncientTurretPatch.diag("reload start volleys=" + ref.volleys + " ms=" + rl);
            CfxAncientTurretPatch.updateSpread(ref, frame);
            if (String(unit["攻击模式"]) == "长枪") CfxAncientTurretPatch.applySpreadTemplate(ref, unit);
            return;
        }

        ref.fireAccMs = Number(ref.fireAccMs) + CfxAncientTurretPatch.FRAME_MS;
        var interval:Number = ref.turretFireIntervalMs > 0 ? ref.turretFireIntervalMs : 33.33333;
        var fired:Number = 0;
        while (ref.fireAccMs >= interval && fired < 4) {
            if (CfxAncientTurretPatch.fireOnce(ref, unit) != true) break;
            ref.fireAccMs -= interval;
            fired++;
            if (CfxAncientTurretPatch.loadedRounds(unit, "长枪") <= 0) break;
        }
        if (fired == 0) {
            ref.noTargetTicks = Number(ref.noTargetTicks) + 1;
            if (ref.noTargetTicks == 30) {
                CfxAncientTurretPatch.diag("no target for 30 ticks at " + ref.turretX + "," + ref.anchorZ
                    + " range=" + ref.turretRange);
            }
        } else {
            ref.noTargetTicks = 0;
        }
        if (ref.fireAccMs > interval) ref.fireAccMs = interval;
        CfxAncientTurretPatch.updateSpread(ref, frame);
        if (String(unit["攻击模式"]) == "长枪") CfxAncientTurretPatch.applySpreadTemplate(ref, unit);
    }

    // ------------------------------------------------------------------ spread ramp

    static function updateSpread(ref:Object, frame:Number):Void {
        if (!(ref.spreadDecayPerSec > 0)) {
            ref.curDiffusion = ref.baseDiffusion;
            return;
        }
        var recent:Boolean = (frame - Number(ref.lastShotFrame)) <= 8;
        var maxRamp:Number = Number(ref.rampMaxMs);
        if (recent) {
            ref.rampMs = Number(ref.rampMs) + CfxAncientTurretPatch.FRAME_MS;
            if (ref.rampMs > maxRamp) ref.rampMs = maxRamp;
        } else {
            ref.rampMs = Number(ref.rampMs) - CfxAncientTurretPatch.FRAME_MS;
            if (ref.rampMs < 0) ref.rampMs = 0;
        }
        var d:Number = ref.baseDiffusion - ref.spreadDecayPerSec * (ref.rampMs / 1000);
        if (d < ref.minDiffusion) d = ref.minDiffusion;
        if (d > ref.baseDiffusion) d = ref.baseDiffusion;
        ref.curDiffusion = d;
    }

    // ------------------------------------------------------------------ firing

    static function isTargetable(c:Object):Boolean {
        return c != null && Number(c.hp) > 0 && c._killed !== true;
    }

    static function findTarget(ref:Object, unit:MovieClip):Object {
        var tc:Object = CfxAncientTurretPatch.targetCache();
        if (tc == null || typeof tc.findEnemiesInCircle2D != "function") return null;
        var ax:Number = Number(ref.turretX);
        var az:Number = Number(ref.anchorZ);
        var range:Number = ref.turretRange > 0 ? ref.turretRange : 1000;
        var arr:Array = tc.findEnemiesInCircle2D(unit, 5, ax, az, range, CfxAncientTurretPatch.isTargetable);
        if (arr == null) return null;
        var best:Object = null;
        var bestD:Number = 1e30;
        var n:Number = arr.length;
        for (var i:Number = 0; i < n; i++) {
            var c:Object = arr[i];
            if (c == null || c === unit || c === unit.man) continue;
            if (!(Number(c.hp) > 0) || c._killed === true) continue;
            var dx:Number = Number(c._x) - ax;
            var dz:Number = Number(c["Z轴坐标"]) - az;
            if (!isFinite(dx) || !isFinite(dz)) continue;
            var d:Number = dx * dx + dz * dz;
            if (d < bestD) {
                bestD = d;
                best = c;
            }
        }
        return best;
    }

    static function aimAt(bp:Object, unit:MovieClip, target:Object, ref:Object):Void {
        var shootX:Number = Number(bp.shootX);
        var shootY:Number = Number(bp.shootY);
        var shootZ:Number = Number(bp.shootZ);
        if (!isFinite(shootX)) shootX = Number(unit._x);
        if (!isFinite(shootY)) shootY = Number(unit._y) - 30;
        if (!isFinite(shootZ)) shootZ = Number(unit["Z轴坐标"]);

        var UU:Object = CfxAncientTurretPatch.unitUtil();
        var centerH:Number = 20;
        if (UU != null && typeof UU.calculateCenterOffset == "function") {
            var h:Number = Number(UU.calculateCenterOffset(target));
            if (isFinite(h) && h > 0) centerH = h;
        }
        var airCoef:Number = 1;
        var th:Number = Number(target["身高"]);
        if (isFinite(th) && th > 0) airCoef = th / 175;
        var fh:Number = Number(target["浮空高度"]);
        if (isFinite(fh) && fh != 0) centerH += fh * airCoef;

        var aimX:Number = Number(target._x) - shootX;
        var aimY:Number = Number(target._y) - centerH - shootY;
        if (!isFinite(aimX)) aimX = 0;
        if (!isFinite(aimY)) aimY = 0;

        var speed:Number = Number(bp["子弹速度"]);
        if (!(speed > 0)) speed = 30;
        var speedX:Number = aimX >= 0 ? speed : -speed;
        if (aimX == 0) speedX = (unit["方向"] == "左") ? -speed : speed;
        var speedY:Number = 0;
        if (Math.abs(aimX) >= 0.001) speedY = speedX * aimY / aimX;
        if (speedY > speed || speedY < -speed) {
            speedY = speedY >= 0 ? speed : -speed;
            speedX = Math.abs(aimY) >= 0.001 ? speedY * aimX / aimY : speedX;
        }
        if (!isFinite(speedX) || speedX == 0) speedX = aimX >= 0 ? speed : -speed;
        if (!isFinite(speedY)) speedY = 0;
        bp["速度X"] = speedX;
        bp["速度Y"] = speedY;

        var dz:Number = Number(target["Z轴坐标"]) - shootZ;
        var dyAim:Number = aimY;
        var ratio:Number = 0;
        if (isFinite(dz) && isFinite(dyAim) && Math.abs(dyAim) >= 1 && isFinite(shootZ) && isFinite(shootY)) {
            ratio = dz / dyAim;
            bp["ZY比例"] = ratio;
            bp["Z偏移"] = shootZ - ratio * shootY;
        } else {
            bp["ZY比例"] = 0;
            bp["Z偏移"] = shootZ;
        }
        // BulletFactory only derives _rotation from atan2 when ZY比例 is truthy; keep it
        // non-zero (and Z still frozen at shootZ) so accelerating shells point at the target.
        if (!isFinite(bp["ZY比例"]) || bp["ZY比例"] == 0) {
            bp["ZY比例"] = 0.000001;
            bp["Z偏移"] = shootZ - bp["ZY比例"] * shootY;
        }

        var deg:Number = Math.atan2(speedY, speedX) * 180 / Math.PI;
        deg = (deg + 360) % 360;
        bp.fixedRotation = deg;
        bp["角度偏移"] = speedX < 0 ? 180 : 0;
    }

    static function fireOnce(ref:Object, unit:MovieClip):Boolean {
        if (typeof _root["子弹区域shoot传递"] != "function") return false;
        var target:Object = CfxAncientTurretPatch.findTarget(ref, unit);
        if (target == null) return false;
        var weaponAttr:Object = unit["长枪属性"];
        if (weaponAttr == null) {
            var wdata:Object = unit["长枪数据"];
            if (wdata != null) weaponAttr = wdata.data;
        }
        if (weaponAttr == null) return false;
        var SC:Object = CfxAncientTurretPatch.shootInitCore();
        var FC:Object = CfxAncientTurretPatch.fireCore();
        if (SC == null || FC == null) return false;

        var bp:Object = SC.generateBulletProps(unit, "长枪", weaponAttr, {}, unit.man, "子弹属性", null);
        if (bp == null) return false;
        if (unit.__titaniumType61 != null && typeof unit.__titaniumType61.projectShot == "function") {
            bp = unit.__titaniumType61.projectShot(unit, "长枪", ref.item, bp);
        }

        var bulletType:String = weaponAttr.bullet != null ? String(weaponAttr.bullet) : String(bp["子弹种类"]);
        bp["子弹种类"] = bulletType;
        if (weaponAttr.bulletrename != undefined) bp["子弹重命名"] = String(weaponAttr.bulletrename);
        var split:Number = Number(weaponAttr.split);
        if (!(split >= 1)) split = 1;
        bp["霰弹值"] = split;
        bp.ammoCost = 0;
        delete bp["每帧补弹数"];
        bp["发射间隔毫秒"] = Math.round(ref.turretFireIntervalMs);
        if (bulletType.indexOf("联弹") >= 0) {
            // Vertical chain: fill split-1 units per frame (same rate as the hand-held gun).
            var pf:Number = Math.ceil(ref.turretFireIntervalMs / CfxAncientTurretPatch.FRAME_MS);
            if (!(pf >= 1)) pf = 1;
            bp["发射计划帧数"] = pf;
        } else {
            delete bp["发射计划帧数"];
        }
        var diff:Number = Number(ref.curDiffusion);
        if (!isFinite(diff) || diff < 0) diff = Number(ref.baseDiffusion);
        bp["子弹散射度"] = diff;
        bp["站立子弹散射度"] = diff;
        bp["武器扩散倍率"] = 1;
        bp["声音"] = weaponAttr.sound != undefined ? weaponAttr.sound : "";
        bp["发射效果"] = weaponAttr.muzzle != undefined ? weaponAttr.muzzle : "";
        bp["击中地图效果"] = weaponAttr.bullethit != undefined ? weaponAttr.bullethit : "";

        // Muzzle of the dropped turret entity (marker child 枪口位置).
        var art:MovieClip = ref.art;
        // Face the target: mirror around the art's visible centre, keeping the deployed
        // world scale (artScale ≈ 27.7%). Writing ±100 here stretched the gun 3.6x wide on
        // the first shot, slid it off its fx and threw the muzzle marker far off-screen, so
        // new volleys seemed to fly back at whatever target the turret picked next.
        if (art != null && art._parent === _root["gameworld"]) {
            var faceDir:Number = (Number(target._x) >= Number(ref.fxGroundX)) ? 1 : -1;
            if (ref.artFace != faceDir) {
                var faceSc:Number = (ref.artScale != null && isFinite(Number(ref.artScale)) && Number(ref.artScale) > 0)
                    ? Number(ref.artScale) : 27.7;
                if (faceSc > 60) faceSc = 60;
                var bbF:Object = ref.artBounds;
                if (bbF == null) bbF = CfxAncientTurretPatch.resolveArtBounds(ref);
                var cxF:Number = 0;
                if (bbF != null) cxF = (Number(bbF.xMin) + Number(bbF.xMax)) * 0.5;
                if (!isFinite(cxF)) cxF = 0;
                ref.artFace = faceDir;
                art._xscale = faceDir * faceSc;
                art._x = Number(ref.fxGroundX) - faceDir * (faceSc / 100) * cxF;
            }
        }
        var muzzle:MovieClip = art != null ? art["枪口位置"] : null;
        if (muzzle != null && !isNaN(muzzle._x)) {
            FC.updateMuzzlePosition(unit, muzzle, bp);
        } else {
            bp.shootX = Number(ref.turretX) + ref.turretDir * 140;
            bp.shootY = Number(ref.turretY) - 40;
            bp.shootZ = Number(ref.anchorZ);
        }
        CfxAncientTurretPatch.aimAt(bp, unit, target, null);

        // Dispatch WITHOUT relying on the receipt object (the Salvo observer historically
        // dropped the second argument); one volley always costs exactly one magazine round.
        // Capture the launched bullet clip so a recall can cancel it mid-flight (联弹 chains
        // keep growing extra unit bodies for several frames after launch).
        // Mark the volley as the turret's own so the shot shield lets it through; hero
        // fire in the same window is dropped by the shield.
        bp["__cfxAncientTurretShot"] = true;
        var shotBullet:Object = null;
        try {
            shotBullet = _root["子弹区域shoot传递"](bp);
        } catch (e:Error) {
            delete bp["__cfxAncientTurretShot"];
            return false;
        }
        delete bp["__cfxAncientTurretShot"];
        if (shotBullet != null) {
            CfxAncientTurretPatch.trackShot(ref, shotBullet);
            if (String(ref.ancientMode) == "chaos"
                    || (weaponAttr.dressup != undefined && String(weaponAttr.dressup) == "枪-长枪-混沌使者")) {
                CfxAncientTurretPatch.chaosFirePulse();
            }
        }
        var ammo:Object = CfxAncientTurretPatch.ammoRuntime();
        if (ammo != null) {
            ammo.consume(unit, "长枪", ref.item);
        } else {
            var itemObj:Object = unit["长枪"];
            if (itemObj != null && itemObj.value != null) {
                itemObj.value.shot = Number(itemObj.value.shot || 0) + 1;
            }
        }
        ref.lastShotFrame = CfxAncientTurretPatch.currentFrame();
        ref.volleys = Number(ref.volleys) + 1;
        if (ref.volleys == 1 || (ref.volleys % 16) == 0) {
            CfxAncientTurretPatch.diag("volley " + ref.volleys + " target=" + target._name
                + " at " + target._x + "," + target._y + " t=" + ref.turretX + "," + ref.turretY
                + " shoot=" + bp.shootX + "," + bp.shootY + "," + bp.shootZ
                + " v=" + bp["速度X"] + "," + bp["速度Y"] + " roundsLeft=" + CfxAncientTurretPatch.loadedRounds(unit, "长枪"));
        }
        return true;
    }

    // ------------------------------------------------------------------ ammo

    static function loadedRounds(unit:MovieClip, slot:String):Number {
        var ammo:Object = CfxAncientTurretPatch.ammoRuntime();
        var cap:Number = 0;
        if (ammo != null) cap = Number(ammo.capacity(unit, slot));
        else cap = Number(unit[slot + "弹匣容量"]);
        if (!(cap > 0)) return 0;
        var item:Object = unit[slot];
        if (item == null || item.value == null) return 0;
        var value:Object = item.value;
        if (value.ammoState != null && ammo != null) return Number(ammo.normal(value, cap));
        var shot:Number = Number(value.shot);
        if (!isFinite(shot)) shot = 0;
        var left:Number = cap - shot;
        return left > 0 ? left : 0;
    }

    static function clipName(unit:MovieClip):String {
        var attr:Object = unit["长枪属性"];
        if (attr != null && attr.clipname != undefined) return String(attr.clipname);
        return "";
    }

    static function reloadWeapon(unit:MovieClip, ref:Object):Boolean {
        var rr:Object = CfxAncientTurretPatch.reloader();
        if (rr == null || typeof rr.commitMagazine != "function") return false;
        var attr:Object = unit["长枪属性"];
        var clip:String = "";
        if (attr != null && attr.clipname != undefined) clip = String(attr.clipname);
        if (clip == "") return false;
        return rr.commitMagazine(unit, "长枪", clip) ? true : false;
    }

    // ================================================================== weapon skills
    // 法外狂徒:
    //   爆炸客   -- killing an enemy with 法外狂徒 triggers an explosion around the victim
    //               dealing 1000 冲 damage to nearby enemies.
    //   战意激昂 -- every 6 consecutive hits on the same enemy add one 2000 热 damage hit.
    // 超级跟班:
    //   雷电陷阱 -- killing an enemy with 超级跟班 drops a lightning trap that deals 500 电
    //               damage per second for 5 s to every enemy within 100 px.
    //   冲击弹梭 -- a critical hit adds one 500 电 damage hit.
    //
    // All extra hits are settled through BulletFactory.createSettlementBullet +
    // BulletQueueProcessor.injectHit on the frame after the triggering event (injectHit reuses
    // a shared DamageResult singleton, so it must not run inside settleHit's call stack).

    static function ensureSkillSystem():Void {
        if (CfxAncientTurretPatch._skillScope == null) CfxAncientTurretPatch._skillScope = {};
        if (CfxAncientTurretPatch._skillQueue == null) CfxAncientTurretPatch._skillQueue = [];
        if (CfxAncientTurretPatch._skillTraps == null) CfxAncientTurretPatch._skillTraps = [];
        if (CfxAncientTurretPatch._skillFx == null) CfxAncientTurretPatch._skillFx = [];
        CfxAncientTurretPatch.ensureHeroSkillHooks();
        CfxAncientTurretPatch.ensureEnemyUnitHooks();
    }

    static function findHeroLive():MovieClip {
        var hero:MovieClip = null;
        var tcm:Object = CfxAncientTurretPatch.targetCache();
        if (tcm != null && typeof tcm["findHero"] == "function") {
            try { hero = tcm["findHero"](); } catch (e0:Error) { hero = null; }
        }
        if (hero == null) {
            var gw:Object = _root["gameworld"];
            var nm:String = CfxAncientTurretPatch.heroName();
            if (gw != null && nm != "") {
                try { hero = gw[nm]; } catch (e1:Error) { hero = null; }
            }
        }
        return hero;
    }

    static function ensureHeroSkillHooks():Void {
        var hero:MovieClip = CfxAncientTurretPatch.findHeroLive();
        if (hero == null) return;
        var disp:Object = null;
        try { disp = hero["dispatcher"]; } catch (e0:Error) { disp = null; }
        if (disp == null) return;
        if (disp === CfxAncientTurretPatch._skillHeroDisp) return;
        var old:Object = CfxAncientTurretPatch._skillHeroDisp;
        if (old != null) {
            try { old["unsubscribe"]("processShot", CfxAncientTurretPatch.onHeroShot, CfxAncientTurretPatch._skillScope); } catch (e1:Error) {}
            try { old["unsubscribe"]("enemyKilled", CfxAncientTurretPatch.onHeroKilled, CfxAncientTurretPatch._skillScope); } catch (e2:Error) {}
        }
        try {
            disp["subscribe"]("processShot", CfxAncientTurretPatch.onHeroShot, CfxAncientTurretPatch._skillScope);
            disp["subscribe"]("enemyKilled", CfxAncientTurretPatch.onHeroKilled, CfxAncientTurretPatch._skillScope);
            CfxAncientTurretPatch._skillHeroDisp = disp;
            CfxAncientTurretPatch._skillStreakTarget = null;
            CfxAncientTurretPatch._skillStreakCount = 0;
            if (CfxAncientTurretPatch._skillHookLogged != true) {
                CfxAncientTurretPatch._skillHookLogged = true;
                CfxAncientTurretPatch.diag("skills hooked hero=" + hero._name);
            }
        } catch (e3:Error) {}
    }

    static function ensureEnemyUnitHooks():Void {
        var tcm:Object = CfxAncientTurretPatch.targetCache();
        if (tcm == null) return;
        if (CfxAncientTurretPatch._skillAddHook != true) {
            var addFn:Object = tcm["addUnit"];
            if (typeof addFn == "function" && addFn["__cfxSkillAddHook"] !== true) {
                var origAdd:Function = Function(addFn);
                var wrapAdd:Function = function(unit:Object):Void {
                    origAdd.call(this, unit);
                    CfxAncientTurretPatch.subscribeUnitHit(unit);
                };
                wrapAdd["__cfxSkillAddHook"] = true;
                tcm["addUnit"] = wrapAdd;
                CfxAncientTurretPatch._skillAddHook = true;
            }
        }
        if (CfxAncientTurretPatch._skillRemoveHook != true) {
            var remFn:Object = tcm["removeUnit"];
            if (typeof remFn == "function" && remFn["__cfxSkillRemoveHook"] !== true) {
                var origRem:Function = Function(remFn);
                var wrapRem:Function = function(unit:Object):Void {
                    origRem.call(this, unit);
                    CfxAncientTurretPatch.unsubscribeUnitHit(unit);
                };
                wrapRem["__cfxSkillRemoveHook"] = true;
                tcm["removeUnit"] = wrapRem;
                CfxAncientTurretPatch._skillRemoveHook = true;
            }
        }
    }

    static function subscribeUnitHit(unit:Object):Void {
        if (unit == null) return;
        var disp:Object = null;
        try { disp = unit["dispatcher"]; } catch (e0:Error) { disp = null; }
        if (disp == null) return;
        var old:Object = null;
        try { old = unit["__cfxSkillHitDisp"]; } catch (e1:Error) { old = null; }
        if (old === disp) return;
        if (old != null) {
            try { old["unsubscribe"]("hit", CfxAncientTurretPatch.onEnemyHit, CfxAncientTurretPatch._skillScope); } catch (e2:Error) {}
        }
        try {
            disp["subscribe"]("hit", CfxAncientTurretPatch.onEnemyHit, CfxAncientTurretPatch._skillScope);
            unit["__cfxSkillHitDisp"] = disp;
        } catch (e3:Error) {}
    }

    static function unsubscribeUnitHit(unit:Object):Void {
        if (unit == null) return;
        var old:Object = null;
        try { old = unit["__cfxSkillHitDisp"]; } catch (e0:Error) { old = null; }
        if (old != null) {
            try { old["unsubscribe"]("hit", CfxAncientTurretPatch.onEnemyHit, CfxAncientTurretPatch._skillScope); } catch (e1:Error) {}
        }
        try { unit["__cfxSkillHitDisp"] = null; } catch (e2:Error) {}
    }

    static function sweepEnemySubscriptions():Void {
        var tcm:Object = CfxAncientTurretPatch.targetCache();
        if (tcm == null) return;
        var hero:MovieClip = CfxAncientTurretPatch.findHeroLive();
        if (hero == null) return;
        if (typeof tcm["findEnemiesInRadius"] != "function") return;
        var arr:Array = null;
        try { arr = tcm["findEnemiesInRadius"](hero, 30, 5000); } catch (e0:Error) { arr = null; }
        if (arr == null) return;
        for (var i:Number = 0; i < arr.length; i++) {
            CfxAncientTurretPatch.subscribeUnitHit(arr[i]);
        }
    }

    // ------------------------------------------------------------------ 混沌使者 fire loop

    /** Carrier movie for the continuous firing loop (loaded once at boot, two relative
     *  paths like the SBC charge sound because the loader sits in scripts/). */
    static function chaosLib():Object {
        var list:Object = _root.__cfxChaosLibs;
        if (list != null) return list;
        list = [];
        _root.__cfxChaosLibs = list;
        var host:MovieClip = _root;
        var i:Number = 0;
        for (i = 0; i < CfxAncientTurretPatch.CHAOS_LIBS.length; i++) {
            var m:MovieClip = host.createEmptyMovieClip("__cfxChaosLib" + i, host.getNextHighestDepth());
            m.loadMovie(String(CfxAncientTurretPatch.CHAOS_LIBS[i]));
            list.push(m);
        }
        return list;
    }

    /** True when the weapon object is 混沌使者 (hand-held or turret). */
    static function isChaosWeapon(w:Object):Boolean {
        if (w == null) return false;
        var nm:String = "";
        var dr:String = "";
        try {
            if (w["name"] != undefined) nm = String(w["name"]);
        } catch (e0:Error) {}
        try {
            var v:Object = w["value"];
            if (v != null && v["dressup"] != undefined) dr = String(v["dressup"]);
        } catch (e1:Error) {}
        return nm == CfxAncientTurretPatch.CHAOS || dr == "枪-长枪-混沌使者";
    }

    static function chaosLoopOn():Boolean {
        var list:Object = _root.__cfxChaosLibs;
        if (list == null) list = CfxAncientTurretPatch.chaosLib();
        var vol:Number = CfxAncientTurretPatch.chaosVolume();
        var i:Number = 0;
        for (i = 0; i < list.length; i++) {
            var mv:Object = list[i];
            if (mv != null && typeof mv.cfxChaosStart == "function") {
                if (CfxAncientTurretPatch.chaosLoopLive != true) mv.cfxChaosStart(vol * CfxAncientTurretPatch.CHAOS_FIRE_VOL);
                CfxAncientTurretPatch.chaosLoopLive = true;
                return true;
            }
        }
        return false;
    }

    /** Global SFX volume (0-100); falls back to full volume when the manager is absent. */
    static function chaosVolume():Number {
        var m:Object = _root.soundEffectManager;
        if (m != null && typeof m.getGlobalVolume == "function") {
            var v:Number = Number(m.getGlobalVolume());
            if (!isNaN(v)) return v;
        }
        return 100;
    }

    /** Stops the loop. fadeMs > 0 fades it out over that time (used when a burst ends so
     *  the rotor stop sample overlaps the tail of the loop); fadeMs <= 0 cuts immediately. */
    static function chaosLoopOff(fadeMs:Number):Void {
        if (CfxAncientTurretPatch.chaosLoopLive != true) return;
        CfxAncientTurretPatch.chaosLoopLive = false;
        var list:Object = _root.__cfxChaosLibs;
        if (list == null) return;
        var i:Number = 0;
        for (i = 0; i < list.length; i++) {
            var mv:Object = list[i];
            if (mv == null) continue;
            if (fadeMs > 0 && typeof mv.cfxChaosFadeOut == "function") {
                mv.cfxChaosFadeOut(fadeMs);
            } else if (typeof mv.cfxChaosStop == "function") {
                mv.cfxChaosStop();
            }
        }
    }

    /** Every 混沌使者 shot calls this: start the loop if it is not running yet (never
     *  restart it while live, so rapid fire stays seamless) and stamp the shot time. */
    static function chaosFirePulse():Void {
        if (_root["暂停"] == true) return;
        CfxAncientTurretPatch.chaosLastShotMs = getTimer();
        CfxAncientTurretPatch.chaosBurst = true;
        if (CfxAncientTurretPatch.chaosLoopLive == true) return;
        if (CfxAncientTurretPatch.chaosLoopOn()) return;
        CfxAncientTurretPatch.playSnd(CfxAncientTurretPatch.SND_CHAOS_WIRE);
    }

    /** Per-frame watchdog: cut the loop the moment the trigger has been quiet longer than
     *  one shot interval (plus margin), or while the game is paused. A burst that ends on
     *  its own plays the rotor spin-down stop sample once; pause / mute cut silently. */
    static function chaosFireTick():Void {
        var now:Number = getTimer();
        var paused:Boolean = (_root["暂停"] == true);
        var quiet:Boolean = (now - Number(CfxAncientTurretPatch.chaosLastShotMs)) > CfxAncientTurretPatch.CHAOS_FIRE_HOLD_MS;
        if (CfxAncientTurretPatch.chaosLoopLive == true) {
            if (paused || CfxAncientTurretPatch.chaosVolume() <= 0) {
                CfxAncientTurretPatch.chaosLoopOff(0);
                CfxAncientTurretPatch.chaosBurst = false;
                return;
            }
            if (quiet) {
                CfxAncientTurretPatch.chaosBurst = false;
                CfxAncientTurretPatch.playSnd(CfxAncientTurretPatch.SND_CHAOS_STOP, "武器");
                CfxAncientTurretPatch.chaosLoopOff(CfxAncientTurretPatch.CHAOS_FIRE_FADE_MS);
            }
            return;
        }
        // Fallback path (carrier movie unavailable): seal the burst once it goes quiet.
        if (CfxAncientTurretPatch.chaosBurst == true && (paused || quiet)) {
            CfxAncientTurretPatch.chaosBurst = false;
            if (!paused && CfxAncientTurretPatch.chaosVolume() > 0) {
                CfxAncientTurretPatch.playSnd(CfxAncientTurretPatch.SND_CHAOS_STOP, "武器");
            }
        }
    }

    /** Item identity check; accepts the item object passed to processShot. */
    static function weaponSkillKind(w:Object):String {
        if (w == null) return "";
        var nm:String = "";
        var dr:String = "";
        try {
            if (w["name"] != undefined) nm = String(w["name"]);
        } catch (e0:Error) {}
        try {
            var v:Object = w["value"];
            if (v != null && v["dressup"] != undefined) dr = String(v["dressup"]);
        } catch (e1:Error) {}
        if (nm == CfxAncientTurretPatch.SKILL_OUTLAW_NAME || dr == CfxAncientTurretPatch.SKILL_OUTLAW_DRESS) return "outlaw";
        if (nm == CfxAncientTurretPatch.SKILL_SIDEKICK_NAME || dr == CfxAncientTurretPatch.SKILL_SIDEKICK_DRESS) return "sidekick";
        return "";
    }

    /** Marks the bullet template of a hero shot so the hit/kill hooks can attribute it. */
    static function onHeroShot(owner:MovieClip, weaponType:String, muzzle:Object, props:Object, firedWeapon:Object):Void {
        var chaosShot:Boolean = CfxAncientTurretPatch.isChaosWeapon(firedWeapon);
        if (chaosShot) CfxAncientTurretPatch.chaosFirePulse();
        if (props == null) return;
        var kind:String = "";
        if (firedWeapon != null) kind = CfxAncientTurretPatch.weaponSkillKind(firedWeapon);
        delete props["__cfxOutlaw"];
        delete props["__cfxSidekick"];
        if (chaosShot) return;
        if (kind == "") return;
        if (kind == "outlaw") {
            props["__cfxOutlaw"] = true;
        } else {
            props["__cfxSidekick"] = true;
        }
        // remember the firing shooter for both markers (hero name is the same on the bullet)
    }

    static function isActualHitResult(res:Object):Boolean {
        if (res == null) return false;
        var C:Object = CfxAncientTurretPatch._skillDmgClass;
        if (C == null) {
            C = CfxAncientTurretPatch.pkg("org.flashNight.arki.component.Damage.DamageResult");
            CfxAncientTurretPatch._skillDmgClass = C;
        }
        if (C != null && typeof C["hasActualHit"] == "function") {
            try { return C["hasActualHit"](res) == true; } catch (e0:Error) {}
        }
        if (res["dodgeStatus"] == "MISS" || res["dodgeStatus"] == "躲闪") return false;
        return true;
    }

    static function isCritResult(res:Object):Boolean {
        if (res == null) return false;
        var f:Number = Number(res["_efFlags"]);
        if (!isFinite(f)) return false;
        return (f & CfxAncientTurretPatch.SKILL_EF_CRIT) != 0;
    }

    /** Target-side "hit" listener, subscribed on every unit dispatcher. */
    static function onEnemyHit(hitTarget:MovieClip, shooter:MovieClip, bullet:Object, collisionResult:Object, damageResult:Object):Void {
        if (bullet == null || hitTarget == null || shooter == null) return;
        if (bullet["__cfxSkillBonus"] === true) return;
        var isOutlaw:Boolean = bullet["__cfxOutlaw"] === true;
        var isSidekick:Boolean = bullet["__cfxSidekick"] === true;
        if (!isOutlaw && !isSidekick) return;
        var heroNm:String = CfxAncientTurretPatch.heroName();
        if (heroNm == "" || String(shooter._name) != heroNm) return;
        if (!CfxAncientTurretPatch.isActualHitResult(damageResult)) return;

        if (isSidekick) {
            if (CfxAncientTurretPatch.isCritResult(damageResult)) {
                CfxAncientTurretPatch.queueDamage(shooter, hitTarget,
                    CfxAncientTurretPatch.SKILL_CRIT_POWER, "魔法", "电");
            }
        }
        if (isOutlaw) {
            if (CfxAncientTurretPatch._skillStreakTarget === hitTarget) {
                CfxAncientTurretPatch._skillStreakCount = Number(CfxAncientTurretPatch._skillStreakCount) + 1;
            } else {
                CfxAncientTurretPatch._skillStreakTarget = hitTarget;
                CfxAncientTurretPatch._skillStreakCount = 1;
            }
            if (CfxAncientTurretPatch._skillStreakCount >= CfxAncientTurretPatch.SKILL_STREAK_HITS) {
                CfxAncientTurretPatch._skillStreakCount = 0;
                CfxAncientTurretPatch._skillStreakTarget = null;
                CfxAncientTurretPatch.queueDamage(shooter, hitTarget,
                    CfxAncientTurretPatch.SKILL_STREAK_POWER, "魔法", "热");
            }
        }
    }

    /** Hero-side "enemyKilled" listener. Args are (killedTarget, bullet). */
    static function onHeroKilled(hitTarget:MovieClip, bullet:Object):Void {
        if (hitTarget == null || bullet == null) return;
        if (bullet["__cfxSkillBonus"] === true) return;
        var isOutlaw:Boolean = bullet["__cfxOutlaw"] === true;
        var isSidekick:Boolean = bullet["__cfxSidekick"] === true;
        if (!isOutlaw && !isSidekick) return;
        var x:Number = Number(hitTarget._x);
        var y:Number = Number(hitTarget._y);
        if (!isFinite(x) || !isFinite(y)) return;
        // 命中的 2D 判定面用 (x, Z轴坐标)，与目标缓存的网格坐标一致；_y 只用于表现定位。
        var z:Number = Number(hitTarget["Z轴坐标"]);
        if (!isFinite(z)) z = y;
        var shooter:MovieClip = CfxAncientTurretPatch.findHeroLive();
        if (shooter == null) return;
        if (isOutlaw) CfxAncientTurretPatch.queueEffect("blast", shooter, x, y, z);
        if (isSidekick) CfxAncientTurretPatch.queueEffect("trap", shooter, x, y, z);
    }

    static function queueDamage(shooter:MovieClip, target:MovieClip, power:Number, dtype:String, attr:String):Void {
        var q:Array = CfxAncientTurretPatch._skillQueue;
        if (q == null) { q = []; CfxAncientTurretPatch._skillQueue = q; }
        if (q.length >= 128) return;
        var e:Object = {};
        e["k"] = "dmg";
        e["s"] = shooter;
        e["t"] = target;
        e["pw"] = power;
        e["ty"] = dtype;
        e["at"] = attr;
        q.push(e);
    }

    static function queueEffect(kind:String, shooter:MovieClip, x:Number, y:Number, z:Number):Void {
        var q:Array = CfxAncientTurretPatch._skillQueue;
        if (q == null) { q = []; CfxAncientTurretPatch._skillQueue = q; }
        if (q.length >= 128) return;
        var e:Object = {};
        e["k"] = kind;
        e["s"] = shooter;
        e["x"] = x;
        e["y"] = y;
        e["z"] = z;
        q.push(e);
    }

    static function pumpSkillQueue():Void {
        var q:Array = CfxAncientTurretPatch._skillQueue;
        if (q == null || q.length == 0) return;
        if (_root["暂停"] == true) return;
        CfxAncientTurretPatch._skillQueue = [];
        for (var i:Number = 0; i < q.length; i++) {
            var e:Object = q[i];
            if (e == null) continue;
            var kind:String = String(e["k"]);
            if (kind == "dmg") {
                CfxAncientTurretPatch.applyHit(e["s"], e["t"], Number(e["pw"]), String(e["ty"]), String(e["at"]));
            } else if (kind == "blast") {
                CfxAncientTurretPatch.doBlast(e["s"], Number(e["x"]), Number(e["y"]), Number(e["z"]));
            } else if (kind == "trap") {
                CfxAncientTurretPatch.doSpawnTrap(e["s"], Number(e["x"]), Number(e["y"]), Number(e["z"]));
            }
        }
    }

    /** One fixed elemental hit through the engine's own direct-hit settlement path. */
    static function applyHit(shooter:MovieClip, target:MovieClip, power:Number, dtype:String, attr:String):Boolean {
        if (shooter == null || target == null) return false;
        if (shooter._parent == undefined) return false;
        if (target._parent == undefined) return false;
        if (!(Number(target["hp"]) > 0)) return false;
        var F:Object = CfxAncientTurretPatch._skillFactoryClass;
        if (F == null) {
            F = CfxAncientTurretPatch.pkg("org.flashNight.arki.bullet.Factory.BulletFactory");
            CfxAncientTurretPatch._skillFactoryClass = F;
        }
        var P:Object = CfxAncientTurretPatch._skillBqpClass;
        if (P == null) {
            P = CfxAncientTurretPatch.pkg("org.flashNight.arki.bullet.BulletComponent.Queue.BulletQueueProcessor");
            CfxAncientTurretPatch._skillBqpClass = P;
        }
        if (F == null || P == null) return false;
        if (typeof F["createSettlementBullet"] != "function" || typeof P["injectHit"] != "function") return false;

        var x:Number = Number(target._x);
        var y:Number = Number(target._y);
        var z:Number = Number(target["Z轴坐标"]);
        if (!isFinite(z)) z = y;
        var props:Object = {};
        props["子弹种类"] = "普通子弹";
        props["霰弹值"] = 1;
        props["最小霰弹值"] = 1;
        props["声音"] = "";
        props["子弹散射度"] = 0;
        props["子弹速度"] = 0;
        props["发射效果"] = "";
        props["击中地图效果"] = "";
        props["击中后子弹的效果"] = "";
        props["发射者"] = shooter._name;
        props["shootX"] = x;
        props["shootY"] = y;
        props["shootZ"] = z;
        props["子弹威力"] = power;
        props["固伤"] = 0;
        props["百分比伤害"] = 0;
        props["伤害类型"] = dtype;
        props["魔法伤害属性"] = attr;
        props["命中率"] = 1000000;
        props["击倒率"] = 0;
        props["水平击退速度"] = 0;
        props["垂直击退速度"] = 0;
        props["Z轴攻击范围"] = 0;
        props["暴击"] = 0;
        props["吸血"] = 0;
        props["斩杀"] = 0;
        props["击溃"] = 0;
        props["毒"] = 0;
        props["lockShooterAttributes"] = true;
        props["__cfxSkillBonus"] = true;
        try {
            var s:Object = F["createSettlementBullet"](props, shooter);
            if (s == null) return false;
            s["__cfxSkillBonus"] = true;
            P["injectHit"](s, shooter, target, x, y, 1, false);
            return true;
        } catch (e0:Error) {
            return false;
        }
    }

    /** Living enemies within a 2D radius of (x, z) in the target-cache grid frame. */
    static function enemiesNear(x:Number, y:Number, radius:Number):Array {
        var out:Array = [];
        var hero:MovieClip = CfxAncientTurretPatch.findHeroLive();
        if (hero == null) return out;
        var tcm:Object = CfxAncientTurretPatch.targetCache();
        if (tcm == null) return out;
        // 官方 2D 圆形查询与炮塔索敌同源（网格坐标为单位中心 X / Z轴坐标）；手写遍历
        // 缓存数组容易与网格坐标面不一致而查空。结果槽复用，这里立即拷进 out。
        if (typeof tcm["findEnemiesInCircle2D"] == "function") {
            var found:Array = null;
            try { found = tcm["findEnemiesInCircle2D"](hero, 1, x, y, radius, CfxAncientTurretPatch.isTargetable); }
            catch (eQuery:Error) { found = null; }
            if (found != null) {
                for (var k:Number = 0; k < found.length; k++) {
                    var v:MovieClip = found[k];
                    if (v == null || v === hero) continue;
                    if (v._parent == undefined) continue;
                    if (v["是否为敌人"] !== true) continue;
                    if (!(Number(v["hp"]) > 0)) continue;
                    out.push(v);
                }
                return out;
            }
        }
        if (typeof tcm["acquireEnemyCache"] != "function") return out;
        var cache:Object = null;
        try { cache = tcm["acquireEnemyCache"](hero, 1); } catch (e0:Error) { cache = null; }
        if (cache == null) return out;
        var arr:Array = cache["data"];
        if (arr == null) return out;
        var r2:Number = radius * radius;
        for (var i:Number = 0; i < arr.length; i++) {
            var u:MovieClip = arr[i];
            if (u == null) continue;
            if (u._parent == undefined) continue;
            if (u["是否为敌人"] !== true) continue;
            if (!(Number(u["hp"]) > 0)) continue;
            var dx:Number = Number(u._x) - x;
            var dy:Number = Number(u._y) - y;
            if (dx * dx + dy * dy <= r2) out.push(u);
        }
        return out;
    }

    static function doBlast(shooter:MovieClip, x:Number, y:Number, z:Number):Void {
        CfxAncientTurretPatch.spawnExplosionFx(x, y);
        // Keeps the original full-level sample under its own name: ExplosionHuge01.wav is now
        // mastered down for the SBC cannon's own shell, which must not drag this skill blast
        // down with it.
        CfxAncientTurretPatch.playSnd("ExplosionHuge01_turret.wav", "武器");
        var qz:Number = Number(z);
        if (!isFinite(qz)) qz = y;
        var targets:Array = CfxAncientTurretPatch.enemiesNear(x, qz, CfxAncientTurretPatch.SKILL_BLAST_RADIUS);
        for (var i:Number = 0; i < targets.length; i++) {
            CfxAncientTurretPatch.applyHit(shooter, targets[i],
                CfxAncientTurretPatch.SKILL_BLAST_POWER, "魔法", "冲");
        }
    }

    static function doSpawnTrap(shooter:MovieClip, x:Number, y:Number, z:Number):Void {
        var traps:Array = CfxAncientTurretPatch._skillTraps;
        if (traps == null) { traps = []; CfxAncientTurretPatch._skillTraps = traps; }
        var gw:MovieClip = _root["gameworld"];
        if (gw == null) return;
        CfxAncientTurretPatch._skillTrapSeq = Number(CfxAncientTurretPatch._skillTrapSeq) + 1;
        var mc:MovieClip = null;
        try {
            mc = gw.createEmptyMovieClip("__cfxTrap" + CfxAncientTurretPatch._skillTrapSeq, gw.getNextHighestDepth());
        } catch (e0:Error) { mc = null; }
        if (mc != null) {
            mc._x = x;
            mc._y = y;
            CfxAncientTurretPatch.drawTrapVisual(mc, 0);
        }
        var tr:Object = {};
        tr["x"] = x;
        tr["y"] = y;
        tr["z"] = isFinite(Number(z)) ? Number(z) : y;
        tr["s"] = shooter;
        tr["mc"] = mc;
        tr["world"] = gw;
        tr["elapsed"] = 0;
        tr["nextTick"] = 0;
        tr["ticks"] = 0;
        traps.push(tr);
        if (traps.length > 24) traps.splice(0, traps.length - 24);
        CfxAncientTurretPatch.playSnd(CfxAncientTurretPatch.SKILL_TRAP_SOUND, "特效");
    }

    static function trapTick(tr:Object, now:Number):Void {
        var shooter:MovieClip = tr["s"];
        if (shooter == null) shooter = CfxAncientTurretPatch.findHeroLive();
        if (shooter == null) return;
        tr["ticks"] = Number(tr["ticks"]) + 1;
        var tx:Number = Number(tr["x"]);
        var ty:Number = Number(tr["y"]);
        var tz:Number = Number(tr["z"]);
        if (!isFinite(tz)) tz = ty;
        var targets:Array = CfxAncientTurretPatch.enemiesNear(tx, tz, CfxAncientTurretPatch.SKILL_TRAP_RADIUS);
        if (targets.length == 0) return;
        CfxAncientTurretPatch.playSnd("触电.wav", "武器");
        for (var i:Number = 0; i < targets.length; i++) {
            var e:MovieClip = targets[i];
            CfxAncientTurretPatch.spawnBoltFx(tx, ty - 18, Number(e._x), Number(e._y), now);
            CfxAncientTurretPatch.applyHit(shooter, e,
                CfxAncientTurretPatch.SKILL_TRAP_TICK_POWER, "魔法", "电");
        }
    }

    static function tickTraps(dt:Number, now:Number, paused:Boolean):Void {
        var traps:Array = CfxAncientTurretPatch._skillTraps;
        if (traps == null || traps.length == 0) return;
        var gw:MovieClip = _root["gameworld"];
        for (var i:Number = traps.length - 1; i >= 0; i--) {
            var tr:Object = traps[i];
            if (tr == null) { traps.splice(i, 1); continue; }
            var mc:MovieClip = tr["mc"];
            if (tr["world"] !== gw || (mc != null && mc._parent == undefined)) {
                if (mc != null && mc._parent != undefined) {
                    try { mc.removeMovieClip(); } catch (eA:Error) {}
                }
                traps.splice(i, 1);
                continue;
            }
            if (!paused) tr["elapsed"] = Number(tr["elapsed"]) + dt;
            var el:Number = Number(tr["elapsed"]);
            if (el >= CfxAncientTurretPatch.SKILL_TRAP_DURATION_MS) {
                if (mc != null) { try { mc.removeMovieClip(); } catch (eB:Error) {} }
                traps.splice(i, 1);
                continue;
            }
            while (Number(tr["nextTick"]) < CfxAncientTurretPatch.SKILL_TRAP_DURATION_MS
                    && el >= Number(tr["nextTick"])) {
                tr["nextTick"] = Number(tr["nextTick"]) + CfxAncientTurretPatch.SKILL_TRAP_INTERVAL_MS;
                if (!paused) CfxAncientTurretPatch.trapTick(tr, now);
            }
            if (mc != null && (el <= 0 || el - Number(tr["lastVis"]) >= 45)) {
                tr["lastVis"] = el;
                CfxAncientTurretPatch.drawTrapVisual(mc, el);
            }
        }
    }

    /** Filled ellipse centred on (cx, cy). */
    static function trapEllipse(mc:MovieClip, cx:Number, cy:Number, rx:Number, ry:Number, color:Number, alpha:Number, segs:Number):Void {
        if (rx <= 0.5 || ry <= 0.5 || alpha <= 0) return;
        mc.lineStyle(0, 0, 0);
        mc.beginFill(color, alpha);
        var i:Number = 0;
        for (i = 0; i <= segs; i++) {
            var a:Number = i * (Math.PI * 2 / segs);
            var px:Number = cx + Math.cos(a) * rx;
            var py:Number = cy + Math.sin(a) * ry;
            if (i == 0) mc.moveTo(px, py); else mc.lineTo(px, py);
        }
        mc.endFill();
    }

    /** Draws one stroked polyline with clamped alpha. */
    static function trapStroke(mc:MovieClip, xs:Array, ys:Array, thick:Number, color:Number, alpha:Number):Void {
        if (alpha <= 0 || xs.length < 2) return;
        if (alpha > 100) alpha = 100;
        mc.lineStyle(thick, color, alpha);
        mc.moveTo(Number(xs[0]), Number(ys[0]));
        var i:Number = 0;
        for (i = 1; i < xs.length; i++) mc.lineTo(Number(xs[i]), Number(ys[i]));
    }

    /** Yellow plasma-filament ellipse: layered amber halo, braided lightning strands, wisps, spurs, hot beads. */
    static function drawTrapVisual(mc:MovieClip, elapsed:Number):Void {
        if (mc == null) return;
        mc.clear();
        var RX:Number = CfxAncientTurretPatch.SKILL_TRAP_RADIUS;
        var RY:Number = RX * 0.33;   // flattened ground ellipse
        var dur:Number = CfxAncientTurretPatch.SKILL_TRAP_DURATION_MS / 1000;
        var t:Number = elapsed / 1000;
        var fade:Number = 1;
        if (t < 0.22) fade = t / 0.22;
        else if (t > dur - 0.40) fade = (dur - t) / 0.40;
        if (fade < 0) fade = 0;
        if (fade > 1) fade = 1;
        var pulse:Number = 0.5 + 0.5 * Math.sin(elapsed * 0.016);
        var boost:Number = 0.80 + 0.28 * pulse;
        var i:Number = 0;
        var k:Number = 0;
        var s:Number = 0;
        var a:Number = 0;
        var f1:Number = 0;
        var xs:Array = [];
        var ys:Array = [];
        var hx:Array = [];
        var hy:Array = [];

        // ---------- 1. soft layered amber halo hugging the ring (no fill -> interior stays dark)
        var HN:Number = 44;
        for (i = 0; i <= HN; i++) {
            a = (i % HN) * (Math.PI * 2 / HN);
            f1 = 1 + 0.030 * Math.sin(3 * a + t * 1.9) + 0.020 * Math.sin(5 * a - t * 2.6);
            hx.push(Math.cos(a) * RX * f1);
            hy.push(Math.sin(a) * RY * f1);
        }
        CfxAncientTurretPatch.trapStroke(mc, hx, hy, 30, 0xFF4A00, 3.2 * boost * fade);
        CfxAncientTurretPatch.trapStroke(mc, hx, hy, 21, 0xFF6A00, 4.6 * boost * fade);
        CfxAncientTurretPatch.trapStroke(mc, hx, hy, 14, 0xFF8A0A, 6.6 * boost * fade);
        CfxAncientTurretPatch.trapStroke(mc, hx, hy, 9, 0xFFB01A, 9.0 * boost * fade);
        CfxAncientTurretPatch.trapStroke(mc, hx, hy, 5, 0xFFD040, 13.0 * boost * fade);

        // ---------- 2. braided plasma filaments (main bright structure)
        var strands:Number = 4;
        var SN:Number = 44;
        for (s = 0; s < strands; s++) {
            xs = [];
            ys = [];
            var k1:Number = 9 + (s % 3) * 4;
            var k2:Number = 15 + (s % 2) * 5;
            var ph:Number = s * 2.13 + 0.7;
            var amp1:Number = 0.042 + 0.016 * (s % 2);
            var amp2:Number = 0.020 + 0.012 * ((s * 2) % 3);
            var sp1:Number = 1.5 + 0.33 * s;
            var sp2:Number = 1.2 + 0.27 * s;
            for (i = 0; i <= SN; i++) {
                a = (i % SN) * (Math.PI * 2 / SN);
                f1 = 1 + amp1 * Math.sin(k1 * a + t * sp1 + ph)
                       + amp2 * Math.sin(k2 * a - t * sp2 + ph * 1.6);
                xs.push(Math.cos(a) * RX * f1 + (Math.random() - 0.5) * 1.6);
                ys.push(Math.sin(a) * RY * f1 + (Math.random() - 0.5) * 1.6);
            }
            if (s < 3) {
                CfxAncientTurretPatch.trapStroke(mc, xs, ys, 6.0, 0xFF7A00, 12 * boost * fade);
                CfxAncientTurretPatch.trapStroke(mc, xs, ys, 2.8, 0xFFC21E, 30 * boost * fade);
                CfxAncientTurretPatch.trapStroke(mc, xs, ys, 1.5, 0xFFE45C, 62 * boost * fade);
                CfxAncientTurretPatch.trapStroke(mc, xs, ys, 0.8, 0xFFFBE0, 88 * boost * fade);
            } else {
                CfxAncientTurretPatch.trapStroke(mc, xs, ys, 3.4, 0xFF9A12, 12 * boost * fade);
                CfxAncientTurretPatch.trapStroke(mc, xs, ys, 1.3, 0xFFD83A, 36 * boost * fade);
                CfxAncientTurretPatch.trapStroke(mc, xs, ys, 0.7, 0xFFF8D0, 72 * boost * fade);
            }
        }

        // ---------- 3. fine outer wisps crackling around the braid
        var wisps:Number = 5;
        var WN:Number = 36;
        for (s = 0; s < wisps; s++) {
            xs = [];
            ys = [];
            var wk:Number = 15 + (s % 3) * 4;
            var wph:Number = s * 1.37 + 4.1;
            var wamp:Number = 0.055 + 0.018 * (s % 2);
            var wsp:Number = ((s % 2) == 0) ? 2.3 : -2.0;
            for (i = 0; i <= WN; i++) {
                a = (i % WN) * (Math.PI * 2 / WN);
                f1 = 1 + wamp * Math.sin(wk * a + t * wsp + wph)
                       + 0.022 * Math.sin((wk + 6) * a - t * 2.7 + wph * 0.6);
                xs.push(Math.cos(a) * RX * f1 + (Math.random() - 0.5) * 1.2);
                ys.push(Math.sin(a) * RY * f1 + (Math.random() - 0.5) * 1.2);
            }
            CfxAncientTurretPatch.trapStroke(mc, xs, ys, 1.5, 0xFFC81E, 22 * boost * fade);
            CfxAncientTurretPatch.trapStroke(mc, xs, ys, 0.7, 0xFFF4BC, 46 * boost * fade);
        }

        // ---------- 4. short crackling spurs shooting outward
        var spurs:Number = 9;
        for (i = 0; i < spurs; i++) {
            a = Math.random() * Math.PI * 2;
            var bx:Number = Math.cos(a) * RX * (1 + (Math.random() - 0.5) * 0.06);
            var by:Number = Math.sin(a) * RY * (1 + (Math.random() - 0.5) * 0.06);
            var dx:Number = Math.cos(a) * RX;
            var dy:Number = Math.sin(a) * RY;
            var dl:Number = Math.sqrt(dx * dx + dy * dy);
            if (dl < 0.001) continue;
            dx /= dl;
            dy /= dl;
            var slen:Number = 5 + Math.random() * 9;
            xs = [bx];
            ys = [by];
            for (k = 1; k <= 3; k++) {
                xs.push(bx + dx * slen * (k / 3) + (Math.random() - 0.5) * 5);
                ys.push(by + dy * slen * (k / 3) + (Math.random() - 0.5) * 5);
            }
            CfxAncientTurretPatch.trapStroke(mc, xs, ys, 1.6, 0xFFC81E, (32 + 24 * Math.random()) * fade);
            CfxAncientTurretPatch.trapStroke(mc, xs, ys, 0.8, 0xFFF8D0, (70 + 24 * Math.random()) * fade);
        }

        // ---------- 5. white-hot beads sliding along the ring
        var beads:Number = 14;
        for (i = 0; i < beads; i++) {
            a = (i * 2.399 + t * (0.5 + 0.11 * (i % 3))) % (Math.PI * 2);
            f1 = 1 + 0.03 * Math.sin(7 * a + t * 3.0 + i);
            var ex:Number = Math.cos(a) * RX * f1;
            var ey:Number = Math.sin(a) * RY * f1;
            var br:Number = 1.1 + 1.3 * Math.random();
            CfxAncientTurretPatch.trapEllipse(mc, ex, ey, br * 2.2, br * 2.2, 0xFFB81A, (26 + 22 * Math.random()) * fade, 8);
            CfxAncientTurretPatch.trapEllipse(mc, ex, ey, br, br * 0.85, 0xFFFBE0, (70 + 28 * Math.random()) * fade, 8);
        }
    }

    static function spawnBoltFx(x1:Number, y1:Number, x2:Number, y2:Number, now:Number):Void {
        var gw:MovieClip = _root["gameworld"];
        if (gw == null) return;
        var fx:Array = CfxAncientTurretPatch._skillFx;
        if (fx == null) { fx = []; CfxAncientTurretPatch._skillFx = fx; }
        if (fx.length > 48) return;
        CfxAncientTurretPatch._skillBoltSeq = Number(CfxAncientTurretPatch._skillBoltSeq) + 1;
        var mc:MovieClip = null;
        try {
            mc = gw.createEmptyMovieClip("__cfxBolt" + CfxAncientTurretPatch._skillBoltSeq, gw.getNextHighestDepth());
        } catch (e0:Error) { mc = null; }
        if (mc == null) return;
        mc._x = x1;
        mc._y = y1;
        var dx:Number = x2 - x1;
        var dy:Number = y2 - y1;
        var segs:Number = 6;
        var jitter:Number = 16;
        var pass:Number = 0;
        for (pass = 0; pass < 2; pass++) {
            if (pass == 0) mc.lineStyle(5, 0x4FD8FF, 55);
            else mc.lineStyle(2, 0xFFFFFF, 96);
            mc.moveTo(0, 0);
            var i:Number = 0;
            for (i = 1; i <= segs; i++) {
                var t:Number = i / segs;
                var ox:Number = (i == segs) ? 0 : (Math.random() * 2 - 1) * jitter;
                var oy:Number = (i == segs) ? 0 : (Math.random() * 2 - 1) * jitter;
                mc.lineTo(dx * t + ox, dy * t + oy);
            }
        }
        var e:Object = {};
        e["mc"] = mc;
        e["until"] = now + 150;
        fx.push(e);
    }

    static function spawnExplosionFx(x:Number, y:Number):Void {
        var gw:MovieClip = _root["gameworld"];
        if (gw == null) return;
        var host:MovieClip = null;
        try { host = gw["子弹区域"]; } catch (e0:Error) { host = null; }
        if (host == null) host = gw;
        var fx:Array = CfxAncientTurretPatch._skillFx;
        if (fx == null) { fx = []; CfxAncientTurretPatch._skillFx = fx; }
        CfxAncientTurretPatch._skillFxSeq = Number(CfxAncientTurretPatch._skillFxSeq) + 1;
        var name:String = "__cfxBoom" + CfxAncientTurretPatch._skillFxSeq;
        var mc:MovieClip = null;
        try {
            var initO:Object = {};
            initO["子弹威力"] = 0;
            initO["发射者"] = "";
            initO["是否为敌人"] = false;
            initO["方向"] = "右";
            mc = host.attachMovie("普通爆炸", name, host.getNextHighestDepth(), initO);
        } catch (e1:Error) { mc = null; }
        if (mc == null) {
            try { mc = host.createEmptyMovieClip(name, host.getNextHighestDepth()); } catch (e2:Error) { mc = null; }
            if (mc != null) {
                mc.lineStyle(0, 0, 0);
                mc.beginFill(0xFFD64A, 72);
                mc.moveTo(-62, 0); mc.lineTo(-26, -34); mc.lineTo(12, -50); mc.lineTo(48, -24);
                mc.lineTo(64, 4); mc.lineTo(36, 38); mc.lineTo(-18, 44); mc.lineTo(-56, 20);
                mc.lineTo(-62, 0); mc.endFill();
                mc.beginFill(0xFF8A1E, 82);
                mc.moveTo(-36, 0); mc.lineTo(-10, -22); mc.lineTo(28, -18); mc.lineTo(42, 6);
                mc.lineTo(12, 26); mc.lineTo(-24, 18); mc.lineTo(-36, 0); mc.endFill();
            }
        }
        if (mc != null) {
            mc._x = x;
            mc._y = y;
            var e:Object = {};
            e["mc"] = mc;
            e["until"] = getTimer() + 900;
            fx.push(e);
        }
    }

    static function cleanupSkillFx(now:Number):Void {
        var fx:Array = CfxAncientTurretPatch._skillFx;
        if (fx == null || fx.length == 0) return;
        for (var i:Number = fx.length - 1; i >= 0; i--) {
            var e:Object = fx[i];
            if (e == null) { fx.splice(i, 1); continue; }
            var mc:MovieClip = e["mc"];
            if (mc == null || mc._parent == undefined) { fx.splice(i, 1); continue; }
            if (now >= Number(e["until"])) {
                try { mc.removeMovieClip(); } catch (eRm:Error) {}
                fx.splice(i, 1);
            }
        }
        while (fx.length > 64) {
            var v:Object = fx.shift();
            if (v != null) {
                var vm:MovieClip = v["mc"];
                if (vm != null && vm._parent != undefined) {
                    try { vm.removeMovieClip(); } catch (eOver:Error) {}
                }
            }
        }
    }

    static function playSnd(id:String, pack:String):Void {
        if (id == null || id == "") return;
        if (_root["暂停"] == true) return;
        var m:Object = _root["soundEffectManager"];
        if (m != null && typeof m["playSound"] == "function") {
            try { m["playSound"](id, pack); return; } catch (e0:Error) {}
        }
        var f:Function = _root["播放音效"];
        if (typeof f == "function") {
            try { f(id, pack); } catch (e1:Error) {
                try { f(id); } catch (e2:Error) {}
            }
        }
    }

    static function tickSkillSystem():Void {
        var now:Number = getTimer();
        var prev:Number = Number(CfxAncientTurretPatch._skillPrevMs);
        if (!(prev >= 0)) prev = now;
        var dt:Number = now - prev;
        if (!(dt >= 0)) dt = 0;
        if (dt > 250) dt = 250;
        CfxAncientTurretPatch._skillPrevMs = now;
        var paused:Boolean = (_root["暂停"] == true);
        if (!paused) {
            CfxAncientTurretPatch.pumpSkillQueue();
            CfxAncientTurretPatch.tickTraps(dt, now, false);
        } else {
            CfxAncientTurretPatch.tickTraps(0, now, true);
        }
        CfxAncientTurretPatch.cleanupSkillFx(now);
        if (CfxAncientTurretPatch.beats - CfxAncientTurretPatch._skillLastSweepBeat >= 30) {
            CfxAncientTurretPatch._skillLastSweepBeat = CfxAncientTurretPatch.beats;
            CfxAncientTurretPatch.sweepEnemySubscriptions();
        }
    }
}
