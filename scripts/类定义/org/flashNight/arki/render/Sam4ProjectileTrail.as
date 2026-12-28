import org.flashNight.neur.Event.EventBus;
import org.flashNight.arki.scene.StageReturnFlow;
import org.flashNight.arki.render.VisualRandom;
import org.flashNight.sara.util.ObjectPool;

/**
 * 三种萨姆弹体的专用表现：静态几何 + 逐有效帧变换，永不写伤害/运动/经济。
 * BulletFactory 出生接入，BulletLifecycle 安全销毁出口退役，SceneChanged 清场。
 * 复用现役池/视觉 RNG/有效帧事件；不提供通用粒子框架或第二个根驱动。
 * 上限：32 个尾焰（每个5层）、96个烟团、每个有效帧最多出生4团。
 * 缺少效果层/达到预算时保留原始弹体美术；制导光/静态尾迹仍由资产所有。
 */
class org.flashNight.arki.render.Sam4ProjectileTrail {
    private static var MAX_ROCKETS:Number = 32;
    private static var MAX_PUFFS:Number = 96;
    private static var EMIT_BUDGET:Number = 4;
    private static var RAD:Number = 0.0174532925199433;
    private static var DEG:Number = 57.2957795130823;
    private static var TAU:Number = 6.283185307179586;
    private static var ROCKET_CFG:Object = {
        nozzleX:-35.5, nozzleY:-2.83, tailX:-40.5, vanishFrame:3,
        flameLen:112, flameW:7.4,
        lenF:[1.08, 0.86, 0.58, 0.34, 0.72],
        widF:[1.28, 1.00, 0.70, 0.42, 0.46],
        colors:[0xFF4A10, 0xFF7B18, 0xFFB93A, 0xFFF4C6, 0xFF5E14],
        alphas:[48, 76, 90, 96, 52],
        swayF:[1, 0.85, 0.6, 0.35, -0.75],
        minLen:52, lenJit:3.0, swayAmp:4.2, swayAmp2:1.2,
        puffRate:2, interp:false,
        r0Min:5.0, r0Span:2.2, growMin:2.3, growSpan:0.5,
        lifeMin:27, lifeSpan:7,
        trailBack:9, sideSpread:4.2,
        emitBack:0.35, emitBackSpan:0.75, sideJitter:0.55, rise:0.16,
        a0Min:62, a0Span:24, jitterX:2.2, jitterY:1.2
    };

    // Devastator grenade: the art is 40 px long / 10 px tall, so every effect is
    // scaled way down and the smoke dies quickly to stay a short wisp.
    private static var GRENADE_CFG:Object = {
        nozzleX:-19.0, nozzleY:0, tailX:-21.5, vanishFrame:2,
        flameLen:27, flameW:2.7,
        lenF:[1.08, 0.86, 0.58, 0.34, 0.72],
        widF:[1.28, 1.00, 0.70, 0.42, 0.46],
        colors:[0xFF4A10, 0xFF7B18, 0xFFB93A, 0xFFF4C6, 0xFF5E14],
        alphas:[42, 68, 82, 90, 46],
        swayF:[1, 0.85, 0.6, 0.35, -0.75],
        minLen:11, lenJit:0.7, swayAmp:1.3, swayAmp2:0.35,
        puffRate:4, interp:true,
        r0Min:1.7, r0Span:0.9, growMin:1.9, growSpan:0.5,
        lifeMin:3, lifeSpan:3,
        trailBack:4, sideSpread:1.6,
        emitBack:0.18, emitBackSpan:0.34, sideJitter:0.5, rise:0.05,
        a0Min:46, a0Span:18, jitterX:1.1, jitterY:0.9
    };

    // Wolf2 战斗手枪小型榴弹 (17 px body) / 柴油动力榴弹罐 (16 px): the same five-layer
    // flame and smoke puffs as the XPML rocket path, scaled down to a short lively plume.
    // vanishFrame 3 matches the created MovieClip timeline (f1 flight, f2 hold, f3 消失).
    private static var SMALL_GRENADE_CFG:Object = {
        nozzleX:-7.4, nozzleY:0, tailX:-8.8, vanishFrame:3,
        flameLen:30, flameW:1.9,
        lenF:[1.08, 0.86, 0.58, 0.34, 0.72],
        widF:[1.28, 1.00, 0.70, 0.42, 0.46],
        colors:[0xFF4A10, 0xFF7B18, 0xFFB93A, 0xFFF4C6, 0xFF5E14],
        alphas:[42, 68, 82, 90, 46],
        swayF:[1, 0.85, 0.6, 0.35, -0.75],
        minLen:12, lenJit:0.8, swayAmp:1.4, swayAmp2:0.4,
        puffRate:3, interp:true,
        r0Min:1.5, r0Span:0.8, growMin:2.0, growSpan:0.5,
        lifeMin:5, lifeSpan:4,
        trailBack:4, sideSpread:1.7,
        emitBack:0.18, emitBackSpan:0.34, sideJitter:0.5, rise:0.06,
        a0Min:48, a0Span:18, jitterX:1.1, jitterY:0.9
    };

