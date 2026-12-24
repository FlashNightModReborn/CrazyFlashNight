[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$EvidenceRoot,
    [string]$BrowserPath,
    [string]$CollectionRoot,
    [string]$NodePath,
    [switch]$AcknowledgeLocalLicense
)
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'This entry requires the actual Windows/WebView2 machine.' }
$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
. (Join-Path $repo 'tools\swf2es-host-qualification\resolve-node.ps1')
$node = Resolve-CfnQualificationNode -NodePath $NodePath
$evidence = [IO.Path]::GetFullPath($EvidenceRoot)
if (-not [IO.Path]::IsPathRooted($EvidenceRoot) -or $evidence.TrimEnd('\') -eq $repo.TrimEnd('\') -or
    $evidence.StartsWith($repo.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) {
    throw 'EvidenceRoot must be an absolute private directory outside the repository.'
}
if ($CollectionRoot -and -not $AcknowledgeLocalLicense) { throw 'Commercial local work requires -AcknowledgeLocalLicense.' }
if ($CollectionRoot) {
    $CollectionRoot = [IO.Path]::GetFullPath($CollectionRoot)
    if (-not (Test-Path -LiteralPath $CollectionRoot -PathType Container)) { throw 'CollectionRoot must be the existing local installation.' }
    if ($evidence.TrimEnd('\') -eq $CollectionRoot.TrimEnd('\') -or $evidence.StartsWith($CollectionRoot.TrimEnd('\') + '\',[StringComparison]::OrdinalIgnoreCase)) {
        throw 'EvidenceRoot must be outside the collection installation.'
    }
}
foreach ($directory in @($evidence,$CollectionRoot) | Where-Object { $_ }) {
    $ancestor = $directory
    while ($ancestor) {
        if ((Test-Path -LiteralPath $ancestor) -and ((Get-Item -LiteralPath $ancestor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Reparse output/install paths are refused.' }
        $ancestor = [IO.Path]::GetDirectoryName($ancestor)
    }
}
if (Test-Path -LiteralPath $evidence) {
    if (-not (Test-Path -LiteralPath $evidence -PathType Container) -or @(Get-ChildItem -LiteralPath $evidence -Force).Count -gt 0) {
        throw 'Choose a fresh empty EvidenceRoot; existing evidence must not be overwritten.'
    }
}
New-Item -ItemType Directory -Path $evidence -Force | Out-Null
$log = Join-Path $evidence 'commands.log'
function Invoke-Checked([string]$Command, [string[]]$CommandArgs) {
    Get-Command $Command -ErrorAction Stop | Out-Null
    $global:LASTEXITCODE = $null
    $previousPreference = $ErrorActionPreference
    try {
        # Windows PowerShell wraps native stderr as ErrorRecords. Keep the full diagnostic log.
        $ErrorActionPreference = 'Continue'
        & $Command @CommandArgs 2>&1 | Tee-Object -FilePath $log -Append | Out-Host
    } finally { $ErrorActionPreference = $previousPreference }
    if ($LASTEXITCODE -isnot [int] -or $LASTEXITCODE -ne 0) { throw "$Command failed with exit code $LASTEXITCODE; preserve commands.log." }
}
if (-not $BrowserPath) {
    $BrowserPath = @(${env:ProgramFiles(x86)}, $env:ProgramFiles) | Where-Object { $_ } |
        ForEach-Object { Join-Path $_ 'Microsoft\Edge\Application\msedge.exe' } | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
}
if (-not $BrowserPath -or -not (Test-Path -LiteralPath $BrowserPath -PathType Leaf)) { throw 'Pass the real installed Edge/Chromium -BrowserPath.' }
$BrowserPath = [IO.Path]::GetFullPath($BrowserPath)
$environmentNames = @('PATH','CF7_TEST_BOOKSHELF_WEBVIEW','CF7_TEST_BOOKSHELF_ROOT','CF7_TEST_BOOKSHELF_CHAPTER','CF7_TEST_BOOKSHELF_LANGUAGE','CF7_TEST_BOOKSHELF_BACKEND','CF7_TEST_BOOKSHELF_REPORT')
$savedEnvironment = @{}
foreach ($name in $environmentNames) { $savedEnvironment[$name] = [Environment]::GetEnvironmentVariable($name,'Process') }
$rows = @()
Push-Location $PSScriptRoot
try {
    $env:PATH = (Split-Path -Parent $node) + ';' + $env:PATH
    if (-not (Test-Path 'node_modules\@swf2es\player\package.json')) {
        Invoke-Checked 'npm.cmd' @('ci','--ignore-scripts','--no-audit','--no-fund')
    }
    Invoke-Checked 'node' @('verify.mjs')
    Invoke-Checked 'node' @('build.mjs','--check')
    Invoke-Checked 'node' @((Join-Path $repo 'tools\test-bookshelf-original.js'))
    foreach ($test in @('test-storage.mjs','test-lifecycle.mjs','test-wrapper-loading.mjs','test-private-aot.mjs')) { Invoke-Checked 'node' @($test) }
    Invoke-Checked 'node' @('test-browser.mjs',"--browser=$BrowserPath",("--out=" + (Join-Path $evidence 'browser')))
    Invoke-Checked 'node' @('test-browser-lifecycle.mjs',"--browser=$BrowserPath",("--out=" + (Join-Path $evidence 'input')))
    Invoke-Checked 'node' @('test-browser-storage.mjs',"--browser=$BrowserPath",("--out=" + (Join-Path $evidence 'storage')))
    $project = Join-Path $repo 'launcher\tests\Launcher.Tests.csproj'
    Invoke-Checked 'dotnet' @('build',$project,'-c','Release','-p:CF7BookshelfWebViewTest=true','-v','minimal')
    $env:CF7_TEST_BOOKSHELF_WEBVIEW='1'; $env:CF7_TEST_BOOKSHELF_ROOT=$repo
    foreach ($chapter in 1..6) {
        $languages = if ($chapter -eq 1) { @('cn') } else { @('cn','en') }
        foreach ($language in $languages) { foreach ($backend in @('ruffle','swf2es')) {
            $row = [ordered]@{ variant="$chapter-$language"; backend=$backend; status='NOT_RUN'; playerQualified=$false }
            if ($chapter -gt 1 -and -not $CollectionRoot) {
                $row.status='BLOCKED_LOCAL_LICENSED_ASSETS_NOT_SELECTED'; $rows += [pscustomobject]$row; continue
            }
            $env:CF7_TEST_BOOKSHELF_CHAPTER=[string]$chapter; $env:CF7_TEST_BOOKSHELF_LANGUAGE=$language; $env:CF7_TEST_BOOKSHELF_BACKEND=$backend
            $env:CF7_TEST_BOOKSHELF_REPORT=Join-Path $evidence "native-cf$chapter-$language-$backend.json"
            Invoke-Checked 'dotnet' @('test',$project,'--no-build','--no-restore','-c','Release','--filter','FullyQualifiedName~BookshelfOriginalWebViewTests','--logger','console;verbosity=normal')
            if (-not (Test-Path $env:CF7_TEST_BOOKSHELF_REPORT -PathType Leaf)) { throw 'Native test produced no evidence; a skipped test is not a pass.' }
            $row.status = if ($chapter -gt 1 -and $backend -eq 'swf2es') { 'PASS_EXPLICIT_NOT_QUALIFIED_BOUNDARY' } else { 'PASS_NATIVE_HANDLER_CONTROLS_ONLY' }
            $rows += [pscustomobject]$row
        }}
    }
    if ($CollectionRoot) {
        Invoke-Checked 'node' @('private-aot.mjs','--variant=all',"--collection-root=$CollectionRoot",("--out=" + (Join-Path $evidence 'private-aot')),'--ack-local-license')
    }
} finally {
    [ordered]@{schema='cfn526.bookshelf-windows.v1';scope='isolated production native resource handler with fixture panel admission; no standard Steam-entry or full-player certification';
        nodeVersion=(& $node --version);
        status='REVIEW_INDIVIDUAL_ROWS_AND_COMMAND_LOG';rows=$rows;commercialOutputsPrivate=$true;uploadCommercialDerivatives=$false;
        realHostJourney='NOT_RUN: execute docs/bookshelf-series-integration.md CFN-526 local production journey'} |
        ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $evidence 'windows-matrix.json') -Encoding UTF8
    foreach ($name in $environmentNames) { [Environment]::SetEnvironmentVariable($name,$savedEnvironment[$name],'Process') }
    Pop-Location
}
Write-Host 'Native leaf checks completed. Player qualification still requires the documented real Host journey. Keep private AOT modules and browser profiles on this machine.'
