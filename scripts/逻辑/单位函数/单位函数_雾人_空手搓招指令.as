
/**
 * 搓招执行返回值常量：
 * 0 - 未执行（条件不满足）
 * 1 - DFA识别执行
 * 2 - 帧检查执行（旧逻辑兜底）
 */

// 调试开关：搓招可视化已迁移到 WebView2 overlay，默认关闭文本日志
_root.技能函数.搓招调试 = false;

// 监控输出：招式名 + 触发方式 + 输入状态
// 同时负责标记搓招缓冲已消费，避免重复触发
_root.技能函数.搓招监控 = function(招式名:String, 触发码:Number):Number {
	var 自机:Object = _parent;

	// DFA触发时标记缓冲已消费，防止同一输入重复触发
	if(触发码 == 1) {
		自机.搓招缓冲已消费 = true;
	}

	// WebView2 刘海通知：搓招确认触发
	// 通过 N 前缀推送到 Launcher → WebView2 notch overlay
	// 触发码 1=DFA预输入（金色）, 2=同帧检测（青色）
	if (触发码 > 0) {
		var sm:Object = _root.server;
		if (sm != undefined && sm.isSocketConnected) {
			var color:String = (触发码 == 1) ? "ffd700" : "66ccff";
			var tag:String = (触发码 == 1) ? "DFA" : "Sync";
			sm.sendSocketMessage("Ncombo|" + color + "|" + tag + " " + 招式名);
		}
	}

	// 文本日志（调试开关控制）
	if(_root.技能函数.搓招调试 && 触发码 > 0) {
		var 方式:String = (触发码 == 1) ? "DFA预输入" : "同帧检测";
		var 输入状态:String = "";
		if(自机.左行) 输入状态 += "←";
		if(自机.右行) 输入状态 += "→";
		if(自机.上行) 输入状态 += "↑";
		if(自机.下行) 输入状态 += "↓";
		if(自机.动作A) 输入状态 += "A";
		if(自机.动作B) 输入状态 += "B";
		if(Key.isDown(_root.奔跑键)) 输入状态 += "+Shift";
		if(自机.doubleTapRunDirection == 1) 输入状态 += "(→→run)";
		else if(自机.doubleTapRunDirection == -1) 输入状态 += "(←←run)";
		var 缓冲延迟:String = "";
		if(触发码 == 1 && 自机.搓招缓冲帧 != undefined) {
			缓冲延迟 = " 延迟=" + (_root.帧计时器.当前帧数 - 自机.搓招缓冲帧) + "帧";
		}
		_root.发布消息(_root.帧计时器.当前帧数 + ":[搓招触发] " + 招式名 + " ← " + 方式
			+ " | 按键=[" + 输入状态 + "]"
			+ (触发码 == 1 ? " DFA识别=" + (自机.当前搓招名 || "无") + 缓冲延迟 : ""));
	}

	// 搓招连携 buff（2026-12-05）：
	//   兵器模式 → 冷兵器连携（BladeCombo.record）
	//   空手模式 → 空手连携（FistCombo.record，常态无加成，见 FistCombo.as）
	if (触发码 > 0 && 自机.攻击模式 == "兵器") {
		_root.技能函数.记录冷兵器搓招技能(自机, 招式名);
	} else if (触发码 > 0 && 自机.攻击模式 == "空手") {
		_root.技能函数.记录空手搓招技能(自机, 招式名);
	}

	return 触发码;
};

// ============================================================================
// 搓招连携 buff（2026-12-05 重做；叠层规则为 2026-12-05 用户裁定版）
//   触发：冷兵器搓招（兵器搓招指令 → 搓招监控，门控 攻击模式=="兵器"）
//         或冷兵器技能（黑猫 _技能释放 成功，门控 HuofengRules.coldMode）
//         空手搓招（空手搓招 → 搓招监控，门控 攻击模式=="空手"）→ 空手连携
//   叠层（2026-12-05 新规则，BladeCombo/FistCombo 同语义）：
//     每释放一个与前一次不同的技能 → 层数 +1（上限 20 层）并刷新 20 秒；
//     释放相同技能 → 只刷新持续时间，不增加层数。
//     例：ABCDE 技能依次释放 → 层数 1、2、3、4、5。
//   冷兵器连携（BladeCombo）：常态每层 2% 冷兵器增伤（刀属性.power 倍率）；
//     35 级以上冷兵器技能（解锁等级 ≥30：龙斩/六连/空间斩）释放成功时引爆——
//     该技能期间增伤 = 当前层数增伤 × 2（每层 4%），技能结束（含被中断）后清空层数。
//   空手连携（FistCombo）：常态无任何加成；释放空手强力技（龟派气功/径庭拳黑闪/
//     觉醒震地/一瞬千击/闪现，2026-12-05 用户裁定名单）时按层数增伤，
//     每层 1% 空手攻击力（MULTIPLY），技能结束（含被中断）后清空层数。
//   引爆/增伤实现：释放链钩子 搓招连携释放钩子（挂在 主角函数.释放技能 成功点），
//     用双倍/每层1% buff 替换常态叠层 buff，并挂 unit dispatcher 的 skillEnd
//     回调统一清空——skillEnd 在技能容器卸载时必发（bindEndCleanup），
//     正常结束与被中断都会触发，堵死中断白嫖。
// ============================================================================
_root.技能函数.记录冷兵器搓招技能 = org.flashNight.arki.unit.Action.Skill.BladeCombo.record;
_root.技能函数.记录空手搓招技能 = org.flashNight.arki.unit.Action.Skill.FistCombo.record;

