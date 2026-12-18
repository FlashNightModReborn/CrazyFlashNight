#requires -Version 5.1
# Dot-source from the reviewed checkout. A trusted receipt and clean test
# resources are inputs. No registry writes, process termination or deployment.
function Expand-Cf7FieldCandidate {
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$Archive,
          [Parameter(Mandatory)][string]$ArchiveSha256,
          [Parameter(Mandatory)][string]$Destination)
    $ErrorActionPreference = 'Stop'
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $stream = [IO.File]::OpenRead((Get-Item -LiteralPath $Archive).FullName)
    try {
        if ((Get-FileHash -InputStream $stream -Algorithm SHA256).Hash -ine $ArchiveSha256) {
            throw 'Candidate ZIP hash mismatch'
        }
        # Keep the verified archive open without write/delete sharing through extraction.
        $null = New-Item -ItemType Directory -Path $Destination
        [IO.Compression.ZipFile]::ExtractToDirectory($stream.Name, (Get-Item -LiteralPath $Destination).FullName)
    } finally { $stream.Dispose() }
}

function Assert-Cf7FieldBootstrap {
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$TestRoot,
          [Parameter(Mandatory)][string]$ManifestSha256)
    $ErrorActionPreference = 'Stop'
    $name = 'CRAZYFLASHER7MercenaryEmpire.exe'
    $manifest = Join-Path $TestRoot 'runtime\cf7-runtime-manifest.tsv'
    $exe = Get-Item -LiteralPath (Join-Path $TestRoot $name) -Force
    if ($exe.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected bootstrap link' }
    $stream = [IO.File]::OpenRead($manifest)
    try {
        if ((Get-FileHash -InputStream $stream -Algorithm SHA256).Hash -ine $ManifestSha256) {
            throw 'Installed manifest hash mismatch'
        }
        $entries = @(Get-Content -LiteralPath $manifest -Encoding UTF8 |
            Where-Object { $_.StartsWith("file" + [char]9 + $name + [char]9, [StringComparison]::Ordinal) })
        if ($entries.Count -ne 1) { throw 'Expected exactly one root bootstrap record' }
        $fields = $entries[0].Split([char]9)
        if ($fields.Count -ne 4 -or $fields[2] -cnotmatch '^[0-9]+$' -or
            $fields[3] -notmatch '^[0-9a-f]{64}$' -or $exe.Length -ne [long]$fields[2] -or
            (Get-FileHash -LiteralPath $exe.FullName -Algorithm SHA256).Hash -ine $fields[3]) {
            throw 'Installed bootstrap size or SHA-256 mismatch'
        }
    } finally { $stream.Dispose() }
}

function Copy-Cf7FieldSteamClient {
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$BaseGameRoot,
          [Parameter(Mandatory)][string]$CaseRoot)
    $ErrorActionPreference = 'Stop'
    $relative = 'CrazyFlasher7StandAloneStarter_Data\Plugins\x86_64\steam_api64.dll'
    $source = Get-Item -LiteralPath (Join-Path $BaseGameRoot $relative)
    $target = Join-Path $CaseRoot $relative
    $signature = Get-AuthenticodeSignature -LiteralPath $source.FullName
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '(^|,\s*)O=Valve Corp\.(,|$)') {
        throw 'Expected the signed Steam client library from the authorized installation'
    }
    New-Item -ItemType Directory -Path (Split-Path -Parent $target) | Out-Null
    [IO.File]::Copy($source.FullName, $target, $false)
    if ((Get-FileHash -LiteralPath $source.FullName).Hash -ne (Get-FileHash -LiteralPath $target).Hash) {
        throw 'Steam client copy mismatch'
    }
}

