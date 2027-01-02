# `tools/profile-analyze`

零依赖 Node.js 离线性能剖析分析 CLI，用于解析 CrazyFlashNight **Profile Log v2**（`logs/perf-sessions/*.jsonl`）、关联 `swf2es` 侧车日志（`projector-*.log`），以及直接审阅 `DiagnosticPackager` 导出的诊断压缩包。

- **运行环境**：纯 ESM + Node 内置模块（`node:fs` / `node:path` / `node:readline` / `node:zlib` / `node:test`），**零 `npm install` / 零 `node_modules`**，同时兼容系统 Node `v20.12.2` 与 Node `24.x`。
- **只读与零 PII 边界**：仅读取日志文件并输出脱敏统计，绝不读取存档或修改任何运行文件；对异常/自由文本中的用户目录路径默认做 `<USERPROFILE>` 脱敏。

---

## 命令速查

### 1. 单次会话摘要（`summarize`）

```powershell
node tools/profile-analyze/index.mjs summarize logs/perf-sessions/<session>.jsonl
node tools/profile-analyze/index.mjs summarize logs/perf-sessions/<session>.jsonl --projector tmp/swf2es-dev/profile/projector-1234.log
node tools/profile-analyze/index.mjs summarize logs/perf-sessions/<session>.jsonl --json
```

- 省略 `--projector` 时，自动按 `runId` 在同目录、`../swf2es-dev`（诊断包结构）及 `../../tmp/swf2es-dev/profile`（源码工作区结构）发现匹配的 `projector-*.log`（可用 `--search-dir <dir>` 追加搜索目录）。
- 也可直接传入目录，自动选取最新一份 `perf-sessions/*.jsonl` 并关联匹配的 `projector-*.log`。
- 将双流对齐到统一的 QPC / `tMs` 单调时间轴：核验 `qpcOrigin` / `qpcFreq` / `runId`，对缺锚点（`missing_anchor`）、时钟漂移（`> 500 ms`）或 UTC 回调显式告警。
- 输出 5 段诊断报告：
  1. **Session Header & Identity**：`runId`、`runtimeMode`、`backendMode`、`compositorRoute`、`buildIdentity`、`payloadClosureHash`、`flashPlayerIs64Bit`、`directVisualCombatFxSuppressed`、`dev-settings`（`imageDecoding` / `deProfile` / `skipUnchanged`）、截断与丢弃计数（含 `packager_tail_gap`）。
  2. **Startup & Teardown Spans**：启动阶段耗时、`help_surface` / `intel_surface` / `web_overlay`（含 `_webView.Dispose()` 孤儿 `begin` 检测）/ `world_compositor`（`stop_capture`）卸载耗时及 Projector 关停回执。
  3. **Frame & Compositor Pacing**：严格按 `gate=ready` 统计整体与首尾 20% 的 FPS 与 `maxFrameMs`（P50/P95/P99/Max、`>=67ms`、`>=100ms`、`longFrames`）；合成器 `worldGapAvailable`、`longestNoNewWorldMs`、`sessionLongestNoNewWorldMs`、`excess67MsTotal`；Top 10 最慢帧及 Wave 2 AS2 v3 六桶子系统拆解（`taskMs` / `unitsNavMs` / `sceneWaveMs` / `betweenMs` / `fxFlushMs` / `renderIdleMs`，兼容 `worst*` 别名与 `as2GameFrame`，严格校验 6 桶完整性及精确求和 `sum === maxFrameMs`）。
  4. **Memory, Resources, Audio & Storage**：Core / Player / WebView2 进程树（含 Wave 3 W3-1 `core`/`player`/`unknown` 归属拆分、同时刻叠加峰值与严格字节守恒校验）与全机内存起止/峰值/线性斜率（MiB/min）、GDI/USER 句柄、CLR GC gen0/1/2、`AudioV2` 被动计数、Projector 已解码位图、`first-use` 解码尖峰（`>33ms` / `>100ms`）与 W3-4 `lateDecodedObserved`/`lateDecodeHookedCalls`/`lateDecodedBeforeHook`/`lateDecodedUnwrappedDelta` 消歧计数、`DevStorage` 慢读写尖峰与读错分离。
  5. **Stall, Freeze & Flight Recorder**：`freeze_probe` RTT、Win32 `HIWORD(GetQueueStatus)` 标志解码、脏区、`sessionDrift` / `rawNotificationDrift`、`stale_enter`/`stale_exit` 配对、Wave 3 W3-2 被动遮罩/定时器/转场字段（`recoveryCoverAgeMs` / `lastCompositorTickAgeMs` / `recoveryDemand` / `transitionActive` / `transitionPhase` / `lastTransitionTimerTickAgeMs`），以及 `flight_recorder_dump` 全部回放片段解码。

