# 生成当前 worktree 的 Steam 每日 ZIP；不复用历史 PackOutput，不执行发布。
[CmdletBinding()]
param(
    [string]$Version = '',
    [string]$RagExe = '',
    [string]$OutDir = '',
    [switch]$KeepStaging
)

$ErrorActionPreference = 'Stop'
# ZipArchiveMode/ZipFileExtensions 分属两个程序集，缺一个就会在写条目时 TypeNotFound。
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$ToolRoot = Split-Path -Parent $PSScriptRoot
$RepoRoot = [IO.Path]::GetFullPath((Join-Path $ToolRoot '../..'))
$audit = Join-Path $ToolRoot 'scripts/audit-runtime-closure.mjs'
$installer = Join-Path $PSScriptRoot 'install.ps1'
$viewSource = Join-Path $PSScriptRoot 'DailyWindow.cs'
$unityRel = 'CrazyFlasher7StandAloneStarter_Data/Managed/Assembly-CSharp.dll'
$unityDll = Join-Path (Join-Path $ToolRoot 'assets') $unityRel

foreach ($command in @('node', 'npm.cmd', 'powershell.exe', 'git')) {
    if (-not (Get-Command $command -ErrorAction SilentlyContinue)) { throw "缺少构建依赖：$command" }
}

