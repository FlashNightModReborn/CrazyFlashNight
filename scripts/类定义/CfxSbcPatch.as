// CfxSbcPatch -- SBC cannon shell: lob, land, roll, crush, detonate (MTASC build).
//
// Shipping SBC fires a straight-line piercing shell. The wanted behaviour:
//   * the shell leaves the muzzle on a shallow arc instead of a straight line, and comes
//     down on the same floor line the shooter stands on (its feet), not at muzzle level;
//   * it keeps rolling along that floor line and crushes whatever it rolls over, applying
//     damage plus a toughness cut to each enemy it plows through;
//   * at most four enemies get crushed; the fourth one detonates it on the spot, and a
//     shell that meets fewer than four keeps rolling to the end of its travel and blows
//     up right past the last one;
//   * holstered (non-longgun) the cannon sits further behind the back instead of dead
//     centre through the body.
//
// The flight/roll is owned here, not by a movement component: freeFall would stop the
// shell dead on landing (gotoAndPlay("消失")), and the roll has to keep the same bullet
// alive so the engine's own hit scan keeps feeding it targets.

class CfxSbcPatch {

    static var SHELL:String = "SBC穿刺铀制炮弹";
    static var CANNON_DRESS:String = "枪-长枪-Antigravity-SBC大炮";

    static var FACTORY_HOOK:String = "__cfxSbcFactoryHook";
    static var CANNON_HOOK:String = "__cfxSbcCannonHook";
    static var BOOT_FLAG:String = "__cfxSbcBoot";

    // Flight: a shallow lob, drawn as a normalised parabola between the muzzle and the
    // ball's resting height, so the airborne time is a property of the charge stage and not
    // of the aiming angle. That is what keeps a lobbed shot and a flat shot travelling at
    // the same on-screen speed: aiming up throws further *and* hangs longer in the same
    // proportion, instead of stretching the arc over a fixed frame count.
    static var AIR_BASE:Number = 15;         // airborne frames of a level shot, every stage
    static var ARC_H:Number = 16;            // peak rise over the straight ramp, level shot
    static var ARC_H_AIM_GAIN:Number = 2.6;  // extra arch per unit of elevation
    static var ARC_H_MIN:Number = 6;
    static var ARC_H_MAX:Number = 64;

    // Travel is authored per charge stage, in px. The row is picked by the shell's own launch
    // speed (18 / 24 / 30 px per frame in the weapon table), nearest match, so a re-tuned XML
    // still lands on the row the player is aiming for instead of a hardcoded equality test.
    //   stage 1 (uncharged): fly 200, roll 200
    //   stage 2:             fly 400, roll 500
    //   stage 3:             fly 700, roll 800
    static var STAGE_V:Array = [18, 24, 30];
    static var STAGE_FLY:Array = [200, 400, 700];
    static var STAGE_ROLL:Array = [200, 500, 800];

    // Aim. The table above is the flat-fire number; the elevation of the shot then stretches
    // the flight (up throws further, down throws short) and deepens the arc. Both are
    // switched off when the shot is level, which is the common case.
    static var AIM_FLY_GAIN:Number = 0.70;   // distance multiplier per unit of elevation
    static var AIM_FLY_MIN:Number = 0.55;
    static var AIM_FLY_MAX:Number = 1.60;

    // Rolling is live coasting with a constant brake: the shell lands carrying the speed it
    // flew at, and deceleration is picked from that speed and the stage's roll distance
    // (a = v0^2 / 2D) so the run covers exactly the budget and reaches a standstill on the
    // number. A long budget therefore rolls faster than a short one instead of turning into
    // a twenty-frame crawl at 1.5 px a frame.
    static var ROLL_MAX_FRAMES:Number = 120;

    // Sound. Fire / impact ride the game's audio wire (`sounds/export/武器/<file>`, registered
    // by file name at boot). The charge whine cannot: that wire only has "play this id", with
    // no stop, no loop and no volume, so a held charge would either chop (re-triggered chunks)
    // or run past the shot. It lives in a tiny movie instead (sounds/cfx/charge.swf), which
    // carries one continuous sample of the whole charge window in its own library and is
    // driven by the Flash Sound object, so releasing cuts it instantly. The movie is loaded
    // on boot; if that ever fails the whine falls back to a single long sample on the wire,
    // which is still seamless but has to play itself out.
    static var CHARGE_LIBS:Array = ["sounds/cfx/charge.swf", "../sounds/cfx/charge.swf"];
    static var SND_CHARGE_FALLBACK:String = "Cannon_Charging_04_Long.wav";
    static var SND_IMPACT:String = "Cannon_Projectile_Impact_1.wav";
    static var SND_BOOM:String = "ExplosionHuge01.wav";
    // Only the wire fallback for the roll: the loop itself rides charge.swf, because the
    // wire cannot loop or stop. This sample plays once if that movie never loaded.
    static var SND_ROLL:String = "ProjectileFly06_mono.wav";
    // Fallback auto-shot frame, used only when the controller's own top stage cannot be read.
    // A real controller fires the moment the charge reaches stage 3 (45 frames at 30 fps = 1.5 s),
    // and a held key then rolls straight into the next charge (continuous fire).
    static var AUTO_FIRE_AT:Number = 45;

    // Crush budget. The design calls for four bodies at most, whatever the charge stage.
    static var MAX_CRUSH:Number = 4;
    static var CRUSH_TOUGHNESS:Number = 40;
    static var CRUSH_RADIUS:Number = 120;

    // Lone-target rule. The shell normally plows on until its pierce budget runs out, but a
    // boss (or a single enemy standing on its own) would then be pierced and left behind
    // while the shell spent its whole roll and blew up in empty floor. So on every contact
    // the patch looks down the rest of the travel: with nobody else standing there, the shell
    // detonates on the spot, right after passing through the body it just hit.
    // The reach below is sized off the shell's own travel, not off the muzzle: STAGE_FLY runs
    // 200 / 400 / 700 px and the aim stretch takes a stage-3 lob past 1000 px, so a look that
    // only covered the neighbourhood of the shooter read "nobody ahead" the moment the shell
    // was deep downrange and blew the charge up on the first body it met. That was the
    // "stage 2 and 3 sometimes do not pierce" report: the wider the charge the further the
    // shell flew, and the earlier the line ahead fell outside the scan.
    static var SCAN_AHEAD:Number = 1700;  // forward reach of the look, in px
    static var SCAN_BEHIND:Number = 30;   // ignore the body being crushed
    static var SCAN_R:Number = 2100;      // radius asked of the engine's own enemy cache
    static var SCAN_Z:Number = 200;       // vertical band around the floor line

    // The authored shell symbol's "消失" frame turns 65% of 子弹威力 into the blast
    // (`子弹威力 = Math.round((子弹威力 || 10000) * 0.65)`). That discount is why enemies
    // standing in the blast only ever ate two thirds of the shot. The patch puts the shot
    // back to full face value just before the frame runs, so the blast is worth the stage
    // power the controller stamped.
    static var BLAST_POWER_IN:Number = 0.65;
    // The same frame hard-codes the blast's vertical band at 160 px. Scaled here so the
    // blast reaches as far up and down as the shell itself now does (bulletsize 60 -> 90).
    static var BLAST_Z_BASE:Number = 160;
    static var BLAST_Z_MULT:Number = 1.5;
    static var BLAST_BULLET:String = "高压爆炸";
    static var blastHook:Number = 0;      // -1 no wire, 1 wired, 0 not asked yet

    // Direct-hit 冲 bonus (r56). A stage-2 or stage-3 shell that strikes a body head-on adds
    // a separate 魔法·冲 hit worth 1/4 (stage 2) or 1/3 (stage 3) of the shell's stage power.
    // Only the ball's own contact counts: the 高压爆炸 blast is a different bullet and stays
    // untouched. The extra hit is queued in onHit and settled on the next pump frame, because
    // injectHit reuses the shared DamageResult singleton and must not run inside the shell's
    // own settleHit call stack.
    static var BONUS_STAGE2:Number = 0.25;
    static var BONUS_STAGE3:Number = 1 / 3;
    static var BONUS_TYPE:String = "魔法";
    static var BONUS_ATTR:String = "冲";
    static var bonusQueue:Array = [];
    static var bonusPump:Object = null;
    static var hitHook:Number = 0;        // -1 no wire, 1 wired, 0 not asked yet
    static var impactHook:Number = 0;     // -1 no wire, 1 wired, 0 not asked yet
    static var dodgeHook:Number = 0;      // -1 no wire, 1 wired, 0 not asked yet

    // Holstered placement, measured off the preview picture rather than off a matrix: the
    // wardrobe preview draws the doll with this cannon standing upright on the back, muzzle
    // up, its top level with the head and its breech down past the hip, a hand's width to the
    // left of the spine. Every number below was read off that render and is expressed in body
    // heights, so a taller or shorter body carries the cannon the same way.
    static var HOLSTER_LEN:Number = 0.4855;    // canvas length
    static var HOLSTER_CX:Number = -0.0609;    // centre x, negative = left of the feet
    static var HOLSTER_CY:Number = -0.5394;    // centre y, negative = above the feet
    static var HOLSTER_ANGLE:Number = -91.1;   // art +x axis, degrees, screen y down
    static var HOLSTER_MIRROR:Boolean = true;  // preview flips the art on the back
    static var HOLSTER_ART_W:Number = 336.5;   // fallback natural length of the skin art

    // Fine tuning, also in body heights (0.01 is about 2 px), plus a swing in degrees.
    // DX is negative because +x is the way the doll faces: pushing it further behind the back
    // means walking the centre left, away from the spine.
    static var HOLSTER_DX:Number = -0.07;
    static var HOLSTER_DY:Number = 0;
    static var HOLSTER_ROT:Number = 0;

    // Landing dust: a short, cheap puff at the impact point. DUST_DROP is only the
    // fallback half-height when the shell clip cannot be measured.
    static var DUST_LIFE:Number = 16;
    static var DUST_DROP:Number = 74;
    static var dustSeq:Number = 0;

    // Rolling grit: the same knockdown dust, dropped once every DUST_ROLL_STEP px the shell
    // actually grinds along the floor, smaller and softer than the landing burst. Tied to
    // distance rather than to a frame timer, so it trails the shell and stops with it.
    static var DUST_ROLL_STEP:Number = 34;
    static var DUST_ROLL_SCALE:Number = 0.62;

    // The shell art is authored 149 px tall and is scaled to read as a share of the shooter's
    // on-screen height (which follows the body-height slider), with a ceiling so an
    // exaggerated body cannot blow it back up.
    static var SHELL_ART_H:Number = 149;
    static var SHELL_RATIO:Number = 1.4;
    static var SHELL_SCALE_MIN:Number = 0.5;
    static var SHELL_SCALE_MAX:Number = 2.05;  // 1.4/1.0 x the old 1.45 ceiling: same headroom

    // Exhaust. See the exhaust section below: the fire is no longer library art and no
    // longer rides inside the shell sprite. Everything about it — outline, colour ramp,
    // animation — is generated per frame in the bullet layer's screen space.

    static var beats:Number = 0;
    static var chargeNote:String = "";
    static var lastFail:String = "";
    static var diagDone:Boolean = false;
    static var cacheOk:Number = 0;   // -1 no cache, 1 cache present, 0 not asked yet

    // ------------------------------------------------------------------ lookup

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

    // ------------------------------------------------------------------ bootstrap

    static function boot(scope:Object):Void {
        if (scope == undefined || scope == null) scope = _root;
        scope._lockroot = false;
        var first:Boolean = _root[CfxSbcPatch.BOOT_FLAG] != true;
        _root[CfxSbcPatch.BOOT_FLAG] = true;
        if (!first) {
            CfxSbcPatch.tryInstall();
            return;
        }
        // Pull the charge whine's carrier movie in now, so the first hold does not have to
        // wait for a load before it makes a sound.
        CfxSbcPatch.chargeLib();
        var poll:MovieClip = _root["createEmptyMovieClip"]("__cfxSbcPoll", 55331);
        poll.onEnterFrame = function():Void {
            if (CfxSbcPatch.tryInstall() == true) {
                delete this.onEnterFrame;
                this.removeMovieClip();
                return;
            }
            CfxSbcPatch.beats = CfxSbcPatch.beats + 1;
            if (CfxSbcPatch.beats > 1200) {
                delete this.onEnterFrame;
                this.removeMovieClip();
            }
        };
    }

    static function tryInstall():Boolean {
        var ok:Boolean = CfxSbcPatch.installFactory();
        var ok2:Boolean = CfxSbcPatch.installCannon();
        CfxSbcPatch.installBlast();
        CfxSbcPatch.installHitHook();
        CfxSbcPatch.installImpactHook();
        CfxSbcPatch.installDodgeHook();
        CfxSbcPatch.installBonusPump();
        return (ok || _root[CfxSbcPatch.FACTORY_HOOK] == true) && (ok2 || _root[CfxSbcPatch.CANNON_HOOK] == true);
    }

    // ------------------------------------------------------------------ 冲 bonus hooks

    /** Wrap HitUpdater.getUpdater so the extra 冲 hit does not run the full hit reaction a
     *  second time (impact force, stagger/knockdown state, blood, facing flip, hit effect).
     *  The main shell hit already paid all of that; the bonus is damage only. Death is still
     *  handled because settleHit publishes kill/death and KillEventComponent owns the death
     *  state change. */
    static function installHitHook():Boolean {
        if (CfxSbcPatch.hitHook != 0) return CfxSbcPatch.hitHook == 1;
        var H:Object = CfxSbcPatch.pkg("org.flashNight.arki.unit.UnitComponent.Updater.HitUpdater");
        if (H == null || typeof H.getUpdater != "function") {
            CfxSbcPatch.hitHook = -1;
            return false;
        }
        var orig:Function = H.getUpdater;
        H.getUpdater = function(target:MovieClip):Function {
            var base:Function = orig(target);
            return function(hitTarget:MovieClip, shooter:MovieClip, bullet:Object,
                            collisionResult:Object, damageResult:Object):Void {
                if (bullet != null && bullet.__cfxSbcBonus == true) return;
                base(hitTarget, shooter, bullet, collisionResult, damageResult);
            };
        };
        CfxSbcPatch.hitHook = 1;
        return true;
    }

