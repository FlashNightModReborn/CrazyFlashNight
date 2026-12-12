import org.flashNight.arki.component.Damage.*;
import org.flashNight.arki.component.Shield.Shield;
import org.flashNight.arki.component.StatHandler.*;
import org.flashNight.naki.RandomNumberEngine.PinkNoiseEngine;
import org.flashNight.arki.unit.Action.Skill.StealthSnipeSkill;
import org.flashNight.arki.component.Buff.BuffManager;
import org.flashNight.arki.bullet.BulletComponent.Init.BulletInitializer;

/**
 * DamageHandlersTest - 各伤害处理器的单元测试与管线性能基准
 *
 * 覆盖: CritDamageHandle, DodgeStateDamageHandle (default/bounce/penetration/miss),
 *       NanoToxicDamageHandle, LifeStealDamageHandle, CrumbleDamageHandle, ExecuteDamageHandle
 *
 * 启动:
 *   import org.flashNight.arki.component.Damage.*;
 *   DamageHandlersTest.runTests();
 */
class org.flashNight.arki.component.Damage.DamageHandlersTest {

    private static var _total:Number = 0;
    private static var _pass:Number = 0;
    private static var _fail:Number = 0;

    public static function getFailedCount():Number { return _fail; }

    // ========== 断言工具 ==========

    private static function assertEq(expected, actual, msg:String):Void {
        _total++;
        if (expected != actual) {
            _fail++;
            trace("[FAIL] " + msg);
            trace("  expected: " + expected);
            trace("  actual  : " + actual);
        } else {
            _pass++;
            trace("[PASS] " + msg);
        }
    }

    private static function assertFloatEq(expected:Number, actual:Number, delta:Number, msg:String):Void {
        _total++;
        var diff:Number = expected - actual;
        if (diff < 0) diff = -diff;
        if (diff > delta) {
            _fail++;
            trace("[FAIL] " + msg);
            trace("  expected: " + expected + " +/-" + delta);
            trace("  actual  : " + actual + " (diff=" + diff + ")");
        } else {
            _pass++;
            trace("[PASS] " + msg);
        }
    }

    private static function assertTrue(cond:Boolean, msg:String):Void {
        _total++;
        if (!cond) { _fail++; trace("[FAIL] " + msg); }
        else { _pass++; trace("[PASS] " + msg); }
    }

    // ========== Mock 工厂 ==========

    private static function freshResult():DamageResult {
        var r:DamageResult = new DamageResult();
        r.reset();
        return r;
    }

    private static function mockShield():Object {
        return {
            getStrength: function():Number { return 0; },
            getCapacity: function():Number { return 0; },
            consumeCapacity: function():Void {}
        };
    }

    private static function mockManager(dodgeState:String):Object {
        return {overlapRatio: 1, dodgeState: dodgeState};
    }

    // ========== 测试入口 ==========

    public static function runTests(skipBenchmarks:Boolean):Void {
        trace("===== DamageHandlers 测试套件 =====");
        _total = 0; _pass = 0; _fail = 0;

        // DodgeState 默认路径调用 _root.受击变红，确保存在
        if (_root.受击变红 == undefined) {
            _root.受击变红 = function():Void {};
        }

        test_Crit_基础暴击();
        test_Crit_EF_CRIT标记与不暴击();
        test_Crit_canHandle();
        test_Crit_盾强定向穿透();
        test_Crit_护盾容量额外削减与安全边界();
        test_CritResolver_规范化与非连乘合成();
        test_StealthSnipeSkill_全契约();

        test_DodgeState_默认路径();
        test_DodgeState_跳弹();
        test_DodgeState_过穿();
        test_DodgeState_躲闪();
        test_DodgeState_真伤免疫闪避();

        test_NanoToxic_基础毒素();
        test_NanoToxic_canHandle();

        test_LifeSteal_基础吸血();
        test_LifeSteal_canHandle();
        test_LifeSteal_canHandle_边界值();
        test_LifeSteal_溢出纯衰减段();
        test_LifeSteal_跨满血段();
        test_LifeSteal_低分段误差容忍();
        test_LifeSteal_高分段截断退化();
        test_LifeSteal_显示零守门();

        test_Crumble_基础击溃();
        test_Crumble_canHandle();

        test_Execute_触发斩杀();
        test_Execute_未达阈值();
        test_Execute_canHandle();

        test_createBasic_零值可选处理器不入管线();
        test_createBasic_正值可选处理器入管线();

        if (skipBenchmarks !== true) runOptimizationBenchmarks();

        trace("===== DamageHandlers 汇总: run=" + _total + " pass=" + _pass + " fail=" + _fail + " =====");
    }

    // ==================== CritDamageHandle ====================

    private static function test_Crit_基础暴击():Void {
        var h:CritDamageHandle = CritDamageHandle.getInstance();
        var bullet:Object = {
            破坏力: 100,
            暴击: function(b:Object):Number { return 1.5; }
        };
        var r:DamageResult = freshResult();
        h.handleBulletDamage(bullet, null, null, null, r);
        assertFloatEq(150, bullet.破坏力, 0.01, "Crit: 100*1.5=150");
        assertTrue((r._efFlags & 64) != 0, "Crit: mult>1 置位 EF_CRIT(bit6)");
        assertEq(32, r.damageSize, "Crit: 暴击字号至少为32");
    }

    private static function test_Crit_EF_CRIT标记与不暴击():Void {
        var h:CritDamageHandle = CritDamageHandle.getInstance();
        var bulletNoCrit:Object = {
            破坏力: 100,
            暴击: function(b:Object):Number { return 1.0; }
        };
        var rNo:DamageResult = freshResult();
        h.handleBulletDamage(bulletNoCrit, null, null, null, rNo);
        assertFloatEq(100, bulletNoCrit.破坏力, 0.01, "Crit未暴击: 破坏力不变");
        assertTrue((rNo._efFlags & 64) == 0, "Crit未暴击: EF_CRIT不置位");
        assertEq(28, rNo.damageSize, "Crit未暴击: damageSize保持28");

        var bulletFallback:Object = {
            破坏力: 100,
            暴击: "满血暴击",
            hitTarget: {hp: 100, hp满血值: 100}
        };
        var rFb:DamageResult = freshResult();
        h.handleBulletDamage(bulletFallback, null, null, null, rFb);
        assertFloatEq(150, bulletFallback.破坏力, 0.01, "Crit冷路径满血暴击: 100*1.5=150");
        assertTrue((rFb._efFlags & 64) != 0, "Crit冷路径满血暴击: EF_CRIT置位");

        var bulletInvalid:Object = {破坏力: 100, 暴击: {}};
        var rInv:DamageResult = freshResult();
        h.handleBulletDamage(bulletInvalid, null, null, null, rInv);
        assertFloatEq(100, bulletInvalid.破坏力, 0.01, "Crit冷路径空对象: 不产生NaN");
        assertTrue((rInv._efFlags & 64) == 0, "Crit冷路径空对象: 不置位EF_CRIT");
    }

    private static function test_Crit_canHandle():Void {
        var h:CritDamageHandle = CritDamageHandle.getInstance();
        assertTrue(h.canHandle({暴击: function():Number { return 2; }}), "Crit.canHandle: 有暴击=true");
        assertTrue(!h.canHandle({暴击: null}), "Crit.canHandle: null=false");
        assertTrue(!h.canHandle({}), "Crit.canHandle: 无属性=false");
    }

