import org.flashNight.arki.unit.UnitComponent.Targetcache.SortedUnitCache;
import org.flashNight.arki.unit.UnitAI.combat.strategies.ApproachLaneStrategy;
import org.flashNight.arki.unit.UnitAI.combat.strategies.SkillCandidateStrategy;
import org.flashNight.arki.merc.HumanoidTrial;
import org.flashNight.arki.component.Damage.CritResolver;
import org.flashNight.arki.unit.UnitAI.combat.IncomingFire;
import org.flashNight.arki.unit.UnitAI.combat.HealExecutor;
import org.flashNight.arki.unit.UnitAI.core.AIEnvironment;
import org.flashNight.arki.unit.UnitAI.core.AIContext;
import org.flashNight.arki.unit.UnitAI.core.UnitAIData;
import org.flashNight.arki.unit.UnitAI.behavior.StoryHumanoidBehavior;
import org.flashNight.arki.unit.UnitComponent.Targetcache.TargetCacheProvider;
import org.flashNight.arki.merc.ArenaSkillCache;
import org.flashNight.arki.unit.UnitAI.combat.UtilityEvaluator;
import org.flashNight.arki.unit.UnitAI.combat.ActionArbiter;
import org.flashNight.arki.unit.UnitAI.combat.ActionExecutor;
import org.flashNight.arki.unit.UnitAI.combat.ThreatAssessor;
import org.flashNight.arki.unit.UnitAI.combat.MovementResolver;
import org.flashNight.arki.spatial.move.Mover;
import org.flashNight.arki.unit.UnitComponent.Targetcache.TargetCacheManager;
import org.flashNight.arki.unit.UnitAI.combat.WeaponEvaluator;
import org.flashNight.arki.unit.UnitAI.combat.WeaponDpsEstimator;
import org.flashNight.arki.unit.UnitAI.combat.StanceManager;
import org.flashNight.arki.unit.UnitAI.combat.DecisionTrace;
import org.flashNight.arki.unit.UnitAI.combat.scoring.ScoringPipeline;
import org.flashNight.arki.unit.PlayerInfoProvider;

/** Actual AVM1 scoring/selection/cache contracts; no real game or inventory writes. */
class org.flashNight.arki.unit.UnitAI.combat.AIDiagnosticsTest {
    private static var passed:Number = 0;
    private static var failed:Number = 0;
    private static var estimatorCalls:Number = 0;
    private static var logCalls:Number = 0;
    private static var logChars:Number = 0;
    private static var sink:Number = 0;

    private static function check(ok:Boolean, label:String):Void {
        if (ok) passed++; else { failed++; trace("[FAIL] AIDiagnosticsTest: " + label); }
    }
    public static function runAllTests():Void {
        passed = failed = sink = 0;
        var oldDebug = _root.AI调试模式;
        var oldLevel = _root.AI日志级别;
        var oldClock = _root.帧计时器;
        var oldServer = _root.服务器;
        _root.帧计时器 = {当前帧数:0};
        _root.服务器 = {发布服务器消息:function(msg:String):Void {
            AIDiagnosticsTest.logCalls++;
            AIDiagnosticsTest.logChars += msg.length;
        }};
        testScoringFlags();
        testWeaponFlags();
        testMercPressure();
        testHumanoidFire();
        testLocalQueries();
        testSharedDefinitions();
        testStoryHumanoids();
        testMercEdge();
        benchmarkTrace();
        _root.AI调试模式 = oldDebug;
        _root.AI日志级别 = oldLevel;
        _root.帧计时器 = oldClock;
        _root.服务器 = oldServer;
        trace("AIDiagnosticsTest Tests Passed: " + passed);
        trace("AIDiagnosticsTest Tests Failed: " + failed);
    }
    private static function scanBatch(snap, frame:Number, count:Number, last:Object):Void {
        var unit:MovieClip = snap.self;
        snap.btFrame = unit._btFrame = frame;
        snap.btCount = snap.btDirX = unit._btDirX = count;
        snap.btMinETA = unit._btMinETA = 4;
        unit._btShooter = snap.target;
        var plain:Object = {子弹威力:3, 击倒率:10, 伤害类型:"物理"};
        for (var j:Number = 1; j <= count && j <= unit._aiIncoming.capacity; j++) {
            unit._btCount = j;
            unit._aiIncoming.sample(unit, j == count ? last : plain, snap.target, 4, frame, false, 25);
        }
        unit._btCount = count;
    }

    private static function testBoundedRate(snap, fire:IncomingFire):Void {
        var unit:MovieClip = snap.self;
        var saved = _root.成功率;
        var shield = unit.shield;
        var calls:Number = 0;
        var win:Boolean = true;
        _root.成功率 = function(value:Number):Boolean { calls++; return win; };
        try {
            var rate:Function = CritResolver.fromConfig(10);
            var round:Object = {子弹威力:10,击倒率:10,暴击:rate};
            check(CritResolver.rateUpperBound(rate)==1.5, "bound derived from generated ordinary crit");
            check(CritResolver.fromConfig(rate)===rate, "tag preserves function identity");
            var keys:Number = 0;
            for (var key:String in rate) if (key.indexOf("__cf7Rate")==0) keys++;
            check(keys==0, "upper bound is not a serialized gameplay field");
            fire.clear();
            scanBatch(snap, 10, 1, round);
            check(fire.assess(snap,10,snap.target,0,0,1)=="light" && fire.rateBound==1.5, "known low rate crit can be safe");
            check(Math.abs(fire.projected-8.625)<0.0001 && Math.abs(fire.impact-43.125)<0.0001, "full multiplier in damage and impact");
            check(fire.assess(snap,10,snap.target,0.04,0,1)=="health", "real recent loss stays protected");
            check(fire.assess(snap,10,snap.target,0,0,2)=="pinned", "multiple close foes stay protected");
            unit.remainingImpactForce=23;
            check(fire.assess(snap,10,snap.target,0,0,1)=="stagger", "worst-case shock exceeds limit");
            unit.remainingImpactForce=0;
            fire.clear();
            scanBatch(snap, 11, 1, {子弹威力:14,击倒率:10,暴击:rate});
            check(fire.reason=="critical", "raw shot below limit cannot mask a high crit");
            scanBatch(snap, 12, 1, round);
            check(fire.assess(snap,12,snap.target,0,0,1)=="recentHazard", "hazard held after high rate crit");
            fire.clear();
            scanBatch(snap, 13, 17, round);
            check(fire.reason=="critical", "batch limit applies to bounded crit");
            unit.shield = {isEmpty:function():Boolean { return false; }};
            scanBatch(snap, 14, 1, round);
            check(fire.reason=="critical", "shield pressure is not a normal crit");
            unit.shield = {isEmpty:function():Boolean { return true; }};
            fire.clear();
            scanBatch(snap, 15, 1, round);
            check(fire.assess(snap,15,snap.target,0,0,1)=="light", "empty shield does not imply extra consumption");
            scanBatch(snap, 16, 1, {子弹威力:3,击倒率:10,暴击:rate,critShieldDrainBonus:0.1});
            check(fire.reason=="special", "special consumption not released");
            var custom:Function = function(b:Object):Number { calls++; return 1; };
            var unknown:Array = [custom,10,CritResolver.fromConfig("满血暴击"),
                CritResolver.fromConfig({chance:10,mult:2}),CritResolver.composeTacticalCrit(rate,2),
                CritResolver.composeWithBonusRate(rate,10)];
            for (var k:Number=0; k<unknown.length; k++) {
                fire.clear();
                scanBatch(snap, 20+k, 1, {子弹威力:3,击倒率:10,暴击:unknown[k]});
                check(fire.reason=="critical","external, conditional or amplified source "+k);
            }
            check(calls==0, "neither sampling nor assessment calls crit or rolls RNG");
            check(rate(round)==1.5 && calls==1, "normal crit can still succeed");
            win=false;
            check(rate(round)==1 && calls==2, "normal crit can still fail");
        } finally {
            _root.成功率 = saved;
            unit.shield = shield;
            unit.remainingImpactForce=0;
            fire.clear();
        }
    }

    private static function testReloadWindow(w:MovieClip):Void {
        var u:MovieClip = w.createEmptyMovieClip("aiReloadFixture",w.getNextHighestDepth());
        var ex:ActionExecutor = new ActionExecutor();
        var selection:Object = {type:"reload"};
        u.攻击模式 = "双枪";
        u.状态 = "双枪行走";
        u.man = {开始换弹:function():Void { this.换弹标签 = true; }};
        ex.updateAnimLock(u);
        ex.execute(selection,u);
        ex.commitBody("reload",2,90,228,0);
        check(u.man.换弹标签 === true && ex.isBodyCommitted(228), "synchronous reload request reaches the weapon");
        // 跑姿切换或被打断。两次更新之间的标签不会被 updateAnimLock 看见。
        u.man = {开始换弹:function():Void {}};
        ex.updateAnimLock(u);
        check(ex.canInterruptBody("attack",3,232) && ex.getCurrentBodyType() == null, "no phantom lock on the replaced man");
        ex.execute(selection,u);
        ex.commitBody("reload",2,90,232,0);
        ex.updateAnimLock(u);
        check(ex.getLockSource(236) == null && !ex.isBodyCommitted(236), "weapon rejection does not consume a reload window");
        u.man.换弹标签 = true;
        ex.commitBody("reload",2,20,240,0);
        ex.updateAnimLock(u);
        check(!ex.canInterruptBody("attack",3,244) && ex.getLockSource(244) == "ANIM_RELOAD", "real reload locks the body");
        ex.updateAnimLock(u);
        check(ex.isBodyCommitted(284) && ex.getLockSource(284) == "ANIM_RELOAD", "reload longer than frame budget");
        u.man.换弹标签 = false;
        ex.updateAnimLock(u);
        check(ex.canInterruptBody("attack",3,288) && ex.getCurrentBodyType() == null, "normal reload release");
        ex.commitBody("preBuff",2,50,300,0);
        ex.updateAnimLock(u);
        check(ex.isBodyCommitted(316) && ex.getCurrentBodyType() == "preBuff", "other body action preserved");
        ex.commitBody("reload",2,60,336,0);
        u.状态 = "技能";
        ex.updateAnimLock(u);
        check(ex.isAnimLocked() && ex.getLockSource(340) == "ANIM_SKILL" && !ex.canInterruptBody("attack",3,340),
            "real skill animation protected after a reload interruption");
        u.状态 = "双枪站立";
        ex.updateAnimLock(u);
        check(ex.canInterruptBody("attack",3,344), "regain control when both animation tags disappear");
        u.removeMovieClip();
    }

    private static function testAfterVolley(arb:Object, d:UnitAIData, u:MovieClip, t:MovieClip):Void {
        var oldServer = _root.server;
        var prev = u._aiIncoming;
        try {
            _root.server = {gameFrame:100};
            var f:Object = new IncomingFire(u);
            u._aiIncoming = f;
            t._x = u._x + 350;
            t.Z轴坐标 = u.Z轴坐标 + 52;
            t.攻击模式 = "手枪";
            u.hp = 570;
            u._btCount = u._btDirX = 1;
            u._btFrame = 74;
            u._btShooter = t;
            u.防御力 = 100;
            f.sample(u,{子弹威力:8,击倒率:100},t,7,74,false,25,false);
            d.updateSelf();
            d.updateTarget();
            check(arb.canRejoinAfterFire(d,100), "healthy disengaged unmarked Hero at the quiet boundary");
            check(!arb.canRejoinAfterFire(d,99), "wait through the full warning horizon");
            check(!arb.canRejoinAfterFire(d,150), "unrelated old volley cannot reopen combat");
            t.Z轴坐标--;
            check(!arb.canRejoinAfterFire(d,100), "no rejoin without lane separation");
            t.Z轴坐标++;
            t._x--;
            check(!arb.canRejoinAfterFire(d,100), "no close rejoin");
            t._x++;
            u.hp = 560;
            d.updateSelf();
            check(!arb.canRejoinAfterFire(d,100), "preserve withdrawal at health floor");
            u.hp = 570;
            d.updateSelf();
            u.hp--;
            check(!arb.canRejoinAfterFire(d,100), "new loss since the last snapshot");
            u.hp++;
            arb._recentHitFrame = 92;
            check(!arb.canRejoinAfterFire(d,100), "fresh hit veto");
            arb._recentHitFrame = -999;
            t.主手射击中 = true;
            check(!arb.canRejoinAfterFire(d,100), "renewed fire veto");
            t.主手射击中 = false;
            u.状态 = "被击";
            check(!arb.canRejoinAfterFire(d,100), "no rejoin during injury");
            u.状态 = "双枪跑";
            u.操控编号 = 0;
            check(!arb.canRejoinAfterFire(d,100), "manual takeover veto");
            u.操控编号 = -1;
            u._btFrame++;
            check(!arb.canRejoinAfterFire(d,100), "a new raw warning wins");
            u._btFrame--;
            f.reason = "chain";
            check(!arb.canRejoinAfterFire(d,100), "no special volley");
            f.reason = null;
            f._hazardThrough = 100;
            check(!arb.canRejoinAfterFire(d,100), "respect earlier hazard");
            f._hazardThrough = -1;
            f.ownerName = "someoneElse";
            check(!arb.canRejoinAfterFire(d,100), "owner mismatch");
            f.ownerName = t._name;
            check(arb.canRejoinAfterFire(d,100), "same live gunman and complete volley");
            f.maxHit = 25;
            check(!arb.canRejoinAfterFire(d,100), "heavy hit veto");
        } finally {
            u._aiIncoming = prev;
            _root.server = oldServer;
        }
    }

