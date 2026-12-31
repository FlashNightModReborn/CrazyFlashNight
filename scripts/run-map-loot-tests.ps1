[CmdletBinding()]
param(
    [ValidateRange(1, 3600)]
    [int]$TimeoutSeconds = 240,
    [switch]$SkipCompile,
    [switch]$UseSharedModules
)

$ErrorActionPreference = 'Stop'
$projectDir = Split-Path -Parent $PSScriptRoot
# Match the common runner's lock order. It re-enters the repo mutex on this
# thread and owns the machine mutex through trace checks and scratch restore.
. (Join-Path $PSScriptRoot 'flash-toolchain/host-binding.ps1')
$lease = Enter-Cf7RunnerPreparation $projectDir
try {
    $expected = & (Join-Path $PSScriptRoot 'test-runners/map-loot/expectations.ps1')
    $skill = 'scripts/逻辑/单位函数/单位函数_lsy_主角技能.as'
    $server = 'scripts/类定义/org/flashNight/neur/Server/ServerManager.as'
    $playerSkillPath = Join-Path $projectDir $skill
    $serverManagerPath = Join-Path $projectDir $server

    # The common runner verifies the BOMs, class definitions and one call per suite.
    # Keep the source-specific sentinels and imports here.
    $suites = @(
        'org.flashNight.arki.unit.UnitComponent.Initializer.test.BoxInteractionArbiterTest'
        'org.flashNight.arki.item.LootContainerServiceTest'
        'org.flashNight.arki.item.LootMaterializationPlannerTest'
        'org.flashNight.arki.scene.StageRunSessionTest'
    )
    $suitePaths = @($suites | ForEach-Object { 'scripts/类定义/' + $_.Replace('.', '/') + '.as' })
    $tracePatterns = @($expected.BoxPattern)
    $passCount = 0
    for ($i = 0; $i -lt $suites.Count; $i++) {
        $name = $suites[$i].Split('.')[-1]
        $source = Get-Content -LiteralPath (Join-Path $projectDir $suitePaths[$i]) -Raw -Encoding UTF8
        if ($name -eq 'BoxInteractionArbiterTest') {
            if ($source -notmatch 'trace\("BoxInteractionArbiterTest: "\s*\+\s*caseCount') {
                throw "Missing assertion counter in $name."
            }
            continue
        }
        if ($source -notmatch ('trace\("{0} Tests Passed: "\s*\+\s*_passed\)' -f $name) -or
            $source -notmatch ('trace\("{0} Tests Failed: "\s*\+\s*_failed\)' -f $name)) {
            throw "Missing pass/fail counters in $name."
        }
        if ($name -eq 'LootContainerServiceTest') {
            foreach ($importName in @('BaseItem','EquipmentUtil','InventoryPanelService','ItemUtil','LootContainerService')) {
                $importPattern = 'import\s+org\.flashNight\.arki\.item\.' + [regex]::Escape($importName) + '\s*;'
                if ($source -notmatch $importPattern) { throw "Missing explicit import in ${name}: $importName" }
            }
        }
        $count = $expected.Counts[$name]
        if ($null -eq $count) { throw "No assertion count for $name." }
        $passCount += $count
        $tracePatterns += @(
            "(?m)^=== $name start ===\r?$"
            "(?m)^$name Tests Passed: $count\r?$"
            "(?m)^$name Tests Failed: 0\r?$"
            "(?m)^=== $name end ===\r?$"
        )
    }

    # The validated block ends immediately before the Complete line. Every line
    # belongs to exactly one category. Only the three numbered suites emit "PASS: " lines.
    $otherLines = '(?:(?!PASS: )[^\n]*\n)*'
    $passLine = 'PASS: [^\n]*\n'
    $tracePatterns += "\A(?:$otherLines$passLine){$passCount}$otherLines\z"

    $playerSkillSource = Get-Content -LiteralPath $playerSkillPath -Raw -Encoding UTF8
    foreach ($requirement in ([ordered]@{
            'the ordinary skill downed-state gate' =
                '(?s)_root\.技能函数\.释放条件\.默认\s*=\s*function\s*\(\s*\)\s*\{.*?return\s+!this\.倒地\s*\?\s*true\s*:\s*false\s*;';
            'the unconditional small-jump gate function' =
                '(?s)var\s+无条件\s*=\s*function\s*\(\s*\)\s*\{.*?return\s+true\s*;';
            'the small-jump binding to the unconditional gate' =
                '_root\.技能函数\.释放条件\.小跳\s*=\s*无条件\s*;'
        }).GetEnumerator()) {
        if ($playerSkillSource -notmatch $requirement.Value) {
            throw ("Player skill gate source is missing {0}." -f $requirement.Key)
        }
    }

    $serverManagerSource = Get-Content -LiteralPath $serverManagerPath -Raw -Encoding UTF8
    $initSocketStart = $serverManagerSource.IndexOf('public function initXMLSocket')
    $socketConnectHandlerStart = if ($initSocketStart -ge 0) {
        $serverManagerSource.IndexOf('private function onSocketConnect', $initSocketStart)
    } else { -1 }
    if ($initSocketStart -lt 0 -or $socketConnectHandlerStart -le $initSocketStart) {
        throw 'ServerManager XMLSocket source-isolation contract is missing a bounded initXMLSocket implementation.'
    }
    $initSocketSource = $serverManagerSource.Substring(
        $initSocketStart, $socketConnectHandlerStart - $initSocketStart)
    foreach ($requirement in ([ordered]@{
            'a local XMLSocket generation capture' =
                'var\s+socket\s*:\s*XMLSocket\s*=\s*new\s+XMLSocket\s*\(\s*\)\s*;';
            'installation of the captured generation as the current socket source' =
                'xmlSocket\s*=\s*socket\s*;'
        }).GetEnumerator()) {
        if ($initSocketSource -notmatch $requirement.Value) {
            throw ("ServerManager XMLSocket source-isolation contract is missing {0}." -f
                $requirement.Key)
        }
    }
    $socketSourceGuardCount = [regex]::Matches(
        $initSocketSource, 'self\.xmlSocket\s*!==\s*socket').Count
    if ($socketSourceGuardCount -lt 3) {
        throw ("ServerManager XMLSocket source-isolation contract requires at least 3 current-source guards " +
            "('self.xmlSocket !== socket'); found {0}." -f $socketSourceGuardCount)
    }

    $forceRecoveryStart = $serverManagerSource.IndexOf(
        'public function forceSocketRecovery')
    $messageSendingSection = if ($forceRecoveryStart -ge 0) {
        $serverManagerSource.IndexOf('// ==================== 消息发送', $forceRecoveryStart)
    } else { -1 }
    if ($forceRecoveryStart -lt 0 -or $messageSendingSection -le $forceRecoveryStart) {
        throw 'ServerManager XMLSocket source-isolation contract is missing a bounded forceSocketRecovery implementation.'
    }
    $forceRecoverySource = $serverManagerSource.Substring(
        $forceRecoveryStart, $messageSendingSection - $forceRecoveryStart)
    foreach ($requirement in ([ordered]@{
            'capture of the retiring XMLSocket generation' =
                'var\s+retiringSocket\s*:\s*XMLSocket\s*=\s*xmlSocket\s*;';
            'close of the retiring XMLSocket generation' =
                'retiringSocket\.close\s*\(\s*\)\s*;';
            'identity-guarded retirement to null' =
                'if\s*\(\s*xmlSocket\s*===\s*retiringSocket\s*\)\s*xmlSocket\s*=\s*null\s*;';
            'handoff to the unified onSocketClose recovery path' =
                '(?m)^\s*onSocketClose\s*\(\s*\)\s*;\s*$'
        }).GetEnumerator()) {
        if ($forceRecoverySource -notmatch $requirement.Value) {
            throw ("ServerManager forceSocketRecovery source-isolation contract is missing {0}." -f
                $requirement.Key)
        }
    }
    Write-Host (("[INFO] Verified ServerManager XMLSocket source isolation: {0} current-source guards, " +
        'captured generation retirement, and unified onSocketClose handoff.') -f
        $socketSourceGuardCount)

    $focusedRun = @{
        DomainId = 'map-loot'
        TemplateRelativePath = 'scripts/test-runners/map-loot/TestLoader.as.template'
        SuiteFqns = $suites
        SuiteRelativePaths = $suitePaths
        AdditionalAsRelativePaths = @($skill, $server)
        ExpectedTracePatterns = $tracePatterns
        SuccessSummary = "BoxInteractionArbiterTest and $passCount PASS lines"
        TimeoutSeconds = $TimeoutSeconds
        SkipCompile = $SkipCompile
    }

    if ($UseSharedModules -and !$SkipCompile) {
        . (Join-Path $PSScriptRoot 'test-runners/native-module-host.ps1')
        New-Cf7LibraryTestCopy -Project $projectDir -IncludeBootClasses
        $focusedRun.CompileTargetRelativePath = 'scripts/tmp-combat-load-host/TestLoader.xfl'
        $focusedRun.CompileSwfRelativePath = 'scripts/CombatLoadNativeHost.swf'
    }
    & (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') @focusedRun
} finally {
    $lease.ReleaseMutex()
    $lease.Dispose()
}