    /** Safety net for units whose hit updater was subscribed before installHitHook ran:
     *  never let the bonus hit settle impact force / stagger / knockdown a second time. */
    static function installImpactHook():Boolean {
        if (CfxSbcPatch.impactHook != 0) return CfxSbcPatch.impactHook == 1;
        var I:Object = CfxSbcPatch.pkg("org.flashNight.arki.unit.UnitComponent.Status.ImpactStateHandler");
        if (I == null || typeof I.handleImpactState != "function") {
            CfxSbcPatch.impactHook = -1;
            return false;
        }
        var orig:Function = I.handleImpactState;
        I.handleImpactState = function(hitTarget:MovieClip, bullet:Object,
                                        damageResult:Object, hitDirection:String,
                                        bloodEnabled:Boolean):Void {
            if (bullet != null && bullet.__cfxSbcBonus == true) return;
            orig(hitTarget, bullet, damageResult, hitDirection, bloodEnabled);
        };
        CfxSbcPatch.impactHook = 1;
        return true;
    }

    /** The extra hit rides a direct hit that already passed the dodge roll, so it must not
     *  be dodged (or lazy-dodged) a second time. */
    static function installDodgeHook():Boolean {
        if (CfxSbcPatch.dodgeHook != 0) return CfxSbcPatch.dodgeHook == 1;
        var D:Object = CfxSbcPatch.pkg("org.flashNight.arki.component.StatHandler.DodgeHandler");
        if (D == null || typeof D.calculateDodgeState != "function") {
            CfxSbcPatch.dodgeHook = -1;
            return false;
        }
        var orig:Function = D.calculateDodgeState;
        D.calculateDodgeState = function(targetMC:MovieClip, dodgeResult:Boolean, bulletMC:Object):String {
            if (bulletMC != null && bulletMC.__cfxSbcBonus == true) return "未躲闪";
            return String(orig(targetMC, dodgeResult, bulletMC));
        };
        CfxSbcPatch.dodgeHook = 1;
        return true;
    }

    /** Persistent one-frame pump that drains the queued 冲 hits after the shell's own hit
     *  settlement has completely unwound. */
    static function installBonusPump():Void {
        if (CfxSbcPatch.bonusPump != null && _root["__cfxSbcBonusPump"] != null) return;
        var pump:Object = _root["__cfxSbcBonusPump"];
        if (pump == null) {
            try {
                pump = _root.createEmptyMovieClip("__cfxSbcBonusPump", 55332);
            } catch (e:Error) {
                CfxSbcPatch.bonusPump = null;
                return;
            }
        }
        CfxSbcPatch.bonusPump = pump;
        pump.onEnterFrame = function():Void {
            CfxSbcPatch.pumpBonus();
        };
    }

    /** Stage index 0/1/2 -> fraction of the shell's stage power added as 冲 damage. */
    static function bonusFraction(stage:Number):Number {
        if (stage == 1) return CfxSbcPatch.BONUS_STAGE2;
        if (stage == 2) return CfxSbcPatch.BONUS_STAGE3;
        return 0;
    }

    /** Queue the direct-hit 冲 component for one body the shell actually struck. */
    static function queueBonus(b:Object, st:Object, e:Object):Void {
        if (b == null || st == null || e == null) return;
        var f:Number = CfxSbcPatch.bonusFraction(Number(st.stage));
        if (!(f > 0)) return;
        if (e.element != null) return;
        if (e.hp == null || !(Number(e.hp) > 0)) return;
        var shooter:Object = st.shooter;
        if (shooter == null) return;
        var pw:Number = Number(b["子弹威力"]);
        if (!(pw > 0) || !isFinite(pw)) return;
        var x:Number = Number(b._x);
        var y:Number = Number(b._y);
        if (!isFinite(x)) x = Number(e._x);
        if (!isFinite(y)) y = Number(e._y);
        var z:Number = Number(e["Z轴坐标"]);
        if (!isFinite(z)) z = Number(st.ground);
        if (!isFinite(z)) z = 0;
        CfxSbcPatch.bonusQueue.push({
            shooter:shooter,
            target:e,
            x:x,
            y:y,
            z:z,
            power:Math.round(pw * f)
        });
    }

    /** Settle every queued 冲 component through the engine's own direct-hit pipeline. */
    static function pumpBonus():Void {
        var q:Array = CfxSbcPatch.bonusQueue;
        if (q == null || q.length == 0) return;
        CfxSbcPatch.bonusQueue = [];
        var F:Object = CfxSbcPatch.pkg("org.flashNight.arki.bullet.Factory.BulletFactory");
        var P:Object = CfxSbcPatch.pkg("org.flashNight.arki.bullet.BulletComponent.Queue.BulletQueueProcessor");
        if (F == null || P == null
            || typeof F.createSettlementBullet != "function"
            || typeof P.injectHit != "function") return;
        var i:Number = 0;
        for (i = 0; i < q.length; i++) {
            var it:Object = q[i];
            if (it == null) continue;
            var target:Object = it.target;
            var shooter:Object = it.shooter;
            if (target == null || shooter == null) continue;
            if (!(Number(target.hp) > 0)) continue;
            try {
                var props:Object = {};
                props["子弹种类"] = "普通子弹";
                props["霰弹值"] = 1;
                props["最小霰弹值"] = 1;
                props["发射者"] = shooter._name;
                props["shootX"] = it.x;
                props["shootY"] = it.y;
                props["shootZ"] = it.z;
                props["子弹威力"] = it.power;
                props["固伤"] = 0;
                props["百分比伤害"] = 0;
                props["伤害类型"] = CfxSbcPatch.BONUS_TYPE;
                props["魔法伤害属性"] = CfxSbcPatch.BONUS_ATTR;
                props["命中率"] = 1000000;
                props["击倒率"] = 1000000;
                props["水平击退速度"] = 0;
                props["垂直击退速度"] = 0;
                props["Z轴攻击范围"] = 0;
                props["暴击"] = 0;
                props["吸血"] = 0;
                props["斩杀"] = 0;
                props["击溃"] = 0;
                props["毒"] = 0;
                props["lockShooterAttributes"] = true;
                props["__cfxSbcBonus"] = true;
                var s:Object = F.createSettlementBullet(props, shooter);
                s.__cfxSbcBonus = true;
                P.injectHit(s, shooter, target, it.x, it.y, 1, false);
            } catch (e:Error) {
            }
        }
    }

    // ------------------------------------------------------------------ blast hook

    /** Widen the vertical band of the SBC's own blast. The shell symbol's "消失" frame
     *  hard-codes `Z轴攻击范围 = 160`, and there is no data field behind it, so the only
     *  lever is the shot the frame hands to `子弹区域shoot传递`. Owned by the shooter's
     *  cannon controller, which is exactly what the unit carries while the SBC is equipped,
     *  so grenades and other 高压爆炸 sources keep their authored reach. */
    static function installBlast():Boolean {
        if (CfxSbcPatch.blastHook != 0) return CfxSbcPatch.blastHook == 1;
        var wire:Function = _root["子弹区域shoot传递"];
        if (typeof wire != "function") {
            CfxSbcPatch.blastHook = -1;
            return false;
        }
        var orig:Function = wire;
        _root["子弹区域shoot传递"] = function(Obj:Object, shotReceipt:Object):Object {
            if (Obj != null && String(Obj["子弹种类"]) == CfxSbcPatch.BLAST_BULLET) {
                var world:Object = _root["gameworld"];
                var shooter:Object = (world == null) ? null : world[String(Obj["发射者"])];
                if (shooter != null && shooter.__sam4SbcCannon != null) {
                    Obj["Z轴攻击范围"] = CfxSbcPatch.BLAST_Z_BASE * CfxSbcPatch.BLAST_Z_MULT;
                }
            }
            return orig.call(this, Obj, shotReceipt);
        };
        CfxSbcPatch.blastHook = 1;
        return true;
    }

    // ------------------------------------------------------------------ factory hook

    static function installFactory():Boolean {
        if (_root[CfxSbcPatch.FACTORY_HOOK] == true) return true;
        var F:Object = CfxSbcPatch.pkg("org.flashNight.arki.bullet.Factory.BulletFactory");
        if (F == null || typeof F.createBulletInstance != "function") {
            CfxSbcPatch.lastFail = "no factory";
            return false;
        }
        var orig:Function = F.createBulletInstance;
        F.createBulletInstance = function(Obj:Object, shooter:Object, shootingAngle:Number):Object {
            var b:Object = orig.call(this, Obj, shooter, shootingAngle);
            if (b != null && Obj != null && String(Obj["子弹种类"]) == CfxSbcPatch.SHELL) {
                CfxSbcPatch.arm(b, Obj, shooter);
            }
            return b;
        };
        _root[CfxSbcPatch.FACTORY_HOOK] = true;
        return true;
    }

    // ------------------------------------------------------------------ cannon hook

    static function installCannon():Boolean {
        if (_root[CfxSbcPatch.CANNON_HOOK] == true) return true;
        var C:Object = CfxSbcPatch.pkg("org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.Sam4SbcCannonController");
        if (C == null || typeof C.initialize != "function") {
            CfxSbcPatch.lastFail = "no cannon controller";
            return false;
        }
        var origInit:Function = C.initialize;
        C.initialize = function(ref:Object, param:Object):Object {
            var r:Object = origInit.call(this, ref, param);
            var ctl:Object = (ref == null) ? null : ref.sbcCannonController;
            if (ctl != null && ctl.__cfxSbcOffset != true) {
                ctl.__cfxSbcOffset = true;
                var origTick:Function = ctl.tick;
                ctl.tick = function():Object {
                    var out:Object = origTick.call(this);
                    CfxSbcPatch.cannonTick(this);
                    return out;
                };
            }
            return r;
        };
        _root[CfxSbcPatch.CANNON_HOOK] = true;
        return true;
    }

    // ------------------------------------------------------------------ holster placement

    // 2x3 matrix helpers, Flash order: x' = a*x + c*y + tx, y' = b*x + d*y + ty.

    /** Rendered body height of the unit, in the same pixels the slot's own chain uses. */
    static function bodyHeight(unit:Object):Number {
        if (unit == null) return 0;
        var man:Object = unit.man;
        var h:Number = (man == null) ? 0 : Number(man._height);
        if (!(h > 20)) h = Number(unit._height);
        return (h > 20) ? h : 0;
    }

    /** Natural length of the cannon art along its own x axis, with any live scaling divided
     *  back out. Measured once and remembered, because the patch itself rewrites the scale. */
    static function artLen(slot:Object):Number {
        var cached:Number = Number(slot.__cfxSbcArtLen);
        if (cached > 20) return cached;
        var w:Number = Number(slot._width);
        var sx:Number = Number(slot._xscale) / 100;
        var out:Number = CfxSbcPatch.HOLSTER_ART_W;
        if (w > 20 && sx > 0.01) out = w / sx;
        slot.__cfxSbcArtLen = out;
        return out;
    }

    /** Where the cannon has to sit in the unit's own frame: a turned, mirrored copy of the
     *  skin art, sized and placed from the preview measurements above. */
    static function holsterTarget(unit:Object, slot:Object):Object {
        var h:Number = CfxSbcPatch.bodyHeight(unit);
        if (!(h > 20)) return null;
        var art:Number = CfxSbcPatch.artLen(slot);
        if (!(art > 20)) return null;
        var k:Number = (CfxSbcPatch.HOLSTER_LEN * h) / art;
        if (!(k > 0.02) || !(k < 4)) return null;
        var th:Number = (CfxSbcPatch.HOLSTER_ANGLE + CfxSbcPatch.HOLSTER_ROT) * 0.0174532925199433;
        var cs:Number = Math.cos(th);
        var sn:Number = Math.sin(th);
        var sy:Number = CfxSbcPatch.HOLSTER_MIRROR ? -k : k;
        return {
            a:k * cs, b:k * sn, c:-sy * sn, d:sy * cs,
            tx:(CfxSbcPatch.HOLSTER_CX + CfxSbcPatch.HOLSTER_DX) * h,
            ty:(CfxSbcPatch.HOLSTER_CY + CfxSbcPatch.HOLSTER_DY) * h
        };
    }

    static function invert(m:Object):Object {
        var det:Number = m.a * m.d - m.b * m.c;
        if (!isFinite(det) || Math.abs(det) < 0.000001) return null;
        var ia:Number = m.d / det;
        var ib:Number = -m.b / det;
        var ic:Number = -m.c / det;
        var id:Number = m.a / det;
        return {a:ia, b:ib, c:ic, d:id,
                tx:-(ia * m.tx + ic * m.ty),
                ty:-(ib * m.tx + id * m.ty)};
    }

    static function concat(m1:Object, m2:Object):Object {
        return {
            a:m1.a * m2.a + m1.c * m2.b,
            b:m1.b * m2.a + m1.d * m2.b,
            c:m1.a * m2.c + m1.c * m2.d,
            d:m1.b * m2.c + m1.d * m2.d,
            tx:m1.a * m2.tx + m1.c * m2.ty + m1.tx,
            ty:m1.b * m2.tx + m1.d * m2.ty + m1.ty
        };
    }

    static function toMan(man:Object, node:Object, x:Number, y:Number):Object {
        if (node == null || typeof node.localToGlobal != "function") return null;
        var pt:Object = {x:x, y:y};
        try {
            node.localToGlobal(pt);
            if (man != null && typeof man.globalToLocal == "function") man.globalToLocal(pt);
        } catch (e:Error) {
            return null;
        }
        if (!isFinite(pt.x) || !isFinite(pt.y)) return null;
        return pt;
    }

    /** node-local -> man-local, measured off three probe points. This is the only honest way
     *  to know where the slot sits in the body's own frame: the parent chain is animated, may
     *  be mirrored, and is scaled by the body-height factor. */
    static function nodeInMan(man:Object, node:Object):Object {
        var o:Object = CfxSbcPatch.toMan(man, node, 0, 0);
        var ex:Object = CfxSbcPatch.toMan(man, node, 100, 0);
        var ey:Object = CfxSbcPatch.toMan(man, node, 0, 100);
        if (o == null || ex == null || ey == null) return null;
        return {
            a:(ex.x - o.x) / 100, b:(ex.y - o.y) / 100,
            c:(ey.x - o.x) / 100, d:(ey.y - o.y) / 100,
            tx:o.x, ty:o.y
        };
    }

