import org.flashNight.arki.bullet.BulletComponent.Utils.ShootingAngleCalculator;
import org.flashNight.arki.item.*;
import org.flashNight.arki.unit.Action.Shoot.*;
import org.flashNight.arki.unit.UnitComponent.Deinitializer.StaticDeinitializer;
import org.flashNight.arki.unit.UnitComponent.Initializer.DressupInitializer;
import org.flashNight.arki.unit.UnitComponent.Initializer.EventComponent.FireEventComponent;
import org.flashNight.gesh.xml.LoadXml.*;
import org.flashNight.neur.Event.EventDispatcher;
import org.flashNight.neur.Event.EventBus;
import org.flashNight.neur.ScheduleTimer.EnhancedCooldownWheel;

class org.flashNight.arki.unit.Action.Shoot.EnemyDualGunServiceTest {
    private static var passed:Number;
    private static var failed:Number;
    private static var inventoryCalls:Number;
    private static var world:MovieClip;
    private static var victim:MovieClip;
    private static var units:Array;
    private static var assetLibrary:MovieClip;
    private static var assetDriver:MovieClip;
    private static var assetVictim:MovieClip;
    private static var assetCases:Array;
    private static var assetSaved:Object;
    private static var assetTicks:Number;
    private static var assetFinished:Boolean;
    private static var assetEffects:Number;
    private static var assetLoader:MovieClipLoader;
    private static var assetListener:Object;
    private static var boundaryQueue:Array;
    private static var boundaryCase:Object;

    public static function runAllTests():Void {
        passed = failed = inventoryCalls = 0;
        EquipmentConfigLoader.getInstance().loadEquipmentConfig(loadItems, failLoad);
    }

    private static function loadItems(data:Object):Void {
        EquipmentUtil.loadEquipmentConfig(data);
        ItemDataLoader.getInstance().loadItemData(runWithItems, failLoad);
    }

    private static function failLoad():Void {
        check(false, "现役装备配置或物品 XML 加载失败");
        finish();
    }

    private static function finish():Void {
        trace("--- EnemyDualGunServiceTest: " + passed + "/" + (passed + failed) + " passed, " + failed + " failed ---");
        _root.enemyDualGunTestsComplete();
    }

    private static function check(ok:Boolean, label:String):Void {
        if (ok) passed++;
        else {
            failed++;
            trace("[FAIL] EnemyDualGunServiceTest " + label);
        }
    }

    private static function runWithItems(items:Object):Void {
        var previous:Object = {
            pause:_root.暂停, world:_root.gameworld, control:_root.控制目标, clock:_root.帧计时器, server:_root.server,
            hud:_root.玩家信息界面, sink:_root.子弹区域shoot传递, input:_root.GameInput,
            stock:ItemUtil.getTotal, contain:ItemUtil.singleContain, submit:ItemUtil.singleSubmit
        };
        units = [];
        try {
            ItemUtil.loadItemData(items);
            installFixture();
            testLoadout();
            testPool();
            testCadence("MP510", "MP510");
            testCadence("MP510", "ZUX197");
            testCadence("M4A1", "MK48");
            testCadence("M249", "MP5A3");
            testFractionalCadence();
            testReload();
            testExitAndPause();
            testClockAndGuards();
            testBelt("长枪", "M249", null);
            testBelt("双枪", "M249", "M249");
            testBelt("双枪", "M249", "PKM机枪");
            testLegacyLongGun();
            testMixedLifecycle("手枪");
            testMixedLifecycle("手枪2");
            testSameNameLifecycle();
            testDualP90Lifecycle();
            testLiveLoadoutSwap();
            testXm214Lifecycle();
            testSix12MuzzleReceipt();
            check(inventoryCalls == 0, "AI 初始化、开火与换弹不读取或扣除玩家库存");
            var hud:Object = _root.玩家信息界面.玩家必要信息界面;
            check(hud.子弹数 == 11 && hud.子弹数_2 == 22 && hud.弹夹数 == 33 && hud.弹夹数_2 == 44,
                "AI 开火和换弹不改玩家 HUD");
        } catch (error) {
            check(false, "fixture 异常 " + error);
        } finally {
            for (var i:Number = 0; i < units.length; i++) {
                if (units[i]._parent != undefined) dispose(units[i]);
            }
            if (world != null) world.removeMovieClip();
            _root.暂停 = previous.pause;
            _root.gameworld = previous.world;
            _root.控制目标 = previous.control;
            _root.帧计时器 = previous.clock;
            _root.server = previous.server;
            _root.玩家信息界面 = previous.hud;
            _root.子弹区域shoot传递 = previous.sink;
            _root.GameInput = previous.input;
            ItemUtil.getTotal = previous.stock;
            ItemUtil.singleContain = previous.contain;
            ItemUtil.singleSubmit = previous.submit;
        }
        runRealAssetSuite();
    }

    private static function installFixture():Void {
        world = _root.createEmptyMovieClip("__enemyDualGunTestWorld", _root.getNextHighestDepth());
        _root.gameworld = world;
        var hero:MovieClip = world.createEmptyMovieClip("dualTestHero", world.getNextHighestDepth());
        _root.控制目标 = hero._name;
        victim = world.createEmptyMovieClip("dualTestVictim", world.getNextHighestDepth());
        resetVictim();
        _root.暂停 = false;
        _root.GameInput = {pressSerial:0};
        _root.server = {gameFrame:0, gameFrameAdvanced:false};
        _root.玩家信息界面 = {玩家必要信息界面:{子弹数:11, 子弹数_2:22, 弹夹数:33, 弹夹数_2:44}};
        _root.帧计时器 = {
            当前帧数:0, taskManager:{addLifecycleTask:addLifecycleTask},
            移除生命周期任务:removeLifecycleTask
        };
        _root.主角函数.装载主动战技 = noOp;
        _root.主角函数.装载副武器控制槽 = noOp;
        _root.主角函数.获取装备主动战技种类 = function():String { return ""; };
        _root.子弹区域shoot传递 = recordShot;
        ItemUtil.getTotal = function():Number { EnemyDualGunServiceTest.inventoryCalls++; return 9; };
        ItemUtil.singleContain = function():Object { EnemyDualGunServiceTest.inventoryCalls++; return {}; };
        ItemUtil.singleSubmit = function():Boolean { EnemyDualGunServiceTest.inventoryCalls++; return true; };
    }

    private static function noOp():Void {}

    private static function resetVictim():Void {
        victim.hp = 100;
        victim._x = 200;
        victim.Z轴坐标 = 0;
    }

    private static function addLifecycleTask(unit:Object, label:String, callback:Function,
                                             delay:Number, args:Array):Number {
        return unit.testLifecycleTasks.push({label:label, callback:callback, args:args});
    }

    private static function removeLifecycleTask(unit:Object, label:String, expectedParameters:Array):Void {
        var tasks:Array = unit.testLifecycleTasks;
        for (var i:Number = tasks.length - 1; i >= 0; i--) {
            if (tasks[i].label == label && (expectedParameters == null || tasks[i].args === expectedParameters)) {
                tasks.splice(i, 1);
            }
        }
    }

    private static function testLoadout():Void {
        var enemies:Object = _root.敌人函数;
        var pool:Array = enemies.重装拾荒者随机兵器表;
        var randomPair:Object = {};
        enemies.获取拾荒者随机装扮(randomPair, "重装拾荒者");
        check(pool.indexOf(randomPair.手枪) >= 0 && pool.indexOf(randomPair.手枪2) >= 0
            && randomPair.性别 != undefined && randomPair.发型 != undefined,
            "双空从 36 把池生成双枪和缺失外观");

        var custom:Function = function():Void {};
        var fixed:Object = {
            手枪:"M4A1", 手枪2:"MK48", 性别:"女", 发型:"显式发型", 装载主动战技:custom,
            完成生命周期函数装载:custom, 装备能力:{复合枪械:true, 自动抡枪:true}
        };
        enemies.获取拾荒者随机装扮(fixed, "重装拾荒者");
        check(fixed.手枪 == "M4A1" && fixed.手枪2 == "MK48" && fixed.性别 == "女" && fixed.发型 == "显式发型",
            "双侧显式配枪、性别与发型原样保留");
        check(fixed.enableShoot === true && fixed.hasDressup === true
            && fixed.装备能力.复合枪械 === false && fixed.装备能力.自动抡枪 === false,
            "启用换装射击并关闭两种扩展能力");
        var shared:Object = _root.主角函数;
        check(fixed.装载主动战技 === custom && fixed.完成生命周期函数装载 === custom
            && fixed.装载副武器控制槽 === shared.装载副武器控制槽
            && fixed.装载生命周期函数 === shared.装载生命周期函数
            && randomPair.装载主动战技 === shared.装载主动战技
            && randomPair.完成生命周期函数装载 === shared.完成生命周期函数装载,
            "四个入口逐项补缺且保留自定义实现");

        enemies.重装拾荒者随机兵器表 = ["池武器"];
        try {
            var mainSame:Boolean = false;
            var mainPool:Boolean = false;
            var subSame:Boolean = false;
            var subPool:Boolean = false;
            var fixedKept:Boolean = true;
            for (var i:Number = 0; i < 64; i++) {
                var mainOnly:Object = {手枪:"主手显式", 性别:"女", 发型:"显式发型"};
                var subOnly:Object = {手枪2:"副手显式", 性别:"男", 发型:"显式发型"};
                enemies.获取拾荒者随机装扮(mainOnly, "重装拾荒者");
                enemies.获取拾荒者随机装扮(subOnly, "重装拾荒者");
                fixedKept = fixedKept && mainOnly.手枪 == "主手显式" && subOnly.手枪2 == "副手显式";
                mainSame = mainSame || mainOnly.手枪2 == "主手显式";
                mainPool = mainPool || mainOnly.手枪2 == "池武器";
                subSame = subSame || subOnly.手枪 == "副手显式";
                subPool = subPool || subOnly.手枪 == "池武器";
            }
            check(fixedKept && mainSame && mainPool && subSame && subPool, "单侧配枪保留且另一侧能走同型和随机分支");
        } finally {
            enemies.重装拾荒者随机兵器表 = pool;
        }
    }

