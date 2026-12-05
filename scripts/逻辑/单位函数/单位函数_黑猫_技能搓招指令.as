/**
 * 单位函数__技能搓招指令.as
 *
 * 冷兵器主动快捷技能 · 平A后摇搓招（参考 单位函数_雾人_兵器搓招指令.as 的写法）
 *
 * 指令表（8 向归一化，前 = 朝向）：
 *   迅斩     ↑ + B
 *   瞬步斩   → + B
 *   凶斩     ↓ + B
 *   火舞旋风 ↘ + B
 *   拔刀术   Shift + → + B   ← 数据里叫「拔刀术」（skills.xml id=19），没有「拔刀斩」
 *
 *   ⚠ 冷兵器搓招需要先学习并启用被动技能「冷兵器搓招开关」；
 *     每个招式还可在技能面板的「子能力设置」里单独关闭。
 *
 *   ⚠ 拔刀术是 Shift 修饰招，**不吃 DFA 名字通道**（原因见 冷兵器主动技能搓招 的 ⓪ 段），
 *     只走方向电平裁决：按住奔跑键（默认 Shift）+ 朝向前 + B。
 *
 * 生效范围：
 *   - 只挂在「冷兵器攻击」的后摇窗口上（兵器攻击容器的 冷兵器攻击搓招 被本文件包一层）
 *   - 控制目标的兵器模式或火凤五件套链锤可用；其余空手 / 长枪 / 双枪 / 手雷不参与
 *   - 技能名必须与 skills.xml 一致，否则 SkillReleaseGuard 查不到会静默失败
 *
 * 释放通道（QuickSkillInputService.releaseBySkillName，双通道）：
 *   - 已装备在 1..12 号槽：走槽通道，与数字键共享 quick:<槽> 冷却与 HUD 冷却条
 *   - 未装备：走 skill:<技能名> 名字通道，成本读 技能表对象[名].MP
 *   - MP 一律由 unit.释放技能 在「释放条件通过之后」扣，本文件不写 unit.mp
 *
 * 返回码沿用雾人约定，另加一个「吞键」码：
 *   0  = 未执行（交回原后摇逻辑，B 仍然是跳跃）
 *   1  = DFA 识别执行
 *   2  = 帧检查执行
 *   -1 = 搓招名字对上了、但这次按下的 B 被技能占用却没放出来
 *        （冷却中 / MP 不足 / 未学会）：调用方不要再跑原后摇逻辑，
 *        免得 后摇可跳跃 把同一帧的 B 变成跳跃，让玩家以为「搓招没识别」。
 *        末帧入口没有可吞的跳转，收到 -1 时按「未执行」处理，动画照常收尾。
 */

// ============================================================================
// 指令表
//   顺序即帧检查兜底优先级：复合方向必须排在单方向之前，
//   否则 ↘/↗ 会被 ↓/↑ 抢走。
// ============================================================================

_root.技能函数.黑猫技能表 = [
	{技能: "火舞旋风", 键: "下前", feature: "bladecombo.huwuxuanfeng"},
	{技能: "拔刀术",   键: "shift前", feature: "bladecombo.badaoshu"},
	{技能: "迅斩",     键: "上", feature: "bladecombo.xunzhan"},
	{技能: "瞬步斩",   键: "前", feature: "bladecombo.shunbuzhan"},
	{技能: "凶斩",     键: "下", feature: "bladecombo.xiongzhan"}
];

// 预输入窗口（帧）。DFA 命中后名字默认只活 bufferTolerance+1 帧（约 6 帧），
// 而平A每段只有 4 帧的判定窗口、段间隔 11~15 帧，掐不准就错过。
// 这里用帧计时器不清空的 搓招缓冲名/搓招缓冲帧 做长缓冲：
// 只要命中发生在最近 预输入帧数 帧内，后摇窗口一到就消费。
// 30fps 下 30 帧 ≈ 1 秒：够覆盖「攻击前摇就开始搓、第一段窗口就放」，
// 又不至于站着随手按一下、一秒后才莫名其妙出招。觉得紧就调到 36~45。
_root.技能函数.黑猫预输入帧数 = 30;

// ============================================================================
// 小工具
// ============================================================================

/**
 * 是否按住朝向前方。方向归一化后与 DFA 的 FORWARD 同义。
 */
_root.技能函数._按前 = function(自机:MovieClip):Boolean {
	if (自机.方向 == "右") return 自机.右行 ? true : false;
	return 自机.左行 ? true : false;
};

/**
 * 帧检查兜底用的方向判定。键取值：下前 / shift前 / 上前 / 上 / 前 / 下。
 *
 * shift前 = 按住奔跑键（默认 Shift）+ 朝向前。
 * 注意用 按住奔跑键 而不是 强制奔跑：后者在按了 A/B/C 的同帧被压成 false，
 * 而拔刀术恰恰要在按住 B 的那一帧成立。
 */
_root.技能函数._方向命中 = function(自机:MovieClip, 键:String):Boolean {
	if (键 == "下前") return (自机.下行 && _root.技能函数._按前(自机)) ? true : false;
	if (键 == "shift前") {
		var ordered:Object = _root.帧计时器.readBattleDoorAttackRun(自机, false);
		var run:Boolean = ordered == null ? 自机.按住奔跑键 === true : ordered === true;
		return run && _root.技能函数._按前(自机);
	}
	if (键 == "上前") return (自机.上行 && _root.技能函数._按前(自机)) ? true : false;
	if (键 == "上")   return 自机.上行 ? true : false;
	if (键 == "前")   return _root.技能函数._按前(自机);
	if (键 == "下")   return 自机.下行 ? true : false;
	return false;
};

