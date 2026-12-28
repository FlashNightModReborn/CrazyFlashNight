[CmdletBinding()]
param([string]$ProjectRoot,[string]$OutDir,[switch]$BuildOnly)
$ErrorActionPreference='Stop'
chcp.com 65001 | Out-Null
if (!$ProjectRoot) { $ProjectRoot=Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) }
if (!$OutDir) { $OutDir=Join-Path $ProjectRoot 'tmp\dev-hud-link-tests' }
$dest=[IO.Path]::GetFullPath($OutDir)
New-Item -ItemType Directory -Force -Path $dest | Out-Null
. (Join-Path $ProjectRoot 'tools\check-runtime-build-env.ps1') -ProjectRoot $ProjectRoot -Mode Validate
$env:CF7_HUD_TEST_PATH=$PSScriptRoot
$env:CF7_HUD_TEST_OUT=$dest
$build=@'
@echo off
call "%CF7_VCVARS64%" %CF7_WINDOWS_SDK_VERSION% -vcvars_ver=%CF7_MSVC_TOOLS_VERSION% >nul
if errorlevel 1 exit /b 1
pushd "%CF7_HUD_TEST_OUT%"
cl.exe /nologo /EHsc /O2 /W4 /WX /MT /utf-8 /std:c++20 /DUNICODE /D_UNICODE "%CF7_HUD_TEST_PATH%\DevHudSurfaceTest.cpp" "%CF7_HUD_TEST_PATH%\..\world-compositor\CompositionScene.cpp" /FeDevHudSurfaceTest.exe /link d3d11.lib dxgi.lib windowsapp.lib user32.lib gdi32.lib dcomp.lib dwmapi.lib
if errorlevel 1 exit /b 1
popd
exit /b 0
'@
$cmd=Join-Path $dest 'build-hud-surface.cmd'
[IO.File]::WriteAllText($cmd,$build,[Text.UTF8Encoding]::new($false))
& $cmd
if ($LASTEXITCODE -ne 0) { throw 'Developer HUD surface build failed' }
if (!$BuildOnly) {
    & (Join-Path $dest 'DevHudSurfaceTest.exe')
    if ($LASTEXITCODE -ne 0) { throw 'Developer HUD surface test failed' }
}
