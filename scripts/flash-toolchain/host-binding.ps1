# Python callers may inherit PowerShell 7's module path before Windows PowerShell's.
# Load the implementation shipped with the running Desktop engine.
if ($PSVersionTable.PSEdition -eq 'Desktop') {
    Import-Module (Join-Path $PSHOME 'Modules/Microsoft.PowerShell.Utility/Microsoft.PowerShell.Utility.psd1') -ErrorAction Stop
}

function Get-Cf7CompileMutexName {
    param([string]$ProjectRoot)
    $key = [IO.Path]::GetFullPath($ProjectRoot).TrimEnd('\').ToUpperInvariant()
    $hash = [Security.Cryptography.SHA256]::Create()
    try { $id = [BitConverter]::ToString($hash.ComputeHash([Text.Encoding]::UTF8.GetBytes($key))).Replace('-','').Substring(0,24) }
    finally { $hash.Dispose() }
    return 'Local\CF7_FlashCompile_' + $id
}

function Get-Cf7FlashImagePath {
    param([Parameter(Mandatory=$true)]$Process)
    $path = $Process.Path
    if ($path) { return $path }
    # The interactive CS6 task can have higher integrity than the caller. Only
    # query its image and creation time. Both must describe the same live process.
    if (-not ('Cf7FlashImageQuery' -as [type])) {
        Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
public static class Cf7FlashImageQuery {
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern IntPtr OpenProcess(uint access, bool inherit, int id);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool GetProcessTimes(IntPtr process, out long created, out long exited, out long kernel, out long user);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern bool QueryFullProcessImageName(IntPtr process, uint flags, StringBuilder image, ref uint length);
    [DllImport("kernel32.dll")]
    static extern bool CloseHandle(IntPtr process);
    public static string Read(int id, long expectedCreation) {
        IntPtr handle = OpenProcess(0x1000, false, id);
        if (handle == IntPtr.Zero) throw new Win32Exception(Marshal.GetLastWin32Error());
        try {
            long created, exited, kernel, user;
            if (!GetProcessTimes(handle, out created, out exited, out kernel, out user))
                throw new Win32Exception(Marshal.GetLastWin32Error());
            if (created != expectedCreation) throw new InvalidOperationException("CS6 process identity changed");
            var path = new StringBuilder(32768);
            uint length = (uint)path.Capacity;
            if (!QueryFullProcessImageName(handle, 0, path, ref length) || length == 0)
                throw new Win32Exception(Marshal.GetLastWin32Error());
            return path.ToString();
        } finally { CloseHandle(handle); }
    }
}
'@
    }
    return [Cf7FlashImageQuery]::Read($Process.Id, $Process.StartTime.ToUniversalTime().ToFileTimeUtc())
}

function Get-Cf7EditorEpoch {
    param([Parameter(Mandatory=$true)]$Editor)
    return '{0}-{1}-{2}' -f $Editor.Id,$Editor.StartTime.ToUniversalTime().ToFileTimeUtc(),[int]$Editor.SessionId
}

function Get-Cf7LockWaitSeconds {
    param([int]$DefaultSeconds = 300)
    $raw = [string]$env:CF7_FLASH_LOCK_WAIT_SECONDS
    if (-not [string]::IsNullOrWhiteSpace($raw)) {
        $parsed = 0
        if ([int]::TryParse($raw.Trim(), [ref]$parsed) -and $parsed -ge 0 -and $parsed -le 3600) {
            return $parsed
        }
    }
    return $DefaultSeconds
}

function Get-Cf7TestLoaderMinTimeoutSeconds {
    param([int]$DefaultSeconds = 1200)
    $raw = [string]$env:CF7_TESTLOADER_MIN_TIMEOUT_SECONDS
    if (-not [string]::IsNullOrWhiteSpace($raw)) {
        $parsed = 0
        if ([int]::TryParse($raw.Trim(), [ref]$parsed) -and $parsed -ge 0 -and $parsed -le 3600) {
            return $parsed
        }
    }
    return $DefaultSeconds
}

function Resolve-Cf7Python {
    param(
        [switch]$Optional,
        [string]$LocalAppDataRoot = $env:LOCALAPPDATA,
        [string]$UserProfileRoot = $env:USERPROFILE,
        [string]$ProgramFilesRoot = $env:ProgramFiles,
        [string]$ProgramFilesX86Root = ${env:ProgramFiles(x86)},
        [string]$OverridePath = $env:CF7_PYTHON_EXE,
        [switch]$SkipSystemLookup
    )
    $seen = @{}
    $tryCandidate = {
        param([string]$Candidate)
        if ([string]::IsNullOrWhiteSpace($Candidate)) { return $null }
        $trimmed = $Candidate.Trim().Trim('"')
        if ([string]::IsNullOrWhiteSpace($trimmed) -or $trimmed -like '*Microsoft\WindowsApps*') { return $null }
        try { $full = [IO.Path]::GetFullPath($trimmed) } catch { return $null }
        $key = $full.ToLowerInvariant()
        if ($seen[$key]) { return $null }
        $seen[$key] = $true
        if ([IO.File]::Exists($full)) { return $full }
        return $null
    }

    $found = & $tryCandidate $OverridePath
    if ($found) { return $found }

    if (-not $SkipSystemLookup) {
        foreach ($cmdName in @('python','python3')) {
            $cmd = Get-Command $cmdName -ErrorAction SilentlyContinue
            if ($cmd) {
                $found = & $tryCandidate ([string]$cmd.Source)
                if ($found) { return $found }
            }
        }
    }

    if (-not [string]::IsNullOrWhiteSpace($LocalAppDataRoot)) {
        $localPyRoot = Join-Path $LocalAppDataRoot 'Programs\Python'
        if (Test-Path -LiteralPath $localPyRoot -PathType Container) {
            $localDirs = @(Get-ChildItem -LiteralPath $localPyRoot -Directory -ErrorAction SilentlyContinue |
                Where-Object { $_.Name -match '^Python(\d+)$' } |
                Sort-Object -Property @{ Expression = { [int]([regex]::Match($_.Name, '^Python(\d+)$').Groups[1].Value) }; Descending = $true }, @{ Expression = { $_.Name }; Descending = $true })
            foreach ($dir in $localDirs) {
                $found = & $tryCandidate (Join-Path $dir.FullName 'python.exe')
                if ($found) { return $found }
            }
        }
    }

    if (-not [string]::IsNullOrWhiteSpace($UserProfileRoot)) {
        $wbVersions = Join-Path $UserProfileRoot '.workbuddy\binaries\python\versions'
        if (Test-Path -LiteralPath $wbVersions -PathType Container) {
            $wbDirs = @(Get-ChildItem -LiteralPath $wbVersions -Directory -ErrorAction SilentlyContinue |
                Sort-Object -Property Name -Descending)
            foreach ($dir in $wbDirs) {
                $found = & $tryCandidate (Join-Path $dir.FullName 'python.exe')
                if ($found) { return $found }
            }
        }
    }

    foreach ($pfRoot in @($ProgramFilesRoot, $ProgramFilesX86Root)) {
        if ([string]::IsNullOrWhiteSpace($pfRoot) -or -not (Test-Path -LiteralPath $pfRoot -PathType Container)) { continue }
        $pfDirs = @(Get-ChildItem -LiteralPath $pfRoot -Directory -ErrorAction SilentlyContinue |
            Where-Object { $_.Name -match '^Python(\d+)$' } |
            Sort-Object -Property @{ Expression = { [int]([regex]::Match($_.Name, '^Python(\d+)$').Groups[1].Value) }; Descending = $true }, @{ Expression = { $_.Name }; Descending = $true })
        foreach ($dir in $pfDirs) {
            $found = & $tryCandidate (Join-Path $dir.FullName 'python.exe')
            if ($found) { return $found }
        }
    }

    if (-not $SkipSystemLookup) {
        foreach ($scope in @('User','Machine')) {
            $regPath = ''
            try { $regPath = [string][Environment]::GetEnvironmentVariable('Path', $scope) } catch {}
            if ([string]::IsNullOrWhiteSpace($regPath)) { continue }
            foreach ($entry in ($regPath -split ';')) {
                $trimmedEntry = $entry.Trim().Trim('"')
                if ([string]::IsNullOrWhiteSpace($trimmedEntry) -or $trimmedEntry -like '*Microsoft\WindowsApps*') { continue }
                $found = & $tryCandidate (Join-Path $trimmedEntry 'python.exe')
                if ($found) { return $found }
            }
        }

        $pyLaunchers = @()
        if (-not [string]::IsNullOrWhiteSpace($LocalAppDataRoot)) {
            $pyLaunchers += Join-Path $LocalAppDataRoot 'Programs\Python\Launcher\py.exe'
        }
        if (-not [string]::IsNullOrWhiteSpace($env:WINDIR)) {
            $pyLaunchers += Join-Path $env:WINDIR 'py.exe'
        }
        $pyCmd = Get-Command py -ErrorAction SilentlyContinue
        if ($pyCmd) { $pyLaunchers += [string]$pyCmd.Source }
        foreach ($launcher in $pyLaunchers) {
            if ([string]::IsNullOrWhiteSpace($launcher) -or -not [IO.File]::Exists($launcher)) { continue }
            try {
                $resolved = (& $launcher -3 -c "import sys; print(sys.executable)" 2>$null | Select-Object -First 1)
                if ($LASTEXITCODE -eq 0) {
                    $found = & $tryCandidate ([string]$resolved)
                    if ($found) { return $found }
                }
            } catch {}
        }
    }

    if ($Optional) { return $null }
    throw 'PYTHON_NOT_FOUND: no usable python interpreter found (checked CF7_PYTHON_EXE, PATH, LOCALAPPDATA\Programs\Python, .workbuddy, ProgramFiles, registry Path, and py launcher).'
}

function Get-Cf7HostLedgerDirectory {
    param(
        [Parameter(Mandatory=$true)][string]$ScriptsDirectory,
        [Parameter(Mandatory=$true)][string]$Epoch,
        [string]$CommandsDirectory = ''
    )
    if (-not [string]::IsNullOrWhiteSpace($CommandsDirectory) -and (Test-Path -LiteralPath $CommandsDirectory -PathType Container)) {
        return Join-Path $CommandsDirectory ('cf7-hosts\' + $Epoch)
    }
    $project = Split-Path -Parent $ScriptsDirectory
    return Join-Path $project ('tmp\flash-toolchain\hosts\' + $Epoch)
}

function Get-Cf7ActiveLockMetadataPath {
    param([string]$CommandsDirectory = '')
    if (-not [string]::IsNullOrWhiteSpace($CommandsDirectory) -and (Test-Path -LiteralPath $CommandsDirectory -PathType Container)) {
        return Join-Path $CommandsDirectory 'cf7-hosts\active-lock.json'
    }
    $cfgBase = Join-Path $env:LOCALAPPDATA 'Adobe\Flash CS6'
    if (Test-Path -LiteralPath $cfgBase -PathType Container) {
        foreach ($lang in @('zh_CN','en_US')) {
            $dir = Join-Path $cfgBase ($lang + '\Configuration\Commands')
            if (Test-Path -LiteralPath $dir -PathType Container) {
                return Join-Path $dir 'cf7-hosts\active-lock.json'
            }
        }
        $first = Get-ChildItem -LiteralPath $cfgBase -Directory -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($first) {
            $dir = Join-Path $first.FullName 'Configuration\Commands'
            if (Test-Path -LiteralPath $dir -PathType Container) {
                return Join-Path $dir 'cf7-hosts\active-lock.json'
            }
        }
    }
    return $null
}

function Write-Cf7ActiveLockMetadata {
    param(
        [string]$ProjectRoot,
        [string]$Operation,
        [string]$CommandsDirectory = ''
    )
    $metaPath = Get-Cf7ActiveLockMetadataPath -CommandsDirectory $CommandsDirectory
    if (-not $metaPath) { return $null }
    try {
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($metaPath))
        $record = [ordered]@{
            pid = $PID
            startedUtc = [DateTime]::UtcNow.ToString('o')
            projectRoot = $ProjectRoot
            operation = $Operation
        } | ConvertTo-Json -Compress
        [IO.File]::WriteAllText($metaPath, $record, [Text.UTF8Encoding]::new($false))
        return $metaPath
    } catch { return $null }
}

function Clear-Cf7ActiveLockMetadata {
    param([string]$MetadataPath)
    if ([string]::IsNullOrWhiteSpace($MetadataPath)) { return }
    try {
        if ([IO.File]::Exists($MetadataPath)) {
            $content = [IO.File]::ReadAllText($MetadataPath, [Text.UTF8Encoding]::new($false))
            $parsed = $content | ConvertFrom-Json
            if ([int]$parsed.pid -eq $PID) {
                [IO.File]::Delete($MetadataPath)
            }
        }
    } catch {}
}

function Open-Cf7EditorEpoch {
    param([string]$ScriptsDirectory,$Editor,[string]$ExpectedImage,[string]$CommandsDirectory = '')
    if ((Get-Cf7FlashImagePath $Editor) -ine $ExpectedImage -or
        [int]$Editor.SessionId -ne [Diagnostics.Process]::GetCurrentProcess().SessionId) {
        throw 'CS6 host image or interactive session changed.'
    }
    $epoch = Get-Cf7EditorEpoch $Editor
    $directory = Get-Cf7HostLedgerDirectory -ScriptsDirectory $ScriptsDirectory -Epoch $epoch -CommandsDirectory $CommandsDirectory
    [void][IO.Directory]::CreateDirectory($directory)
    return $epoch
}

function Confirm-Cf7EditorReady {
    param(
        [string]$ScriptsDirectory,
        [string]$Epoch,
        [switch]$RequireEmpty,
        [string]$CommandsDirectory = '',
        [int]$TimeoutSeconds = 120,
        [int]$ProbeIntervalMs = 8000,
        [int]$MaxAttempts = 12
    )
    $path = Join-Path $ScriptsDirectory 'testplayer_control.cfg'
    $receipt = Join-Path $ScriptsDirectory 'testplayer_control.receipt'
    foreach ($file in @('compile_target.cfg','compile_mode.cfg','compile_quit_after_publish.cfg','compile_reopen.marker')) {
        if ([IO.File]::Exists((Join-Path $ScriptsDirectory $file))) { throw "Pending instruction blocks readiness probe: $file" }
    }
    $nonce = [Guid]::NewGuid().ToString('N')
    $editorPid = [int]($Epoch.Split('-')[0])
    $body = if ($RequireEmpty) { "probe_compile_host`n$nonce`n$Epoch`ncold" } else { "probe_compile_host`n$nonce`n$Epoch" }
    $stream = [IO.File]::Open($path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::Read)
    try { $bytes=[Text.Encoding]::UTF8.GetBytes($body); $stream.Write($bytes,0,$bytes.Length); $stream.Flush($true) }
    finally { $stream.Dispose() }
    try {
        $timer = [Diagnostics.Stopwatch]::StartNew()
        $next = 0
        $attempts = 0
        $sleepMs = [Math]::Min(250, [Math]::Max(25, [int]($ProbeIntervalMs / 2)))
        while ($timer.Elapsed.TotalSeconds -lt $TimeoutSeconds) {
            $current = @(Get-Process -Name Flash -ErrorAction SilentlyContinue)
            # CompileTriggerTask briefly starts a second Flash.exe to deliver the
            # command. The original editor must survive and be alone at acceptance.
            $original = @($current | Where-Object Id -eq $editorPid)
            if ($original.Count -ne 1 -or (Get-Cf7EditorEpoch $original[0]) -cne $Epoch) { throw 'CS6 changed during readiness observation.' }
            $taskReady = (Get-ScheduledTask -TaskPath '\' -TaskName CompileTriggerTask -ErrorAction Stop).State -eq 'Ready'
            if ($taskReady -and $current.Count -eq 1 -and [IO.File]::Exists($receipt)) {
                $reply = [IO.File]::ReadAllText($receipt)
                $pattern = '^' + $nonce + '\nprobe=ready\nhost=' + [Regex]::Escape($Epoch) + '\ndocuments=(\d+)(?:\n[^\r\n]*)*$'
                if ($reply -cmatch $pattern) {
                    $documents = [int]$Matches[1]
                    $hostDir = Get-Cf7HostLedgerDirectory -ScriptsDirectory $ScriptsDirectory -Epoch $Epoch -CommandsDirectory $CommandsDirectory
                    [void][IO.Directory]::CreateDirectory($hostDir)
                    $record = Join-Path $hostDir ("ready-$nonce.txt")
                    [IO.File]::WriteAllText($record,$reply,[Text.UTF8Encoding]::new($false))
                    if ($RequireEmpty -and $documents) { throw 'The cold editor already contains a document.' }
                    Write-Host ("[OK] CS6 native readiness acknowledged (attempts={0}, documents={1})" -f $attempts,$documents)
                    return
                }
            }
            if ($taskReady -and $current.Count -eq 1 -and $attempts -lt $MaxAttempts -and $timer.ElapsedMilliseconds -ge $next) {
                Start-ScheduledTask -TaskName CompileTriggerTask -TaskPath '\' -ErrorAction Stop
                $attempts++
                $next = $timer.ElapsedMilliseconds + $ProbeIntervalMs
            }
            Start-Sleep -Milliseconds $sleepMs
        }
        throw 'CS6_READINESS_TIMEOUT: the editor did not acknowledge the passive probe before dispatch.'
    } finally {
        if (-not [IO.File]::Exists($path) -or [IO.File]::ReadAllText($path) -cne $body) { throw 'Readiness probe ownership changed.' }
        [IO.File]::Delete($path)
    }
}

function Test-Cf7CompileParent {
    param([int]$OwnerPid,[switch]$ModuleChild)
    if ($PSVersionTable.PSEdition -eq 'Desktop') {
        Import-Module (Join-Path $PSHOME 'Modules/CimCmdlets/CimCmdlets.psd1') -ErrorAction Stop
    }
    $item = Get-CimInstance Win32_Process -Filter ("ProcessId={0}" -f $PID) -ErrorAction Stop
    $limit = if ($ModuleChild) { 2 } else { 1 }
    for ($i=0; $i -lt $limit; $i++) {
        $parent = Get-CimInstance Win32_Process -Filter ("ProcessId={0}" -f [int]$item.ParentProcessId) -ErrorAction Stop
        if (-not $parent -or -not $parent.CreationDate -or $parent.CreationDate -gt $item.CreationDate) { return $false }
        if ($parent.ProcessId -eq $OwnerPid) { return $true }
        if (-not $ModuleChild -or $parent.Name -notmatch '^python(?:w|[0-9.]+)?\.exe$') { return $false }
        $item = $parent
    }
    return $false
}

function Assert-Cf7TaskPrincipal {
    param($Task)
    $account = [string]$Task.Principal.UserId
    if (-not $account) { throw "UNKNOWN_TASK_OWNER: $($Task.TaskName)" }
    $sid = if ($account -match '^S-1-') { $account } else {
        ([Security.Principal.NTAccount]::new($account)).Translate([Security.Principal.SecurityIdentifier]).Value
    }
    if ($sid -ne [Security.Principal.WindowsIdentity]::GetCurrent().User.Value) { throw "FOREIGN_TASK_OWNER: $($Task.TaskName)" }
}

function Enter-Cf7HostMutex {
    param(
        [string]$Name,
        [string]$ProjectRoot,
        [int]$WaitSeconds = 0,
        [string]$CommandsDirectory = ''
    )
    $mutex = [Threading.Mutex]::new($false,$Name)
    try {
        $held = $false
        $announced = $false
        $deadline = if ($WaitSeconds -gt 0) { [DateTime]::UtcNow.AddSeconds($WaitSeconds) } else { [DateTime]::UtcNow }
        do {
            $sliceMs = if ($WaitSeconds -le 0) { 0 } else {
                $remMs = [int][Math]::Ceiling(($deadline - [DateTime]::UtcNow).TotalMilliseconds)
                if ($remMs -le 0) { 0 } else { [Math]::Min(1000, $remMs) }
            }
            try { $held = $mutex.WaitOne($sliceMs) }
            catch [Threading.AbandonedMutexException] {
                try {
                    if ($ProjectRoot) {
                        $path = Join-Path $ProjectRoot 'scripts/compile_state_uncertain.marker'
                        if (-not [IO.File]::Exists($path)) {
                            $file = [IO.File]::Open($path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::Read)
                            try {
                                $bytes = [Text.Encoding]::UTF8.GetBytes("Abandoned Flash host mutex: $Name")
                                $file.Write($bytes,0,$bytes.Length)
                                $file.Flush($true)
                            } finally { $file.Dispose() }
                        }
                    }
                } finally { $mutex.ReleaseMutex() }
                throw "ABANDONED_HOST_LOCK: $Name. Inspect the bound worktree and Flash host."
            }
            if ($held) { break }
            if ($WaitSeconds -gt 0 -and -not $announced) {
                $announced = $true
                $holderInfo = ''
                $metaPath = Get-Cf7ActiveLockMetadataPath -CommandsDirectory $CommandsDirectory
                if ($metaPath -and [IO.File]::Exists($metaPath)) {
                    try {
                        $meta = [IO.File]::ReadAllText($metaPath, [Text.UTF8Encoding]::new($false)) | ConvertFrom-Json
                        if ($meta.pid) {
                            $holderInfo = " (当前持锁 PID=$($meta.pid), op=$($meta.operation), root=$($meta.projectRoot))"
                        }
                    } catch {}
                }
                Write-Host ("[INFO] 本机 Flash CS6 编译队列忙碌 [{0}]{1}；自动排队等待，上限 {2}s..." -f $Name, $holderInfo, $WaitSeconds)
            }
        } while ($WaitSeconds -gt 0 -and [DateTime]::UtcNow -lt $deadline)
        if (-not $held) {
            if ($WaitSeconds -gt 0) { throw "HOST_BUSY: $Name (waited ${WaitSeconds}s)" }
            throw "HOST_BUSY: $Name"
        }
        return $mutex
    } catch { $mutex.Dispose(); throw }
}

function Enter-Cf7RunnerPreparation {
    param([string]$ProjectRoot, [int]$WaitSeconds = -1)
    # Focused runners are invoked on this same PowerShell thread and may reenter
    # their existing repository mutex. A competing process queues cleanly up to WaitSeconds.
    $effectiveWait = if ($WaitSeconds -ge 0) { $WaitSeconds } else { Get-Cf7LockWaitSeconds -DefaultSeconds 300 }
    $mutex = Enter-Cf7HostMutex (Get-Cf7CompileMutexName $ProjectRoot) $ProjectRoot -WaitSeconds $effectiveWait
    try {
        Assert-Cf7FontAdmission $ProjectRoot
        foreach ($rel in @('scripts/compile_state_uncertain.marker','scripts/testloader_scratch_inflight.marker',
                'scripts/testhost_ownership.marker','scripts/testplayer_control.cfg','tmp/asloader-artifact-set/pending.json')) {
            if (Test-Path -LiteralPath (Join-Path $ProjectRoot $rel) -ErrorAction Stop) { throw "PREPARATION_BLOCKED: $rel" }
        }
        return $mutex
    } catch { $mutex.ReleaseMutex(); $mutex.Dispose(); throw }
}

function Assert-Cf7FontAdmission {
    param([string]$ProjectRoot)
    $p = Join-Path $ProjectRoot 'tmp/tonghe-gold/font-lease.json'
    if (-not [IO.File]::Exists($p)) { return }
    $record = [IO.File]::ReadAllText($p) | ConvertFrom-Json
    $owner = Get-Variable -Name cf7FontLeaseId -ValueOnly -ErrorAction SilentlyContinue
    if (-not $owner -or $record.id -cne $owner -or $record.root -ine $ProjectRoot -or $record.ownerPid -ne $PID -or
        $record.ownerBirth -cne [Diagnostics.Process]::GetCurrentProcess().StartTime.ToUniversalTime().Ticks.ToString() -or
        $record.phase -cne 'dispatch') { throw "FONT_LEASE_UNRESOLVED: $p" }
}

function Open-Cf7NativeBinding {
    param([string]$ProjectRoot)
    Assert-Cf7FontAdmission $ProjectRoot
    $files = [Collections.Generic.List[IO.FileStream]]::new()
    try {
        $trigger = Get-ScheduledTask -TaskName CompileTriggerTask -TaskPath '\' -ErrorAction Stop
        $editor = Get-ScheduledTask -TaskName FlashCS6Task -TaskPath '\' -ErrorAction Stop
        Assert-Cf7TaskPrincipal $trigger
        Assert-Cf7TaskPrincipal $editor
        if ($trigger.State -ne 'Ready' -or $trigger.Actions.Count -ne 1 -or $editor.Actions.Count -ne 1 -or
            $trigger.Actions[0].Execute -ine $editor.Actions[0].Execute -or
            [IO.Path]::GetFileName($editor.Actions[0].Execute) -ine 'Flash.exe' -or
            -not (Test-Path -LiteralPath $editor.Actions[0].Execute -PathType Leaf) -or
            $trigger.Actions[0].Arguments -notmatch '^"([^"]+\\cf7_compile_loader\.jsfl)"$') {
            throw 'AUTHORING_BINDING_CONFLICT: exact idle native trigger required.'
        }
        $loader = $Matches[1]
        $localeRoot = Join-Path $env:LOCALAPPDATA 'Adobe/Flash CS6'
        $parent = [IO.Path]::GetDirectoryName($loader)
        $locale = [IO.DirectoryInfo]::new($parent).Parent.Parent
        if ($locale.Parent.FullName -ine $localeRoot -and $locale.Parent.FullName -ine [IO.Path]::GetFullPath($localeRoot)) { throw 'UNEXPECTED_COMMANDS_DIRECTORY' }
        if ($parent -ine [IO.Path]::Combine($locale.FullName,'Configuration','Commands')) { throw 'UNEXPECTED_COMMANDS_DIRECTORY' }
        $cfg = Join-Path ([IO.Path]::GetDirectoryName($loader)) 'flash_project_path.cfg'
        $template = Join-Path $ProjectRoot 'scripts/flash-toolchain/cf7_compile_loader.jsfl'
        foreach ($p in @($loader,$cfg,$template,(Join-Path $ProjectRoot 'scripts/compile_action.jsfl'))) {
            $files.Add([IO.File]::Open($p,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read))
        }
        $binding = 'file:///' + $ProjectRoot.Replace(':','|').Replace('\','/')
        if ([IO.File]::ReadAllText($cfg).Trim() -ine $binding -or
            (Get-FileHash -LiteralPath $loader).Hash -cne (Get-FileHash -LiteralPath $template).Hash) {
            throw 'AUTHORING_BINDING_CONFLICT: loader and project must match the worktree.'
        }
        return @{Files=$files;FlashExe=$editor.Actions[0].Execute;CommandsDir=$parent}
    } catch { foreach ($file in $files) { $file.Dispose() }; throw }
}

function Sync-Cf7CompileBinding {
    param(
        [Parameter(Mandatory=$true)][string]$ProjectRoot,
        [Parameter(Mandatory=$true)][string]$CommandsDirectory,
        [Parameter(Mandatory=$true)][string]$LoaderPath
    )
    # Must be called while holding Repo, MachineGlobal and ScheduledTasks mutexes.
    if ($ProjectRoot -match '[#%]') {
        throw 'UNQUALIFIED_CS6_PATH: project binding contains literal # or %.'
    }
    $cfgPath = Join-Path $CommandsDirectory 'flash_project_path.cfg'
    $expectedUri = 'file:///' + ([IO.Path]::GetFullPath($ProjectRoot).TrimEnd('\').Replace(':','|').Replace('\','/'))
    $actualUri = if ([IO.File]::Exists($cfgPath)) { [IO.File]::ReadAllText($cfgPath, [Text.UTF8Encoding]::new($false)).Trim() } else { '' }
    if ($actualUri -ieq $expectedUri) { return $false }

    $template = Join-Path $ProjectRoot 'scripts/flash-toolchain/cf7_compile_loader.jsfl'
    if (-not [IO.File]::Exists($LoaderPath) -or -not [IO.File]::Exists($template) -or
        (Get-FileHash -LiteralPath $LoaderPath -Algorithm SHA256).Hash -cne (Get-FileHash -LiteralPath $template -Algorithm SHA256).Hash) {
        throw 'BINDING_CHANGED: install the matching CS6 loader in an idle maintenance window.'
    }
    $trigger = Get-ScheduledTask -TaskPath '\' -TaskName 'CompileTriggerTask' -ErrorAction Stop
    Assert-Cf7TaskPrincipal $trigger
    if ($trigger.State -ne 'Ready') {
        throw "HOST_BUSY: CompileTriggerTask is $($trigger.State); cannot switch project binding."
    }

    $oldMutex = $null
    try {
        if ($actualUri -match '^file:///([a-zA-Z])\|(/[^\r\n]*)$') {
            $oldRoot = [IO.Path]::GetFullPath($Matches[1] + ':' + $Matches[2]).TrimEnd('\')
            if ($oldRoot -ine [IO.Path]::GetFullPath($ProjectRoot).TrimEnd('\') -and (Test-Path -LiteralPath $oldRoot -PathType Container)) {
                $oldMutex = Enter-Cf7HostMutex (Get-Cf7CompileMutexName $oldRoot) $oldRoot -WaitSeconds 5
                foreach ($item in @('scripts/compile_state_uncertain.marker','scripts/testloader_scratch_inflight.marker',
                        'scripts/testhost_ownership.marker','scripts/testhost_foreign_document.marker','scripts/testplayer_control.cfg',
                        'scripts/compile_reopen.marker','scripts/compile_target.cfg','scripts/compile_mode.cfg','scripts/compile_quit_after_publish.cfg',
                        'tmp/asloader-artifact-set/pending.json','tmp/tonghe-gold/font-lease.json')) {
                    if (Test-Path -LiteralPath (Join-Path $oldRoot $item) -ErrorAction Stop) {
                        throw "PREVIOUS_WORKTREE_UNRESOLVED: $oldRoot / $item"
                    }
                }
            }
        }
        $temp = Join-Path $CommandsDirectory ('.cf7-rebind-' + [Guid]::NewGuid().ToString('N') + '.tmp')
        try {
            $bytes = [Text.UTF8Encoding]::new($false).GetBytes($expectedUri + [Environment]::NewLine)
            $stream = [IO.File]::Open($temp, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
            try { $stream.Write($bytes, 0, $bytes.Length); $stream.Flush($true) } finally { $stream.Dispose() }
            if ([IO.File]::Exists($cfgPath)) {
                [IO.File]::Replace($temp, $cfgPath, [Management.Automation.Language.NullString]::Value)
            } else {
                [IO.File]::Move($temp, $cfgPath)
            }
        } finally {
            if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) }
        }
        Write-Host ('[INFO] 已在全局编译锁内自动切换 CS6 绑定目录: {0} -> {1}' -f $(if($actualUri){$actualUri}else{'<none>'}), $expectedUri)
        return $true
    } finally {
        if ($oldMutex) { $oldMutex.ReleaseMutex(); $oldMutex.Dispose() }
    }
}

function Enter-Cf7AssetAuthoring {
    param([string]$ProjectRoot)
    $locks = [Collections.Generic.List[Threading.Mutex]]::new()
    try {
        $locks.Add((Enter-Cf7RunnerPreparation $ProjectRoot))
        $locks.Add((Enter-Cf7HostMutex 'Local\CF7_FlashCompile_MachineGlobal' $ProjectRoot))
        $locks.Add((Enter-Cf7HostMutex 'Global\CF7_FlashCompile_ScheduledTasks' $ProjectRoot))
        $binding = Open-Cf7NativeBinding $ProjectRoot
        $binding.Locks = $locks
        return $binding
    } catch {
        Exit-Cf7AssetAuthoring @{Locks=$locks;Files=@()}
        throw
    }
}

function Exit-Cf7AssetAuthoring {
    param($Lease)
    foreach ($file in $Lease.Files) { $file.Dispose() }
    for ($i=$Lease.Locks.Count-1; $i -ge 0; $i--) {
        $Lease.Locks[$i].ReleaseMutex()
        $Lease.Locks[$i].Dispose()
    }
}

function Assert-Cf7SetupIdle {
    param([string[]]$ProjectRoots)
    foreach ($root in $ProjectRoots) {
        if (-not (Test-Path -LiteralPath $root -PathType Container -ErrorAction Stop)) {
            throw "BOUND_ROOT_UNAVAILABLE: $root"
        }
        foreach ($item in @('scripts/compile_state_uncertain.marker','scripts/testloader_scratch_inflight.marker',
                'scripts/testhost_ownership.marker','scripts/testhost_foreign_document.marker','scripts/testplayer_control.cfg',
                'scripts/compile_reopen.marker','scripts/compile_target.cfg','scripts/compile_mode.cfg','scripts/compile_quit_after_publish.cfg',
                'tmp/asloader-artifact-set/pending.json','tmp/tonghe-gold/font-lease.json')) {
            if (Test-Path -LiteralPath (Join-Path $root $item) -ErrorAction Stop) { throw "UNRESOLVED_BINDING: $root / $item" }
        }
    }
    if (@(Get-Process -Name Flash -ErrorAction SilentlyContinue).Count) { throw 'HOST_BUSY: the Flash editor is open.' }
    foreach ($task in @(Get-ScheduledTask -TaskPath '\' -ErrorAction Stop | Where-Object TaskName -in @('FlashCS6Task','CompileTriggerTask'))) {
        if ($task.State -ne 'Ready' -and $task.State -ne 'Disabled') { throw "HOST_BUSY: $($task.TaskName) is $($task.State)" }
        Assert-Cf7TaskPrincipal $task
    }
}
