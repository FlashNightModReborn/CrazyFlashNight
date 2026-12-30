[CmdletBinding()]
param([ValidateRange(1,3600)][int]$TimeoutSeconds=600,
      [ValidateRange(1,3600)][int]$AsyncBehaviorTimeoutSeconds=1200,
      [switch]$BasicAttackClock)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'flash-toolchain/host-binding.ps1')
$prepareMutex = Enter-Cf7RunnerPreparation (Split-Path -Parent $PSScriptRoot)
try {
$root=Split-Path -Parent $PSScriptRoot
$encoding=[Text.Encoding]::UTF8
$main=[IO.File]::ReadAllText((Join-Path $root 'scripts/逻辑/单位函数/单位函数_fs_aka_玩家模板迁移.as'),$encoding)
$bullet=[IO.File]::ReadAllText((Join-Path $root 'scripts/逻辑/战斗系统/战斗系统_fs_lsy_aka_重写子弹生成逻辑.as'),$encoding)
$bonus=[regex]::Match($main,'(?ms)^_root\.主角函数\.根据模式重新读取武器加成 = function\(模式\) \{.*?^\}').Value
$init=[regex]::Match($bullet,'(?ms)^_root\.子弹属性初始化 = function.*?^\}').Value
$legacy=[regex]::Match($bullet,'(?ms)^_root\.子弹区域shoot = function.*?^\}').Value
if(!$bonus -or !$init -or !$legacy){throw 'Production helper extraction did not match; refusing stale copied functions.'}
$imports=([regex]::Matches([IO.File]::ReadAllText((Join-Path $root 'scripts/asLoaderManifest/_collapsed_frame.as'),$encoding),'(?m)^import [^;]+;')|ForEach-Object {$_.Value}) -join "`n"
$template=[IO.File]::ReadAllText((Join-Path $root 'scripts/test-runners/skill-container-transition/TestLoader.as.template'),$encoding).
    Replace('__PRODUCTION_IMPORTS__',$imports).Replace('__PRODUCTION_BONUS__',$bonus).Replace('__PRODUCTION_BULLET_INIT__',$init).Replace('__PRODUCTION_LEGACY_SHOOT__',$legacy)
if ($BasicAttackClock) {
    # Reuse the production import/skill/bullet fixture and actual native RSL, not a reconstructed timeline.
    $boundary=$template.IndexOf('trace("FocusedTestRunId skill-container-transition Start:')
    if ($boundary -lt 0) {throw 'Missing native fixture preamble.'}
    $template=$template.Substring(0,$boundary)+@'
#include "引擎/引擎_fs_空手攻击路由.as"
#include "引擎/引擎_fs_兵器攻击路由.as"
trace("FocusedTestRunId basic-attack-clock Start: __FOCUSED_RUN_ID__");
_root.basicAttackClockComplete=function():Void {trace("FocusedTestRunId basic-attack-clock Complete: __FOCUSED_RUN_ID__");};
org.flashNight.arki.unit.Action.Melee.BasicAttackClockTest.runAllTests();
'@
}
$relative='tmp/skill-container-transition/TestLoader.as.template'
$target=Join-Path $root $relative
[void](New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force)
Copy-Item -LiteralPath (Join-Path $root 'scripts/test-runners/cf6-exit-guide/TestLoader.as.template') -Destination $target -Force
[IO.File]::WriteAllText($target,$template,[Text.UTF8Encoding]::new($true))
$hostSource=Join-Path $PSScriptRoot 'ShootReloadNativeHost'
$hostTarget=Join-Path $PSScriptRoot 'tmp-skill-container-native-host'
[void](New-Item -ItemType Directory -Path $hostTarget -Force)
foreach($file in @('ShootReloadNativeHost.xfl','DOMDocument.xml','PublishSettings.xml','LIBRARY')) {
    $inputPath=Join-Path $hostSource $file
    $outputPath=Join-Path $hostTarget $file
    if((Test-Path -LiteralPath $inputPath -PathType Leaf) -and (Test-Path -LiteralPath $outputPath) -and
        (Get-FileHash -LiteralPath $inputPath).Hash -eq (Get-FileHash -LiteralPath $outputPath).Hash){continue}
    Copy-Item -LiteralPath $inputPath -Destination $outputPath -Recurse -Force
}
$hostDom=[IO.File]::ReadAllText((Join-Path $hostSource 'DOMDocument.xml'),$encoding).Replace('../scripts/TestLoader.as','../TestLoader.as')
[IO.File]::WriteAllText((Join-Path $hostTarget 'DOMDocument.xml'),$hostDom,[Text.UTF8Encoding]::new($false))
. (Join-Path $PSScriptRoot 'test-runners/things0/import-actions.ps1')
$actionLibraries = if ($BasicAttackClock) { @('unarmed','weapon') } else { @('unarmed','weapon','skills','arts','codex') }
Add-Cf7ActionImports -Project $root -HostPath $hostTarget -Modules $actionLibraries
$hostSettings=[IO.File]::ReadAllText((Join-Path $hostSource 'PublishSettings.xml'),$encoding).
    Replace('<PackagePaths>scripts/类定义;scripts;</PackagePaths>','<PackagePaths>类定义;</PackagePaths>').
    Replace('<defaultNames>1</defaultNames>','<defaultNames>0</defaultNames>').
    Replace('<flashDefaultName>1</flashDefaultName>','<flashDefaultName>0</flashDefaultName>').
    Replace('<flashFileName>ShootReloadNativeHost.swf</flashFileName>','<flashFileName>../SkillContainerTransitionNativeHost.swf</flashFileName>')
[IO.File]::WriteAllText((Join-Path $hostTarget 'PublishSettings.xml'),$hostSettings,[Text.UTF8Encoding]::new($false))
. (Join-Path $PSScriptRoot 'test-runners/native-module-host.ps1')
Set-Cf7NativeTestLibraries -Project $root -HostPath $hostTarget
if ($BasicAttackClock) {
    & python -B -X utf8 (Join-Path $root 'tools/combat-load/retime.py')
    if ($LASTEXITCODE) { throw 'Failed to create the isolated artist fixture.' }
    & (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') `
        -DomainId 'basic-attack-clock' `
        -CompileTargetRelativePath 'scripts/tmp-skill-container-native-host/ShootReloadNativeHost.xfl' `
        -CompileSwfRelativePath 'SkillContainerTransitionNativeHost.swf' `
        -TemplateRelativePath $relative `
        -SuiteRelativePaths @('scripts/类定义/org/flashNight/arki/unit/Action/Melee/BasicAttackClockTest.as') `
        -SuiteFqns @('org.flashNight.arki.unit.Action.Melee.BasicAttackClockTest') `
        -AdditionalAsRelativePaths @('scripts/类定义/org/flashNight/arki/unit/Action/Melee/BasicAttackClock.as','scripts/类定义/org/flashNight/arki/unit/CombatLoad.as','scripts/引擎/引擎_fs_空手攻击路由.as','scripts/引擎/引擎_fs_兵器攻击路由.as') `
        -ExpectedTracePatterns @('(?m)^BasicAttackClockTest Tests Passed: [1-9][0-9]*\r?$','(?m)^BasicAttackClockTest Tests Failed: 0\r?$') `
        -SuccessSummary 'Native things0 basic attack paired timeline, motion, land, packets and recovery checks' `
        -AsyncBehaviorTimeoutSeconds $AsyncBehaviorTimeoutSeconds -TimeoutSeconds $TimeoutSeconds
    return
}
& (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') `
    -DomainId 'skill-container-transition' `
    -CompileTargetRelativePath 'scripts/tmp-skill-container-native-host/ShootReloadNativeHost.xfl' `
    -CompileSwfRelativePath 'SkillContainerTransitionNativeHost.swf' `
    -TemplateRelativePath $relative `
    -SuiteRelativePaths @('scripts/类定义/org/flashNight/arki/unit/UnitComponent/Routing/SkillContainerTransitionTest.as','scripts/类定义/org/flashNight/arki/unit/UnitComponent/Routing/PistolSkillAdmissionTest.as','scripts/类定义/org/flashNight/arki/unit/UnitComponent/Routing/ComboTimelineContractTest.as') `
    -SuiteFqns @('org.flashNight.arki.unit.UnitComponent.Routing.SkillContainerTransitionTest','org.flashNight.arki.unit.UnitComponent.Routing.PistolSkillAdmissionTest','org.flashNight.arki.unit.UnitComponent.Routing.ComboTimelineContractTest') `
    -AdditionalAsRelativePaths @('scripts/类定义/org/flashNight/arki/unit/UnitComponent/Routing/StateTransition.as','scripts/类定义/org/flashNight/arki/unit/UnitComponent/Routing/StateTransitionTest.as','scripts/逻辑/单位函数/单位函数_lsy_主角技能.as','scripts/逻辑/单位函数/单位函数_雾人_手枪搓招指令.as','scripts/引擎/引擎_fs_技能路由.as','scripts/引擎/引擎_fs_战技路由.as','scripts/类定义/org/flashNight/arki/unit/UnitComponent/Routing/RoutingLifecycle.as','scripts/类定义/org/flashNight/arki/unit/Action/Melee/BladeShootCore.as','scripts/类定义/org/flashNight/arki/unit/Action/Skill/IchimonjiMovement.as','scripts/逻辑/单位函数/单位函数_fs_aka_玩家模板迁移.as') `
    -ExpectedTracePatterns @('(?m)^SkillContainerTransitionTest Tests Passed: 65\r?$','(?m)^SkillContainerTransitionTest Tests Failed: 0\r?$','(?m)^PistolSkillAdmissionTest Tests Passed: [1-9][0-9]*\r?$','(?m)^PistolSkillAdmissionTest Tests Failed: 0\r?$','(?m)^ComboTimelineContractTest Tests Passed: [1-9][0-9]*\r?$','(?m)^ComboTimelineContractTest Tests Failed: 0\r?$') `
    -SuccessSummary 'Actual things0 skill timelines, production routing, pistol admission and CFN-396 seven-finisher 0/1/20 native matrix' `
    -AsyncBehaviorTimeoutSeconds $AsyncBehaviorTimeoutSeconds -TimeoutSeconds $TimeoutSeconds
} finally {
    $prepareMutex.ReleaseMutex()
    $prepareMutex.Dispose()
}