    private static function newUnit(mode:String, main:String, sub:String):MovieClip {
        var unit:MovieClip = world.createEmptyMovieClip("dualTestUnit" + units.length, world.getNextHighestDepth());
        units.push(unit);
        unit.hp = 100;
        unit.mp = 0;
        unit.hp基本满血值 = 100;
        unit.mp基本满血值 = 0;
        unit.等级 = 1;
        unit.基本空手攻击力 = 10;
        unit.基本防御力 = 10;
        unit.基础命中率 = 10;
        unit.基础躲闪率 = 10;
        unit.基础韧性系数 = 1;
        unit.体重 = 80;
        unit.是否为敌人 = true;
        unit.被动技能 = {};
        unit.主动战技 = {};
        unit.攻击模式 = mode;
        unit.状态 = mode + "攻击";
        unit.方向 = "右";
        unit.攻击目标 = victim._name;
        unit.Z轴坐标 = 0;
        unit.y轴攻击范围 = 32;
        unit.testCompletions = 0;
        unit.testShots = [];
        unit.testLifecycleTasks = [];
        unit.动画完毕 = function():Void {
            this.testCompletions++;
            this.状态 = this.攻击模式 + "站立";
        };
        unit.dispatcher = new EventDispatcher();
        EnemyDualGunService.prepareUnit(unit);
        FireEventComponent.initialize(unit);
        if (mode == "双枪") {
            unit.手枪 = main;
            unit.手枪2 = sub;
            loadSlot(unit, "手枪");
            loadSlot(unit, "手枪2");
        } else {
            unit.长枪 = main;
            loadSlot(unit, "长枪");
        }
        var dressup:Object = org.flashNight.arki.unit.UnitComponent.Initializer.DressupInitializer;
        dressup.initializeEquipmentProperties(unit);
        DressupInitializer.validateAttackMode(unit);
        var man:MovieClip = unit.createEmptyMovieClip("man", unit.getNextHighestDepth());
        man.createEmptyMovieClip("射击许可标签", man.getNextHighestDepth());
        muzzle(man, "枪", 12);
        muzzle(man, "枪2", 47);
        man.prepareStandardShotPose = function(label:String):Void { this.testPose = label; };
        var timeline:Object = man;
        timeline.gotoAndPlay = function(label:String):Void { this.testJump = label; };
        return unit;
    }

    private static function loadSlot(unit:MovieClip, slot:String):Void {
        DressupInitializer.loadEquipmentData(unit, slot, DressupInitializer.loadEquipment, 1);
    }

    private static function muzzle(man:MovieClip, lane:String, position:Number):Void {
        var mount:MovieClip = man.createEmptyMovieClip(lane, man.getNextHighestDepth());
        var gun:MovieClip = mount.createEmptyMovieClip("枪", mount.getNextHighestDepth());
        var skin:MovieClip = gun.createEmptyMovieClip("装扮", gun.getNextHighestDepth());
        var tip:MovieClip = skin.createEmptyMovieClip("枪口位置", skin.getNextHighestDepth());
        tip._x = position;
    }

    private static function dispose(unit:MovieClip):Void {
        EnemyDualGunService.stopForUnit(unit);
        ShootCore.cleanup(unit, false);
        DressupInitializer.teardownLifeCycles(unit);
        if (!unit._deInitialized) unit.dispatcher.destroy();
        unit.removeMovieClip();
    }

    private static function testPool():Void {
        var pool:Array = _root.敌人函数.重装拾荒者随机兵器表;
        check(pool.length == 36, "生产池 36 把");
        var visited:Object = {};
        for (var i:Number = 0; i < pool.length; i++) {
            var name:String = pool[i];
            var unit:MovieClip = newUnit("双枪", name, name);
            ShootInitCore.initDualGun(unit.man, unit);
            check(!visited[name] && unit.攻击模式 == "双枪"
                && unit.手枪.name == name && unit.手枪2.name == name
                && unit.手枪数据.use == "长枪" && unit.手枪2数据.use == "长枪"
                && unit.手枪 !== unit.手枪2 && unit.手枪.value !== unit.手枪2.value
                && validSlot(unit, "手枪", unit.man.子弹属性) && validSlot(unit, "手枪2", unit.man.子弹属性2),
                name + " 双槽装配、数值与值实例");
            visited[name] = true;
            dispose(unit);
        }
    }

    private static function validSlot(unit:Object, slot:String, bullet:Object):Boolean {
        var stats:Object = unit[slot + "属性"];
        return isFinite(stats.power) && stats.power > 0 && isFinite(stats.interval) && stats.interval > 0
            && isFinite(unit[slot + "弹匣容量"]) && unit[slot + "弹匣容量"] > 0
            && isFinite(bullet.命中率) && bullet.命中率 > 0
            && isFinite(bullet.ammoCost) && bullet.ammoCost > 0
            && stats.power == unit[slot + "数据"].data.power + unit.装备枪械威力加成
            && bullet.子弹威力 == stats.power;
    }

    private static function recordShot(props:Object, receipt:Object):Void {
        var unit:Object = _root.gameworld[props.发射者];
        if (receipt != null) {
            if (unit.testRejectProjectile === true) return;
            receipt.rounds = props.霰弹值;
        }
        var slot:String = unit.攻击模式 == "长枪" ? "长枪" : (props === unit.man.子弹属性2 ? "手枪2" : "手枪");
        var target:Object = _root.gameworld[unit.攻击目标];
        var angle:Number = ShootingAngleCalculator.calculate({角度偏移:props.角度偏移,
            子弹速度:props.子弹速度, fixedRotation:props.fixedRotation}, unit);
        unit.testShots.push({slot:slot, frame:_root.server.gameFrame,
            interval:props.发射间隔毫秒, plannedFrames:props.发射计划帧数, x:props.shootX, ammoCost:props.ammoCost,
            z:props.shootZ, shot:unit[slot].value.shot, angle:angle,
            split:props.霰弹值, targetDx:target._x - unit._x});
    }

    private static function startedByTimeline(unit:MovieClip, frames:Number):Void {
        unit.man.testEnemyShoot = _root.敌人函数.初始化并开始射击;
        unit.man.testEnemyShoot(frames);
    }

    private static function tick(unit:MovieClip, count:Number):Void {
        for (var i:Number = 0; i < count; i++) {
            advanceClock();
            var clock:Object = unit.__enemyDualGunSession.clock;
            if (typeof clock.onEnterFrame == "function") clock.onEnterFrame();
            if (_root.暂停 !== true) EnhancedCooldownWheel.I().tick();
        }
    }

    private static function advanceClock():Void {
        _root.帧计时器.当前帧数++;
        _root.server.gameFrameAdvanced = _root.暂停 !== true;
        if (_root.server.gameFrameAdvanced) _root.server.gameFrame++;
        EventBus.getInstance().publish("frameUpdate", _root.帧计时器.当前帧数);
    }

    private static function cadenceFrames(interval:Number):Number {
        return Math.max(1, Math.ceil(interval / EnhancedCooldownWheel.I().每帧毫秒));
    }

    private static function testCadence(main:String, sub:String):Void {
        var unit:MovieClip = newUnit("双枪", main, sub);
        var left:Number = cadenceFrames(unit.手枪属性.interval);
        var right:Number = cadenceFrames(unit.手枪2属性.interval);
        var frames:Number = Math.max(left, right);
        startedByTimeline(unit, frames + 2);
        tick(unit, frames);
        check(unit.动作A && unit.动作B && unit.man.主手剩余弹匣数 == 1 && unit.man.副手剩余弹匣数 == 1
            && laneMatches(unit, "手枪", 12) && laneMatches(unit, "手枪2", 47),
            main + " + " + sub + " 各自枪口、实际提交与独立间隔");
        if (sub == "MP5A3") {
            check(unit.man.子弹属性2.ammoCost > 1
                && unit.手枪2.value.shot == Math.floor(frames / right) + 1,
                "MP5A3 纵向联弹每批次消耗一次射击计数");
        }
        dispose(unit);
    }

    private static function laneMatches(unit:Object, slot:String, muzzleX:Number):Boolean {
        var prev:Object = null;
        var firstFrame:Number = -1;
        var count:Number = 0;
        var idealFrames:Number = Math.max(1, unit[slot + "属性"].interval / EnhancedCooldownWheel.I().每帧毫秒);
        var shots:Array = unit.testShots;
        for (var i:Number = 0; i < shots.length; i++) {
            var shot:Object = shots[i];
            if (shot.slot != slot) continue;
            if (firstFrame < 0) firstFrame = shot.frame;
            var expectedFrame:Number = firstFrame + Math.ceil(count * idealFrames);
            count++;
            if (shot.x != muzzleX || shot.z != unit.Z轴坐标 || shot.interval != unit[slot + "属性"].interval
                    || shot.shot != count || shot.frame != expectedFrame
                    || (prev != null && (shot.frame <= prev.frame || shot.frame - prev.frame != prev.plannedFrames))) return false;
            prev = shot;
        }
        return count >= 2 && unit[slot].value.shot == count;
    }

    private static function testFractionalCadence():Void {
        // 采用实装 75ms/80ms 大容量弹匣，覆盖完整 120 帧窗口。
        var unit:MovieClip = newUnit("双枪", "PKM机枪", "M249");
        startedByTimeline(unit, 122);
        var session:Object = unit.__enemyDualGunSession;
        var before:Number = unit.testShots.length;
        session.clock.onEnterFrame();
        check(unit.testShots.length == before, "同游戏帧重复AI心跳不重复提交");
        tick(unit, 120);
        check(laneMatches(unit, "手枪", 12) && laneMatches(unit, "手枪2", 47),
            "75ms与80ms双通道120帧遵守各自全局Never-Early期限及计划帧戳");
        check(session.main.interval == 75 && session.sub.interval == 80
            && unit.手枪.value.shot == 54 && unit.手枪2.value.shot == 51,
            "75ms与80ms有限120帧窗口精确提交54及51发");
        check(session.main.due == undefined && session.main.cadence == undefined
            && session.sub.due == undefined && session.sub.cadence == undefined,
            "AI会话不再保存第二份周期期限");
        var mainCadence:Object = ShootCore.getCadence(unit, ShootCore.primaryParams);
        var due:Number = mainCadence.due;
        var manualDue:Number = mainCadence.manualDue;
        before = unit.testShots.length;
        EnemyDualGunService.stopForUnit(unit);
        check(ShootCore.getCadence(unit, ShootCore.primaryParams) === mainCadence
            && mainCadence.due == due && mainCadence.manualDue == manualDue
            && ShootCore.isRateLimited(unit, "keepshooting", false),
            "退休AI窗口保留同一通道尚未结束的连续与独立点射预算");
        EnemyDualGunService.initAndStartDualShoot(unit.man, unit, 10);
        check(unit.testShots.length == before, "同帧重建AI窗口不逃逸正冷却预算");
        dispose(unit);
    }

