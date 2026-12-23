# Qualification uses the ESM loader for browser .js sources. Do not trust the first
# node.exe on PATH or change machine/user configuration to work around an old one.
function Resolve-CfnQualificationNode {
    param([string]$NodePath)
    $candidates = if ($NodePath) {
        (Get-Item -LiteralPath $NodePath -ErrorAction Stop).FullName
    } else {
        Get-Command node.exe -CommandType Application -All -ErrorAction SilentlyContinue |
            Select-Object -ExpandProperty Source -Unique
    }
    foreach ($exe in $candidates) {
        $version = & $exe -p 'process.versions.node'
        if ($LASTEXITCODE -eq 0 -and $version -match '^\d+\.\d+\.\d+$' -and
            [version]$version -ge [version]'22.18.0') {
            Write-Host "CFN-526 Node $version"
            return $exe
        }
    }
    throw 'CFN-526 requires Node.js 22.18+ (tested on 24.24.0). Pass -NodePath <absolute path to node.exe>.'
}
