import org.flashNight.arki.item.ItemUtil;
import org.flashNight.arki.bullet.BulletComponent.Init.BulletInitializer;
import org.flashNight.arki.unit.UnitComponent.Routing.*;

/** 真实 things0 容器和生产技能入口。库存及弹体提交端口使用隔离内存夹具。 */
class org.flashNight.arki.unit.UnitComponent.Routing.PistolSkillAdmissionTest {
    private static var world:MovieClip;
    private static var actor:MovieClip;
    private static var man:MovieClip;
    private static var driver:MovieClip;
    private static var spareWorld:MovieClip;
    private static var targetHost:MovieClip;
    private static var enemies:Array;
    private static var saved:Object;
    private static var current:Object;
    private static var cases:Array;
    private static var shots:Array;
    private static var purchases:Array;
    private static var undoPurchase:String;
    private static var roundsAtPause:Number;
    private static var pausedFrames:Number;
    private static var heldTick:Number;
    private static var index:Number;
    private static var age:Number;
    private static var stock:Number;
    private static var passed:Number;
    private static var failed:Number;

    private static function check(ok:Boolean, label:String):Void {
        if (ok) passed++;
        else { failed++; trace("[FAIL] PistolSkillAdmissionTest: " + label); }
    }

    public static function runAllTests():Void {
        passed = failed = 0;
        var initializer:Object = BulletInitializer;
        saved = {world:_root.gameworld, owner:_root.控制目标, pause:_root.暂停, ui:_root.玩家信息界面,
            save:_root.存档系统, route:_root.技能路由, shoot:_root.子弹区域shoot传递, effect:_root.技能函数.手枪搓招武器特效,
            timer:_root.帧计时器, sync:_root.技能函数.手枪搓招索敌准星同步,
            destroy:_root.技能函数.手枪搓招索敌准星销毁, getTotal:ItemUtil.getTotal, submit:ItemUtil.singleSubmit,
            item:_root.getItemData, bulletAttributes:initializer.attributeMap};
        initializer.attributeMap = {磁暴射线:{rayConfig:{}}};
        world = _root.createEmptyMovieClip("__pistolSkillWorld", _root.getNextHighestDepth());
        spareWorld = _root.createEmptyMovieClip("__pistolSkillOtherWorld", _root.getNextHighestDepth());
        _root.gameworld = world;
        _root.暂停 = false;
        _root.存档系统 = {dirtyMark:false};
        _root.玩家信息界面 = {玩家必要信息界面:{子弹数:-1}};
        _root.技能路由 = {动画完毕:noop};
        _root.技能函数.手枪搓招武器特效 = noop;
        _root.帧计时器 = {获取敌人缓存:fixtureEnemies};
        _root.技能函数.手枪搓招索敌准星同步 = noop;
        _root.技能函数.手枪搓招索敌准星销毁 = noop;
        _root.子弹区域shoot传递 = recordShot;
        _root.getItemData = itemData;
        ItemUtil.getTotal = available;
        ItemUtil.singleSubmit = purchase;

        checkSpaceAndRetirement();
        checkRangeTargets();
        checkFacingGuardRelease();
        cases = [
            {name:"empty-magazine", skill:"后撩上射", spent:33, cost:5, rounds:2, clip:true},
            {name:"insufficient-offhand", skill:"后撩上射2", spent:31, cost:3, rounds:2, clip:true, offhand:true},
            {name:"invalid-depth", skill:"后撩上射", spent:33, cost:5, rounds:0, invalid:true},
            {name:"no-spare", skill:"后撩上射", spent:33, cost:5, rounds:0, noSpare:true},
            {name:"factory-rejected", skill:"后撩上射", spent:0, cost:5, rounds:0, reject:true},
            {name:"pause-resume", skill:"后撩上射", spent:0, cost:5, rounds:2, pause:true},
            {name:"reload-strike", skill:"换弹打击", spent:33, cost:5, rounds:1, clip:true, capRounds:1},
            {name:"reload-strike-offhand", skill:"换弹打击2", spent:33, cost:3, rounds:1, clip:true, offhand:true, capRounds:1},
            {name:"native-ray", skill:"后撩上射", spent:0, ray:true},
            {name:"rear-shot", skill:"后射", spent:0, anyRounds:true},
            {name:"rear-shot-offhand", skill:"后射2", spent:0, anyRounds:true, offhand:true},
            {name:"back-jump-shot", skill:"后跳射击", spent:0, anyRounds:true},
            {name:"back-jump-shot-offhand", skill:"后跳射击2", spent:0, anyRounds:true, offhand:true},
            {name:"multi-hit", skill:"多重打击", spent:0, anyRounds:true},
            {name:"multi-hit-offhand", skill:"多重打击2", spent:0, anyRounds:true, offhand:true},
            {name:"multi-hit-main-retry", skill:"多重打击", spent:0,
                health:[40], order:[0,0], rejectAt:0},
            {name:"multi-hit-offhand-retry", skill:"多重打击2", spent:0, offhand:true,
                health:[40], order:[0,0], rejectAt:0},
            {name:"multi-hit-dual-retry", skill:"多重打击", spent:0, dual:true,
                health:[60,50], order:[0,0,1], rejectAt:0},
            {name:"multi-hit-dual-cap", skill:"多重打击2", spent:0, dual:true,
                health:[50,40,30,20,10], order:[0,1,2,3]},
            {name:"multi-hit-dead-middle", skill:"多重打击", spent:0,
                health:[30,20,10], order:[0,2], killAfterFirst:1},
            {name:"multi-hit-dead-tail", skill:"多重打击2", spent:0, offhand:true,
                health:[20,10], order:[0], killAfterFirst:1},
            {name:"multi-hit-area", skill:"多重打击", spent:0, dual:true, geometry:true,
                health:[60,50], order:[0,1]},
            {name:"multi-hit-area-offhand", skill:"多重打击2", spent:0, offhand:true, geometry:true,
                health:[60,50], order:[0,0,1], rejectAt:0},
            {name:"multi-hit-generation", skill:"多重打击2", spent:0, dual:true,
                health:[60,50,40], order:[0,2], replaceSecond:true},
            {name:"hunter", skill:"追猎射击", spent:0, regular:true},
            {name:"blossom", skill:"死亡绽放", spent:0, regular:true, reloads:1}
        ];
        index = -1;
        driver = _root.createEmptyMovieClip("__pistolSkillDriver", _root.getNextHighestDepth());
        driver.onEnterFrame = tick;
        nextCase();
    }

