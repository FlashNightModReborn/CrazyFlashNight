[CmdletBinding()]
param([string]$NativeBuildDirectory,[switch]$Desktop,[switch]$Visible,[switch]$ReuseNative,
      [ValidateRange(60,360)][int]$Frames=240)
$ErrorActionPreference='Stop'
chcp.com 65001 | Out-Null
$root=Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $PSScriptRoot))
if(!$NativeBuildDirectory){$NativeBuildDirectory=Join-Path $root 'tmp\dev-pacing-tests'}
$out=[IO.Path]::GetFullPath($NativeBuildDirectory)
New-Item -ItemType Directory -Path $out -Force | Out-Null
if($Desktop -and !$ReuseNative){
    & (Join-Path $root 'launcher\native\world-compositor\build-dev.ps1') -OutDir $out
    if($LASTEXITCODE){throw 'Native build failed'}
}
. (Join-Path $root 'tools\check-runtime-build-env.ps1') -ProjectRoot $root -Mode Validate
$env:CF7_PACING_TEST_SOURCE=Join-Path $PSScriptRoot 'DevFramePacingTest.cpp'
$env:CF7_PACING_TEST_OUT=$out
$batch=@'
@echo off
call "%CF7_VCVARS64%" %CF7_WINDOWS_SDK_VERSION% -vcvars_ver=%CF7_MSVC_TOOLS_VERSION% >nul
if errorlevel 1 exit /b 1
cl.exe /nologo /EHsc /O2 /W4 /WX /MT /utf-8 /std:c++20 /DUNICODE /D_UNICODE "%CF7_PACING_TEST_SOURCE%" /Fo"%CF7_PACING_TEST_OUT%\DevFramePacingTest.obj" /Fe"%CF7_PACING_TEST_OUT%\DevFramePacingTest.exe" /link d3d11.lib dxgi.lib windowsapp.lib user32.lib gdi32.lib dcomp.lib
exit /b %errorlevel%
'@
$path=Join-Path $out 'build-pacing-test.cmd'
[IO.File]::WriteAllText($path,$batch,[Text.UTF8Encoding]::new($false))
& $path
if($LASTEXITCODE){throw 'Pacing fixture build failed'}
$exe=Join-Path $out 'DevFramePacingTest.exe'
& $exe
if($LASTEXITCODE){throw 'Pacing unit tests failed'}
if($Desktop){
    $log=Join-Path $out ('pacing-'+(Get-Date -Format 'yyyyMMdd-HHmmss')+'.csv')
    $run=@('--desktop',"$Frames")
    if($Visible){$run+='--visible'}
    & $exe @run | Set-Content -LiteralPath $log -Encoding utf8
    if($LASTEXITCODE){Get-Content -LiteralPath $log -Tail 2;throw 'WGC fixture failed'}
    Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $out 'FlashCompositorNative.dll'),$exe,$log
    python (Join-Path $PSScriptRoot 'analyze-dev-frame-pacing.py') $log
    if($LASTEXITCODE){throw 'Pacing data validation failed'}
}
