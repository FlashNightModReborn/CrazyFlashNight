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

function Open-Cf7EditorEpoch {
    param([string]$ScriptsDirectory,$Editor,[string]$ExpectedImage)
    if ((Get-Cf7FlashImagePath $Editor) -ine $ExpectedImage -or
        [int]$Editor.SessionId -ne [Diagnostics.Process]::GetCurrentProcess().SessionId) {
        throw 'CS6 host image or interactive session changed.'
    }
    $epoch = Get-Cf7EditorEpoch $Editor
    $project = Split-Path -Parent $ScriptsDirectory
    $directory = Join-Path $project ('tmp/flash-toolchain/hosts/' + $epoch)
    [void][IO.Directory]::CreateDirectory($directory)
    return $epoch
}

function Confirm-Cf7EditorReady {
    param([string]$ScriptsDirectory,[string]$Epoch,[switch]$RequireEmpty)
    $path = Join-Path $ScriptsDirectory 'testplayer_control.cfg'
    $receipt = Join-Path $ScriptsDirectory 'testplayer_control.receipt'
    foreach ($file in @('compile_target.cfg','compile_mode.cfg','compile_quit_after_publish.cfg','compile_reopen.marker')) {
        if ([IO.File]::Exists((Join-Path $ScriptsDirectory $file))) { throw "Pending instruction blocks readiness probe: $file" }
    }
    $nonce = [Guid]::NewGuid().ToString('N')
    $editorPid = [int]($Epoch.Split('-')[0])
    $body = "probe_compile_host`n$nonce`n$Epoch"
    $stream = [IO.File]::Open($path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::Read)
    try { $bytes=[Text.Encoding]::UTF8.GetBytes($body); $stream.Write($bytes,0,$bytes.Length); $stream.Flush($true) }
    finally { $stream.Dispose() }
    try {
        $timer = [Diagnostics.Stopwatch]::StartNew()
        $next = 0
        $attempts = 0
        while ($timer.Elapsed.TotalSeconds -lt 60) {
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
                    $record = Join-Path (Split-Path -Parent $ScriptsDirectory) ("tmp/flash-toolchain/hosts/$Epoch/ready-$nonce.txt")
                    [IO.File]::WriteAllText($record,$reply,[Text.UTF8Encoding]::new($false))
                    if ($RequireEmpty -and $documents) { throw 'The cold editor already contains a document.' }
                    Write-Host ("[OK] CS6 native readiness acknowledged (attempts={0}, documents={1})" -f $attempts,$documents)
                    return
                }
            }
            if ($taskReady -and $current.Count -eq 1 -and $attempts -lt 5 -and $timer.ElapsedMilliseconds -ge $next) {
                Start-ScheduledTask -TaskName CompileTriggerTask -TaskPath '\' -ErrorAction Stop
                $attempts++
                $next = $timer.ElapsedMilliseconds + 8000
            }
            Start-Sleep -Milliseconds 250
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
    param([string]$Name,[string]$ProjectRoot)
    $mutex = [Threading.Mutex]::new($false,$Name)
    try {
        try { $held = $mutex.WaitOne(0) }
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
        if (-not $held) { throw "HOST_BUSY: $Name" }
        return $mutex
    } catch { $mutex.Dispose(); throw }
}

function Enter-Cf7RunnerPreparation {
    param([string]$ProjectRoot)
    # Focused runners are invoked on this same PowerShell thread and may reenter
    # their existing repository mutex. A competing process must fail before prepare.
    $mutex = Enter-Cf7HostMutex (Get-Cf7CompileMutexName $ProjectRoot) $ProjectRoot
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
        return @{Files=$files;FlashExe=$editor.Actions[0].Execute}
    } catch { foreach ($file in $files) { $file.Dispose() }; throw }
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
