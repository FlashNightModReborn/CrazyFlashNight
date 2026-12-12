// File: org/flashNight/arki/component/Damage/CritDamageHandle.as

import org.flashNight.arki.component.Damage.*;

/**
 * CritDamageHandle 类是用于处理暴击伤害的处理器。
 * 该类继承自 BaseDamageHandle 并实现了 IDamageHandle 接口。
 * 当子弹具有暴击属性时，该类会调整子弹的破坏力以反映暴击效果。
 */
class org.flashNight.arki.component.Damage.CritDamageHandle extends BaseDamageHandle implements IDamageHandle {

    // 单例实例
    public static var instance:CritDamageHandle = new CritDamageHandle();

    /**
     * 构造函数。
     * 调用父类构造函数以初始化基类。
     */
    public function CritDamageHandle() {
        super();
    }

    /**
     * 获取 CritDamageHandle 的单例实例。
     * 
     * - 若实例不存在，则创建一个新的 CritDamageHandle 实例并返回。
     * - 若实例已存在，则直接返回已创建的实例。
     * - 此方法通过闭包优化后续调用，避免多次判断，提升性能。
     * 
     * @return CritDamageHandle 单例实例
     */
    public static function getInstance():CritDamageHandle {
        return instance;
    }


    /**
     * 判断子弹是否具有暴击属性。
     * 如果子弹对象包含暴击属性（bullet.暴击 != null），则返回 true。
     *
     * @param bullet 子弹对象
     * @return Boolean 如果子弹具有暴击属性则返回 true，否则返回 false
     */
    public function canHandle(bullet:Object):Boolean {
        return (bullet.暴击 != null);
    }

    /**
     * 处理暴击伤害。
     * 根据子弹的暴击属性调整子弹的破坏力，并在实际暴击（mult > 1）时置位 EF_CRIT 与字号提示。
     *
     * @param bullet 子弹对象
     * @param shooter 射击者对象
     * @param target 目标对象
     * @param manager 管理器对象
     * @param result 伤害结果对象
     */
    public function handleBulletDamage(bullet:Object, shooter:Object, target:Object, manager:Object, result:DamageResult):Void {
        var critFn = bullet.暴击;
        var mult:Number = (typeof critFn == "function")
            ? critFn(bullet)
            : CritResolver.evaluateFallback(critFn, bullet);
        if (mult > 1) {
            var shieldPow:Number = bullet.子弹威力 * mult;
            if (bullet.是否为敌人 !== true && shooter != null && bullet.__huofengFinalPower !== true) {
                var dmgBonus:Number = (bullet.__huofengDamageSnapshot != undefined)
                    ? Number(bullet.__huofengDamageSnapshot)
                    : (shooter.伤害加成 | 0);
                if (dmgBonus > 0 && isFinite(dmgBonus)) {
                    shieldPow += dmgBonus * CritResolver.CRIT_SHIELD_POWER_BONUS_RATIO;
                }
            }
            bullet.__critShieldPower = shieldPow;
            bullet.破坏力 *= mult;
            if (result != null) {
                result._efFlags |= 64; // EF_CRIT (bit 6)
                if (result.damageSize < 32) {
                    result.damageSize = 32;
                }
            }
        } else if (mult > 0 && mult < 1) {
            bullet.破坏力 *= mult;
        }
    }

    /**
     * 返回类的字符串表示。
     *
     * @return String 类的名称
     */
    public function toString():String {
        return "CritDamageHandle";
    }
}