/**
 * 冷兵器搓招总开关 + 逐招子能力门。
 *
 * 父技能「冷兵器搓招开关」未学 / 未在被动页启用，或该招在「子能力设置」里被关掉时，
 * 都返回 false。这里只判断能否搓招，不影响技能栏数字键直接施放（那条路径不经过本函数）。
 */
_root.技能函数._冷兵器搓招可释放 = function(自机:MovieClip, 技能名:String):Boolean {
	var 表:Array = _root.技能函数.黑猫技能表;
	for (var i:Number = 0; i < 表.length; i++) {
		if (表[i].技能 == 技能名) {
			return org.flashNight.arki.skill.SkillFeaturePolicy.isEnabled(自机, 表[i].feature);
		}
	}
	return false;
};

/**
 * WebView2 刘海连击提示（与 搓招监控 同一协议；这里显式传单位，不依赖 _parent）。
 */
_root.技能函数._刘海通知 = function(触发码:Number, 招式名:String):Void {
	if (触发码 <= 0) return;
	var sm:Object = _root.server;
	if (sm != undefined && sm.isSocketConnected) {
		var color:String = (触发码 == 1) ? "ffd700" : "66ccff";
		var tag:String = (触发码 == 1) ? "DFA" : "Sync";
		sm.sendSocketMessage("Ncombo|" + color + "|" + tag + " " + 招式名);
	}
};

/**
 * 诊断开关：排查「招式后摇接不出主动技能」时开。
 *
 * 打开后 招式后摇入口 每次被调用都会把 入口名 / B 电平 / 当前招名 / 缓冲名
 * 打到游戏内刘海（Ncombo 协议），用来区分三种情况：
 *   · 刘海完全不出现   → 容器没调这个入口（挂错函数了）
 *   · 出现但 B=0       → 按键没到位，或被 本帧输入让位 清掉
 *   · B=1 但两个名字空 → DFA 没识别出方向组合，只剩电平兜底
 * 关掉时只有一次布尔判断，零额外开销。
 */
_root.技能函数.黑猫搓招诊断 = false;

/** 诊断输出：入口名 + B 电平 + 招名/缓冲名，打到刘海。只在开关打开时被调用。 */
_root.技能函数._诊断输出 = function(入口名:String, 自机:MovieClip):Void {
	var sm:Object = _root.server;
	if (sm == undefined || !sm.isSocketConnected) return;
	var b:String = 自机.动作B ? "1" : "0";
	var 名:String = 自机.当前搓招名;
	if (名 == undefined || 名 == null || 名 == "") 名 = "-";
	var 缓:String = 自机.搓招缓冲名;
	if (缓 == undefined || 缓 == null || 缓 == "") 缓 = "-";
	sm.sendSocketMessage("Ncombo|99ccff|" + 入口名 + " B=" + b + " " + 名 + "/" + 缓);
};

/**
 * 技能已经把单位推进「技能」状态，旧的后摇容器本帧还有一句 变招判定 要跑。
 * 它看到 动作B 会 状态改变("兵器跳")、看到方向会 动画完毕()，都会把刚放的技能顶掉。
 * 输入每帧由 Key.isDown 重建，所以只让位本帧即可。
 * （这 5 个技能容器首帧都不读方向/AB，让位不会影响它们自身的取景逻辑。）
 *
 * ★ 只写单位自己的影子属性，绝不写 _root（2026-10-19 踩坑）：
 *   动作B / 方向 在游戏里存在两处独立存储 —— 游戏根属性（Key.isDown 每帧按位重建）
 *   会和单位的同名属性按原型链叠加读取。曾经为了「让位更彻底」把 _root 也一起
 *   写 false，结果根上那份被本帧清掉、单位这份又是假的，两者一叠就再也读不回真值，
 *   表现出来是「放过一次主动技能之后，B 与方向读数异常，搓招全哑」。
 *   ⇒ 这里只动单位那一份（下一帧本来就要被重建），根上的输入源保持原样。
 */
_root.技能函数._本帧输入让位 = function(自机:MovieClip):Void {
	自机.动作A = false;
	自机.动作B = false;
	自机.左行 = false;
	自机.右行 = false;
	自机.上行 = false;
	自机.下行 = false;
};

/**
 * 一次输入只判定一次：无论成功失败，都把这条 DFA 结果清干净，
 * 免得 4 帧后摇窗口里每帧重试（MP 不足会连刷提示、冷却中会连查 12 个槽）。
 */
_root.技能函数._清预输入 = function(自机:MovieClip):Void {
	自机.搓招缓冲ID = 0;
	自机.搓招缓冲名 = "";
	自机.搓招缓冲帧 = -9999;
	自机.搓招缓冲已消费 = true;
	自机.搓招缓冲修饰键 = false;
	自机.__comboBufferBPress = 0;
	自机.当前搓招ID = 0;
	自机.当前搓招名 = "";
};

// ============================================================================
// 释放
// ============================================================================

