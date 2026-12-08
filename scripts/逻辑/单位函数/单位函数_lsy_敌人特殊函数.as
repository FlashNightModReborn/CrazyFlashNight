
//基因虫
_root.敌人函数.基因虫兵种库 = [
	{兵种:"敌人-普通改造僵尸", 身高:175, 权重:2},
	{兵种:"敌人-兽化改造僵尸", 身高:175, 权重:2},
	{兵种:"敌人-普通爆炸僵尸", 身高:175, 权重:3},
	{兵种:"敌人-蛙型仿生僵尸", 身高:160, 权重:3},
	{兵种:"敌人-boss大僵尸", 身高:175, 权重:4},
	{兵种:"敌人-重型改造僵尸", 身高:175, 权重:4},
	{兵种:"敌人-普通基因虫", 身高:140, 权重:5},
	{兵种:"敌人-普通尸母", 身高:290, 权重:6}
];
//这边代码非常硬，后面做别的随机刷怪就不要抄这个了
_root.敌人函数.基因虫生成僵尸 = function(){
	var 兵种库 = _root.敌人函数.基因虫兵种库;
	var 总权重 = Math.floor(this.身高 / 50); //自然刷新的基因虫身高在150-290之间，即权重在3-5之间
	var 最大权重 = 总权重 > 6 ? 6 : 总权重;
	var 目标权重 = Math.floor(2 + random(最大权重 - 1));//从最小权重2到最大权重(2-6)之间随机选取一个权重
	var 生成数量;
	if(目标权重 == 5) {
		生成数量 = Math.floor((总权重 - 1) / 2); //硬代码让随机到权重5（小型基因虫）时分裂成多个
	}else {
		生成数量 = Math.floor((总权重 - 1) / 目标权重);
	}
	if(生成数量 < 1) 生成数量 = 1;//最小生成数量为1
	else if(生成数量 > 5) 生成数量 = 5;//最大生成数量为5
	var 目标权重兵种库 = [];
	for(var i=0; i<兵种库.length; i++){
		if(兵种库[i].权重 == 目标权重) 目标权重兵种库.push(兵种库[i]);
	}
	var nest:Object=_root.gameworld.__noahMotherEncounter;
    if(nest!=null){
        if(this.__noahTransformPlan==undefined)this.__noahTransformPlan={pool:目标权重兵种库,count:生成数量,weight:目标权重};
        目标权重兵种库=this.__noahTransformPlan.pool;生成数量=this.__noahTransformPlan.count;目标权重=this.__noahTransformPlan.weight;
        if(!nest.canProduce(生成数量,目标权重==6))return false;
    }
	var offset = 生成数量 * 8;
	var 名字 = "基因变身怪";
	var 是否为敌人 = this.是否为敌人;
	for(var i=0; i<生成数量; i++){
		var 目标兵种 = 目标权重兵种库[random(目标权重兵种库.length)];
		var shootX = this._x + random(2 * offset + 1) - offset;
		var shootY = this._y + random(2 * offset + 1) - offset;
		var 僵尸型敌人newname = this._name + 目标兵种.兵种 + i;
		_root.加载游戏世界人物(目标兵种.兵种,僵尸型敌人newname,_root.gameworld.getNextHighestDepth(),{_x:shootX, _y:shootY, 等级:等级, 名字:名字, 是否为敌人:是否为敌人, 身高:目标兵种.身高, 长枪:"", 手枪:"", 手枪2:"", 刀:"", 手雷:""});
	}
    if(nest!=null)this.__noahTransformed=true;
    return true;
};

// ==================== 诺艾尔特殊函数 ====================

/**
 * 诺艾尔叠盾技能
 *
 * 【功能】
 * 为诺艾尔添加护盾，护盾期间：
 * - 获得刚体状态
 * - 防御力提升（基础防御力 + 基础防御力 * 等级 / 100）
 * - 伤害类型变为魔法-冲
 * - 护盾容量 = 满血值 * 10%
 *
 * 【边界处理】
 * - 重复施放：清空旧盾后添加新盾（重置而非叠层）
 * - 护盾破碎：自动回滚所有状态
 * - 使用 removeShieldById() 按ID精确移除旧护盾，避免误清其他护盾
 * - 回调中校验护盾ID，避免其他护盾源触发误回滚
 *
 * @param 单位 目标单位（通常是 _parent）
 */
_root.敌人函数.诺艾尔叠盾 = function(单位:MovieClip):Void {
	if (!单位 || !单位.shield) return;

	// _root.发布消息("诺艾尔叠盾技能施放，正在添加护盾...");

	// 状态回滚函数：统一处理护盾结束后的状态恢复
	// 闭包读取当前基础防御力，确保回滚到正确值
	var 回滚护盾状态 = function():Void {
		单位.盾._visible = 0;
		单位.防御力 = 单位.基础防御力;
		单位.伤害类型 = undefined;
		单位.魔法伤害属性 = undefined;
		单位.刚体 = false;
		单位.诺艾尔护盾ID = undefined;

		// _root.发布消息("诺艾尔护盾已破碎，状态已回滚。");
	};

	// 重复施放时清除旧护盾
	// 使用 removeShieldById() 按ID精确移除，避免误清其他护盾（如栈模式下的其他护盾层）
	if (单位.诺艾尔护盾ID != undefined) {
		// 注意顺序：先保存ID，再回滚状态（回滚会清空ID），最后用保存的ID移除护盾
		var 旧护盾ID:Number = 单位.诺艾尔护盾ID;
		回滚护盾状态();
		单位.shield.removeShieldById(旧护盾ID);
	}

	// 显示护盾视觉
	单位.盾._visible = 1;

	// 护盾期间的状态设置
	单位.刚体 = true;
	单位.防御力 = 单位.基础防御力 + 单位.基础防御力 * 单位.等级 / 100;
	单位.伤害类型 = "魔法";
	单位.魔法伤害属性 = "冲";

	// 计算护盾容量（10%满血值）
	var 护盾容量:Number = 单位.hp满血值 * 0.1;

	// 添加临时护盾
	// strength = Infinity 表示无强度限制（兼容原始行为）
	// duration = -1 表示永久（直到破碎）
	var 当前护盾ID:Number = _root.护盾函数.添加临时护盾(单位, 护盾容量, Infinity, -1, "诺艾尔护盾", {
		onBreak: function(shield):Void {
			// 校验护盾ID，防止其他护盾源触发误回滚
			// 只有当破碎的是当前诺艾尔护盾时才回滚
			if (单位.诺艾尔护盾ID == shield.getId()) {
				回滚护盾状态();
			}
		}
	});

	// 记录护盾ID
	单位.诺艾尔护盾ID = 当前护盾ID;
};

