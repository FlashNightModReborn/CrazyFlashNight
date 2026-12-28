import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding;
import org.flashNight.arki.spatial.transform.SceneCoordinateManager;
import org.flashNight.gesh.depth.DepthManager;
import org.flashNight.gesh.depth.WorldDepthSpace;
import org.flashNight.neur.Event.EventBus;
import org.flashNight.neur.ScheduleTimer.EnhancedCooldownWheel;
import org.flashNight.arki.component.Effect.EffectSystem;

/** XL2 的有限表现消费者。RayVfxManager 的命中端点是唯一几何输入；无伤害/射击权限。
 * 静态光束/电弧沿用作者几何，Overlay 正式预约保留恢复提交的前景可读性。
 * 枪口动画走现役 EffectSystem；每次真实攻击一次，穿刺后续段不重播。
 * 只有成功持有显示资源才消费该发，失败由可见原生 prism 配置呈现。
 */
class org.flashNight.arki.render.Sam4DeathRayVisual {
    private static var MAX_BEAMS:Number = 10;
    private static var MAX_BUILDS_PER_FRAME:Number = 2;
    private static var LIFE_FRAMES:Number = 11;
    private static var FADE_FRAMES:Number = 3;
    private static var BEAM_LEN:Number = 900;
    private static var AMP:Number = 16;
    private static var TAU:Number = 6.283185307179586;
    private static var COL_ARC_GLOW:Number = 0x1FD6FF;
    private static var COL_ARC_MID:Number = 0x4CF5FF;
    private static var COL_ARC_CORE:Number = 0xEEFFFF;
    private static var rngState:Number = 2463534242;
    private static var state:Object = null;
    private static var accepted:Number = 0;
    private static var fallbacks:Number = 0;
    private static var merges:Number = 0;
    private static var muzzleRequests:Number = 0;
    private static var muzzleFallbacks:Number = 0;

    private static function rnd():Number {
        rngState = (rngState * 16807) % 2147483647;
        return rngState / 2147483647;
    }

