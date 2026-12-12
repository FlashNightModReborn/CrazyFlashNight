import org.flashNight.gesh.object.ObjectUtil;

/**
 * PropertyOperators - 装备属性运算工具类
 *
 * 提供所有属性运算的纯函数实现，从 EquipmentUtil 中提取
 * 所有方法为静态方法，无副作用，便于测试和复用
 *
 * @author 重构自 EquipmentUtil
 */
class org.flashNight.arki.item.equipment.PropertyOperators {

    // 需要保留小数点的属性字典（从 EquipmentUtil 复制）
    private static var decimalPropDict:Object = {
        weight: 1,
        rout: 1,
        vampirism: 1
    };

    /**
     * 设置小数精度字典
     * @param dict 小数精度配置
     */
    public static function setDecimalPropDict(dict:Object):Void {
        decimalPropDict = dict;
    }

    /**
     * 输入2个存放装备属性的Object对象，将后者每个属性的值增加到前者。
     * 如果键在两个Object中都存在，则值相加；
     * 如果键只在后一个Object中存在，则取该Object的值 + 初始值。
     *
     * @param prop 要被修改的属性对象。
     * @param addProp 用于相加的属性对象。
     * @param initValue prop 不存在对应属性时的初始值。
     */
    public static function add(prop:Object, addProp:Object, initValue:Number):Void {
        if (!addProp) return;

        for (var key:String in addProp) {
            var addVal:Number = Number(addProp[key]);
            if (isNaN(addVal)) continue;

            if (key == "criticalhit" && isFullHpCrit(prop[key])) {
                var nextChance:Number = extractFullHpChance(prop[key]) + addVal;
                prop[key] = makeFullHpCritResult(
                    nextChance,
                    (typeof prop[key] == "object") ? prop[key] : null
                );
                continue;
            }

            if (prop[key] !== undefined) {
                if (typeof prop[key] == "number") {
                    prop[key] += addVal;
                } else {
                    var numVal:Number = Number(prop[key]);
                    if (!isNaN(numVal)) {
                        prop[key] = numVal + addVal;
                    }
                }
            } else {
                prop[key] = initValue + addVal;
            }
        }
    }

    /**
     * 输入2个存放装备属性的Object对象，将后者每个属性的值对前者相乘，并四舍五入，远离原点取整。
     * 不校验浮点数的精度，对于非常小的浮点数可能会有误差，但边界行为对装备数值来说可接受
     * 如果键在两个Object中都存在，则值相乘，然后通过位运算去除小数位；
     * 如果键只在后一个Object中存在，不作处理。
     *
     * @param prop 要被修改的属性对象。
     * @param multiProp 用于相乘的属性对象。
     */
    public static function multiply(prop:Object, multiProp:Object):Void {
        if (!multiProp) return;

        var dpd:Object = decimalPropDict; // 需要保留一位小数的键

        for (var key:String in multiProp) {
            var a:Number = prop[key];
            var b:Number = multiProp[key];
            var val:Number = a * b;

            // 保持原语义：val 为 0/NaN/undefined 时不写回
            if (!val) continue;

            // 一条路径搞定整数/一位小数
            var dec:Boolean = dpd[key];             // 是否保留一位小数
            var scale:Number = dec ? 10 : 1;        // 放大倍数
            var t:Number = val * scale;

            // 0.5 远离 0：正数 +0.5，负数 -0.5
            t += (t >= 0) ? 0.5 : -0.5;

            // 位运算转 int32，向0截断
            var n:Number = (t | 0);

            // 写回（小数则缩回）
            prop[key] = dec ? (n * 0.1) : n;

            // 消除 -0
            if (prop[key] == 0) prop[key] = 0;
        }
    }

