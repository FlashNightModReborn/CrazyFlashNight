import org.flashNight.arki.item.BaseItem;
import org.flashNight.arki.item.ItemUtil;
import org.flashNight.arki.item.equipment.EquipmentConfigManager;

/**
 * TierSystem - 进阶系统管理器
 *
 * 管理装备的进阶功能，包括：
 * - 进阶材料可用性检查
 * - 进阶数据应用
 * - 进阶材料查询
 *
 * @author 重构自 EquipmentUtil
 */
class org.flashNight.arki.item.equipment.TierSystem {

    // 调试模式
    private static var _debugMode:Boolean = false;

    /**
     * 获取进阶物品名称
     * @param tier 进阶名称
     * @return 进阶材料名称
     */
    public static function getTierItem(tier:String):String {
        var tierKey:String = EquipmentConfigManager.getTierKey(tier);
        return tierKey ? EquipmentConfigManager.getTierMaterial(tierKey) : null;
    }

    /**
     * 查找所有可用的进阶材料
     * @param item 装备物品对象
     * @return 可用的进阶材料名称数组
     */
    public static function getAvailableTierMaterials(item:BaseItem):Array {
        var rawItemData:Object = ItemUtil.getRawItemData(item.name);
        var list:Array = [];
        var tierDataList:Array = EquipmentConfigManager.getTierDataList();

        // 检查装备自身支持的进阶
        for (var i:Number = 0; i < tierDataList.length; i++) {
            var tierKey:String = tierDataList[i];
            if (rawItemData[tierKey]) {
                var material:String = EquipmentConfigManager.getTierMaterial(tierKey);
                if (material) {
                    list.push(material);
                }
            }
        }

        // 如果没有特定进阶，检查是否为低级防具（可使用默认进阶）
        if (list.length === 0) {
            if (isDefaultTierEligible(rawItemData)) {
                // 添加默认的三个进阶
                var data2Mat:String = EquipmentConfigManager.getTierMaterial("data_2");
                var data3Mat:String = EquipmentConfigManager.getTierMaterial("data_3");
                var data4Mat:String = EquipmentConfigManager.getTierMaterial("data_4");

                if (data2Mat) list.push(data2Mat);
                if (data3Mat) list.push(data3Mat);
                if (data4Mat) list.push(data4Mat);
            }
        }

        if (_debugMode) {
            trace("[TierSystem] 装备 '" + item.name + "' 可用进阶材料: " + list.join(", "));
        }

        return list;
    }

    /**
     * 检查进阶材料是否可用
     * @param item 装备物品对象
     * @param matName 进阶材料名称
     * @return true如果可以使用，false否则
     */
    public static function isTierMaterialAvailable(item:BaseItem, matName:String):Boolean {
        var tierKey:String = EquipmentConfigManager.getTierKeyByMaterial(matName);
        if (!tierKey) {
            if (_debugMode) {
                trace("[TierSystem] 材料 '" + matName + "' 没有对应的进阶键");
            }
            return false;
        }
        var rawItemData:Object = ItemUtil.getRawItemData(item.name);
        return isTierAvailableForRawData(rawItemData, tierKey);
    }

    /**
     * 共用判定：给定 rawItemData + tierKey，判定该装备是否支持该 tier。
     * 由 isTierMaterialAvailable（runtime 入口，BaseItem）和 getAllTierOptionsByName
     * （schema 入口，纯名字）共同复用，避免规则改动后需要同步两处。
     *
     * 规则：
     *   - rawItemData 有对应 data_X 字段 → 支持
     *   - 否则 isDefaultTierEligible（防具+非颈部+level<10）& tierKey ∈ {2/3/4} → 支持
     *   - 其余不支持
     *
     * @private
     */
    private static function isTierAvailableForRawData(rawItemData:Object, tierKey:String):Boolean {
        if (!rawItemData || !tierKey) return false;
        if (rawItemData[tierKey]) return true;
        if (isDefaultTierEligible(rawItemData) &&
            (tierKey === "data_2" || tierKey === "data_3" || tierKey === "data_4")) {
            return true;
        }
        return false;
    }

