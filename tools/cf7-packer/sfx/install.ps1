# CF7 更新安装脚本
# 由 7z SFX 自解压后自动执行，或从 zip 包内的「安装更新.bat」直接调用
param(
    [switch]$DeleteSelf,
    [string]$GamePath = "",
    [switch]$NoPause,
    [switch]$FromBatch,
    [string]$WindowSha256,
    [ValidateRange(1, 600)][int]$VerifyTimeoutSeconds = 120
)

$ErrorActionPreference = "Stop"

$STEAM_APP_ID = "2402310"
$GAME_DIR_NAME = "CRAZYFLASHER7StandAloneStarter"

# 单独运行时才建立反馈上下文。ZIP 审计会点加载本文件中的只读函数。
$script:Cf7Status = $null

function Write-Cf7Log([string]$Text) {
    $ui = $script:Cf7Status
    if (!$ui -or !$ui.Log) { return }
    try {
        [IO.File]::AppendAllText($ui.Log, ('{0:yyyy-MM-dd HH:mm:ss.fff} {1}' -f [DateTime]::Now,$Text) + [Environment]::NewLine, [Text.Encoding]::UTF8)
    } catch {
        $ui.Log = $null
        Write-Host '  日志文件不可写，请保留窗口中的提示。' -ForegroundColor Yellow
    }
}

function Start-Cf7Status {
    $script:Cf7Status = @{
        Clock=[Diagnostics.Stopwatch]::new(); Next=0L; Log=$null; Line=$false; View=$null
        Live=(!$NoPause -and ![Console]::IsOutputRedirected); Phase=''; LastLog=-1L
    }
    $name = 'install-{0:yyyyMMdd-HHmmss}-{1}.log' -f [DateTime]::Now,$PID
    foreach ($base in @([Environment]::GetFolderPath('LocalApplicationData'),[IO.Path]::GetTempPath())) {
        if (!$base) { continue }
        try {
            $dir = [IO.Directory]::CreateDirectory([IO.Path]::Combine($base,'CF7Installer','Logs'))
            $path = [IO.Path]::Combine($dir.FullName,$name)
            [IO.File]::WriteAllText($path, '', [Text.Encoding]::UTF8)
            $script:Cf7Status.Log = $path
            break
        } catch { continue }
    }
    if (!$script:Cf7Status.Log) { throw '无法创建安装日志，请检查本地和临时目录的写入权限。' }
    Write-Cf7Log "安装器 PID=$PID 自动模式=$([bool]$NoPause)"
}

# 图形入口只提交一次明确的目录或取消。所有文件决策仍在本进程。
function Send-Cf7View([string]$Kind,[string]$Text) {
    $ui=$script:Cf7Status
    if (!$ui -or !$ui.View) { return }
    try {
        $ui.View.StandardInput.WriteLine($Kind+' '+[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($Text)))
    } catch {
        # 窗口意外退出也不能打断复制或回滚。未取得确认时则直接终止。
        if ($Kind -eq 'target') { throw '确认窗口不可用，未开始安装。' }
        Write-Cf7Log '安装窗口已关闭，继续使用控制台和日志。'
        $ui.View.Dispose()
        $ui.View=$null
    }
}

