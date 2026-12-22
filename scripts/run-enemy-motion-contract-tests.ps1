[CmdletBinding()]
param(
    [ValidateSet('contract','performance','integration')][string]$Mode='contract',
    [ValidateSet('candidate','baseline','local-guard')][string]$Variant='candidate',
    [ValidateRange(1,2147483647)][int]$Seed=521,
    [ValidateRange(1,3600)][int]$TimeoutSeconds=600,
    [switch]$PrepareOnly,
    [string]$ActorName,
    [switch]$MaterializeXfl
)
$ErrorActionPreference='Stop'
if ($env:OS -eq 'Windows_NT') { & chcp.com 65001 | Out-Null }
$projectDir=Split-Path -Parent $PSScriptRoot
$nativeDir=Join-Path $projectDir 'tools/enemy-motion/native'
$prepareArgs=@('--repo',$projectDir,'--mode',$Mode,'--variant',$Variant,'--seed',[string]$Seed)
if ($MaterializeXfl) { $prepareArgs+=@('--materialize-xfl','true') }
if (![string]::IsNullOrWhiteSpace($ActorName)) { $prepareArgs+=@('--actor',$ActorName) }
$preparedText=& node (Join-Path $nativeDir 'prepare.cjs') @prepareArgs
if ($LASTEXITCODE -ne 0) { throw 'Enemy-motion native preparation failed.' }
$prepared=($preparedText -join "`n") | ConvertFrom-Json
$manifestPath=[string]$prepared.manifestPath
$manifest=Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
$directory=Split-Path -Parent $manifestPath
& node (Join-Path $nativeDir 'verify.cjs') --repo $projectDir --manifest $manifestPath --inputs-only true
if ($LASTEXITCODE -ne 0) { throw 'Prepared input identity validation failed.' }
if ($PrepareOnly) { Write-Host ('PREPARED_NOT_RUN: '+$manifestPath); return }
if ($Mode -eq 'integration') { throw ('Integration overlay prepared, native/Host journey NOT_RUN. See native/README.md: '+$manifestPath) }
if (@($manifest.missingPrerequisites).Count -ne 0) { throw 'Canonical TestLoader XFL prerequisites are missing.' }
if ($env:OS -ne 'Windows_NT') { throw 'Real CS6/FP20 needs the authorized Windows machine. Native NOT_RUN.' }

