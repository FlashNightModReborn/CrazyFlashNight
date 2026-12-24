# CFN-526 本地 Agent 接续与独立回退

日期：2026-12-23，Asia/Shanghai。工单：`CFN-526-SWF2ES-CONSUMER-QUALIFICATION-PRO-R0R6`。
领取冻结基线：`2065e89fcb9cc604909cf5cbd7c1443b0edd8b40`。
这是候选验收入口；不得据此合并、promotion、制作正式每日包、上传 Steam、关闭 #526 或启动 #497 第二期。

## 1. 准备与证据归属

在独立候选 checkout 中工作，记录候选 SHA、`git status`、Windows 版本、精确 .NET/Node/WebView2/Edge 版本及 GPU/音频设备。
使用 `global.json` 锁定的 .NET 10.0.300，不修改锁文件绕过工具链约束。先读仓内 AGENTS 和现役 Launcher/Web 验收约定。
所有新结果、WebView2 profile、私有 AOT 缓存放 checkout 和游戏安装目录之外。不要使用真实玩家 profile 或真实存档作故障注入。

建立互不覆盖的目录，例如：

```powershell
$candidateEvidence = 'D:\CFN526-private\candidate-run-01'
$syntheticCache = 'D:\CFN526-private\synthetic-cache'
$edgeExecutable = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
```

Windows 实测 Node 24.24.0，工具最低要求 22.18。两个 PowerShell 验收入口会从 PATH 选择合格的 node.exe，也可用 `-NodePath` 指定绝对路径。
手工调用 node 和 npm 前请在当前进程选好同一版本，并用 `node --version` 核对。Node 20 不满足这套工具的加载要求，无需更改全机设置。
在 `tools/stage-motion`、`tools/bookshelf-original-runtime`、`tools/swf2es-consumer-qualification` 分别执行 `npm ci --ignore-scripts --no-audit --no-fund`。
全量 Launcher 用例还依赖 `tools/cf7-balance-tool`，发布策略的指引浏览器门依赖 `launcher/perf`，两处也按锁文件执行同一命令。
不要安装浮动 latest。语料准备只下载固定公开合成归档：

```powershell
python tools/swf2es-consumer-qualification/prepare-corpus.py --cache $syntheticCache
powershell -NoProfile -File tools/swf2es-host-qualification/run-native-qualification.ps1 `
  -EvidenceRoot $candidateEvidence -BrowserPath $edgeExecutable -CorpusCache $syntheticCache