    private static var DIESEL_CANISTER_CFG:Object = {
        nozzleX:-7.0, nozzleY:0, tailX:-8.2, vanishFrame:3,
        flameLen:26, flameW:2.2,
        lenF:[1.08, 0.86, 0.58, 0.34, 0.72],
        widF:[1.28, 1.00, 0.70, 0.42, 0.46],
        colors:[0xFF4A10, 0xFF7B18, 0xFFB93A, 0xFFF4C6, 0xFF5E14],
        alphas:[40, 66, 80, 88, 44],
        swayF:[1, 0.85, 0.6, 0.35, -0.75],
        minLen:11, lenJit:0.7, swayAmp:1.3, swayAmp2:0.35,
        puffRate:3, interp:true,
        r0Min:1.7, r0Span:0.9, growMin:1.9, growSpan:0.5,
        lifeMin:5, lifeSpan:4,
        trailBack:4, sideSpread:1.6,
        emitBack:0.18, emitBackSpan:0.34, sideJitter:0.5, rise:0.05,
        a0Min:46, a0Span:18, jitterX:1.1, jitterY:0.9
    };

    private static var rockets:Array = [];
    private static var puffs:Array = [];
    private static var worldToken:Object;
    private static var smoke:MovieClip;
    private static var pool:ObjectPool;
    private static var bus:EventBus;
    private static var session:Object;
    private static var listening:Boolean = false;
    private static var lastFrame:Number = -1;
    private static var emitCursor:Number = 0;

    private static function config(kind:String):Object {
        if (kind == "毁灭者穿刺榴弹") return GRENADE_CFG;
        if (kind == "小型榴弹" || kind == "小型榴弹直射") return SMALL_GRENADE_CFG;
        if (kind == "柴油动力榴弹罐") return DIESEL_CANISTER_CFG;
        if (kind == "萨姆地狱火箭弹" || kind == "萨姆制导火箭弹") return ROCKET_CFG;
        return null;
    }

    /** XPML unit bullets and A-24 region bullets share the same local effect owner. */
    public static function bind(bullet:MovieClip, kind:String):Boolean {
        var cfg:Object = config(kind);
        if (cfg == null || bullet._parent == undefined || _root.是否视觉元素 === false) return false;
        var world:MovieClip = _root.gameworld;
        var token:Object = StageReturnFlow.worldIdentity(world);
        if (world._parent == undefined || token == null) return false;
        if (worldToken !== token) { resetScene(); worldToken = token; }
        if (bullet.__sam4TrailOwner != null) return true;
        if (rockets.length >= MAX_ROCKETS) return false;
        if (bus == null) {
            bus = EventBus.getInstance();
            session = createSession(token);
            bus.subscribe("SceneChanged", session.onSceneChanged, session);
        }
        if (smoke == null && world.效果 != null && world.效果._parent != undefined) {
            smoke = world.效果.createEmptyMovieClip("__sam4ProjectileSmoke", world.效果.getNextHighestDepth());
            if (smoke != null) {
                smoke.__sam4SmokeOwner = token;
                // ObjectPool applies both callbacks to the clip it lends or reclaims.
                pool = new ObjectPool(createPuff,
                    function():Void { this._visible = true; },
                    function():Void { this._visible = false; },
                    smoke, MAX_PUFFS, 0, true, false, []);
            }
        }
        var flame:MovieClip = bullet.createEmptyMovieClip("__sam4ProjectileFlame", bullet.getNextHighestDepth());
        if (flame == null) return false;
        var record:Object = {bullet:bullet, flame:flame, cfg:cfg, layers:[], age:0,
            phase:VisualRandom.nextFloat() * TAU, index:rockets.length,
            point:{x:0,y:0}, axis:{x:0,y:0}, dirX:1, dirY:0, lastX:0, lastY:0};
        bullet.__sam4TrailOwner = record;
        flame.__sam4TrailOwner = record;
        rockets.push(record);
        for (var i:Number = 0; i < 5; i++) {
            var layer:MovieClip = flame.createEmptyMovieClip("layer" + i, flame.getNextHighestDepth());
            layer._x = cfg.nozzleX; layer._y = cfg.nozzleY;
            drawTongue(layer, 100, cfg.flameW * cfg.widF[i], cfg.colors[i], cfg.alphas[i], i);
            record.layers.push(layer);
        }
        if (smoke != null) {
            tailPosition(record);
            record.lastX = record.point.x; record.lastY = record.point.y;
        }
        updateFlame(record);
        if (!listening) {
            lastFrame = _root.server.gameFrame;
            listening = bus.subscribe("frameUpdate", session.onFrame, session);
        }
        return true;
    }

