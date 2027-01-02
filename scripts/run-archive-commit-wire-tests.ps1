[CmdletBinding()]
param(
    [ValidateRange(1, 3600)]
    [int]$TimeoutSeconds = 240,
    [switch]$SkipCompile
)

$ErrorActionPreference = 'Stop'
$focused = @{
    DomainId = 'archive-commit-wire'
    TemplateRelativePath = 'scripts/test-runners/archive-commit-wire/TestLoader.as.template'
    SuiteRelativePaths = @('scripts/类定义/org/flashNight/neur/Server/test/ArchiveCommitWireTest.as')
    SuiteFqns = @('org.flashNight.neur.Server.test.ArchiveCommitWireTest')
    AdditionalAsRelativePaths = @('scripts/类定义/org/flashNight/neur/Server/ArchiveCommitWire.as','scripts/类定义/JSON.as',
        'scripts/类定义/LiteJSON.as','scripts/类定义/FastJSON.as','scripts/类定义/org/flashNight/gesh/number/NumberUtil.as')
    ExpectedTracePatterns = @('(?m)^========== ArchiveCommitWireTest END: (?<wirePassed>[1-9][0-9]*)/\k<wirePassed> passed, 0 failed ==========\r?$')
    SuccessSummary = 'Archive commit envelope roundtrip and rejection of unsafe wire text'
    TimeoutSeconds = $TimeoutSeconds
    SkipCompile = $SkipCompile
}
& (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') @focused