_root.技能函数._技能释放 = function(自机:MovieClip, 技能名:String, 触发码:Number, originPress:Number):Number {
	// 同一次按下 B 只尝试一次：后摇窗口跨多帧，避免重复入栈/反复起冷却。
	var input:Object = _root.GameInput;
	if (input.passiveActive === true) {
		if (!input.isInputAdmitted() || !input.isCurrentActor(自机)) return -1;
		var press:Number = 触发码 == 1 ? originPress : input.getActorPress(自机, 自机.B键);
		// 新控制对象尚无消费序号，AVM1 比较前按 0 处理。
		if (!(press > 0) || press <= (自机.__comboBPressConsumed || 0)) return -1;
		自机.__comboBPressConsumed = press;
	} else {
		if (自机.__黑猫技能B已消费) return -1;
		自机.__黑猫技能B已消费 = true;
	}

	// 双通道释放：已装备走槽（含 MP 事务 / 冷却 / HUD），未装备走名字通道。
	// 判定为「不可释放」（未学会、数据缺失、冷却中、MP 不足、条件不满足）时返回 -1，
	// 由调用方吞掉这次 B —— 不再回落成跳跃，冷却/MP 状态交给冷却条显示。
	var 结果:Object = QuickSkillInputService.releaseBySkillName(自机, 技能名, 自机.B键);
	if (结果 == null || 结果.released !== true) return -1;

	// 冷兵器连携 buff（2026-12-02）：冷兵器技能释放成功即记录（免学习被动，见 空手搓招指令.as）
	if (org.flashNight.arki.unit.Action.Huofeng.HuofengRules.coldMode(自机)) {
		_root.技能函数.记录冷兵器搓招技能(自机, 技能名);
	}

	// 旧容器本帧的同帧跳转保护 + 输入让位
	RoutingIntent.markWeaponSameFrameJump(自机, _root.帧计时器.当前帧数);
	_root.技能函数._本帧输入让位(自机);
	_root.技能函数._刘海通知(触发码, 技能名);
	return 触发码;
};

// ============================================================================
// 派发（由 冷兵器攻击搓招 包装层调用，显式收单位，不读 _parent）
// ============================================================================

/**
 * @param 窗口帧数      DFA 缓冲名的接受窗口；不传则用 黑猫预输入帧数
 * @param 末帧窗口帧数  仅末帧通道使用，比 窗口帧数 更宽松（演出后半段搓好的也认）
 * @param 技能末帧      技能容器末帧来的调用：放宽「攻击模式 == 兵器」这道门，
 *                      让被动技能 / 主动技能演出末尾也能接下一招
 */