    /**
     * 应用进阶数据到装备
     *
     * 【双模式支持】
     *   - 纯函数模式：传入 config 参数，完全按 config 工作，不回退全局配置
     *   - 兼容模式：传入 null，使用 EquipmentConfigManager 全局配置
     *
     * 【重要】纯函数模式下，config 必须包含：
     *   - tierNameToKeyDict: 进阶名称到键的映射（如 {二阶: "data_2"}）
     *   - defaultTierDataDict: 默认进阶数据字典
     *   若 config 缺失这些映射，将直接返回不应用进阶，不会 fallback 到全局。
     *
     * 【用法建议】
     *   - 测试/预览：传入完整配置 EquipmentConfigManager.getFullConfig()
     *   - 线上流程：传 null 使用全局配置
     *
     * @param itemData 装备数据（会被修改）
     * @param tier 进阶名称
     * @param config 配置对象或 null（null 时使用全局配置）
     */
    public static function applyTierData(itemData:Object, tier:String, config:Object):Void {
        if (!tier) return;

        // 根据 config 是否提供决定配置来源
        var tierNameToKeyDict:Object;
        var defaultTierDataDict:Object;

        if (config != null) {
            // 纯函数模式：仅使用传入的配置，不回退全局
            tierNameToKeyDict = config.tierNameToKeyDict;
            defaultTierDataDict = config.defaultTierDataDict;
        } else {
            // 兼容模式：使用全局配置
            tierNameToKeyDict = EquipmentConfigManager.getTierNameToKeyDict();
            defaultTierDataDict = EquipmentConfigManager.getDefaultTierDataDict();
        }

        // 获取进阶键（若 config 缺失映射，将直接返回；不会 fallback 到全局）
        var tierKey:String = tierNameToKeyDict ? tierNameToKeyDict[tier] : null;
        if (!tierKey) {
            if (_debugMode) {
                trace("[TierSystem] 进阶 '" + tier + "' 没有对应的键");
            }
            return;
        }

        // 获取进阶数据：优先使用装备自身的进阶数据
        var tierData:Object = itemData[tierKey];
        if (!tierData) {
            // 使用默认进阶数据
            tierData = defaultTierDataDict ? defaultTierDataDict[tier] : null;
            if (_debugMode && tierData) {
                trace("[TierSystem] 使用默认进阶数据: " + tier);
            }
        }

        if (!tierData) {
            if (_debugMode) {
                trace("[TierSystem] 没有找到进阶数据: " + tier);
            }
            return;
        }

        // 应用进阶数据
        applyTierDataToItem(itemData, tierData, tierKey);
        var effectivePrice:Number = resolveEffectivePrice(itemData, tier, config);
        if (!isNaN(effectivePrice)) {
            itemData.price = effectivePrice;
        }

        if (_debugMode) {
            trace("[TierSystem] 已应用进阶 '" + tier + "' 到装备");
        }
    }

    /**
     * 解析指定进阶相对基础标价的累计有效标价增量。
     * 优先使用 TierMapping 显式声明的 priceDelta（含 0）；未声明时回退到对应进阶材料标价。
     * 仅由进阶配置决定，不混入普通可拆卸配件，也不修改原始目录数据。
     *
     * @param tier 进阶名称
     * @param config 配置对象或 null（null 时使用全局配置）
     * @return 非负整数增量，无法解析时返回 0
     */
    public static function resolveTierPriceDelta(tier:String, config:Object):Number {
        if (!tier) return 0;

        var priceDeltaDict:Object;
        var tierNameToMaterial:Object;
        var tierNameToKey:Object;
        var tierToMaterial:Object;

        if (config != null) {
            priceDeltaDict = config.tierPriceDeltaDict;
            tierNameToMaterial = config.tierNameToMaterialDict;
            tierNameToKey = config.tierNameToKeyDict;
            tierToMaterial = config.tierToMaterialDict;
        } else {
            priceDeltaDict = EquipmentConfigManager.getTierPriceDeltaDict();
            tierNameToMaterial = EquipmentConfigManager.getTierNameToMaterialDict();
            tierNameToKey = EquipmentConfigManager.getTierNameToKeyDict();
            tierToMaterial = EquipmentConfigManager.getTierToMaterialDict();
        }

        if (priceDeltaDict != null) {
            var rawDelta = priceDeltaDict[tier];
            if (rawDelta !== undefined && rawDelta !== null && rawDelta !== ""
                    && typeof rawDelta != "boolean") {
                var configured:Number = Number(rawDelta);
                if (!isNaN(configured) && isFinite(configured) && configured >= 0) {
                    return Math.floor(configured);
                }
            }
        }

        var materialName:String = tierNameToMaterial != null ? tierNameToMaterial[tier] : null;
        if (!materialName && tierNameToKey != null && tierToMaterial != null) {
            var tierKey:String = tierNameToKey[tier];
            if (tierKey) materialName = tierToMaterial[tierKey];
        }
        if (materialName && ItemUtil.itemDataDict != null) {
            var matData:Object = ItemUtil.getRawItemData(materialName);
            if (matData != null) {
                var rawMatPrice = matData.price;
                if (rawMatPrice !== undefined && rawMatPrice !== null && rawMatPrice !== ""
                        && typeof rawMatPrice != "boolean") {
                    var matPrice:Number = Number(rawMatPrice);
                    if (!isNaN(matPrice) && isFinite(matPrice) && matPrice > 0) {
                        return Math.floor(matPrice);
                    }
                }
            }
        }
        return 0;
    }

    /**
     * 解析装备在指定进阶下的有效标价（基础标价 + 累计进阶增量）。
     * 基础标价缺失、非数值或为负时返回 NaN，避免改写无价/测试占位对象。
     */
    public static function resolveEffectivePrice(itemData:Object, tier:String, config:Object):Number {
        if (!itemData) return Number.NaN;
        var rawPrice = itemData.price;
        if (rawPrice === undefined || rawPrice === null || rawPrice === ""
                || typeof rawPrice == "boolean") {
            return Number.NaN;
        }
        var basePrice:Number = Number(rawPrice);
        if (isNaN(basePrice) || !isFinite(basePrice) || basePrice < 0) {
            return Number.NaN;
        }
        var baseInt:Number = Math.floor(basePrice);
        if (!tier) return baseInt;
        return baseInt + resolveTierPriceDelta(tier, config);
    }

