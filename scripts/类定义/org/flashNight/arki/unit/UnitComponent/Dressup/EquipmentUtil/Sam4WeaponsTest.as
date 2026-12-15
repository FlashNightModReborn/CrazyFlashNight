import org.flashNight.arki.bullet.BulletComponent.Movement.Util.SearchForTargetCallbacks;
import org.flashNight.arki.bullet.BulletComponent.Movement.Util.TrackTargetCallbacks;
import org.flashNight.arki.item.ItemUtil;
import org.flashNight.arki.unit.Action.Shoot.WeaponAmmoRuntime;
import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.*;

class org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.Sam4WeaponsTest {
    private static var passed:Number;
    private static var failed:Number;
    private static var sequence:Number;
    private static var pressed:Boolean;
    private static var packs:Number;
    private static var submissions:Number;
    private static var validSubmission:Boolean;
    private static var submitAllowed:Boolean;
    private static var projectiles:Array;
    private static var enemies:Array;
    private static var pendingTasks:Array;

    public static function runAllTests():Void {
        passed = failed = sequence = 0;
        pressed = false;
        projectiles = [];
        enemies = [];
        pendingTasks = [];
        var keys:Array = ["gameworld", "暂停", "控制目标", "存档系统", "帧计时器", "GameInput", "武器变形键",
            "按键输入检测", "对象浅拷贝", "子弹区域shoot传递", "主动战技函数"];
        var saved:Object = {};
        for (var i:Number = 0; i < keys.length; i++) saved[keys[i]] = _root[keys[i]];
        var oldContain:Function = ItemUtil.singleContain;
        var oldSubmit:Function = ItemUtil.singleSubmit;
        var world:MovieClip = _root.createEmptyMovieClip("__sam4WeaponsTestWorld", _root.getNextHighestDepth());

        try {
            _root.gameworld = world;
            _root.暂停 = false;
            _root.控制目标 = "test-hero";
            _root.存档系统 = {dirtyMark:false};
            _root.帧计时器 = {帧率:30, 当前帧数:1,
                获取敌人缓存:function():Array { return Sam4WeaponsTest.enemies; },
                添加单次任务:function(action:Function, interval:Number):String {
                    var parameters:Array = [];
                    for (var a:Number = 2; a < arguments.length; a++) parameters.push(arguments[a]);
                    Sam4WeaponsTest.pendingTasks.push({action:action, interval:interval, parameters:parameters});
                    return String(Sam4WeaponsTest.pendingTasks.length);
                }};
            _root.GameInput = {passiveActive:false};
            _root.武器变形键 = 81;
            _root.按键输入检测 = function():Boolean { return Sam4WeaponsTest.pressed; };
            _root.对象浅拷贝 = function(source:Object):Object {
                var copy:Object = {};
                for (var key:String in source) copy[key] = source[key];
                return copy;
            };
            _root.子弹区域shoot传递 = function(prop:Object):Object {
                Sam4WeaponsTest.projectiles.push(prop);
                return prop;
            };
            _root.主动战技函数 = {长枪:{existing:{}}};
            ItemUtil.singleContain = function(name:String, amount:Number):Object {
                return name == "火箭弹弹药" && amount == 1 && Sam4WeaponsTest.packs > 0 ? {} : null;
            };
            ItemUtil.singleSubmit = function(name:String, amount:Number, context:Object):Boolean {
                Sam4WeaponsTest.submissions++;
                Sam4WeaponsTest.validSubmission = name == "火箭弹弹药" && amount == 1
                    && context.source == "weapon_cost" && context.reason == "sam4_xpml21_salvo";
                if (!Sam4WeaponsTest.submitAllowed || !Sam4WeaponsTest.validSubmission || Sam4WeaponsTest.packs < 1) return false;
                Sam4WeaponsTest.packs--;
                _root.存档系统.dirtyMark = true;
                return true;
            };

            testPierce();
            testDevastator();
            testSalvoAmmo();
            testSalvoTargets();
            testXl2();
        } catch (error) {
            check(false, "unexpected exception: " + error);
        } finally {
            ItemUtil.singleContain = oldContain;
            ItemUtil.singleSubmit = oldSubmit;
            for (i = 0; i < keys.length; i++) _root[keys[i]] = saved[keys[i]];
            world.removeMovieClip();
        }
        trace("--- Sam4WeaponsTest: " + passed + "/" + (passed + failed) + " passed, " + failed + " failed ---");
    }

