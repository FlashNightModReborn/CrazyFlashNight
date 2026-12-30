[CmdletBinding()]
param([ValidateRange(1, 3600)][int]$TimeoutSeconds = 900, [switch]$SkipCompile, [switch]$UseSharedModules)
$ErrorActionPreference = 'Stop'
$focusedRun = @{
    DomainId = 'blood-sword'
    TemplateRelativePath = 'scripts\test-runners\blood-sword\TestLoader.as.template'
    SuiteRelativePaths = @('scripts\类定义\org\flashNight\arki\unit\UnitComponent\Dressup\EquipmentUtil\BloodSwordLifecycleTest.as')
    SuiteFqns = @('org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.BloodSwordLifecycleTest')
    AdditionalAsRelativePaths = @('scripts\逻辑\装备函数\血色光剑天秤.as', 'scripts\逻辑\单位函数\单位函数_fs_装备生命周期配置.as', 'scripts\类定义\org\flashNight\arki\component\Effect\EffectSystem.as')
    ExpectedTracePatterns = @('(?m)^BloodSwordLifecycleTest Tests Passed: 95\r?$', '(?m)^BloodSwordLifecycleTest Tests Failed: 0\r?$')
    SuccessSummary = '95/95，真实血剑与血浪素材：原84项、百分比自损、小数及溢出生命计费、残血支付与异常属性边界'
    TimeoutSeconds = $TimeoutSeconds
    SkipCompile = $SkipCompile
}
. (Join-Path $PSScriptRoot 'flash-toolchain/host-binding.ps1')
$project = Split-Path -Parent $PSScriptRoot
$lease = Enter-Cf7RunnerPreparation $project
try {
    if ($UseSharedModules) {
        . (Join-Path $PSScriptRoot 'test-runners/native-module-host.ps1')
        New-Cf7LibraryTestCopy -Project $project
        $focusedRun.CompileTargetRelativePath = 'scripts/tmp-combat-load-host/TestLoader.xfl'
        $focusedRun.CompileSwfRelativePath = 'scripts/CombatLoadNativeHost.swf'
    }
    & (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') @focusedRun
} finally {
    $lease.ReleaseMutex()
    $lease.Dispose()
}
