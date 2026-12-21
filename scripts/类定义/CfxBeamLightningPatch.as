// CfxBeamLightningPatch -- XL2 death laser drawn inside the SWF so the gun barrels can cover it.
//
// Why: the engine's ray renderer composites in the host (Unity) ABOVE every SWF layer, so a
// native prism beam can never be occluded by the gun art. The ray config in bullets_cases.xml is
// therefore set to a 0.1 px black line (invisible under additive blend, same damage/pierce path)
// and this patch repaints every death-ray shot in SWF:
//   * wraps RayVfxManager.spawnForBullet, which fires for every death-ray shot (standing held
//     beam AND walking scatter fan), read back at the exact origin/angle/length the engine used;
//   * beams + electric arcs live in "__cfxBeamLayer", a gameworld layer placed one free depth
//     below the shooter's host container, so all units (and both barrels) paint over them;
//   * pooled beam clips: each holds the prism optics (green halo 4.5x, pale sheath 2x, white core
//     0.8x at thickness 5) plus muzzle/hit discs, drawn ONCE as static shapes and animated only
//     with position/rotation/scale/alpha writes;
//   * each pooled clip carries 3 pre-drawn crackling arc variants (cyan-white jagged filaments +
//     short forks, narrow band around the beam) that are toggled with _visible only.
//
// 2026-12-15 performance pass (multi-target frame drop):
//   * the persistent-pierce ray calls spawnForBullet once per hit segment, and held fire is 20
//     shots/s -> up to 14 additive beam clips + 16 muzzle clips were rendering over each other
//     (each extra enemy added a beam and restarted a muzzle). Now all segments / held shots of
//     one shooter on the same ray fold into ONE live clip: new shots retarget it, later pierce
//     segments only extend its tip; the muzzle clip is pooled per shooter and restarted once per
//     shot. Live beam count stays ~1 while standing, independent of how many enemies are hit;
//   * the death-ray bullet no longer goes through RayVisualBridge (its native ray is the 0.1 px
//     black placeholder), skipping per-spawn wire strings / queue bytes / native quads;
//   * _alpha is written only on arc-variant switches and during the fade tail, and the arc
//     variant phase runs off the global clock so refreshed shots don't snap back to variant 0.
//
// Coordinates are taken from the bullet MovieClip itself (localToGlobal -> gameworld.globalToLocal),
// so the SWF beam stays exactly on the engine ray even when the bullet layer is offset.

class CfxBeamLightningPatch {

    static var BOOT_FLAG:String = "__cfxBeamLightningBoot";
    static var WRAP_FLAG:String = "__cfxBeamLightningWrap";
    static var DRIVER_NAME:String = "__cfxBeamLightningDrv";
    static var BULLET:String = "XL2死亡激光射线";

    // Beam optics (matches the prism preset at the configured 5.0 thickness).
    static var BEAM_LEN:Number = 900;
    static var THICK:Number = 5.0;
    static var COL_PRIMARY:Number = 0x39FF14;
    static var COL_SECONDARY:Number = 0xD8FFD8;
    static var COL_CORE:Number = 0xFFFFFF;
    static var FLARE_MUL:Number = 4.5;
    static var FLARE_BASE:Number = 30;   // authored radius of the pre-drawn flare disc

    // Arc optics: compact crackling filaments hugging the beam.
    static var AMP:Number = 16;
    static var VARIANTS:Number = 3;
    static var COL_ARC_GLOW:Number = 0x1FD6FF;
    static var COL_ARC_MID:Number = 0x4CF5FF;
    static var COL_ARC_CORE:Number = 0xEEFFFF;

    // Lifetime / animation (matches visualDuration 8 + fadeOutDuration 3 at ~30 Hz).
    static var LIFE_MS:Number = 380;
    static var FADE_MS:Number = 120;
    static var SWAP_MS:Number = 48;
    static var MAX_BEAMS:Number = 10;

    // 2026-12-15 beam coalescing: one shooter's persistent-pierce segments and its 20/s held
    // shots all lie on the same line. Fold them into a single live beam clip (extend / refresh)
    // instead of stacking up to 14 additive copies; this is what made multi-target hits drop
    // frames (every extra enemy added another spawn + beam + muzzle per shot).
    static var DIR_DOT:Number = 0.985;   // ~10 degree cone: same line
    static var ORIGIN_NEAR:Number = 96;  // px: same muzzle / new shot
    static var LINE_TOL:Number = 40;     // px: continuation segment lying along the beam

    // Muzzle flame: the weapon's own "铁枪能量弹枪火" symbol, pooled per shooter and played inside the
    // under-units layer so the barrels cover it, anchored a little behind the beam origin.
    static var MUZZLE_LINK:String = "铁枪能量弹枪火";
    static var MUZZLE_SHIFT:Number = 9;
    static var MAX_MUZZLES:Number = 8;
    static var muzzles:Array = [];
    static var muzzleByKey:Object = {};
    static var muzzleCount:Number = 0;
    static var muzzleSeq:Number = 0;

