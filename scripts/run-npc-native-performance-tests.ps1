[CmdletBinding()]
param([ValidateRange(1,3600)][int]$TimeoutSeconds=1200,[switch]$SkipCompile)
$ErrorActionPreference='Stop'
$params=@{
    DomainId='npc-native-perf'
    TemplateRelativePath='scripts/test-runners/npc-native-perf/TestLoader.as.template'
    SuiteRelativePaths=@('scripts/类定义/org/flashNight/arki/item/NpcNativePerformanceFixture.as')
    SuiteFqns=@('org.flashNight.arki.item.NpcNativePerformanceFixture')
    AdditionalAsRelativePaths=@('scripts/逻辑系统分区/商店系统_兼容.as')
    ExpectedTracePatterns=@('(?m)^PERF403_COMPLETE\r?$', '(?m)^PERF403_SAMPLE material-P1-Q999999-s0 1 6 steady \d+ as2_public 1 1\r?$')
    SuccessSummary='R5 real AVM1 preview smoke'
    TimeoutSeconds=$TimeoutSeconds
    AsyncBehaviorTimeoutSeconds=60
    SkipCompile=$SkipCompile
    OwnedReadOnlyHost=!$SkipCompile
}
& (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') @params
