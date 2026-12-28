import org.flashNight.arki.bullet.BulletComponent.Lifecycle.*;
import org.flashNight.arki.unit.UnitComponent.Targetcache.TargetCacheManager;

/**
 * 跳弹控制器。
 * 为配置了 <ricochet> 的普通子弹绑定：
 * 1. 命中敌人时，仅触发一次：在命中点 radius 范围内寻找最近的其他敌人，发射一枚同弹种、
 *    威力 = 母弹威力 * powerScale 的跳弹直线飞向该敌人；
 * 2. 命中地面（_y > Z轴坐标）或碰撞地图（墙壁/障碍物）时，子弹按碰撞面反射速度方向继续飞行，
 *    不再朝敌人索敌；反射不消耗对敌弹射次数，但地面/墙壁/障碍物折射最多 4 次，第 5 次触面销毁；
 * 3. 派生跳弹带 __noRicochet 标记，只在敌人间弹射一次，不再递归触发跳弹，
 *    按 lifetimeMs 毫秒超时回收（暂停帧不计）。
 * 每发母弹对敌弹射最多触发一次（幂等 triggered）。
 */
class org.flashNight.arki.bullet.BulletComponent.Lifecycle.Ricochet {
    private static var SNAPSHOT_KEYS:Array = [
        "伤害类型", "魔法伤害属性", "毒", "nanoToxic", "nanoToxicDecay",
        "吸血", "击溃", "斩杀", "暴击", "命中率", "固伤",
        "百分比伤害", "血量上限击溃", "防御粉碎", "友军伤害", "不硬直"
    ];

    /** 地面/墙壁/障碍物最多折射次数；达到后下一次触面不再反射，按原逻辑销毁。 */
    private static var MAX_MAP_REFLECTIONS:Number = 4;

    /** 测试可注入毫秒时钟；生产默认使用 getTimer()。 */
    public static var clockOverride:Function = null;

    private function Ricochet() {}

    private static function nowMs():Number {
        return (clockOverride != null) ? Number(clockOverride()) : getTimer();
    }

    private static function isMapColliding(x:Number, y:Number, z:Number):Boolean {
        if (y > z) return true;
        var layer:Object = _root.collisionLayer;
        if (layer != null && layer.hitTest(x, z, true)) return true;
        return false;
    }

