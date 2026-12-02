@echo off
chcp 65001 >nul
setlocal
powershell.exe -NoProfile -InputFormat None -ExecutionPolicy Bypass -File "%~dp0setup_compile_env.ps1" -DebugLogOnly
exit /b %ERRORLEVEL%
