import org.flashNight.arki.unit.UnitUtil;

/**
 * 只读。动作开始前取样；最终值留在本次动作，不能写回装备、技能表或现有冷却。
 * 不从移速反推（钛合金伺服只补移速），也不把面板的 W/4B 当成超重进度。
 */
class org.flashNight.arki.unit.CombatLoad {
    public static var enabled:Boolean = true;
    public static var skill:Number = 0.12;
    public static var weapon:Number = 0.12;
    public static var drug:Number = 0.12;
    public static var reload:Number = 0.15;
    public static var basic:Number = 0.08;
    private static var warned:Boolean = false;

    public static function progress(weight:Number, level:Number):Number {
        if (!isFinite(weight) || !isFinite(level) || !(level > 0)) return 0;
        var start:Number = 2 * UnitUtil.getBaseEncumbrance(level);
        if (!(weight > start)) return 0;
        return weight >= 2 * start ? 1 : (weight - start) / start;
    }

    public static function sample(unit:Object):Number {
        if (!enabled || unit == null || unit._name == undefined || unit._name !== _root.控制目标
            || _root.gameworld == null || _root.gameworld[unit._name] !== unit
            || (unit.__enemyActionRuntime != null && unit.__enemyActionRuntime.enabled === true)
            || unit.__cf6VehicleOwner != undefined) return 0;
        var w:Number = Number(unit.重量);
        var lv:Number = Number(unit.等级);
        if (unit.重量 == null || !isFinite(w) || !isFinite(lv) || !(lv > 0)) {
            if (!warned && _root._agentHarnessActive) {
                warned = true;
                trace("[CombatLoad] invalid weight or level, using base timing");
            }
            return 0;
        }
        return progress(w, lv);
    }

    public static function factor(unit:Object, rate:Number):Number {
        return rate > 0 ? 1 + sample(unit) * rate : 1;
    }

    /** 共享入口释放回调中的本地时钟复用同一次取样；独立入口就地取样。 */
    public static function weaponFactor(unit:Object):Number {
        var factorAtEntry:Number = unit.__weaponLoadFactor;
        // AVM1 可将 >= 编译为 !(x < 1)，缺失值和 NaN 也会通过。合法的 1 是已锁定的轻装快照。
        if (typeof factorAtEntry == "number" && isFinite(factorAtEntry) && factorAtEntry >= 1) {
            return factorAtEntry;
        }
        return factor(unit, weapon);
    }

    /** 仅在面板投影时分配，以百分数输出，保留原有行和枚举。 */
    public static function preview(unit:Object):Object {
        var o:Number = sample(unit);
        if (!(o > 0)) return null;
        return {overKg:Number(unit.重量) - 2 * UnitUtil.getBaseEncumbrance(Number(unit.等级)),
            skillPct:o * skill * 100, weaponPct:o * weapon * 100, drugPct:o * drug * 100,
            reloadPct:o * reload * 100, basicPct:o * basic * 100};
    }
}
