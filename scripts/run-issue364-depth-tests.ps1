[CmdletBinding()]
param(
    [ValidateRange(1, 3600)][int]$TimeoutSeconds = 240,
    [switch]$SkipCompile
)

$ErrorActionPreference = 'Stop'
$depth = 'scripts/类定义/org/flashNight/gesh/depth'
$suite = @{
    DomainId = 'issue-364-depth'
    TemplateRelativePath = 'scripts/test-runners/issue-364-depth/TestLoader.as.template'
    SuiteRelativePaths = @(
        "$depth/DepthManagerTest.as",
        'scripts/类定义/org/flashNight/arki/scene/Cf6SceneInstanceTest.as',
        'scripts/类定义/org/flashNight/arki/scene/Issue364SceneLoadTest.as'
    )
    SuiteFqns = @(
        'org.flashNight.gesh.depth.DepthManagerTest',
        'org.flashNight.arki.scene.Cf6SceneInstanceTest',
        'org.flashNight.arki.scene.Issue364SceneLoadTest'
    )
    AdditionalAsRelativePaths = @("$depth/DepthManager.as", "$depth/WorldDepthSpace.as")
    ExpectedTracePatterns = @(
        '(?m)^DepthManagerTest Tests Passed: [1-9][0-9]*\r?$',
        '(?m)^DepthManagerTest Tests Failed: 0\r?$',
        '(?m)^Cf6SceneInstanceTest Tests Passed: [1-9][0-9]*\r?$',
        '(?m)^Cf6SceneInstanceTest Tests Failed: 0\r?$',
        '(?m)^Issue364SceneLoadTest Tests Passed: [1-9][0-9]*\r?$',
        '(?m)^Issue364SceneLoadTest Tests Failed: 0\r?$'
    )
    SuccessSummary = 'Native MovieClip depth, lease, lifecycle, and pressure assertions'
    TimeoutSeconds = $TimeoutSeconds
    SkipCompile = $SkipCompile
}
& (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') @suite

Get-Content -LiteralPath (Join-Path $PSScriptRoot 'flashlog.txt') -Encoding UTF8 |
    Where-Object { $_ -match '^(?:FocusedTestRunId issue-364-depth Complete:|(?:DepthManagerTest|Cf6SceneInstanceTest|Issue364SceneLoadTest) Tests (?:Passed|Failed):|\[Issue364SceneLoad\])' } |
    ForEach-Object { Write-Host $_ }
