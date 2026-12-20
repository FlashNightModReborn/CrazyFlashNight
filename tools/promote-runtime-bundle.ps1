[CmdletBinding()]
param(
    [string]$ProjectRoot,
    [string]$QueueRoot,
    [Parameter(Mandatory=$true)][string]$RequestId,
    [Parameter(Mandatory=$true)][string]$PolicyReceiptPath,
    [string]$CandidateRoot,
    [string[]]$ExternalAttestationPath = @(),
    [switch]$VerifyOnly,
    [string]$ReportPath
)

$ErrorActionPreference = 'Stop'
if ($VerifyOnly -and [string]::IsNullOrWhiteSpace($ReportPath)) {
    throw 'VerifyOnly requires ReportPath.'
}
if (-not $VerifyOnly -and -not [string]::IsNullOrWhiteSpace($ReportPath)) {
    throw 'ReportPath is valid only with VerifyOnly.'
}
if (-not $ProjectRoot) { $ProjectRoot = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path) }
$ProjectRoot = (Resolve-Path -LiteralPath $ProjectRoot).Path.TrimEnd('\')
. (Join-Path $ProjectRoot 'tools\runtime-build-common.ps1')
. (Join-Path $ProjectRoot 'tools\runtime-build-v2-common.ps1')
. (Join-Path $ProjectRoot 'tools\runtime-build-attestation-v2-common.ps1')
. (Join-Path $ProjectRoot 'tools\runtime-build-queue-common.ps1')

. (Join-Path $ProjectRoot 'tools\runtime-release-admission.ps1')

function Assert-Cf7PromotionTargetClean {
    param([string]$ProjectRoot, [string]$ExpectedHead)
    if ((Get-Cf7ReleaseGitOid $ProjectRoot 'HEAD^{commit}') -cne $ExpectedHead) {
        throw 'Publication parent changed during promotion. Recheck admission against the new parent.'
    }
    & git --no-optional-locks -C $ProjectRoot diff --cached --quiet --no-ext-diff $ExpectedHead --
    if ($LASTEXITCODE -ne 0) { throw 'Publication index no longer matches the admitted parent.' }
    & git --no-optional-locks -C $ProjectRoot diff --quiet --no-ext-diff --
    if ($LASTEXITCODE -ne 0) { throw 'Tracked worktree bytes no longer match the admitted parent.' }
    $changes = @(& git --no-optional-locks -C $ProjectRoot status --porcelain --untracked-files=all -- 'runtime' 'CRAZYFLASHER7MercenaryEmpire.exe' 'config/build/runtime-release-consensus.json')
    if ($LASTEXITCODE -ne 0 -or $changes.Count -gt 0) { throw 'Live runtime deployment changed during promotion verification.' }
}

function Assert-Cf7PromotionPreviousBytes {
    param([string]$ProjectRoot, [string]$HeadCommitOid, $Record)
    $relative = 'config/build/runtime-release-consensus.json'
    $expected = Get-Cf7ReleaseGitOid $ProjectRoot "$($HeadCommitOid):$relative"
    $actual = @(& git -C $ProjectRoot hash-object "--path=$relative" -- $relative)
    if ($LASTEXITCODE -ne 0 -or $actual.Count -ne 1 -or [string]$actual[0] -cne $expected) {
        throw 'Installed consensus record differs from the verified publication parent.'
    }
    $manifest = Join-Path $ProjectRoot 'runtime\cf7-runtime-manifest.tsv'
    if ((Get-FileHash -LiteralPath $manifest -Algorithm SHA256).Hash -cne $Record.manifestSha256) {
        throw 'Installed manifest differs from the verified preceding deployment.'
    }
    # This pass reads the actual directory and every payload file, independent of Git's
    # worktree stat cache. The exact parent manifest above binds that inventory to D.
    & powershell.exe -NoProfile -InputFormat None -ExecutionPolicy Bypass -File (Join-Path $ProjectRoot 'tools\verify-runtime-bundle-v2.ps1') -ProjectRoot $ProjectRoot -IntegrityOnly
    if ($LASTEXITCODE -ne 0) { throw 'Installed files differ from the verified preceding deployment.' }
}

function Get-Cf7PromotionNormalizedPath {
    param([Parameter(Mandatory=$true)][string]$Path)
    $fullPath = [IO.Path]::GetFullPath($Path)
    $volumeRoot = [IO.Path]::GetPathRoot($fullPath)
    if ($fullPath.Length -gt $volumeRoot.Length) { return $fullPath.TrimEnd('\') }
    return $fullPath
}

function Test-Cf7PromotionPathWithin {
    param(
        [Parameter(Mandatory=$true)][string]$Path,
        [Parameter(Mandatory=$true)][string]$Root
    )
    $fullPath = Get-Cf7PromotionNormalizedPath -Path $Path
    $fullRoot = Get-Cf7PromotionNormalizedPath -Path $Root
    return $fullPath.Equals($fullRoot,[StringComparison]::OrdinalIgnoreCase) -or
        $fullPath.StartsWith($fullRoot + '\',[StringComparison]::OrdinalIgnoreCase)
}

function Resolve-Cf7PromotionPreflightReportPath {
    param(
        [Parameter(Mandatory=$true)][string]$Path,
        [Parameter(Mandatory=$true)][string]$ProjectRoot,
        [Parameter(Mandatory=$true)][string[]]$ProtectedRoots,
        [Parameter(Mandatory=$true)][string[]]$ProtectedPaths
    )
    if (-not [IO.Path]::IsPathRooted($Path)) {
        throw 'Promotion preflight ReportPath must be absolute.'
    }
    try { $fullPath = [IO.Path]::GetFullPath($Path) }
    catch { throw 'Promotion preflight ReportPath is invalid.' }
    $fileName = [IO.Path]::GetFileName($fullPath)
    if ([string]::IsNullOrWhiteSpace($fileName) -or $fileName.Contains(':')) {
        throw 'Promotion preflight ReportPath must name a regular file.'
    }
    $parent = [IO.Path]::GetDirectoryName($fullPath)
    if ([string]::IsNullOrWhiteSpace($parent) -or
            -not (Test-Path -LiteralPath $parent -PathType Container)) {
        throw 'Promotion preflight ReportPath parent directory must already exist.'
    }
    $resolvedParent = Get-Cf7PromotionNormalizedPath -Path (Resolve-Path -LiteralPath $parent).Path
    $fullPath = Join-Path $resolvedParent $fileName
    $projectPath = Get-Cf7PromotionNormalizedPath -Path $ProjectRoot
    $projectLongPath = Get-Cf7PromotionNormalizedPath -Path (Get-Item -LiteralPath $projectPath -Force).FullName
    if (-not $projectPath.Equals($projectLongPath,[StringComparison]::OrdinalIgnoreCase)) {
        throw 'Promotion preflight ProjectRoot cannot use a short-path alias.'
    }
    if (-not (Test-Cf7PromotionPathWithin -Path $fullPath -Root $projectPath)) {
        throw 'Promotion preflight ReportPath must be inside ProjectRoot.'
    }
    $ancestor = $resolvedParent
    while ($true) {
        if (-not (Test-Cf7PromotionPathWithin -Path $ancestor -Root $projectPath)) {
            throw 'Promotion preflight ReportPath parent escaped ProjectRoot.'
        }
        $ancestorItem = Get-Item -LiteralPath $ancestor -Force
        $ancestorLongPath = Get-Cf7PromotionNormalizedPath -Path $ancestorItem.FullName
        if (-not $ancestor.Equals($ancestorLongPath,[StringComparison]::OrdinalIgnoreCase)) {
            throw 'Promotion preflight ReportPath ancestors cannot use short-path aliases.'
        }
        if (($ancestorItem.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
            throw 'Promotion preflight ReportPath ancestors cannot contain reparse points.'
        }
        if ($ancestor.Equals($projectPath,[StringComparison]::OrdinalIgnoreCase)) { break }
        $nextAncestor = [IO.Path]::GetDirectoryName($ancestor)
        if ([string]::IsNullOrWhiteSpace($nextAncestor) -or $nextAncestor -eq $ancestor) {
            throw 'Promotion preflight ReportPath parent cannot be anchored to ProjectRoot.'
        }
        $ancestor = Get-Cf7PromotionNormalizedPath -Path $nextAncestor
    }
    if (Test-Path -LiteralPath $fullPath) {
        throw 'Promotion preflight ReportPath already exists; CreateNew is required.'
    }
    foreach ($root in $ProtectedRoots) {
        if (-not [string]::IsNullOrWhiteSpace($root) -and
                (Test-Cf7PromotionPathWithin -Path $fullPath -Root $root)) {
            throw 'Promotion preflight ReportPath targets a protected runtime root.'
        }
    }
    foreach ($pathValue in $ProtectedPaths) {
        if (-not [string]::IsNullOrWhiteSpace($pathValue) -and
                $fullPath.Equals([IO.Path]::GetFullPath($pathValue),[StringComparison]::OrdinalIgnoreCase)) {
            throw 'Promotion preflight ReportPath targets a protected runtime input.'
        }
    }
    return $fullPath
}

function Write-Cf7PromotionPreflightReport {
    param(
        [Parameter(Mandatory=$true)][string]$Path,
        [Parameter(Mandatory=$true)][object]$Value,
        [string[]]$ForbiddenText = @()
    )
    $json = $Value | ConvertTo-Json -Depth 30
    $text = $json.Replace("`r`n","`n").Replace("`r","`n").TrimEnd([char]10,[char]13) + "`n"
    foreach ($forbidden in $ForbiddenText) {
        if ([string]::IsNullOrWhiteSpace($forbidden)) { continue }
        foreach ($form in @($forbidden,$forbidden.Replace('\','/'))) {
            if ($text.IndexOf($form,[StringComparison]::OrdinalIgnoreCase) -ge 0) {
                throw 'Promotion preflight report would disclose a local path or machine identity.'
            }
        }
    }
    if ($text -match '(?i)"[^"]*(AtUtc|timestamp)[^"]*"\s*:' -or
            $text -match '\d{4}-\d{2}-\d{2}T\d{2}:' -or
            $text -match '(?i)[A-Z]:\\\\') {
        throw 'Promotion preflight report would disclose a timestamp or absolute path.'
    }
    $bytes = (New-Object Text.UTF8Encoding($false)).GetBytes($text)
    $created = $false
    try {
        $stream = New-Object IO.FileStream(
            $Path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
        $created = $true
        try {
            $stream.Write($bytes,0,$bytes.Length)
            $stream.Flush($true)
        } finally {
            $stream.Dispose()
        }
        $written = [IO.File]::ReadAllBytes($Path)
        if ($written.Length -ne $bytes.Length -or $written.Length -lt 2 -or
                $written[0] -eq 0xEF -or $written[$written.Length - 1] -ne 0x0A -or
                $written -contains [byte]0x0D) {
            throw 'Promotion preflight report is not canonical UTF-8 without BOM using LF.'
        }
        for ($index = 0; $index -lt $bytes.Length; $index++) {
            if ($written[$index] -ne $bytes[$index]) {
                throw 'Promotion preflight report bytes changed during CreateNew write.'
            }
        }
    } catch {
        if ($created -and (Test-Path -LiteralPath $Path -PathType Leaf)) {
            [IO.File]::Delete($Path)
        }
        throw
    }
}

function Assert-Cf7PromotionClosureUnchanged {
    param(
        [Parameter(Mandatory=$true)][object]$Expected,
        [Parameter(Mandatory=$true)][object]$Actual
    )
    if (([string]$Expected.payloadClosureHash).ToUpperInvariant() -ne
            ([string]$Actual.payloadClosureHash).ToUpperInvariant()) {
        throw 'Runtime candidate payload closure changed during promotion verification.'
    }
    $expectedFiles = @($Expected.files)
    $actualFiles = @($Actual.files)
    if ($expectedFiles.Count -ne $actualFiles.Count) {
        throw 'Runtime candidate file inventory changed during promotion verification.'
    }
    for ($index = 0; $index -lt $expectedFiles.Count; $index++) {
        foreach ($field in @('path','size','sha256')) {
            if ([string]$expectedFiles[$index].$field -cne [string]$actualFiles[$index].$field) {
                throw "Runtime candidate file inventory changed during promotion verification: index=$index field=$field"
            }
        }
    }
}

function Assert-Cf7PromotionVerificationWindowStable {
    param(
        [Parameter(Mandatory=$true)][string]$ProjectRoot,
        [Parameter(Mandatory=$true)][string]$QueueRoot,
        [Parameter(Mandatory=$true)][string]$RequestId,
        [Parameter(Mandatory=$true)][string]$HeadCommitOid,
        [Parameter(Mandatory=$true)][object]$ExpectedIdentity,
        [Parameter(Mandatory=$true)][string]$RequestPath,
        [Parameter(Mandatory=$true)][string]$RequestSha256,
        [Parameter(Mandatory=$true)][string]$BundlePath,
        [Parameter(Mandatory=$true)][string]$BundleSha256,
        [Parameter(Mandatory=$true)][string]$RegistryPath,
        [Parameter(Mandatory=$true)][string]$RegistrySha256,
        [Parameter(Mandatory=$true)][string]$ReceiptPath,
        [Parameter(Mandatory=$true)][string]$ReceiptSha256,
        [Parameter(Mandatory=$true)][string]$CandidateRoot,
        [Parameter(Mandatory=$true)][object]$ExpectedCandidateClosure,
        [Parameter(Mandatory=$true)][string]$CandidateManifestPath,
        [Parameter(Mandatory=$true)][string]$CandidateManifestSha256,
        [object[]]$ProofInputs = @()
    )
    [void](Read-Cf7RuntimeBuildRequest -QueueRoot $QueueRoot -RequestId $RequestId)
    foreach ($snapshot in @(
        [pscustomobject]@{ label='request'; path=$RequestPath; sha256=$RequestSha256 },
        [pscustomobject]@{ label='request bundle'; path=$BundlePath; sha256=$BundleSha256 },
        [pscustomobject]@{ label='builder registry'; path=$RegistryPath; sha256=$RegistrySha256 },
        [pscustomobject]@{ label='policy receipt'; path=$ReceiptPath; sha256=$ReceiptSha256 }
    ) + @($ProofInputs)) {
        $currentHash = (Get-FileHash -Algorithm SHA256 -LiteralPath ([string]$snapshot.path)).Hash.ToUpperInvariant()
        if ($currentHash -ne ([string]$snapshot.sha256).ToUpperInvariant()) {
            throw "Promotion verification input changed during validation: $($snapshot.label)"
        }
    }
    $currentIdentity = Get-Cf7RuntimeBuildIdentityV2 -ProjectRoot $ProjectRoot -Mode Worktree
    foreach ($field in @('artifactSourceHash','producerRecipeHash','toolchainLockHash','policyHash','buildIdentityHash')) {
        if (([string]$currentIdentity.$field).ToUpperInvariant() -ne
                ([string]$ExpectedIdentity.$field).ToUpperInvariant()) {
            throw "Current worktree changed during promotion verification: $field"
        }
    }
    Assert-Cf7PromotionTargetClean -ProjectRoot $ProjectRoot -ExpectedHead $HeadCommitOid
    $currentClosure = Get-Cf7RuntimePayloadClosureV2 -ProjectRoot $ProjectRoot -DeploymentRoot $CandidateRoot
    Assert-Cf7PromotionClosureUnchanged -Expected $ExpectedCandidateClosure -Actual $currentClosure
    $currentManifestHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $CandidateManifestPath).Hash.ToUpperInvariant()
    if ($currentManifestHash -ne $CandidateManifestSha256.ToUpperInvariant()) {
        throw 'Runtime candidate manifest changed during promotion verification.'
    }
}

function Get-Cf7PromotionSignerIdentity {
    param([Parameter(Mandatory=$true)][object]$Payload)
    if ([string]$Payload.schema -eq 'cf7-runtime-build-attestation-payload.v2') {
        return 'x509:' + ([string]$Payload.builderKeyId).ToUpperInvariant()
    }
    if ([string]$Payload.schema -eq 'cf7-runtime-github-build-attestation-payload.v2') {
        return 'github-oidc:' + ([string]$Payload.builderIdentityHash).ToUpperInvariant()
    }
    throw "Unsupported verified producer payload schema: $($Payload.schema)"
}

function Get-Cf7PromotionProofFingerprint {
    param([Parameter(Mandatory=$true)][object]$Proof)
    $fingerprint = if ([string]$Proof.schema -eq 'cf7-runtime-build-attestation.v2') {
        [string]$Proof.signature.canonicalPayloadSha256
    } else {
        [string]$Proof.canonicalPayloadSha256
    }
    $fingerprint = $fingerprint.ToUpperInvariant()
    if ($fingerprint -notmatch '^[0-9A-F]{64}$') { throw 'Verified producer proof has no canonical SHA-256 fingerprint.' }
    $representation = $Proof | ConvertTo-Json -Depth 30 -Compress
    $representationHash = Get-Cf7BytesSha256 -Bytes ([Text.Encoding]::UTF8.GetBytes($representation))
    return "$fingerprint`:$representationHash"
}

function Select-Cf7PromotionUniqueEntries {
    param([Parameter(Mandatory=$true)][object[]]$Entries)
    $selected = New-Object 'System.Collections.Generic.Dictionary[string,object]' ([StringComparer]::OrdinalIgnoreCase)
    foreach ($entry in $Entries) {
        $signerIdentity = Get-Cf7PromotionSignerIdentity -Payload $entry.payload
        $agreement = [string]::Join("`n", @(
            [string]$entry.payload.schema,
            [string]$entry.payload.faultDomain,
            ([string]$entry.payload.artifactSourceHash).ToUpperInvariant(),
            ([string]$entry.payload.producerRecipeHash).ToUpperInvariant(),
            ([string]$entry.payload.toolchainLockHash).ToUpperInvariant(),
            ([string]$entry.payload.buildIdentityHash).ToUpperInvariant(),
            ([string]$entry.payload.payloadClosureHash).ToUpperInvariant(),
            [string]$entry.payload.sourceCommitOid,
            [string]$entry.payload.releaseTreeOid
        ))
        $fingerprint = Get-Cf7PromotionProofFingerprint -Proof $entry.proof
        if ($selected.ContainsKey($signerIdentity)) {
            $existing = $selected[$signerIdentity]
            if ([string]$existing.agreement -cne $agreement) {
                throw "Runtime builder equivocation for release request: $signerIdentity"
            }
            if ([StringComparer]::Ordinal.Compare($fingerprint, [string]$existing.fingerprint) -lt 0) {
                $selected[$signerIdentity] = [pscustomobject]@{
                    signerIdentity=$signerIdentity; agreement=$agreement; fingerprint=$fingerprint; entry=$entry
                }
            }
            continue
        }
        $selected.Add($signerIdentity, [pscustomobject]@{
            signerIdentity=$signerIdentity; agreement=$agreement; fingerprint=$fingerprint; entry=$entry
        })
    }
    $rows = @($selected.Values)
    [Array]::Sort($rows, [Comparison[object]]{
        param($left,$right)
        return [StringComparer]::Ordinal.Compare([string]$left.signerIdentity,[string]$right.signerIdentity)
    })
    foreach ($row in $rows) { Write-Output $row.entry }
}

$QueueRoot = Get-Cf7RuntimeQueueRoot -ProjectRoot $ProjectRoot -QueueRoot $QueueRoot
$promoteStartedAtUtc = [DateTime]::UtcNow
$promotePhases = [ordered]@{ startedAtUtc = $promoteStartedAtUtc.ToString('o') }
$requestDirectory = Get-Cf7RuntimeRequestDirectory -QueueRoot $QueueRoot -RequestId $RequestId
$requestPath = Join-Path $requestDirectory 'request.json'
$requestBundlePath = Join-Path $requestDirectory 'source.bundle'
$requestSha256Before = (Get-FileHash -Algorithm SHA256 -LiteralPath $requestPath).Hash.ToUpperInvariant()
$requestBundleSha256Before = (Get-FileHash -Algorithm SHA256 -LiteralPath $requestBundlePath).Hash.ToUpperInvariant()
$request = Read-Cf7RuntimeBuildRequest -QueueRoot $QueueRoot -RequestId $RequestId
$requestSha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $requestPath).Hash.ToUpperInvariant()
$requestBundleSha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $requestBundlePath).Hash.ToUpperInvariant()
if ($requestSha256 -ne $requestSha256Before -or $requestBundleSha256 -ne $requestBundleSha256Before) {
    throw 'Runtime build request changed while it was being read.'
}
$registryPath = Join-Path $ProjectRoot 'config\build\runtime-builders.v2.json'
$registrySha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $registryPath).Hash.ToUpperInvariant()
$identity = Get-Cf7RuntimeBuildIdentityV2 -ProjectRoot $ProjectRoot -Mode Worktree
foreach ($field in @('artifactSourceHash','producerRecipeHash','toolchainLockHash','policyHash','buildIdentityHash')) {
    if (([string]$identity.$field).ToUpperInvariant() -ne ([string]$request.$field).ToUpperInvariant()) {
        throw "Current worktree does not materialize the immutable build request: $field"
    }
}

$publicationHead = Get-Cf7ReleaseGitOid $ProjectRoot 'HEAD^{commit}'
Assert-Cf7PromotionTargetClean $ProjectRoot $publicationHead
if ($publicationHead -cne $request.sourceCommitOid) {
    $frozen = Get-Cf7RuntimeFrozenIdentity -ProjectRoot $ProjectRoot -SourceCommitOid $request.sourceCommitOid
    foreach ($field in @('artifactSourceHash','producerRecipeHash','toolchainLockHash','policyHash','buildIdentityHash')) {
        if ([string]$frozen.$field -cne [string]$request.$field) { throw "Immutable request does not match its frozen source: $field" }
    }
}
$previousRecordBytes = Get-Cf7RuntimeFrozenBlobBytes $ProjectRoot $publicationHead 'config/build/runtime-release-consensus.json'
$previousRecord = [Text.Encoding]::UTF8.GetString($previousRecordBytes).TrimStart([char]0xFEFF) | ConvertFrom-Json
if ([string]$previousRecord.schema -cne 'cf7-runtime-release-consensus.v2') {
    throw 'Publication requires a verifiable preceding v2 deployment.'
}
# Read the previous deployment from the exact parent even when the caller's index is replaced.
# A historical verifier reads frozen Git data using the reviewed verifier from this workspace.
Invoke-Cf7RuntimeRevisionIndex $ProjectRoot $publicationHead {
    & powershell.exe -NoProfile -InputFormat None -ExecutionPolicy Bypass -File (Join-Path $ProjectRoot 'tools\verify-runtime-consensus.ps1') -ProjectRoot $ProjectRoot -Staged -HistoricalSource
    if ($LASTEXITCODE -ne 0) { throw 'The preceding deployment failed independent historical verification.' }
}
Assert-Cf7RuntimeReleaseAdmission -ProjectRoot $ProjectRoot -SourceCommitOid $request.sourceCommitOid -ReleaseTreeOid $request.releaseTreeOid -HeadCommitOid $publicationHead -AllowVerifiedDeploymentChanges

$PolicyReceiptPath = (Resolve-Path -LiteralPath $PolicyReceiptPath).Path
$receiptBytes = [IO.File]::ReadAllBytes($PolicyReceiptPath)
$policyReceiptSha256 = Get-Cf7BytesSha256 -Bytes $receiptBytes
$receipt = [Text.Encoding]::UTF8.GetString($receiptBytes).TrimStart([char]0xFEFF) | ConvertFrom-Json
if ([string]$receipt.schema -ne 'cf7-runtime-policy-validation.v2' -or
        [string]$receipt.profile -ne 'production' -or $receipt.passed -ne $true) {
    throw 'Promotion requires a passed production cf7-runtime-policy-validation.v2 receipt.'
}
if ([string]$receipt.releaseTreeOid -ne ([string]$request.releaseTreeOid).ToLowerInvariant()) {
    throw 'Policy receipt does not bind the immutable request releaseTreeOid.'
}
foreach ($field in @('artifactSourceHash','producerRecipeHash','toolchainLockHash','policyHash','buildIdentityHash')) {
    if (([string]$receipt.$field).ToUpperInvariant() -ne ([string]$request.$field).ToUpperInvariant()) {
        throw "Policy receipt does not match the immutable request: $field"
    }
}
foreach ($requiredCheck in @('release-tree-materialized','tracked-tree-readonly','candidate-payload-readonly',
        'settings-schema-current','candidate-settings-compatibility')) {
    $matches = @($receipt.checks | Where-Object { [string]$_.name -eq $requiredCheck -and $_.passed -eq $true })
    if ($matches.Count -ne 1) { throw "Policy receipt lacks passed invariant: $requiredCheck" }
}

$verifiedEntries = @()
$githubWrapperInputs = @()
$verifiedGitHubWrappers = @()
$proofInputSnapshots = New-Object 'System.Collections.Generic.List[object]'
$identityResultsRoot = Join-Path (Join-Path $QueueRoot 'results') ([string]$request.buildIdentityHash).ToUpperInvariant()
if (Test-Path -LiteralPath $identityResultsRoot -PathType Container) {
    foreach ($resultFile in @(Get-ChildItem -LiteralPath $identityResultsRoot -Filter result.json -File -Recurse)) {
        try {
            $resultSha256Before = (Get-FileHash -Algorithm SHA256 -LiteralPath $resultFile.FullName).Hash.ToUpperInvariant()
            $result = Get-Content -LiteralPath $resultFile.FullName -Raw -Encoding UTF8 | ConvertFrom-Json
            $resultSha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $resultFile.FullName).Hash.ToUpperInvariant()
            if ($resultSha256 -ne $resultSha256Before) {
                throw 'Queue producer result changed while it was being read.'
            }
            $payload = Test-Cf7RuntimeBuildAttestationV2 -Attestation $result.attestation -RegistryPath $registryPath
            $matches = $true
            foreach ($field in @('artifactSourceHash','producerRecipeHash','toolchainLockHash','buildIdentityHash')) {
                if (([string]$payload.$field).ToUpperInvariant() -ne ([string]$request.$field).ToUpperInvariant()) { $matches = $false }
            }
            if ($matches) {
                $verifiedEntries += [pscustomobject]@{ proof=$result.attestation; payload=$payload }
                $proofInputSnapshots.Add([pscustomobject]@{
                    label='queue producer result';path=$resultFile.FullName;sha256=$resultSha256
                })
            }
        } catch {
            Write-Warning "Ignoring invalid queue producer result $($resultFile.FullName): $($_.Exception.Message)"
        }
    }
}
foreach ($path in @($ExternalAttestationPath)) {
    $externalPath = (Resolve-Path -LiteralPath $path).Path
    $externalSha256Before = (Get-FileHash -Algorithm SHA256 -LiteralPath $externalPath).Hash.ToUpperInvariant()
    $external = Get-Content -LiteralPath $externalPath -Raw -Encoding UTF8 | ConvertFrom-Json
    $externalSha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $externalPath).Hash.ToUpperInvariant()
    if ($externalSha256 -ne $externalSha256Before) {
        throw "External attestation changed while it was being read: $path"
    }
    $proofInputSnapshots.Add([pscustomobject]@{
        label='external producer proof';path=$externalPath;sha256=$externalSha256
    })
    if ([string]$external.schema -eq 'cf7-runtime-build-attestation.v2') {
        $payload = Test-Cf7RuntimeBuildAttestationV2 -Attestation $external -RegistryPath $registryPath
        foreach ($field in @('artifactSourceHash','producerRecipeHash','toolchainLockHash','buildIdentityHash')) {
            if (([string]$payload.$field).ToUpperInvariant() -ne ([string]$request.$field).ToUpperInvariant()) {
                throw "External attestation does not match request: $field ($path)"
            }
        }
        $verifiedEntries += [pscustomobject]@{ proof=$external; payload=$payload }
    } elseif ([string]$external.schema -eq 'cf7-runtime-github-build-attestation.v2') {
        $githubWrapperInputs += [pscustomobject]@{ path=$path; wrapper=$external }
    } else {
        throw "Unsupported external attestation schema: $path"
    }
}

if ($CandidateRoot) {
    $CandidateRoot = (Resolve-Path -LiteralPath $CandidateRoot).Path.TrimEnd('\')
} else {
    if ($verifiedEntries.Count -eq 0) {
        throw 'CandidateRoot is required when no verified local/X509 producer proof is available.'
    }
    $selectedClosure = @($verifiedEntries | Group-Object { ([string]$_.payload.payloadClosureHash).ToUpperInvariant() } |
        Sort-Object @{Expression={$_.Count};Descending=$true}, @{Expression={$_.Name};Descending=$false} |
        Select-Object -First 1)[0].Name
    $CandidateRoot = Join-Path `
        (Join-Path (Join-Path $QueueRoot 'cas\candidates') ([string]$request.buildIdentityHash).ToUpperInvariant()) `
        $selectedClosure
    $CandidateRoot = (Resolve-Path -LiteralPath $CandidateRoot).Path.TrimEnd('\')
}
if ($CandidateRoot -eq $ProjectRoot) { throw 'CandidateRoot cannot be the live project deployment root.' }
if ([string]::IsNullOrWhiteSpace([string]$receipt.candidateRoot)) {
    throw 'Promotion requires a policy receipt bound to the selected runtime candidate.'
}
try { $receiptCandidateRoot = [IO.Path]::GetFullPath([string]$receipt.candidateRoot).TrimEnd('\') }
catch { throw 'Policy receipt candidateRoot is invalid.' }
if ($receiptCandidateRoot -ne $CandidateRoot) {
    throw "Policy receipt candidateRoot does not match the selected candidate: receipt=$receiptCandidateRoot selected=$CandidateRoot"
}
$resolvedReportPath = $null
if ($VerifyOnly) {
    $runtimeInputConfig = Read-Cf7RuntimeV2Config -ProjectRoot $ProjectRoot -Mode Worktree
    $protectedReportRoots = New-Object 'System.Collections.Generic.List[string]'
    $protectedReportPaths = New-Object 'System.Collections.Generic.List[string]'
    foreach ($root in @(
        $QueueRoot,
        $CandidateRoot,
        (Join-Path $ProjectRoot '.git'),
        (Join-Path $ProjectRoot 'config\build')
    )) {
        $protectedReportRoots.Add([IO.Path]::GetFullPath($root))
    }
    foreach ($domainName in @('artifactSource','producerRecipe','toolchainLock','policy')) {
        $domain = $runtimeInputConfig.domains.PSObject.Properties[$domainName].Value
        foreach ($fixedFile in @($domain.fixedFiles)) {
            $protectedReportPaths.Add((Join-Path $ProjectRoot (([string]$fixedFile) -replace '/','\')))
        }
        foreach ($tree in @($domain.trees)) {
            $protectedReportRoots.Add((Join-Path $ProjectRoot (([string]$tree.path) -replace '/','\')))
        }
    }
    foreach ($fixedRoot in @($runtimeInputConfig.payload.fixedRoots)) {
        $protectedReportPaths.Add((Join-Path $ProjectRoot (([string]$fixedRoot) -replace '/','\')))
    }
    foreach ($treeRoot in @($runtimeInputConfig.payload.trees)) {
        $protectedReportRoots.Add((Join-Path $ProjectRoot (([string]$treeRoot) -replace '/','\')))
    }
    $protectedReportPaths.Add((Join-Path $ProjectRoot 'config\build\runtime-release-consensus.json'))
    $resolvedReportPath = Resolve-Cf7PromotionPreflightReportPath -Path $ReportPath -ProjectRoot $ProjectRoot `
        -ProtectedRoots $protectedReportRoots.ToArray() `
        -ProtectedPaths $protectedReportPaths.ToArray()
}

$verifyBundle = Join-Path $ProjectRoot 'tools\verify-runtime-bundle-v2.ps1'
$candidateInventoryPath = Join-Path ([IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')) ('cf7-runtime-candidate-inventory-' + [Guid]::NewGuid().ToString('N') + '.json')
try {
    & powershell.exe -NoProfile -InputFormat None -ExecutionPolicy Bypass -File $verifyBundle `
        -ProjectRoot $ProjectRoot -DeploymentRoot $CandidateRoot -FileInventoryPath $candidateInventoryPath
    if ($LASTEXITCODE -ne 0) { throw 'Candidate runtime bundle v2 verification failed.' }
    if (-not (Test-Path -LiteralPath $candidateInventoryPath -PathType Leaf)) {
        throw 'Candidate bundle verifier did not emit the verified file inventory.'
    }
    $candidateInventory = Get-Content -LiteralPath $candidateInventoryPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ([string]$candidateInventory.schema -ne 'cf7-runtime-bundle-file-inventory.v2') {
        throw 'Candidate bundle verifier emitted an unrecognized file inventory.'
    }
    # The verifier hashed every candidate file in the pass above; reuse those verified rows
    # instead of re-hashing the whole candidate. TOCTOU basis: any byte drift after this point
    # is still pinned by the staged-copy per-file verification and by the final live consensus
    # recomputation (payload closure + manifest SHA-256), both of which read fresh bytes.
    $candidateClosure = [pscustomobject][ordered]@{
        schema = 'cf7-runtime-payload-closure.v2'
        payloadClosureHash = Get-Cf7RuntimeV2CanonicalClosureHash -Files @($candidateInventory.files)
        files = @($candidateInventory.files)
    }
} finally {
    if (Test-Path -LiteralPath $candidateInventoryPath -PathType Leaf) { Remove-Item -LiteralPath $candidateInventoryPath -Force }
}
$candidatePayloadHash = ([string]$candidateClosure.payloadClosureHash).ToUpperInvariant()
$candidateManifestPath = Join-Path $CandidateRoot 'runtime\cf7-runtime-manifest.tsv'
$candidateManifestSha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $candidateManifestPath).Hash.ToUpperInvariant()
if ([string]$receipt.candidatePayloadClosureHash -notmatch '^[0-9A-Fa-f]{64}$' -or
        ([string]$receipt.candidatePayloadClosureHash).ToUpperInvariant() -ne $candidatePayloadHash) {
    throw 'Policy receipt candidatePayloadClosureHash does not match the selected candidate bytes.'
}
$verifiedEntries = @($verifiedEntries | Where-Object {
    ([string]$_.payload.payloadClosureHash).ToUpperInvariant() -eq $candidatePayloadHash
})

foreach ($githubInput in $githubWrapperInputs) {
    $temporaryBase = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
    $temporaryRoot = Join-Path $temporaryBase ('cf7-runtime-github-replay-' + [Guid]::NewGuid().ToString('N'))
    if ((Test-Cf7PromotionPathWithin -Path $temporaryRoot -Root $ProjectRoot) -or
            (Test-Cf7PromotionPathWithin -Path $temporaryRoot -Root $QueueRoot) -or
            (Test-Cf7PromotionPathWithin -Path $temporaryRoot -Root $CandidateRoot)) {
        throw 'GitHub replay scratch must be outside project, queue, and candidate roots.'
    }
    New-Item -ItemType Directory -Path $temporaryRoot | Out-Null
    try {
        $envelopePath = Join-Path $temporaryRoot 'envelope.json'
        $bundlePath = Join-Path $temporaryRoot 'bundle.json'
        try {
            [IO.File]::WriteAllBytes($envelopePath, [Convert]::FromBase64String([string]$githubInput.wrapper.envelopeBase64))
            [IO.File]::WriteAllBytes($bundlePath, [Convert]::FromBase64String([string]$githubInput.wrapper.bundleBase64))
        } catch { throw "Invalid embedded GitHub attestation bytes: $($githubInput.path)" }
        $verifiedWrapper = & (Join-Path $ProjectRoot 'tools\verify-runtime-github-attestation.ps1') `
            -ProjectRoot $ProjectRoot `
            -CandidateRoot $CandidateRoot `
            -EnvelopePath $envelopePath `
            -BundlePath $bundlePath `
            -ExpectedSourceCommitOid ([string]$request.sourceCommitOid) `
            -ReplayFromReleaseRecord
        if ($null -eq $verifiedWrapper -or [string]$verifiedWrapper.schema -ne 'cf7-runtime-github-build-attestation.v2') {
            throw "GitHub attestation verifier returned no normalized proof: $($githubInput.path)"
        }
        Assert-Cf7RuntimeGitHubProofEquivalentV2 -Expected $githubInput.wrapper -Actual $verifiedWrapper | Out-Null
        if ([string]$verifiedWrapper.payload.releaseTreeOid -ne ([string]$request.releaseTreeOid).ToLowerInvariant()) {
            throw "GitHub proof releaseTreeOid does not match the immutable request: $($githubInput.path)"
        }
        foreach ($field in @('artifactSourceHash','producerRecipeHash','toolchainLockHash','buildIdentityHash')) {
            if (([string]$verifiedWrapper.payload.$field).ToUpperInvariant() -ne ([string]$request.$field).ToUpperInvariant()) {
                throw "GitHub proof does not match request: $field ($($githubInput.path))"
            }
        }
        $verifiedEntries += [pscustomobject]@{ proof=$verifiedWrapper; payload=$verifiedWrapper.payload }
        $verifiedGitHubWrappers += $verifiedWrapper
    } finally {
        if (Test-Path -LiteralPath $temporaryRoot) { Remove-Item -LiteralPath $temporaryRoot -Recurse -Force }
    }
}

$verifiedEntries = @(Select-Cf7PromotionUniqueEntries -Entries $verifiedEntries)
$promotePhases.attestationsVerifiedAtUtc = [DateTime]::UtcNow.ToString('o')
$consensus = Test-Cf7RuntimeVerifiedPayloadConsensusV2 `
    -Payloads @($verifiedEntries | ForEach-Object { $_.payload }) `
    -MinimumConsensus 2
if ($candidatePayloadHash -ne ([string]$consensus.payloadClosureHash).ToUpperInvariant()) {
    throw 'Candidate payload does not match the independent builder consensus.'
}
$attestations = @($verifiedEntries | ForEach-Object { $_.proof })
$sourceBinding = [pscustomobject]@{
    schema='cf7-runtime-release-consensus.v2';sourceCommitOid=[string]$request.sourceCommitOid
    releaseTreeOid=[string]$request.releaseTreeOid;attestations=$attestations
}
[void](Resolve-Cf7RuntimeRecordSource -ProjectRoot $ProjectRoot -Record $sourceBinding)
Assert-Cf7RuntimeReleaseSuccessor -ProjectRoot $ProjectRoot -PreviousRecord $previousRecord -SourceCommitOid $request.sourceCommitOid -BuildIdentityHash $request.buildIdentityHash -PayloadClosureHash $candidatePayloadHash
Assert-Cf7PromotionTargetClean $ProjectRoot $publicationHead
if ((Resolve-Cf7RuntimeRecordSource $ProjectRoot $previousRecord) -ceq $request.sourceCommitOid) {
    $previousProofs = @($previousRecord.attestations | ForEach-Object { Get-Cf7PromotionProofFingerprint $_ })
    $selectedProofs = @($attestations | ForEach-Object { Get-Cf7PromotionProofFingerprint $_ })
    if ($previousRecord.manifestSha256 -cne $candidateManifestSha256 -or
            $previousRecord.policyReceiptSha256 -cne $policyReceiptSha256 -or
            [string]::Join('|',$previousProofs) -cne [string]::Join('|',$selectedProofs)) {
        throw 'Same-source deployment metadata differs. A metadata replacement is a separate release decision.'
    }
    if (-not $VerifyOnly) {
        Assert-Cf7PromotionPreviousBytes $ProjectRoot $publicationHead $previousRecord
        Assert-Cf7PromotionTargetClean $ProjectRoot $publicationHead
        Write-Host "[RuntimePromotion] already-promoted source=$($request.sourceCommitOid) payload=$candidatePayloadHash"
        return
    }
}

$deploymentChanges = @(& git -C $ProjectRoot status --porcelain -- `
    'CRAZYFLASHER7MercenaryEmpire.exe' 'runtime' 'config/build/runtime-release-consensus.json')
if ($LASTEXITCODE -ne 0) { throw 'Cannot inspect current runtime deployment state.' }
if ($deploymentChanges.Count -gt 0) {
    throw "Live runtime deployment is dirty; promotion refused:`n$($deploymentChanges -join "`n")"
}

if ($VerifyOnly) {
    $verificationWindow = @{
        ProjectRoot = $ProjectRoot
        QueueRoot = $QueueRoot
        RequestId = $RequestId
        HeadCommitOid = $publicationHead
        ExpectedIdentity = $identity
        RequestPath = $requestPath
        RequestSha256 = $requestSha256
        BundlePath = $requestBundlePath
        BundleSha256 = $requestBundleSha256
        RegistryPath = $registryPath
        RegistrySha256 = $registrySha256
        ReceiptPath = $PolicyReceiptPath
        ReceiptSha256 = $policyReceiptSha256
        CandidateRoot = $CandidateRoot
        ExpectedCandidateClosure = $candidateClosure
        CandidateManifestPath = $candidateManifestPath
        CandidateManifestSha256 = $candidateManifestSha256
        ProofInputs = $proofInputSnapshots.ToArray()
    }
    Assert-Cf7PromotionVerificationWindowStable @verificationWindow
    $proofSummaries = @(
        foreach ($entry in $verifiedEntries) {
            $proofSchema = [string]$entry.proof.schema
            $proofKind = if ($proofSchema -eq 'cf7-runtime-build-attestation.v2') { 'x509' } else { 'github-oidc' }
            $canonicalPayloadSha256 = if ($proofKind -eq 'x509') {
                [string]$entry.proof.signature.canonicalPayloadSha256
            } else {
                [string]$entry.proof.canonicalPayloadSha256
            }
            [pscustomobject][ordered]@{
                schema = $proofSchema
                kind = $proofKind
                signerIdentity = Get-Cf7PromotionSignerIdentity -Payload $entry.payload
                faultDomain = [string]$entry.payload.faultDomain
                canonicalPayloadSha256 = $canonicalPayloadSha256.ToUpperInvariant()
            }
        }
    )
    $signerIdentities = [string[]]@($proofSummaries | ForEach-Object { [string]$_.signerIdentity })
    $faultDomains = [string[]]@($proofSummaries | ForEach-Object { [string]$_.faultDomain })
    [Array]::Sort($signerIdentities,[StringComparer]::Ordinal)
    [Array]::Sort($faultDomains,[StringComparer]::Ordinal)
    $candidateFiles = @(
        foreach ($file in @($candidateClosure.files)) {
            [pscustomobject][ordered]@{
                path = [string]$file.path
                size = [Int64]$file.size
                sha256 = ([string]$file.sha256).ToUpperInvariant()
            }
        }
    )
    $preflightReport = [pscustomobject][ordered]@{
        schema = 'cf7-runtime-promotion-preflight.v2'
        status = 'preflight-passed'
        scope = 'promotion-preflight'
        runtimeMutationPerformed = $false
        releaseStateMutationPerformed = $false
        reportCreated = $true
        promotionPerformed = $false
        deploymentPerformed = $false
        reusableAsPromotionInput = $false
        request = [pscustomobject][ordered]@{
            requestId = ([string]$request.requestId).ToUpperInvariant()
            sourceCommitOid = ([string]$request.sourceCommitOid).ToLowerInvariant()
            requestCommitOid = ([string]$request.requestCommitOid).ToLowerInvariant()
            releaseTreeOid = ([string]$request.releaseTreeOid).ToLowerInvariant()
            artifactSourceHash = ([string]$identity.artifactSourceHash).ToUpperInvariant()
            producerRecipeHash = ([string]$identity.producerRecipeHash).ToUpperInvariant()
            toolchainLockHash = ([string]$identity.toolchainLockHash).ToUpperInvariant()
            policyHash = ([string]$identity.policyHash).ToUpperInvariant()
            buildIdentityHash = ([string]$identity.buildIdentityHash).ToUpperInvariant()
        }
        candidate = [pscustomobject][ordered]@{
            payloadClosureHash = $candidatePayloadHash
            manifestSha256 = $candidateManifestSha256
            fileCount = $candidateFiles.Count
            files = $candidateFiles
        }
        policy = [pscustomobject][ordered]@{
            receiptSha256 = $policyReceiptSha256
        }
        consensus = [pscustomobject][ordered]@{
            schema = [string]$consensus.schema
            minimumConsensus = 2
            proofCount = $proofSummaries.Count
            signerIdentities = $signerIdentities
            faultDomains = $faultDomains
            proofs = $proofSummaries
        }
        limitations = @(
            'This report is not a promotion input.',
            'No promotion or deployment was performed.',
            'Formal promotion must rerun every validation and execute its transaction checks.'
        )
    }
    $forbiddenReportText = New-Object 'System.Collections.Generic.List[string]'
    foreach ($value in @(
        $ProjectRoot,
        $QueueRoot,
        $CandidateRoot,
        $PolicyReceiptPath,
        [Environment]::GetFolderPath([Environment+SpecialFolder]::UserProfile),
        $env:USERPROFILE
    ) + @($proofInputSnapshots | ForEach-Object { [string]$_.path })) {
        if (-not [string]::IsNullOrWhiteSpace([string]$value)) {
            $forbiddenReportText.Add([string]$value)
        }
    }
    foreach ($toolName in @('git.exe','gh.exe','git','gh')) {
        $toolCommand = Get-Command $toolName -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($null -ne $toolCommand -and -not [string]::IsNullOrWhiteSpace([string]$toolCommand.Source)) {
            $forbiddenReportText.Add([string]$toolCommand.Source)
        }
    }
    Write-Cf7PromotionPreflightReport -Path $resolvedReportPath -Value $preflightReport `
        -ForbiddenText $forbiddenReportText.ToArray()
    try {
        Assert-Cf7PromotionVerificationWindowStable @verificationWindow
    } catch {
        if (Test-Path -LiteralPath $resolvedReportPath -PathType Leaf) {
            [IO.File]::Delete($resolvedReportPath)
        }
        throw
    }
    Write-Host "[RuntimePromotionPreflight] OK request=$($request.requestId) signers=$($proofSummaries.Count) payload=$candidatePayloadHash" -ForegroundColor Green
    return
}

$transactionBase = [IO.Path]::GetFullPath((Join-Path $ProjectRoot 'tmp\runtime-promotions')).TrimEnd('\')
New-Item -ItemType Directory -Path $transactionBase -Force | Out-Null
$transactionRoot = Join-Path $transactionBase ([DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ') + '-' + [Guid]::NewGuid().ToString('N'))
$stageRoot = Join-Path $transactionRoot 'next'
$backupRoot = Join-Path $transactionRoot 'previous'
New-Item -ItemType Directory -Path $stageRoot,$backupRoot -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $CandidateRoot 'runtime') -Destination $stageRoot -Recurse
Copy-Item -LiteralPath (Join-Path $CandidateRoot 'CRAZYFLASHER7MercenaryEmpire.exe') `
    -Destination (Join-Path $stageRoot 'CRAZYFLASHER7MercenaryEmpire.exe')

# The staged copy is verified per-file against the manifest. The worktree identity domains
# were already proven against the immutable request above and the worktree is pinned by the
# release-tree diff; the final live consensus verification recomputes them anyway, so this
# pass skips only the domain-hash recompute, never the payload bytes.
& powershell.exe -NoProfile -InputFormat None -ExecutionPolicy Bypass -File $verifyBundle `
    -ProjectRoot $ProjectRoot -DeploymentRoot $stageRoot -IntegrityOnly
if ($LASTEXITCODE -ne 0) { throw 'Staged promotion copy failed bundle verification.' }

$manifestPath = Join-Path $stageRoot 'runtime\cf7-runtime-manifest.tsv'
$manifestSha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $manifestPath).Hash.ToUpperInvariant()
$orderedAttestations = @($attestations)
$releaseRecord = [pscustomobject][ordered]@{
    schema = 'cf7-runtime-release-consensus.v2'
    sourceCommitOid = ([string]$request.sourceCommitOid).ToLowerInvariant()
    requestId = ([string]$request.requestId).ToUpperInvariant()
    releaseTreeOid = ([string]$request.releaseTreeOid).ToLowerInvariant()
    artifactSourceHash = ([string]$identity.artifactSourceHash).ToUpperInvariant()
    producerRecipeHash = ([string]$identity.producerRecipeHash).ToUpperInvariant()
    toolchainLockHash = ([string]$identity.toolchainLockHash).ToUpperInvariant()
    policyHash = ([string]$identity.policyHash).ToUpperInvariant()
    buildIdentityHash = ([string]$identity.buildIdentityHash).ToUpperInvariant()
    payloadClosureHash = ([string]$candidateClosure.payloadClosureHash).ToUpperInvariant()
    manifestSha256 = $manifestSha256
    policyReceiptSha256 = $policyReceiptSha256
    policyReceiptBase64 = [Convert]::ToBase64String($receiptBytes)
    attestations = $orderedAttestations
    promotedAtUtc = [DateTime]::UtcNow.ToString('o')
}
$nextConsensusRecord = Join-Path $stageRoot 'runtime-release-consensus.json'
$utf8NoBom = New-Object Text.UTF8Encoding($false)
[IO.File]::WriteAllText($nextConsensusRecord, (($releaseRecord | ConvertTo-Json -Depth 30) + "`n"), $utf8NoBom)

$liveRuntime = Join-Path $ProjectRoot 'runtime'
$liveBootstrap = Join-Path $ProjectRoot 'CRAZYFLASHER7MercenaryEmpire.exe'
$consensusRecordPath = Join-Path $ProjectRoot 'config\build\runtime-release-consensus.json'
$backupRuntime = Join-Path $backupRoot 'runtime'
$backupBootstrap = Join-Path $backupRoot 'CRAZYFLASHER7MercenaryEmpire.exe'
$backupConsensusRecord = Join-Path $backupRoot 'runtime-release-consensus.json'
# OS sharing is bound to the physical file, including callers using directory aliases.
# Keep the handle through verification and rollback; contenders can retry from admission.
$targetLockPath = Join-Path $transactionBase 'deployment-writer.lock'
$targetLock = [IO.File]::Open($targetLockPath,[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
$hadConsensusRecord = $true
$installedRuntime = $false
$installedBootstrap = $false
$installedConsensusRecord = $false
try {
    Assert-Cf7PromotionTargetClean $ProjectRoot $publicationHead
    Assert-Cf7PromotionPreviousBytes $ProjectRoot $publicationHead $previousRecord
    Move-Item -LiteralPath $liveRuntime -Destination $backupRuntime
    Move-Item -LiteralPath $liveBootstrap -Destination $backupBootstrap
    if ($hadConsensusRecord) { Move-Item -LiteralPath $consensusRecordPath -Destination $backupConsensusRecord }
    Move-Item -LiteralPath (Join-Path $stageRoot 'runtime') -Destination $liveRuntime
    $installedRuntime = $true
    Move-Item -LiteralPath (Join-Path $stageRoot 'CRAZYFLASHER7MercenaryEmpire.exe') -Destination $liveBootstrap
    $installedBootstrap = $true
    Move-Item -LiteralPath $nextConsensusRecord -Destination $consensusRecordPath
    $installedConsensusRecord = $true

    & powershell.exe -NoProfile -InputFormat None -ExecutionPolicy Bypass -File $verifyBundle -ProjectRoot $ProjectRoot -IntegrityOnly
    if ($LASTEXITCODE -ne 0) { throw 'Promoted runtime bundle failed final verification.' }
    # The GitHub proofs inside the consensus record were fully verified in this process
    # moments ago (Sigstore replay against the candidate above). Hand the exact verified
    # wrappers to the final consensus pass so it can skip a second `gh attestation verify`;
    # the consensus verifier still re-binds the record to those wrappers structurally and
    # recomputes identity/closure/manifest itself. Without this file the verifier performs
    # the full replay, which remains the standalone and post-promotion-audit behavior.
    $preVerifiedProofs = New-Object 'System.Collections.Generic.List[object]'
    foreach ($recordedProof in @($attestations)) {
        if ([string]$recordedProof.schema -ne 'cf7-runtime-github-build-attestation.v2') { continue }
        $matches = @($verifiedGitHubWrappers | Where-Object {
            [string]$_.canonicalPayloadSha256 -ceq [string]$recordedProof.canonicalPayloadSha256
        })
        if ($matches.Count -lt 1) { throw 'Consensus record carries a GitHub proof this process did not verify.' }
        Assert-Cf7RuntimeGitHubProofEquivalentV2 -Expected $matches[0] -Actual $recordedProof | Out-Null
        $preVerifiedProofs.Add($matches[0])
    }
    $preVerifiedProofsPath = $null
    if ($preVerifiedProofs.Count -gt 0) {
        $preVerifiedProofsPath = Join-Path $transactionRoot 'github-preverified-proofs.json'
        $preVerifiedRecord = [pscustomobject][ordered]@{
            schema = 'cf7-runtime-github-preverified-proofs.v1'
            requestId = ([string]$request.requestId).ToUpperInvariant()
            proofs = $preVerifiedProofs.ToArray()
        }
        Write-Cf7QueueJsonAtomic -Path $preVerifiedProofsPath -Value $preVerifiedRecord -Depth 30
    }
    $consensusArguments = @('-NoProfile','-InputFormat','None','-ExecutionPolicy','Bypass','-File',(Join-Path $ProjectRoot 'tools\verify-runtime-consensus.ps1'),'-ProjectRoot',$ProjectRoot)
    if ($preVerifiedProofsPath) { $consensusArguments += @('-PreVerifiedGitHubProofPath',$preVerifiedProofsPath) }
    & powershell.exe @consensusArguments
    if ($LASTEXITCODE -ne 0) { throw 'Promoted runtime consensus record failed final verification.' }
    # CRAZYFLASHER7MercenaryEmpire.exe is a GUI-subsystem executable. Wait on the
    # process handle explicitly; the PowerShell call operator may otherwise return
    # before verification finishes and expose a stale $LASTEXITCODE.
    $verifyStartInfo = New-Object System.Diagnostics.ProcessStartInfo
    $verifyStartInfo.FileName = $liveBootstrap
    $verifyStartInfo.Arguments = '--verify-only'
    $verifyStartInfo.WorkingDirectory = $ProjectRoot
    $verifyStartInfo.UseShellExecute = $false
    $verifyStartInfo.CreateNoWindow = $true
    $verifyProcess = [System.Diagnostics.Process]::Start($verifyStartInfo)
    if ($null -eq $verifyProcess) { throw 'Promoted bootstrap verification process did not start.' }
    try {
        $verifyTimedOut = -not $verifyProcess.WaitForExit(120000)
        if ($verifyTimedOut) {
            try { $verifyProcess.Kill() } catch { }
            [void]$verifyProcess.WaitForExit(10000)
            $verifyExitCode = $null
        } else {
            $verifyExitCode = $verifyProcess.ExitCode
        }
    } finally {
        $verifyProcess.Dispose()
    }
    if ($verifyTimedOut) { throw 'Promoted bootstrap verification timed out after 120 seconds.' }
    if ($verifyExitCode -ne 0) { throw "Promoted bootstrap rejected the runtime bundle (exitCode=$verifyExitCode)." }
    if ((Get-Cf7ReleaseGitOid $ProjectRoot 'HEAD^{commit}') -cne $publicationHead) {
        throw 'Publication parent changed during the installation transaction.'
    }
    & git --no-optional-locks -C $ProjectRoot diff --cached --quiet --no-ext-diff $publicationHead --
    if ($LASTEXITCODE -ne 0) { throw 'Publication index changed during the installation transaction.' }
    & git --no-optional-locks -C $ProjectRoot diff --quiet --no-ext-diff $publicationHead -- . ':(exclude)runtime' ':(exclude)CRAZYFLASHER7MercenaryEmpire.exe' ':(exclude)config/build/runtime-release-consensus.json'
    if ($LASTEXITCODE -ne 0) { throw 'Tracked inputs changed outside the deployment during installation.' }
} catch {
    $failure = $_
    $rollbackErrors = New-Object 'System.Collections.Generic.List[string]'
    $rollbackStep = {
        param([string]$Label,[scriptblock]$Action)
        try { & $Action }
        catch { $rollbackErrors.Add("$Label`: $($_.Exception.Message)") }
    }
    if ($installedConsensusRecord -and (Test-Path -LiteralPath $consensusRecordPath)) {
        & $rollbackStep 'remove new consensus record' { Remove-Item -LiteralPath $consensusRecordPath -Force }
    }
    if ($installedBootstrap -and (Test-Path -LiteralPath $liveBootstrap)) {
        & $rollbackStep 'remove new bootstrap' { Remove-Item -LiteralPath $liveBootstrap -Force }
    }
    if ($installedRuntime -and (Test-Path -LiteralPath $liveRuntime)) {
        & $rollbackStep 'remove new runtime' { Remove-Item -LiteralPath $liveRuntime -Recurse -Force }
    }
    if (Test-Path -LiteralPath $backupBootstrap) {
        & $rollbackStep 'restore previous bootstrap' { Move-Item -LiteralPath $backupBootstrap -Destination $liveBootstrap }
    }
    if (Test-Path -LiteralPath $backupRuntime) {
        & $rollbackStep 'restore previous runtime' { Move-Item -LiteralPath $backupRuntime -Destination $liveRuntime }
    }
    if ($hadConsensusRecord -and (Test-Path -LiteralPath $backupConsensusRecord)) {
        & $rollbackStep 'restore previous consensus record' { Move-Item -LiteralPath $backupConsensusRecord -Destination $consensusRecordPath }
    }
    $rollbackSuffix = if ($rollbackErrors.Count -eq 0) { '' } else { " Rollback errors: $([string]::Join(' | ', $rollbackErrors.ToArray()))" }
    throw "Runtime promotion rolled back: $($failure.Exception.Message)$rollbackSuffix"
} finally {
    $targetLock.Dispose()
}

Write-Host "[RuntimePromotion] OK request=$($request.requestId) signers=$($consensus.signerIdentities.Count) payload=$($consensus.payloadClosureHash)" -ForegroundColor Green
Write-Host "[RuntimePromotion] Recoverable previous bundle: $backupRoot" -ForegroundColor DarkGray
try {
    # Observability sidecar only; the deployed consensus record remains the authority.
    $promotePhases.completedAtUtc = [DateTime]::UtcNow.ToString('o')
    $promotePhases.totalSeconds = [Math]::Round(([DateTime]::Parse([string]$promotePhases.completedAtUtc).ToUniversalTime() - $promoteStartedAtUtc).TotalSeconds, 3)
    $promotePhaseRecord = [pscustomobject]@{
        schema = 'cf7-runtime-promotion-phases.v1'
        requestId = ([string]$request.requestId).ToUpperInvariant()
        startedAtUtc = [string]$promotePhases.startedAtUtc
        attestationsVerifiedAtUtc = [string]$promotePhases.attestationsVerifiedAtUtc
        completedAtUtc = [string]$promotePhases.completedAtUtc
        totalSeconds = [double]$promotePhases.totalSeconds
    }
    $promotePhasePath = Join-Path (Join-Path (Join-Path $QueueRoot 'results\_phases') ([string]$request.requestId)) `
        ('promotion-' + [Guid]::NewGuid().ToString('N').Substring(0, 16) + '.json')
    Write-Cf7QueueJsonAtomic -Path $promotePhasePath -Value $promotePhaseRecord
} catch {
    Write-Warning "Could not persist runtime promotion phase timings: $($_.Exception.Message)"
}
