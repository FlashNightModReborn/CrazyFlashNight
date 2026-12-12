import org.flashNight.gesh.string.StringUtils;
import org.flashNight.gesh.object.ObjectUtil;
import org.flashNight.arki.item.equipment.TagManager;
import org.flashNight.arki.item.equipment.EquipmentConfigManager;
import org.flashNight.arki.bullet.BulletComponent.Type.BulletTypeUtil;

/**
 * ModRegistry - 配件注册表管理器
 *
 * 管理所有配件数据，包括加载、归一化和查询
 * 优化了 useSwitch 的性能（O(n^4) -> O(n)）
 *
 * @author 重构自 EquipmentUtil
 */
class org.flashNight.arki.item.equipment.ModRegistry {

    // 配件字典：名称 -> 配件数据
    private static var _modDict:Object = {};

    // 配件名称列表
    private static var _modList:Array = [];

    // 按装备类型分组的配件列表
    private static var _modUseLists:Object = {};

    // 配件可用性结果描述

    // 【方案A实施】displayname反向索引，用于O(1)查找
    // 映射：displayname -> modName
    private static var _displayNameToModName:Object = {};

    // 调试模式
    private static var _debugMode:Boolean = false;

    // hitBehavior 身份形状索引与诊断记录（#208）
    private static var _hitBehaviorProfileIndex:Object = {};
    private static var _hitBehaviorDiagnostics:Array = [];
    private static var _hitBehaviorAllowedKeys:Object = null;
    private static var _invalidHitBehaviorMods:Object = {};

    /**
     * 加载配件数据
     * @param modData 配件数据数组
     */
    public static function loadModData(modData:Array):Void {
        if (modData == null) {
            if (_debugMode) {
                trace("[ModRegistry] 没有配件数据需要加载");
            }
            return;
        }

        // 重置数据
        _modDict = {};
        _modList = [];
        _displayNameToModName = {}; // 【方案A实施】重置displayname索引
        _hitBehaviorProfileIndex = {};
        _hitBehaviorDiagnostics = [];
        _invalidHitBehaviorMods = {};
        _modUseLists = {
            头部装备: [],
            上装装备: [],
            手部装备: [],
            下装装备: [],
            脚部装备: [],
            颈部装备: [],
            长枪: [],
            手枪: [],
            刀: []
        };

        // 处理每个配件
        for (var i:Number = 0; i < modData.length; i++) {
            processModData(modData[i]);
        }

        if (_debugMode) {
            trace("[ModRegistry] 加载完成，共 " + _modList.length + " 个配件");
        }
    }

    /**
     * 处理单个配件数据
     * @private
     */
    private static function processModData(mod:Object):Void {
        if (!mod || !mod.name) return;

        var name:String = mod.name;

        // 2. 处理weapontype（武器类型限制 - 白名单）
        if (mod.weapontype) {
            mod.weapontypeDict = buildDictFromList(mod.weapontype);
        }

        // 2.5. 处理excludeWeapontype（武器类型排除 - 黑名单）
        if (mod.excludeWeapontype) {
            mod.excludeWeapontypeDict = buildDictFromList(mod.excludeWeapontype);
        }

        // 3. 处理grantsWeapontype（授予的武器类型）
        if (mod.grantsWeapontype) {
            mod.grantsWeapontypeDict = buildDictFromList(mod.grantsWeapontype);
        }

        // 3.5. 处理grantsUse（授予的装备类型池访问权）
        if (mod.grantsUse) {
            mod.grantsUseDict = buildDictFromList(mod.grantsUse);
        }

        // 4. 处理detachPolicy（拆卸策略）
        if (!mod.detachPolicy) {
            mod.detachPolicy = "single";
        }

        // 5. 处理tag（互斥标签）
        if (mod.tag) {
            mod.tagValue = mod.tag;
        }

        // 6. 处理provideTags（提供的结构标签）
        if (mod.provideTags) {
            mod.provideTagDict = buildDictFromList(mod.provideTags);
        }

        // 7. 处理requireTags（安装前置要求）
        if (mod.requireTags) {
            mod.requireTagDict = buildDictFromList(mod.requireTags);
        }

        // 8. 处理excludeBulletTypes（子弹类型排斥）
        // 支持的值: pierce, melee, chain, grenade, explosive, normal, vertical, transparency
        if (mod.excludeBulletTypes) {
            mod.excludeBulletTypeDict = buildDictFromList(mod.excludeBulletTypes);
        }

        // 8.1. 处理requireBulletTypes（子弹类型要求）
        // 要求装备的子弹至少匹配其中一种类型才能安装（与excludeBulletTypes相反）
        if (mod.requireBulletTypes) {
            mod.requireBulletTypeDict = buildDictFromList(mod.requireBulletTypes);
        }

        // 8.5. 处理 installCondition（安装条件表达式）
        if (mod.installCondition) {
            mod.installCondList = processInstallCondition(mod.installCondition);
        }
        if (mod.damageConversion !== undefined) mod.rifleDamageIntent = parseRifleDamageIntent(mod.name, mod.damageConversion);
        else if (mod.rifleDamageIntent !== undefined) delete mod.rifleDamageIntent;

        // 9. 归一化percentage（百分比值）
        normalizePercentage(mod);

        // 10. 归一化multiplier（独立乘区）
        normalizeMultiplier(mod);

        // 11. 处理按插件应用前基础属性分支的 baseSwitch
        processBaseSwitch(mod);

        // 12. 处理和优化useSwitch
        processUseSwitch(mod);

        // 13. 【新增】处理和优化tagSwitch（基于结构的条件加成）
        processTagSwitch(mod);

        // 14. 处理和优化bulletSwitch（基于子弹类型的条件加成）
        processBulletSwitch(mod);

        // 15. 处理和优化skillSwitch（基于装备类型的条件战技）
        processSkillSwitch(mod);

        // 16. 校验并注册 hitBehavior 声明式配置契约（#208）
        // 若 hitBehavior 校验失败，在加载边界拒绝发布该失效配件，避免其进入可用列表或半残生效
        validateAndRegisterModHitBehavior(mod);
        if (mod._hitBehaviorInvalid === true) {
            _invalidHitBehaviorMods[name] = mod;
            return;
        }

        // 1. 处理use列表（装备类型）
        mod.useDict = buildDictFromList(mod.use || "");
        if (mod.use) {
            var useArr:Array = mod.use.split(",");
            for (var useIndex:Number = 0; useIndex < useArr.length; useIndex++) {
                var useKey:String = StringUtils.trim(useArr[useIndex]);
                if (_modUseLists[useKey]) {
                    _modUseLists[useKey].push(name);
                }
            }
        }

        // 添加到注册表
        _modList.push(name);
        _modDict[name] = mod;

        // 【方案A实施】构建displayname反向索引
        // 如果mod有displayname，建立 displayname -> modName 的映射
        if (mod.displayname) {
            _displayNameToModName[mod.displayname] = name;

            if (_debugMode) {
                trace("[ModRegistry] 建立displayname索引: '" + mod.displayname + "' -> '" + name + "'");
            }
        }
    }

    /**
     * 从逗号分隔的字符串构建字典
     * @private
     */
    private static function buildDictFromList(listStr:String):Object {
        var dict:Object = {};
        if (!listStr) return dict;

        var arr:Array = listStr.split(",");
        for (var i:Number = 0; i < arr.length; i++) {
            var trimmed:String = StringUtils.trim(arr[i]);
            if (trimmed.length > 0) {
                dict[trimmed] = true;
            }
        }
        return dict;
    }

    /**
     * 归一化percentage字段（转换为小数）
     * @private
     */
    private static function normalizePercentage(mod:Object):Void {
        if (mod._percentageNormalized) return; // 已处理过

        var percentage:Object = mod.stats ? mod.stats.percentage : null;
        if (percentage) {
            for (var key:String in percentage) {
                percentage[key] *= 0.01;
            }
            mod._percentageNormalized = true;
        }
    }

    /**
     * 归一化multiplier字段（转换为小数）
     * @private
     */
    private static function normalizeMultiplier(mod:Object):Void {
        if (mod._multiplierNormalized) return; // 已处理过

        var multiplier:Object = mod.stats ? mod.stats.multiplier : null;
        if (multiplier) {
            for (var key:String in multiplier) {
                multiplier[key] *= 0.01;
            }
            mod._multiplierNormalized = true;
        }
    }

    /**
     * 处理 baseSwitch（按配件应用前的基础属性选择一档数值）。
     *
     * baseSwitch 只读取 tier/强化已结算、配件尚未应用时的 itemData，
     * 因而不会受配件安装顺序或其他配件 override 的影响。
     *
     * XML 示例：
     *   <baseSwitch path="data.damagetype">
     *     <value name="破击"><percentage><power>24</power></percentage></value>
     *     <value><percentage><power>9</power></percentage></value>
     *   </baseSwitch>
     *
     * @private
     */
    private static function processBaseSwitch(mod:Object):Void {
        if (mod._baseSwitchProcessed) return;
        if (!mod.stats || !mod.stats.baseSwitch) return;

        var baseSwitch:Object = mod.stats.baseSwitch;
        var valueCases:Array = normalizeToArray(baseSwitch.value);

        for (var i:Number = 0; i < valueCases.length; i++) {
            var valueCase:Object = valueCases[i];
            if (!valueCase) continue;

            if (valueCase.percentage) {
                for (var pKey:String in valueCase.percentage) {
                    valueCase.percentage[pKey] *= 0.01;
                }
            }
            if (valueCase.multiplier) {
                for (var mKey:String in valueCase.multiplier) {
                    valueCase.multiplier[mKey] *= 0.01;
                }
            }

            if (valueCase.name != undefined && String(valueCase.name).length > 0) {
                valueCase.lookupDict = buildDictFromList(String(valueCase.name));
            } else {
                valueCase._isDefault = true;
            }
        }

        if (!baseSwitch.path) baseSwitch.path = "data.damagetype";
        baseSwitch.valueCases = valueCases;
        mod._baseSwitchProcessed = true;
    }

