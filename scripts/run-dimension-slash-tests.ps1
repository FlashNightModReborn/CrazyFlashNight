[CmdletBinding()]
param([ValidateRange(1, 3600)][int]$TimeoutSeconds = 300, [switch]$SkipCompile, [switch]$Standalone)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'flash-toolchain/host-binding.ps1')
$project = Split-Path -Parent $PSScriptRoot
$preparation = Enter-Cf7RunnerPreparation $project
try {
    . (Join-Path $PSScriptRoot 'test-runners/things0/import-actions.ps1')
    New-Cf7ActionModuleHost -Project $project -Seed ShootReloadNativeHost
    $focusedRun = @{
        DomainId = 'dimension-slash'
        CompileTargetRelativePath = 'scripts/tmp-things0-ShootReloadNativeHost/ShootReloadNativeHost.xfl'
        CompileSwfRelativePath = 'tmp-dimension-slash-host.swf'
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