_root.技能函数.冷兵器主动技能搓招 = function(自机:MovieClip, 窗口帧数, 末帧窗口帧数, 技能末帧:Boolean):Number {
	if (自机 == undefined || 自机 == null) return 0;
	if (自机._name != _root.控制目标) return 0;

	// 被动输入用按下序隔离同一按住；Off 仍在真实电平松开时复位。
	var input:Object = _root.GameInput;
	if (input.passiveActive === true) {
		if (!input.isInputAdmitted() || !input.isCurrentActor(自机)) return 0;
	} else if (!自机.动作B) {
		delete 自机.__黑猫技能B已消费;
	}

	// 模式门（严格）：刀技能搓招只在「刀模式」（coldMode：攻击模式=="兵器" 或火凤持械）生效。
	//   ★ 2026-11-19 收紧：原先对「技能容器末帧」来的那次显式放行（技能末帧=true），
	//     导致空手 / 双枪 / 长枪 / 手雷 / 手枪模式下放完技能，末帧通道照样能消费
	//     残留的冷兵器 DFA 名字（这些模式的 推断动作模组 落到 lightWeapon），
	//     表现为「放完技能莫名搓出一个刀技能」。现在任何来源都必须过这道门。
	//   ★ 参数 技能末帧 保留只为兼容既有调用方，不再参与模式判定。
	if (!org.flashNight.arki.unit.Action.Huofeng.HuofengRules.coldMode(自机)) return 0;

	// 预输入窗口：默认沿用平A后摇的 黑猫预输入帧数；
	// 招式容器末帧可传更大的窗口（招式演出可能比平A一段长得多）。
	// ★ 末帧窗口帧数 独立于 窗口帧数：末帧通道只在最后一帧判一次，
	//   要用更宽的长缓冲才对得上「演出后半段就搓好」的节奏，不能被第一个参数顶掉。
	var 窗口:Number = _root.技能函数.黑猫预输入帧数;
	if (窗口帧数 != undefined && 窗口帧数 != null && !isNaN(Number(窗口帧数))) {
		窗口 = Number(窗口帧数);
	}
	var 末帧窗口:Number = 窗口;
	if (末帧窗口帧数 != undefined && 末帧窗口帧数 != null && !isNaN(Number(末帧窗口帧数))) {
		末帧窗口 = Number(末帧窗口帧数);
	}

	var 表:Array = _root.技能函数.黑猫技能表;

	// Shift 修饰招的技能名（表里唯一一条 键=="shift前"），后面两处都要用
	var shift技能:String = "";
	for (var s:Number = 0; s < 表.length; s++) {
		if (表[s].键 == "shift前") { shift技能 = 表[s].技能; break; }
	}

	// ⓪ Shift 修饰变招必须抢在名字通道之前判（拔刀术 = Shift + 前 + B）
	//
	//    为什么不能只靠 DFA：采样器每帧先发方向事件、再发 Shift 组合事件
	//    （input-sampler.ts:84-110），所以按住 Shift+→ 时事件序列是
	//      [FORWARD, SHIFT_HOLD, SHIFT_FORWARD]
	//    TrieDFA 没有「失败回根」的语义（trie-dfa.ts:56），root 的 FORWARD 边
	//    会先把状态放到「瞬步斩」分支，SHIFT_FORWARD 边永远走不到；此时按 B，
	//    B_PRESS 正好落在 FORWARD 分支的接受态上 → 名字通道会误判成瞬步斩。
	//    所以 shift 变招一律用方向电平裁决，且排在名字通道前面。
	if (shift技能 != "" && 自机.动作B && _root.技能函数._方向命中(自机, "shift前")) {
		_root.技能函数._清预输入(自机);
		// Shift+前+B 是拔刀术独占的电平组合。开关没开时也不能掉进后面的
		// DFA/电平兜底被误判成瞬步斩；这里直接交回原后摇逻辑，B 仍是跳跃。
		if (!_root.技能函数._冷兵器搓招可释放(自机, shift技能)) return 0;
		return _root.技能函数._技能释放(自机, shift技能, 2, 0);
	}

	// ① DFA 名字优先：先判名字再判按键电平（快速点按 B 时，cmdName 到手时 B 可能已松）
	//    两级来源，逐级放宽：
	//      a) 当前搓招名 —— 只活 bufferTolerance+1 帧（约 6 帧），对应「窗口当帧按」的原始节奏
	//      b) 搓招缓冲名 + 搓招缓冲帧 —— 帧计时器不清这两个字段，用它做长预输入：
	//         攻击前摇/连段途中就把 ↑B 搓好，等后摇窗口出现再自动放
	var 候选名:String = 自机.当前搓招名;
	if (候选名 == undefined || 候选名 == null) 候选名 = "";
	if (候选名 == "") {
		var 缓冲名 = 自机.搓招缓冲名;
		var 缓冲帧 = 自机.搓招缓冲帧;
		// 注意：不能用 搓招缓冲ID 判断 —— 帧计时器在超过 bufferTolerance 后就把 ID 清零，
		// 只把 搓招缓冲名 / 搓招缓冲帧 留着。这里靠 帧差 + 已消费 标记判定。
		if (缓冲名 != undefined && 缓冲名 != null && 缓冲名 != "" &&
			自机.搓招缓冲已消费 !== true &&
			缓冲帧 != undefined && 缓冲帧 != null &&
			(_root.帧计时器.当前帧数 - 缓冲帧) >= 0 &&
			(_root.帧计时器.当前帧数 - 缓冲帧) <= 末帧窗口) {
			候选名 = 缓冲名;
		}
	}

	if (候选名 != "") {
		// Shift 修饰的预输入纠正：攻击前摇里搓 Shift+→+B，DFA 记下来的是「瞬步斩」，
		// 靠 帧计时器 存的 搓招缓冲修饰键 把它换回 shift 变招。
		// 只对我们表里的技能替换，别的招（上+A 之类）一律不动。
		if (shift技能 != "" && 自机.搓招缓冲修饰键 === true && 候选名 != shift技能) {
			for (var t:Number = 0; t < 表.length; t++) {
				if (表[t].技能 == 候选名) { 候选名 = shift技能; break; }
			}
		}
		for (var i:Number = 0; i < 表.length; i++) {
			if (表[i].技能 == 候选名) {
				var originPress:Number = 自机.__comboBufferBPress;
				_root.技能函数._清预输入(自机);
				// 该招子能力被关掉（或父开关未启用）时不吃 B，也不让同帧电平兜底改判别的招。
				if (!_root.技能函数._冷兵器搓招可释放(自机, 候选名)) return 0;
				return _root.技能函数._技能释放(自机, 候选名, 1, originPress);
			}
		}
	}

	// ② 同帧帧检查兜底：方向事件是电平式，V8 DFA 每步只容忍 8 帧，按住稍久就回根
	//
	//    ★ 这里只判一次，不再给「同一次按下第二招」的机会（2026-10-19 修正）。
	//      原先 q==0/1 两轮是为了「间隔按两下」能连放，但方向是电平式的 ——
	//      第一轮命中后方向往往还按着，第二轮会立刻拿同一条方向再命中表首那条，
	//      于是「按住 ↑+K」会变成先出表首招（火舞旋风/下前）再出迅斩，
	//      表现为「按什么都没反应/出的是别的招」。一次按下只出一招，
	//      想连放就松手再按，这条路径本来就已经在每次窗口里逐帧判了。
	if (!自机.动作B) return 0;
	for (var j:Number = 0; j < 表.length; j++) {
		if (_root.技能函数._方向命中(自机, 表[j].键)) {
			// ★ 命中即刻清预输入：这条路径原先不清，缓冲名会一直留到
			//   末帧窗口（45 帧）过期为止，于是「放开所有键后再单按 K」
			//   会把上一轮的旧指令重新放一遍（表现为残留/串招）。
			_root.技能函数._清预输入(自机);
			// 开关没开 / 单招被关：不发技能、不吞 B，也不让后面的复合/单方向继续判。
			if (!_root.技能函数._冷兵器搓招可释放(自机, 表[j].技能)) return 0;
			var 本帧出手:Number = _root.技能函数._技能释放(自机, 表[j].技能, 2, 0);
			return 本帧出手;
		}
	}

	return 0;
};

