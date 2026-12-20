[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][ValidateRange(1,2147483647)][int]$CorePid,
    [Parameter(Mandatory=$true)][string]$ExpectedExecutable,
    [Parameter(Mandatory=$true)][string]$OutputDirectory
)
# Local-only owned-window capture. No desktop capture, input injection or process kill.
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class Cfn464Window {
  [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr ctx);
  public delegate bool EnumProc(IntPtr h, IntPtr data);
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int L,T,R,B; }
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr data);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out Rect rect);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
  public static IntPtr Find(uint pid) {
    IntPtr best = IntPtr.Zero; long area = 0;
    EnumWindows(delegate(IntPtr h, IntPtr d) {
      uint owner; GetWindowThreadProcessId(h, out owner); Rect r;
      if(owner==pid && IsWindowVisible(h) && !IsIconic(h) && GetWindowRect(h,out r)) {
        long a=(long)(r.R-r.L)*(r.B-r.T);
        if(a>area) {area=a;best=h;}
      }
      return true;
    },IntPtr.Zero);
    return best;
  }
}
'@
# This worker owns its thread. Refuse DPI virtualisation, which crops the Flash child.
if ([Cfn464Window]::SetThreadDpiAwarenessContext([IntPtr](-4)) -eq [IntPtr]::Zero) {
    throw 'Per-monitor DPI awareness unavailable for the capture worker.'
}
$ownedProcess = Get-Process -Id $CorePid -ErrorAction Stop
$ownedStart = $ownedProcess.StartTime.ToUniversalTime().ToString('o')
$ownedExe = [IO.Path]::GetFullPath($ownedProcess.Path)
if ($ownedExe -ine [IO.Path]::GetFullPath($ExpectedExecutable)) { throw 'Core executable identity mismatch.' }
$outputRoot = [IO.Path]::GetFullPath($OutputDirectory)
[void][IO.Directory]::CreateDirectory($outputRoot)
function Emit($object) { [Console]::Out.WriteLine(($object | ConvertTo-Json -Depth 8 -Compress)); [Console]::Out.Flush() }
Emit @{ready=$true;corePid=$CorePid;coreStartUtc=$ownedStart;executable=$ownedExe;method='owned_launcher_PrintWindow'}
while ($null -ne ($line = [Console]::ReadLine())) {
    $request = $null
    try {
        $request = $line | ConvertFrom-Json
        if ($request.action -eq 'close') { break }
        if ($request.basename -cnotmatch '^[a-z0-9][a-z0-9_-]{0,100}\.png$') { throw 'Unsafe capture basename.' }
        $p = Get-Process -Id $CorePid -ErrorAction Stop
        if ($p.StartTime.ToUniversalTime().ToString('o') -cne $ownedStart -or
            [IO.Path]::GetFullPath($p.Path) -ine $ownedExe) { throw 'Owned Core PID was replaced.' }
        $hwnd = [Cfn464Window]::Find([uint32]$CorePid)
        if ($hwnd -eq [IntPtr]::Zero) { throw 'Owned Core has no visible non-minimized window.' }
        [uint32]$owner = 0
        [void][Cfn464Window]::GetWindowThreadProcessId($hwnd,[ref]$owner)
        if ($owner -ne $CorePid) { throw 'Window ownership changed.' }
        $rect = New-Object Cfn464Window+Rect
        if (![Cfn464Window]::GetWindowRect($hwnd,[ref]$rect)) { throw 'Cannot read owned window rectangle.' }
        $width = $rect.R-$rect.L; $height = $rect.B-$rect.T
        if ($width -lt 256 -or $height -lt 192 -or $width -gt 8192 -or $height -gt 8192) { throw 'Implausible capture rectangle.' }
        $dest = Join-Path $outputRoot $request.basename
        if (Test-Path -LiteralPath $dest) { throw 'Refusing to replace capture evidence.' }
        $started = [DateTime]::UtcNow.ToString('o')
        $bitmap = [Drawing.Bitmap]::new($width,$height)
        $graphics = [Drawing.Graphics]::FromImage($bitmap)
        try {
            $dc = $graphics.GetHdc()
            try { $printed = [Cfn464Window]::PrintWindow($hwnd,$dc,2) }
            finally { $graphics.ReleaseHdc($dc) }
            if (!$printed) { throw 'PrintWindow failed; no web/desktop fallback is permitted.' }
            $acquired = [DateTime]::UtcNow.ToString('o')
            Emit @{pixels=$true;id=$request.id;acquiredUtc=$acquired}
            $colors = [Collections.Generic.HashSet[int]]::new()
            for ($y=1;$y -lt 8;$y++) { for ($x=1;$x -lt 8;$x++) {
                [void]$colors.Add($bitmap.GetPixel([int]($width*$x/8),[int]($height*$y/8)).ToArgb())
            } }
            $bitmap.Save($dest,[Drawing.Imaging.ImageFormat]::Png)
        } finally { $graphics.Dispose(); $bitmap.Dispose() }
        Emit @{id=$request.id;ok=$true;path=$dest;corePid=$CorePid;coreStartUtc=$ownedStart;
            hwnd=$hwnd.ToInt64().ToString();ownerPid=$owner;executable=$ownedExe;method='owned_launcher_PrintWindow';
            width=$width;height=$height;startedUtc=$started;acquiredUtc=$acquired;threadDpi='per_monitor_v2';finishedUtc=[DateTime]::UtcNow.ToString('o');
            sampledColors=$colors.Count;possibleBlank=($colors.Count -lt 3);
            renderFrameExact=$false}
    } catch {
        Emit @{id=$request.id;ok=$false;error=$_.Exception.Message;corePid=$CorePid}
    }
}