    /** Write a 2x3 onto a clip through the display properties. Flash builds its matrix as
     *  rotate(θ) * scale(sx, sy), so a mirrored target simply comes out with a negative sy. */
    static function applyMatrix(slot:Object, m:Object):Boolean {
        var sx:Number = Math.sqrt(m.a * m.a + m.b * m.b);
        if (!(sx > 0.0001)) return false;
        var rot:Number = Math.atan2(m.b, m.a);
        var cs:Number = Math.cos(rot);
        var sn:Number = Math.sin(rot);
        var sy:Number = m.d * cs - m.c * sn;
        if (!isFinite(sy) || Math.abs(sy) < 0.0001) sy = sx;
        slot._x = m.tx;
        slot._y = m.ty;
        slot._xscale = sx * 100;
        slot._yscale = sy * 100;
        slot._rotation = rot * 180 / 3.14159265358979;
        return true;
    }

    /** Local transform that puts the slot exactly where the preview rig has it. The rig matrix
     *  is baked in the space of the character container (主角-男), which is also what the unit
     *  clip is, so measuring the slot's parent against `unit` cancels the parent transform
     *  out: L = P⁻¹ · target. (`unit.man` would be the animation clip one level down, already
     *  0.277 times smaller, so it must not be used here.) */
    static function solveHolster(unit:Object, slot:Object):Object {
        var parent:Object = slot._parent;
        if (parent == null) return null;
        var frame:Object = unit;
        if (frame == null || typeof frame.globalToLocal != "function") {
            frame = (unit == null) ? null : unit.man;
        }
        if (frame == null) return null;
        var p:Object = CfxSbcPatch.nodeInMan(frame, parent);
        if (p == null) return null;
        var ip:Object = CfxSbcPatch.invert(p);
        if (ip == null) return null;
        var target:Object = CfxSbcPatch.holsterTarget(unit, slot);
        if (target == null) return null;
        var L:Object = CfxSbcPatch.concat(ip, target);
        // The skin is attached at identity inside the slot, so the solved local transform is
        // whatever bridges the slot's own chain to the pose above; only a non-finite result
        // or an absurd scale means the probe was read in the wrong space.
        var det:Number = L.a * L.d - L.b * L.c;
        var sc:Number = Math.sqrt(Math.abs(det));
        CfxSbcPatch.diag("p=" + CfxSbcPatch.fmt(p) + " L=" + CfxSbcPatch.fmt(L) + " sc=" + sc);
        if (!isFinite(sc) || !(sc > 0.05) || !(sc < 6)) return null;
        return L;
    }

    static function fmt(m:Object):String {
        if (m == null) return "null";
        var r:Function = function(v:Number):String {
            var n:Number = Math.round(v * 1000) / 1000;
            return String(n);
        };
        return "(" + r(m.a) + "," + r(m.b) + "," + r(m.c) + "," + r(m.d)
            + "," + r(m.tx) + "," + r(m.ty) + ")";
    }

    /** One-shot dump of the first holster solve, so the rig numbers can be read back from the
     *  player's own machine instead of guessed at. */
    static function diag(s:String):Void {
        if (CfxSbcPatch.diagDone == true) return;
        CfxSbcPatch.diagDone = true;
        try {
            var so:Object = SharedObject.getLocal("cfxSbcRig");
            so.data.note = s;
            so.flush();
        } catch (e:Error) {
            CfxSbcPatch.lastFail = "diag";
        }
    }

    static function placeHolster(ctl:Object):Void {
        var unit:Object = (ctl == null) ? null : ctl.unit;
        if (unit == null) return;
        var item:Object = unit["长枪"];
        if (item == null || item.value == null) return;
        if (String(item.value.dressup) != CfxSbcPatch.CANNON_DRESS) return;
        var slot:MovieClip = unit["长枪_引用"];
        if (slot == null || slot._parent == null) return;

        var state:String = String(unit["状态"]);
        var held:Boolean = state.indexOf("长枪") > -1;
        // Remember the engine's own transform once, before anything is written to it. The skin
        // is attached at identity and the animation lives in the parent chain, so this stays
        // valid for the whole session and the drawn pose can always be restored exactly.
        if (slot.__cfxSbcBase == null) {
            slot.__cfxSbcBase = {x:slot._x, y:slot._y, r:slot._rotation,
                                 sx:slot._xscale, sy:slot._yscale};
        }
        if (slot.__cfxSbcState != state) {
            slot.__cfxSbcState = state;
            slot.__cfxSbcL = null;
        }

        if (held) {
            if (slot.__cfxSbcDirty == true) {
                var base:Object = slot.__cfxSbcBase;
                slot._x = base.x;
                slot._y = base.y;
                slot._rotation = base.r;
                slot._xscale = base.sx;
                slot._yscale = base.sy;
                slot.__cfxSbcDirty = false;
            }
            slot.__cfxSbcL = null;
            return;
        }

        // Solve once per pose change: from then on the cannon rides the slot as the walk
        // cycle swings it, instead of being frozen to the body's root.
        if (slot.__cfxSbcL == null) {
            slot.__cfxSbcL = CfxSbcPatch.solveHolster(unit, slot);
            if (slot.__cfxSbcL == null) return;
        }
        var L:Object = slot.__cfxSbcL;
        if (CfxSbcPatch.applyMatrix(slot, L) != true) return;
        slot.__cfxSbcDirty = true;
    }

    // ------------------------------------------------------------------ charge / sound

    /** Everything the cannon controller needs from outside on its own tick: the holstered
     *  placement, its charge audio, and the auto-shot once the charge tops out. */
    static function cannonTick(ctl:Object):Void {
        if (ctl == null) return;
        CfxSbcPatch.placeHolster(ctl);
        CfxSbcPatch.rememberBodyHeight(ctl.unit);
        CfxSbcPatch.resumeCharge(ctl);
        CfxSbcPatch.chargeTick(ctl);
        CfxSbcPatch.flowFlush();
    }

    // ------------------------------------------------------------------ continuous fire

    static var flowLog:String = "";
    static var flowDirty:Boolean = false;
    static var flowCount:Number = 0;

    static function flow(s:String):Void {
        if (CfxSbcPatch.flowCount > 160) return;
        CfxSbcPatch.flowCount = CfxSbcPatch.flowCount + 1;
        if (CfxSbcPatch.flowLog.length > 5000) return;
        CfxSbcPatch.flowLog = CfxSbcPatch.flowLog + s + "\n";
        CfxSbcPatch.flowDirty = true;
    }

    static function flowFlush():Void {
        if (CfxSbcPatch.flowDirty != true) return;
        CfxSbcPatch.flowDirty = false;
        try {
            var so:Object = SharedObject.getLocal("cfxSbcFlow");
            so.data.log = CfxSbcPatch.flowLog;
            so.flush();
        } catch (e:Error) {
        }
    }

    static function hasVal(o:Object, k:String):Boolean {
        if (o == null) return false;
        var v = o[k];
        return v != undefined && v != null;
    }

    /** Let the still-held trigger start a fresh charge. `waitForRelease` is the old-input
     *  gate; passive input instead gates `beginCharge` on a press counter (`pressFloor`)
     *  that only advances when the key is pressed again, so a held key was refused a new
     *  charge the moment the auto shot cleared `gesture`. Lower the floor just under the
     *  current press so the same hold counts as a new press. */
    static function allowHeldRecharge(ctl:Object):Void {
        if (ctl == null) return;
        ctl.waitForRelease = false;
        var input:Object = _root.GameInput;
        if (input == null || input.passiveActive !== true) return;
        var unit:Object = ctl.unit;
        if (unit == null) return;
        var press:Number = 0;
        try {
            press = Number(input.getActorPress(unit, unit["A键"]));
        } catch (e:Error) {
            press = 0;
        }
        if (isFinite(press) && press > 0) ctl.pressFloor = press - 1;
    }

    /** After the auto shot the controller's own tick waits for `beginCharge` on its own
     *  schedule — a standing pose name and a fresh press. While the key is still held, take
     *  the charge start over here (pose only loosely checked as a 长枪 pose) and retry a
     *  parked shot whose commit the engine refused for a frame. */
    static function resumeCharge(ctl:Object):Void {
        var unit:Object = ctl.unit;
        if (unit == null || ctl.ref == null || ctl.ref["是否为主角"] != true) return;
        if (ctl.active != true || _root["暂停"] == true) return;
        if (unit["动作A"] != true || unit["攻击模式"] != "长枪") return;
        if (unit["动作C"] == true || unit["倒地"] == true || Number(unit.hp) <= 0) return;
        if (ctl.committing == true) return;
        if (ctl.pendingShot != null) {
            if (ctl.gesture != null) CfxSbcPatch.allowHeldRecharge(ctl);
            try {
                CfxSbcPatch.tryCommit(ctl, unit);
            } catch (e0:Error) {
            }
            return;
        }
        if (ctl.gesture != null || ctl.charging == true) return;
        if (typeof ctl.beginCharge != "function" || typeof ctl.hasAmmo != "function") return;
        if (typeof ctl.combatReady == "function" && ctl.combatReady() != true) return;
        if (typeof ctl.ownsEquipment == "function" && ctl.ownsEquipment() != true) return;
        if (ctl.hasAmmo() != true) return;
        var man:Object = unit.man;
        if (man != null && man["换弹标签"]) return;
        if (unit["__borrowedLongGunShot"] != null) return;
        var state:String = String(unit["状态"]);
        if (state.indexOf("长枪") != 0) return;
        var floor0:Number = Number(ctl.pressFloor);
        CfxSbcPatch.allowHeldRecharge(ctl);
        try {
            ctl.beginCharge();
        } catch (e1:Error) {
            CfxSbcPatch.lastFail = "resumeCharge";
        }
        CfxSbcPatch.flow("R state=" + state + " gest=" + (ctl.gesture != null)
            + " chg=" + ctl.charging + " frames=" + ctl.chargeFrames
            + " floor=" + floor0 + "->" + ctl.pressFloor
            + " wait=" + ctl.waitForRelease
            + " pa=" + (_root.GameInput != null && _root.GameInput.passiveActive === true));
    }

    static function tryCommit(ctl:Object, unit:Object):Boolean {
        var held:Object = unit["动作A"];
        unit["动作A"] = false;
        try {
            ctl.commitRelease();
        } catch (e:Error) {
            CfxSbcPatch.lastFail = "autoFire";
        }
        unit["动作A"] = held;
        return ctl.pendingShot == null;
    }

    /** Aiming up / down switches the body timeline to the 上射击 / 下射击 pose, whose bounding
     *  box is much taller (the raised weapon is part of the body clip), so `man._height` is not
     *  a stable body height while aiming. Remember the neutral-pose height every frame the
     *  shooter is not aiming; the shell scale then uses that cached number for aimed shots. */
    static function isAiming(unit:Object):Boolean {
        if (unit == null) return false;
        if (unit["上行"] == true || unit["下行"] == true) return true;
        if (unit["上行"] == 1 || unit["下行"] == 1) return true;
        return false;
    }

    static function rememberBodyHeight(unit:Object):Void {
        if (unit == null || CfxSbcPatch.isAiming(unit)) return;
        var h:Number = 0;
        var man:Object = unit.man;
        if (man != null) h = Number(man._height);
        if (!(h > 20)) h = Number(unit._height);
        if (h > 20 && h < 2000) unit.__cfxSbcBodyH = h;
    }

    /** Play an SFX by its file name. The bridge takes an id plus a source pack; the manager
     *  ignores the source, but the legacy entry point wants it, so both are offered. */
    static function playSnd(id:String):Void {
        if (id == null || id == "") return;
        if (_root["暂停"] == true) return;
        var m:Object = _root.soundEffectManager;
        if (m != null && typeof m.playSound == "function") {
            m.playSound(id, "武器");
            return;
        }
        var f:Function = _root["播放音效"];
        if (typeof f == "function") f(id, "武器");
    }

    /** The charge whine's carrier movie, loaded once on boot (or lazily on the first hold if
     *  the boot-time load was raced). It is a plain empty clip on the main timeline; the
     *  movie's own root script leaves cfxStart/cfxStop/cfxPos on it. */
    static function chargeLib():Object {
        var list:Object = _root.__cfxChargeLibs;
        if (list != null) return list;
        list = [];
        _root.__cfxChargeLibs = list;
        var host:MovieClip = _root;
        var i:Number = 0;
        for (i = 0; i < CfxSbcPatch.CHARGE_LIBS.length; i++) {
            // Both candidates are pulled: a relative URL can resolve against the main movie
            // (resources/) or against this loader (resources/scripts/), and only one of the
            // two paths exists on disk. The one that loads is the one that answers.
            var m:Object = host.createEmptyMovieClip("__cfxChargeLib" + i, host.getNextHighestDepth());
            m.loadMovie(String(CfxSbcPatch.CHARGE_LIBS[i]));
            list.push(m);
        }
        return list;
    }

    /** Kick off the whine. Returns false when the movie is not ready yet, which is the
     *  caller's cue to use the one-shot sample on the audio wire instead. */
    static function chargeOn():Boolean {
        var list:Object = _root.__cfxChargeLibs;
        if (list == null) list = CfxSbcPatch.chargeLib();
        var i:Number = 0;
        for (i = 0; i < list.length; i++) {
            var mv:Object = list[i];
            if (mv != null && typeof mv.cfxStart == "function") {
                mv.cfxStart();
                CfxSbcPatch.noteCharge("lib" + i);
                return true;
            }
        }
        return false;
    }

    /** Which way the whine is being carried, recorded once so a report can tell a working
     *  charge movie from the one-shot fallback without guessing from the audio. */
    static function noteCharge(state:String):Void {
        if (CfxSbcPatch.chargeNote == state) return;
        CfxSbcPatch.chargeNote = state;
        try {
            var so:Object = SharedObject.getLocal("cfxSbcSnd");
            so.data.state = state;
            so.flush();
        } catch (e:Error) {
        }
    }

    static function chargeOff():Void {
        var list:Object = _root.__cfxChargeLibs;
        if (list == null) return;
        var i:Number = 0;
        for (i = 0; i < list.length; i++) {
            var mv:Object = list[i];
            if (mv != null && typeof mv.cfxStop == "function") mv.cfxStop();
        }
    }

