[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$GameRepo,
    [Parameter(Mandatory=$true)][string]$OutputDir,
    [switch]$RunNative,
    [ValidateRange(1,3600)][int]$TimeoutSeconds=600
)
$ErrorActionPreference='Stop'
$baseline='7ecf4872aba7fe6f4a1333c6ab707042e0e33e1e'
$GameRepo=(Resolve-Path -LiteralPath $GameRepo).Path
$runner=Join-Path $GameRepo 'scripts/test-runners/run-focused-testloader.ps1'
$paths=@(
 'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/TacticalAimController.as',
 'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/WeaponFireCore.as',
 'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/GunPoseMath.as',
 'scripts/类定义/org/flashNight/arki/unit/UnitUtil.as',
 'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Collider/AABBCollider.as',
 'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Movement/LinearBulletMovement.as',
 'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Chain/ChainGroup.as',
 'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Lifecycle/NormalBulletLifecycle.as'
)
& git -C $GameRepo diff --quiet $baseline -- @paths
if ($LASTEXITCODE -ne 0) {throw 'Production inputs differ from frozen baseline; re-audit before native run.'}
$mapping=@(
 @{name='Aim525Geometry.as';relative='scripts/类定义/org/flashNight/research/cfn525/Aim525Geometry.as'},
 @{name='AimNativeFixture.as';relative='scripts/类定义/org/flashNight/research/cfn525/AimNativeFixture.as'},
 @{name='TestLoader.as.template';relative='scripts/test-runners/cfn525-aim-research/TestLoader.as.template'}
)
foreach($item in $mapping) {
 $item.source=Join-Path $PSScriptRoot $item.name
 $item.target=Join-Path $GameRepo $item.relative
 $bytes=[IO.File]::ReadAllBytes($item.source)
 if($bytes.Length -lt 6 -or $bytes[0] -ne 239 -or $bytes[1] -ne 187 -or $bytes[2] -ne 191 `
   -or ($bytes[3] -eq 239 -and $bytes[4] -eq 187 -and $bytes[5] -eq 191)) {throw "Invalid AS2 BOM: $($item.name)"}
 if(Test-Path -LiteralPath $item.target) {throw "Refusing to overwrite existing fixture: $($item.target)"}
 $item.sha256=(Get-FileHash -LiteralPath $item.source -Algorithm SHA256).Hash
}
if(-not $RunNative) {
 [ordered]@{status='PLAN_ONLY';baseline=$baseline;native_status='NOT_RUN';new_test_files=$mapping;runner=$runner} | ConvertTo-Json -Depth 6
 return
}
chcp.com 65001 | Out-Null
if(Test-Path -LiteralPath $OutputDir) {throw 'OutputDir must be fresh; retain earlier receipts.'}
[void][IO.Directory]::CreateDirectory($OutputDir)
$OutputDir=(Resolve-Path -LiteralPath $OutputDir).Path
$entry=Join-Path $GameRepo 'scripts/TestLoader.as'
$before=(Get-FileHash -LiteralPath $entry -Algorithm SHA256).Hash
$created=@();$started=[DateTime]::UtcNow;$nativeExit=1;$focusedReturned=$false
$recoveryRoot=Join-Path $GameRepo 'tmp/focused-testloader-recovery'
$knownRecovery=@{}
if(Test-Path -LiteralPath $recoveryRoot) {
 foreach($directory in Get-ChildItem -LiteralPath $recoveryRoot -Directory) {$knownRecovery[$directory.Name]=$true}
}
$consolePath=Join-Path $OutputDir 'focused-invocation.txt'
$consoleWriter=$null
# Existing target helper is read-only. Its URI format uses Flash's drive separator.
. (Join-Path $GameRepo 'scripts/flash-toolchain/compile-target.ps1')
$expectedTarget=ConvertTo-Cf7DocumentUri ([IO.Path]::GetFullPath((Join-Path $GameRepo 'scripts/TestLoader/TestLoader.xfl')))
[IO.File]::WriteAllText((Join-Path $OutputDir 'installation.json'),(@{baseline=$baseline;utc=$started.ToString('o');mapping=$mapping;testloader_before=$before}|ConvertTo-Json -Depth 7),[Text.UTF8Encoding]::new($false))
try {
 foreach($item in $mapping) {
  [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($item.target))
  [IO.File]::Copy($item.source,$item.target,$false)
  $created+=,$item
 }
 $run=@{
  DomainId='cfn525-aim-research'
  TemplateRelativePath=$mapping[2].relative
  SuiteRelativePaths=@($mapping[1].relative)
  SuiteFqns=@('org.flashNight.research.cfn525.AimNativeFixture')
  AdditionalAsRelativePaths=@($mapping[0].relative)
  ExpectedTracePatterns=@('(?m)^AimNativeFixture Checks Passed: [1-9][0-9]*\r?$', '(?m)^AimNativeFixture Checks Failed: 0\r?$', '(?m)^\[CFN525_BENCH\] workload=worst-fallback repeat=7 order=BA policy=2 baselineMs=[^\r\n]+\r?$', '(?m)^\[CFN525_MUZZLE\] ')
  SuccessSummary='CFN525 isolated real MovieClip geometry, muzzle and path probes; not gameplay acceptance'
  AsyncBehaviorTimeoutSeconds=180
  TimeoutSeconds=$TimeoutSeconds
 }
 $consoleWriter=[IO.StreamWriter]::new($consolePath,$false,[Text.UTF8Encoding]::new($false))
 try {
  # Private output from this invocation, not a copy of a mutable public log.
  & $runner @run 6>&1 | ForEach-Object {
   $line=[string]$_;$consoleWriter.WriteLine($line);Write-Host $line
  }
  $focusedReturned=$true
 } finally {$consoleWriter.Dispose();$consoleWriter=$null}
 $nativeExit=$LASTEXITCODE
 if($nativeExit -ne 0){throw "Focused runner failed: $nativeExit"}
} finally {
 # The focused runner has released its locks. Archive only uniquely bound immutable
 # dispatch data as identified evidence. The new domain has no locked trace/SWF export.
 $dispatchCandidates=@();$focusedRunId=$null;$dispatchBinding='NOT_BOUND';$dispatchHash=$null
 if(Test-Path -LiteralPath $recoveryRoot) {
  foreach($directory in Get-ChildItem -LiteralPath $recoveryRoot -Directory) {
   if($knownRecovery.ContainsKey($directory.Name) -or $directory.Name -cnotmatch '^[0-9a-f]{32}$'){continue}
   $dispatchPath=Join-Path $directory.FullName 'compile-dispatch.json'
   if(-not (Test-Path -LiteralPath $dispatchPath)){continue}
   try {
    $dispatchBytes=[IO.File]::ReadAllBytes($dispatchPath)
    $dispatch=([Text.Encoding]::UTF8.GetString($dispatchBytes)|ConvertFrom-Json)
    if([int]$dispatch.ownerPid -eq $PID -and $dispatch.runId -ceq $directory.Name `
      -and $dispatch.target -ceq $expectedTarget -and $dispatch.request `
      -and (Get-Item -LiteralPath $dispatchPath).LastWriteTimeUtc -ge $started.AddSeconds(-1)) {
     $dispatchCandidates+=,@{record=$dispatch;bytes=$dispatchBytes}
    }
   } catch {Write-Warning "Unusable dispatch record preserved: $dispatchPath"}
  }
 }
 if($dispatchCandidates.Count -eq 1) {
  $focusedRunId=$dispatchCandidates[0].record.runId
  $archive=Join-Path $OutputDir 'compile-dispatch.json'
  [IO.File]::WriteAllBytes($archive,$dispatchCandidates[0].bytes)
  $dispatchHash=(Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash
  $dispatchBinding='BOUND_DISPATCH_ONLY'
 } elseif($dispatchCandidates.Count -gt 1) {$dispatchBinding='AMBIGUOUS_DISPATCH'}
 # Optional forensic copies cannot prove which compile produced these bytes.
 $unverifiedDir=Join-Path $OutputDir 'unverified-public'
 [void][IO.Directory]::CreateDirectory($unverifiedDir)
 $publicCopies=@()
 foreach($name in @('flashlog.txt','compile_output.txt','compiler_errors.txt','TestLoader.swf')) {
  $file=Join-Path $GameRepo ('scripts/'+$name)
  if(Test-Path -LiteralPath $file) {
   try {
    $destination=Join-Path $unverifiedDir $name
    Copy-Item -LiteralPath $file -Destination $destination
    $publicCopies+=,@{name=$name;sha256=(Get-FileHash -LiteralPath $destination -Algorithm SHA256).Hash;binding='UNVERIFIED_POST_LOCK_COPY'}
   } catch {Write-Warning "Unverified public copy unavailable: $name"}
  }
 }
 $restored=(Get-FileHash -LiteralPath $entry -Algorithm SHA256).Hash -eq $before
 $uncertain=(Test-Path -LiteralPath (Join-Path $GameRepo 'scripts/compile_state_uncertain.marker')) -or
  (Test-Path -LiteralPath (Join-Path $GameRepo 'scripts/testloader_scratch_inflight.marker'))
 $removed=@()
 if($restored -and -not $uncertain) {
  foreach($item in $created) {
   if((Get-FileHash -LiteralPath $item.target -Algorithm SHA256).Hash -ne $item.sha256){throw "Fixture changed concurrently; preserved: $($item.target)"}
   [IO.File]::Delete($item.target);$removed+=,$item.relative
  }
 }
 [IO.File]::WriteAllText((Join-Path $OutputDir 'run-receipt.json'),(@{exit_code=$nativeExit;focused_call_returned=$focusedReturned;focused_run_id=$focusedRunId;dispatch_binding=$dispatchBinding;dispatch_sha256=$dispatchHash;artifact_binding='UNVERIFIED_POST_LOCK_COPY';native_pass_eligible=$false;public_copies=$publicCopies;testloader_hash_matches_before_after_return=$restored;uncertain=$uncertain;removed_test_files=$removed;game_e2e='NOT_RUN';actual_m134='NOT_RUN';production_changes=$false}|ConvertTo-Json -Depth 6),[Text.UTF8Encoding]::new($false))
 if(-not $restored -or $uncertain){Write-Warning 'Preserved owned fixture sources. Follow existing recovery protocol; do not delete locks or uncertainty markers.'}
}
if($nativeExit -ne 0){exit $nativeExit}
Write-Warning 'Focused invocation returned, but trace/SWF archive is unverified after lock release. Native acceptance remains blocked.'
exit 2
