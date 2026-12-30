// 供独立武器 SWF 使用的命名窄入口；不把命令的弹药迁移当成普通属性刷新。
if (_root.玩家属性投影 == undefined) _root.玩家属性投影 = {};
_root.玩家属性投影.允许遗留装备变更 = function():Boolean {
    return org.flashNight.arki.unit.PlayerStatRefreshCoordinator.admitLegacyEquipmentMutation();
};
_root.玩家属性投影.刷新当前模式 = function(target:Object):Object {
    return org.flashNight.arki.unit.UnitComponent.Initializer.DressupInitializer.requestPersistentRefresh(target,"morph");
};
_root.玩家属性投影.变形手枪命令 = function(skin:Object,proof:Object,expected:String,fold:Boolean):Boolean {
    return org.flashNight.arki.unit.UnitComponent.Initializer.DressupInitializer.commandDominatorMode(skin,proof,expected,fold);
};
_root.玩家属性投影.恢复遗留装备 = function():Object {
    var result:Object=org.flashNight.arki.unit.PlayerStatRefreshCoordinator.recoverLegacyEquipment(_root.gameworld[_root.控制目标]);
    if(result.status=="applied" || result.status=="unchanged") org.flashNight.arki.unit.Action.PickUp.PickUpManager.resumePendingEquipmentMode(_root.gameworld[_root.控制目标]);
    return result;
};
_root.玩家属性投影.恢复已提交成长 = function(owner:Object):Object {
    var result:Object=owner==null ? org.flashNight.arki.unit.Action.Regeneration.LevelUpRecovery.recoverLatest()
        : org.flashNight.arki.unit.Action.Regeneration.LevelUpRecovery.recoverCommitted(owner);
    var target:Object=_root.gameworld[_root.控制目标];
    if(result.playEffect && target!=undefined) {
        try {EffectSystem.Effect("升级动画",target._x,target._y,100);}
        catch(成长展示错误) {trace("[LevelUpRecovery] committed effect display failed");}
    }
    return result;
};


// _root.玩家与佣兵区分装扮刷新 = false;
// 诊断按需开启；武器评分的缓存维护独立于这两个开关。
_root.AI调试模式 = false;
_root.AI日志级别 = 0;
_root.主角函数 = new Object();

/*防止被自动格式折叠
   _root.技能表 = [
   {技能名:"兴奋剂", 点数:10, 冷却:2, 消耗:16, 限制:1, 距离min:200, 距离max:4100, 类型:"增益", 功能:"速度"},
   {技能名:"小跳", 点数:10, 冷却:1, 消耗:5, 限制:1, 距离min:0, 距离max:100, 类型:"躲避", 功能:"高频位移"},
   {技能名:"铁布衫", 点数:20, 冷却:5, 消耗:16, 限制:10, 距离min:200, 距离max:400, 类型:"增益", 功能:"防护"},
   {技能名:"闪现", 点数:30, 冷却:2, 消耗:10, 限制:15, 距离min:0, 距离max:100, 类型:"躲避", 功能:"长距位移"},
   {技能名:"霸体", 点数:25, 冷却:20, 消耗:40, 限制:15, 距离min:0, 距离max:400, 类型:"增益", 功能:"解围霸体"},
   {技能名:"觉醒霸体", 点数:150, 冷却:20, 消耗:60, 限制:30, 距离min:0, 距离max:400, 类型:"增益", 功能:"霸体"},
   {技能名:"觉醒不坏金身", 点数:200, 冷却:100, 消耗:45, 限制:1, 距离min:0, 距离max:400, 类型:"增益", 功能:"无敌"},
   {技能名:"寸拳", 点数:15, 冷却:5, 消耗:20, 限制:1, 距离min:0, 距离max:50, 类型:"格斗", 功能:"爆发输出"},
   {技能名:"气动波", 点数:20, 冷却:5, 消耗:20, 限制:1, 距离min:0, 距离max:200, 类型:"格斗", 功能:"远程输出"},
   {技能名:"踩人", 点数:15, 冷却:5, 消耗:15, 限制:1, 距离min:0, 距离max:50, 类型:"格斗", 功能:"贴身输出"},
   {技能名:"日字冲拳", 点数:20, 冷却:5, 消耗:15, 限制:10, 距离min:0, 距离max:50, 类型:"格斗", 功能:"贴身持续输出"},
   {技能名:"组合拳", 点数:20, 冷却:5, 消耗:15, 限制:10, 距离min:0, 距离max:50, 类型:"格斗", 功能:"贴身持续蓄力输出"},
   {技能名:"震地", 点数:25, 冷却:5, 消耗:30, 限制:10, 距离min:0, 距离max:100, 类型:"格斗", 功能:"爆发解围输出"},
   {技能名:"地震", 点数:60, 冷却:10, 消耗:60, 限制:30, 距离min:0, 距离max:10, 类型:"格斗", 功能:"持续解围输出"},
   {技能名:"觉醒地震", 点数:500, 冷却:25, 消耗:150, 限制:50, 距离min:0, 距离max:100, 类型:"格斗", 功能:"持续解围爆发输出"},
   {技能名:"瞬步斩", 点数:25, 冷却:5, 消耗:20, 限制:10, 距离min:0, 距离max:400, 类型:"刀技", 功能:"位移持续输出"},
   {技能名:"凶斩", 点数:25, 冷却:5, 消耗:20, 限制:15, 距离min:50, 距离max:100, 类型:"刀技", 功能:"蓄力输出"},
   {技能名:"拔刀术", 点数:50, 冷却:6, 消耗:40, 限制:25, 距离min:50, 距离max:200, 类型:"刀技", 功能:"位移持续输出"},
   {技能名:"龙斩", 点数:100, 冷却:30, 消耗:80, 限制:35, 距离min:0, 距离max:100, 类型:"刀技", 功能:"解围持续爆发输出"},
   {技能名:"火力支援", 点数:40, 冷却:15, 消耗:40, 限制:25, 距离min:200, 距离max:400, 类型:"火器", 功能:"持续输出"},
   {技能名:"拔刀术", 点数:50, 冷却:12, 消耗:120, 限制:35, 距离min:50, 距离max:200, 类型:"刀技", 功能:"位移持续输出"}
   ];
 */

// ==================== 技能点数查找表预计算（脚本加载时执行） ====================
// 预计算0-150级的技能点数，运行时直接查表，避免重复计算
var 技能点数查找表:Array = [];
var 技能点数最大预计算等级:Number = 150;
var 技能点数分界表:Array = [0, 150, 350, 600, 950, 1450, 2050, 2850];
var 技能点数分界表长度:Number = 技能点数分界表.length;

for (var 技能点lv:Number = 0; 技能点lv <= 技能点数最大预计算等级; 技能点lv++) {
    var 技能点索引:Number = (技能点lv / 10) >> 0;
    if (技能点索引 >= 技能点数分界表长度) 技能点索引 = 技能点数分界表长度 - 1;
    var 技能点数:Number = 技能点数分界表[技能点索引];
    if (技能点索引 < 技能点数分界表长度 - 1) {
        技能点数 += ((技能点lv % 10) * (技能点数分界表[技能点索引 + 1] - 技能点数分界表[技能点索引]) / 10) >> 0;
    } else if (技能点lv > 70) {
        技能点数 += (技能点lv - 70) * 100;
    }
    技能点数查找表[技能点lv] = 技能点数;
}

_root.技能点数查找表 = 技能点数查找表;
_root.技能点数最大预计算等级 = 技能点数最大预计算等级;

// 运行时直接查表，超出范围则使用最大预计算等级的值 + 额外计算
_root.计算技能点数总和 = function(目标等级:Number):Number {
    if (目标等级 <= 技能点数最大预计算等级) {
        return 技能点数查找表[目标等级];
    }
    // 超出预计算范围：基于70级后每级+100的规则
    return 技能点数查找表[技能点数最大预计算等级] + (目标等级 - 技能点数最大预计算等级) * 100;
};

//用于实现可控的伪随机生成
_root.初始化种子 = function(名字:String, 等级:Number):Number {
    var 种子:Number = 0;
    for (var i:Number = 0; i < 名字.length; i++) {
        种子 += 名字.charCodeAt(i);
    }
    种子 += 等级;
    return 种子;
};

_root.线性同余生成器 = function(种子:Number):Function {
    var a:Number = 1664525; // 乘数
    var c:Number = 1013904223; // 增量
    var m:Number = Math.pow(2, 32); // 模数

    return function():Number {
        种子 = (a * 种子 + c) % m;
        return 种子 / m;
    };
};

_root.根据等级计算值 = function(最小值, 最大值, 目前等级, 允许小数, 禁止超出最大等级, param) {
    if (禁止超出最大等级 === true && 目前等级 > _root.最大等级)
        目前等级 = _root.最大等级;
    var 该等级值 = 最小值 + (最大值 - 最小值) / (_root.最大等级 - 1) * 目前等级;
    if (!允许小数)
        该等级值 = Math.floor(该等级值);
    if (!isNaN(该等级值) && 该等级值 > 0)
        return 该等级值;
    return 1;
}

_root.身高百分比转换 = UnitUtil.getHeightPercentage;

_root.获取操控编号 = function(目标名) {
    return 目标名 == _root.控制目标 ? 0 : -1;
}

_root.技能缓存 = new Object();

_root.技能缓存["尾上世莉架_30"] = [];
_root.技能缓存["尾上世莉架_30"].push({技能名: "小跳", 点数: 10, 冷却: 1, 消耗: 5, 限制: 1, 距离min: 0, 距离max: 100, 类型: "躲避", 功能: "高频位移", 技能等级: 1, 上次使用时间: NaN});
_root.技能缓存["尾上世莉架_30"].push({技能名: "闪现", 点数: 30, 冷却: 2, 消耗: 10, 限制: 15, 距离min: 0, 距离max: 100, 类型: "躲避", 功能: "长距位移", 技能等级: 1, 上次使用时间: NaN});
_root.技能缓存["尾上世莉架_30"].push({技能名: "霸体", 点数: 25, 冷却: 20, 消耗: 40, 限制: 15, 距离min: 0, 距离max: 400, 类型: "增益", 功能: "解围霸体", 技能等级: 1, 上次使用时间: NaN});
_root.技能缓存["尾上世莉架_30"].push({技能名: "寸拳", 点数: 15, 冷却: 5, 消耗: 20, 限制: 1, 距离min: 30, 距离max: 100, 类型: "格斗", 功能: "爆发输出", 技能等级: 1, 上次使用时间: NaN});
_root.技能缓存["尾上世莉架_30"].push({技能名: "日字冲拳", 点数: 20, 冷却: 5, 消耗: 15, 限制: 10, 距离min: 0, 距离max: 100, 类型: "格斗", 功能: "贴身持续输出", 技能等级: 10, 上次使用时间: NaN});
_root.技能缓存["尾上世莉架_30"].push({技能名: "瞬步斩", 点数: 25, 冷却: 5, 消耗: 20, 限制: 10, 距离min: 50, 距离max: 250, 类型: "刀技", 功能: "位移持续输出", 技能等级: 1, 上次使用时间: NaN});
_root.技能缓存["尾上世莉架_30"].push({技能名: "凶斩", 点数: 25, 冷却: 5, 消耗: 20, 限制: 15, 距离min: 40, 距离max: 80, 类型: "刀技", 功能: "蓄力输出", 技能等级: 1, 上次使用时间: NaN});
_root.技能缓存["尾上世莉架_30"].push({技能名: "拔刀术", 点数: 50, 冷却: 6, 消耗: 40, 限制: 25, 距离min: 0, 距离max: 400, 类型: "刀技", 功能: "蓄力输出", 技能等级: 1, 上次使用时间: NaN});


_root.技能缓存["尾上世莉架_40"] = [];
_root.技能缓存["尾上世莉架_40"].push({技能名: "小跳", 点数: 10, 冷却: 1, 消耗: 5, 限制: 1, 距离min: 0, 距离max: 100, 类型: "躲避", 功能: "高频位移", 技能等级: 1, 上次使用时间: NaN});
_root.技能缓存["尾上世莉架_40"].push({技能名: "闪现", 点数: 40, 冷却: 2, 消耗: 10, 限制: 15, 距离min: 0, 距离max: 100, 类型: "躲避", 功能: "长距位移", 技能等级: 1, 上次使用时间: NaN});
_root.技能缓存["尾上世莉架_40"].push({技能名: "霸体", 点数: 25, 冷却: 20, 消耗: 40, 限制: 15, 距离min: 0, 距离max: 400, 类型: "增益", 功能: "解围霸体", 技能等级: 1, 上次使用时间: NaN});
_root.技能缓存["尾上世莉架_40"].push({技能名: "寸拳", 点数: 15, 冷却: 5, 消耗: 20, 限制: 1, 距离min: 40, 距离max: 100, 类型: "格斗", 功能: "爆发输出", 技能等级: 1, 上次使用时间: NaN});
_root.技能缓存["尾上世莉架_40"].push({技能名: "日字冲拳", 点数: 20, 冷却: 5, 消耗: 15, 限制: 10, 距离min: 0, 距离max: 100, 类型: "格斗", 功能: "贴身持续输出", 技能等级: 10, 上次使用时间: NaN});
_root.技能缓存["尾上世莉架_40"].push({技能名: "瞬步斩", 点数: 25, 冷却: 5, 消耗: 20, 限制: 10, 距离min: 50, 距离max: 250, 类型: "刀技", 功能: "位移持续输出", 技能等级: 1, 上次使用时间: NaN});
_root.技能缓存["尾上世莉架_40"].push({技能名: "凶斩", 点数: 25, 冷却: 5, 消耗: 20, 限制: 15, 距离min: 40, 距离max: 80, 类型: "刀技", 功能: "蓄力输出", 技能等级: 1, 上次使用时间: NaN});
_root.技能缓存["尾上世莉架_40"].push({技能名: "拔刀术", 点数: 50, 冷却: 6, 消耗: 40, 限制: 25, 距离min: 0, 距离max: 400, 类型: "刀技", 功能: "蓄力输出", 技能等级: 1, 上次使用时间: NaN});


/*
   _root.佣兵装备位映射对象 = {
   头部装备:6,
   上装装备:7,
   手部装备:8,
   下装装备:9,
   脚部装备:10,
   颈部装备:11,
   长枪:12,
   手枪:13,
   手枪2:14,
   刀:15,
   手雷:16
   }

   //装备强化度
   _root.佣兵装备位映射数组 = [];
   _root.佣兵装备位映射数组[6] = "头部装备";
   _root.佣兵装备位映射数组[7] = "上装装备";
   _root.佣兵装备位映射数组[8] = "手部装备";
   _root.佣兵装备位映射数组[9] = "下装装备";
   _root.佣兵装备位映射数组[10] = "脚部装备";
   _root.佣兵装备位映射数组[11] = "颈部装备";
   _root.佣兵装备位映射数组[12] = "长枪";
   _root.佣兵装备位映射数组[13] = "手枪";
   _root.佣兵装备位映射数组[14] = "手枪2";
   _root.佣兵装备位映射数组[15] = "刀";
   _root.佣兵装备位映射数组[16] = "手雷";
 */

_root.刷新人物装扮 = function(目标,属性重建凭据:Object) {
    var 目标人物 = _root.gameworld[目标];
    var 属性协调器:Object=org.flashNight.arki.unit.PlayerStatRefreshCoordinator;
    if(属性重建凭据==null && 目标人物._name===_root.控制目标
            && 目标人物.__playerStatBody!=null && 目标人物.__playerStatInitializing!==true) {
        return 属性协调器.refreshLegacyEquipment(目标人物);
    }
    var 属性初始化范围:Object=属性协调器.beginOuterInitialization(目标人物,属性重建凭据);
    try {
    var 兵器生命周期:Object = org.flashNight.arki.unit.UnitComponent.Routing.RoutingLifecycle;
    var 旧兵器动作:Object;
    var 持枪执行:Object = org.flashNight.arki.unit.UnitComponent.Routing.PersistentGunMan;
    var 旧持枪归属:Object;
    if (属性重建凭据 != null) {
        旧兵器动作 = 兵器生命周期.captureOrdinaryBladeAction(目标人物);
        旧持枪归属 = 持枪执行.captureEquipmentOwner(目标人物);
    }
    目标人物.hasDressup = true;
    目标人物.enableShoot = true;

    // 装备刷新重建最大值，但当前资源遵循绝对值语义：升上限不回血，降上限不制造溢出。
    // 旧治疗上界内已有的临时生命保留绝对点数并受新治疗上界约束；越界污染回退普通满血。
    var 完整资源计划:Object=属性初始化范围.plan.ownerResources;
    var 旧hp:Number = 完整资源计划==undefined ? Number(目标人物.hp) : 完整资源计划.hp;
    var 旧hp满血值:Number = 完整资源计划==undefined ? Number(目标人物.hp满血值) : 完整资源计划.oldMax;
    var 旧mp:Number = 完整资源计划==undefined ? Number(目标人物.mp) : 完整资源计划.mp;

    if (!目标人物.新版人物文字信息) {
        目标人物.新版人物文字信息 = 目标人物.人物文字信息;
        目标人物.新版人物文字信息._name = "新版人物文字信息";
        目标人物.人物文字信息 = null;
    }

    // 清理射击相关任务，防止武器切换时射速继承问题
    ShootCore.cleanup(目标人物);

    StaticInitializer.initializeUnit(目标人物); // 包含了整理后的刷新装扮函数

    目标人物.读取基础被动效果();

    属性协调器.prepareFullNumeric(目标人物,属性初始化范围);
    属性协调器.validateSpawnResourceSeed(目标人物);

    var 完整结算hp:Number=org.flashNight.arki.unit.Action.Regeneration.HealApplier.settleHpAfterMaxChange(旧hp,旧hp满血值,Number(目标人物.hp满血值));
    var 完整结算mp:Number=org.flashNight.arki.unit.Action.Regeneration.HealApplier.settleMpAfterMaxChange(旧mp,Number(目标人物.mp满血值));
    if(完整资源计划!=undefined) {完整资源计划.settledHp=完整结算hp;完整资源计划.hpAttempted=true;}
    目标人物.hp=完整结算hp;
    if(完整资源计划!=undefined) {完整资源计划.hpDone=true;完整资源计划.settledMp=完整结算mp;完整资源计划.mpAttempted=true;}
    目标人物.mp=完整结算mp;
    if(完整资源计划!=undefined) {
        完整资源计划.mpDone=true;完整资源计划.stage="settled";
    }

    // remainingImpactForce / lastHitTime / 绝对衰减基线都留在同一个 MovieClip 上，
    // 无需重投影；装备属性变化后只重建依赖当前 HP/防御/韧性的派生显示。
    org.flashNight.arki.component.StatHandler.ImpactHandler.refreshImpactDerived(目标人物);

    // 修复：不进入"刷新装扮"帧（避免播放到frame 500导致hp归零）
    // 直接在脚本中完成"刷新装扮"帧的意图：清除格斗架势
    目标人物.格斗架势 = false;

    // 跳回安全帧：容器态必须回到"容器"，普通态回到对应状态
    // 优先级：__stateGotoLabel（容器="容器"） > 状态 > "空手站立"
    var safeFrame:String = 目标人物.__stateGotoLabel || 目标人物.状态 || "空手站立";
    var 普攻出口:Function;
    if (旧兵器动作 != null) {
        普攻出口 = 兵器生命周期.incompatibleBladeExit(目标人物,旧兵器动作);
    }
    if (普攻出口 == null && 旧持枪归属 != null) {
        普攻出口 = 持枪执行.incompatibleEquipmentExit(目标人物,旧持枪归属);
    }
    属性协调器.finishOuterAfterState(目标人物,safeFrame,属性初始化范围,普攻出口);
    } catch(属性初始化错误) {
        属性协调器.failOuterInitialization(属性初始化范围,属性初始化错误);
        throw 属性初始化错误;
    }
};


//主角函数

var 人形怪技能表 = new Array();