    /**
     * 处理和优化useSwitch
     * 支持 stats 运算符、条件性 provideTags 和条件性 requireTags
     * @private
     */
    private static function processUseSwitch(mod:Object):Void {
        if (mod._useSwitchProcessed) return; // 已处理过
        if (!mod.stats || !mod.stats.useSwitch) return;

        var useSwitch:Object = mod.stats.useSwitch;

        // 将use统一转换为数组
        var useCases:Array;
        if (useSwitch.use instanceof Array) {
            useCases = useSwitch.use;
        } else if (useSwitch.use) {
            useCases = [useSwitch.use];
        } else {
            useCases = [];
        }

        // 处理每个use分支
        for (var i:Number = 0; i < useCases.length; i++) {
            var useCase:Object = useCases[i];

            // 归一化percentage字段
            if (useCase.percentage) {
                for (var pKey:String in useCase.percentage) {
                    useCase.percentage[pKey] *= 0.01;
                }
            }

            // 归一化multiplier字段
            if (useCase.multiplier) {
                for (var mKey:String in useCase.multiplier) {
                    useCase.multiplier[mKey] *= 0.01;
                }
            }

            // 为每个useCase预构建查找表（优化性能）
            if (useCase.name) {
                useCase.lookupDict = buildDictFromList(useCase.name);
            } else {
                // 没有 name 的分支视为 default（兜底）分支
                useCase._isDefault = true;
            }

            // 【新增】处理条件性 provideTags
            if (useCase.provideTags) {
                useCase.provideTagDict = buildDictFromList(useCase.provideTags);
                if (_debugMode) {
                    trace("[ModRegistry] useSwitch分支 '" + useCase.name + "' 提供条件性tags: " + useCase.provideTags);
                }
            }

            // 条件性 requireTags：仅当该 useSwitch 分支命中时成为安装前置。
            if (useCase.requireTags) {
                useCase.requireTagDict = buildDictFromList(useCase.requireTags);
                if (_debugMode) {
                    trace("[ModRegistry] useSwitch分支 '" + useCase.name + "' 需要条件性tags: " + useCase.requireTags);
                }
            }
        }

        // 保存处理后的数组形式
        useSwitch.useCases = useCases;
        mod._useSwitchProcessed = true;
    }

    /**
     * 【新增】处理和优化 tagSwitch（基于结构的条件加成）
     * 当宿主装备具备特定结构标签时，提供额外的 stats 加成
     * @private
     */
    private static function processTagSwitch(mod:Object):Void {
        if (mod._tagSwitchProcessed) return; // 已处理过
        if (!mod.stats || !mod.stats.tagSwitch) return;

        var tagSwitch:Object = mod.stats.tagSwitch;

        // 将tag统一转换为数组
        var tagCases:Array;
        if (tagSwitch.tag instanceof Array) {
            tagCases = tagSwitch.tag;
        } else if (tagSwitch.tag) {
            tagCases = [tagSwitch.tag];
        } else {
            tagCases = [];
        }

        // 处理每个tag分支
        for (var i:Number = 0; i < tagCases.length; i++) {
            var tagCase:Object = tagCases[i];

            // 归一化percentage字段
            if (tagCase.percentage) {
                for (var pKey:String in tagCase.percentage) {
                    tagCase.percentage[pKey] *= 0.01;
                }
            }

            // 归一化multiplier字段
            if (tagCase.multiplier) {
                for (var mKey:String in tagCase.multiplier) {
                    tagCase.multiplier[mKey] *= 0.01;
                }
            }

            // 为每个tagCase预构建查找表（优化性能）
            // name属性可以是逗号分隔的多个tag，满足任一即可触发
            if (tagCase.name) {
                tagCase.lookupDict = buildDictFromList(tagCase.name);
            } else {
                // 没有 name 的分支视为 default（兜底）分支
                tagCase._isDefault = true;
            }

            if (_debugMode) {
                trace("[ModRegistry] tagSwitch分支: 当存在 '" + tagCase.name + "' 时触发加成");
            }
        }

        // 保存处理后的数组形式
        tagSwitch.tagCases = tagCases;
        mod._tagSwitchProcessed = true;
    }

    /**
     * 处理和优化 bulletSwitch（基于子弹类型的条件加成）
     * 当宿主装备的子弹属于特定类型时，提供额外的 stats 加成
     * @private
     */
    private static function processBulletSwitch(mod:Object):Void {
        if (mod._bulletSwitchProcessed) return;
        if (!mod.stats || !mod.stats.bulletSwitch) return;

        var bulletSwitch:Object = mod.stats.bulletSwitch;

        // 将bullet统一转换为数组
        var bulletCases:Array;
        if (bulletSwitch.bullet instanceof Array) {
            bulletCases = bulletSwitch.bullet;
        } else if (bulletSwitch.bullet) {
            bulletCases = [bulletSwitch.bullet];
        } else {
            bulletCases = [];
        }

        // 处理每个bullet分支
        for (var i:Number = 0; i < bulletCases.length; i++) {
            var bulletCase:Object = bulletCases[i];

            // 归一化percentage字段
            if (bulletCase.percentage) {
                for (var pKey:String in bulletCase.percentage) {
                    bulletCase.percentage[pKey] *= 0.01;
                }
            }

            // 归一化multiplier字段
            if (bulletCase.multiplier) {
                for (var mKey:String in bulletCase.multiplier) {
                    bulletCase.multiplier[mKey] *= 0.01;
                }
            }

            // 为每个bulletCase预构建查找表（优化性能）
            if (bulletCase.name) {
                bulletCase.lookupDict = buildDictFromList(bulletCase.name);
            } else {
                // 没有 name 的分支视为 default（兜底）分支
                bulletCase._isDefault = true;
            }

            if (_debugMode) {
                trace("[ModRegistry] bulletSwitch分支: 当子弹类型匹配 '" + bulletCase.name + "' 时触发加成");
            }
        }

        // 保存处理后的数组形式
        bulletSwitch.bulletCases = bulletCases;
        mod._bulletSwitchProcessed = true;
    }

    /**
     * 处理和优化 skillSwitch（基于装备类型的条件战技）
     * 与 stats.useSwitch 分离：skillSwitch 只解析战技对象，不参与数值累积。
     * @private
     */
    private static function processSkillSwitch(mod:Object):Void {
        if (mod._skillSwitchProcessed) return;
        if (!mod.skillSwitch) return;

        var skillSwitch:Object = mod.skillSwitch;
        var useCases:Array = normalizeToArray(skillSwitch.use);

        for (var i:Number = 0; i < useCases.length; i++) {
            var useCase:Object = useCases[i];
            if (!useCase) continue;

            if (useCase.name) {
                useCase.lookupDict = buildDictFromList(useCase.name);
            } else {
                useCase._isDefault = true;
            }

            if (_debugMode) {
                trace("[ModRegistry] skillSwitch分支: 当装备类型匹配 '" + useCase.name + "' 时赋予战技 " + useCase.skillname);
            }
        }

        skillSwitch.useCases = useCases;
        mod._skillSwitchProcessed = true;
    }

    // ==================== 公共查询接口 ====================

    /** 主枪射线弹插件的替换弹体在根 stats 中声明；副武器 bullet 另有权威。 */
    public static function isMainRayTakeover(mod:Object):Boolean {
        var bullet:String = mod.stats.override.bullet;
        if (bullet == undefined) return false;
        if (BulletTypeUtil.isRay(bullet)) return true;
        // 异步弹体属性未就绪时，按已核验的主弹体记录保留射线互斥与旧档休眠。
        var proof:Object = EquipmentConfigManager.getRifleProjectileProof(mod.name);
        return proof.ray === true && proof.operator === "override" && proof.bullet === bullet;
    }

    public static function isDormantForHost(itemName:String, mod:Object):Boolean {
        return itemName == "G1111" && isMainRayTakeover(mod);
    }

    /** 计算和依赖读同一有效集合；存档数组仍负责占槽、顺序和拆卸。 */
    public static function activeMods(itemName:String, mods:Array, registry:Object):Array {
        if (itemName != "G1111") return mods;
        var active:Array;
        for (var i:Number = 0; i < mods.length; i++) {
            if (isMainRayTakeover(registry[mods[i]])) {
                if (!active) active = mods.slice(0, i);
            } else if (active) {
                active.push(mods[i]);
            }
        }
        return active || mods;
    }

    /** 按内部名获取配件数据。 */
    public static function getModData(modName:String):Object {
        return _modDict[modName];
    }

    /**
     * 【方案A实施】通过displayname查找配件数据
     * 使用O(1)反向索引，避免O(n)遍历
     * @param displayName 配件显示名称
     * @return 配件数据对象，如果未找到返回null
     */
    public static function getModDataByDisplayName(displayName:String):Object {
        var modName:String = _displayNameToModName[displayName];
        if (modName) {
            return _modDict[modName];
        }
        return null;
    }

