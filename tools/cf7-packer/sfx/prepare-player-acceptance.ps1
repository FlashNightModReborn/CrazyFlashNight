# 从最终 ZIP 创建独立玩家安装树；只准备/安装，不启动游戏、不签 GO。
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$ZipPath,
    [Parameter(Mandatory=$true)][string]$CleanSteamRoot,
    [Parameter(Mandatory=$true)][string]$SandboxRoot,
    [string]$OldDailyRoot = '',
    [ValidateRange(60, 3600)][int]$InstallTimeoutSeconds = 900
)
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw '此入口需要 Windows PowerShell 5.1；Linux 静态检查不能代签安装/运行。' }
chcp.com 65001 | Out-Null
Add-Type -AssemblyName System.IO.Compression.FileSystem
$ToolRoot = Split-Path -Parent $PSScriptRoot
$RepoRoot = [IO.Path]::GetFullPath((Join-Path $ToolRoot '../..')).TrimEnd('\','/')
. (Join-Path $PSScriptRoot 'install.ps1')

function Get-Canonical([string]$Path) {
    $full = [IO.Path]::GetFullPath($Path).TrimEnd('\','/')
    $probe = $full
    while ($probe) {
        if ((Test-Path -LiteralPath $probe) -and
            ((Get-Item -LiteralPath $probe -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "不接受链接路径：$probe"
        }
        $probe = Split-Path -Parent $probe
    }
    return $full
}
function Test-Overlap([string]$Left, [string]$Right) {
    return $Left.Equals($Right, [StringComparison]::OrdinalIgnoreCase) -or
        $Left.StartsWith($Right + '\', [StringComparison]::OrdinalIgnoreCase) -or
        $Right.StartsWith($Left + '\', [StringComparison]::OrdinalIgnoreCase)
}
function Assert-PlayerTree([string]$GameRoot) {
    foreach ($rel in @('.git', 'resources/.git', 'resources/AGENTS.md', 'resources/tools/tooltip-catalog.cjs',
        'resources/tools/cf7-packer', 'resources/tools/cf7-agent', 'resources/launcher/src', 'resources/scripts/org')) {
        if (Test-Path -LiteralPath (Join-Path $GameRoot $rel)) { throw "不能以源码工作区代替玩家安装树：$GameRoot/$rel" }
    }
    Assert-Cf7File (Join-Path $GameRoot 'CrazyFlasher7StandAloneStarter.exe')
}
function Copy-InputTree([string]$Source, [string]$Destination) {
    New-Item -ItemType Directory -Path $Destination | Out-Null
    foreach ($file in Get-Cf7Files $Source) {
        $rel = $file.FullName.Substring($Source.Length + 1)
        $dest = Join-Path $Destination $rel
        if ($dest.Length -ge 260) { throw "副本路径超过当前 Windows 路径预算，请缩短 SandboxRoot：$dest" }
        New-Item -ItemType Directory -Path (Split-Path -Parent $dest) -Force | Out-Null
        Copy-Item -LiteralPath $file.FullName -Destination $dest
    }
}
function Get-ProtectedInventory([string]$GameRoot) {
    $result = @{}
    $resources = Join-Path $GameRoot 'resources'
    if (Test-Path -LiteralPath $resources) {
        foreach ($file in Get-Cf7Files $resources) {
            $rel = $file.FullName.Substring($resources.Length + 1).Replace('\','/')
            if (Test-Cf7PrivatePath $rel) { $result[$rel] = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash }
        }
    }
    return $result
}
function Assert-ProtectedInventory([string]$GameRoot, [hashtable]$Before) {
    $after = Get-ProtectedInventory $GameRoot
    if ($after.Count -ne $Before.Count) { throw "安装改变受保护文件集合：$GameRoot" }
    foreach ($rel in $Before.Keys) {
        if ($after[$rel] -ne $Before[$rel]) { throw "安装改变受保护文件字节：$GameRoot/resources/$rel" }
    }
}

$ZipPath = Get-Canonical $ZipPath
$CleanSteamRoot = Get-Canonical $CleanSteamRoot
$SandboxRoot = Get-Canonical $SandboxRoot
if ($OldDailyRoot) { $OldDailyRoot = Get-Canonical $OldDailyRoot }
Assert-Cf7File $ZipPath
Assert-PlayerTree $CleanSteamRoot
foreach ($rel in @('resources/runtime', 'resources/data/rag', 'resources/saves')) {
    if (Test-Path -LiteralPath (Join-Path $CleanSteamRoot $rel)) { throw "CleanSteamRoot 含 Mod/玩家残留：$rel；Steam 验证完整性不会删除额外文件，请使用已恢复的干净底座。" }
}
# Steam 2402310 的原版 Flash 投影仪与 Mod bootstrap 同名。仅允许核过的原版字节。
# Depot 2402311 / manifest 6848917281076910372，原版 SHA1 2833e3b6ea8ecb1db1c7e70e6c6bb2b48e29d148。
$stockPlayer = Join-Path $CleanSteamRoot 'resources/CRAZYFLASHER7MercenaryEmpire.exe'
$stockPlayerHash = $null
if (Test-Path -LiteralPath $stockPlayer) {
    Assert-Cf7File $stockPlayer
    $item = Get-Item -LiteralPath $stockPlayer -Force
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw '原版播放器不能是链接' }
    $stockPlayerHash = (Get-FileHash -LiteralPath $stockPlayer -Algorithm SHA256).Hash
    if ($item.Length -ne 18398776 -or $stockPlayerHash -ne '73B9541D784A43FF8CE8FD332712968EB68F14826EE8F0A7BA4B2FCD3BAC9C63') {
        throw 'CleanSteamRoot 含非原版或尚未核实的同名播放器，请核对 Steam depot 清单。'
    }
}
if ($OldDailyRoot) {
    if (Test-Overlap $CleanSteamRoot $OldDailyRoot) { throw '干净底座与旧每日输入必须是彼此独立的目录，不能嵌套或相同。' }
    Assert-PlayerTree $OldDailyRoot
    [void](Get-Cf7RuntimeInventory (Join-Path $OldDailyRoot 'resources') -AllowLegacy)
}
if (Test-Path -LiteralPath $SandboxRoot) { throw "SandboxRoot 必须是全新目录，不复用或覆盖现场：$SandboxRoot" }
foreach ($source in @($RepoRoot, $CleanSteamRoot, $ZipPath, $OldDailyRoot) | Where-Object { $_ }) {
    if (Test-Overlap $SandboxRoot $source) { throw "SandboxRoot 必须与仓库和输入目录分离：$source" }
}
$ps = Join-Path $env:WINDIR 'System32/WindowsPowerShell/v1.0/powershell.exe'
Assert-Cf7File $ps
$audit = Join-Path $ToolRoot 'scripts/audit-runtime-closure.mjs'
Assert-Cf7File $audit
$zipHash = (Get-FileHash -LiteralPath $ZipPath -Algorithm SHA256).Hash
$unpacked = Join-Path $SandboxRoot 'package'
# 先拒绝歧义/越界 ZIP 条目，再调用系统 ZIP 解包；只接受 builder 的正斜杠布局。
$archive = [IO.Compression.ZipFile]::OpenRead($ZipPath)
try {
    $seen = @{}
    foreach ($entry in $archive.Entries) {
        $name = $entry.FullName
        if ($name -match '(^/|\\|:|(^|/)\.{1,2}(/|$)|//)' -or -not $name -or $seen.ContainsKey($name)) {
            throw "非法或重复 ZIP 条目：$name"
        }
        $seen[$name] = $true
        if ((Join-Path $unpacked $name).Length -ge 260) { throw "ZIP 解压路径超过当前 Windows 预算，请缩短 SandboxRoot：$name" }
    }
} finally { $archive.Dispose() }
New-Item -ItemType Directory -Path $SandboxRoot | Out-Null
$receiptPath = Join-Path $SandboxRoot 'acceptance.json'
$receipt = [ordered]@{
    schema='cf7-daily-player-acceptance.v1'; zipPath=$ZipPath; zipSha256=$zipHash
    stockPlayerSha256=$stockPlayerHash
    zipBytes=(Get-Item -LiteralPath $ZipPath).Length; startedAtUtc=[DateTime]::UtcNow.ToString('o')
    state='PREPARING'; gameRuntime='NOT_RUN'; verdict='NO-GO (actual game journeys not run)'
    cases=@(); oldDailyCoverage=$(if ($OldDailyRoot) { 'REAL_INPUT_COPY' } else { 'NOT_RUN (no representative old daily supplied)' })
    journeys=@('new-character-and-input','old-save-restart','tooltip-inventory-shop-crafting','bookshelf-ruffle-warlord',
        'traditional-and-new-stage','pause-transition-settlement','audio-and-rag-terminal') | ForEach-Object {
        [ordered]@{ name=$_; status='NOT_RUN'; evidence=@() }
    }
}
try {
    [IO.Compression.ZipFile]::ExtractToDirectory($ZipPath, $unpacked)
    $packageResources = Join-Path $unpacked 'resources'
    Assert-Cf7Runtime $packageResources
    Assert-Cf7File (Join-Path $unpacked 'install.ps1')
    $receipt.installerSha256 = (Get-FileHash -LiteralPath (Join-Path $unpacked 'install.ps1') -Algorithm SHA256).Hash
    if ($receipt.installerSha256 -ne (Get-FileHash -LiteralPath (Join-Path $PSScriptRoot 'install.ps1') -Algorithm SHA256).Hash) {
        throw 'ZIP 安装器与当前候选不同；必须使用同一候选生成的最终 ZIP。'
    }
    & node $audit --repo $RepoRoot --payload $packageResources
    if ($LASTEXITCODE -ne 0) { throw 'ZIP 内容与当前候选发行闭包不符' }
    $receipt.runtime = (Get-Cf7RuntimeInventory $packageResources).Metadata
    $inputs = @([pscustomobject]@{ Name='clean'; Source=$CleanSteamRoot })
    if ($OldDailyRoot) { $inputs += [pscustomobject]@{ Name='upgrade'; Source=$OldDailyRoot } }
    foreach ($inputCase in $inputs) {
        $game = Join-Path $SandboxRoot $inputCase.Name
        Copy-InputTree $inputCase.Source $game
        # 仅在新副本中建非槽位哨兵；绝不修改输入或伪造可玩的旧档。
        foreach ($rel in @('resources/saves/.cf7-daily-sentinel', 'resources/saves/slots-v1/.cf7-daily-sentinel', 'resources/data/rag/.cf7-daily-sentinel')) {
            $sentinel = Join-Path $game $rel
            if (Test-Path -LiteralPath $sentinel) { throw "副本已含本轮哨兵名：$sentinel" }
            New-Item -ItemType Directory -Path (Split-Path -Parent $sentinel) -Force | Out-Null
            [IO.File]::WriteAllText($sentinel, 'installation-protection-only:' + $zipHash)
        }
        $protected = Get-ProtectedInventory $game
        $log = Join-Path $SandboxRoot ($inputCase.Name + '-install.log')
        $err = Join-Path $SandboxRoot ($inputCase.Name + '-install.stderr.log')
        $arguments = '-NoProfile -InputFormat None -ExecutionPolicy Bypass -File "' + (Join-Path $unpacked 'install.ps1') + '" -NoPause -GamePath "' + $game + '"'
        $started = [DateTime]::UtcNow
        $process = Start-Process -FilePath $ps -ArgumentList $arguments -WindowStyle Hidden -PassThru -RedirectStandardOutput $log -RedirectStandardError $err
        try {
            $null = $process.Handle # 固定句柄，避免短进程退出后 PowerShell 5.1 丢失 ExitCode。
            if (-not $process.WaitForExit($InstallTimeoutSeconds * 1000)) {
                # 安装可能已部分提交；不杀进程/不清备份/不重放，让本机 Agent 对账现场。
                throw "安装超时，结果 UNKNOWN；保留 PID $($process.Id)、日志与备份，禁止盲重试：$game"
            }
            $process.Refresh()
            if ($process.ExitCode -ne 0) { throw "安装 exit code=$($process.ExitCode)；见 $log 和 $err" }
        } finally { $process.Dispose() }
        Assert-ProtectedInventory $game $protected
        Assert-PlayerTree $game
        # install.ps1 已对全部复制项逐文件比大小/SHA；此处重读实际安装身份。
        # 包审计拒绝玩家状态，不能拿它对带隔离存档/哨兵的安装树误报。
        Assert-Cf7Runtime (Join-Path $game 'resources')
        $receipt.cases += [ordered]@{ name=$inputCase.Name; source=$inputCase.Source; gamePath=$game
            installExitCode=0; protectedFiles=$protected.Count; integrity='PASS'; gameRuntime='NOT_RUN'
            elapsedSeconds=([DateTime]::UtcNow - $started).TotalSeconds; installLog=$log
            standardEntry=(Join-Path $game 'resources/CRAZYFLASHER7MercenaryEmpire.exe')
            steamShellEntry=(Join-Path $game 'CrazyFlasher7StandAloneStarter.exe') }
    }
    if ((Get-FileHash -LiteralPath $ZipPath -Algorithm SHA256).Hash -ne $zipHash) { throw '准备期间 ZIP 身份改变，拒绝复用本轮结果' }
    $receipt.state = 'INSTALLED_AWAITING_GAME'
    Write-Host "隔离安装完成，真实运行仍为 NOT_RUN：$receiptPath" -ForegroundColor Cyan
} catch {
    $receipt.state = 'FAILED_OR_UNKNOWN'
    $receipt.failure = $_.Exception.Message
    throw
} finally {
    $receipt.finishedAtUtc = [DateTime]::UtcNow.ToString('o')
    $receipt | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $receiptPath -Encoding UTF8
}