    static var DEG:Number = 57.2957795130823;
    static var TAU:Number = 6.283185307179586;

    static var rngState:Number = 2463534242;
    static var spawnSeq:Number = 0;

    static var live:Array = [];
    static var pool:Array = [];
    static var active:Boolean = false;
    static var beats:Number = 0;
    static var lastFail:String = "";
    static var scCache:Object = null;

    static function rnd():Number {
        CfxBeamLightningPatch.rngState =
            (CfxBeamLightningPatch.rngState * 16807) % 2147483647;
        return CfxBeamLightningPatch.rngState / 2147483647;
    }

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

    static function boot(scope:Object):Void {
        if (scope == undefined || scope == null) scope = _root;
        scope._lockroot = false;
        var first:Boolean = _root[CfxBeamLightningPatch.BOOT_FLAG] != true;
        _root[CfxBeamLightningPatch.BOOT_FLAG] = true;
        if (!first) {
            CfxBeamLightningPatch.tryInstall();
            return;
        }
        var poll:MovieClip = _root["createEmptyMovieClip"]("__cfxBeamLightningPoll", 55346);
        poll.onEnterFrame = function():Void {
            if (CfxBeamLightningPatch.tryInstall() == true) {
                delete this.onEnterFrame;
                this.removeMovieClip();
                return;
            }
            CfxBeamLightningPatch.beats = CfxBeamLightningPatch.beats + 1;
            if (CfxBeamLightningPatch.beats > 1800) {
                delete this.onEnterFrame;
                this.removeMovieClip();
            }
        };
    }

    static function tryInstall():Boolean {
        if (_root[CfxBeamLightningPatch.WRAP_FLAG] == true) {
            CfxBeamLightningPatch.ensureDriver();
            return true;
        }
        var RV:Object = CfxBeamLightningPatch.pkg("org.flashNight.arki.render.RayVfxManager");
        if (RV == null || typeof RV.spawnForBullet != "function") {
            CfxBeamLightningPatch.lastFail = "no RayVfxManager";
            return false;
        }
        _root[CfxBeamLightningPatch.WRAP_FLAG] = true;
        var orig:Function = RV.spawnForBullet;
        RV.spawnForBullet = function(bullet:Object, sx:Number, sy:Number, ex:Number, ey:Number,
                config:Object, meta:Object):Void {
            var hit:Boolean = false;
            if (bullet != null && String(bullet["子弹种类"]) == CfxBeamLightningPatch.BULLET) {
                hit = true;
            } else if (config != null && String(config["vfxStyle"]) == "prism"
                    && Number(config["primaryColor"]) == 0x39FF14) {
                hit = true;
            }
            if (hit) {
                // 2026-12-15: death-ray visuals are fully SWF-drawn below the barrels now, so skip
                // RayVisualBridge entirely for this bullet. That drops per-spawn meta string
                // building / wire queue bytes / native quad submission, which multiplied with every
                // extra pierce target (the old native line is 0.1px black, visually nothing).
                CfxBeamLightningPatch.onBeam(bullet, sx, sy, ex, ey);
                return;
            }
            orig.call(RV, bullet, sx, sy, ex, ey, config, meta);
        };
        CfxBeamLightningPatch.ensureDriver();
        return true;
    }

    static function ensureDriver():Void {
        if (_root[CfxBeamLightningPatch.DRIVER_NAME] != undefined) return;
        var drv:MovieClip = _root["createEmptyMovieClip"](CfxBeamLightningPatch.DRIVER_NAME, 55347);
        drv.onEnterFrame = function():Void {
            CfxBeamLightningPatch.tick();
        };
    }

    static function sceneCoords():Object {
        if (CfxBeamLightningPatch.scCache == null) {
            CfxBeamLightningPatch.scCache = CfxBeamLightningPatch.pkg(
                "org.flashNight.arki.spatial.transform.SceneCoordinateManager");
        }
        return CfxBeamLightningPatch.scCache;
    }

    // ---------------------------------------------------------------- layer under units

    static function depthOf(p:Object, c:Object):Number {
        if (p == null || c == null) return -1;
        if (c._parent !== p) return -1;
        var g:Object = c["getDepth"];
        if (typeof g == "function") {
            var fast:Number = Number(g.call(c));
            if (!isNaN(fast) && fast >= 0) return fast;
        }
        var n:Number = p.getNextHighestDepth();
        var i:Number = 0;
        for (i = 0; i < n; i++) {
            if (p.getInstanceAtDepth(i) === c) return i;
        }
        return -1;
    }

    /** Nearest ancestor of the unit that is a direct child of gameworld, and its depth. */
    static function hostDepth(unit:Object):Number {
        var gw:Object = _root["gameworld"];
        if (gw == null || unit == null) return -1;
        if (unit._parent === gw) return CfxBeamLightningPatch.depthOf(gw, unit);
        var node:Object = unit._parent;
        var guard:Number = 0;
        while (node != null && node !== gw && guard < 32) {
            guard++;
            var up:Object = node._parent;
            if (up == null) return -1;
            if (up === gw) return CfxBeamLightningPatch.depthOf(gw, node);
            node = up;
        }
        return -1;
    }