    private static function ensureState():Boolean {
        var space:WorldDepthSpace = _root.gameworld.__worldDepthSpace;
        if (state != null && (state.space !== space || space == null || !space.isOpen()
                || state.layer.__sam4RayState !== state)) reset();
        if (state != null) return true;
        var manager:DepthManager = DepthManager.instance;
        if (space == null || !space.isOpen() || manager == null || manager.addressSpace() !== space) return false;
        var owner:Object = space.newOwner();
        var depth:Number = space.reserve("Overlay", owner);
        if (depth === undefined) return false;
        var layer:MovieClip = _root.gameworld.createEmptyMovieClip("__sam4DeathRayVisual", depth);
        if (!space.claim(layer, depth, owner)) {
            // Only our exact synchronous child can be removed on claim failure.
            if (layer != null && layer._parent === _root.gameworld && layer.getDepth() === depth) layer.removeMovieClip();
            space.release(depth, owner);
            return false;
        }
        owner.policy = "Overlay";
        state = {space:space, manager:manager, owner:owner, layer:layer, pool:[], active:0,
            bus:EventBus.getInstance(), watching:false, lastFrame:-1, buildFrame:-1, builds:0};
        // Keep a stable callback per world. Static methods have no AS2 receiver.
        var scope:Object = state;
        scope.onFrame = function():Void { Sam4DeathRayVisual.tick(scope); };
        layer.__sam4RayState = state;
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

    private static function fallback(bullet:Object, shot:Object):Boolean {
        bullet.sam4RayNative = true;
        if (shot != null) shot.nativeRoute = true;
        fallbacks++;
        return false;
    }

    /** Same actor generation can finish an already emitted ray after holster/death.
     * A same-path replacement, replaced dispatcher/clock or another world cannot inherit it.
     */
    private static function sameActor(source:Object):Boolean {
        var actor:MovieClip = source.actor;
        return actor._parent != undefined && actor.__gunLifecycleBindings === source.registry
            && actor.dispatcher === source.dispatcher && actor.version === source.version
            && source.ref.xl2Clock === _root.server;
    }

    /** Local ownership is bounded by a record generation, not the latest shot on that record.
     * Persistent pierce may produce one endpoint per effective frame. A legal late endpoint
     * reacquires a record, or visibly degrades to the normal prism route if capacity is gone.
     */
    public static function trySpawn(bullet:Object, sx:Number, sy:Number, ex:Number, ey:Number):Boolean {
        if (bullet.子弹种类 != "XL2死亡激光射线") return false;
        var source:Object = bullet.sam4RaySource;
        var shot:Object = bullet.sam4RayShot;
        if (source == null || shot == null) return fallback(bullet, shot);
        if (bullet.sam4RayWorld !== _root.gameworld.__worldDepthSpace || !sameActor(source)) return true;
        if (_root.暂停) return true;
        if (bullet.sam4RayNative === true || shot.nativeRoute === true) return false;
        var epoch:Object = bullet.sam4RayEpoch;
        if (!GunLifecycleBinding.isLive(source) || epoch == null || !epoch.active
                || source.sam4RayVisualEpoch !== epoch) return fallback(bullet, shot);
        var frame:Number = EnhancedCooldownWheel.nowGameFrame();
        var coordinateSum:Number = sx + sy + ex + ey;
        if ((frame - frame) != 0 || (coordinateSum - coordinateSum) != 0
                || !ensureState() || !startWatch()) return fallback(bullet, shot);
        var offset:Object = SceneCoordinateManager.effectOffset;
        var ox:Number = Number(offset.x) || 0;
        var oy:Number = Number(offset.y) || 0;
        sx += ox; sy += oy; ex += ox; ey += oy;
        var dx:Number = ex - sx, dy:Number = ey - sy;
        var dist:Number = Math.sqrt(dx * dx + dy * dy);
        if (!(dist > 0.01)) { if (state.active == 0) stopWatch(); return true; }
        // BQP later segments start at the previous hit. Preserve the original attack origin
        // independently of the pooled display record so TTL/record reuse cannot lose it.
        if (shot.originX === undefined) {
            shot.originX = sx; shot.originY = sy;
            shot.directionX = dx / dist; shot.directionY = dy / dist;
        }
        sx = shot.originX; sy = shot.originY;
        var ux:Number = shot.directionX, uy:Number = shot.directionY;
        var list:Array = state.pool;
        var rec:Object = shot.visualRecord;
        var member:Boolean = rec != null && shot.visualState === state && rec.used
            && shot.visualGeneration === rec.generation && rec.source === source && rec.epoch === epoch;
        if (!member) rec = null;
        var vacant:Object = null;
        if (rec == null) for (var i:Number = 0; i < list.length; i++) {
            var candidate:Object = list[i];
            if (!candidate.used) { if (vacant == null) vacant = candidate; continue; }
            if (candidate.source !== source || candidate.epoch !== epoch || candidate.lastAttackFrame >= frame) continue;
            // A stable standing channel can share static art across frames. Different attacks
            // in one frame, moving origins and scattered headings retain separate lines.
            var mx:Number = sx - candidate.sx, my:Number = sy - candidate.sy;
            if (candidate.ux * ux + candidate.uy * uy > 0.999999 && mx * mx + my * my < 0.0001) rec = candidate;
        }
        if (rec == null) {
            rec = vacant;
            if (rec == null && list.length < MAX_BEAMS) {
                if (state.buildFrame != frame) { state.buildFrame = frame; state.builds = 0; }
                if (state.builds < MAX_BUILDS_PER_FRAME) {
                    state.builds++;
                    rec = createRecord(list.length);
                    if (rec != null) list.push(rec);
                }
            }
            if (rec == null) {
                if (state.active == 0) stopWatch();
                return fallback(bullet, shot);
            }
        }
        if (!rec.used) {
            rec.used = true; state.active++;
            rec.generation = {};
            rec.source = source; rec.epoch = epoch;
            applyGeometry(rec, sx, sy, ex, ey);
            rec.lengthFrame = frame;
        } else {
            var along:Number = (ex - rec.sx) * rec.ux + (ey - rec.sy) * rec.uy;
            // Keep the farthest recently observed endpoint, not an immortal maximum. This
            // bounds stale long beams without retaining an unbounded list of live shots.
            if (along >= rec.len - 0.001 || frame - rec.lengthFrame >= LIFE_FRAMES) {
                applyGeometry(rec, rec.sx, rec.sy, ex, ey);
                rec.lengthFrame = frame;
            }
            merges++;
        }
        if (!member) { rec.lastAttackFrame = frame; rec.latestShot = shot; }
        shot.visualRecord = rec;
        shot.visualState = state;
        shot.visualGeneration = rec.generation;
        rec.frame = frame;
        rec.mc._visible = true;
        applyBrightness(rec, frame, 0);
        accepted++;
        // A shot may reacquire a record after TTL. Publish all local ownership before
        // entering the standard effect boundary; a fault must not escape into BQP.
        if (shot.muzzleShown !== true) {
            shot.muzzleShown = true;
            muzzleRequests++;
            var displayState:Object = state;
            try {
                var muzzle:MovieClip = null;
                if (_root.gameworld.effectPools != null) muzzle = EffectSystem.Effect("铁枪能量弹枪火",
                    sx - ox - ux * 9, sy - oy - uy * 9, source.actor._xscale);
                if (muzzle == null) muzzleFallbacks++; // cached static flare remains visible
                else if (state === displayState && displayState.space === _root.gameworld.__worldDepthSpace
                        && displayState.space.isOpen() && rec.used && rec.source === source
                        && rec.generation === shot.visualGeneration) muzzle._rotation = 0;
            } catch (error) {
                muzzleFallbacks++;
            }
        }
        return true;
    }

    private static function createRecord(index:Number):Object {
        var mc:MovieClip = state.layer.createEmptyMovieClip("beam" + index, index);
        if (mc == null) return null;
        mc.blendMode = "add";
        // Draw once; subsequent frames write transforms/visibility only.
        drawBar(mc, BEAM_LEN, 11.25, 0x39FF14, 20);
        drawBar(mc, BEAM_LEN, 5, 0xD8FFD8, 60);
        drawBar(mc, BEAM_LEN, 2, 0xFFFFFF, 100);
        var flareM:MovieClip = mc.createEmptyMovieClip("muzzle", 1);
        // Muzzle halo discs removed: the authored weapon flash covers the barrel tip;
        // a drawn green disc at the beam origin read as a green dot on the gun.
        var flareE:MovieClip = mc.createEmptyMovieClip("hit", 2);
        drawFlare(flareE, 30);
        var arcs:Array = [];
        for (var i:Number = 0; i < 3; i++) {
            var arc:MovieClip = mc.createEmptyMovieClip("arc" + i, 3 + i);
            drawVariant(arc, i + index);
            arc._visible = false;
            arcs.push(arc);
        }
        mc._visible = false;
        return {mc:mc, flareM:flareM, flareE:flareE, arcs:arcs, used:false, shown:-1,
            source:null, epoch:null, generation:null, latestShot:null, lastAttackFrame:-1,
            frame:0, lengthFrame:0, brightnessFrame:-1, sx:0, sy:0, ux:1, uy:0, len:0};
    }

    private static function applyGeometry(rec:Object, sx:Number, sy:Number, ex:Number, ey:Number):Void {
        var dx:Number = ex - sx, dy:Number = ey - sy;
        var dist:Number = Math.sqrt(dx * dx + dy * dy);
        if (!(dist > 0.01)) return;
        rec.sx = sx; rec.sy = sy; rec.ux = dx / dist; rec.uy = dy / dist; rec.len = dist;
        var fraction:Number = dist / BEAM_LEN;
        var mc:MovieClip = rec.mc;
        mc._x = sx; mc._y = sy; mc._rotation = Math.atan2(dy, dx) * 57.2957795130823;
        mc._xscale = fraction * 100;
        mc._yscale = 100;
        rec.flareM._xscale = 45 / fraction;
        rec.flareM._yscale = 45;
        rec.flareE._x = BEAM_LEN;
        rec.flareE._xscale = 97.5 / fraction;
        rec.flareE._yscale = 97.5;
    }

    private static function showVariant(rec:Object, variant:Number):Void {
        if (rec.shown == variant) return;
        var arcs:Array = rec.arcs;
        for (var i:Number = 0; i < arcs.length; i++) arcs[i]._visible = i == variant;
        rec.shown = variant;
    }

    /** Preserve authored 0.86..1 flicker at arc changes, not per piercing endpoint. */
    private static function applyBrightness(rec:Object, frame:Number, age:Number):Void {
        var variant:Number = (frame >> 1) % 3;
        if (rec.shown != variant || age > LIFE_FRAMES - FADE_FRAMES
                || rec.brightnessFrame < rec.frame - 1) {
            showVariant(rec, variant);
            var fade:Number = age > LIFE_FRAMES - FADE_FRAMES ? (LIFE_FRAMES - age) / FADE_FRAMES : 1;
            rec.mc._alpha = 100 * fade * (0.86 + 0.14 * rnd());
            rec.brightnessFrame = frame;
        }
    }

    private static function tick(scope:Object):Void {
        if (state == null || scope !== state) return;
        if (state.space !== _root.gameworld.__worldDepthSpace || !state.space.isOpen()
                || state.layer.__sam4RayState !== state) { reset(); return; }
        if (_root.暂停) return;
        var frame:Number = EnhancedCooldownWheel.nowGameFrame();
        if ((frame - frame) != 0 || state.lastFrame == frame) return;
        state.lastFrame = frame;
        var list:Array = state.pool;
        for (var i:Number = 0; i < list.length; i++) {
            var rec:Object = list[i];
            if (!rec.used) continue;
            var age:Number = frame - rec.frame;
            if (age > LIFE_FRAMES - 1 || !GunLifecycleBinding.isLive(rec.source)) retire(rec);
            else {
                applyBrightness(rec, frame, age);
            }
        }
        if (state.active == 0) stopWatch();
    }

    private static function retire(rec:Object):Void {
        if (!rec.used) return;
        rec.used = false;
        rec.mc._visible = false;
        rec.source = null; rec.epoch = null; rec.generation = null; rec.latestShot = null;
        state.active--;
    }

    public static function retireSource(source:Object):Void {
        if (source == null) return;
        if (source.sam4RayVisualEpoch != null) source.sam4RayVisualEpoch.active = false;
        if (state == null) return;
        // A replacement world at the same MC path does not inherit the old pool.
        if (state.space !== _root.gameworld.__worldDepthSpace || !state.space.isOpen()) { reset(); return; }
        var list:Array = state.pool;
        for (var i:Number = 0; i < list.length; i++) if (list[i].source === source) retire(list[i]);
        if (state.active == 0) stopWatch();
    }

    public static function reset():Void {
        if (state == null) return;
        stopWatch();
        if (state.space.isOpen() && state.layer.__sam4RayState === state)
            state.manager.destroyMovieClip(state.layer, state.owner);
        state.pool.length = 0;
        state = null;
    }

    public static function getStats():Object {
        return {active:state == null ? 0 : state.active, pooled:state == null ? 0 : state.pool.length,
            subscriptions:state != null && state.watching ? 1 : 0, drivers:0, accepted:accepted,
            fallbacks:fallbacks, merged:merges, muzzleRequests:muzzleRequests, muzzleFallbacks:muzzleFallbacks,
            maxBeams:MAX_BEAMS, maxBuildsPerFrame:MAX_BUILDS_PER_FRAME};
    }

    private static function drawBar(mc:Object, len:Number, halfW:Number, color:Number,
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

    private static function disc(mc:Object, r:Number, color:Number, alpha:Number):Void {
        var n:Number = 16;
        var i:Number = 0;
        mc.beginFill(color, alpha);
        mc.moveTo(r, 0);
        for (i = 1; i <= n; i++) {
            var a:Number = i / n * Sam4DeathRayVisual.TAU;
            mc.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        }
        mc.endFill();
    }

    /** Stacked additive discs: soft white-hot centre fading to the green halo. */
    private static function drawFlare(mc:Object, r:Number):Void {
        if (mc == null) return;
        Sam4DeathRayVisual.disc(mc, r, 0x2CCF16, 12);
        Sam4DeathRayVisual.disc(mc, r * 0.72, 0x5CFF3A, 16);
        Sam4DeathRayVisual.disc(mc, r * 0.46, 0xC8FFC0, 34);
        Sam4DeathRayVisual.disc(mc, r * 0.25, 0xFFFFFF, 88);
    }

    private static function drawVariant(mc:Object, seed:Number):Void {
        if (mc == null) return;
        var L:Number = Sam4DeathRayVisual.BEAM_LEN;
        var amp:Number = Sam4DeathRayVisual.AMP * (0.94 + (seed % 5) * 0.03);

        var ptsA:Array = Sam4DeathRayVisual.buildJagged(0, L, -2.4, amp, 27 + (seed % 2) * 2);
        Sam4DeathRayVisual.strokeBundle(mc, ptsA, 1.0);
        var ptsB:Array = Sam4DeathRayVisual.buildJagged(0, L, 2.2, amp * 0.9, 25 + ((seed + 1) % 2) * 2);
        Sam4DeathRayVisual.strokeBundle(mc, ptsB, 0.9);
        var ptsC:Array = Sam4DeathRayVisual.buildJagged(0, L, 0, amp * 0.72, 31);
        Sam4DeathRayVisual.strokeThin(mc, ptsC);

        var forks:Number = 4 + (seed % 3);
        var k:Number = 0;
        for (k = 0; k < forks; k++) {
            var src:Array = (k % 2 == 0) ? ptsA : ptsB;
            var idx:Number = 3 + Math.floor(Sam4DeathRayVisual.rnd() * (src.length - 8));
            var dir:Number = (k % 2 == 0) ? -1 : 1;
            if (k % 3 == 0) dir = -dir;
            Sam4DeathRayVisual.drawFork(mc, src, idx, dir, amp);
        }
    }

    /** Random-walk jagged polyline with sharp kinks, kept inside +-amp around yBias. */
    private static function buildJagged(x0:Number, x1:Number, yBias:Number, amp:Number,
                                n:Number):Array {
        var pts:Array = [];
        var span:Number = x1 - x0;
        var y:Number = yBias + (Sam4DeathRayVisual.rnd() - 0.5) * amp * 0.4;
        var i:Number = 0;
        for (i = 0; i <= n; i++) {
            var s:Number = i / n;
            var x:Number = x0 + span * s;
            if (i > 0 && i < n) {
                var step:Number = span / n;
                x = x0 + span * s + (Sam4DeathRayVisual.rnd() - 0.5) * step * 0.85;
                var r:Number = Sam4DeathRayVisual.rnd();
                var dir:Number = Sam4DeathRayVisual.rnd() < 0.5 ? -1 : 1;
                var mag:Number = 0;
                if (r < 0.24) {
                    mag = amp * (0.52 + Sam4DeathRayVisual.rnd() * 0.48);
                } else if (r < 0.66) {
                    mag = amp * (0.20 + Sam4DeathRayVisual.rnd() * 0.26);
                } else {
                    mag = amp * (0.05 + Sam4DeathRayVisual.rnd() * 0.12);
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
                y = yBias + (Sam4DeathRayVisual.rnd() - 0.5) * amp * 0.3;
            } else {
                y = yBias;
            }
            pts.push({x:x, y:y});
        }
        return pts;
    }

    private static function strokeBundle(mc:Object, pts:Array, scale:Number):Void {
        Sam4DeathRayVisual.strokePath(mc, pts, 5.2 * scale,
            Sam4DeathRayVisual.COL_ARC_GLOW, 20);
        Sam4DeathRayVisual.strokePath(mc, pts, 2.3 * scale,
            Sam4DeathRayVisual.COL_ARC_MID, 56);
        Sam4DeathRayVisual.strokePath(mc, pts, 1.0 * scale,
            Sam4DeathRayVisual.COL_ARC_CORE, 94);
    }

    private static function strokeThin(mc:Object, pts:Array):Void {
        Sam4DeathRayVisual.strokePath(mc, pts, 3.0,
            Sam4DeathRayVisual.COL_ARC_GLOW, 16);
        Sam4DeathRayVisual.strokePath(mc, pts, 1.3,
            Sam4DeathRayVisual.COL_ARC_MID, 46);
        Sam4DeathRayVisual.strokePath(mc, pts, 0.55,
            Sam4DeathRayVisual.COL_ARC_CORE, 72);
    }

    private static function drawFork(mc:Object, pts:Array, idx:Number, dir:Number, amp:Number):Void {
        var base:Object = pts[idx];
        if (base == null) return;
        var fpts:Array = [];
        var x:Number = Number(base.x);
        var y:Number = Number(base.y);
        fpts.push({x:x, y:y});
        var segs:Number = 2 + Math.floor(Sam4DeathRayVisual.rnd() * 3);
        var j:Number = 0;
        for (j = 0; j < segs; j++) {
            var step:Number = 16 + Sam4DeathRayVisual.rnd() * 18;
            x = x + step * (0.55 + Sam4DeathRayVisual.rnd() * 0.75);
            var dy:Number = (3.5 + Sam4DeathRayVisual.rnd() * 8.5) * dir;
            if (j > 0 && Sam4DeathRayVisual.rnd() < 0.35) dy = -dy * 0.8;
            y = y + dy;
            var lim:Number = amp * 1.55;
            if (y - Number(base.y) > lim) y = Number(base.y) + lim;
            if (y - Number(base.y) < -lim) y = Number(base.y) - lim;
            fpts.push({x:x, y:y});
        }
        Sam4DeathRayVisual.strokePath(mc, fpts, 2.8,
            Sam4DeathRayVisual.COL_ARC_GLOW, 15);
        Sam4DeathRayVisual.strokePath(mc, fpts, 1.25,
            Sam4DeathRayVisual.COL_ARC_MID, 44);
        Sam4DeathRayVisual.strokePath(mc, fpts, 0.55,
            Sam4DeathRayVisual.COL_ARC_CORE, 76);
    }

    private static function strokePath(mc:Object, pts:Array, width:Number, color:Number,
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
