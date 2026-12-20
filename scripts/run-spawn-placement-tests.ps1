[CmdletBinding()]
param([ValidateRange(1, 3600)][int]$TimeoutSeconds = 900, [switch]$SkipCompile)
$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') `
    -DomainId 'spawn-placement' `
    -TemplateRelativePath 'scripts/test-runners/spawn-placement/TestLoader.as.template' `
    -SuiteRelativePaths @('scripts/类定义/org/flashNight/arki/scene/SpawnPlacementTest.as') `
    -SuiteFqns @('org.flashNight.arki.scene.SpawnPlacementTest') `
    -AdditionalAsRelativePaths @('scripts/类定义/org/flashNight/arki/camera/HorizontalScroller.as', 'scripts/类定义/org/flashNight/arki/scene/SpawnPlacementResolver.as', 'scripts/类定义/org/flashNight/arki/scene/WaveSpawner.as') `
    -ExpectedTracePatterns @('(?m)^SpawnPlacementTest Tests Passed: 50\r?$', '(?m)^SpawnPlacementTest Tests Failed: 0\r?$') `
    -SuccessSummary '50 native MovieClip/collision/viewport/placement assertions; production scene appearance remains an AgentHarness acceptance item' `
    -TimeoutSeconds $TimeoutSeconds -SkipCompile:$SkipCompile
