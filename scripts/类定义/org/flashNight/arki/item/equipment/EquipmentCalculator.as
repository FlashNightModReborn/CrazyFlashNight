import org.flashNight.gesh.object.ObjectUtil;
import org.flashNight.arki.item.equipment.PropertyOperators;
import org.flashNight.arki.item.equipment.ModRegistry;
import org.flashNight.arki.item.equipment.TierSystem;
import org.flashNight.arki.item.equipment.TagManager;
import org.flashNight.arki.item.equipment.SubweaponDataUtil;
import org.flashNight.arki.item.equipment.EquipmentConfigManager;
import org.flashNight.arki.item.equipment.EquipmentLifecyclePolicy;
import org.flashNight.arki.item.equipment.RifleDamageConversion;
import org.flashNight.arki.component.Damage.CritResolver;
import org.flashNight.arki.bullet.BulletComponent.Type.BulletTypeUtil;
import org.flashNight.arki.item.ItemUtil;

/** 
 * EquipmentCalculator - 装备数值纯计算类
 *
 * 提供装备数值计算的纯函数实现，无副作用，便于测试
 * 输入：itemData, value, config, modRegistry
 * 输出：计算后的新 data
 *
 * ============================================================================
 * 性能优化说明 (2024-12-25)
 * ============================================================================
 *
 * 【方法选择指南】
 * - calculateInPlace: 就地计算，调用方负责克隆。用于已克隆数据的场景（如BaseItem.getData）
 * - calculatePure: 纯函数版本，内部克隆。用于预览/测试或需要保留原始数据的场景
 * - calculate: 兼容旧接口，内部调用calculatePure
 *
 * 【性能收益】
 * - 消除冗余克隆: ItemUtil.getItemData已克隆，使用calculateInPlace避免二次克隆（节省~48ms/批次）
 * - 延迟baseData克隆: 仅当存在cap修改器时才克隆（节省~12ms/批次，视装备配置）
 *
 * @author 重构自 EquipmentUtil
 */
class org.flashNight.arki.item.equipment.EquipmentCalculator {