    private static function noop():Void {}
    private static function fixtureEnemies():Array { return enemies; }

    private static function addEnemy(x:Number, y:Number, z:Number, hp:Number):MovieClip {
        var target:MovieClip = targetHost.createEmptyMovieClip("target" + enemies.length, targetHost.getNextHighestDepth());
        target._x = x;
        target._y = y;
        target.Z轴坐标 = z;
        target.hp = hp;
        target.身高 = 175;
        enemies.push(target);
        return target;
    }

    private static function checkRangeOrder(results:Array, order:Array, label:String):Void {
        var matches:Boolean = results.length == order.length;
        for (var i:Number = 0; i < order.length && matches; i++) matches = results[i].敌人 === enemies[order[i]];
        check(matches, label);
    }

    private static function checkRangeTargets():Void {
        current = {spent:0};
        prepareActor(current);
        var skills:Object = _root.技能函数;
        var health:Array = [1,1,1,1,1,1,1,1,2,2,3,1];
        for (var i:Number = 0; i < health.length; i++) addEnemy(10 + i, 0, 200, health[i]);
        checkRangeOrder(skills.手枪搓招范围索敌(actor, 4, "前", 800), [10,8,9,3], "bounded top 4 keeps selection-swap ties");
        checkRangeOrder(skills.手枪搓招范围索敌(actor, 2, "前", 800), [10,8], "bounded top 2 keeps the earliest suffix tie");
        check(skills.手枪搓招范围索敌(actor, 0, "前", 800).length == health.length &&
            skills.手枪搓招范围索敌(actor, -1, "前", 800).length == health.length, "nonpositive caps return all candidates");

        enemies = [];
        addEnemy(480, 0, 840, 3);
        addEnemy(-480, 0, 840, 4);
        addEnemy(481, 0, 840, 10);
        addEnemy(0, 0, 200, 5);
        addEnemy(20, 0, NaN, 100);
        var front:Array = skills.手枪搓招范围索敌(actor, 4, "前", NaN);
        checkRangeOrder(front, [3,0], "right front includes x and radius boundaries, rejects NaN depth");
        check(front[1].距离 == 800 && front[0].距离 == 0, "returned distances are in pixels");
        checkRangeOrder(skills.手枪搓招范围索敌(actor, 2, "后", 800), [3,1], "rear half-plane shares x boundary");
        actor.方向 = "左";
        checkRangeOrder(skills.手枪搓招范围索敌(actor, 4, "前", 800), [3,1], "front half-plane follows facing");
        check(skills.手枪搓招范围索敌(actor, 4, "前", -1).length == 0, "negative radius admits no targets");

        enemies = [];
        addEnemy(0, -800, 1000, 12);
        addEnemy(0, -800, 1001, 20);
        addEnemy(0, 0, 200, 15);
        addEnemy(0, 0, 200, 8).浮空高度 = 50;
        addEnemy(0, -200, Infinity, 25);
        addEnemy(100, -20, 200, 19).状态 = "倒地";
        checkRangeOrder(skills.手枪搓招范围索敌(actor, 4, "上", 800), [0,3],
            "upper half-plane includes airborne and both range boundaries, rejects invalid depth");
        checkRangeOrder(skills.手枪搓招范围索敌(actor, 4, "下", 800), [5,2], "lower half-plane includes chest equality and prone height");
    }
    private static function prepareGuardUnit():MovieClip {
        var u:MovieClip = world.createEmptyMovieClip("__pistolGuardUnit", world.getNextHighestDepth());
        u.方向 = "右";
        u._xscale = 100;
        u._y = u.Z轴坐标 = 0;
        u.temp_y = 0;
        u.状态 = "战技";
        u.攻击模式 = "手枪";
        u.__手枪搓招容器名 = "后射";
        u.__手枪搓招启用枪1 = false;
        u.__手枪搓招启用枪2 = false;
        u.被动技能 = {};
        u.UpdateBigSmallState = noop;
        u.根据模式重新读取武器加成 = noop;
        u.动画完毕 = noop;
        return u;
    }
    private static function checkFacingGuardRelease():Void {
        var skills:Object = _root.技能函数;
        // 1. suppressOldManUnload releases active facing guard before wiping man.onUnload
        var u:MovieClip = prepareGuardUnit();
        skills.__job_挂载手枪搓招容器(u);
        check(u.锁定方向 === true && u.__手枪搓招方向守卫 != undefined && u.man != undefined,
            "mount acquires direction lock and facing guard");
        var firstMan:MovieClip = u.man;
        u.方向 = "左";
        u._xscale = -100;
        RoutingIntent.suppressOldManUnload(u);
        check(u.锁定方向 === undefined && u.__手枪搓招方向守卫 === undefined && u.方向 == "右" && u._xscale == 100,
            "suppressOldManUnload releases direction lock and restores original facing before clearing onUnload");
        firstMan.onUnload();
        check(u.锁定方向 === undefined, "cleared old man.onUnload stays a no-op after suppress");
        u.removeMovieClip();

        // 2. Chained mount without intermediate unlock preserves initial unlocked snapshot and stale firstMan cannot unlock secondMan
        u = prepareGuardUnit();
        skills.__job_挂载手枪搓招容器(u);
        firstMan = u.man;
        var firstUnload:Function = firstMan.onUnload;
        firstMan._name = "__staleMan";
        firstMan.swapDepths(99);
        delete firstMan.onUnload;
        firstMan.removeMovieClip();
        skills.__job_挂载手枪搓招容器(u);
        var secondMan:MovieClip = u.man;
        check(u.锁定方向 === true && u.__手枪搓招方向守卫 != undefined && u.__手枪搓招方向守卫.原锁存在 === false
            && secondMan.onUnload !== firstUnload,
            "chained pistol mount preserves original unlocked snapshot instead of capturing true");
        firstUnload.apply(firstMan);
        check(u.锁定方向 === true && u.__手枪搓招方向守卫 != undefined,
            "stale first man unload cannot prematurely release newer chained facing guard");
        secondMan.onUnload();
        check(u.锁定方向 === undefined && u.__手枪搓招方向守卫 === undefined,
            "active second man unload releases original unlocked facing state");
        u.removeMovieClip();

        // 3. Pre-existing foreign direction lock is preserved across release
        u = prepareGuardUnit();
        u.锁定方向 = true;
        skills.__job_挂载手枪搓招容器(u);
        u.man.onUnload();
        check(u.锁定方向 === true && u.__手枪搓招方向守卫 === undefined,
            "pre-existing foreign direction lock stays true when guard releases");
        u.removeMovieClip();

        // 4. RoutingLifecycle.completeAnimation releases active pistol facing guard cleanly
        u = prepareGuardUnit();
        skills.__job_挂载手枪搓招容器(u);
        RoutingLifecycle.completeAnimation(u.man, u, false);
        check(u.锁定方向 === undefined && u.__手枪搓招方向守卫 === undefined,
            "RoutingLifecycle.completeAnimation releases active pistol facing guard");
        u.removeMovieClip();
        shots = [];
        purchases = [];
    }
    private static function available():Number { return stock; }
    private static function itemData():Object { return {weapontype:"冲锋枪"}; }

