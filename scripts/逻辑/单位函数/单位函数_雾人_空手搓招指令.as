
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

	// 冷兵器连携 buff（2026-12-02）：仅兵器模式的搓招触发计数（空手搓招不参与）
	if (触发码 > 0 && 自机.攻击模式 == "兵器") {
		_root.技能函数.记录冷兵器搓招技能(自机, 招式名);
	}

	return 触发码;
};

// ============================================================================
// 冷兵器连携 buff（2026-12-02，免学习被动）
//   触发：冷兵器搓招（兵器搓招指令 → 搓招监控，门控 攻击模式=="兵器"）
//         或冷兵器技能（黑猫 _技能释放 成功，门控 HuofengRules.coldMode）
//   规则：释放不同搓招技能 +1 层（上限 20），相同技能仅刷新持续时间；持续 20 秒
//   收益：每层 2% 冷兵器增伤（2026-12-02 二轮裁定，原 0.5%）
//         → buff「刀锋利度」倍率 = 1 + 0.02 × 层数（满 20 层 = ×1.4）
//         （更新() 把 刀锋利度 回写为 刀属性.power = 基础值 × 倍率 + 加算）
//   过期：添加或更新任务（对象+标签唯一，刷新时替换回调，间隔毫秒），到期删倍率并清层数
// ============================================================================
_root.技能函数.记录冷兵器搓招技能 = function(自机:MovieClip, 技能名:String):Void {
	if (自机 == undefined || 自机 == null || 技能名 == undefined || 技能名 == null) return;
	if (自机.buff == undefined || 自机.buff.赋值 == undefined) return;
	if (自机.__冷兵器连携上次技能 != 技能名) {
		var 旧层数:Number = Number(自机.__冷兵器连携层数);
		if (isNaN(旧层数) || 旧层数 < 0) 旧层数 = 0;
		自机.__冷兵器连携层数 = Math.min(旧层数 + 1, 20);
		自机.__冷兵器连携上次技能 = 技能名;
	}
	// 每层增伤系数（2026-12-02 二轮裁定：0.005 → 0.02，满 20 层 = +40% 刀属性.power）
	// 单点可调：改这里即可同时作用于数值与 buff 栏描述文案。
	var 每层增伤:Number = 0.02;
	// 赋值「增益」对已有值取 Math.max；层数只增不减，安全
	自机.buff.赋值("刀锋利度", "倍率", 1 + 每层增伤 * Number(自机.__冷兵器连携层数), "增益");

	// ── 左下角 buff 栏同步（2026-12-02 裁定）：HUD-only MetaBuff，不参与数值计算 ──
	// 范式对齐 火凤 HuofengSetRuntime.makeStatus：空子buff + 计时门控组件 + hudInfo。
	// 层数由 hudInfo.stacks 承载（PlayerHudBuffProjection 每帧实时重读）；剩余时间由
	// TimeLimitComponent（600 帧 = 20 秒@30fps）承载并渲染进度条，续期即 setRemaining(600)。
	// 描述里直接写出「当前层数 × 每层增伤 = 实际增伤」，便于实测核对叠层是否生效。
	var 层数数值:Number = Number(自机.__冷兵器连携层数);
	var 每层百分比:String = String(Math.round(每层增伤 * 1000) / 10);
	var 增伤百分比:String = String(Math.round(层数数值 * 每层增伤 * 1000) / 10);
	var 连携描述:String = "冷兵器威力 +" + 增伤百分比 + "%（" + 层数数值 + "层 × " + 每层百分比
		+ "%，上限20层）。20秒内释放不同搓招+1层，同技能刷新。";
	var hudManager:Object = 自机.buffManager;
	if (hudManager != undefined && hudManager.addBuff != undefined) {
		var hudBuff:Object = (自机.__冷兵器连携HUDid != undefined)
			? hudManager.getBuffById(自机.__冷兵器连携HUDid) : null;
		if (hudBuff == undefined || hudBuff == null || hudBuff.isDestroyed()) {
			hudBuff = new org.flashNight.arki.component.Buff.MetaBuff(
				[], [new org.flashNight.arki.component.Buff.Component.TimeLimitComponent(600)], 0);
			hudBuff.hudInfo = {name:"冷兵器连携",
				description:连携描述,
				polarity:"benefit", stacks:层数数值};
			自机.__冷兵器连携HUDid = hudManager.addBuff(hudBuff, null);
		} else {
			hudBuff.hudInfo.stacks = 层数数值;
			hudBuff.hudInfo.description = 连携描述;
			var hudTimer:Object = hudBuff.getPrimaryTimer();
			if (hudTimer != undefined && hudTimer != null) hudTimer.setRemaining(600);
		}
	}

	// 20 秒后过期：清层数 + 删倍率 + 摘除 HUD 图标（相同/不同技能再次释放都会重置这条唯一任务 → 即续期）
	var 过期自机:MovieClip = 自机;
	_root.帧计时器.添加或更新任务(过期自机, "冷兵器连携过期", function() {
		delete 过期自机.__冷兵器连携层数;
		delete 过期自机.__冷兵器连携上次技能;
		if (过期自机.buff != undefined && 过期自机.buff.删除 != undefined) {
			过期自机.buff.删除("刀锋利度", "倍率");
		}
		if (过期自机.buffManager != undefined && 过期自机.__冷兵器连携HUDid != undefined) {
			过期自机.buffManager.removeBuff(过期自机.__冷兵器连携HUDid);
			delete 过期自机.__冷兵器连携HUDid;
		}
	}, 20000);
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
