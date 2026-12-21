// CfxRocketTrailPatch -- exhaust flame and grey-white smoke trail for
//   * "萨姆地狱火箭弹" / "萨姆制导火箭弹" (long rocket plume + drifting smoke)
//   * "毁灭者穿刺榴弹" (much smaller, short plume + short quick-fading wisps)
//
// The art is authored inside the bullet symbols (local +x is the nose). This patch does not
// touch the asset SWF; it hooks BulletFactory.createBulletInstance and attaches a flame clip
// plus pooled smoke puffs at the tail.
//
// Performance:
//   * the flame is drawn ONCE as a small stack of static tongues and then animated with cheap
//     scale/rotation/alpha property writes -- no clear()/beginFill/lineTo per frame;
//   * smoke puffs are pooled per bullet layer, drawn once and reused;
//   * at most EMIT_BUDGET new puffs are born per frame across all live bullets;
//   * live puff count is hard-capped, and a tiny private LCG keeps visual jitter from
//     consuming the gameplay Math.random stream.
//
// All fills are solid beginFill layers: runtime gradient fills have been observed to fail
// silently in this game's Flash build.

class CfxRocketTrailPatch {

    static var BULLETS:Array = ["萨姆地狱火箭弹", "萨姆制导火箭弹", "毁灭者穿刺榴弹"];
    static var BOOT_FLAG:String = "__cfxRocketTrailBoot";
    static var FACTORY_FLAG:String = "__cfxRocketTrailFactory";
    static var DRIVER_NAME:String = "__cfxRocketTrailFx";

    // Trail budget: bounds worst-case work for a 5-rocket salvo.
    static var MAX_PUFFS:Number = 96;
    static var EMIT_BUDGET:Number = 4;

    static var RAD:Number = 0.0174532925199433;
    static var DEG:Number = 57.2957795130823;
    static var TAU:Number = 6.283185307179586;

    // Long rocket plume (rocket art is about 81 px long).
    static var ROCKET_CFG:Object = {
        nozzleX:-35.5, nozzleY:-2.83, tailX:-40.5,
        flameLen:112, flameW:7.4,
        lenF:[1.08, 0.86, 0.58, 0.34, 0.72],
        widF:[1.28, 1.00, 0.70, 0.42, 0.46],
        colors:[0xFF4A10, 0xFF7B18, 0xFFB93A, 0xFFF4C6, 0xFF5E14],
        alphas:[48, 76, 90, 96, 52],
        swayF:[1, 0.85, 0.6, 0.35, -0.75],
        minLen:52, lenJit:3.0, swayAmp:4.2, swayAmp2:1.2,
        puffRate:2, poolMax:64, interp:false,
        r0Min:5.0, r0Span:2.2, growMin:2.3, growSpan:0.5,
        lifeMin:27, lifeSpan:7,
        trailBack:9, sideSpread:4.2,
        emitBack:0.35, emitBackSpan:0.75, sideJitter:0.55, rise:0.16,
        a0Min:62, a0Span:24, jitterX:2.2, jitterY:1.2
    };

    // Devastator grenade: the art is 40 px long / 10 px tall, so every effect is
    // scaled way down and the smoke dies quickly to stay a short wisp.
    static var GRENADE_CFG:Object = {
        nozzleX:-19.0, nozzleY:0, tailX:-21.5,
        flameLen:27, flameW:2.7,
        lenF:[1.08, 0.86, 0.58, 0.34, 0.72],
        widF:[1.28, 1.00, 0.70, 0.42, 0.46],
        colors:[0xFF4A10, 0xFF7B18, 0xFFB93A, 0xFFF4C6, 0xFF5E14],
        alphas:[42, 68, 82, 90, 46],
        swayF:[1, 0.85, 0.6, 0.35, -0.75],
        minLen:11, lenJit:0.7, swayAmp:1.3, swayAmp2:0.35,
        puffRate:4, poolMax:24, interp:true,
        r0Min:1.7, r0Span:0.9, growMin:1.9, growSpan:0.5,
        lifeMin:3, lifeSpan:3,
        trailBack:4, sideSpread:1.6,
        emitBack:0.18, emitBackSpan:0.34, sideJitter:0.5, rise:0.05,
        a0Min:46, a0Span:18, jitterX:1.1, jitterY:0.9
    };

