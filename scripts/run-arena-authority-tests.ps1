[CmdletBinding()]
param(
    [ValidateRange(1, 3600)]
    [int]$TimeoutSeconds = 1500,
    [switch]$SkipCompile
)

$ErrorActionPreference = 'Stop'
$commonRunner = Join-Path $PSScriptRoot 'test-runners\run-focused-testloader.ps1'

$focusedRun = @{
    DomainId = 'arena-authority'
    TemplateRelativePath = 'scripts\test-runners\arena-authority\TestLoader.as.template'
    SuiteRelativePaths = @(
        'scripts\类定义\org\flashNight\arki\merc\ArenaPanelAuthorityTest.as'
        'scripts\类定义\org\flashNight\arki\merc\ArenaRuntimePlanTest.as'
    )
    SuiteFqns = @(
        'org.flashNight.arki.merc.ArenaPanelAuthorityTest'
        'org.flashNight.arki.merc.ArenaRuntimePlanTest'
    )
    AdditionalAsRelativePaths = @(
        'scripts\类定义\org\flashNight\arki\merc\ArenaController.as'
        'scripts\类定义\org\flashNight\arki\merc\ArenaPanelService.as'
        'scripts\类定义\org\flashNight\arki\stageSelect\StageSelectPanelService.as'
        'scripts\逻辑\关卡系统\关卡系统_lsy_场景转换.as'
    )
    ExpectedTracePatterns = @(
        '(?m)^ArenaPanelAuthorityTest Tests Passed: 31\r?$'
        '(?m)^ArenaPanelAuthorityTest Tests Failed: 0\r?$'
        '(?m)^ArenaRuntimePlanTest Tests Passed: 70\r?$'
        '(?m)^ArenaRuntimePlanTest Tests Failed: 0\r?$'
    )
    SuccessSummary = 'ArenaPanelAuthorityTest 31/31; ArenaRuntimePlanTest 70/70'
    TimeoutSeconds = $TimeoutSeconds
    SkipCompile = $SkipCompile
}
& $commonRunner @focusedRun
