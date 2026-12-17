/**
 * CritResolver - 统一暴击配置规范化、合成与兜底求值工具
 *
 * 将散落在 DressupInitializer、ShootInitCore、BulletInitializer 中的
 * 暴击判定逻辑收敛到单一真源，同时完全兼容历史函数型暴击回调
 *（例如 things0 空手蓄力倍率回调与单元测试中的自定义 Function）。
 */
class org.flashNight.arki.component.Damage.CritResolver {

    /** 常规暴击默认倍率 */
    public static var DEFAULT_MULTIPLIER:Number = 1.5;

    /** DamageResult._efFlags bit 6 (1 << 6): 暴击视觉/对账标记 */
    public static var EF_CRIT:Number = 64;

    /** 暴击数字最小字号（保持 < 34，避免高频连射触发平衡模式 tier-3 微震） */
    public static var CRIT_MIN_DAMAGE_SIZE:Number = 32;

    /** 装备侧（原生 + 配件）数值暴击率硬上限（配合顶级酒水总期望 <= 1.50x） */
    public static var MAX_EQUIP_CRIT_RATE:Number = 70;

    /** 玩家暴击被护盾吸收时的默认额外容量削减比例（0.5 => 总耗盾效率 1.5x） */
    public static var DEFAULT_CRIT_SHIELD_BURN:Number = 0.5;

    /** 暴击额外耗盾比例硬上限（1.0 => 总耗盾效率最高 2.0x） */
    public static var MAX_CRIT_SHIELD_BURN:Number = 1.0;

    /** 共享无暴击函数（供 createLogic 兼容调用懒初始化返回，规避 AS2 静态字段闭包初始化限制） */
    private static var _noopCrit:Function;

    private function CritResolver() {
    }

    /**
     * 按配置生成可挂载到武器/子弹的暴击判定函数；无有效暴击配置时返回 null。
     *
     * 重要契约：当 critValue 已是 Function 时原样返回同一引用，保留历史回调与引用相等语义。
     *
     * @param critValue 数值百分比、"满血暴击"、结构对象 {cond, chance, mult} 或 Function
     * @return Function(当前子弹:Object):Number 或 null
     */
    public static function fromConfig(critValue:Object):Function {
        if (critValue == null || critValue === false) {
            return null;
        }
        if (typeof critValue == "function") {
            return Function(critValue);
        }
        if (critValue == "满血暴击") {
            return makeFullHpCrit(DEFAULT_MULTIPLIER);
        }
        if (typeof critValue == "object") {
            var mult:Number = Number(critValue.mult);
            if (!(mult > 1) || !isFinite(mult)) {
                mult = DEFAULT_MULTIPLIER;
            }
            var chance:Number = Number(critValue.chance);
            var hasChance:Boolean = isFinite(chance) && chance > 0;
            if (critValue.cond == "fullHp" || critValue.cond == "满血暴击") {
                return hasChance ? makeFullHpWithFallbackCrit(chance, mult) : makeFullHpCrit(mult);
            }
            if (hasChance) {
                return makeRateCrit(chance, mult);
            }
            return null;
        }
        var rate:Number = Number(critValue);
        if (isFinite(rate) && rate > 0) {
            return makeRateCrit(rate, DEFAULT_MULTIPLIER);
        }
        return null;
    }

    /**
     * 兼容 ShootInitCore.createCritLogic 的入口：无效配置返回恒返回 1.0 的函数。
     */
    public static function createLogic(critValue:Object):Function {
        var fn:Function = fromConfig(critValue);
        if (fn != null) {
            return fn;
        }
        if (CritResolver._noopCrit == null) {
            CritResolver._noopCrit = function(当前子弹:Object):Number {
                return 1.0;
            };
        }
        return CritResolver._noopCrit;
    }

