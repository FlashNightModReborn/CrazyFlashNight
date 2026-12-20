# CFN-501 最小 Windows 接手

## 当前证据状态

本分支为源码候选，**NOT_DEPLOYED / WINDOWS_PENDING**。云端完成 portable tests、负控、topology 和 Windows 目标交叉编译；没有在 Windows 运行 Host tests、FP20 或物理输入。准确 source/tree 与执行状态见同目录 [CLOUD_EVIDENCE.json](CLOUD_EVIDENCE.json)。

本入口仅供已获授权的空闲 Windows 开发机执行；当前云端任务没有连接或预约机器。不得从此文直接触发正式 Runtime 列车、合并 main、关闭 #501 或启动 #497 二期。

## 1. 无人值守部分：源码与完整 Host 回归

在完整物化且干净的候选检出中操作，保留 frozen base，核对 HEAD 等于 Draft PR 的最终 head，避免夹带 main 后续并行修改。机器使用仓库 `global.json` 的 **10.0.300** SDK 与现役 Node；不要改机器全局 SDK 策略。

先跑既有 canonical entry，串行 xUnit 不可绕过：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File launcher/tests/run_tests.ps1 `
  -ResultsDirectory .\tmp\issue-501\full-host
```

全量回归可能超过一小时；它不计入人工注意力预算。若先做定向排障，仍使用同一入口：

```powershell
$cf7Filter = 'FullyQualifiedName~UserReturnActivationTests|FullyQualifiedName~PhysicalReturnGestureTests|FullyQualifiedName~AppActivationStateTests|FullyQualifiedName~OverlayPositionSyncTests|FullyQualifiedName~BootstrapRevealCurtainTests|FullyQualifiedName~GameLaunchFlowFrontdoorBgmTests|FullyQualifiedName~WindowManagerFocusRestoreTests|FullyQualifiedName~WindowManagerPassiveRevealTests|FullyQualifiedName~NativeHudInputRoutingTests|FullyQualifiedName~R4RetirementZeroCallTests'
powershell -NoProfile -ExecutionPolicy Bypass -File launcher/tests/run_tests.ps1 `
  -Filter $cf7Filter -ResultsDirectory .\tmp\issue-501\focused-host
```

保存命令、退出码、TRX、实际执行/skip 数、串行策略日志和源码身份。定向成功不替代完整 Host；桌面不可用导致 skip/失败不算通过。UserReturnActivationTests 的真实 HWND/WndProc 路径仍使用 fake 激活 API，不等同物理输入。

## 2. 构建并只启动显式隔离候选

沿既有开发候选流程，不复制 DLL 到根 runtime，不编辑 manifest/consensus：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File automation/dev.ps1 `
  -ForceBuild -BuildOnly -CandidateLeaf cfn501-r6