function Export-Cf7FieldStartup {
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$LogPath,
          [Parameter(Mandatory)][string]$Destination,
          [Parameter(Mandatory)][int]$CorePid,
          [Parameter(Mandatory)][long]$CreationFileTime)
    $ErrorActionPreference = 'Stop'
    # Called after the bounded native observation. The verifier also logs a
    # bootstrap start, so split on real host selections, not on start banners.
    $created = $CreationFileTime.ToString('X16')
    $lines = @(Get-Content -LiteralPath $LogPath -Encoding UTF8)
    $native = '^\[[^]]+\] \[bootstrap\] \[INFO\] '
    $managed = '^\[[^]]+\] \[core-startup\] \[INFO\] '
    $hostRow = $native + '\[core-host\] build='
    $processRow = $native + '\[(?:startup-handoff|core-host)\] .*?childPid=(\d+)\b'
    $receipt = $managed + "core\.handoff v=1 attempt=([0-9a-f]{32}) pid=$CorePid created=$created phase=(managed-entered|startup-failed)$"
    $start = -1
    for ($i = 0; $i -lt $lines.Count; $i++) {
        if ($lines[$i] -cmatch $hostRow) { $start = $i }
    }
    if ($start -lt 0) { throw 'No host selection observed' }
    $attempt = $null
    $bound = $false
    $selected = for ($i = $start; $i -lt $lines.Count; $i++) {
        $line = $lines[$i]
        if ($line -cmatch $hostRow) { $line }
        elseif ($line -cmatch $processRow) {
            if ([int]$Matches[1] -ne $CorePid) { throw 'Concurrent or stale Core process' }
            if ($line.Contains('phase=process-created ')) { $bound = $true }
            $line
        } elseif ($line -cmatch $receipt) {
            if ($attempt -and $attempt -cne $Matches[1]) { throw 'Ambiguous managed attempt' }
            $attempt = $Matches[1]
            if ($i -gt $start -and $Matches[2] -eq 'managed-entered' -and
                $lines[$i - 1] -cmatch ($managed + 'core\.main_enter ')) { $lines[$i - 1] }
            $line
        }
    }
    if (!$bound -or !$attempt) { throw 'Missing child or same-process managed receipt. Keep raw log for diagnosis.' }
    $stream = [IO.File]::Open($Destination, 'CreateNew', 'Write', 'None')
    try {
        $bytes = [Text.Encoding]::UTF8.GetBytes(($selected -join [Environment]::NewLine) + [Environment]::NewLine)
        $stream.Write($bytes, 0, $bytes.Length)
    } finally { $stream.Dispose() }
    return $attempt
}

function Assert-Cf7FieldPresentation {
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$LogPath,
          [Parameter(Mandatory)][int]$CorePid)
    $ErrorActionPreference = 'Stop'
    # Use the private log copied immediately after this exit. Ready is emitted
    # before the compositor necessarily presents a frame. Never infer rendering
    # from a save confirmation, a process exit, or a preceding launch.
    $log = Get-Content -LiteralPath $LogPath -Encoding UTF8 -Raw
    $starts = [regex]::Matches($log, '(?m)^[0-9:.]+ event=world_pointer_bridge_start session=(\d+) hostPid=(\d+) ')
    if (!$starts.Count -or $starts[$starts.Count - 1].Groups[2].Value -ne [string]$CorePid) {
        throw 'Missing input bridge for the current Core'
    }
    $last = $starts[$starts.Count - 1]
    $session = $last.Groups[1].Value
    $tail = $log.Substring($last.Index)
    if ($tail -match 'event=world_pointer_bridge FAIL|event=world_compositor_failed|Flash close timed out|Exit guard fired') {
        throw 'Input, rendering or shutdown failure in this launch'
    }
    if ($tail -notmatch "(?m)^[0-9:.]+ event=world_pointer_bridge READY .*hostSession=$session\b" -or
        $tail -notmatch '(?m)^[0-9:.]+ event=world_compositor_frame .*presented=[1-9]\d*\b') {
        throw 'Input readiness or presented frame missing'
    }
    if ($tail -notmatch '\[Guardian\] Flash Player exited, code=0,') {
        throw 'Flash exit code 0 not observed'
    }
}