// ============================================================================
// 挂载：包一层「招式后摇搓招入口」
//
//   容器在首帧把入口函数拷到自己身上，再以 容器.xxx() 调用，所以包装层必须用
//   this 保留调用者（容器），_parent 才是单位。
//   本文件必须在 单位函数_雾人_兵器搓招指令.as 之后 include。
//
//   ★ 为什么不止一个入口（2026-10-19 排查「被动技能后摇搓不出主动技能」的结论）
//     兵器攻击容器里有 6 个平级的后摇判定入口，平A 五段只走第一个，其余是
//     招式容器自己的后摇窗口：
//         冷兵器攻击搓招      10 次   平A 1~5 段 + 若干通用招式
//         剑气释放搓招窗口     3 次   剑气释放 / 双剑气 等
//         贯穿突刺搓招窗口     3 次   贯穿突刺 / 冲刺类
//         蓄力重劈搓招窗口     1 次   蓄力重劈（需 下劈 Lv1 —— 被动解锁）
//         飞沙走石搓招窗口     1 次   飞沙走石
//         十六夜月华可派生     1 次   十六夜月华（需 上挑 Lv3 —— 被动解锁）
//     另有一族同构的 <招式>可派生（幻影剑舞 / 猎影十字 / 空坠强袭 / 百万突刺 /
//     粉碎切割 / 月光斩 / 见切 / 次元斩 / 追地祀），同样以 `if(!r) 后摇可跳跃()` 收尾。
//     这些入口原先**完全不经过** 冷兵器攻击搓招，所以只包第一个时，
//     「被动技能解锁的招式」的后摇里按 B 只会被原版 后摇可跳跃 吃成跳跃，
//     搓招自然接不上。⇒ 全部一起包，见下方安装清单。
// ============================================================================

/**
 * 把一个「招式后摇搓招入口」包成：先判主动技能搓招，没出手再跑原逻辑。
 *
 * 原逻辑统一以 `if(!r) 后摇可跳跃()` 收尾，见 单位函数_雾人_兵器搓招指令.as。
 * 所以 r != 0 时必须直接返回，否则 B 会在同一帧被吃成跳跃。
 *
 * @param 入口名      _root.技能函数 上的函数名，同时也是容器上的拷贝名
 * @param 备份键      备份原实现用的全局键（重复安装时取回原函数，避免套娃）
 */
_root.技能函数._安装搓招入口包装 = function(入口名:String, 备份键:String):Void {
	var 原入口:Function = _root.技能函数[入口名];
	if (typeof 原入口 != "function") {
		trace("[黑猫技能搓招] " + 入口名 + " 未定义，跳过挂载（检查 include 顺序）");
		return;
	}
	_root.技能函数[备份键] = 原入口;

	// 把参数先落到局部常量：AS2 的闭包按作用域捕获，多个包装共用同一个形参
	// 会让所有入口都读到最后一个备份键。这样写各闭包持有自己的副本。
	var 本入口备份键:String = 备份键;
	var 本入口名:String = 入口名;

	_root.技能函数[入口名] = function():Number {
		var 容器:MovieClip = this;
		var 自机:MovieClip = 容器._parent;

		if (_root.技能函数.黑猫搓招诊断 === true) {
			_root.技能函数._诊断输出(本入口名, 自机);
		}

		var r:Number = _root.技能函数.冷兵器主动技能搓招(自机);
		// r != 0 就抢占：1/2 = 技能已放，-1 = 这次 B 被技能占用（冷却/MP/未学会），
		// 两种都不能再跑原逻辑，否则 后摇可跳跃 会立刻把 B 变成跳跃。
		if (r) return r;

		var 原:Function = _root.技能函数[本入口备份键];
		if (typeof 原 != "function") return 0;

		// AS2 的 Function.call 声明返回 Void，拿不到原函数的 Number 返回值，
		// 所以临时挂到容器上调用：既保留 this=容器 的调用约定，又能取回返回值。
		容器.__原搓招 = 原;
		var 原结果:Number = 容器.__原搓招();
		delete 容器.__原搓招;
		return 原结果;
	};
};

// 全部「招式后摇搓招入口」一起安装（顺序无关，各自独立包装）。
// 重复执行本文件时会把「上一次包装过的函数」当作原实现而套娃，
// 所以用 __黑猫搓招入口已装 挡住重入。
//
// ★ 第二批（2026-10-19）：<招式>可派生 这一族也是后摇入口，写法与上一批完全同构
//   （`if(!r) 后摇可跳跃()` 收尾）。上一轮只装了 十六夜月华可派生，导致
//   「幻影剑舞 / 猎影十字 / 空坠强袭 / 百万突刺 / 粉碎切割 / 月光斩 / 见切 /
//    次元斩 / 追地祀」这 9 个招式的后摇依然接不出主动技能 —— 现在补齐。
if (_root.技能函数.__黑猫搓招入口已装 !== true) {
	_root.技能函数.__黑猫搓招入口已装 = true;
	_root.技能函数._安装搓招入口包装("冷兵器攻击搓招", "__原冷兵器攻击搓招");
	_root.技能函数._安装搓招入口包装("剑气释放搓招窗口", "__原剑气释放搓招窗口");
	_root.技能函数._安装搓招入口包装("贯穿突刺搓招窗口", "__原贯穿突刺搓招窗口");
	_root.技能函数._安装搓招入口包装("蓄力重劈搓招窗口", "__原蓄力重劈搓招窗口");
	_root.技能函数._安装搓招入口包装("飞沙走石搓招窗口", "__原飞沙走石搓招窗口");
	_root.技能函数._安装搓招入口包装("十六夜月华可派生", "__原十六夜月华可派生");
	_root.技能函数._安装搓招入口包装("幻影剑舞可派生", "__原幻影剑舞可派生");
	_root.技能函数._安装搓招入口包装("猎影十字可派生", "__原猎影十字可派生");
	_root.技能函数._安装搓招入口包装("空坠强袭可派生", "__原空坠强袭可派生");
	_root.技能函数._安装搓招入口包装("百万突刺可派生", "__原百万突刺可派生");
	_root.技能函数._安装搓招入口包装("粉碎切割可派生", "__原粉碎切割可派生");
	_root.技能函数._安装搓招入口包装("月光斩可派生", "__原月光斩可派生");
	_root.技能函数._安装搓招入口包装("见切可派生", "__原见切可派生");
	_root.技能函数._安装搓招入口包装("次元斩可派生", "__原次元斩可派生");
	_root.技能函数._安装搓招入口包装("追地祀可派生", "__原追地祀可派生");
}


