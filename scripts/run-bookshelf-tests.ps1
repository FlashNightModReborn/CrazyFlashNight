[CmdletBinding()]
param([ValidateRange(1, 3600)][int]$TimeoutSeconds = 360, [switch]$SkipCompile)
$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') `
    -DomainId 'bookshelf' `
    -TemplateRelativePath 'scripts/test-runners/bookshelf/TestLoader.as.template' `
    -SuiteRelativePaths @('scripts/类定义/org/flashNight/arki/scene/BookRunRulesTest.as', 'scripts/类定义/org/flashNight/arki/ui/BookshelfPanelServiceTest.as', 'scripts/类定义/org/flashNight/arki/scene/BookIterationTest.as', 'scripts/类定义/org/flashNight/arki/scene/BookComicServiceTest.as', 'scripts/类定义/org/flashNight/arki/scene/WastelandRecruitRulesTest.as') `
    -SuiteFqns @('org.flashNight.arki.scene.BookRunRulesTest', 'org.flashNight.arki.ui.BookshelfPanelServiceTest', 'org.flashNight.arki.scene.BookIterationTest', 'org.flashNight.arki.scene.BookComicServiceTest', 'org.flashNight.arki.scene.WastelandRecruitRulesTest') `
    -AdditionalAsRelativePaths @('scripts/类定义/org/flashNight/arki/scene/LeeTrialDefinition.as', 'scripts/类定义/org/flashNight/arki/scene/BookDefinition.as', 'scripts/类定义/org/flashNight/arki/scene/BookRunService.as', 'scripts/类定义/org/flashNight/arki/scene/Cf6MapMechanism.as', 'scripts/类定义/org/flashNight/arki/ui/BookshelfPanelService.as', 'scripts/类定义/org/flashNight/arki/scene/BookComicService.as', 'scripts/类定义/org/flashNight/arki/scene/BookRunClock.as') `
    -ExpectedTracePatterns @('(?m)^BookRunRules Type61 assertions: 15\r?$', '(?m)^BookRunRulesTest Tests Passed: 224\r?$', '(?m)^BookRunRulesTest Tests Failed: 0\r?$', '(?m)^BookshelfPanelServiceTest Tests Passed: 155\r?$', '(?m)^BookshelfPanelServiceTest Tests Failed: 0\r?$', '(?m)^BookIterationTest Tests Passed: 22\r?$', '(?m)^BookIterationTest Tests Failed: 0\r?$', '(?m)^BookComicServiceTest Tests Passed: 48\r?$', '(?m)^BookComicServiceTest Tests Failed: 0\r?$', '(?m)^WastelandRecruitRulesTest Tests Passed: 38\r?$', '(?m)^WastelandRecruitRulesTest Tests Failed: 0\r?$') `
    -SuccessSummary '487/487 assertions; fixture storage, no physical save claim' -TimeoutSeconds $TimeoutSeconds -SkipCompile:$SkipCompile
