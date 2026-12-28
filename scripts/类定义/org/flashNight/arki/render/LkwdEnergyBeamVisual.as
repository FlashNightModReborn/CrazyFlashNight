import org.flashNight.arki.spatial.transform.SceneCoordinateManager;
import org.flashNight.gesh.depth.DepthManager;
import org.flashNight.gesh.depth.WorldDepthSpace;
import org.flashNight.neur.Event.EventBus;

/**
 * LkwdEnergyBeamVisual - 能量激光束（激光动力枪）专属射线表现。
 *
 * 在主光束上叠加蓝色闪电螺旋缠绕（与 XL2 的绿色锯齿电弧不同）：
 *   - 核心蓝白渐变光束（外晕/中束/芯线）；
 *   - 两条相位相反的蓝色螺旋闪电沿光束轴缠绕（正弦 + 细抖动），每束三阶描边
 *     （外晕/中亮/芯白），3 个变体轮换，随存活帧淡出；
 *   - 命中端蓝白 flare（枪口不画圆形光斑）。
 * 仅负责表现，不产生伤害；池满或深度空间不可用时返回 false，由原生 prism 兜底。
 * 由 RayVfxManager.spawnForBullet 在 XL2 特判之后调用。
 */
class org.flashNight.arki.render.LkwdEnergyBeamVisual {
    private static var KIND:String = "能量激光束";
    private static var MAX_BEAMS:Number = 24;
    private static var LIFE_FRAMES:Number = 11;
    private static var FADE_FRAMES:Number = 3;
    private static var TAU:Number = 6.283185307179586;
    private static var RAD2DEG:Number = 57.2957795130823;

    private static var state:Object = null;
    private static var accepted:Number = 0;
    private static var fallbacks:Number = 0;
    private static var seq:Number = 0;

    private static function ensureState():Boolean {
        var space:WorldDepthSpace = _root.gameworld.__worldDepthSpace;
        if (state != null && (state.space !== space || space == null || !space.isOpen()
                || (state.layer != null && state.layer.__lkwdBeamState !== state))) reset();
        if (state != null) return true;
        var manager:DepthManager = DepthManager.instance;
        if (space == null || !space.isOpen() || manager == null || manager.addressSpace() !== space) return false;
        var owner:Object = space.newOwner();
        var depth:Number = space.reserve("Ground", owner);
        if (depth === undefined) return false;
        space.release(depth, owner);
        state = {space:space, manager:manager, layer:null, ownsLayer:true, layerForced:false,
            pool:[], active:0, bus:EventBus.getInstance(), watching:false, onFrame:null};
        var scope:Object = state;
        scope.onFrame = function():Void { LkwdEnergyBeamVisual.tick(scope); };
        return true;
    }

    private static function depthOf(parent:Object, child:Object):Number {
        if (parent == null || child == null || child._parent !== parent) return -1;
        if (typeof child.getDepth == "function") {
            var fast:Number = Number(child.getDepth());
            if (!isNaN(fast)) return fast;
        }
        if (typeof parent.getNextHighestDepth != "function"
                || typeof parent.getInstanceAtDepth != "function") return -1;
        var n:Number = parent.getNextHighestDepth(), i:Number = 0;
        for (i = 0; i < n; i++) if (parent.getInstanceAtDepth(i) === child) return i;
        return -1;
    }

    private static function hostDepth(unit:Object):Number {
        var gw:Object = _root.gameworld;
        if (gw == null || unit == null) return -1;
        var node:Object = unit;
        var guard:Number = 0;
        while (node != null && node !== gw && guard < 32) {
            guard++;
            var up:Object = node._parent;
            if (up == null) return -1;
            if (up === gw) return depthOf(gw, node);
            node = up;
        }
        return -1;
    }

    private static function ensureLayer(bullet:Object):Boolean {
        var gw:MovieClip = _root.gameworld;
        if (gw == null) return false;
        var unit:Object = null;
        if (bullet != null && bullet["发射者名"] != null) unit = gw[String(bullet["发射者名"])];
        var hd:Number = hostDepth(unit);
        var layer:MovieClip = state.layer;
        if (layer != null && layer._parent === gw) {
            var cur:Number = depthOf(gw, layer);
            if (cur >= -16384 && (state.layerForced === true || hd < 0 || cur < hd)) return true;
        }
        // 层丢失 / 射手宿主深度变化：清空池后重建，旧记录全部失效。
        var list:Array = state.pool, i:Number = 0;
        for (i = 0; i < list.length; i++) {
            var r:Object = list[i];
            if (r != null && r.mc != null && r.mc._parent !== undefined) {
                try { r.mc.removeMovieClip(); } catch (e:Error) {}
            }
        }
        list.length = 0;
        state.active = 0;
        if (layer != null && state.ownsLayer !== false) {
            try { layer.removeMovieClip(); } catch (e2:Error) {}
        }
        var d:Number = hd - 1;
        if (!(d >= -1)) d = -1;
        var guard:Number = 0;
        while (d >= -1 && guard < 512) {
            if (gw.getInstanceAtDepth(d) == undefined) break;
            d--; guard++;
        }
        var forced:Boolean = false;
        if (d >= -1) {
            layer = gw.createEmptyMovieClip("__lkwdBeamLayer", d);
            if (layer == null) return false;
            state.ownsLayer = true;
        } else {
            var fx:MovieClip = gw["效果"];
            if (fx != null) {
                layer = fx; state.ownsLayer = false;
            } else {
                d = gw.getNextHighestDepth();
                layer = gw.createEmptyMovieClip("__lkwdBeamLayer", d);
                if (layer == null) return false;
                state.ownsLayer = true;
                forced = true;
            }
        }
        state.layerForced = forced;
        state.layer = layer;
        layer.__lkwdBeamState = state;
        return true;
    }