人形怪技能表.push({技能名: "兴奋剂", 点数: 10, 冷却: 120, 消耗: 16, 限制: 1, 距离min: 200, 距离max: 400, 类型: "增益", 功能: "速度"});
人形怪技能表.push({技能名: "小跳", 点数: 10, 冷却: 1, 消耗: 5, 限制: 1, 距离min: 0, 距离max: 100, 类型: "躲避", 功能: "高频位移"});
人形怪技能表.push({技能名: "铁布衫", 点数: 20, 冷却: 120, 消耗: 16, 限制: 10, 距离min: 200, 距离max: 400, 类型: "增益", 功能: "防护"});
人形怪技能表.push({技能名: "闪现", 点数: 30, 冷却: 2, 消耗: 10, 限制: 25, 距离min: 0, 距离max: 100, 类型: "躲避", 功能: "长距位移"});
人形怪技能表.push({技能名: "霸体", 点数: 10, 冷却: 20, 消耗: 40, 限制: 15, 距离min: 0, 距离max: 400, 类型: "增益", 功能: "解围霸体"});
人形怪技能表.push({技能名: "觉醒霸体", 点数: 150, 冷却: 120, 消耗: 60, 限制: 30, 距离min: 0, 距离max: 400, 类型: "增益", 功能: "霸体"});
人形怪技能表.push({技能名: "寸拳", 点数: 10, 冷却: 5, 消耗: 20, 限制: 1, 距离min: 30, 距离max: 100, 类型: "格斗", 功能: "爆发输出"});
人形怪技能表.push({技能名: "气动波", 点数: 15, 冷却: 5, 消耗: 20, 限制: 1, 距离min: 50, 距离max: 400, 类型: "格斗", 功能: "远程输出"});
人形怪技能表.push({技能名: "踩人", 点数: 15, 冷却: 5, 消耗: 15, 限制: 1, 距离min: 0, 距离max: 50, 类型: "格斗", 功能: "贴身输出"});
人形怪技能表.push({技能名: "日字冲拳", 点数: 20, 冷却: 5, 消耗: 15, 限制: 10, 距离min: 30, 距离max: 60, 类型: "格斗", 功能: "贴身持续输出"});
人形怪技能表.push({技能名: "组合拳", 点数: 5, 冷却: 5, 消耗: 15, 限制: 10, 距离min: 30, 距离max: 60, 类型: "格斗", 功能: "贴身持续蓄力输出"});
人形怪技能表.push({技能名: "虎拳", 点数: 30, 冷却: 8, 消耗: 30, 限制: 30, 距离min: 30, 距离max: 60, 类型: "格斗", 功能: "贴身持续输出"});
人形怪技能表.push({技能名: "震地", 点数: 25, 冷却: 5, 消耗: 30, 限制: 10, 距离min: 0, 距离max: 100, 类型: "格斗", 功能: "爆发解围输出"});
人形怪技能表.push({技能名: "地震", 点数: 60, 冷却: 10, 消耗: 60, 限制: 30, 距离min: 0, 距离max: 100, 类型: "格斗", 功能: "持续解围输出"});
//人形怪技能表.push({技能名:"觉醒地震", 点数:500, 冷却:25, 消耗:150, 限制:50, 距离min:0, 距离max:100, 类型:"格斗", 功能:"持续解围爆发输出"});
人形怪技能表.push({技能名: "瞬步斩", 点数: 20, 冷却: 5, 消耗: 20, 限制: 10, 距离min: 50, 距离max: 250, 类型: "刀技", 功能: "位移持续输出"});
人形怪技能表.push({技能名: "凶斩", 点数: 25, 冷却: 5, 消耗: 20, 限制: 15, 距离min: 40, 距离max: 80, 类型: "刀技", 功能: "蓄力输出"});
人形怪技能表.push({技能名: "拔刀术", 点数: 50, 冷却: 6, 消耗: 40, 限制: 25, 距离min: 0, 距离max: 400, 类型: "刀技", 功能: "位移持续输出"});
人形怪技能表.push({技能名: "龙斩", 点数: 100, 冷却: 30, 消耗: 80, 限制: 35, 距离min: 0, 距离max: 150, 类型: "刀技", 功能: "解围持续爆发输出"});
人形怪技能表.push({技能名: "新能量盾", 点数: 20, 冷却: 60, 消耗: 50, 限制: 10, 距离min: 100, 距离max: 400, 类型: "增益", 功能: "防护"});
人形怪技能表.push({技能名: "翻滚换弹", 点数: 15, 冷却: 15, 消耗: 50, 限制: 15, 距离min: 200, 距离max: 500, 类型: "火器", 功能: "换弹"});
//人形怪技能表.push({技能名:"火力支援", 点数:40, 冷却:15, 消耗:40, 限制:25, 距离min:200, 距离max:400, 类型:"火器", 功能:"持续输出"});
//人形怪技能表.push({技能名:"拔刀术", 点数:50, 冷却:12, 消耗:120, 限制:35, 距离min:50, 距离max:400, 类型:"刀技", 功能:"位移持续输出"});

_root.主角函数.人形怪技能表 = 人形怪技能表;

// ==================== 技能等级桶 + 装备类型预分桶初始化（脚本加载时执行） ====================
// 按等级分桶：桶[等级] 包含所有 限制 <= 等级 的技能索引
// 按装备类型分桶：装备技能桶[等级][装备组合] = 技能索引数组
// 装备组合: 0=无刀无枪, 1=有刀无枪, 2=无刀有枪, 3=有刀有枪
var 技能桶初始化用技能表:Array = 人形怪技能表;
var 技能桶:Object = {};
var 装备技能桶:Object = {};
var 技能桶最大等级限制:Number = 0;
var 技能桶初始化表长度:Number = 技能桶初始化用技能表.length;

// 第一遍：找出最大等级限制
for (var 技能桶i:Number = 0; 技能桶i < 技能桶初始化表长度; 技能桶i++) {
    if (技能桶初始化用技能表[技能桶i].限制 > 技能桶最大等级限制) {
        技能桶最大等级限制 = 技能桶初始化用技能表[技能桶i].限制;
    }
}

// 第二遍：构建等级桶和装备分类桶
var 技能桶当前桶:Array = [];
var 装备桶0:Array = []; // 无刀无枪
var 装备桶1:Array = []; // 有刀无枪
var 装备桶2:Array = []; // 无刀有枪
var 装备桶3:Array = []; // 有刀有枪

for (var 技能桶lv:Number = 1; 技能桶lv <= 技能桶最大等级限制 + 10; 技能桶lv++) {
    for (var 技能桶j:Number = 0; 技能桶j < 技能桶初始化表长度; 技能桶j++) {
        if (技能桶初始化用技能表[技能桶j].限制 == 技能桶lv) {
            var 技能类型:String = 技能桶初始化用技能表[技能桶j].类型;
            技能桶当前桶.push(技能桶j);

            // 根据技能类型分配到不同装备组合桶
            if (技能类型 == "刀技") {
                // 刀技只加到有刀的组合 (1, 3)
                装备桶1.push(技能桶j);
                装备桶3.push(技能桶j);
            } else if (技能类型 == "火器") {
                // 火器只加到有枪的组合 (2, 3)
                装备桶2.push(技能桶j);
                装备桶3.push(技能桶j);
            } else {
                // 通用技能，所有组合都加
                装备桶0.push(技能桶j);
                装备桶1.push(技能桶j);
                装备桶2.push(技能桶j);
                装备桶3.push(技能桶j);
            }
        }
    }
    技能桶[技能桶lv] = 技能桶当前桶.slice(0);
    装备技能桶[技能桶lv] = [装备桶0.slice(0), 装备桶1.slice(0), 装备桶2.slice(0), 装备桶3.slice(0)];
}

_root.主角函数.技能等级桶 = 技能桶;
_root.主角函数.装备技能桶 = 装备技能桶;
_root.主角函数.技能等级桶最大等级 = 技能桶最大等级限制 + 10;

_root.主角函数.初始化可用技能 = function() {
    if (this.佣兵参数 && this.佣兵参数.被动技能) {
        this.被动技能 = this.佣兵参数.被动技能;
    }
    if (this.佣兵参数 && this.佣兵参数.招募技能 != undefined) {
        this.已学技能表 = org.flashNight.arki.scene.WastelandRecruitService.buildRuntimeSkills(this.佣兵参数.招募技能);
        return;
    }

    // 兼容分支：装备生命周期（如九命猫妖初始化）在本函数之前已提前注册 已学技能表 → 跳过随机生成，
    // 防止提前注册的技能表被随机覆盖。原随机业务对未提前注册的单位完全不变。
    if (this.已学技能表 instanceof Array && this.已学技能表.length > 0) {
        return;
    }

    // 类方法与时间轴都可调用此入口；生成输入必须与写入技能表的 this 属于同一单位。
    var 名字:String = this.名字;
    var 等级:Number = this.等级;

    // 缓存 _root 引用，减少链式访问开销
    var 主角函数:Object = _root.主角函数;
    var 技能缓存:Object = _root.技能缓存;
    var 技能点数表:Array = _root.技能点数查找表;

    // 标定中同名单位会跨局复用；定义按实际生成输入分开，运行时冷却逐单位持有。
    var 标定技能隔离:Boolean = (this._arenaCalibrationUnit === true);
    var 有刀:Number = this.刀 ? 1 : 0;
    var 有枪:Number = (this.长枪 || this.手枪 || this.手枪2) ? 2 : 0;
    var 装备组合:Number = 有刀 + 有枪;
    var 技术值:Number = (this.personality && this.personality.技术) ? this.personality.技术 : 0;
    var 缓存键:String = 标定技能隔离
        ? org.flashNight.arki.merc.ArenaSkillCache.makeKey(名字, 等级, 装备组合, 技术值)
        : org.flashNight.arki.merc.ArenaSkillCache.definitionKey(名字, 等级, 装备组合, 技术值);
    // 手写定义只供白名单关卡敌人使用，不污染同名友军或标定缓存。
    var 剧情预设:String = org.flashNight.arki.unit.UnitAI.behavior.StoryHumanoidBehavior.presetKey(this);
    if (剧情预设 != null && 技能缓存[剧情预设] instanceof Array) 缓存键 = 剧情预设;
    if (技能缓存 && 技能缓存[缓存键] != undefined) {
        this.已学技能表 = org.flashNight.arki.merc.ArenaSkillCache.copyForUnit(技能缓存[缓存键]);
        if (标定技能隔离) {
            org.flashNight.arki.merc.ArenaSkillCache.recordInitialState(this, this.已学技能表, 缓存键, true);
        }
        return;
    }

    var 可学技能数:Number = 3 + ((等级 / 5) >> 0); // 位运算替代Math.floor

    // 内联种子初始化
    var 种子:Number = 等级;
    var 名字长度:Number = 名字.length;
    for (var i:Number = 0; i < 名字长度; i++) {
        种子 += 名字.charCodeAt(i);
    }

    // 线性同余生成器常量（内联使用，避免闭包）
    var LCG_A:Number = 1664525;
    var LCG_C:Number = 1013904223;
    var LCG_M:Number = 4294967296;

    // 调用函数获取技能点数（内部已处理查表和超范围计算）
    // 技术维度加成：0技术=1倍基准，满技术=2倍，线性插值
    var 技能点总数:Number = _root.计算技能点数总和(等级);
    if (this.personality && this.personality.技术) {
        技能点总数 = Math.round(技能点总数 * (1 + this.personality.技术));
    }
    var 技能表:Array = 主角函数.人形怪技能表;

    // 从预处理的装备技能桶直接获取可用技能索引（已按装备类型过滤）
    var 桶最大等级:Number = 主角函数.技能等级桶最大等级;
    var 查询等级:Number = 等级 > 桶最大等级 ? 桶最大等级 : 等级;
    var 预过滤索引:Array = 主角函数.装备技能桶[查询等级][装备组合];

    // 复制一份用于随机抽取（避免修改原数组）
    var 可用技能表:Array = 预过滤索引.slice(0);

    var 可用技能强化表:Array = [];
    this.已学技能表 = [];
    var 可用长度:Number;
    var 随机索引:Number;
    var 最后索引:Number;
    var 原始技能:Object;
    var 点数:Number;

    // 从符合条件的技能中随机选择技能
    while (可学技能数 > 0 && (可用长度 = 可用技能表.length) > 0) {
        // 内联随机数生成
        种子 = (LCG_A * 种子 + LCG_C) % LCG_M;
        随机索引 = (种子 / LCG_M * 可用长度) >> 0;

        // 内联交换删除
        var 待检测技能索引:Number = 可用技能表[随机索引];
        最后索引 = 可用长度 - 1;
        if (随机索引 != 最后索引) {
            可用技能表[随机索引] = 可用技能表[最后索引];
        }
        可用技能表.pop();

        原始技能 = 技能表[待检测技能索引];
        点数 = 原始技能.点数;

        if (技能点总数 >= 点数) {
            // 内联显式属性拷贝
            可用技能强化表.push({
                技能名: 原始技能.技能名,
                点数: 点数,
                冷却: 原始技能.冷却,
                消耗: 原始技能.消耗,
                限制: 原始技能.限制,
                距离min: 原始技能.距离min,
                距离max: 原始技能.距离max,
                类型: 原始技能.类型,
                功能: 原始技能.功能,
                技能等级: 1,
                上次使用时间: NaN
            });
            可学技能数--;
            技能点总数 -= 点数;
        }
    }

    var 待强化技能:Object;
    var 强化点数:Number;

    // 随机分配技能点，用于提升技能等级
    while (技能点总数 > 0 && (可用长度 = 可用技能强化表.length) > 0) {
        // 内联随机数生成
        种子 = (LCG_A * 种子 + LCG_C) % LCG_M;
        随机索引 = (种子 / LCG_M * 可用长度) >> 0;

        待强化技能 = 可用技能强化表[随机索引];
        强化点数 = 待强化技能.点数;

        if (技能点总数 >= 强化点数 && 待强化技能.技能等级 < 10) {
            待强化技能.技能等级 += 1;
            技能点总数 -= 强化点数;
        } else {
            // 内联交换删除并添加到已学技能表
            最后索引 = 可用长度 - 1;
            if (随机索引 != 最后索引) {
                可用技能强化表[随机索引] = 可用技能强化表[最后索引];
            }
            this.已学技能表.push(待强化技能);
            可用技能强化表.pop();
        }
    }

    // 将剩余的技能添加到技能表
    var 强化表长度:Number = 可用技能强化表.length;
    for (var i:Number = 0; i < 强化表长度; i++) {
        this.已学技能表.push(可用技能强化表[i]);
    }

    技能缓存[缓存键] = org.flashNight.arki.merc.ArenaSkillCache.copyForUnit(this.已学技能表);
    if (标定技能隔离) {
        org.flashNight.arki.merc.ArenaSkillCache.recordInitialState(this, this.已学技能表, 缓存键, false);
    }
};

// 两个挂接入口共享标量移动算法；玩家专有观察/飞行返回不扩散到佣兵。
_root.主角函数.行走_玩家 = function() {
    _root.主角函数.行走公共体(this, true);
};
_root.主角函数.行走 = function() {
    _root.主角函数.行走公共体(this, false);
};
_root.主角函数.行走公共体 = function(self:MovieClip, isPlayer:Boolean):Void {
    if (_root.暂停 === true || _root.gameworld.__combatAdmitted === false) return;
    if (self.__cf6TraversalOwner!==undefined || self.__cf6ElevatorPoseOwner!==undefined || self.__cf6VehicleOwner!==undefined) return;
    // 炮台只在进入时固定姿态。技能、击倒等接管后不能被行走逻辑写回站立。
    if (self.__d12TurretRooted === true) return;
    if (isPlayer && self.飞行浮空) {
        org.flashNight.arki.scene.StageRunSession.observeMovementDecision(self, false, "flying");
        return;
    }
    if (isPlayer) self._rotation = 0;
    self.移动射击倒退 = false;

    var rightMove:Boolean = self.右行;
    var leftMove:Boolean = self.左行;
    var upMove:Boolean = self.上行;
    var downMove:Boolean = self.下行;
    var man:Object = self.man;
    var isReloading:Boolean = man.换弹标签 === true
        || man.reloadFrameControlActive === true || man.reloadFrameControlRequest === true;
    var fireIntent:Boolean = !!(self.动作A || self.动作B);
    var firing:Boolean = org.flashNight.arki.unit.Action.Shoot.ShootCore.isAnyShooting(self);
    var mode:String = self.攻击模式;
    var firearm:Boolean = mode == "长枪" || mode == "手枪" || mode == "手枪2" || mode == "双枪";
    var aimActive:Boolean = firearm ? (fireIntent || firing || self.射击最大后摇中 === true)
        : (firing && (fireIntent || self.射击最大后摇中 === true));
    var restrictMovement:Boolean = isReloading || aimActive;
    if (restrictMovement) {
        if (!self.移动射击) rightMove = leftMove = false;
        if (!self.上下移动射击) upMove = downMove = false;
    }
    if (isPlayer) {
        org.flashNight.arki.scene.StageRunSession.observeMovementDecision(self, upMove,
            restrictMovement && !self.上下移动射击 ? (isReloading ? "reloading" : "shooting_recovery") : "movement_gate_open");
    }

    var isPistolMode:Boolean = mode == "双枪" || mode == "手枪" || mode == "手枪2";
    var hasGunExpert:Boolean = (self.被动技能.枪弹专家 && self.被动技能.枪弹专家.启用) ? true : false;
    var allowRunReload:Boolean = man.__allowRunReload === true || (isPistolMode && hasGunExpert);
    var allowRunShoot:Boolean = man.__allowRunShoot === true && (!isReloading || allowRunReload);
    // Shift/强制奔跑是采样权威；换弹和瞄准只降级本次移动，不能写回输入。
    var effectiveRun:Boolean = self.强制奔跑 && (!isReloading || allowRunReload) && (!aimActive || allowRunShoot);
    // 仅有移动射击时允许鼠标朝向与横移分离。悬停不阻止奔跑，也不制造射击意图。
    var mouseFacing:Boolean = isPlayer && firearm && !effectiveRun && !isReloading
        && self.__tacticalAimSession!=null && self.__tacticalAimSession.mouseFacing===true
        && self.__tacticalAimSession.poseToken===man.__gunPoseToken;
    var lockFacing:Boolean = self.移动射击 && (firearm ? (aimActive || mouseFacing) : firing);
    var isWalking:Boolean = !effectiveRun && ((isReloading && !allowRunReload) || (aimActive && !allowRunShoot) || self.状态 != mode + "跑");
    // 只有待雇地面 NPC 挂接此执行器。普通路径只增加一次字段读取和分支。
    // 换弹/瞄准或玩家接管交回现役流程；不借导航改变移动射击的速度和朝向规则。
    var groundNavigation:Object = self.__groundNavigation;
    if (groundNavigation != null) {
        if (restrictMovement || isPlayer) {
            groundNavigation.stop(self, "combat-or-player-input");
        } else {
            var groundFrame:Number = _root.server.gameFrame;
            var groundSpeedX:Number = isWalking ? self.行走X速度 : self.跑X速度;
            var groundSpeedZ:Number = isWalking ? self.行走Y速度 : self.跑Y速度;
            var groundRawMask:Number = (self.左行 ? 1 : 0) | (self.右行 ? 2 : 0)
                | (self.上行 ? 4 : 0) | (self.下行 ? 8 : 0);
            // 已过上方真实许可门；此分支无换弹/瞄准限制，四向均可提交。
            var groundMask:Number = groundNavigation.prepare(self, groundRawMask, 15,
                groundSpeedX, groundSpeedZ, groundFrame);
            if (groundMask < 0) return;
            rightMove = (groundMask & 2) != 0;
            leftMove = (groundMask & 1) != 0;
            upMove = (groundMask & 4) != 0;
            downMove = (groundMask & 8) != 0;
            if (rightMove || leftMove || upMove || downMove) {
                var groundDir:String = rightMove ? "右" : (leftMove ? "左" : null);
                if (groundDir != null) {
                    self.方向改变(groundDir);
                    self.移动(groundDir, groundSpeedX);
                }
                if (downMove) self.移动("下", groundSpeedZ);
                else if (upMove) self.移动("上", groundSpeedZ);
                // 状态改变可能卸载当前时间轴执行上下文，反馈必须先完成。
                groundNavigation.observe(self, groundMask, groundFrame);
                self.状态改变(mode + (isWalking ? "行走" : "跑"));
            } else {
                groundNavigation.observe(self, 0, groundFrame);
                self.状态改变(mode + "站立");
            }
            return;
        }
    }
    if (rightMove || leftMove || upMove || downMove) {
        var moveDir:String = rightMove ? "右" : (leftMove ? "左" : null);
        if (moveDir != null) {
            if (!lockFacing) self.方向改变(moveDir);
            var backwardShoot:Boolean = lockFacing && moveDir != self.方向;
            if (backwardShoot && allowRunShoot) isWalking = true;
            self.移动(moveDir, isWalking ? self.行走X速度 : self.跑X速度);
            self.移动射击倒退 = backwardShoot;
        }
        if (downMove) self.移动("下", isWalking ? self.行走Y速度 : self.跑Y速度);
        else if (upMove) self.移动("上", isWalking ? self.行走Y速度 : self.跑Y速度);
        self.状态改变(mode + (isWalking ? "行走" : "跑"));
    } else {
        self.状态改变(mode + "站立");
    }
};