    private static function check(ok:Boolean, label:String):Void {
        if (ok) passed++;
        else {
            failed++;
            trace("[TEST_FAIL] Sam4WeaponsTest: " + label);
        }
    }

    /** 推进帧计时器：按排队顺序执行尚未出膛的后续火箭。 */
    private static function flushSalvo():Void {
        var guard:Number = 0;
        while (pendingTasks.length > 0 && guard++ < 200) {
            var task:Object = pendingTasks.shift();
            task.action.apply(null, task.parameters);
        }
    }

    private static function projectile(limit:Number, timeout:Number, stage:Number):Object {
        var bullet:Object = {hitCount:1, vanishCount:0, frameChecks:0,
            gotoAndPlay:function(label:String):Void { this.vanishCount++; this.label = label; },
            onEnterFrame:function():Boolean { this.frameChecks++; return true; }};
        Sam4PierceDetonate.attachToProps(bullet, limit, timeout, stage);
        // Bullet XML is applied before the factory binds the per-shot budget.
        bullet.pierceLimit = 99;
        Sam4PierceDetonate.bindFlight(bullet);
        return bullet;
    }

    private static function testPierce():Void {
        var weak:Object = projectile(3, 0, 1);
        weak.hitTarget = {hp:0};
        check(!weak.击中时触发函数() && weak.vanishCount == 0,
            "a killed target leaves remaining pierce budget in flight");

        var strong:Object = projectile(3, 0, 1);
        strong.hitTarget = {hp:1};
        check(strong.击中时触发函数() && strong.vanishCount == 1 && strong.label == "消失"
            && strong.击中时触发函数 === false, "a surviving target claims the vanish timeline once");
        check(!Sam4PierceDetonate.handleHit(strong) && !Sam4PierceDetonate.handleMapHit(strong)
            && strong.vanishCount == 1, "a unit hit then a map hit cannot detonate twice");

        var spent:Object = projectile(3, 0, 1);
        // Two MISS/NULL settlements advanced the queue counter without invoking the hit hook.
        spent.hitCount = 3;
        spent.hitTarget = {hp:-1};
        check(!spent.击中时触发函数() && spent.vanishCount == 0, "missed contacts do not spend the first two pierces");
        spent.hitCount++;
        check(!spent.击中时触发函数() && spent.vanishCount == 0, "second actual kill still passes through");
        spent.hitCount++;
        check(spent.击中时触发函数() && spent.vanishCount == 1, "the final pierce detonates even on a kill");

        var wall:Object = projectile(0, 0, 3);
        wall.hitTarget = {hp:0};
        wall.hitCount = 100;
        check(!wall.击中时触发函数(), "zero is an unlimited unit-hit budget");
        check(wall.击中地图时触发函数() && !Sam4PierceDetonate.handleMapHit(wall)
            && wall.vanishCount == 1 && wall.击中地图时触发函数 === false, "map hit halts the flight once");

        var fuse:Object = projectile(4, 100, 3);
        check(fuse.pierceLimit == 4 && fuse.samChargeStage == 3, "runtime budget survives XML projection and keeps charge stage");
        check(fuse.onEnterFrame() && fuse.frameChecks == 1, "fuse preserves the flight precheck before expiry");
        _root.暂停 = true;
        check(!fuse.onEnterFrame() && !Sam4PierceDetonate.advanceTimeout(fuse)
            && fuse.vanishCount == 0 && fuse.__sam4FramesLeft == 2, "pause freezes fuse and movement precheck");
        _root.暂停 = false;
        check(fuse.onEnterFrame() && !fuse.onEnterFrame() && fuse.vanishCount == 1
            && fuse.frameChecks == 2 && typeof fuse.onEnterFrame != "function", "fuse expires before another precheck");
        check(!Sam4PierceDetonate.handleMapHit(fuse) && !Sam4PierceDetonate.advanceTimeout(fuse),
            "expired fuse cannot be detonated again");

        var early:Object = projectile(4, 100, 1);
        check(early.击中地图时触发函数() && !Sam4PierceDetonate.advanceTimeout(early)
            && typeof early.onEnterFrame != "function", "an early map hit cancels the fuse");
    }

