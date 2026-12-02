[CmdletBinding()]
param(
    [string]$Profile = 'tools/weapon-animation/profiles/qjz171.json',
    [string]$PythonExe = 'python',
    [ValidateRange(1, 3600)][int]$TimeoutSeconds = 180
)

chcp.com 65001 | Out-Null
$ErrorActionPreference = 'Stop'
$waRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$waProfilePath = [System.IO.Path]::GetFullPath((Join-Path $waRoot $Profile))
if (-not $waProfilePath.StartsWith($waRoot + '\', [System.StringComparison]::OrdinalIgnoreCase)) { throw 'Profile 路径越界。' }
$waProfile = Get-Content -LiteralPath $waProfilePath -Raw -Encoding UTF8 | ConvertFrom-Json
$waRun = [Guid]::NewGuid().ToString('N')
$waRelativeOut = 'tmp/weapon-animation/native/' + $waRun
$waOut = Join-Path $waRoot $waRelativeOut
. (Join-Path $waRoot 'scripts/flash-toolchain/host-binding.ps1')
$waLease = Enter-Cf7AssetAuthoring $waRoot
Push-Location $waRoot
try {
    & $PythonExe -X utf8 -B tools/weapon-animation/xfl_recoil.py emit-probe --profile $Profile --output-dir $waRelativeOut
    if ($LASTEXITCODE -ne 0) { throw '无法生成原生校验输入。' }
    $probe = Get-Content -LiteralPath (Join-Path $waOut 'native-probe.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    $table = [Collections.Generic.List[string]]::new()
    $table.Add('CF7_ANIMATION_1')
    $table.Add([Uri]::EscapeDataString($probe.symbol))
    $table.Add([string]$probe.frameCount)
    for ($frame=0; $frame -lt $probe.frames.Count; $frame++) {
        foreach ($part in $probe.frames[$frame].PSObject.Properties) {
            $row = @([string]$frame,[Uri]::EscapeDataString($part.Name))
            foreach ($key in @('a','b','c','d','tx','ty')) {
                $row += ([double]$part.Value.$key).ToString('R',[Globalization.CultureInfo]::InvariantCulture)
            }
            $table.Add(($row -join "`t"))
        }
    }
    [IO.File]::WriteAllText((Join-Path $waOut 'native-input.txt'),($table -join "`n"),[Text.UTF8Encoding]::new($false))
    $waSwf = $waProfile.swf
    if ([string]::IsNullOrWhiteSpace($waSwf)) { throw 'Profile 必须声明现役 SWF 输出路径。' }
    & (Join-Path $waRoot 'scripts/compile_test.ps1') -Target $waProfile.xfl -PublishOnly -VerifySwf $waSwf -NativeCheck weapon-animation -NativeCheckRun $waRun -TimeoutSeconds $TimeoutSeconds
    $waExit = $LASTEXITCODE
    foreach ($waName in @('compiler_errors.txt', 'compile_output.txt')) {
        if (Test-Path -LiteralPath ('scripts/' + $waName)) {
            Copy-Item -LiteralPath ('scripts/' + $waName) -Destination (Join-Path $waOut $waName)
        }
    }
    if ($waExit -ne 0) { throw ('CS6 发布失败，证据：' + $waOut) }
    & $PythonExe -X utf8 -B tools/weapon-animation/xfl_recoil.py build --profile $Profile --check
    if ($LASTEXITCODE -ne 0) { throw 'CS6 写回与 profile 存在语义差异，先审查。' }
    Write-Host ('[OK] 原生保存、逐帧矩阵及发布门通过：' + $waOut)
} finally {
    Pop-Location
    Exit-Cf7AssetAuthoring $waLease
}
