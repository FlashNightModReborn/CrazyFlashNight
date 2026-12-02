$ErrorActionPreference='Stop'
$repo=Split-Path -Parent $PSScriptRoot
$tmp=[IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$project=Join-Path $tmp ('cf7-assets-' + [Guid]::NewGuid().ToString('N'))
$beforeLocal=$env:LOCALAPPDATA
$cases=0
function Verify([bool]$ok,[string]$why) { if (-not $ok) { throw $why }; $script:cases++ }
try {
    $env:LOCALAPPDATA=Join-Path $project 'profile'
    $scripts=Join-Path $project 'scripts'
    foreach($rel in @('scripts/flash-toolchain/compile-target.ps1','scripts/flash-toolchain/native-check.ps1','scripts/flash-toolchain/native-checks.tsv',
           'scripts/flash-toolchain/host-binding.ps1','scripts/flash-toolchain/cf7_compile_loader.jsfl','scripts/compile_action.jsfl',
           'tools/weapon-animation/native_check.jsfl','tools/ak47-fire-kylin-assets/native_check.jsfl','tools/tonghe-gold-assets/publish.ps1')) {
        $to=Join-Path $project $rel
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($to)); [IO.File]::Copy((Join-Path $repo $rel),$to)
    }
    . (Join-Path $scripts 'flash-toolchain/compile-target.ps1')
    . (Join-Path $scripts 'flash-toolchain/native-check.ps1')
    $manifest=Import-Csv -LiteralPath (Join-Path $scripts 'flash-toolchain/native-checks.tsv') -Delimiter "`t" -Encoding UTF8
    foreach($row in $manifest) {
        $entry=Join-Path $project $row.xfl
        $folder=[IO.Path]::GetDirectoryName($entry)
        [void][IO.Directory]::CreateDirectory($folder)
        [IO.File]::WriteAllText($entry,'PROXY-CS5')
        [IO.File]::WriteAllText((Join-Path $folder 'DOMDocument.xml'),'<DOMDocument xmlns="http://ns.adobe.com/xfl/2008/"/>')
        $run=[Guid]::NewGuid().ToString('N')
        $runPath=Join-Path $project ($row.runPrefix+$run)
        [void][IO.Directory]::CreateDirectory($runPath)
        [IO.File]::WriteAllText((Join-Path $runPath 'native-input.txt'),'test')
        $plan=Resolve-Cf7CompileTarget $row.xfl $project $row.swf -PublishOnly
        $op=Get-Cf7NativeCheckPlan $row.name $run $project $plan
        Verify ($op.RunId -ceq $run) 'Native check identity'
        [IO.File]::WriteAllText($op.Report,'stale')
        $reason='';try { Get-Cf7NativeCheckPlan $row.name $run $project $plan | Out-Null } catch { $reason=$_.Exception.Message }
        Verify ($reason -match 'FRESH_RUN') 'Stale native report accepted'
        [IO.File]::Delete($op.Report)
        [IO.File]::AppendAllText($op.Script,'// changed by fixture')
        $reason='';try { Get-Cf7NativeCheckPlan $row.name $run $project $plan | Out-Null } catch { $reason=$_.Exception.Message }
        Verify ($reason -match 'SOURCE_CHANGED') 'Modified native operation accepted'
    }
    # Fake GDI and Scheduler only. All source, receipt, and file leases stay real.
    Add-Type -TypeDefinition @'
using System;
public static class Cf7AuthoringFonts {
    public static int Adds, Removes;
    public static int AddFontResourceEx(string p,uint f,IntPtr r) { Adds++; return 1; }
    public static bool RemoveFontResourceEx(string p,uint f,IntPtr r) { Removes++; return true; }
    public static void Notify() {}
}
'@
    $cmd=Join-Path $env:LOCALAPPDATA 'Adobe/Flash CS6/zh_CN/Configuration/Commands'
    [void][IO.Directory]::CreateDirectory($cmd)
    $fixtureFlash=Join-Path $project 'Flash.exe'
    $loader=Join-Path $cmd 'cf7_compile_loader.jsfl'
    $binding=Join-Path $cmd 'flash_project_path.cfg'
    [IO.File]::WriteAllText($fixtureFlash,'unexecutable')
    [IO.File]::Copy((Join-Path $scripts 'flash-toolchain/cf7_compile_loader.jsfl'),$loader)
    [IO.File]::WriteAllText($binding,'file:///X|/wrong')
    $private='Local\CF7_AssetFixture_'+[Guid]::NewGuid().ToString('N')
    $helper=Join-Path $scripts 'flash-toolchain/host-binding.ps1'
    [IO.File]::WriteAllText($helper,[IO.File]::ReadAllText($helper).Replace('Local\CF7_FlashCompile_MachineGlobal',$private+'_local').Replace('Global\CF7_FlashCompile_ScheduledTasks',$private+'_global'))
    function Get-Process { }
    function Get-ScheduledTask {
        param($TaskName,$TaskPath,$ErrorAction)
        $argsText=if($TaskName -eq 'CompileTriggerTask'){'"'+$loader+'"'}else{''}
        [pscustomobject]@{State='Ready';Principal=@{UserId=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value};Actions=@([pscustomobject]@{Execute=$fixtureFlash;Arguments=$argsText})}
    }
    $fontDir=Join-Path $project 'tools/tonghe-gold-assets/compile-fonts'
    [void][IO.Directory]::CreateDirectory($fontDir)
    foreach($font in @('29_STXingkai.ttf','126_STFangsong.ttf','1154_STLiti.ttf')) { [IO.File]::WriteAllText((Join-Path $fontDir $font),'test font bytes') }
    $wrapper=Join-Path $project 'tools/tonghe-gold-assets/publish.ps1'
    $gate=Join-Path $scripts 'compile_state_uncertain.marker'
    $done=Join-Path $scripts 'publish_done.marker'
    $lease=Join-Path $project 'tmp/tonghe-gold/font-lease.json'
    $receipt=Join-Path $project 'tmp/tonghe-gold/font-session-receipt.json'
    $fakeChild=@'
param($Target,[switch]$PublishOnly,$VerifySwf,[switch]$QuitFlashAfterPublish,$TimeoutSeconds)
Assert-Cf7FontAdmission (Split-Path -Parent $PSScriptRoot)
if ($env:CF7_FONT_TEST_MODE -eq 'ok') { exit 0 }
$id='a'*32
[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'compile_state_uncertain.marker'),"fixture | token=$id | timeout")
if ($env:CF7_FONT_TEST_MODE -eq 'stale') { $id='b'*32 }
[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'publish_done.marker'),"ok`n$id")
exit 23
'@
    [IO.File]::WriteAllText((Join-Path $scripts 'compile_test.ps1'),$fakeChild)
    $reason='';try { & $wrapper -LateWaitSeconds 1 } catch { $reason=$_.Exception.Message }
    Verify ($reason -match 'BINDING_CONFLICT' -and [Cf7AuthoringFonts]::Adds -eq 0) 'Added fonts with wrong binding'
    [IO.File]::WriteAllText($binding,'file:///'+$project.Replace(':','|').Replace('\','/'))
    foreach($mode in @('ok','late','stale')) {
        $env:CF7_FONT_TEST_MODE=$mode
        [Cf7AuthoringFonts]::Adds=0;[Cf7AuthoringFonts]::Removes=0
        $failure='';try { & $wrapper -LateWaitSeconds 1 } catch { $failure=$_.Exception.Message }
        Verify (($failure.Length -eq 0) -eq ($mode -eq 'ok')) "Incorrect original result: $mode / $failure"
        Verify ([Cf7AuthoringFonts]::Adds -eq 3 -and [Cf7AuthoringFonts]::Removes -eq $(if($mode -eq 'stale'){0}else{3})) "Font lifetime $mode"
        Verify ([IO.File]::Exists($lease) -eq ($mode -eq 'stale')) "Font lease finality $mode"
        $saved=[IO.File]::ReadAllText($receipt) | ConvertFrom-Json
        Verify ($saved.compileExit -eq $(if($mode -eq 'ok'){0}else{23})) "Lost original exit $mode"
        if ([IO.File]::Exists($gate)) { [IO.File]::Delete($gate) }
        if ([IO.File]::Exists($done)) { [IO.File]::Delete($done) }
    }
    Write-Host "Flash asset authoring: $cases passed"
} finally {
    $env:LOCALAPPDATA=$beforeLocal
    Remove-Item Env:CF7_FONT_TEST_MODE -ErrorAction SilentlyContinue
    if ([IO.Path]::GetDirectoryName($project) -ieq $tmp.TrimEnd('\') -and [IO.Path]::GetFileName($project) -match '^cf7-assets-[0-9a-f]{32}$' -and
        [IO.Directory]::Exists($project)) { Remove-Item -LiteralPath $project -Recurse -Force }
}
