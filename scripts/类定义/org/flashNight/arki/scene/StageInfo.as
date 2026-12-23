import org.flashNight.arki.scene.StageEvent;
import org.flashNight.arki.weather.WeatherSystem;
import org.flashNight.arki.unit.UnitRegistry;
import org.flashNight.gesh.object.ObjectUtil;

/**
StageInfo.as
——————————————————————————————————————————
*/
class org.flashNight.arki.scene.StageInfo {

    public var basicInfo:Object; // 基本信息
    public var instanceInfo:Array; // 实例信息
    public var lightInfo:Array; // 子场景灯覆盖，独立于素材实例
    public var spawnPointInfo:Array; // 出生点信息
    public var pickupInfo:Array; // 可拾取物信息
    public var waveInfo:Array; // 波次信息
    public var eventInfo:Array; // 关卡事件
    public var triggerInfo:Array // 压力板信息
    public var timePoolRefs:Array; // 当前子图引用的 GameStage 计时池
    public var autoAdvanceOnClear:Boolean; // 清场后是否直接请求进入下一子图
    public var earlyExtraction:Object; // 清场后可选达标撤离信标配置

    // ————————————————————————
    // 构造函数
    // ————————————————————————
    public function StageInfo(data:Object) {
        basicInfo = parseBasicInfo(data);
        instanceInfo = parseInstanceInfo(data);
        lightInfo = ObjectUtil.toArray(data.Lights.Light);
        spawnPointInfo = parseSpawnPointInfo(data);
        pickupInfo = parsePickupInfo(data);
        waveInfo = parseWaveInfo(data);
        eventInfo = parseEventInfo(data);
        triggerInfo = parseTriggerInfo(data);
        timePoolRefs = parseTimePoolRefs(data);
        autoAdvanceOnClear = data.AutoAdvanceOnClear === true;
        earlyExtraction = parseEarlyExtraction(data, basicInfo);
    }

    public static function parseBasicInfo(data):Object{
        var info = data.BasicInformation;
		if(info.Environment.Default === true){
			info.Environment = WeatherSystem.getInstance().getEnvConfig().getDefaultEnvConfig();
		}
        if (info.AllyQuantityMax === undefined) info.AllyQuantityMax = 0;
        else {
            var allyLimit:Number = Number(info.AllyQuantityMax);
            if (typeof info.AllyQuantityMax !== "number" || (allyLimit - allyLimit) != 0
                    || allyLimit < 0 || allyLimit > 2147483647 || Math.floor(allyLimit) !== allyLimit) {
                throw new Error("Invalid BasicInformation.AllyQuantityMax");
            }
            info.AllyQuantityMax = allyLimit;
        }
        return info;
    }

    public static function parseInstanceInfo(data):Array{
		if(data.Instances == null) return null;
        return ObjectUtil.toArray(data.Instances.Instance);
    }

    public static function parseTimePoolRefs(data):Array{
        var refs:Array = ObjectUtil.toArray(data.TimePoolRef);
        var result:Array = new Array(refs.length);
        for (var i:Number = 0; i < refs.length; i++) {
            result[i] = String(refs[i]);
        }
        return result;
    }

    public static function parseSpawnPointInfo(data):Array{
		if(data.SpawnPoint == null) return null;
		
		var info = ObjectUtil.toArray(data.SpawnPoint.Point);
		for (var i:Number = 0; i < info.length; i++){
			info[i].QuantityMax = info[i].QuantityMax > 0 ? Number(info[i].QuantityMax) : 0;
			info[i].NoCount = info[i].NoCount ? true : false;
		}
        return info;
    }

    public static function parsePickupInfo(data):Array{
        if(data.Pickups == null) return null;
        var info = ObjectUtil.toArray(data.Pickups.Pickup);
        for (var i:Number = 0; i < info.length; i++){
			info[i].Value = info[i].Value > 0 ? Number(info[i].Value) : 0;
		}
        return info;
    }

