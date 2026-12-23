import org.flashNight.neur.ScheduleTimer.EnhancedCooldownWheel;

/**
 * SBC presentation owned by the projectile's existing lifetime. Three cached silhouettes
 * replace the restored per-frame vector rebuild; no timer, sibling clip or global hook.
 * The authored blank flame frame remains below the ball. Root/collider transforms stay intact.
 */
class org.flashNight.arki.render.Sam4SbcFlameVisual {
    private static var MAX_ACTIVE:Number = 8;
    private static var MAX_BUILDS:Number = 2;
    private static var paths:Array;
    private static var SHELLS:Array = [
        [1.22,14,0xFF3A04,1.00], [1.10,21,0xFF4C0A,0.99], [0.93,32,0xFF6010,0.96],
        [0.79,48,0xFF761A,0.92], [0.66,58,0xFF9028,0.87], [0.54,70,0xFFAC3E,0.76],
        [0.43,82,0xFFC860,0.62], [0.32,94,0xFFE494,0.46], [0.21,100,0xFFF8D4,0.30]];

    public static function rememberBodyHeight(unit:Object):Void {
        if (unit == null) return;
        if ((unit.上行 || unit.下行) && unit.__sam4SbcBodyHeight > 20) return;
        var h:Number = unit.man == null ? 0 : Number(unit.man._height);
        if (!(h > 20)) h = Number(unit._height);
        if (h > 20 && h < 2000) {
            if (unit.__sam4SbcBodyHeight === undefined) {
                unit.__sam4SbcBodyHeight = h;
                _global.ASSetPropFlags(unit, "__sam4SbcBodyHeight", 1, 0);
            } else unit.__sam4SbcBodyHeight = h;
        }
    }

