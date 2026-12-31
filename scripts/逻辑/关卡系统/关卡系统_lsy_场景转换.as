//加载人物相关

_root.操控目标表 = [_root.控制目标];


// 场景就绪时，若主角位置处于碰撞中，则尝试挤出到最近合法点（一次性挂钩，避免重复注册）
EventBus.getInstance().subscribe("SceneReady", function(readyWorld:Object, arrivalToken:String, readyIdentity:Object):Void {
	var hero:MovieClip = TargetCacheManager.findHero();
	if (hero && !Mover.isMovieClipPositionValid(hero)) {
		var pushed:Boolean = Mover.pushOutFromCollision(hero, 180, 8, 30);
		if (!pushed) {
			Mover.enforceScreenBounds(hero);
		}
	}
	org.flashNight.arki.scene.StageRunSession.onSceneReady(readyWorld, arrivalToken, readyIdentity);
}, null);

// HP/MP 在实际清场的最终写入边界采样；这里仅保留原攻击模式选择。
_root.转场景记录数据 = function(){
    _root.转场景记录数据第一次记录 = true;
    _root.转场景数据[2] = _root.gameworld[_root.控制目标].攻击模式;
}

_root.转场景数据传递 = function(){
    var 属性场景协调器:Object=org.flashNight.arki.unit.PlayerStatRefreshCoordinator;
    var 属性场景范围:Object=属性场景协调器.beginSceneInitialization(_root.gameworld);
    try {
	if (_root.加载我方人物(_root.场景进入横坐标,_root.场景进入纵坐标) === false) return;
	if (_root.新出生){
		_root.转场景数据 = [0, 0, "空手"];
		佣兵同伴血量记录 = [-1, -1, -1];

		_root.新出生 = false;
		return;
	}

	var 操控对象 = _root.gameworld[_root.控制目标];

	if (转场景记录数据第一次记录){
		操控对象.攻击模式切换(_root.转场景数据[2]);
		操控对象.攻击模式 = _root.转场景数据[2];
		// 操控对象.长枪射击次数 = _root.转场景数据[3];
		// 操控对象.手枪射击次数 = _root.转场景数据[4];
		// 操控对象.手枪2射击次数 = _root.转场景数据[5];
	}

	// 重置场景切换冷却计数，防止加载期间持续按键导致的穿墙问题
	_root.场景转换函数.上次切换帧数 = _root.帧计时器.当前帧数;
    } catch(属性场景错误) {属性场景协调器.failSceneInitialization(属性场景范围,属性场景错误);throw 属性场景错误;}
    finally {org.flashNight.arki.scene.PlayerSceneLifecycle.acceptSceneResult(属性场景范围,属性场景协调器.endSceneInitialization(属性场景范围));}
}

_root.转场景数据 = [0, 0, "空手"];
_root.新出生 = true;
_root.转场景记录数据第一次记录 = false;

// _root.联机2015加载主角 = function(地点X, 地点Y)
// {
// 	_root.gameworld.attachMovie("主角-男",_root.控制目标,_root.gameworld.getNextHighestDepth(),{_x:地点X, _y:地点Y, 是否为敌人:false, 身高:_root.身高, 名字:_root.角色名, 等级:_root.等级, 性别:_root.性别, 用户ID:_root.accId, 是否允许发送联机数据:true});
	// _root.玩家信息界面.刷新hp显示();
	// _root.玩家信息界面.刷新mp显示();
// }

_root.加载我方人物 = function(地点X, 地点Y){
    if (!org.flashNight.arki.scene.PlayerSceneLifecycle.prepareScene(_root.gameworld,true)) return false;
    var 属性加载协调器:Object=org.flashNight.arki.unit.PlayerStatRefreshCoordinator;
    var 属性加载范围:Object=属性加载协调器.beginSceneInitialization(_root.gameworld);
    try {
	var 就绪世界:MovieClip = _root.gameworld;
	var 就绪身份:Object = org.flashNight.arki.scene.StageReturnFlow.worldIdentity(就绪世界);
	var 到达令牌:String = 就绪世界.__stageReturnToken;
	var 出生配置:Object = org.flashNight.arki.scene.ControlledEnemyLifecycle.createSpawn(_root, 地点X, 地点Y, false);
	if (出生配置 == null) return;
	_root.加载游戏世界人物(出生配置.identifier, _root.控制目标, _root.gameworld.getNextHighestDepth(), 出生配置.parameters);
	_root.玩家信息界面.刷新hp显示();
	_root.玩家信息界面.刷新mp显示();
	_root.玩家信息界面.刷新经验值显示();
	// _root.添加其他玩家();
	_root.加载佣兵(地点X,地点Y);
	_root.加载宠物(地点X,地点Y);


    } catch(属性加载错误) {属性加载协调器.failSceneInitialization(属性加载范围,属性加载错误);throw 属性加载错误;}
    finally {
        org.flashNight.arki.scene.PlayerSceneLifecycle.acceptSceneResult(属性加载范围,属性加载协调器.endSceneInitialization(属性加载范围));
        org.flashNight.arki.scene.PlayerSceneLifecycle.finishSceneSetup(就绪世界);
    }
}

_root.加载主角和战宠 = function(地点X, 地点Y){
    if (!org.flashNight.arki.scene.PlayerSceneLifecycle.prepareScene(_root.gameworld,false)) return false;
    var 属性特例协调器:Object=org.flashNight.arki.unit.PlayerStatRefreshCoordinator;
    var 属性特例范围:Object=属性特例协调器.beginSceneInitialization(_root.gameworld);
    try {
    var 玩家世界:MovieClip = _root.gameworld;
    var 玩家世界身份:Object = 玩家世界.__stageReturnWorldIdentity;
	var 出生配置:Object = org.flashNight.arki.scene.ControlledEnemyLifecycle.createSpawn(_root, 地点X, 地点Y, true);
	if (出生配置 == null) return;
	_root.加载游戏世界人物(出生配置.identifier, _root.控制目标, _root.gameworld.getNextHighestDepth(), 出生配置.parameters);
	_root.玩家信息界面.刷新hp显示();
	_root.玩家信息界面.刷新mp显示();
	// _root.添加其他玩家();
	_root.加载宠物(地点X,地点Y);

    } catch(属性特例错误) {属性特例协调器.failSceneInitialization(属性特例范围,属性特例错误);throw 属性特例错误;}
    finally {
        org.flashNight.arki.scene.PlayerSceneLifecycle.acceptSceneResult(属性特例范围,属性特例协调器.endSceneInitialization(属性特例范围));
        org.flashNight.arki.scene.PlayerSceneLifecycle.finishSceneSetup(玩家世界);
    }
}

