import org.flashNight.neur.Event.EventDispatcher;
import org.flashNight.neur.ScheduleTimer.EnhancedCooldownWheel;
import org.flashNight.naki.RandomNumberEngine.LinearCongruentialEngine;
import org.flashNight.arki.unit.UnitComponent.Initializer.EventComponent.FireEventComponent;
import org.flashNight.arki.bullet.Factory.BulletFactory;
import org.flashNight.arki.bullet.BulletComponent.Chain.ChainGroup;
import org.flashNight.arki.bullet.BulletComponent.Chain.ChainUnitData;
import org.flashNight.arki.unit.Action.Shoot.WeaponFireCore;
import org.flashNight.arki.unit.Action.Shoot.WeaponAmmoRuntime;

/** 真实提交事件、游戏帧时钟、原 RNG 与生产纵向组装/补弹的定向回归。 */
class org.flashNight.arki.unit.Action.Shoot.WeaponSpreadRuntimeTest {
    private static var passed:Number;
    private static var failed:Number;
    private static var clock:Number;
    private static var actorId:Number;
    private static var bus:EventDispatcher;
    private static var actors:Array;
    private static var submitted:Array;
    private static var spans:Array;

    private static function check(ok:Boolean, label:String):Void {
        if (ok) passed++;
        else { failed++; trace("[TEST_FAIL] WeaponSpreadRuntimeTest: " + label); }
    }
    private static function close(actual:Number, expected:Number, label:String):Void {
        check(Math.abs(actual - expected) < 0.000001, label);
    }
    private static function copy(source:Object):Object {
        var target:Object = {};
        for (var key:String in source) target[key] = source[key];
        return target;
    }
    private static function actor():MovieClip {
        var unit:MovieClip = _root.gameworld.createEmptyMovieClip("spreadActor" + (++actorId), _root.gameworld.getNextHighestDepth());
        unit.状态 = "站立";
        unit.hp = 100;
        unit.Z轴坐标 = 0;
        unit.长枪 = {name:"测试枪", value:{shot:0}};
        unit.手枪 = {name:"同型号手枪", value:{shot:0}};
        unit.手枪2 = {name:"同型号手枪", value:{shot:0}};
        unit.长枪弹匣容量 = unit.手枪弹匣容量 = unit.手枪2弹匣容量 = 200;
        unit.长枪属性 = unit.手枪属性 = unit.手枪2属性 = {interval:100};
        unit.长枪数据 = unit.手枪数据 = unit.手枪2数据 = {weapontype:"突击步枪"};
        unit.dispatcher = new EventDispatcher();
        unit.enableShoot = true;
        FireEventComponent.initialize(unit);
        unit.man = unit.createEmptyMovieClip("man", unit.getNextHighestDepth());
        _root.控制目标 = unit._name;
        actors[actors.length] = unit;
        return unit;
    }
    private static function props(base:Number, moving:Number, type:String):Object {
        return {站立子弹散射度:base, 移动子弹散射度:moving, 子弹散射度:base,
            子弹种类:type, 子弹威力:1, 子弹速度:20, 霰弹值:1, 角度偏移:0};
    }
    private static function tick(count:Number):Void {
        for (var i:Number = 0; i < count; i++) {
            _root.帧计时器.当前帧数 = ++clock;
            if (!_root.暂停) _root.server.gameFrame++;
            bus.publish("frameUpdate", clock);
        }
    }
    private static function fire(unit:MovieClip, slot:String, p:Object, interval:Number):Boolean {
        unit.__pendingFireInterval = interval;
        return WeaponFireCore.executeShot(unit, slot, unit.man, p);
    }
    /** 纯观察者统计夹具：不发射、不消费弹药，不绕过共享射速门禁。 */
    private static function observe(unit:MovieClip, slot:String, p:Object, interval:Number):Number {
        p.发射间隔毫秒 = interval;
        delete p.发射计划帧数;
        return org.flashNight.arki.unit.Action.Shoot.WeaponSpreadRuntime.applyShot(unit, slot, unit[slot], p);
    }
    private static function density():Void {
        var unit:MovieClip = actor();
        var p:Object = props(10, 20, "普通子弹");
        for (var i:Number = 0; i < 5; i++) {
            if (i > 0) tick(3);
            check(fire(unit, "长枪", p, 100), "连续开火成功 " + i);
            close(p.武器扩散倍率, 0.6 + i * 0.1, "包含本次的密度 " + i);
            close(p.子弹散射度, 10, "原散射字段不连乘 " + i);
        }
        tick(3);
        fire(unit, "长枪", p, 100);
        close(p.武器扩散倍率, 1, "窗口左边界排除恰好15帧前的事件");
        check(unit.__weaponSpreadStates[0].total == 5, "满速稳态始终五次");
        tick(15);
        fire(unit, "长枪", p, 100);
        close(p.武器扩散倍率, 0.6, "停火500ms恢复首发");
        var first:Object = submitted[submitted.length - 1];
        tick(3);
        unit.man = unit.createEmptyMovieClip("man", unit.getNextHighestDepth());
        fire(unit, "长枪", props(10, 20, "普通子弹"), 100);
        close(submitted[submitted.length - 1].武器扩散倍率, 0.7, "动画重建保留历史");
        close(first.武器扩散倍率, 0.6, "已发子弹快照不追读下一发倍率");

        unit = actor(); p = props(10, 20, "普通子弹");
        fire(unit, "长枪", p, 100); tick(3); fire(unit, "长枪", p, 100); tick(3); fire(unit, "长枪", p, 100);
        tick(9); fire(unit, "长枪", p, 100);
        close(p.武器扩散倍率, 0.8, "三发后停300ms部分恢复");
        check(unit.__weaponSpreadStates[0].total == 3, "三发点射窗口计数");

        var intervals:Array = [466, 470, 499, 500, 501, 800];
        var expected:Array = [29/30, 1, 1, 1, 1, 1];
        for (i = 0; i < intervals.length; i++) {
            unit = actor(); p = props(10, 20, "普通子弹");
            fire(unit, "长枪", p, intervals[i]);
            close(p.武器扩散倍率, expected[i], "向上取整及500ms边界 " + intervals[i]);
        }
        unit = actor(); p = props(10, 20, "普通子弹");
        unit.长枪属性 = {interval:800};
        fire(unit, "长枪", p, 120);
        close(p.武器扩散倍率, 19/30, "本次配件/技能间隔戳优先于静态射速");
        close(p.发射间隔毫秒, 120, "事件消费前盖本次间隔戳");
        check(unit.__pendingFireInterval == 0, "间隔预置只消费一次");
    }
    private static function identityAndPause():Void {
        var unit:MovieClip = actor(); var p:Object = props(10, 20, "普通子弹");
        var a:Object = unit.长枪; var b:Object = {name:a.name, value:{shot:0}};
        observe(unit, "长枪", p, 100); tick(1);
        unit.长枪 = b; observe(unit, "长枪", p, 100);
        close(p.武器扩散倍率, 0.6, "同型号不同实际武器独立");
        unit.长枪 = a; observe(unit, "长枪", p, 100);
        close(p.武器扩散倍率, 0.7, "切回旧武器不刷新精度");
        unit.长枪 = {name:a.name, value:a.value}; observe(unit, "长枪", p, 100);
        close(p.武器扩散倍率, 0.8, "同value的包装重建保留身份");
        unit.手枪 = unit.长枪; observe(unit, "手枪", p, 100);
        close(p.武器扩散倍率, 0.9, "同实际武器换手仍保留历史");
        check(a.value.__weaponSpreadStates == undefined && a.__weaponSpreadStates == undefined,
            "物品和value不承接运行态记录");

        unit = actor(); p = props(10, 20, "普通子弹");
        observe(unit, "手枪", p, 100); observe(unit, "手枪", p, 100);
        close(p.武器扩散倍率, 0.7, "主手第二发");
        observe(unit, "手枪2", p, 100); close(p.武器扩散倍率, 0.6, "副手首发独立");
        observe(unit, "手枪2", p, 100); close(p.武器扩散倍率, 0.7, "副手第二发独立");
        _root.暂停 = true;
        var count:Number = unit.手枪.value.shot;
        check(!fire(unit, "手枪", p, 100), "暂停拒绝开火");
        check(unit.手枪.value.shot == count, "暂停不扣弹");
        tick(60); _root.暂停 = false;
        observe(unit, "手枪", p, 100); close(p.武器扩散倍率, 0.8, "暂停不恢复窗口");
        tick(15); observe(unit, "手枪", p, 100); close(p.武器扩散倍率, 0.6, "恢复后按活动游戏帧恢复");
        for (var i:Number = 0; i < 100; i++) observe(unit, "手枪2", p, 100);
        var states:Array = unit.__weaponSpreadStates;
        check(states[states.length - 1].buckets == 1 && states[states.length - 1].ticks.length == 15,
            "同帧大量提交合桶且存储有界");
        close(p.武器扩散倍率, 1, "同帧大量提交最多满扩散");
    }
    private static function failuresAndScope():Void {
        var unit:MovieClip = actor(); var p:Object = props(10, 20, "普通子弹");
        fire(unit, "长枪", p, 100);
        var shot:Number = unit.长枪.value.shot;
        unit.长枪弹匣容量 = shot;
        tick(3);
        check(!fire(unit, "长枪", p, 100), "冷却已到期后空仓拒绝");
        unit.长枪弹匣容量 = 200;
        unit.__pendingFireInterval = 100;
        var guardReached:Boolean = false;
        check(!WeaponFireCore.executeShot(unit, "长枪", unit.man, p, function():Boolean {
            guardReached = true;
            return false;
        }), "提交守卫拒绝");
        check(guardReached, "失败未推进预算，随后请求真实到达commitGuard");
        check(unit.长枪.value.shot == shot, "拒绝不扣弹");
        fire(unit, "长枪", p, 100); close(p.武器扩散倍率, 0.7, "失败不增加密度");
        tick(3); p.子弹威力 = NaN; fire(unit, "长枪", p, 100);
        tick(3); p.子弹威力 = 1; fire(unit, "长枪", p, 100); close(p.武器扩散倍率, 0.8, "无效弹道不增加密度");

        unit = actor(); p = props(10, 20, "普通子弹"); unit.状态 = "行走";
        fire(unit, "长枪", p, 100); close(p.子弹散射度, 20, "原移动散射字段不变");
        close(p.武器扩散倍率 * p.子弹散射度, 16, "基础10乘0.6，移动惩罚10保留");
        unit = actor(); p = props(10, 12, "普通子弹"); unit.状态 = "行走";
        fire(unit, "长枪", p, 100); close(p.武器扩散倍率 * p.子弹散射度, 8, "移动射击技能减少后的惩罚保留");
        unit = actor(); p = props(0, 10, "普通子弹"); unit.状态 = "行走";
        fire(unit, "长枪", p, 100); close(p.武器扩散倍率, 1, "零基础散布不削减移动惩罚");

        var excluded:Array = ["横向联弹-普通子弹", "横向拖尾联弹-小型导弹", "近战联弹", "喷火束", "普通弩箭", "小型导弹", "火焰集束爆炸"];
        for (var i:Number = 0; i < excluded.length; i++) {
            unit = actor(); p = props(10, 20, excluded[i]);
            fire(unit, "长枪", p, 100); close(p.武器扩散倍率, 1, "特殊弹种保持原行为 " + excluded[i]);
            check(unit.__weaponSpreadStates == undefined, "特殊弹种不记窗口 " + excluded[i]);
        }
        var slugs:Array = ["巴雷特子弹", "自锻独头弹"];
        for (i = 0; i < slugs.length; i++) {
            unit = actor(); p = props(10, 20, slugs[i]);
            fire(unit, "长枪", p, 100); close(p.武器扩散倍率, 0.6, "独头与反器材弹种享受首发收束 " + slugs[i]);
        }
        unit = actor(); p = props(10, 20, "普通子弹"); _root.控制目标 = "其他角色";
        fire(unit, "长枪", p, 100); close(p.武器扩散倍率, 1, "NPC保持原散布");
        check(unit.__weaponSpreadStates == undefined, "NPC不维护窗口");
    }
    /** 分数周期只改归一化单位；窗口中的旧发保留各自有效周期。 */
    private static function fractionalHistory():Void {
        var unit:MovieClip = actor();
        var p:Object = props(10, 20, "普通子弹");
        p.发射间隔毫秒 = 200; p.发射计划帧数 = 6;
        close(org.flashNight.arki.unit.Action.Shoot.WeaponSpreadRuntime.applyShot(unit, "长枪", unit.长枪, p),
            0.7, "分数合同首发按六帧理想周期记质量");
        tick(3); p.发射间隔毫秒 = 40; p.发射计划帧数 = 1;
        close(org.flashNight.arki.unit.Action.Shoot.WeaponSpreadRuntime.applyShot(unit, "长枪", unit.长枪, p),
            0.74, "变速不重解释先前200ms射击");
        tick(12); p.发射计划帧数 = 2;
        close(org.flashNight.arki.unit.Action.Shoot.WeaponSpreadRuntime.applyShot(unit, "长枪", unit.长枪, p),
            0.58, "500ms左边界逐桶移除周期质量");
        check(unit.__weaponSpreadStates[0].total == 2, "权重记录仍保留原始次数语义");
        unit = actor(); p = props(10, 20, "普通子弹");
        p.发射间隔毫秒 = 75; p.发射计划帧数 = 3;
        close(org.flashNight.arki.unit.Action.Shoot.WeaponSpreadRuntime.applyShot(unit, "长枪", unit.长枪, p),
            0.575, "75ms首发不再按100ms归一化");
        tick(3); p.发射计划帧数 = 2;
        close(org.flashNight.arki.unit.Action.Shoot.WeaponSpreadRuntime.applyShot(unit, "长枪", unit.长枪, p),
            0.65, "实际计划2帧与3帧不抖动密度权重");
        unit = actor(); p = props(10, 20, "普通子弹");
        p.发射间隔毫秒 = 15; p.发射计划帧数 = 1;
        close(org.flashNight.arki.unit.Action.Shoot.WeaponSpreadRuntime.applyShot(unit, "长枪", unit.长枪, p),
            0.5 + 1/30, "超帧频按完整提交上限饱和，联弹数量不参与密度");
    }

