param(
    [ValidateSet('asloader','main','all')][string]$Docs = 'all',
    [string]$CS6
)
$ErrorActionPreference = 'Stop'
$entry = Join-Path (Split-Path -Parent $PSScriptRoot) 'scripts/compile_test.ps1'
if ($CS6) {
    $task = Get-ScheduledTask -TaskName 'FlashCS6Task' -TaskPath '\' -ErrorAction Stop
    $selected = (Get-Item -LiteralPath $CS6 -ErrorAction Stop).FullName
    if ($task.Actions.Count -ne 1 -or $selected -ine $task.Actions[0].Execute) {
        throw 'The selected Flash.exe must match the configured FlashCS6Task.'
    }
}
$targets = switch ($Docs) {
    'asloader' { 'publish' }
    'main'     { 'main' }
    'all'      { 'publish'; 'main' }
}
Write-Host ('[INFO] CS6 publish plan: ' + ($targets -join ' -> '))
foreach ($target in $targets) {
    & powershell.exe -NoProfile -NonInteractive -InputFormat None -ExecutionPolicy Bypass -File $entry -Target $target -TimeoutSeconds 900
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
exit 0