    private static function testReload():Void {
        var unit:MovieClip = newUnit("双枪", "MP510", "ZUX197");
        var man:MovieClip = unit.man;
        unit.手枪.value.shot = unit.手枪弹匣容量 - 3;
        unit.手枪2.value.shot = unit.手枪2弹匣容量 - 1;
        var wait:Number = cadenceFrames(unit.手枪属性.interval);
        EnemyDualGunService.initAndStartDualShoot(man, unit, wait * 3 + 2);
        check(unit.动作A && !unit.动作B && !man.换弹标签, "短弹容副手先空，只释放副手");
        tick(unit, wait);
        check(unit.手枪.value.shot == unit.手枪弹匣容量 - 1 && !man.换弹标签, "主手在副手打空后继续提交");
        tick(unit, wait);
        check(man.换弹标签 && man.dualReloadStartHand == "主手" && man.testJump == "主手换弹匣"
            && !unit.动作A && !unit.动作B, "双空停火进入主手换弹段");

        // 模拟作者时间轴的提交与结束帧，使用实际 ReloadManager 回调。
        victim.hp = 0;
        tick(unit, 18);
        check(man.换弹标签 && unit.testCompletions == 0 && unit.testShots.length == 4, "换弹阶段保留动画所有权");
        ReloadManager.initDualGunReloadBurden(man, 16, 26, 18, 27, []);
        man.主手换弹匣();
        ReloadManager.initDualGunReloadBurden(man, 28, 36, 30, 37, []);
        check(man.dualReloadWeaponType == "手枪2" && !man.perRoundReload, "ZUX197 空仓绕过逐发门禁");
        man.副手换弹匣();
        var tube:Object = unit.手枪2.value;
        check(unit.手枪2属性.reloadType == "tube" && unit.手枪2属性.overload.chamber == 1
            && unit.手枪.value.shot == 0 && tube.shot == 0
            && tube.ammoState.capacity == unit.手枪2弹匣容量 && WeaponAmmoRuntime.extras(tube.ammoState) == 0
            && WeaponAmmoRuntime.normal(tube, unit.手枪2弹匣容量) == unit.手枪2弹匣容量,
            "主手和 ZUX197 恢复完整普通仓且弹药状态一致");
        man.结束换弹();
        tick(unit, 1);
        check(clean(unit) && unit.testCompletions == 0 && man.testJump == "主手换弹匣",
            "第 43 帧结束换弹清理会话且保留第 48 帧退场");
        unit.动画完毕();
        check(unit.状态 == "双枪站立" && unit.testCompletions == 1, "第 48 帧正常回双枪站立");
        resetVictim();
        unit.状态 = "双枪攻击";
        unit.手枪.value.shot = unit.手枪弹匣容量;
        unit.手枪2.value.shot = unit.手枪2弹匣容量;
        EnemyDualGunService.initAndStartDualShoot(man, unit, 2);
        check(man.换弹标签 && unit.testShots.length == 4, "入场双空立即换弹");
        // 若开始换弹被拒绝（未进入换弹状态），必须干净退场，不能卡在射击停帧。
        EnemyDualGunService.stopForUnit(unit);
        unit.状态 = "双枪攻击";
        var completionsBeforeReject:Number = unit.testCompletions;
        var prevReloadStart:Function = ReloadManager.createDualGunReloadStartFunction;
        ReloadManager.createDualGunReloadStartFunction = function():Function { return function():Void {}; };
        try {
            EnemyDualGunService.initAndStartDualShoot(man, unit, 2);
            check(clean(unit) && unit.testCompletions == completionsBeforeReject + 1 && unit.状态 == "双枪站立",
                "开始换弹被拒绝时干净退场不卡停帧");
        } finally {
            ReloadManager.createDualGunReloadStartFunction = prevReloadStart;
        }
        dispose(unit);
    }

    private static function clean(unit:Object):Boolean {
        var main:Object = ShootCore.getCadence(unit, ShootCore.primaryParams);
        var sub:Object = ShootCore.getCadence(unit, ShootCore.secondaryParams);
        return !main.busy && !sub.busy && !main.chain && !sub.chain
            && main.context == null && sub.context == null && unit.__pendingFireCadence == undefined
            && unit.__enemyDualGunSession == undefined && unit.man.__enemyDualGunSession == undefined
            && !unit.man.换弹标签 && !unit.动作A && !unit.动作B && !ShootCore.isAnyShooting(unit)
            && !unit.射击最大后摇中 && unit.keepshooting == undefined && unit.keepshooting2 == undefined;
    }

    private static function testExitAndPause():Void {
        var unit:MovieClip = newUnit("双枪", "MP510", "ZUX197");
        var man:MovieClip = unit.man;
        unit.手枪2.value.shot = unit.手枪2弹匣容量;
        var gap:Number = cadenceFrames(unit.手枪属性.interval);
        EnemyDualGunService.initAndStartDualShoot(man, unit, gap + 2);
        var old:Object = unit.__enemyDualGunSession;
        var oldHeartbeat:Function = old.clock.onEnterFrame;
        _root.暂停 = true;
        tick(unit, 80);
        check(old.elapsed == 0 && unit.testShots.length == 1 && unit.动作A && !unit.动作B,
            "单手入场，暂停期间窗口和弹药冻结");
        _root.暂停 = false;
        tick(unit, gap);
        check(old.elapsed == gap && unit.testShots.length == 2, "解除暂停后主手按剩余窗口继续");
        tick(unit, 2);
        check(clean(unit) && old.clock == undefined && unit.testCompletions == 1 && unit.状态 == "双枪站立",
            "到时只退场一次且清理调度");
        unit.状态 = "双枪攻击";
        EnemyDualGunService.initAndStartDualShoot(man, unit);
        var replacement:Object = unit.__enemyDualGunSession;
        oldHeartbeat();
        check(replacement.id > old.id && replacement.limit == 65 && unit.__enemyDualGunSession === replacement
            && unit.动作A && !unit.动作B && !man.换弹标签,
            "重入仍只发有弹手，默认 65 帧且旧身份回调不能清新会话");
        var activeHeartbeat:Function = replacement.clock.onEnterFrame;
        EnemyDualGunService.initAndStartDualShoot(man, unit, 65);
        activeHeartbeat();
        check(unit.__enemyDualGunSession.id > replacement.id && replacement.clock == undefined,
            "正在射击时重入先退休旧任务");
        EnemyDualGunService.stopForUnit(unit);
        check(clean(unit) && unit.testCompletions == 1, "显式 stop 不请求退场");
        dispose(unit);

        testTargetLoss("死亡");
        testTargetLoss("丢失");
        testTargetLoss("身后");
        testTargetLoss("Z轴边界");
        testInterrupt("被击");
        testInterrupt("击倒");
        testInterrupt("血腥死");
        testInterrupt("man替换");

        var unload:MovieClip = newUnit("双枪", "M4A1", "MK48");
        EnemyDualGunService.initAndStartDualShoot(unload.man, unload, 65);
        var unloadedSession:Object = unload.__enemyDualGunSession;
        unload.已加经验值 = true;
        unload.unitAI = {destroy:noOp};
        StaticDeinitializer.deInitializeUnit(unload);
        check(unload._deInitialized === true && clean(unload) && unloadedSession.clock == undefined
            && unload.testCompletions == 0, "StaticDeinitializer 退休射击与心跳");
        dispose(unload);
    }

    private static function testTargetLoss(kind:String):Void {
        var unit:MovieClip = newUnit("双枪", "M4A1", "MK48");
        EnemyDualGunService.initAndStartDualShoot(unit.man, unit, 65);
        if (kind == "死亡") victim.hp = 0;
        if (kind == "丢失") unit.攻击目标 = "__missingDualGunTarget";
        if (kind == "身后") victim._x = -5;
        if (kind == "Z轴边界") victim.Z轴坐标 = unit.y轴攻击范围 + 1;
        tick(unit, 12);
        check(clean(unit) && unit.testCompletions == 1, "目标" + kind + "，正常退场");
        resetVictim();
        dispose(unit);
    }

    private static function testInterrupt(kind:String):Void {
        var unit:MovieClip = newUnit("双枪", "M4A1", "MK48");
        EnemyDualGunService.initAndStartDualShoot(unit.man, unit, 65);
        var count:Number = unit.testShots.length;
        var session:Object = unit.__enemyDualGunSession;
        if (kind == "man替换") {
            unit.man.removeMovieClip();
            unit.createEmptyMovieClip("man", unit.getNextHighestDepth());
        } else {
            unit.状态 = kind;
            if (kind == "血腥死") unit.hp = 0;
        }
        _root.暂停 = true;
        tick(unit, 1);
        _root.暂停 = false;
        check(clean(unit) && session.clock == undefined && unit.testShots.length == count
            && unit.testCompletions == 0, kind + " 时立即清理且保留现有状态");
        dispose(unit);
    }

    private static function belt():Object {
        return {动画:{_visible:true, plays:0, play:function():Void { this.plays++; }}};
    }

