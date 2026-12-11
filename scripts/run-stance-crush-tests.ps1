[CmdletBinding()]
param([ValidateRange(1, 3600)][int]$TimeoutSeconds = 360, [switch]$SkipCompile)
$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') `
    -DomainId 'stance-crush' `
    -TemplateRelativePath 'scripts/test-runners/stance-crush/TestLoader.as.template' `
    -SuiteRelativePaths @('scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Init/StanceCrushInheritanceTest.as') `
    -SuiteFqns @('org.flashNight.arki.bullet.BulletComponent.Init.StanceCrushInheritanceTest') `
    -ExpectedTracePatterns @('(?m)^StanceCrushInheritanceTest Tests Passed: 15\r?$', '(?m)^StanceCrushInheritanceTest Tests Failed: 0\r?$') `
    -SuccessSummary '15 assertions for stance crush inheritance and damage' `
    -TimeoutSeconds $TimeoutSeconds -SkipCompile:$SkipCompile