```

入口实际执行源资产门、真实 Host 全量 C# 测试、原有发布策略测试、过场浏览器、Node/Chromium 语料、离线及生命周期切片。
它不生成发布资格，不操作商业资产，不调用 promotion。语料中已知 FAIL 仍返回非零；先读首分歧，不能把非零改成 PASS。
PowerShell 总入口与进程树采样器已在 Windows 复跑。实测结果和限制见[本机记录](windows-qualification.md)。

## 2. 先运行已有正式门

`launcher/tests/run_tests.ps1` 必须全量通过。入口先 restore，再经 `tools/run-focus-sol-recheck.ps1 -Phase integration -Canonical` 调用，采集真实输入时刻、测试窗口与独立 TRX。
只复跑该步时传入全新的 `-ResultsDirectory` 绝对路径。避免与交互游戏、编译器窗口及 opt-in WebView2 并跑。输入保护取消时保留原日志并在空闲窗口重跑，不能手填输入值。
运行 `tools/test-runtime-release-policy.ps1`；新的两个消费者校验不能被 `Skip` 或测试清单绕过。
在 `tools/cf7-packer` 安装锁定依赖，构建 core 后运行 `swf2es-release.test.ts`、`daily-selection.test.ts`、`windows-daily-package.test.ts`。
前两套云端通过；Windows 每日 ZIP/安装的 39 项在云端明确 skipped，必须由本机补齐。

新的 post-copy 校验要求过场四文件、17 个 SWF 以及 CF1 AOT 五文件均与源清单匹配。漏 WASM、字节损坏、额外私有 AOT、置换 manifest、替换 CF1、符号链接都应拒绝。
可制作**隔离候选目录**进行既有构建/字节闭包验收，但不得发布或替换玩家正式运行包。

## 3. 现役过场：相同 17 部资产的两版本对照

先跑冻结 0.1.63，再跑候选 0.1.66。使用相同 SWF hash、分辨率、输入轨迹和硬件，不同时开多个性能采样浏览器。
云端已完成真实 Chromium/软件 GL 切片；它不替代 WebView2、真实 GPU、声卡和 Host 共享 buffer。

|场景|通过判据|失败处理|
|---|---|---|
|16 AS2 + 1 AS3 自然结束|精确 frame/tail；自然完成由真实播放报告；AS3 流式轨与尾段不截断|记录首片、首帧与事件；不得用定时完成替代|
|透明/预乘 alpha、阴影、mask|实际 Host 合成中无黑边、遮罩丢失或前后景错层|保存同帧截屏及 raw RGBA；不要先改容差|
|跳过、停片、加载中切片、取消/断线|旧 session 不再完成或写入，新实例至多一次进入，暂停租约释放|记录事件顺序，先回退消费者|
|首帧前故障与首帧后故障|前者按现役策略回退；后者禁止静默重播整个剧情|注入资源丢失/坏 hash/播放异常，逐项保留结果|
|对白、前后场、暂停与失焦|CF7 现役权威控制恢复；音量、BGM 与输入无双重权威|不得加新的主暂停或奖励写入|
|预览面板|同资产 swf2es/Ruffle、暂停与单帧、换核和 force_close 清理；非准入影片只预览|不把开发预览完成当剧情完成|

本轮已在严格 CSP 下实际运行 17 片 AOT，并验证 AVM1/AS3 builtin 缺模块负控；生产过场仍保留 JIT 与现役 CSP。
AOT 的 builtin/playerglobal、动态模块和 `.log` 元数据均是闭包的一部分，不能只拷一个入口模块。
只有在 Windows 冷/热启动、包体、内存和开发成本对照有净收益后才另行选择 AOT，不默认删除 `unsafe-eval`。

## 4. 书架：公开 CF1 先验，再测合法 11 变体

运行 `tools/bookshelf-original-runtime/run-windows-qualification.ps1 -EvidenceRoot <另一全新目录> -BrowserPath $edgeExecutable`。
该入口的具体参数与边界以同目录说明为准。商业研究须显式加入 `-CollectionRoot <已安装合集> -AcknowledgeLocalLicense`，不能把测试注入的许可结果当真实 Steam 资格。

公开 CF1 的生产候选使用严格 CSP + 固定 AOT。云端已进入可交互教程、实际移动人物并检查 VM 按键状态；完整通关、Windows 手感/声音/右键/中文字体仍需本机实播。
按住方向键和组合键直接退出，**不给 keyup**，应在 destroy 前全释放。再测鼠标按住、Esc、Alt-Tab、暂停/恢复、快速重载及切后端。
延迟加载时移开焦点不能在加载完成后抢回焦点；旧 iframe 的 late ack 不得修改新 session，旧实例必须完成 teardown 或显式报超时。

CF1-cn 与 CF2/3/4/5/6 的 cn/en 共 11 变体，以既有 `MovieHashes` 为准。商业字节只从本机已获授权安装读取。
当前生产 swf2es 对 CF2–CF6 返回 `not_qualified`，保留 Ruffle 路径；此拒绝本身是应通过的负控，不是商业 swf2es 可玩认证。
本机私有 AOT 可执行成本评估：

```powershell
node tools/bookshelf-original-runtime/private-aot.mjs --variant=all `
  --collection-root="D:\SteamLibrary\steamapps\common\<existing-collection>" `
  --out="D:\CFN526-private\commercial-aot-run-01" --ack-local-license
