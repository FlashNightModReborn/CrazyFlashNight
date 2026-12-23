[CmdletBinding()]
param([ValidateRange(1,3600)][int]$TimeoutSeconds=600,[switch]$SkipCompile)
$ErrorActionPreference='Stop'
$run=@{
    DomainId='ai-diagnostics'
    TemplateRelativePath='scripts/test-runners/ai-diagnostics/TestLoader.as.template'
    SuiteRelativePaths=@('scripts/类定义/org/flashNight/arki/unit/UnitAI/combat/AIDiagnosticsTest.as')
    SuiteFqns=@('org.flashNight.arki.unit.UnitAI.combat.AIDiagnosticsTest')
    AdditionalAsRelativePaths=@(
        'scripts/类定义/org/flashNight/arki/unit/UnitAI/behavior/StoryHumanoidBehavior.as'
        'scripts/类定义/org/flashNight/arki/component/Damage/CritResolver.as'
        'scripts/类定义/org/flashNight/arki/unit/UnitAI/core/AIEnvironment.as'
        'scripts/类定义/org/flashNight/arki/unit/UnitAI/core/AIContext.as'
        'scripts/类定义/org/flashNight/arki/unit/UnitAI/combat/IncomingFire.as'
        'scripts/类定义/org/flashNight/arki/unit/UnitAI/combat/ThreatAssessor.as'
        'scripts/类定义/org/flashNight/arki/merc/ArenaSkillCache.as'
        'scripts/类定义/org/flashNight/arki/merc/HumanoidTrial.as'
        'scripts/类定义/org/flashNight/arki/unit/UnitAI/combat/strategies/ApproachLaneStrategy.as'
        'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Targetcache/SortedUnitCache.as'
        'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Targetcache/TargetCacheManager.as'
        'scripts/类定义/org/flashNight/arki/unit/UnitAI/combat/strategies/SkillCandidateStrategy.as'
        'scripts/类定义/org/flashNight/arki/unit/UnitAI/behavior/HeroCombatModule.as'
        'scripts/类定义/org/flashNight/arki/unit/UnitAI/combat/MovementResolver.as'
        'scripts/类定义/org/flashNight/arki/unit/UnitAI/BaseUnitAI.as'
        'scripts/类定义/org/flashNight/arki/unit/UnitAI/combat/WeaponEvaluator.as'
        'scripts/类定义/org/flashNight/arki/unit/UnitAI/core/UnitAIData.as'
        'scripts/类定义/org/flashNight/arki/unit/UnitAI/combat/strategies/EngageMovementStrategy.as'
        'scripts/类定义/org/flashNight/arki/unit/UnitAI/combat/strategies/ReloadStrategy.as'
        'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/ShootCore.as'
        'scripts/类定义/org/flashNight/arki/unit/UnitAI/combat/ActionArbiter.as'
        'scripts/类定义/org/flashNight/arki/unit/UnitAI/combat/strategies/PreBuffStrategy.as'
        'scripts/类定义/org/flashNight/arki/unit/UnitAI/combat/PipelineFactory.as'
        'scripts/类定义/org/flashNight/arki/unit/UnitAI/behavior/HeroCombatBehavior.as'
        'scripts/类定义/org/flashNight/arki/unit/UnitAI/combat/strategies/RetreatMovementStrategy.as'
        'scripts/类定义/org/flashNight/arki/unit/UnitAI/combat/UtilityEvaluator.as'
        'scripts/类定义/org/flashNight/arki/unit/UnitAI/combat/DecisionTrace.as'
        'scripts/类定义/org/flashNight/arki/unit/UnitAI/combat/scoring/ScoringPipeline.as'
        'scripts/类定义/org/flashNight/arki/unit/PlayerInfoProvider.as'
    )
    ExpectedTracePatterns=@(
        '(?m)^Story humanoid: identity, probability, timing, lock and reentry\r?$'
        '(?m)^Hero opening: rifle reach and preparation windows\r?$'
        '(?m)^AI Fire contract: light, mixed, authority, cache and mirrored queries\r?$'
        '(?m)^AIDiagnosticsTest Tests Passed: [1-9][0-9]*\r?$'
        '(?m)^AIDiagnosticsTest Tests Failed: 0\r?$'
    )
    SuccessSummary='AI diagnostic flag parity, actual score/selection/RNG and post-switch DPS cache timing'
    TimeoutSeconds=$TimeoutSeconds
    SkipCompile=$SkipCompile
}
& (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') @run
