#requires -Version 7.2
[CmdletBinding()]
param([string]$CandidateRoot, [string]$EvidenceDirectory)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$dir = Join-Path $root ('tmp\win10-core-tests\' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $dir | Out-Null
Write-Host "Isolated test directory: $dir"
# The strict existing toolchain gate validates bytes; it does not publish.
& (Join-Path $root 'tools\check-runtime-build-env.ps1') -ProjectRoot $root -Mode RuntimePublish
if ($LASTEXITCODE) { throw 'Toolchain validation failed' }
# The SDK can be installed per-user on a hosted runner. Direct apphost probes
# must resolve that verified installation, just as bootstrap runtime detection does.
$env:DOTNET_ROOT_X64 = Split-Path -Parent $env:CF7_DOTNET_EXE
$env:DOTNET_ROOT = $env:DOTNET_ROOT_X64
if ($EvidenceDirectory) {
    $EvidenceDirectory = [IO.Path]::GetFullPath($EvidenceDirectory)
    New-Item -ItemType Directory -Force -Path $EvidenceDirectory | Out-Null
}
$env:CF7_HOST_TEST_SOURCE = Join-Path $PSScriptRoot 'Win10CoreHostTests.cpp'
$env:CF7_HANDOFF_TEST_SOURCE = Join-Path $PSScriptRoot 'CoreStartupHandoffTests.cpp'
$env:CF7_ASSERT_PINNED_TOOLS = Join-Path $root 'launcher\native\assert-pinned-tools.bat'
$cmd = Join-Path $dir 'compile.cmd'
$build = @'
@echo off
setlocal
if defined CF7_VSWHERE_DIR set "PATH=%CF7_VSWHERE_DIR%;%PATH%"
call "%CF7_VCVARS64%" %CF7_WINDOWS_SDK_VERSION% -vcvars_ver=%CF7_MSVC_TOOLS_VERSION% >nul
if errorlevel 1 exit /b 1
call "%CF7_ASSERT_PINNED_TOOLS%"
if errorlevel 1 exit /b 1
cl.exe /nologo /O2 /MT /EHsc /W3 /WX /utf-8 /DUNICODE /D_UNICODE /D_WIN32_WINNT=0x0A00 "%CF7_HOST_TEST_SOURCE%" /Fe:HostTests.exe /link /SUBSYSTEM:CONSOLE
if errorlevel 1 exit /b 1
cl.exe /nologo /O2 /MT /EHsc /W3 /WX /utf-8 "%CF7_HANDOFF_TEST_SOURCE%" /Fe:HandoffTests.exe
exit /b %errorlevel%
'@
[IO.File]::WriteAllText($cmd, $build, [Text.Encoding]::ASCII)
Push-Location $dir
try { & $cmd; if ($LASTEXITCODE) { throw 'Native test build failed' } }
finally { Pop-Location }
$suite = Join-Path $dir 'HostTests.exe'
$logicOutput = @(& $suite 2>&1)
$logicOutput | Write-Host
if ($EvidenceDirectory) { $logicOutput | Set-Content -Encoding utf8 (Join-Path $EvidenceDirectory 'host-logic.log') }
if ($LASTEXITCODE) { throw 'Host selection contract failed' }
$handoffOutput = @(& (Join-Path $dir 'HandoffTests.exe') 2>&1)
$handoffOutput | Write-Host
if ($EvidenceDirectory) { $handoffOutput | Set-Content -Encoding utf8 (Join-Path $EvidenceDirectory 'handoff-logic.log') }
if ($LASTEXITCODE) { throw 'Native/Managed handoff contract failed' }
if (!$CandidateRoot) { return }

# Run probes on a private copy; never alter a live runtime or its manifest.
$candidate = (Resolve-Path -LiteralPath $CandidateRoot).Path
$candidateBase = Join-Path $root 'tmp\runtime-candidates\v2\'
if (!$candidate.StartsWith($candidateBase,[StringComparison]::OrdinalIgnoreCase) -or
    !(Test-Path -LiteralPath (Join-Path $candidate 'runtime-build-metadata.v2.json'))) {
    throw 'Pass an isolated v2 candidate'
}
# A trusted candidate must be checked before any fixture copies are made.
& (Join-Path $root 'tools\verify-runtime-bundle-v2.ps1') -ProjectRoot $root -DeploymentRoot $candidate
if ($LASTEXITCODE) { throw 'Candidate v2 verification failed' }
$copy = Join-Path $dir '隔离 中文路径'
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
function Get-Cf7TestCetRecord([string]$Path) {
    $stream = [IO.File]::OpenRead($Path)
    try {
        $pe = [Reflection.PortableExecutable.PEReader]::new($stream)
        try {
            $extended = @($pe.ReadDebugDirectory() | Where-Object { [int]$_.Type -eq 20 })
            if ($extended.Count -ne 1 -or $extended[0].DataSize -lt 2) { throw "Missing extended PE flags: $Path" }
            $stream.Position = $extended[0].DataPointer
            return @{ offset = $extended[0].DataPointer; enabled = ($stream.ReadByte() -band 1) }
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
$ordinaryCet = Get-Cf7TestCetRecord $ordinary
$compatCet = Get-Cf7TestCetRecord $compat
if ($ordinaryCet.enabled -ne 1 -or $compatCet.enabled -ne 0) {
    throw 'Expected CET opt-in on the regular host only'
}
$ordinaryBytes = [IO.File]::ReadAllBytes($ordinary)
$compatBytes = [IO.File]::ReadAllBytes($compat)
if ($ordinaryBytes.Length -ne $compatBytes.Length -or $ordinaryCet.offset -ne $compatCet.offset) {
    throw 'SDK host layouts differ'
}
$changed = @()
for ($i = 0; $i -lt $ordinaryBytes.Length; $i++) {
    if ($ordinaryBytes[$i] -ne $compatBytes[$i]) { $changed += $i }
}
if ($changed.Count -ne 1 -or $changed[0] -ne $ordinaryCet.offset -or
    ($ordinaryBytes[$changed[0]] -bxor $compatBytes[$changed[0]]) -ne 1) {
    throw 'SDK apphosts must differ only in their CET opt-in bit'
}
$binding = "$baseName.dll" + [char]0
foreach ($bytes in @($ordinaryBytes, $compatBytes)) {
    if (![Text.Encoding]::UTF8.GetString($bytes).Contains($binding)) { throw 'Apphost is not bound to the shared Core.dll' }
}
Invoke-Cf7TestBootstrap '--verify-only' 0
$log = Join-Path $copy 'logs\bootstrap.log'
if (Select-String -LiteralPath $log -SimpleMatch 'launching Core:' -Quiet) { throw 'Verifier started Core' }
$held = Join-Path $dir 'compat-held.exe'
Move-Item -LiteralPath $compat -Destination $held
try { Invoke-Cf7TestBootstrap '--verify-runtime-only' 2 }
finally { Move-Item -LiteralPath $held -Destination $compat }
# Negative fixtures deliberately damage only this disposable copy; hashes and
# the SDK-generated candidate are never rewritten to conceal those changes.
try {
    $damaged = [byte[]]$compatBytes.Clone()
    $damaged[$damaged.Length - 1] = $damaged[$damaged.Length - 1] -bxor 1
    [IO.File]::WriteAllBytes($compat, $damaged)
    Invoke-Cf7TestBootstrap '--verify-runtime-only' 2
} finally { [IO.File]::WriteAllBytes($compat, $compatBytes) }
$extra = Join-Path $copy "runtime\$baseName.Legacy.exe"
try {
    Copy-Item -LiteralPath $ordinary -Destination $extra
    Invoke-Cf7TestBootstrap '--verify-runtime-only' 2
} finally { Remove-Item -LiteralPath $extra -ErrorAction SilentlyContinue }
try {
    Copy-Item -LiteralPath $ordinary -Destination $compat -Force
    Invoke-Cf7TestBootstrap '--verify-runtime-only' 2
} finally { [IO.File]::WriteAllBytes($compat, $compatBytes) }
Invoke-Cf7TestBootstrap '--verify-runtime-only' 0
if (Select-String -LiteralPath $log -SimpleMatch 'launching Core:' -Quiet) { throw 'A verifier counterexample started Core' }
$hostOutput = @(& $suite $copy 2>&1)
$hostOutput | Write-Host
if ($EvidenceDirectory) { $hostOutput | Set-Content -Encoding utf8 (Join-Path $EvidenceDirectory 'candidate-hosts.log') }
if ($LASTEXITCODE) { throw 'Both real apphosts must complete the Guardian probe' }
Invoke-Cf7TestBootstrap '' 0
$text = Get-Content -LiteralPath $log -Raw -Encoding UTF8
if ([regex]::Matches($text, 'launching Core:').Count -ne 1 -or
    $text -notmatch 'Core process exited within \d+ ms \(exitCode=0\)') { throw 'Expected a single successful handoff' }
if ($text -notmatch '\[startup-handoff\] phase=exited-zero childPid=\d+ managedEntered=0 .*gameReady=not-observed') {
    throw 'The exit probe must not be reported as Managed Main or game readiness'
}

# The real consumer guard must reject each exact path. The held process is our
# console fixture, not a game, and exits naturally within a bounded interval.
$consumerRoot = Join-Path $dir 'consumer-root'
New-Item -ItemType Directory -Path (Join-Path $consumerRoot 'runtime') -Force | Out-Null
foreach ($name in "$baseName.exe", "$baseName.Win10.exe") {
    $fixture = Join-Path $consumerRoot "runtime\$name"
    Copy-Item -LiteralPath $suite -Destination $fixture
    $heldProcess = Start-Process -FilePath $fixture -ArgumentList '--hold-consumer' -PassThru
    try {
        $windowsPowerShell = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0'
        $guardInfo = [Diagnostics.ProcessStartInfo]::new((Join-Path $windowsPowerShell 'powershell.exe'))
        $guardInfo.UseShellExecute = $false
        $guardInfo.CreateNoWindow = $true
        $guardInfo.RedirectStandardOutput = $true
        $guardInfo.RedirectStandardError = $true
        # Do not pass PowerShell 7 module paths to this Windows PowerShell child.
        # This affects only our owned guard process, never the runner or machine.
        $guardInfo.Environment['PSModulePath'] = Join-Path $windowsPowerShell 'Modules'
        foreach ($arg in @('-NoProfile','-InputFormat','None','-ExecutionPolicy','Bypass',
                          '-File',(Join-Path $root 'tools\assert-asloader-consumers-idle.ps1'),
                          '-ProjectRoot',$consumerRoot)) { $guardInfo.ArgumentList.Add($arg) }
        $guardProcess = [Diagnostics.Process]::Start($guardInfo)
        try {
            $guardStdout = $guardProcess.StandardOutput.ReadToEndAsync()
            $guardStderr = $guardProcess.StandardError.ReadToEndAsync()
            if (!$guardProcess.WaitForExit(20000)) { throw 'Consumer guard probe timed out' }
            $guardOutput = $guardStdout.GetAwaiter().GetResult() + $guardStderr.GetAwaiter().GetResult()
            $guardExit = $guardProcess.ExitCode
        } finally { $guardProcess.Dispose() }
        if ($guardExit -eq 0 -or $guardOutput -notmatch "PID $($heldProcess.Id) can still read") {
            throw "Consumer guard did not reject the exact held $name fixture"
        }
        if (!$heldProcess.WaitForExit(20000) -or $heldProcess.ExitCode -ne 0) { throw 'Consumer fixture did not exit normally' }
    } finally { $heldProcess.Dispose() }
}
if ($EvidenceDirectory) {
    $metadata = Get-Content -LiteralPath (Join-Path $candidate 'runtime-build-metadata.v2.json') -Raw | ConvertFrom-Json
    [ordered]@{
        sourceCommit = (git -C $root rev-parse HEAD).Trim()
        buildIdentityHash = $metadata.buildIdentityHash
        payloadClosureHash = $metadata.payloadClosureHash
        sdkHostChangedBytes = $changed.Count
        standardCetOptIn = $true
        compatibilityCetOptIn = $false
        sharedAssemblyBinding = "$baseName.dll"
        closureCounterexamples = @('missing-host','same-size-tampering','undeclared-old-host','wrong-host-under-compat-name')
        verifierDidNotLaunch = $true
        singleProbeLaunch = $true
        consumerNamesRejected = @("$baseName.exe", "$baseName.Win10.exe")
        candidateExecuted = 'Guardian exit probes and production Main invalid-option rejection through both apphosts'
        managedHandoffExecuted = $true
        affectedWindows10 = 'NOT_RUN'
        cetEnabledNormalDevice = 'NOT_RUN'
        gameReadySaveReload = 'NOT_RUN'
        promoted = $false
    } | ConvertTo-Json -Depth 5 | Set-Content -Encoding utf8 (Join-Path $EvidenceDirectory 'candidate-probes.json')
    Copy-Item -LiteralPath $log -Destination (Join-Path $EvidenceDirectory 'bootstrap-fixture.log')
}
Write-Host 'PASS SDK host identity, private closure counterexamples, single launch and consumer exclusion'
# Do not leak the deliberately nonzero consumer-guard probe to a script caller.
exit 0