    /**
     * 就地计算装备数据（高性能版本）
     * 直接修改传入的itemData，不进行克隆
     *
     * 【重要】调用方必须确保传入的itemData是可修改的副本！
     * 典型用法：配合 ItemUtil.getItemData()（已返回克隆数据）使用
     *
     * 【性能优势】
     * - 省去 calculatePure 中的深度克隆（约48ms/批次）
     * - 延迟 baseData 克隆，仅在需要时执行（约12ms/批次）
     *
     * @param itemData 物品数据（会被直接修改）
     * @param value 装备值对象 {level, tier, mods}
     * @param config 配置数据（必须包含 tierNameToKeyDict, defaultTierDataDict, levelStatList）
     * @param modRegistry 配件注册表
     * @return 修改后的itemData（与传入的是同一对象）
     */
    public static function calculateInPlace(itemData:Object, value:Object, config:Object, modRegistry:Object):Object {
        var data:Object = itemData.data;
        var rifleProfile:String = value.mods.length
            ? RifleDamageConversion.profileKey(itemData, value.tier, config) : null;

        // Step 1: 应用进阶数据
        if (value.tier) {
            TierSystem.applyTierData(itemData, value.tier, config);
            // applyTierData 可能修改了 data 引用指向的对象，需要重新获取
            data = itemData.data;
        }
        var authoredCritical:Object = data.criticalhit;
        var rifleAdmitted:Boolean = rifleProfile != null && RifleDamageConversion.admits(itemData, rifleProfile, config);
        delete data.damageTypeAuthoritative;
        delete data.rifleDamageConversion;

        // Capture the host's pellet count and bullet type after tier replacement, before any accessory operators.
        var originalPellets:Number = data.split;
        var originalBullet:String = (data.bullet != undefined) ? String(data.bullet) : "";
        var nativeSlug:Boolean = itemData.slugForm != undefined && value.slugMode === true;
        var activeMods:Array = itemData.name == "G1111"
            ? ModRegistry.activeMods(itemData.name, value.mods, modRegistry) : value.mods;

        // An optional single-hand profile uses the same upgrade/mod operators.
        // Snapshot after tier selection; never persist derived values to item saves.
        var singleSource:Object;
        var singleValue:Object;
        if (itemData.use == "手枪" && itemData.singleHand.attackBonusType == "长枪"
            && Number(itemData.singleHand.power) > 0 && isFinite(Number(itemData.singleHand.power))) {
            singleSource = ObjectUtil.clone(itemData);
            singleSource.data.power = Number(itemData.singleHand.power);
            delete singleSource.singleHand;
            singleValue = ObjectUtil.clone(value);
            delete singleValue.tier;
        }

        // Compose after tier replacement and before the no-mod fast path, so removal
        // also retires old projected attrs. Skill/slot rules remain separate.
        var lifecycle:Object = EquipmentLifecyclePolicy.merge(itemData.lifecycle, activeMods, modRegistry, itemData.use);
        if (lifecycle != undefined) itemData.lifecycle = lifecycle;
        else delete itemData.lifecycle;

        // 若装备自带副武器，先规范化根层数据，供 tooltip / 初始化读取。
        SubweaponDataUtil.normalizeItemSubweapon(itemData);
        if (!nativeSlug && value.level < 2 && (!activeMods || activeMods.length <= 0)) {
            projectSingleHand(itemData, singleSource, singleValue, config, modRegistry);
            return itemData;
        }

        // 1 级使用配表基础暴击，后续每级按本件装备成长，再交给配件覆盖规则。
        if (data.criticalhitUpgrade > 0 && value.level > 1) {
            data.criticalhit = Number(data.criticalhit) + (value.level - 1) * data.criticalhitUpgrade;
        }
        var baseCriticalNum:Number = Number(data.criticalhit);

        // Step 2: 构建基础强化倍率
        var baseMultiplier:Object = buildBaseMultiplier(value.level, config.levelStatList);

        // Step 3: 累积配件修改器
        // 【扩展】传入完整 itemData 以支持 tagSwitch（基于结构的条件加成）
        var modifiers:Object = accumulateModifiers(activeMods, itemData, modRegistry, config, rifleAdmitted, authoredCritical);
        if (itemData._hitBehaviorInvalid === true) {
            if (data) delete data.hitBehavior;
            return null;
        }

        // Evaluate attachment conditions on the tier's original shotgun. Power and speed
        // then become the slug's own base stats, so normal equipment operators run once.
        var foldSlug:Boolean = (nativeSlug || modifiers.lockOverrider.ammoConversion == "slug") &&
            itemData.use == "长枪" && itemData.weapontype == "霰弹枪" &&
            data.bullet != undefined && String(data.bullet).indexOf("横向联弹-") == 0 &&
            originalPellets > 1 && isFinite(originalPellets) && isFinite(data.power);
        if (foldSlug) {
            data.power = Math.round(data.power * originalPellets / 4);
            var hostSpeed:Number = Number(data.velocity);
            data.velocity = hostSpeed > SLUG_BASE_VELOCITY ? hostSpeed : SLUG_BASE_VELOCITY;
        }
        applyOperatorsInOrder(data, baseMultiplier, modifiers);
        // 装备侧数值暴击率封顶：既允许正常加法叠高，又限制在总期望护栏内，不倒砍原生高暴击宿主。
        // 复合满血暴击 {cond: "fullHp", chance: N} 的概率兜底部分同样受此上限约束。
        var critCeiling:Number = (isFinite(baseCriticalNum) && baseCriticalNum > CritResolver.MAX_EQUIP_CRIT_RATE)
            ? baseCriticalNum : CritResolver.MAX_EQUIP_CRIT_RATE;
        if (typeof data.criticalhit == "number" && isFinite(data.criticalhit)) {
            if (data.criticalhit > critCeiling) {
                data.criticalhit = critCeiling;
            }
        } else if (typeof data.criticalhit == "object" && data.criticalhit != null) {
            var fallbackChance:Number = Number(data.criticalhit.chance);
            if (isFinite(fallbackChance) && fallbackChance > critCeiling) {
                data.criticalhit.chance = critCeiling;
            }
        }
        // 暴击破盾额外耗盾比例统一钳制在 [0, CritResolver.MAX_CRIT_SHIELD_BURN]
        if (data.critShieldDrainBonus != undefined) {
            var drainNum:Number = Number(data.critShieldDrainBonus);
            if (!isFinite(drainNum) || drainNum < 0) {
                data.critShieldDrainBonus = 0;
            } else if (drainNum > CritResolver.MAX_CRIT_SHIELD_BURN) {
                data.critShieldDrainBonus = CritResolver.MAX_CRIT_SHIELD_BURN;
            } else {
                data.critShieldDrainBonus = drainNum;
            }
        }
        if (modifiers.rifleDamageConversion) data.rifleDamageConversion = modifiers.rifleDamageConversion;
        if (modifiers.rifleDamageConversion.authoritative === true
                || (modifiers.quartzPhysicalLock && data.damagetype == "物理")) {
            data.damageTypeAuthoritative = true;
            if (data.damagetype == "物理") delete data.magictype;
        }

        if (foldSlug) applySlugProjectile(itemData, nativeSlug);
        var foldFocusSingle:Boolean = (modifiers.lockOverrider.ammoConversion == "focusSingle") &&
            itemData.use == "长枪" &&
            originalBullet.length > 0 &&
            BulletTypeUtil.isPierce(originalBullet) &&
            !BulletTypeUtil.isRay(originalBullet) &&
            !(originalPellets > 1);
        if (foldFocusSingle) {
            data.bullet = "精制普通子弹";
            data.bulletrename = "聚能独芯弹";
            data.split = 1;
        }

        // Step 5: 替换特殊槽。长枪副武器与普通战技互斥，由 TagManager 在安装时把关。
        if (modifiers.subweapon) {
            itemData.subweapon = SubweaponDataUtil.normalizeSubweapon(modifiers.subweapon);
        } else if (modifiers.skill) {
            // 使用 cloneFast：skill 是配件定义的简单对象，无循环引用
            itemData.skill = ObjectUtil.cloneFast(modifiers.skill);
        }

        // Step 6: 应用根层属性覆盖（actiontype等定义在item根层而非item.data中的属性）
        applyRootLevelOverrides(itemData, modifiers.overrider);

        SubweaponDataUtil.normalizeItemSubweapon(itemData);

        projectSingleHand(itemData, singleSource, singleValue, config, modRegistry);
        return itemData;
    }

