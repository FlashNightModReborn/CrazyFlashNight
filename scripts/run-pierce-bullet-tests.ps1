[CmdletBinding()]
param([int]$TimeoutSeconds=900,[switch]$SkipCompile,[switch]$OwnedReadOnlyHost)
$ErrorActionPreference='Stop'
chcp.com 65001 | Out-Null
$run=@{
 DomainId='pierce-bullet'
 TemplateRelativePath='scripts/test-runners/pierce-bullet/TestLoader.as.template'
 SuiteRelativePaths=@('scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Lifecycle/PierceBulletLifecycleTest.as')
 SuiteFqns=@('org.flashNight.arki.bullet.BulletComponent.Lifecycle.PierceBulletLifecycleTest')
 AdditionalAsRelativePaths=@(
  'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Lifecycle/PierceBulletProfile.as',
  'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Lifecycle/PierceBulletLifecycle.as',
  'scripts/类定义/org/flashNight/arki/bullet/Factory/BulletFactory.as',
  'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/ShootInitCore.as',
  'scripts/类定义/org/flashNight/arki/render/BulletVisualProbe.as'
 )
 ExpectedTracePatterns=@(
  '(?m)^PierceFlight Q2\|1\|\d+\|\d+\|122\|16\|0\|R;.+\r?$'
  '(?m)^PierceBulletLifecycleTest Tests Passed: [1-9][0-9]*\r?$',
  '(?m)^PierceBulletLifecycleTest Tests Failed: 0\r?$',
  '(?m)^PierceTimeline secondary-repeat-same-tick: .+\r?$',
  '(?m)^PierceTimeline pierce-vanish: .+\r?$'
 )
 SuccessSummary='Piercing profile actual-SWF timeline equivalence, hook ownership and unchanged budget initialization'
 TimeoutSeconds=$TimeoutSeconds
 OwnedReadOnlyHost=$OwnedReadOnlyHost
 SkipCompile=$SkipCompile
}
& (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') @run
exit $LASTEXITCODE
