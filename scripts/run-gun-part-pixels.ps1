[CmdletBinding()]
param(
    [ValidateRange(1,3600)][int]$TimeoutSeconds=600,
    [switch]$SkipCompile
)
$ErrorActionPreference='Stop'
$ProjectDir=Split-Path -Parent $PSScriptRoot
$scripts=Join-Path $ProjectDir 'scripts'
. (Join-Path $scripts 'flash-toolchain/host-binding.ps1')
$mutex=Enter-Cf7RunnerPreparation $ProjectDir
try {
    & python -X utf8 -B (Join-Path $ProjectDir 'tools/cfn-107/prepare-native-host.py') --gun-batch32
    if($LASTEXITCODE -ne 0){throw "Native host preparation failed: $LASTEXITCODE"}
    $shoot='scripts/类定义/org/flashNight/arki/unit/Action/Shoot'
    $hostManifest=Join-Path $scripts 'tmp-cfn107-gun-pose-host/source-manifest.json'
    $batch=(Get-Content -LiteralPath $hostManifest -Raw -Encoding UTF8 | ConvertFrom-Json).gunBatch32
    if($batch.guns -ne 32 -or $batch.cuts -lt 64 -or $batch.drops -ne 6){throw 'Missing native batch fixture'}
    $run=@{
        DomainId='gun-part-pixels'
        CompileTargetRelativePath='scripts/tmp-cfn107-gun-pose-host/Cf6ActorAppearanceNativeHost.xfl'
        CompileSwfRelativePath='Cf6ActorAppearanceNativeHost.swf'
        TemplateRelativePath='scripts/tmp-cfn107-gun-pose-host/GunPartPixels.as.template'
        SuiteRelativePaths=@("$shoot/tests/GunPartPixelNativeTest.as","$shoot/tests/GunPoseContractTest.as","$shoot/PersistentGunNativeTest.as","scripts/类定义/org/flashNight/neur/Server/WorldAimInputTest.as")
        SuiteFqns=@('org.flashNight.arki.unit.Action.Shoot.tests.GunPartPixelNativeTest','org.flashNight.arki.unit.Action.Shoot.tests.GunPoseContractTest','org.flashNight.arki.unit.Action.Shoot.PersistentGunNativeTest','org.flashNight.neur.Server.WorldAimInputTest')
        AdditionalAsRelativePaths=@("$shoot/GunPartRig.as","$shoot/GunAtlasPilot.as","$shoot/GunAtlasWaveA.as","$shoot/GunAtlasWaveB.as","$shoot/GunAtlasWaveC.as","$shoot/GunAtlasWaveD.as","$shoot/GunAtlasMods.as","$shoot/PersistentGunRig.as","$shoot/GunMechanismPose.as","$shoot/GunReloadDriver.as","$shoot/GunMagazineDrop.as","scripts/类定义/org/flashNight/arki/corpse/DeathEffectRenderer.as")
        ExpectedTracePatterns=@('(?m)^\[GunPartPixels\] SUMMARY guns=6 cuts=14 passed=152 failed=0\r?$',
        '(?m)^\[GunMagazinePixels\] SUMMARY settled=7 rejected=1 swaps=1 passed=[1-9][0-9]* failed=0\r?$',
        ('(?m)^\[GunBatchPixels\] SUMMARY guns=32 cuts='+$batch.cuts+' passed=[1-9][0-9]* failed=0\r?$'),
        '(?m)^\[GunBatchDrops\] SUMMARY settled=6 rejected=0 swaps=0 passed=[1-9][0-9]* failed=0\r?$',
        '(?m)^--- GunPoseContractTest: (?<pose>[1-9][0-9]*)/\k<pose> passed, 0 failed ---\r?$',
        '(?m)^\[CFN107Pointer\] SUMMARY passed=[1-9][0-9]* failed=0\r?$',
        '(?m)^\[CFN107-NATIVE\] persistent passed=[1-9][0-9]* failed=0 pending=real-fire/reload-governance/visual/FP20-perf\r?$')
        SuccessSummary='Pilot plus 32 skins: composite source, open apertures, bitmap fills, two live timelines, cartridge, independent magazines, mirrored landing and world retirement. No gameplay or performance claim.'
        AsyncBehaviorTimeoutSeconds=120
        TimeoutSeconds=$TimeoutSeconds
        SkipCompile=$SkipCompile
    }
    & (Join-Path $scripts 'test-runners/run-focused-testloader.ps1') @run
} finally {
    $mutex.ReleaseMutex()
    $mutex.Dispose()
}