    /** 绑定跳弹生命周期钩子；派生跳弹与已有绑定的子弹直接跳过。 */
    public static function bind(target:Object, profile:RicochetProfile):Boolean {
        if (target == null || profile == null || target.__ricochet != undefined) return false;
        if (target.__noRicochet != undefined) return false;
        if ((target.__ricochetDepth | 0) >= 1) return false;
        if (typeof target.gotoAndPlay != "function" || typeof target.removeMovieClip != "function") return false;

        var snapshot:Object = {};
        for (var i:Number = 0; i < SNAPSHOT_KEYS.length; i++) {
            var key:String = SNAPSHOT_KEYS[i];
            snapshot[key] = target[key];
        }
        snapshot["发射者"] = target["发射者名"];
        snapshot["是否为敌人"] = target["是否为敌人"];

        var parentZ:Number = Number(target["Z轴攻击范围"]);
        var state:Object = {
            profile: profile,
            snapshot: snapshot,
            parentType: target["子弹种类"],
            parentPower: Number(target["子弹威力"]),
            parentZRange: (isFinite(parentZ) && parentZ > 0) ? parentZ : 25,
            parentSpeed: Number(target["子弹速度"]),
            triggered: false,
            reflectCount: 0,
            hasSafePos: false,
            lastSafeX: target._x,
            lastSafeY: target._y,
            lastSafeZ: Number(target["Z轴坐标"]),
            manualMove: false,
            origUpdate: target.updateMovement,
            origShouldDestroy: target.shouldDestroy,
            origHitHook: null,
            origMapHook: null,
            hitWrapper: null,
            mapWrapper: null
        };

        if (!isMapColliding(target._x, target._y, target["Z轴坐标"])) {
            state.hasSafePos = true;
        }

        target.__ricochet = state;

        target.updateMovement = function(projectile:Object):Void {
            var own:Object = projectile.__ricochet;
            if (own == null) return;
            if (!Ricochet.isMapColliding(projectile._x, projectile._y, projectile["Z轴坐标"])) {
                own.lastSafeX = projectile._x;
                own.lastSafeY = projectile._y;
                own.lastSafeZ = projectile["Z轴坐标"];
                own.hasSafePos = true;
            }
            if (own.manualMove) {
                Ricochet.moveReflected(projectile);
            } else if (typeof own.origUpdate == "function") {
                own.origUpdate.call(this, projectile);
            }
        };

        // 墙壁/地面命中时反射并继续存活；只有无法反射或超出射程时才交回原生命逻辑销毁。
        target.shouldDestroy = function(projectile:Object):Boolean {
            var own:Object = projectile.__ricochet;
            if (own == null) return false;
            Ricochet.tryReflect(own, projectile);
            if (typeof own.origShouldDestroy == "function") {
                return Boolean(own.origShouldDestroy.call(this, projectile));
            }
            return false;
        };

        state.hitWrapper = function():Void {
            var own:Object = this.__ricochet;
            var hitUnit:Object = this["命中对象"];
            if (hitUnit == null) hitUnit = this.hitTarget;
            if (own != null && typeof own.origHitHook == "function") {
                own.origHitHook.apply(this, arguments);
            } else if (typeof this["触发命中爆炸"] == "function") {
                this["触发命中爆炸"].apply(this, arguments);
            }
            if (own != null) {
                Ricochet.triggerState(own, this, hitUnit);
            }
        };

        state.mapWrapper = function():Boolean {
            var own:Object = this.__ricochet;
            var played:Boolean = false;
            if (own != null && typeof own.origMapHook == "function") {
                played = Boolean(own.origMapHook.apply(this, arguments));
            } else if (typeof this["触发命中爆炸"] == "function") {
                played = Boolean(this["触发命中爆炸"].apply(this, arguments));
            }
            return played;
        };

        if (typeof target["击中时触发函数"] == "function") {
            state.origHitHook = target["击中时触发函数"];
        }
        if (typeof target["击中地图时触发函数"] == "function") {
            state.origMapHook = target["击中地图时触发函数"];
        }
        target["击中时触发函数"] = state.hitWrapper;
        target["击中地图时触发函数"] = state.mapWrapper;

        return true;
    }