    private static function test_Crit_盾强定向穿透():Void {
        var shield:Object = {strength:100, capacity:50,
            getStrength:function():Number { return this.strength; },
            getCapacity:function():Number { return this.capacity; },
            consumeCapacity:function(value:Number):Void { this.capacity -= value; }};
        var crit:Function = function(b:Object):Number { return 1.5; };
        var bullet:Object = {破坏力:80, 子弹威力:80, 暴击:crit, nanoToxic:100, flags:0, additionalEffectDamage:0, nanoToxicDecay:0};
        var result:DamageResult = freshResult();
        CritDamageHandle.getInstance().handleBulletDamage(bullet, null, null, null, result);
        var target:Object = {损伤值:50, hp:300, shield:shield, 毒返:0};
        NanoToxicDamageHandle.getInstance().handleBulletDamage(bullet, {淬毒:0}, target, null, result);
        assertFloatEq(120, CritResolver.shieldPower(bullet), 0.01, "Crit盾强: 80*1.5=120仅用于盾强门槛");
        assertFloatEq(80, target.损伤值, 0.01, "Crit盾强: 120>100允许纳米毒素，毒伤公式不变");

        var weakBullet:Object = {破坏力:80, 子弹威力:80, 暴击:function(b:Object):Number { return 1; }, nanoToxic:100, flags:0};
        var weakTarget:Object = {损伤值:50, hp:300, shield:shield, 毒返:0};
        CritDamageHandle.getInstance().handleBulletDamage(weakBullet, null, null, null, freshResult());
        NanoToxicDamageHandle.getInstance().handleBulletDamage(weakBullet, {淬毒:0}, weakTarget, null, freshResult());
        assertFloatEq(50, weakTarget.损伤值, 0.01, "Crit盾强: 未暴击仍被100盾强阻挡");

        var executeBullet:Object = {破坏力:80, 子弹威力:80, 暴击:crit, 斩杀:90, 是否为敌人:true};
        var executeTarget:Object = {hp:300, hp满血值:300, 损伤值:50, shield:shield};
        var executeResult:DamageResult = freshResult();
        CritDamageHandle.getInstance().handleBulletDamage(executeBullet, null, null, null, executeResult);
        ExecuteDamageHandle.getInstance().handleBulletDamage(executeBullet, null, executeTarget, null, executeResult);
        assertEq(0, executeTarget.hp, "Crit盾强: 暴击允许按原阈值处决");
        assertEq(0, executeTarget.shield.capacity, "Crit盾强: 处决清空护盾容量的原合同不变");

        // 击溃(Crumble)盾强穿透与未暴击阻挡
        var noCritFn:Function = function(b:Object):Number { return 1; };
        var crumbleFailBullet:Object = {破坏力:80, 子弹威力:80, 暴击:noCritFn, 击溃:10, additionalEffectDamage:0};
        var crumbleFailTarget:Object = {hp:300, hp满血值:300, 损伤值:50, shield:shield};
        var crumbleFailRes:DamageResult = freshResult();
        CritDamageHandle.getInstance().handleBulletDamage(crumbleFailBullet, null, null, null, crumbleFailRes);
        CrumbleDamageHandle.getInstance().handleBulletDamage(crumbleFailBullet, null, crumbleFailTarget, null, crumbleFailRes);
        assertEq(300, crumbleFailTarget.hp满血值, "Crit盾强-击溃: 未暴击仍被100盾强阻挡");
        assertTrue(!(crumbleFailRes._crumbleDamage > 0), "Crit盾强-击溃: 未暴击不写入_crumbleDamage");

        var crumblePassBullet:Object = {破坏力:80, 子弹威力:80, 暴击:crit, 击溃:10, additionalEffectDamage:0};
        var crumblePassTarget:Object = {hp:300, hp满血值:300, 损伤值:50, shield:shield};
        var crumblePassRes:DamageResult = freshResult();
        CritDamageHandle.getInstance().handleBulletDamage(crumblePassBullet, null, null, null, crumblePassRes);
        CrumbleDamageHandle.getInstance().handleBulletDamage(crumblePassBullet, null, crumblePassTarget, null, crumblePassRes);
        assertEq(270, crumblePassTarget.hp满血值, "Crit盾强-击溃: 120>100允许击溃削减满血上限");
        assertEq(30, crumblePassRes._crumbleDamage, "Crit盾强-击溃: 写入配对_crumbleDamage");
        assertTrue((crumblePassRes._efFlags & 1) != 0, "Crit盾强-击溃: 置位EF_CRUMBLE");

        // 吸血(LifeSteal)盾强穿透与未暴击阻挡
        var stealFailShooter:Object = {hp:100, hp满血值:500};
        var stealFailBullet:Object = {破坏力:80, 子弹威力:80, 暴击:noCritFn, 吸血:20};
        var stealFailTarget:Object = {hp:300, 损伤值:100, shield:shield};
        var stealFailRes:DamageResult = freshResult();
        CritDamageHandle.getInstance().handleBulletDamage(stealFailBullet, null, null, null, stealFailRes);
        LifeStealDamageHandle.getInstance().handleBulletDamage(stealFailBullet, stealFailShooter, stealFailTarget, null, stealFailRes);
        assertEq(100, stealFailShooter.hp, "Crit盾强-吸血: 未暴击仍被100盾强阻挡");
        assertTrue((stealFailRes._efFlags & 32) == 0, "Crit盾强-吸血: 未暴击不置位EF_LIFESTEAL");

        var stealPassShooter:Object = {hp:100, hp满血值:500};
        var stealPassBullet:Object = {破坏力:80, 子弹威力:80, 暴击:crit, 吸血:20};
        var stealPassTarget:Object = {hp:300, 损伤值:100, shield:shield};
        var stealPassRes:DamageResult = freshResult();
        CritDamageHandle.getInstance().handleBulletDamage(stealPassBullet, null, null, null, stealPassRes);
        LifeStealDamageHandle.getInstance().handleBulletDamage(stealPassBullet, stealPassShooter, stealPassTarget, null, stealPassRes);
        assertEq(120, stealPassShooter.hp, "Crit盾强-吸血: 120>100允许按原公式吸血");
        assertTrue((stealPassRes._efFlags & 32) != 0, "Crit盾强-吸血: 置位EF_LIFESTEAL");

        // 玩家侧 0.25*伤害加成 计入暴击盾强穿透门槛，敌方不享受该补偿
        var bonusCritFn:Function = function():Number { return 1.5; };
        var shield700:Object = {getStrength: function():Number { return 700; }};

        var bonusShooter:Object = {hp:100, hp满血值:500, 伤害加成:1000};
        var bonusBullet:Object = {破坏力:360, 子弹威力:360, 暴击:bonusCritFn, 吸血:20};
        var bonusTarget:Object = {hp:300, 损伤值:100, shield:shield700};
        var bonusRes:DamageResult = freshResult();
        CritDamageHandle.getInstance().handleBulletDamage(bonusBullet, bonusShooter, bonusTarget, null, bonusRes);
        assertFloatEq(790, bonusBullet.__critShieldPower, 0.01, "Crit盾强补偿: 玩家 360*1.5 + 1000*0.25 = 790");
        assertFloatEq(790, CritResolver.shieldPower(bonusBullet), 0.01, "Crit盾强补偿: CritResolver.shieldPower 返回 790");
        LifeStealDamageHandle.getInstance().handleBulletDamage(bonusBullet, bonusShooter, bonusTarget, null, bonusRes);
        assertEq(120, bonusShooter.hp, "Crit盾强补偿: 790>700允许玩家吸血穿透");

        var enemyShooter:Object = {hp:100, hp满血值:500, 伤害加成:1000, 是否为敌人:true};
        var enemyBullet:Object = {破坏力:360, 子弹威力:360, 暴击:bonusCritFn, 吸血:20, 是否为敌人:true};
        var enemyTarget:Object = {hp:300, 损伤值:100, shield:shield700};
        var enemyRes:DamageResult = freshResult();
        CritDamageHandle.getInstance().handleBulletDamage(enemyBullet, enemyShooter, enemyTarget, null, enemyRes);
        assertFloatEq(540, enemyBullet.__critShieldPower, 0.01, "Crit盾强补偿: 敌方仅 360*1.5 = 540");
        LifeStealDamageHandle.getInstance().handleBulletDamage(enemyBullet, enemyShooter, enemyTarget, null, enemyRes);
        assertEq(100, enemyShooter.hp, "Crit盾强补偿: 敌方 540<=700 被盾强阻挡");

        var hfSnapshotBullet:Object = {破坏力:360, 子弹威力:360, 暴击:bonusCritFn, __huofengFinalPower:true};
        CritDamageHandle.getInstance().handleBulletDamage(hfSnapshotBullet, bonusShooter, null, null, freshResult());
        assertFloatEq(540, hfSnapshotBullet.__critShieldPower, 0.01, "Crit盾强补偿: 火凤终值子弹不重复叠加0.25*伤害加成");
    }

