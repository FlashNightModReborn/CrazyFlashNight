function Test-Cf7PathInRoot {
    param([string]$Path, [string]$Root)
    $prefix = $Root.TrimEnd('\') + '\'
    return $Path -ieq $Root -or $Path.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)
}

function Get-Cf7CompilePath {
    param([string]$Path, [string]$ProjectRoot, [switch]$AllowMissing)

    if ([string]::IsNullOrWhiteSpace($Path) -or $Path -match '[\x00-\x1f<>|?*"]') {
        throw "INVALID_PATH: $Path"
    }
    $absolute = $Path -match '^[a-zA-Z]:[\\/]'
    if (($absolute -and $Path.Substring(2).Contains(':')) -or
        (-not $absolute -and ([IO.Path]::IsPathRooted($Path) -or $Path.Contains(':')))) {
        throw "UNSUPPORTED_PATH: use a local drive path or a path relative to the repository: $Path"
    }
    $full = if ($absolute) { [IO.Path]::GetFullPath($Path) } else {
        [IO.Path]::GetFullPath([IO.Path]::Combine($ProjectRoot, $Path))
    }
    if (-not $absolute -and -not (Test-Cf7PathInRoot $full $ProjectRoot)) {
        throw "OUTSIDE_REPOSITORY: $Path"
    }
    $root = [IO.Path]::GetPathRoot($full)
    $cursor = $root
    foreach ($part in $full.Substring($root.Length).Split([char[]]'\', [StringSplitOptions]::RemoveEmptyEntries)) {
        $cursor = [IO.Path]::Combine($cursor,$part)
        try { $item = Get-Item -LiteralPath $cursor -Force -ErrorAction Stop }
        catch [System.Management.Automation.ItemNotFoundException] {
            if ($AllowMissing) { continue }
            throw "PATH_NOT_FOUND: $cursor"
        }
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "REPARSE_POINT: $cursor" }
        # Compare long names even if a caller used an NTFS short-name alias.
        $cursor = [IO.Path]::Combine([IO.Path]::GetDirectoryName($cursor), $item.Name)
    }
    return $cursor
}

