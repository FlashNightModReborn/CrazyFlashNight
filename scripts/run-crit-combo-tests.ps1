[CmdletBinding()]
param([ValidateRange(1,3600)][int]$TimeoutSeconds=900,[switch]$SkipCompile,[switch]$Regression,[switch]$UseSharedModules)
$ErrorActionPreference='Stop'
$base='scripts/类定义/org/flashNight/arki'
$run=@{
    DomainId='crit-combo'
    TemplateRelativePath='scripts/test-runners/crit-combo/TestLoader.as.template'
    SuiteRelativePaths=@("$base/component/Damage/CritCombinationTest.as")
    SuiteFqns=@('org.flashNight.arki.component.Damage.CritCombinationTest')
    AdditionalAsRelativePaths=@(
        "$base/component/Buff/Effect/ShieldBreakerEffect.as"
        "$base/component/Damage/CritDamageHandle.as"
        "$base/component/Damage/DamageCalculator.as"
        "$base/component/Damage/DamageResult.as"
        "$base/component/Damage/MultiShotDamageHandle.as"
        "$base/component/Damage/LifeStealDamageHandle.as"
        "$base/component/StatHandler/DodgeHandler.as"
        "$base/component/Shield/AdaptiveShield.as"
        "$base/component/Shield/ShieldUtil.as"
        "$base/bullet/BulletComponent/Init/BulletInitializer.as"
    )
    ExpectedTracePatterns=@(
        '(?m)^CritCombinationTest passed=77 failed=0\r?$'
        '(?m)^\[CRIT607\] direct=725 over=463 criticalOver=695 left=16\r?$'
        '(?m)^\[CRIT607_WIRE\] 695,725 packed=\d+,\d+\r?$'
        '(?m)^\[CRIT_WIRE\] 866,0 packed=\d+,\d+ steal=71,0 shield=150,0\r?$'
        '(?m)^\[CRIT413\] ordinary=8208 critical=8208\r?$'
    )
    SuccessSummary='Critical hit, shield, scatter, MISS wire and reused template contracts'
    AsyncBehaviorTimeoutSeconds=240
    TimeoutSeconds=$TimeoutSeconds
    SkipCompile=$SkipCompile
}
if ($Regression) {
    $run.DomainId='crit-combo-regression'
    $run.TemplateRelativePath='scripts/test-runners/crit-combo/TestLoader.regression.as.template'
    foreach ($name in @('component.Damage.DamageManagerTest','bullet.BulletComponent.Chain.ShotgunPatternTest',
            'bullet.BulletComponent.Chain.ChainAggregateTest','bullet.BulletComponent.Chain.ChainLifecycleTest',
            'bullet.BulletComponent.Queue.ToughnessVulnerabilityPipelineTest')) {
        $run.SuiteFqns+="org.flashNight.arki.$name"
        $run.SuiteRelativePaths+="$base/$($name.Replace('.','/')).as"
    }
    $run.AdditionalAsRelativePaths+=@("$base/component/Damage/DamageHandlersTest.as",
        'scripts/逻辑/战斗系统/战斗系统_fs_联弹管理.as')
    $run.ExpectedTracePatterns+=@(
        '(?m)^===== DamageHandlers 汇总: run=([1-9][0-9]*) pass=\1 fail=0 =====\r?$'
        '(?m)^HitNumberBurstContract Tests Passed: 9\r?$'
        '(?m)^HitNumberBurstContract Tests Failed: 0\r?$'
        '(?m)^=== ToughnessVulnerabilityPipelineTest result: passed=238 failed=0 ===\r?$'
        '(?m)^\[LIFECYCLE_MATRIX\] weapons=5 scenarios=6 modes=3 cases=30\r?$'
    )
    foreach ($suite in @('ShotgunPatternTest','ChainAggregateTest','ChainLifecycleTest')) {
        $run.ExpectedTracePatterns+="(?m)^$suite Tests Passed: [1-9][0-9]*\r?$"
        $run.ExpectedTracePatterns+="(?m)^$suite Tests Failed: 0\r?$"
    }
}
$lease=$null
try {
    if ($UseSharedModules) {
        . (Join-Path $PSScriptRoot 'flash-toolchain/host-binding.ps1')
        $lease=Enter-Cf7RunnerPreparation (Split-Path -Parent $PSScriptRoot)
        . (Join-Path $PSScriptRoot 'test-runners/native-module-host.ps1')
        New-Cf7LibraryTestCopy -Project (Split-Path -Parent $PSScriptRoot)
        $run.CompileTargetRelativePath='scripts/tmp-combat-load-host/TestLoader.xfl'
        $run.CompileSwfRelativePath='scripts/CombatLoadNativeHost.swf'
    }
    & (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') @run
} finally {
    if ($lease) {$lease.ReleaseMutex();$lease.Dispose()}
}