    private static function test_Crit_护盾容量额外削减与安全边界():Void {
        var noise:PinkNoiseEngine = PinkNoiseEngine.getInstance();
        var prevNoise:Function = noise.randomFluctuation;
        noise.randomFluctuation = function():Number { return 1; };
        var factory:DamageManagerFactory;
        try {
            factory = DamageManagerFactory.getFactory("Basic");
        } catch (err) {
            factory = DamageManagerFactory.createBasic();
        }
        try {
            var crit15:Function = function(b:Object):Number { return 1.5; };
            var makeTarget:Function = function(sh:Object):Object {
                return {hp:10000, hp满血值:10000, 防御力:300, 等级:10, 损伤值:0,
                    无敌:false, man:{无敌标签:false}, NPC:false, shield:sh};
            };
            var runHit:Function = function(power:Number, critFn:Function, isEnemy:Boolean, sh:Object, drainBonus, crumble:Number, dmgBonus:Number):DamageResult {
                var b:Object = {
                    子弹威力:power, 固伤:0, 百分比伤害:0,
                    伤害类型:"物理", 魔法伤害属性:null,
                    暴击:critFn, 是否为敌人:isEnemy,
                    nanoToxic:0, 吸血:0, 击溃:crumble, 斩杀:0,
                    霰弹值:1, 最小霰弹值:1, flags:0, additionalEffectDamage:0
                };
                if (drainBonus != undefined) b.critShieldDrainBonus = drainBonus;
                b.damageManager = factory.getDamageManager(b);
                var tgt:Object = makeTarget(sh);
                return DamageCalculator.calculateDamage(b, {伤害加成:dmgBonus}, tgt, 1, "未躲闪");
            };

            // 1) 玩家暴击打盾：总耗盾1.5x (100+50=150)，不额外放大透盾HP伤害(仍扣200)
            var sh1:Shield = Shield.createTemporary(1000, 100, -1, "p1");
            var t1:Object = makeTarget(sh1);
            var b1:Object = {子弹威力:400, 固伤:0, 百分比伤害:0, 伤害类型:"物理", 魔法伤害属性:null,
                暴击:crit15, 是否为敌人:false, nanoToxic:0, 吸血:0, 击溃:0, 斩杀:0,
                霰弹值:1, 最小霰弹值:1, flags:0, additionalEffectDamage:0};
            b1.damageManager = factory.getDamageManager(b1);
            var r1:DamageResult = DamageCalculator.calculateDamage(b1, {伤害加成:0}, t1, 1, "未躲闪");
            assertEq(9800, t1.hp, "暴击破盾-玩家暴击: 透盾HP伤害保持200(不膨胀)");
            assertEq(850, sh1.getCapacity(), "暴击破盾-玩家暴击: 护盾总消耗150 (100+50)");
            assertEq(150, r1._efShieldAbsorb, "暴击破盾-玩家暴击: 吸收跳字反映总耗盾150");
            assertTrue((r1._efFlags & 64) != 0 && (r1._efFlags & 256) != 0, "暴击破盾-玩家暴击: EF_CRIT与EF_SHIELD均置位");

            // 2) 非暴击同伤对照组：相同300伤仅消盾100，透盾HP同为200
            var sh2:Shield = Shield.createTemporary(1000, 100, -1, "p2");
            var t2:Object = makeTarget(sh2);
            var b2:Object = {子弹威力:600, 固伤:0, 百分比伤害:0, 伤害类型:"物理", 魔法伤害属性:null,
                暴击:null, 是否为敌人:false, nanoToxic:0, 吸血:0, 击溃:0, 斩杀:0,
                霰弹值:1, 最小霰弹值:1, flags:0, additionalEffectDamage:0};
            b2.damageManager = factory.getDamageManager(b2);
            var r2:DamageResult = DamageCalculator.calculateDamage(b2, {伤害加成:0}, t2, 1, "未躲闪");
            assertEq(9800, t2.hp, "暴击破盾-非暴击对照: 透盾HP同样为200");
            assertEq(900, sh2.getCapacity(), "暴击破盾-非暴击对照: 仅按盾强消耗100");
            assertEq(100, r2._efShieldAbsorb, "暴击破盾-非暴击对照: 吸收跳字为100");

            // 3) 敌方暴击安全边界：是否为敌人=true 不触发1.5x额外削盾
            var sh3:Shield = Shield.createTemporary(1000, 100, -1, "p3");
            var r3:DamageResult = runHit(400, crit15, true, sh3, undefined, 0, 0);
            assertEq(900, sh3.getCapacity(), "暴击破盾-敌方安全边界: 敌方暴击不额外消盾");
            assertEq(100, r3._efShieldAbsorb, "暴击破盾-敌方安全边界: 吸收跳字保持100");

            // 4) critShieldDrainBonus 覆盖、上限(1.0)与禁(0)
            var sh4a:Shield = Shield.createTemporary(1000, 100, -1, "p4a");
            runHit(400, crit15, false, sh4a, 0.8, 0, 0);
            assertEq(820, sh4a.getCapacity(), "暴击破盾-自定义系数0.8: 消耗100+80=180");

            var sh4b:Shield = Shield.createTemporary(1000, 100, -1, "p4b");
            runHit(400, crit15, false, sh4b, 2.5, 0, 0);
            assertEq(800, sh4b.getCapacity(), "暴击破盾-硬上限封顶1.0: 最多消耗100+100=200");

            var sh4c:Shield = Shield.createTemporary(1000, 100, -1, "p4c");
            runHit(400, crit15, false, sh4c, 0, 0, 0);
            assertEq(900, sh4c.getCapacity(), "暴击破盾-显式0关闭额外耗盾");

            // 5) 低残量破盾防重入：absorbDamage已击碎后不再二次consumeCapacity/onBreak
            var sh5:Shield = Shield.createTemporary(60, 100, -1, "low");
            var breaks:Number = 0;
            sh5.onBreakCallback = function(s:Object):Void { breaks++; };
            var t5:Object = makeTarget(sh5);
            var b5:Object = {子弹威力:400, 固伤:0, 百分比伤害:0, 伤害类型:"物理", 魔法伤害属性:null,
                暴击:crit15, 是否为敌人:false, nanoToxic:0, 吸血:0, 击溃:0, 斩杀:0,
                霰弹值:1, 最小霰弹值:1, flags:0, additionalEffectDamage:0};
            b5.damageManager = factory.getDamageManager(b5);
            var r5:DamageResult = DamageCalculator.calculateDamage(b5, {伤害加成:0}, t5, 1, "未躲闪");
            assertEq(1, breaks, "暴击破盾-低容破盾: onBreak仅触发一次");
            assertEq(0, sh5.getCapacity(), "暴击破盾-低容破盾: 盾容归零");
            assertEq(9760, t5.hp, "暴击破盾-低容破盾: 穿透HP扣240");
            assertEq(60, r5._efShieldAbsorb, "暴击破盾-低容破盾: 吸收跳字为实际60");

            // 6) 击溃+暴击+破盾端到端联动
            var sh6:Shield = Shield.createTemporary(1000, 100, -1, "crumble");
            var t6:Object = makeTarget(sh6);
            var b6:Object = {子弹威力:80, 固伤:0, 百分比伤害:0, 伤害类型:"物理", 魔法伤害属性:null,
                暴击:crit15, 是否为敌人:false, nanoToxic:0, 吸血:0, 击溃:10, 斩杀:0,
                霰弹值:1, 最小霰弹值:1, flags:0, additionalEffectDamage:0};
            b6.damageManager = factory.getDamageManager(b6);
            var r6:DamageResult = DamageCalculator.calculateDamage(b6, {伤害加成:320}, t6, 1, "未躲闪");
            assertEq(9000, t6.hp满血值, "暴击破盾-击溃联动: shieldPower=120>100扣上限1000");
            assertEq(8800, t6.hp, "暴击破盾-击溃联动: 击溃1000+穿透200共扣1200");
            assertEq(850, sh6.getCapacity(), "暴击破盾-击溃联动: 护盾总消耗150(100+50)");
            assertEq(150, r6._efShieldAbsorb, "暴击破盾-击溃联动: 吸收跳字为150");
        } finally {
            noise.randomFluctuation = prevNoise;
        }
    }

