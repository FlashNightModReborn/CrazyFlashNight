function Get-Cf7NativeCheckPlan {
    param([string]$Name,[string]$RunId,[string]$ProjectRoot,$Target)
    if ($RunId -cnotmatch '^[0-9a-f]{32}$') { throw 'INVALID_NATIVE_CHECK_RUN' }
    $manifestPath = Join-Path $ProjectRoot 'scripts/flash-toolchain/native-checks.tsv'
    $rows = @(Import-Csv -LiteralPath $manifestPath -Delimiter "`t" -Encoding UTF8 | Where-Object name -ceq $Name)
    $check = $rows | Select-Object -First 1
    if ($rows.Count -ne 1 -or $Name -cnotin @('weapon-animation','ak47-fire-kylin-assets') -or
        $Target.RequestedMode -ne 'publish' -or $Target.Boundary -ne 'repository' -or $Target.Kind -ne 'exact_file' -or
        $Target.CanonicalPath -ine (Get-Cf7CompilePath $check.xfl $ProjectRoot) -or
        $Target.ExpectedOutputPath -ine (Get-Cf7CompilePath $check.swf $ProjectRoot -AllowMissing)) {
        throw 'NATIVE_CHECK_TARGET_MISMATCH'
    }
    $directory = Get-Cf7CompilePath ($check.runPrefix + $RunId) $ProjectRoot
    $scriptFile = Get-Cf7CompilePath ("tools/$Name/native_check.jsfl") $ProjectRoot
    $inputFile = Get-Cf7CompilePath (Join-Path $directory 'native-input.txt') $ProjectRoot
    $reportPath = Get-Cf7CompilePath (Join-Path $directory $check.report) $ProjectRoot -AllowMissing
    if ([IO.File]::Exists($reportPath) -or -not [IO.File]::Exists($inputFile)) { throw 'NATIVE_CHECK_REQUIRES_FRESH_RUN' }
    $hasher = [Security.Cryptography.SHA256]::Create()
    try {
        $bytes = [Text.Encoding]::UTF8.GetBytes([IO.File]::ReadAllText($scriptFile).Replace("`r`n","`n"))
        $digest = [BitConverter]::ToString($hasher.ComputeHash($bytes)).Replace('-','')
    } finally { $hasher.Dispose() }
    if ($digest -ine $check.sha256LF) { throw "NATIVE_CHECK_SOURCE_CHANGED: $Name" }
    [pscustomobject]@{Name=$Name; RunId=$RunId; Script=$scriptFile; Input=$inputFile; Manifest=$manifestPath; Report=$reportPath}
}