    // ------------------------------------------------------------------ roll audio

    /** The rolling shell's roar. It is a loop, and the wire cannot loop or stop, so it is
     *  carried by the same tiny movie as the charge whine (sounds/cfx/charge.swf) and driven
     *  by its own Sound object there. Fallback, if that movie never arrived: the one-shot
     *  sample on the wire, which at least marks the roll once. */
    static function rollOn(st:Object):Void {
        if (st == null || st.rollSnd == true) return;
        st.rollSnd = true;
        var list:Object = _root.__cfxChargeLibs;
        if (list == null) list = CfxSbcPatch.chargeLib();
        var i:Number = 0;
        for (i = 0; i < list.length; i++) {
            var mv:Object = list[i];
            if (mv != null && typeof mv.cfxRollStart == "function") {
                mv.cfxRollStart();
                return;
            }
        }
        CfxSbcPatch.playSnd(CfxSbcPatch.SND_ROLL);
    }

    static function rollOff(st:Object):Void {
        if (st == null || st.rollSnd != true) return;
        st.rollSnd = false;
        var list:Object = _root.__cfxChargeLibs;
        if (list == null) return;
        var i:Number = 0;
        for (i = 0; i < list.length; i++) {
            var mv:Object = list[i];
            if (mv != null && typeof mv.cfxRollStop == "function") mv.cfxRollStop();
        }
    }

    /** Charge whine and the top-of-charge auto shot. The controller counts its own charge
     *  frames (one per played frame, per its stage table), so the cue frames below are in the
     *  same clock the stages use and need no timers of their own.
     *
     *  The whine itself is one continuous sample covering the whole window: it is started
     *  once when the hold begins and never re-triggered, so there is nothing to stutter. The
     *  only job here is to stop it the moment the hold ends (release, cancel or the auto
     *  shot). */
    static function chargeTick(ctl:Object):Void {
        var unit:Object = ctl.unit;
        if (unit == null) return;
        var s:Object = ctl.__cfxCharge;
        if (ctl.charging != true) {
            if (s != null) {
                if (s.live == true) CfxSbcPatch.chargeOff();
                s.live = false;
                s.fired = false;
            }
            return;
        }
        if (_root["暂停"] == true) return;
        var frames:Number = Number(ctl.chargeFrames);
        if (!(frames > 0)) return;
        var prev:Number = (s == null) ? 0 : Number(s.frames);
        // 2026-12-15: continuous fire. After the stage-3 auto shot the held key starts a brand
        // new charge next frame (chargeFrames restarts at 1 while the old record still says 45).
        // Treat a frame-count rollback as a fresh hold: restart the whine and clear `fired` so
        // the second volley can auto-fire again. (Before this, `fired` stayed true until key-up.)
        if (s == null || frames < prev
                || (s.fired != true && (s.live != true || frames < Number(s.frames)))) {
            // A fresh hold (or one restarted after a stage reset): start the whine again from
            // the top. Nothing else ever (re)starts it, so the hold stays seamless. If a copy
            // is somehow still running (a frame clock reset while held), cut it first —
            // two overlapping whines is exactly the racket this avoids.
            if (s != null && s.live == true) CfxSbcPatch.chargeOff();
            s = ctl.__cfxCharge = {live:true, frames:frames, fired:false, wire:false};
            if (!CfxSbcPatch.chargeOn()) {
                s.wire = true;
                CfxSbcPatch.noteCharge("wire");
                CfxSbcPatch.playSnd(CfxSbcPatch.SND_CHARGE_FALLBACK);
            }
            return;
        }
        s.frames = frames;
        if (s.fired != true && frames >= CfxSbcPatch.autoFireFrame(ctl)) {
            s.fired = true;
            CfxSbcPatch.autoFire(ctl);
        }
    }

    /** Frame a held charge fires on: the exact frame the controller reaches its top stage, so
     *  a full charge (45 frames, 1.5 s at 30 fps) shoots the instant it tops out with no
     *  extra wait. Falls back to AUTO_FIRE_AT only if the controller's stage table is unreadable. */
    static function autoFireFrame(ctl:Object):Number {
        var top:Number = Number(ctl.stage3Frames);
        if (isFinite(top) && top > 0) return top;
        return CfxSbcPatch.AUTO_FIRE_AT;
    }

    /** Drop the engine's semi-auto release lock on the primary lane. `ShootCore` arms it for
     *  singleshoot weapons and only clears it once `动作A` reads false (or via its poll task);
     *  an auto shot fires while the player is still holding the key, so without this the next
     *  shot is refused at `startShooting`'s semiLock check. Mirrors `_cleanupSemiLock`. */
    static function releaseSemiLock(unit:Object):Void {
        if (unit == null) return;
        var SC:Object = CfxSbcPatch.pkg("org.flashNight.arki.unit.Action.Shoot.ShootCore");
        var ECM:Object = CfxSbcPatch.pkg("org.flashNight.neur.ScheduleTimer.EnhancedCooldownWheel");
        if (SC == null || ECM == null) {
            CfxSbcPatch.flow("L noclass");
            return;
        }
        var wheel:Object = null;
        try {
            wheel = ECM["I"]();
        } catch (e0:Error) {
            wheel = null;
        }
        if (wheel == null) {
            CfxSbcPatch.flow("L nowheel");
            return;
        }
        var params:Object = SC["primaryParams"];
        var taskName:String = (params != null && params["taskName"] != null)
            ? String(params["taskName"]) : "keepshooting";
        var lockProp:String = "_semiLock_" + taskName;
        var mode:String = "none";
        try {
            var fn:Function = SC["_cleanupSemiLock"];
            if (typeof fn == "function") {
                fn.call(SC, unit, wheel, lockProp);
                mode = "fn";
            }
        } catch (e1:Error) {
            mode = "err";
        }
        if (mode != "fn" || CfxSbcPatch.hasVal(unit, lockProp)) {
            var owner:Object = unit[lockProp + "_owner"];
            if (owner != null) {
                try {
                    if (owner["pendingId"] != null) wheel["removeTask"](owner["pendingId"]);
                } catch (e2:Error) {}
                try {
                    if (owner["pollId"] != null) wheel["removeTask"](owner["pollId"]);
                } catch (e3:Error) {}
            }
            delete unit[lockProp + "_owner"];
            var val = unit[lockProp];
            if (val != null) {
                if (typeof val == "number") {
                    try {
                        wheel["removeTask"](val);
                    } catch (e4:Error) {}
                }
                delete unit[lockProp];
            }
            mode = mode + "+fb";
        }
        CfxSbcPatch.flow("L " + mode + " left=" + CfxSbcPatch.hasVal(unit, lockProp)
            + " owner=" + CfxSbcPatch.hasVal(unit, lockProp + "_owner"));
    }

    /** Fire the top stage the way the controller fires on release, but without a release:
     *  the shot is committed through the same path (pending shot + commitRelease), the key is
     *  projected as up for that one call, and the hold is then left free so a held key rolls
     *  straight into the next charge (continuous fire). */
    static function autoFire(ctl:Object):Void {
        var unit:Object = ctl.unit;
        if (unit == null || ctl.committing == true || ctl.pendingShot != null) return;
        if (typeof ctl.commitRelease != "function" || typeof ctl.clearChargeVisual != "function") return;
        var stages:Array = ctl.stages;
        if (stages == null || stages.length < 2) return;
        var stage:Object = stages[3];
        if (stage == null) stage = stages[stages.length - 1];
        // 2026-12-15: continuous fire. The SBC is flagged singleshoot, so every shot arms the
        // engine's semi-auto lock (`_semiLock_keepshooting`), which only unlocks after 动作A is
        // seen released for a poll. A held trigger keeps 动作A true forever, so that lock was
        // silently refusing every shot after the first auto shot. Drop the lock (and its wheel
        // tasks) right before committing so a held key can chain fired shots.
        CfxSbcPatch.releaseSemiLock(unit);
        ctl.pendingShot = stage;
        ctl.clearChargeVisual();
        // 2026-12-15: allow continuous fire. The old `waitForRelease = true` parked the held key
        // until the player let go, which made a full charge a one-shot-per-click affair.
        ctl.waitForRelease = false;
        // Passive input additionally gates a new charge on the press counter; drop that floor
        // too so the same hold re-arms the next charge.
        CfxSbcPatch.allowHeldRecharge(ctl);
        // The shot is on its way: the whine has to die here, not on the eventual key-up,
        // because after an auto shot the controller keeps the hold until the player lets go.
        CfxSbcPatch.chargeOff();
        var charge:Object = ctl.__cfxCharge;
        if (charge != null) charge.live = false;
        var ok:Boolean = CfxSbcPatch.tryCommit(ctl, unit);
        CfxSbcPatch.flow("F ok=" + ok + " gest=" + (ctl.gesture != null)
            + " pend=" + (ctl.pendingShot != null)
            + " 状态=" + String(unit["状态"]) + " A=" + String(unit["动作A"])
            + " 主=" + String(unit["主手射击中"])
            + " lock=" + CfxSbcPatch.hasVal(unit, "_semiLock_keepshooting")
            + " pa=" + (_root.GameInput != null && _root.GameInput.passiveActive === true)
            + " floor=" + ctl.pressFloor + " shot=" + String(unit["长枪"].value.shot));
    }

    // ------------------------------------------------------------------ shell arming

    /** Scale that makes the authored 149 px shell read as SHELL_RATIO of the shooter's
     *  rendered height. Falls back to 1:1 when the body clip is not measurable yet. */
    static function shellScale(shooter:Object):Number {
        var h:Number = 0;
        if (shooter != null) {
            var cached:Number = Number(shooter.__cfxSbcBodyH);
            var aiming:Boolean = CfxSbcPatch.isAiming(shooter);
            var man:Object = shooter.man;
            if (man != null) h = Number(man._height);
            if (!(h > 20)) h = Number(shooter._height);
            // 2026-12-15: aiming up/down enlarges the body clip's bbox (raised long gun), which
            // blew the shell up to SHELL_SCALE_MAX. Prefer the neutral height remembered while
            // not aiming; refresh it whenever a non-aimed measurement comes in.
            if (!aiming && h > 20 && h < 2000) {
                shooter.__cfxSbcBodyH = h;
            } else if (aiming && cached > 20) {
                h = cached;
            } else if (cached > 20 && h > cached * 1.3) {
                // Aimed before any neutral frame was seen: trust the smaller neutral memory.
                h = cached;
            }
        }
        if (!(h > 20)) return 1.0;
        var s:Number = (h * CfxSbcPatch.SHELL_RATIO) / CfxSbcPatch.SHELL_ART_H;
        if (s < CfxSbcPatch.SHELL_SCALE_MIN) s = CfxSbcPatch.SHELL_SCALE_MIN;
        if (s > CfxSbcPatch.SHELL_SCALE_MAX) s = CfxSbcPatch.SHELL_SCALE_MAX;
        return s;
    }

    static function applyShellScale(b:Object, st:Object):Void {
        var s:Number = st.scale;
        if (!(s > 0)) return;
        b._xscale = s * 100;
        b._yscale = s * 100;
    }

    /** The ball itself, one level down inside the shell symbol. Its art runs a free 12-frame
     *  spin loop, which is what made the shell look like it was rolling on the spot for ever:
     *  the animation kept turning after the shell had come to a dead stop on the floor.
     *  Stopping that loop leaves the ball under the patch's control, and the patch turns it by
     *  the distance actually covered. */
    static function bindBall(b:Object, st:Object):Void {
        var ball:Object = b["球体"];
        if (ball == null) return;
        ball.stop();
        ball._rotation = 0;
        st.ball = ball;
        st.spin = 0;
    }

    /** Turn the ball by how far it travelled: a sphere rolling without slipping turns
     *  dx / radius radians, so its surface speed matches the ground it covers and the spin
     *  dies with the shell instead of running on its own clock. */
    static function spinBall(b:Object, st:Object, dx:Number):Void {
        var ball:Object = st.ball;
        if (ball == null || !isFinite(dx) || dx == 0) return;
        var r:Number = CfxSbcPatch.halfHeight(b, st);
        if (!(r > 4)) return;
        var a:Number = Number(st.spin) + (dx / r) * 57.2957795;
        st.spin = a;
        ball._rotation = a % 360;
    }

    // ------------------------------------------------------------------ exhaust

    /** The shell draws its own exhaust trail. The authored 烈焰层 is a three-frame still
     *  driven by an onEnterFrame from the symbol's own timeline, and it lives *inside* the
     *  shell symbol — so it turns with the sprite's aim rotation and always points the same
     *  way relative to the barrel. That is the "fixed" fire: it never leans, never streams,
     *  and a lobbed shot looks exactly like a flat one. It is taken out here, and `step`
     *  keeps taking it out if the symbol's two-frame timeline ever places it again. */
    static function killStillFlame(b:Object):Boolean {
        // The authored flame is a *timeline* child of the shell symbol, and removeMovieClip
        // does nothing to those -- it only reclaims clips created at run time. Measured
        // against the real artwork: the clip stays attached and keeps drawing. Blanking it is
        // the only lever there is, and it holds: the symbol has no onEnterFrame of its own
        // (its charge hook is overridden at spawn), so nothing turns it back on. unloadMovie
        // empties the clip as well, which also stops it from drawing the frame it is parked
        // on, and the alpha is re-applied every frame in case the two-frame timeline ever
        // places a fresh copy.
        var f:Object = b["烈焰层"];
        if (f == null) return false;
        f._visible = false;
        f._alpha = 0;
        if (f.__cfxKilled != true) {
            f.__cfxKilled = true;
            f.onEnterFrame = null;
            try {
                f.unloadMovie();
            } catch (e:Error) {
            }
        }
        return true;
    }

    // The trail is drawn, not attached: no library fire is used any more. One silhouette is
    // built every frame from a centreline that bends with the shell's motion plus two edges
    // whose width follows a taper and whose outline is a sum of drifting sines. Nine nested
    // copies of it — widest and dimmest outside, narrowest and hottest in the middle — read
    // as a white core, a yellow body and a ragged red edge, which is what flame actually is:
    // a temperature gradient, not a flat shape.
    //
    // Two things make it live instead of looking pasted on. The silhouette is rebuilt from
    // the frame counter on every single frame, so the edges boil and the tail lashes; and
    // the whole plume is turned by the velocity the shell is carrying *that* frame, in the
    // bullet layer's own screen space — never by the aim rotation the engine stamps on the
    // shell sprite, which is what made the old fire look glued to the barrel.
    //
    // The group sits under the shell, so the ball occludes the root of the fire and the
    // flame reads as coming out of it instead of being laid beside it. A warm halo goes
    // with it, which is what lights the stone at the back the way a real fire would.