    private static function actor(cap:Number, remaining:Number, bullet:String):MovieClip {
        var world:MovieClip = _root.gameworld;
        var unit:MovieClip = world.createEmptyMovieClip("sam4Actor" + (++sequence), world.getNextHighestDepth());
        unit.hp = 100;
        unit.mp = 50;
        unit.攻击模式 = "长枪";
        unit.长枪 = {name:"测试萨姆武器", value:{shot:cap - remaining}};
        unit.长枪属性 = {clipname:"测试弹匣", overload:{}};
        unit.长枪弹匣容量 = cap;
        unit.Z轴坐标 = 100;
        unit.version = 1;
        unit.dispatcher = {publish:function():Void {}};
        unit.主动战技 = {};
        unit.createEmptyMovieClip("man", 1);
        unit.man.子弹属性 = {子弹种类:bullet, 子弹威力:100, 子弹速度:40, 霰弹值:1};
        var skin:MovieClip = unit.createEmptyMovieClip("sam4Skin", 2);
        skin.动画 = {_currentframe:1,
            gotoAndStop:function(frame:Number):Void { this._currentframe = frame; }};
        skin.createEmptyMovieClip("枪口位置", 1);
        skin.枪口位置._x = 12;
        unit.长枪_引用 = skin;
        unit.长枪射击 = function(muzzle:MovieClip, prop:Object):Boolean {
            if (_root.暂停) return false;
            WeaponAmmoRuntime.ensure(this, "长枪");
            if (!(this.长枪.value.shot < WeaponAmmoRuntime.capacity(this, "长枪"))) return false;
            WeaponAmmoRuntime.consume(this, "长枪");
            prop.发射间隔毫秒 = 100;
            Sam4WeaponsTest.projectiles.push(prop);
            return true;
        };
        return unit;
    }

    private static function reflector(unit:MovieClip):Object {
        return {自机:unit, 装备类型:"长枪", 版本号:unit.version, inputItem:unit.长枪,
            inputPressFloor:0, 生命周期函数列表:[]};
    }

    private static function testDevastator():Void {
        var unit:MovieClip = actor(5, 5, "毁灭者穿刺榴弹");
        var ref:Object = reflector(unit);
        projectiles = [];
        Sam4PierceDetonate.initDevastator(ref, {pierceLimit:"3"});
        check(unit.长枪射击(unit.长枪_引用.枪口位置, unit.man.子弹属性)
            && projectiles[0].pierceLimit == 3 && typeof projectiles[0].击中时触发函数 == "function",
            "Devastator installs the shared impact behavior on a real fire call");
        check(unit.man.子弹属性.击中时触发函数 === undefined && unit.长枪_引用.动画._currentframe == 2,
            "Devastator keeps the template clean and kicks on an accepted shot");
        _root.帧计时器.当前帧数 += 2;
        Sam4PierceDetonate.tickDevastator(ref);
        check(unit.长枪_引用.动画._currentframe == 1, "Devastator returns to idle after two frames");
        Sam4PierceDetonate.disposeDevastator(ref);
        check(unit.长枪射击 === ref.originalFire, "Devastator releases its fire override");
    }

    private static function launcher(cap:Number, remaining:Number, hero:Boolean, guided:Boolean):MovieClip {
        var unit:MovieClip = actor(cap, remaining, "萨姆地狱火箭弹");
        _root.控制目标 = hero ? unit._name : "test-hero";
        Sam4Xpml21Controller.init(reflector(unit), {guidedUpgrade:guided, targetRange:900});
        unit.主动战技.长枪 = {名字:"制导火箭", 消耗mp:7, 战技函数:_root.主动战技函数.长枪.制导火箭};
        return unit;
    }

