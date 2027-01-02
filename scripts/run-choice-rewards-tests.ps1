[CmdletBinding()]
param([ValidateRange(1, 3600)][int]$TimeoutSeconds = 1200, [switch]$SkipCompile)
$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') `
    -DomainId 'choice-rewards' `
    -TemplateRelativePath 'scripts/test-runners/choice-rewards/TestLoader.as.template' `
    -SuiteRelativePaths @('scripts/类定义/org/flashNight/arki/item/ChoiceRewardServiceTest.as') `
    -SuiteFqns @('org.flashNight.arki.item.ChoiceRewardServiceTest') `
    -AdditionalAsRelativePaths @('scripts/类定义/org/flashNight/arki/item/ChoiceRewardDefinition.as', 'scripts/类定义/org/flashNight/arki/item/ChoiceRewardStore.as', 'scripts/类定义/org/flashNight/arki/item/ChoiceRewardService.as', 'scripts/类定义/org/flashNight/arki/unit/PlayerGrowthRules.as') `
    -ExpectedTracePatterns @('(?m)^ChoiceRewardServiceTest Tests Passed: [1-9][0-9]*\r?$', '(?m)^ChoiceRewardServiceTest Tests Failed: 0\r?$') `
    -SuccessSummary 'ChoiceRewardServiceTest assertions passed with zero failures; isolated fixture storage' -TimeoutSeconds $TimeoutSeconds -SkipCompile:$SkipCompile
