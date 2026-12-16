[CmdletBinding()]
param([switch]$OwnedReadOnlyHost, [ValidateRange(1, 3600)][int]$TimeoutSeconds = 360, [switch]$SkipCompile)
$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') `
    -OwnedReadOnlyHost:$OwnedReadOnlyHost -DomainId 'wave-spawn-wheel' `
    -TemplateRelativePath 'scripts/test-runners/wave-spawn-wheel/TestLoader.as.template' `
    -SuiteRelativePaths @('scripts/类定义/org/flashNight/arki/scene/WaveSpawnWheelLivenessTest.as') `
    -SuiteFqns @('org.flashNight.arki.scene.WaveSpawnWheelLivenessTest') `
    -AdditionalAsRelativePaths @('scripts/类定义/org/flashNight/arki/scene/WaveSpawnWheel.as') `
    -ExpectedTracePatterns @('(?m)^WaveSpawnWheelLivenessTest Tests Passed: 58\r?$', '(?m)^WaveSpawnWheelLivenessTest Tests Failed: 0\r?$') `
    -SuccessSummary '58/58 production wheel scheduling, CF6 fixed-source/slot contracts, retry, pause continuation and event-retirement assertions; spawn admission port is controlled, lifecycle combination has a separate suite' `
    -TimeoutSeconds $TimeoutSeconds -SkipCompile:$SkipCompile