    public static function bind(bullet:Object, state:Object):Boolean {
        if (state.flameVisual != null) return true;
        var ball:MovieClip = bullet.球体, authored:MovieClip = bullet.烈焰层;
        if (ball == null || authored == null || state.done) return false;
        var shooter:Object = _root.gameworld[bullet.发射者名];
        rememberBodyHeight(shooter);
        var base:Number = Number(ball._height);
        if (!(base > 1) || !isFinite(base)) base = Number(bullet.sam4BallRadius) * 2;
        if (!(base > 1) || !isFinite(base)) base = 44;
        var height:Number = shooter == null ? 0 : Number(shooter.__sam4SbcBodyHeight);
        var rootScale:Number = Math.abs(Number(bullet._yscale))/100;
        if (!(rootScale > 0) || !isFinite(rootScale)) rootScale = 1;
        var desired:Number = base;
        if (height > 20 && height < 2000) desired = Math.max(74.5, Math.min(305.45, height * 1.4))/rootScale;
        // 有物理尺寸的实弹以创建时的局部半径为准。后加载的画面不能反过来改写判定。
        if (state.localRadius > 0) desired = state.localRadius * 2;
        var stage:Number = Number(bullet.samChargeStage);
        var rec:Object = {ball:ball, authored:authored, root:null, budget:null, live:false,
            stage:stage,
            ballX:ball._xscale, ballY:ball._yscale, radius:desired*0.5, rootScale:rootScale, variant:-1,
            ballPosX:ball._x, ballPosY:ball._y, previousRadius:state.visualRadius,
            artX:authored._x, artY:authored._y, artScaleX:authored._xscale, artScaleY:authored._yscale,
            origin:{x:0,y:0}, axis:{x:0,y:0}, dots:[], variants:[], age:0, frame:-1};
        state.flameVisual = rec;
        ball.__sam4SbcFlameOwner = authored.__sam4SbcFlameOwner = rec;
        ball._xscale = rec.ballX * desired / base;
        ball._yscale = rec.ballY * desired / base;
        // Presentation radius may differ from the collision radius. Keep the visual bottom
        // on the formal ground row, converting a parent-space offset through the real root.
        state.visualRadius = rec.radius * rootScale;
        var collisionRadius:Number = Number(state.radius);
        if (!(collisionRadius > 0) || !isFinite(collisionRadius)) collisionRadius = base*rootScale*.5;
        rec.rise = state.visualRadius-collisionRadius;
        var point:Object = rec.origin;
        point.x = bullet._x; point.y = bullet._y-rec.rise;
        bullet._parent.localToGlobal(point); bullet.globalToLocal(point);
        ball._x = rec.ballPosX+point.x; ball._y = rec.ballPosY+point.y;
        rec.offsetX = point.x; rec.offsetY = point.y; rec.bodyScale = desired/44; // 烘焙的静态火层以 44 px 为绘制基准
        if (!(stage > 1)) return true;
        var world:Object = _root.gameworld;
        var budget:Object = world.__sam4SbcFlameBudget;
        if (budget == null) {
            budget = {active:0, requests:0, fallback:0, degraded:0, builds:0, frame:-1};
            world.__sam4SbcFlameBudget = budget;
            _global.ASSetPropFlags(world, "__sam4SbcFlameBudget", 1, 0);
        }
        budget.requests++;
        var frame:Number = EnhancedCooldownWheel.nowGameFrame();
        if (budget.frame != frame) { budget.frame = frame; budget.builds = 0; }
        if (budget.active >= MAX_ACTIVE || budget.builds >= MAX_BUILDS
                || authored.__sam4SbcDynamicFire != undefined) {
            budget.fallback++;
            projectStatic(rec);
            return true; // authored stage remains visible; only dynamic admission is denied
        }
        var root:MovieClip = authored.createEmptyMovieClip("__sam4SbcDynamicFire", authored.getNextHighestDepth());
        if (root == null) { budget.fallback++; projectStatic(rec); return true; }
        // Frame 1 is the declared empty flame frame, below the authored ball layer.
        authored.gotoAndStop(1);
        root.__sam4SbcFlameOwner = rec;
        rec.root = root; rec.budget = budget; rec.live = true; rec.hot = stage >= 3;
        budget.active++; budget.builds++;
        root.blendMode = "add";
        if (paths == null) buildPaths();
        for (var i:Number = 0; i < 3; i++) {
            var mc:MovieClip = root.createEmptyMovieClip("v"+i, i);
            drawVariant(mc, paths[i]); mc._visible = false; rec.variants.push(mc);
        }
        var glow:MovieClip = root.createEmptyMovieClip("halo", 3);
        polygon(glow, 0xFF8428, 10, 1.6, 16);
        glow._x = -0.62;
        rec.glow = glow;
        for (i = 0; i < 10; i++) {
            var dot:MovieClip = root.createEmptyMovieClip("e"+i, 4+i);
            polygon(dot, 0xFFD48C, 100, 1, 8); rec.dots.push(dot);
        }
        update(bullet, state);
        return true;
    }

    private static function projectStatic(rec:Object):Void {
        rec.authored._xscale = rec.artScaleX*rec.bodyScale;
        rec.authored._yscale = rec.artScaleY*rec.bodyScale;
        rec.authored._x = rec.artX+rec.offsetX; rec.authored._y = rec.artY+rec.offsetY;
    }

    /** Numbers only: retained once, with no display/world/actor reference. */
    private static function buildPaths():Void {
        paths = [];
        for (var v:Number = 0; v < 3; v++) {
            var outline:Array = [];
            var phase:Number = v * 2.0943951;
            for (var j:Number = 0; j < 9; j++) {
                var row:Array = SHELLS[j];
                var points:Array = [];
                for (var side:Number = -1; side <= 1; side += 2) {
                    for (var n:Number = 0; n <= 18; n++) {
                        var s:Number = side < 0 ? n/18 : 1-n/18;
                        var width:Number = Math.pow(1-s, 1.12+j*0.05)
                            * (0.70+0.50*Math.sin(Math.min(s*2.3,1)*1.5707963)) * Math.min(1,s*3.4);
                        width *= Number(row[0]);
                        var bend:Number = (Math.sin(phase)*0.13+Math.sin(phase*2.2)*0.05)*Math.pow(s,1.5);
                        var noise:Number = edge(s,phase+j*2.9+(side>0?11.7:0)) * width * (0.36-j*0.02);
                        points.push(-(.30+(3.2*Number(row[3])-.30)*s));
                        points.push(bend + side*width + noise);
                    }
                }
                outline.push(points);
            }
            paths.push(outline);
        }
    }