    /**
     * 对乘区后的当前属性值应用曲线。
     *
     * 当前支持 sqrtScale（默认）：
     *   result = round(coefficient * sqrt(current))
     *
     * 设计用于散射度一类“数值越大越差”的属性压缩：
     * - 默认最小值 min=1，避免正数散射被压到 0
     * - 只压缩不放大，current 为 0/1 或曲线结果更差时保留原值
     * - 数值写法：<curve><diffusion>1.414</diffusion></curve>
     * - 对象写法：<curve><diffusion><type>sqrtScale</type><coefficient>1.414</coefficient><min>1</min></diffusion></curve>
     *
     * saturatingAdd 是独立的正向类型：x + amount*x/(x+pivot)。
     * 只处理有限正数，amount >= 0、pivot > 0；不会把当前值减小。
     * 输入已包含 percentage / multiplier，后续 flat 仍在曲线之后相加。
     *
     * @param prop 要被修改的属性对象。
     * @param curveProp 曲线配置对象。
     */
    public static function applyCurve(prop:Object, curveProp:Object):Void {
        if (!curveProp) return;

        for (var key:String in curveProp) {
            var currentVal:Number = Number(prop[key]);
            if (isNaN(currentVal)) continue;

            var curveConfig = curveProp[key];
            var curveType:String = "sqrtScale";
            var coefficient:Number = 1;
            var minValue:Number = 1;
            var maxValue:Number = Number.NaN;

            if (typeof curveConfig == "object" && curveConfig != null) {
                if (curveConfig.type != undefined) {
                    curveType = String(curveConfig.type);
                }
                if (curveConfig.coefficient != undefined) {
                    coefficient = Number(curveConfig.coefficient);
                } else if (curveConfig.scale != undefined) {
                    coefficient = Number(curveConfig.scale);
                }
                if (curveConfig.min != undefined) {
                    minValue = Number(curveConfig.min);
                }
                if (curveConfig.max != undefined) {
                    maxValue = Number(curveConfig.max);
                }
            } else {
                coefficient = Number(curveConfig);
            }

            if (isNaN(coefficient) || coefficient <= 0) coefficient = 1;
            if (isNaN(minValue)) minValue = 1;

            var curvedVal:Number;
            var amplifying:Boolean = false;
            if (curveType == "sqrtScale" || curveType == "sqrt") {
                if (currentVal < 0) continue;
                curvedVal = coefficient * Math.sqrt(currentVal);
            } else if (curveType == "saturatingAdd") {
                var amount:Number = Number(curveConfig.amount);
                var pivot:Number = Number(curveConfig.pivot);
                if (!isFinite(currentVal) || currentVal <= 0 ||
                    isNaN(amount) || !isFinite(amount) || amount < 0 ||
                    isNaN(pivot) || !isFinite(pivot) || pivot <= 0) continue;
                // 等价于 amount*x/(x+pivot)，避免乘积中间值溢出。
                curvedVal = currentVal + amount / (1 + pivot / currentVal);
                if (!isFinite(curvedVal)) continue;
                amplifying = true;
            } else {
                continue;
            }

            if (isNaN(curvedVal)) continue;
            if (curvedVal < minValue) curvedVal = minValue;
            if (!isNaN(maxValue) && curvedVal > maxValue) curvedVal = maxValue;

            var roundedVal:Number = roundByProperty(key, curvedVal);

            // 两种方向分别守边界；不改变旧 sqrtScale 的只压缩合同。
            if ((!amplifying && roundedVal > currentVal) ||
                (amplifying && roundedVal < currentVal)) {
                roundedVal = currentVal;
            }

            prop[key] = roundedVal;
            if (prop[key] == 0) prop[key] = 0;
        }
    }

    /**
     * 输入2个存放装备属性的Object对象，将后者的每个属性覆盖前者。
     *
     * @param prop 要被修改的属性对象。
     * @param overProp 用于覆盖的属性对象。
     */
    public static function override(prop:Object, overProp:Object):Void {
        if (!overProp) return;

        for (var key:String in overProp) {
            prop[key] = overProp[key];
        }
    }

