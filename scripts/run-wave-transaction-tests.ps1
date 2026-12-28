[CmdletBinding()]
param([switch]$OwnedReadOnlyHost, [ValidateRange(1, 3600)][int]$TimeoutSeconds = 600, [switch]$SkipCompile)
$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') `
    -OwnedReadOnlyHost:$OwnedReadOnlyHost -DomainId 'wave-transaction' `
    -TemplateRelativePath 'scripts/test-runners/wave-transaction/TestLoader.as.template' `
    -SuiteRelativePaths @('scripts/类定义/org/flashNight/arki/scene/WaveTransactionTest.as') `
    -SuiteFqns @('org.flashNight.arki.scene.WaveTransactionTest') `
    -AdditionalAsRelativePaths @(
        'scripts/类定义/org/flashNight/arki/scene/WaveSpawner.as',
        'scripts/类定义/org/flashNight/arki/scene/WaveSpawnWheel.as',
        'scripts/类定义/org/flashNight/arki/scene/WaveSpawnLedger.as',
        'scripts/类定义/org/flashNight/arki/scene/StageManager.as',
        'scripts/类定义/org/flashNight/arki/ui/SceneTransitionService.as',
        'scripts/类定义/org/flashNight/arki/scene/CutsceneService.as',
        'scripts/类定义/org/flashNight/arki/scene/StageInfo.as',
        'scripts/类定义/org/flashNight/arki/scene/StageEvent.as',
        'scripts/类定义/org/flashNight/arki/scene/StageTimePoolController.as',
        'scripts/类定义/org/flashNight/arki/scene/StageReturnFlow.as',
        'scripts/类定义/org/flashNight/arki/scene/StageRunSession.as',
        'scripts/类定义/org/flashNight/arki/scene/PlayerSceneLifecycle.as',
        'scripts/类定义/org/flashNight/arki/dialogue/NativeDialogueService.as',
        'scripts/类定义/org/flashNight/arki/interaction/NativeInteractionContext.as',
        'scripts/类定义/org/flashNight/arki/pause/PauseManager.as'
    ) `
    -ExpectedTracePatterns @('(?m)^WaveTransactionTest Tests Passed: 59\r?$', '(?m)^WaveTransactionTest Tests Failed: 0\r?$') `
    -SuccessSummary '59/59 entry movie handoff and real spawner/wheel/dialogue/pause/event/TimePool assertions including same-path MovieClip replacement; asset loader and terminal navigation are fixture ports; no full game claim' `
    -TimeoutSeconds $TimeoutSeconds -SkipCompile:$SkipCompile