    // Reference velocity of the standalone 巴雷特子弹 in the M82A1 and QJZ171 data.
    private static var SLUG_BASE_VELOCITY:Number = 80;

    /** Keep a single slug even when equipment adds pellets or changes the projectile. */
    private static function applySlugProjectile(item:Object, nativeForm:Boolean):Void {
        var data:Object = item.data;
        data.split = 1;
        data.bullet = nativeForm ? "巴雷特子弹" : "自锻独头弹";
        data.bulletrename = "独头弹";
        if (nativeForm) {
            data.dressup = item.slugForm.dressup;
            item.icon = item.slugForm.icon;
        } else {
            data.slugHitPowerRetention = 0.75;
        }
    }

    private static function projectSingleHand(itemData:Object, source:Object, value:Object, config:Object, mods:Object):Void {
        if (!source) return;
        var single:Object = calculateInPlace(source, value, config, mods);
        if (!single || !single.data) return;
        itemData.data.singleHandPowerBonus = Number(single.data.power) - Number(itemData.data.power);
        itemData.data.singleHandAttackBonusType = "长枪";
    }

    /**
     * 计算装备数据（纯函数版本）
     * 不修改原始数据，返回新的计算结果
     *
     * 此方法是完全独立的纯函数，包含完整的计算流程（含进阶应用）。
     * 所有配置从 config 参数读取，不依赖全局状态，可直接用于预览/测试。
     *
     * 【重要】config 参数必须包含完整的进阶配置，否则 tier 不会被应用：
     *   - tierNameToKeyDict: 进阶名称到数据键的映射（如 {二阶: "data_2"}）
     *   - defaultTierDataDict: 默认进阶数据（当装备自身无进阶数据时使用）
     *   - levelStatList: 强化等级倍率数组（用于强化计算）
     *
     * 【与线上流程的差异】
     *   - 线上流程（EquipmentUtil.calculateData）使用 EquipmentConfigManager 全局配置
     *   - 本方法仅使用传入的 config，不会回退到全局配置
     *   - 若需与线上结果一致，请传入 EquipmentConfigManager.getFullConfig()
     *
     * 【测试/预览用法】
     *   var cfg = EquipmentConfigManager.getFullConfig();
     *   var result = EquipmentCalculator.calculatePure(itemData, value, cfg, modDict);
     *
     * 【性能说明】
     * 此方法会进行深度克隆以保证纯函数语义。若调用方已持有克隆数据，
     * 建议使用 calculateInPlace 以获得更好的性能。
     *
     * @param itemData 原始物品数据（不会被修改）
     * @param value 装备值对象 {level, tier, mods}
     * @param config 配置数据（必须包含 tierNameToKeyDict, defaultTierDataDict, levelStatList）
     * @param modRegistry 配件注册表
     * @return 计算后的新数据对象
     */
    public static function calculatePure(itemData:Object, value:Object, config:Object, modRegistry:Object):Object {
        // 深度克隆，避免修改原始数据
        var newItemData:Object = ObjectUtil.clone(itemData);
        // 委托给就地计算版本
        return calculateInPlace(newItemData, value, config, modRegistry);
    }