    static var rockets:Array = [];
    static var puffs:Array = [];
    static var frame:Number = 0;
    static var emitCursor:Number = 0;
    static var rngState:Number = 1357911;
    static var lastFail:String = "";

    static function rnd():Number {
        CfxRocketTrailPatch.rngState = (CfxRocketTrailPatch.rngState * 16807) % 2147483647;
        return CfxRocketTrailPatch.rngState / 2147483647;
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
        var first:Boolean = _root[CfxRocketTrailPatch.BOOT_FLAG] != true;
        _root[CfxRocketTrailPatch.BOOT_FLAG] = true;
        if (!first) {
            CfxRocketTrailPatch.tryInstall();
            return;
        }
        var poll:MovieClip = _root["createEmptyMovieClip"]("__cfxRocketTrailPoll", 55342);
        poll.onEnterFrame = function():Void {
            if (CfxRocketTrailPatch.tryInstall() == true) {
                delete this.onEnterFrame;
                this.removeMovieClip();
                return;
            }
            CfxRocketTrailPatch.frame = CfxRocketTrailPatch.frame + 1;
            if (CfxRocketTrailPatch.frame > 1800) {
                delete this.onEnterFrame;
                this.removeMovieClip();
            }
        };
    }

    static function tryInstall():Boolean {
        if (_root[CfxRocketTrailPatch.FACTORY_FLAG] == true) {
            CfxRocketTrailPatch.ensureDriver();
            return true;
        }
        var F:Object = CfxRocketTrailPatch.pkg("org.flashNight.arki.bullet.Factory.BulletFactory");
        if (F == null || typeof F.createBulletInstance != "function") {
            CfxRocketTrailPatch.lastFail = "no factory";
            return false;
        }
        _root[CfxRocketTrailPatch.FACTORY_FLAG] = true;
        var orig:Function = F.createBulletInstance;
        F.createBulletInstance = function(Obj:Object, shooter:Object, shootingAngle:Number):Object {
            // 2026-12-21: XL2 pulse rounds and A-24 grenades are slow/persistent and must read
            // above doors and foreground props. Mount only these two species on the topmost
            // world layer by briefly pointing the factory's attach host at it.
            var kind:String = (Obj == null) ? "" : String(Obj["子弹种类"]);
            var gw:MovieClip = _root["gameworld"];
            var top:MovieClip = null;
            var zone:MovieClip = null;
            if (gw != null && (kind == "XL2慢光脉冲弹" || kind == "毁灭者穿刺榴弹")) {
                top = CfxRocketTrailPatch.topLayer(gw);
                if (top != null) {
                    zone = gw["子弹区域"];
                    if (zone == null || zone === top) top = null;
                }
            }
            var b:Object = null;
            if (top != null) {
                gw["子弹区域"] = top;
                try {
                    b = orig.call(this, Obj, shooter, shootingAngle);
                } finally {
                    gw["子弹区域"] = zone;
                }
            } else {
                b = orig.call(this, Obj, shooter, shootingAngle);
            }
            if (b != null && Obj != null && CfxRocketTrailPatch.cfgFor(Obj["子弹种类"]) != null) {
                CfxRocketTrailPatch.arm(b, CfxRocketTrailPatch.cfgFor(Obj["子弹种类"]));
            }
            return b;
        };
        CfxRocketTrailPatch.ensureDriver();
        return true;
    }

