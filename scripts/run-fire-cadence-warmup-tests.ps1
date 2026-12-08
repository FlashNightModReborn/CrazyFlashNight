[CmdletBinding()]
param([ValidateRange(1,3600)][int]$TimeoutSeconds=240,[switch]$SkipCompile)
$ErrorActionPreference='Stop'
$focusedRun=@{
    DomainId='fire-cadence-warmup'
    TemplateRelativePath='scripts/test-runners/fire-cadence-warmup/TestLoader.as.template'
    SuiteRelativePaths=@('scripts/类定义/org/flashNight/arki/unit/Action/Shoot/tests/FireCadenceWarmupTest.as')
    SuiteFqns=@('org.flashNight.arki.unit.Action.Shoot.tests.FireCadenceWarmupTest')
    AdditionalAsRelativePaths=@('scripts/类定义/org/flashNight/arki/unit/Action/Shoot/tests/FireCadenceWarmupProvider.as',
        'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/FireCadenceState.as',
        'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/ShootCore.as',
        'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/WeaponFireCore.as',
        'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/WeaponAmmoRuntime.as',
        'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/WeaponSpreadRuntime.as',
        'scripts/类定义/org/flashNight/neur/ScheduleTimer/EnhancedCooldownWheel.as',
        'scripts/类定义/org/flashNight/neur/ScheduleTimer/CooldownWheel.as')
    ExpectedTracePatterns=@('(?m)^--- FireCadenceWarmupTest: (?<warmup>[1-9][0-9]*)/\k<warmup> passed, 0 failed ---\r?$')
    SuccessSummary='Equipment-owned warmup provider and native firing cadence integration'
    TimeoutSeconds=$TimeoutSeconds
    SkipCompile=$SkipCompile
}
& (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') @focusedRun