    /**
     * 构建基础强化倍率
     * @private
     */
    private static function buildBaseMultiplier(level:Number, levelStatList:Array):Object {
        if (level <= 1 || !levelStatList) return {};

        var maxLevel:Number = levelStatList.length - 1;
        if (level > maxLevel) level = maxLevel;

        var levelMultiplier:Number = levelStatList[level];
        return {
            power: levelMultiplier,
            defence: levelMultiplier,
            damage: levelMultiplier,
            force: levelMultiplier,
            punch: levelMultiplier,
            knifepower: levelMultiplier,
            gunpower: levelMultiplier,
            hp: levelMultiplier,
            mp: levelMultiplier
        };
    }

    /**
     * 累积配件的各种修改器（优化版本）
     * 支持 useSwitch（基于装备类型）、tagSwitch（基于结构标签）和 bulletSwitch（基于子弹类型）
     * @private
     */
    private static function accumulateModifiers(mods:Array, itemData:Object, modRegistry:Object,
            config:Object, rifleAdmitted:Boolean, authoredCritical:Object):Object {
        var adder:Object = {};
        var multiplier:Object = {};
        var softOverrider:Object = {};
        var overrider:Object = {};
        var merger:Object = {};
        var lockOverrider:Object = {};
        var capper:Object = {};
        var multiplierZone:Object = {};
        var curver:Object = {};
        var skill:Object = null;
        var subweapon:Object = null;

        var itemUse:String = itemData.use || "";
        var itemWeaponType:String = itemData.weapontype || "";

        // 预扫描：收集已安装配件的 grantsUse
        var grantedUses:Object = null;
        var asksForConversion:Boolean = false;
        var hasRayAttachment:Boolean = false;
        var complete:Boolean = rifleAdmitted && mods.length <= 3;
        var quartzInstalled:Boolean = false;
        for (var pre:Number = 0; pre < mods.length; pre++) {
            var modName = mods[pre];
            var preModInfo:Object = modRegistry[modName];
            if (complete && (typeof modName != "string" || preModInfo.name !== modName)) complete = false;
            if (!asksForConversion && preModInfo.damageConversion !== undefined) asksForConversion = true;
            if (rifleAdmitted && !hasRayAttachment && preModInfo.stats.override.bullet !== undefined
                    && ModRegistry.isMainRayTakeover(preModInfo)) hasRayAttachment = true;
            if (modName == "石英磨刀石") quartzInstalled = true;
            if (preModInfo && preModInfo.grantsUseDict) {
                if (!grantedUses) grantedUses = {};
                for (var gu:String in preModInfo.grantsUseDict) {
                    grantedUses[gu] = true;
                }
            }
        }
        if (complete && ((mods.length > 1 && mods[0] === mods[1])
                || (mods.length == 3 && (mods[0] === mods[2] || mods[1] === mods[2])))) complete = false;
        var conversion:Object = null;
        var conversionDisabled:String;
        if (asksForConversion && itemUse == "长枪") {
            if (!rifleAdmitted) conversionDisabled = "profile";
            else if (!complete) conversionDisabled = "mods";
            else conversion = RifleDamageConversion.begin(itemData, authoredCritical, hasRayAttachment, config);
        }

        // 【方案A实施】使用ModRegistry.buildItemUseLookup（单一真源）
        var useLookup:Object = ModRegistry.buildItemUseLookup(itemUse, itemWeaponType, grantedUses);

        // 【重构】调用 TagManager.buildPresentTagsDict（单一真源）
        // 收集所有 presentTags（装备固有 + 配件静态 + 配件条件性）
        // 这样 tagSwitch 可以基于完整的结构信息进行判断
        var presentTags:Object = TagManager.buildPresentTagsDict(mods, itemData, modRegistry, useLookup);

        // 提取子弹类型（用于 bulletSwitch 匹配）
        var bulletType:String = (itemData.data && itemData.data.bullet) ? itemData.data.bullet : "";

        // 校验 hitBehavior 提供者与分支命中唯一性契约（#208）
        // 此处已选进阶、尚未应用插件；只传递无插件的原生来源事实。
        var hasNativeProvider:Boolean = itemData.data.hitBehavior != undefined;
        var hbProvision:Object = ModRegistry.validateHitBehaviorProvision(mods, hasNativeProvider, modRegistry, useLookup);
        var unavailableHitBehavior:Boolean = !hbProvision.valid
            && !allowsRetiredRifleRecords(hbProvision, rifleAdmitted && asksForConversion && !complete);
        if (unavailableHitBehavior) {
            itemData._hitBehaviorDiagnostics = hbProvision.diagnostics;
            itemData._hitBehaviorInvalid = true;
        } else {
            if (itemData._hitBehaviorDiagnostics != undefined) {
                delete itemData._hitBehaviorDiagnostics;
            }
            if (itemData._hitBehaviorInvalid != undefined) {
                delete itemData._hitBehaviorInvalid;
            }
        }

        // 第二轮：遍历配件，累积修改器
        for (var i:Number = 0; i < mods.length; i++) {
            var modInfo:Object = modRegistry[mods[i]];
            if (!modInfo) continue;
            var rayWriter:Boolean = conversion != null && hasRayAttachment && ModRegistry.isMainRayTakeover(modInfo);

            // 1. 先应用基础stats（词条主体 - 无条件生效）
            applyStatsToAccumulators(modInfo.stats, adder, multiplier, softOverrider,
                overrider, merger, lockOverrider, capper, multiplierZone, curver, conversion, modInfo, rayWriter);

            // 1.5 按配件应用前的基础属性选择唯一数值档位。
            // baseSwitch 读取的是同一份未应用配件的 itemData，因此与 mods 数组顺序无关。
            var matchedBaseCase:Object = ModRegistry.matchBaseSwitch(modInfo, itemData);
            if (matchedBaseCase) {
                applyStatsToAccumulators(matchedBaseCase, adder, multiplier, softOverrider,
                    overrider, merger, lockOverrider, capper, multiplierZone, curver, conversion, modInfo, rayWriter);
            }

            // 2. 应用所有匹配的useSwitch分支（基于装备类型的条件词条）
            var matchedUseCases:Array = ModRegistry.matchUseSwitchAll(modInfo, useLookup);
            if (matchedUseCases && matchedUseCases.length > 0) {
                for (var mc:Number = 0; mc < matchedUseCases.length; mc++) {
                    applyStatsToAccumulators(
                        matchedUseCases[mc],
                        adder, multiplier, softOverrider, overrider, merger,
                        lockOverrider, capper, multiplierZone, curver, conversion, modInfo, rayWriter
                    );
                }
            }

            // 3. 【新增】应用所有匹配的tagSwitch分支（基于结构标签的条件加成）
            var matchedTagCases:Array = ModRegistry.matchTagSwitchAll(modInfo, presentTags);
            if (matchedTagCases && matchedTagCases.length > 0) {
                for (var tc:Number = 0; tc < matchedTagCases.length; tc++) {
                    applyStatsToAccumulators(
                        matchedTagCases[tc],
                        adder, multiplier, softOverrider, overrider, merger,
                        lockOverrider, capper, multiplierZone, curver, conversion, modInfo, rayWriter
                    );
                }
            }

            // 4. 应用所有匹配的bulletSwitch分支（基于子弹类型的条件效果）
            var matchedBulletCases:Array = ModRegistry.matchBulletSwitchAll(modInfo, bulletType);
            if (matchedBulletCases && matchedBulletCases.length > 0) {
                for (var bc:Number = 0; bc < matchedBulletCases.length; bc++) {
                    applyStatsToAccumulators(
                        matchedBulletCases[bc],
                        adder, multiplier, softOverrider, overrider, merger,
                        lockOverrider, capper, multiplierZone, curver, conversion, modInfo, rayWriter
                    );
                }
            }

            if (conversion) RifleDamageConversion.applyIntent(conversion, modInfo);

            // 查找战技
            if (!skill) {
                skill = ModRegistry.resolveSkillForUse(modInfo, useLookup);
            }

            // 查找长枪副武器。副武器是与普通战技平级互斥的特殊槽，不走 skill 转换。
            if (!subweapon && modInfo.subweapon) {
                subweapon = SubweaponDataUtil.normalizeSubweapon(modInfo.subweapon);
            }
        }

        if (unavailableHitBehavior) {
            delete softOverrider.hitBehavior;
            delete overrider.hitBehavior;
            delete merger.hitBehavior;
            delete lockOverrider.hitBehavior;
        }

        var result:Object = {
            adder: adder,
            multiplier: multiplier,
            softOverrider: softOverrider,
            overrider: overrider,
            merger: merger,
            lockOverrider: lockOverrider,
            capper: capper,
            multiplierZone: multiplierZone,
            curver: curver,
            skill: skill,
            subweapon: subweapon
        };
        if (conversion) result.rifleDamageConversion = RifleDamageConversion.settle(conversion, result);
        else if (conversionDisabled) result.rifleDamageConversion = {status:conversionDisabled, refund:0};
        result.quartzPhysicalLock = quartzInstalled && lockOverrider.damagetype == "物理"
            && (itemUse == "刀" || (itemUse == "长枪"
                && (itemWeaponType == "近战" || itemWeaponType == "压制近战")));
        return result;
    }

