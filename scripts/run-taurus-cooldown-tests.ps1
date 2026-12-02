[CmdletBinding()]
param(
    [ValidateRange(1, 3600)]
    [int]$TimeoutSeconds = 240
)

$ErrorActionPreference = 'Stop'
$focusedRun = @{
    DomainId = 'taurus-cooldown'
    TemplateRelativePath = 'scripts/test-runners/taurus-cooldown/TestLoader.as.template'
    SuiteRelativePaths = @(
        'scripts/类定义/org/flashNight/arki/unit/Action/Skill/TaurusBattleSkillEffectTest.as'
        'scripts/类定义/org/flashNight/arki/unit/Action/Skill/ManualCooldownServiceTest.as'
        'scripts/类定义/org/flashNight/arki/item/itemCollection/EquipmentInventoryTest.as'
    )
    SuiteFqns = @(
        'org.flashNight.arki.unit.Action.Skill.TaurusBattleSkillEffectTest'
        'org.flashNight.arki.unit.Action.Skill.ManualCooldownServiceTest'
        'org.flashNight.arki.item.itemCollection.EquipmentInventoryTest'
    )
    ExpectedTracePatterns = @(
        '(?m)^--- TaurusBattleSkillEffectTest: 38/38 passed, 0 failed ---\r?$'
        '(?m)^Taurus slow-frame result: wall30sTick=[0-9]+ buffEndTick=901 cdEndTick=901 elapsedMs=[0-9]+\r?$'
        '(?m)^--- ManualCooldownServiceTest: 57/57 passed, 0 failed ---\r?$'
        '(?m)^EquipmentInventoryTest Tests Passed: 28\r?$'
        '(?m)^EquipmentInventoryTest Tests Failed: 0\r?$'
    )
    SuccessSummary = 'Taurus cooldown and continuation 38/38 at reduced tick rate, ManualCooldown 57/57, EquipmentInventory 28/28'
    TimeoutSeconds = $TimeoutSeconds
    AsyncBehaviorTimeoutSeconds = 180
}
& (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') @focusedRun
