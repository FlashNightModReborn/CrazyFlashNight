[CmdletBinding()]
param(
    [ValidateSet('Host','Flash','Storage','Candidate')][string[]]$Phase=@('Host','Flash','Storage'),
    [string]$EvidenceRoot, [string]$CandidateRoot, [string]$OlderCandidateRoot, [string]$FixturePath,
    [string]$BuilderId='local-cfn499', [ValidateRange(1,3600)][int]$TimeoutSeconds=900
)
$ErrorActionPreference='Stop'
if ($env:OS -ne 'Windows_NT') { throw 'Native acceptance requires an explicitly authorized Windows/CS6 workstation.' }
if ($Phase -contains 'Candidate' -and $Phase.Count -ne 1) { throw 'Candidate is separate: review and commit the real compiled artifacts first.' }
$repo=Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$shell=(Get-Command powershell.exe -ErrorAction Stop).Source
$token=[DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ')+'-'+[Guid]::NewGuid().ToString('N').Substring(0,8)
if (!$EvidenceRoot) { $EvidenceRoot=Join-Path $repo ('tmp/cfn499-native/'+$token) }
$EvidenceRoot=[IO.Path]::GetFullPath($EvidenceRoot)
$runRoot=Join-Path $EvidenceRoot $token
[void](New-Item -ItemType Directory -Path $runRoot)
$report=[ordered]@{schema='cfn499-native-run.v1';status='running';phases=$Phase;steps=@();blocker=$null}
function Invoke-Step([string]$Name,[string]$Executable,[string[]]$CommandArgs) {
    $dir=Join-Path $runRoot $Name; [void](New-Item -ItemType Directory -Path $dir)
    $started=[DateTime]::UtcNow; $oldPreference=$ErrorActionPreference
    try { $ErrorActionPreference='Continue'; & $Executable @CommandArgs *> (Join-Path $dir 'run.log'); $code=$LASTEXITCODE }
    finally { $ErrorActionPreference=$oldPreference }
    foreach ($file in @('TestLoader.swf','compiler_errors.txt','compile_output.txt','flashlog.txt')) {
        $path=Join-Path $repo ('scripts/'+$file)
        if ((Test-Path -LiteralPath $path) -and (Get-Item -LiteralPath $path).LastWriteTimeUtc -ge $started.AddSeconds(-1)) { Copy-Item -LiteralPath $path -Destination $dir }
    }
    $report.steps+=@{name=$Name;exit=$code;startedUtc=$started.ToString('o');log=(Join-Path $dir 'run.log')}
    Get-Content -LiteralPath (Join-Path $dir 'run.log') -Tail 8
    if ($code -ne 0) { throw "$Name failed (exit=$code); preserve its exact blocker and native ownership evidence: $dir" }
}
function Invoke-PS([string]$Name,[string]$Relative,[string[]]$ScriptArgs=@()) {
    Invoke-Step $Name $shell (@('-NoProfile','-InputFormat','None','-ExecutionPolicy','Bypass','-File',(Join-Path $repo $Relative))+$ScriptArgs)
}
Push-Location $repo
try {
    $report.sourceCommit=(& git rev-parse HEAD).Trim()
    if ($LASTEXITCODE -ne 0) { throw 'Cannot resolve the actual source commit.' }
    foreach ($part in $Phase) {
        switch ($part) {
            'Host' {
                Invoke-PS 'host-full' 'launcher/tests/run_tests.ps1' @('-ResultsDirectory',(Join-Path $runRoot 'host-results'))
                Invoke-PS 'runtime-state' 'tools/test-runtime-release-state.ps1'
                Invoke-PS 'runtime-consensus-v2' 'tools/test-runtime-release-consensus-v2.ps1'
                Invoke-Step 'settings-web' 'node' @('tools/run-settings-panel-harness.js')
                Invoke-Step 'quota-web' 'node' @('tools/test-flash-storage-ui.js')
            }
            'Flash' {
                Invoke-PS 'authority-model' 'scripts/run-settings-authority-model-tests.ps1' @('-TimeoutSeconds',"$TimeoutSeconds")
                Invoke-PS 'settings-components' 'scripts/run-settings-components-tests.ps1' @('-TimeoutSeconds',"$TimeoutSeconds")
                Invoke-PS 'character-lifecycle' 'scripts/run-character-build-production-lifecycle-tests.ps1' @('-TimeoutSeconds',"$TimeoutSeconds")
                Invoke-PS 'close-owned-test-host' 'scripts/compile_test.ps1' @('-QuitOwnedTestHost')
                Invoke-PS 'publish-three-swfs' 'scripts/publish-asloader-modules.ps1' @('-ForceFull','-QuitFlashAfterPublish','-TimeoutSeconds',"$TimeoutSeconds")
            }
            'Storage' {
                $base=Join-Path $repo 'tmp/focus-sol-20261013'
                $before=@(Get-ChildItem -LiteralPath $base -Directory -Filter 'owned-sol-*' -ErrorAction SilentlyContinue | ForEach-Object FullName)
                Invoke-PS 'storage-reward-owned-sol' 'scripts/run-settings-storage-boundary-tests.ps1' @('-TimeoutSeconds',"$TimeoutSeconds")
                $created=@(Get-ChildItem -LiteralPath $base -Directory -Filter 'owned-sol-*' | Where-Object { $_.FullName -notin $before })
                if ($created.Count -ne 1) { throw 'Cannot identify exactly one newly created owned SOL fixture; do not guess a player slot.' }
                $FixturePath=Join-Path $created[0].FullName 'fixture.json'
                [IO.File]::WriteAllText((Join-Path $EvidenceRoot 'storage-fixture.txt'),$FixturePath,[Text.UTF8Encoding]::new($false))
                $report.fixture=$FixturePath
            }
            'Candidate' {
                if (@(& git status --porcelain=v1 --untracked-files=normal).Count -ne 0) { throw 'Commit the reviewed source, three SWFs and publisher proof first; candidate acceptance requires that frozen clean tree.' }
                & git ls-files --error-unmatch scripts/asLoader.swf scripts/asLoaderShared.swf scripts/asLoaderLogic.swf scripts/asLoader.settings-compat.json | Out-Null
                if ($LASTEXITCODE -ne 0) { throw 'The actual three SWFs and original publisher proof must be tracked together.' }
                $proof=Get-Content -LiteralPath 'scripts/asLoader.settings-compat.json' -Raw -Encoding UTF8 | ConvertFrom-Json
                if ($proof.state -ne 'compiled') { throw 'An uncompiled receipt is not native evidence; run the canonical CS6 publisher first.' }
                if (!$FixturePath) { $FixturePath=([IO.File]::ReadAllText((Join-Path $EvidenceRoot 'storage-fixture.txt'))).Trim() }
                if (!(Test-Path -LiteralPath $FixturePath -PathType Leaf) -or !$OlderCandidateRoot) { throw 'Candidate recovery requires this run owned fixture.json and an explicit older candidate root.' }
                if (!$CandidateRoot) {
                    $headShort = (& git rev-parse --short=12 HEAD).Trim()
                    $treeShort = (& git rev-parse --short=10 'HEAD^{tree}').Trim()
                    $leafToken = $token.ToLowerInvariant().Replace('-', '').Substring(0, 20)
                    $CandidateRoot=Join-Path $repo ("tmp/runtime-candidates/v2/c-$headShort-$treeShort-$leafToken")
                }
                $report.candidate=$CandidateRoot; $report.fixture=$FixturePath; $report.olderCandidate=$OlderCandidateRoot
                Invoke-PS 'candidate-build' 'launcher/build-runtime-candidate.ps1' @('-BuilderId',$BuilderId,'-CandidateRoot',$CandidateRoot)
                Invoke-PS 'candidate-policy' 'tools/validate-launcher-release-policy.ps1' @('-ProjectRoot',$repo,'-CandidateRoot',$CandidateRoot,'-ReceiptPath',(Join-Path $runRoot 'candidate-policy.json'))
                . (Join-Path $repo 'launcher/resolve-dotnet.ps1')
                $dotnet=Resolve-Cf7Dotnet -ProjectRoot $repo
                Invoke-Step 'recovery-smoke-build' $dotnet @('build','tools/settings-recovery-smoke/SettingsRecovery.Smoke.csproj','-c','Release',('-p:CandidateRoot='+$CandidateRoot))
                Invoke-Step 'new-old-new-cold-recovery' 'node' @('tools/settings-recovery-smoke/run-compatibility.js',$dotnet,$FixturePath,$CandidateRoot,$OlderCandidateRoot)
            }
        }
    }
    $report.status='passed'
    if ($Phase -contains 'Flash') { Write-Host 'Review and commit the real three SWFs plus scripts/asLoader.settings-compat.json before Candidate. No promotion was performed.' }
} catch { $report.status='blocked'; $report.blocker=$_.Exception.Message; throw }
finally {
    $report.completedUtc=[DateTime]::UtcNow.ToString('o')
    [IO.File]::WriteAllText((Join-Path $runRoot 'summary.json'),($report | ConvertTo-Json -Depth 8),[Text.UTF8Encoding]::new($false))
    Pop-Location
    Write-Host ('CFN-499 native evidence: '+$runRoot)
}
