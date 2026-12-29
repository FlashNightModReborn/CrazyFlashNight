import org.flashNight.arki.unit.CombatLoad;

/**
 * 只在超重玩家的地面普攻上安装。Flash 仍负责所有源帧、跳转和 load，
 * 这里仅在累计耗时四舍五入到下一拍时 stop 一次。永远不调用 nextFrame 或重访关键帧。
 * 观察器是 unit 的独立空子片，不能占用巨拳的 man.onEnterFrame。
 */
class org.flashNight.arki.unit.Action.Melee.BasicAttackClock {
    private static var GRACE:Number = 15;
    // RoutingFieldMap 的移动入口（包括独立绑定的别名）及旧容器自定义的攻击移动。
    private static var MOVE:Array = ["攻击时移动", "攻击时后退移动", "攻击时按键四向移动",
        "攻击时斜向移动", "攻击时可改变移动方向",
        "攻击时可斜向改变移动方向", "攻击时可斜向改变移动方向2", "攻击移动"];

    /** 同一模组快接保留不足一拍的余量，不把取消的源帧计入下一击。 */
    public static function start(unit:MovieClip, man:MovieClip, key:String, manual:Boolean):Object {
        var old:Object = unit.__attackTempo;
        var cost:Number = CombatLoad.factor(unit, CombatLoad.basic) - 1;
        if (!(cost > 0) || man == null || unit.man !== man || man._parent !== unit) {
            if (old != null) clear(unit, old);
            return null;
        }
        var watch:MovieClip = unit.__attackTempoWatch;
        if (watch == undefined) {
            watch = unit.createEmptyMovieClip("__attackTempoWatch", unit.getNextHighestDepth());
            watch.onEnterFrame = function():Void {
                BasicAttackClock.observe(this._parent, this);
            };
        }
        // MovieClip 的旧引用会按路径重新解析。普通 Object 令牌不会指向同名新实例。
        var t:Object = {key:key, manual:manual, state:unit.状态, cost:cost, idle:0,
            debt:(old != null && old.key === key ? old.debt : 0),
            source:man._currentframe, holds:0, steps:0, paused:false, pending:false,
            heldFrame:0, active:true};
        unit.__attackTempo = t;
        man.__attackTempo = t;
        return t;
    }

    public static function attach(unit:MovieClip, man:MovieClip, label:String, weapon:Boolean):Void {
        if (unit.兵种 !== "主角-男" || unit.状态 !== (weapon ? "兵器攻击" : "空手攻击")
            || unit._name !== _root.控制目标 || man.__isDynamicMan !== true) return;
        var style:String = weapon ? unit.兵器动作类型 : unit.空手动作类型;
        var key:String = (weapon ? "兵器:" : "空手:") + label;
        if (label !== (style ? style : "") + "1连招") return;
        start(unit, man, key, false);
    }

    private static function clear(unit:MovieClip, t:Object):Void {
        if (unit.__attackTempo !== t) return;
        var w:MovieClip = unit.__attackTempoWatch;
        delete unit.__attackTempo;
        delete w.onEnterFrame;
        w.removeMovieClip();
    }

    private static function owned(unit:MovieClip, man:MovieClip, t:Object):Boolean {
        return t.active && unit.状态 === t.state && unit.man === man && man.__attackTempo === t;
    }

    /** 逐帧事件在父片 stop 后仍会触发。只屏蔽驻留时重复的移动，同帧多路调用仍各自执行。
     * 首帧脚本可覆盖装配函数，因此按实际绑定包装，兼容迅捷、长刀和旧版默认容器。 */
    private static function wrapMove(fn:Function, t:Object):Function {
        return function() {
            // 新出现的子元件在第一次 enterFrame 前也可能被父片驻留。
            // 用停播拍作基准，不能依赖这个函数在原拍已经执行过。
            if (this.__attackTempo === t && t.active && (_root.暂停 ||
                (this._currentframe === t.heldFrame && _root.帧计时器.当前帧数 !== t.heldTick))) return;
            return fn.apply(this, arguments);
        };
    }