    /** O(1) swap/pop, guarded by the ordinary record on both clips (AVM1 path reuse). */
    public static function release(bullet:Object):Void {
        var record:Object = bullet.__sam4TrailOwner;
        if (record != null) retire(record);
    }

    private static function retire(record:Object):Void {
        var index:Number = record.index;
        if (rockets[index] !== record) return;
        var last:Object = rockets.pop();
        if (last !== record) { rockets[index] = last; last.index = index; }
        if (record.bullet.__sam4TrailOwner === record) delete record.bullet.__sam4TrailOwner;
        if (record.flame.__sam4TrailOwner === record) record.flame.removeMovieClip();
        record.bullet = record.flame = record.layers = record.cfg = record.point = record.axis = null;
        record.index = -1;
    }

    public static function resetScene():Void {
        if (bus != null) {
            bus.unsubscribe("frameUpdate", session.onFrame, session);
            bus.unsubscribe("SceneChanged", session.onSceneChanged, session);
        }
        listening = false;
        while (rockets.length > 0) retire(rockets[rockets.length - 1]);
        puffs.length = 0;
        // Old MovieClip handles may resolve a recreated path. Only the ordinary
        // container token permits removal; otherwise the old world already owns cleanup.
        if (smoke != null && smoke.__sam4SmokeOwner === worldToken) {
            if (pool != null) pool.clearPool();
            smoke.removeMovieClip();
        }
        smoke = null; pool = null; bus = null; worldToken = null; session = null;
        lastFrame = -1; emitCursor = 0;
    }

    // Capture this scene once, outside bind's bullet scope. CS6 static methods
    // have no receiver, and a callback already in flight can outlive unsubscribe.
    private static function createSession(token:Object):Object {
        var owner:Object = {world:token};
        owner.onFrame = function():Void { Sam4ProjectileTrail.tick(owner); };
        owner.onSceneChanged = function():Void {
            if (owner === Sam4ProjectileTrail.session) Sam4ProjectileTrail.resetScene();
        };
        return owner;
    }

    private static function tick(owner:Object):Void {
        if (owner !== session) return;
        // Cancellation stays reachable on raw frames while PauseManager holds combat.
        if (worldToken !== _root.gameworld.__stageReturnWorldIdentity || _root.gameworld._parent == undefined
                || (smoke != null && (smoke._parent == undefined || smoke.__sam4SmokeOwner !== worldToken))) { resetScene(); return; }
        for (var i:Number = rockets.length - 1; i >= 0; i--) {
            var r:Object = rockets[i];
            var b:MovieClip = r.bullet;
            if (b._parent == undefined || b.__sam4TrailOwner !== r || b._currentframe >= r.cfg.vanishFrame
                    || b._samDetonated === true) retire(r);
        }
        var frame:Number = _root.server.gameFrame;
        if (!_root.暂停 && _root.server.gameFrameAdvanced && frame !== lastFrame) {
            lastFrame = frame;
            for (i = rockets.length - 1; i >= 0; i--) { r = rockets[i]; r.age++; updateFlame(r); }
            updatePuffs();
            if (pool != null) emitAll();
        }
        if (rockets.length == 0 && puffs.length == 0 && listening) {
            bus.unsubscribe("frameUpdate", session.onFrame, session);
            listening = false;
        }
    }

    /** Reuses one point per active bullet; smoke is expressed in the real effects layer. */
    private static function tailPosition(record:Object):Void {
        var p:Object = record.point;
        p.x = record.cfg.tailX; p.y = record.cfg.nozzleY;
        var axis:Object = record.axis;
        axis.x = p.x + 1; axis.y = p.y;
        record.bullet.localToGlobal(p);
        smoke.globalToLocal(p);
        record.bullet.localToGlobal(axis);
        smoke.globalToLocal(axis);
        var dx:Number = axis.x - p.x, dy:Number = axis.y - p.y;
        var length:Number = Math.sqrt(dx * dx + dy * dy);
        if (length > 0.0001) { record.dirX = dx / length; record.dirY = dy / length; }
    }

    private static function emitAll():Void {
        var n:Number = rockets.length;
        if (n == 0) return;
        var budget:Number = EMIT_BUDGET;
        var start:Number = emitCursor % n;
        for (var k:Number = 0; k < n; k++) {
            var r:Object = rockets[(start + k) % n];
            tailPosition(r);
            var rate:Number = r.cfg.puffRate;
            for (var give:Number = 0; give < rate && budget > 0 && puffs.length < MAX_PUFFS; give++) {
                emitPuff(r, (give + 0.5) / rate);
                budget--;
            }
            r.lastX = r.point.x; r.lastY = r.point.y;
        }
        emitCursor = (start + 1) % n;
    }

