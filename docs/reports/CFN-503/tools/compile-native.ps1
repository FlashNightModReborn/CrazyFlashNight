[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$RepoRoot,
    [Parameter(Mandatory=$true)][string]$ManifestPath,
    [Parameter(Mandatory=$true)][string]$EvidenceDirectory,
    [ValidateRange(1,3600)][int]$TimeoutSeconds=600,
    [ValidateRange(0,3600)][int]$LockWaitSeconds=300
)
$ErrorActionPreference='Stop'
$root=[IO.Path]::GetFullPath($RepoRoot).TrimEnd('\')
$manifestFile=[IO.Path]::GetFullPath($ManifestPath)
$evidence=[IO.Path]::GetFullPath($EvidenceDirectory).TrimEnd('\')
$runDirectory=Split-Path -Parent $manifestFile
$allowed=(Join-Path $root 'tmp/cfn-503').TrimEnd('\')+'\'
if (!$runDirectory.StartsWith($allowed,[StringComparison]::OrdinalIgnoreCase) -or
    $evidence -ine (Join-Path $runDirectory 'evidence')) { throw 'ISOLATED_RUN_DIRECTORY_REQUIRED' }
$manifest=[IO.File]::ReadAllText($manifestFile,[Text.Encoding]::UTF8) | ConvertFrom-Json
$target=[IO.Path]::GetFullPath($manifest.build.xfl)
$swf=[IO.Path]::GetFullPath($manifest.build.swf)
foreach($path in @($target,$swf)) {
    if (!$path.StartsWith($runDirectory+'\',[StringComparison]::OrdinalIgnoreCase)) { throw 'COMPILE_TARGET_OUTSIDE_ISOLATED_RUN' }
}
[void][IO.Directory]::CreateDirectory($evidence)
$receiptPath=Join-Path $evidence 'compile-receipt.json'
if ([IO.File]::Exists($receiptPath)) { throw 'COMPILE_RECEIPT_ALREADY_EXISTS: preserve the first attempt' }
$record=[ordered]@{
    schema='cfn503.atomic-compile.v1';run_id=$manifest.identity.run_id;status='STARTING';
    target=$target;swf_path=$swf;manifest_sha256=(Get-FileHash -LiteralPath $manifestFile -Algorithm SHA256).Hash.ToLowerInvariant();
    started_utc=[DateTime]::UtcNow.ToString('o');compile_started_utc=$null;compile_completed_utc=$null;
    exit_code=$null;first_error=$null;secondary_errors=@();compiler=$null;compiler_binding_unchanged=$false;
    diagnostics=@();compiler_zero_zero=$false;compiler_errors_fresh=$false;swf=$null;
    compile_entry_sha256=$null;compile_entry_unchanged=$false;uncertain_marker_present=$false;
    evidence_captured_under_repository_mutex=$false;
    mutex_scope='Enter-Cf7RunnerPreparation on this thread through diagnostic copies; canonical compiler owns machine and scheduled-task locks';
    lease_injected=$false;native_player_started=$false;production_authorized=$false
}
function Set-FirstFailure([string]$Message) {
    if (!$record.first_error) { $record.first_error=$Message }
    else { $record.secondary_errors+=,$Message }
}
function Save-Receipt {
    $temporary=$receiptPath+'.tmp-'+[Guid]::NewGuid().ToString('N')
    [IO.File]::WriteAllText($temporary,($record | ConvertTo-Json -Depth 12),[Text.UTF8Encoding]::new($false))
    if ([IO.File]::Exists($receiptPath)) { [IO.File]::Replace($temporary,$receiptPath,$null) }
    else { [IO.File]::Move($temporary,$receiptPath) }
}
function Read-FileIdentity([string]$Path) {
    if (![IO.File]::Exists($Path)) { return [ordered]@{present=$false;path=$Path} }
    $item=Get-Item -LiteralPath $Path
    return [ordered]@{present=$true;path=$Path;bytes=$item.Length;mtime_ticks=$item.LastWriteTimeUtc.Ticks.ToString();
        mtime_utc=$item.LastWriteTimeUtc.ToString('o');sha256=(Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()}
}
function Same-FileIdentity($Left,$Right) {
    return $Left.present -eq $Right.present -and (!$Left.present -or
        ($Left.sha256 -ceq $Right.sha256 -and $Left.bytes -eq $Right.bytes -and $Left.mtime_ticks -ceq $Right.mtime_ticks))
}
function Read-CompilerIdentity {
    $task=Get-ScheduledTask -TaskName 'FlashCS6Task' -TaskPath '\' -ErrorAction Stop
    if ($task.Actions.Count -ne 1) { throw 'CS6_TASK_ACTION_IDENTITY_AMBIGUOUS' }
    $path=$task.Actions[0].Execute
    if ([IO.Path]::GetFileName($path) -ine 'Flash.exe' -or ![IO.File]::Exists($path)) { throw 'CS6_EXECUTABLE_IDENTITY_UNAVAILABLE' }
    $file=Read-FileIdentity $path
    $file.version=(Get-Item -LiteralPath $path).VersionInfo.FileVersion
    $file.task='FlashCS6Task';return $file
}
$mutex=$null;$before=@{};$compileStarted=$null
$compile=Join-Path $root 'scripts/compile_test.ps1'
$names=@('compiler_errors.txt','compile_output.txt','publish_done.marker','publish_error.marker','compile_state_uncertain.marker')
Save-Receipt
try {
    # No custom lease, lock deletion, binding repair, player enumeration, or host takeover.
    if ($env:CF7_FLASH_COMPILE_LEASE -or $env:CF7_FLASH_MACHINE_LEASE) {
        throw 'INHERITED_COMPILE_LEASE_NOT_ACCEPTED: invoke the dedicated runner from its authorized owner'
    }
    . (Join-Path $root 'scripts/flash-toolchain/host-binding.ps1')
    $mutex=Enter-Cf7RunnerPreparation $root -WaitSeconds $LockWaitSeconds
    $record.compiler=Read-CompilerIdentity
    $record.compile_entry_sha256=(Get-FileHash -LiteralPath $compile -Algorithm SHA256).Hash.ToLowerInvariant()
    foreach($name in $names) { $before[$name]=Read-FileIdentity (Join-Path $root ('scripts/'+$name)) }
    $compileStarted=[DateTime]::UtcNow;$record.compile_started_utc=$compileStarted.ToString('o')
    Save-Receipt
    $LASTEXITCODE=0
    # Call operator retains this PowerShell thread. The named repository mutex is
    # reentrant; compile_test retains all of its normal machine/host lock checks.
    # A second powershell process here would require a lease and would deadlock.
    & $compile -Target $target -PublishOnly -VerifySwf $swf -TimeoutSeconds $TimeoutSeconds -LockWaitSeconds $LockWaitSeconds
    $record.exit_code=$LASTEXITCODE
    if ($LASTEXITCODE -ne 0) { Set-FirstFailure ('CANONICAL_CS6_EXIT_'+$LASTEXITCODE) }
} catch {
    Set-FirstFailure $_.Exception.Message
} finally {
    $record.compile_completed_utc=[DateTime]::UtcNow.ToString('o')
    try {
        if ($mutex) {
            # Capture even failed diagnostics before releasing the same repository mutex.
            # Freshness and copy stability are separate from retaining the first failure.
            foreach($name in $names) {
                try {
                    $path=Join-Path $root ('scripts/'+$name)
                    $first=Read-FileIdentity $path
                    $entry=[ordered]@{name=$name;source=$first;before=$before[$name];copied=$false;stable=$false;fresh=$false;sha256=$null}
                    if ($first.present) {
                        $copy=Join-Path $evidence $name
                        if ([IO.File]::Exists($copy)) { throw ('EVIDENCE_ALREADY_EXISTS: '+$name) }
                        [IO.File]::Copy($path,$copy,$false)
                        $after=Read-FileIdentity $path;$copyIdentity=Read-FileIdentity $copy
                        $entry.copied=$true;$entry.sha256=$copyIdentity.sha256
                        $entry.stable=(Same-FileIdentity $first $after) -and $copyIdentity.sha256 -ceq $first.sha256
                        $entry.fresh=$null -ne $compileStarted -and
                            [DateTime]::Parse($first.mtime_utc).ToUniversalTime() -ge $compileStarted.AddSeconds(-1) -and
                            !(Same-FileIdentity $before[$name] $first)
                    }
                    $record.diagnostics+=,$entry
                    if ($name -eq 'compiler_errors.txt') {
                        $record.compiler_errors_fresh=$entry.copied -and $entry.stable -and $entry.fresh
                        if ($entry.copied) {
                            $text=[IO.File]::ReadAllText((Join-Path $evidence $name),[Text.Encoding]::UTF8)
                            $record.compiler_zero_zero=$text -match '^\s*0\s+[^,\r\n]+,\s*0\s+[^,\r\n]+\s*$'
                        }
                    }
                } catch { Set-FirstFailure ('DIAGNOSTIC_CAPTURE: '+$_.Exception.Message) }
            }
            $record.evidence_captured_under_repository_mutex=$true
            $record.swf=Read-FileIdentity $swf
            $record.uncertain_marker_present=Test-Path -LiteralPath (Join-Path $root 'scripts/compile_state_uncertain.marker')
            try {
                $afterCompiler=Read-CompilerIdentity
                $record.compiler_binding_unchanged=$record.compiler.path -ieq $afterCompiler.path -and
                    $record.compiler.sha256 -ceq $afterCompiler.sha256 -and $record.compiler.version -ceq $afterCompiler.version
                $record.compile_entry_unchanged=$record.compile_entry_sha256 -ceq (Get-FileHash -LiteralPath $compile -Algorithm SHA256).Hash.ToLowerInvariant()
            } catch { Set-FirstFailure ('POST_COMPILE_IDENTITY: '+$_.Exception.Message) }
            if (!$record.compiler_errors_fresh -or !$record.compiler_zero_zero) { Set-FirstFailure 'FRESH_STABLE_COMPILER_ZERO_ZERO_NOT_PROVEN' }
            if (!$record.swf.present -or $null -eq $compileStarted -or
                [DateTime]::Parse($record.swf.mtime_utc).ToUniversalTime() -lt $compileStarted.AddSeconds(-1)) { Set-FirstFailure 'FRESH_SWF_NOT_PROVEN' }
            if (!$record.compiler_binding_unchanged -or !$record.compile_entry_unchanged) { Set-FirstFailure 'COMPILER_IDENTITY_CHANGED_OR_UNPROVEN' }
            if ($record.uncertain_marker_present) { Set-FirstFailure 'CANONICAL_COMPILE_STATE_UNCERTAIN: preserve existing marker and inspect first failure' }
        }
        $record.status=if (!$record.first_error -and $record.exit_code -eq 0) {'COMPILED'} else {'INCONCLUSIVE'}
        Save-Receipt
    } catch {
        Set-FirstFailure ('ATOMIC_EVIDENCE_CAPTURE: '+$_.Exception.Message)
        $record.status='INCONCLUSIVE'
        try { Save-Receipt } catch { Write-Warning ('Receipt IO failed; first cause: '+$record.first_error+'; '+$_.Exception.Message) }
    } finally {
        if ($mutex) { $mutex.ReleaseMutex();$mutex.Dispose() }
    }
}
Write-Host ('[CFN503_ATOMIC_COMPILE] '+$receiptPath)
if ($record.status -ne 'COMPILED') { Write-Error -Message $record.first_error -ErrorAction Continue;exit 1 }
exit 0