_root.主角函数.人物暂停 = function() {
    this.上键 = 0;
    this.下键 = 0;
    this.左键 = 0;
    this.右键 = 0;
    this.A键 = 0;
    this.B键 = 0;
    this.C键 = 0;
    this.切换武器键 = 0;
    this.技能键 = 0;
    this.物品键 = 0;
    this.闪避键 = 0;
    this.菜单键 = 0;
};

_root.主角函数.获取键值 = function() {
    this.上键 = _root.上键;
    this.下键 = _root.下键;
    this.左键 = _root.左键;
    this.右键 = _root.右键;
    this.A键 = _root.A键;
    this.B键 = _root.B键;
    this.C键 = _root.C键;
    this.切换武器键 = _root.切换武器键;
    this.技能键 = null;
    this.物品键 = null;
    this.闪避键 = null;
    this.菜单键 = null;
};

_root.主角函数.根据等级初始数值 = function(等级值) {
    this.hp基本满血值 = _root.根据等级计算值(this.hp_min, this.hp_max, 等级值);
    this.mp基本满血值 = _root.根据等级计算值(this.mp_min, this.mp_max, 等级值);
    this.hp满血值 = this.hp基本满血值 + this.hp满血值装备加层;
    this.mp满血值 = this.mp基本满血值 + this.mp满血值装备加层;
    this.空手攻击力 = _root.根据等级计算值(this.空手攻击力_min, this.空手攻击力_max, 等级值);
    this.基本防御力 = _root.根据等级计算值(this.基本防御力_min, this.基本防御力_max, 等级值);
    this.防御力 = this.基本防御力 + this.装备防御力;
    this.躲闪率 = _root.根据等级计算值(this.躲闪率_min, this.躲闪率_max, 等级值, true, true); // 允许小数，且在60级后不再增长防止出现小于1的躲闪率
    this.基础躲闪率 = this.躲闪率;
    _root.刷新人物装扮(this._name);
};

_root.主角函数.非主角外观刷新 = function() {
    _root.刷新人物装扮(this._name);
};


_root.主角函数.移动 = function(移动方向, 速度) {
    if (this.飞行浮空)
        return;

    // 浮空状态下，上/下使用跳跃移动
    if (this.浮空) {
        // 使用 2.5D 跳跃移动（跳跃状态传 true）
        Mover.move25D(this, 移动方向, 速度);
        return;
    }

    // 其他情况采用常规 2D 移动
    Mover.move2D(this, 移动方向, 速度);

/*
   if(_root.调试模式) {
   var point:Vector = new Vector(this._x, this._y);
   _root.collisionLayer.localToGlobal(point);
   _root.gameworld.globalToLocal(point)
   EffectSystem.Effect("调试用定位", point.x, point.y, 100, true);
   }
 */
};

_root.主角函数.攻击时移动 = function(慢速度, 快速度) {
    if (this._name != _root.控制目标 || isNaN(快速度)) {
        Mover.move2D(this, this.方向, 慢速度);
        return;
    }

    var func:Function = 快速度 > 100 ? Mover.move2D : Mover.move2DStrict;
    if (this.右行)
        func(this, "右", 快速度);
    else if (this.左行)
        func(this, "左", 快速度);
    else
        Mover.move2D(this, this.方向, 慢速度);
}

_root.主角函数.严格移动 = function(移动方向, 速度) {
    Mover.move2DStrict(this, 移动方向, 速度);
};

_root.主角函数.跳跃上下移动 = function(移动方向, 速度) {
    // 调用 Mover.move25D，跳跃状态传 true
    Mover.move25D(this, 移动方向, 速度);
};

_root.主角函数.强制移动 = function(移动方向, 速度) {
    // 调用 2.5D 移动
    Mover.move25D(this, 移动方向, 速度);
};


// 保持全局引用
_root.移动 = _root.主角函数.移动;


_root.主角函数.被击移动 = function(移动方向, 速度, 摩擦力) {
    移动钝感硬直(_root.钝感硬直时间);
    减速度 = 摩擦力;
    speed = 速度;
    if (移动方向 === "右") {
        this.onEnterFrame = function() {
            if (硬直中 == false) {
                speed -= 减速度;
                this.移动("右", speed);
                if (speed <= 0) {
                    delete this.onEnterFrame;
                }
            }
        };
    } else {
        this.onEnterFrame = function() {
            if (硬直中 == false) {
                speed -= 减速度;
                this.移动("左", speed);
                if (speed <= 0) {
                    delete this.onEnterFrame;
                }
            }
        };
    }
};


_root.主角函数.拾取 = function() {
    if (_root.gameworld.__combatAdmitted === false) return;
    if (this.hp > 0 && this.状态 != "技能" && this.状态 != "战技") {
        // 物品已由拾取管理器到账。离地时保留当前动作及其下落来源，地面拾取继续播放原姿势。
        var risingJump:Boolean = this.__air.sources.jumpFloat != undefined && this.垂直速度 < 0;
        if (org.flashNight.arki.unit.UnitComponent.Routing.RoutingLifecycleCore.shouldApplyFloat(this._y, this.Z轴坐标, risingJump)) return;
        this.状态改变("拾取");
    }
};

_root.主角函数.跳 = function() {
    if (_root.gameworld.__combatAdmitted === false) return false;
    if (org.flashNight.arki.unit.Action.Huofeng.HuofengInput.locked(this)) return false;
    // 判断是否飞行浮空状态
    if (this.飞行浮空) {
        return;
    }

    // 如果当前状态已是跳，就取消后续初始化
    var 跳跃状态名 = 攻击模式 + "跳";
    if (状态 === 跳跃状态名) {
        return;
    }

    // 根据状态设置跳跃速度
    if (状态 === 攻击模式 + "站立") {
        跳横移速度 = 0;
        跳跃中移动速度 = 行走X速度;
            // _root.服务器.发布服务器消息("跳跃起始状态：站立 → 跳横移速度 = 0, 跳跃中移动速度 = " + 行走X速度);
    } else if (状态 === 攻击模式 + "行走") {
        跳横移速度 = 行走X速度;
        跳跃中移动速度 = 行走X速度;
            // _root.服务器.发布服务器消息("跳跃起始状态：行走 → 跳横移速度 = " + 行走X速度);
    } else if (状态 === 攻击模式 + "跑") {
        跳横移速度 = 跑X速度;
        跳跃中移动速度 = 跑X速度;
            // _root.服务器.发布服务器消息("跳跃起始状态：跑 → 跳横移速度 = " + 跑X速度);
    } else {
        // _root.服务器.发布服务器消息("未知状态，未设置跳跃速度");
    }

    // 判断左右方向
    if (this.右行) {
        跳跃中左右方向 = "右";
    } else if (this.左行) {
        跳跃中左右方向 = "左";
    } else {
        跳跃中左右方向 = "无";
    }

    // _root.服务器.发布服务器消息("跳跃中左右方向: " + 跳跃中左右方向);

    // 判断上下方向
    if (this.上行) {
        跳跃中上下方向 = "上";
    } else if (this.下行) {
        跳跃中上下方向 = "下";
    } else {
        跳跃中上下方向 = "无";
    }
    // _root.服务器.发布服务器消息("跳跃中上下方向: " + 跳跃中上下方向);

    // 设置动画播放状态
    this.动画是否正在播放 = true;

    // 变更状态
    var 新状态 = 攻击模式 + "跳";
    状态改变(新状态);

    // 重力处理由各跳跃状态的 XML 负责：
    // - 空手跳：onClipEvent (load) 调用 _parent.启动跳跃浮空(this) 启动定时器
    // - 兵器跳：onClipEvent (enterFrame) 内置完整的重力逻辑
    // 不在此处调用，避免与 XML 重复初始化导致坐标偏移
};

/**
 * 估算落地所需帧数
 * 使用数值模拟逐帧计算，直到位置超过地面
 *
 * @param 高度差:Number 当前位置到地面的距离（Z轴坐标 - _y）
 * @param 垂直速度:Number 当前垂直速度
 * @param 重力加速度:Number 重力加速度
 * @return Number 预估落地帧数（最大返回100，避免死循环）
 */
_root.主角函数.估算落地帧数 = function(高度差:Number, 垂直速度:Number, 重力加速度:Number):Number {
    var y:Number = 0; // 相对于当前位置
    var v:Number = 垂直速度;
    var 帧数:Number = 0;
    var 最大帧数:Number = 100;

    while (y < 高度差 && 帧数 < 最大帧数) {
        y += v;
        v += 重力加速度;
        帧数++;
    }

    return 帧数;
};

/**
 * 启动跳跃浮空控制（使用 EnhancedCooldownWheel 定时器管理）
 * 统一管理跳跃状态的重力更新和落地检测，与技能浮空系统兼容
 *
 * @param man:MovieClip 跳跃状态的 man 剪辑
 */
_root.主角函数.启动跳跃浮空 = function(man:MovieClip):Void {
    var unit:MovieClip = this;

    // 先判断是否在空中（在设置浮空标记之前判断）
    var 原本在空中:Boolean = (unit.浮空 == true) || (unit._y < unit.Z轴坐标 - 0.5);

    // 初始化 man 的本地变量
    man.跳跃移动倍率 = 1;
    man.落地 = false;
    man.坠地中 = false;

    // 处理技能浮空/空中进入/temp_y/正常起跳
    if (unit.技能浮空 == true) {
        // enableDoubleJump=true 时：二段跳特性，重新设置起跳速度
        unit.技能浮空 = false;
        delete unit.__preserveFloatFlagOnUnload;
        unit.垂直速度 = unit.起跳速度; // 关键：重新赋予向上的速度
        unit.起始Y = unit.Z轴坐标;
        // 二段跳：从头播放动画（包含翻滚效果）
    } else if (原本在空中 || unit.temp_y > 0) {
        // 空中进入跳跃（非二段跳）：跳过翻滚动画，自然衔接
        man.gotoAndPlay("跳跃状态");
        unit.起始Y = unit.Z轴坐标;
    } else {
        // 正常起跳：设置起跳速度，从头播放动画
        unit.垂直速度 = unit.起跳速度;
        unit.起始Y = unit.Z轴坐标;
    }

    // 设置浮空标记（在判断完成后设置）
    unit.浮空 = true;
    // 清理 temp_y，避免影响后续跳跃
    unit.temp_y = 0;

    // 清理旧实现遗留任务（防止重复/并发写入）
    if (unit.__跳跃浮空任务ID != null) {
        EnhancedCooldownWheel.I().removeTask(unit.__跳跃浮空任务ID);
        unit.__跳跃浮空任务ID = null;
    }

    // 清理技能浮空旧任务（如果有，避免冲突）
    if (unit.__技能浮空任务ID != null) {
        EnhancedCooldownWheel.I().removeTask(unit.__技能浮空任务ID);
        unit.__技能浮空任务ID = null;
    }

    // 卸载钩子标识这一轮跳跃。同一 man 内重新登记来源仍归这次卸载处理。
    if (man.onUnload == undefined || man.onUnload !== unit.__jumpUnload) {
        var unitRef:MovieClip = unit;

        // 设置 onUnload 清理
        var prevOnUnload:Function = man.onUnload;
        var unloadJump:Function = function() {
            if (prevOnUnload) prevOnUnload.apply(this);
            if (unitRef.__jumpUnload !== unloadJump) return;
            delete unitRef.__jumpUnload;
            this.坠地中 = false;
            unitRef.浮空 = false;
            unitRef.刚体 = false;
            // 清理跳跃浮空（控制器）
            if (_root.空中控制器 != undefined) {
                _root.空中控制器.关闭跳跃浮空(unitRef);
            }
            // 清理跳跃浮空旧任务（兼容）
            if (unitRef.__跳跃浮空任务ID != null) {
                EnhancedCooldownWheel.I().removeTask(unitRef.__跳跃浮空任务ID);
                unitRef.__跳跃浮空任务ID = null;
            }
        };
        unit.__jumpUnload = unloadJump;
        man.onUnload = unloadJump;
    }

    // 接入单位级空中控制器：统一纵向物理
    if (_root.空中控制器 != undefined) {
        // 跳跃状态应接管自然落地
        _root.空中控制器.关闭自然落地(unit);
        _root.空中控制器.启用跳跃浮空(unit, man);
    }
};


_root.主角函数.冲击 = function() {
    if (_root.gameworld.__combatAdmitted === false) return;
    状态改变(攻击模式 + "冲击");
};

_root.主角函数.攻击 = function(request:Object) {
    if (_root.gameworld.__combatAdmitted === false) return;
    //适配移动射击
    var 当前攻击模式:String = this.攻击模式;
    if (当前攻击模式 === "长枪" || 当前攻击模式 === "双枪" || 当前攻击模式 === "手枪" || 当前攻击模式 === "手枪2") {
        if (!this.移动射击 && this.状态 != 当前攻击模式 + "站立") {
            this.状态改变(当前攻击模式 + "站立");
        } else if (this.移动射击 && this.状态 === 当前攻击模式 + "跑" && this.man.__allowRunShoot !== true) {
            this.状态改变(当前攻击模式 + "行走");
        }

        this.man.开始射击(request);
    } else {
        this.状态改变(当前攻击模式 + "攻击");
    }
};

_root.主角函数.方向改变 = function(新方向) {
    if (this.锁定方向)
        return;
    //加上飞行浮空的判断
    if (this.飞行浮空)
        return;

    // This function is installed on each unit from asLoader. Qualify instance
    // fields so direction changes cannot resolve into the loader/root scope.
    this.旧方向 = this.方向;
    if (新方向 === "右") {
        this.方向 = "右";
        this._xscale = this.myxscale;
        this.新版人物文字信息._xscale = 100;
    } else if (新方向 === "左") {
        this.方向 = "左";
        this._xscale = -this.myxscale;
        this.新版人物文字信息._xscale = -100;
    }
};


_root.主角函数.动画完毕 = function() {
    this.技能名 = null;
    if (this.hp <= 0) {
        this.状态改变("血腥死");
        return;
    }
    // 跳跃时间轴可能提前发出结束通知。仍由 jumpFloat 推进时，等它贴地后再进入跑／站立。
    if ((this.状态 === "空手跳" || this.状态 === "兵器跳") && !this.技能浮空
            && this.__air.sources.jumpFloat != undefined
            && isFinite(this.Z轴坐标) && this._y < this.Z轴坐标 - _root.空中控制器._TOL) {
        return;
    }
    if (this.状态 === this.攻击模式 + "跳" && 跳横移速度 === 跑X速度 && (this.左行 || this.右行 || this.上行 || this.下行)) {
        this.状态改变(this.攻击模式 + "跑");
        return;
    }
    // 技能浮空检查：使用单位级别的技能浮空标记
    if (this.技能浮空) {
        // _root.是否阴影 = true;
        var wantsDoubleJump:Boolean = (this.__preserveFloatFlagOnUnload == "技能浮空");

        // 喷气背包飞行期间：持枪状态没有对应“跳”分支，保持在持枪站立以继续射击/飞行
        if (this.飞行浮空 && (this.攻击模式 === "长枪" || this.攻击模式 === "双枪" || this.攻击模式 === "手枪" || this.攻击模式 === "手枪2")) {
            // 兼容 enableDoubleJump：不切换到跳跃状态，但仍给予一次上升冲量（相当于“空中二段助推”）
            if (wantsDoubleJump) {
                this.垂直速度 = this.起跳速度;
                this.起始Y = this.Z轴坐标;
                // 立即消耗标记，避免重复触发
                delete this.__preserveFloatFlagOnUnload;
            }
            this.技能浮空 = false;
            this.状态改变(this.攻击模式 + "站立");
            return;
        }

        // 兵器跳（原版主角-男兵器跳 load 未重置垂直速度）
        // 这里提前补一次起跳速度，确保 enableDoubleJump 的二段跳有高度
        if (wantsDoubleJump && this.攻击模式 === "兵器") {
            this.垂直速度 = this.起跳速度;
            this.起始Y = this.Z轴坐标;
        }

        if (this.攻击模式 === "空手" || this.攻击模式 === "兵器") {
            this.状态改变(this.攻击模式 + "跳");
            return;
        } else {
            this.状态改变("空手跳");
            return;
        }
    }
    this.状态改变(this.攻击模式 + "站立");
    this.aabbCollider.updateFromUnitArea(this);
};

_root.主角函数.硬直 = function(目标, 时间) {
    if (this.stiffID != null)
        return;
    var 自机:Object = this; // 在外部保存对当前对象的引用
    var tempo:Object = 目标.__attackTempo;
    目标.stop();

    this.stiffID = EnhancedCooldownWheel.I().addTask(function() {
        自机.stiffID = null;
        if (tempo == null && 目标.__attackTempo == null) 目标.play();
        else org.flashNight.arki.unit.Action.Melee.BasicAttackClock.resume(MovieClip(自机), 目标, tempo);
    }, 时间, 1);

    if (_root.控制目标 === this._name && this.浮空) {
        if (this.垂直速度 > -1 && this.状态 != "技能" && !this.man.坠地中) {
            if (this.状态 == "空手跳" && this.被动技能.拳脚攻击 && this.被动技能.拳脚攻击.启用) {
                this.垂直速度 = -9;
                if (!isNaN(this.man.反作用力速度)) {
                    this.垂直速度 = this.man.反作用力速度;
                }
            } else if (this.状态 == "兵器跳" && this.被动技能.刀剑攻击 && this.被动技能.刀剑攻击.启用) {
                this.垂直速度 = -9;
            }
        } else if (this.垂直速度 > -1 && this.getSmallState() == "龙斩中") {
            this.垂直速度 = -5;
        } else if (this.垂直速度 > -10 && this.getSmallState() == "踩人中") {
            this.垂直速度 = -15;
        } else if (this.垂直速度 > -10 && this.getSmallState() == "凶斩中") {
            this.垂直速度 = -16;
        } else if (this.垂直速度 > -10 && this.getSmallState() == "瞬步斩一段中") {
            this.垂直速度 = -13;
        } else if (this.垂直速度 > -10 && this.getSmallState() == "六连中") {
            this.垂直速度 = -0;
        } else if (this.垂直速度 > -10 && this.getSmallState() == "拔刀术中") {
            this.垂直速度 = -0;
        }
        if (this.飞行浮空 && this.状态.indexOf("跳") == -1) {
            if (this.flySpeed < 3 && this.getSmallState() == "踩人中") {
                this.flySpeed = 3;
            } else if (this.flySpeed < 3 && this.getSmallState() == "凶斩中") {
                this.flySpeed = 3;
            } else if (this.flySpeed < 3 && this.getSmallState() == "瞬步斩一段中") {
                this.flySpeed = 3;
            }
        }
    }
};
_root.主角函数.移动钝感硬直 = function(时间) {
    if (this.knockStiffID != null)
        return;
    var 自机:Object = this; // 在外部保存对当前对象的引用

    this.硬直中 = true;
    this.knockStiffID = EnhancedCooldownWheel.I().addTask(function() {
        自机.knockStiffID = null;
        自机.硬直中 = false;
    }, 时间, 1);
};

// 切手技统一入口：时间轴只传定位器与形态名，公式由持久类集中维护。
_root.主角函数.执行切手技 = function(定位器:MovieClip, 形态:String):Void {
    org.flashNight.arki.unit.Action.Melee.SwitchStrikeCore.shoot(定位器, 形态);
};

