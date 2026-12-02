$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
. (Join-Path $repo 'scripts/flash-toolchain/compile-target.ps1')
$tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$fixture = [IO.Path]::Combine($tempRoot, 'cf7-target-' + [Guid]::NewGuid().ToString('N'))
$project = Join-Path $fixture 'project'
$other = Join-Path $fixture 'project-other'
$utf8 = [Text.UTF8Encoding]::new($false)
$dom = '<DOMDocument xmlns="http://ns.adobe.com/xfl/2008/"/>'
$cases = 0
function Add-File([string]$Path,[string]$Text) {
    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($Path))
    [IO.File]::WriteAllText($Path,$Text,$utf8)
}
function Check([bool]$Value,[string]$Name) {
    if (-not $Value) { throw "Failed: $Name" }
    $script:cases++
}
function Reject([scriptblock]$Call,[string]$Pattern) {
    $message = ''
    try { & $Call | Out-Null } catch { $message = $_.Exception.Message }
    Check ($message -match $Pattern) "Expected '$Pattern', observed '$message'"
}
try {
    foreach ($rel in @('scripts/TestLoader/TestLoader.xfl','scripts/asLoader/asLoader.xfl',
            'CRAZYFLASHER7MercenaryEmpire/CRAZYFLASHER7MercenaryEmpire.xfl','scripts/Resident/r.xfl',
            'scripts/Shared/s.xfl','art/things0/things0.XFL','art/bad-dom/bad.xfl','art/multi/a.xfl','art/multi/multi.xfl')) {
        $p = Join-Path $project $rel
        Add-File $p 'PROXY-CS5'
        Add-File (Join-Path ([IO.Path]::GetDirectoryName($p)) 'DOMDocument.xml') $dom
    }
    Add-File (Join-Path $project 'tools/asloader-modules.json') '{"resident":{"xfl":"scripts/Resident/r.xfl","swf":"scripts/r.swf"},"shared":{"xfl":"scripts/Shared/s.xfl","swf":"scripts/s.swf"},"boot":{"xfl":"scripts/asLoader/asLoader.xfl","swf":"scripts/b.swf"}}'
    foreach ($case in @('test','testloader','publish','asloader','main','mainfile','empire')) {
        $plan = Resolve-Cf7CompileTarget $case $project
        Check ($plan.Kind -eq 'alias' -and [IO.Path]::IsPathRooted($plan.ExpectedOutputPath)) "alias $case"
    }
    $plan = Resolve-Cf7CompileTarget 'art/things0/' $project -PublishOnly
    Check ($plan.Kind -eq 'xfl_directory' -and $plan.CanonicalPath -ceq (Join-Path $project 'art\things0\things0.XFL')) 'unique XFL'
    Add-File (Join-Path $project 'art/things0/DOMDocument.xml') ('<?xml version="1.0" encoding="utf8"?><DOMDocument xmlns="http://ns.adobe.com/xfl/2008/"><text>' + [char]0xffff + '</text></DOMDocument>')
    Check ((Resolve-Cf7CompileTarget 'art/things0' $project).Kind -eq 'xfl_directory') 'legacy Adobe XFL root'
    Check ((Resolve-Cf7CompileTarget 'scripts/Shared/' $project -PublishOnly).ModuleName -ceq 'shared') 'directory routes as module'
    Check ((Resolve-Cf7CompileTarget 'scripts/Shared/s.xfl' $project -PublishOnly).ModuleName -ceq 'shared') 'exact module'
    Reject { Resolve-Cf7CompileTarget 'scripts/Shared' $project -ModuleChild } 'EXACT_FILE_REQUIRED'
    Reject { Resolve-Cf7CompileTarget 'scripts/Shared/s.xfl' $project 'other.swf' -PublishOnly } 'OUTPUT_MISMATCH'
    Reject { Resolve-Cf7CompileTarget 'art/multi' $project } 'AMBIGUOUS_TARGET:.*a.xfl, multi.xfl'
    Reject { Resolve-Cf7CompileTarget 'tools' $project } 'NO_XFL_ENTRY'
    Reject { Resolve-Cf7CompileTarget 'tools/asloader-modules.json' $project } 'UNSUPPORTED_TARGET'
    Reject { Resolve-Cf7CompileTarget 'art/no.xfl' $project } 'PATH_NOT_FOUND'
    Reject { Resolve-Cf7CompileTarget '' $project } 'MISSING_TARGET'
    Reject { Resolve-Cf7CompileTarget '\\server\share\a.fla' $project } 'UNSUPPORTED_PATH'
    Reject { Resolve-Cf7CompileTarget '\\?\C:\a.fla' $project } 'INVALID_PATH|UNSUPPORTED_PATH'
    Reject { Resolve-Cf7CompileTarget 'C:leaf.fla' $project } 'UNSUPPORTED_PATH'
    Add-File (Join-Path $project 'art/bad-dom/DOMDocument.xml') '<wrong/>'
    Reject { Resolve-Cf7CompileTarget 'art/bad-dom' $project } 'INVALID_XFL_DOM'
    Add-File (Join-Path $project 'art/bad-dom/DOMDocument.xml') '<DOMDocument/>'
    Reject { Resolve-Cf7CompileTarget 'art/bad-dom' $project } 'INVALID_XFL_DOM'
    Add-File (Join-Path $project 'art/missing-dom/one.xfl') 'PROXY-CS5'
    Reject { Resolve-Cf7CompileTarget 'art/missing-dom' $project } 'PATH_NOT_FOUND'
    Add-File (Join-Path $other 'external.fla') 'fixture'
    Check ((Resolve-Cf7CompileTarget (Join-Path $other 'external.fla') $project).Boundary -eq 'external_explicit') 'explicit external file'
    Reject { Resolve-Cf7CompileTarget '../project-other/external.fla' $project } 'OUTSIDE_REPOSITORY'
    Reject { Resolve-Cf7CompileTarget (Join-Path $other 'external.fla') $project -FocusedChild } 'OUTSIDE_REPOSITORY'
    Add-File (Join-Path $project 'tmp/asloader-p1/live/x.fla') 'fixture'
    Reject { Resolve-Cf7CompileTarget 'tmp/asloader-p1/live/x.fla' $project } 'RESERVED_MODULE_WORKSPACE'
    $workspace=Join-Path $project 'tmp/asloader-p1/overlay-live'
    $internal=Join-Path $workspace 'scripts/Shared/s.xfl'
    $swf=Join-Path $workspace 'scripts/s.swf'
    Add-File $internal 'PROXY-CS5'
    Add-File (Join-Path $workspace 'scripts/Shared/DOMDocument.xml') $dom
    Add-File (Join-Path $workspace 'tools/asloader-modules.json') ([IO.File]::ReadAllText((Join-Path $project 'tools/asloader-modules.json')))
    $candidate=Resolve-Cf7CompileTarget $internal $project $swf -ModuleWorkspace $workspace -PublishOnly -ModuleChild
    Check ($candidate.ModuleName -ceq 'shared' -and $candidate.Boundary -ceq 'approved_workspace') 'authorized exact internal pair'
    Reject { Resolve-Cf7CompileTarget $internal $project $swf -ModuleWorkspace $workspace -PublishOnly } 'INVALID_MODULE_WORKSPACE'
    Reject { Resolve-Cf7CompileTarget $internal $project (Join-Path $other 's.swf') -ModuleWorkspace $workspace -PublishOnly -ModuleChild } 'OUTPUT_MISMATCH'
    Reject { Resolve-Cf7CompileTarget ([IO.Path]::GetDirectoryName($internal)) $project $swf -ModuleWorkspace $workspace -PublishOnly -ModuleChild } 'EXACT_FILE_REQUIRED'
    $special = @('a b.fla','a%20b.fla','a#b.fla','a[b].fla',(([char]0x4e2d).ToString() + ' x.fla'))
    $uris = foreach ($name in $special) {
        Add-File (Join-Path $project $name) 'fixture'
        (Resolve-Cf7CompileTarget $name $project).DocumentUri
    }
    Check (@($uris | Sort-Object -Unique).Count -eq 5) 'distinct filesystem identities'
    Check ($uris[0] -cmatch 'a%20b\.fla$' -and $uris[1] -cmatch 'a%2520b\.fla$' -and $uris[2] -cmatch 'a%23b\.fla$') 'encoded once'
    Check ($uris[3] -cmatch 'a%5Bb%5D\.fla$' -and $uris[4] -cmatch '%E4%B8%AD%20x\.fla$') 'literal brackets and Unicode'
    $junction = Join-Path $project 'junction'
    [void](New-Item -ItemType Junction -Path $junction -Target $other)
    Reject { Resolve-Cf7CompileTarget 'junction/external.fla' $project } 'REPARSE_POINT'
    # Exercise the real entry before task discovery or mutation. The fixture is never bound to CS6.
    foreach ($source in @('scripts/compile_test.ps1','scripts/flash-toolchain/compile-target.ps1','scripts/flash-toolchain/host-binding.ps1')) {
        $to = Join-Path $project $source
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($to))
        [IO.File]::Copy((Join-Path $repo $source),$to,$true)
    }
    $sentinel = Join-Path $project 'scripts/compile_target.cfg'
    Add-File $sentinel 'keep'
    $script:taskCalls = 0
    function Get-ScheduledTask { $script:taskCalls++; throw 'unexpected task discovery' }
    function Start-ScheduledTask { $script:taskCalls++; throw 'unexpected dispatch' }
    Reject { & (Join-Path $project 'scripts/compile_test.ps1') -Target 'tools/asloader-modules.json' } 'UNSUPPORTED_TARGET'
    Reject { & (Join-Path $project 'scripts/compile_test.ps1') -Target 'a%20b.fla' -PublishOnly } 'EXPECTED_SWF_REQUIRED'
    Reject { & (Join-Path $project 'scripts/compile_test.ps1') -Target 'a#b.fla' -PublishOnly } 'EXPECTED_SWF_REQUIRED'
    Reject { & (Join-Path $project 'scripts/compile_test.ps1') -Target 'a b.fla' -PublishOnly } 'EXPECTED_SWF_REQUIRED'
    Check ($taskCalls -eq 0 -and [IO.File]::ReadAllText($sentinel) -ceq 'keep' -and
        -not [IO.File]::Exists((Join-Path $project 'scripts/compile_state_uncertain.marker'))) 'invalid entry has zero side effects'
    Write-Host "Flash target resolver: $cases passed"
} finally {
    if ($fixture.StartsWith($tempRoot.TrimEnd('\') + '\cf7-target-', [StringComparison]::OrdinalIgnoreCase)) {
        if ($junction -and [IO.Directory]::Exists($junction)) { [IO.Directory]::Delete($junction,$false) }
        if ([IO.Directory]::Exists($fixture)) { Remove-Item -LiteralPath $fixture -Recurse -Force }
    }
}