// ============================================================================
// 容器末帧变招：招式演完 → 直接接主动技能
//
//   覆盖面：cold_arms_weapon.xml 里全部招式 + 平A连招，它们的容器末帧
//   （兵器攻击容器-<招式名>.xml / 兵器攻击容器-1连招.xml 等）都只做一件事：
//       _root.兵器攻击路由.动画完毕(this, _parent);
//   这是唯一收口点，所以不必逐个改 40 多个 XFL 资产。
//
//   与「平A后摇窗口」的区别：
//   - 平A后摇：每段只有 4 帧窗口（帧 10-13 / 25-28 / 38-41 / 54-59）
//   - 末帧：招式演完的那一帧判定一次，窗口按 黑猫末帧预输入帧数 放宽，
//     适合「一整套招式打完 → 接迅斩/瞬步斩」这种节奏
// ============================================================================

// 招式容器末帧的预输入窗口（帧）。招式动画普遍比平A一段长，
// 45 帧 ≈ 1.5 秒，覆盖「招式后半段搓好，末帧一到就接上」。
_root.技能函数.黑猫末帧预输入帧数 = 45;

/**
 * 末帧会被丢弃的状态名白名单。
 *
 * 目前只有「兵器跑」—— 贯穿突刺 / 疾影突进 / 飞跃砸击 这三个位移类招式容器，
 * 末帧在 动画完毕 之后还有一句 `_parent.状态改变("兵器跑")`。
 * 只丢这一种，避免把同帧的受击/其它状态切换一起吞掉。
 * 将来若有容器末帧写别的状态，在这里补一行。
 */
_root.技能函数._末帧可屏蔽状态 = {兵器跑: true, 技能中: true};

// 技能容器（被动技能 / 主动技能共用）末帧的预输入窗口。
// 技能演出比平A长得多，45 帧常常不够在「演出后半段」搓好就接上，
// 这里放到 60 帧 ≈ 2 秒。只影响技能容器，不改变平A与冷兵器招式的节奏。
_root.技能函数.黑猫技能末帧预输入帧数 = 60;

/**
 * 只在「本帧」丢弃白名单里的状态改变。
 *
 * 技能已经 状态改变("技能") 进技能容器了，末帧后置的 `状态改变("兵器跑")`
 * 会把刚放出来的技能顶掉。AS2 没法中止帧脚本，所以在单位上包一层：
 * 只在接管帧、且只对白名单状态丢弃，其它时候原样转发。
 */
_root.技能函数._屏蔽本帧状态改变 = function(自机:MovieClip):Void {
	自机.__黑猫接管帧 = _root.帧计时器.当前帧数;
	if (自机.__黑猫状态改变已包装 === true) return;

	var 原:Function = 自机["状态改变"];
	if (typeof 原 != "function") return;

	自机.__黑猫原状态改变 = 原;
	自机["状态改变"] = function(新状态名:String):Void {
		if (this.__黑猫接管帧 == _root.帧计时器.当前帧数 &&
			_root.技能函数._末帧可屏蔽状态[新状态名] === true) return;
		var f:Function = this.__黑猫原状态改变;
		if (typeof f == "function") f.apply(this, [新状态名]);
	};
	自机.__黑猫状态改变已包装 = true;
};

/**
 * 招式容器末帧的技能变招判定。
 *
 * @param man   容器末帧的 `this`（部分容器传的是 Symbol，本函数不使用）
 * @param 自机   容器末帧的 `_parent`（玩家模板单位）
 * @return true = 技能已接管，调用方不要再执行 completeAnimation
 */
_root.技能函数._末帧技能搓招 = function(man:MovieClip, 自机:MovieClip):Boolean {
	if (自机 == undefined || 自机 == null) return false;
	if (自机._name != _root.控制目标) return false;
	if (!org.flashNight.arki.unit.Action.Huofeng.HuofengRules.coldMode(自机)) return false;
	if (自机.倒地) return false;

	// 技能释放会 状态改变("技能") 卸载旧容器；先压掉旧容器的 onUnload，
	// 否则 bindContainerEndState 装的 "UpdateBigSmallState(普攻结束, 兵器攻击结束)"
	// 会把刚进入的技能状态写坏。没放出来再还原。
	var 原卸载:Function = undefined;
	if (自机.man != undefined) 原卸载 = 自机.man.onUnload;
	RoutingIntent.suppressOldManUnload(自机);

	var r:Number = _root.技能函数.冷兵器主动技能搓招(
		自机, _root.技能函数.黑猫末帧预输入帧数, _root.技能函数.黑猫末帧预输入帧数
	);
	// 末帧没有「可吞的跳转」：-1（按了但没放出来）跟 0 一样按未执行处理，
	// 让 completeAnimation 正常收尾，否则容器会停在最后一帧。
	if (!(r > 0)) {
		if (自机.man != undefined && 原卸载 != undefined) {
			自机.man.onUnload = 原卸载;
		}
		return false;
	}

	_root.技能函数._屏蔽本帧状态改变(自机);
	return true;
};

// ============================================================================
// 挂载：包一层 兵器攻击路由.动画完毕
//   本文件在 frame36 执行，此时 引擎_fs_兵器攻击路由.as（frame2）已定义，
//   且所有容器在运行期才调用，包装时机安全。
// ============================================================================