    /**
     * 已审核步枪可保留失去定义的旧配件记录并计算普通属性。
     * 已知或失效的命中行为仍按原准入拒绝，且这类旧配装不会开启改质。
     */
    private static function allowsRetiredRifleRecords(provision:Object, eligible:Boolean):Boolean {
        if (!eligible || provision.providerCount != 0) return false;
        var diagnostics:Array = provision.diagnostics;
        for (var i:Number = 0; i < diagnostics.length; i++) {
            var diagnostic:Object = diagnostics[i];
            if (diagnostic.code != "MOD_INSTALLED_DEFINITION_UNAVAILABLE"
                    || ModRegistry.isInvalidHitBehaviorMod(diagnostic.modName)) return false;
        }
        return true;
    }

    // 【方案A实施】buildUseLookup和matchUseCase已移至ModRegistry
    // 【重构】buildPresentTags已移至TagManager.buildPresentTagsDict（单一真源）
    // 这些函数已被删除，统一使用ModRegistry的实现避免重复
    // ModRegistry.buildItemUseLookup - 构建use/weapontype查找表
    // ModRegistry.matchUseSwitch - 匹配useSwitch分支

    /**
     * 将stats应用到累积器
     * @private
     */
    private static function applyStatsToAccumulators(stats:Object, adder:Object, multiplier:Object,
                                                      softOverrider:Object, overrider:Object,
                                                      merger:Object, lockOverrider:Object,
                                                      capper:Object, multiplierZone:Object,
                                                      curver:Object, conversion:Object, mod:Object, rayWriter:Boolean):Void {
        if (!stats) return;
        if (conversion) RifleDamageConversion.observe(conversion, mod, stats, rayWriter);

        // 应用各种修改器
        if (stats.flat) PropertyOperators.add(adder, stats.flat, 0);
        if (stats.percentage) PropertyOperators.add(multiplier, stats.percentage, 1);
        if (stats.curve) PropertyOperators.override(curver, stats.curve);
        // softOverride 会覆盖宿主原值，但让位于普通 override；适合“基础暴击档”一类语义。
        if (stats.softOverride) PropertyOperators.override(softOverrider, stats.softOverride);
        if (stats.override) PropertyOperators.override(overrider, stats.override);
        if (stats.merge) PropertyOperators.merge(merger, stats.merge);
        // lockOverride 最后生效，确保锁定属性不受配件遍历顺序影响。
        if (stats.lockOverride) PropertyOperators.override(lockOverrider, stats.lockOverride);
        if (stats.cap) PropertyOperators.add(capper, stats.cap, 0);

        // 独立乘区处理
        if (stats.multiplier) {
            for (var key:String in stats.multiplier) {
                var p:Number = stats.multiplier[key];
                if (isNaN(p)) continue;

                var factor:Number = 1 + p;
                if (factor < 0.01) factor = 0.01;

                if (!multiplierZone[key]) {
                    multiplierZone[key] = factor;
                } else {
                    multiplierZone[key] *= factor;
                }
            }
        }
    }

