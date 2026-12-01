# G1 工单夹具编排：pinned 原生构建（含 g1fixture）→ G1Host 编译 →
# 组装 rundir（G1Host.exe 与真实 FlashInputBroker.exe/FlashInputBridge.dll/
# G1Target.exe 同目录，因为 NativePointerBridge.Start 从 AppContext.BaseDirectory 取 broker）
# → 实跑并把证据写入 <repo>\tmp\g1-evidence-<时间>\，保留历史证据。
param(
    [string]$OutDir = '',
    [ValidateSet('queue','renew','failure','geometry','maximize','capture-source')][string]$Mode = 'queue',
    [ValidateSet('S','F','panel')][string]$CaptureTarget,
    [switch]$ManagedBuildOnly
)
$ErrorActionPreference = 'Stop'
if (($Mode -eq 'capture-source') -ne [bool]$CaptureTarget) {
    throw 'Use -CaptureTarget S|F|panel with -Mode capture-source only.'
}
chcp.com 65001 | Out-Null
$root = Split-Path -Parent (Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)))
if (-not $OutDir) { $OutDir = Join-Path $root 'tmp\native-out' }
. (Join-Path $root 'launcher\resolve-dotnet.ps1')
$dotnet = Resolve-Cf7Dotnet -ProjectRoot $root
$runId = (Get-Date -Format 'yyyyMMdd-HHmmss-fff') + '-' + [Guid]::NewGuid().ToString('N').Substring(0,8)

# 1) pinned 原生构建（默认产物 + G1Target.exe）
if (-not $ManagedBuildOnly) {
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot '..\build-dev.ps1') -Target g1fixture -OutDir $OutDir
    if ($LASTEXITCODE -ne 0) { Write-Host "NATIVE_BUILD_FAIL=$LASTEXITCODE"; exit $LASTEXITCODE }
}

# 2) G1Host 与其引用的完整 Core 依赖；输出不复用上一轮目录。
$hostOut = Join-Path $root "tmp\g1host-out-$runId"
& $dotnet build (Join-Path $PSScriptRoot 'G1Host.csproj') -c Release -o $hostOut --nologo
if ($LASTEXITCODE -ne 0) { Write-Host "HOST_BUILD_FAIL=$LASTEXITCODE"; exit $LASTEXITCODE }

# 3) 每轮独立目录；不按名称结束其他实验或实际游戏的 broker。
$run = Join-Path $root "tmp\g1-run-$runId"
New-Item -ItemType Directory -Force -Path $run | Out-Null
Copy-Item -Path (Join-Path $hostOut '*') -Destination $run -Recurse
if (-not (Test-Path -LiteralPath (Join-Path $run 'CRAZYFLASHER7MercenaryEmpire.Core.dll') -PathType Leaf)) {
    throw 'Referenced Core is missing from the isolated fixture closure.'
}
if ($ManagedBuildOnly) {
    Write-Host "G1_MANAGED_BUILD_ONLY=$run"
    Write-Host 'No native build, fixture execution or input injection was performed.'
    exit 0
}
Copy-Item -Force (Join-Path $OutDir 'FlashInputBroker.exe') $run
Copy-Item -Force (Join-Path $OutDir 'FlashInputBridge.dll') $run
Copy-Item -Force (Join-Path $OutDir 'FlashCompositorNative.dll') $run
Copy-Item -Force (Join-Path $OutDir 'G1Target.exe') $run
Copy-Item -Force (Join-Path $OutDir 'G1CaptureProbe.exe') $run

# 4) 实跑（真实前台切换 + 真实鼠标点击；运行期间勿动鼠标/键盘）。
#    DOTNET_ROOT 指向 pinned 本地 .NET 10，证据目录本轮新建。
$ev = Join-Path $root "tmp\g1-evidence-$runId"
New-Item -ItemType Directory -Force -Path $ev | Out-Null
$env:DOTNET_ROOT = Split-Path -Parent $dotnet
$env:DOTNET_ROOT_X64 = $env:DOTNET_ROOT
$priorTrace=$env:CF7_FOCUS_TRACE
try {
    $env:CF7_FOCUS_TRACE='1'
    $fixtureArgs = @('--root', $root, '--evidence', $ev, '--mode', $Mode)
    if ($CaptureTarget) { $fixtureArgs += @('--capture-target', $CaptureTarget) }
    Write-Host "G1_EVIDENCE=$ev"
    & (Join-Path $run 'G1Host.exe') @fixtureArgs
    $code = $LASTEXITCODE
} finally { $env:CF7_FOCUS_TRACE=$priorTrace }
Write-Host "G1_RUN_EXIT=$code"
exit $code
