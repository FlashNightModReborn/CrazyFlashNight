import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding;
import org.flashNight.arki.spatial.transform.SceneCoordinateManager;
import org.flashNight.gesh.depth.DepthManager;
import org.flashNight.gesh.depth.WorldDepthSpace;
import org.flashNight.neur.Event.EventBus;
import org.flashNight.neur.ScheduleTimer.EnhancedCooldownWheel;

/** XL2 的有限表现消费者。RayVfxManager 的命中端点是唯一几何输入；无伤害/射击权限。
 * 静态光束/电弧沿用作者几何，Ground 正式层让枪管与世界单位覆盖光束。
 * 只有成功持有显示资源才消费该发，失败由可见原生 prism 配置呈现。
 */
class org.flashNight.arki.render.Sam4DeathRayVisual {
    private static var MAX_BEAMS:Number = 10;
    private static var ORIGIN_NEAR:Number = 96;
    private static var DIR_DOT:Number = 0.985;
    private static var LINE_TOL:Number = 40;
    private static var MAX_BUILDS_PER_FRAME:Number = 2;
    private static var LIFE_FRAMES:Number = 11;
    private static var FADE_FRAMES:Number = 3;
    private static var BEAM_LEN:Number = 900;
    private static var AMP:Number = 16;
    private static var TAU:Number = 6.283185307179586;
    private static var COL_ARC_GLOW:Number = 0x1FD6FF;
    private static var COL_ARC_MID:Number = 0x4CF5FF;
    private static var COL_ARC_CORE:Number = 0xEEFFFF;
    private static var MUZZLE_LINK:String = "铁枪能量弹枪火";
    private static var MUZZLE_SHIFT:Number = 9;
    private static var MAX_MUZZLES:Number = 8;
    private static var muzzles:Object = {};
    private static var muzzleSeq:Number = 0;
    private static var rngState:Number = 2463534242;
    private static var state:Object = null;
    private static var accepted:Number = 0;
    private static var fallbacks:Number = 0;
    private static var merges:Number = 0;

    private static function rnd():Number {
        rngState = (rngState * 16807) % 2147483647;
        return rngState / 2147483647;
    }