### 2. 成对 A/B 对比（`compare` — 面向 `#609` T1 / T2 / T5）

```powershell
node tools/profile-analyze/index.mjs compare armA.jsonl armB.jsonl
node tools/profile-analyze/index.mjs compare armA.jsonl armB.jsonl --projectorA a.log --projectorB b.log --strict --json
```

- 核验两臂的 `runId` 独立性、`dev-settings` 回执、`imageDecoding` / `imagesAtUse` 一致性、`buildIdentity` / `compositorRoute` / `webViewVersion` / `gpuPreferenceMode` 受控变量一致性与混杂变量检测。
- 输出内存峰值与斜率、`gate=ready` 帧率与最慢帧、`longestNoNewWorldMs` / `excess67MsTotal`、`first-use` 解码尖峰、`DevStorage` 慢 I/O 及冻结事件差值。
- `--strict` 只放行 `VALID`（退出码 0）。`WARN` 和 `INVALID` 均返回 2，参数、文件或解析执行错误返回 1。不传此选项仍可查看报告。JSON 中的 `valid` 表示没有硬错误，自动化验收请读取 `strictValid`。
- 整局缺失 `session_end` 或最终丢弃计数、截断、`packager_tail_gap`、序号缺失/断档/倒序/重复、混入其他会话、坏行或已知丢包均为 `INVALID`。Core 和 Projector 的截断标记分别计数。即使侧车保留了启动锚点、配置、关停快照和正常退出回执，只要有缺段也会拒绝整局比较。滚动保留的尾部可供 `summarize` 和 `inspect-zip` 排障。FP20 无需 Projector 侧车。
- `processTreeIntegrity` 记录同次快照中可确认的进程树冲突。若 Core、播放器或 WebView2 下挂有 Windows 引导链（如 `wininit.exe` → `services.exe`），或新日志的 `treeCoverage` 损坏、快照不完整，则判 `INVALID`，不输出该局整树、WebView2 与普通子进程的统计。Core 和播放器仍可单独排障。旧日志无法排除其他形式的 PID 复用。
- 新日志的 `pruned*` 统计每次快照裁掉的分支根节点，跨快照累加。已排除的系统、会话、身份和时间不符的分支不影响判定。无法验证身份的分支（`prunedUnverified`）会提示 `WARN`。
- 两臂分别给出 `readyByScene`（采样窗口数、覆盖帧数、有效毫秒、加权 FPS、各 AS2 档位时长）与 `resolutionTimeline`（实际呈现尺寸及切换时刻，末段无下一次切换则时长为空）。`scene` 只在本局内标识场景，需另核对地图、波次、存档与操作。`maxFrameMs` 是采样窗口中的最慢帧，`excess67MsTotal` 是整局累计超额间隔，包含非战斗区间。
- 动态分辨率、场景档位变动、单场景有效时长差同时超过 1 秒和较短臂的 10%、系统初始可用内存差覆盖最低点差异等会提示 `WARN`。这些是对照风险提示，不能用来推断因果。解码次数只覆盖已挂钩调用。缺少关停位图快照的旧日志可能遗漏最后一段，也会提示 `WARN`。

#### 2.1 只改变主片帧源

```powershell
node tools/profile-analyze/index.mjs compare wgc.jsonl gpu.jsonl --projectorA wgc.log --projectorB gpu.log --frame-source --strict --json
```

