[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$RepoRoot,
    [ValidateSet('micro','production','gear')][string]$Lane='micro',
    [ValidateSet('smoke','p0','full')][string]$Scope='smoke',
    [Parameter(Mandatory=$true)][string]$PlayerPath,
    [Parameter(Mandatory=$true)][string]$OutputDirectory,
    [Parameter(Mandatory=$true)][string]$AuthorizationReference,
    [ValidateRange(30,3600)][int]$BehaviorTimeoutSeconds=300,
    [string]$ResourceMapPath=''
)
$ErrorActionPreference='Stop'
chcp.com 65001 | Out-Null
$utf8=[Text.UTF8Encoding]::new($false)
[Console]::InputEncoding=$utf8;[Console]::OutputEncoding=$utf8;$OutputEncoding=$utf8
# This is a record of the user's separate B-stage permission, never an automatic grant.
# CS6 locking/queue/recovery remains entirely in the maintained compilation entry.
$arguments=@('-X','utf8','-B',(Join-Path $PSScriptRoot 'research.py'),'--repo',$RepoRoot,'run-native','--lane',$Lane,'--scope',$Scope,'--player',$PlayerPath,'--output',$OutputDirectory,'--authorization-ref',$AuthorizationReference,'--timeout',[string]$BehaviorTimeoutSeconds)
if($ResourceMapPath){$arguments+=@('--resources',$ResourceMapPath)}
& python @arguments
if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
& python -X utf8 -B (Join-Path $PSScriptRoot 'research.py') --repo $RepoRoot analyze --run $OutputDirectory
exit $LASTEXITCODE
