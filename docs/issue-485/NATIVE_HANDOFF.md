# #485 最小现场交接：标准根入口、CET 保留、保存退出重载

状态：**待现场执行 / NOT_DEPLOYED**。仅验证 PR #486 的完整 unsigned candidate；不重建每日包，不改正式安装或正式 manifest，不晋升 Runtime，不合并 main，不关闭 Issue。云端已完成的源码、双 host、闭包负控与启动诊断探针不在现场重复。

## 1. 交付身份与两台设备

每个交付目录只放一份可信回执及其对应 ZIP。优先复测包含保存退出修复的本机候选 `23e381e54e`（`CFN-486-Local-Receipt.json`），原云端候选 `2023646d21`（`CFN-485-Delivery-Receipt-20261219.json`）用于对照。两者均未签署正式发布共识。缺回执或摘要不符时停止，不得混用。

| 项目 | 固定值 |
|---|---|
| 分支 / PR | `codex/cfn-485-cet-compat-r0r6` / `#486` |
| 冻结 main | `7793323c5206788e686936805f8a0ea9fceacf7b` |
| 候选源码 SHA / tree | 回执 `candidate.sourceCommit` / `candidate.sourceTree` |
| Actions run / artifact | 仅原云端候选有 `candidate.runUrl` / `candidate.artifactId`。本机候选标记为 local，不能沿用云端产物编号 |
| 原样 ZIP SHA-256 | 回执 `candidate.archiveSha256` |
| buildIdentityHash | 回执 `candidate.buildIdentityHash` |
| payloadClosureHash | 回执 `candidate.payloadClosureHash` |
| 原样 manifest SHA-256 | 回执 `candidate.manifestSha256` |
| r7 资源资格 | Issue #485 的 r7：冻结提交 `4be590f863b573290b430ba610128b5beda2b5dc`；现场另记所用原包 SHA-256 |

每台只跑一条完整旅程：**A：受影响的 Win10 原环境；B：真实进程 CET-on 的正常设备**。B 必须由本次实际 Core 的 `shadowStack=yes` 证明；CPU 支持 CET、Windows 11、设置页显示开启均不足以代签。缺少 B 就保留 `NOT_RUN`，不要为造样本改安全策略。A 若已更换 OS/.NET 或已有按镜像策略，记录现状；不能倒填成原故障环境通过。

现场 Agent 仅使用已授权设备、已有测试账号/profile 和干净 r7 测试资源。`$R7Resources` 是完整测试资源根，**不能指向玩家 Steam 安装、主开发工作区或用户资料目录**。如没有这样的干净资源或 profile，停止并记 `NOT_RUN`。Flash 的全局配额仍属于当前 profile，本流程不改配额、不伪造 APPDATA、不清空全局 SOL。

## 2. 装配一次：新目录 + 全套候选

