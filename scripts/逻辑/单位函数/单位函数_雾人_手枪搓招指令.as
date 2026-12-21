/**
 * 单位函数_雾人_手枪搓招指令.as
 *
 * 手枪搓招 · 三招指令（实装方式参照 单位函数_黑猫_技能搓招指令.as 的方向电平裁决，
 * 释放路由参照 单位函数_雾人_空手搓招指令.as 的搓招门槛口径）
 *
 * 指令表（8 向归一化，前 = 朝向）：
 *   后跳射击 Shift + ← + B   （Shift 修饰，向身后跳撤；判在 前冲 之前，见后键缓冲）
 *   多重打击 Shift + → + B   （2026-12-02 由「前冲射击」更名重做：Shift 修饰，原地释放——
 *                              位移取消、动画素材待更换；前方180度按血量降序索敌至多4名，
 *                              双枪轮流对锁定目标各射1轮，索敌/瞄准参照战术目镜）
 *   瞬踢追射 → + B           （向前瞬踢突进后追射；判在 前冲 之后 —— shift前 必须先吃掉，
 *                              否则 Shift+→+B 会被「前」抢走）
 *   后射     ← + B            （朝后方向键 + B，向后回射；2026-11-19 由 →B 改为 ←B，
 *                              朝向在释放前回正到按下后键那一刻的朝向，全程不转身）
 *   后撩上射 ↑ + B            （2026-11-24 实装：枪口撩向头顶，向正上方连续射击；
 *                              发数参照前冲射击的比例（同一间隔梯与封顶），不可自动换弹）
 *   换弹打击 B               （2026-11-24 实装：裸按 K，打击中向前开一枪；
 *                              射击比例参照回射（后射）的间隔梯与封顶，可自动换弹）
 *
 * ⚠ 换弹打击触发语义（2026-11-24 用户裁定）：学习该技能后，裸按 K 一律出换弹打击，
 *   不再落回普通站姿射击；因此它必须排在搓招表尾（指令优先级最低），
 *   让全部方向搓招先吃输入，落下的裸 K 才轮到它。
 *
 * ⚠ 「后」的判定：行走公共体会在按住反方向键的下一帧把 方向 翻过去，
 *   所以 Shift+← 按久了 ← 就变成「前」。这里用 _手枪后键采样 在按键沿那帧
 *   记录后键意图（窗口 手枪搓招后键窗口 帧），再让 B 去消费；
 *   换按另一个水平键或松开后重按会按新沿重新判定，避免误吃后跳。
 *
 * ⚠ 串招修复（2026-11-21）：
 *   1. 换向竞态 —— 跑动中按下的反方向键在朝向翻转前（约 2 帧）会被电平判成后键，
 *      换向跑接 Shift+B 会串出后跳/后射。移动沿（__手枪后键移动沿）头 2 帧不参与命中。
 *   2. 修饰域泄漏 —— 跑动 →+B 的 shift前 失败后顺位漏到「前」出瞬踢。
 *      前/后 单方向招在 Shift 按住时一律不判；后（后射）另排除移动沿
 *      （跑动 ←+B 是换向，不是回射）。
 *
 * ⚠ shift 修饰收紧（2026-11-28）：
 *   shift前/shift后 一律只认 Shift 电平（按住奔跑键），移除双击跑扩展 ——
 *   双击跑意图（doubleTapRunDirection）在跑动停住后仍存活，会把约 1 秒后的
 *   →+B 瞬踢追射抢判成前冲射击。松开 Shift 后前冲/后跳不再判定。
 *
 * ⚠ 回射重铸（2026-11-21）：
 *   后射：容器内伤害倍率 x2，保留自动换弹，无蓝耗无冷却
 *   （曾加 20 蓝 + 3 秒 CD，实测未生效，按用户决定移除）；
 *   其余三招无蓝耗无冷却，但容器已取消自动换弹（弹匣打空即停火，需玩家手动换弹）。
 *
 * ⚠ 2026-11-24 新增两招的换弹口径：
 *   后撩上射与后跳/前冲/瞬踢同口径：容器无自动换弹（弹匣打空即停火）；
 *   换弹打击与回射同口径：容器保留自动换弹。
 *
 * ⚠ 三招全部只走方向电平裁决，不吃 DFA 名字通道：
 *   手枪模式（攻击模式 == "手枪"/"手枪2"）下 推断动作模组 返回 undefined，
 *   帧计时器按 moduleId=1（lightWeapon）把输入喂给 Launcher DFA，其 →+B 命中的是
 *   冷兵器技能「瞬步斩」，名字对不上；且 Shift 组合事件在采样器里排在方向事件之后，
 *   TrieDFA 无「失败回根」，[SHIFT_FORWARD, B_PRESS] 这条边实际走不到
 *   （同 冷兵器主动技能搓招 ⓪ 段的分析）。⇒ 与拔刀术同款：电平裁决排在一切之前。
 *
 * 生效范围：
 *   - 入口挂在 持枪行走状态机 顶部（手枪站立/手枪行走/手枪跑 与 手枪2站立/手枪2行走/手枪2跑
 *     都绑定该状态机，即三招在这六个状态下的任意时刻都可释放）
 *   - 只对控制目标生效；未学习的招直接放行（B 落回原有的副武器射击/换弹等行为）
 *
 * 释放硬门槛（全部满足才出手，否则交回原状态机逻辑）：
 *   1. 已学习该搓招技能：被动技能[名].等级 >= 1 且「启用」为真（被动技能启用 裁判）
 *   2. 单持模式（2026-12-02 裁定）：攻击模式 == "手枪" 或 "手枪2" 才允许搓招；
 *      双持模式（攻击模式 == "双枪"）一律禁搓招。「手枪」/「手枪2」含双持切至单枪的
 *      情形（键3长按直选），此时仅持握的那把枪开火，运行时仍是单持。长枪/手雷/空手不参与
 *   3. 装备了手枪1或手枪2：手枪属性.power 或 手枪2属性.power 至少一个有效
 *
 * ⚠ 双持模式禁搓招（2026-12-02 用户裁定）：
 *   双持（攻击模式=="双枪"）下单位处于 双枪站立/双枪行走/双枪跑，绑的是
 *   双枪行走状态机（单位函数_lsy_主角行走状态机.as，不含 手枪搓招检查 入口）
 *   —— B 直接落 副手开始射击，搓招系统完全不介入，双持正常开火不受影响。
 *   防御纵深：即便某天 双枪状态改绑 持枪行走状态机，手枪搓招模式允许
 *   （经 手枪搓招单持允许 裁判）也会在吞键之前拦下，B 照常落双枪射击/换弹。
 *
 * 手枪2 容器选择（2026-11-27 键3切枪配套）：
 *   三个动画的手枪元件按手枪1装配（主角肢体素材/手枪 读 unit.手枪_装扮）。
 *   攻击模式 == "手枪2"（含只装备手枪2 与 双持切至手枪2 两种情形）时，改用
 *   「手枪搓招容器-<招式名>2」变体容器（其时间轴内的枪元件两两对调：
 *   手持位 = 手枪2 素材，腰挂位 = 手枪1 素材，手枪1 未装备时腰挂位自动隐藏）。
 *   射击数据两条枪路各自读 手枪属性 / 手枪2属性，但许可另受
 *   __手枪搓招启用枪1/2 旗标收口：单枪模式下未持握的那把枪不开火、不扣弹、不换弹。
 *
 * 释放路由（2026-11-18 消失卡住修复）：
 *   不在状态机 onEnterFrame 内同步 状态改变("技能") + attach——与空手攻击路由
 *   同构，改走 RoutingIntent.triggerStateTransitionJob：job 回调在
 *   StateTransition.apply 的 gotoAndStop("容器") 之后统一执行，attach 拿到的
 *   unit.container 才是容器帧占位；同帧旧 man 的卸载回调由 suppressOldManUnload
 *   压掉。attach 后不再 gotoAndPlay——容器首帧即招式段（与 技能容器-* 一致），
 *   末帧自带 _root.技能路由.动画完毕(this,_parent) 收尾。
 *
 * 返回码（沿用雾人约定）：
 *   0  = 未执行（条件不满足或没搓上，调用方继续原状态机逻辑）
 *   2  = 电平裁决执行
 */

// ============================================================================
// 指令表
//   顺序即判定优先级：Shift 修饰招必须排在单方向之前，
//   否则 shift前/shift后 会被「前」抢走。
// ============================================================================

_root.技能函数.手枪搓招表 = [
	{技能: "后跳射击", 键: "shift后"},
	{技能: "多重打击", 键: "shift前"},
	{技能: "后射",     键: "后"},
	{技能: "瞬踢追射", 键: "前"},
	{技能: "后撩上射", 键: "上"},
	// 裸按K（换弹打击）：无方向门槛，靠表尾顺序保证最低优先级 ——
	// 学习后裸按K一律出换弹打击，不再落回普通站姿射击（2026-11-24 用户裁定）。
	{技能: "换弹打击", 键: "无"}
];