// ==================== 雪女特殊函数 ====================

/**
 * 雪女护盾初始化/重建
 *
 * 【护盾特性】
 * - 中强度：可挡住中等威力攻击的特殊效果（斩杀/吸血/击溃等）
 * - 低容量：容易被击破
 * - 可充能：受击后延迟回充，鼓励玩家持续施压
 * - 破碎行为：普通状态下破碎后按ID移除护盾，进阶后破碎可自动回充
 *
 * 【数值设计】
 * - 容量：满血值 * 20%
 * - 强度：防御力 + 等级 * 系数（普通2，进阶后5）
 * - 回充速度：每帧1.67%容量（60帧/2秒回满）
 * - 回充延迟：30帧（1秒）
 *
 * 【使用场景】
 * - 初始化时调用：建立初始护盾
 * - 倒地起身时调用：重建护盾
 *
 * @param 单位 目标单位
 */
_root.敌人函数.雪女护盾 = function(单位:MovieClip):Void {
	if (!单位 || !单位.shield) return;

	// 移除旧的雪女护盾（如果有），使用ID精确移除避免误清其他护盾
	if (单位.雪女护盾ID != undefined) {
		单位.shield.removeShieldById(单位.雪女护盾ID);
		单位.雪女护盾ID = undefined;
	}

	// 护盾参数
	var 护盾容量:Number = 单位.hp满血值 * 0.2;    // 20%满血值
	var 已进阶:Boolean = 单位.宠物属性.晶能者;
	var 等级系数:Number = 已进阶 ? 5 : 2;          // 进阶后系数提升
	var 护盾强度:Number = 单位.防御力 + 单位.等级 * 等级系数;
	var 回充速度:Number = 护盾容量 / 60;           // 每帧1.67%容量（60帧/2秒回满）
	var 回充延迟:Number = 30;                      // 30帧延迟（1秒）

	// 添加充能护盾
	// 普通状态：破碎时按ID移除，只能通过倒地重建
	// 进阶后：破碎后可自动回充
	var callbacks:Object = 已进阶 ? null : {
		onBreak: function(shield):Void {
			// 校验护盾ID，防止其他护盾源触发误移除
			if (单位.雪女护盾ID == shield.getId()) {
				单位.shield.removeShieldById(单位.雪女护盾ID);
				单位.雪女护盾ID = undefined;
			}
		}
	};

	var 护盾ID:Number = _root.护盾函数.添加充能护盾(单位, 护盾容量, 护盾强度, 回充速度, 回充延迟, "雪女冰盾", callbacks);
	单位.雪女护盾ID = 护盾ID;
};

// ==================== 摇滚公园单位Buff函数 ====================
// 适用于：摇滚公园萝莉(吉他)、摇滚公园御姐(主唱)、摇滚公园少女(键盘)
// 这些单位在攻击时会为自己和同伴施加各种增益效果
//
// 【角色职能分工】
// - 萝莉(吉他)：主攻防增益
// - 御姐(主唱)：主回血
// - 少女(键盘)：主速度增益
//
// 【BuffManager集成 - 保守乘法】
// 增益通过BuffManager的MULT_POSITIVE（正向保守乘法）实现：
//   - 同属性的MULT_POSITIVE buff只取最大值，有效控制数值膨胀
//   - 使用固定ID确保同来源buff替换而非叠加，优化性能
//   - "摇滚速度": 速度乘数buff
//   - "摇滚攻击": 攻击乘数buff
//   - "摇滚防御": 防御乘数buff
// 当前乘数存储在单位的 _摇滚XX乘数 属性中（从1开始，1表示无增益）
//
// 注：韧性增益已移除以降低前期难度

/**
 * 摇滚公园单位 - 速度提升（保守乘法版）
 *
 * 【效果】
 * 通过BuffManager的MULT_POSITIVE提升单位的移动速度
 *
 * 【实现】
 * 使用固定ID "摇滚速度" 的buff，每次调用累加乘数增量并替换旧buff
 * 当前乘数存储在 单位._摇滚速度乘数 属性中（从1开始）
 * 由于行走Y/跑X/跑Y通过SpeedDeriveInitializer从行走X速度派生，
 * 只需修改行走X速度即可自动影响所有速度
 *
 * 【数值膨胀控制】
 * MULT_POSITIVE语义：同属性的所有正向保守乘法buff只取最大值
 * 即使有多个来源的速度增益，也只有最强的一个生效
 *
 * @param 单位 目标单位（通常是 _parent）
 * @param 乘数增量 每次调用增加的乘数值，默认为0.05（即5%）
 * @param 上限倍率 乘数上限，默认为2（即最多2倍速度）
 */
