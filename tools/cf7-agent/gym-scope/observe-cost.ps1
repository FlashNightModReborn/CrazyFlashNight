param([int]$CorePid,[string]$RunDir)
$ErrorActionPreference='Stop'
if((Split-Path -Leaf $RunDir) -notmatch '^session-[a-f0-9]{14}$'){throw 'invalid run'}
$pr=Get-Process -Id $CorePid
if($pr.ProcessName -ne "CRAZYFLASHER7MercenaryEmpire.Core"){throw 'not current candidate'}
$limit=[DateTime]::UtcNow.AddSeconds(180)
do{
 $children=@(Get-CimInstance -ClassName Win32_Process -Filter "ParentProcessId=$CorePid AND Name like 'Adobe Flash Player%.exe'")
 if($children.Count -eq 1){break}
 if($pr.HasExited -or [DateTime]::UtcNow -gt $limit){throw 'no child'}
 Start-Sleep -Milliseconds 1000
}while($true)
$fp=Get-Process -Id $children[0].ProcessId
$file=Join-Path $RunDir 'process.csv'
$writer=[System.IO.StreamWriter]::new($file,$false,[Text.Encoding]::ASCII)
try {
 $writer.WriteLine('unixMs,flashMs,coreMs,flashPrivateKiB,corePrivateKiB,flashWorkingKiB,coreWorkingKiB,flashHandles,coreHandles')
 $max=[DateTime]::UtcNow.AddSeconds(350)
 while(!$pr.HasExited -and !$fp.HasExited -and [DateTime]::UtcNow -lt $max) {
   $pr.Refresh();$fp.Refresh()
   $writer.WriteLine((@([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(),[math]::Round($fp.TotalProcessorTime.TotalMilliseconds),[math]::Round($pr.TotalProcessorTime.TotalMilliseconds),[math]::Round($fp.PrivateMemorySize64/1024),[math]::Round($pr.PrivateMemorySize64/1024),[math]::Round($fp.WorkingSet64/1024),[math]::Round($pr.WorkingSet64/1024),$fp.HandleCount,$pr.HandleCount) -join ','))
   $writer.Flush()
   Start-Sleep -Milliseconds 500
 }
} catch {
 if(!$pr.HasExited -and !$fp.HasExited){throw}
} finally {$writer.Dispose()}
