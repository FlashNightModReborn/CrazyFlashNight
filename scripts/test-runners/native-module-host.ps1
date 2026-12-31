# Native tests only. The game has a resident and a shared class module.
# Preload them before entering the original suite at frame 2. No boot/game entry is run.
function Add-Cf7NativeModuleFrames {
    param([string]$Xml,[string]$Loader)
    # Keep authored instances on their own layer. Only the first keyframe spans
    # both the asynchronous library load and the original test entry.
    $first='<DOMFrame index="0" keyMode="9728">'
    $next='<DOMFrame index="1" keyMode="9728">'
    $frames=[regex]::Matches($Xml,'<DOMFrame\b[^>]*>')
    $actions=[regex]::Matches($Xml,'(?s)<Actionscript>.*?</Actionscript>')
    $frameEnd=$Xml.IndexOf('</DOMFrame>')
    if ([regex]::Matches($Xml,'<DOMLayer\b').Count -ne 1 -or !$Xml.Contains('<layers>') -or
        $frames.Count -notin @(1,2) -or $frames[0].Value -cne $first -or
        ($frames.Count -eq 2 -and $frames[1].Value -cne $next) -or
        $actions.Count -ne 1 -or !$actions[0].Value.Contains('#include "../TestLoader.as"') -or
        [regex]::Matches($Xml,'#include "\.\./TestLoader\.as"').Count -ne 1 -or
        $actions[0].Index -gt $frameEnd -or
        [regex]::Matches($Xml.Substring(0,$frameEnd),'(?s)<elements>.+?</elements>').Count -ne 1) {
        throw 'Unexpected native test timeline.'
    }
    $original=$actions[0].Value
    $Xml=$Xml.Replace($original,'').Replace($first,'<DOMFrame index="0" duration="2" keyMode="9728">').
        Replace($next,'<DOMFrame index="2" keyMode="9728">')
    $entry=$original.Replace('<![CDATA[#include','<![CDATA[stop();'+[Environment]::NewLine+'#include')
    $loadAction='<Actionscript><script><![CDATA['+$Loader+']]></script></Actionscript>'
    $layer='<DOMLayer name="Library bootstrap"><frames>'+$first+$loadAction+'<elements/></DOMFrame>'+
        $next+$entry+'<elements/></DOMFrame></frames></DOMLayer>'
    return $Xml.Replace('<layers>','<layers>'+$layer)
}

