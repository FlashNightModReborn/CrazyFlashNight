/**
 * LkwdShotSupport - 激光动力枪 / 柴油动力枪 控制器共用的小工具集。
 *
 * 仅做无状态辅助：深度分配、世界坐标宿主、音效、半自动锁清理、弹药同步广播、
 * 枪口路径解析。所有游戏对象访问都带空值/异常保护，不持有任何单位或场景引用。
 */
import org.flashNight.neur.ScheduleTimer.EnhancedCooldownWheel;

class org.flashNight.arki.lkwdkw.LkwdShotSupport {
    public static var FRAME_MS:Number = 1000 / 30;

    /** 在宿主容器上分配一个未被占用的高深度（>=1000，避开原生子弹使用的低深度）。 */
    public static function allocDepth(host:MovieClip):Number {
        if (host == null) return 0;
        var d:Number = Number(host.getNextHighestDepth());
        if (!(d >= 0) || d < 1000) d = 1000;
        var guard:Number = 0;
        while (guard < 4000 && host.getInstanceAtDepth(d) != undefined) {
            d++;
            guard++;
        }
        if (host.getInstanceAtDepth(d) != undefined) d = Number(host.getNextHighestDepth());
        return d;
    }

    /** 子弹/特效的标准挂载宿主：gameworld.子弹区域，缺失时回退 gameworld。 */
    public static function bulletHost():MovieClip {
        var gw:MovieClip = _root.gameworld;
        if (gw == null) return null;
        var h:MovieClip = gw["子弹区域"];
        return h != null ? h : gw;
    }

    /**
     * 顶层宿主：gameworld.顶层子弹（位于门与前景之上，与 BulletFactory 对慢速弹的深度约定一致），
     * 用于需要盖过前景/门/墙体的自管弹体；缺失时回退 子弹区域 / gameworld。
     */
    public static function topBulletHost():MovieClip {
        var gw:MovieClip = _root.gameworld;
        if (gw == null) return null;
        var h:MovieClip = gw["顶层子弹"];
        if (h == null || h._parent !== gw) {
            var topDepth:Number = 1048500;
            while (gw.getInstanceAtDepth(topDepth) != undefined && topDepth < 1048575) topDepth++;
            try {
                h = gw.createEmptyMovieClip("顶层子弹", topDepth);
            } catch (eTop:Error) {
                h = null;
            }
        }
        if (h == null) {
            var fb:MovieClip = gw["子弹区域"];
            return fb != null ? fb : gw;
        }
        return h;
    }

    public static function safeRemove(mc:MovieClip):Void {
        if (mc == null) return;
        try {
            if (mc._parent != undefined) mc.removeMovieClip();
        } catch (e:Error) {}
    }

    public static function playSound(name:String):Void {
        if (name == null || name == "" ) return;
        if (_root.暂停 == true) return;
        var m:Object = _root.soundEffectManager;
        if (m != null && typeof m.playSound == "function") {
            try { m.playSound(name); } catch (e0:Error) {}
        }
    }

    public static function copyObject(src:Object):Object {
        var r:Object = {};
        if (src != null) {
            for (var k:String in src) r[k] = src[k];
        }
        return r;
    }

    public static function intervalFrames(ms:Number, fallbackMs:Number):Number {
        var v:Number = Number(ms);
        if (!(v > 0) || !isFinite(v)) v = fallbackMs;
        return Math.max(1, Math.ceil(v / FRAME_MS));
    }

    public static function readNumber(value:Object, fallback:Number, minValue:Number):Number {
        var parsed:Number = Number(value);
        if (value == null || String(value) == "" || !isFinite(parsed) || parsed < minValue) return fallback;
        return parsed;
    }

    public static function readBool(value:Object):Boolean {
        return value === true || String(value) == "true";
    }

    /**
     * 移除本槽半自动/点射锁（锁标记与轮询/到期任务），由自管开关节拍的装备控制器使用。
     * 实现与 Sam4BattlePistolController.releaseSemiLock 一致。
     */
    public static function releaseSemiLock(core:Object, params:Object):Void {
        if (core == null) return;
        var wheel:Object = null;
        try { wheel = EnhancedCooldownWheel.I(); } catch (e0:Error) { wheel = null; }
        if (wheel == null) return;
        var taskName:String = (params != null && params.taskName != null)
            ? String(params.taskName) : "keepshooting";
        var lockProp:String = "_semiLock_" + taskName;
        if (core[lockProp] !== undefined || core[lockProp + "_owner"] !== undefined) {
            var owner:Object = core[lockProp + "_owner"];
            if (owner != null) {
                try { if (owner.pendingId != null) wheel.removeTask(owner.pendingId); } catch (e2:Error) {}
                try { if (owner.pollId != null) wheel.removeTask(owner.pollId); } catch (e3:Error) {}
            }
            delete core[lockProp + "_owner"];
            var val:Object = core[lockProp];
            if (val != null) {
                if (typeof val == "number") {
                    try { wheel.removeTask(val); } catch (e4:Error) {}
                }
                delete core[lockProp];
            }
        }
    }

    /** 通知 HUD 同步主长枪剩余弹匣。 */
    public static function publishAmmo(unit:MovieClip, dispatcher:Object, slot:String, equipment:Object, params:Object):Void {
        if (unit == null || dispatcher == null || equipment == null || equipment.value == null) return;
        if (params == null) return;
        var cap:Number = Number(unit[slot + "弹匣容量"]);
        if (!(cap >= 0)) return;
        var remaining:Number = Math.max(0, cap - Number(equipment.value.shot || 0));
        try {
            dispatcher.publish("updateBullet", unit, params.shootingStateName, remaining, params.playerBulletField, slot);
        } catch (ePub:Error) {}
    }

    /** 沿 ShootCore 主通道 gunPath（"枪.枪.装扮.枪口位置"）取枪口 MovieClip。 */
    public static function muzzleOf(man:Object, params:Object) {
        if (man == null || params == null) return null;
        var m:Object = man;
        var path:Array = String(params.gunPath).split(".");
        for (var i:Number = 0; i < path.length && m != null; i++) {
            m = m[path[i]];
        }
        return m;
    }
}