    /**
     * 联弹形态（对象化联弹）绑定跳弹。
     * 联弹的命中在组级伤害结算时调用 `击中时触发函数`（settleHit → 钩子），
     * 因此同一套对敌一次弹射逻辑可直接复用；碰撞/反射在组更新前预判并整体反射，
     * 反射时同步镜像单元体扇面，保持与普通弹（每颗弹丸独立反射）一致的观感。
     * 派生跳弹仍使用单元弹种（如「跳弹加强普通子弹」）的普通弹形态，行为不变。
     */
    public static function bindChain(target:Object, profile:RicochetProfile):Boolean {
        if (target == null || profile == null || target.__ricochet != undefined) return false;
        if (target.__noRicochet != undefined) return false;
        if ((target.__ricochetDepth | 0) >= 1) return false;
        var group:Object = target.chainGroup;
        if (group == null) return false;

        var snapshot:Object = {};
        for (var i:Number = 0; i < SNAPSHOT_KEYS.length; i++) {
            var key:String = SNAPSHOT_KEYS[i];
            snapshot[key] = target[key];
        }
        snapshot["发射者"] = target["发射者名"];
        snapshot["是否为敌人"] = target["是否为敌人"];

        // 联弹子弹种类形如「横向联弹-跳弹加强普通子弹」；派生跳弹仍发射单元弹种本体
        var parentType:String = String(target["子弹种类"]);
        var dash:Number = parentType.indexOf("-");
        if (dash >= 0) parentType = parentType.substr(dash + 1);

        var parentZ:Number = Number(target["Z轴攻击范围"]);
        var state:Object = {
            profile: profile,
            snapshot: snapshot,
            parentType: parentType,
            parentPower: Number(target["子弹威力"]),
            parentZRange: (isFinite(parentZ) && parentZ > 0) ? parentZ : 25,
            parentSpeed: Number(target["子弹速度"]),
            triggered: false,
            reflectCount: 0,
            hasSafePos: false,
            lastSafeX: target._x,
            lastSafeY: target._y,
            lastSafeZ: Number(target["Z轴坐标"]),
            manualMove: false,
            chainMode: true,
            origUpdate: target.updateMovement,
            origShouldDestroy: target.shouldDestroy,
            origHitHook: null,
            origMapHook: null,
            hitWrapper: null,
            mapWrapper: null
        };

        if (!isMapColliding(target._x, target._y, target["Z轴坐标"])) {
            state.hasSafePos = true;
        }

        target.__ricochet = state;

        target.updateMovement = function(projectile:Object):Void {
            var own:Object = projectile.__ricochet;
            if (own == null) return;
            if (!Ricochet.isMapColliding(projectile._x, projectile._y, projectile["Z轴坐标"])) {
                own.lastSafeX = projectile._x;
                own.lastSafeY = projectile._y;
                own.lastSafeZ = projectile["Z轴坐标"];
                own.hasSafePos = true;
            }
            if (own.manualMove) {
                Ricochet.moveReflected(projectile);
            } else if (typeof own.origUpdate == "function") {
                own.origUpdate.call(this, projectile);
            }
        };

        target.shouldDestroy = function(projectile:Object):Boolean {
            var own:Object = projectile.__ricochet;
            if (own == null) return false;
            Ricochet.reflectChain(own, projectile, false);
            if (typeof own.origShouldDestroy == "function") {
                return Boolean(own.origShouldDestroy.call(this, projectile));
            }
            return false;
        };

        state.hitWrapper = function():Void {
            var own:Object = this.__ricochet;
            var hitUnit:Object = this["命中对象"];
            if (hitUnit == null) hitUnit = this.hitTarget;
            if (own != null && typeof own.origHitHook == "function") {
                own.origHitHook.apply(this, arguments);
            } else if (typeof this["触发命中爆炸"] == "function") {
                this["触发命中爆炸"].apply(this, arguments);
            }
            if (own != null) {
                Ricochet.triggerState(own, this, hitUnit);
            }
        };

        if (typeof target["击中时触发函数"] == "function") {
            state.origHitHook = target["击中时触发函数"];
        }
        if (typeof target["击中地图时触发函数"] == "function") {
            state.origMapHook = target["击中地图时触发函数"];
        }
        target["击中时触发函数"] = state.hitWrapper;

        // 联弹组更新前先做碰撞预判反射，避免单元体在组更新里先被地面线回收
        var origGroupUpdate:Function = group.update;
        group.update = function(g:Object):Void {
            if (g != null && !g.__removed) {
                var b:Object = g.bullet;
                var own:Object = (b != null) ? b.__ricochet : null;
                if (own != null) {
                    Ricochet.reflectChain(own, b, true);
                }
            }
            if (typeof origGroupUpdate == "function") {
                origGroupUpdate(g);
            }
        };

        return true;
    }