    /**
     * 【方案A实施】获取displayname到modName的映射表
     * @return displayname反向索引对象
     */
    public static function getDisplayNameIndex():Object {
        return _displayNameToModName;
    }

    /**
     * 获取所有配件字典
     */
    public static function getModDict():Object {
        return _modDict;
    }

    /**
     * 获取所有配件名称列表
     */
    public static function getModList():Array {
        return _modList;
    }

    /**
     * 获取指定装备类型的配件列表
     * @param useType 装备类型
     */
    public static function getModsByUseType(useType:String):Array {
        return _modUseLists[useType] || [];
    }

    /**
     * 获取配件使用类型列表字典
     */
    public static function getModUseLists():Object {
        return _modUseLists;
    }

    /**
     * 匹配 baseSwitch 的唯一生效分支。
     * 命名分支按 XML 顺序优先；均未命中时使用第一个 default 分支。
     *
     * @param modData 配件数据
     * @param itemData tier/强化已应用、配件尚未应用的装备数据
     * @return 命中的属性分支；无配置或无匹配时返回 null
     */
    public static function matchBaseSwitch(modData:Object, itemData:Object):Object {
        if (!modData || !modData.stats || !modData.stats.baseSwitch) return null;

        var baseSwitch:Object = modData.stats.baseSwitch;
        var valueCases:Array = baseSwitch.valueCases;
        if (!valueCases) {
            valueCases = normalizeToArray(baseSwitch.value);
            baseSwitch.valueCases = valueCases;
        }
        if (!valueCases || valueCases.length == 0) return null;

        var sourceValue = resolvePathValue(itemData, baseSwitch.path || "data.damagetype");
        var defaultCase:Object = null;

        for (var i:Number = 0; i < valueCases.length; i++) {
            var valueCase:Object = valueCases[i];
            if (!valueCase) continue;

            if (valueCase._isDefault || valueCase.name == undefined || String(valueCase.name).length == 0) {
                if (!defaultCase) defaultCase = valueCase;
                continue;
            }

            var lookup:Object = valueCase.lookupDict;
            if (!lookup) {
                lookup = buildDictFromList(String(valueCase.name));
                valueCase.lookupDict = lookup;
            }
            if (lookup[String(sourceValue)]) return valueCase;
        }

        return defaultCase;
    }

    /**
     * 【重要修复】匹配所有符合条件的useSwitch分支
     * 恢复原始语义：允许多个分支同时生效并叠加
     * @param modData 配件数据
     * @param itemUseLookup 装备的use/weapontype查找表
     * @return 所有匹配的useCase数组，如果没有匹配返回空数组
     */
    public static function matchUseSwitchAll(modData:Object, itemUseLookup:Object):Array {
        var matched:Array = [];

        if (!modData || !modData.stats || !modData.stats.useSwitch) {
            return matched;
        }

        var useCases:Array = modData.stats.useSwitch.useCases;
        if (!useCases || useCases.length == 0) {
            return matched;
        }

        // 收集 default 分支（无 name 属性的分支）
        var defaults:Array = [];

        // 遍历所有useCase分支，收集所有匹配的
        for (var i:Number = 0; i < useCases.length; i++) {
            var useCase:Object = useCases[i];
            if (!useCase) continue;

            // default 分支：仅在无命名分支命中时生效
            if (useCase._isDefault) {
                defaults.push(useCase);
                continue;
            }

            // 惰性构建 lookupDict：如果缺失则即时解析 name 字段
            // 这确保了动态注入或未经 loadModData 处理的 Mod 也能正常匹配
            var lookupDict:Object = useCase.lookupDict;
            if (!lookupDict) {
                if (useCase.name) {
                    lookupDict = buildDictFromList(useCase.name);
                    useCase.lookupDict = lookupDict; // 缓存以供后续使用
                    if (_debugMode) {
                        trace("[ModRegistry] 惰性构建lookupDict: " + useCase.name);
                    }
                } else {
                    defaults.push(useCase);
                    useCase._isDefault = true;
                    continue;
                }
            }

            // 只要有一个key命中就算该分支命中
            var hit:Boolean = false;
            for (var key:String in itemUseLookup) {
                if (lookupDict[key]) {
                    hit = true;
                    if (_debugMode) {
                        trace("[ModRegistry] useSwitch匹配分支: " + useCase.name + " by " + key);
                    }
                    break; // 避免同一useCase被重复加入
                }
            }

            if (hit) {
                matched.push(useCase);
            }
        }

        // 若无命名分支命中，回退到 default 分支
        if (matched.length == 0 && defaults.length > 0) {
            if (_debugMode) {
                trace("[ModRegistry] useSwitch: 无命名分支命中，应用 " + defaults.length + " 个 default 分支");
            }
            return defaults;
        }

        return matched;
    }

    /**
     * 匹配useSwitch分支（保留原接口用于兼容）
     * @param modData 配件数据
     * @param itemUseLookup 装备的use/weapontype查找表
     * @return 第一个匹配的useCase对象，如果没有匹配返回null
     */
    public static function matchUseSwitch(modData:Object, itemUseLookup:Object):Object {
        var matched:Array = matchUseSwitchAll(modData, itemUseLookup);
        return (matched.length > 0) ? matched[0] : null;
    }

    /**
     * 解析当前装备类型下配件的完整结构需求。
     * 根层 requireTags 始终生效，命中的 useSwitch.requireTags 与之叠加。
     *
     * @param modData 配件数据
     * @param itemUseLookup 装备的 use/weapontype 查找表
     * @return 需求标签字典
     */
    public static function resolveRequiredTagsForUse(modData:Object, itemUseLookup:Object):Object {
        var required:Object = {};
        if (!modData) return required;

        if (modData.requireTagDict) {
            for (var rootTag:String in modData.requireTagDict) {
                required[rootTag] = true;
            }
        }

        var matched:Array = matchUseSwitchAll(modData, itemUseLookup || {});
        for (var i:Number = 0; i < matched.length; i++) {
            var useCase:Object = matched[i];
            if (!useCase || !useCase.requireTagDict) continue;
            for (var conditionalTag:String in useCase.requireTagDict) {
                required[conditionalTag] = true;
            }
        }

        return required;
    }

    /**
     * 匹配 skillSwitch 分支。
     * 命名分支按 XML 顺序第一个命中者生效；无命名分支仅在无命名分支命中时作为 default。
     * @param modData 配件数据
     * @param itemUseLookup 装备的use/weapontype查找表
     * @return 分支中的战技对象，如果没有匹配返回 null
     */
    public static function matchSkillSwitch(modData:Object, itemUseLookup:Object):Object {
        if (!modData || !modData.skillSwitch) {
            return null;
        }

        var useCases:Array = modData.skillSwitch.useCases;
        if (!useCases && modData.skillSwitch.use) {
            useCases = normalizeToArray(modData.skillSwitch.use);
            modData.skillSwitch.useCases = useCases;
        }
        if (!useCases || useCases.length == 0) {
            return null;
        }

        var defaults:Array = [];

        for (var i:Number = 0; i < useCases.length; i++) {
            var useCase:Object = useCases[i];
            if (!useCase) continue;

            if (useCase._isDefault) {
                defaults.push(useCase);
                continue;
            }

            var lookupDict:Object = useCase.lookupDict;
            if (!lookupDict) {
                if (useCase.name) {
                    lookupDict = buildDictFromList(useCase.name);
                    useCase.lookupDict = lookupDict;
                } else {
                    defaults.push(useCase);
                    useCase._isDefault = true;
                    continue;
                }
            }

            var hit:Boolean = false;
            for (var key:String in itemUseLookup) {
                if (lookupDict[key]) {
                    hit = true;
                    break;
                }
            }

            if (hit) {
                var matchedSkill:Object = extractSkillFromSwitchCase(useCase);
                if (matchedSkill) return matchedSkill;
            }
        }

        for (var d:Number = 0; d < defaults.length; d++) {
            var defaultSkill:Object = extractSkillFromSwitchCase(defaults[d]);
            if (defaultSkill) return defaultSkill;
        }

        return null;
    }

    /**
     * 解析当前装备类型下配件应赋予的战技。
     * skillSwitch 命中时优先于根层 skill；未命中则回退根层 skill。
     */
    public static function resolveSkillForUse(modData:Object, itemUseLookup:Object):Object {
        if (!modData) return null;

        var switchedSkill:Object = matchSkillSwitch(modData, itemUseLookup);
        if (switchedSkill) return switchedSkill;

        return modData.skill ? modData.skill : null;
    }