// 后键意图窗口（帧）：30fps 下 12 帧 ≈ 400ms。
// 行走公共体会在按住反方向键的下一帧把 方向 翻过去（Shift+← 后 ← 变成「前」），
// 所以「后」必须在按键按下的那一帧（朝向尚未翻转时）记录下来，
// 再给 B 一个窗口去消费；否则后跳射击只能在「← 与 B 同帧」时搓出。
_root.技能函数.手枪搓招后键窗口 = 12;

// 回射（后射）2026-11-21 重铸备注：
//   曾加 20 蓝耗 + 3 秒冷却，实测未生效，已按用户决定移除 —— 回射当前无蓝耗无冷却。
//   其余三招（后跳/前冲/瞬踢追射）同样无蓝耗无冷却，但已取消自动换弹（弹匣打空即停火，需手动换弹）。

// ============================================================================
// 射击节奏：2026-11-26 起「完全照搬 技能容器-死亡绽放」的比率与实现方式。
// 间隔帧不再由本入口按 weapontype 查表注入，而是由各容器帧 1 脚本用绽放公式逐枪计算：
//   枪1：间隔帧 = floor((interval + 20) * 0.7 * 30 / 1000)，枪2：floor((interval + 10) * 0.8 * 30 / 1000)，下限 1。
//   间隔帧 ≤ 3 且弹种不含「横向」的枪转纵向联弹：霰弹值 ×ceil(5/帧)、弹种加「纵向联弹-」前缀、
//   间隔帧固定 5（与绽放容器一致）。
//   弹数记账（2026-11-27 三次裁定）：只有霰弹枪 1 扳机 = 1 发（联弹弹丸免费，原版口径）；
//   其余枪类（冲锋枪/手枪/特殊/发射器等）联弹多少发就扣多少发 —— 容器帧1算好「单发消耗」
//   （霰弹枪=1，其余=联弹后的霰弹值），本入口注入 __手枪搓招弹丸免费1/2 供容器读取。
//   弹夹容量保持真实弹数；不折算、卸载不乘回。任何跨释放的单位折算都会让 shot 单位翻转，
//   冲锋枪扣弹指数级膨胀且几乎不吐子弹，一律废弃。
// 发数只由「间隔帧 + 动画射击窗口 + 弹夹容量」收束，weapontype 封顶全部移除
// （特殊武器只射 1 发、压制机枪减半两条旧削弱一并撤销，按用户 2026-11-26 裁定）。
// 保留的封顶：
//   1) 后射 / 换弹打击（回射比例两招）走「最低档」——冲锋枪类 3 发、其余武器 1 发；
//   2) 手枪版发射器（2026-12-02 裁定）—— 只允许 瞬踢追射/后跳射击/后撩上射 三招，
//      且每招射击弹数锁定 1 发（白名单见 手枪搓招发射器允许）。
//
// 参数兼容两种来源：枪名 String（手枪配置写的就是名字）或 {name:...} 物品对象。
// ============================================================================
_root.技能函数.手枪搓招枪类型 = function(枪:Object):String {
	var 枪名:String = "";
	if (枪 != undefined && 枪 != null) {
		if (typeof 枪 == "string") 枪名 = String(枪);
		else if (枪.name != undefined) 枪名 = String(枪.name);
	}
	if (枪名 == "" || 枪名 == "undefined") return "";
	var 条目:Object = _root.getItemData(枪名);
	if (条目 != undefined && 条目.weapontype != undefined) return String(条目.weapontype);
	return "";
};

// 弹丸免费判定（2026-11-27 裁定）：只有霰弹枪 1 发子弹打出一串纵向联弹，
// 其余枪类每颗弹丸都要扣弹。容器帧1据此算「单发消耗」。
_root.技能函数.手枪搓招弹丸免费 = function(枪:Object):Boolean {
	return _root.技能函数.手枪搓招枪类型(枪) == "霰弹枪";
};

// 手枪版发射器搓招白名单（2026-12-02 裁定）：发射器笨重，只允许
// 瞬踢追射 / 后跳射击 / 后撩上射 三招；每招射击弹数锁定 1 发（见 手枪搓招发数上限）。
// 其余招式（含裸按 K 的换弹打击）不接、不吞键，交回普通站姿射击/换弹。
_root.技能函数.手枪搓招发射器允许 = function(技能名:String):Boolean {
	return 技能名 == "瞬踢追射" || 技能名 == "后跳射击" || 技能名 == "后撩上射";
};

_root.技能函数.手枪搓招发数上限 = function(枪:Object, 是否后射:Boolean, 技能名:String):Number {
	// 2026-11-26：射速/联弹/发数已完全交给容器的绽放公式与动画窗口，本函数只负责封顶。
	var 类型:String = _root.技能函数.手枪搓招枪类型(枪);
	// 手枪版发射器（2026-12-02 裁定）：弹数锁定 1 发 —— 发射器 capacity=1 / split=1，
	// 多轮射击没有意义，只会把换弹动作拖进动画窗口里。
	if (类型 == "发射器") return 1;
	// 「后射 / 换弹打击 两招放最低档」这一条：冲锋枪类 3 发，其余武器 1 发。
	// 其余招式一律返回 0（不封顶），发数由「间隔帧 + 窗口 + 弹夹」自然收束。
	if (是否后射 != true) return 0;
	var 冲锋枪:Boolean = (类型 == "冲锋枪" || 类型 == "突击步枪"
		|| 类型 == "压制冲锋枪" || 类型 == "压制机枪");
	return 冲锋枪 ? 3 : 1;
};

/** 冷初始化先辨认原弹种的射线配置，整次发射保持原生射线。 */
_root.技能函数.技能枪弹是射线 = function(弹种:String):Boolean {
	return BulletTypeUtil.isRay(弹种);
};

/** 窗口开始时绑定实际槽和决定弹药预算的配置。枪械模式可能原地改写属性。 */
_root.技能函数.预备技能枪槽 = function(自机:MovieClip, 枪槽:String):Object {
	var 武器:Object = 自机[枪槽];
	var 属性:Object = 自机[枪槽 + "属性"];
	var 容量:Number = WeaponAmmoRuntime.capacity(自机, 枪槽);
	if (武器.value == null || 属性 == null || !(容量 > 0)) return null;
	WeaponAmmoRuntime.ensure(自机, 枪槽);
	return {武器:武器, 弹药:武器.value, 属性:属性, 容量:容量, 弹种:属性.bullet,
		霰弹值:属性.split, 间隔:属性.interval, 弹匣:属性.clipname, 装填方式:属性.reloadType};
};

_root.技能函数.技能枪槽余弹 = function(自机:MovieClip, 枪槽:String, 本次枪槽:Object):Number {
	if (本次枪槽 == null || 自机[枪槽] !== 本次枪槽.武器 || 本次枪槽.武器.value !== 本次枪槽.弹药) return NaN;
	var 属性:Object = 自机[枪槽 + "属性"];
	if (属性 !== 本次枪槽.属性 || WeaponAmmoRuntime.capacity(自机, 枪槽) != 本次枪槽.容量
		|| 属性.bullet !== 本次枪槽.弹种 || 属性.split !== 本次枪槽.霰弹值 || 属性.interval !== 本次枪槽.间隔
		|| 属性.clipname !== 本次枪槽.弹匣 || 属性.reloadType !== 本次枪槽.装填方式) return NaN;
	return 本次枪槽.容量 - Number(本次枪槽.弹药.shot);
};

/** AVM1 的 >= 可把 NaN 当成通过，比较前必须明确排除失效的枪槽。 */
_root.技能函数.技能枪槽弹药足够 = function(自机:MovieClip, 枪槽:String, 本次枪槽:Object, 消耗:Number):Boolean {
	var 余弹:Number = _root.技能函数.技能枪槽余弹(自机, 枪槽, 本次枪槽);
	return 消耗 > 0 && !isNaN(余弹) && 余弹 >= 消耗;
};

_root.技能函数.装填技能枪槽 = function(自机:MovieClip, 枪槽:String, 本次枪槽:Object, 消耗:Number):Boolean {
	if (_root.暂停 || 自机.hp <= 0 || isNaN(_root.技能函数.技能枪槽余弹(自机, 枪槽, 本次枪槽))) return false;
	if (自机._name == _root.控制目标) {
		if (!SkillReloadCore.reloadWeapon(本次枪槽.武器, 本次枪槽.属性, 自机)) return false;
	} else {
		WeaponAmmoRuntime.supplyValue(本次枪槽.弹药);
	}
	return _root.技能函数.技能枪槽弹药足够(自机, 枪槽, 本次枪槽, 消耗);
};

/** 当前控制仍在游戏世界中并属于本轮的动作容器。暂停期连开火计时也保留。 */
_root.技能函数.手枪搓招控制有效 = function(控制:MovieClip):Boolean {
	if (_root.暂停) return false;
	var 动作:MovieClip = 控制._parent;
	var 自机:MovieClip = 动作._parent;
	var 世界:MovieClip = _root.gameworld;
	return 动作 != undefined && 自机 != undefined && 世界 != undefined
		&& 控制 === 动作.攻击代码 && 动作 === 自机.man && 自机._parent === 世界
		&& 世界[自机._name] === 自机 && 自机.hp > 0;
};