    private static function purchase(name:String, amount:Number, reason:Object):Boolean {
        if (stock < amount) return false;
        stock -= amount;
        var point:MovieClip = current.offhand ? man.攻击点2 : man.攻击点1;
        purchases.push({frame:man._currentframe, validPoint:point._parent === man, amount:amount});
        if (undoPurchase == "point") {
            point.removeMovieClip();
            var replacement:MovieClip = man.createEmptyMovieClip("攻击点1", 2);
            check(point === replacement && replacement._parent === man, "FP20 same path rebinds the retired point reference");
        } else if (undoPurchase == "world") {
            _root.gameworld = spareWorld;
        }
        return true;
    }

    private static function recordShot(properties:Object):Object {
        if (properties.子弹种类.indexOf("近战") == 0) return {};
        var rejected:Boolean = current.reject === true || shots.length === current.rejectAt;
        var shot:Object = {frame:man._currentframe, kind:properties.子弹种类, count:properties.霰弹值, rejected:rejected,
            finite:isFinite(properties.shootX) && isFinite(properties.shootY) && isFinite(properties.shootZ)};
        if (current.order != undefined) {
            shot.slot = properties.声音;
            var point:MovieClip = shot.slot == "手枪2" ? man.攻击点2 : man.攻击点1;
            var control:MovieClip = man.攻击代码;
            shot.cursor = control.多重打击索敌顺序;
            shot.done = control.多重打击轮次完毕;
            shot.target = -1;
            if (current.geometry) {
                // 手绘框相对目标 X=[22,62], Y=[-43,-3]。独立代入真实枪口，验证夹点与仿射 Z。
                var travel:Number = (376-properties.shootX)/properties.速度X;
                var y:Number = properties.shootY+travel*properties.速度Y;
                for (var j:Number = 0; j < enemies.length; j++) {
                    if (Math.abs(y-(enemies[j]._y-39))<0.1) shot.target=j;
                }
                check(travel>0 && Math.abs(y*properties.ZY比例+properties.Z偏移-200)<0.1, "multi-hit real muzzle depth");
                if (shots.length>0 && !shots[shots.length-1].rejected) {
                    check(Math.abs(control.多重打击准星._x-376)<0.1
                        && Math.abs(control.多重打击准星._y-61)<0.1, "last accepted reticle follows corrected point");
                }
            } else {
                for (var i:Number = 0; i < enemies.length; i++) {
                    var aim:Object = _root.技能函数.手枪搓招锁定瞄准(point, enemies[i], properties.子弹速度, actor[shot.slot]);
                    if (aim != null && aim.角度 === properties.fixedRotation) { shot.target = i; break; }
                }
            }
            // Use a local reticle if this test SWF has no crosshair linkage.
            if (control.多重打击准星 == undefined) {
                control.多重打击准星 = world.createEmptyMovieClip("__pistolReticle", world.getNextHighestDepth());
            }
            shot.reticleTarget = control.多重打击准星代理.攻击目标;
            if (shots.length == 0 && current.killAfterFirst != undefined) enemies[current.killAfterFirst].hp = 0;
            if (shots.length == 0 && current.replaceSecond) enemies[1].dispatcher={};
        }
        shots.push(shot);
        return rejected ? null : {};
    }