_root.敌人函数.摇滚速度提升 = function(单位:MovieClip, 乘数增量:Number, 上限倍率:Number):Void {
	if (isNaN(乘数增量)) 乘数增量 = 0.05;
	if (isNaN(上限倍率)) 上限倍率 = 2;

	// 初始化乘数（从1开始，1表示无增益）并记录开始时间
	if (isNaN(单位._摇滚速度乘数)) {
		单位._摇滚速度乘数 = 1;
		// 以下为调试日志相关变量，已注释
		// 单位._摇滚速度开始帧 = _root.帧计时器.当前帧数;
		// 单位._摇滚速度上次进度 = 0;
		// _root.服务器.发布服务器消息("摇滚速度开始", 单位._name + " 开始叠速度buff");
	}

	// 累加乘数但不超过上限
	if (单位._摇滚速度乘数 < 上限倍率) {
		单位._摇滚速度乘数 = Math.min(单位._摇滚速度乘数 + 乘数增量, 上限倍率);

		// 以下为调试日志，已注释
		// var 当前进度:Number = Math.floor((单位._摇滚速度乘数 - 1) / (上限倍率 - 1) * 10);
		// if (当前进度 > 单位._摇滚速度上次进度) {
		// 	单位._摇滚速度上次进度 = 当前进度;
		// 	var 耗时帧:Number = _root.帧计时器.当前帧数 - 单位._摇滚速度开始帧;
		// 	var 耗时秒:Number = Math.round(耗时帧 / 30 * 10) / 10;
		// 	if (当前进度 >= 10) {
		// 		_root.服务器.发布服务器消息("摇滚速度达到上限", 单位._name + " 达到" + 上限倍率 + "倍速度上限，耗时" + 耗时帧 + "帧(" + 耗时秒 + "秒)");
		// 	} else {
		// 		_root.服务器.发布服务器消息("摇滚速度进度", 单位._name + " 速度" + (当前进度 * 10) + "%，当前" + Math.round(单位._摇滚速度乘数 * 100) / 100 + "倍");
		// 	}
		// }

		// 创建并应用buff（同ID自动替换）
		// 使用MULT_POSITIVE确保同属性增益只取最大值
		// 只需修改行走X速度，其他速度通过SpeedDeriveInitializer自动派生
		var podBuff:PodBuff = new PodBuff("行走X速度", BuffCalculationType.MULT_POSITIVE, 单位._摇滚速度乘数);
		var metaBuff:MetaBuff = new MetaBuff([podBuff], [], 0);
		单位.buffManager.addBuff(metaBuff, "摇滚速度");
	}
};

/**
 * 摇滚公园单位 - 攻击力提升（保守乘法版）
 *
 * 【效果】
 * 通过BuffManager的MULT_POSITIVE提升单位的空手攻击力
 *
 * 【实现】
 * 使用固定ID "摇滚攻击" 的buff，每次调用累加乘数增量并替换旧buff
 * 当前乘数存储在 单位._摇滚攻击乘数 属性中（从1开始）
 *
 * 【数值膨胀控制】
 * MULT_POSITIVE语义：同属性的所有正向保守乘法buff只取最大值
 * 即使有多个来源的攻击增益，也只有最强的一个生效
 *
 * @param 单位 目标单位（通常是 _parent）
 * @param 乘数增量 每次调用增加的乘数值，默认为0.1（即10%）
 * @param 上限倍率 乘数上限，默认为5（即最多5倍攻击力）
 */
_root.敌人函数.摇滚攻击提升 = function(单位:MovieClip, 乘数增量:Number, 上限倍率:Number):Void {
	if (isNaN(乘数增量)) 乘数增量 = 0.1;
	if (isNaN(上限倍率)) 上限倍率 = 5;

	// 初始化乘数（从1开始，1表示无增益）
	if (isNaN(单位._摇滚攻击乘数)) {
		单位._摇滚攻击乘数 = 1;
		// 以下为调试日志相关变量，已注释
		// 单位._摇滚攻击开始帧 = _root.帧计时器.当前帧数;
		// 单位._摇滚攻击上次进度 = 0;
		// _root.服务器.发布服务器消息("摇滚攻击开始", 单位._name + " 开始叠攻击buff");
	}

	// 累加乘数但不超过上限
	if (单位._摇滚攻击乘数 < 上限倍率) {
		单位._摇滚攻击乘数 = Math.min(单位._摇滚攻击乘数 + 乘数增量, 上限倍率);

		// 以下为调试日志，已注释
		// var 当前进度:Number = Math.floor((单位._摇滚攻击乘数 - 1) / (上限倍率 - 1) * 10);
		// if (当前进度 > 单位._摇滚攻击上次进度) {
		// 	单位._摇滚攻击上次进度 = 当前进度;
		// 	var 耗时帧:Number = _root.帧计时器.当前帧数 - 单位._摇滚攻击开始帧;
		// 	var 耗时秒:Number = Math.round(耗时帧 / 30 * 10) / 10;
		// 	if (当前进度 >= 10) {
		// 		_root.服务器.发布服务器消息("摇滚攻击达到上限", 单位._name + " 达到" + 上限倍率 + "倍攻击上限，耗时" + 耗时帧 + "帧(" + 耗时秒 + "秒)");
		// 	} else {
		// 		_root.服务器.发布服务器消息("摇滚攻击进度", 单位._name + " 攻击" + (当前进度 * 10) + "%，当前" + Math.round(单位._摇滚攻击乘数 * 100) / 100 + "倍");
		// 	}
		// }

		// 创建并应用buff（同ID自动替换）
		// 使用MULT_POSITIVE确保同属性增益只取最大值
		var podBuff:PodBuff = new PodBuff("空手攻击力", BuffCalculationType.MULT_POSITIVE, 单位._摇滚攻击乘数);
		var metaBuff:MetaBuff = new MetaBuff([podBuff], [], 0);
		单位.buffManager.addBuff(metaBuff, "摇滚攻击");
	}
};

