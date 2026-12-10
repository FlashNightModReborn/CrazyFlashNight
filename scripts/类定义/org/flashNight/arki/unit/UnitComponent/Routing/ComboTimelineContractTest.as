import org.flashNight.arki.unit.UnitComponent.Routing.*;
import org.flashNight.arki.unit.Action.Skill.*;
import org.flashNight.arki.component.Buff.BuffManager;

/**
 * CFN-396 native things0 acceptance. This suite must run after the real RSL
 * host installs production skills/routing. Plain fixture stats replace a save,
 * but attachMovie, first-frame/load scripts and timeline emissions are native.
 * Source-level runners must never report this suite as an AVM1 execution.
 */
class org.flashNight.arki.unit.UnitComponent.Routing.ComboTimelineContractTest {
    private static var world:MovieClip;
    private static var unit:MovieClip;
    private static var driver:MovieClip;
    private static var rows:Array;
    private static var current:Object;
    private static var baselines:Object;
    private static var index:Number;
    private static var age:Number;
    private static var phase:String;
    private static var passed:Number;
    private static var failed:Number;
    private static var savedMultiplier:Function;
    private static var savedCapture:Function;
    private static var savedSuccessRate:Function;
    private static var savedAir:Object;

    private static function check(ok:Boolean, label:String):Void {
        if (ok) passed++;
        else {failed++;trace("[FAIL] ComboTimelineContract: " + label);}
    }
    public static function noop():Void {}
    /** Explicit grounded fixture port; no airborne physics acceptance claimed. */
    public static function groundedQuakeWait(actor:MovieClip, man:MovieClip):Boolean {
        check(Math.abs(actor.Z轴坐标 - actor._y) < 0.5, "grounded air-port precondition " + current.key);
        return false;
    }

    /** Called at the actual production formula boundary, including child load. */
    public static function sampleMultiplier(container:Object, skillName:String):Number {
        var multiplier:Number = ComboExecution.fistMultiplier(container, skillName);
        if (phase == "target" && current != null && skillName == current.name) {
            current.multiplierSamples++;
            if (container.__comboExecution == null || container.__comboExecution !== unit.__comboExecution
                || container._parent !== unit || Math.abs(multiplier - (1 + current.stacks * 0.01)) > 0.000001) {
                current.badMultiplier = true;
            }
            trace("CFN396 Native Multiplier: case=" + current.key + " age=" + age
                + " frame=" + unit.man._currentframe + " value=" + multiplier
                + " attached=" + container.__comboExecution.attached);
        }
        return multiplier;
    }

    /** Keeps emitted numeric payloads; no stubbed damage formula is used. */
    public static function capture(props:Object):Void {
        if (phase != "target" || current == null) return;
        if (props.子弹威力 == undefined) return;
        var power:Number = Number(props.子弹威力);
        if (!isFinite(power)) current.badPower = true;
        current.shots.push({power:power, type:props.子弹种类, count:props.霰弹值});
        if (props.子弹种类 == "径庭拳" || props.子弹种类 == "黑闪" || props.子弹种类 == "震血") current.seen[props.子弹种类] = true;
        if (current.style == "blade" && Math.abs(unit.刀属性.power - (100 * (1 + 0.04 * current.stacks))) > 0.000001) {
            current.badBlade = true;
        }
        trace("CFN396 Native Shot: case=" + current.key + " age=" + age + " frame=" + unit.man._currentframe
            + " type=" + props.子弹种类 + " count=" + props.霰弹值 + " power=" + power
            + " knife=" + unit.刀属性.power);
    }

    public static function runAllTests():Void {
        passed = failed = 0;
        rows = [];
        baselines = {};
        index = -1;
        var names:Array = ["龙斩", "六连", "空间斩", "龟派气功", "径庭拳/黑闪", "径庭拳/黑闪", "一瞬千击", "觉醒震地"];
        var stacks:Array = [0, 1, 20];
        for (var i:Number = 0; i < names.length; i++) {
            for (var j:Number = 0; j < stacks.length; j++) {
                var branch:String = i == 4 ? "径庭拳" : i == 5 ? "黑闪" : "default";
                rows.push({name:names[i], stacks:stacks[j], style:i < 3 ? "blade" : "fist", branch:branch,
                    baselineKey:names[i] + "/" + branch, key:names[i] + "/" + branch + "/" + stacks[j]});
            }
        }
        for (var k:Number = 0; k < stacks.length; k++) {
            rows.push({name:"龟派气功", stacks:stacks[k], style:"fist", branch:"held",
                baselineKey:"龟派气功/held", key:"龟派气功/held/" + stacks[k]});
        }
        check(_root.__cadenceRsl != undefined, "production things0 RSL anchor exists");
        savedMultiplier = _root.技能函数.连携技能倍率;
        savedCapture = _root.子弹区域shoot传递;
        savedSuccessRate = _root.成功率;
        savedAir = _root.空中控制器;
        _root.成功率 = function(chance:Number):Boolean {return current.branch == "黑闪";};
        _root.空中控制器 = {震地仍需下落:groundedQuakeWait, 关闭技能浮空:noop,
            关闭自然落地:noop, 关闭跳跃浮空:noop, 启用自然落地:noop,
            启用快速下落:function():Void {check(false, "unexpected airborne branch in grounded fixture");}};
        _root.技能函数.连携技能倍率 = sampleMultiplier;
        _root.子弹区域shoot传递 = capture;
        _root.暂停 = false;
        _root.是否阴影 = false;
        _root.Xmin = 0;_root.Xmax = 2000;_root.Ymin = 0;_root.Ymax = 800;
        _root.播放音效 = noop;
        _root.敌人二级函数 = {};
        var depthApi:Object = org.flashNight.gesh.depth.DepthManager;
        depthApi.instance = {updateDepth:noop};
        org.flashNight.arki.spatial.move.Mover.init();
        world = _root.createEmptyMovieClip("__comboTimelineWorld", _root.getNextHighestDepth());
        _root.gameworld = world;
        _root.collisionLayer = world.createEmptyMovieClip("collision", 1);
        driver = _root.createEmptyMovieClip("__comboTimelineDriver", _root.getNextHighestDepth());
        driver.onEnterFrame = function():Void {ComboTimelineContractTest.tick();};
        phase = "next";
        age = 0;
    }