    private static function startWatch():Boolean {
        if (state.watching) return true;
        state.watching = state.bus.subscribe("frameUpdate", state.onFrame, state);
        return state.watching;
    }

    private static function stopWatch():Void {
        if (state == null || !state.watching) return;
        state.bus.unsubscribe("frameUpdate", state.onFrame, state);
        state.watching = false;
    }

    private static function acquire():Object {
        var list:Array = state.pool, i:Number = 0;
        for (i = 0; i < list.length; i++) {
            if (!list[i].used) return list[i];
        }
        if (list.length >= MAX_BEAMS) return null;
        var idx:Number = list.length;
        var mc:MovieClip = state.layer.createEmptyMovieClip("lkwdBeam" + idx, idx);
        if (mc == null) return null;
        mc.blendMode = "add";
        mc._visible = false;
        var rec:Object = {mc:mc, used:false, age:0, index:idx};
        list.push(rec);
        return rec;
    }

    // ------------------------------------------------------------------ draw

    private static function bar(mc:Object, x0:Number, x1:Number, halfW:Number, color:Number, alpha:Number):Void {
        mc.beginFill(color, alpha);
        mc.moveTo(x0, -halfW);
        mc.lineTo(x1, -halfW);
        mc.lineTo(x1, halfW);
        mc.lineTo(x0, halfW);
        mc.lineTo(x0, -halfW);
        mc.endFill();
    }

    private static function disc(mc:Object, cx:Number, cy:Number, r:Number, color:Number, alpha:Number):Void {
        var n:Number = 16, i:Number = 0;
        var first:Boolean = true;
        mc.beginFill(color, alpha);
        for (i = 0; i <= n; i++) {
            var ang:Number = TAU * i / n;
            var px:Number = cx + Math.cos(ang) * r;
            var py:Number = cy + Math.sin(ang) * r;
            if (first) { mc.moveTo(px, py); first = false; }
            else mc.lineTo(px, py);
        }
        mc.endFill();
    }

    private static function strokePath(mc:Object, pts:Array, width:Number, color:Number, alpha:Number):Void {
        var n:Number = pts.length;
        if (n < 4) return;
        mc.lineStyle(width, color, alpha);
        mc.moveTo(pts[0], pts[1]);
        var i:Number = 2;
        while (i + 1 < n) {
            mc.lineTo(pts[i], pts[i + 1]);
            i += 2;
        }
    }

    private static function buildStrand(dist:Number, amp:Number, turns:Number, phase:Number,
            seed:Number):Array {
        var steps:Number = Math.floor(dist / 7);
        if (steps < 24) steps = 24;
        if (steps > 110) steps = 110;
        var pts:Array = [];
        var rand:Number = (seed * 9301 + 49297) % 233280;
        var i:Number = 0;
        for (i = 0; i <= steps; i++) {
            var t:Number = i / steps;
            var env:Number = 1;
            if (t < 0.06) env = t / 0.06;
            else if (t > 0.94) env = (1 - t) / 0.06;
            rand = (rand * 9301 + 49297) % 233280;
            var jitter:Number = (rand / 233280 - 0.5) * 2.6;
            var yy:Number = amp * env * Math.sin(TAU * turns * t + phase) + jitter * env;
            pts.push(t * dist);
            pts.push(yy);
        }
        return pts;
    }

