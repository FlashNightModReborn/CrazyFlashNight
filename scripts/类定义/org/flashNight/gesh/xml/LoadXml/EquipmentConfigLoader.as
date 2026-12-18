import org.flashNight.gesh.xml.LoadXml.BaseXMLLoader;
import org.flashNight.gesh.object.ObjectUtil;
import org.flashNight.gesh.xml.XMLParser;

class org.flashNight.gesh.xml.LoadXml.EquipmentConfigLoader extends BaseXMLLoader {
    private static var instance:EquipmentConfigLoader = null;
    private var parsedConfigData:Object = null;  // 缓存解析后的配置数据

    /**
     * 获取单例实例。
     * @return EquipmentConfigLoader 实例。
     */
    public static function getInstance():EquipmentConfigLoader {
        if (instance == null) {
            instance = new EquipmentConfigLoader();
        }
        return instance;
    }

    /**
     * 构造函数，指定 equipment_config.xml 的相对路径。
     */
    private function EquipmentConfigLoader() {
        super("data/equipment/equipment_config.xml");
    }

    /**
     * 覆盖基类的 load 方法，实现 equipment_config.xml 的加载逻辑。
     * @param onLoadHandler 加载成功后的回调函数。
     * @param onErrorHandler 加载失败后的回调函数。
     */
    public function load(onLoadHandler:Function, onErrorHandler:Function):Void {
        this.loadEquipmentConfig(onLoadHandler, onErrorHandler);
    }

    /**
     * 加载 equipment_config.xml 文件。
     * @param onLoadHandler 加载成功后的回调函数。
     * @param onErrorHandler 加载失败后的回调函数。
     */
    public function loadEquipmentConfig(onLoadHandler:Function, onErrorHandler:Function):Void {
        var self:EquipmentConfigLoader = this;

        // 如果已经解析过，直接返回缓存的数据
        if (self.parsedConfigData != null) {
            trace("EquipmentConfigLoader: 使用缓存的配置数据");
            if (onLoadHandler != null) onLoadHandler(self.parsedConfigData);
            return;
        }

        // 调用基类的 load 方法
        super.load(function(data:Object):Void {
            trace("EquipmentConfigLoader: 文件加载成功！");
            // trace("EquipmentConfigLoader: 原始数据 = " + ObjectUtil.stringify(data));

            // 解析 LevelStatList
            var parsedData:Object = self.parseEquipmentConfig(data);

            // 缓存解析后的数据
            self.parsedConfigData = parsedData;
            // 同时保存到基类的 data 属性
            super.data = parsedData;

            if (onLoadHandler != null) onLoadHandler(parsedData);
        }, function():Void {
            trace("EquipmentConfigLoader: 文件加载失败！");
            if (onErrorHandler != null) onErrorHandler();
        });
    }

