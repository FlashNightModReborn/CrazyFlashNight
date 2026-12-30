[CmdletBinding()]
param([switch]$OwnedReadOnlyHost, [switch]$UseSharedModules)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'flash-toolchain/host-binding.ps1')
$project=Split-Path -Parent $PSScriptRoot
$lease=Enter-Cf7RunnerPreparation $project
try {
$target=@{}
if ($UseSharedModules) {
    . (Join-Path $PSScriptRoot 'test-runners/native-module-host.ps1')
    New-Cf7LibraryTestCopy -Project $project
    $target.CompileTargetRelativePath='scripts/tmp-combat-load-host/TestLoader.xfl'
    $target.CompileSwfRelativePath='scripts/CombatLoadNativeHost.swf'
}
& "$PSScriptRoot/test-runners/run-focused-testloader.ps1" @target `
    -DomainId 'ground-follow-assets' -TemplateRelativePath 'scripts/test-runners/ground-follow-assets/TestLoader.as.template' `
    -SuiteRelativePaths @('scripts/类定义/org/flashNight/arki/spatial/move/GroundFollowAssetTest.as') `
    -SuiteFqns @('org.flashNight.arki.spatial.move.GroundFollowAssetTest') `
    -ExpectedTracePatterns @('(?m)^GroundFollowAssetTest PASS done\r?$') -SuccessSummary 'Two published action timelines, six phase/target/settlement journeys' `
    -TimeoutSeconds 660 -AsyncBehaviorTimeoutSeconds 140 -OwnedReadOnlyHost:$OwnedReadOnlyHost

& node "$PSScriptRoot/../tools/cf7-agent/lib/follow-motion-evidence.js" "$PSScriptRoot/flashlog.txt"
if ($LASTEXITCODE -ne 0) { throw 'Native asset trace failed the full-game journey assertions.' }
} finally {
    $lease.ReleaseMutex()
    $lease.Dispose()
}