    private static function initUnit():Void {
        unit = world.createEmptyMovieClip("comboProbe" + index, 2);
        _root.控制目标 = unit._name;
        unit.hp = unit.hp满血 = unit.hp满血值 = 1000;
        unit.mp = unit.mp满血 = unit.mp满血值 = 1000;
        unit.等级 = 40;unit.技能等级 = 10;unit.内力 = 137;unit.空手攻击力 = 100;
        unit.hp攻击加成 = 37;unit.mp攻击加成 = 53;unit.重量 = 25;unit.体重 = 75;unit.垂直速度 = 0;
        unit.兵种 = "主角-男";unit.攻击模式 = current.style == "blade" ? "兵器" : "空手";
        unit.状态 = unit.攻击模式 + "站立";unit.__stateGotoLabel = unit.状态;
        unit._x = 400;unit._y = unit.Z轴坐标 = 400;unit.方向 = "右";unit.身高 = 175;unit.myxscale = 100;
        unit.浮空 = false;unit.飞行浮空 = false;unit.倒地 = false;unit.temp_y = 0;
        unit.左行 = unit.右行 = unit.上行 = unit.下行 = false;
        unit.刀 = "combo-probe-blade";unit.刀属性 = {power:100, skillmultipliers:{龙斩:2, 六连:2, 空间斩:2}};unit.刀_刀口数 = 0;
        unit.基础伤害类型 = "物理";unit.基础魔法伤害属性 = null;
        unit.基础吸血 = unit.基础毒 = unit.基础击溃 = unit.基础命中加成 = unit.基础斩杀 = 0;unit.基础命中率 = 100;
        unit.兵器伤害类型 = "物理";unit.兵器魔法伤害属性 = null;
        unit.兵器吸血 = unit.兵器击溃 = 0;
        unit.被动技能 = {内力爆发:{启用:true, 等级:5}};
        unit.根据模式重新读取武器加成 = _root.主角函数.根据模式重新读取武器加成;
        unit.根据模式重新读取武器加成(unit.攻击模式);
        unit.状态改变 = function(value:String):Void {StateTransition.apply(this, value);};
        unit.读取当前飞行状态 = noop;unit.存储当前飞行状态 = noop;unit.攻击呐喊 = noop;
        unit.联机2015发送角色数据 = noop;unit.移动 = noop;
        unit.刀口位置生成子弹 = function(u:MovieClip, props:Object):Void {
            props.shootX = u._x;props.shootY = u._y;props.shootZ = u.Z轴坐标;
            _root.子弹区域shoot传递(props);
        };
        unit.UpdateBigSmallState = function(big:String, small:String):Void {this.probeBig = big;this.probeSmall = small;};
        unit.动画完毕 = function():Void {this.状态改变(this.攻击模式 + "站立");};
        unit.aabbCollider = {updateFromUnitArea:noop};
        unit.createEmptyMovieClip("container", 1000);
        unit.container._x = 3.4;unit.container._y = -62.35;
        unit.container._xscale = 27.708435;unit.container._yscale = 27.690124;
        unit.dispatcher = {publish:noop};
        unit.__air = {sources:{jetpack:{active:false}}};
        unit.buffManager = new BuffManager(unit);
    }