    static var FIRE_ART_R:Number = 74.5;    // ball radius in the shell art, px at 100%
    static var FIRE_TAIL_MID:Number = 2.60; // plume length in ball radii, stages 1-2
    static var FIRE_TAIL_HOT:Number = 3.20; // ... and at full charge
    // Absolute ceiling on the plume, in px. The shell is scaled off the body (up to 205%),
    // and the tail is measured in ball radii, so at the top of that range the old numbers
    // painted a 600 px sheet of fire: the ball vanished inside it and the whole blast read
    // as one orange block. A hard length cap keeps the flame a flame at any body size.
    static var FIRE_TAIL_MAX_MID:Number = 340;
    static var FIRE_TAIL_MAX_HOT:Number = 420;
    static var FIRE_EDGE_N:Number = 26;     // points per side of a shell
    static var FIRE_BASE_U:Number = 0.30;   // plume root, radii behind the ball's centre
    static var FIRE_PROF_A:Number = 0.70;
    static var FIRE_PROF_B:Number = 0.50;
    static var FIRE_NOISE:Number = 0.36;
    static var FIRE_ROLL_TILT:Number = 18;  // degrees the tail lifts while rolling
    static var FIRE_SPEED_REF:Number = 30;  // px/frame that counts as full speed
    static var FIRE_SPARK_N:Number = 10;
    // A trail clip is only valid while its shell keeps redrawing it. If the engine reclaims
    // the shell without another step ever arriving, the clip would sit in the bullet layer
    // for ever -- the "two ribbons of fire hanging in mid-air with no cannonball" frame.
    static var FIRE_LIFETIME:Number = 260;  // ms a clip may outlive its last redraw
    static var FIRE_HUG_N:Number = 14;      // points along one rim-lick crescent
    // widen, alpha 0-100, colour, length factor — outer shell first
    static var FIRE_SHELLS:Array = [
        [1.22, 14, 0xFF3A04, 1.00],
        [1.10, 21, 0xFF4C0A, 0.99],
        [0.93, 32, 0xFF6010, 0.96],
        [0.79, 48, 0xFF761A, 0.92],
        [0.66, 58, 0xFF9028, 0.87],
        [0.54, 70, 0xFFAC3E, 0.76],
        [0.43, 82, 0xFFC860, 0.62],
        [0.32, 94, 0xFFE494, 0.46],
        [0.21, 100, 0xFFF8D4, 0.30]
    ];
    // The tongues that climb around the ball's silhouette, one row per side.
    // lateral offset (radii), angle off the flight axis (rad), length (radii),
    // width (radii), alpha 0-100, body colour, cooled colour
    static var FIRE_WRAP:Array = [
        [1.00, 1.15, 1.05, 0.095, 40, 0xFF6E18, 0x8E1404],
        [1.03, 1.44, 0.88, 0.080, 33, 0xFF8828, 0x9E1A02],
        [0.97, 1.72, 0.72, 0.066, 26, 0xFFA43E, 0xAC2206]
    ];
    static var fireSeq:Number = 0;
    static var fxX:Array = null;   // scratch, one entry per outline point
    static var fxY:Array = null;
    static var fwW:Array = null;
    static var fwB:Array = null;


    static function dropClip(c:Object):Void {
        if (c == null) return;
        if (typeof c.removeMovieClip != "function") return;
        try {
            c.removeMovieClip();
        } catch (e:Error) {
        }
    }

    static function fireInit():Void {
        CfxSbcPatch.fxX = [];
        CfxSbcPatch.fxY = [];
        CfxSbcPatch.fwW = [];
        CfxSbcPatch.fwB = [];
        var i:Number = 0;
        var cap:Number = CfxSbcPatch.FIRE_EDGE_N;
        if (cap < 2 * CfxSbcPatch.FIRE_HUG_N + 1) cap = 2 * CfxSbcPatch.FIRE_HUG_N + 1;
        for (i = 0; i <= cap; i++) {
            CfxSbcPatch.fxX.push(0);
            CfxSbcPatch.fxY.push(0);
            CfxSbcPatch.fwW.push(0);
            CfxSbcPatch.fwB.push(0);
        }
    }

    /** Outline noise: three sines at different rates, drifting with the frame counter. */
    static function fireEdge(s:Number, k:Number, amp:Number):Number {
        return (0.52 * Math.sin(7.3 * s + k)
            + 0.31 * Math.sin(13.9 * s + 2.3 * k)
            + 0.17 * Math.sin(23.7 * s + 3.7 * k)) * amp;
    }

    /** One polygon of the halo the fire throws on the stone. Drawn once at radius 100. */
    static function fireHalo(mc:Object):Void {
        var mtx:Object = {matrixType: "box", x: -100, y: -100, w: 200, h: 200, r: 0};
        try {
            mc.beginGradientFill("radial", [0xFF8428, 0xFF8428, 0xFF8428, 0xFF8428],
                [30, 20, 8, 0], [0, 90, 175, 255], mtx, "pad", "rgb", 0);
        } catch (eHalo:Error) {
            mc.beginFill(0xFF8428, 8);
        }
        var i:Number = 0;
        var a:Number = 0;
        for (i = 0; i <= 16; i++) {
            a = i / 16 * 6.2831853;
            if (i == 0) mc.moveTo(Math.cos(a) * 100, Math.sin(a) * 100);
            else mc.lineTo(Math.cos(a) * 100, Math.sin(a) * 100);
        }
        mc.endFill();
    }

    /** One ember, drawn once at radius 1 and then moved and scaled. */
    static function fireEmber(mc:Object):Void {
        mc.beginFill(0xFFD48C, 100);
        var i:Number = 0;
        var a:Number = 0;
        for (i = 0; i <= 10; i++) {
            a = i / 10 * 6.2831853;
            if (i == 0) mc.moveTo(Math.cos(a), Math.sin(a));
            else mc.lineTo(Math.cos(a), Math.sin(a));
        }
        mc.endFill();
    }

    /** Each trail clip carries the redraw timestamp of its owner and takes itself out when it
     *  goes stale. Invisible: it never touches the drawing, only removes orphaned clips. */
    static function watchTrail(clip:Object, fire:Object):Void {
        if (clip == null) return;
        clip.__cfxOwner = fire;
        clip.onEnterFrame = function():Void {
            var owner:Object = this.__cfxOwner;
            var shell:Object = (owner == null) ? null : owner.shell;
            // The shell leaving the stage is not a timer question: the moment the ball is
            // reclaimed (engine cull, map hit, scene teardown) its fire has to go with it,
            // otherwise the plume hangs in mid-air as two ribbons of orange -- the exact
            // frame where "the cannonball disappeared".
            if (owner == null || shell == null || shell._parent == null
                || getTimer() - Number(owner.now) > CfxSbcPatch.FIRE_LIFETIME) {
                this.onEnterFrame = null;
                this.__cfxOwner = null;
                this.removeMovieClip();
            }
        };
    }

    static function bindFire(b:Object, st:Object):Void {
        CfxSbcPatch.killStillFlame(b);
        // The symbol's own sync hook would keep poking the clip that is gone.
        b.syncChargeVisual = function(stage:Number):Void {
        };
        CfxSbcPatch.killFire(st);
        var row:Number = Number(st.stage);
        if (!(row > 0)) return;          // the uncharged shot flies cold
        var host:Object = b._parent;
        if (host == null) return;
        if (typeof host.createEmptyMovieClip != "function") return;
        if (typeof host.getNextHighestDepth != "function") return;
        if (CfxSbcPatch.fxX == null) CfxSbcPatch.fireInit();
        var seq:Number = CfxSbcPatch.fireSeq;
        CfxSbcPatch.fireSeq = seq + 1;
        var body:Object = null;
        try {
            body = host.createEmptyMovieClip("__cfxSbcFire" + seq, host.getNextHighestDepth());
        } catch (e:Error) {
            body = null;
        }
        if (body == null) return;
        body.blendMode = "add";
        var glow:Object = null;
        try {
            glow = host.createEmptyMovieClip("__cfxSbcHalo" + seq, host.getNextHighestDepth());
        } catch (e2:Error) {
            glow = null;
        }
        if (glow != null) {
            glow.blendMode = "add";
            CfxSbcPatch.fireHalo(glow);
        }
        var dots:Array = [];
        var i:Number = 0;
        var d:Object = null;
        for (i = 0; i < CfxSbcPatch.FIRE_SPARK_N; i++) {
            d = null;
            try {
                d = host.createEmptyMovieClip("__cfxSbcSpark" + seq + "_" + i,
                    host.getNextHighestDepth());
            } catch (e3:Error) {
                d = null;
            }
            if (d != null) {
                d.blendMode = "add";
                CfxSbcPatch.fireEmber(d);
                dots.push(d);
            }
        }
        var fire:Object = {body: body, glow: glow, dots: dots, t: 0, now: getTimer(),
            shell: b, seed: (seq % 7) * 1.37 + 0.5};
        st.fire = fire;
        // Watchdogs only: they remove a clip that the shell stops redrawing, they never
        // change a single vertex of it.
        CfxSbcPatch.watchTrail(body, fire);
        CfxSbcPatch.watchTrail(glow, fire);
        // Everything goes under the shell, so the ball covers the root of the plume.
        if (typeof body.swapDepths == "function") {
            try {
                body.swapDepths(b);
            } catch (e4:Error) {
            }
        }
        if (glow != null && typeof glow.swapDepths == "function") {
            try {
                glow.swapDepths(b);
            } catch (e5:Error) {
            }
        }
        for (i = 0; i < dots.length; i++) {
            CfxSbcPatch.watchTrail(dots[i], fire);
            if (typeof dots[i].swapDepths == "function") {
                try {
                    dots[i].swapDepths(b);
                } catch (e6:Error) {
                }
            }
        }
        CfxSbcPatch.fire(b, st, Number(b.xmov), Number(b.ymov));
    }

    static function killFire(st:Object):Void {
        if (st == null) return;
        var fire:Object = st.fire;
        st.fire = null;
        if (fire == null) return;
        if (fire.body != null) fire.body.__cfxOwner = null;
        if (fire.glow != null) fire.glow.__cfxOwner = null;
        CfxSbcPatch.dropClip(fire.body);
        CfxSbcPatch.dropClip(fire.glow);
        var dots:Array = fire.dots;
        if (dots == null) return;
        var i:Number = 0;
        for (i = 0; i < dots.length; i++) CfxSbcPatch.dropClip(dots[i]);
    }

    /** One shell of the plume. The outline is rebuilt from scratch: `s` runs 0 at the root
     *  to 1 at the tip, the axis bends, the width tapers, and both edges carry noise. The
     *  fill is a length gradient in the same colour, so the flame cools as it streams. */
    static function fireShell(mc:Object, bx:Number, by:Number, R:Number, L:Number,
                              deg:Number, t:Number, seed:Number, widen:Number,
                              taper:Number, noise:Number, u0:Number,
                              col:Number, col2:Number, alpha:Number):Void {
        var n:Number = CfxSbcPatch.FIRE_EDGE_N;
        var ca:Number = Math.cos(deg);
        var sa:Number = Math.sin(deg);
        var tk:Number = t * 0.085 + seed;
        var span:Number = L - u0;
        if (!(span > 1)) span = 1;
        var i:Number = 0;
        var s:Number = 0;
        var bend:Number = 0;
        var prof:Number = 0;
        var w:Number = 0;
        var u:Number = 0;
        for (i = 0; i <= n; i++) {
            s = i / n;
            bend = (Math.sin(t * 0.055 + seed) * 0.13
                + Math.sin(t * 0.121 + seed * 2.1) * 0.05) * L * Math.pow(s, 1.5);
            prof = Math.pow(1 - s, taper)
                * (CfxSbcPatch.FIRE_PROF_A
                   + CfxSbcPatch.FIRE_PROF_B * Math.sin(Math.min(s * 2.3, 1) * 1.5707963));
            // Root pinch. Left alone the widest point of the plume is s = 0, which draws a
            // straight, full-width cut across the back of the fire. When the ball does not
            // quite cover that cut the result is a hard vertical edge and the whole trail
            // reads as a rectangle of orange. Pulling the width to zero at the root makes the
            // silhouette a teardrop, so there is no straight edge to see.
            prof = prof * Math.min(1, s * 3.4);
            w = R * widen * prof;
            CfxSbcPatch.fwW[i] = w;
            CfxSbcPatch.fwB[i] = bend;
            u = -(u0 + span * s);
            var off:Number = bend - w + CfxSbcPatch.fireEdge(s, tk, w * noise);
            CfxSbcPatch.fxX[i] = bx + u * ca - off * sa;
            CfxSbcPatch.fxY[i] = by + u * sa + off * ca;
            if (CfxSbcDiag.act == true) {
                CfxSbcDiag.pt(CfxSbcPatch.fxX[i], CfxSbcPatch.fxY[i]);
            }
        }
        var a1:Number = alpha * 1.35;
        if (a1 > 100) a1 = 100;
        var a2:Number = alpha * 1.25;
        if (a2 > 100) a2 = 100;
        var a3:Number = alpha * 0.99;
        var a4:Number = alpha * 0.74;
        var a5:Number = alpha * 0.53;
        var mtx:Object = {matrixType: "box", x: bx + u0 * ca, y: by + u0 * sa,
            w: span, h: R * 1.2, r: deg + 3.14159265};
        // Flat base first, then the length gradient on top. The player can take a gradient
        // call and still paint nothing from it -- silently, with no exception -- which is
        // why the "if it threw, go flat" guard never fired: every gradient-filled shell
        // vanished while the plain-filled rim crescents stayed on screen, leaving exactly
        // the thin band hugging the ball. A flat copy of the same silhouette under it makes
        // the plume render either way; where the gradient is honoured it still rides on top
        // at its old alphas, so the composite is the one that was accepted.
        var flatA:Number = alpha * 0.92;
        if (flatA > 100) flatA = 100;
        if (flatA < 5) flatA = 5;
        mc.beginFill(col, flatA);
        CfxSbcPatch.fireShellPath(mc, bx, by, ca, sa, u0, span, tk, noise, n);
        mc.endFill();
        if (CfxSbcDiag.gradDead != true) {
            var styled:Boolean = false;
            try {
                mc.beginGradientFill("linear",
                    [col, col, col2, col2, col2, col2],
                    [a1, a2, a3, a4, a5, 0],
                    [0, 56, 115, 173, 219, 255], mtx, "pad", "rgb", 0);
                styled = true;
            } catch (eFill:Error) {
                CfxSbcDiag.gradDead = true;
                CfxSbcDiag.gradNote = String(eFill.message);
            }
            if (styled == true) {
                CfxSbcPatch.fireShellPath(mc, bx, by, ca, sa, u0, span, tk, noise, n);
                mc.endFill();
            }
        }
    }

