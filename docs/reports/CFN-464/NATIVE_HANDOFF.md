# CFN-464：本地原生验收交接

本交接面向本地 Windows Agent。云端已交付源码、重跑审计、源执行回归与原生采样驱动；**云端没有 Flash CS6，没有编译或执行本页的原生命令，也没有制作原生截图**。源回归回执见 [cloud-summary.json](cloud-summary.json)，完整范围、R1 裁决与未闭合条件见 [README.md](README.md)。

**已知未闭合：** 本单没有实现 `preplaced`。三姐妹时间轴 `onClipEvent(enterFrame)` 不受现有 `PauseManager` 统一冻结，R1 按明确反例降级 B。`摇滚公园/SubStage 4` 只把 `PlayerX` 调为 `400`，保留三姐妹全部显式坐标；它减少贴脸风险，**不能消除可见出生**。这项源端已知限制不得改写为“只待原生证实已修好”。

## 主线合入后的采样说明

下文保留交接时的冻结版本与旧宿主操作。合入后的驱动从当前宿主读取能力。支持 `bookDialogueProofVersion=1` 时可在核验隔离来源后推进原生书中对白。旧宿主仍走被动等待。真实窗口取图仍需桌面解锁。

在启动隔离候选的采样进程中设置 `CF7_AGENT_TEST_ASSIST=1` 可选用前置辅助。驱动同时检查宿主的 `bookTestAssist`，仅在修理大学右端测试的上一波及 61 计划 A01–A05 请求清场和回血。每次请求的预期槽位、场景、波次和宿主答复写入对应场次的 `guide.jsonl`。取图前保留真实进场和过图流程。辅助场次只能用来检查目标波的入场表现。

采样继续记录 +33、+65 计时帧。大学首波和 A06 在 +65 后接近敌人，再记录 +115、+165。采样线程在取得窗口像素后即请求后置快照，跨帧仍按实际偏差标注。A06 的固定编号需要结合来源表、出现顺序和整数坐标核对。返回原角色并保存退出不保证整书结算，检查点和书架的活动指针应另记。

## 1. 冻结身份与工作区

| 对象 | 精确身份 / 本地核对 |
| --- | --- |
| 领取时远端 `main` | `090146ec153209ebb09f4f8e026ba5a710e90b82` |
| 基线 tree | `879e636c748d3802fc55ea0617b6f785e0c62f7f` |
| 候选 | #464 交付回填所链 Draft PR 的 HEAD；`git rev-parse HEAD` 与 `git rev-parse 'HEAD^{tree}'` 必须与 GitHub PR 对象一致。每次本地采样会把两者写入 `run.json`，并要求 `--expected-commit` 精确匹配。 |
| 禁用基线 | Draft PR #472 / `4cdbbed90d` 或任何未合并分支 |

以现有工作树加**最多一棵附加工作树**分别构建基线和候选，避免把新三包配到旧源码。基线工作树用上述完整 SHA 的 detached checkout；候选工作树检出 Draft PR HEAD。`native-sample.js` 从保留的候选目录执行、以 `--repo` 指向基线，运行时仍载入目标工作树自己的 `tools/cf7-agent/harness-orchestrator.js`。不要切到基线后再调用已从 tracked tree 消失的候选脚本；每次 `run.json.driver` 记录采样器、plan、PS1 三文件的精确 SHA-256。

开始先读取根 `AGENTS.md`、`agentsDoc/testing-guide.md`、`agentsDoc/testing-details.md`、`agentsDoc/agent-harness.md`、`agentsDoc/human-care.md` 与 `tools/cf7-agent/README.md#agent-harness-mcp`。复用现役编译锁、恢复标记和 tracked wrapper；遇到旧宿主未保存文档、锁或 scratch recovery 阻断按规范恢复，不强清机器级状态。

```powershell
chcp.com 65001 > $null
$ErrorActionPreference = 'Stop'
$Cfn464Base = '090146ec153209ebb09f4f8e026ba5a710e90b82'
$Cfn464Candidate = (git rev-parse HEAD).Trim()
$Cfn464CandidateTree = (git rev-parse 'HEAD^{tree}').Trim()
git diff --name-status $Cfn464Base
```

保留两次 `git rev-parse` 的真实输出，填入本地回执。这里不把自身待提交文档的 hash 冒写成最终候选 commit/tree。

