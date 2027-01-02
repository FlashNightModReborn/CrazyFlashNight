#Requires -Version 5.1
[CmdletBinding(DefaultParameterSetName='Offline')]
param(
    [Parameter(Mandatory=$true, ParameterSetName='Producer')][string]$RuntimeDirectory,
    [Parameter(ParameterSetName='Offline')][switch]$ReuseOnly
)

$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$player = Join-Path $PSScriptRoot 'player'
$base = Join-Path $root 'tmp\swf2es-dev'
$bin = Join-Path $base 'bin'
$stamp = '.projector.sha256'
$assets = @('index.html','player.js','codegen.wasm','LICENSES.txt')
$required = @('CF7.Swf2Es.Dev.exe','CF7.Swf2Es.Dev.dll','CF7.Swf2Es.Dev.deps.json',
    'CF7.Swf2Es.Dev.runtimeconfig.json','Microsoft.Web.WebView2.Core.dll',
    'Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll')

function Assert-ProjectorPath([string]$Path) {
    if (Test-Path -LiteralPath $Path) {
        $item = Get-Item -Force -LiteralPath $Path
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw "Linked development path refused: $Path"
        }
    }
}

function Get-ProjectorFileRow([string]$Directory, [string]$Name) {
    $path = Join-Path $Directory $Name
    Assert-ProjectorPath $path
    $sha = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
    if (!$sha) { throw "Cannot hash $Name" }
    return "$sha  $Name"
}

function Get-ProjectorInputs {
    Get-ProjectorFileRow $root 'global.json'
    if (!$producer) { Get-ProjectorFileRow $root 'launcher\resolve-dotnet.ps1' }
    foreach ($folder in @($PSScriptRoot, $player)) {
        foreach ($file in (Get-ChildItem -LiteralPath $folder -File | Sort-Object Name)) {
            if ($file.Extension -in '.ps1','.cs','.csproj','.json','.mjs','.html') {
                Get-ProjectorFileRow $root $file.FullName.Substring($root.Length + 1)
            }
        }
    }
}