/** 只在本轮到期时取当前点并计算一次坐标，然后才允许隐式装填。 */
_root.技能函数.准备搓招枪弹 = function(控制:MovieClip, 点:MovieClip, 枪槽:String,
	本次枪槽:Object, 消耗:Number):Object {
	var 动作:MovieClip = 控制._parent;
	var 自机:MovieClip = 动作._parent;
	if (点 == undefined || 点._parent !== 动作) return null;
	var 子弹属性:Object = _root.子弹属性初始化(点);
	if (子弹属性 == null || 子弹属性.发射者 !== 自机._name
		|| !isFinite(子弹属性.shootX) || !isFinite(子弹属性.shootY) || !isFinite(子弹属性.shootZ)) return null;
	if (!_root.技能函数.技能枪槽弹药足够(自机, 枪槽, 本次枪槽, 消耗)) {
		var 原动作帧:Number = 动作._currentframe;
		var 点身份:Object = {};
		点.__搓招装填点身份 = 点身份;
		var 副槽:Boolean = 枪槽 == "手枪2";
		if (副槽) 动作.手枪2换弹();
		else 动作.手枪换弹();
		// 同一路径可复用 MovieClip 引用；只让装填前的点实例消费本轮坐标。
		var 原点仍有效:Boolean = 点.__搓招装填点身份 === 点身份;
		if (原点仍有效) delete 点.__搓招装填点身份;
		if (!原点仍有效 || !_root.技能函数.手枪搓招控制有效(控制) || 动作._currentframe != 原动作帧
			|| (副槽 ? 动作.手枪2本次枪槽 : 动作.手枪本次枪槽) !== 本次枪槽
			|| 点._parent !== 动作
			|| !_root.技能函数.技能枪槽弹药足够(自机, 枪槽, 本次枪槽, 消耗)) return null;
	}
	return 子弹属性;
};

/** 发射器拒绝或未创建弹体时不扣弹。成功后同帧逐发结算，再由容器处理自动装填。 */
_root.技能函数.发射技能枪弹 = function(子弹属性:Object, 自机:MovieClip, 枪槽:String, 本次枪槽:Object, 消耗:Number):Boolean {
	if (_root.暂停 || 自机.hp <= 0 || !isFinite(子弹属性.子弹威力)
		|| !isFinite(子弹属性.shootX) || !isFinite(子弹属性.shootY) || !isFinite(子弹属性.shootZ)
		|| !(消耗 > 0) || !isFinite(消耗) || 消耗 != Math.floor(消耗)) return false;
	if (!_root.技能函数.技能枪槽弹药足够(自机, 枪槽, 本次枪槽, 消耗)) return false;
	WeaponAmmoRuntime.ensure(自机, 枪槽);
	if (!_root.技能函数.技能枪槽弹药足够(自机, 枪槽, 本次枪槽, 消耗)) return false;
	if (!_root.子弹区域shoot传递(子弹属性)) return false;
	for (var i:Number = 0; i < 消耗; i++) {
		WeaponAmmoRuntime.consume(自机, 枪槽);
	}
	return true;
};

/** HUD 沿用实际武器的原生纵向显示，技能人工合批不改变余弹。 */
_root.技能函数.技能枪槽显示余弹 = function(自机:MovieClip, 枪槽:String, 本次枪槽:Object):Number {
	var 余弹:Number = _root.技能函数.技能枪槽余弹(自机, 枪槽, 本次枪槽);
	return 余弹 * (BulletTypeUtil.isVertical(本次枪槽.弹种) ? 本次枪槽.霰弹值 : 1);
};

/** 搓招、追猎与绽放的枪械开火点共用实际槽的投影。 */
_root.技能函数.投影技能枪槽 = function(子弹属性:Object, 自机:MovieClip, 枪槽:String):Void {
	var 武器属性:Object = 自机[枪槽 + "属性"];
	if (武器属性 != null) {
		ShootInitCore.projectWeaponTraits(子弹属性, 自机, 枪槽, 武器属性, undefined, true);
	}
};

// ============================================================================
// 索敌与瞄准（2026-12-02 多重打击 / 回射索敌配套）
//   敌人遍历参照 按距离索敌 的缓存口径（_root.帧计时器.获取敌人缓存），
//   弧线过滤与排序由本入口完成；瞄准点 Y 修正参照 自瞄准星 公式
//   （中心高度×(身高/175)，倒地 35，浮空再减 浮空高度×比例）。
// ============================================================================

/**
 * 范围索敌：取自机 弧线方向 侧的敌人，按血量从高到低排序，取前 数量 名。
 * @param 弧线   "前"=面朝半场（默认朝向右为准），"后"=背向半场，
 *               "上"=玩家上方区域（2026-12-04 二次裁定）：敌人胸口参考点
 *               （含浮空）在自机胸口上方（dy<0）即视为「上方」，同时其深度锚点
 *               （Z轴坐标）须落在自机 ±索敌距离 的 Z 轴范围内（玩家上方 Z 轴范围）。
 *               浮空/跳跃敌人按浮空后的胸口点判定，自然纳入；更近深度（屏幕更靠下）
 *               的敌人 dy>0 天然排除 —— 向上的子弹够不到，锁定无意义。
 *               ⚠ 旧 90 度锥（|dx|≤|dy|）同帧实测不生效：同深度站立敌人 dy≈0
 *               全数被锥排除，仅极远/大幅浮空目标可入选 —— 已废弃。
 * @param 距离   索敌半径：前/后为 x/z 平面距离（与 按距离索敌 同口径）；
 *               上为屏幕平面距离（自机胸口到目标胸口），缺省 800
 * @return Array 按血量降序的 {敌人, 血量, 距离}；空场返回 []
 */
_root.技能函数.手枪搓招范围索敌 = function(自机:MovieClip, 数量:Number, 弧线:String, 距离:Number, 记录代次:Boolean):Array {
	var 结果:Array = [];
	if (自机 == undefined || 自机 == null) return 结果;
	var 索敌距离:Number = (距离 != undefined && 距离 != null && !isNaN(Number(距离))) ? Number(距离) : 800;
	if (索敌距离 < 0) return 结果;
	var 半径平方:Number = 索敌距离 * 索敌距离;
	// 极靠近边界时沿用 sqrt 的旧舍入结果，半径相等仍入选。
	var 边界余量:Number = isFinite(半径平方) ? 半径平方 * 1e-15 : 0;
	var 内边界平方:Number = 半径平方 - 边界余量;
	var 外边界平方:Number = 半径平方 + 边界余量;
	var 向上:Boolean = 弧线 == "上";
	var 按屏幕:Boolean = 向上 || 弧线 == "下";
	var 向后:Boolean = 弧线 == "后";
	var 面右:Boolean = 自机.方向 != "左";
	var 自机X:Number = Number(自机._x);
	var 自机Z:Number = Number(自机.Z轴坐标);
	if (弧线 != "下" && !isFinite(自机Z)) return 结果;
	var 自机胸口Y:Number;
	if (按屏幕) {
		var 自机高度比例:Number = Number(自机.身高) / 175;
		if (!isFinite(自机高度比例) || 自机高度比例 <= 0) 自机高度比例 = 1;
		自机胸口Y = Number(自机._y) - (自机.中心高度 ? Number(自机.中心高度) * 自机高度比例 : 75);
	}

	// 保留前 K 个合格位置，再从余项保留血量最高的 K 个（同血先到者优先留在候选中）。
	// 旧选择排序的前 K 步只会换出这段前缀；后段第 K+1 名之前始终还有未选中的更优项。
	// 保留相对位置后再执行原来的 K 步交换，连同同血时的入选和顺序都保持一致。
	var 有界:Boolean = 数量 > 0 && isFinite(数量) && 数量 == Math.floor(数量);
	var 保留上限:Number = 数量 * 2;
	var 后段最弱:Number = -1;
	var 敌人列表:Array = _root.帧计时器.获取敌人缓存(自机, 30);
	for (var i:Number = 0; i < 敌人列表.length; i++) {
		var 敌人:MovieClip = 敌人列表[i];
		if (敌人 == undefined || 敌人 == null) continue;
		var 血量:Number = Number(敌人.hp);
		if (!(血量 > 0)) continue;
		var dx:Number = Number(敌人._x) - 自机X;
		var 另一轴差:Number;
		if (按屏幕) {
			// 与锁定瞄准一致：胸口高度随身高和浮空变化，倒地默认高度 35。
			var 敌人高度比例:Number = Number(敌人.身高) / 175;
			if (!isFinite(敌人高度比例) || 敌人高度比例 <= 0) 敌人高度比例 = 1;
			var 敌人默认高度:Number = 敌人.中心高度 ? Number(敌人.中心高度) * 敌人高度比例
				: (敌人.状态 == "倒地" ? 35 : 75);
			if (敌人.浮空高度) 敌人默认高度 += Number(敌人.浮空高度) * 敌人高度比例;
			另一轴差 = Number(敌人._y) - 敌人默认高度 - 自机胸口Y;
			if (向上 ? 另一轴差 >= 0 : 另一轴差 < 0) continue;
			if (向上) {
				var 敌人Z:Number = Number(敌人.Z轴坐标);
				if (!isFinite(敌人Z) || Math.abs(敌人Z - 自机Z) > 索敌距离) continue;
			}
		} else {
			// 前/后半场共用 dx==0 的边界。
			if ((面右 != 向后) ? dx < 0 : dx > 0) continue;
			另一轴差 = Number(敌人.Z轴坐标) - 自机Z;
		}
		var 距离平方:Number = dx * dx + 另一轴差 * 另一轴差;
		if (!isFinite(距离平方) || 距离平方 > 外边界平方) continue;
		if (距离平方 >= 内边界平方 && Math.sqrt(距离平方) > 索敌距离) continue;

		var 记录:Object;
		if (有界 && 结果.length == 保留上限) {
			var 末位:Number = 保留上限 - 1;
			if (后段最弱 < 0) {
				// 相同血量淘汰后到者；普通落选沿用上次查得的最弱项。
				后段最弱 = 末位;
				for (var j:Number = 末位 - 1; j >= 数量; j--) {
					if (结果[j].血量 < 结果[后段最弱].血量) 后段最弱 = j;
				}
			}
			if (血量 <= 结果[后段最弱].血量) continue;
			记录 = 结果[后段最弱];
			for (var k:Number = 后段最弱; k < 末位; k++) 结果[k] = 结果[k + 1];
			结果[末位] = 记录;
			后段最弱 = -1;
		} else {
			记录 = {};
			结果.push(记录);
		}
		记录.敌人 = 敌人;
		记录.血量 = 血量;
		记录.距离 = 距离平方;
	}

	var n:Number = 结果.length;
	var 轮数:Number = 有界 ? Math.min(数量, n - 1) : n - 1;
	for (var a:Number = 0; a < 轮数; a++) {
		var 最大索引:Number = a;
		for (var b:Number = a + 1; b < n; b++) {
			if (结果[b].血量 > 结果[最大索引].血量) 最大索引 = b;
		}
		if (最大索引 != a) {
			var 临时:Object = 结果[a];
			结果[a] = 结果[最大索引];
			结果[最大索引] = 临时;
		}
	}
	if (数量 > 0 && 结果.length > 数量) 结果.length = 数量;
	for (i = 0; i < 结果.length; i++) {
		结果[i].距离 = Math.sqrt(结果[i].距离);
		// 多重打击只标记已入选的至多四个单位。AVM1 同名重建可重定向 MovieClip。
		if (记录代次) 结果[i].锁定代次 = 结果[i].敌人.dispatcher;
	}
	return 结果;
};

