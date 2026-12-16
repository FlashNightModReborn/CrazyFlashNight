# CFN-451-452-PRO-R0R6：本地原生验收交接

> 本文记录 2026-12-15 的冻结候选。后续主线已补齐 Cfx 类，保卫战子图 1 上限改为 12。最新编译结果、对应输入与测试结论以[本地复验](LOCAL_RESULTS.md)为准。

冻结基线：`0f9229fa13f1777dd849354b5f804e9a22e7989d`，为本单领取时的远端 main HEAD。
候选分支为 `candidate/cfn-451-452-r0r6-20261215`；接手时核对交付包的候选 commit/tree、补丁及文件哈希，不能把本文件中的分支名当作不可变身份。
本文件中的仓库命令均从**独立候选检出的仓库根目录**执行。

**交接状态：源码候选与验证工具已交付；完整 asLoader 源生成被冻结基线已有的缺源阻断；本轮没有 CS6 编译、原生 AVM1、真实 Host 或平衡体验通过记录。**
所有下列命令、计数和场景均为待执行验收要求，不是执行回执。云端 Node 类型擦除执行、XML 普查、FLA 字节审计和 SWF 只读反编译都不能代签 native pass。
本候选不能标记为 `release-ready`；保持 #451、#452 分别开放，不合入 main、不关闭 Issue、不执行正式 runtime promotion。

## 1. 接手依据与首要阻断

执行规则以实际文件为准：