// issue #7 bug4：从 加载佣兵 抽出的「单佣兵进场」，供 handleDeploy 即时上人复用。
// 参数块与下方 加载佣兵 的 attach 保持一致；如改 merc spawn 参数需两处同步。
_root.加载单个佣兵 = function(i, 地点X, 地点Y){
	var 同伴信息 = _root.同伴数据[i];
	if (!(_root.佣兵是否出战信息[i] == 1 && 同伴信息[1] != undefined && 同伴信息[1] != "undefined")) return null;
	// 佣兵装备托管一期：出战生成逐槽取「托管有效克隆 ?? 预设字符串」（docs/佣兵装备托管-设计-2026-08-23.md §5）
	var 装备解析 = org.flashNight.arki.merc.MercLoadoutService.buildSpawnLoadout(同伴信息);
	var 当前佣兵 = _root.加载游戏世界人物("主角-男","同伴" + i,_root.gameworld.getNextHighestDepth(),{
		_x:地点X + random(10),
		_y:地点Y + random(10),
		用户ID:同伴信息[2],
		是否为敌人:false,
		身高:同伴信息[3],
		名字:同伴信息[1],
		等级:同伴信息[0],
		脸型:同伴信息[4],
		发型:同伴信息[5],
		头部装备:装备解析.头部装备,
		上装装备:装备解析.上装装备,
		手部装备:装备解析.手部装备,
		下装装备:装备解析.下装装备,
		脚部装备:装备解析.脚部装备,
		颈部装备:装备解析.颈部装备,
		长枪:装备解析.长枪,
		手枪:装备解析.手枪,
		手枪2:装备解析.手枪2,
		刀:装备解析.刀,
		手雷:同伴信息[16],
		性别:同伴信息[17],
		是否为佣兵:true,
		佣兵是否出战信息id:i, __hudAllyRole:"merc"
	});
	if(同伴信息[19]){
		当前佣兵.佣兵参数 = 同伴信息[19];
	}
	return 当前佣兵;
}

_root.加载佣兵 = function(地点X, 地点Y){
	if((!_root.限制系统.limitLevel || _root.难度等级 >= _root.限制系统.limitLevel) && _root.限制系统.DisableCompanion) return;
	// 标记本场景托管佣兵（issue #7 bug4：handleDeploy 即时上/撤人据此判定）
	_root.gameworld.佣兵已进场 = true;
    org.flashNight.arki.scene.PlayerSceneLifecycle.scheduleMercs(地点X,地点Y);
}

_root.删除场景上佣兵 = function(){
/*	for (var i in _root.gameworld)
	{
		if (_root.gameworld[i].是否为佣兵 === true)
		{
			_root.gameworld[i].removeMovieClip();
		}
	}*/
	var i = 0;
	while (i < _root.佣兵个数限制){
		_root.gameworld["同伴" + i].removeMovieClip();
		i++;
	}
}

_root.加载敌方人物 = function(地点X, 地点Y, 站位映射){
	//目前这个函数只有角斗场用到
	for(var i = 0; i < _root.敌人同伴数; i++){
		var 敌人信息 = _root.敌人同伴数据[i];
		var spawnSlot:Object = (站位映射 != undefined && 站位映射.byIndex != undefined) ? 站位映射.byIndex[i] : undefined;
		var spawnX:Number;
		var spawnY:Number;
		if (spawnSlot != undefined && typeof spawnSlot.x == "number" && typeof spawnSlot.y == "number") {
			spawnX = spawnSlot.x;
			spawnY = spawnSlot.y;
		} else {
			var fallbackPt:Object = org.flashNight.arki.merc.ArenaController.evaluateLiveSpawnPoint(
				地点X + random(10), 地点Y + random(10));
			spawnX = fallbackPt.x;
			spawnY = fallbackPt.y;
		}
		var spawnFacing:String = (spawnSlot != undefined && spawnSlot.facing != undefined)
			? String(spawnSlot.facing)
			: ((站位映射 != undefined && 站位映射.enemyOnLeft === true) ? "右" : "左");
		var 敌人 = _root.加载游戏世界人物("主角-男", "敌人同伴" + i, _root.gameworld.getNextHighestDepth(), {
			__mercArenaOpponent:true, // 仅标出角斗场人形佣兵，不进入友军出战或存档路径
			_x:spawnX,
			_y:spawnY,
			方向:spawnFacing,
			是否为敌人:true,
			身高:敌人信息[3], 
			名字:敌人信息[1], 
			等级:敌人信息[0], 
			脸型:敌人信息[4], 
			发型:敌人信息[5], 
			头部装备:敌人信息[6], 
			上装装备:敌人信息[7], 
			手部装备:敌人信息[8], 
			下装装备:敌人信息[9], 
			脚部装备:敌人信息[10], 
			颈部装备:敌人信息[11], 
			长枪:敌人信息[12], 
			手枪:敌人信息[13], 
			手枪2:敌人信息[14], 
			刀:敌人信息[15], 
			手雷:敌人信息[16], 
			性别:敌人信息[17],
			产生源: "地图"
		});
		if(敌人 != undefined && typeof 敌人.方向改变 == "function"){
			敌人.方向改变(spawnFacing);
		}
		// 仅标准佣兵对战读取 authored XML；roster/mixed/escalation 继续由下方
		// 角斗场应用怪物安全覆盖强制清空掉落，不能共享这套规则。
		敌人.掉落物 = org.flashNight.arki.merc.ArenaDropRuleCatalog.resolveDrops(
			_root.竞技场掉落规则, "standard_merc", 敌人, null);
		// 数据侧性格透传：标准/隐藏对战的对手卡复用 MercPanelService.buildPersonality
		// （会合并 merc[19].性格），若此处不接上同一 佣兵参数 通道，卡片显示的六维就和
		// 实际参战 AI 的六维两套。只挂 性格 而不整份透传 敌人信息[19]：整份挂上会顺带
		// 激活 authored 被动技能（初始化可用技能读 佣兵参数.被动技能），那是未授权的难度变更。
		if(敌人信息[19] && 敌人信息[19].性格){
			敌人.佣兵参数 = {性格:敌人信息[19].性格};
		}
	}
}