    static function resetPool():Void {
        CfxBeamLightningPatch.live = [];
        CfxBeamLightningPatch.pool = [];
        CfxBeamLightningPatch.muzzles = [];
        CfxBeamLightningPatch.muzzleByKey = {};
        CfxBeamLightningPatch.muzzleCount = 0;
        CfxBeamLightningPatch.active = false;
    }

    /** Topmost world layer shared with XL2 pulse / A-24 rounds. */
    static function topLayer(gw:Object):Object {
        if (gw == null || gw._parent == undefined) return null;
        var layer:Object = gw["顶层子弹"];
        if (layer != null && layer._parent === gw) return layer;
        var depth:Number = 1048500;
        while (depth > 1048100 && gw.getInstanceAtDepth(depth) != undefined) depth--;
        if (gw.getInstanceAtDepth(depth) != undefined) return null;
        layer = gw.createEmptyMovieClip("顶层子弹", depth);
        if (layer == null) return null;
        layer.getNextHighestDepth = function():Number {
            var cur:Number = Number(this.__topNextDepth);
            if (!(cur >= 500000)) cur = 500000;
            this.__topNextDepth = cur + 1;
            return cur;
        };
        return layer;
    }

    /** gameworld layer one free slot below the shooter's container, rebuilt only if needed. */
    static function beamLayerFor(unit:Object):Object {
        var gw:Object = _root["gameworld"];
        if (gw == null) return null;
        // 2026-12-21: the death ray must read above doors and foreground props. Share the
        // dedicated topmost bullet layer with the XL2 pulse and A-24 shells.
        var top:Object = CfxBeamLightningPatch.topLayer(gw);
        if (top != null) {
            if (gw["__cfxBeamLayer"] !== top) {
                gw["__cfxBeamLayer"] = top;
                CfxBeamLightningPatch.resetPool();
            }
            return top;
        }
        var hd:Number = CfxBeamLightningPatch.hostDepth(unit);
        var layer:Object = gw["__cfxBeamLayer"];
        if (layer != null) {
            var cur:Number = CfxBeamLightningPatch.depthOf(gw, layer);
            if (cur >= 0 && (hd <= 0 || cur < hd)) return layer;
            try { layer.removeMovieClip(); } catch (e0:Error) {}
            gw["__cfxBeamLayer"] = null;
            CfxBeamLightningPatch.resetPool();
        }
        var d:Number = -1;
        if (hd > 1) {
            d = hd - 1;
            var guard:Number = 0;
            while (d > 0 && guard < 512) {
                var occ:Object = gw.getInstanceAtDepth(d);
                if (occ == null || occ == undefined) break;
                d--;
                guard++;
            }
        }
        if (!(d > 0)) {
            // No safe slot: fall back to the effect layer so the beam stays visible.
            var fx:Object = gw["效果"];
            if (fx != null) return fx;
            d = gw.getNextHighestDepth();
        }
        layer = gw.createEmptyMovieClip("__cfxBeamLayer", d);
        gw["__cfxBeamLayer"] = layer;
        return layer;
    }

    // ---------------------------------------------------------------- spawn

    static function worldCoords(bullet:Object, gw:Object, sx:Number, sy:Number,
            ex:Number, ey:Number):Object {
        if (bullet != null && typeof bullet.localToGlobal == "function") {
            try {
                var bx:Number = Number(bullet._x);
                var by:Number = Number(bullet._y);
                var pS:Object = {x: sx - bx, y: sy - by};
                var pE:Object = {x: ex - bx, y: ey - by};
                bullet.localToGlobal(pS);
                bullet.localToGlobal(pE);
                gw.globalToLocal(pS);
                gw.globalToLocal(pE);
                if (isFinite(pS.x) && isFinite(pS.y) && isFinite(pE.x) && isFinite(pE.y)) {
                    return {sx: pS.x, sy: pS.y, ex: pE.x, ey: pE.y};
                }
            } catch (e:Error) {}
        }
        // Fallback: effect-layer local coordinates.
        var ox:Number = 0;
        var oy:Number = 0;
        var sc:Object = CfxBeamLightningPatch.sceneCoords();
        if (sc != null && sc.effectOffset != null) {
            ox = Number(sc.effectOffset.x);
            oy = Number(sc.effectOffset.y);
            if (!isFinite(ox)) ox = 0;
            if (!isFinite(oy)) oy = 0;
        }
        return {sx: sx + ox, sy: sy + oy, ex: ex + ox, ey: ey + oy};
    }

    static function unitScale(unit:Object):Number {
        var xs:Number = 100;
        if (unit != null) {
            var us:Number = Number(unit._xscale);
            if (isFinite(us) && us != 0) xs = us;
        }
        return xs;
    }