function Get-ProjectorOutputs([string]$Directory, [string]$Prefix = '') {
    foreach ($item in (Get-ChildItem -LiteralPath (Join-Path $Directory $Prefix) -Force | Sort-Object Name)) {
        $key = $Prefix + $item.Name
        Assert-ProjectorPath $item.FullName
        if ($item.PSIsContainer) {
            Get-ProjectorOutputs $Directory ($key + '\')
        } elseif ($key -cne $stamp) {
            Get-ProjectorFileRow $Directory $key
        }
    }
}

function Get-ProjectorManifest([string]$Directory) {
    $rows = @(Get-ProjectorOutputs $Directory)
    foreach ($key in ($required + @($assets | ForEach-Object { 'player\' + $_ }))) {
        if (!(Test-Path -LiteralPath (Join-Path $Directory $key) -PathType Leaf)) {
            throw "Missing projector artifact: $key"
        }
    }
    return (@('cf7-swf2es-dev-v2') + $inputs + @('---') + $rows) -join [Environment]::NewLine
}

foreach ($path in @($root,(Join-Path $root 'tmp'),$base,$bin,$PSScriptRoot,$player)) {
    Assert-ProjectorPath $path
}
$producer = $PSCmdlet.ParameterSetName -eq 'Producer'
if ($producer) {
    $runtime = (Resolve-Path -LiteralPath $RuntimeDirectory -ErrorAction Stop).ProviderPath
    Assert-ProjectorPath $runtime
    $bin = Join-Path $runtime 'swf2es'
    if (Test-Path -LiteralPath $bin) { throw "Refusing to merge into an existing runtime: $bin" }
}
$record = Join-Path $bin $stamp
Assert-ProjectorPath $record
if (!$producer -and (Test-Path -LiteralPath $record -PathType Leaf)) {
    try {
        $inputs = @(Get-ProjectorInputs)
        if ([IO.File]::ReadAllText($record) -ceq (Get-ProjectorManifest $bin)) {
            Write-Host 'swf2es 0.1.78 development projector: verified cached files.'
            return
        }
    } catch {
        if ($ReuseOnly) { throw }
    }
}
if ($ReuseOnly) { throw 'Missing or stale swf2es development projector. Rebuild without -ReuseOnly.' }
$inputs = @(Get-ProjectorInputs)

# The runtime producer binds the exact SDK via check-runtime-build-env.ps1.
# Its clean materialization does not contain the offline SDK resolver.
if ($producer -and $env:CF7_DOTNET_EXE) {
    $dotnet = (Resolve-Path -LiteralPath $env:CF7_DOTNET_EXE -ErrorAction Stop).ProviderPath
} else {
    . (Join-Path $root 'launcher\resolve-dotnet.ps1')
    $dotnet = Resolve-Cf7Dotnet -ProjectRoot $root
}
$node = Get-Command node.exe -CommandType Application -All -ErrorAction SilentlyContinue |
    Where-Object { $_.Version -ge [Version]'22.18.0' } | Sort-Object Version -Descending | Select-Object -First 1
if (!$node) { throw 'Node.js 22.18 or newer is required to build the development player.' }
$npm = Join-Path (Split-Path -Parent $node.Source) 'node_modules\npm\bin\npm-cli.js'
if (!(Test-Path -LiteralPath $npm -PathType Leaf)) {
    $npmCmd = Get-Command npm.cmd -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($npmCmd) { $npm = Join-Path (Split-Path -Parent $npmCmd.Source) 'node_modules\npm\bin\npm-cli.js' }
}
if (!(Test-Path -LiteralPath $npm -PathType Leaf)) { throw 'Install npm with Node.js before building the development player.' }
# Runtime producers take a private, normalized snapshot, so neither npm ci nor
# MSBuild write to a checked-out source directory. Keep offline output separate.
$id = [Guid]::NewGuid().ToString('N')
$scratch = if ($producer -and $env:CF7_RUNTIME_JOB_TEMP) {
    (Resolve-Path -LiteralPath $env:CF7_RUNTIME_JOB_TEMP -ErrorAction Stop).ProviderPath
} else { $base }
Assert-ProjectorPath $scratch
$job = Join-Path $scratch ("swf-" + $id)
$client = Join-Path $job 'player'
$publish = Join-Path $job 'publish'
$stage = Join-Path $job 'payload'
$previous = Join-Path $base ("previous-" + $id)
[void][IO.Directory]::CreateDirectory($client)
$utf8 = [Text.UTF8Encoding]::new($false, $true)
foreach ($folder in @($PSScriptRoot, $player)) {
    foreach ($file in (Get-ChildItem -LiteralPath $folder -File)) {
        if ($file.Extension -notin '.cs','.csproj','.json','.mjs','.html') { continue }
        Assert-ProjectorPath $file.FullName
        $dest = Join-Path $job $file.FullName.Substring($PSScriptRoot.Length + 1)
        $sourceText = [IO.File]::ReadAllText($file.FullName,$utf8)
        [IO.File]::WriteAllText($dest, $sourceText.Replace("`r`n","`n"), $utf8)
    }
}
Push-Location -LiteralPath $client
try {
    & $node.Source $npm ci --prefer-offline --ignore-scripts --include=dev --include=optional --no-audit --no-fund | Out-Host
    if ($LASTEXITCODE -ne 0) { throw 'Locked npm install failed.' }
    $cases = @(Get-ChildItem -LiteralPath $client -Filter '*.test.mjs' -File | Sort-Object Name | ForEach-Object { $_.Name })
    if ($cases -notcontains 'bridge.test.mjs' -or $cases -notcontains 'clock.test.mjs') { throw 'Missing player adapter tests.' }
    & $node.Source --test @cases | Out-Host
    if ($LASTEXITCODE -ne 0) { throw 'Player adapter tests failed.' }
    & $node.Source build.mjs | Out-Host
    if ($LASTEXITCODE -ne 0) { throw 'Player build failed.' }
} finally { Pop-Location }


$project = Join-Path $job 'DevProjector.csproj'
Push-Location -LiteralPath $root
try {
    & $dotnet publish $project -c Release -r win-x64 --self-contained false -o $publish `
        -p:RestoreLockedMode=true -p:NuGetAudit=false -p:ContinuousIntegrationBuild=true `
        -p:ImportDirectoryBuildProps=false -p:ImportDirectoryBuildTargets=false `
        -p:Deterministic=true -p:EnableSourceControlManagerQueries=false `
        -p:DebugType=None -p:DebugSymbols=false -p:UseSharedCompilation=false | Out-Host
    if ($LASTEXITCODE -ne 0) { throw 'Locked projector publish failed.' }
} finally { Pop-Location }
[void][IO.Directory]::CreateDirectory($stage)
foreach ($name in $required) {
    Copy-Item -LiteralPath (Join-Path $publish $name) -Destination $stage
}
$target = Join-Path $stage 'player'
[void][IO.Directory]::CreateDirectory($target)
foreach ($name in $assets) {
    Copy-Item -LiteralPath (Join-Path $client "dist\$name") -Destination $target
}
if (($inputs -join '|') -cne (@(Get-ProjectorInputs) -join '|')) { throw 'Sources changed during projector build.' }
$manifest = Get-ProjectorManifest $stage
if ($producer) {
    # Runtime v2 covers all eleven files with the same payload manifest as Core.
    Copy-Item -LiteralPath $stage -Destination $bin -Recurse
    if ($manifest -cne (Get-ProjectorManifest $bin)) { throw 'Runtime projector differs from the checked publish.' }
    Write-Host 'swf2es 0.1.78 projector: verified runtime payload.'
    return
}
[IO.File]::WriteAllText((Join-Path $stage $stamp), $manifest)
if ([IO.Directory]::Exists($bin)) { [IO.Directory]::Move($bin, $previous) }
try {
    [IO.Directory]::Move($stage, $bin)
} catch {
    if ([IO.Directory]::Exists($previous) -and ![IO.Directory]::Exists($bin)) {
        [IO.Directory]::Move($previous, $bin)
    }
    throw
}
Write-Host 'swf2es 0.1.78 development projector: built and verified.'
