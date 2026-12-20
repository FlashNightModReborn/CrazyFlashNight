[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$Repo,
    [Parameter(Mandatory=$true)][string]$Out,
    [ValidateSet('Prepare','Run')][string]$Mode='Prepare',
    [ValidateRange(30,3600)][int]$TimeoutSeconds=900
)
$ErrorActionPreference='Stop'
chcp.com 65001 | Out-Null

# This wrapper owns only four new test files. The existing focused runner owns
# TestLoader scratch, CS6 GUI, process ownership and both compile locks. We do
# not modify its allowlists, remove markers, stop players, or bypass compilation.
$repoPath=[IO.Path]::GetFullPath((Resolve-Path -LiteralPath $Repo).Path)
$payloadPath=$PSScriptRoot
$manifest=Get-Content -LiteralPath (Join-Path $payloadPath 'source-manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$runner=Join-Path $repoPath 'scripts/test-runners/run-focused-testloader.ps1'
if (!(Test-Path -LiteralPath $runner)) { throw 'Existing focused TestLoader runner is missing.' }
$head=(& git -C $repoPath rev-parse HEAD).Trim()
if ($LASTEXITCODE -ne 0) { throw 'Cannot resolve checkout HEAD.' }
$tree=(& git -C $repoPath rev-parse 'HEAD^{tree}').Trim()
if ($LASTEXITCODE -ne 0) { throw 'Cannot resolve checkout tree.' }

foreach ($entry in $manifest.sources.PSObject.Properties) {
    $path=Join-Path $repoPath $entry.Name
    if (!(Test-Path -LiteralPath $path)) { throw "Frozen source missing: $($entry.Name)" }
    # Normalize CRLF only, preserving BOM and every other source byte. Windows
    # checkout EOL differences do not silently invalidate identical Git sources.
    $sourceText=[Text.Encoding]::UTF8.GetString([IO.File]::ReadAllBytes($path)).Replace("`r`n","`n")
    $hasher=[Security.Cryptography.SHA256]::Create()
    try { $actual=[BitConverter]::ToString($hasher.ComputeHash([Text.Encoding]::UTF8.GetBytes($sourceText))).Replace('-','').ToLowerInvariant() }
    finally { $hasher.Dispose() }
    if ($actual -cne [string]$entry.Value) { throw "Frozen source differs: $($entry.Name). Rebase/review the fixture; do not silently approve a new baseline." }
}

function Assert-OneBom([byte[]]$Bytes,[string]$Name) {
    if ($Bytes.Length -lt 3 -or $Bytes[0] -ne 239 -or $Bytes[1] -ne 187 -or $Bytes[2] -ne 191) {
        throw "UTF-8 BOM missing: $Name"
    }
    if ($Bytes.Length -ge 6 -and $Bytes[3] -eq 239 -and $Bytes[4] -eq 187 -and $Bytes[5] -eq 191) {
        throw "Duplicate BOM: $Name"
    }
}
$files=@(
    @{Payload='CFN489NativeTest.as'; Relative='scripts/类定义/org/flashNight/dev/CFN489NativeTest.as'},
    @{Payload='CFN489StaticKernel.as'; Relative='scripts/类定义/org/flashNight/dev/CFN489StaticKernel.as'},
    @{Payload='CFN489SweepKernel.as'; Relative='scripts/类定义/org/flashNight/dev/CFN489SweepKernel.as'},
    @{Payload='TestLoader.as.template'; Relative='scripts/test-runners/chain-ballistics-489/TestLoader.as.template'}
)
$allowedTestPaths=@($files | ForEach-Object { $_.Relative })
$changedSources=@(& git -c core.quotepath=false -C $repoPath diff --name-only $manifest.frozen_commit -- scripts data/items agentsDoc AGENTS.md)
if ($LASTEXITCODE -ne 0) { throw 'Cannot compare source closure against frozen commit.' }
foreach ($changed in $changedSources) {
    if ($allowedTestPaths -cnotcontains $changed) { throw "Production/test-policy source differs from frozen baseline: $changed" }
}
# Check every input and destination before installing the first file.
foreach ($file in $files) {
    $source=Join-Path $payloadPath $file.Payload
    Assert-OneBom ([IO.File]::ReadAllBytes($source)) $file.Payload
    $destination=Join-Path $repoPath $file.Relative
    if ((Test-Path -LiteralPath $destination) -and
        ((Get-FileHash -LiteralPath $destination -Algorithm SHA256).Hash -cne
         (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash)) {
        throw "Protecting existing differing test file: $destination"
    }
}
$installed=@()
foreach ($file in $files) {
    $source=Join-Path $payloadPath $file.Payload
    $bytes=[IO.File]::ReadAllBytes($source)
    Assert-OneBom $bytes $file.Payload
    $expected=(Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash
    $destination=Join-Path $repoPath $file.Relative
    if (Test-Path -LiteralPath $destination) {
        if ((Get-FileHash -LiteralPath $destination -Algorithm SHA256).Hash -cne $expected) {
            throw "Protecting existing differing test file: $destination"
        }
        $created=$false
    } else {
        [IO.Directory]::CreateDirectory((Split-Path -Parent $destination)) | Out-Null
        # CreateNew also refuses a race with another writer.
        $stream=[IO.File]::Open($destination,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::Read)
        try { $stream.Write($bytes,0,$bytes.Length); $stream.Flush($true) }
        finally { $stream.Dispose() }
        $created=$true
    }
    $installed+=@{path=$file.Relative;sha256=$expected.ToLowerInvariant();created=$created}
}

$stamp=[DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ')+'-'+[Guid]::NewGuid().ToString('N').Substring(0,8)
$outPath=[IO.Path]::GetFullPath((Join-Path $Out $stamp))
[IO.Directory]::CreateDirectory($outPath) | Out-Null
$receipt=[ordered]@{
    schema=1; work_order='CFN-489-CHAIN-BALLISTICS-PRO-R0R5'; suite='CFN489NativeTest';
    frozen_commit=$manifest.frozen_commit; frozen_tree=$manifest.frozen_tree;
    checkout_commit=$head; checkout_tree=$tree; source_hashes_verified=$true;
    compile='NOT_RUN'; behavior='NOT_RUN'; mode=$Mode; run_id=$null;
    cs6_version='UNOBSERVED'; fp20_version='UNOBSERVED'; runtime_version='UNOBSERVED'; player_type='UNOBSERVED';
    started_utc=[DateTime]::UtcNow.ToString('o'); finished_utc=$null;
    installed=$installed; artifacts=@(); tests_passed=$null; tests_failed=$null;
    native_bridge='NOT_TESTED'; whole_frame_performance='NOT_TESTED'; gc='UNOBSERVED';
    sweep_index_native='NOT_RUN'; save_writes='NONE'; production_changes='NONE';
    runner_exit_code=$null; error=$null
}
function Save-Receipt {
    [IO.File]::WriteAllText((Join-Path $outPath 'receipt.json'),
        ($receipt | ConvertTo-Json -Depth 12),[Text.UTF8Encoding]::new($false))
}
Save-Receipt
if ($Mode -eq 'Prepare') {
    $receipt.finished_utc=[DateTime]::UtcNow.ToString('o')
    Save-Receipt
    Write-Host "Prepared isolated test-only paths; CS6/FP20 NOT_RUN. Receipt: $outPath"
    Write-Host 'To execute, rerun this exact wrapper with -Mode Run after reading the current repository CS6/test rules.'
    exit 0
}

$run=@{
    DomainId='chain-ballistics-489'
    TemplateRelativePath='scripts/test-runners/chain-ballistics-489/TestLoader.as.template'
    SuiteRelativePaths=@('scripts/类定义/org/flashNight/dev/CFN489NativeTest.as')
    SuiteFqns=@('org.flashNight.dev.CFN489NativeTest')
    AdditionalAsRelativePaths=@('scripts/类定义/org/flashNight/dev/CFN489StaticKernel.as','scripts/类定义/org/flashNight/dev/CFN489SweepKernel.as')+@($manifest.as_paths)
    ExpectedTracePatterns=@(
        '(?m)^CFN489NativeTest Tests Passed: [1-9][0-9]*\r?$',
        '(?m)^CFN489NativeTest Tests Failed: 0\r?$',
        '(?m)^\[CFN489_SUITE\] rows=[1-9][0-9]* results=[1-9][0-9]* perf=[1-9][0-9]*\r?$'
    )
    SuccessSummary='CFN-489 E1-E4 production-path fixture, event accounting and static geometry-kernel timing'
    TimeoutSeconds=$TimeoutSeconds
    AsyncBehaviorTimeoutSeconds=300
}
$exitCode=1
try {
    # No SkipCompile, AutoStopReadOnlyPlayer or OwnedReadOnlyHost: this new domain
    # has not been added to the closed native-host ownership allowlist.
    & $runner @run *>&1 | Tee-Object -FilePath (Join-Path $outPath 'runner-output.txt')
    $exitCode=$LASTEXITCODE
    if ($null -eq $exitCode) { $exitCode=0 }
    $receipt.runner_exit_code=$exitCode
    if ($exitCode -ne 0) { throw "Focused runner returned $exitCode" }
    $tracePath=Join-Path $repoPath 'scripts/flashlog.txt'
    $raw=[IO.File]::ReadAllText($tracePath,[Text.Encoding]::UTF8)
    $start=[regex]::Matches($raw,'(?m)^FocusedTestRunId chain-ballistics-489 Start: ([0-9a-f]{32})\r?$')
    if ($start.Count -ne 1) { throw 'Missing or ambiguous fresh focused Start marker.' }
    $runId=$start[0].Groups[1].Value
    $complete=[regex]::Matches($raw,'(?m)^FocusedTestRunId chain-ballistics-489 Complete: '+[regex]::Escape($runId)+'\r?$')
    if ($complete.Count -ne 1) { throw 'Missing or ambiguous matching Complete marker.' }
    $pass=[regex]::Match($raw,'(?m)^CFN489NativeTest Tests Passed: ([1-9][0-9]*)\r?$')
    $fail=[regex]::Match($raw,'(?m)^CFN489NativeTest Tests Failed: (0)\r?$')
    if (!$pass.Success -or !$fail.Success) { throw 'Fresh test summary is not a passing suite.' }
    $receipt.run_id=$runId
    $receipt.tests_passed=[int]$pass.Groups[1].Value; $receipt.tests_failed=0
    if ($complete[0].Index -le $start[0].Index) { throw 'Complete precedes Start.' }
    $body=$raw.Substring($start[0].Index,$complete[0].Index-$start[0].Index)
    $jsonMatches=[regex]::Matches($body,'(?m)^\[CFN489_(ROW|RESULT|PERF)\] (\{[^\r\n]+\})\r?$')
    $jsonLines=[Collections.Generic.List[string]]::new()
    $counts=@{ROW=0;RESULT=0;PERF=0}
    $runtimeVersion=$null; $playerType=$null
    foreach ($match in $jsonMatches) {
        $tag=$match.Groups[1].Value
        $json=$match.Groups[2].Value
        $record=$json | ConvertFrom-Json
        if ($record.schema -ne 1 -or $record.run_id -cne $runId -or
            $record.suite -cne 'CFN489NativeTest' -or $record.backend -cne 'AVM1') {
            throw 'Invalid or mixed JSON trace identity/schema.'
        }
        if ($tag -eq 'RESULT' -and ($record.passed -isnot [bool] -or !$record.passed)) {
            throw 'JSON RESULT contains a failed or malformed assertion.'
        }
        if ($null -eq $runtimeVersion) {
            $runtimeVersion=[string]$record.runtime_version; $playerType=[string]$record.player_type
        } elseif ($runtimeVersion -cne [string]$record.runtime_version -or $playerType -cne [string]$record.player_type) {
            throw 'Runtime identity changes inside one focused block.'
        }
        $counts[$tag]++
        $jsonLines.Add('{"tag":"'+$tag+'","row":'+$json+'}')
    }
    $summary=[regex]::Match($body,'(?m)^\[CFN489_SUITE\] rows=([0-9]+) results=([0-9]+) perf=([0-9]+)\r?$')
    if (!$summary.Success -or $counts.ROW -lt 1 -or $counts.RESULT -lt 1 -or $counts.PERF -ne 360 -or
        $counts.ROW -ne [int]$summary.Groups[1].Value -or
        $counts.RESULT -ne [int]$summary.Groups[2].Value -or
        $counts.PERF -ne [int]$summary.Groups[3].Value -or $counts.RESULT -ne $receipt.tests_passed) {
        throw 'JSON record counts disagree with the suite summary or planned 360 timing samples.'
    }
    [IO.File]::WriteAllLines((Join-Path $outPath 'observations.jsonl'),$jsonLines,[Text.UTF8Encoding]::new($false))
    $receipt.trace_json_records=$counts
    $receipt.runtime_version=$runtimeVersion
    $receipt.player_type=$playerType
    if ($receipt.runtime_version -match '^[A-Z]+ 20,') { $receipt.fp20_version=$receipt.runtime_version }
    else { $receipt.fp20_version='NOT_FP20: '+$receipt.runtime_version }
    # The existing focused runner itself requires fresh Compiler 0/0, this exact
    # run ID, suite behavior and transaction cleanup before returning success.
    $receipt.compile='PASS_FOCUSED_RUNNER'; $receipt.behavior='PASS_FOCUSED_RUNNER'
    $receipt.sweep_index_native='PASS_FOCUSED_KERNEL_ONLY'
} catch {
    $receipt.error=$_.Exception.Message
    $receipt.compile='UNKNOWN_OR_FAILED'; $receipt.behavior='UNKNOWN_OR_FAILED'
    $exitCode=1
} finally {
    foreach ($name in @('flashlog.txt','compile_output.txt','compiler_errors.txt')) {
        $source=Join-Path $repoPath ('scripts/'+$name)
        if (Test-Path -LiteralPath $source) {
            $destination=Join-Path $outPath $name
            Copy-Item -LiteralPath $source -Destination $destination
            $item=Get-Item -LiteralPath $source
            $receipt.artifacts+=@{name=$name;sha256=(Get-FileHash -LiteralPath $destination -Algorithm SHA256).Hash.ToLowerInvariant();source_mtime_utc=$item.LastWriteTimeUtc.ToString('o')}
        }
    }
    $receipt.finished_utc=[DateTime]::UtcNow.ToString('o')
    Save-Receipt
    # Preserve runner markers and the exact installed payload on unknown results.
    # Never delete its lock/scratch backup or try to stop an unknown CS6/Player.
}
Write-Host "CFN-489 native receipt: $outPath"
if ($exitCode -ne 0) { Write-Error $receipt.error }
exit $exitCode
