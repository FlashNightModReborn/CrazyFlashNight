# CF7:ME Guardian Launcher

**文档角色**：Guardian Launcher 子系统 source of truth。这里维护稳定架构、运行边界、入口、配置、协议注册表和验证路由；项目总览见 [README](../README.md)，任务路由见 [AGENTS](../AGENTS.md)。<br>
**最后核对代码基线**：commit `2e7cd5d60de292e0c404b61f6af7bbd4ce532a3d`（2026-12-01；核对输入所有权、捕获恢复暂停、过图移动预输入、asLoader 三包与 V8 双引擎）；正式发布状态只读 manifest、consensus 与 runtime 文档，其他专项边界仍按对应合同。

## 当前真值与阅读顺序

正式发布身份只读 [runtime consensus](../config/build/runtime-release-consensus.json)、[逐件 manifest](../runtime/cf7-runtime-manifest.tsv) 和 [发布协议](../docs/runtime-build-reproducibility.md#release-protocol)。
按任务进入下文源码地图、构建或测试节；业务/跨层改动读 [权威核心](../agentsDoc/as2-web-panel-migration.md#authority-core)，局部工作台样式只读 [UI 合同](../agentsDoc/workbench-ui-system.md#ui-core) 命中节。
选关的废城与总部场景、回退和专项验收见 [选关路线图](../docs/选关界面-webview迁移路线图.md#2026-09-20-黑铁会总部集成人类验收候选)；字体来源和角色见 [字体目录](../fonts/README.md) 与 [fontctl](../tools/fontctl/README.md)。

## 系统边界

Guardian Launcher 是 C# WinForms 长跑宿主，负责：

- native bootstrap 与 Core 启动、WebView2 预检、被动 Flash 嵌入及统一输入所有权；
- HTTP/XMLSocket/V8 总线、Native HUD、Web/Panel 生命周期与输入屏障；
- 启动存档决议、诊断、原生音频和 Agent Runtime 受信边界。

AS2 裁决游戏业务和物资变更，冻结角色快照。Host 独占存档目录和落盘确认。Web 展示授权数据并表达意图。现场对白 v2 的 Host 换句与 AS2 完成/取消边界见 [对白协议](../docs/对白权威迁移-wire-v2协议与分期立项-2026-09-16.md)。
`build.ps1` 只构建候选；browser harness 不代签真实 Host/Flash、物理输入或游戏 E2E。证据层级固定为：
`compiled → candidate_built → candidate_executed → e2e_verified → promoted → standard_entry_verified`。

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

正式入口为根 `CRAZYFLASHER7MercenaryEmpire.exe`，长跑宿主为 `runtime/CRAZYFLASHER7MercenaryEmpire.Core.exe`；后者装配 Guardian、Flash SA、WebView2/V8、HUD/Panel 与总线。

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
| `logs/perf-sessions/*.jsonl` | Profile Log v2 会话性能剖面（`cf7.perf-profile.v2`，QPC 时间轴、资源、渲染/卸载与冻结回放；离线分析见 [`tools/profile-analyze/`](../tools/profile-analyze/README.md)） |
| `logs/focus-trace/` | `diagFocusTrace` 启用时的持续焦点录制、滚动分段与 `recording-context.json` |
| `logs/webview-failures.jsonl` | WebView2 进程故障与恢复记录（有界单份轮转 `.1`） |
| `logs/launcher.log` | Host、Bus、Flash、Panel、Audio 与运行期诊断 |
### 启动时序

bootstrap 预检 → Core 自校验与字体投影 → WebView2/Guardian → Audio/Bus/Task 注册 → 存档选择与预热。
揭幕须依次取得 Flash title、Bootstrap 启动前门、`bootstrap_reveal_ready` 及当前 attempt 的 `s:1|ga:<attemptId>`，再开放 runtime UI。
marker、进程存在或页面加载不能代替成功；运行证据绑定新鲜日志、实际进程路径和 runtime identity。

### 窗口与输入所有权

`GuardianForm` 是正常入口主窗；`WorldCompositor` 呈现被动 Flash 与原生合成内容，`PanelHostController` 协调 snapshot、输入屏障、HUD suspend/resume 和 WebView2 几何。
`Program.cs` 创建 `SessionInputAuthority`，统一物理输入账本、游戏键盘准入、文本 lease、指针票据及撤销回执。
`PassiveFlashInputMode` 仅允许 `Disabled`：Flash 原生活动输入被禁用，游戏键盘经 I1 进入 AS2，并非关闭统一输入功能。

战术目镜手动瞄准候选通过 `ServerManager.sampleWorldAim(owner, world, out)` 按需读取已准入的世界悬停点。
`WorldAimRequest/WorldAim` 复用 I1 的 session、connection、game epoch 与唯一输出 worker，额外绑定 owner scope、request、pointer epoch、geometry 和序号；
只消费现役 compositor tick 的视口映射，不申请鼠标手势、生成点击或改变键盘开火。新 owner 必须等 fresh hover，HUD/离窗/几何/暂停/场景失效清投影；
旧 Host 未回应时有界退避并由目镜回退。原生接手需运行 `WorldAimInputTests` 与实际 Host/FP20 输入矩阵，源码 runner 不代签原生时序。

`HotkeyGuard` 独立进程和 `PanelFocusRestoreGate` 已从 C# 生产实现退役，不再向 Flash HWND 主动 `SetFocus`。
修改器与插嘴文本框退出编辑仍可 `SetFocus(IntPtr.Zero)` 清除自身线程焦点，再凭输入权威回执请求游戏键盘；这两处不是向游戏抢焦点。
根目录历史 `hotkey_guard.exe` 不被现役源码消费，保留文件不表示仍有守护进程。
右上 × 的保存状态与退出业务保持现役合同，见 [R1 收尾记录](../docs/R1存盘API迁移收尾-2026-09-05.md)。

正式 Panel 由 LauncherCommandRouter 与领域 handler 授权。AS2 裁决游戏状态，Host 核对快照身份并提交，Web DOM 不授予业务能力。身份、版本及迟到回包规则见 [迁移护栏](../agentsDoc/as2-web-panel-migration.md)；NPC 菜单与原生注释的视觉、交互及专项人验边界见 [专项 ADR](../docs/NPC菜单与原生注释迁移-ADR-2026-09-12.md)。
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

`PlayerAssetTransaction` 在最外层提交后发送 detached `loot` v1 事实；`LootFeedTask` 只投影到 Native HUD，不拥有写入或回滚权威。协议、source 与去重边界见 [玩家物资事务 ADR](../docs/玩家物资事务与双向播报-ADR-2026-08-22.md)。
`LootFeedModel` 管理五槽池、队列与视觉合并，领域提交和表现失败隔离。地图 `loot_response` 属另一业务域，常驻 feed 没有 Web fallback。
纸娃娃与动态立绘由既有 Web 渲染服务生成，身份、缓存及采样窗口遵守 [高清立绘合同](../docs/对话框迁移与高清立绘治理-调研与施工准备-2026-09-12.md)；不要新增第二套外观计算器。

### 原生音频平台 v2

原生音频 bridge、格式能力和可观测性以 [Audio Platform v2 ADR](../docs/原生音频平台-v2-格式能力桥接契约与可观测性-ADR-2026-08-09.md)为准。通用 runtime promotion 只证明供应链与部署完整性；Audio H2 仍是独立产品验收，不从通用 promotion 或其他 Panel smoke 外推；状态术语见 [runtime 证据状态](../docs/runtime-build-reproducibility.md#evidence-states)。
前门 BGM 仅走 Native Audio v2，固定循环 `sounds/PTXOA馆长/主菜单.mp3`、gain `0.4`，不读槽位音量偏好。lease 只在 `Ready` 且 source 为空时获取，不重播自身也不抢异源。无 OP 的读档/建角/提交后加载保持到 actual reveal；OP 与 legacy 在 admission 让出。`SceneReady` 不交接音频，reveal 前 reset/error 可恢复；actual reveal 以 requestId-CAS 让出并由 AS2 接权，已 supersede 时不 stop，recovery 不复活已 revoke intent。
### 启动前门、存档库与建角

前门、存档库、建角与片头共用 `1024×576` 画布和等比缩放；人物/阵营资源由 `portraits.json` 与 `factions.js` 拥有，PM19 装饰不参与启动判定。
存档库支持搜索、排序、继续、编辑及撤销最后一次编辑。撤销会检查当前版本和上一版，后续保存或删除使旧撤销失效。导出用于另存角色，原文读取用于保全受损输入。
确认删除会提交一个已删除版本，保留历史与旧端原件。重新建角须核对所选版本，成功创建后启用新的角色身份。取消建角保持原状态。
装备参考在源码工作区即时提供，发行包生成快照；校验 `node tools/build-bootstrap-equipment-reference.js --check`。名字、槽位和装备外观不改变存档物理身份。
建角的身份、外观和难度可直接切换，悬停只试穿、点击才选定，最终提交仍校验姓名与选择。
界面回归运行 `node tools/run-bootstrap-harness.js` 和 `node tools/run-bootstrap-character-create-harness.js`。存储与旧档转换由 `ArchiveTaskJsonTests`、`JsonSaveStoreTests` 和 `LegacySaveImporterTests` 覆盖。

### Agent Runtime

Agent Runtime 的 wire、受信 runner、credential bootstrap、30 秒预算和 structured-first/visual-fallback 边界见 [Contracts README](src/AgentRuntime/Contracts/README.md)与[一期范围冻结 ADR](../docs/CF7-Agent-Runtime与Wings-Network一期-范围冻结-ADR-2026-07-30.md)。历史 F7/F8 发布证据留在 ADR 和 `docs/evidence/`，不回流到本文件。

<a id="source-map"></a>
## 源码职责地图
**最后核对代码基线**：commit `2e7cd5d60de292e0c404b61f6af7bbd4ce532a3d`（2026-12-01；复核 InputOwnership、WorldCompositor 捕获恢复、UnifiedHost 探针与 Tooltip 双引擎职责）；其他子系统保留原有核对范围。

本节是职责地图，不是手写文件 inventory。C# 主项目采用 SDK 默认递归 `**/*.cs`，实际排除项以 [主 csproj 的 `DefaultItemExcludes`](CRAZYFLASHER7MercenaryEmpire.csproj)为准；测试项目同样使用 SDK 隐式项。

<!-- launcher-source-map:start -->
| 路径 | 职责 |
|---|---|
| [CRAZYFLASHER7MercenaryEmpire.csproj](CRAZYFLASHER7MercenaryEmpire.csproj) | Host 编译边界、依赖、嵌入资源和确定性构建设置 |
| [src/Program.cs](src/Program.cs) | Core 入口、运行模式、依赖装配和启动顺序 |
| [src/FixedWebViewRuntime.cs](src/FixedWebViewRuntime.cs) | 随包固定 WebView2 引擎的完整性校验、缓存准备和所有生产宿主的显式版本/路径校验；见 [固定引擎与输入失败回收](../docs/fixed-webview2-runtime.md) |
| [src/Guardian](src/Guardian/) | 主窗、WebView2、HUD、Panel、`InputOwnership/SessionInputAuthority` 与 `WorldCompositor`；对白见 [Hud/Dialogue](src/Guardian/Hud/Dialogue/)，图像见 [Dialogue](src/Guardian/Dialogue/) |
| [src/Diagnostic](src/Diagnostic/) | 诊断包打包、WebView 故障与 Crashpad 回收、进程树采样、UiFreezeProbe、FlightRecorder 与焦点/层审计探针 |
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

世界光照、捕获、缩放与呈现由 `WorldCompositor`、`WorldLightingTask` 和 native compositor 负责；窗口切换恢复等待当前几何有效帧并经 `capture_recovery_pause_ack` 协调 AS2 暂停，普通/战斗过图移动预输入由 `SessionInputAuthority` 交接，见 [合成器](perf/flash-compositor/README.md) 与 [#353 R1](../docs/reports/issue353-r1-source-2026-12-01.md)。
`UnifiedInputHost` 仅为独立 C1 backend assembly probe；正常 Core 拒绝旧候选开关，由 `GuardianForm` 装配 `SessionInputAuthority`。帮助使用 `CompositionHelpSurface` 与既有 Panel 暂停/实例合同。
U12 由 `SceneTransitionController` 协调合成表面、世界揭幕和原 Loot 会话；就绪投影不解除未知写锁。协议、失败恢复与人验见 [U12](../docs/U12过场Web迁移与人力验收-2026-10-01.md)。
Arena Worker 的专用槽、后台呈现、真实帧围栏、D1/D2 和普通入口隔离见 [Worker 合同](../docs/Arena-Worker-P0-P1-施工与验证-2026-10-11.md)及[流式策略](../docs/stream-cost-worker-d1-d2-2026-10-11.md)。
静态场景的新鲜揭幕可请求一次 Flash 主动重绘，但回执不代替跨围栏的真实捕获；DPI 后实际栅格以运行记录为准，历史吞吐不代表长时热稳态。

双播放器共用目录、旧档迁移、备份与退出见[存档恢复与跨端续玩](docs/save-handoff-recovery.md)。

## 构建、候选与发布

**最后核对代码基线**：commit `258aa97299e0741fcced51186806e01fe788cdc7`（2026-12-01；复核 asLoader 三包入口与 Tooltip bundle/catalog 分工）；其他发布边界仍按下述 canonical 契约。
### 日常开发

仓库开发入口选择或生成隔离 candidate，不写正式 `runtime/`：
```powershell
chcp.com 65001 | Out-Null
powershell -File automation/dev.ps1
```
根目录 `本地开发启动.cmd` 调用同一流程；也可 `powershell -File launcher/build.ps1 -BuilderId local-dev`，最高到 `candidate_built`，不能直拷正式目录。
`automation/dev.ps1` / `launcher/build.ps1` 默认 WebView2 缓存为 `%LOCALAPPDATA%\CF7BuildCache\w2`，可传 `-WebView2CacheDirectory <短本机目录>`；独立工作树的完整预览根须命名为 `resources`。
改原生源码 LF 规范化路径时跑 `launcher/tests/runtime-canonical-lf.tests.ps1`，再生成新 identity 候选，不复写旧候选；缓存边界见文末。

### 离线开发入口与身份绑定候选

`automation/dev.ps1` 把 exact candidate 交给 `automation/start.ps1 -CandidateRoot <absolute-path>`。候选入口必须位于本仓受控 candidate 根、不是 reparse point，并由候选自身 bootstrap 使用 `--verify-runtime-only` 验证 manifest、Core、build identity 和 payload closure。

正式入口使用根 bootstrap 的 `--verify-only` 验证已部署闭包。普通运行日志可以报告 `formal_runtime` 或 `isolated_candidate`，但 trusted unattended stdout 只承载协议；其身份由 verifier、exact process path、peer credential 和 Host 绑定共同证明。

### 正式发布

正式发布必须遵守 [runtime build reproducibility](../docs/runtime-build-reproducibility.md#release-protocol)：冻结 immutable request，由注册本地 X509 worker 与另一真实 faultDomain 对同一 identity/closure 生成证明，经 production policy 与 strict v2 verifier 后，才允许 `tools/promote-runtime-bundle.ps1` 原子写入正式闭包。

正式产物的文件数、大小与 SHA-256 只读 [runtime manifest](../runtime/cf7-runtime-manifest.tsv)；当前共识只读 [runtime release consensus](../config/build/runtime-release-consensus.json)。普通 docs/Web/AS2 修改不因此自动触发 runtime promotion。

asLoader 的 Flash 产物为 `scripts/asLoader.swf`、`scripts/asLoaderShared.swf`、`scripts/asLoaderLogic.swf`。引导、跨图续跑与转场逻辑变更统一经 `scripts/publish-asloader-modules.ps1` 同步三包；`compile_test.ps1 -Target publish` 是转发到该入口的兼容别名；模块目标和类归属见 [清单](../tools/asloader-modules.json)。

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
| `Audio.Portable/` | 普通 .NET 复用音频与点歌机测试，设备和宿主定时器需另验 |
| `ArenaAuthority.Portable/` | 普通 .NET 链接竞技场真实目录、生成器与 Host 入场契约；AS2 库存、素材及补刷另做原生验收 |
| `Bus/` | Router、HTTP、XMLSocket 与消息边界 |
| `Config/` | 配置解析、默认值、环境覆盖和用户偏好 |
| `Contracts/` | 跨层 schema 与固定 envelope |
| `Diagnostic/` | runtime verifier、诊断与报告合同 |
| `Fixtures/` | 测试数据与共享 fixture |
| `Fonts/` | 字体投影、来源优先级、完整性、fallback 与重启边界 |
| `Guardian/` | 窗口、HUD、Panel、焦点、DPI、地图和输入 |
| `Infrastructure/` | 进程、文件、时间和平台设施 |
| `MapForeground.Portable/` | 普通 .NET 直接链接前景目录、模板选择与 quad 生成；Bitmap、原生帧历史和 WGC 像素另验 |
| `RagTerminal/` | 通讯终端 exe 发现/拉起/健康轮询与存档绑定 |
| `RecoveryLifecycle.Host/` | 普通 .NET 运行画面捕获恢复事务及其生命周期测试 |
| `Save/` | JSON 快照、历史与退役凭据、旧 SOL 只读迁移和修复 |
| `Tasks/` | Flash/Host 领域任务及解析边界 |
| `TooltipService.Host/` | Linux 可运行的生产 TooltipService / ClearScript、Fake Flash 协议与异步生命周期测试 |
| `UnitLife.Portable/` | 使用普通 .NET 运行焦点与世界生命条状态轨迹，测试源码与 Guardian 分区共用 |
| `BalanceSummary.Portable/` | 普通 .NET 链接生产物品 Task 与既有 xUnit；当前台账到 Web/Host 消费者门见该目录 README，原生验收独立 |
<!-- launcher-test-taxonomy:end -->

### Web、Panel 与专项验证

局部迭代只跑命中 focused tests、静态门与必要编译；跨层候选扩到受影响协议链/harness；正式交付按 [Host 验证](../agentsDoc/testing-guide.md#host)执行全量串行与发布闭包。
Web/Node/browser 选择见 [#web](../agentsDoc/testing-guide.md#web)，AS2/CS6 见 [#as2](../agentsDoc/testing-guide.md#as2)，候选与正式入口见 [#runtime](../agentsDoc/testing-guide.md#runtime)。
完整 runner 与恢复前提在 [testing-details](../agentsDoc/testing-details.md)。静态、browser、真实业务 E2E、promotion 和 standard entry 分开陈述，不能跨域外推。
专项结果进入对应 ADR/`docs/evidence/`，记录 source、实际进程、identity/closure 和未覆盖范围，不回填动态计数。

## 运行时配置

地图 v2 的来源、作者恢复与预览边界见 [地图内容工作台](../tools/map-workbench/README.md)；Web/NativeHud 使用同一 C# 投影。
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

鼠标延迟 A/B：`automation/diagnose-input.ps1 -Cursor Native` / `-Cursor System`。`CF7_INPUT_LATENCY=1` 与焦点录制同时开启才启用观察，不改配置、不注入输入；提交耗时不等于显示器延迟。
采样窗口、日志上限与捕获诊断见 [启动与呈现优化](../docs/startup-input-presentation-optimization.md)及[U12](../docs/U12过场Web迁移与人力验收-2026-10-01.md)。
<!-- launcher-user-prefs-registry:start -->
当前字段为 `lastPlayedSlot`、`lastPlayedBySlot`、`introEnabled`、`sfxEnabled`、`ambientEnabled`、`mouseFireMode`、`mouseTurnMode`、`mouseSwap`、`disableHitTurn`（默认关闭，开启后仅阻止当前操控角色受击时强制转向）、`tutorialsAutoOpen`、`uiFontScale`、`suppressedHighDpiWarningRaw`、`mapDisplayPreference`、
`hudMotionMode`（`full/reduced/static`，仅控制玩家 HUD 表现）、`hitNumberMode`、`hitNumberWorldRowLimit`、`reducedPresentation`、`casEnabled`、`motionFeedbackEnabled`、`ragTerminalAutoStart`、`performance` 和 `previousPerformance`。

玩家 HUD 的交互、动效与 Buff 显示合同见 [本轮优化说明](../docs/玩家HUD交互与动效优化-2026-10-23.md)。
<!-- launcher-user-prefs-registry:end -->
欢迎页写偏好只经 `config_set` 白名单，游戏内仅经绑定实例的 `settings.host_set`；Host-only 字段不能因前端同名获得写权限。
本机 `performance={preset,mode,maxRenderHeight}` 与一次性 `performanceUndo=true` 共享 `{v:1,current,previous}`；失败回滚配置，不写 Flash 存档。范围与验证见 [性能方案](perf/flash-compositor/README.md#动态分辨率与性能方案)。
`tutorialsAutoOpen` 控制自动教程；关闭后改为刘海屏提醒，手动帮助仍可用。Help 的 `tutorial_preference:disable_auto_open` 仅可关闭该偏好，exact instance/version/callId 校验后保存，未知结果不重发。

升级策略 `levelUpPolicy=immediate|transition` 属于玩家存档 `others.设置`，走 SettingsAuthority v2 的游戏设置草稿与持久化，不进入 Host 本机偏好注册表。默认即时；场景实际策略另由 AS2 只读投影，设置应用本身不结算成长。
15 项 canonical payload v2 与旧 14 项收据字节、冷恢复迁移和版本回退边界见 [设置协议](../agentsDoc/as2-web-panel-migration.md#27-游戏设置-web-panel-冻结边界2026-08-21)。
纯源码门 `node tools/cfn488/settings-contract.js` 与 Web 门 `node tools/run-settings-panel-harness.js` 可在云端重跑；真实布局/交互门 `tools/run-settings-panel-visual-harness.js` 默认 Edge，云端可显式指定 `CF7_SETTINGS_BROWSER_PATH`，不能把 Node 结果当作 WebView2/AVM1 或角色关机后冷读证据。

<a id="打击伤害数字生产路径"></a> **打击伤害数字生产路径**：AS2 发逐段事实，C# `HitNumberRuntime` 独占 reducer/布局，`HitNumberOverlay` 绘制；不经过 V8，也无 Flash renderer fallback。
`off/balanced/total/classic/detail`、共享行上限（`0` 为无限）与治疗独立聚合见 [统一表现 ADR](../docs/战斗数字统一表现管线-ADR-2026-11-05.md)。
暂停态 `hit_number_ledger` 分页只读逐段账本并报告溢出；设置中的实时弹幕沙盒不共享真实战斗状态。布局/性能回归见 [专项 harness](../tools/hit-number-visual-harness/README.md)，合成门不代签打击感与真实目标归属。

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
| `list` | 列出各槽的状态、可编辑版本及可用历史。旧档预览不发布新版本 |
| `delete` | 按选中的槽号和 `saveToken` 提交删除状态。保留旧档及备份 |
| `rename_slot` | 修改 Host 权威槽位显示名；允许重名，空串恢复跟随角色名，不修改物理 `slotKey` |
| `load` | 存档操作 |
| `undo_edit` | 按槽位、编辑凭证和当前内容核对上次编辑，成功才恢复编辑前的存档 |
| `load_raw` | 读取存档原文供诊断 |
| `history_list` | 核对当前角色和可恢复版本，返回所选槽位的历史列表与限时凭证 |
| `history_restore` | 凭列表凭证和序号恢复。提交前重验当前版本与所选历史，成功才返回新版本 |
| `save` | 按打开编辑器时的 `saveToken` 核实当前版本，校验业务字段，成功才返回新版本 |
| `export` | 存档导出 |
| `import_start` | 导入预检 |
| `import_commit` | 导入提交 |
| `logs` | 打开日志 |
| `open_saves_dir` | 打开存档目录 |
| `diagnostic` | 导出诊断包 |
| `audio_preview` | 音频预览 |
| `log` | web→host 日志回写（免回执、512 截断、1s/20 条节流） |
| `config_set` | 用户偏好写入 |
| `fontpack_status` | 字体包状态；逐文件返回 `verificationState` |
| `fontpack_install` | 字体包安装；成功项返回同字节验证状态 |
| `fontpack_cancel` | 字体包取消 |
| `repair_detect` | repair 检测 |
| `repair_apply_manual` | repair 人工应用 |
<!-- launcher-bootstrap-command-registry:end -->
`config_set` 只写白名单。启动前门的 attempt/slot/displayName/backup/reveal、durable/SceneReady、catalog 与 exact retry 边界见 [AS2 → Web 迁移护栏](../agentsDoc/as2-web-panel-migration.md)。
`bootstrap_reveal_ready` 不代签 `s:1|ga:<attemptId>`，重建前核实旧档，在新角色首存成功时替换，旧 SOL 只读。
字体包的联网检测、HTTPS 白名单与字节、ETag、WOFF2 校验见[字体目录](../fonts/README.md)。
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
| `stage-film` | 军阀前线基地第三图拾取资料后播放 [AS3 时间轴 SWF](../tools/stage-motion/README.md)（#43）。由 Host 按面板实例收口 | `modules/stage-film.js` |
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
| `cf6-highway` | minigame | `modules/minigames/cf6-highway/cf6-highway-panel.js` |
| `intelligence` | 业务 Panel | `modules/intelligence-panel.js` |
| `meridians` | 业务 Panel | `modules/meridians-panel.js` |
| `arena` | 工作台 | `modules/arena-panel.js` |
| `team` | 工作台 | `modules/team/team-panel.js` |
| `tasks` | 业务 Panel | `modules/tasks/task-panel.js` |
<!-- launcher-panel-registry:end -->
- `modifier` 是独立原生浮窗，不注册普通 Panel、不申请面板暂停；尺寸、素材和文本输入边界见 [修改器合同](../docs/修改器-Web迁移-施工与验证-2026-11-01.md#01-当前原生界面修订2026-11-09)。
- Host 拥有 open/admission、实例与导航，AS2/领域服务拥有业务写；Web 只消费授权 snapshot。迟到回包不能关闭 replacement，关闭/重绑不能解除未知写锁。
- NPC 资格、整数报价、Team active instance、LoadoutPicker、装备调制的有效等级/容量与结果 snapshot 数量见 [迁移护栏](../agentsDoc/as2-web-panel-migration.md#authority-core)，UI 布局/交互见 [UI System](../agentsDoc/workbench-ui-system.md#ui-core)。
- 素材工作台从“其他 → 工具”进入，仅当前实例可调用固定 Python 内核，候选图片限定 `asset-workbench.local`；旧 `icon_bake` 及旧烘焙菜单已退役。
- Reward Inbox 与关卡结算保留业务操作及结果凭据。受保护保存只有在 Host 确认后才完成。未知结果用原请求查询，不从列表或剩余数量推断。关闭、返回与奖励恢复见 [关卡结果 ADR](../docs/关卡结果与基地结算-CSharp-Web-ADR-2026-08-27.md)。
- `CF7_REWARD_ROOT_ADMISSION=0` 只关闭新 root admission，查询/恢复继续；完整回退须配套经验证的 AS2 `CLAIM_ROOT_ADMISSION_ENABLED=false`，不能只切一层。
- `settings` 使用全屏 bootstrap shell；常用/画面与战斗/键位/界面与音频共用 terminal token。新公开字段同步白名单与本页偏好表，高级表达式和 raw 命令按 save 写处理。
- 设置写的 timeout、`DeliveryUnknown`、malformed success 形成跨关闭/重绑 latch，只能由锁存后权威 snapshot 解开；preview 租约保留首次基线，半应用/半恢复不能伪报成功。细节见 [设置权威合同](../agentsDoc/as2-web-panel-migration.md#authority-core)。
- 镜头预览消费 AS2 `cameraPreview`；Agent Runtime 的 `settings_camera_preview` 只是观察目标，不授予 Flash pixels/input 或应用设置。战斗数字沙盒独立状态/虚拟主机，关闭或重绑时释放资源。
- 合成持有量、嵌套配方定位、采购联动与战备箱前提见 [合成 ADR](../docs/合成工作台-持有量标记采购联动-P1-P4-ADR-2026-08-17.md)，不得把导航指引伪装成自动移动装备。

Minigame 分域合同：[lockbox](web/modules/minigames/lockbox/README.md)、[pinalign](web/modules/minigames/pinalign/README.md)、[gobang](web/modules/minigames/gobang/README.md)、
[blackmarket](web/modules/minigames/blackmarket/README.md)、[warlord](web/modules/minigames/warlord/README.md)、[cf6-highway](web/modules/minigames/cf6-highway/README.md)。
`blackmarket` 保持 dev/shadow-only、零生产写入；可选 O1 只读观察不能自动重试/关闭或修复。`warlord` 仅测试入口暴露，AS2 独占 GameStage 生命周期，handoff 有界且 duplicate 不重建，状态见 [基础闭环](../docs/军阀-基础闭环施工交接-2026-09-05.md)。

## 存档编辑与诊断

Flash 启动时由 `FlashStorageEnvironment` 根据实际 Roaming AppData 选择 `CF7FlashNight/flash-temp`，完成写入、刷盘、改名与读回探针后，仅设置 Flash 子进程的 `TEMP/TMP`；启动失败保留明确日志，不修改用户环境变量。启动日志和诊断包的 `flashStorage` 记录父进程环境、实际存档根、已准备的 Flash 临时目录和可用空间。空间信息用于诊断，不以任意容量阈值阻断游戏；网络重定向仍需相应环境的真实 Flash 验证。

[JsonSaveStore](src/Save/JsonSaveStore.cs) 持有 `saves/slots-v1/.writer.lock`。每次发布都核对版本与旧内容，走同目录临时文件、刷盘、条件替换和读回。中途失败须先核对原请求与上一版。退出前排空写入，写锁不可被第二个进程接管。

旧版不认识新写锁，仍会写顶层 `saves/<slot>.json`。新版将它作为旧来源保留。出现旧端写入、来源冲突或版本不配套时，先关闭各端并保全完整 `saves/`、两端 SOL、设置记录和有关配置，再依照[恢复说明](docs/save-handoff-recovery.md)使用支持同一协议的版本处理。请勿在原安装上降级继续写。

编辑器提供简易设置、原始编辑、差异对比与搜索。字段展示由 [archive-schema.js](web/modules/archive-schema.js) 定义。Host 经 [ArchiveTask.Maintenance](src/Tasks/ArchiveTask.Maintenance.cs) 校验外部内容，拒绝客户端提供的 `_store`，核实目标版本及活动书局。
简易模式的系统卡片仍是迁移期可发现性补偿，不代表 Audio 平台验收。旧 `AudioTask.SetToastSink` 当前只是兼容 no-op，不能声称会弹出音量提示。事件起因、现役边界和退出条件见 [音频迁移期存档编辑器事件记录](../docs/launcher-save-editor-audio-migration-incident-2026-04-28.md)；高频 README 不保存事故时间线。

[Profile Log v2](src/Guardian/LogManager.Rolling.cs) 的每秒采样与诊断事件经有界后台队列落盘。当前会话接近 12 MiB 时，在同一目录先写出含身份信息和近期完整行的至多 4 MiB 副本，再原子替换原路径并继续追加。

启动时按目录 32 MiB 和 10 份会话的预算裁剪历史，预留活跃文件和滚动副本空间。文件被读者锁定时先保留旧文件，记录丢弃并退避重试。检查 `session_end.rollCount`、`droppedAfterCap`、`drops` 和 `packager_tail_gap.truncatedBytes`，区分滚动省略、写入丢失与导出裁切。保留的尾部可以诊断故障，存在缺口的整局不能作为严格 A/B 证据。

[DiagnosticPackager](src/Diagnostic/DiagnosticPackager.cs) 响应显式 `diagnostic` 命令导出 `logs/diagnostic-*.zip`（fail-closed 拒绝 reparse point）：
有界回收 `logs/perf-sessions/*.jsonl`（最近两份、单份 4 MiB 尾部，裁尾时保留 session_start 和 session_header 并累加 packager_tail_gap；优先扫描 64 KiB 前缀，必要时在单局限额内从省略段找回迟到的身份行）、`logs/focus-trace/*`、`logs/webview-failures.jsonl[.1]`，
以及 `tmp/swf2es-dev/profile/` 顶层 `projector-*.log`（最近两份，每份 2 MiB，保留前 64 KiB 内的 profile-anchor 和 dev-settings 以及最近完整行）与路径脱敏后的 `failure-*.log`（两份各 256 KiB 尾部）至包内 `logs/swf2es-dev/`（排除 `saves/`、`SharedObjects/`、`other-objects/` 与 `webview/` 缓存）。
[WebViewFailureReportCollector](src/Diagnostic/WebViewFailureReportCollector.cs) 另按扩展名白名单与数量/时效/体积上限收集 `webview-failures/` 下的 Crashpad 报告与 `manifest.json`，覆盖 Evergreen、Fixed WebView2 的 `fixed-<Version>`（及现存 `fixed-*`）目录和 `tmp/swf2es-dev/profile/webview/EBWebView/Crashpad` 显式例外。
离线剖析与对比使用零依赖 CLI [`tools/profile-analyze/`](../tools/profile-analyze/README.md)（`summarize` / `compare` / `inspect-zip`），只读解析 `logs/perf-sessions/*.jsonl` Profile Log v2、按 `CF7_PROFILE_*` QPC 锚点关联 `projector-*.log` 并直接审阅诊断压缩包。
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

入口/参数/启动阶段、配置/偏好、Bootstrap/Panel 注册表、测试分区/工具链、跨层协议或发布闭包改变时，同步本页对应真源摘要。
发布收据、动态计数、runId、截图与事故时间线进入专题 ADR 或历史证据，不回填高频 README。
PowerShell 先切换 UTF-8，再运行 `node tools/validate-doc-governance.js` 与 `git diff --check`。

统一奖励暂存是共享收纳的内部来源；权威与恢复见 [暂存 ADR](../docs/统一奖励暂存与非阻塞领取-ADR-2026-09-11.md)，共享入口与既有证据见 [施工方案](../docs/暂存物资并入共享收纳工作台-调研与施工方案-2026-09-12.md#10-共享收纳施工记录)。

### Fixed WebView2 staging cache

直接 producer 使用 `launcher/build-runtime-candidate.ps1 -WebView2CacheDirectory C:\cf7-w2`；其缺省为 `<projectRoot>\tmp\w2`，不同于上文开发编排器的 LOCALAPPDATA 默认。独立 staging 用 `tools/stage-fixed-webview-runtime.ps1 -CacheDirectory C:\cf7-w2`。
CAB、临时下载、解压树、锁定文件和目标 chunks 都受 240 UTF-16 路径预算约束；深目录传短缓存，拒绝非法名、网络根、路径交叠、重复 lock entry 和 reparse 祖先。
缓存不自动迁移，也不修改系统长路径设置；pinned CAB hash、完整文件清单、逐件 hash、Microsoft 签名、版本及 chunk hash 均继续校验。