    /** Dedicated topmost world layer (above 效果 / corpse stamps) for the three weapons. */
    static function topLayer(gw:MovieClip):MovieClip {
        if (gw == null || gw._parent == undefined) return null;
        var layer:MovieClip = gw["顶层子弹"];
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

    static function cfgFor(kind:Object):Object {
        var k:String = String(kind);
        if (k == "毁灭者穿刺榴弹") return CfxRocketTrailPatch.GRENADE_CFG;
        var i:Number = 0;
        if (k == "萨姆地狱火箭弹" || k == "萨姆制导火箭弹") return CfxRocketTrailPatch.ROCKET_CFG;
        return null;
    }

    static function ensureDriver():Void {
        if (_root[CfxRocketTrailPatch.DRIVER_NAME] != undefined) return;
        var drv:MovieClip = _root["createEmptyMovieClip"](CfxRocketTrailPatch.DRIVER_NAME, 55343);
        drv.onEnterFrame = function():Void {
            CfxRocketTrailPatch.tick();
        };
    }

    // ---------------------------------------------------------------- attach

    static function arm(b:Object, cfg:Object):Void {
        if (b == null || cfg == null || b.__cfxRkArmed == true) return;
        b.__cfxRkArmed = true;
        var fl:Object = null;
        try {
            fl = b.createEmptyMovieClip("__cfxRkFlame", 20);
        } catch (e:Error) {
            fl = null;
        }
        if (fl == null) return;

        // Draw the plume layers once, anchored at the nozzle; they only get transformed later.
        var layers:Array = [];
        var lenF:Array = cfg.lenF;
        var widF:Array = cfg.widF;
        var colors:Array = cfg.colors;
        var alphas:Array = cfg.alphas;
        var i:Number = 0;
        for (i = 0; i < lenF.length; i++) {
            var mc:Object = null;
            try {
                mc = fl.createEmptyMovieClip("l" + i, i + 1);
            } catch (e2:Error) {
                mc = null;
            }
            if (mc == null) continue;
            mc._x = Number(cfg.nozzleX);
            mc._y = Number(cfg.nozzleY);
            CfxRocketTrailPatch.drawTongue(mc, 100,
                Number(cfg.flameW) * Number(widF[i]),
                Number(colors[i]), Number(alphas[i]), i);
            layers.push(mc);
        }
        if (layers.length == 0) {
            try { fl.removeMovieClip(); } catch (e3:Error) {}
            return;
        }
        var rec:Object = {rocket:b, flame:fl, layers:layers, cfg:cfg, t:0,
            phase:CfxRocketTrailPatch.rnd() * CfxRocketTrailPatch.TAU,
            lastX:0, lastY:0};
        if (cfg.interp == true) {
            var p:Object = CfxRocketTrailPatch.tailWorld(b, cfg);
            rec.lastX = p.x;
            rec.lastY = p.y;
        }
        CfxRocketTrailPatch.rockets.push(rec);
        // Draw one frame right away so there is no blank frame at the muzzle.
        CfxRocketTrailPatch.updateFlame(rec);
    }

    static function tailWorld(b:Object, cfg:Object):Object {
        var rot:Number = Number(b._rotation) * CfxRocketTrailPatch.RAD;
        var cs:Number = Math.cos(rot);
        var sn:Number = Math.sin(rot);
        var sx:Number = Number(b._xscale) / 100;
        var sy:Number = Number(b._yscale) / 100;
        if (!(Math.abs(sx) > 0.01)) sx = 1;
        if (!(Math.abs(sy) > 0.01)) sy = 1;
        var px:Number = Number(cfg.tailX) * sx;
        var py:Number = Number(cfg.nozzleY) * sy;
        return {x: Number(b._x) + px * cs - py * sn, y: Number(b._y) + px * sn + py * cs};
    }

    // ---------------------------------------------------------------- driver

    static function tick():Void {
        if (_root["暂停"] == true) return;
        CfxRocketTrailPatch.frame = CfxRocketTrailPatch.frame + 1;
        CfxRocketTrailPatch.updateRockets();
        CfxRocketTrailPatch.emitAll();
        if (CfxRocketTrailPatch.puffs.length > 0) CfxRocketTrailPatch.updatePuffs();
    }

    static function updateRockets():Void {
        var arr:Array = CfxRocketTrailPatch.rockets;
        var i:Number = 0;
        for (i = arr.length - 1; i >= 0; i--) {
            var r:Object = arr[i];
            var b:Object = r.rocket;
            if (b == undefined || b == null || b._parent == undefined) {
                arr.splice(i, 1);
                continue;
            }
            // Treat any transition to the symbol's last ("消失") frame as dead.
            var cf:Number = Number(b._currentframe);
            var tf:Number = Number(b._totalframes);
            if (cf >= 3 || (tf >= 2 && cf >= tf)) {
                arr.splice(i, 1);
                continue;
            }
            r.t = Number(r.t) + 1;
            CfxRocketTrailPatch.updateFlame(r);
        }
    }

    // ---------------------------------------------------------------- flame

    static function updateFlame(rec:Object):Void {
        var layers:Array = rec.layers;
        if (layers == null || layers.length == 0) return;
        var cfg:Object = rec.cfg;
        var t:Number = Number(rec.t);
        var ph:Number = Number(rec.phase);
        var fl:Number = Number(cfg.flameLen);
        // Deterministic wobble keeps the plume alive without consuming gameplay randomness.
        var wob:Number = Math.sin(t * 0.82 + ph) * 0.55 + Math.sin(t * 1.87 + ph * 1.7) * 0.30;
        var len:Number = fl * (1 + 0.18 * wob)
            + Math.sin(t * 3.7 + ph * 3.1) * Number(cfg.lenJit);
        var minLen:Number = Number(cfg.minLen);
        if (len < minLen) len = minLen;
        var sway:Number = Math.sin(t * 0.63 + ph * 2.1) * Number(cfg.swayAmp)
            + Math.sin(t * 2.93 + ph) * Number(cfg.swayAmp2);

        var lenF:Array = cfg.lenF;
        var swayF:Array = cfg.swayF;
        var i:Number = 0;
        for (i = 0; i < layers.length; i++) {
            var mc:Object = layers[i];
            var lf:Number = 1 + 0.14 * Math.sin(t * 1.03 + ph * 1.3 + i * 1.7);
            var wf:Number = 1 + 0.15 * Math.sin(t * 1.37 + ph * 0.9 + i * 2.1);
            // Base tongue is 100 px long, so _xscale in percent == length in px.
            mc._xscale = len * Number(lenF[i]) * lf;
            mc._yscale = 100 * wf;
            mc._rotation = (sway / fl) * CfxRocketTrailPatch.DEG
                * Number(swayF[i]) + Math.sin(t * 1.9 + ph + i) * 0.7;
            mc._alpha = 84 + 16 * Math.sin(t * 2.3 + ph + i * 1.25);
        }
    }

    /** Static teardrop tongue drawn once at the origin, extending backwards (-x) to -len. */
    static function drawTongue(mc:Object, len:Number, halfW:Number, color:Number,
                               alpha:Number, mode:Number):Void {
        var seg:Number = 9;
        var i:Number = 0;
        mc.beginFill(color, alpha);
        for (i = 0; i <= seg; i++) {
            var s:Number = i / seg;
            var taper:Number = Math.pow(1 - s, 0.78);
            var ripple:Number = 1 + 0.11 * Math.sin(s * 8.5 + mode * 1.3);
            var hw:Number = halfW * taper * ripple;
            var x:Number = -len * s;
            var cy:Number = Math.sin(s * 6.2 + mode * 1.3) * (halfW * 0.2 * s);
            if (i == 0) mc.moveTo(0, -halfW);
            else mc.lineTo(x, cy - hw);
        }
        for (i = seg; i >= 0; i--) {
            var s2:Number = i / seg;
            var taper2:Number = Math.pow(1 - s2, 0.78);
            var ripple2:Number = 1 + 0.11 * Math.sin(s2 * 8.5 + mode * 1.3);
            var hw2:Number = halfW * taper2 * ripple2;
            var x2:Number = -len * s2;
            var cy2:Number = Math.sin(s2 * 6.2 + mode * 1.3) * (halfW * 0.2 * s2);
            if (i == 0) mc.lineTo(0, halfW);
            else mc.lineTo(x2, cy2 + hw2);
        }
        mc.endFill();
    }

    // ---------------------------------------------------------------- smoke

    /** Spawn at most EMIT_BUDGET puffs this frame, shared round-robin across live bullets. */
    static function emitAll():Void {
        var arr:Array = CfxRocketTrailPatch.rockets;
        var n:Number = arr.length;
        if (n == 0) return;
        var budget:Number = CfxRocketTrailPatch.EMIT_BUDGET;
        var start:Number = CfxRocketTrailPatch.emitCursor % n;
        if (start < 0) start = 0;
        var k:Number = 0;
        for (k = 0; k < n; k++) {
            var r:Object = arr[(start + k) % n];
            var cfg:Object = r.cfg;
            var rate:Number = Number(cfg.puffRate);
            var interp:Boolean = (cfg.interp == true);
            var cur:Object = null;
            if (interp) cur = CfxRocketTrailPatch.tailWorld(r.rocket, cfg);
            var give:Number = 0;
            while (give < rate && budget > 0) {
                var frac:Number = rate > 1 ? (give + 0.5) / rate : 1;
                if (!CfxRocketTrailPatch.emitPuff(r, frac, cur)) break;
                budget = budget - 1;
                give = give + 1;
            }
            if (interp && cur != null) {
                r.lastX = cur.x;
                r.lastY = cur.y;
            }
        }
        CfxRocketTrailPatch.emitCursor = (start + 1) % n;
    }

    static function acquirePuff(layer:Object, maxPool:Number):Object {
        var pool:Array = layer.__cfxRkPool;
        if (pool == undefined) {
            pool = [];
            layer.__cfxRkPool = pool;
        }
        var i:Number = 0;
        for (i = 0; i < pool.length; i++) {
            var c:Object = pool[i];
            if (c != undefined && c._parent != undefined && c.__used != true) {
                c.__used = true;
                return c;
            }
        }
        if (pool.length >= maxPool) return null;
        var idx:Number = pool.length;
        var clip:Object = null;
        try {
            clip = layer.createEmptyMovieClip("__cfxRkSmokeP" + idx, layer.getNextHighestDepth());
        } catch (e:Error) {
            clip = null;
        }
        if (clip == null) return null;
        CfxRocketTrailPatch.drawPuff(clip, CfxRocketTrailPatch.rnd());
        clip.__used = true;
        pool.push(clip);
        return clip;
    }

    static function emitPuff(rec:Object, frac:Number, cur:Object):Boolean {
        if (CfxRocketTrailPatch.puffs.length >= CfxRocketTrailPatch.MAX_PUFFS) return false;
        var rocket:Object = rec.rocket;
        var cfg:Object = rec.cfg;
        var layer:Object = rocket._parent;
        if (layer == null || typeof layer.createEmptyMovieClip != "function") return false;
        var clip:Object = CfxRocketTrailPatch.acquirePuff(layer, Number(cfg.poolMax));
        if (clip == null) return false;

        var rot:Number = Number(rocket._rotation) * CfxRocketTrailPatch.RAD;
        var cs:Number = Math.cos(rot);
        var sn:Number = Math.sin(rot);
        var sx:Number = Number(rocket._xscale) / 100;
        var sy:Number = Number(rocket._yscale) / 100;
        if (!(Math.abs(sx) > 0.01)) sx = 1;
        if (!(Math.abs(sy) > 0.01)) sy = 1;

        var wx:Number = 0;
        var wy:Number = 0;
        if (cfg.interp == true && cur != null) {
            wx = Number(rec.lastX) + (Number(cur.x) - Number(rec.lastX)) * frac
                + (CfxRocketTrailPatch.rnd() - 0.5) * Number(cfg.jitterX);
            wy = Number(rec.lastY) + (Number(cur.y) - Number(rec.lastY)) * frac
                + (CfxRocketTrailPatch.rnd() - 0.5) * Number(cfg.jitterY);
        } else {
            var bx:Number = Number(rocket._x);
            var by:Number = Number(rocket._y);
            var lx:Number = Number(cfg.tailX) - CfxRocketTrailPatch.rnd() * Number(cfg.trailBack);
            var ly:Number = Number(cfg.nozzleY)
                + (CfxRocketTrailPatch.rnd() - 0.5) * Number(cfg.sideSpread);
            var px:Number = lx * sx;
            var py:Number = ly * sy;
            wx = bx + px * cs - py * sn;
            wy = by + px * sn + py * cs;
        }

        clip._visible = true;
        clip._x = wx;
        clip._y = wy;
        clip._rotation = CfxRocketTrailPatch.rnd() * 360;

        // Exhaust curls slightly backwards and rises gently as it ages.
        var back:Number = Number(cfg.emitBack) + CfxRocketTrailPatch.rnd() * Number(cfg.emitBackSpan);
        var side:Number = (CfxRocketTrailPatch.rnd() - 0.5) * Number(cfg.sideJitter);
        var vx:Number = -cs * back - sn * side;
        var vy:Number = -sn * back + cs * side - Number(cfg.rise);

        var r0:Number = Number(cfg.r0Min) + CfxRocketTrailPatch.rnd() * Number(cfg.r0Span);
        var r1:Number = r0 * (Number(cfg.growMin) + CfxRocketTrailPatch.rnd() * Number(cfg.growSpan));
        var life:Number = Number(cfg.lifeMin) + Math.floor(CfxRocketTrailPatch.rnd() * Number(cfg.lifeSpan));
        var rec2:Object = {clip:clip, age:0, life:life, vx:vx, vy:vy,
            r0:r0, r1:r1, vr:(CfxRocketTrailPatch.rnd() - 0.5) * 2.4,
            a0:Number(cfg.a0Min) + CfxRocketTrailPatch.rnd() * Number(cfg.a0Span),
            squash:0.86 + CfxRocketTrailPatch.rnd() * 0.24};
        CfxRocketTrailPatch.puffs.push(rec2);
        CfxRocketTrailPatch.applyPuff(rec2);
        return true;
    }

    static function updatePuffs():Void {
        var arr:Array = CfxRocketTrailPatch.puffs;
        var i:Number = 0;
        for (i = arr.length - 1; i >= 0; i--) {
            var p:Object = arr[i];
            var clip:Object = p.clip;
            if (clip == undefined || clip == null || clip._parent == undefined) {
                arr.splice(i, 1);
                continue;
            }
            p.age = p.age + 1;
            if (p.age >= p.life) {
                clip._visible = false;
                clip.__used = false;
                arr.splice(i, 1);
                continue;
            }
            clip._x = clip._x + p.vx;
            clip._y = clip._y + p.vy;
            p.vx = p.vx * 0.94;
            p.vy = p.vy * 0.94 - 0.045;
            clip._rotation = clip._rotation + p.vr;
            CfxRocketTrailPatch.applyPuff(p);
        }
    }

    static function applyPuff(p:Object):Void {
        var k:Number = p.age / p.life;
        var grow:Number = 1 - Math.pow(1 - k, 1.7);
        var r:Number = p.r0 + (p.r1 - p.r0) * grow;
        var sc:Number = r * 10; // shape was drawn at radius ~10 px
        var clip:Object = p.clip;
        clip._xscale = sc;
        clip._yscale = sc * p.squash;
        var fade:Number = 1 - k;
        clip._alpha = p.a0 * fade * (0.55 + 0.45 * fade);
    }

    /** Lumpy grey-white smoke puff drawn at ~10 px radius; the clip is scaled up as it ages. */
    static function drawPuff(mc:Object, seed:Number):Void {
        var n:Number = 14;
        var i:Number = 0;
        // Soft grey body.
        mc.beginFill(0xAFAEAA, 46);
        for (i = 0; i <= n; i++) {
            var a:Number = i / n * CfxRocketTrailPatch.TAU;
            var r:Number = 10 * (0.82 + 0.15 * Math.sin(a * 3 + seed * 19) + 0.08 * Math.sin(a * 5 + seed * 31));
            var x:Number = Math.cos(a) * r;
            var y:Number = Math.sin(a) * r;
            if (i == 0) mc.moveTo(x, y);
            else mc.lineTo(x, y);
        }
        mc.endFill();
        // Lighter grey-white core, nudged a little inside the puff.
        var ox:Number = (seed - 0.5) * 2.2;
        var oy:Number = -1.5;
        mc.beginFill(0xDCDBD6, 62);
        for (i = 0; i <= n; i++) {
            var a2:Number = i / n * CfxRocketTrailPatch.TAU;
            var r2:Number = 7.4 * (0.82 + 0.14 * Math.sin(a2 * 3 + seed * 23 + 1.4) + 0.07 * Math.sin(a2 * 5 + seed * 17));
            var x2:Number = ox + Math.cos(a2) * r2;
            var y2:Number = oy + Math.sin(a2) * r2;
            if (i == 0) mc.moveTo(x2, y2);
            else mc.lineTo(x2, y2);
        }
        mc.endFill();
        // Bright highlight on the upper side.
        mc.beginFill(0xF6F4EF, 58);
        for (i = 0; i <= n; i++) {
            var a3:Number = i / n * CfxRocketTrailPatch.TAU;
            var r3:Number = 4.4 * (0.85 + 0.12 * Math.sin(a3 * 3 + seed * 11));
            var x3:Number = ox - 0.8 + Math.cos(a3) * r3;
            var y3:Number = oy - 1.8 + Math.sin(a3) * r3;
            if (i == 0) mc.moveTo(x3, y3);
            else mc.lineTo(x3, y3);
        }
        mc.endFill();
    }
}