## 2. 唯一发布闭包

| 类型 | 精确路径 | 用途 |
| --- | --- | --- |
| resident | `scripts/asLoader.swf` | 三模块发布入口的 resident 壳 |
| shared | `scripts/asLoaderShared.swf` | 共享库，包含新 resolver / 相机只读接口的相应生成归属 |
| boot | `scripts/asLoaderLogic.swf` | 引导与逻辑模块；以生成器/类归属门为准，不能只替换单包 |
| 唯一存量 XML 实改 | `data/stages/基地车库/摇滚公园.xml` | `SubStage 4` 的 `PlayerX=400` |

**0 独立美术 SWF，0 XFL/FLA 生产源码改动。** `TestLoader.swf`、`CameraLifecycleHost.swf`、`Cf6FixedChapterHost.swf` 是测试产物，不进入以上运行发布闭包。无需重新发布三姐妹资源、主游戏 FLA 或其他独立背景/单位资源。生成器产生的 `.as`/模块 include 必须与本次源码一致；不得手补 binary、伪造 SWF 或跳过类归属/继承顺序门。

若为通过本单必须改动 XFL/FLA 或新增独立美术发布，记录真实文件、调用链与失败回执，将其视为扩面阻断。本页不授权扩大生产资产改动。

## 3. 先跑源码与生成器门

在候选根目录执行。所有输出存入新的 `tmp/cfn-464/` 子目录；源执行结果不能记入 `compiled` 或 `candidate_executed`。

```powershell
node tools/assemble-collapsed-frame.js --check
if ($LASTEXITCODE -ne 0) { throw 'collapsed-frame drift' }
python -X utf8 -B tools/build-asloader-modules.py --check-projects
if ($LASTEXITCODE -ne 0) { throw 'asLoader project/source closure drift' }
python -X utf8 -B tools/build-asloader-modules.py
if ($LASTEXITCODE -ne 0) { throw 'asLoader ignored compile-cache preparation failed' }
python -X utf8 -B tools/build-asloader-modules.py --check
if ($LASTEXITCODE -ne 0) { throw 'asLoader generator drift' }
python -X utf8 -B tools/cfn-464/run-cloud-checks.py --output tmp/cfn-464/cloud
if ($LASTEXITCODE -ne 0) { throw 'CFN-464 cloud source regression' }
node --test tools/cfn-464/native-sample.test.js
if ($LASTEXITCODE -ne 0) { throw 'native driver offline boundary tests' }
```

改动 `.as` 的 BOM 必须是 `EF BB BF`。以下检查直接读取字节，并以冻结基线列出变更，避免编辑器显示编码误判：

```powershell
@'
from pathlib import Path
import subprocess
base = '090146ec153209ebb09f4f8e026ba5a710e90b82'
paths = subprocess.check_output(['git', '-c', 'core.quotePath=false', 'diff', '--name-only', base, '--', '*.as']).decode('utf-8').splitlines()
bad = [p for p in paths if not Path(p).read_bytes().startswith(bytes.fromhex('EFBBBF'))]
assert not bad, 'Missing UTF-8 BOM: ' + repr(bad)
print('BOM checked:', len(paths))
'@ | python -X utf8 -B -
if ($LASTEXITCODE -ne 0) { throw 'AS2 BOM failure' }
```

冻结基线的 `--check-projects` 已在云端通过；最初 sparse checkout 未物化 XFL 描述文件属于云端取数问题，已只读补齐，不是 `asloader-modules.json` 缺生产源码的真实外部阻断。最终生成器/源回归状态以 `cloud-summary.json` 和本次重跑 `summary.json` 为准。

## 4. 原生 focused 测试：8 个必要入口

这些命令只在候选工作树跑；每次串行使用 tracked wrapper，不手改全局 `scripts/TestLoader.as`，不传 `-SkipCompile`。阈值由对应 runner 的现行钉值决定，不能粘贴旧报告计数冒充当前结果。