    // 与正式 Hero 共用选枪、开火硬门和增益候选链。普通关卡人形没有佣兵标记。
    private static function testOpenings(w:MovieClip):Void {
        var u:MovieClip = w.createEmptyMovieClip("rifle",w.getNextHighestDepth());
        var t:MovieClip = w.createEmptyMovieClip("target",w.getNextHighestDepth());
        u.unitAI = {type:"Hero"};
        u.操控编号 = -1;
        u.是否为敌人 = true;
        t.是否为敌人 = false;
        u.hp = u.hp满血值 = t.hp = t.hp满血值 = 1000;
        u.mp = 100;
        u._x = 50;
        t._x = 950;
        u.Z轴坐标 = t.Z轴坐标 = 300;
        u.攻击模式 = "长枪";
        u.长枪 = {name:"R",value:{shot:0}};
        u.长枪弹匣容量 = 8;
        u.长枪数据 = {name:"R"};
        var channels:Array = ["主手射击中","副手射击中","副武器射击中","射击中"];
        check(!AIEnvironment.isShooting(u), "idle before firing");
        for (var lane:Number=0; lane<channels.length; lane++) {
            u[channels[lane]] = true;
            check(AIEnvironment.isShooting(u), "recognize " + channels[lane]);
            u[channels[lane]] = false;
        }
        u.动作A = true;
        check(!AIEnvironment.isShooting(u), "request alone never reports a shot");
        u.动作A = false;
        u.长枪属性 = {};
        var p:Object = personality();
        var d = {self:u,target:t,absdiff_x:900,absdiff_z:0,_retreatFailCount:0,_usedGlobalBuffs:{}};
        d.updateSelf = d.updateTarget = function():Void {};
        var v:WeaponEvaluator = new WeaponEvaluator(p,new StanceManager());
        var modes:Array = ["战斗步枪","狙击步枪","反器材武器","压制机枪","突击步枪","霰弹枪","特殊",""];
        for (var i:Number=0; i<modes.length; i++) {
            u.长枪数据.weapontype = modes[i];
            v.applyWeaponRanges(u,d);
            if (i == 0) trace("Hero rifle fixture: type=" + u.长枪数据.weapontype + " auto="
                + AIEnvironment.controlsHumanoid(u) + " long=" + WeaponEvaluator.hasLongReach(u)
                + " reach=" + d.xrange + " keep=" + d.xdistance + " z=" + d.zrange);
            check(d.xrange == (i < 3 ? 900 : 600) && d.xdistance == 350 && d.zrange == 25,
                "gun profile " + modes[i]);
        }
        delete u.长枪数据.weapontype;
        u.长枪属性.weapontype = "狙击步枪";
        v.applyWeaponRanges(u,d);
        check(d.xrange == 900 && WeaponEvaluator.strictGunLimit(u) == 900, "attribute fallback");
        var live:UnitAIData = new UnitAIData(u);
        live.target = t;
        v.applyWeaponRanges(u,live);
        t.Z轴坐标 = 325;
        check(live.permitsPrimaryShot(), "live boundary at actual shot");
        live.absdiff_x = 897;
        t._x = u._x + 905;
        check(!live.permitsPrimaryShot(), "queued shot rechecks knockback from 897 to 905");
        u.操控编号 = 0;
        check(live.permitsPrimaryShot(), "manual takeover is independent of the cached AI range");
        u.操控编号 = -1;
        t._x = u._x + 900;
        check(WeaponEvaluator.withinContact(d,u,WeaponEvaluator.strictGunLimit(u)), "inclusive 900 / 25");
        t._x++;
        check(!WeaponEvaluator.withinContact(d,u,WeaponEvaluator.strictGunLimit(u)), "no exit hysteresis beyond 900");
        t._x--;
        t.Z轴坐标++;
        check(!live.permitsPrimaryShot(), "queued shot rechecks vertical alignment");
        check(!WeaponEvaluator.withinContact(d,u,WeaponEvaluator.strictGunLimit(u)), "no out-of-lane long shot");
        t.Z轴坐标 = 300;
        u.操控编号 = 0;
        v.applyWeaponRanges(u,d);
        check(d.xrange == 600, "manual gun excluded");
        u.操控编号 = -1;
        u.是否为佣兵 = true;
        u.长枪属性.aiRangeX = 135;
        v.applyWeaponRanges(u,d);
        check(d.xrange == 135 && WeaponEvaluator.strictGunLimit(u) == 135, "contact stance has precedence");
        delete u.长枪属性.aiRangeX;
        v.applyWeaponRanges(u,d);
        check(d.xrange == 900 && d.xdistance == 484, "companion uses 600 for personality positioning " + d.xrange + "/" + d.xdistance);
        u.是否为佣兵 = false;
        u.长枪数据.name = "stale";
        check(!WeaponEvaluator.hasLongReach(u), "stale weapon metadata");
        u.长枪数据.name = "R";
        u.攻击模式 = "双枪";
        u.手枪 = {value:{shot:0}};
        u.手枪2 = {value:{shot:0}};
        u.手枪弹匣容量 = u.手枪2弹匣容量 = 30;
        u.攻击模式切换 = function(name:String):Void {this.攻击模式 = name;};
        v.applyWeaponRanges(u,d);
        check(d.xrange == 600, "holstered rifle never extends dual pistols");
        var view:Object = v;
        view.finalModeScore = function(actor:MovieClip, name:String):Number {return name == "双枪" ? 10 : 0;};
        u.估算 = {};
        v.evaluateWeaponMode(d);
        check(u.攻击模式 == "长枪" && d.xrange == 900, "reachable rifle before dual DPS " + u.攻击模式 + "/" + d.xrange);
        view._lastWeaponSwitchFrame = -999;
        u.攻击模式 = "双枪";
        u.长枪.value.shot = 8;
        v.evaluateWeaponMode(d);
        check(u.攻击模式 == "双枪" && d.xrange == 600, "no empty rifle opener");
        view._lastWeaponSwitchFrame = -999;
        d.absdiff_x = 600;
        u.长枪.value.shot = 0;
        v.evaluateWeaponMode(d);
        check(u.攻击模式 == "双枪" && d.xrange == 600, "no forced switch at 600");

        var original = _root.技能函数;
        var marks:Object = {};
        marks["兴奋剂"] = {priority:3,global:true,buffId:"兴奋剂"};
        marks["铁布衫"] = {priority:2,global:true,buffId:"铁布衫"};
        marks["霸体"] = {priority:1,global:false,buffId:"霸体"};
        _root.技能函数 = {预战buff标记:marks};
        u.buffManager = {getBuffById:function(id:String) {return null;}};
        u.已学技能表 = [{技能名:"铁布衫",消耗:16,上次使用时间:NaN,冷却:120},
            {技能名:"兴奋剂",消耗:16,上次使用时间:NaN,冷却:120},{技能名:"霸体",消耗:40}];
        p.evalDepth = 1;
        p.preBuffDistMult = 4;
        var arb:Object = new ActionArbiter(p,new UtilityEvaluator(p),u);
        try {
            var c:Object = arb._ctx;
            var observed:UnitAIData = new UnitAIData(u);
            observed.target = t;
            p.dodgeReactWindow = 8;
            u.主手射击中 = true;
            t.副手射击中 = true;
            observed.updateSelf();
            observed.updateTarget();
            c.build(observed,"chase",arb._executor,arb._stanceMgr,-999,p,0,0,0,0,0);
            check(observed.shooting && observed.targetShooting && c.targetThreat && !c.underFire,
                "same line active shooter invalidates preparation without inventing a dodge");
            observed.btFrame = AIEnvironment.getFrame();
            observed.btCount = 1;
            observed.btMinETA = 3;
            c.build(observed,"chase",arb._executor,arb._stanceMgr,-999,p,0,0,0,0,0);
            check(c.underFire, "imminent warning still qualifies for dodge");
            u.主手射击中 = false;
            t.Z轴坐标 += 72;
            observed.updateSelf();
            observed.updateTarget();
            c.build(observed,"chase",arb._executor,arb._stanceMgr,-999,p,0,0,0,0,0);
            check(!observed.shooting && observed.targetShooting && !c.targetThreat && !c.underFire,
                "different firing lane is no automatic pressure");
            t.副手射击中 = false;
            t.Z轴坐标 -= 72;
            c.self = u;
            c.context = "chase";
            c.targetValid = true;
            c.frame = 120;
            c.nowMs = 5000;
            c.recentHitAge = 100;
            c.xrange = 600;
            c.zrange = 25;
            c.xdistance = 350;
            u.跑X速度 = 10;
            u.跑Y速度 = 4;
            c.xDist = 1040;
            c.zDist = 0;
            var source:Object = arb._sources.chase[0];
            var candidates:Array = [];
            source.collect(c,d,candidates,arb._trace);
            arb._checkPreparation(d,u,candidates,c.frame);
            check(candidates.length == 2 && candidates[1].score > candidates[0].score, "quick global opener below legacy distance, no temporary buff");
            c.frame += 60;
            c.xDist = 720;
            c.zDist = 0;
            candidates = [];
            source.collect(c,d,candidates,arb._trace);
            arb._checkPreparation(d,u,candidates,c.frame);
            check(candidates.length == 1 && candidates[0].name == "兴奋剂", "only fast buff before a 12-frame approach");
            c.frame += 60;
            c.xDist = 607;
            c.zDist = 3;
            candidates = [];
            source.collect(c,d,candidates,arb._trace);
            arb._checkPreparation(d,u,candidates,c.frame);
            check(candidates.length == 0, "do not surrender the first shot at 607");
            c.frame += 60;
            c.xDist = 901;
            c.xrange = 900;
            c.attackMode = "长枪";
            source.collect(c,d,candidates,arb._trace);
            arb._checkPreparation(d,u,candidates,c.frame);
            check(candidates.length == 0, "close the last pixel before a 900 shot");
            c.xrange = 600;
            c.attackMode = "双枪";
            c.frame += 60;
            c.xDist = 80;
            c.zDist = 172;
            candidates = [];
            source.collect(c,d,candidates,arb._trace);
            arb._checkPreparation(d,u,candidates,c.frame);
            check(candidates.length == 2, "wide depth gap covers first effect");
            c.xDist = 98;
            c.zDist = 5;
            c.context = "engage";
            arb._checkPreparation(d,u,candidates,c.frame);
            check(candidates.length == 0, "no ordinary face-to-face preparation");
            c.context = "chase";
            c.frame += 60;
            c.xDist = 820;
            c.bulletThreat = 1;
            c.bulletETA = 4;
            source.collect(c,d,candidates,arb._trace);
            arb._checkPreparation(d,u,candidates,c.frame);
            check(candidates.length == 0, "incoming shot cancels unsafe preparation");
            c.bulletThreat = 0;
            c.frame += 60;
            u.mp = 0;
            source.collect(c,d,candidates,arb._trace);
            check(candidates.length == 0, "opener requires MP");
            c.frame += 60;
            u.mp = 50;
            d._usedGlobalBuffs["兴奋剂"] = true;
            u.已学技能表[0].上次使用时间 = 4500;
            source.collect(c,d,candidates,arb._trace);
            check(candidates.length == 0, "used global and cooldown not repeated");
            testAfterVolley(arb,observed,u,t);
        } finally {
            arb.destroy();
            _root.技能函数 = original;
        }
        t.removeMovieClip();
        u.removeMovieClip();
        trace("Hero opening: rifle reach and preparation windows");
    }

    private static function testVolley(w:MovieClip):Void {
        var u:MovieClip = w.createEmptyMovieClip("rear",w.getNextHighestDepth());
        var t:MovieClip = w.createEmptyMovieClip("origin",w.getNextHighestDepth());
        u.是否为敌人 = true;
        t.是否为敌人 = false;
        u.hp = 630;
        u.hp满血值 = t.hp = 1000;
        u.韧性上限 = u.impactStaggerBoundary = 10000;
        u.remainingImpactForce = 0;
        u.防御力 = 300;
        u._btShooter = t;
        var s = {self:u,target:t,hp:630,hpMax:1000,btCount:4,btDirX:4};
        var f:IncomingFire = new IncomingFire(u);
        var b:Object = {子弹威力:24,击倒率:10};
        for (var i:Number=0; i<5; i++) {
            var frame:Number = (i+1)*50;
            s.btFrame = u._btFrame = frame;
            for (var j:Number=1; j<=4; j++) {
                u._btCount = j;
                f.sample(u,b,t,i==0 && j>1 ? 15 : 4,frame,i==4,25,i==2 || i==3 || i==4);
            }
            if (i==0) {
                check(f.assess(s,frame,t,0,0,0)=="steady", "small near cost with later warnings");
                check(f.assess(s,frame,t,0.04,0,0)=="health", "observed loss veto");
                check(f.assess(s,frame,t,0,0.3,1)=="pinned", "encirclement veto");
            }
            if (i==1) check(f.assess(s,frame,t,0,0,0)=="damage", "near volley on exposed unit");
            if (i==2) check(f.assess(s,frame,t,0,0,0)=="steady" && f.nearCovered==f.projected, "partial cover credit");
            if (i==3) {
                u.remainingImpactForce = 6700;
                check(f.assess(s,frame,t,0,0,0)=="stagger", "cover never discounts impact");
                u.remainingImpactForce = 0;
            }
            if (i==4) check(f.assess(s,frame,t,0,0,0)=="special", "unsafe bullet ignores screen");
        }
        t.removeMovieClip();
        u.removeMovieClip();
    }