    private static function edge(s:Number, phase:Number):Number {
        return .52*Math.sin(7.3*s+phase)+.31*Math.sin(13.9*s+2.3*phase)+.17*Math.sin(23.7*s+3.7*phase);
    }

    private static function drawVariant(mc:MovieClip, outline:Array):Void {
        for (var i:Number = 0; i < outline.length; i++) {
            var points:Array = outline[i], row:Array = SHELLS[i];
            mc.beginFill(Number(row[2]), Number(row[1]));
            mc.moveTo(points[0],points[1]);
            for (var k:Number = 2; k < points.length; k += 2) mc.lineTo(points[k],points[k+1]);
            mc.endFill();
        }
        // Four open crescents preserve rim fire without covering the stone with a flat disc.
        for (var side:Number = -1; side <= 1; side += 2) {
            for (i = 0; i < 2; i++) {
                mc.beginFill(i == 0 ? 0xFF681A : 0xFFC064, i == 0 ? 42 : 30);
                for (k = 0; k <= 12; k++) {
                    var phase:Number = 3.02 - 1.56*k/12;
                    var radius:Number = 1+(i == 0 ? .21 : .12)*(1-k/12);
                    if (k == 0) mc.moveTo(Math.cos(phase)*radius,side*Math.sin(phase)*radius);
                    else mc.lineTo(Math.cos(phase)*radius,side*Math.sin(phase)*radius);
                }
                for (k = 12; k >= 0; k--) {
                    phase = 3.02-1.56*k/12;
                    mc.lineTo(Math.cos(phase)*.95,side*Math.sin(phase)*.95);
                }
                mc.endFill();
            }
        }
    }

    private static function polygon(mc:MovieClip, color:Number, alpha:Number, radius:Number, sides:Number):Void {
        mc.beginFill(color, alpha);
        for (var i:Number = 0; i <= sides; i++) {
            var angle:Number = i/sides*6.2831853;
            if (i == 0) mc.moveTo(Math.cos(angle)*radius,Math.sin(angle)*radius);
            else mc.lineTo(Math.cos(angle)*radius,Math.sin(angle)*radius);
        }
        mc.endFill();
    }

