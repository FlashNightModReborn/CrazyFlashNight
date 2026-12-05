import org.flashNight.arki.item.ItemUtil;
import org.flashNight.arki.bullet.BulletComponent.Init.BulletInitializer;

/** 真实 things0 容器和生产技能入口。库存及弹体提交端口使用隔离内存夹具。 */
class org.flashNight.arki.unit.UnitComponent.Routing.PistolSkillAdmissionTest {
    private static var world:MovieClip;
    private static var actor:MovieClip;
    private static var man:MovieClip;
    private static var driver:MovieClip;
    private static var spareWorld:MovieClip;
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
            find:_root.技能函数.手枪搓招范围索敌, sync:_root.技能函数.手枪搓招索敌准星同步,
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
        _root.技能函数.手枪搓招范围索敌 = noTargets;
        _root.技能函数.手枪搓招索敌准星同步 = noop;
        _root.技能函数.手枪搓招索敌准星销毁 = noop;
        _root.子弹区域shoot传递 = recordShot;
        _root.getItemData = itemData;
        ItemUtil.getTotal = available;
        ItemUtil.singleSubmit = purchase;

        checkSpaceAndRetirement();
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
            {name:"hunter", skill:"追猎射击", spent:0, regular:true},
            {name:"blossom", skill:"死亡绽放", spent:0, regular:true, reloads:1}
        ];
        index = -1;
        driver = _root.createEmptyMovieClip("__pistolSkillDriver", _root.getNextHighestDepth());
        driver.onEnterFrame = tick;
        nextCase();
    }

    private static function noop():Void {}
    private static function noTargets():Array { return []; }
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
        shots.push({frame:man._currentframe, kind:properties.子弹种类, count:properties.霰弹值,
            finite:isFinite(properties.shootX) && isFinite(properties.shootY) && isFinite(properties.shootZ)});
        return current.reject ? null : {};
    }

    private static function prepareActor(test:Object):Void {
        if (actor != undefined) actor.removeMovieClip();
        actor = world.createEmptyMovieClip("__pistolSkillActor", world.getNextHighestDepth());
        actor.hp = 100;
        actor.技能等级 = 1;
        actor.身高 = 175;
        actor.方向 = "右";
        actor.Z轴坐标 = test.invalid ? NaN : 200;
        actor.攻击模式 = test.offhand ? "手枪2" : "手枪";
        actor.手枪 = {name:"Glock 18", value:{name:"Glock 18", shot:test.offhand ? 7 : test.spent}};
        actor.手枪2 = {name:"Glock 18", value:{name:"Glock 18", shot:test.offhand ? test.spent : 7}};
        actor.手枪弹匣容量 = actor.手枪2弹匣容量 = 33;
        actor.__手枪搓招启用枪1 = !test.offhand;
        actor.__手枪搓招启用枪2 = test.offhand === true;
        actor.__手枪搓招发数1 = actor.__手枪搓招发数2 = test.capRounds;
        actor.被动技能 = {};
        actor.动画完毕 = noop;
        var traits:Object = {capacity:33, reloadType:"magazine", clipname:"测试弹匣", interval:75, power:100,
            bullet:test.ray ? "磁暴射线" : "普通子弹", split:1, velocity:70, diffusion:0, bulletsize:15, impact:10};
        actor[actor.攻击模式 + "属性"] = traits;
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
        check(inactive.value.shot == 7, "inactive slot stays unchanged: " + current.name);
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
        _root.技能函数.手枪搓招范围索敌 = saved.find;
        _root.技能函数.手枪搓招索敌准星同步 = saved.sync;
        _root.技能函数.手枪搓招索敌准星销毁 = saved.destroy;
        trace("PistolSkillAdmissionTest Tests Passed: " + passed);
        trace("PistolSkillAdmissionTest Tests Failed: " + failed);
        _root.pistolSkillAdmissionComplete();
    }
}
