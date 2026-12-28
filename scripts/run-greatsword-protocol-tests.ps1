[CmdletBinding()]
param([ValidateRange(1,3600)][int]$TimeoutSeconds=240,[switch]$SkipCompile)
$focusedRun=@{
    DomainId='greatsword-protocol'
    TemplateRelativePath='scripts/test-runners/greatsword-protocol/TestLoader.as.template'
    SuiteRelativePaths=@('scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/EquipmentUtil/GreatswordProtocolTest.as')
    SuiteFqns=@('org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GreatswordProtocolTest')
    AdditionalAsRelativePaths=@('scripts/逻辑/装备函数/大剑.as','scripts/逻辑/装备函数/装备光源.as','scripts/逻辑/单位函数/单位函数_fs_装备生命周期配置.as','scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/EquipmentUtil/GreatswordProtocolController.as','scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/EquipmentUtil/EquipmentEmissiveController.as','scripts/类定义/org/flashNight/arki/unit/Action/Melee/BladeShootCore.as','scripts/类定义/org/flashNight/arki/unit/Action/Skill/SkillAttributeCore.as','scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Queue/BulletHitEffectRegistry.as','scripts/类定义/org/flashNight/gesh/tooltip/TooltipInputProjection.as')
    ExpectedTracePatterns=@('(?m)^GreatswordProtocolTest Tests Passed: 70\r?$','(?m)^GreatswordProtocolTest Tests Failed: 0\r?$')
    SuccessSummary='Actual 大剑 XML (incl. 黑爪 and 圣骸), published 黑爪 and 圣骸 art, 316 cert, persistence, Q-hold, run lifecycle, Scheme A buffs, visual runes and Tooltip projection'
    TimeoutSeconds=$TimeoutSeconds
    SkipCompile=$SkipCompile
}
& (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') @focusedRun
