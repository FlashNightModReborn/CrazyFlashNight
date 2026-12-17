[CmdletBinding()]
param([ValidateRange(1, 3600)][int]$TimeoutSeconds = 240, [switch]$SkipCompile)
$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') `
    -DomainId 'sleep-panel' `
    -TemplateRelativePath 'scripts/test-runners/sleep-panel/TestLoader.as.template' `
    -SuiteRelativePaths @('scripts/类定义/org/flashNight/arki/ui/SleepPanelServiceTest.as') `
    -SuiteFqns @('org.flashNight.arki.ui.SleepPanelServiceTest') `
    -AdditionalAsRelativePaths @('scripts/类定义/org/flashNight/arki/ui/SleepPanelService.as', 'scripts/类定义/org/flashNight/arki/weather/WeatherSystem.as', 'scripts/类定义/org/flashNight/arki/weather/NightVisionManager.as', 'scripts/类定义/org/flashNight/arki/weather/WorldLightingBridge.as', 'scripts/类定义/org/flashNight/neur/Server/SaveManager.as') `
    -ExpectedTracePatterns @('(?m)^SleepPanelServiceTest Tests Passed: 79\r?$', '(?m)^SleepPanelServiceTest Tests Failed: 0\r?$') `
    -SuccessSummary '79/79 assertions' -TimeoutSeconds $TimeoutSeconds -SkipCompile:$SkipCompile
