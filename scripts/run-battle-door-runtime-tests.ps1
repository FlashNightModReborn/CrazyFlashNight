param([ValidateRange(1,3600)][int]$TimeoutSeconds=540,[switch]$SkipCompile)

$ErrorActionPreference='Stop'
$run=@{
    DomainId='battle-door-runtime'
    TemplateRelativePath='scripts/test-runners/battle-door-runtime/TestLoader.as.template'
    SuiteRelativePaths=@('scripts/类定义/org/flashNight/arki/scene/BattleDoorRuntimeTest.as')
    SuiteFqns=@('org.flashNight.arki.scene.BattleDoorRuntimeTest')
    AdditionalAsRelativePaths=@(
        'scripts/类定义/org/flashNight/arki/scene/BattleDoorInput.as'
        'scripts/类定义/org/flashNight/neur/Server/ServerManager.as'
    )
    ExpectedTracePatterns=@(
        '(?m)^\[BattleDoorRuntime\] loaded compiled Resident and Shared SWFs\r?$'
        '(?m)^BattleDoorRuntimeTest Tests Passed: 58\r?$'
        '(?m)^BattleDoorRuntimeTest Tests Failed: 0\r?$'
    )
    SuccessSummary='Movement reached the first target input frame in battle and ordinary scenes, including revised mid-transition directions and run.'
    TimeoutSeconds=$TimeoutSeconds
    SkipCompile=$SkipCompile
}
& (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') @run
