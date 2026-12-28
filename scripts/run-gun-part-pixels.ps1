[CmdletBinding()]
param(
    [ValidateRange(1,3600)][int]$TimeoutSeconds=600,
    [switch]$SkipCompile,
    [switch]$Series,
    [switch]$Extended
)
$ErrorActionPreference='Stop'
$ProjectDir=Split-Path -Parent $PSScriptRoot
$scripts=Join-Path $ProjectDir 'scripts'
. (Join-Path $scripts 'flash-toolchain/host-binding.ps1')
$mutex=Enter-Cf7RunnerPreparation $ProjectDir
try {
    $table=Join-Path $ProjectDir 'data/weapon-animations/gun-performance.txt'
    $hash=(Get-FileHash -LiteralPath $table).Hash
    & python -X utf8 -B (Join-Path $ProjectDir 'tools/gun-performance/build-gun-data.py') --check
    if($LASTEXITCODE -ne 0){throw 'Gun performance table is stale or missing'}
    $options=@('--gun-batch32')
    if($Extended){$Series=$true;$options+='--extended'}
    if($Series){$options+='--series'}
    & python -X utf8 -B (Join-Path $ProjectDir 'tools/cfn-107/prepare-native-host.py') @options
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
        SuiteRelativePaths=@("$shoot/tests/GunPartPixelNativeTest.as","$shoot/tests/GunModLayerNativeTest.as","$shoot/tests/GunPoseContractTest.as","$shoot/PersistentGunNativeTest.as","scripts/类定义/org/flashNight/neur/Server/WorldAimInputTest.as")
        SuiteFqns=@('org.flashNight.arki.unit.Action.Shoot.tests.GunPartPixelNativeTest','org.flashNight.arki.unit.Action.Shoot.tests.GunModLayerNativeTest','org.flashNight.arki.unit.Action.Shoot.tests.GunPoseContractTest','org.flashNight.arki.unit.Action.Shoot.PersistentGunNativeTest','org.flashNight.neur.Server.WorldAimInputTest')
        AdditionalAsRelativePaths=@("$shoot/GunPartRig.as","$shoot/GunPoseTransition.as","$shoot/GunRecoilState.as","$shoot/ShootCore.as","$shoot/GunModLayer.as","$shoot/GunModSockets.as","$shoot/GunCasePolicy.as","$shoot/GunReplayProbe.as","$shoot/GunAtlasPilot.as","$shoot/GunVisualData.as","$shoot/GunSeries.as","$shoot/GunSeriesAction.as","$shoot/GunSupplyArt.as","$shoot/GunAtlasMods.as","$shoot/PersistentGunRig.as","$shoot/GunMechanismPose.as","$shoot/GunReloadDriver.as","$shoot/GunMagazineDrop.as","scripts/类定义/org/flashNight/arki/corpse/DeathEffectRenderer.as")
        ExpectedTracePatterns=@('(?m)^\[GunDataHost\] ready=true count=405 elapsedMs=\d+ parseMs=\d+\r?$',
        '(?m)^\[GunPartPixels\] SUMMARY guns=6 cuts=14 passed=152 failed=0\r?$',
        '(?m)^\[GunModLayers\] SUMMARY held=2 stored=2 restored=2 retired=2 passed=[1-9][0-9]* failed=0\r?$',
        '(?m)^\[GunArtLeases\] SUMMARY checks=[1-9][0-9]+ liveDelta=0 byteDelta=0 created=(?<born>[1-9][0-9]+) freed=\k<born> peak=[1-9][0-9]+ failed=0\r?$',
        '(?m)^\[GunMagazinePixels\] SUMMARY settled=7 rejected=1 swaps=1 passed=[1-9][0-9]* failed=0\r?$',
        ('(?m)^\[GunBatchPixels\] SUMMARY guns=32 cuts='+$batch.cuts+' passed=[1-9][0-9]* failed=0\r?$'),
        '(?m)^\[GunBatchDrops\] SUMMARY settled=6 rejected=0 swaps=0 passed=[1-9][0-9]* failed=0\r?$',
        '(?m)^\[GunBorePixels\] SUMMARY calibrated=3 restored=3 failed=0\r?$',
        '(?m)^--- GunPoseContractTest: (?<pose>[1-9][0-9]*)/\k<pose> passed, 0 failed ---\r?$',
        '(?m)^\[CFN107Pointer\] SUMMARY passed=[1-9][0-9]* failed=0\r?$',
        '(?m)^\[CFN107-NATIVE\] persistent passed=[1-9][0-9]* failed=0 pending=real-fire/reload-governance/visual/FP20-perf\r?$')
        SuccessSummary='Pilot plus 32 skins: composite source, open apertures, bitmap fills, two live timelines, cartridge, independent magazines, mirrored landing and world retirement. No gameplay or performance claim.'
        AsyncBehaviorTimeoutSeconds=300
        TimeoutSeconds=$TimeoutSeconds
        SkipCompile=$SkipCompile
    }
    if($Series){
        $stats=$batch.series
        # 19 extra coating sprites supply 42 cuts. The M202 body panel
        # stays on the receiver. Only its real magazine is a moving cut.
        if($Extended){
            $profiles=(Get-Content -LiteralPath (Join-Path $ProjectDir 'tools/gun-performance/series.json') -Encoding UTF8 -Raw | ConvertFrom-Json).profiles
            $coatings=Get-Content -LiteralPath (Join-Path $ProjectDir 'tools/gun-performance/coating-variants.json') -Raw -Encoding UTF8 | ConvertFrom-Json
            foreach($skin in $coatings.PSObject.Properties.Name){
                if($stats.omitted.PSObject.Properties[$skin]){throw ('Missing native coating probe: '+$skin)}
            }
            $parts=@($profiles.'枪-长枪-M202火箭发射器'.paths.PSObject.Properties.Name)
            if($parts.Count -ne 1 -or $parts[0] -ne 'mag' -or $stats.omitted.'枪-长枪-M202火箭发射器'){
                throw 'Missing M202 magazine or moving receiver panel'
            }
        }
        if($Extended -and ($stats.guns -lt 273 -or $stats.cuts -lt 588 -or $stats.packages -lt 21 -or $stats.hidden -lt 59 -or $stats.mechanisms -lt 22)){
            throw 'Insufficient extended static equipment coverage'
        }
        if($stats.guns -lt 104 -or $stats.cuts -lt 219 -or $stats.hidden -lt 28 -or $stats.mechanisms -lt 18){
            throw 'Insufficient static series coverage'
        }
        foreach($row in $stats.omitted.PSObject.Properties){
            if($row.Value -like 'no_*'){Write-Host ("[NOT SAMPLED] {0}: {1}" -f $row.Name,$row.Value)}
        }
        $run.ExpectedTracePatterns+=('(?m)^\[GunSeriesPixels\] SUMMARY guns='+$stats.guns+' cuts='+$stats.cuts+
            ' mechanisms='+$stats.mechanisms+' hidden='+$stats.hidden+' passed=[1-9][0-9]* failed=0\r?$')
        $run.SuccessSummary+=' Additional static placements: '+$stats.guns+' across '+$stats.mechanisms+' mechanisms.'
        Write-Host ('[INFO] GunSeries: '+$stats.guns+' guns, '+$stats.cuts+' cuts, '+$stats.hidden+' hidden columns; omitted IDs in '+$hostManifest)
    }
    & (Join-Path $scripts 'test-runners/run-focused-testloader.ps1') @run
    if((Get-FileHash -LiteralPath $table).Hash -ne $hash){throw 'Gun performance table changed during native run'}
} finally {
    $mutex.ReleaseMutex()
    $mutex.Dispose()
}