// 冷兵器引爆资格表（2026-12-05 用户裁定：门槛=解锁等级 ≥30，含龙斩）
_root.技能函数.冷兵器引爆技能表 = {
	龙斩: true,   // 30 级
	六连: true,   // 35 级
	空间斩: true  // 50 级
};

// 空手增伤消耗表（2026-12-05 用户裁定名单：三招 35+ 外加一瞬千击/闪现）
_root.技能函数.空手增伤技能表 = {
	龟派气功: true,      // 35 级
	觉醒震地: true,      // 50 级
	一瞬千击: true,      // 25 级（用户指定加入）
	闪现: true           // 15 级（用户指定加入）
};
// 名称含斜杠，AS2 对象字面量不接受带引号键，后置赋值
_root.技能函数.空手增伤技能表["径庭拳/黑闪"] = true; // 35 级

/**
 * 搓招连携释放钩子：技能释放成功（MP 扣除、释放行为进入）后调用。
 * 挂在 主角函数.释放技能 的成功返回点，覆盖快捷栏/搓招名字通道等全部释放路径。
 * 命中引爆/增伤表且当前有层数时：生成对应爆发 buff，并挂 skillEnd 清空回调。
 */
_root.技能函数.搓招连携释放钩子 = function(自机:Object, 技能名:String):Void {
	if (自机 == undefined || 自机 == null || 技能名 == undefined || 技能名 == null) return;
	if (自机.buffManager == undefined || 自机.buffManager == null) return;
	if (自机.dispatcher == undefined || 自机.dispatcher == null) return;

	var 清冷兵器:Boolean = false;
	var 清空手:Boolean = false;
	if (_root.技能函数.冷兵器引爆技能表[技能名] === true) {
		if (org.flashNight.arki.unit.Action.Skill.BladeCombo.detonate(自机) > 0) 清冷兵器 = true;
	}
	if (_root.技能函数.空手增伤技能表[技能名] === true) {
		if (org.flashNight.arki.unit.Action.Skill.FistCombo.detonate(自机) > 0) 清空手 = true;
	}
	if (!清冷兵器 && !清空手) return;

	// 同一技能周期只挂一份回调；skillEnd 因容器异常未发的残留按 700 帧超时自愈
	// （引爆 buff 自带 20 秒到期兜底，超时后层数已自然清零）
	var 旧挂起 = 自机.__搓招连携清空挂起;
	if (旧挂起 != undefined && 旧挂起 != null) {
		if (_root.帧计时器.当前帧数 - 旧挂起.挂起帧 <= 700) return;
		自机.__搓招连携清空挂起 = undefined;
	}
	自机.__搓招连携清空挂起 = {冷兵器:清冷兵器, 空手:清空手, 挂起帧:_root.帧计时器.当前帧数};

	// 一次性订阅：技能容器卸载（正常结束或被中断）必发 skillEnd，发完自动摘除
	自机.dispatcher.subscribeOnce("skillEnd", function(unit:Object):Void {
		var 挂起:Object = unit.__搓招连携清空挂起;
		unit.__搓招连携清空挂起 = undefined;
		if (!挂起) return;
		if (挂起.冷兵器) org.flashNight.arki.unit.Action.Skill.BladeCombo.clear(unit);
		if (挂起.空手) org.flashNight.arki.unit.Action.Skill.FistCombo.clear(unit);
	}, 自机);
};
// 技能面板停用会把技能表第 5 列写成 false，projectPassiveSkills 同步到 主角被动技能[k].启用；
// 旧存档存在 1/"1"/"true" 等历史取值，统一按 SkillLoadoutService.parseLegacyBoolean 的已知取值归一。
_root.技能函数.被动技能启用 = function(技能:Object):Boolean {
	if(技能 == null) return false;
	var v = 技能.启用;
	if(v === true) return true;
	if(v === false || v == undefined || v == null) return false;
	if(typeof v == "number") return v == 1;
	if(typeof v == "string") {
		var s:String = String(v).toLowerCase();
		return s == "true" || s == "1";
	}
	return false;
};

_root.技能函数.使用波动拳 = function():Number {
	var 自机 = _parent;
	var 技能 = 自机.被动技能["波动拳"];
	// 学习即释放、停用即失效：等级达到 1 且「启用」为真，不要求装备到技能栏（2026-11-10 用户要求）
	if(!技能 || Number(技能.等级) < 1 || !_root.技能函数.被动技能启用(技能)) return 0;

	// DFA优先
	if(自机.当前搓招名 == "波动拳") {
		_root.空手攻击路由.空手攻击标签跳转(自机, "波动拳");
		return _root.技能函数.搓招监控("波动拳", 1);
	}

	// 帧检查兜底：下前A
	if(!自机.当前搓招名 && 自机.下行 && 自机.动作A) {
		var 按前 = (自机.方向 == "右") ? 自机.右行 : 自机.左行;
		if(按前) {
			_root.空手攻击路由.空手攻击标签跳转(自机, "波动拳");
			return _root.技能函数.搓招监控("波动拳", 2);
		}
	}
	return 0;
};