    private static function test_CritResolver_规范化与非连乘合成():Void {
        var customFn:Function = function(b:Object):Number { return 1.8; };
        assertTrue(CritResolver.fromConfig(customFn) === customFn, "CritResolver: Function原样透传引用");
        assertTrue(CritResolver.fromConfig(0) == null, "CritResolver: 0返回null");
        assertTrue(CritResolver.fromConfig(false) == null, "CritResolver: false返回null");
        assertTrue(CritResolver.fromConfig(null) == null, "CritResolver: null返回null");

        var fullHpFn:Function = CritResolver.fromConfig("满血暴击");
        assertTrue(fullHpFn != null, "CritResolver: 满血暴击生成函数");
        assertFloatEq(1.5, fullHpFn({hitTarget: {hp: 500, hp满血值: 500}}), 0.01, "CritResolver满血: 满血=1.5");
        assertFloatEq(1.0, fullHpFn({hitTarget: {hp: 400, hp满血值: 500}}), 0.01, "CritResolver满血: 非满血=1.0");
        assertFloatEq(1.0, fullHpFn({}), 0.01, "CritResolver满血: 缺失target安全返回1.0");

        var structFn:Function = CritResolver.fromConfig({cond: "fullHp", mult: 1.75});
        assertFloatEq(1.75, structFn({hitTarget: {hp: 100, hp满血值: 100}}), 0.01, "CritResolver结构对象: 自定义倍率1.75");

        var oldSuccessRate = _root.成功率;
        _root.成功率 = function(rate:Number):Boolean { return rate >= 25; };
        var composedHigh:Function = CritResolver.composeWithBonusRate(fullHpFn, 30);
        assertFloatEq(1.5, composedHigh({hitTarget: {hp: 500, hp满血值: 500}}), 0.01,
            "CritResolver非连乘: 满血1.5与加成不连乘, 保持1.5");
        assertFloatEq(1.5, composedHigh({hitTarget: {hp: 400, hp满血值: 500}}), 0.01,
            "CritResolver并发回补: 基础未暴击时按加成触发1.5");
        var composedCustom:Function = CritResolver.composeWithBonusRate(function():Number { return 2.5; }, 30);
        assertFloatEq(2.5, composedCustom({}), 0.01, "CritResolver兼容legacy高倍率: 保留2.5");
        assertFloatEq(36, CritResolver.combinedRate(20, 20), 0.01, "CritResolver合成概率: 20%+20%=36%");
        assertFloatEq(79.3, CritResolver.combinedRate(70, 31), 0.01, "CritResolver合成概率: 70%+30%*31%=79.3%");

        var fullHpBullet:Object = {hitTarget: {hp: 100, hp满血值: 100}};
        var tacOnly:Function = CritResolver.composeTacticalCrit(null, 2.2);
        assertFloatEq(2.2, tacOnly({}), 0.01, "composeTacticalCrit: 无基础暴击时返回战术倍率2.2");
        var tacVsFull18:Function = CritResolver.composeTacticalCrit("满血暴击", 1.8);
        assertFloatEq(1.8, tacVsFull18(fullHpBullet), 0.01, "composeTacticalCrit: 满血1.5 vs 1.8 取大 1.8");
        var tacVsFull22:Function = CritResolver.composeTacticalCrit("满血暴击", 2.2);
        assertFloatEq(2.2, tacVsFull22(fullHpBullet), 0.01, "composeTacticalCrit: 满血1.5 vs 2.2 取大 2.2");
        var tacVsHigh:Function = CritResolver.composeTacticalCrit(function():Number { return 2.5; }, 2.2);
        assertFloatEq(2.5, tacVsHigh({}), 0.01, "composeTacticalCrit: 高倍率2.5保留2.5不降档不连乘");
        var tacNoop:Function = CritResolver.composeTacticalCrit("满血暴击", 1.0);
        assertFloatEq(1.5, tacNoop(fullHpBullet), 0.01, "composeTacticalCrit: 无效战术倍率保留满血暴击1.5");

        _root.成功率 = oldSuccessRate;
    }