// ============================================================================
// 索敌准星特效（2026-12-04 后撩上射配套）
//   容器索敌后每帧调用 同步：给每个存活锁定目标挂一枚动态绘制的锁定准星
//   （压在目标瞄准点/胸口上，随目标移动并缓慢旋转）；目标死亡时同步自动摘除，
//   容器卸载（任意结束路径）时由 销毁 统一回收 —— 不留游离元件。
//   纯 drawing API 动态绘制，不依赖库元件；准星建在 _root.gameworld 世界
//   坐标层（与单位 _x/_y 同坐标系），按实例存挂在宿主（攻击代码元件）上，
//   同一宿主多次调用幂等，不同容器互不干扰。
// ============================================================================

/** 绘制一枚锁定准星：四角括号 + 中心十字（红色，外径 32px），供 同步 复用 */
_root.技能函数._手枪搓招准星绘制 = function(准星:MovieClip):Void {
	if (准星 == undefined || 准星 == null) return;
	var r:Number = 16;   // 括号外半径
	var l:Number = 7;    // 括号臂长
	准星.lineStyle(2, 0xFF4433, 90);
	// 四角括号
	准星.moveTo(-r, -r + l); 准星.lineTo(-r, -r); 准星.lineTo(-r + l, -r);
	准星.moveTo(r - l, -r);  准星.lineTo(r, -r);  准星.lineTo(r, -r + l);
	准星.moveTo(r, r - l);   准星.lineTo(r, r);   准星.lineTo(r - l, r);
	准星.moveTo(-r + l, r);  准星.lineTo(-r, r);  准星.lineTo(-r, r - l);
	// 中心十字
	准星.moveTo(-5, 0); 准星.lineTo(5, 0);
	准星.moveTo(0, -5); 准星.lineTo(0, 5);
};

/**
 * 索敌准星同步（每帧调用）：
 *   · 新目标 → 建准星；死亡/离列目标 → 摘准星；存量目标 → 复用并跟随。
 *   · 准星位置 = 目标瞄准点（胸口：中心高度×身高系数 + 浮空高度×身高系数），
 *     与 锁定瞄准/范围索敌 的参考点同口径；每帧缓慢自转增强锁定感。
 * @param 宿主     攻击代码元件（准星列表挂它身上，卸载时随 销毁 回收）
 * @param 目标列表 手枪搓招范围索敌 的返回值（{敌人,...} 数组，可为空）
 */
_root.技能函数.手枪搓招索敌准星同步 = function(宿主:MovieClip, 目标列表:Array):Void {
	if (宿主 == undefined || 宿主 == null) return;
	var 世界:MovieClip = _root.gameworld;
	if (世界 == undefined || 世界 == null) return;
	var 旧列表:Array = 宿主.__搓招准星列表;
	if (旧列表 == undefined || 旧列表 == null) 旧列表 = [];
	var 未复用:Array = 旧列表.slice();
	var 新列表:Array = [];
	for (var i:Number = 0; i < 目标列表.length; i++) {
		var 条目:Object = 目标列表[i];
		var 敌人:MovieClip = (条目 != undefined && 条目 != null) ? 条目.敌人 : undefined;
		if (敌人 == undefined || 敌人 == null || !(敌人.hp > 0)) continue;
		// 按目标引用复用旧准星
		var 准星:MovieClip = null;
		for (var j:Number = 0; j < 未复用.length; j++) {
			if (未复用[j] != undefined && 未复用[j].目标 === 敌人) {
				准星 = 未复用[j].准星;
				未复用.splice(j, 1);
				break;
			}
		}
		if (准星 == null) {
			var 深度:Number = 世界.getNextHighestDepth();
			准星 = 世界.createEmptyMovieClip("__搓招准星" + 深度, 深度);
			_root.技能函数._手枪搓招准星绘制(准星);
		}
		新列表.push({目标:敌人, 准星:准星});
	}
	// 未被本帧目标集复用的旧准星（目标死亡/换目标）一律摘除
	for (var k:Number = 0; k < 未复用.length; k++) {
		if (未复用[k] != undefined && 未复用[k].准星 != undefined) {
			未复用[k].准星.removeMovieClip();
		}
	}
	// 跟随 + 自转
	for (var m:Number = 0; m < 新列表.length; m++) {
		var 项:Object = 新列表[m];
		var 比例:Number = Number(项.目标.身高) / 175;
		if (!isFinite(比例) || 比例 <= 0) 比例 = 1;
		var 默认高度:Number = 项.目标.中心高度 ? Number(项.目标.中心高度) * 比例 : 75;
		var 浮空:Number = 项.目标.浮空高度 ? Number(项.目标.浮空高度) * 比例 : 0;
		项.准星._x = Number(项.目标._x);
		项.准星._y = Number(项.目标._y) - 默认高度 - 浮空;
		项.准星._rotation = (项.准星._rotation + 3) % 360;
	}
	宿主.__搓招准星列表 = 新列表;
};

/** 索敌准星销毁：摘掉该宿主名下全部准星（容器卸载路径统一调用） */
_root.技能函数.手枪搓招索敌准星销毁 = function(宿主:MovieClip):Void {
	if (宿主 == undefined || 宿主 == null) return;
	var 列表:Array = 宿主.__搓招准星列表;
	if (列表 != undefined && 列表 != null) {
		for (var i:Number = 0; i < 列表.length; i++) {
			if (列表[i] != undefined && 列表[i].准星 != undefined) {
				列表[i].准星.removeMovieClip();
			}
		}
	}
	delete 宿主.__搓招准星列表;
};

/**
 * 瞄准角（世界角度，度）：从射击点指向目标瞄准点的 atan2 角。
 * 调用方写入 子弹属性.fixedRotation（ShootingAngleCalculator 显式世界角通道，
 * 脱离发射者朝向——多重打击/回射索敌专用）；无法计算时返回 NaN（保持原弹道）。
 */