    private static function salvoCase(cap:Number, remaining:Number, inBag:Number, hero:Boolean,
            expectedRockets:Number, expectedRemaining:Number, expectedSubmits:Number, allowSubmit:Boolean, label:String):Void {
        var unit:MovieClip = launcher(cap, remaining, hero, true);
        projectiles = [];
        pendingTasks = [];
        packs = inBag;
        submissions = 0;
        validSubmission = false;
        submitAllowed = allowSubmit;
        _root.存档系统.dirtyMark = false;

        var descriptor:Object = unit.主动战技.长枪.战技函数;
        var released:Boolean = descriptor.释放许可判定(unit) && descriptor.释放(unit);
        flushSalvo();
        check(released == (expectedRockets > 0) && projectiles.length == expectedRockets, label + " dispatch");
        check(unit.长枪.value.shot == cap - expectedRemaining && submissions == expectedSubmits, label + " ammo");
        check(packs == inBag - (allowSubmit ? expectedSubmits : 0) && (expectedSubmits == 0 || validSubmission),
            label + " exact inventory context");
        check(unit.mp == (released ? 43 : 50) && _root.存档系统.dirtyMark == (hero && released),
            label + " resource and save authority");
        check(unit.长枪_引用.动画._currentframe == (expectedRemaining > 0 ? 1 : 2), label + " magazine visual");
        Sam4Xpml21Controller.dispose(unit.__sam4Xpml21);
    }

    private static function testSalvoAmmo():Void {
        Sam4Xpml21Controller.installSkill(_root);
        var descriptor:Object = _root.主动战技函数.长枪.制导火箭;
        check(descriptor.原子释放 === true && _root.主动战技函数.长枪.existing != null,
            "F uses an atomic skill descriptor and leaves existing descriptors available");
        salvoCase(5, 5, 1, true, 5, 0, 0, true, "full magazine");
        salvoCase(5, 2, 1, true, 5, 2, 1, true, "two rounds with a reserve pack");
        salvoCase(5, 0, 1, true, 5, 0, 1, true, "empty magazine with a reserve pack");
        salvoCase(5, 3, 0, true, 3, 0, 0, true, "partial magazine without reserve");
        salvoCase(5, 0, 0, true, 0, 0, 0, true, "empty magazine and reserve");
        salvoCase(5, 1, 1, false, 5, 1, 0, true, "free mercenary ammo");
        salvoCase(5, 2, 1, true, 0, 2, 1, false, "reserve submit rejected");
        salvoCase(3, 3, 1, true, 3, 0, 0, true, "capacity below five");
        salvoCase(3, 1, 1, true, 3, 1, 1, true, "reserve at capacity below five");
        salvoCase(8, 7, 0, true, 5, 2, 0, true, "capacity above five preserves excess rounds");

        var base:MovieClip = launcher(5, 5, true, false);
        check(!Sam4Xpml21Controller.tryFireSalvo(base), "base launcher cannot use the upgrade skill");
        base.man.换弹标签 = true;
        Sam4Xpml21Controller.tick(base.__sam4Xpml21);
        check(base.长枪_引用.动画._currentframe == 2, "rocket is hidden during reload");
        base.man.换弹标签 = false;
        Sam4Xpml21Controller.tick(base.__sam4Xpml21);
        check(base.长枪_引用.动画._currentframe == 1, "rocket reappears when rounds are available");
    }

    private static function enemy(distance:Number):MovieClip {
        var world:MovieClip = _root.gameworld;
        var target:MovieClip = world.createEmptyMovieClip("sam4Enemy" + (++sequence), world.getNextHighestDepth());
        target.hp = 100;
        target._x = distance;
        target.dispatcher = {};
        return target;
    }