    private static function cast():Void {
        var type:Object = current.style == "blade" ? BladeCombo : FistCombo;
        if (current.stacks == 1) type.record(unit, "seedA");
        else if (current.stacks == 20) for (var i:Number = 0; i < 10; i++) type.record(unit, "seed" + i);
        var normal:Object = type.getCurrent(unit);
        check(current.stacks == 0 ? normal == null : normal.count == current.stacks, "native seed " + current.key);
        current.normal = normal;
        current.shots = [];current.seen = {};current.multiplierSamples = 0;
        current.badMultiplier = current.badPower = current.badBlade = false;
        phase = "target";
        var keyCode:Number = current.branch == "held" ? 79 : 0;
        var ok:Boolean = ComboExecution.release(unit, current.name, 10, 0, keyCode, _root.技能函数.释放行为.默认, false);
        check(ok && unit.man != undefined, "native production attach " + current.key);
        if (current.branch == "held") {
            // Only this test container observes one held-key check and one release.
            current.keyState = {reads:0, isDown:function(code:Number):Boolean {
                if (code != 79) return false;
                return this.reads++ == 0;
            }};
            unit.man["Key"] = current.keyState;
        }
        if (current.name == "径庭拳/黑闪") unit.man.径庭拳许可 = current.branch == "径庭拳";
        // Preserve the legacy separate weight accumulator as fixture state;
        // the emitted quake damage remains the production local 子弹 object.
        if (current.name == "觉醒震地") unit.man.子弹属性 = {子弹威力:0};
        current.token = unit.__comboExecution;
        current.endHook = unit.man.onUnload;
        check(unit.man.__comboExecution === current.token && current.token != null,
            "native initObject identity " + current.key);
        check(current.stacks == 0 || current.token.instance === normal, "native exact Buff " + current.key);
        trace("CFN396 Native Attach: case=" + current.key + " path=" + unit.man._target
            + " frame=" + unit.man._currentframe + " frames=" + unit.man._totalframes);
    }

    public static function tick():Void {
        _root.帧计时器.当前帧数++;
        if (phase == "done") return;
        if (phase == "next") {
            if (unit != undefined) {
                ComboExecution.finishCurrent(unit);
                if (unit.buffManager != undefined) unit.buffManager.destroy();
                unit.removeMovieClip();
            }
            index++;
            if (index == rows.length) {finish();return;}
            current = rows[index];phase = "reset";age = 0;return;
        }
        if (phase == "reset") {
            if (++age < 2) return;
            initUnit();age = 0;cast();return;
        }
        if (phase != "target") return;
        if (current.branch == "held" && age == 3) current.loopCost = unit.man.循环消耗;
        // Explicit repeatable input fixture, after the index-0 false initializer
        // and before the index-2/index-8 branch-producing child load events.
        if (current.name == "径庭拳/黑闪" && age < 8) unit.man.径庭拳许可 = current.branch == "径庭拳";
        unit.buffManager.update(1);
        if (++age < 150) return;
        var type:Object = current.style == "blade" ? BladeCombo : FistCombo;
        check(current.shots.length > 0 && !current.badPower, "actual finite emitted damage " + current.key);
        check(!current.badBlade, "blade burst installed before each producer " + current.key);
        if (current.style == "fist") {
            check(current.multiplierSamples > 0 && !current.badMultiplier,
                "native first-frame/load multiplier identity " + current.key);
            if (current.name == "径庭拳/黑闪") check(current.seen[current.branch] === true, "forced native branch emitted " + current.key);
            if (current.name == "觉醒震地") check(current.seen.震血 === true, "enabled native quake derivative emitted " + current.key);
            if (current.branch == "held") check(current.keyState.reads == 2 && current.shots.length > 4
                && current.loopCost > 0 && unit.mp == 1000 - current.loopCost,
                "native beam loops once and releases with the correct cost " + current.key);
            if (current.stacks == 0) baselines[current.baselineKey] = current.shots;
            else {
                var original:Array = baselines[current.baselineKey];
                var matches:Boolean = original.length == current.shots.length;
                for (var i:Number = 0; matches && i < original.length; i++) {
                    var expected:Number = original[i].power * (1 + current.stacks * 0.01);
                    if (current.shots[i].type != original[i].type || current.shots[i].count != original[i].count
                        || Math.abs(current.shots[i].power - expected) > Math.max(0.00001, Math.abs(expected) * 0.000001)) matches = false;
                }
                check(matches, "native whole-formula ratio against zero-layer run " + current.key);
            }
        }
        // Natural completion may already have consumed the token. Accepted
        // interruption covers the remaining long/repeating timeline cases.
        unit.状态改变(unit.攻击模式 + "站立");
        check(type.getCurrent(unit) == null && current.token.finished, "native end/interruption consumes " + current.key);
        check(unit.空手攻击力 == 100 && unit.内力 == 137, "native global fist stats unchanged " + current.key);
        type.record(unit, "newRound");
        var next:Object = type.getCurrent(unit);
        if (current.endHook != undefined) current.endHook.call(unit.man);
        check(type.getCurrent(unit) === next && next.count == 1, "native late callback keeps new round " + current.key);
        trace("CFN396 Native Case: " + current.key + " shots=" + current.shots.length
            + " samples=" + current.multiplierSamples);
        phase = "next";
    }

    private static function finish():Void {
        phase = "done";
        delete driver.onEnterFrame;
        driver.removeMovieClip();
        world.removeMovieClip();
        _root.技能函数.连携技能倍率 = savedMultiplier;
        _root.子弹区域shoot传递 = savedCapture;
        _root.成功率 = savedSuccessRate;
        _root.空中控制器 = savedAir;
        trace("ComboTimelineContractTest Tests Passed: " + passed);
        trace("ComboTimelineContractTest Tests Failed: " + failed);
        _root.comboTimelineComplete();
    }
}