function Get-OptionalSha([string]$Path) {
    if (Test-Path -LiteralPath $Path) { return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant() }
    return $null
}
$scratch=Join-Path $PSScriptRoot 'TestLoader.as'
$beforeScratch=Get-OptionalSha $scratch
$started=[DateTime]::UtcNow
$focusedSucceeded=$false
try {
    # Reuse the existing machine/repository mutex, durable backup+inflight marker,
    # exact child lease and byte-exact restoration. No new auto-stop exemption.
    & (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') `
        -DomainId 'enemy-motion-contract' -TemplateRelativePath ([string]$manifest.template.path) `
        -SuiteRelativePaths @('scripts/类定义/org/flashNight/arki/spatial/move/EnemyMotionTest.as') `
        -SuiteFqns @('org.flashNight.arki.spatial.move.EnemyMotionTest') `
        -AdditionalAsRelativePaths @('scripts/类定义/org/flashNight/arki/spatial/move/GroundTargetMotion.as','scripts/类定义/org/flashNight/neur/Server/CombatMotionTelemetry.as') `
        -CompileTargetRelativePath ([string]$manifest.loaderXfl.target) -CompileSwfRelativePath ([string]$manifest.loaderXfl.swf) `
        -ExpectedTracePatterns @('(?m)^EnemyMotionTest Tests Passed: [1-9][0-9]*\r?$','(?m)^EnemyMotionTest Tests Failed: 0\r?$') `
        -SuccessSummary 'Isolated native enemy motion contracts; authored asset/Host journey is separate' `
        -TimeoutSeconds $TimeoutSeconds -AsyncBehaviorTimeoutSeconds 90
    $focusedSucceeded=$true
    $afterScratch=Get-OptionalSha $scratch
    if ($beforeScratch -cne $afterScratch) { throw 'TestLoader scratch was not byte-exactly restored.' }
    $artifacts=@{}
    foreach ($pair in @(@('trace','flashlog.txt'),@('compiler','compiler_errors.txt'),@('output','compile_output.txt'),@('swf','TestLoader.swf'))) {
        $source=if ($pair[0] -eq 'swf') { Join-Path $projectDir ([string]$manifest.loaderXfl.swf) } else { Join-Path $PSScriptRoot $pair[1] }
        if (!(Test-Path -LiteralPath $source)) { throw ('Missing native artifact: '+$source) }
        $item=Get-Item -LiteralPath $source
        if ($item.LastWriteTimeUtc -lt $started.AddSeconds(-1)) { throw ('Stale native artifact: '+$source) }
        $destination=Join-Path $directory $pair[1]
        if ([IO.Path]::GetFullPath($source) -cne [IO.Path]::GetFullPath($destination)) { Copy-Item -LiteralPath $source -Destination $destination }
        $artifacts[$pair[0]]=@{path=$pair[1];sha256=(Get-FileHash -LiteralPath $destination -Algorithm SHA256).Hash.ToLowerInvariant();sourceModifiedUtc=$item.LastWriteTimeUtc.ToString('o')}
    }
    $trace=Get-Content -LiteralPath (Join-Path $directory 'flashlog.txt') -Raw -Encoding UTF8
    $match=[regex]::Matches($trace,'(?m)^FocusedTestRunId enemy-motion-contract Start: ([a-f0-9]{32})\r?$')
    if ($match.Count -ne 1) { throw 'Missing/duplicate focused run identity.' }
    $receipt=@{schema='enemy-motion-native-execution/v1';runId=$manifest.runId;inputDigest=$manifest.inputDigest;
        focusedRunId=$match[0].Groups[1].Value;focusedRunnerCompleted=$focusedSucceeded;scratchRestored=$true;
        scratchBefore=$beforeScratch;scratchAfter=$afterScratch;freshEvidence=$true;startedUtc=$started.ToString('o');
        completedUtc=[DateTime]::UtcNow.ToString('o');artifacts=$artifacts}
    $receiptPath=Join-Path $directory 'execution-receipt.json'
    [IO.File]::WriteAllText($receiptPath,($receipt | ConvertTo-Json -Depth 8),[Text.UTF8Encoding]::new($false))
    & node (Join-Path $nativeDir 'verify.cjs') --repo $projectDir --manifest $manifestPath `
        --trace (Join-Path $directory 'flashlog.txt') --receipt $receiptPath --out (Join-Path $directory 'native-result.json')
    if ($LASTEXITCODE -ne 0) {
        # Keep the original verifier reason (for example, CS6 TestMovie reports 11.2).
        $verifierResult=Join-Path $directory 'native-result.json'
        if (Test-Path -LiteralPath $verifierResult) {
            $reason=(Get-Content -LiteralPath $verifierResult -Raw -Encoding UTF8 | ConvertFrom-Json).error
            if ($reason) { throw ([string]$reason) }
        }
        throw 'Native evidence was not accepted. See native-result.json.'
    }
} catch {
    $failure=@{schema='enemy-motion-native-result/v1';status='FAIL';nativeStatus='NOT_ACCEPTED';runId=$manifest.runId;
        inputDigest=$manifest.inputDigest;focusedRunnerCompleted=$focusedSucceeded;error=[string]$_;
        recovery='Preserve compile/scratch markers; use the existing focused-runner recovery protocol.'}
    [IO.File]::WriteAllText((Join-Path $directory 'native-result.json'),($failure | ConvertTo-Json -Depth 5),[Text.UTF8Encoding]::new($false))
    throw
}
