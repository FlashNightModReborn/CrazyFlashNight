import org.flashNight.arki.unit.UnitComponent.Routing.*;
import org.flashNight.arki.unit.Action.Skill.*;
import org.flashNight.arki.unit.Action.Melee.BasicAttackClock;
import org.flashNight.arki.unit.CombatLoad;
import org.flashNight.arki.component.Buff.BuffManager;

/** CS6 + things0 实际普攻容器。两次使用完全相同的角色重量，只切换普攻系数。 */
class org.flashNight.arki.unit.Action.Melee.BasicAttackClockTest {
    private static var world:MovieClip;
    private static var unit:MovieClip;
    private static var driver:MovieClip;
    private static var rows:Array;
    private static var current:Object;
    private static var original:Object;
    private static var index:Number;
    private static var age:Number;
    private static var phase:String;
    private static var passed:Number;
    private static var failed:Number;
    private static var oldBasic:Number;
    private static var tempo:Object;

    private static function check(ok:Boolean, label:String):Void {
        if (ok) passed++;
        else {failed++; trace("[FAIL] BasicAttackClock: " + label);}
    }
    public static function noop():Void {}

    public static function capture(props:Object):Void {
        if (phase != "live") return;
        current.shots.push(unit.man._currentframe + ":" + props.子弹种类 + ":" + props.霰弹值 + ":" + props.子弹威力);
    }

    private static function pair(blade:Boolean, name:String, mode:String):Void {
        for (var i:Number = 0; i < 2; i++) {
            rows.push({key:(blade ? "兵器" : "空手") + "/" + name + "/" + mode,
                style:blade ? "blade" : "fist", name:name, mode:mode, slow:i == 1,
                shots:[], path:[], holds:[], previous:0, height:false});
        }
    }

    public static function runAllTests():Void {
        passed = failed = 0;
        rows = [];
        index = -1;
        oldBasic = CombatLoad.basic;
        check(oldBasic == 0.08, "production coefficient");

        pair(false,"","held");
        pair(true,"刀剑","held");
        pair(false,"巨拳","held");
        pair(true,"迅捷","held");
        pair(true,"长刀","held");
        pair(false,"","tap");
        pair(true,"刀剑","move");
        pair(false,"巨拳","split");
        pair(false,"巨拳","land");
        pair(true,"刀剑","freeze");
        pair(false,"","jump");
        pair(true,"","held");
        pair(true,"双刀","held");
        pair(true,"棍棒","held");
        pair(true,"狂野","held");
        pair(true,"疾影","held");
        pair(true,"疾影","advanced");
        pair(true,"直剑","held");
        pair(true,"直剑","advanced");
        pair(true,"短兵","held");
        pair(true,"短柄","held");
        pair(true,"重斩","held");
        pair(true,"重斩","advanced");
        pair(true,"镰刀","held");
        pair(true,"长枪","held");
        pair(true,"长枪","advanced");
        pair(true,"长柄","held");
        pair(true,"长柄","advanced");
        pair(true,"长棍","held");
        pair(true,"长棍","advanced");
        pair(false,"兽形拳","held");
        pair(false,"兽王崩拳","held");
        pair(false,"单臂巨拳","held");
        pair(false,"强化","held");
        pair(false,"截拳","held");
        pair(false,"拳击","held");
        pair(false,"破极拳","held");
        pair(false,"腕刃","held");
        pair(false,"迅驰腿","held");
        pair(true,"疾影","edge");
        pair(true,"镰刀","edge");
        pair(true,"长柄","edge");
        pair(false,"试编","held");
        _root.帧计时器={当前帧数:1};
        _root.空中控制器={关闭技能浮空:noop,关闭自然落地:noop,关闭跳跃浮空:noop,启用自然落地:noop};
        _root.子弹区域shoot传递 = capture;
        _root.暂停 = false;
        _root.控制目标全自动 = false;
        _root.是否阴影 = false;
        _root.Xmin=0;_root.Xmax=4000;_root.Ymin=0;_root.Ymax=800;
        _root.播放音效 = noop;
        _root.敌人二级函数 = {};
        var depthApi:Object = org.flashNight.gesh.depth.DepthManager;
        depthApi.instance = {updateDepth:noop};
        org.flashNight.arki.spatial.move.Mover.init();
        world = _root.createEmptyMovieClip("__paceWorld", _root.getNextHighestDepth());
        _root.gameworld = world;
        _root.collisionLayer = world.createEmptyMovieClip("collision", 1);
        checkMotionAliases(false);
        checkMotionAliases(true);
        driver = _root.createEmptyMovieClip("__paceDriver", _root.getNextHighestDepth());
        driver.onEnterFrame = function():Void {BasicAttackClockTest.tick();};
        phase = "next";
        age = 0;
    }