// 角斗场「堕落/元战队/混编」模式生成 roster 敌人。
// 读 _root.角斗场roster阵容 = [{兵种:"兵种N", 等级:L} | {类型:"merc", 佣兵:[...]} , ...]，
// 兵种经 _root.兵种库 解析兵种名+属性，佣兵直接复用 MercLibrary tuple，
// 逐个 加载游戏世界人物（是否为敌人:true）。死亡递减 僵尸型敌人总个数 → 达 -敌人同伴数 触发
// 角斗场获胜，与人形机制完全一致（见 WaveSpawner finishRequirement / 角斗场计算敌人数）。
_root.角斗场读取单位参数 = function(单位:Object){
	if(单位 == undefined) return undefined;
	if(单位.Parameters != undefined) return 单位.Parameters;
	if(单位.parameters != undefined) return 单位.parameters;
	if(单位.参数 != undefined) return 单位.参数;
	return undefined;
}

_root.角斗场应用单位参数 = function(初始化:Object, 单位:Object):Void{
	var 参数 = _root.角斗场读取单位参数(单位);
	if(参数 != undefined && 参数 != null){
		org.flashNight.gesh.object.ObjectUtil.cloneParameters(初始化, 参数);
	}
}

_root.角斗场应用怪物安全覆盖 = function(目标:Object, 是否敌人:Boolean, 产生源:String):Void{
	目标.是否为敌人 = 是否敌人;
	目标.产生源 = 产生源;
	目标.掉落物 = [];
	目标.不掉钱 = true;
	目标.计算经验值 = function():Void{
		this.已加经验值 = true;
	};
}

_root.角斗场roster活体上限 = 12;
_root.角斗场roster补刷阈值 = 6;
_root.角斗场roster判胜冻结值 = -99999;

_root.角斗场生成roster单位 = function(单位:Object, 地点X:Number, 地点Y:Number, 序号:Number, 阵位:Object):Boolean{
	if(单位 == undefined) return false;
	var hasSlot:Boolean = (阵位 != undefined && typeof 阵位.x == "number" && typeof 阵位.y == "number");
	var spawnX:Number;
	var spawnY:Number;
	if (hasSlot) {
		spawnX = 阵位.x;
		spawnY = 阵位.y;
	} else {
		var fallbackPt:Object = org.flashNight.arki.merc.ArenaController.evaluateLiveSpawnPoint(
			地点X + random(160) - 80, 地点Y + random(120) - 60);
		spawnX = fallbackPt.x;
		spawnY = fallbackPt.y;
	}
	var spawnFacing:String = (阵位 != undefined && 阵位.facing != undefined) ? String(阵位.facing) : "左";
	if(单位.类型 == "merc" && 单位.佣兵 != undefined){
		var 敌人信息 = 单位.佣兵;
		var 敌人 = _root.加载游戏世界人物("主角-男", "敌人同伴" + 序号, _root.gameworld.getNextHighestDepth(), {
			__mercArenaOpponent:true, // 仅标出角斗场人形佣兵，不进入友军出战或存档路径
			_x:spawnX,
			_y:spawnY,
			方向:spawnFacing,
			是否为敌人:true,
			身高:敌人信息[3],
			名字:敌人信息[1],
			等级:敌人信息[0],
			脸型:敌人信息[4],
			发型:敌人信息[5],
			头部装备:敌人信息[6],
			上装装备:敌人信息[7],
			手部装备:敌人信息[8],
			下装装备:敌人信息[9],
			脚部装备:敌人信息[10],
			颈部装备:敌人信息[11],
			长枪:敌人信息[12],
			手枪:敌人信息[13],
			手枪2:敌人信息[14],
			刀:敌人信息[15],
			手雷:敌人信息[16],
			性别:敌人信息[17],
			产生源:"地图"
		});
		if(敌人 != undefined){
			if(typeof 敌人.方向改变 == "function"){
				敌人.方向改变(spawnFacing);
			}
			_root.角斗场应用怪物安全覆盖(敌人, true, "地图");
			return true;
		}
		return false;
	}
	var 属性 = _root.兵种库[单位.兵种];
	if(属性 == undefined) return false;
	var 初始化 = _root.duplicateOf(属性);
	初始化.兵种名 = null;        // 同 WaveSpawner.spawn：兵种名走第一参数 id，initObject 内置 null
	初始化.等级 = 单位.等级;
	_root.角斗场应用单位参数(初始化, 单位);
	_root.角斗场应用怪物安全覆盖(初始化, true, "地图"); // 参数可改行为，安全字段最后覆盖
	初始化._x = spawnX;
	初始化._y = spawnY;
	初始化.方向 = spawnFacing;
	var mc:MovieClip = _root.加载游戏世界人物(属性.兵种名, "敌人同伴" + 序号, _root.gameworld.getNextHighestDepth(), 初始化);
	if(mc != undefined){
		if(typeof mc.方向改变 == "function"){
			mc.方向改变(spawnFacing);
		}
		_root.角斗场应用怪物安全覆盖(mc, true, "地图");
		return true;
	}
	return false;
}

_root.角斗场roster当前活体数 = function():Number{
	var st = _root.角斗场roster状态;
	if(st == undefined) return 0;
	var 计数:Number = Number(_root.gameworld.地图.僵尸型敌人总个数);
	var 死亡数:Number = 0;
	if(!isNaN(计数) && 计数 < 0) 死亡数 = -计数;
	var 活体:Number = Number(st.已生成数) - 死亡数;
	if(isNaN(活体) || 活体 < 0) 活体 = 0;
	return 活体;
}

