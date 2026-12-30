[CmdletBinding()]
param([ValidateRange(1,3600)][int]$TimeoutSeconds=300,[switch]$SkipCompile,[switch]$Hunter,[switch]$Awp,[switch]$UseSharedModules)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'flash-toolchain/host-binding.ps1')
$prepareMutex = Enter-Cf7RunnerPreparation (Split-Path -Parent $PSScriptRoot)
try {
if ($Hunter -and $Awp) { throw '-Hunter and -Awp select different native matrices; run them separately.' }
$projectDir=Split-Path -Parent $PSScriptRoot
$hostSource=Join-Path $PSScriptRoot 'ShootReloadNativeHost'
$hostTarget=Join-Path $PSScriptRoot 'tmp-shoot-reload-native-host'
[void](New-Item -ItemType Directory -Path $hostTarget -Force)
foreach($hostFile in @('ShootReloadNativeHost.xfl','DOMDocument.xml','PublishSettings.xml','LIBRARY')) {
    $hostInput=Join-Path $hostSource $hostFile
    $hostOutput=Join-Path $hostTarget $hostFile
    if((Test-Path -LiteralPath $hostInput -PathType Leaf) -and (Test-Path -LiteralPath $hostOutput) -and
        (Get-FileHash -LiteralPath $hostInput).Hash -eq (Get-FileHash -LiteralPath $hostOutput).Hash){continue}
    Copy-Item -LiteralPath $hostInput -Destination $hostTarget -Recurse -Force
}
# Native host shares the ordinary TestLoader class/include base (scripts/).
$utf8=[Text.UTF8Encoding]::new($false)
$hostDom=[IO.File]::ReadAllText((Join-Path $hostSource 'DOMDocument.xml'),$utf8).Replace('../scripts/TestLoader.as','../TestLoader.as')
[IO.File]::WriteAllText((Join-Path $hostTarget 'DOMDocument.xml'),$hostDom,$utf8)
$hostSettings=[IO.File]::ReadAllText((Join-Path $hostSource 'PublishSettings.xml'),$utf8).
    Replace('<PackagePaths>scripts/类定义;scripts;</PackagePaths>','<PackagePaths>类定义;</PackagePaths>').
    Replace('<defaultNames>1</defaultNames>','<defaultNames>0</defaultNames>').
    Replace('<flashDefaultName>1</flashDefaultName>','<flashDefaultName>0</flashDefaultName>').
    Replace('<flashFileName>ShootReloadNativeHost.swf</flashFileName>','<flashFileName>../ShootReloadNativeHost.swf</flashFileName>')
[IO.File]::WriteAllText((Join-Path $hostTarget 'PublishSettings.xml'),$hostSettings,$utf8)
# Both the default matrix and -Hunter dispatch 追猎射击 through the real skill router.
# This test movie imports the player directly and does not load things-new.
if (!$Awp) {
    . (Join-Path $PSScriptRoot 'test-runners/things0/import-actions.ps1')
    Add-Cf7ActionImports -Project $projectDir -HostPath $hostTarget -Modules @('skills')
}
if ($UseSharedModules) {
    . (Join-Path $PSScriptRoot 'test-runners/native-module-host.ps1')
    Set-Cf7NativeTestLibraries -Project $projectDir -HostPath $hostTarget
}
$suites=@('arki.unit.Action.Shoot.ShootReloadTimelineTest','arki.unit.Action.Shoot.ShootReloadCadenceTest',
    'arki.unit.Action.Shoot.GunslingerDualCadenceTest','arki.unit.Action.Shoot.DualGunReloadTimelineTest',
    'arki.unit.Action.Shoot.WeaponAmmoRuntimeTest','arki.unit.Action.Shoot.LongGunSubWeaponCoreTest',
    'arki.unit.Action.Shoot.PistolRecoilCoreTest','arki.unit.Action.Skill.ManualCooldownServiceTest',
    'arki.unit.Action.Skill.DrugInputServiceTest','arki.key.KeyManagerTest',
    'arki.unit.UnitComponent.Routing.AirHandoffTest',
    'arki.scene.StageIntroServiceTest','arki.scene.BookRunRulesTest',
    'arki.scene.Cf6BookRunStoryTest','arki.scene.Cf6TraversalLifecycleTest','neur.Server.Issue205SourceProbeTest')
$focusedRun=@{
    DomainId='shoot-reload-timeline'
    CompileTargetRelativePath='scripts/tmp-shoot-reload-native-host/ShootReloadNativeHost.xfl'
    CompileSwfRelativePath='ShootReloadNativeHost.swf'
    TemplateRelativePath='scripts/test-runners/shoot-reload-timeline/TestLoader.as.template'
    SuiteRelativePaths=@($suites | ForEach-Object {'scripts/类定义/org/flashNight/'+$_.Replace('.','/')+'.as'})
    SuiteFqns=@($suites | ForEach-Object {'org.flashNight.'+$_})
    AdditionalAsRelativePaths=@(
        'scripts/类定义/org/flashNight/neur/Server/test/LegacySettingsAdmissionFixture.as',
        'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Routing/StateTransitionPlanTest.as',
        'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Routing/StateTransitionTest.as',
        'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Routing/StateTransitionPlan.as',
        'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Routing/StateTransition.as',
        'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/ReloadManager.as',
        'scripts/类定义/org/flashNight/arki/unit/Action/Skill/SkillReloadCore.as',
        'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/ShootCore.as',
        'scripts/类定义/org/flashNight/arki/unit/UnitAI/core/AIEnvironment.as',
        'scripts/逻辑/单位函数/单位函数_fs_空中控制器.as',
        'scripts/逻辑/单位函数/单位函数_aka_升空函数.as',
        'scripts/逻辑/单位函数/单位函数_fs_aka_玩家模板迁移.as',
        'scripts/逻辑/单位函数/单位函数_lsy_主角行走状态机.as',
        'scripts/逻辑/单位函数/单位函数_lsy_主角技能.as',
        'scripts/类定义/org/flashNight/arki/scene/StageManager.as',
        'scripts/类定义/org/flashNight/arki/scene/BookRunRules.as',
        'scripts/类定义/org/flashNight/arki/scene/BookRunService.as',
        'scripts/类定义/org/flashNight/arki/scene/StageIntroService.as',
        'scripts/类定义/org/flashNight/arki/scene/Cf6TraversalService.as',
        'scripts/类定义/org/flashNight/arki/scene/Cf6MapMechanism.as',
        'scripts/类定义/org/flashNight/arki/scene/Cf6VehicleService.as',
        'scripts/类定义/org/flashNight/arki/scene/Cf6BossEncounter.as',
        'scripts/类定义/org/flashNight/arki/scene/Cf6TutorialTurretService.as',
        'scripts/类定义/org/flashNight/arki/scene/BookRunClock.as',
        'scripts/类定义/org/flashNight/arki/scene/StageRunSession.as',
        'scripts/test-runners/fire-cadence-timer/native-commit-probe.as',
        'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/tests/NativeTimelineMuzzle.as')
    # LongGun: frozen514 + 2*(1+120+1+54+51+1+1+1)=974; added race case has fixed successful counts.
    ExpectedTracePatterns=@(
        '(?m)^AirHandoffTest: 38 passed, 0 failed\r?$',
        '(?m)^--- ShootReloadTimelineTest: (?<native>[1-9][0-9]*)/\k<native> passed, 0 failed ---\r?$',
        '(?m)^\[COUPLED_RELOAD\] case=primary-first mainPacks=1 subPacks=1 resumedMain=[1-9][0-9]* resumedSub=[1-9][0-9]*\r?$',
        '(?m)^\[COUPLED_RELOAD\] case=secondary-first mainPacks=0 subPacks=1 resumedMain=[1-9][0-9]* resumedSub=[1-9][0-9]*\r?$',
        '(?m)^--- ShootReloadCadenceTest: (?<cadence>[1-9][0-9]*)/\k<cadence> passed, 0 failed ---\r?$',
        '(?m)^--- DualGunReloadTimelineTest: (?<dual>[1-9][0-9]*)/\k<dual> passed, 0 failed ---\r?$',
        '(?m)^--- GunslingerDualCadenceTest: (?<gunslinger>[1-9][0-9]*)/\k<gunslinger> passed, 0 failed ---\r?$',
        '(?m)^--- WeaponAmmoRuntimeTest: (?<ammo>[1-9][0-9]*)/\k<ammo> passed, 0 failed ---\r?$',
        '(?m)^--- LongGunSubWeaponCoreTest: 974/974 passed, 0 failed ---\r?$',
        '(?m)^--- PistolRecoilCoreTest: (?<pistol>[1-9][0-9]*)/\k<pistol> passed, 0 failed ---\r?$',
        '(?m)^--- ManualCooldownServiceTest: 57/57 passed, 0 failed ---\r?$',
        '(?m)^--- DrugInputServiceTest: 58/58 passed, 0 failed ---\r?$',
        '(?m)^--- KeyManagerMigrationTest: 14/14 passed, 0 failed ---\r?$',
        '(?m)^--- A1MovementAdmissionTest: (?<a1move>[1-9][0-9]*)/\k<a1move> passed, 0 failed ---\r?$',
        '(?m)^StateTransitionPlan Test Suite\r?\n[\s\S]*?^Results: (?<stplan>[1-9][0-9]*)/\k<stplan> passed, 0 failed \([0-9]+ms\)\r?$',
        '(?m)^StateTransition Test Suite\r?\n[\s\S]*?^Results: (?<stapply>[1-9][0-9]*)/\k<stapply> passed, 0 failed \([0-9]+ms\)\r?$',
        '(?m)^StageIntroServiceTest Tests Passed: [1-9][0-9]*\r?\nStageIntroServiceTest Tests Failed: 0\r?$',
        '(?m)^BookRunRulesTest Tests Passed: [1-9][0-9]*\r?\nBookRunRulesTest Tests Failed: 0\r?$',
        '(?m)^Cf6BookRunStoryTest Tests Passed: [1-9][0-9]*\r?\nCf6BookRunStoryTest Tests Failed: 0\r?$',
        '(?m)^Cf6TraversalLifecycleTest Tests Passed: [1-9][0-9]*\r?\nCf6TraversalLifecycleTest Tests Failed: 0\r?$', '(?m)^Issue205SourceProbeTest Tests Passed: 14\r?$', '(?m)^Issue205SourceProbeTest Tests Failed: 0\r?$')
    SuccessSummary='Real character reload cadence, ammo, dual-hand recoil, movement/state-transition admission, stage intro and CF6 book-run/traversal regression'
    TimeoutSeconds=$TimeoutSeconds
    AsyncBehaviorTimeoutSeconds=360
    SkipCompile=$SkipCompile
}
if ($Hunter) {
    $focusedRun.DomainId = 'hunter-timeline'
    $focusedRun.TemplateRelativePath = 'scripts/test-runners/shoot-reload-timeline/TestLoader.hunter.as.template'
    $focusedRun.SuiteRelativePaths = @('scripts/类定义/org/flashNight/arki/unit/Action/Shoot/DualGunReloadTimelineTest.as')
    $focusedRun.SuiteFqns = @('org.flashNight.arki.unit.Action.Shoot.DualGunReloadTimelineTest')
    $focusedRun.ExpectedTracePatterns = @('(?m)^--- DualGunReloadTimelineTest: (?<n>[1-9][0-9]*)/\k<n> passed, 0 failed ---\r?$',
        '(?m)^\[HUNTER_NATIVE\] hunter-full-no-prior .*end=92', '(?m)^\[HUNTER_NATIVE\] hunter-last-main-queued-off .*end=92',
        '(?m)^\[HUNTER_NATIVE\] ordinary-last-main-queued-off ')
    $focusedRun.SuccessSummary = 'Production things0 dual body, tracking-shot terminal route, projectile exit and restored two-axis running'
}
if ($Awp) {
    $focusedRun.DomainId = 'awp-timeline'
    $focusedRun.TemplateRelativePath = 'scripts/test-runners/shoot-reload-timeline/TestLoader.awp.as.template'
    $focusedRun.SuiteRelativePaths = @('scripts/类定义/org/flashNight/arki/unit/Action/Shoot/ShootReloadTimelineTest.as')
    $focusedRun.SuiteFqns = @('org.flashNight.arki.unit.Action.Shoot.ShootReloadTimelineTest')
    $focusedRun.ExpectedTracePatterns = @(
        '(?m)^--- ShootReloadTimelineTest: (?<n>[1-9][0-9]*)/\k<n> passed, 0 failed ---\r?$',
        '(?m)^\[AWP_CASE\] case=awp-full-magazine-R-control-before .*debit=1 .*result=observed\r?$',
        '(?m)^\[AWP_CASE\] case=awp-last-round-J-control-before .*debit=1 .*result=observed\r?$',
        '(?m)^\[AWP_CASE\] case=awp-last-round-R-control-after .*debit=1 .*result=observed\r?$',
        '(?m)^\[AWP_CASE\] case=awp-up-return-R-wheel-before .*debit=1 .*result=observed\r?$',
        '(?m)^\[AWP_CASE\] case=awp-flat-return-R-wheel-after .*debit=1 .*result=observed\r?$',
        '(?m)^\[AWP_CASE\] case=awp-up-return-R-wheel-after .*debit=1 .*result=observed\r?$',
        '(?m)^\[AWP_CASE\] case=awp-down-return-J-wheel-after .*debit=1 .*result=observed\r?$',
        '(?m)^\[AWP_CASE\] case=awp-companion-moving-return .*debit=0 .*result=observed\r?$',
        '(?m)^\[AWP_CASE\] case=awp-run-ready-R-wheel-after .*debit=1 .*result=observed\r?$')
    $focusedRun.SuccessSummary = 'Production AWP control-block inputs, reload phases and bounded failure capture'
}
if (!$Awp) {
    # Load the same position and ancestry helpers as the actual Hunter timeline.
    $bulletPath = 'scripts/逻辑/战斗系统/战斗系统_fs_lsy_aka_重写子弹生成逻辑.as'
    $parentPath = 'scripts/引擎/引擎_fs_调试模式.as'
    $bulletSource = [IO.File]::ReadAllText((Join-Path $projectDir $bulletPath), $utf8)
    $parentSource = [IO.File]::ReadAllText((Join-Path $projectDir $parentPath), $utf8)
    $initializeBullet = [regex]::Match($bulletSource, '(?ms)^_root\.子弹属性初始化 = function.*?^\}').Value
    $getParent = [regex]::Match($parentSource, '(?ms)^_root\.获得父节点 = function.*?^\};').Value
    if (!$initializeBullet -or !$getParent) { throw 'Hunter production helper extraction did not match.' }

    $template = [IO.File]::ReadAllText((Join-Path $projectDir $focusedRun.TemplateRelativePath), $utf8)
    $renderedTemplate = $template.Replace('__HUNTER_PRODUCTION_HELPERS__', "$initializeBullet`n$getParent")
    if ($renderedTemplate -ceq $template) { throw 'Hunter test template is missing its production helpers marker.' }
    $focusedRun.TemplateRelativePath = 'scripts/tmp-shoot-reload-native-host/TestLoader.as.template'
    [IO.File]::WriteAllText((Join-Path $projectDir $focusedRun.TemplateRelativePath), $renderedTemplate, [Text.UTF8Encoding]::new($true))
    $focusedRun.AdditionalAsRelativePaths += @($bulletPath, $parentPath,
        'scripts/逻辑/单位函数/单位函数_雾人_手枪搓招指令.as')
}
$startedUtc = [DateTime]::UtcNow
& (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') @focusedRun
if (!$Hunter -and !$Awp -and !$SkipCompile) {
    $trace = Get-Item -LiteralPath (Join-Path $PSScriptRoot 'flashlog.txt')
    if ($trace.LastWriteTimeUtc -lt $startedUtc) { throw 'The cadence oracle requires this run''s fresh Flash trace.' }
    $oracle = Join-Path $projectDir 'tools/fire-cadence/check-native-trace.js'
    $expected = Join-Path $PSScriptRoot 'test-runners/shoot-reload-timeline/cadence-expectations.json'
    & node $oracle --input $trace.FullName --expected $expected
    if ($LASTEXITCODE -ne 0) { throw 'The native trace does not satisfy the expected cadence cases.' }
}
} finally {
    $prepareMutex.ReleaseMutex()
    $prepareMutex.Dispose()
}