/**
 * 摇滚公园单位 - 防御力提升（保守乘法版）
 *
 * 【效果】
 * 通过BuffManager的MULT_POSITIVE提升单位的防御力
 *
 * 【实现】
 * 使用固定ID "摇滚防御" 的buff，每次调用累加乘数增量并替换旧buff
 * 当前乘数存储在 单位._摇滚防御乘数 属性中（从1开始）
 *
 * 【数值膨胀控制】
 * MULT_POSITIVE语义：同属性的所有正向保守乘法buff只取最大值
 * 即使有多个来源的防御增益，也只有最强的一个生效
 *
 * @param 单位 目标单位（通常是 _parent）
 * @param 乘数增量 每次调用增加的乘数值，默认为0.05（即5%）
 * @param 上限倍率 乘数上限，默认为10（即最多10倍防御力）
 */
_root.敌人函数.摇滚防御提升 = function(单位:MovieClip, 乘数增量:Number, 上限倍率:Number):Void {
	if (isNaN(乘数增量)) 乘数增量 = 0.05;
	if (isNaN(上限倍率)) 上限倍率 = 10;

	// 初始化乘数（从1开始，1表示无增益）
	if (isNaN(单位._摇滚防御乘数)) {
		单位._摇滚防御乘数 = 1;
		// 以下为调试日志相关变量，已注释
		// 单位._摇滚防御开始帧 = _root.帧计时器.当前帧数;
		// 单位._摇滚防御上次进度 = 0;
		// _root.服务器.发布服务器消息("摇滚防御开始", 单位._name + " 开始叠防御buff");
	}

	// 累加乘数但不超过上限
	if (单位._摇滚防御乘数 < 上限倍率) {
		单位._摇滚防御乘数 = Math.min(单位._摇滚防御乘数 + 乘数增量, 上限倍率);

		// 以下为调试日志，已注释
		// var 当前进度:Number = Math.floor((单位._摇滚防御乘数 - 1) / (上限倍率 - 1) * 10);
		// if (当前进度 > 单位._摇滚防御上次进度) {
		// 	单位._摇滚防御上次进度 = 当前进度;
		// 	var 耗时帧:Number = _root.帧计时器.当前帧数 - 单位._摇滚防御开始帧;
		// 	var 耗时秒:Number = Math.round(耗时帧 / 30 * 10) / 10;
		// 	if (当前进度 >= 10) {
		// 		_root.服务器.发布服务器消息("摇滚防御达到上限", 单位._name + " 达到" + 上限倍率 + "倍防御上限，耗时" + 耗时帧 + "帧(" + 耗时秒 + "秒)");
		// 	} else {
		// 		_root.服务器.发布服务器消息("摇滚防御进度", 单位._name + " 防御" + (当前进度 * 10) + "%，当前" + Math.round(单位._摇滚防御乘数 * 100) / 100 + "倍");
		// 	}
		// }

		// 创建并应用buff（同ID自动替换）
		// 使用MULT_POSITIVE确保同属性增益只取最大值
		var podBuff:PodBuff = new PodBuff("防御力", BuffCalculationType.MULT_POSITIVE, 单位._摇滚防御乘数);
		var metaBuff:MetaBuff = new MetaBuff([podBuff], [], 0);
		单位.buffManager.addBuff(metaBuff, "摇滚防御");
	}
};

/**
 * 摇滚公园单位 - 韧性提升（降低被击硬直）
 * 【已废弃】此函数保留但不再被调用，以降低前期难度
 *
 * 【效果】
 * 降低单位的被击硬直度，使其更难被打断
 *
 * 【前置条件】
 * 需要单位定义 基本被击硬直度 属性，否则增益不生效（保持原始行为）
 *
 * @param 单位 目标单位（通常是 _parent）
 * @param 减少量 每次调用减少的硬直度，默认为8
 * @param 下限倍率 相对于基本被击硬直度的下限倍率，默认为0.2（即最低降到基础的1/5）
 */
_root.敌人函数.摇滚韧性提升 = function(单位:MovieClip, 减少量:Number, 下限倍率:Number):Void {
	if (!单位) return;
	// 前置条件：需要定义 基本被击硬直度 才能计算下限，否则提前退出（保持原始行为）
	if (isNaN(单位.基本被击硬直度)) return;

	if (isNaN(减少量)) 减少量 = 8;
	if (isNaN(下限倍率)) 下限倍率 = 0.2;

	var 硬直下限:Number = 单位.基本被击硬直度 * 下限倍率;

	if (单位.被击硬直度 > 硬直下限) {
		单位.被击硬直度 -= 减少量;
	}
};

/**
 * 摇滚公园单位 - 综合战斗增益
 * 【已废弃】此函数保留但不建议使用，推荐使用角色专属函数
 *
 * 【效果】
 * 同时提升速度和攻击力（韧性提升已移除以降低前期难度）
 * 用于攻击动画中的常规增益帧
 *
 * @param 单位 目标单位（通常是 _parent）
 * @param 攻击乘数增量 攻击力乘数增量，默认0.1（即10%）
 * @param 显示特效 是否显示特效，默认true
 */