    /**
     * 【新增】匹配所有符合条件的 tagSwitch 分支
     * 基于宿主装备当前的结构标签（presentTags）进行匹配
     * @param modData 配件数据
     * @param presentTags 当前装备具备的结构标签字典
     * @return 所有匹配的tagCase数组，如果没有匹配返回空数组
     */
    public static function matchTagSwitchAll(modData:Object, presentTags:Object):Array {
        var matched:Array = [];

        if (!modData || !modData.stats || !modData.stats.tagSwitch) {
            return matched;
        }

        var tagCases:Array = modData.stats.tagSwitch.tagCases;
        if (!tagCases || tagCases.length == 0) {
            return matched;
        }

        // 收集 default 分支
        var defaults:Array = [];

        // 遍历所有tagCase分支，收集所有匹配的
        for (var i:Number = 0; i < tagCases.length; i++) {
            var tagCase:Object = tagCases[i];
            if (!tagCase) continue;

            // default 分支：仅在无命名分支命中时生效
            if (tagCase._isDefault) {
                defaults.push(tagCase);
                continue;
            }

            // 惰性构建 lookupDict
            var lookupDict:Object = tagCase.lookupDict;
            if (!lookupDict) {
                if (tagCase.name) {
                    lookupDict = buildDictFromList(tagCase.name);
                    tagCase.lookupDict = lookupDict;
                    if (_debugMode) {
                        trace("[ModRegistry] 惰性构建tagSwitch lookupDict: " + tagCase.name);
                    }
                } else {
                    defaults.push(tagCase);
                    tagCase._isDefault = true;
                    continue;
                }
            }

            // 只要 presentTags 中有一个 key 命中 lookupDict 就算该分支命中
            var hit:Boolean = false;
            for (var reqTag:String in lookupDict) {
                if (presentTags[reqTag]) {
                    hit = true;
                    if (_debugMode) {
                        trace("[ModRegistry] tagSwitch匹配分支: '" + tagCase.name + "' by tag '" + reqTag + "'");
                    }
                    break;
                }
            }

            if (hit) {
                matched.push(tagCase);
            }
        }

        // 若无命名分支命中，回退到 default 分支
        if (matched.length == 0 && defaults.length > 0) {
            if (_debugMode) {
                trace("[ModRegistry] tagSwitch: 无命名分支命中，应用 " + defaults.length + " 个 default 分支");
            }
            return defaults;
        }

        return matched;
    }

    /**
     * 匹配所有符合条件的 bulletSwitch 分支
     * 基于装备当前的子弹类型进行匹配
     * @param modData 配件数据
     * @param bulletType 装备当前的子弹类型字符串
     * @return 所有匹配的bulletCase数组，如果没有匹配返回空数组
     */
    public static function matchBulletSwitchAll(modData:Object, bulletType:String):Array {
        var matched:Array = [];

        if (!modData || !modData.stats || !modData.stats.bulletSwitch) {
            return matched;
        }

        var bulletCases:Array = modData.stats.bulletSwitch.bulletCases;
        if (!bulletCases || bulletCases.length == 0) {
            return matched;
        }

        if (!bulletType) {
            return matched;
        }

        // 收集 default 分支
        var defaults:Array = [];

        // 遍历所有bulletCase分支，收集所有匹配的
        for (var i:Number = 0; i < bulletCases.length; i++) {
            var bulletCase:Object = bulletCases[i];
            if (!bulletCase) continue;

            // default 分支：仅在无命名分支命中时生效
            if (bulletCase._isDefault) {
                defaults.push(bulletCase);
                continue;
            }

            // 惰性构建 lookupDict
            var lookupDict:Object = bulletCase.lookupDict;
            if (!lookupDict) {
                if (bulletCase.name) {
                    lookupDict = buildDictFromList(bulletCase.name);
                    bulletCase.lookupDict = lookupDict;
                    if (_debugMode) {
                        trace("[ModRegistry] 惰性构建bulletSwitch lookupDict: " + bulletCase.name);
                    }
                } else {
                    defaults.push(bulletCase);
                    bulletCase._isDefault = true;
                    continue;
                }
            }

            // 遍历 lookupDict 中的类型标识符，只要有一个匹配就命中
            var hit:Boolean = false;
            for (var typeKey:String in lookupDict) {
                if (TagManager.checkBulletTypeMatch(bulletType, typeKey)) {
                    hit = true;
                    if (_debugMode) {
                        trace("[ModRegistry] bulletSwitch匹配分支: '" + bulletCase.name + "' by type '" + typeKey + "'");
                    }
                    break;
                }
            }

            if (hit) {
                matched.push(bulletCase);
            }
        }

        // 若无命名分支命中，回退到 default 分支
        if (matched.length == 0 && defaults.length > 0) {
            if (_debugMode) {
                trace("[ModRegistry] bulletSwitch: 无命名分支命中，应用 " + defaults.length + " 个 default 分支");
            }
            return defaults;
        }

        return matched;
    }

    /**
     * 构建装备的use/weapontype查找表。
     *
     * 为保持旧配置兼容，每个值仍写入无前缀键；同时写入限定键：
     * - use:手枪：只匹配 use 字段
     * - weapontype:手枪：只匹配 weapontype 字段
     *
     * grantsUse 属于 use 类型池扩展，因此同时写入 use: 限定键。
     * @param itemUse 装备的use属性
     * @param itemWeaponType 装备的weapontype属性
     * @return 查找表对象
     */
    public static function buildItemUseLookup(itemUse:String, itemWeaponType:String, grantedUses:Object):Object {
        var lookup:Object = {};

        // 添加use
        if (itemUse) {
            var useList:Array = itemUse.split(",");
            for (var i:Number = 0; i < useList.length; i++) {
                var trimmedUse:String = StringUtils.trim(useList[i]);
                if (trimmedUse.length > 0) {
                    lookup[trimmedUse] = true;
                    lookup["use:" + trimmedUse] = true;
                }
            }
        }

        // 添加weapontype
        if (itemWeaponType) {
            var weaponList:Array = itemWeaponType.split(",");
            for (var j:Number = 0; j < weaponList.length; j++) {
                var trimmedWeapon:String = StringUtils.trim(weaponList[j]);
                if (trimmedWeapon.length > 0) {
                    if (!lookup[trimmedWeapon]) {
                        lookup[trimmedWeapon] = true;
                    }
                    lookup["weapontype:" + trimmedWeapon] = true;
                }
            }
        }

        // 添加grantsUse扩展的装备类型
        if (grantedUses) {
            for (var gu:String in grantedUses) {
                if (!lookup[gu]) {
                    lookup[gu] = true;
                }
                lookup["use:" + gu] = true;
            }
        }

        return lookup;
    }

    /**
     * 设置调试模式
     */
    public static function setDebugMode(value:Boolean):Void {
        _debugMode = value;
    }

    /**
     * 获取调试模式状态
     */
    public static function isDebugMode():Boolean {
        return _debugMode;
    }

    // ==================== installCondition 安装条件系统 ====================

    /**
     * 处理 installCondition 配置，归一化为标准条件组结构
     *
     * XML 示例:
     *   <installCondition scope="base" mode="all">
     *     <cond op="is" path="data.damagetype" value="魔法"/>
     *     <cond op="above" path="data.interval" value="200"/>
     *   </installCondition>
     *
     * 支持的运算符（避开 AS2 关键字 eq/ne/gt/lt/ge/le/not）:
     *   is, isNot, above, atLeast, below, atMost,
     *   oneOf, noneOf, contains, range, exists, missing
     *
     * @param condObj XMLParser 解析后的 installCondition 对象
     * @return 归一化条件组 {scope, mode, conditions:[...]}
     * @private
     */
    private static function processInstallCondition(condObj:Object):Object {
        if (!condObj) return null;

        var result:Object = {
            scope: condObj.scope || "base",
            mode: condObj.mode || "all",
            conditions: []
        };

        // 收集顶层 <cond> 节点（单个为对象，多个为数组）
        var rawConds:Array = normalizeToArray(condObj.cond);

        // 收集顶层 <group> 节点
        var rawGroups:Array = normalizeToArray(condObj.group);

        // 处理每个 <cond>
        for (var i:Number = 0; i < rawConds.length; i++) {
            var c:Object = rawConds[i];
            if (!c || !c.op) continue;

            var processed:Object = {
                type: "cond",
                op: c.op,
                path: c.path || ""
            };

            // 对 oneOf/noneOf 预构建字典以获得 O(1) 查找
            if (c.op == "oneOf" || c.op == "noneOf") {
                processed.value = c.value;
                processed.valueDict = buildDictFromList(String(c.value));
            } else if (c.op == "range") {
                processed.min = Number(c.min);
                processed.max = Number(c.max);
            } else if (c.op != "exists" && c.op != "missing") {
                processed.value = c.value;
            }

            result.conditions.push(processed);
        }

        // 处理嵌套 <group>
        for (var g:Number = 0; g < rawGroups.length; g++) {
            var grp:Object = rawGroups[g];
            if (!grp) continue;

            var subGroup:Object = processInstallCondition(grp);
            if (subGroup && subGroup.conditions.length > 0) {
                subGroup.type = "group";
                result.conditions.push(subGroup);
            }
        }

        if (_debugMode && result.conditions.length > 0) {
            trace("[ModRegistry] installCondition: scope=" + result.scope
                  + ", mode=" + result.mode
                  + ", conditions=" + result.conditions.length);
        }

        return (result.conditions.length > 0) ? result : null;
    }

    /**
     * 将单个对象或数组统一转为数组
     * XMLParser 对单个子节点返回对象，多个返回数组
     * @private
     */
    private static function normalizeToArray(val):Array {
        if (!val) return [];
        if (val instanceof Array) return val;
        return [val];
    }