    private static function testSalvoTargets():Void {
        #include "../macros/FLAG_UNIT_BULLET.as"
        var sorted:Array = [enemy(100), enemy(200), enemy(300), enemy(400), enemy(500)];
        var unitBullet:MovieClip = enemy(5);
        unitBullet.flags = FLAG_UNIT_BULLET;
        var dead:MovieClip = enemy(10);
        dead.hp = 0;
        enemies = [sorted[4], unitBullet, sorted[3], sorted[2], dead, sorted[1],
            sorted[0], sorted[0], enemy(901)];
        var unit:MovieClip = launcher(5, 5, true, true);
        unit.man.子弹属性.flags = 1;
        unit.man.子弹属性.pierceLimit = 2;

        projectiles = [];
        pendingTasks = [];
        check(Sam4Xpml21Controller.tryFireSalvo(unit), "salvo with five distinct targets");
        flushSalvo();
        // 弹道不再是扇形：角度只是 ±4° 内的随机抖动（直线但不规整），目标仍按轮转分配。
        var firstAngle:Number = projectiles[0].角度偏移;
        var varied:Boolean = false;
        for (var i:Number = 0; i < 5; i++) {
            var prop:Object = projectiles[i];
            check(prop.sam4BoundTarget === sorted[i] && prop.霰弹值 == 1 && prop.子弹种类 == "萨姆制导火箭弹"
                && prop.shootX == 12, "salvo target and muzzle " + i);
            var a:Number = prop.角度偏移;
            check(a <= 4 && a >= -4, "straight stream angle bounds " + i);
            if (a != firstAngle) varied = true;
        }
        check(varied, "straight stream is irregular");
        check(enemies[0] === sorted[4] && unit.man.子弹属性.子弹种类 == "萨姆地狱火箭弹",
            "salvo preserves the enemy cache order and primary bullet template");
        check(projectiles[0].flags === undefined && projectiles[0].pierceLimit === undefined
            && unit.man.子弹属性.flags == 1, "salvo starts with a fresh projectile type");

        enemies = [sorted[1], sorted[0]];
        unit.长枪.value.shot = 0;
        projectiles = [];
        pendingTasks = [];
        check(Sam4Xpml21Controller.tryFireSalvo(unit));
        flushSalvo();
        check(projectiles.length == 5, "salvo with two targets");
        for (i = 0; i < 5; i++) check(projectiles[i].sam4BoundTarget === sorted[i % 2], "round-robin binding " + i);

        var search:Function = SearchForTargetCallbacks.create({searchRange:1,searchBatchSize:5});
        unit.攻击目标 = sorted[1]._name;
        var motion:Object = {shooter:unit._name, targetObject:projectiles[0]};
        check(search.call(motion) && motion.target === sorted[0], "bound target wins over the shooter's primary target");
        sorted[0].hp = 0;
        check(search.call(motion) && motion.target === sorted[1] && motion.targetObject.sam4BoundTarget === undefined,
            "dead binding clears and falls back to standard search");
        motion.targetObject = projectiles[1];
        sorted[1].dispatcher = {};
        motion.target = sorted[1];
        motion.hasTarget = true;
        motion.changeState = function(state:String):Void { this.state = state; };
        motion.setDesiredAngularVelocity = function(value:Number):Void { this.turn = value; };
        var track:Function = TrackTargetCallbacks.create({});
        track.call(motion);
        check(motion.state == "SearchTarget" && motion.turn == 0 && !motion.hasTarget
            && motion.targetObject.sam4BoundTarget === undefined, "tracking releases a replaced target identity");

        enemies = [];
        unit.长枪.value.shot = 0;
        projectiles = [];
        pendingTasks = [];
        check(Sam4Xpml21Controller.tryFireSalvo(unit));
        flushSalvo();
        check(projectiles.length == 5, "salvo without targets");
        for (i = 0; i < 5; i++) check(projectiles[i].sam4BoundTarget === null, "unbound straight-flight rocket " + i);
        check(!search.call({shooter:unit._name, targetObject:projectiles[0]}),
            "no-target salvo flies straight even when the shooter has a primary target");
        check(search.call({shooter:unit._name, targetObject:{}}),
            "an ordinary missile still uses the unmodified primary-target path");
    }