_root.敌人函数.摇滚战斗增益 = function(单位:MovieClip, 攻击乘数增量:Number, 显示特效:Boolean):Void {
	if (!单位) return;
	if (isNaN(攻击乘数增量)) 攻击乘数增量 = 0.1;
	if (显示特效 == undefined) 显示特效 = true;

	// 速度提升（乘数增量0.05，上限2倍）
	_root.敌人函数.摇滚速度提升(单位, 0.05, 2);

	// 韧性提升 - 已移除以降低前期难度
	// _root.敌人函数.摇滚韧性提升(单位, 8, 0.2);

	// 攻击力提升
	_root.敌人函数.摇滚攻击提升(单位, 攻击乘数增量, 5);

	// 特效
	if (显示特效) {
		_root.效果("天蓝增幅", 单位._x, 单位._y, 100);
	}
};

/**
 * 摇滚公园单位 - 灯光增幅（概率触发的防御+攻击增益）
 *
 * 【效果】
 * 以一定概率提升防御力和攻击力
 * 用于攻击动画中的特殊增益帧
 *
 * @param 单位 目标单位（通常是 _parent）
 * @param 触发概率 触发概率（0-100），默认50
 * @param 防御乘数增量 防御力乘数增量，默认0.05（即5%）
 * @param 攻击乘数增量 攻击力乘数增量，默认0.1（即10%）
 * @param 防御上限倍率 防御力乘数上限，默认10
 */
_root.敌人函数.摇滚灯光增幅 = function(单位:MovieClip, 触发概率:Number, 防御乘数增量:Number, 攻击乘数增量:Number, 防御上限倍率:Number):Void {
	if (!单位) return;
	if (isNaN(触发概率)) 触发概率 = 50;
	if (isNaN(防御乘数增量)) 防御乘数增量 = 0.05;
	if (isNaN(攻击乘数增量)) 攻击乘数增量 = 0.1;
	if (isNaN(防御上限倍率)) 防御上限倍率 = 10;

	if (random(100) < 触发概率) {
		_root.敌人函数.摇滚防御提升(单位, 防御乘数增量, 防御上限倍率);
		_root.敌人函数.摇滚攻击提升(单位, 攻击乘数增量, 5);
		_root.效果("灯光增幅", 单位._x, 单位._y, 100);
	}
};

/**
 * 摇滚公园单位 - 集体加血（范围治疗）
 *
 * 【效果】
 * 以一定概率为范围内的友方单位恢复血量
 *
 * @param 单位 施法单位（通常是 _parent）
 * @param 治疗类型 治疗函数类型："主唱集体加血" | "主唱集体加血2" | "键盘集体加血"
 * @param 触发概率 触发概率（0-100），默认50，传入100表示必定触发
 * @param 范围X 治疗范围X，默认900
 * @param 范围Y 治疗范围Y，默认600
 */
_root.敌人函数.摇滚集体加血 = function(单位:MovieClip, 治疗类型:String, 触发概率:Number, 范围X:Number, 范围Y:Number):Void {
	if (!单位) return;
	if (!治疗类型) 治疗类型 = "主唱集体加血2";
	if (isNaN(触发概率)) 触发概率 = 50;
	if (isNaN(范围X)) 范围X = 900;
	if (isNaN(范围Y)) 范围Y = 600;

	if (random(100) < 触发概率) {
		// 直接调用 _范围治疗 并传入正确的 caster
		// 不能用 call 调用原函数，因为原函数内部使用 _parent 引用施法者
		// 而 _parent 在函数定义作用域解析，不会被 call 改变
		var 恢复比例:Number;
		var 特效名:String = "猩红增幅";

		switch(治疗类型) {
			case "主唱集体加血":
				恢复比例 = 0.03;
				break;
			case "主唱集体加血2":
				恢复比例 = 0.02;
				break;
			case "键盘集体加血":
				恢复比例 = 0.05;
				break;
			default:
				恢复比例 = 0.02;
		}

		_root.加血动作._范围治疗(单位, 范围X, 范围Y, 恢复比例, true, 特效名);
		// _root.服务器.发布服务器消息("加血触发", 单位._name, 治疗类型);
	}
};

// ==================== 角色专属增益函数 ====================
// 根据策划设计，各角色有不同的职能分工：
// - 萝莉(吉他)：主攻防增益
// - 御姐(主唱)：主回血
// - 少女(键盘)：主速度增益

/**
 * 萝莉(吉他) - 攻防增益
 *
 * 【效果】
 * 提升攻击力和防御力，显示灯光增幅特效
 *
 * @param 单位 目标单位（通常是 _parent）
 * @param 攻击乘数增量 攻击力乘数增量，默认0.1（即10%）
 * @param 防御乘数增量 防御力乘数增量，默认0.05（即5%）
 */
_root.敌人函数.吉他攻防增益 = function(单位:MovieClip, 攻击乘数增量:Number, 防御乘数增量:Number):Void {
	if (!单位) return;
	if (isNaN(攻击乘数增量)) 攻击乘数增量 = 0.1;
	if (isNaN(防御乘数增量)) 防御乘数增量 = 0.05;

	_root.敌人函数.摇滚攻击提升(单位, 攻击乘数增量, 5);
	_root.敌人函数.摇滚防御提升(单位, 防御乘数增量, 10);
	_root.效果("灯光增幅", 单位._x, 单位._y, 100);
};

/**
 * 少女(键盘) - 速度增益
 *
 * 【效果】
 * 提升移动速度，显示天蓝增幅特效
 *
 * @param 单位 目标单位（通常是 _parent）
 * @param 乘数增量 速度乘数增量，默认0.005（即0.5%）
 */
