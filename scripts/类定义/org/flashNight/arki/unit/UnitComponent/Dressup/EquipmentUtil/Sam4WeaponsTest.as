import org.flashNight.arki.bullet.BulletComponent.Movement.Util.SearchForTargetCallbacks;
import org.flashNight.arki.bullet.BulletComponent.Movement.Util.TrackTargetCallbacks;
import org.flashNight.arki.item.ItemUtil;
import org.flashNight.neur.Event.EventBus;
import org.flashNight.neur.Event.EventDispatcher;
import org.flashNight.neur.ScheduleTimer.CooldownWheel;
import org.flashNight.neur.ScheduleTimer.EnhancedCooldownWheel;
import org.flashNight.arki.unit.Action.Shoot.WeaponAmmoRuntime;
import org.flashNight.arki.unit.Action.Skill.ManualCooldownService;
import org.flashNight.arki.unit.Action.Skill.WeaponSkillInputService;
import org.flashNight.arki.unit.UnitComponent.Targetcache.TargetCacheManager;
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
    private static var shotFrames:Array;
    private static var testWheel:EnhancedCooldownWheel;
    private static var testBus:EventBus;
    private static var suppliedPlayerRelease:Function;

    /** Run only in an isolated local debug game with the actual player script loaded. */
    public static function runAcceptanceWithPlayerRelease():Boolean {
        var release:Function = _root.主角函数.释放主动战技;
        if (typeof release != "function") {
            trace("[R7_NATIVE_ACCEPTANCE] NOT_RUN: actual _root.主角函数.释放主动战技 is absent");
            return false;
        }
        var previous:Function = suppliedPlayerRelease;
        suppliedPlayerRelease = release;
        try { runAllTests(); return failed == 0; }
        finally { suppliedPlayerRelease = previous; }
    }

    public static function runAllTests():Void {
        passed = failed = sequence = 0;
        pressed = false;
        projectiles = [];
        enemies = [];
        shotFrames = [];
        var keys:Array = ["gameworld", "暂停", "控制目标", "存档系统", "帧计时器", "GameInput", "武器变形键",
            "按键输入检测", "对象浅拷贝", "子弹区域shoot传递", "主动战技函数", "server", "技能点数"];
        var saved:Object = {};
        for (var i:Number = 0; i < keys.length; i++) saved[keys[i]] = _root[keys[i]];
        // Isolated real scheduler / event bus; never advance the live game's tasks.
        var oldBus:EventBus = EventBus.instance;
        var dispatcherType:Object = EventDispatcher;
        var oldDispatcherBus:Object = dispatcherType.bus;
        var oldWheel:EnhancedCooldownWheel = EnhancedCooldownWheel.inst;
        var oldFast:Function = CooldownWheel.I;
        var busType:Function = EventBus;
        testBus = new busType();
        EventBus.instance = testBus;
        dispatcherType.bus = testBus;
        EnhancedCooldownWheel.inst = null;
        CooldownWheel.I = function():CooldownWheel { return CooldownWheel.createDriven(); };
        var oldContain:Function = ItemUtil.singleContain;
        var oldSubmit:Function = ItemUtil.singleSubmit;
        var world:MovieClip = _root.createEmptyMovieClip("__sam4WeaponsTestWorld", _root.getNextHighestDepth());

        try {
            _root.gameworld = world;
            _root.暂停 = false;
            _root.控制目标 = "test-hero";
            _root.存档系统 = {dirtyMark:false};
            _root.技能点数 = 10;
            _root.server = {gameFrame:0, gameFrameAdvanced:false};
            testWheel = EnhancedCooldownWheel.I();
            _root.帧计时器 = {帧率:30, 当前帧数:1,
                获取敌人缓存:function():Array { return Sam4WeaponsTest.enemies; }};
            _root.GameInput = {passiveActive:false};
            _root.武器变形键 = 81;
            _root.按键输入检测 = function():Boolean { return Sam4WeaponsTest.pressed; };
            _root.对象浅拷贝 = function(source:Object):Object {
                var copy:Object = {};
                for (var key:String in source) copy[key] = source[key];
                return copy;
            };
            _root.子弹区域shoot传递 = function(prop:Object, receipt:Object):Object {
                Sam4WeaponsTest.projectiles.push(prop);
                Sam4WeaponsTest.shotFrames.push(_root.server.gameFrame);
                if (receipt != null) receipt.rounds++;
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
            testSalvoClockAndOwnership();
            testSalvoInstallation();
            testSalvoEmissionReceipt();
            testSalvoActorReplacement();
            testAcceptedCooldownBoundary();
            testSharedCooldownWheelBoundary();
        } catch (error) {
            check(false, "unexpected exception: " + error);
        } finally {
            if (testWheel != null) testWheel.reset();
            EventBus.instance = oldBus;
            dispatcherType.bus = oldDispatcherBus;
            EnhancedCooldownWheel.inst = oldWheel;
            CooldownWheel.I = oldFast;
            testWheel = null;
            testBus = null;
            ItemUtil.singleContain = oldContain;
            ItemUtil.singleSubmit = oldSubmit;
            for (i = 0; i < keys.length; i++) _root[keys[i]] = saved[keys[i]];
            world.removeMovieClip();
        }
        var suiteName:String = suppliedPlayerRelease == null ? "Sam4WeaponsTest" : "Sam4PlayerAcceptanceTest";
        trace("--- " + suiteName + ": " + passed + "/" + (passed + failed) + " passed, " + failed + " failed ---");
    }

    private static function check(ok:Boolean, label:String):Void {
        if (ok) passed++;
        else {
            failed++;
            trace("[TEST_FAIL] Sam4WeaponsTest: " + label);
        }
    }

    /** Advance actual effective-frame dispatch, retaining raw-frame pause observations. */
    private static function stepFrames(count:Number):Void {
        for (var i:Number = 0; i < count; i++) {
            _root.帧计时器.当前帧数++;
            _root.server.gameFrameAdvanced = !_root.暂停;
            if (_root.server.gameFrameAdvanced) _root.server.gameFrame++;
            testBus.publish0("frameUpdate");
        }
    }

    private static function flushSalvo():Void {
        stepFrames(20);
    }

    private static function projectile(limit:Number, timeout:Number, stage:Number):Object {
        var bullet:Object = {子弹种类:"毁灭者穿刺榴弹", 子弹威力:2800, hitCount:1, vanishCount:0, frameChecks:0,
            gotoAndPlay:function(label:String):Void { this.vanishCount++; this.label = label; },
            onEnterFrame:function():Boolean { this.frameChecks++; return true; }};
        Sam4PierceDetonate.attachToProps(bullet, limit, timeout, stage);
        // Bullet XML is applied before the factory binds the per-shot budget.
        bullet.pierceLimit = 99;
        Sam4PierceDetonate.bindFlight(bullet);
        return bullet;
    }

    private static function pierceTarget(kind:String, hpMin:Number, elite:Number, giant:Number):Object {
        var resist:Object = {};
        if (elite >= 2) resist.首领 = 1;
        else if (elite == 1) resist.精英 = 1;
        if (giant > 0) resist.巨体 = giant;
        return {兵种:kind, hp_min:hpMin, hp:hpMin, 魔法抗性:resist};
    }

    private static function preHitPower(bullet:Object, target:Object):Number {
        var transform:Function = bullet.命中前伤害参数函数;
        if (typeof transform != "function") return NaN;
        var overrides:Object = transform.call(bullet, target);
        return overrides && overrides.子弹威力 !== undefined ? Number(overrides.子弹威力) : NaN;
    }

    private static function testPierce():Void {
        var normalWeak:Object = pierceTarget("敌人-测试普通", 20999, 0, 0);
        var normalHigh:Object = pierceTarget("敌人-测试普通", 21000, 0, 0);
        var normalGiant:Object = pierceTarget("敌人-测试普通", 100, 0, 30);
        var normalJK:Object = pierceTarget("敌人-武装JK", -83, 0, 0);
        var eliteLow:Object = pierceTarget("敌人-测试精英", 9100, 1, 0);
        var eliteHigh:Object = pierceTarget("敌人-测试精英", 9101, 1, 0);
        var eliteGiantLow:Object = pierceTarget("敌人-测试精英", 3200, 1, 40);
        var eliteSniperMaid:Object = pierceTarget("敌人-狙击女仆", 2000, 1, 0);
        var eliteMedicMaid:Object = pierceTarget("敌人-医疗女仆", 3000, 1, 0);
        var bossLow:Object = pierceTarget("敌人-测试首领", 5000, 2, 0);
        var humanBossPig:Object = {兵种:"主角-男", 名字:"Pig", hp_min:200, hp:200, 魔法抗性:{}};
        var humanBossBoy:Object = {兵种:"主角-男", 名字:"Boy", hp_min:200, hp:200, 魔法抗性:{}};
        var humanBossKing:Object = {兵种:"主角-男", 名字:"King", hp_min:200, hp:200, 魔法抗性:{}};
        var humanBossBlue:Object = {兵种:"主角-男", 名字:"Blue", hp_min:200, hp:200, 魔法抗性:{}};
        var humanBossAndy:Object = {兵种:"主角-男", 名字:"Andy", hp_min:200, hp:200, 魔法抗性:{}};
        var humanNormal:Object = {兵种:"主角-男", 名字:"盗贼", hp_min:200, hp:200, 魔法抗性:{}};
        var arenaMerc:Object = {兵种:"主角-男", 名字:"波多尔多", hp_min:200, hp:200, 魔法抗性:{}, __mercArenaOpponent:true};
        var arenaMercHigh:Object = {兵种:"主角-男", 名字:"测试佣兵", hp_min:30000, hp:30000, 魔法抗性:{巨体:50}, __mercArenaOpponent:true};

        check(Sam4PierceDetonate.canPierceTarget(normalWeak) && !Sam4PierceDetonate.canPierceTarget(normalHigh)
            && !Sam4PierceDetonate.canPierceTarget(normalGiant) && !Sam4PierceDetonate.canPierceTarget(normalJK),
            "normal rule: giant, base HP >=21000 and Armed JK block; below 21000 non-giant pierces");
        check(Sam4PierceDetonate.canPierceTarget(eliteLow) && !Sam4PierceDetonate.canPierceTarget(eliteHigh)
            && Sam4PierceDetonate.canPierceTarget(eliteGiantLow)
            && !Sam4PierceDetonate.canPierceTarget(eliteSniperMaid) && !Sam4PierceDetonate.canPierceTarget(eliteMedicMaid),
            "elite rule: base HP >9100 and special maids block; 9100 and giant low-HP elite pierce");
        check(!Sam4PierceDetonate.canPierceTarget(bossLow), "boss always blocks even with low base HP");
        check(!Sam4PierceDetonate.canPierceTarget(humanBossPig) && !Sam4PierceDetonate.canPierceTarget(humanBossBoy)
            && !Sam4PierceDetonate.canPierceTarget(humanBossKing) && !Sam4PierceDetonate.canPierceTarget(humanBossBlue)
            && !Sam4PierceDetonate.canPierceTarget(humanBossAndy),
            "challenge human bosses (BPK Pig/Boy/King, Blue, Andy) block piercing");
        check(Sam4PierceDetonate.canPierceTarget(humanNormal)
            && Sam4PierceDetonate.canPierceTarget(arenaMerc) && Sam4PierceDetonate.canPierceTarget(arenaMercHigh),
            "ordinary 主角-男 presets and all arena mercenaries pierce");

        var probe:Object = projectile(6, 0, 1);
        check(probe.sam4PierceLimit == 6 && probe.__sam4BasePower == 2800
            && typeof probe.命中前伤害参数函数 == "function", "A-24 installs pre-hit transform and captures base power");
        check(preHitPower(probe, normalWeak) == 4200 && preHitPower(probe, normalHigh) == 2800
            && preHitPower(probe, normalGiant) == 2800 && preHitPower(probe, normalJK) == 2800,
            "normal hit power: 1.5x when pierceable, 1x when blocked");
        check(preHitPower(probe, eliteLow) == 4200 && preHitPower(probe, eliteHigh) == 2800
            && preHitPower(probe, eliteGiantLow) == 4200
            && preHitPower(probe, eliteSniperMaid) == 2800 && preHitPower(probe, eliteMedicMaid) == 2800
            && preHitPower(probe, bossLow) == 2800, "elite/boss hit power follows the same 1.5x/1x rule");
        check(preHitPower(probe, humanBossPig) == 2800 && preHitPower(probe, humanBossBoy) == 2800
            && preHitPower(probe, humanBossKing) == 2800 && preHitPower(probe, humanBossBlue) == 2800
            && preHitPower(probe, humanBossAndy) == 2800 && preHitPower(probe, humanNormal) == 4200,
            "challenge human bosses take 1x, ordinary humanoids take 1.5x");
        check(preHitPower(probe, arenaMerc) == 2800 && preHitPower(probe, arenaMercHigh) == 2800,
            "arena mercenaries pierce but only take 1x power");
        probe.子弹威力 = 4200;
        check(preHitPower(probe, normalWeak) == 4200 && preHitPower(probe, normalHigh) == 2800,
            "pre-hit power always derives from captured base and never compounds");

        var weak:Object = projectile(3, 0, 1);
        weak.hitTarget = pierceTarget("敌人-测试普通", 1000, 0, 0);
        weak.hitTarget.hp = 0;
        check(!weak.击中时触发函数() && weak.vanishCount == 0 && weak.__sam4HitsRemaining == 2,
            "a killed pierceable target continues under the new rule");
        weak.hitTarget = pierceTarget("敌人-测试普通", 1000, 0, 0);
        weak.hitTarget.hp = 1;
        check(!weak.击中时触发函数() && weak.vanishCount == 0 && weak.__sam4HitsRemaining == 1,
            "a surviving pierceable target also continues");
        weak.hitTarget = pierceTarget("敌人-测试精英", 5000, 1, 0);
        check(weak.击中时触发函数() && weak.vanishCount == 1 && weak.label == "消失"
            && weak.击中时触发函数 === false && weak.命中前伤害参数函数 === false,
            "the final pierce detonates once and disables both hooks");
        check(!Sam4PierceDetonate.handleHit(weak) && !Sam4PierceDetonate.handleMapHit(weak)
            && weak.vanishCount == 1, "a unit hit then a map hit cannot detonate twice");

        var blocked:Object = projectile(6, 0, 1);
        blocked.子弹威力 = 4200;
        blocked.hitTarget = normalHigh;
        blocked.hitTarget.hp = 0;
        check(blocked.击中时触发函数() && blocked.vanishCount == 1 && blocked.子弹威力 == 2800,
            "an unpierceable kill stops immediately and restores 1x base power for the XFL blast");
        var giantStop:Object = projectile(6, 0, 1);
        giantStop.hitTarget = normalGiant;
        check(giantStop.击中时触发函数() && giantStop.vanishCount == 1,
            "giant normal enemy stops the bullet even when it survives");

        var mercShot:Object = projectile(2, 0, 1);
        mercShot.hitTarget = {兵种:"主角-男", 名字:"波多尔多", hp_min:200, hp:0, 魔法抗性:{}, __mercArenaOpponent:true};
        check(!mercShot.击中时触发函数() && mercShot.vanishCount == 0 && mercShot.__sam4HitsRemaining == 1,
            "a killed arena mercenary is pierced at 1x and the shot keeps flying");
        mercShot.hitTarget = {兵种:"主角-男", 名字:"六耳", hp_min:200, hp:0, 魔法抗性:{}, __mercArenaOpponent:true};
        check(mercShot.击中时触发函数() && mercShot.vanishCount == 1,
            "the last arena mercenary hit detonates once");
        var humanBossShot:Object = projectile(6, 0, 1);
        humanBossShot.子弹威力 = 4200;
        humanBossShot.hitTarget = {兵种:"主角-男", 名字:"Andy", hp_min:200, hp:0, 魔法抗性:{}};
        check(humanBossShot.击中时触发函数() && humanBossShot.vanishCount == 1 && humanBossShot.子弹威力 == 2800,
            "a challenge human boss stops the shot immediately and restores 1x base power");

        var wall:Object = projectile(0, 0, 3);
        wall.hitTarget = normalWeak;
        wall.hitTarget.hp = 0;
        wall.hitCount = 100;
        check(!wall.击中时触发函数() && wall.vanishCount == 0, "zero is an unlimited unit-hit budget");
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
        unit.dispatcher = new EventDispatcher();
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
        ref.标签名 = "sam4A24Fixture";
        GunLifecycleBinding.begin(ref);
        var fire:Function = unit.长枪射击;
        Sam4PierceDetonate.initDevastator(ref, {pierceLimit:"3"});
        var binding:Object = ref.gunBinding;
        var shot:Object = binding.prepareShot(ref, unit.长枪_引用.枪口位置, unit.man.子弹属性);
        // The fixture supplies creation/ammo as a port; prepare/commit are the
        // real production methods. The cloud suite also drives WeaponFireCore.
        var fired:Boolean = unit.长枪射击(unit.长枪_引用.枪口位置, shot.props);
        if (fired) binding.commitShot(ref, shot);
        check(fired && unit.长枪射击 === fire
            && projectiles[0].pierceLimit == 3 && typeof projectiles[0].击中时触发函数 == "function"
            && typeof projectiles[0].命中前伤害参数函数 == "function"
            && projectiles[0].sam4BasePower == 100,
            "Devastator uses the formal shot binding without replacing the fire function");
        check(unit.man.子弹属性.击中时触发函数 === undefined && unit.长枪_引用.动画._currentframe == 2,
            "Devastator keeps the template clean and kicks on an accepted shot");
        _root.server.gameFrame += 2;
        Sam4PierceDetonate.tickDevastator(ref);
        check(unit.长枪_引用.动画._currentframe == 1, "Devastator returns to idle after two frames");
        Sam4PierceDetonate.disposeDevastator(ref);
        check(unit.长枪射击 === fire && !GunLifecycleBinding.isLive(binding)
            && unit.__gunShotBindings.长枪 === undefined, "Devastator retires its binding without a fire override");

        var defaultUnit:MovieClip = actor(5, 5, "毁灭者穿刺榴弹");
        var defaultRef:Object = reflector(defaultUnit);
        defaultRef.标签名 = "sam4A24DefaultFixture";
        GunLifecycleBinding.begin(defaultRef);
        Sam4PierceDetonate.initDevastator(defaultRef, {});
        check(defaultRef.pierceLimit == 6, "Devastator defaults to six pierces when initParam omits the budget");
        Sam4PierceDetonate.disposeDevastator(defaultRef);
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
        shotFrames = [];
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
        shotFrames = [];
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
        shotFrames = [];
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
        shotFrames = [];
        check(Sam4Xpml21Controller.tryFireSalvo(unit));
        flushSalvo();
        check(projectiles.length == 5, "salvo without targets");
        for (i = 0; i < 5; i++) check(projectiles[i].sam4BoundTarget === null, "unbound straight-flight rocket " + i);
        check(!search.call({shooter:unit._name, targetObject:projectiles[0]}),
            "no-target salvo flies straight even when the shooter has a primary target");
        check(search.call({shooter:unit._name, targetObject:{}}),
            "an ordinary missile still uses the unmodified primary-target path");
    }

    private static function testSalvoClockAndOwnership():Void {
        enemies = [];
        packs = 0;
        var unit:MovieClip = launcher(5, 5, true, true);
        var ref:Object = unit.__sam4Xpml21;
        projectiles = [];
        shotFrames = [];
        var first:Number = _root.server.gameFrame;
        check(Sam4Xpml21Controller.tryFireSalvo(unit) && projectiles.length == 1,
            "first shot is immediate and paid once");
        unit.man.子弹属性.子弹威力 = 999;
        unit.长枪_引用.枪口位置._x = 31;
        stepFrames(3);
        check(projectiles.length == 1, "no early second shot before four effective frames");
        _root.暂停 = true;
        stepFrames(100);
        check(projectiles.length == 1 && _root.server.gameFrame == first + 3,
            "raw pause frames neither emit nor accumulate debt");
        _root.暂停 = false;
        stepFrames(1);
        testBus.publish0("frameUpdate");
        check(projectiles.length == 2 && projectiles[1].shootX == 31 && projectiles[1].子弹威力 == 100,
            "resume emits once, samples current muzzle and retains release template");
        stepFrames(11);
        check(String(shotFrames) == String([first, first + 4, first + 8, first + 11, first + 15]),
            "120 ms quantization is 0,4,8,11,15 and duplicate dispatch is inert");
        check(testWheel.getActiveTaskCount() == 0 && !ref.salvoInProgress && unit.mp == 43,
            "last shot retires its only task without repeating payment");

        unit.长枪.value.shot = 0;
        projectiles = [];
        check(Sam4Xpml21Controller.tryFireSalvo(unit));
        _root.暂停 = true;
        testBus.publish0("SceneChanged");
        check(!ref.salvoInProgress && testWheel.getActiveTaskCount() == 0,
            "scene cancellation is reachable even during pause");
        _root.暂停 = false;
        stepFrames(20);
        check(projectiles.length == 1 && unit.mp == 36 && unit.长枪.value.shot == 5,
            "canceled paid cast does not refund or replay");

        unit.长枪.value.shot = 0;
        Sam4Xpml21Controller.tryFireSalvo(unit);
        unit.dispatcher.publish0("death");
        check(!ref.salvoInProgress && testWheel.getActiveTaskCount() == 0,
            "original death dispatcher retires pending task");
        Sam4Xpml21Controller.dispose(ref);
    }

    /** #541: real native MovieClips, actual wheel; no live game state is touched. */
    private static function testSalvoInstallation():Void {
        enemies = [];
        packs = 0;
        var unit:MovieClip = launcher(5, 5, true, true);
        var ref:Object = unit.__sam4Xpml21;
        projectiles = [];
        check(Sam4Xpml21Controller.tryFireSalvo(unit), "installation fixture starts an accepted cast");
        var oldCast:Object = ref.salvo;
        var oldCancel:Function = oldCast.cancel;
        var oldCleanup:Object = ref.生命周期函数列表[ref.生命周期函数列表.length - 1];
        var count:Number = ref.生命周期函数列表.length;
        Sam4Xpml21Controller.init(ref, {guidedUpgrade:true});
        check(ref.salvo === oldCast && testWheel.getActiveTaskCount() == 1
            && ref.生命周期函数列表.length == count,
            "same binding initialization preserves cast, task and cleanup identity");
        check(!Sam4Xpml21Controller.tryFireSalvo(unit), "duplicate initialization cannot reset the active cast lock");

        ref.标签名 = "sam4XpmlInstallation";
        GunLifecycleBinding.begin(ref);
        // Empty lookup map is also compatible with the offline source port.
        ref.gunBinding.shotBindings = {};
        Sam4Xpml21Controller.init(ref, {guidedUpgrade:true});
        check(testWheel.getActiveTaskCount() == 0 && oldCast.receipt.terminal,
            "replacement installation retires the previous cast before publishing");
        unit.长枪.value.shot = 0;
        check(Sam4Xpml21Controller.tryFireSalvo(unit), "successor installation can start independently");
        var current:Object = ref.salvo;
        oldCleanup.动作(oldCleanup.额外参数);
        oldCancel();
        check(ref.salvo === current && ref.salvoInProgress,
            "old installation cleanup/cancel cannot retire a successor using the same reflector");
        flushSalvo();
        check(projectiles.length == 6 && ref.lastSalvoReceipt.resourceCommitted
            && ref.lastSalvoReceipt.plannedRounds == 5 && ref.lastSalvoReceipt.emittedRounds == 5
            && ref.lastSalvoReceipt.terminal && ref.lastSalvoReceipt.reason == "completed",
            "emission receipt counts successor shots independently from one resource commit");
        Sam4Xpml21Controller.dispose(ref);
        GunLifecycleBinding.retire(ref.gunBinding);
    }

    /** Creation rejection is not a successful emission or a second cost transaction. */
    private static function testSalvoEmissionReceipt():Void {
        enemies = [];
        packs = 0;
        var unit:MovieClip = launcher(5, 5, true, true);
        var ref:Object = unit.__sam4Xpml21;
        var send:Function = _root.子弹区域shoot传递;
        _root.子弹区域shoot传递 = function(prop:Object):Object { return null; };
        check(Sam4Xpml21Controller.tryFireSalvo(unit),
            "atomic skill accepts its already committed resource transaction");
        var receipt:Object = ref.lastSalvoReceipt;
        check(receipt.resourceCommitted && receipt.plannedRounds == 5 && receipt.emittedRounds == 0
            && receipt.terminal && receipt.reason == "emission_rejected",
            "null factory result records zero emitted rounds separately from payment");
        check(unit.mp == 43 && unit.长枪.value.shot == 5 && testWheel.getActiveTaskCount() == 0,
            "first-shot failure clears pending work without refund or repeated payment");
        _root.子弹区域shoot传递 = send;
        Sam4Xpml21Controller.dispose(ref);

        unit = launcher(5, 5, true, true);
        ref = unit.__sam4Xpml21;
        _root.子弹区域shoot传递 = function(prop:Object, shotReceipt:Object):Object {
            send(prop, shotReceipt);
            throw "after actual creation";
            return null; // CS6 requires an explicit return even in a throwing stub.
        };
        check(Sam4Xpml21Controller.tryFireSalvo(unit), "post-create fault retains paid transaction");
        check(ref.lastSalvoReceipt.emittedRounds == 1 && ref.lastSalvoReceipt.reason == "exception"
            && testWheel.getActiveTaskCount() == 0,
            "factory receipt counts creation before later presentation failure exactly once");
        _root.子弹区域shoot传递 = send;
        Sam4Xpml21Controller.dispose(ref);
    }

    /** Native same-path replacement is intentionally exercised on an isolated MovieClip. */
    private static function testSalvoActorReplacement():Void {
        enemies = [];
        packs = 1;
        var unit:MovieClip = launcher(5, 1, true, true);
        var ref:Object = unit.__sam4Xpml21;
        var name:String = unit._name;
        var submit:Function = ItemUtil.singleSubmit;
        ItemUtil.singleSubmit = function(ammo:String, amount:Number, context:Object):Boolean {
            Sam4WeaponsTest.packs--;
            unit.removeMovieClip();
            var next:MovieClip = _root.gameworld.createEmptyMovieClip(name, _root.gameworld.getNextHighestDepth());
            next.version = 88;
            next.dispatcher = new EventDispatcher();
            next.mp = 91;
            next.hp = 100;
            return true;
        };
        check(Sam4Xpml21Controller.tryFireSalvo(unit), "old inventory transaction is accepted once");
        check(_root.gameworld[name].mp == 91 && ref.lastSalvoReceipt.resourceCommitted
            && !ref.lastSalvoReceipt.mpCommitted && ref.lastSalvoReceipt.actorRetiredAfterResource,
            "old stack cannot debit a same-path successor's MP");
        check(ref.lastSalvoReceipt.emittedRounds == 0 && testWheel.getActiveTaskCount() == 0,
            "replaced actor emits no pending attack");
        ItemUtil.singleSubmit = submit;
        Sam4Xpml21Controller.dispose(ref);
    }

    /** R7: native MC + real input/XPML/CD source; timer delivery is an explicit test queue. */
    private static function testAcceptedCooldownBoundary():Void {
        var fullPlayer:Boolean = suppliedPlayerRelease != null;
        trace("[R7_NATIVE_ACCEPTANCE] scope=" + (fullPlayer
            ? "actual player release -> XPML -> input -> shared CD"
            : "XPML -> input -> shared CD; argument bridge only; player notification wrapper NOT_RUN"));
        // Preserve the live authority objects, renderer bindings and scheduler.
        // All test generations use detached maps and a synthetic actor/world.
        var cooldownType:Object = ManualCooldownService;
        var savedStates:Object = cooldownType.states;
        var savedRenderers:Object = cooldownType.renderers;
        var savedScheduler:Function = cooldownType.schedulerForTests;
        var savedGeneration:Number = cooldownType.nextGeneration;
        var savedHudRevision:Number = cooldownType.hudRevision;
        var oldFindHero:Function = TargetCacheManager.findHero;
        var oldTotal:Function = ItemUtil.getTotal;
        var oldSubmit:Function = ItemUtil.singleSubmit;
        var phases:Array = ["normal", "pose", "refresh", "stock", "effect", "projection-start", "projection-advance", "reject", "unknown"];
        if (fullPlayer) { phases.push("notification"); phases.push("unknown-atomic"); }
        try {
            TargetCacheManager.findHero = function():MovieClip { return _root.gameworld[_root.控制目标]; };
            for (var i:Number = 0; i < phases.length; i++) {
                var phase:String = phases[i];
                var unknown:Boolean = phase == "unknown" || phase == "unknown-atomic";
                var fault:String = "R7_NATIVE_" + phase;
                var tasks:Array = [];
                ManualCooldownService.resetForTests();
                ManualCooldownService.setSchedulerForTests(function(callback:Function):Void { tasks.push(callback); });
                enemies = [];
                packs = unknown ? 1 : 0;
                var unit:MovieClip = launcher(5, unknown ? 1 : 5, true, true);
                var ref:Object = unit.__sam4Xpml21;
                projectiles = [];
                shotFrames = [];
                unit.主动战技.长枪.消耗mp = 0;
                unit.主动战技.长枪.消耗hp = 0;
                unit.主动战技.长枪.消耗sp = 0;
                unit.主动战技.长枪.冷却时间 = 3000;
                unit.__cf7InputIdentity = {};
                unit.__attackModeSwitchSerial = 0;
                unit.手枪 = {};
                unit.手枪2 = {};
                unit.释放主动战技 = fullPlayer ? suppliedPlayerRelease : function():Boolean {
                    var action:Object = this.主动战技.长枪.战技函数;
                    return action.释放许可判定(this) && action.释放(this);
                };
                var notifications:Number = 0;
                var finished:Number = 0;
                var activated:Number = 0;
                var injected:Boolean = false;
                var escaped:Boolean = false;
                var advanceFaults:Number = 0;
                unit.dispatcher.subscribe("WeaponSkill", function():Void {
                    notifications++;
                    if (phase == "notification") { injected = true; throw fault; }
                });
                unit.man.使用弹匣名称 = "火箭弹弹药";
                unit.man.刷新弹匣数显示 = function():Void {
                    if (phase == "refresh") { injected = true; throw fault; }
                };
                ItemUtil.getTotal = function(name:String):Number {
                    if (phase == "stock") { injected = true; throw fault; }
                    return 0;
                };
                ItemUtil.singleSubmit = oldSubmit;
                if (unknown) ItemUtil.singleSubmit = function(name:String, amount:Number, context:Object):Boolean {
                    Sam4WeaponsTest.packs--;
                    if (phase == "unknown-atomic") unit.主动战技.长枪.战技函数.原子释放 = false;
                    injected = true;
                    throw fault;
                    return false; // Unreachable. The injected exception is the observation.
                };
                if (phase == "pose") unit.长枪_引用.动画.gotoAndStop = function(frame:Number):Void {
                    injected = true;
                    throw fault;
                };
                unit.主动战技.长枪.战技函数.冷却效果 = function():Object {
                    if (phase == "effect") { injected = true; throw fault; }
                    return {activate:function():Void { activated++; }, finish:function():Void { finished++; }};
                };
                if (phase == "reject") unit.enableShoot = false;
                ManualCooldownService.bindRenderer(ManualCooldownService.WEAPON_SKILL_KEY, {
                    应用冷却投影:function(ready:Boolean, total:Number, current:Number):Void {
                        if (!ready && !injected && ((phase == "projection-start" && current == 0)
                                || (phase == "projection-advance" && current == 1))) {
                            injected = true;
                            throw fault;
                        }
                    }
                });
                var result:Object;
                try { result = WeaponSkillInputService.updateUnit(unit, true, true, null, _root.帧计时器.当前帧数); }
                catch (unexpected) { escaped = true; }
                var accepted:Boolean = phase != "reject" && !unknown;
                var before:Object = ManualCooldownService.getSnapshot(ManualCooldownService.WEAPON_SKILL_KEY);
                check(!escaped && result.released == accepted && before.ready == !accepted
                    && tasks.length == (accepted ? 1 : 0), "R7 " + phase + " actual acceptance/shared-CD state");
                flushSalvo();
                check(projectiles.length == (accepted ? 5 : 0) && unit.mp == 50
                    && unit.长枪.value.shot == (unknown ? 4 : (accepted ? 5 : 0)),
                    "R7 " + phase + " resource and emitted counts");
                check(notifications == (fullPlayer && accepted ? 1 : 0), "R7 " + phase + " notification attempts match declared native scope");
                var ticks:Number = 0;
                while (tasks.length > 0 && ticks < 200) {
                    var callback:Function = tasks[0];
                    tasks.shift();
                    ticks++;
                    try { callback(); }
                    catch (advanceError) {
                        advanceFaults++;
                        check(false, "R7 unexpected advance exception " + advanceError);
                    }
                }
                check(ManualCooldownService.isReady(ManualCooldownService.WEAPON_SKILL_KEY)
                    && tasks.length == 0 && ticks == (accepted ? Math.ceil(3000 / ManualCooldownService.FRAME_MS) : 0)
                    && advanceFaults == 0,
                    "R7 " + phase + " actual advance reaches ready despite optional projection fault");
                check(activated == (accepted && phase != "effect" ? 1 : 0) && finished == activated
                    && (phase == "normal" || phase == "reject" || injected),
                    "R7 " + phase + " injection reached and effect completion runs once");
                if (unknown) check(ref.lastSalvoReceipt.resourceOutcome == "unknown"
                    && !ref.lastSalvoReceipt.resourceCommitted && packs == 0,
                    "R7 unknown write-then-throw is not refunded or fabricated accepted");
                Sam4Xpml21Controller.dispose(ref);
            }
        } finally {
            cooldownType.states = savedStates;
            cooldownType.renderers = savedRenderers;
            cooldownType.schedulerForTests = savedScheduler;
            cooldownType.nextGeneration = savedGeneration;
            cooldownType.hudRevision = savedHudRevision;
            TargetCacheManager.findHero = oldFindHero;
            ItemUtil.getTotal = oldTotal;
            ItemUtil.singleSubmit = oldSubmit;
        }
    }

    /** Actual isolated wheel delivery; catch surrounds a whole tick, never each callback. */
    private static function testSharedCooldownWheelBoundary():Void {
        trace("[R7_NATIVE_WHEEL] scope=real CooldownWheel.tick/tickAt + ManualCooldown; manually driven, not wall-clock timing");
        var cooldownType:Object = ManualCooldownService;
        var savedStates:Object = cooldownType.states;
        var savedRenderers:Object = cooldownType.renderers;
        var savedScheduler:Function = cooldownType.schedulerForTests;
        var savedGeneration:Number = cooldownType.nextGeneration;
        var savedHudRevision:Number = cooldownType.hudRevision;
        var timer:Object = _root.帧计时器;
        var savedWheel:Object = timer.cooldownWheel;
        var savedAdd:Function = timer.添加冷却任务;
        var key:String = ManualCooldownService.WEAPON_SKILL_KEY;
        var phases:Array = ["projection", "fallback", "complete", "onEnd", "rebind", "noRenderer"];
        try {
            timer.添加冷却任务 = function(delay:Number, callback:Function):Void { this.cooldownWheel.add(delay, callback); };
            for (var driver:Number = 0; driver < 2; driver++) {
                for (var i:Number = 0; i < phases.length; i++) {
                    var phase:String = phases[i];
                    var fault:String = "R7_NATIVE_SHARED_WHEEL_" + phase;
                    var wheel:CooldownWheel = CooldownWheel.createDriven();
                    var wheelFields:Object = wheel;
                    timer.cooldownWheel = wheel;
                    ManualCooldownService.resetForTests();
                    var sentinels:Number = 0;
                    var finished:Number = 0;
                    var errors:Number = 0;
                    var injected:Boolean = false;
                    var armed:Boolean = false;
                    var replacementCalls:Number = 0;
                    var replacement:Object = {应用冷却投影:function():Void { replacementCalls++; }};
                    var renderer:Object = {};
                    var project:Function = function():Void {
                        if (!armed || injected || phase == "onEnd" || phase == "noRenderer") return;
                        var wanted:Boolean = phase == "complete" ? renderer.冷却
                            : !renderer.冷却 && renderer.当前进度 == 1;
                        if (!wanted) return;
                        injected = true;
                        if (phase == "rebind") ManualCooldownService.bindRenderer(key, replacement);
                        throw fault;
                    };
                    if (phase == "fallback") renderer.动画 = {gotoAndStop:project};
                    else renderer.应用冷却投影 = project;
                    if (phase != "noRenderer") ManualCooldownService.bindRenderer(key, renderer);
                    // Peers are inserted first. The real LIFO wheel invokes the
                    // Manual callback before each sentinel in the same slot.
                    wheel.add(1, function():Void { sentinels++; });
                    wheel.add(2, function():Void { sentinels++; });
                    armed = true;
                    check(ManualCooldownService.startWithCompletion(key, 66, function():Void {
                        finished++;
                        if (phase == "onEnd") { injected = true; throw fault; }
                    }), "R7 wheel " + phase + " starts once");
                    for (var frame:Number = 0; frame < 129; frame++) {
                        try {
                            if (driver == 0) wheel.tick();
                            else wheel.tickAt(frame);
                        } catch (wheelError) { errors++; }
                        if (frame < 2) check(sentinels == frame + 1
                            && wheelFields.slots[frame].length == 0,
                            "R7 wheel " + phase + " same-slot peer executes and slot clears at " + frame);
                    }
                    check(errors == 0 && sentinels == 2 && finished == 1
                        && ManualCooldownService.isReady(key) && (phase == "noRenderer" || injected),
                        "R7 wheel " + phase + " no shared starvation, replay or failed completion retry through wrap");
                    check(phase == "noRenderer" ? cooldownType.renderers[key] == undefined
                        : cooldownType.renderers[key] === (phase == "rebind" ? replacement : renderer),
                        "R7 wheel " + phase + " binding ownership unchanged by old failure");
                    if (phase == "rebind") check(replacementCalls >= 2,
                        "R7 wheel reentrant replacement receives subsequent projection");
                    wheel.reset();
                }
            }
        } finally {
            cooldownType.states = savedStates;
            cooldownType.renderers = savedRenderers;
            cooldownType.schedulerForTests = savedScheduler;
            cooldownType.nextGeneration = savedGeneration;
            cooldownType.hudRevision = savedHudRevision;
            timer.cooldownWheel = savedWheel;
            timer.添加冷却任务 = savedAdd;
        }
    }

}