    private static function drawRecord(rec:Object, dist:Number, variant:Number, seed:Number):Void {
        var mc:MovieClip = rec.mc;
        mc.clear();
        // 1) 外晕与主束
        bar(mc, 0, dist, 9.5, 0x155CFF, 18);
        bar(mc, 0, dist, 5.6, 0x2E9BFF, 42);
        bar(mc, 0, dist, 2.6, 0xBFE8FF, 82);
        bar(mc, 0, dist, 1.1, 0xFFFFFF, 100);
        // 2) 蓝色闪电螺旋缠绕（两条异相）
        var ampA:Number = 11 + variant * 1.6;
        var ampB:Number = 8.5 + variant * 1.2;
        var turnsA:Number = 6.8 + variant * 0.9;
        var turnsB:Number = 8.6 + variant * 0.7;
        var strandA:Array = buildStrand(dist, ampA, turnsA, variant * 1.37, seed + 11);
        var strandB:Array = buildStrand(dist, ampB, turnsB, Math.PI + variant * 0.91, seed + 37);
        var strands:Array = [strandA, strandB];
        var si:Number = 0;
        for (si = 0; si < strands.length; si++) {
            var pts:Array = strands[si];
            strokePath(mc, pts, 5.0, 0x1B58FF, 22);
            strokePath(mc, pts, 2.5, 0x4FC3FF, 62);
            strokePath(mc, pts, 1.1, 0xEDFBFF, 96);
        }
        // 3) 前层亮芯与命中 flare（不画枪口圆形光斑）
        bar(mc, 0, dist, 1.6, 0xDDF4FF, 90);
        disc(mc, dist, 0, 21, 0x2E9BFF, 20);
        disc(mc, dist, 0, 12, 0xBFE8FF, 48);
        disc(mc, dist, 0, 5.5, 0xFFFFFF, 82);
    }

    // ------------------------------------------------------------------ api

    public static function trySpawn(bullet:Object, startX:Number, startY:Number,
            endX:Number, endY:Number):Boolean {
        if (bullet == null || bullet["子弹种类"] != KIND) return false;
        if (_root["暂停"]) return true;
        var coordinateSum:Number = startX + startY + endX + endY;
        if ((coordinateSum - coordinateSum) != 0) return true;
        if (!ensureState() || !ensureLayer(bullet) || !startWatch()) { fallbacks++; return false; }
        var offset:Object = SceneCoordinateManager.effectOffset;
        var ox:Number = Number(offset.x) || 0;
        var oy:Number = Number(offset.y) || 0;
        var sx:Number = startX + ox, sy:Number = startY + oy;
        var ex:Number = endX + ox, ey:Number = endY + oy;
        var dx:Number = ex - sx, dy:Number = ey - sy;
        var dist:Number = Math.sqrt(dx * dx + dy * dy);
        if (!(dist > 0.01)) return true;
        var rec:Object = acquire();
        if (rec == null) { fallbacks++; return false; }
        seq++;
        var variant:Number = seq % 3;
        drawRecord(rec, dist, variant, seq);
        rec.mc._x = sx;
        rec.mc._y = sy;
        rec.mc._rotation = Math.atan2(dy, dx) * RAD2DEG;
        rec.mc._xscale = 100;
        rec.mc._yscale = 100;
        rec.mc._alpha = 100;
        rec.mc._visible = true;
        rec.used = true;
        rec.age = 0;
        state.active++;
        accepted++;
        return true;
    }

    private static function tick(scope:Object):Void {
        if (state == null || scope !== state) return;
        if (state.space !== _root.gameworld.__worldDepthSpace || !state.space.isOpen()
                || state.layer == null || state.layer.__lkwdBeamState !== state) { reset(); return; }
        if (_root["暂停"]) return;
        var list:Array = state.pool, i:Number = 0;
        for (i = 0; i < list.length; i++) {
            var rec:Object = list[i];
            if (!rec.used) continue;
            rec.age++;
            if (rec.age >= LIFE_FRAMES) {
                rec.used = false;
                rec.mc._visible = false;
                state.active--;
                if (state.active < 0) state.active = 0;
            } else if (rec.age > LIFE_FRAMES - FADE_FRAMES) {
                rec.mc._alpha = 100 * (LIFE_FRAMES - rec.age) / FADE_FRAMES;
            } else {
                rec.mc._alpha = (rec.age % 2 == 0) ? 100 : 93;
            }
        }
        if (state.active == 0) stopWatch();
    }

    public static function reset():Void {
        if (state == null) return;
        stopWatch();
        var list:Array = state.pool, i:Number = 0;
        for (i = 0; i < list.length; i++) {
            var r:Object = list[i];
            if (r != null && r.mc != null && r.mc._parent !== undefined) {
                try { r.mc.removeMovieClip(); } catch (e:Error) {}
            }
        }
        if (state.ownsLayer !== false && state.layer != null && state.layer.__lkwdBeamState === state) {
            try { state.layer.removeMovieClip(); } catch (e2:Error) {}
        }
        state.pool.length = 0;
        state.active = 0;
        state = null;
    }

    public static function getStats():Object {
        return {active:state == null ? 0 : state.active, pooled:state == null ? 0 : state.pool.length,
            watching:state != null && state.watching, accepted:accepted, fallbacks:fallbacks,
            maxBeams:MAX_BEAMS};
    }
}