    private static function test_StealthSnipeSkill_全契约():Void {
        var oldSuccessRate = _root.成功率;
        var hadSkills:Boolean = (_root.主动战技函数 != undefined);
        var hadLongGunSkills:Boolean = (hadSkills && _root.主动战技函数.长枪 != undefined);
        var oldStealthHandler = hadLongGunSkills ? _root.主动战技函数.长枪.潜行瞄准 : undefined;

        StealthSnipeSkill.install(_root);
        assertTrue(_root.主动战技函数.长枪.潜行瞄准 != null, "StealthSnipe: install 注册战技处理器");

        // 1. 敌方隔离：禁释放、禁消费加成
        var enemy:Object = {hp: 100, 是否为敌人: true, 攻击模式: "长枪"};
        assertTrue(!StealthSnipeSkill.canRelease(enemy), "StealthSnipe: 敌方禁止释放");
        assertTrue(!StealthSnipeSkill.release(enemy), "StealthSnipe: 敌方 release 返回 false");

        // 2. 非消音长枪 180f 窗口 & 开火立即破隐（1.8x）
        var unsilShooter:Object = {hp: 500, hp满血值: 500, 攻击模式: "长枪"};
        unsilShooter.buffManager = new BuffManager(unsilShooter, null);
        assertTrue(StealthSnipeSkill.canRelease(unsilShooter), "StealthSnipe: 玩家长枪可释放");
        assertTrue(StealthSnipeSkill.release(unsilShooter), "StealthSnipe: 非消音长枪释放成功");
        assertTrue(StealthSnipeSkill.isActive(unsilShooter), "StealthSnipe: 释放后进入激活态");
        unsilShooter.buffManager.update(179);
        assertTrue(StealthSnipeSkill.isActive(unsilShooter), "StealthSnipe: 非消音窗口第179帧仍激活");
        unsilShooter.buffManager.update(1);
        assertTrue(!StealthSnipeSkill.isActive(unsilShooter), "StealthSnipe: 非消音窗口第180帧到期失活");

        assertTrue(StealthSnipeSkill.release(unsilShooter), "StealthSnipe: 窗口过期后可再次释放");
        var bUnsil1:Object = {霰弹值: 1};
        assertTrue(unsilShooter.__stealthSnipeBuff.consumeOnShot(unsilShooter, "长枪", bUnsil1), "StealthSnipe: 非消音首射写入战术倍率");
        assertFloatEq(1.8, bUnsil1.__tacticalCritMult, 0.01, "StealthSnipe: 非消音首射倍率 1.8");
        assertTrue(!StealthSnipeSkill.isActive(unsilShooter), "StealthSnipe: 开火立即破隐");
        assertTrue(unsilShooter.buffManager.getBuffById(StealthSnipeSkill.BUFF_ID) == null, "StealthSnipe: 破隐后移除Buff");

        // 3. 消音长枪 240f 窗口 & 首射 2.2x、第二发无加成
        var silShooter:Object = {hp: 500, hp满血值: 500, 攻击模式: "长枪", 长枪消音策略: {策略: "消音"}};
        silShooter.buffManager = new BuffManager(silShooter, null);
        assertTrue(StealthSnipeSkill.release(silShooter), "StealthSnipe: 消音长枪释放成功");
        silShooter.buffManager.update(239);
        assertTrue(StealthSnipeSkill.isActive(silShooter), "StealthSnipe: 消音窗口第239帧仍激活");
        silShooter.buffManager.update(1);
        assertTrue(!StealthSnipeSkill.isActive(silShooter), "StealthSnipe: 消音窗口第240帧到期失活");

        assertTrue(StealthSnipeSkill.release(silShooter), "StealthSnipe: 消音重新进入潜行");
        var buffRef:StealthSnipeSkill = silShooter.__stealthSnipeBuff;
        var bSil1:Object = {霰弹值: 1};
        assertTrue(buffRef.consumeOnShot(silShooter, "长枪", bSil1), "StealthSnipe: 消音首射命中战术倍率");
        assertFloatEq(2.2, bSil1.__tacticalCritMult, 0.01, "StealthSnipe: 消音长枪倍率 2.2");
        var bSil2:Object = {霰弹值: 1};
        assertTrue(!buffRef.consumeOnShot(silShooter, "长枪", bSil2), "StealthSnipe: 已破隐第二发不再触发");
        assertTrue(bSil2.__tacticalCritMult == undefined, "StealthSnipe: 第二发不写入 __tacticalCritMult");

        // 4. 多弹丸 / 联弹仅破隐不享加成
        assertTrue(StealthSnipeSkill.release(silShooter), "StealthSnipe: 多弹丸前重新潜行");
        var bMulti:Object = {霰弹值: 6};
        assertTrue(!silShooter.__stealthSnipeBuff.consumeOnShot(silShooter, "长枪", bMulti), "StealthSnipe: 多弹丸禁止享受战术暴击");
        assertTrue(bMulti.__tacticalCritMult == undefined, "StealthSnipe: 多弹丸不写 __tacticalCritMult");
        assertTrue(!StealthSnipeSkill.isActive(silShooter), "StealthSnipe: 多弹丸仍立即破隐");

        // 5. 双持/切枪按实际开火槽位判消音策略：手枪2 无消音、手枪 有消音
        var dualShooter:Object = {hp: 500, hp满血值: 500, 攻击模式: "长枪", 手枪消音策略: {策略: "消音"}};
        dualShooter.buffManager = new BuffManager(dualShooter, null);
        assertTrue(StealthSnipeSkill.release(dualShooter), "StealthSnipe: 双持槽位测试释放1");
        var bOffHand:Object = {霰弹值: 1};
        assertTrue(!dualShooter.__stealthSnipeBuff.consumeOnShot(dualShooter, "手枪2", bOffHand), "StealthSnipe: 无消音手枪2开火仅破隐无加成");
        assertTrue(bOffHand.__tacticalCritMult == undefined, "StealthSnipe: 手枪2不继承主手消音策略");
        assertTrue(!StealthSnipeSkill.isActive(dualShooter), "StealthSnipe: 副手开火同样破隐");

        assertTrue(StealthSnipeSkill.release(dualShooter), "StealthSnipe: 双持槽位测试释放2");
        var bMainHand:Object = {霰弹值: 1};
        assertTrue(dualShooter.__stealthSnipeBuff.consumeOnShot(dualShooter, "手枪", bMainHand), "StealthSnipe: 消音手枪槽位触发1.8x加成");
        assertFloatEq(1.8, bMainHand.__tacticalCritMult, 0.01, "StealthSnipe: 消音手枪战术倍率 1.8");

        // 6. 端到端 BulletInitializer.inheritShooterAttributes + 模板还原契约（禁连乘 3.3 / 4.95）
        _root.成功率 = function(rate:Number):Boolean { return true; };
        var e2eShooter:Object = {hp: 500, hp满血值: 500, 攻击模式: "长枪", 长枪消音策略: {策略: "消音"}, 暴击率: 100};
        e2eShooter.buffManager = new BuffManager(e2eShooter, null);
        assertTrue(StealthSnipeSkill.release(e2eShooter), "StealthSnipe-E2E: 进入消音潜行");

        var tpl:Object = {slotWeaponProjected: true, __slotBaseCrit: "满血暴击", 暴击: "满血暴击", 霰弹值: 1};
        var savedTplCrit = tpl.暴击;
        var applied:Boolean = e2eShooter.__stealthSnipeBuff.consumeOnShot(e2eShooter, "长枪", tpl);
        assertTrue(applied, "StealthSnipe-E2E: 首射派发写入战术倍率");
        var spawned1:Object = {
            slotWeaponProjected: tpl.slotWeaponProjected,
            __slotBaseCrit: tpl.__slotBaseCrit,
            暴击: tpl.暴击,
            __tacticalCritMult: tpl.__tacticalCritMult
        };
        if (applied) {
            tpl.暴击 = savedTplCrit;
            delete tpl.__tacticalCritMult;
        }
        BulletInitializer.inheritShooterAttributes(spawned1, e2eShooter);
        assertFloatEq(2.2, spawned1.暴击({hitTarget: {hp: 100, hp满血值: 100}}), 0.01, "StealthSnipe-E2E: 消音2.2 + 满血1.5 + 100%暴击率 取 max=2.2");
        assertTrue(tpl.__tacticalCritMult == undefined && tpl.暴击 == "满血暴击", "StealthSnipe-E2E: 可复用发射模板已还原无污染");

        var spawned2:Object = {
            slotWeaponProjected: tpl.slotWeaponProjected,
            __slotBaseCrit: tpl.__slotBaseCrit,
            暴击: tpl.暴击
        };
        BulletInitializer.inheritShooterAttributes(spawned2, e2eShooter);
        assertFloatEq(1.5, spawned2.暴击({hitTarget: {hp: 100, hp满血值: 100}}), 0.01, "StealthSnipe-E2E: 次发脱离潜行回落池A 1.5");

        StealthSnipeSkill.clear(unsilShooter);
        StealthSnipeSkill.clear(silShooter);
        StealthSnipeSkill.clear(dualShooter);
        StealthSnipeSkill.clear(e2eShooter);
        _root.成功率 = oldSuccessRate;
        if (!hadSkills) {
            delete _root.主动战技函数;
        } else if (!hadLongGunSkills) {
            delete _root.主动战技函数.长枪;
        } else if (oldStealthHandler === undefined) {
            delete _root.主动战技函数.长枪.潜行瞄准;
        } else {
            _root.主动战技函数.长枪.潜行瞄准 = oldStealthHandler;
        }
    }

    // ==================== DodgeStateDamageHandle ====================

    private static function test_DodgeState_默认路径():Void {
        var h:DodgeStateDamageHandle = DodgeStateDamageHandle.getInstance();
        var bullet:Object = {伤害类型: "物理", 是否为敌人: true, flags: 0};
        var target:Object = {损伤值: 55.7, hp: 300, 防御力: 50};
        var r:DamageResult = freshResult();
        r.damageSize = 28;
        h.handleBulletDamage(bullet, null, target, mockManager(""), r);
        assertEq(55, target.损伤值, "DodgeState默认: floor(55.7)=55");
        assertEq(28, r.damageSize, "DodgeState默认: damageSize不变");
    }

    private static function test_DodgeState_跳弹():Void {
        var h:DodgeStateDamageHandle = DodgeStateDamageHandle.getInstance();
        var bullet:Object = {伤害类型: "物理", 是否为敌人: true, flags: 0};
        var target:Object = {损伤值: 100, hp: 300, 防御力: 50};
        var r:DamageResult = freshResult();
        r.damageSize = 28;
        h.handleBulletDamage(bullet, null, target, mockManager("跳弹"), r);
        // bounce = max(floor(100 - 50/5), 1) = 90
        assertEq(90, target.损伤值, "DodgeState跳弹: 100-(50/5)=90");
        assertEq(7, r._dmgColorId, "DodgeState跳弹: 敌方颜色=7");
    }

    private static function test_DodgeState_过穿():Void {
        var h:DodgeStateDamageHandle = DodgeStateDamageHandle.getInstance();
        var bullet:Object = {伤害类型: "物理", 是否为敌人: true, flags: 0};
        var target:Object = {损伤值: 100, hp: 300, 防御力: 300};
        var r:DamageResult = freshResult();
        r.damageSize = 28;
        h.handleBulletDamage(bullet, null, target, mockManager("过穿"), r);
        // penetration = max(floor(100 * 300/600), 1) = 50
        assertEq(50, target.损伤值, "DodgeState过穿: 100*300/600=50");
        assertEq(9, r._dmgColorId, "DodgeState过穿: 敌方颜色=9");
    }

    private static function test_DodgeState_躲闪():Void {
        var h:DodgeStateDamageHandle = DodgeStateDamageHandle.getInstance();
        var bullet:Object = {伤害类型: "物理", 是否为敌人: true, flags: 0};
        var target:Object = {损伤值: 100, hp: 300, 防御力: 50};
        var r:DamageResult = freshResult();
        r.damageSize = 32;
        r._efFlags = 64;
        h.handleBulletDamage(bullet, null, target, mockManager("躲闪"), r);
        assertEq(0, target.损伤值, "DodgeState躲闪: 损伤=0");
        assertEq("MISS", r.dodgeStatus, "DodgeState躲闪: MISS状态");
        assertTrue((r._efFlags & 64) == 0, "DodgeState躲闪: 清除EF_CRIT(bit6)");
    }

