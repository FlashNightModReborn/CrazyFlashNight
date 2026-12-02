[CmdletBinding()]
param([ValidateRange(1,3600)][int]$TimeoutSeconds = 1800)
chcp.com 65001 | Out-Null
$ErrorActionPreference = 'Stop'
$assetRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$assetRun = [Guid]::NewGuid().ToString('N')
$assetOut = Join-Path $assetRoot ('tmp/ak47-fire-kylin/publish-' + $assetRun)
. (Join-Path $assetRoot 'scripts/flash-toolchain/host-binding.ps1')

function Invoke-KylinPreparation {
    param([switch]$Apply)
    $gate = Join-Path $assetRoot 'scripts/compile_state_uncertain.marker'
    $step = if ($Apply) { 'apply' } else { 'prepare' }
    $body = '{0:o} | token={1} | AK47 native asset {2}' -f [DateTime]::UtcNow,$assetRun,$step
    $stream = [IO.File]::Open($gate,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::Read)
    try {
        $bytes = [Text.Encoding]::UTF8.GetBytes($body)
        $stream.Write($bytes,0,$bytes.Length)
        $stream.Flush($true)
    } finally { $stream.Dispose() }
    $options = @('-B','-X','utf8','tools/ak47-fire-kylin-assets/prepare_native.py')
    if ($Apply) { $options += '--apply' }
    & python @options
    if ($LASTEXITCODE -ne 0) { throw "Native asset $step failed. Preserve $gate" }
    if ($Apply) {
        & python -B -X utf8 tools/ak47-fire-kylin-assets/build.py --check
        if ($LASTEXITCODE -ne 0) { throw "Native asset verification failed. Preserve $gate" }
    }
    if ([IO.File]::ReadAllText($gate) -cne $body) { throw 'Native asset preparation marker changed.' }
    Remove-Item -LiteralPath $gate -ErrorAction Stop
}

$assetLease = Enter-Cf7AssetAuthoring $assetRoot
Push-Location $assetRoot
try {
    # A previous asset preview may still hold the production SWF open.
    if (Get-Process -Name Flash -ErrorAction SilentlyContinue) {
        & (Join-Path $assetRoot 'scripts/compile_test.ps1') -StopTestPlayers
        if ($LASTEXITCODE -ne 0) { throw '无法结束既有 Test Movie，未开始覆盖素材文件。' }
    }
    Invoke-KylinPreparation
    New-Item -ItemType Directory -Path $assetOut | Out-Null
    $cfg = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'assembly.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    $fps = ([double]$cfg.fps).ToString('R',[Globalization.CultureInfo]::InvariantCulture)
    [IO.File]::WriteAllText((Join-Path $assetOut 'native-input.txt'),("CF7_KYLIN_1`n" + [int]$cfg.cycleFrames + "`n" + $fps),[Text.UTF8Encoding]::new($false))
    & (Join-Path $assetRoot 'scripts/compile_test.ps1') -Target 'tmp/ak47-fire-kylin/NativeInput/NativeInput.xfl' -PublishOnly -VerifySwf 'tmp/ak47-fire-kylin/NativeInput.swf' -NativeCheck ak47-fire-kylin-assets -NativeCheckRun $assetRun -TimeoutSeconds $TimeoutSeconds
    $assetExit = $LASTEXITCODE
    foreach ($assetLog in @('compiler_errors.txt','compile_output.txt')) {
        if (Test-Path -LiteralPath ('scripts/' + $assetLog)) { Copy-Item -LiteralPath ('scripts/' + $assetLog) -Destination (Join-Path $assetOut $assetLog) }
    }
    if ($assetExit -ne 0) { throw ('CS6 素材编译失败，证据：' + $assetOut) }
    Invoke-KylinPreparation -Apply
    & (Join-Path $assetRoot 'scripts/compile_test.ps1') -Target 'flashswf/arts/new/Codex专用素材/Codex专用素材.xfl' -PublishOnly -VerifySwf 'flashswf/arts/new/Codex专用素材.swf' -TimeoutSeconds $TimeoutSeconds
    $assetExit = $LASTEXITCODE
    foreach ($assetLog in @('compiler_errors.txt','compile_output.txt')) {
        if (Test-Path -LiteralPath ('scripts/' + $assetLog)) { Copy-Item -LiteralPath ('scripts/' + $assetLog) -Destination (Join-Path $assetOut ('library-' + $assetLog)) }
    }
    if ($assetExit -ne 0) { throw ('Codex 素材库编译失败，证据：' + $assetOut) }
    Write-Host ('[OK] 原生保存、语义对照与现役素材库编译完成：' + $assetOut)
} finally {
    Pop-Location
    Exit-Cf7AssetAuthoring $assetLease
}