    private static function prepareActor(test:Object):Void {
        if (actor != undefined) actor.removeMovieClip();
        actor = world.createEmptyMovieClip("__pistolSkillActor", world.getNextHighestDepth());
        actor.hp = 100;
        actor.技能等级 = 1;
        actor.身高 = 175;
        actor.方向 = "右";
        actor.Z轴坐标 = test.invalid ? NaN : 200;
        actor.攻击模式 = test.dual ? "双枪" : (test.offhand ? "手枪2" : "手枪");
        actor.手枪 = {name:"Glock 18", value:{name:"Glock 18", shot:test.offhand ? 7 : test.spent}};
        actor.手枪2 = {name:"Glock 18", value:{name:"Glock 18", shot:test.offhand || test.dual ? test.spent : 7}};
        actor.手枪弹匣容量 = actor.手枪2弹匣容量 = 33;
        actor.__手枪搓招启用枪1 = !test.offhand;
        actor.__手枪搓招启用枪2 = test.offhand === true || test.dual === true;
        actor.__手枪搓招发数1 = actor.__手枪搓招发数2 = test.capRounds;
        actor.被动技能 = {};
        actor.动画完毕 = noop;
        var slots:Array = test.dual ? ["手枪", "手枪2"] : [actor.攻击模式];
        for (var i:Number = 0; i < slots.length; i++) {
            actor[slots[i] + "属性"] = {capacity:33, reloadType:"magazine", clipname:"测试弹匣", interval:75, power:100,
                bullet:test.ray ? "磁暴射线" : "普通子弹", split:1, velocity:70, diffusion:0, bulletsize:15, impact:10,
                sound:slots[i]};
        }
        if (targetHost != undefined) targetHost.removeMovieClip();
        targetHost = world.createEmptyMovieClip("__pistolTargets", world.getNextHighestDepth());
        enemies = [];
        for (var j:Number = 0; test.health != undefined && j < test.health.length; j++) {
            var victim:MovieClip=addEnemy(350, 100 + 90 * j, 200, test.health[j]);
            victim.dispatcher={};
            if (test.geometry) {
                var area:MovieClip=victim.createEmptyMovieClip("area",1);
                area.beginFill(0xffffff);area.moveTo(22,-43);area.lineTo(62,-43);
                area.lineTo(62,-3);area.lineTo(22,-3);area.lineTo(22,-43);area.endFill();
            }
        }
        _root.控制目标 = actor._name;
        _root.玩家信息界面.玩家必要信息界面.子弹数 = -1;
        undoPurchase = "";
        stock = test.noSpare ? 0 : 1;
        shots = [];
        purchases = [];
    }