    private static function test_DodgeState_真伤免疫闪避():Void {
        var h:DodgeStateDamageHandle = DodgeStateDamageHandle.getInstance();
        var bullet:Object = {伤害类型: "真伤", 是否为敌人: true, flags: 0};
        var target:Object = {损伤值: 55.7, hp: 300, 防御力: 50};
        var r:DamageResult = freshResult();
        h.handleBulletDamage(bullet, null, target, mockManager("躲闪"), r);
        assertEq(55, target.损伤值, "DodgeState真伤: 无视闪避, floor=55");
        assertTrue(r.dodgeStatus != "MISS", "DodgeState真伤: 不是MISS");
    }

    // ==================== NanoToxicDamageHandle ====================

    private static function test_NanoToxic_基础毒素():Void {
        var h:NanoToxicDamageHandle = NanoToxicDamageHandle.getInstance();
        // flags=0 → 不含FLAG_NORMAL(64) → nanoToxicAmount *= 0.3
        var bullet:Object = {nanoToxic: 100, flags: 0, 子弹威力: 999, additionalEffectDamage: 0, nanoToxicDecay: 0};
        var target:Object = {损伤值: 50, hp: 300, shield: mockShield(), 毒返: 0};
        var r:DamageResult = freshResult();
        r.actualScatterUsed = 1;
        h.handleBulletDamage(bullet, {淬毒: 0}, target, null, r);
        // 非普通: 100*0.3=30, 损伤=50+30=80
        assertFloatEq(80, target.损伤值, 0.01, "NanoToxic非普通: 50+100*0.3=80");
        assertTrue((r._efFlags & 2) != 0, "NanoToxic: EF_TOXIC已设置");
    }

    private static function test_NanoToxic_canHandle():Void {
        var h:NanoToxicDamageHandle = NanoToxicDamageHandle.getInstance();
        assertTrue(h.canHandle({nanoToxic: 10}), "NanoToxic.canHandle: >0=true");
        assertTrue(!h.canHandle({nanoToxic: 0}), "NanoToxic.canHandle: 0=false");
        assertTrue(!h.canHandle({}), "NanoToxic.canHandle: 无属性=false");
    }

    // ==================== LifeStealDamageHandle ====================

    private static function test_LifeSteal_基础吸血():Void {
        var h:LifeStealDamageHandle = LifeStealDamageHandle.getInstance();
        var bullet:Object = {吸血: 10, 子弹威力: 999};
        var shooter:Object = {hp: 80, hp满血值: 100};
        var target:Object = {损伤值: 200, hp: 300, shield: mockShield()};
        var r:DamageResult = freshResult();
        r.actualScatterUsed = 1;
        h.handleBulletDamage(bullet, shooter, target, null, r);
        // lifeSteal = floor(200*10/100) = 20, maxHeal = floor(150-80) = 70
        assertEq(100, shooter.hp, "LifeSteal: 80+20=100");
        assertTrue((r._efFlags & 32) != 0, "LifeSteal: EF_LIFESTEAL已设置");
    }

    private static function test_LifeSteal_canHandle():Void {
        var h:LifeStealDamageHandle = LifeStealDamageHandle.getInstance();
        assertTrue(h.canHandle({吸血: 10}), "LifeSteal.canHandle: >0=true");
        assertTrue(!h.canHandle({吸血: 0}), "LifeSteal.canHandle: 0=false");
    }

    private static function test_LifeSteal_canHandle_边界值():Void {
        var h:LifeStealDamageHandle = LifeStealDamageHandle.getInstance();
        assertTrue(!h.canHandle({吸血: -5}), "LifeSteal.canHandle: 负值=false");
        assertTrue(!h.canHandle({吸血: null}), "LifeSteal.canHandle: null=false");
        assertTrue(!h.canHandle({}), "LifeSteal.canHandle: 缺省=false");
    }

    // 设计契约：HP=M 起、lifesteal=M，C=0.5M，η₀=1
    // 期望 ΔO = 0.5M·(1-exp(-2)) ≈ 0.4323M → 取整 4323（M=10000）
    private static function test_LifeSteal_溢出纯衰减段():Void {
        var h:LifeStealDamageHandle = LifeStealDamageHandle.getInstance();
        var bullet:Object = {吸血: 10, 子弹威力: 999};
        var shooter:Object = {hp: 10000, hp满血值: 10000};
        var target:Object = {损伤值: 100000, hp: 999999, shield: mockShield()};
        var r:DamageResult = freshResult();
        r.actualScatterUsed = 1;
        h.handleBulletDamage(bullet, shooter, target, null, r);
        // part1=0; part2 = 5000*(1-exp(-2)) ≈ 4323.32 → 4323
        assertFloatEq(14323, shooter.hp, 1, "LifeSteal 纯溢出: HP=M+0.4323M (M=10000)");
        assertTrue((r._efFlags & 32) != 0, "LifeSteal 纯溢出: EF_LIFESTEAL置位");
    }

    // 设计契约：HP=0.8M、lifesteal=0.4M 横跨满血点
    // part1=0.2M (满血以下100%); part2 = 0.5M·(1-exp(-0.4)) ≈ 0.1648M → 1648
    private static function test_LifeSteal_跨满血段():Void {
        var h:LifeStealDamageHandle = LifeStealDamageHandle.getInstance();
        var bullet:Object = {吸血: 10, 子弹威力: 999};
        var shooter:Object = {hp: 8000, hp满血值: 10000};
        var target:Object = {损伤值: 40000, hp: 999999, shield: mockShield()};
        var r:DamageResult = freshResult();
        r.actualScatterUsed = 1;
        h.handleBulletDamage(bullet, shooter, target, null, r);
        // 8000 + 2000(满血以下) + 1648(衰减段) = 11648
        assertFloatEq(11648, shooter.hp, 1, "LifeSteal 跨满血: 8000→11648");
    }

    // 连续域设计契约："一次输入 X" 与"多次输入累计 X"等价。
    // 离散实现里只在"低分段 + 高基数"才近似成立——每段 part2 都被 (x|0) 截断，
    // 分段越细单段截断损失占比越高，最终回血量越偏低。
    //
    // 本测试用 1×M vs 2×0.5M（极低分段、M=10000）验收"低分段噪声 ≤ 个位数"。
    // 高分段截断行为由 test_LifeSteal_高分段截断退化 单独度量并固化。
    private static function test_LifeSteal_低分段误差容忍():Void {
        var h:LifeStealDamageHandle = LifeStealDamageHandle.getInstance();
        var bulletBig:Object = {吸血: 10, 子弹威力: 999};
        var bulletHalf:Object = {吸血: 10, 子弹威力: 999};

        // A 路：一次性 lifesteal=10000 → hp ≈ 14323
        var shooterA:Object = {hp: 10000, hp满血值: 10000};
        var targetA:Object = {损伤值: 100000, hp: 999999, shield: mockShield()};
        var rA:DamageResult = freshResult(); rA.actualScatterUsed = 1;
        h.handleBulletDamage(bulletBig, shooterA, targetA, null, rA);

        // B 路：两次 lifesteal=5000
        var shooterB:Object = {hp: 10000, hp满血值: 10000};
        var targetB:Object = {损伤值: 50000, hp: 999999, shield: mockShield()};
        var rB1:DamageResult = freshResult(); rB1.actualScatterUsed = 1;
        h.handleBulletDamage(bulletHalf, shooterB, targetB, null, rB1);
        var targetB2:Object = {损伤值: 50000, hp: 999999, shield: mockShield()};
        var rB2:DamageResult = freshResult(); rB2.actualScatterUsed = 1;
        h.handleBulletDamage(bulletHalf, shooterB, targetB2, null, rB2);

        // 容差 ≤2：每段单次取整误差 < 1，两段累计 < 2
        assertFloatEq(shooterA.hp, shooterB.hp, 2, "LifeSteal 低分段误差容忍: 1×M vs 2×0.5M 终态差 ≤ 2");
    }