//切换武器
_root.主角函数.攻击模式切换 = function(模式) {
    if (模式 == "长枪" && !CfxAncientTurretPatch.canSwitchToLongGun(this)) return false;
    if (org.flashNight.arki.unit.Action.Huofeng.HuofengInput.locked(this)) return false;
    var previousAttackMode:String = this.攻击模式;
    var previousSwitchSerial:Number = this.__attackModeSwitchSerial | 0;
    if (this.飞行浮空 && this._name === _root.控制目标) {
        this.存储当前飞行状态("切换武器");
    }
    // 「手枪1」是键3长按切枪的直选意图（2026-11-27）：与「手枪」的区别在于绕过双持合成双枪语义；
    // 顶层加成读取一并排除，落到分支内按「手枪」名读。
    if (模式 != "手枪" && 模式 != "手枪1") {
        this.根据模式重新读取武器加成(模式);
    }
    if (模式 === "空手") {
        this.攻击模式 = 模式;
        // 主角-牛仔的切换攻击元件仅含长枪/双枪标签，空手与单持手枪直入对应站立帧避免串回长枪站立（#579）
        this.状态改变(this.兵种 == "主角-牛仔" ? "空手站立" : "攻击模式切换");
    }
    if (模式 === "手雷" && this.手雷) {
        if (this.是否允许发送联机数据 != true) {
            this.攻击模式 = 模式;
            this.状态改变("攻击模式切换");
        }
    }
    if (模式 === "长枪" && this.长枪) {
        this.攻击模式 = 模式;
        this.状态改变("攻击模式切换");
    }
    if (模式 === "兵器" && this.刀) {
        this.攻击模式 = 模式;
        this.状态改变("攻击模式切换");
    }
    if (模式 === "手枪") {
        if (this.手枪2 && this.手枪) {
            this.攻击模式 = "双枪";
            this.根据模式重新读取武器加成("手枪2");
            this.根据模式重新读取武器加成("手枪");
            this.状态改变("攻击模式切换");
        } else if (this.手枪) {
            this.攻击模式 = "手枪";
            this.根据模式重新读取武器加成("手枪");
            this.状态改变(this.兵种 == "主角-牛仔" ? "手枪站立" : "攻击模式切换");
        } else if (this.手枪2) {
            this.攻击模式 = "手枪2";
            this.根据模式重新读取武器加成("手枪2");
            this.状态改变(this.兵种 == "主角-牛仔" ? "手枪2站立" : "攻击模式切换");
        }
    }
    // 手枪1 直选分支（键3长按切枪配套）：双持状态长按键3 可单独持握手枪1，
    // 运行时攻击模式仍为「手枪」（仅持手枪1 一路开火，普通射击/搓招均按现有单枪门控收口）
    if (模式 === "手枪1") {
        if (this.手枪) {
            this.攻击模式 = "手枪";
            this.根据模式重新读取武器加成("手枪");
            this.状态改变(this.兵种 == "主角-牛仔" ? "手枪站立" : "攻击模式切换");
        }
    }
    // 手枪2 直选分支（2026-11-27 键3切枪配套）：双持状态长按键3 可单独持握手枪2，
    // 此时仅手枪2 一路可开火（普通射击由 ShootInitCore 的模式硬门收口，搓招由启用枪路旗标收口）
    if (模式 === "手枪2") {
        if (this.手枪2) {
            this.攻击模式 = 模式;
            this.根据模式重新读取武器加成("手枪2");
            this.状态改变(this.兵种 == "主角-牛仔" ? "手枪2站立" : "攻击模式切换");
        }
    }
    // AI DPS 缓存失效：攻击模式切换 → 跨模式毒合成 / 伤害类型等都变
    org.flashNight.arki.unit.PlayerInfoProvider.invalidateDpsCache(this);
    // 成功切换后发布一次；整备消费者只在事件上提交弹药，不轮询或借用换弹计时。
    if (this.攻击模式 !== previousAttackMode && this.dispatcher
            && (this.__attackModeSwitchSerial | 0) == previousSwitchSerial) {
        this.__attackModeSwitchSerial = (previousSwitchSerial + 1) | 0;
        this.dispatcher.publish("attackModeChanged", this, previousAttackMode, this.攻击模式);
    }

    if (_root.控制目标 === this._name) {
        _root.玩家信息界面.刷新攻击模式(this.攻击模式);
    }

};


_root.主角函数.根据模式重新读取武器加成 = function(模式) {
    // 双枪模式下单位通用面板展示以主手为准；单发子弹通过 ShootInitCore 按槽位独立投影，避免跨手串台
    var modeKey = (模式 === "双枪") ? (this.手枪 ? "手枪" : (this.手枪2 ? "手枪2" : "双枪")) : 模式;
    if (this[modeKey + "伤害类型"]) {
        this.伤害类型 = this[modeKey + "伤害类型"] || "物理";
    } else {
        this.伤害类型 = this.基础伤害类型 || "物理";
    }
    if (this[modeKey + "魔法伤害属性"]) {
        this.魔法伤害属性 = this[modeKey + "魔法伤害属性"];
    } else {
        this.魔法伤害属性 = this.基础魔法伤害属性
    }
    if (this[modeKey + "毒"]) {
        this.毒 = this.基础毒 + this[modeKey + "毒"];
    } else {
        this.毒 = this.基础毒;
    }
    if (this[modeKey + "吸血"]) {
        this.吸血 = this.基础吸血 + this[modeKey + "吸血"];
    } else {
        this.吸血 = this.基础吸血;
    }
    if (this[modeKey + "击溃"]) {
        this.击溃 = this.基础击溃 + this[modeKey + "击溃"];
    } else {
        this.击溃 = this.基础击溃;
    }
    if (this[modeKey + "命中加成"]) {
        this.命中加成 = this.基础命中加成 + this[modeKey + "命中加成"];
    } else {
        this.命中加成 = this.基础命中加成;
    }
    if (this[modeKey + "暴击"]) {
        this.暴击 = this[modeKey + "暴击"];
    } else {
        this.暴击 = undefined;
    }
    // 斩杀 = 非武器装备(项链/防具等)的基础斩杀 + 当前武器模式斩杀；字段缺失时按 0 处理，避免 undefined 参与运算得到 NaN
    this.斩杀 = (this.基础斩杀 ? Number(this.基础斩杀) : 0) + (this[modeKey + "斩杀"] ? Number(this[modeKey + "斩杀"]) : 0);
    if (!isFinite(Number(this.基础命中率)) || Number(this.基础命中率) <= 0) {
        var fallbackHitRate = Number(this.命中率);
        var defaultHitRate = isFinite(Number(DodgeHandler.DEFAULT_HIT_RATE)) ? Number(DodgeHandler.DEFAULT_HIT_RATE) : 10;
        this.基础命中率 = (isFinite(fallbackHitRate) && fallbackHitRate > 0) ? fallbackHitRate : defaultHitRate;
    }
    if (!isFinite(Number(this.命中加成))) {
        this.命中加成 = 0;
    }
    this.命中率 = Math.max(this.基础命中率 * (1 + this.命中加成 / 100), DodgeHandler.HIT_RATE_LIMIT);
}

_root.主角函数.按键控制攻击模式 = function() {
    var input:Object = _root.GameInput;
    var passive:Boolean = input != null && input.passiveActive === true;
    if (passive && (!input.isInputCurrent(this.__键3输入代, this.__键3取消序, this.__键3输入配置)
            || !input.isCurrentActor(this) || this.__键3输入码 !== _root.键3)) {
        _root.主角函数.取消键3输入.call(this);
        this.__键3取消序 = input.cancelSerial;
        this.__键3输入代 = input.getKeyboardEpoch();
        this.__键3输入配置 = input.configInc;
        this.__键3输入码 = _root.键3;
    }
    if (_root.gameworld.__combatAdmitted === false) return;
    if(this.__cf6TraversalOwner!==undefined || this.__cf6ElevatorPoseOwner!==undefined || this.__cf6VehicleOwner!==undefined) return;
    if (passive && (!input.isInputAdmitted() || !input.isCurrentActor(this))) return;
    var harness:Object = !passive && _root._agentHarnessActive === true ? _root._agentHarnessBridge : null;
    var key3Press:Number = passive ? input.getActorPress(this, _root.键3) : 0;
    var key3Down:Boolean = passive ? key3Press > 0 : (Key.isDown(_root.键3) || (harness && harness.isKeyDown(_root.键3)));
    if (passive && key3Down && this.__键3按住中 && key3Press !== this.__键3按下序)
        _root.主角函数.取消键3输入.call(this);
    if (_root.当前玩家总数 == 1) {
        if (Key.isDown(_root.键1) || (harness && harness.isKeyDown(_root.键1))) {
            this.攻击模式切换("空手");
        } else if (Key.isDown(_root.键2) || (harness && harness.isKeyDown(_root.键2))) {
            this.攻击模式切换("兵器");
        } else if (key3Down) {
            this.__键3按下序 = key3Press;
            // 键3（2026-11-27 边沿+时长判定，#579 调整）：短按=双枪（单持回落不变），长按=双持时非手枪模式直切手枪1、手枪系内 手枪1↔手枪2 循环
            // 注意：初始化玩家模板 只按固定名单复制方法到单位，键3辅助函数不在名单上，
            // 必须经 _root.主角函数 绝对路径调度（否则真实单位上 this.键3攻击模式判定 为 undefined，
            // 轮询整段抛异常中断，键3 彻底失效——2026-11-27 实测事故）。
            _root.主角函数.键3攻击模式判定.call(this);
        } else if (Key.isDown(_root.键4) || (harness && harness.isKeyDown(_root.键4))) {
            // 主角-牛仔切换元件仅含拔枪过渡无切手技，保留同模式拦截；常规主角允许同模式重入以触发长枪切手技与回旋踢派生（#579）
            if (this.兵种 != "主角-牛仔" || this.攻击模式 != "长枪") this.攻击模式切换("长枪");
        } else if (Key.isDown(_root.键5) || (harness && harness.isKeyDown(_root.键5))) {
            this.攻击模式切换("手雷");
        }
        // 键3 松开边沿：独立于上方 else-if 链检测，保证松开时短按能补触发
        if (this.__键3按住中 && !key3Down) {
            this.__键3按住中 = false;
            if (passive && !input.wasActorPressReleased(this, _root.键3, this.__键3按下序)) return;
            // 未在按住期间达阈值触发过长按 → 按最近一次见到的按住帧时长判定
            // （最近按住帧由 键3攻击模式判定 每次轮询刷新，避免把按住期间未轮询的
            //   攻击/技能动画帧误计入时长）
            if (!this.__键3长按已触发
                    && this.__键3最近按住帧 - this.__键3起始帧 >= _root.主角函数.键3长按阈值帧) {
                this.__键3长按已触发 = true;
                _root.主角函数.键3长按切换.call(this);
            } else if (!this.__键3长按已触发) {
                _root.主角函数.键3短按切换.call(this);
            }
        }
    }
    // if (Key.isDown(this.切换武器键))
    // {
    // 	循环切换攻击模式();
    // }
};

// ============================================================================
// 键3 切枪（2026-11-27 实装，2026-12-25 #579 调整）：
//   短按=双枪 / 长按=双持时非手枪模式直切手枪1，已在手枪系则在 双枪→手枪1↔手枪2 间单步切换
//   长按阈值 8 帧（≈0.27s @30fps，由初版 15 帧减半），按住达阈值立即切换（不等松开），松开不再重复触发；
//   未双持时长按退化为短按行为。判定只在行走状态机轮询点进行，与键1/2/4/5 同口径。
// ============================================================================
_root.主角函数.取消键3输入 = function() {
    delete this.__键3按住中;
    delete this.__键3按下序;
    delete this.__键3起始帧;
    delete this.__键3最近按住帧;
    delete this.__键3长按已触发;
};

_root.主角函数.键3长按阈值帧 = 8;

_root.主角函数.键3攻击模式判定 = function() {
    var 当前帧:Number = _root.帧计时器.当前帧数;
    if (!this.__键3按住中) {
        this.__键3按住中 = true;
        this.__键3起始帧 = 当前帧;
        this.__键3最近按住帧 = 当前帧;
        this.__键3长按已触发 = false;
        return; // 按下首帧不动作，等待短/长判定
    }
    this.__键3最近按住帧 = 当前帧;
    if (!this.__键3长按已触发
            && 当前帧 - this.__键3起始帧 >= _root.主角函数.键3长按阈值帧) {
        this.__键3长按已触发 = true;
        _root.主角函数.键3长按切换.call(this);
    }
};

_root.主角函数.键3短按切换 = function() {
    // 短按3：切到双枪模式；单持回落由 攻击模式切换("手枪") 内部处理（唯一那把）
    var 有手枪1:Boolean = this.手枪 != undefined;
    var 有手枪2:Boolean = this.手枪2 != undefined;
    if (有手枪1 && 有手枪2) {
        if (this.攻击模式 != "双枪") this.攻击模式切换("手枪"); // 双持合成双枪
    } else if (有手枪1) {
        if (this.攻击模式 != "手枪") this.攻击模式切换("手枪");
    } else if (有手枪2) {
        if (this.攻击模式 != "手枪2") this.攻击模式切换("手枪");
    }
};

_root.主角函数.键3长按切换 = function() {
    var 有手枪1:Boolean = this.手枪 != undefined;
    var 有手枪2:Boolean = this.手枪2 != undefined;
    if (!(有手枪1 && 有手枪2)) {
        // 未双持：长按退化为短按（切到唯一可用的手枪模式）
        _root.主角函数.键3短按切换.call(this);
        return;
    }
    // 双持：已在手枪系则在 双枪→手枪1↔手枪2 间单步循环；其他模式长按直切手枪1（单枪，便于直接释放手枪搓招，#579）。
    // 注意必须用「手枪1」直选意图：「手枪」分支在双持时会合成回双枪（2026-11-27 修复长按切不出）。
    if (this.攻击模式 == "双枪") {
        this.攻击模式切换("手枪1");
    } else if (this.攻击模式 == "手枪") {
        this.攻击模式切换("手枪2");
    } else if (this.攻击模式 == "手枪2") {
        this.攻击模式切换("手枪1");
    } else {
        this.攻击模式切换("手枪1");
    }
};

_root.主角函数.循环切换攻击模式 = function() {
/*
   if (循环切换攻击模式计数 == 1)
   {
   循环切换攻击模式计数++;
   攻击模式切换("空手");
   }
   else if (循环切换攻击模式计数 == 2)
   {
   循环切换攻击模式计数++;
   攻击模式切换("兵器");
   }
   else if (循环切换攻击模式计数 == 3)
   {
   循环切换攻击模式计数++;
   攻击模式切换("手枪");
   }
   else if (循环切换攻击模式计数 == 4)
   {
   循环切换攻击模式计数++;
   攻击模式切换("长枪");
   }
   else if (循环切换攻击模式计数 == 5)
   {
   循环切换攻击模式计数 = 1;
   if (_root.控制目标 == this._name)
   {
   攻击模式切换("手雷");
   }
   }
 */
};

_root.主角函数.随机切换攻击模式 = function() {
    var X轴距离 = Math.abs(this._x - _root.gameworld[攻击目标]._x);
    var 是否装备武器:Boolean = 长枪 || 刀 || 手枪 || 手枪2;
    var 切换攻击模式:Boolean = false;
    var 攻击模式随机数:Number = 0;
    var 当前时间 = _root.帧计时器.当前帧数;
    if (isNaN(上次思考时间)) {
        切换攻击模式 = true;

    } else if (当前时间 - 上次思考时间 > _root.佣兵思考时间间隔) {
        切换攻击模式 = _root.成功率(30);

    }
    //_root.发布调试消息(this._name + " " + (当前时间 - 上次思考时间) / 1000);                             
    if (是否装备武器 && 切换攻击模式) {
        上次思考时间 = 当前时间 + _root.随机整数(0, _root.佣兵思考时间间隔);

        var 近战判定:Number = Math.min(100 / X轴距离 * 100 / 3, 60);
        //越近越倾向于使用刀，越远越倾向于使用长枪，如果没有刀则将短枪视作刀
        if (_root.成功率(近战判定) && 刀 && 攻击模式 != "兵器") {
            攻击模式随机数 = 1;
        } else {
            攻击模式随机数 = _root.成功率(近战判定 + 10) ? 2 : 3;
        }
        switch (攻击模式随机数) {
            case 0:
                攻击模式切换("空手");
                break;
            case 1:
                攻击模式切换(刀 ? "兵器" : 手枪 || 手枪2 ? "手枪" : "长枪");
                break;
            case 2:
                攻击模式切换(手枪 || 手枪2 ? "手枪" : "长枪");
                break;
            case 3:
                攻击模式切换(长枪 ? "长枪" : "手枪");
                break;
                // 省略了 case 4 因为没有相关的逻辑
        }
    }
};

_root.主角函数.攻击呐喊 = function() {
    var arr:Array = 性别 === "女" ? 女_攻击呐喊_库 : 男_攻击呐喊_库;
    if (arr == null || arr.length == 0) return; // 声库为空 = 静音（独立声库参数显式置空时）
    _root.soundEffectManager.playSound(LinearCongruentialEngine.instance.getRandomArrayElement(arr));
};

_root.主角函数.中招呐喊 = function() {
    var arr:Array = 性别 === "女" ? 女_中招呐喊_库 : 男_中招呐喊_库;
    if (arr == null || arr.length == 0) return; // 声库为空 = 静音（独立声库参数显式置空时）
    _root.soundEffectManager.playSound(LinearCongruentialEngine.instance.getRandomArrayElement(arr));
};

_root.主角函数.击倒呐喊 = function() {
    var time = getTimer();
    if (time - this.上次击倒呐喊时间 < 300)
        return; // 击倒呐喊的最低间隔为300毫秒
    this.上次击倒呐喊时间 = time;
    var arr:Array = 性别 === "女" ? 女_击倒呐喊_库 : 男_击倒呐喊_库;
    if (arr == null || arr.length == 0) return; // 声库为空 = 静音（独立声库参数显式置空时，如虎妙）
    _root.soundEffectManager.playSound(LinearCongruentialEngine.instance.getRandomArrayElement(arr));
};

_root.主角函数.跑步音效 = function(type) {
    if (this._name !== _root.控制目标)
        return;

    var 性别后缀 = (this.性别 == "女") ? "_female" : "";
    var 音效编号 = (type == 0) ? "" : "1";
    var 音效名 = "soundfootstep" + 性别后缀 + 音效编号 + ".wav";

    _root.soundEffectManager.playSound(音效名);
};


_root.主角函数.获取佣兵装备属性 = function(id) {
    var _loc4_ = undefined;
    if (_root.佣兵装备属性表[id] == undefined) {
        var _loc5_ = new Array();
        _loc5_[0] = _root.根据物品名查找属性(头部装备, 14);
        _loc5_[1] = _root.根据物品名查找属性(头部装备, 15);
        _loc5_[2] = this.性别 + _root.根据物品名查找属性(上装装备, 15) + "身体";
        _loc5_[3] = this.性别 + _root.根据物品名查找属性(上装装备, 15) + "上臂";
        _loc5_[4] = this.性别 + _root.根据物品名查找属性(上装装备, 15) + "左下臂";
        _loc5_[5] = this.性别 + _root.根据物品名查找属性(上装装备, 15) + "右下臂";
        _loc5_[6] = _root.根据物品名查找属性(手部装备, 15) + "左手";
        _loc5_[7] = _root.根据物品名查找属性(手部装备, 15) + "右手";
        _loc5_[8] = this.性别 + _root.根据物品名查找属性(下装装备, 15) + "屁股";
        _loc5_[9] = this.性别 + _root.根据物品名查找属性(下装装备, 15) + "左大腿";
        _loc5_[10] = this.性别 + _root.根据物品名查找属性(下装装备, 15) + "右大腿";
        _loc5_[11] = this.性别 + _root.根据物品名查找属性(下装装备, 15) + "小腿";
        _loc5_[12] = _root.根据物品名查找属性(脚部装备, 15);
        _loc5_[13] = _root.根据物品名查找属性(刀, 15);
        _loc5_[14] = _root.根据物品名查找属性(长枪, 15);
        _loc5_[15] = _root.根据物品名查找属性(手枪, 15);
        _loc5_[16] = _root.根据物品名查找属性(手枪2, 15);
        _loc5_[17] = _root.根据物品名查找属性(手雷, 15);
        _loc5_[18] = _root.根据物品名查找属性(头部装备, 8);
        _loc5_[19] = _root.根据物品名查找属性(上装装备, 8);
        _loc5_[20] = _root.根据物品名查找属性(手部装备, 8);
        _loc5_[21] = _root.根据物品名查找属性(下装装备, 8);
        _loc5_[22] = _root.根据物品名查找属性(脚部装备, 8);
        _root.佣兵装备属性表[id] = _loc5_;
        _loc4_ = _loc5_;
    } else {
        _loc4_ = _root.佣兵装备属性表[id];
    }
    return _loc4_;
};