    private static function testBelt(mode:String, main:String, sub:String):Void {
        var unit:MovieClip = newUnit(mode, main, sub);
        var slot:String = mode == "长枪" ? "长枪" : "手枪";
        var primary:Object = belt();
        var secondary:Object = belt();
        unit[slot + "_引用"] = primary;
        unit.手枪2_引用 = secondary;
        DressupInitializer.updateLifeCycles(unit);
        var tasks:Array = unit.testLifecycleTasks;
        var expected:Number = sub == null ? 1 : 2;
        check(tasks.length == expected, main + " / " + sub + " 通过装备生命周期绑定弹链");
        if (tasks.length != expected) {
            dispose(unit);
            return;
        }
        var mainRef:Object = null;
        for (var i:Number = 0; i < tasks.length; i++) {
            if (tasks[i].args[0].装备类型 == slot) mainRef = tasks[i].args[0];
        }
        _root.装备生命周期函数.M249初始化(mainRef, {});
        unit.dispatcher.publish(slot + "射击");
        unit.dispatcher.publish("processShot", unit, slot, null, {}, unit[slot]);
        check(primary.动画.plays == 1 && secondary.动画.plays == 0, "主手双事件只驱动该手一次");
        if (sub != null) {
            unit.dispatcher.publish("processShot", unit, "手枪2", null, {}, unit.手枪2);
            check(primary.动画.plays == 1 && secondary.动画.plays == 1, "副手提交只驱动自身");
        }

        unit[slot].value.shot = unit[slot + "弹匣容量"];
        runCycles(tasks);
        check(primary.动画._visible === false && secondary.动画._visible === true, "主手空只隐藏主手弹链");
        if (sub != null) {
            unit[slot].value.shot = 0;
            unit.手枪2.value.shot = unit.手枪2弹匣容量;
            runCycles(tasks);
            check(primary.动画._visible === true && secondary.动画._visible === false, "副手空只隐藏副手弹链");
        }

        DressupInitializer.teardownLifeCycles(unit);
        unit.dispatcher.publish(slot + "射击");
        unit.dispatcher.publish("processShot", unit, slot, null, {}, unit[slot]);
        if (sub != null) {
            unit.dispatcher.publish("手枪2射击");
            unit.dispatcher.publish("processShot", unit, "手枪2", null, {}, unit.手枪2);
        }
        check(primary.动画.plays == 1 && secondary.动画.plays == expected - 1 && tasks.length == 0,
            "teardown 精准退订两个事件并移除周期");
        dispose(unit);
    }

    private static function runCycles(tasks:Array):Void {
        for (var i:Number = 0; i < tasks.length; i++) tasks[i].callback.apply(null, tasks[i].args);
    }

    private static function spinGun():Object {
        return {动画:{_totalFrames:36, _currentFrame:1, gotoAndStop:function(frame:Number):Void {
            this._currentFrame = frame;
        }}};
    }

    private static function lifecycleTask(unit:MovieClip, slot:String, routine:String):Object {
        var tasks:Array = unit.testLifecycleTasks;
        for (var i:Number = 0; i < tasks.length; i++) {
            var ref:Object = tasks[i].args[0];
            if (ref.装备类型 == slot && ref.生命周期函数 == routine) return tasks[i];
        }
        return null;
    }

    private static function fireLifecycleHand(unit:MovieClip, slot:String):Boolean {
        var man:MovieClip = unit.man;
        if (slot == "手枪2") {
            return WeaponFireCore.executeShot(unit, slot, man.枪2.枪.装扮.枪口位置, man.子弹属性2);
        }
        return WeaponFireCore.executeShot(unit, slot, man.枪.枪.装扮.枪口位置, man.子弹属性);
    }

    private static function testMixedLifecycle(spinSlot:String):Void {
        var spinPrimary:Boolean = spinSlot == "手枪";
        var energySlot:String = spinPrimary ? "手枪2" : "手枪";
        var unit:MovieClip = newUnit("双枪", spinPrimary ? "M134" : "钛合金P90",
            spinPrimary ? "钛合金P90" : "M134");
        unit.mp = 10;
        unit.mp满血值 = 100;
        unit[spinSlot + "_引用"] = spinGun();
        DressupInitializer.updateLifeCycles(unit);
        ShootInitCore.initDualGun(unit.man, unit);
        var spinTask:Object = lifecycleTask(unit, spinSlot, "M134周期");
        check(spinTask != null, spinSlot + " 安装 M134 生命周期");
        if (spinTask == null) {
            dispose(unit);
            return;
        }
        var ref:Object = spinTask.args[0];
        var spinFired:Boolean = fireLifecycleHand(unit, spinSlot);
        runCycles(unit.testLifecycleTasks);
        check(spinFired && ref.fireCount > 0 && unit.mp == 10
            && unit[spinSlot].value.shot == 1 && unit[energySlot].value.shot == 0,
            spinSlot + " 的 M134 只加速自己且只扣该槽弹药");
        var energyFired:Boolean = fireLifecycleHand(unit, energySlot);
        advanceClock();
        var previousCount:Number = ref.fireCount;
        runCycles(unit.testLifecycleTasks);
        check(energyFired && ref.fireCount < previousCount && unit.mp == 13 && unit[energySlot].value.shot == 1,
            energySlot + " 的 P90 只给本发返蓝且不加速另一手枪管");
        var shots:Array = unit.testShots;
        check(shots.length == 2 && shots[0].slot == spinSlot && shots[1].slot == energySlot
            && shots[0].frame == shots[1].frame && Math.abs(shots[0].x - shots[1].x) == 35,
            "M134/P90 同帧独立提交枪口和弹药");

        for (var i:Number = 0; i < 30; i++) advanceClock();
        _root.暂停 = true;
        var rejected:Boolean = fireLifecycleHand(unit, energySlot);
        _root.暂停 = false;
        check(!rejected && unit.mp == 13 && unit[energySlot].value.shot == 1 && shots.length == 2,
            "暂停拒发不触发 P90 回蓝");
        dispose(unit);
    }

    private static function testSameNameLifecycle():Void {
        var unit:MovieClip = newUnit("双枪", "M134", "M134");
        unit.手枪_引用 = spinGun();
        unit.手枪2_引用 = spinGun();
        DressupInitializer.updateLifeCycles(unit);
        ShootInitCore.initDualGun(unit.man, unit);
        var first:Object = lifecycleTask(unit, "手枪", "M134周期");
        var second:Object = lifecycleTask(unit, "手枪2", "M134周期");
        check(first != null && second != null && first.args[0].inputItem !== second.args[0].inputItem,
            "两个同名 M134 持有独立装备与周期");
        if (first == null || second == null) {
            dispose(unit);
            return;
        }

        unit.dispatcher.publish("手枪射击", unit, "手枪");
        var fired:Boolean = fireLifecycleHand(unit, "手枪");
        runCycles(unit.testLifecycleTasks);
        var ref:Object = first.args[0];
        var secondRef:Object = second.args[0];
        check(fired && ref.fireCount == ref.spinUpAmount && secondRef.fireCount == 0,
            "同帧预射与实际提交只推进所属 M134 一次");
        advanceClock();

        var oldItem:Object = unit.手枪;
        DressupInitializer.teardownLifeCycles(unit);
        unit.手枪 = "M134";
        loadSlot(unit, "手枪");
        DressupInitializer.updateLifeCycles(unit);
        var replacement:Object = lifecycleTask(unit, "手枪", "M134周期");
        first.callback.apply(null, first.args);
        _root.装备生命周期函数.移除周期函数(ref);
        check(unit.手枪 !== oldItem && replacement != null && first !== replacement
            && lifecycleTask(unit, "手枪", "M134周期") === replacement
            && ref.fireCount == ref.spinUpAmount,
            "同名重装后迟到的旧周期不执行，也不移除新周期");
        unit.dispatcher.publish("手枪射击", unit, "手枪");
        runCycles(unit.testLifecycleTasks);
        check(replacement != null && replacement.args[0].fireCount == replacement.args[0].spinUpAmount,
            "重装后的新枪仍接收预射");
        dispose(unit);
    }

    private static function testDualP90Lifecycle():Void {
        var unit:MovieClip = newUnit("双枪", "钛合金P90", "钛合金P90");
        unit.mp = 10;
        unit.mp满血值 = 100;
        DressupInitializer.updateLifeCycles(unit);
        ShootInitCore.initDualGun(unit.man, unit);
        var first:Boolean = fireLifecycleHand(unit, "手枪");
        var second:Boolean = fireLifecycleHand(unit, "手枪2");
        check(first && second && unit.mp == 16 && unit.手枪.value.shot == 1 && unit.手枪2.value.shot == 1,
            "两把钛合金 P90 同帧各自返蓝三点");
        dispose(unit);
    }

    private static function testLiveLoadoutSwap():Void {
        var unit:MovieClip = newUnit("双枪", "M134", "钛合金P90");
        unit.mp = 10;
        unit.mp满血值 = 100;
        unit.手枪_引用 = spinGun();
        DressupInitializer.updateLifeCycles(unit);
        startedByTimeline(unit, 65);
        var session:Object = unit.__enemyDualGunSession;
        var previousLane:Object = session.main;
        var previousSub:Object = session.sub;
        var before:Number = unit.testShots.length;
        var first:Object = unit.手枪;
        var second:Object = unit.手枪2;
        first.value.shot = 12;
        second.value.shot = 4;
        DressupInitializer.teardownLifeCycles(unit);
        unit.手枪 = second;
        unit.手枪2 = first;
        loadSlot(unit, "手枪");
        loadSlot(unit, "手枪2");
        var dressup:Object = DressupInitializer;
        dressup.initializeEquipmentProperties(unit);
        EnemyDualGunService.reloadEquipment(unit);
        DressupInitializer.updateLifeCycles(unit);
        if (session.clock != null) session.clock.onEnterFrame();
        check(unit.__enemyDualGunSession === session && session.main !== previousLane && session.sub !== previousSub
            && unit.手枪 === second && unit.手枪.value.shot == 4 && unit.手枪2 === first && unit.手枪2.value.shot == 12
            && unit.testShots.length == before,
            "同姿态互换两手实例，重建双通道且不重置已用弹量或绕过同帧预算");
        dispose(unit);
    }