_root.技能函数.手枪搓招瞄准角 = function(射击点:MovieClip, 目标:MovieClip):Number {
	if (射击点 == undefined || 射击点 == null || 目标 == undefined || 目标 == null) return NaN;
	var 点:Object = {x:射击点._x, y:射击点._y};
	射击点._parent.localToGlobal(点);
	_root.gameworld.globalToLocal(点);
	var 高度比例:Number = Number(目标.身高) / 175;
	if (!isFinite(高度比例) || 高度比例 <= 0) 高度比例 = 1;
	var 默认高度:Number = 目标.中心高度 ? Number(目标.中心高度) * 高度比例
		: (目标.状态 == "倒地" ? 35 : 75);
	var 瞄准Y:Number = Number(目标._y) - 默认高度;
	if (目标.浮空高度) 瞄准Y -= Number(目标.浮空高度) * 高度比例;
	var dx:Number = Number(目标._x) - Number(点.x);
	var dy:Number = 瞄准Y - Number(点.y);
	return Math.atan2(dy, dx) * 180 / Math.PI;
};

/**
 * 锁定瞄准的完整参数包（2026-12-03 修复：锁定射击 Z 轴深度不跟随目标；
 * 2026-12-04 修复：Z 深度过冲吞子弹 + 霰弹枪保持散射）。
 *
 * 背景：命中判定在 BulletQueueProcessor 先做 Z 门控——
 *   zOffset = 子弹.Z轴坐标 - 目标.Z轴坐标；|zOffset| >= Z轴攻击范围 → continue（不判碰撞）。
 * 子弹出生 Z = shootZ = 发射者.Z轴坐标（BulletInitializer）。旧实现只设 fixedRotation，
 * 走 LinearBulletMovement.updateWithDefaultMovement（xmov/ymov），Z 冻结在发射者 Y——
 * 锁定不同深度的敌人时必被 Z 门控过滤，表现为「准星贴住目标却打不中」。
 *
 * 修复（2026-12-03）：写入 速度X/速度Y/ZY比例，运动走 updateWithFullMovement。
 *
 * 吞子弹修复（2026-12-04）：旧 ZY比例 = 目标瞄准点Z / 目标瞄准点Y 是纯比例式（锚在
 * 目标端、过原点），而子弹出生在枪口（_y = shootY ≠ 0）——出生帧 Z 跳到
 * shootY × 比例 ≠ shootZ，深度向镜头侧过冲几十到上百像素；NormalBulletLifecycle
 * 的地图碰撞按 (x, Z) 在碰撞层 hitTest，过冲深度扫进障碍足迹（如身后的墙）就被
 * 判「撞墙」销毁 —— 表现为锁定子弹偶尔像打到墙壁一样消失（位置/地图相关，故「偶尔」）。
 * 现改为仿射映射 Z = _y × ZY比例 + Z偏移（LinearBulletMovement 2026-12-04 新增 Z偏移）：
 *   ZY比例 = (目标Z − shootZ) / (瞄准Y − shootY)，Z偏移 = shootZ − ZY比例 × shootY，
 * 即 Z(shootY) = shootZ、Z(瞄准Y) = 目标Z —— 出生帧深度无缝衔接、飞行中深度在
 * [shootZ, 目标Z] 间线性推进，收敛点不变、过冲消失。
 * shootZ 取 射击点._parent._parent.Z轴坐标（与 子弹属性初始化 的 发射者 同一节点口径）。
 *
 * 霰弹枪散射豁免（2026-12-04 二次裁定）：霰弹枪搓招保持散射但方向仍锁定目标。
 * 聚团的真实原因是锁定时容器清了 子弹散射度（联弹偏移全为 0 → 全部弹丸直线聚团）；
 * 联弹扇面以基础弹速度方向为扇心（atan2(ymov,xmov)），散射偏移独立叠加 —— 所以
 * 枪为霰弹枪时本函数照常算锁定弹道，只在返回包里带 保散射:true，容器据此
 * 不清散射度：弹丸扇面中心指向目标、扇面保持原有散射宽度（索敌恢复生效）。
 *
 * @param 射击点   绑定攻击点（与 子弹属性初始化 的 shootX/shootY 同坐标口径）
 * @param 目标     本帧锁定的敌人
 * @param 子弹速度 速率（正；函数自行取符号，后射容器传的是负值也可）
 * @param 枪       当前开火的枪（可选；霰弹枪时返回包带 保散射:true）
 * @param 多重枪弹 仅多重打击传入已准备的本发属性，复用真实枪口并按已选目标取框
 * @return Object {角度, 速度X, 速度Y, ZY比例, Z偏移, 保散射}；无法计算时返回 null（调用方保留原弹道）
 */
_root.技能函数.手枪搓招锁定瞄准 = function(射击点:MovieClip, 目标:MovieClip, 子弹速度:Number, 枪:Object, 多重枪弹:Object):Object {
	// 霰弹枪判定：弹丸免费（1 扳机 1 串联弹）即霰弹枪 —— 只保散射，方向照常锁定
	var 保散射:Boolean = (_root.技能函数.手枪搓招弹丸免费(枪) === true);
	if (射击点 == undefined || 射击点 == null || 目标 == undefined || 目标 == null) return null;
	var 点:Object;
	var shootZ:Number;
	if (多重枪弹 != null) {
		点 = {x:多重枪弹.shootX, y:多重枪弹.shootY};
		shootZ = Number(多重枪弹.shootZ);
	} else {
		点 = {x:射击点._x, y:射击点._y};
		射击点._parent.localToGlobal(点);
		_root.gameworld.globalToLocal(点);
		var 发射者 = 射击点._parent._parent;
		shootZ = 发射者 == null ? NaN : Number(发射者.Z轴坐标);
	}
	var 高度比例:Number = Number(目标.身高) / 175;
	if (!isFinite(高度比例) || 高度比例 <= 0) 高度比例 = 1;
	var 默认高度:Number = 目标.中心高度 ? Number(目标.中心高度) * 高度比例
		: (目标.状态 == "倒地" ? 35 : 75);
	var 瞄准Y:Number = Number(目标._y) - 默认高度;
	if (目标.浮空高度) 瞄准Y -= Number(目标.浮空高度) * 高度比例;
	var dx:Number = Number(目标._x) - Number(点.x);
	var dy:Number = 瞄准Y - Number(点.y);
	if (多重枪弹 != null) {
		// 只在本枪槽有有效发射尝试时取一次框。结果包不放回共享弹药模板。
		点.worldX = Number(目标._x);
		点.worldY = 瞄准Y;
		点.worldZ = Number(目标.Z轴坐标);
		if (org.flashNight.arki.unit.Action.Shoot.AimPointResolver.constrain(目标, 点) && 点.adjusted) {
			var 新X:Number = 点.worldX - 点.x;
			var 新Y:Number = 点.worldY - 点.y;
			// 保留原射线能跨 Z 的解。不让纠偏新引入平射冻结、翻折或同点。
			if ((新X != 0 || 新Y != 0) && !(dx != 0 && dx * 新X <= 0)
					&& !(Math.abs(新Y) < 1 && Math.abs(dy) >= 1
						&& Math.abs(点.worldZ - shootZ) >= (多重枪弹.Z轴攻击范围 || 50))) {
				dx = 新X; dy = 新Y; 瞄准Y = 点.worldY;
			}
		}
		点.锁定代次 = 目标.dispatcher;
		点.目标名 = 目标._name;
		点.偏X = 点.x + dx - 目标._x;
		点.偏Y = 瞄准Y - 目标._y;
		点.姿态 = 目标.状态;
		点.浮空 = 目标.浮空高度;
		点.横比 = 目标._xscale;
		点.纵比 = 目标._yscale;
	}
	if (!isFinite(dx) || !isFinite(dy) || (dx == 0 && dy == 0)) return null;
	var 角度弧度:Number = Math.atan2(dy, dx);
	var 速率:Number = Math.abs(Number(子弹速度));
	if (!isFinite(速率) || 速率 <= 0) 速率 = 10;
	// 仿射 Z 映射（2026-12-04 吞子弹修复）：锚定出生点 shootZ = 发射者.Z轴坐标
	var ZY比例:Number;
	var Z偏移:Number;
	if (isFinite(shootZ) && isFinite(瞄准Y) && Math.abs(dy) >= 1) {
		// Z(shootY)=shootZ、Z(瞄准Y)=目标Z；dy = 瞄准Y − shootY（射击点世界Y即子弹出生 _y）
		ZY比例 = (Number(目标.Z轴坐标) - shootZ) / dy;
		Z偏移 = shootZ - ZY比例 * Number(点.y);
		if (!isFinite(ZY比例) || !isFinite(Z偏移)) { ZY比例 = 0; Z偏移 = shootZ; }
	} else {
		// 退化（发射者深度缺失 / Y 向几乎不前进）：Z 冻结在发射者深度（等价无 Z 跟随），
		// 避免旧纯比例式在此类情形下把 Z 抛到障碍/碰撞层外。
		ZY比例 = 0;
		Z偏移 = isFinite(shootZ) ? shootZ : 0;
	}
	var 结果:Object = 多重枪弹 != null ? 点 : {};
	结果.角度 = 角度弧度 * 180 / Math.PI;
	结果.速度X = Math.cos(角度弧度) * 速率;
	结果.速度Y = Math.sin(角度弧度) * 速率;
	结果.ZY比例 = ZY比例;
	结果.Z偏移 = Z偏移;
	结果.保散射 = 保散射;
	return 结果;
};