_root.角斗场roster刷新判胜门槛 = function():Void{
	var st = _root.角斗场roster状态;
	if(st != undefined && st.待刷索引 < st.阵容.length){
		org.flashNight.arki.scene.WaveSpawner.instance.finishRequirement = _root.角斗场roster判胜冻结值;
		return;
	}
	org.flashNight.arki.scene.WaveSpawner.instance.finishRequirement = -_root.敌人同伴数;
}

_root.角斗场roster停止补刷时钟 = function():Void{
	var st = _root.角斗场roster状态;
	if(st == undefined || st.clock == undefined) return;
	st.clock.onEnterFrame = null;
	st.clock.removeMovieClip();
	st.clock = undefined;
}

_root.角斗场roster补刷 = function(强制:Boolean):Void{
	var st = _root.角斗场roster状态;
	if(st == undefined) return;
	if(st.生成受阻 === true){
		_root.角斗场roster刷新判胜门槛();
		return;
	}
	var 活体:Number = 强制 ? 0 : _root.角斗场roster当前活体数();
	if(!强制 && 活体 > st.补刷阈值){
		_root.角斗场roster刷新判胜门槛();
		return;
	}
	var 预算:Number = st.活体上限 - 活体;
	if(预算 < 1 && !强制){
		_root.角斗场roster刷新判胜门槛();
		return;
	}
	while(预算 > 0 && st.待刷索引 < st.阵容.length){
		var 阵位索引:Number = st.待刷索引;
		var 单位 = st.阵容[阵位索引];
		var 序号:Number = st.生成序号;
		var 阵位:Object = (st.站位映射 != undefined && st.站位映射.byIndex != undefined)
			? st.站位映射.byIndex[阵位索引] : undefined;
		var 生成成功:Boolean = false;
		var 生成异常:Boolean = false;
		try {
			生成成功 = _root.角斗场生成roster单位(单位, st.地点X, st.地点Y, 序号, 阵位) === true;
		} catch(生成错误) {
			生成异常 = true;
			trace("[ArenaRoster] spawn outcome unknown index=" + 阵位索引 + ": " + 生成错误);
		}
		if(!生成成功){
			// false 在现役 10 帧节拍上最多尝试三次；未知异常可能已部分生成，立即暂停。
			// 失败不消费条目或序号，判胜持续冻结；仅撤退回基地后重新开局恢复。
			st.连续失败数++;
			if(生成异常 || st.连续失败数 >= 3){
				st.生成受阻 = true;
				_root.角斗场roster停止补刷时钟();
				trace("[ArenaRoster] refill paused index=" + 阵位索引 + " attempts=" + st.连续失败数);
				if(typeof _root.最上层发布文字提示 == "function"){
					try { _root.最上层发布文字提示("对手载入失败，当前对局已暂停补刷。请撤退返回基地后重试。"); }
					catch(提示错误) { trace("[ArenaRoster] pause notice failed: " + 提示错误); }
				}
			}
			break;
		}
		st.连续失败数 = 0;
		st.待刷索引++;
		st.生成序号++;
		st.已生成数++;
		_root.敌人同伴数 = st.已生成数;
		预算--;
	}
	if(st.待刷索引 >= st.阵容.length){
		_root.角斗场roster停止补刷时钟();
	}
	_root.角斗场roster刷新判胜门槛();
}

_root.角斗场roster启动补刷时钟 = function():Void{
	var st = _root.角斗场roster状态;
	if(st == undefined || st.clock != undefined || st.生成受阻 === true) return;
	var clip:MovieClip = _root.gameworld.createEmptyMovieClip("角斗场roster补刷时钟", _root.gameworld.getNextHighestDepth());
	clip.onEnterFrame = function():Void{
		var state = _root.角斗场roster状态;
		if(state == undefined){
			this.onEnterFrame = null;
			this.removeMovieClip();
			return;
		}
		if (_root.暂停 === true) return; // 独立 onEnterFrame 也要尊重开场与面板暂停
		state.pollFrame++;
		if(state.pollFrame < 10) return;
		state.pollFrame = 0;
		_root.角斗场roster补刷(false);
	};
	st.clock = clip;
}

_root.加载角斗场怪物 = function(地点X, 地点Y, 站位映射){
	var 阵容 = _root.角斗场roster阵容;
	if(阵容 == undefined) return;
	var 活体上限:Number = Number(_root.角斗场roster活体上限);
	if(isNaN(活体上限) || 活体上限 < 1) 活体上限 = 12;
	var 补刷阈值:Number = Number(_root.角斗场roster补刷阈值);
	if(isNaN(补刷阈值) || 补刷阈值 < 0 || 补刷阈值 >= 活体上限) 补刷阈值 = Math.floor(活体上限 / 2);
	_root.角斗场roster状态 = {
		阵容: 阵容,
		待刷索引: 0,
		生成序号: 0,
		已生成数: 0,
		连续失败数: 0,
		生成受阻: false,
		地点X: 地点X,
		地点Y: 地点Y,
		站位映射: 站位映射,
		活体上限: 活体上限,
		补刷阈值: 补刷阈值,
		pollFrame: 0,
		clock: undefined
	};
	_root.敌人同伴数 = 0;
	_root.角斗场roster补刷(true);
	if(_root.角斗场roster状态 != undefined && _root.角斗场roster状态.待刷索引 < 阵容.length){
		_root.角斗场roster启动补刷时钟();
	}
	_root.角斗场roster刷新判胜门槛();
}

