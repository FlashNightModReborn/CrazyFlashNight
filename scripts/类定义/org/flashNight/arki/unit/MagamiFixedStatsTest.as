import org.flashNight.arki.unit.MagamiFixedStats;

/** 魔神固定数值的 focused 回归：命中难度档+阶段块才覆盖，其余单位保持通用数值。 */
class org.flashNight.arki.unit.MagamiFixedStatsTest {
    private static var passed:Number = 0;
    private static var failed:Number = 0;

    public static function runAllTests():Void {
        passed = 0;
        failed = 0;
        phaseByLinkage();
        explicitPhase();
        singlePhaseTier();
        missingTierParameter();
        propertyWithoutTierTable();
        unknownTier();
        missingPhaseBlock();
        emptyFieldKeepsGeneric();
        光环参数();
        trace("MagamiFixedStatsTest Tests Passed: " + passed);
        trace("MagamiFixedStatsTest Tests Failed: " + failed);
    }

    private static function phaseByLinkage():Void {
        var 单位:Object = makeUnit("敌人-阿蒙-一阶段", "Lv10");
        var 命中:Boolean = MagamiFixedStats.apply(单位, makeBodyProperties());
        check(命中 && 单位.hp满血值 == 48000 && 单位.hp == 48000
            && 单位.空手攻击力 == 900 && 单位.基本空手攻击力 == 900
            && 单位.基本防御力 == 300 && 单位.防御力 == 350,
            "phase1 linkage applies fixed hp/attack/defense over generic values");
        check(单位.固定数值档 == "Lv10" && 单位.固定数值阶段 == "一阶段"
            && 单位.魔法抗性.基础 == 30 && 单位.魔法抗性.热 == 55
            && 单位.魔法抗性.电 == 10,
            "phase1 resistance merges tier values and keeps untouched keys");
    }

    private static function explicitPhase():Void {
        var 单位:Object = makeUnit("敌人-阿蒙-一阶段", "Lv10");
        单位.数值阶段 = "二阶段";
        check(MagamiFixedStats.apply(单位, makeBodyProperties()) && 单位.hp满血值 == 52000,
            "explicit 数值阶段 selects the phase block");
    }

    private static function singlePhaseTier():Void {
        var 属性:Object = {难度数值: {Lv10: {hp_max: 7777, 空手攻击力_max: 111}}};
        var 单位:Object = makeUnit("敌人-阿蒙-眷属", "Lv10");
        check(MagamiFixedStats.apply(单位, 属性) && 单位.hp满血值 == 7777
            && 单位.空手攻击力 == 111,
            "single-phase tier uses its fields directly");
    }

    private static function missingTierParameter():Void {
        var 单位:Object = makeUnit("敌人-阿蒙-一阶段", null);
        check(MagamiFixedStats.apply(单位, makeBodyProperties()) == false && 单位.hp满血值 == 999,
            "unit without 难度档 keeps the generic path");
    }

    private static function propertyWithoutTierTable():Void {
        var 单位:Object = makeUnit("敌人-普通兵", "Lv10");
        check(MagamiFixedStats.apply(单位, {}) == false && 单位.hp满血值 == 999,
            "non-Magami property entry stays on the generic function");
    }

    private static function unknownTier():Void {
        var 单位:Object = makeUnit("敌人-阿蒙-一阶段", "Lv99");
        check(MagamiFixedStats.apply(单位, makeBodyProperties()) == false,
            "unknown 难度档 does not fall back to another tier");
    }

    private static function missingPhaseBlock():Void {
        var 属性:Object = {难度数值: {Lv10: {一阶段: {hp_max: 48000}}}};
        var 单位:Object = makeUnit("敌人-阿蒙-二阶段", "Lv10");
        check(MagamiFixedStats.apply(单位, 属性) == false && 单位.hp满血值 == 999,
            "missing phase block never reuses the stage container as fields");
    }

    private static function emptyFieldKeepsGeneric():Void {
        var 属性:Object = {难度数值: {Lv10: {hp_max: "", 空手攻击力_max: 1111}}};
        var 单位:Object = makeUnit("敌人-阿蒙-眷属", "Lv10");
        check(MagamiFixedStats.apply(单位, 属性) && 单位.hp满血值 == 999
            && 单位.空手攻击力 == 1111,
            "empty authored field keeps the generic value for that stat");
    }

    private static function 光环参数():Void {
        var 属性:Object = {难度数值: {Lv10: {一阶段: {
            hp_max: 48000, 光环射程: 500, 光环伤害: 600,
            光环间隔: 30, 光环伤害类型: "真伤"}}}};
        var 单位:Object = makeUnit("敌人-阿蒙-一阶段", "Lv10");
        单位.光环射程 = 250;   // FLA 兜底值，应被档位块覆盖
        单位.光环伤害 = 360;
        check(MagamiFixedStats.apply(单位, 属性)
            && 单位.光环射程 == 500 && 单位.光环伤害 == 600
            && 单位.光环间隔 == 30 && 单位.光环伤害类型 == "真伤",
            "tier block drives 光环 射程/伤害/间隔/类型");

        var 无光环:Object = {难度数值: {Lv10: {一阶段: {hp_max: 48000}}}};
        var 单位2:Object = makeUnit("敌人-阿蒙-一阶段", "Lv10");
        单位2.光环射程 = 250;
        单位2.光环伤害 = 360;
        check(MagamiFixedStats.apply(单位2, 无光环)
            && 单位2.光环射程 == 250 && 单位2.光环伤害 == 360
            && 单位2.光环间隔 == undefined,
            "block without 光环 fields keeps the FLA fallback");
    }

    private static function makeBodyProperties():Object {
        return {
            难度数值: {
                Lv10: {
                    一阶段: {hp_min: 48000, hp_max: 48000,
                        空手攻击力_min: 900, 空手攻击力_max: 900,
                        基本防御力_min: 300, 基本防御力_max: 300,
                        魔法抗性: {基础: 30, 热: 55}},
                    二阶段: {hp_min: 52000, hp_max: 52000,
                        空手攻击力_min: 700, 空手攻击力_max: 700,
                        基本防御力_min: 320, 基本防御力_max: 320,
                        魔法抗性: {基础: 32, 热: 60}}
                }
            }
        };
    }

    private static function makeUnit(兵种:String, 难度档):Object {
        return {
            兵种: 兵种,
            难度档: 难度档,
            hp满血值: 999,
            hp: 999,
            空手攻击力: 999,
            基本空手攻击力: 999,
            基本防御力: 999,
            防御力: 1049,
            装备防御力: 50,
            魔法抗性: {基础: 10, 电: 10, 热: 10}
        };
    }

    private static function check(condition:Boolean, message:String):Void {
        if (condition) {
            passed++;
        } else {
            failed++;
            trace("FAIL: " + message);
        }
    }
}