在普通 Windows PowerShell 5.1 中逐段执行。先从已审阅的仓库取得 [FieldHandoff.ps1](../../tools/issue-485/FieldHandoff.ps1)，与可信回执、原样 ZIP 放在交付目录。通过下方固定值或 [#485 云端回执](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/485#issuecomment-7850164928) 核对来源、ZIP 和 manifest 摘要。不要采信候选包自行提供的脚本或摘要。

现场填写交付目录、干净资源根、已授权的 Steam 本体目录和全新的短路径 `$CaseRoot`。脚本从核验后的 ZIP 新解压候选。末级游戏根固定为 `resources`，不接受另一个解压目录或从旧包补 Runtime 文件。

单独复制 r7 的 `resources` 会漏掉上级的 Steam 客户端库。按 [SteamOwnershipCheck](../../launcher/src/Config/SteamOwnershipCheck.cs) 的发行布局从本机正版安装只读复制该文件到测试根的同级插件目录，核对签名和字节。不分发此文件，不修改正式安装。

优先保留完整 r7 解压布局，其中 `CFN-RAG-v3.0.2.exe` 与 `resources` 同级。仅在与原包摘要一致时将该配套终端带入测试目录。若只提供资源目录，记录终端未测，不把缺少终端的日志归为 CET 故障。不要带入个人终端设置或密钥。

```powershell
chcp.com 65001 > $null
$ErrorActionPreference = 'Stop'
$DeliveryRoot = 'C:\<本次交付文件目录>'
$R7Resources = 'C:\<干净已授权r7资源根>'
$BaseGameRoot = 'C:\<Steam本体根目录>'
$CaseRoot = 'C:\CF7-485-<设备代号>-<唯一时间戳>'
. (Join-Path $DeliveryRoot 'FieldHandoff.ps1')
$receipts = @('CFN-486-Local-Receipt.json','CFN-485-Delivery-Receipt-20261219.json' |
    Where-Object { Test-Path -LiteralPath (Join-Path $DeliveryRoot $_) -PathType Leaf })
if ($receipts.Count -ne 1) { throw '请在独立交付目录中放入唯一一份对应回执' }
$receipt = Get-Content -LiteralPath (Join-Path $DeliveryRoot $receipts[0]) -Raw -Encoding UTF8 | ConvertFrom-Json
$id = $receipt.candidate
if ($receipts[0] -eq 'CFN-486-Local-Receipt.json') {
    if ($receipt.schema -cne 'cfn-486-local-delivery.v1' -or
        $id.sourceCommit -cne '23e381e54e2b6f33e2342c29a62b6d716de0b10f' -or
        $id.sourceTree -cne 'c625a3e3859f8b01f13fedb24046ccf04350e104' -or
        $id.archiveSha256 -ine 'a50bc043e9d4a26e82a351e91ac044017d9dbc808f5ee3b9806bab8c146f0e89' -or
        $id.manifestSha256 -ine '09c980c28d03df78d7c80684b6f24d21b2c97bbfb2bcc8bd3278d1fc964327db') {
        throw '本机交付回执不匹配'
    }
} elseif ($receipt.schema -cne 'cfn-485-cloud-delivery.v1' -or
    $id.sourceCommit -cne '2023646d21b498f871e24b6624885463156c5d08' -or
    $id.sourceTree -cne '6efcc84f4c25cc69d1bea29d5092650c10940d9e' -or
    $id.artifactId -ne '17255972801' -or
    $id.archiveSha256 -ine '9ebc3f9a4038805de530231231e518a81996148acc009c562efde52a6ce6a24c' -or
    $id.manifestSha256 -ine '050dada65c6a860b9a7138613a1784f7261aae750f107f5daa3faee8512021bd') {
    throw '云端交付回执不匹配'
}
if (!$id.archiveFileName -or [IO.Path]::GetFileName($id.archiveFileName) -cne $id.archiveFileName) { throw 'ZIP 名称无效' }
$archive = Join-Path $DeliveryRoot $receipt.candidate.archiveFileName
$ExpectedIdentity = [string]$receipt.candidate.buildIdentityHash
$ExpectedClosure = [string]$receipt.candidate.payloadClosureHash
$ExpectedManifest = [string]$receipt.candidate.manifestSha256
if (@($ExpectedIdentity,$ExpectedClosure,$ExpectedManifest) |
    Where-Object { $_ -notmatch '^[0-9A-Fa-f]{64}$' }) { throw '交付身份未填写' }
$R7Resources = (Resolve-Path -LiteralPath $R7Resources).Path.TrimEnd('\')
$DeliveryRoot = (Resolve-Path -LiteralPath $DeliveryRoot).Path.TrimEnd('\')
$CaseRoot = [IO.Path]::GetFullPath($CaseRoot).TrimEnd('\')
if (Test-Path -LiteralPath $CaseRoot) { throw '测试目录已存在；不得覆盖或复用' }
if ($CaseRoot.StartsWith($R7Resources + '\',[StringComparison]::OrdinalIgnoreCase) -or
    $CaseRoot.StartsWith($DeliveryRoot + '\',[StringComparison]::OrdinalIgnoreCase)) {
    throw '测试目录不得嵌套在资源或交付目录中'
}
$Candidate = Join-Path $CaseRoot 'candidate'
Expand-Cf7FieldCandidate -Archive $archive -ArchiveSha256 $receipt.candidate.archiveSha256 -Destination $Candidate
foreach ($source in @($R7Resources,$Candidate)) {
    if ((Get-Item -LiteralPath $source).Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw '输入根不能是链接/junction'
    }
    if (Get-ChildItem -LiteralPath $source -Force -Recurse |
        Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint } |
        Select-Object -First 1) { throw '输入含链接/junction，停止装配' }
}
$manifest = Join-Path $Candidate 'runtime\cf7-runtime-manifest.tsv'
if ((Get-FileHash -LiteralPath $manifest -Algorithm SHA256).Hash -ine $ExpectedManifest) {
    throw 'manifest 与交付字节不一致'
}
$metadata = Get-Content -LiteralPath (Join-Path $Candidate 'runtime-build-metadata.v2.json') -Raw |
    ConvertFrom-Json
if ($metadata.schema -cne 'cf7-runtime-candidate-metadata.v2' -or
    $metadata.buildIdentityHash -ine $ExpectedIdentity -or
    $metadata.payloadClosureHash -ine $ExpectedClosure) { throw '候选身份不一致' }
$lines = Get-Content -LiteralPath $manifest
if ($lines -notcontains "buildIdentityHash`t$ExpectedIdentity" -or
    $lines -notcontains "payloadClosureHash`t$ExpectedClosure") { throw 'manifest 身份不一致' }