    private static function testStoryHumanoids():Void {
        var savedRoll:Function = _root.成功率;
        var savedPack:Function = _root.佣兵使用血包;
        var savedToast:Function = _root.发布消息;
        var w:MovieClip = _root.createEmptyMovieClip("__storyAIProof", _root.getNextHighestDepth());
        var u:MovieClip = w.createEmptyMovieClip("subject", 1);
        var t:MovieClip = w.createEmptyMovieClip("player", 2);
        var world = _root.gameworld;
        var player = _root.控制目标;
        var pause = _root.暂停;
        var route = _root.技能路由;
        var clock:Number = _root.帧计时器.当前帧数;
        var cache:Object = TargetCacheManager;
        var find:Function = cache.findValidEnemyForAI;
        var behavior:StoryHumanoidBehavior;
        var mover:Object = Mover;
        var probe:Function = mover.isDirectionWalkable;
        var minY = _root.Ymin;
        var maxY = _root.Ymax;
        var hadMinY:Boolean = _root.hasOwnProperty("Ymin");
        var hadMaxY:Boolean = _root.hasOwnProperty("Ymax");
        try {
            _root.gameworld = w;
            _root.控制目标 = "player";
            _root.暂停 = false;
            cache.findValidEnemyForAI = function():Object { return t.hp > 0 ? t : null; };
            _root.技能路由 = {技能标签跳转_旧:function(actor:MovieClip, skill:String):Void {
                actor.技能名 = skill;
                actor.状态 = "技能";
            }};
            u.单位键 = u._stageHumanoidKey = "通缉犯.尾上世莉架";
            u.单位编号 = 271;
            u.等级 = 30;
            u.操控编号 = -1;
            u.是否为敌人 = true;
            u.思考标签 = true;
            u.使用人形怪AI = true;
            u.状态 = "兵器站立";
            u.攻击模式 = "兵器";
            u.刀 = "剑";
            u.方向改变 = function(dir:String):Void { this.方向 = dir; };
            u.dispatcher = {publish:function(event:String, a:MovieClip, target:MovieClip):Void {
                a.攻击目标 = event == "aggroSet" ? target._name : "无";
            }};
            u.hp满血值 = t.hp满血值 = t.hp = 100;
            u.mp = 100;
            u.hp = 10;
            u._x = 50;
            t._x = 0;
            u._y = t._y = u.Z轴坐标 = t.Z轴坐标 = 140;
            t.是否为敌人 = false;
            u.man = {};
            u.已学技能表 = [];
            check(StoryHumanoidBehavior.usesProbability(u)
                && StoryHumanoidBehavior.presetKey(u) == "尾上世莉架_30", "enemy identity and exact preset");
            u.是否为敌人 = false;
            check(!StoryHumanoidBehavior.usesProbability(u) && StoryHumanoidBehavior.presetKey(u) == null, "friendly override");
            u.是否为敌人 = true;
            u.__mercArenaOpponent = true;
            check(!StoryHumanoidBehavior.usesProbability(u) && !StoryHumanoidBehavior.retreatExpired(u, 100, 2000), "arena excluded");
            delete u.__mercArenaOpponent;
            check(!StoryHumanoidBehavior.retreatExpired(u, 120, 119)
                && StoryHumanoidBehavior.retreatExpired(u, 120, 120)
                && StoryHumanoidBehavior.retreatExpired(u, NaN, 2000), "low HP bounded retreat");
            check(StoryHumanoidBehavior.chance(30, 0, true) == 100
                && StoryHumanoidBehavior.chance(30, 50, true) == 100
                && StoryHumanoidBehavior.chance(30, 150, true) == 60
                && StoryHumanoidBehavior.chance(30, 150, false) == 20, "legacy chances");
            _root.帧计时器.当前帧数 = 100;
            var calls:Number = 0;
            var used:Number = 0;
            var notices:Number = 0;
            var pass:Boolean = true;
            var lastChance:Number;
            _root.成功率 = function(n:Number):Boolean { calls++; lastChance = n; return pass; };
            _root.佣兵使用血包 = function(name:String):Void {
                if (name == u._name) {
                    used++;
                    u.hp = Math.min(u.hp满血值, u.hp + u.hp满血值 * u.血包恢复比例 / 100);
                }
            };
            _root.发布消息 = function(msg:String):Void { if (msg.indexOf("紧急治疗") >= 0) notices++; };
            u.血包数量 = 3;
            u.血包使用间隔 = 240;
            u.上次使用血包时间 = -141;
            u.血包恢复比例 = 33;
            u.防御力 = t.防御力 = 0;
            HealExecutor.tryLegacyHeal(u, 99);
            check(calls == 0 && u.血包数量 == 3, "strict initial cooldown at 240 frames");
            var d:UnitAIData = new UnitAIData(u);
            behavior = new StoryHumanoidBehavior(d);
            behavior.activate();
            behavior.onAction();
            behavior.onAction();
            check(behavior.getActiveStateName() == "StoryAttack" && d.target === t
                && u.方向 == "左" && u.动作A && !u.动作B, "empty skill pool falls back to primary at x=0");
            check(calls == 1 && Math.abs(lastChance - 97.89) < 0.001, "Serika rolls legacy effective health against the selected target");
            check(used == 1 && notices == 1 && u.hp == 43 && u.血包数量 == 2 && u.上次使用血包时间 == 100, "one real decision consumes one pack and publishes once");
            HealExecutor.tryLegacyHeal(u, 340);
            check(calls == 1 && used == 1, "exact cooldown boundary still held after a pack");
            pass = false;
            HealExecutor.tryLegacyHeal(u, 341);
            check(calls == 2 && used == 1 && u.上次使用血包时间 == 100 && u.血包数量 == 2, "missed roll leaves stock and time intact");
            pass = true;
            var s:Object = {技能名:"日字冲拳", 技能等级:10, 冷却:5, 距离min:0, 距离max:100, 消耗:15, 上次使用时间:NaN};
            u.已学技能表 = [s];
            _root.帧计时器.当前帧数 = 104;
            behavior.onAction();
            check(u.状态 == "兵器站立" && isNaN(s.上次使用时间), "no new roll after just four frames");
            _root.帧计时器.当前帧数 = 112;
            behavior.onAction();
            check(!u.动作A && u.技能名 == s.技能名 && u.技能等级 == 10 && s.上次使用时间 >= 0, "skill routed once");
            check(behavior.pickSkill(u, 50, s.上次使用时间 + 5000) == null
                && behavior.pickSkill(u, 50, s.上次使用时间 + 5001) === s
                && behavior.pickSkill(u, 101, s.上次使用时间 + 5001) == null, "distance and cooldown");
            u.mp = 0;
            check(behavior.pickSkill(u, 50, s.上次使用时间 + 5001) == null, "mana unavailable");
            _root.帧计时器.当前帧数 = 140;
            behavior.onAction();
            check(!u.动作A && u.状态 == "技能", "animation lock");
            u.状态 = "兵器站立";
            u.man.换弹标签 = true;
            behavior.onAction();
            check(!u.动作A, "reload lock");
            u.man.换弹标签 = false;
            behavior.onAction();
            check(u.动作A, "no valid skill falls through to attack");
            _root.暂停 = true;
            behavior.onAction();
            check(!u.动作A && behavior.getActiveStateName() == "Sleeping", "pause releases attack");
            _root.暂停 = false;
            u.操控编号 = 0;
            u.动作B = true;
            behavior.onAction();
            behavior.onAction();
            check(u.动作B && !u.动作A, "manual input untouched");
            u.操控编号 = -1;
            t.hp = 0;
            behavior.onAction();
            check(!u.动作A && !u.动作B && d.target == null, "target loss releases input");
            t.hp = 100;
            _root.帧计时器.当前帧数 = 164;
            behavior.onAction();
            check(u.动作A && d.target === t, "reacquisition and attack");
            _root.帧计时器.当前帧数 = 168;
            _root.Ymin = 230;
            _root.Ymax = 600;
            mover.isDirectionWalkable = function():Boolean { return true; };
            u.unitAI = {type:"Hero"};
            u.行走X速度 = 6;
            u.状态 = "兵器跑";
            u._x = t._x = 460;
            u._y = u.Z轴坐标 = 306;
            t._y = t.Z轴坐标 = 270;
            behavior.onAction();
            check(u.上行 && !u.下行 && !u.动作A, "story actor pursues a reachable edge target");
            _root.帧计时器.当前帧数 = 172;
            u._y = u.Z轴坐标 = 524;
            t._y = t.Z轴坐标 = 560;
            behavior.onAction();
            check(u.下行 && !u.上行 && !u.动作A, "story actor pursues a reachable lower edge target");
            u.单位键 = u._stageHumanoidKey = "彩蛋.文天.敌";
            u.单位编号 = 295;
            u.长枪 = "光子破坏炮";
            u.攻击模式 = "长枪";
            u.状态 = "长枪站立";
            u.攻击模式切换 = function(m:String):Void { this.攻击模式 = m; this.状态 = m + "站立"; };
            u.已学技能表 = [];
            u.上次思考时间 = 240;
            u._x = t._x + 386;
            u._y = u.Z轴坐标 = t.Z轴坐标;
            _root.帧计时器.当前帧数 = 200;
            behavior.onAction();
            check(u.动作A && u.攻击模式 == "长枪", "Wen can attempt the ranged opener at 386 px");
            _root.帧计时器.当前帧数 = 204;
            behavior.onAction();
            check(u.动作A && u.攻击模式 == "长枪", "no premature switch during the attack interval");
            u.长枪属性数组 = [];
            u.长枪属性数组[14] = [99];
            u.长枪射击次数 = {光子破坏炮:0};
            _root.帧计时器.当前帧数 = 212;
            behavior.onAction();
            check(u.动作A && u.攻击模式 == "长枪", "a valid legacy magazine permits normal fire");
            delete u.长枪属性数组;
            u.长枪射击次数 = 0;
            u.射击中 = true;
            _root.帧计时器.当前帧数 = 224;
            behavior.onAction();
            check(u.攻击模式 == "长枪", "Wen never interrupts active fire");
            u.射击中 = false;
            _root.帧计时器.当前帧数 = 236;
            behavior.onAction();
            check(!u.动作A && u.攻击模式 == "兵器", "a failed cannon input without legacy data switches to the equipped blade");
            u.状态 = "兵器跑";
            _root.帧计时器.当前帧数 = 240;
            behavior.onAction();
            check(u.左行 && !u.右行 && !u.动作A, "Wen closes from the failed 386 px attack");
            u._x = t._x + 90;
            u.状态 = "兵器站立";
            _root.帧计时器.当前帧数 = 244;
            behavior.onAction();
            check(u.动作A && !u.左行, "Wen initiates a blade attack in range");
            u.上次使用血包时间 = 0;
            u.状态 = "技能";
            _root.帧计时器.当前帧数 = 248;
            behavior.onAction();
            check(used == 1 && u.血包数量 == 2, "healing never interrupts a skill");
            u.状态 = "兵器攻击";
            _root.帧计时器.当前帧数 = 256;
            behavior.onAction();
            check(!u.动作A && !u.动作B && !u.左行 && u.状态 == "兵器攻击", "Wen lets the blade timeline own the combo");
            check(used == 1 && u.血包数量 == 2, "no pack while Wen's blade timeline owns the action");
            u.状态 = "兵器站立";
            u.hp = 99;
            HealExecutor.tryLegacyHeal(u, 260);
            check(used == 1 && u.血包数量 == 2, "old near-full threshold preserved");
            pass = false;
            w.允许通行 = true;
            t.hp = 0;
            _root.帧计时器.当前帧数 = 264;
            behavior.onAction();
            check(used == 2 && u.hp == 100 && u.血包数量 == 1 && u.上次使用血包时间 == 264, "Wen can recover in a clear area without a target");
            u.hp = 30;
            HealExecutor.tryLegacyHeal(u, 505);
            HealExecutor.tryLegacyHeal(u, 746);
            check(used == 3 && notices == 3 && u.hp == 63 && u.血包数量 == 0 && u.上次使用血包时间 == 505, "three packs exhausted, no fourth heal");
            u.血包数量 = 1;
            u.hp = 0;
            HealExecutor.tryLegacyHeal(u, 747);
            check(used == 3 && u.血包数量 == 1 && u.hp == 0, "no post-mortem heal");
            behavior.onAction();
            check(!u.动作A && !u.动作B, "death releases input");

            // 长刀追击。让下一轮总走 1/5 重思考分支，固定随机源只挂在本测试实例。
            var driver:Object = behavior;
            var branch:Number = 0;
            driver.rng = {
                randomInteger:function(lo:Number, hi:Number):Number { return hi == 4 ? branch : hi; },
                successRate:function(rate:Number):Boolean { return false; }
            };
            u.单位键 = u._stageHumanoidKey = "彩蛋.杂交熊.II型.武神之刃";
            u.单位编号 = 307;
            u.长枪 = null;
            u.hp = 30;
            t.hp = 100;
            u.状态 = "兵器跑";
            u._x = t._x + 320;
            u.上次使用血包时间 = 560;
            u.血包数量 = 3;
            u.__storyHealProbe = {total:0, recent:[]};
            w.允许通行 = false;
            pass = false;
            var priorCalls:Number = calls;
            _root.帧计时器.当前帧数 = 800;
            behavior.think();
            _root.帧计时器.当前帧数 = 808;
            behavior.think();
            check(u.左行 && calls == priorCalls && u.__storyHealProbe.total == 1, "chase preserves strict cooldown and does not roll every tick");
            _root.帧计时器.当前帧数 = 812;
            behavior.think();
            check(calls == priorCalls + 1 && u.血包数量 == 3 && u.__storyHealProbe.recent[1].reason == "chase"
                && u.__storyHealProbe.recent[1].passed === false, "chasing can evaluate a pack before contact");
            u.状态 = "兵器攻击";
            u._x = t._x + 90;
            _root.帧计时器.当前帧数 = 816;
            behavior.think();
            branch = 4;
            _root.帧计时器.当前帧数 = 836;
            behavior.think();
            check(calls == priorCalls + 1 && driver.reconsider && u.血包数量 == 3, "a busy combo preserves a pending decision without drinking");
            u.状态 = "兵器站立";
            _root.帧计时器.当前帧数 = 837;
            check(behavior.holdBladeRestart() && behavior.holdBladeRestart()
                && calls == priorCalls + 1, "one-frame blade stand holds stale primary without rolling outside AI");
            pass = true;
            _root.帧计时器.当前帧数 = 840;
            behavior.think();
            check(calls == priorCalls + 2 && u.上次使用血包时间 == 840 && u.血包数量 == 2
                && u.__storyHealProbe.recent[2].reason == "resume", "combo end and pending roll merge into one heal");
            check(!behavior.holdBladeRestart() && u.__storyHealProbe.recent[2].heldSince == 837
                && u.__storyHealProbe.heldSince == null, "release primary after the first free AI decision");
            t.hp = 0;
            pass = false;
            _root.帧计时器.当前帧数 = 1084;
            behavior.think();
            check(calls == priorCalls + 2 && d.target == null && !u.动作A, "unsafe targetless interval does not roll a pack");
            t.hp = 100;
            _root.帧计时器.当前帧数 = 1088;
            behavior.think();
            check(calls == priorCalls + 3 && d.target === t && u.__storyHealProbe.recent[3].reason == "contact", "recontact without queued roll evaluates once");
            u.思考标签 = null;
            behavior.sleep_enter();
            u.思考标签 = true;
            _root.帧计时器.当前帧数 = 1104;
            behavior.think();
            check(calls == priorCalls + 4 && u.__storyHealProbe.recent.length == 4
                && u.__storyHealProbe.recent[3].reason == "resume", "wake after a missing action marker rechecks once with bounded history");
            _root.暂停 = true;
            behavior.sleep_enter();
            _root.暂停 = false;
            _root.帧计时器.当前帧数 = 1112;
            behavior.think();
            check(calls == priorCalls + 4 && u.__storyHealProbe.total == 5, "pause alone never grants another roll");
            trace("Story humanoid: identity, probability, timing, lock and reentry");
        } finally {
            _root.成功率 = savedRoll;
            _root.佣兵使用血包 = savedPack;
            _root.发布消息 = savedToast;
            if (behavior != null) behavior.destroy();
            mover.isDirectionWalkable = probe;
            if (hadMinY) _root.Ymin = minY; else delete _root.Ymin;
            if (hadMaxY) _root.Ymax = maxY; else delete _root.Ymax;
            cache.findValidEnemyForAI = find;
            _root.帧计时器.当前帧数 = clock;
            _root.技能路由 = route;
            _root.gameworld = world;
            _root.控制目标 = player;
            _root.暂停 = pause;
            w.removeMovieClip();
        }
    }

