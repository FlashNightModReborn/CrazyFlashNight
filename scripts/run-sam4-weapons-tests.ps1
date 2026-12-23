[CmdletBinding()]
param(
    [ValidateRange(1, 3600)][int]$TimeoutSeconds = 900,
    [switch]$SkipCompile
)
$focusedRun=@{
    DomainId='sam4-weapons'
    TemplateRelativePath='scripts/test-runners/sam4-weapons/TestLoader.as.template'
    SuiteRelativePaths=@(
        'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/EquipmentUtil/Sam4WeaponsTest.as',
        'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/EquipmentUtil/Sam4SbcCannonTest.as',
        'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/EquipmentUtil/Sam4Xl2Test.as',
        'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/EquipmentUtil/Sam4A24Test.as',
        'scripts/类定义/org/flashNight/arki/render/Sam4ProjectileTrailTest.as',
        'scripts/类定义/org/flashNight/arki/render/Sam4DisplayLayerTest.as'
    )
    SuiteFqns=@(
        'org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.Sam4WeaponsTest',
        'org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.Sam4SbcCannonTest',
        'org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.Sam4Xl2Test',
        'org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.Sam4A24Test',
        'org.flashNight.arki.render.Sam4ProjectileTrailTest',
        'org.flashNight.arki.render.Sam4DisplayLayerTest'
    )
    AdditionalAsRelativePaths=@(
        'scripts/逻辑/装备函数/萨姆武器组.as',
        'scripts/逻辑/装备函数/SBC大炮.as',
        'scripts/逻辑/单位函数/单位函数_fs_aka_玩家模板迁移.as',
        'scripts/类定义/org/flashNight/arki/unit/Action/Skill/WeaponSkillInputService.as',
        'scripts/类定义/org/flashNight/arki/unit/Action/Skill/ManualCooldownService.as',
        'scripts/类定义/org/flashNight/neur/ScheduleTimer/CooldownWheel.as',
        'scripts/macros/WHEEL_SIZE_MACRO.as',
        'scripts/macros/WHEEL_MASK_MACRO.as',
        'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/EquipmentUtil/Sam4PierceDetonate.as',
        'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/EquipmentUtil/Sam4Xpml21Controller.as',
        'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/EquipmentUtil/Sam4Xl2Controller.as',
        'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/EquipmentUtil/Sam4SbcCannonController.as',
        'scripts/类定义/org/flashNight/arki/render/Sam4DeathRayVisual.as',
        'scripts/类定义/org/flashNight/arki/render/Sam4ProjectileTrail.as',
        'scripts/类定义/org/flashNight/arki/render/Sam4DisplayLayer.as',
        'scripts/类定义/org/flashNight/arki/render/Sam4SbcFlameVisual.as',
        'scripts/类定义/org/flashNight/arki/audio/Sam4SbcSoundVoice.as',
        'scripts/类定义/org/flashNight/gesh/depth/WorldDepthSpace.as',
        'scripts/类定义/org/flashNight/arki/render/RayVfxManager.as',
        'scripts/类定义/org/flashNight/arki/bullet/Factory/BulletFactory.as',
        'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Lifecycle/BulletLifecycle.as',
        'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Lifecycle/UnitBulletLifecycle.as',
        'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Lifecycle/Sam4SbcProjectile.as',
        'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Queue/BulletQueueProcessor.as',
        'scripts/类定义/org/flashNight/arki/component/Damage/Sam4SbcDamageManager.as'
    )
    ExpectedTracePatterns=@(
        '(?m)^--- Sam4WeaponsTest: [1-9][0-9]*/[1-9][0-9]* passed, 0 failed ---\r?$',
        '(?m)^--- Sam4SbcCannonTest: [1-9][0-9]*/[1-9][0-9]* passed, 0 failed ---\r?$',
        '(?m)^--- Sam4Xl2Test: [1-9][0-9]*/[1-9][0-9]* passed, 0 failed ---\r?$',
        '(?m)^--- Sam4A24Test: [1-9][0-9]*/[1-9][0-9]* passed, 0 failed ---\r?$',
        '(?m)^--- Sam4ProjectileTrailTest: [1-9][0-9]*/[1-9][0-9]* passed, 0 failed ---\r?$',
        '(?m)^--- Sam4DisplayLayerTest: [1-9][0-9]*/[1-9][0-9]* passed, 0 failed ---\r?$'
    )
    SuccessSummary='Serious Sam 4 tribute weapons: pierce-detonate, XPML21 salvo & ammo authority, XL2 heat/death-ray, SBC 3-stage charge'
    TimeoutSeconds=$TimeoutSeconds
    SkipCompile=$SkipCompile
    # A cold TestLoader builds the full class graph. Own the editor we start so
    # the player and editor are released after this run's trace is collected.
    OwnedReadOnlyHost = !$SkipCompile -and @(Get-Process -Name Flash -ErrorAction SilentlyContinue).Count -eq 0
}
& (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') @focusedRun