$TestRoot = Join-Path $CaseRoot 'resources'
$Evidence = Join-Path $CaseRoot 'evidence-private'
New-Item -ItemType Directory -Path $TestRoot,$Evidence | Out-Null
Copy-Cf7FieldSteamClient -BaseGameRoot $BaseGameRoot -CaseRoot $CaseRoot
$terminal = Join-Path (Split-Path -Parent $R7Resources) 'CFN-RAG-v3.0.2.exe'
if (Test-Path -LiteralPath $terminal -PathType Leaf) {
    $installed = Join-Path $CaseRoot 'CFN-RAG-v3.0.2.exe'
    [IO.File]::Copy($terminal, $installed, $false)
    if ((Get-FileHash -LiteralPath $installed).Hash -ine
        'b323418eafc9482e7523914be4d2c5cc9d59672b91d8ccf161e931303f90ef25') {
        throw '终端与 r7 原包不符，停止装配'
    }
} else { Write-Warning '本轮不覆盖通讯终端' }

# 仅复制授权测试资源；候选闭包与用户状态不从 r7 根继承。
$skip = @('runtime','saves','logs','tmp','.git','launcher_ports.json','steam_api64.dll','steam_appid.txt',
    'launcher_user_prefs.json','runtime-build-metadata.v2.json','CRAZYFLASHER7MercenaryEmpire.exe')
Get-ChildItem -LiteralPath $R7Resources -Force |
    Where-Object { $_.Name -notin $skip } |
    ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination $TestRoot -Recurse }