    private static function parseRifleDamageIntent(name:String, spec:Object):Object {
        if (!spec || spec.contract !== "rifle-native-v1" || !hasOnlyFields(spec,
                {kind:true, target:true, contract:true, when:true})) return null;
        var physical:Boolean = name == "强化金属管";
        var target:String = name == "透镜" ? "精英" : (name == "突击型光学瞄具" ? "首领" : null);
        if (physical ? (spec.kind != "physical" || spec.target !== undefined)
                : (!target || spec.kind != "specialize" || spec.target != target)) return null;
        var when:Object = spec.when;
        if (when.mode != "all" || !hasOnlyFields(when, {mode:true, cond:true})) return null;
        var conditions:Array = normalizeToArray(when.cond);
        if (conditions.length != (physical ? 1 : 2)) return null;
        var category:Object = conditions[0];
        if (!hasOnlyFields(category, {op:true, path:true, value:true}) || category.op != "oneOf"
                || category.path != "weapontype" || category.value != "战斗步枪,狙击步枪") return null;
        if (!physical) {
            var crit:Object = conditions[1];
            if (!hasOnlyFields(crit, {op:true, path:true, value:true}) || crit.op != "is"
                    || crit.path != "data.criticalhit" || crit.value != "满血暴击") return null;
        }
        // 类别已由已审计配置准入。唯一剩余条件是瞄具读取原生满血暴击。
        return {damagetype:physical ? "物理" : "破击", magictype:target};
    }

    private static function hasOnlyFields(node:Object, fields:Object):Boolean {
        if (!node || node instanceof Array) return false;
        for (var k:String in node) if (fields[k] !== true) return false;
        return true;
    }

    /**
     * 从 skillSwitch 分支中取出战技对象。
     * 支持两种写法：
     *   <use name="手枪"><skillname>闪现</skillname>...</use>
     *   <use name="手枪"><skill>...</skill></use>
     * @private
     */
    private static function extractSkillFromSwitchCase(useCase:Object):Object {
        if (!useCase) return null;
        if (useCase.skill) return useCase.skill;
        if (useCase.skillname) {
            var skill:Object = {};
            for (var key:String in useCase) {
                if (key == "name" || key == "lookupDict" || key == "_isDefault") continue;
                skill[key] = useCase[key];
            }
            return skill;
        }
        return null;
    }

    /**
     * 按点路径从对象中取值
     * 例如 resolvePathValue(itemData, "data.magicdefence.电")
     * @param obj 目标对象
     * @param path 点分隔路径字符串
     * @return 路径指向的值，不存在返回 undefined
     */
    public static function resolvePathValue(obj:Object, path:String) {
        if (!obj || !path) return undefined;

        var parts:Array = path.split(".");
        var current = obj;

        for (var i:Number = 0; i < parts.length; i++) {
            if (current == undefined || current == null) return undefined;
            current = current[parts[i]];
        }

        return current;
    }

    /**
     * 求值单个条件
     * @param cond 条件对象 {op, path, value, valueDict?, min?, max?}
     * @param itemData 装备数据
     * @return 条件是否满足
     */
    public static function evaluateCondition(cond:Object, itemData:Object):Boolean {
        if (!cond || !cond.op) return false;

        var op:String = cond.op;

        // exists/missing 不需要取值
        if (op == "exists") {
            return resolvePathValue(itemData, cond.path) != undefined;
        }
        if (op == "missing") {
            return resolvePathValue(itemData, cond.path) == undefined;
        }

        var actual = resolvePathValue(itemData, cond.path);

        // 字段不存在：除 exists/missing 外一律判定为不满足
        if (actual == undefined) return false;

        switch (op) {
            case "is":
                // 统一转字符串比较，兼容数字和字符串
                return String(actual) == String(cond.value);

            case "isNot":
                return String(actual) != String(cond.value);

            case "above":
                return Number(actual) > Number(cond.value);

            case "atLeast":
                return Number(actual) >= Number(cond.value);

            case "below":
                return Number(actual) < Number(cond.value);

            case "atMost":
                return Number(actual) <= Number(cond.value);

            case "oneOf":
                return cond.valueDict[String(actual)] == true;

            case "noneOf":
                return cond.valueDict[String(actual)] != true;

            case "contains":
                return String(actual).indexOf(String(cond.value)) >= 0;

            case "range":
                var numActual:Number = Number(actual);
                return numActual >= cond.min && numActual <= cond.max;

            default:
                if (_debugMode) {
                    trace("[ModRegistry] 未知的 installCondition 运算符: " + op);
                }
                return false;
        }
    }

    /**
     * 求值条件组（支持嵌套 group）
     * @param condGroup 条件组对象 {mode, conditions:[...]}
     * @param itemData 装备数据
     * @return 条件组是否满足
     */
    public static function evaluateConditionGroup(condGroup:Object, itemData:Object):Boolean {
        if (!condGroup || !condGroup.conditions) return true;

        var conditions:Array = condGroup.conditions;
        var isAll:Boolean = (condGroup.mode != "any"); // 默认 "all"

        for (var i:Number = 0; i < conditions.length; i++) {
            var item:Object = conditions[i];
            var result:Boolean;

            if (item.type == "group") {
                // 递归求值子 group
                result = evaluateConditionGroup(item, itemData);
            } else {
                result = evaluateCondition(item, itemData);
            }

            if (isAll && !result) return false;   // AND: 遇到 false 立即返回
            if (!isAll && result) return true;     // OR: 遇到 true 立即返回
        }

        // AND: 全部通过返回 true；OR: 全部未通过返回 false
        return isAll;
    }

    // ==================== hitBehavior 声明式配置契约（#208） ====================

    public static function getHitBehaviorDiagnostics():Array {
        return _hitBehaviorDiagnostics;
    }

    public static function hasHitBehaviorDiagnostics():Boolean {
        return _hitBehaviorDiagnostics != null && _hitBehaviorDiagnostics.length > 0;
    }

    public static function isInvalidHitBehaviorMod(modName:String):Boolean {
        return Boolean(modName && _invalidHitBehaviorMods && _invalidHitBehaviorMods[modName]);
    }

    private static function evictInvalidModFromRegistry(modName:String, modRef:Object):Void {
        if (!modName) return;
        if (modRef) {
            _invalidHitBehaviorMods[modName] = modRef;
            if (modRef.displayname && _displayNameToModName[modRef.displayname] === modName) {
                delete _displayNameToModName[modRef.displayname];
            }
        }
        if (_modDict && _modDict[modName]) {
            delete _modDict[modName];
        }
        for (var i:Number = _modList.length - 1; i >= 0; i--) {
            if (_modList[i] === modName) {
                _modList.splice(i, 1);
            }
        }
        for (var useKey:String in _modUseLists) {
            var uList:Array = _modUseLists[useKey];
            if (!uList) continue;
            for (var j:Number = uList.length - 1; j >= 0; j--) {
                if (uList[j] === modName) {
                    uList.splice(j, 1);
                }
            }
        }
    }

    private static function getHitBehaviorAllowedKeys():Object {
        if (_hitBehaviorAllowedKeys) return _hitBehaviorAllowedKeys;
        _hitBehaviorAllowedKeys = {
            type: true,
            stackGroup: true,
            profileId: true,
            decayDelay: true,
            decayInterval: true,
            maxStacks: true,
            hitStacks: true,
            breakStacks: true,
            milestoneInterval: true,
            damagePerStack: true,
            crumblePerMilestone: true,
            executeAtMax: true,
            sameSourceOnly: true
        };
        return _hitBehaviorAllowedKeys;
    }

    private static function hasAnyHitBehaviorInCases(cases:Array):Boolean {
        if (!cases) return false;
        for (var i:Number = 0; i < cases.length; i++) {
            var c:Object = cases[i];
            if (!c) continue;
            if ((c.override && c.override.hitBehavior != undefined) ||
                (c.merge && c.merge.hitBehavior != undefined) ||
                (c.softOverride && c.softOverride.hitBehavior != undefined) ||
                (c.lockOverride && c.lockOverride.hitBehavior != undefined)) {
                return true;
            }
        }
        return false;
    }

    public static function validateAndRegisterModHitBehavior(mod:Object):Array {
        return validateModHitBehavior(mod, _hitBehaviorProfileIndex);
    }

