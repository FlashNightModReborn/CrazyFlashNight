[CmdletBinding()]
param([int]$TimeoutSeconds=900, [switch]$OwnedReadOnlyHost)
$ErrorActionPreference='Stop'
chcp.com 65001 | Out-Null
$run=@{
 DomainId='world-lighting'
 TemplateRelativePath='scripts/test-runners/world-lighting/TestLoader.as.template'
 SuiteRelativePaths=@('scripts/类定义/org/flashNight/arki/weather/WorldLightingBridgeTest.as','scripts/类定义/org/flashNight/arki/weather/NightVisionUnitTintTest.as','scripts/类定义/org/flashNight/arki/weather/UnitMaskBridgeTest.as','scripts/类定义/org/flashNight/neur/Server/test/CaptureRecoveryPauseTest.as')
 SuiteFqns=@('org.flashNight.arki.weather.WorldLightingBridgeTest','org.flashNight.arki.weather.NightVisionUnitTintTest','org.flashNight.arki.weather.UnitMaskBridgeTest','org.flashNight.neur.Server.test.CaptureRecoveryPauseTest')
 AdditionalAsRelativePaths=@('scripts/类定义/org/flashNight/arki/render/WeatherParticleRenderer.as','scripts/类定义/org/flashNight/neur/Server/ServerManager.as','scripts/类定义/org/flashNight/arki/weather/WorldLightingBridge.as','scripts/类定义/org/flashNight/arki/weather/NightVisionUnitTint.as','scripts/类定义/org/flashNight/arki/weather/UnitMaskBridge.as','scripts/类定义/org/flashNight/arki/render/FrameBroadcaster.as')
 ExpectedTracePatterns=@('(?m)^WorldLightingBridgeTest Tests Passed: 31\r?$','(?m)^WorldLightingBridgeTest Tests Failed: 0\r?$','(?m)^NightVisionUnitTintTest Tests Passed: 77\r?$','(?m)^NightVisionUnitTintTest Tests Failed: 0\r?$','(?m)^UnitMaskBridgeTest Tests Passed: 36\r?$','(?m)^UnitMaskBridgeTest Tests Failed: 0\r?$','(?m)^CaptureRecoveryPauseTest Tests Passed: 33\r?$','(?m)^CaptureRecoveryPauseTest Tests Failed: 0\r?$')
 SuccessSummary='World lighting, unit tint, unit mask and capture pause tests passed'
 OwnedReadOnlyHost=$OwnedReadOnlyHost
 TimeoutSeconds=$TimeoutSeconds
}
& (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') @run
exit $LASTEXITCODE