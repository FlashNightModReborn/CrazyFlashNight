import org.flashNight.arki.component.Damage.*;
import org.flashNight.arki.bullet.BulletComponent.Chain.*;
import org.flashNight.arki.component.StatHandler.*;
import org.flashNight.naki.RandomNumberEngine.*;

/**
 * MultiShotDamageHandle 类是用于处理联弹伤害的处理器。
 * - 按弹量、覆盖与穿刺额度限制本次尝试，再用盾后致死条件确定实际消耗。
 * - 更新子弹的霰弹值和目标的损伤值，并将结果存储在 DamageResult 中。
 */
class org.flashNight.arki.component.Damage.MultiShotDamageHandle extends BaseDamageHandle implements IDamageHandle {

    // ========== 单例实例 ==========

    /** 单例实例 */
    public static var instance:MultiShotDamageHandle = new MultiShotDamageHandle();

    // ========== 随机数引擎（联弹分段躲闪建模用） ==========

    private static var RNG:LinearCongruentialEngine = LinearCongruentialEngine.getInstance();

    // 预分配的采样结果数组（避免每次调用时创建新数组）
    // [missCount, bounceCount, penCount, instantCount]
    private static var sampleCounts:Array = [0, 0, 0, 0];

    // ========== 构造函数 ==========

    /**
     * 构造函数。
     * 调用父类构造函数以初始化基类。
     */
    public function MultiShotDamageHandle() {
        super();
    }

    /**
     * 获取 MultiShotDamageHandle 的单例实例。
     * 
     * - 若实例不存在，则创建一个新的 MultiShotDamageHandle 实例并返回。
     * - 若实例已存在，则直接返回已创建的实例。
     * - 此方法通过闭包优化后续调用，避免多次判断，提升性能。
     * 
     * @return MultiShotDamageHandle 单例实例
     */
    public static function getInstance():MultiShotDamageHandle {
        return instance;
    }

    // ========== 公共方法 ==========

    /**
     * 判断子弹是否具有联弹属性
     *
     * 历史变更：
     * - 早期版本：判断条件为 bullet.联弹检测 && !bullet.穿刺检测（联弹且不穿刺）
     * - 位运算优化：使用位标志 FLAG_CHAIN 替代布尔属性检测，提升性能
     * - 当前版本：仅检测联弹标志，穿刺处理逻辑移至 handleBulletDamage 中
     *
     * @param bullet 子弹对象
     * @return Boolean 如果子弹具有联弹属性则返回 true，否则返回 false
     */
    public function canHandle(bullet:Object):Boolean {
        // 使用位标志优化联弹检测性能
        // FLAG_CHAIN 为联弹属性的位掩码
        #include "../macros/FLAG_CHAIN.as"
        return (bullet.flags & FLAG_CHAIN) != 0;
    }