/** 仅承接成功出弹后的显示偏移。跟随不读框，不给下一枪提供瞄点。 */
_root.技能函数.跟随多重打击准星 = function(准星:MovieClip, 目标:MovieClip, 点:Object):Boolean {
	if (目标 == null || !(目标.hp > 0) || 目标._name != 点.目标名 || 目标.dispatcher !== 点.锁定代次
			|| 目标.状态 != 点.姿态 || 目标.浮空高度 != 点.浮空
			|| 目标._xscale != 点.横比 || 目标._yscale != 点.纵比) {
		准星.__multiShotAim = null;
		return false;
	}
	准星._x = 目标._x + 点.偏X;
	准星._y = 目标._y + 点.偏Y;
	return true;
};

// ============================================================================
// 方向判定
// ============================================================================

/**
 * 是否按住朝向后方（黑猫表的 _方向命中 没有 shift后，这里补齐自己的一套）。
 */
_root.技能函数._手枪按后 = function(自机:MovieClip):Boolean {
	if (自机.方向 == "右") return 自机.左行 ? true : false;
	return 自机.右行 ? true : false;
};

/**
 * 后键意图是否仍在窗口内。
 * 电平为真（朝向未翻转 / 移动射击锁定朝向）直接算命中；
 * 电平为假但最近 后键窗口 帧内按下过反方向键，也算命中（覆盖「先按方向、后按 B」）。
 *
 * 换向竞态冷却（2026-11-21 串招修复）：行走公共体在按下反方向键的下一帧才翻转朝向，
 * 朝左跑按 → 的瞬间（朝向还是左）→ 会被电平判成「后键」。移动中记下的沿
 * （__手枪后键移动沿）在头 2 帧内不参与命中 —— 翻转完成后 电平/shift前 语义自动归位。
 */
_root.技能函数._手枪后键有效 = function(自机:MovieClip):Boolean {
	var 按下帧:Number = 自机.__手枪后键帧;
	var 当前帧:Number = _root.帧计时器.当前帧数;
	var 电平命中:Boolean = _root.技能函数._手枪按后(自机);
	var 窗口命中:Boolean = false;
	if (按下帧 != undefined) {
		var 间隔:Number = 当前帧 - 按下帧;
		窗口命中 = (间隔 >= 0 && 间隔 <= _root.技能函数.手枪搓招后键窗口);
	}
	if (!电平命中 && !窗口命中) return false;
	// 移动沿冷却：跑动/行走中记下的后键沿，头 2 帧不算（等行走翻转完成）
	if (自机.__手枪后键移动沿 == true && 按下帧 != undefined
		&& (当前帧 - 按下帧) < 2) return false;
	return true;
};

/**
 * 每帧采样水平方向键，在「新按下」的那一帧记录后键意图。
 *
 * 行走公共体在按住反方向键的下一帧就把 方向 翻过去（Shift+← 之后 ← 变成「前」），
 * 所以后键电平只在按下那一帧可信。这里按「物理按键沿」记：
 *   · 按下或换到另一个水平键 → 用当前朝向判一次后键，记录帧号（不是后键则清空）
 *   · 松开全部水平键 → 复位键码，允许再次按同一键重新判定
 * 这样「先点←、再按→+Shift+B」按新沿清空，不会误吃后跳。
 */
_root.技能函数._取消手枪后键输入 = function(自机:MovieClip):Void {
    delete 自机.__手枪方向键码;
    delete 自机.__手枪方向按下序;
    delete 自机.__手枪后键帧;
    delete 自机.__手枪后键方向;
    delete 自机.__手枪后键移动沿;
};

_root.技能函数._手枪后键采样 = function(自机:MovieClip):Void {
	var 键码:String = 自机.左行 ? "左" : (自机.右行 ? "右" : null);
	if (键码 == null) {
		自机.__手枪方向键码 = null;
		return;
	}
	var input:Object = _root.GameInput;
	var press:Number = 0;
	if (input.passiveActive === true) {
		press = input.getActorPress(自机, 键码 == "左" ? 自机.左键 : 自机.右键);
		if (press == 0) return;
	}
	if (键码 != 自机.__手枪方向键码 || press !== 自机.__手枪方向按下序) {
		自机.__手枪方向键码 = 键码;
		自机.__手枪方向按下序 = press;
		var 是后键:Boolean = _root.技能函数._手枪按后(自机);
		自机.__手枪后键帧 = 是后键 ? _root.帧计时器.当前帧数 : undefined;
		// 后键按下这一帧 方向 还没被 行走 翻转，把此时的朝向存下来：
		// 后跳射击要用它把人物转回原朝向（按住 ← 之后行走已经把人物转过去了）。
		自机.__手枪后键方向 = 是后键 ? 自机.方向 : undefined;
		// 移动沿标记：跑动/行走中按下的后键沿多半是换向意图（朝向下一帧才翻转），
		// 头 2 帧内不参与后键命中（见 _手枪后键有效 的换向竞态冷却）。
		自机.__手枪后键移动沿 = 是后键 ? _root.技能函数._手枪是否移动中(自机) : undefined;
	}
};

/**
 * 是否处于移动状态（手枪搓招六状态中的行走/跑四种）。站立返回 false。
 */
_root.技能函数._手枪是否移动中 = function(自机:MovieClip):Boolean {
	var 状态:String = 自机.状态;
	return (状态 == "手枪行走" || 状态 == "手枪跑"
		|| 状态 == "手枪2行走" || 状态 == "手枪2跑");
};

/**
 * 前冲/后跳的奔跑修饰：只认 Shift 电平（按住奔跑键）。
 * 2026-11-28 收紧：移除双击跑扩展 —— doubleTapRunDirection 在跑动停住后仍存活，
 * 会把约 1 秒后的 →+B 瞬踢追射抢判成前冲射击。松开 Shift 后前冲/后跳不再判定，
 * 出前冲/后跳需按住 Shift。
 */
_root.技能函数._手枪前冲奔跑修饰 = function(自机:MovieClip):Boolean {
	var ordered:Object = _root.帧计时器.readBattleDoorAttackRun(自机, false);
	return ordered == null ? 自机.按住奔跑键 === true : ordered === true;
};

/**
 * 帧检查用的方向判定。键取值：shift前 / shift后 / 前 / 后 / 上 / 无。
 *
 * 修饰域隔离（2026-11-21 串招修复；2026-11-28 修饰收紧）：
 *   shift前/shift后 的修饰 = Shift 电平（2026-11-28 起移除双击跑扩展，
 *   避免跑动停住后的双击跑残留把瞬踢抢判成前冲）；
 *   前（瞬踢）/ 后（后射）只在非 Shift 域判定 —— 按住奔跑键时这两种单方向招
 *   一律放行给 shift 招，杜绝 shift 招判定失败时顺位漏到单方向招。
 *   后（后射）额外排除移动沿：跑动中按下的后键是换向意图，不是回射指令。
 *
 * shift 判定用 按住奔跑键 而不是 强制奔跑：后者在按了 A/B/C 的同帧被压成 false，
 * 而手枪搓招恰恰要在按住 B 的那一帧成立。
 */
_root.技能函数._手枪方向命中 = function(自机:MovieClip, 键:String):Boolean {
	var run:Boolean = _root.技能函数._手枪前冲奔跑修饰(自机);
	if (键 == "shift前") return (run && _root.技能函数._按前(自机)) ? true : false;
	if (键 == "shift后") return (run && _root.技能函数._手枪后键有效(自机)) ? true : false;
	if (键 == "后")      return (!run && 自机.__手枪后键移动沿 != true
		&& _root.技能函数._手枪后键有效(自机)) ? true : false;
	if (键 == "前")      return (!run && _root.技能函数._按前(自机));
	// 上（后撩上射）：竖直方向电平，与 持枪行走 的上行键一致（空手搓招同款判据）
	if (键 == "上")      return 自机.上行 ? true : false;
	// 无（换弹打击）：裸按K，无方向门槛；最低优先级由搓招表尾顺序保证
	if (键 == "无")      return true;
	return false;
};

/**
 * 后向招式（后跳射击 / 后射）：把朝向转回「按下后键之前」的朝向。
 *
 * 行走公共体在按住反方向键的下一帧就 方向改变(反方向)（移动射击未锁朝向时），
 * 所以 ←（或 →）搓出来的后向招式往往是在人物已经转身之后才释放的 ——
 * 表现就是「释放中转身」。后键按下那一帧的朝向存在 __手枪后键方向，
 * 这里在释放前转回去，再交给 锁定方向 保持到技能结束：
 *   后跳射击 = 保持原朝向、朝身后位移、枪口朝前开火；
 *   后射     = 保持原朝向、原地不动、枪口朝后开火（回射不转身）。
 */
_root.技能函数._手枪后向朝向回正 = function(自机:MovieClip):Void {
	var 目标方向:String = 自机.__手枪后键方向;
	if (目标方向 == undefined || 目标方向 == 自机.方向) return;
	// 方向改变 自带 锁定方向 门，这里临时让开再原样收回（只收回自己的锁）
	var 原锁:Object = 自机.锁定方向;
	自机.锁定方向 = false;
	自机.方向改变(目标方向);
	自机.锁定方向 = 原锁;
};