    /** Find a live beam of the same shooter that lies on the same ray (segments / held shots). */
    static function findContinuation(layer:Object, ownerKey:String, ux:Number, uy:Number,
            sx:Number, sy:Number):Object {
        var list:Array = CfxBeamLightningPatch.live;
        var best:Object = null;
        var bestDot:Number = -2;
        var i:Number = 0;
        for (i = 0; i < list.length; i++) {
            var r:Object = list[i];
            if (r == null || r.mc == null || r.mc._parent !== layer) continue;
            if (String(r.ownerKey) != ownerKey) continue;
            var dot:Number = Number(r.ux) * ux + Number(r.uy) * uy;
            if (!(dot > CfxBeamLightningPatch.DIR_DOT)) continue;
            var odx:Number = sx - Number(r.sx);
            var ody:Number = sy - Number(r.sy);
            var nearR:Number = CfxBeamLightningPatch.ORIGIN_NEAR;
            var near:Boolean = (odx * odx + ody * ody <= nearR * nearR);
            if (!near) {
                // Continuation segment: its start sits on (or right behind) the current beam line.
                var perp:Number = Math.abs(odx * (-Number(r.uy)) + ody * Number(r.ux));
                var along:Number = odx * Number(r.ux) + ody * Number(r.uy);
                if (perp > CfxBeamLightningPatch.LINE_TOL || along < -8) continue;
            }
            if (dot > bestDot) { bestDot = dot; best = r; }
        }
        return best;
    }

    /** Position/rotate/stretch one pooled beam clip to the world-space segment. */
    static function applyGeometry(rec:Object, sx:Number, sy:Number, ex:Number, ey:Number):Void {
        var dx:Number = ex - sx;
        var dy:Number = ey - sy;
        var dist:Number = Math.sqrt(dx * dx + dy * dy);
        if (!(dist > 2)) dist = 2;
        rec.sx = sx; rec.sy = sy; rec.ex = ex; rec.ey = ey; rec.len = dist;
        rec.ux = dx / dist; rec.uy = dy / dist;
        var mc:Object = rec.mc;
        if (mc == null) return;
        var frac:Number = dist / CfxBeamLightningPatch.BEAM_LEN;
        if (!(frac > 0.02)) frac = 0.02;
        mc._x = sx;
        mc._y = sy;
        mc._rotation = Math.atan2(dy, dx) * CfxBeamLightningPatch.DEG;
        mc._xscale = frac * 100;
        mc._yscale = 100;
        mc._alpha = 100;
        mc._visible = true;

        // Flares are authored at FLARE_BASE radius; counter the parent's x stretch so they stay round.
        var thick:Number = CfxBeamLightningPatch.THICK;
        var rMuzzle:Number = thick * CfxBeamLightningPatch.FLARE_MUL * 0.6;
        var rHit:Number = thick * CfxBeamLightningPatch.FLARE_MUL * 1.3;
        var fm:Object = rec.flareM;
        if (fm != null) {
            fm._x = 0;
            fm._y = 0;
            fm._xscale = 100 * (rMuzzle / CfxBeamLightningPatch.FLARE_BASE) / frac;
            fm._yscale = 100 * (rMuzzle / CfxBeamLightningPatch.FLARE_BASE);
        }
        var fe:Object = rec.flareE;
        if (fe != null) {
            fe._x = CfxBeamLightningPatch.BEAM_LEN;
            fe._y = 0;
            fe._xscale = 100 * (rHit / CfxBeamLightningPatch.FLARE_BASE) / frac;
            fe._yscale = 100 * (rHit / CfxBeamLightningPatch.FLARE_BASE);
        }
    }