if (_root.兵器攻击路由 != undefined && typeof _root.兵器攻击路由.动画完毕 == "function") {
	_root.技能函数.__原兵器动画完毕 = _root.兵器攻击路由.动画完毕;

	_root.兵器攻击路由.动画完毕 = function(man:MovieClip, 单位:MovieClip):Void {
		// 先判技能变招：命中就由技能接管，不执行 completeAnimation（动画完毕 + 卸载 man）
		if (_root.技能函数._末帧技能搓招(man, 单位)) return;

		var 原:Function = _root.技能函数.__原兵器动画完毕;
		if (typeof 原 != "function") return;
		原.apply(_root.兵器攻击路由, [man, 单位]);
	};
} else {
	trace("[黑猫技能搓招] 兵器攻击路由.动画完毕 未定义，跳过末帧变招挂载");
}

// ── 技能类容器的末帧通道 ──────────────────────────────────────────────────
//
// 「技能类容器」= 主动技能自己的容器（技能容器-凶斩 / -迅斩 …）+ 被动技能容器
// （技能容器-一瞬千击 / -扭转乾坤 …）。它们末帧调的是 _root.技能路由.动画完毕，
// 和平A/冷兵器招式走的 兵器攻击路由 是两条独立入口，所以这里另配一套挂载。
//
// 与兵器招式那一套的差别：
//   · 模式门放宽：显式传 技能末帧=true 给派发器，绕过「攻击模式 == 兵器」。
//     技能容器由 状态改变("技能") 进入，此时 攻击模式 一般仍是兵器，但被动技能
//     可能整个过程中都不是兵器模式，所以不能靠模式判。
//   · 释放条件仍是 _冷兵器技能释放条件（未倒地）：这是技能的
//     自身门槛，与「从哪儿搓出来」无关。
//   · 不在这里查操作模式：是不是「来自技能容器」由本函数自己保证（它只挂在
//     技能路由.动画完毕 上），不需要再拿 攻击模式/状态 二次猜。

_root.技能函数._末帧技能容器搓招 = function(man:MovieClip, 自机:MovieClip):Boolean {
	if (自机 == undefined || 自机 == null) return false;
	if (自机._name != _root.控制目标) return false;
	if (自机.倒地) return false;
	// 本通道挂在 技能路由.动画完毕 上，任何技能容器（被动技能 / 主动技能 /
	// 手枪搓招容器 …）末帧都会走到这里。刀技能搓招只允许在刀模式下发生，
	// 其余模式（空手 / 手枪 / 手枪2 / 双枪 / 长枪 / 手雷）一律不接招。
	if (!org.flashNight.arki.unit.Action.Huofeng.HuofengRules.coldMode(自机)) return false;

	var 原卸载:Function = undefined;
	if (自机.man != undefined) 原卸载 = 自机.man.onUnload;
	RoutingIntent.suppressOldManUnload(自机);

	// 第 4 参 技能末帧=true：放行模式门。技能的持刀门槛由释放条件兜。
	var r:Number = _root.技能函数.冷兵器主动技能搓招(
		自机,
		_root.技能函数.黑猫末帧预输入帧数,
		_root.技能函数.黑猫技能末帧预输入帧数,
		true
	);

	// 同兵器版：-1 与 0 一样按未执行处理，让容器正常收尾，否则会卡在末帧。
	if (!(r > 0)) {
		if (自机.man != undefined && 原卸载 != undefined) {
			自机.man.onUnload = 原卸载;
		}
		return false;
	}

	_root.技能函数._屏蔽本帧状态改变(自机);
	return true;
};

if (_root.技能路由 != undefined && typeof _root.技能路由.动画完毕 == "function") {
	_root.技能函数.__原技能动画完毕 = _root.技能路由.动画完毕;

	_root.技能路由.动画完毕 = function(man:MovieClip, 单位:MovieClip, enableDoubleJump:Boolean):Void {
		if (_root.技能函数._末帧技能容器搓招(man, 单位)) return;

		var 原:Function = _root.技能函数.__原技能动画完毕;
		if (typeof 原 != "function") return;
		原.apply(_root.技能路由, [man, 单位, enableDoubleJump]);
	};
} else {
	trace("[黑猫技能搓招] 技能路由.动画完毕 未定义，跳过技能末帧搓招挂载");
}

// ============================================================================
// 释放条件：这 5 个技能的自身门槛是「未倒地」。
//   XML 的 <Requirements> 在生产链路没有消费方，门槛只能落在这里。
//   模式门只在搓招入口（冷兵器主动技能搓招）判一次；技能栏/名字通道不限攻击模式
//   （2026-10-20：去掉重复模式门，修复长枪模式下技能栏无法释放的问题）。
// ============================================================================

// 释放条件：持有判定只保留「未倒地」。
//   搓招路径的模式门由 冷兵器主动技能搓招 自己把守（攻击模式 != "兵器" 直接 return 0），
//   这里不再重复判模式 —— 否则长枪/空手等模式下连技能栏数字键也放不出
//   （2026-10-20 用户报告：切长枪后技能栏释放完全无反应，根因即这道重复门）。
//   放宽后搓招仍只在冷兵器模式生效（搓招入口先拦），技能栏全模式可用。
_root.技能函数._冷兵器技能释放条件 = function():Boolean {
	return !this.倒地;
};

if (_root.技能函数.释放条件 == undefined) _root.技能函数.释放条件 = new Object();
for (var 黑猫表索引:Number = 0; 黑猫表索引 < _root.技能函数.黑猫技能表.length; 黑猫表索引++) {
	_root.技能函数.释放条件[_root.技能函数.黑猫技能表[黑猫表索引].技能] = _root.技能函数._冷兵器技能释放条件;
}