    public static function validateModHitBehavior(mod:Object, profileIndex:Object):Array {
        if (!mod) return [];
        var st:Object = mod.stats;
        var hasHb:Boolean = false;
        var uCases:Array = [];
        var bCases:Array = [];
        var tCases:Array = [];
        var blCases:Array = [];

        if (st) {
            if ((st.override && st.override.hitBehavior != undefined) ||
                (st.merge && st.merge.hitBehavior != undefined) ||
                (st.softOverride && st.softOverride.hitBehavior != undefined) ||
                (st.lockOverride && st.lockOverride.hitBehavior != undefined)) {
                hasHb = true;
            }
            if (st.useSwitch) {
                uCases = st.useSwitch.useCases ? st.useSwitch.useCases : normalizeToArray(st.useSwitch.use);
                if (hasAnyHitBehaviorInCases(uCases)) hasHb = true;
            }
            if (st.baseSwitch) {
                bCases = st.baseSwitch.valueCases ? st.baseSwitch.valueCases : normalizeToArray(st.baseSwitch.value);
                if (hasAnyHitBehaviorInCases(bCases)) hasHb = true;
            }
            if (st.tagSwitch) {
                tCases = st.tagSwitch.tagCases ? st.tagSwitch.tagCases : normalizeToArray(st.tagSwitch.tag);
                if (hasAnyHitBehaviorInCases(tCases)) hasHb = true;
            }
            if (st.bulletSwitch) {
                blCases = st.bulletSwitch.bulletCases ? st.bulletSwitch.bulletCases : normalizeToArray(st.bulletSwitch.bullet);
                if (hasAnyHitBehaviorInCases(blCases)) hasHb = true;
            }
        }

        mod._hasHitBehavior = hasHb;
        mod._hitBehaviorErrors = [];
        mod._hitBehaviorInvalid = false;

        if (!hasHb) return [];

        var errors:Array = [];
        var modLabel:String = mod.name ? String(mod.name) : "<unnamed>";
        var idx:Object = profileIndex ? profileIndex : _hitBehaviorProfileIndex;

        // 1. 禁止在非 override 运算符或非 useSwitch 分支中声明 hitBehavior
        if (st.merge && st.merge.hitBehavior != undefined) {
            errors.push({code: "HB_OPERATOR_CONFLICT", modName: modLabel, location: modLabel + ".stats.merge.hitBehavior", detail: "hitBehavior must use override, not merge"});
        }
        if (st.softOverride && st.softOverride.hitBehavior != undefined) {
            errors.push({code: "HB_OPERATOR_CONFLICT", modName: modLabel, location: modLabel + ".stats.softOverride.hitBehavior", detail: "hitBehavior cannot use softOverride"});
        }
        if (st.lockOverride && st.lockOverride.hitBehavior != undefined) {
            errors.push({code: "HB_OPERATOR_CONFLICT", modName: modLabel, location: modLabel + ".stats.lockOverride.hitBehavior", detail: "hitBehavior cannot use lockOverride"});
        }
        if (hasAnyHitBehaviorInCases(bCases)) {
            errors.push({code: "HB_OPERATOR_CONFLICT", modName: modLabel, location: modLabel + ".stats.baseSwitch", detail: "hitBehavior is not allowed in baseSwitch"});
        }
        if (hasAnyHitBehaviorInCases(tCases)) {
            errors.push({code: "HB_OPERATOR_CONFLICT", modName: modLabel, location: modLabel + ".stats.tagSwitch", detail: "hitBehavior is not allowed in tagSwitch"});
        }
        if (hasAnyHitBehaviorInCases(blCases)) {
            errors.push({code: "HB_OPERATOR_CONFLICT", modName: modLabel, location: modLabel + ".stats.bulletSwitch", detail: "hitBehavior is not allowed in bulletSwitch"});
        }

        var hasBranchOverrideHb:Boolean = false;
        for (var i:Number = 0; i < uCases.length; i++) {
            var uc:Object = uCases[i];
            if (!uc) continue;
            var branchLabel:String = modLabel + ".useSwitch[" + (uc.name ? uc.name : "default") + "]";
            if (uc.merge && uc.merge.hitBehavior != undefined) {
                errors.push({code: "HB_OPERATOR_CONFLICT", modName: modLabel, location: branchLabel + ".merge.hitBehavior", detail: "useSwitch hitBehavior must use override, not merge"});
            }
            if (uc.softOverride && uc.softOverride.hitBehavior != undefined) {
                errors.push({code: "HB_OPERATOR_CONFLICT", modName: modLabel, location: branchLabel + ".softOverride.hitBehavior", detail: "useSwitch hitBehavior cannot use softOverride"});
            }
            if (uc.lockOverride && uc.lockOverride.hitBehavior != undefined) {
                errors.push({code: "HB_OPERATOR_CONFLICT", modName: modLabel, location: branchLabel + ".lockOverride.hitBehavior", detail: "useSwitch hitBehavior cannot use lockOverride"});
            }
            if (uc.override && uc.override.hitBehavior != undefined) {
                hasBranchOverrideHb = true;
            }
        }

        // 2. 校验根级 stats.override.hitBehavior
        var rootHb:Object = (st.override && st.override.hitBehavior != undefined) ? st.override.hitBehavior : null;
        if (rootHb == null && hasBranchOverrideHb) {
            errors.push({code: "HB_MISSING_FIELD", modName: modLabel, location: modLabel + ".stats.override.hitBehavior", detail: "root stats.override.hitBehavior is required when useSwitch defines override.hitBehavior"});
        } else if (rootHb != null) {
            var rootSchemaErrors:Array = validateHitBehaviorSchema(rootHb, modLabel + ".stats.override.hitBehavior", modLabel);
            if (rootSchemaErrors.length > 0) {
                for (var rse:Number = 0; rse < rootSchemaErrors.length; rse++) {
                    errors.push(rootSchemaErrors[rse]);
                }
            } else {
                var rootIdErr:Object = registerHitBehaviorIdentity(idx, mod, rootHb, modLabel + ".stats.override.hitBehavior");
                if (rootIdErr != null) errors.push(rootIdErr);
            }
        }

        // 3. 校验 useSwitch 各分支的 override.hitBehavior
        for (var j:Number = 0; j < uCases.length; j++) {
            var uCase:Object = uCases[j];
            if (!uCase || !uCase.override || uCase.override.hitBehavior == undefined) continue;
            var uLoc:String = modLabel + ".useSwitch[" + (uCase.name ? uCase.name : "default") + "].override.hitBehavior";
            var branchSchemaErrors:Array = validateHitBehaviorSchema(uCase.override.hitBehavior, uLoc, modLabel);
            if (branchSchemaErrors.length > 0) {
                for (var bse:Number = 0; bse < branchSchemaErrors.length; bse++) {
                    errors.push(branchSchemaErrors[bse]);
                }
            } else {
                var branchIdErr:Object = registerHitBehaviorIdentity(idx, mod, uCase.override.hitBehavior, uLoc);
                if (branchIdErr != null) errors.push(branchIdErr);
            }
        }

        if (errors.length > 0) {
            mod._hitBehaviorInvalid = true;
            mod._hitBehaviorErrors = errors;
            for (var eIdx:Number = 0; eIdx < errors.length; eIdx++) {
                _hitBehaviorDiagnostics.push(errors[eIdx]);
            }
        }
        return errors;
    }

    private static function validateGrayGooEtchSchema(profile:Object, location:String, owner:String):Array {
        var errors:Array = [];
        var etchAllowed:Object = {
            type: true,
            stackGroup: true,
            profileId: true,
            delayFrames: true,
            detonationCrumble: true
        };
        for (var k:String in profile) {
            if (ObjectUtil.isInternalKey(k)) continue;
            if (!etchAllowed[k]) {
                errors.push({code: "HB_UNKNOWN_FIELD", modName: owner, location: location + "." + k, detail: "unknown field: " + k});
            }
        }
        var etchRequired:Array = ["type", "stackGroup", "profileId", "delayFrames", "detonationCrumble"];
        for (var r:Number = 0; r < etchRequired.length; r++) {
            var reqKey:String = etchRequired[r];
            if (profile[reqKey] == undefined || profile[reqKey] == null || profile[reqKey] === "") {
                errors.push({code: "HB_MISSING_FIELD", modName: owner, location: location + "." + reqKey, detail: "missing field: " + reqKey});
            }
        }
        if (errors.length > 0) return errors;

        if (typeof profile.stackGroup != "string") {
            errors.push({code: "HB_TYPE_MISMATCH", modName: owner, location: location + ".stackGroup", detail: "stackGroup must be String"});
        } else {
            var sgTrim:String = StringUtils.trim(profile.stackGroup);
            if (sgTrim.length == 0 || sgTrim.indexOf("|") >= 0) {
                errors.push({code: "HB_OUT_OF_RANGE", modName: owner, location: location + ".stackGroup", detail: "stackGroup must be non-empty and cannot contain '|'"});
            }
        }

        if (typeof profile.profileId != "string") {
            errors.push({code: "HB_TYPE_MISMATCH", modName: owner, location: location + ".profileId", detail: "profileId must be String"});
        } else {
            var pidTrim:String = StringUtils.trim(profile.profileId);
            if (pidTrim.length == 0 || pidTrim.indexOf("|") >= 0) {
                errors.push({code: "HB_OUT_OF_RANGE", modName: owner, location: location + ".profileId", detail: "profileId must be non-empty and cannot contain '|'"});
            }
        }

        var dfVal = profile.delayFrames;
        if (typeof dfVal != "number" || isNaN(dfVal) || !isFinite(dfVal)) {
            errors.push({code: "HB_INVALID_NUMBER", modName: owner, location: location + ".delayFrames", detail: "delayFrames must be finite Number"});
        } else if (Math.floor(dfVal) != dfVal) {
            errors.push({code: "HB_TYPE_MISMATCH", modName: owner, location: location + ".delayFrames", detail: "delayFrames must be integer"});
        } else if (dfVal < 1 || dfVal > 600) {
            errors.push({code: "HB_OUT_OF_RANGE", modName: owner, location: location + ".delayFrames", detail: "delayFrames must be in [1, 600]"});
        }

        var dcVal = profile.detonationCrumble;
        if (typeof dcVal != "number" || isNaN(dcVal) || !isFinite(dcVal)) {
            errors.push({code: "HB_INVALID_NUMBER", modName: owner, location: location + ".detonationCrumble", detail: "detonationCrumble must be finite Number"});
        } else if (dcVal < 0 || dcVal > 100) {
            errors.push({code: "HB_OUT_OF_RANGE", modName: owner, location: location + ".detonationCrumble", detail: "detonationCrumble must be in [0, 100]"});
        }

        return errors;
    }

