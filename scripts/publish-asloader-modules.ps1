[CmdletBinding()]
param([int]$TimeoutSeconds=900,[switch]$QuitFlashAfterPublish,
    [switch]$Incremental,[switch]$PlanOnly,[switch]$ForceFull,
    [switch]$ExperimentSource,[ValidateScript({ $_ -cmatch '^[a-z0-9][a-z0-9-]{0,55}$' })][string]$ExperimentOutput,
    [ValidateSet('mirror','overlay')][string]$ExperimentLayout,
    [ValidateSet('resident','shared','boot')][string]$ExperimentModule,
    [ValidateSet('resident','shared','boot')][string]$ForceModule,
    [ValidateSet('Mirror','Overlay')][string]$ModuleLayout,
    [ValidateRange(0, 3600)][int]$LockWaitSeconds = 300)
$ErrorActionPreference='Stop'
if ($ModuleLayout -and $ExperimentLayout) { throw 'Choose either -ModuleLayout or -ExperimentLayout.' }
$repo=Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot 'flash-toolchain/host-binding.ps1')
Assert-Cf7FontAdmission $repo
$normalized=[IO.Path]::GetFullPath($repo).TrimEnd('\').ToUpperInvariant()
$hasher=[Security.Cryptography.SHA256]::Create()
try {$repoHash=([BitConverter]::ToString($hasher.ComputeHash([Text.Encoding]::UTF8.GetBytes($normalized)))).Replace('-','').Substring(0,24)} finally {$hasher.Dispose()}
$effectiveLockWait = if ($PSBoundParameters.ContainsKey('LockWaitSeconds')) { $LockWaitSeconds } else { Get-Cf7LockWaitSeconds -DefaultSeconds $LockWaitSeconds }
$mutex = $null
$machineMutex = $null
$activeLockMetaPath = $null
$previousLease=$env:CF7_FLASH_COMPILE_LEASE
$previousMachineLease=$env:CF7_FLASH_MACHINE_LEASE
$runRoot=$null
$receipt=[ordered]@{schema='cf7-asloader-publish.v1';state='failed';startedUtc=[DateTime]::UtcNow.ToString('o');stages=@()}
$result=1
function Update-Cf7SkillCatalog {
    # This offline index is independent of CS6 artifact activation. Preserve the compiler's result.
    try {
        & $script:PythonExe -B -X utf8 -m tools.skill_catalog
        if ($LASTEXITCODE -ne 0) { Write-Warning '技能库未刷新。读取方会重试并拒绝过期数据。' }
    } catch { Write-Warning ('技能库未刷新。' + $_.Exception.Message) }
}
Push-Location $repo
    # python 解析：PATH 上的 python 可能是 WindowsApps stub（存在但一律 9009），过滤后回退 .workbuddy 便携安装。
    $script:PythonExe = $null
    $pyOnPath = (Get-Command python -ErrorAction SilentlyContinue).Source
    if ($pyOnPath -and -not ($pyOnPath -like '*Microsoft\WindowsApps*')) { $script:PythonExe = $pyOnPath }
    if (-not $script:PythonExe) {
        $pyVersions = Join-Path $env:USERPROFILE '.workbuddy\binaries\python\versions'
        if (Test-Path -LiteralPath $pyVersions) {
            $latestPy = Get-ChildItem -LiteralPath $pyVersions -Directory | Sort-Object Name -Descending | Select-Object -First 1
            if ($latestPy -and (Test-Path -LiteralPath (Join-Path $latestPy.FullName 'python.exe'))) { $script:PythonExe = Join-Path $latestPy.FullName 'python.exe' }
        }
    }
    if (-not $script:PythonExe) { throw '未找到可用 python 解释器（PATH 仅有 WindowsApps stub）；asLoader 模块生成需要 python。' }
try {
    if([string]::IsNullOrWhiteSpace($previousLease)) {
        $mutex = Enter-Cf7HostMutex ('Local\CF7_FlashCompile_' + $repoHash) $repo -WaitSeconds $effectiveLockWait
        $machineMutex = Enter-Cf7HostMutex 'Local\CF7_FlashCompile_MachineGlobal' $repo -WaitSeconds $effectiveLockWait
        $activeLockMetaPath = Write-Cf7ActiveLockMetadata -ProjectRoot $repo -Operation 'publish:asLoader'
        $newLease = 'm1:'+$repoHash+':'+$PID+':'+[Guid]::NewGuid().ToString('N')
        $env:CF7_FLASH_COMPILE_LEASE = $newLease
        $env:CF7_FLASH_MACHINE_LEASE = $newLease
    } else {
        throw 'Module publishing cannot run inside another compile or TestLoader scratch transaction.'
    }
    foreach($marker in @('compile_state_uncertain.marker','testhost_ownership.marker','testplayer_control.cfg')) {
        if(Test-Path -LiteralPath (Join-Path $PSScriptRoot $marker)){throw ('Unresolved Flash state blocks module generation: '+$marker)}
    }
    . (Join-Path $PSScriptRoot 'test-runners/testloader-scratch-transaction.ps1')
    Assert-Cf7TestLoaderScratchAdmission -MarkerPath (Join-Path $PSScriptRoot 'testloader_scratch_inflight.marker') -RunnerPath (Join-Path $PSScriptRoot 'TestLoader.as') -RepoHash $repoHash -CompileLease '' -LeaseOwnerPid 0
    $flashTask = Get-ScheduledTask -TaskName 'FlashCS6Task' -ErrorAction SilentlyContinue
    $trigger = Get-ScheduledTask -TaskName 'CompileTriggerTask' -ErrorAction SilentlyContinue
    $native = $flashTask -and $trigger -and $flashTask.Actions.Count -eq 1 -and
        $trigger.Actions.Count -eq 1 -and $trigger.Actions[0].Execute -ieq $flashTask.Actions[0].Execute -and
        [IO.Path]::GetFileName($flashTask.Actions[0].Execute) -ieq 'Flash.exe'
    $setDirectory = Join-Path $repo 'tmp/asloader-artifact-set'
    $managed = @( 'pending.json', 'active.json', 'last-good.json' ) |
        Where-Object { Test-Path -LiteralPath (Join-Path $setDirectory $_) }
    if ($native -or $managed -or $Incremental -or $PlanOnly -or $ForceFull -or $ForceModule -or $ModuleLayout -or $ExperimentOutput -or $ExperimentSource -or $ExperimentLayout -or $ExperimentModule) {
        if (-not $native) { throw 'Managed module publishing and explicit layout or experiment options require the bound native CS6 task.' }
        $flash = $flashTask.Actions[0].Execute
        $loader = $trigger.Actions[0].Arguments.Trim('"')
        if ($flashTask.Actions.Count -ne 1 -or $trigger.Actions.Count -ne 1 -or
            $trigger.Actions[0].Execute -ine $flash -or -not (Test-Path -LiteralPath $loader -PathType Leaf)) {
            throw 'Cannot identify the bound native Flash compiler and Commands loader for incremental builds.'
        }
        $loaderDir = Split-Path -Parent $loader
        if ($loaderDir -like '*\Adobe\Flash CS6\*\Configuration\Commands') {
            $syncFence = Enter-Cf7HostMutex 'Global\CF7_FlashCompile_ScheduledTasks' $repo -WaitSeconds $effectiveLockWait -CommandsDirectory $loaderDir
            try {
                [void](Sync-Cf7CompileBinding -ProjectRoot $repo -CommandsDirectory $loaderDir -LoaderPath $loader)
            } finally {
                $syncFence.ReleaseMutex()
                $syncFence.Dispose()
            }
        }
        $incrementalArgs = @('-B','-X','utf8','tools/publish_asloader_incremental.py','--flash',$flash,
            '--loader',$loader,'--timeout',[string]$TimeoutSeconds)
        if ($PlanOnly) { $incrementalArgs += '--plan-only' }
        if ($ForceFull) { $incrementalArgs += '--force-full' }
        if ($QuitFlashAfterPublish) { $incrementalArgs += '--quit-after-publish' }
        if ($ExperimentSource) { $incrementalArgs += '--experiment-source' }
        if ($ExperimentOutput) { $incrementalArgs += @('--experiment-output',$ExperimentOutput) }
        if ($ModuleLayout) { $incrementalArgs += @('--module-layout',$ModuleLayout.ToLowerInvariant()) }
        if ($ExperimentLayout) { $incrementalArgs += @('--layout',$ExperimentLayout.ToLowerInvariant()) }
        if ($ExperimentModule) { $incrementalArgs += @('--force-module',$ExperimentModule) }
        if ($ForceModule) { $incrementalArgs += @('--force-module',$ForceModule) }
        # These files are read or imported by the live driver, Node/PowerShell
        # children, and CS6's scheduled JSFL loader. Pin the actual control
        # bytes before Python imports them; the game sources remain editable.
        $toolPaths = @($PSCommandPath, $loader, (Join-Path (Split-Path -Parent $loader) 'flash_project_path.cfg'))
        $liveTools = @(
            'scripts/compile_test.ps1','scripts/flash-toolchain/compile-target.ps1',
            'scripts/flash-toolchain/host-binding.ps1','scripts/flash-toolchain/cf7_compile_loader.jsfl','scripts/compile_action.jsfl',
            'scripts/test-runners/testloader-scratch-transaction.ps1','scripts/test-runners/testplayer-control.ps1',
            'tools/publish_asloader_incremental.py','tools/asloader_toolchain.py','tools/asloader_artifact_set.py',
            'tools/asloader_incremental_inputs.py','tools/asloader_settings_compat.py','tools/build-asloader-modules.py','tools/asloader_module_api.py',
            'tools/asloader_overlay_experiment.py',
            'tools/asloader-git-set.ps1','tools/assert-asloader-consumers-idle.ps1',
            'tools/audit-as2-class-embedding.js','tools/asloader-module-catalog.js','tools/swf-metadata.js',
            'tools/swf-function-sizes.js','tools/check-as2-inheritance-order.js','tools/check-bom.js')
        foreach ($relative in $liveTools) { $toolPaths += Join-Path $repo $relative }
        $sourceTools = @('tools/assemble-collapsed-frame.js','tools/asloader-definition-frames.js','tools/generate-settings-authority-schema.js',
            'tools/build-choice-rewards.py','tools/choice_reward_catalog.py')
        foreach ($relative in $sourceTools) {
            $toolPaths += Join-Path $repo $relative
            if ($ExperimentSource) { $toolPaths += Join-Path (Join-Path $repo 'tmp/asloader-p1/bench-source') $relative }
        }
        $handles = [Collections.Generic.List[IO.FileStream]]::new()
        $previousPrefix = [Environment]::GetEnvironmentVariable('PYTHONPYCACHEPREFIX','Process')
        try {
            foreach ($path in $toolPaths) {
                $handles.Add([IO.File]::Open($path,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read))
            }
            if (-not [string]::Equals([IO.File]::ReadAllText($PSCommandPath),
                    $MyInvocation.MyCommand.ScriptBlock.Ast.Extent.Text, [StringComparison]::Ordinal)) {
                throw 'Module publisher source changed after PowerShell loaded it.'
            }
            # -B suppresses writes, not reads of timestamp-valid old .pyc files.
            # Children inherit the unused prefix; no cache directory is created.
            $prefix = Join-Path $repo ('tmp/asloader-p1/pycache-' + [Guid]::NewGuid().ToString('N'))
            if ([IO.Directory]::Exists($prefix) -or [IO.File]::Exists($prefix)) { throw 'Python cache prefix already exists.' }
            [Environment]::SetEnvironmentVariable('PYTHONPYCACHEPREFIX',$prefix,'Process')
            & $script:PythonExe @incrementalArgs
            $nativeExit = $LASTEXITCODE
        } finally {
            [Environment]::SetEnvironmentVariable('PYTHONPYCACHEPREFIX',$previousPrefix,'Process')
            foreach ($handle in $handles) { $handle.Dispose() }
        }
        if ($nativeExit -eq 0 -and -not ($PlanOnly -or $ExperimentSource -or $ExperimentOutput -or $ExperimentLayout -or $ExperimentModule)) {
            Update-Cf7SkillCatalog
        }
        exit $nativeExit
    }
    $runRoot=Join-Path $repo ('tmp/asloader-builds/'+[DateTime]::UtcNow.ToString('yyyyMMddTHHmmss')+'-'+[Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $runRoot -Force | Out-Null
    & node tools/assemble-collapsed-frame.js
    if($LASTEXITCODE -ne 0){throw 'Boot definition generation failed.'}
    & $script:PythonExe -B -X utf8 tools/build-choice-rewards.py --check
    if($LASTEXITCODE -ne 0){throw 'Runtime reward catalog is stale; regenerate its owned data first.'}
    & $script:PythonExe -B -X utf8 tools/build-asloader-modules.py
    if($LASTEXITCODE -ne 0){throw 'Module generation failed.'}
    Copy-Item -LiteralPath (Join-Path $repo 'tmp/asloader-modules/manifest.json') -Destination (Join-Path $runRoot 'inputs.json')
    $receipt.inputManifestSha256=(Get-FileHash -LiteralPath (Join-Path $runRoot 'inputs.json') -Algorithm SHA256).Hash
    $catalog=Get-Content -LiteralPath tools/asloader-modules.json -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach($name in @('resident','shared','boot')) {
        $module=$catalog.$name
        $stageRoot=Join-Path $runRoot $name
        New-Item -ItemType Directory -Path $stageRoot | Out-Null
        $log=Join-Path $stageRoot 'compile.log'
        $childArgs=@('-NoProfile','-ExecutionPolicy','Bypass','-File',(Join-Path $PSScriptRoot 'compile_test.ps1'),'-Target',$module.xfl,'-VerifySwf',$module.swf,'-PublishOnly','-TimeoutSeconds',[string]$TimeoutSeconds)
        if($QuitFlashAfterPublish){$childArgs+='-QuitFlashAfterPublish'}
        Write-Host ('[INFO] asLoader module: '+$name)
        & powershell @childArgs 2>&1 | Tee-Object -FilePath $log
        $stageExit=$LASTEXITCODE
        foreach($file in @('compile_output.txt','compiler_errors.txt')) {if(Test-Path -LiteralPath (Join-Path $PSScriptRoot $file)){Copy-Item -LiteralPath (Join-Path $PSScriptRoot $file) -Destination $stageRoot}}
        $stage=[ordered]@{name=$name;exitCode=$stageExit;swf=$module.swf;sha256=$null;bytes=0}
        if(Test-Path -LiteralPath $module.swf){$stage.sha256=(Get-FileHash -LiteralPath $module.swf -Algorithm SHA256).Hash;$stage.bytes=(Get-Item -LiteralPath $module.swf).Length}
        $receipt.stages+=,$stage
        if($stageExit -ne 0){throw ('Module compile failed: '+$name)}
        $savedOutput=Join-Path $stageRoot 'compile_output.txt'
        if(-not (Test-Path -LiteralPath $savedOutput) -or
            (Select-String -LiteralPath $savedOutput -Pattern 'ASO 32K branch detected' -Quiet)){throw ('Missing healthy Output evidence: '+$name)}
    }
    foreach($swf in @('scripts/asLoader.swf','scripts/asLoaderShared.swf','scripts/asLoaderLogic.swf')) {
        & node tools/swf-function-sizes.js $swf --max 60000 --top 3
        if($LASTEXITCODE -ne 0){throw ('AS2 function limit: '+$swf)}
    }
    & node tools/audit-as2-class-embedding.js --swf scripts/asLoader.swf
    if($LASTEXITCODE -ne 0){throw 'Complete loader ownership check failed.'}
    & node tools/check-as2-inheritance-order.js --modules
    if($LASTEXITCODE -ne 0){throw 'Module initialization order failed.'}
    & node tools/assemble-collapsed-frame.js --check
    if($LASTEXITCODE -ne 0){throw 'Boot sources changed during compilation.'}
    & $script:PythonExe -B -X utf8 tools/build-choice-rewards.py --check
    if($LASTEXITCODE -ne 0){throw 'Reward catalog sources changed during compilation.'}
    & $script:PythonExe -B -X utf8 tools/build-asloader-modules.py --check
    if($LASTEXITCODE -ne 0){throw 'Module inputs changed during compilation.'}
    $receipt.state='compiled'
    Update-Cf7SkillCatalog
    $result=0
} catch {
    $receipt.error=$_.Exception.Message
    Write-Host ('[ERROR] '+$receipt.error)
} finally {
    $receipt.endedUtc=[DateTime]::UtcNow.ToString('o')
    if($runRoot){[IO.File]::WriteAllText((Join-Path $runRoot 'receipt.json'),($receipt|ConvertTo-Json -Depth 8),[Text.UTF8Encoding]::new($false));Write-Host ('[INFO] Module receipt: '+(Join-Path $runRoot 'receipt.json'))}
    if($null -eq $previousLease){Remove-Item Env:CF7_FLASH_COMPILE_LEASE -ErrorAction SilentlyContinue}else{$env:CF7_FLASH_COMPILE_LEASE=$previousLease}
    if($null -eq $previousMachineLease){Remove-Item Env:CF7_FLASH_MACHINE_LEASE -ErrorAction SilentlyContinue}else{$env:CF7_FLASH_MACHINE_LEASE=$previousMachineLease}
    if($activeLockMetaPath){Clear-Cf7ActiveLockMetadata -MetadataPath $activeLockMetaPath}
    if($machineMutex){$machineMutex.ReleaseMutex();$machineMutex.Dispose()}
    if($mutex){$mutex.ReleaseMutex();$mutex.Dispose()}
    Pop-Location
}
exit $result
