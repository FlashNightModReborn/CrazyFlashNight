[CmdletBinding()]
param(
    [ValidateRange(1, 3600)]
    [int]$TimeoutSeconds = 240,
    [switch]$SkipCompile
)

$ErrorActionPreference = 'Stop'
$commonRunner = Join-Path $PSScriptRoot 'test-runners\run-focused-testloader.ps1'
$focusedRun = @{
    DomainId = 'save-storage'
    TemplateRelativePath = 'scripts\test-runners\save-storage\TestLoader.as.template'
    SuiteRelativePaths = @(
        'scripts\类定义\org\flashNight\neur\Server\test\SaveManagerTest.as'
    )
    SuiteFqns = @(
        'org.flashNight.neur.Server.test.SaveManagerTest'
    )
    ExpectedTracePatterns = @(
        '(?m)^ArchiveBootstrapTest Cases: [1-9][0-9]*\r?$'
        '(?m)^SaveManagerQuickItem4Tests END: (?<quickItem4Passed>[1-9][0-9]*)/\k<quickItem4Passed> passed, 0 failed\r?$'
        '(?m)^========== SaveManagerTest END: (?<savePassed>[1-9][0-9]*)/\k<savePassed> passed, 0 failed ==========\r?$'
    )
    SuccessSummary = 'SaveManager storage/flow suite, zero failures'
    TimeoutSeconds = $TimeoutSeconds
    SkipCompile = $SkipCompile
}
& $commonRunner @focusedRun
