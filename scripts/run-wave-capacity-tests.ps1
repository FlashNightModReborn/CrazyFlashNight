[CmdletBinding()]
param([switch]$OwnedReadOnlyHost, [ValidateRange(1, 3600)][int]$TimeoutSeconds = 600, [switch]$SkipCompile)
$ErrorActionPreference = 'Stop'
& node (Join-Path $PSScriptRoot '../tools/cfn-451-452/build-capacity-native-fixture.js') --check
if ($LASTEXITCODE -ne 0) { throw 'Native production lifecycle fixture is stale.' }
& (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') `
    -OwnedReadOnlyHost:$OwnedReadOnlyHost -DomainId 'wave-capacity' `
    -TemplateRelativePath 'scripts/test-runners/wave-capacity/TestLoader.as.template' `
    -SuiteRelativePaths @('scripts/类定义/org/flashNight/arki/scene/WaveCapacityLifecycleTest.as') `
    -SuiteFqns @('org.flashNight.arki.scene.WaveCapacityLifecycleTest') `
    -AdditionalAsRelativePaths @('scripts/类定义/org/flashNight/arki/scene/WaveSpawnLedger.as', 'scripts/类定义/org/flashNight/arki/scene/WaveSpawner.as', 'scripts/类定义/org/flashNight/arki/scene/WaveCapacityProductionFixture.as', 'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Deinitializer/StaticDeinitializer.as') `
    -ExpectedTracePatterns @('(?m)^WaveCapacityLifecycleTest Tests Passed: 29\r?$', '(?m)^WaveCapacityLifecycleTest Tests Failed: 0\r?$') `
    -SuccessSummary '29/29 native MovieClip capacity/lifecycle assertions, including two-frame onUnload and same-path replacement; production art playtests remain separate' `
    -AsyncBehaviorTimeoutSeconds 30 -TimeoutSeconds $TimeoutSeconds -SkipCompile:$SkipCompile
