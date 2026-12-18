#requires -Version 5.1
# Run on a local temporary fixture. Never execute files from the test archive.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'FieldHandoff.ps1')
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = Join-Path ([IO.Path]::GetTempPath()) ('cf7 485-' + [guid]::NewGuid().ToString('N'))
$source = Join-Path $root 'source'
$case = Join-Path $root 'clean copy'
$zip = Join-Path $root 'candidate.zip'
$exe = 'CRAZYFLASHER7MercenaryEmpire.exe'
$manifest = 'runtime\cf7-runtime-manifest.tsv'
function Assert-FieldRejection([scriptblock]$Action, [string]$Expected) {
    try { & $Action } catch {
        if ($_.Exception.Message -notlike $Expected) { throw }
        return
    }
    throw "Expected rejection: $Expected"
}
New-Item -ItemType Directory -Path (Join-Path $source 'runtime') | Out-Null
$original = Join-Path $source $exe
[IO.File]::WriteAllText($original, 'abcdef')
$row = @('file', $exe, '6', (Get-FileHash -LiteralPath $original).Hash) -join [char]9
[IO.File]::WriteAllLines((Join-Path $source $manifest), @('cf7-runtime-manifest-v2', $row))
$hash = (Get-FileHash -LiteralPath (Join-Path $source $manifest)).Hash
[IO.Compression.ZipFile]::CreateFromDirectory($source, $zip)
$zipHash = (Get-FileHash -LiteralPath $zip).Hash
Assert-FieldRejection { Expand-Cf7FieldCandidate $zip ('0' * 64) $case } '*ZIP hash mismatch*'
if (Test-Path -LiteralPath $case) { throw 'Extracted before authenticating archive' }
Expand-Cf7FieldCandidate $zip $zipHash $case
Assert-FieldRejection { Expand-Cf7FieldCandidate $zip $zipHash $case } '*'
Assert-Cf7FieldBootstrap $case $hash
$installed = Join-Path $case $exe
$tsv = Join-Path $case $manifest
[IO.File]::WriteAllText($installed, 'abcdeg')
Assert-FieldRejection { Assert-Cf7FieldBootstrap $case $hash } '*bootstrap size*'
[IO.File]::WriteAllText($installed, 'abc')
Assert-FieldRejection { Assert-Cf7FieldBootstrap $case $hash } '*bootstrap size*'
Copy-Item -LiteralPath $original -Destination $installed -Force
[IO.File]::AppendAllText($tsv, $row)
Assert-FieldRejection { Assert-Cf7FieldBootstrap $case $hash } '*manifest hash*'
Assert-FieldRejection { Assert-Cf7FieldBootstrap $case (Get-FileHash -LiteralPath $tsv).Hash } '*exactly one*'
[IO.File]::WriteAllText($tsv, 'cf7-runtime-manifest-v2')
Assert-FieldRejection { Assert-Cf7FieldBootstrap $case (Get-FileHash -LiteralPath $tsv).Hash } '*exactly one*'

$plugin = Join-Path $source 'CrazyFlasher7StandAloneStarter_Data\Plugins\x86_64'
New-Item -ItemType Directory -Path $plugin | Out-Null
Copy-Item -LiteralPath $original -Destination (Join-Path $plugin 'steam_api64.dll')
Assert-FieldRejection { Copy-Cf7FieldSteamClient $source $case } '*signed Steam client*'
if (Test-Path -LiteralPath (Join-Path $case 'CrazyFlasher7StandAloneStarter_Data')) {
    throw 'Copied an untrusted Steam library'
}

$log = Join-Path $root 'bootstrap.log'
$first = Join-Path $root 'first.txt'
$reload = Join-Path $root 'reload.txt'
$native = '[2026-12-19 03:00:01.999] [bootstrap] [INFO]'
$managed = '[2026-12-19 03:00:02.001] [core-startup] [INFO]'
$old = 'a' * 32
$new = 'b' * 32
$lines = @(
    "$native [core-host] build=19045 selected=win10-compat"
    "$native [startup-handoff] phase=process-created childPid=31 identityKnown=1"
    "$native [core-host] childPid=31 shadowStack=no queryError=0"
    "$managed core.main_enter projectRoot=fixture"
    "$managed core.handoff v=1 attempt=$old pid=31 created=000000000000000A phase=managed-entered"
    "$native [startup-handoff] phase=managed-entered childPid=31 managedEntered=1"
)
[IO.File]::WriteAllLines($log, $lines)
if ((Export-Cf7FieldStartup $log $first 31 10) -cne $old) { throw 'First identity mismatch' }
Assert-FieldRejection { Export-Cf7FieldStartup $log $first 31 10 } '*'
Assert-FieldRejection { Export-Cf7FieldStartup $log $reload 32 10 } '*stale*'
Assert-FieldRejection { Export-Cf7FieldStartup $log $reload 31 11 } '*Missing child*'
$next = @($lines | ForEach-Object { $_.Replace($old,$new).Replace('000A','000B').Replace('win10-compat','standard') })
[IO.File]::AppendAllLines($log, [string[]]$next)
if ((Export-Cf7FieldStartup $log $reload 31 11) -cne $new) { throw 'Reload identity mismatch' }
$evidence = Get-Content -LiteralPath $reload
if ($evidence.Count -ne 6 -or ($evidence -match "$old|win10-compat") -or
    !($evidence -match 'core\.main_enter') -or !($evidence -match "attempt=$new")) { throw 'Incorrect receipt' }
[IO.File]::AppendAllLines($log, [string[]]@($lines[4].Replace('000A','000B')))
Assert-FieldRejection { Export-Cf7FieldStartup $log (Join-Path $root 'invalid.txt') 31 11 } '*Ambiguous*'
$failure = Join-Path $root 'failure.txt'
$terminal = @(
    $lines[4].Replace('managed-entered','startup-failed')
    "$native [startup-handoff] phase=startup-failed childPid=31 managedEntered=1 terminalReport=1"
)
[IO.File]::WriteAllLines($log, [string[]]($lines[0..4]+$terminal))
if ((Export-Cf7FieldStartup $log $failure 31 10) -cne $old -or
    !(Select-String -LiteralPath $failure -Pattern 'core\.handoff .*phase=startup-failed' -Quiet)) {
    throw 'Managed terminal cause omitted'
}
$render = @(
    '01:02:03.100 event=world_pointer_bridge_start session=12 hostPid=31 source=0x01'
    '01:02:03.200 event=world_pointer_bridge READY imports=121 hostSession=12 brokerPid=77'
    '01:02:03.300 event=world_compositor_frame received=5 presented=6'
    '01:02:03.400 [Guardian] Flash Player exited, code=0, uptime=15.0s'
) -join [Environment]::NewLine
[IO.File]::WriteAllText($log, $render)
Assert-Cf7FieldPresentation $log 31
Assert-FieldRejection { Assert-Cf7FieldPresentation $log 32 } '*current Core*'
foreach ($invalid in @($render.Replace('hostSession=12','hostSession=1'),
                       $render.Replace('presented=6','presented=0'),
                       $render.Replace('code=0','code=-1'),
                       ($render + ' event=world_compositor_failed reason=tick'))) {
    [IO.File]::WriteAllText($log, $render + [Environment]::NewLine + $invalid)
    Assert-FieldRejection { Assert-Cf7FieldPresentation $log 31 } '*'
}
Write-Host 'PASS extraction, root hash, Steam library, process receipts, terminal failure, rendering and Flash exit'
