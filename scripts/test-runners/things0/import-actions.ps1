# The standalone regression hosts import only their own dependencies.
# Keep ShootReloadNativeHost as a one-anchor seed for other test generators.
function Add-Cf7ActionImports {
    param([string]$Project, [string]$HostPath, [string[]]$Modules)
    $ErrorActionPreference = 'Stop'
    if ((Split-Path $HostPath -Leaf) -notlike 'tmp-*') { throw 'Only write a temporary test host.' }
    $utf8 = [Text.UTF8Encoding]::new($false)
    $layout = Get-Content -LiteralPath (Join-Path $Project 'tools/things0/modules.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    $doc = Join-Path $HostPath 'DOMDocument.xml'
    $seed = [IO.File]::ReadAllText((Join-Path $Project 'scripts/ShootReloadNativeHost/LIBRARY/Import0.xml'), $utf8)
    $xml = [IO.File]::ReadAllText($doc, $utf8)
    if (!$xml.Contains('libraryItemName="Import0"') -or $xml.Contains('ActionImport') -or
        [regex]::Matches($xml, '</elements>').Count -ne 1) { throw 'Unexpected test host seed.' }
    $index = 0
    foreach ($key in $Modules) {
        $module = $layout.modules.$key
        if (!$module.anchor -or !$module.path) { throw "Unknown things0 module $key" }
        $index++
        $name = 'ActionImport' + $index
        $id = '6af00000-164200' + $index.ToString('D2')
        $url = $module.path + '.swf'
        if (!(Test-Path -LiteralPath (Join-Path $Project $url) -PathType Leaf)) { throw "Missing $url" }
        $symbol = $seed.Replace('Import0',$name).Replace('6af00000-16400001',$id).
            Replace('加载MC库-00',$module.anchor).Replace('flashswf/arts/things0.swf',$url)
        if (!$symbol.Contains($module.anchor) -or !$symbol.Contains($url)) { throw 'Unexpected Import0 layout.' }
        [IO.File]::WriteAllText((Join-Path $HostPath "LIBRARY/$name.xml"), $symbol, $utf8)
        $xml = $xml.Replace('</symbols>', ('<Include href="{0}.xml" itemID="{1}" loadImmediate="false"/></symbols>' -f $name,$id)).
            Replace('</elements>', ('<DOMSymbolInstance libraryItemName="{0}"/></elements>' -f $name))
    }
    [IO.File]::WriteAllText($doc,$xml,$utf8)
}

# Put the document in scripts/ so relative AS2 #includes find ../macros.
# Keep the published host at its original URL, which also controls RSL resolution.
function New-Cf7ActionModuleHost {
    param([string]$Project, [ValidateSet('MovementDirectionHost','ShootReloadNativeHost','RockQueenNativeHost')][string]$Seed)
    $ErrorActionPreference='Stop'
    . (Join-Path $Project 'scripts/test-runners/native-module-host.ps1')
    $source=if ($Seed -eq 'MovementDirectionHost') { Join-Path $Project $Seed } else { Join-Path $Project "scripts/$Seed" }
    $folder=Join-Path $Project "scripts/tmp-things0-$Seed"
    $library=Join-Path $folder 'LIBRARY'
    [void][IO.Directory]::CreateDirectory($library)
    foreach ($src in Get-ChildItem -LiteralPath (Join-Path $source 'LIBRARY') -File -Filter '*.xml') {
        [IO.File]::Copy($src.FullName,(Join-Path $library $src.Name),$true)
    }
    [IO.File]::Copy((Join-Path $source "$Seed.xfl"),(Join-Path $folder "$Seed.xfl"),$true)
    $utf8=[Text.UTF8Encoding]::new($false)
    $doc=[IO.File]::ReadAllText((Join-Path $source 'DOMDocument.xml'),$utf8).Replace('../scripts/TestLoader.as','../TestLoader.as')
    $profile=[IO.File]::ReadAllText((Join-Path $source 'PublishSettings.xml'),$utf8).
        Replace('<defaultNames>1</defaultNames>','<defaultNames>0</defaultNames>').
        Replace('<flashDefaultName>1</flashDefaultName>','<flashDefaultName>0</flashDefaultName>').
        Replace('<PackagePaths>scripts/类定义;scripts;</PackagePaths>','<PackagePaths>类定义;</PackagePaths>').
        Replace('<PackagePaths>scripts/类定义;</PackagePaths>','<PackagePaths>类定义;</PackagePaths>')
    $inside=$Seed -eq 'RockQueenNativeHost'
    $output=if ($inside) { 'RockQueenNativeHost.swf' } elseif ($Seed -eq 'ShootReloadNativeHost') { '../tmp-dimension-slash-host.swf' } else { '../MovementDirectionHost.swf' }
    $profile=$profile.Replace("<flashFileName>$Seed.swf</flashFileName>","<flashFileName>$output</flashFileName>")
    if (!$profile.Contains("<flashFileName>$output</flashFileName>")) { throw "Unable to set the test output for $Seed" }
    [IO.File]::WriteAllText((Join-Path $folder 'DOMDocument.xml'),$doc,$utf8)
    [IO.File]::WriteAllText((Join-Path $folder 'PublishSettings.xml'),$profile,$utf8)
    if ($Seed -eq 'ShootReloadNativeHost') {
        Add-Cf7ActionImports -Project $Project -HostPath $folder -Modules @('weapon')
    }
    Set-Cf7NativeTestLibraries -Project $Project -HostPath $folder -ScriptsOutput:$inside
}
