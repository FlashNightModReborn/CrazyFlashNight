[CmdletBinding()]
param([string]$S0aSource,
    [switch]$AllFollowTests, [switch]$OwnedReadOnlyHost)
$ErrorActionPreference = 'Stop'
if ([string]::IsNullOrWhiteSpace($S0aSource)) {
    $S0aSource = Join-Path $PSScriptRoot 'test-runners/ground-recovery-abba/GroundTargetMotion.s0a.reference'
}
# Original CS6 source and the same Git blob checked out with LF line endings.
$referenceHashes = @('D107C6C30E04890E58A4A4F357BCCA9E1A1524B7D89757DCF0C913C900AA451A',
    '51E5733094BFD9365F06362E31F48D4861DA1858464AB6FC68EE36E60EDAD1CD')
if ($referenceHashes -notcontains (Get-FileHash -LiteralPath $S0aSource).Hash) { throw 'Unexpected S0a reference digest.' }
$dir = '类定义/org/flashNight/arki/spatial/move'
$path = Join-Path $PSScriptRoot "$dir/GroundRecoveryS0aReference.as"
$source = [IO.File]::ReadAllText((Resolve-Path -LiteralPath $S0aSource))
$decl = 'class org.flashNight.arki.spatial.move.GroundTargetMotion {'
if (!$source.Contains($decl)) { throw 'Missing S0a class declaration.' }
$source = $source.Replace($decl, 'class org.flashNight.arki.spatial.move.GroundRecoveryS0aReference {')
$encoding = [Text.UTF8Encoding]::new($true)
$stream = [IO.File]::Open($path,'CreateNew','Write','None')
try {
    $preamble = $encoding.GetPreamble(); $bytes = $encoding.GetBytes($source)
    $stream.Write($preamble,0,$preamble.Length); $stream.Write($bytes,0,$bytes.Length)
} finally { $stream.Dispose() }
$staged = (Get-FileHash -LiteralPath $path).Hash
try {
    $motion = 'org.flashNight.arki.spatial.move.'
    $tests = @($motion + 'GroundRecoveryAbbaTest')
    $patterns = @('(?m)^GroundRecoveryAbbaTest PASS\r?$')
    $domain = 'ground-recovery-abba'
    if ($AllFollowTests) {
        $tests += @(($motion + 'GroundTargetMotionTest'), 'org.flashNight.neur.Server.CombatMotionTelemetryTest', ($motion + 'GroundFollowAssetTest'))
        $patterns += @('(?m)^GroundTargetMotionTest Tests Passed: 1125\r?$', '(?m)^GroundTargetMotionTest Tests Failed: 0\r?$',
            '(?m)^CombatMotionTelemetryTest Tests Passed: 28\r?$', '(?m)^CombatMotionTelemetryTest Tests Failed: 0\r?$',
            '(?m)^GroundFollowAssetTest PASS done\r?$')
        $domain = 'ground-follow-qualification'
    }
    $paths = @($tests | ForEach-Object { 'scripts/类定义/' + $_.Replace('.','/') + '.as' })
    & "$PSScriptRoot/test-runners/run-focused-testloader.ps1" -DomainId $domain `
        -TemplateRelativePath "scripts/test-runners/$domain/TestLoader.as.template" -SuiteRelativePaths $paths `
        -SuiteFqns $tests -ExpectedTracePatterns $patterns -SuccessSummary 'Native death recovery and phase checks' `
        -TimeoutSeconds 660 -AsyncBehaviorTimeoutSeconds 480 -OwnedReadOnlyHost:$OwnedReadOnlyHost
    if ($AllFollowTests) {
        & node "$PSScriptRoot/../tools/cf7-agent/lib/follow-motion-evidence.js" "$PSScriptRoot/flashlog.txt"
        if ($LASTEXITCODE -ne 0) { throw 'Native actions failed the candidate journey assertions.' }
    }
} finally {
    if ((Get-FileHash -LiteralPath $path).Hash -ne $staged) { throw "Reference changed during run. Preserved $path" }
    [IO.File]::Delete($path)
}
