[CmdletBinding()]
param([ValidateRange(1,3600)][int]$TimeoutSeconds=900,[switch]$SkipCompile,[switch]$UseSharedModules)
$ErrorActionPreference='Stop'
$focusedRun=@{
    DomainId='huofeng-contract'
    TemplateRelativePath='scripts/test-runners/huofeng-contract/TestLoader.as.template'
    SuiteRelativePaths=@('scripts/类定义/org/flashNight/arki/unit/Action/Huofeng/HuofengContractTest.as')
    SuiteFqns=@('org.flashNight.arki.unit.Action.Huofeng.HuofengContractTest')
    AdditionalAsRelativePaths=@(
        'scripts/类定义/org/flashNight/arki/component/Damage/UniversalDamageHandleTest.as'
        'scripts/类定义/org/flashNight/arki/component/Damage/DamageHandlersTest.as'
        'scripts/类定义/org/flashNight/arki/component/Buff/BuffManager.as'
        'scripts/类定义/org/flashNight/arki/component/Buff/Effect/ShieldBreakerEffect.as'
        'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Queue/BulletHitEffectRegistry.as'
        'scripts/类定义/org/flashNight/arki/component/Damage/DamageCalculator.as'
        'scripts/类定义/org/flashNight/arki/unit/Action/Regeneration/HealApplier.as'
        'scripts/类定义/org/flashNight/arki/unit/Action/Skill/StealthSnipeSkill.as'
        'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Init/BulletInitializer.as'
        'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Lifecycle/HiddenWeaponEmitter.as'
    )
    ExpectedTracePatterns=@('(?m)^HuofengStandardDamage Complete\r?$','(?m)^\[HuofengContractTest\] [1-9][0-9]* passed, 0 failed\r?$','(?m)^HuofengContractTest Complete\r?$')
    SuccessSummary='Huofeng native damage pipeline, typed heat labels, read-only Buff status, HP and paid revival contracts'
    TimeoutSeconds=$TimeoutSeconds
    SkipCompile=$SkipCompile
}
$lease=$null
try {
    if ($UseSharedModules) {
        . (Join-Path $PSScriptRoot 'flash-toolchain/host-binding.ps1')
        $lease=Enter-Cf7RunnerPreparation (Split-Path -Parent $PSScriptRoot)
        . (Join-Path $PSScriptRoot 'test-runners/native-module-host.ps1')
        New-Cf7LibraryTestCopy -Project (Split-Path -Parent $PSScriptRoot)
        $focusedRun.CompileTargetRelativePath='scripts/tmp-combat-load-host/TestLoader.xfl'
        $focusedRun.CompileSwfRelativePath='scripts/CombatLoadNativeHost.swf'
    }
    & (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') @focusedRun
} finally {
    if ($lease) {$lease.ReleaseMutex();$lease.Dispose()}
}
