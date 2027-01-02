# compile_test.ps1 - Agent 自动编译触发脚本 (PowerShell 版)
#
# 用法: powershell -File scripts/compile_test.ps1 -Target <目标> [-TimeoutSeconds <秒>]
#   -TimeoutSeconds 默认 30；低压平板 / 慢 CPU 编译耗时更长时调大，例如 -TimeoutSeconds 120

param(
    [ValidateRange(1, 3600)]
    [int]$TimeoutSeconds = 30,
    # asLoader publish 等「产出 SWF 而非 trace」场景：传 -VerifySwf scripts/asLoader.swf，
    # 成功路径会校验该 SWF 的 mtime/size 是否真刷新；marker 产出但 SWF 未重写 = 判失败(fail-closed)，
    # 对齐 testing-guide「0 错误 + scripts/asLoader.swf 已刷新」口径。默认空 = 不校验(普通 trace 测试不受影响)。
    [string]$VerifySwf = '',
    # 编译目标切换（免去手动切 Flash 活动文档）：
    #   test / testloader → scripts/TestLoader（带 trace；实际 suite 由被忽略的 scripts/TestLoader.as scratch runner 决定）
    #   publish / asloader → scripts/asLoader（发布 asLoader.swf；自动启用 -VerifySwf scripts/asLoader.swf）
    #   <FLA/XFL 路径>     → 指定文档（相对仓库根或绝对路径）
    #   <XFL 工程目录>    → 选取唯一直属 XFL。编译必须有明确目标。
    [string]$Target = '',
    # 对任意 -Target 强制 publish-only（doc.publish() 而非 testMovie）：编译产出 SWF + Compiler Errors，
    # 不启动测试播放器。publish/asloader 与 main 目标已隐含 publish；资源 FLA（如 things0）想避免弹播放器时显式加此开关。
    [switch]$PublishOnly,
    # Flash CS6 为 32 位进程；批量发布大型 XFL 时可在本轮 publish 的 SWF/诊断/terminal marker
    # 全部落盘后优雅退出 IDE，下一轮再由 FlashCS6Task 启动干净实例。testMovie 模式禁止使用。
    [switch]$QuitFlashAfterPublish,
    # 有界播放器控制，复用本事务/JSFL，仅关闭 Test Movie；不编译、不退出编辑器、不清未知闸。
    [switch]$StopTestPlayers,
    [switch]$QuitOwnedTestHost,
    [switch]$ClearOwnedTestOutput,
    [switch]$PlanOnly,
    [switch]$ForceFull,
    [switch]$Incremental,
    # A module parent may publish only its exact catalog XFL/SWF pair in a fixed workspace.
    [string]$ModuleWorkspace = '',
    [ValidateSet('weapon-animation','ak47-fire-kylin-assets')][string]$NativeCheck,
    [string]$NativeCheckRun,
    [ValidatePattern('^[0-9a-f]{32}$')][string]$FocusedRunId,
    [ValidateSet('Mirror','Overlay')][string]$ModuleLayout,
    [ValidateScript({ $_ -cmatch '^[a-z0-9][a-z0-9-]{0,55}$' })][string]$ExperimentOutput,
    [ValidateRange(0, 3600)][int]$LockWaitSeconds = 300
)

$ErrorActionPreference = 'Stop'
$childClock = [Diagnostics.Stopwatch]::StartNew()
$moduleObservations = [ordered]@{}
$observeModule = $false
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)