// 单位的统一加载函数
_root.加载游戏世界人物 = function(id:String, name:String, depth:Number, initObject:Object):MovieClip{
	if(!initObject) {
		initObject = {兵种:id};
	}else{
		initObject.兵种 = id;
	}
    var nest:Object=_root.gameworld.__noahMotherEncounter;
    if(nest!=null && !nest.acceptSpawn(id,initObject)) {
        // 仅既有遭遇准入拒绝允许重试；attach 缺失/初始化失败不能伪装成容量满。
        if(initObject.__waveSpawnTicket != undefined) initObject.__waveSpawnTicket.retryable = true;
        return null;
    }
    org.flashNight.arki.scene.PlayerSceneLifecycle.prepareSpawn(id,name,initObject);
	// Only a newly born, currently controlled historical-CF6 hero gets mask history.
	// Existing actors and other routes are never retroactively declared mask-free.
	var maskRun:Object = _root._saveExt.bookRun;
	if (id === "主角-男" && name === _root.控制目标
		&& _root.当前关卡名 === "书中历险-毒刺行动"
		&& maskRun.bookId === "cf6-sting" && org.flashNight.arki.scene.BookDefinition.isCf6Route(maskRun.routeId)
		&& maskRun.outcome === "active" && maskRun.slot === String(_root.savePath)) {
		var maskInit:Object = org.flashNight.arki.scene.Cf6ActorMaskState.prepare(
			_root.gameworld, _root.gameworld.__stageReturnWorldIdentity, name, initObject);
		var maskActor:MovieClip = _root.gameworld.attachMovie(id, name, depth, maskInit);
		org.flashNight.arki.scene.Cf6ActorMaskState.bind(maskActor, maskInit);
		return maskActor;
	}
	var born:MovieClip=_root.gameworld.attachMovie(id, name, depth, initObject);
    if(nest!=null && born!=undefined)nest.registered(born,initObject);
    return born;
}


//场景转换相关
_root.关卡结束 = function(){
	// 先取得本轮胜利提交资格，迟到的旧事件不能越过撤退状态修改任务条件。
	if (!org.flashNight.arki.scene.StageRunSession.claimVictoryCompletion()) return;
	// 过关动画只是视觉投影；素材/渲染异常不得吞掉唯一的权威结算提交。
	try {
		EffectSystem.ScreenEffect("过关提示动画",Stage.width / 2,Stage.height / 2,100);
	} catch (stageFinishEffectError) {
		trace("[StageFinish] victory effect failed: " + stageFinishEffectError);
	}
	_root.FinishStage(_root.当前关卡名,_root.当前关卡难度);
	org.flashNight.arki.scene.StageReturnOptions.reset();
	org.flashNight.arki.scene.StageRunSession.notifyReturnOptionsChanged();
}

_root.获取关卡状态 = function():String{
	var stageManager = StageManager.instance;
	if(!stageManager.isActive) return null;
	if(stageManager.isFinished) return "Finished";
	if(stageManager.isFailed) return "Failed";
	return "Active";
}

_root.返回基地 = function(returnPlan:Object){
	if (!org.flashNight.arki.scene.StageRunSession.beginReturnAttempt(returnPlan)) return false;
	// 只把后继交给已受理的结算，同一世界的奖励提交确认后才切图。
	var 返回后继:Function = function():Boolean {
		// 书中角色不进入任何基地地图。先打开受限返回流程，再由同一书架权威换回原档。
	    if (org.flashNight.arki.scene.BookRunService.isBookStageContext()) {
	        if (org.flashNight.arki.scene.BookRunService.requestReturn()) return true;
	        return org.flashNight.arki.scene.StageRunSession.failReturnAttempt("return_base_failed");
	    }
		// 以下都是可选投影：任何一个 UI/限制/BGM 对象缺失或抛错，
		// 都不得阻塞其他清理与本次转场。
		try {
			if (_root.玩家信息界面 != undefined
					&& typeof _root.玩家信息界面.刷新hp显示 == "function") {
				_root.玩家信息界面.刷新hp显示();
			}
		} catch (refreshHpError) {
			trace("[ReturnBase] HP projection failed: " + refreshHpError);
		}
		try {
			if (_root.玩家信息界面 != undefined
					&& typeof _root.玩家信息界面.刷新mp显示 == "function") {
				_root.玩家信息界面.刷新mp显示();
			}
		} catch (refreshMpError) {
			trace("[ReturnBase] MP projection failed: " + refreshMpError);
		}
		try {
			if (_root.关卡结束界面 != undefined) {
				_root.关卡结束界面._visible = false;
				_root.关卡结束界面.关卡是否结束 = false;
			}
		} catch (settlementUiError) {
			trace("[ReturnBase] settlement UI projection failed: " + settlementUiError);
		}
		try {
			if (_root.限制系统 != undefined
					&& typeof _root.限制系统.clearEntries == "function") {
				_root.限制系统.clearEntries();
			}
		} catch (restrictionClearError) {
			trace("[ReturnBase] restriction cleanup failed: " + restrictionClearError);
		}
		try {
			if (_root.soundEffectManager != undefined
					&& typeof _root.soundEffectManager.stopBGMForTransition == "function") {
				_root.soundEffectManager.stopBGMForTransition();
			}
		} catch (bgmStopError) {
			trace("[ReturnBase] BGM transition projection failed: " + bgmStopError);
		}

		var 返回前主角:MovieClip;
		try {
			返回前主角 = org.flashNight.arki.unit.UnitComponent.Targetcache.TargetCacheManager.findHero();
		} catch (findHeroError) {
			返回前主角 = undefined;
			trace("[ReturnBase] hero lookup failed: " + findHeroError);
		}
		// 死亡伤害可以把 hp 压到负数；主角已被回收时也应允许从医务室恢复，
		// 不能让转场入口因一次空引用把玩家永久留在结算态。
		// 健康角色必须原样传递既有 frame label/number，不在这里改型或猜测默认帧。
		var 返回目标帧 = org.flashNight.arki.scene.StageReturnFlow.destination(_root.关卡地图帧值);
		var 返回前生命值:Number = 返回前主角 == undefined
			? NaN : Number(返回前主角.hp);
		if (返回前主角 == undefined || isNaN(返回前生命值) || 返回前生命值 <= 0) {
			返回目标帧 = "医务室";
		}
		返回目标帧 = org.flashNight.arki.scene.BookRunService.returnFrame(返回目标帧);

		var 返回前关卡管理器:org.flashNight.arki.scene.StageManager =
			org.flashNight.arki.scene.StageManager.instance;
		var 原新出生标志 = _root.新出生;
		var 原场景进入位置名 = _root.场景进入位置名;
		var 原关卡类型 = _root.关卡类型;
		var 返回令牌:String = org.flashNight.arki.scene.StageReturnFlow.prepareTransition(返回目标帧);
		_root.新出生 = true;
		_root.场景进入位置名 = "出生地";
		_root.关卡类型 = "";
		try {
			if (typeof _root.淡出动画.淡出跳转帧 != "function") {
				throw new Error("return fade unavailable");
			}
			if (_root.淡出动画.淡出跳转帧(返回目标帧, 返回令牌) !== true) {
				throw new Error("return fade rejected");
			}
			org.flashNight.arki.scene.StageReturnFlow.acceptTransition(返回令牌);
		} catch (fadeError) {
			// onReturnBaseStarted 已是幂等冻结；不 clear，让玩家第二次点击可重试同一转场。
			_root.新出生 = 原新出生标志;
			_root.场景进入位置名 = 原场景进入位置名;
			_root.关卡类型 = 原关卡类型;
			org.flashNight.arki.scene.StageReturnFlow.cancelTransition(返回令牌);
			trace("[ReturnBase] fade transition failed: " + fadeError);
			return org.flashNight.arki.scene.StageRunSession.failReturnAttempt("transition_failed");
		}
		org.flashNight.arki.scene.StageRunSession.completeReturnAttempt();

		// fade 已接受后立即提交权威 manager 清理；后续投影不得将其阻断。
		try {
			if (返回前关卡管理器 != null) 返回前关卡管理器.clear();
		} catch (stageClearError) {
			trace("[ReturnBase] StageManager.clear failed: " + stageClearError);
		}
		// 即使 manager 的附属清理抛错，对外战斗态也必须最终收口。
		_root.当前为战斗地图 = false;
		try {
			if (返回前关卡管理器 != null) 返回前关卡管理器.isActive = false;
		} catch (stageInactiveError) {
			trace("[ReturnBase] StageManager inactive projection failed: " + stageInactiveError);
		}
		return true;
	};
	try {
		if (org.flashNight.arki.scene.StageRunSession.onReturnBaseStarted(返回后继)) return true;
	} catch (prepareError) {
		org.flashNight.arki.scene.StageRunSession.failReturnAttempt("settlement_prepare_failed");
		trace("[ReturnBase] settlement preparation failed: " + prepareError);
	}
	_root.发布消息(_root.获得翻译("关卡结算尚未准备完成，请稍后重试返回基地。"));
	return false;
}


