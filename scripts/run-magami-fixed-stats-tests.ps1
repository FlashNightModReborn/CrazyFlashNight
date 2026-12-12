[CmdletBinding()]
param(
    [ValidateRange(1, 3600)]
    [int]$TimeoutSeconds = 240,
    [switch]$SkipCompile
)

$ErrorActionPreference = 'Stop'
$commonRunner = Join-Path $PSScriptRoot 'test-runners\run-focused-testloader.ps1'

$focusedRun = @{
    DomainId = 'magami-fixed-stats'
    TemplateRelativePath = 'scripts\test-runners\magami-fixed-stats\TestLoader.as.template'
    SuiteRelativePaths = @(
        'scripts\类定义\org\flashNight\arki\unit\MagamiFixedStatsTest.as'
    )
    SuiteFqns = @(
        'org.flashNight.arki.unit.MagamiFixedStatsTest'
    )
    AdditionalAsRelativePaths = @(
        'scripts\类定义\org\flashNight\arki\unit\MagamiFixedStats.as'
    )
    ExpectedTracePatterns = @(
        '(?m)^MagamiFixedStatsTest Tests Passed: 11\r?$'
        '(?m)^MagamiFixedStatsTest Tests Failed: 0\r?$'
    )
    SuccessSummary = 'MagamiFixedStatsTest 11/11'
    TimeoutSeconds = $TimeoutSeconds
    SkipCompile = $SkipCompile
}
& $commonRunner @focusedRun
