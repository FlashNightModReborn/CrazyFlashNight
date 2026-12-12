[CmdletBinding()]
param([ValidateRange(1,3600)][int]$TimeoutSeconds=900,[switch]$SkipCompile)
$focusedRun=@{
    DomainId='d12-bastion'
    TemplateRelativePath='scripts/test-runners/d12-bastion/TestLoader.as.template'
    SuiteRelativePaths=@('scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/EquipmentUtil/D12BastionControllerTest.as')
    SuiteFqns=@('org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.D12BastionControllerTest')
    AdditionalAsRelativePaths=@('scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/EquipmentUtil/D12BastionController.as','scripts/逻辑/装备函数/D12棱堡链炮.as')
    ExpectedTracePatterns=@('(?m)^D12BastionControllerTest Tests Passed: [1-9][0-9]*\r?$','(?m)^D12BastionControllerTest Tests Failed: 0\r?$')
    SuccessSummary='D-12 XML, 130% SWF mount, Q skill selection, shield recoil and expiry, 6-phase turret, receipt failure, interruptions and clean dispose'
    TimeoutSeconds=$TimeoutSeconds
    SkipCompile=$SkipCompile
    OwnedReadOnlyHost = !$SkipCompile -and @(Get-Process -Name Flash -ErrorAction SilentlyContinue).Count -eq 0
}
& (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') @focusedRun
