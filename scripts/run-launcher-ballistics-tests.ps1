[CmdletBinding()]
param([int]$TimeoutSeconds=900,[int]$AsyncBehaviorTimeoutSeconds=3000,[switch]$SkipCompile,[switch]$RocketTiers)
$ErrorActionPreference='Stop'
chcp.com 65001 | Out-Null
$run=@{
    DomainId='launcher-ballistics'
    TemplateRelativePath='scripts/test-runners/launcher-ballistics/TestLoader.as.template'
    SuiteRelativePaths=@('scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Lifecycle/LauncherBallisticsTest.as')
    SuiteFqns=@('org.flashNight.arki.bullet.BulletComponent.Lifecycle.LauncherBallisticsTest')
    AdditionalAsRelativePaths=@(
        'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/WeaponFireCore.as',
        'scripts/类定义/org/flashNight/arki/bullet/Factory/BulletFactory.as',
        'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Type/BulletTypesetter.as',
        'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Movement/FreeFallLinearMovement.as',
        'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Movement/LinearBulletMovement.as',
        'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Movement/MovementSystem.as',
        'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Lifecycle/UnitBulletLifecycle.as',
        'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Queue/BulletQueueProcessor.as',
        'scripts/逻辑/战斗系统/战斗系统_fs_lsy_aka_重写子弹生成逻辑.as'
    )
    ExpectedTracePatterns=@(
        '(?m)^LauncherBallisticsTest Tests Passed: [1-9][0-9]*\r?$',
        '(?m)^LauncherBallisticsTest Tests Failed: 0\r?$'
    )
    SuccessSummary='Production launcher projectile assets, free-fall depth and discrete contact tests'
    TimeoutSeconds=$TimeoutSeconds
    AsyncBehaviorTimeoutSeconds=$AsyncBehaviorTimeoutSeconds
    SkipCompile=$SkipCompile
}
if ($RocketTiers) {
    $run.DomainId='launcher-rocket-tiers'
    $run.TemplateRelativePath='scripts/test-runners/launcher-ballistics/RocketTiers.as.template'
    $run.SuccessSummary='Single-shot rocket durability and paired interception controls'
}
& (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') @run
if ($LASTEXITCODE -ne 0 -or $SkipCompile) { exit $LASTEXITCODE }
$check = if ($RocketTiers) { 'check-rocket-tiers.js' } else { 'check-results.js' }
& node (Join-Path $PSScriptRoot "test-runners/launcher-ballistics/$check")
exit $LASTEXITCODE