```powershell
$Cfn464NativeSuites = @(
    'scripts/run-spawn-placement-tests.ps1',
    'scripts/run-camera-lifecycle-tests.ps1',
    'scripts/run-wave-spawn-wheel-tests.ps1',
    'scripts/run-wave-capacity-tests.ps1',
    'scripts/run-wave-transaction-tests.ps1',
    'scripts/run-cf6-fixed-roster-tests.ps1',
    'scripts/run-cf6-fixed-actions-tests.ps1',
    'scripts/run-cf6-fixed-chapter-tests.ps1'
)
foreach ($Cfn464Suite in $Cfn464NativeSuites) {
    & powershell -NoProfile -ExecutionPolicy Bypass -File $Cfn464Suite -TimeoutSeconds 900
    if ($LASTEXITCODE -ne 0) { throw "Native gate failed: $Cfn464Suite" }
}
```

`run-camera-lifecycle-tests.ps1` 不传 `-Suite` 时就是 `camera`。八入口分别验证落点/8 候选与真实 `MovieClip.hitTest`、相机生命周期、时轮活性、容量账本、对白/暂停/时间池事务、Fixed158 物化及锚点、固定席位 action/lease、158 席位原生章运行链。新增 placement suite 的源码在云端只作静态与源执行校验；**它的 native Compiler / behavior 状态仍为未执行**。

每个结果必须保存本轮新鲜 compiler 输出、fresh `0 errors / 0 warnings`、对应测试 SWF、唯一 `runId` 的 Start/Complete 闭合 raw trace，以及 wrapper 钉值的真实行为断言。一个 marker、旧 `flashlog.txt`、仅 `trace` 字符串存在或 Node 转译通过均不够。保留 wrapper 自带证据目录，不删除锁/恢复 sidecar 来绕门。

本候选没有改 StageIntro、NativeDialogue、SceneCollisionManager、RockQueen、Bookshelf 或 CF6 Boss controller，所以不默认扩成所有 14 个 suite。若上述核心门的具体失败指向这些调用链，或本地修补确实改变它们，再按失败追加各自 tracked runner 并说明理由。

## 5. CS6 三包与 isolated candidate

在基线、候选各自的工作树按同一方式重新发布三包。成功需三模块本轮 compiler 0/0、SWF 刷新和发布入口内的函数尺寸、类归属、跨模块继承顺序门。publish 模式不出行为 trace 是既有合同，不以无 trace 判失败，也不把仅编译成功当 E2E。

```powershell
& powershell -NoProfile -ExecutionPolicy Bypass -File scripts/publish-asloader-modules.ps1 -ForceFull -TimeoutSeconds 900 -QuitFlashAfterPublish
if ($LASTEXITCODE -ne 0) { throw 'Three-module CS6 publication failed' }
Get-FileHash scripts/asLoader.swf,scripts/asLoaderShared.swf,scripts/asLoaderLogic.swf -Algorithm SHA256

# 候选工作树用 cfn464-candidate；基线工作树用 cfn464-baseline。
& powershell -NoProfile -ExecutionPolicy Bypass -File automation/dev.ps1 -ForceBuild -BuildOnly -CandidateLeaf cfn464-candidate
if ($LASTEXITCODE -ne 0) { throw 'Isolated runtime candidate build failed' }
```

`-ForceBuild -BuildOnly -CandidateLeaf` 是现役精确组合。构建只生成/选择该工作树下 `tmp/runtime-candidates/v2` 候选；**不运行正式 Runtime promotion、Steam 发布、main 合并或关单**。采样强制 `runtimeMode:'isolated_candidate'`，不用 `auto` 的正式根 fallback；脚本记录 resolver 选择的 executable、Core/Bootstrap SHA-256、实际 `sessionEpoch/corePid/runtimeIdentity`，并拒绝采样中指针换到另一 exe 或二进制发生变化。

如 .NET 安装位于用户目录，按既有文档准备当前测试进程：

```powershell
. ./launcher/resolve-dotnet.ps1
$Cfn464Dotnet = Resolve-Cf7Dotnet -ProjectRoot (Get-Location).Path
$env:DOTNET_ROOT = Split-Path -Parent $Cfn464Dotnet
$env:DOTNET_ROOT_X64 = $env:DOTNET_ROOT
```

## 6. AgentHarness 自动入场、采样与截图

### 6.1 隔离种子准备