    private static function ensureState():Boolean {
        var space:WorldDepthSpace = _root.gameworld.__worldDepthSpace;
        if (state != null && (state.space !== space || space == null || !space.isOpen()
                || (state.layer != null && state.layer.__sam4RayState !== state))) reset();
        if (state != null) return true;
        var manager:DepthManager = DepthManager.instance;
        if (space == null || !space.isOpen() || manager == null || manager.addressSpace() !== space) return false;
        // 先用正式深度空间校验世界/分配器可用性，失败时回退原生可见射线。
        var owner:Object = space.newOwner();
        var depth:Number = space.reserve("Ground", owner);
        if (depth === undefined) return false;
        space.release(depth, owner);
        muzzles = {};
        muzzleSeq = 0;
        state = {space:space, manager:manager, owner:null, layer:null, ownsLayer:true, layerForced:false, pool:[], active:0,
            bus:EventBus.getInstance(), watching:false, lastFrame:-1, buildFrame:-1, builds:0};
        // Keep a stable callback per world. Static methods have no AS2 receiver.
        var scope:Object = state;
        scope.onFrame = function():Void { Sam4DeathRayVisual.tick(scope); };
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

    /** 射手宿主容器在 gameworld 下的深度。 */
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

    /** 光束与枪焰沿用原补丁层级：放在射手宿主容器下方一格，让枪管/角色盖在上面。 */
    private static function ensureLayer(actor:Object, bullet:Object):Boolean {
        var gw:MovieClip = _root.gameworld;
        if (gw == null) return false;
        var unit:Object = actor;
        if (unit == null && bullet != null && bullet.发射者名 != null) unit = gw[String(bullet.发射者名)];
        var hd:Number = hostDepth(unit);
        var layer:MovieClip = state.layer;
        if (layer != null && layer._parent === gw) {
            var cur:Number = depthOf(gw, layer);
            if (cur >= -16384 && (state.layerForced === true || cur < hd)) return true;
        }
        var list:Array = state.pool, i:Number = 0;
        for (i = 0; i < list.length; i++) {
            var r:Object = list[i];
            if (r == null) continue;
            if (r.mc != null && r.mc._parent !== undefined) {
                try { r.mc.removeMovieClip(); } catch (e:Error) {}
            }
            r.used = false; r.source = null; r.epoch = null; r.generation = null; r.latestShot = null;
        }
        list.length = 0; state.active = 0;
        muzzles = {}; muzzleSeq = 0;
        if (layer != null && state.ownsLayer !== false) {
            try { layer.removeMovieClip(); } catch (e2:Error) {}
        }
        // 优先在射手宿主下方找空深度（down 到 -1，不落到地图层 -2 之下）；
        // 全被占用时才退到效果层/顶层一次，之后保持稳定不再重建清池。
        var d:Number = hd - 1;
        if (!(d >= -1)) d = -1;
        var guard:Number = 0;
        while (d >= -1 && guard < 512) {
            if (gw.getInstanceAtDepth(d) == undefined) break;
            d--; guard++;
        }
        var forced:Boolean = false;
        if (d >= -1) {
            layer = gw.createEmptyMovieClip("__sam4BeamLayer", d);
            if (layer == null) return false;
            state.ownsLayer = true;
        } else {
            var fx:MovieClip = gw["效果"];
            if (fx != null) {
                layer = fx; state.ownsLayer = false;
            } else {
                d = gw.getNextHighestDepth();
                layer = gw.createEmptyMovieClip("__sam4BeamLayer", d);
                if (layer == null) return false;
                state.ownsLayer = true;
                forced = true;
            }
        }
        state.layerForced = forced;
        state.layer = layer;
        state.layer.__sam4RayState = state;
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
                || !ensureState() || !ensureLayer(source.actor, bullet) || !startWatch())
            return fallback(bullet, shot);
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
        var mergedRec:Object = null;
        if (rec == null) for (var i:Number = 0; i < list.length; i++) {
            var candidate:Object = list[i];
            if (!candidate.used) { if (vacant == null) vacant = candidate; continue; }
            if (candidate.source !== source || candidate.epoch !== epoch || candidate.lastAttackFrame >= frame) continue;
            // 同一射手的同一条射线（站立喷射/移动散射/穿透续段）折叠成一个池化光束，
            // 避免移动时每条散射都叠一支光束造成杂乱和额外绘制。
            var dot:Number = candidate.ux * ux + candidate.uy * uy;
            if (!(dot > DIR_DOT)) continue;
            var mx:Number = sx - candidate.sx, my:Number = sy - candidate.sy;
            var near:Boolean = (mx * mx + my * my <= ORIGIN_NEAR * ORIGIN_NEAR);
            if (!near) {
                var perp:Number = Math.abs(mx * (-candidate.uy) + my * candidate.ux);
                var along0:Number = mx * candidate.ux + my * candidate.uy;
                if (perp > LINE_TOL || along0 < -8) continue;
            }
            rec = candidate; mergedRec = candidate; break;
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
        } else if (mergedRec != null) {
            // 移动/持续射击折叠到同一光束：起点跟随最新枪口、方向跟随最新射线；
            // 世界远端点保留最近最远值（相对新起点投影），不被较短射线截短，过期后重置。
            var farX:Number = rec.sx + rec.ux * rec.len;
            var farY:Number = rec.sy + rec.uy * rec.len;
            var projOld:Number = (farX - sx) * ux + (farY - sy) * uy;
            var projNew:Number = (ex - sx) * ux + (ey - sy) * uy;
            if (projNew > projOld + 0.5 || frame - rec.lengthFrame >= LIFE_FRAMES) {
                applyGeometry(rec, sx, sy, ex, ey);
                rec.lengthFrame = frame;
            } else {
                if (projOld < 1) projOld = 1;
                applyGeometry(rec, sx, sy, sx + ux * projOld, sy + uy * projOld);
            }
            merges++;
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
        if (shot.visualMuzzle !== true) {
            shot.visualMuzzle = true;
            var actor:Object = source.actor;
            var ownerKey:String = actor != null && actor._name != null ? String(actor._name)
                : (bullet.发射者名 != null ? String(bullet.发射者名) : "?");
            var mxScale:Number = 100;
            if (actor != null) {
                // Negative actor._xscale = facing left; keep the sign so the muzzle flash mirrors with the gun.
                var us:Number = Number(actor._xscale);
                if (isFinite(us) && Math.abs(us) > 10) mxScale = us;
            }
            spawnMuzzle(state.layer, sx - ux * MUZZLE_SHIFT, sy - uy * MUZZLE_SHIFT, mxScale, ownerKey);
        }
        rec.frame = frame;
        rec.mc._alpha = 100;
        rec.mc._visible = true;
        showVariant(rec, (frame >> 1) % 3);
        accepted++;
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
        // No muzzle flare disc: the weapon's own muzzle flash covers the barrel tip; a drawn halo read as a green dot.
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
        return {mc:mc, flareE:flareE, arcs:arcs, used:false, shown:-1,
            source:null, epoch:null, generation:null, latestShot:null, lastAttackFrame:-1,
            frame:0, lengthFrame:0, sx:0, sy:0, ux:1, uy:0, len:0};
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

    private static function tick(scope:Object):Void {
        if (state == null || scope !== state) return;
        if (state.space !== _root.gameworld.__worldDepthSpace || !state.space.isOpen()
                || state.layer == null || state.layer.__sam4RayState !== state) { reset(); return; }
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
                showVariant(rec, (frame >> 1) % 3);
                if (age > LIFE_FRAMES - FADE_FRAMES) rec.mc._alpha = 100 * (LIFE_FRAMES - age) / FADE_FRAMES;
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
        if (state.ownsLayer !== false && state.layer != null && state.layer.__sam4RayState === state)
            state.layer.removeMovieClip();
        state.pool.length = 0;
        state = null;
        muzzles = {};
        muzzleSeq = 0;
    }

    /** 枪口沿用武器自己的能量弹枪火符号：挂在同一射线层并按射手复用，播完隐藏不销毁。 */
    private static function spawnMuzzle(layer:MovieClip, x:Number, y:Number,
            xscale:Number, key:String):Void {
        if (layer == null || typeof layer.attachMovie != "function") return;
        var target:Object = muzzles[key];
        if (target == null || target._parent !== layer) {
            var count:Number = 0;
            for (var k:String in muzzles) count++;
            if (count >= MAX_MUZZLES) {
                if (target != null) {
                    delete muzzles[key];
                    count--;
                } else {
                    return;
                }
            }
            var idx:Number = muzzleSeq++;
            var mc:Object = null;
            try {
                mc = layer.attachMovie(MUZZLE_LINK, "__sam4RayMuzzle" + idx, layer.getNextHighestDepth());
            } catch (e:Error) {
                mc = null;
            }
            if (mc == null) return;
            // 符号时间线末尾会自行 removeMovieClip；改为停下隐藏，保留在池里复用。
            mc.removeMovieClip = function():Void {
                if (typeof this.stop == "function") this.stop();
                this._visible = false;
            };
            muzzles[key] = mc;
            target = mc;
        }
        target._visible = true;
        target._x = x;
        target._y = y;
        target._xscale = xscale;
        target._yscale = 100;
        target._rotation = 0;
        if (typeof target.gotoAndPlay == "function") target.gotoAndPlay(1);
    }

    public static function getStats():Object {
        return {active:state == null ? 0 : state.active, pooled:state == null ? 0 : state.pool.length,
            subscriptions:state != null && state.watching ? 1 : 0, drivers:0, accepted:accepted,
            fallbacks:fallbacks, merged:merges, maxBeams:MAX_BEAMS, maxBuildsPerFrame:MAX_BUILDS_PER_FRAME};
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