_root.技能函数.使用诛杀步 = function():Number {
	var 自机 = _parent;
	var 技能 = 自机.被动技能["诛杀步"];
	// 学习即释放、停用即失效：只看等级≥1 与「启用」标记，不要求装备到技能栏（2026-11-10 用户要求）
	if(!技能 || Number(技能.等级) < 1 || !_root.技能函数.被动技能启用(技能)) return 0;

	var 面右 = (自机.方向 == "右");
	var 不按后 = 面右 ? !自机.左行 : !自机.右行;

	// DFA优先
	if(自机.当前搓招名 == "诛杀步") {
		if(不按后) {
			_root.空手攻击路由.空手攻击标签跳转(自机, "诛杀步");
			return _root.技能函数.搓招监控("诛杀步", 1);
		}
		// 守卫拒绝：消费缓冲并清空搓招名，释放兜底路径避免死锁
		自机.搓招缓冲已消费 = true;
		自机.当前搓招名 = "";
	}

	// 帧检查兜底：Shift+前且不按后
	if(!自机.当前搓招名 && 不按后 && Key.isDown(_root.奔跑键)) {
		var 按前 = 面右 ? 自机.右行 : 自机.左行;
		if(按前) {
			_root.空手攻击路由.空手攻击标签跳转(自机, "诛杀步");
			return _root.技能函数.搓招监控("诛杀步", 2);
		}
	}
	return 0;
};

_root.技能函数.使用后撤步 = function():Number {
	var 自机 = _parent;
	var 技能 = 自机.被动技能["后撤步"];
	// 学习即释放、停用即失效：只看等级≥1 与「启用」标记，不要求装备到技能栏（2026-11-10 用户要求）
	if(!技能 || Number(技能.等级) < 1 || !_root.技能函数.被动技能启用(技能)) return 0;

	var 面右 = (自机.方向 == "右");
	var 不按前 = 面右 ? !自机.右行 : !自机.左行;

	// DFA优先
	if(自机.当前搓招名 == "后撤步" && 不按前) {
		_root.空手攻击路由.空手攻击标签跳转(自机, "后撤步");
		return _root.技能函数.搓招监控("后撤步", 1);
	}

	// 帧检查兜底：Shift+后且不按前
	if(!自机.当前搓招名 && 不按前 && Key.isDown(_root.奔跑键)) {
		var 按后 = 面右 ? 自机.左行 : 自机.右行;
		if(按后) {
			_root.空手攻击路由.空手攻击标签跳转(自机, "后撤步");
			return _root.技能函数.搓招监控("后撤步", 2);
		}
	}
	return 0;
};

_root.技能函数.使用燃烧指节 = function():Number {
	var 自机 = _parent;
	var 技能 = 自机.被动技能["燃烧指节"];
	// 学习即释放、停用即失效：只看等级≥1 与「启用」标记，不要求装备到技能栏（2026-11-10 用户要求）
	if(!技能 || Number(技能.等级) < 1 || !_root.技能函数.被动技能启用(技能)) return 0;

	// DFA优先
	if(自机.当前搓招名 == "燃烧指节") {
		_root.空手攻击路由.空手攻击标签跳转(自机, "燃烧指节");
		return _root.技能函数.搓招监控("燃烧指节", 1);
	}

	// 帧检查兜底：前上J
	if(!自机.当前搓招名 && 自机.上行 && 自机.动作A) {
		var 按前 = (自机.方向 == "右") ? 自机.右行 : 自机.左行;
		if(按前) {
			_root.空手攻击路由.空手攻击标签跳转(自机, "燃烧指节");
			return _root.技能函数.搓招监控("燃烧指节", 2);
		}
	}
	return 0;
};

_root.技能函数.使用能量喷泉 = function():Number {
	var 自机 = _parent;
	var 技能 = 自机.被动技能["能量喷泉"];
	var 所需MP = 自机.mp满血值 * 0.1;
	// 学习即释放、停用即失效：只看等级≥1 与「启用」标记，不要求装备；耗蓝仍是释放成本（2026-11-10 用户要求）
	if(!技能 || Number(技能.等级) < 1 || !_root.技能函数.被动技能启用(技能) || 自机.mp < 所需MP) return 0;

	// DFA优先
	if(自机.当前搓招名 == "能量喷泉") {
		_root.空手攻击路由.空手攻击标签跳转(自机, "能量喷泉");
		return _root.技能函数.搓招监控("能量喷泉", 1);
	}

	// 帧检查兜底：Shift+下J
	if(!自机.当前搓招名 && _root.帧计时器.battleDoorPrimaryRun(自机) && 自机.下行 && 自机.动作A) {
		_root.空手攻击路由.空手攻击标签跳转(自机, "能量喷泉");
		return _root.技能函数.搓招监控("能量喷泉", 2);
	}
	return 0;
};

