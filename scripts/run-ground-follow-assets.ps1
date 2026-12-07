[CmdletBinding()]
param([switch]$OwnedReadOnlyHost)
$ErrorActionPreference='Stop'
& "$PSScriptRoot/test-runners/run-focused-testloader.ps1" `
    -DomainId 'ground-follow-assets' -TemplateRelativePath 'scripts/test-runners/ground-follow-assets/TestLoader.as.template' `
    -SuiteRelativePaths @('scripts/类定义/org/flashNight/arki/spatial/move/GroundFollowAssetTest.as') `
    -SuiteFqns @('org.flashNight.arki.spatial.move.GroundFollowAssetTest') `
    -ExpectedTracePatterns @('(?m)^GroundFollowAssetTest PASS done\r?$') -SuccessSummary 'Two published action timelines, six phase/target/settlement journeys' `
    -TimeoutSeconds 660 -AsyncBehaviorTimeoutSeconds 140 -OwnedReadOnlyHost:$OwnedReadOnlyHost

& node "$PSScriptRoot/../tools/cf7-agent/lib/follow-motion-evidence.js" "$PSScriptRoot/flashlog.txt"
if ($LASTEXITCODE -ne 0) { throw 'Native asset trace failed the full-game journey assertions.' }