    private static function testHumanoidFire():Void {
        var w:MovieClip = _root.createEmptyMovieClip("__aiFireProof", _root.getNextHighestDepth());
        var actor:MovieClip = w.createEmptyMovieClip("subject", 1);
        var source:MovieClip = w.createEmptyMovieClip("source", 2);
        var oldWorld = _root.gameworld;
        var oldPlayer = _root.控制目标;
        var oldPause = _root.暂停;
        var cache:Object = TargetCacheManager;
        var oldRange:Function = cache.getEnemyCountInRange;
        var oldCount:Function = cache.getEnemyCount;
        try {
            _root.gameworld = w;
            _root.暂停 = false;
            _root.控制目标 = "source";
            cache.getEnemyCountInRange = function():Number { return 0; };
            cache.getEnemyCount = function():Number { return 1; };
            actor.unitAI = {type:"Hero"};
            actor.等级 = 60;
            actor.是否为敌人 = true;
            actor.操控编号 = -1;
            actor.hp = actor.hp满血值 = 1000;
            actor.韧性上限 = 500;
            actor.impactStaggerBoundary = 100;
            actor.remainingImpactForce = 0;
            actor.防御力 = 300;
            source.是否为敌人 = false;
            source.hp = 1000;
            source.等级 = 30;
            var snap = {self:actor, target:source, hp:1000, hpMax:1000};
            check(!AIEnvironment.isAutonomousMercenary(actor) && AIEnvironment.mayAssessFire(actor), "ordinary hostile Hero may assess without companion status");
            actor.操控编号 = 0;
            check(!AIEnvironment.mayAssessFire(actor), "manual control");
            actor.操控编号 = -1;
            _root.控制目标 = "subject";
            check(!AIEnvironment.mayAssessFire(actor), "direct player");
            _root.控制目标 = "source";
            actor.NPC = true;
            check(!AIEnvironment.mayAssessFire(actor), "NPC excluded");
            actor.NPC = false;
            actor.unitAI.type = "Enemy";
            check(!AIEnvironment.mayAssessFire(actor), "other brain excluded");
            actor.unitAI.type = "Hero";
            actor._aiAudit = {arm:"legacy"};
            var live:IncomingFire = new IncomingFire(actor);
            check(live.useBudget && !live.useResponse, "normal combat limits only pressure despite injected legacy option");
            actor._arenaCalibrationUnit = true;
            check(!AIEnvironment.isFireTrial(actor), "marker alone cannot change live settings");
            w._arenaCalibrationStage = true;
            w._arenaRound = {open:true};
            check(!AIEnvironment.isFireTrial(actor), "wrong round identity");
            actor._arenaRound = w._arenaRound;
            var baseline:IncomingFire = new IncomingFire(actor);
            check(!baseline.useBudget && !baseline.useResponse, "calibration arm frozen");
            actor._aiAudit.arm = "budget";
            var budget:IncomingFire = new IncomingFire(actor);
            check(budget.useBudget == live.useBudget && budget.useResponse == live.useResponse, "budget matches live");
            actor._aiAudit.arm = "full";
            var fire:IncomingFire = new IncomingFire(actor);
            check(fire.useBudget && fire.useResponse && !baseline.useBudget, "full only by explicit live trial");
            testOpenings(w);
            testReloadWindow(w);
            testVolley(w);
            testMotion(actor, source);
            testApproach(actor,source);
            w._arenaRound.open = false;
            check(!AIEnvironment.isFireTrial(actor), "closed trial");
            delete actor._arenaRound;
            delete w._arenaCalibrationStage;
            delete w._arenaRound;
            delete actor._aiAudit;
            delete actor._arenaCalibrationUnit;
            actor._aiIncoming = fire;
            testBoundedRate(snap,fire);
            var weak:Object = {子弹威力:3, 击倒率:10, 伤害类型:"物理"};
            scanBatch(snap, 100, 3, weak);
            check(fire.assess(snap,100,source,0,0,0)=="light", "light with concrete target");
            check(fire.assess(snap,101,source,0,0,0)=="light", "one-frame consumption");
            check(fire.assess(snap,102,source,0,0,0)=="stale", "stale rejected");
            check(fire.assess(snap,99,source,0,0,0)=="stale", "future rejected");
            check(fire.assess(snap,100,null,0,0,0)!="light", "selector without confirmed target");
            w.__stageIntroExecutionHeld = true;
            check(!AIEnvironment.mayAssessFire(actor), "stage intro lock");
            w.__stageIntroExecutionHeld = false;
            w.__combatAdmitted = false;
            check(!AIEnvironment.mayAssessFire(actor), "combat admission lock");
            w.__combatAdmitted = true;
            actor.硬直中 = true;
            check(fire.assess(snap,100,source,0,0,0)=="light", "MOVE knockback delay is not a real stagger");
            actor.状态 = "被击";
            check(fire.assess(snap,100,source,0,0,0)=="pinned", "real stagger is protected");
            actor.状态 = "站立";
            actor.硬直中 = false;
            actor.是否为佣兵 = true;
            check(AIEnvironment.isAutonomousMercenary(actor) && AIEnvironment.mayAssessFire(actor), "active ally");
            actor.操控编号 = 1;
            check(!AIEnvironment.isAutonomousMercenary(actor) && !AIEnvironment.mayAssessFire(actor), "takeover revokes both permissions");
            actor.操控编号 = -1;
            delete actor.是否为佣兵;
            source.是否为敌人 = true;
            check(fire.assess(snap,100,source,0,0,0)=="other", "target allegiance changed");
            source.是否为敌人 = false;
            check(fire.assess(snap,100,source,0.05,0,0)!="light", "recent loss");
            check(fire.assess(snap,100,source,0,0.25,0)!="light", "flanked");
            actor.remainingImpactForce = 55;
            check(fire.assess(snap,100,source,0,0,0)=="stagger", "control cost near boundary");
            actor.remainingImpactForce = 0;
            snap.hp = 560;
            check(fire.assess(snap,100,source,0,0,0)=="health", "low health");
            snap.hp = 1000;
            scanBatch(snap, 104, 3, {子弹威力:300,击倒率:10});
            check(fire.assess(snap,104,source,0,0,0)=="damage", "third strong shot vetoes light batch");
            scanBatch(snap,108,3,{子弹威力:1,击倒率:0});
            check(fire.assess(snap,108,source,0,0,0)=="control", "zero divisor is guaranteed break");
            scanBatch(snap,112,2,{子弹威力:1,击倒率:10,hitBehavior:{type:"shieldBreaker"}});
            check(fire.assess(snap,112,source,0,0,0)=="special", "shield breaker");
            scanBatch(snap,116,2,{击倒率:10});
            check(fire.assess(snap,116,source,0,0,0)=="unknown", "unknown damage");
            scanBatch(snap,117,2,{子弹威力:2,击倒率:10,击溃:0.02});
            check(fire.assess(snap,117,source,0,0,0)=="special", "max HP damage");
            scanBatch(snap,118,2,{子弹威力:2,击倒率:10,斩杀:0.2});
            check(fire.assess(snap,118,source,0,0,0)=="special", "execution");
            scanBatch(snap,119,1,weak);
            actor._btCount = snap.btCount = snap.btDirX = 2;
            fire.sample(actor,weak,source,4,119,true);
            check(fire.assess(snap,119,source,0,0,0)=="special", "hazardous flag in light group");
            scanBatch(snap,120,fire.capacity+1,weak);
            check(fire.count==fire.capacity && fire.assess(snap,120,source,0,0,0)=="partial", "truncated cluster");
            scanBatch(snap,120,23,weak);
            check(fire.assess(snap,120,source,0,0,0)=="damage", "23x light still respects aggregate HP cost");
            scanBatch(snap,120,3,{子弹威力:1,击倒率:10,垂直击退速度:5});
            check(fire.assess(snap,120,source,0,0,0)=="control", "forced vertical launch");
            scanBatch(snap,120,3,{子弹威力:1,击倒率:10,nanoToxic:10});
            check(fire.assess(snap,120,source,0,0,0)=="poison", "resolved toxic payload vetoes mixed warnings");
            fire.clear();
            scanBatch(snap,32,fire.capacity+1,weak);
            fire.sample(actor,null,source,4,32,false,25);
            check(fire.count==fire.capacity && fire.reason=="partial", "overflow never samples an additional projectile");
            scanBatch(snap,33,1,weak);
            check(fire.assess(snap,33,source,0,0,0)=="recentHazard", "unsampled overflow remains unsafe");
            // 不要求重弹和轻弹落在同一个扫描。前一帧未执行仲裁也不能漏掉联弹。
            fire.clear();
            scanBatch(snap,40,2,{子弹威力:2,击倒率:10,霰弹值:3});
            scanBatch(snap,41,1,weak);
            check(fire.assess(snap,41,source,0,0,0)=="recentHazard", "interleaved high pressure");
            scanBatch(snap,65,1,weak);
            check(fire.assess(snap,65,source,0,0,0)=="recentHazard", "hazard protects through queue horizon");
            scanBatch(snap,66,1,weak);
            check(fire.assess(snap,66,source,0,0,0)=="light", "hazard expires without renewal by plain hits");
            var otherSource:MovieClip = w.createEmptyMovieClip("otherSource",3);
            otherSource.hp = 100;
            otherSource.是否为敌人 = false;
            snap.target = otherSource;
            scanBatch(snap,68,1,weak);
            check(fire.assess(snap,68,otherSource,0,0,0)=="recentHazard", "alternating shooters do not slip through");
            snap.target = source;
            fire.clear();
            scanBatch(snap,70,1,weak);
            check(fire.assess(snap,70,source,0,0,0)=="light", "new ownership clears history");
            scanBatch(snap,71,2,{子弹威力:310,击倒率:10});
            check(fire.assess(snap,71,source,0,0,0)=="damage", "strong direct hit enters hazard period");
            scanBatch(snap,75,1,weak);
            check(fire.assess(snap,75,source,0,0,0)=="recentHazard", "direct hit interleaved with a weak shot");
            fire.clear();
            var control:ThreatAssessor = new ThreatAssessor({勇气:0.05});
            var tested:ThreatAssessor = new ThreatAssessor({勇气:0.05});
            var active:ThreatAssessor = new ThreatAssessor({勇气:0.05});
            var dedup:ThreatAssessor = new ThreatAssessor({勇气:0.5});
            scanBatch(snap,121,1,weak);
            dedup.updateRetreatUrgency(snap,121);
            dedup.updateSpatialAwareness(snap,121,source);
            var once:Number = dedup.getRetreatUrgency();
            dedup.updateSpatialAwareness(snap,121,source);
            check(once>0 && dedup.getRetreatUrgency()==once, "same warning consumed exactly once");
            dedup.updateSpatialAwareness(snap,122,source);
            check(dedup.getRetreatUrgency()==once && snap.softFireFrame==122, "same scan on next tick eligible once");
            actor.操控编号 = 0;
            dedup.updateSpatialAwareness(snap,122,source);
            check(snap.softFireFrame==-1 && snap.softFireScan==-1, "takeover invalidates waiver");
            actor.操控编号 = -1;
            for (var i:Number=0;i<8;i++) {
                var frame:Number = 124+4*i;
                actor._aiIncoming = baseline;
                scanBatch(snap,frame,3,weak);
                control.updateRetreatUrgency(snap,frame);
                control.updateSpatialAwareness(snap,frame,source);
                check(snap.softFireFrame != frame, "no arm leakage " + frame);
                actor._aiIncoming = fire;
                scanBatch(snap,frame,3,weak);
                tested.updateRetreatUrgency(snap,frame);
                tested.updateSpatialAwareness(snap,frame,source);
                check(snap.softFireFrame==frame && snap.softFireScan==frame, "qualified response " + frame);
                actor._aiIncoming = live;
                scanBatch(snap,frame,3,weak);
                active.updateRetreatUrgency(snap,frame);
                active.updateSpatialAwareness(snap,frame,source);
                check(snap.softFireFrame==-1 && snap.btCount==3
                    && active.getRetreatUrgency()==tested.getRetreatUrgency(), "live keeps warnings and matches budget " + frame);
            }
            check(control.getRetreatUrgency()>0.465 && tested.getRetreatUrgency()<=0.21, "sustained cheap warnings leave a response window");
            snap.hp = 430;
            scanBatch(snap,160,3,weak);
            active.updateRetreatUrgency(snap,160);
            active.updateSpatialAwareness(snap,160,source);
            check(active.getRetreatUrgency()>0.465 && snap.softFireFrame!=160, "real HP loss still retreats");
            actor._aiIncoming = fire;
            scanBatch(snap,160,3,weak);
            tested.updateRetreatUrgency(snap,160);
            tested.updateSpatialAwareness(snap,160,source);
            check(tested.getRetreatUrgency()>0.465 && snap.softFireFrame!=160, "experimental response cannot hide HP loss");
            fire.clear();
            check(fire.frame==-1 && fire.count==0, "release snapshot");
            snap.hp = actor.hp = 1000;
            benchmarkWarning(snap,8);
            benchmarkWarning(snap,32);
            benchmarkDepth(snap,8);
            benchmarkDepth(snap,32);
        } finally {
            cache.getEnemyCountInRange = oldRange;
            cache.getEnemyCount = oldCount;
            _root.gameworld = oldWorld;
            _root.控制目标 = oldPlayer;
            _root.暂停 = oldPause;
            w.removeMovieClip();
        }
    }

