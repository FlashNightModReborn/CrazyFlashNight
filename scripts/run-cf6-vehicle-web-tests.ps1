# Focused AVM1 tests for CF6 A07 Web highway bridge & BookRunClock external active time.
[CmdletBinding()]
param([ValidateRange(1,3600)][int]$TimeoutSeconds=900,[switch]$SkipCompile)
$ErrorActionPreference='Stop'
$repoRoot=Split-Path -Parent $PSScriptRoot
$testPath='scripts/类定义/org/flashNight/arki/scene/Cf6VehicleWebServiceTest.as'
$templatePath='scripts/test-runners/cf6-vehicle-web/TestLoader.as.template'
foreach($file in @($testPath,$templatePath)){if(!(Test-Path -LiteralPath (Join-Path $repoRoot $file))){throw "Reviewed source is not installed: $file"}}
& (Join-Path $repoRoot 'scripts/test-runners/run-focused-testloader.ps1') `
 -DomainId 'cf6-vehicle-web' `
 -TemplateRelativePath $templatePath -SuiteRelativePaths @($testPath) `
 -SuiteFqns @('org.flashNight.arki.scene.Cf6VehicleWebServiceTest') `
 -AdditionalAsRelativePaths @('scripts/类定义/org/flashNight/arki/scene/Cf6VehicleWebService.as','scripts/类定义/org/flashNight/arki/scene/BookRunClock.as') `
 -ExpectedTracePatterns @('(?m)^Cf6VehicleWebServiceTest Tests Passed: 29\r?$','(?m)^Cf6VehicleWebServiceTest Tests Failed: 0\r?$') `
 -SuccessSummary '29/29 assertions; focused AVM1 seam test with explicit socket/pickup/retreat doubles' `
 -TimeoutSeconds $TimeoutSeconds -SkipCompile:$SkipCompile
exit $LASTEXITCODE