_root.敌人函数.键盘速度增益 = function(单位:MovieClip, 乘数增量:Number):Void {
	if (!单位) return;
	if (isNaN(乘数增量)) 乘数增量 = 0.005;

	_root.敌人函数.摇滚速度提升(单位, 乘数增量, 2);
	_root.效果("天蓝增幅", 单位._x, 单位._y, 100);
};

/**
 * 御姐(主唱) - 回血增益
 *
 * 【效果】
 * 为范围内友方单位回复血量
 *
 * @param 单位 施法单位（通常是 _parent）
 * @param 触发概率 触发概率（0-100），默认50
 */
_root.敌人函数.主唱回血增益 = function(单位:MovieClip, 触发概率:Number):Void {
	if (!单位) return;
	if (isNaN(触发概率)) 触发概率 = 50;

	_root.敌人函数.摇滚集体加血(单位, "主唱集体加血2", 触发概率, 900, 600);
};


// ==================== 单位帧回血/回蓝 (XML 帧脚本统一入口) ====================
// 原本散落在多个 XML 帧脚本里 `_parent.hp += N / _parent.mp += N` 的位点
// 现在统一走 HealApplier，杜绝越过 hp满血值/mp满血值 的事实溢出。

/**
 * 觉醒不坏金身循环帧回血回蓝
 *
 * 原本 XML 帧脚本：
 *   if (hp < 满血) hp += 2 * 技能等级;   // 每帧加, 无后置截断, 会小幅越过 100%
 *   if (mp < 满血) mp += 2 * 技能等级;
 *
 * 现在统一走 HealApplier 硬封顶，杜绝 +1 ~ +(2L-1) 的事实溢出。
 *
 * @param 单位 目标单位（通常是 _parent）
 */
_root.敌人函数.觉醒不坏金身回血 = function(单位):Void {
	if (!单位) return;
	var 量:Number = 2 * 单位.技能等级;
	if (!(量 > 0)) return;
	HealApplier.applyHpCapped(单位, 量, 单位.hp满血值);
	HealApplier.applyMpCapped(单位, 量, 单位.mp满血值);
};

/**
 * 雕像自回血（基于已损失体力比值）
 *
 * 原本 XML 帧脚本：
 *   if (hp > 0 && hp < 满血 && 回血间隔帧 == 0) {
 *       hp += floor(150 * (满血 - hp) / 满血);    // 无后置截断
 *   } else 回血间隔帧--;
 *
 * @param 单位 目标单位
 * @return 实际回血量；0 表示无效或仍在冷却
 */
_root.敌人函数.雕像自回血 = function(单位):Number {
	if (!单位) return 0;
	if (!(单位.hp > 0)) return 0;
	var 满血:Number = 单位.hp满血值;
	if (单位.hp >= 满血) return 0;
	if (单位.回血间隔帧 > 0) {
		单位.回血间隔帧--;
		return 0;
	}
	var 已损失体力比值:Number = (满血 - 单位.hp) / 满血;
	var 回血量:Number = Math.floor(150 * 已损失体力比值);
	return HealApplier.applyHpCapped(单位, 回血量, 满血);
};

/**
 * 粉红头发御姐 enterFrame 自回血（按变身阶段分支，参数化常量以适配不同形态副本）
 *
 * 原本 XML 帧脚本（8+ 个变身/技能形态副本共用同结构、不同常量）：
 *   - 未兴奋剂 + hp<满血:                      hp += 常规回血量   (无截断)
 *   - 兴奋剂阶段1 + 涅槃重生 + hp<满血:        hp += 常规回血量   (无截断)
 *   - 兴奋剂阶段1 + 非涅槃重生:                hp -= 满血/3600    (扣血，保留)
 *   - 兵器阶段2 + hp<满血:                     hp += 阶段2回血量  (无截断)
 *
 * 各形态实测常量对：
 *   man-默认:        (26, 130)   man-22:    (22, 90)
 *   man-17:          (17, 90)    man-39:    (39, 50)
 *   man-7:           (7,  50)    man-15:    (15, 90)
 *   man-10:          (10, 70)    man-13:    (13, 130)
 *   onClipEvent-17:  (17, 105)
 *
 * @param 单位         目标单位（通常是 _parent）
 * @param 常规回血量    未兴奋剂态 / 涅槃重生态每帧回血
 * @param 阶段2回血量   兵器阶段2态每帧回血
 */
_root.敌人函数.粉红头发御姐自回血 = function(单位, 常规回血量:Number, 阶段2回血量:Number):Void {
	if (!单位) return;
	if (!(单位.hp > 0)) return;
	if (_root.暂停 == true) return;

	var 满血:Number = 单位.hp满血值;

	if (单位.已使用兴奋剂 != true) {
		HealApplier.applyHpCapped(单位, 常规回血量, 满血);
		return;
	}

	// 已使用兴奋剂
	if (单位.变身阶段 == 1) {
		if (单位.宠物属性.涅槃重生) {
			HealApplier.applyHpCapped(单位, 常规回血量, 满血);
		} else {
			// 扣血路径（非治疗，保持原硬写）
			单位.hp -= 满血 / 3600;
		}
	} else if (单位.变身阶段 == 2) {
		HealApplier.applyHpCapped(单位, 阶段2回血量, 满血);
	}
};

