[CmdletBinding()]
param([switch]$OwnedReadOnlyHost, [ValidateRange(1,3600)][int]$TimeoutSeconds=600,[switch]$SkipCompile)
$ErrorActionPreference='Stop'
& (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') `
    -OwnedReadOnlyHost:$OwnedReadOnlyHost -DomainId 'cf6-field-repair' `
    -TemplateRelativePath 'scripts/test-runners/cf6-field-repair/TestLoader.as.template' `
    -SuiteRelativePaths @('scripts/类定义/org/flashNight/arki/scene/WaveSpawnWheelLivenessTest.as','scripts/类定义/org/flashNight/arki/scene/Cf6TutorialTurretServiceTest.as','scripts/类定义/org/flashNight/arki/unit/Action/Shoot/WeaponAmmoRuntimeTest.as','scripts/类定义/org/flashNight/arki/unit/Action/Shoot/WeaponAmmoDataTest.as') `
    -SuiteFqns @('org.flashNight.arki.scene.WaveSpawnWheelLivenessTest','org.flashNight.arki.scene.Cf6TutorialTurretServiceTest','org.flashNight.arki.unit.Action.Shoot.WeaponAmmoRuntimeTest','org.flashNight.arki.unit.Action.Shoot.WeaponAmmoDataTest') `
    -AdditionalAsRelativePaths @('scripts/类定义/org/flashNight/arki/scene/WaveSpawnWheel.as','scripts/类定义/org/flashNight/arki/scene/Cf6TutorialTurretService.as','scripts/类定义/org/flashNight/arki/unit/Action/Shoot/WeaponAmmoRuntime.as','scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Movement/LinearBulletMovement.as') `
    -ExpectedTracePatterns @('(?m)^WaveSpawnWheelLivenessTest Tests Passed: 58\r?$','(?m)^WaveSpawnWheelLivenessTest Tests Failed: 0\r?$','(?m)^Cf6TutorialTurretServiceTest Tests Passed: 122\r?$','(?m)^Cf6TutorialTurretServiceTest Tests Failed: 0\r?$','(?m)^--- WeaponAmmoRuntimeTest: 516/516 passed, 0 failed ---\r?$','(?m)^--- WeaponAmmoDataTest: 151/151 passed, 0 failed ---\r?$') `
    -SuccessSummary '847/847 domain assertions; content expectations moved to Launcher TS: deferred wave spawning, CF6 turret ownership and cross-row movement, upstream issue163 ammo with real XML; not full-game acceptance' `
    -TimeoutSeconds $TimeoutSeconds -SkipCompile:$SkipCompile