```

不得将输入或派生代码上传、放入仓库/CI、随包分发或暴露给通用 Host 文件接口。
常规安装必须从真实书架准备流程检验当前 Steam 登录、合集所有权、DLC、安装、章节和语言；开发豁免单独记账。
真实账号切换或撤销后，旧 lease 的 manifest、movie、SteamID 和运行资源访问均应失败；旧实例停止，不自动切核续写。
UTF-16LE BOM 的 SteamID.txt/DLC 读取应使用已有合成正负控加真实本机准入；日志不能记录 SteamID 内容。

## 5. 存档与崩溃

Ruffle 原命名空间和原档不变；swf2es 使用显式独立命名空间。CF1 沿用公开本地章节身份，商业章节的身份由既有账号/开发仓库命名空间决定。
本轮不提供自动转换。任何未来转换只对副本进行，并须证明回退，不得覆盖历史原件。

使用专用 profile，依次验证：首次访问拒绝、首次 read 抛错后后续 set/remove 禁止、quota、静默拒写、空 bytes、clear/remove、重启、旧 writer 与旧 close、账号/章节/语言/后端隔离。
正常退出应等待已发起的音频 close，存储或 cleanup 失败必须进入错误结果；父侧超时移除只表示回收兜底，不是保存成功。
再用独立测试 profile 运行一次进程强制终止/系统重启，核对恢复值与失败提示。浏览器同步接受写入不等于物理落盘，本轮不宣称后者。

## 6. 性能、内存与观察开销

同资产每组至少十次打开/关闭，包含 CF1、实际子 SWF 和高价值 CF6 私有负载。每个方案分别跑不采样负控与 opt-in 采样。
记录冷/热 fetch、decode、compile、GL init、首帧；逻辑、render、readPixels、音频各自 p50/p95/p99，回读尺寸和字节吞吐单列。
不要用 30 fps 封顶证明快，不要用强制 GC、lose_context 或立即下降证明无泄漏。

```powershell
powershell -NoProfile -File tools/swf2es-host-qualification/measure-private-memory.ps1 `
  -RootProcessId <candidate-Host-PID> -EvidenceRoot 'D:\CFN526-private\memory-observed-01' `
  -DurationSeconds 600 -IntervalMilliseconds 1000
```

该工具只采进程树 private/working set/CPU，不采命令行、路径、账号或存档内容，不上传。V8/WASM/GPU/PCM 仍须各自可归属的工具，不能从进程总量反推。
云端小语料的 heldActions=0 与 WASM 稳定高水位，只说明已测 owner 生命周期；有限 RSS 正斜率与历史 2.71 1.7 GB 均不能自动归因。
总验收入口会保存完整子命令日志，异常栈/TRX 可能包含本机 checkout 或用户目录；这些日志保留本机，分享前审阅，不宣称它们完全无本机路径。

## 7. 独立回退

**书架 B：**界面选择 Ruffle 后显式重新载入，保留 swf2es 命名空间及历史 Ruffle 档。禁止静默换核。若候选 wrapper 出现回归，可整体回退 B 的源、派生包与相关 gate，重新跑旧书架正式验收；不撤销现役权限边界。

**过场 A：**云端已在仓外小镜像实证恢复冻结 package/lock/build/runner/html 和四个运行文件，使用保留的 schema2 verifier 重建清单，四文件 hash 与冻结基线完全相同；还用冻结 lock 实际 npm ci + build 再验通过。
在独立回退分支恢复下列路径，保留新 catalog/verify 与发行精确白名单，随后 `node tools/stage-motion/verify.mjs --write` 并复跑全部过场门：

```text
tools/stage-motion/package.json
tools/stage-motion/package-lock.json
tools/stage-motion/build.mjs
tools/stage-motion/runner.js
tools/stage-motion/runner.html
flashswf/_swf2es/LICENSES.txt
flashswf/_swf2es/codegen.wasm
flashswf/_swf2es/runner.html
flashswf/_swf2es/runner.js
```

恢复来源必须是上文冻结 SHA。不要把 manifest 改成替错误产物签名：恢复后先逐一比对 `baseline.json` 的四个 SHA256，再生成 schema2 清单。
0.1.63 不识别新的 AVM1 可见预览模式，生产过场可回退，开发诊断降级时只用 Ruffle 预览；不把该降级宣称为完整候选诊断功能。
**整个候选：**回到冻结分支或撤销本 PR 的候选提交；本轮未 promotion，现役 FP20/Ruffle 与已发布资产未被替换。

## 8. 回填格式和责任

每项记录输入 hash、工具/候选身份、PASS/FAIL/BLOCKED/NOT RUN、首个分歧、复跑命令与原始证据路径。
本机 Agent 负责 Windows/Steam/WebView2/真实设备结果；维护者决定是否申请生产推进。云端报告对未执行项没有代签权。
#1668 mixed-library attachSound 对照不在八个 ZIP 内。本机已单独复跑原始合成样例与 FP20，保留为补充语料，旧报告与公开清单不变。
将新增最小公开问题交维护者发送上游；本轮禁止代理直接对外提交 Issue/PR。