    private static function validateShieldBreakerSchema(profile:Object, location:String, owner:String):Array {
        var errors:Array = [];
        var sbAllowed:Object = {
            type: true,
            stackGroup: true,
            profileId: true,
            flatDrain: true,
            powerRatio: true,
            maxCapRatio: true,
            maxCapRatioCap: true,
            cooldownFrames: true
        };
        for (var k:String in profile) {
            if (ObjectUtil.isInternalKey(k)) continue;
            if (!sbAllowed[k]) {
                errors.push({code: "HB_UNKNOWN_FIELD", modName: owner, location: location + "." + k, detail: "unknown field: " + k});
            }
        }
        var sbRequired:Array = [
            "type", "stackGroup", "profileId",
            "flatDrain", "powerRatio", "maxCapRatio", "maxCapRatioCap", "cooldownFrames"
        ];
        for (var r:Number = 0; r < sbRequired.length; r++) {
            var reqKey:String = sbRequired[r];
            if (profile[reqKey] == undefined || profile[reqKey] == null || profile[reqKey] === "") {
                errors.push({code: "HB_MISSING_FIELD", modName: owner, location: location + "." + reqKey, detail: "missing field: " + reqKey});
            }
        }
        if (errors.length > 0) return errors;

        if (typeof profile.stackGroup != "string") {
            errors.push({code: "HB_TYPE_MISMATCH", modName: owner, location: location + ".stackGroup", detail: "stackGroup must be String"});
        } else {
            var sgTrim:String = StringUtils.trim(profile.stackGroup);
            if (sgTrim.length == 0 || sgTrim.indexOf("|") >= 0) {
                errors.push({code: "HB_OUT_OF_RANGE", modName: owner, location: location + ".stackGroup", detail: "stackGroup must be non-empty and cannot contain '|'"});
            }
        }

        if (typeof profile.profileId != "string") {
            errors.push({code: "HB_TYPE_MISMATCH", modName: owner, location: location + ".profileId", detail: "profileId must be String"});
        } else {
            var pidTrim:String = StringUtils.trim(profile.profileId);
            if (pidTrim.length == 0 || pidTrim.indexOf("|") >= 0) {
                errors.push({code: "HB_OUT_OF_RANGE", modName: owner, location: location + ".profileId", detail: "profileId must be non-empty and cannot contain '|'"});
            }
        }

        var numKeys:Array = ["flatDrain", "powerRatio", "maxCapRatio", "maxCapRatioCap", "cooldownFrames"];
        for (var nk:Number = 0; nk < numKeys.length; nk++) {
            var nKey:String = numKeys[nk];
            var nVal = profile[nKey];
            if (typeof nVal != "number" || isNaN(nVal) || !isFinite(nVal)) {
                errors.push({code: "HB_INVALID_NUMBER", modName: owner, location: location + "." + nKey, detail: nKey + " must be finite Number"});
            }
        }
        if (errors.length > 0) return errors;

        var flatDrain:Number = Number(profile.flatDrain);
        var powerRatio:Number = Number(profile.powerRatio);
        var maxCapRatio:Number = Number(profile.maxCapRatio);
        var maxCapRatioCap:Number = Number(profile.maxCapRatioCap);
        var cooldownFrames:Number = Number(profile.cooldownFrames);

        if (flatDrain < 0 || flatDrain > 5000) {
            errors.push({code: "HB_OUT_OF_RANGE", modName: owner, location: location + ".flatDrain", detail: "flatDrain must be in [0, 5000]"});
        }
        if (powerRatio < 0 || powerRatio > 5) {
            errors.push({code: "HB_OUT_OF_RANGE", modName: owner, location: location + ".powerRatio", detail: "powerRatio must be in [0, 5]"});
        }
        if (maxCapRatio < 0 || maxCapRatio > 0.5) {
            errors.push({code: "HB_OUT_OF_RANGE", modName: owner, location: location + ".maxCapRatio", detail: "maxCapRatio must be in [0, 0.5]"});
        }
        if (maxCapRatioCap < 0 || maxCapRatioCap > 0.5 || maxCapRatioCap < maxCapRatio) {
            errors.push({code: "HB_OUT_OF_RANGE", modName: owner, location: location + ".maxCapRatioCap", detail: "maxCapRatioCap must be in [maxCapRatio, 0.5]"});
        }
        if (Math.floor(cooldownFrames) != cooldownFrames) {
            errors.push({code: "HB_TYPE_MISMATCH", modName: owner, location: location + ".cooldownFrames", detail: "cooldownFrames must be integer"});
        } else if (cooldownFrames < 1 || cooldownFrames > 300) {
            errors.push({code: "HB_OUT_OF_RANGE", modName: owner, location: location + ".cooldownFrames", detail: "cooldownFrames must be in [1, 300]"});
        }

        return errors;
    }

    public static function validateHitBehaviorSchema(profile:Object, location:String, modName:String):Array {
        var errors:Array = [];
        var owner:String = modName ? modName : "";
        if (!profile || typeof profile != "object") {
            errors.push({code: "HB_TYPE_MISMATCH", modName: owner, location: location, detail: "hitBehavior must be an Object"});
            return errors;
        }
        if (profile.type === "grayGooEtch") {
            return validateGrayGooEtchSchema(profile, location, owner);
        }
        if (profile.type === "shieldBreaker") {
            return validateShieldBreakerSchema(profile, location, owner);
        }

        var allowed:Object = getHitBehaviorAllowedKeys();
        for (var k:String in profile) {
            if (ObjectUtil.isInternalKey(k)) continue;
            if (!allowed[k]) {
                errors.push({code: "HB_UNKNOWN_FIELD", modName: owner, location: location + "." + k, detail: "unknown field: " + k});
            }
        }

        var requiredKeys:Array = [
            "type", "stackGroup", "profileId",
            "decayDelay", "decayInterval", "maxStacks",
            "hitStacks", "breakStacks", "milestoneInterval",
            "damagePerStack", "crumblePerMilestone", "executeAtMax",
            "sameSourceOnly"
        ];
        for (var r:Number = 0; r < requiredKeys.length; r++) {
            var reqKey:String = requiredKeys[r];
            if (profile[reqKey] == undefined || profile[reqKey] == null || profile[reqKey] === "") {
                errors.push({code: "HB_MISSING_FIELD", modName: owner, location: location + "." + reqKey, detail: "missing field: " + reqKey});
            }
        }
        if (errors.length > 0) return errors;

        if (typeof profile.type != "string") {
            errors.push({code: "HB_TYPE_MISMATCH", modName: owner, location: location + ".type", detail: "type must be String"});
        } else if (profile.type != "grayGooPrimer" && profile.type != "toughnessVulnerabilityPrimer") {
            errors.push({code: "HB_UNSUPPORTED_BEHAVIOR_TYPE", modName: owner, location: location + ".type", detail: "unsupported hitBehavior.type: " + profile.type});
        }

        if (typeof profile.stackGroup != "string") {
            errors.push({code: "HB_TYPE_MISMATCH", modName: owner, location: location + ".stackGroup", detail: "stackGroup must be String"});
        } else {
            var sgTrim:String = StringUtils.trim(profile.stackGroup);
            if (sgTrim.length == 0 || sgTrim.indexOf("|") >= 0) {
                errors.push({code: "HB_OUT_OF_RANGE", modName: owner, location: location + ".stackGroup", detail: "stackGroup must be non-empty and cannot contain '|'"});
            }
        }

        if (typeof profile.profileId != "string") {
            errors.push({code: "HB_TYPE_MISMATCH", modName: owner, location: location + ".profileId", detail: "profileId must be String"});
        } else {
            var pidTrim:String = StringUtils.trim(profile.profileId);
            if (pidTrim.length == 0 || pidTrim.indexOf("|") >= 0) {
                errors.push({code: "HB_OUT_OF_RANGE", modName: owner, location: location + ".profileId", detail: "profileId must be non-empty and cannot contain '|'"});
            }
        }

        if (typeof profile.sameSourceOnly != "boolean") {
            errors.push({code: "HB_TYPE_MISMATCH", modName: owner, location: location + ".sameSourceOnly", detail: "sameSourceOnly must be Boolean"});
        }

        var intKeys:Array = ["decayDelay", "decayInterval", "maxStacks", "hitStacks", "breakStacks", "milestoneInterval"];
        for (var ik:Number = 0; ik < intKeys.length; ik++) {
            var iName:String = intKeys[ik];
            var iVal = profile[iName];
            if (typeof iVal != "number" || isNaN(iVal) || !isFinite(iVal)) {
                errors.push({code: "HB_INVALID_NUMBER", modName: owner, location: location + "." + iName, detail: iName + " must be finite Number"});
            } else if (Math.floor(iVal) != iVal) {
                errors.push({code: "HB_TYPE_MISMATCH", modName: owner, location: location + "." + iName, detail: iName + " must be integer"});
            }
        }

        var floatKeys:Array = ["damagePerStack", "crumblePerMilestone", "executeAtMax"];
        for (var fk:Number = 0; fk < floatKeys.length; fk++) {
            var fName:String = floatKeys[fk];
            var fVal = profile[fName];
            if (typeof fVal != "number" || isNaN(fVal) || !isFinite(fVal)) {
                errors.push({code: "HB_INVALID_NUMBER", modName: owner, location: location + "." + fName, detail: fName + " must be finite Number"});
            }
        }
        if (errors.length > 0) return errors;

        var maxStacks:Number = Number(profile.maxStacks);
        var milestoneInterval:Number = Number(profile.milestoneInterval);
        var decayDelay:Number = Number(profile.decayDelay);
        var decayInterval:Number = Number(profile.decayInterval);
        var hitStacks:Number = Number(profile.hitStacks);
        var breakStacks:Number = Number(profile.breakStacks);
        var damagePerStack:Number = Number(profile.damagePerStack);
        var crumblePerMilestone:Number = Number(profile.crumblePerMilestone);
        var executeAtMax:Number = Number(profile.executeAtMax);

        if (decayDelay < 1) {
            errors.push({code: "HB_OUT_OF_RANGE", modName: owner, location: location + ".decayDelay", detail: "decayDelay must be >= 1"});
        }
        if (decayInterval < 1) {
            errors.push({code: "HB_OUT_OF_RANGE", modName: owner, location: location + ".decayInterval", detail: "decayInterval must be >= 1"});
        }
        if (maxStacks < 1 || maxStacks > 18) {
            errors.push({code: "HB_OUT_OF_RANGE", modName: owner, location: location + ".maxStacks", detail: "maxStacks must be in [1, 18]"});
        }
        if (milestoneInterval < 1 || milestoneInterval > maxStacks || (maxStacks % milestoneInterval) != 0 || (maxStacks / milestoneInterval) < 1 || (maxStacks / milestoneInterval) > 3) {
            errors.push({code: "HB_OUT_OF_RANGE", modName: owner, location: location + ".milestoneInterval", detail: "milestoneInterval must divide maxStacks and yield 1..3 milestones"});
        }
        if (hitStacks < 1 || hitStacks >= milestoneInterval || hitStacks > maxStacks) {
            errors.push({code: "HB_OUT_OF_RANGE", modName: owner, location: location + ".hitStacks", detail: "hitStacks must be in [1, milestoneInterval - 1]"});
        }
        if (breakStacks < 1 || breakStacks > maxStacks) {
            errors.push({code: "HB_OUT_OF_RANGE", modName: owner, location: location + ".breakStacks", detail: "breakStacks must be in [1, maxStacks]"});
        }
        if (damagePerStack < 0 || damagePerStack > 1) {
            errors.push({code: "HB_OUT_OF_RANGE", modName: owner, location: location + ".damagePerStack", detail: "damagePerStack must be in [0, 1]"});
        }
        if (crumblePerMilestone < 0 || crumblePerMilestone > 100) {
            errors.push({code: "HB_OUT_OF_RANGE", modName: owner, location: location + ".crumblePerMilestone", detail: "crumblePerMilestone must be in [0, 100]"});
        }
        if (executeAtMax < 0 || executeAtMax > 100) {
            errors.push({code: "HB_OUT_OF_RANGE", modName: owner, location: location + ".executeAtMax", detail: "executeAtMax must be in [0, 100]"});
        }

        return errors;
    }

