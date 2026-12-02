param([Parameter(Mandatory=$true)][int]$OwnerPid,[Parameter(Mandatory=$true)][string]$ExpectedExe,
      [ValidateSet('Focus','Close')][string]$Action='Focus')
$ErrorActionPreference='Stop'
$process=Get-Process -Id $OwnerPid -ErrorAction Stop
if ($process.Path -ine (Resolve-Path -LiteralPath $ExpectedExe).Path) { throw 'Candidate PID or path changed' }
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class Cf6CheckpointWindow {
    public delegate bool Visitor(IntPtr window,IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumWindows(Visitor visit,IntPtr data);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd,StringBuilder title,int len);
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr hwnd,out Rect rect);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hwnd,uint cmd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hwnd,int cmd);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a,uint b,bool join);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr hwnd,uint msg,IntPtr wp,IntPtr lp);
    struct Rect {public int left,top,right,bottom;}
    public static string Run(uint pid,bool close) {
        IntPtr target=IntPtr.Zero;string name="";long largest=0;
        EnumWindows(delegate(IntPtr w,IntPtr arg){
            uint id;GetWindowThreadProcessId(w,out id);
            if(id!=pid || !IsWindowVisible(w) || GetWindow(w,4)!=IntPtr.Zero)return true;
            var title=new StringBuilder(256);GetWindowText(w,title,256);
            Rect r;GetClientRect(w,out r);long area=(long)r.right*r.bottom;
            if(area>largest && title.Length>0){largest=area;target=w;name=title.ToString();}
            return true;
        },IntPtr.Zero);
        if(target==IntPtr.Zero)throw new InvalidOperationException("No visible titled candidate owner");
        uint before;uint other=GetWindowThreadProcessId(GetForegroundWindow(),out before);
        if(IsIconic(target))ShowWindow(target,9);
        if(before!=pid) {
            uint self=GetCurrentThreadId();bool joined=other!=0 && other!=self && AttachThreadInput(self,other,true);
            try {BringWindowToTop(target);SetForegroundWindow(target);} finally {if(joined)AttachThreadInput(self,other,false);}
        }
        uint actual;GetWindowThreadProcessId(GetForegroundWindow(),out actual);
        if(!close && actual!=pid)throw new InvalidOperationException("Candidate foreground not confirmed");
        if(close && !PostMessage(target,0x0010,IntPtr.Zero,IntPtr.Zero))throw new InvalidOperationException("WM_CLOSE rejected");
        return (close?"closed-request ":"focused ")+target+" "+name;
    }
}
'@
[Cf6CheckpointWindow]::Run($OwnerPid,($Action -eq 'Close'))
