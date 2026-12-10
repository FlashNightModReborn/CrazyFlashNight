[CmdletBinding()]
param([ValidateRange(1,3600)][int]$TimeoutSeconds=240,[switch]$SkipCompile)
$ErrorActionPreference='Stop'
$focusedRun=@{
    DomainId='fire-cadence-timer'
    TemplateRelativePath='scripts/test-runners/fire-cadence-timer/TestLoader.as.template'
    SuiteRelativePaths=@('scripts/类定义/org/flashNight/arki/unit/Action/Shoot/FireCadenceStateTest.as')
    SuiteFqns=@('org.flashNight.arki.unit.Action.Shoot.FireCadenceStateTest')
    AdditionalAsRelativePaths=@('scripts/类定义/org/flashNight/arki/unit/Action/Shoot/FireCadenceState.as',
        'scripts/类定义/org/flashNight/neur/ScheduleTimer/EnhancedCooldownWheel.as',
        'scripts/类定义/org/flashNight/neur/ScheduleTimer/CooldownWheel.as')
    ExpectedTracePatterns=@('(?m)^--- FireCadenceStateTest: (?<cadence>[1-9][0-9]*)/\k<cadence> passed, 0 failed ---\r?$')
    SuccessSummary='Fractional cadence and game-frame timer boundary tests'
    TimeoutSeconds=$TimeoutSeconds
    SkipCompile=$SkipCompile
}
& (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') @focusedRun
