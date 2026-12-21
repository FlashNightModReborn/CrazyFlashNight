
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

	// 连携只在实际容器提交点记账；此处仅通知/消费输入，避免通道重复。

	return 触发码;
};

// #396 D1–D8：ComboEligibility 负责固定资格，ComboExecution 绑定真实执行身份。
// 两类连携各自维护最长无重复后缀；所有合法计层出招均续600游戏帧。
// 以下保留旧名字桥，生产记账只由实际容器提交调用，不由通知或无身份 skillEnd 驱动。
_root.技能函数.记录冷兵器搓招技能 = org.flashNight.arki.unit.Action.Skill.BladeCombo.record;
_root.技能函数.记录空手搓招技能 = org.flashNight.arki.unit.Action.Skill.FistCombo.record;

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
		_root.空手攻击路由.空手攻击标签跳转(自机, "波动拳", true);
		return _root.技能函数.搓招监控("波动拳", 1);
	}

	// 帧检查兜底：下前A
	if(!自机.当前搓招名 && 自机.下行 && 自机.动作A) {
		var 按前 = (自机.方向 == "右") ? 自机.右行 : 自机.左行;
		if(按前) {
			_root.空手攻击路由.空手攻击标签跳转(自机, "波动拳", true);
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
			_root.空手攻击路由.空手攻击标签跳转(自机, "诛杀步", true);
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
			_root.空手攻击路由.空手攻击标签跳转(自机, "诛杀步", true);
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
		_root.空手攻击路由.空手攻击标签跳转(自机, "后撤步", true);
		return _root.技能函数.搓招监控("后撤步", 1);
	}

	// 帧检查兜底：Shift+后且不按前
	if(!自机.当前搓招名 && 不按前 && Key.isDown(_root.奔跑键)) {
		var 按后 = 面右 ? 自机.左行 : 自机.右行;
		if(按后) {
			_root.空手攻击路由.空手攻击标签跳转(自机, "后撤步", true);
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
		_root.空手攻击路由.空手攻击标签跳转(自机, "燃烧指节", true);
		return _root.技能函数.搓招监控("燃烧指节", 1);
	}

	// 帧检查兜底：前上J
	if(!自机.当前搓招名 && 自机.上行 && 自机.动作A) {
		var 按前 = (自机.方向 == "右") ? 自机.右行 : 自机.左行;
		if(按前) {
			_root.空手攻击路由.空手攻击标签跳转(自机, "燃烧指节", true);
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
		_root.空手攻击路由.空手攻击标签跳转(自机, "能量喷泉", true);
		return _root.技能函数.搓招监控("能量喷泉", 1);
	}

	// 帧检查兜底：Shift+下J
	if(!自机.当前搓招名 && _root.帧计时器.battleDoorPrimaryRun(自机) && 自机.下行 && 自机.动作A) {
		_root.空手攻击路由.空手攻击标签跳转(自机, "能量喷泉", true);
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
		_root.空手攻击路由.空手攻击标签跳转(自机, "连环踢", true);
		return _root.技能函数.搓招监控("连环踢", 1);
	}

	// 帧检查兜底：上A
	if(!自机.当前搓招名 && 自机.上行 && 自机.动作A) {
			_root.空手攻击路由.空手攻击标签跳转(自机, "连环踢", true);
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
		_root.空手攻击路由.空手攻击标签跳转(自机, "回旋踢", true);
		return _root.技能函数.搓招监控("回旋踢", 1);
	}

	// 帧检查兜底：上A
	if(!自机.当前搓招名 && 自机.下行 && 自机.动作A) {
			_root.空手攻击路由.空手攻击标签跳转(自机, "回旋踢", true);
			return _root.技能函数.搓招监控("回旋踢", 2);

	}
	return 0;
};

_root.技能函数.空手攻击搓招 = function(跳跃兼容):Number {
	// 空手主动技能搓招（2026-12-05）：寸拳/震地/气动波/日字冲拳/组合拳/踩人
	// 2026-12-13 用户裁定：20 级及以上的空手技能（旋风腿20/虎拳20/兽王崩拳30）取消搓招，
	// 只能从快捷技能栏直接施放；其余低阶招不受影响。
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
// 空手主动技能搓招（保留现役输入与逐招开关；计层按 #396 D1–D8）
//   实现方式与使用规则参照 单位函数_黑猫_技能搓招指令.as（冷兵器主动技能搓招）：
//   **按键电平优先**，DFA 名字通道只作「按完就松」的预输入兜底，释放统一走
//   QuickSkillInputService.releaseBySkillName（学习/MP/冷却由释放链把关）。
//   （2026-12-13：原先名字通道优先，TrieDFA 无回退语义导致中间态污染，
//     组合拳/气动波/踩人 会被 寸拳/日字冲拳 顶掉，改成电平优先后消除。）
//
//   指令表（K = 动作B，默认面朝右，前 = 朝向）：
//     寸拳     →K（前+B）
//     震地     Shift+↓K（Shift下+B）
//     气动波   Shift+→K（Shift前+B） —— 数据名「气动波」（skills.xml id=9），俗称气功波
//     踩人     ↓→K（下前+B）       —— skills.xml id=10
//     日字冲拳 ↑K（上+B）          —— skills.xml id=11
//     组合拳   ↑→K（上前+B）
//
//   ⚠ 20 级及以上的空手技能不参与搓招（2026-12-13 用户要求）：
//     旋风腿（20，原 ↓→K）、虎拳（20，原 ↑K）、兽王崩拳（30，原 ←K）
//     已从 DFA 指令、派生网络、本表与子能力列表中移除，只能从快捷技能栏直接施放。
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

// 指令表：**数组顺序就是派发优先级（精确 → 宽松）**，不是 HUD 显示顺序。
//   同一帧里「第一个方向命中的条目」独占这次 K：既不会被更宽松的条目抢走，
//   也不会在该招冷却/未学会时顺延改判成别的招（改判比吞键更让人以为按错了）。
//   因此 震地(Shift+↓) 必须排在 踩人(↓→) 之前，否则按住 Shift+↓+→+K 会先命中踩人；
//        组合拳(↑→) 必须排在 日字冲拳(↑) 之前，否则 ↑+→+K 会被日字冲拳抢走；
//        寸拳(→) 已排除 ↑/↓，不会抢走 踩人/组合拳/日字冲拳。
// feature = 空手搓招开关 父技能下的子能力 id，派发前用 SkillFeaturePolicy.isEnabled 门控
// 序 = HUD 显示序号（按技能等级排：1 寸拳 / 2 气动波 / 3 踩人 / 4 日字冲拳 / 5 震地 / 6 组合拳）
// 20 级以上技能（旋风腿/虎拳/兽王崩拳）不入表：无搓招指令，不进派发与逐招开关
_root.技能函数.空手主动技能表 = [
	{技能: "气动波",   键: "shift前",   feature: "fistcombo.qidongbo",      序: 2},
	{技能: "震地",     键: "shift下",   feature: "fistcombo.zhendi",        序: 5},
	{技能: "踩人",     键: "下前",     feature: "fistcombo.cairen",        序: 3},
	{技能: "组合拳",   键: "上前",     feature: "fistcombo.zuhequan",      序: 6},
	{技能: "日字冲拳", 键: "上",       feature: "fistcombo.rizichongquan", 序: 4},
	{技能: "寸拳",     键: "前",       feature: "fistcombo.cunquan",       序: 1}
];

// 技能名 → 指令键 / 显示序号。HUD 与派发共用同一份表，避免两处各写一遍对应关系。
_root.技能函数.空手技能键位表 = {};
_root.技能函数.空手技能序表 = {};
// HUD 显示顺序：按 序 升序（技能等级顺序）。与派发优先级解耦 ——
// 派发要求「精确方向在前」，显示要求「低阶在前」，两者不能共用数组顺序。
_root.技能函数.空手技能显示序 = [];
for (var __空手表索引:Number = 0; __空手表索引 < _root.技能函数.空手主动技能表.length; __空手表索引++) {
	var __空手条目:Object = _root.技能函数.空手主动技能表[__空手表索引];
	var __空手名:String = __空手条目.技能;
	_root.技能函数.空手技能键位表[__空手名] = __空手条目.键;
	_root.技能函数.空手技能序表[__空手名] = Number(__空手条目.序);
	var __空手插入点:Number = _root.技能函数.空手技能显示序.length;
	while (__空手插入点 > 0 &&
		Number(_root.技能函数.空手技能序表[_root.技能函数.空手技能显示序[__空手插入点 - 1]]) >
		Number(_root.技能函数.空手技能序表[__空手名])) {
		__空手插入点--;
	}
	_root.技能函数.空手技能显示序.splice(__空手插入点, 0, __空手名);
}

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

/** 是否按住奔跑键（默认 Shift）。与冷兵器同源：优先读战斗门 attack-run 顺序，
 *  没有顺序信息时退回 按住奔跑键 —— 后者在按着 K 的那一帧仍然是 true。 */
_root.技能函数._空手按住奔跑 = function(自机:MovieClip):Boolean {
	var ordered:Object = _root.帧计时器.readBattleDoorAttackRun(自机, false);
	if (ordered == null) return 自机.按住奔跑键 === true;
	return ordered === true;
};

/**
 * 方向判定（纯电平，不看 DFA 名字）。键取值：
 *   shift下前 / shift下 / shift前 / shift后 / 上前 / 上后 / 下前 / 下后 / 上 / 前 / 下 / 后
 *
 * 「单方向键」（前 / 后 / shift前 / shift后）一律排除 ↑/↓：
 *   否则按住 ↓ 或 ↑ 时按 →+K 会先命中 寸拳(前)，踩人/组合拳 就轮不到
 *   （2026-12-13 用户反馈「踩人/组合拳很难搓」的直接原因之一）。
 * 「带垂直方向的键」（下 / 上 / 下前 / 上前 / shift下 / shift下前）仍是电平包含式：
 *   ↓+→+K 判踩人(下前)成立、↑+→+K 判组合拳(上前)成立，因为 寸拳 已排除 ↑/↓；
 *   日字冲拳(上) 排在 组合拳(上前) 之后，↑+→+K 先命中组合拳，纯 ↑+K 才轮到日字冲拳。
 * 注：下前 / 上前 / 上 的现役引用见空手主动技能表；shift下前 / 下后 / 后 / 下
 *     当前无现役招式引用，分支保留作通用方向判定，不影响派发。
 */
_root.技能函数._空手方向命中 = function(自机:MovieClip, 键:String):Boolean {
	var 上:Boolean = 自机.上行 ? true : false;
	var 下:Boolean = 自机.下行 ? true : false;

	// Shift 组合态：只有带 shift 的键才去读战斗门顺序（热路径少一次快照校验）
	if (键.indexOf("shift") == 0) {
		if (!_root.技能函数._空手按住奔跑(自机)) return false;
		var 前S:Boolean = _root.技能函数._空手按前(自机);
		if (键 == "shift下前") return (下 && 前S) ? true : false;
		if (键 == "shift下")   return 下;
		if (键 == "shift前")   return (前S && !上 && !下) ? true : false;
		if (键 == "shift后")   return (_root.技能函数._空手按后(自机) && !上 && !下) ? true : false;
		return false;
	}

	if (键 == "上前") return (上 && _root.技能函数._空手按前(自机)) ? true : false;
	if (键 == "上后") return (上 && _root.技能函数._空手按后(自机)) ? true : false;
	if (键 == "下前") return (下 && _root.技能函数._空手按前(自机)) ? true : false;
	if (键 == "下后") return (下 && _root.技能函数._空手按后(自机)) ? true : false;
	if (键 == "前")   return (_root.技能函数._空手按前(自机) && !上 && !下) ? true : false;
	if (键 == "后")   return (_root.技能函数._空手按后(自机) && !上 && !下) ? true : false;
	if (键 == "上")   return 上;
	if (键 == "下")   return 下;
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

	// 屏蔽同帧变招判定 + 本帧输入让位 + 搓招通知；连携已在挂载成功点提交。
	RoutingIntent.markBarehandSameFrameJump(自机, _root.帧计时器.当前帧数);
	_root.技能函数._本帧输入让位(自机);
	_root.技能函数.搓招监控(技能名, 触发码);
	return 触发码;
};

/**
 * 空手主动技能搓招派发器（由 空手攻击搓招 与末帧通道调用，显式收单位）。
 * 双通道：⓪ 当下按键电平裁决（表顺序 = 精确 → 宽松，独占这次 K）
 *        → ① DFA 名字通道（仅用于「按键已松开、招式还在预输入缓冲里」）。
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

	// ⓪ 当前按键电平优先（表顺序 = 精确 → 宽松），也是「一次按下只出一招」的唯一裁决点。
	//
	//   为什么必须排在名字通道前面（2026-12-13 修复「组合拳/气动波/踩人很难搓」）：
	//   Launcher 的 TrieDFA 没有「失败回根」语义 —— 只在当前状态上找转移，找不到就留在原地。
	//   而方向事件是**电平式**的：按住 → 的每一帧都会发 FORWARD，于是
	//     · 按住 → 再按 ↑  → 状态卡在「寸拳(→+K)」分支，UP_FORWARD 走不过去，
	//       按 K 时 B_PRESS 正好落在寸拳接受态 → 名字通道判成寸拳，组合拳永远出不来；
	//     · 按住 → 再按 ↓  → 同上，踩人被寸拳顶掉；
	//     · Shift+→+K    → FORWARD 先落进寸拳分支，SHIFT_FORWARD 走不过去
	//       → 名字通道判成寸拳。
	//   这些都是「中间态污染」，玩家按得越自然越容易中。电平裁决只看按键当下的真实组合，
	//   不受历史路径影响，因此以它为准；名字通道只负责「按键已松开、招式还躺在预输入缓冲里」。
	if (自机.动作B) {
		for (var s:Number = 0; s < 表.length; s++) {
			if (!_root.技能函数._空手方向命中(自机, 表[s].键)) continue;
			// 方向已经明确指向这一招：后面更宽松的条目不再参与，
			// 免得该招冷却/未学会时被顺延改判成另一招（改判比吞键更像「按错了」）。
			_root.技能函数._清预输入(自机);
			if (!_root.技能函数._空手搓招可释放(自机, 表[s].技能)) return 0;
			return _root.技能函数._空手技能释放(自机, 表[s].技能, 2, 0);
		}
	}

	// ① DFA 名字通道：当前搓招名（≈6 帧寿命）→ 搓招缓冲名 + 末帧窗口长缓冲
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
		// Shift 修饰纠正已不需要：上面 ⓪ 只要当下凑得出 Shift 组合就直接接管，
		// 走到这里的 Shift 输入只剩「修饰键还在、方向键已松」——那时没有可靠方向可纠正。
		for (var i:Number = 0; i < 表.length; i++) {
			if (表[i].技能 == 候选名) {
				var originPress:Number = 自机.__comboBufferBPress;
				_root.技能函数._清预输入(自机);
				if (!_root.技能函数._空手搓招可释放(自机, 候选名)) return 0;
				return _root.技能函数._空手技能释放(自机, 候选名, 1, originPress);
			}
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

	var 显示:Array = _root.技能函数.空手技能显示序;
	if (显示 == null) return [];

	var 查等级:Function = _root.根据技能名查找主角技能等级;
	if (typeof 查等级 != "function") return [];
	if (typeof _root.技能函数.冷技能冷却键 != "function") return [];
	if (typeof _root.技能函数.冷技能已装入快捷栏 != "function") return [];

	var 键:Array = _root.技能函数.空手技能_HUD键;
	var 名表:Array = _root.技能函数.空手技能_HUD名;
	var 键位:Array = _root.技能函数.空手技能_HUD键位;
	var 等级表:Array = _root.技能函数.空手技能_HUD等级;
	键.length = 0; 名表.length = 0; 键位.length = 0; 等级表.length = 0;
	for (var i:Number = 0; i < 显示.length; i++) {
		var 名:String = 显示[i];
		var 等级:Number = Number(查等级(名));
		if (!(等级 > 0)) continue;
		if (_root.技能函数.冷技能已装入快捷栏(名)) continue;
		名表.push(名);
		键位.push(String(_root.技能函数.空手技能键位[String(_root.技能函数.空手技能键位表[名])]));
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
