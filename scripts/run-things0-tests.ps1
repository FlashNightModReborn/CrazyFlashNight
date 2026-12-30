[CmdletBinding()]
param(
    [ValidateSet('control','pilot','full','live')][string]$Stage='live',
    [string]$OldParent,
    [ValidateRange(1,3600)][int]$TimeoutSeconds=600
)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
Push-Location -LiteralPath $root
try {
    $mode=if ($Stage -eq 'control'){'base'} elseif ($Stage -eq 'pilot'){'pilot'} else {'full'}
    $prefix="tmp/t0m/$Stage"
    $target='scripts/tmp-things0-native/Things0Check.xfl'
    $movie="$prefix/Things0Check.swf"
    . (Join-Path $PSScriptRoot 'flash-toolchain/host-binding.ps1')
    $guard=Enter-Cf7RunnerPreparation $root
    try {
        & python -B -X utf8 -m tools.things0.host --stage $prefix
        if ($LASTEXITCODE -ne 0){ throw 'Could not prepare things0 native host' }
        # Production RSL + all test classes does not fit reliably inside the 32-bit editor.
        # Use an isolated standalone FP20 process and a fresh loopback-only receipt.
        & (Join-Path $PSScriptRoot 'compile_test.ps1') -Target $target -VerifySwf $movie -PublishOnly -QuitFlashAfterPublish -TimeoutSeconds $TimeoutSeconds
        if ($LASTEXITCODE -ne 0){throw 'Things0 native consumer did not compile'}
        $diag=Get-Content -LiteralPath scripts/compiler_errors.txt -Raw -Encoding UTF8
        if ($diag -notmatch '(?m)^\s*0 (?:个错误|errors), 0 (?:个警告|warnings)\s*$'){throw 'Expected Compiler 0/0'}
        if (Select-String -LiteralPath scripts/compile_output.txt -SimpleMatch 'ASO 32K branch detected'){throw 'Unexpected CS6 32K retry'}
        & node tools/swf-function-sizes.js $movie --max 60000
        if ($LASTEXITCODE -ne 0){throw 'AVM1 function size gate failed'}
    } finally {
        $guard.ReleaseMutex()
        $guard.Dispose()
    }
    & python -B -X utf8 -m tools.things0.player --stage $prefix --movie $movie --mode $mode --output "$prefix/player.json"
    if ($LASTEXITCODE -ne 0){throw 'FP20 shared library test failed'}
    if ($Stage -eq 'live') {
        & python -B -X utf8 -m tools.things0.signals --stage $prefix --movie $movie --output "$prefix/signals"
        if ($LASTEXITCODE -ne 0){throw 'FP20 audio or wardrobe regression'}
    }
    if ($OldParent) {
        & python -B -X utf8 -m tools.things0.player --stage $prefix --movie $movie --mode negative --old-parent $OldParent --output "$prefix/negative.json"
        if ($LASTEXITCODE -ne 0){throw 'FP20 negative control failed'}
    }
} finally {Pop-Location}