    private static function testXm214Lifecycle():Void {
        var slot:String = "手枪2";
        var unit:MovieClip = newUnit("双枪", "M4A1", "XM214-CageFrame");
        var otherInterval:Number = unit.手枪属性.interval;
        DressupInitializer.updateLifeCycles(unit);
        ShootInitCore.initDualGun(unit.man, unit);
        var running:Object = lifecycleTask(unit, slot, "XM214周期");
        check(running != null, "副手 XM214 安装独立周期");
        if (running == null) {
            dispose(unit);
            return;
        }
        var ref:Object = running.args[0];
        var expected:Number = Math.min(ref.MAX_SHOTGUN_VAL, ref.shotgunValue + ref.shotgunIncrement);
        var cap:Number = unit.手枪2弹匣容量;
        unit.dispatcher.publish("updateBullet", unit, "手枪2射击中", cap, "子弹数_2", slot);
        check(unit.手枪2.value.shot == 0, "单独弹量通知不扣 XM214 子弹");
        check(unit.手枪属性.interval == otherInterval && unit.手枪2属性.interval == ref.weaponAttributeValue,
            "副手 XM214 只改本槽射速");
        var fired:Boolean = fireLifecycleHand(unit, slot);
        check(fired && unit.手枪2.value.shot == expected && unit.手枪.value.shot == 0
            && unit.testShots[0].slot == slot && unit.testShots[0].split == expected
            && unit.testShots[0].interval == ref.weaponAttributeValue,
            "XM214 只改本发分弹与本槽实耗，发射间隔来自本枪");
        for (var i:Number = 0; i < 20; i++) advanceClock();
        var previousValue:Number = ref.shotgunValue;
        unit.testRejectProjectile = true;
        var refused:Boolean = fireLifecycleHand(unit, slot);
        check(!refused && unit.手枪2.value.shot == expected && ref.shotgunValue == previousValue,
            "工厂零产出不扣弹，不增加 XM214 连发状态");
        unit.testRejectProjectile = false;
        unit.手枪2.value.shot = cap - 2;
        fired = fireLifecycleHand(unit, slot);
        check(fired && unit.手枪2.value.shot == cap && unit.testShots[1].split == 2,
            "XM214 临近空仓只生成并扣除余下两发");
        dispose(unit);
    }

    private static function testSix12MuzzleReceipt():Void {
        var unit:MovieClip = newUnit("双枪", "M4A1", "Six12-Matryoshka");
        var gun:MovieClip = unit.man.枪2.枪.装扮;
        // 真正的 Six12 没有第三个通用枪口，必须靠装配同步绑定。
        gun.枪口位置.removeMovieClip();
        delete gun.枪口位置;
        unit.手枪2_引用 = gun;
        gun.createEmptyMovieClip("枪口位置0", gun.getNextHighestDepth())._x = 55;
        gun.createEmptyMovieClip("枪口位置1", gun.getNextHighestDepth())._x = 65;
        var openingX:Number = unit._x;
        DressupInitializer.updateLifeCycles(unit);
        ShootInitCore.initDualGun(unit.man, unit);
        check(gun.枪口位置 === gun.枪口位置0, "Six12 装配绑定首发实际端点");
        var first:Boolean = fireLifecycleHand(unit, "手枪2");
        for (var i:Number = 0; i < 90; i++) advanceClock();
        unit.testRejectProjectile = true;
        var rejected:Boolean = fireLifecycleHand(unit, "手枪2");
        check(gun.枪口位置 === gun.枪口位置1, "Six12 仅成功回执切换端点");
        unit.testRejectProjectile = false;
        var second:Boolean = fireLifecycleHand(unit, "手枪2");
        var shots:Array = unit.testShots;
        check(first && !rejected && second && shots.length == 2
            && Math.abs(shots[0].x - openingX - 55) < 0.001 && Math.abs(shots[1].x - openingX - 65) < 0.001
            && unit.手枪2.value.shot == 2 && unit.手枪.value.shot == 0,
            "Six12 副手使用当次姿态的两个枪口，零产出不消耗枪口轮次或弹药");
        dispose(unit);
    }

    private static function testLegacyLongGun():Void {
        var unit:MovieClip = newUnit("长枪", "M249", null);
        startedByTimeline(unit, 20);
        check(unit.__enemyDualGunSession == undefined && unit.长枪射击 === WeaponFireCore.LONG_GUN_SHOOT
            && unit.动作A && unit.man.射击速度 == unit.长枪属性.interval
            && typeof unit.man.射击许可标签.onEnterFrame == "function"
            && unit.testShots.length == 1 && unit.testShots[0].slot == "长枪" && unit.长枪.value.shot == 1,
            "普通长枪沿原敌人入口真实提交一发并保留旧控制器");
        dispose(unit);
    }

    private static function testClockAndGuards():Void {
        var unit:MovieClip = newUnit("双枪", "M249", "MK48");
        var man:MovieClip = unit.man;
        var timeline:Object = man;
        timeline.gotoAndStop = function(frame:Object):Void { this.testStopFrame = frame; };
        timeline.stop = function():Void { this.testStops = (this.testStops || 0) + 1; };

        EnemyDualGunService.initAndStartDualShoot(man, unit, 30);
        var live:Object = unit.__enemyDualGunSession;
        check(live != null && live.clock._parent === unit, "心跳挂在 unit 自身而不占用 _root 深度");

        var staleMan:MovieClip = unit.createEmptyMovieClip("__staleMan", unit.getNextHighestDepth());
        EnemyDualGunService.initAndStartDualShoot(staleMan, unit, 30);
        check(unit.__enemyDualGunSession === live && live.clock != undefined && unit.testCompletions == 0,
            "旧 man 重复调用不能打死新会话");

        // 模拟历史 SWF 中名为 换弹标签 的非布尔对象，不能误触发换弹。
        man.换弹标签 = {};
        tick(unit, 1);
        check(!live.reloading && unit.__enemyDualGunSession === live, "非布尔换弹标签对象不误触发换弹");
        delete man.换弹标签;

        // 停帧校验：帧号不匹配忽略；匹配且有活会话只停帧不退场。
        var mockFrame:Number = man._currentframe;
        EnemyDualGunService.handleHoldFrame(man, mockFrame + 11);
        check((man.testStops || 0) == 0 && unit.testCompletions == 0, "帧号不匹配时停帧校验直接忽略");
        EnemyDualGunService.handleHoldFrame(man, mockFrame);
        check(man.testStops == 1 && unit.testCompletions == 0, "活会话匹配帧号时停帧并保留攻击");

        // 换弹入口校验：未授权换弹跌入换弹段拉回第 15 帧；有布尔换弹标签则放行。
        EnemyDualGunService.checkReloadEntry(man);
        check(man.testStopFrame == 15 && unit.__enemyDualGunSession === live, "未授权跌入换弹段拉回第 15 帧");
        man.testStopFrame = null;
        man.换弹标签 = true;
        EnemyDualGunService.checkReloadEntry(man);
        check(man.testStopFrame == null, "合法换弹标签放行换弹入口");
        delete man.换弹标签;

        // 旧 man 收尾忽略；当前 man 收尾退休并退场一次。
        EnemyDualGunService.finishFromTimeline(staleMan);
        check(unit.__enemyDualGunSession === live && unit.testCompletions == 0, "旧 man 收尾不能退休活会话");
        EnemyDualGunService.finishFromTimeline(man);
        check(clean(unit) && unit.testCompletions == 1 && unit.状态 == "双枪站立", "时间轴收尾清理会话并退场一次");

        // 无活会话落停帧或换弹入口直接退场。
        unit.状态 = "双枪攻击";
        EnemyDualGunService.handleHoldFrame(man, mockFrame);
        check(unit.testCompletions == 2 && unit.状态 == "双枪站立", "无活会话停帧兜底退场");
        unit.状态 = "双枪攻击";
        EnemyDualGunService.checkReloadEntry(man);
        check(unit.testCompletions == 3 && unit.状态 == "双枪站立", "无活会话换弹入口兜底退场");

        // 换弹上限与暂停免疫：暂停不耗换弹预算，解暂停超限后强制退场。
        unit.状态 = "双枪攻击";
        unit.手枪.value.shot = unit.手枪弹匣容量;
        unit.手枪2.value.shot = unit.手枪2弹匣容量;
        EnemyDualGunService.initAndStartDualShoot(man, unit, 30);
        check(man.换弹标签 === true && unit.__enemyDualGunSession.reloading === true, "双空进入换弹看门狗");
        _root.暂停 = true;
        tick(unit, 80);
        check(unit.__enemyDualGunSession != null && unit.状态 == "双枪攻击" && unit.testCompletions == 3,
            "暂停期间不触发换弹超时");
        _root.暂停 = false;
        tick(unit, 61);
        check(clean(unit) && unit.testCompletions == 4 && unit.状态 == "双枪站立",
            "换弹超时看门狗兜底退场不永久卡死");
        dispose(unit);
    }

    private static function runRealAssetSuite():Void {
        assetTicks = 0;
        assetFinished = false;
        assetEffects = 0;
        assetCases = [];
        assetSaved = {
            pause:_root.暂停, world:_root.gameworld, control:_root.控制目标, clock:_root.帧计时器, server:_root.server,
            hud:_root.玩家信息界面, sink:_root.子弹区域shoot传递, input:_root.GameInput,
            initEnemy:_root.初始化敌人模板, initThink:_root.初始化思考标签, equipRef:_root.装备引用配置,
            effect:_root.效果, shadow:_root.是否阴影, sound:_root.敌人函数.配置音效,
            stock:ItemUtil.getTotal, contain:ItemUtil.singleContain, submit:ItemUtil.singleSubmit
        };
        assetLibrary = _root.createEmptyMovieClip("__enemyDualGunAssetLib", _root.getNextHighestDepth());
        assetDriver = _root.createEmptyMovieClip("__enemyDualGunAssetDriver", _root.getNextHighestDepth());
        installAssetFixture();
        assetDriver.waited = 0;
        assetDriver.onEnterFrame = function():Void {
            if (++this.waited > 200) {
                EnemyDualGunServiceTest.check(false, "素材库-牛仔支线.swf 加载超时");
                EnemyDualGunServiceTest.finishRealAssets();
            }
        };
        assetListener = {
            onLoadInit:function(loaded:MovieClip):Void {
                EnemyDualGunServiceTest.onAssetLoaded();
            },
            onLoadError:function(loaded:MovieClip, error:String):Void {
                EnemyDualGunServiceTest.check(false, "素材库-牛仔支线.swf 加载失败: " + error);
                EnemyDualGunServiceTest.finishRealAssets();
            }
        };
        assetLoader = new MovieClipLoader();
        assetLoader.addListener(assetListener);
        check(assetLoader.loadClip("../flashswf/arts/new/素材库-牛仔支线.swf", assetLibrary),
            "请求加载已发布的 素材库-牛仔支线.swf");
    }

