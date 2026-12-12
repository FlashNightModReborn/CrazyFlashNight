// File: org/flashNight/arki/component/Damage/CrumbleDamageHandle.as

import org.flashNight.arki.component.Damage.*;
import org.flashNight.arki.component.Shield.*;

/**
 * CrumbleDamageHandle 类是用于处理击溃伤害的处理器。
 * 该类继承自 BaseDamageHandle 并实现了 IDamageHandle 接口。
 * 当子弹具有击溃属性时，该类会根据击溃比例对目标造成额外伤害，并减少目标的满血值。
 *
 * 【护盾交互】
 * - 击溃会检查目标护盾强度，只有生效威力(含暴击盾强放宽) > 护盾强度时才能生效
 * - 护盾强度代表"能挡住的单次伤害上限"，高强度护盾可阻止击溃效果
 */
class org.flashNight.arki.component.Damage.CrumbleDamageHandle extends BaseDamageHandle implements IDamageHandle {

    // 单例实例
    public static var instance:CrumbleDamageHandle = new CrumbleDamageHandle();
    public static var MIN_MAX_HP:Number = 1; // 满血值的下限，避免血条出现视觉上的问题

    /**
     * 构造函数。
     * 调用父类构造函数以初始化基类。
     */
    public function CrumbleDamageHandle() {
        super();
    }

    /**
     * 获取 CrumbleDamageHandle 的单例实例。
     *
     * - 若实例不存在，则创建一个新的 CrumbleDamageHandle 实例并返回。
     * - 若实例已存在，则直接返回已创建的实例。
     * - 此方法通过闭包优化后续调用，避免多次判断，提升性能。
     *
     * @return CrumbleDamageHandle 单例实例
     */
    public static function getInstance():CrumbleDamageHandle {
        return instance;
    }

    /**
     * 判断子弹是否具有击溃属性。
     * 如果子弹的击溃属性值大于 0，则返回 true。
     *
     * @param bullet 子弹对象
     * @return Boolean 如果子弹具有击溃属性则返回 true，否则返回 false
     */
    public function canHandle(bullet:Object):Boolean {
        return (bullet.击溃 > 0);
    }

    /**
     * 处理击溃伤害。
     * 根据子弹的击溃属性对目标造成额外伤害，并减少目标的满血值。
     *
     * @param bullet 子弹对象
     * @param shooter 射击者对象
     * @param target 目标对象
     * @param manager 管理器对象
     * @param result 伤害结果对象
     */
    public function handleBulletDamage(bullet:Object, shooter:Object, target:Object, manager:Object, result:DamageResult):Void {
        // DodgeState / MultiShot 均先于本处理器执行，此时 DamageResult 已能区分
        // 普通 MISS 与联弹全段 MISS。无真实命中不得扣血量上限或追加伤害。
        if (!DamageResult.hasActualHit(result)) return;

        // 护盾强度检查：生效威力(含暴击盾强放宽)必须超过护盾强度才能触发击溃
        var shield:IShield = target.shield;
        if (shield && CritResolver.shieldPower(bullet) <= shield.getStrength()) {
            return; // 护盾强度足以阻挡，击溃失败
        }

        // 设定一个满血值的下限，避免单位被彻底摧毁
        var MIN_MAX_HP:Number = CrumbleDamageHandle.MIN_MAX_HP;

        // 检查子弹是否具有击溃属性，且目标的满血值仍有削减空间
        // if (bullet.击溃 > 0) {
        // 外部已经防御击溃为正，且当前无动态击溃的需求

        var currentMaxHp:Number = Number(target.hp满血值);
        if (currentMaxHp > MIN_MAX_HP && isFinite(currentMaxHp)) {
            // 计算击溃伤害值（基于目标的满血值和子弹的击溃比例）
            // hp满血值可能超过 signed-int32，不能用 >> 0 取整。
            var fireControlMultiplier:Number = Number(target.ti61CrumbleTakenMultiplier);
            if (!(fireControlMultiplier > 0) || !isFinite(fireControlMultiplier)) fireControlMultiplier = 1;
            var crumbleAmount:Number = Math.floor(currentMaxHp * bullet.击溃 / 100 * fireControlMultiplier);

            // 如果计算出的伤害小于1，则没有效果，直接返回
            if (crumbleAmount < 1) {
                return;
            }

            // 确保扣减后的满血值不会低于下限
            // 能扣减的最大量是 "当前满血值 - 下限"
            var maxCrumble:Number = currentMaxHp - MIN_MAX_HP;
            if (crumbleAmount > maxCrumble) {
                crumbleAmount = maxCrumble;
            }

            // 将击溃伤害添加到子弹的额外效果伤害中
            bullet.additionalEffectDamage += crumbleAmount;

            // 击溃已通过上方盾强门槛，降低上限的同时必须保留同额的当前 HP
            // 配对伤害。DamageCalculator 会在容量盾结算时把本槽从普通伤害中
            // 拆出，防止“上限照扣、对应 HP 损失却被盾吸收”的长血条状态。
            var pairedDamage:Number = Number(result._crumbleDamage);
            if (!(pairedDamage >= 0) || !isFinite(pairedDamage)) pairedDamage = 0;
            result._crumbleDamage = pairedDamage + crumbleAmount;

            // 减少满血值并增加损伤值
            if (typeof target.buffManager.recordCrumbleCeilingLoss == "function") {
                target.buffManager.recordCrumbleCeilingLoss(crumbleAmount);
            } else {
                target.__crumbleCeilingLoss = Number(target.__crumbleCeilingLoss || 0)+crumbleAmount;
                target.hp满血值 -= crumbleAmount;
            }
            target.损伤值 += crumbleAmount;


        } 

        // 延迟 HTML 构建：位标记
        result._efFlags |= 1; // EF_CRUMBLE
        
    }
    // }

    /**
     * 返回类的字符串表示。
     *
     * @return String 类的名称
     */
    public function toString():String {
        return "CrumbleDamageHandle";
    }
}