# Payload 的 requireClean 不覆盖开发工具。只约束本流水线实际执行的生产控制输入，
# 此门不约束无关文档/测试/输出；已选中的玩家 Web 资源仍受 payload requireClean 约束。
$producerPaths = @(
    'tools/cf7-packer/pack.config.yaml', 'tools/cf7-packer/package.json',
    'tools/cf7-packer/package-lock.json', 'tools/cf7-packer/.npmrc',
    'tools/cf7-packer/tsconfig.base.json',
    'tools/cf7-packer/packages/core/src', 'tools/cf7-packer/packages/core/package.json',
    'tools/cf7-packer/packages/core/tsconfig.json',
    'tools/cf7-packer/packages/cli/src', 'tools/cf7-packer/packages/cli/package.json',
    'tools/cf7-packer/packages/cli/tsconfig.json',
    'tools/cf7-packer/scripts/audit-runtime-closure.mjs',
    'tools/cf7-packer/scripts/release-selection.mjs',
    'tools/cf7-packer/scripts/release-byte-contracts.mjs',
    'tools/stage-motion/catalog.mjs', 'tools/stage-motion/runner.js',
    'tools/stage-motion/runtime-manifest.json',
    'tools/cf7-packer/scripts/snapshot-asloader.ps1',
    'tools/cf7-packer/sfx/build-windows-zip.ps1', 'tools/cf7-packer/sfx/install.ps1',
    'tools/cf7-packer/sfx/DailyWindow.cs',
    ('tools/cf7-packer/assets/' + $unityRel),
    'tools/tooltip-catalog.cjs', 'tools/audit-as2-class-embedding.js',
    'tools/swf-metadata.js', 'tools/asloader-module-catalog.js',
    'tools/asloader-modules.json', 'tools/asloader-git-set.ps1',
    'tools/verify-runtime-bundle-v2.ps1', 'tools/runtime-build-common.ps1',
    'tools/runtime-build-v2-common.ps1',
    'tools/assert-settings-compat.cs', 'tools/generate-settings-authority-schema.js',
    'launcher/contracts/settings-authority.v2.json', 'launcher/src/Save/SettingsCanonical.Schema.cs',
    'launcher/web/modules/minigames/warlord/tools/verify-runtime.mjs'
)
function Assert-Cf7ProducerInputsClean {
    $changes = @(& git --no-replace-objects -C $RepoRoot status --porcelain=v1 --untracked-files=all --ignored=matching -- @producerPaths)
    if ($LASTEXITCODE -ne 0) { throw '无法核验每日包 producer 控制输入' }
    if ($changes.Count) {
        throw ('每日包 producer 控制输入存在未提交改动；先提交明确候选再构建：' + "`n" + ($changes -join "`n"))
    }
}
$gitRoot = (& git --no-replace-objects -C $RepoRoot rev-parse --show-toplevel | Out-String).Trim()
if ($LASTEXITCODE -ne 0 -or [IO.Path]::GetFullPath($gitRoot).TrimEnd('\') -ine $RepoRoot.TrimEnd('\')) {
    throw '每日 ZIP 必须从完整候选 Git worktree 构建'
}
$sourceCommit = (& git --no-replace-objects -C $RepoRoot rev-parse --verify 'HEAD^{commit}' | Out-String).Trim()
if ($LASTEXITCODE -ne 0) { throw '无法记录候选源码 commit' }
$sourceTree = (& git --no-replace-objects -C $RepoRoot rev-parse ($sourceCommit + '^{tree}') | Out-String).Trim()
if ($LASTEXITCODE -ne 0) { throw '无法记录候选源码 tree' }
Assert-Cf7ProducerInputsClean

# 缺依赖立即失败，不能在门禁不存在时继续出包。
foreach ($required in @($audit, $installer, $viewSource, $unityDll, (Join-Path $RepoRoot 'tools/verify-runtime-bundle-v2.ps1'))) {
    if (-not (Test-Path -LiteralPath $required -PathType Leaf) -or (Get-Item -LiteralPath $required).Length -eq 0) {
        throw "必需资产/审计缺失或为空：$required"
    }
}
. $installer
if (-not $RagExe) { throw '必须显式指定 -RagExe，例如当前配套的 CFN-RAG-v<主>.<次>.<补丁>.exe' }
Assert-Cf7File $RagExe
$rag = Get-Item -LiteralPath $RagExe
if ($rag.Name -cnotmatch '^CFN-RAG-v\d+\.\d+\.\d+\.exe$') {
    throw '终端文件名必须为 CFN-RAG-v<主>.<次>.<补丁>.exe，收到：' + $rag.Name
}
$ragHash = (Get-FileHash -LiteralPath $rag.FullName -Algorithm SHA256).Hash
$unityHash = (Get-FileHash -LiteralPath $unityDll -Algorithm SHA256).Hash
if (-not $Version) { $Version = Get-Date -Format 'yyyy-MM-dd' }
if ($Version -notmatch '^[\p{L}\p{N}][\p{L}\p{N}._-]*$' -or $Version.EndsWith('.')) { throw 'Version 必须是安全的单段文件名' }
if (-not $OutDir) { $OutDir = Join-Path $ToolRoot 'output' }
$OutDir = [IO.Path]::GetFullPath($OutDir)
$zipPath = Join-Path $OutDir ("CF7-每日包-{0}.zip" -f $Version)
# 不提前删除已有交付包，避免失败时把旧包也弄丢。
if ((Test-Path -LiteralPath $zipPath) -or (Test-Path -LiteralPath ($zipPath + '.receipt.json'))) { throw "目标 ZIP 或回执已存在，请使用不同 Version/OutDir：$zipPath" }
New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
$work = Join-Path (Join-Path $ToolRoot 'output') ('.zip-build-' + [Guid]::NewGuid().ToString('N'))
$staging = Join-Path $work 'staging'
$resStage = Join-Path $staging 'resources'
$extracted = Join-Path $work '解压自检'
$pendingZip = Join-Path $OutDir ('.cf7-pending-' + [Guid]::NewGuid().ToString('N') + '.zip')
New-Item -ItemType Directory -Path $staging -Force | Out-Null

function Invoke-ClosureAudit([string]$Payload) {
    & node $audit --payload $Payload --repo $RepoRoot
    if ($LASTEXITCODE -ne 0) { throw '运行时闭包审计未通过，停止出包' }
}

try {
    Write-Host '=== 从当前 worktree 构建每日 ZIP ===' -ForegroundColor Cyan
    Write-Host "  暂存目录: $work"
    # npm 的现有 pack 流水线负责受控输入、字节策略与 AS2 所有权审计；新目录不含历史残留。
    & npm.cmd --prefix $ToolRoot run pack -- --output $resStage --require-worktree
    if ($LASTEXITCODE -ne 0) { throw 'npm run pack 失败，停止出包' }
    Assert-Cf7File (Join-Path $resStage 'CRAZYFLASHER7MercenaryEmpire.exe')
    $marker = Join-Path $resStage '.cf7-packer-output'
    if (Test-Path -LiteralPath $marker) { Remove-Item -LiteralPath $marker -Force }
    Invoke-ClosureAudit $resStage

    New-Item -ItemType Directory -Path (Split-Path -Parent (Join-Path $staging $unityRel)) -Force | Out-Null
    Copy-Item -LiteralPath $unityDll -Destination (Join-Path $staging $unityRel)
    Copy-Item -LiteralPath $installer -Destination $staging
    Copy-Item -LiteralPath $rag.FullName -Destination $staging

    # 仅在构建端编译窗口，不要求玩家安装开发环境。窗口不复制到 Steam 游戏目录。
    $viewDir = [IO.Directory]::CreateDirectory((Join-Path $staging 'installer'))
    $viewExe = Join-Path $viewDir.FullName 'CF7Daily.exe'
    $viewCode = [IO.File]::ReadAllText($viewSource).Replace('__VERSION__',$Version)
    Add-Type -TypeDefinition $viewCode -Language CSharp -ReferencedAssemblies System.Windows.Forms,System.Drawing,System.Core -OutputType WindowsApplication -OutputAssembly $viewExe
    $viewHash=Get-Cf7Hash $viewExe
    # cmd.exe：纯 ASCII、CRLF、无 BOM。正常情况下只需在结果窗口关闭一次。
    $bat = @'
@echo off
title CF7 Daily Update Installer
setlocal
cd /d "%~dp0."
if not exist "%~dp0install.ps1" (
    echo [X] install.ps1 not found. Extract the whole zip again.
    pause
    exit /b 1
)
where powershell.exe >nul 2>&1
if errorlevel 1 (
    echo [X] PowerShell not found. Windows 10/11 is required.
    pause
    exit /b 1
)
echo [CF7] Opening daily update installer window...
powershell.exe -WindowStyle Minimized -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" -FromBatch -WindowSha256 __VIEW_SHA__
exit /b %errorlevel%
'@
    $bat = $bat.Replace('__VIEW_SHA__',$viewHash)
    [IO.File]::WriteAllText((Join-Path $staging '安装更新.bat'), (($bat -replace "`r?`n", "`r`n") + "`r`n"), [Text.Encoding]::ASCII)
    $readme = @"
闪客快打7重置计划 每日包（$Version）

1. 退出游戏，将整个 ZIP 完整解压到独立文件夹（例如 D:\CF7Install）。
   不要在压缩包预览窗口里直接双击，也不要解压到游戏目录内、盘符根目录（如 G:\）或 steamapps\common 等游戏上级目录。
2. 双击「安装更新.bat」。回车或 Y 开始，M 更换目录，N 取消。目标应为包含游戏 EXE 的根目录。
   看到确认回执后请等待五步检查和更新完成。期间不要关窗、重复运行或启动游戏。最后关闭结果窗口即可。
   可点击“查看安装日志”，默认位于 %LOCALAPPDATA%\CF7Installer\Logs。installer 目录需要保留在解压目录里。
3. 本包支持干净 Steam 原版底座直接安装、正常旧每日包覆盖升级；不需要依次安装历史包。
   大小及 SHA-256 均相同的文件跳过写入，安装器逐文件备份覆盖项，只移除旧清单声明而新包不再使用的 runtime 文件。
   不清空 resources，不覆盖存档、Agent 状态或个人凭据；未声明的旧 runtime 文件会阻止安装。
4. 必带终端 $($rag.Name)，放在游戏根目录；旧版本终端也会备份后替换。
5. 全部安装文件按大小/SHA256 核验，复制或 bootstrap --verify-only 失败时恢复覆盖项。
   如果出现 .cf7-update-backup-* 目录，请保留并核对，不要盲目重装。
6. 混装、缺旧清单或损坏环境不承诺自动修复。先备份 resources/saves（含子目录）、resources/data/rag、
   旧 Agent 任务/文本及个人配置；另保留 Windows 用户下 Flash SOL 与 CF7FlashNight 用户偏好。
   SOL 通常在 %APPDATA%/Macromedia/Flash Player/#SharedObjects 下，按本游戏路径定位；不要清空整个目录。
   移开旧游戏目录后恢复真正干净的 Steam 底座，再安装最新包，仅恢复已确认兼容的存档/个人数据。
   Steam「验证文件完整性」不会移除额外 Mod 文件；不要把旧 EXE、runtime 或整套配置拷回新环境。
7. 文件校验不代表真实游戏验收；本候选仍须完成独立安装树中的新建/旧档、战斗、音频和终端验证。
"@
    Set-Content -LiteralPath (Join-Path $staging '使用说明.txt') -Value $readme -Encoding UTF8

    # 在压缩前固定所有文件的相对路径、大小和字节摘要；解压后逐条验证中文路径在内的完整集合。
    $inventory = @{}
    foreach ($file in Get-Cf7Files $staging) {
        $rel = $file.FullName.Substring($staging.Length + 1)
        $inventory[$rel] = @{ Size=$file.Length; Hash=(Get-Cf7Hash $file.FullName) }
    }
    # .NET Framework 的 CreateFromDirectory 会把条目名写成反斜杠，违反 ZIP 规范的正斜杠约定，
    # 部分解压工具会把整棵子树当成单个文件名；这里逐条以正斜杠写条目并当场断言。
    $archive = [IO.Compression.ZipFile]::Open($pendingZip, [IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($rel in ($inventory.Keys | Sort-Object)) {
            [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, (Join-Path $staging $rel),
                $rel.Replace('\', '/'), [IO.Compression.CompressionLevel]::Optimal)
        }
    } finally { $archive.Dispose() }
    $written = [IO.Compression.ZipFile]::OpenRead($pendingZip)
    try {
        if ($written.Entries.Count -ne $inventory.Count) { throw 'ZIP 条目数与暂存文件数不符' }
        foreach ($entry in $written.Entries) {
            if ($entry.FullName.Contains('\')) { throw "ZIP 条目名含反斜杠：$($entry.FullName)" }
        }
    } finally { $written.Dispose() }
    [IO.Compression.ZipFile]::ExtractToDirectory($pendingZip, $extracted)
    $actual = @(Get-Cf7Files $extracted)
    if ($actual.Count -ne $inventory.Count) { throw 'ZIP 解压后文件数量不符' }
    foreach ($file in $actual) {
        $rel = $file.FullName.Substring($extracted.Length + 1)
        if (-not $inventory.ContainsKey($rel) -or $file.Length -ne $inventory[$rel].Size -or
            (Get-Cf7Hash $file.FullName) -ne $inventory[$rel].Hash) {
            throw "ZIP 解压后路径/大小/SHA256 不符：$rel"
        }
    }
    foreach ($rel in @('安装更新.bat', '使用说明.txt', 'install.ps1', 'installer/CF7Daily.exe', $unityRel, $rag.Name, 'resources/CRAZYFLASHER7MercenaryEmpire.exe')) {
        Assert-Cf7File (Join-Path $extracted $rel)
    }
    if ((Get-FileHash -LiteralPath (Join-Path $extracted $rag.Name) -Algorithm SHA256).Hash -ne $ragHash -or
        (Get-FileHash -LiteralPath (Join-Path $extracted $unityRel) -Algorithm SHA256).Hash -ne $unityHash) {
        throw '解压后的终端或 Unity 补丁与构建输入字节不一致'
    }
    $extractedResources = Join-Path $extracted 'resources'
    Invoke-ClosureAudit $extractedResources
    Invoke-Cf7BootstrapVerify $extractedResources
    Assert-Cf7ProducerInputsClean
    $finalCommit = (& git --no-replace-objects -C $RepoRoot rev-parse --verify 'HEAD^{commit}' | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or $finalCommit -ne $sourceCommit) { throw '构建期间源码 HEAD 改变，拒绝混合身份 ZIP' }
    # 最终命名只发生在所有门禁通过之后；不触发 runtime promotion。
    Move-Item -LiteralPath $pendingZip -Destination $zipPath
    [ordered]@{
        schema='cf7-daily-zip-receipt.v1'; zipPath=$zipPath
        zipSha256=(Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash
        zipBytes=(Get-Item -LiteralPath $zipPath).Length; entries=$inventory.Count
        sourceCommit=$sourceCommit; sourceTree=$sourceTree
        producerInputs='CLEAN_AT_START_AND_FINISH'
        runtime=(Get-Cf7RuntimeInventory $extractedResources).Metadata
        manifestSha256=(Get-FileHash -LiteralPath (Join-Path $extractedResources 'runtime/cf7-runtime-manifest.tsv') -Algorithm SHA256).Hash
        consensusSha256=(Get-FileHash -LiteralPath (Join-Path $extractedResources 'config/build/runtime-release-consensus.json') -Algorithm SHA256).Hash
        terminal=[ordered]@{ file=$rag.Name; sha256=$ragHash }; unitySha256=$unityHash
        installerViewSha256=$viewHash; installerScriptSha256=(Get-Cf7Hash $installer)
        zipRoundtrip='PASS'; closureAudit='PASS'; bootstrapVerifyOnly='PASS'; installedGameRuntime='NOT_RUN'
        generatedAtUtc=[DateTime]::UtcNow.ToString('o')
    } | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath ($zipPath + '.receipt.json') -Encoding UTF8
    Write-Host ("完成: {0}（{1:N2} GB；解压/闭包/verify-only 通过，尚未实机验收）" -f $zipPath, ((Get-Item -LiteralPath $zipPath).Length / 1GB)) -ForegroundColor Green
} finally {
    if (Test-Path -LiteralPath $pendingZip) { Remove-Item -LiteralPath $pendingZip -Force }
    if ($KeepStaging) { Write-Host "保留构建与解压现场：$work" }
    elseif (Test-Path -LiteralPath $work) { Remove-Item -LiteralPath $work -Recurse -Force }
}