    /**
     * 深度合并属性对象（智能合并）。
     * 递归处理嵌套对象，针对不同类型采用不同的合并策略：
     *
     * 【数字类型】智能竞争合并：
     * - 如果存在负数，取最小值（保留最不利的debuff）
     * - 如果都是正数，取最大值（保留最有利的buff）
     *
     * 【字符串类型】前缀保留拼接（通用规则）：
     * - 适用于所有 "{前缀}-{后缀}" 格式的字符串（如联弹格式 "横向联弹-普通子弹"）
     * - 原值有连接符"-"时：保留前缀部分，替换后缀部分
     *   例："横向联弹-普通子弹" + "次级穿刺子弹" → "横向联弹-次级穿刺子弹"
     * - 原值无连接符时：直接使用新值（等同于覆盖）
     *   例："普通子弹" + "次级穿刺子弹" → "次级穿刺子弹"
     * - 新值有连接符时：完全覆盖（视为完整格式）
     *   例："横向联弹-普通子弹" + "纵向联弹-穿甲子弹" → "纵向联弹-穿甲子弹"
     * - 注意：无连接符的普通字符串行为与直接覆盖一致，无副作用
     *
     * 【对象类型】递归深度合并：
     * - 只更新指定的键，保留其他键不变
     *
     * 【其他类型】直接覆盖
     *
     * 使用场景：
     * - magicdefence等嵌套对象的部分更新
     * - skillmultipliers的多技能倍率合并
     * - bullet子弹类型的联弹格式合并
     *
     * @param prop 目标属性对象（会被修改）
     * @param mergeProp 要合并的属性对象
     */
    public static function merge(prop:Object, mergeProp:Object):Void {
        if (!mergeProp) return;

        for (var key:String in mergeProp) {
            var mergeVal = mergeProp[key];
            var propVal = prop[key];

            // 情况1：目标属性不存在，直接添加（深度克隆）
            if (propVal == undefined) {
                prop[key] = ObjectUtil.clone(mergeVal);
                continue;
            }

            // 特殊规则：criticalhit 的“满血暴击”与概率保底先后共存（不满足满血时按概率兜底）
            if (key == "criticalhit" && (isFullHpCrit(propVal) || isFullHpCrit(mergeVal))) {
                if (typeof propVal == "function") {
                    continue;
                }
                var tpl:Object = (typeof propVal == "object" && propVal != null && propVal.mult != undefined)
                    ? propVal
                    : ((typeof mergeVal == "object" && mergeVal != null && mergeVal.mult != undefined) ? mergeVal : null);
                if (isFullHpCrit(propVal) && isFullHpCrit(mergeVal)) {
                    var c1:Number = extractFullHpChance(propVal);
                    var c2:Number = extractFullHpChance(mergeVal);
                    var bothC:Number = (c1 < 0 || c2 < 0) ? Math.min(c1, c2) : Math.max(c1, c2);
                    prop[key] = makeFullHpCritResult(bothC, tpl);
                    continue;
                }
                var fullVal = isFullHpCrit(propVal) ? propVal : mergeVal;
                var otherVal = isFullHpCrit(propVal) ? mergeVal : propVal;
                var otherNum:Number = parseFiniteNumeric(otherVal);
                if (!isNaN(otherNum)) {
                    var baseC:Number = extractFullHpChance(fullVal);
                    var resolvedC:Number = (baseC != 0)
                        ? ((otherNum < 0 || baseC < 0) ? Math.min(baseC, otherNum) : Math.max(baseC, otherNum))
                        : ((otherNum > 0) ? otherNum : 0);
                    prop[key] = makeFullHpCritResult(resolvedC, tpl);
                } else {
                    prop[key] = makeFullHpCritResult(extractFullHpChance(fullVal), tpl);
                }
                continue;
            }

            // 情况2：两个都是对象（且不是null），递归合并
            if (typeof mergeVal == "object" && mergeVal != null &&
                typeof propVal == "object" && propVal != null) {
                merge(propVal, mergeVal); // 递归调用
                continue;
            }

            // 情况3：mergeVal 为数字时，竞争合并数值或保护语义规则/函数型配置
            if (typeof mergeVal == "number") {
                if (typeof propVal == "number") {
                    // 有负数存在：取最小值（负数debuff优先）；都是正数：取最大值（正数buff优先）
                    prop[key] = (mergeVal < 0 || propVal < 0)
                        ? Math.min(propVal, mergeVal)
                        : Math.max(propVal, mergeVal);
                    continue;
                }
                if (typeof propVal == "string" && propVal != "") {
                    var parsedProp:Number = Number(propVal);
                    if (!isNaN(parsedProp) && isFinite(parsedProp)) {
                        prop[key] = (mergeVal < 0 || parsedProp < 0)
                            ? Math.min(parsedProp, mergeVal)
                            : Math.max(parsedProp, mergeVal);
                    }
                    // 非数值字符串规则（如 "满血暴击"）保持原语义，不被数字保底抹除
                    continue;
                }
                if (typeof propVal == "function") {
                    continue;
                }
            }

            // 情况4：字符串类型，智能合并（支持联弹格式）
            if (typeof mergeVal == "string" && typeof propVal == "string") {
                prop[key] = mergeString(propVal, mergeVal);
                continue;
            }

            // 情况5：其他类型，直接覆盖
            prop[key] = mergeVal;
        }
    }

