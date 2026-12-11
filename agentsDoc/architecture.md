# 项目技术架构总览

**2026-09-12 工作区增量**（基线 `cde09af935`）：新增 `native_interaction` 场景菜单/注释通道，AS2 持有场景与目标权威，C# 复用 NativeHud 绘制表面，NPC 沿用常驻风格，注释以旧 Web 为视觉和交互权威；
Web 面板使用同一语义文档；
实现与验收状态见 [专项 ADR](../docs/NPC菜单与原生注释迁移-ADR-2026-09-12.md)。

**2026-09-13 正式部署增量**（release source `e04f86be7b258d1eb4995c03a9216ea3ba0fc155`）：现场对白迁入 NativeHud 表面。
`native_dialogue` v1 保持 AS2 台词顺序、完成/取消与剧情权威；
关卡对白的可合并暂停租约与窗口暂停责任取逻辑或，普通 NPC 对白不额外暂停。
Host 只做原生文字/立绘绘制，`nativeDialogueAction` 回传 advance/close；
`INativeHudResumable` 合并面板遮挡与 owner 失焦，全部解除后恢复打字。
动态立绘经既有 Web 纸娃娃生成 768 PNG（`dialogue_portrait_result` 返回），静态为两倍尺寸、经过超采样的无损 WebP。
断连按 finish 清理自身暂停并消费一次后续事件，存在跳过未读台词的体验取舍。
状态 `promoted / FIELD_REVALIDATION_PENDING`，修复待人验，原版背景/按钮/字段从 XFL 导出 SVG 与布局，按钮按状态单独绘制；
外部立绘取景与位图同修订投递，纸娃娃使用固定作者窗口，768 位图沿内存与有界磁盘缓存复用，键绑定外观、表情及渲染版本；
有限富文本共用 `NativeTooltipMarkup`；
专项见[对话框迁移与高清立绘治理](../docs/对话框迁移与高清立绘治理-调研与施工准备-2026-09-12.md)。

> **字体 Gate E（2026-08-21）**：根 `fonts/fonts.xml` 是 C#/Web runtime authority，表达 14 asset、28 个语义 role、9 个 `accepted` preset 与 `permanent/on-demand` residency。
> `fontctl generate` 产出 XML-hash 绑定的 `launcher/web/generated/font-catalog.{json,css,js}` 和 FontPack 兼容 manifest。
> `RuntimeFontCatalog` 在 WebView2/Native HUD 构造前加载投影，按 face-major（每个 face 内 `temporary/custom → temporary/cache → permanent/runtime`）解析；
> 成功项按 asset 复用同一已验证 byte snapshot，并通过 exact-set `WebResourceRequested` + 内容 ETag 提供字体，未命中不缓存。
> Web CSS/Canvas/动态 SVG/Tooltip 与 Native HUD/Combo/HitNumber/mono/symbol 均走 role。
> JetBrains Mono 和 Source Han Serif CN Regular 为常驻，其余按需；
> 旧 `%LOCALAPPDATA%/CF7FlashNight/fonts/` 可能仍有惰性文件，但导入和 Web 字体副本已退役，运行时、CLI 与 harness 均忽略。
> 打包层收 permanent、排除 temporary，并显式收入三项 generated Web 投影。
> Flash/AS2/FLA/XFL 和 legacy 作者字体不在该图内。
> 机器 Gate 与维护者人工观感已通过；
> 正式部署状态以 runtime consensus 和标准入口证据为准。
> FontPack 与 fontctl 对 requested URL 和每跳 redirect 重复执行默认 HTTPS 端口与 exact host 校验；
> 当前仅允许
> `github.com`、`release-assets.githubusercontent.com`、`raw.githubusercontent.com`、`cdn.jsdelivr.net`，
> 不允许通配 `githubusercontent.com` 子域。

**文档角色**：系统拓扑 canonical doc。
**最后核对代码基线**：commit `258aa97299e0741fcced51186806e01fe788cdc7`（2026-12-01；
本轮核对 11 月输入所有权、asLoader 三包与 V8 双引擎；
其他专项仍按各自证据范围）。

