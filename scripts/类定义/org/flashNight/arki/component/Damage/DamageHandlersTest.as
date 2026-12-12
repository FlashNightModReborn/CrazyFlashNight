import org.flashNight.arki.component.Damage.*;
import org.flashNight.arki.component.Shield.Shield;
import org.flashNight.arki.component.StatHandler.*;
import org.flashNight.naki.RandomNumberEngine.PinkNoiseEngine;
import org.flashNight.arki.unit.Action.Skill.StealthSnipeSkill;
import org.flashNight.arki.component.Buff.BuffManager;
import org.flashNight.arki.component.Buff.Effect.ShieldBreakerEffect;
import org.flashNight.arki.bullet.BulletComponent.Init.BulletInitializer;
import org.flashNight.arki.bullet.BulletComponent.Queue.BulletHitEffectRegistry;
import org.flashNight.arki.bullet.BulletComponent.Lifecycle.HiddenWeaponEmitter;
import org.flashNight.arki.bullet.BulletComponent.Utils.ShootingAngleCalculator;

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
        test_Crit_护盾压制与毒暴互斥();
        test_Crit_护盾容量额外削减与安全边界();
        test_ShieldBreakerEffect_全契约();
        test_CritResolver_规范化与非连乘合成();
        test_StealthSnipeSkill_全契约();
        test_HiddenWeaponEmitter_全契约();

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

    private static function test_Crit_护盾压制与毒暴互斥():Void {
        var crit15:Function = function(b:Object):Number { return 1.5; };
        var noCritFn:Function = function(b:Object):Number { return 1; };

        // 1) 活跃护盾双向压制暴击：子弹威力80 <= 盾强100 时连暴击回调也不触发，且下游毒素/击溃/吸血/斩杀全部被100盾强阻挡
        var shield100:Shield = Shield.createTemporary(500, 100, -1, "sup100");
        var critCalls:Number = 0;
        var spyCrit:Function = function(b:Object):Number {
            critCalls++;
            return 1.5;
        };
        var supBullet:Object = {
            破坏力:80, 子弹威力:80, 暴击:spyCrit,
            nanoToxic:100, 击溃:10, 吸血:20, 斩杀:90,
            是否为敌人:true, flags:0, additionalEffectDamage:0, nanoToxicDecay:0
        };
        var supShooter:Object = {hp:100, hp满血值:500, 淬毒:0};
        var supTarget:Object = {损伤值:50, hp:300, hp满血值:300, shield:shield100, 毒返:0};
        var supRes:DamageResult = freshResult();
        CritDamageHandle.getInstance().handleBulletDamage(supBullet, supShooter, supTarget, null, supRes);
        NanoToxicDamageHandle.getInstance().handleBulletDamage(supBullet, supShooter, supTarget, null, supRes);
        CrumbleDamageHandle.getInstance().handleBulletDamage(supBullet, supShooter, supTarget, null, supRes);
        LifeStealDamageHandle.getInstance().handleBulletDamage(supBullet, supShooter, supTarget, null, supRes);
        ExecuteDamageHandle.getInstance().handleBulletDamage(supBullet, supShooter, supTarget, null, supRes);
        assertEq(0, critCalls, "护盾压制: 威力80<=100不调用暴击回调");
        assertFloatEq(80, supBullet.破坏力, 0.01, "护盾压制: 破坏力保持80");
        assertFloatEq(80, CritResolver.shieldPower(supBullet), 0.01, "护盾压制: CritResolver.shieldPower返回原始威力80");
        assertTrue((supRes._efFlags & 64) == 0, "护盾压制: 不置位EF_CRIT");
        assertFloatEq(50, supTarget.损伤值, 0.01, "护盾压制: 纳米毒素被100盾强阻挡");
        assertTrue((supRes._efFlags & 2) == 0, "护盾压制: 不置位EF_TOXIC");
        assertEq(300, supTarget.hp满血值, "护盾压制: 击溃被100盾强阻挡");
        assertTrue(!(supRes._crumbleDamage > 0), "护盾压制: 不写入_crumbleDamage");
        assertEq(100, supShooter.hp, "护盾压制: 吸血被100盾强阻挡");
        assertTrue((supRes._efFlags & 32) == 0, "护盾压制: 不置位EF_LIFESTEAL");
        assertEq(300, supTarget.hp, "护盾压制: 斩杀被100盾强阻挡");

        // 2) 移除0.25*伤害加成补偿后，玩家高伤害加成(+1000)且基础威力360 <= 盾强700 与敌方对称被压制
        var shield700:Shield = Shield.createTemporary(500, 700, -1, "sup700");
        var playerShooter:Object = {hp:100, hp满血值:500, 伤害加成:1000};
        var playerBullet:Object = {破坏力:360, 子弹威力:360, 暴击:spyCrit, 吸血:20};
        var playerTarget:Object = {hp:300, 损伤值:100, shield:shield700};
        var playerRes:DamageResult = freshResult();
        CritDamageHandle.getInstance().handleBulletDamage(playerBullet, playerShooter, playerTarget, null, playerRes);
        LifeStealDamageHandle.getInstance().handleBulletDamage(playerBullet, playerShooter, playerTarget, null, playerRes);
        assertEq(0, critCalls, "护盾压制: 360<=700无视玩家伤害加成，直接压制暴击");
        assertFloatEq(360, playerBullet.破坏力, 0.01, "护盾压制: 玩家高伤害加成不再触发暴击");
        assertTrue(playerBullet.__critShieldPower == undefined, "护盾压制: 不再写入__critShieldPower加宽字段");
        assertFloatEq(360, CritResolver.shieldPower(playerBullet), 0.01, "护盾压制: shieldPower仅返回原始360");
        assertTrue((playerRes._efFlags & 64) == 0, "护盾压制: 玩家侧360<=700不置位EF_CRIT");
        assertEq(100, playerShooter.hp, "护盾压制: 360<=700阻挡玩家吸血");

        var enemyShooter:Object = {hp:100, hp满血值:500, 伤害加成:1000, 是否为敌人:true};
        var enemyBullet:Object = {破坏力:360, 子弹威力:360, 暴击:spyCrit, 吸血:20, 是否为敌人:true};
        var enemyTarget:Object = {hp:300, 损伤值:100, shield:shield700};
        var enemyRes:DamageResult = freshResult();
        CritDamageHandle.getInstance().handleBulletDamage(enemyBullet, enemyShooter, enemyTarget, null, enemyRes);
        LifeStealDamageHandle.getInstance().handleBulletDamage(enemyBullet, enemyShooter, enemyTarget, null, enemyRes);
        assertEq(0, critCalls, "护盾压制: 敌方对称压制不调用暴击回调");
        assertTrue((enemyRes._efFlags & 64) == 0, "护盾压制: 敌方360<=700不置位EF_CRIT");
        assertEq(100, enemyShooter.hp, "护盾压制: 敌方360<=700阻挡吸血");

        // 3) 高基础威力穿透(120 > 100)：允许暴击，但CritResolver.shieldPower保持原始120，击溃/吸血/斩杀正常结算
        var penShield:Shield = Shield.createTemporary(500, 100, -1, "pen100");
        var penShooter:Object = {hp:100, hp满血值:500};
        var penBullet:Object = {破坏力:120, 子弹威力:120, 暴击:crit15, 击溃:10, 吸血:20, 斩杀:90, 是否为敌人:true, additionalEffectDamage:0};
        var penTarget:Object = {hp:300, hp满血值:300, 损伤值:50, shield:penShield};
        var penStealTarget:Object = {hp:300, 损伤值:100, shield:penShield};
        var penRes:DamageResult = freshResult();
        CritDamageHandle.getInstance().handleBulletDamage(penBullet, penShooter, penTarget, null, penRes);
        CrumbleDamageHandle.getInstance().handleBulletDamage(penBullet, penShooter, penTarget, null, penRes);
        LifeStealDamageHandle.getInstance().handleBulletDamage(penBullet, penShooter, penStealTarget, null, penRes);
        ExecuteDamageHandle.getInstance().handleBulletDamage(penBullet, penShooter, penTarget, null, penRes);
        assertFloatEq(180, penBullet.破坏力, 0.01, "高威力穿盾: 120>100允许暴击(120*1.5=180)");
        assertTrue((penRes._efFlags & 64) != 0, "高威力穿盾: 置位EF_CRIT");
        assertFloatEq(120, CritResolver.shieldPower(penBullet), 0.01, "高威力穿盾: shieldPower保持原始120(不1.5倍加宽)");
        assertEq(270, penTarget.hp满血值, "高威力穿盾: 120>100允许击溃削减上限");
        assertEq(30, penRes._crumbleDamage, "高威力穿盾: 写入_crumbleDamage=30");
        assertEq(120, penShooter.hp, "高威力穿盾: 120>100允许吸血");
        assertEq(0, penTarget.hp, "高威力穿盾: 120>100允许斩杀");
        assertEq(0, penShield.getCapacity(), "高威力穿盾: 斩杀清空护盾容量");

        // 4) 常规真伤：非抗真伤盾允许绕过暴击压制；抗真伤盾(getResistantCount()>0)仍按盾强压制
        var nonResShield:Shield = Shield.createTemporary(500, 100, -1, "nonRes");
        var trueBypassBullet:Object = {破坏力:80, 子弹威力:80, 伤害类型:"真伤", 暴击:crit15};
        var trueBypassRes:DamageResult = freshResult();
        CritDamageHandle.getInstance().handleBulletDamage(trueBypassBullet, null, {shield:nonResShield}, null, trueBypassRes);
        assertFloatEq(120, trueBypassBullet.破坏力, 0.01, "真伤护盾规则: 普通护盾允许常规真伤暴击");
        assertTrue((trueBypassRes._efFlags & 64) != 0, "真伤护盾规则: 普通护盾置位EF_CRIT");

        var resShield:Shield = Shield.createTemporary(500, 100, -1, "res");
        resShield.setResistBypass(true);
        assertTrue(resShield.getResistantCount() > 0, "真伤护盾规则: setResistBypass置位抗真伤计数");
        var trueBlockedBullet:Object = {破坏力:80, 子弹威力:80, 伤害类型:"真伤", 暴击:crit15};
        var trueBlockedRes:DamageResult = freshResult();
        CritDamageHandle.getInstance().handleBulletDamage(trueBlockedBullet, null, {shield:resShield}, null, trueBlockedRes);
        assertFloatEq(80, trueBlockedBullet.破坏力, 0.01, "真伤护盾规则: 抗真伤盾下80<=100仍压制暴击");
        assertTrue((trueBlockedRes._efFlags & 64) == 0, "真伤护盾规则: 抗真伤盾下不置位EF_CRIT");

        // 5) 空护盾不压制暴击
        var emptyShield:Shield = Shield.createTemporary(100, 500, -1, "empty");
        emptyShield.consumeCapacity(100);
        assertTrue(emptyShield.isEmpty(), "空盾不压制: 盾容耗尽后isEmpty为true");
        var emptyBullet:Object = {破坏力:80, 子弹威力:80, 暴击:crit15};
        var emptyRes:DamageResult = freshResult();
        CritDamageHandle.getInstance().handleBulletDamage(emptyBullet, null, {shield:emptyShield}, null, emptyRes);
        assertFloatEq(120, emptyBullet.破坏力, 0.01, "空盾不压制: 空护盾允许暴击");
        assertTrue((emptyRes._efFlags & 64) != 0, "空盾不压制: 空护盾置位EF_CRIT");

        // 6) 毒暴互不阻塞：暴击体系暂时不应影响毒体系，已暴击且穿透盾强时仍正常结算纳米毒素、置位EF_TOXIC、扣减淬毒与毒返
        var mutexShooter:Object = {淬毒:100};
        var returnCalled:Number = 0;
        var mutexTarget:Object = {
            损伤值:50, hp:300, shield:null, 毒返:0.5,
            毒返函数:function(dmg:Number, ret:Number):Void { returnCalled++; }
        };
        var critToxicBullet:Object = {
            破坏力:100, 子弹威力:999, 暴击:crit15,
            nanoToxic:100, flags:1, additionalEffectDamage:0, nanoToxicDecay:10
        };
        var critToxicRes:DamageResult = freshResult();
        CritDamageHandle.getInstance().handleBulletDamage(critToxicBullet, mutexShooter, mutexTarget, null, critToxicRes);
        NanoToxicDamageHandle.getInstance().handleBulletDamage(critToxicBullet, mutexShooter, mutexTarget, null, critToxicRes);
        assertFloatEq(150, critToxicBullet.破坏力, 0.01, "毒暴并行: 暴击正常生效");
        assertTrue((critToxicRes._efFlags & 64) != 0, "毒暴并行: 置位EF_CRIT");
        assertFloatEq(80, mutexTarget.损伤值, 0.01, "毒暴并行: 暴击命中仍正常叠加纳米毒素伤害(50+100*0.3=80)");
        assertTrue((critToxicRes._efFlags & 2) != 0, "毒暴并行: 暴击命中正常置位EF_TOXIC");
        assertEq(90, mutexShooter.淬毒, "毒暴并行: 暴击命中正常消耗近战淬毒10");
        assertEq(1, returnCalled, "毒暴并行: 暴击命中正常触发毒返函数");
        assertFloatEq(15, mutexTarget.淬毒, 0.01, "毒暴并行: 暴击命中正常写入目标毒返淬毒值(30*0.5=15)");

        var nonCritToxicBullet:Object = {
            破坏力:100, 子弹威力:999, 暴击:noCritFn,
            nanoToxic:100, flags:1, additionalEffectDamage:0, nanoToxicDecay:10
        };
        var nonCritToxicRes:DamageResult = freshResult();
        mutexTarget.损伤值 = 50;
        delete mutexTarget.淬毒;
        CritDamageHandle.getInstance().handleBulletDamage(nonCritToxicBullet, mutexShooter, mutexTarget, null, nonCritToxicRes);
        NanoToxicDamageHandle.getInstance().handleBulletDamage(nonCritToxicBullet, mutexShooter, mutexTarget, null, nonCritToxicRes);
        assertTrue((nonCritToxicRes._efFlags & 64) == 0, "毒暴并行-非暴击对照: 未置位EF_CRIT");
        assertFloatEq(80, mutexTarget.损伤值, 0.01, "毒暴并行-非暴击对照: 未暴击正常结算毒伤(50+100*0.3=80)");
        assertTrue((nonCritToxicRes._efFlags & 2) != 0, "毒暴并行-非暴击对照: 正常置位EF_TOXIC");
        assertEq(80, mutexShooter.淬毒, "毒暴并行-非暴击对照: 正常扣除近战淬毒10");
        assertEq(2, returnCalled, "毒暴并行-非暴击对照: 正常触发毒返函数");
        assertFloatEq(15, mutexTarget.淬毒, 0.01, "毒暴并行-非暴击对照: 正常写入目标淬毒毒返值(30*0.5=15)");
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

            // 6) 击溃+暴击+破盾端到端联动（高基础威力120>100穿透盾强）
            var sh6:Shield = Shield.createTemporary(1000, 100, -1, "crumble");
            var t6:Object = makeTarget(sh6);
            var b6:Object = {子弹威力:120, 固伤:0, 百分比伤害:0, 伤害类型:"物理", 魔法伤害属性:null,
                暴击:crit15, 是否为敌人:false, nanoToxic:0, 吸血:0, 击溃:10, 斩杀:0,
                霰弹值:1, 最小霰弹值:1, flags:0, additionalEffectDamage:0};
            b6.damageManager = factory.getDamageManager(b6);
            var r6:DamageResult = DamageCalculator.calculateDamage(b6, {伤害加成:280}, t6, 1, "未躲闪");
            assertEq(9000, t6.hp满血值, "暴击破盾-击溃联动: 子弹威力120>100扣上限1000");
            assertEq(8800, t6.hp, "暴击破盾-击溃联动: 击溃1000+穿透200共扣1200");
            assertEq(850, sh6.getCapacity(), "暴击破盾-击溃联动: 护盾总消耗150(100+50)");
            assertEq(150, r6._efShieldAbsorb, "暴击破盾-击溃联动: 吸收跳字为150");

            // 7) 护盾压制对照组：威力80<=100即使带伤害加成，也压制暴击、击溃与额外耗盾
            var sh7:Shield = Shield.createTemporary(1000, 100, -1, "supCtrl");
            var t7:Object = makeTarget(sh7);
            var b7:Object = {子弹威力:80, 固伤:0, 百分比伤害:0, 伤害类型:"物理", 魔法伤害属性:null,
                暴击:crit15, 是否为敌人:false, nanoToxic:0, 吸血:0, 击溃:10, 斩杀:0,
                霰弹值:1, 最小霰弹值:1, flags:0, additionalEffectDamage:0};
            b7.damageManager = factory.getDamageManager(b7);
            var r7:DamageResult = DamageCalculator.calculateDamage(b7, {伤害加成:80}, t7, 1, "未躲闪");
            assertTrue((r7._efFlags & 64) == 0, "暴击破盾-压制对照: 威力80<=100不置位EF_CRIT");
            assertEq(10000, t7.hp满血值, "暴击破盾-压制对照: 不触发击溃扣上限");
            assertEq(10000, t7.hp, "暴击破盾-压制对照: 全部被护盾吸收，不扣HP");
            assertEq(920, sh7.getCapacity(), "暴击破盾-压制对照: 仅吸收80，无额外暴击耗盾");
            assertEq(80, r7._efShieldAbsorb, "暴击破盾-压制对照: 吸收跳字为80");
        } finally {
            noise.randomFluctuation = prevNoise;
        }
    }

    private static function test_ShieldBreakerEffect_全契约():Void {
        var cfg:Object = {
            type: "shieldBreaker",
            stackGroup: "volatilePowderShieldBreaker",
            profileId: "volatilePowder",
            flatDrain: 60,
            powerRatio: 0.6,
            maxCapRatio: 0.03,
            maxCapRatioCap: 0.06,
            cooldownFrames: 12
        };
        var makeHit:Function = function(scatter:Number):DamageResult {
            var r:DamageResult = freshResult();
            r.dodgeStatus = "未躲闪";
            r.actualScatterUsed = scatter;
            return r;
        };
        var shooter1:Object = {name: "sbShooter1"};
        var shooter2:Object = {name: "sbShooter2"};

        // 1) 无视盾强门槛直削盾容：60 + floor(80*0.6) + floor(5000*0.03) = 258
        var sh1:Shield = Shield.createTemporary(5000, 500, -1, "sb1");
        var t1:Object = {hp:1000, 损伤值:0, shield:sh1};
        var r1:DamageResult = makeHit(1);
        assertTrue(ShieldBreakerEffect.applyToTarget(t1, shooter1, cfg, {子弹威力:80}, r1),
            "ShieldBreaker: 80<=500仍应无视盾强触发削盾");
        assertEq(4742, sh1.getCapacity(), "ShieldBreaker: 消耗盾容258(5000->4742)");
        assertTrue((r1._efFlags & 256) != 0, "ShieldBreaker: 置位EF_SHIELD");
        assertEq(258, r1._efShieldAbsorb, "ShieldBreaker: _efShieldAbsorb记录258");
        assertEq(1000, t1.hp, "ShieldBreaker: 不扣目标HP");
        assertEq(0, t1.损伤值, "ShieldBreaker: 不累加目标损伤值");

        // 2) 6% 上限封顶：maxCap=20000 时 capLimit=1200 < rawDrain(1860)
        var sh2:Shield = Shield.createTemporary(20000, 500, -1, "sb2");
        var t2:Object = {hp:1000, 损伤值:0, shield:sh2};
        var r2:DamageResult = makeHit(1);
        assertTrue(ShieldBreakerEffect.applyToTarget(t2, shooter1, cfg, {子弹威力:2000}, r2),
            "ShieldBreaker: 大盾触发成功");
        assertEq(18800, sh2.getCapacity(), "ShieldBreaker: 按6%封顶消耗1200");
        assertEq(1200, r2._efShieldAbsorb, "ShieldBreaker: 封顶跳字1200");

        // 3) flatDrain 保底：maxCap=200 时 6%=12 < flatDrain(60)，按60保底
        var sh3:Shield = Shield.createTemporary(200, 500, -1, "sb3");
        var t3:Object = {hp:1000, 损伤值:0, shield:sh3};
        var r3:DamageResult = makeHit(1);
        assertTrue(ShieldBreakerEffect.applyToTarget(t3, shooter1, cfg, {子弹威力:100}, r3),
            "ShieldBreaker: 小盾触发成功");
        assertEq(140, sh3.getCapacity(), "ShieldBreaker: 按flatDrain=60保底消耗");
        assertEq(60, r3._efShieldAbsorb, "ShieldBreaker: 保底跳字60");

        // 4) 12帧内置冷却与按(stackGroup, shooter)独立：update(11)仍冷却，update(1)后恢复
        var sh4:Shield = Shield.createTemporary(5000, 500, -1, "sb4");
        var t4:Object = {hp:1000, 损伤值:0, shield:sh4};
        t4.buffManager = new BuffManager(t4, null);
        assertTrue(BulletHitEffectRegistry.apply({子弹威力:80, hitBehavior:cfg}, shooter1, t4, makeHit(1)),
            "ShieldBreaker-ICD: 通过BulletHitEffectRegistry首次触发");
        assertEq(4742, sh4.getCapacity(), "ShieldBreaker-ICD: 首次扣258");
        assertTrue(!BulletHitEffectRegistry.apply({子弹威力:80, hitBehavior:cfg}, shooter1, t4, makeHit(1)),
            "ShieldBreaker-ICD: 同射手冷却中禁止连发");
        assertTrue(BulletHitEffectRegistry.apply({子弹威力:80, hitBehavior:cfg}, shooter2, t4, makeHit(1)),
            "ShieldBreaker-ICD: 不同射手独立冷却可立即触发");
        assertEq(4484, sh4.getCapacity(), "ShieldBreaker-ICD: 不同射手再扣258");
        t4.buffManager.update(11);
        assertTrue(!BulletHitEffectRegistry.apply({子弹威力:80, hitBehavior:cfg}, shooter1, t4, makeHit(1)),
            "ShieldBreaker-ICD: update(11)后仍剩1帧冷却");
        t4.buffManager.update(1);
        assertTrue(BulletHitEffectRegistry.apply({子弹威力:80, hitBehavior:cfg}, shooter1, t4, makeHit(1)),
            "ShieldBreaker-ICD: update(1)满12帧后恢复触发");
        assertEq(4226, sh4.getCapacity(), "ShieldBreaker-ICD: 恢复后再扣258");
        t4.buffManager.clearAllBuffs();
        t4.buffManager.destroy();

        // 5) 联弹不放大：actualScatterUsed=6 时盾容只扣单次258，跳字按floor(258/6)=43均摊且同帧后续弹片被ICD挡住
        var sh5:Shield = Shield.createTemporary(5000, 500, -1, "sb5");
        var t5:Object = {hp:1000, 损伤值:0, shield:sh5};
        t5.buffManager = new BuffManager(t5, null);
        var pRes1:DamageResult = makeHit(6);
        assertTrue(BulletHitEffectRegistry.apply({子弹威力:80, hitBehavior:cfg}, shooter1, t5, pRes1),
            "ShieldBreaker-联弹: 首颗弹片触发");
        assertEq(4742, sh5.getCapacity(), "ShieldBreaker-联弹: 仅扣单次258不乘以6");
        assertEq(43, pRes1._efShieldAbsorb, "ShieldBreaker-联弹: 跳字均摊为floor(258/6)=43");
        assertTrue(!BulletHitEffectRegistry.apply({子弹威力:80, hitBehavior:cfg}, shooter1, t5, makeHit(6)),
            "ShieldBreaker-联弹: 其余弹片同帧被ICD拦截");
        assertEq(4742, sh5.getCapacity(), "ShieldBreaker-联弹: 拦截后盾容保持4742");
        t5.buffManager.clearAllBuffs();
        t5.buffManager.destroy();

        // 6) 低残量干脆破盾：curCap=20，不溢出扣HP或损伤值，onBreak仅1次，空盾后不再触发
        var sh6:Shield = Shield.createTemporary(20, 500, -1, "sbBreak");
        var breaks:Number = 0;
        sh6.onBreakCallback = function(s:Object):Void { breaks++; };
        var t6:Object = {hp:1000, 损伤值:0, shield:sh6};
        var r6:DamageResult = makeHit(1);
        assertTrue(ShieldBreakerEffect.applyToTarget(t6, shooter1, cfg, {子弹威力:80}, r6),
            "ShieldBreaker-破盾: 低残量护盾成功击碎");
        assertEq(1, breaks, "ShieldBreaker-破盾: onBreak仅触发1次");
        assertEq(0, sh6.getCapacity(), "ShieldBreaker-破盾: 盾容归零");
        assertEq(20, r6._efShieldAbsorb, "ShieldBreaker-破盾: 吸收跳字为实际20");
        assertEq(1000, t6.hp, "ShieldBreaker-破盾: 溢出量不伤害HP");
        assertEq(0, t6.损伤值, "ShieldBreaker-破盾: 溢出量不写入损伤值");
        assertTrue(!ShieldBreakerEffect.applyToTarget(t6, shooter1, cfg, {子弹威力:80}, makeHit(1)),
            "ShieldBreaker-破盾: 空盾后再次命中返回false");
        assertEq(1, breaks, "ShieldBreaker-破盾: 空盾不重复触发onBreak");

        // 7) MISS / 全闪避联弹 / 无盾目标均不生效
        assertTrue(!BulletHitEffectRegistry.apply({子弹威力:80, hitBehavior:cfg}, shooter1, t1, {dodgeStatus:"MISS"}),
            "ShieldBreaker-边界: MISS不触发");
        assertTrue(!BulletHitEffectRegistry.apply({子弹威力:80, hitBehavior:cfg}, shooter1, t1,
            {dodgeStatus:"未躲闪", scatterModelEnabled:true, actualScatterUsed:3, scatterMissCount:3}),
            "ShieldBreaker-边界: 联弹全MISS不触发");
        assertTrue(!BulletHitEffectRegistry.apply({子弹威力:80, hitBehavior:cfg}, shooter1,
            {hp:1000, 损伤值:0, shield:null}, makeHit(1)),
            "ShieldBreaker-边界: 无盾目标不触发");

        // 8) 复用 DamageResult 单例的 _efShieldAbsorb 隔离与累加守卫
        var staleRes:DamageResult = makeHit(1);
        staleRes._efFlags = 0;
        staleRes._efShieldAbsorb = 9999;
        var shReuse1:Shield = Shield.createTemporary(5000, 500, -1, "sbReuse1");
        assertTrue(ShieldBreakerEffect.applyToTarget({hp:1000, 损伤值:0, shield:shReuse1}, shooter1, cfg, {子弹威力:80}, staleRes),
            "ShieldBreaker-复用隔离: 未置位EF_SHIELD时仍正常触发");
        assertTrue((staleRes._efFlags & 256) != 0, "ShieldBreaker-复用隔离: 置位EF_SHIELD");
        assertEq(258, staleRes._efShieldAbsorb, "ShieldBreaker-复用隔离: 忽略残留_efShieldAbsorb=9999，仅记录258");

        var accumRes:DamageResult = makeHit(1);
        accumRes._efFlags = 256;
        accumRes._efShieldAbsorb = 100;
        var shReuse2:Shield = Shield.createTemporary(5000, 500, -1, "sbReuse2");
        assertTrue(ShieldBreakerEffect.applyToTarget({hp:1000, 损伤值:0, shield:shReuse2}, shooter1, cfg, {子弹威力:80}, accumRes),
            "ShieldBreaker-同发累加: 已置位EF_SHIELD时正常触发");
        assertEq(358, accumRes._efShieldAbsorb, "ShieldBreaker-同发累加: 累加100+258=358");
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
        var rollCalls:Number = 0;
        _root.成功率 = function(rate:Number):Boolean {
            rollCalls++;
            return rate >= 25;
        };
        var hybridCfg:Object = {cond: "fullHp", chance: 30};
        var hybridFn:Function = CritResolver.fromConfig(hybridCfg);
        assertFloatEq(1.5, hybridFn({hitTarget: {hp: 500, hp满血值: 500}}), 0.01,
            "CritResolver复合满血: 目标满血优先触发1.5");
        assertEq(0, rollCalls, "CritResolver复合满血: 满血命中不消耗概率判定");
        assertFloatEq(1.5, hybridFn({hitTarget: {hp: 300, hp满血值: 500}}), 0.01,
            "CritResolver复合满血: 非满血走30%概率兜底命中1.5");
        assertEq(1, rollCalls, "CritResolver复合满血: 非满血调用概率判定一次");

        var hybridLowFn:Function = CritResolver.fromConfig({cond: "fullHp", chance: 20});
        assertFloatEq(1.0, hybridLowFn({hitTarget: {hp: 300, hp满血值: 500}}), 0.01,
            "CritResolver复合满血: 非满血未中兜底概率返回1.0");
        assertFloatEq(1.5, CritResolver.evaluateFallback(hybridCfg, {hitTarget: {hp: 500, hp满血值: 500}}), 0.01,
            "CritResolver冷路径复合满血: 满血返回1.5");
        assertFloatEq(1.5, CritResolver.evaluateFallback(hybridCfg, {hitTarget: {hp: 250, hp满血值: 500}}), 0.01,
            "CritResolver冷路径复合满血: 非满血走30%兜底返回1.5");
        assertFloatEq(1.0, CritResolver.evaluateFallback({cond: "fullHp", chance: 20}, {hitTarget: {hp: 250, hp满血值: 500}}), 0.01,
            "CritResolver冷路径复合满血: 非满血20%未中返回1.0");

        var hybridComposed:Function = CritResolver.composeWithBonusRate({cond: "fullHp", chance: 20}, 30);
        assertFloatEq(1.5, hybridComposed({hitTarget: {hp: 500, hp满血值: 500}}), 0.01,
            "CritResolver复合满血+酒水: 满血维持1.5不连乘");
        assertFloatEq(1.5, hybridComposed({hitTarget: {hp: 400, hp满血值: 500}}), 0.01,
            "CritResolver复合满血+酒水: 非满血20%失手仍可由30%酒水补出1.5");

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

    private static function test_HiddenWeaponEmitter_全契约():Void {
        var oldSuccessRate = _root.成功率;
        var hadGameworld:Boolean = (_root.gameworld !== undefined);
        var oldGameworld = _root.gameworld;
        var hadCtrlTarget:Boolean = (_root.控制目标 !== undefined);
        var oldCtrlTarget = _root.控制目标;
        var hadInitProps:Boolean = (_root.子弹属性初始化 !== undefined);
        var oldInitProps = _root.子弹属性初始化;

        var shooter:Object = {
            空手攻击力: 200,
            内力: 100,
            方向: "右",
            Z轴坐标: 300,
            是否为敌人: false
        };
        _root.gameworld = {p0: shooter};
        _root.控制目标 = "p0";
        _root.子弹属性初始化 = undefined;

        var makeRelay:Function = function(mode:String, dir:String, snap:Object):Object {
            return {
                发射者名: "p0",
                子弹敌我属性值: true,
                暗器抛掷模式: mode,
                暗器方向: dir,
                _x: 120,
                _y: 220,
                Z轴坐标: 300,
                暗器属性快照: snap
            };
        };

        // 1. 4种暗器配置与空手+0.3*内力成长（powerBase = 200 + 0.3*100 = 230）
        var pCross:Object = HiddenWeaponEmitter.buildBulletProps(makeRelay("高抛", "平", null), "十字螺旋手里剑");
        assertEq(1435, pCross.子弹威力, "HiddenWeapon: 十字螺旋手里剑 威力=400+4.5*230=1435");
        assertEq(3, pCross.霰弹值, "HiddenWeapon: 十字螺旋手里剑 霰弹值=3");
        assertEq(42, pCross.子弹速度, "HiddenWeapon: 十字螺旋手里剑 速度=42");
        assertEq(25, pCross.击倒率, "HiddenWeapon: 十字螺旋手里剑 击倒率=25");
        assertEq(36, pCross.Z轴攻击范围, "HiddenWeapon: 十字螺旋手里剑 Z范围=36");
        assertTrue(pCross.伤害类型 == undefined, "HiddenWeapon: 十字螺旋手里剑 默认物理伤害类型未覆盖");

        var pGold:Object = HiddenWeaponEmitter.buildBulletProps(makeRelay("高抛", "平", null), "鎏金雀翎");
        assertEq(4420, pGold.子弹威力, "HiddenWeapon: 鎏金雀翎 威力=1200+14*230=4420");
        assertEq(1, pGold.霰弹值, "HiddenWeapon: 鎏金雀翎 霰弹值=1");
        assertEq(38, pGold.子弹速度, "HiddenWeapon: 鎏金雀翎 速度=38");
        assertEq(1, pGold.击倒率, "HiddenWeapon: 鎏金雀翎 击倒率=1");
        assertEq(36, pGold.Z轴攻击范围, "HiddenWeapon: 鎏金雀翎 Z范围=36");
        assertEq("破击", pGold.伤害类型, "HiddenWeapon: 鎏金雀翎 破击类型");
        assertEq("冲", pGold.魔法伤害属性, "HiddenWeapon: 鎏金雀翎 冲属性");

        var pCold:Object = HiddenWeaponEmitter.buildBulletProps(makeRelay("高抛", "平", null), "寒铁镖");
        assertEq(1155, pCold.子弹威力, "HiddenWeapon: 寒铁镖 威力=350+3.5*230=1155");
        assertEq(3, pCold.霰弹值, "HiddenWeapon: 寒铁镖 霰弹值=3");
        assertEq(42, pCold.子弹速度, "HiddenWeapon: 寒铁镖 速度=42");
        assertEq(8, pCold.击倒率, "HiddenWeapon: 寒铁镖 击倒率=8");
        assertEq("魔法", pCold.伤害类型, "HiddenWeapon: 寒铁镖 魔法伤害类型");
        assertEq("冷", pCold.魔法伤害属性, "HiddenWeapon: 寒铁镖 冷属性");

        var pFire:Object = HiddenWeaponEmitter.buildBulletProps(makeRelay("高抛", "平", null), "翼炎钉针");
        assertEq(495, pFire.子弹威力, "HiddenWeapon: 翼炎钉针 威力=150+1.5*230=495");
        assertEq(3, pFire.霰弹值, "HiddenWeapon: 翼炎钉针 霰弹值=3");
        assertEq(28, pFire.子弹速度, "HiddenWeapon: 翼炎钉针 速度=28 适配脉冲穿刺");
        assertEq(40, pFire.击倒率, "HiddenWeapon: 翼炎钉针 击倒率=40");
        assertEq("魔法", pFire.伤害类型, "HiddenWeapon: 翼炎钉针 魔法热伤害类型");
        assertEq("热", pFire.魔法伤害属性, "HiddenWeapon: 翼炎钉针 热属性");

        // 2. 高抛/低抛、平/下/上方向散射与左朝向零双翻转
        var cHighFlat:Object = HiddenWeaponEmitter.buildBulletProps(makeRelay("高抛", "平", null), "寒铁镖");
        var cHighDown:Object = HiddenWeaponEmitter.buildBulletProps(makeRelay("高抛", "下", null), "寒铁镖");
        var cLowFlat:Object = HiddenWeaponEmitter.buildBulletProps(makeRelay("低抛", "平", null), "寒铁镖");
        var cLowDown:Object = HiddenWeaponEmitter.buildBulletProps(makeRelay("低抛", "下", null), "寒铁镖");
        var cHighUp:Object = HiddenWeaponEmitter.buildBulletProps(makeRelay("高抛", "上", null), "寒铁镖");
        var cLowUp:Object = HiddenWeaponEmitter.buildBulletProps(makeRelay("低抛", "上", null), "寒铁镖");
        assertEq(0, cHighFlat.角度偏移, "HiddenWeapon: 高抛平 角度偏移=0");
        assertFloatEq(3, cHighFlat.子弹散射度, 0.01, "HiddenWeapon: 高抛平 散射度=3");
        assertEq(0, cHighDown.角度偏移, "HiddenWeapon: 高抛下 保持平抛0度");
        assertEq(0, cLowFlat.角度偏移, "HiddenWeapon: 低抛平 角度偏移=0");
        assertFloatEq(1.5, cLowFlat.子弹散射度, 0.01, "HiddenWeapon: 低抛平 收束散射=1.5");
        assertEq(0, cLowDown.角度偏移, "HiddenWeapon: 低抛下 收束平抛0度");
        assertFloatEq(1.5, cLowDown.子弹散射度, 0.01, "HiddenWeapon: 低抛下 散射度=1.5");
        assertEq(-22, cHighUp.角度偏移, "HiddenWeapon: 高抛上 仰角=-22");
        assertFloatEq(10, cHighUp.子弹散射度, 0.01, "HiddenWeapon: 高抛上 漫天花雨散射=10");
        assertEq(-12, cLowUp.角度偏移, "HiddenWeapon: 低抛上 仰角=-12");
        assertFloatEq(10, cLowUp.子弹散射度, 0.01, "HiddenWeapon: 低抛上 散射=10");

        var rightShooter:Object = {方向: "右"};
        var leftShooter:Object = {方向: "左"};
        var poisonHighUpR:Object = HiddenWeaponEmitter.buildBulletProps({发射者名: "p0", 暗器抛掷模式: "高抛", 暗器方向: "上", 角度偏移: 999}, "十字螺旋手里剑");
        var poisonHighUpL:Object = HiddenWeaponEmitter.buildBulletProps({发射者名: "p0", 暗器抛掷模式: "高抛", 暗器方向: "上", 角度偏移: 999}, "十字螺旋手里剑");
        var poisonLowUpL:Object = HiddenWeaponEmitter.buildBulletProps({发射者名: "p0", 暗器抛掷模式: "低抛", 暗器方向: "上", 角度偏移: 999}, "十字螺旋手里剑");
        var poisonFlatL:Object = HiddenWeaponEmitter.buildBulletProps({发射者名: "p0", 暗器抛掷模式: "高抛", 暗器方向: "平", 角度偏移: 999}, "十字螺旋手里剑");
        assertEq(-22, ShootingAngleCalculator.calculate(poisonHighUpR, rightShooter), "HiddenWeapon: 右向高抛上角=-22");
        assertEq(202, ShootingAngleCalculator.calculate(poisonHighUpL, leftShooter), "HiddenWeapon: 左向高抛上角=202 (无双翻转)");
        assertEq(192, ShootingAngleCalculator.calculate(poisonLowUpL, leftShooter), "HiddenWeapon: 左向低抛上角=192");
        assertEq(180, ShootingAngleCalculator.calculate(poisonFlatL, leftShooter), "HiddenWeapon: 左向平抛角=180");

        // 3. 单一数据源 XML 属性快照优先
        var pSnap:Object = HiddenWeaponEmitter.buildBulletProps(
            makeRelay("高抛", "平", {bullet: "十字螺旋手里剑中转", power: 500, split: 4, velocity: 45, impact: 20, bulletsize: 40, diffusion: 5}),
            "十字螺旋手里剑"
        );
        assertEq(1535, pSnap.子弹威力, "HiddenWeapon: XML快照 power 优先 (500+4.5*230=1535)");
        assertEq(4, pSnap.霰弹值, "HiddenWeapon: XML快照 split=4 生效");
        assertEq(45, pSnap.子弹速度, "HiddenWeapon: XML快照 velocity=45 生效");
        assertEq(20, pSnap.击倒率, "HiddenWeapon: XML快照 impact=20 生效");
        assertEq(40, pSnap.Z轴攻击范围, "HiddenWeapon: XML快照 bulletsize=40 生效");
        assertEq(5, pSnap.子弹散射度, "HiddenWeapon: XML快照 diffusion=5 生效");

        // 4. 酒水暴击单次合成（忽略中转已包装的 relayClip.暴击）
        var rollCalls:Number = 0;
        _root.成功率 = function(rate:Number):Boolean {
            rollCalls++;
            return false;
        };
        shooter.暴击率 = 50;
        var critRelay:Object = {
            发射者名: "p0",
            暗器抛掷模式: "高抛",
            暗器方向: "平",
            暴击: function():Number { return 9.9; },
            暗器基础暴击: "满血暴击"
        };
        var pCrit:Object = HiddenWeaponEmitter.buildBulletProps(critRelay, "鎏金雀翎");
        BulletInitializer.inheritShooterAttributes(pCrit, shooter);
        rollCalls = 0;
        var nonFullMult:Number = pCrit.暴击({hitTarget: {hp: 50, hp满血值: 100}});
        assertEq(1, rollCalls, "HiddenWeapon: 仅对酒水暴击率判定1次（禁止中转二次包装）");
        assertFloatEq(1.0, nonFullMult, 0.01, "HiddenWeapon: 非满血且酒水未中返回1.0");
        rollCalls = 0;
        var fullMult:Number = pCrit.暴击({hitTarget: {hp: 100, hp满血值: 100}});
        assertFloatEq(1.5, fullMult, 0.01, "HiddenWeapon: 保留满血暴击 1.5x");
        assertEq(0, rollCalls, "HiddenWeapon: 满血命中直接暴击不消耗概率骰");

        // 5. 寒铁镖命中缓速非叠加刷新（60 帧 0.72x 行走X速度）
        var slowTarget:Object = {行走X速度: 10};
        slowTarget.buffManager = new BuffManager(slowTarget, null);
        pCold.hitTarget = slowTarget;
        pCold.击中时触发函数();
        assertFloatEq(7.2, slowTarget.行走X速度, 0.01, "HiddenWeapon: 寒铁镖首次命中降至 7.2");
        slowTarget.buffManager.update(30);
        assertFloatEq(7.2, slowTarget.行走X速度, 0.01, "HiddenWeapon: 30帧后仍在缓速中");
        pCold.击中时触发函数();
        assertFloatEq(7.2, slowTarget.行走X速度, 0.01, "HiddenWeapon: 再次命中刷新不叠加为 5.184");
        slowTarget.buffManager.update(59);
        assertFloatEq(7.2, slowTarget.行走X速度, 0.01, "HiddenWeapon: 刷新后第59帧仍维持 7.2");
        slowTarget.buffManager.update(1);
        assertFloatEq(10.0, slowTarget.行走X速度, 0.01, "HiddenWeapon: 刷新后第60帧恢复原速 10.0");

        // 6. 中转名映射与直接传入手雷属性包（无需中转 MC 实例与 1 帧延迟）
        assertEq("十字螺旋手里剑", HiddenWeaponEmitter.resolveRelayWeaponKind("十字螺旋手里剑中转"), "HiddenWeapon: resolveRelay 十字螺旋手里剑");
        assertEq("鎏金雀翎", HiddenWeaponEmitter.resolveRelayWeaponKind("鎏金雀翎中转"), "HiddenWeapon: resolveRelay 鎏金雀翎");
        assertEq("寒铁镖", HiddenWeaponEmitter.resolveRelayWeaponKind("寒铁镖中转"), "HiddenWeapon: resolveRelay 寒铁镖");
        assertEq("翼炎钉针", HiddenWeaponEmitter.resolveRelayWeaponKind("翼炎钉针中转"), "HiddenWeapon: resolveRelay 翼炎钉针");
        assertTrue(HiddenWeaponEmitter.resolveRelayWeaponKind("普通子弹") == null, "HiddenWeapon: resolveRelay 非暗器返回 null");

        var directObj:Object = {
            子弹种类: "寒铁镖中转",
            发射者: "p0",
            子弹敌我属性: true,
            shootX: 333,
            shootY: 444,
            shootZ: 555,
            暗器抛掷模式: "低抛",
            暗器方向: "上",
            暗器基础暴击: 15,
            毒: 12,
            吸血: 5,
            血量上限击溃: 3
        };
        var pDirect:Object = HiddenWeaponEmitter.buildBulletProps(directObj, "寒铁镖");
        assertEq("p0", pDirect.发射者, "HiddenWeapon: 直传属性包保留发射者 p0");
        assertTrue(pDirect.子弹敌我属性 === true, "HiddenWeapon: 直传属性包保留子弹敌我属性");
        assertEq(333, pDirect.shootX, "HiddenWeapon: 直传属性包保留 shootX=333");
        assertEq(444, pDirect.shootY, "HiddenWeapon: 直传属性包保留 shootY=444");
        assertEq(555, pDirect.shootZ, "HiddenWeapon: 直传属性包保留 shootZ=555");
        assertEq(12, pDirect.毒, "HiddenWeapon: 直传属性包保留正值毒=12");
        assertEq(5, pDirect.吸血, "HiddenWeapon: 直传属性包保留正值吸血=5");
        assertEq(3, pDirect.血量上限击溃, "HiddenWeapon: 直传属性包保留正值血量上限击溃=3");
        assertEq(-12, pDirect.角度偏移, "HiddenWeapon: 直传属性包低抛上角度偏移=-12");
        assertFloatEq(10, pDirect.子弹散射度, 0.01, "HiddenWeapon: 直传属性包低抛上散射度=10");

        _root.成功率 = oldSuccessRate;
        if (!hadGameworld) { delete _root.gameworld; } else { _root.gameworld = oldGameworld; }
        if (!hadCtrlTarget) { delete _root.控制目标; } else { _root.控制目标 = oldCtrlTarget; }
        if (!hadInitProps) { delete _root.子弹属性初始化; } else { _root.子弹属性初始化 = oldInitProps; }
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