//门函数

_root.场景转换函数 = new Object();

_root.场景转换函数.上次切换帧数 = 0;
_root.场景转换函数.Web选关打开中 = false;

_root.场景转换函数.请求打开Web选关 = function(source){
	if (_root.场景转换函数.Web选关打开中) return true;
	if (_root.gameCommands == undefined || _root.gameCommands["openWebStageSelect"] == undefined) return false;
	var requestSource:String = (source != undefined && source != "") ? String(source) : "as2_stage_map_door";
	var stageFrameLabel:String = String(_root.关卡地图帧值 || "基地门口");
	var currentSceneLabel:String = String(_root.关卡标志 || "");
	if (currentSceneLabel.indexOf("地图-") == 0) stageFrameLabel = currentSceneLabel;
	var ok:Boolean = _root.gameCommands["openWebStageSelect"]({
		source: requestSource,
		frameLabel: stageFrameLabel,
		returnFrameLabel: String(_root.关卡地图帧值 || "基地门口")
	}) == true;
	if (ok) _root.场景转换函数.Web选关打开中 = true;
	return ok;
}

_root.场景转换函数.门方向按住 = function(actor:MovieClip, vk:Number, door:MovieClip):Boolean {
	var input:Object = _root.GameInput;
	if (input.passiveActive === true) {
		if (_root.暂停 || !input.isInputAdmitted()) return false;
		var pressed:Boolean = input.getActorPress(actor, vk) > 0;
		if (door != null)
			return org.flashNight.arki.scene.BattleDoorInput.allowsExit(actor,door,vk,pressed,_root.server.currentFrame);
		if (!pressed) return false;
	}
	switch (vk) {
		case _root.上键: return Boolean(actor.上行);
		case _root.下键: return Boolean(actor.下行);
		case _root.左键: return Boolean(actor.左行);
		case _root.右键: return Boolean(actor.右行);
	}
	return false;
};

_root.场景转换函数.切换场景 = function(对应门名, 目标场景帧, 开门效果, 同时按键值){
	var 游戏世界 = _root.gameworld;
	if (!游戏世界.允许通行) return;
	if (_root.场景转换函数.Web选关打开中) return;

	var 控制对象 = 游戏世界[_root.控制目标];
	var 选关:Boolean = 目标场景帧 == "关卡地图";
	var currentFrame:Number = _root.帧计时器.当前帧数;
	if (!(控制对象.hp > 0) || 目标场景帧 == "" || (currentFrame - _root.场景转换函数.上次切换帧数 <= 15)
			|| !_root.场景转换函数.门方向按住(控制对象,同时按键值,选关 ? null : this)
			|| !this.hitTest(控制对象.area)) return;
	var pt:Object = {x:控制对象._x, y:控制对象.Z轴坐标};
	游戏世界.localToGlobal(pt);
	if (!this.hitTest(pt.x,pt.y,true)) return;
	if (选关) {
		_root.场景转换函数.上次切换帧数 = currentFrame;
		if (!_root.场景转换函数.请求打开Web选关("as2_legacy_stage_gate"))
			_root.最上层发布文字提示("选关面板暂时无法打开，请稍后重试。");
		return;
	}
	var 效果:MovieClip = (开门效果 == null || 开门效果 == "") ? null : 游戏世界[开门效果];
	if (!org.flashNight.arki.scene.PlayerSceneLifecycle.requestDoor(目标场景帧,对应门名,效果,true)) return;
	_root.场景转换函数.上次切换帧数 = currentFrame;
	this.gotoAndStop(3);
}

