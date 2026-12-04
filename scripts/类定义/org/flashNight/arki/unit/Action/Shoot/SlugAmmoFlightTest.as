import org.flashNight.arki.bullet.BulletComponent.Chain.ChainUnitManager;
import org.flashNight.arki.bullet.BulletComponent.Collider.AABBCollider;
import org.flashNight.arki.bullet.BulletComponent.Init.BulletInitializer;
import org.flashNight.arki.bullet.BulletComponent.Loader.AttributeLoader;
import org.flashNight.arki.bullet.BulletComponent.Loader.ChainBulletConfigResolver;
import org.flashNight.arki.bullet.BulletComponent.Queue.BulletQueueProcessor;
import org.flashNight.arki.bullet.BulletComponent.Utils.ShootingAngleCalculator;
import org.flashNight.arki.bullet.Factory.BulletFactory;
import org.flashNight.arki.component.Collider.ColliderFactoryRegistry;
import org.flashNight.arki.component.Damage.DamageCalculator;
import org.flashNight.arki.component.Damage.DamageManagerFactory;
import org.flashNight.arki.component.Damage.DamageResult;
import org.flashNight.arki.component.Shield.AdaptiveShield;
import org.flashNight.arki.component.StatHandler.DodgeHandler;
import org.flashNight.arki.item.equipment.EquipmentCalculator;
import org.flashNight.arki.item.equipment.EquipmentConfigManager;
import org.flashNight.arki.item.equipment.ModRegistry;
import org.flashNight.arki.unit.Action.Shoot.ShootInitCore;
import org.flashNight.arki.unit.Action.Shoot.WeaponFireCore;
import org.flashNight.arki.unit.UnitComponent.Initializer.EventComponent.FireEventComponent;
import org.flashNight.arki.unit.UnitComponent.Targetcache.FactionManager;
import org.flashNight.arki.unit.UnitComponent.Targetcache.TargetCacheManager;
import org.flashNight.gesh.object.ObjectUtil;
import org.flashNight.gesh.xml.XMLParser;
import org.flashNight.naki.RandomNumberEngine.PinkNoiseEngine;
import org.flashNight.neur.Event.EventDispatcher;

/** 独立 TestLoader。实装 XML、射击提交、现役弹体、碰撞和伤害结算，目标和闪避确定化。 */
class org.flashNight.arki.unit.Action.Shoot.SlugAmmoFlightTest {
    private static var passed:Number, failed:Number, inputIndex:Number, phase:Number;
    private static var weapons:Object, mods:Array, actions:Array, calculations:Array, hits:Array, kills:Array;
    private static var controlCases:Array, controlIndex:Number, controlTries:Number, controlProps:Object;
    private static var world:MovieClip, library:MovieClip, codexLibrary:MovieClip, driver:MovieClip, shooter:MovieClip, muzzle:MovieClip;
    private static var loader:MovieClipLoader, codexLoader:MovieClipLoader, loadedSwfs:Number, cache:Object, fired:Object, precheck:Function;
    private static var calculateDamage:Function, template:Object, targetA:MovieClip;
    private static var firstPower:Number;
    private static var host:String = "雷明登870警用型";

    private static function check(ok:Boolean, label:String):Void {
        if (ok) passed++;
        else { failed++; trace("[TEST_FAIL] SlugAmmoFlightTest: " + label); }
    }

    public static function runAllTests():Void {
        passed = failed = inputIndex = phase = 0;
        weapons = {}; mods = [];
        loadInput();
    }