_root.主角函数.初始化掉落物 = function() {
    // _root.发布消息("初始化掉落物:" + this._name, ObjectUtil.stringify(this.长枪), ObjectUtil.stringify(this.手枪), ObjectUtil.stringify(this.手枪2), ObjectUtil.stringify(this.刀));

    if (this.掉落物 != null || this.不掉装备) {
        // _root.发布消息(ObjectUtil.stringify(this.掉落物));
        return;
    }
    if (this.是否为敌人 == false) {
        this.掉落物 = null;
        // _root.发布消息("非敌人不掉落物品:" + this._name,this.是否为敌人);
        return;
    }
    this.掉落物 = [];

    if (this.长枪) {
        this.掉落物.push({名字: this.长枪, 概率: 100});
    }
    if (this.手枪) {
        this.掉落物.push({名字: this.手枪, 概率: 100});
    }
    if (this.手枪2) {
        this.掉落物.push({名字: this.手枪2, 概率: 100});
    }
    if (this.刀) {
        this.掉落物.push({名字: this.刀, 概率: 100});
    }
};

_root.主角函数.计算经验值 = function() {
    this.掉落物判定();
    _root.经验值计算(最小经验值, 最大经验值, 等级, _root.最大等级);
    _root.主角是否升级(_root.等级, _root.经验值);
    this.已加经验值 = true;
};
_root.主角函数.播放二级动画 = function(一级帧名, 二级帧名) {
    this.man.gotoAndPlay(二级帧名);
    this.二级动画帧名 = 二级帧名;
    联机2015单纯状态改变(一级帧名);
    this.gotoAndStop(一级帧名);
    this.man.gotoAndPlay(二级帧名);
};

/*
   _root.主角函数.联机数据接收处理 = function(数据)
   {
   if (是否允许发送联机数据 == true)
   {

   this._x = Number(数据[1]);
   this._y = Number(数据[2]);
   Z轴坐标 = Number(数据[3]);
   左行 = Number(数据[4]);
   右行 = Number(数据[5]);
   上行 = Number(数据[6]);
   下行 = Number(数据[7]);
   播放二级动画(数据[8],Number(数据[9]));
   if (Number(数据[10]) != undefined)
   {
   hp = Number(数据[10]);
   }
   联机2015单纯方向改变(数据[11]);
   攻击模式 = 数据[12];

   }
   };
   _root.主角函数.联机2015发送角色数据 = function()
   {
   if (是否允许发送联机数据 == true)
   {
   var _loc3_ = "2~1~0~" + 用户ID + "," + Math.floor(this._x) + "," + Math.floor(this._y) + "," + Math.floor(Z轴坐标) + "," + 左行 + "," + 右行 + "," + 上行 + "," + 下行 + "," + 状态 + "," + this.man._currentframe + "," + hp + "," + 方向 + "," + 攻击模式;
   联机2015新发送数据 = _loc3_ + "~" + _loc3_.length;
   if (联机2015旧发送数据 != 联机2015新发送数据)
   {
   _root.scock2015.sendData(联机2015新发送数据);
   联机2015旧发送数据 = 联机2015新发送数据;
   }
   }

   };
 */


_root.主角函数.存储当前飞行状态 = function(type) {
    if (!type) {
        type = "状态改变";
    }
    if (this._name === _root.控制目标 && this.飞行浮空 && this.flyType == 1) {
        if (type === "切换武器" && _root.fly_isFly1 != true) {
            _root.fly_isFly1 = true;
            _root.fly_isFly2 = false;
            _root.fly_flySpeed1 = this.flySpeed;
            _root.fly_leftFlySpeed1 = this.leftFlySpeed;
            _root.fly_rightFlySpeed1 = this.rightFlySpeed;
            _root.fly_upFlySpeed1 = this.upFlySpeed;
            _root.fly_downFlySpeed1 = this.downFlySpeed;
            _root.fly_y1 = this._y;
            _root.fly_起始Y1 = this.起始Y;
            _root.fly_Z轴坐标1 = this.Z轴坐标;
                //_root.发布调试消息("开始触发的切换武器"+this.flySpeed+"/"+this.飞行浮空+"/"+this._y+"/"+this.起始Y+"/"+this.Z轴坐标+"/"+_root.fly_isFly1);
        }
        if (type === "状态改变" && _root.fly_isFly1 != true) {
            _root.fly_isFly2 = true;
            _root.fly_flySpeed2 = this.flySpeed;
            _root.fly_leftFlySpeed2 = this.leftFlySpeed;
            _root.fly_rightFlySpeed2 = this.rightFlySpeed;
            _root.fly_upFlySpeed2 = this.upFlySpeed;
            _root.fly_downFlySpeed2 = this.downFlySpeed;
            _root.fly_y2 = this._y;
            _root.fly_起始Y2 = this.起始Y;
            _root.fly_Z轴坐标2 = this.Z轴坐标;
                //_root.发布调试消息("开始触发的状态改变"+this.flySpeed+"/"+this.飞行浮空+"/"+this._y+"/"+this.起始Y+"/"+this.Z轴坐标+"/"+_root.fly_isFly2);
        }
    }
};


_root.主角函数.读取当前飞行状态 = function(type) {
    if (this._name !== _root.控制目标)
        return;
    if (!type) {
        type = "状态改变";
    }
    if (type === "切换武器" && _root.fly_isFly1 == true) {
        _root.fly_isFly1 = false;
        this.flySpeed = _root.fly_flySpeed1;
        this.leftFlySpeed = _root.fly_leftFlySpeed1;
        this.rightFlySpeed = _root.fly_rightFlySpeed1;
        this.upFlySpeed = _root.fly_upFlySpeed1;
        this.downFlySpeed = _root.fly_downFlySpeed1;
        this._y = _root.fly_y1;
        this.起始Y = _root.fly_起始Y1;
        this.Z轴坐标 = _root.fly_Z轴坐标1;
        this.飞行浮空 = true;
            //this.jetpack(this.flySpeed,1,this.leftFlySpeed,this.rightFlySpeed,this.upFlySpeed,this.downFlySpeed);
            //_root.发布调试消息("结束时触发的切换武器"+this.flySpeed+"/"+this.飞行浮空+"/"+this._y+"/"+this.起始Y+"/"+this.Z轴坐标+"/"+_root.fly_isFly1);
    } else if (type === "状态改变" && _root.fly_isFly2 == true && _root.fly_isFly1 != true) {
        _root.fly_isFly2 = false;
        this.flySpeed = _root.fly_flySpeed2;
        this.leftFlySpeed = _root.fly_leftFlySpeed2;
        this.rightFlySpeed = _root.fly_rightFlySpeed2;
        this.upFlySpeed = _root.fly_upFlySpeed2;
        this.downFlySpeed = _root.fly_downFlySpeed2;
        this._y = _root.fly_y2;
        this.起始Y = _root.fly_起始Y2;
        this.Z轴坐标 = _root.fly_Z轴坐标2;
        this.飞行浮空 = true;
            //this.jetpack(this.flySpeed,1,this.leftFlySpeed,this.rightFlySpeed,this.upFlySpeed,this.downFlySpeed);
            //_root.发布调试消息("结束时触发的状态改变"+this.flySpeed+"/"+this.飞行浮空+"/"+this._y+"/"+this.起始Y+"/"+this.Z轴坐标+"/"+_root.fly_isFly1);
    }
};




// 状态改变 — 真正实现搬到 StateTransition.apply（class 化 + testloader 端到端覆盖）
// 决策 真值表：StateTransitionCore（shouldStoreFlyState / shouldEarlyReturnOnFlyingRun /
// resolveAttackMode / resolvePrevGotoLabel / resolveGotoLabel / shouldTransition）。
// 副作用编排：StateTransition.apply 内顺序调用 self.存储/读取当前飞行状态、self.gotoAndStop、
// self.man.removeMovieClip、RoutingIntent.executeStateTransitionJob / clearStateTransitionJob。
_root.主角函数.状态改变 = function(新状态名) {
    if (org.flashNight.arki.unit.Action.Huofeng.HuofengNative.routeJump(this, 新状态名)) return;
    StateTransition.apply(this, 新状态名);
};


_root.主角函数.UpdateBigState = function(newState) {
    bigState.push(newState);
    if (bigState.length > 6) {
        bigState.shift();
    }
};
_root.主角函数.UpdateState = function(newState) {
    状态改变(newState);
};
_root.主角函数.UpdateSmallState = function(newState) {
    smallState.push(newState);
    if (smallState.length > 11) {
        smallState.shift();
    }
};
_root.主角函数.UpdateBigSmallState = function(newBigState, newSmallState) {
    bigState.push(newBigState);
    if (bigState.length > 6) {
        bigState.shift();
    }
    smallState.push(newSmallState);
    if (smallState.length > 11) {
        smallState.shift();
    }
};
_root.主角函数.getBigState = function() {
    return bigState[bigState.length - 1];
};
_root.主角函数.getState = function() {
    return state[state.length - 1];
};
_root.主角函数.getSmallState = function() {
    return smallState[smallState.length - 1];
};
_root.主角函数.getAllState = function() {
    return [bigState[bigState.length - 1], state[state.length - 1], smallState[smallState.length - 1]];
};
_root.主角函数.getPastBigStates = function(numStates) {
    return bigState[bigState.length - 1 - numStates];
};
_root.主角函数.getPastStates = function(numStates) {
    return state[state.length - 1 - numStates];
};
_root.主角函数.getPastSmallStates = function(numStates) {
    return smallState[smallState.length - 1 - numStates];
};
_root.主角函数.按键检测 = function(按键, ai使用率) {
    if (_root.暂停 === true) return false;
    if (_root.gameworld.__combatAdmitted === false) return false;
    if(this.__cf6TraversalOwner!==undefined || this.__cf6ElevatorPoseOwner!==undefined || this.__cf6VehicleOwner!==undefined) return false;
    if (_root.控制目标 === this._name) {
        return Key.isDown(按键);
    } else {
        if (isNaN(ai使用率)) {
            ai使用率 = 0.5;
        }
        return _root.成功率(ai使用率);
    }
};

//死亡检测
_root.主角函数.死亡检测 = function(para) {
    // 早期返回：单位未死亡
    if (this.hp > 0)
        return;

    if (this.斗兽标定隔离 === true) {
        return;
    }

    var deathDepthOwner:Object = this.__dmOwner;
    // 主角保留既有倒地/复活合同；非主角的死亡副作用独立于经验标志幂等。
    if (this._name !== _root.控制目标) {
        if (this.__deathFinalized === true) return;
        this.__deathFinalized = true;
        org.flashNight.arki.scene.WaveSpawnLedger.releaseUnit(this, false);
    }
    org.flashNight.arki.unit.UnitBattleRecord.onDown(this);

    // _root.服务器.发布服务器消息("角色 " + this._name + " 死亡");

    // 只在已经进入血腥死状态时才停止man动画
    // 避免在击倒/倒地状态时停止，导致后续切换到血腥死时无法播放动画
    if (this.状态 === "血腥死") {
        this.man.stop();
    }

    // 播放死亡音效
    if (已加经验值 != true && !this.死亡撤退) {
        击倒呐喊();
    }

    // 停止碎片动画，防止内存泄漏
    if (this.man._碎片动画ID != undefined) {
        FragmentAnimator.stopAnimation(this.man._碎片动画ID);
        delete this.man._碎片动画ID;
    }

    // 主角死亡特殊处理
    if (this._name === _root.控制目标) {
        org.flashNight.arki.scene.StageRunSession.onHeroDeath();
    }

    // 主角倒地保留原合同；NPC 的经验标志不能阻断退场业务。
    if (this._name === _root.控制目标 && 已加经验值 === true)
        return;

    // === 处理佣兵死亡 ===
    if (用户ID != undefined && 已删除 != true) {
        var 是佣兵 = false;
        for (var i = 0; i < _root.同伴数; i++) {
            if (_root.同伴数据[i][2] == 用户ID) {
                是佣兵 = true;
                break;
            }
        }
        if (是佣兵) {
            var 佣兵谓词改变:Boolean=_root.佣兵是否出战信息[佣兵是否出战信息id]==1;
            _root.佣兵是否出战信息[佣兵是否出战信息id] = -1;
            if(佣兵谓词改变) {
                var 佣兵属性协调器:org.flashNight.arki.unit.PlayerStatRefreshCoordinator=org.flashNight.arki.unit.PlayerStatRefreshCoordinator.production();
                佣兵属性协调器.invalidate(1,"companion",佣兵属性协调器.contextToken());佣兵属性协调器.flush("merc_death_flag");
            }
            // 旧 Flash 佣兵信息界面 已退役不实例化（佣兵管理迁 web 战队页）；此处刷新调用为死 no-op，删除。
            this.新版人物文字信息._visible = false;
            if(this.死亡撤退){
                if(this.状态 != "血腥死"){
                    _root.效果("逃跑烟雾", this._x, this._y, 100);
                }
            }else{
                if (para.noCorpse !== true) _root.add2map(this, 2);
            }
            if (deathDepthOwner !== undefined && this.__dmOwner !== deathDepthOwner) return;
            org.flashNight.arki.unit.UnitBattleRecord.onRetire(this);
            if (para.remainMovie === true) org.flashNight.arki.unit.UnitComponent.Deinitializer.StaticDeinitializer.deInitializeUnit(this);
            else this.removeMovieClip();
            return;
        }
        已删除 = true;
    }

    // === 处理敌人死亡 ===
    if (UnitUtil.isEnemy(this)) {
        // 统计敌人数量
        org.flashNight.arki.scene.WaveSpawnLedger.releaseLegacyDeath(this, false);
        // 计算经验值并清理
        if (已加经验值 !== true) 计算经验值();
        this.新版人物文字信息._visible = false;
        if(this.死亡撤退){
            if(this.状态 != "血腥死"){
                _root.效果("逃跑烟雾", this._x, this._y, 100);
            }
        }else{
            if (para.noCorpse !== true) _root.add2map(this, 2);
        }
        if (deathDepthOwner !== undefined && this.__dmOwner !== deathDepthOwner) return;
        org.flashNight.arki.unit.UnitBattleRecord.onRetire(this);
        if (para.remainMovie === true) org.flashNight.arki.unit.UnitComponent.Deinitializer.StaticDeinitializer.deInitializeUnit(this);
        else this.removeMovieClip();
        return;
    }

    // === 处理友军死亡（非玩家角色） ===
    // 只有非玩家控制的友军单位才需要被删除
    if (this._name !== _root.控制目标) {
        this.新版人物文字信息._visible = false;
        if(this.死亡撤退){
            if(this.状态 != "血腥死"){
                _root.效果("逃跑烟雾", this._x, this._y, 100);
            }
        }else{
            if (para.noCorpse !== true) _root.add2map(this, 2);
        }
        if (deathDepthOwner !== undefined && this.__dmOwner !== deathDepthOwner) return;
        org.flashNight.arki.unit.UnitBattleRecord.onRetire(this);
        if (para.remainMovie === true) org.flashNight.arki.unit.UnitComponent.Deinitializer.StaticDeinitializer.deInitializeUnit(this);
        else this.removeMovieClip();
    }
}

// 目前未被使用，留着以备其他资源swf需要使用
_root.主角函数.检查弹匣数量 = function(使用弹匣名称) {
    return org.flashNight.arki.item.ItemUtil.getTotal(使用弹匣名称);
}


var config:FragmentConfig = new FragmentConfig();

// 直接设置属性，避免loadFromObject的开销
config.gravity = 5;
config.fragmentCount = 4;
config.groundY = 250;
config.baseVelocityX = 0;
config.velocityXRange = 16;
config.rotationRange = 0.6;
config.bounce = 0.5;
config.velocityYMin = 10;
config.collisionProbability = 0; // 无碰撞，性能最优
config.massScale = 200;
// config.enableDebug = true;

// 缓存配置对象
_root.主角函数._主角破碎配置缓存 = config;

_root.主角函数.破碎动画 = function(scope:MovieClip, fragmentPrefix:String):Number {

    // 最简验证
    if (!scope || !fragmentPrefix)
        return -1;

    var config:FragmentConfig = _root.主角函数._主角破碎配置缓存;
    // config.groundY = scope._parent._y;
    // _root.发布消息(this["主角碎片1"], this["主角碎片2"], this["主角碎片3"], this["主角碎片4"]);
    // _root.发布消息(scope["主角碎片1"]._y, scope["主角碎片2"]._y, scope["主角碎片3"]._y, scope["主角碎片4"]._y);
    // 直接使用缓存的配置
    var animId:Number = FragmentAnimator.startAnimation(scope, fragmentPrefix, config);
    // 存储动画ID以便后续手动停止（主角不会被removeMovieClip，需要手动清理）
    scope._碎片动画ID = animId;
    return animId;
};

_root.主角函数.跳转到招式 = function(target:MovieClip, key:String, countMax:Number) {
    var frame:String = LinearCongruentialEngine.getInstance().randomKey(key, countMax);
    // frame = "a7";
    target.gotoAndPlay(frame);
}

_root.主角函数.刀口位置生成子弹 = BladeShootCore.shoot;

//释放技能与战技
_root.主角函数.释放技能 = function(技能名, 消耗mp, 技能按键值, 搓招释放:Boolean) {
    if (_root.gameworld.__combatAdmitted === false) return false;
    if (org.flashNight.arki.unit.Action.Huofeng.HuofengInput.locked(this)) return false;
    if(!org.flashNight.arki.unit.Action.Regeneration.ResourceNumber.nonnegative(消耗mp))
        return org.flashNight.arki.unit.Action.Regeneration.ResourceNumber.reject(this,"skill_cost_invalid");
    // 统一校验原始空值、已学习技能、技能数据与 MP 消耗，禁止无效名称进入默认技能路由。
    var 技能释放信息:Object = SkillReleaseGuard.resolve(_root, 技能名, 消耗mp);
    if (!技能释放信息)
        return false;

    技能名 = 技能释放信息.skillName;
    消耗mp = 技能释放信息.mpCost;
    if(!org.flashNight.arki.unit.Action.Regeneration.ResourceNumber.canPayMp(this,消耗mp)) return false;
    if (this.mp < 消耗mp)
        return org.flashNight.arki.skill.SkillResourceService.reject(this, "mp");

    var 技能等级:Number = 技能释放信息.skillLevel;
    //用函数托管技能的释放条件
    var 释放条件函数 = _root.技能函数.释放条件[技能名] ? _root.技能函数.释放条件[技能名] : _root.技能函数.释放条件.默认;
    var 释放许可 = 释放条件函数.apply(this);
    if (释放许可) {
        if(!org.flashNight.arki.unit.Action.Regeneration.ResourceNumber.canPayMp(this,消耗mp)) return false;
        if(this.mp < 消耗mp) return org.flashNight.arki.skill.SkillResourceService.reject(this,"mp");
        var 释放行为函数 = _root.技能函数.释放行为[技能名] ? _root.技能函数.释放行为[技能名] : _root.技能函数.释放行为.默认;
        // class 持有释放事务；挂载成功才计层，首帧前安装爆发，失败撤销本次成本。
        return org.flashNight.arki.unit.Action.Skill.ComboExecution.release(
            this, 技能名, 技能等级, 消耗mp, 技能按键值, 释放行为函数, 搓招释放);
    }
    return false;
}

_root.主角函数.创建主动战技槽位表 = function() {
    return {空手: null, 兵器: null, 长枪: null, 手枪: null, 手枪2: null};
}

WeaponSkillInputService.installRootBridge(_root);
QuickSkillInputService.installRootBridge(_root);
DrugInputService.installRootBridge(_root);

_root.主角函数.获取装备主动战技种类 = function(装备类型, 装备种类) {
    switch (装备种类) {
        case "刀":
            return "兵器";
        case "长枪":
            return 装备类型 == "长枪" ? "长枪" : null;
        case "手部装备":
            return "空手";
        case "手枪":
            return 装备类型 == "手枪2" ? "手枪2" : "手枪";
    }
    return null;
}