- [AS2/Flash 验证入口](../../../agentsDoc/testing-guide.md#as2)、[编译核心](../../../agentsDoc/testing-details.md#flash-core)、[focused 事务与恢复](../../../agentsDoc/testing-details.md#flash-recovery)。
- [Flash CS6 自动化编译说明](../../../scripts/FlashCS6自动化编译.md)：真实 GUI 编译、精确目标、宿主与 scratch 所有权、本轮新鲜 Compiler `0/0`。
- [发布状态边界](../../runtime-build-reproducibility.md#evidence-states)：`compiled`、`candidate_built`、`candidate_executed`、`e2e_verified`、`promoted`、`standard_entry_verified` 分别记录。
- [隔离游戏槽与生产入口](../../../tools/cf7-agent/README.md#agent-harness-mcp)：只用已授权的 `cf7_agent_*` 隔离/克隆槽，保护真实玩家存档，不通过伪造 ready、直接清暂停或强行过图制造成功。
- [完整施工报告](README.md)、[配置逐项裁决](../../stage-spawn-capacity-candidates.md)、[美术源与发布报告](assets/README.md)。

### 1.1 八个 Cfx 类缺源：先恢复真实生产来源

[asloader-source-closure.json](asloader-source-closure.json) 记录：冻结基线的 [tools/asloader-modules.json](../../../tools/asloader-modules.json) 已把以下八类列入 boot，Git 中没有对应源码。

| 类 | 预期源码位置 |
|---|---|
| `CfxA24Patch` | `scripts/类定义/CfxA24Patch.as` |
| `CfxBeamLightningPatch` | `scripts/类定义/CfxBeamLightningPatch.as` |
| `CfxBoot` | `scripts/类定义/CfxBoot.as` |
| `CfxRocketTrailPatch` | `scripts/类定义/CfxRocketTrailPatch.as` |
| `CfxSalvoPatch` | `scripts/类定义/CfxSalvoPatch.as` |
| `CfxSbcDiag` | `scripts/类定义/CfxSbcDiag.as` |
| `CfxSbcPatch` | `scripts/类定义/CfxSbcPatch.as` |
| `CfxXl2Patch` | `scripts/类定义/CfxXl2Patch.as` |

[Sam4Xl2Controller.as](../../../scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/EquipmentUtil/Sam4Xl2Controller.as) 的现役备忘明确说明：线上 `asLoaderLogic.swf` 有 MTASC 注入的 `CfxXl2Patch`，直接重编源码模块会丢失该补丁的枪口、光束、音效和动作行为。
备忘仅对 `CfxXl2Patch.as`、`CfxBoot.as` 给出原件线索 `D:\cf7-jre-tmp\work\patch\` 和 `Xl2Harness.as`；没有证据可以推定其余六类也在该目录。

解除阻断必须同时完成：

1. 找回与待保全生产 SWF 匹配的八类可维护真源，记录来源、版本、SHA-256、BOM 和对应 SWF 身份；不能用同名空文件、stub 或删除清单替代。
2. 恢复并审阅当前注入/初始化/构建顺序，证明重新发布后的行为仍成立。仅让八个路径存在或编译器报 `0/0` 不足以证明 live patch 已保全。
3. 核对该备忘中要求同进同退的相关弹道/光束输入，按恢复后的真实补丁合同回归；本单不猜测或自行重建失踪的注入流程。
4. 正常生成三包并审阅派生改动。`build-asloader-modules.py` 的 `--check` 与 `--check-projects` 都先做完整 `plan()`，没有绕开缺类的单模块生成捷径。

**当前三包完整源生成及正式候选发布均被这一前置阻断。** 普通帧 `assemble --check` 成功、小型 focused TestLoader 可以编译、旧 SWF 已存在，都不能解除它。
独立 focused 套件若其真实依赖齐全，可以先运行并单列局部证据；完整游戏验收须等待成套候选闭包和补丁行为保全完成。

### 1.2 稀疏检出与缺真源分开处理

美术闭包中的作者入口都已在 Git 跟踪；云端稀疏检出可能没有实际展开部分 `.xfl` 文件，这与八个 Cfx 真源在冻结 Git 中不存在是两类问题。
本地须确保闭包全部 `Target`、作者工程成员和 `PublishSettings` 实际可读。若接手的是稀疏候选，在保留已有差异的前提下完成该独立检出的完整材料化，再启动 CS6。
不能把 sparse 缺盘文件记作素材已发布，也不能把 Cfx 缺源误写成 sparse 可自动解决。

## 2. 精确发布闭包与顺序

**生产候选为 33 个独立美术 SWF + 3 个 asLoader SWF，共 36 个输出。**
美术唯一机器表为 [assets/art-publish-closure.json](assets/art-publish-closure.json)：逐项包含 `Author`、`Target`、`VerifySwf`、`PublishSettings`、修改原因及输入 SHA-256。
不要从目录名猜输出位置，也不要以其它目录的同名 SWF 顶替。

| 加载器角色 | 源入口 | 产物 |
|---|---|---|
| resident | `scripts/asLoaderBootstrap/asLoaderBootstrap.xfl` | `scripts/asLoader.swf` |
| shared | `scripts/asLoaderShared/asLoaderShared.xfl` | `scripts/asLoaderShared.swf` |
| boot | `scripts/asLoader/asLoader.xfl` | `scripts/asLoaderLogic.swf` |

`WaveSpawnLedger` 已登记 shared；完整派生 root/exclude 仍须在缺源恢复后由生成器生成。模块归属由 [tools/asloader-modules.json](../../../tools/asloader-modules.json) 和现役发布器校验，不手工塞入单个 SWF。

33 个美术目标包括 30 个计数桥迁移作者，以及额外的 `things5`、`Codex光头保安素材`、`Codex老头素材`；`things4` 已在前 30 内。
完整 Target/VerifySwf 对照在 [资产报告](assets/README.md#原生发布闭包)；不在本文件另维护一份可漂移清单。
本次没有改变 RSL 导入/导出拓扑，不要求为了这些修改重编 main 或 `things-new`。其实际使用的既有 SWF 仍要记录身份并由真实入口重新加载。
新美术调用 `_root.敌人函数.释放波次计数` 和转移桥，必须与包含本单逻辑的三包配套，不能单独搭配旧 asLoader 使用。

顺序为：**恢复缺源及注入合同 → assemble/build/check → 三包协调发布 → 33 个明确作者逐件发布 → focused suites → 完整游戏场景验收**。
TestLoader、Guard/Elder 测试宿主和诊断探针都是测试产物，不计入上述 36 件生产闭包。
XML 候选通过重启加载；本单同时有 AS2/素材变更，仅替换 XML 不构成整体验收。

## 3. 本地准备与发布命令

### 3.1 固定输入与证据目录

在独立候选检出执行；下列变量仅用于本次终端，不改机器全局环境：

```powershell
chcp.com 65001 | Out-Null
$ErrorActionPreference = 'Stop'
$cfnBaseline = '0f9229fa13f1777dd849354b5f804e9a22e7989d'
$cfnRepo = (Get-Location).Path
$cfnRunId = [Guid]::NewGuid().ToString('N')
$cfnEvidence = Join-Path $cfnRepo ('tmp/cfn-451-452-native/' + $cfnRunId)
New-Item -ItemType Directory -Path $cfnEvidence | Out-Null
git rev-parse HEAD | Set-Content -Encoding UTF8 (Join-Path $cfnEvidence 'candidate-head.txt')
git status --short | Set-Content -Encoding UTF8 (Join-Path $cfnEvidence 'candidate-status.txt')
git merge-base --is-ancestor $cfnBaseline HEAD
if ($LASTEXITCODE -ne 0) { throw 'Candidate does not descend from the frozen baseline.' }
git diff --check $cfnBaseline
if ($LASTEXITCODE -ne 0) { throw 'Candidate whitespace check failed.' }
$cfnClosure = Get-Content docs/reports/CFN-451-452/assets/art-publish-closure.json -Raw -Encoding UTF8 | ConvertFrom-Json
if ($cfnClosure.TargetCount -ne 33 -or $cfnClosure.targets.Count -ne 33) { throw 'Art closure changed.' }
foreach ($target in $cfnClosure.targets) {
    if (-not (Test-Path -LiteralPath $target.Target)) { throw ('Missing author target: ' + $target.Target) }
    foreach ($source in $target.ChangedSourceFiles) {
        if (-not (Test-Path -LiteralPath $source.path)) { throw ('Missing reviewed source: ' + $source.path) }
        if ((Get-FileHash -LiteralPath $source.path -Algorithm SHA256).Hash.ToLowerInvariant() -ne $source.sha256) {
            throw ('Reviewed source hash differs: ' + $source.path)
        }
    }
}
```

核对交付包候选身份与实际工作树差异，记录额外恢复的 Cfx 源码和注入链身份。不要在运行中拉取新 main 并把新 HEAD 混入本轮冻结输入。
建立全部 36 个旧产物的原字节备份及 SHA-256；协调三包继续使用发布器自己的整组 journal/恢复协议，外部备份不替代它：

```powershell
$cfnProducts = @($cfnClosure.targets.VerifySwf) + @(
    'scripts/asLoader.swf','scripts/asLoaderShared.swf','scripts/asLoaderLogic.swf'
)
$cfnBefore = foreach ($path in $cfnProducts) {
    if (Test-Path -LiteralPath $path) {
        $item = Get-Item -LiteralPath $path
        $backupPath = Join-Path $cfnEvidence ('before/' + $path)
        New-Item -ItemType Directory -Force -Path (Split-Path -Parent $backupPath) | Out-Null
        Copy-Item -LiteralPath $path -Destination $backupPath
        [pscustomobject]@{path=$path; exists=$true; size=$item.Length;
            sha256=(Get-FileHash -LiteralPath $backupPath -Algorithm SHA256).Hash.ToLowerInvariant()}
    } else {
        [pscustomobject]@{path=$path; exists=$false; size=$null; sha256=$null}
    }
}
$cfnBefore | ConvertTo-Json -Depth 4 | Set-Content -Encoding UTF8 (Join-Path $cfnEvidence 'before-products.json')
```

保全 CS6 未保存文档、编译锁和已有 scratch；若已有未知事务，先按现役恢复合同处理，不删 marker 或强杀外部未知进程。

### 3.2 先检查计划，再执行候选发布

[publish-native-candidate.ps1](../../../tools/cfn-451-452/publish-native-candidate.ps1) **缺省只打印计划**；显式 `-Publish` 才执行。
缺省计划不证明缺源已恢复，也不是编译回执。`-Publish` 会检查八个源码路径及已审美术输入哈希，但源码匹配和旧注入行为保全仍须按 §1.1 实际完成。

```powershell
powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File tools/cfn-451-452/publish-native-candidate.ps1
# 仅在 §1.1 前置解除后执行；本命令更新当前候选工作树内的 36 件输出。
powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File tools/cfn-451-452/publish-native-candidate.ps1 -Publish -TimeoutSeconds 900
```

该脚本使用真实 CS6 的现役三包协调入口和逐资产 `compile_test.ps1`，不触发正式 runtime promotion。
整批便捷入口不会替操作者保存每次被后继编译覆盖的 `scripts/compiler_errors.txt` / `compile_output.txt` 原件。
**需要完整逐件原始证据时，采用下一节展开流程代替整批 `-Publish`，不把两套流程连续重复执行。**

### 3.3 带逐步证据归档的等价执行流程

先完成 §3.1 和八类真源/注入合同核验。以下辅助函数只是本地终端的证据归档器；编译、锁、freshness 和原生成功判定仍由 tracked runner 负责。
失败时保留本轮日志与 marker 并停止，不用保存下来的旧 `0/0` 冒充本轮输出。

```powershell
function Invoke-CfnNativeStep {
    param([string]$Name, [string[]]$NativeArguments, [string[]]$Outputs = @())
    $stepDir = Join-Path $cfnEvidence $Name
    New-Item -ItemType Directory -Path $stepDir | Out-Null
    $stepStarted = [DateTime]::UtcNow
    $stepExit = $null
    try {
        & powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass @NativeArguments 2>&1 |
            Tee-Object -FilePath (Join-Path $stepDir 'console.txt')
        $stepExit = $LASTEXITCODE
    } finally {
        $observed = @()
        foreach ($path in @('scripts/compiler_errors.txt', 'scripts/compile_output.txt', 'scripts/flashlog.txt') + $Outputs) {
            if (Test-Path -LiteralPath $path) {
                $item = Get-Item -LiteralPath $path
                $observed += [pscustomobject]@{
                    path = $path; size = $item.Length; mtimeUtc = $item.LastWriteTimeUtc.ToString('o')
                    sha256 = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()
                    observedAfterStart = ($item.LastWriteTimeUtc -ge $stepStarted.AddSeconds(-1))
                }
                $copyPath = Join-Path $stepDir $path
                New-Item -ItemType Directory -Force -Path (Split-Path -Parent $copyPath) | Out-Null
                Copy-Item -LiteralPath $path -Destination $copyPath
            }
        }
        $rawTrace = Join-Path $env:APPDATA 'Macromedia/Flash Player/Logs/flashlog.txt'
        if ((Test-Path -LiteralPath $rawTrace) -and
            (Get-Item -LiteralPath $rawTrace).LastWriteTimeUtc -ge $stepStarted.AddSeconds(-1)) {
            $rawInput = [IO.File]::Open($rawTrace,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::ReadWrite)
            try {
                $rawOutput = [IO.File]::Create((Join-Path $stepDir 'flash-player-raw.log'))
                try { $rawInput.CopyTo($rawOutput) } finally { $rawOutput.Dispose() }
            } finally { $rawInput.Dispose() }
        }
        [pscustomobject]@{
            name = $Name; startedUtc = $stepStarted.ToString('o'); exitCode = $stepExit
            arguments = $NativeArguments; files = $observed
        } | ConvertTo-Json -Depth 8 | Set-Content -Encoding UTF8 (Join-Path $stepDir 'evidence.json')
    }
    if ($stepExit -ne 0) { throw ('Native step failed or did not complete: ' + $Name) }
}

# 前置缺源未解除时，禁止继续执行这一段。
$cfnMissing = @('CfxA24Patch','CfxBeamLightningPatch','CfxBoot','CfxRocketTrailPatch',
    'CfxSalvoPatch','CfxSbcDiag','CfxSbcPatch','CfxXl2Patch') |
    Where-Object { -not (Test-Path -LiteralPath ('scripts/类定义/' + $_ + '.as')) }
if ($cfnMissing.Count -gt 0) { throw ('Restore genuine sources and injection contract first: ' + ($cfnMissing -join ', ')) }
node tools/assemble-collapsed-frame.js
if ($LASTEXITCODE -ne 0) { throw 'Frame assembly failed.' }
python tools/build-asloader-modules.py
if ($LASTEXITCODE -ne 0) { throw 'Complete module generation failed.' }
node tools/assemble-collapsed-frame.js --check
if ($LASTEXITCODE -ne 0) { throw 'Frame assembly check failed.' }
python tools/build-asloader-modules.py --check
if ($LASTEXITCODE -ne 0) { throw 'Complete module check failed.' }

Invoke-CfnNativeStep -Name 'asloader-bundle' -NativeArguments @(
    '-File','scripts/publish-asloader-modules.ps1','-ForceFull','-TimeoutSeconds','900'
) -Outputs @('scripts/asLoader.swf','scripts/asLoaderShared.swf','scripts/asLoaderLogic.swf')

$artIndex = 0
foreach ($target in $cfnClosure.targets) {
    $artIndex++
    Invoke-CfnNativeStep -Name ('art-{0:D2}' -f $artIndex) -NativeArguments @(
        '-File','scripts/compile_test.ps1','-Target',$target.Target,
        '-PublishOnly','-VerifySwf',$target.VerifySwf,'-TimeoutSeconds','900'
    ) -Outputs @($target.VerifySwf)
}
```

三包还须归档发布控制台指向的 `tmp/asloader-p1/runs/<run>/` **完整目录**及 `result.json`，保留每件模块的编译回执、输入键、类归属和初始化顺序门；上述普通日志副本只会看到三包最后一次的公共日志，不能替代它。
恢复 Cfx 源后若注入合同还要求额外受控步骤，必须先把该合同恢复为可审阅的实际流程，再核对最后产物；此处不提供未证实的注入命令。

### 3.4 每个输出的签收条件

逐件记录：对应作者/源 SHA、精确输出绝对路径、本轮开始/结束时间、Compiler 原件及 `0 errors / 0 warnings`、输出 mtime/size/SHA-256、退出码。
`publish_done.marker` 只结束等待，不是成功证明；publish-only 不产生行为 trace 属正常。
独立素材要检查实际生成 SWF 中的桥调用及未改变的导出/动画合同；CS6 对修改 ZIP-FLA 的打开和发布结果不能由云端 CRC 检查代签。
三包满足协调发布器整组身份、唯一类归属、跨模块继承顺序和函数尺寸门后才可作为完整候选。
若 SWF 未刷新、Compiler 不是新鲜 `0/0`、任何目标失败或 Cfx 行为丢失，停止成套候选签收。

## 4. 必跑的原生回归

所有 focused runner **串行**执行，使用各自 tracked template；不要在当前游戏实例里直接调用 suite，也不要用 `-SkipCompile` 作为验收。
它们共享 `scripts/TestLoader.as` scratch、编译 mutex 和原生宿主。使用上面的证据函数可逐轮保存原始 Compiler、Output、trace 与 `scripts/TestLoader.swf` 哈希。

| 入口 | 本单验收期望与范围 |
|---|---|
| [run-wave-spawn-wheel-tests.ps1](../../../scripts/run-wave-spawn-wheel-tests.ps1) | **58 / 0**；`WaveSpawnWheelLivenessTest`，含收口后的 CF6 固定来源合同；生产 wheel、退避公平性、暂停子步续跑、事件退订；准入端口受控 |
| [run-wave-transaction-tests.ps1](../../../scripts/run-wave-transaction-tests.ps1) | **31 / 0**；真实 spawner/wheel/Dialogue/PauseManager/TimePool 与普通身份事务；素材加载和终态导航仍是 fixture 端口 |
| [run-wave-capacity-tests.ps1](../../../scripts/run-wave-capacity-tests.ps1) | **25 / 0**；真实 MC 与 EventCoordinator、生产死亡/退役、两次自然帧卸载及同路径替换；core 21 + async 4 |
| [run-stage-m-control-room-tests.ps1](../../../scripts/run-stage-m-control-room-tests.ps1) | **2 / 0** 和精确 XML 合同；控制室触发门、ForceFinishWave；不恢复旧手工/mock 计数的 7 项表象 |
| [run-stage-intro-tests.ps1](../../../scripts/run-stage-intro-tests.ps1) | 全部七个 suite 的 `ExpectedTracePatterns`；StageIntro、SceneTransition、BookComic、BookRunStory、炮塔和 BookRunRules 的 admission/恢复边界 |
| [run-stage-time-pool-tests.ps1](../../../scripts/run-stage-time-pool-tests.ps1) | **46 / 0，8 / 8 cases**；同帧 WaveSpawner→StageManager 仲裁与终态护栏 |
| [run-native-dialogue-tests.ps1](../../../scripts/run-native-dialogue-tests.ps1) | 该 runner 的精确 XMLSocket 行与全部生命周期断言；不可用纯 Web harness 代替 Flash socket 行为 |
| [run-cf6-fixed-roster-tests.ps1](../../../scripts/run-cf6-fixed-roster-tests.ps1) | wheel **58 / 0** + `Cf6SoldierRosterTest`；**158 materialized / 101 groups**、失败 0；固定来源 ordinal、坐标和重试身份 |
| [run-cf6-field-repair-tests.ps1](../../../scripts/run-cf6-field-repair-tests.ps1) | **624 / 624**：wheel 58、炮塔 122、WeaponAmmoRuntime 305、WeaponAmmoData 139；按 runner 的四组精确行签收 |
| [run-cf6-guard-asset-tests.ps1](../../../scripts/run-cf6-guard-asset-tests.ps1) | **22 actual timeline cases / 11 transformation cases**，所有断言失败 0；真实新发布保安素材的变身/死亡/容量交接 |
| [run-cf6-elder-asset-tests.ps1](../../../scripts/run-cf6-elder-asset-tests.ps1) | **46 actual timeline cases / 13 phase cases**，失败 0；两阶段连续交接及真实老头素材 |
| [run-armor-break-zombie-tests.ps1](../../../scripts/run-armor-break-zombie-tests.ps1) | **14 / 0**；原有破甲分支/烟雾/治疗合同；本套旧断言未覆盖完整后继交接，必须另做下表的真实换形验收 |

上述计数已核对当前候选 runner；后续合法变更仍以该候选 `ExpectedTracePatterns` 为机器真源。
旧 `WaveSpawnWheelTest` 的每拍重复拒绝期望已退休，三个调度/CF6 aggregate 均调用新的 Liveness suite，不能混用旧模板或旧 36/37 项回执。
先检查生成夹具一致，再运行必跑组。任何失败保留本轮现场并停止后续组，不降低期望或更换旧 SWF 使其变绿：

```powershell
node tools/cfn-451-452/build-capacity-native-fixture.js --check
if ($LASTEXITCODE -ne 0) { throw 'Regenerate and review the production lifecycle fixture before compile.' }
python -X utf8 -B tools/cf6-elder-assets/build-playtest-fixture.py --check
if ($LASTEXITCODE -ne 0) { throw 'Shared playtest fixture differs from its production sources.' }
$cfnSuites = @(
    'wave-spawn-wheel','wave-transaction','wave-capacity','stage-m-control-room',
    'stage-intro','stage-time-pool','native-dialogue','cf6-fixed-roster','cf6-field-repair',
    'cf6-guard-asset','cf6-elder-asset','armor-break-zombie'
)
foreach ($suite in $cfnSuites) {
    Invoke-CfnNativeStep -Name ('suite-' + $suite) -NativeArguments @(
        '-File',('scripts/run-' + $suite + '-tests.ps1'),'-TimeoutSeconds','900'
    ) -Outputs @('scripts/TestLoader.swf')
}
```

保安/老头若有视觉、贴尸、变身动画或帧时异常，再按各 runner 的真实参数执行 [Guard render](../../../scripts/run-cf6-guard-render-tests.ps1) / [Elder render](../../../scripts/run-cf6-elder-render-tests.ps1) 的 `-Capture` 等诊断分支；不得用截图存在代替 timeline 断言。
共享 [PlaytestFixture.as](../../../scripts/test-runners/cf6-playtest/PlaytestFixture.as) 已由原生成器整体再生并更新 manifest，不使用只手补一行桥调用的陈旧副本；Elder/Headbot 入口的生成一致性门继续保留。
Noah 的组合场景另执行 [run-noah-mother-tests.ps1](../../../scripts/run-noah-mother-tests.ps1)、[run-noah-mother-production-tests.ps1](../../../scripts/run-noah-mother-production-tests.ps1)（生产 producer-frame 7 / 0），并使用实际素材与 Loader；独立套件不替代下一节的全流程实机。

```powershell
foreach ($suite in @('noah-mother','noah-mother-production')) {
    Invoke-CfnNativeStep -Name ('suite-' + $suite) -NativeArguments @(
        '-File',('scripts/run-' + $suite + '-tests.ps1'),'-TimeoutSeconds','900'
    ) -Outputs @('scripts/TestLoader.swf')
}
```

### focused 原生证据边界

- 每轮必须有唯一闭合的 `FocusedTestRunId <domain> Start/Complete` 区块、所有该 runner 的期望行且零失败；健康门 `32K retry=0`，Compiler 新鲜 `0/0`。不能删除重复 runId 后拼出通过。
- 归档 Flash Player 原始 `flashlog.txt`（实际路径由运行环境/runner 给出）以及本轮 `scripts/flashlog.txt`。Output Panel 副本另存为 Output，不改名冒充原生 trace。
- 每个 fresh TestLoader 还接受现役 `codeSize < 60000` 门；可复核 `node tools/swf-function-sizes.js scripts/TestLoader.swf --max 60000 --top 15`。
- 容量 suite 限独立 focused TestLoader；它没有隔离任意现有游戏的 PauseManager claims，不承诺在已有暂停责任的游戏里无扰重入。
- 容量 native fixture 使用真实 MC/卸载链，但素材加载为 `createEmptyMovieClip` 端口；没有覆盖实际素材首帧、完整 Loader Noah/Mask 分支。源码执行版本的 25 条控制流通过也不证明 AVM1 卸载或同路径重绑定。
- 阻断、超时、缺 Complete、非零断言或原生未运行，分别记录 `BLOCKED` / `FAILED` / `NOT_RUN`，不得填 `PASS`。

## 5. 六个限容子图：必须测真实节奏和玩家压力

以 [配置裁决](../../stage-spawn-capacity-candidates.md#3-六个候选子图的本地体验重点) 为真源。每个子图至少覆盖正常装备和弱装备；简单难度与高难分别留证，高难至少明确本轮使用的是修罗还是地狱。
再对同图安排“友军高存活、长期占满”和“玩家/保护目标处于高生存压力”两种情形。记录角色等级、装备/技能/佣兵/宠物、难度、分支、地图序号和作者 SubStage id，不能只写关卡中文名。

| 关卡 / SubStage id | 共享普通友军 cap | 显式演员豁免 | 原生重点 |
|---|---:|---|---|
| 堕落城保卫战 / 0 | 6 | gazer、itinerant | 4/2/3 普通援军；中波 23 敌人期间，满容量不能阻塞敌军和波次推进；弱装完成性 |
| 堕落城保卫战 / 1 | 8 | lee、surveyor | 最后一波两组共 8 台空投，Interval 200 / 2000；原坐标、Delay、空投动画保留，记录 cap 导致的实际延迟 |
| 堕落城保卫战 / 3 | 6 | 浮士德、翅虎、火凤、黑龙 | 四名保护演员准时入场；跨波幸存者退场后，原有限配额继续准入 |
| 堕落城保卫战 / 4 | 6 | 保护仪器、吉他、键盘、主唱、tomboy | 最后 23 敌人和仪器保护压力；演员不得占用普通共享预算 |
| 大学城周边 / 3 | 4 | tomboy | 9/12/12/12 秒的前四波快速重叠；弱装修罗/地狱、49 敌方配额与实际友军入场量 |
| 摇滚内战 / 2 | 6 | 键盘、贝斯 | 普通援军 2+4+5+4；保护目标、击杀耗时、卡位及玩家参与度；不得把普通援军换成演员模板 |

保卫战 id 1 的空投原坐标为两组 `(1200,600)`、`(1400,620)`、`(800,520)`、`(700,580)`；比较落地顺序和因 cap 产生的等待，不能为更容易通过而改点或取消动画。
每轮同时记录 `configuredQuantity`、实际 `committed`、最终未消费 quota，以及终态取消的原因。
**定时波仍可在时间条件满足时进入下一波，最终终态仍会清理待刷任务；加 cap 后实际入场总量可能变化，即使 XML Quantity 一字未改。**
跨普通波次仍保留未消费有限任务；容量开放后要继续，不能提前扣 quantity、跳 ordinal 或变成无穷补员。
若最终取消使保护强度/战斗规模明显偏离，先把具体关卡、配额和录像交回配置候选裁决；不要通过删敌人、挪空投坐标或强制杀友军掩盖问题。

## 6. 组合场景矩阵与退出条件

通过已授权隔离槽的真实生产选关/书籍入口执行。需要人工控制的操作逐项记录；不要替换 StageEvent/WaveSpawner/死亡方法来伪造游戏通过。
对白事件对应的生产配置不存在时，原生事务 suite 负责该构造边界，记录为 fixture 覆盖；不声称全量 XML 已有相邻双对白碰撞。

| 场景 | 操作与观测 | 本项退出条件 |
|---|---|---|
| 快队列满容量活性 | 同时存在满额友军任务、可准入敌军与其它源任务；持续推进有效帧，再释放一个槽 | 敌军与其它任务能入场；受阻 wrapper/quota/ordinal 不变；有效快拍有界重试，无每帧反复尝试同项的空转 |
| 无阻塞原节奏 | 原有短间隔、普通槽、长延迟、事件触发分别跑；固定源和错峰落兵 | 成功路径顺序、400ms 等现役槽量化、固定坐标及 ordinal 与原合同一致；单拍暂停后不重复已经处理的子步 |
| 子图共享 + 点级容量 | 默认/left/right/front/back/固定坐标和数字出生点；两个来源共享同一 cap，显式豁免 | 共享普通友军不超过 cap；局部同阵营 QuantityMax 仍成立；豁免只豁免共享 cap，不自动豁免局部 cap |
| 剧情演员与第三方 | 八个 Dialogue+Enemy 保留即时布置；主角、佣兵、宠物、独立召唤、null 第三方分别观察 | 无票演员不偷扣普通波次来源；非普通生成不被错误纳入共享预算；第三方身份保持 |
| Start / StageIntro | 正常开场、阻塞对白、动画 intro、玩家未 ready、combat admission 尚未开放，再按生产流程解除 | 尚未第一波时仍有合法恢复驱动；冻结时 quota/隐藏门/HUD/WaveStarted 不抢跑；开放后只提交一次 |
| WaveFinished / WaveStarted | 波末阻塞对白、连续 FollowingEvent 对白链；WaveStarted 自己开启对白 | 下一波事务等全部真实阻塞责任解除；取消、失败、过图不能把旧 pending 交给新场景；最后一波只结算一次 |
| 隐藏门回调 | 实际隐藏点生成；受控原生 fixture 额外覆盖 goto 回调中同步申请暂停 | 恢复不重复开门、登记或 HUD；显示波次与已提交事务一致；旧 W 与 W2 的模式/剩余数正确 |
| 对话完成与取消 | 逐一走当前 UI 的正常结束、关闭/取消、Host 断线或拒绝回退、主动过图、失败；另叠加手动暂停和既有 panel/其它 lease，并交换释放顺序 | FollowingEvent 只按现役完成合同发布；取消不冒充正常完成；断线显式 fallback 单独记录；旧 session 回调不打到新世界；不释放别人的 claim |
| 三条剧情收尾 | 挑战混沌王末段、贫民窟 id 5 撤退、试炼场深处入口收尾 | 正常对白完成后各唯一 FollowingEvent 再 Finish；取消/过图不触发旧世界结算；原台词/事件参数保持 |
| 据点 M 控制室 | 未按 x=600 门交互先等待；按门触发对白+ForceFinishWave | 未触发时纯事件波不自动完结；触发后的时钟仍受暂停；对白结束才继续下一波，失败/过图撤销 pending |
| 存活退场 / 显示保留 | 真敌/友两模板，alive remove、业务退役 remainMovie、重复死亡与卸载、HP=0 的 deinit fallback | 容量和组件各释放一次；保留显示不保留业务占用；经验/掉落/尸体副作用不重复，玩家倒地/复活合同不改变 |
| 同名替换 / 旧世界 | 真 MC 同名替换，UnitRemoved 或贴尸同步回调重建；过图后迟到卸载 | 旧普通 ticket 可以终结，但不扣新来源/新世界，不清理后继组件；不会依赖已经重绑定的旧 MC 当身份 |
| 变身 / noCount | 六处资产：保安两形态、老头、黑白无常、黑龙、方舟兽王；另有 AS2 ArmorBreakZombieController 的兽化改造僵尸→兽化僵尸1。使用真实素材与实际 loader，含后继初始化中已退役 | 一个逻辑配额显式交接；旧体卸载不释放活后继；最终后继死亡释放一次；失败接替进入明确失败路径；破甲换形不得留下 pending+alive 总数而卡波 |
| Loader 失败 / Noah | 实际 linkage 和初始化路径；Noah 数量闸拒绝、再次允许、真 attach 失败、初始化中退役 | Noah 明确临时拒绝可重试且不消耗配额；其它失败不虚增、不无限吞/重试；Mask/实际首帧完整路径需实机验证 |
| TimePool / 同帧终态 | 核电站 id 3 `nuclear_escape`、残垣断壁 id 0/1 `find_keyboard`、闹市区 id 0/1/2 `find_soldiers`；暂停/恢复、跨子图池继承、波末与池到期同帧、失败后旧 tick | 有效帧时钟一致冻结；波次与 StageManager 保持既有同帧仲裁；终态后无迟到重复完成/失败 |
| 角斗与特殊模式 | DEATH MATCH角斗场、竞技/标定自管源；兵工厂 id 3 两组 NoCount 点；书籍 CF6 固定落兵与 requiredCount 消费者 | 自管负计数仍成立，读取不领管；NoCount/MapNoCount 和 Noah requiredCount 保留；2×999 配额不能误作同屏峰值 |
| 快速重进 / 取消 | 对话中退出重进、最终波取消待刷、重复 init/close、失败后重新进入相同关卡 | 无旧回调/事件订阅残留；新的世界身份和有限任务独立，旧 pending 不复活；无新平行暂停权威 |

`军阀火焰兵.swf` 是已加载但当前无已知生成入口的 legacy 素材，作者源缺失；相关证据见 [loaded-legacy-flamethrower.json](assets/loaded-legacy-flamethrower.json)。
不能为让测试“覆盖”它而新增生产注册，也不能称已迁移或已在现役关卡复现。将来恢复投放须先恢复作者并完成其专门迁移/发布。

## 7. 诊断采集：帧率、有效帧和容量分开

[capture-wave-state.as](../../../tools/cfn-451-452/capture-wave-state.as) 是 owned 本地测试帧的一次性 include 探针，**默认关闭且不链接进生产 asLoader**。
先在受控隔离诊断入口、该阶段第一次出生提交前显式设 `_root.__waveSpawnDiagnostics = true`；进入目标 world 后再执行探针。不要为了开探针绕过原生阶段 admission。
探针每秒只读扫描一次世界，三分钟、开关关闭或世界普通 identity 变化时自动退出；跨子图需在新 world 显式重新布置。
探针自动退出不等于恢复所有诊断状态，结束本轮时把开关恢复到此前值，默认应为关闭；保存原始日志后删除本轮 probe/临时 include，避免进入生产闭包。

| 字段 | 正确口径 |
|---|---|
| `fps`、`maxFrameMs` | probe 的 enterFrame 交付速率与采样窗口最大帧间隔；与 wall-clock 同步记录，不等于完整 GPU 呈现指标 |
| `effectiveFrames`、`waveTick`、`retryTick` | 前者按 server.gameFrameAdvanced 与 `_root.暂停` 观察；后两者反映生产调度进度。intro/admission 另有 gate，不能只凭 effectiveFrames 推断波次应已推进 |
| `managed`、`waveAllies` | 当前世界账本的受共享 cap 约束友军、全部普通波次友军；后者可包含显式豁免；不是世界全部友军 |
| `peakManaged`、`peakWaveAllies` | 诊断开启期间由 commit 更新的账本峰值；必须阶段开始前开启，晚开不能恢复过去峰值；不得手工减计数“校准” |
| `totalHpPositive`、`friendlyHpPositive`、`visibleBodies` | **1Hz 世界抽样值**，含独立生成和显示保留的不同范围；不能称全世界精确瞬时峰值 |
| `rejected`、`committed`、`released` | 诊断期的业务计数；配合场景时段、cap 和生成路径解释，不能把 rejected 当实际漏刷数 |
| `enemyPendingAlive`、`fast`、`retry`、`pointer` | 清场计数与调度积压观测；不是全部单位的物理数量，保留 MapNoCount、NoCount 和特殊消费者语义 |

每轮保留原始 `[WAVE_CAPACITY_PROBE]` 行，标明探针安装/启用时间、阶段普通身份、是否中途关开。
报告至少列相同硬件/Host/装备/难度条件下的 FPS 采样分布、最差一秒窗口、`maxFrameMs`、有效帧数和实际推进时长；一秒采样不能推导逐帧 p95。
比较冻结基线与候选时，明确两组真实 SWF 和 Cfx 注入身份。不能把不匹配的旧已发布 SWF 当作已证明与冻结源码相同的基线。
暂停期间 FPS 可以继续变化，但 `waveTick`/重试时钟/TimePool 不得因墙钟流逝补债；恢复后观察生产任务继续，而不是让探针执行修复。

## 8. 签收记录、停止与回退

每项场景记录以下最小事实，不填预期结果冒充实测：

| 类别 | 必需证据 |
|---|---|
| 输入 | 冻结基线、候选 commit/tree 与工作树差异；恢复的 Cfx 真源/注入版本；closure JSON 哈希；实际 XML 与全部 36 SWF 哈希 |
| 环境 | 机器/系统、CS6/Flash Player/Host 版本与实际程序路径，隔离槽、装备/技能/佣兵/宠物、难度/分支、分辨率、时间及时区 |
| 编译 | 每目标 command/target/output、开始结束、退出码、新鲜 Compiler `0/0` 原件、Output、mtime/size/hash；三包完整 result/日志目录 |
| focused | runner/template/suite 身份、原始 trace、唯一 runId、精确断言数、零失败、32K retry、TestLoader SWF 身份及尺寸门 |
| 场景 | 操作步骤与实际经过的生产路径；configured/committed/cancelled quota、限容等待/恢复、最终结束原因；关键对白/门/HUD/换形录像或截图 |
| 性能 | 原始 probe/Host 日志、实际采样口径、FPS 与有效帧分栏；托管峰值与 1Hz 世界样本分栏；必要时基线对照及环境差异 |
| 结论 | 每项 `PASS` / `FAILED` / `BLOCKED` / `NOT_RUN`，异常复现条件、风险与下一步；不把局部逻辑通过写成全游戏或正式发布通过 |

停止条件包括：任一目标来源不明或不匹配、Cfx 行为未保全、编译未知/超时、缺 fresh `0/0`、重复/缺失 runId、同名新实例被旧回调清理、满容量导致可准入任务饥饿、错误重奖/重尸、取消触发旧结算、保护演员迟到或正常流程无法结束。
性能/平衡项若没有合格对照或低装备高难实测，记录待验；不自行宣称候选 cap 已完成平衡。

编译/播放器异常按 [现役恢复合同](../../../agentsDoc/testing-details.md#flash-recovery) 核对原请求、宿主、任务、迟到输出及 scratch 原字节，保留原始失败；不删除锁、marker 或反复盲编。
三包 journal 恢复只能走 [CS6 工具说明](../../../scripts/FlashCS6自动化编译.md) 的既有流程，不能手拷其中一包。美术回退只使用本轮确切旧产物备份，并在候选消费者停止后恢复该同一组身份；保留所有新鲜失败证据。
游戏退出走生产正常退出/存档 fence，确认本轮隔离会话、测试播放器和临时探针实际停止；未知持久写按其原合同处理，不以关窗当未执行。

完成后分别回填 #451 与 #452：#451 记录调度活性、容量/全量配置、六个候选体验和资产生命周期；#452 记录对话暂停、波次事务、有效时钟、事件恢复顺序及相关原生回归。
两者均附同一候选身份和实际证据路径，明确仍未验的组合。原生验收通过也不自动授予 main 合并、Issue 关闭或 runtime promotion。