    private static function installAssetFixture():Void {
        _root.gameworld = assetLibrary;
        _root.暂停 = false;
        _root.是否阴影 = true;
        _root.GameInput = {pressSerial:0};
        _root.server = {gameFrame:0, gameFrameAdvanced:false};
        _root.玩家信息界面 = {玩家必要信息界面:{子弹数:11, 子弹数_2:22, 弹夹数:33, 弹夹数_2:44}};
        _root.帧计时器 = {
            当前帧数:0, taskManager:{addLifecycleTask:addLifecycleTask},
            移除生命周期任务:removeLifecycleTask
        };
        _root.子弹区域shoot传递 = recordShot;
        _root.敌人函数.配置音效 = noOp;
        _root.初始化思考标签 = function(clip:MovieClip):Void {
            clip._name = "思考标签"; clip.stop(); clip._visible = false;
        };
        _root.装备引用配置 = {配置装扮:function(container:MovieClip, linkage:String, name:String, slot:String):Void {
            var dressup:MovieClip = container.createEmptyMovieClip(name, container.getNextHighestDepth());
            if (slot == "手枪_引用" || slot == "手枪2_引用") {
                var tip:MovieClip = dressup.createEmptyMovieClip("枪口位置", 1);
                tip._x = slot == "手枪_引用" ? 12 : 47;
            }
        }};
        _root.效果 = function():Void { EnemyDualGunServiceTest.assetEffects++; };
        _root.初始化敌人模板 = function():Void {
            this.hp = 1000;
            this.mp = 0;
            this.hp基本满血值 = 1000;
            this.mp基本满血值 = 0;
            this.等级 = 1;
            this.基本空手攻击力 = 10;
            this.基本防御力 = 10;
            this.基础命中率 = 10;
            this.基础躲闪率 = 10;
            this.基础韧性系数 = 1;
            this.体重 = 80;
            this.是否为敌人 = true;
            this.被动技能 = {};
            this.主动战技 = {};
            this.方向 = "右";
            this.攻击目标 = EnemyDualGunServiceTest.assetVictim._name;
            this.y轴攻击范围 = 32;
            this.testCompletions = 0;
            this.testDeaths = 0;
            this.testHurtCalls = 0;
            this.testShots = [];
            this.testLifecycleTasks = [];
            this.dispatcher = new EventDispatcher();
            EnemyDualGunService.prepareUnit(this);
            FireEventComponent.initialize(this);
            EnemyDualGunServiceTest.loadSlot(this, "手枪");
            EnemyDualGunServiceTest.loadSlot(this, "手枪2");
            DressupInitializer.updateDressupKeys(this);
            var dressup:Object = org.flashNight.arki.unit.UnitComponent.Initializer.DressupInitializer;
            dressup.initializeEquipmentProperties(this);
            DressupInitializer.validateAttackMode(this);
            this.行走X速度 = 3;
            this.行走Y速度 = 1.5;
            this.状态 = "双枪站立";
            this.状态改变 = function(next:String):Void {
                if (this.状态 == next) return;
                this.状态 = next;
                this.gotoAndStop(next);
            };
            this.动画完毕 = function():Void {
                this.testCompletions++;
                this.状态改变(this.hp <= 0 ? "血腥死" : this.攻击模式 + "站立");
            };
            this.方向改变 = function(dir:String):Void { this.方向 = dir; };
            this.移动 = function(dir:String, speed:Number):Void {
                if (!(speed > 0)) return;
                if (dir == "左") {
                    var nxL:Number = this._x - speed;
                    if (this.testMinX != undefined && nxL < this.testMinX) nxL = this.testMinX;
                    this._x = nxL;
                } else if (dir == "右") {
                    var nxR:Number = this._x + speed;
                    if (this.testMaxX != undefined && nxR > this.testMaxX) nxR = this.testMaxX;
                    this._x = nxR;
                } else if (dir == "上") {
                    this.Z轴坐标 -= speed;
                } else if (dir == "下") {
                    this.Z轴坐标 += speed;
                }
            };
            this.行走 = EnemyDualGunServiceTest.noOp;
            this.中招呐喊 = function():Void { this.testHurtCalls++; };
            this.击倒呐喊 = EnemyDualGunServiceTest.noOp;
            this.死亡检测 = function():Void { this.testDeaths++; };
            this.gotoAndStop("双枪站立");
        };
        ItemUtil.getTotal = function():Number { EnemyDualGunServiceTest.inventoryCalls++; return 9; };
        ItemUtil.singleContain = function():Object { EnemyDualGunServiceTest.inventoryCalls++; return {}; };
        ItemUtil.singleSubmit = function():Boolean { EnemyDualGunServiceTest.inventoryCalls++; return true; };
    }

    private static function spawnRealCase(spec:Object):Void {
        var idx:Number = assetCases.length;
        var initObj:Object = {
            手枪:spec.main, 手枪2:spec.sub, 性别:"男", 发型:"发型1",
            _x:spec.startX != undefined ? spec.startX : 240,
            _y:300 + idx * 10, Z轴坐标:0
        };
        if (spec.minX != undefined) initObj.testMinX = spec.minX;
        if (spec.maxX != undefined) initObj.testMaxX = spec.maxX;
        var unit:MovieClip = assetLibrary.attachMovie("敌人-重装拾荒者", "realScav" + idx, 4000 + idx, initObj);
        check(unit != null && unit._parent === assetLibrary, spec.label + " attachMovie 成功");
        if (unit == null) return;
        unit._visible = false;
        spec.unit = unit;
        spec.done = false;
        spec.phase = 0;
        assetCases.push(spec);
    }

    private static function onAssetLoaded():Void {
        if (assetFinished) return;
        assetLibrary.stop();
        var hero:MovieClip = assetLibrary.createEmptyMovieClip("assetHero", 5001);
        _root.控制目标 = hero._name;
        assetVictim = assetLibrary.createEmptyMovieClip("assetVictim", 5000);
        assetVictim.hp = 1000;
        assetVictim._x = 400;
        assetVictim.Z轴坐标 = 0;

        spawnRealCase({kind:"cadence3", label:"实播 cadence=3 双M249", main:"M249", sub:"M249", mainRem:2, subRem:2, minShots:4, startX:240});
        spawnRealCase({kind:"cadence3", label:"实播 cadence=3 双MK48", main:"MK48", sub:"MK48", mainRem:2, subRem:2, minShots:4, startX:240});
        spawnRealCase({kind:"cadence3", label:"实播 cadence=3 M249+PKM", main:"M249", sub:"PKM机枪", mainRem:2, subRem:2, minShots:4, startX:240});
        spawnRealCase({kind:"cadence3", label:"实播 cadence=3 单主手M249(@10竞态)", main:"M249", sub:"M249", mainRem:2, subRem:0, minShots:2, startX:240});
        spawnRealCase({kind:"stallRecover", label:"实播 换弹17/30/45帧外部stop恢复", main:"M249", sub:"M249", mainRem:2, subRem:2, startX:240});
        spawnRealCase({kind:"driftGuard", label:"实播 射击@14外力play不跌入换弹", main:"QBZ-191", sub:"QBZ-191", mainRem:-1, subRem:-1, startX:240});
        spawnRealCase({kind:"hurtReenter", label:"实播 被击打断与双空重入", main:"M249", sub:"M249", mainRem:2, subRem:2, startX:240});
        spawnRealCase({kind:"mobileOverlap", label:"实播 重合dx=0 慢步后撤并开火", main:"M4A1", sub:"M4A1", mainRem:-1, subRem:-1, startX:400});
        spawnRealCase({kind:"mobileWall", label:"实播 重合贴墙受阻兜底开火", main:"M4A1", sub:"M4A1", mainRem:-1, subRem:-1, startX:400, minX:400});
        spawnRealCase({kind:"mobileAdvance", label:"实播 远距慢步前压移动射击", main:"M4A1", sub:"M4A1", mainRem:-1, subRem:-1, startX:40});
        spawnRealCase({kind:"mobileToReload", label:"实播 移动射击打空切站桩换弹", main:"M249", sub:"M249", mainRem:3, subRem:3, startX:40});
        spawnRealCase({kind:"death", label:"实播 血腥死 a0", main:"M249", sub:"MK48", variant:"a0", endFrame:74});
        spawnRealCase({kind:"death", label:"实播 血腥死 a1", main:"M249", sub:"MK48", variant:"a1", endFrame:138});
        spawnRealCase({kind:"death", label:"实播 血腥死 a2", main:"M249", sub:"MK48", variant:"a2", endFrame:170});
        spawnRealCase({kind:"death", label:"实播 血腥死 a3", main:"M249", sub:"MK48", variant:"a3", endFrame:203});
        spawnRealCase({kind:"death", label:"实播 血腥死 a4", main:"M249", sub:"MK48", variant:"a4", endFrame:272});
        spawnRealCase({kind:"death", label:"实播 血腥死 a5", main:"M249", sub:"MK48", variant:"a5", endFrame:330});
        spawnRealCase({kind:"death", label:"实播 血腥死 a6", main:"M249", sub:"MK48", variant:"a6", endFrame:373});
        spawnRealCase({kind:"death", label:"实播 血腥死 random(7)", main:"M249", sub:"MK48", variant:null, endFrame:0});

        assetDriver.onEnterFrame = function():Void {
            EnemyDualGunServiceTest.stepRealAssets();
        };
    }

