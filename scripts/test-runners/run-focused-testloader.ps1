[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^[a-z0-9-]+$')]
    [string]$DomainId,
    [Parameter(Mandatory = $true)]
    [string]$TemplateRelativePath,
    [Parameter(Mandatory = $true)]
    [string[]]$SuiteRelativePaths,
    [Parameter(Mandatory = $true)]
    [string[]]$SuiteFqns,
    [string[]]$AdditionalAsRelativePaths = @(),
    [Parameter(Mandatory = $true)]
    [string[]]$ExpectedTracePatterns,
    [Parameter(Mandatory = $true)]
    [string]$SuccessSummary,
    [ValidateRange(1, 3600)]
    [int]$TimeoutSeconds = 240,
    [ValidateRange(1, 3600)]
    [int]$AsyncBehaviorTimeoutSeconds = 30,
    # Native-art suites may own an XFL with explicit shared-library imports.
    # It still includes the same transactional scripts/TestLoader.as entry.
    [string]$CompileTargetRelativePath = '',
    [string]$CompileSwfRelativePath = '',
    [switch]$SkipCompile,
    [switch]$AutoStopReadOnlyPlayer,
    [switch]$OwnedReadOnlyHost,
    [switch]$OwnedDisposableSolHost,
    [switch]$OwnedSceneReviveHost,
    [string]$SolFixtureConfigPath = '',
    [switch]$ExportAssetBitmaps,
    [ValidateRange(0, 3600)]
    [int]$LockWaitSeconds = 300
)

$ErrorActionPreference = 'Stop'
$scriptsDir = Split-Path -Parent $PSScriptRoot
$projectDir = Split-Path -Parent $scriptsDir
$runnerPath = Join-Path $scriptsDir 'TestLoader.as'
$templatePath = Join-Path $projectDir $TemplateRelativePath
$compilePath = Join-Path $scriptsDir 'compile_test.ps1'
$tracePath = Join-Path $scriptsDir 'flashlog.txt'
$outputPath = Join-Path $scriptsDir 'compile_output.txt'
$errorsPath = Join-Path $scriptsDir 'compiler_errors.txt'
$uncertainMarker = Join-Path $scriptsDir 'compile_state_uncertain.marker'
$scratchMarker = Join-Path $scriptsDir 'testloader_scratch_inflight.marker'
. (Join-Path $PSScriptRoot 'testloader-scratch-transaction.ps1')

function Test-Utf8Bom([string]$Path) {
    $bytes = [System.IO.File]::ReadAllBytes($Path)
    return $bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and
        $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF
}

function Get-EvidenceIdentity([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path)) { return $null }
    $item = Get-Item -LiteralPath $Path
    $digest = (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash
    return '{0}|{1}|{2}' -f $item.LastWriteTimeUtc.Ticks, $item.Length, $digest
}

function Write-FocusedBehaviorUncertain {
    param([Parameter(Mandatory = $true)][string]$Reason)

    $body = '{0:o} | focused TestLoader: {1}' -f [DateTime]::UtcNow, $Reason
    try { $stream=[IO.File]::Open($uncertainMarker,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::Read) }
    catch [IO.IOException] { if ([IO.File]::Exists($uncertainMarker)) { return $null }; throw }
    try {
        $bytes=[Text.Encoding]::UTF8.GetBytes($body)
        $stream.Write($bytes,0,$bytes.Length)
        $stream.Flush($true)
    } finally { $stream.Dispose() }
    return $body
}

function Export-FocusedRawTrace([string]$Directory, [string]$Name) {
    $rawPath = Join-Path $env:APPDATA 'Macromedia/Flash Player/Logs/flashlog.txt'
    if (-not (Test-Path -LiteralPath $rawPath)) { return }
    $rawStream = [IO.File]::Open($rawPath,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::ReadWrite)
    $rawReader = [IO.StreamReader]::new($rawStream,[Text.Encoding]::UTF8)
    try { $raw = $rawReader.ReadToEnd() } finally { $rawReader.Dispose() }
    $first = [regex]::Match($raw, '(?m)^FocusedTestRunId ' + [regex]::Escape($DomainId) + ' Start: ' + [regex]::Escape($runId) + '\r?$')
    if ($first.Success) {
        [IO.File]::WriteAllText((Join-Path $Directory $Name),$raw.Substring($first.Index),[Text.UTF8Encoding]::new($false))
    }
}

if ($SuiteRelativePaths.Count -ne $SuiteFqns.Count) {
    throw 'SuiteRelativePaths and SuiteFqns must have the same number of entries.'
}