    /**
     * 实际应用进阶数据
     * @private
     */
    private static function applyTierDataToItem(itemData:Object, tierData:Object, tierKey:String):Void {
        // 覆盖 data 内的属性
        if (itemData.data && tierData) {
            for (var prop:String in tierData) {
                // 跳过非数据属性
                if (prop == "icon" || prop == "displayname" ||
                    prop == "description" || prop == "skill" || prop == "lifecycle" ||
                    prop == "price" || prop == "priceDelta") {
                    continue;
                }
                itemData.data[prop] = tierData[prop];
            }
        }

        // 覆盖顶层属性
        if (tierData.icon !== undefined) {
            itemData.icon = tierData.icon;
        }
        if (tierData.displayname !== undefined) {
            itemData.displayname = tierData.displayname;
        }
        if (tierData.description !== undefined) {
            itemData.description = tierData.description;
        }
        if (tierData.skill !== undefined) {
            // 深度克隆skill对象
            itemData.skill = cloneObject(tierData.skill);
        }
        if (tierData.lifecycle !== undefined) {
            itemData.lifecycle = cloneObject(tierData.lifecycle);
        }

        // 清空已使用的进阶数据
        itemData[tierKey] = null;
    }

    /**
     * 检查装备是否符合默认进阶条件
     */
    public static function isDefaultTierEligible(itemData:Object):Boolean {
        // 条件：防具类型，非颈部装备，等级小于10
        return (itemData.type === "防具" &&
                itemData.use !== "颈部装备" &&
                itemData.data &&
                itemData.data.level < 10);
    }

    /**
     * 获取进阶后的装备数据预览（不修改原数据）
     * @param item 装备物品对象
     * @param tierName 进阶名称
     * @return 进阶后的数据预览，如果无法进阶返回null
     */
    public static function getTierPreview(item:BaseItem, tierName:String):Object {
        // 检查是否可以进阶
        var material:String = EquipmentConfigManager.getMaterialByTierName(tierName);
        if (!material || !isTierMaterialAvailable(item, material)) {
            return null;
        }

        // 获取原始数据的副本
        var rawItemData:Object = ItemUtil.getRawItemData(item.name);
        var previewData:Object = cloneObject(rawItemData);

        // 应用进阶（使用全局配置）
        applyTierData(previewData, tierName, null);

        return previewData;
    }

    /**
     * 获取所有进阶选项的信息
     * @param item 装备物品对象
     * @return 进阶信息数组，每个元素包含 {name, material, available}
     */
    public static function getAllTierOptions(item:BaseItem):Array {
        var options:Array = [];
        var tierNameToMaterial:Object = EquipmentConfigManager.getTierNameToMaterialDict();

        for (var tierName:String in tierNameToMaterial) {
            var material:String = tierNameToMaterial[tierName];
            var available:Boolean = isTierMaterialAvailable(item, material);

            options.push({
                name: tierName,
                material: material,
                available: available
            });
        }

        return options;
    }

    /**
     * 按物品名获取所有进阶选项的信息（schema 视图，不依赖 BaseItem 实例）。
     *
     * 与 getAllTierOptions 的区别：
     *   - getAllTierOptions 接受 BaseItem，可被装备实例的 runtime 状态影响（虽然当前实现只用 name）
     *   - 本方法只读 rawItemData，适用于商店预览、tooltip 静态渲染、Web 面板等
     *     **没有 BaseItem 实例**的场景
     *
     * 适用性判定与 isTierMaterialAvailable 一致：
     *   - rawItemData 有对应 data_X 字段 → 支持
     *   - 否则若 isDefaultTierEligible（防具 + 非颈部 + level<10）→ 自动支持二/三/四阶
     *
     * @param itemName 装备物品名
     * @return 进阶信息数组，每个元素包含 {name, material, available}
     */
    public static function getAllTierOptionsByName(itemName:String):Array {
        var options:Array = [];
        var tierNameToMaterial:Object = EquipmentConfigManager.getTierNameToMaterialDict();
        if (!tierNameToMaterial) return options;

        var rawItemData:Object = ItemUtil.getRawItemData(itemName);
        if (!rawItemData) return options;

        for (var tierName:String in tierNameToMaterial) {
            var material:String = tierNameToMaterial[tierName];
            var tierKey:String = EquipmentConfigManager.getTierKeyByMaterial(material);
            options.push({
                name: tierName,
                material: material,
                available: isTierAvailableForRawData(rawItemData, tierKey)
            });
        }

        return options;
    }

    /**
     * 简单的对象深度克隆（AS2兼容）
     * @private
     */
    private static function cloneObject(obj:Object):Object {
        if (obj == null || typeof(obj) != "object") {
            return obj;
        }

        var clone:Object = {};
        for (var key:String in obj) {
            if (typeof(obj[key]) == "object") {
                clone[key] = cloneObject(obj[key]);
            } else {
                clone[key] = obj[key];
            }
        }
        return clone;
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

}