本地 Agent 在现有 Harness 建立或复用**专用测试** `cf7_agent_*` 正常角色 seed，先确认它处于非 bookrun 的正常角色上下文，已能从真实 `基地车库` 选关界面进入 `摇滚公园`，装备足以用普通攻击完成前置子图。不能拿真实玩家角色当 seed，也不能改真实玩家进度/装备。若无合适测试角色，使用现役 `cf7_session_start` 的 `fresh:true` 流程创建 `cf7_agent_cfn464_seed`，通过既有测试工具/真实 UI 准备该隔离角色；不要伪造场景跳转字段。书架支线由其自身既有局内初始装备合同接管。

驱动只接受 `--seed-slot cf7_agent_*`，逐 case/attempt 克隆到新的随机专用槽；原 seed 不写入。角色 seed 的 SHA-256 写入回执。基线和候选用字节一致的隔离角色 seed、相同分辨率/DPI、相同路线；如需跨工作树复制，只复制该专用 `cf7_agent_*.json`。实际克隆沿 `save-manager.cloneSave`，不自造存档结构。**相同角色 seed 不代表书中随机 seed 相同**：现役书架 `play` 每次产生新 seed，驱动逐局归档 `bookId/routeId/seed/planSeed/startedAt` 与来源 hash；没有现役公开固定 seed 入口时，不伪造严格同局随机 A/B，只作带实际种子说明的视觉比较。

书架生产合同会把当前局放入 `bookrun_*`，AS2 Harness 本身也只在 `bookRun.originSlot === boundAgentSlot` 时接受这一派生上下文。驱动采用相同精确关系：每个活动 `bookrun` 必须有磁盘 JSON 证明 `ext.bookRun.originSlot` 等于**本次随机克隆槽**；首次来源 JSON 归档，不把所有 `bookrun_*` 泛化为可写白名单。所有既有非 agent JSON/SOL 先哈希、退出后逐字节复核；只有本次已证明归属的**新增** bookrun 文件例外。新增 CF6 checkpoint 只允许精确 `saves/book-checkpoints/<本次bookrun_[0-9a-f]{24}>/(TUTORIAL|A01..A20).ckpt`，核对64字节 SHA-256 头、payload、mapId 和同一 enrollment。正常回收新书中局时，tombstone 还必须有已归档来源及原角色 `ext.bookshelf.lastRun` 相等、`active` 为空的结算回执。任何既有 bookrun/checkpoint 变化也失败。

### 6.2 两次运行与单页对比

在对应工作树根目录执行。`$Cfn464Driver` 指向候选工作树的 tracked 脚本；基线工作树本来没有该新增脚本，不要为方便把生产源码 cherry-pick 到基线。输出目录必须是**不存在的** `<当前 --repo>/tmp/cfn-464/` 子目录；重复跑用新目录，保留失败证据。

```powershell
# 在基线工作树：Driver 改为候选工作树的真实绝对路径。
$Cfn464Driver = 'C:\CFN464\candidate\tools\cfn-464\native-sample.js'
node $Cfn464Driver sample --repo (Get-Location).Path --expected-commit 090146ec153209ebb09f4f8e026ba5a710e90b82 --seed-slot cf7_agent_cfn464_seed --label baseline --out tmp/cfn-464/native-baseline --attempts 2 --native-ui-wait-seconds 90

# 在候选工作树：必须先核对该 HEAD 与 Draft PR HEAD 一致。
$Cfn464Candidate = (git rev-parse HEAD).Trim()
node tools/cfn-464/native-sample.js sample --repo (Get-Location).Path --expected-commit $Cfn464Candidate --seed-slot cf7_agent_cfn464_seed --label candidate --out tmp/cfn-464/native-candidate --attempts 2 --native-ui-wait-seconds 90

# 从候选根目录生成可单文件打开的 HTML；PNG 嵌入页面，不依赖服务。
node tools/cfn-464/native-sample.js compare --baseline C:\CFN464\baseline\tmp\cfn-464\native-baseline\run.json --candidate tmp/cfn-464/native-candidate/run.json --out tmp/cfn-464/native-comparison.html
```

默认 [native-cases.json](../../../tools/cfn-464/native-cases.json) 运行五项：