$suitePaths = @($SuiteRelativePaths | ForEach-Object { Join-Path $projectDir $_ })
$additionalPaths = @($AdditionalAsRelativePaths | ForEach-Object { Join-Path $projectDir $_ })
$requiredPaths = @($templatePath) + $suitePaths + $additionalPaths
if ([string]::IsNullOrEmpty($CompileTargetRelativePath) -ne [string]::IsNullOrEmpty($CompileSwfRelativePath)) {
    throw 'A dedicated focused XFL requires both its target and output paths.'
}
if ($CompileTargetRelativePath) {
    foreach ($relativePath in @($CompileTargetRelativePath, $CompileSwfRelativePath)) {
        $fullPath = [System.IO.Path]::GetFullPath((Join-Path $projectDir $relativePath))
        if (-not $fullPath.StartsWith($projectDir + [System.IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
            throw 'Focused native target and output must stay within the repository.'
        }
    }
    if (-not (Test-Path -LiteralPath (Join-Path $projectDir $CompileTargetRelativePath))) {
        throw 'Focused native XFL is missing.'
    }
}
foreach ($path in $requiredPaths) {
    if (-not (Test-Path -LiteralPath $path)) {
        throw "Required AS2 source is missing: $path"
    }
    if (-not (Test-Utf8Bom $path)) {
        throw "Required AS2 source lacks UTF-8 BOM: $path"
    }
}

$templateSource = Get-Content -LiteralPath $templatePath -Raw -Encoding UTF8
if ([regex]::Matches($templateSource, '__FOCUSED_RUN_ID__').Count -ne 2) {
    throw 'Focused TestLoader template must contain exactly two runId placeholders.'
}
for ($suiteIndex = 0; $suiteIndex -lt $SuiteFqns.Count; $suiteIndex++) {
    $fqn = $SuiteFqns[$suiteIndex]
    $callPattern = '(?m)^\s*' + [regex]::Escape($fqn) +
        '\.runAllTests\s*\(\s*\)\s*;\s*$'
    if ([regex]::Matches($templateSource, $callPattern).Count -ne 1) {
        throw "Template must call exactly once: $fqn.runAllTests();"
    }

    $suiteSource = Get-Content -LiteralPath $suitePaths[$suiteIndex] -Raw -Encoding UTF8
    if ($suiteSource -notmatch ('class\s+' + [regex]::Escape($fqn) + '\s*\{')) {
        throw "Suite source does not define expected class: $fqn"
    }
    if ($suiteSource -notmatch 'public\s+static\s+function\s+runAllTests\s*\(') {
        throw "Suite source lacks public static runAllTests(): $fqn"
    }
}

$normalizedRoot = [System.IO.Path]::GetFullPath($projectDir).TrimEnd('\').ToUpperInvariant()
$repoHasher = [System.Security.Cryptography.SHA256]::Create()
try {
    $repoHash = ([System.BitConverter]::ToString(
        $repoHasher.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($normalizedRoot)))).
        Replace('-', '').Substring(0, 24)
} finally {
    $repoHasher.Dispose()
}
$compileMutex = $null
$machineCompileMutex = $null
$activeLockMetaPath = $null
$followImportCopy = $null
$followImportHash = $null
$compileLease = $null
$runId = [System.Guid]::NewGuid().ToString('N')
$installedHash = $null
$scratchTransaction = $null
$childCompileSucceeded = $false
$behaviorTerminalObserved = $false
$ownedBehaviorUncertain = $null
$ownedHostIdentity = $null
. (Join-Path $PSScriptRoot 'testplayer-control.ps1')

if ($ExportAssetBitmaps -and $DomainId -cne 'student-repair') {
    throw 'Bitmap export is restricted to the reviewed student-repair fixture.'
}

if ($AutoStopReadOnlyPlayer -or $OwnedReadOnlyHost) {
    # This closed list is reviewed as in-memory/read-only fixture code. It never
    # covers real save, purchase, reward, or other DeliveryUnknown recovery.
    $readOnlySuites = @{
        'wave-capacity' = 'org.flashNight.arki.scene.WaveCapacityLifecycleTest'
        'wave-transaction' = 'org.flashNight.arki.scene.WaveTransactionTest'
        'wave-spawn-wheel' = 'org.flashNight.arki.scene.WaveSpawnWheelLivenessTest'
        'stage-m-control-room' = 'org.flashNight.arki.scene.StageMControlRoomTest'
        'stage-time-pool' = 'org.flashNight.arki.scene.StageTimePoolControllerTest'
        'native-dialogue' = 'org.flashNight.arki.dialogue.NativeDialogueServiceTest'
        'cf6-fixed-roster' = 'org.flashNight.arki.scene.WaveSpawnWheelLivenessTest,org.flashNight.arki.scene.Cf6SoldierRosterTest'
        'cf6-field-repair' = 'org.flashNight.arki.scene.WaveSpawnWheelLivenessTest,org.flashNight.arki.scene.Cf6TutorialTurretServiceTest,org.flashNight.arki.unit.Action.Shoot.WeaponAmmoRuntimeTest,org.flashNight.arki.unit.Action.Shoot.WeaponAmmoDataTest'
        'armor-break-zombie' = 'org.flashNight.arki.unit.UnitAI.Custom.ArmorBreakZombieControllerTest'
        'cf6-guard' = 'org.flashNight.arki.unit.Action.Melee.Cf6GuardAssetTest'
        'cf6-elder' = 'org.flashNight.arki.unit.Action.Melee.Cf6ElderAssetTest'
        'infrastructure-debt' = 'org.flashNight.dev.InfrastructureDebtTest,org.flashNight.dev.InventorySortDebtTest,org.flashNight.dev.ProductionDomainDebtTest'
        'world-lighting' = 'org.flashNight.arki.weather.WorldLightingBridgeTest,org.flashNight.arki.weather.NightVisionUnitTintTest,org.flashNight.neur.Server.test.CaptureRecoveryPauseTest'
        'scheduler-debt' = 'org.flashNight.dev.SchedulerDebtTest'
        'audio-v2' = 'org.flashNight.arki.audio.test.AudioBridgeV2Test,org.flashNight.arki.audio.test.JukeboxLifecycleTest'
        'scheduler-boundary' = 'org.flashNight.dev.SchedulerBoundaryTest'
        'settings-authority-model' = 'org.flashNight.neur.Server.test.SettingsAuthorityModelTest'
        'settings-components' = 'org.flashNight.arki.ui.GameSettingsPanelServiceTest,org.flashNight.arki.ui.GaragePurchasePanelServiceTest,org.flashNight.arki.ui.GymTrainingPanelServiceTest,org.flashNight.neur.Server.test.SettingsAuthorityComponentTest'
        'skill-migration' = 'org.flashNight.arki.skill.SkillMigrationTestSuite'
        'skill-hud-input' = 'org.flashNight.arki.skill.SkillHudInputTest'
        'ground-target-motion' = 'org.flashNight.arki.spatial.move.GroundTargetMotionTest'
        'ground-recovery-abba' = 'org.flashNight.arki.spatial.move.GroundRecoveryAbbaTest'
        'ground-follow-qualification' = 'org.flashNight.arki.spatial.move.GroundRecoveryAbbaTest,org.flashNight.arki.spatial.move.GroundTargetMotionTest,org.flashNight.neur.Server.CombatMotionTelemetryTest,org.flashNight.arki.spatial.move.GroundFollowAssetTest'
        'ground-follow-assets' = 'org.flashNight.arki.spatial.move.GroundFollowAssetTest'
        'combat-motion-telemetry' = 'org.flashNight.neur.Server.CombatMotionTelemetryTest'
        'agent-harness' = 'org.flashNight.neur.Server.test.AgentHarnessServiceTest'
        'swf-authority-debt' = 'org.flashNight.dev.SWFAuthorityDebtTest'
        'npc-native-perf' = 'org.flashNight.arki.item.NpcNativePerformanceFixture'
        'student-load-probe' = 'org.flashNight.dev.StudentLoadProbeTest'
        'student-repair' = 'org.flashNight.arki.unit.Action.Melee.StudentRepairAssetTest'
        'lee-action-asset' = 'org.flashNight.arki.unit.Action.Input.EnemyActionAssetTest'
        'wing-tiger' = 'org.flashNight.arki.unit.UnitAI.Custom.WingTigerTest'
        'pierce-bullet' = 'org.flashNight.arki.bullet.BulletComponent.Lifecycle.PierceBulletLifecycleTest'
        'sam4-sbc-audio' = 'org.flashNight.arki.audio.test.Sam4SbcAudioNativeTest'
        'sam4-weapons' = 'org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.Sam4WeaponsTest,org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.Sam4SbcCannonTest,org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.Sam4Xl2Test,org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.Sam4A24Test,org.flashNight.arki.render.Sam4ProjectileTrailTest,org.flashNight.arki.render.Sam4DisplayLayerTest'
        'd12-bastion' = 'org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.D12BastionControllerTest'
        'stage-intro' = 'org.flashNight.arki.scene.StageIntroServiceTest,org.flashNight.arki.ui.SceneTransitionServiceTest,org.flashNight.arki.scene.BookComicServiceTest,org.flashNight.arki.scene.BookComicSequenceTest,org.flashNight.arki.scene.Cf6BookRunStoryTest,org.flashNight.arki.scene.Cf6TutorialTurretServiceTest,org.flashNight.arki.scene.BookRunRulesTest'
    }
    # 这些 fixture 的附加源码也需要匹配已审阅的清单。
    $approvedAdditional = switch -CaseSensitive ($DomainId) {
        'wave-capacity' {
            @(
                'scripts/类定义/org/flashNight/arki/scene/WaveSpawnLedger.as'
                'scripts/类定义/org/flashNight/arki/scene/WaveSpawner.as'
                'scripts/类定义/org/flashNight/arki/scene/WaveCapacityProductionFixture.as'
                'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Deinitializer/StaticDeinitializer.as'
            ) -join ','
        }
        'wave-transaction' {
            @(
                'scripts/类定义/org/flashNight/arki/scene/WaveSpawner.as'
                'scripts/类定义/org/flashNight/arki/scene/WaveSpawnWheel.as'
                'scripts/类定义/org/flashNight/arki/scene/WaveSpawnLedger.as'
                'scripts/类定义/org/flashNight/arki/scene/StageManager.as'
                'scripts/类定义/org/flashNight/arki/scene/StageInfo.as'
                'scripts/类定义/org/flashNight/arki/scene/StageEvent.as'
                'scripts/类定义/org/flashNight/arki/scene/StageTimePoolController.as'
                'scripts/类定义/org/flashNight/arki/scene/StageReturnFlow.as'
                'scripts/类定义/org/flashNight/arki/scene/StageRunSession.as'
                'scripts/类定义/org/flashNight/arki/scene/PlayerSceneLifecycle.as'
                'scripts/类定义/org/flashNight/arki/dialogue/NativeDialogueService.as'
                'scripts/类定义/org/flashNight/arki/interaction/NativeInteractionContext.as'
                'scripts/类定义/org/flashNight/arki/pause/PauseManager.as'
            ) -join ','
        }
        'wave-spawn-wheel' { 'scripts/类定义/org/flashNight/arki/scene/WaveSpawnWheel.as' }
        'stage-m-control-room' { 'scripts/类定义/org/flashNight/arki/scene/WaveSpawner.as' }
        'native-dialogue' {
            @(
                'scripts/类定义/FastJSON.as'
                'scripts/类定义/org/flashNight/neur/Server/ServerManager.as'
                'scripts/类定义/org/flashNight/arki/dialogue/NativeDialogueService.as'
                'scripts/类定义/org/flashNight/arki/dialogue/NativeDialogueAppearance.as'
                'scripts/类定义/org/flashNight/arki/pause/PauseManager.as'
                'scripts/类定义/org/flashNight/boot/BootSequencer.as'
            ) -join ','
        }
        'cf6-fixed-roster' {
            @(
                'scripts/类定义/org/flashNight/arki/scene/WaveSpawnWheel.as'
                'scripts/类定义/org/flashNight/arki/scene/WaveSpawner.as'
                'scripts/类定义/org/flashNight/arki/scene/Cf6SoldierRoster.as'
                'scripts/类定义/org/flashNight/arki/scene/Cf6FixedRosterFixture.as'
            ) -join ','
        }
        'cf6-field-repair' {
            @(
                'scripts/类定义/org/flashNight/arki/scene/WaveSpawnWheel.as'
                'scripts/类定义/org/flashNight/arki/scene/Cf6TutorialTurretService.as'
                'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/WeaponAmmoRuntime.as'
                'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Movement/LinearBulletMovement.as'
            ) -join ','
        }
        'armor-break-zombie' { 'scripts\类定义\org\flashNight\arki\unit\UnitAI\Custom\ArmorBreakZombieController.as' }
        'audio-v2' {
            @(
                'scripts\类定义\org\flashNight\arki\audio\AudioBridge.as'
                'scripts\类定义\org\flashNight\arki\audio\AudioQualificationStimulus.as'
                'scripts\类定义\org\flashNight\arki\audio\SoundEffectManager.as'
                'scripts\类定义\org\flashNight\neur\Server\ServerManager.as'
            ) -join ','
        }
        'npc-native-perf' { 'scripts/逻辑系统分区/商店系统_兼容.as' }
        'world-lighting' { 'scripts/类定义/org/flashNight/arki/weather/WorldLightingBridge.as,scripts/类定义/org/flashNight/arki/weather/NightVisionUnitTint.as' }
        'skill-migration' {
            @(
                'scripts\类定义\org\flashNight\arki\skill\SkillLoadoutServiceTest.as'
                'scripts\类定义\org\flashNight\arki\skill\SkillPanelServiceTest.as'
                'scripts\类定义\org\flashNight\arki\skill\SkillFeaturePolicyTest.as'
                'scripts\类定义\org\flashNight\arki\skill\SwordFeatureTest.as'
                'scripts\逻辑\单位函数\单位函数_雾人_兵器搓招指令.as'
            ) -join ','
        }
        'skill-hud-input' { 'scripts\类定义\org\flashNight\arki\skill\SkillLoadoutService.as' }
        'ground-target-motion' { 'scripts/类定义/org/flashNight/arki/spatial/move/GroundTargetMotion.as' }
        'combat-motion-telemetry' { 'scripts/类定义/org/flashNight/neur/Server/CombatMotionTelemetry.as' }
        'agent-harness' {
            @(
                'scripts/类定义/org/flashNight/neur/Server/AgentHarnessService.as'
                'scripts/逻辑/单位函数/单位函数_fs_aka_玩家模板迁移.as'
                'scripts/逻辑/功能函数/功能函数_fs_状态机用函数.as'
            ) -join ','
        }
        'pierce-bullet' {
            @(
                'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Lifecycle/PierceBulletProfile.as'
                'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Lifecycle/PierceBulletLifecycle.as'
                'scripts/类定义/org/flashNight/arki/bullet/Factory/BulletFactory.as'
                'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/ShootInitCore.as'
                'scripts/类定义/org/flashNight/arki/render/BulletVisualProbe.as'
            ) -join ','
        }
        'sam4-sbc-audio' {
            @(
                'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/EquipmentUtil/Sam4SbcCannonTest.as'
                'scripts/类定义/org/flashNight/arki/audio/Sam4SbcSoundVoice.as'
                'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/EquipmentUtil/Sam4SbcCannonController.as'
                'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Lifecycle/Sam4SbcProjectile.as'
                'scripts/类定义/org/flashNight/arki/component/Damage/Sam4SbcDamageManager.as'
                'scripts/类定义/org/flashNight/arki/render/Sam4SbcFlameVisual.as'
            ) -join ','
        }
        'sam4-weapons' {
            @(
                'scripts/逻辑/装备函数/萨姆武器组.as'
                'scripts/逻辑/装备函数/SBC大炮.as'
                'scripts/逻辑/单位函数/单位函数_fs_aka_玩家模板迁移.as'
                'scripts/类定义/org/flashNight/arki/unit/Action/Skill/WeaponSkillInputService.as'
                'scripts/类定义/org/flashNight/arki/unit/Action/Skill/ManualCooldownService.as'
                'scripts/类定义/org/flashNight/neur/ScheduleTimer/CooldownWheel.as'
                'scripts/macros/WHEEL_SIZE_MACRO.as'
                'scripts/macros/WHEEL_MASK_MACRO.as'
                'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/EquipmentUtil/Sam4PierceDetonate.as'
                'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/EquipmentUtil/Sam4Xpml21Controller.as'
                'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/EquipmentUtil/Sam4Xl2Controller.as'
                'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/EquipmentUtil/Sam4SbcCannonController.as'
                'scripts/类定义/org/flashNight/arki/render/Sam4DeathRayVisual.as'
                'scripts/类定义/org/flashNight/arki/render/Sam4ProjectileTrail.as'
                'scripts/类定义/org/flashNight/arki/render/Sam4DisplayLayer.as'
                'scripts/类定义/org/flashNight/arki/render/Sam4SbcFlameVisual.as'
                'scripts/类定义/org/flashNight/arki/audio/Sam4SbcSoundVoice.as'
                'scripts/类定义/org/flashNight/gesh/depth/WorldDepthSpace.as'
                'scripts/类定义/org/flashNight/arki/render/RayVfxManager.as'
                'scripts/类定义/org/flashNight/arki/bullet/Factory/BulletFactory.as'
                'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Lifecycle/BulletLifecycle.as'
                'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Lifecycle/UnitBulletLifecycle.as'
                'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Lifecycle/Sam4SbcProjectile.as'
                'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Queue/BulletQueueProcessor.as'
                'scripts/类定义/org/flashNight/arki/component/Damage/Sam4SbcDamageManager.as'
            ) -join ','
        }
        'd12-bastion' {
            @(
                'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/EquipmentUtil/D12BastionController.as'
                'scripts/逻辑/装备函数/D12棱堡链炮.as'
            ) -join ','
        }
        default { '' }
    }
    if (-not $readOnlySuites.ContainsKey($DomainId) -or
        ($SuiteFqns -join ',') -cne $readOnlySuites[$DomainId] -or
        $TemplateRelativePath -cne "scripts/test-runners/$DomainId/TestLoader.as.template" -or
        $CompileTargetRelativePath -or ($AdditionalAsRelativePaths -join ',') -cne $approvedAdditional) {
        throw 'Automatic player cleanup is restricted to the reviewed read-only debt fixtures.'
    }
}
# Scene-revive uses a dedicated regression SOL. Keep it out of the read-only
# allowlist and require a fresh, exclusively leased editor plus the exact suite.
if ($OwnedSceneReviveHost) {
    if ($AutoStopReadOnlyPlayer -or $OwnedReadOnlyHost -or $OwnedDisposableSolHost -or
        $CompileTargetRelativePath -or $ExportAssetBitmaps -or $SolFixtureConfigPath -or
        $DomainId -cne 'scene-revive' -or
        $TemplateRelativePath -cne 'scripts/test-runners/scene-revive/TestLoader.as.template' -or
        ($SuiteFqns -join ',') -cne 'org.flashNight.arki.scene.StageRunSessionTest' -or
        ($SuiteRelativePaths -join ',') -cne 'scripts/类定义/org/flashNight/arki/scene/StageRunSessionTest.as' -or
        ($AdditionalAsRelativePaths -join ',') -cne 'scripts/类定义/org/flashNight/arki/scene/StageRunSession.as,scripts/类定义/org/flashNight/arki/unit/Action/Huofeng/HuofengRunState.as') {
        throw 'Owned scene host requires the exact scene-revive fixture.'
    }
}
if ($OwnedDisposableSolHost) {
    $ownedSolSuites=@{
        'settings-sol-boundary'='org.flashNight.neur.Server.test.SettingsOwnedSolTest'
        'settings-storage-boundary'='org.flashNight.arki.item.RewardStashServiceTest,org.flashNight.neur.Server.test.SaveManagerTest,org.flashNight.neur.Server.test.SettingsOwnedSolTest'
    }
    if($AutoStopReadOnlyPlayer -or $OwnedReadOnlyHost -or !$ownedSolSuites.ContainsKey($DomainId) `
        -or ($SuiteFqns -join ',') -cne $ownedSolSuites[$DomainId] `
        -or $TemplateRelativePath -cne ('scripts/test-runners/'+$DomainId+'/TestLoader.as.template') `
        -or $CompileTargetRelativePath -or $AdditionalAsRelativePaths.Count -gt 0) { throw 'Owned SOL host is restricted to the reviewed unique-slot fixture.' }
    $solFixtureJson=[IO.File]::ReadAllText((Resolve-Path -LiteralPath $SolFixtureConfigPath).Path,[Text.Encoding]::UTF8)
    $solFixture=$solFixtureJson | ConvertFrom-Json
    if($solFixture.slot -cnotmatch '^cf7_env_set_[0-9a-f]{20}$' -or $solFixture.metadata.slot -cne $solFixture.slot `
        -or $solFixture.metadata.protocol -ne 2 -or $solFixtureJson.Length -gt 16384) { throw 'Invalid owned SOL fixture identity.' }
}

try {
    $effectiveLockWait = if ($PSBoundParameters.ContainsKey('LockWaitSeconds')) { $LockWaitSeconds } else { Get-Cf7LockWaitSeconds -DefaultSeconds $LockWaitSeconds }
    $compileMutex = Enter-Cf7HostMutex ('Local\CF7_FlashCompile_' + $repoHash) $projectDir -WaitSeconds $effectiveLockWait
    $machineCompileMutex = Enter-Cf7HostMutex 'Local\CF7_FlashCompile_MachineGlobal' $projectDir -WaitSeconds $effectiveLockWait
    $activeLockMetaPath = Write-Cf7ActiveLockMetadata -ProjectRoot $projectDir -Operation ('focused:' + $DomainId)
    if (Test-Path -LiteralPath $uncertainMarker) {
        throw 'Compile state is uncertain. Inspect the existing request token, host identity and late evidence before another run.'
    }
    if (Test-Path -LiteralPath (Join-Path $scriptsDir 'testhost_ownership.marker')) {
        throw 'An earlier owned test host lease remains; inspect its failed cleanup before installing another runner.'
    }
    $compileLease = 'v1:{0}:{1}:{2}' -f $repoHash, $PID,
        [System.Guid]::NewGuid().ToString('N')

    # The single repository compile mutex and persistent marker remain held
    # through evidence consumption and byte-exact scratch recovery.
    $scratchTransaction = New-Cf7TestLoaderScratchTransaction `
        -MarkerPath $scratchMarker -RunnerPath $runnerPath -RepoHash $repoHash `
        -CompileLease $compileLease -OwnerKind ('focused:' + $DomainId)
    Assert-Cf7TestLoaderScratchReadyToInstall -Transaction $scratchTransaction

    if ($DomainId -in @('ground-follow-assets','ground-follow-qualification')) {
        # Flash resolves things0's ImportAssets2 URL against the top-level TestLoader in scripts/.
        $import = Join-Path $projectDir 'flashswf/arts/新版人物文字信息.swf'
        $followImportHash = (Get-FileHash -LiteralPath $import).Hash
        $testImport = Join-Path $scriptsDir 'flashswf/arts/新版人物文字信息.swf'
        if ([IO.File]::Exists($testImport)) {
            if ((Get-FileHash -LiteralPath $testImport).Hash -ne $followImportHash) {
                throw "Conflicting Flash test import at $testImport"
            }
        } else {
            [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($testImport))
            [IO.File]::Copy($import,$testImport,$false)
            $followImportCopy = $testImport
        }
    }
    Copy-Item -LiteralPath $templatePath -Destination $runnerPath -Force
    $runnerText = [System.IO.File]::ReadAllText(
        $runnerPath, [System.Text.Encoding]::UTF8)
    if ($runnerText.Contains('__CF7_COOKING_EXAMPLE__')) {
        if ($DomainId -notin @('item-panels','item-panels-crafting')) { throw 'Unexpected real recipe fixture owner.' }
        $recipes = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $projectDir 'data/crafting/烹饪.json') | ConvertFrom-Json
        $example = @($recipes | Where-Object { $_.recipeId -ceq 'craft.cooking.001' })
        if ($example.Count -ne 1) { throw 'Missing or duplicate craft.cooking.001.' }
        $wanted = @($example[0].name) + @($example[0].materials | ForEach-Object { ($_ -split '#')[0] })
        $definitions = @{}
        foreach ($file in @('收集品_情报.xml','消耗品_材料_食材.xml','消耗品_药剂_食品.xml')) {
            [xml]$xml = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $projectDir ('data/items/'+$file))
            foreach ($item in $xml.SelectNodes('/root/item')) {
                $itemName = $item.SelectSingleNode('name').InnerText
                if ($wanted -notcontains $itemName) { continue }
                $entry = [ordered]@{name=$itemName}
                foreach ($field in @('displayname','icon','type','use','price','maxvalue')) {
                    $node = $item.SelectSingleNode($field)
                    if ($null -ne $node) { $entry[$field]=$node.InnerText }
                }
                $definitions[$itemName]=$entry
            }
        }
        if (@($wanted | Where-Object { !$definitions.ContainsKey($_) }).Count) { throw 'Recipe has an unresolved item.' }
        $fixtureJson = ConvertTo-Json -InputObject @{recipe=$example[0];definitions=$definitions} -Depth 8 -Compress
        $runnerText = $runnerText.Replace('__CF7_COOKING_EXAMPLE__', (ConvertTo-Json -InputObject $fixtureJson -Compress))
    }
    if($OwnedDisposableSolHost) { $runnerText=$runnerText.Replace('__SETTINGS_SOL_CONFIG__',(ConvertTo-Json -InputObject $solFixtureJson -Compress)) }
    [System.IO.File]::WriteAllText(
        $runnerPath,
        $runnerText.Replace('__FOCUSED_RUN_ID__', $runId).Replace('__STUDENT_EXPORT_BITMAPS__', $ExportAssetBitmaps.IsPresent.ToString().ToLowerInvariant()),
        [System.Text.UTF8Encoding]::new($true))
    $installedHash = (Get-FileHash -LiteralPath $runnerPath -Algorithm SHA256).Hash

    if ($SkipCompile) {
        Write-Host ("[OK] {0} tracked runner static validation passed; compile skipped." -f
            $DomainId)
    } else {
        if ($OwnedReadOnlyHost -or $OwnedDisposableSolHost -or $OwnedSceneReviveHost -or $AutoStopReadOnlyPlayer) {
            $ownedHostIdentity = Start-Cf7OwnedReadOnlyTestHost -ScriptsDirectory $scriptsDir
            $ownedSourceDirectory = Join-Path $projectDir ('tmp/focused-testloader-recovery/' + $runId + '/owned-source')
            [void](New-Item -ItemType Directory -Path $ownedSourceDirectory -Force)
            foreach ($ownedFile in @('TestLoader.xfl','DOMDocument.xml','PublishSettings.xml')) {
                Copy-Item -LiteralPath (Join-Path $scriptsDir ('TestLoader/' + $ownedFile)) -Destination $ownedSourceDirectory
            }
            [IO.File]::WriteAllText((Join-Path (Split-Path -Parent $ownedSourceDirectory) 'owned-host.json'),($ownedHostIdentity | ConvertTo-Json),[Text.UTF8Encoding]::new($false))
        }
        $evidencePaths = @($tracePath, $outputPath, $errorsPath)
        $beforeIdentity = @{}
        foreach ($path in $evidencePaths) {
            $beforeIdentity[$path] = Get-EvidenceIdentity $path
        }
        $started = [System.DateTime]::UtcNow

        $previousCompileLease = $env:CF7_FLASH_COMPILE_LEASE
        $previousMachineLease = $env:CF7_FLASH_MACHINE_LEASE
        try {
            $env:CF7_FLASH_COMPILE_LEASE = $compileLease
            $env:CF7_FLASH_MACHINE_LEASE = $compileLease
            $targetArgs = @('-Target', 'test')
            if ($CompileTargetRelativePath) {
                $targetArgs = @('-Target', $CompileTargetRelativePath, '-VerifySwf', $CompileSwfRelativePath)
            }
            & powershell -NoProfile -ExecutionPolicy Bypass -File $compilePath `
                @targetArgs -TimeoutSeconds $TimeoutSeconds -FocusedRunId $runId
        } finally {
            if ($null -eq $previousCompileLease) {
                Remove-Item Env:CF7_FLASH_COMPILE_LEASE -ErrorAction SilentlyContinue
            } else {
                $env:CF7_FLASH_COMPILE_LEASE = $previousCompileLease
            }
            if ($null -eq $previousMachineLease) {
                Remove-Item Env:CF7_FLASH_MACHINE_LEASE -ErrorAction SilentlyContinue
            } else {
                $env:CF7_FLASH_MACHINE_LEASE = $previousMachineLease
            }
        }
        if ($LASTEXITCODE -ne 0) {
            throw "$DomainId TestLoader exited $LASTEXITCODE."
        }
        $childCompileSucceeded = $true
        if ($CompileTargetRelativePath) {
            & node (Join-Path $projectDir 'tools/swf-function-sizes.js') (Join-Path $projectDir $CompileSwfRelativePath) --max 60000
            if ($LASTEXITCODE -ne 0) { throw 'Focused native host exceeds the AVM1 function-size gate.' }
        }

        foreach ($path in $evidencePaths) {
            if (-not (Test-Path -LiteralPath $path)) {
                throw "TestLoader evidence is missing: $path"
            }
            $item = Get-Item -LiteralPath $path
            $afterIdentity = Get-EvidenceIdentity $path
            if ($afterIdentity -eq $beforeIdentity[$path] -or
                $item.LastWriteTimeUtc -lt $started.AddSeconds(-1)) {
                throw "TestLoader evidence was not freshly replaced: $path"
            }
        }

        # Shared-library loading may leave a fresh, empty trace until frame 1.
        # Treat that as pending asynchronous evidence, never as a successful run.
        $trace = Get-Content -LiteralPath $tracePath -Raw -Encoding UTF8
        $trace = [string]$trace
        $escapedDomain = [regex]::Escape($DomainId)
        $escapedRunId = [regex]::Escape($runId)
        $startPattern = "(?m)^FocusedTestRunId $escapedDomain Start: $escapedRunId\r?$"
        $completePattern = "(?m)^FocusedTestRunId $escapedDomain Complete: $escapedRunId\r?$"
        $blockPattern = "(?ms)^FocusedTestRunId $escapedDomain Start: $escapedRunId\r?`n" +
            "(?<body>.*?)^FocusedTestRunId $escapedDomain Complete: $escapedRunId\r?$"
        # testMovie can return before async XML/SWF loads and later-frame checks.
        # Recover only this run's raw trace suffix; preserve every matching marker
        # so the existing duplicate/order/failure checks below remain authoritative.
        if (-not [regex]::IsMatch($trace, $completePattern)) {
            $rawTracePath = Join-Path $env:APPDATA 'Macromedia\Flash Player\Logs\flashlog.txt'
            $markerPattern = "(?m)^FocusedTestRunId $escapedDomain (?:Start|Complete): $escapedRunId\r?$"
            $traceDeadline = [DateTime]::UtcNow.AddSeconds($AsyncBehaviorTimeoutSeconds)
            $tracePollMilliseconds = if ($ExportAssetBitmaps) { 1000 } else { 100 }
            Write-Host '[INFO] Waiting for this focused run to finish its asynchronous checks.'
            $lastOutputClear = [DateTime]::MinValue
            do {
                if ($ExportAssetBitmaps -and $OwnedReadOnlyHost -and
                    ([DateTime]::UtcNow - $lastOutputClear).TotalSeconds -ge 1) {
                    $outputClear = Invoke-Cf7StopTestPlayers -ScriptsDirectory $scriptsDir -Operation clear_owned_test_output -ControlTimeoutSeconds 30
                    if (-not $outputClear.output_cleared) { throw 'Owned test output drain was not acknowledged.' }
                    $lastOutputClear = [DateTime]::UtcNow
                }
                if (Test-Path -LiteralPath $rawTracePath) {
                    $rawTraceStream = [IO.File]::Open($rawTracePath,
                        [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite)
                    $rawTraceReader = [IO.StreamReader]::new($rawTraceStream, [Text.Encoding]::UTF8)
                    try { $rawTrace = $rawTraceReader.ReadToEnd() }
                    finally { $rawTraceReader.Dispose() }
                    $firstMarker = [regex]::Match($rawTrace, $markerPattern)
                    if ($firstMarker.Success) {
                        $candidateTrace = $rawTrace.Substring($firstMarker.Index)
                        if ([regex]::IsMatch($candidateTrace, $completePattern)) {
                            $trace = $candidateTrace
                            [IO.File]::WriteAllText($tracePath, $trace, [Text.UTF8Encoding]::new($false))
                            break
                        }
                    }
                }
                Start-Sleep -Milliseconds $tracePollMilliseconds
            } while ([DateTime]::UtcNow -lt $traceDeadline)
        }
        $startCount = [regex]::Matches($trace, $startPattern).Count
        $completeCount = [regex]::Matches($trace, $completePattern).Count
        $blocks = [regex]::Matches($trace, $blockPattern)
        # A healthy focused run never accepts the compile_action 32K retry path.
        if ($startCount -ne 1 -or $completeCount -ne 1 -or $blocks.Count -ne 1) {
            throw ("Focused trace marker set is invalid: starts={0}, completes={1}, blocks={2}." -f
                $startCount, $completeCount, $blocks.Count)
        }
        # Only this exact one-start/one-complete ordered block proves the test
        # player is terminal. Content assertions run after that lifecycle proof.
        $behaviorTerminalObserved = $true
        foreach ($block in $blocks) {
            $body = $block.Groups['body'].Value
            foreach ($pattern in $ExpectedTracePatterns) {
                $count = [regex]::Matches($body, $pattern).Count
                if ($count -ne 1) {
                    throw "Focused trace pattern must occur exactly once (found $count): $pattern"
                }
            }
            if ($body -match '\[TEST_FAIL\]' -or
                $body -match '(^|[\r\n])\s*\[FAIL\]' -or
                $body -match 'Tests Failed:\s*[1-9]') {
                throw 'Focused trace contains a failure sentinel.'
            }
        }

        $errors = Get-Content -LiteralPath $errorsPath -Raw -Encoding UTF8
        if ($errors -notmatch '^\s*0\s+[^,\r\n]+,\s*0\s+[^,\r\n]+\s*$') {
            throw 'Focused compiler diagnostics are not 0 errors / 0 warnings.'
        }
        $compileOutput = Get-Content -LiteralPath $outputPath -Raw -Encoding UTF8
        $retryCount = [regex]::Matches(
            $compileOutput, 'ASO 32K branch detected').Count
        if ($retryCount -ne 0) {
            throw 'Focused compile required the 32K retry; diagnostics were preserved, but this is not a healthy pass.'
        }
        Write-Host ("[OK] {0}: {1}; blocks=1, 32K retry=0, compiler 0/0, fresh trace/output/errors." -f
            $DomainId, $SuccessSummary)
    }
} finally {
    try {
        $intentPath=Join-Path $projectDir ('tmp/focused-testloader-recovery/' + $runId + '/compile-dispatch.json')
        if (($childCompileSucceeded -or [IO.File]::Exists($intentPath)) -and -not $behaviorTerminalObserved) {
            $ownedBehaviorUncertain = Write-FocusedBehaviorUncertain (
                "child dispatch may have executed without exact behavior closure; " +
                "domain=$DomainId; runId=$runId; the old test player may still append late evidence")
        }
    } finally {
        try {
            $cleanupReceipt = $null
            $cleanupAttempted = $false
            try {
            if ($ownedHostIdentity) {
                # Resource finality is separate from every suite passing. A failed companion suite
                # does not revoke this run's explicit native-terminal proof; all failures remain failures.
                $cleanupNativeTrace=$trace
                if($OwnedDisposableSolHost -and (Test-Path -LiteralPath $outputPath) `
                    -and (Get-Item -LiteralPath $outputPath).LastWriteTimeUtc -ge $started.AddSeconds(-1)) {
                    $cleanupNativeTrace=[IO.File]::ReadAllText($outputPath,[Text.Encoding]::UTF8)
                }
                $nativeTerminal = $cleanupNativeTrace -match ('(?m)^SettingsOwnedSolTest NativeRawKnownTerminal: '+[regex]::Escape($solFixture.slot)+'\r?$') `
                    -and $cleanupNativeTrace -match '(?m)^SettingsOwnedSolTest Tests Failed: 0\r?$' `
                    -and $cleanupNativeTrace -match ('(?m)^FocusedTestRunId '+[regex]::Escape($DomainId)+' Complete: '+[regex]::Escape($runId)+'\r?$')
                if($OwnedDisposableSolHost -and !$nativeTerminal) {
                    throw 'Owned SOL boundary is not known terminal; preserve player, source and uncertainty evidence.'
                }
                if ($OwnedSceneReviveHost -and !$behaviorTerminalObserved -and [IO.File]::Exists($intentPath)) {
                    throw 'Scene regression has not reached its exact terminal. Preserve the owned editor and evidence.'
                }
                $cleanupAttempted = $true
                $archiveDirectory = Join-Path $projectDir ('tmp/focused-testloader-recovery/' + $runId)
                [void](New-Item -ItemType Directory -Path $archiveDirectory -Force)
                if ((Test-Path -LiteralPath $uncertainMarker) -and (-not $ownedBehaviorUncertain -or
                    [IO.File]::ReadAllText($uncertainMarker) -cne $ownedBehaviorUncertain)) {
                    throw 'The compile writer has an independent unresolved marker. Preserve its original bytes.'
                }
                foreach ($artifact in @($tracePath,$outputPath,$errorsPath,(Join-Path $scriptsDir 'TestLoader.swf'),$uncertainMarker)) {
                    if (Test-Path -LiteralPath $artifact) { Copy-Item -LiteralPath $artifact -Destination $archiveDirectory -Force }
                }
                Export-FocusedRawTrace $archiveDirectory 'raw-trace-before-stop.txt'
                $ownedHostStop = Stop-Cf7OwnedReadOnlyTestHost -Identity $ownedHostIdentity
                Copy-Item -LiteralPath $ownedHostIdentity.ownership_marker -Destination $archiveDirectory -Force
                if ([IO.File]::ReadAllText($ownedHostIdentity.ownership_marker) -cne $ownedHostIdentity.ownership_body) { throw 'Owned host lease changed after exit; refusing cleanup.' }
                Remove-Item -LiteralPath $ownedHostIdentity.ownership_marker
                Export-FocusedRawTrace $archiveDirectory 'raw-trace-after-stop.txt'
                $instructionBodies = @{}
                foreach ($instruction in @('compile_target.cfg','compile_mode.cfg','compile_reopen.marker','testplayer_control.cfg','compile_quit_after_publish.cfg')) {
                    $instructionPath = Join-Path $scriptsDir $instruction
                    if (Test-Path -LiteralPath $instructionPath) {
                        $instructionBodies[$instructionPath] = [IO.File]::ReadAllText($instructionPath,[Text.Encoding]::UTF8)
                        Copy-Item -LiteralPath $instructionPath -Destination $archiveDirectory -Force
                    }
                }
                $stoppedEvidence = @{}
                foreach ($artifact in @($tracePath,$outputPath,$errorsPath,(Join-Path $scriptsDir 'TestLoader.swf'))) { $stoppedEvidence[$artifact] = Get-EvidenceIdentity $artifact }
                Start-Sleep -Milliseconds 250
                foreach ($artifact in $stoppedEvidence.Keys) {
                    if ((Get-EvidenceIdentity $artifact) -cne $stoppedEvidence[$artifact]) { throw 'Late owned-host evidence changed after process exit; recovery remains blocked.' }
                }
                foreach ($instructionPath in $instructionBodies.Keys) {
                    if ([IO.File]::ReadAllText($instructionPath,[Text.Encoding]::UTF8) -cne $instructionBodies[$instructionPath]) { throw 'Owned instruction changed during recovery; refusing removal.' }
                    Remove-Item -LiteralPath $instructionPath
                }
                $cleanupReceipt = @{domain=$DomainId;run_id=$runId;player_stopped=$true;scratch_restored=$true;behavior_terminal=$behaviorTerminalObserved;test_pass_not_inferred=$true;owned_host=$ownedHostStop;utc=[DateTime]::UtcNow.ToString('o')}

            }
            } catch {
                if ($cleanupAttempted -and -not (Test-Path -LiteralPath $uncertainMarker)) {
                    Write-FocusedBehaviorUncertain "player cleanup was not verified; domain=$DomainId; runId=$runId"
                }
                throw
            } finally {
                # Restore bytes even if player control fails, preserving the
                # unknown-state gate and its original failed test evidence.
                if ($scratchTransaction -and $installedHash) {
                    Restore-Cf7TestLoaderScratchTransaction `
                        -Transaction $scratchTransaction -InstalledHash $installedHash
                }
            }
            if ($cleanupReceipt) {
                if ($ownedBehaviorUncertain) {
                    if (-not (Test-Path -LiteralPath $uncertainMarker) -or
                        [IO.File]::ReadAllText($uncertainMarker,[Text.Encoding]::UTF8) -cne $ownedBehaviorUncertain) {
                        throw 'Unknown-state marker changed; refusing to clear another fault.'
                    }
                    Remove-Item -LiteralPath $uncertainMarker
                    Write-Host '[RECOVERED] Read-only player stopped, scratch restored and late evidence inspected; this test still failed.'
                }
                [IO.File]::WriteAllText((Join-Path $archiveDirectory 'cleanup.json'),($cleanupReceipt | ConvertTo-Json),[Text.UTF8Encoding]::new($false))
            }
        } finally {
            try {
                if ($followImportCopy) {
                    if ((Get-FileHash -LiteralPath $followImportCopy).Hash -ne $followImportHash) {
                        throw "Flash test import changed concurrently. Preserved $followImportCopy"
                    }
                    [IO.File]::Delete($followImportCopy)
                }
            } finally {
                if ($activeLockMetaPath) { Clear-Cf7ActiveLockMetadata -MetadataPath $activeLockMetaPath }
                if ($machineCompileMutex) { $machineCompileMutex.ReleaseMutex(); $machineCompileMutex.Dispose() }
                if ($compileMutex) { $compileMutex.ReleaseMutex(); $compileMutex.Dispose() }
            }
            if ($scratchTransaction -and
                (Test-Path -LiteralPath $scratchTransaction.MarkerPath)) {
                Write-Warning ("TestLoader scratch transaction remains blocked; recovery backup: {0}" -f
                    $scratchTransaction.BackupPath)
            }
        }
    }
}