    /** The plume outline: the front edge straight from the pre-built point arrays, then
     *  back along the other edge to close it. Split out so the flat base and the gradient
     *  paint the identical shape (and the tip closes to a point either way). */
    static function fireShellPath(mc:Object, bx:Number, by:Number, ca:Number, sa:Number,
                                  u0:Number, span:Number, tk:Number, noise:Number,
                                  n:Number):Void {
        var i:Number = 0;
        var s:Number = 0;
        var u:Number = 0;
        var off2:Number = 0;
        mc.moveTo(CfxSbcPatch.fxX[0], CfxSbcPatch.fxY[0]);
        for (i = 1; i <= n; i++) mc.lineTo(CfxSbcPatch.fxX[i], CfxSbcPatch.fxY[i]);
        for (i = n; i >= 0; i--) {
            s = i / n;
            u = -(u0 + span * s);
            off2 = CfxSbcPatch.fwB[i] + CfxSbcPatch.fwW[i]
                + CfxSbcPatch.fireEdge(s, tk + 11.7, CfxSbcPatch.fwW[i] * noise);
            mc.lineTo(bx + u * ca - off2 * sa, by + u * sa + off2 * ca);
        }
    }

    /** One crescent of fire riding the ball's rim: rooted at the tail side and sweeping
     *  round the silhouette toward the nose, thinning to a point. This is what makes the
     *  plume read as swallowing the ball instead of trailing a clean sphere. Drawn under
     *  the ball like the rest of the plume, so only the part outside the rim shows. */
    static function fireHug(mc:Object, bx:Number, by:Number, R:Number, deg:Number,
                            t:Number, seed:Number, side:Number, span0:Number,
                            span1:Number, r0:Number, thick:Number,
                            col:Number, alpha:Number):Void {
        var n:Number = CfxSbcPatch.FIRE_HUG_N;
        var i:Number = 0;
        var s:Number = 0;
        var ph:Number = 0;
        var a:Number = 0;
        var wob:Number = 0;
        var ro:Number = 0;
        var ri:Number = 0;
        var ca:Number = 0;
        var sa:Number = 0;
        for (i = 0; i <= n; i++) {
            s = i / n;
            ph = span0 + (span1 - span0) * s;
            a = deg + side * ph;
            wob = 0.055 * Math.sin(13 * s + t * 0.11 + seed)
                + 0.03 * Math.sin(29 * s + seed * 2.3);
            ro = R * (1.0 + thick * Math.pow(1 - s, 0.9)
                + wob * (0.4 + 0.6 * (1 - s)));
            ri = R * (r0 - 0.10 * s + wob * 0.3);
            ca = Math.cos(a);
            sa = Math.sin(a);
            CfxSbcPatch.fxX[i] = bx + ca * ro;
            CfxSbcPatch.fxY[i] = by + sa * ro;
            if (CfxSbcDiag.act == true) CfxSbcDiag.pt(CfxSbcPatch.fxX[i], CfxSbcPatch.fxY[i]);
            CfxSbcPatch.fxX[n + 1 + i] = bx + ca * ri;
            CfxSbcPatch.fxY[n + 1 + i] = by + sa * ri;
        }
        mc.beginFill(col, alpha);
        mc.moveTo(CfxSbcPatch.fxX[0], CfxSbcPatch.fxY[0]);
        for (i = 1; i <= n; i++) mc.lineTo(CfxSbcPatch.fxX[i], CfxSbcPatch.fxY[i]);
        for (i = n; i >= 0; i--) {
            mc.lineTo(CfxSbcPatch.fxX[n + 1 + i], CfxSbcPatch.fxY[n + 1 + i]);
        }
        mc.endFill();
    }

    /** Fire peeking around the shell's own silhouette: a fan of thin tongues rooted behind
     *  the ball on both flanks, so only their tips show past its edge and the fire reads as
     *  having the ball inside it rather than behind it. Three rows a side, the outermost
     *  row leaning round the rim hardest, so the rim looks licked instead of outlined. */
    static function fireWrap(mc:Object, bx:Number, by:Number, R:Number, L:Number,
                             deg:Number, t:Number, seed:Number):Void {
        var rows:Array = CfxSbcPatch.FIRE_WRAP;
        var ca:Number = Math.cos(deg);
        var sa:Number = Math.sin(deg);
        var pa:Number = Math.cos(deg + 1.5707963);
        var pb:Number = Math.sin(deg + 1.5707963);
        var i:Number = 0;
        var j:Number = 0;
        var side:Number = 0;
        var row:Array = null;
        var px:Number = 0;
        var py:Number = 0;
        var ln:Number = 0;
        for (i = 0; i < rows.length; i++) {
            row = rows[i];
            for (j = 0; j < 2; j++) {
                side = (j == 0) ? -1 : 1;
                px = bx - ca * R * 0.40 + pa * R * Number(row[0]) * side;
                py = by - sa * R * 0.40 + pb * R * Number(row[0]) * side;
                ln = R * Number(row[2]) * (0.94 + 0.10 * Math.sin(t * 0.19 + i * 2.3));
                CfxSbcPatch.fireShell(mc, px, py, R, ln, deg + side * Number(row[1]), t,
                    seed + i * 7.1 + j * 1.7, Number(row[3]), 1.10, 0.45, 0.0,
                    Number(row[5]), Number(row[6]), Number(row[4]));
            }
        }
    }

    /** Put the fire on the shell for this frame. Direction comes from the velocity the
     *  shell is actually carrying, so a lob trails its fire down and a falling shell drags
     *  its tail above it; a rolling shell gets a few extra degrees so the fire lifts off the
     *  floor instead of painting into it. */
    static function fire(b:Object, st:Object, vx:Number, vy:Number):Void {
        var fire:Object = st.fire;
        if (fire == null) return;
        var body:Object = fire.body;
        if (body == null || body._parent == null) {
            CfxSbcPatch.killFire(st);
            return;
        }
        var sp:Number = Math.sqrt(vx * vx + vy * vy);
        if (!isFinite(sp)) sp = 0;
        var deg:Number;
        if (sp > 0.2) {
            deg = Math.atan2(vy, vx);
        } else {
            deg = (Number(st.stepX) < 0) ? 3.14159265 : 0;
        }
        // Rolling: spin the drawing frame so the tail lifts off the floor it is grinding
        // along instead of painting into it (screen y is down, so this is a positive turn).
        // The lift has to follow the direction of the grind: a fixed positive turn lifts the
        // tail going right and buries it going left.
        if (st.phase == "roll") {
            var tilt:Number = CfxSbcPatch.FIRE_ROLL_TILT;
            if (Number(vx) < 0) tilt = -tilt;
            deg = deg + tilt * 0.0174532925;
        }

        var k:Number = Number(st.scale);
        if (!(k > 0)) k = 1;
        var R:Number = CfxSbcPatch.FIRE_ART_R * k;
        var spd:Number = sp / CfxSbcPatch.FIRE_SPEED_REF;
        if (!isFinite(spd) || spd < 0) spd = 0;
        if (spd > 1) spd = 1;
        var gain:Number = 0.55 + 0.45 * spd;
        var hot:Boolean = Number(st.stage) >= 2;
        var len:Number = R * (hot ? CfxSbcPatch.FIRE_TAIL_HOT
            : CfxSbcPatch.FIRE_TAIL_MID) * gain;
        var cap:Number = hot ? CfxSbcPatch.FIRE_TAIL_MAX_HOT : CfxSbcPatch.FIRE_TAIL_MAX_MID;
        if (len > cap) len = cap;
        var bx:Number = Number(b._x);
        var by:Number = Number(b._y);
        fire.t = Number(fire.t) + 1;
        fire.now = getTimer();
        var t:Number = Number(fire.t);
        var seed:Number = Number(fire.seed);

        // The engine re-depths bullets while they travel. If it ever leaves the trail above
        // the shell, the ball disappears inside its own fire -- put the shell back on top.
        if (body._parent === b._parent && typeof body.getDepth == "function"
            && typeof b.getDepth == "function") {
            if (Number(body.getDepth()) > Number(b.getDepth())) {
                try {
                    body.swapDepths(b);
                } catch (eD:Error) {
                }
            }
        }

        body.clear();
        if (st.diag == true) CfxSbcDiag.start();
        var i:Number = 0;
        var row:Array = null;
        // Rim fire first: broad dim crescent, then a hot thin one inset, on both flanks.
        CfxSbcPatch.fireHug(body, bx, by, R, deg, t, seed, 1,
            3.02, 1.46, 0.95, 0.21, 0xFF681A, 42);
        CfxSbcPatch.fireHug(body, bx, by, R, deg, t, seed + 3.7, -1,
            3.02, 1.46, 0.95, 0.21, 0xFF681A, 42);
        CfxSbcPatch.fireHug(body, bx, by, R, deg, t, seed + 8.1, 1,
            2.72, 1.70, 0.99, 0.12, 0xFFC064, 30);
        CfxSbcPatch.fireHug(body, bx, by, R, deg, t, seed + 12.3, -1,
            2.72, 1.70, 0.99, 0.12, 0xFFC064, 30);
        for (i = 0; i < CfxSbcPatch.FIRE_SHELLS.length; i++) {
            row = CfxSbcPatch.FIRE_SHELLS[i];
            CfxSbcPatch.fireShell(body, bx, by, R, len * Number(row[3]), deg, t,
                seed + i * 2.9, Number(row[0]), 1.12 + 0.05 * i,
                CfxSbcPatch.FIRE_NOISE - 0.02 * i, R * CfxSbcPatch.FIRE_BASE_U,
                Number(row[2]), Number(row[2]), Number(row[1]));
        }
        CfxSbcPatch.fireWrap(body, bx, by, R, len, deg, t, seed);

        // Halo: sat a little behind the ball so the stone's back is the part that lights up.
        var glow:Object = fire.glow;
        if (glow != null && glow._parent != null) {
            var sc:Number = R * 1.6;
            glow._xscale = sc;
            glow._yscale = sc;
            glow._x = bx - Math.cos(deg) * R * 0.62;
            glow._y = by - Math.sin(deg) * R * 0.62;
            glow._alpha = 100;
        }

        // Flight log: what the plume was told vs. what was actually pushed into the player.
        // The drawn extents are taken from the very points handed to moveTo/lineTo, and the
        // probe (patch/FireProbe.as) proves the player paints them: a big extent here means
        // the fire exists and something in the layer stack is covering it; a small one means
        // the shape was never built.
        CfxSbcDiag.act = false;
        if (st.diag == true && Number(st.diagFrame) < 20) {
            st.diagFrame = Number(st.diagFrame) + 1;
            var dW:Number = CfxSbcDiag.maxX - CfxSbcDiag.minX;
            var dH:Number = CfxSbcDiag.maxY - CfxSbcDiag.minY;
            var back:Number = bx - CfxSbcDiag.minX;
            var fwd:Number = CfxSbcDiag.maxX - bx;
            CfxSbcDiag.line("F" + st.diagId + " " + st.diagFrame
                + " x" + CfxSbcDiag.n1(bx) + " y" + CfxSbcDiag.n1(by)
                + " v" + CfxSbcDiag.n1(vx) + "," + CfxSbcDiag.n1(vy)
                + " d" + CfxSbcDiag.n1(deg * 57.2957795) + " R" + CfxSbcDiag.n1(R)
                + " L" + CfxSbcDiag.n1(len) + " pts" + CfxSbcDiag.pts
                + " box" + CfxSbcDiag.n1(dW) + "x" + CfxSbcDiag.n1(dH)
                + " back" + CfxSbcDiag.n1(back) + " fwd" + CfxSbcDiag.n1(fwd)
                + " " + String(st.phase)
                + " par" + ((body._parent == null) ? "0" : "1")
                + " d" + CfxSbcDiag.n1(Number(body.getDepth()))
                + "/" + CfxSbcDiag.n1(Number(b.getDepth())));
            if (Number(st.diagFrame) % 20 == 0) CfxSbcDiag.flush();
        }

        // Embers: drift back along the plume, dimming as they go.
        var dots:Array = fire.dots;
        if (dots == null) return;
        var n:Number = dots.length;
        var ca:Number = Math.cos(deg);
        var sa:Number = Math.sin(deg);
        var ph:Number = 0;
        var dd:Number = 0;
        var sw:Number = 0;
        var f:Number = 0;
        var dot:Object = null;
        for (i = 0; i < n; i++) {
            dot = dots[i];
            if (dot == null || dot._parent == null) continue;
            ph = (t * (0.016 + 0.005 * (i % 4)) + i * 0.137) % 1.0;
            dd = R * (0.6 + 3.0 * ph) * (0.65 + 0.35 * Math.sin(i * 2.7));
            sw = CfxSbcPatch.fireEdge(ph, i * 1.7 + t * 0.02, R * 0.62);
            dot._x = bx + (-dd) * ca - sw * sa;
            dot._y = by + (-dd) * sa + sw * ca;
            f = Math.pow(1 - ph, 1.3);
            dot._xscale = 100 * (1.4 + 2.6 * f);
            dot._yscale = dot._xscale;
            dot._alpha = 100 * Math.min(1, f * 1.2);
        }
    }

    // ------------------------------------------------------------------ ground line