| Case | 目标（subStage / wave 为 0 起） | 路径与检查目的 |
| --- | --- | --- |
| `rock-boss` | 摇滚公园 4 / 0 | 真实选关 → 普通战斗过图 → 三姐妹对白；比较贴脸距离与仍存在的可见弹出 |
| `rock-back` | 摇滚公园 1 / 0 | 同一真实路线，旧 `back` 常规出生与不堵波 |
| `campus-first` | 修理大学 0 / 0 | 书架 `remake:repair-campus` 的常规第一波 |
| `campus-right` | 修理大学 0 / 1 | 前一波通过真实 `move_to` 向右站位；首刷时必须距 `xmax ≤100`，否则条件标红 |
| `cf6-fixed` | 毒刺行动 6 / 0（61计划 A06） | 书架 `remake:cf6-type61`；目标首席 `CF6-C-WA-P-01`。历史路线 A01 没有 Fixed158，不能冒用它代表固定席位回归 |

脚本已提供真实 DOM 选关/书架按钮流程、漫画继续、原生对白推进、`move_to`/普通攻击和门交互。它**没有** `teleport`、跳 stage、kill-all、任意 AS2 eval 或直调隐藏业务命令。若 seed 没解锁、前置教学/配给需要额外操作或普通战斗导航不能通过，结果为 `navigation_blocked`，保留最后世界/原生窗口截图和错误。本地 Agent 应依据真实 `webSnapshot` 补充 `prepareSteps`（只允许可见启用控件的精确 `id` / `text` / `data` 点击），或先完善隔离 seed 后重跑对应 `--cases`；这属于 Agent 的准备工作，无需维护者逐步点关。没有跑到目标不得把该行标成原生验收通过。

`advance_dialogue` 由 `launcher/src/AgentHarness/AgentHarnessController.cs::HandleWorldActAsync` 拦截，调用 `_captureDialogueKey(13)`；它不是 AS2 dispatcher 中不存在的新动作。该 Host 分支还要求当前槽恰为绑定的 `cf7_agent_*`。普通摇滚对白可走；书中章节在漫画之后也有原生对白（修理大学首图1句、CF6训练房3句），Host 的 bookrun 原生推进会拒绝。**这是现役 API 的真实限制**：驱动识别 exact-origin bookrun 后输出 `pending_native_ui_enter` JSON 事件与 `pending-native-ui.json`（含 Core/Flash PID、epoch、当前槽、origin、deadline），保持监视/截图运行，有限被动等待本地 Agent 用已授权的普通原生 UI 工具推进。`--native-ui-wait-seconds 90` 启用等待，缺省0即精确阻断；超时标红并尝试正常返回 origin 收尾。

驱动本身不发私有 RPC、不改 Host 守卫、不伪造槽位、不注入 Win32 输入。书架漫画仍由已观测 `data-comic=continue` 控件处理。**本地 Agent 没有原生 UI 工具时，3 个书中 case 不能仅靠现役 Harness 完成**，应以该精确能力阻断回报，不问维护者常规操作问题，也不把这三行冒称自动验收通过。61计划到 A06 还要通过真实前置地图；导航不足时由本地 Agent 依现役合法 UI/已有本次隔离 checkpoint 整理路线，禁止造跳关状态。

每 case 最多 2 次（参数允许 1–3 次）新槽重采；所有 attempt 都保留。单页取证据较完整、偏差较小的 attempt 展示，不覆盖原始失败。导航硬失败不盲重跑同一条路。书中局结束先 `release_all` → `panelOpen({panel:'map'})` → 点击已观测启用的 `id=map-return-base`；这条正常 `_root.返回基地` 路径进入 `BookRunService.requestReturn` 并打开书架返回 UI。其后点击已观测 `data-action-cmd=return`（部分退出态由书架自己自动返回），等 `worldSnapshot.slot === 本次 cf7_agent_*` 且世界/角色就绪，再调用 `saveAndExit({flushSave:true,closePanelsFirst:true})`。**不能在 bookrun 直接 `panelOpen('bookshelf')`**，现役 `openForAgent` 拒绝该入口；也不向 bookrun 直接 flush（Host 会拒绝），不得以强杀冒充保存完成。保护门或干净退出失败立即停止后续 case 并保留现场。

### 6.3 帧与截图证据边界

`native-window-capture.ps1` 是本地持久 JSONL capture worker：启动时核对 Harness 返回的 Core PID 与 exe，记录进程创建时间；每张图再核对 PID、创建时间、exe、HWND owner，选择同 PID 最大可见非最小化窗口，调用 `PrintWindow`。它不截图整个桌面，不发送全局按键，不枚举/杀死任意玩家进程，也不使用 `cf7_web_screenshot` 充当 Flash 图。桌面锁定/窗口不可用会失败；采样设置 `allowHeadlessFallback:false`，因此看图阶段需桌面可见。

