# AS2 UI 到 Web Panel 迁移护栏

**文档角色**：跨 AS2、C# Host 与 Web Panel 的领域合同；按命中章节读取。
**最后核对代码基线**：commit `258aa97299e0741fcced51186806e01fe788cdc7`（2026-12-01；核对三包、11 月工作台增量与文档归属，不提升运行验收状态）。
历史发布、阶段收据与旧头部见[历史归档](../docs/archive/as2-web-panel-migration-history-2026-11.md)。

<a id="authority-core"></a>
## 权威核心：何时必读本文

**适用场景**：跨层命令、生命周期或数据权威变更。**当前权威**：AS2 领域状态、Host 身份与准入、Web 展示各守其边界。
**最小验证**：命中领域 focused tests 与契约门。**何时扩展**：候选形成补真实消费链，交付执行 §8 及专题已有门。

命中下列任一条件时，必须先读本文对应章节再动手：

- 新增或修改跨层命令：Web cmd、C# action、AS2 handler 或 response task 任一环节，包括命令的 schema、身份字段与协议版本。
- 改变面板打开 / 关闭 / rebind 生命周期、暂停租约、exact owner 与 `panelInstanceId` 边界。
- 改变数据所有权、写锁、lease / token / revision 语义，或未知写（`needs_reconcile`）的判定与恢复路径。
- 迁移旧 UI、替换运行态入口、把 dev harness 推向生产，或退休原有入口 / renderer / fallback。

