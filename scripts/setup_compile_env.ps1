param(
    [string]$FlashExe,
    [switch]$SkipCleanup,
    [switch]$DebugLogOnly
)

$ErrorActionPreference = 'Stop'

[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)

$ScriptDir = Split-Path -Parent $PSCommandPath
$ProjectDir = Split-Path -Parent $ScriptDir
$LoaderFileName = 'cf7_compile_loader.jsfl'
$FlashLog = Join-Path $env:APPDATA 'Macromedia\Flash Player\Logs\flashlog.txt'
$ExpectedMmCfg = @(
    'ErrorReportingEnable=1'
    'TraceOutputFileEnable=1'
    'MaxWarnings=0'
) -join [Environment]::NewLine

function Test-IsAdministrator {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identity)
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Convert-ToJsflUri {
    param([Parameter(Mandatory = $true)][string]$Path)

    $resolved = (Resolve-Path -LiteralPath $Path).Path.Replace('\', '/')
    return 'file:///' + $resolved.Replace(':', '|')
}

function Get-CommandsCandidates {
    $cfgBase = Join-Path $env:LOCALAPPDATA 'Adobe\Flash CS6'
    if (-not (Test-Path $cfgBase)) {
        return @()
    }

    $items = @()
    Get-ChildItem $cfgBase -Directory -ErrorAction SilentlyContinue | ForEach-Object {
        $commandsDir = Join-Path $_.FullName 'Configuration\Commands'
        if (-not (Test-Path $commandsDir)) {
            return
        }

        $projectCfg = Join-Path $commandsDir 'flash_project_path.cfg'
        $projectUri = $null
        if (Test-Path $projectCfg) {
            $projectUri = (Get-Content -Raw -Encoding UTF8 $projectCfg).Trim()
        }

        $items += [pscustomobject]@{
            Lang        = $_.Name
            CommandsDir = $commandsDir
            ProjectUri  = $projectUri
        }
    }

    return $items
}

function Get-CommandsDir {
    param([Parameter(Mandatory = $true)][string]$ProjectDir)

    $expectedUri = Convert-ToJsflUri $ProjectDir
    $candidates = Get-CommandsCandidates
    if (-not $candidates) {
        throw '找不到 Flash CS6 Commands 目录，请确认 Flash CS6 已安装并至少启动过一次。'
    }

    $matched = $candidates | Where-Object { $_.ProjectUri -eq $expectedUri } | Select-Object -First 1
    if ($matched) {
        return $matched.CommandsDir
    }

    $preferred = $null
    $preferredRank = [int]::MaxValue
    foreach ($candidate in $candidates) {
        $candidateRank = Get-LangRank $candidate.Lang
        if ((-not $preferred) -or $candidateRank -lt $preferredRank -or ($candidateRank -eq $preferredRank -and $candidate.Lang -lt $preferred.Lang)) {
            $preferred = $candidate
            $preferredRank = $candidateRank
        }
    }

    return $preferred.CommandsDir
}

function Get-LangRank {
    param([string]$Lang)

    if ($Lang -eq 'zh_CN') {
        return 0
    }
    if ($Lang -eq 'en_US') {
        return 1
    }
    return 2
}

function Get-SetupRoots {
    $roots = @($ProjectDir)
    $candidates = @(Get-CommandsCandidates)
    foreach ($candidate in $candidates) {
        if (-not $candidate.ProjectUri) { continue }
        if ($candidate.ProjectUri -notmatch '^file:///([a-z])\|(/[^\r\n]*)$') { throw 'UNKNOWN_COMMANDS_BINDING' }
        $roots += [IO.Path]::GetFullPath($Matches[1] + ':' + $Matches[2])
    }
    $registered = @(Get-ScheduledTask -TaskPath '\' -ErrorAction Stop | Where-Object TaskName -eq 'CompileTriggerTask')
    if ($registered.Count) {
        if ($registered.Count -ne 1 -or $registered[0].Actions.Count -ne 1) { throw 'UNKNOWN_EXISTING_TRIGGER' }
        $action = $registered[0].Actions[0]
        $argsText = [string]$action.Arguments
        if ([IO.Path]::GetFileName($action.Execute) -in @('Flash.exe','cmd.exe') -and
            $argsText -match '(?i)(?:^"|\s")([^"]+\\(?:cf7_compile_loader|compile)\.jsfl)"$') {
            $dir = [IO.Path]::GetDirectoryName($Matches[1])
            if (-not @($candidates | Where-Object { $_.CommandsDir -ieq $dir -and $_.ProjectUri }).Count) {
                throw 'OLD_BINDING_UNAVAILABLE: the registered Commands directory does not identify its previous worktree.'
            }
        } elseif ([IO.Path]::GetFileName($action.Execute) -ieq 'powershell.exe' -and
                $argsText -match '(?i)-File\s+"([^"]+\\scripts\\trigger_compile\.ps1)"$') {
            $roots += [IO.Path]::GetDirectoryName([IO.Path]::GetDirectoryName($Matches[1]))
        } else { throw 'UNKNOWN_EXISTING_TRIGGER: preserve the current task definition for review.' }
    }
    return @($roots | Sort-Object -Unique)
}

function Write-Utf8File {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][string]$Content,
        [bool]$Bom = $false
    )

    $encoding = [System.Text.UTF8Encoding]::new($Bom)
    $temporary = Join-Path ([IO.Path]::GetDirectoryName($Path)) ('.cf7-setup-' + [Guid]::NewGuid().ToString('N') + '.tmp')
    try {
        $stream = [IO.File]::Open($temporary,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
        try {
            $preamble = $encoding.GetPreamble()
            $stream.Write($preamble,0,$preamble.Length)
            $bytes = $encoding.GetBytes($Content)
            $stream.Write($bytes,0,$bytes.Length)
            $stream.Flush($true)
        } finally { $stream.Dispose() }
        if ([IO.File]::Exists($Path)) {
            [IO.File]::Replace($temporary,$Path,[Management.Automation.Language.NullString]::Value)
        } else { [IO.File]::Move($temporary,$Path) }
    } finally {
        if ([IO.File]::Exists($temporary)) { [IO.File]::Delete($temporary) }
    }
}

function Resolve-FlashExeCandidate {
    param([string]$Candidate)

    if (-not $Candidate) {
        return $null
    }

    $trimmed = $Candidate.Trim()
    if (-not $trimmed) {
        return $null
    }

    $normalized = [Environment]::ExpandEnvironmentVariables($trimmed.Trim('"'))
    $variants = @($normalized)

    if (Test-Path $normalized -PathType Container) {
        $variants += (Join-Path $normalized 'Flash.exe')
    }

    foreach ($variant in $variants) {
        if (Test-Path $variant -PathType Leaf) {
            return (Resolve-Path $variant).Path
        }
    }

    return $null
}

function Find-FlashExeFromCommonRoots {
    $roots = @(
        (Join-Path $env:USERPROFILE 'Downloads')
        (Join-Path $env:USERPROFILE 'Desktop')
        (Join-Path $env:USERPROFILE 'Documents')
    )

    foreach ($root in $roots) {
        if (-not (Test-Path $root -PathType Container)) {
            continue
        }

        $matches = @(Get-ChildItem -Path $root -Filter 'Flash.exe' -File -Recurse -ErrorAction SilentlyContinue | Where-Object {
            $_.FullName -match 'Adobe Flash CS6'
        })

        if ($matches.Count -gt 0) {
            $best = $matches | Sort-Object FullName | Select-Object -First 1
            return $best.FullName
        }
    }

    return $null
}

function Resolve-FlashExe {
    param([string]$Candidate)

    $resolvedCandidate = Resolve-FlashExeCandidate -Candidate $Candidate
    if ($resolvedCandidate) {
        Write-Host ('[HEAL] 使用传入的 Flash.exe 路径: {0}' -f $resolvedCandidate)
        return $resolvedCandidate
    }

    try {
        $task = Get-ScheduledTask -TaskName 'FlashCS6Task' -ErrorAction Stop
        $taskAction = $task.Actions | Select-Object -First 1
        $resolvedFromTask = Resolve-FlashExeCandidate -Candidate $taskAction.Execute
        if ($resolvedFromTask) {
            Write-Host ('[HEAL] 使用现有 FlashCS6Task 路径: {0}' -f $resolvedFromTask)
            return $resolvedFromTask
        }
        if ($taskAction.Execute) {
            Write-Host ('[WARN] 现有 FlashCS6Task 路径无效，忽略: {0}' -f $taskAction.Execute)
        }
    } catch {
    }

    $defaults = @(
        'C:\Program Files\Adobe\Adobe Flash CS6\Flash.exe'
        'C:\Program Files (x86)\Adobe\Adobe Flash CS6\Flash.exe'
    )
    foreach ($path in $defaults) {
        if (Test-Path $path) {
            return (Resolve-Path $path).Path
        }
    }

    $discovered = Find-FlashExeFromCommonRoots
    if ($discovered) {
        Write-Host ('[HEAL] 在常见目录中发现 Flash.exe: {0}' -f $discovered)
        return (Resolve-Path $discovered).Path
    }

    Write-Host '[INFO] 未能自动定位 Flash.exe。'
    $manual = Read-Host '请输入 Flash.exe 的完整路径'
    $resolvedManual = Resolve-FlashExeCandidate -Candidate $manual
    if ($resolvedManual) {
        return $resolvedManual
    }

    throw '未找到 Flash.exe，请重新运行 setup 并提供有效路径。'
}

function Register-CompileTask {
    param(
        [Parameter(Mandatory = $true)][string]$LoaderPath,
        [Parameter(Mandatory = $true)][string]$FlashExe
    )

    $principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().User.Value) -LogonType Interactive -RunLevel Highest

    $flashSettings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero)
    $flashAction = New-ScheduledTaskAction -Execute $FlashExe
    Register-ScheduledTask -TaskName 'FlashCS6Task' -Action $flashAction -Principal $principal -Settings $flashSettings -Description 'Launch Flash CS6 without UAC prompt' -Force | Out-Null

    $compileSettings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Seconds 30)
    # 显式指定 CS6，避免 ShellExecute 经 .jsfl 默认关联转到 Animate / 打开方式选择器。
    $compileAction = New-ScheduledTaskAction -Execute $FlashExe -Argument ('"{0}"' -f $LoaderPath)
    Register-ScheduledTask -TaskName 'CompileTriggerTask' -Action $compileAction -Principal $principal -Settings $compileSettings -Description 'Run the CF7 loader JSFL with the configured Flash CS6 executable' -Force | Out-Null
}