    private static function loadInput():Void {
        var files:Array = ["武器_长枪_霰弹枪.xml", "武器_长枪_反器材武器.xml",
            "equipment_mods/中等材料_枪械专用.xml", "bullets_cases.xml"];
        if (inputIndex >= files.length) { setup(); return; }
        var file:String = files[inputIndex++];
        var xml:XML = new XML();
        xml.ignoreWhite = true;
        xml.onLoad = function(ok:Boolean):Void {
            SlugAmmoFlightTest.check(ok, "load " + file);
            if (!ok) { SlugAmmoFlightTest.finish(); return; }
            var data:Object = XMLParser.parseXMLNode(this.firstChild);
            if (file == "bullets_cases.xml") SlugAmmoFlightTest.loadBulletAttributes(data);
            var items:Array = XMLParser.configureDataAsArray(data.item);
            for (var i:Number = 0; i < items.length; i++) SlugAmmoFlightTest.weapons[items[i].name] = items[i];
            SlugAmmoFlightTest.mods = SlugAmmoFlightTest.mods.concat(XMLParser.configureDataAsArray(data.mod));
            SlugAmmoFlightTest.loadInput();
        };
        xml.load("../data/items/" + file);
    }

    private static function loadBulletAttributes(data:Object):Void {
        var resolved:Object = {attributeData:{}, shellData:{}, movementData:{}};
        var entries:Array = XMLParser.configureDataAsArray(data.bullet);
        var parser:AttributeLoader = new AttributeLoader();
        for (var i:Number = 0; i < entries.length; i++) {
            var attrs:Object = parser.load(entries[i]);
            if (attrs != null) resolved.attributeData[entries[i].name] = attrs;
        }
        ChainBulletConfigResolver.resolve(data, resolved);
        var init:Object = BulletInitializer;
        init.attributeMap = resolved.attributeData;
    }

    private static function setup():Void {
        ModRegistry.loadModData(mods);
        _root.暂停 = false;
        _root.帧计时器 = {当前帧数:0, 帧率:30, 毫秒每帧:1000/30, eventBus:new EventDispatcher()};
        _root.Xmin = _root.Ymin = -1000;
        _root.Xmax = _root.Ymax = 1000;
        _root.collisionLayer = {hitTest:function():Boolean { return false; }};
        _root.随机偏移 = function():Number { return 0; };
        _root.对象浅拷贝 = function(source:Object):Object {
            var copy:Object = {};
            ObjectUtil.copyProperties(source, copy);
            return copy;
        };
        _root.效果 = _root.播放音效 = _root.发布消息 = function():Void {};
        var targets:Object = TargetCacheManager;
        targets.acquireEnemyCache = function():Object { return SlugAmmoFlightTest.cache; };
        var dodge:Object = DodgeHandler;
        dodge.calcDodgeResult = function():Object { return {}; };
        dodge.calculateDodgeState = function(target:MovieClip):String {
            return target.fixtureMiss ? "躲闪" : "未躲闪";
        };
        var damage:Object = DamageCalculator;
        calculateDamage = damage.calculateDamage;
        damage.calculateDamage = measureDamage;

        FactionManager.initialize();
        BulletQueueProcessor.initialize();
        ColliderFactoryRegistry.init();
        DamageManagerFactory.init();
        PinkNoiseEngine.getInstance();
        DamageResult.getIMPACT().triggerDisplay = function():Void {};
        DamageResult.getIMPACT_CHAIN().triggerDisplay = function():Void {};
        world = _root.createEmptyMovieClip("__slugWorld", _root.getNextHighestDepth());
        world._visible = false;
        _root.gameworld = world;
        library = world.createEmptyMovieClip("bulletLibrary", 1);
        codexLibrary = world.createEmptyMovieClip("codexBulletLibrary", 3);
        world.子弹区域 = codexLibrary;
        shooter = world.createEmptyMovieClip("shooter", 2);
        shooter.等级 = 33;
        shooter.hp = shooter.hp满血值 = 10000;
        shooter.是否为敌人 = false;
        shooter.命中率 = 10000;
        shooter.伤害加成 = 0;
        shooter.方向 = "右";
        shooter.Z轴坐标 = 0;
        shooter.状态 = "长枪站立";
        shooter.攻击模式 = "长枪";
        shooter.被动技能 = {};
        shooter.enableShoot = true;
        shooter.dispatcher = new EventDispatcher();
        shooter.dispatcher.subscribe("enemyKilled", recordKill, shooter);
        FireEventComponent.initialize(shooter);
        muzzle = shooter.createEmptyMovieClip("muzzle", 1);
        muzzle._y = -75;
        _root.子弹区域shoot传递 = spawn;

        driver = _root.createEmptyMovieClip("__slugDriver", _root.getNextHighestDepth());
        loadedSwfs = 0;
        var onSwfReady:Function = function(mc:MovieClip):Void {
            mc.stop();
            SlugAmmoFlightTest.onLibraryReady();
        };
        var onSwfError:Function = function(mc:MovieClip, code:String):Void {
            SlugAmmoFlightTest.check(false, "load owner SWF " + code);
            SlugAmmoFlightTest.finish();
        };
        loader = new MovieClipLoader();
        loader.addListener({onLoadInit:onSwfReady, onLoadError:onSwfError});
        codexLoader = new MovieClipLoader();
        codexLoader.addListener({onLoadInit:onSwfReady, onLoadError:onSwfError});
        check(loader.loadClip("../flashswf/arts/原版素材库-子弹.swf", library), "request the live stock bullet library");
        check(codexLoader.loadClip("../flashswf/arts/new/Codex专用素材.swf", codexLibrary), "request the live Codex bullet library");
    }

