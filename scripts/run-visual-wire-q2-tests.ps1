[CmdletBinding()]
param([int]$TimeoutSeconds=240)
$ErrorActionPreference='Stop'
chcp.com 65001 | Out-Null
$run=@{
 DomainId='visual-wire-q2'
 TemplateRelativePath='scripts/test-runners/visual-wire-q2/TestLoader.as.template'
 SuiteRelativePaths=@('scripts/类定义/org/flashNight/arki/render/VisualWireQ2Test.as')
 SuiteFqns=@('org.flashNight.arki.render.VisualWireQ2Test')
 AdditionalAsRelativePaths=@('scripts/类定义/org/flashNight/arki/render/BulletVisualProbe.as','scripts/类定义/org/flashNight/arki/render/VisualWireService.as')
 ExpectedTracePatterns=@('(?m)^VisualWireQ2Test Tests Passed: 40\r?$','(?m)^VisualWireQ2Test Tests Failed: 0\r?$',
   '(?m)^\[Q2_CAPACITY\] styles=256 masks=16 overCapacity=257\r?$')
 SuccessSummary='Q2-R actual MovieClip, broadcaster, negotiation and lifetime boundary matrix'
 TimeoutSeconds=$TimeoutSeconds
}
& (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') @run
exit $LASTEXITCODE