    /**
     * 处理联弹伤害
     *
     * 核心功能：
     * - 根据子弹霰弹值、目标血量和损伤值计算实际消耗
     * - 使用影子记账机制优化对群手感
     * - 支持纵向穿刺联弹的覆盖率削弱
     *
     * 性能优化（2025年9月）：
     * - 信任BulletQueueProcessor的初始化，移除冗余检查
     * - 使用位运算优化类型检测和数值计算
     * - 同质段用闭式计算，小批随机段按实际前缀停止，大批复用聚合采样
     *
     * @param bullet  子弹对象
     * @param shooter 射击者对象
     * @param target  目标对象
     * @param manager 管理器对象
     * @param result  伤害结果对象
     */
    public function handleBulletDamage(bullet:Object, shooter:Object, target:Object, manager:Object, result:DamageResult):Void {
        // 位标志常量注入（编译时零开销）
        #include "../macros/FLAG_PIERCE.as"
        #include "../macros/FLAG_VERTICAL.as"
        #include "../macros/FLAG_NORMAL.as"
        #include "../macros/FLAG_TRANSPARENCY.as"

        var PIERCE_AND_VERTICAL_MASK:Number = FLAG_PIERCE | FLAG_VERTICAL;
        var RELEVANT_BITS_MASK:Number = FLAG_NORMAL | FLAG_TRANSPARENCY;
        var EXPECTED_STATE:Number = FLAG_NORMAL;

        var overlapRatio:Number = manager.overlapRatio;
        var group:ChainGroup = bullet.chainGroup;
        var pattern:ShotgunPattern = group.shotgun;
        var isNormalNonTransparent:Boolean = (bullet.flags & RELEVANT_BITS_MASK) == EXPECTED_STATE || pattern != null;

        // 影子记账检测：原位位编码方案
        // 编码格式：bullet.霰弹值 = -((S₀ << 16) | available)
        // 甄别：sc < -65535（NaN < x → undefined → falsy，安全；用 < 不用 <= 规避 AS2 NaN 陷阱）
        var sc:Number = bullet.霰弹值;                    // H01: 局部化缓存，1 次哈希查找
        var isShadow:Boolean = (sc < -65535);             // ~29ns 算术比较，替代 ~158ns 属性 miss 检查

        // DodgeStateDamageHandle 若提前退出，会设置该标记：联弹需要在此处做分段躲闪建模（方案B）
        var useSegmentDodgeModel:Boolean = (result.deferChainDodgeState === true);

        // 获取霰弹值：位解码 或 直接读取
        var currentScatter:Number, scatterForCalc:Number;
        var baseSc:Number, available:Number;

        if (isShadow) {
            // 影子记账模式：从编码负值中解码 base 和 available
            var state:Number = -sc;                       // 取负还原为正数
            baseSc = state >>> 16;                        // 高16位 = S₀（基准值）
            available = state & 0xFFFF;                   // 低16位 = 剩余可用值
            scatterForCalc = baseSc;                      // INV-5: 用解码基准值估算期望伤害
        } else {
            // 直接模式：使用当前霰弹值（未经编码的正数或0）
            currentScatter = sc > 0 ? sc : 0;             // 用缓存的 sc，不重读属性
            scatterForCalc = currentScatter;
        }

        // 穿刺覆盖率折算：纵向长弹链重叠帧数多采用 7/18；横向薄波前重叠帧数少采用 5/9
        if ((bullet.flags & PIERCE_AND_VERTICAL_MASK) == PIERCE_AND_VERTICAL_MASK) {
            overlapRatio = overlapRatio * 7 / 18;
        } else if (group.horizontalPierce === true) {
            overlapRatio = overlapRatio * 5 / 9;
        }

        // 核心伤害计算
        var A:Number = bullet.最小霰弹值 + overlapRatio * (scatterForCalc - bullet.最小霰弹值 + 1) * 1.2;
        var hp:Number = target.hp;
        var strength:Number = 0;
        var capacity:Number = 0;
        var shield:Object = target.shield;
        // 只读本次吸收前的表观强度和容量。正式扣盾、回调、额外消融仍仅在 DamageCalculator 执行。
        if (shield != null && !shield.isEmpty() &&
            (bullet.伤害类型 !== "真伤" || shield.getResistantCount() > 0)) {
            var currentCap:Number = shield.getCapacity();
            if (currentCap > 0) {
                var currentStrength:Number = shield.getStrength();
                if (currentStrength > 0) {
                    capacity = currentCap;
                    strength = currentStrength;
                }
            }
        }

        var rawDamage:Number, bounceDamage:Number, penetrationDamage:Number;
        var dodgeProb:Number, bounceProb:Number;

        if (useSegmentDodgeModel) {
            rawDamage = target.损伤值;
            if ((rawDamage - rawDamage) != 0) rawDamage = 0;

            var def:Number = target.防御力;

            // 跳弹/过穿单段伤害（内联，避免函数调用开销）
            var t:Number = (rawDamage - (def / 5)) | 0;
            bounceDamage = (t < 1) ? 1 : t;
            t = (rawDamage * 300 / (def + 300)) >> 0;
            penetrationDamage = (t < 1) ? 1 : t;

            // 是否为 NOT_DODGE 路径：外层 sigmoid 已 roll 失败 → 弹丸不进入躲闪系统。
            // 仅在 target.懒闪避>0 时这条路径才会进入分段建模（DodgeStateDamageHandle 已守门）。
            var isNotDodge:Boolean = (manager.dodgeState === DodgeStatus.NOT_DODGE);

            // 躲闪系统内：MISS概率（与 DodgeHandler.checkDodgeState 一致）
            // NOT_DODGE：dodgeProb=0，不能每段重抽 MISS，否则等同于双重判定。
            var weight:Number = target.重量;
            var tmp:Number;
            if (isNotDodge) {
                dodgeProb = 0;
            } else {
                tmp = (target.等级 - weight);
                dodgeProb = (tmp < 0) ? 0 : ((tmp > 100) ? 1 : (tmp / 100));
                if ((dodgeProb - dodgeProb) != 0) dodgeProb = 0;
            }

            // 缓存类级常量（避免重复属性查找开销）
            var PENETRATION_BASE:Number = DodgeHandler.PENETRATION_BASE_WEIGHT;
            var BOUNCE_BASE:Number = DodgeHandler.JUMP_BOUNCE_BASE_WEIGHT;
            var BOUNCE_RANGE:Number = DodgeHandler.BOUNCE_PENETRATION_RANGE_WEIGHT;

            // 躲闪系统内：跳弹概率（条件于未MISS，逻辑与 DodgeHandler.checkDodgeState 一致）
            tmp = weight - PENETRATION_BASE;
            bounceProb = (tmp < 0) ? 0 : (weight >= BOUNCE_BASE ? 1 : (tmp / BOUNCE_RANGE));
            if ((bounceProb - bounceProb) != 0) bounceProb = 0;

            // 躲闪系统内单段命中伤害期望（不考虑懒闪避）
            var hitDamageInDodgeSystem:Number = bounceProb * bounceDamage + (1 - bounceProb) * penetrationDamage;

            // 单段实际命中伤害：用于 instantProb 的校准基线
            // - NOT_DODGE：rawDamage（非 instant 弹丸全伤命中，不二次衰减）
            // - 已躲闪系统：hitDamageInDodgeSystem（bounce/pen 加权）
            var perPelletHitDamage:Number = isNotDodge ? rawDamage : hitDamageInDodgeSystem;

            // 预计算懒闪避概率（仅用于本次分段采样）
            // 注意：此处计算的 instantProb 后续在分段建模时直接复用，避免重复调用 calcLazyMissProbability
            var lazyMissValue:Number = target.懒闪避;
            if (target.__titaniumType61) {
                var titaniumLazy:Number = target.__titaniumType61.getLazyDodge();
                if (titaniumLazy > 0 && (!(lazyMissValue > 0) || titaniumLazy > lazyMissValue)) lazyMissValue = titaniumLazy;
            }
            var instantProb:Number = 0;
            if (lazyMissValue > 0) {
                instantProb = RNG.calcLazyMissProbability(target.hp, target.hp满血值, lazyMissValue, perPelletHitDamage);
            }

        } else {
            // 同质段只求一次致死上限。n*d - min(n*S,C) >= hp 的两条可行分支。
            var damage:Number = target.损伤值;
            if (damage > 0) {
                var needed:Number = (hp + capacity) / damage;
                if (strength > 0 && damage > strength) {
                    var through:Number = hp / (damage - strength);
                    if (through < needed) needed = through;
                }
                if (needed < A) A = needed;
            } else if (hp < A) {
                A = hp;
            }
        }
        var ceilC:Number = (A > (A >> 0)) ? (A >> 0) + 1 : (A >> 0);

        // 计算实际消耗
        var availableScatter:Number = isShadow ? available : currentScatter;
        var actualScatterUsed:Number = availableScatter < ceilC ? availableScatter : ceilC;

        // 新霰弹按组级覆盖限制单体；旧弹保持最低一段的历史合同。
        if (pattern != null && actualScatterUsed > pattern.hitCap) actualScatterUsed = pattern.hitCap;
        var hasPierceRemaining:Boolean = group.pierceRemaining != null;
        if (hasPierceRemaining) {
            actualScatterUsed = group.takePierceSegments(target, availableScatter, actualScatterUsed < 1 ? 1 : actualScatterUsed);
        }
        if (actualScatterUsed < 1) {
            if (pattern != null || hasPierceRemaining) {
                target.损伤值 = 0;
                result.actualScatterUsed = 0;
                result.finalScatterValue = availableScatter;
                result.dodgeStatus = "MISS";
                return;
            }
            actualScatterUsed = 1;
        }

        // 更新霰弹值
        if (useSegmentDodgeModel) {
            // 先由几何覆盖和剩余预算定上限，按抽到的有效段决定何时停。
            // 不再用 HP / 期望伤害预先截断随机序列。仍只执行一次处理链、一次吸收。
            var limit:Number = actualScatterUsed;
            var hits:Number = 0, bounces:Number = 0, total:Number = 0;
            var pellet:Number = rawDamage > 1 ? (rawDamage | 0) : 1;
            var pMiss:Number = (1 - instantProb) * dodgeProb;
            var pBounce:Number = (1 - instantProb) * (1 - dodgeProb) * bounceProb;
            if (limit <= 20) {
                // 覆盖到 SPAS12-B2 的 20 段。延用原逐段概率区间，致死后不消耗余下抽样。
                var missEnd:Number = instantProb + pMiss;
                var bounceEnd:Number = missEnd + pBounce;
                var used:Number = 0;
                do {
                    used++;
                    var roll:Number = isNotDodge && instantProb == 0 ? 1 : RNG.nextFloat();
                    if (roll >= missEnd) {
                        hits++;
                        if (isNotDodge) total += pellet;
                        else if (roll < bounceEnd) {
                            bounces++;
                            total += bounceDamage;
                        } else total += penetrationDamage;
                        if (total >= hp && (strength == 0 || total >= hp + capacity || total >= hp + strength * hits)) break;
                    }
                } while (used < limit);
                actualScatterUsed = used;
            } else {
                // 大批仍用定次数统计采样。先抽完整覆盖，再仅对可致死的批次
                // 按原命中/跳弹占比缩短，保证已抽到的致死结果不会被期望值截掉。
                if (isNotDodge) {
                    if (instantProb == 0) hits = limit;
                    else {
                        RNG.multinomialSample3(limit, instantProb, 0, sampleCounts);
                        hits = limit - sampleCounts[0];
                    }
                    total = hits * pellet;
                } else {
                    if (instantProb == 0) RNG.multinomialSample3(limit, dodgeProb, pBounce, sampleCounts);
                    else RNG.multinomialSample4(limit, pMiss, pBounce, instantProb, sampleCounts);
                    bounces = sampleCounts[1];
                    hits = bounces + sampleCounts[2];
                    total = bounces * bounceDamage + (hits - bounces) * penetrationDamage;
                }
                if (hits > 1 && total >= hp && (strength == 0 || total >= hp + capacity || total >= hp + strength * hits)) {
                    var lo:Number = 1, hi:Number = hits;
                    while (lo < hi) {
                        var mid:Number = (lo + hi) >> 1;
                        var nb:Number = (mid * bounces / hits + 0.5) | 0;
                        var partial:Number = isNotDodge ? mid * pellet : nb * bounceDamage + (mid - nb) * penetrationDamage;
                        if (partial >= hp && (strength == 0 || partial >= hp + capacity || partial >= hp + strength * mid)) hi = mid;
                        else lo = mid + 1;
                    }
                    actualScatterUsed = ((lo * limit + hits - 1) / hits) | 0;
                    bounces = (lo * bounces / hits + 0.5) | 0;
                    hits = lo;
                    total = isNotDodge ? hits * pellet : bounces * bounceDamage + (hits - bounces) * penetrationDamage;
                }
            }
            if (hasPierceRemaining && limit > actualScatterUsed) {
                // takePierceSegments 已锁定本靶的上限，只返还本次未尝试的额度。
                var identity:Object = target.dispatcher != null ? target.dispatcher : target;
                group.pierceRemaining[identity.__dictUID] += limit - actualScatterUsed;
            }
            target.损伤值 = total;
            var penetrations:Number = isNotDodge ? 0 : hits - bounces;
            if (isNotDodge) {
                result.damageSize *= 0.5 + 0.5 * hits / actualScatterUsed;
            } else if (hits > 0) {
                result._dmgColorId = bounces >= penetrations ? (bullet.是否为敌人 ? 7 : 8) : (bullet.是否为敌人 ? 9 : 10);
                if (rawDamage > 0) result.damageSize *= 0.5 + 0.5 * total / (actualScatterUsed * rawDamage);
            }
            if (hits == 0) {
                result._efFlags = 0;
                result.dodgeStatus = "MISS";
            }
            result.scatterModelEnabled = true;
            result.scatterNormalCount = isNotDodge ? hits : 0;
            result.scatterBounceCount = bounces;
            result.scatterPenetrationCount = penetrations;
            result.scatterMissCount = actualScatterUsed - hits;
            result.scatterNormalDamage = isNotDodge ? pellet : 0;
            result.scatterBounceDamage = isNotDodge ? 0 : bounceDamage;
            result.scatterPenetrationDamage = isNotDodge ? 0 : penetrationDamage;
        } else {
            target.损伤值 *= actualScatterUsed;
        }
        if (isShadow && isNormalNonTransparent) {
            // 影子记账：扣减可用值并重新编码写回（1 次哈希写入）
            available -= actualScatterUsed;
            if (available < 0) available = 0;
            bullet.霰弹值 = -((baseSc << 16) | available);
            result.finalScatterValue = available;
        } else if (isShadow) {
            // 影子模式下的非普通子弹（穿刺/透明）：不消耗，不编码
            result.finalScatterValue = available;
        } else if (isNormalNonTransparent) {
            // 直接模式：扣减并写回正数
            currentScatter -= actualScatterUsed;
            if (currentScatter < 0) currentScatter = 0;
            bullet.霰弹值 = currentScatter;
            result.finalScatterValue = currentScatter;
        } else {
            // 非普通子弹且非影子模式：不消耗
            result.finalScatterValue = currentScatter;
        }

        // 设置结果
        result.actualScatterUsed = actualScatterUsed;
    }

    /**
     * 返回类的字符串表示。
     *
     * @return String 类的名称
     */
    public function toString():String {
        return "MultiShotDamageHandle";
    }
}