    /** 反射后使用当前 xmov/ymov 继续推进（保留 ZY 比例/偏移时的 Z 映射）。 */
    private static function moveReflected(projectile:Object):Void {
        var xm:Number = Number(projectile.xmov);
        var ym:Number = Number(projectile.ymov);
        if (isFinite(xm)) projectile._x += xm;
        if (isFinite(ym)) projectile._y += ym;
        var rawZy:Object = projectile["ZY比例"];
        if (rawZy != undefined && rawZy != null && rawZy != "") {
            var zy:Number = Number(rawZy);
            if (isFinite(zy)) {
                var zoff:Number = Number(projectile["Z偏移"]);
                if (!isFinite(zoff)) zoff = 0;
                projectile["Z轴坐标"] = projectile._y * zy + zoff;
            }
        }
    }

    private static function alignRotation(projectile:Object):Void {
        var xm:Number = Number(projectile.xmov);
        var ym:Number = Number(projectile.ymov);
        if (isFinite(xm) && isFinite(ym) && (xm != 0 || ym != 0)) {
            projectile._rotation = (Math.atan2(ym, xm) * 180 / Math.PI + 360) % 360;
        }
    }

    /**
     * 地面：竖直方向镜面反射（翻转 ymov，并将 _y 镜像到地面线上方）；
     * 墙壁：沿进入方向退回墙外并翻转 xmov（桌面/地图平面碰撞法线为水平）。
     * 反射后由 moveReflected 接管运动，不改 triggered，不消耗对敌弹射次数。
     */
    private static function tryReflect(state:Object, projectile:Object):Boolean {
        if (state == null || projectile == null) return false;
        if ((state.reflectCount | 0) >= MAX_MAP_REFLECTIONS) return false;
        var y:Number = Number(projectile._y);
        var z:Number = Number(projectile["Z轴坐标"]);
        var xm:Number = Number(projectile.xmov);
        var ym:Number = Number(projectile.ymov);
        if (!isFinite(y) || !isFinite(z)) return false;
        var reflected:Boolean = false;

        // 地面碰撞：_y 低于地面线 Z轴坐标
        if (y > z) {
            if (!(ym < 0)) {
                if (ym > 0) ym = -ym;
                else ym = -(Math.abs(xm) > 1 ? Math.abs(xm) * 0.25 : 1);
            }
            var ny:Number = z - (y - z);
            if (!(ny < z)) ny = z - 0.5;
            projectile._y = ny;
            projectile.ymov = ym;
            state.manualMove = true;
            reflected = true;
        }

        // 墙壁碰撞：地图层在 (x, Z轴坐标) 命中
        var map:Object = _root.collisionLayer;
        if (map != null) {
            var z2:Number = Number(projectile["Z轴坐标"]);
            if (isFinite(z2) && map.hitTest(projectile._x, z2, true)) {
                var dirSign:Number = 0;
                if (xm > 0) dirSign = 1;
                else if (xm < 0) dirSign = -1;
                else {
                    var lsx:Number = Number(state.lastSafeX);
                    if (isFinite(lsx) && lsx != projectile._x) dirSign = (projectile._x > lsx) ? 1 : -1;
                    else dirSign = 1;
                }
                var nx:Number = Number(projectile._x);
                var backed:Number = 0;
                while (backed < 240 && map.hitTest(nx, z2, true)) {
                    nx -= dirSign;
                    backed++;
                }
                if (map.hitTest(nx, z2, true)) {
                    var lsx2:Number = Number(state.lastSafeX);
                    var lsz2:Number = Number(state.lastSafeZ);
                    if (isFinite(lsx2) && isFinite(lsz2) && !map.hitTest(lsx2, lsz2, true)) {
                        nx = lsx2;
                    } else {
                        nx = Number(projectile._x) - dirSign * 32;
                    }
                }
                projectile._x = nx - dirSign * 0.5;
                if (xm != 0) projectile.xmov = -xm;
                else projectile.xmov = -dirSign * (Math.abs(ym) > 1 ? Math.abs(ym) : 1);
                state.manualMove = true;
                reflected = true;
            }
        }

        if (reflected) {
            state.reflectCount = (state.reflectCount | 0) + 1;
            alignRotation(projectile);
        }
        return reflected;
    }