- 默认 `compare` 保留同路线检查。只有显式 `--frame-source` 才允许同一 swf2es 0.1.75 构建的一侧为 WGC，另一侧为 GPU 直送，顺序不限。不同解码策略、画质档位、抗锯齿请求、输出尺寸或实际后处理配置均不能通过。原有日志完整性、时间锚点与环境检查仍生效。
- 每侧核对 Core 的 `session_header`、Projector 主机头、`profile-anchor`、`dev-settings` 与实际 `compositor_timing`。WGC 需要捕获启动及实际消费。GPU 需要 `sourceMode=6`、`gapRoute=2`、正数 GPU 消费与新帧，并且 WGC 会话尝试、取帧和消费均为零。缺少上述必要回执、混用、失败或回退均拒绝。旧 DComp 直显不属于 GPU 供帧对照。
- `gpuRoot` 记录隐藏播放器的实验拓扑。普通同路比较不得混用可见和隐藏版本。WGC 与隐藏 GPU 比较标记 `frameSourceComparison.includesTopologyChange=true`，这组差异同时包含窗口拓扑变化，不能只归因于纹理传输。
- 同路比较严格检查主片时钟 `rootPace`、原生调度 `gpuPacing`、诊断开关 `paceStats` 和隐藏控制器 `rootController`。历史 75d 未声明这些字段时标成 `unreported`，历史双方仍可比较。早期第三代允许双方都未声明控制器。字段残缺、未知值或与播放器回执冲突会导致判定无效。
- 显式 `--frame-source` 允许隐藏 GPU 专用的时钟、原生调度及控制器差异，并将变项列入 `frameSourceComparison.changedControls`。两侧诊断开关仍须一致。含变项的结果不能单独归因于纹理传输。若有 `gpu_pacing` 记录，核对模式与标志位，只保留批次数和模式，不从配置推断实际呈现。
- 仅 `--frame-source` 按首次有效呈现区分预热与后续画布。Projector 可能在欢迎页先报告 1024×576，隐藏主片在游戏期仍会报告 `visible=false`，不能用可见性筛选。要求 QPC 对齐、时钟稳定和三份时间依据齐全，取最早的已确认画质、合成就绪、准入逻辑窗口起点，并为时钟偏差留余量。更早的已加载探针列在 `frameSource.warmup`，仍核查身份和帧源。缺少首屏后有效探针不能通过。`pacing.projectorPhaseProfile` 保留全部已加载记录，默认同路比较继续使用原口径。
- `header.frameSource` 和比较结果 `armA.frameSource`、`armB.frameSource` 含原生计数峰值、生产者最后上报、画质和缺口。计数峰值不跨重建求和，不能当作每秒新画面数。`VALID` 仅确认上述记录可比，地图、波次、相同初始状态、真实出图显卡与画面仍须单独核实。
- `frameSource.tail` 记录最后一条合成样本及其距会话结束的时长。若观察到 `currentNoNewWorldMs >= 2000`，随后未在同会话同路径的就绪样本中确认世界新帧计数增加并恢复供帧，比较至少为 `WARN`，`--strict` 返回 2。正常退出、HUD 重复呈现和 `sourceFailures=0` 均不能证明此后恢复。未观测的尾段不计作停供时长，警告不判断是正常暂停、故障还是其他原因。

### 3. 直接检查诊断压缩包（`inspect-zip`）

```powershell
node tools/profile-analyze/index.mjs inspect-zip logs/diagnostic-slot-20261231.zip
node tools/profile-analyze/index.mjs inspect-zip logs/diagnostic-slot-20261231.zip --session <name.jsonl> --json
```

- 内置纯 Node ZIP Central Directory + `node:zlib` 解压读取器（无外部进程、无临时目录、含路径穿越与单条目 64 MiB 解压上限防护）。
- 自动读取 `meta.json`、清点包内 `perf-sessions/*.jsonl` / `projector-*.log` / `failure-*.log` / `webview-failures/manifest.json`，并按 `runId` 关联输出完整五段报告。

---

## 运行单元测试

```powershell
node --test tools/profile-analyze/profile-analyze.test.mjs
```