    private static function onLibraryReady():Void {
        if (++loadedSwfs >= 2) begin();
    }

    private static function begin():Void {
        ChainUnitManager.getLayer().onEnterFrame = null;
        actions = [startSlug, sameFrame, nextFrame, fireNextShot, nextShot,
            wallPinHotStart, wallPinHotCheck, wallPinColdStart, wallPinColdCheck,
            wallOobStart, wallOobCheck];
        controlIndex = 0;
        controlCases = [
            {name:"雷明登870双态型", mods:[], nativeSlug:true, bullet:"巴雷特子弹", label:"native870"},
            {name:"M82A1加强版", mods:[], nativeSlug:false, bullet:"巴雷特子弹", label:"barrett"},
            {name:host, mods:[], nativeSlug:false, bullet:"横向联弹-普通子弹", label:"buckshot"},
            {name:host, mods:["八门金锁镇暴弹"], nativeSlug:false, bullet:"镇暴射线", label:"goldRay"}
        ];
        for (var i:Number = 0; i < controlCases.length; i++) actions.push(startControl, finishControl);
        driver.onEnterFrame = function():Void { SlugAmmoFlightTest.advance(); };
    }

    private static function advance():Void {
        try {
            _root.帧计时器.当前帧数++;
            actions[phase++]();
            if (phase >= actions.length) finish();
        } catch (error:Object) {
            check(false, "scenario exception " + error);
            finish();
        }
    }

    private static function equip(name:String, installed:Array, nativeSlug:Boolean):Object {
        var value:Object = {level:1, mods:installed, slugMode:nativeSlug, shot:0, reloadCount:0};
        var item:Object = EquipmentCalculator.calculatePure(weapons[name], value,
            EquipmentConfigManager.getFullConfig(), ModRegistry.getModDict());
        shooter.长枪 = {name:name, value:value};
        shooter.长枪数据 = item;
        shooter.长枪属性 = item.data;
        shooter.长枪弹匣容量 = item.data.capacity;
        return ShootInitCore.generateBulletProps(shooter, "长枪", item.data, {});
    }

    private static function spawn(props:Object):Object {
        var angle:Number = ShootingAngleCalculator.calculate(props, shooter);
        BulletFactory.prepareBulletData(props, shooter);
        fired = BulletFactory.createBullet(props, shooter, angle);
        precheck = fired.onEnterFrame;
        delete fired.onEnterFrame;
        return fired;
    }

    private static function fire(props:Object):Object {
        fired = null;
        precheck = null;
        var shots:Number = shooter.长枪.value.shot;
        check(WeaponFireCore.executeShot(shooter, "长枪", muzzle, props)
            && shooter.长枪.value.shot == shots+1, "production trigger commits one round");
        check(fired != null && fired !== props, "production factory made a distinct projectile");
        check(isFinite(fired._x) && isFinite(fired._y) && isFinite(fired.Z轴坐标), "shot has real muzzle coordinates");
        return fired;
    }

