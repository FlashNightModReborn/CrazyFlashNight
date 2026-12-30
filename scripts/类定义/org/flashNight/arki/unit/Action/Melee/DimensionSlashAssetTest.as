/** 从实际 things0_weapon.swf 挂载搓招，替换索敌、音效与子弹出口，核验次元斩落点/威力及飞沙走石内力迁移。 */
class org.flashNight.arki.unit.Action.Melee.DimensionSlashAssetTest {
    private static var library:MovieClip, clock:MovieClip;
    private static var saved:Object, cases:Array, powerCases:Array;
    private static var tick:Number, failed:Number;

    private static function check(ok:Boolean, message:String):Void {
        if (!ok) { failed++; _root.dimensionSlashLog("[TEST_FAIL] DimensionSlash " + message); }
    }

    public static function runAllTests():Void {
        failed = 0; tick = 0; cases = []; powerCases = [];
        saved = {world:_root.gameworld, shoot:_root.子弹区域shoot, shootProps:_root.子弹区域shoot传递,
            initBullet:_root.子弹属性初始化, sound:_root.播放音效, min:_root.Xmin, max:_root.Xmax, route:_root.兵器攻击路由};
        _root.播放音效 = function():Void {};
        _root.Xmin = 0; _root.Xmax = 1000;
        _root.兵器攻击路由 = {动画完毕:function(action:MovieClip):Void { action.stop(); }};
        library = _root.createEmptyMovieClip("__dimensionSlashLibrary", _root.getNextHighestDepth());
        _root.gameworld = library;
        _root.子弹区域shoot = function():Void {
            var actor:MovieClip = DimensionSlashAssetTest.library[arguments[9]];
            if (arguments[4] == "JK次元斩" && actor.probe) {
                actor.probe.shots.push({x:arguments[10], y:arguments[11], z:arguments[12], power:arguments[5], frame:actor.action._currentframe});
            }
        };
        _root.子弹属性初始化 = function(clip:MovieClip):Object {
            return {__probeActor:clip._parent._parent};
        };
        _root.子弹区域shoot传递 = function(props:Object):Void {
            var actor:MovieClip = props.__probeActor;
            if (props.子弹种类 == "飞沙走石" && actor.powerProbe) {
                actor.powerProbe.shots.push(props.子弹威力);
            }
        };
        clock = _root.createEmptyMovieClip("__dimensionSlashClock", _root.getNextHighestDepth());
        clock.onEnterFrame = function():Void { DimensionSlashAssetTest.advance(); };
    }

    private static function add(label:String, x:Number, facing:String, target, expected:Object):Void {
        var actor:MovieClip = library.createEmptyMovieClip(label, library.getNextHighestDepth());
        actor._x = x; actor._y = 142; actor.Z轴坐标 = 205; actor.方向 = facing;
        actor.刀属性 = {power:40}; actor.内力 = 10; actor.空手攻击力 = 30;
        var c:Object = {label:label, target:target, expected:[expected], shots:[], searches:0, actor:actor};
        cases.push(c); actor.probe = c;
        actor.按距离索敌 = function(distance:Number, fresh:Boolean, field:String, order:String) {
            this.probe.searches++;
            DimensionSlashAssetTest.check(distance == 550 && fresh && field == "距离" && order == "顺序", "索敌参数 " + this._name);
            return this.probe.target;
        };
        actor.UpdateSmallState = function():Void {};
        var action:MovieClip = actor.attachMovie("兵器攻击容器-次元斩", "action", 1);
        check(action._parent === actor && action._totalframes >= 9, "实际次元斩元件 " + label);
    }

    private static function addPowerCase(label:String, innerPower:Number, expectedPower:Number):Void {
        var actor:MovieClip = library.createEmptyMovieClip(label, library.getNextHighestDepth());
        actor._x = 400; actor._y = 142; actor.Z轴坐标 = 205; actor.方向 = "右";
        actor.刀属性 = {power:100}; actor.内力 = innerPower; actor.空手攻击力 = 50; actor.被动技能 = {};
        actor.UpdateSmallState = function():Void {}; actor.攻击呐喊 = function():Void {};
        var c:Object = {label:label, expectedPower:expectedPower, shots:[], actor:actor};
        powerCases.push(c); actor.powerProbe = c;
        var action:MovieClip = actor.attachMovie("兵器攻击容器-飞沙走石", "action", 1);
        check(action._parent === actor && action._totalframes == 9, "实际飞沙走石元件 " + label);
    }

