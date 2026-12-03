[CmdletBinding()]
param([ValidateRange(1,3600)][int]$TimeoutSeconds=900,[switch]$SkipCompile)
$ErrorActionPreference='Stop'
chcp.com 65001 | Out-Null
$run=@{
    DomainId='slug-ammo-flight'
    TemplateRelativePath='scripts/test-runners/slug-ammo-flight/TestLoader.as.template'
    SuiteRelativePaths=@(
        'scripts/类定义/org/flashNight/arki/item/equipment/EquipmentIntervalCurveTest.as',
        'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/EquipmentUtil/Dual870Test.as',
        'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/SlugAmmoFlightTest.as')
    SuiteFqns=@(
        'org.flashNight.arki.item.equipment.EquipmentIntervalCurveTest',
        'org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.Dual870Test',
        'org.flashNight.arki.unit.Action.Shoot.SlugAmmoFlightTest')
    AdditionalAsRelativePaths=@('scripts/逻辑/装备函数/双态870.as','scripts/逻辑/战斗系统/战斗系统_fs_联弹管理.as')
    ExpectedTracePatterns=@(
        '(?m)^--- EquipmentIntervalCurveTest: (?<count>[1-9][0-9]*)/\k<count> passed, 0 failed ---\r?$',
        '(?m)^Dual870Test Tests Passed: [1-9][0-9]*\r?$',
        '(?m)^Dual870Test Tests Failed: 0\r?$',
        '(?m)^SlugAmmoFlightTest Tests Passed: [1-9][0-9]*\r?$',
        '(?m)^SlugAmmoFlightTest Tests Failed: 0\r?$')
    SuccessSummary='射速曲线、双态870、独头插件从装配发射到真实弹体结算'
    TimeoutSeconds=$TimeoutSeconds
    AsyncBehaviorTimeoutSeconds=60
    SkipCompile=$SkipCompile
}
& (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') @run