    /**
     * 智能合并字符串，支持前缀保留拼接。
     *
     * 适用于任何 "{前缀}-{后缀}" 格式的字符串，典型应用：
     * - 联弹格式："{联弹类型}-{子弹类型}"，如 "横向联弹-普通子弹"
     * - 其他复合格式："{分类}-{具体类型}"
     *
     * 合并规则：
     * - 新值有连接符：直接使用新值（视为完整格式，完全覆盖）
     *   例：propVal="横向联弹-普通子弹", mergeVal="纵向联弹-穿甲子弹" → "纵向联弹-穿甲子弹"
     * - 原值有连接符：保留原值前缀，替换后缀
     *   例：propVal="横向联弹-普通子弹", mergeVal="次级穿刺子弹" → "横向联弹-次级穿刺子弹"
     * - 都无连接符：直接使用新值（等同于普通覆盖）
     *   例：propVal="普通子弹", mergeVal="次级穿刺子弹" → "次级穿刺子弹"
     *
     * @param propVal 原字符串值
     * @param mergeVal 要合并的字符串值
     * @return 合并后的字符串
     */
    private static function mergeString(propVal:String, mergeVal:String):String {
        // 如果新值包含连接符，说明是完整的联弹格式，直接覆盖
        if (mergeVal.indexOf("-") >= 0) {
            return mergeVal;
        }

        // 检查原值是否包含连接符
        var dashIndex:Number = propVal.indexOf("-");

        // 原值有连接符：保留前缀，替换后缀
        if (dashIndex >= 0) {
            var prefix:String = propVal.substring(0, dashIndex + 1); // 包含连接符
            return prefix + mergeVal;
        }

        // 原值无连接符：直接使用新值
        return mergeVal;
    }

    /**
     * 应用属性上限过滤。对最终计算结果应用上限约束。
     * 正数cap表示属性的最大值（上限），负数cap表示属性的最小值（下限，绝对值）。
     *
     * @param prop 要被限制的属性对象。
     * @param capProp 上限配置对象。
     * @param baseProp 基础属性对象（用于计算变化量）。如果为null，则直接限制绝对值。
     */
    public static function applyCap(prop:Object, capProp:Object, baseProp:Object):Void {
        if (!capProp) return;

        for (var key:String in capProp) {
            var capValue:Number = capProp[key];
            if (capValue == undefined || capValue == 0) continue;

            var currentVal:Number = prop[key];
            if (currentVal == undefined) continue;

            if (baseProp && baseProp[key] != undefined) {
                // 基于基础值计算变化量
                var baseVal:Number = baseProp[key];
                var change:Number = currentVal - baseVal;

                if (capValue > 0) {
                    // 正数cap = 增益上限（最多增加capValue）
                    if (change > capValue) {
                        prop[key] = baseVal + capValue;
                    }
                } else if (capValue < 0) {
                    // 负数cap = 减益下限（最多减少|capValue|）
                    if (change < capValue) {
                        prop[key] = baseVal + capValue;  // capValue本身是负数
                    }
                }
            } else {
                // 没有基础值，直接限制绝对值
                if (capValue > 0) {
                    // 正数cap = 最大值上限
                    if (currentVal > capValue) {
                        prop[key] = capValue;
                    }
                } else if (capValue < 0) {
                    // 负数cap = 最小值下限（绝对值）
                    var minValue:Number = -capValue;  // 转换为正数
                    if (currentVal < minValue) {
                        prop[key] = minValue;
                    }
                }
            }
        }
    }

    /**
     * 按属性精度远离 0 取整。
     * 与 multiply 的取整语义保持一致：整数属性四舍五入，decimalPropDict 中属性保留一位小数。
     */
    private static function roundByProperty(key:String, val:Number):Number {
        var dec:Boolean = decimalPropDict[key];
        var scale:Number = dec ? 10 : 1;
        var t:Number = val * scale;
        t += (t >= 0) ? 0.5 : -0.5;
        var n:Number = (t | 0);
        var result:Number = dec ? (n * 0.1) : n;
        return (result == 0) ? 0 : result;
    }

    private static function isFullHpCrit(val):Boolean {
        return val === "满血暴击"
            || (typeof val == "object" && val != null && (val.cond == "fullHp" || val.cond == "满血暴击"));
    }

    private static function extractFullHpChance(val):Number {
        if (typeof val == "object" && val != null && val.chance != undefined) {
            var n:Number = Number(val.chance);
            if (!isNaN(n) && isFinite(n)) return n;
        }
        return 0;
    }

    private static function parseFiniteNumeric(val):Number {
        if (typeof val == "number") {
            return (!isNaN(val) && isFinite(val)) ? val : Number.NaN;
        }
        if (typeof val == "string" && val != "") {
            var n:Number = Number(val);
            if (!isNaN(n) && isFinite(n)) return n;
        }
        return Number.NaN;
    }

    private static function makeFullHpCritResult(chance:Number, template:Object):Object {
        var hasCustomMult:Boolean = (template != null && template.mult != undefined && isFinite(Number(template.mult)));
        if (!(chance > 0) || !isFinite(chance)) {
            return hasCustomMult ? {cond: "fullHp", mult: template.mult} : "满血暴击";
        }
        if (hasCustomMult) {
            return {cond: "fullHp", chance: chance, mult: template.mult};
        }
        return {cond: "fullHp", chance: chance};
    }

}
