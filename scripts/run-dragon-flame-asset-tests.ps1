[CmdletBinding()]
param(
    [switch]$Baseline,
    [ValidateRange(1,3600)][int]$TimeoutSeconds=600
)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'flash-toolchain/host-binding.ps1')
$root=Split-Path -Parent $PSScriptRoot
$mutex=Enter-Cf7RunnerPreparation $root
try {
    # Keep the AS2 include base in scripts/ and the RSL URL base at the game root.
    $seed=Join-Path $PSScriptRoot 'ShootReloadNativeHost'
    $target=Join-Path $PSScriptRoot 'tmp-dragon-flame-host'
    [void](New-Item -ItemType Directory -Force -Path (Join-Path $target 'LIBRARY'))
    $utf8=[Text.UTF8Encoding]::new($false)
    $proxy=Join-Path $target 'DragonFlameHost.xfl'
    if (!(Test-Path -LiteralPath $proxy)) {
        Copy-Item -LiteralPath (Join-Path $seed 'ShootReloadNativeHost.xfl') -Destination $proxy
    }
    $settings=[IO.File]::ReadAllText((Join-Path $seed 'PublishSettings.xml')).
        Replace('<PackagePaths>scripts/类定义;scripts;</PackagePaths>','<PackagePaths>类定义;</PackagePaths>').
        Replace('<defaultNames>1</defaultNames>','<defaultNames>0</defaultNames>').
        Replace('<flashDefaultName>1</flashDefaultName>','<flashDefaultName>0</flashDefaultName>').
        Replace('>ShootReloadNativeHost.swf<','>../tmp-DragonFlameHost.swf<')
    [IO.File]::WriteAllText((Join-Path $target 'PublishSettings.xml'),$settings,$utf8)

    [xml]$map=Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $root 'data/items/asset_source_map.xml')
    $includes=''; $instances=''; $i=0
    foreach ($anchor in '加载MC库-00','加载MC库0','3XD的素材','雾人调整装备','雾人整合特效') {
        $url=$map.SelectSingleNode("//asset[@id='$anchor']").swf
        if ($Baseline -and $anchor -eq '雾人整合特效') {
            # Use the original library in the test consumer only. Never swap the game SWF.
            $url='tmp/dragon-flame/original.swf'
            & python -B -X utf8 -c @'
from pathlib import Path
import hashlib, subprocess, sys
out = Path(sys.argv[1])
raw = out.read_bytes() if out.exists() else subprocess.check_output(
    ['git','-C',sys.argv[2],'cat-file','blob','8df36a5b61ab5b2e83a07d4dff1791071be72370'])
if hashlib.sha256(raw).hexdigest() != 'bb3aa7bf2608c2f79456af1e171496a051a7f9c309e80c94077dab555c8d004f':
    raise ValueError('Unrecognised #454 baseline; preserving existing file')
if not out.exists():
    out.parent.mkdir(parents=True, exist_ok=True)
    with out.open('xb') as f: f.write(raw)
'@ (Join-Path $root $url) $root
            if ($LASTEXITCODE) { throw 'Could not prepare the original #454 library.' }
        }
        $hash=(Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $root $url)).Hash
        Write-Host "$url $hash"
        $name="Import$i"
        $id='6af00454-{0:x8}' -f (1+$i)
        $symbol=[IO.File]::ReadAllText((Join-Path $seed 'LIBRARY/Import0.xml')).
            Replace('Import0',$name).Replace('6af00000-16400001',$id).
            Replace('加载MC库-00',$anchor).Replace('flashswf/arts/things0.swf',$url)
        [IO.File]::WriteAllText((Join-Path $target "LIBRARY/$name.xml"),$symbol,$utf8)
        $includes+='<Include href="{0}.xml" itemID="{1}"/>' -f $name,$id
        $instances+='<DOMSymbolInstance libraryItemName="{0}" name="__dragon{0}"/>' -f $name
        $i++
    }
    $dom=[IO.File]::ReadAllText((Join-Path $seed 'DOMDocument.xml')).Replace('../scripts/TestLoader.as','../TestLoader.as').Replace('射速回归','龙炎特效对照')
    $dom=$dom -replace '<symbols>.*?</symbols>',"<symbols>$includes</symbols>" -replace '<elements>.*?</elements>',"<elements>$instances</elements>"
    [IO.File]::WriteAllText((Join-Path $target 'DOMDocument.xml'),$dom,$utf8)
    $source=Join-Path $PSScriptRoot 'test-runners/dragon-flame'
    $template=[IO.File]::ReadAllText((Join-Path $source 'TestLoader.as.template')).
        Replace('__BASELINE__',$Baseline.IsPresent.ToString().ToLowerInvariant())
    $patterns=@('(?m)^DragonFlameAssetTest: [1-9]\d* passed, 0 failed; 8 shots, 40 contact frames\r?$')
    foreach ($n in 1..14) { $patterns+="(?m)^DF_FRAME $n " }
    [IO.File]::WriteAllText((Join-Path $target 'TestLoader.as.template'),$template,[Text.UTF8Encoding]::new($true))
    $suite='org.flashNight.arki.unit.Action.Shoot.tests.DragonFlameAssetTest'
    & (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') -DomainId dragon-flame `
        -CompileTargetRelativePath 'scripts/tmp-dragon-flame-host/DragonFlameHost.xfl' `
        -CompileSwfRelativePath 'tmp-DragonFlameHost.swf' `
        -TemplateRelativePath 'scripts/tmp-dragon-flame-host/TestLoader.as.template' `
        -SuiteRelativePaths ('scripts/类定义/'+$suite.Replace('.','/')+'.as') -SuiteFqns $suite `
        -ExpectedTracePatterns $patterns `
        -SuccessSummary 'Dragon flame: real RSL actors, muzzle, jet, burst, contact windows and teardown' `
        -TimeoutSeconds $TimeoutSeconds -AsyncBehaviorTimeoutSeconds $TimeoutSeconds
    # Keep measurements, not multi-megabyte pixel traces in the editor output panel.
    $label=if ($Baseline) {'baseline'} else {'current'}
    $output=Join-Path $root "tmp/dragon-flame/$label"
    [void](New-Item -ItemType Directory -Force -Path $output)
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'flashlog.txt') -Destination $output -Force
} finally {
    $mutex.ReleaseMutex()
    $mutex.Dispose()
}
