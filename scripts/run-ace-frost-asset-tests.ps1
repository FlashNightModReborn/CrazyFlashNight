param([int]$TimeoutSeconds = 180, [int]$AsyncBehaviorTimeoutSeconds = 180)
$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') -DomainId ace-frost -TemplateRelativePath 'scripts/test-runners/ace-frost/TestLoader.as.template' -SuiteRelativePaths 'scripts/类定义/org/flashNight/arki/unit/Action/Melee/AceFrostAssetTest.as' -SuiteFqns 'org.flashNight.arki.unit.Action.Melee.AceFrostAssetTest' -ExpectedTracePatterns @('AceFrostAssetTest: \d+ passed, 0 failed') -SuccessSummary '王牌霜精与杰克霜精实际发布 SWF 时间轴回归通过' -TimeoutSeconds $TimeoutSeconds -AsyncBehaviorTimeoutSeconds $AsyncBehaviorTimeoutSeconds
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