_root.技能函数.使用连环踢 = function():Number {
	var 自机 = _parent;
	var 技能 = 自机.被动技能["连环踢"];
	// 学习即释放、停用即失效：只看等级≥1 与「启用」标记，不要求装备到技能栏（2026-11-10 用户要求）
	if(!技能 || Number(技能.等级) < 1 || !_root.技能函数.被动技能启用(技能)) return 0;

	// DFA优先
	if(自机.当前搓招名 == "连环踢") {
		_root.空手攻击路由.空手攻击标签跳转(自机, "连环踢");
		return _root.技能函数.搓招监控("连环踢", 1);
	}

	// 帧检查兜底：上A
	if(!自机.当前搓招名 && 自机.上行 && 自机.动作A) {
			_root.空手攻击路由.空手攻击标签跳转(自机, "连环踢");
			return _root.技能函数.搓招监控("连环踢", 2);

	}
	return 0;
};

_root.技能函数.使用回旋踢 = function():Number {
	var 自机 = _parent;
	var 技能 = 自机.被动技能["回旋踢"];
	// 学习即释放、停用即失效：只看等级≥1 与「启用」标记，不要求装备到技能栏（2026-11-10 用户要求）
	if(!技能 || Number(技能.等级) < 1 || !_root.技能函数.被动技能启用(技能)) return 0;

	// DFA优先
	if(自机.当前搓招名 == "回旋踢") {
		_root.空手攻击路由.空手攻击标签跳转(自机, "回旋踢");
		return _root.技能函数.搓招监控("回旋踢", 1);
	}

	// 帧检查兜底：上A
	if(!自机.当前搓招名 && 自机.下行 && 自机.动作A) {
			_root.空手攻击路由.空手攻击标签跳转(自机, "回旋踢");
			return _root.技能函数.搓招监控("回旋踢", 2);

	}
	return 0;
};

_root.技能函数.空手攻击搓招 = function(跳跃兼容):Number {
	// 空手主动技能搓招（2026-12-05）：寸拳/震地/气动波/日字冲拳/组合拳/兽王崩拳/虎拳
	// 先判主动技能派发；r != 0（已放/吞键）即本帧接管，原七招与跳跃让路。
	// 空中派生窗口（能量喷泉等）不接地面主动技能。
	if (跳跃兼容 != true) {
		var 主动结果:Number = _root.技能函数.空手主动技能搓招(_parent);
		if (主动结果 != 0) return 主动结果;
	}
	if(跳跃兼容){
		return _root.技能函数.使用能量喷泉()
			|| _root.技能函数.使用诛杀步()
			|| _root.技能函数.使用后撤步()
			|| _root.技能函数.使用波动拳()
			|| _root.技能函数.使用连环踢()
			|| _root.技能函数.使用回旋踢();
	}
	return _root.技能函数.使用能量喷泉()
		|| _root.技能函数.使用燃烧指节()
		|| _root.技能函数.使用诛杀步()
		|| _root.技能函数.使用后撤步()
		|| _root.技能函数.使用波动拳()
		|| _root.技能函数.使用连环踢()
		|| _root.技能函数.使用回旋踢();
};

_root.技能函数.波动拳可派生搓招 = function():Number {
	return _root.技能函数.使用能量喷泉()
		|| _root.技能函数.使用燃烧指节()
		|| _root.技能函数.使用诛杀步()
		|| _root.技能函数.使用后撤步()
		|| _root.技能函数.使用连环踢()
		|| _root.技能函数.使用回旋踢();
};

_root.技能函数.诛杀步可派生搓招 = function():Number {
	return _root.技能函数.使用能量喷泉()
		|| _root.技能函数.使用燃烧指节()
		|| _root.技能函数.使用后撤步()
		|| _root.技能函数.使用波动拳()
		|| _root.技能函数.使用连环踢()
		|| _root.技能函数.使用回旋踢();
};

_root.技能函数.后撤步可派生搓招 = function():Number {
	return _root.技能函数.使用能量喷泉()
		|| _root.技能函数.使用燃烧指节()
		|| _root.技能函数.使用诛杀步()
		|| _root.技能函数.使用波动拳()
		|| _root.技能函数.使用连环踢()
		|| _root.技能函数.使用回旋踢();
};

_root.技能函数.能量喷泉可派生搓招 = function():Number {
	return _root.技能函数.使用燃烧指节()
		|| _root.技能函数.使用诛杀步()
		|| _root.技能函数.使用后撤步()
		|| _root.技能函数.使用波动拳()
		|| _root.技能函数.使用连环踢()
		|| _root.技能函数.使用回旋踢();
};

_root.技能函数.燃烧指节可派生搓招 = function():Number {
	return _root.技能函数.使用能量喷泉()
		|| _root.技能函数.使用诛杀步()
		|| _root.技能函数.使用后撤步()
		|| _root.技能函数.使用波动拳()
		|| _root.技能函数.使用连环踢()
		|| _root.技能函数.使用回旋踢();
};

_root.技能函数.狼炮可派生搓招 = function():Number {
	return _root.技能函数.使用能量喷泉()
		|| _root.技能函数.使用诛杀步()
		|| _root.技能函数.使用后撤步()
		|| _root.技能函数.使用波动拳()
		|| _root.技能函数.使用连环踢()
		|| _root.技能函数.使用回旋踢();
};