当前正式 runtime 的身份、发布状态和专项验收只读 [runtime release consensus](../config/build/runtime-release-consensus.json)、
[runtime manifest](../runtime/cf7-runtime-manifest.tsv)、[runtime 构建契约](../docs/runtime-build-reproducibility.md)与[测试选择矩阵](testing-guide.md#select)。
本架构文档不复制发布收据或历史测试数字；
Audio H2 继续作为独立专项，不由通用 promotion 代签。

本项目当前应被理解为：**Flash 核心游戏 + Guardian Launcher Host + WebView2 UI + native / build tooling** 的本地多栈系统。

选关聚焦使用共享 `stage-focus` 双栏：废城为建筑高亮/镜头特写，其余二维页提供同等简报/情报与出战区；
真实胜利的可选 `clearHistory` 随现有 snapshot 透传，开发取景仅写本机视觉预设。
当前协议、资产和验证入口见[选关施工范围](../docs/选关界面-webview迁移路线图.md#2026-09-09-废城固定镜头首版当前发布范围)。

## 1. 总体分层

2026-09-09 废城选关首版在既有 Web `stage-select` renderer 内增加固定镜头三维背景与稳定 ID 投影，DOM/现有 ViewModel 继续负责名称、状态和操作，AS2/Host 权威不变。
Three r180 与基础 C GLB 从本地 Web 资源按需加载，和军阀三维依赖隔离；
仅缓存一座城市、静止不持续绘制、本页不提供 2D 回退。
具体当前范围与资源再现入口见[选关路线图](../docs/选关界面-webview迁移路线图.md#2026-09-09-废城固定镜头首版当前发布范围)。

```
┌──────────────────────────────────────────────────────┐
│ Flash / AS2 Runtime                                 │
│ 主 SWF、子资源、帧脚本、org.flashNight.* 类库         │
└───────────────┬──────────────────────────────────────┘
                │ XMLSocket / HTTP / 本地文件 / 启动参数
┌───────────────▼──────────────────────────────────────┐
│ Guardian Launcher Host (C# / WinForms / net10.0-win) │
│ 启动链路、TaskRegistry、Agent Runtime/Wings、UI 宿主   │
└───────────────┬──────────────────────────────────────┘
                │ WebView2 postMessage / bridge
┌───────────────▼──────────────────────────────────────┐
│ Launcher Web UI                                     │
│ bootstrap、overlay、Panels、minigames、dev harness   │
└───────────────┬──────────────────────────────────────┘
                │ build / native boundary
┌───────────────▼──────────────────────────────────────┐
│ Tooling & Native                                    │
│ TypeScript/V8、Rust sol_parser、PowerShell、CLI      │
└──────────────────────────────────────────────────────┘

外部 developer adapters / trusted Core unattended runner
                │ CF7A v1 当前用户本地命名管道
                ▼
┌──────────────────────────────────────────────────────┐
│ Guardian Launcher Host                               │
└──────────────────────────────────────────────────────┘
```

<a id="runtime-chains"></a>

## 2. 五条核心链路

### A. Flash / AS2 运行时链

- 游戏核心逻辑、帧脚本、资源链接和 `_root` 级业务入口仍在 `scripts/` 与 Flash 资产中
- 子资源与主 SWF 共享运行时上下文，不以现代沙箱或模块系统隔离
- `_root`、MovieClip、帧驱动 FSM、XML 数据加载仍是核心工程现实
- 这条链的验证与构建依赖 Flash / JSFL / IDE 协同，不属于可直接命令行编译的普通脚本项目
- **启动子系统（asLoader）**：resident `scripts/asLoader.swf`、shared `scripts/asLoaderShared.swf`、boot `scripts/asLoaderLogic.swf` 三包分别承接常驻引导、共享类和启动逻辑。
  类归属与目标以 [模块清单](../tools/asloader-modules.json) 为准，`BootSequencer` 继续编排启动；
  跨图续跑、引导与转场变更使用 `scripts/publish-asloader-modules.ps1` 同步三包，不沿用单包发布假定。
  加载与卸载边界见 [asLoader README](../docs/asLoader-README.md)。
- **玩家手动输入与 Skill 权威**：`通信_fs_帧计时器.as` 每帧把武器技能、12 槽快捷技能与药剂输入交给 `WeaponSkillInputService` / `QuickSkillInputService` / `DrugInputService`。
  药剂域是 `2 组 × 4 通道`：容器有 8 个物理槽，`7/8/9/0` 始终只映射 4 条 lane，`6` 以上升沿切换活动组。
  `ManualCooldownService` 独占 `weapon:shared + quick:1..12 + drug:0..3 + drug:switch` 共 18 条逻辑冷却；
  上下同列槽共享 `drug:lane`，切换不重置 lane 冷却。
  冷却继续使用 CooldownWheel 调度，保持暂停期间推进与跨场景存活；
  活动组跨死亡/场景保留，读档/新角色重置且不写存档。

  快捷槽描述符与 equip/unequip/reorder 由 `SkillLoadoutService` 权威维护，`QuickSkillInputService` 不再依赖玩家信息 HUD MovieClip 取槽；
  学习、升级、纯被动与快照投影由 `SkillPanelService` 裁决，并通过独立 `skills` domain 连接 Web。
  玩家信息 XFL 的五个控制器只显示键位、`药剂组切换图标` 只投影 `○ / × + 1 / 2`、`Symbol 1791` 只投影冷却动画，它们缺失或时间轴重绑都不能成为输入、冷却或容器权威。
  完整契约见[双药剂组 ADR](../docs/双药剂组-八槽共享冷却-ADR-2026-08-27.md)。

### B. Flash CS6 编译与自动化 smoke 链

- 真实编译器仍是 Flash CS6 GUI
- 自动化 smoke 通过 `scripts/compile_test.ps1/.sh` → JSFL → `testMovie()` → `flashlog.txt` / `compile_output.txt` / `compiler_errors.txt`
- 这条链只提供 **smoke 级验证**，不能取代 IDE 人工复核，也不能把 `publish_done.marker` 当作最终成功依据
- 详细编译自动化细节由 `scripts/FlashCS6自动化编译.md` 负责

### C. Guardian Launcher Host 链

- `launcher/` 是当前运行时宿主，不再只是“附带工具”
- 关键职责：
  - 启动前 WebView2 预检与 BootstrapPanel
  - Flash Player SA 启动、预热、嵌入与 reveal
  - XMLSocket / HTTP 本地总线与 `TaskRegistry`
  - Audio Platform v2 的 `AudioCoordinator` 单 owner、资格化/ready barrier、Notch / Toast / Web overlay 宿主
  - 打击伤害数字的 C# span parser、短寿命世界 reducer、balanced/total/classic/detail 投影、Burst 原子布局、latest-wins Overlay 与持久 DIB；
    四模式共用 11 色与固定效果色语义，逐段项保持源色，balanced/total 聚合项采用最新色→贡献主体色且零伤回退源色，属性来源色、粉碎文字、emoji 与吸血/护盾精确值独立保留；
    贡献可见度与模式标签密度正交，detail 以生产 Painter 边界动态扩格/缩列，total 另保留渐进计数与续击恢复语义；
    有限 detail 在全局上限内每目标只保留最新六行，显式 `0` 解除产品上限；
    精确历史另进固定 32,768 段环形账本，只在暂停态 Web 设置按需分页物化，V8/Flash renderer 不再持有该状态
  - standard normal 的 CF7 Agent Runtime/Wings composition；
    显式 legacy HTTP 与 `--bus-only` 不创建该控制面
  - Native HUD 组合：`NativeHudOverlay` 是右侧条件槽的唯一 owner，按 `stageDecision > transactionDecision > actionableNotice > contextHint > hidden` 计算一次并把同一
  - `RightContextSlotOwner` 投影给 RightContext 与 SafeExit；
    透明 `CompositeBounds` 只负责合成范围，不拥有命中
  - 启动前存档决议与 Protocol 2
- 当前存档 authority 边界：

  - Launcher 拥有启动期 SOL / shadow 快照选择权、文件保管、修复与外部编辑入口；
    这不是运行期领域事务权威
  - 启动前门进一步拆分物理 `slotKey`、玩家可改且允许重名的 `displayName` 与 AS2 存档内 `characterName`；
    Host 只保管前两者的启动期元数据，不把显示名当文件路径。
    建角的 `displayNameCustomized=false` 与空 rename 都删除 override、恢复长期跟随角色名
  - 新建 / 重建的 Web 草稿由 AS2 按实时理发店及服装目录复核；
    `SharedObject.flush() === true` 是 durable 唯一本地存档终点，Launcher shadow 和重建备份都不代签它
  - 原槽重建先备份已验证的旧副本，再把本次建角调用编号写入 tombstone。
    仅有删除标记时可以直接准备重建。
    只有匹配的建角落盘回执、已变化的 SOL 和匹配的角色数据才能生成新副本并解除保护。
    重启后的列表会继续核验已收到落盘回执的槽位。
    普通删除与清理都保留 tombstone，清理残留副本也保留显示名。
  - 运行期玩家状态仍由 AS2 `_root.*` 业务对象裁决并组装 `mydata`，写入 SOL 后再把整份 shadow 推给 Launcher；
    `ArchiveTask` 当前没有领域 revision、CAS、幂等命令账本或多聚合事务
  - valid legacy SOL 在 Resolver 命中 `Snapshot(source=sol)` 时，会被同步 seed 到当前运行根的 `saves/{slot}.json`
  - Bootstrap `list/load/load_raw` 只对标准 10 槽做 legacy 预热；
    自定义 legacy 槽不自动继承
  - `resources/` 与 `CrazyFlashNight/` 是两套物理隔离运行根；
    启动快照决议、shadow 文件、legacy SOL 搜索和删除都不跨根

- `launcher/README.md` 是该子系统的 source of truth

### D. Launcher Web / Minigames / Overlay 链

- WebView2 前端已承担启动引导、运行态 overlay、Panel 系统和小游戏 UI
- 运行态 Overlay 由 `GameUiBehavior` 统一抑制文档浏览器式文本选取、原生拖影与菜单；
  输入/可编辑/显式 opt-in 区域保留浏览器原生编辑语义，避免各 panel 分叉实现。
- 小游戏当前采用统一壳层与宿主协议：
  - 共享结构类：`minigame-*`
  - 共享宿主上报：`minigame_session`
  - 浏览器 harness + Node QA + 静态验证三层回归
- `warlord` 现役 Phase C 已作为 `1024×576` Three ESM 正式 Panel 接入 lazy registry、全锚 Web 布局、Host 生命周期与 exact close；
  当前 `productionWrites=false`，已部署旧 Phase C 仍通过 Arena 兼容路径运行。
  vNext 折叠后的场景链固定为：`StageManager` 将 encounter 物化为临时普通 `StageInfo`，两次只提交标准 `wuxianguotu_1` 淡出跳帧，并在 frame 209 复用普通 world 初始化/返回；
  `SceneManager` 只做物理 `init/remove`，不拥有 Warlord generation/lease/receipt；
  `StageRunSession` 只拥有父 GameStage；
  `WarlordSubStageRunner` 只拥有 outer binding/result；
  `WarlordActionEncounterService` 只拥有战斗事实。
  四个逻辑 owner 是后四项中的 StageManager、StageRunSession、runner 与 service；
  SceneManager 只是物理机制。
  Host 仅校验、传输、关联和幂等，Web 是唯一战略提交者。
  复杂度预算为 `owners=4 / clocks=1 / leases=0 / terminal rewrites=0`。
  标准淡出仍可调用 `SceneManager.removeGameWorld()`；
  禁止的是任何 Warlord/Host/Web 旁路形成第二套生命周期。

- vNext 外层是 `StageSelectPanelService` → `_root.载入关卡数据` → `StageManager` → `WarlordSubStageRunner` → `warlord_stage_start` → `WarlordStageTask` →
- `tracked Warlord stage-v1` → `stage_terminal` → `exact close` → `warlord_stage_result` → `StageRunSession`；
  单 Warlord GameStage 可用 exact `scenarioRef` 选择 Demo 1 或 Demo 2，无 `driver` 的 SubStage 仍走 `StageManager` 普通 Action，混合/未知/multi-Warlord fail closed。
  Web 内层由受校验的 Map/Scenario/Visual、Organization 与 Encounter sidecar 驱动通用规则、AI、presenter、Three、冻结 battle request、Host 复验、AS2 Action terminal 与 replay。
- Slice 4 已在机器实现中移除 `red/blue` 专用 `GameState` 分支：阵营使用 opaque ID，关系矩阵固定对称，行动按确定性 faction block 推进；
  VictoryGroup、指挥所失败、投降清理和指挥官状态均进入规则、命令、AI、回放、结果与 UI。
  Demo 2 固定四阵营和三个胜利组：玩家使用真实主角，`boss-pact-a = 吴豫 / Itinerant / cardId 111`，`boss-independent = 袁望 / Surveyor / cardId 113`，
  `boss-pact-b = 阎凝儿 / Gazer / cardId 112`。
  吴豫与阎凝儿互为同盟；
  袁望政治独立，但本局与其余三方关系均为 hostile。
- Slice 6 已在机器实现中加入 `demo2-thick-x-80` 的 80 节点“厚 ×”：四角各 14 个本土节点、16 个争夺臂节点和中央 8 节点高价值工业环。
  大图消费六节点虚拟导航窗口、全域分页、中文检索/告警、三级相机 LOD、路线批处理与 overview instancing；
  战区工具默认收起，由节点导航栏按需展开，`Esc` 收起后恢复按钮焦点；

  底部 8 张普通兵牌可由 `120px` 折为 `32px`，向沙盘返还 `88px`。
  玩家和 AI 共用受预算约束的局部命令枚举器。
  AI 行动镜头追随是纯表现适配器：连续非玩家移动共用一个 camera token 和批次前原视窗，逐次移动不归位，只在批次结束、交还玩家或结算时恢复一次；
  批次期间拖拽、滚轮、方向键/WASD、全图/定位和缩放按钮均锁定，`prefers-reduced-motion` 下禁用，且不得进入 state、replay、digest 或 receipt。
  Host 只接受 exact `warlord_demo_02_v1 / wargame-demo-v0.1.1 / demo2-thick-x-80`，固化阵营关系并按全部 80 个目标节点重算 `near/180`、`medium/360`、`far/650`；
  尚无稳定摘要的是 Demo 2 Scenario/Map 战略 authoring，不能外推到已稳定的 Organization/Encounter digest，也不能信任浏览器自报摘要。
  Demo 1/2 的独立 GameStage XML 只由 `其他 → 测试 → 军阀演习测试` 的白名单 Stage Select 目录暴露，默认生产目录不含军阀条目；
  正式可见入口留给 Slice 7。
- Demo 1 的编组、Formation 与三档距离已经真人确认有效；
  Slice 4/6 仍只有工作树机器证据。
  初始至 r13 的场景交接/呈现候选均已根据真人阻断固定为 `FAILED / SUPERSEDED / NOT_DEPLOYED`：r9 暴露批次运镜、主角结算、普通演员视觉门与 outer owner 泄漏，r10 暴露玩家初始化期间控制身份过早切换，r11 在连续完成 25 次 Action 后于第
  26 次 exact close 与 AS2 admission 之间断链；
  r12 已完成战斗与 terminal，但 7/7 阵容把结算 footer 裁出固定高度窗口，播放期间又持续唤醒 modal 下方沙盘；

  r13 只暂停帧链而保留 WebGL context、自动战报 tick 与模糊合成，真人首战结算仍卡死、Intel iGPU 持续高负载并随后非正常重启。
  2026-09-02 外部审查对 SHA-256 `1BA3367F9C5E883F903FFAA2E4336E81C703C1C91CC6EBA6320B82648C6EDEA5` 的求助包给出 `APPROVE_COLLAPSE / PREFER_B`；
  该结论是架构输入，不是测试。
  r14 在 Action 交接、battle modal 与 panel-close intent 时即时销毁沙盘 WebGL 资源/canvas，resume 直接呈现最终静态结算，game reveal 后单向退休 Bootstrap WebView2；
  移动与返回镜头的 rAF/timeout 共用 identity-fenced exact-once 收尾。
  fresh Node `201/201`、Edge/CDP `29/29`、Launcher `4628 + 3 skip / 4631` 后，根入口已把隔离 candidate `warlord-s6-gpu-r14` 从合法 JSON snapshot 恢复到同 attempt game scene
  并进入首场 Action，状态为 `R14_SOURCE_MACHINE_VERIFIED / R14_CANDIDATE_EXECUTED / HUMAN_ACCEPTANCE_IN_PROGRESS / NOT_DEPLOYED`；
  正式 runtime、formal closure 与 deployment 均未改变。
- r12 的 Web→Host→AS2 handoff 只传当前战斗所需的有界投影：清空 `battles/commandHistory`，保留 `eventLog` 尾 32 条、未结算伤亡及单调身份计数，并按真实 UTF-8 字节设置 `384 KiB` 软门。
  Host 在 exact close 后捕获一次 ready socket generation，以单一 AS2 命令授权 pause release + Action start；
  本地 `Write + Flush` 不是接纳，只有 exact `warlord.action-encounter-admission.v1` 才停止同 binding、同 generation、1 秒间隔、总计最多 4 次的有界发送。
  AS2 fresh/duplicate 分别返回 accepted/duplicate，已有 terminal 时 terminal 优先重投；

  若新 B 已 active 而旧 A 晚到，则 `encounter_active` 只标记 stale 并丢弃，不释放 pause、不生成 A terminal，也不污染 B。
  Program 对 socket disconnect 的同步订阅是 Stage/Battle owner 唯一断线围栏，WebOverlay 的 generation 回调只做视觉清理，防止延迟 UI callback 误杀 replacement generation。
- 整局恢复旁路已经删除，不改通用 `stage_outcome v1`。
  outer `not_started` 是吸收性父 GameStage 启动失败；
  Suspended/Unknown 只冻结诊断且不可复活。
  父 GameStage clear、返回基地、restart、reinitialize 或 setup/admission/calibration failure 时，`WarlordSubStageRunner` 唯一发送 `warlord_stage_outer_cancelled`，payload
  为 `warlord.stage-outer-cancellation.v1` + exact 六字段 binding；
  Host 只幂等退休当前 outer owner。
  内层 Action definitively `not_started` 仍允许玩家重新选兵，AI 只收束一次。
  Action actor readiness 只属于单个 fresh world：普通演员持有 AI hold，必须满足 exact world parent、初始化版本、dispatcher、collider、shield、正尺寸及普通单位 `unitAI`；
  全员在 90 帧内就绪且淡出到 runtime frame 36 后稳定 6 帧，才统一 release hold/prime，scene reveal 总上限 180 帧。
  结算通过 `encounterProjectionKind=player_avatar` 保持真实主角/纸娃娃身份。
- 这条链与 AS2 游戏核心并存，但职责不同：它是运行态 UI 层，不是替代游戏主逻辑的重写

### E. Native & Build 链

- ClearScript V8 承载两个独立工作负载：`launcher/scripts/` 的 `GameInput` 搓招 DFA（兼容 bundle 名 `hit-number-bundle.js`），以及 `launcher/tooltip-engine/` 的结构化 Tooltip 内容引擎。
  `V8Runtime` 保留输入逐帧锁；
  `TooltipService` 在独立常驻 worker 上拥有 `TooltipV8Engine`，不共享输入 engine/锁。
  后者只消费授权快照与目录，不接管 AS2 计算或物资事务；
  契约见 [Tooltip 内容引擎](../launcher/tooltip-engine/README.md)。
- `launcher/native/sol_parser/` 通过 Rust 生成 `sol_parser.dll`
- `launcher/native/` 的 Audio Platform v2 以多个 C/C++ TU 构建，并把静态 libvorbis/libopus 与 bridge 链接成单一 `miniaudio.dll`；
  构建输入与 decoder 依赖由 tracked manifest/lock 固定
- Windows runtime 发布已分成正交控制面：prepare 只派生 tracked 资产；
  policy 只读审计并签发绑定 Git tree 的 receipt；
  纯 producer 只消费 artifact source + producer recipe + toolchain lock，在隔离输出中生成 payload/manifest，不让政策变化进入 build identity
- release train 把最终 Git tree + policy hash 冻结为无自由命令字段的 request/Git bundle；
  bundle 内构建源码仍会执行，因此共享 queue 是 ACL 收紧的信任边界。
  本地 worker 清除外部 Git index/worktree/object 上下文，用 lease/heartbeat/mutex 在 MAX_PATH 预算内的短隔离 clone 构建，失败诊断受限归档，candidate 按 build identity + payload closure 进入
  CAS。
  payload closure 排除 manifest，避免元数据变化伪装成二进制失衡
- v2 生产证明有两个信任根：注册本地机器以 CurrentUser 不可导出 X509 key 签名；

  GitHub hosted Windows 以固定 repo/workflow/source-ref 的 OIDC/Sigstore keyless provenance 证明。
  promotion 同时要求不同 signer identity 与不同 faultDomain，推荐 local + GitHub 双域
- promotion 是正式部署唯一写入口：验证 immutable request、production receipt、候选字节与 quorum 后事务替换 bootstrap/runtime/consensus，失败回滚；
  CI 对所有分支先验 byte closure，开发分支部署不变时允许 `source-ahead`。
  一次性 hash-bound `migration-bootstrap` 已完成 cloud workflow/公钥 registry 引导，当前正式部署为 v2；
  保护分支只接受完整 v2 strict 状态并永久禁止降级 v1
- 身份 schema、队列/CAS、enrollment、cloud proof、promotion 与 CI 状态机见 [runtime-build-reproducibility.md](../docs/runtime-build-reproducibility.md)
- PowerShell 承担 Windows 环境下的启动、编译 smoke、CLI 和诊断自动化
- 这里的 Node / Rust 都属于**受控边界件**，不是独立应用栈；
  它们存在的理由是为现有运行时服务

## 3. 通信与边界

地图内容域：`map_definition.json v2 + 原任务 JSON → MapRuntimeContent → MapDomainService → Web snapshot v4 / NativeHud / 端点与驻点投影`。
AS2 `MapFactsSampler → MapDomainBridge` 只提供窄事实并在执行前复核会话、内容、revision、scene epoch 与生命周期；
任务接取／完成、奖励、存档和场景执行仍归 AS2。
仅 XMLSocket 的 `map_domain` 不接受 Web/HTTP 冒充事实。
`MapAuthoringStore` 为 GUI/CLI 共用可恢复多文件维护内核，素材先进入候选；
生产与作者预览使用同一求值器。
旧地图 XML、catalog／NPC registry／HUD sidecar 及其加载／生成链已退役，不留地图规则 fallback。
状态和边界见[两阶段施工](../docs/地图工作台与CSharp收束-两阶段施工-2026-09-06.md)。

### Flash ↔ Launcher

- 主通道：XMLSocket（快车道前缀 + JSON 路由）。
  standard normal 在 accepted loopback tuple 上解析 owner，并只接受 GameLaunchFlow 当前 exact Flash PID/start-time/path；
  校验先于旧连接替换、generation/ready 与 dispatch。
  显式 legacy/`--bus-only` 才使用 loopback compatibility authority。
- GameStage 计时池沿独立 `T` 快车道投影：`T+|id|remainingSeconds|displayName` 更新 keyed NativeHud 状态、`T-|id` 清单条、`T!` 清全部，断连也清理。
  AS2 `StageTimePoolController` 独占倒计时与失败裁决，Host 严格校验 wire 后只展示，且不复用 `W/wave_timer`。
- 关卡结果沿 `StageRunSession → StageOutcomeTask → StageOutcomeState → RightContextWidget` 投影：AS2 独占 outcome/life、30 FPS 未暂停帧时、击杀与物资获得/消耗、复活币事务、返回基地和奖励一次性随机化；
  C# 只校验快照并复用右上常驻 HUD 的 32px 条件状态槽，不创建独立 HWND。
  respawn 在同一生命周期恢复 HP/MP/可见性后还须显式清 `倒地/_killed`、死亡诊断 latch 并 reset WatchDog，不能依赖旧死亡动画 unload 或换图重建来恢复普通技能门。
  `stageDecision` 压过安全退出、任务播报和 hover 提示；
  胜负条不暂停且保持常驻，玩家忽略即继续探索，无可交付任务时只保留“回基地”，AS2 `tdr` 证明存在返回后可路由的已完成任务时追加“前往交付”。
  该动作仍先完成基地奖励结算，并只在终态、Web exact close 与 pause lease 释放后由 AS2 重解析目的地并导航。
  NativeHud 保持既有 `cursor > hit numbers > NativeHud / Flash` 层级，并随普通 Panel 整体 suspend。

  基地人物场景 ready 后，奖励切入 `loot sourceKind=stage_settlement`；
  `LootContainerService` 继续独占 inventory/claim/revision/lease/悬挂/放弃。
  Web 左栏把击杀与物资 gain/loss 合并进同一滚屏，右栏切换待领奖励与材料只读存量，一个默认紧凑的完整/紧凑控制器同步驱动三者；
  库存 organizer 恢复 K 点商城同源原始 inventory skin。
  `claimBatch` 一次跨层冻结最多 50 个 exact lease，在 AS2 内顺序提交且批尾一次重投影，部分写异常由 Host/Web exact query 对账。
  完整合同见[关卡结果与基地结算 C# / Web 分层 ADR](../docs/关卡结果与基地结算-CSharp-Web-ADR-2026-08-27.md)。
- 关卡导航同样由 `StageRunSession` 独占生命周期：所有选关、地图/任务/竞技场/外交直达、legacy 与新建角色入口先取得 exact start reservation；
  异步 loader 只可 pending → exact commit，失败/替换/迟到回调不能消费新 token。
  loader 只把奖励表与场景掉落写入 reservation staging，首次 gameplay init 先提交 drop index、后替换奖励数组；
  失败/abort/supersede 均保留旧场景权威。
  跨淡出的进入/返回回包保存在 class-level exact envelope，Host 只接纳正整数 `callId`；
  Stage Select 本地关闭必须先得到同步 transport acceptance，发送 false/throw 时保留面板并可重试。
  战斗或结算期间地图仍可读，但 Web `navigate/open_stage_select` 由 AS2 lifecycle lock 拦截。
  返回基地在淡出成功后立即清 manager/battle；
  淡出异常回滚转场 globals 并保持可重试。
  NativeHud 手势冻结 down 时 action/revision 并在 suspend/hide/capture loss/外放时取消；

  Panel close 仅在 close 起点和实际恢复前两次 live foreground 都属于 CF7 时恢复 Flash 焦点；
  完整隐藏前若前台仍属于当前面板，则先向 Flash 根窗口同步交接，见[焦点诊断 §9.13](../docs/焦点管理-诊断与卡顿排查-2026-05-24.md#913-2026-09-08选关关闭前的前台交接)。
  零奖励 suspend 例外只属于带有效冻结报告的 `stage_settlement`，不扩到 `map_chest`。
- 辅助通道：HTTP。
  standard normal 只保留 Flash 窄 probe/log/crossdomain，privileged legacy 路由为 `DenyAll`；
  只有显式 `--legacy-http-automation` / `--bus-only` 签发进程生命周期 credential，同时不创建 Agent Runtime/rendezvous/Wings。
- 注册中心：`launcher/src/Bus/TaskRegistry.cs`
- loot feed（左下玩家物资双向流动/击杀播报）：AS2 领域服务在真实资产与领域状态提交后，将 gain/loss 写入 `PlayerAssetTransaction` detached receipt；
  独立 UI/关卡/素材 XFL 没有稳定类路径，只允许调用 asLoader 注入的六个 `_root` 玩家物资门面，不直接链接 `PlayerAssetTransaction/ItemUtil`。
  根时间轴只做 authority item key → tier/display/icon 投影，经 `{"task":"loot","payload":{v:1,direction,kind,itemKey,name,count,source,operationId,...}}` fire-and-fo
  rget 到严格 `LootFeedTask` → NativeHud `LootFeedWidget`。
  事务基座不是 mutation engine：预检、写入、dirty、领域回滚仍归各服务，消费者异常不得反向回滚资产；
  位置移动、经验/SP 与状态池明确不算所有权变化。
  完整边界、source 与渠道矩阵见[玩家物资事务与双向播报 ADR](../docs/玩家物资事务与双向播报-ADR-2026-08-22.md)。

  地图战利品箱 `loot_response` 仍是另一域；
  native 单渲染端，无 Web fallback。
  击杀继续由 `enemyKilled`/killStats 同链经旧 façade 发 neutral legacy event，`eliteLevel` 仍只承载 `UnitUtil.getEliteLevel` 的 `0/1/2`。
- loot feed 调度/渲染：Host v1 要求显式 direction/source/itemKey/operationId 与 safe 正整数，以 operation/effect 身份 exact 去重并拒绝冲突 replay。
  `LootFeedModel` 是五个稳定可见槽 + recoverable pending queue；
  视觉合并键含 `direction/kind/itemKey/tier/派生调度策略/eliteLevel` 并要求展示名/图标一致，`operationId/reason/mergeScope/raw source` 保留在 Host 幂等与审计层、不进入卡片模型；
  跨 raw source 只有在 retention/urgency/priority/hold 完全一致且都非 `unknown` 时才合并。
  任务/通关/箱/Boss 保真，精英/拾取 exact-aggregate，普通击杀只压身份溢出，`reload` 为 immediate exact-aggregate。
  `LootFeedWidget` 使用 26px 锚点切角金属卡与 96–220px/8px 内容宽度；
  gain 一件省略 `×1`，loss 一件仍以珊瑚红 `−1` 明示。
  pending 不计时，高级替换复用 victim slot；
  事件 burst 单飞 drain，计数视觉 8Hz、方向感知几何桶、签名 32ms 采样并受 overlay 33ms 上限约束，静态 hold 零 repaint。
- loot 图标缓存与纸娃娃回包：`LootIconCatalog` 以有界 `BitmapLruCache` 作为 64px 位图唯一所有者。
  Loot 按 card Sequence 保存独立可见相位，时间轴描述符仅含资源键/时长/失败状态；
  签名不读图，Catalog 锁覆盖当前驻留帧查找和同步绘制，不跨淘汰保留 Bitmap。
  PNG 重复槽与缺帧替代保留时长；

  WebP 保留容器时长和完整合成，暖态驻留命中不打开文件/创建 codec/重建整组数组。
  预算或解码失败记忆并回退声明的 poster/占位；
  旧帧集 API 兼容保留，共享所有权另行迁移。
  纸娃娃缺图由 Host 发 `{type:"dollBake",key,requestId,tuple}`，Web 通过 allowlisted `doll_bake_result` 回 `{key,requestId,pngBase64|error}`；
  Host 仅接受当前 key 的 exact 在飞 requestId，并在 completing 状态保持同键单飞，foreign/duplicate/timeout 后迟到回包不能写盘或清除新请求。
  Web 快照显式使用 `pixelRatio:1`、`animate:false`，因此 API 的 256 尺寸不受 WebView DPI 放大；
  只有完整解码且 exact 256×256 的 PNG 才可原子落到 `launcher/data/doll-portraits/<renderVersion>/<hex>.png`，拒绝时记录 key/requestId/reason。
  renderVersion 在启动时由装扮清单和 256px 渲染脚本计算。
  旧无版本目录保留供回滚，新进程只从当前版本读写。
  同版本缓存首次复用也须通过尺寸与像素解码验证，旧尺寸/损坏文件进入重烘焙且读取端拒绝消费，成功后 `PortraitReady` 驱动占位卡重探。
  常驻 UI 路线只保留 NativeHud（legacy Web 常驻 HUD 与 GDI+ 伴随层已拆除），loot feed 无 fallback。
- 集成测试入口：`--bus-only`
- 鼠标手型迁移边界：AS2 `_root.鼠标` 是纯脚本兼容代理，只保留状态接口与物品拖拽容器；
  几何命中统一走 `_root._xmouse/_ymouse` 点命中和 `interactionMouseDown` / `interactionMouseUp` 事件，不再把 `_root.鼠标` 作为 `hitTest` 目标；
  `cursor_control` 只传低频状态。

  真实 cursor 视觉坐标由 Launcher 低级鼠标 hook / 坐标泵采样，视觉只由 C# `CursorOverlayForm` 原生 layered window 接管并按 monitor DPI 缩放；
  Web DOM 只通过 `cursorFeedback` 回传 hover/press 状态变化，不承担 cursor 视觉 fallback；
  AS2 仅在物品拖拽期间同步图标容器位置，不恢复旧鼠标视觉。
- **规划态入口（新增能力尚未实现）**：现役玩家 HUD 性能优化 H0、单位头顶条 P1-HEAD、至少 20 个友军头像血量 P1-ALLY 与固定 `n→n+1` 普通 AABB 碰撞迁移，统一见
- [HUD、单位显示与碰撞统一迁移方案](../docs/单位数据镜像-CSharp原生绘制与碰撞判定-长期迁移路线-ADR-2026-08-09.md)。
  按 main `c2664be316fda92c8e2d98149ff5eca790cdc0e6` 复核；
  共用 entity metadata、WorldFrame 与表现状态，玩家 Buff/冷却保持窄域投影。
  H0 可独立推进，显示不等待碰撞；
  优先复用当前共享 compositor。
  路线仍为 `PROPOSED / ROUTE_FROZEN / NOT_IMPLEMENTED / P0_EVIDENCE_PENDING`，本轮仅整理文档，未授权施工。
  现役 HUD/聚焦/共享呈现已实现；
  本文新增的单位镜像 raw lane、worker、20 人卡片及碰撞 authority 尚不存在。
  可选四帧 SenseFrame 与逐碰撞帧 ThreatFrame 按各自阶段推进，当前通信仍以上述 XMLSocket/TaskRegistry 为准。

### Audio Platform v2 current source

- **authority / ABI**：`AudioEngine` 只是进程级兼容 facade；
  所有 native mutation 经 `AudioCoordinator` 单 owner 队列串行化，raw P/Invoke 只存在于 `AudioNativeV2` adapter。
  `audio_bridge_v2.h` 暴露 versioned fixed-width ABI、capability snapshot 与 runtime snapshot，不跨边界泄漏 C/miniaudio 平台类型。
- **Launcher frontdoor lease**：`FrontdoorBgmLease` 是窄 Host 生命周期，不是通用 owner/priority 路由器。
  它只在 `Ready + SourceRequestId 为空` 时以稳定的 `host.frontdoor.*` requestId 获取固定 `sounds/PTXOA馆长/主菜单.mp3`（loop、gain `0.4`）；
  自身 source 为 no-op，任何异源 source 都不抢权。
  无 OP 的 Bootstrap 读档/角色创建/提交后加载保持前门曲；
  OP 与 legacy 非 Bootstrap 在 admission 让出，Bootstrap 在 actual reveal 紧邻 `ReleaseBootstrapBgmGate` exact-CAS revoke。
  `SceneReady` 仅关闭场景门，reveal 前 reset/error 仍可恢复；
  actual reveal 才永久交给 AS2。
  revoke 必须只命中自身 latest/pending recovery intent；
  AS2 已 supersede 时不得 stop，已 revoke 的意图也不得被设备恢复复活。
  Web Audio、槽位音量偏好和通用音频仲裁不参与此链。
- **backend / codec / failure**：production backend 固定为 `WASAPI → DirectSound → WinMM`，禁止 Null；
  三者均失败时发布 `audio_unavailable` 并进入 no-output 降级，**不把 Launcher/游戏进程判 fatal**。
  engine 建立后 BGM/SFX group 必须分别显式 `started`，任一 start 失败都使初始化失败。

  native runtime contract 必须播放非静音 fixture，并同时观察 `started`、`playing=true`、推进的 cursor 与非零 peak/RMS meter，专门拒绝“source playing 但 group 未启动”的静音图；
  内部图信号仍不能代签 endpoint 可听。
  decoder 能力为 miniaudio built-in WAV/MP3/FLAC、静态 libvorbis/libopus，以及 Windows Media Foundation AAC/M4A/MP4/ADTS；
  WMA deferred，不在当前能力声明内。
  多个 C/C++ TU 与静态 codec 最终只产出一个 `miniaudio.dll`，没有松散 codec side-car。
- **qualification / ready**：`.wav/.mp3/.flac/.ogg/.m4a/.mp4/.aac/.adts/.opus` 仅作 discovery hint；
  `MusicCatalog` 必须执行 container/codec content sniff、extension mismatch 检查、production 间隔 1000ms 的两次 size+mtime 稳定观测与 bounded runtime probe。
  catalog 只投影 exact availability/reason；
  native/SFX 初始化后仍须等待 catalog qualification，再向同一连接发送 full catalog，最后才允许 `audio_ready`。

  普通 BGM 目录刷新只推进 `MusicCatalog` qualification revision，由目录屏障拒绝未完成资格的新点歌；
  不撤销 Audio Ready、不重建 native epoch，也不清除已确认的播放来源。
  文件缓存与增量继承只复用稳定兼容性证据，暂态探测失败在下一次既有刷新或设备恢复资格轮次重探；
  具体缓存资格、预算与迟到结果约束见[音频 ADR §8.1](../docs/原生音频平台-v2-格式能力桥接契约与可观测性-ADR-2026-08-09.md#81-discovery-与-runtime-compatibility-probe)。

  A5 shipped-audio source inventory 为 `827 = 795 tracked + 32 ignored_source`，manifest `843455` B / SHA-256
  `60CA5E3E6B42842965FBD5A2A8313827D0C2E7AB0CAE4E16D9E8E3B0986B6A9C`；
  其中 11 个 content-sniff 为 AAC 的资产已由 `.wav` 重命名为 `.m4a`。
  qualification dependency 为 `568` entries / closure `78F24B46977C3D370FFAA41D657B184B8617D21C9DAB02EE115F6B90724A9764` / manifest `142054` B / SHA-256
  `F38A7E83AFF8070D7B82E97BF905471C8CBF4D3C56C858199E8CDA25CCD5ACF1`；
  这些不等于已部署或物理可听。
- **wire / recovery**：BGM 与生命周期使用 strict `wireRevision=2`，分别绑定 lowercase UUID `audioSessionId`、uint64 decimal `audioReadyGeneration` 与 `deviceGeneration`；

  transport `connectionGeneration` 不进 wire。
  WASAPI default-device/inactive-default callback 只发原子 rerouted signal，禁止 callback/audio write thread stop/reinit/start；
  native/managed owner 执行 single-flight recovery。
  首次 Initialize 的 `device_unavailable|device_lost` 计 attempt 1，attempt 2–5 沿用同一 ready epoch；
  default-device notification 与普通 BGM `device_lost` 进入 active episode，recovery replay `not_ready` 沿用已消耗预算。
  普通 BGM 目录刷新不进入 device recovery；初始或恢复资格被后续目录刷新取代时，binder 等待当前已有资格轮次，
  仍由 Coordinator 的 exact runtime tuple 校验完成通知，不另开 native 重建或后台探测重试。
  最多 5 次 initialize，按 `200/400/800/1600 ms` 退避；
  qualification completion 总先 strict inspect，query exception/null-invalid ABI/tuple drift/其他 non-ready terminal，只有 exact valid tuple 的 `Recovering` 或
  `Ready + deviceGeneration drift` 继续。
  replay 在 `Recovering` 内执行，成功后才唯一发布 `Ready` 并恢复 latest successfully committed BGM intent；
  失败无 transient Ready。
  SFX pre-ready/recovery/stale 全部 drop + counter，禁止排队、补播或 replay。
  A6 `sleep_resume` 允许同一 case 内出现多个顺序 recovery episode，但零 episode 不通过；
  recovery marker 是 endpoint transition boundary，首个 `Recovering` 可已暴露新 endpoint digest。
  每个 episode 必须保持同 session、`audioReadyGeneration` 相对当前 `Ready` baseline 精确 `+1`，episode 内 `deviceGeneration` 不回退；
  retry 可迁移 endpoint，closing `Ready` 的 physical tuple 必须等于最后一个 `Recovering`、`deviceGeneration` 相对该 baseline 前进，并成为下一 episode baseline。

  journal 的 hash-bound `workingStateElapsed100ns` 由 `api-ms-win-core-realtime-l1-1-1.dll!QueryUnbiasedInterruptTimePrecise` 以 Host origin 生成，100ns 单位、允许相等、
  禁止回退、排除 sleep/hibernate 且无 fallback；
  `monotonicTicks` 仍严格排序。
  仅对 `sleep_resume` 的恢复时长，UTC 只作审计且允许墙钟回拨；
  seek、crossfade 与格式 case 既有的 UTC window 语义保持不变。
  R4 的具体 15 秒目标、30 秒硬上限与最终同 generation 双 snapshot PCM 规则见下节。
- **qualification-only surfaces**：A6 只在 exact `isolated_candidate` Core 显式携带 32 位 lowercase-hex runId 时建立两条 CurrentUserOnly named pipe；
  formal/standard/unattended/legacy 入口携带该 flag 必须 fail-closed，无 flag 不创建。
  observer 的 OS pipe name 不变；
  qualification request/response、candidate-journal carrier 与 live-observation schema 为 v2，stimulus protocol/response 保持 v1。
  observer 只以顺序 marker 划定 14 case、在 coordinator owner 队列取只读 snapshot 并返回 hash-chained journal；
  separate stimulus pipe 对每条命令在同一 ready generation 内串行执行幂等 rearm，再把 strict grammar 命令投递到生产 `AS2 → XMLSocket → AudioTask → AudioCoordinator/native` 链，genera
  tion 漂移即 fail-closed。
  `sent=true` 仍仅为 socket delivery proof，不是 AS2 ingress、native started 或可听证明。
  有限 SFX 两 case 要求最后 pre-dispatch SFX `peakAbs <64`、至少一份 post-anchor snapshot 同时 frame 推进且 `peakAbs >=64`、final 总 frame 推进，允许 terminal silence。

  stale case 另以 hash-bound `recovery_sfx_armed{result:armed,sent:false}` 锁定
  `arm < first Recovering < old-generation batch < first Ready after that Recovering < post`，只允许 `staleGenerationDrops` 按 batch 增加，其余 counter 与 played 不变。
  前 10 case 可由 operator 自动编排；
  `dense_overlap_throttle` 必须把同一个 full-filename ID 在单个 S2 batch 中重复 6 次，静态绑定 per-entry voice cap `4`，并要求 `1 <= played <= 4`、`throttled >= 1`、
  `played + throttled = 6` 且其他 outcome counter 零增长；
  6 个 unique ID 不覆盖该 per-entry 语义。
  Opus 后在 case 外 mute BGM、dense overlap 后 restore，后 4 个设备/路由/睡眠/recovery case 与 10 项听感必须由人类完成。
- **capture / evidence boundary**：loopback capture 必须先由 capture process 在 `IAudioClient.Start` 后写 `ReadySignalPath`，再允许 stimulus；
  runtime tuple/`f32` 与 endpoint WAV `pcm_s16le` 分别绑定。
  observer/stimulus pipe 使用无空白 compact canonical UTF-8 JSON；
  capture configuration 是递归 key-sort、two-space indent、terminal LF、UTF-8 no-BOM 的 tracked artifact，operator 必须用独立 comparator 校验，禁止拿 pipe wire canonical byte
  s 代验 artifact。
  `prepare` 只接受全新 runId，先独占创建 run root 与空 `captures/`；
  run root 已存在（无论 captures 缺失、为空或非空）一律 fail-closed 且不得触碰旧 run。
  toolchain writer 用 pinned runtime environment gate 生成 canonical Node/MSVC/.NET/PowerShell/cmd/vcvars 描述，隔离 runner 只接收 hash-bound absolute `CF7_NODE_EXE`，
  不继承 PATH；

  materializer 的 SFX `linkageId` 必须与 production catalog 一样使用包含 `.wav` 的 full basename，逐项重读并核对 source bytes/hash，再按 MPEG Layer III frame 严格解析到物理 EOF，锁定 vers
  ion/sample rate/frame/sample/duration；
  只接纳 `sourceDurationMs >= 3000`，并按 duration、sourceBytes 降序与 linkageId 升序绑定三项自动 SFX case 共用的 `qualifiedLongSfx`。
  dense restore 后须等待该绑定的 floor duration 加 250ms 排空，mix 初始 SFX meter 必须 quiet；
  随后以同一 playing request、codec/container/decoder、非空 length 与合法 cursor 边界锁定 loop source，允许 cursor wrap 或整圈后相等，BGM/SFX 两路各以非静音 meter frame delta 证明贡献。
  assembler 只生成 9 组配置/输入和 `HUMAN_REQUIRED` drafts，固定 `promotionAuthorized=false`，不生成 E1、H2 或 pass。
  crossfade 自动证据保留所有 raw snapshot 的非静音与 frame 不回退约束，允许短 cached read；
  首尾 source 必须替换、总 frame 必须前进、至少 3 个 distinct frame sample，含 leading/trailing duplicate 的连续 no-progress wall-clock 窗口均须 `<=500ms`。
  它不要求每次读取都推进，也不证明 dual-slot gain envelope。

**R4 recovery evidence boundary**：`sleep_resume` 的 pre snapshot 只绑定原始 qualified endpoint，不参与恢复后 frame 差。
每个 episode 以 `workingStateElapsed100ns` 计算：`<=15s` 为 target hit，`>15s && <=30s` 为结构化 target miss 且仍 bounded，`>30s` 失败。
最后两个显式 qualification snapshots 必须都对齐末 closing `Ready` 的 session/generation/device/physical tuple；
第二份必须在同一 BGM 或 SFX meter 上同时满足 frame 前进与 `peakAbsPcm16>=64`。
- **qualification run-root ownership**：`run-automated --capture-output-root` 必须逐路径等于 `<projectRoot>/tmp/audio-v2-qualification/<runId>/captures`，真实目录及从它到 p
- roject root 的每层 ancestry 都不得是 symlink/junction/reparse；
  lane 开始时必须为空。
  operator 不创建或清理该目录，并在每次 production capture 前重验 exact real path/ancestry；
  后续重验不再要求为空，以允许本 run 已产生的 capture pair 留在目录中。
  当前 `qualifiedLongSfx` 为 hash-bound `04_and_df1-22.wav`，`60882` B、146 个 MP3 frame、`168192` samples、`44100` Hz、floor duration `3813ms`（约 `3.813877s`）、SHA-2
  56 `D06403877D9328656F5EA4B92D168274DAEBC2F8ABE43D24697C2DB286AB3C42`；
  minimum duration 为 `3000ms`，因此 dense→mix drain 为 `3813+250=4063ms`。
- **S10/S11 历史失败/重入边界**：历史五次 failed attempt 之后，S6 又有两次 operationally invalid/aborted run，以及 run `82a440cc…9870` 在前十 case/三份 TWS 非静音诊断 capture 后，于 Realtek→T
- WS default-device switch 触发 `miniaudio.dll` `0xc0000005` 崩溃；

  S9 `b2370…a108` 又因旧有限 SFX/UTC/stale-counter evidence contract fail-close。
  S10 source `82d2fe1d92aab9fb86677f37a3c3ebe2211fb4ff` / tree `0aa6ad2b0b1a564bb31f8b63e497633f21b7f398` 已完成双 clean repro，isolated candidate 本身 GO：identit
  y `E28139CDC0AB7CCB34B0B19D9CDD88E3B85D65EB265010A4302578CCC849E671`、closure `FE874BA9CAC43B4ED944A1B5606DFDD03176C02A89F510338CEC251B2C768793`、runtime m
  anifest SHA-256 `A59BE52C567DA5C20A12F069F02CB7D0EB1BFF96AC369D91E5142C2208CECA10`。
  但 run `b0672e56…59a03` 的 production/player 在一次休眠后以两个 bounded episode 完成 TWS→Realtek→TWS 恢复并回到原 pre digest时，S10 frozen observer 把每个 episode 的 endpoint dig
  est 错误约束为全程不变；
  A6 因而在 case 13 证据实现误判处 diagnostic invalidated，case 14、E1、H2 均不存在，整个 run/capture 不得复用且仍 `NOT_DEPLOYED`。
  至此十个 runId/capture 均不可复用。
  S11 已形成并完成 fresh unattended non-device Source matrix：observer/runner/materializer/operator/assembler/updater `26/29/8/12/5/5`、contract `673`、Launcher
  `3547 passed + 3 opt-in skipped / 3550`、audio-focused `240`、native ABI `57` 与 support/backend 门、MF `78`、AS2 `-SkipCompile` `185`、Jukebox Edge `30`、shippe
  d `12`、发布控制面 `108/65/109/16/13/48`；
  dependency 为 `568` entries / closure `F1DAB211BDFCB77B344FC05DF86B7E977C97E92FBD8E1DF75CA73155343F7A15`，文档治理与 diff check 通过。
  该时点未运行真实 endpoint enumeration/runtime playback contract，故 physical Source 未闭合，严格为 **H2 blocked / NOT_DEPLOYED**；
  这只描述 S11 历史 H2 合规路径。

  2026-08-15 owner-emergency 列车虽已 `promoted`，仍未满足 H2，也不改变这些失败证据；
  完整事故证据与台账见 [Audio Platform v2 ADR](../docs/原生音频平台-v2-格式能力桥接契约与可观测性-ADR-2026-08-09.md)。

### 外部 Agent / Wings ↔ CF7 Agent Runtime

- F8 implementation source `53caabc90941826ddacf626f536b0f473adbf049` 冻结合同实现，正式 release source `6f3d50a52413c747b05b74be88d6ee46650f4597` 只在 standard norma
- l 组合运行时。
  developer JSONL/MCP 客户端通过受当前用户 ACL 保护的 rendezvous 和 CF7A 命名管道接入；
  无人值守安全身份是已选定并验证完整 manifest/payload closure 的 exact `Core.exe --agent-unattended-runner`，Node/PowerShell 只可包装该固定入口，不能提供 principal 或替代 Core provenance。
- `PipeOptions.CurrentUserOnly` 只保证当前用户边界；
  Host 仍从 OS peer token 独立验证 PID/start time、SID、Windows session 与 elevation，Hello 自报值不参与信任。
  F8 是首个 promoted v1 consumer；
  任何 wire-breaking 都必须新增 revision/version，并原子迁移 schema/registry/server/JSONL/MCP，不允许在既有 v1 内静默替换或部分 rollout。
- session/surface 信任使用 exact process incarnation：可执行路径 + PID + process start time + HWND/owner relation，拒绝标题、EXE 名、PID 单项或重用 HWND。
  Web `activePanel` 精确为 `{name,instanceId,targetId}`；
  NavigationStarting 立即推进 document generation，使旧 node/observation 失效。
- F8 production surface contract 将嵌入式 Flash 固定为 metadata-only：`observationModes=[]`、`inputModes=[]`，任何 pixel capture 精确失败为 `unsupported_for_surface`。
  production MCP tool list 与 session capabilities 都不列出或授予 `window.activate`，Host 的 activator map 为空；
  WGC 只允许 Launcher、WebOverlay、NativeHud，不能从 schema 中仍存在的类型推导实际 capability。

- `business_modal` 仍是 wire 闭集 selector，但 production 解析结果固定为空。
  Launcher-owned 中性同意卡内部登记为 `BusinessModal + HumanOnlySecuritySurface`，不进入 discover/capture/input；
  foreign modal 或第二个 security surface 出现即 fail closed。
- `trace.export` 只对显式 enrolled developer 的 `DeveloperInteractive` 会话开放，并要求 `trace.export + observation.export`、exact `consentPurpose` capability，以及同 princi
- pal/session 的 `data.export + allowExport + consent receipt` grant。
  输出是 Runtime-owned、最多 8 MiB、先以 owner staging marker 原子取得共同 process-incarnation pending marker、再把临时文件同目录原子改名的 JSONL；
  可控失败只清理本调用 owned files，删除受阻时保留 marker，由后续调用在 owner 已确定死亡或同进程 transaction 已退出后重试，owner 无法确认则跳过。
  无 marker 的 legacy `.tmp` 仅在取得独占打开后清理，无 marker 的 `.jsonl` 永不推断删除。
  marker 删除是发布线性化点；
  此前 crash 可回收，此后 response-loss 可能留下调用方未知但已发布的 artifact，单文件 move 不等于 filesystem/audit 跨资源事务。
  wire 只返回 artifact ID/name 与 scoped chain 元数据，不返回任意路径。
- Wings 自由文本永远零执行。
  F7 曾验证的 `window.activate` 管线仅作历史实现证据，F8 production 不暴露该能力。
  F8 `panel.open` 只接受 production allowlist 上的 immutable structured intent，selector 与 lease scope 必须解析为 exact 一个当前 `RuntimeOwned` Launcher target；

  lease 为 one-shot，dispatch 前后继续绑定该 singleton，成功只由 broker dispatch receipt 证明，不能由自由文本、panel 前缀或原生输入包取得 authority。
  所有 panel producer 的 `instanceId` 均由 CSPRNG 生成、熵至少 144 bit，前缀只作诊断而无授权语义。
- Hair 保持 `expectedCurrentHair` CAS、focused runner、commit 零 replay、close/reopen instance 隔离和同领域 restore。
  已确认 commit 的 raw restore token 只在 terminal receipt 一次性交付；
  unknown receipt 不携 token，只有同 transaction 实例、同 connection/principal/session/lifecycle/target 且 preview/store 均仍精确时，reconcile 证明 committed 后才可从 lifecycle-l
  ocal escrow 消费一次。
  同 Core session/lifecycle 内的 transaction service restart 只从对应 durable service/store 重建状态并继续 reconcile，不能恢复或重建旧实例的 raw token；
  新 service/transaction 实例必须 fail closed。
  Core 重启还会改变 lifecycle 并拒绝旧事务。
  restore 前产品先 reconcile 持久记录为 `Committed`，无法确认时保留 commit receipt、绝不重放 commit。
- `LeaseDescriptor.purpose` 必填，`renewAfter` 可选；
  shutdown descriptor 必须省略 `renewAfter`。
  `session.shutdown` 只允许 `DeveloperInteractive` / `UnattendedTest`；
  请求的 exact target scope 必须恰含当前一个 `RuntimeOwned` Launcher target，这是该 scope 的 cardinality，不推导整个 session 全局只有一个 Launcher surface。
  专用 lease 的唯一 capability/operation 为 `session.shutdown`、TTL≤30 秒、one action、no renew。

  `PlayerAssist` 只有语法有效、已认证且通过全部先行授权门、实际到达 issuance policy 的 acquire 才返回 `consent_required`；
  畸形、越权或直接 action 可更早失败。
- lease live table 只保留 active 或尚在执行/交付的记录；
  terminal tombstone 按 FIFO 最多 256 条，已 committed shutdown session 的独立 latch 最多 64 条，容量溢出后转为全局 fail-closed，任何 eviction 都不能重新开放写入。
  renew/release 失败后的资源 cleanup 只允许 exact active owner，attacker、已 consumed 或仍 pending 的 lease 都不能借失败路径清理他人资源。
- 同 session execution reservation 只归成功 consume 的 action owner，并从 consume 保持到 JSON 与可选 binary 等全部 CF7A response frames 完成 `WriteAsync` commit 或显式 abort；
  失败 consume 从未拥有 reservation，不能释放、abort 或覆盖其他 owner。
  abort callback 返回 false 或抛异常时 reservation 保持并标记 continuity lost；
  完整 frames 已写出后 commit callback 返回 false 或抛异常时字节不可回滚，只能标记 continuity lost，且不能保证 SafeExit continue。
  action 的唯一绝对 deadline 在完整 request frame 收到时开始，覆盖 parse、admission、scheduler、performer、response writer lock 与全部 response-frame `WriteAsync`，任何阶段不得重置。
- SafeExit 只先 arm。
  Gateway 在首个成功 response 字节前顺序执行两道 claim：先 claim exact audit response identity，再 claim shutdown lease write ownership 与 human-input sequence fence；

  在 delivery ownership 建立前，external input 会撤销所有 active / execution-pending / delivery-pending / queued 且尚未取得交付写所有权的工作。
  第二道失败时必须保持零成功字节并同步 abort；
  一旦写所有权在首字节前成功 claim，随后 human override 不得回滚它，terminal 收束只归 response-completion state machine。
- `action_response_written` / `action_response_unknown` 是 reserved audit facts，generic append 必须拒绝；
  只有绑定 exact pending terminal identity 的专用 claim/complete 路径可以追加。
  DeliveryUnknown 必须投影 `EvidenceKind.ReconciliationRequired`。
  Action ledger 对已收束结果 replay 原样返回 retained `ContractReceipt`（包括 Unknown），不得再次 dispatch 或二次合成。
  全部 required frames 完成 `WriteAsync` 只代表 server-side delivery disposition，不是 peer acknowledgement；
  正常追加唯一 `action_response_written`，写失败追加 exact `action_response_unknown`。
  后置 Flush、post-write audit append 或 commit callback 失败都不回滚已写字节；
  audit append 失败只允许 continuity lost、pending removal 与 `truncated` segment，后续 dispose 不得再合成 Unknown。
- trusted Core runner 在每次完整 surface refresh（含周期 refresh）重试 credential publication；
  Host 以 single-flight 锁串行 publication，并在 teardown 先停止 admission/周期 refresh、再越过 publication barrier 后才 dispose 依赖。
  credential acquisition 使用 Core 内部按 exact ordinal slot 固定的单调上限：四个历史槽 30 秒，仅 A5 真实标题/固定进档栅栏为 60 秒，调用方不可配置；

  它独立于 bootstrap request/session 最长 10 分钟寿命。
  退出观察固定 `allowValidatedFlashKeyframeFallback=false`，只信 exact target 的 `SourceLayer.Launcher` frame；
  shutdown lease 与 receipt 必须逐字段严格匹配。
  可信退出只对 exact canonical transient 做有限重试：capture 的 `capture_unavailable / retryable=true / reconcileKind=none` 与 shutdown lease acquire 的
  `input_not_quiescent / retryable=true / reconcileKind=none`；
  不重新 grant，不改变 scope/参数，`session.shutdown` action 永不重试。
  JSONL/MCP stdout 始终 protocol-only，不输出 credential、secret 或完成证据。
  只有 adapter exit code 0、strict shutdown receipt、同一 exact owned child exit code 0 且未发生 forced recovery 时，runner 才向 stderr 输出一行不超过 16 KiB 的非秘密证据，字段限于 schema
  、runtime mode、process path、Core SHA-256、build identity、payload closure、guardian PID 与 terminal receipt。
- A5 在 credential 原子可见前由 exact-owned Host 对同一 pipe/process/lifecycle/runtime qualification 换发新的 30 秒随机 rendezvous ticket；
  旧票即使已过期也从不被认可。
  换票或后续 credential 写入失败都保持无凭据，历史槽的 rendezvous 发布时序不变。
- F7 C1 的自动门与 `candidate_built / NOT_DEPLOYED`、F8 implementation candidate 的 `e2e_verified / NOT_DEPLOYED` 继续作为历史基线。

  F8 formal runtime 随后由 Agent Runtime MCP 自身完成可见 Launcher、NativeHud 与 WebOverlay 的 WGC/内存哈希、structured `panel.open` 和可信退出，未使用 Codex Computer Use、browser/Ch
  rome、legacy privileged HTTP 或任何 `input.*`，也未持久化 pixel buffer 或写 PNG；
  同一 identity 经 promotion 后的正式入口窄纵切严格达到 `standard_entry_verified`。
  证据仍只来自单显示器，未取得 Flash pixels、未运行“13/13”扩展矩阵，也未验证 Hair/Wings 完整产品或业务写，不能外推这些未覆盖能力。

### Save Snapshot / File-Custody Boundary

- Launcher 的 shadow 文件保管与启动快照候选固定落在 `<projectRoot>/saves/`；
  哪个根启动 launcher，就只读取和维护哪个根的文件
- legacy SOL 定位只在当前运行根对应的 SharedObject 子树内进行，探测顺序为 `.swf` → `.exe` → 当前根 root-scoped fallback
- `reset` / `rebuild` / legacy SOL 删除都只影响当前运行根，不承担跨根合并或恢复职责

### Launcher Host ↔ WebView2

- Bootstrap 阶段：`chrome.webview.postMessage({cmd, ...})`
- 主 XFL 作者帧 82–125 的可见封面 / 存档 / 创角已归 Bootstrap 第三个顶级 Web view；
  作者帧 126–135 只保留无可见 UI 的 AS2 读盘网关。
  `bootstrap_reveal_ready` 只解锁资源 / OP 栅栏，Host 还必须取得当前 attempt 的精确 `s:1|ga:<attemptId>` SceneReady 证明才可显示 Flash。
  title、snapshot response 与 entry 后 scene 三个 deadline 分相，玩家编辑草稿期间三者都不运行；
  冷启动时角色名输入与 AS2 live catalog 载入并行。
  每次 Web open 的窄 `openRequestId` 只隔离 cancel/reopen 迟到消息，不进入 AS2 或游戏权威；
  durable 后故障只允许普通读档重入或返回列表，绝不重放 create。
  准备遮罩不新增专用图形，现役 PM19 幻方在整个建角生命周期保持 ambient，退出后才恢复 Ready 同步；
  它不是 readiness 证明。
  Web 不持有入场、存档或目录权威
- 旧“关于作者 / 版本信息”也由 Bootstrap 首页近全屏表面承载，正文真源为 `launcher/web/content/about-authors.md` 与 `launcher/web/content/version-history.md`；
  版本史一次只展示一个可选节点，GitHub Release/视频/源码证据由 `docs/version-archaeology` 维护并向玩家页投影。
  当前运行版本仍由 `launcher/web/config/version.js` 单点派生；
  Markdown 只作本地展示内容，不进入 Host/AS2 协议或持久状态权威
- 运行态：Bridge / Panel / UiData / Notch / overlay 消息桥
- 整备 rollout 与 opener 边界：`PreparationNavigationV1` 的代码默认和随仓配置均为 `true`；

  缺 key 使用代码默认，显式 `false` 或非法值会成套恢复旧 Native/legacy HUD、Build header 与 `returnFocusAction:"skills"` 的 presentation。
  该 gate 只切换导航呈现，不参与 route authorization，也不恢复任何已退役 AS2 全屏 UI。
  Equipment Tuning、Character、Materials、Intelligence 与 Skills 的 opener 仍分别受 exact source/instance/generation、Host nonce/admission、AS2 echo、revision/lease 和
  lifecycle fence 约束；
  业务旅程的当前覆盖只读 [测试选择矩阵](testing-guide.md#select)，不能从通用 runtime 状态外推。
- Panel domain 路由：通用 `close` 始终最优先；
  其余携 `domain` 的请求先做领域分流。
  `domain=inventory` 独占 `InventoryTask → inventory_response → panel_resp(domain/cmd/callId)`，覆盖 range snapshot、move/merge/swap/discard、autoTransfer 与
  `sortAndMerge`，并以容器写版本维护跨只读请求稳定的 OCC slot lease；
  `domain=npcshop` 只拥有目录、价格、材料/情报与交易计划，不再嵌套背包 snapshot；
  `domain=crafting` 由 `CraftingTask → crafting_response` 独占，Web preview 只传分类/配方索引/`craftCount`，commit 只传一次性 token，Flash 重算最终写入；
  `domain=hairdresser` 由 `HairdresserTask → hairdresser_response` 独占，只允许 snapshot 与 commit，77 行权威目录保持源顺序和重复项，Web 只做本地预览（默认脸型/发型胸像；
  snapshot 携带可选 `portrait` 装备投影时可切战斗 rig 全身，旧 asLoader 缺省则静默停留胸像），AS2 重新校验免费目录后写 root/live actor 并置 dirty mark；

  未知写只由后发 fresh snapshot 判定 applied / not-applied，绝不重放；
  `world_hairdresser` NPC 已冻结为 Web-only，命令缺失或发送失败 fail-closed，不保留 legacy Flash renderer/fallback；
  `domain=skills` 由 `SkillTask → skill_response` 独占，严格使用带 `panelInstanceId` 的七键 envelope，active/candidate/return 实例门、write epoch 与 reconcile watermark 隔离迟到
  响应，关闭时由 Host 把 scoped cleanup 收敛为 `skillPanelClose`。
  Skill 的 `switch_manage/switch_trainer` 是独立 panel-control：只接受当前相应 view 实例和嵌套 `{v,focusSkillKey}`；
  trainer session 在往返 manage 期间只存 Host，manage Web 仅见 `canReturnTrainer`，不进入 AS2 业务路由。
  金币商店由 Web 组合 inventory 背包与 NPC collections；
  合成面板切入 workbench 时只共享 UI 意图，不共享 token 或写 authority；
  Host `HairdresserTask` 组合既有 `PanelPendingCallTracker`，Web `HairdresserRuntime` 组合现役 `PanelRuntime.PanelRequestMux`，不新建 pending/timer/mux、价格/token 或通用外观状态
  机；
  技能展示可复用共享密度、树导航/面包屑、pointer drag 和 AS2 HTML 白名单注释 primitive，但技能浏览、教师学习、快捷槽和被动开关不进入 inventory/equipment domain。
  这五个专属域都不得回落 legacy 全局 cmd/MapTask catch-all。
  无 domain 请求继续走既有 panel/cmd 路由。
- 材料商店往返是 domain mux 外的两条窄 flat transition command：Crafting Web 只发送 exact `open_npc_shop` hint，NPCShop Web 只发送 exact `return_crafting_materials` intent；
  两者都不能自开 Host-owned panel。

  `MaterialShopNavigationCoordinator` 独占 deadline、settlement witness 与三 Task lease，`MaterialShopAccessTask` 只承接 Host→AS2 fid/response correlation；
  AS2 以 current material snapshot、exact source occurrence 与 live NPC catalog 重新授权。
  成功 transition 只由 `PreparedPanelReplace/TryReplacePanelExact` 提交 admission、source retire 与 capability transfer；
  pre-commit failure 保留 source，post-commit mount/lazy failure exact close target且不回滚。
  Web 的 shopId/index/name、价格与 portrait 都只是 presentation hint，preferred navigation 与购买选择分离，购买继续进入 NPC/Inventory authority。
- 物品使用仍属于 AS2 背包/存档权威：Character Build 只投影背包总览的显式“打开/服用”意图，Host `ItemUseTask` 负责 strict wire、unknown-write 查询与四条共享药剂冷却的只读帧快照，Web 只显示采样结果而不以现实时间续算。
  持久 `RewardInbox` 保存不可变待领取批次；
  尚未进入 Loot 的缓存 authority 会在新批次追加后按 durable revision 重建，已经打开的 authority 保持 identity 稳定。
  `reward_inbox` 单领/批领在 v1 feature 内至多维护一个 durable `activeClaimRoot` 与一个 terminal tombstone；
  root intent、可重绑定 child descriptor 和 cursor 必须在首个 destination/source effect 前 strict flush，重启后由 exact discovery/query 恢复。
  Host/Web 不拥有终态，也不得从 grid/revision/remaining/freshness 推断未知写；
  terminal 消费确认仅幂等标记 discovery，不删除 tombstone。
  领取复用顶层 Loot renderer，但 `reward_inbox` 与地图/关卡 Loot authority 分离；

  Character → Loot 只能经 exact close reason 和 Host 在源实例完全释放后的 one-shot handoff，Web 不能自行开面板。
  Reward Inbox 领取完或主动关闭后也不复用旧 Character/return stack：严格终态/挂起证明先触发同一 AS2 nonce preflight，成功时 `PanelHost` 将 exact tracked Loot 原位替换为全新构筑 session、原 pause leas
  e 不释放，避免暴露 AS2；
  preflight、投递或 Host admission 失败才回落到 exact close + pause release，并在 `BindingSettled` 后从 idle 基线单次重试。
- 全屏显示层的 Web-only 边界：仓库/战备箱、装备/角色构筑、NPC 商店、合成和技能教师只允许正式 AS2 opener → `panel_request` → Host 白名单 → Web/领域服务；
  发送、准入或挂载失败必须可见且 fail-closed。
  Host 不再读取 `CF7_WEB_INVENTORY_WORKBENCH`，不再派发旧 `warehouse/openEquipUI`，AS2 也不 attach/跳帧回退旧 renderer。
  主 XFL 的 Include、递归时间轴放置与发布 SWF ImportAssets/linkage/PlaceObject 闭包不得再到达旧物品、改装、商店、仓库、教师或资源箱 UI；
  常驻快捷技能/药剂 HUD 的轻量图标与冷却投影仍属 Flash HUD 责任，不构成全屏 UI fallback。
  结构门见 `tools/audit-main-legacy-ui-reachability.js`，迁移护栏见 [as2-web-panel-migration.md](as2-web-panel-migration.md)。
- Team/Pet owner：`team` 与其嵌套 `pets` 共用 Host 当前 active `panelInstanceId`。
  所有 Pet 请求（含
  `equip_weapon` / `withdraw_weapon`）必须精确匹配 active Team owner；
  inactive、foreign、旧 replacement
  均在 Host 拒绝，owner 替换清退旧 pending，迟到响应不能跨实例采用。

- Exact close：Team 与 blackmarket 只发送携实例的 close intent，并等待 Host exact close acknowledgment；
  Bridge 投递成功不等于 Host 接受。
  Host 只 retire exact active name/instance，迟到 A 不得关闭 replacement B。
  旧 `panel:"pets"` close 信封 fail-closed；
  blackmarket 的 `dev + shadowOnly` 与匿名、无生产写语义不受影响。
- Settings ambiguity：非 preview 写的 timeout、DeliveryUnknown 或 malformed success 都建立 reconcile latch。
  latch 跨 close/rebind/pending cleanup 保留，只由锁存后发出的有效成功 Flash snapshot 清除，早期迟到 snapshot 不得解锁；
  期间写入 fail-closed，
  Web 不自动重放，也不把未知结果展示为确定未执行。
  cancel 半恢复继续保留首次基线并等待权威对账。
- Minigame：统一 `minigame_session` envelope。
  `blackmarket` 首版是 `dev + shadowOnly` 的全目录算法测试渠道：目录与影子余额只存在于 Web 开发会话，Host 只负责打开/关闭和脱敏日志，不拥有黑市经济。
  装备通过私有视觉 port 复用现役 `EquipmentInspector`：非颈部防具按 `fieldsByGender` 生成 fit/draw 字段，只渲染装备实际占用的局部肢体组件；
  武器解析完整单件或复合 dressup 商品图；
  两者再由 `MercPortraits` 有界队列生成透明快照。
  同组防具先协商双方共有的 authored 性别分支，无共同分支则整组封存；
  没有完整 dressup 的装备只允许影子态保 Alpha 锐化图标回退。

  统一 `item-surface` 管线按 Alpha/不透明背景分割 → 正交旋转 → 可选 RGB 保边锐化 → 精确 SDF → 自动骨架锚点 → 实际 Alpha 覆盖预算 → 休眠军用纳米机器人污泥生成；
  宏观 fBm 泥团、Worley 蜂群接缝、静态结节与冷金属微粒只改变材质，不改变遮挡预算。
  面板与主 SWF 共用 `1024×576` 逻辑画布，只允许 `PanelScale` 随宿主整体等比缩放，不按物理 viewport 重排。
  卡片与独立放大检视共享固定 `512×768` 覆泥母版；
  `inspection-focus` 只消费旋转后的 `objectBounds` 与污泥外扩半径，为共享 `WorkbenchInspectionViewport` 计算 fit/聚焦 zoom 和视线中心偏移，切侧、旋转与重开均重算。
  平移/缩放/90° 整体旋转不重跑污泥、不暴露真实标题且不改变购买选择。
  切组和生成失败期间只显示不含身份的封存层，原始解码图始终隐藏；
  当前可见六件优先交给独立 `OffscreenCanvas` worker，不支持时只允许单件主线程计算并保留 backend/置信度诊断。
  O1 诊断扩展是默认关闭、生命周期有界的只读旁路：精确环境值启用后，Web heartbeat、Host outstanding/socket tuple 与 AS2 `business/pause/scene/frame` tuple 只用于一次主动复现归因，不改变任何 owner、超时或业务状态。
  正式接入仍须新增 AS2 page draft/page object 权威与版本化 panel domain，不能从 minigame 注册或视觉 worker 推导为业务上线。
- WebView2 浏览器策略：`WebView2BrowserPolicy` 由 BootstrapPanel 与运行态 WebOverlayForm 在 `EnsureCoreWebView2Async` 后、首次导航前共同消费。

  生产默认关闭用户 zoom/pinch、browser accelerator、DevTools 与默认右键；
  只有显式、默认 false 的 `webView2DeveloperMode` / `CF7_WEBVIEW2_DEV_MODE` 恢复未被 Host 热键合同保留的 accelerator、DevTools 与默认右键，Host 的 DPI/PanelScale `ZoomFactor` 写入不受影响。
  `KeyboardHook` 与输入所有权按当前热键合同路由保留组合键；
  旧 `HotkeyGuard` 独立进程已退役，不以历史 hook 行为判定新输入路径。
  该诊断能力不从 Git dev repository、热重载或其他隐式模式推导。
- 性能诊断边界：运行态 Web overlay 可分别启用 `webOverlayDisableCssAnimations`、`webOverlayDisableVisualizers` 做 A/B；
  `webOverlayLowEffects` 是聚合保护开关，并额外降低 map panel 的全屏 scanline / radar / pulse、CSS filter/drop-shadow 与覆膜合成成本。
  `webView2DisableGpu` 同时作用于 BootstrapPanel 与运行态 WebOverlayForm，用于定位 WebView2 GPU 合成责任面，不作为默认运行方案。
  `nativeCursorOverlay=false` 只关闭 C# cursor layered window，恢复系统鼠标，用于隔离 cursor 迁移与 WebView2 overlay 满载。
  双显卡调度通过 `tools/set-launcher-gpu-preference.ps1` 管理 Windows 每应用高性能 GPU 偏好；
  运行态采样用 `tools/sample-launcher-gpu.ps1` 按 launcher / flash / bootstrap / web_overlay 分组读取 GPU engine；
  静态复杂度审计用 `tools/audit-web-overlay-complexity.js` 统计 overlay CSS / JS 中的合成与布局风险点。
  GPU 偏好只能影响系统调度意愿，不能保证无 MUX 笔记本的最终桌面合成绕过核显。

- WebView2 user-data 边界：BootstrapPanel 与运行态 WebOverlayForm 使用不同 user-data 目录，避免诊断参数改变 WebView2 browser process group 后互相破坏初始化。
  BootstrapPanel 在 reveal 后隐藏时请求 WebView2 suspend，避免启动页在游戏态继续占 GPU。

### 文档边界

- 本文只讲系统拓扑与链路分层
- 协议明细、构建细节、测试与治理规则分别由：
  - `launcher/README.md`
  - `agentsDoc/testing-guide.md`（测试选择矩阵）与 `agentsDoc/testing-details.md`（具体验证方法）
  - `agentsDoc/documentation-governance.md`
  - `docs/tech-stack-rationalization.md`

## 4. 当前架构结论

- 当前工程是一个必须接受 Flash 物理约束、同时由多条宿主与工具链围绕的本地多栈系统
- 入口文档应只陈述这一现实；
  技术栈演进判断统一下沉到 `docs/tech-stack-rationalization.md`

后续治理重点应放在：

- 文档 truth source 明确化
- 子栈边界收敛
- 验证矩阵标准化
- 入口页与深文档职责分离

<a id="输入守护与诊断补强2026-09-13"></a>
### 输入所有权与被动 Flash

正常 Guardian 入口在 `Program.cs` 创建 `SessionInputAuthority`，统一物理键账本、游戏准入、文本 lease、指针票据和撤销回执。
`KeyboardHook` 的物理输入观察汇入该权威；
`PanelHostController` 与 `WorldCompositor` 消费同一会话与代际边界。
`PassiveFlashInputMode` 现只允许 `Disabled`，表示禁用 Flash 原生活动输入通道，游戏键盘仍通过 I1 协议交给 AS2。

生产路径已移除 `HotkeyGuard` 独立进程与 `PanelFocusRestoreGate`，不再向 Flash HWND 主动 `SetFocus` 交接。
修改器和插嘴文本框结束编辑时仍有 `SetFocus(IntPtr.Zero)`，仅释放当前线程自身编辑焦点，再由权威回执请求游戏键盘，不向其他窗口转交焦点。
根目录 `hotkey_guard.exe` 是未消费的历史文件，文档退役不授权删除二进制或启动脚本。

`Guardian/UnifiedHost/UnifiedInputHost.cs` 保留独立合成/输入探针实现，不是当前正常入口的主窗口。
旧 `--unified-input-candidate` 选项已被 `SessionInputAuthority.ValidateArgs` 拒绝；
不能按早期候选说明恢复该分支。
现役主窗仍为 `GuardianForm`，源码职责与验证路由见 [Launcher](../launcher/README.md#source-map) 和 [Host 验证](testing-guide.md#host)。
