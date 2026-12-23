[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$EvidenceRoot,
    [Parameter(Mandatory = $true)][string]$BrowserPath,
    [Parameter(Mandatory = $true)][string]$CorpusCache,
    [string]$NodePath
)
$ErrorActionPreference = 'Stop'
$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..')).TrimEnd('\')
$out = [IO.Path]::GetFullPath($EvidenceRoot).TrimEnd('\')
$BrowserPath = [IO.Path]::GetFullPath($BrowserPath)
$CorpusCache = [IO.Path]::GetFullPath($CorpusCache)
if ($out.Equals($repo, [StringComparison]::OrdinalIgnoreCase) -or
    $out.StartsWith($repo + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Evidence must be outside the checkout.' }
if (Test-Path -LiteralPath $out) { throw 'Use a fresh evidence directory; do not overwrite prior receipts.' }
if (-not (Test-Path -LiteralPath $BrowserPath -PathType Leaf)) { throw 'A real Edge/Chromium executable is required.' }
. (Join-Path $PSScriptRoot 'resolve-node.ps1')
$node = Resolve-CfnQualificationNode -NodePath $NodePath
$ps = (Get-Command powershell.exe -ErrorAction Stop).Source
New-Item -ItemType Directory -Path $out -Force | Out-Null
$results = New-Object 'System.Collections.Generic.List[object]'
function Run-Step([string]$Name, [string]$Executable, [string[]]$Arguments, [string]$Directory = $repo) {
    Push-Location $Directory
    try {
        $prior = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
        $code = $null
        # A failed process launch must not inherit a previous command's zero exit.
        $global:LASTEXITCODE = $null
        try {
            & $Executable @Arguments *> (Join-Path $out ($Name + '.log'))
            if ($LASTEXITCODE -is [int]) { $code = $LASTEXITCODE }
        } catch { $_ | Out-String | Add-Content -LiteralPath (Join-Path $out ($Name + '.log')) }
        finally { $ErrorActionPreference = $prior }
        $status = if ($null -eq $code) {'BLOCKED'} elseif ($code -eq 0) {'PASS'} else {'FAIL'}
        $results.Add([pscustomobject]@{Name=$Name; ExitCode=$code; Status=$status})
    } finally { Pop-Location }
}
$environmentNames = @('PATH','CF7_NODE_EXE','CFN_BROWSER_EXECUTABLE','CFN_PLAYWRIGHT_MODULE','CFN_STAGE_SOFTWARE_GL',
    'CFN_STAGE_TEST_TIMEOUT_MS','CFN_STAGE_RUNTIME_DIR')
$previousEnvironment = @{}
foreach ($name in $environmentNames) { $previousEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
$env:CFN_BROWSER_EXECUTABLE = $BrowserPath
$env:CFN_PLAYWRIGHT_MODULE = Join-Path $repo 'tools\swf2es-consumer-qualification\node_modules\playwright-core'
# Hardware defaults and production timeouts remain unchanged. No unsafe browser flags.
Remove-Item Env:CFN_STAGE_SOFTWARE_GL -ErrorAction SilentlyContinue
Remove-Item Env:CFN_STAGE_TEST_TIMEOUT_MS -ErrorAction SilentlyContinue
Remove-Item Env:CFN_STAGE_RUNTIME_DIR -ErrorAction SilentlyContinue
try {
    $env:PATH = (Split-Path -Parent $node) + ';' + $env:PATH
    $env:CF7_NODE_EXE = $node
    Run-Step 'stage-assets' $node @('tools/stage-motion/verify.mjs')
    Run-Step 'bookshelf-assets' $node @('tools/bookshelf-original-runtime/verify.mjs')
    Run-Step 'bookshelf-contract' $node @('tools/test-bookshelf-original.js')
    Run-Step 'stage-lifecycle' $node @('tools/stage-motion/test-lifecycle.cjs')
    Run-Step 'stage-avm1-browser' $node @('tools/test-stage-motion-browser.js')
    Run-Step 'stage-as3-browser' $node @('tools/test-stage-film-browser.js')
    # The canonical runner captures the real input tick and evidence window before run_tests.ps1.
    Run-Step 'launcher-restore' 'dotnet.exe' @('restore',(Join-Path $repo 'launcher\tests\Launcher.Tests.csproj'))
    Run-Step 'launcher-full-tests' $ps @('-NoProfile','-ExecutionPolicy','Bypass','-File',
        (Join-Path $repo 'tools\run-focus-sol-recheck.ps1'),'-Phase','integration','-Canonical',
        '-ResultsDirectory',(Join-Path $out 'launcher-tests'))
    Run-Step 'release-policy-tests' $ps @('-NoProfile','-ExecutionPolicy','Bypass','-File',
        (Join-Path $repo 'tools\test-runtime-release-policy.ps1'))
    $corpus = Join-Path $repo 'tools\swf2es-consumer-qualification'
    Run-Step 'corpus-node' $node @('corpus.mjs','--cache',$CorpusCache,'--out',(Join-Path $out 'corpus-node.json')) $corpus
    Run-Step 'corpus-edge' $node @('corpus.mjs','--cache',$CorpusCache,'--out',(Join-Path $out 'corpus-edge.json'),
        '--engine','chromium','--browser',$BrowserPath) $corpus
    Run-Step 'headless' $node @('headless.mjs','--cache',$CorpusCache,'--out',(Join-Path $out 'headless.json')) $corpus
    Run-Step 'lifecycle' $node @('lifecycle.mjs','--cache',$CorpusCache,'--out',(Join-Path $out 'lifecycle.json')) $corpus
} finally {
    foreach ($name in $environmentNames) { [Environment]::SetEnvironmentVariable($name, $previousEnvironment[$name], 'Process') }
    [ordered]@{
        Schema = 'cf7.swf2es.native-qualification.v1'; AutomaticResults = @($results.ToArray())
        NodeVersion = (& $node --version)
        ProductionAuthorized = $false; Promoted = $false
        RemainingManualGates = @('real WebView2/Host input and audio','11 legal chapter variants',
            'native FP reference','storage crash/restart','ten open/close cycles with private-memory control')
        Note = 'Corpus known failures remain FAIL; inspect first divergences. This runner never publishes or signs player qualification.'
    } | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath (Join-Path $out 'native-receipt.json') -Encoding UTF8
}
if (@($results | Where-Object {$_.ExitCode -ne 0}).Count -gt 0) { exit 1 }