    public static function parseDialogues(data):Array{
		var 对话条数 = 0;
		var info = [];
		var 对话列表 = ObjectUtil.toArray(data.Dialogue.SubDialogue);
		var 单次对话 = parseSingleDialogue(对话列表);
		if(单次对话.length > 0) 对话条数++;
		info.push(单次对话);

		var subWaveInfo = ObjectUtil.toArray(data.Wave.SubWave)
		for(var i:Number = 0; i < subWaveInfo.length; i++){
			对话列表 = ObjectUtil.toArray(subWaveInfo[i].Dialogue.SubDialogue);
			单次对话 = parseSingleDialogue(对话列表);
			if(单次对话.length > 0) 对话条数++;
			info.push(单次对话);
		}

		return 对话条数 > 0 ? info : null;
    }

    public static function parseSingleDialogue(dialogueData):Array{
        var len = dialogueData.length;
        if(len <= 0) return null;
        var dialogue = new Array(len);
        for(var i:Number = 0; i < len; i++){
            var 对话 = dialogueData[i];
            if (对话 == null) return null;
            var 对话对象 = parseEnemyAttribute(对话);
            dialogue[i] = {
                name:对话.Name, 
                title:对话.Title, 
                char:对话.Char, 
                text:对话.Text, 
                target:对话对象, 
                imageurl:对话.ImageUrl
            };
        }
        return dialogue;
    }





    public static function parseWaveInfo(data):Array{
        var subWaveInfo = ObjectUtil.toArray(data.Wave.SubWave);
        if(subWaveInfo.length <= 0) return null;
        var resultInfo = [];
        for (var i:Number = 0; i < subWaveInfo.length; i++){
            var subwave = subWaveInfo[i];
            var w_info = subwave.WaveInformation;
            w_info.Duration = isNaN(w_info.Duration) ? 0 : w_info.Duration;
            w_info.MapNoCount = w_info.MapNoCount ? true : false;
            var enemyGroupInfo = parseEnemyGroup(ObjectUtil.toArray(subwave.EnemyGroup.Enemy));

            resultInfo.push([w_info].concat(enemyGroupInfo));
        }
        return resultInfo;
    }

    public static function parseEnemyGroup(enemyGroupData):Array{
        var info = [];
        for (var i:Number = 0; i < enemyGroupData.length; i++){
            var enemyInfo = enemyGroupData[i];
            enemyInfo.Attribute = parseEnemyAttribute(enemyInfo);
            // 只标记关卡解析出来的副本。斗兽、召唤、佣兵直接使用兵种库，不继承此来源。
            var actor:Object = enemyInfo.Attribute;
            if (String(actor.兵种名).indexOf("主角-") == 0) {
                actor._stageHumanoidKey = actor.单位键 != null ? actor.单位键 : "";
            }
            // 旧式参数串只在加载边界解析一次，容量满额重试不再 clone/split。
            if (typeof enemyInfo.Parameters === "string") {
                var normalizedParameters:Object = {};
                ObjectUtil.cloneParameters(normalizedParameters, enemyInfo.Parameters);
                enemyInfo.Parameters = normalizedParameters;
            }
            if (enemyInfo.AllyCapacityExempt !== undefined && typeof enemyInfo.AllyCapacityExempt !== "boolean") {
                throw new Error("Invalid Enemy.AllyCapacityExempt");
            }
            enemyInfo.Interval = isNaN(enemyInfo.Interval) ? 100 : enemyInfo.Interval;
            enemyInfo.Delay = isNaN(enemyInfo.Delay) ? 0 : enemyInfo.Delay;
            enemyInfo.Quantity = isNaN(enemyInfo.Quantity) ? 1 : Number(enemyInfo.Quantity);
            enemyInfo.Level = isNaN(enemyInfo.Level) ? 1 : Number(enemyInfo.Level);
            enemyInfo.SpawnIndex = (enemyInfo.SpawnIndex || enemyInfo.SpawnIndex == 0) ? enemyInfo.SpawnIndex : -1;
            info.push(enemyInfo);
        }
        return info;
    }