    private static function testApproach(u:MovieClip, t:MovieClip):Void {
        var mover:Object = Mover;
        var oldWalk:Function = mover.isDirectionWalkable;
        var oldFocus = _root.集中攻击目标;
        var oldAudit:Object = u._aiAudit;
        var oldMode = u.攻击模式;
        var oldState = u.状态;
        var oldOpponent = t.攻击模式;
        var oldX = u.跑X速度;
        var oldZ = u.跑Y速度;
        var ex = {isBodyCommitted:function():Boolean{return false;}, isAnimLocked:function():Boolean{return false;}};
        var manager = {getNearbyCount:function():Number{return 0;}, getEncirclement:function():Number{return 0;},
             getRetreatUrgency:function():Number{return 0;},getExecutor:function(){return ex;},
             hasQuietOpener:function(limit:Number, base:Number, seenFrames:Number):Boolean{return false;},
             canAngle:function():Boolean{return true;},approachReach:function():Number{return 380;}};
        var d = {self:u,target:t,arbiter:manager,xrange:90,zrange:25,bndUpDist:240,bndDownDist:300,
            bndLeftDist:600,bndRightDist:800,targetVX:0};
        try {
            _root.集中攻击目标 = "无";
            mover.isDirectionWalkable = function():Boolean{return true;};
            var offensive:Object = new SkillCandidateStrategy({});
            var s1 = {技能名:"气动波",距离min:50,距离max:400,上次使用时间:NaN,冷却:5,消耗:20};
            var s2 = {技能名:"瞬步斩",距离min:50,距离max:250,上次使用时间:NaN,冷却:5,消耗:20};
            var user = {mp:20,已学技能表:[s1,s2]};
            var context = {self:user,underFire:true,nowMs:6000};
            check(offensive.openingReach(context,90)==380,"opener capped by chase contract");
            s1.上次使用时间 = 1000;
            check(offensive.openingReach(context,90)==250,"opener on cooldown");
            user.mp = 12;
            check(offensive.openingReach(context,90)==90,"insufficient resource keeps basic range");
            var init:Object = {aiPressureArm:"budget",aiMotionPolicy:"arc",aiMotionStage:"lane"};
            HumanoidTrial.prepare(init,"兵种26");
            u._aiTrial = HumanoidTrial;
            u._aiAudit = init._aiAudit;
            check(AIEnvironment.approachPolicy(u)=="arc","round-only steering policy");
            var initialHp:Number = u.hp;
            var row:Object = {mc:u, pressure:u._aiAudit};
            HumanoidTrial.snapshot([row],10);
            u.hp = initialHp - 5;
            HumanoidTrial.snapshot([row],11);
            HumanoidTrial.snapshot([row],12);
            u.hp = initialHp;
            HumanoidTrial.snapshot([row],13);
            HumanoidTrial.snapshot([row],15);
            check(u._aiAudit.hpFrames==4 && u._aiAudit.hpTrail.length==3,"continuous HP prefix stops at gap");
            check(u._aiAudit.hpTrail[1][0]==1 && u._aiAudit.hpTrail[1][1]==initialHp-5
                  && u._aiAudit.hpTrail[2][0]==3 && u._aiAudit.hpTrail[2][1]==initialHp,"damage and recovery do not cancel");
            var training:Object = {aiPressureArm:"budget",aiPressureInput:"track",aiPressureRole:"opponent"};
            check(HumanoidTrial.prepare(training,"兵种26") && training._aiAudit.driver=="track","explicit hold-and-track driver");
            var other:Object = {aiPressureArm:"budget",aiPressureInput:"track",aiPressureRole:"opponent"};
            check(HumanoidTrial.prepare(other,"兵种278") && other._aiAudit.driver=="auto","cannot take over native actors");
            u.攻击模式 = "空手"; u.状态 = "空手跑"; t.攻击模式 = "双枪";
            u._aiAudit.motion.policy = "live";
            check(AIEnvironment.approachPolicy(u)=="live","active opener uses normal selection");
            u.攻击模式 = "长枪";
            check(AIEnvironment.approachPolicy(u)==null,"ranged posture excluded");
            u.攻击模式 = "兵器";
            check(AIEnvironment.approachPolicy(u)=="live","melee posture eligible");
            u.操控编号 = 0;
            check(AIEnvironment.approachPolicy(u)==null,"no steering during takeover");
            u.操控编号 = -1;
            u.攻击模式 = "空手";
            delete u._aiTrial;
            u._aiAudit.motion.policy = "wide";
            check(AIEnvironment.approachPolicy(u)=="live","no lab overrides in autonomous fights");
            u._aiTrial = HumanoidTrial;
            u._aiAudit.motion = null;
            check(AIEnvironment.approachPolicy(u)==null,"pressure-only experiments remain isolated");
            u.跑X速度 = 12.5; u.跑Y速度 = 5;
            var route:Object = new ApproachLaneStrategy();
            d.absdiff_x=d.diff_x=680;
            d.z=d.y=200;
            d.diff_z=d.absdiff_z=0;
            var previousPressure:Function = manager.hasQuietOpener;
            manager.hasQuietOpener=function(limit:Number, base:Number, seenFrames:Number):Boolean {
                return seenFrames >= 8 && limit==380 && limit>base;
            };
            d.targetObservedSince = 4;
            check(route.choose(d,11,1,0,"live",false)==1,"new target cannot qualify as quiet");
            route.reset();
            check(route.choose(d,12,1,0,"live",false)==0 && route.reason==13 && route.observed==8,
                "unopposed opener stays aligned after a complete window");
            check(route.choose(d,16,1,0,"live",false)==0 && route.reason==2,"one line choice per chase");
            route.reset();
            check(route.choose(d,12,1,0,"arc",false)==1,"individual control still angles");
            route.reset();
            check(route.choose(d,12,1,-1,"live",false)==1,"do not claim manual realignment");
            route.reset();
            d.diff_x=d.absdiff_x=681;
            check(route.choose(d,12,1,0,"live",false)==1,"farther than the opening horizon");
            route.reset();
            d.diff_x=d.absdiff_x=680;
            manager.hasQuietOpener=previousPressure;
            check(route.choose(d,12,1,0,"live",false)==1,"active pressure still offsets");
            route.reset();
            _root.集中攻击目标="forced";
            check(route.choose(d,4,1,0,"arc",false)==1,"hostile approach ignores player focus");
            route.reset();
            u.是否为敌人=false; t.是否为敌人=true;
            check(route.choose(d,4,1,0,"arc",false)==0 && route.reason==8,"allied approach respects player focus");
            u.是否为敌人=true; t.是否为敌人=false;
            _root.集中攻击目标="无";
            for (var side:Number=-1; side<=1; side+=2) {
                route.reset();
                var z:Number = 0;
                var directions:Array = [];
                var phases:Array = [];
                for (var i:Number = 0; i < 8; i++) {
                    d.absdiff_x = 680-50*i; d.diff_x = side*d.absdiff_x;
                    d.z = d.y = 200+z; d.diff_z = -z; d.absdiff_z = Math.abs(z);
                    var original:Number = z>16 ? -1 : 0;
                    var chosen:Number = route.choose(d,12+4*i,side,original,"arc",false);
                    directions.push(chosen);
                    phases.push(route.phase);
                    z += 20*chosen;
                }
                check(directions.join(",")=="1,1,0,0,-1,-1,0,0","out, hold, cut and no recross "+side);
                check(phases.join(",")=="1,1,2,2,3,0,0,0","same rules in both directions "+side);
            }
            route.reset();
            d.absdiff_x=d.diff_x=700;
            check(route.choose(d,68,1,0,"arc",true)==0 && route.phase==0,"support movement stays authoritative");
            check(route.choose(d,72,1,0,"watch",false)==0 && route.phase==1,"watch observes without steering");
            route.reset();
            u.操控编号=0;
            check(route.choose(d,76,1,0,"arc",false)==0 && route.phase==0,"manual control excludes approach");
            u.操控编号=-1;
            route.reset();
            d.absdiff_x=d.diff_x=465;
            check(route.choose(d,80,1,0,"arc",false)==0 && route.reason==10,"already on final approach");
            manager.approachReach=function():Number{return 250;};
            d.absdiff_x=d.diff_x=366;
            check(route.choose(d,104,1,0,"arc",false)==0 && route.reason==2,"a cooling opener must not send the actor out again");
            route.reset();
            check(route.choose(d,108,1,0,"arc",false)==1 && route.phase==1,"a new chase can reassess the opener");
            manager.approachReach=function():Number{return 380;};
            delete u._aiTrial;
            benchmarkApproach(d);
            testTeamLine(d);
            testClearance(d);
        } finally {
            u.操控编号=-1;
            u._aiAudit=oldAudit;
            delete u._aiTrial;
            u.攻击模式=oldMode; u.状态=oldState; t.攻击模式=oldOpponent;
            u.跑X速度=oldX; u.跑Y速度=oldZ;
            mover.isDirectionWalkable=oldWalk;
            _root.集中攻击目标=oldFocus;
        }
    }

    private static function testClearance(d:Object):Void {
        var u:MovieClip = d.self;
        var t:MovieClip = d.target;
        var old:Object=u._aiIncoming;
        var oldZ:Number=u.Z轴坐标;
        var oldCount:Number=u._btCount;
        var oldFrame:Number=u._btFrame;
        var oldShooter:MovieClip=u._btShooter;
        var oldCan:Function=d.arbiter.canAngle;
        var f:IncomingFire=new IncomingFire(u);
        var route:Object=new ApproachLaneStrategy();
        try {
            u._aiIncoming=f;
            d.diff_x=d.absdiff_x=680;
            d.z=d.y=u.Z轴坐标=200;
            d.absdiff_z=d.diff_z=0;
            check(route.choose(d,20,1,0,"live",false)==1 && f.watchZThrough==25,"observe only after a real angle");
            d.z=d.y=u.Z轴坐标=240;d.diff_z=-40;d.absdiff_z=40;
            d.btFrame=u._btFrame=24;d.btMinETA=4;u._btShooter=t;
            d.btCount=u._btCount=d.btDirX=1;
            var bullet={子弹威力:100,击倒率:12,霰弹值:2,Z轴坐标:200,Z轴攻击范围:80};
            f.sample(u,bullet,t,4,24,false,25);
            check(f.reason=="chain" && f.escapeMargin(d,24,1)==40,"full geometry, risk unchanged");
            bullet.Z轴坐标=286;
            check(f.escapeMargin(d,24,1)==40 && f.escapeMargin(d,24,-1)==0,"sample copied, not a bullet reference");
            check(f.escapeMargin(d,26,1)==0,"do not steer with old geometry");
            d.arbiter.canAngle=function():Boolean{return false;};
            check(route.choose(d,24,1,-1,"live",false)==1 && route.phase==4,"do not cut into incoming fire");
            check(route.choose(d,28,1,-1,"live",false)==-1 && route.phase==0,"no continuing override");
            d.btCount=u._btCount=d.btDirX=2;
            check(f.escapeMargin(d,24,1)==0,"missing samples veto the step");
            f.sample(u,bullet,t,4,24,false,25);
            check(f.escapeMargin(d,24,1)==0,"opposite directions invalidate the entire batch");
            f.clear();
            check(f.watchZThrough==-1 && f.edgeFrame==-1 && f.edgeDir==0,"edge observation clears on takeover");
        } finally {
            u._aiIncoming=old;u.Z轴坐标=oldZ;u._btCount=oldCount;
            u._btFrame=oldFrame;u._btShooter=oldShooter;d.arbiter.canAngle=oldCan;
        }
    }

    private static function testTeamLine(d:Object):Void {
        var u:MovieClip = d.self;
        var t:MovieClip = d.target;
        var wing:MovieClip = u._parent.createEmptyMovieClip("alignedWing",u._parent.getNextHighestDepth());
        var provider:Object = TargetCacheProvider;
        var old:Function = provider.getCache;
        var oldData:Object = u.unitAI.data;
        var oldBox:Object = u.aabbCollider;
        var ux:Number = u._x;
        var tx:Number = t._x;
        var tz:Number = t.Z轴坐标;
        var names:Object = {};
        var count:Number = 0;
        try {
            u._x=1000;
            t._x=d.tx=320;
            d.y=d.z=t.Z轴坐标=200;
            d.absdiff_x=680; d.diff_x=-680;
            d.diff_z=d.absdiff_z=0;
            u.unitAI.data=d;
            u.aabbCollider={left:988,right:1012};
            wing._x=1080; wing.Z轴坐标=200;
            wing.是否为敌人=u.是否为敌人;
            wing.操控编号=-1;
            wing.攻击模式="长枪";
            wing.状态="长枪跑";
            wing.hp=1000; wing.跑X速度=10;
            wing.unitAI={type:"Hero",data:{target:t,xrange:600,zrange:25}};
            wing.aabbCollider={left:1068,right:1092};
            names[u._name]=0; names[wing._name]=1;
            var cache:Object=new SortedUnitCache([u,wing],names,[988,1068],[1012,1092],1);
            provider.getCache=function(kind:String,lead:Object,age:Number):Object{
                if (kind=="友军" && lead===u && age==1) count++;
                return cache;
            };
            var path:Object=new ApproachLaneStrategy();
            check(path.choose(d,120,-1,0,"live",false)==0 && path.reason==12,"same target and allied opener in reach first");
            check(path.choose(d,124,-1,0,"live",false)==0 && path.reason==2 && count==1,"do not rescan once committed");
            path.reset();
            check(path.choose(d,128,-1,0,"solo",false)==1 && count==1,"independent treatment skips team gate");
            path.reset();
            wing.unitAI.data.target=u;
            check(path.choose(d,132,-1,0,"live",false)==1,"different target does not reserve the line");
            path.reset();
            wing.unitAI.data.target=t;
            wing.Z轴坐标=246;
            check(path.choose(d,136,-1,0,"live",false)==1,"ally is not aligned");
            path.reset();
            wing.Z轴坐标=200;wing.跑X速度=3;
            check(path.choose(d,140,-1,0,"live",false)==1,"late ally does not prevent an earlier opener");
            path.reset();
            wing.跑X速度=10;wing.状态="技能";
            check(path.choose(d,144,-1,0,"live",false)==1,"committed ally is not a ready shooter");
            path.reset();
            wing.状态="长枪行走"; wing.行走X速度=5;
            check(path.choose(d,148,-1,0,"live",false)==1,"do not predict a walking ally at sprint speed");
            path.reset();
            wing.行走X速度=7;
            check(path.choose(d,152,-1,0,"live",false)==0 && path.reason==12,"walking ally can reach the line within six ticks");
        } finally {
            u._x=ux; t._x=tx;t.Z轴坐标=tz;
            u.unitAI.data=oldData;u.aabbCollider=oldBox;
            provider.getCache=old;
            wing.removeMovieClip();
        }
    }