    // 高分段下取整逐段吞噬：把"等价契约"破坏到肉眼可见的程度。
    // 把行为锚住，未来如果改成残差累加（保留小数尾巴跨段进位）这个测试会失败 →
    // 提醒人主动审视是否要变更契约。
    //
    // 参考值（M=10000）：
    //   1×10000     → hp ≈ 14323
    //   2×5000      → hp ≈ 14323（参见上一测试）
    //   100×100     → hp ≈ 14301（约损失 22）
    //   1000×10     → hp ≈ 14085（约损失 238）
    private static function test_LifeSteal_高分段截断退化():Void {
        var h:LifeStealDamageHandle = LifeStealDamageHandle.getInstance();
        var bullet:Object = {吸血: 10, 子弹威力: 999}; // lifesteal = floor(损伤*10/100)

        // 100×100：每段 lifesteal=100，期望 hp ≈ 14301 ± 5
        var shooterC:Object = {hp: 10000, hp满血值: 10000};
        for (var i:Number = 0; i < 100; i++) {
            var tgt:Object = {损伤值: 1000, hp: 999999, shield: mockShield()};
            var rC:DamageResult = freshResult(); rC.actualScatterUsed = 1;
            h.handleBulletDamage(bullet, shooterC, tgt, null, rC);
        }
        assertFloatEq(14301, shooterC.hp, 5, "LifeSteal 高分段截断: 100×100 终态 ≈ 14301（损失 ≈ 22）");

        // 1000×10：每段 lifesteal=10，截断更严重，期望 hp ≈ 14085 ± 10
        var shooterD:Object = {hp: 10000, hp满血值: 10000};
        for (var j:Number = 0; j < 1000; j++) {
            var tgtD:Object = {损伤值: 100, hp: 999999, shield: mockShield()};
            var rD:DamageResult = freshResult(); rD.actualScatterUsed = 1;
            h.handleBulletDamage(bullet, shooterD, tgtD, null, rD);
        }
        assertFloatEq(14085, shooterD.hp, 10, "LifeSteal 高分段截断: 1000×10 终态 ≈ 14085（损失 ≈ 238）");
    }

    // 显示守门：联弹下 healAmount < actualScatterUsed → perPellet=0，不应冒"+0 吸血"
    // hp=M、lifesteal=8、actualScatterUsed=16 → part2=7、perPellet=0
    private static function test_LifeSteal_显示零守门():Void {
        var h:LifeStealDamageHandle = LifeStealDamageHandle.getInstance();
        var bullet:Object = {吸血: 10, 子弹威力: 999};
        var shooter:Object = {hp: 10000, hp满血值: 10000};
        var target:Object = {损伤值: 80, hp: 999999, shield: mockShield()};
        var r:DamageResult = freshResult();
        r.actualScatterUsed = 16;
        h.handleBulletDamage(bullet, shooter, target, null, r);
        // 治疗仍然发生（hp 增加 7 左右），但 EF_LIFESTEAL 不置位以避免飘 "+0"
        assertTrue(shooter.hp > 10000, "LifeSteal 显示守门: 治疗仍生效，hp已增加");
        assertTrue((r._efFlags & 32) == 0, "LifeSteal 显示守门: perPellet=0 时 EF_LIFESTEAL 不置位");
    }

    // ==================== CrumbleDamageHandle ====================

    private static function test_Crumble_基础击溃():Void {
        var h:CrumbleDamageHandle = CrumbleDamageHandle.getInstance();
        var bullet:Object = {击溃: 10, 子弹威力: 999, additionalEffectDamage: 0};
        var target:Object = {损伤值: 50, hp: 300, hp满血值: 300, shield: mockShield()};
        var r:DamageResult = freshResult();
        h.handleBulletDamage(bullet, null, target, null, r);
        // crumble = floor(300*10/100) = 30
        assertEq(270, target.hp满血值, "Crumble: 300-30=270");
        assertEq(80, target.损伤值, "Crumble: 50+30=80");
        assertTrue((r._efFlags & 1) != 0, "Crumble: EF_CRUMBLE已设置");
    }

    private static function test_Crumble_canHandle():Void {
        var h:CrumbleDamageHandle = CrumbleDamageHandle.getInstance();
        assertTrue(h.canHandle({击溃: 5}), "Crumble.canHandle: >0=true");
        assertTrue(!h.canHandle({击溃: 0}), "Crumble.canHandle: 0=false");
    }

    // ==================== ExecuteDamageHandle ====================

    private static function test_Execute_触发斩杀():Void {
        var h:ExecuteDamageHandle = ExecuteDamageHandle.getInstance();
        var bullet:Object = {斩杀: 50, 子弹威力: 999, 是否为敌人: true};
        var target:Object = {
            hp: 100, hp满血值: 200, 损伤值: 80,
            shield: {
                getStrength: function():Number { return 0; },
                getCapacity: function():Number { return 0; },
                consumeCapacity: function():Void {}
            }
        };
        var r:DamageResult = freshResult();
        h.handleBulletDamage(bullet, null, target, null, r);
        // 剩余=100-80=20, 阈值=200*50/100=100, 20<100 → 斩杀
        assertEq(0, target.hp, "Execute触发: hp归零");
        assertTrue((r._efFlags & 4) != 0, "Execute: EF_EXECUTE已设置");
    }

    private static function test_Execute_未达阈值():Void {
        var h:ExecuteDamageHandle = ExecuteDamageHandle.getInstance();
        var bullet:Object = {斩杀: 10, 子弹威力: 999, 是否为敌人: true};
        var target:Object = {
            hp: 300, hp满血值: 300, 损伤值: 50,
            shield: {
                getStrength: function():Number { return 0; },
                getCapacity: function():Number { return 0; },
                consumeCapacity: function():Void {}
            }
        };
        var r:DamageResult = freshResult();
        h.handleBulletDamage(bullet, null, target, null, r);
        // 剩余=300-50=250, 阈值=300*10/100=30, 250>30 → 不触发
        assertEq(300, target.hp, "Execute未触发: hp不变");
        assertTrue((r._efFlags & 4) == 0, "Execute未触发: EF_EXECUTE未设置");
    }

    private static function test_Execute_canHandle():Void {
        var h:ExecuteDamageHandle = ExecuteDamageHandle.getInstance();
        assertTrue(h.canHandle({斩杀: 10}), "Execute.canHandle: >0=true");
        assertTrue(!h.canHandle({斩杀: 0}), "Execute.canHandle: 0=false");
        assertTrue(!h.canHandle({斩杀: -1}), "Execute.canHandle: 负值=false");
        assertTrue(!h.canHandle({斩杀: null}), "Execute.canHandle: null=false");
        assertTrue(!h.canHandle({}), "Execute.canHandle: 缺省=false");
    }

    // ==================== createBasic 管线回归 ====================

    private static function test_createBasic_零值可选处理器不入管线():Void {
        var factory:DamageManagerFactory = new DamageManagerFactory([
            CritDamageHandle.getInstance(),
            UniversalDamageHandle.getInstance(),
            DodgeStateDamageHandle.getInstance(),
            MultiShotDamageHandle.getInstance(),
            NanoToxicDamageHandle.getInstance(),
            LifeStealDamageHandle.getInstance(),
            CrumbleDamageHandle.getInstance(),
            ExecuteDamageHandle.getInstance()
        ], 64);

        var bullet:Object = {
            破坏力: 100,
            是否为敌人: true,
            伤害类型: "物理",
            魔法伤害属性: null,
            暴击: null,
            flags: 64,
            nanoToxic: 0,
            吸血: 0,
            击溃: 0,
            斩杀: 0,
            霰弹值: 1,
            最小霰弹值: 1
        };
        var mgr:DamageManager = factory.getDamageManager(bullet);
        var dump:String = mgr.toString();
        assertTrue(dump.indexOf("UniversalDamageHandle") >= 0, "createBasic零值: 含Universal");
        assertTrue(dump.indexOf("DodgeStateDamageHandle") >= 0, "createBasic零值: 含DodgeState");
        assertTrue(dump.indexOf("LifeStealDamageHandle") < 0, "createBasic零值: 不含LifeSteal");
        assertTrue(dump.indexOf("ExecuteDamageHandle") < 0, "createBasic零值: 不含Execute");
    }