_root.技能函数.连环踢可派生搓招 = function():Number {
	return _root.技能函数.使用能量喷泉()
		|| _root.技能函数.使用诛杀步()
		|| _root.技能函数.使用后撤步()
		|| _root.技能函数.使用波动拳()
		|| _root.技能函数.使用回旋踢()
		||_root.技能函数.使用燃烧指节()
};

_root.技能函数.回旋踢可派生搓招 = function():Number {
	return _root.技能函数.使用能量喷泉()
		|| _root.技能函数.使用诛杀步()
		|| _root.技能函数.使用后撤步()
		|| _root.技能函数.使用波动拳()
		|| _root.技能函数.使用连环踢()
		||_root.技能函数.使用燃烧指节()
};

// ============================================================================
// 空手主动技能搓招（2026-12-05 新增，用户裁定）
//   实现方式与使用规则参照 单位函数_黑猫_技能搓招指令.as（冷兵器主动技能搓招）：
//   DFA 名字通道 + 电平兜底双通道，释放统一走
//   QuickSkillInputService.releaseBySkillName（学习/MP/冷却由释放链把关）。
//
//   指令表（K = 动作B，默认面朝右，前 = 朝向）：
//     寸拳     →K（前+B）
//     震地     Shift+↓K（Shift下+B）
//     气动波   Shift+↓→K（Shift下前+B） —— 数据名「气动波」（skills.xml id=9），俗称气功波
//     踩人     ↓K（下+B）        —— skills.xml id=10
//     日字冲拳 Shift+→K（Shift前+B）
//     组合拳   ↑→K（上前+B）
//     旋风腿   ↓→K（下前+B）     —— skills.xml id=13
//     兽王崩拳 ←K（后+B）
//     虎拳     ↑K（上+B）
//
//   总开关：父技能「空手搓招开关」（Blue 处 5SP 学，纯被动）须已学且启用；
//   逐招开关：每招 feature id 见下表 feature 字段，Web「子能力设置」里可单独关闭。
//   两者都用 SkillFeaturePolicy.isEnabled 在派发前裁决，未激活时 B 保留跳跃语义。
//
//   与冷兵器版的差异：
//   · 模式门：攻击模式 == "空手"（手枪/兵器/长枪/双枪/手雷不参与）。
//   · 学习门：未学会的技能直接跳过（返回 0），B 仍可正常跳跃——
//     空手模式下 B 是跳跃键，未学会还吞键会让方向跳全废。
//     已学会但冷却中/MP 不足时按冷兵器同款语义吞键（-1）。
//   · 释放成功额外 markBarehandSameFrameJump：空手容器的 变招判定 看到 动作B
//     会立即 状态改变("空手跳") 顶掉刚进的技能状态（与冷兵器的 兵器跳 同款问题）。
// ============================================================================

// 指令表：顺序即电平兜底优先级，复合方向必须排在单方向之前
// feature = 空手搓招开关 父技能下的子能力 id，派发前用 SkillFeaturePolicy.isEnabled 门控
_root.技能函数.空手主动技能表 = [
	{技能: "日字冲拳", 键: "shift前", feature: "fistcombo.rizichongquan"},
	{技能: "气动波",   键: "shift下前", feature: "fistcombo.qidongbo"},
	{技能: "震地",     键: "shift下", feature: "fistcombo.zhendi"},
	{技能: "组合拳",   键: "上前",   feature: "fistcombo.zuhequan"},
	{技能: "旋风腿",   键: "下前",   feature: "fistcombo.xuanfengtui"},
	{技能: "虎拳",     键: "上",     feature: "fistcombo.huquan"},
	{技能: "寸拳",     键: "前",     feature: "fistcombo.cunquan"},
	{技能: "踩人",     键: "下",     feature: "fistcombo.cairen"},
	{技能: "兽王崩拳", 键: "后",     feature: "fistcombo.shouwangbengquan"}
];

// 预输入窗口（帧）：与 黑猫预输入帧数 同口径（30fps ≈ 1 秒）
_root.技能函数.空手预输入帧数 = 30;
// 末帧通道窗口：空手招式/技能演出较长，放宽到 45 帧 ≈ 1.5 秒
_root.技能函数.空手末帧预输入帧数 = 45;

/** 是否按住朝向前方。 */
_root.技能函数._空手按前 = function(自机:MovieClip):Boolean {
	if (自机.方向 == "右") return 自机.右行 ? true : false;
	return 自机.左行 ? true : false;
};

/** 是否按住朝向后方。 */
_root.技能函数._空手按后 = function(自机:MovieClip):Boolean {
	if (自机.方向 == "右") return 自机.左行 ? true : false;
	return 自机.右行 ? true : false;
};

/**
 * 电平兜底方向判定。键取值：shift前 / shift下 / shift下前 / 上前 / 下前 / 上后 / 上 / 前 / 下 / 后。
 */