    private static function testXl2():Void {
        var unit:MovieClip = actor(100, 100, "XL2慢光脉冲弹");
        _root.控制目标 = unit._name;
        var ref:Object = reflector(unit);
        Sam4Xl2Controller.init(ref, {hasDeathRay:"false"});
        var props:Object = unit.man.子弹属性;
        var muzzle:MovieClip = unit.长枪_引用.枪口位置;
        var art:Object = unit.长枪_引用.动画;
        projectiles = [];
        pressed = true;
        Sam4Xl2Controller.tick(ref);
        check(unit.长枪.value.xl2DeathRayMode !== true, "base XL2 rejects Death Ray toggle");
        unit.长枪射击(muzzle, props);
        check(projectiles[0].子弹威力 == 100 && art._currentframe == 2, "cold pulse and upper barrel");
        for (var i:Number = 1; i <= 20; i++) {
            _root.帧计时器.当前帧数 += 3;
            Sam4Xl2Controller.tick(ref);
            unit.长枪射击(muzzle, props);
            if (i == 1) check(art._currentframe == 3, "next pulse kicks the lower barrel");
        }
        check(Math.abs(projectiles[20].子弹威力 - 135) < 0.00001 && props.子弹威力 == 100,
            "sustained fire reaches exactly the 1.35x multiplier without changing the template");
        _root.帧计时器.当前帧数++;
        Sam4Xl2Controller.tick(ref);
        check(art._currentframe == 2, "recoil remains visible for the next frame");
        _root.帧计时器.当前帧数++;
        Sam4Xl2Controller.tick(ref);
        check(art._currentframe == 1, "barrels return to idle on the second frame");
        _root.帧计时器.当前帧数 += 2;
        Sam4Xl2Controller.tick(ref);
        check(ref.heat < 1 && ref.heat > 0, "idle frames cool the emitter gradually");
        _root.暂停 = true;
        Sam4Xl2Controller.tick(ref);
        check(ref.heat == 0 && art._currentframe == 1, "pause resets pulse heat and recoil");
        _root.暂停 = false;
        Sam4Xl2Controller.dispose(ref);

        var upgraded:MovieClip = actor(5, 4, "XL2慢光脉冲弹");
        _root.控制目标 = upgraded._name;
        upgraded.长枪属性.overload.chamber = 1;
        var value:Object = upgraded.长枪.value;
        value.ammoState = {v:1,capacity:5,chamber:1,ghost:0,reward:0,paidNormal:3,paidChamber:1,
            reserve:4,reserveName:"测试弹匣"};
        ref = reflector(upgraded);
        props = upgraded.man.子弹属性;
        muzzle = upgraded.长枪_引用.枪口位置;
        art = upgraded.长枪_引用.动画;
        pressed = false;
        Sam4Xl2Controller.init(ref, {hasDeathRay:"true"});
        pressed = true;
        _root.存档系统.dirtyMark = false;
        Sam4Xl2Controller.tick(ref);
        Sam4Xl2Controller.tick(ref);
        check(art._currentframe == 4 && value.xl2DeathRayMode === true && _root.存档系统.dirtyMark,
            "upgraded XL2 toggles once per Q press and stores the selected mode");
        projectiles = [];
        check(upgraded.长枪射击(muzzle, props) && projectiles[0].子弹种类 == "XL2死亡激光射线"
            && projectiles[0].子弹威力 == 400 && props.子弹种类 == "XL2慢光脉冲弹", "Death Ray uses the ray at 4x");
        check(value.shot == 4 && value.ammoState.chamber == 0 && value.ammoState.paidChamber == 0
            && value.ammoState.paidNormal == 1 && value.ammoState.reserve == 4, "three rounds debit their actual ammo sources");
        check(upgraded.长枪射击(muzzle, props) && !upgraded.长枪射击(muzzle, props)
            && value.shot == 5 && projectiles.length == 2 && value.ammoState.paidNormal == 0,
            "last pulse clamps the extra burn and the next pulse is denied");
        WeaponAmmoRuntime.setNormal(value, 5, 2);
        check(upgraded.长枪射击(muzzle, props) && value.shot == 5 && projectiles.length == 3,
            "a two-round battery supplies one extra round without overflowing capacity");
        upgraded.攻击模式 = "手枪";
        Sam4Xl2Controller.tick(ref);
        check(art._currentframe == 1 && ref.heat == 0, "switching away resets the visual and heat");
        upgraded.攻击模式 = "长枪";
        Sam4Xl2Controller.tick(ref);
        check(art._currentframe == 4, "switching back restores the selected ray mode");
        upgraded.hp = 0;
        Sam4Xl2Controller.tick(ref);
        check(art._currentframe == 1 && ref.heat == 0, "death clears the active ray pose");
        upgraded.hp = 100;
        Sam4Xl2Controller.tick(ref);
        Sam4Xl2Controller.dispose(ref);
        check(art._currentframe == 1 && ref.heat == 0 && upgraded.__sam4Xl2 === undefined
            && upgraded.长枪射击 === ref.originalFire && value.xl2DeathRayMode === true,
            "dispose resets runtime state, releases the fire override and retains the saved mode");
    }
}
