[CmdletBinding()]
param(
    [switch]$Build,
    [string[]]$Project = @(),
    [string]$EvidenceDirectory = '',
    [ValidateRange(1, 3600)][int]$TimeoutSeconds = 240
)
# Candidate-only helper. It delegates all CS6 locking and compilation to the existing toolchain.
# No official runtime copying, main compilation, test-slot mutation, or automatic rollback occurs here.
$ErrorActionPreference = 'Stop'
$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../..'))
$closure = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'swf-closure.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$targets = @($closure.asset_targets)
if ($Project.Count -gt 0) {
    $known = @($targets | ForEach-Object { $_.source_project })
    foreach ($name in $Project) { if ($name -cnotin $known) { throw "Unknown closure source project: $name" } }
    $targets = @($targets | Where-Object { $_.source_project -cin $Project })
}
foreach ($target in $targets) {
    if ($target.actual_output -cne $target.verify_swf) { throw 'Closure output/VerifySwf mismatch' }
    foreach ($source in $target.source_files) {
        $actual = (Get-FileHash -LiteralPath (Join-Path $repo $source.path) -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($actual -cne $source.candidate_sha256) { throw "Reviewed candidate source hash changed: $($source.path)" }
    }
    if ($target.publish_settings_sha256) {
        $actual = (Get-FileHash -LiteralPath (Join-Path $repo $target.publish_settings) -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($actual -cne $target.publish_settings_sha256) { throw "Publish profile changed: $($target.publish_settings)" }
    }
    Write-Host ($target.compile_command -replace ' -TimeoutSeconds 240$', " -TimeoutSeconds $TimeoutSeconds")
}
Write-Host $closure.logic_artifact_set.plan_command
Write-Host 'The logic artifact set must be built by its existing coordinated publisher, then combined with all 40 asset outputs before the game matrix.'
if (-not $Build) { Write-Host 'PLAN ONLY: no compiler or player was launched.'; return }
$branch = (& git -C $repo symbolic-ref --quiet --short HEAD)
if ($branch -in @('main','master')) { throw 'Build only in the isolated candidate checkout, not the main checkout.' }
$head = (& git -C $repo rev-parse HEAD).Trim()
if ($LASTEXITCODE -ne 0) { throw 'Cannot identify candidate Git HEAD' }
& git -C $repo merge-base --is-ancestor $closure.frozen_main $head
if ($LASTEXITCODE -ne 0) { throw 'Frozen baseline is not an ancestor of the candidate checkout' }
if (-not $EvidenceDirectory) {
    $EvidenceDirectory = Join-Path $repo ('tmp/cfn438/native-build/' + [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ'))
}
$EvidenceDirectory = [IO.Path]::GetFullPath($EvidenceDirectory)
if (Test-Path -LiteralPath $EvidenceDirectory) { throw 'EvidenceDirectory already exists; choose a new per-run directory.' }
[void][IO.Directory]::CreateDirectory($EvidenceDirectory)
$receipt = [ordered]@{ schema='cfn438.native-build-receipt.v1'; candidate_head=$head; frozen_main=$closure.frozen_main;
    closure_sha256=(Get-FileHash -LiteralPath (Join-Path $PSScriptRoot 'swf-closure.json') -Algorithm SHA256).Hash.ToLowerInvariant();
    started_utc=[DateTime]::UtcNow.ToString('o'); evidence_level='candidate_build_attempt';
    production_promotion=$false; native_executed=$false; timeout_seconds=$TimeoutSeconds; targets=@() }
$receiptPath = Join-Path $EvidenceDirectory 'receipt.json'
Push-Location $repo
try {
    foreach ($target in $targets) {
        $output = Join-Path $repo $target.actual_output
        $row = [ordered]@{ source_project=$target.source_project; compile_target=$target.compile_target; output=$target.actual_output;
            source_files=$target.source_files; before_sha256=$null; after_sha256=$null; before_backup=$null; compiler_exit=$null; compile_status='attempting'; native_status='pending' }
        if (Test-Path -LiteralPath $output -PathType Leaf) {
            $backup = Join-Path $EvidenceDirectory ('before/' + $target.actual_output)
            [void][IO.Directory]::CreateDirectory((Split-Path -Parent $backup))
            Copy-Item -LiteralPath $output -Destination $backup
            $row.before_sha256 = (Get-FileHash -LiteralPath $backup -Algorithm SHA256).Hash.ToLowerInvariant()
            $row.before_backup = $backup
            if ((Get-FileHash -LiteralPath $output -Algorithm SHA256).Hash.ToLowerInvariant() -cne $row.before_sha256) { throw 'Backup verification failed' }
        }
        $receipt.targets += $row
        $receipt | ConvertTo-Json -Depth 12 | Set-Content -LiteralPath $receiptPath -Encoding UTF8
        $logName = ([IO.Path]::GetFileNameWithoutExtension($target.actual_output) + '.compile.log')
        & powershell -NoProfile -ExecutionPolicy Bypass -File scripts/compile_test.ps1 `
            -Target $target.compile_target -PublishOnly -VerifySwf $target.verify_swf -TimeoutSeconds $TimeoutSeconds `
            2>&1 | Tee-Object -FilePath (Join-Path $EvidenceDirectory $logName)
        $row.compiler_exit = $LASTEXITCODE
        if ($LASTEXITCODE -ne 0) {
            $row.compile_status = 'failed_or_uncertain'
            $receipt | ConvertTo-Json -Depth 12 | Set-Content -LiteralPath $receiptPath -Encoding UTF8
            throw "Compiler failed or became uncertain: $($target.source_project). Preserve toolchain markers and evidence; use its recovery guide."
        }
        $row.after_sha256 = (Get-FileHash -LiteralPath $output -Algorithm SHA256).Hash.ToLowerInvariant()
        $row.compile_status = 'compiler_tool_returned_success_review_fresh_0_0_and_output'
        $receipt | ConvertTo-Json -Depth 12 | Set-Content -LiteralPath $receiptPath -Encoding UTF8
    }
    $receipt['completed_utc'] = [DateTime]::UtcNow.ToString('o')
    $receipt | ConvertTo-Json -Depth 12 | Set-Content -LiteralPath $receiptPath -Encoding UTF8
} finally { Pop-Location }
Write-Host "Asset build attempt evidence: $receiptPath"
Write-Host 'Next: review each fresh Compiler 0/0 and output identity; run the coordinated AS2 publisher; execute the native game matrix in an isolated test slot.'