    private static function buildHitBehaviorCanonicalShape(profile:Object):Object {
        if (String(profile.type) == "grayGooEtch") {
            return {
                type: "grayGooEtch",
                delayFrames: Number(profile.delayFrames),
                detonationCrumble: Number(profile.detonationCrumble)
            };
        }
        if (String(profile.type) == "shieldBreaker") {
            return {
                type: "shieldBreaker",
                flatDrain: Number(profile.flatDrain),
                powerRatio: Number(profile.powerRatio),
                maxCapRatio: Number(profile.maxCapRatio),
                maxCapRatioCap: Number(profile.maxCapRatioCap),
                cooldownFrames: Number(profile.cooldownFrames)
            };
        }
        return {
            type: String(profile.type),
            maxStacks: Number(profile.maxStacks),
            milestoneInterval: Number(profile.milestoneInterval),
            damagePerStack: Number(profile.damagePerStack),
            sameSourceOnly: Boolean(profile.sameSourceOnly),
            decayDelay: Number(profile.decayDelay),
            decayInterval: Number(profile.decayInterval),
            hitStacks: Number(profile.hitStacks),
            breakStacks: Number(profile.breakStacks),
            crumblePerMilestone: Number(profile.crumblePerMilestone),
            executeAtMax: Number(profile.executeAtMax)
        };
    }

    private static function isSameHitBehaviorShape(a:Object, b:Object):Boolean {
        if (!a || !b) return false;
        if (a.type !== b.type) return false;
        if (a.type === "grayGooEtch") {
            return a.delayFrames === b.delayFrames &&
                   a.detonationCrumble === b.detonationCrumble;
        }
        if (a.type === "shieldBreaker") {
            return a.flatDrain === b.flatDrain &&
                   a.powerRatio === b.powerRatio &&
                   a.maxCapRatio === b.maxCapRatio &&
                   a.maxCapRatioCap === b.maxCapRatioCap &&
                   a.cooldownFrames === b.cooldownFrames;
        }
        return a.maxStacks === b.maxStacks &&
               a.milestoneInterval === b.milestoneInterval &&
               a.damagePerStack === b.damagePerStack &&
               a.sameSourceOnly === b.sameSourceOnly &&
               a.decayDelay === b.decayDelay &&
               a.decayInterval === b.decayInterval &&
               a.hitStacks === b.hitStacks &&
               a.breakStacks === b.breakStacks &&
               a.crumblePerMilestone === b.crumblePerMilestone &&
               a.executeAtMax === b.executeAtMax;
    }

    private static function registerHitBehaviorIdentity(profileIndex:Object, mod:Object, profile:Object, location:String):Object {
        var key:String = StringUtils.trim(String(profile.stackGroup)) + "|" + StringUtils.trim(String(profile.profileId));
        var shape:Object = buildHitBehaviorCanonicalShape(profile);
        var existing:Object = profileIndex[key];
        if (!existing) {
            profileIndex[key] = {
                shape: shape,
                location: location,
                ownerMod: mod ? mod.name : "",
                ownerModRef: mod
            };
            return null;
        }
        if (!isSameHitBehaviorShape(existing.shape, shape)) {
            var conflictErr:Object = {
                code: "HB_IDENTITY_SHAPE_CONFLICT",
                modName: mod ? String(mod.name) : "",
                location: location,
                identityKey: key,
                detail: "identity (" + key + ") conflicts with " + existing.location
            };
            if (existing.ownerModRef && existing.ownerModRef != mod) {
                existing.ownerModRef._hitBehaviorInvalid = true;
                if (!existing.ownerModRef._hitBehaviorErrors) existing.ownerModRef._hitBehaviorErrors = [];
                existing.ownerModRef._hitBehaviorErrors.push(conflictErr);
                if (profileIndex === _hitBehaviorProfileIndex && existing.ownerMod) {
                    evictInvalidModFromRegistry(String(existing.ownerMod), existing.ownerModRef);
                }
            }
            return conflictErr;
        }
        return null;
    }

    /**
     * 校验目标装备与配件组合下的 hitBehavior 提供者唯一性及分支命中唯一性（#208）。
     */
    public static function validateHitBehaviorProvision(mods:Array, hasNativeProvider:Boolean, modRegistry:Object, useLookup:Object):Object {
        var diagnostics:Array = [];
        var providerCount:Number = hasNativeProvider ? 1 : 0;
        var dict:Object = modRegistry ? modRegistry : _modDict;

        if (!mods || mods.length == 0) {
            return {valid: true, diagnostics: diagnostics, hasNativeProvider: hasNativeProvider, providerCount: providerCount};
        }

        for (var i:Number = 0; i < mods.length; i++) {
            var modName:String = mods[i];
            var modInfo:Object = dict ? dict[modName] : null;
            if (!modInfo) {
                // 冷启动与重新加载执行同一规则；未知定义不能被当成普通插件跳过。
                diagnostics.push({code:"MOD_INSTALLED_DEFINITION_UNAVAILABLE",
                    modName:modName, detail:"installed mod definition is unavailable; restore definitions and reload"});
                continue;
            }

            // 定义只在加载期规范化；查询不登记全局 identity。
            if (typeof modInfo._hasHitBehavior != "boolean") {
                diagnostics.push({code:"HB_MOD_NOT_NORMALIZED", modName:modName, detail:"mod definition was not loaded"});
                continue;
            }
            if (!modInfo._hasHitBehavior) continue;

            providerCount++;
            if (modInfo._hitBehaviorInvalid === true) {
                var firstCode:String = (modInfo._hitBehaviorErrors && modInfo._hitBehaviorErrors.length > 0)
                    ? modInfo._hitBehaviorErrors[0].code
                    : "HB_INSTALLED_PROVIDER_UNAVAILABLE";
                diagnostics.push({
                    code: firstCode,
                    modName: modName,
                    detail: "mod hitBehavior failed schema/identity/operator validation"
                });
            }

            if (providerCount > 1) {
                diagnostics.push({
                    code: "HB_MULTIPLE_PROVIDERS",
                    modName: modName,
                    detail: "multiple hitBehavior providers are not allowed on the same item"
                });
            }

            var matchedCases:Array = matchUseSwitchAll(modInfo, useLookup || {});
            var matchedHbCount:Number = 0;
            for (var mc:Number = 0; mc < matchedCases.length; mc++) {
                var uc:Object = matchedCases[mc];
                if (!uc) continue;
                if ((uc.override && uc.override.hitBehavior != undefined) ||
                    (uc.merge && uc.merge.hitBehavior != undefined)) {
                    matchedHbCount++;
                }
            }
            if (matchedHbCount > 1) {
                diagnostics.push({
                    code: "HB_MULTIPLE_MATCHED_PROFILES",
                    modName: modName,
                    detail: "multiple matched useSwitch branches provide hitBehavior (" + matchedHbCount + ")"
                });
            }
        }

        return {
            valid: (diagnostics.length == 0),
            diagnostics: diagnostics,
            hasNativeProvider: hasNativeProvider,
            providerCount: providerCount
        };
    }
}