    private static function sampling():Void {
        var rng:LinearCongruentialEngine = LinearCongruentialEngine.getInstance();
        var originalSeed:Number = rng.captureState();
        var p:Object = {子弹散射度:1, 武器扩散倍率:0.6};
        var maximum:Number = 0;
        for (var i:Number = 0; i < 30; i++) {
            var seed:Number = rng.captureState();
            var original:Number = rng.randomOffset(1); var next:Number = rng.captureState();
            rng.restoreState(seed); var sampled:Number = BulletFactory.sampleScatterOffset(p);
            close(sampled, original * 0.6, "原整数抽样后缩放 " + i);
            check(rng.captureState() == next, "RNG消耗不增加 " + i);
            if (Math.abs(sampled) > maximum) maximum = Math.abs(sampled);
        }
        check(maximum <= 0.6, "1度基础的0.6倍率不会抽出1.4度");
        p = {子弹散射度:7}; seed = rng.captureState(); original = rng.randomOffset(7);
        rng.restoreState(seed); close(BulletFactory.sampleScatterOffset(p), original, "技能/非枪械未盖戳旁路保持原抽样");
        rng.restoreState(originalSeed);
    }
    private static function createUnit(group:ChainGroup, rotation:Number):ChainUnitData {
        var u:ChainUnitData = new ChainUnitData();
        u.x = u.y = 0; u.rot = rotation;
        u.sin = Math.sin(rotation * Math.PI / 180); u.cos = Math.cos(rotation * Math.PI / 180);
        group.单元体列表[group.单元体列表.length] = u;
        return u;
    }
    private static function vertical():Void {
        var unit:MovieClip = actor(); var p:Object = props(7, 17, "纵向机枪联弹-加强普通子弹");
        p.霰弹值 = 5; fire(unit, "长枪", p, 150);
        close(p.武器扩散倍率, 2/3, "五颗纵向联弹按一组计数");
        check(unit.__weaponSpreadStates[0].total == 1, "split不重复增加次数");
        var b:Object = copy(submitted[submitted.length - 1]);
        b._x = b._y = b._rotation = 0; b.xmov = 10;
        var group:ChainGroup = new ChainGroup(null, b, null, null);
        group.盒x = 7; group.盒y = -5; group.盒宽 = group.盒高 = 10;
        spans = [];
        var oldRandom:Function = _root.随机偏移;
        var oldCreate:Function = _root.联弹系统.生成单元体;
        var oldRender:Function = _root.联弹系统.渲染组;
        try {
            _root.随机偏移 = function(span:Number):Number { WeaponSpreadRuntimeTest.spans.push(span); return span; };
            _root.联弹系统.生成单元体 = createUnit;
            _root.联弹系统.渲染组 = function():Void {};
            group.render = _root.联弹系统.渲染组;
            _root.联弹系统.纵向联弹组装(group);
            close(group.武器扩散倍率, 2/3, "组装冻结倍率");
            b.武器扩散倍率 = 1;
            for (var i:Number = 0; i < 5; i++) {
                b._x += b.xmov;
                _root.联弹系统.纵向联弹更新(group);
            }
            check(group.count == 5 && group.补弹分子 == 4 && group.补弹分母 == 5, "补弹计数及节奏不变");
            close(b.子弹散射度, 7, "原散射字段保留");
            for (i = 0; i < group.单元体列表.length; i++) close(group.单元体列表[i].rot, 14/3, "首颗与补弹倍率一致 " + i);
            check(spans.length == 9, "首颗一次、补弹角度和间距各一次抽样");
            for (i = 1; i < spans.length; i += 2) {
                close(spans[i], 7, "角度仍按原整数半径抽样 " + i);
                close(spans[i + 1], 13 + (i - 1) / 2, "纵向间距随机半径保留 " + i);
            }
            var plans:Array = [3, 2, 2, 2, 3];
            for (var j:Number = 0; j < plans.length; j++) {
                var planned:Number = plans[j];
                var nextBullet:Object = copy(b);
                nextBullet.霰弹值 = 7;
                nextBullet.发射间隔毫秒 = 75;
                nextBullet.发射计划帧数 = planned;
                var nextGroup:ChainGroup = new ChainGroup(null, nextBullet, null, null);
                nextGroup.盒x = 7; nextGroup.盒y = -5; nextGroup.盒宽 = nextGroup.盒高 = 10;
                nextGroup.render = _root.联弹系统.渲染组;
                _root.联弹系统.纵向联弹组装(nextGroup);
                check(nextGroup.补弹分母 == planned && nextGroup.补弹分子 == 6,
                    "75ms计划帧逐发覆盖旧ceil分母 " + j);
                for (var k:Number = 1; k <= planned; k++) {
                    nextBullet._x += 10;
                    _root.联弹系统.纵向联弹更新(nextGroup);
                    check(nextGroup.count == 1 + Math.floor(k * 6 / planned), "分数周期整数补弹序列 " + j + "/" + k);
                }
                check(group.count == 5, "新组不重置前组补弹状态 " + j);
            }
        } finally {
            _root.随机偏移 = oldRandom;
            _root.联弹系统.生成单元体 = oldCreate;
            _root.联弹系统.渲染组 = oldRender;
        }
    }
    private static function ghostCommitAndHorizontal():Void {
        var unit:MovieClip = actor();
        unit.长枪弹匣容量 = 8;
        unit.长枪属性 = {interval:100,clipname:"fixture",overload:{chamber:1,ghost:1,ghostLimit:2}};
        unit.长枪数据 = {weapontype:"霰弹枪"};
        unit.被动技能 = {冲击连携:{启用:true}};
        unit.长枪.value = {shot:-2,ammoState:{v:1,capacity:8,chamber:0,ghost:2,reward:0,reserve:0,reserveName:"fixture"}};
        var p:Object = props(10,20,"横向联弹-普通子弹");
        p.霰弹值 = 3;
        fire(unit,"长枪",p,100);
        var first:Object = submitted[submitted.length-1];
        close(first.武器扩散倍率,1.5,"first ghost spread snapshots count before the committed round is consumed");
        close(unit.长枪.value.ammoState.ghost,1,"production processShot consumes one ghost source");
        tick(3); fire(unit,"长枪",p,100);
        close(submitted[submitted.length-1].武器扩散倍率,1.25,"second ghost uses remaining ratio");
        tick(3); fire(unit,"长枪",p,100);
        close(p.武器扩散倍率,1,"reused bullet template does not retain ghost spread");
        close(first.武器扩散倍率,1.5,"in-flight snapshot remains frozen");
        unit.长枪.value.shot=-1;unit.长枪.value.ammoState.ghost=1;unit.状态="行走";
        tick(3); fire(unit,"长枪",p,100);
        close(p.子弹散射度*p.武器扩散倍率,22.5,"ghost scales base spread while existing movement addition remains ten");
        var b:Object=copy(first);b._x=b._y=b._rotation=0;b.xmov=20;
        var group:ChainGroup=new ChainGroup(null,b,null,null);
        group.盒x=7;group.盒y=-5;group.盒宽=group.盒高=10;
        spans=[];
        var oldRandom:Function=_root.随机偏移;
        var oldCreate:Function=_root.联弹系统.生成单元体;
        var oldRender:Function=_root.联弹系统.渲染组;
        try {
            _root.随机偏移=function(span:Number):Number {WeaponSpreadRuntimeTest.spans.push(span);return span;};
            _root.联弹系统.生成单元体=createUnit;
            _root.联弹系统.渲染组=function():Void {};
            group.render=_root.联弹系统.渲染组;
            _root.联弹系统.横向联弹组装(group);
            check(group.单元体列表.length==3 && spans.length==3,"horizontal ghost pattern keeps pellet budget and random draw count");
            for(var i:Number=0;i<group.单元体列表.length;i++)close(group.单元体列表[i].rot,15,"horizontal pellet receives frozen multiplier "+i);
            close(b.子弹散射度,10,"raw diffusion reference remains unchanged");
            close(group.衰竭计数器,-3-3*(3+10)/25,"ghost angle penalty does not add a hidden decay penalty");
            b.武器扩散倍率=3;
            close(group.单元体列表[0].rot,15,"later weapon changes cannot alter already born pellet angle");
        } finally {
            _root.随机偏移=oldRandom;_root.联弹系统.生成单元体=oldCreate;_root.联弹系统.渲染组=oldRender;
        }
    }
    public static function runAllTests():Void {
        passed = failed = clock = actorId = 0; actors = []; submitted = [];
        var oldWorld:MovieClip = _root.gameworld; var oldClock:Object = _root.帧计时器;
        var oldTarget:String = _root.控制目标; var oldPaused = _root.暂停;
        var oldServer:Object = _root.server;
        var oldShoot:Function = _root.子弹区域shoot传递;
        var wheel:EnhancedCooldownWheel = EnhancedCooldownWheel.I(); var oldFrameMs:Number = wheel.每帧毫秒;
        var world:MovieClip = _root.createEmptyMovieClip("spreadTestWorld", _root.getNextHighestDepth());
        bus = new EventDispatcher();
        try {
            _root.gameworld = world; _root.帧计时器 = {eventBus:bus, 当前帧数:0};
            _root.server = {gameFrame:0};
            _root.暂停 = false; wheel.每帧毫秒 = 1000 / 30;
            _root.子弹区域shoot传递 = function(p:Object):Void { WeaponSpreadRuntimeTest.submitted.push(WeaponSpreadRuntimeTest.copy(p)); };
            density(); identityAndPause(); failuresAndScope(); fractionalHistory(); sampling(); vertical(); ghostCommitAndHorizontal();
        } catch (error:Error) {
            failed++; trace("[TEST_FAIL] WeaponSpreadRuntimeTest exception: " + error);
        } finally {
            for (var i:Number = 0; i < actors.length; i++) actors[i].dispatcher.destroy();
            bus.destroy(); world.removeMovieClip();
            _root.gameworld = oldWorld; _root.帧计时器 = oldClock; _root.控制目标 = oldTarget;
            _root.server = oldServer;
            _root.暂停 = oldPaused; _root.子弹区域shoot传递 = oldShoot; wheel.每帧毫秒 = oldFrameMs;
        }
        trace("WeaponSpreadRuntimeTest Tests Passed: " + passed);
        trace("WeaponSpreadRuntimeTest Tests Failed: " + failed);
    }
}
