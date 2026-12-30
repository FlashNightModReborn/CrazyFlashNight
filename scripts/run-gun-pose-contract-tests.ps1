[CmdletBinding()]
param([ValidateRange(1,3600)][int]$TimeoutSeconds=600,[switch]$SkipCompile)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'flash-toolchain/host-binding.ps1')
$prepareMutex=Enter-Cf7RunnerPreparation (Split-Path -Parent $PSScriptRoot)
try {
$projectDir=Split-Path -Parent $PSScriptRoot
& python -X utf8 -B (Join-Path $projectDir 'tools/cfn-107/prepare-native-host.py')
if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
# Reuse the maintained native host: explicit things0 + equipment RSL placements,
# with the same transactional TestLoader include and fresh-compiler evidence.
$focusedRun=@{
    DomainId='gun-pose-contract'
    CompileTargetRelativePath='scripts/tmp-cfn107-gun-pose-host/Cf6ActorAppearanceNativeHost.xfl'
    CompileSwfRelativePath='Cf6ActorAppearanceNativeHost.swf'
    TemplateRelativePath='scripts/test-runners/gun-pose-contract/TestLoader.as.template'
    SuiteRelativePaths=@('scripts/类定义/org/flashNight/arki/unit/Action/Shoot/tests/GunPoseContractTest.as',
        'scripts/类定义/org/flashNight/neur/Server/WorldAimInputTest.as',
        'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/PersistentGunNativeTest.as')
    SuiteFqns=@('org.flashNight.arki.unit.Action.Shoot.tests.GunPoseContractTest',
        'org.flashNight.neur.Server.WorldAimInputTest','org.flashNight.arki.unit.Action.Shoot.PersistentGunNativeTest')
    AdditionalAsRelativePaths=@(
        'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/GunPoseMath.as',
        'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/GunRigPolicy.as',
        'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/GunPoseTransition.as',
        'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/GunReloadData.as',
        'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/GunReloadDriver.as',
        'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/GunVisualData.as',
        'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/GunAtlasPilot.as',
        'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/ReloadManager.as',
        'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/GunRecoilState.as',
        'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/CowboyLongGunRig.as',
        'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/TacticalAimController.as',
        'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/PlayerGunPoseProfile.as',
        'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/PersistentGunRig.as',
        'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Routing/PersistentGunMan.as',
        'scripts/类定义/org/flashNight/neur/Server/WorldAimWire.as',
        'scripts/类定义/org/flashNight/neur/Server/ServerManager.as')
    ExpectedTracePatterns=@('(?m)^--- GunPoseContractTest: (?<pose>[1-9][0-9]*)/\k<pose> passed, 0 failed ---\r?$',
        '(?m)^\[CFN107-DATA\] ready count=[1-9][0-9]* rack=4,6,6\r?$',
        '(?m)^\[CFN107Pointer\] SUMMARY passed=[1-9][0-9]* failed=0\r?$',
        '(?m)^\[CFN107-NATIVE\] persistent passed=[1-9][0-9]* failed=0 pending=real-fire/reload-governance/visual/FP20-perf\r?$')
    SuccessSummary='Pose/recoil ownership, pointer protocol and native persistent asset placement contracts; gameplay/performance pending'
    AsyncBehaviorTimeoutSeconds=180
    TimeoutSeconds=$TimeoutSeconds
    SkipCompile=$SkipCompile
}
& (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') @focusedRun
} finally {
    $prepareMutex.ReleaseMutex()
    $prepareMutex.Dispose()
}