// ============================================================================
// 门槛与释放
// ============================================================================

/**
 * 单持判定（2026-12-02 裁定）：只有单持模式（攻击模式 == "手枪"/"手枪2"，
 * 含双持切至单枪——此时仅持握的那把枪开火）允许搓招；
 * 双持模式（攻击模式 == "双枪"）一律禁搓招，B 交回原状态机（副手开始射击等）。
 */
_root.技能函数.手枪搓招单持允许 = function(攻击模式:String):Boolean {
	return 攻击模式 == "手枪" || 攻击模式 == "手枪2";
};

/**
 * 手枪搓招总门槛：模式 + 装备。通过返回 true。
 */
_root.技能函数.手枪搓招模式允许 = function(自机:MovieClip):Boolean {
	// 单持模式门（2026-12-02 裁定）：双持（攻击模式=="双枪"）不参与搓招。
	// 正常路径下双枪状态绑 双枪行走状态机（无搓招入口），本函数不会被调到；
	// 这里再拦一道，保证任何误入路径都在吞键之前放行 B（双持正常开火不受影响）。
	if (!_root.技能函数.手枪搓招单持允许(自机.攻击模式)) return false;
	// 手枪_特殊武器禁用搓招（2026-12-02 裁定）：weapontype == "特殊" 的手枪
	// 一律不准搓招（任一持枪为特殊即整系统禁用，B 交回原状态机行为）
	if (_root.技能函数.手枪搓招枪类型(自机.手枪) == "特殊") return false;
	if (自机.手枪2 != undefined && _root.技能函数.手枪搓招枪类型(自机.手枪2) == "特殊") return false;
	// 装备门：手枪1 或 手枪2 至少一把有效（power > 0）
	var 有手枪1:Boolean = (自机.手枪属性 != undefined && 自机.手枪属性.power > 0);
	var 有手枪2:Boolean = (自机.手枪2属性 != undefined && 自机.手枪2属性.power > 0);
	return 有手枪1 || 有手枪2;
};

/**
 * 单招学习门槛：学过（等级>=1）且面板「启用」。未学过返回 false（放行 B，不吞键）。
 */
_root.技能函数.手枪搓招已学习 = function(自机:MovieClip, 技能名:String):Boolean {
	var 技能 = 自机.被动技能[技能名];
	// 与空手搓招同一口径：Number(等级) + 被动技能启用 归一裁判（兼容旧档 1/"1"/"true"）
	if (!技能 || Number(技能.等级) < 1) return false;
	if (!_root.技能函数.被动技能启用(技能)) return false;
	return true;
};

_root.技能函数.释放手枪搓招方向守卫 = function(u:MovieClip, expectedToken:Object):Void {
	if (u == undefined) return;
	var guard:Object = u.__手枪搓招方向守卫;
	if (guard == undefined) return;
	if (expectedToken != undefined && guard.token !== expectedToken) return;
	delete u.__手枪搓招方向守卫;
	if (guard.原锁存在) u.锁定方向 = guard.原锁值;
	else delete u.锁定方向;
	if (guard.原方向 != undefined && u.方向 != guard.原方向) {
		u.方向 = guard.原方向;
		if (guard.原Xscale != undefined && !isNaN(guard.原Xscale)) u._xscale = guard.原Xscale;
		if (guard.原文字X != undefined && u.新版人物文字信息 != undefined) {
			u.新版人物文字信息._xscale = guard.原文字X;
		}
	}
};

/**
 * 状态切换作业回调（module-level named function）：进入"容器"帧后挂载手枪搓招容器。
 * 结构对齐 空手攻击路由.__job_载入后跳转 / 技能路由.载入后跳转技能容器。
 * 变体名经 unit.__手枪搓招容器名 传递（create 后写入，execute 后由 StateTransition 清回调）。
 */
_root.技能函数.__job_挂载手枪搓招容器 = function(u:MovieClip):Void {
	var scope:Object = u.__手枪搓招输入;
	delete u.__手枪搓招输入;
	var input:Object = _root.GameInput;
	if (input.passiveActive === true && (scope == null || !input.isCurrentActor(u)
			|| scope.actor !== u.__cf7InputIdentity || !input.isInputCurrent(scope.epoch, scope.cancelSerial, scope.configInc)
			|| scope.gun1 !== u.手枪 || scope.gun2 !== u.手枪2)) {
		_root.技能函数.释放手枪搓招方向守卫(u, undefined);
		org.flashNight.arki.unit.UnitComponent.Routing.RoutingLifecycle.recoverMissingSkillContainer(u);
		return;
	}
	var 容器名:String = u.__手枪搓招容器名;
	var initObj:Object = org.flashNight.arki.unit.UnitComponent.Routing.RoutingLifecycle.buildPublicContainerInit(u.container);
	var attachResult:Object = org.flashNight.arki.unit.UnitComponent.Routing.ContainerAttachAction.attach(
		u,
		org.flashNight.arki.unit.UnitComponent.Routing.ContainerSpec.KIND_PISTOL_SKILL,
		容器名,
		initObj
	);
	if (attachResult.status !== org.flashNight.arki.unit.UnitComponent.Routing.ContainerAttachAction.STATUS_OK) {
		// 容器缺失：按技能容器的兜底语义立即退出空容器状态
		_root.技能函数.释放手枪搓招方向守卫(u, undefined);
		org.flashNight.arki.unit.UnitComponent.Routing.RoutingLifecycle.recoverMissingSkillContainer(u);
		return;
	}
	var man:MovieClip = attachResult.man;
	org.flashNight.arki.unit.UnitComponent.Routing.RoutingLifecycle.handleFloat(man, u, "技能浮空");
	org.flashNight.arki.unit.UnitComponent.Routing.RoutingLifecycle.bindEndCleanup(man, u, "战技", "技能结束", "技能浮空");

	// ── 朝向守卫（用户反馈：后射打完朝向像被翻过去 / 搓招后锁定方向未释放）────────
	// 技能演出全程禁止改朝向，结束（man 卸载或路由切出抑制旧 onUnload）时按快照还原。
	// 若连招衔接时上一层守卫尚未释放，复用首次快照，避免把临时 true 录成原锁值。
	var guard:Object = u.__手枪搓招方向守卫;
	if (guard == undefined) {
		guard = {
			原锁存在: (u.锁定方向 !== undefined),
			原锁值: u.锁定方向,
			原方向: u.方向,
			原Xscale: u._xscale,
			原文字X: (u.新版人物文字信息 != undefined) ? u.新版人物文字信息._xscale : undefined
		};
	}
	var guardToken:Object = {};
	guard.token = guardToken;
	u.__手枪搓招方向守卫 = guard;
	u.锁定方向 = true;
	var 原卸载:Function = man.onUnload;
	man.onUnload = function():Void {
		if (原卸载 != undefined) 原卸载.apply(this);
		_root.技能函数.释放手枪搓招方向守卫(u, guardToken);
	};

	// 容器首帧即招式段（label 在帧 1），与 技能容器-* 相同从帧 1 自动播放，无需 gotoAndPlay。
	// AI 事件：技能释放开始（对齐 技能路由.技能标签跳转_旧）
	if (u.dispatcher != undefined && u.dispatcher != null) {
		u.dispatcher.publish("skillStart", u, u.技能名);
	}
};

/**
 * 释放路由：进入技能容器状态并挂载 手枪搓招容器。
 *
 * 与 空手攻击路由.空手攻击标签跳转 同构：
 *   suppressOldManUnload → triggerStateTransitionJob(状态"技能", "容器", __job_挂载手枪搓招容器)
 *   job 回调由 StateTransition.apply 的 executeStateTransitionJob 在 gotoAndStop("容器") 后执行。
 *
 * @param 自机     执行单位
 * @param 技能名   招式名（skills.xml Name，同时是容器帧标签）
 * @return:Boolean 是否成功提交释放
 */