    private static function centerOfShot():Object {
        // 巴雷特首帧与命中后时间轴的 area 有不同偏移。按当前真实形状布置静止敌人。
        var rect:Object = fired.area ? fired.area.getRect(world) : null;
        if (rect.xMax > rect.xMin && rect.yMax > rect.yMin) {
            return {x:(rect.xMin+rect.xMax)/2, y:(rect.yMin+rect.yMax)/2};
        }
        return {x:fired._x+16, y:fired._y};
    }

    private static function target(name:String, x:Number, y:Number, hp:Number):MovieClip {
        var unit:MovieClip = world.createEmptyMovieClip(name, world.getNextHighestDepth());
        unit._x = x;
        unit._y = y+75;
        unit.Z轴坐标 = fired.Z轴坐标;
        unit.中心高度 = 75;
        unit.等级 = 33;
        unit.hp = unit.hp满血值 = hp;
        unit.是否为敌人 = true;
        unit.躲闪率 = 1;
        unit.防御力 = 100;
        unit.damageTakenMultiplier = 1;
        unit.魔法抗性 = {基础:0, 热:0};
        unit.shield = AdaptiveShield.createDormant("slug-fixture");
        unit.dispatcher = new EventDispatcher();
        unit.dispatcher.subscribe("hit", recordHit, unit);
        var area:MovieClip = unit.createEmptyMovieClip("area", 1);
        area.beginFill(0xffffff);
        area.moveTo(-24, -110); area.lineTo(24, -110); area.lineTo(24, -40);
        area.lineTo(-24, -40); area.lineTo(-24, -110); area.endFill();
        unit.aabbCollider = new AABBCollider(0,0,0,0);
        return unit;
    }

    private static function updateCache(units:Array):Void {
        var left:Array = [], right:Array = [], upper:Array = [];
        var maxRight:Number = -Infinity;
        for (var i:Number = 0; i < units.length; i++) {
            var bounds:AABBCollider = units[i].aabbCollider;
            bounds.updateFromUnitArea(units[i]);
            left.push(bounds.left); right.push(bounds.right);
            maxRight = Math.max(maxRight, bounds.right);
            upper.push(maxRight);
        }
        cache = {data:units, leftValues:left, rightValues:right, rightMaxValues:upper};
    }

    private static function measureDamage(bullet:Object, source:MovieClip, receiver:MovieClip, mult:Number, dodge:String):Object {
        var power:Number = bullet.子弹威力;
        var result:Object = calculateDamage.call(DamageCalculator, bullet, source, receiver, mult, dodge);
        calculations.push({target:receiver._name, power:power, miss:result.dodgeStatus == "MISS",
            invulnerable:result === DamageResult.NULL, frame:_root.帧计时器.当前帧数});
        return result;
    }

    private static function recordHit(unit:MovieClip, source:MovieClip, bullet:Object, cr:Object, result:Object):Void {
        hits.push({target:unit._name, power:bullet.子弹威力, invulnerable:result === DamageResult.NULL});
    }

    private static function recordKill(unit:MovieClip, bullet:Object):Void {
        kills.push({target:unit._name, power:bullet.子弹威力});
    }

    private static function resolve(units:Array):Void {
        updateCache(units);
        calculations = []; hits = []; kills = [];
        ChainUnitManager.tick();
        if (precheck != null) precheck.call(fired);
        BulletQueueProcessor.processQueue();
        trace("SlugAmmoFlight " + fired.子弹种类 + " frame=" + _root.帧计时器.当前帧数
            + " checks=" + calculations.length + " hit=" + hits.length + " kill=" + kills.length);
    }