    static function onBeam(bullet:Object, sx:Number, sy:Number, ex:Number, ey:Number):Void {
        var gw:Object = _root["gameworld"];
        if (gw == null) return;
        var dx:Number = ex - sx;
        var dy:Number = ey - sy;
        var dist:Number = Math.sqrt(dx * dx + dy * dy);
        if (!(dist > 2)) return;

        var unit:Object = null;
        if (bullet != null) {
            var nm:Object = bullet["发射者名"];
            if (nm != undefined && nm != null) unit = gw[String(nm)];
            if (unit == null) {
                nm = bullet["发射者"];
                if (nm != undefined && nm != null) unit = gw[String(nm)];
            }
        }
        if (unit == null) {
            var ctrl:Object = _root["控制目标"];
            if (ctrl != undefined && ctrl != null) unit = gw[String(ctrl)];
        }
        var layer:Object = CfxBeamLightningPatch.beamLayerFor(unit);
        if (layer == null) return;

        var pt:Object = CfxBeamLightningPatch.worldCoords(bullet, gw, sx, sy, ex, ey);
        var wdx:Number = pt.ex - pt.sx;
        var wdy:Number = pt.ey - pt.sy;
        var wdist:Number = Math.sqrt(wdx * wdx + wdy * wdy);
        if (!(wdist > 2)) {
            wdx = dx; wdy = dy; wdist = dist;
            pt.sx = sx; pt.sy = sy; pt.ex = ex; pt.ey = ey;
        }
        var ux:Number = wdx / wdist;
        var uy:Number = wdy / wdist;

        var ownerKey:String = "";
        if (unit != null) {
            var un:Object = unit._name;
            if (un != undefined && un != null) ownerKey = String(un);
        }
        if (ownerKey == "") {
            if (bullet != null && bullet["发射者名"] != undefined && bullet["发射者名"] != null) {
                ownerKey = String(bullet["发射者名"]);
            } else {
                ownerKey = "?";
            }
        }

        var now:Number = getTimer();
        if (!(now > 0)) now = 1;
        CfxBeamLightningPatch.spawnSeq = CfxBeamLightningPatch.spawnSeq + 1;

        var rec:Object = CfxBeamLightningPatch.findContinuation(layer, ownerKey, ux, uy, pt.sx, pt.sy);
        var merged:Boolean = (rec != null);
        if (!merged) rec = CfxBeamLightningPatch.acquire(layer);
        if (rec == null) return;

        var newShot:Boolean = true;
        if (merged) {
            var odx:Number = pt.sx - Number(rec.sx);
            var ody:Number = pt.sy - Number(rec.sy);
            var nearR:Number = CfxBeamLightningPatch.ORIGIN_NEAR;
            if (odx * odx + ody * ody <= nearR * nearR) {
                // New shot from the same muzzle: retarget the live clip to this shot's segment.
                CfxBeamLightningPatch.applyGeometry(rec, pt.sx, pt.sy, pt.ex, pt.ey);
                newShot = true;
            } else {
                // Later persistent-pierce segment of the same volley: keep origin, extend the tip.
                var proj:Number = (pt.ex - Number(rec.sx)) * Number(rec.ux)
                    + (pt.ey - Number(rec.sy)) * Number(rec.uy);
                if (proj > Number(rec.len) + 0.5) {
                    CfxBeamLightningPatch.applyGeometry(rec,
                        Number(rec.sx), Number(rec.sy), pt.ex, pt.ey);
                }
                newShot = false;
            }
        } else {
            rec.ownerKey = ownerKey;
            CfxBeamLightningPatch.applyGeometry(rec, pt.sx, pt.sy, pt.ex, pt.ey);
            newShot = true;
        }

        rec.t0 = now;
        rec.age = 0;
        rec.lastBullet = bullet;
        rec.rng = 1234567 + ((CfxBeamLightningPatch.spawnSeq * 7919) % 999983);
        rec.phase = CfxBeamLightningPatch.rnd() * CfxBeamLightningPatch.TAU;

        if (rec.used != true) {
            rec.used = true;
            CfxBeamLightningPatch.live.push(rec);
        }
        var arcs:Array = rec.arcs;
        if (arcs != null && arcs.length > 0) {
            var idx:Number = Math.floor(now / CfxBeamLightningPatch.SWAP_MS) % arcs.length;
            if (merged != true || rec.shown != idx) CfxBeamLightningPatch.showVariant(rec, idx);
        }
        CfxBeamLightningPatch.applyRec(rec, 0);

        if (newShot) {
            CfxBeamLightningPatch.spawnMuzzle(layer,
                pt.sx - ux * CfxBeamLightningPatch.MUZZLE_SHIFT,
                pt.sy - uy * CfxBeamLightningPatch.MUZZLE_SHIFT,
                CfxBeamLightningPatch.unitScale(unit), ownerKey);
        }
        CfxBeamLightningPatch.active = true;
    }

    // ---------------------------------------------------------------- muzzle flame pool

    static function spawnMuzzle(layer:Object, x:Number, y:Number,
            xscale:Number, key:String):Void {
        var map:Object = CfxBeamLightningPatch.muzzleByKey;
        var target:Object = map[key];
        if (target == null || target._parent !== layer) {
            if (CfxBeamLightningPatch.muzzleCount >= CfxBeamLightningPatch.MAX_MUZZLES) {
                if (target != null) {
                    delete map[key];
                    CfxBeamLightningPatch.muzzleCount = CfxBeamLightningPatch.muzzleCount - 1;
                } else {
                    return;
                }
            }
            var idx:Number = CfxBeamLightningPatch.muzzleSeq;
            CfxBeamLightningPatch.muzzleSeq = idx + 1;
            var mc:Object = null;
            try {
                mc = layer.attachMovie(CfxBeamLightningPatch.MUZZLE_LINK,
                    "__cfxMz" + idx, layer.getNextHighestDepth());
            } catch (e:Error) {
                mc = null;
            }
            if (mc == null) return;
            var self:Object = mc;
            self.removeMovieClip = function():Void {
                this.stop();
                this._visible = false;
                this.__cfxDone = true;
            };
            map[key] = mc;
            CfxBeamLightningPatch.muzzleCount = CfxBeamLightningPatch.muzzleCount + 1;
            target = mc;
        }
        target.__cfxDone = false;
        target._visible = true;
        target._x = x;
        target._y = y;
        target._xscale = xscale;
        target._yscale = 100;
        target._rotation = 0;
        target.gotoAndPlay(1);
    }

    // ---------------------------------------------------------------- pool

