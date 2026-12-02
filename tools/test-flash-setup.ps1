# Real setup flow with isolated profiles, fake task definitions and no task registration.
$ErrorActionPreference='Stop'
$repo=Split-Path -Parent $PSScriptRoot
$temp=[IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$root=Join-Path $temp ('cf7-setup-'+[Guid]::NewGuid().ToString('N'))
$project=Join-Path $root 'new'
$old=Join-Path $root 'old'
$saved=@{}
$cases=0
foreach($key in @('LOCALAPPDATA','APPDATA','USERPROFILE','CF7_SETUP_CASE','CF7_SETUP_FIXTURE')) { $saved[$key]=[Environment]::GetEnvironmentVariable($key) }
function Verify([bool]$ok,[string]$reason) { if (-not $ok){throw $reason};$script:cases++ }
function Invoke-SetupCase([string]$name,[string]$errorText,[switch]$DebugOnly) {
    $env:CF7_SETUP_CASE=$name
    $opts=@('-FlashExe',$flash,'-SkipCleanup')
    if($DebugOnly){$opts+='-DebugLogOnly'}
    $before=$ErrorActionPreference
    try {
        $ErrorActionPreference='Continue'
        $out=& powershell.exe -NoProfile -NonInteractive -InputFormat None -ExecutionPolicy Bypass -File $entry @opts 2>&1 | Out-String
        $code=$LASTEXITCODE
    } finally { $ErrorActionPreference=$before }
    if ($errorText) {
        Verify ($code -ne 0 -and $out -match $errorText) "$name accepted or wrong reason: $out"
        Verify ([IO.File]::ReadAllText($cfg) -ceq $oldUri -and [IO.File]::ReadAllText($mm) -ceq 'Unrelated=keep' -and -not [IO.File]::Exists($registered)) "$name wrote before rejection"
    } else { Verify ($code -eq 0) "$name failed: $out" }
}
try {
    $env:CF7_SETUP_FIXTURE=$root
    $env:LOCALAPPDATA=Join-Path $root 'local'
    $env:APPDATA=Join-Path $root 'roaming'
    $env:USERPROFILE=Join-Path $root 'profile'
    $commands=Join-Path $env:LOCALAPPDATA 'Adobe/Flash CS6/zh_CN/Configuration/Commands'
    $flash=Join-Path $root 'Flash.exe'
    $registered=Join-Path $root 'registered'
    $mm=Join-Path $env:USERPROFILE 'mm.cfg'
    foreach ($dir in @($commands,$env:USERPROFILE,(Join-Path $old 'scripts'),(Join-Path $project 'scripts/flash-toolchain'))) { [void][IO.Directory]::CreateDirectory($dir) }
    [IO.File]::WriteAllText($flash,'unexecutable fixture')
    [IO.File]::WriteAllText($mm,'Unrelated=keep')
    $cfg=Join-Path $commands 'flash_project_path.cfg'
    $oldUri='file:///'+$old.Replace(':','|').Replace('\','/')
    [IO.File]::WriteAllText($cfg,$oldUri)
    $legacy=Join-Path $commands 'compile.jsfl'
    $entry=Join-Path $project 'scripts/setup_compile_env.ps1'
    $template=Join-Path $project 'scripts/flash-toolchain/cf7_compile_loader.jsfl'
    [IO.File]::Copy((Join-Path $repo 'scripts/flash-toolchain/cf7_compile_loader.jsfl'),$template)
    [IO.File]::Copy($template,(Join-Path $commands 'cf7_compile_loader.jsfl'))
    [IO.File]::Copy($template,$legacy)
    $helper=Join-Path $project 'scripts/flash-toolchain/host-binding.ps1'
    [IO.File]::Copy((Join-Path $repo 'scripts/flash-toolchain/host-binding.ps1'),$helper)
    [IO.File]::Copy((Join-Path $repo 'scripts/flash-toolchain/compile-target.ps1'),(Join-Path $project 'scripts/flash-toolchain/compile-target.ps1'))
    $source=[IO.File]::ReadAllText((Join-Path $repo 'scripts/setup_compile_env.ps1'))
    $mock=@'
function Test-IsAdministrator { return $env:CF7_SETUP_CASE -notin @('reuse','wrong-existing') }
function Get-Process { if($env:CF7_SETUP_CASE -eq 'busy-host'){[pscustomobject]@{Id=1}} }
function Get-ScheduledTask {
    param($TaskName,$TaskPath,$ErrorAction)
    $exe=Join-Path $env:CF7_SETUP_FIXTURE 'Flash.exe'
    $loader=Join-Path $env:LOCALAPPDATA 'Adobe/Flash CS6/zh_CN/Configuration/Commands/cf7_compile_loader.jsfl'
    if ($env:CF7_SETUP_CASE -eq 'lost-binding') { $loader=Join-Path $env:CF7_SETUP_FIXTURE 'orphan/cf7_compile_loader.jsfl' }
    foreach($name in @('FlashCS6Task','CompileTriggerTask')){
        if ($TaskName -and $name -ne $TaskName){ continue }
        $argsText=if ($name -eq 'CompileTriggerTask'){'"'+$loader+'"'}else{''}
        $state=if($env:CF7_SETUP_CASE -eq 'busy-task'){'Running'}else{'Ready'}
        $limit=if($env:CF7_SETUP_CASE -eq 'reuse'){if($name -eq 'CompileTriggerTask'){'PT30S'}else{'PT0S'}}else{'PT10S'}
        [pscustomobject]@{TaskName=$name;State=$state;Actions=@([pscustomobject]@{Execute=$exe;Arguments=$argsText});Principal=@{UserId=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value;RunLevel='Highest';LogonType='Interactive'};Settings=@{ExecutionTimeLimit=$limit;MultipleInstances='IgnoreNew'}}
    }
}
function Register-CompileTask {
    param($LoaderPath,$FlashExe)
    [IO.File]::AppendAllText((Join-Path $env:CF7_SETUP_FIXTURE 'registered'),'1')
}
'@
    $point=$source.IndexOf("Write-Host '========================================'")
    if($point -lt 0){ throw 'Could not isolate setup entry' }
    $ns='Local\CF7_SetupFixture_'+[Guid]::NewGuid().ToString('N')
    $source=$source.Insert($point,$mock+"`n").Replace('Local\CF7_FlashCompile_MachineGlobal',$ns+'_local').Replace('Global\CF7_FlashCompile_ScheduledTasks',$ns+'_global')
    [IO.File]::WriteAllText($entry,$source,[Text.UTF8Encoding]::new($true))
    $gate=Join-Path $old 'scripts/compile_state_uncertain.marker'
    $done=Join-Path $project 'scripts/publish_done.marker'
    [IO.File]::WriteAllText($gate,'protected')
    [IO.File]::WriteAllText($done,'prior done')
    Invoke-SetupCase 'unknown' 'UNRESOLVED_BINDING'
    Verify ([IO.File]::ReadAllText($gate) -ceq 'protected') 'Old owner marker overwritten'
    [IO.File]::Delete($gate)
    Invoke-SetupCase 'busy-host' 'HOST_BUSY'
    Invoke-SetupCase 'busy-task' 'HOST_BUSY'
    Invoke-SetupCase 'lost-binding' 'OLD_BINDING_UNAVAILABLE'
    Invoke-SetupCase 'wrong-existing' 'TASK_REGISTRATION_REQUIRED'
    [IO.File]::WriteAllText($legacy,'// custom editor command')
    Invoke-SetupCase 'foreign-loader' 'UNRECOGNIZED_LOADER'
    Verify ([IO.File]::ReadAllText($legacy) -ceq '// custom editor command') 'Overwrote custom command'
    [IO.File]::Copy($template,$legacy,$true)
    Invoke-SetupCase 'idle' ''
    Verify ([IO.File]::ReadAllText($done) -ceq 'prior done' -and [IO.File]::ReadAllText($mm).Contains('Unrelated=keep')) 'Lost diagnostics or user profile options'
    Verify ([IO.File]::ReadAllText($registered) -ceq '1' -and [IO.File]::ReadAllText($cfg).Trim() -ceq ('file:///'+$project.Replace(':','|').Replace('\','/'))) 'Failed to install expected binding'
    Invoke-SetupCase 'debug' '' -DebugOnly
    Verify ([IO.File]::ReadAllText($registered) -ceq '1') 'Debug-only operation registered tasks'
    Invoke-SetupCase 'reuse' ''
    Verify ([IO.File]::ReadAllText($registered) -ceq '1') 'Re-registered already matching task definitions'
    Write-Host "Flash setup: $cases passed"
} finally {
    foreach($key in $saved.Keys){[Environment]::SetEnvironmentVariable($key,$saved[$key])}
    if ([IO.Path]::GetDirectoryName($root) -ieq $temp.TrimEnd('\') -and [IO.Path]::GetFileName($root) -match '^cf7-setup-[0-9a-f]{32}$' -and
        [IO.Directory]::Exists($root)) {Remove-Item -LiteralPath $root -Recurse -Force}
}
