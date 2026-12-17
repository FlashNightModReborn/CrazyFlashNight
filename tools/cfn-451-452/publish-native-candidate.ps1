[CmdletBinding()]
param([switch]$Publish, [ValidateRange(60,3600)][int]$TimeoutSeconds=900, [switch]$VerifyRecordedOutputs)
$ErrorActionPreference='Stop'
$repo=Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$closurePath=Join-Path $repo 'docs/reports/CFN-451-452/assets/art-publish-closure.json'
$closure=Get-Content -LiteralPath $closurePath -Raw -Encoding UTF8 | ConvertFrom-Json
if($closure.TargetCount -ne 33 -or $closure.targets.Count -ne 33){throw 'Unexpected native art closure.'}
if($VerifyRecordedOutputs){
    if($Publish){throw '-VerifyRecordedOutputs is read-only and cannot be combined with -Publish.'}
    $record=Get-Content -LiteralPath (Join-Path $repo 'docs/reports/CFN-451-452/verified-outputs.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    $entries=@($record.asLoader.psobject.Properties | ForEach-Object { $_.Value }) + @($record.art) + @($record.stageXml)
    $expected=@('scripts/asLoader.swf','scripts/asLoaderShared.swf','scripts/asLoaderLogic.swf') + @($closure.targets.VerifySwf)
    $actual=@($entries | ForEach-Object { if($_.output){$_.output}else{$_.path} })
    if($record.integrationParent -ne $closure.baseline -or $entries.Count -ne 43 -or
       @($record.stageXml).Count -ne 7 -or @($actual | Sort-Object -Unique).Count -ne 43 -or
       (Compare-Object $expected @($actual | Where-Object { $_ -like '*.swf' }))){
        throw 'Inconsistent native SWF and stage XML inventory.'
    }
    foreach($entry in $entries){
        $rel=if($entry.output){$entry.output}else{$entry.path}
        if($rel -notmatch '^(scripts/asLoader(Logic|Shared)?\.swf|flashswf/arts/.+\.swf|data/stages/.+\.xml)$' -or
           $rel.Contains('..') -or (Get-FileHash -LiteralPath (Join-Path $repo $rel) -Algorithm SHA256).Hash -ne $entry.sha256){
            throw ('File differs from the locally verified build: '+$rel)
        }
    }
    Write-Output 'Recorded file hashes match: 3 asLoader modules, 33 art SWFs, 7 stage XML files.'
    return
}
Write-Output 'Native candidate: asLoader three modules plus 33 explicit art targets. No main/Things-new topology rebuild.'
$closure.targets | Select-Object Target,VerifySwf | Format-Table -AutoSize
if(-not $Publish){
    Write-Output 'Plan only. Verify current module-owned sources, author fonts, CS6 binding and URI lengths before -Publish. See LOCAL_RESULTS.md.'
    return
}
$missing=@()
# The historical Cfx list was an integration incident, not a permanent dependency.
# Follow the same ownership catalog as the standard module generator after retirement.
$modules=Get-Content -LiteralPath (Join-Path $repo 'tools/asloader-modules.json') -Raw -Encoding UTF8 | ConvertFrom-Json
if($modules.schema -ne 'cf7-asloader-modules.v1'){throw 'Unsupported production module catalog.'}
foreach($module in @('resident','shared','boot')){
    foreach($name in $modules.$module.classes){
        $relative='scripts/类定义/'+$name.Replace('.','/')+'.as'
        if(-not(Test-Path -LiteralPath (Join-Path $repo $relative))){$missing+=$name}
    }
}
if($missing.Count -gt 0){throw ('Missing production module sources: '+($missing -join ', ')+'. Restore matching production sources; never generate placeholder classes.')}
foreach($target in $closure.targets){
    foreach($source in $target.ChangedSourceFiles){
        $absolute=Join-Path $repo $source.path
        if(-not(Test-Path -LiteralPath $absolute)){throw ('Missing candidate source: '+$source.path)}
        if((Get-FileHash -LiteralPath $absolute -Algorithm SHA256).Hash.ToLowerInvariant() -ne $source.sha256){
            throw ('Candidate art source differs from reviewed closure: '+$source.path)
        }
    }
}
Push-Location $repo
try{
    & node tools/assemble-collapsed-frame.js
    if($LASTEXITCODE -ne 0){throw 'Frame assembly failed.'}
    & python tools/build-asloader-modules.py
    if($LASTEXITCODE -ne 0){throw 'Full module source generation failed.'}
    & python tools/build-asloader-modules.py --check
    if($LASTEXITCODE -ne 0){throw 'Module source check failed.'}
    & powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File scripts/publish-asloader-modules.ps1 -ForceFull -TimeoutSeconds $TimeoutSeconds
    if($LASTEXITCODE -ne 0){throw 'Native asLoader bundle publish failed; do not continue with art.'}
    foreach($target in $closure.targets){
        & powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File scripts/compile_test.ps1 -Target $target.Target -PublishOnly -VerifySwf $target.VerifySwf -TimeoutSeconds $TimeoutSeconds
        if($LASTEXITCODE -ne 0){throw ('Native asset publish failed: '+$target.Target)}
    }
    Write-Output 'Native publishes returned success. Verify per-target fresh compiler evidence, then run focused suites and the native playtest matrix before activation.'
}finally{Pop-Location}