function Set-Cf7NativeTestLibraries {
    param([string]$Project,[string]$HostPath,[switch]$ScriptsOutput,[switch]$IncludeBootClasses)
    if ((Split-Path $HostPath -Leaf) -notlike 'tmp-*') {throw 'Expected a temporary test host.'}
    $ErrorActionPreference='Stop'
    $utf8=[Text.UTF8Encoding]::new($false)
    # The overlay also contains test and boot sources. Never compile yesterday's mirror.
    & python -B -X utf8 (Join-Path $Project 'tools/build-asloader-modules.py')
    if ($LASTEXITCODE) { throw 'Could not refresh the boot classpath.' }
    $receipt=Get-Content -LiteralPath (Join-Path $Project 'scripts/asLoader.settings-compat.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach($file in 'asLoader.swf','asLoaderShared.swf'){
        $key=if($file -eq 'asLoader.swf'){'resident'}else{'shared'}
        $sha=(Get-FileHash -LiteralPath (Join-Path $Project "scripts/$file")).Hash
        $entry=$receipt.modules.$key
        if ($entry.sha256 -ne $sha -or $entry.compileOrigin.compilerErrors -ne 0 -or $entry.compileOrigin.compilerWarnings -ne 0){throw "Unverified test library $file"}
        Write-Output "Native test module $file $sha"
    }
    if (!(Test-Path -LiteralPath (Join-Path $Project 'tmp/asloader-modules/boot/types/org/flashNight/arki/unit/CombatLoad.as'))) {throw 'Regenerate the module project first.'}
    $doc=Join-Path $HostPath 'DOMDocument.xml'
    $profile=Join-Path $HostPath 'PublishSettings.xml'
    $xml=[IO.File]::ReadAllText($doc,$utf8)
    $settings=[IO.File]::ReadAllText($profile,$utf8)
    # Boot class initializers may extend / access shared classes. Delay them until onLoadInit.
    if (!$settings.Contains('<PackageExportFrame>1</PackageExportFrame>')) {throw 'Unexpected package export frame.'}
    $settings=$settings.Replace('<PackageExportFrame>1</PackageExportFrame>','<PackageExportFrame>2</PackageExportFrame>')
    $old='<PackagePaths>类定义;</PackagePaths>'
    $paths='<PackagePaths>../tmp/asloader-modules/boot/types;类定义;</PackagePaths>'
    $marker='#include "../TestLoader.as"'
    if(!$xml.Contains($marker) -or !$settings.Contains($old)){ throw 'Unexpected RSL test layout.' }
    $loader=@'
stop();
_root.__libPhase=0;
_root.__libListener={};
_root.__libPlayer=new MovieClipLoader();
_root.__libListener.onLoadError=function(mc:MovieClip,reason:String):Void {trace("[FAIL] Native library load "+reason);};
_root.__libListener.onLoadInit=function(mc:MovieClip):Void {
    mc._lockroot=false;
    if (_root.__libPhase==0) {
        _root.__libPhase=1;
        _root.__libPlayer.loadClip("scripts/asLoaderShared.swf",_root.createEmptyMovieClip("__testShared",9001));
    } else if (_root.__libPhase==1) {
        _root.__libPhase=2;
        trace("Native libraries ready: "+typeof _global.org.flashNight.arki.unit.CombatLoad);
        _root.gotoAndStop(2);
    }
};
_root.__libPlayer.addListener(_root.__libListener);
_root.__libPlayer.loadClip("scripts/asLoader.swf",_root.createEmptyMovieClip("__testResident",9000));
'@
    if ($ScriptsOutput) { $loader=$loader.Replace('scripts/asLoader','asLoader') }
    $xml=Add-Cf7NativeModuleFrames $xml $loader
    if ($IncludeBootClasses) {
        # Shared signatures hide transitive references to boot-owned classes from CS6.
        # Link only class names from the generated roots, without running the game entry.
        $boot=(Get-Content -LiteralPath (Join-Path $Project 'tools/asloader-modules.json') -Encoding UTF8 -Raw | ConvertFrom-Json).boot
        $roots=Get-Content -LiteralPath (Join-Path $Project 'scripts/asLoaderModuleRoots/boot.as') -Encoding UTF8
        if (!$boot.entryClass -or $roots -cnotcontains ($boot.entryClass+';')) { throw 'Missing boot entry in generated roots.' }
        $refs=foreach ($name in $boot.classes) {
            if ($name -cne $boot.entryClass -and $roots -ccontains ($name+';')) { $name+';' }
        }
        if (!$refs) { throw 'No boot class roots for native tests.' }
        $xml=$xml.Replace($marker,($refs -join [Environment]::NewLine)+[Environment]::NewLine+$marker)
    }
    [IO.File]::WriteAllText($doc,$xml,$utf8)
    [IO.File]::WriteAllText($profile,$settings.Replace($old,$paths),$utf8)
}

function New-Cf7LibraryTestCopy {
    param([string]$Project,[ValidateSet('HuofengNativeHost','TestLoader','Cf6FixedChapterHost')][string]$Source='TestLoader',
          [switch]$IncludeBootClasses)
    $inputDir=Join-Path $Project ('scripts/'+$Source)
    $leaf=switch ($Source) {
        'TestLoader' {'tmp-combat-load-host'}
        'HuofengNativeHost' {'tmp-huofeng-module-host'}
        default {"tmp-$Source"}
    }
    $dir=Join-Path $Project ('scripts/'+$leaf)
    [void][IO.Directory]::CreateDirectory($dir)
    foreach($entry in @($Source+'.xfl')+@('DOMDocument.xml','PublishSettings.xml','LIBRARY')) {
        $origin=Join-Path $inputDir $entry
        $dest=Join-Path $dir $entry
        if ((Test-Path $origin -PathType Leaf) -and (Test-Path $dest -PathType Leaf) -and
            (Get-FileHash -LiteralPath $origin).Hash -eq (Get-FileHash -LiteralPath $dest).Hash) {continue}
        Copy-Item -LiteralPath $origin -Destination $dir -Force -Recurse
    }
    $path=Join-Path $dir 'PublishSettings.xml'
    $data=[IO.File]::ReadAllText($path,[Text.Encoding]::UTF8).
        Replace('<defaultNames>1</defaultNames>','<defaultNames>0</defaultNames>').
        Replace('<flashDefaultName>1</flashDefaultName>','<flashDefaultName>0</flashDefaultName>').
        Replace('<flashFileName>TestLoader.swf</flashFileName>','<flashFileName>CombatLoadNativeHost.swf</flashFileName>')
    [IO.File]::WriteAllText($path,$data,[Text.UTF8Encoding]::new($false))
    Set-Cf7NativeTestLibraries -Project $Project -HostPath $dir -ScriptsOutput -IncludeBootClasses:$IncludeBootClasses
}