    private static function see(row:Object, unit:MovieClip, scale:Number, message:String):Void {
        check(row.target == unit._name && Math.abs(row.power - firstPower * scale) < 0.00001,
            message + " target=" + row.target + " actualPower=" + row.power);
    }

    private static function startSlug():Void {
        world.子弹区域 = codexLibrary;
        template = equip(host, ["独头弹"], false);
        firstPower = template.子弹威力;
        fire(template);
        check(fired._parent === codexLibrary && fired.子弹种类 == "自锻独头弹", "actual self-forged slug export from installed mod");
        check(fired.slugHitPowerRetention === 0.75 && firstPower == 1120, "power and plugin provenance from XML");
        check(fired.visual != null && fired.visual._currentframe == 1 && fired.__slugHeatStage === undefined,
            "fresh slug visual starts at T0 frame 1");
    }

    private static function sameFrame():Void {
        var center:Object = centerOfShot();
        targetA = target("first", center.x, center.y, 100000);
        var miss:MovieClip = target("dodged", center.x+3, center.y, 100000);
        miss.fixtureMiss = true;
        var invulnerable:MovieClip = target("invulnerable", center.x+6, center.y, 100000);
        invulnerable.无敌 = true;
        var targetB:MovieClip = target("second", center.x+9, center.y, 100000);
        resolve([targetA, miss, invulnerable, targetB]);
        check(calculations.length == 4 && hits.length == 3, "four same-frame contacts with three hit events");
        see(calculations[0], targetA, 1, "first settlement");
        see(hits[0], targetA, 1, "first hit event sees original power");
        see(calculations[1], miss, 0.75, "MISS attempts at second-hit power");
        check(calculations[1].miss && miss.hp == 100000, "resolved MISS left HP intact");
        see(calculations[2], invulnerable, 0.75, "invulnerable contact consumes no hit");
        check(calculations[2].invulnerable && hits[1].invulnerable && invulnerable.hp == 100000,
            "invulnerable geometric hit retained its event without damage");
        see(calculations[3], targetB, 0.75, "second valid settlement despite rejected contacts");
        see(hits[2], targetB, 0.75, "second hit event observes second-hit power");
        check(targetA.hp < 100000 && targetB.hp < 100000, "real damage applied to both valid targets");
        check(fired.__slugHeatStage == 3 && fired.visual._currentframe == 3,
            "two valid hits advance visual to T2 frame 3 while MISS and invulnerable skip cooling");
    }

    private static function nextFrame():Void {
        check(fired.visual != null && fired.visual._currentframe == 3,
            "entering vanish timeline preserves heat stage without resetting visual child");
        var center:Object = centerOfShot();
        targetA._x = center.x;
        targetA._y = center.y+75;
        targetA.Z轴坐标 = fired.Z轴坐标;
        var targetC:MovieClip = target("fourth", center.x+4, center.y, 1);
        resolve([targetA, targetC]);
        check(calculations.length == 2 && hits.length == 2 && kills.length == 1, "two more settlements on the next frame");
        see(calculations[0], targetA, 0.5625, "repeat the same target on a later frame");
        see(calculations[1], targetC, 0.421875, "fourth valid target");
        see(hits[1], targetC, 0.421875, "lethal hit event sees fourth-hit power");
        see(kills[0], targetC, 0.421875, "kill consumer sees fourth-hit power");
        check(fired.子弹威力 == firstPower * 0.31640625 && template.子弹威力 == firstPower,
            "only the live projectile lost power");
        check(fired.__slugHeatStage == 5 && fired.visual._currentframe == 5,
            "four valid hits advance and clamp visual to quenched T4 frame 5");
        fired.removeMovieClip();
    }

    private static function fireNextShot():Void {
        fire(template);
    }

    private static function nextShot():Void {
        var center:Object = centerOfShot();
        var receiver:MovieClip = target("fresh", center.x, center.y, 100000);
        resolve([receiver]);
        see(calculations[0], receiver, 1, "new shot reusing the same firing template starts at full power");
        check(fired.__slugHeatStage == 2 && fired.visual._currentframe == 2,
            "new shot starts fresh at T0 and steps to T1 after one valid hit");
        fired.removeMovieClip();
    }

