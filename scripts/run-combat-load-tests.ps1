[CmdletBinding()]
param([ValidateRange(1,3600)][int]$TimeoutSeconds=900)
$ErrorActionPreference='Stop'
$project=Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot 'flash-toolchain/host-binding.ps1')
. (Join-Path $PSScriptRoot 'test-runners/native-module-host.ps1')
$lease=Enter-Cf7RunnerPreparation $project
try {
    New-Cf7LibraryTestCopy -Project $project
    $focusedRun=@{
        DomainId='combat-load'
        TemplateRelativePath='scripts/test-runners/combat-load/TestLoader.as.template'
        CompileTargetRelativePath='scripts/tmp-combat-load-host/TestLoader.xfl'
        CompileSwfRelativePath='scripts/CombatLoadNativeHost.swf'
        SuiteRelativePaths=@(
            'scripts/类定义/org/flashNight/arki/unit/Action/Skill/ManualCooldownServiceTest.as'
            'scripts/类定义/org/flashNight/arki/unit/Action/Skill/DrugInputServiceTest.as'
        )
        SuiteFqns=@('org.flashNight.arki.unit.Action.Skill.ManualCooldownServiceTest',
                    'org.flashNight.arki.unit.Action.Skill.DrugInputServiceTest')
        AdditionalAsRelativePaths=@(
            'scripts/类定义/org/flashNight/arki/unit/CombatLoad.as'
            'scripts/类定义/org/flashNight/arki/unit/Action/Huofeng/HuofengSetRuntime.as'
            'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/ReloadManager.as'
            'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/EquipmentUtil/D12BastionController.as'
            'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/EquipmentUtil/DeadHandController.as'
            'scripts/类定义/CfxAncientTurretPatch.as'
            'scripts/类定义/org/flashNight/neur/Server/test/LegacySettingsAdmissionFixture.as'
        )
        ExpectedTracePatterns=@(
            '(?m)^--- ManualCooldownServiceTest: 57/57 passed, 0 failed ---\r?$'
            '(?m)^--- DrugInputServiceTest: 58/58 passed, 0 failed ---\r?$'
            '(?m)^CombatLoad native passed=92 failed=0\r?$'
        )
        SuccessSummary='AVM1 local and deferred cooldowns, ownership, drugs and reload snapshots'
        TimeoutSeconds=$TimeoutSeconds
    }
    & (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') @focusedRun
} finally {
    $lease.ReleaseMutex()
    $lease.Dispose()
}