    private static function stepRealAssets():Void {
        if (assetFinished) return;
        assetTicks++;
        advanceClock();
        if (_root.暂停 !== true) EnhancedCooldownWheel.I().tick();

        if (assetTicks == 2) {
            for (var s:Number = 0; s < assetCases.length; s++) {
                var sc:Object = assetCases[s];
                var su:MovieClip = sc.unit;
                if (sc.kind == "death") {
                    su.hp = 0;
                    su.状态改变("血腥死");
                } else {
                    if (sc.mainRem >= 0) su.手枪.value.shot = su.手枪弹匣容量 - sc.mainRem;
                    if (sc.subRem >= 0) su.手枪2.value.shot = su.手枪2弹匣容量 - sc.subRem;
                    su.状态改变("双枪攻击");
                }
            }
            return;
        }
        if (assetTicks == 3) {
            for (var d:Number = 0; d < assetCases.length; d++) {
                var dc:Object = assetCases[d];
                if (dc.kind == "death" && dc.variant != null && dc.unit.man != null) {
                    dc.unit.man.gotoAndPlay(dc.variant);
                }
            }
        }

        var allDone:Boolean = true;
        for (var i:Number = 0; i < assetCases.length; i++) {
            var c:Object = assetCases[i];
            if (c.done) continue;
            var u:MovieClip = c.unit;
            var m:MovieClip = u.man;
            if (c.kind == "cadence3") {
                if (u.状态 == "双枪站立" && assetTicks > 15) {
                    c.done = true;
                    check(u.testShots.length >= c.minShots && u.手枪.value.shot == 0 && u.手枪2.value.shot == 0
                        && u.testCompletions == 1 && clean(u),
                        c.label + " 打空换弹并干净回站立(shots=" + u.testShots.length + ")");
                }
            } else if (c.kind == "stallRecover") {
                if (u.状态 == "双枪攻击" && m != null) {
                    var f:Number = m._currentframe;
                    if (m.换弹视觉标志 != undefined) c.sawVisual = true;
                    if (typeof m.换弹标签 == "movieclip") c.hadMcCollision = true;
                    if (!c.stopped17 && f == 17 && m.换弹标签 === true) { m.stop(); c.stopped17 = true; }
                    else if (!c.stopped30 && f >= 30 && f < 37 && m.换弹标签 === true) { m.stop(); c.stopped30 = true; }
                    else if (!c.stopped45 && f >= 44 && f < 48) { m.stop(); c.stopped45 = true; }
                } else if (u.状态 == "双枪站立" && assetTicks > 20) {
                    c.done = true;
                    check(c.stopped17 && c.stopped30 && c.stopped45 && c.sawVisual && !c.hadMcCollision
                        && u.手枪.value.shot == 0 && u.手枪2.value.shot == 0
                        && u.testCompletions == 1 && clean(u),
                        c.label + " 三段停帧均自动拉起并完成换弹");
                }
            } else if (c.kind == "driftGuard") {
                if (u.状态 == "双枪攻击" && m != null) {
                    var df:Number = m._currentframe;
                    if (m.换弹标签 === true) c.badReload = true;
                    if (df > 17) c.badFrame = true;
                    if (df == 15 && (c.nudges || 0) < 2) {
                        m.play();
                        c.nudges = (c.nudges || 0) + 1;
                    }
                    if ((c.nudges || 0) > 0 && df >= 16) c.sawDrift = true;
                } else if (u.状态 == "双枪站立" && assetTicks > 20) {
                    c.done = true;
                    check((c.nudges || 0) >= 1 && c.sawDrift === true && !c.badReload && !c.badFrame
                        && u.testShots.length >= 6 && u.testCompletions == 1 && clean(u),
                        c.label + " 保持射击不误入换弹(shots=" + u.testShots.length + ",nudges=" + c.nudges + ")");
                }
            } else if (c.kind == "hurtReenter") {
                if (c.phase == 0 && u.testShots.length >= 2) {
                    u.手枪.value.shot = u.手枪弹匣容量;
                    u.手枪2.value.shot = u.手枪2弹匣容量;
                    c.shotsAtHurt = u.testShots.length;
                    c.hurtTicks = 0;
                    u.状态改变("被击");
                    c.phase = 1;
                } else if (c.phase == 1) {
                    if (u.状态 == "被击") {
                        c.hurtTicks++;
                        if (c.hurtTicks >= 2) c.cleanInHurt = c.cleanInHurt !== false && clean(u);
                    } else if (u.状态 == "双枪站立") {
                        c.hurtOk = u.testHurtCalls >= 1 && u.testCompletions == 1 && c.cleanInHurt === true;
                        u.状态改变("双枪攻击");
                        c.phase = 2;
                    }
                } else if (c.phase == 2 && u.状态 == "双枪站立") {
                    c.done = true;
                    check(c.hurtOk && u.testShots.length == c.shotsAtHurt
                        && u.手枪.value.shot == 0 && u.手枪2.value.shot == 0
                        && u.testCompletions == 2 && clean(u),
                        c.label + " 被击后双空重入直接换弹并回站立");
                }
            } else if (c.kind == "mobileOverlap") {
                if (u.状态 == "双枪攻击" && m != null) {
                    if (m._currentframe >= 50 && m._currentframe <= 81) c.sawStride = true;
                } else if (u.状态 == "双枪站立" && assetTicks > 20) {
                    c.done = true;
                    check(c.sawStride === true && u._x < 370 && u._x > 290
                        && u.testShots.length >= 6 && u.testCompletions == 1 && clean(u),
                        c.label + " 步态移动拉距并持续开火(x=" + Math.round(u._x) + ",shots=" + u.testShots.length + ")");
                }
            } else if (c.kind == "mobileWall") {
                if (u.状态 == "双枪站立" && assetTicks > 20) {
                    c.done = true;
                    check(u._x == 400 && u.testShots.length >= 6 && u.testCompletions == 1 && clean(u),
                        c.label + " 贴墙无法后撤仍正常开火(shots=" + u.testShots.length + ")");
                }
            } else if (c.kind == "mobileAdvance") {
                if (u.状态 == "双枪攻击" && m != null) {
                    if (m._currentframe >= 50 && m._currentframe <= 81) c.sawStride = true;
                } else if (u.状态 == "双枪站立" && assetTicks > 20) {
                    c.done = true;
                    check(c.sawStride === true && u._x > 75 && u._x < 160
                        && u.testShots.length >= 6 && u.testCompletions == 1 && clean(u),
                        c.label + " 慢步前压且速度受控(x=" + Math.round(u._x) + ",shots=" + u.testShots.length + ")");
                }
            } else if (c.kind == "mobileToReload") {
                if (u.状态 == "双枪攻击" && m != null) {
                    if (m._currentframe >= 50 && m._currentframe <= 81) c.sawStride = true;
                    if (m.换弹标签 === true) {
                        if (c.reloadX == undefined) c.reloadX = u._x;
                        else if (Math.abs(u._x - c.reloadX) > 0.1) c.movedInReload = true;
                    }
                } else if (u.状态 == "双枪站立" && assetTicks > 20) {
                    c.done = true;
                    check(c.sawStride === true && !c.movedInReload && c.reloadX != undefined
                        && u._x > 42 && u.手枪.value.shot == 0 && u.手枪2.value.shot == 0
                        && u.testCompletions == 1 && clean(u),
                        c.label + " 移动打空切站桩换弹且换弹期静止(x=" + Math.round(u._x) + ")");
                }
            } else if (c.kind == "death") {
                if (assetTicks >= 95) {
                    c.done = true;
                    var cf:Number = m._currentframe;
                    var frameOk:Boolean = c.endFrame > 0
                        ? (cf == c.endFrame)
                        : (cf == 74 || cf == 138 || cf == 170 || cf == 203 || cf == 272 || cf == 330 || cf == 373);
                    var gunsOk:Boolean = m != null && m.枪 != undefined && m.枪2 != undefined
                        && Math.abs(m.枪._x) <= 165 && Math.abs(m.枪._y) <= 25
                        && Math.abs(m.枪2._x) <= 165 && Math.abs(m.枪2._y) <= 25;
                    check(u.testDeaths == 1 && frameOk && gunsOk,
                        c.label + " 停帧=" + cf + " deaths=" + u.testDeaths
                        + " 枪=(" + Math.round(m.枪._x) + "," + Math.round(m.枪._y) + ")"
                        + " 枪2=(" + Math.round(m.枪2._x) + "," + Math.round(m.枪2._y) + ")");
                }
            }
            if (!c.done) allDone = false;
        }

        if (allDone || assetTicks >= 220) {
            if (!allDone) {
                for (var t:Number = 0; t < assetCases.length; t++) {
                    var tc:Object = assetCases[t];
                    if (!tc.done) {
                        var tu:MovieClip = tc.unit;
                        check(false, tc.label + " 超时未完成(状态=" + tu.状态
                            + ",f=" + tu.man._currentframe + ",reload=" + tu.man.换弹标签
                            + ",shots=" + tu.testShots.length + ",deaths=" + tu.testDeaths + ")");
                    }
                }
            }
            check(assetEffects > 0, "实播死亡动画触发火星/尘土/血雾特效");
            startBoundaryAssets();
        }
    }

    private static function startBoundaryAssets():Void {
        boundaryQueue = [
            {kind:"pause-reload", label:"实播 两手暂停后从原帧继续换弹", main:"M249", sub:"PKM机枪", mainRem:0, subRem:0,
                startX:240, targetX:400},
            {kind:"wall-cross", label:"实播 贴墙绕背等转向再开火", main:"M4A1", sub:"M4A1", mainRem:-1, subRem:-1,
                startX:400, targetX:380, maxX:400},
            {kind:"range-exit", label:"实播 541px 停火且不再消耗弹药", main:"M4A1", sub:"M4A1", mainRem:-1, subRem:-1,
                startX:400, targetX:940, minX:400, maxX:400},
            {kind:"stride", label:"实播 半速步态与起停换向", main:"M4A1", sub:"M4A1", mainRem:-1, subRem:-1,
                startX:40, targetX:400}
        ];
        startNextBoundary();
        if (!assetFinished) {
            assetDriver.onEnterFrame = function():Void { EnemyDualGunServiceTest.stepBoundaryAsset(); };
        }
    }

    private static function startNextBoundary():Void {
        _root.暂停 = false;
        if (boundaryCase != null && boundaryCase.unit._parent != undefined) dispose(boundaryCase.unit);
        boundaryCase = boundaryQueue.shift();
        if (boundaryCase != null) {
            assetVictim._x = boundaryCase.targetX;
            spawnRealCase(boundaryCase);
            boundaryCase.ticks = 0;
        } else {
            check(inventoryCalls == 0, "实播全流程不读取或扣除玩家库存");
            var hud:Object = _root.玩家信息界面.玩家必要信息界面;
            check(hud.子弹数 == 11 && hud.子弹数_2 == 22 && hud.弹夹数 == 33 && hud.弹夹数_2 == 44,
                "实播全流程不改玩家 HUD");
            finishRealAssets();
        }
    }