    /**
     * 联弹形态反射：与普通弹相同的碰撞面判定（地面翻转 ymov、墙壁翻转 xmov），
     * 额外在反射后镜像整组单元体的本地纵向扇面并刷新组缓存的运动方向/余弦值。
     * useNext=true 时按下一帧预测位置预判（在联弹组更新前调用，避免单元体先触地回收）。
     */
    private static function reflectChain(state:Object, projectile:Object, useNext:Boolean):Boolean {
        if (state == null || projectile == null) return false;
        if (projectile.__chainDead == true) return false;
        if ((state.reflectCount | 0) >= MAX_MAP_REFLECTIONS) return false;
        var x:Number = Number(projectile._x);
        var y:Number = Number(projectile._y);
        var z:Number = Number(projectile["Z轴坐标"]);
        var xm:Number = Number(projectile.xmov);
        var ym:Number = Number(projectile.ymov);
        if (!isFinite(x) || !isFinite(y) || !isFinite(z) || !isFinite(xm) || !isFinite(ym)) return false;

        var px:Number = x;
        var py:Number = y;
        var reflected:Boolean = false;

        // 地面：_y 低于地面线 Z轴坐标（屏幕坐标向下为正）
        // useNext 只预判下一步将触地，不提前位移（避免与随后的 updateMovement 重复推进）；
        // 已在碰撞面内时才做位置镜像回弹。
        var groundNow:Boolean = (y > z);
        var groundNext:Boolean = useNext && (y + ym > z);
        if (groundNow || groundNext) {
            if (groundNow) {
                var ny:Number = z - (y - z);
                if (!(ny < z)) ny = z - 0.5;
                py = ny;
            }
            if (!(ym < 0)) {
                if (ym > 0) ym = -ym;
                else ym = -(Math.abs(xm) > 1 ? Math.abs(xm) * 0.25 : 1);
            }
            reflected = true;
        }

        // 墙壁：地图层在 (x, Z轴坐标) 命中
        var map:Object = _root.collisionLayer;
        var wallNow:Boolean = (map != null) && map.hitTest(x, z, true);
        var wallNext:Boolean = useNext && !wallNow && (map != null) && map.hitTest(x + xm, z, true);
        if (wallNow || wallNext) {
            var dirSign:Number = 0;
            if (xm > 0) dirSign = 1;
            else if (xm < 0) dirSign = -1;
            else {
                var lsx:Number = Number(state.lastSafeX);
                if (isFinite(lsx) && lsx != x) dirSign = (x > lsx) ? 1 : -1;
                else dirSign = 1;
            }
            if (wallNow) {
                var nx:Number = x;
                var backed:Number = 0;
                while (backed < 240 && map.hitTest(nx, z, true)) {
                    nx -= dirSign;
                    backed++;
                }
                if (map.hitTest(nx, z, true)) {
                    var lsx2:Number = Number(state.lastSafeX);
                    var lsz2:Number = Number(state.lastSafeZ);
                    if (isFinite(lsx2) && isFinite(lsz2) && !map.hitTest(lsx2, lsz2, true)) nx = lsx2;
                    else nx = x - dirSign * 32;
                }
                px = nx - dirSign * 0.5;
            }
            if (xm != 0) xm = -xm;
            else xm = -dirSign * (Math.abs(ym) > 1 ? Math.abs(ym) : 1);
            reflected = true;
        }

        if (!reflected) return false;
        state.reflectCount = (state.reflectCount | 0) + 1;

        projectile._x = px;
        projectile._y = py;
        projectile.xmov = xm;
        projectile.ymov = ym;
        if (isFinite(xm) && isFinite(ym) && (xm != 0 || ym != 0)) {
            projectile._rotation = (Math.atan2(ym, xm) * 180 / Math.PI + 360) % 360;
        }
        state.manualMove = true;

        var g:Object = projectile.chainGroup;
        if (g != null) {
            // 聚合恒速段缓存基于旧速度/旧 sin，反射前必须先物化并撤销，避免回放旧轨迹
            if (g.aggregate == true) {
                var disableAgg:Function = org.flashNight.arki.bullet.BulletComponent.Chain.ChainUnitManager.disableAggregate;
                disableAgg(g);
            }
            // 扇面随反射面镜像：单元体本地纵向偏移与散射角同时取反，保留全部单元体
            var list:Array = g.单元体列表;
            var n:Number = list.length;
            for (var i:Number = 0; i < n; i++) {
                var u:Object = list[i];
                u.y = -Number(u.y);
                u.rot = -Number(u.rot);
                u.sin = -Number(u.sin);
                u.wr = undefined;
            }
            g.运动方向系数 = (xm < 0) ? -1 : 1;
            g.余弦值 = Math.cos(Number(projectile._rotation) * Math.PI / 180);
        }
        return true;
    }