_root.主角函数.释放主动战技 = function(已选战技:Object, 已选模式:String, 已消费请求:Object) {
    if (_root.gameworld.__combatAdmitted === false) return false;
    // F 由 class 输入服务调用，裸变量不能依赖调用方的时间轴 target。
    var 当前攻击模式:String = this.攻击模式;
    var 当前战技 = org.flashNight.arki.unit.Action.Skill.ContextControlService.resolve(this, 当前攻击模式);
    if (!当前战技)
        return false;
    // 直接调用解析当下能力；邮箱调用必须仍是提交时选中的同一能力与模式。
    if (已选战技 !== undefined && (当前战技 !== 已选战技 || 当前攻击模式 !== 已选模式)) return false;
    if (当前战技.isContextControl === true) {
        var 控制结果:Object = WeaponSkillInputService.releaseUnit(this, _root.帧计时器.当前帧数, 当前战技, 当前攻击模式);
        return 控制结果.released === true;
    }

    if (当前战技.isSubweaponControl) {
        return WeaponSkillInputService.requestSubweaponControl(this, _root.帧计时器.当前帧数);
    }

    if (!当前战技.战技函数)
        return false;

    var 战技函数 = 当前战技.战技函数;
    if (!战技函数.释放许可判定 || !战技函数.释放)
        return false;
    var 已选释放函数:Function = 战技函数.释放;
    // 回调可以改写共用 descriptor；本次付款/结果合同取选中时的同一模式。
    var 原子战技:Boolean = 战技函数.原子释放 === true;

    if (已消费请求 != null && !org.flashNight.arki.unit.Action.Input.UnitActionIntentService.canCommitWeaponSkill(this, 已消费请求)) return false;
    // SP 消耗：目前唯一吃 SP 的战技/技能入口。原子释放战技自行预检与提交，框架不代扣。
    var 消耗sp:Number = 当前战技.消耗sp === undefined ? 0 : 当前战技.消耗sp;
    var 技能点数余额:Number = _root.技能点数;

    if (!原子战技) {
        if(!org.flashNight.arki.unit.Action.Regeneration.ResourceNumber.canPayMp(this,当前战技.消耗mp)
                || !org.flashNight.arki.unit.Action.Regeneration.ResourceNumber.nonnegative(当前战技.消耗hp))
            return org.flashNight.arki.unit.Action.Regeneration.ResourceNumber.reject(this,"weapon_skill_cost_invalid");
        if (this.hp <= 当前战技.消耗hp) return false;
        if (this.mp < 当前战技.消耗mp) return org.flashNight.arki.skill.SkillResourceService.reject(this, "mp");
        if (!org.flashNight.arki.unit.Action.Regeneration.ResourceNumber.nonnegative(消耗sp)
                || 消耗sp != Math.floor(消耗sp) || 消耗sp > 9007199254740991) return false;
        if (消耗sp > 0 && (!org.flashNight.arki.unit.Action.Regeneration.ResourceNumber.nonnegative(技能点数余额)
                || 技能点数余额 != Math.floor(技能点数余额) || 技能点数余额 > 9007199254740991
                || 技能点数余额 < 消耗sp)) return false;
    }
    if (战技函数.释放许可判定(this)) {
        // 许可可能重入换装或切换模式，旧选择不能付款或执行另一个能力。
        if (this.攻击模式 !== 当前攻击模式 || 当前战技.战技函数 !== 战技函数 || 战技函数.释放 !== 已选释放函数
                || !org.flashNight.arki.unit.Action.Skill.ContextControlService.isCurrent(this, 当前战技, 当前攻击模式)) return false;
        if (已消费请求 != null && !org.flashNight.arki.unit.Action.Input.UnitActionIntentService.canCommitWeaponSkill(this, 已消费请求)) return false;
        // 许可回调可能修改余额/费用；实际扣款前再验证最终值，任何一项坏值都不写。
        if(!原子战技) {
            if(!org.flashNight.arki.unit.Action.Regeneration.ResourceNumber.canPayMp(this,当前战技.消耗mp)
                    || !org.flashNight.arki.unit.Action.Regeneration.ResourceNumber.nonnegative(当前战技.消耗hp))
                return org.flashNight.arki.unit.Action.Regeneration.ResourceNumber.reject(this,"weapon_skill_payment_invalid");
            if(this.hp <= 当前战技.消耗hp || this.mp < 当前战技.消耗mp) return false;
            消耗sp = 当前战技.消耗sp === undefined ? 0 : 当前战技.消耗sp;
            技能点数余额 = _root.技能点数;
            if (!org.flashNight.arki.unit.Action.Regeneration.ResourceNumber.nonnegative(消耗sp)
                    || 消耗sp != Math.floor(消耗sp) || 消耗sp > 9007199254740991) return false;
            if (消耗sp > 0) {
                if (!org.flashNight.arki.unit.Action.Regeneration.ResourceNumber.nonnegative(技能点数余额)
                        || 技能点数余额 != Math.floor(技能点数余额) || 技能点数余额 > 9007199254740991
                        || 技能点数余额 < 消耗sp) return false;
                // SP 是持久化资产；脏标记失败必须在任何本次资源扣款之前返回。
                try { org.flashNight.arki.item.PlayerAssetTransaction.markDirtyRequired(_root.存档系统); }
                catch (战技存档错误) { return false; }
                if (已消费请求 != null && (!org.flashNight.arki.unit.Action.Input.UnitActionIntentService.canCommitWeaponSkill(this, 已消费请求)
                        || 当前战技.战技函数 !== 战技函数 || 战技函数.释放 !== 已选释放函数
                        || !org.flashNight.arki.unit.Action.Skill.ContextControlService.isCurrent(this, 当前战技, 当前攻击模式))) return false;
            }
        }
        if (this.浮空) {
            this.temp_y = this._y;
        } else {
            this.temp_y = 0;
        }
        if (!原子战技) {
            this.hp -= 当前战技.消耗hp;
            this.mp -= 当前战技.消耗mp;
            if (消耗sp > 0) {
                _root.技能点数 = 技能点数余额 - 消耗sp;
            }
        }
        // 动态资源战技自行完成预检与一次提交；拒绝不能消耗共享冷却。
        // MovieClip 可以在同步回调中同路径重绑；普通对象/标量快照只属于此次释放者。
        var 释放者版本 = this.version;
        var 释放者派发器:Object = this.dispatcher;
        var 释放者输入身份:Object = this.__cf7InputIdentity;
        var 释放者名字:String = this._name;
        var 释放世界身份:Object = org.flashNight.arki.scene.StageReturnFlow.worldIdentity(_root.gameworld);
        var 释放结果 = 已选释放函数.call(战技函数, this);
        if (原子战技 && 释放结果 === false) return false;
        if (this._parent != undefined && this.version === 释放者版本 && this.dispatcher === 释放者派发器
                && this.__cf7InputIdentity === 释放者输入身份
                && org.flashNight.arki.scene.StageReturnFlow.worldIdentity(_root.gameworld) === 释放世界身份
                && _root.gameworld[释放者名字] === this) {
            // 已接受后的通知只尝试一次；监听器异常要可诊断，但不能丢掉共享冷却。
            try { 释放者派发器.publish("WeaponSkill", 当前攻击模式); }
            catch (战技通知错误) { trace("[WeaponSkill] accepted notification failed: " + 战技通知错误); }
        }
        return true;
    }
    return false;
}

_root.主角函数.装载主动战技 = function(战技信息, 攻击模式, 装备来源) {
    if (!攻击模式)
        return;
    if (!战技信息 || !战技信息.skillname) {
        this.主动战技[攻击模式] = null;
        return;
    }
    var 当前战技 = {};
    当前战技.名字 = 战技信息.skillname;
    // Visual metadata only: keep the exact granting item for suit/mod skills.
    当前战技.iconKey = 战技信息.iconKey != undefined ? 战技信息.iconKey : 战技信息.icon;
    var 图标装备槽 = 攻击模式 == "兵器" ? "刀" : (攻击模式 == "空手" ? "手部装备" : 攻击模式);
    var 图标装备 = 装备来源 != undefined ? 装备来源 : this[图标装备槽];
    当前战技.装备来源 = typeof 图标装备 == "string" ? 图标装备 : 图标装备.name;
    当前战技.描述 = 战技信息.description;
    当前战技.信息 = 战技信息.information;
    当前战技.冷却时间 = 战技信息.cd > 100 ? Number(战技信息.cd) : 100; //冷却时间的下限为0.1秒
    var hp消耗信息 = 战技信息.hp == undefined ? "0" : String(战技信息.hp);
    var mp消耗信息 = 战技信息.mp == undefined ? "0" : String(战技信息.mp);
    if (hp消耗信息.indexOf("%") === hp消耗信息.length - 1 && hp消耗信息.split("%")[0] > 0) {
        var 消耗百分比 = Number(hp消耗信息.split("%")[0]);
        当前战技.消耗hp = Math.floor(消耗百分比 * this.hp满血值 * 0.01);
    } else {
        当前战技.消耗hp = hp消耗信息 > 0 ? Number(hp消耗信息) : 0;
    }
    if (mp消耗信息.indexOf("%") === mp消耗信息.length - 1 && mp消耗信息.split("%")[0] > 0) {
        var 消耗百分比 = Number(mp消耗信息.split("%")[0]);
        当前战技.消耗mp = Math.floor(消耗百分比 * this.mp满血值 * 0.01);
    } else {
        当前战技.消耗mp = mp消耗信息 > 0 ? Number(mp消耗信息) : 0;
    }
    // SP（技能点数）消耗：战技数据里可写 <sp>n</sp>，缺省 0 = 不吃 SP。
    // 目前只有「天启大封印」使用；余额校验与扣除统一在 释放主动战技 里处理。
    var sp消耗信息 = 战技信息.sp == undefined ? "0" : String(战技信息.sp);
    当前战技.消耗sp = sp消耗信息 > 0 ? Number(sp消耗信息) : 0;
    // 当前战技.伤害参数 = 战技信息.damage > 0 ? Number(战技信息.damage) : 0;
    var 战技等级信息 = Number(战技信息.level);
    当前战技.技能等级 = (!isNaN(战技等级信息) && 战技等级信息 > 0 && 战技等级信息 <= 10) ? 战技等级信息 : 1;
    var 战技函数表 = _root.主动战技函数[攻击模式];
    if (!战技函数表 || !战技函数表[战技信息.skillname]) {
        this.主动战技[攻击模式] = null;
        return;
    }
    当前战技.战技函数 = 战技函数表[战技信息.skillname];
    this.主动战技[攻击模式] = 当前战技;
    if (当前战技.战技函数.初始化)
        当前战技.战技函数.初始化(this);
}

_root.主角函数.装载副武器控制槽 = function(副武器信息, 攻击模式) {
    if (!攻击模式 || !副武器信息) {
        return;
    }
    var 当前战技 = org.flashNight.arki.unit.Action.Shoot.LongGunSubWeaponCore.buildControlSlot(副武器信息);
    if (!当前战技) {
        this.主动战技[攻击模式] = null;
        return;
    }
    this.主动战技[攻击模式] = 当前战技;
}
_root.主角函数.读取基础被动效果 = function() {
    org.flashNight.arki.unit.UnitComponent.Initializer.DressupInitializer.applyBasePassiveContribution(this);
}

_root.主角函数.读取被动效果 = function() {
    var hasGunExpert:Boolean = (this.被动技能.枪弹专家 && this.被动技能.枪弹专家.启用) ? true : false;
    var hadGunExpert:Boolean = (this.__gunExpertEnabled === true);
    this.__gunExpertEnabled = hasGunExpert;
    if ((this.被动技能.移动射击 && this.被动技能.移动射击.启用) || hasGunExpert) {
        this.移动射击 = true;
    } else {
        this.移动射击 = false;
    }
    if (hasGunExpert && !hadGunExpert) {
        // 枪弹专家默认进入模式1（上下移动射击 / 蹲姿起跳）
        this.上下移动射击 = true;
    } else if (!hasGunExpert && hadGunExpert) {
        this.上下移动射击 = false;
    }
    var gunsmith:Object = this.被动技能.枪械师;
    org.flashNight.arki.unit.Action.Skill.WeaponSkillPower.setGunsmith(this, gunsmith.启用 ? Number(gunsmith.等级)*5 : 0);
    if (this.手枪.name == "dominator") _root.玩家属性投影.刷新当前模式(this);


    if (this.man.初始化长枪射击函数) {
        this.man.初始化长枪射击函数();
    } else if (this.man.初始化手枪射击函数) {
        this.man.初始化手枪射击函数();
    } else if (this.man.初始化手枪2射击函数) {
        this.man.初始化手枪2射击函数();
    } else if (this.man.初始化双枪射击函数) {
        this.man.初始化双枪射击函数();
    }
}


_root.主角函数.按距离索敌 = function(距离, 是否强行重新索敌, 优先索敌属性, 优先索敌排序, useExplicitRetain, retainedTarget, phase) {
    var 显式保留:Boolean = useExplicitRetain === true;
    var 当前攻击目标 = 显式保留 ? retainedTarget : _root.gameworld[this.攻击目标];
    var 距离X:Number;
    var 距离Z:Number;
    var 实际距离:Number;
    if (!显式保留) {
        距离X = Math.abs(this._x - 当前攻击目标._x);
        距离Z = Math.abs(this.Z轴坐标 - 当前攻击目标.Z轴坐标);
        实际距离 = Math.sqrt(距离X * 距离X + 距离Z * 距离Z);
    }
    var 索敌属性 = 优先索敌属性 ? 优先索敌属性 : "距离";
    var 索敌排序 = 优先索敌排序 ? 优先索敌排序 : "顺序";
    var 索敌距离 = 距离 ? 距离 : Math.sqrt(this.x轴攻击范围 * this.x轴攻击范围 + this.y轴攻击范围 * this.y轴攻击范围);
    var 保留当前目标:Boolean = false;
    if (显式保留) {
        var fm = _global.org.flashNight.arki.unit.UnitComponent.Targetcache.FactionManager;
        var gw:MovieClip = _root.gameworld;
        if (gw == null || typeof this._x != "number" || !isFinite(this._x)
                || typeof this.Z轴坐标 != "number" || !isFinite(this.Z轴坐标)
                || typeof 索敌距离 != "number" || !isFinite(索敌距离)) {
            this.索敌目标列表 = [];
            if (phase != undefined) phase.seal(phase, this.索敌目标列表, undefined);
            return false;
        }
        if (!是否强行重新索敌 && 当前攻击目标 != null && 当前攻击目标 !== this
                && 当前攻击目标._parent === gw && gw[当前攻击目标._name] === 当前攻击目标
                && typeof 当前攻击目标.hp == "number" && isFinite(当前攻击目标.hp) && 当前攻击目标.hp > 0
                && typeof 当前攻击目标._x == "number" && isFinite(当前攻击目标._x)
                && typeof 当前攻击目标._y == "number" && isFinite(当前攻击目标._y)
                && typeof 当前攻击目标.Z轴坐标 == "number" && isFinite(当前攻击目标.Z轴坐标)
                && fm.areUnitsEnemies(this, 当前攻击目标)) {
            距离X = Math.abs(this._x - 当前攻击目标._x);
            距离Z = Math.abs(this.Z轴坐标 - 当前攻击目标.Z轴坐标);
            实际距离 = Math.sqrt(距离X * 距离X + 距离Z * 距离Z);
            保留当前目标 = isFinite(实际距离) && 实际距离 <= 索敌距离;
        }
    } else {
        保留当前目标 = 当前攻击目标.hp > 0 && 实际距离 <= 索敌距离 && !是否强行重新索敌;
    }

    if (保留当前目标) {
        this.索敌目标列表 = [{敌人: 当前攻击目标, 距离: 实际距离, 血量: 当前攻击目标.hp}];
    }
    var 敌人列表 = _root.帧计时器.获取敌人缓存(this, 30);
    if (!保留当前目标) this.索敌目标列表 = [];
    for (var i:Number = 0; i < 敌人列表.length; i++) {
        var 敌人 = 敌人列表[i];
        if (显式保留 && (敌人 == null || 敌人 === this || 敌人._parent !== gw || gw[敌人._name] !== 敌人
                || typeof 敌人.hp != "number" || !isFinite(敌人.hp)
                || typeof 敌人._x != "number" || !isFinite(敌人._x)
                || typeof 敌人._y != "number" || !isFinite(敌人._y)
                || typeof 敌人.Z轴坐标 != "number" || !isFinite(敌人.Z轴坐标))) continue;
        if (敌人.hp > 0 && (!保留当前目标 || 敌人 != 当前攻击目标)
                && (!显式保留 || fm.areUnitsEnemies(this, 敌人))) {
            距离X = Math.abs(this._x - 敌人._x);
            距离Z = Math.abs(this.Z轴坐标 - 敌人.Z轴坐标);
            实际距离 = Math.sqrt(距离X * 距离X + 距离Z * 距离Z);
            if ((!显式保留 || isFinite(实际距离)) && 实际距离 <= 索敌距离) {
                this.索敌目标列表.push({敌人: 敌人, 距离: 实际距离, 血量: 敌人.hp});
            }
        }
    }
    if (保留当前目标) {
        if (phase != undefined) phase.seal(phase, this.索敌目标列表, 当前攻击目标);
        return 当前攻击目标;
    }
    if (this.索敌目标列表.length > 0) {
        this.索敌目标列表 = _root.数组内对象冒泡排序(this.索敌目标列表, 索敌属性);
        if (索敌排序 != "顺序") {
            if (索敌排序 == "随机") {
                // 随机选取一个目标
                var 随机索引:Number = Math.floor(Math.random() * this.索敌目标列表.length);
                敌人 = this.索敌目标列表[随机索引].敌人;
            } else {
                this.索敌目标列表 = _root.反转数组(this.索敌目标列表);
                敌人 = this.索敌目标列表[0].敌人;
            }
        } else {
            敌人 = this.索敌目标列表[0].敌人;
        }
        if (phase != undefined) phase.seal(phase, this.索敌目标列表, 敌人);
        this.dispatcher.publish("aggroSet", this, 敌人);
        return 敌人;
    }
    if (phase != undefined) phase.seal(phase, this.索敌目标列表, undefined);
    return false;
}

// 冒泡排序函数
_root.数组内对象冒泡排序 = function(arr, 属性) {
    var arr = arr;
    var n = arr.length;
    for (var i = 0; i < n - 1; i++) {
        for (var j = 0; j < n - i - 1; j++) {
            if (arr[j][属性] > arr[j + 1][属性]) {
                // 交换位置
                var temp = arr[j];
                arr[j] = arr[j + 1];
                arr[j + 1] = temp;
            }
        }
    }
    return arr;
}

_root.反转数组 = function(arr) {
    var arr = arr;
    var 开始 = 0;
    var 结束 = arr.length - 1;

    while (开始 < 结束) {
        // 交换 arr[开始] 和 arr[结束] 的值
        var temp = arr[开始];
        arr[开始] = arr[结束];
        arr[结束] = temp;

        // 更新索引
        开始++;
        结束--;
    }
    return arr;
}