    /** Move a screen y taken on the shooter's own timeline into the bullet layer's space.
     *  Both normally hang straight off gameworld, in which case the numbers are already
     *  comparable; the transform is only there for the odd nested case. */
    static function inShellSpace(b:Object, shooter:Object, y:Number):Number {
        if (!isFinite(y)) return y;
        var sp:Object = shooter._parent;
        var bp:Object = b._parent;
        if (sp == null || bp == null || sp === bp) return y;
        if (typeof sp.localToGlobal != "function" || typeof bp.globalToLocal != "function") return y;
        var pt:Object = {x:Number(shooter._x), y:y};
        try {
            sp.localToGlobal(pt);
            bp.globalToLocal(pt);
        } catch (e:Error) {
            return y;
        }
        var out:Number = Number(pt.y);
        return isFinite(out) ? out : y;
    }

    /** The line the shell has to come down on: the floor the shooter's feet stand on.
     *  `_y` of a unit is its ground contact point (the name label is drawn a body height
     *  above it, the jump code stores it as 起始Y), so it is the one number that matches
     *  what the player sees under the character. The bullet's own 轴坐标 is only a
     *  fallback: for some fire paths the engine stamps it with the muzzle row instead of
     *  the floor, and using that is what left the ball hanging at chest level. */
    static function groundLine(b:Object, shooter:Object):Number {
        var g:Number = NaN;
        if (shooter != null) {
            var feet:Number = CfxSbcPatch.inShellSpace(b, shooter, Number(shooter._y));
            var row:Number = CfxSbcPatch.inShellSpace(b, shooter, Number(shooter["Z轴坐标"]));
            if (isFinite(feet) && isFinite(row)) {
                // Airborne shooter: its _y has left the floor, the row still remembers it.
                g = (feet < row - 1) ? row : feet;
            } else if (isFinite(feet)) {
                g = feet;
            } else if (isFinite(row)) {
                g = row;
            }
        }
        if (!isFinite(g)) g = Number(b["Z轴坐标"]);
        if (!isFinite(g)) g = Number(b._y) + CfxSbcPatch.DUST_DROP * 2;
        // The floor is always well below the muzzle. If some coordinate space produced
        // something higher than the barrel, distrust it and take the shell's own row.
        var floorMin:Number = Number(b._y) + 20;
        if (g < floorMin) {
            var alt:Number = Number(b["Z轴坐标"]);
            g = (isFinite(alt) && alt >= floorMin) ? alt : floorMin + CfxSbcPatch.DUST_DROP;
        }
        return g;
    }

    /** Half the ball's rendered height. The sprite's registration point is the ball's own
     *  centre (the art is a 149 px circle), so the bottom sits exactly half a ball below it.
     *  `_height` cannot be trusted here: the symbol also carries an invisible oversized
     *  stage box (its export bbox is ~295x231), which inflates `_height` by ~55% and left
     *  the shell hovering a good 40 px above the floor. */
    static function halfHeight(b:Object, st:Object):Number {
        var s:Number = (st == null) ? 1 : Number(st.scale);
        if (!(s > 0)) s = 1;
        return CfxSbcPatch.SHELL_ART_H * s * 0.5;
    }

    static function restY(b:Object, st:Object):Number {
        return Number(st.ground) - CfxSbcPatch.halfHeight(b, st);
    }

    /** Airborne frames of a level shot. Every charge stage spends the same count, so the
     *  stage alone decides the speed: 200 px over 15 frames for an uncharged shell, 700 over
     *  the same 15 for a full one. */
    static function airFrames():Number {
        return CfxSbcPatch.AIR_BASE;
    }

    /** Airborne frames of a shot at a given elevation. The flight distance is multiplied by
     *  the same factor, so the shell covers ground at exactly the same px/frame whatever it
     *  is pointed at — an upward shot no longer looks like it is wading through syrup. */
    static function airFramesFor(flyK:Number):Number {
        var f:Number = Math.round(CfxSbcPatch.AIR_BASE * flyK);
        if (!isFinite(f) || f < 5) f = 5;
        return f;
    }

    static function arm(b:Object, Obj:Object, shooter:Object):Void {
        if (b.__cfxSbc != null) return;
        var vx:Number = Number(b.xmov);
        var vy:Number = Number(b.ymov);
        if (!isFinite(vx) || !isFinite(vy) || (vx == 0 && vy == 0)) {
            var sp:Number = Number(Obj["子弹速度"]);
            if (!(sp > 0)) sp = 18;
            var rad:Number = Number(b._rotation) * 0.0174532925;
            vx = sp * Math.cos(rad);
            vy = sp * Math.sin(rad);
        }
        // The charge stage decides how many bodies the shell plows through: the controller
        // already stamped sam4PierceLimit from its own stage table (stage1 4 / stage2 8 /
        // stage3 15), so trust that instead of pinning every shell to the uncharged value.
        var limit:Number = Number(b["sam4PierceLimit"]);
        if (!isFinite(limit) || limit <= 0) limit = Number(b.pierceLimit);
        if (!isFinite(limit) || limit <= 0) limit = CfxSbcPatch.MAX_CRUSH;
        limit = Math.floor(limit);

        // Travel row: the shell's launch speed decides, not the stamped stage, so the two
        // stay in step even if a stage is retuned to share a velocity. It has to be the
        // authored speed and not the length of the velocity vector: the same speed pointed up
        // is still the same charge stage, only its horizontal share shrinks. Using the vector
        // length would quietly promote an angled uncharged shot to stage 2.
        var sp:Number = Number(Obj["子弹速度"]);
        if (!isFinite(sp) || !(sp > 0)) sp = Number(b["子弹速度"]);
        if (!isFinite(sp) || !(sp > 0)) sp = Number(CfxSbcPatch.STAGE_V[0]);
        if (!(sp > 0)) sp = 18;
        // Direction only: how the velocity splits between the axes.
        var vLen:Number = Math.sqrt(vx * vx + vy * vy);
        if (!isFinite(vLen) || !(vLen > 0)) vLen = sp;
        var row:Number = CfxSbcPatch.stageRow(sp);
        var flyPx:Number = Number(CfxSbcPatch.STAGE_FLY[row]);
        var rollPx:Number = Number(CfxSbcPatch.STAGE_ROLL[row]);

        // Elevation: +1 straight up, -1 straight down. It stretches the flight distance and
        // raises the arc, so aiming at a rooftop lobs the shell further and higher while
        // pointing at the floor in front of the muzzle drops it short and flat.
        var elev:Number = (vLen > 0) ? (-vy / vLen) : 0;
        if (elev > 1) elev = 1;
        if (elev < -1) elev = -1;
        var flyK:Number = 1 + CfxSbcPatch.AIM_FLY_GAIN * elev;
        if (flyK < CfxSbcPatch.AIM_FLY_MIN) flyK = CfxSbcPatch.AIM_FLY_MIN;
        if (flyK > CfxSbcPatch.AIM_FLY_MAX) flyK = CfxSbcPatch.AIM_FLY_MAX;
        flyPx = flyPx * flyK;
        // Arc height over the straight muzzle-to-floor ramp: an upward shot bulges higher,
        // a downward one flies nearly flat. It is a shape, not a duration — the duration is
        // tied to the distance, so the two always move together.
        var arcH:Number = CfxSbcPatch.ARC_H * (1 + CfxSbcPatch.ARC_H_AIM_GAIN * elev);
        if (!isFinite(arcH) || arcH < CfxSbcPatch.ARC_H_MIN) arcH = CfxSbcPatch.ARC_H_MIN;
        if (arcH > CfxSbcPatch.ARC_H_MAX) arcH = CfxSbcPatch.ARC_H_MAX;

        var st:Object = {
            phase:"fly",
            t:0,
            baseX:Number(b._x),
            baseY:Number(b._y),
            ground:CfxSbcPatch.groundLine(b, shooter),
            air:CfxSbcPatch.airFramesFor(flyK),
            arcH:arcH,
            vx:vx,
            vy:vy,
            // Signed so a left-facing shooter's shell still travels the full distance. The
            // distance is *not* scaled by the horizontal share of the shot any more: the aim
            // already stretches it through flyK, and multiplying by cos(elevation) on top of
            // that just cancelled most of the stretch back out — which is exactly what made a
            // lobbed shell crawl across the screen over an inflated frame count.
            stepX:(vx < 0) ? -flyPx : flyPx,
            rollV:0,
            rollA:0,
            rollLeft:rollPx,
            roll:0,
            landX:Number(b._x),
            restY:0,
            hits:0,
            seen:{},
            done:false,
            maxHits:limit,
            scale:CfxSbcPatch.shellScale(shooter),
            stage:row,
            shooter:shooter,
            ball:null,
            fire:null,
            spin:0,
            dustAcc:0
        };
        b.__cfxSbc = st;
        CfxSbcPatch.applyShellScale(b, st);
        CfxSbcPatch.bindBall(b, st);
        CfxSbcPatch.bindFire(b, st);

        // Teach the engine where this shell's floor is. PierceBulletLifecycle.shouldDestroy
        // fades a pierce bullet out the moment `_y > Z轴坐标`, and some fire paths stamp the
        // shell with the muzzle row; without this the ball would be reclaimed the frame it
        // touched down and never roll.
        b["Z轴坐标"] = st.ground;

        // Sam4PierceDetonate.bindFlight arms a millisecond timeout that fades the shell out
        // mid-air once the charge stage's budget runs dry. The roll must not be cut short by
        // that clock: put the original onEnterFrame back and drop the budget.
        if (b.__sam4Precheck != null) {
            b.onEnterFrame = b.__sam4Precheck;
            delete b.__sam4Precheck;
        }
        b.__sam4FramesLeft = 0;

        b.updateMovement = function(projectile:Object):Void {
            CfxSbcPatch.step(this);
        };
        b["击中时触发函数"] = function():Boolean {
            return CfxSbcPatch.onHit(this);
        };
        b["击中地图时触发函数"] = function():Boolean {
            return CfxSbcPatch.onMapHit(this);
        };
        b.pierceLimit = limit;
        b["sam4PierceLimit"] = limit;
        b["__sam4HitsRemaining"] = limit;

        // The engine culls a pierce bullet the moment it is 900 px from the point it was
        // fired from (`NormalBulletLifecycle.shouldDestroy`, a plain leash meant for strays).
        // This shell is authored to travel 200 + 200 up to 700x1.6 + 800 ≈ 1.9k px, and the
        // cull is silent: no `击中地图时触发函数`, no boom, no blast -- the ball is just gone
        // and the plume it was dragging stays behind as two ribbons of orange. That is the
        // "the cannonball disappears when it hits something" report: it dies of the leash on
        // the way, not on the impact. The map rules are kept (they carry the map-hit flag that
        // routes into the blast), the leash is not.
        b.shouldDestroy = function():Boolean {
            if (Number(this._currentframe) > 1) {
                var z:Number = Number(this["Z轴坐标"]);
                var cl:Object = _root.collisionLayer;
                var onMap:Boolean = Number(this._y) > z;
                if (!onMap && cl != null && typeof cl.hitTest == "function") {
                    onMap = cl.hitTest(Number(this._x), z, true);
                }
                if (onMap) {
                    this.stateFlags = (Number(this.stateFlags) | 0) | 32;
                    return true;
                }
            }
            return false;
        };

        if (CfxSbcDiag.live == true && CfxSbcDiag.seq < 6) {
            st.diag = true;
            st.diagId = CfxSbcDiag.seq;
            st.diagFrame = 0;
            CfxSbcDiag.seq = CfxSbcDiag.seq + 1;
            CfxSbcDiag.spawn(b, st, row, vx, vy);
        }
    }

    // ------------------------------------------------------------------ motion

    static function step(b:Object):Void {
        var st:Object = b.__cfxSbc;
        if (st == null || st.done == true) return;
        if (b._parent == null) {
            // The engine can reclaim the shell without going through boom(); the trail lives
            // on the layer beside it and would otherwise be left hanging in mid-air, and the
            // roll loop would keep roaring at a shell that no longer exists.
            CfxSbcPatch.killFire(st);
            CfxSbcPatch.rollOff(st);
            return;
        }
        if (_root["暂停"] == true) return;

        // Re-assert the size for the first few frames: the engine touches scale while the
        // clip is being set up, and losing it once would leave the shell at authored size.
        if (st.t < 3) CfxSbcPatch.applyShellScale(b, st);
        // Keep the ball readable. A pierce bullet is allowed to be faded or hidden by the
        // engine, and the shell's ball is a masked 12-frame loop that is easy to lose behind
        // a saturated plume -- both leave a wall of fire with no shell in it.
        if (b._visible != true) b._visible = true;
        if (Number(b._alpha) < 100) b._alpha = 100;
        var eyeball:Object = st.ball;
        if (eyeball != null && eyeball._parent != null) {
            if (eyeball._visible != true) eyeball._visible = true;
            if (Number(eyeball._alpha) < 100) eyeball._alpha = 100;
        }
        // The shell's two-frame timeline re-places its authored 烈焰层 whenever it is entered
        // again; a still fire riding the barrel is exactly what has to stay gone.
        if (b["烈焰层"] != null) CfxSbcPatch.killStillFlame(b);

        if (st.phase == "fly") {
            // The arc is a normalised parabola laid over a straight ramp from the muzzle down
            // to the ball's resting height, so whatever the aim the shell always comes down on
            // the shooter's own floor line instead of hanging at muzzle level. Height and
            // horizontal run are independent: the run is the stage distance stretched by the
            // aim, the frames are stretched by the same factor, so the speed never changes.
            st.t = st.t + 1;
            var rest:Number = CfxSbcPatch.restY(b, st);
            var p:Number = st.t / Number(st.air);
            if (p > 1) p = 1;
            var arc:Number = 4 * Number(st.arcH) * p * (1 - p);
            var ny:Number = st.baseY + (rest - st.baseY) * p - arc;
            var dy:Number = ny - Number(b._y);
            var nx:Number = st.baseX + st.stepX * p;
            b.xmov = nx - Number(b._x);
            b._x = nx;
            b._y = ny;
            b.ymov = dy;
            CfxSbcPatch.spinBall(b, st, Number(b.xmov));
            CfxSbcPatch.fire(b, st, Number(b.xmov), dy);
            if (st.t >= Number(st.air)) {
                st.phase = "roll";
                st.restY = rest;
                st.landX = nx;
                // It touches down still carrying its flight speed, and coasts from there.
                // The brake is solved from that speed and the budget, so the coast covers the
                // stage's roll distance exactly and stops dead on it.
                var v0:Number = st.stepX / Number(st.air);
                var run:Number = Number(st.rollLeft);
                st.rollV = v0;
                st.rollA = (run > 0) ? (v0 * v0) / (2 * run) : 0;
                b._y = rest;
                b.ymov = 0;
                CfxSbcPatch.dustLand(b, st);
                CfxSbcPatch.rollOn(st);
            }
            return;
        }

        // Rolling is live coasting on a constant brake: the shell keeps the speed it landed
        // with and bleeds it at the rate solved from its roll budget, so it stops on the number
        // and no frame count is authored anywhere. Only X ever moves and ymov stays zero,
        // otherwise the engine's own scan would read the crush as a diagonal shot sliding off
        // the floor.
        st.roll = st.roll + 1;
        var left:Number = Number(st.rollLeft);
        var v:Number = Number(st.rollV);
        var brake:Number = Number(st.rollA);
        if (!isFinite(v) || !(left > 0) || st.roll > CfxSbcPatch.ROLL_MAX_FRAMES) {
            CfxSbcPatch.boom(b);
            return;
        }
        // Spend the budget: the coasting step is capped by what is left, so the last frame
        // lands the ball on the exact distance the stage promises instead of overshooting it.
        var mag:Number = Math.abs(v);
        if (mag > left) mag = left;
        if (mag < 0.5) mag = left;
        v = (v < 0) ? -mag : mag;
        b._x = Number(b._x) + v;
        st.rollLeft = left - mag;
        // Constant brake, floored at zero so a rounded-off last step cannot reverse.
        var next:Number = v - ((v < 0) ? -brake : brake);
        if ((v < 0 && next > 0) || (v > 0 && next < 0) || !isFinite(next)) next = 0;
        st.rollV = next;
        b._y = st.restY;
        b.xmov = v;
        b.ymov = 0;
        // Spin and grit follow the ground it is actually covering, both scaled off the step
        // it just made — so a shell grinding to a halt stops turning and stops kicking dust.
        CfxSbcPatch.spinBall(b, st, v);
        // Rolling on the floor: the tail is lifted by FIRE_ROLL_TILT inside fire(), so the
        // velocity handed over is the plain horizontal one and the lift is not counted twice.
        CfxSbcPatch.fire(b, st, v, 0);
        st.dustAcc = Number(st.dustAcc) + Math.abs(v);
        if (st.dustAcc >= CfxSbcPatch.DUST_ROLL_STEP) {
            st.dustAcc = st.dustAcc - CfxSbcPatch.DUST_ROLL_STEP;
            CfxSbcPatch.dustRoll(b, st, v);
        }
        if (Number(st.rollLeft) <= 0) CfxSbcPatch.boom(b);
    }

