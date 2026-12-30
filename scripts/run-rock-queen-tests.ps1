[CmdletBinding()]
param([ValidateRange(1,3600)][int]$TimeoutSeconds=900,[switch]$SkipCompile,[switch]$Standalone)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'flash-toolchain/host-binding.ps1')
$prepareMutex = Enter-Cf7RunnerPreparation (Split-Path -Parent $PSScriptRoot)
try {
$repoDirectory=Split-Path -Parent $PSScriptRoot
& python -X utf8 (Join-Path $repoDirectory 'tools/rock-queen-assets/build-test-host.py') --check
if($LASTEXITCODE -ne 0) { throw 'Regenerate RockQueenNativeHost before running the native fixture.' }
. (Join-Path $PSScriptRoot 'test-runners/things0/import-actions.ps1')
New-Cf7ActionModuleHost -Project $repoDirectory -Seed RockQueenNativeHost
$focusedRun=@{
    DomainId='rock-queen'
    CompileTargetRelativePath='scripts/tmp-things0-RockQueenNativeHost/RockQueenNativeHost.xfl'
    CompileSwfRelativePath='scripts/RockQueenNativeHost.swf'
    TemplateRelativePath='scripts/test-runners/rock-queen/TestLoader.as.template'
    SuiteRelativePaths=@('scripts/类定义/org/flashNight/arki/unit/Action/Skill/RockQueenBattleSkillTest.as')
    SuiteFqns=@('org.flashNight.arki.unit.Action.Skill.RockQueenBattleSkillTest')
    AdditionalAsRelativePaths=@('scripts/类定义/org/flashNight/arki/unit/Action/Skill/RockQueenBattleSkill.as','scripts/逻辑/单位函数/单位函数_雾人_aka_fs_主动战技.as','scripts/逻辑/装备函数/主唱光剑.as','scripts/逻辑/单位函数/单位函数_fs_佣兵加血加蓝.as','scripts/逻辑/功能函数/功能函数_fs_状态机用函数.as')
    ExpectedTracePatterns=@('(?m)^RockQueenBattleSkillTest Case: 30\r?$','(?m)^RockQueenBattleSkillTest Tests Passed: [1-9][0-9]+\r?$','(?m)^RockQueenBattleSkillTest Tests Failed: 0\r?$')
    SuccessSummary='摇滚女皇真实XML、14段原生动作、F释放、可换装武器、命中区域、弹药提交与中断回收'
    AsyncBehaviorTimeoutSeconds=3600
    TimeoutSeconds=$TimeoutSeconds
    SkipCompile=$SkipCompile
}
if ($Standalone) {
    if ($SkipCompile) { throw 'The release player comparison requires a fresh host.' }
    Push-Location $repoDirectory
    try {
        $folder=Join-Path $PSScriptRoot 'tmp-things0-RockQueenNativeHost'
        $movie='tmp/t0m/rock/RockQueenNativeHost.swf'
        [void][IO.Directory]::CreateDirectory((Join-Path $repoDirectory 'tmp/t0m/rock'))
        $profile=Join-Path $folder 'PublishSettings.xml'
        $doc=Join-Path $folder 'DOMDocument.xml'
        $utf8=[Text.UTF8Encoding]::new($false)
        $raw=[IO.File]::ReadAllText($doc,$utf8).Replace('#include "../TestLoader.as"','#include "Standalone.as"')
        $pub=[IO.File]::ReadAllText($profile,$utf8).Replace('<flashFileName>RockQueenNativeHost.swf</flashFileName>',"<flashFileName>../$movie</flashFileName>")
        if (!$pub.Contains("<flashFileName>../$movie</flashFileName>") -or !$raw.Contains('#include "Standalone.as"')) {
            throw 'Unexpected RockQueen test seed'
        }
        $template=[IO.File]::ReadAllText((Join-Path $repoDirectory $focusedRun.TemplateRelativePath),$utf8).
            Replace('#include "','#include "../').Replace('__FOCUSED_RUN_ID__',[guid]::NewGuid().ToString('N'))
        [IO.File]::WriteAllText((Join-Path $folder 'Standalone.as'),$template,[Text.UTF8Encoding]::new($true))
        [IO.File]::WriteAllText($doc,$raw,$utf8)
        [IO.File]::WriteAllText($profile,$pub,$utf8)
        & (Join-Path $PSScriptRoot 'compile_test.ps1') -Target $focusedRun.CompileTargetRelativePath -VerifySwf $movie -PublishOnly -QuitFlashAfterPublish -TimeoutSeconds $TimeoutSeconds
        if ($LASTEXITCODE) { throw 'Standalone RockQueen host publish failed' }
        $diag=Get-Content -LiteralPath scripts/compiler_errors.txt -Raw -Encoding UTF8
        if ($diag -notmatch '(?m)^\s*0 (?:个错误|errors), 0 (?:个警告|warnings)\s*$' -or
            (Select-String -LiteralPath scripts/compile_output.txt -SimpleMatch 'ASO 32K branch detected')) { throw 'Expected a clean 0/0 build without retry' }
        & node tools/swf-function-sizes.js $movie --max 60000
        if ($LASTEXITCODE) { throw 'AVM1 function size check failed' }
        & python -B -X utf8 -m tools.things0.player --stage . --movie $movie --mode rock --output tmp/t0m/rock/projector.json
        if ($LASTEXITCODE) { throw 'Standalone RockQueen case failed' }
    } finally { Pop-Location }
} else {
    & (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') @focusedRun
}
} finally {
    $prepareMutex.ReleaseMutex()
    $prepareMutex.Dispose()
}