    static function acquire(layer:Object):Object {
        var arr:Array = CfxBeamLightningPatch.pool;
        var i:Number = 0;
        for (i = 0; i < arr.length; i++) {
            var c:Object = arr[i];
            if (c != null && c.used != true && c.mc != null && c.mc._parent === layer) {
                return c;
            }
        }
        if (arr.length < CfxBeamLightningPatch.MAX_BEAMS) {
            var rec:Object = CfxBeamLightningPatch.createRec(layer, arr.length);
            if (rec != null) arr.push(rec);
            return rec;
        }
        // Pool exhausted: recycle the oldest live beam.
        var list:Array = CfxBeamLightningPatch.live;
        var oldest:Object = null;
        var oldI:Number = -1;
        for (i = 0; i < list.length; i++) {
            var r:Object = list[i];
            if (oldest == null || Number(r.t0) < Number(oldest.t0)) {
                oldest = r;
                oldI = i;
            }
        }
        if (oldest != null && oldI >= 0) {
            list.splice(oldI, 1);
            oldest.used = false;
            oldest.lastBullet = null;
            return oldest;
        }
        return null;
    }

    static function createRec(layer:Object, idx:Number):Object {
        var mc:Object = null;
        try {
            mc = layer.createEmptyMovieClip("__cfxBeam" + idx, layer.getNextHighestDepth());
        } catch (e:Error) {
            mc = null;
        }
        if (mc == null) return null;
        if (mc.blendMode !== undefined) mc.blendMode = "add";

        var thick:Number = CfxBeamLightningPatch.THICK;
        var len:Number = CfxBeamLightningPatch.BEAM_LEN;

        // Three static optics bands: halo (primary, 4.5x), sheath (secondary, 2x), white core (0.8x).
        var glow:Object = CfxBeamLightningPatch.makeChild(mc, "glow", 1);
        CfxBeamLightningPatch.drawBar(glow, len, thick * 4.5 * 0.5,
            CfxBeamLightningPatch.COL_PRIMARY, 20);
        var sheath:Object = CfxBeamLightningPatch.makeChild(mc, "sheath", 2);
        CfxBeamLightningPatch.drawBar(sheath, len, thick * 2.0 * 0.5,
            CfxBeamLightningPatch.COL_SECONDARY, 60);
        var core:Object = CfxBeamLightningPatch.makeChild(mc, "core", 3);
        CfxBeamLightningPatch.drawBar(core, len, thick * 0.8 * 0.5,
            CfxBeamLightningPatch.COL_CORE, 100);

        // Endpoint flares (solid stacked discs; cheap and pre-drawn once).
        var flareM:Object = CfxBeamLightningPatch.makeChild(mc, "fm", 4);
        CfxBeamLightningPatch.drawFlare(flareM, CfxBeamLightningPatch.FLARE_BASE);
        var flareE:Object = CfxBeamLightningPatch.makeChild(mc, "fe", 5);
        CfxBeamLightningPatch.drawFlare(flareE, CfxBeamLightningPatch.FLARE_BASE);

        // Electric arc variants, drawn once.
        var arcs:Array = [];
        var a:Number = 0;
        for (a = 0; a < CfxBeamLightningPatch.VARIANTS; a++) {
            var vc:Object = CfxBeamLightningPatch.makeChild(mc, "arc" + a, 10 + a);
            if (vc == null) continue;
            CfxBeamLightningPatch.drawVariant(vc, a + idx);
            vc._visible = false;
            arcs.push(vc);
        }
        mc._visible = false;
        return {mc: mc, glow: glow, sheath: sheath, core: core,
            flareM: flareM, flareE: flareE, arcs: arcs,
            used: false, shown: -1, arcIdx: 0, t0: 0, age: 0,
            phase: 0, rng: 1, ownerKey: "", lastBullet: null,
            sx: 0, sy: 0, ex: 0, ey: 0, len: 0, ux: 1, uy: 0};
    }

    static function makeChild(parent:Object, name:String, depth:Number):Object {
        var c:Object = null;
        try {
            c = parent.createEmptyMovieClip(name, depth);
        } catch (e:Error) {
            c = null;
        }
        return c;
    }

    // ---------------------------------------------------------------- driver

