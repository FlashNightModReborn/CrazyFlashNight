# CF7:ME Guardian Launcher

**文档角色**：Guardian Launcher 子系统 source of truth。这里维护稳定架构、运行边界、入口、配置、协议注册表和验证路由；项目总览见 [README](../README.md)，任务路由见 [AGENTS](../AGENTS.md)。<br>
**最后核对代码基线**：commit `258aa97299e0741fcced51186806e01fe788cdc7`（2026-12-01；核对输入所有权、asLoader 三包与 V8 双引擎）；正式发布状态只读 manifest、consensus 与 runtime 文档，其他专项边界仍按对应合同。

## 当前真值与阅读顺序

选关双栏聚焦：废城沿用 Three r180；黑铁会总部E4已获用户整体认可，按选关页切换场景、隔离取景预设，共用简报/通关情报与出战区。总部失败回退二维，其余页面保持既有行为；实际游戏逐项复验范围见[选关施工范围](../docs/选关界面-webview迁移路线图.md#2026-09-20-黑铁会总部集成人类验收候选)。正式发布身份只读下列真源：

- [runtime release consensus](../config/build/runtime-release-consensus.json)：request、release tree、build identity、payload closure、签名共识与 promotion 时间。
- [runtime manifest](../runtime/cf7-runtime-manifest.tsv)：正式入口与 `runtime/` 的逐文件大小、SHA-256 和构建身份。
- [runtime build reproducibility](../docs/runtime-build-reproducibility.md)：[当前发布协议流程](../docs/runtime-build-reproducibility.md#release-protocol)、[证据状态术语](../docs/runtime-build-reproducibility.md#evidence-states)与历史发布记录；现役身份只读机器真源。
- [testing guide](../agentsDoc/testing-guide.md#select)：当前验证矩阵及专项 E2E 边界；C#/Web 字体改动另读 [字体 Gate E ADR](../docs/字体资产目录与语义角色解析-ADR-2026-08-20.md)、[字体目录](../fonts/README.md) 与 [fontctl](../tools/fontctl/README.md)。Web/Native 消费者、打包层和生产闭包已切换，维护者人工观感已接受；正式部署状态仍只读 runtime consensus 与标准入口证据。
新接手建议依次阅读：本文的“系统边界” → “运行架构” → “源码职责地图” → “构建、候选与发布” → “测试入口与证据边界”。改 AS2/Web Panel 再读 [AS2 → Web Panel 迁移护栏](../agentsDoc/as2-web-panel-migration.md)；改双栏工作台交互或样式再读 [Workbench UI System](../agentsDoc/workbench-ui-system.md)。

## 系统边界

Guardian Launcher 是 C# WinForms 长跑宿主，负责：

- 从 native bootstrap 进入受校验的 .NET Core 进程；
- WebView2 预检、Bootstrap UI、Flash Player SA 被动嵌入与统一输入所有权；
- HTTP、XMLSocket、V8、Host ↔ Web 与 Host ↔ AS2 通信；
- Native HUD、Web Overlay、Panel 生命周期和输入屏障；
- 启动期存档决议、诊断、原生音频和 Agent Runtime 的受信宿主边界。

它不负责：

- 替代 AS2 业务裁决；Web 只能展示 Host/AS2 授权的数据和意图；现场对白 v2 由 C# 本地换句，AS2 保留会话发号、完成/取消、暂停与剧情权威，`nativeDialogueAction` 的 finish 仍是待裁决的请求；v1 快照回退继续保留（见[对白 wire v2 契约](../docs/对白权威迁移-wire-v2协议与分期立项-2026-09-16.md)）；
- 用浏览器 harness 代签真实 WebView2 → Flash、物理输入或游戏内 E2E；
- 通过 `launcher/build.ps1` 直接部署正式 runtime；
- 把 Audio H2、截图或听感证据塞进通用 runtime promotion 门。

Launcher 验收状态固定为：

```text
compiled → candidate_built → candidate_executed → e2e_verified → promoted → standard_entry_verified
```

每一级只陈述已取得的证据，不从静态检查、mock browser、candidate 或通用 smoke 外推更高状态。

## 技术栈与版本真源

| 层 | 当前技术 | 版本或文件权威 |
|---|---|---|
| Host | C#、WinForms、`net10.0-windows`、x64 | [主 csproj](CRAZYFLASHER7MercenaryEmpire.csproj) |
| SDK | exact .NET SDK，禁止 feature-band 漂移 | [global.json](../global.json) |
| NuGet | WebView2、ClearScript、Vortice、SkiaSharp、Svg.Skia、Newtonsoft.Json | [Directory.Packages.props](Directory.Packages.props) |
| Web | HTML/CSS/JavaScript、WebView2、V8 模块 | [web](web/) |
| Native | C++ bootstrap、miniaudio side-car | [native](native/) |
| Tests | xUnit、Node browser/harness、专项 PowerShell/Python gate | [tests](tests/) 与 [testing guide](../agentsDoc/testing-guide.md#select) |

## 运行架构

### 入口与进程

```text
CRAZYFLASHER7MercenaryEmpire.exe        native bootstrap，用户唯一正式入口
└─ runtime/CRAZYFLASHER7MercenaryEmpire.Core.exe
   └─ GuardianForm + Flash SA + WebView2/V8 + Native HUD/Panel + Bus
```

Bootstrap 使用纯 Win32/CRT，在启动 Core 前验证正式 runtime manifest、必要文件和 .NET Desktop Runtime。它把绝对项目根以 `--project-root` 传给 Core，并把剩余参数继续转发。启动 Core 后保留 5 秒早退观察窗：Core 非零或未知退出时写启动失败摘要；Core 仍在运行时 bootstrap 才退出。长跑进程始终是 `runtime/CRAZYFLASHER7MercenaryEmpire.Core.exe`。

Core 创建的 Flash SA 与 `--embedded` 通讯终端通过 `OwnedChildProcessJob` 绑定宿主生命周期。正常关闭仍先完成原保存屏障和优雅清理；宿主被外部强制结束时，Windows 回收其私有 Job 中的子进程，避免只关窗口后留下后台游戏。已由用户独立启动的通讯终端不加入该 Job。绑定失败视为启动失败并清理本次创建的进程，不接管或按名称结束其他进程。Windows 的关闭句柄回收语义见 [Job Objects](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects)。

关键日志：

| 路径 | 用途 |
|---|---|
| `logs/bootstrap.log` | native preflight、manifest、runtime 检测和 Core 早期阶段 |
| `logs/startup-exit.jsonl` | 最近启动退出/失败原因码 |
| `logs/startup-failure-latest.txt` | 最近一次玩家可读失败摘要 |
| `logs/dumps/` | Core native dump 与 createdump 日志 |
| `logs/perf-latest.jsonl` | 托管入口后的启动性能时间线 |
| `logs/launcher.log` | Host、Bus、Flash、Panel、Audio 与运行期诊断 |
### 启动时序

```text
bootstrap preflight
  → Core runtime 自校验、字体 catalog / XML-hash projection 校验与 face-major 的 custom/cache/permanent 来源解析
  → WebView2 fail-closed 预检 → GuardianForm / BootstrapPanel
  → Steam、Flash trust、Audio、Bus、Task registry
  → save list / ready / prewarm
  → Flash title receipt → Bootstrap Web 启动前门 → bootstrap_reveal_ready 资源栅栏 → 当前 attempt 的 s:1|ga:<attemptId> 场景回执
  → reveal → runtime panels and HUD
```

`publish_done.marker`、进程存在或页面加载完成都不能单独代表成功。真实启动结论必须绑定新鲜日志、实际进程路径和对应 runtime identity。
### 窗口与输入所有权

`GuardianForm` 是正常入口主窗；`WorldCompositor` 呈现被动 Flash 与原生合成内容，`PanelHostController` 协调 snapshot、输入屏障、HUD suspend/resume 和 WebView2 几何。
`Program.cs` 创建 `SessionInputAuthority`，统一物理输入账本、游戏键盘准入、文本 lease、指针票据及撤销回执。
`PassiveFlashInputMode` 仅允许 `Disabled`：Flash 原生活动输入被禁用，游戏键盘经 I1 进入 AS2，并非关闭统一输入功能。

`HotkeyGuard` 独立进程和 `PanelFocusRestoreGate` 已从 C# 生产实现退役，不再向 Flash HWND 主动 `SetFocus`。
修改器与插嘴文本框退出编辑仍可 `SetFocus(IntPtr.Zero)` 清除自身线程焦点，再凭输入权威回执请求游戏键盘；这两处不是向游戏抢焦点。
根目录历史 `hotkey_guard.exe` 不被现役源码消费，保留文件不表示仍有守护进程。
右上 × 的保存状态与退出业务保持现役合同，见 [R1 收尾记录](../docs/R1存盘API迁移收尾-2026-09-05.md)。

正式 Panel 由 LauncherCommandRouter 与领域 handler 授权；AS2 裁决游戏状态及存档写入，Web DOM 不授予业务能力。身份、版本及迟到回包规则见 [迁移护栏](../agentsDoc/as2-web-panel-migration.md)；NPC 菜单沿用 NativeHud 风格、注释以旧 Web 为视觉和交互权威的工作区增量及人验边界见 [专项 ADR](../docs/NPC菜单与原生注释迁移-ADR-2026-09-12.md)。
### 通信面

| 通道 | 用途 | 约束 |
|---|---|---|
| WebView2 message | Bootstrap、Overlay、Panel 控制与展示 | Host 校验命令和 payload；Web 不拥有业务写权限。Character Build `item_use` 只转发严格闭集，AS2 独占物资裁决与四条药剂帧冷却；Web 的格内冷却阴影仅采样 `cooldownSnapshot`，不按现实时间续算，也不新增独立排版行。Reward Inbox 结束先经 AS2 nonce preflight，再由 PanelHost 原位换成全新构筑会话并继承 pause lease，失败才 exact close/unpause 后从 idle 重试 |
| XMLSocket | Flash ↔ Host 任务消息 | 连接、握手、业务回包分别判定；军阀 `warlord_stage_start` 使用 exact binding，Host 只在 tracked close 后回送 AS2，不放宽 `panel_request`。outer `not_started` 是吸收性父启动失败，整局恢复面已移除；父退出只用 outer cancellation 退休 Host owner |
| `native_guidance` / `nativeGuidanceAction` | AS2 引导快照 / exact close 意图 | 5 种原版白色场景图示；2 类告示板自动打开对应 Web 帮助，使用 tracked exact instance；scene、request、revision 与图片 page epoch 隔离，AS2 保留触发与清理，不开放 Web 调用；见 [U8 基座](../docs/U8引导迁移与共享教程基座-2026-09-30.md) |
| HTTP | 兼容查询、资源与受限控制面 | legacy automation 不是 Agent Runtime 的信任边界 |
| V8 | 搓招 `GameInput` DFA；独立 Tooltip 内容引擎 | GameInput 保留原 engine/锁；Tooltip 使用独立常驻 worker/engine，不进入输入逐帧锁。模块源与加载闭包必须可复验；V8 不持有伤害数字状态 |
| named pipe / MCP | CF7 Agent Runtime | 观察 grant 与 write lease 分离，绑定 peer/session/frame/generation |

Tooltip 内容与 ABI 权威见 [Tooltip 内容引擎](tooltip-engine/README.md)；消费者和专项证据见 [Issue #262 交付报告](../docs/reports/issue-262-tooltip-migration.md)，独立宿主复现见 [TooltipService.Host](tests/TooltipService.Host/README.md)。Windows/CS6 与真实玩家入口状态按专项证据记录。

### Loot feed 与纸娃娃烘焙协议

- AS2 所有权变化由 `PlayerAssetTransaction` 在领域最外层提交后生成 detached receipt，再经 XMLSocket fire-and-forget `loot` v1 发送 `{v,direction,kind,itemKey,name,count,source,operationId,icon?,tier?,mergeScope?,reason?}`。完全缺 `v` 的旧格式只为现役 kill/gain 兼容；v1 错型、缺必填、未知 source 或非 safe 正整数均 fail-closed。
- `LootFeedTask` 只把已提交事实投影到 NativeHud `LootFeedWidget`；资产写入/回滚仍由 AS2 领域权威负责，消费者失败不能反向破坏资产。地图 `loot_response` 是另一业务域，常驻 feed 无 Web fallback。范围、source 表、所有权排除项与存档终点见[玩家物资事务与双向播报 ADR](../docs/玩家物资事务与双向播报-ADR-2026-08-22.md)。
- `LootFeedModel` 统一五槽池与可恢复队列；视觉键为 `direction/kind/itemKey/tier/派生调度策略/eliteLevel`，且展示名/图标须一致。`operationId/reason/mergeScope/raw source` 只留在 Host 幂等与审计层；跨 raw source 仅在策略完全相同且都非 `unknown` 时合并。`reload` 为 immediate exact-aggregate；Host 按 operation/effect 去重并拒绝冲突重放。
- 绘制采用 5 个 26px 锚点切角金属卡、20px 图标与 12px 名称，宽度在 96–220px 内按 8px 微量化。gain 沿用 `×N` 且一件省略数量；资产 loss 使用珊瑚红 `−N`，一件也明确显示 `−1`。击杀带「击杀」标签，精英使用琥珀分段轨，Boss 使用金色双轨；我方倒地带青色「我方」标签、加深蓝底与青色轮廓、头像上的琥珀警告三角及独立「倒地」状态列，状态不画成资产 `−1`。标签与状态固定留位，长姓名省略。任务、开箱与普通物资不借用 Boss 视觉。
  入场只做 4px/180ms SmoothStep 垂直归位；计数按 125ms 提交，用 180ms/1–2px SmoothStep 交叉淡化并仅在数字区增加有界色洗/底沿，击杀按本批增量增强但不缩放整卡、不发粒子；退场 280ms。
  动态图标在卡片可见期间按 PNG/WebP 时间轴循环，独立单调时钟不受 UI delta 上限影响；同卡合并续播，抢占回 pending、panel/owner 隐藏及低动效期间冻结相位，恢复同卡续播，首次可见的新卡从零开始。低动效、静态策略和预算降级使用声明的 poster。
  静态持有不申请内容重绘；仅实际图像变化参与视觉签名，32ms 请求门与 NativeHud 33ms 稳态合成门保持；socket burst 维持单 UI drain / 单批决策，bounds 只随卡片/等待行或方向感知的计数位数桶变化（gain `1→2`、loss `9→10` 才跨桶）。
- 卡片顶边上报 `HudZoneLayout`，其上方为 fallback 消息行（原左上 toast）；视觉与分区见 [上层 HUD 风格锚定 ADR](../docs/上层HUD风格锚定与分区仲裁-ADR-2026-11-05.md)。
- `LootIconCatalog` 从 `launcher/web/icons/manifest.json`、敌人头像 manifest 与 `launcher/data/doll-portraits` 解析图标。64px `Bitmap` 只由有界 LRU 持有；Loot 内容签名只读不含位图的时间轴/资源键，绘制在 Catalog 锁内取得当前帧并立即使用，暖态不重开 WebP、不建 decoder 或整组数组。动画整组超过预算或损坏时记住失败并使用声明的 poster/占位；重复 PNG 与缺帧替代保留时间槽。旧帧集 API 兼容其他消费者，不得跨 LRU 淘汰保存位图引用；共享服务所有权迁移另行处理。
- 主角/佣兵击杀缺少预烘焙头像时，Host 发 WebView2 message `{type:"dollBake",key,requestId,tuple}`。Web 只负责渲染，并经 allowlisted task `doll_bake_result` 回传 `{key,requestId,pngBase64|error}`；`requestId` 必须与当前 key 的唯一在飞项 exact 匹配。缺失、foreign、duplicate、timeout 后迟到或无在飞项的回包一律拒绝，且不得清除更新请求。
- `DollBakeTask` 只接受可完整解码的 exact 256×256 PNG。Web 离屏渲染显式固定 `pixelRatio:1` 并关闭一次性快照的动画循环，使传输尺寸不受宿主 125%、150%、175% DPI 放大。校验通过后才原子写入 `launcher/data/doll-portraits/<hex>.png`；拒绝尺寸/内容时记录 key、requestId 与原因。
  调度器首次复用历史缓存时执行同一完整校验，旧尺寸或损坏文件不再短路请求而会触发重烘焙；目录读取端也拒绝非 256×256 文件。匹配请求的失败终态只释放该请求以允许重试；成功终态再触发 `PortraitReady`，让仍存活的占位卡重探图标。Web 不拥有任意文件名、缓存路径或跨 key 写权限。对白立绘复用该链：Host 发 `dialoguePortraitBake`，只收 `dialogue_portrait_result` 的 768 PNG；静态为 2x supersampled 无损 WebP，图像结果不构成剧情指令。
### 原生音频平台 v2

原生音频 bridge、格式能力和可观测性以 [Audio Platform v2 ADR](../docs/原生音频平台-v2-格式能力桥接契约与可观测性-ADR-2026-08-09.md)为准。通用 runtime promotion 只证明供应链与部署完整性；Audio H2 仍是独立产品验收，不从通用 promotion 或其他 Panel smoke 外推；状态术语见 [runtime 证据状态](../docs/runtime-build-reproducibility.md#evidence-states)。
前门 BGM 仅走 Native Audio v2，固定循环 `sounds/PTXOA馆长/主菜单.mp3`、gain `0.4`，不读槽位音量偏好。lease 只在 `Ready` 且 source 为空时获取，不重播自身也不抢异源。无 OP 的读档/建角/提交后加载保持到 actual reveal；OP 与 legacy 在 admission 让出。`SceneReady` 不交接音频，reveal 前 reset/error 可恢复；actual reveal 以 requestId-CAS 让出并由 AS2 接权，已 supersede 时不 stop，recovery 不复活已 revoke intent。
### 启动前门、存档库与建角

启动器与游戏内面板共用固定 1024×576 画布，窗口、全屏与异形屏均居中等比缩放。首页、设置、存档、建角和片头均使用同一比例。

欢迎页在人物立绘对侧显示入口。人物朝向由 `web/assets/bg/portraits.json` 指定，阵营名称与引言由 `web/modules/factions.js` 提供。PM19 启动后通过 `window.PM19Decor` 提供本次的轨道中心和可复算的签名，中央载入提示沿用现有 attempt 与 reveal 回执。顶栏与信道同步显示中文启动状态，悬停顶栏状态可查看宿主附带的细节。点击读数条可展开和收起信道。顶栏设置集中提供字号、片头和字体扩展，关于与帮助的正文独立滚动；诊断日志从“关于与帮助”或启动失败提示进入，不占顶栏。
首页启动卡把存档铭牌与主按钮合为一块，无存档时只保留“新建角色”主动作与存档库入口；读数条按字号让位，优先保留最新信道事件。进入前门期间原生 HUD 刘海收起。加载时展示刚选择的角色与存档名，阶段跟随 Host 状态更新，等待较久时可以打开诊断日志。PM19 事件流在加载期间保留，返回欢迎页后由读数条承接。

存档库可搜索、按最近游玩等条件排序，在选中项直接继续游戏或打开编辑。列表与详情复用佣兵装备胸像，用装备栏内已穿戴的头部、上衣和武器等装扮区分角色。可选择“大图浏览”，旧 Host 只提供衣裤鞋时按可用字段展示，缺少外观资料时显示名字首字。等级取自目录已有的角色进度，物理槽位与副本大小可在技术信息中查看。提交编辑后可以撤销最近一次成功保存，关闭并重启启动器仍有效。正常游戏写档或删除会使旧撤销失效。受损存档在前门打开原文、导出或导入修复。

列表优先取一件武器和一件防具，详情展示全部已穿戴装备。悬停或用键盘聚焦详情图标可读物品注释，点击可固定。注释显示物品目录中的基础属性与说明。装备资料在源码工作区按当前物品表即时提供，发行包在打包时写出快照；可用 `node tools/build-bootstrap-equipment-reference.js --check` 校验。首页与存档库复用同一组 19 根指纹柱，槽位决定幻方行列、起始位置和读取方向，改名、换装和排序均保留原图形。

玩家确认删除后，启动器清理本槽的 JSON、当前游戏的 Flash SOL 及名称映射。内部删除标记继续阻止旧数据回流。干净的删除记录不再出现在存档库，只有物理副本待清理或建角中断时才出现“待处理”。查看旧标记不触发删除。搭配旧版启动器时显示“移出列表”，确认前说明 Flash 副本需由新版清理。

建角的身份登记、外观配置、选择难度可直接切换。人物铭牌同步角色名。上装、下装、鞋与可搜索的发型同屏呈现，悬停只试穿，点击才选定。金属底座在纸娃娃后层，以当前鞋底坐标固定身高缩放的落点。随机外观按当前性别选取衣装、发型和身高。选择难度展开完整规则，确认区显示姓名、难度与所选衣装，推荐标识与难度正文分行。最终提交仍校验姓名和选择。界面回归入口为 `node tools/run-bootstrap-harness.js`、`node tools/run-bootstrap-character-create-harness.js`。存档编辑跨重启、后续写入冲突和目录兼容由 `ArchiveTaskOrderingTests` 覆盖。

### Agent Runtime

Agent Runtime 的 wire、受信 runner、credential bootstrap、30 秒预算和 structured-first/visual-fallback 边界见 [Contracts README](src/AgentRuntime/Contracts/README.md)与[一期范围冻结 ADR](../docs/CF7-Agent-Runtime与Wings-Network一期-范围冻结-ADR-2026-07-30.md)。历史 F7/F8 发布证据留在 ADR 和 `docs/evidence/`，不回流到本文件。

<a id="source-map"></a>
## 源码职责地图
**最后核对代码基线**：commit `258aa97299e0741fcced51186806e01fe788cdc7`（2026-12-01；复核 InputOwnership、UnifiedHost 探针与 Tooltip 双引擎职责）；其他子系统保留原有核对范围。

本节是职责地图，不是手写文件 inventory。C# 主项目采用 SDK 默认递归 `**/*.cs`，实际排除项以 [主 csproj 的 `DefaultItemExcludes`](CRAZYFLASHER7MercenaryEmpire.csproj)为准；测试项目同样使用 SDK 隐式项。

<!-- launcher-source-map:start -->
| 路径 | 职责 |
|---|---|
| [CRAZYFLASHER7MercenaryEmpire.csproj](CRAZYFLASHER7MercenaryEmpire.csproj) | Host 编译边界、依赖、嵌入资源和确定性构建设置 |
| [src/Program.cs](src/Program.cs) | Core 入口、运行模式、依赖装配和启动顺序 |
| [src/FixedWebViewRuntime.cs](src/FixedWebViewRuntime.cs) | 随包固定 WebView2 引擎的完整性校验、缓存准备和所有生产宿主的显式版本/路径校验；见 [固定引擎与输入失败回收](../docs/fixed-webview2-runtime.md) |
| [src/Guardian](src/Guardian/) | 主窗、WebView2、HUD、Panel、`InputOwnership/SessionInputAuthority` 与 `WorldCompositor`；对白见 [Hud/Dialogue](src/Guardian/Hud/Dialogue/)，图像见 [Dialogue](src/Guardian/Dialogue/) |
| [src/Fonts](src/Fonts/) | XML-hash runtime 投影、face-major 来源解析、已验证字节快照缓存、Native role 创建与 WebView2 exact-set/ETag 资源处理 |
| [src/Tasks](src/Tasks/) | Flash/Host 任务与领域消息；[NativeDialogueTask](src/Tasks/NativeDialogueTask.cs) 校验对白快照与输入归属；竞技场标定仍按 session ID 反查 canonical roster |
| [src/Tooltips](src/Tooltips/) | Tooltip 异步调度、源码工作区即时编译/包快照校验、独立 Logic V8 及现役响应边界增强；AS2 保留真实实例与事务权威 |
| [tooltip-engine](tooltip-engine/) | 同步、确定性的 TypeScript 注释内容引擎与共享目录编译器；输出共享 TooltipDocument v1 |
| [src/Bus](src/Bus/) | HTTP、XMLSocket、V8 和消息总线 |
| [src/Save](src/Save/) | 启动期存档决议、备份、repair 与用户存档操作 |
| [src/Audio](src/Audio/) | Audio Platform v2 managed bridge、协调与专项诊断 |
| [src/AgentRuntime](src/AgentRuntime/) | named pipe、MCP/JSON adapters、观察与写 lease |
| [src/AgentHarness](src/AgentHarness/) | 面向 `cf7_agent_*` 槽位与后台锁屏 E2E 验证的 `--agent-harness` 宿主管线 |
| [src/ArenaWorker](src/ArenaWorker/) | 显式斗兽 Worker 候选入口、独立进程/目录租约、固定专用槽与逐次执行身份；见 [P0–P1 合同](../docs/Arena-Worker-P0-P1-施工与验证-2026-10-11.md) |
| [src/Config](src/Config/) | `config.toml` 与用户偏好解析 |
| [web](web/) | Bootstrap、Overlay、Panel、minigame、样式和静态资源 |
| [native](native/) | bootstrap 和原生 side-car 源码 |
| [tests](tests/) | Launcher xUnit 工程、fixtures 和 exact-SDK runner |
| [perf](perf/) | Web Overlay 性能 harness 与审计说明 |
| [data](data/) | Launcher 运行时 schema、字体与数据资源 |
| [docs](docs/) | Launcher 内部 owner/生命周期专题文档 |
<!-- launcher-source-map:end -->

新增一级职责目录、移动入口或改变 SDK include/exclude 规则时，必须同步本节和文档治理检查。

世界光照由 `src/Guardian/WorldCompositor/`、`src/Tasks/WorldLightingTask.cs` 和 `native/world-compositor/` 接管，配套构建默认启用；AS2 视觉状态约 2 Hz 投影，玩法权威不迁移。`RenderSchedule` / `PerfDecisionEngine.Render` 统一调度实际 Flash 视口、quality 与 softU，x64 输入桥处理缩放后的鼠标事件。
启动命令、预设、配置与人验边界见 [世界光照捕获合成](perf/flash-compositor/README.md)；原生模块由正式 producer 独立构建，部署事实以 runtime manifest/consensus 为准。

[src/Guardian/UnifiedHost](src/Guardian/UnifiedHost/) 保留 `UnifiedInputHost` 独立 backend assembly probe，供 C1 fixture 复用 `CompositionSceneHost`、Raw Input 与 handoff 组件。
正常 Core 入口没有 `--unified-input-candidate c1` 分支，输入参数校验会拒绝旧候选开关；现役仍由 `GuardianForm` 装配 `SessionInputAuthority` 与 `WorldCompositor`。
[早期 B1 检查点](../docs/reports/统一输入-B1共享底座与冷装配检查点-2026-09-24.md)只作为历史证据，不能覆盖当前启动路径。

帮助面板由 `CompositionHelpSurface` 与 `PanelHostController.CompositionHelp.cs` 复用暂停、实例及几何合同；世界输入消费同一会话权威。
根目录 `本地开发启动.cmd` 仍为开发入口；历史帮助试点证据见 [专项记录](../docs/reports/统一输入-真实游戏帮助面板试点-2026-09-24.md)。

U12 游戏内过场由 `SceneTransitionController` 复用独立合成表面。返回时使用原完整 Loot Panel/View、双栏和生产样式；遮罩确认显示后，原 Loot 权威会话即可接通，奖励/整理操作与基地加载并行。
基地捕获完成只更新同一页面的就绪能力，保留同一个 DOM、Core、HWND、密度、搜索及滚动状态；AS2 先结束过场时间轴，Host 再取得普通面板暂停。提前关闭由原 exact 业务关闭裁决，加载页继续遮盖；失败重试保留同一奖励会话及未知写锁。
同一不可变报告的接通/关闭意图可跨加载/提示的显示 revision 前进；request/generation、单次准入与未知锁仍受校验。世界呈现、失败导航和 Loot 业务 revision 保持各自 exact 权威，不能据此重复写奖励。
固定页面仅向既有 Loot/库存域开放 exact 当前实例入口，不进入通用 Web 任务路由。AS2 保留导航、奖励暂存与保存权威。按 commit `c724305c374de423bce06bd39de0b27e09638f4c` 加 2026-10-02 工作区核对，协议、自动门和人验见 [U12 专项](../docs/U12过场Web迁移与人力验收-2026-10-01.md)。

未提交的 Arena Worker 候选通过进程入口固定 `SceneTransitionPresentationPolicy`：仅无报告的 v1 普通过场可在 Host Ready、连接有效、窗口可见且未最小化时于后台呈现。仍须取得真实 Web 绘制回执并满足原生场景围栏；不激活窗口、不交还焦点，也不得越过其他可见应用窗口提层。无玩家标定场景使用绑定执行身份、世界普通对象身份和过场代际的专用 ready / released 通知；完成真实揭幕后才生成首局单位和启动计时，不发布普通 `SceneReady` / `SceneTransitionReleased`。普通 Guardian、帮助、书架与奖励过场保留既有前台资格。

静态场景可能停止产生新的捕获帧。明确的新鲜帧揭幕请求排入一次 Flash 主动重绘；同一请求场景的调色提交再排入一次重绘，无请求的启动调色不触发。当前输入桥确认重绘后，仍须等待时间戳越过对应围栏的真实捕获，才允许揭幕。重绘回执不单独授予呈现资格；新请求、场景替换、输入桥替换和源重置使旧回执失效，失败沿既有呈现故障路径处理，不靠单位动画或反复重试推动空场启动。

Worker 默认固定 180p／LOW、最低表现预算与 320×180 输出，关闭 HUD、伤害数字和 Web 装饰性表现；仍保留真实场景围栏和 30 帧玩法时钟，普通性能配置不变。请求值与实际应用值分别记录。实现与候选实测边界见 [Worker P0–P1 合同](../docs/Arena-Worker-P0-P1-施工与验证-2026-10-11.md)。

以 `38f24d4bc9d6d7a63941425639409cd4a3643df2` 加本轮未提交增量核对：隔离候选的 Worker launch v2 可在真实帧边界安装 D1/D2 消费者策略，保留装备/场景灯、实际捕获与揭幕；普通 Guardian 和 v1 Worker 保持原策略。F5 Q1-R 是独立的连接内格式协商。协议、源头停产、回退和验证入口见[流式成本与 Worker D1/D2](../docs/stream-cost-worker-d1-d2-2026-10-11.md)。

实际栅格受 DPI 和有效客户区影响，不能把 180 上限写成实际源高度。本轮机器资格绑定连续亮屏状态与真实新帧 / 揭幕链；未把临时亮屏请求加入产品默认行为。最低表现候选已完成单 Worker、双 Worker、单侧故障与普通入口回归，短期完整吞吐比 1.4343；不代签 TDP、长时热稳态或人类输入体验。

## 构建、候选与发布

**最后核对代码基线**：commit `258aa97299e0741fcced51186806e01fe788cdc7`（2026-12-01；复核 asLoader 三包入口与 Tooltip bundle/catalog 分工）；其他发布边界仍按下述 canonical 契约。
### 日常开发

推荐使用仓库级开发入口：
```powershell
chcp.com 65001 | Out-Null
powershell -File automation/dev.ps1
```

也可运行根目录 `本地开发启动.cmd`。这些入口选择或生成隔离 candidate，不修改正式 `runtime/`。

开发入口默认把固定 WebView2 缓存放到 `%LOCALAPPDATA%\CF7BuildCache\w2`，避免 Steam 等深层工程目录超过解压后的 240 UTF-16 路径预算。`automation/dev.ps1` 和 `launcher/build.ps1` 均可传 `-WebView2CacheDirectory <短本机目录>`，参数一路转交 canonical producer，原路径、reparse 与交叠检查仍生效。独立工作树需要完整游戏预览时，工程根目录须命名为 `resources`。

直接调用兼容编排器：

```powershell
chcp.com 65001 | Out-Null
powershell -File launcher/build.ps1 -BuilderId local-dev
```

`launcher/build.ps1` 只执行 prepare → pure producer → policy，最高到 `candidate_built`。它不具备 promotion 权限，也不能把 candidate 复制到正式 runtime。

原生源码装配按字节把 CRLF / CR 规范化为 LF，保留 BOM 和其他原始字节；实现使用编译循环，避免大文件逐字节解释执行。修改此路径运行 `launcher/tests/runtime-canonical-lf.tests.ps1`，先核对旧算法等价性，再建新 identity 的完整候选，不复写旧候选。

### 离线开发入口与身份绑定候选

`automation/dev.ps1` 把 exact candidate 交给 `automation/start.ps1 -CandidateRoot <absolute-path>`。候选入口必须位于本仓受控 candidate 根、不是 reparse point，并由候选自身 bootstrap 使用 `--verify-runtime-only` 验证 manifest、Core、build identity 和 payload closure。

正式入口使用根 bootstrap 的 `--verify-only` 验证已部署闭包。普通运行日志可以报告 `formal_runtime` 或 `isolated_candidate`，但 trusted unattended stdout 只承载协议；其身份由 verifier、exact process path、peer credential 和 Host 绑定共同证明。

### 正式发布

正式发布必须遵守 [runtime build reproducibility](../docs/runtime-build-reproducibility.md#release-protocol)：冻结 immutable request，由注册本地 X509 worker 与另一真实 faultDomain 对同一 identity/closure 生成证明，经 production policy 与 strict v2 verifier 后，才允许 `tools/promote-runtime-bundle.ps1` 原子写入正式闭包。

正式产物的文件数、大小与 SHA-256 只读 [runtime manifest](../runtime/cf7-runtime-manifest.tsv)；当前共识只读 [runtime release consensus](../config/build/runtime-release-consensus.json)。普通 docs/Web/AS2 修改不因此自动触发 runtime promotion。

asLoader 的 Flash 产物为 `scripts/asLoader.swf`、`scripts/asLoaderShared.swf`、`scripts/asLoaderLogic.swf`。引导、跨图续跑与转场逻辑变更统一经 `scripts/publish-asloader-modules.ps1` 同步三包；模块目标和类归属见 [清单](../tools/asloader-modules.json)，不以单包重编代替模块发布。

## 测试入口与证据边界
**最后核对代码基线**：commit `3a2f434ceea4c0a07bad3a915bd314921f0f6863`（2026-11-15；本轮复核 Tooltip Linux Host、Node 与响应 schema 回归入口）。

### Launcher xUnit

```powershell
chcp.com 65001 | Out-Null
powershell -File launcher/tests/run_tests.ps1
```

Runner 验证 exact SDK resolver 与串行 xUnit 策略，再从仓库根执行 Release `dotnet test`；SDK 锁定见 [global.json](../global.json)。真实头像 WebView2 夹具只在 `CF7_TEST_PORTRAIT_WEBVIEW=1` 时运行，证据和边界见[头像工具说明](../tools/portrait-pilot/README.md)。
分区判据与 runner 边界另见 [testing guide #host](../agentsDoc/testing-guide.md#host) 与 [details #host](../agentsDoc/testing-details.md#host)。
### 测试覆盖

以下只描述静态测试分区，不保存会随代码增长而失效的 passed/total 数字。`bin/`、`obj/` 和 `dotnet test --logger` 默认的 `TestResults/` 是生成目录，不计入测试源码分类；治理检查仍拒绝在 `TestResults/` 放入测试源码。专项证据优先通过 `--results-directory` 输出到仓库外或 `tmp/`。

<!-- launcher-test-taxonomy:start -->
| 分区 | 主要范围 |
|---|---|
| `<root>` | 基础设施与跨域冒烟 |
| `AgentRuntime/` | pipe、adapter、credential、lease、runner 与生命周期 |
| `Audio/` | managed bridge、qualification 合同与恢复语义 |
| `Bus/` | Router、HTTP、XMLSocket 与消息边界 |
| `Config/` | 配置解析、默认值、环境覆盖和用户偏好 |
| `Contracts/` | 跨层 schema 与固定 envelope |
| `Diagnostic/` | runtime verifier、诊断与报告合同 |
| `Fixtures/` | 测试数据与共享 fixture |
| `Fonts/` | 字体投影、来源优先级、完整性、fallback 与重启边界 |
| `Guardian/` | 窗口、HUD、Panel、焦点、DPI、地图和输入 |
| `Infrastructure/` | 进程、文件、时间和平台设施 |
| `RagTerminal/` | 通讯终端 exe 发现/拉起/健康轮询与存档绑定 |
| `Save/` | Protocol 2、SOL 定位、备份与 repair |
| `Tasks/` | Flash/Host 领域任务及解析边界 |
| `TooltipService.Host/` | Linux 可运行的生产 TooltipService / ClearScript、Fake Flash 协议与异步生命周期测试 |
| `UnitLife.Portable/` | 使用普通 .NET 运行焦点与世界生命条状态轨迹，测试源码与 Guardian 分区共用 |
<!-- launcher-test-taxonomy:end -->

### Web、Panel 与专项验证

Web/Node 与真实 Edge harness 按 [testing guide #web](../agentsDoc/testing-guide.md#web) 与 [details #web](../agentsDoc/testing-details.md#web)；AS2 runner 与 Flash CS6 publish-only smoke 按 [#as2](../agentsDoc/testing-guide.md#as2) 与 [details #flash-core](../agentsDoc/testing-details.md#flash-core)。
candidate 与正式入口旅程按 [#runtime](../agentsDoc/testing-guide.md#runtime) 与 [发布协议](../docs/runtime-build-reproducibility.md#release-protocol) 选择。模块 README 可以给出本领域命令，但不能把 mock/browser harness 写成真实游戏 E2E。

最小证据分层：

| 证据 | 能证明 | 不能代替 |
|---|---|---|
| 静态检查、Node/xUnit | 源码合同和回归 | WebView2 → Flash、物理输入、视觉验收 |
| browser harness | 真实浏览器 DOM/交互 | Launcher Host、Flash、正式 runtime |
| candidate build/run | 隔离闭包可构建/执行 | promotion、标准入口 |
| feature E2E | 对应冻结身份的业务旅程 | 未执行的其他领域 |
| standard entry | 正式部署入口下的明确旅程 | 全产品或跨设备泛化 |

测试结果若需长期保存，应进入专题 ADR/`docs/evidence/`，并绑定 source、process path、identity、closure 和未覆盖边界；不要回填本节的动态计数。

## 运行时配置

地图 v2 定义、原任务端点、素材和有限 AS2 事实由同一 C# 地图域投影给 Web／NativeHud／作者预览；旧 sidecar 已退役。启动先恢复未完成作者批次或拒绝不一致内容。第二阶段尚未发布，须独立候选验收，不混用旧正式 Core；详见[地图内容工作台](../tools/map-workbench/README.md)。
`config.toml` 是机器级启动配置，`launcher_user_prefs.json` 是用户偏好。解析权威为 [AppConfig.cs](src/Config/AppConfig.cs)，shipped value 见 [config.toml](../config.toml)。

下表完整登记 `AppConfig` 当前识别的 key。`代码默认 / shipped` 不一致时必须同时写清，避免把缺 key 行为误当随仓配置。

<!-- launcher-config-registry:start -->
| key | 代码默认 / shipped | 环境覆盖 | 角色 |
|---|---|---|---|
| `flashPlayerPath` | `Adobe Flash Player 20.exe` / 同 | — | Flash SA 路径 |
| `swfPath` | `CRAZYFLASHER7MercenaryEmpire.swf` / 同 | — | 主 SWF 路径 |
| `webOverlayLowEffects` | `false` / `false` | `CF7_WEB_LOW_EFFECTS` | 聚合低特效诊断 |
| `webOverlayDisableCssAnimations` | `false` / `false` | `CF7_WEB_DISABLE_CSS_ANIMATIONS` | 关闭 CSS 动画 |
| `webOverlayDisableVisualizers` | `false` / `false` | `CF7_WEB_DISABLE_VISUALIZERS` | 关闭可视化器 |
| `webOverlayFrameRateLimit` | `60` / `60` | `CF7_WEB_FRAME_RATE_LIMIT` | Web 刷新率上限，`0` 为不限 |
| `webView2DisableGpu` | `false` / `false` | `CF7_WEBVIEW2_DISABLE_GPU` | GPU A/B 诊断 |
| `webView2AdditionalArgs` | 空 / 空 | `CF7_WEBVIEW2_ARGS` | 附加 Chromium 参数 |
| `webView2DeveloperMode` | `false` / `false` | `CF7_WEBVIEW2_DEV_MODE` | DevTools、accelerator 与右键开发模式 |
| `nativeCursorOverlay` | `true` / `true` | `CF7_NATIVE_CURSOR_OVERLAY` | 原生 cursor 总 gate |
| `gpuPreference` | `off` / `off` | `CF7_GPU_PREFERENCE` | `off/auto/on` 每应用 GPU 偏好 |
| `devGpuProbeHotkey` | `false` / `false` | `CF7_DEV_GPU_PROBE` | Ctrl+G 合成诊断，玩家版保持关闭 |
| `preparationNavigationV1` | `true` / `true` | — | 整备导航 presentation；显式 false 或非法值回退旧 presentation |
| `useDesktopCursorOverlay` | `true` / 缺省 | `CF7_DESKTOP_CURSOR` | desktop ULW cursor；false 使用旧 anchor-bound 路径 |
| `webOverlayPanelTakeForeground` | `true` / 缺省 | `CF7_PANEL_TAKE_FG` | Panel 前台与 WebView 焦点接管 |
| `diagFocusTrace` | `false` / `false` | `CF7_FOCUS_TRACE` | 普通启动持续记录，3×8 MiB 滚动保留，正常退出自动打包 ZIP；采集、v2 AS2 观察与发布状态见[焦点管理 §9.12](../docs/焦点管理-诊断与卡顿排查-2026-05-24.md#912-2026-09-07配置化持续录制与固定容量保留) |
| `diagLayerAudit` | `false` / `false` | `CF7_DIAG_LAYER_AUDIT` | 顶层 HWND 结构快照 |
| `diagUlwMonitor` | `false` / `false` | `CF7_DIAG_ULW_MONITOR` | ULW commit 频率与延迟 |
| `diagEtwDwm` | `false` / `false` | `CF7_DIAG_ETW_DWM` | DWM ETW 计数，需要管理员 |
| `diagReportIntervalSec` | `5` / `5` | `CF7_DIAG_INTERVAL_SEC` | 诊断报告周期，clamp 1–60 秒 |
| `webOverlayHotReload` | `false` / `false` | `CF7_WEB_HOTRELOAD` | 开发热重载，玩家版保持关闭 |
| `ragTerminalExePath` | 空 / 缺省 | `CF7_RAG_EXE` | 通讯终端 exe 路径覆盖；空＝按安装根通配 `CFN-RAG-v*.exe` 自动发现 |
<!-- launcher-config-registry:end -->
`CF7_DIAG_FOCUS_PROBE` 是 `UiFreezeProbe` 的独立环境急停，不属于 `AppConfig` key。生产默认值、诊断建议和硬件边界以 `config.toml` 注释为准，README 不复制长注释。用户偏好落在 `%LOCALAPPDATA%/CF7FlashNight/launcher_user_prefs.json`；项目根同名文件只作一次性 legacy 导入。

瞬间鼠标延迟诊断使用 `automation/diagnose-input.ps1 -Cursor Native` / `-Cursor System`；沿用本地开发候选核验及焦点滚动日志，不修改配置文件。
仅 `CF7_INPUT_LATENCY=1` 且焦点录制开启时启用；启动和每个转场最多观察 30 秒，转场结束后保留至多 2 秒，20ms 发送一个最多单飞的界面线程探针，40ms 起记录尖刺。
记录区分探针线程调度、UI 排队、鼠标钩子分发、本地回调与下游 hook 链、光标绘制及同步窗口调用，每个窗口最多 64 条尖刺，汇总保留省略数量与峰值。
焦点录制还每秒采集一次原生呈现的最近 256 次提交摘要；主动静止/hold 不计入连续帧间隔，统计不触发 GPU 回读。不记录鼠标移动坐标，不注入输入；提交耗时不是显示器实际呈现延迟。细节见 [U12 记录](../docs/U12过场Web迁移与人力验收-2026-10-01.md)及[启动与呈现优化](../docs/startup-input-presentation-optimization.md)。
<!-- launcher-user-prefs-registry:start -->
当前字段为 `lastPlayedSlot`、`lastPlayedBySlot`、`introEnabled`、`sfxEnabled`、`ambientEnabled`、`tutorialsAutoOpen`、`uiFontScale`、`suppressedHighDpiWarningRaw`、`mapDisplayPreference`、
`hudMotionMode`（`full/reduced/static`，仅控制玩家 HUD 表现）、`hitNumberMode`、`hitNumberWorldRowLimit`、`reducedPresentation`、`casEnabled`、`motionFeedbackEnabled`、`ragTerminalAutoStart`、`performance` 和 `previousPerformance`。

玩家 HUD 的交互、动效与 Buff 显示合同见 [本轮优化说明](../docs/玩家HUD交互与动效优化-2026-10-23.md)。
<!-- launcher-user-prefs-registry:end -->
欢迎页的公开 Web 写入必须经过 `config_set` 白名单；游戏设置使用绑定实例的 `settings.host_set` 域白名单，Host-only 字段不得因前端同名而获得写权限。
本机性能方案仅经绑定实例的 `settings.host_set` 写入：`performance={preset,mode,maxRenderHeight}`，预设为 `balanced/performance/quality`，模式为 `auto/fixed`；允许的高度集合以 `PerformancePolicy` 为准。
`performanceUndo=true` 只撤销一次，是命令而非持久字段。snapshot 与这两种成功回包携同一 `{v:1,current,previous}` 状态；失败回滚两份本机配置，不写 Flash 存档，也不扩大欢迎页 `config_set` 白名单。
切预设保留手填高度；配置保存与实际呈现确认分开，当前运行值见刘海屏。执行与验证见[动态分辨率与性能方案](perf/flash-compositor/README.md#动态分辨率与性能方案)。
`tutorialsAutoOpen` 默认开启，作用于全部自动教程与玩家槽位。自动教程底栏的“关闭教程弹窗”或“设置 → 界面与音频 → 自动打开教程页面”都保存同一本机偏好；失败回滚。关闭后触发教程改为一次刘海屏通知提醒，手动帮助与场景操作图示继续可用。
Help composition 端点仅新增 `tutorial_preference:disable_auto_open` / `tutorial_preference_result` 窄协议：version 1、callId 与当前 exact panelInstanceId。只允许关闭自动弹窗，不能调用 Settings RPC、修改其他偏好或游戏状态；保存确认后关闭当前教程，结果未知不重发。

<a id="打击伤害数字生产路径"></a> **打击伤害数字生产路径**：AS2 仍负责伤害结算，`HitNumberBatchProcessor` 仅发送结算后的逐段事实；C# `HitNumberRuntime` 是唯一表现状态机，负责短寿命状态、模式投影和世界行裁剪，`HitNumberOverlay` 消费 latest-wins frame 并以紧边界持久 DIB 绘制。打击数字不经过 V8；GameInput 与 Tooltip 分属独立 V8，Flash renderer 不再作为 fallback。
机器全局偏好提供 `off/balanced/total/classic/detail` 五状态。默认 `balanced` 只保留同目标最近三次 Burst，并把总伤的“最新段来源色闪现→该次攻击贡献主体色”、属性来源色、固定效果色、emoji、贡献强度及吸血/护盾精确值投影到攻击摘要；`classic` 复刻旧 Flash 散射/14 帧动效，`detail` 按 Burst 原子展示逐段并按实际数字/属性标签边界扩格、缩列。四模式共用同一 11 色语义表，逐段项永远使用自身来源色；属性贡献可见度与模式标签密度为正交尺度，因此平衡/逐发可保持紧凑而不伪造低贡献。
`total` 保留旧总伤表达：当前段颜色闪现后回落到贡献主体色，状态按伤害贡献衰减，吸血/护盾保留精确累计值，总伤与 hit 渐进追赶；伤害类型与粉碎使用独立文字槽，非 MISS 零伤保持来源色，MISS 不累计，淡出续击恢复同一条目，最新目标最后绘制，冲击脉冲受平衡字号上限约束。balanced/detail 同样把最新受击目标最后绘制。
治疗由独立的 150ms 数值窗口输出 `CombatNumberVisualEvent`，与伤害共用四模式布局和动画；balanced 连续更新当前值，total 独立累计本周期恢复量，detail/classic 按已聚合窗口展示。只保留治疗语义的绿色、正号与独立生命周期，不进入伤害账本、hit 或总伤 reducer；见[统一表现 ADR](../docs/战斗数字统一表现管线-ADR-2026-11-05.md)。
非零 `hitNumberWorldRowLimit` 是伤害与治疗共同占用的全局战斗数字行上限，有限 `detail` 另对每目标只保留最新六行；`0` 明确解除两层产品上限并保持真正无限制。四种显示模式仍保留屏外剔除和自然寿命，有限上限不拆攻击，切换立即建立新 generation 并重排。
精确对账不占战斗键：暂停态设置通过 Host-local `hit_number_ledger` 分页读取固定 32,768 段环形账本，按目标/Burst 保留逐段事实并显式报告溢出；`off` 后停止接收新段，既有记录保留至 reset 或覆盖。验证入口见[专项视觉/性能 harness](../tools/hit-number-visual-harness/README.md)和[测试矩阵](../agentsDoc/testing-guide.md)；合成门不代签真实战斗的目标归属、打击感或高 hit 人类验收。

## 命令行参数

表内区分开发入口、bootstrap verifier 和受信内部模式。内部 flag 不构成面向玩家的兼容承诺，调用方应使用对应 automation/Agent Runtime wrapper。

<!-- launcher-cli-registry:start -->
| 参数 | 类别 | 作用 |
|---|---|---|
| `--project-root <abs>` | bootstrap → Core | 注入项目根；Core 消费后从其余参数剥离 |
| `--bus-only` | 开发 | 跳过正式 Flash 启动链，保留 Bus/Overlay 供 CS6 testMovie 或工具连接 |
| `--arena-worker <absolute-launch.json>` | 候选实验内部 | 在合法独立资源根启动一个 Host / Flash，固定专用存档并开放受鉴权的窄控制面；仅接受已验证 isolated candidate |
| `--force-webview-fail` | 测试 | 强制 WebView2 预检失败分支 |
| `--verify-only` | bootstrap verifier | 校验正式根部署后退出 |
| `--verify-runtime-only` | candidate verifier | 校验 isolated candidate 后退出 |
| `--agent-unattended-runner` | 受信内部 | 进入 exact credential/peer 绑定的 Agent Runtime runner |
| `--unattended-bootstrap-request` | 受信内部 | 绑定无人值守 bootstrap request 文档 |
| `--audio-v2-qualification-run-id` | 专项内部 | 绑定 Audio v2 qualification run |
| `--legacy-http-automation` | 兼容内部 | 显式启用 legacy HTTP automation 外层，不提升信任等级 |
| `--agent-harness <config.json>` | 受信内部 | 隔离启用面向 `cf7_agent_*` 槽位与后台锁屏 E2E 验证的宿主管线 |
<!-- launcher-cli-registry:end -->

Agent Runtime adapter 自身的 `--adapter`、`--slot` 等 wrapper 参数见 [Contracts README](src/AgentRuntime/Contracts/README.md)，不属于 Core/Bootstrap 公共 CLI。

## Bootstrap Web 协议

Bootstrap Web 发出的命令必须由 `BootstrapMessageHandler` exact dispatch；未知命令、错误 payload 或越权状态应 fail-closed。下表是当前 command registry，处理细节以 [BootstrapMessageHandler.cs](src/Guardian/BootstrapMessageHandler.cs)和 `src/Guardian/Handlers/` 为准。
<!-- launcher-bootstrap-command-registry:start -->
| cmd | 领域 |
|---|---|
| `ready` | Web ready |
| `ping` | 健康检查 |
| `set_fullscreen` | 启动器窗口按 `enabled` 设置全屏或还原，宿主通过 `fullscreen_state` 回报实际状态。Esc 先关闭当前弹窗或返回上一层 |
| `cancel_launch` | 启动生命周期 |
| `start_game` | 启动生命周期 |
| `character_create_open` | 用当前 Web `openRequestId` 打开新建 / 重建角色草稿 |
| `character_create_submit` | 提交当前 open/attempt 的角色草稿与显式 `displayNameCustomized` |
| `reveal_ok` | reveal receipt |
| `retry` | 启动错误恢复 |
| `list` | 存档目录。成功回传 `archiveRequestIds: true` 时，Web 按原请求的槽号和编号接收读取、编辑、删除与残留清理结果。支持清理 Flash 文件的版本另回传 `archiveFileDeletion: true` |
| `delete` | 启动器确认删除后先写防回流标记，再清理 JSON、当前游戏的 SOL 与存档显示名。文件占用时回传 `slot_cleanup_pending` |
| `rename_slot` | 修改 Host 权威槽位显示名；允许重名，空串恢复跟随角色名，不修改物理 `slotKey` |
| `load` | 存档操作 |
| `undo_edit` | 按槽位、编辑凭证和当前内容核对上次编辑，成功才恢复编辑前的存档 |
| `load_raw` | 存档原始读取 |
| `save` | 存档操作 |
| `reset` | 前门 `residueOnly: true` 只清理确已删除、无重建事务的本槽副本与名称，保留防回流标记。普通 reset 保留原有清理语义 |
| `export` | 存档导出 |
| `import_start` | 导入预检 |
| `import_commit` | 导入提交 |
| `logs` | 打开日志 |
| `open_saves_dir` | 打开存档目录 |
| `diagnostic` | 导出诊断包 |
| `audio_preview` | 音频预览 |
| `log` | web→host 日志回写（免回执、512 截断、1s/20 条节流） |
| `flash_storage_status` | 查询 Flash 本地存储配额及当前状态 |
| `flash_storage_set` | 通过启动器设置 Flash 本地存储配额 |
| `config_set` | 用户偏好写入 |
| `fontpack_status` | 字体包状态；逐文件返回 `verificationState` |
| `fontpack_install` | 字体包安装；成功项返回同字节验证状态 |
| `fontpack_cancel` | 字体包取消 |
| `repair_detect` | repair 检测 |
| `repair_apply_manual` | repair 人工应用 |
| `repair_force_continue` | repair 明示继续 |
<!-- launcher-bootstrap-command-registry:end -->
`config_set` 只写白名单。启动前门的 attempt/slot/displayName/backup/reveal、durable/SceneReady、catalog 与 exact retry 边界见 [AS2 → Web 迁移护栏](../agentsDoc/as2-web-panel-migration.md)；`bootstrap_reveal_ready` 不代签 `s:1|ga:<attemptId>`，重建不预删 SOL。FontPack 的真实探针、exact HTTPS allow-list 与字节/ETag/WOFF2 边界见[字体目录](../fonts/README.md)。
Bootstrap 建角遮罩按 `openRequestId` 关联，snapshot 与有效首帧（≥501 非透明像素）后再等双 rAF 开放；失败/12 秒只降级，迟到不可揭新页。
建角准备遮罩沿用 PM19 载入数字场，进入可编辑表单、打开模态框或播放视频时暂停；loading 相（建角除外）叠加 lore 事件流与阶段文字，`Ready+确认意图` 门控方环收束，>12s 允许安静换盘，cue 按优先级抢占/挂起；Error 反馈持续到宿主退出错误态，绘制失败不影响重试。双缓存、12/24Hz 和本次暂停不参与启动判定。几何避让与验收见 [PM19 背景](../docs/启动引导-PM19质数幻方背景-设计与施工-2026-08-05.md)。
角色名为主，存档显示名在高级选项中默认跟随。确认页仅在自定义名不同时另列。建角固定 `1024×576` + `PanelScale`，窗口与全屏等比缩放。三个装备选择区与发型同屏，发型按性别、搜索词筛选，可切换名称或图标并在列表内滚动。外观页左侧提供身高滑杆。脸型仅用于角色数据，物品注释使用 `PanelTooltip`。作者与版本正文来自 `web/content/*.md`。运行版本取自 `web/config/version.js`，历史证据与视频提纲见[版本考古规范](../docs/version-archaeology/README.md)。
<a id="panel-registry"></a>
## Panel 与 minigame 注册表
**最后核对代码基线**：commit `630d7def1e78e48021334b67d32486c61ad4c051`（2026-08-17）。`Panels.open(id)` 首次命中 lazy entry 时，`lazy-loader.js` 按声明顺序加载依赖；成功 URL 按 promise 去重，失败 URL 驱逐缓存并允许重试。精确依赖顺序和注册集合以 [panels-lazy-registry.js](web/modules/panels-lazy-registry.js)为代码权威。
<!-- launcher-panel-registry:start -->
| id | 类别 | 最终注册模块 |
|---|---|---|
| `kshop` | 工作台 | `modules/kshop.js` |
| `workbench` | 工作台 | `modules/inventory-workbench.js` |
| `loot` | 工作台；奖励归并与原 root 分段续查见[迁移护栏](../agentsDoc/as2-web-panel-migration.md) | `modules/loot/loot-panel.js` |
| `npcshop` | 工作台 | `modules/npcshop.js` |
| `crafting` | 工作台 | `modules/crafting.js` |
| `hairdresser` | 业务 Panel | `modules/hairdresser.js` |
| `surgery` | [医务室整形](../docs/医务室整形-Web面板与外观共享-2026-09-08.md) | `modules/plastic-surgery.js` |
| `garage` | [车库购车](../agentsDoc/as2-web-panel-migration.md#u13-garage-purchase) | `modules/garage-purchase.js` |
| `subway` | U7 地铁线路选关（隧道据点入口）；保留原 FLA 线路/站点与组合解锁原色，支持站点/线路选中介绍；C# 核准目的地、门槛和固定难度，AS2 执行进关 | `modules/subway-select.js` |
| `egg-stage-select` | U7 彩蛋地图选关（彩蛋地图电脑入口）；原 FLA 边框、预览、弹窗、音效与进退场动效已接入；C# 核准彩蛋进度和固定难度，AS2 执行进关 | `modules/egg-stage-select.js` |
| `sleep` | [床铺睡眠与拨针闹钟](../docs/U3睡眠面板-Web闹钟迁移-2026-09-19.md)；候选人验通过，发布状态见专项 | `modules/sleep-panel.js` |
| `bookshelf` | [书架、角色档案与书中历险](../docs/bookshelf-player-context.md)；[系列章节与合集原版接入](../docs/bookshelf-series-integration.md)已正式 promotion 并通过远端部署 Audit，专项验证不代签完整旅程与人验 | `modules/bookshelf-panel.js` |
| `book-comic` | [修理大学重制版漫画](../docs/bookshelf-series-integration.md#修理大学重制版漫画)；固定比例全屏演出与整页阅读 | `modules/book-comic-panel.js` |
| `ragchat` | [通讯终端（AI 聊天终端内嵌）](../docs/AI聊天终端-游戏内嵌集成-需求文档-2026-10-07.md)；iframe 承载本机 cfn-rag 页面 | `modules/ragchat.js` |
| `gym` | 业务 Panel（健身训练、进度与完成结算） | `modules/gym/gym-panel.js` |
| `settings` | 全屏工具 / Launcher bootstrap shell | `modules/settings-panel.js` |
| `skills` | 工作台 | `modules/skills.js` |
| `tablet` | 平板联络与基建 Panel；当前实例经 Host 转发到 AS2 权威 | `modules/tablet.js` |
| `help` | 工具 Panel；[共享教程目录与轨迹](../docs/U8引导迁移与共享教程基座-2026-09-30.md)，工作台帮助使用内部 SecondaryPage | `modules/help-panel.js` |
| `jukebox` | 工具 Panel | `modules/jukebox/jukebox-panel.js` |
| `cutscene-test` | 开发 Panel | `modules/cutscene-test.js` |
| `lut-lab` | 开发 Panel | `modules/lut-lab/lut-lab-panel.js` |
| `dressup` | 工具 Panel | `modules/dressup/dressup-panel.js` |
| `asset-workbench` | [美术维护工作台](../tools/asset-workbench/README.md) | `modules/asset-workbench.js` |
| `map-workbench` | [地图维护工作台](../tools/map-workbench/README.md) | `modules/map-workbench.js` |
| `map` | 业务 Panel | `modules/map-panel.js` |
| `stage-select` | 业务 Panel | `modules/stage-select-panel.js` |
| `lockbox` | minigame | `modules/minigames/lockbox/lockbox-panel.js` |
| `pinalign` | minigame | `modules/minigames/pinalign/pinalign-panel.js` |
| `gobang` | minigame | `modules/minigames/gobang/gobang-panel.js` |
| `blackmarket` | minigame | `modules/minigames/blackmarket/blackmarket-panel.js` |
| `warlord` | minigame | `modules/minigames/warlord/warlord-panel.js` |
| `intelligence` | 业务 Panel | `modules/intelligence-panel.js` |
| `meridians` | 业务 Panel | `modules/meridians-panel.js` |
| `arena` | 工作台 | `modules/arena-panel.js` |
| `team` | 工作台 | `modules/team/team-panel.js` |
| `tasks` | 业务 Panel | `modules/tasks/task-panel.js` |
<!-- launcher-panel-registry:end -->
- `modifier` 不注册为普通 Panel：由 `ModifierOverlay` 使用 1016×550 独立原生浮窗（843×456 逻辑设计）承载，不申请面板暂停、不进入全屏 backdrop；完整 XFL 素材、独立按钮与动态图标/通用注释的当前边界见[修改器迁移与原生修订](../docs/修改器-Web迁移-施工与验证-2026-11-01.md#01-当前原生界面修订2026-11-09)。
- 所有 Panel：Host 拥有 open/admission、实例和跨 Panel 导航；Web 只消费授权 initData/snapshot。素材工作台从 **其他 → 工具** 打开，当前实例调用固定 Python 内核，候选图片映射 `asset-workbench.local`；旧 `icon_bake` 和三项旧烘焙菜单已退役。
- NPC 店级资格由 `NpcShopAccessPolicy` 读取 [remote-access.json](../data/shops/remote-access.json)，复用地图地点/驻点规则并随现役事实桥返回；AS2 在来源导航和交易执行前复证当前角色上下文。书中与真实现场 NPC 的资格仍归 AS2，见 [店级资格](../agentsDoc/as2-web-panel-migration.md#npc-商店的店级资格issue-152)。
- NPC 商店价格 wire 使用整数 `buyRatePermille` 与 safe-integer 金额；AS2/Host 按 `floor((basePrice × quantity) × rate / 1000)` 的同一顺序复验，Web 不重算价格。旧浮点 `buyMultiplier` 不兼容，Host、asLoader、Web 与 harness 必须进入同一 immutable candidate 原子交付；完整字段与 blocked-preview 边界见 [AS2 UI → Web Panel 迁移护栏](../agentsDoc/as2-web-panel-migration.md)。
- Team 内嵌 `pets` / `mercs` 的全部请求（含 T800 武器命令与佣兵装备 tooltip）携 active `panelInstanceId`；Web 回包精确匹配 instance/callId/cmd，Host 拒绝 inactive/foreign/stale owner，replacement 清退旧 pending，迟到响应不可跨实例采用。业务写仍由白名单、revision/lease/token 与 AS2/Host 裁决，未知结果进入对账；T800 详见[施工记录](../docs/终结者T800-托管长枪与射击核心-施工-2026-08-22.md)。
- LoadoutPicker 候选只接受装备槽、药剂槽或无 selector 背包总览三种 target。Character `equipmentEligibility` 在两种 scope 由 Host 复验；Merc `eligibleSlots` 由 AS2 两种 scope 签发。scope 只筛候选，白名单裁决 drop target，写后保留原 scope/anchor；Merc 按新 revision 恰好刷新一次 authority。详见[迁移护栏](../agentsDoc/as2-web-panel-migration.md)。
- `equipment_tuning` 的 loadout `convert` 只接受 exact 背包 inventory target。已改变的成功 commit 必须包含一份完整背包 snapshot，其他 loadout 写与 convert no-op 必须包含零份；Host 依 operation/no-op 严格校验后，Web 才可在同一写锁下收敛 loadout/背包 authority。配件候选 snapshot 可携完整兼容目录，但 Web fresh open 默认只显示“已拥有”；全目录只能由玩家显式切换。
- `equipment_tuning` 的已穿戴调制按 after effective data 复核玩家等级；`level_locked` 是 Host 可确定收束的业务拒绝，Web 显示“调制后的装备需要更高角色等级”。背包装备不受该玩家等级门限制。`replace_mod` 的候选可用性和 after `modSlotCapacity` 都来自拆件后的 probe；存档加载不做迁移、卸装或清洗。进阶页仅显示 `available=true` 并在 Web 空态解释缺料/顺序；四入口同排。候选错误留在 Web，flush/finalize 先取消旁路读，保存失败仍阻断。
- 强化预览的 `insufficient_material` 可携只读 `materialShortage`（强化石的 `required/owned/missing`）；AS2 复用本次成本计算，Host/Web 校验非负整数与差额，仅接纳当前强化预览回执。Web 同时显示所需、持有和缺口，失败报价不签发 token 或恢复旧提交能力。
- 合法配件变换可使 before/after effective `modSlotCapacity` 不同；Host 仍复核 `0..64` 整数、installed≤capacity、操作差分及 preview/commit/fresh snapshot 深绑定。空背包未建 Flash authority 时，仅 exact panel 在 idle 且无 pending/detaching/write 可本地 no-op detach；其余仍严格走 Flash，断线不可绕过。
- Panel close/recovery 共用 lifecycle fence，迟到或旧实例不得关闭 replacement。W/B0 将 anchor 分为 valid / explicit-invalid / unavailable：invalid 在 pause/focus/presentation 前拒绝且不 fallback；valid 仅提交代际绑定 snapshot；同代同矩形恢复只按 committed snapshot 无焦点重放一次。当前状态与验收见[止血治理 ADR](../docs/AS2-WebPanel止血治理-窗口生命周期与Reward根事务-ADR-2026-09-01.md)。
- Workbench 见 [UI System](../agentsDoc/workbench-ui-system.md)。关卡返回与日常交付共用 NativeHud 任务/地点/头像下拉栏；各自确认与执行，领奖不导航。`stage_outcome` v4/action v3；socket-only `task_delivery` v1 与 sync/action v1。候选协议与人验见[关卡结果 ADR §0E](../docs/关卡结果与基地结算-CSharp-Web-ADR-2026-08-27.md#0e-2026-09-11-明确任务选择单次返回与到达确认隔离候选)。
  respawn 恢复 HP/MP/可见性后清 `倒地/_killed`、死亡 latch 并 reset WatchDog。Reward Inbox 每批最多 50 项；单领/批领以 `operationId` 建 durable root，首个 child 写前落盘，完成后保留 terminal tombstone。未知写只按 `lootQuery(rootOperationId)` exact 终态收束，不从 projection 猜测或重放；`remaining=0` 也可建 recovery-only authority。
  容量终态的 `blockedEntries` ID 集必须精确等于 remaining ID 集且每项只含容量错误；已提交 child 触发 Reward authority 重投影时 retained slot lease 可以权威轮换，Web 仍须按 exact root + applied/remaining delta + 物理槽占用接纳结果，保留 `target_full` 并显示“整理背包”。普通 Loot v2 仍固定 `targetContainerId:"自动"` 与三容器快照。
  A1 兼容禁用只接受精确环境值 `CF7_REWARD_ROOT_ADMISSION=0`，Host/Web 此时拒绝新 Reward root admission，但继续允许 discovery/query/tombstone/quarantine；完整回滚还必须配套经验证的 `CLAIM_ROOT_ADMISSION_ENABLED=false` asLoader，不能只切单层开关。默认或其他字符串均保持 admission 开启。
  关卡奖励退场前写 `_saveExt.stageSettlement.v=1` 并 strict flush；单领、批领和终态依 durable remaining/receipt journal 对账。SaveManager 读档重建 pending，Loot 恢复已落盘 operation/revision。flush 未确认时保持 `LOOT_COMMIT_PENDING`，不得回成功或释放场景；详见[关卡结果与基地结算 ADR](../docs/关卡结果与基地结算-CSharp-Web-ADR-2026-08-27.md)。
  地图普通导航受 AS2 lifecycle lock 保护；独立撤退由 AS2 冻结/落盘，Host 校验当前实例，未知结果只查询，见[地图主动撤退](../docs/关卡结果与基地结算-CSharp-Web-ADR-2026-08-27.md#0c-2026-09-08-地图主动撤退入口)。loader staging 按 drop→reward 提交；跨淡出保持正整数 `callId`。Stage Select 先投递再关闭，transport false/throw 保留重试；NativeHud down 冻结 action/revision，suspend/hide/capture loss/外放取消。
  有效 `stage_settlement` 报告可在 `remaining=0` 时 suspend/reopen，`map_chest` 不继承。Panel close 仅在 close 起点与恢复前两次 live foreground 都属于 CF7 时恢复 Flash，切到 QQ/浏览器后不得抢焦。完整权威与生命周期详见[关卡结果与基地结算 ADR](../docs/关卡结果与基地结算-CSharp-Web-ADR-2026-08-27.md)。
- `settings` 在 `1024×576` anchor 内全屏复用 Launcher bootstrap Web 壳的品牌铭牌、终端状态、DLS 青/锈红/骨白令牌与切角，不挂 `workbench-shell`。两页手工复刻的铭牌/kicker/分隔线/状态点/角标/扫描线/按钮/终端卡片已收敛为共享 [terminal.css](web/css/terminal.css)，bootstrap.html 与 overlay.html 均直接 link。新增公开 Web 可写设置字段须经 `config_set` 白名单并同步上方用户偏好注册表（见「运行时配置」节）；Host-only 字段不得因前端同名而获得写权限。
  新表面层级/灰阶只取 [tokens.css](web/css/workbench/tokens.css) 的派生 token；顶栏承载按玩家高频心智划分的“常用 / 画面与战斗 / 键位 / 界面与音频”四页，不保留重复“作弊码”页，关闭未保存确认使用面板内自绘模态（淘汰原生 `window.confirm`），玩家解释统一走共享 `PanelTooltip` `simple-tooltip`（切页、滚动与弹层时即时收起），不使用原生 `title`。
  默认“常用”首屏在 `1024×576` 下零滚动聚合 6 项高频功能：流程救援（尝试复活/立即返回基地 + 伤害对账日志入口）、声音（总/音乐音量、试听与界面音效开关）、性能三档预设快切、打击伤害数字五模式快切、镜头缩放行内缩略预览与倍率滑杆，以及底部单行作弊码输入。
  完整作弊指令由 [cheat-codes.md](web/help/cheat-codes.md) 维护，并通过只复制、不自动执行的模态帮助展示，一键命令包装仍留给修改器迁移。高级表达式与 raw 命令一律按 save 处理；AS2 调用前置脏，部分写后异常返回 `command_ambiguous + requiresReconcile`。音量 preview 在首个 setter 前挂恢复租约，半应用或半恢复保留首次基线并允许重试。
  非 preview 写的 timeout、`DeliveryUnknown` 或 malformed success 均建立 reconcile latch；它跨 owner close、同名 rebind 与 pending cleanup 保留，只由锁存后发出、格式有效且成功的 Flash snapshot 清除，早期迟到 snapshot 不得解锁。
  latch 存在时后续写 fail-closed；Web 不显示“确定未执行”也不自动重放。cancel 半恢复保持面板与首次基线，先以权威 snapshot 对账再允许继续写。<br>36 键双列同屏，标签紧邻控件，键名/键值至少 12px。新“药剂组切换键”默认为 `6`；携键表的 snapshot/apply 精确使用 `keySchemaVersion:2`，旧 `6` 自定义绑定保留并为新动作确定分配空闲键。
  药剂存档 feature 现为 `drugLoadout.version=3`：精确 8 槽 affinity 记录同名药剂最近耗尽位置。任务/商店/拾取、Character Build、DrugIcon 与 Loot v2 共享“最近耗尽原槽→现有同名最低槽→背包同名→背包空槽”规划；从未绑定的新药剂仍进背包。v2 读档迁移到 v3，future v4 原样保留并 fail closed，详见[双药剂组 ADR](../docs/双药剂组-八槽共享冷却-ADR-2026-08-27.md)。
  Host 打开设置时将已有 16:9 Flash 进入帧按原裁切像素、JPEG 90 编成实例内静态图；上限 `4096×2304 / 8 MiB`，拒绝均匀近黑，不降采样至 `512×288`。Flash SA 为 DPI Unaware 且显示器 DPI 更高时，输出保持 `GetClientRect` 物理尺寸，GDI 源按 `windowDpi/monitorDpi` 换算并 `StretchBlt`；其他 awareness 1:1。日志同时记录 source/output，`BitBlt/StretchBlt` false 必须显式失败。
  镜头倍率支持常用页严格 16:9 行内缩略预览与全屏二级模拟器。AS2 快照附带只读 `cameraPreview`（活动 `HorizontalScroller` 坐标/朝向/背景边界/实际入口倍率），Web 以同源公式复现角色偏置、底部 64px 状态栏扣除、边界钳制、小图左上角贴齐与动态镜头三档战斗倍率试看；未激活镜头场景平滑退回中心近似。
  点歌器规则与磷光主题、物品栏网格密度批量开关集中在“界面与音频”；Andy Law 对话立绘风格对比直读 `assets/dialogue-portraits/manifest.json` 真实 WebP。
  Agent Runtime 仅允许 exact `settings` 与 `settings_camera_preview`；后者固定映射到 `settings + initialView:"camera_preview"`。闭环先用 Flash metadata-only grant + `window.list` 等待 surface 稳定，再用 fresh WebOverlay WGC 验证；它不授予 Flash pixels/input，也不应用或保存设置。
  打击伤害数字属于 Host `UserPrefs`，不再进入 AS2 的游戏设置 snapshot/save；五状态模式、世界行上限、暂停态 Web 对账日志及“画面与战斗”页实时弹幕沙盒统一以[生产路径](#打击伤害数字生产路径)为准。偏好逐项即时保存，失败恢复控件和内存权威值；旧 Flash renderer 均不再是运行时 fallback。
  实时弹幕沙盒由独立虚拟主机 `https://cf7-hitpreview.local/frame` 承载（[HitNumberPreviewWebResources](src/Guardian/HitNumbers/HitNumberPreviewWebResources.cs) / [HitNumberPreviewSandbox](src/Guardian/HitNumbers/HitNumberPreviewSandbox.cs) / [HitNumberPreviewPresets](src/Guardian/HitNumbers/HitNumberPreviewPresets.cs)）。
  沙盒与真实战斗 `HitNumberRuntime`/`LedgerStore` 彻底隔离，严格校验当前活动 `panelInstanceId`、白名单预设/模式/行数上限，纯只读返回透明 PNG 帧，并在设置面板关闭或重绑时立即回收 GDI 资源。
- AS2/Host/Web 三层迁移、数据权威与旧 Flash UI 退役边界以 [迁移护栏](../agentsDoc/as2-web-panel-migration.md)为准。
- 合成配方的默认完整密度、10 列紧凑网格、跨容器持有量、0–99 件存档标记、任务物资高亮、等高材料卡与 exact NPC 头像/摩托车或越野车商店路由以 [P1–P4 ADR](../docs/合成工作台-持有量标记采购联动-P1-P4-ADR-2026-08-17.md)为准。采购 demand 由 AS2 分别投影装备栏/战备箱计数及来源强化上限，材料行以“合成前需要从战备箱取出”或“合成前需要卸下装备”明确表达前置条件，项目浮层说明不会自动移动装备，Web 不猜位置也不把指引伪装成执行按钮。配方直达消费最新权威 preview 并由 Host/AS2 复证，不依赖材料档案 session；装备前置物同样合法。
- 嵌套合成来源使用 28px 扳手方块：同分类在当前 snapshot 原地精确定位；跨分类复用只读 snapshot，并校验 exact producer tuple 后在同一 panel instance 内切换。多来源不得静默选首项。
Minigame 专项说明分别位于 [lockbox](web/modules/minigames/lockbox/README.md)、[pinalign](web/modules/minigames/pinalign/README.md)、[gobang](web/modules/minigames/gobang/README.md)、[黑市全目录影子版](web/modules/minigames/blackmarket/README.md)和[军阀战术演习](web/modules/minigames/warlord/README.md)。
`blackmarket` 保持 `dev + shadowOnly`、匿名表面与 `productionWrites=false`；close 绑定 exact instance。临时 O1 仅在 `CF7_BLACKMARKET_SOFTLOCK_OBSERVATION=1` 时由 Web/Host 双重放行：立即一次后每 10 秒发 heartbeat，每生命周期最多记录 64 条脱敏 tuple 并发送只读 AS2 probe；无 timeout、retry、watchdog、自动 close 或修复，默认关闭。测试见 [testing guide](../agentsDoc/testing-guide.md#web)。
`warlord` vNext 已贯通 `stage-v1`、通用九节点、编组、五阵型和三档距离，并将规则泛化为 opaque N 阵营；Demo 2 是 80 节点“厚 ×”、四阵营、三个胜利组和四名指挥官。两关只由 `其他 → 测试 → 军阀演习测试` 暴露，默认生产目录不含军阀条目。
Slice 6.1 已按 `APPROVE_COLLAPSE / PREFER_B` 收敛：`StageManager` 物化临时普通 `StageInfo` 并与标准 `wuxianguotu_1` / frame 209 独占场景生命周期；`SceneManager` 仅物理 init/remove，`StageRunSession` 仅父 GameStage，runner 仅 outer binding/result，service 仅战斗事实。
Action 使用有界 handoff；Host 在捕获的同一 socket generation、同一 binding 上有限重发，AS2 duplicate 不重建场景，terminal 优先重投。玩家操控侧仅从实际参战的可信主角投影推导；普通部队交战使用 `none` 旁观，不按战略阵营授予操控权。
整局 recovery 不承担第二套场景生命周期。交接、结算及面板关闭时释放隐藏沙盘，AS2 resume 显示静态终局，game reveal 后退休 Bootstrap WebView2。当前候选、历史失败、自动证据与人类验收只维护于[基础闭环施工交接](../docs/军阀-基础闭环施工交接-2026-09-05.md)。
## 存档编辑与诊断

Flash 启动时由 `FlashStorageEnvironment` 根据实际 Roaming AppData 选择 `CF7FlashNight/flash-temp`，完成写入、刷盘、改名与读回探针后，仅设置 Flash 子进程的 `TEMP/TMP`；启动失败保留明确日志，不修改用户环境变量。启动日志和诊断包的 `flashStorage` 记录父进程环境、实际存档根、已准备的 Flash 临时目录和可用空间。空间信息用于诊断，不以任意容量阈值阻断游戏；网络重定向仍需相应环境的真实 Flash 验证。

影子、墓碑、自动修复、槽位元数据、重建备份及用户偏好使用 `DurableFileWriter` 同目录提交：临时文件与旧字节副本先刷盘，再替换并读回。失败仅在目标缺失时恢复旧副本，不覆盖已有目标；无法确认的旧副本以 `.previous-*` 保留为恢复材料，不能当成第二权威或自动重放写入。AS2 墓碑对齐统一经过 `flushSO`；旧删档返回未确认时保留角色内存，但 `SharedObject.clear()` 自身可能已影响持久对象，不能解释为完全未执行。

Bootstrap 存档编辑器当前提供 schema 驱动的简易系统设置、原始编辑、diff、搜索和诊断包导出。字段权威是 [save_schema.json](data/save_schema.json)，业务读写仍经过 Host handler 和存档安全策略。
简易模式的系统卡片仍是迁移期可发现性补偿，不代表 Audio 平台验收。旧 `AudioTask.SetToastSink` 当前只是兼容 no-op，不能声称会弹出音量提示。事件起因、现役边界和退出条件见 [音频迁移期存档编辑器事件记录](../docs/launcher-save-editor-audio-migration-incident-2026-04-28.md)；高频 README 不保存事故时间线。
## 故障定位

| 现象 | 首查 |
|---|---|
| 根入口无响应或秒退 | `logs/bootstrap.log`、`startup-failure-latest.txt`、runtime manifest |
| Core 已起但未 reveal | `logs/launcher.log` 的 WebView2、Flash title receipt、LaunchFlow 状态 |
| Flash 未连总线 | `WaitingConnect → WaitingHandshake`、FlashPlayerTrust 和真实 Launcher 进程 |
| Panel 打不开或立即关闭 | open/admission、instance/generation、focus/lifecycle 和 Web console |
| Web 画面黑屏 | HWND/controller 成对显隐：先 `IsVisible=false` 再隐藏父窗，父子窗恢复后才 `true`，几何同步不能提前显露。军阀 `warlord_presentation_sample` 每实例只读一次 DOM 几何/可见性/按钮命中，无截图、轮询、重试或新结算门。再查 process failure/hot reload，不要先开 watcher |
| Audio 无声 | Host audio 状态、存档音量、endpoint generation；H2 按专项流程处理 |
| candidate/正式身份不符 | verifier 输出、process path、manifest、identity、closure 和 consensus |
Flash/AS2 变更的编译与 smoke 必须遵守 [Flash CS6 自动化说明](../scripts/FlashCS6自动化编译.md)；没有新鲜 trace、Output Panel 或 IDE 复核时，不声称“已编译通过”。
技能学习回包的 `skill_response_stage` 分段观测与单次列表刷新见[技能记录](../docs/reports/技能学习界面刷新与分段诊断-隔离施工-2026-10-22.md)；胶囊资格、联合候选与实机阻塞见[联合复验记录](../docs/reports/胶囊便携商店资格与联合复验-2026-10-23.md)。诊断不充当业务 ACK、写锁释放或像素显示证明。

## 维护规则

- Core/Bootstrap 入口、参数或启动阶段变化；`AppConfig` key、环境覆盖或用户偏好写入边界变化；
- Bootstrap `cmd`、Panel id、lazy 最终模块或 minigame 入口变化；
- 测试分区、runner、SDK/包版本真源或验证入口变化；
- Host/Web/AS2 协议、权威、生命周期或旧 UI 退役边界变化；
- runtime 构建、候选、promotion 或正式入口术语变化；发布收据、动态测试计数、一次性 runId、截图和事故时间线进入 canonical ADR/`docs/evidence/` 或 Git 历史，不回填高频 README。
PowerShell 先切换 UTF-8，再运行 `node tools/validate-doc-governance.js` 与 `git diff --check`。

**统一奖励暂存**：已发布的奖励权威、存盘与恢复边界见[暂存 ADR](../docs/统一奖励暂存与非阻塞领取-ADR-2026-09-11.md)。共享收纳工作树（基线 commit `c1e51dd1e8dba6bf72452cfef3af8b6f09b36acf`）由 `inventory-workbench-storage-source.js` 适配单向暂存，复用现役双栏与 ItemUse；独立暂存视图退役。当前增量尚未人验或发布，入口、协议与候选证据见[施工方案](../docs/暂存物资并入共享收纳工作台-调研与施工方案-2026-09-12.md#10-共享收纳施工记录)。

### Fixed WebView2 staging cache

`build-runtime-candidate.ps1 -WebView2CacheDirectory C:\cf7-w2` selects an explicit short local cache; the
default is `<projectRoot>\tmp\w2`. Direct staging uses `tools/stage-fixed-webview-runtime.ps1 -CacheDirectory
C:\cf7-w2`. Existing LOCALAPPDATA caches are left untouched; no cache migration or system long-path setting
change is performed.

Before candidate replacement or staging writes, the producer checks the CAB, download temporary name, extraction
tree, every locked engine file, and destination chunks against a 240 UTF-16-unit Windows path budget. Deep
checkouts must supply a shorter explicit cache. Invalid Windows names, UNC/network roots, overlapping
cache/destination paths, case-insensitive duplicate lock entries, and reparse ancestors are rejected. After the
pinned CAB hash check, its file table must match the complete lock before extraction; complete file hashes,
Microsoft signature, version, and chunk hashes remain required.
