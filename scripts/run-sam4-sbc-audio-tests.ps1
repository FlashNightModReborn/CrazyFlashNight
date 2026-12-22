[CmdletBinding()]
param(
    [ValidateRange(1, 3600)][int]$TimeoutSeconds = 900,
    [ValidateRange(1, 3600)][int]$AsyncBehaviorTimeoutSeconds = 45,
    [switch]$SkipCompile
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$asset = Join-Path $repo 'flashswf/arts/new/Antigravity专用素材.swf'
if (-not (Test-Path -LiteralPath $asset)) { throw 'Compile the matching Antigravity artifact before this native probe.' }
$before = (Get-FileHash -LiteralPath $asset -Algorithm SHA256).Hash
$focusedRun = @{
    DomainId = 'sam4-sbc-audio'
    TemplateRelativePath = 'scripts/test-runners/sam4-sbc-audio/TestLoader.as.template'
    SuiteRelativePaths = @('scripts/类定义/org/flashNight/arki/audio/test/Sam4SbcAudioNativeTest.as')
    SuiteFqns = @('org.flashNight.arki.audio.test.Sam4SbcAudioNativeTest')
    AdditionalAsRelativePaths = @(
        'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/EquipmentUtil/Sam4SbcCannonTest.as',
        'scripts/类定义/org/flashNight/arki/audio/Sam4SbcSoundVoice.as',
        'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/EquipmentUtil/Sam4SbcCannonController.as',
        'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Lifecycle/Sam4SbcProjectile.as',
        'scripts/类定义/org/flashNight/arki/component/Damage/Sam4SbcDamageManager.as',
        'scripts/类定义/org/flashNight/arki/render/Sam4SbcFlameVisual.as'
    )
    ExpectedTracePatterns = @(
        '(?m)^--- SBC541_NATIVE_AUDIO: 7/7 passed, 0 failed ---\r?$',
        '(?m)^--- Sam4SbcAudioNativeTest: 6/6 passed, 0 failed ---\r?$'
    )
    SuccessSummary = 'SBC actual Antigravity audio linkage and owned Sound stop/pause/resume; listening remains separate'
    TimeoutSeconds = $TimeoutSeconds
    AsyncBehaviorTimeoutSeconds = $AsyncBehaviorTimeoutSeconds
    SkipCompile = $SkipCompile
    OwnedReadOnlyHost = !$SkipCompile -and @(Get-Process -Name Flash -ErrorAction SilentlyContinue).Count -eq 0
}
& (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') @focusedRun
$after = (Get-FileHash -LiteralPath $asset -Algorithm SHA256).Hash
if ($before -cne $after) { throw 'Antigravity artifact changed during the native audio probe.' }
Write-Output ('SBC audio artifact SHA256: ' + $after)