    static function tick():Void {
        if (_root["暂停"] == true) return;
        if (CfxBeamLightningPatch.active != true) return;
        var list:Array = CfxBeamLightningPatch.live;
        if (list.length == 0) {
            CfxBeamLightningPatch.active = false;
            return;
        }
        var now:Number = getTimer();
        var dur:Number = CfxBeamLightningPatch.LIFE_MS;
        var fadeMs:Number = CfxBeamLightningPatch.FADE_MS;
        var i:Number = 0;
        for (i = list.length - 1; i >= 0; i--) {
            var rec:Object = list[i];
            var mc:Object = rec.mc;
            if (mc == undefined || mc == null || mc._parent == undefined) {
                rec.used = false;
                rec.lastBullet = null;
                list.splice(i, 1);
                continue;
            }
            var age:Number = now - Number(rec.t0);
            if (age < 0) age = 0;
            rec.age = age;
            if (age >= dur) {
                mc._visible = false;
                rec.used = false;
                rec.lastBullet = null;
                list.splice(i, 1);
                continue;
            }
            var arcs:Array = rec.arcs;
            if (arcs != null && arcs.length > 0) {
                // Global clock phase: refreshed/merged shots keep the crackle cadence instead of
                // snapping back to variant 0 every 50 ms, and _alpha is only written on a variant
                // switch or during the fade tail (no per-frame vector re-raster on steady beams).
                var idx:Number = Math.floor(now / CfxBeamLightningPatch.SWAP_MS) % arcs.length;
                if (idx != rec.shown) {
                    CfxBeamLightningPatch.showVariant(rec, idx);
                    CfxBeamLightningPatch.applyRec(rec, age);
                } else if (age > dur - fadeMs) {
                    CfxBeamLightningPatch.applyRec(rec, age);
                }
            } else if (age > dur - fadeMs) {
                CfxBeamLightningPatch.applyRec(rec, age);
            }
        }
        if (list.length == 0) CfxBeamLightningPatch.active = false;
    }

    static function applyRec(rec:Object, age:Number):Void {
        var dur:Number = CfxBeamLightningPatch.LIFE_MS;
        var fadeMs:Number = CfxBeamLightningPatch.FADE_MS;
        var fade:Number = 1;
        if (age > dur - fadeMs) fade = (dur - age) / fadeMs;
        if (fade < 0) fade = 0;
        // Per-beam visual flicker in [0.86, 1.0], private LCG (never touches gameplay Math.random).
        rec.rng = (Number(rec.rng) * 16807) % 2147483647;
        var f:Number = Number(rec.rng) / 2147483647;
        var alpha:Number = 100 * fade * (0.86 + 0.14 * f);
        rec.mc._alpha = alpha;
    }

    static function showVariant(rec:Object, idx:Number):Void {
        var arcs:Array = rec.arcs;
        var i:Number = 0;
        for (i = 0; i < arcs.length; i++) {
            arcs[i]._visible = (i == idx);
        }
        rec.shown = idx;
    }

    // ---------------------------------------------------------------- static drawing

    static function drawBar(mc:Object, len:Number, halfW:Number, color:Number,
                            alpha:Number):Void {
        if (mc == null) return;
        mc.beginFill(color, alpha);
        mc.moveTo(0, -halfW);
        mc.lineTo(len, -halfW);
        mc.lineTo(len, halfW);
        mc.lineTo(0, halfW);
        mc.lineTo(0, -halfW);
        mc.endFill();
    }

    static function disc(mc:Object, r:Number, color:Number, alpha:Number):Void {
        var n:Number = 16;
        var i:Number = 0;
        mc.beginFill(color, alpha);
        mc.moveTo(r, 0);
        for (i = 1; i <= n; i++) {
            var a:Number = i / n * CfxBeamLightningPatch.TAU;
            mc.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        }
        mc.endFill();
    }

    /** Stacked additive discs: soft white-hot centre fading to the green halo. */
    static function drawFlare(mc:Object, r:Number):Void {
        if (mc == null) return;
        CfxBeamLightningPatch.disc(mc, r, 0x2CCF16, 12);
        CfxBeamLightningPatch.disc(mc, r * 0.72, 0x5CFF3A, 16);
        CfxBeamLightningPatch.disc(mc, r * 0.46, 0xC8FFC0, 34);
        CfxBeamLightningPatch.disc(mc, r * 0.25, 0xFFFFFF, 88);
    }

    static function drawVariant(mc:Object, seed:Number):Void {
        if (mc == null) return;
        var L:Number = CfxBeamLightningPatch.BEAM_LEN;
        var amp:Number = CfxBeamLightningPatch.AMP * (0.94 + (seed % 5) * 0.03);

        var ptsA:Array = CfxBeamLightningPatch.buildJagged(0, L, -2.4, amp, 27 + (seed % 2) * 2);
        CfxBeamLightningPatch.strokeBundle(mc, ptsA, 1.0);
        var ptsB:Array = CfxBeamLightningPatch.buildJagged(0, L, 2.2, amp * 0.9, 25 + ((seed + 1) % 2) * 2);
        CfxBeamLightningPatch.strokeBundle(mc, ptsB, 0.9);
        var ptsC:Array = CfxBeamLightningPatch.buildJagged(0, L, 0, amp * 0.72, 31);
        CfxBeamLightningPatch.strokeThin(mc, ptsC);

        var forks:Number = 4 + (seed % 3);
        var k:Number = 0;
        for (k = 0; k < forks; k++) {
            var src:Array = (k % 2 == 0) ? ptsA : ptsB;
            var idx:Number = 3 + Math.floor(CfxBeamLightningPatch.rnd() * (src.length - 8));
            var dir:Number = (k % 2 == 0) ? -1 : 1;
            if (k % 3 == 0) dir = -dir;
            CfxBeamLightningPatch.drawFork(mc, src, idx, dir, amp);
        }
    }

