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
$env:CF7_FLASH_LOCK_WAIT_SECONDS = '0'
function python { [IO.File]::WriteAllText((Join-Path $env:CF7_BINDING_TEST_ROOT 'unexpected-generator'),'ran'); throw 'generator ran' }
try { & (Join-Path $env:CF7_BINDING_TEST_ROOT 'scripts/run-cf6-fixed-projectile-tests.ps1') -SkipCompile; exit 8 }
catch { if ($_.Exception.Message -like 'HOST_BUSY:*') { exit 0 }; exit 9 }
'@
        Confirm ($busy -eq 0 -and -not [IO.File]::Exists((Join-Path $fixture 'unexpected-generator'))) 'Losing wrapper reached preparation'
    } finally { $lock.ReleaseMutex(); $lock.Dispose() }

    # Bounded queue test: child 2 waits cleanly for child 1 to release the mutex instead of fail-fast crashing.
    $queueMutexName = 'Local\CF7_QueueFixture_' + [Guid]::NewGuid().ToString('N')
    $queueReady = Join-Path $fixture 'queue-holder-ready'
    $queueDone = Join-Path $fixture 'queue-waiter-done'
    $holderScript = @"
`$ErrorActionPreference = 'Stop'
. '$($scripts)\flash-toolchain\host-binding.ps1'
`$m = Enter-Cf7HostMutex '$queueMutexName' '$fixture' -WaitSeconds 0
try {
    [IO.File]::WriteAllText('$queueReady', 'held')
    Start-Sleep -Milliseconds 1200
} finally { `$m.ReleaseMutex(); `$m.Dispose() }
"@
    $holderStart = [Diagnostics.ProcessStartInfo]::new()
    $holderStart.FileName = (Get-Command powershell.exe -CommandType Application).Source
    $holderStart.Arguments = '-NoProfile -NonInteractive -EncodedCommand ' + [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($holderScript))
    $holderStart.UseShellExecute = $false
    $holderStart.CreateNoWindow = $true
    $holderProc = [Diagnostics.Process]::Start($holderStart)
    try {
        $waitReady = [DateTime]::UtcNow.AddSeconds(10)
        while (-not [IO.File]::Exists($queueReady) -and [DateTime]::UtcNow -lt $waitReady) { Start-Sleep -Milliseconds 50 }
        Confirm ([IO.File]::Exists($queueReady)) 'Queue holder did not acquire lock in time'
        $queuedExit = Run-Child @"
`$ErrorActionPreference = 'Stop'
. '$($scripts)\flash-toolchain\host-binding.ps1'
`$m = Enter-Cf7HostMutex '$queueMutexName' '$fixture' -WaitSeconds 10
try { [IO.File]::WriteAllText('$queueDone', 'acquired') } finally { `$m.ReleaseMutex(); `$m.Dispose() }
exit 0
"@
        Confirm ($queuedExit -eq 0 -and [IO.File]::Exists($queueDone)) 'Queued waiter did not acquire mutex after release'
    } finally {
        if (-not $holderProc.HasExited) { [void]$holderProc.WaitForExit(5000) }
        $holderProc.Dispose()
    }

    # Global ledger & cross-worktree Sync-Cf7CompileBinding test
    & {
        $cmdDir = Join-Path $fixture 'fake-commands'
        $wtOld = Join-Path $fixture 'wt-old'
        $wtNew = Join-Path $fixture 'wt-new'
        foreach ($d in @($cmdDir, (Join-Path $wtOld 'scripts'), (Join-Path $wtNew 'scripts/flash-toolchain'))) {
            [void][IO.Directory]::CreateDirectory($d)
        }
        [IO.File]::Copy((Join-Path $repo 'scripts/flash-toolchain/cf7_compile_loader.jsfl'), (Join-Path $wtNew 'scripts/flash-toolchain/cf7_compile_loader.jsfl'))
        $fakeLoader = Join-Path $cmdDir 'cf7_compile_loader.jsfl'
        [IO.File]::Copy((Join-Path $wtNew 'scripts/flash-toolchain/cf7_compile_loader.jsfl'), $fakeLoader)
        $fakeCfg = Join-Path $cmdDir 'flash_project_path.cfg'
        $oldUri = 'file:///' + $wtOld.Replace(':','|').Replace('\','/')
        $newUri = 'file:///' + $wtNew.Replace(':','|').Replace('\','/')
        [IO.File]::WriteAllText($fakeCfg, $oldUri)
        $editor = [pscustomobject]@{Id=444;StartTime=[datetime]'2026-10-12T10:00:00Z';SessionId=[Diagnostics.Process]::GetCurrentProcess().SessionId;Path='C:\Flash.exe'}
        $globalEpoch = Open-Cf7EditorEpoch (Join-Path $wtNew 'scripts') $editor 'C:\Flash.exe' -CommandsDirectory $cmdDir
        Confirm ([IO.Directory]::Exists((Join-Path $cmdDir ('cf7-hosts\' + $globalEpoch)))) 'Global host ledger directory was not created under Commands/cf7-hosts'
        function Get-ScheduledTask { param($TaskName,$TaskPath,$ErrorAction); [pscustomobject]@{TaskName='CompileTriggerTask';State='Ready';Principal=@{UserId=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value}} }
        # Old worktree with unresolved marker must fail-closed
        $oldGate = Join-Path $wtOld 'scripts/compile_state_uncertain.marker'
        [IO.File]::WriteAllText($oldGate, 'unresolved')
        Should-Reject { Sync-Cf7CompileBinding -ProjectRoot $wtNew -CommandsDirectory $cmdDir -LoaderPath $fakeLoader } 'PREVIOUS_WORKTREE_UNRESOLVED'
        Confirm ([IO.File]::ReadAllText($fakeCfg).Trim() -ceq $oldUri) 'Sync-Cf7CompileBinding overwrote binding despite unresolved marker'
        [IO.File]::Delete($oldGate)
        # Idle old worktree switches cleanly
        $switched = Sync-Cf7CompileBinding -ProjectRoot $wtNew -CommandsDirectory $cmdDir -LoaderPath $fakeLoader
        Confirm ($switched -and [IO.File]::ReadAllText($fakeCfg).Trim() -ceq $newUri) 'Sync-Cf7CompileBinding failed to switch idle worktree binding'
        # Deleted old worktree recovers cleanly
        [IO.File]::WriteAllText($fakeCfg, 'file:///C:/nonexistent-cf7-deleted-worktree')
        $recovered = Sync-Cf7CompileBinding -ProjectRoot $wtNew -CommandsDirectory $cmdDir -LoaderPath $fakeLoader
        Confirm ($recovered -and [IO.File]::ReadAllText($fakeCfg).Trim() -ceq $newUri) 'Sync-Cf7CompileBinding failed to recover from deleted worktree binding'
    }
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
        $pyRoot = Join-Path $fixture 'py-probe'
        $py39 = Join-Path $pyRoot 'local\Programs\Python\Python39\python.exe'
        $py313 = Join-Path $pyRoot 'local\Programs\Python\Python313\python.exe'
        $winAppsStub = Join-Path $pyRoot 'local\Microsoft\WindowsApps\python.exe'
        $wbOld = Join-Path $pyRoot 'profile\.workbuddy\binaries\python\versions\3.11.4\python.exe'
        $wbNew = Join-Path $pyRoot 'profile\.workbuddy\binaries\python\versions\3.12.9\python.exe'
        $customPy = Join-Path $pyRoot 'override\custom-python.exe'
        $emptyDir = Join-Path $pyRoot 'empty'
        foreach ($f in @($py39, $py313, $winAppsStub, $wbOld, $wbNew, $customPy)) {
            [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($f))
            [IO.File]::WriteAllText($f, 'stub')
        }
        [void][IO.Directory]::CreateDirectory($emptyDir)
        $r1 = Resolve-Cf7Python -SkipSystemLookup -OverridePath $winAppsStub -LocalAppDataRoot (Join-Path $pyRoot 'local') -UserProfileRoot (Join-Path $pyRoot 'profile') -ProgramFilesRoot $emptyDir -ProgramFilesX86Root $emptyDir
        Confirm ($r1 -ieq $py313) "Resolve-Cf7Python should skip WindowsApps stub and prefer Python313 numerically over Python39; got $r1"
        $r2 = Resolve-Cf7Python -SkipSystemLookup -OverridePath '' -LocalAppDataRoot $emptyDir -UserProfileRoot (Join-Path $pyRoot 'profile') -ProgramFilesRoot $emptyDir -ProgramFilesX86Root $emptyDir
        Confirm ($r2 -ieq $wbNew) "Resolve-Cf7Python should fall back to newest .workbuddy python; got $r2"
        $r3 = Resolve-Cf7Python -SkipSystemLookup -OverridePath $customPy -LocalAppDataRoot (Join-Path $pyRoot 'local') -UserProfileRoot (Join-Path $pyRoot 'profile') -ProgramFilesRoot $emptyDir -ProgramFilesX86Root $emptyDir
        Confirm ($r3 -ieq $customPy) "Resolve-Cf7Python should prefer valid OverridePath; got $r3"
        $r4 = Resolve-Cf7Python -Optional -SkipSystemLookup -OverridePath '' -LocalAppDataRoot $emptyDir -UserProfileRoot $emptyDir -ProgramFilesRoot $emptyDir -ProgramFilesX86Root $emptyDir
        Confirm ($null -eq $r4) "Resolve-Cf7Python -Optional should return null when no candidate exists; got $r4"
        Should-Reject { Resolve-Cf7Python -SkipSystemLookup -OverridePath '' -LocalAppDataRoot $emptyDir -UserProfileRoot $emptyDir -ProgramFilesRoot $emptyDir -ProgramFilesX86Root $emptyDir } 'PYTHON_NOT_FOUND'
    }
    & {
        $oldMinTo = $env:CF7_TESTLOADER_MIN_TIMEOUT_SECONDS
        try {
            Remove-Item Env:CF7_TESTLOADER_MIN_TIMEOUT_SECONDS -ErrorAction SilentlyContinue
            Confirm ((Get-Cf7TestLoaderMinTimeoutSeconds) -eq 1200) 'Default TestLoader min timeout should be 1200'
            $env:CF7_TESTLOADER_MIN_TIMEOUT_SECONDS = '900'
            Confirm ((Get-Cf7TestLoaderMinTimeoutSeconds) -eq 900) 'Env override 900 failed'
            $env:CF7_TESTLOADER_MIN_TIMEOUT_SECONDS = '0'
            Confirm ((Get-Cf7TestLoaderMinTimeoutSeconds) -eq 0) 'Env disable 0 failed'
            $env:CF7_TESTLOADER_MIN_TIMEOUT_SECONDS = 'not-a-number'
            Confirm ((Get-Cf7TestLoaderMinTimeoutSeconds) -eq 1200) 'Invalid env value should fall back to 1200'
        } finally {
            if ($null -eq $oldMinTo) { Remove-Item Env:CF7_TESTLOADER_MIN_TIMEOUT_SECONDS -ErrorAction SilentlyContinue }
            else { $env:CF7_TESTLOADER_MIN_TIMEOUT_SECONDS = $oldMinTo }
        }
        $toProbe = @'
$ErrorActionPreference='Stop'
function powershell {
    $toIdx=[Array]::IndexOf($args,'-TimeoutSeconds')
    if ($toIdx -lt 0) { throw 'Missing -TimeoutSeconds' }
    [IO.File]::WriteAllText((Join-Path $env:CF7_BINDING_TEST_ROOT 'observed-timeout'), [string]$args[$toIdx+1])
    $global:LASTEXITCODE=1
}
$argsToRunner=@{DomainId='fixture';TemplateRelativePath='scripts/runner.template';SuiteRelativePaths=@('scripts/Suite.as');SuiteFqns=@('fixture.Suite');ExpectedTracePatterns=@('ok');SuccessSummary='fixture';TimeoutSeconds=$requestedTimeout}
if ($useCustomTarget) {
    $argsToRunner['CompileTargetRelativePath']='scripts/fixture.xfl'
    $argsToRunner['CompileSwfRelativePath']='fixture.swf'
}
try { & (Join-Path $env:CF7_BINDING_TEST_ROOT 'scripts/test-runners/run-focused-testloader.ps1') @argsToRunner; exit 18 }
catch { if($_.Exception.Message -notmatch 'TestLoader exited 1'){ Write-Error $_; exit 19 } }
exit 0
'@
        $observedFile = Join-Path $fixture 'observed-timeout'
        foreach ($spec in @(
            @{ name='standard-240'; req=240; custom=$false; envVal=$null; expected='1200' }
            @{ name='standard-30'; req=30; custom=$false; envVal=$null; expected='30' }
            @{ name='custom-240'; req=240; custom=$true; envVal=$null; expected='240' }
            @{ name='env-disabled'; req=240; custom=$false; envVal='0'; expected='240' }
        )) {
            if ([IO.File]::Exists($observedFile)) { [IO.File]::Delete($observedFile) }
            $envPrefix = if ($null -eq $spec.envVal) { "Remove-Item Env:CF7_TESTLOADER_MIN_TIMEOUT_SECONDS -ErrorAction SilentlyContinue`n" } else { "`$env:CF7_TESTLOADER_MIN_TIMEOUT_SECONDS='$($spec.envVal)'`n" }
            $code = Run-Child ($envPrefix + "`$requestedTimeout=$($spec.req)`n`$useCustomTarget=`$$($spec.custom)`n" + $toProbe)
            Confirm ($code -eq 0 -and [IO.File]::Exists($observedFile) -and [IO.File]::ReadAllText($observedFile).Trim() -ceq $spec.expected) "TestLoader timeout floor case $($spec.name) failed"
        }
    }
    & {
        $editor=[pscustomobject]@{Id=321;StartTime=[datetime]'2026-10-12T10:00:00Z';SessionId=[Diagnostics.Process]::GetCurrentProcess().SessionId;Path='C:\Flash.exe'}
        $epoch=Open-Cf7EditorEpoch $scripts $editor 'C:\Flash.exe'
        $probeTestState=@{calls=0;shortLivedPeer=0;documents=0;probe=$null;dropCount=1;expectCold=$true}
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
            if($probeTestState.expectCold){
                if($request.Length -ne 4 -or $request[3] -cne 'cold'){throw 'Cold probe missing 4th line cold marker'}
            } else {
                if($request.Length -ne 3){throw 'Non-cold probe should stay 3 lines'}
            }
            if($probeTestState.calls -eq 1){$probeTestState.probe=$request[1]}
            elseif($request[1] -cne $probeTestState.probe){throw 'Probe retry changed nonce'}
            if($probeTestState.calls -le $probeTestState.dropCount){
                if($probeTestState.calls -eq 1){$probeTestState.shortLivedPeer=1}
                return
            }
            $extra = if ($probeTestState.expectCold -and $probeTestState.documents -eq 0) { "`ncold_claimed=true" } else { '' }
            [IO.File]::WriteAllText($replyPath,($request[1]+"`nprobe=ready`nhost="+$epoch+"`ndocuments="+$probeTestState.documents+$extra))
        }
        [IO.File]::WriteAllText($replyPath,(('0'*32)+"`nprobe=ready`nhost=$epoch`ndocuments=0"))
        Confirm-Cf7EditorReady $scripts $epoch -RequireEmpty -TimeoutSeconds 5 -ProbeIntervalMs 30 -MaxAttempts 5
        Confirm ($probeTestState.calls -eq 2 -and ![IO.File]::Exists($probePath)) 'A stale receipt, short-lived delivery process or dropped first probe broke readiness'
        $probeTestState.calls=0; $probeTestState.dropCount=6; $probeTestState.probe=$null
        Confirm-Cf7EditorReady $scripts $epoch -RequireEmpty -TimeoutSeconds 5 -ProbeIntervalMs 30 -MaxAttempts 10
        Confirm ($probeTestState.calls -eq 7 -and ![IO.File]::Exists($probePath)) 'Continuous probing beyond 5 dropped attempts failed'
        $probeTestState.calls=0; $probeTestState.dropCount=0; $probeTestState.probe=$null; $probeTestState.expectCold=$false
        Confirm-Cf7EditorReady $scripts $epoch -TimeoutSeconds 5 -ProbeIntervalMs 30 -MaxAttempts 5
        Confirm ($probeTestState.calls -eq 1 -and ![IO.File]::Exists($probePath)) 'Non-cold 3-line probe failed'
        $probeTestState.calls=0; $probeTestState.dropCount=0; $probeTestState.probe=$null; $probeTestState.expectCold=$true; $probeTestState.documents=1
        Should-Reject {Confirm-Cf7EditorReady $scripts $epoch -RequireEmpty -TimeoutSeconds 5 -ProbeIntervalMs 30 -MaxAttempts 5} 'already contains a document'
        Confirm (![IO.File]::Exists($probePath) -and ![IO.File]::Exists($gate)) 'A rejected cold probe left a business instruction'
        $callsBeforeForeign = $probeTestState.calls
        [IO.File]::WriteAllText($probePath,'another request')
        try {Confirm-Cf7EditorReady $scripts $epoch;throw 'Readiness replaced a pending request'} catch [IO.IOException] {}
        Confirm ([IO.File]::ReadAllText($probePath) -ceq 'another request' -and $probeTestState.calls -eq $callsBeforeForeign) 'Foreign probe contents or task submissions changed'
    }
    Write-Host "Flash host binding: $count passed"
} finally {
    $env:CF7_BINDING_TEST_ROOT = $oldFixture
    if ([IO.Path]::GetDirectoryName($fixture) -ieq $parent.TrimEnd('\') -and
        [IO.Path]::GetFileName($fixture) -match '^cf7-binding-[0-9a-f]{32}$' -and [IO.Directory]::Exists($fixture)) {
        Remove-Item -LiteralPath $fixture -Recurse -Force
    }
}