    private static function testMotion(u:MovieClip, t:MovieClip):Void {
        var mover:Object = Mover;
        var old:Function = mover.isDirectionWalkable;
        var focus = _root.集中攻击目标;
        var oldAudit:Object = u._aiAudit;
        var oldMode = u.攻击模式;
        var f:Number = AIEnvironment.getFrame();
        var helper:Object = HumanoidTrial;
        var ex:Object = {isBodyCommitted:function():Boolean { return false; },
            isAnimLocked:function():Boolean { return false; }};
        var d = {self:u, target:t, diff_x:260, diff_z:0, absdiff_x:260, absdiff_z:0, xrange:150, zrange:25,
            bndLeftDist:200, bndRightDist:200, bndUpDist:200, bndDownDist:200,
            arbiter:{getExecutor:function():Object { return ex; },getRepositionDir:function():Number {return -1;}}};
        try {
            mover.isDirectionWalkable = function():Boolean { return true; };
            _root.集中攻击目标 = "无";
            var init:Object = {aiPressureArm:"budget",aiMotionStage:"approach",aiMotionPolicy:"press"};
            check(HumanoidTrial.prepare(init, "兵种26") && init._aiAudit.motion != null, "movement recording is opt-in");
            u._aiAudit = init._aiAudit;
            u.攻击模式 = "兵器";
            u._btShooter = t;
            u._btCount = 4;
            u._btFrame = u._aiLightTick = u._aiLightScan = f;
            var a:Object = helper.steer(d, 1, 0, 1);
            check(a.trial && a.x == 1 && a.z == -1, "angle retains closing direction");
            helper.record(u, d, true);
            var m:Object = u._aiAudit.motion;
            check(m.rows.length == 1 && m.rows[0].length == 19 && m.rows[0][13] == 1
                && m.rows[0][14] == 0 && m.rows[0][16] == -1 && m.rows[0][18] == 0
                && m.changes == 1, "record requested and final axes separately");
            check(!helper.steer(d, 1, 0, 1).trial, "only one approach step");
            m.stage = "evade";
            d.diff_x = -135; d.absdiff_x = 135;
            a = helper.steer(d, 1, 1, 3);
            check(a.trial && a.x == 0 && a.z == 1, "hold melee X without losing Z evasion");
            d.diff_x = -325; d.absdiff_x = 325;
            a = helper.steer(d, 1, -1, 2);
            check(a.trial && a.x == -1 && a.z == -1, "recover gap to the left");
            u.攻击模式 = "长枪";
            check(!helper.steer(d,1,-1,3).trial, "no stance escalation");
            u.攻击模式 = "空手";
            _root.集中攻击目标 = "forced";
            check(AIEnvironment.getFocusTarget(u)=="无" && AIEnvironment.getFocusTarget(t)=="forced",
                  "friendly focus is not an opponent order");
            check(helper.steer(d,1,-1,3).trial, "enemy can still steer while player is focusing");
            u.是否为敌人=false; t.是否为敌人=true;
            check(!helper.steer(d,1,-1,3).trial, "allied focus order wins");
            u.是否为敌人=true; t.是否为敌人=false;
            _root.集中攻击目标 = "无";
            mover.isDirectionWalkable = function():Boolean { return false; };
            check(!helper.steer(d,1,-1,3).trial, "no steering through a wall");
            mover.isDirectionWalkable = function():Boolean { return true; };
            u._btFrame = f+1;
            check(!helper.steer(d,1,-1,3).trial, "no stale proof for another volley");
        } finally {
            mover.isDirectionWalkable = old;
            _root.集中攻击目标 = focus;
            u._aiAudit = oldAudit;
            u.攻击模式 = oldMode;
            delete u._aiMoveTick;
            delete u._aiLightTick;
            delete u._aiLightScan;
        }
    }

    private static function testLocalQueries():Void {
        var w:MovieClip = _root.createEmptyMovieClip("__aiLocalProof", _root.getNextHighestDepth());
        var a:MovieClip = w.createEmptyMovieClip("self", 1);
        var target:MovieClip = w.createEmptyMovieClip("target", 2);
        var boss:MovieClip = w.createEmptyMovieClip("boss", 3);
        a.hp满血值 = 500;
        a._x = 1000;
        a.是否为敌人 = false;
        a.Z轴坐标 = boss.Z轴坐标 = 20;
        boss.hp = boss.hp满血值 = 900;
        boss.是否为敌人 = true;
        var provider:Object = TargetCacheProvider;
        var old:Function = provider.getCache;
        var rows:Array = [];
        var keys:Array = [];
        try {
            provider.getCache = function():Object { return {data:rows,leftValues:keys}; };
            for (var side:Number=-1; side<=1; side+=2) {
                rows.length = keys.length = 0;
                for (var i:Number=0; i<12; i++) {
                    var x:Number = 1000 + side * (18 + 11 * i);
                    rows.push({_x:x,Z轴坐标:20,hp:100,hp满血值:100,是否为敌人:true,_parent:w});
                    keys.push(x-8);
                }
                boss._x = 1000 + side*240;
                rows.push(boss);
                keys.push(boss._x-8);
                if (side < 0) {rows.reverse(); keys.reverse();}
                var sample:Array = AIEnvironment.localOpponents(a,12,630,54,side,target);
                check(sample.length==1 && sample[0]===boss,"screened strong enemy " + side);
                check(AIEnvironment.localOpponents(a,12,630,54,-side,target).length==0,"direction " + side);
                check(AIEnvironment.localOpponents(a,12,630,54,0).length==12,"bounded sample " + side);
            }
        } finally {
            provider.getCache = old;
            w.removeMovieClip();
        }
    }

    private static function testSharedDefinitions():Void {
        var a:String = ArenaSkillCache.definitionKey("A",60,1,0.11);
        check(a!=ArenaSkillCache.definitionKey("A",60,2,0.11), "separate gear group");
        check(a!=ArenaSkillCache.definitionKey("A",60,1,0.12), "separate technique within bucket");
        check(a!=ArenaSkillCache.makeKey("A",60,1,0.11), "separate trial");
        var defs:Array = [{技能名:"小跳",类型:"躲避",功能:"高频位移",上次使用时间:39}];
        var x:Array = ArenaSkillCache.copyForUnit(defs);
        var y:Array = ArenaSkillCache.copyForUnit(defs);
        x[0].上次使用时间 = 51;
        check(x[0]!==y[0] && isNaN(y[0].上次使用时间) && defs[0].上次使用时间==39,"cooldown state never shared");
        check(AIEnvironment.isEvasion(x[0]) && !AIEnvironment.isReflexSkill(x[0]), "movement category does not grant reflex bonus");
        trace("AI Fire contract: light, mixed, authority, cache and mirrored queries");
    }

    private static function personality():Object {
        return {勇气:0, 智力:1, stanceMastery:0, stabilityFactor:1,
            weaponSwitchCost:0.2, weaponHysteresis:0.1, evalDepth:5,
            skillBaseBonus:0.15, comboPreference:0.4,
            w_damage:0.7, w_safety:0.3, w_resource:0.2, w_positioning:0.4, w_combo:0.25};
    }
    private static function candidates():Array {
        return [{name:"Attack",type:"attack"},
            {name:"Ranged",type:"skill",skill:{技能等级:7,类型:"火器",功能:"远程输出"}},
            {name:"Dodge",type:"skill",skill:{技能等级:2,类型:"格斗",功能:"躲避"}},
            {name:"Reload",type:"reload",score:0.7},
            {name:"PreBuff",type:"preBuff",score:0.4},
            {name:"Continue",type:"continue",score:0.3}];
    }
    private static function runScoring(debug:Boolean, level:Number, count:Number, record:Boolean):Object {
        _root.AI调试模式 = debug;
        _root.AI日志级别 = level;
        logCalls = logChars = 0;
        var actor:MovieClip = _root.createEmptyMovieClip("__aiScoreFixture", _root.getNextHighestDepth());
        actor.hp = 60; actor.hp满血值 = 100;
        var p:Object = personality();
        var stats:Object = {draws:0,beginCalls:0,modifyCalls:0,endCalls:0,scoredCalls:0};
        var scorer:UtilityEvaluator = new UtilityEvaluator(p);
        var scorerObject:Object = scorer;
        scorerObject._rng = {nextFloat:function():Number {
            var value:Number = ((stats.draws * 37 + 11) % 101) / 101;
            stats.draws++;
            return value;
        }};
        var mod:Object = {
            begin:function(ctx, data, scratch):Void {stats.beginCalls++; scratch.bias = ctx.frame % 3 * 0.01;},
            modify:function(c, ctx, traits, scratch):Number {stats.modifyCalls++; return scratch.bias + c.name.length * 0.001;},
            getName:function():String {return "FixtureMod";}
        };
        var post:Object = {
            begin:function(ctx, data, scratch):Void {stats.beginCalls++;},
            end:function(list, ctx, traits, scratch):Void {
                stats.endCalls++;
                for (var k:Number = 0; k < list.length; k++) {
                    if (list[k].type != "continue") list[k].score -= k * 0.013;
                }
            },
            getName:function():String {return "FixturePost";}
        };
        var pipeline:ScoringPipeline = new ScoringPipeline(scorer,[mod],[post]);
        var decisionTrace:DecisionTrace = new DecisionTrace();
        var traceObject:Object = decisionTrace;
        var originalScored:Function = traceObject.scored;
        traceObject.scored = function(c, dims, mods, posts):Void {
            stats.scoredCalls++;
            originalScored.call(this,c,dims,mods,posts);
        };
        var data = {self:actor,absdiff_x:240,xrange:300};
        var ctx = {frame:0,context:"Fixture",stance:{dimMod:[0.1,-0.1,0.05,0,0.2]},hpRatio:0.6};
        var signature:String = "";
        for (var i:Number = 0; i < count; i++) {
            ctx.frame = i;
            var list:Array = candidates();
            decisionTrace.begin("fixture",ctx,p);
            decisionTrace.setCandidateCounts(list.length,list.length);
            decisionTrace.setSourceSummary("Fixture");
            pipeline.scoreAll(list,ctx,data,actor,p,0.7,decisionTrace);
            var selected:Object = scorer.boltzmannSelect(list,0.7);
            if (decisionTrace.isEnabled()) decisionTrace.sampled(list,selected,0.7);
            decisionTrace.committed(selected,0.7);
            decisionTrace.flush();
            sink += selected.score;
            if (record) {
                signature += selected.name + ":";
                for (var j:Number = 0; j < list.length; j++) {
                    signature += list[j].name + "=" + list[j].score + "/" + list[j]._ew + ",";
                }
            }
        }
        var beforeEmpty:Number = stats.draws;
        check(scorer.boltzmannSelect([],0.7) == null, "empty selection " + debug + "/" + level);
        var one:Object = {name:"only",score:1};
        check(scorer.boltzmannSelect([one],0.7) === one && stats.draws == beforeEmpty,
            "empty/single selection consumes no RNG " + debug + "/" + level);
        actor.removeMovieClip();
        return {signature:signature,stats:stats,logs:logCalls,chars:logChars};
    }
    private static function testScoringFlags():Void {
        var full:Object = runScoring(true,3,24,true);
        check(full.logs == 24 && full.chars > 0, "FULL fixture exercised real formatting and log producer");
        var flags:Array = [[false,3],[true,0],[false,0],[false,1],[false,2]];
        for (var i:Number = 0; i < flags.length; i++) {
            var result:Object = runScoring(flags[i][0],flags[i][1],24,true);
            var name:String = flags[i].join("/");
            check(result.signature == full.signature, "scores/order/weights/selected action parity " + name);
            check(result.stats.draws == 24, "exact RNG count " + name);
            check(result.stats.beginCalls == 48 && result.stats.modifyCalls == 120 && result.stats.endCalls == 24,
                "modifier and post execution preserved " + name);
            if (flags[i][1] == 0) {
                check(result.logs == 0 && result.chars == 0, "OFF producer emits zero log characters " + name);
                check(result.stats.scoredCalls == 0, "OFF skips final trace-only traversal " + name);
            }
        }
    }
    private static function cacheSignature(bag:Object):String {
        if (bag == null) return "null";
        var keys:Array = [];
        for (var key:String in bag) keys.push(key);
        keys.sort();
        var result:String = "";
        for (var i:Number = 0; i < keys.length; i++) result += keys[i] + "=" + bag[keys[i]] + ";";
        return result;
    }
    private static function runWeapon(debug:Boolean, level:Number, legacy:Boolean, scenario:Number):Object {
        _root.AI调试模式 = debug; _root.AI日志级别 = level;
        estimatorCalls = logCalls = logChars = 0;
        var actor:MovieClip = _root.createEmptyMovieClip("__aiWeaponFixture",_root.getNextHighestDepth());
        actor.名字 = "fixture"; actor.hp = actor.hp满血值 = 100; actor.攻击模式 = "空手";
        if (scenario > 0) actor.刀 = {name:"fixture"};
        if (scenario > 1) {actor.手枪 = {value:{shot:0}}; actor.手枪弹匣容量 = 12;}
        if (scenario > 2) {actor.长枪 = {value:{shot:0}}; actor.长枪弹匣容量 = 30;}
        if (scenario == 4) {actor.手枪2 = {value:{shot:0}}; actor.手枪2弹匣容量 = 12;}
        actor.switches = 0;
        actor.攻击模式切换 = function(mode:String):Void {
            this.攻击模式 = mode == "手枪" && this.手枪2 ? "双枪" : mode;
            this.switches++;
            PlayerInfoProvider.invalidateDpsCache(this);
        };
        var data = {self:actor,target:null,arbiter:null,_retreatFailCount:0};
        var stance:StanceManager = new StanceManager();
        if (scenario == 5) {
            actor.攻击模式 = "长枪"; actor.长枪.value.shot = 30;
            data.target = {hp:100,hp满血值:100}; data.absdiff_x = 100;
            data.updateSelf = data.updateTarget = function():Void {};
            stance.syncStance("长枪");
        }
        var evaluator:WeaponEvaluator = new WeaponEvaluator(personality(),stance);
        var facade:Object = evaluator;
        // Frozen old behavior: before the change there was no independent post-switch warm-up.
        if (legacy) facade.warmDpsAfterSwitch = function(self:MovieClip,modes:Array):Void {};
        var scores:Array = [];
        var originalScore:Function = facade.finalModeScore;
        facade.finalModeScore = function():Number {
            var value:Number = originalScore.apply(this,arguments);
            if (this._lastWeaponSwitchFrame != _root.帧计时器.当前帧数) scores.push(arguments[1] + "=" + value);
            return value;
        };
        var frames:Array = [0,4,8,16,24,30,32,40,48,56,64,80,88,96,104];
        var signature:String = "";
        for (var i:Number = 0; i < frames.length; i++) {
            _root.帧计时器.当前帧数 = frames[i];
            if (frames[i] == 16 || frames[i] == 48) {
                actor.攻击模式 = "空手";
                PlayerInfoProvider.invalidateDpsCache(actor);
            }
            scores.length = 0;
            evaluator.evaluateWeaponMode(data);
            signature += frames[i] + ":" + actor.攻击模式 + "/" + actor.switches + "/"
                + data.xrange + "/" + data.xdistance + "/" + facade._lastWeaponSwitchFrame
                + "/" + scores.join(",") + "/" + cacheSignature(actor.估算) + "/" + estimatorCalls + "|";
        }
        var result:Object = {signature:signature,computes:estimatorCalls,switches:actor.switches,logs:logCalls};
        actor.removeMovieClip();
        return result;
    }
    private static function testWeaponFlags():Void {
        var estimator:Object = WeaponDpsEstimator;
        var oldUnarmed:Function = estimator.unarmedComboDPS;
        var oldMelee:Function = estimator.meleeComboDPS;
        var oldGun:Function = estimator.gunSustainedDPS;
        var oldReload:Function = estimator.gunReloadSeconds;
        var oldBurst:Function = estimator.gunBurstSeconds;
        estimator.unarmedComboDPS = function():Number {AIDiagnosticsTest.estimatorCalls++; return 10 + _root.帧计时器.当前帧数;};
        estimator.meleeComboDPS = function():Number {AIDiagnosticsTest.estimatorCalls++; return 60 + _root.帧计时器.当前帧数;};
        estimator.gunSustainedDPS = function(unit:MovieClip,mode:String):Number {
            AIDiagnosticsTest.estimatorCalls++;
            return (mode == "长枪" ? 180 : 120) + _root.帧计时器.当前帧数;
        };
        estimator.gunReloadSeconds = function():Number {return 1;};
        estimator.gunBurstSeconds = function():Number {return 2;};
        var witnessedOldDrift:Boolean = false;
        for (var scenario:Number = 0; scenario < 6; scenario++) {
            var oldOn:Object = runWeapon(true,3,true,scenario);
            var oldOff:Object = runWeapon(false,0,true,scenario);
            if (oldOn.signature != oldOff.signature) witnessedOldDrift = true;
            var flags:Array = [[true,3],[false,3],[true,0],[false,0]];
            for (var i:Number = 0; i < flags.length; i++) {
                var result:Object = runWeapon(flags[i][0],flags[i][1],false,scenario);
                check(result.signature == oldOn.signature, "weapon scores/cache stamps/compute count/modes parity " + scenario + "/" + flags[i].join("/"));
                if (!flags[i][0]) check(result.logs == 0, "weapon OFF has no log producer " + scenario + "/" + flags[i][1]);
            }
            if (scenario == 2) check(oldOn.switches > 0 && oldOn.computes > 0, "weapon fixture exercises actual switches and DPS cache");
        }
        check(witnessedOldDrift, "legacy debug OFF reproduces cache-timing divergence");
        var ttlActor:MovieClip = _root.createEmptyMovieClip("__aiTtlFixture",_root.getNextHighestDepth());
        estimatorCalls = 0;
        _root.帧计时器.当前帧数 = 0;
        check(PlayerInfoProvider.getUnarmedDPS(ttlActor) == 10 && estimatorCalls == 1, "DPS cache starts on actual read frame");
        _root.帧计时器.当前帧数 = 29;
        check(PlayerInfoProvider.getUnarmedDPS(ttlActor) == 10 && estimatorCalls == 1, "DPS cache is retained before the 30-frame boundary");
        _root.帧计时器.当前帧数 = 30;
        check(PlayerInfoProvider.getUnarmedDPS(ttlActor) == 40 && estimatorCalls == 2
            && ttlActor.估算._stamp_unarmed == 30, "DPS cache refreshes exactly at the 30-frame boundary");
        PlayerInfoProvider.invalidateDpsCache(ttlActor);
        check(PlayerInfoProvider.getUnarmedDPS(ttlActor) == 40 && estimatorCalls == 3, "explicit invalidation still recomputes inside the same frame");
        ttlActor.removeMovieClip();
        estimator.unarmedComboDPS = oldUnarmed; estimator.meleeComboDPS = oldMelee;
        estimator.gunSustainedDPS = oldGun; estimator.gunReloadSeconds = oldReload; estimator.gunBurstSeconds = oldBurst;
    }
    // 不含渲染、遍历队列或项目日志。对照用同样的写入和采样频率，仅切换新快照的开销。
    private static function benchmarkWarning(snap, count:Number):Void {
        var u:MovieClip = snap.self;
        var t:MovieClip = snap.target;
        var f:IncomingFire = new IncomingFire(u);
        var weak:Object = {子弹威力:1,击倒率:50,伤害类型:"物理"};
        var raw:Array = [];
        var sensed:Array = [];
        var frames:Number = 96;
        var accepted:Number = 0;
        for (var rep:Number = 0; rep < 5; rep++) {
            for (var side:Number = 0; side < 2; side++) {
                var enabled:Boolean = (rep+side)%2 == 0;
                f.clear();
                var start:Number = getTimer();
                for (var i:Number = 1; i <= frames; i++) {
                    u._btFrame = i; u._btCount = 0; u._btDirX = 0; u._btMinETA = 9999;
                    for (var j:Number = 0; j < count; j++) {
                        u._btCount++;
                        u._btDirX++;
                        if (4 < u._btMinETA) { u._btShooter = t; u._btMinETA = 4; }
                        if (enabled) f.sample(u,weak,t,4,i,false,25);
                    }
                    if ((i & 3) == 0) {
                        snap.btFrame = i; snap.btCount = snap.btDirX = count;
                        if (enabled && f.assess(snap,i,t,0,0,0) == "light") accepted++;
                    }
                    sink += u._btCount;
                }
                var elapsed:Number = getTimer()-start;
                if (enabled) sensed.push(elapsed); else raw.push(elapsed);
            }
        }
        check(accepted == frames*5/4, "all benchmark samples used " + count);
        trace("AS2_HOTPATH_BENCH ai_fire frames=" + frames + " warnings=" + count
            + " snapshot_ms=" + sensed.join(",") + " raw_ms=" + raw.join(",") + " accepted=" + accepted);
    }

