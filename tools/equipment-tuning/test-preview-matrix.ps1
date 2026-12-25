param(
    [Parameter(Mandatory)][string]$HarnessResult,
    [Parameter(Mandatory)][string]$OutputDirectory
)
$ErrorActionPreference = 'Stop'
$formatter = Get-Content -Raw launcher/src/Guardian/AuthorityLogFormatter.cs
$adapter = @'
public static class TuningProjection {
    public static string Format(string json) {
        string line;
        if (!CF7Launcher.Guardian.AuthorityLogFormatter.TryFormatEquipmentTuningDebug(json, out line))
            throw new InvalidOperationException("diagnostic was not projected");
        return line;
    }
}
'@
$refs = (Get-ChildItem "$PSHOME/ref/*.dll").FullName + "$PSHOME/Newtonsoft.Json.dll"
# pwsh ships its own Newtonsoft.Json built against an earlier System.Runtime.
Add-Type -TypeDefinition ($formatter + [Environment]::NewLine + $adapter) -ReferencedAssemblies $refs -CompilerOptions '/nowarn:1701'
$result = Get-Content -Raw -LiteralPath $HarnessResult | ConvertFrom-Json
$projected = foreach ($run in $result.runs) {
  $sample = ($run.checks | Where-Object name -Like 'first snapshot labels*').detail | ConvertFrom-Json
  if ($sample.Count -ne 5) { throw "missing Edge origin sample" }
  $lines = foreach ($event in $sample) {
    [TuningProjection]::Format(($event | ConvertTo-Json -Depth 12 -Compress))
  }
  [pscustomobject]@{ tuple = $sample[0].intentKey; lines = $lines }
}
$env:CF7_TUNING_PROJECTION = Join-Path $OutputDirectory "projected.json"
$projected | ConvertTo-Json -Depth 8 | Set-Content -Encoding utf8NoBOM $env:CF7_TUNING_PROJECTION
$matrix = foreach ($run in $result.runs) {
    foreach ($sample in $run.originSamples) {
        foreach ($event in $sample.records) {
            if ($event.type -eq 'debug') {
                $line = [TuningProjection]::Format(($event | ConvertTo-Json -Depth 14 -Compress))
                $event | Add-Member -MemberType NoteProperty -Name formatted -Value $line
            }
        }
    }
    [pscustomobject]@{ viewport = $run.viewport; originSamples = $run.originSamples }
}
$env:CF7_TUNING_MATRIX = Join-Path $OutputDirectory "tuning-matrix.json"
$matrix | ConvertTo-Json -Depth 18 | Set-Content -Encoding utf8NoBOM $env:CF7_TUNING_MATRIX
node --test --test-reporter=tap tools/equipment-tuning/preview-origin.test.js tools/equipment-tuning/preview-matrix.test.js
exit $LASTEXITCODE
