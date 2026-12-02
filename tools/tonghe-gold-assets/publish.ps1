[CmdletBinding()]
param([ValidateRange(1,600)][int]$LateWaitSeconds=15)
$ErrorActionPreference='Stop'
$root=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
. (Join-Path $root 'scripts/flash-toolchain/host-binding.ps1')
$resourceLease=Enter-Cf7AssetAuthoring $root
$directory=Join-Path $root 'tmp/tonghe-gold'
$fontLeasePath=Join-Path $directory 'font-lease.json'
$receiptPath=Join-Path $directory 'font-session-receipt.json'
$cf7FontLeaseId=[Guid]::NewGuid().ToString('N')
$record=$null
$allowRelease=$false

function Save-FontLease {
    $bytes=[Text.Encoding]::UTF8.GetBytes(($record | ConvertTo-Json -Depth 6))
    $temp=Join-Path $directory ($cf7FontLeaseId + '.' + [Guid]::NewGuid().ToString('N') + '.tmp')
    $stream=[IO.File]::Open($temp,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
    try { $stream.Write($bytes,0,$bytes.Length); $stream.Flush($true) } finally { $stream.Dispose() }
    if ([IO.File]::Exists($fontLeasePath)) {
        $previous=[IO.File]::ReadAllText($fontLeasePath) | ConvertFrom-Json
        if ($previous.id -cne $cf7FontLeaseId) { throw 'FONT_LEASE_CONFLICT' }
        [IO.File]::Replace($temp,$fontLeasePath,[IO.Path]::ChangeExtension($temp,'bak'))
        [IO.File]::Delete([IO.Path]::ChangeExtension($temp,'bak'))
    } else { [IO.File]::Move($temp,$fontLeasePath) }
}

function Write-FontReceipt {
    $result = [ordered]@{
        id=$record.id; phase=$record.phase; compileExit=$record.compileExit; compile_exit=$record.compileExit
        requestToken=$record.requestToken; registry_changes=$false
        font_resources=@(foreach ($f in $record.fonts) {
            if ($f.faces -gt 0) { @{file=$f.name;faces_loaded=$f.faces;sha256=$f.sha256.ToLowerInvariant()} }
        })
        resources_released=@(foreach ($f in $record.fonts) {
            if ($f.faces -gt 0) { @{file=$f.name;released=($f.state -ceq 'released')} }
        })
    }
    [IO.File]::WriteAllText($receiptPath,($result | ConvertTo-Json -Depth 6),[Text.UTF8Encoding]::new($false))
}

try {
    if ([IO.File]::Exists($fontLeasePath)) { throw 'An earlier font lease requires inspection.' }
    if (@(Get-Process -Name Flash -ErrorAction SilentlyContinue).Count) { throw 'Close the existing editor before font-session publishing.' }
    [void][IO.Directory]::CreateDirectory($directory)
    if (-not ('Cf7AuthoringFonts' -as [type])) {
        Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class Cf7AuthoringFonts {
    [DllImport("gdi32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    public static extern int AddFontResourceEx(string path, uint flags, IntPtr reserved);
    [DllImport("gdi32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    public static extern bool RemoveFontResourceEx(string path, uint flags, IntPtr reserved);
    [DllImport("user32.dll", SetLastError=true)]
    private static extern IntPtr SendMessageTimeout(IntPtr window, uint message, UIntPtr wParam, IntPtr lParam, uint flags, uint timeout, out UIntPtr result);
    public static void Notify() {
        UIntPtr result;
        SendMessageTimeout(new IntPtr(0xffff), 0x001d, UIntPtr.Zero, IntPtr.Zero, 2, 2000, out result);
    }
}
'@
    }
    $fonts = @(foreach ($name in @('29_STXingkai.ttf','126_STFangsong.ttf','1154_STLiti.ttf')) {
        $p=Join-Path (Join-Path $PSScriptRoot 'compile-fonts') $name
        $resourceLease.Files.Add([IO.File]::Open($p,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read))
        [ordered]@{name=$name;sha256=(Get-FileHash -LiteralPath $p).Hash;state='planned';faces=0}
    })
    $record=[ordered]@{schema=1;id=$cf7FontLeaseId;root=$root;ownerPid=$PID;ownerBirth=[Diagnostics.Process]::GetCurrentProcess().StartTime.ToUniversalTime().Ticks.ToString();
        fonts=$fonts;phase='preparing';compileExit=$null;requestToken=$null}
    Save-FontLease
    $allowRelease=$true
    foreach ($font in $fonts) {
        $p=Join-Path (Join-Path $PSScriptRoot 'compile-fonts') $font.name
        $font.state='adding'; Save-FontLease
        $font.faces=[Cf7AuthoringFonts]::AddFontResourceEx($p,0,[IntPtr]::Zero)
        if ($font.faces -le 0) { $font.state='failed'; Save-FontLease; throw "Font registration failed: $($font.name)" }
        $font.state='loaded'; Save-FontLease
    }
    [Cf7AuthoringFonts]::Notify()
    $record.phase='dispatch'; Save-FontLease
    $allowRelease=$false
    try {
        & (Join-Path $root 'scripts/compile_test.ps1') -Target 'flashswf/arts/素材库-物品技能图标/素材库-物品技能图标.xfl' `
            -PublishOnly -VerifySwf 'flashswf/arts/素材库-物品技能图标.swf' -QuitFlashAfterPublish -TimeoutSeconds 600 *> (Join-Path $directory 'compile-font-safe.log')
        $record.compileExit=$LASTEXITCODE
    } catch { $record.compileExit=1; throw }
    finally {
        $gate=Join-Path $root 'scripts/compile_state_uncertain.marker'
        if (-not [IO.File]::Exists($gate) -and -not @(Get-Process -Name Flash -ErrorAction SilentlyContinue).Count) {
            $allowRelease=$true
        } elseif ([IO.File]::Exists($gate)) {
            $body=[IO.File]::ReadAllText($gate)
            if ($body -match ' \| token=([0-9a-f]{32}) \| ') {
                $record.requestToken=$Matches[1]; $record.phase='waiting'; Save-FontLease
                $deadline=[DateTime]::UtcNow.AddSeconds($LateWaitSeconds)
                do {
                    $done=Join-Path $root 'scripts/publish_done.marker'
                    if ([IO.File]::Exists($done) -and [IO.File]::ReadAllText($done) -ceq ("ok`n"+$record.requestToken) -and
                        -not [IO.File]::Exists((Join-Path $root 'scripts/publish_error.marker')) -and
                        -not @(Get-Process -Name Flash -ErrorAction SilentlyContinue).Count -and
                        (Get-ScheduledTask -TaskPath '\' -TaskName CompileTriggerTask).State -eq 'Ready' -and
                        (Get-ScheduledTask -TaskPath '\' -TaskName FlashCS6Task).State -eq 'Ready') { $allowRelease=$true; break }
                    Start-Sleep -Milliseconds 250
                } while ([DateTime]::UtcNow -lt $deadline)
            }
        }
    }
    if ($record.compileExit -ne 0) { throw "Font publication failed (exit $($record.compileExit)); see $directory" }
    if (-not $allowRelease) { throw "Font writer is unresolved; preserve $fontLeasePath" }
} finally {
    try {
        if ($record) {
            if ($allowRelease) {
                for ($i=$record.fonts.Count-1; $i -ge 0; $i--) {
                    $font=$record.fonts[$i]
                    if ($font.state -in @('adding','releasing')) { throw 'Font resource state is unknown. Preserve the lease.' }
                    if ($font.state -ne 'loaded') { continue }
                    $font.state='releasing'; Save-FontLease
                    $p=Join-Path (Join-Path $PSScriptRoot 'compile-fonts') $font.name
                    if (-not [Cf7AuthoringFonts]::RemoveFontResourceEx($p,0,[IntPtr]::Zero)) { throw "Font release failed: $($font.name)" }
                    $font.state='released'; Save-FontLease
                }
                [Cf7AuthoringFonts]::Notify()
                $record.phase='released'; Save-FontLease
                Write-FontReceipt
                [IO.File]::Delete($fontLeasePath)
            } else {
                $record.phase='unresolved'; Save-FontLease
                Write-FontReceipt
            }
        }
    } finally { Exit-Cf7AssetAuthoring $resourceLease }
}
Write-Host 'FONT_SAFE_PUBLICATION_COMPLETE'