    /** 由外部显式触发一次地图侧折射；内部幂等。 */
    public static function trigger(target:Object):Boolean {
        if (target == null) return false;
        return tryReflect(target.__ricochet, target);
    }

    public static function triggerState(state:Object, target:Object, hitUnit:Object):Boolean {
        if (state == null || target == null || state.triggered) return false;
        if (hitUnit == null) {
            return tryReflect(state, target);
        }
        state.triggered = true;
        var profile:RicochetProfile = state.profile;
        if (profile == null || target == null) return false;

        var power:Number = state.parentPower * profile.powerScale;
        if (!(power > 0) || !isFinite(power)) return false;

        var spawnX:Number = Number(target._x);
        var spawnY:Number = Number(target._y);
        var spawnZ:Number = Number(target["Z轴坐标"]);
        if (hitUnit == null && state.hasSafePos) {
            spawnX = state.lastSafeX;
            spawnY = state.lastSafeY;
        }

        var gameWorld:MovieClip = _root.gameworld;
        var shooterName:String = state.snapshot["发射者"];
        if (shooterName == null || shooterName == "") shooterName = target["发射者名"];
        if ((shooterName == null || shooterName == "") && target["shooter"] != null) {
            shooterName = target["shooter"]._name;
        }
        var shooterUnit:Object = null;
        if (gameWorld != null && shooterName != null) {
            shooterUnit = gameWorld[shooterName];
        }
        if (shooterUnit == null) return false;

        var exclude:Object = hitUnit;
        var excludeName:String = (exclude != null) ? String(exclude._name) : null;
        var filter:Function = null;
        if (exclude != null) {
            filter = function(u:Object):Boolean {
                if (u == null || u == exclude) return false;
                if (excludeName != null && u._name == excludeName) return false;
                return (u.hp == undefined || u.hp > 0);
            };
        }
        var enemy:Object = TargetCacheManager.findNearestEnemyAtPoint2D(
            shooterUnit, 1, spawnX, spawnZ, profile.radius, state.parentZRange, filter);
        // 纵深门控（Z轴攻击范围·子弹尺寸50）比索敌半径窄得多：同一水平范围内
        // 略高/略低处的敌人会被 zRange 过滤导致弹射静默失败，未命中时退回纯 2D 半径再找一次。
        if (enemy == null && state.parentZRange > 0) {
            enemy = TargetCacheManager.findNearestEnemyAtPoint2D(
                shooterUnit, 1, spawnX, spawnZ, profile.radius, 0, filter);
        }
        if (enemy == null || enemy._x == undefined) return false;

        var dx:Number = Number(enemy._x) - spawnX;
        var dy:Number = Number(enemy._y) - spawnY;
        var deg:Number = Math.atan2(dy, dx) * (180 / Math.PI);
        if (!isFinite(deg)) return false;

        var speed:Number = state.parentSpeed;
        if (profile.speed > 0 && isFinite(profile.speed)) speed = profile.speed;
        if (!(speed > 0) || !isFinite(speed)) speed = 30;

        var props:Object = {
            fixedRotation: deg,
            noShell: true,
            shootX: spawnX,
            shootY: spawnY,
            shootZ: spawnZ,
            lockShooterAttributes: true,
            __noRicochet: true
        };
        props["声音"] = "";
        props["霰弹值"] = 1;
        props["最小霰弹值"] = 1;
        props["子弹散射度"] = 0;
        props["发射效果"] = "";
        props["子弹种类"] = state.parentType;
        props["子弹威力"] = power;
        props["子弹速度"] = speed;
        props["Z轴攻击范围"] = state.parentZRange;
        props["击中地图效果"] = "";
        props["击倒率"] = 10;
        props["击中后子弹的效果"] = "";
        props["发射者"] = state.snapshot["发射者"];
        props["是否为敌人"] = state.snapshot["是否为敌人"];
        var snapshot:Object = state.snapshot;
        for (var k:Number = 0; k < SNAPSHOT_KEYS.length; k++) {
            var sk:String = SNAPSHOT_KEYS[k];
            props[sk] = snapshot[sk];
        }
        if (props["伤害类型"] == undefined) props["伤害类型"] = "物理";

        var child:Object = _root["子弹区域shoot传递"](props);
        if (child != null) {
            child["是否为敌人"] = snapshot["是否为敌人"];
            child.__ricochetDepth = 1;
            if (profile.lifetimeMs > 0 && isFinite(profile.lifetimeMs)) {
                bindLifetime(child, profile.lifetimeMs);
            }
        }
        return true;
    }