    private static function bindMotion(man:MovieClip, t:Object):Void {
        for (var i:Number = 0; i < MOVE.length; i++) {
            var k:String = MOVE[i];
            if (typeof man[k] == "function") man[k] = wrapMove(man[k], t);
        }
        t.bound = true;
    }

    /** 挂在源帧上的三帧定位片要在父片变帧后发出第二段。此拍延后结算，禁止硬编码帧号。 */
    private static function liveChild(man:MovieClip):Boolean {
        for (var k:String in man) {
            var obj = man[k];
            if (typeof obj == "movieclip" && obj._parent === man
                && (obj.__splitRemain > 0 || (obj._currentframe == 1 && obj._totalframes == 3))) return true;
        }
        return false;
    }

    /** 只恢复原来的播放权。真正推进仍由 Flash 下一拍执行。 */
    public static function resume(unit:MovieClip, man:MovieClip, ticket:Object):Void {
        if (ticket == null) {
            if (man.__attackTempo == null) man.play();
            return;
        }
        if (unit.__attackTempo !== ticket || !owned(unit, man, ticket) || ticket.manual) return;
        if (ticket.pending || ticket.paused || _root.暂停 || unit.stiffID != null
            || typeof man.onEnterFrame == "function") return;
        man.play();
    }

    private static function debit(t:Object):Void {
        // 允许有符号的余量。原生时间轴四舍五入累计拍数，尾帧卸载时不丢整拍。
        t.debt -= 1;
        t.holds++;
    }

    /** 火凤已有自己的 tick，只在其中扣一次时间。五段和回身桥共用余量。 */
    public static function advanceNormal(t:Object):Boolean {
        if (t.debt + 0.0000001 >= 1) {
            debit(t);
            return false;
        }
        t.steps++;
        t.debt += t.cost;
        return true;
    }

    public static function observe(unit:MovieClip, watch:MovieClip):Void {
        var t:Object = unit.__attackTempo;
        if (unit.__attackTempoWatch !== watch || t == null) return;
        if (!(unit.hp > 0) || unit._name !== _root.控制目标 || _root.gameworld[unit._name] !== unit) {
            clear(unit, t);
            return;
        }
        var man:MovieClip = unit.man;
        if (!owned(unit, man, t)) {
            t.active = false;
            if (!t.manual) {
                var blade:Boolean = t.state == "兵器攻击";
                var style:String = blade ? unit.兵器动作类型 : unit.空手动作类型;
                if ((blade ? "兵器:" : "空手:") + (style ? style : "") + "1连招" != t.key) {
                    clear(unit, t);
                    return;
                }
            }
            if (!_root.暂停 && unit.stiffID == null && !unit.硬直中 && ++t.idle >= GRACE) clear(unit, t);
            return;
        }
        if (t.manual) return;
        if (!t.bound) bindMotion(man, t);
        var f:Number = man._currentframe;
        var previous:Number = t.source;
        t.source = f;
        if (t.heldFrame != f) t.heldFrame = 0;
        // 巨拳落地和命中顿帧自行停播。暂停、强制恢复或跳帧打断了待扣的一拍时不扣余量。
        if (typeof man.onEnterFrame == "function" || unit.stiffID != null) {
            t.pending = false;
            t.paused = false;
            return;
        }
        if (_root.暂停) {
            t.paused = true;
            t.heldFrame = f;
            man.stop();
            return;
        }
        if (t.paused) {
            t.paused = false;
            if (!t.pending) resume(unit, man, t);
            return;
        }
        if (t.pending) {
            t.pending = false;
            if (f === t.heldFrame) {
                debit(t);
                resume(unit, man, t);
                return;
            }
        }
        if (f !== previous + 1) return;
        t.steps++;
        t.debt += t.cost;
        if (t.debt + 0.0000001 < 0.5 || liveChild(man)) return;
        t.pending = true;
        t.heldFrame = f;
        t.heldTick = _root.帧计时器.当前帧数;
        man.stop();
    }
}