    /**
     * 按照固定顺序应用所有运算符
     *
     * 【性能优化】延迟克隆baseData
     * - 仅当存在cap修改器时才进行克隆（节省约12ms/批次）
     * - 检测capper是否为空对象的开销远小于深度克隆
     *
     * @private
     */
    private static function applyOperatorsInOrder(data:Object, baseMultiplier:Object, modifiers:Object):Void {
        // 构建最终倍率（增量形式合并）
        var finalMultiplier:Object = {};

        // 基础倍率转增量
        for (var key:String in baseMultiplier) {
            var baseValue:Number = Number(baseMultiplier[key]);
            if (!isNaN(baseValue)) {
                finalMultiplier[key] = baseValue - 1;
            }
        }

        // 配件百分比累加
        if (modifiers.multiplier) {
            for (var modKey:String in modifiers.multiplier) {
                var modValue:Number = Number(modifiers.multiplier[modKey]);
                if (!isNaN(modValue)) {
                    var increment:Number = modValue - 1;
                    if (!isNaN(finalMultiplier[modKey])) {
                        finalMultiplier[modKey] += increment;
                    } else {
                        finalMultiplier[modKey] = increment;
                    }
                }
            }
        }

        // 还原为倍率
        for (var finalKey:String in finalMultiplier) {
            finalMultiplier[finalKey] = 1 + finalMultiplier[finalKey];
        }

        // 【优化】延迟克隆：仅当存在cap修改器时才保存基础属性副本
        var hasCapper:Boolean = false;
        var capper:Object = modifiers.capper;
        for (var capKey:String in capper) {
            hasCapper = true;
            break;
        }
        // 使用 cloneFast：data 是扁平的数值对象，无循环引用
        var baseData:Object = hasCapper ? ObjectUtil.cloneFast(data) : null;

        // 按顺序应用运算符
        PropertyOperators.multiply(data, finalMultiplier);               // 1. 百分比乘法
        if (modifiers.multiplierZone) {
            PropertyOperators.multiply(data, modifiers.multiplierZone);  // 2. 独立乘区
        }
        PropertyOperators.applyCurve(data, modifiers.curver);            // 3. 曲线压缩
        PropertyOperators.add(data, modifiers.adder, 0);                 // 4. 固定值加成
        PropertyOperators.override(data, ObjectUtil.cloneFast(modifiers.softOverrider)); // 5. 可覆盖设定
        // 使用 cloneFast：overrider 是配件定义的简单对象，无循环引用
        PropertyOperators.override(data, ObjectUtil.cloneFast(modifiers.overrider)); // 6. 覆盖值
        PropertyOperators.merge(data, modifiers.merger);                 // 7. 深度合并
        PropertyOperators.override(data, ObjectUtil.cloneFast(modifiers.lockOverrider)); // 8. 锁定值
        // 确保嵌套 hitBehavior 字典不与 ModRegistry 共享引用（D03）
        if (data.hitBehavior && typeof data.hitBehavior == "object") {
            data.hitBehavior = ObjectUtil.cloneFast(data.hitBehavior);
        }

        // 【优化】仅当baseData存在时应用cap
        if (baseData) {
            PropertyOperators.applyCap(data, capper, baseData);          // 9. 上限限制
        }
    }