    private static function checkSpaceAndRetirement():Void {
        current = {spent:0};
        prepareActor(current);
        var skills:Object = _root.技能函数;
        var slot:Object = skills.预备技能枪槽(actor, "手枪");
        man = actor.createEmptyMovieClip("man", 1);
        actor.攻击模式 = "双枪";
        check(!skills.手枪搓招模式允许(actor), "dual-wield pose cannot admit a pistol skill");
        actor.攻击模式 = "手枪";
        check(skills.手枪搓招模式允许(actor), "single pistol with a valid slot admits a skill");
        var props:Object = {shootX:-32, shootY:0, shootZ:-8, 子弹威力:1, 子弹速度:0, 命中率:NaN, 子弹种类:"普通子弹"};
        var axes:Array = ["shootX", "shootY", "shootZ"];
        for (var i:Number = 0; i < axes.length; i++) {
            var key:String = axes[i];
            var value:Number = props[key];
            props[key] = NaN;
            check(!skills.发射技能枪弹(props, actor, "手枪", slot, 1), key + " NaN is rejected");
            props[key] = i % 2 == 0 ? Infinity : -Infinity;
            check(!skills.发射技能枪弹(props, actor, "手枪", slot, 1), key + " infinity is rejected");
            props[key] = value;
        }
        check(shots.length == 0 && actor.手枪.value.shot == 0, "invalid space has no factory call or ammo charge");
        check(skills.发射技能枪弹(props, actor, "手枪", slot, 1) && shots.length == 1 && actor.手枪.value.shot == 1,
            "finite negative positions and damage sentinels keep the original firing path");

        var mutations:Array = ["point", "world"];
        for (i = 0; i < mutations.length; i++) {
            current = {spent:33};
            prepareActor(current);
            man = actor.createEmptyMovieClip("man", 1);
            var control:MovieClip = man.createEmptyMovieClip("攻击代码", 1);
            var point:MovieClip = man.createEmptyMovieClip("攻击点1", 2);
            slot = skills.预备技能枪槽(actor, "手枪");
            man.手枪本次枪槽 = slot;
            man.手枪换弹 = fillMainSlot;
            check(skills.手枪搓招控制有效(control), "current owner before reload: " + mutations[i]);
            undoPurchase = mutations[i];
            check(skills.准备搓招枪弹(control, point, "手枪", slot, 5) == null,
                "discard pre-reload geometry after replacement: " + mutations[i]);
            check(purchases.length == 1 && actor.手枪.value.shot == 0 && shots.length == 0,
                "committed refill survives without firing or charging the shot: " + mutations[i]);
            _root.gameworld = world;
        }
    }

