[CmdletBinding()]
param(
    [ValidateRange(1, 3600)][int]$TimeoutSeconds = 240,
    [switch]$SkipCompile
)

$ErrorActionPreference = 'Stop'
$focusedRun = @{
    DomainId = 'arena-skill-cache'
    TemplateRelativePath = 'scripts\test-runners\arena-skill-cache\TestLoader.as.template'
    SuiteRelativePaths = @('scripts\类定义\org\flashNight\arki\merc\ArenaSkillCacheTest.as')
    SuiteFqns = @('org.flashNight.arki.merc.ArenaSkillCacheTest')
    AdditionalAsRelativePaths = @(
        'scripts\类定义\org\flashNight\arki\merc\ArenaSkillCache.as'
        'scripts\逻辑\单位函数\单位函数_fs_aka_玩家模板迁移.as'
    )
    ExpectedTracePatterns = @(
        '(?m)^ArenaSkillCacheTest Tests Passed: 27\r?$'
        '(?m)^ArenaSkillCacheTest Tests Failed: 0\r?$'
    )
    SuccessSummary = '普通人形和斗兽标定技能冷/热缓存与逐单位冷却隔离 27/27'
    TimeoutSeconds = $TimeoutSeconds
    SkipCompile = $SkipCompile
}
& (Join-Path $PSScriptRoot 'test-runners\run-focused-testloader.ps1') @focusedRun