//初始化玩家模板
_root.初始化玩家模板 = function() {
    var 属性模板协调器:Object=org.flashNight.arki.unit.PlayerStatRefreshCoordinator;
    var 属性模板范围:Object=属性模板协调器.beginOuterInitialization(this,null);
    try {
    // this.循环切换攻击模式 = _root.主角函数.循环切换攻击模式;
    this.随机切换攻击模式 = _root.主角函数.随机切换攻击模式;
    this.攻击呐喊 = _root.主角函数.攻击呐喊;
    this.中招呐喊 = _root.主角函数.中招呐喊;
    this.击倒呐喊 = _root.主角函数.击倒呐喊;
    this.跑步音效 = _root.主角函数.跑步音效;
    this.获取佣兵装备属性 = _root.主角函数.获取佣兵装备属性;
    this.初始化掉落物 = _root.主角函数.初始化掉落物;
    //人形怪与敌人直接使用同一套掉落函数
    this.掉落物判定 = _root.敌人函数.掉落物判定;
    this.掉落物品 = _root.敌人函数.掉落物品;

    //

    this.计算经验值 = _root.主角函数.计算经验值;
    this.播放二级动画 = _root.主角函数.播放二级动画;
    this.联机数据接收处理 = _root.主角函数.联机数据接收处理;
    // this.联机2015发送角色数据 = _root.主角函数.联机2015发送角色数据;
    // this.联机2015单纯方向改变 = _root.主角函数.联机2015单纯方向改变;
    // this.状态改变新状态机实装前使用 = _root.主角函数.状态改变新状态机实装前使用;
    // this.联机2015单纯状态改变 = _root.主角函数.联机2015单纯状态改变;

    //

    this.动画完毕 = _root.主角函数.动画完毕;

    //

    this.硬直 = _root.主角函数.硬直;

    this.移动钝感硬直 = _root.主角函数.移动钝感硬直;


    //
    this.攻击模式切换 = _root.主角函数.攻击模式切换;
    this.按键控制攻击模式 = _root.主角函数.按键控制攻击模式;
    this.根据模式重新读取武器加成 = _root.主角函数.根据模式重新读取武器加成;
    this.跳 = _root.主角函数.跳;
    this.启动跳跃浮空 = _root.主角函数.启动跳跃浮空;


    //
    this.冲击 = _root.主角函数.冲击;
    this.攻击 = _root.主角函数.攻击;
    this.方向改变 = _root.主角函数.方向改变;
    this.移动 = _root.主角函数.移动;
    this.攻击时移动 = _root.主角函数.攻击时移动;
    this.跳跃上下移动 = _root.主角函数.跳跃上下移动;
    this.被击移动 = _root.主角函数.被击移动;
    this.强制移动 = _root.主角函数.强制移动;
    this.拾取 = _root.主角函数.拾取;
    this.非主角外观刷新 = _root.主角函数.非主角外观刷新;
    this.状态改变 = _root.主角函数.状态改变;
    this.UpdateBigState = _root.主角函数.UpdateBigState;
    this.UpdateState = _root.主角函数.UpdateState;
    this.UpdateSmallState = _root.主角函数.UpdateSmallState;
    this.UpdateBigSmallState = _root.主角函数.UpdateBigSmallState;
    this.getBigState = _root.主角函数.getBigState;
    this.getState = _root.主角函数.getState;
    this.getSmallState = _root.主角函数.getSmallState;
    this.getAllState = _root.主角函数.getAllState;
    this.getPastBigStates = _root.主角函数.getPastBigStates;
    this.getPastStates = _root.主角函数.getPastStates;
    this.getPastSmallStates = _root.主角函数.getPastSmallStates;
    this.人物暂停 = _root.主角函数.人物暂停;
    this.获取键值 = _root.主角函数.获取键值;
    this.根据等级初始数值 = _root.主角函数.根据等级初始数值;
    this.行走 = _root.控制目标 === this._name ? _root.主角函数.行走_玩家 : _root.主角函数.行走;
    this.初始化可用技能 = _root.主角函数.初始化可用技能;
    this.存储当前飞行状态 = _root.主角函数.存储当前飞行状态;
    this.读取当前飞行状态 = _root.主角函数.读取当前飞行状态;
    this.按键检测 = _root.主角函数.按键检测;

    this.死亡检测 = _root.主角函数.死亡检测;

    this.刀口位置生成子弹 = BladeShootCore.shoot; // 调用方式：_parent.刀口位置生成子弹(_parent, 子弹参数)

    this.长枪射击 = WeaponFireCore.LONG_GUN_SHOOT;
    this.手枪射击 = WeaponFireCore.PISTOL_SHOOT;
    this.手枪2射击 = WeaponFireCore.PISTOL2_SHOOT;
    // this.检查弹匣数量 = _root.主角函数.检查弹匣数量;

    this.释放技能 = _root.主角函数.释放技能;
    this.释放主动战技 = _root.主角函数.释放主动战技;
    this.装载主动战技 = _root.主角函数.装载主动战技;
    this.装载副武器控制槽 = _root.主角函数.装载副武器控制槽;
    this.创建主动战技槽位表 = _root.主角函数.创建主动战技槽位表;
    this.获取装备主动战技种类 = _root.主角函数.获取装备主动战技种类;
    this.装载生命周期函数 = _root.主角函数.装载生命周期函数;
    this.完成生命周期函数装载 = _root.主角函数.完成生命周期函数装载;
    this.读取被动效果 = _root.主角函数.读取被动效果;
    this.读取基础被动效果 = _root.主角函数.读取基础被动效果;
    this.按距离索敌 = _root.主角函数.按距离索敌;
    this.jetpack = _root.jetpack;
    this.jetpackCheck = _root.jetpackCheck;

    使用人形怪AI = true;

    最小经验值 = 16;
    最大经验值 = 134;
    hp_min = 200;
    hp_max = 1000;
    mp_min = 100;
    mp_max = 900;
    速度_min = 40;
    速度_max = 60;
    空手攻击力_min = 10;
    空手攻击力_max = 150;
    被击硬直度_min = 1000;
    被击硬直度_max = 200;
    躲闪率_min = 10;
    躲闪率_max = 2;
    基本防御力_min = 10;
    基本防御力_max = 400;
    内力 = 65 + Math.floor(等级 * 0.56);
    if (!this.装备防御力)
        this.装备防御力 = 0;

    //新加属性
    重量 = 0;
    基础命中率 = 10;
    命中率 = 基础命中率;
    基础韧性系数 = 1;
    韧性系数 = 基础韧性系数;
    血包数量 = 3;
    血包使用间隔 = 8 * _root.帧计时器.帧率;
    血包恢复比例 = 33;
    上次使用血包时间 = _root.帧计时器.当前帧数;

    不掉钱 = 不掉钱 ? true : false;
    不掉装备 = 不掉装备 ? true : false;
    主动战技 = _root.主角函数.创建主动战技槽位表();

    操控编号 = _root.获取操控编号(this._name);
    if (操控编号 != -1) {
        获取键值();
    }

    if (this.hp满血值装备加层 == undefined) {
        this.hp满血值装备加层 = 0;
    }
    if (mp满血值装备加层 == undefined) {
        mp满血值装备加层 = 0;
    }

    //_root.发布调试消息(重量 + " " + 命中率 + " " + 韧性系数 + " " + 躲闪率);
    //_root.发布调试消息(_root.gameworld[this._name].名字 + " hp:" + _root.gameworld[this._name].hp满血值 + "/" + _root.gameworld[this._name].hp + " mp:" + _root.gameworld[this._name].mp满血值 + "/" + _root.gameworld[this._name].mp + " atk" + _root.gameworld[this._name].伤害加成);
    dispatcher.publish("aggroClear", this);
    x轴攻击范围 = 100;
    y轴攻击范围 = 20;
    x轴保持距离 = 50;
    攻击模式 = 攻击模式 ? 攻击模式 : "空手";
    状态 = 攻击模式 + "站立";
    方向 = 方向 ? 方向 : "右";
    格斗架势 = false;
    击中效果 = 击中效果 ? 击中效果 : "飙血";
    Z轴坐标 = this._y;
    浮空 = false;
    倒地 = false;
    硬直中 = false;
    强制换弹夹 = false;

    // if (!长枪射击次数)
    //     长枪射击次数 = new Object();
    // if (!手枪射击次数)
    //     手枪射击次数 = new Object();
    // if (!手枪2射击次数)
    //     手枪2射击次数 = new Object();
    手雷射击次数 = 0;
    // 循环切换攻击模式计数 = 1;
    // 单发枪射击速度 = 1000;
    // 单发枪射击速度_2 = 1000;
    // 单发枪计时_时间结束 = true;
    // 单发枪计时_时间结束_2 = true;
    主手射击中 = false;
    副手射击中 = false;
    移动射击 = false;
    上下移动射击 = false;
    移动射击倒退 = false;

    男_攻击呐喊_库 = ["11_kda_a_1-22.wav", "23_kda_sy_1-22.wav", "01_kyn_a_2-22.wav", "25_kyo_sb-22.wav", "20_kyn_h_9-22.wav"];
    女_攻击呐喊_库 = ["01_kin_a_1-22.wav", "02_kin_a_2-22.wav", "03_kin_a_3-22.wav", "19_kin_nage-22.wav"];
    男_中招呐喊_库 = ["男-主角-0.wav", "男-主角-1.wav", "男-主角-2.wav", "主角中招0.wav", "主角中招1.wav", "主角中招2.wav"];
    女_中招呐喊_库 = ["women_hit0.wav", "women_hit1.wav", "women_hit2.wav", "women_hit3.wav", "women_hit4.wav", "women_hit5.wav", "women_hit6.wav"];
    男_击倒呐喊_库 = ["08_kyo_d_f-22.wav", "07_ben_d_f-22.wav", "06_cla_d_f-22.wav", "04_and_df1-22.wav"];
    女_击倒呐喊_库 = ["women_die1.wav", "women_die2.wav", "women_die3.wav", "women_die4.wav", "women_die5.wav"];
    bigState = [];
    state = [];
    smallState = [];
    //allStage = [bigState, state, smallState];//暂时取消
    //以下为ffdec时期的注释方式
//	useBigState = ["技能中", "技能结束", "普攻中", "普攻结束"];
//	useSmallStateSkill = ["闪现中", "闪现结束", "六连中", "六连结束", "踩人中", "踩人结束", "技能结束"];
//	useSmallStateWeapon = ["兵器一段前", "兵器一段中", "兵器二段中", "兵器三段中", "兵器四段中", "兵器五段中", "兵器五段结束", "兵器普攻结束", "长枪攻击前", "长枪攻击中", "长枪攻击结束"];
//	useStateWeapon = ["空手", "兵器", "手枪", "手枪2", "双枪", "长枪", "手雷"];
//	useStateWeaponAction = ["站立", "行走", "攻击", "跑", "冲击", "跳", "拾取", "躲闪"];
//	useStateOtherType = ["技能", "挂机", "被击", "击倒", "被投", "血腥死"];

    // if (!_root.玩家与佣兵区分装扮刷新 || _root.控制目标 === this._name)

    身高转换值 = UnitUtil.getHeightPercentage(this.身高);
    this._xscale = 身高转换值;
    this._yscale = 身高转换值;
    myxscale = this._xscale;
    // swapDepths 已由 DepthManager 在 StaticInitializer.initializeUnit 中统一处理

    被动技能 = {};
    if (_root.控制目标 != this._name) {
        初始化可用技能();
    } else {
        被动技能 = _root.主角被动技能;
    }

    _root.配置人形怪AI(this);

    //初始化完毕
    this.初始化掉落物();
    根据等级初始数值(等级);
    //上一个函数已经刷新人物装扮了

    this.读取被动效果();
    if (_root.控制目标 === this._name) {
        _root.玩家信息界面.刷新攻击模式(this.攻击模式);
    }

    方向改变(方向);
    属性模板协调器.finishOuterAfterState(this,状态,属性模板范围);
    } catch(属性模板错误) {
        属性模板协调器.failOuterInitialization(属性模板范围,属性模板错误);
        throw 属性模板错误;
    }
};



// ═══════ 人格驱动 AI 配置 (Phase 2 Step 1) ═══════

/**
 * 配置人形怪AI — 只负责 personality / AI派生参数
 * unitAIType 的分配由 UnitAIInitializer 负责，这里不碰
 *
 * 调用时机：初始化玩家模板末尾（初始化可用技能之后、buff创建之前）
 * 引用语义：所有派生参数直接 mutate 到 personality 对象上
 *           UnitAIData.personality 缓存同一引用，永不陈旧
 */
_root.配置人形怪AI = function(target:MovieClip):Void {
    // ─── 1. AI 种子（名字hash + 等级 → 确定性，可复现）───
    if (target.aiSeed == null) {
        var seed:Number = target.等级;
        var n:String = target.名字;
        for (var i:Number = 0; i < n.length; i++) {
            seed = seed * 31 + n.charCodeAt(i);
        }
        target.aiSeed = seed & 0x7FFFFFFF;
    }

    // ─── 2. 人格 ID（后续可从 XML profile 读取）───
    if (target.personalityId == null) {
        target.personalityId = "random";
    }

    // ─── 3. 人格向量（Dirichlet-like，1-2 维突出）───
    if (target.personality == null) {
        target.personality = _root.生成随机人格(target.aiSeed);
    }

    // ─── 4. 派生 AI 参数（mutate personality 对象）───
    _root.计算AI参数(target.personality);

    // ─── 5. Profile 覆盖（预设模板，mutate 而非 replace）───
    if (target.profileId != null) {
        var profile = _root.佣兵AI模板[target.profileId];
        if (profile) {
            for (var k in profile.personality) {
                target.personality[k] = profile.personality[k];
            }
            _root.计算AI参数(target.personality); // 重算派生参数
        }
    }

    // ─── 5.1 数据侧性格覆写（mercenaries.json personality → merc[19].性格 → 佣兵参数）───
    // 出战佣兵与标准/隐藏角斗场对手的 佣兵参数 都在 attachMovie 之后、load flush 阶段的
    // 本函数之前写入，与 佣兵参数.被动技能 同一通道；玩家、兵种怪、roster 佣兵对手没有
    // 佣兵参数，合并直接返回 false，保持随机人格。
    // 本函数可重入（步骤 3 只在 personality 为 null 时生成），故 MercSpawner 对待雇 NPC
    // 先合并后，初始化玩家模板的二次调用不会重算随机人格把覆写冲掉。
    if (org.flashNight.arki.merc.MercLibrary.mergePersonalityTraits(target.personality, target.佣兵参数.性格)) {
        _root.计算AI参数(target.personality);
    }

    // ─── 6. 角色专属参数（hardcode → data-driven 过渡）───
    // personality.aiSpec 可选：覆盖 PipelineFactory 默认管线配置
    // 示例（纯近战角色可省略弹药相关修正器）：
    //   target.personality.aiSpec = {
    //       mods: ["StanceAffinity","TacticalBias","RigidState","RangePressure",
    //              "ReactiveDodge","SkillHierarchy","SurvivalUrgency","DecisionNoise"],
    //       posts: ["Momentum","FreqAdjust"],
    //       sources: { engage:["Offense"], chase:["PreBuff"], selector:[], retreat:["PreBuff"] },
    //       filters: ["AnimLock","Interrupt"]
    //   };
    if (target.名字 == "尾上世莉架") {
        target.personality.skillBaseBonus = 0.3;
    }
};

/**
 * 生成随机人格 — Dirichlet-like 分配 + 有界仿射重缩放
 *
 * 两阶段流程：
 *   1. Dirichlet 归一化：ALPHA=0.4 使 1-2 维明显突出，确定维度间相对排序
 *   2. Per-character affine rescaling：将 [min, max] 拉伸到 [FLOOR, CEIL]
 *      保留排序结构（人格"形状"不变），同时让每个维度真正覆盖 [0, 1] 区间
 *
 * 设计意图：
 *   - 原 Dirichlet(0.4, k=6) 的 sum=1 约束把每维值域压缩到 [0.06, 0.28]
 *   - 下游 40+ 线性公式按 [0, 1] 设计，实际只利用了 22% 的参数范围
 *   - Rescaling 后：连续参数利用率 → ~90%，离散参数全范围覆盖，硬门控恢复可达
 *   - 同 seed 产生相同结果（确定性 LCG 不变）
 *
 * @param seed 确定性种子（aiSeed）
 * @return 六维人格对象，rescaled 后各维值域 ≈ [FLOOR, CEIL]
 */
_root.生成随机人格 = function(seed:Number):Object {
    var keys:Array = ["勇气", "技术", "经验", "反应", "智力", "谋略"];
    var raw:Array = [];
    var sum:Number = 0;
    var ALPHA:Number = 0.4;

    var s:Number = seed;
    for (var i:Number = 0; i < 6; i++) {
        // LCG 内联（Numerical Recipes 参数）
        s = (1664525 * s + 1013904223) & 0x7FFFFFFF;
        var u:Number = s / 0x7FFFFFFF;
        // Gamma(alpha,1) 近似：pow(-log(U), ALPHA)
        var val:Number = Math.pow(-Math.log(u + 0.001), ALPHA);
        raw.push(val);
        sum += val;
    }

    // 阶段 1：Dirichlet 归一化（保留维度间相对排序）
    var norm:Array = [];
    for (var j:Number = 0; j < 6; j++) {
        norm.push(raw[j] / sum);
    }

    // 阶段 2：Per-character bounded affine rescaling
    // 将本角色的 [min, max] 线性映射到 [FLOOR, CEIL]
    var FLOOR:Number = 0.05;
    var CEIL:Number  = 0.95;

    var lo:Number = norm[0];
    var hi:Number = norm[0];
    for (var k:Number = 1; k < 6; k++) {
        if (norm[k] < lo) lo = norm[k];
        if (norm[k] > hi) hi = norm[k];
    }

    var p:Object = {};
    var range:Number = hi - lo;
    if (range < 0.001) {
        // 退化情况：所有维度几乎相等 → 全部映射到中点
        for (var m:Number = 0; m < 6; m++) {
            p[keys[m]] = (FLOOR + CEIL) / 2;
        }
    } else {
        var scale:Number = (CEIL - FLOOR) / range;
        for (var n:Number = 0; n < 6; n++) {
            p[keys[n]] = FLOOR + (norm[n] - lo) * scale;
        }
    }

    return p;
};

/**
 * 计算AI参数 — mutate personality 对象，追加派生字段
 *
 * 所有 ActionArbiter / UtilityEvaluator / strategies 读取的参数都在这里计算。
 * 直接写入 personality 对象（mutate-only 引用，不创建独立 aiParams）。
 *
 * ── 参数层次结构 ──
 *
 * Layer 0 — traits（六维特质，rescaled 后各维 ∈ [0.05, 0.95]，只读语义）
 *   勇气, 技术, 经验, 反应, 智力, 谋略
 *
 * Layer 1 — params.behavior（从特质派生，控制决策特性）
 *   engageDistanceMult, retreatHPRatio, chaseCommitment, decisionNoise,
 *   stanceMastery, stabilityFactor, maxCandidates, tickInterval, evalDepth,
 *   healEagerness, baseTemperature, momentumDecay, comboPreference
 *
 * Layer 2 — params.pipeline（从特质派生，控制 Arbiter/Executor 时序）
 *   skillCommitFrames, skillAnimProtect, stanceCooldown, chaseFrustration,
 *   reloadCommitFrames, weaponSwitchCost, weaponHysteresis, dodgeReactWindow
 *
 * Layer 3 — params.derived（从 Layer 1 多参数计算）
 *   temperature = baseTemperature / (1 + stabilityFactor)
 *
 * Layer 4 — params.weights（评分维度权重，被 evalDepth 门控）
 *   w_damage, w_safety, w_resource, w_positioning, w_combo
 *
 * Layer 5 — params.tactics（战术解锁，布尔门控）
 *   tacticsGrouping, tacticsEvadeCluster, tacticsSeekRecovery
 *
 * ── 六维人格 → AI 行为映射设计意图 ──
 *
 * 勇气：攻击倾向。影响"咬死不放 vs 撤退恢复"的决策阈值。
 *       高勇气 = 低血量仍追击，commitment 帧数长。
 *
 * 技术：每武器模式决策准确性。高技术 = 该 Stance 下评分接近最优；
 *       低技术 = 评分加噪声，决策更散漫。
 *       实现: score += noise * (1 - 技术 * stanceMatchFactor)
 *
 * 经验：抑制随机表现，行为更机械稳定。影响 Boltzmann 温度下限
 *       和候选动作池大小（低经验只评估少量技能，高经验评估全部）。
 *       temperature = f(谋略) / (1 + 经验 * k)
 *
 * 反应：状态机执行频率。高反应 = 每1-2帧tick（极灵敏），
 *       低反应 = 每5-6帧tick（迟钝）。不改 scheduler，
 *       在 onAction 内部 frame-skip: tickInterval = max(1, round(6 - 反应*5))
 *
 * 智力：策略求解质量和深度。控制活跃评分维度数。
 *       低智力 = 只看 w_damage（莽）；高智力 = 全5维激活（全面权衡）。
 *
 * 谋略：特定战术模块解锁（离散能力，非连续参数）。
 *       >0.25 → 抱团移动（向友军质心偏移）
 *       >0.35 → 规避敌群（敌人密度高时后撤）
 *       >0.45 → 状态不佳时主动脱战寻求恢复
 *       作为 Selector 前置决策分支拦截。
 *
 * @param p personality 对象（六维 + 将被追加派生参数）
 */