_root.技能函数.手枪搓招标签跳转 = function(自机:MovieClip, 技能名:String):Boolean {
	// 技能等级写入单位（容器射击逻辑按 1.2 + 技能等级 * 0.1 缩放子弹威力）
	var 技能 = 自机.被动技能[技能名];
	自机.技能名 = 技能名;
	自机.技能等级 = Math.max(Number(技能.等级), 1);

	// 手枪2 变体选择（2026-11-27 键3切枪配套）：手持手枪2 时挂「手枪搓招容器-<名>2」变体容器，
	// 覆盖两种情形：只装备手枪2（旧行为，此时攻击模式必为「手枪2」）与 双持切换至手枪2 模式
	var 有手枪1:Boolean = (自机.手枪属性 != undefined && 自机.手枪属性.power > 0);
	var 有手枪2:Boolean = (自机.手枪2属性 != undefined && 自机.手枪2属性.power > 0);
	var variantSuffix:String = (自机.攻击模式 == "手枪2" && 有手枪2) ? "2" : "";
	// 容器名与技能名一致（2026-12-02 二次裁定）：things0 元件已同步更名为
	// 手枪搓招容器-多重打击(/2)，不再需要 技能名→容器名 的映射兜底
	自机.__手枪搓招容器名 = 技能名 + variantSuffix;
	// 单枪路收敛：双持切至 手枪/手枪2 模式后，容器只允许所选手枪那一路开火——
	// 另一把枪不吐弹、不扣弹、不换弹（绝不允许未持握的枪开火）。许可旗标由容器帧 1 消费。
	自机.__手枪搓招启用枪1 = (自机.攻击模式 == "手枪") && 有手枪1;
	自机.__手枪搓招启用枪2 = (自机.攻击模式 == "手枪2") && 有手枪2;

	// 射击节奏（2026-11-26「完全照搬死亡绽放」）：间隔帧与联弹由各容器帧 1 脚本自行按枪的
	// interval / split / bullet 计算，入口不再注入间隔帧；发数由「间隔帧 + 动画窗口 + 弹夹」收束。
	// 入口只注入「后射 / 换弹打击 最低档」封顶（冲锋枪类 3 发、其余 1 发），其余四招注入 0（不封顶）。
	//   后射（窗口 3..11）/ 换弹打击（窗口 5..7）：最低档；
	//   后跳·前冲（3..14）、瞬踢追射（8..15）、后撩上射（10..16）：按绽放节奏铺满窗口。
	// 双枪各自按自己的枪算，容器帧 1 直接读枪属性、帧 2 读发数上限。
	var 是否后射:Boolean = (技能名 == "后射" || 技能名 == "换弹打击");
	自机.__手枪搓招发数1 = _root.技能函数.手枪搓招发数上限(自机.手枪, 是否后射, 技能名);
	自机.__手枪搓招发数2 = _root.技能函数.手枪搓招发数上限(自机.手枪2, 是否后射, 技能名);
	// 弹丸免费标记：只有霰弹枪 1 扳机 1 发，其余枪类联弹发数全扣（2026-11-27 裁定）
	自机.__手枪搓招弹丸免费1 = _root.技能函数.手枪搓招弹丸免费(自机.手枪);
	自机.__手枪搓招弹丸免费2 = _root.技能函数.手枪搓招弹丸免费(自机.手枪2);
	// 压制机枪轮次减半（2026-12-01 裁定）：消耗过大，射击轮次降低一半 ——
	// 容器帧 1 据此把绽放公式算出的最终间隔帧 ×2（联弹固定 5 之后），轮次减半、每轮弹丸不变
	自机.__手枪搓招轮次减半1 = _root.技能函数.手枪搓招枪类型(自机.手枪) == "压制机枪";
	自机.__手枪搓招轮次减半2 = _root.技能函数.手枪搓招枪类型(自机.手枪2) == "压制机枪";

	// 屏蔽旧 man 卸载回调（时间轴 man 随 gotoAndStop 销毁时不再写状态）
	org.flashNight.arki.unit.UnitComponent.Routing.RoutingIntent.suppressOldManUnload(自机);
	// 对齐 技能路由.技能标签跳转_旧：先归一 temp_y，保证 handleFloat 的浮空判定拿到数字
	org.flashNight.arki.unit.UnitComponent.Routing.RoutingLifecycle.ensureTempY(自机);

	var input:Object = _root.GameInput;
	if (input.passiveActive === true) {
		自机.__手枪搓招输入 = {actor:自机.__cf7InputIdentity, epoch:input.getKeyboardEpoch(),
			cancelSerial:input.cancelSerial, configInc:input.configInc, gun1:自机.手枪, gun2:自机.手枪2};
	}
	// 与空手路由同构：job 里带 forceGotoLabel="容器"，回调在 gotoAndStop 后执行
	org.flashNight.arki.unit.UnitComponent.Routing.RoutingIntent.triggerStateTransitionJob(
		自机,
		"技能",
		org.flashNight.arki.unit.UnitComponent.Routing.RoutingIntent.LABEL_CONTAINER,
		_root.技能函数.__job_挂载手枪搓招容器,
		org.flashNight.arki.unit.UnitComponent.Routing.RoutingIntent.LABEL_CONTAINER
	);
	return true;
};

// ============================================================================
// 派发入口（由 持枪行走状态机 顶部调用，显式收单位）
// ============================================================================

/**
 * @param 自机 手枪站立/行走/跑状态下的单位
 * @return Number 0=未执行；2=已释放（调用方立即 return，本帧不再跑原状态机逻辑）
 */
_root.技能函数.手枪搓招检查 = function(自机:MovieClip):Number {
	if (自机 == undefined || 自机 == null) return 0;
	// 只对控制目标生效（AI 没有输入序列）
	if (自机._name != _root.控制目标) return 0;

	var input:Object = _root.GameInput;
	var passive:Boolean = input.passiveActive === true;
	var press:Number = passive ? input.getActorPress(自机, 自机.B键) : 0;
	if (passive && (!input.isInputAdmitted() || !input.isCurrentActor(自机))) return 0;
	if (!passive && !自机.动作B) delete 自机.__手枪搓招B已消费;

	// 后键意图采样（必须每帧跑，且在 行走() 翻转朝向前记录）
	_root.技能函数._手枪后键采样(自机);

	// 模式 + 装备门槛（未过 → B 交回原状态机行为）
	if (!_root.技能函数.手枪搓招模式允许(自机)) return 0;
	// 必须按着 B
	// 单持沿用同一张方向优先表。鼠标只提供本帧的 B 沿，不写动作B或键盘消费序号。
	var mouseEdge:Boolean = 自机.__tacticalAimSession!=null
		&& org.flashNight.arki.unit.Action.Shoot.TacticalAimController.takePistolCombo(自机, 自机.man);
	if (!自机.动作B && !mouseEdge) return 0;
	var consumed:Number = 自机.__comboBPressConsumed || 0;
	if (!mouseEdge && (passive ? (press == 0 || press <= consumed) : 自机.__手枪搓招B已消费)) return 0;

	var 表:Array = _root.技能函数.手枪搓招表;
	// 手枪版发射器（2026-12-02 裁定）：只放行 瞬踢追射/后跳射击/后撩上射，
	// 其余招式（含裸按 K 换弹打击）不接、不吞键 —— 交回普通站姿射击/换弹原行为。
	// 判定口径 = 当前开火那把枪（攻击模式选路）：双持「发射器+手枪」时，
	// 持手枪那一路不受发射器限制（发射器那一路才受限）。
	var 当前枪:Object = (自机.攻击模式 == "手枪2") ? 自机.手枪2 : 自机.手枪;
	var 是否发射器:Boolean = (_root.技能函数.手枪搓招枪类型(当前枪) == "发射器");
	for (var i:Number = 0; i < 表.length; i++) {
		// 先判学习门槛再判方向：未学的招不吞键（B 落回副武器射击等原行为）
		if (!_root.技能函数.手枪搓招已学习(自机, 表[i].技能)) continue;
		// 发射器白名单门（置于方向判定之前，保证被挡下的招式完全不吞键）
		if (是否发射器 && !_root.技能函数.手枪搓招发射器允许(表[i].技能)) continue;
		if (!_root.技能函数._手枪方向命中(自机, 表[i].键)) continue;

		// 命中：锁存本次按下，清掉旧 DFA 预输入与后键意图（避免同一次输入连出两招）
		if (!mouseEdge) {
			if (passive) 自机.__comboBPressConsumed = press;
			else 自机.__手枪搓招B已消费 = true;
		}
		自机.__手枪后键帧 = undefined;
		自机.__手枪后键移动沿 = undefined;
		// 后向招式（后跳射击/后射）：先转回按下后键前的朝向，再释放
		//（否则人物已被行走翻转，表现就是「转身」）
		if (表[i].技能 == "后跳射击" || 表[i].技能 == "后射") {
			_root.技能函数._手枪后向朝向回正(自机);
		}
		自机.__手枪后键方向 = undefined;
		if (typeof _root.技能函数._清预输入 == "function") {
			_root.技能函数._清预输入(自机);
		}

		var 挂载成功:Boolean = _root.技能函数.手枪搓招标签跳转(自机, 表[i].技能);
		delete 自机.__手枪搓招输入;
		if (!挂载成功) {
			// 容器缺失等异常：不吞键，让原状态机逻辑继续跑
			if (!mouseEdge && passive && 自机.__comboBPressConsumed === press) 自机.__comboBPressConsumed = consumed;
			else if (!passive) delete 自机.__手枪搓招B已消费;
			return 0;
		}

		// 回射曾试加 20 蓝耗 + 3 秒冷却（2026-11-21），实测门禁不生效，按用户决定移除；
		// 当前回射无蓝耗无冷却。伤害倍率与换弹行为在容器侧，不在此处。

		// WebView2 刘海连击提示（对齐搓招监控协议；触发码 2 = 电平裁决）
		if (typeof _root.技能函数._刘海通知 == "function") {
			_root.技能函数._刘海通知(2, 表[i].技能);
		}
		return 2;
	}
	return 0;
};
