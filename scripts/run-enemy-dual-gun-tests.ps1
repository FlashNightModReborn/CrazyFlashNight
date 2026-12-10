[CmdletBinding()]
param([ValidateRange(1,3600)][int]$TimeoutSeconds=360,[switch]$SkipCompile)
$ErrorActionPreference='Stop'
$focusedRun=@{
    DomainId='enemy-dual-gun'
    TemplateRelativePath='scripts/test-runners/enemy-dual-gun/TestLoader.as.template'
    SuiteRelativePaths=@('scripts/类定义/org/flashNight/arki/unit/Action/Shoot/EnemyDualGunServiceTest.as')
    SuiteFqns=@('org.flashNight.arki.unit.Action.Shoot.EnemyDualGunServiceTest')
    AdditionalAsRelativePaths=@(
        'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/EnemyDualGunService.as',
        'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Deinitializer/StaticDeinitializer.as',
        'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/EquipmentUtil/M249BeltAnimation.as',
        'scripts/逻辑/单位函数/单位函数_lsy_主角射击函数.as',
        'scripts/逻辑/单位函数/单位函数_lsy_敌人特殊函数.as',
        'scripts/逻辑/单位函数/单位函数_fs_装备生命周期配置.as',
        'scripts/逻辑/装备函数/M249.as',
        'scripts/逻辑/装备函数/M134.as',
        'scripts/逻辑/装备函数/P90.as',
        'scripts/逻辑/装备函数/Six12_Matryoshka.as',
        'scripts/逻辑/装备函数/XM214-CageFrame.as'
    )
    ExpectedTracePatterns=@(
        '(?m)^--- EnemyDualGunServiceTest: (?<checks>[1-9][0-9]*)/\k<checks> passed, 0 failed ---\r?$',
        '(?m)^\[enemy-dual-gun\] pause-reload PASS ',
        '(?m)^\[enemy-dual-gun\] wall-cross PASS ',
        '(?m)^\[enemy-dual-gun\] range-exit PASS ',
        '(?m)^\[enemy-dual-gun\] stride PASS '
    )
    SuccessSummary='Enemy dual gun loadout, independent live shot commits, reload, retirement, belt subscriptions and real SWF timeline regressions'
    TimeoutSeconds=$TimeoutSeconds
    AsyncBehaviorTimeoutSeconds=60
    SkipCompile=$SkipCompile
}
& (Join-Path $PSScriptRoot 'test-runners\run-focused-testloader.ps1') @focusedRun