    // 相同输入交错测量纵深记录，剥离不同次编译或系统负载对计时的影响。
    // 每帧都模拟刚错线，作为连续启用的压力上界。这里只测采样，不含仲裁和渲染。
    private static function benchmarkDepth(snap, amount:Number):Void {
        var u:MovieClip = snap.self;
        var t:MovieClip = snap.target;
        var oldZ = u.Z轴坐标;
        var oldCount = u._btCount;
        var f:IncomingFire = new IncomingFire(u);
        var packet:Object = {子弹威力:1,击倒率:50,伤害类型:"物理",Z轴坐标:200,Z轴攻击范围:25};
        var basic:Array = [];
        var active:Array = [];
        var frames:Number = 96;
        var verified:Number = 0;
        try {
            u.Z轴坐标 = 220;
            for (var rep:Number = 0; rep < 6; rep++) {
                for (var order:Number = 0; order < 2; order++) {
                    var enableDepth:Boolean = ((rep+order) & 1) == 0;
                    f.clear();
                    if (enableDepth) f.watchZThrough = frames;
                    var start:Number = getTimer();
                    for (var i:Number = 1; i <= frames; i++) {
                        for (var j:Number = 0; j < amount; j++) {
                            u._btCount = j + 1;
                            f.sample(u,packet,t,4,i,false,25);
                        }
                    }
                    var elapsed:Number = getTimer() - start;
                    if (enableDepth) active.push(elapsed); else basic.push(elapsed);
                    if (f.frame == frames && f.reason == null && f.count == amount
                            && (enableDepth ? f.edgeFrame == frames && f.edgeDir == 1 && f.edgeZ == 225 : f.edgeFrame == -1)) verified++;
                }
            }
        } finally {
            u.Z轴坐标 = oldZ;
            u._btCount = oldCount;
        }
        check(verified == 12, "depth sampling parity " + amount);
        trace("AS2_HOTPATH_BENCH ai_depth frames=" + frames + " warnings=" + amount
            + " active_ms=" + active.join(",") + " basic_ms=" + basic.join(",") + " verified=" + verified);
    }

    // 固定 8 次追击更新。只测选线和回切，使用上述桩化的地形与起手查询，不含渲染、寻路和真实选技。
    private static function benchmarkApproach(data:Object):Void {
        var path:Object = new ApproachLaneStrategy();
        var raw:Array = [];
        var cost:Array = [];
        var begins:Number = 0;
        var loops:Number = 96;
        for (var rep:Number = 0; rep < 5; rep++) {
            for (var order:Number = 0; order < 2; order++) {
                var enabled:Boolean = (rep+order)%2 == 0;
                var start:Number = getTimer();
                for (var i:Number = 0; i < loops; i++) {
                    if (enabled) path.reset();
                    for (var j:Number = 0; j < 8; j++) {
                        data.absdiff_x = data.diff_x = 680 - 50*j;
                        var offset:Number = Math.max(0, Math.min(Math.min(j, 2), 6-j)) * 20;
                        data.z = data.y = 200+offset;
                        data.absdiff_z = offset;
                        data.diff_z = -offset;
                        var original:Number = offset>16 ? -1 : 0;
                        if (enabled) {
                            var policy:String = AIEnvironment.approachPolicy(data.self);
                            sink += path.choose(data,12+j*4,1,original,policy,false);
                            if (policy=="live" && j==0 && path.phase==1) begins++;
                        } else sink += original;
                    }
                }
                var elapsed:Number = getTimer()-start;
                if (enabled) cost.push(elapsed); else raw.push(elapsed);
            }
        }
        check(begins==loops*5,"melee route benchmark actually entered");
        trace("AS2_HOTPATH_BENCH ai_lane updates=" + (8*loops) + " route_ms=" + cost.join(",")
            + " plain_ms=" + raw.join(",") + " started=" + begins);
    }

    private static function benchmarkTrace():Void {
        runScoring(true,3,5,false); runScoring(false,0,5,false);
        var full:Array = []; var off:Array = [];
        for (var rep:Number = 0; rep < 5; rep++) {
            for (var lane:Number = 0; lane < 2; lane++) {
                var isFull:Boolean = ((rep + lane) % 2 == 0);
                var start:Number = getTimer();
                runScoring(isFull,isFull ? 3 : 0,80,false);
                var elapsed:Number = getTimer() - start;
                if (isFull) full.push(elapsed); else off.push(elapsed);
            }
        }
        trace("AS2_HOTPATH_BENCH ai_trace iterations=80 full_ms=" + full.join(",") + " off_ms=" + off.join(",") + " sink=" + sink);
    }

    // The real assessor consumes a controlled UnitAIData-shaped snapshot, without
    // constructing the game world, HUD, player, weapon evaluator or scheduler.
    private static function qaMercStep(threat:ThreatAssessor, snap, frame:Number, age:Number):Number {
        snap.btFrame = frame - age;
        snap.self._btFrame = snap.btFrame;
        snap.self._btCount = snap.btCount;
        snap.self._btDirX = snap.btDirX;
        snap.self._btMinETA = snap.btMinETA;
        snap.self.hp = snap.hp;
        snap.self.hp满血值 = snap.hpMax;
        threat.updateRetreatUrgency(snap, frame);
        threat.updateSpatialAwareness(snap, frame);
        return threat.getRetreatUrgency();
    }

    private static function qaMercWindow(snap):Number {
        var threat:ThreatAssessor = new ThreatAssessor({勇气:0.5});
        var value:Number = 0;
        // Distinct, fresh pressure reports at four-frame intervals. Without the
        // budget the last sample exceeds 0.40. With the budget it reaches 0.28.
        for (var i:Number = 0; i < 10; i++) {
            value = qaMercStep(threat, snap, 100 + i * 4, 0);
        }
        return value;
    }