_root.场景转换函数.打开Web选关 = function(对应门名, 目标场景帧, 开门效果, 同时按键值, source){
	var 游戏世界 = _root.gameworld;
	if (!游戏世界.允许通行) return;
	if (_root.场景转换函数.Web选关打开中) return;

	var 控制对象 = 游戏世界[_root.控制目标];
	var 对应方向:Boolean = _root.场景转换函数.门方向按住(控制对象, 同时按键值);

	var currentFrame:Number = _root.帧计时器.当前帧数;
	if ((currentFrame - _root.场景转换函数.上次切换帧数 > 15) && 对应方向 && this.hitTest(控制对象.area) && 控制对象.hp > 0){
		var pt = {x:控制对象._x, y:控制对象.Z轴坐标};
		游戏世界.localToGlobal(pt);
		if (this.hitTest(pt.x, pt.y, true)){
			_root.场景进入位置名 = 对应门名;
			_root.转场景记录数据();
			_root.场景转换函数.上次切换帧数 = currentFrame;

			if (!_root.场景转换函数.请求打开Web选关(source))
				_root.最上层发布文字提示("选关面板暂时无法打开，请稍后重试。");
		}
	}
}

// _root.场景转换函数.切换场景 = function(){
// 	_root.发布消息("切换场景");
// 	this.onEnterFrame = undefined;
// }

_root.场景转换函数.是否从门加载角色 = function(){
	if (!this.是否从门加载主角) return;
	var 命中入口:Boolean = (_root.场景进入位置名 == this._name);
	if (!命中入口 && this._name == "出生地" && _root.gameworld != undefined
			&& _root.gameworld[_root.控制目标] == undefined) {
		var 入口名:String = String(_root.场景进入位置名 || "");
		if (入口名 == "" || _root.gameworld[入口名] == undefined) {
			_root.场景进入位置名 = "出生地";
			命中入口 = true;
		}
	}
	if (命中入口){
		// _root.gameworld鼠标横向位置 = this._x;
		// _root.gameworld鼠标纵向位置 = this._y;
		_root.场景进入横坐标 = this._x;
		_root.场景进入纵坐标 = this._y;
		_root.转场景数据传递();
	}
}


//地图帧跳转相关
_root.防止播放跳关 = function(){
	if (_root.关卡标志 != undefined){
		_root.跳转地图(_root.关卡标志);
	}
}

_root.从加载失败返回 = function():Boolean {
    return org.flashNight.arki.scene.StageReturnFlow.returnFromLoadFailure(_root.关卡地图帧值);
}

_root.跳转地图 = function(跳转帧, 返回令牌:String){
	if (!org.flashNight.arki.scene.StageReturnFlow.beginSceneLoad(返回令牌, 跳转帧)) return;
    org.flashNight.arki.scene.SceneTransitionGuard.beginNavigation(_root);
    org.flashNight.arki.ui.SceneTransitionService.applyDoorArrival(_root.淡出动画,跳转帧);
    org.flashNight.arki.ui.BookshelfPanelService.loadBoundary(跳转帧, _root.完成地图跳转);
}

_root.完成地图跳转 = function(跳转帧, 已就绪:Boolean){
    if (!已就绪) {
        _root.关卡标志 = 跳转帧;
        _root.淡出动画.gotoAndStop("加载失败");
        return;
    }
	_root.关卡标志 = 跳转帧;
	_root.当前为战斗地图 = false;
	_root.soundEffectManager.notifyLeaveBattle();
	// 检索环境xml中是否存在对应的基地地图或外部地图
	if(WeatherSystem.getInstance().getEnvConfig().hasSceneEnv(_root.关卡标志)){
		// 通过关卡标志是否有"地图-"前缀来区分基地/外部地图
		跳转帧 = _root.关卡标志.indexOf("地图-") === 0 ? "外部地图" : "基地地图";
	}
    // 复用本进程真正创建过场景的显示帧，不依赖书架入场/返回的多帧加载段。
    // 清场、换槽和SceneReady/呈现确认均仍走原权威；战斗快速路径仅属于Lee临时槽。
    var 场景显示帧:Number = org.flashNight.arki.scene.SceneTransitionGuard.observedSharedSceneFrame(_root, 跳转帧);
    if (场景显示帧 > 0) {
        if (跳转帧 === "wuxianguotu_1")
            org.flashNight.arki.scene.SceneTransitionGuard.watchLeeStageNavigation(
                _root, org.flashNight.arki.scene.StageManager.instance, 场景显示帧);
        if (_root._currentframe === 场景显示帧) {
            if (跳转帧 === "基地地图") _root.加载共享场景("基地场景-" + _root.关卡标志);
            else if (跳转帧 === "外部地图") {
                org.flashNight.arki.scene.SceneTransitionGuard.noteExternalNavigation(_root,_root.关卡标志,"same_frame",场景显示帧);
                _root.加载共享场景(_root.关卡标志);
            }
            else {
                // 与无限过图定位器的unload/load顺序一致，避免旧波次监听留到新世界。
                _root.生存模式关闭();
                _root.无限过图模式 = false;
                _root.加载共享场景("wuxianguotu_1");
                _root.开启生存模式();
            }
        } else {
            if (!org.flashNight.arki.scene.SharedScenePlacement.retireIdle(_root)) {
                _root.发布消息("[CameraPlacement] " + org.flashNight.arki.scene.SharedScenePlacement.lastError);
                _root.淡出动画.gotoAndStop("加载失败");
                return;
            }
            if (跳转帧 === "外部地图")
                org.flashNight.arki.scene.SceneTransitionGuard.noteExternalNavigation(_root,_root.关卡标志,"remembered_frame",场景显示帧);
            _root.gotoAndPlay(场景显示帧);
        }
        return;
    }
    if (!org.flashNight.arki.scene.SharedScenePlacement.retireIdle(_root)) {
                _root.发布消息("[CameraPlacement] " + org.flashNight.arki.scene.SharedScenePlacement.lastError);
                _root.淡出动画.gotoAndStop("加载失败");
                return;
            }
    if (跳转帧 === "外部地图")
        org.flashNight.arki.scene.SceneTransitionGuard.noteExternalNavigation(_root,_root.关卡标志,"label",0);
	_root.gotoAndPlay(跳转帧);
}