_root.技能函数._空手方向命中 = function(自机:MovieClip, 键:String):Boolean {
	if (键 == "shift前" || 键 == "shift下" || 键 == "shift下前") {
		var ordered:Object = _root.帧计时器.readBattleDoorAttackRun(自机, false);
		var run:Boolean = ordered == null ? 自机.按住奔跑键 === true : ordered === true;
		if (!run) return false;
		if (键 == "shift前") return _root.技能函数._空手按前(自机);
		if (!自机.下行) return false;
		return 键 == "shift下" || _root.技能函数._空手按前(自机);
	}
	if (键 == "上前") return (自机.上行 && _root.技能函数._空手按前(自机)) ? true : false;
	if (键 == "下前") return (自机.下行 && _root.技能函数._空手按前(自机)) ? true : false;
	if (键 == "下后") return (自机.下行 && _root.技能函数._空手按后(自机)) ? true : false;
	if (键 == "上后") return (自机.上行 && _root.技能函数._空手按后(自机)) ? true : false;
	if (键 == "上")   return 自机.上行 ? true : false;
	if (键 == "前")   return _root.技能函数._空手按前(自机);
	if (键 == "下")   return 自机.下行 ? true : false;
	if (键 == "后")   return _root.技能函数._空手按后(自机);
	return false;
};

/**
 * 学习门：未学会返回 false，派发器跳过该技能（B 保留跳跃语义）。
 * 等级查询助手缺失时放行（与冷兵器一致，交给释放链裁决）。
 */
_root.技能函数._空手技能已学会 = function(自机:MovieClip, 技能名:String):Boolean {
	var 查等级:Function = _root.根据技能名查找主角技能等级;
	if (typeof 查等级 != "function") return true;
	return Number(查等级(技能名)) > 0;
};

/**
 * 搓招总/逐招门（2026-12-05）：父技能「空手搓招开关」须已学且启用，且该招 feature 未被单独关闭。
 * 用 SkillFeaturePolicy.isEnabled：它同时检查 被动技能[父].启用 + 等级 + __featurePrefs[id]!==false；
 * 父技能未学时 被动技能[父] 为 undefined，isEnabled 返回 false —— 正好实现「学开关才允许搓招」。
 * .level 门复用现有 minLevel=1。门未过返回 false → 派发器跳过，B 保留跳跃语义。
 */
_root.技能函数._空手搓招可释放 = function(自机:MovieClip, 技能名:String):Boolean {
	if (!_root.技能函数._空手技能已学会(自机, 技能名)) return false;
	var 表:Array = _root.技能函数.空手主动技能表;
	for (var i:Number = 0; i < 表.length; i++) {
		if (表[i].技能 == 技能名) {
			return org.flashNight.arki.skill.SkillFeaturePolicy.isEnabled(自机, 表[i].feature);
		}
	}
	return false;
};

/**
 * 空手主动技能释放（与 黑猫 _技能释放 同构）。
 * @return 触发码（1/2 = 已放）；-1 = 这次 B 被技能占用但没放出来（吞键）；0 = 未执行
 */
_root.技能函数._空手技能释放 = function(自机:MovieClip, 技能名:String, 触发码:Number, originPress:Number):Number {
	// 同一次按下 B 只尝试一次（与冷兵器共用按下序锁；空手/兵器模式互斥不冲突）
	var input:Object = _root.GameInput;
	if (input != undefined && input != null && input.passiveActive === true) {
		if (!input.isInputAdmitted() || !input.isCurrentActor(自机)) return -1;
		var press:Number = 触发码 == 1 ? originPress : input.getActorPress(自机, 自机.B键);
		if (!(press > 0) || press <= (自机.__comboBPressConsumed || 0)) return -1;
		自机.__comboBPressConsumed = press;
	} else {
		if (自机.__黑猫技能B已消费) return -1;
		自机.__黑猫技能B已消费 = true;
	}

	var 结果:Object = QuickSkillInputService.releaseBySkillName(自机, 技能名, 自机.B键);
	if (结果 == null || 结果.released !== true) return -1;

	// 屏蔽同帧变招判定（动作B 会被判 空手跳）+ 本帧输入让位 + 搓招监控（刘海通知 + 连携叠层）
	RoutingIntent.markBarehandSameFrameJump(自机, _root.帧计时器.当前帧数);
	_root.技能函数._本帧输入让位(自机);
	_root.技能函数.搓招监控(技能名, 触发码);
	return 触发码;
};

/**
 * 空手主动技能搓招派发器（由 空手攻击搓招 与末帧通道调用，显式收单位）。
 * 双通道：⓪ Shift 修饰电平裁决 → ① DFA 名字通道（含修饰键纠正）→ ② 电平兜底。
 * @return 同 _空手技能释放；0 = 未执行
 */