    private static function test_createBasic_正值可选处理器入管线():Void {
        var factory:DamageManagerFactory = new DamageManagerFactory([
            CritDamageHandle.getInstance(),
            UniversalDamageHandle.getInstance(),
            DodgeStateDamageHandle.getInstance(),
            MultiShotDamageHandle.getInstance(),
            NanoToxicDamageHandle.getInstance(),
            LifeStealDamageHandle.getInstance(),
            CrumbleDamageHandle.getInstance(),
            ExecuteDamageHandle.getInstance()
        ], 64);

        var bullet:Object = {
            破坏力: 100,
            是否为敌人: true,
            伤害类型: "物理",
            魔法伤害属性: null,
            暴击: null,
            flags: 64,
            nanoToxic: 0,
            吸血: 5,
            击溃: 0,
            斩杀: 10,
            霰弹值: 1,
            最小霰弹值: 1
        };
        var mgr:DamageManager = factory.getDamageManager(bullet);
        var dump:String = mgr.toString();
        assertTrue(dump.indexOf("LifeStealDamageHandle") >= 0, "createBasic正值: 含LifeSteal");
        assertTrue(dump.indexOf("ExecuteDamageHandle") >= 0, "createBasic正值: 含Execute");
    }

    // ==================== 管线性能基准 ====================

    private static function runOptimizationBenchmarks():Void {
        trace("");
        trace("===== 优化对照基准 =====");

        benchmark_零斩杀管线收缩();

        trace("");
    }

    private static function benchmark_零斩杀管线收缩():Void {
        var ITERS:Number = 60000;
        var shooter:Object = {hp: 500, hp满血值: 500, 淬毒: 0};
        var factory:DamageManagerFactory = new DamageManagerFactory([
            CritDamageHandle.getInstance(),
            UniversalDamageHandle.getInstance(),
            DodgeStateDamageHandle.getInstance(),
            MultiShotDamageHandle.getInstance(),
            NanoToxicDamageHandle.getInstance(),
            LifeStealDamageHandle.getInstance(),
            CrumbleDamageHandle.getInstance(),
            ExecuteDamageHandle.getInstance()
        ], 64);
        var bullet:Object = {
            破坏力: 100,
            是否为敌人: true,
            伤害类型: "物理",
            魔法伤害属性: null,
            暴击: null,
            flags: 64,
            nanoToxic: 0,
            吸血: 0,
            击溃: 0,
            斩杀: 0,
            霰弹值: 1,
            最小霰弹值: 1,
            子弹威力: 999
        };
        var target:Object = {hp: 9999, hp满血值: 9999, 防御力: 300, 损伤值: 0, 等级: 10, 魔法抗性: null,
            无敌: false, man: {无敌标签: false}, NPC: false, shield: mockShield()};
        var oldMgr:DamageManager = new DamageManager([
            UniversalDamageHandle.getInstance(),
            DodgeStateDamageHandle.getInstance(),
            ExecuteDamageHandle.getInstance()
        ]);
        var newMgr:DamageManager = factory.getDamageManager(bullet);
        var resultOld:DamageResult = new DamageResult();
        var resultNew:DamageResult = new DamageResult();
        var i:Number;
        var t0:Number;

        t0 = getTimer();
        for (i = 0; i < ITERS; i++) {
            resultOld._efFlags = 0;
            resultOld._dmgColorId = 0;
            resultOld.damageSize = 28;
            resultOld.dodgeStatus = "";
            target.hp = 9999;
            target.损伤值 = 0;
            oldMgr.overlapRatio = 1;
            oldMgr.dodgeState = "";
            oldMgr.execute(bullet, shooter, target, resultOld);
        }
        var msOld:Number = getTimer() - t0;

        t0 = getTimer();
        for (i = 0; i < ITERS; i++) {
            resultNew._efFlags = 0;
            resultNew._dmgColorId = 0;
            resultNew.damageSize = 28;
            resultNew.dodgeStatus = "";
            target.hp = 9999;
            target.损伤值 = 0;
            newMgr.overlapRatio = 1;
            newMgr.dodgeState = "";
            newMgr.execute(bullet, shooter, target, resultNew);
        }
        var msNew:Number = getTimer() - t0;
        var improve:Number = msOld > 0 ? Math.round((msOld - msNew) * 10000 / msOld) / 100 : 0;

        trace("  零斩杀旧管线(含Execute): " + ITERS + "次 = " + msOld + "ms");
        trace("  零斩杀新管线(不含Execute): " + ITERS + "次 = " + msNew + "ms");
        trace("  零斩杀管线收缩提升: " + improve + "%");
    }

    private static function runPipelineBenchmark():Void {
        trace("");
        trace("===== 管线性能基准 =====");

        DamageManagerFactory.init();
        var ITERS:Number = 20000;
        var factory:DamageManagerFactory = DamageManagerFactory.getFactory("Basic");
        var shooterA:Object = {hp: 500, hp满血值: 500, 淬毒: 0};

        // --- 场景A: 最简物理子弹（仅 Universal + DodgeState） ---
        var bA:Object = {破坏力: 100, 是否为敌人: true, 伤害类型: "物理", 魔法伤害属性: null,
            暴击: null, nanoToxic: 0, 吸血: 0, 击溃: 0, 斩杀: null,
            霰弹值: 1, 最小霰弹值: 1, flags: 64};
        var tA:Object = {hp: 9999, hp满血值: 9999, 防御力: 300, 损伤值: 0, 等级: 10, 魔法抗性: null,
            无敌: false, man: {无敌标签: false}, NPC: false, shield: mockShield()};
        var rA:DamageResult = new DamageResult();
        var mgrA:DamageManager = factory.getDamageManager(bA);

        var i:Number;
        var t0:Number = getTimer();
        for (i = 0; i < ITERS; i++) {
            rA._efFlags = 0; rA._dmgColorId = 0; rA.damageSize = 28; rA.dodgeStatus = "";
            tA.损伤值 = 0; tA.hp = 9999;
            mgrA.overlapRatio = 1; mgrA.dodgeState = "";
            mgrA.execute(bA, shooterA, tA, rA);
        }
        var msA:Number = getTimer() - t0;

        // --- 场景B: 暴击+破击+毒+吸血（多处理器管线） ---
        var bB:Object = {破坏力: 100, 是否为敌人: true, 伤害类型: "破击", 魔法伤害属性: "电",
            暴击: function(b:Object):Number { return 1.5; },
            nanoToxic: 20, 吸血: 5, 击溃: 0, 斩杀: null,
            霰弹值: 1, 最小霰弹值: 1, flags: 64,
            子弹威力: 999, additionalEffectDamage: 0, nanoToxicDecay: 0};
        var tB:Object = {hp: 9999, hp满血值: 9999, 防御力: 300, 损伤值: 0, 等级: 10,
            魔法抗性: {电: 30, 基础: 10}, 无敌: false, man: {无敌标签: false}, NPC: false,
            shield: mockShield(), 毒返: 0};
        var rB:DamageResult = new DamageResult();
        var mgrB:DamageManager = factory.getDamageManager(bB);

        t0 = getTimer();
        for (i = 0; i < ITERS; i++) {
            rB._efFlags = 0; rB._dmgColorId = 0; rB.damageSize = 28; rB.dodgeStatus = "";
            rB.actualScatterUsed = 1; rB.deferChainDodgeState = false;
            tB.损伤值 = 0; tB.hp = 9999; tB.hp满血值 = 9999;
            bB.破坏力 = 100; bB.additionalEffectDamage = 0;
            mgrB.overlapRatio = 1; mgrB.dodgeState = "";
            mgrB.execute(bB, shooterA, tB, rB);
        }
        var msB:Number = getTimer() - t0;

        trace("  场景A(物理最简): " + ITERS + "次 = " + msA + "ms (" + Math.round(msA * 1000000 / ITERS) + " ns/call)");
        trace("  场景B(暴击破击毒吸): " + ITERS + "次 = " + msB + "ms (" + Math.round(msB * 1000000 / ITERS) + " ns/call)");
        trace("");
    }
}
