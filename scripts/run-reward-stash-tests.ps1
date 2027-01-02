[CmdletBinding()]
param([switch]$RunScale,
    [ValidateRange(1,3600)][int]$TimeoutSeconds = 240,
    [ValidateRange(0,3600)][int]$LockWaitSeconds = 300)
$ErrorActionPreference = 'Stop'
chcp.com 65001 | Out-Null
$projectDir = Split-Path -Parent $PSScriptRoot
$runnerPath = Join-Path $PSScriptRoot 'TestLoader.as'
$markerPath = Join-Path $PSScriptRoot 'testloader_scratch_inflight.marker'
$uncertainPath = Join-Path $PSScriptRoot 'compile_state_uncertain.marker'
. (Join-Path $PSScriptRoot 'test-runners/testloader-scratch-transaction.ps1')
. (Join-Path $PSScriptRoot 'flash-toolchain/host-binding.ps1')
$normalized = [IO.Path]::GetFullPath($projectDir).TrimEnd('\').ToUpperInvariant()
$sha = [Security.Cryptography.SHA256]::Create()
try { $repoHash = ([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($normalized)))).Replace('-','').Substring(0,24) }
finally { $sha.Dispose() }
$compileMutex = $null
$machineCompileMutex = $null
$activeLockMetaPath = $null
$transaction = $null
$installedHash = $null
$oldLease = $env:CF7_FLASH_COMPILE_LEASE
$oldMachineLease = $env:CF7_FLASH_MACHINE_LEASE
$runId = [Guid]::NewGuid().ToString('N')
try {
    $effectiveLockWait = if ($PSBoundParameters.ContainsKey('LockWaitSeconds')) { $LockWaitSeconds } else { Get-Cf7LockWaitSeconds -DefaultSeconds $LockWaitSeconds }
    $compileMutex = Enter-Cf7HostMutex ('Local\CF7_FlashCompile_' + $repoHash) $projectDir -WaitSeconds $effectiveLockWait
    $machineCompileMutex = Enter-Cf7HostMutex 'Local\CF7_FlashCompile_MachineGlobal' $projectDir -WaitSeconds $effectiveLockWait
    $activeLockMetaPath = Write-Cf7ActiveLockMetadata -ProjectRoot $projectDir -Operation 'reward-stash'
    if (Test-Path -LiteralPath $uncertainPath) { throw 'Inspect the previous uncertain Flash compile before retrying.' }
    $lease = 'v1:{0}:{1}:{2}' -f $repoHash, $PID, [Guid]::NewGuid().ToString('N')
    $transaction = New-Cf7TestLoaderScratchTransaction -MarkerPath $markerPath -RunnerPath $runnerPath -RepoHash $repoHash -CompileLease $lease -OwnerKind 'reward-stash'
    Assert-Cf7TestLoaderScratchReadyToInstall -Transaction $transaction
    $template = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'test-runners/reward-stash/TestLoader.as.template'))
    if ([regex]::Matches($template, '__REWARD_STASH_RUN_ID__').Count -ne 2) { throw 'Runner must bind both markers to one run ID.' }
    [IO.File]::WriteAllText($runnerPath, $template.Replace('__REWARD_STASH_RUN_ID__', $runId).Replace('__RUN_STASH_SCALE__', $RunScale.IsPresent.ToString().ToLowerInvariant()), [Text.UTF8Encoding]::new($true))
    $installedHash = (Get-FileHash -LiteralPath $runnerPath -Algorithm SHA256).Hash
    $env:CF7_FLASH_COMPILE_LEASE = $lease
    $env:CF7_FLASH_MACHINE_LEASE = $lease
    $started = [DateTime]::UtcNow
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'compile_test.ps1') -Target test -TimeoutSeconds $TimeoutSeconds
    if ($LASTEXITCODE -ne 0) { throw "Flash reward-stash compile/test failed ($LASTEXITCODE)." }
    $tracePath = Join-Path $PSScriptRoot 'flashlog.txt'
    $trace = [IO.File]::ReadAllText($tracePath)
    $start = "[CF7_REWARD_STASH_TEST_RUN] start runId=$runId"
    $end = "[CF7_REWARD_STASH_TEST_RUN] complete runId=$runId"
    if ($RunScale) {
        $scaleDeadline = [DateTime]::UtcNow.AddMinutes(10)
        $liveLog = Join-Path $env:APPDATA 'Macromedia\Flash Player\Logs\flashlog.txt'
        do {
            $liveTrace = [IO.File]::ReadAllText($liveLog)
            $begin = $liveTrace.IndexOf($start)
            if ($begin -ge 0) { $trace = $liveTrace.Substring($begin) }
            if ($trace.Contains($end)) { break }
            Start-Sleep -Milliseconds 500
        } while ([DateTime]::UtcNow -lt $scaleDeadline)
        [IO.File]::WriteAllText($tracePath, $trace, [Text.UTF8Encoding]::new($false))
        $sampleRows = [regex]::Matches($trace, '(?m)^\[STASH_SCALE\] (\{.*\})\r?$')
        if ($trace -notmatch '\[STASH_SCALE_COMPLETE\] success=true' -or $sampleRows.Count -ne 5) {
            throw 'Offline archive scale closure is incomplete.'
        }
        $sizes = @(0,64,256,1024,4096)
        for ($i = 0; $i -lt $sizes.Count; $i++) {
            $row = $sampleRows[$i].Groups[1].Value | ConvertFrom-Json
            if ($row.fixture -cne 'archive' -or $row.entries -ne $sizes[$i] -or $row.samples -ne 20 -or
                $row.submissions -ne 20 -or $row.confirmed -ne 20 -or $row.packCount -ne 20 -or
                $row.queries -ne 0 -or $row.jsonChars -le 0) {
                throw ('Incomplete archive fixture sample for size ' + $sizes[$i])
            }
        }
        $trace -split "`r?`n" | Where-Object { $_ -match 'STASH_SCALE' } | Write-Host
    }
    if ((Get-Item -LiteralPath $tracePath).LastWriteTimeUtc -lt $started -or
        [regex]::Matches($trace,[regex]::Escape($start)).Count -ne 1 -or
        [regex]::Matches($trace,[regex]::Escape($end)).Count -ne 1 -or
        $trace.IndexOf($end) -le $trace.IndexOf($start) -or
        $trace -notmatch '(?m)^RewardStashServiceTest Tests Failed: 0\r?$' -or
        $trace -notmatch '(?m)^RewardStashServiceTest Tests Passed: [1-9][0-9]*\r?$' -or
        $trace -match '\[FAIL\]') {
        [IO.File]::WriteAllText($uncertainPath, "Reward stash behavior closure missing: $runId")
        throw 'Fresh reward-stash behavior closure is missing.'
    }
    Write-Host "[OK] Reward stash AS2 behavior passed; runId=$runId"
} finally {
    if ($null -eq $oldLease) { Remove-Item Env:CF7_FLASH_COMPILE_LEASE -ErrorAction SilentlyContinue }
    else { $env:CF7_FLASH_COMPILE_LEASE = $oldLease }
    if ($null -eq $oldMachineLease) { Remove-Item Env:CF7_FLASH_MACHINE_LEASE -ErrorAction SilentlyContinue }
    else { $env:CF7_FLASH_MACHINE_LEASE = $oldMachineLease }
    try {
        if ($transaction -and $installedHash) { Restore-Cf7TestLoaderScratchTransaction -Transaction $transaction -InstalledHash $installedHash }
    } finally {
        if ($activeLockMetaPath) { Clear-Cf7ActiveLockMetadata -MetadataPath $activeLockMetaPath }
        if ($machineCompileMutex) { $machineCompileMutex.ReleaseMutex(); $machineCompileMutex.Dispose() }
        if ($compileMutex) { $compileMutex.ReleaseMutex(); $compileMutex.Dispose() }
    }
}