    /**
     * 解析装备配置数据，将各种配置转换为相应的数据结构。
     * @param data 原始XML解析后的数据对象。
     * @return Object 包含所有配置数据的对象。
     */
    private function parseEquipmentConfig(data:Object):Object {
        var result:Object = {};

        if (data == null || data.EquipmentConfig == null) {
            trace("EquipmentConfigLoader: 数据格式错误，EquipmentConfig节点不存在！");
            return result;
        }

        var config:Object = data.EquipmentConfig;

        // 1. 解析 LevelStatList
        if (config.LevelStatList != null && config.LevelStatList.Level != null) {
            var levelNodes:Object = config.LevelStatList.Level;
            var levelArray:Array = [];

            // 确保 levelNodes 是数组
            if (!(levelNodes instanceof Array)) {
                levelNodes = [levelNodes];
            }

            // XMLParser 对于带属性但内容是纯数字的节点，会直接返回数字值
            for (var i:Number = 0; i < levelNodes.length; i++) {
                var value:Number = Number(levelNodes[i]);
                if (!isNaN(value)) {
                    levelArray[i] = value;
                }
            }

            result.levelStatList = levelArray;
            trace("EquipmentConfigLoader: 成功解析 levelStatList，共 " + levelArray.length + " 个等级");
        }

        // 2. 解析 DecimalProperties
        if (config.DecimalProperties != null && config.DecimalProperties.Property != null) {
            var propNodes:Object = config.DecimalProperties.Property;
            var decimalDict:Object = {};

            if (!(propNodes instanceof Array)) {
                propNodes = [propNodes];
            }

            for (var i:Number = 0; i < propNodes.length; i++) {
                var propNode:Object = propNodes[i];
                if (propNode.name && propNode.precision) {
                    decimalDict[propNode.name] = Number(propNode.precision);
                }
            }

            result.decimalPropDict = decimalDict;
            var decimalCount:Number = 0;
            for (var k:String in decimalDict) decimalCount++;
            trace("EquipmentConfigLoader: 成功解析 decimalPropDict，共 " + decimalCount + " 个属性");
        }

        // 3. 解析 TierSystem
        if (config.TierSystem != null) {
            var tierSystem:Object = config.TierSystem;

            // 3.1 解析 TierMapping
            if (tierSystem.TierMapping != null) {
                var tierMappings:Object = tierSystem.TierMapping;
                var tierNameToKey:Object = {};
                var tierToMaterial:Object = {};
                var tierPriceDelta:Object = {};

                if (!(tierMappings instanceof Array)) {
                    tierMappings = [tierMappings];
                }

                for (var i:Number = 0; i < tierMappings.length; i++) {
                    var mapping:Object = tierMappings[i];
                    if (mapping.name && mapping.key && mapping.material) {
                        tierNameToKey[mapping.name] = mapping.key;
                        tierToMaterial[mapping.key] = mapping.material;
                        if (mapping.priceDelta !== undefined && mapping.priceDelta !== null
                                && mapping.priceDelta !== "" && typeof mapping.priceDelta != "boolean") {
                            var delta:Number = Number(mapping.priceDelta);
                            if (!isNaN(delta) && isFinite(delta) && delta >= 0) {
                                tierPriceDelta[mapping.name] = Math.floor(delta);
                            }
                        }
                    }
                }

                result.tierNameToKeyDict = tierNameToKey;
                result.tierToMaterialDict = tierToMaterial;
                result.tierPriceDeltaDict = tierPriceDelta;
                trace("EquipmentConfigLoader: 成功解析 TierMapping，共 " + tierMappings.length + " 个进阶等级");
            }

            // 3.2 解析 DefaultTierData
            if (tierSystem.DefaultTierData != null && tierSystem.DefaultTierData.Tier != null) {
                var tierNodes:Object = tierSystem.DefaultTierData.Tier;
                var defaultTierData:Object = {};

                if (!(tierNodes instanceof Array)) {
                    tierNodes = [tierNodes];
                }

                for (var i:Number = 0; i < tierNodes.length; i++) {
                    var tierNode:Object = tierNodes[i];
                    if (tierNode.name) {
                        // 提取除 name 之外的所有属性
                        var tierData:Object = {};
                        for (var key:String in tierNode) {
                            if (key != "name") {
                                tierData[key] = tierNode[key];
                            }
                        }
                        defaultTierData[tierNode.name] = tierData;
                    }
                }

                result.defaultTierDataDict = defaultTierData;
                var tierCount:Number = 0;
                for (var k:String in defaultTierData) tierCount++;
                trace("EquipmentConfigLoader: 成功解析 DefaultTierData，共 " + tierCount + " 个默认进阶");
            }
        }

        var rifle:Object = config.RifleDamageConversion;
        if (rifle) {
            var profiles:Array = XMLParser.configureDataAsArray(rifle.Profile);
            var byProfile:Object = {};
            for (var p:Number = 0; p < profiles.length; p++) {
                var profile:Object = profiles[p];
                var profileKey:String = profile.name + ":" + profile.tier;
                if (!profile.name || !profile.tier || !profile.bullet || byProfile[profileKey] !== undefined) {
                    byProfile = null;
                    break;
                }
                byProfile[profileKey] = profile.bullet;
            }
            var projectiles:Array = XMLParser.configureDataAsArray(rifle.Projectile);
            var byProjectile:Object = {};
            for (var j:Number = 0; j < projectiles.length; j++) {
                var projectile:Object = projectiles[j];
                if (!projectile.mod || !projectile.bullet || !projectile.operator
                        || byProjectile[projectile.mod] !== undefined) {
                    byProjectile = null;
                    break;
                }
                byProjectile[projectile.mod] = projectile;
            }
            result.rifleConversionProfiles = byProfile;
            result.rifleConversionProjectiles = byProjectile;
        }
        return result;
    }

    /**
     * 获取已加载的装备配置数据。
     * @return Object 解析后的数据对象，如果尚未加载，则返回 null。
     */
    public function getEquipmentConfig():Object {
        return this.parsedConfigData;
    }

    /**
     * 覆盖基类的 reload 方法，实现 equipment_config.xml 的重新加载逻辑。
     * @param onLoadHandler 加载成功后的回调函数。
     * @param onErrorHandler 加载失败后的回调函数。
     */
    public function reload(onLoadHandler:Function, onErrorHandler:Function):Void {
        // 清空缓存
        this.parsedConfigData = null;
        // 清空基类数据并重新加载
        super.reload(onLoadHandler, onErrorHandler);
    }

    /**
     * 覆盖基类的 getData 方法，确保返回解析后的配置数据。
     * @return Object 解析后的数据对象，如果尚未加载，则返回 null。
     */
    public function getData():Object {
        return this.parsedConfigData;
    }
}


/*
使用示例：

import org.flashNight.gesh.xml.LoadXml.EquipmentConfigLoader;
import org.flashNight.gesh.object.ObjectUtil;

// 获取 EquipmentConfigLoader 实例
var equipconfig_loader:EquipmentConfigLoader = EquipmentConfigLoader.getInstance();

// 加载装备配置数据
equipconfig_loader.loadEquipmentConfig(
    function(data:Object):Void {
        trace("主程序：装备配置数据加载成功！");
        trace("配置数据: " + ObjectUtil.stringify(data));
        // 传递给 EquipmentUtil
        org.flashNight.arki.item.EquipmentUtil.loadEquipmentConfig(data);
    },
    function():Void {
        trace("主程序：装备配置数据加载失败！");
    }
);

*/