_root.计算AI参数 = function(p:Object):Void {
    // ── 勇气 → 攻击倾向（咬死不放 vs 撤退恢复）──
    p.engageDistanceMult  = 0.8 + p.勇气 * 0.4;   // 交战距离倍率
    p.retreatHPRatio      = 0.15 + (1 - p.勇气) * 0.2; // 撤退血量阈值（高勇气→低阈值）
    p.chaseCommitment     = 3 + p.勇气 * 4;        // 追击锁定帧数

    // ── 技术 → 决策准确性（噪声）+ Boltzmann温度阻尼 ──
    // 高技术：评分噪声低、动作选择更确定性、温度被压低（精确但不冒险）
    // 低技术：噪声高、温度高（多样但不稳定）
    p.decisionNoise       = 1 - p.技术 * 0.7;      // Utility评分噪声倍率（高技术→低噪声）
    p.stanceMastery       = p.技术;                 // Stance匹配时噪声额外衰减系数
    p.techTempDamp        = 1 - p.技术 * 0.3;       // 温度阻尼因子（1.0~0.7），乘入baseTemperature

    // ── 经验 → 抑制随机/机械稳定 + 策略池容量 ──
    p.stabilityFactor     = p.经验;                 // 温度衰减因子: T /= (1 + stabilityFactor)
    p.maxCandidates       = Math.round(2 + p.经验 * 6); // 候选动作池上限（2~8）

    // ── 反应 → commitment 时间缩放因子 ──
    // 语义：动作提交后的锁定帧数乘数。高反应(1帧)=快速切换，低反应(6帧)=行动迟缓。
    // 消费方：ActionArbiter._selectBodyAction: commitFrames * tickInterval
    //         FreqAdjustPost: δ = T * ln(E/16) 频率校正
    //         ReflexBoostMod: reflexCooldown = 3 * tickInterval
    // 注意：不是 AI update 频率（那由 unitUpdateWheel 4帧固定间隔控制）。
    p.tickInterval        = Math.max(1, Math.round(6 - p.反应 * 5)); // 1~6帧/tick

    // ── 智力 → 策略求解深度（活跃评分维度数）──
    p.evalDepth           = Math.round(1 + p.智力 * 4); // 1~5维激活
    p.healEagerness       = 0.3 + p.智力 * 0.5;    // 治疗积极性

    // ── 谋略 → 战术模块解锁阈值 + Boltzmann 基础温度 ──
    // baseTemperature = 谋略定义探索欲，技术阻尼压低温度（高技术更确定性）
    // 谋略=0,技术=0: 0.10  谋略=1,技术=0: 0.50
    // 谋略=0,技术=1: 0.07→0.10  谋略=1,技术=1: 0.35（clamp下限兜底0.10）
    p.baseTemperature     = Math.max(0.10, (0.1 + p.谋略 * 0.4) * p.techTempDamp);
    p.tacticsGrouping     = p.谋略 >= 0.25;         // 抱团移动
    p.tacticsEvadeCluster = p.谋略 >= 0.35;         // 规避敌群
    p.tacticsSeekRecovery = p.谋略 >= 0.45;         // 状态不佳时脱战恢复

    // ── 综合 → Boltzmann 有效温度 ──
    p.temperature = p.baseTemperature / (1 + p.stabilityFactor);

    // ── Utility 评分维度权重（智力 gate 通过 evalDepth 控制哪些维度激活）──
    p.w_damage      = 0.3 + p.勇气 * 0.4;
    p.w_safety      = 0.3 + p.智力 * 0.4;
    p.w_resource    = 0.1 + p.智力 * 0.2;
    p.w_positioning = 0.15 + p.经验 * 0.2;
    p.w_combo       = 0.15 + p.技术 * 0.3;

    // ── 动作管线参数（ActionArbiter / ActionExecutor 使用）──
    // 技能 commit 帧数：帧计数锁的最小执行窗口（主保护靠 self.状态=="技能" 动画锁）
    // 高勇气→更长窗口（坚持完成动作），基准比 attack 高一档
    p.skillCommitFrames   = 8 + Math.round(p.勇气 * 8);     // 8~16帧
    // 技能→武器切换保护帧数：经验高→保护窗口长（动画完整播放）
    p.skillAnimProtect    = 12 + Math.round(p.经验 * 12);   // 12~24帧
    // 武器评估冷却帧数：经验高→评估间隔长（不频繁切换）
    p.stanceCooldown      = 6 + Math.round(p.经验 * 6);     // 6~12帧
    // 追击 frustration 帧数：反应高→更快评估切换
    p.chaseFrustration    = 20 + Math.round((1 - p.反应) * 40); // 20~60帧
    // 换弹 commit 帧数：经验高→更耐心等换弹完成
    p.reloadCommitFrames  = 20 + Math.round(p.经验 * 20);   // 20~40帧
    // 武器切换成本：反应低→切换代价高（不愿频繁换）
    p.weaponSwitchCost    = 0.15 + (1 - p.反应) * 0.15;     // 0.15~0.30
    // 武器切换迟滞：经验高→维持当前武器的惯性强
    p.weaponHysteresis    = 0.08 + p.经验 * 0.12;           // 0.08~0.20

    // 被击→躲避反应窗口：反应高→窗口更宽（反射闪避持续更久）
    p.dodgeReactWindow    = 15 + Math.round(p.反应 * 30);   // 15~45帧

    // ── 预战buff参数（经验驱动）──
    // 经验越高，临时增益要求越大的安全距离。一次性增益可另按横距或纵深提名。
    p.preBuffDistMult     = 1.5 + p.经验 * 2.5;              // 安全距离倍率：1.5~4.0
    // 高经验→更短冷却（频繁尝试确保buff到位），低经验→节奏慢
    p.preBuffCooldown     = Math.round(30 - p.经验 * 20);    // 10~30帧

    // ── 远程风筝阈值 ──
    // 目标距离 < xdistance × kiteThreshold 时开始后退走位
    // 智力高→中距离就开始撤退（战术意识强），智力低→近距离才退
    p.kiteThreshold       = 0.6 + p.智力 * 0.35;              // 0.6~0.95

    // ── 目标切换参数 ──
    // 检测频率：反应高→频繁检测（快速感知近身威胁）
    p.targetSwitchInterval = Math.round(16 - p.反应 * 12);   // 4~16帧
    // 切换距离比率（迟滞）：智力高→更易切换（战术认知力）
    p.targetSwitchRatio    = 0.4 + p.智力 * 0.25;            // 0.4~0.65

    // ── 反抖动 / 连招参数（Phase A 补全）──
    // momentumDecay：高经验→惯性衰减快（快速切换动作），低经验→惯性强（维持当前动作）
    p.momentumDecay       = 0.3 + p.经验 * 0.4;             // 0.3~0.7
    // comboPreference：勇气+技术共同驱动连招倾向
    p.comboPreference     = 0.1 + p.勇气 * 0.3 + p.技术 * 0.2; // 0.1~0.6

    // ── 撤退/状态切换阈值（勇气驱动，替代硬编码常量）──
    // 撤退进入：高勇气需要更高紧迫度才撤退(0.75)，低勇气更易撤退(0.45)
    p.retreatEnterThreshold   = 0.45 + p.勇气 * 0.3;            // 0.45~0.75
    // 撤退退出：紧迫度降到此值以下才允许退出撤退
    p.retreatExitMinUrgency   = 0.15 + p.勇气 * 0.15;           // 0.15~0.30
    // 撤退退出HP：HP高于此比例才退出撤退
    p.retreatExitHPThreshold  = 0.25 + p.勇气 * 0.25;           // 0.25~0.50
    // 撤退超时：低勇气撤退更久(160帧)，高勇气快速回归(80帧)
    p.retreatMaxDuration      = 80 + Math.round((1 - p.勇气) * 80); // 80~160帧
    // 掩护射击间隔：反应高→射击更频繁(2)，反应低→间隔更长(6)
    p.coveringFireGap         = Math.max(2, 6 - Math.floor(p.反应 * 4)); // 2~6
    // 安全距离换弹倍率：经验高→更远距离主动换弹
    p.safeReloadDistMult      = 1.5 + p.经验 * 1.0;             // 1.5~2.5
    // 安全距离换弹紧急度上限：勇气高→更愿意在高压下换弹
    p.safeReloadUrgMax        = 0.2 + p.勇气 * 0.2;             // 0.2~0.4
    // 走位闪避紧急度阈值：高勇气需更高紧迫度才闪避(0.7)，低勇气更易触发闪避走位(0.4)
    p.evadeUrgencyThreshold   = 0.4 + p.勇气 * 0.3;             // 0.4~0.7
    // 走位被围阈值：智力高→更早感知包围
    p.evadeEncirclementThreshold = 0.25 + (1 - p.智力) * 0.2;   // 0.25~0.45

    // ── 角色专属技能加成（由 配置人形怪AI 或 profile 设置，默认 0）──
    if (isNaN(p.skillBaseBonus)) p.skillBaseBonus = 0;

    // ── 全参数 clamp（防御边界溢出，保证管线内信任参数）──
    var clamp = function(v:Number, lo:Number, hi:Number):Number {
        return v < lo ? lo : (v > hi ? hi : v);
    };
    p.engageDistanceMult  = clamp(p.engageDistanceMult, 0.8, 1.2);
    p.retreatHPRatio      = clamp(p.retreatHPRatio, 0.05, 0.35);
    p.chaseCommitment     = clamp(p.chaseCommitment, 3, 7);
    p.decisionNoise       = clamp(p.decisionNoise, 0.3, 1.0);
    p.stanceMastery       = clamp(p.stanceMastery, 0, 1);
    p.stabilityFactor     = clamp(p.stabilityFactor, 0, 1);
    p.maxCandidates       = clamp(p.maxCandidates, 2, 8);
    p.tickInterval        = clamp(p.tickInterval, 1, 6);
    p.evalDepth           = clamp(p.evalDepth, 1, 5);
    p.healEagerness       = clamp(p.healEagerness, 0.3, 0.8);
    p.baseTemperature     = clamp(p.baseTemperature, 0.1, 0.5);
    p.temperature         = clamp(p.temperature, 0.01, 0.5);
    p.w_damage            = clamp(p.w_damage, 0.1, 0.7);
    p.w_safety            = clamp(p.w_safety, 0.1, 0.7);
    p.w_resource          = clamp(p.w_resource, 0.1, 0.3);
    p.w_positioning       = clamp(p.w_positioning, 0.1, 0.35);
    p.w_combo             = clamp(p.w_combo, 0.1, 0.45);
    p.skillCommitFrames   = clamp(p.skillCommitFrames, 8, 16);
    p.skillAnimProtect    = clamp(p.skillAnimProtect, 12, 24);
    p.stanceCooldown      = clamp(p.stanceCooldown, 6, 12);
    p.chaseFrustration    = clamp(p.chaseFrustration, 20, 60);
    p.reloadCommitFrames  = clamp(p.reloadCommitFrames, 20, 40);
    p.weaponSwitchCost    = clamp(p.weaponSwitchCost, 0.15, 0.30);
    p.weaponHysteresis    = clamp(p.weaponHysteresis, 0.08, 0.20);
    p.dodgeReactWindow    = clamp(p.dodgeReactWindow, 15, 45);
    p.kiteThreshold        = clamp(p.kiteThreshold, 0.6, 0.95);
    p.targetSwitchInterval = clamp(p.targetSwitchInterval, 4, 16);
    p.targetSwitchRatio    = clamp(p.targetSwitchRatio, 0.4, 0.65);
    p.preBuffDistMult     = clamp(p.preBuffDistMult, 1.5, 4.0);
    p.preBuffCooldown     = clamp(p.preBuffCooldown, 10, 30);
    p.momentumDecay       = clamp(p.momentumDecay, 0.3, 0.7);
    p.comboPreference     = clamp(p.comboPreference, 0.1, 0.6);
    p.skillBaseBonus      = clamp(p.skillBaseBonus, 0, 1.0);
    p.retreatEnterThreshold  = clamp(p.retreatEnterThreshold, 0.45, 0.75);
    p.retreatExitMinUrgency  = clamp(p.retreatExitMinUrgency, 0.15, 0.30);
    p.retreatExitHPThreshold = clamp(p.retreatExitHPThreshold, 0.25, 0.50);
    p.retreatMaxDuration     = clamp(p.retreatMaxDuration, 80, 160);
    p.coveringFireGap        = clamp(p.coveringFireGap, 2, 6);
    p.safeReloadDistMult     = clamp(p.safeReloadDistMult, 1.5, 2.5);
    p.safeReloadUrgMax       = clamp(p.safeReloadUrgMax, 0.2, 0.4);
    p.evadeUrgencyThreshold  = clamp(p.evadeUrgencyThreshold, 0.4, 0.7);
    p.evadeEncirclementThreshold = clamp(p.evadeEncirclementThreshold, 0.25, 0.45);

    // ── 参数派生溯源（Phase 4a: debug-only, AI日志级别>=3 时构建）──
    // p.__aiMeta[paramName] = "formula = value, from: trait1=v1, trait2=v2"
    // 用于 DecisionTrace FULL 级别输出和交互式调试
    if (_root.AI日志级别 >= 3) {
        var _r2 = function(v:Number):String { return String(Math.round(v * 1000) / 1000); };
        var meta:Object = {};

        // Layer 1 — 行为参数 ← 特质
        meta.engageDistanceMult  = "0.8+勇气*0.4=" + _r2(p.engageDistanceMult) + " ← 勇气=" + _r2(p.勇气);
        meta.retreatHPRatio      = "0.15+(1-勇气)*0.2=" + _r2(p.retreatHPRatio) + " ← 勇气=" + _r2(p.勇气);
        meta.chaseCommitment     = "3+勇气*4=" + _r2(p.chaseCommitment) + " ← 勇气=" + _r2(p.勇气);
        meta.decisionNoise       = "1-技术*0.7=" + _r2(p.decisionNoise) + " ← 技术=" + _r2(p.技术);
        meta.stanceMastery       = "技术=" + _r2(p.stanceMastery) + " ← 技术=" + _r2(p.技术);
        meta.techTempDamp        = "1-技术*0.3=" + _r2(p.techTempDamp) + " ← 技术=" + _r2(p.技术);
        meta.stabilityFactor     = "经验=" + _r2(p.stabilityFactor) + " ← 经验=" + _r2(p.经验);
        meta.maxCandidates       = "2+经验*6=" + p.maxCandidates + " ← 经验=" + _r2(p.经验);
        meta.tickInterval        = "max(1,6-反应*5)=" + p.tickInterval + " ← 反应=" + _r2(p.反应);
        meta.evalDepth           = "1+智力*4=" + p.evalDepth + " (dim+strat) ← 智力=" + _r2(p.智力);
        meta.healEagerness       = "0.3+智力*0.5=" + _r2(p.healEagerness) + " ← 智力=" + _r2(p.智力);
        meta.baseTemperature     = "max(0.10,(0.1+谋略*0.4)*techTempDamp)=" + _r2(p.baseTemperature) + " ← 谋略=" + _r2(p.谋略) + " techTempDamp=" + _r2(p.techTempDamp);

        // Layer 2 — 管线参数 ← 特质
        meta.skillCommitFrames   = "8+勇气*8=" + p.skillCommitFrames + " ← 勇气=" + _r2(p.勇气);
        meta.skillAnimProtect    = "12+经验*12=" + p.skillAnimProtect + " ← 经验=" + _r2(p.经验);
        meta.stanceCooldown      = "6+经验*6=" + p.stanceCooldown + " ← 经验=" + _r2(p.经验);
        meta.chaseFrustration    = "20+(1-反应)*40=" + p.chaseFrustration + " ← 反应=" + _r2(p.反应);
        meta.reloadCommitFrames  = "20+经验*20=" + p.reloadCommitFrames + " ← 经验=" + _r2(p.经验);
        meta.weaponSwitchCost    = "0.15+(1-反应)*0.15=" + _r2(p.weaponSwitchCost) + " ← 反应=" + _r2(p.反应);
        meta.weaponHysteresis    = "0.08+经验*0.12=" + _r2(p.weaponHysteresis) + " ← 经验=" + _r2(p.经验);
        meta.dodgeReactWindow    = "15+反应*30=" + p.dodgeReactWindow + " ← 反应=" + _r2(p.反应);
        meta.preBuffDistMult     = "1.5+经验*2.5=" + _r2(p.preBuffDistMult) + " ← 经验=" + _r2(p.经验);
        meta.preBuffCooldown     = "30-经验*20=" + p.preBuffCooldown + " ← 经验=" + _r2(p.经验);
        meta.kiteThreshold       = "0.6+智力*0.35=" + _r2(p.kiteThreshold) + " ← 智力=" + _r2(p.智力);
        meta.targetSwitchInterval = "16-反应*12=" + p.targetSwitchInterval + " ← 反应=" + _r2(p.反应);
        meta.targetSwitchRatio   = "0.4+智力*0.25=" + _r2(p.targetSwitchRatio) + " ← 智力=" + _r2(p.智力);
        meta.momentumDecay       = "0.3+经验*0.4=" + _r2(p.momentumDecay) + " ← 经验=" + _r2(p.经验);
        meta.comboPreference     = "0.1+勇气*0.3+技术*0.2=" + _r2(p.comboPreference) + " ← 勇气=" + _r2(p.勇气) + ",技术=" + _r2(p.技术);

        // Layer 3 — 复合派生
        meta.temperature = "baseT/(1+stab)=" + _r2(p.temperature) + " ← 谋略=" + _r2(p.谋略) + ",经验=" + _r2(p.经验);

        // Layer 4 — 评分权重
        meta.w_damage      = "0.3+勇气*0.4=" + _r2(p.w_damage) + " ← 勇气=" + _r2(p.勇气);
        meta.w_safety      = "0.3+智力*0.4=" + _r2(p.w_safety) + " ← 智力=" + _r2(p.智力);
        meta.w_resource    = "0.1+智力*0.2=" + _r2(p.w_resource) + " ← 智力=" + _r2(p.智力);
        meta.w_positioning = "0.15+经验*0.2=" + _r2(p.w_positioning) + " ← 经验=" + _r2(p.经验);
        meta.w_combo       = "0.15+技术*0.3=" + _r2(p.w_combo) + " ← 技术=" + _r2(p.技术);

        // Layer 5 — 战术解锁
        meta.tacticsGrouping     = "谋略>=0.25→" + p.tacticsGrouping + " ← 谋略=" + _r2(p.谋略);
        meta.tacticsEvadeCluster = "谋略>=0.35→" + p.tacticsEvadeCluster + " ← 谋略=" + _r2(p.谋略);
        meta.tacticsSeekRecovery = "谋略>=0.45→" + p.tacticsSeekRecovery + " ← 谋略=" + _r2(p.谋略);

        p.__aiMeta = meta;
    }
};

_root.初始化佣兵NPC模板 = function() {
    var 佣兵模板协调器:Object=org.flashNight.arki.unit.PlayerStatRefreshCoordinator;
    var 佣兵模板范围:Object=佣兵模板协调器.beginOuterInitialization(this,null);
    try {
    this.获取佣兵装备属性 = _root.主角函数.获取佣兵装备属性;

    this.动画完毕 = _root.主角函数.动画完毕;
    //
    this.方向改变 = _root.主角函数.方向改变;
    this.移动 = _root.主角函数.移动;
    // this.跳跃上下移动 = _root.主角函数.跳跃上下移动;
    // this.被击移动 = _root.主角函数.被击移动;
    this.强制移动 = _root.主角函数.强制移动;
    this.非主角外观刷新 = _root.主角函数.非主角外观刷新;
    this.状态改变 = _root.主角函数.状态改变;

    this.根据等级初始数值 = _root.主角函数.根据等级初始数值;
    this.行走 = _root.主角函数.行走;

    // this.死亡检测 = _root.主角函数.死亡检测;

    this.装载生命周期函数 = _root.主角函数.装载生命周期函数;
    this.完成生命周期函数装载 = _root.主角函数.完成生命周期函数装载;

    this.删除可雇用单位 = function() {
        this.removeMovieClip();
    }

    最小经验值 = 1;
    最大经验值 = 1;
    hp_min = 2000000;
    hp_max = 10000000;
    mp_min = 100;
    mp_max = 600;
    速度_min = 40;
    速度_max = 60;
    空手攻击力_min = 10;
    空手攻击力_max = 150;
    被击硬直度_min = 1000;
    被击硬直度_max = 200;
    躲闪率_min = 10;
    躲闪率_max = 2;
    基本防御力_min = 1000;
    基本防御力_max = 4000;
    内力 = 65 + Math.floor(等级 * 0.56);
    if (!this.装备防御力)
        this.装备防御力 = 0;

    //新加属性
    重量 = 0;
    基础命中率 = 10;
    命中率 = 基础命中率;
    基础韧性系数 = 1;
    韧性系数 = 基础韧性系数;

    操控编号 = -1;

    状态 = 攻击模式 + "站立";
    方向 = 方向 ? 方向 : "右";
    击中效果 = 击中效果 ? 击中效果 : "飙血";
    Z轴坐标 = this._y;
    浮空 = false;
    倒地 = false;
    硬直中 = false;

    身高转换值 = UnitUtil.getHeightPercentage(this.身高);
    this._xscale = 身高转换值;
    this._yscale = 身高转换值;
    myxscale = this._xscale;
    // swapDepths 已由 DepthManager 在 StaticInitializer.initializeUnit 中统一处理

    //状态机类型为佣兵NPC
    this.unitAIType = "Mecenary";

    根据等级初始数值(等级);
    方向改变(方向);
    佣兵模板协调器.finishOuterAfterState(this,状态,佣兵模板范围);
    } catch(佣兵模板错误) {
        佣兵模板协调器.failOuterInitialization(佣兵模板范围,佣兵模板错误);throw 佣兵模板错误;
    }
};