    // 按真实路由表装配，直接运行标准别名，避免把画师未使用的入口留给未来人工测试。
    private static function checkMotionAliases(blade:Boolean):Void {
        current={style:blade ? "blade" : "fist"};
        initUnit();
        unit.重量=224;
        unit.状态=unit.攻击模式+"攻击";
        var man:MovieClip=unit.createEmptyMovieClip("man",0);
        var fields:Array=blade ? RoutingFieldMap.WEAPON_FIELDS : RoutingFieldMap.UNARMED_FIELDS;
        var binding:Object=ContainerInitScratch.assembleFromMap(unit.container,fields);
        var names:Array=["攻击时后退移动","攻击时按键四向移动","攻击时斜向移动"];
        var i:Number;
        for (i=0;i<names.length;i++) man[names[i]]=binding[names[i]];
        var t:Object=BasicAttackClock.start(unit,man,"route",false);
        t.source=man._currentframe-1;
        t.debt=0.49;
        BasicAttackClock.observe(unit,unit.__attackTempoWatch);
        check(t.pending && t.heldFrame===man._currentframe,unit.攻击模式+" motion hold armed");
        for (i=0;i<names.length;i++) {
            var label:String=unit.攻击模式+"/"+names[i];
            var pos:Number=unit._x;
            man[names[i]](3,3);
            check(unit._x==pos+3,label+" original movement");
        }
        _root.帧计时器.当前帧数++;
        BasicAttackClock.observe(unit,unit.__attackTempoWatch);
        check(t.holds==1,unit.攻击模式+" single debit");
        for (i=0;i<names.length;i++) {
            pos=unit._x;
            man[names[i]](3,3);
            check(unit._x==pos,unit.攻击模式+"/"+names[i]+" no duplicate movement");
        }
        trace("PaceRoutes "+unit.攻击模式+" holds="+t.holds+" x="+unit._x);
        unit.buffManager.destroy();
        unit.removeMovieClip();
        unit=undefined;
    }

    private static function initUnit():Void {
        unit = world.createEmptyMovieClip("tempoProbe" + index, 2);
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
        unit.读取当前飞行状态 = noop;unit.存储当前飞行状态 = noop;unit.攻击呐喊 = noop;
        unit.联机2015发送角色数据 = noop;unit.移动 = function(dir:String, step:Number):Void {
            org.flashNight.arki.spatial.move.Mover.move2D(this, dir, step);
        };
        unit.刀口位置生成子弹 = function(u:MovieClip, props:Object):Void {
            props.shootX = u._x;props.shootY = u._y;props.shootZ = u.Z轴坐标;
            _root.子弹区域shoot传递(props);
        };
        unit.UpdateBigSmallState = function(big:String, small:String):Void {this.probeBig = big;this.probeSmall = small;};
        unit.aabbCollider = {updateFromUnitArea:noop};
        unit.createEmptyMovieClip("container", 1000);
        unit.container._x = 3.4;unit.container._y = -62.35;
        unit.container._xscale = 27.708435;unit.container._yscale = 27.690124;
        unit.dispatcher = {publish:noop};
        unit.__air = {sources:{jetpack:{active:false}}};
        unit.buffManager = new BuffManager(unit);
    }

    private static function cast():Void {
        var blade:Boolean = current.style == "blade";
        unit.操控编号 = 0;
        unit.动作A = current.mode != "tap";
        unit.动作B = current.mode == "jump";
        unit.被动技能.武器进阶精通 = {启用:current.mode == "advanced", 等级:1};
        unit.被动技能.拳脚攻击 = {启用:true, 等级:20};
        unit.方向改变 = noop;
        unit.重量 = 224;
        unit.状态 = blade ? "兵器攻击" : "空手攻击";
        unit.状态改变 = function(value:String):Void {this.状态=value;};
        unit.动画完毕 = function():Void {this.状态 = "结束";};
        unit.空手动作类型 = unit.兵器动作类型 = current.name;
        unit.兵器攻击名 = unit.空手攻击名 = current.name+"1连招";
        CombatLoad.basic = current.slow ? oldBasic : 0;
        phase = "live";
        var man:MovieClip = blade ? _root.兵器攻击路由.载入后跳转兵器攻击容器(unit.container, unit, false)
            : _root.空手攻击路由.载入后跳转空手攻击容器(unit.container, unit, false);
        tempo = unit.__attackTempo;
        check(man != null && man._totalframes > 5, current.key+" RSL playback");
        check(current.slow ? tempo != null && tempo === man.__attackTempo : tempo == null, current.key+" clock");
        if (current.slow) {
            // 新的中点取整下，仍强制落在原来的移动和联弹源帧，复跑首轮发现的边界。
            if (current.mode == "move") tempo.debt = 0.06;
            if (current.mode == "edge") tempo.debt = -0.5;
            if (current.mode == "split") tempo.debt = -0.37;
        }
        current.startX = current.lastX = unit._x;
        current.moves = [];
        current.first = man._currentframe;
        current.frames = man._totalframes;
    }