    /**
     * 将子弹既有暴击来源与角色外源暴击率（如酒水 buff shooter.暴击率）合成为非连乘判定。
     * 同次命中若两者均触发，取较高倍率而非相乘。
     */
    public static function composeWithBonusRate(baseCrit:Object, bonusRate:Number):Function {
        if (!(bonusRate > 0) || !isFinite(bonusRate)) {
            return fromConfig(baseCrit);
        }
        var baseFn:Function = fromConfig(baseCrit);
        if (baseFn == null) {
            return makeRateCrit(bonusRate, DEFAULT_MULTIPLIER);
        }
        return makeBonusComposedCrit(baseFn, bonusRate, DEFAULT_MULTIPLIER);
    }

    /**
     * 将子弹既有暴击判定（池 A / 外源酒水 / legacy）与战术爆发暴击倍率（池 B，如潜行瞄准）合成为非连乘判定。
     * 同次命中取 max(baseMult, tacticalMult)，绝不连乘。
     */
    public static function composeTacticalCrit(baseCrit:Object, tacticalMult:Number):Function {
        if (!(tacticalMult > 1) || !isFinite(tacticalMult)) {
            return fromConfig(baseCrit);
        }
        var baseFn:Function = fromConfig(baseCrit);
        if (baseFn == null) {
            return function(当前子弹:Object):Number {
                return tacticalMult;
            };
        }
        return function(当前子弹:Object):Number {
            var baseMult:Number = Number(baseFn(当前子弹));
            if (!(baseMult > 0) || !isFinite(baseMult)) {
                baseMult = 1.0;
            }
            return (baseMult > tacticalMult) ? baseMult : tacticalMult;
        };
    }

    /**
     * 冷路径兜底求值：当 bullet.暴击 未经过函数化封装直接传入原始值时使用。
     */
    public static function evaluateFallback(critValue:Object, bullet:Object):Number {
        if (critValue == null || critValue === false) {
            return 1.0;
        }
        if (typeof critValue == "function") {
            return Number(critValue(bullet));
        }
        if (critValue == "满血暴击") {
            var target:Object = bullet.hitTarget;
            if (target != null && target.hp > 0 && target.hp满血值 > 0 && target.hp >= target.hp满血值) {
                return DEFAULT_MULTIPLIER;
            }
            return 1.0;
        }
        if (typeof critValue == "object") {
            var mult:Number = Number(critValue.mult);
            if (!(mult > 1) || !isFinite(mult)) {
                mult = DEFAULT_MULTIPLIER;
            }
            var chance:Number = Number(critValue.chance);
            var hasChance:Boolean = isFinite(chance) && chance > 0;
            if (critValue.cond == "fullHp" || critValue.cond == "满血暴击") {
                var objTarget:Object = bullet.hitTarget;
                if (objTarget != null && objTarget.hp > 0 && objTarget.hp满血值 > 0 && objTarget.hp >= objTarget.hp满血值) {
                    return mult;
                }
                if (hasChance) {
                    return _root.成功率(chance) ? mult : 1.0;
                }
                return 1.0;
            }
            if (hasChance) {
                return _root.成功率(chance) ? mult : 1.0;
            }
            return 1.0;
        }
        var rate:Number = Number(critValue);
        if (isFinite(rate) && rate > 0) {
            return _root.成功率(rate) ? DEFAULT_MULTIPLIER : 1.0;
        }
        return 1.0;
    }

    /** 合成装备与外源概率：两者至少一个触发即可，不增加倍率。 */
    public static function combinedRate(baseRate:Number, bonusRate:Number):Number {
        var base:Number = boundedRate(baseRate), bonus:Number = boundedRate(bonusRate);
        return 100 * (1 - (1 - base / 100) * (1 - bonus / 100));
    }

    /** 统一返回子弹原始威力（高盾强压制下暴击不再放宽下游毒、击溃、吸血、斩杀门槛）。 */
    public static function shieldPower(bullet:Object):Number {
        var base:Number = Number(bullet.子弹威力);
        return isFinite(base) ? base : 0;
    }