不命中上述条件的纯 CSS / 布局 / 文案修复不强制通读本文，走 [workbench-ui-system.md 核心入口](workbench-ui-system.md#ui-core) 与
[launcher/README.md 的 Panel 注册表](../launcher/README.md#panel-与-minigame-注册表)即可。

命中后按下表精确下沉到既有章节；本表只是导航，不是第二份平行规范，规则正文仍以各章节为准：

| 主题 | 既有章节 |
|------|----------|
| 命令闭环表与回包链 | [§2 迁移闭环表](#2-迁移闭环表)；契约唯一登记表见 [§2.4](#24-跨层契约与交互生命周期2026-07-22) |
| owner、exact 实例与响应证明 | [§2 Inventory 通用 owner、未知写与响应证明](#inventory-通用-owner未知写与响应证明) |
| 未知写三态写门与恢复 | 同上节；transport 生命周期 helper 见 [§2.4](#24-跨层契约与交互生命周期2026-07-22) |
| 关闭语义与旧 Flash UI 副作用 | [§6 Close 与旧 Flash UI 副作用](#6-close-与旧-flash-ui-副作用) |
| 数据权威与转录禁令 | [§7 数据权威与转录](#7-数据权威与转录) |
| 新增 panel 的 C# / AS2 / Web 接入 | [§3 C# 接入清单](#3-c-接入清单)、[§4 AS2 接入清单](#4-as2-接入清单)、[§5 Web Panel 接入清单](#5-web-panel-接入清单) |
| 验证门槛与 Launcher 状态术语 | [§8 验证门槛](#8-验证门槛) |

### 竞技场自动阵容权威（#520 候选）

自动标准、混编、隐藏和势力挑战由 `ArenaAuthoritySession` 生成并保留每卡最新一份冻结计划；
复用 session-scoped `calibratedRosterId`，以 card/generation 绑定预览与入场。
Web 自动入场只提交身份、难度意图和标准卡首批站位，不提交 roster、报价、池或参数覆盖；
手作 `custom_pve` 的 12 体校验与零收益独立保留。Web 不再持有自动采样器或 teams/mercenaries 目录投影。

等效人数读取本次预览的 `equivalentCount`，实体、怪物组和替补按可见成员分别显示。Host 派发即消费计划。
自动挑战明确失败后只清理对应卡的同一代预览，等玩家主动换一批，隐藏挑战必须全部重抽。
超时或结果待确认继续持有原请求，不刷新、不补发。定制赛保留手作输入。

`teams[]` 的真实关卡来源、势力纯化 `rosters{}` 和精确标定保持不同语义；NPC、已知敌人、
特殊池上限与标定优先在 Host 源门执行。佣兵等效数 4、单组 2–8、整场最多 32、同时活体 12、
6 体补刷阈值分别由各消费者执行，不能把活体容量用于截断整场阵容。

纯佣兵继续由 AS2 抽取并缓存确切库存/重用状态；AS2 的 `arenaSessionId` 绑定当前存档身份，
预载后重核整组可执行性、实时资格、余额、经济公式和预留身份，失败不得静默删成员。
Host 关闭投影、重取 snapshot、超时及畸形成功回包均不能解除未决 enter；只有原请求的终态才能收束。
内存目录变更随 Host 重启生效，运行期间不热替换五份输入；交付须按现役发行闭包同步 Host/Web/data/asLoader 三包。

候选与原生未验边界、数量裁决和回退入口见 [CFN-520](../docs/reports/CFN-520/README.md)，
自动门见 [竞技场测试](testing-details.md#suite-arena)。云端测试不代签 FP20 或正式发布。

<a id="u12-scene-transition"></a>
### U12 游戏内过场投影

**适用场景**：遮罩、场景 ready、结算并行与揭幕。**当前权威**：AS2 场景和奖励、Host 呈现与身份。
**最小验证**：转场 focused、生产 admission 静态夹具与 Web harness。**何时扩展**：时序或合成变化时补真实目标帧、失败恢复与当前候选旅程。

`scene_transition` 是 AS2 单向权威快照，由独立固定 WebView2 合成表面接收。纯过场不注册普通 Panel、不暂停或取得场景导航权威；并行结算在同一端点绑定既有 Loot Panel 的 exact 身份与业务权威。AS2 继续拥有原淡出时间轴的清理、跳图、奖励暂存和保存；
Host 分别核遮罩呈现、奖励绑定、目标世界合成帧及时间轴结束。身份、断连和未知操作保护及人工验收见 [U12 专项](../docs/U12过场Web迁移与人力验收-2026-10-01.md)。

普通面板准入：手动帮助、构筑等开窗同样不能抢先暂停过场。Host 保留最后一个普通开窗意图，等 exact AS2 `hide`（含已揭幕后的时间轴尾部）或结算关闭的新画面恢复后，再经原队列与业务门处理；tracked open / exact replace 在副作用前拒绝，不自动重放。v3
已交给漫画并确认原时间线退役时，仍沿用漫画的现有接续与焦点规则，并释放先前延后的普通意图。加载期间提前接通的奖励页和漫画只凭原报告/intro 身份校验取得例外，不能仅凭 panel 名放行。

地图交接在跳图受理的同步函数中先发布 cover，第 2 帧复用同一身份；Host 入幕先装不透明底板，当前 Web covered 回执后才撤掉。页面等待图片期间保持不透明，透明动效仅用于已获世界帧许可的揭幕。真实失败旅程属于自然发生时的条件人验，未遇到不要求制造故障，也不能把夹具结果称为真实失败通过。

旧淡出时间轴第 17 帧的 `__returnFadeActive` 释放是副本初始化 admission 合同，不能随遮罩延长到揭幕结束；Web 遮罩由独立投影身份继续等待 `SceneReady` 和目标帧。修改这段时序需覆盖生产副本 admission，防止初始化与揭幕相互等待。

显示就绪合同：业务 `SceneReady` 不改语义。外部场景背景由同一世界普通对象身份、场景编号和加载 ticket 绑定 `MovieClipLoader.onLoadInit`，或字节加载完成后当前背景成功烘焙进位图的确认，再跨一次实际帧边界；烘焙确认先于原背景容器卸载，未完成下载的占位壳不能代签。
完成前不能请求揭幕，失败或 30 秒加载期限进入原失败时间轴，不自动重试导航。无外部背景的内嵌场景不增加等待。Host 收到新的 reveal/目标场景后重置呈现围栏，不复用此前空背景的捕获证明。

已结束结算的业务 close 仍先由原权威裁决。返回游戏的视觉退休保留同一只读、不可操作的报告，停止旧端点业务入站，恢复满窗世界并取得新捕获后才发送 exact 视觉 close 和撤幕；原 close transaction 的唯一焦点尾部随之完成。重复 close 不重置等待，foreign
scene/新开窗不能消费旧证明，强制退休与退出释放等待。提前关闭且场景尚未完成仍切回同一次加载遮罩。

过场长尾优化仅缩短原动画的等待帧：第 6 帧清场返回成功后，安排进入原第 13 帧；第 17 帧先释放初始化标志、执行原 dirty save 守卫，再安排进入第 30 帧。两次推进都经过至少一次实际 `EnterFrame` 边界；未获 covered、清场受阻、foreign fade、
已取消或失败的请求不能推进。第 15 帧任务检查、第 30 帧新世界 `SceneReady` 与 Host capture fence、第 36 帧交接保持原权威。延迟清场没有 Web 接管时续播原时间线，重复完成回调保留已安排的帧边界。

已连接的转场持有遮罩时，普通面板关闭不抢先交还游戏输入；转场与 `SessionInputAuthority` 按当前归属完成交接，断连仍按原关闭合同清理。

结算 `lootMaterials` 只读投影沿用目录、材料身份、exact 当前 loot session 与业务 revision 校验，返回 `{name,displayName,icon,owned}`。专用 `executeMaterialStocks` 每次读取当前数量，不构建来源/配方/用途图，
也不淘汰材料档案的 frozen detail snapshot。完整材料档案继续使用 v2 snapshot/detail 合同。计时须区分 AS2 elapsed scope、精确 fid 的 Host 往返、浏览器挂载帧和真实前台；
见[加载与面板长尾调查](../docs/加载与面板长尾调查-2026-10-11.md)。

完整材料档案仅在一次同步 snapshot 构建中按 category + recipeIndex 复用配方解析与展示投影，每个材料仍校验当前引用与原始数量；同产品不同配方不合并。复用不跨 refresh，详情继续深拷贝；禁止把展示层非法数量兜底值当作权威数量。最新编译与实测状态以调查记录为准。

基地返回 token/run 精确一致、报告已经 durable 暂存时，v2 `scene_transition` 携带不可变 `report/reportVisible/reportHandoff`。原 Loot Panel/View 先以无业务权威的预览显示；Host 确认 covered 后自动经原
Loot 权威绑定，原操作即可与加载并行，每次请求只申请一次，不新增按钮。绑定复用现有 View/DOM/Core/HWND 和阅读状态；固定源与 exact panel/chest/container/epoch/run 同时成立才开放既有 Loot/库存域，拒绝其他任务及 foreign 实例，
不复制业务后端。

该请求内 `manageReport/closeReport` 是同一不可变报告的内部意图，加载/提示的显示 revision 前进不能使在途意图失效。Host 要求同一 request/generation、整数 `1 ≤ 意图 revision ≤ 当前显示 revision`、报告可用及既有操作锁，
AS2 再核请求、原返回 token/run 和关闭权威；未来/畸形/foreign 仍拒绝。已经接受的 covered 证明仅随同一报告请求延续，新请求、hide 或断连清除。世界呈现回执、失败导航和 Loot 奖励/库存/关闭的业务 revision 仍要求各自的 exact 权威；
不能用该显示意图规则重放未知写。

已暂存报告在 durable 回调后才补齐已提交资产回执的物资字段；未提交或未知候选不得提前呈现为所得。右栏显示本轮已入账奖励，空 Loot 容器仍是原领取权威，不能为填充界面再发一次奖励。原生测试必须使用隔离 WebView2 profile，不能改写日常结算密度偏好。

`rewardReady` 只表示已遮盖且可申请原权威会话，不能替代场景就绪；`prepared/reportReady` 仍须真实目标捕获。绑定后的结算会话允许目标场景编号更新，不能因此清掉 exact 渲染回执。AS2 核 ready 世界和同一业务身份，结束原过场时间轴后，Host 才取得普通面板暂停；
页面只更新就绪能力，没有重新开窗、截图背景、恢复四项状态或第二次 snapshot。外层 PanelScale 唯一缩放。提前关闭必须先由原 exact close/revision/lease/terminal 裁决，未就绪继续同一次加载，到达不再重开；未知写不能靠关闭或重试清锁。失败页重试与奖励操作锁分开，
重试沿用同一已绑定报告，不重开、不重复暂存。主动切走时等待回到游戏；v1 未并行报告仍等待成功尾帧，自动帮助继续等待报告与遮罩。

### 原生呈现与共享引导

现场对白迁入 NativeHud。`native_dialogue` v1 以 requestId `nd:<seq>` / sceneId / revision 做有序快照；`nativeDialogueAction` 仅承载 Host→AS2 的 advance/close 意图，
`dialogue_portrait_result` 是唯一允许的 Web 返回。AS2 保持台词顺序、完成与取消权威；关卡对白的可合并暂停租约与窗口暂停责任取逻辑或，普通 NPC 对白不额外暂停。动态人形沿现有 Web 纸娃娃出 768 PNG 后回 Host，静态为两倍尺寸、经过超采样的无损 WebP。
面板遮挡与失焦只暂停呈现，全部解除后恢复；断连按 finish 清理自身暂停并消费一次后续事件，跳过未读台词的取舍待体验确认。输入要求真实前台、无面板并受修饰键/长按门控；Web 图像结果不构成剧情指令。原版美术由 XFL→SVG 导出复用，按钮分态绘制、外部立绘保作者取景；纸娃娃固定作者窗口，
内存与有界磁盘缓存绑定外观、表情及渲染版本；空关卡属性表取玩家权威装备，真实佣兵保持自身；协议与验收边界见[对话框迁移与高清立绘治理](../docs/对话框迁移与高清立绘治理-调研与施工准备-2026-09-12.md)。

NPC 场景菜单迁入 NativeHud，两个开发占位保留兼容接口，AS2 注释语义由 C#/Web 分别渲染，注释样式和交互以旧 Web 为权威。协议、兼容与验收边界见 [专项 ADR](../docs/NPC菜单与原生注释迁移-ADR-2026-09-12.md)。

**U8 共享引导合同**：`native_guidance` 只承载 AS2→Host 的有界显示快照，close 意图仍由 AS2 核对当前场景；5 个现场提示保留原版白色图示，不拥有输入、暂停或业务写。新手/地图告示板由原触发打开对应 Web 帮助条目，复用 tracked exact instance、
执行门及现役帮助暂停/关闭生命周期，不驱逐已有面板。自动教程必须等待 AS2 结算/切场与 loot lane 空闲，再由 Host 在投递前复核结算 binding 完全释放；不能只依赖面板已关闭。自动教程提供“跳过本次”与全局“关闭教程弹窗”；本机 `tutorialsAutoOpen` 关闭后，
后续触发改为一次刘海屏通知提醒，等待相同的结算/场景准入，保留手动帮助与现场图示，不推进任务或改变奖励。Help 偏好命令只允许 exact 当前实例关闭自动弹窗，失败回滚，结果未知不重发。主帮助与领域帮助共用固定样例的演示页面和语义轨迹播放器，领域帮助留在原 Panel 的 `SecondaryPage`
内。对话图片与引导共用资源读取、缓存和 contain 绘制，剧情权威不随图像复用转移。源码、扩展接口与候选边界见 [U8 共享基座](../docs/U8引导迁移与共享教程基座-2026-09-30.md)。

### 工作台交易培养与合成

**适用场景**：合成来源、装备调制、培养与学习。**当前权威**：各 AS2 领域服务，Host 校验请求与回执。
**最小验证**：对应领域 focused/契约向量。**何时扩展**：跨层候选补消费链，持久写补失败恢复及隔离槽读回。

**合成战备箱 opt-in 扣料**：`CraftingPanelService` 与 `CraftingTask` 在 `preview` 接受可选布尔 `useBattleBox`（默认 `false`），冻结到 `craftToken` 与 `stateSignature` 并在 `commit` 按
`背包 → 药剂栏 → 战备箱[0..accessibleCapacity-1]` 原子扣减并带完整回滚，绝不触碰装备栏、仓库、战备箱未解锁区或修改 `ItemUtil`。

**独立装备调制复用无头构筑会话**：`InventoryWorkbenchStashNavigation` / `CharacterBuildStashAuthority.acquireSession` 为独立 `view:"tuning"` 提供唯一共享无头 `CharacterBuildSession`（
无人物视图/纸娃娃），供 `InventoryWorkbenchLoadoutTuning` 驱动左栏 `背包`/`已穿戴` 11 槽调制与 61 胸甲 `configureEmergencyInjection`，退出或切入 `build` 前按既有 `finalize` 结算；
`LauncherCommandRouter` 在 `CharacterBuildTask.HasBoundPanel` 未释放时拒绝重入独立调制。

**战宠灵石与单事务批量培养**：`PetPanelService` 与 `PetTask` 投影 `stones`、`levelUpCosts` 并在 `level_up` 接受可选 `count`/`targetLevel`/`mode:"max"`，在单次 `PlayerAssetTransaction`
 内完成扣石、升级与一次出战重建。

**技能教师首次直学目标等级**：`SkillPanelService` 与 `SkillLoadoutService` 允许未学技能（`Lv.0`）按 `UnlockSP + (N-1)*UpgradeSP` 单事务预览并直学到 `Lv.1..MaxLevel`。

- NPC 单件快捷交易有独立草稿。单件预览、改量、撤回和提交都只针对这笔交易。返回普通购物车后，单槽出售按物品和槽租约核对，同名全售按同名普通物品重新绑定，材料按当前持有量核对。
- NPC 普通清单最多选 40 种购买、50 组出售。达到上限后可删减草稿或退出。首次核算失败时，明细保留每一行供删减，金额和容量显示待核算。重新取得与当前草稿匹配的报价后才可确认。同名全售使用普通装备槽作起点，同时保留玩家明确选择的强化、进阶和带插件装备。
- 大额NPC预览可在当次请求协商私有行数组。Host校验真实报价的身份、行数、类型、金额与持有上限后，再将原有具名明细交给Web。旧Flash继续返回原格式，旧Host发出的请求仍收到具名明细。小单、写请求及失败回包沿用原协议。
- 六一书中商店的「技能点」和「K点」直接计入角色。NPC 报价以 `scalar` 表示这类到账位置，单行可加数量由同单其他行与原有持有量共同决定。该类商品不占用背包格。已配置的商品仍按商店实际金币报价结算。交易失败时须复原技能点数及其原有字段状态。金币自购和会触发升级的经验值在 NPC 扣款前拒绝。任务等系统继续使用既有经验发放流程。

- `ItemUtil.previewAcquire` 接受调用方提供的预计消耗。背包与药槽逐格核对原实例及数量，材料、情报和标量按有符号变化投影。过期引用返回 `stale_state`。这次预览的临时视图保留真实药剂目录和耗尽槽的亲和规则。正常成交仍由实时获取流程复核。
- 资产快照在捕获时深拷贝容器的可变内容，同时记录实例归属。恢复时核对原持有者或本次事务已确认的候选对象，并读回字段。K 商店的确定性未保存错误码为 `cart_not_saved`，超过单笔种类数的提示带实际草稿行数。
- NPC 与 K 点预览共用 `ItemUtil` 的获取规则。NPC 以卖出后的槽位、材料和返还配件计算容量。合成以实际扣料后的只读状态预测产物去向。合成、六个独立工坊与平板的远程代购先核可购子集的资金和交付条件，失败报价清除该域旧 token，提交时再核实时状态。
- NPC 调量先锁定本次草稿版本并投递预览。等待期间保留当前行与键盘焦点；响应只更新变化的金额、数量和可操作状态。较宽的成功报价在一次序列化内复用已转义的字段名，Web 与 Host 收到的业务字段保持原有格式。
- K 点混合清单的容量原因来自 AS2 整单规划。背包已满时，仍有持有额度的情报不会把提示改为“情报已满”；同名情报多行合计确实超过持有额度时显示对应容量提示。资金不足仍优先显示。

- 战宠快照为每个可升级槽位提供 `levelUpToken` 和逐级费用。Web 确认时随 `level_up` 发送 `levelQuote` 的 token、起止等级及总石耗。Flash 核对宠物记录、费用和目标后扣石；Host 和 Web 核对成功回执中的同一 token 和金额。
  过期报价需要玩家查看新报价再确认。
- 合成勾选战备箱后，事务保留实际扣料容器。失败时逐槽写回并读回核对。来源换箱、缺箱或写回不完整时，Flash 返回 `commit_failed`，保留脏标记并撤销本次暂存的资产通知。Host 标记 `requiresReconcile`，重新读取原配方和材料来源后才能再次提交。

**XFL 维护归属**：改到历史库源码不等于需要刷新其 SWF。先核对 Host 派发、AS2 opener、主时间轴实例及共享导入，再选择编译目标；`pairRole=live`、linkage 登记和孤立命令定义不能证明正式入口可达。商城/战宠/任务/设置与物品工作台已走 Web；TABLET 仍派发
Flash `toggleTablet`，医务室整形已保留 AS2 入口并部署独立 Web 付费域（见下节），奖励物品共享库仍被 main 实例导入；玩家信息 NativeHud B0 不代表整座 Flash HUD 已退役。R1 的逐产物证据与收窄范围见
[收尾记录](../docs/R1存盘API迁移收尾-2026-09-05.md)。已由 Web 接管的旧按钮不应重新成为必须寻找的人工旅程；其他保留的源码 parity 与 shim 不因此删除。

<a id="migration-completion"></a>

### 迁移完成定义

后续 UI 施工遵循[窗口与输入准入](../docs/launcher-渲染架构-长期决策-2026-05-21.md#window-topology-guardrails)。涉及切流或准入的工单按实际职责填写以下完成证据。

- 列出每项已切流职责的唯一权威、旧路径退役范围、仍合法的 fallback 或兼容消费者、退役条件和不可复活检查。负控拒绝旧入口回流，正控覆盖合法现役消费者。未切流职责及尚获授权的 fallback 继续按原合同，临时兼容写明退出条件。
- 对新增或收紧的准入、epoch、租约、取消和 ACK 同时证明 Safety 与 Liveness。列出合法中间态和关键旅程，核依赖有无循环、取消如何到终态、异常如何有界失败。以 [#372](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/372) 为例，建角持久化完成、遮罩和 scene ready 各有自己的推进条件，验收需要证明首场可正常推进以及异常可以结束。禁用无条件放行和无界盲重试。
- 分别核对呈现状态、输入资格、物理按键电平、动作边沿与业务消费。按键由业务结果判定是否被消费。只有明确无副作用的拒绝才可把同一事件交给下一个合法目标。普通战斗房门的移动延续沿对应协议验证，检查它不会伪造组合技的新按下边沿。
- 可选显示或操作增强使用窄 capability，指定缺失时的安全降级。核心输入与持久写双方严格配套，明确拒绝不兼容版本，依赖现有 Runtime v2 闭包。为过渡消费者留下可验证的结束条件。

该完成定义适用于后续实际切流。各专题独立决定投入和验收，按自身证据更新状态。焦点相关的验证入口见[最小回归集合](../tools/input-authority-review/README.md#window-topology-checks)。

### 2026-09-08 医务室整形与身份组件共享（已部署）

医务室按钮直接调用 `_root.打开整形手术()` 打开 `surgery`，姓名/性别/身高与建角共用纯控件及预览适配；理发和整形共用 `LiveAppearanceUpdater` 原地更新已登记装扮，不重建单位或 Buff。旧整形元件及其专属依赖、舞台实例、linkage 与 Include、
通用加载器旧名称特判和兼容命令均已删除，不保留入口 shim。

5 K 点整形由 AS2 token 约束一次应用与扣费；Host 保留未知 token 并只允许 query，保存失败重试只落盘。严格 `saved=true` 后才成功关闭，关闭发送失败保留面板。协议、编译目标、
共享回归及历史验收范围见[整形说明](../docs/医务室整形-Web面板与外观共享-2026-09-08.md)。

### 2026-08-29 主时间轴 82–125 启动前门收尾

主 XFL 作者帧 82–125 的封面、存档入口与角色创建可见 UI 已迁到 Launcher Bootstrap 的第三个顶级 Web view；作者帧 126–135 只保留无可见内容的 AS2 读盘/转场网关。`封面` 标签与 `bootstrap_reveal_ready` 继续作为“资源与 AS2
初始化已到达”的无头检查点，但它不再证明可进入游戏，也不得单独触发 `BootstrapPanel → FlashHostPanel`。正式 Web 前门必须再取得当前 attempt 的精确 `s:1|ga:<attemptId>`；普通读档与新角色都只在真实受控角色已经生成的 `SceneReady`
后发布该证明。标题帧、watchdog、OP/reveal 结束、`bootstrap_ready` 或人工延时均不能替代它。

| 层 | 当前权威 | 明确不拥有 |
|---|---|---|
| Web | 三步草稿、真实目录展示、纸娃娃预览、IME/键盘/ARIA 与必要说明 | 存档写入、目录推测、随机外观、价格或场景完成判断 |
| C# Host | attempt、不可变 `slotKey`、玩家可改 `displayName` 元数据、Web open correlation、重建前单份轮换备份、消息 stale gate 与三重 reveal gate | 角色字段合法性、SOL 持久成功、游戏场景状态 |
| AS2 | 理发店/服装/难度目录、exact draft 校验、角色初始化、`SharedObject.flush() === true` 的 durable、读盘与真实 `SceneReady` | 存档显示名、Web 草稿生命周期、Launcher 面板切换 |

槽位身份与名称必须分离：新槽位由 Host 生成不碰撞的 ASCII key；已存在的安全 ASCII physical stem 原样保留，绝不重新 sanitize。`displayName` trim 后为 1–32 个 Unicode text element、拒绝控制字符并允许重名；列表以角色名、
时间与短 key 辅助区分。`characterName` 仍进入 AS2 存档。建角提交必须显式携 `displayNameCustomized`：仅 `true` 写 catalog，`false` 不写或删除既有 override，使显示名长期跟随存档内角色名；已有槽位 rename
传空串也恢复该跟随语义。Host 元数据损坏只降级为角色名/key，不阻断发现或读档。catalog 中通过 exact key 校验的条目同时是一次受限的发现来源：若 AS2 已 durable、但 Launcher shadow 投影尚未建立或在进程退出前丢失，列表与启动仍可用同一物理 key 回到
SOL；畸形 catalog 不贡献任何身份，也不能用任意 rename 凭空创建槽位。

前门删除应在 Flash 释放槽位后写入 tombstone，清理当前游戏的 JSON、SOL 与名称映射。只有残留或中断的建角进入“待处理”。玩家可用 `residueOnly: true` 重试物理清理，已在重建的槽位拒绝该操作。游戏内 AS2 的删除通知沿用原有保护顺序。原槽重建在匹配的建角落盘回执和新
SOL 核验后才解除保护。

重建在最终确认前不删除任何 SOL、shadow 或 tombstone。提交时先把 resolver 选中的规范化旧快照写成该槽位唯一一份轮换备份并读回校验；只有备份成立后才清旧 Launcher shadow/tombstone，旧 SOL 保留到 AS2 以当前 key 写入。
tombstone-only 是可合法重建的已删除身份，不伪造空备份；tombstone 与有效 shadow 并存时先备份该规范化 shadow，畸形 shadow 则 fail closed。AS2 只有 `flush() === true` 才回 `durable`；durable
后元数据写失败只告警和降级，禁止重放创建。目录或旧快照不可验证时 fail closed。该备份是人工恢复材料，不是第二权威、历史账本或本轮自动恢复状态机。

只有一个游戏启动 `attemptId`，不新增 AS2 operation/session/document ID、revision ledger 或 payload digest。Web 每次打开建角页另生成窄 `openRequestId`，只在 Web→Host→对应
snapshot/rejection/state 原样回传，用于拒绝 cancel 后立即 reopen 时 WebView2 队列中上一页的迟到消息；它不发往 AS2、不参与存档或游戏权威。Web→Host 只使用 `character_create_open`、
`character_create_submit` 与既有 `cancel_launch`；Host→AS2 固定 `characterCreationSnapshot`、`characterCreate`、`frontdoorEnterResolvedSave`；AS2 回包固定 flat
`character_create_response`。创建流程只区分 `snapshot / durable / rejected / scene_ready`，Web 的 durable 后入场故障统一为 `durable_scene_error`，具体原因放在 detail，不扩张成多套恢复状态机。
`character_create_submit` 在本地尚未投递时允许继续编辑；一旦 Host 已投递而 AS2 在 durable 前拒绝，Web 冻结 exact draft，只允许原样重试或取消，禁止修改 payload 后复用 attempt。durable 后任何失败都禁止重放创建，
只能“载入已创建存档”经普通读档前门重新进入，或取消并返回槽位列表。长期把持久状态权威迁入本地服务器仍须按领域另立迁移列车，本轮不引入 StateCore 或双写权威。

标题、目录响应与场景 deadline 必须分相：`Ready` 后尚缺 `bootstrap_reveal_ready` 时只运行 title watchdog；标题 receipt 到达并派发 `characterCreationSnapshot` 后，改由独立 snapshot response
deadline 约束 AS2 目录回包。目录采用后取消该 deadline，玩家编辑草稿期间不运行 title、snapshot 或 scene watchdog。普通读档只在 `frontdoorEnterResolvedSave` 已决定派发后、新建角色只在 Host 采信
`success=true && localFlush=true` 的 durable 后，才从零开始 scene deadline。取消、reset、Error 与对应 exact 回执都撤销各自 timer，重复或迟到 callback 不得杀死新阶段；definitive create response
超时仍保留 exact call fence，以便只采信一次迟到 durable 并阻止重提。真实 socket 断连继续由既有 zombie watchdog 处理，不能用玩家填写时间充当连接健康超时。冷启动采用 token-correlated 完整遮罩：当前 `openRequestId` 的 live
snapshot 与当前 renderer 的有效首帧必须汇合，renderer 元数据至少满足 `holders>0`、`drawnImages>0` 且 pending/failed/missing 全为零，同时 canvas 至少有 501 个非透明像素，再经双
`requestAnimationFrame` 才移除 `inert` 并开放编辑；cancel/reopen 的迟到 snapshot、图像回调或定时器不得揭开新页面。准备遮罩不新增专用幻方或改变 PM19 图形规律；现役 PM19 背景在整个建角生命周期保持既有 ambient，退出后才恢复 Ready

同步，且始终不参与 ready 判定。显式图像/manifest 失败或 12 秒展示期限只允许降级开放可编辑 Web，不杀 Flash、不启动 scene deadline，也不引入持久目录缓存或第二目录权威。

玩家信息层级固定为 `characterName` 主、`displayName` 次：身份页首先填写角色名；存档显示名收进高级选项，默认跟随角色名，手动覆盖后停止跟随，清空 rename 或取消自定义即可恢复默认。存档卡与欢迎页以角色名作主标题，只有显示名不同时才显示“存档名”次级说明；
确认页同样不重复列出默认跟随且相同的名称。重名继续由时间和短 key 区分。建角视图沿用其他 Web Panel 的 `1024×576` 固定逻辑画布和统一 `PanelScale`，窗口/DOM 全屏只整体等比缩放而不做响应式重排；纸娃娃 renderer 的 pixel ratio 同时补偿 DPR 与
CSS transform，避免全屏后拉伸或变糊。三步指示固定在标题右侧；确认页以难度/摘要双列铺满工作区；身份、外观和确认三页在支持的字体倍率内均不得依赖页面滚屏。

外观初始装备仍只提交 identifier，但 AS2 snapshot 对每个 allowlist 物品用 `BaseItem.create(identifier,1)` 与 `InventoryPanelService.buildTooltipProjection` 生成严格六字段
`{identifier,name,iconName,itemType,introHTML,descHTML}`；Host 与 Web 独立严格验证。Web 以上装/下装/鞋三个固定槽加当前槽位共享候选池呈现：候选每槽只有 3–6 项，默认放大完整卡片直接给名称与类型；77 项发型默认紧凑方形图标格，
两视图密度独立持久化并可各自切换；只复用 `Icons + PanelTooltip` 的图标、富注释与密度语义，不挂载 Inventory/Character Build 的 session、lease、拖放或提交状态机。发型继续消费理发店真实目录并保留 77 个源行、重复 source index
与非随机行为，以单发型槽加首帧缩略图池呈现；紧凑和完整模式都挂载全部 77 项并使用候选池内部自然滚动，完整卡片显示去掉冗余“发型-男式/女式-”前缀后的可辨识名称，原始名称仍保留在 ARIA 与项目注释中。绝对 source index、选中态与 roving focus 不因密度切换或滚动改变。`光头`
可无资源降级，其余缩略图直接读取既有 manifest，不新建 77 个 renderer，也不向玩家显示 raw identifier。脸型字段仍按性别固定并贯穿 snapshot/renderer/submit/AS2 exact 校验，但不显示成可配置项；身高只在左侧预览区编辑。难度全文与装备说明统一由

scoped `PanelTooltip` 展示，hover/focus 均零 RPC；浮层使用同一逻辑坐标系与有界尺寸，不能随宿主缩放二次放大或遮住主要操作区，候选注释锚定到表单列右缘的固定锚条，不随格内位置跳动、不遮挡纸娃娃预览。

旧“关于作者 / 版本信息”可见页不再依赖 Flash。Bootstrap 首页“其他”使用近全屏、完整四边框表面，分别从 `launcher/web/content/about-authors.md` 与 `launcher/web/content/version-history.md` 读取受版本控制正文；
版本记录以左侧版本按钮/方向键选择单个节点，右侧只滚动该版本内容，不把所有长文堆在一页。当前 Launcher 版本号仍只由 `launcher/web/config/version.js` 派生，避免 Markdown 与运行版本双写。版本史明确把 2.x 主线、历史随包小版本与当前 E 阶段分开：E
阶段只在稳定发包节点追加一位，普通提交不改号，待 AS2 权威彻底转移后才冻结最终 2.x 标识；没有标签的 2.710–2.717 不补造版本。玩家页只投影可用更新与整包/视频链接，取证边界集中在 [版本考古维护规范](../docs/version-archaeology/README.md)；
稳定发包与玩家可见功能列车收口时同步维护版本条目和下一期视频提纲，不要求每个 WIP 提交填表。Markdown 使用仓库既有 `marked`，渲染后再按介绍页允许的元素和 HTTPS 链接做收窄，不引入通用 CMS、外部内容源或新的游戏权威。

### 2026-08-28 双药剂组与八槽共享冷却

物理容器为两组各四槽，共用四条药剂冷却通道。AS2 `DrugInputService` 独占活动组、切换上升沿、同列共享冷却、同帧抑制与持键锁存；Settings 键表为 36 行 / `keySchemaVersion=2`；Character Build 顶层协议 v1 投影
`drugLayout.v=2`、八个 `{slot,bank,lane,active}` 行和两排四列 UI。

PlayerInfo 五列中的**首列**是 `drug:switch`，后四列显示活动组；首列不是第九药剂槽。无 linkage 的两帧切组 MovieClip 已由 `defa9530f3` 更新为 2×4 大小实心点阵。图标真源、输入/存档契约与 #71 affinity
现场收口统一见[双药剂组 ADR](../docs/双药剂组-八槽共享冷却-ADR-2026-08-27.md#hud-drug-bank-marker)，不在本入口维护颜色和像素参数。

血/盾/蓝/韧性/经验的有限重设计见[玩家 HUD 规划](../docs/玩家信息界面-NativeHud迁移-架构设计-2026-06-21.md#resource-hud-redesign)，实施及验收状态按专题证据核对，不由点阵图标验收代签。

### 2026-09-08 地图主动撤退

同日返回失败恢复：新 Host 以 `stageOutcomeSync v2` 协商 `returnFailure` 投影，AS2 默认保留旧 Host 的严格 v1。`prepared` 后的明确失败保留原生“重试返回”，同 run/gameworld 重试复用冻结结算，
详见[返回失败恢复](../docs/关卡结果与基地结算-CSharp-Web-ADR-2026-08-27.md#0d-2026-09-08-返回失败后的原生重试入口)。

地图只读限制继续约束普通导航；地图新增主动撤退意图，必须复用 AS2 现役返回流程。资格由 `StageRunSession` 投影，Host 只接受当前 map 实例的闭合 `v/token` 参数，Web 不传目的地或胜负结果。失败保留面板与重试权，未知结果只查询已接受 token，
确认退场后才关闭并释放暂停。候选、人类验收和完整时序见[地图主动撤退](../docs/关卡结果与基地结算-CSharp-Web-ADR-2026-08-27.md#0c-2026-09-08-地图主动撤退入口)。

### 2026-08-27 关卡结果原生状态槽与基地结算工作台

关卡结果迁移采用 C# / Web 分层，不把仍在推进的游戏态塞入会暂停 Flash 的普通 Panel：AS2 `StageRunSession` 独占关卡会话、胜负/生命双状态、30 FPS 未暂停帧时、击杀与物资获得/消耗事实、复活币事务、返回基地与奖励一次性随机化；C#
`StageOutcomeTask` 只把严格状态投影进 `RightContextWidget` 已有的右上 32px 条件状态槽，不创建独立 HWND。该槽复用小地图/任务播报的 `RightHudLayout + NativeHudTheme`，由
`stageDecision > transactionDecision > actionableNotice > contextHint` 集中仲裁，只让精确动作按钮命中。胜负条不暂停且保持常驻，不再提供会隐藏返回入口的伪“继续”：玩家忽略即继续探索；无可交付任务只显示“回基地”，AS2 `tdr=1`
时追加“前往交付”。后者仍走基地奖励流程，只有结算终态、Web exact close 与 pause lease 释放后，AS2 才重解析目标并导航。复活双按钮保持 128 逻辑像素总宽并按 `80/48` 分配，文案强制单行；万/亿/万亿缩略仍过长时才使用紧凑字号，绘制与命中共享同一矩形。
关卡内不提供完整/紧凑，NativeHud 随普通 Panel 整体 suspend；socket 断开清投影，重连后向 AS2 请求权威快照。

返回基地且人物场景 ready 后才打开现役 `loot` 工作台的 `sourceKind=stage_settlement` 变体；它复用 PanelHost 的暂停、严格实例和奖励 exact authority。左栏展示击杀与友军战报，右栏切换所得、消耗与材料只读存量，并固定金币／K
点各自获得与支出的摘要。reportTooltip 只接受 exact 实例和 revision 下的冻结流水 index 或现役材料目录名称，复用 COMMON 物品注释；物资种类数独立统计，未展开明细明确降级为局部摘要。本地增量与发布边界见关卡结果 ADR §0G。
一个全新偏好默认紧凑的密度控制器同时作用于战报和右栏明细。结算主页使用 Launcher 首页/Settings 的黑铁终端 skin；进入库存整理后恢复 K 点商城同源的原始灰黑 inventory skin。`claimBatch` 一次跨层冻结最多 50 个有序 exact lease，AS2
内顺序复用可恢复 claim journal、批尾只重投影一次；容量项允许部分成功，其他部分写必须 query reconcile。Web 不随机奖励、不扣复活币、不写材料，也不从 DOM 推导关卡结论。设置页“尝试复活”和原生状态槽必须调用同一幂等复活事务，`respawn` 发布显式携带 exact
hero，`RespawnEventComponent` 同步恢复 `_visible=true`；旧 Flash 直接写 HP/跳回关卡结束帧的分叉不再是运行时路径。完整状态机、
挂载与人工验收门见[关卡结果与基地结算 C# / Web 分层 ADR](../docs/关卡结果与基地结算-CSharp-Web-ADR-2026-08-27.md)。维护者已确认 A3 隔离候选体验有效，且其 exact Core 已进入正式 runtime，当前状态为

`AUTOMATED_GATES_PASSED / HUMAN_ACCEPTANCE_PASSED / promoted`；待领奖励只承诺当前进程内恢复，普通关闭保留，明确放弃才销毁。

涉及“UI 全迁后是否把存档/背包/经济持久权威转入 Launcher”、肉鸽同进程角色热切换或战术携行集时，先读 [AS2 → Launcher 持久状态权威与战术携行集长期演进调研](../docs/AS2-Launcher持久状态权威与战术携行集-长期演进调研-2026-07-23.md)。
[P0-F 跨层迁移基座与架构收敛专项](../docs/P0-跨层迁移基座与架构收敛专项-2026-07-23.md)只作为本轮 `panel-contracts.v2`、窄 `PanelPendingCallTracker` 与 Hairdresser 第三个真实消费者的具名决策与冻结证据，
不再承担当前暂停或执行路由。长期路线仍是候选储备，不得据此绕过现有 AS2 权威与验证门；未来持久状态/经济写 Panel 必须按真实领域逐项登记、裁决和验证，不授权批量迁移、持久权威转移或自动重启 P0-F。

专题规划与施工记录：[技能系统-Web面板独立迁移-工程落地规划-2026-07-15.md](../docs/技能系统-Web面板独立迁移-工程落地规划-2026-07-15.md) 已落地 `panel/domain=skills`、管理/教师双模式、学习 token 原子提交和快捷栏模型抽离；
我的技能主入口归 NativeHud / fallback Notch 的独立 `SKILLS`，NPC 教师保留情境入口，旧物品栏技能页不迁成 Web 转发器。Skill 使用 same-panel rebind + 顶层 `panelInstanceId`、
`reconcileId/reconcileAfterCallId` 显式未知写对账、active/candidate/return trainer capability 撤销、正确 escaping JSON encoder；这些差异不得照抄 Crafting 的普通 snapshot/generation
恢复。教师页提供 Host 盖章的 `switch_manage`；只有该路径派生的 manage 实例得到 `canReturnTrainer=true` 并可发 `switch_trainer`，trainer session 始终留在 Host、learnToken 不跨 view。Web 展示层复用
`GridDensityController`、`FilterNavigator` 的按钮/计数/键盘 primitive、`PointerDragController/InteractionBroker` 与 `PanelTooltip.convertAS2Html`，manage 采用全宽技能库 +
1—12 单排技能带；紧凑态与物品 owned grid 共用 `48px` 格、`40px` 图标和 `4px` 间距，完整卡共用 `68px` 高度节奏，但不复用物品 taxonomy/facets/lease。技能→快捷槽保持 equip 确认，快捷槽→快捷槽以单条 `moveSlot`

在空槽间移动或对占用槽交换，技能→技能格直接调用既有 reorder 交换；常驻上移/下移退役，快捷槽 `Alt+←/→` 与技能格 `Alt+↑/↓` 保留非指针兜底。已装备目标、普通模式已装备源及异常行在排序落点阶段拒绝；EasyMode 只放宽已装备源。Skill 不再照搬物品目录树：形态、配置/学习、
流派三组直接 facet 始终同时可见，首击即生效、跨组可组合并支持一键清除；武术、科技等流派按真实 `Type` 投影。名称搜索默认收起；manage 不显示 metric，trainer 只保留等级/技能点，稳定同步/刷新/协议术语退出常态视觉层。异常态才显示玩家语言的重试/确认结果与诊断复制，
复制内容保留实例/revision/callId/reconcile 但禁止输出 trainer session/learnToken。既有 S0–S5 与真机记录继续只作迁移历史；2026-07-30 起 NPC 教师入口已经冻结为 Web-only fail-closed，旧学习技能界面、
旧物品栏技能页及其 main 时间轴放置不再是可执行 fallback。战斗快捷技能/药剂 HUD 的轻量图标与冷却投影属于常驻 HUD 责任，不等同于退役的全屏 renderer。

Skill 最新展示收口又视觉隐藏通用 L/R slot marker，但不删除 slot/ARIA/焦点语义；顶栏 `?` 以同一 Web 模态按 manage/trainer 投影不同操作说明，帮助开闭不触发 AS2/Host 消息也不清理筛选或选择。三组 direct facet 与真实流派映射加入后，
manage 以两行承载三组筛选；物品/技能共享尺寸 token、技能格交换拖拽、排序拒绝落点和 `Alt+↑/↓` 均已接入。完整/紧凑现在明确只控制技能库，Hotbar 固定为居中的 `12×64px` 方槽、`48px` 图标与 `3px` 间距，使用连续底板；选中态保留等级，卸载 `×`
仅在悬停/聚焦时与等级切换。管理态顶栏在“技能库 完整/紧凑”旁以等宽、中性外框的“快捷栏 安全/快速”独立分组常显本机确认偏好，完整“快捷栏操作确认”语义保留在 aria-label，帮助模态只解释规则而不再承载设置入口：安全模式空槽直装而替换/卸载确认，快速模式三者直写，但两种模式都不能绕过技能学习确认；
偏好不进入存档或 wire。

Skill 页切换把 `Bridge.send` 严格定义为本地 transport 投递结果：只有显式 `false` 才显示连接失败，`true` 不冒充 Host 业务受理；等待新实例 rebind 期间按钮锁定，超时恢复原 NPC 页重试，教师能力仍由 Host/AS2 裁决。

技能写的 `commit_pending` 是写前拒绝，`commit_failed` 只在技能领域完整恢复事务前态后返回，Host 将两者作为确定未应用处理；未知错误、断线、超时与畸形成功仍保留未知写锁，其他领域同名错误不继承此分类。教师页未知写对账收到 `trainer_session_expired`
后，以同一 exact panel、`reconcileId/reconcileAfterCallId` 和当前写水位发起一次无教师能力的 manage snapshot；只有通过完整 schema 和水位校验的成功快照才能清锁并将当前实例收敛为管理视图，同时撤销教师返回能力。失败、迟到或 foreign
证明不得改变视图、清锁或重放学习。

已学技能由 `mydata[5]` 的五字段行数组持久化。学习和持久奖励先复用空行，满表时按需追加。AS2 事务、被动重建和 HUD 分帧采样按实际行数处理，回滚恢复原表长度。已学表最多 256 行，Host 允许其物理索引 0–255。超过上限的数组保留原样并以 `tail_data` 阻止技能写入。教师目录和 12 个快捷槽各自依照对应的业务上限校验。

教师能力区分未接管候选与已激活会话：候选保留 120 秒空闲期限，已激活会话不因静态阅读或在技能管理页停留而过期；每次教师请求仍复核 NPC、场景和目录，只有明确 NPC 教师入口可以签发能力。关闭、替换与断线沿既有 exact 归属撤销；撤权先于数值投影，投影失败或待处理不阻止幂等清理 ACK，其
dirty 状态仍归人物数值屏障追平。Web 选技能、调目标等级后以 debounce + latest-wins 自动预览，常态“计算消耗”按钮退役；右侧决策栏常驻技能说明、目标等级、权威消耗、研习后余额和门槛原因，主动作固定为“研习至 Lv.X · N 点”。30 秒 learnToken 在进入确认前按
25 秒前端新鲜度门静默重取，最终学习确认不取消。`trainer_session_expired` 不再自动关闭面板，而保留目录与最后快照并显示“返回游戏重新对话”的终态说明，避免视觉上等同闪退。目标等级现使用整数吸附的离散横向 range：可直接点中间刻度、拖动或输入精确等级，原生方向键/Home/End
语义保留，`− / +` 只做微调，冗余“升 1 级”退役而“升至满级”保留。拖动/输入阶段只更新本地目标并保留上一份权威消耗，松开或确认后立即请求最终等级；等待态明确标注旧结果，CTA 在新预览匹配前保持禁用。当前验证以技能 runner 的新鲜 trace 和 Edge harness 实际输出为准。

教师页把已学技能的本地可选上限收敛为 `min(MaxLevel, currentLevel + floor(skillPoints / UpgradeSP))`；例如 Lv.1、每级 30 SP、持有 160 SP 时只允许选到 Lv.6。滑条、数字框、刻度、`+` 与快捷目标共用这一上限；未达元数据满级但
SP 不足一级时显示明确的不可升级状态且不发送注定失败的 preview，`UpgradeSP=0` 仍允许到元数据上限，未学技能允许按 `UnlockSP + (N-1) × UpgradeSP` 预览并直学到目标等级，仍受可负担 SP、元数据上限与教师资格约束。
切换到不可升级技能会同步取消上一技能尚未触发的 debounce 并使其迟到回包失效，避免跨技能复用目标等级。AS2 preview/commit 的费用重算与 `insufficient_sp` 权威校验保持不变。快捷按钮仅在确实可到元数据上限时显示“升至满级”，否则显示“升至可负担最高级”。

Host 运行时产物也是协议闭环的一部分：日志若停在 Web `moveSlot` 已路由、但没有 `skillMoveSlot` Flash dispatch/response，应先核对游戏实际加载的 `runtime/CRAZYFLASHER7MercenaryEmpire.Core.dll`，
不能仅凭源码和 xUnit 判断协议已部署。凡修改 C# 命令白名单或映射，`launcher/build.ps1` 只会生成隔离 candidate；开发联调必须启动当前 tree、由脚本返回的精确 Core，并记录实际进程路径、build identity 与 payload closure，
不得复用合并前 candidate 或把单个 Core 覆盖到正式目录。若要声明正式部署，还必须冻结 immutable Git-tree request，由不同 signer 与真实不同 `faultDomain` 形成 quorum，取得 production policy receipt、通过 v2
strict verifier 后再 promotion 原子写入完整闭包，并从 `automation/start.ps1` / 根 bootstrap 标准入口验证同一身份；不得手工复制或单独恢复任一二进制。

原生 AS2 HUD 的图标投影：领域写成功后不再只更新旧槽位的 `已装备名/数量/CD/MP`，而是由 `SkillLoadoutService.projectQuickSlotRenderer` 在替换时强制走“空 → 默认图标”帧以重建 attachMovie 图标壳，卸载时清空全部显示字段并停在空帧。
该 renderer 不反写 root 槽位/技能行，也不重置 `ManualCooldownService`。

快捷槽互拖必须使用独立原子命令 `moveSlot {sourceSlot,targetSlot,expectedRevision}`，不能在 Web 或 Host 侧拼接 equip/unequip。源槽为空返回 `slot_empty`；目标为空则移动，目标占用则交换；同物理槽与 EasyMode
同技能双槽为无副作用 no-op。源/目标中的非空技能都必须通过 learned、metadata、equippable、非纯被动与 `stateHealth=ok` 检查；成功只增长一次 revision、只 dirty 一次并返回一份完整 snapshot。指针拖动无需确认，拖出槽带取消；键盘以
`Alt+←/→` 移动并让焦点跟随被移动技能，便于连续调整。

### 2026-07-30 全屏 legacy renderer / fallback 退役

仓库（Native HUD 战备箱与宿舍真实仓库）、装备/角色构筑、NPC 物品商店、合成工作台和技能教师统一为 **Web-only fail-closed**。正式入口仍先经过各自 AS2 opener、`panel_request`、Host 白名单与领域服务；AS2 继续拥有容器、价格、材料、装备、
技能与存档裁决。变化只删除显示层双轨：Host 不再识别 `CF7_WEB_INVENTORY_WORKBENCH`，不再派发旧 `warehouse` / `openEquipUI`；AS2 opener 在 Web 发送、挂载或准入失败时只显示可见错误，不 attach、跳帧或重建旧 Flash UI。
不得用“可回退”掩盖 Web 入口故障，也不得为测试恢复隐藏开关。

主 XFL 的闭包必须同时收口：`DOMDocument.xml` 的 Include manifest、main 时间轴与 main 可达 helper symbol 不得再包含/放置 `物品改装界面 / 物品栏界面 / 购买物品界面 / 仓库界面 / 学习技能界面 / 资源箱界面`，发布后的主 SWF
不得再导入 `flashswf/UI/物品与技能相关界面.swf` 或 `flashswf/UI/物品改装界面.swf`。常驻快捷技能/药剂 HUD 所需的轻量图标可以由现役 HUD 资源单独提供，但不能借此重新把旧全屏 UI 聚合 SWF 接回 main。孤立文件是否暂留磁盘不代表可达；放行条件是它不在
main Include/递归放置/ImportAssets/linkage 闭包中。

结构门先跑 `node tools/test-audit-main-legacy-ui-reachability.js`；编辑 XFL 后、发布前跑 `node tools/audit-main-legacy-ui-reachability.js --source-only`，CS6 重新发布主 SWF 后跑
`node tools/audit-main-legacy-ui-reachability.js --require-swf`，后者用 FFDec 检查实际 ImportAssets、linkage 与 PlaceObject。该门故意不把注释、AS2 字符串池或 orphan XML 当作可达证据，
因而不能替代 XFL 三件套、linkage scanner、fresh Compiler Errors/Output Panel 与游戏内入口/失败链手测。

物品素材维护面板 `asset-workbench` 使用独立 `asset_workbench` 域，由 Host 绑定当前面板实例后调用本机共享内核；不经过 AS2 业务请求，也不改存档。旧 `bakeIcons/bakeSkillIcons` 命令与 `icon_bake` 写入 task 已退役；详见
[素材工作台](../tools/asset-workbench/README.md)。

## 1. 迁移分级

| 分级 | 判断标准 | 不允许声称 |
|------|----------|------------|
| 静态原型 | 只有 `launcher/web/modules/*/dev/` harness、mock 数据、美术资源 | 不得说“已接入运行态” |
| Web panel 原型 | 有正式 JS module 与 `Panels.register`，但未接 AS2 / C# 写操作 | 不得说“功能完成” |
| 协议接入 | Web cmd、C# Task、AS2 handler、response task 全链存在 | 不得跳过验证直接合并 |
| 生产可用 | 完成构建、xUnit / harness、Flash fresh trace / fresh Output Panel 副本 / IDE 复核（明确证据类型）、游戏内端到端手测 | 才能说“迁移完成” |

`modules/*/dev` 默认只是原型。进入生产前必须有正式模块、panel 注册、协议接入、验证入口和文档同步。

## 2. 迁移闭环表

睡眠 `sleep` 的 `snapshot / commit / query` 已完成接线，AS2 保留时刻与一次性会话权威；用户明确接受普通 Panel 暂停。原 XFL 日月矢量用于可拨针表盘，晨昏配色仅作草稿预览。完整闭环与历史验收范围见
[U3 睡眠闹钟](../docs/U3睡眠面板-Web闹钟迁移-2026-09-19.md)。

每个功能命令必须维护一张闭环表。没有闭环表，不允许说协议完成。

| Web cmd | C# action | AS2 handler | AS2 response task | C# panel_resp | JS handler | 写状态 |
|---------|-----------|-------------|-------------------|---------------|------------|--------|
| `snapshot` | `xxxSnapshot` | `handleSnapshot` | `xxx_response` | `panel_resp panel=xxx cmd=snapshot` | `Bridge.on('panel_resp')` | 读 |
| `save` | `xxxSave` | `handleSave` | `xxx_response` | `panel_resp panel=xxx cmd=save` | 对应 callback | 写 |

当前 `tasks` panel 的第一防线调度板闭环如下；它是 `tasks` 的聚合视图，不新增 panel ID：

| Web cmd | C# action | AS2 handler | AS2 response task | C# panel_resp | JS handler | 写状态 |
|---------|-----------|-------------|-------------------|---------------|------------|--------|
| `dispatchBoardSnapshot` | `dispatchBoardSnapshot` | `handleDispatchBoardSnapshot` | `task_response` | `panel_resp panel=tasks cmd=dispatchBoardSnapshot` | `DispatchBoardView` callback | 读 |
| `dispatchBoardDetail` | `dispatchBoardDetail` | `handleDispatchBoardDetail` | `task_response` | `panel_resp panel=tasks cmd=dispatchBoardDetail` | `DispatchBoardView` callback | 读 |
| `dispatchBoardBriefing` | `dispatchBoardBriefing` | `handleDispatchBoardBriefing` | `task_response` | `panel_resp panel=tasks cmd=dispatchBoardBriefing` | `DialogueView` / `DispatchBoardView` | 读 |
| `dispatchBoardEnter` | `dispatchBoardEnter` | `handleDispatchBoardEnter` | `task_response` | `panel_resp panel=tasks cmd=dispatchBoardEnter` | `DispatchBoardView` callback | 进入关卡（不直接改存档） |

### AS2 → Host/Web JSON 出口

使用 `LiteJSON` 的 AS2 服务只要响应或 `panel_request` 可能携带展示名、说明、HTML、错误详情、帧标签等自由文本，就必须在最终 socket 出口调用 `stringifySafe()`；普通 `stringify()` 不转义引号、反斜杠与控制字符，会让 Host
在业务路由前丢弃整封消息。`stringifySafe()` 的输出只交给 Host Newtonsoft、Web `JSON.parse` 或完整 `JSON`/`FastJSON` 解析端，禁止再用 `LiteJSON.parse()` 本地回读。只有字段集合封闭且值域严格限于枚举、数字和 opaque
token 的结构性请求，才可在 validator 明确守住该事实时保留 `stringify()`；不得用替换引号、HTML entity 或删字符规避标准转义。

共享 inventory domain 同时服务 Host-owned `workbench / kshop / npcshop / crafting` 四种生产实例；KShop/NPCShop 的 owned view 与 crafting organizer 都保留各自顶层 owner，不伪装成第二个
workbench。商城库存态固定为背包—战备箱，独立 `workbench` 只接受严格枚举 profile：`battlebox`（背包—战备箱，Native HUD 默认）或 `warehouse`（背包—真实仓库，仅宿舍场景入口）。所有入口组合共同的
`InventoryTask / InventoryRuntime` 协议与适用的 shared presentation components，不得复制业务规则：

| Web cmd | C# action | AS2 handler | AS2 response task | C# panel_resp | JS handler | 写状态 |
|---------|-----------|-------------|-------------------|---------------|------------|--------|
| `snapshot` | `inventorySnapshot` | `InventoryPanelService.executeSnapshot` | `inventory_response` | `panel_resp domain=inventory cmd=snapshot` | `InventoryCoordinator` | 读 |
| `tooltip` | `inventoryTooltip` | `executeTooltip` | `inventory_response` | `panel_resp domain=inventory cmd=tooltip` | 面板 tooltip callback | 读 |
| `discard` | `inventoryDiscard` | `executeDiscard` | `inventory_response` | `panel_resp domain=inventory cmd=discard` | `InventoryCoordinator` | 背包写 |
| `move/merge/swap` | `inventoryMove/Merge/Swap` | `executeTransfer` | `inventory_response` | `panel_resp domain=inventory cmd=同名` | `InventoryCoordinator` | 双容器写 |
| `autoTransfer` | `inventoryAutoTransfer` | `executeAutoTransfer` | `inventory_response` | `panel_resp domain=inventory cmd=autoTransfer` | `InventoryCoordinator` | 来源 lease + 目标容器权威自动落位 |
| `autoTransferBatch` | `inventoryAutoTransferBatch` | `executeAutoTransferBatch` | `inventory_response` | `panel_resp domain=inventory cmd=autoTransferBatch` | `InventoryCoordinator` | 1–50 个同源 lease 的有序批量落位 |
| `sortAndMerge` | `inventorySortAndMerge` | `executeSortAndMerge` | `inventory_response` | `panel_resp domain=inventory cmd=sortAndMerge` | `InventoryCoordinator` | 容器写 |

### Inventory 通用 owner、未知写与响应证明

**适用场景**：库存 owner、写入或未知结果恢复。**当前权威**：AS2 容器与 Host 三态写门。
**最小验证**：库存 focused 与失败/恢复向量。**何时扩展**：涉及实写、退出或重启时追加[持久化验证](testing-guide.md#save)。

本节源码核对基线：commit `258aa97299e0741fcced51186806e01fe788cdc7`；历史候选及运行资格不随文档整编升级，见[历史归档](../docs/archive/as2-web-panel-migration-history-2026-11.md)。

通用 inventory wire 的生产 owner 固定为 `workbench / kshop / npcshop / crafting`。四者发送的业务 envelope 顶层必须精确为 `{type,panel,domain,cmd,callId,panelInstanceId,payload}`，
其中 `type=panel`、`domain=inventory`，`panel` 与非空 `panelInstanceId` 必须同时等于 Host 当前 active owner；response 还必须回显同一 `panel / panelInstanceId / cmd / callId`。
ordinary close 也先复验当前 owner 与 exact instance，stale、foreign、缺实例或多余字段一律不得关闭当前面板或把旧回包交给新实例。`loot` organizer 和 Character candidate rich tooltip 继续走各自更窄的专用
validator；它们不能借通用四-owner gate 扩权，也不能把专用 payload 形状回落成普通 Inventory 请求。

`InventoryTask` 对四个通用 owner 共用一个进程内三态写门：`idle → write_pending → needs_reconcile`。每次
`discard / move / merge / swap / autoTransfer / autoTransferBatch / sortAndMerge` 在投递前冻结实际受影响容器集合；明确成功或除 `commit_failed` 外的权威确定失败才回到 `idle`。send-false/抛异常、
timeout、断线/导航、已接受的 owner close、畸形回包、`commit_failed` 或其他无法确定是否落盘的终态都把在途写收敛为 `needs_reconcile`，后续写只返回 `reconcile_required`，绝不自动重放原 mutation。只有进入未知态后新发起、
覆盖全部受影响容器、且 Host 对 request/batch/容器/窗口/过滤/槽位递归验证全部通过的成功 snapshot 才能解除门；未知态之前的旧 snapshot、迟到回包、只覆盖部分容器或畸形投影均不得清水位。Web document 导航、accepted owner close 与
socket teardown 会清 transport pending，但必须保留上述未知写事实。

`autoTransferBatch` 请求固定为 exact `{v:1,sources:[{containerId,slot,expectedLease}],targetContainerId,policy:"mergeThenEmpty",windows}`：`sources` 必须为 1–50 项、
同一来源容器、slot 唯一，并且只允许 `背包↔仓库/战备箱`。全成功回包固定 `requestedCount=N / completedCount=N / results.length=N` 且不得携 `failure`；目标在第 `j` 项满时只提交选择顺序的前缀，回包为
`success:true / completedCount=j / failure:{index:j,error:"target_full"}`；首项即满则 `success:false,error:"target_full"` 且零写。AS2 必须先验证全部来源 lease，再一次扫描目标、
一次提交两个容器、一次 dirty/容器失效/窗口组重投影；目标侧提交失败必须用 receipt 精确恢复来源对象、数量、索引与 revision。Web 对 partial 只计已提交前缀并清空剩余选择，不跳项、不重放；`commit_failed`、timeout、断线或畸形 success 仍进入上述
reconcile。

Host 不再把 AS2 snapshot 或写回包原对象浅传到 Web：容器、稀疏物理槽、item、`confirmProjection`、mod、递归 facets/filterSpec 与可选 `balanceSummary` 均按白名单重建；Web 再独立执行同构 strict proof，
并在整批验证完成后递归 deep-copy，再原子替换窗口。任何额外键、类型强制转换、重复容器/槽、请求不匹配、item/confirm 不一致或嵌套对象别名都 fail closed。AS2 仍是背包和落位规则的唯一业务权威；Host/Web 只证明与重建投影。

库存响应的唯一可降级字段是非法可选 `balanceSummary`：私有响应适配器去掉该字段后，必须通过公共 `TrySanitizeItem` 的全部其余校验，才保留 snapshots/discarded 的已确认结果，并由 Host 附加
`displayIssue:"balance_summary_invalid"`。公共入口仍严格拒绝坏摘要和输入的 displayIssue；该标记与 balanceSummary 互斥，仅供 Web 展示“平衡摘要暂不可用”。字段本来缺失不产生标记。
恢复资格仍由未知态之后新发且覆盖全部受影响容器的原探针规则决定；旧/部分 snapshot 未解除写门时返回 `success:false,error:"reconcile_required",requiresReconcile:true`，不能让 Web 先报 ready。

Crafting 的整理背包仍是 exact crafting instance 内的本地子路由：`CraftingInventoryOrganizer → InventoryStorageWorkbench → InventoryRuntime` 全程保留 `panel=crafting`、原
`panelInstanceId` 与同一 pause witness；KShop、NPCShop 和 standalone Workbench 同样把自己的 exact tuple 传入各自 mux。同步 `Bridge.send()` 的 `false`/throw 必须立即沿当前 owner
callback 失败，不能吞掉返回值后伪装成已投递 timeout。KShop 在 cart 已权威保存、owner close transport 同步失败时必须保持页面并重新武装本地 `KShopWriteCoordinator`，让同一 exact instance 可再次关闭；不得停留在永久
`closing`，也不得因重试重复业务写。普通关闭、force close、lazy dependency 或 mount failure 都只退休 incoming exact owner，并清净 pending/observer/RAF；只有显式“返回合成”恢复原 crafting DOM。

Host 的 panel request owner 统一由 `PanelRequestOwnerLifecycle` 跟踪 exact `{panelName,panelInstanceId}`。权威 tuple 发生变化时先退休旧 owner，再 admission 新 owner；accepted
ordinary close 必须在异步视觉退休前 `SealExact()`，因此随后重复观察同一 tuple 不能重新开放 admission。只有 PanelHost 权威推进到不同 tuple 才得到 fresh owner；同名新实例也必须使用新的 `panelInstanceId`，旧
close/response 永远不能命中新实例。

需要把普通关闭纳入生产证据链时，只允许消费 Host 在 exact close 真正完成后写出的结构化回执 `event=panel_exact_close_completed panel=<known> panelInstanceId=<exact>`。该行必须位于 active panel/name
与实例双重匹配、`DoClose()` 返回之后，并先于 exact-close completion callback；stale、foreign、缺实例或关闭未执行不得产生成功回执。Web outbound close、DOM detach、普通 `[PanelHost] closed` 文本或
runner 自报都不能替代这条 exact Host 事实；各领域 verifier 仍须把它与本领域 detach、relevant Host 记录集合、退出观察和 current-tree production source closure 一并封闭。

KShop 是显式的 legacy wire 例外，不是通用 envelope 例外。Web→Host 仍要求 exact KShop owner tuple，但业务 `domain` 必须是**属性不存在**；`null`、空串或任何显式值都不是 domain-less。Host 将 owner
metadata 冻结在 pending entry，按命令归一化业务 payload，转发旧 AS2 `shop_*` wire 前移除 `panelInstanceId` 与 `domain`，回包时再由 Host 重建 exact owner tuple；AS2 不接收也不拥有 Host
capability。`panel-contracts.v2.json` 用 `hostPayloadMode=normalized-domainless-owner-rebuilt` 冻结此边界，禁止退回原对象 passthrough、宽松 `passthrough-owner-sanitized` 或让旧
Flash 字段决定 Web owner。

### 物品身份三分离与领域证明

装备调制候选只投影 `available/installed/owned/replaceableFrom/reason`；AS2 数字可用性码仅留在本地规则接口，不进入 wire。Host/Web 严格验证结构、Boolean、数量、身份和有界原因文本；新增本地拒绝原因不要求两端维护码表，
旧数字字段作为额外键拒绝。展示状态不授予提交权限，preview/commit 仍由 AS2 重核规则与材料，并由 Host 的冻结前后/材料证明、exact source、令牌和未知写对账门闭合。新 AS2 三模块、Host 与 Web 必须随同一版本重新启动，不热加载半套协议。
详见[装备配件规则](../docs/equipment-plugin-rules.md)。

装备调制、KShop、Crafting 与 NPC Shop 的物品叶节点统一按三种职责解释：`name` / `itemName` 是内部规则身份，只供 selector、缓存、去重、配方、容器和 mutation；`displayName` 是玩家文案；`icon` 是 `Icons` 资产键。KShop
catalog 的 `item/displayname/icon` 分别承载同三种职责，Host 重建 checkout 行时规范为 `itemName/displayName/icon`。既有 tooltip 另有窄的领域 profile：KShop 使用
`itemName/displayname/iconName` 并由 Host 与 pending catalog 行精确对齐；NPC 使用 `itemName/displayname` 及可选 `iconName`，只绑定请求 `itemName` 并逐字段净化；Crafting 的 AS2
`displayname` 只在 `CraftingTask` 边界一次翻译为 `displayName`。这些都是由具体命令和 validator 围住的 legacy adapter，不授权共享三元组 validator、Web 展示或其他领域把 `displayname`、`iconName`、
内部名及相邻字段当通用别名。

旧 XML/AS2 数据可能缺少独立展示名或图标名；只有拥有 ItemUtil/catalog authority 的 AS2 projection 可以在生成叶节点时用内部规则键补齐旧数据，并且投影出的 `displayName/icon` 必须是非空安全字符串。该兼容只存在于权威数据适配层：一旦越过
AS2 边界，Host 按命令 exact normalize/rebuild，Web 再独立严格验证，二者都不得二次猜测、把内部名当玩家文案或把规则键当图标键。三字段即使当前字节相同也仍是三个职责；19 个展示别名、13 个图标键差异与 3 个三名全异样本由
[testing-guide.md](testing-guide.md) 的 `PG-IDENTITY-TRIPLE` 守住。

request binding、preview capability 与写后证明归各领域 Task，不进入共享叶 validator。目标合同是：Equipment Tuning 冻结 source lease/revision/operation/token 以及 canonical
before/after/materials，commit 深等值且 fresh snapshot 必须绑定 accepted after；KShop 从已验证 catalog 重建 checkout selector 和三元组，owner-local preview 只签发一个当前
`checkoutToken`，commit 逐行等于冻结 preview，并证明新余额、权威空 cart、写后 catalog 与 purchased；Crafting 把 exact owner、category、recipeIndex、craftCount、output 和 `craftToken`
冻结为单次 preview authority；NPC Shop 只从同一 exact owner + shop 的已验证 snapshot 冻结 catalog/balance/buyRatePermille，普通 buy 与 tradePreview 的购买行按 catalogIndex 匹配三元组、
价格和上限，batch/trade token 也只在同 owner 单次消费。任一无本地 proof、错 owner、错 selector、近似三元组、重复 token 或写后 postcondition 不成立都必须 fail closed；不得只因 AS2 返回 `success=true` 就采用回包。

Crafting 的单次 authority 还必须冻结完整 `acceptedPlan`，其中物理产物携由真实 `BaseItem` 生成的严格 `outputPrototype {item,confirmProjection}`。commit 在第一次写入前重算并精确比较计划，扣料后重新计算实际
delivery，写后返回 `outputReceipt`；Host/Web 必须逐层严格验证 item 与 confirm，稳定字段只允许按合同排除 `lastUpdate`，merge 数量只能按 frozen delivery 变化。verifier 的预期状态只能由 prototype 与
receipt 推导，禁止复制 after-readback 作为自身预期。生产闭包变化须按当前输入重验；历史 v7/v8 的失败与取代关系见[历史归档](../docs/archive/as2-web-panel-migration-history-2026-11.md#a3-qualification)。

A3 的旧结论已失效；若任务要恢复 A3 资格、声明 Closed 或推进 A4，仍须四域在同一当前树封闭实际加载闭包、完整 Host 记录、exact close、输入/退出与重启读回，并取得独立终审后才构建其隔离候选。
四条同候选生产旅程与独立终局复核继续按[原 A3 资格要求](../docs/archive/as2-web-panel-migration-history-2026-11.md#a3-qualification)逐项核对；本次文档整编不补证、不关闭该资格，也不把它扩成所有迁移的前置。

NPC 的价格证明边界必须保持精确：wire 只传安全整数 `buyRatePermille`（千分比，当前合法域 `0..1000`），不传浮点倍率。catalog 行满足 `unitPrice = floor((basePrice × 1) × buyRatePermille / 1000)`；
buy/tradePreview 的购买小计满足 `floor((basePrice × quantity) × frozen buyRatePermille / 1000)`，不得改写为 `unitPrice × quantity`。
`balance/basePrice/unitPrice/line total/buyTotal/sellTotal` 是非负安全整数；`netDelta/projectedBalance` 是有符号安全整数，余额不足 preview 仍可用负
`projectedBalance + canCommit=false` 表达，只有 commit 后的 `balance` 必须非负。rate、quantity 以及每个乘法、加减中间值都必须处于 JavaScript/AS2 安全整数域，AS2 与 Host 使用同一 checked
fixed-point 规则，非法、非整数、非有限值或中间值越界一律 fail closed。该字段替换保留同域 `v=1`，只允许 Host、asLoader、Web 与 harness 进入同一 immutable candidate 原子交付；不提供旧 `buyMultiplier` 双读或滚动混配。
口才 Lv2 `17100×940/1000=16074`、Lv10 `2700×700/1000=1890` 是对旧 binary64 少 1 的有意纠偏，不得用兼容名义恢复。余额分别绑定冻结 snapshot 或 preview 的预计余额。catalog proof 只证明买入目录；出售 source
继续由 lease-bound Inventory 引用和 AS2 扫描裁决，batch/trade commit 使用各自冻结 preview，不得拿买入 catalog 冒充出售身份权威。任何复用 NPC catalog 的 AS2 consumer（包括材料详情与两种跨面板商店授权）都必须从同一个

service 读取当前 `getBuyRatePermille()`，验证后显式传给 `buildCatalog(shopId,buyRatePermille)`；不得硬编码 `1000`、把第二参数改回可选，或调用带 collection snapshot/lease 副作用的 `buildState`
代取目录。consumer 测试至少保留一条真实 NPC leaf 组合缝，宽松一参数 fake 不得作为通过依据。

A3 自动准入以 [testing-guide.md](testing-guide.md) 的 `PG-IDENTITY-TRIPLE` 为唯一当前命令、触发器与通过口径。正常成功旅程不外推为 transport fault、unknown-write、next-write、跨进程水位或 physical
trusted input；对应 Host/browser 注入门及真实旅程分别记证。

上述水位当前只在同一 Launcher Host 进程生命周期内成立；A2 不提供 Host 进程崩溃/重启后的 durable unknown-write watermark。没有另行持久化协议与重启回读 Gate 时，不得把同进程 close/navigation/socket 证明外推为跨进程恢复能力。

### NPC 商店的店级资格（Issue 152）

**适用场景**：店级准入、报价、买卖与回包。**当前权威**：AS2 价格和资产、Host exact 资格。
**最小验证**：NPC 契约向量与对应 harness。**何时扩展**：修改库存衔接或持久化时追加对应消费端与恢复门。

本节最后核对代码基线：commit `412d95cd6775fda91b8168c5d384a0447264890e`（2026-10-22）；实现与两轮正式推广已入主线，实际运行身份及限定五档自动验收见[发布与自动验收](../docs/issue-152-发布与自动验收-2026-10-21.md)。
本节描述现役规则，不将推广代签全部入口的业务验收。

`NpcShopAccessService` 是材料来源、配方采购、直接打开及 NPC 预览/提交共用的店级判定。书中店只接受 exact `书中-迷之盔甲君`、`repair-campus`、`outcome=active`、当前 `savePath` 和该书配置的关卡名；Lee、结束局、异槽和异关卡均拒绝。
来源索引可见不代表可交易，不按名称包含“书中”授权，也不删除全局目录。

普通远程访问采用“任一当前合法服务驻点”。范围由 [remote-access.json](../data/shops/remote-access.json) 显式绑定商店与现役地图驻点；C# `NpcShopAccessPolicy` 复用 `MapDomainService` /
`MapRuleEvaluator` 的地点与人物条件，不要求证明当前 NPC 实体加载的 `worldReady`。固定远程联系人必须来自现役平板联系人，未映射的特殊商店不猜远程权限。AS2 当前世界中的真实 NPC 与其权威目录引用仍可提供现场服务，因此无车现场、普通生存和特殊 NPC 不被远程条件误锁。

资格随同一地图事实投影返回 AS2，并绑定地图内容摘要。AS2 在导航与每次业务执行前以 `MapDomainBridge.isCurrent()` 复证；换槽或替换存档权威会推进 scene epoch 并退休旧资格。商店会话另绑定槽位、存档对象、书中局次与 scene epoch，旧 snapshot /
collection lease / tradeToken 不能跨角色继承。预览后资格变化必须在首写前拒绝；未知写仍按既有流程核对，不因刷新或资格撤销而解除。

合格商店继续开放完整目录，保留既有价格、情报锁、容量、限购及混合买卖；K 点商城不套用 NPC 地区条件。车辆资格由 `InfrastructureVehicleAccess` 统一解释：接受自有键中的合法有限整数、兼容旧数字串与布尔值，拒绝缺失、非法值、Infinity、对象强制转换和继承键；只读取，
不修写玩家存档。

合法 `谜之胶囊` 的临时服务资格归 `NpcCapsuleShopService`。共享手雷时间轴只为当前受控角色、真实装备及真实弹体登记私有 seal。角色的 `手雷` 字段必须是装备栏当前持有的同一 `BaseItem` 对象；正式装配保留该引用，名称字符串或同名对象副本均不能代替。
在原扣除量与装备修订号回执一致后武装；落地仅能消费一次并固定打开 `迷之盔甲君`。该资格绑定当前槽、存档权威对象、书中局次、场景和独立对象戳，不借 caller 的 `source` 或任意商店字符串放行。Host 只在实际 admission 后将私有 opening 绑定 exact
`panelInstanceId`，不向 Web 暴露 opening；AS2 在 snapshot、quote、commit 均复证，关闭、重绑、断线或上下文失效会退休资格，旧请求不得回退为普通授权。未知交易的写锁及对账不因退休而解除。普通远程盔甲君仍要求主线 ≥32，
材料来源/配方采购不能借胶囊临时资格扩权。开店投递未知不退款、不重放。

胶囊便携商店的旧 owner 拒绝、迟到和未知结果继续由专项自动门覆盖；源链、编译产物、Host 拒绝与真实游戏的历史证据范围见[联合复验记录](../docs/reports/胶囊便携商店资格与联合复验-2026-10-23.md)及
[历史归档](../docs/archive/as2-web-panel-migration-history-2026-11.md)。

### 武器平衡展示摘要（只读附加字段）

本节数值消费者合同核对基线：commit `c996b530fba6a0ee99a791de185f9fa14d0db6b1`；#428 候选收敛有限实数域，原生闭环仍须独立验收。

库存行、K 点商城目录行和 NPC 商店目录行可带可选 `balanceSummary`：`{state:"confirmed",weightLayers:Number,formula:1,level:Number}`。该字段由 AS2 从 ItemUtil 独立 balance 缓存和原始武器数据生成；
必须同时命中严格 weapon balance v1、当前 profile 的 `status=confirmed`、`displayEligible=true`、当前已知 `workbookVersion`，并让绑定身份、profile、弹药/射击语义、工作簿版本及 14 项业务数字的
FNV-1a/UTF-16 digest 一致。库存按实例 tier 精确选择 `data_*`，商店固定 `data`；未知 tier、缺 profile、旧草案、黄/红、版本/digest 过期、多节点歧义或任一非有限输入一律**省略整个字段**，不发送 `null` 占位，也不回退基础 profile。

消费者仅接受四字段闭集：`weightLayers` 是 `[-1000000,1000000]` 内有限 JSON 数值，可正负及任意小数，不限半层步进；禁止字符串或布尔强制转换。
Host Inventory/Shop 共用 `BalanceSummaryProjection`；验证后深克隆原 Token，必须保留 Integer `1` 与 Float `1.0` 的区别，不能经 double 归一化写回。
`formula=1`、`level=0..Int32.MaxValue` 的非负整数语义不变，Inventory/Shop 继续要求这两项为 Integer Token；Character Build 保留其既有 integral Float 兼容。
NPC 目录的 Host safe-tree 转发和 Web presenter 语义校验分层不变；非法展示摘要不获得交易能力。库存专用摘要隔离和 Host marker 仍仅按上文授权入口生效。
合成 acceptedPlan/prototype/receipt 继续严格深比较，包括合法摘要值和 Token 类型漂移；不得为摘要放宽事务、lease 或未知写恢复。
常驻门执行 `node tools/run-balance-summary-compatibility.js`，从当前数据贯通 producer 等价模型、真实 Web/Host 消费者与证据叶校验器；该门不代签 AVM1 和原生持久化。

这只是现有 snapshot/catalog 的只读附加投影，不新增命令、revision 或写能力。Web 只允许使用 `state/weightLayers/formula/level`；不得接收或显示
`auditRef/note/inputDigest/workbookVersion/ruleRefs/evidenceRef`，也不得按 price/rarity 自行补造。字段缺失是正常 fail-closed 状态，不能让目录或库存 envelope 因此判畸形。当前常态视觉为图标左下 `LvN ◆±N`
（紧凑/owned 为 `◆±N`）与 Tooltip 的一行“同级加权”；`◆0` 表示已确认零层。WBR 条款号和内部审计状态不进入玩家界面，DPS/受控短标签只保留为后续显式协议扩展。

K 点商城保留独立 `ShopTask` 和既有无 `domain` 的 `shop_response` 形状，但新结算已收敛到与 NPC 商店同构的“权威预览 → opaque token → 原子提交”上位模型。购物车仍以 `saveCart` 保存恢复影子；新购买不再写入历史待领取队列：

| Web cmd | C# action | AS2 handler | AS2 response task | C# panel_resp | JS handler | 写状态 |
|---------|-----------|-------------|-------------------|---------------|------------|--------|
| `bulkQuery` | `shopBulkQuery` | `shopBulkQuery` | `shop_response` | `panel_resp callId` | `KShopRequestMux` callback | 读；目录（含策划专柜 `type` 与物品 `majorType/use/actionType/weaponType`）/cart/历史待领取/K 点快照 |
| `saveCart` | `shopSaveCart` | `shopSaveCart` | `shop_response` | 同上 | `KShopWriteCoordinator` | 写；购物车恢复影子 |
| `checkoutPreview` | `shopCheckoutPreview` | `buildCheckoutPreview` | `shop_response` | 同上 | 二级结算页 callback | 读；重算等级/价格/余额/容量并铸 `checkoutToken` |
| `checkoutCommit` | `shopCheckoutCommit` | token 单次消费 + 复核 + `ItemUtil.acquire` | `shop_response` | 同上 | `KShopWriteCoordinator` + `InventoryCoordinator` 刷新 | 实际物品容器 + K 点 + cart 原子写，目录延后时保留确认回执 |
| `claim`（兼容） | `shopClaim` | `shopClaim` | `shop_response` | 同上 | 历史待领取 callback | 旧待领取物品交付到实际容器，目录延后时保留确认回执 |
| `claimBatch`（兼容） | `shopClaimBatch` | 原子批量领取或读取已有批次回执 | `shop_response` | 同上 | 批量领取 callback | 以批次 ID 和有序行指纹核对本次领取或回放 |

结账、单项领取和批量领取在强存盘成功后可能暂时无法生成 `catalog`。AS2 只在这时用布尔 `refreshDeferred:true` 替代目录。Host 核对冻结的请求、金额与交付行、领取前后的列表和 token。批量领取还核对批次、结果行以及首次领取或回放的条件。全部成立才向 Web 返回含
`purchasedToken` 的成功回执，结账另带 `newBalance`，批量领取另带 `batchOperationId` 与 `replayed`。Web 当即显示交易成功，独立用 `bulkQuery` 更新目录和列表。读取失败只重试读取，直到本轮发起的完整快照通过才开放下一笔写。
未标记的目录缺失、领取凭据不全和 `commit_pending` 继续走未知结果对账。

购物车写入和结账最多 40 行。完整有效的历史购物车可读至 256 行，删至写入上限后可保存。超出读取预算、目录身份无效或重复的旧车保留原档。保存请求若在 Web 归一化时被拒绝，允许继续编辑；已投递但结果不明时使用只读查询核对，草稿与回读仍不一致时显示未保存，等待新的用户操作。批量领取继续按自己的 40 行边界验收。

`checkoutPreview` 只接受 `{v:1,cart:[{idx,qty}]}`；AS2 按当前 `_root.kshop_list` 重解 item/价格/等级。目录逐行下发权威 `maxQuantity`：装备为 1，普通堆叠物品只受 `999999` 技术护栏，情报再与
`ItemUtil.getInformationRemaining` 的实时剩余容量取最小值；旧 Host 未下发该字段时 Web 才兼容回退 999。`purchaseLimit`/`maxQuantity` 是显式设计配额或动态容量，不得再用统一 100/999 常量冒充策划规则。购物车恢复与
`saveCart` 同样按权威上限清理；首次 `bulkQuery` 清理出的变化必须继续写回恢复影子，不能只停留在本次 Web 内存。整单由 `ItemUtil.require` 做无副作用容量预检，情报重复项先聚合且超过剩余量必须整体拒绝，不能依赖 `InformationCollection` 的末端
clamp。预览逐行返回 `maxAffordable/maxByCapacity/maxPurchasable`，整单返回余额、总价、预计余额、`canCommit/blockingError` 与单次 token；情报容量不足使用 `destination_full`。`checkoutCommit`
不再信任 Web cart，只消费缓存 plan 并重新解析当前目录、余额与容量；复核成功后先由 `ItemUtil.acquire` 全量计划并交付，再扣 K 点、清空恢复影子并强制存盘。余额或容量不足零写，`balance == total` 合法。收到完整 `catalog` 后 Web
按最新持有上限清理购物车，动态上限为 0 时呈现 `sold_out/已达持有上限`。未知/畸形/超时 commit 仍进入 `needs_reconcile`，只允许 `bulkQuery + inventory snapshot` 对账，绝不重放 token。`_root.商城已购买物品`

只保留既有存档的 `shopClaim` 兼容；legacy `shopCheckout` 也复用同一 `finalizeCheckout` 直接交付、不再产生新的待领取债务，并和新入口一样允许精确余额结账。新 Web 只展示并领取既有历史记录。

KShop 目录的普通单击或 `+` 直接把商品加购 1 件；拖到“拖拽加购”区域仍作为可选的精细交互保留，不能再把拖拽作为唯一主路径。购物车主页面只显示 `×N`、小计和整行移除，不提供 `− / +`；旧目录数量弹层与购物车数量编辑均已退役。唯一精确数量入口是“核对并结账”的二级页，它必须使用共享
`SecondaryPage` 的 dialog/inert/focus/Esc/opener 闭环，并与 NPC 商店复用 `workbench-components.js` 的 `QuantityControl`。数量控件以目录/preview 的合法上限 `A` 提供数字输入、完整 range
和真实数量键盘步进，以 `maxPurchasable=E` 提供“可用”预设与轨道标记；`A>200` 只改变为对数位置映射，不改变真实数量或 ARIA 上限。空值、小数、负数和越界草稿本地报错且零 preview，第一次 Esc 只撤销草稿。preview 重算必须按商品 key
复用行/控件并恢复滚动与字段焦点；关闭和销毁再统一释放 listener。控件只产生本地数量意图，权威价格、容量、动态上限和可提交性仍由下一次 preview 裁决。商城顶栏统一使用共享 `HelpAction`，说明上述单击/拖拽/结算分工，开闭帮助不得产生业务消息。

NPC 金币商店使用独立 `npcshop` domain 与 `NpcShopTask`，不复用 K 点商城 `ShopTask`，也不把买卖硬塞进通用 `InventoryTask`。左栏固定 NPC 目录；右栏在 Web 组合层仍呈现背包与收集品两个并列 owned View，收集品内部再切材料/情报，
其中情报只读。权威 wire 按数据所有权拆分：背包只来自 `domain=inventory` 的 `InventoryCoordinator`，`npcshop` snapshot 只返回 `views.material/intelligence`；Host 的 NPC 成功回包校验不得再要求或合成
`views.bag`。

**2026-08-16 NPC snapshot 数量与诊断闭环**：`DictCollection` 的材料/情报活跃投影只接受 `1..9007199254740991` 的整数。旧档里的正小数、非有限数或越过安全整数上限的条目进入隔离区：业务读取和 snapshot 看不到它们，存档
`toObject()` 仍原样保留；同名合法整数获得才视为显式修复，不在加载时猜测取整、截断或删除。NPC 的 `buildCollectionView` 必须在 wire 前独立复核同一不变量，并仅输出加载隔离及运行期边界过滤条目计数日志，不得输出名称/数值。Web 诊断 envelope 固定为
`{type:"debug",scope:"npcshop",event,outcome,cmd,webCallId,panelInstanceId,generation,error}` 的 exact 闭集，且为 best-effort；诊断发送异常不得改变 snapshot 采用。Host
只接受闭集事件/结果/错误码并对 panel instance 做引用哈希，同时记录 `npcshop_response_validation` 的 `stage/field/expected/shapeRef`，禁止记录原始 payload、物品名或数量值。该闭环用于区分 AS2 隔离、Host 拒绝、
Web stale/采用和 client timeout/send failure；当前只证明并封闭非法 collection 数量污染族，不能据此唯一归因已经丢失存档的间歇事故。

| Web cmd | C# action | AS2 handler | AS2 response task | C# panel_resp | JS handler | 写状态 |
|---------|-----------|-------------|-------------------|---------------|------------|--------|
| `snapshot` | `npcShopSnapshot` | `NPC商店WebView.executeSnapshot` | `npcshop_response` | `panel_resp domain=npcshop cmd=snapshot` | `NpcShopRequestMux` callback | 读 |
| `tooltip` | `npcShopTooltip` | `executeTooltip` | `npcshop_response` | `panel_resp domain=npcshop cmd=tooltip` | tooltip callback | 读 |
| `tradePreview` | `npcShopTradePreview` | `executeTradePreview` | `npcshop_response` | `panel_resp domain=npcshop cmd=tradePreview` | 主界面直结 callback | 读；铸造单次 trade token |
| `tradeCommit` | `npcShopTradeCommit` | `executeTradeCommit` | `npcshop_response` | `panel_resp domain=npcshop cmd=tradeCommit` | 主界面直结 callback | 背包/材料 + 实际买入容器 + 金钱原子写 |

NPC 目录对象的 `purchaseLimit` 仅在策划显式配置时生效，合法域为 `1..999999`；未配置的装备以当前背包技术容量为上限，普通堆叠物品使用 `999999` 技术护栏，情报再取实时剩余容量。snapshot、trade preview、commit 与 legacy buy
必须复用同一上限解析；Web 对 `maxQuantity=0` 必须呈现“已达持有上限”并禁止创建购买意图。金额、收集栏容量任一不足均须在写前失败，禁止先扣全额再让 collection clamp 丢弃超额部分。

Host 的 `1..999999` 只是 NPC 购买数量的 transport 护栏，不是业务配额；AS2 返回的 `purchaseLimit/maxAffordable/maxByCapacity/maxPurchasable` 才是动态有效上限。其中 `purchaseLimit` 是合法
preview 输入的硬上限，`maxPurchasable` 是当前余额、容量与整单条件下可直接提交的快捷上限：`+ / +5` 可以在 `purchaseLimit` 内构造暂时不可提交的计划，以便追加待售项或进入“整理空间”，但 preview 必须返回
`canCommit=false + blockingError` 并保持加减、返回和“可用”可操作；“可用”以 `reason=maximum` 精确回到当前 `maxPurchasable`，不能把越界 preview 错当写成功或界面冻结。re-preview 在途时数量行必须与 handler
gate 一致地可见禁用，回包后再重绘开放；禁止保留看似可点、实际被 `_previewBusy` 静默吞掉的按钮。Host 不得复制固定 100/999 上限，但必须对成功 `tradePreview` 严格校验 token、总额、容量、
`projectedBalance/missingSlots/canCommit/blockingError` 自洽、slot/same_name 计数、行类型/小计，以及买入/卖出行与归一化请求的物品身份、数量、scope 一致性；畸形读回包不得污染写门。Web 用 preview epoch
屏蔽关闭/重开前的迟到回包，每次成功 preview 把精确请求与 settlement 绑成 checkpoint：普通读 timeout、断线或畸形回包恢复最近 checkpoint 并保持加减/返回可操作；
`stale_state/shop_not_found/item_not_found/locked/invalid_price/invalid_quantity/insufficient_quantity/nothing_to_sell/sell_forbidden` 必须获取 fresh authority

snapshot；只有 Host 明示 `requiresReconcile` 的写 timeout/send failure、`reconcile_required` 或畸形 commit 才进对账，绝不自动重放 token；`tradeCommit` 在途必须同时锁住返回、加减、可用、批售、移除与重复提交。

NPC 购买/出售结算同样使用共享 `QuantityControl`。购买的合法上限 `A=purchaseLimit` 供普通数字输入、range、`+ / +5` 和键盘使用；当前可直接提交上限 `E=maxPurchasable` 只供“可用”预设与轨道标记，`reason=maximum`
必须精确使用 `E`，两类上限不能在 UI 组件里合并。出售的 `A/E` 都来自权威 `maxQuantity`。数字草稿在 change/Enter 前允许保留；空值、小数、负数和越界值显示错误且不发 preview，第一次 Esc 恢复已提交值，不能在玩家按退格时立即跳回最小值或把 Esc
冒泡成关闭结算。

情报奖励按每个情报物品自身配置的 `maxvalue` 结算，不存在全局“四个”上限。`ItemUtil.planRewardAcquire/acquireReward` 在同一奖励批次内为重复情报共享剩余容量：可接受部分正常入账，超出部分按该物品非负整数 `price` 精确折算进金币；`price=0`
的剧情情报只截断并明确提示，不制造无价值拾取物。敌人掉落在生成时先分流一次，实际拾取时再复核并发占用；折算金币标记为 exact currency，不再经过随机转 K 点、等级或模式倍率。任务、成就与 `GrantItemEffect` 都必须走奖励入口。商城与合成仍使用严格容量预检，超上限交易/配方整体拒绝，
禁止通过购买情报套利成金币。

合成工作台使用独立 `crafting` domain 与 `CraftingTask`，不复用 inventory/NPC/KShop 的写协议。`_root.改装系统.加载改装清单(分类)` 只允许以 `source=world_crafting_entry` 发送
`panel_request panel=crafting initData.category`；Launcher/socket 不可用、发送失败或准入失败时必须可见且 fail-closed，不再加载 `物品改装界面` SWF。Host 与 AS2 对分类均固定白名单：
`铁枪会/属性武器/烹饪/化学生产/武器合成/饰品合成/进阶防具/基础防具/公社防具/黑白契约/插件合成/大学装备/书中配给`；Web 不能提交任意配方对象、物品名、材料数、价格、技能折扣或强化继承结果。snapshot 顶层 `gender:"男"|"女"` 是装备检视分支的权威值：AS2 从
`_root.性别` 规范化，Host 对缺失或非法值 fail-closed，Web 不从名称或素材反猜性别。

**适用场景**：配方预览、材料来源和原子提交。**当前权威**：AS2 计划/token 与 Host 回执校验。
**最小验证**：合成契约、focused 与材料 harness。**何时扩展**：来源或回滚变化时补库存、暂存、保存及实际失败恢复。

| Web cmd | C# action | AS2 handler | AS2 response task | C# panel_resp | JS handler | 写状态 |
|---------|-----------|-------------|-------------------|---------------|------------|--------|
| `snapshot` | `craftingSnapshot` | `CraftingPanelService.executeSnapshot` | `crafting_response` | `panel_resp domain=crafting cmd=snapshot` | `CraftingRuntime.RequestMux` callback | 读；配方目录 + 权威 gender + 当前余额/技能 + 单份可合成状态 |
| `materials` | `craftingMaterials` | `executeMaterials` | `crafting_response` | `panel_resp domain=crafting cmd=materials` | `CraftingMaterials` catalog callback | 读；材料字典目录 + 持有量 + 来源/用途计数 |
| `materialDetail` | `craftingMaterialDetail` | `executeMaterialDetail` | `crafting_response` | `panel_resp domain=crafting cmd=materialDetail` | `CraftingMaterials` detail callback | 读；材料说明、怪物/关卡来源与合成产物用途 |
| `preview` | `craftingPreview` | `executePreview` | `crafting_response` | `panel_resp domain=crafting cmd=preview` | 详情栏 callback | 读；接收 `craftCount=1..99`，重算总材料/余额/容量，投影材料 storage/output delivery，并铸 `craftToken + acceptedPlan` |
| `tooltip` | `craftingTooltip` | `executeTooltip` | `crafting_response` | `panel_resp domain=crafting cmd=tooltip` | tooltip callback | 读 |
| `setPlan` | `craftingPlanSet` | `ProcurementPlanService.setPlan` | `crafting_response` | `panel_resp domain=crafting cmd=setPlan` | 配方标记 callback | 写；exact `recipeId + plannedCrafts + expectedRevision` OCC，只写 `_saveExt.procurementPlans` |
| `commit` | `craftingCommit` | `executeCommit` | `crafting_response` | `panel_resp domain=crafting cmd=commit` | 提交 callback | 材料/背包/金币/K 点原子写；成功回显 exact `acceptedPlan` |

配方目录与材料档案使用两个密度偏好：`crafting-recipes` 首次默认完整，`crafting-materials` 首次默认紧凑。配方的 authored `recipeId` 是标记和冲减的唯一身份，产物名或 `recipeIndex` 不得代替。AS2 在 snapshot
中为产物投影背包/药剂栏/已穿戴/已解锁战备箱/收集品的持有量，明确排除仓库与锁定战备箱尾部；Web 只显示该投影，不扫描容器重算。右栏把需求等级、总持有与非零位置合并为一条元数据；装备默认强化 `+1` 及其分类 note 不重复呈现，只有 preview 的实际 `enhancementLevel>1`
才显示青色“强化 +N”，不得因此改变或反猜 AS2 强化继承结果。产物检视入口保留 68px 命中区但不绘制外框，内部普通或 layered 图标固定为 64px，避免共享商城图标默认尺寸造成双层小框。

`ProcurementPlanService` 是合成标记、进行中任务物资与跨容器缺口的唯一权威。它只聚合 `_root.tasks_to_do`，保留 submit/contain、情报保留和装备 `#`/`##` 语义，并区分真实尚需获得的 `obtainMissing` 与总量已足但需取回的
`relocateMissing`。采购 demand 同时精确投影 `equippedOwned / battleBoxOwned` 及两处各自的最高强化度；Host/Web 必须验证 `totalOwned = usableOwned + equippedOwned + battleBoxOwned`
和来源强化上限闭包，不能再由展示层把“装备栏或战备箱”写成模糊猜测。单件强化门优先提示从已证明满足门槛的战备箱装备取出，否则明确提示卸下已装备；多处共同满足时逐处显示动作与数量。材料行必须把它写成“合成前需要……”的前置条件，项目浮层同时说明这里只是指引、不会自动移动装备，不能把状态文案伪装成即时执行按钮。
NPCShop/KShop 只接收可选且封闭验证的 `procurement`；锁定/限购商品仍可显示原因，高亮不授权购买。详细决策、风险和 P1–P4 验收边界见 [合成工作台 P1–P4 ADR](../docs/合成工作台-持有量标记采购联动-P1-P4-ADR-2026-08-17.md)。

配方材料直达 NPCShop/KShop 分别使用独立 `open_procurement_shop / open_procurement_kshop / return_crafting_recipe` 路由，不与材料档案的普通路由混同，也不要求配方前置物存在于材料档案。Web 直接消费当前权威
preview 的精确来源；Host 以最新已采用 preview 建立 settlement lease；AS2 在点击时重新证明摩托车/越野车、stable recipe tuple、配方前置物 occurrence 与对应 raw/live catalog。装备前置物是合法输入，自行车不开放该路由。
Gold/K forward 分别为 exact 12/13 字段且不携 `materialSnapshotId`，因此点击不得额外请求 `materials/materialDetail`；普通材料档案→NPCShop 仍保持 v2 snapshot/source proof。成功后只定位高亮，不
synthetic click、不自动选购/加购/preview/commit；KShop 返回前保存既有购物车，保存失败则留在商城并允许重试。

配方材料如果本身是另一条合成产物，AS2 preview 必须为该 requirement 投影始终存在的 `craftingSources[]`，每项 exact `{category,recipeIndex,recipeId,title}`，顺序只来自 authored `_root.改装分类顺序`；缺
registry 时 fail closed，禁止从 legacy product map 或 `for-in` 猜顺序。Host/Web 对分类白名单、recipeId、索引、标题、重复 recipeId 与重复 occurrence 封闭验证。同分类扳手入口不发新 snapshot：清除本地筛选后直接选中、
滚动并聚焦当前 snapshot 中同时匹配 `recipeIndex + recipeId + output.name` 的卡；跨分类只复用现有只读 `snapshot` 命令，在回包精确匹配 `category + recipeIndex + recipeId + output.name` 后于同一
crafting instance 内切换。多生产者分别显示入口，不静默挑首项；两条路径都不自动合成、标记或回写存档。

Native HUD `MATERIALS → openMaterialUI → CraftingPanelService.openMaterialsPanel` 的相关导航由 Host 先建立独立 material wait 并生成 opaque `openRequestId`；AS2 对合法 token
把它原样回显到 `panel_request` 顶层，Host 只以 exact `{task:"panel_request",panel:"crafting",source:"nativehud_materials",initData:{view:"materials"},openRequestId}`
完成该 wait，随后重建固定 `{mode:"runtime",view:"materials",source:"nativehud_materials",debug:false}`，Web 进入 `crafting-materials.js` 的只读材料视图。合法省略 token 时，AS2 仍发送
ordinary Web materials envelope：它只在不存在 armed material intent 且不存在 material target-open wait 时准入；任一 wait 存在时，Host 拒绝 missing nonce 但保留正确 wait。显式畸形 token 才在
AS2 零发送；nonce-bearing wrong/near-match 则按当前目标失败处理。该入口不再设置旧 material-only flag、不打开旧 `物品与技能相关界面`，发送、准入或挂载失败时只明确报错，禁止保留 Flash fallback。目录复用
`ItemUtil.materialDict` 与现有材料注释，详情复用 `ItemObtainIndex`、`SynthesisIndex` 和敌人名称投影，分别呈现哪些怪物/关卡可获得以及材料会用于哪些配方/装备；Web 不扫描 XML、不推断掉率，也不新增平板电脑或巴别塔文档迁移范围。材料视图独立持久化
`cf7.itemgrid.mode.crafting-materials`，无偏好时默认紧凑 7 列图标格，完整模式恢复 2 列可读文本；切换须同步键盘列数并保持选择/焦点。顶栏共享帮助说明筛选、密度、来源/用途和方向键，不另造材料专用模态系统。

Crafting domain 不整体升版：`snapshot/preview/tooltip/commit` 继续只接受既有 v1 payload；只有 `materials/materialDetail` 接受 command-specific `payload.v=1|2`。v1 请求分别为 exact
`{v:1}` 与 `{v:1,itemName}`；v2 请求分别为 exact `{v:2}` 与 `{v:2,itemName,snapshotId}`。Host 以当前 exact crafting owner 的第一次合法 materials success 锁定会话版本；初始 v2 offer
只允许“完整合法的 v1 success”这一种兼容降级，锁定后禁止 v1/v2 摇摆。v2 catalog 建立 immutable `snapshotId` 与目录 proof，detail 必须同 owner、同 snapshot、同材料 identity，并与目录中的持有量、来源/用途计数和
occurrence proof 闭合；新 catalog 淘汰旧 snapshot，`stale_snapshot` 只属于 v2 detail。失败包保持 versionless exact `{success:false,error}`。owner 退休、断线或 `ClearPending()`
必须同时清版本锁和 snapshot session。v1 成功只进入 `legacy_limited`：Web 隐藏 taxonomy navigator 与 breadcrumb，不声称 authored `archiveOrder`、完整分类或分组 occurrence 语义。

v2 材料用途的 article 自身继续是只读内容，不设置 `tabindex` 或伪 action；每条 recipe occurrence 以独立真按钮“前往合成”进入导航，装备产物另有独立“查看装备”，一次激活只触发一个动作。每张配方卡采用与佣兵装备带一致的单行骨架：左侧产物图标/名称，中间完整显示
producer 投影的 `ingredients[] {name,displayName,icon,required,isQuantity}`，右侧是归属于该产物的动作列。材料预览沿用材料档案的直角格框、静态首帧与格内数量角标，但收成 23px 只读带；名称由完整 `aria-label` 和现有
tooltip 提供，当前材料另有描边，不显示重复“所需材料”标题，也不伪装成库存槽或新增 Tab 停点。当前 authored 配方最多 9 项材料，可在 1024 右栏单排完整显示；更窄宽度或未来更多项只允许材料带内部自然换行，不截断协议数据。历史 v2 若没有整个 `ingredients`
字段仍可只读回放。来源卡不再逐条重复概率/商店免责声明，只在“已发现来源”区顶部显示一次简短说明。两种动作都先留在 materials，以现役 `snapshot {v:1,category}` 做 fresh preflight，并绑定 exact crafting `panelInstanceId`、
lifecycle generation、Web-local recipe generation/callId、material `snapshotId`/intent generation、selected material 与 `{category,recipeIndex,productName}`。
fresh response 必须在同 category 中唯一命中 `recipeIndex` 且 `output.name===productName`；重复点击、切材料、刷新、rebind、close、send failure、timeout、

版本/category/product/index/唯一性漂移或迟到回包均保持材料页、显示可重试 inline error，禁止选择过滤后的第一条配方。成功的“前往合成”不调用 `Panels.open/onOpen/onRebind` 或普通 `refreshSnapshot`，而是在同一 owner
原子采用 exact recipe snapshot、清空查询/筛选/只看可合成，聚焦并滚入 exact 卡后才发 preview；原 `panelInstanceId` 与 `canReturnCharacterBuild` 能力保持不变。配方页的“← 返回材料”只在这个同 owner 跳转中出现，
busy/preview/reconcile/refresh 期间禁用，成功后用 stable `materialName` 重读并重选原材料；它不建立通用 panel history，也不新增 Host/AS2 command。“查看装备”只把 fresh `recipe.output` 与
snapshot authoritative `gender` 交给共享 EquipmentInspector，材料页不切换；关闭时仅在原按钮仍 connected 且属于当前 use 时恢复焦点。v1 用途不生成这两个动作。

基建材料继续以 `data/infrastructure/infrastructure.xml` 的 67 个需求 occurrence / 21 个 identity 与 catalog 的 `system:infrastructure_upgrade / 基建升级` exact set 为静态真源，
但单一标签不再承担详情体验。含该用途的 v2 detail 条件增加只读 `infrastructureUses[]`：snapshot 时从已就绪的 `_root.基建系统.nameList/dict` 冻结项目与 `Level[]` 物理位置，detail 时重读 live 当前等级，
只显示存档中已有自有键的已发现项目；XML `Level.id` 不参与等级身份。每项目按等级传输 `required/owned/missing` 与 `completed|current|future`，完成级缺口固定为 0，当前/后续缺口按 snapshot 持有量独立估算；Web
只重复显示需求角标与缺口状态，总持有量沿用详情标题，`owned` 仅保留用于校验与无障碍说明。专用动态卡替换重复的泛化“基建升级”行，卡片无按钮、无 Tab 停点，也不增加“前往基建”、panel owner、返回能力或载具门。

procurement journey 固定断言配方直达不发材料目录/详情预检、28px 单层材料/商店/合成入口，以及嵌套配方同分类零 snapshot 精确聚焦、跨分类 exact snapshot 切换；NPC 定向 journey 另覆盖 recipe-origin 精确定位与返回意图。这些仍只证明
mock-browser/Node closure，不代签真实 WebView2→Flash、游戏内 E2E、candidate、promotion 或部署。

同日 Agent Runtime 隔离候选只闭合到真实候选启动、存档进入、Materials 可见、WGC、受控输入、重启与恢复；旧 A5 固定坐标没有命中新配方/商店位置，因此该次功能旅程为 `candidate_executed / NOT_DEPLOYED / 旅程未闭合`，不是
`e2e_verified`。后续 P4 观感与操作按专题 ADR §6 的短人工旅程验收，不继续为一次性感知判断扩建坐标 runner。

材料→NPCShop 不升 Crafting/NPCShop domain，也不复用普通 panel mux：Web forward 是 dedicated flat exact
`{type,panel:"crafting",cmd:"open_npc_shop",callId,panelInstanceId,source:"crafting_materials",materialSnapshotId,materialName,shopId,catalogIndex}`，
reverse 是 `{type,panel:"npcshop",cmd:"return_crafting_materials",callId,panelInstanceId}`。Host 的 `MaterialShopNavigationCoordinator` 是唯一 transition
deadline/lease owner；它先取得 Crafting/Inventory settlement witness，再以独立 fid 调 AS2 `craftingMaterialShopAuthorize`，只接受 `material_shop_access_response` 对
current material snapshot、exact ItemObtainIndex occurrence、raw/live NPC catalog 的同一证明。成功才由 `PreparedPanelReplace/TryReplacePanelExact` 原子提交目标 admission
与源退休；pre-commit failure 保留源，post-commit target mount/lazy failure只 exact close target，不回滚或复活源。NPCShop initData 只携 Host 生成的 preferred index/name、return
capability 与可选 Character capsule；定位 highlight 与购买选择分离，禁止 synthetic click/自动 preview/intent/commit。locked/限购已满仍可导航，购买继续由 fresh NPC authority 阻断。显式 return
与普通 close 分离；普通 close exact 保留 `button|escape|backdrop|toggle`，Web 只在 Host exact close command 后退休 owner，绝不把 `postMessage` 成功当 close commit。

真实启动的 S9 只在
`craftReady/materialCatalogReady/itemDataReady/enemyPropertiesReady/legacyMaterialDictionaryReady/equipmentModReady/shopCatalogReady/kshopCatalogReady`
全部成功后构建 `ItemObtainIndex` 并执行 crafting rehydrate；`SynthesisIndex` 只在这份已冻结 crafting 数据上首次查询用途时按需构建。金币商店和 KShop 还必须分别具有非空 `_root.shops` identity 集合与非空
`_root.kshop_list`。对应失败原因固定为 `crafting_catalog_failed` / `material_catalog_failed` / `item_data_failed` / `enemy_properties_failed` /
`material_dictionary_failed` / `equipment_mod_data_failed` / `shop_catalog_failed` / `kshop_catalog_failed`。各 producer 的 failed flag 一旦置位不得被迟到 success 复活；空
manifest、解析异常、unknown schema、显式 v2 缺失 `shopId/catalog`、重复 identity、非对象 catalog，以及没有显式单店身份的 legacy 空 catalog 都必须失败关闭，不能仅凭容器 shape 推断 ready 或把半成品交给 S9。
唯一合法空目录是显式 `npc-shop.v2` 单店的 `catalog:{}`，用于保留已停用 NPC identity；它仍须通过 schema/shopId/duplicate guard，也不能替代 S9 的全局非空 identity 门。

Skill 使用独立 `skills` domain；每个业务 envelope 顶层严格为 `{type,panel,domain,cmd,callId,panelInstanceId,payload}`，业务字段只进 `payload`。Host 同时维护写水位与 trainer
active/candidate 清理 backlog，不同未发送 scoped cleanup 必须收敛 global cleanup：

| Web cmd | C# action | AS2 handler | AS2 response task | C# panel_resp | JS handler | 写状态 |
|---------|-----------|-------------|-------------------|---------------|------------|--------|
| `snapshot` | `skillSnapshot` | `SkillPanelService.handle("snapshot")` | `skill_response` | `panel_resp domain=skills cmd=snapshot` | `SkillCoordinator` callback | 读 / 显式 reconcile probe |
| `learnPreview` | `skillLearnPreview` | `handle("learnPreview")` | `skill_response` | `panel_resp domain=skills cmd=learnPreview` | preview callback | 读；签发单次 learn token |
| `learnCommit` | `skillLearnCommit` | `handle("learnCommit")` | `skill_response` | `panel_resp domain=skills cmd=learnCommit` | `SkillCoordinator` | 技能行 + SP 原子写 |
| `equip` | `skillEquip` | `handle("equip")` | `skill_response` | `panel_resp domain=skills cmd=equip` | `SkillCoordinator` | 12 槽写 |
| `unequip` | `skillUnequip` | `handle("unequip")` | `skill_response` | `panel_resp domain=skills cmd=unequip` | `SkillCoordinator` | 12 槽写 |
| `moveSlot` | `skillMoveSlot` | `handle("moveSlot")` | `skill_response` | `panel_resp domain=skills cmd=moveSlot` | `SkillCoordinator` | 12 槽原子移动 / 交换 |
| `setPassive` | `skillSetPassive` | `handle("setPassive")` | `skill_response` | `panel_resp domain=skills cmd=setPassive` | `SkillCoordinator` | 被动启停写 |
| `reorder` | `skillReorder` | `handle("reorder")` | `skill_response` | `panel_resp domain=skills cmd=reorder` | `SkillCoordinator` | 80 行顺序写 |

`switch_manage/switch_trainer` 是 panel-control，不进入上表的 AS2 业务闭环：固定 envelope 均为
`{type:"panel",panel:"skills",cmd,panelInstanceId,payload:{v:1,focusSkillKey}}`。Host 必须验证 exact top-level/payload 键集、当前 active skills 实例和 `SkillTask` 当前
view。trainer→manage 时 learnToken 失效，session 只暂存 Host，manage initData 仅投影 `canReturnTrainer=true`；manage→trainer 只允许这个派生实例，并从 Host 恢复 session，Web 不得上传
session。关闭/断线清理暂存能力，NativeHud manage 仍须通过真实 NPC `panel_request` 才能进入 trainer。展示复用保持窄边界：Skill 可用共享密度、`FilterNavigator` 按钮/计数/键盘、pointer drag 和 AS2 HTML
白名单注释 primitive；Skill 自建三组 direct facet，不使用物品 `branchTree`/面包屑，分类器、状态与 DOM class 均归 Skill，自始至终不得引入 inventory domain、AS2 facets 或 slot lease。

`snapshot` 下发配方索引、标题、产物展示投影、基础货币消耗、材料条数、`batchEligible`，并为每条配方增加 `canCraftOne + availability`；仍不把当前材料拥有量批量复制进最多 90 项的目录。Flash 对每条配方只构造一次 `craftCount=1`
的只读计划，复用与 preview 相同的等级、材料、货币与保守容量语义，但不做 `maxCraftCount` 二分探测；因此 snapshot 工作量被约束为“一条配方一次单份计划、零最大份数探测”。产物投影包含
`name/displayName/icon + majorType/use/actionType/weaponType`：`name` 只作物品/dressup manifest 身份键，`displayName` 只作玩家文案，`icon` 只作 Icons 资产键；三者不得互相替代，XML
源字段仅在数据解析层称 `displayname`。Web 复用共享 `ItemFilter` 在完整 snapshot 上做纯展示树筛选，筛选不改变稳定 `recipeIndex`；目录可显示状态标记、可合成计数和本地“只看可合成”，这些均为最近一次 snapshot 的引导信息，提交权威仍只来自随后
preview/token。选择单项后由 `preview` 解析 `#`（装备强化门槛 / 普通物品数量）、`##`（装备数量）和可选阶数，情报/图纸只门控不消耗。Flash 同时重算角色等级 + 逆向等级、铁匠 `max(0,1-level×0.05)` 双货币倍率、装备素材最高强化继承、余额和容量，
返回逐材料 `owned/required/enough/consumed/storageKind/craftingSources`、产物、调整后价格、阻塞原因、`outputDelivery` 与 `canCommit`。容量保持旧系统的保守语义：在扣素材前调用 `ItemUtil.require`，

不依赖“同笔消耗腾格”；这可能拒绝一个理论上可由消耗腾格完成的合成，但不会产生部分写。

材料 `storageKind` 必须来自本次真实扣料计划与物品 `type/use`；默认模式由 `ItemUtil.contain(requirements)` 提供，允许
`bag/drug/bag_and_drug/material_collection/information_collection/unavailable`。
显式 `useBattleBox=true` 才增加 `battlebox/bag_and_battlebox/drug_and_battlebox/bag_drug_and_battlebox`，Host 拒绝未 opt-in 却声称战备箱来源的回包；产物 `outputDelivery` 必须来自
`ItemUtil.singleRequire` 的真实能力，闭合 `available/storageKind/mode/physicalSlot/quantity`。AS2 不得按显示名猜测，Host/Web 也不得重算或补缺字段。只有可提交 preview 才携 `craftToken` 与 exact
`acceptedPlan {category,recipeIndex,craftCount,output,materials,outputDelivery,cost}`；Host/Web 对字段集、route、`outputDelivery.available === enoughSpace`、plan 与
preview 的深一致性 fail-closed，且 `storageKind=unavailable` 不得获得提交能力。Web 发 commit 前保留同一 acceptedPlan，成功回包必须逐字段回显相同计划，否则立即进入对账而不采用结果。

批量只对“堆叠产物且没有任何装备素材”的配方开放，装备产物、单 `#` 强化素材与 `##` 装备数量素材首轮都固定 1 份。`craftCount` 必须是 `1..99` 整数；`99` 是跨 AS2/Host/Web 冻结的单次原子提交协议保护上限，不是物品持有或配方玩法上限。消耗材料与金币/K
点按份数放大，其中双货币严格保持旧 Flash 语义，先对每份执行 `Math.floor(basePrice × 铁匠倍率)`，再乘 `craftCount`，禁止把小数余额写入存档或改成总价末尾取整。情报/图纸等不消耗凭证只检查原需求一次，产出总量为 `recipe.value × craftCount`。
Flash 用不超过 7 次二分权威探测计算当前 `maxCraftCount`，预览返回总数并把份数写入状态签名/token；Web 在同一条约 36px 的青色工具行呈现 `− / 数量 / + / 最大 / range`，不显示独立 `+5` 或重复的最小/中点/最大刻度，也不使用浏览器原生
number spinner；资源上限低于 99 时显示“可合成 N”，触及协议帽时才显示“单次最多 99”，Shift+方向键仍按 5 份步进。`data/crafting/化学生产.json` 原先 7 条手工“批量 ×10”重复配方已收敛为单条基础配方，由统一份数协议替代。

材料不足时 Web 可先用一次 `snapshot` 撤销当前 token，再在同一 Overlay 内切到既有 `workbench profile=battlebox`；玩家只能经 `domain=inventory` 的 lease/transaction 显式把装备或普通堆叠物品移回背包，未显式
opt-in 时合成服务不读取或扣减战备箱；勾选 `useBattleBox` 时按本节冻结的来源计划直扣，并保留失败回写与对账。工作台的“返回合成”只保留 category/recipeIndex/craftCount 作为 UI 意图，返回后强制重新 `snapshot + preview`；
同分类的展示筛选和“只看可合成”可保留，但不得携带旧 snapshot 或 token。收集品材料本就由 `_root.收集品栏.材料` 全局计数，不经过战备箱搬运。合成必须与商城/独立工作台同走全 anchor：`#panel-content inset:0`，内部 1024×576 `PanelScale`
 等比铺满；双栏采用同一宽左窄右语言（约 60:40）。KShop/NPC/合成目录的 `FilterNavigator` 统一使用 `visualStyle=catalog` 视觉契约，宿主只用 CSS 变量覆盖强调色，禁止回退浏览器默认白色按钮或复制专属按钮类。目录与详情继续使用浏览器原生滚动行为，但由
crafting CSS 统一窄轨皮肤与 `scrollbar-gutter`，不得改成 JS 假滚动条。

上述切换只是在 exact `crafting` instance 内挂载纯 Web 整理子路由：Host active owner、原 `panelInstanceId` 与 pause lease 始终仍属 `crafting`，不发送新的 `panel=workbench` open。
只有显式“返回合成”才恢复合成 DOM；普通关闭、Host close、lazy dependency 失败或 workbench mount 失败均关闭 exact crafting owner，不隐式返回或复活。独立 workbench 必须由 Host 分配有效 `panelInstanceId`
后才能挂载，缺实例 fail-closed；整理使用的 inventory lease 与已撤销的合成 token 不共享，但这不表示存在第二条 Host pause lease。

`equipment-inspector.js` 是 Web 内共享的只读装备检视层，`crafting-inspector.js` 只保留合成文案/兼容 API；两者不增加任何业务 cmd/action，也不进入 AS2 写路径。合成详情原图标与调制页顶部当前装备图标保留为主入口；
调制交换态仅在已经选定的目标摘要卡提供独立角标入口，不给材料、进阶、配件或交换候选目录批量加按钮。普通武器绘制完整装备 skin 且不带人物；刀类复合武器只按权威 `actionType` 分流，`双刀` 必须用 battle `兵器站立` 的真实 holder 同时绘制 `刀_装扮 + 刀2_装扮`，`疾影`
 必须同时绘制 `刀_装扮 + 刀3_装扮`。`刀1_装扮` 只是主刀的兼容别名，不能当副刀；即使两个 holder 指向同一 skinKey 也必须保留两个槽位，不能按素材键去重；不得因普通刀恰好存在 `刀2_装扮` 就误判为双刀。复合状态启用 strict fields，渲染闭包必须精确满足预期两个
holder，且 `missing=0 / failedImages=0`；素材缺任一部件、battle rig 漂移导致 holder 不再是 2/2、或任一图片失败，都须整组回退当前 `icon`，禁止退化成会误导玩家的单刀特写。防具只绘制当前权威 `gender` 分支的装备
fields（头部可带脸型承托，上装不补手、下装不补脚、手套不补前臂、鞋不补腿），不得借用异性分支；其他物品、dressup 缺失、当前性别分支缺失或纸娃娃图片加载失败也回退当前 `icon`，图标再缺失时显式显示缺图。首次主动打开才懒加载 dressup manifest；默认 185% 特写，支持

pointer drag、滚轮、键盘/按钮平移缩放、全貌/重置与纸娃娃动画及当前动态图标静态首帧暂停/继续；Canvas 动画按 24fps 限流，外层 PanelScale 改变后重采样 backing。替换 modal、换主装备/交换目标、切 operation、关闭 session/modal 或切
panel 必须销毁唯一 live renderer、RAF 与监听器。

调制检视的离线全量验收固定枚举 `data/items/*.xml` 的 1197 条原始武器/防具定义，禁止按 `name` 去重；稳定身份使用 `sourceFile + 同文件同名 occurrence`，原始 ordinal 只作诊断元数据。生产候选闭包为 1197 个当前图标基线 + 543
个武器商品图 + 男女各 552 个防具聚焦，共 2844 个逻辑候选；人类必须裁决 1749 个实际生产分支，其中 102 个为无性别图标回退（3 把弩 + 99 条颈部）。默认 185% 增益、9 双刀、9 疾影、男女分支、缺图与 holder 闭包先由自动门裁决；33 个真实动态分支只按
resolver 选中的装备 field/skin 递归识别嵌套时间轴，必须打开 production live renderer 后显式记录 `motionReviewed` 才能通过。决定同时绑定覆盖 XML/代码/实际素材字节的 `sourceDigest` 与覆盖候选 PNG、关键
metrics/gates/motion 证据的 `reviewDigest`；opener 还须逐字节复核 2946 个落盘引用，partial、陈旧、越界、缺失或哈希不符一律 fail-closed。该决定文件只作人工 QA 证据，不得成为运行时逐物品路由表。

只有可提交预览才签发 opaque 单次 `craftToken`，并把同次权威投影冻结为 `acceptedPlan`。`commit` 先消费 token，再按分类 + recipeIndex 重取配方，并比较配方签名、金币/K 点、等级/技能、背包/药剂栏 `mutationRevision`
与相关材料/情报/装备拥有态；任一变化返回 `stale_state` 且零写。复核成功后先备份四个容器与余额，`ItemUtil.submit` 扣材料、`ItemUtil.singleAcquire` 交付，交付失败则恢复容器/余额/dirty 状态；成功后才扣调整后的金币/K 点并标 dirty，
回包携带提交时实际接受的 exact `acceptedPlan`。内部 recipe/ref/备份不得进入 wire，token 在成功、失败或再次 snapshot/preview 后均不可重放。

`CraftingTask` 与 Web 均采用 `idle/write_pending/needs_reconcile`。Web 把每次成功 preview 保存为同 `category/recipeIndex/craftCount` 的 checkpoint：普通 preview
timeout/client_timeout/disconnected/畸形或未知非权威读错恢复 checkpoint 并继续可操作；stale/category/recipe/item/material/money/kpoint/inventory/level/batch 分歧先刷新 snapshot。
只有回包明示 `requiresReconcile/reconcile_required`，或已投递 commit 的 timeout/drop/disconnected/畸形结果才进入写对账；同步未投递的 commit 失败保持可操作，任何失败都禁止自动重放；合成的对账读必须是同一 recipeIndex
的结构完整 `preview`，因为它同时覆盖材料、余额、容量和产物状态，成功 preview 才解除 Host 写门。单独 `snapshot` 不足以证明具体配方资源状态，不得解除 `needs_reconcile`。

基地理发店使用独立 `hairdresser` domain，入口固定为 `基地场景合集` 中理发师 NPC → `_root.gameCommands["openHairdresser"]()` → 精确
`panel_request {panel:"hairdresser",source:"world_hairdresser"}`。该入口已冻结为 Web-only：命令缺失或 socket 发送失败均 fail-closed，不再加载旧 UI。旧 `理发店界面 / 发型TAB` renderer、实例、
linkage 与主 XFL 的 `改变发型 / 预览发型 / 恢复发型` 已退役；新建角色流程中的男女默认发型 writer、8 个 `界面-发型选择[1-4]` 控件及 2 个 `控制值="发型"` 绑定不属于理发店 renderer，继续保留。P0-F F3 关闭当时的冻结候选证据严格为
`e2e_verified / NOT_DEPLOYED`，不得改写为当时已经部署；其后独立完成的 v2 promotion 与标准入口复读已将 2026-07-24 冻结正式身份推进到 `standard_entry_verified`。

| Web cmd | C# action | AS2 handler | AS2 response task | C# panel_resp | JS handler | 写状态 |
|---------|-----------|-------------|-------------------|---------------|------------|--------|
| `snapshot` | `hairdresserSnapshot` | `HairdresserPanelService.handle("snapshot")` → `executeSnapshot` | `hairdresser_response` | `panel_resp domain=hairdresser cmd=snapshot` | `HairdresserRuntime.RequestMux` callback | 读；`gender/face/currentHair` + 77 行权威目录 + 可选 `portrait` 装备投影 |
| `commit` | `hairdresserCommit` | `HairdresserPanelService.handle("commit")` → `executeCommit` | `hairdresser_response` | `panel_resp domain=hairdresser cmd=commit` | 提交 / 对账 callback | 写；发型 root + live actor 刷新 + dirty mark |

AS2 从现役 `_root.发型库 / 发型名称库 / 发型价格` 三数组逐行投影 `{identifier,name}`，必须保持 77 行源顺序和重复项，不按 identifier/name 去重；长度不一致、空标识、非数值价格或任一非零价格均整体 fail-closed。snapshot 的
`gender/face/currentHair` 是权威文本；Web 不反猜二值性别，renderer 无法识别时只显示可读降级，目录和提交仍可用。snapshot 另携带可选顶层 `portrait`：`{equipment:{槽名:物品名},hair,face}`，槽名 ⊆ 整形同款 11 槽白名单、
物品名 1..160、hair/face 0..160 镜像 `_root.发型/_root.脸型`；actor 不可用时 equipment 为空对象且不新增失败分支。Host 在 portrait 缺失时保持兼容放行（旧 asLoader），存在时按整形同款形状严格校验，不合格即
malformed_response。发型选择只在 Web 内以既有 `DressupDollRenderer` 预览脸型/发型，使用 strict fields、非动画且光头项只渲染脸型；预览、取消、X、ESC、backdrop 和 close 都不写业务状态。

commit 只接受 `{v:1,hairIdentifier}`，不接受价格、货币、backend preview、execution token 或任意 catalog 行对象。AS2 每次重新解析当前免费目录，并在写前一次性确认目标存在、root actor、live actor、
存档对象与装扮刷新方法可用；全部前置条件通过后，顺序固定为 `_root.发型` → live actor `发型` → `gotoAndPlay("刷新装扮")` → `_root.存档系统.dirtyMark=true`。它保持现役免费语义，不扣 K 点/金币，也不新增自动存盘命令。Web 收到字段完整且
`currentHair` 精确等于本次选择的权威成功回包后，必须立即复用正常 `requestClose()`：当前 Web session 只关闭一次，Host 继续独占 pending 清理和游戏焦点恢复。确定失败保持面板可操作；未知结果仍在当前面板读取 fresh snapshot 并显示
applied/not-applied，不用延时器猜成功，也不因普通重开 snapshot 自动关闭。

`HairdresserTask` 直接组合同一 `PanelPendingCallTracker<TContext>`，只在领域内维护 `idle/write_pending/needs_reconcile` 和期望发型。确定成功或确定失败恢复 idle；已投递 commit 的 timeout、
send-false、断线、畸形或未知回包进入 `needs_reconcile`。随后只准发新鲜、结构完整且越过在途写的 snapshot；若 `currentHair` 等于期望值则记为 applied，否则记为 not-applied，两种都可解除写门，任何路径都禁止自动重放 commit。Web
仍用共享 `PanelRequestMux` 做 generation/session 隔离；生产 PanelHost close observer 同时显式调用 `HairdresserTask.ClearPending()`。若关闭时已有 commit，clear 只终结 transport
pending 并保留领域 `needs_reconcile` 与期望发型；重开再以 post-unknown fresh snapshot 收敛，旧 commit 回包不得复活，也不得跨会话保留选择或重放写。

资源 lease 与交易计划 token 必须分开治理。`slotLease` 是 inventory 资源的 OCC 版本：同一 `ArrayInventory` 实例、同一 `mutationRevision`、同一槽位引用与确认指纹上的重复 snapshot 必须返回同一 opaque lease，
纯读不得调用全局 session reset 或使其他面板刚取得的 lease 失效；snapshot 同时回显 `containerVersion` 供诊断。任一真实容器写入推进 `mutationRevision`，容器替换、引用/数量/名称/强化/进阶/插件/更新时间变化也必须使旧 lease 返回
`stale_state`。NPC 材料/情报的 collection lease 同理：同商店、同 view/key/count 的重复读保持稳定，切换商店、键消失或数量变化才轮换并清理旧映射。`tradeToken` / `checkoutToken` / batch token 是一次性交易计划，
显式重同步或一次提交尝试后仍须失效，不能为了“稳定 lease”改成可重放。

战利品箱（`LootContainerService`）的 `slotLease` 自 2026-09-03 起与上述 inventory OCC 规则分开治理：它只绑定槽位内容身份（物品引用 + 签名指纹），不再绑定容器级 `mutationRevision`；同箱兄弟格领取后，未动格租约在后续
snapshot 中保持字面值稳定，这是 Web 批量部分成功证明（`loot-state.js` `_claimBatchProjection` 要求幸存格租约等于领取前冻结值）可证的前提。容器级并发失鲜由 `expectedContainerVersion`（对照
`getMutationRevision()`）与 `expectedAuthorityRevision` 各自承担，租约不再重复承担；被领取格内容变化仍轮换其租约，生命周期围栏（开启/挂起/恢复/终态/transport detach）仍全量失效全部租约。
装备箱物化（`LootMaterializationPlanner`）与关卡结算奖励物化（`StageRunSession.materializeRewards`）同时接入情报持有上限分流（`ItemUtil.planInformationAcquire`，与敌人地面掉落同一语义）：已达 `maxvalue`
的零价剧情情报不生成、槽位留空，部分剩余容量按剩余量截断，非情报规则不受影响；结算侧 `remainingRewards` 只按实际生成物品计数，被截掉的掷骰计入 `rewardRollOmissions`。

装备调制的 Web 组合遵守同一边界：顶层固定为“强化度 / 交换 / 进阶 / 配件”四栏，wire 为 `enhance/convert/install_tier/install_mod/replace_mod/detach_mod/detach_all_mods` 七类 operation。旧
renderer adapter、`executeLegacy` 与 Host 的 `legacy_equipment_tuning/migration_paused` 专项均已删除，不存在第二条同步提交入口。成功 snapshot 顶层必须携带规范化 `gender:"男"|"女"`；AS2 由
`_root.性别` 生成，Host 对缺失/非法值以及 commit 内嵌畸形 snapshot 一律 fail-closed，Web 不猜默认性别。AS2 只有在 `item.getData().data` 自有 `modslot` 且该值为有限非负整数时，才显式投影
`snapshot.equipment.modSlotCapacity`；字段缺失、NaN、正负 Infinity、负数或小数都省略。Host/Web 只消费当前 snapshot，不读 stale `_sourceItem`、不设默认值，也不施加 3 槽上限；installed 大于 capacity
必须把整份容量投影视为畸形。强化度只把本地最终目标交给 AS2 preview/token，动态上限与永久 `hardMaxLevel=13` 分开，封顶态不得构造 `+14`；交换候选由 inventory coordinator 按 source 精确 `majorType+use` 做独立只读
projection，不改写左栏窗口/筛选/面包屑，AS2 继续保留 no-op 与 lease 二次防线。候选 tooltip 只接受 `introHTML/descHTML/itemType/itemUse/text` 分段，旧合并 `html` 兼容字段已删除，也不得与浏览器原生 `title` 竞争。

配件目录复用“档级 / 用途 / 定位 / 状态”树；`replace_mod` 在一次 preview/commit 中原子返还旧件、扣新件并写最终配置，安全/快速偏好只能影响是否在严格无连带单件操作后自动提交，不能增加 wire 或绕过 `beginExternalWrite`。commit 的
busy/write capability 必须覆盖 inventory refresh 整段；刷新 settle 前不得换装备或发新 snapshot。紧凑候选保持 `48px` 格、`40px` 图标、`4px` 间距，1024×576 下 25 项无需滚屏；决策区信息量固定，reduced-motion
使用静态首帧。当前 Character Build 还能从已穿戴或候选装备进入同一 tuning writer，并由 loadout external-write/reconcile 门收束。自动门以 [testing-guide.md](testing-guide.md) 的当前 runner 为准，
不在本文冻结早期 per-viewport case 数。数量字段（snapshot `materials[].count`、候选 `owned`、preview/commit `materials[]` 的 `before/delta/after`、`materialShortage` 的
`required/owned/missing`）统一为 `0..9007199254740991`（2^53-1，AS2 Number 与 Web 安全整数的共同精确边界）的精确整数，Host 以 64 位读取；等级/索引/revision/slot/epoch 仍保持 32 位 int，不随数量合同扩位。
被 DictCollection 隔离的非法旧值（超限/小数/NaN/Infinity/字符串）在 AS2 snapshot/preview 以 `material_quantity_quarantined` fail-closed 并逐字段输出可定位诊断，不静默投影为 0，也不截断、取整或删除原值。

2026-08-29 起，Equipment Tuning 把“调制后最终态”作为正常玩法写入不变量：背包装备仍可提前进阶并保留高于玩家等级的物品；`sourceKind:"loadout"` 的任一非 no-op preview/commit 必须用传入的 after value 重算完整有效数据，
并要求其有限有效等级不高于 `_root.等级`，否则返回 `level_locked` 且装备、材料、revision 均零写。所有调制写还必须满足 after 的有效 `modslot` 为有限非负整数且已装配件数不超容量；`replace_mod` 必须先拆目标及冻结的一跳依赖，再用拆件后 probe
的有效数据校验候选，after projection 也必须从 after value 重算，不能沿用替换前容量。该门只约束新的调制写，不改变 SaveManager/Character Build 的存档加载、迁移或自动卸装行为；既有手改/测试污染存档原样保留，
但不能再经正常调制流程制造新的超等级或超槽已穿戴状态。

独立装备调制 opener 已采用现役 B2 合同。Host 的固定命令 `EQUIPMENT_TUNING` 只能发送
`openInventoryWorkbench {profile:"battlebox",view:"tuning",source:"nativehud_equipment_tuning",openRequestId:<opaque tuning.open.*>}`；nonce 由 Host 独占生成，
并与本次 generation、打开前 active panel/instance 基线、PanelHost admission 和 navigation lifecycle epoch 绑定。AS2 只允许上述精确 tuple 原样回显 nonce；Host 只消费 exact 五顶层键
`{task:"panel_request",panel:"workbench",source:"nativehud_equipment_tuning",initData:{profile:"battlebox",view:"tuning"},openRequestId}`，其中 `initData`
恰好两键。任何携 exact source 或 `tuning.open.*` token 的形似请求都必须先进入 tuning validator；missing/extra/wrong-layer/near-shape 不得回落 ordinary workbench open。
`nativehud_equipment_tuning` 缺 nonce、近似 source/profile/view、额外 initData 字段、nonce 携带错误 panel，或任意非该合同的 nonce 都必须清除当前 wait 且零打开。Host 只消费一次完全匹配且仍处于同一
admission/lifecycle 的回显；timeout、send-false、active/pending 竞争、queued/reserved 状态变化和迟到回显均 fail-closed。wait 已成功消费后的重复 exact echo 只有在 nonce 仍等于最近一次成功 native
opener、当前 active panel 仍是 exact `workbench`，且 `EquipmentTuningTask` 仍绑定该活动实例时才静默忽略；缺任务/未绑定、实例变化、关闭/切换、lifecycle 清理或不同 nonce 仍返回“已处理或过期”，不能用宽泛 active-tuning

判断吞掉真实 missing preflight。成功态固定为 standalone workbench tuning，不带 `returnTo`；同一 workbench 实例内可在 tuning 与 battlebox storage 本地切换，普通 Close/Esc 返回游戏。
`agent_control` 是另一个固定、nonce-free 的可信诊断入口，必须经过 shutdown admission。旧 `legacy_equipment_tuning` source、迁移暂停分支与专项 validator 已删除；任何陈旧请求都不能借 B2 合同或 ordinary
workbench 路径打开面板。

`PreparationNavigationV1` 仍是 Host-owned 的原子 presentation 总门：代码默认与配置缺失时为 `true`，Native/legacy launcher toolbar 使用“游戏 / 整备”分组，装备调制与战备箱共用 `questProgress > 13`
的可用阈值；显式 `false` 或配置项存在但不是合法 bool 时，必须成套恢复旧 toolbar/header exact-set 与 `returnFocusAction:"skills"`，不能形成半套 IA。该 off 路径只切换导航 presentation/focus，不放宽上述 B2
nonce/admission 合同，不授权 Web 传入任意 destination，也绝不恢复仓库、构筑、调制、技能教师、合成等已退役 AS2 全屏 UI；这些入口始终 Web-only fail-closed。

workbench 的 `close` 与调制业务 envelope 使用同一实例边界：Host 必须校验严格四字段 `{type,panel,cmd,panelInstanceId}`，且请求 `panelInstanceId` 精确等于当前活动 workbench 实例后，才能撤销调制 session、
发送 `webPanelUnpause` 或关闭 PanelHost。旧实例迟到的 close、缺实例和额外字段一律拒绝，禁止拿 Host 当前实例替客户端补盖章。

KShop `bulkQuery.catalog[]` 与 NPC shop `snapshot.catalog[]` 的自动分类投影固定包含 `majorType/use/actionType/weaponType`：它们分别来自物品现有 `type/use/actiontype/weapontype`，
Web 只据此建立 `大类 → use → 武器子类` 的互斥浏览树，不读取 XML 文件名、不复制物品定义。KShop 另保留 JSON entry 的 `type` 作为策划专柜名；NPC 人工 `layout.sections` 作为同等的策划专柜来源。两者都以“类别 / 专柜”两个一级入口并存，
专柜不得覆盖或伪装成自动物品大类。NPC 未配置 sections 时只呈现自动类别；未知自动字段只能进入“其他”，不得过滤掉商品。以上展示投影不参与价格、购买落点、可售性或提交复核。

NPC 商店只在主界面维护待购/待售意图。鼠标首次单击先显示候选选择，独立操作消费该选择后才修改草稿。双击丢弃候选，保护开启时保留原清单、聚焦和未变更的确认报价。键盘激活直接生效。

购买保护开启时先确认品名与数量。购买和出售保护独立保存，分别阻止本侧右键与双击快捷交易。快捷交易每次只处理一件，改价时单独确认，不占用清单的确认按钮。

主界面把 `{catalogIndex,quantity}` 与 lease-bound sale source 交给 `tradePreview`。精确出售使用 `scope=slot + quantity`；同名批售只允许背包 seed lease
+ `scope=same_name,policy=plain_only`，物品名、匹配范围、合格实例与强化/进阶/带插件保护数量由 AS2 扫描，Web/Host 不接受客户端 itemName 或价格。AS2 必须在批售展开后再按真实 `entry.identity` 全局去重，
禁止同名批售与逐格出售重复结算同一槽；多个售出装备返还的同名插件必须先聚合数量再交给 `ItemUtil.acquire`。不可堆叠装备复数采购在 AS2 计划中展开为多个 `{name,value:1}` 独立实例，禁止把数量塞进单件装备的强化值；预览逐行返回
`purchaseLimit/maxAffordable/maxByCapacity/maxPurchasable`，整单返回 `requiredSlots/availableSlots/missingSlots`。价格、口才折扣、情报门槛、可售性、买入真实落点、容量与最终金钱变化全部由 AS2 重算。

紧凑与完整布局都可在底栏为背包普通装备切换“同名全售”和“只售此格”。完整布局保留卡片快捷入口。新批售组采用玩家选中的物理格和槽位凭据。切回单卖只允许原格及原凭据。整理背包后同名组可重绑，若原格失效则只提供“取消全售”，由玩家重新选格。切换范围会作废已有报价。核价前分别显示逐格件数与批售组数，核价后按权威明细汇总实际件数。

同名全售按起始格返回一行汇总，不能用起始格的单件投影比较展开数量和小计。普通行仍须按来源、范围、物品、数量和可比小计逐行核对。开启出售保护时，普通行未知售价须在主界面确认；关闭后允许按核价直接成交。改价仍须确认。修改清单、新核价尝试（含失败的快捷操作）或刷新会作废旧报价。

预览返回 opaque `tradeToken`、权威明细、买卖总额、预计余额与阻塞原因；`tradeCommit` 在同一次事务中复核余额、商品、引用、普通装备保护条件、槽位、数量和价格，允许所选售款抵扣购买，也允许售出腾出的背包格被同笔购买使用。令牌单次消费，提交失败不得留下部分出售；内部
inventory/ref 不得进入 wire。旧 `buy/batchPreview/batchSell` 只保留 Flash 兼容入口，其中 legacy `buy` 装备仍限单次 1 件；新 Web 不调用。ordinary `sell` 已在 A3 从 contract、Web allowlist、

Host resolver 与 AS2 registration 完整退役，普通精确出售只走 `tradePreview→tradeCommit`，不得恢复同名写面。`NpcShopTask` 与 Web 均采用 `idle/write_pending/needs_reconcile`：超时、断线、发送失败、
未知结果或畸形写回包后只准新发结构完整的 snapshot 对账，绝不自动重放 `tradeCommit`。Host 将畸形回包规范化为 `error=malformed_response, requiresReconcile=true`，旧 snapshot 回包不得解除仍在途的写门。

`inventory_full` 时可从商店顶栏进入嵌入式“背包—战备箱”整理子路由，但不得给 `npcshop` 新造库存写协议：它必须复用 `domain=inventory` 的 `InventoryCoordinator`、slot lease、`autoTransfer(mergeThenEmpty)`
与战备箱剧情可访问容量。NPC 每次打开、fresh owner/rebind/restart 与成功提交后的刷新都必须由同一 coordinator 实际调用共享 `readPhysicalInventorySurface`：首批固定请求背包 `offset=0/limit=50/filterKey=all`
 与战备箱 `offset=0/limit=100/filterKey=all`，再按 `A∈{0,40,…,240}` 补 `100/100`、`200/(A-200)`；每个 Host response 只允许
`{success,v,sessionNonce,snapshots,type,domain,cmd,callId,panel,panelInstanceId}` 十键且同阶段 owner、nonce、metadata、epoch、version、facets 一致。UI 可只投影背包 50 格和战备箱前
40 格，但完整 raw windows 与 gapless merged `50+A` receipt 必须保留给后置写后/重启取证，不得用当前筛选页替代全物理面。返回商店前分别刷新 NPC collection 状态与 inventory 背包窗口，再以 inventory 背包 + NPC
material 组合视图按真实槽位/名称重绑仍存在的待售意图，下次点击“完成交易”时重新 `tradePreview`；已移动且无法安全重绑的精确待售项必须移除并提示。采购意图以稳定 `catalogIndex` 保留。首轮不支持直接购买到战备箱。

`_root.UI系统` 是跨帧共享服务命名空间。任何后置 UI 初始化都必须使用 `_root.UI系统 = _root.UI系统 || {}` 或只补具体成员，禁止 `_root.UI系统 = {}` 整对象重置；否则会静默抹除早期注册的 Panel 服务，表现为 Host/Web 面板已打开但
snapshot 永不回包。迁移新增早期服务时，TestLoader 必须按实际 include/帧顺序加入“后置初始化后引用仍相同”的回归断言。

snapshot 请求的 `filterKey=all|weapon|armor|consumable|material|other` 由 C# 严格枚举后交给 AS2；带 `filterSpec` 时 Host 与 AS2 都必须校验映射一致（`collection → other`，其余 major 与
`filterKey` 同名），禁止接受“回显武器路径但实际走 all 分支”这类矛盾请求。AS2 必须扫描容器权威范围再分页，返回匹配项 `viewCapacity`、真实 `physicalSlot` 与 slot lease，禁止 Web 只筛当前页。背包、仓库和战备箱共用权威树筛选与权威整理组件；
目录与背包的 Web 交互统一为行内单层 drilldown，武器不得截断 `use → actionType/weaponType` 第三级。纯 Web `displaySort` 已退役，未筛选窗口保持 `physicalSlot` 顺序，真实重排仍只经上述写闭环。
`filterFacets/filterItemCount` 缓存以 `ArrayInventory` 实例引用、容器单调 `mutationRevision` 与 `accessibleCapacity` 做 O(1) 命中校验；`add/remove/addValue/setItems` 与三个
transaction 写入口成功后必须推进版本，失败写入不推进，禁止退回每次 snapshot 全前缀逐槽引用扫描。inventory-domain 仍主动删除受影响缓存，确保拾取、购买、出售与跨容器移动后不会返回陈旧分类。战备箱 snapshot 同时返回物理 `capacity=400` 与剧情权威
`accessibleCapacity=0..240`、`pageSizeHint=40`；Web 分页与筛选只允许使用可访问前缀，`sortAndMerge` 也只重写该前缀并逐槽保留 240..399 锁定区。剧情可访问容量只由 AS2
`InventoryPanelService.getAccessibleCapacity` 持有；旧 Flash `计算战备箱总页数` 适配器已删除，禁止在 JS/C# 复制主线、挑战或基建解锁公式。

`autoTransfer` 不接受目标槽位：Web 只提交 lease-bound `source`、`targetContainerId`、固定策略 `mergeThenEmpty` 与用于回显/重铸 lease 的当前 `windows`。AS2 在目标完整可访问范围内先找同名数字堆叠、再找首个空槽；
目标已满时保持来源与 dirty 状态不变，绝不自动交换异类物品。`windows` 不能影响实际落位，也不能把仓库强制跳到真实目标页。`warehouse` 与 `battlebox` profile 都提供“批量存入/批量取出”：开启后普通点击只暂存最多 50 个格，重复点击取消，
显式“执行转移”后再依次调用既有 `autoTransfer` 并严格单飞；`Ctrl+单击` 保留为单件立即转移。任一超时、断线、stale 或不确定提交必须停止余项并对账，不重放未知写入。storage/tuning/build 共用同一个标准 `HelpAction`，按当前 view 动态解释精确放置、
拖拽、Ctrl 快移、批量暂存/执行或调制/构筑规则；不得重新在子标题中并列第二个帮助按钮。

世界内入口统一调用 AS2 `openInventoryWorkbench({profile,source})`，发送 `panel_request panel=workbench initData.profile`；C# `LauncherCommandRouter` 再做一次
`warehouse|battlebox` 白名单并重建固定 runtime initData。XFL 不得直接传 `containerId`、容量或任意 `initData`。宿舍入口在 Launcher 不可用、发送失败或准入失败时必须显示“仓库面板暂时不可用”并 fail-closed，不再
attach 或跳回旧 Flash 仓库 MovieClip；真实仓库不得重新暴露给商城或通用 HUD。

检查点：

- Web `cmd` 必须进入 `WebOverlayForm.HandlePanelMessage` 的 case 列表。
- C# Task 的 action 字符串必须与 AS2 `gameCommand` 分发一致。
- AS2 `task` 回包名必须与 `TaskRegistry` 注册名一致。
- C# 回包必须恢复 Web 原始 `callId`，不能把 Flash 内部 `fid` 泄漏给 JS。
- JS callback 必须在成功、失败、关闭时清理 pending / busy 状态。

战宠与佣兵迁移暴露过两类典型断链：Web cmd 没进 `HandlePanelMessage` 导致静默丢弃；AS2 委托其他 service 后回包 task 名不匹配导致 tooltip / 写操作永远收不到响应。新增 panel 时优先防这两类问题。

Equipment Tuning 的 inventory 交换 preview 目标必须是 exact `{sourceKind:"inventory",containerId:"背包",slot,expectedLease}` 四键对象；缺键、多键、错误容器或 stale lease 一律 fail
closed。单件快捷的即时反馈只允许先行投影 `aria-busy` 与 `preview_pending → write_pending → committed_syncing | uncertain` 阶段，不得乐观改写背包数量、snapshot、lease、token 或权威插件槽，也不得排队/重放
mutation。commit 成功后先采用 Host 已验证的 `response.snapshot`，但 inventory external-write lock 必须持续到 fresh inventory refresh 完成；refresh source ref 与已提交 tuning
snapshot 精确一致时直接收敛并省略冗余的第二次 tuning snapshot，否则进入 fresh read/retry/reconcile。该路径由 feature-local write-lifecycle 叶子封装，不扩成跨领域 optimistic store。

### 2.1 历史试验边界

地图资源箱 S0 无奖励试验、双 marker/dev gate、专用 AS2 socket bridge、Host coordinator 与 Web bootstrap/adapter/wire 已从源码、专项测试和发布资产要求中物理删除。普通 Lockbox 小游戏保持独立；未来开锁玩法必须另立协议与
ADR，不得恢复 dormant S0 或插在真实 loot authority 前面。退役原因与不可恢复边界见 [S0 墓碑 ADR](../docs/地图资源箱-S0无奖励编排-ADR-2026-07-17.md)，实现细节只从 Git 历史追溯。

### 2.2 地图 loot 单一权威护栏

- AS2 `LootContainerService` 是奖励、inventory、journal、revision、lease 与终态的唯一权威；Host 只做严格信封、exact binding、串行和 panel 生命周期，Web 只发意图。
- 地图箱 `panel_request` callback 按 `queued / definite_rejection / definite_no_send / delivery_uncertain` 四类裁决。只有 exact queued ACK 升格 accepted；
  明确拒绝或明确未发送可以直接恢复，timeout、send exception、socket closed、畸形或未知 ACK 必须先冻结 authority、退役当前 XMLSocket source，再复用既有 socket-detach causal proof 收束当前 `openAttemptSeq`
  。retired source 的迟到 `onData/onClose` 按对象身份隔离；这不是第二套恢复状态机，完整 wire 只在 S1/S2 ADR 维护。
- 正网格的初次、重开、mount、navigation 与 socket 故障统一保留同一 inventory/anchor 并收束到 `LOOT_SUSPENDED`，空箱为 `CONSUMED`，anchor 失效为 `EXPIRED`；未完成 journal/effects/proof 时保持
  `LOOT_COMMIT_PENDING`。
- claim/close 的未知结果只允许 causal query，不得重放写；普通满包只在同一 loot panel、同一 instance 内进入 organizer，返回前必须取得 fresh `LOOT_ACTIVE` snapshot。
- Flash 网格 renderer、claim-only adapter、observer recovery、按地图 rollout 与失败后地面掉落均不是恢复路径。发布事务回滚只处理 runtime 字节原子性，不得恢复上述实现。
- wire shape、状态机、不变量和当前证据只在 [S1/S2 ADR](../docs/地图资源箱-S1S2真实战利品容器与Web双栏-ADR-2026-07-18.md) 维护；命令与人工矩阵只在 [testing-guide](testing-guide.md) 维护，

  本通用迁移文档不复制动态计数或历史哈希。

### 2.3 地图资源箱 S1/S2 全正网格 Web-only 路由（2026-07-22；已冻结）

维护者已批准 `APPROVED_S1_S2_ALL_POSITIVE_GRID_WEB_ONLY`：旧语义中所有正整数 `row/col` 都是 Web intent，由 `InteractionHandler → LootContainerService.beginMapChestOpen` 在 kill
前统一 reservation。这里的“所有”以 `BoxInteractionArbiter` 已通过六个资源箱 preset 完成**箱体领域准入**为前提；该白名单只防止投影召唤器等非箱元件因带有 `row/col` 被劫持，不是 Web rollout/shape 白名单，也不得扩大。进入箱体领域后，
`1×1` 有效，当前能力上限为 `col<=8 && row*col<=64`；超界或畸形尺寸 fail-closed，不 kill、不滚奖、不显示 Flash UI。只有精确 `0×0` 的 direct 箱继续地面掉落；负数、单边零、混合或缺字段全部拒绝。箱型名与当前恰有的
`2×4 / 4×4 / 4×8` 不参与准入后的 Web 选择；生产 XML 和运行时都不再使用 rollout marker。

中央路由替换“正常交互 → 箱体结束时间轴 → Flash 网格 UI”。实际发布的地图元件 XFL Include closure 中，六个 canonical 箱体 symbol 都只调用统一根开启回调；所有可攻击且具有“破碎”标签的箱都必须在该标签帧调用统一破碎回调；本轮已补齐装备箱和生存箱原先缺失的
callback。破碎路径没有自身 opening reservation，所以继续直接地面爆落且不得请求 Web；break guard 只在正在破碎的 exact target 已有 reservation/materialized/active/suspended/pending authority
时截住重复奖励，另一 target 的合法 authored break 继续 direct drop，unsupported shape 始终 fail-closed。Host/Web wire、panel ID 与 inventory mux 不变；恢复契约改为 Web-only：初次、
重开与断线故障保留同一 inventory/anchor 并进入 `LOOT_SUSPENDED`，空→`CONSUMED`，anchor 失效→`EXPIRED`，未收束 journal/effects 保持 `LOOT_COMMIT_PENDING`，绝不调用 Flash renderer。

静态门全量审计所有真实箱体声明、item catalog 闭包、难度 `CaseSwitch`、概率/总数和容量边界，并解析地图元件 `DOMDocument.xml` 的真实 Include closure：六个 canonical 箱体 linkage 必须唯一、统一初始化与开启回调、破碎拓扑符合资产语义，
且旧 renderer/旁路不得进入发布闭包；不再把易漂移的时间轴帧号当准入条件。`最小数量/最大数量` 只有同时缺省才按明确默认 `1/1`；单边缺省或显式坏值在 Web、精确 `0×0` 直投与攻击破碎三条路径上都 fail-closed。准确计数、产物哈希、candidate identity、
promotion 与当前剩余门统一维护在专题实施与验收基线，不在本 canonical 迁移规范复制动态快照。

实机采用“静态全量 + 代表性人工”，不造 9 站、不逐图重复战斗。集中场只验证装备箱正常领空、生存箱满包 organizer、保险箱 suspend/reopen，以及装备箱与生存箱各一次攻击破碎；若现场已有 direct 夹具可顺带目视，但不单独为它打一轮战斗。能力边界、物品目录、数量默认、
材料/普通物品/情报及容量组合由自动门和克隆存档覆盖。人类只负责真实互动、确认 Flash 网格 UI 始终不出现、焦点/键盘手感与破碎观感；fixture 安装恢复、身份/日志/数值对账和冷启动回读自动化。

### 2.4 跨层契约与交互生命周期（2026-07-22）

NPC/KShop/Crafting/Hairdresser/Settings 的唯一可执行登记表为 [`launcher/contracts/panel-contracts.v2.json`](../launcher/contracts/panel-contracts.v2.json)。v2 把
`(wireDomain, cmd)` 冻结为全局唯一命令身份，并逐命令记录 cmd→全局唯一 AS2 action、`query|transaction` capability、read/write access 与唯一 `businessDecisionOwner=as2`；`query` 只能 read，
铸造/消费短期计划的 preview 则保持 `transaction + read`，不能按 access 误降成 query。domain 的 nullable `flashCommandHandler` 只表达现役 wrapper binding：
NpcShop/Crafting/Hairdresser/Settings 记录精确 delegated `handle` receiver，KShop 以 `null` 明确保持 inline；
`action + flashCommandHandler + flashResponseTask + hostResponseHandler` 共同构成请求/回包 handler binding。validator 在剥离注释和字符串伪证据后对照 `HandleWebRequest` 的 command
resolver/domain fail-closed 分支、Host command map、AS2 可执行注册和 `TaskRegistry`，拒绝未登记 Host 命令、跨域重复 action/response handler、错误 action→cmd/receiver dispatch、
未执行裁决路径或跨 handler 错绑。`callId/fid` 只作现役 transport correlation；`shopId/category/lease/token` 等领域身份仍由各 Task/AS2 校验，不进入第二份通用 identity 表。Hairdresser 与 Settings
作为真实无数值扩展表的 domain 使用空 `numericFields/sourceChecks` 且不填 vector 占位。NPC `purchaseQuantity.interactionPolicy` 仍机器化固定 `purchaseLimit` 为 preview 输入硬上限、

`maxPurchasable` 为直接提交与可见“可用”目标（事件 reason 保持 `maximum`）、不可提交意图只预览不写，以及 preview 在途采用 `visible-lock`；字段缺失、两类上限混用或回退到静默吞点击都必须由契约变异测试拒绝。C# xUnit 直接读同一份 fixture；
NPC 与 KShop 固定覆盖 `1/99/100/101/4549/999999` 与非法 `0/1000000`，Crafting 保持固定 `1..99`。契约只约束跨层语义与技术边界，不替代 AS2 对价格、持有量、容量与存档的最终裁决。详细 ADR 见
[Web Panel 跨层契约与交互可靠性专项治理](../docs/Web-Panel跨层契约与交互可靠性专项治理-2026-07-22.md)。

凡 preview 改变可见本地意图，必须同时定义成功 checkpoint、迟到回包 epoch 隔离、普通读失败恢复、权威失鲜刷新和写结果未知 reconcile 五条路径；不得用单一 `error/busy` 布尔值合并。共享 Tooltip 的可见性由“有效 owner + profile”决定：
simple 可保留触发物/浮层复合 hover，dense 只认底层 owner 且新 owner 立即抢占，pinned 只由显式检视 owner 关闭或替换；panel close/scope dispose 立即清理 owner、surface、timer 与 focus restore。
浏览器回归必须使用真实 mouse/wheel/keyboard 输入覆盖快速与慢速横纵斜轨迹、1 秒检视门、异步 rich 连续性、滚轮边界、pinned 退出及 scope 销毁；直接调内部函数不能替代浏览器事件链。

NpcShop、Crafting、Hairdresser、Settings、Pet 与 Merc 的 Host transport lifecycle 统一组合内部 sealed `PanelPendingCallTracker<TContext>`。helper 只拥有 backend/Web callId
correlation、pending/Timer、active/recent 去重、readiness/send、timeout、迟到/重复抑制和 clear/dispose drain；`TContext` 对它完全 opaque，command、payload、read/write、token、业务
verdict、`writeState` 与何种读可解除 reconcile 全部留在领域 Task。response、timeout、send-false、clear 与 dispose 都通过同一个原子 take 竞争唯一终态，callback 在 helper 锁外执行；
`XmlSocketServer.TrySend(false)` 内部保守记为 `DeliveryUnknown`，各 Task 再映射自己的现役错误。Pet/Merc 另把同一个 active Team `panelInstanceId` 存入 pending，Host 路由必须匹配 exact owner，
Web 只采用同时匹配当前 instance、pending callId/cmd/session 的 response；replacement 会先 clear 旧 pending，迟到或错命令响应不得写入新实例，缺少外层 `TeamPanelHost` 的旧 child 文档也不得本地 close。
Hairdresser 对未知 commit 保留 `needs_reconcile`；Settings 的持久化 apply/save 在派发后 timeout、投递未知或明示 ambiguous 回包均返回/锁存 `requiresReconcile=true`。snapshot/reconcile 只读失败不新建持久化未知；preview/cancel 的恢复不确定性归原 audio lease，不能建立或解除持久化锁。Host 对锁存前发出的迟到 snapshot 继续明示
`requiresReconcile`，Web 只采用跨过当前 epoch 的 fresh snapshot，绝不自动重放或显示确定未执行。`ClearPending()` / shutdown dispose 不伪造 Web 回包；dispose 是 shutdown-only 终态，返回后拒绝新的请求入队，

六个 Task 都在三条进程退出路径显式 dispose。Web 继续使用独立的 `PanelRequestMux` 做 browser generation/session 隔离；Settings 的生产 exact close observer 会 clear pending 并另发
`settingsPanelClosed` 恢复试听，断线遗漏则由 AS2 30 秒 expiry 兜底。Skill/Loot 的 execution lease 与恢复机制不接入本 helper。

装备调制配件树的现役完整根层为“持有 / 档级 / 用途 / 定位 / 状态”；fresh open 必须默认进入 `持有 / 已拥有`，只显示材料持有数大于 0 的兼容候选。完整规则目录仍可通过显式返回“持有”根查看，但数量 0 项必须正确标识为未拥有/不可提交，不得把兼容定义投影伪装成玩家库存。
自动门必须使用稀疏库存 fixture 同时覆盖默认已拥有与显式全目录。

Character Build 内的 loadout source 现支持与 exact `{sourceKind:"inventory",containerId:"背包",slot,expectedLease}` target 做 `convert`，不授权其他跨容器 target。AS2 在同一临界段中以
worn/backpack 双 receipt 交换强化度；Character authority 观察前任一侧失败必须回滚两件物品 value/lastUpdate 与两个 raw revision，观察后异常则保留 post-state 并返回 `needs_reconcile`。
改变状态的确定成功回包必须同时携 post-loadout tuning snapshot 和恰一份完整背包 snapshot；其他 loadout 写与同级 no-op 必须携空 `inventorySnapshots`。Web 在同一 external-write 锁下收敛双快照、采用 fresh
11+8 loadout，清除旧 target 并用新 lease 重读候选；unknown 另需 post-callId tuning 对账与 fresh 背包刷新，不重放 token。药剂投影必须精确携 `drugLayout.v=2`、按物理槽排序的 8 行 `slot/bank/lane/active`
，上下同列共享冷却与 mutation lock；Web/Host 不把物理槽号直接当成 cooldown key。

### 2.5 角色构筑会话、默认入口与双向导航屏障（复核至 2026-07-29 工作树）

**适用场景**：构筑、调制、跨工作台导航与关闭。**当前权威**：CharacterBuild 领域会话与 exact Host 交接。
**最小验证**：命中领域 focused 和导航/关闭 harness。**何时扩展**：资产写、未知结果或存盘屏障变化追加真实隔离槽旅程。

**角色构筑实例外观**：Host 仅在 snapshot 命令声明 `appearanceVersion=1`；AS2 在 exact 会话通过后启用 `item.appearance`，已装备、候选及成功变更后的快照共用同一实例来源。字段为
`dressup/dressup1/dressup2/dressup3/helmet/hairAbove`，Host 闭集校验，Web 不参与进阶或装备裁决。未协商的旧 Host 保留原字段形状，关闭/重开清除能力；无外观字段的旧 AS2 渐进回退基础清单。
渲染与资源生成细节见[美术装配](art-asset-assembly.md#装备进阶外观投影)，正式部署和入口证据归[runtime发布记录](../docs/runtime-build-reproducibility.md)，不以协议实现代替真实业务复验。

原生退出收到同会话、同装备与药剂版本的已知 `flush_failed` 时保留连接。Host 核对本次接管、绑定、传输代次和仍然可见的原工作台，把显式重试交回该面板。普通快照不解除失败态。真正的断连、导航和投递结果未知仍由原有恢复流程接管，暂停只在现役终态证明成立后释放。

物品服用确认提交后，Web 必须先采用 fresh snapshot，再按同一物理槽与同一内部物品名恢复选择及原候选格/服用按钮焦点；旧 lease 只用于已完成的写请求，绝不能带入下一次服用。物品耗尽、换位、换物或玩家已选择其他槽时不恢复。

角色构筑使用顶层 `panel=workbench`，以 `profile=battlebox,view=build` 进入同一 PanelHost instance；`build ↔ storage` 是实例内部切页，不重开 panel、不换 pause lease。Native HUD `EQUIP_UI`
 先做 AS2 opener preflight，再进入 Character Build；该入口已冻结为 Web-only，preflight、发送或挂载失败只给出可见错误，不再回退完整旧装备 Hub。业务 wire 独立为 `domain=loadout`：只读/收束命令为
`snapshot/candidates/tooltip/flushLive/statsSnapshot/finalize`，写命令为 `equipEquipment/unequipEquipment/equipDrug/unequipDrug`。AS2 `sessionGeneration`、Host
binding epoch、browser generation 与 transport ready generation 是不同水位，任何一层都不得互相替代；旧回包、旧 ready 或 foreign instance 不能清当前 pending/dirty/reconcile。candidate 资格、
11 个装备槽、4 个药剂槽、三条 revision 与写后签名均由 AS2 投影和复核，Web 不复制物品规则。已持有装备的候选投影、facet 复扫和 mutation preflight 必须统一读取当前实例的 `BaseItem.getData()` 有效数据，使强化、
进阶/战术涂层与插件修正后的需求等级成为唯一资格事实；不得回落基础 catalog，也不得信任实例 value 中可漂移的影子等级。实例有效数据不可取得或形状非法时 fail closed。生产回归固定覆盖普通 M4A1、三阶沙漠军装、墨冰/狱火 M4A1、普通牙狼及电脑芯片巨兽，并由 runner
同时锁定物品 XML、插件 XML 与 `equipment_config.xml` 的 TierMapping。

`candidates` 请求现役 exact payload 必须携 `candidateScope:"compatible"|"backpack"`，响应按同一请求精确回显；缺失、非法或错回显都拒绝整份结果。selector 只允许三种封闭形状：exact `slotKey`、exact
`drugSlot`，或两者都省略且 `candidateScope="backpack"`。第三种回显 exact `target:{kind:"backpack"}`，是 fresh open/未选槽时的无目标背包总览；无 selector 的 `compatible`、双 selector 或多余键均
fail closed。`compatible` 保持已选槽的精确候选语义；`backpack` 返回全部合法占用背包行。每个装备候选无论来自 `compatible` 还是 `backpack` 都必须携权威
`equipmentEligibility:{slots:[...],blockedReason:""|"level_locked"}`：`slots` 只能是 canonical 装备槽的有序子集，AS2 按实例有效 `use/level` 生成；Host 在两种 scope 下都独立重算槽位集合、
顺序和阻断原因。无目标总览中，可装备行按 eligibility 启用，正有限数量的 `use=药剂` 行启用，其他合法行以 `disabled=true / blockedReason="incompatible_item"` 保留检视；未知/空 `use` 但实例 value 仍呈装备形状的损坏行必须进
diagnostics 并跳过。

Web 的乐观通道严格限定为**权威盖章后的只读重投影**：只保留一个最近成功条目；无目标 `target=backpack`、已选装备槽的 `compatible/backpack` 都按 `equipmentEligibility` 派生装备拖拽落点，合法药剂行则可投递到全部 8 个物理药剂槽，目标槽通过
`lane=slot%4` 共享冷却，仍由 Host/AS2 在写前最终裁决。浏览 scope 只决定候选集合，已选槽只作为 `compatible` 的筛选锚点和主 CTA 目标；拖拽落点由当前候选的权威白名单独立裁决，不能因处于 `compatible` 就钉死在锚点。只有玩家把行拖到一个高亮槽后才组成
exact target mutation；写成功、确定失败或对账收束都不得把实际 drop target 反写成新的浏览锚点，也不得把无目标背包总览自动切回 `compatible`。只有显式槽点击或 scope 切换能改变浏览上下文。不新增“选物品后点任意槽即穿戴”的快速模式，也不按物品自动猜槽。
`compatible` 仍只把 exact `手枪/手枪2` 规范为 `equipment:手枪`，药剂因冷却随时间变化而不扩张成多 key LRU。cache key 必须绑定 exact `panelInstanceId`、session generation、loadout/drug revision、
candidate scope 与 target family。新的 candidates/snapshot authority request 在发送前即重置缓存；revision/generation/实例变化、mutation/write、flush/finalize、调制切入、
suspend/rebind/close、degraded/失败也都会清除条目。缓存命中不发送新 `candidates`、不生成新 lease，也绝不乐观写入。最终写仍复用现役 `equipEquipment/equipDrug`，携 exact drop target、原 source lease 与

revision，并由 Host/AS2 复验 effective data。

数量型装配的统一语义由 AS2 事务层实现，Host/Web 不合并数量：同名手雷或药剂从背包装入已占目标时，保留已装目标对象引用、累加正有限数量并删除来源堆；异名仍 swap。卸下时先按物理槽顺序合并到最早的同名背包堆，只有无同名堆时才需要空位；因此“背包满但已有同名堆”是可成功卸下。
普通获取的预计划顺序为“已装同名手雷 → 已装同名药剂 → 同名背包堆 → 新背包槽”，任务、购物与普通拾取复用 `ItemUtil.acquire` 后可在满包时直接补入已装堆；Shift 拾取不得把已装手雷先拆回背包来绕过该语义。数量、对象引用、revision、dirty 与 rollback 都必须有
focused AS2 正反例。

角色构筑的无目标背包总览同时是物品使用的唯一入口；战备箱/仓库 organizer 与装备/药剂兼容候选不出现使用动作。AS2 只在该总览行附加
`useAction:{command:"open"|"consume",label:"打开"|"服用",source:{physicalSlot,slotLease,itemName,backpackVersion}}` 和同级 `useBlockedReason`，不改写既有装备 source
`{containerId:"背包",slot,expectedLease}`。Web 只允许显式按钮或选中行后按 Enter 使用，不把双击装备交互解释成使用。药剂直用按 0→3 选最低 ready lane：先找上下两个物理药剂格都为空的 lane；不存在时再找任一格已装备同名药剂的 ready lane；
仍不存在则 `no_available_lane`。同名药剂占多个 lane 的并发冷却是显式玩法，暂停态允许使用，Host/Web 不推导 lane。

物品使用使用严格 `panel=workbench,domain=item_use` envelope；以下 v1 协议兼容历史批次，当前礼包与取出使用 v2 RewardStash，具体迁移见统一暂存 ADR。`open/consume` 绑定 `operationId`、Character session、
背包物理槽/lease/物品名/version；写超时或投递未知后只允许同 `operationId` 的 `query`，绝不重放。`query` 的窄成功只返回 `found`、已提交 receipt 与 `inboxSummary`，不携 Loot authority；确认已提交后 Web
必须再显式读取 `inboxSnapshot`。`cooldownSnapshot` 是零 `operationId` 的只读命令，只接受四条按 lane 排序的 AS2 `ManualCooldownService` 帧权威；Web 只把样本投影为两组对应药剂格内的阴影并短轮询活动通道，不新增独立冷却行，
不得用浏览器现实时间续算或把动画提升为裁决。礼包结果和读档恢复项进入 `_saveExt` 中持久、可追加、不可变批次的 `RewardInbox`（总容量 64 occurrences）；它与地图/关卡当前进程 Loot singleton 分离，但领取时复用顶层 Loot UI，并以
`sourceKind=reward_inbox` 的 exact authority 物化。Character Build 为角标预物化但尚未服务 Loot snapshot 的 authority，在后续礼包追加令 durable `authorityRevision` 变化时必须失效并重建；已经服务
snapshot 的面板身份保持稳定，新增批次留到关闭后再物化。

随机自选礼包在 v2 `item_use` 下新增只读 `stashChoices` 与写命令 `stashChoose`；开包继续用 `stashOpen`，能力投影为 `openChoice` 并禁止批开。Host 与 AS2 同时验证 exact 字段、当前面板会话；客户端仅提交库版本和候选身份，内容、
数量、权重与局次由 AS2 决定。待选项存于现有 v2 `rewardInbox.choiceOffers`，未决期间只读已提交前像；unknown 只能通过原 operation 的 `stashQuery/stashResume` 恢复，列表读取不清写锁。两次 full save 分别用已登记
reason `item_use.choice_open` / `item_use.choice_select`；界面复用 SecondaryPage 与 ItemUse 单一写通道。字段与配置的唯一说明见 [随机自选礼包合同](../data/rewards/README.md)。

不改动物资的资格拒绝应在 `RewardStashService.begin` 前完成。61插件箱先冻结一次实际候选并检查可安装装备；`no_eligible_choices` 不建立保存候选、不调用全量资产回滚，必须保留背包物品、装备与药剂容器内的原对象引用。成功开箱复用这次候选，不再抽取。
其他礼包依赖迁移后暂存的查重规则仍在原事务内执行。

物品使用得到明确失败或原 operation 查询确认未提交后，Web 失效旧候选缓存并读取当前 Character snapshot；只有有效回包才更新投影和版本。全量补偿可能替换装备引用，不能继续拿失败前的 `loadoutRevision` 保存或关闭。该读回不重放使用、不清除 dirty 或未知写屏障；
验证须同时覆盖原生引用不变反例和真实 Web session 的失败后读回→finalize 版本衔接。

Reward Inbox v1 的单领与批领共用 durable root journal：wire `operationId` 即 `rootOperationId`，首个 child 副作用前必须持久化 `activeClaimRoot` 的有序 entry、cursor、applied count
与可重绑定 descriptor；terminal 后只保留一个 `claimRootTerminal`。重启 discovery 通过 `inboxSummary/rewardAuthority` 的
`recoverableRootOperationId/recoverableRootStatus/recoveryRequired/recoveryOnly` 建立 authority，即使 remaining 为零也能 exact query；`lootQuery` 必须显式携 root ID，响应以
`rootStatus/resultKind/result/appliedCount` 裁决并可幂等 acknowledgement。capacity terminal 的 blocked entry ID 集必须与 remaining ID 集精确相等，错误只允许容量类；已提交 child 造成
Reward authority 重投影时 retained slot lease 可以权威轮换，Host/Web 仍按 exact root tuple、applied/remaining delta 与物理槽占用证明结果，并保留 exact 容量原因和“整理背包”恢复动作。Host/Web 对
`reward_inbox` 禁止仅用 projection delta、freshness 或 write retry 猜未知结果。v1 nested future/malformed root 原样保留并只 quarantine Reward lane，不升级为整档拒绝。精确
`CF7_REWARD_ROOT_ADMISSION=0` 只关闭 Host/Web 新 root admission；完整兼容回滚还必须配套经验证的 AS2 admission-disabled SWF，既有 discovery/query/quarantine 继续可用。

Character Build → Reward Inbox 是 Host-owned 受控交接。只有 Web 完成 Character finalize 后发送 exact close reason `navigate_reward_inbox`，Host 才可锁存最近一次完整
`inboxSnapshot/open` authority；普通 close、只刷新 inbox、foreign/stale instance 均不得开 Loot。Host 必须等 Character binding、visual 与 pause lease 全部释放，再由
`LootPanelCoordinator` 打开同一份缓存 authority；Web 不直接调用 `Panels.open`，也不把持久 inbox 降格为地图 Loot 的恢复分支。Reward Inbox 领取完毕或玩家主动关闭时不使用 PanelHost `returnTo`、不复活已退休
Character session；仅 `sourceKind=reward_inbox` 的 strict terminal/suspended proof 可先锁存 exact replacement，再经现役装备入口的 nonce-bound AS2 preflight 请求一份全新的
Character Build panel/session。回包 tuple、nonce 与 Loot baseline 全匹配时，`PanelHost.TryReplacePanelExact` 在同一 Web/native surface 内提交目标并消费匹配的 tracked lease，
`loot-panel` 在此期间保留 DOM，旧 Loot coordinator 只 detach、不释放共享 pause；任一步失败或超时才撤销 replacement、走原 exact close/unpause，并由 `BindingSettled` 从 idle 基线单次重试。shutdown、
竞争面板、重复 callback 均 fail-closed。

已装备装备/药剂的 rich inspection 使用同一 `domain=loadout` 下的只读 `tooltip`，不得伪造 `character_build_candidate` 背包 source。请求 envelope 除通用 exact panel/callId 外，payload 只含
`v`、当前 `sessionGeneration`、`expectedLoadoutRevision`、`expectedDrugRevision`，再从 `slotKey` 与零基 `drugSlot` 中精确二选一；Host/AS2 均按目标白名单和封闭键集验证，空槽、错目标、旧 revision
或畸形 shape 返回现役读失败，不得触发 write/reconcile。由于该命令只读，新会话在第一次写入前的整数 `writeEpoch=0` 合法；负数、字符串、缺字段与多 selector 仍必须拒绝。AS2 只从当前槽引用取实例，调用
`InventoryPanelService.buildTooltipProjection()` 复用 `TooltipComposer`，并在跨模块 composer 返回后再次执行 `synchronize()`、复验双 revision 与同一对象引用；任一漂移都按 stale fail closed。
Host 只接受规范 `displayName`、有界 identity/itemType/HTML 与至少一个非空 rich section；Web 以 basic→rich 呈现，但不应用 common snapshot，不让说明请求推进 session 状态。失败回包必须在
owner/key/visibility 仍匹配时结束“读取中”并显示明确可重试终态；移开再悬停才重新请求，旧 owner 的迟到失败不能覆盖新 owner。supersede、snapshot/写入、离开 `idle`、rebind/close 必须显式取消 pending owner、清
cache/隐藏现有 tooltip，迟到回包不得复活旧槽内容。

现役协议在每份 loadout projection（初始 snapshot 及写后返回的 fresh snapshot）上增加**可选** `candidateFacets:{scope:"all",filterFacets,filterItemCount}`。AS2 复用同一次完整背包 snapshot，
并用与 `candidates` 相同的结构资格检查独立复扫构筑相关 `use`；扫描前后都复验 `containerVersion`，相关分类任一计数不一致或背包 revision 漂移时省略整个字段，绝不把异常伪装成零。这里必须使用 `scope:"all"`：`equipment` scope
会漏掉药剂等构筑目标；`filterItemCount` 是完整背包 facet 根计数，不是“全部构筑候选数”，Web 只能读取对应 `use` leaf。Host 接受 exact legacy shape 或 exact legacy shape 加这一个字段；字段一旦出现，顶层、递归 facet、
计数关系、重复 id、控制字符和 `0..50` 边界任一畸形都拒绝整份响应。旧 AS2 省略字段时 Web 显示 unknown（`—`），已知 leaf 缺失则显示权威 `0`；`手枪2` 固定合并 `手枪2 + 手枪`，其他 10 个装备目标按 exact `use`，4 个药剂槽共用 `药剂` 计数。
该投影只读、零额外业务请求，不替代选槽后的 `candidates` 权威查询，也不放宽任何写前复核。

普通 close、ESC 与 backdrop 必须先经 exact CharacterBuild pre-close：排空写/对账，必要时一次 live flush，再由本地 `flushNow` 取得 terminal receipt；之后才能视觉关闭和释放 captured pause。
NavigationStarting/socket detach 先立 recovery barrier，再按 exact generation 发送一次 `characterBuildRecoverDetach`；同一 ready generation 不自动重复发送，一个 recovery cycle
最多自动 retire 一次，第二次失败进入可见 `fatal_blocked`。此后只有玩家再次明确关闭窗口、上次已确认 `flush_failed`、原 transport 仍 ready 且没有 pending/visual-retire 时，Host 才能以新的 recovery
epoch/callId 重试同一 binding/generation 的收尾；不重放装备 mutation、不重置自动 retire 额度，也不释放未知写或暂停锁。未知、畸形、过期和换 transport 的失败不获得该许可；新回包仍须通过完整关闭、保存与暂停释放证明，旧回包不能放行。Host 的
visual-retire 是拥有独立 callback 的 exact primitive：匹配当前 tracked lease 时负责关闭/释放，替换实例不得被误关；无 lease 时也只允许 exact visual，callback 只能在 Host visual 真正 idle 后完成一次。它不得借
`PanelClosed` 的二次调度、普通队列拒绝或 generic unpause 冒充终态证明。stale Character binding 与另一个 active panel 同时存在时，恢复必须先收束 visual ownership；绝不能先释放旧 pause authority 再留下仍显示的
foreign panel。

Character Build → Skills 是 Host-owned 的 exact 退场交接，不是 Web 内部切页。Web 只有在 Character Build 本地 finalize 已取得终态后，才可发送严格 close envelope
`{type:"panel",panel:"workbench",cmd:"close",panelInstanceId,reason:"navigate_skills"}`；Host 必须验证 exact 顶层键集、当前 active workbench、同一 `CharacterBuildTask`
binding、`CanRebind` 与无待恢复状态，并在 `BeginNormalCloseBarrier` 之前按 exact instance 武装一次性交接。随后仍执行普通关闭链：清理域内 return stack、Host visual-retire、AS2
`characterBuildRecoverDetach` 确认、持久化证明与 pause release。只有 `CharacterBuildTask.SetCoordinatorSettled` 在 binding/recovery 已清且 Host visual 真正 idle 后，才可原子消费该
one-shot；消费时必须先丢弃 recovery 窗口内积累的 deferred barrier open，再创建短期 typed Skill open capability
`{origin,expectedSource:"nativehud",expectedView:"manage",openRequestId,baselinePanel,baselineInstance}` 并发送携带 `openRequestId` 的 `skillPanelOpen`。新 Host
请求必须携带严格 opaque token，AS2 在顶层 `panel_request panel=skills` 原样回显；Host 只有在 nonce/source/view/baseline 全匹配时才消费并经 `RequestOpenPanel → OpenSkillsPanel` 实际打开。
Host 不得从这条交接直接调用 `OpenPanel("skills")`，Web 不得模拟 Native HUD，Character 与 Skills 也不得共享 session、revision、generation、watermark 或写状态。

上述一次性交接固定为三目标封闭基座，而不是通用 destination registry：close reason parser 只认 `navigate_skills | navigate_materials | navigate_intelligence`，intent 只保存目标 enum、exact
Build instance、`armed | rollback_after_settle` phase、generation、lifecycle epoch 与当前阶段 timer。Skills、Materials 与 Intelligence 在同一固定 switch 中分别进入各自准入，不引入通用注册表。
arm→coordinator-settled 使用独立 timeout；settled callback 在同一把 lifecycle 锁内先销毁该 timer、原子消费 intent，再进入目标自己的 capability wait/admission，两个阶段的 timer 不得复用或并存。arm 后若
destructive close 尚未开始就失败，Host 恢复同一 exact Build DOM；若 Build 已退场，最多触发一次原生 Character rollback。competition、stale instance、timeout、navigation/热重载、socket
disconnect、shutdown 或 lifecycle epoch 前进都会单次取消，迟到 callback 不得重开目标或重复 rollback。

Materials 使用该封闭基座，不引入共享 registry/bus：direct HUD 与 Character settled 都使用独立 material wait、generation/lifecycle epoch、baseline/admission 和
`MaterialPanelOpenTimeoutMs`。Character settled 在同一 lifecycle 锁内销毁 arm 状态并安装 target wait，随后才发送 `openMaterialUI({openRequestId})`，因此同步回包也不能抢在 wait 前；
命令发送成功只表示已投递。exact echo 恰好消费一次并以固定 initData 打开 Crafting Materials；send-false/throw、timeout、Host admission、competition、navigation/热重载、socket、shutdown、
wrong/near nonce、错层/额外字段/source/view 都会单次终止当前目标，迟到或重复 echo 零打开。关闭前失败保留 Build，退场后失败至多一次复用现役 `skill_open_rollback` Character preflight，不能形成返回栈或循环。

Intelligence 使用同一固定 switch 的独立分支。exact Character coordinator settled 且 Host visual idle 后，Router 在同一 lifecycle 锁内销毁 arm/timer、捕获 Host exact idle admission，
并用 Host 内建的封闭生产 initData `{mode:"prod",source:"runtime",debug:false}` 同步准入 `intelligence`；Web 不传 panel/initData，分支不发送 AS2 nonce、不创建 target timer，也不安装/复用
Skill、Material 或 `FixedPanelOpenWait` 状态。competing intent/panel、lifecycle epoch、navigation/热重载、socket/shutdown、Host admission 失效与迟到/重复 settled 都不能重开；退场后的
false/exception 至多启动一次原生 Character rollback，rollback 也不可准入时停在游戏并提示从装备入口重试。Host 已经原子接受 open 后，随后 `webPanelPause` 的 socket false/throw 只记诊断，不能把已接受边反转成
rollback 或第二次 open。

H1 为 Character-origin Materials / Intelligence 增加 exact 反向返回，但不把 B5/B6 扩成通用返回栈。只有 Host 在 forward handoff 后绑定到 exact
`panelName + panelInstanceId + lifecycle` 的子实例，才可把 `navigationOrigin:"character_build"` 与 `canReturnCharacterBuild:true` 投影到 initData；两字段只是展示提示，真正 one-shot
capability 仍只在 Host。未绑定阶段的 `PendingInstanceBind` 不是同名面板预约：ordinary crafting/intelligence open 必须在 initData enrichment 前原子撤销它，forward echo 丢失、取消或迟到都不能授权
later ordinary instance。Crafting Materials / Intelligence Web 只能发送 exact 五键
`{type:"panel",panel:"crafting"|"intelligence",cmd:"close",panelInstanceId,reason:"navigate_character_build"}`；Native HUD 直开、普通 `×` / Esc / backdrop、
stale/rebound/foreign instance 都普通关闭到游戏。Intelligence 仅在 authoritative `state / bundle / snapshot / glossary_snapshot` 请求 pending 时阻断返回；tooltip 与后台 glossary
catalog 不阻断，相关请求 settle 后必须恢复。Host 复验并原子消费能力后，先 exact retire 子 visual/owner，再复用 Native `EQUIP_UI` typed preflight 取得 fresh workbench nonce，打开全新的 Character
session/snapshot；navigation/热重载、socket、shutdown、competition 或 lifecycle epoch 前进都撤销 one-shot。该实现字节已随 `9118eb5097…` 正式发布，但本次只读 Equipment Tuning snapshot
纵切没有执行 Materials / Intelligence forward 或 reverse journey，不能从总体 promotion / `standard_entry_verified` 外推 H1 专项游戏 E2E。

Web 只接受两组封闭、无权限的 navigation presentation 配对：默认 on 为 `preparationNavigationV1:true + returnFocusAction:"preparation-menu"`，显式 off 或非法配置经 Host 归一化后省略该 gate
字段并使用 `returnFocusAction:"skills"`。字段存在时只允许严格布尔 `true`；显式 `false` 注入、错误类型、近似 focus、selector 字符串或 gate/focus 不配对都拒绝 launch，不能猜测或局部降级成半套 IA。Skills 返回构筑以及
Skills/Materials/Intelligence 退场后失败回滚都按同一 gate 选择对应 focus；非 Build 不携带该字段。off 只恢复旧 header/focus presentation，不恢复任何已退役 AS2 全屏 UI。

这条交接与刘海屏 `SKILLS` 的业务能力相同：最终业务 initData 固定为 `{mode:"runtime",source:"nativehud",debug:false,view:"manage"}`，不含 `trainerSession` 或 `canReturnTrainer=true`，
不创建、恢复或继承任何教师 session/learnToken。玩家只能管理自身已学技能、快捷栏与被动配置；学习/升级仍必须从世界 NPC 的独立 `source=world_skill_trainer,view=trainer` capability 进入。两者的展示来源不相同：只有
`origin=character_build` 且成功绑定 Host 预留 exact Skills instance 的 manage 页，才可额外得到只读展示位 `canReturnCharacterBuild:true`；刘海屏直开、教师页、教师派生 manage、
stale/rebound/foreign instance 都不得得到。该布尔值不携带 capability，不能授权返回；真正的一次性能力只保存在 Host，并由 `PanelHost` 在生成 `panelInstanceId` 后调用的 init enricher 与
`SkillTask.BindPanelInstance` 精确绑定。

Skills → Character Build 只允许玩家点击显式“← 返回构筑”。Web 必须发送严格 envelope `{type:"panel",panel:"skills",cmd:"close",panelInstanceId,reason:"navigate_character_build"}`
；右上角 `×`、物理 Esc、Host/native backdrop 与 same-active opener toggle 继续发送普通四键 close 并回到游戏，绝不能隐式返回构筑。Host 以同一 `panel_esc` transport 区分
`reason:"escape"|"backdrop"|"toggle"`，旧/缺省消息只兼容为 legacy `escape`；Web 只能据此决定物理 Esc 是否先消费本域帮助、确认、搜索或导航层，不能据此获得返回能力或改变 backdrop/toggle 的普通关闭语义。只有没有更高层时才普通关闭。
Web 可据 `canReturnCharacterBuild` 决定是否显示入口，并在本地写/对账状态非 idle 时禁用，但 Host 仍必须复验 exact active Skills instance、`view=manage`、无教师 return session、write idle、零
pending/queued reconcile/cleanup 后才能原子消费能力并武装反向 one-shot。

反向 one-shot 武装后仍先走 Skills 的普通 authoritative close：视觉退场、exact panel close observer、`skillPanelClose`、未知写对账与教师 cleanup 都不能跳过。真正重开 Character Build
必须同时满足两个彼此独立的 settled gate：Host 的 tracked Skills visual 已完全 idle，且 `SkillTask` 已解除 exact binding 并处于 `writeState=idle`、零 pending、零 queued reconcile、零
cleanup/backoff。idle manage close 不保证产生 coordinator-settled callback，所以完成检查必须同时由 visual-retire/`PanelClosed` 路径与 Skill coordinator settled 路径触发，二者竞争同一个原子
consume，恰好打开一次。仍有 active/foreign visual、竞争 panel、超时、navigation/socket/shutdown cancel 时只撤销 one-shot，不可提前打开 workbench。

Native HUD `EQUIP_UI`、Skills 返回构筑和前向失败回滚共用 typed workbench preflight。`openRequestId` 只对 exact tuple
`{panel:"workbench",source:"nativehud_equipment",profile:"battlebox",view:"build"}` 有意义：新 Host 每次生成独立 token，并记录 `origin`、active panel/instance、PanelHost
已排队命令、已预留 owner/instance 及 idle/processing fence 组成的完整 baseline；AS2 只校验并在该 tuple 的顶层 `panel_request` 原样回显，Host 只在 nonce 与整个 tuple、baseline 全匹配时消费。其他
workbench source/profile/view、其他 panel、缺失/畸形/错误 nonce、迟到 A 命中后来的 B，或 active/queued/reserved/idle 任一水位变化都必须 fail-closed，且不得消费正确 wait。

workbench nonce 没有滚动兼容分支：新 Host 配旧 asLoader 三包时，旧 AS2 回包缺 nonce 必然 fail-closed；旧 Host 也不得借新 AS2 的 token 行为宣称兼容。任何引入该合同的 Host 与 asLoader 三包必须进入同一个 immutable
candidate，绑定同一 build identity / payload closure 完成执行和 E2E，不能只替换一侧或用源码/xUnit/Flash 单侧通过宣称可滚动部署。

导航失败语义必须有界且不伪造成功。前向 Character 已关闭后，Skill preflight 的 send-false/timeout、admission/请求拒绝、Host 消费后的业务拒绝或 `OpenPanel("skills")` 返回 false，只允许尝试一次
`origin=skill_open_rollback` 的原生 Character Build preflight；能准入时以 fresh Character session 重建，不能准入、失败、超时或被竞争 panel 阻断时停止且只 toast 一次，引导玩家从“装备”入口重开，绝不能同时重复
rollback/toast 或形成循环。旧 timeout callback 在准备回滚前还必须复验 lifecycle epoch，并确认没有更新的 opener wait、导航或 Notch 用户意图；任一更新 intent 已存在时静默 supersede，不得用旧回滚覆盖新动作。反向 Skills
已关闭后若 workbench preflight 失败，不自动复活 Skills，只明确提示重试。所有 `OpenPanel`/rebind 返回 false 都必须记录 failed/rejected，不能继续写 `*_opened` 成功日志。跨 panel 后旧 DOM opener 已销毁，
不能保存元素引用；返回或前向回滚成功时仅允许 Host 下发无权限的 presentation correlation。B7 on 时使用 `returnFocusAction:"preparation-menu"` 并聚焦稳定整备触发器，显式 off 时才使用 `"skills"`
与旧“技能配置”action；Web 不能把该值解释为 selector。

Character preparation intent 只允许存活于“exact arm → coordinator settled / exact cancel”这一小段；它不跨 `panel_request`。其后独立的 typed Skill open capability 只保存
presentation correlation，不携带 Character session/revision/watermark 或写权限，并在 exact manage 请求、send-false、timeout、Web navigation/热重载、socket disconnect、shutdown
或 competing panel 任一事件上单次消费/撤销。Skills→Character one-shot 同样不持久化、不跨 rebind，并在 exact close settled 后消费或由 timeout/navigation/socket/shutdown/competition 撤销。迟到、
缺 nonce、错 nonce、`nativehud+trainer`、`world_skill_trainer+manage` 均由新 Host 拒绝且不能取消正确 wait；Character/Notch pending 期间到达的合法教师请求也不能抢占，教师 capability 只允许在无
manage preflight 且 Skills 尚未 active 时以 `source=world_skill_trainer,view=trainer` 独立进入。manage 已打开后迟到的教师 `panel_request` 必须拒绝并清理其 session；active Skills 内的
trainer→manage→trainer 只走 exact-instance panel-control rebind，不能用新的外部 `panel_request` 替换当前页面。畸形、stale、foreign 或重复 close 在关闭前拒绝；调制/Character close race、
visual-retire 不可用或续接失败、Web navigation、fatal detach recovery 会按 exact instance 取消 Character preparation intent，但不得释放或越过原 Character authority、pause 与

recovery fence。settled 时仍有 active visual 也只取消交接、绝不打开 Skills；若 intent 在最终原子消费前已被取消/替换，该 callback 返回未消费并保留 deferred-open 恢复权。

Web navigation/热重载、socket disconnect 与 shutdown 是 lifecycle cancellation barrier，不只是“清当前 timer”。barrier 必须先推进 cancellation generation/epoch，再清 one-shot、
opener wait、queued command、reservation 与未绑定 init context；所有完成回调在创建下一段 wait 或调用 open 前都要复验该 epoch。相邻导航 intent 采用 latest-intent-wins：被更新意图取代的 callback 即使稍后到达，
也只能 no-op，不能越过 barrier 重新排队或打开面板。

**#432 候选呈现交接（最后核对代码基线：commit `a5ecde83ccfae95fce0769dc7276e772ec3f3152`）**：
visual idle 不等于世界呈现权。Router 的 `HasPendingPresentationHandoff` 从既有 Armed/Returning、reverse intent、typed opener wait 派生，PanelHost 的 `HasPresentationHandoff` 继续覆盖 queued input owner；
Program 在相同世界呈现 gate 消费该投影，保留 scene settlement / bookshelf loading 例外。业务未结算仍由 Character/Skill 真实权威阻止输入，取消/超时退役呈现抑制不替代 exact ACK。

现役 `TryOpenPanelFromAdmission` 的普通 Open 携带已有 Router lifecycle epoch，Host 在执行/进入 deferred 前再次验证；CancelAll 在 Router 锁外精确退役该旧 epoch queue/deferred 与其 input stamp。
tracked/exact 业务 open/replace/close 不受普通导航取消影响；新 epoch 后继不被旧清理夺取。队列和 deferred 丢弃路径必须精确清 pending owner，不保留幽灵抑制。范围、同族例外与原生接手见 [#432 交接报告](../docs/reports/issue432-cloud-handoff-2026-12-10.md)。

Skills 与 workbench opener 现均要求 Host 发出的 exact `openRequestId`：`skillPanelOpen` 缺 token、`nativehud_equipment` build 缺 token、错 token 或非精确 tuple 都在 AS2 侧零发送，
Host 继续按 nonce/source/view/baseline fail-closed。旧 Host 单向兼容分支、直接 `_root.openSkillPanel` 以及 `legacySkillLearnCommit/Equip/Unequip/SetPassive/Reorder` root
bridge 已物理删除；常驻快捷技能 HUD 只保留窄 `quickSkillUnequip`，不恢复任何全屏技能管理入口。Host 与 asLoader 三包必须进入同一配对 candidate，不能以滚动部署为由重新引入无 nonce 路径。

Character recovery 期间，loot admission 必须在预入队、execution lease 与 UI 执行三处 fail-closed。Web→Host 通用 task bridge 采用正 allowlist；`panel_request`、`*_response`、
panel/agent/cursor control 等不得借普通 task 通道绕过 Router。受支持的启动链每次由 Guardian 创建并跟踪新的 Flash 进程，正常退出也终止该 tracked process；若 Guardian 自身崩溃并遗留持有旧 AS2 authority 的孤儿
Flash，当前系统不支持重新接管，必须重启游戏。不得为这个异常边界增加跳过 session/generation 的强制接管后门。

`PreparationNavigationV1` 默认启用时，Native/legacy launcher HUD 把原七项“游戏”行原子拆成“游戏”与“整备”：游戏固定为战队、平板、商城，整备 frozen tuple 固定为装备、战备箱、装备调制、技能、材料、情报；显式 off
或非法配置值则成套恢复旧导航 toolbar/header/focus presentation。两种 presentation 都不恢复任何已退役 AS2 全屏 UI。`MATERIALS` 不复用 Character Build session：相关 direct/Character handoff
先建立 material wait，再发送带 Host opaque `openRequestId` 的 `openMaterialUI`，只有 AS2 顶层 exact echo 与 Host admission 同时成立才完成该 wait；合法无 nonce ordinary Web materials
open 仅在没有 armed intent/wait 时保留，pending 时 missing nonce 拒绝并保留 wait，显式畸形 token 在 AS2 零发送。旧 `__legacyMaterialOnly` flag 与旧物品界面“材料”帧不再属于入口链，也不保留发送/准入/挂载失败
fallback；失败或已有活动面板时可见 fail-closed，不能把旧 Flash UI 叠在 Web 会话上。

### 2.6 安全退出的持久化与确认能力

**适用场景**：安全退出与保存确认。**当前权威**：AS2 保存事实与 Host one-shot capability。
**最小验证**：状态、取消、失败及重复消费测试。**何时扩展**：实写或退出顺序改变时补重启读回与真实退出链。

安全退出不是 `SAFEEXIT → ForceExit`。显式 `SAFEEXIT` 先 Arm UI，再尝试投递 AS2 `safeExit`；投递返回 false 或抛异常必须进入 Failed，并同步 Web fallback 的 `safe_exit_failed`，不能停在 Saving。AS2
`SaveManager.flushNow()` 用 `sv:1` 表示本次尝试开始、`sv:2` 表示成功、`sv:3` 表示失败；禁存、已有 save in-flight、写入 false 或异常都必须得到失败终态，失败不得设置存盘成功标志，dirty 继续保留。重复重试仍要产生一组新的
`sv:1 → sv:2|sv:3`，不能被旧状态去重。

`FrameBroadcaster` 会把一次同步保存的 `sv:1` 与 `sv:2|sv:3` 合在同一帧包中。SafeExit 必须按原始 `s/sv` 顺序消费，不能经终值字典覆盖或跨包相同值去重；NativeHud 主路与 fallback 共用同一有序消费入口，每包只通知一次显示变化。其他 HUD
状态仍保留快照去重。确认退出继续要求显式 Arm 后看见 `sv:1 → sv:2`，不能靠放宽此门修复“存盘中”卡住；失败、反序与游戏未就绪事件仍阻止退出。合包、重复尝试和真实 NativeHud 分发回归在 `SafeExitPanelWidgetTests.BatchedPacket_*`。

NativeHud 的 × 始终保留安全退出路由，仅在既有按钮内部投影保存事实：`sv:1` 静止琥珀提示，`sv:2` 绿色亮起/保持/淡出后于 1.2 秒清除，`sv:3` 静止未确认警示。`SaveFeedbackState` 同样消费原始有序事件，连续成功合并视觉但逐次计数；
悬停显示最后成功时间及本次就绪阶段已观测的完整保存成功次数，`s:0` 清空。它不发保存命令、不授予退出权限，也不把 `sv:2` 外推为云备份或 shadow 镜像完成。无新窗口、合成范围或命中区；成功周期只在四个阶段申请重绘，空闲/未确认无动画 tick。Web 遮挡期间按单调时钟自然过期，恢复 HUD
后不补播旧成功；失败仍静止保留。状态/成本与真实 NativeHud 分发测试见 `SaveFeedbackStateTests`、`RightContextWidgetTests.NativeSaveFeedback_*`。

### 2.7 游戏设置 Web Panel 冻结边界（2026-08-21）

**适用场景**：设置入口、偏好或游戏操作意图。**当前权威**：各偏好真源及对应 AS2/Host 领域。
**最小验证**：设置契约与 focused/harness。**何时扩展**：输入、音频、保存或浏览器策略变化时进入对应专项。

2026-10-09 当前开发增量：性能方案移为 Host 本机配置，“本机与 Web”页独立草稿经 settings.host_set 整组保存/一次撤销；不并入 AS2 的游戏设置 apply/save，也不因旧存档性能等级值切换画质。旧 cap 字段仅保留现有 schema 透传，界面隐藏。
返回“已保存”不代表 Flash 画质和原生尺寸已经交接；实际状态只消费 C# 命令确认与新捕获完成。未知结果先读取，同一 AS2 权威未变时保留未提交的游戏/键位草稿；失败恢复 current/previous 两份本机配置。
字段与预算唯一入口见[动态分辨率与性能方案](../launcher/perf/flash-compositor/README.md#动态分辨率与性能方案)。本批未正式部署，仍需人力验收。

设置入口采用单路 Web-only：NativeHud `GAMESETTINGS` 与 AS2 `openSettings` 都只请求 `panel=settings`；旧 Flash 设置 MovieClip 保留为不可达归档，不设 fallback、双协议或兼容分流。面板使用 `1024×576`
逻辑画布与 `PanelScale`，在 Host anchor 内走 `inset:0` 全屏布局。设置专门复用游戏启动前 Launcher bootstrap Web 壳的 `DLS cyan / launcher rust / bone` 令牌、品牌铭牌、终端状态与切角结构；不得使用双栏
Workbench shell 冒充 Launcher 语言，也不建立第二套绿色卡片视觉系统。顶层只保留“游戏 / 键位 / 本机与 Web”三页，切换按钮与品牌、状态同处 Launcher 顶栏，不再另占一行；作弊码并入游戏首页而非第四个顶层页面。默认“游戏”页把流程救援、声音试听、
画面/性能和紧凑作弊码入口聚合为一个首屏常用区；镜头缩放作为其后的二级专项入口，不得用内联预览挤压高频控制。面向玩家的常态文案只保留动作和状态，解释性内容通过项目通用 `PanelTooltip` 的 `simple-tooltip` profile 在鼠标与键盘聚焦时提供，禁止回退原生 `title`
或另建注释系统。Host 拥有 mount、exact `panelInstanceId`、关闭确认与本机偏好落盘；AS2 的 `GameSettingsPanelService` 是 15 项游戏设置、36 项逻辑键位、作弊命令与流程救援的最终裁决者，Web 不直接写 `_root`，也不得访问
localhost `/console`。

2026-12-19 成长策略增量：`levelUpPolicy=immediate|transition` 随玩家存档 `others.设置` 保存，默认即时；旧档缺字段及非法值在 `SaveManager.applySettings` 准入时回退即时并置 per-save migration latch。原始读取和 canonical 编码不补默认；切换到缺设置的旧槽位也必须重置，不能继承前一槽位的过图偏好。设置只改偏好，禁止从设置页结算经验、重建角色或恢复 Buff。

现役持久 owner 为 `SettingsAuthority v2`，完整状态、operation/attempt、context/owner 与未知结果准入保持原合同。字段源为 `launcher/contracts/settings-authority.v2.json`，`tools/generate-settings-authority-schema.js` 同步 AS2/C# 表。
新 15 项投影编码为 `cf7.settings.payload.v2`，第 15 项 `s14=0|1`；冷读兼容原 14 项 `cf7.settings.payload.v1` **原字节**。receipt/digest schema 仍为 1，SHA-256 覆盖完整 canonical 前缀与字节。
Host 对旧 Confirmed/Unknown receipt 只按旧 raw SOL 精确核对；AS2 为旧档补即时后投影已变，`installRecovery` 不继承旧 durable/operation，须一次正规保存才能确认新 15 项投影。未解锁的未知结果不能借迁移放行；旧 14 项仅保留历史 canonical/冷读兼容，live snapshot/apply 必须完整当前 15 项，Web 不给不支持的 runtime 虚构策略字段。

Bootstrap 双向核对生成合同的 protocol/canonical/receipt/digest/key schema 与语义 fingerprint，缺失、未来版本或错配均在载入存档前拒绝。新 AS2 未取得匹配元数据时普通存档、迁移、删档与奖励重试也禁写；重握手只撤销准入，不丢弃历史 receipt/未决事务。
现役 Runtime v2 policy、promotion 与最终每日包共同验证实际 Core 常量、三包编译来源和部署 Web；源码领先正式 runtime 仍只是 `pending_promotion`，不要求每提交编译或晋升。详见 [#499 交付与原生门](../docs/reports/CFN-499/README.md)。

“画面与战斗”中的策略控件显式区分保存偏好和 AS2 只读 `growthPolicy.effective`。普通战斗允许过图升级；基地/非战斗、健身、挑战和书中临时角色按领域规则即时成长，偏好保留。切回即时在下一次合法成长入口或成功过图结算。过图只提交等级、技能点和身价并合入新角色初始化，沿原转场继承 HP/MP 绝对值，不另补升级回满或升级特效。文案须提示即时重建会清场内 Buff、过图期间没有局内升级回血/回蓝，以及旧包读档可能裁剪合法溢出经验的回退风险。生产玩家 HUD 由 Native 绘制，XP 轨道和百分比仅显示钳制，累计经验/分子事实保留；不恢复已归档 Flash HUD 或设置 fallback。

镜头倍率的视觉反馈复用 `PanelHostController` 打开任意面板时已有的 `FlashSnapshot.Capture`。只有 `settings` 初次打开且内容区不是空白黑帧时，Host 才把同一 16:9 内容裁切按原始像素尺寸编码为 JPEG quality 90，并以临时
`flashPreview:{v:1,source:"entry_flash_snapshot",width:<实际宽>,height:<实际高>,dataUrl}` 附到 initData；禁止再生成 `512×288` 低清代理或静默降采样。协议只接受正 16:9、最大 `4096×2304`、data
URI 最大 `8 MiB` 的 Host 生成帧，超限或编码失败明确降级无预览，不以降质绕过；same-panel rebind 只复用该实例内快照，close/reset 后立即丢弃，不落盘、不记录 base64。黑帧判定必须同时考虑平均亮度、亮度跨度、方差和高亮采样：均匀近黑帧继续拒绝，
暗色但有结构的基地/关卡画面不得仅因平均亮度低于阈值被丢弃；Host 只记录数值统计、实际宽高与编码长度，不记录图像内容。Flash SA 是 DPI Unaware 且所在显示器 DPI 高于窗口 DPI 时，`GetClientRect` 对 PMv2 Host 返回物理输出尺寸，但窗口 GDI
client DC 仍是较小的 96-DPI 逻辑缓冲；Host 必须逐轴按 `windowDpi/monitorDpi` 计算 source，以 `StretchBlt` 填回同一物理 output。其他 awareness 或无高 DPI 差值保持 1:1；
source/output/awareness/DPI 必须进入数值日志，GDI copy 返回 false 必须显式失败，不能把未写区域当作有效黑边继续编码。Web 在接收首个权威 snapshot 时冻结入口基础倍率，点击“打开镜头预览”后以 `目标 basicZoomScale / 入口基础倍率`

对静态帧做居中 CSS 缩放；入口基线必须按 16:9 在左侧舞台内取受宽高共同约束的最大可用尺寸、完整铺满自己的视窗并保留原图自然像素供放大取样，不允许继承旧内联固定宽高或新增 `max-width` 像素帽造成大片空边、缩小或失真。小于入口倍率允许露出未知外围区提示，大于入口倍率显示实际裁切。
`cameraZoomToggle=false` 表示游戏固定应用所选基础倍率，不表示禁用倍率；`true` 才表示游戏会围绕同一基础倍率动态变化，切换模式不得重置或遮蔽当前倍率。二级页常态只显示“入口静态帧 / 非实时画面”，完整解释放入通用注释；捕获、空白帧、编码或 schema
校验失败时展示可理解的无预览态且不得阻断面板打开，也不得另起实时抓帧通道。Agent Runtime 只开放 exact `settings` 与 `settings_camera_preview` 结构化诊断入口；后者固定为 `settings + initialView:"camera_preview"`，
必须在权威 settings snapshot 后进入二级页。真实闭环先以 Flash metadata-only grant + `window.list` 等待启动期小 surface 收敛，再以 fresh WebOverlay WGC 检查最终画面；该便利入口不扩张 Flash
pixels/input，不执行设置 apply/save，也不允许自由文本视图参数。

36 键表以逻辑 ID 和默认顺序为权威，在四个快捷药剂键前固定增加“药剂组切换键”，默认为 `6` / keycode `54`。携键表的 snapshot/apply 必须精确携 `keySchemaVersion:2`，现役权威 envelope 为 settings v2；旧 v1 结构仅保留既有兼容读取。旧 33/35 键存档按 ID
保留已改值并追加缺项；若 `54` 已被旧动作占用，必须保留原绑定，按冻结 fallback 顺序给新动作选择空闲合法键并向 Web 投影一次迁移提示；不得以重复键进入运行时双路由。非法物理键回落默认，无关历史重复键或保留键仍允许先投影到 Web 供逐项修复，但 apply 必须全表唯一、拒绝
Esc/F1–F12 且不自动交换。显示标签不是身份：AS2 遇到未就绪翻译、空值或字面 `undefined/null` 必须回退逻辑 ID，Host 对成功 snapshot 中的占位标签 fail-closed，Web 仍以逻辑 ID 作最后显示兜底。键位页在 `1024×576`
基准画布上采用左右两列分区板和组内 2/3 列紧凑网格，36 项必须同屏可达且不依赖内容区纵向滚动；密度来自缩短标题留白、行距和“文字末端到按键控件”的空隙，不得再靠不可读小字换空间。当前基准门要求键名与按键值均至少 `12 CSS px`，逐行实测文字—控件最大间距不超过 `9px`。`KeyManager`
 的订阅身份是逻辑键名，刷新只重建逻辑名到当前物理键的投影；KeyDown/Up、长按、双击、重复与组合键均须在改键后继续跟随，读档后必须调用刷新。性能等级协议只接受 `0|1`；历史 `2|3` 在 snapshot 时归一为 `1` 并置 migration latch，只有 durable save
才清除。

游戏设置和键位使用草稿、显式“应用并保存”。apply 除 `expectedRevision + keySchemaVersion:2` 外由 Host 绑定 owner/context、state token 与 operation/attempt 身份；AS2 重新校验 15 项设置与 36 键，经 authority mutation 应用运行态再 `flushDurableNow()`；应用成功但落盘失败返回 `applied=true/durable=false`
并只允许原目标重试保存。开始应用后的异常返回 `apply_ambiguous`，Web 经 exact reconcile 核对，普通 snapshot 不能解除未知写锁，也不重放写。音量滑条即时 preview，另有现役界面音效试听；恢复租约必须先于任一音量 setter 挂起，若第二个 setter
或试听抛错则立即尝试双项回滚，回滚仍失败时保留首次基线并重挂 30 秒租约，供 timer、cancel 或 exact close 重试，不能留下无恢复机会的半应用音量。Host 偏好沿用 `UserPrefs` 并逐项即时保存/失败回滚；Web 偏好只聚合各消费者既有 localStorage key，
不新造第二份配置，长驻模块在下一次 open 重读。点歌器的三项 Flash 权威规则与现有 Web 点歌器主题统一归入“本机与 Web”页；前者仍随底部 apply/save，后者仍沿用原 localStorage key。

打击伤害数字是独立的机器全局 Host 偏好，不进入上述 15 项 AS2 snapshot/save。Web “本机与 Web”页直接配置 `hitNumberMode=off|balanced|total|classic|detail` 与 `hitNumberWorldRowLimit=0..1000`，
逐项经 Host 白名单即时落盘；空数字输入非法，非零值限制全局攻击行，有限 `detail` 还对每目标只保留最新六行，`0` 才明确解除两层产品上限并保持真正无限制。Host 保存失败必须回滚内存值与控件。配置成功后 `FrameTask` 立即用新 generation 重排，Host 只向 AS2
发布 `H0/H1` 来源开关；AS2 不知道行为模式或世界行上限。旧 `_root.是否打击数字特效`、`_root.同屏打击数字特效上限`、Flash 随机散开/对象池 renderer 与 V8 HitNumber reducer 均已退役，不设 fallback；`classic` 是 C# 对旧
Flash 散射/14 帧动效的兼容复刻，不恢复第二套 renderer。有限上限只裁剪世界攻击行，所有模式仍保留舞台外 100px 余量剔除和自然寿命；`detail` 按每发攻击 Burst 原子展示逐段且有限档不拆攻击，布局按实际数字和属性标签边界扩格/缩列，不截断逐段事实；`balanced`
以目标锚定摘要保留同目标最近三次 Burst，并复用总伤的最新段来源色→Burst 贡献主体色、属性来源色、固定效果色、emoji、贡献比例与精确吸血/护盾；四模式共用一份 11 色语义，逐段项不做聚合色插值，贡献可见度与模式标签密度分离。`total` 按目标维护 1.25 秒静默窗口，保留旧总伤的颜色过渡、

按贡献状态、精确吸血/护盾、渐进总伤/hit、MISS 忽略、淡出续击恢复与最新目标置顶语义，并补齐伤害类型/粉碎独立文字槽和非 MISS 零伤来源色；旧二段冲击脉冲按平衡字号封顶。balanced/detail 也按最新受击目标最后绘制。精确历史与世界表现分离：不得占用 `Alt` 或任何战斗键，
暂停态设置面板通过 Host-local `hit_number_ledger` 分页读取固定 32,768 段环形账本；Host 只在请求时物化 JSON，并显式报告溢出与最老 Burst 可能不完整。`off` 发布 `H0` 后不再接收新段，既有账本保留到 reset 或容量覆盖。

作弊输入后端在所有模式都可用。“游戏”页首屏直接提供紧凑命令输入、二次点击执行和“作弊码帮助”，不再保留重复的顶层“作弊码”专页。完整用户帮助由 `launcher/web/help/cheat-codes.md` 逐条维护；每行恰好一个可复制指令，复制不执行。普通模式展示完整文档；挑战模式只截取文档内冻结
marker 的 `hardmode/easymode/challengemode` 三条模式切换帮助，不等于禁用开发后端。文档必须覆盖实际 `cheatFunction` 与现役前缀，并禁止出现 localhost `/console` 用法。
`#get/#eval/#set/#_root/#func/#code` 都能调用带副作用的路径，必须保守分类为 save；所有 save 类命令在进入旧后端前先置脏，后端若在部分写后抛错则返回 `command_ambiguous + requiresReconcile`，不得返回确定未执行，也不得自动重放。
常用作弊码的“一键执行”包装仍明确留给后续修改器迁移，不进入本设置面板。

强制控制只保留“尝试复活”和“返回基地”，并置于默认“游戏”页首屏：前者单击后委托 `StageRunSession.requestReviveLocal` 的共享扣币与 exact-hero respawn 事务，不直接改 HP、不重开旧 Flash 复活弹窗、不绕过
`DisableResurrection`；后者单击后立即调用现役返回基地流程并关闭面板。两条 wire payload 都是 exact `{v:1}`，不接受旧 `confirmed` 字段；作弊执行仍保留独立二次确认。安全退出已有其他入口接管，不在这里重复。

设置面板只管理已定义的偏好与操作意图；游戏输入准入由 `SessionInputAuthority` 负责，wire 形状以现役 AS2/Host 实现为准。
改变输入协议时覆盖序列化、socket、AVM1 消费与取消恢复；设置的真实布局、试听、键位、复活/返回基地和保存重启读回按现役验证路线执行。

只有 Armed 且收到 `sv:2` 的 Done 状态才能签发一次 `EXIT_CONFIRM` capability；Router 必须调用 widget 的 one-shot consume 后才执行普通退出。raw、重放、未 Arm、Saving、Failed 或已消费的 `EXIT_CONFIRM`
 一律拒绝。Failed 只显示取消/重试，重试只重新派发 `SAFEEXIT`；Done 无操作自动收起也不得退出。Ctrl+Q 等明确 emergency、Flash 僵尸进程和 fatal shutdown 是独立止损路径，不继承 Done capability，也不能被写成普通安全退出成功。

<a id="u13-garage-purchase"></a>
### U11 修改工具四页 Web 化（2026-11-01 源码施工）

U11 从“是否迁移待选择”进入源码施工：NativeHud `SETTINGS` 改为 AS2 `openModifier`，由 AS2 生成会话 token 并发 `panel_request panel="modifier" source="nativehud_modifier"`。Host
`OpenModifierPanel` 只接受该 exact source 与只含 `token` 的 initData，再由 `ModifierOverlay` 在 1016×484 独立 composition 浮窗（843×400 逻辑设计）中承载：不注册普通 Panel、不申请面板暂停，
保留旧修改器的浮动尺寸、四页布局与顶部标题栏拖拽。Web 只能消费授权目录和发白名单命令，AS2 保留全部写权威与 dirty 语义。旧 Flash `修改工具界面` 继续保留，不删除 placement、不宣称已退役。

| Web cmd | C# action | AS2 handler | AS2 response task | 写状态 |
|---|---|---|---|---|
| `snapshot` | `modifierSnapshot` | `readSnapshot` | `modifier_response` | 读 |
| `items` | `modifierItems` | `readItems` | `modifier_response` | 读 |
| `units` | `modifierUnits` | `readUnits` | `modifier_response` | 读 |
| `query` | `modifierQuery` | `readQuery` | `modifier_response` | 对账 |
| `grantMoney` | `modifierGrantMoney` | `applyGrantMoney` | `modifier_response` | 金币 +100000 |
| `grantKCoin` | `modifierGrantKCoin` | `applyGrantKCoin` | `modifier_response` | K点 +100000 |
| `spawnItem` | `modifierSpawnItem` | `applySpawnItem` | `modifier_response` | 世界拾取物 |
| `levelAction` | `modifierLevelAction` | `applyLevelAction` | `modifier_response` | 关卡调试 |
| `grantTask` | `modifierGrantTask` | `applyGrantTask` | `modifier_response` | 主线任务 |
| `spawnUnit` | `modifierSpawnUnit` | `applySpawnUnit` | `modifier_response` | 场景单位 |
| `spawnMerc` | `modifierSpawnMerc` | `applySpawnMerc` | `modifier_response` | 雇佣池 + 场景佣兵 |

写策略：Web 生成 `mod.<...>` operationId，AS2 先写 `applying` 收据再执行，同 operationId 只回缓存；Host 单写飞行，超时/断线/无法验证的写保留 `recoveryToken/recoveryOperationId`，后续写只返回
`reconcile_required`，只能 `query`。浮窗 exact close 由 `ModifierOverlay` 发送 `modifierPanelClosed`；`finish_stage` / `test_space` 先返回 `closeAfter`，由关闭命令在浮窗退出后执行。
挑战模式拒绝打开与写入。协议字段 `levelAction` 不得改回 `action`，因为后者是 Host 可信信封保留键。

修改器的历次施工与验证范围见[修改器 Web 迁移](../docs/修改器-Web迁移-施工与验证-2026-11-01.md)及[历史归档](../docs/archive/as2-web-panel-migration-history-2026-11.md)；历史单包编译不代签当前三包与正式入口。

### U13 车库购车（2026-09-30 本地施工）

**适用场景**：购车报价、扣费与保存。**当前权威**：AS2 车辆权益和一次性事务。
**最小验证**：GaragePurchase focused 与 Web harness。**何时扩展**：持久写及权益改变追加保存确认、重启读回与真实旅程。

车库三个车辆按钮统一调用 `_root.打开车库购车(vehicleId)`；根桥与 `GaragePurchasePanelService` 编进 asLoader，独立基地 SWF 不复制服务类。已拥有车辆继续走原 `openWebMap`：自行车打开 defense，摩托车与越野车打开 faction。
主时间轴不再放置旧确认实例，原确认库元件保留编辑源。

`panel/domain=garage` 只支持 `snapshot / commit / query`，命令及 handler 对应关系登记在 [panel-contracts.v2.json](../launcher/contracts/panel-contracts.v2.json)。车辆身份为
bicycle、motorcycle、offroad；价格、驾驶门槛和说明从现役 `基建系统.dict` 的 XML 投影读取，Web 不接收任意扣费回调，也不传价格或车辆拥有标志。

购车面板沿用共享 `PanelScale`，以 1024×576 画布铺满游戏显示区域；非 16:9 浏览器预览等比居中。左侧展示原画烘焙的车辆，右侧列具体权益、报价与驾驶要求。价格与门槛仍取 Level 0，权益说明取 Level 1；更高级载具覆盖低档出行，不要求逐级购买，
地图剧情/发现条件与战备箱开放条件在购买前明确展示。

车辆 XFL 为唯一美术编辑源，图片取当前已发布 [基地 SWF](../flashswf/levels/基地场景合集.swf) 三处购车 opener 对应元件的第 1 帧；保留原稿透明度，裁去时间轴留白，统一展示朝向，排除 hover 描边帧。生成器
[bake-garage-vehicles.py](../tools/bake-garage-vehicles.py) 复用现有物品素材工作台的 FFDec 导出内核，产出
[三车图片与 manifest](../launcher/web/assets/garage-vehicles/manifest.json)。修改车辆 XFL 后先按其归属发布基地 SWF，再运行 `python -X utf8 -B tools/bake-garage-vehicles.py` 与同命令追加
`--check`；后者实际再生并核对来源/工具、字节、尺寸、体积及精确文件集合。文本来源/工具按 UTF-8 LF 归一摘要，SWF/WebP/JAR 按原始字节绑定，避免 Git 换行策略造成假漂移。图片读取失败保留权益与购买操作。

- AS2 snapshot 绑定车库根入口、稳定 world identity、存档 owner 与槽位。commit 在实际扣费前复验车辆身份、拥有状态、驾驶等级、余额和报价。已拥有返回 owned，无扣费或新增保存。
- 一次扣费、车辆标志写入和货币播报后进入 save_pending；严格保存成功才返回 applied/saved。相同 token 重复提交返回回执，待保存重试只执行同槽保存。query 只读结果，未解决的购买在重开时继续恢复。
- Host/Web 沿用 `PanelPendingCallTracker` 与 `PanelRequestMux`；结果未知查询原 token，关闭不清除未解决事实。普通 snapshot 不得替换所选车辆，query 不得用另一辆车的回执解锁购买。
- 车辆标志继续由现役地图、战备箱容量和材料商店/合成导航消费，不新增存档 schema 或另一套权益规则。

验证入口：`scripts/run-garage-purchase-tests.ps1`、`GaragePurchaseTaskTests`、`tools/run-garage-purchase-harness.js`，以及现有 panel-contract、存盘调用点与受影响
Host/SaveManager 门。
共享服务和情报名词注记配色归唯一色板，普通/发布树均执行现役 strict 样式门，保持颜色与透明度一致。
历次候选、保存重启读回与正式入口的证据范围见[历史归档](../docs/archive/as2-web-panel-migration-history-2026-11.md)。

<a id="u7-stage-doors"></a>
### U7 地铁与彩蛋选关

隧道据点 `DefineButton2_64` 与彩蛋地图电脑分别调 `_root.加载外部UI("flashswf/UI/地铁线路.swf")` / `("flashswf/UI/彩蛋地图关卡界面.swf")`；两个 URL 在 UI 管理脚本顶部转接新 Web 面板 `subway` /
`egg-stage-select`，发送失败可见报错且不回流旧 SWF。旧 SWF/FLA 保留不删，通用 UI 宿主不退役。C# `StageAdmissionTask` 读取 `data/stages/entry-policies.xml`，按请求核对入口归属、目的地、固定难度和当前角色事实。Web
展示返回的快照，AS2 的 `SubwaySelectPanelService` 和 `EggSelectPanelService` 在核准后调用现有进关执行链。奖励待领取时仍会阻止新的关卡会话。进入成功后 Web 关闭面板。超时或断线时提示玩家观察游戏状态，重复请求不会重放进关。

| Web cmd | C# action | AS2 handler | AS2 response task | C# panel_resp | JS handler | 写状态 |
|---------|-----------|-------------|-------------------|---------------|------------|--------|
| `snapshot` | `subwaySelectSnapshot` / `eggSelectSnapshot` | 对应服务 `handle("snapshot")` | `subway_select_response` / `egg_select_response` | `panel_resp domain=subway / egg_stage_select cmd=snapshot` | 对应 `RequestMux` callback | 读 |
| `enter` | `subwaySelectEnter` / `eggSelectEnter` | 对应服务 `handle("enter")` | 同上 | `panel_resp … cmd=enter` | 进入确认 callback | 关卡会话进入（不直接改存档） |

地铁面板投影四站帧状态（新市场站未达 彩蛋≥4 且 主线≥67 保持锁定帧）与四条目：清理总备处（主线≥45 可见）、突袭新市场（彩蛋≥4 可见）、自由广场防守（主线≥20 可见、仅展示）、环线东北站探索（恒可见）；彩蛋面板投影 密林深处（简单，无进关门）/ 机器游荡区（简单，彩蛋≥4 且 主线≥67）/
密林中央（冒险，彩蛋≥11），未达门槛显示"尚未解锁"原因。关闭不通知 Flash（无已加载旧 UI 需清理），pause 随普通 Panel 生命周期释放。

验证入口：`scripts/run-subway-select-tests.ps1`、`scripts/run-egg-select-tests.ps1`、`SubwaySelectTaskTests`、`EggStageSelectTaskTests`、
`node tools/test-subway-select-runtime.js`、`node tools/test-egg-stage-select-runtime.js`，另有 panel-contract 与 CSS bundle 门；明细见
[testing-details](testing-details.md#suite-stage-doors)。真机人验（入口、进关转场、返回）待验收窗口。

## 3. C# 接入清单

地图内容工作台的 `map-workbench / map_workbench` 是 Host 本地 authoring 域；定义／人物／驻点／规则与素材由同一 C# 内核维护，任务端点只补丁写原任务 JSON。生产地图在页面创建前注入 C# 校验后的定义，运行时 snapshot v4、HUD
outline、当前地点、任务与 NPC 投影由同一 C# 地图域基于有限 AS2 事实计算。`map_domain` 仅 XMLSocket，Web/HTTP 不能上传实时事实；AS2 执行导航前再检查会话／内容／事实 revision／scene epoch 与生命周期，不保留旧解锁 switch、
别名或选址 fallback。结算后前往只记录意图，终态、exact close、pause lease 释放后才 fresh resolve。作者预览在隔离子文档复用生产 MapPanel，消息受 exact Window／同源／本轮 session 限制，直接使用 C# 原因树和方案 A/B；
没有全解锁伪状态，也不执行游戏写入。应用／撤回是有摘要与恢复记录的多文件批次，重启生效，不是多文件系统原子事务。见[地图内容工作台](../tools/map-workbench/README.md)。

新增生产 panel 的 C# 最小接入面：

- `launcher/src/Tasks/*Task.cs`：NpcShop/Crafting 是两个冻结参考消费者，Hairdresser 与 Settings 是后续真实消费者，四者组合同一 `PanelPendingCallTracker<TContext>`；不得另建 pending map、
  timer、backend callId mux 或第二套 transport cleanup。领域 Task 仍独占 payload/response 白名单、写门和 reconcile 裁决。四个消费者只是组合式先例，不是通用基类或批量迁移授权；未来领域须先以真实生命周期证明同构，并在冻结
  Web-only 的同轮删除旧 renderer/fallback 与重复 pending 机制，不能先抽象后找用途。`MaterialShopAccessTask` 是 dedicated Host→AS2 authorization bridge，只持 fid/correlation，不是领域
  pending tracker，也不持 transition timer；唯一 deadline 归 `MaterialShopNavigationCoordinator`。
- `launcher/src/Program.cs`：创建 Task，注入 `WebOverlayForm`，传入 `TaskRegistry.RegisterAll`。
- `launcher/src/Bus/TaskRegistry.cs`：注册 AS2 response task，例如 `xxx_response`。
- `launcher/src/Guardian/WebOverlayForm.cs`：
  - Task 字段（如 `_petTask`）与 `SetXTask()` 注入方法。
  - `HandlePanelMessage` 覆盖所有 Web cmd。
  - `OnSocketDisconnected()` 始终逐 Task 触发生命周期清理；采用 F2 helper 的 Task 由自己的 `ClearPending()` 委托 helper drain，不让 `WebOverlayForm` 直接依赖 helper，也不保留 Task/helper
    双轨 pending。两种形态都必须在断线时清 pending，防止旧回包错配新会话。
  - `ResolvePanelCloseGameCommand()` 明确 close 是否通知 Flash。

- `launcher/CRAZYFLASHER7MercenaryEmpire.csproj`：当前 SDK-style 会自动包含 `.cs`，但迁移时仍要确认构建清单没有旧式残留假设。
- `launcher/tests/Tasks/*TaskTests.cs`：至少覆盖断连错误、cmd→action、Flash 回包重写、unsupported cmd；采用共享 helper 的 Task 另固定 ready=false、read/write send-false 与 timeout、
  active/recent duplicate、重复/迟到 response、response-timeout 单终态、`ClearPending()` / `Dispose()` drain 与 shutdown 后不复活。

禁止只新增 JS 和 AS2 service 而漏 C# 分发层。C# build 通过也不代表协议能到达 AS2，必须有 Task 级测试或游戏内验证。

## 4. AS2 接入清单

AS2 侧修改必须遵守：

- 新增 / 重建 `.as` 必须 UTF-8 with BOM；优先复制现有 `.as` 改名保留 BOM。
- 新增 boot 期 `.as` 入口：asLoader.xml 已塌成单帧 `#include _collapsed_frame.as`（见 [docs/asLoader-README.md](../docs/asLoader-README.md)），不再直接改时间轴。内容接入现有 live source；
  确需新增顶层 source 时只向生成器唯一 `BOOT_SOURCES` 表增加一行，不另建 frame / stage 清单。运行 `node tools/assemble-collapsed-frame.js` 后必须再跑
  `node tools/assemble-collapsed-frame.js --check` 与 `node tools/check-bom.js`；根 `frameNN.as` exact-match、输入 BOM 和字节级生成一致性均为严格门。S0 / S5 / S9、异步与控制行为、S7
  杂项加载顺序归 `BootSequencer`；被引用的 class 自动嵌入，无需手动 include。
- response task 名必须唯一，并与 C# `TaskRegistry` 一致。
- AS2 注入改动用 `scripts/publish-asloader-modules.ps1` 同步 `scripts/asLoader.swf`、`scripts/asLoaderLogic.swf`、`scripts/asLoaderShared.swf`，报告三包各自的编译证据；单包刷新不构成交付。
- 现役 `scripts/compile_test.ps1 -Target publish` 会转发上述脚本，是三包兼容别名；`-VerifySwf scripts/asLoader.swf` 不表示只编一包。
- 没有 fresh trace、Output Panel 副本或 IDE 复核时，不能说“Flash 编译通过”。
- 写存档、金钱、K点、背包、伙伴、宠物、任务状态后，必须对齐当前 save dirty / autosave 机制，不能只改内存对象。

AS2 smoke 的成功边界按 [testing-guide.md](testing-guide.md) 与 [FlashCS6自动化编译.md](../scripts/FlashCS6自动化编译.md)。`publish_done.marker` 只能证明 JSFL 触发结束，不能单独作为成功依据。

## 5. Web Panel 接入清单

生产 Web panel 至少满足：

双栏工作台的 layout profile、密度、排版、颜色、状态、动效、命中区、焦点、生命周期、组件边界和 visual atlas 统一见 [workbench-ui-system.md](workbench-ui-system.md)。本文只保留跨 AS2 / Host 的权威与迁移闭环，
不复制前端系统全文。

- 正式模块位于 `launcher/web/modules/`，不是只在 `dev/`。
- `Panels.register(id, ...)` 或懒注册表 `panels-lazy-registry.js` 已接入。
- `onOpen` 初始化 session、pending、busy、runtime snapshot。
- `onClose` 清理 pending、busy、timer、tooltip、hover、DOM 订阅。
- close 按钮、ESC、backdrop click 必须进入同一 `onRequestClose(reason)`，先把 exact owner 的关闭意图送入 bridge。Team/blackmarket/warlord 等 Host-owned close 只有收到 authoritative
  close/force-close 后，`Panels.close()` 才清 visual/owner 并调用幂等 `onClose`（强关另调用 `onForceClose`）。Stage Select 这类关闭本身没有 Host 事务的 ordinary panel，可在 `Bridge.send`
  同步接纳消息后本地关闭；但 `false` 或抛错必须保留 active panel、owner、pending/busy，显示可见错误并允许同实例重试。所有类别都禁止先销毁再发送。
- blackmarket O1 观测只在 `CF7_BLACKMARKET_SOFTLOCK_OBSERVATION=1` 时启用。Web 以 exact panel/document/sequence 每 10 秒发送只读 heartbeat；Host 再绑定当前 panel instance、Host
  document generation 与 socket generation，按生命周期最多记录 64 条，并用独立 observation-only call 获取 AS2 `businessOwner/pauseOwner/sceneOwner/frameSequence`。
  close/rebind/pagehide/socket retirement 会清理探针；该通道不得增加 retry、deadline、watchdog、自动 close、状态写或修复行为。
- 任何 async callback 返回时要校验 session，避免旧面板回包污染新会话。
- 用户可输入文本进入 `innerHTML` 前必须 escape；优先用 `textContent`。

- tooltip 必须显式选择宿主 profile：`simple-tooltip` 只承载有界短提示；密集物品/装备/技能格使用 `dense-inspect`，浮层 `pointer-events:none`、基础→rich 连续替换、仅正文溢出时稳定停留 1000ms 进入检视，由原触发物接管
  wheel/PageUp/PageDown，离开、新 owner 抢占或 Esc 即退出（指针路径 Esc 只退出检视回到 scan，不没收浮层也不冒泡给面板层；键盘 focus 路径 Esc 关闭整个 tooltip）；需要玩家主动滚动或操作的长文使用显式激活的 `pinned-inspector`
  固定侧栏（header 经 `opts.title` 常驻实体 displayName），普通 hover 不得覆盖。不得再要求玩家把鼠标移入密集格上的浮层；若固定检视器加入按钮/链接，必须升级为具备焦点合同的 popover/dialog。完整几何、退出与语料门见
  [workbench-ui-system.md](workbench-ui-system.md)。
- 运行态 WebView2 是游戏 UI renderer，不是文档浏览器：Overlay 统一加载 `css/game-ui-behavior.css` + `modules/game-ui-behavior.js`，默认抑制文本选取、原生 `dragstart` 拖影与 `contextmenu`；
  真实编辑器只通过 `input/textarea/contenteditable/[data-browser-native]` 显式放行。不要在各 panel 重复绑一套互相冲突的 `selectstart` handler。
- 固定 1024×576 设计画布走 `.panel-scale-shell + PanelScale` 时，生产 CSS 必须为对应 `data-panel` 声明 `#panel-content { inset:0 }`；否则会静默继承通用 `4% 6%` 卡片内缩，在任何分辨率下都浪费一圈可用空间。
  dev harness 不得用全局 `#panel-content{inset:0}` 遮掉这项生产约束。

- **颜色必须走 token，禁止新增硬编码 DLS/θ-域/技能/调制色值**：canonical 色表见 `docs/dls-color-system.md`；新面板只能使用 `--dls-*`、`--theta-*`、`--wb-semantic-*` 及 skin 覆盖的
  `--wb-accent-*`，不得在 `panels.css` 中再写 `#4ec9f0`/`#3dd5ff` 等一次性色值。
- runtime 文本必须考虑 1024×576、1366×768、1920×1080 视口，按钮文本不能溢出。

使用资源时，必须有 fallback：图标、头像、背景 missing 时不能让 panel 空白或 JS 抛异常。`Panels.init()` 会预热共享图标 manifest，`Panels.open()` 把该加载尝试作为所有生产 Panel 的 required-assets 门，完成前不进入
`create/onOpen`；新迁移面板不得再假设玩家先开过商城，也不应各自复制“先 `Icons.load()` 再发业务快照”的竞态代码。manifest 失败时 `Icons` 以空 map 完成并让面板走缺图 fallback，不永久锁死 Overlay。普通物品图标若只需要 URL 用
`Icons.resolve()` 首帧静态显示，列表/格子里的可动画图标用 `Icons.html()` / `applyIconToImage()` 交给共享模块播放，只有 manifest 显式声明 `playback` / `animated` 的图标才会按时间线切帧。

迁移 Flash MovieClip 素材时，manifest 不能只记录“静图 / 多帧图”二分。必须保留时间线语义：父 sprite 首帧纯 `stop();` 时父级停在第一帧；若第一帧内有自播放子 MovieClip，子层仍应独立播放，不能把整件素材误折叠为普通静图，
也不能按子层周期最小公倍数预合成全量大序列。图标素材先用 `tools/bake-icons-offline.py --animation-structure-audit-only --ffdec-timeout-seconds 120` 审 `animationStructureCandidates` /
`animationStructureParentStopNested` / `animationStructureUnsupported` / `spriteGraphErrors[].error=swf_xml_timeout`；`--ffdec-timeout-seconds` 作用于每个 FFDec
子进程，PNG/SVG/XML2SWF 超时按对应 export error 的 `exitCode=124` 审。生产推广用
`--animation-candidates-only --animation-candidate-report tmp/icon-animation-structure-audit.json` 复用结构审计候选，并可配 `--animated-candidate-max-source-frames` 在
PNG 导出前跳过超长周期候选；每轮仍应按 `--name` 分批审首帧 oracle 与体积，批量推进走 `tools/promote-icon-animation-candidates.py` 汇总
`animated|visual-static|budget-static|unsupported-static|timeout`。父级纯 `stop();` 的图标应写 `playback=static-first-frame` 并移除 `f2` 运行时引用，不能让 FFDec 导出的后续变形帧变成循环动画。
图标素材若父首帧、stripped base 全透明且只有一个自播放子 MovieClip，可写成 `playback=nested-animation` 的全画布 `frames[]/timelineFrames[]`，第 1 帧复用原父级首帧以守住既有偏移；若父第 1

帧直接挂一个或多个可动子层且层深度不与静态 base 交错，写 `nestedAnimation.strategy=direct-layered-icon-canvas`，运行时用 `Icons.html()` 生成 base+layers wrapper 并按层独立播放。direct-layered
图标导出时应烘焙 PlaceObject 上可支持的滤镜，并用父首帧 oracle 做小范围自动 `offset` 校准；layer frame 可按透明包围盒裁剪，使用 `cropX/cropY/cropWidth/cropHeight/canvasWidth/canvasHeight` 在 Web
侧放回原 256 画布位置；`filters` / `offset` / crop 字段都是导出审计与还原元数据，不是手工 offset 表，也不要求 Web 运行时实现 Flash 滤镜。复杂嵌套只进 `nestedIconCanvasUnsupported` /
`nestedIconLayeredUnsupported`。图标动图进生产目录前可用 `--max-animated-icon-bytes` 设置单图标体积门槛；超预算条目必须记录 `animatedIconBudgetSkipped` 并回退静态首帧；多帧候选若视觉上只有同一 `uri + crop`，
必须记录 `animatedVisualStaticDowngraded` 并回退静态首帧，避免无意义运行时 tick。纸娃娃素材以 `nestedAnimation.autoPlayingDescendants`、
`playback=static-parent-nested-animation|nested-animation`、重复帧 `duplicateOfFrame` 作为当前契约；能直接分层的 child MovieClip 进一步写 `nestedAnimation.layers[]`，包含 stripped
base 之外的子层帧、矩阵与 `drawOrder`。连续重复显示帧应保留为播放时长而不是重复实体帧：`frames[]` 可作为完整逻辑帧/审计明细，运行时优先读取 `timelineFrames[]` 与 `durationFrames`。图标与纸娃娃运行时都必须通过

`web/modules/asset-timeline.js` 解释这些字段；`icons.js` / `dressup-doll-renderer.js` 只保留各自的 DOM、URL、Canvas、matrix/origin 逻辑，不能再分叉实现播放时间线。导出端的 digest 去重、
`duplicateOfFrame` 与连续 hold 压缩同样必须走 `tools/asset_timeline_export.py`；图标可按 `uri` 合并，layered 图标判断是否动起来必须把
`cropX/cropY/cropWidth/cropHeight/canvasWidth/canvasHeight` 纳入 identity，纸娃娃必须把尺寸和注册点纳入 identity key。`python tools/test-nested-animation-stop-semantics.py`
是父级首帧 `stop();` 只冻结父时间线、第一帧内未停止子 MovieClip 仍播放的固定回归。

## 6. Close 与旧 Flash UI 副作用

Host 关闭请求在接纳时冻结原 endpoint、Host 生命周期与输入接纳代次。页面业务 reason 不授予原生关闭 cause；
所有生产页面的 close（含普通面板与 lazy cancel）携带该次 open 绑定的非空 `panelInstanceId`；
发送端须在本地清理前保留原身份，不以无身份兼容回退或当前全局实例补盖迟到请求。
迟到的关闭、timer、controller 回调、情报响应和两层 UI 投递均复核原租约，最终发送使用捕获的 Core。
authority gate 与 commit 后分别复核；提交抛错保留 Unknown，只清理原资源，不导航或重做业务。
普通关闭等待物理鼠标键与 ESC 释放；legacy ESC 仍先交原页面处理子页返回。
普通情报、帮助阅读窗口切到其他应用时保留当前面板实例与阅读状态，不把 `Deactivate` 当作关闭，
不发送业务 close 或申请前台恢复。转场失活的显示抑制、实际捕获丢失及浏览器进程故障的清理仍分别处理。
只有 ReturnGame 可取得一次根窗口交接许可，必须在原页面仍存活时执行；退休后只允许同许可的内层确认。
新的 Open/Rebind/Replace 接纳立即撤权；fault/reset/dispose、返回栈与导航不取得归还游戏的焦点许可。
输入归属同时占位 Opening、Closing、settlement/loading、native edit 与不可用状态；清理失败不能发布 Game。
source/focused 与候选实机是不同证据，收口记录见 [本批施工](../docs/焦点输入与持久化修复施工-2026-10-13.md)。

普通技能页、地图维护工作台和美术维护工作台退出统一经 `TryCloseOrdinaryPanelExact`，
把通用暂停释放登记到 exact close 的执行期 commit；专用消息入口不能仅隐藏窗口后返回。
导航、Loot/构筑未知写恢复及 Warlord Action admission 继续按各自合同交接暂停，不能借普通退出清除其他责任。
`PanelOrdinaryClosePauseTests` 通过真实消息处理器和无窗口 Host 队列验证普通关闭、重复关闭、foreign 实例与后继替换，
只证明 Host 释放命令的配对，不代签 Flash 接纳或测试员现场复验。
触发链与验证见[暂停遗漏补修](../docs/焦点输入与持久化修复施工-2026-10-13.md#20261015-panel-close-pause)。

默认规则：Web panel close 不应触发旧 Flash UI 重排。尤其不要在 close、hire success、save success 这类回调里调用旧 UI 的：

- `gotoAndStop`
- `attachMovie`
- `排列*图标`
- 大量 MovieClip rebuild
- 旧 SWF 面板 refresh 函数

这类调用可能干扰 PanelHost 的 backdrop 移除、HUD resume、InputShield 清理和焦点恢复。确实需要 Flash cleanup 时，必须写清：

- 为什么纯 Web cleanup 不够。
- 发送哪个 `*PanelClose` gameCommand。
- AS2 handler 是否 no-op 或只清理状态。
- 验证项：关闭后再次打开、鼠标可点击、键盘焦点恢复、游戏输入准入恢复。

焦点恢复不能只采信 close 请求时的一次快照。Host 必须同时满足：close 开始时 CF7 为 foreground，以及真正执行恢复前的 live `GetForegroundWindow` 仍属于 CF7；玩家在两者之间切到 QQ、浏览器或其他窗口时 fail closed，不得用延迟
`Activate/Focus` 抢回前台。NativeHud 的 pointer gesture 也必须在 down 时冻结 exact widget/action/revision，并在 suspend、hide、capture loss、owner/session 变化或按钮外 release 时取消，
不能让旧 down 在 Web close 后重放。

地图属于可读但不总是可导航的 Panel。活跃关卡、胜负结算或返回基地 pending 时，AS2 `StageRunSession` 投影 lifecycle lock，Web 保留地图内容但对 `navigate/open_stage_select` 显示具名提示并零发送。
所有可能开始新关卡或切战斗场景的入口必须先向 `StageRunSession` 取得 exact reservation；loader 回调只有 exact pending owner 可 commit，supersede/abort/late callback 不能清除或采用后继请求。奖励表与 stage
drop 先停在 reservation staging，首次 gameplay init 先更新 drop index、成功后才替换奖励数组，任一失败不得部分污染旧场景。Stage Select、任务、竞技场与返回基地跨淡出回包使用 class-level exact envelope；Host
只接受正整数 `callId`，Web 的进入 pending 在 transport false/throw 时立即按原 `callId` 失败并清 busy。Web/Host 不得用隐藏按钮、直达入口或本地状态绕过该门。

经验规则：像 `kshop` 这类会暂停 / 恢复 Flash 状态的面板可以有 open/close gameCommand；像 `arena`、`team` 这类纯 Web 展示 / 操作面板，close 默认不通知 Flash。`arena` 的定制赛 `custom_result` 结算页是例外：
Flash 背后已停在竞技场战斗场景，关闭结算页必须由 Web close 携带 `returnBase:true`，Host 下发 `arenaReturnBase` 并让 AS2 调 `_root.返回基地()`，不能只隐藏 Web panel。`team` 内宠物子视图尤其不能在 close 时调用
`petPanelClose`，该旧命令会重建 Flash 战宠图标。

`warlord` 入口恒为 `productionWrites=false`；其 Web resolver 只是验证战棋循环的 fixture，不是产品候选规则、AS2 平衡基线或正式 fallback。AS2 战斗使用显式 handoff：Web 以 active instance 冻结战略
snapshot、命令和 input digest → `WarlordBattleTask` 复验邻接/AP/攻宽/棋子归属和目录身份 → Host 回 prepared ACK 后精确关闭沙盘并释放 `_webPanelPauseLease` → `ArenaCalibrationTask` 驱动 AS2
专用场景 → Host 复验 authority context、request/session/input digest 和逐单位 receipt → 重开同一战略态并单次应用。确定未投递用 `not_started` 恢复冻结态并允许重试；一旦可能投递，timeout、断线、非法 receipt 或
owner replacement 都进入 `unknown`，不得自动重跑非确定性战斗，也不得由 Web 和 AS2 各写一次结果。产品 AS2 不可用必须 fail closed，JS resolver 仅在显式 `battleAuthority=fixture` 的离线 harness 可达。

该链的“重开同一战略态”不得走通用 `panel_request`。现役合同固定为 `WarlordBattleTask → LauncherCommandRouter.TryOpenWarlordResumePanel → PanelHost`：专用入口校验
`phase-c-as2 / as2_battle_resume / productionWrites=false / battleAuthority=as2 / as2BattleSession=true`，并复验 request digest、session/request identity、冻结
state/command 与 client context；通用 `RequestOpenPanel("warlord", ...)` 继续 fail closed。UI invoker、缺失 handler、router 不可用、恢复包拒绝与 Host gate 失败都必须留下具名日志，不得再次静默丢失。

八张卡是 `data/merc/pets.xml` 的真实战宠 id `12/13/14/15/82/83/84/85`，`cardId=petId`，产品身份必须同时匹配 `petId + Identifier`；旧 `unitTypeId` 仅供 Demo 审计。Host 只从冻结战略态推导等级、HP
比例和已购升阶，AS2 用 `_root.宠物库` 再次复核目录并为每枚棋子构造隔离 `宠物属性` 副本。升阶仅接受该宠物正式 `Promotion` 中“基础训练 / 强化药剂 / 超级血清”的合法前缀，禁止读取玩家宠物快照、托管装备或把“常驻淬毒”等经济副作用带入演习。
`warlord.pet-economy-observation.v1` 只分开记录 `pets.xml` 目录基础 Gold/K/IncreasePrice 与 `piece.productionGoldValue` 战旗战略造价，固定
`observe_only/settlementPolicy=none/writesPlayerState=false/currentAs2SessionPriceSampled=false`。若以后让战旗承担真实战宠经济结算，必须另立版本化价格采样、写入、存档与对账协议，不得扩大本观测回执的权限。

## 7. 数据权威与转录

禁止裸手工转录以下数据：

- 金币、K点、倍率、消耗公式。
- 存档字段路径。
- XML / AS2 表里的宠物、佣兵、任务、关卡、物品定义。
- unlock 条件、主线进度门槛、等级门槛。

如果必须迁移到 JS / JSON，必须同轮给出：

1. 源文件路径与字段名。
2. 生成脚本、审计脚本或逐项对照记录。
3. 差异处理规则：哪些是故意改写，哪些必须与源一致。
4. 运行时 fallback：源数据缺失时显示什么，是否禁用写操作。

静态 JS 数据只能作为展示缓存或分类辅助；写操作必须由 AS2 权威路径重新校验价格、权限、槽位和状态。Web 端禁用按钮只是 UX，不是安全校验。

## 8. 验证门槛

迁移任务最小验证按改动面叠加：

Launcher 状态统一为 `compiled → candidate_built → candidate_executed → e2e_verified → promoted → standard_entry_verified`。`launcher/build.ps1` 只到
`candidate_built`；候选运行与领域 E2E 必须绑定实际 Core 路径、build identity、payload closure。只有同一身份完成 promotion，并从 `automation/start.ps1` / 根 bootstrap 标准入口复核，才可称“已部署 /
正式验收”。

| 改动面 | 必跑 |
|--------|------|
| C# Task / router / PanelHost | 局部 focused + 必要编译；集成候选跑受影响链；正式交付运行 `launcher/tests/run_tests.ps1`，构建/运行绑定精确 candidate。发布另走 promotion 与标准入口 |
| Web module / CSS / harness | 对应 browser harness 或静态 QA；没有入口时先补入口 |
| NPC/KShop/Crafting/Hairdresser 命令或数值边界 | `node tools/validate-panel-contracts.js` + `node tools/test-panel-contracts.js` + 适用领域的 shared contract vectors harness/xUnit；Hairdresser 不填占位 vector，另跑 `node tools/run-hairdresser-harness.js`；production policy 必须通过 `panel-cross-layer-contracts` |
| 共享 Tooltip / 三 profile 生命周期 | 下方 Tooltip 验证段的语料/性能/交互 runner 与受影响领域 harness |
| AS2 service / include / gameCommand | `scripts/compile_test.ps1` 的 fresh trace / fresh Output Panel 副本，或说明 IDE 复核状态；必须明确证据类型 |
| main XFL 旧 UI 可达性 / RSL 退役 | `node tools/test-audit-main-legacy-ui-reachability.js` + 发布前 `node tools/audit-main-legacy-ui-reachability.js --source-only` + CS6 `-Target main` 后 `node tools/audit-main-legacy-ui-reachability.js --require-swf`；另跑 XFL 三件套与 linkage scanner |
| 写存档 / 金钱 / K点 / 背包 / 伙伴 / 宠物 | 游戏内端到端手测 + 回读存档状态 |
| 文档入口、协议、验证入口变化 | `node tools/validate-doc-governance.js` |

**Tooltip 验证**：`powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-tooltip-corpus-audit.ps1 -TimeoutSeconds 999`；
`node tools/parse-tooltip-corpus.js`；`node launcher/perf/tooltip-audit/runner.js`；`node launcher/perf/tooltip-interaction/runner.js`；
另跑受影响领域 harness，覆盖完整真实语料、视口/hit-test、1 秒 dense 检视、轨迹抢占、owner wheel、键盘、pinned 显式打开/退出和 scope 销毁。

已退役 S0 的旧 xUnit、Node、Browser、Flash 与 candidate 记录只作历史审计，不再是当前迁移门。当前地图网格箱只认可最终 tree 上的 map-loot TestLoader、Host/Web loot 门、代表性 E2E 与正式发布证据。

无人值守入口遵循“受控直达 + 真实入口小门”双轨：

- 受控直达只可绕过旧 Flash 按钮查找；它必须从窄化 `agent_control` 动作进入正式 AS2 opener，再经 `panel_request`、Host 白名单、PanelHost 与领域 Task。不得直接开 Host/Web panel，也不得用 `/console` 调业务读写。
  迁移功能进入人工反馈期后，不得继续保留仅供测试环境切换的独立 feature flag/capability 分支；但尚未冻结为 Web-only 的其他领域，旧 AS2 入口可以按正式 `source` 语义有意保持服务化原生 renderer，而 Web 反馈面仅由另一个正常工作台入口进入。
  该隔离不是调试开关：两条路径必须共用领域服务，Host 在未放行切流前应 fail-closed 拒绝残留 legacy redirect；人工验收门通过后再单独裁决是否把旧入口切到 Web。**已明确冻结为 Web-only 的迁移（当前包括地图网格箱、基地理发店、仓库/战备箱、装备/角色构筑、NPC 商店、
  合成与技能教师）不适用这条双入口规则：不得保留 legacy renderer、fallback 或对应专项；地图箱的 direct/break 是独立掉落语义，不是 UI 回退。**
- 动作必须绑定专用 `cf7_agent_*` 克隆槽、当前 attempt/save runtime ack 与本轮新鲜 handoff；live slot、旧 attempt 或未 ready 均应零发送。受控进档顺序固定为：记录本次 `start` 日志水位 → 在该水位后同时取得 fresh
  handoff 与真实 `[LaunchFlow] bootstrap_reveal_ready: Flash reveal cleared`（watchdog 事件不计，缺失报 `title_frame_not_observed`）→ 仅调用一次 `agentEnterResolvedSave()` →

  helper fail-closed 调 `_root.notifyGameEntered()`，同包发送 attempt-bound `s:1|ga:<_bootstrapAttemptId>`，再以 `gotoAndStop` 进入“读盘”帧 → Host 排除 legacy 无 `ga` 包、将
  receipt exact 绑定当前 attempt，且只有该 receipt 才设 `gameEnteredObserved=true` → runtime ready。每次 `start` 与后续 `s:0` 都重新加锁；裸 `s:1`、helper 已调用、watchdog 或
  `revealPerformed` 均非成功证据。
- 直达 runner 可以只负责正式 opener、active instance 与首个权威 snapshot 的只读入口门；若它声明会继续执行 preview/commit/reconcile/存盘/重启回读，则必须显式列出写入 fixture、命令和回读证据，不能从 snapshot 推导业务写闭环。
  尚未冻结 Web-only 的领域可给旧 AS2 入口、Web 正常入口与故障边界保留限时专项；Web-only 领域只测 Web 成功或可见 fail-closed，不再测试 Flash fallback。入口搜索超过 60–90 秒或两次截图即停止并记缺陷，不让导航失败吞掉整轮验证时间。
- `agent_control` 的“已请求打开”不是业务成功；runner 至少等待 start 水位后的 fresh handoff 与真实 title-frame marker、随后单次 helper 的 exact-attempt game-enter receipt、runtime ready、
  Host active panel instance 及该实例首个领域 snapshot，才可继续。

结束汇报必须区分：

- 已跑 C# build。
- Launcher 当前状态、实际 Core 路径、build identity / payload closure；未到 `standard_entry_verified` 时明确写“未部署 / 未正式验收”。
- 已跑 xUnit。
- 已跑 Web harness / Node QA。
- 已取得哪一种 Flash 证据：fresh trace / fresh Output Panel 副本 / IDE 复核。
- 已做游戏内端到端手测。
- 未验证项与风险。

不要用“跑通了”“应该没问题”替代具体证据。

## 9. 文档同步

触发以下任一变化时，同轮更新文档：

- 新 panel id、目录、入口、懒注册依赖。
- Web cmd / C# action / AS2 response task 变化。
- close 语义变化。
- dev harness 升级为生产 panel，或生产 panel 降级 / 废弃。
- 新增验证入口或改变必跑命令。
- 数据 source of truth 改变。

更新位置：

- `launcher/README.md`：目录树、Panel System 摘要、运行态边界。
- `agentsDoc/testing-guide.md`：验证矩阵入口。
- 本文：迁移规则变化。
- 具体施工记录 / 设计文档：一次性过程、取舍、踩坑复盘。

入口文档只写摘要和链接，不复制本文清单。

## 10. Agent 收尾格式

迁移任务结束时，用固定格式报告：

```text
迁移级别：静态原型 / Web panel 原型 / 协议接入 / 生产可用
协议闭环：列出已覆盖 cmd，说明 Web→C#→AS2→C#→Web 是否完整
写状态：列出会改存档/金钱/K点/背包/伙伴/宠物/任务的路径
验证：build / xUnit / harness / Flash fresh trace 或 fresh Output Panel 副本（明确类型）/ IDE 复核 / 游戏内手测
Launcher 状态：compiled / candidate_built / candidate_executed / e2e_verified / promoted / standard_entry_verified；实际 Core 路径与身份
未验证：明确列出
文档：已更新的 canonical doc 与巡检结果
```

若缺上述任一种 fresh Flash 行为证据（或 IDE 复核）或游戏内手测，必须显式说“未做”，不能用 C# build 或 Web harness 替代。

### 2026-08-14 材料导航基建分档（现役）

材料 v2 catalog 以 exact `navigationAccess:{shop,crafting}` 暴露便捷导航能力：拥有自行车、摩托车或越野车可“前往商店”；拥有摩托车或越野车可“前往合成”。按钮保持可见，锁定态分别显示“需自行车”“需摩托车”，避免把能力隐藏成内容缺失。Web 只负责展示；
商店继续走既有专用 authority，配方继续走既有 snapshot 路径并绑定当前材料 session，AS2 在执行瞬间重验现役基建。普通世界 snapshot 与材料内“查看装备”不受该分档影响。

## 2026-09-05 礼包待领取条目合并与分段恢复

礼包 `open/openMany` 的 RNG 顺序保持不变；AS2 在本次操作全部随机结果冻结后、容量预检与事务写入前合并同名数值型消耗品/收集品。装备与安全整数相加会越界的条目不合并。合并只作用于新操作，既有 ledger/root/receipt 不做身份迁移。`openMany.packages`
仍按 K 个 ordinal/唯一 batchId 返回，`entryCount` 为归并后归属该包的实际新增条目数，0 也可表示并入更早的包；单开 capability 与入箱 64 条上限按合并后计数。保持一个回执、一次扣包、一次 fence 与失败整体恢复；旧回执保持原值 replay。

Reward root 的 `pending/in_progress`、空 `error/stopReason` 表示健康 durable 前缀，AS2 每次 advance 以 750ms 为让出预算，Web 保持 busy 并仅以同一 `rootOperationId` query 继续。pending
仍无资产投影，N+1 cut 不增加。真实 `commit_pending`、断连、隔离、倒退或连续 3 次无进展停止自动续办；最多 64 次续查，detach 清定时器并拒绝迟到回包。字段/schema 不变，Host 默认 10 秒与 Web 12 秒超时不放宽。现场依据、包回执口径变更与验证见
[R1 收尾记录](../docs/R1存盘API迁移收尾-2026-09-05.md)。

Host 收到经 sanitizer 验证、属于同一 binding/未知 root、且 revision 不低于 freshness watermark 的 `pending` query 时，须转发原始进度和真实 error；不能用通用 `reconcile_required` 覆盖健康进度，否则 Web
第二轮后会停止。允许转发不等于已消除未知状态：写栅栏、资产投影限制与关闭证明继续保留到 terminal；错误 root、过期回包、pending 混合资产投影及 detached 路径不能借此通过。`LootTaskTests.RewardInbox_Pending*` 覆盖多轮前缀、terminal、
错误与拒绝分支；Host 的 request/reply 日志以 callId 关联，并记录 rootStatus/applied/error/forwarded，避免仅凭旧界面推断资产没写入。

## 暂存物资的共享收纳适配

暂存物资的历次部署与限定验收见[暂存 ADR §10.9](../docs/暂存物资并入共享收纳工作台-调研与施工方案-2026-09-12.md#109-正式部署与收尾证据)及[历史归档](../docs/archive/as2-web-panel-migration-history-2026-11.md)，
历史 identity 不代签当前工作树。
正式入口只核对启动身份与正常关闭，部署后未重跑领取、保存重启等完整业务旅程，不称该业务 `standard_entry_verified`；该状态仅覆盖上述冻结对象，上游 HEAD 前移不自动升级本节暂存业务的验证状态。

`stashPage` v2 可选对象 `filterSpec` 使用全局 facets 与 32 项窗口；省略保持旧响应，显式空值拒绝。`stashTake` v2 仅单项可带顶层背包 `target`，失败不自动换格，无目标旧请求指纹不变。库存 v1 的
`move/merge/autoTransfer/autoTransferBatch` 来源可选 `quantity`，不扩张目标、交换或丢弃权限。协议字段及验证边界以[本轮施工接口](../docs/暂存物资并入共享收纳工作台-调研与施工方案-2026-09-12.md#101-本轮授权与接口范围)为准。

暂存 `storeId/entryId/revision` 不能投射为物理槽租约。共享来源层先持有现役 InventoryCoordinator 写占用，复用 ItemUse 的同操作查询/恢复，待暂存页和物理背包均采用新快照后解除。未决领取不能靠切来源、隐藏视图或关闭绕过；来源退出与父会话最终结清分别负责，
直接收纳的无视图会话在进入构筑前完成结清。