    private static function result():Void {
        var key:String = current.key;
        current.age = age;
        current.x = unit._x - current.startX;
        if (current.slow && Math.abs(current.x - original.x)>=0.1) trace("MoveDiff "+key+" before="+original.moves+" after="+current.moves);
        current.end = unit.状态;
        var holds:Number = tempo == null ? 0 : tempo.holds;
        var steps:Number = tempo == null ? 0 : tempo.steps;
        trace("PaceRow " + key + " slow=" + current.slow + " frames=" + age + " source=" + steps
            + " holds=" + holds + " x=" + current.x + " end=" + current.end + " packets=" + current.shots.length
            + " waits=" + current.holds.join(",") + " events=" + current.shots.join("|"));
        check(age < 280 && age > 1, key+" completion");
        if (current.name == "试编") {
            check(current.frames == 81 && current.shots[0].indexOf("4:") == 0, key+" two inserted frames");
            check(current.path.join(",").indexOf("7,18")>=0 || current.path.join(",").indexOf("8,18")>=0, key+" shifted cancel");
        }
        if (current.mode == "move") check(current.x > 0, key+" measured movement");
        check(current.mode != "jump" || unit.状态 == "空手跳", key+" jump");
        check(current.mode != "land" || current.height && unit._y == unit.Z轴坐标, key+" landing");
        check(current.mode != "split" || current.shots.length >= 10, key+" split packets");
        if (!current.slow) {
            original = current;
        } else {
            check(current.end == original.end, key+" end state");
            check(current.first == original.first, key+" first");
            check(current.shots.join("|") == original.shots.join("|"), key+" bullet sequence");
            check(Math.abs(current.x - original.x)<0.1, key+" displacement");
            check(current.path.join(",") == original.path.join(","), key+" source path");
            check(age-original.age == holds, key+" elapsed delta "+(age-original.age)+" vs "+holds);
            if (current.mode == "held" || current.mode == "advanced") {
                check(holds >= 1 && Math.abs(holds-steps*0.08)<=1.001, key+" pace");
                check(current.shots.length>0, key+" attack reached");
            }
            if (current.mode == "move") check(current.holds[0]>=6 && current.holds[0]<=8, key+" forced hold on moving frame");
            if (current.mode == "advanced") check(current.path[0] > 10, key+" advanced jump");
            if (current.mode == "freeze") check(current.freezeDone, key+" recovered");
        }
        phase = "next";
    }

    public static function tick():Void {
        _root.帧计时器.当前帧数++;
        if (phase == "next") {
            if (unit != undefined) {
                ComboExecution.finishCurrent(unit);
                unit.buffManager.destroy();
                unit.removeMovieClip();
            }
            if (++index == rows.length) {
                check(_root.__cadenceRsl != undefined, "real RSL host");
                delete driver.onEnterFrame;
                driver.removeMovieClip();
                world.removeMovieClip();
                CombatLoad.basic = oldBasic;
                trace("BasicAttackClockTest Tests Passed: " + passed);
                trace("BasicAttackClockTest Tests Failed: " + failed);
                _root.basicAttackClockComplete();
                return;
            }
            current = rows[index];
            phase = "new";
            return;
        }
        if (phase == "new") {
            age = 0;
            initUnit();
            cast();
            return;
        }
        age++;
        var man:MovieClip = unit.man;
        var f:Number = man._currentframe;
        if (man == null || unit.状态 != unit.攻击模式+"攻击" || age>=280) {result();return;}
        // 巨拳等持续按住会在末段直接回到首段。按首次完成循环后松开，与两组墙钟帧数无关。
        if (f < current.previous && f <= current.first + 2) unit.动作A = false;
        if (unit._x!=current.lastX) {current.moves.push(f+":"+(unit._x-current.lastX));current.lastX=unit._x;}
        if (f != current.previous) current.path.push(f);
        else current.holds.push(f);
        current.previous = f;
        if (current.mode == "land" && !current.height && f>=61 && f<68) {
            unit._y = unit.Z轴坐标 - 500;
            unit.垂直速度 = -20;
            current.height = true;
        }
        if (current.mode == "freeze") {
            if (age == 4) {
                man.stop();
                unit.stiffID = 9;
                current.frozen = f;
            } else if (age == 7) {
                check(current.frozen == f, current.key+" stun");
                org.flashNight.arki.unit.UnitComponent.Updater.WatchDogComponent.StiffDetector.onStiffDetected(unit);
                current.freezeDone = true;
            }
        }
    }
}