    public static function update(bullet:Object, state:Object):Void {
        var rec:Object = state.flameVisual;
        if (rec == null || !rec.live || state.done) return;
        if (rec.authored.__sam4SbcFlameOwner !== rec || rec.ball.__sam4SbcFlameOwner !== rec
                || bullet.烈焰层 !== rec.authored || bullet.球体 !== rec.ball) {
            dispose(state); return;
        }
        if (rec.root == null || rec.root.__sam4SbcFlameOwner !== rec || rec.root._parent !== rec.authored
                || rec.authored.__sam4SbcDynamicFire !== rec.root) {
            degrade(rec); return;
        }
        if (_root.暂停 || _root.gameworld.__stageIntroExecutionHeld === true
                || _root.server.gameFrameAdvanced !== true) return;
        var frame:Number = EnhancedCooldownWheel.nowGameFrame();
        if (rec.frame == frame) return;
        rec.frame = frame;
        var vx:Number = Number(bullet.xmov), vy:Number = Number(bullet.ymov);
        if (!isFinite(vx) || !isFinite(vy)) return;
        var speed:Number = Math.sqrt(vx*vx+vy*vy);
        if (speed < .2) { vx = state.distance < 0 ? -1 : 1; vy = 0; }
        // Apply rolling lift in the logical parent plane before projection. Adding
        // a local angle afterwards would invert the lift under a mirrored root.
        if (state.phase == 1) {
            var lift:Number = vx < 0 ? -.3090169944 : .3090169944;
            var liftedX:Number = vx*.9510565163-vy*lift;
            vy = vx*lift+vy*.9510565163; vx = liftedX;
        }
        var origin:Object = rec.origin, axis:Object = rec.axis;
        origin.x = bullet._x; origin.y = bullet._y-rec.rise;
        axis.x = bullet._x+vx; axis.y = bullet._y-rec.rise+vy;
        bullet._parent.localToGlobal(origin); rec.authored.globalToLocal(origin);
        bullet._parent.localToGlobal(axis); rec.authored.globalToLocal(axis);
        var degrees:Number = Math.atan2(axis.y-origin.y,axis.x-origin.x)*57.2957795;
        var root:MovieClip = rec.root;
        root._rotation = degrees; root._x = origin.x; root._y = origin.y;
        var radius:Number = rec.radius;
        root._xscale = root._yscale = radius*100;
        var cap:Number = (rec.hot ? 420 : 340)/rec.rootScale;
        var length:Number = Math.min(cap,radius*(rec.hot?3.2:2.6)*(.55+.45*Math.min(1,speed/30)));
        var variant:Number = (rec.age >> 1) % 3;
        if (variant != rec.variant) {
            if (rec.variant >= 0) rec.variants[rec.variant]._visible = false;
            rec.variants[variant]._visible = true; rec.variant = variant;
        }
        var plume:MovieClip = rec.variants[variant];
        plume._xscale = length/(radius*3.2)*100;
        plume._alpha = 91+9*Math.sin(rec.age*.27);
        for (var i:Number = 0; i < rec.dots.length; i++) {
            var dot:MovieClip = rec.dots[i];
            var phase:Number = (rec.age*(.016+.005*(i%4))+i*.137)%1;
            dot._x = -(.6+3*phase)*(.65+.35*Math.sin(i*2.7));
            dot._y = edge(phase,i*1.7+rec.age*.02)*.62;
            var fade:Number = 1-phase;
            dot._xscale = dot._yscale = (1.4+2.6*fade)/radius*100;
            dot._alpha = Math.min(100,fade*120);
        }
        rec.age++;
    }

    /** Still-live projectile loses only its procedural display; retain its authored stage. */
    private static function degrade(rec:Object):Void {
        if (!rec.live) return;
        rec.live = false; rec.budget.active--; rec.budget.fallback++; rec.budget.degraded++;
        if (rec.root != null && rec.root.__sam4SbcFlameOwner === rec) rec.root.removeMovieClip();
        rec.root = null; rec.variants = rec.dots = null;
        rec.authored.gotoAndStop(rec.stage);
        projectStatic(rec);
    }

    public static function dispose(state:Object):Void {
        var rec:Object = state.flameVisual;
        if (rec == null) return;
        state.flameVisual = null;
        if (rec.live) { rec.budget.active--; rec.live = false; }
        if (rec.root != null && rec.root.__sam4SbcFlameOwner === rec) rec.root.removeMovieClip();
        if (rec.ball.__sam4SbcFlameOwner === rec) {
            rec.ball._xscale = rec.ballX; rec.ball._yscale = rec.ballY;
            rec.ball._x = rec.ballPosX; rec.ball._y = rec.ballPosY;
            delete rec.ball.__sam4SbcFlameOwner;
        }
        if (rec.authored.__sam4SbcFlameOwner === rec) {
            rec.authored.gotoAndStop(rec.stage);
            rec.authored._x = rec.artX; rec.authored._y = rec.artY;
            rec.authored._xscale = rec.artScaleX; rec.authored._yscale = rec.artScaleY;
            delete rec.authored.__sam4SbcFlameOwner;
        }
        rec.root = rec.ball = rec.authored = rec.budget = rec.origin = rec.axis = null;
        rec.variants = rec.dots = null;
        state.visualRadius = rec.previousRadius;
    }

    public static function getStats(world:Object):Object {
        var b:Object = world.__sam4SbcFlameBudget;
        return {active:b == null ? 0 : b.active, requests:b == null ? 0 : b.requests,
            fallback:b == null ? 0 : b.fallback, degraded:b == null ? 0 : b.degraded,
            maxActive:MAX_ACTIVE, maxBuildsPerFrame:MAX_BUILDS,
            drivers:0, subscriptions:0};
    }
}