foreach ($name in @('runtime','CRAZYFLASHER7MercenaryEmpire.exe','runtime-build-metadata.v2.json')) {
    Copy-Item -LiteralPath (Join-Path $Candidate $name) -Destination $TestRoot -Recurse
}
$Bootstrap = Join-Path $TestRoot 'CRAZYFLASHER7MercenaryEmpire.exe'
foreach ($argument in @('--verify-runtime-only','--verify-only')) {
    Assert-Cf7FieldBootstrap -TestRoot $TestRoot -ManifestSha256 $ExpectedManifest
    $verify = Start-Process -FilePath $Bootstrap -ArgumentList $argument `
        -WorkingDirectory $TestRoot -PassThru -WindowStyle Hidden
    if (-not $verify.WaitForExit(60000)) { throw "$argument 超时；停止，不杀进程、不继续启动" }
    if ($verify.ExitCode -ne 0) { throw "$argument 失败：$($verify.ExitCode)" }
}
```

执行任一入口前，先在进程外检查复制后的 manifest 摘要及其中唯一根 EXE 的长度和 SHA-256。任一不符立即停止。随后由现役 Native 验证命令校验完整 runtime 和根资源，两条命令均不启动游戏。

**不要用 `automation/start.ps1 -CandidateRoot` 代替下面的标准入口。** 该脚本末端直接启动普通 `Core.exe`，绕过本次要验的 Native host 选择；也不要直接启动任一 Core、指定兼容 host、注入 ExitGuard/trusted runner 或修改 Steam 启动选项。

## 3. 只读采集与首次启动

先让 Steam 以有所有权的既有测试账号正常运行；不接管登录、不改所有权校验。确认没有别的 CF7/Flash 测试会话，不终止他人的进程。本次若出现运行时安装/UAC/系统修复提示，停止，记录前置环境未满足，不在本交接中安装或改策略。

```powershell
Get-CimInstance Win32_OperatingSystem | Select-Object Caption,Version,BuildNumber,OSArchitecture |
    ConvertTo-Json | Set-Content -Encoding UTF8 (Join-Path $Evidence 'os.json')
Get-CimInstance Win32_Processor | Select-Object Name |
    ConvertTo-Json | Set-Content -Encoding UTF8 (Join-Path $Evidence 'cpu.json')
Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion' |
    Select-Object DisplayVersion,CurrentBuildNumber,UBR |
    ConvertTo-Json | Set-Content -Encoding UTF8 (Join-Path $Evidence 'os-build.json')
if (Get-Command Get-ProcessMitigation -ErrorAction SilentlyContinue) {
    Get-ProcessMitigation -System | Out-File -Encoding UTF8 (Join-Path $Evidence 'policy-system-before.txt')
    foreach ($name in @('CRAZYFLASHER7MercenaryEmpire.Core.exe','CRAZYFLASHER7MercenaryEmpire.Core.Win10.exe')) {
        Get-ProcessMitigation -Name $name | Out-File -Encoding UTF8 (Join-Path $Evidence ($name + '-policy.txt'))
    }
}
if (Test-Path Env:CF7_EXITGUARD_PROBE) { throw '当前 shell 有 ExitGuard 探针；使用干净测试会话' }
if (Test-Path Env:CF7_BOOTSTRAP_ATTEMPT) { throw '使用未预置启动标识的测试会话' }
```

下面一段在首次及冷重载时各执行一次，分别指定 `first` 和 `reload`。不要复用目录。每轮只在确认前置条件后启动一次。

```powershell
$RunName = 'first' # 冷重载时改为 reload
$RunEvidence = Join-Path $Evidence $RunName
New-Item -ItemType Directory -Path $RunEvidence | Out-Null
Assert-Cf7FieldBootstrap -TestRoot $TestRoot -ManifestSha256 $ExpectedManifest
$StartedAt = Get-Date
$StartUtc = $StartedAt.ToUniversalTime().ToString('o')
# 根入口在 Steam 外启动。仅对子进程传入本体应用号，仍须通过真实订阅检查。
$oldApp = $env:SteamAppId
$oldGame = $env:SteamGameId
try {
    $env:SteamAppId = $env:SteamGameId = '2402310'
    $native = Start-Process -FilePath $Bootstrap -WorkingDirectory $TestRoot -PassThru
} finally {
    $env:SteamAppId = $oldApp
    $env:SteamGameId = $oldGame
}
```

这是一回标准**根入口 + Steam 所有权**旅程；不声称 Steam 商店“开始游戏”按钮已复验，因为那会指向正式安装。观察欢迎页出现后在同一 PowerShell 执行只读取证；卡死/错误则转第 5 节，不再发第二次启动：

```powershell
$cores = @(Get-CimInstance Win32_Process -Filter `
    "Name='CRAZYFLASHER7MercenaryEmpire.Core.exe' OR Name='CRAZYFLASHER7MercenaryEmpire.Core.Win10.exe'" |
    Where-Object { $_.ExecutablePath -and
        $_.ExecutablePath.StartsWith($TestRoot + '\runtime\',[StringComparison]::OrdinalIgnoreCase) })
if ($cores.Count -ne 1) { throw '不能唯一绑定本次 Core；停止并保存现场' }
$CorePid = [int]$cores[0].ProcessId
$process = Get-Process -Id $CorePid
if ($process.StartTime -lt $StartedAt -or $cores[0].ParentProcessId -ne $native.Id) {
    throw 'Core 不属于本轮引导，停止取证'
}
$cores | Select-Object ProcessId,ParentProcessId,CreationDate,ExecutablePath,CommandLine |
    ConvertTo-Json | Set-Content -Encoding UTF8 (Join-Path $RunEvidence 'core-process.json')
try {
    $process.Modules | Where-Object ModuleName -eq 'coreclr.dll' |
        Select-Object ModuleName,FileName,@{n='FileVersion';e={$_.FileVersionInfo.FileVersion}} |
        ConvertTo-Json | Set-Content -Encoding UTF8 (Join-Path $RunEvidence 'loaded-coreclr.json')
} catch { $_.Exception.Message | Set-Content -Encoding UTF8 (Join-Path $RunEvidence 'coreclr-query-error.txt') }
if (!$native.WaitForExit(15000)) { throw '观察未结束，保留现场' }
$attempt = Export-Cf7FieldStartup -LogPath (Join-Path $TestRoot 'logs\bootstrap.log') `
    -Destination (Join-Path $RunEvidence 'startup-selection.txt') `
    -CorePid $CorePid -CreationFileTime $process.StartTime.ToFileTimeUtc()
if ($native.ExitCode -ne 0) { throw '引导失败，保留现场' }
```

摘要保留本轮的 `[core-host]`、`[startup-handoff]` 和按 PID、创建 FILETIME 关联的 `core.handoff`（含 attempt）及相邻的 `core.main_enter`。同一份日志里的历史记录不能代签。两次 attempt 必须不同。未进入 Main、身份不明或采集失败时保留原日志和已取得的进程信息，不推断交接成功。

A 的目标匹配样本应记录 `selected=win10-compat`、实际兼容 Core 路径和 `shadowStack=no`，且保留 APC / imagePolicy 判据；若实际策略未知或运行时/系统已变化，保留差异，不能替原故障环境签字。若 `imagePolicy=present/unknown` 导致保持 standard，保留保护并如实记录，**不删除策略来强迫通过**。B 应为 `selected=standard`，且同一 `childPid` 的 `shadowStack=yes`。实际 CoreCLR 版本不可仅从已安装 runtime 列表推断。

## 4. 一次代表旅程 + 一次必要的重载

1. 欢迎页通过正常 **新建存档** UI 新建测试角色；角色名和显示名使用 `485A-<MMddHHmm>` / `485B-<MMddHHmm>`（展开后 13 个 ASCII 字符，符合角色名 1–15 字符范围）。当前 UI 由 Host 分配 `cf7_` + 28 位随机 hex 的物理槽，**不要把显示名当文件名，也不要编造指定 slot 的 CLI**。在 `resources/saves/` 的新 JSON 或日志记下实际槽；只操作这个新槽，不导入/克隆玩家档。
2. 正常进入游戏并确认本轮 `launch.state=Ready` 及可交互画面；完成既有 r7 验收中的一个短代表场景（例如新建角色的教学/一次普通战斗到返回基地）。记录具体场景、能确认的进度/背包/角色状态和时间。只需一个有限旅程，不扩大为全游戏回归。
3. 通过游戏现有**保存并退出**操作完成保存与正常退出，等明确成功和 Core/Flash 自然退出。保留本次 SafeExit/保存终态及新槽 JSON 的 SHA-256。未知写、超时、失败都立即停止；不能用关窗、杀进程或重开来解除未知状态。
4. **只有第 3 步明确成功后**，在第 3 节改用 `$RunName = 'reload'`，重新执行启动和只读取证两段。选择同一物理槽，确认 Ready 及记录状态读回，随后正常保存退出。核对两份启动摘要、实际宿主及读回进度。

启动器存活 5 秒、窗口可见、`core.main_enter`、`managed-entered`、`bootstrap.ready` 都不单独证明游戏 Ready。JSON 存在或一次 save ack 也不单独证明持久化；本单要求明确保存终态与新进程实际读回同时成立。显示名及物理槽规则依据 `SaveSlotKey.CreateNew()`、`GameLaunchFlow.TryCreateUnusedSlotKey()`；SOL 定位限定当前资源根，但全局配额仍需沿用既有测试 profile。

**每次退出后、下次启动前**，确认保存成功且本轮进程已结束，再在同一 PowerShell 会话中留存该轮日志。按本轮 PID 和输入会话核查实际出帧及播放器退出码。失败则保留原始记录并停止，不能拿另一次的成功覆盖。

```powershell
if (Get-Process -Id $CorePid -ErrorAction SilentlyContinue) { throw '本次 Core 尚未退出' }
$logCopy = Join-Path $RunEvidence 'launcher.log'
[IO.File]::Copy((Join-Path $TestRoot 'logs\launcher.log'), $logCopy, $false)
Assert-Cf7FieldPresentation -LogPath $logCopy -CorePid $CorePid
```

现场出现过 `install_hook win32=126`。即使已进入 Main、收到 Ready 并完成一次后台保存，该轮仍按画面失败记录，不能按 CET 初始化故障处理。优先使用事先确定的隔离测试路径，切换候选时先在所有消费者退出后完整归档旧目录，再在原位置创建空目录。禁止在现有安装上原地拼装。

## 5. 失败停止与回执

任一验证、启动、Ready、保存或重载失败即 `FAIL`，其后阶段 `NOT_RUN`。保存原始错误和首次失败时间；不点“重试”、不换 host、不改 DEP/CFG/CET/Exploit Protection、不改注册表、不安装更新、不重置 SOL。能正常关闭诊断框则正常关闭；不能关闭就保留现场交给操作者处理，不自动杀进程。

私有留存本测试根的 `logs/`（含可能的 DMP）、两个启动 attempt/PID、`startup-failure-latest.txt`、`startup-exit.jsonl`、相关 Application 事件和本测试槽保存摘要。只收集对应时间段与进程，不扫描/打包整个用户资料。**DMP、原始日志、完整路径、账号信息和存档正文不直接贴公共 Issue/PR**；公开回执只写脱敏事实、哈希和相对路径。无需新上传脚本或维护服务。

每台填一份以下短回执；缺观察就填 `NOT_RUN`，不能补猜。整体仅所有必要项 PASS 才为 PASS；B 的实际 CET-on 未证明时，其安全回归门仍是 NOT_RUN，即使能玩。

```text
device_alias: win10-affected | normal-cet-on
source_sha / build_identity / payload_closure / manifest_sha256:
artifact_run / r7_resource_receipt:
os_build_ubr / cpu / loaded_coreclr:
test_root_alias / existing_test_profile_confirmed: YES | NO
runtime_only_verify: PASS | FAIL | NOT_RUN
full_install_verify: PASS | FAIL | NOT_RUN
entry: isolated_root_with_steam_running
attempt_1 / pid_1 / selected_host / apc / image_policy / actual_shadow_stack:
managed_entry: PASS | FAIL | NOT_RUN
input_bridge_ready / frames_presented / flash_exit_code:
game_ready: PASS | FAIL | NOT_RUN
scene_name / scene_result: ... / PASS | FAIL | NOT_RUN
new_physical_slot / save_exit_result / isolated_json_sha256:
attempt_2 / pid_2 / same_slot_readback: ... / PASS | FAIL | NOT_RUN
normal_device_cet_preserved: PASS | FAIL | NOT_RUN
first_failure_code / first_failure_stage / stop_time:
private_evidence_relative_paths:
overall: PASS | FAIL | NOT_RUN
deployment: NOT_DEPLOYED
formal_steam_button_entry: NOT_RUN
```

执行完保留隔离目录供核对即可；不反向复制任何文件到正式安装。该现场回执最多证明本次完整候选在所列设备与旅程成立，不自动获得正式部署、广泛设备兼容或 Issue 关闭结论。
