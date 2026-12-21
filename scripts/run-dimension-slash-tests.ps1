[CmdletBinding()]
param([ValidateRange(1, 3600)][int]$TimeoutSeconds = 300, [switch]$SkipCompile, [switch]$Standalone)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'flash-toolchain/host-binding.ps1')
$project = Split-Path -Parent $PSScriptRoot
$source = Join-Path $PSScriptRoot 'ShootReloadNativeHost'
$hostName = 'tmp-dimension-slash-host'
$testHost = Join-Path $project $hostName
$preparation = Enter-Cf7RunnerPreparation $project
try {
    # things0 自身的共享库 URL 相对游戏根目录。从相同目录运行原生 RSL 宿主。
    [void][IO.Directory]::CreateDirectory((Join-Path $testHost 'LIBRARY'))
    $hostFiles = @{'ShootReloadNativeHost.xfl' = "$hostName.xfl"; 'DOMDocument.xml' = 'DOMDocument.xml'; 'LIBRARY/Import0.xml' = 'LIBRARY/Import0.xml'}
    foreach ($entry in $hostFiles.GetEnumerator()) {
        $inputFile = Join-Path $source $entry.Key
        $outputFile = Join-Path $testHost $entry.Value
        if ((Test-Path -LiteralPath $outputFile) -and (Get-FileHash -LiteralPath $inputFile).Hash -eq (Get-FileHash -LiteralPath $outputFile).Hash) { continue }
        Copy-Item -LiteralPath $inputFile -Destination $outputFile -Force
    }
    $settings = [IO.File]::ReadAllText((Join-Path $source 'PublishSettings.xml')).Replace('ShootReloadNativeHost', $hostName)
    $settingsPath = Join-Path $testHost 'PublishSettings.xml'
    if (![IO.File]::Exists($settingsPath) -or [IO.File]::ReadAllText($settingsPath) -cne $settings) {
        [IO.File]::WriteAllText($settingsPath, $settings, [Text.UTF8Encoding]::new($false))
    }

    $focusedRun = @{
        DomainId = 'dimension-slash'
        CompileTargetRelativePath = "$hostName/$hostName.xfl"
        CompileSwfRelativePath = "$hostName.swf"
        TemplateRelativePath = 'scripts/test-runners/dimension-slash/TestLoader.as.template'
        SuiteRelativePaths = @(
            'scripts/类定义/org/flashNight/arki/unit/Action/Melee/DimensionSlashAssetTest.as'
            'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/BladeAnchorTimingTest.as'
        )
        SuiteFqns = @(
            'org.flashNight.arki.unit.Action.Melee.DimensionSlashAssetTest'
            'org.flashNight.arki.unit.UnitComponent.Dressup.BladeAnchorTimingTest'
        )
        ExpectedTracePatterns = @(
            '(?m)^DimensionSlashAssetTest Cases: 11\r?$'
            '(?m)^DimensionSlashAssetTest Tests Failed: 0\r?$'
            '(?m)^BladeAnchorTimingTest Cases: 3\r?$'
            '(?m)^BladeAnchorTimingTest Tests Failed: 0\r?$'
        )
        SuccessSummary = '次元斩落点/威力、飞沙走石内力迁移与刀口时序探针已完成，各顺序的观测见 ANCHOR 行'
        TimeoutSeconds = $TimeoutSeconds
        SkipCompile = $SkipCompile
    }
    & (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') @focusedRun
    if ($Standalone -and !$SkipCompile) {
        & node (Join-Path $PSScriptRoot 'test-runners/dimension-slash/standalone.cjs')
        if ($LASTEXITCODE -ne 0) { throw 'Standalone Flash Player 20 probe failed.' }
    }
} finally {
    $preparation.ReleaseMutex()
    $preparation.Dispose()
}