// ============================================================================
// 冷兵器/空手技能冷却面板（原生 C# HUD）
//
//   数据：本段的 冷技能HUD快照 是唯一权威（未学会的技能不入表、暂停返回空表）。
//   渲染：PlayerHudService 的 coldSkills 组会读取本函数；空手模式由
//         单位函数_雾人_空手搓招指令.as 的 空手技能HUD快照 提供同形数据。
//
//   本段只做纯读投影：不写冷却、不扣 MP、不改状态。
// ============================================================================

/**
 * 技能当前该读哪个冷却通道。与 QuickSkillInputService.releaseBySkillName 的
 * 双通道裁决同口径：装在 1..12 号槽走 quick:<槽>（与数字键共用冷却），
 * 未装备走 skill:<名>。
 */
_root.技能函数.冷技能冷却键 = function(技能名:String):String {
	for (var i:Number = 1; i <= 12; i++) {
		if (String(_root["快捷技能栏" + i]) == 技能名) return "quick:" + i;
	}
	return "skill:" + 技能名;
};

_root.技能函数.冷技能已装入快捷栏 = function(技能名:String):Boolean {
	for (var i:Number = 1; i <= 12; i++) {
		if (String(_root["快捷技能栏" + i]) == 技能名) return true;
	}
	return false;
};

// 指令键 → 提示文本（C# 侧原样画在格子底部键位栏）
_root.技能函数.冷技能键位 = {
	上: "↑B", 下: "↓B", 前: "→B", 下前: "↓↘B", 上前: "↑↗B", shift前: "⇧→B"
};

// 复用缓冲：每帧不新建这几个数组
_root.技能函数.冷技能_HUD键 = [];
_root.技能函数.冷技能_HUD值 = [];
_root.技能函数.冷技能_HUD名 = [];
_root.技能函数.冷技能_HUD键位 = [];
_root.技能函数.冷技能_HUD等级 = [];

// 显示闸门：只有真正处在冷兵器战斗状态时才显示第二排额外技能栏。
_root.技能函数._冷技能面板可显示 = function(单位:Object):Boolean {
	if (单位 == null) return false;
	if (!org.flashNight.arki.unit.Action.Huofeng.HuofengRules.coldMode(单位)) return false;
	if (!org.flashNight.arki.unit.Action.Huofeng.HuofengRules.profileActive(单位) && 单位.刀 == null) return false;
	if (单位.倒地 == true) return false;
	return true;
};

/**
 * 主动技能的原生 HUD 投影（第二排额外技能栏）。返回可直接 JSON 化的行数组：
 *   [{name:"迅斩", icon:"迅斩", key:"↑B", level:5, ready:true, step:0, total:0, blocked:false}, ...]
 *
 * - 未学会的技能不入表，且已装备在 1..12 快捷技能栏的技能自动去重不重复显示（A1 合同）。
 * - step / total 是 ManualCooldownService 的步（≈33.33ms/步），与既有
 *   cooldowns 组同一口径，C# 复用 PlayerHudCooldownText 格式化并复用技能槽绘制。
 * - blocked = 已就绪但 MP 不够（C# 复用技能槽缺蓝封印效果）。
 * - 空手模式改走 空手技能HUD快照，复用同一 C# 渲染器与数据形状。
 */
_root.技能函数.冷技能HUD快照 = function(单位:Object):Array {
	if (单位 != null && 单位.攻击模式 == "空手" &&
		typeof _root.技能函数.空手技能HUD快照 == "function") {
		return _root.技能函数.空手技能HUD快照(单位);
	}
	var 表:Array = _root.技能函数.黑猫技能表;
	if (表 == null) return [];
	if (!_root.技能函数._冷技能面板可显示(单位)) return [];

	var 查等级:Function = _root.根据技能名查找主角技能等级;
	if (typeof 查等级 != "function") return [];

	var 键:Array = _root.技能函数.冷技能_HUD键;
	var 名表:Array = _root.技能函数.冷技能_HUD名;
	var 键位:Array = _root.技能函数.冷技能_HUD键位;
	var 等级表:Array = _root.技能函数.冷技能_HUD等级;
	键.length = 0; 名表.length = 0; 键位.length = 0; 等级表.length = 0;
	for (var i:Number = 0; i < 表.length; i++) {
		var 名:String = 表[i].技能;
		var 等级:Number = Number(查等级(名));
		if (!(等级 > 0)) continue;
		if (_root.技能函数.冷技能已装入快捷栏(名)) continue;
		名表.push(名);
		键位.push(String(_root.技能函数.冷技能键位[表[i].键]));
		等级表.push(Math.floor(等级));
		键.push(_root.技能函数.冷技能冷却键(名));
	}
	if (名表.length == 0) return [];

	var 值:Array = _root.技能函数.冷技能_HUD值;
	ManualCooldownService.writeHudSnapshot(键, 值);

	var mp:Number = (单位 == null) ? 0 : Number(单位.mp);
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

// 旧 AS2 自绘临时白框面板已迁移至 C# 原生 HUD 第二排技能栏，若存在旧实例则清理隐藏。
if (_root.冷技能面板驱动 != undefined) {
	delete _root.冷技能面板驱动.onEnterFrame;
	_root.冷技能面板驱动.removeMovieClip();
}
if (_root.冷技能冷却面板 != undefined) {
	_root.冷技能冷却面板._visible = false;
	_root.冷技能冷却面板.removeMovieClip();
}