    private static function wallPinHotStart():Void {
        fire(template);
        fired._x = 120;
        fired.Z轴坐标 = 0;
        fired._rotation = 180;
        fired.onEnterFrame = function():Void {};
        fired.stateFlags |= 32;
        fired.gotoAndPlay("消失");
    }

    private static function wallPinHotCheck():Void {
        var worldSmokeRot:Number = (fired._rotation + fired.hotSmoke._rotation) % 360;
        check(fired._parent === codexLibrary && fired._currentframe >= 18,
            "in-bounds map hit enters wall-pinning tail");
        check(fired.xmov == 0 && fired.ymov == 0 && fired.onEnterFrame == undefined && fired.area == undefined,
            "wall-pinning halts motion, removes precheck, and drops hitbox");
        check(fired.hotSmoke != null && fired.hotSmoke._visible === true && Math.abs(worldSmokeRot) < 0.01,
            "hot wall-pin keeps smoke visible and counter-rotated upward for left-facing shots");
        fired.removeMovieClip();
    }

    private static function wallPinColdStart():Void {
        fire(template);
        fired._x = 120;
        fired.Z轴坐标 = 0;
        fired.__slugHeatStage = 4;
        fired.stateFlags |= 32;
        fired.gotoAndPlay("消失");
    }

    private static function wallPinColdCheck():Void {
        check(fired._parent === codexLibrary && fired._currentframe >= 18,
            "cooled in-bounds map hit still enters wall-pinning tail");
        check(fired.hotSmoke != null && fired.hotSmoke._visible === false,
            "cooled slug hides hot smoke on wall impact");
        fired.removeMovieClip();
    }

    private static function wallOobStart():Void {
        fire(template);
        fired._x = _root.Xmax + 80;
        fired.Z轴坐标 = 0;
        fired.stateFlags |= 32;
        fired.gotoAndPlay("消失");
    }

    private static function wallOobCheck():Void {
        check(fired._parent == undefined, "out-of-bounds map hit removes projectile immediately");
    }

    private static function startControl():Void {
        world.子弹区域 = library;
        var control:Object = controlCases[controlIndex];
        controlTries = 0;
        controlProps = equip(control.name, control.mods, control.nativeSlug);
        fire(controlProps);
    }

    private static function finishControl():Void {
        var control:Object = controlCases[controlIndex];
        var suffix:String = control.label;
        var shot:Object = fired;
        var shotName:String = shot.子弹种类;
        var center:Object = centerOfShot();
        var a:MovieClip = target("controlA"+suffix, center.x, center.y, 1000000);
        var b:MovieClip = target("controlB"+suffix, center.x+9, center.y, 1000000);
        resolve([a,b]);
        if (calculations.length == 0 && shotName != undefined && ++controlTries < 4) {
            a.removeMovieClip(); b.removeMovieClip();
            phase--;
            return;
        }
        controlIndex++;
        check(shotName == control.bullet && controlProps.slugHitPowerRetention === undefined &&
            shot.slugHitPowerRetention === undefined, suffix + " projectile and provenance control");
        check(calculations.length >= 1 && (a.hp < 1000000 || b.hp < 1000000), suffix + " settled real damage");
        for (var i:Number = 0; i < calculations.length; i++) {
            check(calculations[i].power == controlProps.子弹威力, suffix + " settlement retains its power");
        }
        if (typeof shot.removeMovieClip == "function") shot.removeMovieClip();
        ChainUnitManager.resetAll();
        BulletQueueProcessor.reset();
    }

    private static function finish():Void {
        delete driver.onEnterFrame;
        if (world != null) world.removeMovieClip();
        trace("SlugAmmoFlightTest Tests Passed: " + passed);
        trace("SlugAmmoFlightTest Tests Failed: " + failed);
        _root.slugAmmoFlightComplete();
    }
}