    private static function testMercPressure():Void {
        var world:MovieClip = _root.createEmptyMovieClip("__aiMercPressure", _root.getNextHighestDepth());
        var actor:MovieClip = world.createEmptyMovieClip("subject", world.getNextHighestDepth());
        var src:MovieClip = world.createEmptyMovieClip("source", world.getNextHighestDepth());
        var wrong:MovieClip = world.createEmptyMovieClip("other", world.getNextHighestDepth());
        var foreign:MovieClip = actor.createEmptyMovieClip("outside", actor.getNextHighestDepth());
        actor.等级 = 35;
        actor.操控编号 = -1;
        actor.是否为敌人 = false;
        actor.是否为佣兵 = true;
        actor.使用人形怪AI = true;
        actor.__mercArenaOpponent = false;
        actor._btShooter = src;
        actor._qaMercCount = 1;
        actor._qaMercNear = 1;
        actor._qaMercLeft = 0;
        actor._qaMercRight = 1;
        actor._qaMercQueries = 0;
        src.hp = wrong.hp = foreign.hp = 1000;
        src.等级 = wrong.等级 = foreign.等级 = 25;
        src.是否为敌人 = wrong.是否为敌人 = foreign.是否为敌人 = true;
        var snap = {self:actor, target:src, hp:1000, hpMax:1000, btCount:1, btDirX:-1, btMinETA:0};
        var cache:Object = TargetCacheManager;
        var oldNear:Function = cache.getEnemyCountInRange;
        var oldCount:Function = cache.getEnemyCount;
        try {
            cache.getEnemyCountInRange = function(t:Object, interval:Number, leftRange:Number, rightRange:Number, excludeSelf:Boolean):Number {
                if (leftRange > 0 && rightRange > 0) return t._qaMercNear;
                return leftRange > 0 ? t._qaMercLeft : t._qaMercRight;
            };
            cache.getEnemyCount = function(t:Object, interval:Number):Number {
                if (interval == 1) t._qaMercQueries++;
                return t._qaMercCount;
            };

            var steady:Number = qaMercWindow(snap);
            check(Math.abs(steady - 0.28) < 0.00001, "merc single visible opponent at exact +10 levels");
            check(actor._qaMercQueries > 0, "merc counts all opponents with interval one");
            actor.是否为佣兵 = false;
            var original:Number = qaMercWindow(snap);
            check(original > 0.40, "unmarked humanoid retains uncapped urgency");
            actor.__mercArenaOpponent = true;
            actor.是否为敌人 = true;
            src.是否为敌人 = false;
            check(qaMercWindow(snap) == steady, "arena opponent marker works across factions");
            actor.__mercArenaOpponent = false;
            actor.是否为佣兵 = true;
            actor.是否为敌人 = false;
            src.是否为敌人 = true;
            actor.操控编号 = 0;
            check(qaMercWindow(snap) == original, "controlled unit does not get merc budget");
            actor.操控编号 = -1;

            actor._qaMercCount = 2;
            check(qaMercWindow(snap) == original, "second distant opponent rejects single-source assumption");
            actor._qaMercCount = 0;
            check(qaMercWindow(snap) == original, "unavailable opponent count is not one");
            actor._qaMercCount = 1;
            actor._qaMercNear = 2;
            check(qaMercWindow(snap) == original, "nearby crowd veto even with inconsistent total");
            actor._qaMercNear = 1;
            actor._qaMercLeft = 1;
            check(qaMercWindow(snap) > original, "encirclement still raises urgency");
            actor._qaMercLeft = 0;

            src.等级 = 26;
            var softWindow:Number = qaMercWindow(snap);
            check(softWindow > steady && softWindow < original, "nine levels give only a brief light warning budget");
            src.等级 = 31;
            check(qaMercWindow(snap) == original, "four levels do not qualify");
            src.等级 = 45;
            check(qaMercWindow(snap) == original, "stronger opponent remains uncapped");
            src.等级 = 0;
            check(qaMercWindow(snap) == original, "unknown opponent level remains uncapped");
            src.等级 = 25;
            src.hp = 0;
            check(qaMercWindow(snap) == original, "dead source is not trusted");
            src.hp = 1000;
            src.是否为敌人 = false;
            check(qaMercWindow(snap) == original, "same side is not opposing pressure");
            delete src.是否为敌人;
            check(qaMercWindow(snap) == original, "unknown side not treated as hostile");
            src.是否为敌人 = true;
            actor._btShooter = wrong;
            check(qaMercWindow(snap) == original, "source differs from current target");
            actor._btShooter = null;
            check(qaMercWindow(snap) == original, "missing source fails closed");
            actor._btShooter = snap.target = foreign;
            check(qaMercWindow(snap) == original, "source in another parent is rejected");
            actor._btShooter = snap.target = src;

            snap.hp = 600;
            check(qaMercWindow(snap) == original, "exactly sixty percent is not healthy");
            snap.hp = 601;
            check(qaMercWindow(snap) == steady, "just above sixty percent allows budget");
            snap.hp = 1000;
            snap.hpMax = 0;
            check(qaMercWindow(snap) == original, "missing hp denominator fails closed");
            snap.hpMax = 1000;
            snap.btCount = 5;
            snap.btDirX = 3;
            check(qaMercWindow(snap) > steady, "opposite directions bypass budget");
            snap.btDirX = 5;
            check(qaMercWindow(snap) == steady, "five same-direction reports qualify");
            snap.btCount = snap.btDirX = 6;
            var dense:ThreatAssessor = new ThreatAssessor({勇气:0.5});
            check(qaMercStep(dense, snap, 80, 0) == steady, "isolated sixth report retains a budget");
            check(qaMercWindow(snap) > steady, "sustained dense pressure breaks the budget");
            snap.btCount = 1;
            snap.btDirX = 1;
            var ageCase:ThreatAssessor = new ThreatAssessor({勇气:0.5});
            check(qaMercStep(ageCase, snap, 100, -1) == 0, "future warning ignored");
            check(qaMercStep(ageCase, snap, 104, 2) == 0, "two-frame-old warning ignored");
            check(Math.abs(qaMercStep(ageCase, snap, 108, 1) - 0.065) < 0.00001, "one-frame-old warning counted");

            // Losing 5.5% is below the existing 7.5% raw courage tolerance but
            // above the 5% memory gate. Re-entering on the same frame must not
            // age that memory. A second four-frame decay would incorrectly cap.
            var burst:ThreatAssessor = new ThreatAssessor({勇气:0.5});
            for (var i:Number = 0; i < 10; i++) qaMercStep(burst, snap, 100 + i * 4, 0);
            snap.hp = 945;
            snap.btCount = snap.btDirX = 0;
            qaMercStep(burst, snap, 140, 0);
            snap.btCount = snap.btDirX = 1;
            var repeated:Number = qaMercStep(burst, snap, 140, 0);
            check(repeated > 0.29, "same-frame refresh keeps recent damage gate");
            check(Math.abs(qaMercStep(burst, snap, 144, 0) - steady) < 0.00001, "later frame may decay below five percent");
            snap.hp = 1000;

            var damage:ThreatAssessor = new ThreatAssessor({勇气:0.5});
            snap.btCount = snap.btDirX = 0;
            qaMercStep(damage, snap, 200, 0);
            snap.hp = 750;
            snap.btCount = snap.btDirX = 1;
            var hit:Number = qaMercStep(damage, snap, 204, 0);
            check(hit > 0.54, "real quarter-health loss and fresh cue remain additive above cap");
            var later:Number = qaMercStep(damage, snap, 248, 0);
            check(Math.abs(later - hit * 0.92) < 0.00001, "budget never erases existing urgency after memory expires");
            check(Math.abs(ThreatAssessor.budgetWarning(0.10, 0.40, 0.5) - 0.18) < 0.00001,
                "budget only clips the incoming increment");
            check(ThreatAssessor.budgetWarning(0.51, 0.30, 0.5) == 0,
                "existing urgency above cap gets no negative increment");
        } finally {
            cache.getEnemyCountInRange = oldNear;
            cache.getEnemyCount = oldCount;
            world.removeMovieClip();
        }
        check(cache.getEnemyCountInRange === oldNear && cache.getEnemyCount === oldCount, "merc cache fixture restored");
    }

    private static function qaEdgeData(actor:MovieClip, enemy:MovieClip, zPos:Number, targetZ:Number) {
        actor._x = 460;
        actor._y = actor.Z轴坐标 = zPos;
        actor.行走X速度 = 6;
        actor.状态 = "兵器行走";
        actor.是否为佣兵 = true;
        actor.__mercArenaOpponent = false;
        actor.操控编号 = -1;
        actor.是否为敌人 = false;
        actor._qaEdgeWalk = true;
        actor._qaEdgeCalls = 0;
        enemy._x = 650;
        enemy._y = enemy.Z轴坐标 = targetZ;
        enemy.hp = 100;
        enemy.是否为敌人 = true;
        var d = {self:actor, target:enemy, x:460, y:zPos, z:zPos, tx:650, ty:targetZ, tz:targetZ,
            diff_x:190, diff_z:targetZ-zPos, absdiff_x:190, absdiff_z:Math.abs(targetZ-zPos),
            xrange:100, zrange:25, targetHP:100, bndLeftDist:460, bndRightDist:1340,
            bndUpDist:zPos-230, bndDownDist:600-zPos,
            _unstuckUntilFrame:0, _unstuckX:0, _unstuckZ:0, _noProgressCount:0,
            _xNoProgressCount:0, _probeFailCount:0, _qaStuck:false};
        d.stuckProbeByCurrentPosition = function():Boolean { return this._qaStuck; };
        d.getStuckCheckCount = function():Number { return 0; };
        return d;
    }

    private static function qaEdgeStep(d, wx:Number, wz:Number, chaseFlag):Number {
        var actor:MovieClip = d.self;
        MovementResolver.clearInput(actor);
        if (chaseFlag == undefined) {
            MovementResolver.applyBoundaryAwareMovement(d, actor, wx, wz);
        } else {
            MovementResolver.applyBoundaryAwareMovement(d, actor, wx, wz, undefined, undefined, chaseFlag);
        }
        if (actor.上行 && actor.下行) return 9;
        return actor.上行 ? -1 : (actor.下行 ? 1 : 0);
    }

    private static function testMercEdge():Void {
        var world:MovieClip = _root.createEmptyMovieClip("__mercBoundaryQA", _root.getNextHighestDepth());
        var actor:MovieClip = world.createEmptyMovieClip("subject", world.getNextHighestDepth());
        var enemy:MovieClip = world.createEmptyMovieClip("foe", world.getNextHighestDepth());
        var motion:Object = Mover;
        var original:Function = motion.isDirectionWalkable;
        var oldFrame = _root.帧计时器.当前帧数;
        var oldMin = _root.Ymin;
        var oldMax = _root.Ymax;
        var hadMin:Boolean = _root.hasOwnProperty("Ymin");
        var hadMax:Boolean = _root.hasOwnProperty("Ymax");
        try {
            _root.帧计时器.当前帧数 = 100;
            _root.Ymin = 230;
            _root.Ymax = 600;
            motion.isDirectionWalkable = function(unit:MovieClip, dx:Number, dz:Number, span:Number):Boolean {
                unit._qaEdgeCalls++;
                return unit._qaEdgeWalk;
            };
            // 模拟实测 4 帧一轮的变向。先前进，再横移或折返，最后斜向回切。
            for (var turn:Number=-1; turn<=0; turn++) {
                for (var useIssued:Number=0; useIssued<=1; useIssued++) {
                    var series = qaEdgeData(actor,enemy,400,400);
                    _root.帧计时器.当前帧数=100;
                    qaEdgeStep(series,1,0,true);
                    if (useIssued) MovementResolver.finishInput(series,actor);
                    _root.帧计时器.当前帧数=104;
                    actor._x = series.x += 50;
                    qaEdgeStep(series,turn,1,true);
                    if (useIssued) MovementResolver.finishInput(series,actor);
                    _root.帧计时器.当前帧数=108;
                    actor._x = series.x += turn*50;
                    actor._y = actor.Z轴坐标 = series.y = series.z = 420;
                    qaEdgeStep(series,1,-1,true);
                    check((series._unstuckUntilFrame>108)==(useIssued==0),"prior issued axes vs false turnaround "+turn+"/"+useIssued);
                }
            }
            var stalled = qaEdgeData(actor,enemy,400,400);
            for (var si:Number=0; si<3; si++) {
                _root.帧计时器.当前帧数=120+4*si;
                qaEdgeStep(stalled,1,0,true);
                MovementResolver.finishInput(stalled,actor);
            }
            check(stalled._unstuckUntilFrame>128,"genuine stall still escapes after two failed moves");
            var slide = qaEdgeData(actor,enemy,400,400);
            for (si=0; si<4; si++) {
                _root.帧计时器.当前帧数=140+4*si;
                actor._y = actor.Z轴坐标 = slide.y = slide.z = 400+si*16;
                qaEdgeStep(slide,1,1,true);
                MovementResolver.finishInput(slide,actor);
            }
            check(slide._unstuckUntilFrame>152,"Z only slide does not mask blocked X");
            var cancel = qaEdgeData(actor,enemy,400,400);
            qaEdgeStep(cancel,1,0,true);
            MovementResolver.clearInput(actor);
            MovementResolver.finishInput(cancel,actor);
            check(cancel._lastProgressX==undefined && cancel._progressFrame<0, "composer canceled movement");
            _root.帧计时器.当前帧数=100;
            var d = qaEdgeData(actor, enemy, 306, 270);
            check(qaEdgeStep(d, 0, -1, undefined) == 1, "edge omitted chase flag retains old fallback");
            d = qaEdgeData(actor, enemy, 306, 270);
            check(qaEdgeStep(d, 0, -1, false) == 1, "edge explicit non-chase retains fallback");
            d = qaEdgeData(actor, enemy, 306, 270);
            check(qaEdgeStep(d, 0, -1, true) == -1 && actor._qaEdgeCalls > 0, "merc approaches top edge on clear probe");
            d = qaEdgeData(actor, enemy, 524, 560);
            check(qaEdgeStep(d, 1, 1, true) == 1 && actor.右行, "merc approaches bottom and keeps valid X");
            d = qaEdgeData(actor, enemy, 306, 270);
            actor.是否为佣兵 = false;
            check(qaEdgeStep(d, 0, -1, true) == 1, "generic humanoid retains edge fallback");
            d = qaEdgeData(actor, enemy, 306, 270);
            actor.是否为佣兵 = false;
            actor.unitAI = {type:"Hero"};
            check(qaEdgeStep(d, 0, -1, true) == -1, "autonomous Hero can pursue a live opponent at the edge");
            delete actor.unitAI;
            d = qaEdgeData(actor, enemy, 306, 270);
            actor.是否为佣兵 = false;
            actor.__mercArenaOpponent = true;
            actor.是否为敌人 = true;
            enemy.是否为敌人 = false;
            check(qaEdgeStep(d, 0, -1, true) == -1, "arena merc can chase near top");
            d = qaEdgeData(actor, enemy, 306, 270);
            actor.操控编号 = 0;
            check(qaEdgeStep(d, 0, -1, true) == 1, "controlled actor preserves edge margin");
            d = qaEdgeData(actor, enemy, 306, 270);
            actor._qaEdgeWalk = false;
            check(qaEdgeStep(d, 0, -1, true) == 1 && actor._qaEdgeCalls > 0, "blocked probe is not overridden");
            d = qaEdgeData(actor, enemy, 306, 270);
            d._qaStuck = true;
            check(qaEdgeStep(d, 0, -1, true) == 1 && d._unstuckUntilFrame > 100, "fresh unstuck selects old escape path");
            d = qaEdgeData(actor, enemy, 306, 270);
            d._unstuckUntilFrame = 120;
            d._unstuckZ = -1;
            check(qaEdgeStep(d, 0, -1, true) == 1, "active unstuck retains old margin");
            d = qaEdgeData(actor, enemy, 306, 270);
            actor._x = d.x = d.bndLeftDist = 65;
            d.bndRightDist = 1735;
            check(qaEdgeStep(d, -1, -1, true) == 1 && !actor.左行, "X wall veto");
            d = qaEdgeData(actor, enemy, 306, 270);
            actor._y = d.y = 301;
            d.bndUpDist = 71;
            d.bndDownDist = 299;
            check(qaEdgeStep(d, 0, -1, true) == 1, "airborne Y is not ground Z");
            d = qaEdgeData(actor, enemy, 306, 270);
            enemy.hp = d.targetHP = 0;
            check(qaEdgeStep(d, 0, -1, true) == 1, "dead target veto");
            d = qaEdgeData(actor, enemy, 306, 229);
            check(qaEdgeStep(d, 0, -1, true) == 1, "target beyond top edge veto");
            d = qaEdgeData(actor, enemy, 524, 601);
            check(qaEdgeStep(d, 0, 1, true) == -1, "target beyond bottom edge veto");
            d = qaEdgeData(actor, enemy, 306, 301);
            check(qaEdgeStep(d, 0, -1, true) == 1, "five pixel dead zone veto");
            d = qaEdgeData(actor, enemy, 306, 370);
            check(qaEdgeStep(d, 0, -1, true) == 1, "moving away from target veto");
            d = qaEdgeData(actor, enemy, 310, 270);
            check(qaEdgeStep(d, 0, -1, true) == -1, "at exactly eighty pixels original valid direction survives");
        } finally {
            motion.isDirectionWalkable = original;
            _root.帧计时器.当前帧数 = oldFrame;
            if (hadMin) _root.Ymin = oldMin;
            else delete _root.Ymin;
            if (hadMax) _root.Ymax = oldMax;
            else delete _root.Ymax;
            world.removeMovieClip();
        }
        check(motion.isDirectionWalkable === original, "edge walkability probe restored");
    }
}