function ConvertTo-Cf7DocumentUri {
    param([string]$Path)
    $parts = foreach ($part in $Path.Substring(3).Split([char]'\')) {
        [Uri]::EscapeDataString($part)
    }
    return 'file:///' + $Path.Substring(0,1) + '|/' + ($parts -join '/')
}

function Assert-Cf7XflDocument {
    param([string]$Entry, [string]$ProjectRoot)
    $dom = Get-Cf7CompilePath ([IO.Path]::Combine([IO.Path]::GetDirectoryName($Entry), 'DOMDocument.xml')) $ProjectRoot
    $settings = [Xml.XmlReaderSettings]::new()
    $settings.DtdProcessing = [Xml.DtdProcessing]::Prohibit
    $settings.XmlResolver = $null
    # Some existing Adobe XFLs declare "utf8" and contain authoring-only values
    # later in the timeline. Preflight validates the root; CS6 owns the document body.
    $stream = [IO.StreamReader]::new($dom, [Text.UTF8Encoding]::new($false,$true), $true)
    try {
        $reader = [Xml.XmlReader]::Create($stream, $settings)
        try {
            if ($reader.MoveToContent() -ne [Xml.XmlNodeType]::Element -or $reader.LocalName -cne 'DOMDocument' -or
                $reader.NamespaceURI -cne 'http://ns.adobe.com/xfl/2008/') { throw "INVALID_XFL_DOM: $dom" }
        } finally { $reader.Dispose() }
    } finally { $stream.Dispose() }
}

function Resolve-Cf7CompileTarget {
    param([string]$Target, [string]$ProjectRoot, [string]$VerifySwf, [switch]$PublishOnly,
          [string]$ModuleWorkspace, [switch]$ModuleChild, [switch]$FocusedChild)

    if ([string]::IsNullOrWhiteSpace($Target)) { throw 'MISSING_TARGET: specify test, publish, main or a local FLA/XFL.' }
    $alias = $null
    switch -Regex ($Target.ToLower()) {
        '^(test|testloader)$'     { $alias = 'test' }
        '^(publish|asloader)$'    { $alias = 'publish' }
        '^(main|mainfile|empire)$' { $alias = 'main' }
        default { }
    }
    $kind = 'exact_file'
    $mode = if ($PublishOnly) { 'publish' } else { 'test' }
    $inputPath = $Target
    $expected = $null
    if ($alias) {
        $kind = 'alias'
        switch ($alias) {
            'test'    { $inputPath = 'scripts/TestLoader/TestLoader.xfl'; $expected = 'scripts/TestLoader.swf' }
            'publish' { $inputPath = 'scripts/asLoader/asLoader.xfl'; $expected = 'scripts/asLoader.swf'; $mode = 'publish' }
            'main'    { $inputPath = 'CRAZYFLASHER7MercenaryEmpire/CRAZYFLASHER7MercenaryEmpire.xfl'
                        $expected = 'CRAZYFLASHER7MercenaryEmpire.swf'; $mode = 'publish' }
        }
    }
    $file = Get-Cf7CompilePath $inputPath $ProjectRoot
    $item = Get-Item -LiteralPath $file -Force -ErrorAction Stop
    if ($item.PSIsContainer) {
        if ($ModuleWorkspace -or $ModuleChild -or $FocusedChild) { throw "EXACT_FILE_REQUIRED: $Target" }
        $entries = @(Get-ChildItem -LiteralPath $file -File -Force -ErrorAction Stop |
            Where-Object Extension -ieq '.xfl' | Sort-Object Name)
        if ($entries.Count -eq 0) { throw "NO_XFL_ENTRY: $file" }
        if ($entries.Count -gt 1) { throw "AMBIGUOUS_TARGET: $file ($($entries.Name -join ', '))" }
        $file = Get-Cf7CompilePath $entries[0].FullName $ProjectRoot
        $kind = 'xfl_directory'
    }
    $ext = [IO.Path]::GetExtension($file)
    if ($ext -notin @('.fla','.xfl')) { throw "UNSUPPORTED_TARGET: $file" }
    if ($ext -ieq '.xfl') { Assert-Cf7XflDocument $file $ProjectRoot }

    $catalogRoot = $ProjectRoot
    $boundary = 'repository'
    if ($ModuleWorkspace) {
        $catalogRoot = Get-Cf7CompilePath $ModuleWorkspace $ProjectRoot
        $boundary = 'approved_workspace'
    } elseif (-not (Test-Cf7PathInRoot $file $ProjectRoot)) {
        if ($FocusedChild -or $ModuleChild -or $kind -ne 'exact_file') { throw "OUTSIDE_REPOSITORY: $file" }
        $boundary = 'external_explicit'
    }
    $moduleName = $null
    $catalogPath = Join-Path $catalogRoot 'tools/asloader-modules.json'
    if ($ext -ieq '.xfl' -and -not $alias -and (Test-Path -LiteralPath $catalogPath -PathType Leaf)) {
        $catalog = Get-Content -LiteralPath $catalogPath -Raw -Encoding UTF8 | ConvertFrom-Json
        foreach ($name in @('resident','shared','boot')) {
            if ($file -ieq [IO.Path]::GetFullPath((Join-Path $catalogRoot $catalog.$name.xfl))) {
                $moduleName = $name
                if ($PublishOnly) { $expected = $catalog.$name.swf }
            }
        }
    }
    if ($file -ieq [IO.Path]::Combine($ProjectRoot,'scripts\TestLoader\TestLoader.xfl')) { $expected = 'scripts/TestLoader.swf' }
    if ($expected) { $expected = Get-Cf7CompilePath $expected $catalogRoot -AllowMissing }
    if ($VerifySwf) {
        $output = Get-Cf7CompilePath $VerifySwf $ProjectRoot -AllowMissing
        if ([IO.Path]::GetExtension($output) -ine '.swf' -or (Test-Path -LiteralPath $output -PathType Container) -or
            ($expected -and $output -ine $expected)) { throw "OUTPUT_MISMATCH: $output (expected $expected)" }
        $expected = $output
    }
    if ($FocusedChild -and $expected -and -not (Test-Cf7PathInRoot $expected $ProjectRoot)) { throw "OUTSIDE_REPOSITORY: $expected" }
    $reservedRoots = @('live','workspace','overlay-workspace','overlay-live') | ForEach-Object {
        [IO.Path]::Combine($ProjectRoot,'tmp\asloader-p1',$_)
    }
    if ($ModuleWorkspace) {
        if ($catalogRoot -notin $reservedRoots -or -not $ModuleChild -or -not $moduleName -or -not $PublishOnly -or
            -not $VerifySwf -or $Target -notmatch '^[a-zA-Z]:[\\/]' -or $VerifySwf -notmatch '^[a-zA-Z]:[\\/]' -or
            -not (Test-Cf7PathInRoot $file $catalogRoot) -or -not (Test-Cf7PathInRoot $expected $catalogRoot)) {
            throw 'INVALID_MODULE_WORKSPACE: an exact catalog XFL/SWF pair and its module parent are required.'
        }
    } else {
        foreach ($reserved in $reservedRoots) {
            if ((Test-Cf7PathInRoot $file $reserved) -or ($expected -and (Test-Cf7PathInRoot $expected $reserved))) {
                throw 'RESERVED_MODULE_WORKSPACE: use the module publisher.'
            }
        }
    }
    [pscustomobject]@{ Kind=$kind; RawInput=$Target; CanonicalPath=$file; DocumentUri=(ConvertTo-Cf7DocumentUri $file)
        ResolvedAlias=$alias; ModuleName=$moduleName; RequestedMode=$mode; ExpectedOutputPath=$expected; Boundary=$boundary; Warnings=@() }
}
