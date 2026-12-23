[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][ValidateRange(1, 2147483647)][int]$RootProcessId,
    [Parameter(Mandatory = $true)][string]$EvidenceRoot,
    [ValidateRange(10, 7200)][int]$DurationSeconds = 300,
    [ValidateRange(250, 10000)][int]$IntervalMilliseconds = 1000
)
$ErrorActionPreference = 'Stop'
$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..')).TrimEnd('\')
$out = [IO.Path]::GetFullPath($EvidenceRoot).TrimEnd('\')
if ($out.Equals($repo, [StringComparison]::OrdinalIgnoreCase) -or
    $out.StartsWith($repo + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Evidence must be outside the checkout.' }
New-Item -ItemType Directory -Path $out -Force | Out-Null
$csv = Join-Path $out 'windows-process-memory.csv'
if (Test-Path -LiteralPath $csv) { throw 'Use a fresh evidence directory; previous measurements are immutable.' }
$clock = [Diagnostics.Stopwatch]::StartNew()
$samples = 0
while ($clock.Elapsed.TotalSeconds -lt $DurationSeconds) {
    if (-not (Get-Process -Id $RootProcessId -ErrorAction SilentlyContinue)) { break }
    $processes = @(Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name)
    $owned = New-Object 'System.Collections.Generic.HashSet[uint32]'
    [void]$owned.Add([uint32]$RootProcessId)
    do {
        $changed = $false
        foreach ($entry in $processes) {
            if ($owned.Contains([uint32]$entry.ParentProcessId) -and $owned.Add([uint32]$entry.ProcessId)) { $changed = $true }
        }
    } while ($changed)
    foreach ($processIdValue in $owned) {
        $process = Get-Process -Id $processIdValue -ErrorAction SilentlyContinue
        if ($null -eq $process) { continue }
        try {
            $row = [pscustomobject]@{
                Sample = $samples; ElapsedMs = [long]$clock.Elapsed.TotalMilliseconds
                ProcessId = $processIdValue; Name = $process.ProcessName
                PrivateBytes = $process.PrivateMemorySize64; WorkingSetBytes = $process.WorkingSet64
                CpuSeconds = $process.TotalProcessorTime.TotalSeconds
            }
        } catch { continue } # A child can exit between enumeration and the snapshot.
        $row | Export-Csv -LiteralPath $csv -NoTypeInformation -Append -Encoding UTF8
    }
    $samples++
    Start-Sleep -Milliseconds $IntervalMilliseconds
}
[pscustomobject]@{
    Schema = 'cf7.swf2es.windows-memory.v1'; Samples = $samples; DurationMs = $clock.Elapsed.TotalMilliseconds
    Scope = 'Host descendant process private bytes; no command lines, Steam identity, save bytes or paths'
    Unmeasured = @('V8 heap attribution', 'WASM buffers attribution', 'GPU residency', 'decoded audio PCM')
    ForcedGc = $false; ForcedContextLoss = $false; Upload = $false
    Qualification = 'Observation only; record ten real open/close cycles and an unobserved control separately'
} | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $out 'windows-process-memory.json') -Encoding UTF8
if ($samples -eq 0) { throw 'No live root process was observed.' }