    private static function stepBoundaryAsset():Void {
        var c:Object = boundaryCase;
        if (++c.ticks > 170 || c.unit == null) {
            check(false, c.label + " 未完成，phase=" + c.phase + ", frame=" + c.unit.man._currentframe);
            startNextBoundary();
            return;
        }
        advanceClock();
        if (_root.暂停 !== true) EnhancedCooldownWheel.I().tick();
        var unit:MovieClip = c.unit;
        if (c.ticks == 2) {
            if (c.mainRem >= 0) unit.手枪.value.shot = unit.手枪弹匣容量 - c.mainRem;
            if (c.subRem >= 0) unit.手枪2.value.shot = unit.手枪2弹匣容量 - c.subRem;
            unit.状态改变("双枪攻击");
            return;
        }
        if (c.ticks < 2) return;

        var done:Boolean;
        switch (c.kind) {
            case "pause-reload": done = verifyPauseReload(c, unit); break;
            case "wall-cross": done = verifyWallCross(c, unit); break;
            case "range-exit": done = verifyRangeExit(c, unit); break;
            case "stride": done = verifyStride(c, unit); break;
        }
        if (done) startNextBoundary();
    }

    private static function boundaryResult(c:Object, ok:Boolean, details:String):Boolean {
        check(ok, c.label + " " + details);
        if (ok) trace("[enemy-dual-gun] " + c.kind + " PASS " + details);
        return true;
    }

    private static function verifyPauseReload(c:Object, unit:MovieClip):Boolean {
        var frame:Number = unit.man._currentframe;
        var main:Number = unit.手枪.value.shot;
        var sub:Number = unit.手枪2.value.shot;
        if (unit._x != c.startX || unit.testShots.length != 0) c.changedDuringReload = true;
        if (unit.状态 == "双枪站立") {
            return boundaryResult(c, c.phase == 4 && c.held === false && !c.changedDuringReload
                && c.firstPause < 28 && c.secondPause < 38 && c.mainRefilled === true
                && main == 0 && sub == 0 && unit.testCompletions == 1 && clean(unit),
                "pausedFrames=" + c.firstPause + "," + c.secondPause + " ammoSpent=" + main + "," + sub);
        }
        if (c.phase == 1 || c.phase == 3) {
            if (frame != c.heldFrame || main != c.heldMain || sub != c.heldSub
                    || unit.man.换弹标签 !== true || unit.__enemyDualGunSession.reloadFrame != c.heldFrame) {
                c.changedDuringReload = true;
            }
            if (++c.heldTicks >= 30) {
                _root.暂停 = false;
                c.held = false;
                c.phase++;
            }
            return false;
        }
        if ((c.phase == 0 && frame >= 25 && frame < 28)
                || (c.phase == 2 && frame >= 35 && frame < 38 && main == 0)) {
            if (c.phase == 0) c.firstPause = frame;
            else {
                c.secondPause = frame;
                c.mainRefilled = sub == unit.手枪2弹匣容量;
            }
            c.held = true;
            c.heldFrame = frame;
            c.heldMain = main;
            c.heldSub = sub;
            c.heldTicks = 0;
            _root.暂停 = true;
            c.phase++;
        }
        return false;
    }

    private static function verifyWallCross(c:Object, unit:MovieClip):Boolean {
        var session:Object = unit.__enemyDualGunSession;
        var shots:Array = unit.testShots;
        if (c.phase == 0 && session != null && unit.方向 == "左" && session.retreatBlockedTicks == 2) {
            assetVictim._x = unit._x + 48;
            c.turnAt = session.nextTurnAt;
            c.crossedAt = session.elapsed;
            c.oldShots = shots.length;
            c.phase = 1;
            return false;
        }
        if (c.phase == 1 && session != null && session.elapsed < c.turnAt && unit.方向 == "左") {
            c.waitedForTurn = true;
            if (shots.length != c.oldShots) c.badShot = true;
        }
        if (c.phase == 1 && shots.length >= c.oldShots + 2) {
            for (var i:Number = c.oldShots; i < shots.length; i++) {
                var shot:Object = shots[i];
                if (!(shot.targetDx > 0 && Math.cos(shot.angle * Math.PI / 180) > 0.9)) c.badShot = true;
            }
            return boundaryResult(c, c.crossedAt < c.turnAt && c.oldShots == 0 && c.waitedForTurn && !c.badShot
                && session.elapsed >= c.turnAt && unit.方向 == "右",
                "crossedAt=" + c.crossedAt + " turnAt=" + c.turnAt + " angle=" + shots[c.oldShots].angle);
        }
        return false;
    }

    private static function verifyRangeExit(c:Object, unit:MovieClip):Boolean {
        var session:Object = unit.__enemyDualGunSession;
        if (c.phase == 0 && session != null && unit.testShots.length >= 2) {
            c.goodAtLimit = unit.testShots[0].targetDx == 540 && unit.testShots[1].targetDx == 540;
            assetVictim._x = unit._x + 541;
            c.beforeExit = unit.testShots.length;
            c.exitMain = unit.手枪.value.shot;
            c.exitSub = unit.手枪2.value.shot;
            c.phase = 1;
        } else if (c.phase == 1) {
            if (session != null && _root.server.gameFrame > ShootCore.getCadence(unit, ShootCore.primaryParams).due) {
                c.sawDueShotWhileOut = true;
            }
            if (unit.状态 == "双枪站立") {
                return boundaryResult(c, c.goodAtLimit && c.sawDueShotWhileOut && unit.testShots.length == c.beforeExit
                    && unit.手枪.value.shot == c.exitMain && unit.手枪2.value.shot == c.exitSub
                    && unit.testCompletions == 1 && clean(unit),
                    "shotsAt540=" + c.beforeExit + " shotsAddedAt541=" + (unit.testShots.length-c.beforeExit));
            }
        }
        return false;
    }

    private static function verifyStride(c:Object, unit:MovieClip):Boolean {
        var session:Object = unit.__enemyDualGunSession;
        if (session == null) return false;
        var frame:Number = unit.man._currentframe;
        var phase:Number = session.strideAccum;
        if (c.lastElapsed != undefined && session.elapsed == c.lastElapsed + 1) {
            var delta:Number = (phase - c.lastPhase + 16 + 32) % 32 - 16;
            if (Math.abs(delta) > 0.501) c.phaseJump = true;
        }
        c.lastElapsed = session.elapsed;
        c.lastPhase = phase;
        if (c.phase == 0) {
            if (frame >= 82 && frame <= 113) c.entryLow = true;
            if (frame >= 114 && frame <= 145 && c.entryLow) c.entryHigh = true;
            if (frame >= 50 && frame <= 81) {
                c.entryElapsed = session.elapsed;
                c.entryPhase = phase;
                c.entryX = unit._x;
                c.phase = 1;
            }
        } else if (c.phase == 1 && session.elapsed >= c.entryElapsed + 18) {
            var elapsed:Number = session.elapsed - c.entryElapsed;
            c.measuredRate = (phase - c.entryPhase + 32) % 32 / elapsed;
            c.measuredSpeed = (unit._x - c.entryX) / elapsed;
            c.reverseX = unit._x;
            c.reverseElapsed = session.elapsed;
            assetVictim._x = unit._x + 54;
            c.phase = 2;
        } else if (c.phase == 2 && session.elapsed >= c.reverseElapsed + 8) {
            c.reversed = unit._x < c.reverseX && Math.abs(session.strideRate + 0.5) < 0.01;
            c.stopX = unit._x;
            assetVictim._x = unit._x + 175;
            c.phase = 3;
        } else if (c.phase == 3) {
            if (frame >= 114 && frame <= 145) c.exitHigh = true;
            if (frame >= 82 && frame <= 113 && c.exitHigh) c.exitLow = true;
            if (session.strideBlend == 0) {
                return boundaryResult(c, c.entryHigh && c.exitHigh && c.exitLow && c.reversed && !c.phaseJump
                    && Math.abs(c.measuredRate - 0.5) < 0.01 && Math.abs(c.measuredSpeed - 1.05) < 0.06
                    && frame < 17 && unit._x == c.stopX,
                    "poseStepsPerTick=" + c.measuredRate + " xPerTick=" + c.measuredSpeed + " stopFrame=" + frame);
            }
        }
        return false;
    }

    private static function finishRealAssets():Void {
        if (assetFinished) return;
        assetFinished = true;
        boundaryCase = null;
        boundaryQueue = null;
        if (assetDriver != null) {
            delete assetDriver.onEnterFrame;
            assetDriver.removeMovieClip();
            assetDriver = null;
        }
        if (assetCases != null) {
            for (var i:Number = 0; i < assetCases.length; i++) {
                var u:MovieClip = assetCases[i].unit;
                if (u != null && u._parent != undefined) dispose(u);
            }
        }
        if (assetLibrary != null) {
            assetLibrary.removeMovieClip();
            assetLibrary = null;
        }
        if (assetSaved != null) {
            _root.暂停 = assetSaved.pause;
            _root.gameworld = assetSaved.world;
            _root.控制目标 = assetSaved.control;
            _root.帧计时器 = assetSaved.clock;
            _root.server = assetSaved.server;
            _root.玩家信息界面 = assetSaved.hud;
            _root.子弹区域shoot传递 = assetSaved.sink;
            _root.GameInput = assetSaved.input;
            _root.初始化敌人模板 = assetSaved.initEnemy;
            _root.初始化思考标签 = assetSaved.initThink;
            _root.装备引用配置 = assetSaved.equipRef;
            _root.效果 = assetSaved.effect;
            _root.是否阴影 = assetSaved.shadow;
            _root.敌人函数.配置音效 = assetSaved.sound;
            ItemUtil.getTotal = assetSaved.stock;
            ItemUtil.singleContain = assetSaved.contain;
            ItemUtil.singleSubmit = assetSaved.submit;
        }
        finish();
    }
}