    /** Random-walk jagged polyline with sharp kinks, kept inside +-amp around yBias. */
    static function buildJagged(x0:Number, x1:Number, yBias:Number, amp:Number,
                                n:Number):Array {
        var pts:Array = [];
        var span:Number = x1 - x0;
        var y:Number = yBias + (CfxBeamLightningPatch.rnd() - 0.5) * amp * 0.4;
        var i:Number = 0;
        for (i = 0; i <= n; i++) {
            var s:Number = i / n;
            var x:Number = x0 + span * s;
            if (i > 0 && i < n) {
                var step:Number = span / n;
                x = x0 + span * s + (CfxBeamLightningPatch.rnd() - 0.5) * step * 0.85;
                var r:Number = CfxBeamLightningPatch.rnd();
                var dir:Number = CfxBeamLightningPatch.rnd() < 0.5 ? -1 : 1;
                var mag:Number = 0;
                if (r < 0.24) {
                    mag = amp * (0.52 + CfxBeamLightningPatch.rnd() * 0.48);
                } else if (r < 0.66) {
                    mag = amp * (0.20 + CfxBeamLightningPatch.rnd() * 0.26);
                } else {
                    mag = amp * (0.05 + CfxBeamLightningPatch.rnd() * 0.12);
                }
                y = y + dir * mag;
                y = y * 0.84 + yBias * 0.16;
                var env:Number = Math.pow(Math.sin(Math.PI * s), 0.22);
                if (env < 0.22) env = 0.22;
                var lim:Number = amp * env;
                var rel:Number = y - yBias;
                if (rel > lim) rel = lim;
                if (rel < -lim) rel = -lim;
                y = yBias + rel;
            } else if (i == 0) {
                y = yBias + (CfxBeamLightningPatch.rnd() - 0.5) * amp * 0.3;
            } else {
                y = yBias;
            }
            pts.push({x:x, y:y});
        }
        return pts;
    }

    static function strokeBundle(mc:Object, pts:Array, scale:Number):Void {
        CfxBeamLightningPatch.strokePath(mc, pts, 5.2 * scale,
            CfxBeamLightningPatch.COL_ARC_GLOW, 20);
        CfxBeamLightningPatch.strokePath(mc, pts, 2.3 * scale,
            CfxBeamLightningPatch.COL_ARC_MID, 56);
        CfxBeamLightningPatch.strokePath(mc, pts, 1.0 * scale,
            CfxBeamLightningPatch.COL_ARC_CORE, 94);
    }

    static function strokeThin(mc:Object, pts:Array):Void {
        CfxBeamLightningPatch.strokePath(mc, pts, 3.0,
            CfxBeamLightningPatch.COL_ARC_GLOW, 16);
        CfxBeamLightningPatch.strokePath(mc, pts, 1.3,
            CfxBeamLightningPatch.COL_ARC_MID, 46);
        CfxBeamLightningPatch.strokePath(mc, pts, 0.55,
            CfxBeamLightningPatch.COL_ARC_CORE, 72);
    }

    static function drawFork(mc:Object, pts:Array, idx:Number, dir:Number, amp:Number):Void {
        var base:Object = pts[idx];
        if (base == null) return;
        var fpts:Array = [];
        var x:Number = Number(base.x);
        var y:Number = Number(base.y);
        fpts.push({x:x, y:y});
        var segs:Number = 2 + Math.floor(CfxBeamLightningPatch.rnd() * 3);
        var j:Number = 0;
        for (j = 0; j < segs; j++) {
            var step:Number = 16 + CfxBeamLightningPatch.rnd() * 18;
            x = x + step * (0.55 + CfxBeamLightningPatch.rnd() * 0.75);
            var dy:Number = (3.5 + CfxBeamLightningPatch.rnd() * 8.5) * dir;
            if (j > 0 && CfxBeamLightningPatch.rnd() < 0.35) dy = -dy * 0.8;
            y = y + dy;
            var lim:Number = amp * 1.55;
            if (y - Number(base.y) > lim) y = Number(base.y) + lim;
            if (y - Number(base.y) < -lim) y = Number(base.y) - lim;
            fpts.push({x:x, y:y});
        }
        CfxBeamLightningPatch.strokePath(mc, fpts, 2.8,
            CfxBeamLightningPatch.COL_ARC_GLOW, 15);
        CfxBeamLightningPatch.strokePath(mc, fpts, 1.25,
            CfxBeamLightningPatch.COL_ARC_MID, 44);
        CfxBeamLightningPatch.strokePath(mc, fpts, 0.55,
            CfxBeamLightningPatch.COL_ARC_CORE, 76);
    }

    static function strokePath(mc:Object, pts:Array, width:Number, color:Number,
                               alpha:Number):Void {
        if (pts.length < 2) return;
        mc.lineStyle(width, color, alpha, true, "normal", "round", "round", 3);
        mc.moveTo(Number(pts[0].x), Number(pts[0].y));
        var i:Number = 1;
        for (i = 1; i < pts.length; i++) {
            mc.lineTo(Number(pts[i].x), Number(pts[i].y));
        }
    }
}
