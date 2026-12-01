# AS2 Web Panel 迁移历史 2026 年 11 月

本文仅保存历史收据与被稳态合同取代的旧措辞，不是当前施工入口，也不授予操作权限或新的验收结论。
当前合同见[迁移权威核心](../../agentsDoc/as2-web-panel-migration.md#authority-core)。
来源为 commit `258aa97299e0741fcced51186806e01fe788cdc7` 的 `agentsDoc/as2-web-panel-migration.md`；原文 SHA-256 为
`ebcfbab1680a36486d7fd005b276058f0a3671caf0c5e8fc5e4d1e88a56496d7`。
以下行号对应该冻结原文。摘录保留原结论及其未验证边界，仅调整相对链接与排版；新主线状态应查当前源码和对应专项。

## 原头部发布收据与增量合同 原文 L3–L59

**2026-09-13 正式部署增量**（release source `e04f86be7b258d1eb4995c03a9216ea3ba0fc155`）：现场对白迁入 NativeHud。`native_dialogue` v1 以 requestId `nd:<seq>` / sceneId /
revision 做有序快照；`nativeDialogueAction` 仅承载 Host→AS2 的 advance/close 意图，`dialogue_portrait_result` 是唯一允许的 Web 返回。AS2 保持台词顺序、完成与取消权威；关卡对白的可合并暂停租约与窗口暂停责任取逻辑或，
普通 NPC 对白不额外暂停。动态人形沿现有 Web 纸娃娃出 768 PNG 后回 Host，静态为两倍尺寸、经过超采样的无损 WebP。面板遮挡与失焦只暂停呈现，全部解除后恢复；断连按 finish 清理自身暂停并消费一次后续事件，跳过未读台词的取舍待体验确认。输入要求真实前台、无面板并受修饰键/长按门控；
Web 图像结果不构成剧情指令。当前 `promoted / FIELD_REVALIDATION_PENDING`，三项用户反馈已修、待复验；原版美术由 XFL→SVG 导出复用，按钮分态绘制、外部立绘保作者取景；纸娃娃固定作者窗口，内存与有界磁盘缓存绑定外观、表情及渲染版本；空关卡属性表取玩家权威装备，
真实佣兵保持自身；协议与验收边界见[对话框迁移与高清立绘治理](../对话框迁移与高清立绘治理-调研与施工准备-2026-09-12.md)。

**2026-09-12 工作区增量**：NPC 场景菜单迁入 NativeHud，两个开发占位保留兼容接口，AS2 注释语义由 C#/Web 分别渲染，注释样式和交互以旧 Web 为权威。当前仍在实现与候选验证，未人验或部署；协议、兼容与验收边界见
[专项 ADR](../NPC菜单与原生注释迁移-ADR-2026-09-12.md)。

**2026-11-26 双栏工作台 P4 跨层扩展（工作区未发布）**：① **合成战备箱 opt-in 扣料**：`CraftingPanelService` 与 `CraftingTask` 在 `preview` 接受可选布尔 `useBattleBox`（默认 `false`），冻结到
`planToken` 与 `stateSignature` 并在 `commit` 按 `背包 → 药剂栏 → 战备箱[0..accessibleCapacity-1]` 原子扣减并带完整回滚，绝不触碰装备栏、仓库、战备箱未解锁区或修改 `ItemUtil`。② **独立装备调制复用无头构筑会话**：
`InventoryWorkbenchStashNavigation` / `CharacterBuildStashAuthority.acquireSession` 为独立 `view:"tuning"` 提供唯一共享无头 `CharacterBuildSession`（无人物视图/纸娃娃），供
`InventoryWorkbenchLoadoutTuning` 驱动左栏 `背包`/`已穿戴` 11 槽调制与 61 胸甲 `configureEmergencyInjection`，退出或切入 `build` 前按既有 `finalize` 结算；`LauncherCommandRouter` 在
`CharacterBuildTask.HasBoundPanel` 未释放时拒绝重入独立调制。③ **战宠灵石与单事务批量培养**：`PetPanelService` 与 `PetTask` 投影 `stones`、`levelUpCosts` 并在 `level_up` 接受可选 `count`/
`targetLevel`/`mode:"max"`，在单次 `PlayerAssetTransaction` 内完成扣石、升级与一次出战重建。④ **技能教师首次直学目标等级**：`SkillPanelService` 与 `SkillLoadoutService` 允许未学技能（`Lv.0`）按
`UnlockSP + (N-1)*UpgradeSP` 单事务预览并直学到 `Lv.1..MaxLevel`。上述均属工作区源码增量，不外推为正式部署或真实游戏 E2E `standard_entry_verified`。

**2026-11-27 工作台交易、培养与合成契约**

- NPC 单件快捷交易有独立草稿。单件预览、改量、撤回和提交都只针对这笔交易。返回普通购物车后，单槽出售按物品和槽租约核对，同名全售按同名普通物品重新绑定，材料按当前持有量核对。
- 战宠快照为每个可升级槽位提供 `levelUpToken` 和逐级费用。Web 确认时随 `level_up` 发送 `levelQuote` 的 token、起止等级及总石耗。Flash 核对宠物记录、费用和目标后扣石；Host 和 Web 核对成功回执中的同一 token 和金额。
  过期报价需要玩家查看新报价再确认。
- 合成勾选战备箱后，事务保留实际扣料容器。失败时逐槽写回并读回核对。来源换箱、缺箱或写回不完整时，Flash 返回 `commit_failed`，保留脏标记并撤销本次暂存的资产通知。Host 标记 `requiresReconcile`，重新读取原配方和材料来源后才能再次提交。

**文档角色**：AS2 UI 迁移到 Launcher Web Panel 的专题 canonical doc。

**U8 共享引导合同**：`native_guidance` 只承载 AS2→Host 的有界显示快照，close 意图仍由 AS2 核对当前场景；5 个现场提示保留原版白色图示，不拥有输入、暂停或业务写。新手/地图告示板由原触发打开对应 Web 帮助条目，复用 tracked exact instance、
执行门及现役帮助暂停/关闭生命周期，不驱逐已有面板。自动教程必须等待 AS2 结算/切场与 loot lane 空闲，再由 Host 在投递前复核结算 binding 完全释放；不能只依赖面板已关闭。自动教程提供“跳过本次”与全局“关闭教程弹窗”；本机 `tutorialsAutoOpen` 关闭后，
后续触发改为一次刘海屏通知提醒，等待相同的结算/场景准入，保留手动帮助与现场图示，不推进任务或改变奖励。Help 偏好命令只允许 exact 当前实例关闭自动弹窗，失败回滚，结果未知不重发。主帮助与领域帮助共用固定样例的演示页面和语义轨迹播放器，领域帮助留在原 Panel 的 `SecondaryPage`
内。对话图片与引导共用资源读取、缓存和 contain 绘制，剧情权威不随图像复用转移。源码、扩展接口与候选边界见 [U8 共享基座](../U8引导迁移与共享教程基座-2026-09-30.md)。
**最后核对代码基线**：release source commit `c59b9b4cdb9319c04503a703019a9dff30bc04a1`（2026-09-08，医务室整形与共享外观；tag `runtime-build-v2/20260908-plastic-surgery-v1`；限定
`HUMAN_ACCEPTANCE_PASSED / promoted`）。动态 identity/closure、签名共识与审计只读 [runtime manifest](../../runtime/cf7-runtime-manifest.tsv)、

[runtime release consensus](../../config/build/runtime-release-consensus.json)和 [runtime build reproducibility](../runtime-build-reproducibility.md)；
整形的人类证据范围见下节，合并上游后的正式产物未重跑游戏业务，不称业务 `standard_entry_verified`。2026-08-30 稳定性修复各业务的现场状态以对应专项最新回执为准，总体部署记录不代签这些业务。

**2026-09-19 药剂 HUD 局部复核**：commit `29567cb6c2f330410ac28250cabaa34ffc3eef60`；同步下文现役点阵、#71 现场收口与玩家资源区规划引用，不改变其他专项的代码或验收基线。
**上一正式发布**：commit `732898b8aa1308cf820976324f47bba97f654e41`（2026-08-27，关卡结果原生状态槽与基地结算工作台；deployment `339b15694d631d483736880c0dfd44429f6926a3`）完成双故障域共识、
39/39 production policy 与正式入口身份/总线/正常退出窄验证；未选存档且没有 fresh reveal，不称业务或完整入口 `standard_entry_verified`。
**更早正式发布**：commit `5f5cfce7c162ba616bfc51f3c03f3134e937d36a`（2026-08-27，库存显式批量转移；deployment `4d5fd254752a149ce07006f8f48391ab26485f61`）把 Web N 次
`autoTransfer` 收敛为一次最多 50 项的 `autoTransferBatch`，并完成双故障域共识、39/39 production policy 与正式入口身份/生命周期窄纵切；正式入口没有重跑库存业务写或写后重启读回，因此不称业务或持久化 `standard_entry_verified`
。

2026-07-29 的 B7 施工从 commit `c96f4c3d750561022b706c72a4d53050431e627d` 起步；2026-07-30 的历史 cut 又删除仓库、装备、NPC 商店、合成与技能教师的 legacy renderer/fallback，并收口 main XFL
可达闭包。该 cut 与 2026-08-06 A1–A6 release 的 immutable tag、双故障域 quorum、promotion、成功与失败标准入口证据全部保留，但均已被上方 2026-08-08 release supersede；旧纵切没有执行 Character、Materials、
Intelligence、PlayerInfo、业务 preview/commit、普通 panel close 或持久化专项旅程，本次 Help smoke 也不补齐这些业务范围。

本文用于所有“旧 Flash / AS2 UI 迁移到 Launcher WebView2 panel”的任务。它不是普通前端开发指南，而是跨 AS2、C# 总线、Web panel、Flash CS6 编译链的稳定性护栏。是否必须先读本文按任务命中条件判定，见下节权威核心；“凡迁移旧 UI、替换运行态入口、
扩展 panel 协议、把 dev harness 推向生产都必须整份通读本文”的无条件口径不再成立。

<a id="u12-scene-transition"></a>
### U12 游戏内过场投影

`scene_transition` 是 AS2 单向权威快照，由独立固定 WebView2 合成表面接收。纯过场不注册普通 Panel、不暂停或取得场景导航权威；并行结算在同一端点绑定既有 Loot Panel 的 exact 身份与业务权威。AS2 继续拥有原淡出时间轴的清理、跳图、奖励暂存和保存；
Host 分别核遮罩呈现、奖励绑定、目标世界合成帧及时间轴结束。身份、断连和未知操作保护及人工验收见 [U12 专项](../U12过场Web迁移与人力验收-2026-10-01.md)。本节按 commit `c724305c374de423bce06bd39de0b27e09638f4c` 加
2026-10-02 工作区核对，状态不升级为正式入口验证。

2026-11-17 普通面板准入修正：手动帮助、构筑等开窗同样不能抢先暂停过场。Host 保留最后一个普通开窗意图，等 exact AS2 `hide`（含已揭幕后的时间轴尾部）或结算关闭的新画面恢复后，再经原队列与业务门处理；tracked open / exact replace 在副作用前拒绝，
不自动重放。v3 已交给漫画并确认原时间线退役时，仍沿用漫画的现有接续与焦点规则，并释放先前延后的普通意图。加载期间提前接通的奖励页和漫画只凭原报告/intro 身份校验取得例外，不能仅凭 panel 名放行。

地图交接在跳图受理的同步函数中先发布 cover，第 2 帧复用同一身份；Host 入幕先装不透明底板，当前 Web covered 回执后才撤掉。页面等待图片期间保持不透明，透明动效仅用于已获世界帧许可的揭幕。真实失败旅程属于自然发生时的条件人验，未遇到不要求制造故障，也不能把夹具结果称为真实失败通过。

旧淡出时间轴第 17 帧的 `__returnFadeActive` 释放是副本初始化 admission 合同，不能随遮罩延长到揭幕结束；Web 遮罩由独立投影身份继续等待 `SceneReady` 和目标帧。修改这段时序需覆盖生产副本 admission，防止初始化与揭幕相互等待。

2026-10-14 显示就绪修正（最后核对代码基线：commit `b98b6303aa409e76086e50f24cb1cfed00408204` 加本轮工作区）：业务 `SceneReady` 不改语义。外部场景背景由同一世界普通对象身份、场景编号和加载 ticket 绑定
`MovieClipLoader.onLoadInit`，或字节加载完成后当前背景成功烘焙进位图的确认，再跨一次实际帧边界；烘焙确认先于原背景容器卸载，未完成下载的占位壳不能代签。完成前不能请求揭幕，失败或 30 秒加载期限进入原失败时间轴，不自动重试导航。无外部背景的内嵌场景不增加等待。Host 收到新的
reveal/目标场景后重置呈现围栏，不复用此前空背景的捕获证明。

已结束结算的业务 close 仍先由原权威裁决。返回游戏的视觉退休保留同一只读、不可操作的报告，停止旧端点业务入站，恢复满窗世界并取得新捕获后才发送 exact 视觉 close 和撤幕；原 close transaction 的唯一焦点尾部随之完成。重复 close 不重置等待，foreign
scene/新开窗不能消费旧证明，强制退休与退出释放等待。提前关闭且场景尚未完成仍切回同一次加载遮罩。

长尾优化候选仅缩短原动画的等待帧：第 6 帧清场返回成功后，安排进入原第 13 帧；第 17 帧先释放初始化标志、执行原 dirty save 守卫，再安排进入第 30 帧。两次推进都经过至少一次实际 `EnterFrame` 边界；未获 covered、清场受阻、foreign fade、
已取消或失败的请求不能推进。第 15 帧任务检查、第 30 帧新世界 `SceneReady` 与 Host capture fence、第 36 帧交接保持原权威。延迟清场没有 Web 接管时续播原时间线，重复完成回调保留已安排的帧边界。

当前已连接的转场持有遮罩时，普通面板关闭不再调用 Flash 子窗口焦点恢复，由转场按当前前台归属完成交还；断连仍走原关闭兜底。

结算 `lootMaterials` 只读投影沿用目录、材料身份、exact 当前 loot session 与业务 revision 校验，返回 `{name,displayName,icon,owned}`。专用 `executeMaterialStocks` 每次读取当前数量，不构建来源/配方/用途图，
也不淘汰材料档案的 frozen detail snapshot。完整材料档案继续使用 v2 snapshot/detail 合同。计时须区分 AS2 elapsed scope、精确 fid 的 Host 往返、浏览器挂载帧和真实前台；
见[加载与面板长尾调查](../加载与面板长尾调查-2026-10-11.md)。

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

**角色构筑实例外观**：Host 仅在 snapshot 命令声明 `appearanceVersion=1`；AS2 在 exact 会话通过后启用 `item.appearance`，已装备、候选及成功变更后的快照共用同一实例来源。字段为
`dressup/dressup1/dressup2/dressup3/helmet/hairAbove`，Host 闭集校验，Web 不参与进阶或装备裁决。未协商的旧 Host 保留原字段形状，关闭/重开清除能力；无外观字段的旧 AS2 渐进回退基础清单。
渲染与资源生成细节见[美术装配](../../agentsDoc/art-asset-assembly.md#装备进阶外观投影)，正式部署和入口证据归[runtime发布记录](../runtime-build-reproducibility.md)，不以协议实现代替真实业务复验。

## 历史阶段与现役合同分离 原文 L85

**XFL 维护归属复核（2026-09-05；commit `4ae00a176265b7d00ea38364d545d29cbe601efa` 加 R1 工作树，整形于 2026-09-08 更新）**：改到历史库源码不等于需要刷新其 SWF。先核对 Host 派发、AS2 opener、
主时间轴实例及共享导入，再选择编译目标；`pairRole=live`、linkage 登记和孤立命令定义不能证明正式入口可达。商城/战宠/任务/设置与物品工作台已走 Web；TABLET 仍派发 Flash `toggleTablet`，医务室整形已保留 AS2 入口并部署独立 Web 付费域（见下节），
奖励物品共享库仍被 main 实例导入；玩家信息 NativeHud B0 不代表整座 Flash HUD 已退役。R1 的逐产物证据与收窄范围见 [收尾记录](../R1存盘API迁移收尾-2026-09-05.md)。已由 Web 接管的旧按钮不应重新成为必须寻找的人工旅程；其他保留的源码 parity
与 shim 不因此删除。

## 历史阶段与现役合同分离 原文 L89

医务室按钮直接调用 `_root.打开整形手术()` 打开 `surgery`，姓名/性别/身高与建角共用纯控件及预览适配；理发和整形共用 `LiveAppearanceUpdater` 原地更新已登记装扮，不重建单位或 Buff。旧整形元件及 24 个专属依赖、舞台实例、linkage 与 Include、
通用加载器旧名称特判和兼容命令均已删除，不保留入口 shim。UI 库、基地场景库与 asLoader 三份 Flash 产物已由本轮 CS6 重发，均为 compiler `0/0`；实际 SWF 已核对旧入口不存在、新医务室调用存在，维护者已确认清理后的入口可行。

## 历史阶段与现役合同分离 原文 L91

5 K 点整形由 AS2 token 约束一次应用与扣费；Host 保留未知 token 并只允许 query，保存失败重试只落盘。严格 `saved=true` 后才成功关闭，关闭发送失败保留面板。本轮已完成 40/40 production policy、本地 X509 与 GitHub hosted
双构建共识及原子 promotion；协议、编译目标、共享回归和限定人类验收见[整形说明](../医务室整形-Web面板与外观共享-2026-09-08.md)。部署后未补跑正式入口业务，不称 `standard_entry_verified`。

## 历史阶段与现役合同分离 原文 L125

正式 runtime 的历史 identity/lifecycle 窄纵切 `businessJourneyExecuted=false`；后续药剂现场回执按 ADR 自身范围成立，两者都不证明完整 C# 玩家 HUD 已接入。
血/盾/蓝/韧性/经验的有限重设计已纳入[玩家 HUD 规划](../玩家信息界面-NativeHud迁移-架构设计-2026-06-21.md#resource-hud-redesign)，尚未实施，不由点阵图标验收代签。

## 首次直学目标等级的旧口径与历史测试计数 原文 L151

2026-07-26 教师页把已学技能的本地可选上限收敛为 `min(MaxLevel, currentLevel + floor(skillPoints / UpgradeSP))`；例如 Lv.1、每级 30 SP、持有 160 SP 时只允许选到 Lv.6。滑条、数字框、刻度、`+`
与快捷目标共用这一上限；未达元数据满级但 SP 不足一级时显示明确的不可升级状态且不发送注定失败的 preview，`UpgradeSP=0` 仍允许到元数据上限，未学技能继续固定只预览 Lv.1。切换到不可升级技能会同步取消上一技能尚未触发的 debounce 并使其迟到回包失效，避免跨技能复用目标等级。
AS2 preview/commit 的费用重算与 `insufficient_sp` 权威校验保持不变。快捷按钮仅在确实可到元数据上限时显示“升至满级”，否则显示“升至可负担最高级”。对应纯策略门为 `Skills UI modules 47/47`，Edge 三视口门为 `132/132`。

## 历史阶段与现役合同分离 原文 L153

2026-07-16 快捷槽互拖的首次真机失败表明 Host 运行时产物也是协议闭环的一部分：日志若停在 Web `moveSlot` 已路由、但没有 `skillMoveSlot` Flash dispatch/response，应先核对游戏实际加载的
`runtime/CRAZYFLASHER7MercenaryEmpire.Core.dll`，不能仅凭源码和 xUnit 判断协议已部署。凡修改 C# 命令白名单或映射，`launcher/build.ps1` 只会生成隔离 candidate；开发联调必须启动当前 tree、由脚本返回的精确 Core，
并记录实际进程路径、build identity 与 payload closure，不得复用合并前 candidate 或把单个 Core 覆盖到正式目录。若要声明正式部署，还必须冻结 immutable Git-tree request，由不同 signer 与真实不同 `faultDomain` 形成
quorum，取得 production policy receipt、通过 v2 strict verifier 后再 promotion 原子写入完整闭包，并从 `automation/start.ps1` / 根 bootstrap 标准入口验证同一身份；不得手工复制或单独恢复任一二进制。

## 历史阶段与现役合同分离 原文 L155

同日又收口了观察期原生 AS2 HUD 的图标投影：领域写成功后不再只更新旧槽位的 `已装备名/数量/CD/MP`，而是由 `SkillLoadoutService.projectQuickSlotRenderer` 在替换时强制走“空 → 默认图标”帧以重建 attachMovie 图标壳，
卸载时清空全部显示字段并停在空帧。该 renderer 不反写 root 槽位/技能行，也不重置 `ManualCooldownService`；新鲜 Flash trace 为 `SkillLoadoutServiceTest 50/50`，`asLoader.swf` 已刷新为 990,467 bytes，
FFDec 定点证据已确认 root bridge、`skillMoveSlot` 与 class `moveSlot` 方法进入产物。

## 历史阶段与现役合同分离 原文 L165

结构门先跑 `node tools/test-audit-main-legacy-ui-reachability.js`；编辑 XFL 后、发布前跑 `node tools/audit-main-legacy-ui-reachability.js --source-only`，CS6 重新发布主 SWF 后跑
`node tools/audit-main-legacy-ui-reachability.js --require-swf`，后者用 FFDec 检查实际 ImportAssets、linkage 与 PlaceObject。该门故意不把注释、AS2 字符串池或 orphan XML 当作可达证据，
因而不能替代 XFL 三件套、linkage scanner、fresh Compiler Errors/Output Panel 与游戏内入口/失败链手测。本轮五类入口、失败链与 GUI 人工验收已通过；这只完成部署前放行条件，后续仍须另行冻结 immutable Git-tree request、构建本地
X509 + GitHub Hosted OIDC/Sigstore 的双 signer/双 faultDomain 共识并执行正式 DLL promotion，当前不得称已部署。

## 历史阶段与现役合同分离 原文 L182

睡眠 `sleep` 的 `snapshot / commit / query` 已完成接线，AS2 保留时刻与一次性会话权威；用户明确接受普通 Panel 暂停。原 XFL 日月矢量用于可拨针表盘，晨昏配色仅作草稿预览。候选视觉、取消与入睡旅程已获用户通过；完整闭环、验收范围与独立发布状态见
[U3 睡眠闹钟](../U3睡眠面板-Web闹钟迁移-2026-09-19.md)。

## 历史阶段与现役合同分离 原文 L218

本节库存摘要隔离与恢复响应核对基线：commit `23ec828cd04c783c86abb016c1f080eb814d41ba` 加本轮源码候选；Windows Host/WebView2 未验证，未发布。

## 历史阶段与现役合同分离 原文 L254

A3 自动准入以 [testing-guide.md](../../agentsDoc/testing-guide.md) 的 `PG-IDENTITY-TRIPLE` 为唯一当前命令、触发器与通过口径；A2 的 Inventory fault 计数和 live journey 继续是独立历史证据，不能替代
A3。早期真实候选 smoke 只证明可见打开、普通关闭、fresh rebind、命中与 supported shutdown 零残留；A2 终局另在同一 isolated candidate 上完成一条正常生产 Inventory 写、Archive 与未重播种重启读回，因此正常成功
authority/data 链已达到 `e2e_verified / NOT_DEPLOYED`。transport fault、unknown-write 与 next-write 仍由 Host/browser 注入门证明，不得把正常成功旅程外推为 A3 四域写后证明、实机故障注入、跨进程
unknown watermark、physical trusted input、promotion或标准入口。

## 2026-07-23 纯测试计数与产物收据 原文 L281

2026-07-23 本轮 strict v1 fresh 证据：`InventoryPanelServiceTest 131/131`、`KShopCheckoutServiceTest 20/20`、`NpcShopPanelServiceTest 46/46`，各自 Compiler Errors
`0/0`；publish-only `scripts/asLoader.swf` 为 1,033,191 bytes / SHA-256 `A5AEF4B61B45FCB5AA7AAD293FA6AE364060117EAA28CAFE8A815FA78B95B409`。Web 回归为 workbench
primitives 9/9、KShop presenters 19/19、KShop harness 91/91、NPC harness 86/86、物品格视觉矩阵 17/17。

## KShop 2026-07-22 测试与单包发布收据 原文 L296

`checkoutPreview` 只接受 `{v:1,cart:[{idx,qty}]}`；AS2 按当前 `_root.kshop_list` 重解 item/价格/等级。目录逐行下发权威 `maxQuantity`：装备为 1，普通堆叠物品只受 `999999` 技术护栏，情报再与
`ItemUtil.getInformationRemaining` 的实时剩余容量取最小值；旧 Host 未下发该字段时 Web 才兼容回退 999。`purchaseLimit`/`maxQuantity` 是显式设计配额或动态容量，不得再用统一 100/999 常量冒充策划规则。购物车恢复与
`saveCart` 同样按权威上限清理；首次 `bulkQuery` 清理出的变化必须继续写回恢复影子，不能只停留在本次 Web 内存。整单由 `ItemUtil.require` 做无副作用容量预检，情报重复项先聚合且超过剩余量必须整体拒绝，不能依赖 `InformationCollection` 的末端
clamp。预览逐行返回 `maxAffordable/maxByCapacity/maxPurchasable`，整单返回余额、总价、预计余额、`canCommit/blockingError` 与单次 token；情报容量不足使用 `destination_full`。`checkoutCommit`
不再信任 Web cart，只消费缓存 plan 并重新解析当前目录、余额与容量；复核成功后先由 `ItemUtil.acquire` 全量计划并交付，再扣 K 点、清空恢复影子并强制存盘。余额或容量不足零写，`balance == total` 合法。收到完整 `catalog` 后 Web
按最新持有上限清理购物车，动态上限为 0 时呈现 `sold_out/已达持有上限`。未知/畸形/超时 commit 仍进入 `needs_reconcile`，只允许 `bulkQuery + inventory snapshot` 对账，绝不重放 token。`_root.商城已购买物品`

只保留既有存档的 `shopClaim` 兼容；legacy `shopCheckout` 也复用同一 `finalizeCheckout` 直接交付、不再产生新的待领取债务，并和新入口一样允许精确余额结账。新 Web 只展示并领取既有历史记录。 2026-07-22 历史 fresh CS6 定向
trace 为 `KShopCheckoutServiceTest 18/18`、`NpcShopPanelServiceTest 44/44`，随后 publish-only `scripts/asLoader.swf` 刷新为 **1,042,562 bytes** / SHA-256
`ACE5DFC7FC5D9DA615ECB0CCC945545E825530AE5E15F8032DB45C2BED613143` / Git blob `ccae1fcfac19199c213941e78da573fac3ee4027` / mtime **2026-07-22 10:13:40
+08**，Compiler Errors **0/0**；publish 本身不替代上述行为 trace。

## 单 canary 历史范围 原文 L445

2026-07-21 的单-canary candidate/promotion/standard-entry 只证明当时冻结的单点树，不构成当前全正网格源码的运行证据，也不授权保留 rollout、Flash renderer 或兼容旁路。

## 历史阶段与现役合同分离 原文 L508

当前 C1 工作树在每份 loadout projection（初始 snapshot 及写后返回的 fresh snapshot）上增加**可选** `candidateFacets:{scope:"all",filterFacets,filterItemCount}`。AS2 复用同一次完整背包
snapshot，并用与 `candidates` 相同的结构资格检查独立复扫构筑相关 `use`；扫描前后都复验 `containerVersion`，相关分类任一计数不一致或背包 revision 漂移时省略整个字段，绝不把异常伪装成零。这里必须使用 `scope:"all"`：`equipment`
scope 会漏掉药剂等构筑目标；`filterItemCount` 是完整背包 facet 根计数，不是“全部构筑候选数”，Web 只能读取对应 `use` leaf。Host 接受 exact legacy shape 或 exact legacy shape 加这一个字段；字段一旦出现，顶层、递归
facet、计数关系、重复 id、控制字符和 `0..50` 边界任一畸形都拒绝整份响应。旧 AS2 省略字段时 Web 显示 unknown（`—`），已知 leaf 缺失则显示权威 `0`；`手枪2` 固定合并 `手枪2 + 手枪`，其他 10 个装备目标按 exact `use`，4 个药剂槽共用
`药剂` 计数。该投影只读、零额外业务请求，不替代选槽后的 `candidates` 权威查询，也不放宽任何写前复核。

## B4 到 B6 分阶段开放记录 原文 L514

B4 把上述一次性交接固定为三目标封闭基座，而不是通用 destination registry：close reason parser 只认 `navigate_skills | navigate_materials | navigate_intelligence`，intent 只保存目标 enum、
exact Build instance、`armed | rollback_after_settle` phase、generation、lifecycle epoch 与当前阶段 timer。B4 当批仅 `skills` 通过 enable gate，`materials`、`intelligence`
在消费 binding、开始 normal close 或打开任何 panel 前明确拒绝；后续 B5/B6 分别只在同一固定 switch 中启用 Materials/Intelligence。arm→coordinator-settled 使用独立 timeout；settled callback
在同一把 lifecycle 锁内先销毁该 timer、原子消费 intent，再进入目标自己的 capability wait/admission，两个阶段的 timer 不得复用或并存。arm 后若 destructive close 尚未开始就失败，Host 恢复同一 exact Build DOM；若
Build 已退场，最多触发一次原生 Character rollback。competition、stale instance、timeout、navigation/热重载、socket disconnect、shutdown 或 lifecycle epoch 前进都会单次取消，迟到 callback
不得重开目标或重复 rollback。

## 历史阶段与现役合同分离 原文 L516

B5 在该封闭基座上只启用 Materials，不引入共享 registry/bus：direct HUD 与 Character settled 都使用独立 material wait、generation/lifecycle epoch、baseline/admission 和
`MaterialPanelOpenTimeoutMs`。Character settled 在同一 lifecycle 锁内销毁 arm 状态并安装 target wait，随后才发送 `openMaterialUI({openRequestId})`，因此同步回包也不能抢在 wait 前；
命令发送成功只表示已投递。exact echo 恰好消费一次并以固定 initData 打开 Crafting Materials；send-false/throw、timeout、Host admission、competition、navigation/热重载、socket、shutdown、
wrong/near nonce、错层/额外字段/source/view 都会单次终止当前目标，迟到或重复 echo 零打开。关闭前失败保留 Build，退场后失败至多一次复用现役 `skill_open_rollback` Character preflight，不能形成返回栈或循环。

## 历史阶段与现役合同分离 原文 L518

B6 只在同一固定 switch 中启用 Intelligence。exact Character coordinator settled 且 Host visual idle 后，Router 在同一 lifecycle 锁内销毁 arm/timer、捕获 Host exact idle admission，
并用 Host 内建的封闭生产 initData `{mode:"prod",source:"runtime",debug:false}` 同步准入 `intelligence`；Web 不传 panel/initData，分支不发送 AS2 nonce、不创建 target timer，也不安装/复用
Skill、Material 或 `FixedPanelOpenWait` 状态。competing intent/panel、lifecycle epoch、navigation/热重载、socket/shutdown、Host admission 失效与迟到/重复 settled 都不能重开；退场后的
false/exception 至多启动一次原生 Character rollback，rollback 也不可准入时停在游戏并提示从装备入口重试。Host 已经原子接受 open 后，随后 `webPanelPause` 的 socket false/throw 只记诊断，不能把已接受边反转成
rollback 或第二次 open。

## B0 到 B7 历史构建与发布范围 原文 L546

`9118eb5097…` 冻结源码已包含 B0–B7 协议、mutation、已穿戴调制、默认入口、材料隔离、Materials/Intelligence exact forward handoff 与 H1 exact reverse return、关闭/存盘屏障，以及默认 on 的两套
HUD/Build menu/Host focus/Web fixed mapping 原子切换；配对正式 runtime 已完成 promotion。该 release 的实机范围只证明 production `EQUIPMENT_TUNING` opener、exact workbench
instance、同实例首个权威 snapshot 与 supported application shutdown；没有执行 Character/B7/H1、Materials/Intelligence、业务 preview/commit、普通 panel close、GUI 人工验收或持久化/重启回读。
当前工作树在此基础上进一步删除仓库/装备/NPC 商店/合成/技能教师的旧 renderer/fallback 并收口 main XFL 可达闭包；这是新的源码/Flash cut，fresh 自动门和 GUI 人工验收已通过，但尚无新的 immutable candidate、云端共识、promotion、
部署或标准入口复验。此前 150% DPI D-only candidate、`c4faf14460…` 双向 GUI 与 `9118eb…` 只读正式 smoke 都是各自历史身份，不得拼接扩张；现役英雄 smoke、完整退出/重启回读与五类 Web-only 入口/失败链的本轮证据按角色构筑专题和
[testing-guide.md](../../agentsDoc/testing-guide.md) 独立审计。

## 设置迁移早期范围与阶段关闭状态 原文 L574

本轮不把外部进程键盘输入改成 Number 位掩码协议。单 Number 可安全承载多少位、拆成两个掩码是否比 JSON 键数组更划算，必须另建 AS2/Host 端到端 benchmark，分别测序列化、socket、AVM1 拆位与每帧消费后再裁决；当前迁移只修正确性和设置管理，
不把未经测量的位运算研究带入生产 wire。开发关闭点固定为 `DEVELOPMENT_COMPLETE / HUMAN_ACCEPTANCE_REQUIRED / NOT_DEPLOYED`：真实 WebView2/Flash 中的布局、试听手感、键位操作、挑战帮助、
复活/返回基地与保存重启读回必须由人类体验并反馈，完成打磨后才允许 commit、正式 deployment build 或 push。

## 修改器历史施工状态 原文 L599

施工与验证状态见[修改器 Web 迁移](../修改器-Web迁移-施工与验证-2026-11-01.md)：C# 构建与定向测试、Web runtime 测试、AS2 BOM/生成链、CS6 publish（Compiler 0/0，asLoader.swf 已刷新）已过；真实游戏旅程、candidate、
正式入口和旧 Flash 修改器退役均未执行。

## U13 车库候选与正式发布回执 原文 L617

验证结果、身份、闭包、产物与修复边界见 [本地候选证据](../evidence/u13-garage-local-2026-09-30.json) 与 [正式发布回执](../evidence/u13-garage-release-2026-10-01.json)。2026-10-01 已 promoted：
新冻结树的双独立构建一致，production policy 43/43、原子部署、安装完整性校验及远端审计通过。此前候选的三车单次扣费、保存确认和界面认可单独保留；保存重启读回、完整权益专项与新产物的正式入口业务复验仍待验证。共享服务和情报名词注记配色已归入唯一色板，普通/发布树 strict 样式门均为
0 error / 0 warning，颜色与透明度保持一致。

## 普通关闭暂停门的历史核对基线 原文 L708

只证明 Host 释放命令的配对，不代签 Flash 接纳或测试员现场复验。2026-10-15 核对基线为 `1dd794e17d` 加本批修复，

## 战备箱 opt-in 后的来源集合 原文 L372

材料 `storageKind` 必须来自本次真实 `ItemUtil.contain(requirements)` 的扣料计划与物品 `type/use`，只允许
`bag/drug/bag_and_drug/material_collection/information_collection/unavailable`；产物 `outputDelivery` 必须来自 `ItemUtil.singleRequire` 的真实能力，闭合
`available/storageKind/mode/physicalSlot/quantity`。AS2 不得按显示名猜测，Host/Web 也不得重算或补缺字段。只有可提交 preview 才携 `craftToken` 与 exact
`acceptedPlan {category,recipeIndex,craftCount,output,materials,outputDelivery,cost}`；Host/Web 对字段集、route、`outputDelivery.available === enoughSpace`、plan 与
preview 的深一致性 fail-closed，且 `storageKind=unavailable` 不得获得提交能力。Web 发 commit 前保留同一 acceptedPlan，成功回包必须逐字段回显相同计划，否则立即进入对账而不采用结果。

## 整理子路由与显式战备箱直扣的边界 原文 L376

材料不足时 Web 可先用一次 `snapshot` 撤销当前 token，再在同一 Overlay 内切到既有 `workbench profile=battlebox`；玩家只能经 `domain=inventory` 的 lease/transaction 显式把装备或普通堆叠物品移回背包，
合成服务绝不直接读取或暗扣战备箱。工作台的“返回合成”只保留 category/recipeIndex/craftCount 作为 UI 意图，返回后强制重新 `snapshot + preview`；同分类的展示筛选和“只看可合成”可保留，但不得携带旧 snapshot 或 token。收集品材料本就由
`_root.收集品栏.材料` 全局计数，不经过战备箱搬运。合成必须与商城/独立工作台同走全 anchor：`#panel-content inset:0`，内部 1024×576 `PanelScale` 等比铺满；双栏采用同一宽左窄右语言（约 60:40）。KShop/NPC/合成目录的
`FilterNavigator` 统一使用 `visualStyle=catalog` 视觉契约，宿主只用 CSS 变量覆盖强调色，禁止回退浏览器默认白色按钮或复制专属按钮类。目录与详情继续使用浏览器原生滚动行为，但由 crafting CSS 统一窄轨皮肤与 `scrollbar-gutter`，不得改成
JS 假滚动条。

## 技能页历史视觉计数与浏览器能力 原文 L143

Skill 最新展示收口又视觉隐藏通用 L/R slot marker，但不删除 slot/ARIA/焦点语义；顶栏 `?` 以同一 Web 模态按 manage/trainer 投影不同操作说明，帮助开闭不触发 AS2/Host 消息也不清理筛选或选择。三组 direct facet 与真实流派映射加入后，
manage 以两行承载三组筛选；物品/技能共享尺寸 token、技能格交换拖拽、排序拒绝落点和 `Alt+↑/↓` 均已接入。完整/紧凑现在明确只控制技能库，Hotbar 固定为居中的 `12×64px` 方槽、`48px` 图标与 `3px` 间距，使用连续底板；选中态保留等级，卸载 `×`
仅在悬停/聚焦时与等级切换。管理态顶栏在“技能库 完整/紧凑”旁以等宽、中性外框的“快捷栏 安全/快速”独立分组常显本机确认偏好，完整“快捷栏操作确认”语义保留在 aria-label，帮助模态只解释规则而不再承载设置入口：安全模式空槽直装而替换/卸载确认，快速模式三者直写，但两种模式都不能绕过技能学习确认；
偏好不进入存档或 wire。物品格视觉矩阵仍为 `10/10`。内置交互浏览器仍无实例，故该变化只有自动 DOM/几何证据。

## A3 v7 与 v8 已取代的闭包收据 原文 L248

Crafting 的单次 authority 还必须冻结完整 `acceptedPlan`，其中物理产物携由真实 `BaseItem` 生成的严格 `outputPrototype {item,confirmProjection}`。commit 在第一次写入前重算并精确比较计划，扣料后重新计算实际
delivery，写后返回 `outputReceipt`；Host/Web 必须逐层严格验证 item 与 confirm，稳定字段只允许按合同排除 `lastUpdate`，merge 数量只能按 frozen delivery 变化。verifier 的预期状态只能由 prototype 与
receipt 推导，禁止复制 after-readback 作为自身预期。旧 v7 subset 证据保留为 `Superseded / Reopened`；2026-08-05 v8 作者侧当时 fresh 为 canonical `265/265`、AS2 structure `384/384`、
Inventory Web `70/70`、Crafting Web `20/20`、Host focused `286/286`。随后共享 `InventoryRuntime` 补齐完整物理 surface 刷新后的当前可见页投影，定向回归为 `71/71`，因此该 Crafting closure
与所有依赖此运行时的旧 consumer closure 均重新标记为 `Superseded / Reopened`；仍须当前树重跑和不同作者终审，且没有 fresh CS6 trace。

<a id="a3-qualification"></a>
## A3 已取代状态与尚未签收的资格要求 原文 L250

**A3 的 2026-08-03 `Awaiting live E2E / Automated + semantic GO / NOT CLOSED` 结论现为 Superseded / Reopened。** 先前独立审阅登记的四项 High 已在当时 current tree 闭合：Equipment
Tuning preview/commit/fresh snapshot 深绑定 canonical before/after/materials；KShop `saveCart` 采用 AS2 实际 authoritative cart；checkout refreshed catalog 按
delivered `catalogIndex` 对齐冻结三元组与 unitPrice；NPC ordinary `sell` 已从 contract、Web allowlist、Host resolver、AS2 registration 完整退役并由负向门守住，
`tradePreview→tradeCommit` 继续承载精确出售。fresh 串行 `PG-IDENTITY-TRIPLE -CompileAs2`、连续两轮串行 Launcher 全量及当时的 current 语义终审继续只作历史证据。2026-08-05 共享可见页投影修订后，Equipment、
KShop、Crafting、NPC 的 prior closure 又因共同生产字节变化全部 `Superseded / Reopened`；四面必须先各自用 canonical bootstrap 在同一当前树封闭 actual-loaded production closure、完整 Host 记录、
exact close、输入/退出与重启读回，并由不同作者离线终审全部 GO，之后才准构建 isolated candidate。四条同候选生产旅程与独立终局复核尚未取得，因此不得把 A3 改为 Closed、批准 A4 或外推为部署结论。

## 胶囊商店测试员旅程与发布收据 原文 L272

2026-10-22 测试员的[胶囊入口反馈](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/152#issuecomment-6332461815)已实施上述窄修复。2026-10-23
用户实际投掷暴露首版错误地将装备对象与名称字符串严格比较，原 59 项夹具也错误使用字符串；补入正式 `DressupInitializer` 装配后，真实 AVM1 反例为 61 通过、3 失败，修复后胶囊 66/66、NPC 108/108。随后同身份候选 `observed-v9` 完成正常一次投掷、
临时快照/报价/一次购买、关闭回收投递和原生 SOL 冷读，普通材料来源仍不可前往，并正式推广部署（
[`4d738f149b`](https://github.com/FlashNightModReborn/CrazyFlashNight/commit/4d738f149ba0382b67c86bcf1b5a486416a91d0b)）；2026-11-20
在正式运行包（[`9dab430ba1`](https://github.com/FlashNightModReborn/CrazyFlashNight/commit/9dab430ba1565681955738e785a6784cf00752a6)）再次完成胶囊投掷、购买、关闭回收与原生 SOL 冷读，
2026-11-22 经维护者人类实测签收关闭 #152（[收口记录](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/152#issuecomment-7079768717)）。旧 owner 拒绝、
迟到和未知结果继续由专项自动门覆盖；源链、编译产物、Host 拒绝边界及真实游戏边界见[联合复验记录](../reports/胶囊便携商店资格与联合复验-2026-10-23.md)。

## Crafting 2026-08-21 历史测试计数 原文 L347

2026-08-21 当前树的 Crafting browser 三视口各为 baseline `150/150` + current `15/15` + owner `8/8` + identity `10/10` + v1 `6/6` + session-lock `9/9` + recipe-jump
`26/26` + material-shop `12/12` + infrastructure `9/9` + procurement `17/17`，并有 Crafting runtime `36/36`、Panel runtime `41/41`、NPC `130/130 + 23/23 + 2/2`
与 KShop `152/152`。其中 procurement journey 固定断言配方直达不发材料目录/详情预检、28px 单层材料/商店/合成入口，以及嵌套配方同分类零 snapshot 精确聚焦、跨分类 exact snapshot 切换；NPC 定向 journey 另覆盖
recipe-origin 精确定位与返回意图。这些仍只证明 mock-browser/Node closure，不代签真实 WebView2→Flash、游戏内 E2E、candidate、promotion 或部署。

## 战旗 Phase C 阶段措辞 原文 L732

`warlord` 入口恒为 `productionWrites=false`；其 Web resolver 只是验证战棋循环的 fixture，不是产品候选规则、AS2 平衡基线或正式 fallback。Phase C 源码候选已经采用显式 handoff：Web 以 active instance
冻结战略 snapshot、命令和 input digest → `WarlordBattleTask` 复验邻接/AP/攻宽/棋子归属和目录身份 → Host 回 prepared ACK 后精确关闭沙盘并释放 `_webPanelPauseLease` → `ArenaCalibrationTask`
驱动 AS2 专用场景 → Host 复验 authority context、request/session/input digest 和逐单位 receipt → 重开同一战略态并单次应用。确定未投递用 `not_started` 恢复冻结态并允许重试；一旦可能投递，timeout、断线、非法
receipt 或 owner replacement 都进入 `unknown`，不得自动重跑非确定性战斗，也不得由 Web 和 AS2 各写一次结果。产品 AS2 不可用必须 fail closed，JS resolver 仅在显式 `battleAuthority=fixture` 的离线
harness 可达。

## 战旗首次失败与 c4 回跳验收 原文 L734

该链的“重开同一战略态”不得走通用 `panel_request`。2026-08-25 首次真实旅程中，AS2 已返回 `finished / winner=blue / errors=[]`，但 Host 随后记录 `RequestOpenPanel unsupported panel=warlord`，
证明旧实现把内部恢复误接到了刻意不支持 Warlord 的公开路由。现役合同固定为 `WarlordBattleTask → LauncherCommandRouter.TryOpenWarlordResumePanel → PanelHost`：专用入口校验
`phase-c-as2 / as2_battle_resume / productionWrites=false / battleAuthority=as2 / as2BattleSession=true`，并复验 request digest、session/request identity、冻结
state/command 与 client context；通用 `RequestOpenPanel("warlord", ...)` 继续 fail closed。UI invoker、缺失 handler、router 不可用、恢复包拒绝与 Host gate 失败都必须留下具名日志，不得再次静默丢失。
旧 c3 只作失败证据；修复后的 c4 已由维护者确认 AS2 战斗结束自动回到战旗页且体验有效，正式列车现为 `HUMAN_ACCEPTANCE_PASSED / promoted`，部署后尚未重跑军阀业务标准入口。

## 战旗上游合并与正式列车收据 原文 L736

八张卡是 `data/merc/pets.xml` 的真实战宠 id `12/13/14/15/82/83/84/85`，`cardId=petId`，产品身份必须同时匹配 `petId + Identifier`；旧 `unitTypeId` 仅供 Demo 审计。Host 只从冻结战略态推导等级、HP
比例和已购升阶，AS2 用 `_root.宠物库` 再次复核目录并为每枚棋子构造隔离 `宠物属性` 副本。升阶仅接受该宠物正式 `Promotion` 中“基础训练 / 强化药剂 / 超级血清”的合法前缀，禁止读取玩家宠物快照、托管装备或把“常驻淬毒”等经济副作用带入演习。
`warlord.pet-economy-observation.v1` 只分开记录 `pets.xml` 目录基础 Gold/K/IncreasePrice 与 `piece.productionGoldValue` 战旗战略造价，固定
`observe_only/settlementPolicy=none/writesPlayerState=false/currentAs2SessionPriceSampled=false`。若以后让战旗承担真实战宠经济结算，必须另立版本化价格采样、写入、存档与对账协议，不得扩大本观测回执的权限。
上游整合后的 `asLoader.swf` 已由完整合并 AS2 源取得 Flash CS6 fresh publish 与 Compiler `0/0`；当前合并树 Warlord focused `14/14`、Launcher 全量
`4099 passed + 3 explicit opt-in skipped / 4102 total`、Node `75/75`、Edge/CDP `16/16`、共享 Minigame `57/57` 已通过。正式 runtime 已取得双生产者共识、promotion、远端 audit
与身份/生命周期 smoke；人类回跳验收仍绑定同功能隔离候选，故不称部署后军阀业务 `standard_entry_verified`。

## 暂存物资发布身份与策略计数 原文 L844

本节冻结对象已完成正式部署：release source commit `c78cf257ff8e216c89c670c654202275391ddc47` / tag `runtime-build-v2/20260912-stash-shared-workbench-v2`，当前
`HUMAN_ACCEPTANCE_PASSED / promoted`，双 signer 共识、40/40 production policy 与原子 promotion
明细见[暂存 ADR §10.9](../暂存物资并入共享收纳工作台-调研与施工方案-2026-09-12.md#109-正式部署与收尾证据)。
