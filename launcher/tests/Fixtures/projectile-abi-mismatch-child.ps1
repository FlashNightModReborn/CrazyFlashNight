param(
    [Parameter(Mandatory)][string]$Core,
    [Parameter(Mandatory)][string]$Native
)
$ErrorActionPreference = 'Stop'
$corePath = (Resolve-Path -LiteralPath $Core).Path
$nativePath = (Resolve-Path -LiteralPath $Native).Path
$assembly = [Reflection.Assembly]::LoadFrom($corePath)
$type = $assembly.GetType('CF7Launcher.Guardian.WorldCompositor.NativeCompositorSession', $true)
$binding = [Reflection.BindingFlags]'Instance, NonPublic'
$arguments = [object[]]@($nativePath, [IntPtr]::Zero, [uint32]0, [IntPtr]::Zero, [uint32]0, $false, [IntPtr]::Zero)
try {
    $session = [Activator]::CreateInstance($type, $binding, $null, $arguments, $null)
    if ($null -ne $session) { ([IDisposable]$session).Dispose() }
} catch {
    $cause = $_.Exception
    while ($null -ne $cause.InnerException) { $cause = $cause.InnerException }
    if ($cause -is [InvalidOperationException] -and $cause.Message -ceq 'Compositor ABI version mismatch') {
        Write-Output ('abi_rejected pid=' + $PID + ' core=' + (Get-FileHash -LiteralPath $corePath).Hash +
            ' native=' + (Get-FileHash -LiteralPath $nativePath).Hash)
        exit 0
    }
    throw
}
throw 'Mismatched module did not fail at the ABI guard.'
