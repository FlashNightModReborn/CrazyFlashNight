# Run the public entry against a private Windows task adapter. Nothing launches Flash.
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$temp = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$fixtures = Join-Path $temp ('cf7-dispatch-' + [Guid]::NewGuid().ToString('N'))
$bom = [Text.UTF8Encoding]::new($true)
$shell = (Get-Command powershell.exe -CommandType Application).Source
$oldLocal=$env:LOCALAPPDATA
$oldRoaming=$env:APPDATA
$oldCase=$env:CF7_DISPATCH_FIXTURE
$oldLease=$env:CF7_FLASH_COMPILE_LEASE
$caseCount=0
$adapter = @'
function Get-ScheduledTask {
    [CmdletBinding()] param([string]$TaskName,[string]$TaskPath)
    $a = @{Execute=(Join-Path $PSScriptRoot 'Flash.exe');Arguments=('"' + (Join-Path $env:LOCALAPPDATA 'Adobe/Flash CS6/zh_CN/Configuration/Commands/cf7_compile_loader.jsfl') + '"')}
    [pscustomobject]@{Actions=@([pscustomobject]$a);State='Ready';Principal=@{RunLevel='Highest';UserId=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value};Settings=@{ExecutionTimeLimit='PT0S'}}
}
function Get-Process {
    [CmdletBinding()] param([string]$Name,[int]$Id)
    $p=[pscustomobject]@{Id=14;StartTime=[datetime]'2026-10-12T10:00:00Z';SessionId=[Diagnostics.Process]::GetCurrentProcess().SessionId;Path=(Join-Path $PSScriptRoot 'Flash.exe');Responding=$true;HasExited=$false;VirtualMemorySize64=1MB;PeakVirtualMemorySize64=1MB}
    $p | Add-Member ScriptMethod Refresh { if ($env:CF7_DISPATCH_FIXTURE -eq 'quit-ok') { $this.HasExited=$true } }
    $p
}
function Start-ScheduledTask {
    [CmdletBinding()] param([string]$TaskName,[string]$TaskPath)
    if ($TaskName -ne 'CompileTriggerTask') { throw "Unexpected dispatch: $TaskName" }
    $n=Join-Path $PSScriptRoot 'submissions'
    $count=if([IO.File]::Exists($n)){1+[int][IO.File]::ReadAllText($n)}else{1}
    [IO.File]::WriteAllText($n,"$count")
    $mode=[IO.File]::ReadAllText((Join-Path $PSScriptRoot 'compile_mode.cfg')).Split("`n")
    $uri=[IO.File]::ReadAllText((Join-Path $PSScriptRoot 'compile_target.cfg'))
    $token=$mode[1]
    if ($token -cnotmatch '^[0-9a-f]{32}$' -or $uri -notmatch '/sample\.fla$') { throw 'Bad public request' }
    foreach($item in @('compile_target.cfg','compile_mode.cfg','compile_quit_after_publish.cfg')) {
        $path=Join-Path $PSScriptRoot $item
        if([IO.File]::Exists($path)){[IO.File]::Delete($path)}
    }
    if ($env:CF7_DISPATCH_FIXTURE -eq 'timeout-telemetry') { return }
    if ($env:CF7_DISPATCH_FIXTURE -eq 'bad-reopen' -or ($env:CF7_DISPATCH_FIXTURE -eq 'reopen-ok' -and $count -eq 1)) {
        $body=if($env:CF7_DISPATCH_FIXTURE -eq 'bad-reopen'){'invalid'}else{"$uri`npublish`n$token"}
        [IO.File]::WriteAllText((Join-Path $PSScriptRoot 'compile_reopen.marker'),$body)
        return
    }
    if ($env:CF7_DISPATCH_FIXTURE -in @('known-error','unknown-error','conflict','quit-error')) {
        $kind=if($env:CF7_DISPATCH_FIXTURE -eq 'known-error'){'rejected'}else{'unknown'}
        [IO.File]::WriteAllText((Join-Path $PSScriptRoot 'publish_error.marker'),"$kind`n$token`nfixture")
        if($env:CF7_DISPATCH_FIXTURE -in @('known-error','unknown-error')){return}
    }
    [IO.File]::WriteAllText((Join-Path $PSScriptRoot 'compile_output.txt'),'[compile] done')
    [IO.File]::WriteAllText((Join-Path $PSScriptRoot 'compiler_errors.txt'),'0 errors, 0 warnings')
    [IO.File]::WriteAllBytes((Join-Path (Split-Path -Parent $PSScriptRoot) 'sample.swf'),[byte[]](70,87,83,6))
    if ($env:CF7_DISPATCH_FIXTURE -eq 'foreign-marker') {
        [IO.File]::WriteAllText((Join-Path $PSScriptRoot 'compile_state_uncertain.marker'),'different owner')
    } elseif ($env:CF7_DISPATCH_FIXTURE -eq 'foreign-cfg') {
        [IO.File]::WriteAllText((Join-Path $PSScriptRoot 'compile_target.cfg'),'other request')
    }
    if ($env:CF7_DISPATCH_FIXTURE -eq 'stale-done') { $token='0'*32 }
    [IO.File]::WriteAllText((Join-Path $PSScriptRoot 'publish_done.marker'),"ok`n$token")
}
'@
try {
    $env:CF7_FLASH_COMPILE_LEASE=$null
    foreach ($case in @('ok','reopen-ok','known-error','unknown-error','conflict','stale-done','bad-reopen','quit-ok','quit-error','quit-lingers','foreign-marker','foreign-cfg','timeout-telemetry')) {
        $project=Join-Path $fixtures $case
        $scripts=Join-Path $project 'scripts'
        $env:LOCALAPPDATA=Join-Path $project 'local'
        $env:APPDATA=Join-Path $project 'roaming'
        $env:CF7_DISPATCH_FIXTURE=$case
        $commands=Join-Path $env:LOCALAPPDATA 'Adobe/Flash CS6/zh_CN/Configuration/Commands'
        [void][IO.Directory]::CreateDirectory($commands)
        foreach($rel in @('scripts/compile_test.ps1','scripts/compile_action.jsfl','scripts/test-runners/testloader-scratch-transaction.ps1',
                'scripts/flash-toolchain/compile-target.ps1','scripts/flash-toolchain/host-binding.ps1','scripts/flash-toolchain/cf7_compile_loader.jsfl')) {
            $dest=Join-Path $project $rel
            [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($dest))
            [IO.File]::Copy((Join-Path $repo $rel),$dest)
        }
        $entry=Join-Path $scripts 'compile_test.ps1'
        $source=[IO.File]::ReadAllText($entry)
        $ast=[Management.Automation.Language.Parser]::ParseInput($source,[ref]$null,[ref]$null)
        # Only OS task/host observation and the two shared mutex names are substituted.
        $domain='Local\CF7_Fixture_' + [Guid]::NewGuid().ToString('N')
        $source=$source.Insert($ast.ParamBlock.Extent.EndOffset,"`n$adapter`n").Replace('Global\CF7_FlashCompile_ScheduledTasks',$domain+'_host').Replace('Local\CF7_FlashCompile_MachineGlobal',$domain+'_old')
        [IO.File]::WriteAllText($entry,$source,$bom)
        [IO.File]::WriteAllText((Join-Path $commands 'flash_project_path.cfg'),'file:///'+$project.Replace(':','|').Replace('\','/'))
        [IO.File]::Copy((Join-Path $scripts 'flash-toolchain/cf7_compile_loader.jsfl'),(Join-Path $commands 'cf7_compile_loader.jsfl'))
        [IO.File]::WriteAllText((Join-Path $project 'sample.fla'),'fixture')
        [IO.File]::WriteAllText((Join-Path $scripts 'Flash.exe'),'unexecutable fixture')
        $cli=@('-Target','sample.fla','-PublishOnly','-VerifySwf','sample.swf','-TimeoutSeconds','2')
        if($case -like 'quit-*') { $cli += '-QuitFlashAfterPublish' }
        $prev=$ErrorActionPreference
        try {
            $ErrorActionPreference='Continue'
            $log=& $shell -NoProfile -NonInteractive -InputFormat None -ExecutionPolicy Bypass -File $entry @cli 2>&1 | Out-String
            $code=$LASTEXITCODE
        } finally { $ErrorActionPreference=$prev }
        $success=$case -in @('ok','reopen-ok','quit-ok')
        $unknown=$case -notin @('ok','reopen-ok','quit-ok','known-error')
        $submissions=Join-Path $scripts 'submissions'
        $expectedSubmissions=if($case -eq 'reopen-ok'){2}else{1}
        if (-not [IO.File]::Exists($submissions) -or [int][IO.File]::ReadAllText($submissions) -ne $expectedSubmissions -or
            ($code -eq 0) -ne $success -or [IO.File]::Exists((Join-Path $scripts 'compile_state_uncertain.marker')) -ne $unknown) {
            throw "Dispatch fixture $case failed (exit=$code): $log"
        }
        if($case -eq 'conflict' -and (-not [IO.File]::Exists((Join-Path $scripts 'publish_done.marker')) -or
            -not [IO.File]::Exists((Join-Path $scripts 'publish_error.marker')))) {throw 'Conflicting receipts were removed'}
        if($case -eq 'bad-reopen' -and [IO.File]::ReadAllText((Join-Path $scripts 'compile_reopen.marker')) -cne 'invalid'){throw 'Original reopen evidence was changed'}
        if($case -eq 'foreign-marker' -and [IO.File]::ReadAllText((Join-Path $scripts 'compile_state_uncertain.marker')) -cne 'different owner'){throw 'Foreign gate changed'}
        if($case -eq 'foreign-cfg' -and [IO.File]::ReadAllText((Join-Path $scripts 'compile_target.cfg')) -cne 'other request'){throw 'Foreign request changed'}
        if($case -eq 'timeout-telemetry') {
            $markerText = [IO.File]::ReadAllText((Join-Path $scripts 'compile_state_uncertain.marker'))
            if ($markerText -notmatch 'timeout after 2s; target=sample\.fla; maxPeakVaMiB=.*responding=True; cpuSeconds=unknown' -or
                $log -notmatch '\[TIMEOUT\].*maxPeakVaMiB=.*responding=True') {
                throw "Missing timeout telemetry: marker=$markerText log=$log"
            }
        }
        if(-not $success -and -not @(Get-ChildItem -LiteralPath (Join-Path $project 'tmp/flash-toolchain/failures') -Directory).Count){throw 'Failure evidence missing'}
        $caseCount++
    }
    Write-Host "Flash dispatch: $caseCount passed"
} finally {
    $env:LOCALAPPDATA=$oldLocal
    $env:APPDATA=$oldRoaming
    $env:CF7_DISPATCH_FIXTURE=$oldCase
    $env:CF7_FLASH_COMPILE_LEASE=$oldLease
    if ([IO.Path]::GetDirectoryName($fixtures) -ieq $temp.TrimEnd('\') -and
        [IO.Path]::GetFileName($fixtures) -match '^cf7-dispatch-[0-9a-f]{32}$' -and [IO.Directory]::Exists($fixtures)) {
        Remove-Item -LiteralPath $fixtures -Recurse -Force
    }
}