    private static function startCases():Void {
        check(_root.__cadenceRsl._parent === _root, "生产 things0 RSL 入口");
        _root.dimensionSlashLog("SLASH_ASSET flashswf/arts/new/things0_weapon.swf playerAnchor=" + _root.__cadenceRsl._target);
        var enemy:MovieClip = library.createEmptyMovieClip("enemy", library.getNextHighestDepth());
        enemy._x = 311; enemy._y = 164; enemy.Z轴坐标 = 210;
        add("lockThenWhiff", 550, "右", enemy, {x:311,y:164,z:210});
        add("whiffRight", 400, "右", false, {x:700,y:142,z:205});
        add("whiffLeft", 400, "左", false, {x:100,y:142,z:205});
        add("leftEdge", 40, "左", false, {x:0,y:142,z:205});
        add("rightEdge", 980, "右", false, {x:1000,y:142,z:205});
        add("invalidY", 450, "左", {_x:300,_y:Number.NaN,Z轴坐标:222}, {x:150,y:142,z:205});
        add("invalidZ", 440, "右", {_x:301,_y:160,Z轴坐标:Number.POSITIVE_INFINITY}, {x:740,y:142,z:205});
        add("zeroIsValid", 80, "右", {_x:0,_y:0,Z轴坐标:0}, {x:0,y:0,z:0});
        addPowerCase("sandLowInner", 50, 235);
        addPowerCase("sandParityInner", 100, 260);
        addPowerCase("sandHighInner", 150, 260);
    }

    private static function advance():Void {
        tick++;
        if (tick == 1) { startCases(); return; }
        if (tick == 10) {
            // 同一个容器复读，改变位置、朝向，同时撤走上一刀的目标。
            var c:Object = cases[0];
            c.target = false; c.actor._x = 680; c.actor.方向 = "左";
            c.expected.push({x:380,y:142,z:205});
            c.actor.action.gotoAndPlay("次元斩");
        }
        if (tick != 24) return;
        for (var i:Number = 0; i < cases.length; i++) {
            var spec:Object = cases[i];
            check(spec.shots.length == spec.expected.length && spec.searches == spec.expected.length, "每刀一次 " + spec.label);
            for (var j:Number = 0; j < spec.expected.length; j++) {
                var got:Object = spec.shots[j], want:Object = spec.expected[j];
                check(got.x === want.x && got.y === want.y && got.z === want.z && got.power == 56 && got.frame == 5, "发射帧、三轴与威力 " + spec.label);
                _root.dimensionSlashLog("SLASH " + spec.label + " strike=" + (j+1) + " frame=" + got.frame + " xyz=" + got.x + "," + got.y + "," + got.z);
            }
        }
        for (i = 0; i < powerCases.length; i++) {
            var powerCase:Object = powerCases[i];
            check(powerCase.shots.length == 1 && Math.abs(powerCase.shots[0] - powerCase.expectedPower) < 0.0001,
                "飞沙走石内力迁移 " + powerCase.label + " actual=" + powerCase.shots[0] + " expected=" + powerCase.expectedPower);
            _root.dimensionSlashLog("SAND_POWER " + powerCase.label + " power=" + powerCase.shots[0] + " expected=" + powerCase.expectedPower);
        }
        finish();
    }

    private static function finish():Void {
        delete clock.onEnterFrame;
        clock.removeMovieClip(); library.removeMovieClip();
        _root.gameworld = saved.world; _root.子弹区域shoot = saved.shoot;
        _root.子弹区域shoot传递 = saved.shootProps;
        _root.子弹属性初始化 = saved.initBullet;
        _root.播放音效 = saved.sound;
        _root.兵器攻击路由 = saved.route;
        _root.Xmin = saved.min; _root.Xmax = saved.max;
        _root.dimensionSlashLog("DimensionSlashAssetTest Cases: " + (cases.length + powerCases.length));
        _root.dimensionSlashLog("DimensionSlashAssetTest Tests Failed: " + failed);
        _root.dimensionSlashNext();
    }
}