    private static function createPuff(parent:MovieClip):MovieClip {
        var depth:Number = parent.getNextHighestDepth();
        var clip:MovieClip = parent.createEmptyMovieClip("puff" + depth, depth);
        drawPuff(clip, VisualRandom.nextFloat());
        return clip;
    }

    private static function emitPuff(record:Object, fraction:Number):Void {
        var c:Object = record.cfg;
        var bullet:MovieClip = record.bullet;
        var clip:MovieClip = pool.getObject();
        var x:Number = record.point.x;
        var y:Number = record.point.y;
        if (c.interp) {
            x = record.lastX + (x - record.lastX) * fraction;
            y = record.lastY + (y - record.lastY) * fraction;
        }
        // Reuse the nozzle basis in the actual smoke plane. Parent rotation/mirroring
        // is included once per bullet, rather than two trig calls per emitted puff.
        var cs:Number = record.dirX, sn:Number = record.dirY;
        var back:Number = VisualRandom.nextFloat() * c.trailBack;
        var side:Number = (VisualRandom.nextFloat() - 0.5) * c.sideSpread;
        clip._x = x - cs * back - sn * side + (VisualRandom.nextFloat() - 0.5) * c.jitterX;
        clip._y = y - sn * back + cs * side + (VisualRandom.nextFloat() - 0.5) * c.jitterY;
        clip._rotation = VisualRandom.nextFloat() * 360;
        back = c.emitBack + VisualRandom.nextFloat() * c.emitBackSpan;
        side = (VisualRandom.nextFloat() - 0.5) * c.sideJitter;
        clip.vx = -cs * back - sn * side;
        clip.vy = -sn * back + cs * side - c.rise;
        clip.age = 0;
        clip.life = c.lifeMin + Math.floor(VisualRandom.nextFloat() * c.lifeSpan);
        clip.r0 = c.r0Min + VisualRandom.nextFloat() * c.r0Span;
        clip.r1 = clip.r0 * (c.growMin + VisualRandom.nextFloat() * c.growSpan);
        clip.vr = (VisualRandom.nextFloat() - 0.5) * 2.4;
        clip.a0 = c.a0Min + VisualRandom.nextFloat() * c.a0Span;
        clip.squash = 0.86 + VisualRandom.nextFloat() * 0.24;
        puffs.push(clip);
        applyPuff(clip);
    }

    private static function updatePuffs():Void {
        for (var i:Number = puffs.length - 1; i >= 0; i--) {
            var p:MovieClip = puffs[i];
            p.age++;
            if (p.age >= p.life || p._parent == undefined) {
                if (p._parent != undefined) pool.releaseObject(p);
                var last:MovieClip = MovieClip(puffs.pop());
                if (i < puffs.length) puffs[i] = last;
                continue;
            }
            p._x += p.vx; p._y += p.vy;
            p.vx *= 0.94; p.vy = p.vy * 0.94 - 0.045;
            p._rotation += p.vr;
            applyPuff(p);
        }
    }

    private static function applyPuff(p:MovieClip):Void {
        var k:Number = p.age / p.life;
        var r:Number = p.r0 + (p.r1 - p.r0) * (1 - Math.pow(1 - k, 1.7));
        p._xscale = r * 10; p._yscale = p._xscale * p.squash;
        var fade:Number = 1 - k;
        p._alpha = p.a0 * fade * (0.55 + 0.45 * fade);
    }

    private static function updateFlame(rec:Object):Void {
        var layers:Array = rec.layers;
        if (layers == null || layers.length == 0) return;
        var cfg:Object = rec.cfg;
        var t:Number = Number(rec.age);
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
            mc._rotation = (sway / fl) * DEG
                * Number(swayF[i]) + Math.sin(t * 1.9 + ph + i) * 0.7;
            mc._alpha = 84 + 16 * Math.sin(t * 2.3 + ph + i * 1.25);
        }
    }

    private static function drawTongue(mc:Object, len:Number, halfW:Number, color:Number,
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

    private static function drawPuff(mc:Object, seed:Number):Void {
        var n:Number = 14;
        var i:Number = 0;
        // Soft grey body.
        mc.beginFill(0xAFAEAA, 46);
        for (i = 0; i <= n; i++) {
            var a:Number = i / n * TAU;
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
            var a2:Number = i / n * TAU;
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
            var a3:Number = i / n * TAU;
            var r3:Number = 4.4 * (0.85 + 0.12 * Math.sin(a3 * 3 + seed * 11));
            var x3:Number = ox - 0.8 + Math.cos(a3) * r3;
            var y3:Number = oy - 1.8 + Math.sin(a3) * r3;
            if (i == 0) mc.moveTo(x3, y3);
            else mc.lineTo(x3, y3);
        }
        mc.endFill();
    }
}
