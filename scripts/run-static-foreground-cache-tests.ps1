[CmdletBinding()]
param([ValidateRange(1, 3600)][int]$TimeoutSeconds = 360, [switch]$SkipCompile)
$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') `
    -DomainId 'static-foreground-cache' `
    -TemplateRelativePath 'scripts/test-runners/static-foreground-cache/TestLoader.as.template' `
    -SuiteRelativePaths @('scripts/类定义/org/flashNight/arki/scene/StaticForegroundCacheTest.as') `
    -SuiteFqns @('org.flashNight.arki.scene.StaticForegroundCacheTest') `
    -AdditionalAsRelativePaths @('scripts/类定义/org/flashNight/arki/scene/StaticForegroundCache.as') `
    -ExpectedTracePatterns @('(?m)^StaticForegroundCacheTest Tests Passed: 32\r?$', '(?m)^StaticForegroundCacheTest Tests Failed: 0\r?$') `
    -SuccessSummary '32 assertions; actual A03 loading, AVM1 same-path replacement, cache property restoration and native solid sibling pixels; no allocation or performance claim' `
    -TimeoutSeconds $TimeoutSeconds -AsyncBehaviorTimeoutSeconds 30 -SkipCompile:$SkipCompile