    private static function fillMainSlot():Void {
        _root.技能函数.装填技能枪槽(actor, "手枪", man.手枪本次枪槽, 5);
    }

    private static function nextCase():Void {
        current = cases[++index];
        if (current == undefined) { finish(); return; }
        age = pausedFrames = roundsAtPause = 0;
        prepareActor(current);
        var prefix:String = current.regular ? "技能容器-" : "手枪搓招容器-";
        man = actor.attachMovie(prefix + current.skill, "man", 1);
        check(man != undefined && man._totalframes > 2, "published timeline: " + current.name);
    }

    private static function tick():Void {
        ++age;
        if (current.pause && pausedFrames == 0 && shots.length == 1 && man.攻击代码 != undefined) {
            man.stop();
            _root.暂停 = true;
            roundsAtPause = shots.length;
            heldTick = man.攻击代码.当前已持续帧1;
            pausedFrames = 1;
            return;
        }
        if (_root.暂停 && current.pause) {
            if (++pausedFrames < 6) return;
            check(!isNaN(heldTick) && heldTick === man.攻击代码.当前已持续帧1 && shots.length == roundsAtPause && actor.手枪.value.shot == 5,
                "held timeline receives callbacks without advancing the firing clock or charging ammo");
            _root.暂停 = false;
            man.play();
            return;
        }
        var deadline:Number = man == undefined ? 100 : man._totalframes + 24;
        if (man != undefined && man._currentframe < man._totalframes && age < deadline) return;
        check(age < deadline && man != undefined, "timeline completes: " + current.name);
        checkResult();
        nextCase();
    }