输出包括 `run.json`、各 attempt 的 `observations.jsonl` / `samples.json` / `result.json`、原生 PNG 和 `index.html`。每张图保留：目标 gameFrame、截图前/后 gameFrame、偏差与跨度、对白/首刷事件的观测包络、Core/Flash 身份、原始世界快照、敌人坐标、玩家坐标、XZ 欧氏距离、波次/ledger，以及窗口尺寸。现有 `worldSnapshot` 的 `bounds` 是地图行走边界，**不是实时 viewport**；驱动明确记 `viewport.available=false`，不从图宽臆造相机 scale/位置。原生画面供可见性确认；只读 viewport 的数值合同由 camera/placement 原生 suite 验证。

现有 Harness 无 renderer fence / 单帧步进。且对白 v2 的 AS2 `snapshot.index` 不随 Host 本地逐句推进，不能用它判断最后一句。驱动对目标摇滚对白**每次真实推进前**留图，结束后把最后一次推进前图列为 `dialogue-before-last-advance`（不称精确末句），再记录 active→inactive 的首个观测、首个观察到新敌人的样本、该样本 +15 gameFrame。Host 播放 index 不可观测的限制显式红标；缺必需节点也不通过。若首刷前没有可证的观察点、取图跨帧、目标已过、切世界或窗口图可能全黑，一律红标并有限重采。**即使前后 gameFrame 与目标完全相等也只黄标，不宣称精确 Flash 渲染首帧。** `PrintWindow` 可能拿不到/复用嵌入 Flash 子窗内容，颜色非空也不能证明实时性；本地 Agent 必须核查图上实际 native 场景、角色和 HUD 与同张快照一致。失败时保留证据，走本地现役有身份约束的原生截图流程，不能退回 WebView 图或伪造画面。

## 7. 最少人眼验收与回填

本地 Agent 先完成全部机器门与隔离采样，只向维护者提供 `native-comparison.html` 和简短结论。维护者看五行图：三姐妹是否仍有明显闪现/贴脸；常规 back 是否从合理边缘进入；修理大学常规/右端是否出现越界、堵门或无单位卡波；CF6 固定演员是否错位。**红色缺图/帧偏差/条件未满足先由 Agent 处理，不转嫁为“请人工点几关”。** 三姐妹可见弹出仍存在时保留已知未闭合结论，不能靠视觉主观接受把关闭条件抹掉。

回填分六阶段列状态：`compiled`（三包与 focused）、`candidate_built`（隔离 runtime）、`candidate_executed`（真实 Harness）、`e2e_verified`（对应场景/行为与边界足够）、`promoted`（本单未授权）、`standard_entry_verified`（本单未执行）。本次云端没有完成这六个原生/发布阶段，源执行结果不能替代其中任何一项。保留精确源码 commit/tree、三包/XML SHA-256、8 suite 回执路径、隔离 save guard、全部采样结果与单页链接；#464 的可见闪现关闭条件没有满足时继续保持 Issue 开放。

## 8. 回退与禁止扩面

当前是独立 Draft PR，拒绝候选无需变更 `main`。本地回退用独立基线工作树从冻结 SHA 正常 CS6 重新发布上述三包并重建自己的 isolated candidate，或删除**确认属于本次运行的**临时候选目录；不在含他人修改的工作树跑 `reset --hard`，不复用来源不明旧 SWF。停止采样走有身份的 `saveAndExit`。不得自动删除真实存档、改其他 Issue、合并 `main`、关 #464 或启动正式/Steam 发布。

**可直接交给本地 Agent 的一句话：** 请按 `docs/reports/CFN-464/NATIVE_HANDOFF.md` 在冻结 main 与 Draft PR 两个隔离工作树完成 BOM/生成器门、8 个 tracked 原生 suite、CS6 三包及 isolated candidate 构建，使用专用 `cf7_agent_*` seed 跑五场景采样并生成 `native-comparison.html`，自行处理红标/缺图，回报精确 SHA/tree 与证据，保留三姐妹可见出生未闭合结论，不合并、不关单、不做正式发布。
