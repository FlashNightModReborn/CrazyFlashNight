param(
    [string]$GameRoot,
    [Parameter(Mandatory=$true)][ValidatePattern('^cf7_agent_[A-Za-z0-9_-]{1,64}$')][string]$SeedSlot,
    [ValidateSet('pierce','normal')][string]$Variant='pierce',
    [ValidateSet('short','full','contact','crit')][string]$Profile='full'
)
$ErrorActionPreference='Stop'
if (!$GameRoot) { $GameRoot=Join-Path $PSScriptRoot '../../..' }
$project=(Resolve-Path -LiteralPath $GameRoot).Path
$node=(Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$python=(Get-Command python.exe -CommandType Application | Select-Object -First 1).Source
& $python -c "import sys;assert sys.version_info>=(3,10)"
if ($LASTEXITCODE -ne 0) { throw 'Python 3.10+ required' }
$prevDotnet=$env:DOTNET_ROOT
$prevDotnet64=$env:DOTNET_ROOT_X64
$prevUtf=$env:PYTHONIOENCODING
Push-Location -LiteralPath $project
try {
    . (Join-Path $project 'launcher/resolve-dotnet.ps1')
    $env:DOTNET_ROOT=Split-Path -Parent (Resolve-Cf7Dotnet -ProjectRoot $project)
    $env:DOTNET_ROOT_X64=$env:DOTNET_ROOT
    $env:PYTHONIOENCODING='utf-8'
    $report=$null
    & $node (Join-Path $PSScriptRoot 'drive.cjs') $project $SeedSlot ($Variant.ToLowerInvariant()) ($Profile.ToLowerInvariant()) | ForEach-Object {
        if ($_ -match '^gym-session ([a-f0-9]{14})$') {
            $report=Join-Path $project "tmp/workbench-live-e2e/cfn531/session-$($Matches[1])/summary.json"
        }
        Write-Host $_
    }
    if ($LASTEXITCODE -ne 0 -or !$report) {throw 'Journey incomplete. Inspect the run directory.'}
    $outDir=Join-Path (Split-Path -Parent $report) 'measurements'
    & $python -B (Join-Path $PSScriptRoot 'results.py') $project $report $outDir
    if ($LASTEXITCODE -ne 0) {throw 'Could not match a unique performance session.'}
    Write-Host "Measurements: $outDir"
} finally {
    Pop-Location
    $env:DOTNET_ROOT=$prevDotnet
    $env:DOTNET_ROOT_X64=$prevDotnet64
    $env:PYTHONIOENCODING=$prevUtf
}