    /**
     * 需要应用到根层的属性列表
     * 这些属性定义在 item.xxx 而非 item.data.xxx 中
     * @private
     */
    private static var ROOT_LEVEL_PROPERTIES:Array = ["actiontype"];

    /**
     * 应用根层属性覆盖
     * 处理定义在装备根层（如actiontype）而非data层的属性覆盖
     * @private
     * @param itemData 装备数据对象（会被修改）
     * @param overrider 覆盖器对象
     */
    private static function applyRootLevelOverrides(itemData:Object, overrider:Object):Void {
        if (!overrider) return;

        for (var i:Number = 0; i < ROOT_LEVEL_PROPERTIES.length; i++) {
            var prop:String = ROOT_LEVEL_PROPERTIES[i];
            if (overrider[prop] !== undefined) {
                itemData[prop] = overrider[prop];
            }
        }
    }

    /**
     * 兼容旧接口：修改原始数据
     *
     * 【注意】此方法会克隆后再计算，适用于需要保护原始数据的场景。
     * 如果调用方已持有克隆数据，请直接使用 calculateInPlace 以获得更好性能。
     *
     * @param itemData 原始物品数据（会被修改）
     * @param value 装备值对象
     * @param config 配置数据
     * @param modRegistry 配件注册表
     */
    public static function calculate(itemData:Object, value:Object, config:Object, modRegistry:Object):Void {
        // 调用纯函数版本
        var newData:Object = calculatePure(itemData, value, config, modRegistry);

        // 将结果写回原始对象
        for (var key:String in newData) {
            itemData[key] = newData[key];
        }
    }

    /**
     * 计算装备的基础数据（仅含 tier/强化，不含任何配件效果）
     * 用于 installCondition scope="base" 条件判断
     *
     * @param itemName 装备名称
     * @param value 装备值对象（包含 level, tier 等）
     * @return 基础数据（已克隆），如果获取失败返回 null
     */
    public static function calculateBaseData(itemName:String, value:Object):Object {
        var rawData:Object = ItemUtil.getItemData(itemName);
        if (!rawData) return null;

        var v:Object = value || {};
        if (v.level > 1 || v.tier) {
            var config:Object = EquipmentConfigManager.getFullConfig();
            var modReg:Object = ModRegistry.getModDict();
            calculateInPlace(
                rawData,
                {level: v.level || 1, tier: v.tier, mods: []},
                config,
                modReg
            );
        }

        return rawData;
    }
}
