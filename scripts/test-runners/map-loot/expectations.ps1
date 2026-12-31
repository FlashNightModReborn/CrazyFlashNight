# Both the TestLoader and CameraLifecycleHost execute this exact suite.
$ErrorActionPreference = 'Stop'
$scene = Import-PowerShellDataFile -LiteralPath (Join-Path $PSScriptRoot '../scene-revive/expected-counts.psd1')
$counts = [ordered]@{
    LootContainerServiceTest = 202
    LootMaterializationPlannerTest = 12
    StageRunSessionTest = $scene.StageRunSessionTest
}
foreach ($name in $counts.Keys) {
    if ($counts[$name] -isnot [int] -or $counts[$name] -lt 1) { throw "Expected count missing for $name." }
}
[pscustomobject]@{
    Counts = $counts
    BoxPattern = '(?m)^BoxInteractionArbiterTest: 14/14 cases, 56 assertions passed\r?$'
}