_root.敌人函数.吉他播放嘲讽音效 = function():Void {
    var 歌曲列表 = ["吉他春日影三秒.wav", "吉他春日影三秒2.wav", "again三秒.wav", "again三秒2.wav", "名前のない怪物三秒.wav", "名前のない怪物三秒2.wav", "名前のない怪物三秒3.wav", "飞沙三秒.wav", "飞沙三秒2.wav", "飞沙三秒3.wav", "飞沙三秒5.wav", "飞沙三秒6.wav", "God Knows三秒.wav", "God Knows三秒2.wav", "God Knows三秒3.wav", "God Knows三秒5.wav", "God Knows三秒6.wav", "God Knows三秒7.wav", "God Knows三秒8.wav", "God Knows三秒9.wav", "God Knows三秒10.wav", "轻飘飘时间三秒.wav"];
    var 随机索引 = random(歌曲列表.length); 
    _root.播放音效(歌曲列表[随机索引]);
};






_root.敌人函数.大学学员随机发型表_男 = [
	"发型-男式-黑中分头",
	"发型-男式-黑圆平头",
	"发型-男式-黑碎平头",
	"发型-男式-黑猫王头",
	"发型-男式-黑混混头",
	"发型-男式-黑色辫子头",
	"发型-男式-金色大奔头",
	"发型-男式-bob自由爆炸头",
	"发型-男式-非主流"
];
_root.敌人函数.大学学员随机发型表_女 = [
	"发型-女式-棕发大姐头",
	"发型-女式-银色清爽直发",
	"发型-女式-玫红色马尾",
	"发型-女式-咖啡色丸子头",
	"发型-女式-金色中长头发",
	"发型-女式-深蓝色挑染短发",
	"发型-女式-金色长发",
	"发型-女式-咖啡色中长马尾"
];
_root.敌人函数.大学学员随机兵器表 = [
	"校制式刀",
	"校制式剑",
	"合家欢",
	"单刀",
	"砍刀",
	"破旧军刀",
	"虎彻"
];


_root.敌人函数.获取大学学员随机装扮 = function(target){
	target.hasDressup = true;
	if(!target.性别){
		target.性别 = random(2) === 0 ? "男" : "女";
	}
	if(!target.刀) {
		target.刀 = this.大学学员随机兵器表[random(this.大学学员随机兵器表.length)];
	}
	if(!target.发型){
		if(target.性别 === "男") target.发型 = this.大学学员随机发型表_男[random(this.大学学员随机发型表_男.length)];
		else target.发型 = this.大学学员随机发型表_女[random(this.大学学员随机发型表_女.length)];
	}

	target.刀口位置生成子弹 = _root.主角函数.刀口位置生成子弹;
};

_root.敌人函数.大学剑道社随机发型表_男 = [
	"发型-男式-白色阴阳头",
	"发型-男式-短碎卷发",
	"发型-男式-日轻主角",
	"发型-男式-淡金卷",
	"发型-男式-藏蓝偏分",
	"发型-男式-狂野紫红",
	"发型-男式-青绿渐变",
	"发型-男式-阴阳两隔",
	"发型-男式-茜红卷发",
	"发型-男式-亚麻短发",
	"发型-男式-苍紫短辫"
];
_root.敌人函数.大学剑道社随机发型表_女 = [
	"发型-女式-缠流子",
	"发型-女式-遮眼米白长发",
	"发型-女式-中性遮发眼头",
	"发型-女式-骷髅帽子黄发头",
	"发型-女式-棕发大姐头"
];
_root.敌人函数.大学剑道社随机兵器表 = [
	"方钢锤",
	"黑铁巨斧",
	"苍面银牙",
	"长墨白铁",
	"凤嘴刀",
	"曲孔刃",
	"黑铁重剑枪",
	"西洋重剑枪",
	"金铁杖"
];
_root.敌人函数.获取大学剑道社随机装扮 = function(target){
	target.hasDressup = true;
	if(!target.性别){
		target.性别 = random(2) === 0 ? "男" : "女";
	}
	if(!target.刀) {
		target.刀 = this.大学剑道社随机兵器表[random(this.大学剑道社随机兵器表.length)];
	}
	if(!target.发型){
		if(target.性别 === "男") target.发型 = this.大学剑道社随机发型表_男[random(this.大学剑道社随机发型表_男.length)];
		else target.发型 = this.大学剑道社随机发型表_女[random(this.大学剑道社随机发型表_女.length)];
	}

	target.刀口位置生成子弹 = _root.主角函数.刀口位置生成子弹;
};