    private static function checkResult():Void {
        var active:Object = current.offhand ? actor.手枪2 : actor.手枪;
        var inactive:Object = current.offhand ? actor.手枪 : actor.手枪2;
        if (!current.dual) check(inactive.value.shot == 7, "inactive slot stays unchanged: " + current.name);
        for (var i:Number = 0; i < shots.length; i++)
            check(shots[i].finite, "finite emitted geometry: " + current.name + " frame=" + shots[i].frame);
        if (current.clip) {
            check(purchases.length == 1 && purchases[0].validPoint && purchases[0].frame == shots[0].frame,
                "one refill after a valid point, at the first shot: " + current.name);
        } else {
            var reloads:Number = current.reloads == undefined ? 0 : current.reloads;
            check(purchases.length == reloads, "expected number of ammo purchases: " + current.name);
        }
        if (current.reject) {
            check(shots.length > 0 && active.value.shot == 0 && _root.玩家信息界面.玩家必要信息界面.子弹数 == -1,
                "factory rejection leaves the ammo and HUD untouched");
        } else if (current.order != undefined) {
            checkLockedShots();
        } else if (current.regular || current.anyRounds) {
            check(shots.length > 0 && active.value.shot > 0, "existing skill still fires and consumes ammo: " + current.name);
        } else if (current.ray) {
            check(shots.length > 0 && active.value.shot == shots.length && shots[0].kind == "磁暴射线",
                "native ray retains its type and one round per shot");
        } else {
            var start:Number = current.clip ? 0 : current.spent;
            check(shots.length == current.rounds && active.value.shot == start + current.rounds * current.cost,
                "expected rounds and typed ammo cost: " + current.name);
        }
        trace("PistolSkillAdmission case=" + current.name + " submissions=" + shots.length + " purchases=" + purchases.length
            + " spent=" + active.value.shot + " pausedFrames=" + pausedFrames);
    }

    private static function checkLockedShots():Void {
        var targets:Array = [];
        var mainSpent:Number = current.offhand ? 7 : 0;
        var offSpent:Number = current.offhand || current.dual ? 0 : 7;
        for (var i:Number = 0; i < shots.length; i++) {
            var shot:Object = shots[i];
            targets.push(shot.target);
            if (!shot.rejected) {
                if (shot.slot == "手枪2") offSpent += shot.count;
                else mainSpent += shot.count;
            }
        }
        check(targets.join(",") == current.order.join(","), "one successful shot per remaining target: " + current.name);
        check(actor.手枪.value.shot == mainSpent && actor.手枪2.value.shot == offSpent,
            "only accepted shots charge each slot: " + current.name);
        if (current.rejectAt === 0) {
            check(shots.length > 1 && shots[0].rejected && !shots[1].rejected && shots[1].cursor == 0 &&
                !shots[1].done && shots[1].reticleTarget == null, "first rejection keeps target and reticle pending: " + current.name);
            if (current.dual) {
                check(shots.length > 1 && shots[0].slot == "手枪" && shots[1].slot == "手枪2" &&
                    shots[0].frame == shots[1].frame, "second slot retries the same target in the same frame");
            }
        }
        check(world.__pistolReticle == undefined, "normal recovery unloads local reticle: " + current.name);
        trace("PistolSkillAdmission lockOrder=" + targets.join(",") + " mainSpent=" + mainSpent + " offSpent=" + offSpent);
    }

    private static function finish():Void {
        delete driver.onEnterFrame;
        driver.removeMovieClip();
        world.removeMovieClip();
        spareWorld.removeMovieClip();
        ItemUtil.getTotal = saved.getTotal;
        ItemUtil.singleSubmit = saved.submit;
        _root.gameworld = saved.world;
        _root.控制目标 = saved.owner;
        _root.暂停 = saved.pause;
        _root.存档系统 = saved.save;
        _root.玩家信息界面 = saved.ui;
        _root.技能路由 = saved.route;
        _root.子弹区域shoot传递 = saved.shoot;
        _root.getItemData = saved.item;
        var initializer:Object = BulletInitializer;
        initializer.attributeMap = saved.bulletAttributes;
        _root.技能函数.手枪搓招武器特效 = saved.effect;
        _root.帧计时器 = saved.timer;
        _root.技能函数.手枪搓招索敌准星同步 = saved.sync;
        _root.技能函数.手枪搓招索敌准星销毁 = saved.destroy;
        trace("PistolSkillAdmissionTest Tests Passed: " + passed);
        trace("PistolSkillAdmissionTest Tests Failed: " + failed);
        _root.pistolSkillAdmissionComplete();
    }
}