_root.加载共享场景 = function(加载场景名){
	var 场景初始值:Object = org.flashNight.arki.scene.StageReturnFlow.sceneInit(加载场景名);
	var gw:MovieClip = org.flashNight.arki.scene.SharedScenePlacement.attach(_root,加载场景名,场景初始值);
    if (gw == undefined) {
        _root.发布消息("[CameraPlacement] " + org.flashNight.arki.scene.SharedScenePlacement.lastError);
        _root.淡出动画.gotoAndStop("加载失败");
        return;
    }
	gw.场景名 = 加载场景名;
	SceneManager.instance.initGameWorld(gw);
    org.flashNight.arki.scene.SceneTransitionGuard.rememberSharedSceneFrame(_root, 加载场景名);
}


_root.场景转换函数.场景切换时补充玩家弹药 = function(){
	if(_root.当前为战斗地图) return;
    org.flashNight.arki.unit.Action.Shoot.WeaponAmmoRuntime.endSortie();
	var 装备栏 = _root.物品栏.装备栏;
	var keys = ["长枪", "手枪", "手枪2"];
	for(var i=0; i<keys.length; i++){
		var item = 装备栏.getItem(keys[i]);
		if(item.value.level > 0){
            if (typeof item.getData == "function") {
                org.flashNight.arki.unit.Action.Shoot.WeaponAmmoRuntime.migrateItem(item, item.getData().data);
            }
			org.flashNight.arki.unit.Action.Shoot.WeaponAmmoRuntime.supplyValue(item.value, true);
			item.value.reloadCount = 0;
			if (keys[i] == "长枪") {
				item.value.subweaponShot = 0;
				item.value.subweaponReloadCount = 0;
			}
		}
	}
}



// 转换场景画面完全淡出时移除组件
_root.__安排游戏世界清理重试 = function(清理请求:Object):Void {
	if (_root.__游戏世界清理重试请求 === 清理请求) return;
	if (_root.帧计时器 == undefined
			|| typeof _root.帧计时器.添加单次任务 != "function") {
		_root.发布消息("[SceneManager] 战利品权威尚未收敛，缺少帧计时器；场景切换保持阻塞");
		return;
	}
	_root.__游戏世界清理重试请求 = 清理请求;
	_root.帧计时器.添加单次任务(function():Void {
		if (_root.__游戏世界清理重试请求 !== 清理请求) return;
		_root.__游戏世界清理重试请求 = undefined;
		if (!org.flashNight.arki.scene.SceneTransitionGuard.isCurrent(清理请求)) return;
		if (_root.清除游戏世界组件(清理请求)) {
			if (org.flashNight.arki.scene.SceneTransitionGuard.ownsFade(清理请求)
					&& typeof _root.淡出动画.play == "function") {
				if (typeof _root.完成Web清场 != "function"
						|| !_root.完成Web清场(_root.淡出动画)) _root.淡出动画.play();
			}
		}
	}, 1);
}

_root.清除游戏世界组件 = function(清理请求:Object):Boolean{
	if (清理请求 == undefined) 清理请求 = org.flashNight.arki.scene.SceneTransitionGuard.captureCleanup();
	if (!org.flashNight.arki.scene.SceneTransitionGuard.allowCleanup(清理请求)) return false;
	// 彻底移除gameworld
	if (!SceneManager.instance.removeGameWorld(清理请求)) {
		// 淡出动画 frame 5 之后会在 frame 12 无条件跳图；先钉停当前时间线，
		// 仅在权威 journal/effects/transport 全部收敛并完成 teardown 后续播。
		if (_root.淡出动画 != undefined && typeof _root.淡出动画.stop == "function") {
			_root.淡出动画.stop();
		}
        if (SceneManager.instance.cleanupBlockedReason === "resource_invalid"
                || SceneManager.instance.cleanupBlockedReason === "resource_identity_invalid"
                || SceneManager.instance.cleanupBlockedReason === "growth_inputs_pending") {
            org.flashNight.arki.scene.SceneTransitionGuard.cancelCleanup(清理请求,SceneManager.instance.cleanupBlockedReason);
        }
        if (SceneManager.instance.cleanupBlockedReason === "loot_pending")
            _root.__安排游戏世界清理重试(清理请求);
		return false;
	}
	
	// 清场成功后立即停用根时间轴刷新器，下一张图完成环境配置时再启用。
	org.flashNight.arki.merc.MercSpawner.configureGate(_root.gameworld, NaN);

	// 清除游戏世界相关组件
	CollisionLayerRenderer.clearAll();
	// 定位器低槽由 SceneManager 成对归还；仅真正跳帧前显式退役。
	_root.层级管理器.检查层级范围();
	_root.卸载后景();

	// 清除重置部分绑定gameworld的数据组件
	_root.帧计时器.unitUpdateWheel.reset();

	//关闭UI
	_root.卸载外部UI();
	_root.卸载全屏UI();
	
	// 先清 followingEvent 再关：场景取消语义是“绝不执行后续事件”，
	// 旧顺序允许 close 帧/onClose 抢跑发布。
	_root.对话框界面.followingEvent = null;
	_root.对话框界面.关闭();

	_root.关卡结束界面._visible = false;
	_root.关卡结束界面.关卡是否结束 = false;

	// 补充玩家弹药
	_root.场景转换函数.场景切换时补充玩家弹药();

	// 清理鼠标拖拽状态，防止物品图标卡在鼠标上
	if (_root.鼠标代理 != undefined) {
		_root.鼠标代理.清理拖拽图标();
	} else if (_root.鼠标.物品图标容器.物品图标) {
		_root.鼠标.物品图标容器.物品图标.removeMovieClip();
	}
	_root.鼠标.gotoAndStop(1); // 恢复鼠标默认状态

    _root.注释结束();
	return true;
}