function Get-Cf7SuggestedExtractDir([string]$GamePath) {
    try {
        $root = [IO.Path]::GetPathRoot([IO.Path]::GetFullPath($GamePath))
        if ($root -and $root -match '^[A-Za-z]:\\?$') {
            return [IO.Path]::Combine($root.TrimEnd('\','/') + '\', 'CF7Install')
        }
    } catch {}
    $desktop = [Environment]::GetFolderPath('Desktop')
    if ($desktop) { return [IO.Path]::Combine($desktop, 'CF7Install') }
    return 'C:\CF7Install'
}

function Get-Cf7PathOverlapKind([string]$PackageDir, [string]$GamePath) {
    $pkg = [IO.Path]::GetFullPath($PackageDir).TrimEnd('\', '/')
    $game = [IO.Path]::GetFullPath($GamePath).TrimEnd('\', '/')
    if ($pkg.Equals($game, [StringComparison]::OrdinalIgnoreCase)) { return 'same' }
    if ($pkg.StartsWith($game + '\', [StringComparison]::OrdinalIgnoreCase)) { return 'inside_game' }
    if ($game.StartsWith($pkg + '\', [StringComparison]::OrdinalIgnoreCase)) { return 'parent_of_game' }
    return 'none'
}

function Test-Cf7ArchivePreviewDir([string]$PackageDir) {
    if (!$PackageDir) { return $false }
    try {
        $full = [IO.Path]::GetFullPath($PackageDir).TrimEnd('\', '/')
        $temp = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\', '/')
    } catch { return $false }
    if (!$full.StartsWith($temp + '\', [StringComparison]::OrdinalIgnoreCase)) { return $false }
    $rel = $full.Substring($temp.Length + 1)
    return $rel -imatch '(^|\\)(Rar\$|7z[OS]|wz[0-9a-f]|Temp\d+_.*\.zip|360zip|Bandizip|HaoZip|kuaizip|WinZip)'
}

function Assert-Cf7InstallDirectoryRelation([string]$PackageDir, [string]$GamePath) {
    $pkg = [IO.Path]::GetFullPath($PackageDir).TrimEnd('\', '/')
    $game = [IO.Path]::GetFullPath($GamePath).TrimEnd('\', '/')
    $kind = Get-Cf7PathOverlapKind $pkg $game
    if ($kind -eq 'none') { return }
    $suggested = Get-Cf7SuggestedExtractDir $game
    switch ($kind) {
        'same' {
            throw ("安装包目录与游戏根目录相同，无法直接原地覆盖自身。`n当前安装包路径：$pkg`n目标游戏目录：$game`n处理办法：请将整个 ZIP 压缩包重新解压到独立文件夹（例如：$suggested），再从新文件夹双击「安装更新.bat」。")
        }
        'inside_game' {
            throw ("安装包位于游戏目录内部，安装过程会与游戏文件冲突。`n当前安装包路径：$pkg`n目标游戏目录：$game`n处理办法：请把整个 ZIP 压缩包完整解压到游戏目录之外的独立文件夹（例如：$suggested），不要放在游戏目录或其子目录内。")
        }
        'parent_of_game' {
            throw ("安装包位于游戏目录的上级目录（例如盘符根目录或 steamapps\common），不允许直接在此位置安装。`n当前安装包路径：$pkg`n目标游戏目录：$game`n处理办法：请新建一个独立文件夹（例如：$suggested），把整个 ZIP 压缩包完整解压到该文件夹中，再双击里面的「安装更新.bat」。")
        }
    }
}

function Open-Cf7View {
    $exe=[IO.Path]::Combine($PSScriptRoot,'installer','CF7Daily.exe')
    if (!(Test-Cf7Entry ([IO.Path]::GetDirectoryName($exe)) $true) -or !(Test-Cf7Entry $exe $false) -or
            $WindowSha256 -notmatch '^[0-9a-f]{64}$' -or (Get-Cf7Hash $exe) -ne $WindowSha256) {
        if (Test-Cf7ArchivePreviewDir $PSScriptRoot) {
            throw ("检测到您可能是直接在压缩包窗口内双击运行，安装包尚未完整解压。`n当前临时路径：$PSScriptRoot`n处理办法：请先关闭压缩软件预览窗口，右键原始 ZIP 压缩包选择「解压到独立文件夹」（例如：C:\CF7Install），再进入该文件夹双击「安装更新.bat」。")
        }
        throw '安装界面缺失或已损坏。请完整解压原始 ZIP 后重试。'
    }
    $info=[Diagnostics.ProcessStartInfo]::new()
    $info.FileName=$exe
    $info.WorkingDirectory=[IO.Path]::GetDirectoryName($exe)
    $info.UseShellExecute=$false
    $info.CreateNoWindow=$true
    $info.RedirectStandardInput=$true
    $info.RedirectStandardOutput=$true
    $script:Cf7Status.View=[Diagnostics.Process]::Start($info)
    Send-Cf7View 'log' $script:Cf7Status.Log
    Write-Host "  请在每日包安装窗口中确认目录并查看进度。" -ForegroundColor Cyan
    Write-Cf7Log "安装窗口 PID=$($script:Cf7Status.View.Id) SHA256=$WindowSha256"
}

function Read-Cf7ViewTarget([string]$Path) {
    if (!$script:Cf7Status.View) { throw '无法打开安装窗口。' }
    Send-Cf7View 'target' $Path
    $response=$script:Cf7Status.View.StandardOutput.ReadLine()
    if ($response -ceq 'CANCEL') { return }
    if ($response -cnotmatch '^OK ([A-Za-z0-9+/=]+)$') { throw '未收到有效的目录确认，未开始安装。' }
    $dir=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Matches[1]))
    if (![IO.Path]::IsPathRooted($dir) -or ![IO.File]::Exists([IO.Path]::Combine($dir,'CrazyFlasher7StandAloneStarter.exe'))) {
        throw '选择的目录缺少 Steam 游戏程序，请重新选择游戏根目录。'
    }
    return [IO.Path]::GetFullPath($dir)
}

function Write-Cf7Notice([string]$Text,[ConsoleColor]$Color='Gray') {
    if ($script:Cf7Status -and $script:Cf7Status.Line) {
        Write-Host ''
        $script:Cf7Status.Line = $false
    }
    Write-Host "  $Text" -ForegroundColor $Color
    Write-Cf7Log $Text
    Send-Cf7View 'note' $Text
}

function Start-Cf7Stage([string]$Name) {
    if (!$script:Cf7Status) { return }
    $ui = $script:Cf7Status
    $ui.Next=0L
    Send-Cf7View 'stage' $Name
    $ui.Phase=''
    Write-Cf7Notice ('{0}    已用 {1:mm\:ss}' -f $Name,$ui.Clock.Elapsed) Cyan
}

function Show-Cf7Progress([string]$Phase,[int]$Done=0,[int]$Total=0) {
    $ui = $script:Cf7Status
    if (!$ui) { return }
    $ms = $ui.Clock.ElapsedMilliseconds
    $boundary = $ui.Phase -ne $Phase -or ($Total -gt 0 -and $Done -ge $Total)
    if (!$boundary -and $ms -lt $ui.Next) { return }
    $ui.Next = $ms + 650
    Send-Cf7View 'progress' "$Phase|$Done|$Total"
    $ui.Phase = $Phase
    $time = '{0:mm\:ss}' -f $ui.Clock.Elapsed
    if ($Total -gt 0) {
        $pct = [int][Math]::Floor(100.0 * $Done / $Total)
        $filled = [int][Math]::Floor($pct / 10)
        $bar = ('#' * $filled) + ('-' * (10 - $filled))
        $line = '{0}  [{1}] {2,3}%  {3}/{4}  {5}' -f $Phase,$bar,$pct,$Done,$Total,$time
    } else {
        $pulse = @('|','/','-','\')[[int][Math]::Floor($ms / 650) % 4]
        $line = "$pulse $Phase  $time"
        if ($Done -gt 0) { $line += "  已扫描 $Done 项" }
    }
    $sample = $boundary -or $ms - $ui.LastLog -ge 5000
    if ($sample) {
        Write-Cf7Log $line
        $ui.LastLog=$ms
    }
    if ($ui.Live) {
        if ($ui.Line -and $boundary -and $Done -eq 0) { Write-Host '' }
        Write-Host -NoNewline ("`r    " + $line.PadRight(55)) -ForegroundColor Gray
        $ui.Line=$true
    } elseif ($sample) { Write-Host "    $line" }
}

function Assert-Cf7GameStopped([string]$Target) {
    $apps = Get-Process -Name 'CrazyFlasher7StandAloneStarter','CRAZYFLASHER7MercenaryEmpire','CRAZYFLASHER7MercenaryEmpire.Core','CFN-RAG-v*','Adobe Flash Player 20' -ErrorAction SilentlyContinue
    foreach ($app in $apps) {
        # 独立 Flash 播放器也可运行其他作品，仅识别本目录中的实例。
        if ($app.ProcessName -eq 'Adobe Flash Player 20' -and $app.Path -and
                !$app.Path.StartsWith($Target + '\',[StringComparison]::OrdinalIgnoreCase)) { continue }
        throw "检测到游戏或配套终端正在运行（$($app.ProcessName)，PID $($app.Id)）。请保存并完全退出后再安装。"
    }
}

function Get-Cf7Hash([string]$Path) {
    $sha = [Security.Cryptography.SHA256]::Create()
    try {
        $stream = [IO.File]::OpenRead($Path)
        try { return [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','') }
        finally { $stream.Dispose() }
    } finally { $sha.Dispose() }
}

function Copy-Cf7Payload([string]$Source,[string]$Destination) {
    [IO.File]::Copy($Source,$Destination,$false)
}

# 缺失文件可以新建。访问被拒绝、链接、文件/目录冲突都必须阻止写入。
function Test-Cf7Entry([string]$Path,[bool]$Directory) {
    try { $attr=[IO.File]::GetAttributes($Path) }
    catch [IO.FileNotFoundException] { return $false }
    catch [IO.DirectoryNotFoundException] { return $false }
    if ($attr -band [IO.FileAttributes]::ReparsePoint) { throw "目标含链接，停止安装：$Path" }
    if ([bool]($attr -band [IO.FileAttributes]::Directory) -ne $Directory) {
        throw "目标文件或目录类型冲突：$Path"
    }
    return $true
}

function Assert-Cf7Parents([string]$Path,[string]$Root,[hashtable]$Checked) {
    $p = [IO.Path]::GetDirectoryName($Path)
    while ($p.Length -ge $Root.Length) {
        if ($Checked.ContainsKey($p)) { break }
        $null = Test-Cf7Entry $p $true
        $Checked[$p]=$true
        $p=[IO.Path]::GetDirectoryName($p)
    }
}

function Write-Header {
    Write-Host ""
    Write-Host "  ===========================================" -ForegroundColor Cyan
    Write-Host "    闪客快打7重置计划 - 更新安装程序" -ForegroundColor Cyan
    Write-Host "  ===========================================" -ForegroundColor Cyan
    Write-Host ""
}

function Find-SteamLibraries {
    # 方法1: 注册表
    $steamPath = $null
    foreach ($key in @(
        "HKLM:\SOFTWARE\WOW6432Node\Valve\Steam",
        "HKLM:\SOFTWARE\Valve\Steam",
        "HKCU:\SOFTWARE\Valve\Steam"
    )) {
        try {
            $steamPath = (Get-ItemProperty -Path $key -Name InstallPath -ErrorAction SilentlyContinue).InstallPath
            if ($steamPath) { break }
        } catch {}
    }

    $libraries = @()

    if ($steamPath -and (Test-Path $steamPath)) {
        $libraries += $steamPath
        # 解析 libraryfolders.vdf 找额外库
        $vdf = Join-Path $steamPath "steamapps\libraryfolders.vdf"
        if (Test-Path $vdf) {
            $content = Get-Content $vdf -Raw
            $matches = [regex]::Matches($content, '"path"\s+"([^"]+)"')
            foreach ($m in $matches) {
                $lib = $m.Groups[1].Value -replace '\\\\', '\'
                if ($lib -ne $steamPath) { $libraries += $lib }
            }
        }
    }

    # 方法2: 常见路径
    foreach ($drive in (Get-PSDrive -PSProvider FileSystem | Where-Object { $_.Free -ne $null })) {
        $common = @(
            "$($drive.Root)Steam",
            "$($drive.Root)Program Files\Steam",
            "$($drive.Root)Program Files (x86)\Steam",
            "$($drive.Root)SteamLibrary",
            "$($drive.Root)steam"
        )
        foreach ($p in $common) {
            if ((Test-Path $p) -and ($libraries -notcontains $p)) {
                $libraries += $p
            }
        }
    }

    return $libraries
}

function Find-GamePath {
    Write-Host "  扫描 Steam 库..." -ForegroundColor Gray
    $libraries = Find-SteamLibraries

    foreach ($lib in $libraries) {
        # 检查 appmanifest
        $manifest = Join-Path $lib "steamapps\appmanifest_$STEAM_APP_ID.acf"
        if (Test-Path $manifest) {
            $gamePath = Join-Path $lib "steamapps\common\$GAME_DIR_NAME"
            $exeCheck = Join-Path $gamePath "CrazyFlasher7StandAloneStarter.exe"
            if ((Test-Path $gamePath) -and (Test-Path $exeCheck)) {
                Write-Host "  找到游戏目录: $gamePath" -ForegroundColor Green
                return $gamePath
            }
        }
        # 直接检查目录
        $direct = Join-Path $lib "steamapps\common\$GAME_DIR_NAME"
        $exeCheck = Join-Path $direct "CrazyFlasher7StandAloneStarter.exe"
        if ((Test-Path $direct) -and (Test-Path $exeCheck)) {
            Write-Host "  找到游戏目录: $direct" -ForegroundColor Green
            return $direct
        }
    }

    return $null
}

function Select-FolderDialog {
    Add-Type -AssemblyName System.Windows.Forms
    $dialog = New-Object System.Windows.Forms.FolderBrowserDialog
    $dialog.Description = "请选择 $GAME_DIR_NAME 所在的文件夹"
    $dialog.ShowNewFolderButton = $false
    if ($dialog.ShowDialog() -eq "OK") {
        return $dialog.SelectedPath
    }
    return $null
}

# 以下只读函数也由 ZIP 构建入口点加载；点加载不定位 Steam、不执行安装。
function Assert-Cf7File([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf) -or (Get-Item -LiteralPath $Path).Length -eq 0) {
        throw "必需文件缺失或为空：$Path"
    }
}

function Get-Cf7Files([string]$Root) {
    $directory=[IO.DirectoryInfo]::new($Root)
    if (!$directory.Exists) { throw "目录不存在：$Root" }
    if ($directory.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "不接受链接目录：$Root" }
    foreach ($item in $directory.EnumerateFileSystemInfos()) {
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "不接受链接：$($item.FullName)" }
        if ($item -is [IO.DirectoryInfo]) { Get-Cf7Files $item.FullName } else { $item }
    }
}

function Test-Cf7PrivatePath([string]$Relative) {
    $p = $Relative.Replace('\', '/')
    return $p -match '^(?:data/rag(?:/|$)|saves(?:/|$)|launcher/webview2[^/]*userdata(?:/|$))|(?:^|/)(?:agent_tasks\.json|agent_text\.json|launcher_user_prefs\.json|\.env(?:\.[^/]*)?|credentials(?:\.[^/]*)?|secrets?(?:\.[^/]*)?|id_rsa|id_ed25519)$|\.(?:sol|db(?:-wal|-shm|-journal)?|sqlite3?(?:-wal|-shm|-journal)?|pfx|p12|pem|key)$|\.(?:local|user)\.(?:json|toml|xml|ya?ml)$'
}

function Get-Cf7RuntimeInventory([string]$Root, [switch]$AllowLegacy) {
    $manifest = Join-Path $Root 'runtime/cf7-runtime-manifest.tsv'
    Assert-Cf7File $manifest
    $lines = @([IO.File]::ReadAllLines($manifest) | Where-Object { $_ -ne '' })
    if ($lines[0] -ne 'cf7-runtime-manifest-v2' -and -not ($AllowLegacy -and $lines[0] -eq 'cf7-runtime-manifest-v1')) {
        throw "不支持的 runtime manifest：$manifest"
    }
    $seen = @{}
    $metadata = @{}
    $rows = @()
    foreach ($line in $lines | Select-Object -Skip 1) {
        $parts = @($line -split "`t")
        if ($parts.Count -eq 2 -and $parts[0] -in @('publishMode','sourceTreeHash','artifactSourceHash','producerRecipeHash','toolchainLockHash','toolchainBaseline','buildIdentityHash','payloadClosureHash')) {
            if ($metadata.ContainsKey($parts[0])) { throw "重复 manifest 元数据：$line" }
            $metadata[$parts[0]] = $parts[1]
            continue
        }
        if ($parts.Count -ne 4 -or $parts[0] -ne 'file') { throw "非法 manifest 行：$line" }
        $p = $parts[1]
        if ($p -cnotmatch '^(?:CRAZYFLASHER7MercenaryEmpire\.exe|runtime/[A-Za-z0-9_.() -]+(?:/[A-Za-z0-9_.() -]+)*)$' -or
            $p -match '(^|/)\.{1,2}(/|$)' -or $p -eq 'runtime/cf7-runtime-manifest.tsv' -or $seen.ContainsKey($p)) {
            throw "非法或重复 runtime 路径：$p"
        }
        $size = 0L
        if ($parts[2] -notmatch '^\d+$' -or -not [Int64]::TryParse($parts[2], [ref]$size) -or $parts[3] -notmatch '^[0-9A-Fa-f]{64}$') {
            throw "非法 runtime 大小或 SHA256：$line"
        }
        $seen[$p] = $true
        $rows += [pscustomobject]@{ Path=$p; Size=$size; Hash=$parts[3] }
    }
    if (-not $seen.ContainsKey('CRAZYFLASHER7MercenaryEmpire.exe')) { throw 'manifest 缺 bootstrap' }
    return [pscustomobject]@{ Rows=$rows; Metadata=$metadata }
}

function Assert-Cf7Runtime([string]$Root) {
    $inventory = Get-Cf7RuntimeInventory $Root
    $expected = @{'runtime/cf7-runtime-manifest.tsv'=$true}
    foreach ($row in $inventory.Rows) {
        $file = Join-Path $Root $row.Path
        Assert-Cf7File $file
        if ((Get-Item -LiteralPath $file).Length -ne $row.Size -or (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $row.Hash) {
            throw "runtime 大小/SHA256 不符：$($row.Path)"
        }
        $expected[$row.Path] = $true
    }
    foreach ($file in Get-Cf7Files (Join-Path $Root 'runtime')) {
        $rel = $file.FullName.Substring($Root.TrimEnd('\','/').Length + 1).Replace('\','/')
        if (-not $expected.ContainsKey($rel)) { throw "未声明 runtime 文件：$rel" }
    }
    $consensusPath = Join-Path $Root 'config/build/runtime-release-consensus.json'
    Assert-Cf7File $consensusPath
    $consensus = Get-Content -LiteralPath $consensusPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($consensus.schema -ne 'cf7-runtime-release-consensus.v2') { throw '需要 v2 consensus' }
    foreach ($key in @('artifactSourceHash','producerRecipeHash','toolchainLockHash','buildIdentityHash','payloadClosureHash')) {
        if ([string]$consensus.$key -notmatch '^[0-9A-Fa-f]{64}$' -or $consensus.$key -ne $inventory.Metadata[$key]) {
            throw "consensus 与 manifest 不符：$key"
        }
    }
    if ($consensus.manifestSha256 -ne (Get-FileHash -LiteralPath (Join-Path $Root 'runtime/cf7-runtime-manifest.tsv') -Algorithm SHA256).Hash) {
        throw 'consensus manifestSha256 不符'
    }
}

function Invoke-Cf7BootstrapVerify([string]$Root, [int]$TimeoutSeconds = 120) {
    $exe = Join-Path $Root 'CRAZYFLASHER7MercenaryEmpire.exe'
    Assert-Cf7File $exe
    # 不用 ShellExecute；保留真实进程句柄，避免 GUI exe 提前返回/ExitCode 为空。
    $info = New-Object Diagnostics.ProcessStartInfo
    $info.FileName = $exe
    $info.Arguments = '--verify-only'
    $info.WorkingDirectory = $Root
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $process = New-Object Diagnostics.Process
    $process.StartInfo = $info
    try {
        if (-not $process.Start()) { throw 'bootstrap 校验进程未启动' }
        $wait=[Diagnostics.Stopwatch]::StartNew()
        do {
            $remaining=$TimeoutSeconds*1000-$wait.ElapsedMilliseconds
            if ($remaining -le 0) { break }
            if ($process.WaitForExit([int][Math]::Min(650L,$remaining))) { break }
            Show-Cf7Progress "等待启动器（最长 $TimeoutSeconds 秒）"
        } while (!$process.HasExited)
        if (!$process.HasExited) {
            $process.Kill()
            if (-not $process.WaitForExit(5000)) { throw 'bootstrap 超时且未退出；保留备份，禁止重试' }
            throw "bootstrap --verify-only 超时（$TimeoutSeconds 秒）"
        }
        if ($process.ExitCode -ne 0) { throw "bootstrap --verify-only exit code=$($process.ExitCode)；检查 resources/logs/bootstrap.log" }
    } finally { $process.Dispose() }
}

# 只并发读取，不让工作线程操作事务或界面。每个线程使用相同的路径门和独立哈希实例。
function Assert-Cf7InstalledFiles([hashtable]$Expected,[string]$Root) {
    $paths = [string[]]@($Expected.Keys)
    $total = $paths.Length
    $workers = [Math]::Min(4, [Environment]::ProcessorCount)
    $complete = [Collections.Concurrent.ConcurrentDictionary[int,byte]]::new()
    $verify = {
        param($Paths,$Expected,$Root,$Start,$Stride,$Complete)
        $ErrorActionPreference='Stop'
        $parents=@{}
        for ($i=$Start; $i -lt $Paths.Length; $i+=$Stride) {
            $rel=$Paths[$i]
            $entry=$Expected[$rel]
            Assert-Cf7Parents $entry.Dest $Root $parents
            if (!(Test-Cf7Entry $entry.Dest $false) -or [IO.FileInfo]::new($entry.Dest).Length -ne $entry.Size -or
                (Get-Cf7Hash $entry.Dest) -ne $entry.Hash) { throw "安装后字节不一致：$rel" }
            if (!$Complete.TryAdd($i,1)) { throw "重复核验：$rel" }
        }
    }
    Show-Cf7Progress '复核文件' 0 $total
    if ($total -lt 256 -or $workers -lt 2) {
        & $verify $paths $Expected $Root 0 1 $complete
    } else {
        $initial = [Management.Automation.Runspaces.InitialSessionState]::CreateDefault2()
        foreach ($fn in 'Assert-Cf7Parents','Test-Cf7Entry','Get-Cf7Hash') {
            $definition=(Get-Command -Name $fn -CommandType Function).Definition
            $initial.Commands.Add([Management.Automation.Runspaces.SessionStateFunctionEntry]::new($fn,$definition))
        }
        $pool = [RunspaceFactory]::CreateRunspacePool($initial)
        $runs = @()
        try {
            if (!$pool.SetMaxRunspaces($workers)) { throw '无法建立只读复核队列' }
            $pool.Open()
            for ($i=0; $i -lt $workers; $i++) {
                $job=[PowerShell]::Create()
                $job.RunspacePool=$pool
                $runs += @{ job=$job; wait=$null }
                $null=$job.AddScript($verify.ToString()).AddArgument($paths).AddArgument($Expected).AddArgument($Root).AddArgument($i).AddArgument($workers).AddArgument($complete)
                $runs[-1].wait=$job.BeginInvoke()
            }
            foreach ($run in $runs) {
                while (!$run.wait.AsyncWaitHandle.WaitOne(300)) {
                    Show-Cf7Progress '复核文件' $complete.Count $total
                }
                $null=$run.job.EndInvoke($run.wait)
                if ($run.job.HadErrors) { throw $run.job.Streams.Error[0] }
            }
        } finally {
            # 等待所有文件句柄释放，才能返回到外层进行回滚。
            foreach ($run in $runs) { $run.job.Dispose() }
            $pool.Dispose()
        }
    }
    if ($complete.Count -ne $total) { throw "复核不完整：$($complete.Count) / $total" }
    Show-Cf7Progress '复核文件' $total $total
}

function Install-Update {
    param([string]$GamePath)
    Start-Cf7Stage '[1/5] 检查游戏进程、目录和运行环境'
    $scriptDir = $PSScriptRoot
    $resourcesSrc = Join-Path $scriptDir 'resources'
    $GamePath = [IO.Path]::GetFullPath($GamePath).TrimEnd('\','/')
    Assert-Cf7GameStopped $GamePath
    if (!(Test-Cf7Entry $GamePath $true)) { throw '找不到游戏根目录' }
    $null=Test-Cf7Entry ([IO.Path]::Combine($GamePath,'resources')) $true
    $null=Test-Cf7Entry ([IO.Path]::Combine($GamePath,'resources','runtime')) $true
    if ((Test-Cf7ArchivePreviewDir $scriptDir) -and !(Test-Cf7Entry $resourcesSrc $true)) {
        $suggested = Get-Cf7SuggestedExtractDir $GamePath
        throw ("检测到您可能是直接在压缩包窗口内双击运行，安装包尚未完整解压。`n当前临时路径：$scriptDir`n目标游戏目录：$GamePath`n处理办法：请先关闭压缩软件预览窗口，右键原始 ZIP 压缩包选择「解压到独立文件夹」（例如：$suggested），再进入该文件夹双击「安装更新.bat」。")
    }
    Assert-Cf7InstallDirectoryRelation $scriptDir $GamePath
    if (@(Get-ChildItem -LiteralPath $GamePath -Force -Filter '.cf7-update-backup-*').Count) {
        throw '发现上轮安装备份；请先核对恢复结果，不自动覆盖或清除备份'
    }
    Show-Cf7Progress '检查运行环境'
    Assert-Cf7Runtime $resourcesSrc
    if (Test-Path -LiteralPath (Join-Path $resourcesSrc 'data/rag')) { throw 'data/rag 不得进包' }
    $copy = @{}
    Show-Cf7Progress '扫描资源'
    Get-Cf7Files $resourcesSrc | ForEach-Object {
        $file=$_
        $rel = $file.FullName.Substring($resourcesSrc.Length + 1).Replace('\','/')
        if (Test-Cf7PrivatePath $rel) { throw "包内含玩家状态或凭据：$rel" }
        if ($copy.ContainsKey('resources/' + $rel)) { throw "重复资源路径：$rel" }
        $copy['resources/' + $rel] = $file.FullName
        Show-Cf7Progress '扫描资源' $copy.Count
    }
    $unityRel = 'CrazyFlasher7StandAloneStarter_Data/Managed/Assembly-CSharp.dll'
    Assert-Cf7File (Join-Path $scriptDir $unityRel)
    $copy[$unityRel] = Join-Path $scriptDir $unityRel
    $ragExes = @(Get-ChildItem -LiteralPath $scriptDir -Filter '*.exe' -File)
    if ($ragExes.Count -ne 1 -or $ragExes[0].Name -cnotmatch '^CFN-RAG-v\d+\.\d+\.\d+\.exe$') {
        throw '包内必须且只能有一个 CFN-RAG-v<主>.<次>.<补丁>.exe 终端程序'
    }
    Assert-Cf7File $ragExes[0].FullName
    $copy[$ragExes[0].Name] = $ragExes[0].FullName

    # 旧 manifest 仅授予局部文件移除范围，绝不清空 resources/runtime 或 resources。
    $resDst = Join-Path $GamePath 'resources'
    $owned = @{}
    foreach ($row in (Get-Cf7RuntimeInventory $resourcesSrc).Rows) { $owned[$row.Path] = $true }
    $obsolete = @()
    if (Test-Path -LiteralPath (Join-Path $resDst 'runtime/cf7-runtime-manifest.tsv')) {
        foreach ($row in (Get-Cf7RuntimeInventory $resDst -AllowLegacy).Rows) {
            $owned[$row.Path] = $true
            if (-not $copy.ContainsKey('resources/' + $row.Path)) { $obsolete += 'resources/' + $row.Path }
        }
    }
    if (Test-Path -LiteralPath (Join-Path $resDst 'runtime')) {
        foreach ($file in Get-Cf7Files (Join-Path $resDst 'runtime')) {
            $rel = $file.FullName.Substring($resDst.Length + 1).Replace('\','/')
            if ($rel -ne 'runtime/cf7-runtime-manifest.tsv' -and -not $owned.ContainsKey($rel)) {
                throw "旧 runtime 含未声明文件（保留、不猜测删除）：$rel"
            }
        }
    }
    # 避免 launch_rag.bat 的通配命中旧终端；只移动合法版本名，不动其它 exe。
    foreach ($file in Get-ChildItem -LiteralPath $GamePath -Filter 'CFN-RAG-v*.exe' -File) {
        if ($file.Name -cnotmatch '^CFN-RAG-v\d+\.\d+\.\d+\.exe$') { throw "旧终端命名异常，请人工核对：$($file.Name)" }
        if (-not $copy.ContainsKey($file.Name)) { $obsolete += $file.Name }
    }
    # 同一次预检内按父目录去重；写入和最终验证各自重新检查，不复用上一步的结论。
    Start-Cf7Stage '[2/5] 核验安装包和现有文件'
    $backup = [IO.Path]::Combine($GamePath,('.cf7-update-backup-' + [Guid]::NewGuid().ToString('N')))
    $paths = @(@($copy.Keys) + $obsolete | Sort-Object -Unique)
    $writes = [Collections.Generic.List[object]]::new()
    $expected = @{}
    $checked = @{}
    $skip = 0
    $index = 0
    Show-Cf7Progress '比对文件' 0 $paths.Count
    foreach ($rel in $paths) {
        $dest = [IO.Path]::GetFullPath([IO.Path]::Combine($GamePath,$rel))
        $saved = [IO.Path]::GetFullPath([IO.Path]::Combine($backup,$rel))
        if (!$dest.StartsWith($GamePath + '\',[StringComparison]::OrdinalIgnoreCase) -or
            !$saved.StartsWith($backup + '\',[StringComparison]::OrdinalIgnoreCase)) { throw "文件路径越界：$rel" }
        if ($dest.Length -ge 260 -or $saved.Length -ge 260) {
            throw "安装或事务备份路径超过当前 Windows 路径预算（259 字符），请改用更短的游戏目录：$dest"
        }
        Assert-Cf7Parents $dest $GamePath $checked
        $existed = Test-Cf7Entry $dest $false
        $oldHash = if ($existed) { Get-Cf7Hash $dest } else { $null }
        $unchanged = $false
        if ($copy.ContainsKey($rel)) {
            $source = [IO.FileInfo]::new($copy[$rel])
            $hash = Get-Cf7Hash $source.FullName
            $expected[$rel] = @{Size=$source.Length; Hash=$hash; Dest=$dest}
            $unchanged = $existed -and [IO.FileInfo]::new($dest).Length -eq $source.Length -and $oldHash -eq $hash
        }
        if ($unchanged) { $skip++ }
        elseif ($existed -or $copy.ContainsKey($rel)) {
            $writes.Add([pscustomobject]@{path=$rel; existed=$existed; oldHash=$oldHash; dest=$dest; saved=$saved})
        }
        $index++
        Show-Cf7Progress '比对文件' $index $paths.Count
    }
    if ($script:Cf7Status) { $script:Cf7Status.Summary="共复核 $($expected.Count) 个文件。相同 $skip 项，实际处理 $($writes.Count) 项。存档和个人设置已保留。" }
    Write-Cf7Notice "比对完成。相同 $skip 项，需处理 $($writes.Count) 项，安装后将全量复核 $($expected.Count) 项。"
    Assert-Cf7GameStopped $GamePath
    Start-Cf7Stage '[3/5] 备份旧文件并安装更新'
    $changed = [Collections.Generic.List[object]]::new()
    if ($writes.Count) {
        Write-Cf7Log "事务备份 $backup"
        $null = [IO.Directory]::CreateDirectory($backup)
        Show-Cf7Progress '写入恢复清单'
        $journal = ConvertTo-Json -InputObject $writes.ToArray() -Depth 3 -Compress
        [IO.File]::WriteAllText([IO.Path]::Combine($backup,'files.json'),$journal,[Text.Encoding]::UTF8)
        Show-Cf7Progress '备份与写入' 0 $writes.Count
    } else { Write-Cf7Notice '文件已一致，跳过备份和写入，继续执行完整校验。' }
    try {
        $checked=@{}
        foreach ($item in $writes) {
            $rel = $item.path
            $dest = $item.dest
            Assert-Cf7Parents $dest $GamePath $checked
            if ((Test-Cf7Entry $dest $false) -ne $item.existed) { throw "比对后目标发生变化：$rel" }
            if ($item.existed) {
                $null = [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($item.saved))
                [IO.File]::Move($dest,$item.saved)
            }
            $changed.Add($item)
            if ($copy.ContainsKey($rel)) {
                $null = [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($dest))
                Copy-Cf7Payload $copy[$rel] $dest
            }
            Show-Cf7Progress '备份与写入' $changed.Count $writes.Count
        }

        Start-Cf7Stage '[4/5] 复核全部安装文件和运行环境'
        Show-Cf7Progress '检查运行环境'
        Assert-Cf7Runtime $resDst
        Assert-Cf7InstalledFiles $expected $GamePath
        Start-Cf7Stage '[5/5] 启动器自检'
        Show-Cf7Progress "等待启动器（最长 $VerifyTimeoutSeconds 秒）"
        Invoke-Cf7BootstrapVerify $resDst $VerifyTimeoutSeconds
    } catch {
        $failure = $_.Exception.Message
        Write-Cf7Notice "安装失败。$failure" Red
        if (!$changed.Count) { throw }
        Write-Cf7Notice '正在恢复安装前的文件，请保持窗口打开。' Yellow
        $restoreErrors = @()
        $checked=@{}
        for ($i = $changed.Count - 1; $i -ge 0; $i--) {
            $item=$changed[$i]
            try {
                Assert-Cf7Parents $item.dest $GamePath $checked
                if ($item.existed -and (!(Test-Cf7Entry $item.saved $false) -or (Get-Cf7Hash $item.saved) -ne $item.oldHash)) {
                    throw '备份缺失或内容已改变'
                }
                if (Test-Cf7Entry $item.dest $false) { [IO.File]::Delete($item.dest) }
                if ($item.existed) {
                    [IO.File]::Move($item.saved,$item.dest)
                    if ((Get-Cf7Hash $item.dest) -ne $item.oldHash) { throw '恢复后内容不一致' }
                } elseif (Test-Cf7Entry $item.dest $false) { throw '未能撤回新增文件' }
            } catch {
                $restoreErrors += $item.path
                Write-Cf7Log "恢复失败 $($item.path) $($_.Exception.Message)"
            }
            Show-Cf7Progress '恢复旧文件' ($changed.Count-$i) $changed.Count
        }
        if ($restoreErrors.Count) {
            throw "回滚未完成，$($restoreErrors.Count) 项恢复失败。不要启动游戏或重新安装。请保留备份和日志：$backup。原始错误：$failure"
        }
        throw "本次改动已回滚，已还原 $($changed.Count) 项。请保留清单并核对后再重试：$backup。原始错误：$failure"
    }
    if ($writes.Count) {
        Write-Cf7Notice '自检通过，正在清理本次备份。'
        try {
            $actual = (Resolve-Path -LiteralPath $backup).Path
            if ($actual -ine $backup -or [IO.Path]::GetDirectoryName($actual) -ine $GamePath -or
                !(Test-Cf7Entry $actual $true)) { throw '备份路径已变化' }
            Remove-Item -LiteralPath $actual -Recurse -Force
        } catch { throw "文件复核和自检均通过，但备份清理未完成。请保留目录并核对：$backup。$($_.Exception.Message)" }
    }
    Write-Cf7Notice "[OK] 安装完成，已复核 $($expected.Count) 个文件。可从 Steam 启动游戏。" Green
    Write-Cf7Log 'bootstrap --verify-only exit code=0'
    if ($NoPause) { Write-Host '  bootstrap --verify-only exit code=0' }
}

function Read-Cf7Target([string]$Initial) {
    $candidate = $Initial
    if (!$candidate) { $candidate = Find-GamePath }
    if ($WindowSha256 -and !$NoPause) { return Read-Cf7ViewTarget $candidate }
    while ($true) {
        if (!$candidate -and !$NoPause) {
            Write-Cf7Notice '请粘贴游戏根目录（含 CrazyFlasher7StandAloneStarter.exe），不要选择 resources。'
            $inputPath = Read-Host '  游戏目录（回车浏览文件夹，N 取消）'
            if ($null -eq $inputPath -or $inputPath.Trim() -eq 'n') { return }
            $candidate=$inputPath.Trim().Trim('"')
            if (!$candidate) {
                $candidate=Select-FolderDialog
                if (!$candidate) { return }
            }
        }
        if (!$candidate) { throw '找不到 Steam 游戏目录。' }
        $ok=$false
        try {
            $dir=(Resolve-Path -LiteralPath $candidate).ProviderPath
            $ok=[IO.File]::Exists([IO.Path]::Combine($dir,'CrazyFlasher7StandAloneStarter.exe'))
        } catch { $ok=$false }
        if (!$ok) {
            if ($NoPause) { throw "目标目录不是 Steam 版游戏目录：$candidate" }
            Write-Cf7Notice '找不到 Steam 版游戏程序，请重新选择安装目录。' Yellow
            $candidate=$null
            continue
        }
        Write-Cf7Notice "游戏目录：$dir" White
        if ($NoPause) { return $dir }
        Write-Cf7Notice '将更新 resources、启动组件和终端，保留存档和个人设置。'
        Write-Cf7Notice '请先退出游戏。安装可能需要几分钟，进行中请勿关闭窗口或启动游戏。' Yellow
        while ($true) {
            $answer=Read-Host '  回车或 Y 开始，M 更换目录，N 取消'
            if ($null -eq $answer) { return }
            $choice=$answer.Trim()
            if ($answer -eq '' -or $choice -eq 'y') { return $dir }
            if ($choice -eq 'n') { return }
            if ($choice -eq 'm') { $candidate=$null; break }
            Write-Cf7Notice '未识别输入，尚未开始。请输入 Y、M 或 N，也可直接回车。' Yellow
        }
    }
}

# ── 主流程 ──
if ($MyInvocation.InvocationName -eq '.') { return }
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$Host.UI.RawUI.WindowTitle = '闪客快打7 更新安装'
Write-Header
$mutex=$null
$ownsLock=$false
$result=1
$outcome="error"
$message=""
try {
    Start-Cf7Status
    if ($WindowSha256 -and !$NoPause) { Open-Cf7View }
    if ([Environment]::OSVersion.Version.Major -lt 10) { throw '最低要求 Windows 10' }
    # 从询问前就拦截重复双击，直到清理或回滚完成。异常遗留的备份仍会阻止重装。
    $mutex=[Threading.Mutex]::new($false,'Global\CF7-Daily-Installer-2402310')
    try { $ownsLock=$mutex.WaitOne(0) }
    catch [Threading.AbandonedMutexException] { $ownsLock=$true }
    if (!$ownsLock) { throw '已有安装程序正在运行。请切回原窗口查看进度，不要重复启动。' }
    $selected=Read-Cf7Target $GamePath
    if ($selected) {
        $script:Cf7Status.Clock.Start()
        Write-Cf7Notice '已确认，开始安装。请保持窗口打开。' Green
        Write-Cf7Log "游戏目录：$selected"
        Write-Cf7Notice ('安装日志：' + $script:Cf7Status.Log)
        Install-Update -GamePath $selected
        if ($DeleteSelf) { Write-Cf7Notice '安装完成后可手动删除解压目录。' }
        $result=0
        $outcome='ok'
        $message=$script:Cf7Status.Summary
    } else {
        $outcome='cancel'
        $message='已取消安装。'
        Write-Cf7Notice '已取消，游戏文件未改动。' Yellow
    }
} catch {
    $message=$_.Exception.Message
    Write-Cf7Notice ('[X] ' + $message) Red
} finally {
    if ($ownsLock) { $mutex.ReleaseMutex() }
    if ($mutex) { $mutex.Dispose() }
    if ($script:Cf7Status) {
        $script:Cf7Status.Clock.Stop()
        Write-Cf7Notice ('用时 {0:mm\:ss}　退出码 {1}' -f $script:Cf7Status.Clock.Elapsed,$result)
        if ($script:Cf7Status.Log) { Write-Host "  日志：$($script:Cf7Status.Log)" -ForegroundColor Gray }
    }
}
if ($script:Cf7Status -and $script:Cf7Status.View) {
    Send-Cf7View $outcome $message
    if ($script:Cf7Status.View) {
        $script:Cf7Status.View.StandardInput.Close()
        $script:Cf7Status.View.WaitForExit()
        $script:Cf7Status.View.Dispose()
    }
} elseif (!$NoPause -and (!$FromBatch -or ($WindowSha256 -and ![Console]::IsInputRedirected))) {
    $null = Read-Host '  按 Enter 退出'
}
exit $result
