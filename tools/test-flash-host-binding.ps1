$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
. (Join-Path $repo 'scripts/flash-toolchain/host-binding.ps1')
$parent = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$fixture = Join-Path $parent ('cf7-binding-' + [Guid]::NewGuid().ToString('N'))
$scripts = Join-Path $fixture 'scripts'
$oldFixture = $env:CF7_BINDING_TEST_ROOT
$count = 0
function Confirm([bool]$condition,[string]$message) {
    if (-not $condition) { throw $message }
    $script:count++
}
function Should-Reject([scriptblock]$action,[string]$reason) {
    $observed = ''
    try { & $action | Out-Null } catch { $observed = $_.Exception.Message }
    Confirm ($observed -match $reason) "Expected $reason, observed $observed"
}
function Run-Child([string]$program) {
    $start = [Diagnostics.ProcessStartInfo]::new()
    $start.FileName = (Get-Command powershell.exe -CommandType Application).Source
    $start.Arguments = '-NoProfile -NonInteractive -EncodedCommand ' + [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($program))
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $child = [Diagnostics.Process]::Start($start)
    try {
        if (-not $child.WaitForExit(15000)) { throw 'Fixture child did not return' }
        return $child.ExitCode
    } finally { $child.Dispose() }
}
try {
    [void][IO.Directory]::CreateDirectory((Join-Path $scripts 'flash-toolchain'))
    [void][IO.Directory]::CreateDirectory((Join-Path $fixture 'automation'))
    $env:CF7_BINDING_TEST_ROOT = $fixture
    foreach ($rel in @('scripts/flash-toolchain/host-binding.ps1','scripts/run-cf6-fixed-projectile-tests.ps1','automation/publish.ps1')) {
        [IO.File]::Copy((Join-Path $repo $rel),(Join-Path $fixture $rel))
    }
    $lock = Enter-Cf7RunnerPreparation $fixture
    try {
        $nested = Enter-Cf7RunnerPreparation $fixture
        $nested.ReleaseMutex()
        $nested.Dispose()
        $busy = Run-Child @'
$ErrorActionPreference = 'Stop'
function python { [IO.File]::WriteAllText((Join-Path $env:CF7_BINDING_TEST_ROOT 'unexpected-generator'),'ran'); throw 'generator ran' }
try { & (Join-Path $env:CF7_BINDING_TEST_ROOT 'scripts/run-cf6-fixed-projectile-tests.ps1') -SkipCompile; exit 8 }
catch { if ($_.Exception.Message -like 'HOST_BUSY:*') { exit 0 }; exit 9 }
'@
        Confirm ($busy -eq 0 -and -not [IO.File]::Exists((Join-Path $fixture 'unexpected-generator'))) 'Losing wrapper reached preparation'
    } finally { $lock.ReleaseMutex(); $lock.Dispose() }
    $gate = Join-Path $scripts 'compile_state_uncertain.marker'
    [IO.File]::WriteAllText($gate,'prior writer')
    Should-Reject { Enter-Cf7RunnerPreparation $fixture } 'PREPARATION_BLOCKED'
    Should-Reject { Assert-Cf7SetupIdle @($fixture) } 'UNRESOLVED_BINDING'
    Confirm ([IO.File]::ReadAllText($gate) -ceq 'prior writer') 'Setup or prepare removed prior evidence'
    [IO.File]::Delete($gate)
    $script:hostOpen = $true
    function Get-Process { if ($script:hostOpen) { [pscustomobject]@{Id=1} } }
    $testTask = [pscustomobject]@{TaskName='CompileTriggerTask';State='Running';Principal=@{UserId=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value}}
    function Get-ScheduledTask { $testTask }
    Should-Reject { Assert-Cf7SetupIdle @($fixture) } 'HOST_BUSY'
    $script:hostOpen = $false
    Should-Reject { Assert-Cf7SetupIdle @($fixture) } 'HOST_BUSY'
    $testTask.State = 'Ready'
    Assert-Cf7SetupIdle @($fixture)
    $testTask.Principal.UserId = 'S-1-0-0'
    Should-Reject { Assert-Cf7SetupIdle @($fixture) } 'FOREIGN_TASK_OWNER'
    $recorder = @'
function powershell.exe {
    $index=[Array]::IndexOf($args,'-Target')
    if ($index -lt 0 -or -not ($args -contains '-File')) { throw 'Expected explicit verified entry' }
    $target=$args[$index+1]
    [IO.File]::AppendAllText((Join-Path $env:CF7_BINDING_TEST_ROOT 'calls'),$target+" ")
    $global:LASTEXITCODE=if($target -eq $fixtureFailure){37}else{0}
}
& (Join-Path $env:CF7_BINDING_TEST_ROOT 'automation/publish.ps1') -Docs all
exit $LASTEXITCODE
'@
    $calls = Join-Path $fixture 'calls'
    Confirm ((Run-Child $recorder) -eq 0 -and [IO.File]::ReadAllText($calls) -ceq 'publish main ') 'Incorrect public all plan'
    [IO.File]::Delete($calls)
    Confirm ((Run-Child ("`$fixtureFailure='publish'`n" + $recorder)) -eq 37 -and [IO.File]::ReadAllText($calls) -ceq 'publish ') 'Published main after first failure'
    $ancestry = @'
. (Join-Path $env:CF7_BINDING_TEST_ROOT 'scripts/flash-toolchain/host-binding.ps1')
if (-not (Test-Cf7CompileParent ([int]$env:CF7_BINDING_TEST_PARENT)) -or (Test-Cf7CompileParent $PID)) { exit 15 }
exit 0
'@
    $oldParent=$env:CF7_BINDING_TEST_PARENT
    try {
        $env:CF7_BINDING_TEST_PARENT=[string]$PID
        Confirm ((Run-Child $ancestry) -eq 0) 'Lease check did not distinguish live ancestry from a forged PID'
    } finally { $env:CF7_BINDING_TEST_PARENT=$oldParent }

    foreach ($rel in @('scripts/test-runners/run-focused-testloader.ps1','scripts/test-runners/testloader-scratch-transaction.ps1',
        'scripts/test-runners/testplayer-control.ps1')) {
        $dest=Join-Path $fixture $rel
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($dest))
        [IO.File]::Copy((Join-Path $repo $rel),$dest)
    }
    $bom=[Text.UTF8Encoding]::new($true)
    [IO.File]::WriteAllText((Join-Path $scripts 'Suite.as'),'class fixture.Suite { public static function runAllTests() {} }',$bom)
    [IO.File]::WriteAllText((Join-Path $scripts 'runner.template'),"trace('__FOCUSED_RUN_ID__');`nfixture.Suite.runAllTests();`ntrace('__FOCUSED_RUN_ID__');",$bom)
    [IO.File]::WriteAllText((Join-Path $scripts 'fixture.xfl'),'PROXY-CS5')
    [IO.File]::WriteAllText((Join-Path $scripts 'TestLoader.as'),'previous scratch',$bom)
    $focus=@'
