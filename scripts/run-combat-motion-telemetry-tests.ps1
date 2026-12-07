[CmdletBinding()]
param(
    [ValidateRange(1,3600)][int]$TimeoutSeconds=360,
    [switch]$OwnedReadOnlyHost
)
$ErrorActionPreference='Stop'
& (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') `
    -DomainId 'combat-motion-telemetry' `
    -TemplateRelativePath 'scripts/test-runners/combat-motion-telemetry/TestLoader.as.template' `
    -SuiteRelativePaths @('scripts/类定义/org/flashNight/neur/Server/CombatMotionTelemetryTest.as') `
    -SuiteFqns @('org.flashNight.neur.Server.CombatMotionTelemetryTest') `
    -AdditionalAsRelativePaths @('scripts/类定义/org/flashNight/neur/Server/CombatMotionTelemetry.as') `
    -ExpectedTracePatterns @('(?m)^CombatMotionTelemetryTest Tests Passed: 28\r?$', '(?m)^CombatMotionTelemetryTest Tests Failed: 0\r?$') `
    -SuccessSummary 'Real AVM1 CombatMotionTelemetry unit assertions' `
    -TimeoutSeconds $TimeoutSeconds `
    -OwnedReadOnlyHost:$OwnedReadOnlyHost