$cf7Candidate = (Resolve-Path .\tmp\runtime-candidates\v2\cfn501-r6).Path
```

leaf 已存在时换一个新的短叶名，不删除/覆盖旧不可变候选。记录 producer 输出的实际 source/tree、build identity、payload closure、Core path/hash 与 native inventory；本文不预填未构建的 identity。默认 WebView2 构建缓存按当前 dev.ps1 的 `%LOCALAPPDATA%\CF7\w2`，必要时用其既有参数指定短路径。

只为测试子进程启用现役焦点诊断，保留并恢复调用方环境：

```powershell
$cf7PriorFocusTrace = $env:CF7_FOCUS_TRACE
try {
  $env:CF7_FOCUS_TRACE = '1'
  powershell -NoProfile -ExecutionPolicy Bypass -File automation/start.ps1 `
    -CandidateRoot $cf7Candidate
} finally {
  $env:CF7_FOCUS_TRACE = $cf7PriorFocusTrace
}
```

`start.ps1`/`dev.ps1` 没有 `-IsolatedSlot` 参数。使用现役 `tools/cf7-agent/harness-cli.js` 的 `save-list`/`save-clone` 准备新的 `cf7_agent_501_*` 槽，clone 参数为 `fromSlot`、`toSlot`；先按工具自身帮助确认 JSON 命令格式，禁止覆盖真实玩家档。随后从产品前门手工进入这个明确的隔离槽。

不要用 `--agent-harness` 或后台 probe 的成功替代本单物理激活；`-UnattendedSlot` 有冻结 allowlist，不能把任意临时槽塞进去。不要测试真实玩家存档写入。

## 3. 约一小时代表性人验

准备同一显示器/DPI、同一 SWF/资源、相同测试槽来源。旧候选可用时先保留旧 identity 和 trace，再跑修复候选；不要为了取得 baseline 把工作仓切回去后覆盖正在运行的候选。

| 注意力预算 | 旅程 | 必须观察 |
|---|---|---|
| 0–10 分钟 | baseline 点击开始，立即切任务栏/QQ；后台完成 reveal；外部窗口最小化/关闭后尝试返回 | 原事故是否复现；同刺激 trace；未复现明确记 NOT_REPRODUCED，不能伪称负控成立 |
| 10–25 分钟 | 候选外部返回：世界视口与 fallback Native HUD；左/右/中/X 键；快速双击；释放移出窗口；L/R chord | 首完整手势只激活、无业务；原始 Down/Up 对称；async mouse high bit 最终为0；R1 ready 后新完整点击正好一次 |
| 25–35 分钟 | 已前台连续操作、按住移动/攻击切出、Alt-Tab/任务栏返回、外部拖拽与 capture、原生系统菜单 | 正常点击不新增首击惩罚；不把旧 held/尾 Up/queued Down 当新业务；不抢外部前台，不卡按住 |
| 35–45 分钟 | 标题栏拖动、最大化/还原、X；最小化中加载及后台 reveal；锁屏恢复（有授权时） | 原生交互仍有效；后台 entry 无 Curtain shown；前台颜色/hold/fade与原来一致；主键交换设置可额外复核 |
| 45–55 分钟 | 打开/关闭 Web 面板、原生文本与 IME；前台跨屏/DPI；WGC renew/正常场景切换 | 文本 lease/焦点正常；Resize 不误恢复后台 HUD；有效 frame/scene/geometry、暂停/恢复与输入一致 |
| 55–60 分钟 | 正常关闭并归档 | 退出无孤儿进程/写入不确定状态；保存完整 trace、身份、失败和未测项 |

若机器只有单屏，跨屏/DPI 不得签成通过；WGC/device failure、系统动画关闭、capture timeout、worker/shutdown 等可由既有专项与自动回归补证，超出本机条件则列待补。不要为凑一小时删门。

一次快速第二击在 OS release、R1 reconcile 或取消 ACK 未完成前可能被安全拒绝；要同时记录这些阶段，区分协议尚未 ready 与额外丢击。不得用同步 LL→Flash audit 或自动 SetForeground 重试遮住延迟。

## 4. 同一会话证据链

沿 #103 格式保存 `logs/focus-trace/` 的 session、实际 build identity、时间、丢样计数与既有输入/退出采集。重点关联：

1. physical edge 的 flags/time/point/button；只有真实操作者实验才标物理。
2. `activation.user_return` armed → attempt/rejected → released，及可用 mouseId；目标框外/非左键 id 可能为空，需用原始字段关联，不能补造 id。
3. `activation.window_message` 的 WM_ACTIVATE/WM_NCACTIVATE/WM_MOUSEACTIVATE/WM_NCLBUTTONDOWN/WM_ACTIVATEAPP，以及 raw/presentation/exact foreground 的区别。
4. 同 root/receiver/owner/thread、GUIThreadInfo capture/menu/move-size，SetForeground attempt/result/reason；返回 true 不代替真实归属与输入准入。
5. 原始 Up 放行后 OS 鼠标高位回0；R1 epoch/cancel ACK/reconcile；首击没有任何 world/HUD intent，后续新手势才有 accept/result。
6. `reveal.curtain_attempt`、shown/hide_dispose/dispose 与 attempt/generation，Bootstrap retirement、当前有效 frame/scene、WGC/capture recovery/暂停状态。

日志缺边沿/有丢样时不能把“没看到 shown/业务”当作零创建/零消费证明。不得记录外部窗口标题、聊天内容或玩家敏感数据。本候选只增加诊断启用时的结构边沿，不增加持续高频日志。

## 5. 否决条件与后续状态

任一项出现立即保留证据并否决该候选：

- 首击触发移动/拾取/射击/开面板/HUD command，或旧 Up/queued Down 在新 epoch 下提交。
- 已前台合法操作额外吞击，世界或 HUD 只在第三击以后才能恢复，且无法由尚未完成的 ACK/neutral 解释。
- 首对 Down/Up 后 OS mouse held 或 world await-release 长期残留。
- 无真实返回、外部 capture/menu/drag、锁屏、worker 或 shutdown 时主动抢焦。
- 标题栏、X、任务栏、文本/IME、前台揭幕、WGC/DPI、暂停/恢复、退出或存档合同回归。
- 为通过而放宽 topology/R4、来源/代次、取消 ACK、exact foreground 或 FP20 disabled/source 资格。

OS 拒绝单次激活且始终没有业务泄漏，可以记录为安全拒绝；新完整手势或原生任务栏返回可再尝试。不能用轮询强制激活补救。

云端交付后 #501 保持 open，转本机验收并移除 linux-dev；不加 runtime-release。达到候选 Windows 条件后仍需另外授权正式 Runtime 流程及正式入口同刺激复验，才讨论 #103/#501 事故闭环。#487/#497 不随本单自动推进。

## 云端证据复跑

在 Linux 或开发环境的同一检出执行，不下载 SDK、不连接 Windows：

```bash
python3 docs/reports/CFN-501/run-cloud.py \
  --dotnet /absolute/path/to/dotnet \
  --out /absolute/fresh/path/outside-checkout \
  --cross-build
```

输出必须全新且在检出外。脚本直接链接生产文件，复制现役串行 xUnit 配置，校验 exact SDK、输入哈希、portable TRX、baseline 负控、topology 和可选交叉编译。它不会运行 Windows Host assembly，不构建/晋升正式 Runtime。