    /** Row of the per-stage travel table nearest the given launch speed. */
    static function stageRow(sp:Number):Number {
        var best:Number = 0;
        var bestD:Number = -1;
        var i:Number = 0;
        for (i = 0; i < CfxSbcPatch.STAGE_V.length; i++) {
            var d:Number = Math.abs(sp - Number(CfxSbcPatch.STAGE_V[i]));
            if (bestD < 0 || d < bestD) {
                bestD = d;
                best = i;
            }
        }
        return best;
    }

    // ------------------------------------------------------------------ landing dust

    /** Scale the effect bridge wants for a unit: its own `_xscale`, i.e. body size in percent. */
    static function unitScale(st:Object):Number {
        var scale:Number = 100;
        if (st != null && st.shooter != null) {
            var us:Number = Number(st.shooter._xscale);
            if (isFinite(us) && Math.abs(us) > 10) scale = Math.abs(us);
        }
        return scale;
    }

    /** One knockdown-dust burst at the floor line. Returns false when the effect bridge is
     *  not wired (only possible in the boot window), which is the landing's cue to fall back
     *  to the hand-drawn puff. */
    static function dustBurst(x:Number, ground:Number, scale:Number):Boolean {
        // Chinese identifiers cannot be written literally under MTASC, hence the brackets.
        var fx:Function = _root["效果"];
        if (typeof fx != "function") return false;
        fx("灰尘1", x, ground, scale);
        return true;
    }

    /** Landing dust, borrowed straight from the unit code: `_root.效果("灰尘1", x, y, scale)`
     *  is what the engine already pops when a body is knocked to the floor (see the
     *  naturalFall / jumpFloat branches in the loader), so the shell touching down reads as
     *  something heavy slamming into the ground instead of a handful of hand-drawn blobs.
     *  Origin is the floor line itself, not the ball's centre, so the dirt bursts out from
     *  under the shell. The hand-drawn puff is kept only as a fallback for the boot-time
     *  window where the effect bridge is not wired yet. */
    static function dustLand(b:Object, st:Object):Void {
        var ground:Number = (st == null) ? (Number(b._y) + CfxSbcPatch.DUST_DROP) : Number(st.ground);
        var x:Number = Number(b._x);
        // The shell hitting the floor is what the player hears as the impact, so the sample
        // rides the same event as the dust, not the volatile blow-up at the end of the roll.
        CfxSbcPatch.playSnd(CfxSbcPatch.SND_IMPACT);
        if (CfxSbcPatch.dustBurst(x, ground, CfxSbcPatch.unitScale(st))) return;
        var host:MovieClip = b._parent;
        if (host == null) return;
        var d:MovieClip = host.createEmptyMovieClip("__cfxSbcDust" + CfxSbcPatch.dustSeq, host.getNextHighestDepth());
        CfxSbcPatch.dustSeq = CfxSbcPatch.dustSeq + 1;
        d._x = x;
        d._y = ground;

        var n:Number = 9;
        var i:Number = 0;
        for (i = 0; i < n; i++) {
            var a:Number = (i / n) * 6.2831853 + Math.random() * 0.7;
            var rad:Number = 7 + Math.random() * 21;
            var px:Number = Math.cos(a) * rad * 1.4;
            var py:Number = -3 - Math.random() * 12;
            var rr:Number = 5 + Math.random() * 8;
            var shade:Number = 0xC8B48C;
            if (i % 3 == 0) shade = 0xA9966F;
            else if (i % 3 == 1) shade = 0xD9C9A6;
            d.beginFill(shade, 38 + Math.random() * 34);
            CfxSbcPatch.blob(d, px, py, rr);
            d.endFill();
        }

        d.__t = 0;
        d.__life = CfxSbcPatch.DUST_LIFE;
        d.onEnterFrame = function():Void {
            if (_root["暂停"] == true) return;
            this.__t = this.__t + 1;
            var k:Number = this.__t / this.__life;
            if (k >= 1) {
                delete this.onEnterFrame;
                this.removeMovieClip();
                return;
            }
            var s:Number = 100 + 92 * k;
            this._xscale = s;
            this._yscale = s * 0.82;
            this._alpha = 100 - 100 * k;
            this._y = this._y - 0.6;
        };
    }

    /** Grit kicked up while the shell grinds along the floor. Same knockdown dust, smaller
     *  and without the impact sample, dropped just behind the ball every DUST_ROLL_STEP px of
     *  travel: it trails the shell instead of firing on a timer, so a shell easing to a stop
     *  kicks less and less and then nothing at all. */
    static function dustRoll(b:Object, st:Object, v:Number):Void {
        var trail:Number = (v >= 0) ? -8 : 8;
        CfxSbcPatch.dustBurst(Number(b._x) + trail, Number(st.ground),
            CfxSbcPatch.unitScale(st) * CfxSbcPatch.DUST_ROLL_SCALE);
    }

    /** Rough disc out of line segments: cheaper and rounder-looking at these radii than
     *  a curveTo fan, and it keeps the fill continuous while the whole clip scales up. */
    static function blob(mc:Object, cx:Number, cy:Number, r:Number):Void {
        var seg:Number = 12;
        var i:Number = 0;
        for (i = 0; i <= seg; i++) {
            var a:Number = (i / seg) * 6.2831853;
            var x:Number = cx + Math.cos(a) * r;
            var y:Number = cy + Math.sin(a) * r;
            if (i == 0) mc.moveTo(x, y);
            else mc.lineTo(x, y);
        }
    }

    // ------------------------------------------------------------------ contact

    static function onHit(b:Object):Boolean {
        var st:Object = b.__cfxSbc;
        if (st == null || st.done == true) return false;
        var e:Object = b["hitTarget"];
        var key:String = (e == null) ? "" : String(e._name);
        if (key != "" && st.seen[key] == true) return false;
        if (key != "") st.seen[key] = true;
        st.hits = st.hits + 1;
        if (e != null) {
            CfxSbcPatch.crush(e);
            CfxSbcPatch.queueBonus(b, st, e);
        }
        if (st.hits >= st.maxHits) {
            CfxSbcPatch.boom(b);
            return true;
        }
        // Nobody left on the rest of the line: a lone enemy or a boss, so the shell finishes
        // here instead of rolling on into empty ground.
        if (CfxSbcPatch.bodiesAhead(b, st) <= 0) {
            CfxSbcPatch.boom(b);
            return true;
        }
        return false;
    }

    /** Is the engine's target cache class actually loaded? Cached, because the answer cannot
     *  change while the battle runs and this is asked on every contact. */
    static function cacheReady():Boolean {
        if (CfxSbcPatch.cacheOk == 0) {
            var mgr:Object = CfxSbcPatch.pkg("org.flashNight.arki.unit.UnitComponent.Targetcache.TargetCacheManager");
            CfxSbcPatch.cacheOk = (mgr == null) ? -1 : 1;
        }
        return CfxSbcPatch.cacheOk == 1;
    }

    /** How many bodies still stand on the shell's line ahead of the point it has reached.
     *  Uses the engine's target cache (the list AI aggro is built from) instead of a private
     *  scan, and answers 1 when the cache is unreachable so an unknown world keeps the old
     *  "pierce until the budget runs out" behaviour. */
    static function bodiesAhead(b:Object, st:Object):Number {
        if (st == null) return 1;
        var shooter:Object = st.shooter;
        var scan:Function = _root["范围内敌人列表"];
        var world:Object = _root["gameworld"];
        if (shooter == null || typeof scan != "function" || world == null) return 1;
        // The list helper answers an empty array (not an error) when its cache manager is not
        // up yet, and an empty answer here would read as "lone target" and blow the shell up
        // on the first body it touches. Ask only when the cache really exists.
        if (CfxSbcPatch.cacheReady() != true) return 1;
        var list:Object = null;
        try {
            list = scan(shooter, CfxSbcPatch.SCAN_R, CfxSbcPatch.SCAN_Z, 40);
        } catch (err:Error) {
            return 1;
        }
        if (list == null || list.length == undefined) return 1;
        // An empty list is not evidence of an empty line: the cache hands back [] while it is
        // still warming up, and the body just hit has already been taken out of the count.
        // Read it as "unknown" and keep the shell going instead of detonating on contact.
        if (list.length <= 0) return 1;
        // Compare on the same axis the list helper filtered on: it measures every body by
        // `Z轴坐标` relative to the shooter, so measuring the candidates by `_y` against the
        // landing floor here dropped whole rows of bodies on sloped ground.
        var sz:Number = Number(shooter["Z轴坐标"]);
        if (!isFinite(sz)) sz = Number(st.ground);
        var dir:Number = (Number(st.stepX) < 0) ? -1 : 1;
        var n:Number = 0;
        var i:Number = 0;
        for (i = 0; i < list.length; i++) {
            var name:String = String(list[i]);
            if (st.seen[name] == true) continue;
            var u:Object = world[name];
            if (u == null || u === b) continue;
            var dx:Number = (Number(u._x) - Number(b._x)) * dir;
            if (!(dx > CfxSbcPatch.SCAN_BEHIND)) continue;
            if (dx > CfxSbcPatch.SCAN_AHEAD) continue;
            var uy:Number = Number(u["Z轴坐标"]);
            if (!isFinite(uy)) uy = Number(u._y);
            if (!(Math.abs(uy - sz) <= CfxSbcPatch.SCAN_Z)) continue;
            n = n + 1;
            if (n > 2) break;
        }
        return n;
    }

    static function onMapHit(b:Object):Boolean {
        CfxSbcPatch.boom(b);
        return true;
    }

    /** Toughness cut: the shell shoves bodies around even when it does not kill them. */
    static function crush(e:Object):Void {
        var r:Number = Number(e["韧性"]);
        if (!isFinite(r) || r <= 0) return;
        var v:Number = r - CfxSbcPatch.CRUSH_TOUGHNESS;
        e["韧性"] = (v > 0) ? v : 0;
    }

    static function boom(b:Object):Void {
        var st:Object = b.__cfxSbc;
        // A shell can be reported as hitting a body and the floor in the same frame, and the
        // blast is loud enough that a second copy is obvious. First report wins.
        if (st != null && st.done == true) return;
        if (st != null) st.done = true;
        // The trail lives in the bullet layer, not inside the shell: the clip is gone in a
        // frame, so it has to take the fire with it. The rolling loop dies with it too --
        // a loop left running after the ball is gone is worse than no loop at all.
        CfxSbcPatch.killFire(st);
        CfxSbcPatch.rollOff(st);
        CfxSbcPatch.playSnd(CfxSbcPatch.SND_BOOM);
        b["击中时触发函数"] = false;
        b["击中地图时触发函数"] = false;
        // The "消失" frame clips the blast to 65% of 子弹威力. Undo that discount on the
        // clip so the frame's own multiply lands back on the full stage power: the body that
        // stood in the blast eats the shot, not two thirds of it.
        var pw:Number = Number(b["子弹威力"]);
        if (isFinite(pw) && pw > 0 && CfxSbcPatch.BLAST_POWER_IN > 0) {
            b["子弹威力"] = Math.round(pw / CfxSbcPatch.BLAST_POWER_IN);
        }
        CfxSbcDiag.line("B" + ((st == null) ? "-" : String(st.diagId))
            + " x" + CfxSbcDiag.n1(Number(b._x)) + " y" + CfxSbcDiag.n1(Number(b._y))
            + " pw" + CfxSbcDiag.n1(pw) + " hits" + ((st == null) ? "-" : String(st.hits)));
        CfxSbcDiag.flush();
        if (typeof b.gotoAndPlay == "function") b.gotoAndPlay("消失");
    }
}
