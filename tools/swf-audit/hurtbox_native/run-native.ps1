[CmdletBinding()]
param(
    [string]$PlayerPath = '',
    [string]$Python = 'python',
    [ValidatePattern('^[a-zA-Z0-9-]{1,64}$')][string]$RunId = [Guid]::NewGuid().ToString('N'),
    [ValidateRange(30, 1800)][int]$CompileTimeoutSeconds = 300,
    [ValidateRange(5, 120)][int]$ObservationTimeoutSeconds = 30
)

# Run only in the separately authorized native B phase. No production publish.
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'Native B requires Windows, actual CS6 and FP20.' }
chcp.com 65001 | Out-Null
$utf8 = [Text.UTF8Encoding]::new($false)
[Console]::InputEncoding = $utf8
[Console]::OutputEncoding = $utf8
$OutputEncoding = $utf8
$repo = Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $PSScriptRoot))
$out = Join-Path $repo ('tmp/cfn514-native/' + $RunId)
if (Test-Path -LiteralPath $out) { throw 'Run directory already exists; preserve it and use a fresh run ID.' }
New-Item -ItemType Directory -Path $out | Out-Null
if (-not $PlayerPath) { $PlayerPath = Join-Path $repo 'Adobe Flash Player 20.exe' }
$PlayerPath = (Resolve-Path -LiteralPath $PlayerPath).Path
$pythonExe = (Get-Command $Python -ErrorAction Stop).Source
if ($pythonExe -like '*Microsoft\WindowsApps*') { throw 'Select an installed Python, not a WindowsApps alias.' }
$collector = $null
$player = $null
$exitCode = 3

function Quote-Argument([string]$Value) { return '"' + $Value.Replace('"', '\"') + '"' }
function File-Identity([string]$Path) {
    $item = Get-Item -LiteralPath $Path
    return [ordered]@{path=$item.FullName; sha256=(Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant();
        bytes=$item.Length; version=$item.VersionInfo.FileVersion}
}
function Save-Json([string]$Path, $Value) {
    [IO.File]::WriteAllText($Path, ($Value | ConvertTo-Json -Depth 8) + "`n", $utf8)
}

try {
    $collectorArgs = @('-B', '-X', 'utf8', (Quote-Argument (Join-Path $PSScriptRoot 'collect.py')),
        '--serve-movie', '--out', (Quote-Argument $out), '--run-id', $RunId, '--timeout', [string]($CompileTimeoutSeconds + $ObservationTimeoutSeconds + 120))
    $collector = Start-Process -FilePath $pythonExe -ArgumentList $collectorArgs -PassThru -NoNewWindow `
        -RedirectStandardOutput (Join-Path $out 'collector-stdout.txt') -RedirectStandardError (Join-Path $out 'collector-stderr.txt')
    $readyPath = Join-Path $out 'collector-ready.json'
    $readyDeadline = [DateTime]::UtcNow.AddSeconds(10)
    while (-not (Test-Path -LiteralPath $readyPath)) {
        if ($collector.HasExited -or [DateTime]::UtcNow -gt $readyDeadline) { throw 'Local collector did not become ready.' }
        Start-Sleep -Milliseconds 100
    }
    $ready = Get-Content -Raw -Encoding UTF8 -LiteralPath $readyPath | ConvertFrom-Json
    & $pythonExe -B -X utf8 (Join-Path $PSScriptRoot 'prepare.py') --repo $repo --out $out --run-id $RunId --port $ready.port
    if ($LASTEXITCODE -ne 0) { throw 'Native source preparation failed.' }
    $target = Join-Path $out 'movie/HurtboxOracle.xfl'
    # CS6 resolves relative publish paths from the XFL project parent.
    $swf = Join-Path $out 'HurtboxOracle.swf'
    $task = Get-ScheduledTask -TaskName 'FlashCS6Task'
    if ($task.Actions.Count -ne 1) { throw 'CS6 task identity is ambiguous.' }
    $cs6Path = $task.Actions[0].Execute
    $compileStarted = [DateTime]::UtcNow.ToString('o')
    & powershell.exe -NoProfile -InputFormat None -ExecutionPolicy Bypass -File (Join-Path $repo 'scripts/compile_test.ps1') `
        -Target $target -PublishOnly -VerifySwf $swf -TimeoutSeconds $CompileTimeoutSeconds 2>&1 |
        Tee-Object -FilePath (Join-Path $out 'compile-console.txt')
    $compileExit = $LASTEXITCODE
    foreach ($name in @('compiler_errors.txt', 'compile_output.txt')) {
        $source = Join-Path $repo ('scripts/' + $name)
        if (Test-Path -LiteralPath $source) { Copy-Item -LiteralPath $source -Destination (Join-Path $out $name) }
    }
    if ($compileExit -ne 0) { throw ('CS6 did not complete its existing fresh 0/0/SWF gates: ' + $compileExit) }
    $identity = [ordered]@{
        schema='cfn514-native-identity.v1'; run_id=$RunId; machine=$env:COMPUTERNAME; source_root=$repo; movie_url=$ready.url;
        compile_started_utc=$compileStarted; compile_finished_utc=[DateTime]::UtcNow.ToString('o'); compile_exit=$compileExit;
        source_manifest=(File-Identity (Join-Path $out 'source-manifest.json'));
        cs6=(File-Identity $cs6Path); player=(File-Identity $PlayerPath); swf=(File-Identity $swf);
        compiler_errors=(File-Identity (Join-Path $out 'compiler_errors.txt'));
        compile_output=(File-Identity (Join-Path $out 'compile_output.txt'));
        native_promotion=$false; gameplay_status='NOT_RUN'
    }
    Save-Json (Join-Path $out 'native-identity.json') $identity
    if ($ready.url -cnotmatch "^http://127\.0\.0\.1:[0-9]+/$RunId/HurtboxOracle\.swf$") { throw 'Unexpected local movie URL' }
    $player = Start-Process -FilePath $PlayerPath -ArgumentList $ready.url -WorkingDirectory (Split-Path -Parent $swf) -PassThru
    $deadline = [DateTime]::UtcNow.AddSeconds($ObservationTimeoutSeconds)
    $receivedPath = Join-Path $out 'collector-result.json'
    while (-not (Test-Path -LiteralPath $receivedPath)) {
        if ($collector.HasExited -or [DateTime]::UtcNow -gt $deadline) { throw 'FP20 did not provide a complete observation set.' }
        Start-Sleep -Milliseconds 100
    }
    & $pythonExe -B -X utf8 (Join-Path $PSScriptRoot 'parse_trace.py') --trace (Join-Path $out 'native-trace.txt') `
        --run-id $RunId --identity-dir $out --out (Join-Path $out 'native-report.json')
    $exitCode = $LASTEXITCODE
    Write-Host ('Native E01/E02 evidence: ' + $out + '; E03 remains NOT_RUN.')
} catch {
    Save-Json (Join-Path $out 'runner-failure.json') ([ordered]@{run_id=$RunId; status='INCONCLUSIVE'; reason=$_.Exception.Message})
    Write-Error -ErrorAction Continue $_
} finally {
    # Own collector only. Never terminate CS6 or another session's player.
    if ($collector -and -not $collector.HasExited) { $collector.Kill(); [void]$collector.WaitForExit(5000) }
    if ($player -and -not $player.HasExited) {
        [void]$player.CloseMainWindow()
        if (-not $player.WaitForExit(3000)) { Write-Warning ('Owned FP20 window remains open, PID ' + $player.Id) }
    }
}
exit $exitCode
