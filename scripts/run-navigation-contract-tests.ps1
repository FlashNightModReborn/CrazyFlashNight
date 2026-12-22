[CmdletBinding()]
param([ValidateRange(1,3600)][int]$TimeoutSeconds=900,[switch]$SkipCompile)
$ErrorActionPreference='Stop'
$projectDir=Split-Path -Parent $PSScriptRoot
& node (Join-Path $projectDir 'tools/navigation-contract/prepare-native.js') $projectDir
if ($LASTEXITCODE -ne 0) { throw 'Canonical movement fixture generation failed.' }
$run=@{
    DomainId='navigation-contract'
    TemplateRelativePath='tmp/navigation-contract/TestLoader.as.template'
    SuiteRelativePaths=@(
        'scripts/类定义/org/flashNight/neur/Navigation/SceneNavigationTest.as'
        'scripts/类定义/org/flashNight/arki/spatial/move/GroundNavigationTest.as'
    )
    SuiteFqns=@(
        'org.flashNight.neur.Navigation.SceneNavigationTest'
        'org.flashNight.arki.spatial.move.GroundNavigationTest'
    )
    AdditionalAsRelativePaths=@(
        'scripts/类定义/org/flashNight/neur/Navigation/AStarGrid.as'
        'scripts/类定义/org/flashNight/neur/Navigation/SceneNavigation.as'
        'scripts/类定义/org/flashNight/neur/Navigation/NavigationFrameBench.as'
        'scripts/类定义/org/flashNight/arki/spatial/move/GroundPathFollower.as'
        'scripts/类定义/org/flashNight/arki/spatial/move/Mover.as'
        'scripts/类定义/org/flashNight/arki/merc/MercSpawner.as'
        'scripts/类定义/org/flashNight/arki/unit/UnitAI/behavior/MecenaryBehavior.as'
        'scripts/类定义/org/flashNight/arki/unit/UnitAI/BaseUnitAI.as'
        'scripts/类定义/org/flashNight/arki/unit/UnitAI/core/UnitAIData.as'
        'scripts/类定义/org/flashNight/arki/unit/UnitAI/core/AIEnvironment.as'
        'scripts/类定义/org/flashNight/arki/collision/CollisionLayerRenderer.as'
        'scripts/逻辑/单位函数/单位函数_fs_aka_玩家模板迁移.as'
        'scripts/通信/通信_fs_帧计时器.as'
        'scripts/逻辑/单位函数/单位函数_lsy_敌人模板迁移.as'
    )
    ExpectedTracePatterns=@(
        '(?m)^SceneNavigationTest Tests Passed: [1-9][0-9]*\r?$'
        '(?m)^SceneNavigationTest Tests Failed: 0\r?$'
        '(?m)^GroundNavigationTest Tests Passed: [1-9][0-9]*\r?$'
        '(?m)^GroundNavigationTest Tests Failed: 0\r?$'
        '(?m)^NAV516_REBIND_RESULT Passed: 2 Failed: 0\r?$'
        '(?m)^NavigationFrameBench Cases: 10\r?$'
        '(?m)^NavigationFrameBench Failed: 0\r?$'
    )
    AsyncBehaviorTimeoutSeconds=180
    SuccessSummary='Native point-collision, path execution, bounded search and MovieClip identity contracts; gameplay frame timings require a separate run'
    TimeoutSeconds=$TimeoutSeconds
    SkipCompile=$SkipCompile
}
& (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') @run