$ErrorActionPreference='Stop'
function powershell {
    $index=[Array]::IndexOf($args,'-FocusedRunId')
    if ($index -lt 0) { throw 'Missing focused request identity' }
    $scripts=Join-Path $env:CF7_BINDING_TEST_ROOT 'scripts'
    if($mode -eq 'foreign'){[IO.File]::WriteAllText((Join-Path $scripts 'compile_state_uncertain.marker'),'foreign owner')}
    if($mode -eq 'after-dispatch'){
        $dir=Join-Path $env:CF7_BINDING_TEST_ROOT ('tmp/focused-testloader-recovery/'+$args[$index+1])
        [void][IO.Directory]::CreateDirectory($dir)
        [IO.File]::WriteAllText((Join-Path $dir 'compile-dispatch.json'),'{}')
    }
    $global:LASTEXITCODE=if($mode -in @('rejected','after-dispatch')){1}else{0}
}
function node { $global:LASTEXITCODE=3 }
$argsToRunner=@{DomainId='fixture';TemplateRelativePath='scripts/runner.template';SuiteRelativePaths=@('scripts/Suite.as');SuiteFqns=@('fixture.Suite');ExpectedTracePatterns=@('ok');SuccessSummary='fixture';CompileTargetRelativePath='scripts/fixture.xfl';CompileSwfRelativePath='fixture.swf'}
try { & (Join-Path $env:CF7_BINDING_TEST_ROOT 'scripts/test-runners/run-focused-testloader.ps1') @argsToRunner; exit 18 }
catch { if($_.Exception.Message -notmatch 'function-size gate|TestLoader exited 1'){ Write-Error $_; exit 19 } }
exit 0
'@
    foreach ($mode in @('size','after-dispatch','rejected','foreign')) {
        $code=Run-Child ("`$mode='$mode'`n"+$focus)
        Confirm ($code -eq 0) "Did not reach controlled focused failure: $mode"
        Confirm ([IO.File]::Exists($gate) -eq ($mode -ne 'rejected') -and [IO.File]::ReadAllText((Join-Path $scripts 'TestLoader.as')) -ceq 'previous scratch') "Focused cleanup $mode"
        if($mode -eq 'foreign'){Confirm ([IO.File]::ReadAllText($gate) -ceq 'foreign owner') 'Adopted unrelated unknown marker'}
        if([IO.File]::Exists($gate)){[IO.File]::Delete($gate)}
    }
    & {
        $editor=[pscustomobject]@{Id=321;StartTime=[datetime]'2026-10-12T10:00:00Z';SessionId=[Diagnostics.Process]::GetCurrentProcess().SessionId;Path='C:\Flash.exe'}
        $epoch=Open-Cf7EditorEpoch $scripts $editor 'C:\Flash.exe'
        $probeTestState=@{calls=0;shortLivedPeer=0;documents=0;probe=$null}
        $probePath=Join-Path $scripts 'testplayer_control.cfg'
        $replyPath=Join-Path $scripts 'testplayer_control.receipt'
        function Get-Process {
            [CmdletBinding()]param([string]$Name)
            $editor
            if($probeTestState.shortLivedPeer -gt 0){$probeTestState.shortLivedPeer--;[pscustomobject]@{Id=322}}
        }
        function Get-ScheduledTask { [CmdletBinding()]param([string]$TaskName,[string]$TaskPath);[pscustomobject]@{State='Ready'} }
        function Start-ScheduledTask {
            [CmdletBinding()]param([string]$TaskName,[string]$TaskPath)
            $probeTestState.calls++
            $request=[IO.File]::ReadAllText($probePath).Split("`n")
            if($TaskName -cne 'CompileTriggerTask' -or $request[0] -cne 'probe_compile_host' -or $request[2] -cne $epoch -or
                [IO.File]::Exists((Join-Path $scripts 'compile_target.cfg'))){throw 'Unexpected business dispatch instead of a read-only probe'}
            if($probeTestState.calls -eq 1){$probeTestState.probe=$request[1];$probeTestState.shortLivedPeer=1;return}
            if($probeTestState.calls -eq 2 -and $request[1] -cne $probeTestState.probe){throw 'Probe retry changed nonce'}
            [IO.File]::WriteAllText($replyPath,($request[1]+"`nprobe=ready`nhost="+$epoch+"`ndocuments="+$probeTestState.documents))
        }
        [IO.File]::WriteAllText($replyPath,(('0'*32)+"`nprobe=ready`nhost=$epoch`ndocuments=0"))
        Confirm-Cf7EditorReady $scripts $epoch -RequireEmpty
        Confirm ($probeTestState.calls -eq 2 -and ![IO.File]::Exists($probePath)) 'A stale receipt, short-lived delivery process or dropped first probe broke readiness'
        $probeTestState.documents=1
        Should-Reject {Confirm-Cf7EditorReady $scripts $epoch -RequireEmpty} 'already contains a document'
        Confirm (![IO.File]::Exists($probePath) -and ![IO.File]::Exists($gate)) 'A rejected cold probe left a business instruction'
        [IO.File]::WriteAllText($probePath,'another request')
        try {Confirm-Cf7EditorReady $scripts $epoch;throw 'Readiness replaced a pending request'} catch [IO.IOException] {}
        Confirm ([IO.File]::ReadAllText($probePath) -ceq 'another request' -and $probeTestState.calls -eq 3) 'Foreign probe contents or task submissions changed'
    }
    Write-Host "Flash host binding: $count passed"
} finally {
    $env:CF7_BINDING_TEST_ROOT = $oldFixture
    if ([IO.Path]::GetDirectoryName($fixture) -ieq $parent.TrimEnd('\') -and
        [IO.Path]::GetFileName($fixture) -match '^cf7-binding-[0-9a-f]{32}$' -and [IO.Directory]::Exists($fixture)) {
        Remove-Item -LiteralPath $fixture -Recurse -Force
    }
}