    /** 计算暴击被护盾吸收时的额外容量削减值；仅玩家侧暴击生效，敌方暴击返回 0。 */
    public static function calcExtraShieldDrain(bullet:Object, result:Object, absorbedDamage:Number):Number {
        if (!(absorbedDamage > 0) || !isFinite(absorbedDamage)) return 0;
        if (result == null || (result._efFlags & EF_CRIT) == 0) return 0;
        if (bullet == null || bullet.是否为敌人 === true) return 0;
        var ratio:Number = (bullet.critShieldDrainBonus != undefined)
            ? Number(bullet.critShieldDrainBonus)
            : DEFAULT_CRIT_SHIELD_BURN;
        if (!isFinite(ratio) || !(ratio > 0)) return 0;
        if (ratio > MAX_CRIT_SHIELD_BURN) ratio = MAX_CRIT_SHIELD_BURN;
        return Math.floor(absorbedDamage * ratio);
    }

    /** 对仍在活跃且仍有剩余容量的护盾执行额外暴击耗盾，返回实际额外扣除量。 */
    public static function applyExtraShieldDrain(shield:Object, bullet:Object, result:Object, absorbedDamage:Number):Number {
        if (shield == null) return 0;
        var extra:Number = calcExtraShieldDrain(bullet, result, absorbedDamage);
        if (!(extra > 0)) return 0;
        if (typeof shield.getCapacity != "function" || typeof shield.consumeCapacity != "function") return 0;
        if (!(shield.getCapacity() > 0)) return 0;
        var consumed:Number = Number(shield.consumeCapacity(extra));
        return (isFinite(consumed) && consumed > 0) ? consumed : 0;
    }

    private static function boundedRate(value:Number):Number {
        return !isFinite(value) || value < 0 ? 0 : (value > 100 ? 100 : value);
    }

    // 只有这里产生的普通概率函数具有可证明的倍率上限。标记跟随函数引用，
    // 不向弹体写字段；满血、战术、叠加和外部回调不会继承。预警不能调用判定函数。
    private static var _rateOrigin:Object = {};

    public static function rateUpperBound(fn:Object):Number {
        if (typeof fn != "function" || fn.__cf7RateOrigin !== _rateOrigin
                || !fn.hasOwnProperty("__cf7RateOrigin")) return 0;
        var bound:Number = fn.__cf7RateBound;
        return bound > 1 && isFinite(bound) ? bound : 0;
    }

    private static function makeRateCrit(rate:Number, mult:Number):Function {
        var roll:Function = function(当前子弹:Object):Number {
            if (_root.成功率(rate)) {
                return mult;
            }
            return 1.0;
        };
        roll["__cf7RateOrigin"] = _rateOrigin;
        roll["__cf7RateBound"] = mult;
        _global.ASSetPropFlags(roll, ["__cf7RateOrigin", "__cf7RateBound"], 7, 0);
        return roll;
    }

    private static function makeFullHpCrit(mult:Number):Function {
        return function(当前子弹:Object):Number {
            var target:Object = 当前子弹.hitTarget;
            if (target != null && target.hp > 0 && target.hp满血值 > 0 && target.hp >= target.hp满血值) {
                return mult;
            }
            return 1.0;
        };
    }

    private static function makeFullHpWithFallbackCrit(rate:Number, mult:Number):Function {
        return function(当前子弹:Object):Number {
            var target:Object = 当前子弹.hitTarget;
            if (target != null && target.hp > 0 && target.hp满血值 > 0 && target.hp >= target.hp满血值) {
                return mult;
            }
            return _root.成功率(rate) ? mult : 1.0;
        };
    }

    private static function makeBonusComposedCrit(baseFn:Function, bonusRate:Number, bonusMult:Number):Function {
        return function(当前子弹:Object):Number {
            var baseMult:Number = Number(baseFn(当前子弹));
            if (!(baseMult > 0) || !isFinite(baseMult)) {
                baseMult = 1.0;
            }
            if (baseMult > 1.0) {
                if (baseMult >= bonusMult) {
                    return baseMult;
                }
                return _root.成功率(bonusRate) ? bonusMult : baseMult;
            }
            if (_root.成功率(bonusRate)) {
                return bonusMult;
            }
            return baseMult;
        };
    }
}