$ScriptDir = Split-Path -Parent $PSCommandPath
$ProjectDir = Split-Path -Parent $ScriptDir
$moduleRoot = $ProjectDir
. (Join-Path $ScriptDir 'flash-toolchain/compile-target.ps1')
. (Join-Path $ScriptDir 'flash-toolchain/host-binding.ps1')
$controlOnly = $StopTestPlayers -or $QuitOwnedTestHost -or $ClearOwnedTestOutput
$resolvedTarget = $null
$directModule = $null
if ($controlOnly) {
    if ($Target -or $VerifySwf -or $PublishOnly -or $QuitFlashAfterPublish -or $ModuleWorkspace) {
        throw 'Player control cannot be combined with compilation.'
    }
} else {
    $resolvedTarget = Resolve-Cf7CompileTarget -Target $Target -ProjectRoot $ProjectDir -VerifySwf $VerifySwf `
        -PublishOnly:$PublishOnly -ModuleWorkspace $ModuleWorkspace -ModuleChild:($env:CF7_FLASH_COMPILE_LEASE -like 'm1:*') `
        -FocusedChild:($env:CF7_FLASH_COMPILE_LEASE -like 'v1:*')
    if ($FocusedRunId -and ($env:CF7_FLASH_COMPILE_LEASE -notlike 'v1:*' -or $resolvedTarget.RequestedMode -ne 'test')) {
        throw 'Focused run evidence requires the validated focused parent and test mode.'
    }
    if ($resolvedTarget.RequestedMode -eq 'publish' -and -not $resolvedTarget.ExpectedOutputPath) {
        throw 'EXPECTED_SWF_REQUIRED: supply -VerifySwf with the output from the publish profile.'
    }
    if ($ModuleWorkspace) { $moduleRoot = [IO.Path]::GetFullPath($ModuleWorkspace).TrimEnd('\') }
    else { $directModule = $resolvedTarget.ModuleName }
    if ($QuitFlashAfterPublish -and $resolvedTarget.RequestedMode -ne 'publish') {
        throw '-QuitFlashAfterPublish requires a publish-only target.'
    }
    Write-Host ('[INFO] {0} -> {1} ({2})' -f $Target,$resolvedTarget.CanonicalPath,$resolvedTarget.RequestedMode)
}
Assert-Cf7FontAdmission $ProjectDir
$nativePlan = $null
if ($NativeCheck -or $NativeCheckRun) {
    if (-not $NativeCheck -or -not $NativeCheckRun -or $controlOnly -or $ModuleWorkspace -or -not $PublishOnly -or -not $VerifySwf) {
        throw 'Native checks require an explicit publish-only document, output and run ID.'
    }
    . (Join-Path $ScriptDir 'flash-toolchain/native-check.ps1')
    $nativePlan = Get-Cf7NativeCheckPlan $NativeCheck $NativeCheckRun $ProjectDir $resolvedTarget
}
$catalogFile = Join-Path $ProjectDir 'tools/asloader-modules.json'
$managedDirectory = Join-Path $ProjectDir 'tmp/asloader-artifact-set'
function Test-ManagedLoaderSet {
    foreach ($name in @('active.json','pending.json','last-good.json')) {
        if (Test-Path -LiteralPath (Join-Path $managedDirectory $name)) { return $true }
    }
    return $false
}
$publicModulePublish = $directModule -and $PublishOnly -and -not $env:CF7_FLASH_COMPILE_LEASE
$routeDirect = $publicModulePublish -and (Test-ManagedLoaderSet)
if ($publicModulePublish -and -not $routeDirect) {
    # A native first publish must seed the whole set. A legacy file-association
    # trigger still follows its pre-existing single-XFL flow on unmanaged roots.
    $directTrigger = Get-ScheduledTask -TaskName 'CompileTriggerTask' -ErrorAction SilentlyContinue
    $routeDirect = $directTrigger -and $directTrigger.Actions.Count -eq 1 -and
        [IO.Path]::GetFileName($directTrigger.Actions[0].Execute) -ieq 'Flash.exe'
}
if (($resolvedTarget.ResolvedAlias -eq 'publish' -or $routeDirect) -and (Test-Path -LiteralPath $catalogFile)) {
    if ($StopTestPlayers -or $QuitOwnedTestHost -or $ClearOwnedTestOutput) { throw 'Player control cannot be combined with publishing.' }
    $moduleTimeout=if($PSBoundParameters.ContainsKey('TimeoutSeconds')){$TimeoutSeconds}else{900}
    $moduleArgs=@('-NoProfile','-ExecutionPolicy','Bypass','-File',(Join-Path $ScriptDir 'publish-asloader-modules.ps1'),'-TimeoutSeconds',[string]$moduleTimeout)
    if($QuitFlashAfterPublish){$moduleArgs+='-QuitFlashAfterPublish'}
    if($routeDirect){$moduleArgs+=@('-ForceModule',$directModule)}
    if($ModuleLayout){$moduleArgs+=@('-ModuleLayout',$ModuleLayout)}
    if($ExperimentOutput){$moduleArgs+=@('-ExperimentOutput',$ExperimentOutput)}
    if($PSBoundParameters.ContainsKey('LockWaitSeconds')){$moduleArgs+=@('-LockWaitSeconds',[string]$LockWaitSeconds)}
    foreach ($switchName in @('PlanOnly','ForceFull','Incremental')) {
        if ($PSBoundParameters[$switchName]) { $moduleArgs += ('-' + $switchName) }
    }
    & powershell @moduleArgs
    exit $LASTEXITCODE
}
if ($PlanOnly -or $ForceFull -or $Incremental -or $ModuleLayout -or $ExperimentOutput) {
    throw 'Module options require -Target publish or a supported direct module publish.'
}
$Marker = Join-Path $ScriptDir 'publish_done.marker'
$ErrorMarker = Join-Path $ScriptDir 'publish_error.marker'
$UncertainMarker = Join-Path $ScriptDir 'compile_state_uncertain.marker'
$ReopenMarker = Join-Path $ScriptDir 'compile_reopen.marker'
$ScratchMarker = Join-Path $ScriptDir 'testloader_scratch_inflight.marker'
$QuitCfg = Join-Path $ScriptDir 'compile_quit_after_publish.cfg'
$CompileOutput = Join-Path $ScriptDir 'compile_output.txt'
$CompilerErrors = Join-Path $ScriptDir 'compiler_errors.txt'
$FlashLog = Join-Path $env:APPDATA 'Macromedia\Flash Player\Logs\flashlog.txt'
$LocalFlashLog = Join-Path $ScriptDir 'flashlog.txt'
$ScratchTransactionScript = Join-Path $ScriptDir 'test-runners\testloader-scratch-transaction.ps1'
. $ScratchTransactionScript
$LoaderFileName = 'cf7_compile_loader.jsfl'
$compileTriggered = $false
$compileTerminalObserved = $false
$compilePassed = $false
$terminalEvidence = $null
$nonTerminalUncertainWritten = $false
$compileUncertainToken = [System.Guid]::NewGuid().ToString('N')
$inFlightUncertainBody = $null
$script:cf7LastUncertainBody = $null

function Read-FlashLogBytes {
    param([Parameter(Mandatory = $true)][string]$Path)

    # 游戏或测试播放器可仍持有日志写句柄；读取本次打开时的固定长度快照。
    $stream = [System.IO.File]::Open(
        $Path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read,
        [System.IO.FileShare]::ReadWrite)
    try {
        $bytes = [byte[]]::new($stream.Length)
        $offset = 0
        while ($offset -lt $bytes.Length) {
            $read = $stream.Read($bytes, $offset, $bytes.Length - $offset)
            if ($read -le 0) { throw "Flash log changed length while reading: $Path" }
            $offset += $read
        }
        return ,$bytes
    } finally {
        $stream.Dispose()
    }
}

function Write-CompileUncertain {
    param([Parameter(Mandatory = $true)][string]$Reason)

    $body = '{0:o} | token={1} | {2}' -f
        [System.DateTime]::UtcNow, $compileUncertainToken, $Reason
    $mode = if ($script:cf7LastUncertainBody) { [IO.FileMode]::Open } else { [IO.FileMode]::CreateNew }
    try { $stream = [IO.File]::Open($UncertainMarker,$mode,[IO.FileAccess]::ReadWrite,[IO.FileShare]::Read) }
    catch [IO.IOException] {
        Write-Warning 'The uncertainty record could not be acquired. Preserve its original contents.'
        return $null
    }
    try {
        if ($mode -eq [IO.FileMode]::Open) {
            $reader = [IO.StreamReader]::new($stream,[Text.Encoding]::UTF8,$true,1024,$true)
            try { $previous = $reader.ReadToEnd() } finally { $reader.Dispose() }
            if ($previous -cne $script:cf7LastUncertainBody) {
                Write-Warning 'The uncertainty record changed; preserving it.'
                return $null
            }
            $stream.Position = 0
            $stream.SetLength(0)
        }
        $bytes = [Text.Encoding]::UTF8.GetBytes($body)
        $stream.Write($bytes,0,$bytes.Length)
        $stream.Flush($true)
        $script:cf7LastUncertainBody = $body
        return $body
    } finally { $stream.Dispose() }
}

function Remove-OwnedCompileUncertain {
    param([Parameter(Mandatory = $true)][string]$ExpectedBody)

    if (-not (Test-Path -LiteralPath $UncertainMarker)) {
        throw 'UNCERTAIN_CONFLICT: the in-flight marker disappeared before the bound terminal was consumed.'
    }
    $actualBody = [System.IO.File]::ReadAllText(
        $UncertainMarker, [System.Text.Encoding]::UTF8)
    if ($actualBody -ceq $ExpectedBody) {
        Remove-Item -LiteralPath $UncertainMarker
    } else {
        throw 'UNCERTAIN_CONFLICT: the in-flight marker changed; keep its original bytes.'
    }
}

function Confirm-Cf7TerminalInputs {
    param([switch]$Rejected)
    $expected=@{}
    $expected[$TargetCfg]=$targetUri
    $expected[$ModeCfg]=$modeBody
    if ($QuitFlashAfterPublish) { $expected[$QuitCfg]=$compileUncertainToken }
    $clear=@()
    foreach ($path in @($TargetCfg,$ModeCfg,$QuitCfg,$ReopenMarker,(Join-Path $ScriptDir 'testplayer_control.cfg'))) {
        if (-not (Test-Path -LiteralPath $path)) { continue }
        if (-not $Rejected -or -not $expected.ContainsKey($path) -or [IO.File]::ReadAllText($path) -cne $expected[$path]) {
            throw "CONFLICTING_RECEIPTS: unexpected instruction at terminal: $path"
        }
        $clear += $path
    }
    foreach ($path in $clear) { Remove-Item -LiteralPath $path -ErrorAction Stop }
}

function Save-Cf7FailedCompileEvidence {
    $dir = Join-Path $ProjectDir ('tmp/flash-toolchain/failures/' + $compileUncertainToken)
    [void][IO.Directory]::CreateDirectory($dir)
    foreach ($file in @($Marker,$ErrorMarker,$ReopenMarker,$UncertainMarker,$CompileOutput,$CompilerErrors,$LocalFlashLog)) {
        if ([IO.File]::Exists($file)) {
            [IO.File]::Copy($file,(Join-Path $dir ([IO.Path]::GetFileName($file))),$false)
        }
    }
    if ($terminalEvidence) {
        $saved = Join-Path $dir $terminalEvidence.Name
        if (-not [IO.File]::Exists($saved)) { [IO.File]::WriteAllBytes($saved,$terminalEvidence.Bytes) }
    }
    Write-Host ('[INFO] 本轮失败证据: ' + $dir)
}

function Get-FlashVaSnapshot {
    $procs = @(Get-Process -Name Flash -ErrorAction SilentlyContinue)
    if ($procs.Count -eq 0) {
        return $null
    }
    $p = $procs[0]
    if ($observeModule) {
        foreach ($process in $procs) {
            $created = $null
            $cpu = $null
            try { $created = $process.StartTime.ToUniversalTime().ToString('o') } catch {}
            try {
                $processorTime = $process.TotalProcessorTime
                if ($null -ne $processorTime) { $cpu = $processorTime.TotalSeconds }
            } catch {}
            $identity = '{0}/{1}' -f $process.Id, $created
            $virtual = [math]::Round($process.VirtualMemorySize64 / 1MB, 1)
            $sample = $moduleObservations[$identity]
            if (-not $sample) {
                $sample = [ordered]@{pid=$process.Id; createdUtc=$created; firstAtSeconds=$childClock.Elapsed.TotalSeconds
                    startVirtualMiB=$virtual; sampledPeakVirtualMiB=$virtual; firstCpuSeconds=$cpu; samples=0}
                $moduleObservations[$identity] = $sample
            }
            $sample.samples += 1
            $sample.sampledPeakVirtualMiB = [math]::Max($virtual, $sample.sampledPeakVirtualMiB)
            $sample.lastVirtualMiB = $virtual
            $sample.lifetimePeakVirtualMiB = [math]::Round($process.PeakVirtualMemorySize64 / 1MB, 1)
            $sample.lastAtSeconds = $childClock.Elapsed.TotalSeconds
            $sample.cpuDeltaSeconds = if ($created -and $null -ne $cpu -and $null -ne $sample.firstCpuSeconds) {
                $cpu - $sample.firstCpuSeconds
            } else { $null }
        }
    }
    $cpuSeconds = $null
    try {
        $processorTime = $p.TotalProcessorTime
        if ($null -ne $processorTime) { $cpuSeconds = [math]::Round($processorTime.TotalSeconds, 1) }
    } catch {}
    $responding = $null
    try {
        if ($null -ne $p.Responding) { $responding = [bool]$p.Responding }
    } catch {}
    return [pscustomobject]@{
        Pid            = $p.Id
        VirtualMiB     = [math]::Round($p.VirtualMemorySize64 / 1MB, 1)
        PeakVirtualMiB = [math]::Round($p.PeakVirtualMemorySize64 / 1MB, 1)
        PrivateMiB     = [math]::Round($p.PrivateMemorySize64 / 1MB, 1)
        Responding     = $responding
        CpuSeconds     = $cpuSeconds
    }
}

function Get-ValidatedFlashLifecycleTask {
    param([Parameter(Mandatory = $true)]$TaskMode)

    $editorTask = Get-ScheduledTask -TaskName 'FlashCS6Task' -ErrorAction Stop
    Assert-Cf7TaskPrincipal $editorTask
    $execPath = if ($editorTask.Actions.Count -eq 1) {
        ($editorTask.Actions[0].Execute | Out-String).Trim()
    } else {
        ''
    }
    $execValid = if ($TaskMode.IsNative) {
        $execPath -ieq $TaskMode.Execute
    } else {
        ([System.IO.Path]::GetFileName($execPath) -ieq 'Flash.exe') -and
            (Test-Path -LiteralPath $execPath -PathType Leaf)
    }
    if ($editorTask.Actions.Count -ne 1 -or
        -not $execValid -or
        -not [string]::IsNullOrWhiteSpace($editorTask.Actions[0].Arguments) -or
        $editorTask.Principal.RunLevel -ne 'Highest' -or
        $editorTask.Settings.ExecutionTimeLimit -ne 'PT0S') {
        throw 'FlashCS6Task must launch the same CS6 executable without arguments or a time limit.'
    }
    return $editorTask
}

function Convert-ToJsflUri {
    param([Parameter(Mandatory = $true)][string]$Path)

    $resolved = (Resolve-Path -LiteralPath $Path).Path.Replace('\', '/')
    return 'file:///' + $resolved.Replace(':', '|')
}

function Get-CommandsDirForProject {
    param([Parameter(Mandatory = $true)][string]$ProjectDir)

    $cfgBase = Join-Path $env:LOCALAPPDATA 'Adobe\Flash CS6'
    if (-not (Test-Path $cfgBase)) {
        return $null
    }

    $expectedUri = Convert-ToJsflUri $ProjectDir
    $candidates = @()
    Get-ChildItem $cfgBase -Directory -ErrorAction SilentlyContinue | ForEach-Object {
        $commandsDir = Join-Path $_.FullName 'Configuration\Commands'
        if (-not (Test-Path $commandsDir)) {
            return
        }

        $projectCfg = Join-Path $commandsDir 'flash_project_path.cfg'
        $projectUri = if (Test-Path $projectCfg) {
            (Get-Content -Raw -Encoding UTF8 $projectCfg).Trim()
        } else {
            $null
        }

        $candidates += [pscustomobject]@{
            Lang        = $_.Name
            CommandsDir = $commandsDir
            ProjectUri  = $projectUri
        }
    }

    $matched = $candidates | Where-Object { $_.ProjectUri -eq $expectedUri } | Select-Object -First 1
    if ($matched) {
        return $matched.CommandsDir
    }

    $fallback = $null
    $fallbackRank = [int]::MaxValue
    foreach ($candidate in $candidates) {
        $candidateRank = Get-LangRank $candidate.Lang
        if ((-not $fallback) -or $candidateRank -lt $fallbackRank -or ($candidateRank -eq $fallbackRank -and $candidate.Lang -lt $fallback.Lang)) {
            $fallback = $candidate
            $fallbackRank = $candidateRank
        }
    }

    if ($fallback) {
        return $fallback.CommandsDir
    }

    return $null
}

function Get-LangRank {
    param([string]$Lang)

    switch ($Lang) {
        'zh_CN' { return 0 }
        'en_US' { return 1 }
        default { return 2 }
    }
}

function Get-TaskMode {
    param(
        [Parameter(Mandatory = $true)]$Task,
        [Parameter(Mandatory = $true)][string]$ExpectedLoaderPath
    )

    if ($Task.Actions.Count -ne 1) { throw "Unexpected CompileTriggerTask action count." }
    $action = $Task.Actions[0]
    $executeName = [System.IO.Path]::GetFileName(($action.Execute | Out-String).Trim())
    $arguments = ($action.Arguments | Out-String).Trim()

    $isNative = $executeName -ieq 'Flash.exe' -and $arguments -eq ('"{0}"' -f $ExpectedLoaderPath) -and
        (Test-Path -LiteralPath $action.Execute -PathType Leaf)
    $isDirect = $executeName -ieq 'cmd.exe' -and $arguments -eq ('/c start "" "{0}"' -f $ExpectedLoaderPath)
    return [pscustomobject]@{
        Execute   = $action.Execute
        Arguments = $arguments
        IsNative  = $isNative
        IsDirect  = $isDirect
    }
}

$commandsDir = Get-CommandsDirForProject -ProjectDir $ProjectDir
if (-not $commandsDir) {
    Write-Host '[ERROR] 找不到当前项目对应的 Flash Commands 目录，请先运行 scripts/setup_compile_env.bat'
    exit 1
}

$projectCfgPath = Join-Path $commandsDir 'flash_project_path.cfg'
$expectedProjectUri = Convert-ToJsflUri $ProjectDir
$loaderPath = Join-Path $commandsDir $LoaderFileName
if (-not (Test-Path $loaderPath)) {
    Write-Host ('[ERROR] 缺少 Loader: {0}' -f $loaderPath)
    Write-Host '        请重新运行 scripts/setup_compile_env.bat'
    exit 1
}

try {
    $task = Get-ScheduledTask -TaskName 'CompileTriggerTask' -ErrorAction Stop
} catch {
    if ($_.CategoryInfo.Category -eq 'PermissionDenied' -or
        $_.FullyQualifiedErrorId -match '0x80041003') {
        Write-Host '[ERROR] 当前进程无权读取 CompileTriggerTask（Task Scheduler 返回 Access Denied）'
        Write-Host '        这通常表示命令运行在受限 Windows 沙箱中，不代表计划任务缺失。'
        Write-Host '        请批准该编译命令在沙箱外运行；仅在沙箱外仍报告任务缺失时才重跑 setup_compile_env.bat。'
    } else {
        Write-Host '[ERROR] CompileTriggerTask 未找到，请先运行 scripts/setup_compile_env.bat'
    }
    exit 1
}

$taskMode = Get-TaskMode -Task $task -ExpectedLoaderPath $loaderPath
if (-not ($taskMode.IsNative -or $taskMode.IsDirect)) {
    Write-Host '[ERROR] CompileTriggerTask 不是受支持的触发方式，请重新运行 scripts/setup_compile_env.bat'
    Write-Host ('        Execute  : {0}' -f $taskMode.Execute)
    Write-Host ('        Arguments: {0}' -f $taskMode.Arguments)
    exit 1
}

if (-not $taskMode.IsNative) {
    Write-Host '[WARN] CompileTriggerTask 仍依赖 .jsfl 文件关联，可能弹出打开方式或 UAC。以管理员身份重跑 setup 可切到显式调用 CS6。'
}

# 所有编译目标共用 compile_target/mode cfg、marker 与诊断文件；跨进程并发会串目标或伪造新鲜证据。
$normalizedCompileRoot = [System.IO.Path]::GetFullPath($ProjectDir).TrimEnd('\').ToUpperInvariant()
$compileHasher = [System.Security.Cryptography.SHA256]::Create()
try {
    $compileRepoHash = ([System.BitConverter]::ToString(
        $compileHasher.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($normalizedCompileRoot)))).
        Replace('-', '').Substring(0, 24)
} finally {
    $compileHasher.Dispose()
}
$effectiveLockWait = if ($PSBoundParameters.ContainsKey('LockWaitSeconds')) { $LockWaitSeconds } else { Get-Cf7LockWaitSeconds -DefaultSeconds $LockWaitSeconds }
$compileMutex = [System.Threading.Mutex]::new(
    $false, 'Local\CF7_FlashCompile_' + $compileRepoHash)
$compileMutexAcquired = $false
# 单机仅有一个共享 Flash.exe 实例、全局 Commands 配置与 ASO 缓存目录；增加机器级互斥锁并支持有界排队。
$machineCompileMutex = [System.Threading.Mutex]::new(
    $false, 'Local\CF7_FlashCompile_MachineGlobal')
$machineCompileMutexAcquired = $false
$activeLockMetaPath = $null
$hostFence = $null
$controlHandles = [Collections.Generic.List[IO.FileStream]]::new()
$compileLease = [string]$env:CF7_FLASH_COMPILE_LEASE
$machineLease = [string]$env:CF7_FLASH_MACHINE_LEASE
$leaseOwnerPid = 0
try {
    if ([string]::IsNullOrWhiteSpace($compileLease)) {
        $repoWaitDeadline = [DateTime]::UtcNow.AddSeconds($effectiveLockWait)
        $repoWaitAnnounced = $false
        do {
            $sliceMs = if ($effectiveLockWait -le 0) { 0 } else {
                $remMs = [int][Math]::Ceiling(($repoWaitDeadline - [DateTime]::UtcNow).TotalMilliseconds)
                if ($remMs -le 0) { 0 } else { [Math]::Min(1000, $remMs) }
            }
            try {
                $compileMutexAcquired = $compileMutex.WaitOne($sliceMs)
            } catch [System.Threading.AbandonedMutexException] {
                $compileMutexAcquired = $true
                [void](Write-CompileUncertain 'repository compile mutex was abandoned')
                Write-Host '[ERROR] 上一个编译进程异常退出；Flash/JSFL 可能仍会迟到写入，确认运行态与 marker 后再重试。'
                exit 1
            }
            if ($compileMutexAcquired) { break }
            if ($effectiveLockWait -gt 0 -and -not $repoWaitAnnounced) {
                $repoWaitAnnounced = $true
                Write-Host ('[INFO] 同一仓库已有 Flash 编译在运行；自动排队等待，上限 {0}s...' -f $effectiveLockWait)
            }
        } while ($effectiveLockWait -gt 0 -and [DateTime]::UtcNow -lt $repoWaitDeadline)
        if (-not $compileMutexAcquired) {
            Write-Host ('[ERROR] 同一仓库已有 Flash 编译在运行（等待 {0}s 超时）；拒绝覆盖共享 cfg/marker/诊断文件。' -f $effectiveLockWait)
            exit 1
        }
    } else {
        # Focused runners install a temporary TestLoader entry and therefore own this
        # mutex across install -> compile -> evidence consumption -> restore. The
        # nonce is process-local (inherited only by this child); the probe makes an
        # accidentally supplied lease fail closed unless another process really
        # holds the repository compile mutex.
        $expectedLeasePattern = '^(v1|m1):' + [regex]::Escape($compileRepoHash) +
            ':\d+:[0-9a-f]{32}$'
        if ($compileLease -notmatch $expectedLeasePattern) {
            Write-Host '[ERROR] CF7_FLASH_COMPILE_LEASE 格式或仓库身份不匹配。'
            exit 1
        }
        $leaseOwnerPid = [int]($compileLease.Split(':')[2])
        if (-not (Test-Cf7CompileParent $leaseOwnerPid -ModuleChild:($compileLease.StartsWith('m1:')))) {
            throw 'LEASE_OWNER_MISMATCH: this process is not a child of the declared live compiler owner.'
        }
        if ($compileLease.StartsWith('m1:')) {
            # A module parent owns the same repository mutex without installing
            # TestLoader scratch. Its lease only admits catalogued publish XFLs.
            if (-not $PublishOnly -or -not $Target -or $StopTestPlayers -or $QuitOwnedTestHost -or $ClearOwnedTestOutput) { throw 'Module compile lease only admits explicit module publishing.' }
            $leaseTarget = $resolvedTarget.CanonicalPath
            $leaseSwf = $resolvedTarget.ExpectedOutputPath
            if (-not $resolvedTarget.ModuleName -or -not $VerifySwf) { throw 'Module lease requires exactly one catalog XFL/SWF pair.' }
            $observeModule = $true
            if ($ModuleWorkspace) {
                $shadowScripts = (Join-Path $moduleRoot 'scripts') + '\'
                foreach ($leaf in @($leaseTarget, $leaseSwf)) {
                    $full = [IO.Path]::GetFullPath($leaf)
                    if (-not $full.StartsWith($shadowScripts, [StringComparison]::OrdinalIgnoreCase)) {
                        throw 'Shadow module target is outside its scripts directory.'
                    }
                    for ($p=$full; $p -ine $ProjectDir; $p=Split-Path -Parent $p) {
                        if ((Test-Path -LiteralPath $p) -and ((Get-Item -LiteralPath $p -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
                            throw ('A shadow module path is redirected: ' + $p)
                        }
                    }
                }
                $profile = [xml][IO.File]::ReadAllText((Join-Path (Split-Path -Parent $leaseTarget) 'PublishSettings.xml'))
                $format = $profile.SelectSingleNode('/flash_profiles/flash_profile[@current="true"]/PublishFormatProperties')
                if (-not $format -or $format.flashFileName -cne [IO.Path]::GetFileName($leaseSwf) -or
                    $format.flash -ne '1' -or $format.flashDefaultName -ne '0') { throw 'Shadow publish profile does not target its catalog SWF.' }
            }
        }
        $leaseProbeAcquired = $false
        try {
            try {
                $leaseProbeAcquired = $compileMutex.WaitOne(0)
            } catch [System.Threading.AbandonedMutexException] {
                $leaseProbeAcquired = $true
                [void](Write-CompileUncertain 'focused parent compile mutex was abandoned')
            }
            if ($leaseProbeAcquired) {
                Write-Host '[ERROR] 编译 lease 没有对应的父进程 mutex；拒绝无锁执行。'
                exit 1
            }
        } finally {
            if ($leaseProbeAcquired) {
                $compileMutex.ReleaseMutex()
            }
        }
        Write-Host '[INFO] 复用父流程持有的仓库编译 mutex。'
    }
    if (-not [string]::IsNullOrWhiteSpace($compileLease) -and $machineLease -ceq $compileLease) {
        $machineProbeAcquired = $false
        try {
            try {
                $machineProbeAcquired = $machineCompileMutex.WaitOne(0)
            } catch [System.Threading.AbandonedMutexException] {
                $machineProbeAcquired = $true
                [void](Write-CompileUncertain 'parent machine-global Flash compile mutex was abandoned')
            }
            if ($machineProbeAcquired) {
                Write-Host '[ERROR] 机器级编译 lease 没有对应的父进程 mutex；拒绝无锁执行。'
                exit 1
            }
        } finally {
            if ($machineProbeAcquired) {
                $machineCompileMutex.ReleaseMutex()
            }
        }
    } else {
        $machineWaitDeadline = [DateTime]::UtcNow.AddSeconds($effectiveLockWait)
        $machineWaitAnnounced = $false
        do {
            $sliceMs = if ($effectiveLockWait -le 0) { 0 } else {
                $remMs = [int][Math]::Ceiling(($machineWaitDeadline - [DateTime]::UtcNow).TotalMilliseconds)
                if ($remMs -le 0) { 0 } else { [Math]::Min(1000, $remMs) }
            }
            try {
                $machineCompileMutexAcquired = $machineCompileMutex.WaitOne($sliceMs)
            } catch [System.Threading.AbandonedMutexException] {
                $machineCompileMutexAcquired = $true
                [void](Write-CompileUncertain 'machine-global Flash compile mutex was abandoned')
                Write-Host '[ERROR] 本机上一个 Flash 编译进程异常中断；请先确认 Flash/计划任务静止并核对 marker 后再重试。'
                exit 1
            }
            if ($machineCompileMutexAcquired) { break }
            if ($effectiveLockWait -gt 0 -and -not $machineWaitAnnounced) {
                $machineWaitAnnounced = $true
                $holderText = ''
                $metaPath = Get-Cf7ActiveLockMetadataPath -CommandsDirectory $commandsDir
                if ($metaPath -and [IO.File]::Exists($metaPath)) {
                    try {
                        $meta = [IO.File]::ReadAllText($metaPath, [Text.UTF8Encoding]::new($false)) | ConvertFrom-Json
                        if ($meta.pid) { $holderText = " (当前持锁 PID=$($meta.pid), op=$($meta.operation), root=$($meta.projectRoot))" }
                    } catch {}
                }
                Write-Host ('[INFO] 本机另一工作树或会话正在驱动 Flash CS6{0}；自动排队等待，上限 {1}s...' -f $holderText, $effectiveLockWait)
            }
        } while ($effectiveLockWait -gt 0 -and [DateTime]::UtcNow -lt $machineWaitDeadline)
        if (-not $machineCompileMutexAcquired) {
            Write-Host ('[ERROR] 本机另一工作树或会话正在驱动 Flash CS6（等待 {0}s 超时）；拒绝跨目录并发抢占单实例宿主。' -f $effectiveLockWait)
            exit 1
        }
        $activeLockMetaPath = Write-Cf7ActiveLockMetadata -ProjectRoot $ProjectDir -Operation $(if($controlOnly){'control'}else{"compile:$Target"}) -CommandsDirectory $commandsDir
    }
    $hostFence = Enter-Cf7HostMutex 'Global\CF7_FlashCompile_ScheduledTasks' $ProjectDir -WaitSeconds $effectiveLockWait -CommandsDirectory $commandsDir
    if ($taskMode.IsNative) {
        [void](Sync-Cf7CompileBinding -ProjectRoot $ProjectDir -CommandsDirectory $commandsDir -LoaderPath $loaderPath)
    }
    Assert-Cf7FontAdmission $ProjectDir
    $expectedLoader = Join-Path $ScriptDir 'flash-toolchain/cf7_compile_loader.jsfl'
    foreach ($path in @($PSCommandPath, $loaderPath, $projectCfgPath, $expectedLoader,
            (Join-Path $ScriptDir 'compile_action.jsfl'), (Join-Path $ScriptDir 'flash-toolchain/compile-target.ps1'),
            (Join-Path $ScriptDir 'flash-toolchain/host-binding.ps1'))) {
        $controlHandles.Add([IO.File]::Open($path,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read))
    }
    if ([IO.File]::ReadAllText($projectCfgPath).Trim() -ine $expectedProjectUri -or
        (Get-FileHash -LiteralPath $loaderPath).Hash -ne (Get-FileHash -LiteralPath $expectedLoader).Hash) {
        throw 'BINDING_CHANGED: install the matching CS6 loader in an idle maintenance window.'
    }
    if ($nativePlan) {
        foreach ($path in @($nativePlan.Manifest,$nativePlan.Script,$nativePlan.Input,(Join-Path $ScriptDir 'flash-toolchain/native-check.ps1'))) {
            $controlHandles.Add([IO.File]::Open($path,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read))
        }
        $checked = Get-Cf7NativeCheckPlan $NativeCheck $NativeCheckRun $ProjectDir $resolvedTarget
        if ($checked.Script -ine $nativePlan.Script -or $checked.Input -ine $nativePlan.Input -or $checked.Report -ine $nativePlan.Report) { throw 'NATIVE_CHECK_CHANGED' }
    }
    $checkedTask = Get-ScheduledTask -TaskPath '\' -TaskName 'CompileTriggerTask' -ErrorAction Stop
    Assert-Cf7TaskPrincipal $checkedTask
    $checkedMode = Get-TaskMode -Task $checkedTask -ExpectedLoaderPath $loaderPath
    if ($checkedMode.Execute -ine $taskMode.Execute -or $checkedMode.Arguments -ine $taskMode.Arguments) { throw 'TASK_BINDING_CHANGED' }
    try {
        Assert-Cf7TestLoaderScratchAdmission -MarkerPath $ScratchMarker `
            -RunnerPath (Join-Path $ScriptDir 'TestLoader.as') `
            -RepoHash $compileRepoHash -CompileLease $(if($compileLease.StartsWith('m1:')){''}else{$compileLease}) `
            -LeaseOwnerPid $leaseOwnerPid
    } catch {
        Write-Host ('[ERROR] {0}' -f $_.Exception.Message)
        exit 1
    }
    if ($StopTestPlayers -or $QuitOwnedTestHost -or $ClearOwnedTestOutput) {
        if (Test-Path -LiteralPath $UncertainMarker) { throw 'UNRESOLVED_COMPILE: retain the existing request and its player.' }
        if ($Target -or $VerifySwf -or $PublishOnly -or $QuitFlashAfterPublish) {
            throw 'StopTestPlayers cannot be combined with compilation or editor-exit options.'
        }
        . (Join-Path $ScriptDir 'test-runners/testplayer-control.ps1')
        if (([int]$StopTestPlayers.IsPresent + [int]$QuitOwnedTestHost.IsPresent + [int]$ClearOwnedTestOutput.IsPresent) -ne 1) { throw 'Select exactly one player control operation.' }
        $controlOperation = if ($QuitOwnedTestHost) {'quit_owned_test_host'} elseif ($ClearOwnedTestOutput) {'clear_owned_test_output'} else {'stop_test_players'}
        if ($ClearOwnedTestOutput -and [string]::IsNullOrWhiteSpace($compileLease)) { throw 'Output clear requires the active focused scratch lease.' }
        $controlTimeout = if ($ClearOwnedTestOutput) {30} else {10}
        $stopResult = Invoke-Cf7StopTestPlayers -ScriptsDirectory $ScriptDir -Operation $controlOperation -ControlTimeoutSeconds $controlTimeout
        Write-Host ('[OK] CS6 控制已实际核对，operation={0}；证据：{1}' -f $controlOperation,$stopResult.receipts)
        return
    }
    if (Test-Path -LiteralPath (Join-Path $ScriptDir 'testplayer_control.cfg')) {
        throw 'Unacknowledged test player control blocks compilation; inspect its receipt before recovery.'
    }
    if (([string]::IsNullOrWhiteSpace($compileLease) -or $compileLease.StartsWith('m1:')) -and
        (Test-Path -LiteralPath (Join-Path $ScriptDir 'testhost_ownership.marker'))) {
        throw 'An unrecovered owned test host lease blocks ordinary compilation; preserve its documents and inspect its receipts.'
    }
    if (Test-Path -LiteralPath $UncertainMarker) {
        Write-Host '[ERROR] 检测到 scripts/compile_state_uncertain.marker；上一轮可能仍有迟到的 Flash/JSFL 写入。'
        Write-Host '        读取原请求及迟到诊断，按 scripts/FlashCS6自动化编译.md 核对宿主和实际产物。'
        exit 1
    }

# 编译目标切换：把 -Target 解析成具体 FLA/XFL，写 scripts/compile_target.cfg（file:/// URI）供 compile_action.jsfl 读取。
if ($directModule -and (Test-ManagedLoaderSet)) {
    throw 'A managed loader set must be built through -Target publish or an exact module -PublishOnly request.'
}
# 只在编译租约下提交已通过预检的精确文件身份。
$TargetCfg = Join-Path $ScriptDir 'compile_target.cfg'
$ModeCfg = Join-Path $ScriptDir 'compile_mode.cfg'
$QuitCfg = Join-Path $ScriptDir 'compile_quit_after_publish.cfg'
foreach ($pending in @($TargetCfg,$ModeCfg,$QuitCfg,$ReopenMarker,$Marker,$ErrorMarker)) {
    if (Test-Path -LiteralPath $pending -ErrorAction Stop) { throw "UNRESOLVED_INSTRUCTION: preserve and inspect $pending" }
}
$targetUri = $resolvedTarget.DocumentUri
$targetPath = $resolvedTarget.CanonicalPath
$compileMode = $resolvedTarget.RequestedMode
$VerifySwf = $resolvedTarget.ExpectedOutputPath
$isTestLoaderTarget = $targetPath -ieq (Join-Path $ProjectDir 'scripts/TestLoader/TestLoader.xfl')
$isAsLoaderTarget = [IO.Path]::GetFileName($targetPath) -ieq 'asLoader.xfl'
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
$functionSizeTool = Join-Path $ProjectDir 'tools/swf-function-sizes.js'
if ($isTestLoaderTarget -and (-not $nodeCmd -or -not (Test-Path -LiteralPath $functionSizeTool -PathType Leaf))) {
    throw 'TestLoader requires Node and tools/swf-function-sizes.js before dispatch.'
}

# [asLoader 重构 P0] 预编译 BOM 门：被 #include 的 .as 丢 BOM 会被 CS6 静默跳过
#   （DoAction 0 字节，compiler_errors 仍报 0 错误），现有冒烟链抓不到。先 fail-fast，
#   省掉一次 77-113s 的无效编译。非 TestLoader 目标在 node 缺失时仍降级为告警；
#   TestLoader 已在目标解析后 fail-fast，因为其 function codeSize<60000 是硬门。
$BomChecker = Join-Path $moduleRoot 'tools\check-bom.js'
if ($ModuleWorkspace -and -not (Test-Path -LiteralPath $BomChecker -PathType Leaf)) {
    throw 'Frozen asLoader BOM validator is missing.'
}
if (Test-Path $BomChecker) {
    if (-not $nodeCmd) {
        $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
    }
    if ($nodeCmd) {
        $bomScope = if ($ModuleWorkspace) { '--module-scope' } else { '--compile-scope' }
        Write-Host "[INFO] 预编译 BOM 门: check-bom $bomScope"
        & node $BomChecker --root $moduleRoot $bomScope
        if ($LASTEXITCODE -ne 0) {
            Write-Host '[ERROR] BOM 门失败：存在缺 BOM 的 #include .as，编译器会静默跳过其内容。修复后重试。'
            exit 1
        }
    } else {
        if ($ModuleWorkspace) { throw 'Node is required for the frozen asLoader BOM gate.' }
        Write-Host '[WARN] 未找到 node，跳过预编译 BOM 门（建议安装 node 以启用静默-跳过防护）'
    }
}


function Resolve-Cf7ArtPython {
    return Resolve-Cf7Python -Optional
}

# Only production XFLs use these copies. Isolated migration/test trees have their own recipe.
$skillLibraryPaths = @('flashswf/arts/things0.swf', 'flashswf/arts/new/Codex专用素材.swf')
$things0Owner = $null
$playerArtRoot = Join-Path $ProjectDir 'flashswf/arts'
if ($targetPath.StartsWith($playerArtRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase) -and
    ([IO.Path]::GetFileName($targetPath) -like 'things0*.xfl' -or [IO.Path]::GetFileName($targetPath) -eq 'things-new.fla')) {
    $layout = Get-Content -LiteralPath (Join-Path $ProjectDir 'tools/things0/modules.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    $verifyCopies = $targetPath -eq (Join-Path $ProjectDir ($layout.base + '/things0.xfl')) -or
                    $targetPath -eq (Join-Path $ProjectDir ($layout.parent + '.fla'))
    if ($targetPath -eq (Join-Path $ProjectDir ($layout.base + '/things0.xfl'))) { $things0Owner = 'base' }
    $copyOptions = @()
    foreach ($item in $layout.modules.PSObject.Properties) {
        $modulePath = $item.Value.path
        if ($item.Value.catalog) { $skillLibraryPaths += ($modulePath + '.swf') }
        if ($targetPath -eq (Join-Path $ProjectDir ($modulePath + '/' + (Split-Path $modulePath -Leaf) + '.xfl'))) {
            $verifyCopies = $true
            $things0Owner = $item.Name
            $copyOptions = @('--module', $item.Name)
        }
    }
    if ($verifyCopies) {
        $artPython = Resolve-Cf7ArtPython
        if (!$artPython) { throw 'Python is required for things0 mirror verification.' }
        Push-Location -LiteralPath $ProjectDir
        try {
            & $artPython -B -X utf8 -m tools.things0.sync @copyOptions
            if ($LASTEXITCODE) { throw 'Check the things0 shared art before publishing.' }
            if ($things0Owner) {
                & $artPython -B -X utf8 -m tools.things0.audio --library $things0Owner --prepare-cache
                if ($LASTEXITCODE) { throw 'Check things0 source, approved audio caches and cue mappings before publishing.' }
            }
            if ($things0Owner -eq 'base') {
                & $artPython -B -X utf8 -m tools.things0.locomotion
                if ($LASTEXITCODE) { throw 'Check the authored player gait timelines before publishing.' }
            }
        } finally { Pop-Location }
    }
}

$capturePlayerTrace = $compileMode -ne 'publish'
$flashLogBeforeItem = if ($capturePlayerTrace -and (Test-Path $FlashLog)) { Get-Item $FlashLog } else { $null }
$flashLogBefore = if ($flashLogBeforeItem) { $flashLogBeforeItem.LastWriteTimeUtc } else { $null }
$flashLogBeforeBytes = if ($flashLogBeforeItem) {
    Read-FlashLogBytes -Path $FlashLog
} else {
    [byte[]]@()
}
$flashLogBeforeSize = $flashLogBeforeBytes.Length
$compileOutputBefore = if (Test-Path $CompileOutput) { (Get-Item $CompileOutput).LastWriteTimeUtc } else { $null }
$compilerErrorsBefore = if (Test-Path $CompilerErrors) {
    $item = Get-Item $CompilerErrors
    '{0}|{1}|{2}' -f $item.LastWriteTimeUtc.Ticks, $item.Length,
        (Get-FileHash -LiteralPath $CompilerErrors -Algorithm SHA256).Hash
} else { $null }

# SWF 刷新门：触发前记录目标 SWF 的 mtime/size 基线（仅当 -VerifySwf 指定）
$VerifySwfPath = $null
$verifySwfBefore = $null
if ($VerifySwf) {
    $VerifySwfPath = if ([System.IO.Path]::IsPathRooted($VerifySwf)) { $VerifySwf } else { Join-Path $ProjectDir $VerifySwf }
    if (Test-Path -LiteralPath $VerifySwfPath) {
        $swfItemBefore = Get-Item -LiteralPath $VerifySwfPath
        $verifySwfBefore = [pscustomobject]@{ Mtime = $swfItemBefore.LastWriteTimeUtc; Size = $swfItemBefore.Length }
        Write-Host ('[INFO] SWF 刷新门已启用: {0} (基线 {1} bytes, {2})' -f $VerifySwfPath, $swfItemBefore.Length, $swfItemBefore.LastWriteTime)
    } else {
        Write-Host ('[INFO] SWF 刷新门已启用: {0} (基线不存在，成功路径要求其被新建)' -f $VerifySwfPath)
    }
}

# 32位 Flash CS6 虚拟地址空间上限为 4095.9 MiB，关闭文档不释放编译器全局 AST/符号表池已保留的 VA slab。
# asLoader 单次发布峰值约 3.75~3.97 GiB，要求干净宿主（<= 700 MiB）；其余目标在脏宿主 > 2400 MiB 时自动轮换。
# 若当前持有独占测试宿主租约（testhost_ownership.marker），保持原 PID 绑定，不在此处换宿主。
$coldEditor = $null
$startedEditorHere = $false
$preCompileVa = Get-FlashVaSnapshot
$isHeavyLoaderTarget = $isAsLoaderTarget -or ($targetPath -and ([IO.Path]::GetFileName($targetPath) -eq 'asLoaderShared.xfl'))
$vaRotateThresholdMiB = if ($isHeavyLoaderTarget) { 700.0 } else { 2400.0 }
if ($null -ne $preCompileVa -and
    $preCompileVa.VirtualMiB -gt $vaRotateThresholdMiB -and
    -not (Test-Path -LiteralPath (Join-Path $ScriptDir 'testhost_ownership.marker'))) {
    try {
        [void](Get-ValidatedFlashLifecycleTask -TaskMode $taskMode)
        Write-Host ('[INFO] 检测到 CS6 脏宿主 VA 水位偏高 (PID={0}, Virtual={1} MiB > {2} MiB 阈值)；编译前自动优雅轮换干净宿主...' -f
            $preCompileVa.Pid, $preCompileVa.VirtualMiB, $vaRotateThresholdMiB)
        . (Join-Path $ScriptDir 'test-runners/testplayer-control.ps1')
        $rotateResult = Invoke-Cf7StopTestPlayers -ScriptsDirectory $ScriptDir `
            -Operation 'quit_owned_test_host' -ControlTimeoutSeconds 30
        $exitDeadline = [DateTime]::UtcNow.AddSeconds(15)
        while ((Get-Process -Name Flash -ErrorAction SilentlyContinue) -and
               [DateTime]::UtcNow -lt $exitDeadline) {
            Start-Sleep -Milliseconds 250
        }
        if (Get-Process -Name Flash -ErrorAction SilentlyContinue) {
            throw 'quit_owned_test_host receipt observed, but Flash.exe did not exit within 15 seconds.'
        }
        Write-Host ('[INFO] 脏宿主已安全退出（证据：{0}）；即将冷启动干净 CS6 实例。' -f $rotateResult.receipts)
    } catch {
        Write-Host ('[ERROR] CS6 当前 VirtualSize={0} MiB 超过安全水位 {1} MiB，且无法安全自动轮换宿主：{2}' -f
            $preCompileVa.VirtualMiB, $vaRotateThresholdMiB, $_.Exception.Message)
        Write-Host '        若上述原因为人工启动的 CS6 或存在未保存文档，请先保存并关闭 CS6 后再执行编译。'
        exit 1
    }
}

# 30秒的触发任务只负责向已运行CS6递交JSFL，不能承接冷启动编辑器的生命周期。
# 否则大型目标尚未压缩完SWF，Task Scheduler便会终止CS6；外层timeout无法延长它。
if (($taskMode.IsNative -or $taskMode.IsDirect) -and
    -not (Get-Process -Name Flash -ErrorAction SilentlyContinue)) {
    $canColdStartViaLifecycleTask = $false
    try {
        [void](Get-ValidatedFlashLifecycleTask -TaskMode $taskMode)
        $canColdStartViaLifecycleTask = $true
    } catch {
        if ($taskMode.IsNative) {
            Write-Host ('[ERROR] 无法安全冷启动CS6，尚未触发编译：{0}' -f $_.Exception.Message)
            exit 1
        }
        Write-Host ('[WARN] FlashCS6Task 不可用，回退到传统触发器启动：{0}' -f $_.Exception.Message)
    }
    try {
        $coldStartTime = [DateTime]::UtcNow
        if ($canColdStartViaLifecycleTask) {
            Write-Host '[INFO] 冷启动CS6：复用已登记的不限时FlashCS6Task；编译触发任务不承接编辑器生命周期。'
            Start-ScheduledTask -TaskName 'FlashCS6Task' -ErrorAction Stop
        } else {
            # The legacy file association opens only the idle loader at this point.
            Start-ScheduledTask -TaskName 'CompileTriggerTask' -ErrorAction Stop
        }
        $editorDeadline = [DateTime]::UtcNow.AddSeconds(15)
        do {
            Start-Sleep -Milliseconds 250
            $editorProcess = Get-Process -Name Flash -ErrorAction SilentlyContinue | Select-Object -First 1
        } while (-not $editorProcess -and [DateTime]::UtcNow -lt $editorDeadline)
        if (-not $editorProcess) { throw 'CS6 did not start within 15 seconds.' }
        if ($taskMode.IsNative -and $editorProcess.StartTime.ToUniversalTime() -ge $coldStartTime.AddSeconds(-1) -and
            (Get-Cf7FlashImagePath $editorProcess) -ieq $taskMode.Execute -and @(Get-Process -Name Flash -ErrorAction Stop).Count -eq 1 -and
            (Get-ScheduledTask -TaskName 'FlashCS6Task' -TaskPath '\').State -eq 'Running') {
            $coldEditor = $editorProcess
        }
    } catch {
        Write-Host ('[ERROR] 无法安全冷启动CS6，尚未触发编译：{0}' -f $_.Exception.Message)
        exit 1
    }
    $startedEditorHere = $true
}

$editors = @(Get-Process -Name Flash -ErrorAction Stop)
if ($editors.Count -ne 1) { throw 'One identifiable CS6 editor is required for dispatch.' }
$expectedImage = if ($taskMode.IsNative) { $taskMode.Execute } else { Get-Cf7FlashImagePath $editors[0] }
if ([IO.Path]::GetFileName($expectedImage) -ine 'Flash.exe') { throw 'Unexpected Flash editor image.' }
$editorEpoch = Open-Cf7EditorEpoch $ScriptDir $editors[0] $expectedImage -CommandsDirectory $commandsDir
if ($startedEditorHere -or $taskMode.IsDirect) {
    Confirm-Cf7EditorReady $ScriptDir $editorEpoch -RequireEmpty:([bool]$coldEditor) -CommandsDirectory $commandsDir
}
$vaAtStart = Get-FlashVaSnapshot
$startVirtualMiB = if ($null -ne $vaAtStart) { $vaAtStart.VirtualMiB } else { 0.0 }
$maxPeakVirtualMiB = if ($null -ne $vaAtStart) { $vaAtStart.PeakVirtualMiB } else { 0.0 }

Write-Host ('[INFO] 触发编译... (超时 {0}s)' -f $TimeoutSeconds)
$compileStartedUtc = [System.DateTime]::UtcNow
$compileClock = [Diagnostics.Stopwatch]::StartNew()
$quitEditor = $null
if ($QuitFlashAfterPublish) {
    $quitHosts = @(Get-Process -Name Flash -ErrorAction Stop)
    if ($quitHosts.Count -ne 1 -or -not $taskMode.IsNative -or (Get-Cf7FlashImagePath $quitHosts[0]) -ine $taskMode.Execute) {
        throw 'Quit requires one identifiable native editor.'
    }
    $quitEditor = $quitHosts[0]
}
$hostOrigin = if ($coldEditor) { 'cold' } else { 'shared' }
$utf8 = [Text.UTF8Encoding]::new($false)
$outputUri = if ($resolvedTarget.ExpectedOutputPath) { ConvertTo-Cf7DocumentUri $resolvedTarget.ExpectedOutputPath } else { '-' }
$modeBody = @($compileMode,$compileUncertainToken,$hostOrigin,$targetUri,$outputUri) -join "`n"
if ($nativePlan) { $modeBody += "`n$NativeCheck`n$NativeCheckRun" }
$modeBody += "`n$editorEpoch"
$inFlightUncertainBody = Write-CompileUncertain ('in-flight; target={0}' -f $Target)
if (-not $inFlightUncertainBody) { throw 'UNCERTAIN_CONFLICT: dispatch was not attempted.' }
[IO.File]::WriteAllText($ModeCfg,$modeBody,$utf8)
if ($QuitFlashAfterPublish) { [IO.File]::WriteAllText($QuitCfg,$compileUncertainToken,$utf8) }
if ($FocusedRunId) {
    $intentDir = Join-Path $ProjectDir ('tmp/focused-testloader-recovery/' + $FocusedRunId)
    [void][IO.Directory]::CreateDirectory($intentDir)
    $intentPath = Get-Cf7CompilePath (Join-Path $intentDir 'compile-dispatch.json') $ProjectDir -AllowMissing
    $intent = @{runId=$FocusedRunId;request=$compileUncertainToken;target=$targetUri;ownerPid=$leaseOwnerPid} | ConvertTo-Json -Compress
    $stream = [IO.File]::Open($intentPath,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::Read)
    try { $bytes=$utf8.GetBytes($intent); $stream.Write($bytes,0,$bytes.Length); $stream.Flush($true) }
    finally { $stream.Dispose() }
}
[IO.File]::WriteAllText($TargetCfg,$targetUri,$utf8)
$compileTriggered = $true
$reopenRequestCount = 0
$lastProgressLogSeconds = 0.0
Start-ScheduledTask -TaskName 'CompileTriggerTask'

while ($compileClock.Elapsed.TotalSeconds -lt $TimeoutSeconds) {
    $vaSample = Get-FlashVaSnapshot
    if ($null -ne $vaSample -and $vaSample.PeakVirtualMiB -gt $maxPeakVirtualMiB) {
        $maxPeakVirtualMiB = $vaSample.PeakVirtualMiB
    }
    if ($TimeoutSeconds -ge 60 -and ($compileClock.Elapsed.TotalSeconds - $lastProgressLogSeconds) -ge 60) {
        $lastProgressLogSeconds = $compileClock.Elapsed.TotalSeconds
        if ($null -ne $vaSample) {
            $progressCpu = if ($null -ne $vaSample.CpuSeconds) { ('{0}s' -f $vaSample.CpuSeconds) } else { 'n/a' }
            $progressResp = if ($null -ne $vaSample.Responding) { [string]$vaSample.Responding } else { 'n/a' }
            Write-Host ('[INFO] [CS6 编译进行中] 已等待 {0}s / {1}s | PID={2} VA={3} MiB (峰值 {4} MiB) | CPU={5} | Responding={6}' -f
                [int]$compileClock.Elapsed.TotalSeconds, $TimeoutSeconds, $vaSample.Pid, $vaSample.VirtualMiB, $maxPeakVirtualMiB, $progressCpu, $progressResp)
        }
    }
    if ((Test-Path -LiteralPath $Marker) -and (Test-Path -LiteralPath $ErrorMarker)) {
        $nonTerminalUncertainWritten = $true
        throw 'CONFLICTING_RECEIPTS: done and error both exist. Preserve the request and diagnostics.'
    }
    if (Test-Path $Marker) {
        if ([IO.File]::ReadAllText($Marker) -cne ("ok`n" + $compileUncertainToken)) {
            $nonTerminalUncertainWritten = $true
            throw 'CONFLICTING_RECEIPTS: done does not identify this request.'
        }
        if ($quitEditor) {
            $quitEditor.Refresh()
            if (-not $quitEditor.HasExited -or (Get-ScheduledTask -TaskName 'CompileTriggerTask' -TaskPath '\').State -eq 'Running') {
                Start-Sleep -Milliseconds 150
                continue
            }
            if (Test-Path -LiteralPath $ErrorMarker) {
                $nonTerminalUncertainWritten = $true
                throw 'CONFLICTING_RECEIPTS: quit failed after publication.'
            }
        }
        Confirm-Cf7TerminalInputs
        $compileTerminalObserved = $true
        Remove-OwnedCompileUncertain -ExpectedBody $inFlightUncertainBody
        Write-Host ('[OK] 编译完成 ({0:N2}s)' -f $compileClock.Elapsed.TotalSeconds)
        $vaAtEnd = Get-FlashVaSnapshot
        if ($null -ne $vaAtEnd -and $vaAtEnd.PeakVirtualMiB -gt $maxPeakVirtualMiB) {
            $maxPeakVirtualMiB = $vaAtEnd.PeakVirtualMiB
        }
        if ($maxPeakVirtualMiB -gt 0 -or $null -ne $vaAtEnd) {
            $endResText = if ($null -ne $vaAtEnd) { ('{0} MiB' -f $vaAtEnd.VirtualMiB) } else { '已退出' }
            $peakPct = [math]::Round(($maxPeakVirtualMiB / 4095.9) * 100, 1)
            Write-Host ('[INFO] [CS6 VA 水位] 起点 {0} MiB -> 峰值 {1} MiB / 4095.9 MiB ({2}%) | 当前驻留 {3}' -f
                $startVirtualMiB, $maxPeakVirtualMiB, $peakPct, $endResText)
        }
        $terminalEvidence = @{Name=[IO.Path]::GetFileName($Marker);Bytes=[IO.File]::ReadAllBytes($Marker)}
        Remove-Item -LiteralPath $Marker -ErrorAction Stop

        $flashTraceContent = $null
        if ($capturePlayerTrace -and (Test-Path $FlashLog)) {
            $flashLogItem = Get-Item $FlashLog
            if ($flashLogBefore -and $flashLogItem.LastWriteTimeUtc -le $flashLogBefore) {
                Write-Host '[WARN] flashlog.txt 未刷新，本次 trace 可能还是旧日志'
            } else {
                $flashLogBytes = Read-FlashLogBytes -Path $FlashLog
                $flashTraceOffset = 0
                if ($flashLogBefore -and $flashLogBeforeSize -gt 0 -and
                    $flashLogBytes.Length -ge $flashLogBeforeSize) {
                    # Flash Player may either append to the existing log or truncate/rewrite it.
                    # Size growth alone cannot distinguish the two: a slightly larger rewritten
                    # run previously caused us to discard almost the entire fresh trace. Offset
                    # only when the complete old byte sequence is an exact prefix of the new file.
                    $isAppend = $true
                    for ($byteIndex = 0; $byteIndex -lt $flashLogBeforeSize; $byteIndex++) {
                        if ($flashLogBytes[$byteIndex] -ne $flashLogBeforeBytes[$byteIndex]) {
                            $isAppend = $false
                            break
                        }
                    }
                    if ($isAppend) {
                        $flashTraceOffset = $flashLogBeforeSize
                    }
                }
                $freshBytes = New-Object byte[] ($flashLogBytes.Length - $flashTraceOffset)
                if ($freshBytes.Length -gt 0) {
                    [System.Array]::Copy($flashLogBytes, $flashTraceOffset, $freshBytes, 0, $freshBytes.Length)
                }
                $flashTraceContent = [System.Text.UTF8Encoding]::new($false).GetString($freshBytes)
                Write-Host '=== FLASH TRACE OUTPUT ==='
                Write-Host $flashTraceContent
                Write-Host '=== END ==='
                [System.IO.File]::WriteAllText($LocalFlashLog, $flashTraceContent, [System.Text.UTF8Encoding]::new($false))
            }
        } elseif ($capturePlayerTrace) {
            Write-Host '[INFO] 本轮未发现播放器 trace 文件。'
        }

        $freshOutput = $false
        if (Test-Path $CompileOutput) {
            $compileOutputItem = Get-Item $CompileOutput
            if (($compileOutputBefore -and $compileOutputItem.LastWriteTimeUtc -le $compileOutputBefore) -or
                $compileOutputItem.LastWriteTimeUtc -lt $compileStartedUtc.AddSeconds(-1)) {
                Write-Host '[WARN] compile_output.txt 未刷新；若本次需要看 Output Panel，请直接检查 Flash IDE 面板'
            } else {
                $freshOutput = $true
                Write-Host ('[INFO] compile_output.txt 已刷新: {0}' -f $compileOutputItem.LastWriteTime)
            }
        }

        # Compiler Errors 是所有目标的成功必需证据：必须由本轮重新导出且严格为 0/0。
        $hasCompileError = $false
        if ($compileLease.StartsWith('m1:')) {
            $outputText = if ($freshOutput) { [IO.File]::ReadAllText($CompileOutput) } else { '' }
            if ($outputText -notmatch '(?m)^\[compile\] done\s*$') {
                Write-Host '[ERROR] Module publish lacks a fresh terminal Output Panel record.'
                $hasCompileError = $true
            }
            if ($outputText.Contains('[compile] ASO 32K branch detected')) {
                Write-Host '[ERROR] Module required a 32K recovery retry; see compile_output.txt.'
                $hasCompileError = $true
            }
        }
        if (-not (Test-Path $CompilerErrors)) {
            Write-Host '[ERROR] 本轮没有导出 compiler_errors.txt；不能用 marker 或 SWF 刷新替代编译器 0/0 证据。'
            $hasCompileError = $true
        } else {
            $compilerErrorsItem = Get-Item $CompilerErrors
            $compilerErrorsNow = '{0}|{1}|{2}' -f
                $compilerErrorsItem.LastWriteTimeUtc.Ticks,
                $compilerErrorsItem.Length,
                (Get-FileHash -LiteralPath $CompilerErrors -Algorithm SHA256).Hash
            $errContent = Get-Content -Path $CompilerErrors -Raw -Encoding UTF8
            if ($compilerErrorsNow -eq $compilerErrorsBefore -or
                $compilerErrorsItem.LastWriteTimeUtc -lt $compileStartedUtc.AddSeconds(-1)) {
                Write-Host '[ERROR] compiler_errors.txt 未由本轮刷新；拒绝复用旧的 0/0 证据。'
                $hasCompileError = $true
            } elseif ($errContent -notmatch '^\s*0\s+[^,\r\n]+,\s*0\s+[^,\r\n]+\s*$') {
                Write-Host '=== COMPILER ERRORS ==='
                Write-Host $errContent
                Write-Host '=== END COMPILER ERRORS ==='
                $hasCompileError = $true
            }
        }

        $hasTraceFailure = $false
        if ($flashTraceContent -and ($flashTraceContent -match '\[TEST_FAIL\]' -or $flashTraceContent -match '(^|[\r\n])\s*\[FAIL\]' -or $flashTraceContent -match 'Tests Failed:\s*[1-9]')) {
            Write-Host '[ERROR] Flash trace reported test failure ([TEST_FAIL] / [FAIL] / Tests Failed > 0)'
            $hasTraceFailure = $true
        }

        # SWF 刷新门（仅当 -VerifySwf 指定）：publish 模式不产 trace，靠 mtime/size 确认目标 SWF 真被重写，
        # 否则「marker 产出 + 0 错误」会与 testing-guide「SWF 已刷新」口径相反地假成功。
        $hasSwfStale = $false
        if ($VerifySwf) {
            if (Test-Path -LiteralPath $VerifySwfPath) {
                $swfNow = Get-Item -LiteralPath $VerifySwfPath
                if ((-not $verifySwfBefore) -or ($swfNow.LastWriteTimeUtc -gt $verifySwfBefore.Mtime) -or ($swfNow.Length -ne $verifySwfBefore.Size)) {
                    Write-Host ('[OK] 目标 SWF 已刷新: {0} ({1} bytes, {2})' -f $VerifySwfPath, $swfNow.Length, $swfNow.LastWriteTime)
                } else {
                    Write-Host ('[ERROR] 目标 SWF 未刷新: {0} (mtime/size 未变) — 编译 marker 产出但 SWF 未重写，按 testing-guide 口径判失败' -f $VerifySwfPath)
                    $hasSwfStale = $true
                }
            } else {
                Write-Host ('[ERROR] 目标 SWF 不存在: {0} — publish 未产出 SWF' -f $VerifySwfPath)
                $hasSwfStale = $true
            }
        }

        # TestLoader 编译后近墙门：codeSize 是 UI16，只能拦尚未越墙项；
        # canonical 源闭包度量只作调查信号，还须结合 fresh 行为证据。
        $hasFunctionSizeFailure = $false
        if ($isTestLoaderTarget -and -not $hasSwfStale) {
            $functionSizeTool = Join-Path $ProjectDir 'tools\swf-function-sizes.js'
            $testLoaderSwf = Join-Path $ProjectDir 'scripts\TestLoader.swf'
            if (-not (Test-Path $functionSizeTool) -or -not (Get-Command node -ErrorAction SilentlyContinue)) {
                Write-Host '[ERROR] TestLoader function codeSize 门缺少 node 或 tools/swf-function-sizes.js。'
                $hasFunctionSizeFailure = $true
            } else {
                & node $functionSizeTool $testLoaderSwf --max 60000 --top 5
                if ($LASTEXITCODE -ne 0) {
                    Write-Host '[ERROR] TestLoader 存在 codeSize >= 60000B 的近墙函数。'
                    $hasFunctionSizeFailure = $true
                }
            }
        }

        $hasOwnershipFailure = $false
        $ownershipRelative = $null
        $hasInheritanceFailure = $false
        if (-not $isTestLoaderTarget -and $VerifySwfPath -and
            $VerifySwfPath.StartsWith($moduleRoot + [System.IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase) -and
            -not ($hasCompileError -or $hasTraceFailure -or $hasSwfStale)) {
            $ownershipRelative = $VerifySwfPath.Substring($moduleRoot.Length + 1).Replace('\', '/')
            $moduleName=$null
            $moduleCatalogPath=Join-Path $moduleRoot 'tools/asloader-modules.json'
            if(Test-Path -LiteralPath $moduleCatalogPath) {
                $moduleCatalog=Get-Content -LiteralPath $moduleCatalogPath -Raw -Encoding UTF8 | ConvertFrom-Json
                foreach($name in @('resident','shared','boot')) {if($moduleCatalog.$name.swf -eq $ownershipRelative){$moduleName=$name}}
            }
            if ($moduleName) {
                & node (Join-Path $ProjectDir 'tools/audit-as2-class-embedding.js') --root $moduleRoot --module $moduleName
                if ($LASTEXITCODE -ne 0) { $hasOwnershipFailure = $true }
            } elseif ($ownershipRelative -eq 'scripts/asLoader.swf' -or
                $ownershipRelative -eq 'CRAZYFLASHER7MercenaryEmpire.swf' -or
                $ownershipRelative.StartsWith('flashswf/')) {
                & node (Join-Path $ProjectDir 'tools/audit-as2-class-embedding.js') --swf $ownershipRelative
                if ($LASTEXITCODE -ne 0) { $hasOwnershipFailure = $true }
                if ($ownershipRelative -eq 'scripts/asLoader.swf' -and -not $hasOwnershipFailure) {
                    & node (Join-Path $ProjectDir 'tools/check-as2-inheritance-order.js') --swf $VerifySwfPath
                    if ($LASTEXITCODE -ne 0) {
                        Write-Host '[ERROR] asLoader 运行类的父类注册顺序校验失败。'
                        $hasInheritanceFailure = $true
                    }
                }
            }
        }

        $hasDerivedFailure = $false
        $skillLibrary = $ownershipRelative -in $skillLibraryPaths
        # Validate the actual publish output, including a custom profile.
        if ($PublishOnly -and $things0Owner -and $VerifySwfPath -and
            -not ($hasCompileError -or $hasTraceFailure -or $hasSwfStale -or $hasOwnershipFailure)) {
            Push-Location -LiteralPath $ProjectDir
            try {
                & $artPython -B -X utf8 -m tools.things0.sounds --library $things0Owner --swf $VerifySwfPath
                $hasDerivedFailure = $LASTEXITCODE -ne 0
            } finally { Pop-Location }
            if ($hasDerivedFailure) { Write-Host '[ERROR] things0 已登记音效变化，请核对声音缓存与发布设置。' }
        }
        if ($PublishOnly -and -not $hasDerivedFailure -and $ownershipRelative -like 'flashswf/*' -and
            -not ($hasCompileError -or $hasTraceFailure -or $hasSwfStale -or $hasOwnershipFailure)) {
            # python 解析：PATH 上的 python 可能是 WindowsApps stub（存在但一律 9009），过滤后回退 .workbuddy 便携安装；
            # 找不到可用解释器则告警降级（不伪装成验证通过）。
            $pythonExe = Resolve-Cf7ArtPython
            if ($pythonExe) {
                & $pythonExe -B -X utf8 (Join-Path $ProjectDir 'tools/combat-fx-assets/after_publish.py') --swf $VerifySwfPath --published-xfl $targetPath
                $hasDerivedFailure = $LASTEXITCODE -ne 0
                if ($hasDerivedFailure) { Write-Host '[ERROR] 战斗美术派生未通过，详见对应目录、图集或声音的验证结果。' }
                if ($skillLibrary -and -not $hasDerivedFailure) {
                    Push-Location -LiteralPath $ProjectDir
                    try {
                        & $pythonExe -B -X utf8 -m tools.skill_catalog
                        $hasDerivedFailure = $LASTEXITCODE -ne 0
                    } finally { Pop-Location }
                    if ($hasDerivedFailure) { Write-Host '[ERROR] 技能库未更新，请核对已发布的 XFL、SWF 与技能表。' }
                }
            } else {
                if ($skillLibrary) { Write-Warning '未检测到可用 Python，技能库尚未刷新。下次读取时会重新生成。' }
                Write-Host '[WARN] 未找到 python（PATH 仅有 WindowsApps stub 且无 .workbuddy 回退），跳过战斗美术派生验证；素材库清单内目标请先配置 python。'
            }
        }
        if ($hasCompileError -or $hasTraceFailure -or $hasSwfStale -or $hasFunctionSizeFailure -or $hasOwnershipFailure -or $hasInheritanceFailure -or $hasDerivedFailure) {
            exit 1
        }
        $compilePassed = $true
        exit 0
    }

    if (Test-Path $ErrorMarker) {
        $failureBody = [IO.File]::ReadAllText($ErrorMarker) -split '\r?\n',3
        if ($failureBody.Count -ne 3 -or $failureBody[0] -cne 'rejected' -or $failureBody[1] -cne $compileUncertainToken) {
            $nonTerminalUncertainWritten = $true
            throw ('JSFL failed with unresolved resource state. Preserve the marker and diagnostic: ' + ($failureBody -join ' '))
        }
        Confirm-Cf7TerminalInputs -Rejected
        $compileTerminalObserved = $true
        Remove-OwnedCompileUncertain -ExpectedBody $inFlightUncertainBody
        Write-Host '[ERROR] 编译失败:'
        Get-Content -Path $ErrorMarker -Encoding UTF8
        $terminalEvidence = @{Name=[IO.Path]::GetFileName($ErrorMarker);Bytes=[IO.File]::ReadAllBytes($ErrorMarker)}
        Remove-Item -LiteralPath $ErrorMarker -ErrorAction Stop
        exit 1
    }

    if (-not (Get-Process -Name Flash -ErrorAction SilentlyContinue)) {
        $idleNativeTasks = @((Get-ScheduledTask -TaskName 'FlashCS6Task'),(Get-ScheduledTask -TaskName 'CompileTriggerTask'))
        if (@($idleNativeTasks | Where-Object { $_.State -ne 'Ready' }).Count -eq 0) {
            Start-Sleep -Milliseconds 250
            if (-not (Get-Process -Name Flash -ErrorAction SilentlyContinue) -and
                -not (Test-Path -LiteralPath $Marker) -and -not (Test-Path -LiteralPath $ErrorMarker)) {
                [void](Write-CompileUncertain ('native host exited before terminal evidence; target={0}; maxPeakVaMiB={1}' -f $Target, $maxPeakVirtualMiB))
                $nonTerminalUncertainWritten = $true
                Write-Host ('[ERROR] CS6 已退出且没有终态编译证据（本轮观测峰值 VA: {0} MiB / 4095.9 MiB）；保留本轮未知状态，不继续空等。' -f $maxPeakVirtualMiB)
                exit 1
            }
        }
    }

    if (Test-Path -LiteralPath $ReopenMarker) {
        $reopenBody = [System.IO.File]::ReadAllText(
            $ReopenMarker, [System.Text.Encoding]::UTF8)
        $reopenParts = $reopenBody -split "\r?\n"
        $reopenTargetUri = if ($reopenParts.Count -ge 1) { $reopenParts[0] } else { '' }
        $reopenMode = if ($reopenParts.Count -ge 2) { $reopenParts[1] } else { '' }
        $reopenValid = (
            $reopenParts.Count -eq 3 -and $reopenParts[2] -ceq $compileUncertainToken -and
            $reopenTargetUri -match '^file:///.*\.(fla|xfl)$' -and
            $reopenMode -match '^(test|publish)$' -and
            $reopenMode -eq $compileMode -and
            ($reopenTargetUri -ceq $targetUri)
        )

        if (-not $reopenValid -or $reopenRequestCount -ge 1) {
            $nonTerminalUncertainWritten = $true
            Write-Host '[ERROR] JSFL 二阶段重开请求畸形、目标漂移或重复。保留原请求及不确定标记。'
            exit 1
        }

        $currentEditors = @(Get-Process -Name Flash -ErrorAction Stop)
        if ($currentEditors.Count -ne 1 -or (Get-Cf7EditorEpoch $currentEditors[0]) -cne $editorEpoch) {
            throw 'CS6 changed between close and reopen.'
        }
        Remove-Item -LiteralPath $ReopenMarker
        $modeBody = @($compileMode,$compileUncertainToken,'shared',$targetUri,$outputUri) -join "`n"
        if ($nativePlan) { $modeBody += "`n$NativeCheck`n$NativeCheckRun" }
        $modeBody += "`n$editorEpoch"
        [IO.File]::WriteAllText($ModeCfg,$modeBody,$utf8)
        if ($QuitFlashAfterPublish) { [IO.File]::WriteAllText($QuitCfg,$compileUncertainToken,$utf8) }
        [IO.File]::WriteAllText($TargetCfg,$reopenTargetUri,$utf8)
        $reopenRequestCount++
        # 计划任务默认忽略并发新实例；首阶段尚在 Running 时立即重触发会丢掉重开。
        $reopenTaskDeadline = [DateTime]::UtcNow.AddSeconds(15)
        while ((Get-ScheduledTask -TaskName 'CompileTriggerTask').State -eq 'Running') {
            if ([DateTime]::UtcNow -gt $reopenTaskDeadline) {
                Write-CompileUncertain -Reason 'first-phase task did not become ready for reopen'
                throw 'CompileTriggerTask still running; second phase was not dispatched.'
            }
            Start-Sleep -Milliseconds 100
        }
        Write-Host ('[INFO] JSFL 已关闭目标；触发二阶段重开 ({0})' -f $reopenTargetUri)
        Start-ScheduledTask -TaskName 'CompileTriggerTask'
        continue
    }

    Start-Sleep -Seconds 1
}

$vaAtTimeout = Get-FlashVaSnapshot
if ($null -ne $vaAtTimeout -and $vaAtTimeout.PeakVirtualMiB -gt $maxPeakVirtualMiB) {
    $maxPeakVirtualMiB = $vaAtTimeout.PeakVirtualMiB
}
$timeoutVaText = if ($null -ne $vaAtTimeout) { [string]$vaAtTimeout.VirtualMiB } else { 'exited' }
$timeoutRespText = if ($null -ne $vaAtTimeout -and $null -ne $vaAtTimeout.Responding) { [string]$vaAtTimeout.Responding } else { 'unknown' }
$timeoutCpuText = if ($null -ne $vaAtTimeout -and $null -ne $vaAtTimeout.CpuSeconds) { [string]$vaAtTimeout.CpuSeconds } else { 'unknown' }
Write-Host ('[TIMEOUT] {0} 秒未完成 (target={1}, VA={2} MiB, maxPeakVaMiB={3} MiB, responding={4}, cpuSeconds={5})，可能原因：' -f
    $TimeoutSeconds, $Target, $timeoutVaText, $maxPeakVirtualMiB, $timeoutRespText, $timeoutCpuText)
Write-Host '  - Flash CS6 未运行'
Write-Host '  - TestLoader 未在 Flash 中打开'
Write-Host '  - CompileTriggerTask 计划任务未创建'
Write-Host '  - 仍在弹 UAC 或旧任务卡住'
Write-Host '  - 编译可能仍在进行。核对本轮 token、迟到回执与宿主，保留原始失败。'
[void](Write-CompileUncertain ('timeout after {0}s; target={1}; maxPeakVaMiB={2}; responding={3}; cpuSeconds={4}' -f
    $TimeoutSeconds, $Target, $maxPeakVirtualMiB, $timeoutRespText, $timeoutCpuText))
$nonTerminalUncertainWritten = $true
exit 1
} finally {
    try {
        if ($observeModule) {
            $timing = [ordered]@{target=$Target; childSeconds=$childClock.Elapsed.TotalSeconds
                dispatchThroughChecksSeconds=if ($compileClock) { $compileClock.Elapsed.TotalSeconds } else { $null }
                terminalObserved=$compileTerminalObserved; flashProcesses=@($moduleObservations.Values)}
            Write-Host ('[CS6 telemetry] ' + ($timing | ConvertTo-Json -Depth 5 -Compress))
        }
        if ($compileTriggered -and -not $compileTerminalObserved -and
            -not $nonTerminalUncertainWritten) {
            [void](Write-CompileUncertain ('compile_test exited before a terminal marker; target={0}' -f $Target))
        }
        if ($compileTriggered -and -not $compilePassed) {
            try { Save-Cf7FailedCompileEvidence } catch { Write-Warning ('Could not archive compile diagnostics: ' + $_.Exception.Message) }
        }
    } finally {
        foreach ($handle in $controlHandles) { $handle.Dispose() }
        if ($hostFence) { $hostFence.ReleaseMutex(); $hostFence.Dispose() }
        if ($activeLockMetaPath) { Clear-Cf7ActiveLockMetadata -MetadataPath $activeLockMetaPath }
        if ($machineCompileMutexAcquired) {
            $machineCompileMutex.ReleaseMutex()
        }
        $machineCompileMutex.Dispose()
        if ($compileMutexAcquired) {
            $compileMutex.ReleaseMutex()
        }
        $compileMutex.Dispose()
    }
}