    /** 为跳弹绑定毫秒生命周期（同步长宏：暂停帧不计入）。 */
    public static function bindLifetime(child:Object, lifetimeMs:Number):Boolean {
        if (child == null || !(lifetimeMs > 0) || !isFinite(lifetimeMs)
            || child.__ricochetLifetime != undefined) return false;
        #include "../macros/STATE_LONG_RANGE.as"
        child.stateFlags |= STATE_LONG_RANGE;

        child.__ricochetLifetime = {
            durationMs: lifetimeMs,
            elapsedMs: 0,
            lastClockMs: nowMs(),
            expired: false,
            origPrecheck: child.onEnterFrame,
            origShouldDestroy: child.shouldDestroy
        };

        child.onEnterFrame = function():Boolean {
            if (Ricochet.advanceLifetime(this)) {
                this.removeMovieClip();
                return false;
            }
            var life:Object = this.__ricochetLifetime;
            if (life != null && typeof life.origPrecheck == "function") {
                return Boolean(life.origPrecheck.call(this));
            }
            return false;
        };

        child.shouldDestroy = function(projectile:Object):Boolean {
            if (Ricochet.advanceLifetime(projectile)) {
                return true;
            }
            var life:Object = projectile.__ricochetLifetime;
            if (life != null && typeof life.origShouldDestroy == "function") {
                return Boolean(life.origShouldDestroy.call(this, projectile));
            }
            return false;
        };
        return true;
    }

    /** 推进跳弹毫秒时钟；到期返回 true。 */
    public static function advanceLifetime(child:Object):Boolean {
        var life:Object = (child != null) ? child.__ricochetLifetime : null;
        if (life == null) return false;
        if (life.expired) return true;

        var now:Number = nowMs();
        var delta:Number = now - life.lastClockMs;
        if (isFinite(delta) && delta > 0) {
            life.lastClockMs = now;
            if (!_root["暂停"]) {
                life.elapsedMs += delta;
            }
        } else if (isFinite(now) && delta < 0) {
            life.lastClockMs = now;
        }

        if (!(life.elapsedMs < life.durationMs)) {
            life.expired = true;
            return true;
        }
        return false;
    }
}