_root.敌人函数.大学军阀派随机发型表_男 = [
	"发型-男式-白色阴阳头",
	"发型-男式-短碎卷发",
	"发型-男式-日轻主角",
	"发型-男式-淡金卷",
	"发型-男式-藏蓝偏分",
	"发型-男式-狂野紫红",
	"发型-男式-青绿渐变",
	"发型-男式-阴阳两隔",
	"发型-男式-茜红卷发",
	"发型-男式-亚麻短发",
	"发型-男式-苍紫短辫"
];
_root.敌人函数.大学军阀派随机发型表_女 = [
	"发型-女式-缠流子",
	"发型-女式-中性遮发眼头",
	"发型-女式-骷髅帽子黄发头",
	"发型-女式-棕发大姐头"
];
_root.敌人函数.大学军阀派随机兵器表 = [
	"PPSh41",
	"汤姆逊冲锋枪",
	"UMP",
	"M1A1SMG",
	"TYPE79TAPSII",
	"MP40BLACK",
	"KRISS突击版",
	"TTI MPX",
	"PP1901",
	"MP5A3",
	"MP510",
	"M16A1",
	"M4A1",
	"G36",
	"FAMAS",
	"AUG",
	"AK200",
	"XM8",
	"MK17",
	"FN F2000",
	"AKS74U",
	"DD MK18",
	"AK74",
	"HK33KA3",
	"战术版AK200",
	"HK53",
	"QBZ95",
	"HK416",
	"HK33A2",
	"QBZ-191",
	"TTI TR1",
	"DD MK18 Mod1",
	"勃朗宁725双管霰弹枪",
	"雷明登870急速型",
	"XM1014",
	"FNSLP半自动霰弹枪",
	"白火铳",
	"ZUX197",
	"XM1014战术版",
	"M249",
	"HK23",
	"MK48",
	"PKM机枪",
	"M1918A2",
	"NEGEV",
	"Sniper",
	"M24SWS",
	"Marlin1895",
	"芬兰之星",
	"MG42",
	"HKSL8",
	"SteyrScout",
	"Type56R",
	"毛瑟98k",
	"G3SG1",
	"SteyrScout10",
	"KaiShek",
	"HKSL8BLACK",
	"中国88式狙击步枪",
	"m14",
	"中国88式狙击步枪改造版"
];
_root.敌人函数.获取大学军阀派随机装扮 = function(target){
	target.hasDressup = true;
	enableShoot = true;
	if(!target.性别){
		target.性别 = random(2) === 0 ? "男" : "女";
	}
	if(!target.长枪) {
		target.长枪 = this.大学军阀派随机兵器表[random(this.大学军阀派随机兵器表.length)];
	}
	if(!target.发型){
		if(target.性别 === "男") target.发型 = this.大学军阀派随机发型表_男[random(this.大学军阀派随机发型表_男.length)];
		else target.发型 = this.大学军阀派随机发型表_女[random(this.大学军阀派随机发型表_女.length)];
	}
};


_root.敌人函数.大学军校学员随机发型表_男 = [
	"发型-男式-黑圆平头"
];
_root.敌人函数.大学军校学员随机发型表_女 = [
	"发型-女式-棕发大姐头"
];
_root.敌人函数.大学军校学员随机兵器表 = [
	"M4A1改",
	"AK74战术版",
	"M4A1战术版",
	"DD MK18战术版"
];
_root.敌人函数.获取大学军校学员随机装扮 = function(target){
	target.hasDressup = true;
	enableShoot = true;
	if(!target.性别){
		target.性别 = random(2) === 0 ? "男" : "女";
	}
	if(!target.长枪) {
		target.长枪 = this.大学军校学员随机兵器表[random(this.大学军校学员随机兵器表.length)];
	}
	if(!target.发型){
		if(target.性别 === "男") target.发型 = this.大学军校学员随机发型表_男[random(this.大学军校学员随机发型表_男.length)];
		else target.发型 = this.大学军校学员随机发型表_女[random(this.大学军校学员随机发型表_女.length)];
	}
};

_root.敌人函数.拾荒者随机发型表_男 = [
	"发型-男式-黑圆平头",
	"发型-男式-黑骑士头",
	"发型-男式-黑碎平头",
	"发型-男式-黑蓬头",
	"发型-男式-黑朋克头",
	"发型-男式-非主流",
	"发型-男式-黑猫王头",
	"发型-男式-黑混混头",
	"发型-男式-平头",
	"发型-男式-精武短发",
	"发型-男式-bob自由爆炸头",
	"发型-男式-黑色不良少年头"
];
_root.敌人函数.拾荒者随机发型表_女 = [
	"发型-男式-黑马尾头",
	"发型-男式-黑妹妹头",
	"发型-女式-玫红色马尾",
	"发型-女式-咖啡色丸子头",
	"发型-女式-骷髅帽子黄发头",
	"发型-女式-棕发大姐头",
	"发型-女式-中性遮发眼头"
];

_root.敌人函数.重装拾荒者随机兵器表 = [
	"PPSh41",
	"汤姆逊冲锋枪",
	"UMP",
	"M1A1SMG",
	"TYPE79TAPSII",
	"MP40BLACK",
	"TTI MPX",
	"PP1901",
	"MP5A3",
	"MP510",
	"M16A1",
	"M4A1",
	"G36",
	"FAMAS",
	"AUG",
	"AK200",
	"XM8",
	"MK17",
	"FN F2000",
	"AKS74U",
	"DD MK18",
	"AK74",
	"HK33KA3",
	"战术版AK200",
	"HK53",
	"QBZ95",
	"HK416",
	"HK33A2",
	"QBZ-191",
	"TTI TR1",
	"DD MK18 Mod1",
	"ZUX197",
	"M249",
	"HK23",
	"MK48",
	"PKM机枪"
];

_root.敌人函数.获取拾荒者随机装扮 = function(target, type:String){
	target.hasDressup = true;
	target.enableShoot = true;
	if(!target.性别){
		target.性别 = random(2) === 0 ? "男" : "女";
	}

	if(type === "重装拾荒者"){
		org.flashNight.arki.unit.Action.Shoot.EnemyDualGunService.prepareUnit(target);
		if(!target.手枪 || !target.手枪2){
			var pool:Array = this.重装拾荒者随机兵器表;
			if(!target.手枪){
				target.手枪 = target.手枪2 && random(2) === 0
					? target.手枪2 : pool[random(pool.length)];
			}
			if(!target.手枪2){
				target.手枪2 = random(2) === 0 ? target.手枪 : pool[random(pool.length)];
			}
		}
	}
	
	if(!target.发型){
		if(target.性别 === "男") target.发型 = this.拾荒者随机发型表_男[random(this.拾荒者随机发型表_男.length)];
		else target.发型 = this.拾荒者随机发型表_女[random(this.拾荒者随机发型表_女.length)];
	}
}