    public static function parseEnemyAttribute(enemyInfo):Object{
        // Explicit references resolve once at the load boundary. Empty/absent Type
        // keeps the authored inline-unit and dialogue appearance contract.
        if (enemyInfo.Type != null && enemyInfo.Type !== ""){
            var unitType:String;
            if (enemyInfo.Type instanceof Array) {
                var typeList:Array = enemyInfo.Type;
                if (typeList.length <= 0) {
                    throw new Error("Unknown unit reference: " + enemyInfo.Type);
                }
                for (var ti:Number = 0; ti < typeList.length; ti++) {
                    unitType = UnitRegistry.resolveType(typeList[ti]);
                    if (_root.兵种库[unitType] == null) {
                        throw new Error("Unknown unit reference: " + typeList[ti]);
                    }
                    typeList[ti] = unitType;
                }
            } else {
                unitType = UnitRegistry.resolveType(enemyInfo.Type);
                if (_root.兵种库[unitType] == null) {
                    throw new Error("Unknown unit reference: " + enemyInfo.Type);
                }
            }
            enemyInfo.Type = unitType;
            var attr = ObjectUtil.clone(_root.兵种库[unitType]);
            if (attr.单位编号 == null && unitType.indexOf("兵种") == 0) {
                attr.单位编号 = Number(unitType.substr(2));
            }
            if(enemyInfo.IsHostile != null) attr.是否为敌人 = enemyInfo.IsHostile;
            return attr;
        }
        // 否则，组装敌人属性
        var attr:Object = {
            兵种名: enemyInfo.spritename,
            名字: enemyInfo.Name,
            等级: enemyInfo.Level,
            是否为敌人: enemyInfo.IsHostile,
            身高: enemyInfo.Height,
            NPC: enemyInfo.NPC,
            长枪: enemyInfo.PrimaryWeapon,
            手枪: enemyInfo.SecondaryWeapon,
            手枪2: enemyInfo.SecondaryWeapon2,
            刀: enemyInfo.MeleeWeapon,
            手雷: enemyInfo.Grenade,
            脸型: enemyInfo.FaceType,
            发型: enemyInfo.HairStyle,
            头部装备: enemyInfo.HeadEquipment,
            上装装备: enemyInfo.BodyArmor,
            下装装备: enemyInfo.LegArmor,
            手部装备: enemyInfo.HandGear,
            脚部装备: enemyInfo.FootGear,
            颈部装备: enemyInfo.NeckGear,
            性别: enemyInfo.Gender
        };
        for (var key:String in attr) {
            // 检查属性值是否为undefined或null，如果是则赋值为""
            if (attr[key] == null) attr[key] = "";
        }
        return attr;// 返回组装好的敌人对象
    };



    public function parseEventInfo(data):Array{
        var eventData = ObjectUtil.toArray(data.Event);
        var info = [];
        for (var i:Number = 0; i < eventData.length; i++){
            info.push(new StageEvent(eventData[i]));
        }
        return info;
    }

    public function parseTriggerInfo(data):Array{
        return ObjectUtil.toArray(data.Trigger);
    }

    public static function parseEarlyExtraction(data:Object, basic:Object):Object {
        if (data == null) return null;
        var raw = data.EarlyExtraction != null ? data.EarlyExtraction
            : (basic != null ? basic.EarlyExtraction : null);
        if (raw == null || raw === false || String(raw) == "false") return null;
        var px:Number = (typeof raw == "object" && raw.x != null) ? Number(raw.x)
            : (basic != null && basic.PlayerX != null ? Number(basic.PlayerX) : NaN);
        var py:Number = (typeof raw == "object" && raw.y != null) ? Number(raw.y)
            : (basic != null && basic.PlayerY != null ? Number(basic.PlayerY) : NaN);
        if ((px - px) != 0 || (py - py) != 0) return null;
        var dx:Number = (typeof raw == "object" && raw.distX != null) ? Number(raw.distX) : 85;
        var dz:Number = (typeof raw == "object" && raw.distZ != null) ? Number(raw.distZ) : 70;
        if ((dx - dx) != 0 || dx <= 0) dx = 85;
        if ((dz - dz) != 0 || dz <= 0) dz = 70;
        var labelText:String = (typeof raw == "object" && raw.Label != null && String(raw.Label) != "")
            ? String(raw.Label) : "撤离信标";
        var hintText:String = (typeof raw == "object" && raw.Hint != null)
            ? String(raw.Hint) : "";
        var fieldRadio:Boolean = typeof raw == "object" && raw.Presentation == "FieldRadio";
        return {x:px, y:py, distX:dx, distZ:dz, label:labelText, hint:hintText, fieldRadio:fieldRadio};
    }

}