_root.技能函数.空手主动技能搓招 = function(自机:MovieClip, 窗口帧数, 末帧窗口帧数):Number {
	if (自机 == undefined || 自机 == null) return 0;
	if (自机._name != _root.控制目标) return 0;
	// 模式门（严格）：只在空手模式生效
	if (自机.攻击模式 != "空手") return 0;

	var input:Object = _root.GameInput;
	if (input != undefined && input != null && input.passiveActive === true) {
		if (!input.isInputAdmitted() || !input.isCurrentActor(自机)) return 0;
	}

	var 窗口:Number = _root.技能函数.空手预输入帧数;
	if (窗口帧数 != undefined && 窗口帧数 != null && !isNaN(Number(窗口帧数))) {
		窗口 = Number(窗口帧数);
	}
	var 末帧窗口:Number = 窗口;
	if (末帧窗口帧数 != undefined && 末帧窗口帧数 != null && !isNaN(Number(末帧窗口帧数))) {
		末帧窗口 = Number(末帧窗口帧数);
	}

	var 表:Array = _root.技能函数.空手主动技能表;

	// ⓪ Shift 修饰变招抢在名字通道之前判，复合方向必须先于单方向。
	//   避免普通方向先落进 DFA 接受态后抢放（如 ↓ 先命中踩人、↓→ 先命中旋风腿）。
	for (var s:Number = 0; s < 表.length; s++) {
		if (表[s].键.indexOf("shift") != 0) continue;
		if (自机.动作B && _root.技能函数._空手搓招可释放(自机, 表[s].技能)
			&& _root.技能函数._空手方向命中(自机, 表[s].键)) {
			_root.技能函数._清预输入(自机);
			return _root.技能函数._空手技能释放(自机, 表[s].技能, 2, 0);
		}
	}

	// ① DFA 名字优先：当前搓招名（≈6 帧寿命）→ 搓招缓冲名 + 末帧窗口长缓冲
	var 候选名:String = 自机.当前搓招名;
	if (候选名 == undefined || 候选名 == null) 候选名 = "";
	if (候选名 == "") {
		var 缓冲名 = 自机.搓招缓冲名;
		var 缓冲帧 = 自机.搓招缓冲帧;
		if (缓冲名 != undefined && 缓冲名 != null && 缓冲名 != "" &&
			自机.搓招缓冲已消费 !== true &&
			缓冲帧 != undefined && 缓冲帧 != null &&
			(_root.帧计时器.当前帧数 - 缓冲帧) >= 0 &&
			(_root.帧计时器.当前帧数 - 缓冲帧) <= 末帧窗口) {
			候选名 = 缓冲名;
		}
	}

	if (候选名 != "") {
		// Shift 修饰预输入纠正：按当前方向选对应 Shift 招，避免所有修饰输入都改成日字冲拳。
		if (自机.搓招缓冲修饰键 === true) {
			for (var t:Number = 0; t < 表.length; t++) {
				if (表[t].键.indexOf("shift") == 0 && _root.技能函数._空手方向命中(自机, 表[t].键)) {
					候选名 = 表[t].技能;
					break;
				}
			}
		}
		for (var i:Number = 0; i < 表.length; i++) {
			if (表[i].技能 == 候选名 && _root.技能函数._空手搓招可释放(自机, 候选名)) {
				var originPress:Number = 自机.__comboBufferBPress;
				_root.技能函数._清预输入(自机);
				return _root.技能函数._空手技能释放(自机, 候选名, 1, originPress);
			}
		}
	}

	// ② 同帧电平兜底：只判一次，一次按下只出一招（与冷兵器同款修正）
	if (!自机.动作B) return 0;
	for (var j:Number = 0; j < 表.length; j++) {
		if (!_root.技能函数._空手搓招可释放(自机, 表[j].技能)) continue;
		if (_root.技能函数._空手方向命中(自机, 表[j].键)) {
			var 本帧出手:Number = _root.技能函数._空手技能释放(自机, 表[j].技能, 2, 0);
			if (本帧出手 != 0) _root.技能函数._清预输入(自机);
			return 本帧出手;
		}
	}

	return 0;
};

// ============================================================================
// 挂载一：空手普攻后摇窗口 —— 见上方 空手攻击搓招 定义的头部派发
//   空手普攻容器的每个攻击段 enterFrame 都先调 空手攻击搓招() 再 变招判定()，
//   函数头部接派发器（r != 0 即本帧已被主动技能接管，原七招逻辑让路）。
// ============================================================================

// ============================================================================
// 挂载二：空手招式容器末帧 —— 动画完毕 先判技能变招
//   空手招式（连招容器）末帧统一收口在 空手攻击路由.动画完毕，与冷兵器的
//   兵器攻击路由.动画完毕 包装同构。命中即由技能接管，不执行 completeAnimation。
// ============================================================================

_root.技能函数._末帧空手技能搓招 = function(man:MovieClip, 自机:MovieClip):Boolean {
	if (自机 == undefined || 自机 == null) return false;
	if (自机._name != _root.控制目标) return false;
	if (自机.攻击模式 != "空手") return false;
	if (自机.倒地) return false;

	// 技能释放会 状态改变("技能") 卸载旧容器；先压掉旧容器的 onUnload，
	// 没放出来再还原（与冷兵器末帧通道同款保护）
	var 原卸载:Function = undefined;
	if (自机.man != undefined) 原卸载 = 自机.man.onUnload;
	RoutingIntent.suppressOldManUnload(自机);

	var r:Number = _root.技能函数.空手主动技能搓招(
		自机, _root.技能函数.空手末帧预输入帧数, _root.技能函数.空手末帧预输入帧数
	);
	if (!(r > 0)) {
		if (自机.man != undefined && 原卸载 != undefined) {
			自机.man.onUnload = 原卸载;
		}
		return false;
	}

	// 本帧丢弃白名单状态改变（技能中/兵器跑），防后置状态顶掉刚进的技能
	_root.技能函数._屏蔽本帧状态改变(自机);
	return true;
};