function Test-CompileTasksCurrent {
    param([string]$FlashExe, [string]$LoaderPath)
    $tasks = @(Get-ScheduledTask -TaskPath '\' -ErrorAction Stop | Where-Object TaskName -in @('FlashCS6Task','CompileTriggerTask'))
    if ($tasks.Count -ne 2) { return $false }
    foreach ($task in $tasks) {
        Assert-Cf7TaskPrincipal $task
        $isEditor = $task.TaskName -eq 'FlashCS6Task'
        $expectedArgs = if ($isEditor) { '' } else { '"' + $LoaderPath + '"' }
        $limit = if ($isEditor) { 'PT0S' } else { 'PT30S' }
        if ($task.State -ne 'Ready' -or $task.Actions.Count -ne 1 -or
            $task.Actions[0].Execute -ine $FlashExe -or ([string]$task.Actions[0].Arguments) -ine $expectedArgs -or
            $task.Principal.RunLevel -ne 'Highest' -or $task.Principal.LogonType -ne 'Interactive' -or
            $task.Settings.MultipleInstances -ne 'IgnoreNew' -or $task.Settings.ExecutionTimeLimit -ne $limit) { return $false }
    }
    return $true
}

function Write-CompileEnvSh {
    param(
        [Parameter(Mandatory = $true)][string]$EnvPath,
        [Parameter(Mandatory = $true)][string]$LoaderPath,
        [Parameter(Mandatory = $true)][string]$ScriptDir,
        [Parameter(Mandatory = $true)][string]$FlashLog
    )

    $content = @(
        '#!/bin/bash'
        '# Auto-generated by setup_compile_env.ps1'
        ('FLASH_LOG="{0}"' -f ($FlashLog -replace '\\', '/'))
        ('JSFL_PATH="{0}"' -f ($LoaderPath -replace '\\', '/'))
        ('MARKER="{0}"' -f ((Join-Path $ScriptDir 'publish_done.marker') -replace '\\', '/'))
        ('ERROR_MARKER="{0}"' -f ((Join-Path $ScriptDir 'publish_error.marker') -replace '\\', '/'))
        ('SCRIPTS_DIR="{0}"' -f ($ScriptDir -replace '\\', '/'))
    ) -join [Environment]::NewLine

    Write-Utf8File -Path $EnvPath -Content ($content + [Environment]::NewLine)
}

function Assert-SetupHealthy {
    param(
        [Parameter(Mandatory = $true)][string]$ProjectUri,
        [Parameter(Mandatory = $true)][string]$ProjectCfgPath,
        [Parameter(Mandatory = $true)][string]$LoaderPath,
        [Parameter(Mandatory = $true)][string]$FlashExe,
        [Parameter(Mandatory = $true)][string]$MmCfgPath
    )

    $issues = @()

    if (-not (Test-Path $MmCfgPath)) {
        $issues += 'mm.cfg 未生成'
    } else {
        $mmCfg = Get-Content -Raw -Encoding UTF8 $MmCfgPath
        foreach ($line in $ExpectedMmCfg -split [Environment]::NewLine) {
            if ($mmCfg -notmatch [regex]::Escape($line)) {
                $issues += ('mm.cfg 缺少配置: {0}' -f $line)
            }
        }
    }

    if (-not (Test-Path $ProjectCfgPath)) {
        $issues += 'flash_project_path.cfg 未生成'
    } else {
        $actualUri = (Get-Content -Raw -Encoding UTF8 $ProjectCfgPath).Trim()
        if ($actualUri -ne $ProjectUri) {
            $issues += ('flash_project_path.cfg 不匹配: {0}' -f $actualUri)
        }
    }

    if (-not (Test-Path $LoaderPath)) {
        $issues += 'CF7 Loader 未生成'
    }

    try {
        $compileTask = Get-ScheduledTask -TaskName 'CompileTriggerTask' -ErrorAction Stop
        $compileAction = $compileTask.Actions | Select-Object -First 1
        $expectedArgs = '"{0}"' -f $LoaderPath
        if ($compileAction.Execute -ne $FlashExe -or $compileAction.Arguments -ne $expectedArgs -or
            $compileTask.Principal.RunLevel -ne 'Highest') {
            $issues += 'CompileTriggerTask 必须以 Highest 权限直接调用当前 Flash.exe 和 CF7 Loader'
        }
    } catch {
        $issues += 'CompileTriggerTask 不存在'
    }

    try {
        $flashTask = Get-ScheduledTask -TaskName 'FlashCS6Task' -ErrorAction Stop
        $flashAction = $flashTask.Actions | Select-Object -First 1
        if ($flashAction.Execute -ne $FlashExe) {
            $issues += 'FlashCS6Task 路径与当前 Flash.exe 不一致'
        }
    } catch {
        $issues += 'FlashCS6Task 不存在'
    }

    if ($issues.Count -gt 0) {
        throw ("环境自检失败:`n - " + ($issues -join "`n - "))
    }
}

Write-Host '========================================'
Write-Host ' Flash CS6 自动化编译环境配置'
Write-Host '========================================'
Write-Host ('[INFO] 项目目录: {0}' -f $ProjectDir)

# -SkipCleanup remains accepted for compatibility. Setup preserves diagnostics.
. (Join-Path $ScriptDir 'flash-toolchain/host-binding.ps1')
. (Join-Path $ScriptDir 'flash-toolchain/compile-target.ps1')
if ($ProjectDir -match '[#%]') { throw 'UNQUALIFIED_CS6_PATH: project binding contains literal # or %.' }
$templatePath = Join-Path $ScriptDir 'flash-toolchain/cf7_compile_loader.jsfl'
$loaderText = [IO.File]::ReadAllText($templatePath)
if (-not $DebugLogOnly) { $flashExe = Resolve-FlashExe -Candidate $FlashExe }
$held = [Collections.Generic.List[Threading.Mutex]]::new()
try {
    $roots = @(Get-SetupRoots)
    foreach ($root in $roots) { $held.Add((Enter-Cf7HostMutex (Get-Cf7CompileMutexName $root) $root)) }
    $held.Add((Enter-Cf7HostMutex 'Local\CF7_FlashCompile_MachineGlobal' $ProjectDir))
    $held.Add((Enter-Cf7HostMutex 'Global\CF7_FlashCompile_ScheduledTasks' $ProjectDir))
    if (@(Compare-Object $roots @(Get-SetupRoots)).Count) { throw 'SETUP_BINDING_CHANGED' }
    Assert-Cf7SetupIdle -ProjectRoots $roots
    $mmCfgPath = Get-Cf7CompilePath (Join-Path $env:USERPROFILE 'mm.cfg') $ProjectDir -AllowMissing
    if (-not $DebugLogOnly) {
        $commandsDir = Get-CommandsDir -ProjectDir $ProjectDir
        $legacyLoaderPath = Get-Cf7CompilePath (Join-Path $commandsDir 'compile.jsfl') $ProjectDir -AllowMissing
        $loaderPath = Get-Cf7CompilePath (Join-Path $commandsDir $LoaderFileName) $ProjectDir -AllowMissing
        $projectCfgPath = Get-Cf7CompilePath (Join-Path $commandsDir 'flash_project_path.cfg') $ProjectDir -AllowMissing
        $registerTasks = -not (Test-CompileTasksCurrent $flashExe $loaderPath)
        if ($registerTasks -and -not (Test-IsAdministrator)) {
            throw 'TASK_REGISTRATION_REQUIRED: use an administrator to install or repair the two CS6 tasks.'
        }
        foreach ($installed in @($legacyLoaderPath,$loaderPath)) {
            if (-not (Test-Path -LiteralPath $installed)) { continue }
            $old = [IO.File]::ReadAllText($installed)
            if ($old.Replace("`r`n","`n") -ceq $loaderText.Replace("`r`n","`n")) { continue }
            # The two project loaders shipped with different header comments and line endings.
            $body = ($old -creplace '\A// (?:cf7_compile_loader|compile)\.jsfl - dynamic loader\r?\n','').Replace("`r",'').Trim()
            $hasher = [Security.Cryptography.SHA256]::Create()
            try { $digest = [BitConverter]::ToString($hasher.ComputeHash([Text.Encoding]::UTF8.GetBytes($body))).Replace('-','') }
            finally { $hasher.Dispose() }
            if ($digest -ne '3314677A6DFAAAA0D6C138E72BEDB5C70E32977C3AFE281C284414F3A145F5BE') { throw "UNRECOGNIZED_LOADER: preserve and review $installed before replacing it." }
        }
    }
    $mmLines = if ([IO.File]::Exists($mmCfgPath)) { @([IO.File]::ReadAllLines($mmCfgPath)) } else { @() }
    $otherOptions = @($mmLines | Where-Object { $_ -notmatch '^\s*(ErrorReportingEnable|TraceOutputFileEnable|MaxWarnings)\s*=' })
    $settingsText = (@($otherOptions) + @($ExpectedMmCfg)) -join [Environment]::NewLine
    Write-Utf8File -Path $mmCfgPath -Content ($settingsText + [Environment]::NewLine)
    Write-Host ('[OK] mm.cfg: {0}' -f $mmCfgPath)

    if ($DebugLogOnly) { return }
    $projectUri = Convert-ToJsflUri $ProjectDir
    Write-Utf8File -Path $projectCfgPath -Content ($projectUri + [Environment]::NewLine)
    Write-Host ('[OK] Flash Commands: {0}' -f $commandsDir)
    Write-Host ('[OK] 项目路径配置: {0}' -f $projectCfgPath)

    Write-Utf8File -Path $loaderPath -Content $loaderText
    Write-Host ('[OK] JSFL Loader: {0}' -f $loaderPath)

    Write-Utf8File -Path $legacyLoaderPath -Content $loaderText

    Write-Host ('[OK] Flash.exe: {0}' -f $flashExe)

    if ($registerTasks) {
        Register-CompileTask -LoaderPath $loaderPath -FlashExe $flashExe
        Write-Host '[OK] Windows CS6 tasks registered'
    } else {
        Write-Host '[OK] Existing CS6 task definitions verified and reused'
    }

    $compileEnvPath = Join-Path $ScriptDir 'compile_env.sh'
    Write-CompileEnvSh -EnvPath $compileEnvPath -LoaderPath $loaderPath -ScriptDir $ScriptDir -FlashLog $FlashLog
    Write-Host ('[OK] Shell 环境配置: {0}' -f $compileEnvPath)

    Assert-SetupHealthy -ProjectUri $projectUri -ProjectCfgPath $projectCfgPath -LoaderPath $loaderPath -FlashExe $flashExe -MmCfgPath $mmCfgPath
    Write-Host '[OK] 环境自检通过'

    if (Get-Process -Name Flash -ErrorAction SilentlyContinue) {
        Write-Host '[INFO] Flash 当前正在运行。若刚更新了 Commands 目录中的旧 Loader，请重启 Flash 后再验证。'
    }

    Write-Host '========================================'
    Write-Host ' 配置完成'
    Write-Host '========================================'

} finally {
    for ($i = $held.Count - 1; $i -ge 0; $i--) { $held[$i].ReleaseMutex(); $held[$i].Dispose() }
}
