#requires -Version 7.2
[CmdletBinding()]
param([string]$CandidateRoot)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$dir = Join-Path $root ('tmp\win10-core-tests\' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $dir | Out-Null
Write-Host "Isolated test directory: $dir"
& (Join-Path $root 'tools\check-runtime-build-env.ps1') -ProjectRoot $root -Mode Validate
if ($LASTEXITCODE) { throw 'Toolchain validation failed' }
$env:CF7_HOST_TEST_SOURCE = Join-Path $PSScriptRoot 'Win10CoreHostTests.cpp'
$cmd = Join-Path $dir 'compile.cmd'
$build = @'
@echo off
setlocal
if defined CF7_VSWHERE_DIR set "PATH=%CF7_VSWHERE_DIR%;%PATH%"
call "%CF7_VCVARS64%" %CF7_WINDOWS_SDK_VERSION% -vcvars_ver=%CF7_MSVC_TOOLS_VERSION% >nul
if errorlevel 1 exit /b 1
cl.exe /nologo /O2 /MT /EHsc /W3 /WX /utf-8 /DUNICODE /D_UNICODE /D_WIN32_WINNT=0x0A00 "%CF7_HOST_TEST_SOURCE%" /Fe:HostTests.exe /link /SUBSYSTEM:CONSOLE
exit /b %errorlevel%
'@
[IO.File]::WriteAllText($cmd, $build, [Text.Encoding]::ASCII)
Push-Location $dir
try { & $cmd; if ($LASTEXITCODE) { throw 'Native test build failed' } }
finally { Pop-Location }
$suite = Join-Path $dir 'HostTests.exe'
& $suite
if ($LASTEXITCODE) { throw 'Host selection contract failed' }
if (!$CandidateRoot) { return }

# Run probes on a private copy; never alter a live runtime or its manifest.
$candidate = (Resolve-Path -LiteralPath $CandidateRoot).Path
$candidateBase = Join-Path $root 'tmp\runtime-candidates\v2\'
if (!$candidate.StartsWith($candidateBase,[StringComparison]::OrdinalIgnoreCase) -or
    !(Test-Path -LiteralPath (Join-Path $candidate 'runtime-build-metadata.v2.json'))) {
    throw 'Pass an isolated v2 candidate'
}
$copy = Join-Path $dir 'private copy'
New-Item -ItemType Directory -Path $copy | Out-Null
$bootstrapName = 'CRAZYFLASHER7MercenaryEmpire.exe'
$baseName = 'CRAZYFLASHER7MercenaryEmpire.Core'
Copy-Item -LiteralPath (Join-Path $candidate 'runtime') -Destination $copy -Recurse
Copy-Item -LiteralPath (Join-Path $candidate $bootstrapName) -Destination $copy
foreach ($file in 'Adobe Flash Player 20.exe','CRAZYFLASHER7MercenaryEmpire.swf','launcher\web\bootstrap.html','crossdomain.xml') {
    $path = Join-Path $copy $file
    New-Item -ItemType Directory -Path (Split-Path -Parent $path) -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $root $file) -Destination $path
}
function Get-Cf7TestCetFlag([string]$Path) {
    $stream = [IO.File]::OpenRead($Path)
    try {
        $pe = [Reflection.PortableExecutable.PEReader]::new($stream)
        try {
            $extended = @($pe.ReadDebugDirectory() | Where-Object { [int]$_.Type -eq 20 })
            if ($extended.Count -ne 1 -or $extended[0].DataSize -lt 2) { throw "Missing extended PE flags: $Path" }
            $stream.Position = $extended[0].DataPointer
            return ($stream.ReadByte() -band 1)
        } finally { $pe.Dispose() }
    } finally { $stream.Dispose() }
}
function Invoke-Cf7TestBootstrap([string]$Argument, [int]$Expected) {
    $info = [Diagnostics.ProcessStartInfo]::new((Join-Path $copy $bootstrapName))
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.WorkingDirectory = $dir
    if ($Argument) { $info.ArgumentList.Add($Argument) }
    # Existing isolated Guardian shutdown probe. No player interaction or saves.
    $info.Environment['CF7_EXITGUARD_PROBE'] = '0'
    $child = [Diagnostics.Process]::Start($info)
    try {
        if (!$child.WaitForExit(90000) -or $child.ExitCode -ne $Expected) {
            throw "Unexpected bootstrap result for '$Argument', expected $Expected"
        }
    } finally { $child.Dispose() }
}
$ordinary = Join-Path $copy "runtime\$baseName.exe"
$compat = Join-Path $copy "runtime\$baseName.Win10.exe"
if ((Get-Cf7TestCetFlag $ordinary) -ne 1 -or (Get-Cf7TestCetFlag $compat) -ne 0) {
    throw 'Expected CET opt-in on the regular host only'
}
Invoke-Cf7TestBootstrap '--verify-only' 0
$log = Join-Path $copy 'logs\bootstrap.log'
if (Select-String -LiteralPath $log -SimpleMatch 'launching Core:' -Quiet) { throw 'Verifier started Core' }
$held = Join-Path $dir 'compat-held.exe'
Move-Item -LiteralPath $compat -Destination $held
try { Invoke-Cf7TestBootstrap '--verify-runtime-only' 2 }
finally { Move-Item -LiteralPath $held -Destination $compat }
Invoke-Cf7TestBootstrap '--verify-runtime-only' 0
& $suite $copy
if ($LASTEXITCODE) { throw 'Both real apphosts must complete the Guardian probe' }
Invoke-Cf7TestBootstrap '' 0
$text = Get-Content -LiteralPath $log -Raw -Encoding UTF8
if ([regex]::Matches($text, 'launching Core:').Count -ne 1 -or
    $text -notmatch 'Core process exited within \d+ ms \(exitCode=0\)') { throw 'Expected a single successful handoff' }
Write-Host 'PASS PE flags, private manifest, missing host rejection and single bootstrap launch'