if (_root.空手攻击路由 != undefined && typeof _root.空手攻击路由.动画完毕 == "function") {
	_root.技能函数.__原空手攻击动画完毕 = _root.空手攻击路由.动画完毕;

	_root.空手攻击路由.动画完毕 = function(man:MovieClip, 单位:MovieClip):Void {
		if (_root.技能函数._末帧空手技能搓招(man, 单位)) return;

		var 原:Function = _root.技能函数.__原空手攻击动画完毕;
		if (typeof 原 != "function") return;
		原.apply(_root.空手攻击路由, [man, 单位]);
	};
}

// ============================================================================
// 挂载三：技能类容器末帧（内侧层）
//   主动技能自己的容器末帧走 技能路由.动画完毕。黑猫在 frame36 更后位置包了
//   外层（coldMode 门），本层装在其内侧只管空手指令：兵器模式由外层接招，
//   空手模式外层放行落到本层，互不干扰。
// ============================================================================

if (_root.技能路由 != undefined && typeof _root.技能路由.动画完毕 == "function") {
	_root.技能函数.__原空手技能动画完毕 = _root.技能路由.动画完毕;

	_root.技能路由.动画完毕 = function(man:MovieClip, 单位:MovieClip, enableDoubleJump:Boolean):Void {
		if (_root.技能函数._末帧空手技能搓招(man, 单位)) return;

		var 原:Function = _root.技能函数.__原空手技能动画完毕;
		if (typeof 原 != "function") return;
		原.apply(_root.技能路由, [man, 单位, enableDoubleJump]);
	};
}

// ============================================================================
// 空手主动技能 HUD（与冷兵器第二排技能栏同形）
//
//   数据：只做纯读投影，不写冷却、不扣 MP、不改状态。
//   渲染：复用 PlayerHudService coldSkills 组 / PlayerHudColdSkillWidget。
//         冷技能HUD快照 在空手模式会转回本函数，因此不需要新增 C# 组或 runtime 发布。
//   口径：未学会不入表；已装入 1..12 快捷技能栏的不重复显示；倒地隐藏。
// ============================================================================

// 指令键 → 提示文本（与冷兵器同列，K = B键）
_root.技能函数.空手技能键位 = {
	上: "↑K", 下: "↓K", 前: "→K", 后: "←K",
	下前: "↓↘K", 上前: "↑↗K", 下后: "↓↙K", 上后: "↑↙K",
	shift前: "⇧→K", shift下: "⇧↓K", shift下前: "⇧↓↘K"
};

// 复用缓冲：每帧不新建这几个数组
_root.技能函数.空手技能_HUD键 = [];
_root.技能函数.空手技能_HUD值 = [];
_root.技能函数.空手技能_HUD名 = [];
_root.技能函数.空手技能_HUD键位 = [];
_root.技能函数.空手技能_HUD等级 = [];

_root.技能函数.空手技能HUD快照 = function(单位:Object):Array {
	if (单位 == null) return [];
	if (单位.攻击模式 != "空手") return [];
	if (单位.倒地 == true) return [];

	var 表:Array = _root.技能函数.空手主动技能表;
	if (表 == null) return [];

	var 查等级:Function = _root.根据技能名查找主角技能等级;
	if (typeof 查等级 != "function") return [];
	if (typeof _root.技能函数.冷技能冷却键 != "function") return [];
	if (typeof _root.技能函数.冷技能已装入快捷栏 != "function") return [];

	var 键:Array = _root.技能函数.空手技能_HUD键;
	var 名表:Array = _root.技能函数.空手技能_HUD名;
	var 键位:Array = _root.技能函数.空手技能_HUD键位;
	var 等级表:Array = _root.技能函数.空手技能_HUD等级;
	键.length = 0; 名表.length = 0; 键位.length = 0; 等级表.length = 0;
	for (var i:Number = 0; i < 表.length; i++) {
		var 名:String = 表[i].技能;
		var 等级:Number = Number(查等级(名));
		if (!(等级 > 0)) continue;
		if (_root.技能函数.冷技能已装入快捷栏(名)) continue;
		名表.push(名);
		键位.push(String(_root.技能函数.空手技能键位[表[i].键]));
		等级表.push(Math.floor(等级));
		键.push(_root.技能函数.冷技能冷却键(名));
	}
	if (名表.length == 0) return [];

	var 值:Array = _root.技能函数.空手技能_HUD值;
	ManualCooldownService.writeHudSnapshot(键, 值);

	var mp:Number = Number(单位.mp);
	var 结果:Array = [];
	for (var k:Number = 0; k < 名表.length; k++) {
		var 技能名:String = 名表[k];
		var 就绪:Boolean = Number(值[k * 3]) == 1;
		var 数据:Object = (_root.技能表对象 == undefined) ? null : _root.技能表对象[技能名];
		var 缺蓝:Boolean = 就绪 && 数据 != null && mp < Number(数据.MP);
		结果.push({
			name: 技能名,
			icon: 技能名,
			key: 键位[k],
			level: 等级表[k],
			ready: 就绪,
			step: Number(值[k * 3 + 1]),
			total: Number(值[k * 3 + 2]),
			blocked: 缺蓝
		});
	}
	return 结果;
};
