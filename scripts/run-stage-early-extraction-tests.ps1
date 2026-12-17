[CmdletBinding()]
param(
    [ValidateRange(1, 3600)]
    [int]$TimeoutSeconds = 240,
    [switch]$SkipCompile
)

$ErrorActionPreference = 'Stop'

$commonRunner = Join-Path $PSScriptRoot 'test-runners\run-focused-testloader.ps1'
$focusedRun = @{
    DomainId = 'stage-early-extraction'
    TemplateRelativePath = 'scripts\test-runners\stage-early-extraction\TestLoader.as.template'
    SuiteRelativePaths = @(
        'scripts\类定义\org\flashNight\arki\scene\StageEarlyExtractionTest.as'
    )
    SuiteFqns = @(
        'org.flashNight.arki.scene.StageEarlyExtractionTest'
    )
    ExpectedTracePatterns = @(
        '(?m)^StageEarlyExtractionTest Tests Passed: 36\r?$'
        '(?m)^StageEarlyExtractionTest Tests Failed: 0\r?$'
        '(?m)^StageEarlyExtractionTest Cases Passed: 6/6\r?$'
    )
    SuccessSummary = '36/36 assertions, 6/6 cases'
    TimeoutSeconds = $TimeoutSeconds
    SkipCompile = $SkipCompile
}
& $commonRunner @focusedRun
