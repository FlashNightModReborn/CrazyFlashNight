# CF7-Packer — CF7 发行打包工具

将 git 仓库/工作区按声明式规则打包为发行版目录，供美术、测试同学一键操作。

## SteamOS 与更新器长期方向

每日包继续作为更新输入；公共更新核心 + Windows / SteamOS 适配层、依赖按需下载与复用的方向见 [Steam Deck 实机验证与更新器长期路线](../../docs/SteamDeck实机验证与跨平台更新器长期路线-ADR-2026-09-07.md)。该更新器尚未实现，未来复用本工具文件选择和完整性约束，GUI / CLI / Agent 调同一核心。

下文 Linux / macOS 启动能力指打包工具本身，不等于游戏已兼容这些系统。现有 `sfx/install-unix.sh` 主要定位目录并复制文件，尚不负责完整的 Proton / .NET / WebView2 供给；指定历史每日包在 Deck 上只验证到混合前门，Flash 连接仍超时。

## 先决条件

| 依赖 | 版本 | 用途 |
|------|------|------|
| Node.js | ≥ 18 | 运行环境 |
| npm | ≥ 10 | 依赖管理（首次由 GUI 自动安装） |
| 7-Zip | 任意 | SFX 安装包构建（仅构建 SFX 时需要） |

7-Zip 需安装到标准路径（`C:\Program Files\7-Zip\` 或 `C:\Program Files (x86)\7-Zip\`），构建脚本会自动检测。如已安装 7z.sfx 模块，将生成单文件自解压安装包。

## 快速开始

### GUI（推荐）

首次运行会自动校验依赖、补齐缺失模块并按需重建 `core/web` 产物，无需手动操作。

| 平台 | 启动方式 |
|------|---------|
| Windows | 双击 `launch.bat` |
| macOS / Linux | `chmod +x launch.sh && ./launch.sh` |

支持 macOS Intel / Apple Silicon (M1+) 和 Linux x64。

GUI 功能：
- Treemap 可视化查看文件分布，支持逐层下钻
- 文件树浏览 + 搜索过滤
- 右键菜单：打开文件 / 在资源管理器中显示 / **排除文件** / **删除并排除**
- 排除操作会自动写入 `pack.config.yaml` 对应层级的 `exclude` 规则
- 每日配置默认原样复制 JSON/XML；通用编辑器仍可按需设置致密化
- 层级统计会显示估算大小，方便做空间审视
- 差异对比：对比任意两个 git tag 的打包结果差异（含内容变更检测）
- 打包后可一键构建 SFX 安装包（需要 7-Zip，有 7z.sfx 时生成单文件自解压包）

### CLI

```bash
cd tools/cf7-packer
npm ci               # 按锁定依赖安装（GUI 模式无需手动执行）

# 预览（不复制文件，只统计）
npm run pack:dry-run

# 执行打包
npm run pack

# 从指定 git tag 打包
node --import tsx packages/cli/src/index.ts pack --tag "闪客快打7重置计划2.71整包"

# 对比两个版本的打包差异
node --import tsx packages/cli/src/index.ts diff --base "闪客快打7重置计划2.66整包" --target "闪客快打7重置计划2.71整包"

# 校验配置文件
npm run validate-config

# 校验依赖并按需重建运行时产物
npm run ensure:runtime

# 列出所有 git tag
npm run list-tags
```

### 生成可直接安装到 Steam resources 的 zip（Windows，不需要 7-Zip）

每日 ZIP 入口每次从当前 worktree 重新执行 `npm run pack`，不复用旧 `PackOutput`；必须显式提供本机可信、与当前 Host 合同匹配的版本化终端 exe。版本和路径从 `config.toml` 的 `ragTerminalExePath`、`CF7_RAG_EXE` 及实际安装目录发现，不从历史 README 示例猜测。完整准备与验收入口见 [#475 本机交接](../../docs/reports/issue475-local-handoff.md)：

```powershell
cd tools/cf7-packer
npm ci
npm run typecheck
npm test -- windows-daily-package.test.ts
powershell -ExecutionPolicy Bypass -File sfx/build-windows-zip.ps1 `
  -Version 2026-12-18-candidate `
  -RagExe $ragExe # 前面按现役合同解析出的可信绝对路径
```

产物 `output/CF7-每日包-<版本>.zip`，解压后顶层是：

```text
resources/                              当前 worktree 的正式 runtime 运行树
CrazyFlasher7StandAloneStarter_Data/    Unity 外壳补丁（Assembly-CSharp.dll）
install.ps1                             安装脚本
安装更新.bat                             玩家双击的入口
installer/CF7Daily.exe                   窗口组件，只在解压目录运行
使用说明.txt
CFN-RAG-v<实际版本>.exe                  必带且已验证合同的终端程序
```

构建门禁：审计脚本、安装器、Unity 补丁、官方 `verify-runtime-bundle-v2.ps1` 与终端均不可缺失；runtime 按 manifest 与当前仓库逐条核对大小、SHA-256、文件集合及 v2 consensus；ZIP 生成后完整解压，再逐文件核对相对路径、大小、字节和中文条目，并对解压出的 `resources/` 执行闭包审计与 bootstrap `--verify-only`。

将 ZIP 完整解压到独立文件夹（例如 `D:\CF7Install`，不要在压缩软件内直接双击，也不要解压到游戏目录内、盘符根目录或 `steamapps\common` 等游戏上级目录），双击“安装更新.bat”。安装器按 AppID 2402310 查找 Steam 游戏根目录。按回车或输入 Y 开始，按 M 编辑目录或点击“浏览”，N 取消。编辑路径时按回车或点按钮确认。不要选 resources 子目录。安装期间请勿启动游戏或关闭窗口。完成后关闭一次结果窗口即可。默认日志在 `%LOCALAPPDATA%\CF7Installer\Logs`，无法写入时改用临时目录，可从结果窗口打开日志。可用 `install.ps1 -GamePath <游戏根目录> -NoPause` 做无人值守安装。`-FromBatch` 配合 BAT 中的 -WindowSha256 验证界面文件并进入窗口确认。直接执行脚本仍可使用控制台交互。`-DeleteSelf` 兼容旧参数，不自动删除文件。

Windows 构建机用系统 .NET Framework 编译 DailyWindow.cs。窗口只回传一次目标目录或取消，校验、事务和回滚均由同一份 install.ps1 执行。窗口丢失不能触发默认确认。请保留完整解压目录，勿单独移动 BAT。

安装器阻止重复运行，并在检查和写入前检查游戏及终端进程。五步覆盖环境检查、安装包及原文件比对、备份写入、全量复核、启动器自检。大小和 SHA-256 相同的文件跳过写入，但仍须逐一核验。最终复核对大包最多并行读取四路，每个相对路径必须收到唯一的成功记录。写入与恢复串行执行。只替换需要更新的文件，只退役旧清单声明的 runtime 文件和符合命名合同的旧终端，保留用户存档、Agent 状态和个人配置。写入、复核或自检失败时按相反顺序撤回本次改动并校验恢复文件。看到回滚未完成或残留备份时，请保留日志和备份目录，先核对再重试。

安装更新必须保护完整 `resources/saves/`，包括顶层旧输入与 `slots-v1/` 主档和隐藏目录。版本切换前保全旧端 SOL、设置日志和该目录。已经产生新进度的安装请按[存档恢复说明](../../launcher/docs/save-handoff-recovery.md)使用配套版本，禁止在原目录回滚到只认旧端的启动器继续写。

玩家入口验收应在隔离副本里双击最终 ZIP 解压出的 BAT，分别走回车和 Y，检查误输入、取消、切换目标、进度、重复启动、退出、日志与存档保留。自动安装不能代替这条交互验收。

注意：这份 zip 的顶层是 `resources/`，不能把日期文件夹直接塞进 `resources`；zip 由 .NET 写入，不要改用系统压缩或 `tar` 重打。`--verify-only` 与闭包审计只证明文件完整，不启动 Core，也不等于新建存档、转场、终端和插话已实机可玩；交付前仍需独立沙箱运行游戏。测试夹具必须使用短路径，例如 `E:\cf7-daily-tests`，避免 Windows 深路径导致 bootstrap 探针失败。`build-sfx.sh` 的 `.7z` 路线仍需构建机安装 7-Zip。

构建同时生成 `<ZIP>.receipt.json`，绑定源码 commit/tree、ZIP SHA256、Runtime manifest/consensus 与外部输入哈希。它明确标记真实游戏 `NOT_RUN`。`sfx/prepare-player-acceptance.ps1` 从此实际 ZIP 向全新 clean/upgrade 副本安装，保护源树并生成 `acceptance.json`；它不会自动启动游戏或签 GO。只支持干净 Steam 底座和正常旧每日包，异常混装安全拒绝后按交接重置。

### 输出目录模板

`output.dir` 和 GUI 里的输出路径输入框支持以下占位符：

- `{version}`：配置中的版本号
- `{tag}`：当前 git tag（会自动做跨平台文件名净化）
- `{mode}`：`worktree` / `git-tag`
- `{date}`：当前日期（`YYYY-MM-DD`）
- `{timestamp}`：当前时间戳（`YYYYMMDD-HHmmss`）

## 打包规则

所有规则在 `pack.config.yaml` 中声明，修改后立即生效，无需改代码。

### 采集策略

| 模式 | 采集方式 | 适用场景 |
|------|---------|---------|
| worktree | 文件系统扫描；每日配置另合并 HEAD 路径并校验实际字节 | 发行只接受已提交且未变更的选中输入；不会混入未审阅现场 |
| git-tag | `git ls-tree` | 精确还原历史版本 |

### 发行输入与字节保真

每日配置启用 `source.requireClean: true`：对实际选中路径检查 Git HEAD、缺失、未跟踪/ignored、链接及修改；读入前后比对 HEAD 和原始字节，复制后核 SHA256。与发行无关的开发改动不阻断。Windows 保留名、大小写冲突和文件/目录冲突在复制前拒绝；Windows 输出及安装事务按真实路径预算检查，不凭猜测的 Steam 前缀拒绝 Linux 构建。

Tooltip 的三项派生文件从实际已选输入重新生成，旧工作区派生字节不被读取。asLoader 保留成套快照与生产类归属检查；源码新鲜度仍须按交接在可信 CS6 环境读取 `PlanOnly` / compile origin，三包字节一致本身不代签编译来源。

**每日包默认 `output.minify.enabled: false`，JSON/XML 原样复制。** #475 当前 selector 全量 A/B：755 个 JSON/XML、615 个发生字节变化；旧策略逐文件 DEFLATE level 6 只省 237,909 B（约 232 KiB），却会破坏书架等原始字节摘要并增加 XML 空白风险。故退役每日默认致密化，不继续扩张例外名单。通用工具仍保留 `extensions` / `exclude` 能力，独立使用者可明确启用；`minify.exclude` 只控制字节变换，不影响文件收录。

可重复生成输入差异和压缩测量：

```bash
npm run audit:inputs -- --base d512245666d2c0bbddc3aff3649f708655f31415
# --minify-config 指向欲比较的旧策略配置；selector 始终取当前配置
npm run compare:minify -- --minify-config /path/to/previous-pack.config.yaml
```

生成器与运行消费者各自保留 schema 契约：书架检查 `files` 与 `originalMovie` 的大小/摘要，`sourceArchive` 等只作上游溯源；Tooltip 校验随包 receipt 与实际输入；Warlord 复用自身 `verify-runtime.mjs --root <包内模块>`。不通过重写摘要来迁就意外字节变换。

### 出包前闭包审计

`scripts/audit-runtime-closure.mjs` 在出包前核对运行时闭包，`sfx/build-windows-zip.ps1` 已把它设为前置门禁，审计失败会直接停止出 zip：

```bash
npm run audit:closure -- --payload ./output/2026-10-28
```

审计覆盖：关键运行时文件与 runtime manifest；`runtime/**`、`launcher/web/**`、`launcher/data/**`、`launcher/agent-assets/**`、`fonts/**`、`flashswf`、`sounds` 与仓库的差异；运行时状态不得进包（Agent 任务/文本、`data/rag/**`）；`list.xml` 注册项、`bgm_list.xml` 曲目与关卡 `<Path>` 引用；页面 / CSS / JS 引用；字体哈希链与转场图片清单。双向集合直接复用 production selector：应收未收和应拒误收都失败，不维护第二份排除名单。新增生产引用即使源码也不存在仍失败；标为 `<Subtype>废弃关卡</Subtype>` 且源码本就无 `.xml` 的历史条目静默跳过（不再产生冗余告警），若源码存在对应 `.xml` 则仍须打包闭合。

新增运行时目录或文件类型时，优先把整个运行时目录纳入 `include: [ "**/*" ]` 再用 `exclude` 收窄，而不是逐个列文件名——历史上逐文件白名单漏过 `world-lighting/`、`scene-transition.html` 等合成表面页面和两个 about 文档。确属开发产物的路径只在 `pack.config.yaml` 中排除，并注明消费者依据。Flash 源稿、军阀沙盘 src/tests/tools、构建副产物和上游导入源均排除；合法 runtime/vendor、Ruffle、书架、音视频和 `cowboy-test.json` 生产注册仍保留。

### 层级概览

| 层级 | 规则 |
|------|------|
| data | XML / JSON 配置 + 情报文本（含 `data/rewards/choice-rewards.runtime.json` 启动配给目录）；排除 RAG 草稿、intelligenceMD 设计稿、unused/、`task/*_old.json` 孤立备份、levelEditor/、`**/*.md`、`**/*.xlsx`、`**/*.py`、`**/test_loader.as`、`**/*.lnk`；**排除 Agent 运行时状态 `task/agent_tasks.json` 与 `task/text/agent_text.json`**（后端按玩家写入，打进包会覆盖玩家数据；list.xml 支持缺失不阻塞） |
| scripts | `asLoader.swf`、`asLoaderShared.swf`、`asLoaderLogic.swf`（三模块运行时代码闭包，源码不打包） |
| flashswf | 编译后 .swf + 运行时资源（白名单 `**/*.{swf,png,flv,html}` + `portraits/**/*.xml` + `_ruffle/**` Ruffle 运行时；显式排除 XFL 工程附属 `**/{LIBRARY,META-INF,bin}/**` + `**/*.xfl` + `DOMDocument.xml` / `MobileSettings.xml` / `PublishSettings.xml`，以及 `.fla`、`.xlsx`、`*-备份.swf`、Ruffle 自带文档 `_ruffle/README.md` / `_ruffle/LICENSE_*` / `_ruffle/package.json`、`**/AI草稿/**` 设计稿、`arts/things*` 源目录、`unused/`、`miniGames/`、`ComicTool/`） |
| sounds | `export/` SFX + `bgm_list.xml` + 各专辑 BGM 音频（`**/*.{mp3,wav,ogg,flac,m4a,mp4,aac,adts,opus}`，含玩家自定义，由 MusicCatalog 运行时扫描）；`export/` 下文件名即运行时 SFX id，legacy `.waz` 只要仍被 `data/items/*.xml` 引用就必须保留；XFL 残余 exclude 为防御性 |
| runtime-release-consensus | 精确收编 `config/build/runtime-release-consensus.json`；这是 v2 promotion 原子落盘的正式部署共识记录，其余构建治理文件不进入玩家包 |
| config | 游戏运行时配置；排除 `*.md`、`audio-v2/**` 资格验证输入和 `build/**` 构建治理文件 |
| root-files | 根目录运行时文件：native bootstrap `CRAZYFLASHER7MercenaryEmpire.exe`、`hotkey_guard.exe`、Flash Player、SWF、`crossdomain.xml`、`config.xml` / `config.toml` |
| launcher-runtime | FDD Core 运行时：Core apphost / metadata、`cf7-runtime-manifest.tsv`、`THIRD-PARTY-NOTICES.txt`，以及 ClearScript、WebView2、Vortice 和 NativeHud SVG（ExCSS / SkiaSharp / HarfBuzzSharp / Svg.Skia）managed/native 闭包；DLL 均使用逐文件白名单 |
| runtime-installer | 缺运行时时由 bootstrap 拉起的 Windows Desktop Runtime installer：`tools/dotnet-runtime/windowsdesktop-runtime-10.0.8-win-x64.exe` |
| launcher-web | WebView2 overlay 前端整目录收（页面、`modules/`、`assets/`、`content/`、`generated/`、`icons/` 等全部运行时闭包）；新增页面 / 正文 / 子目录不再需要改白名单。仅排除 `dev/`、`mockups/`、`modules/**/dev/`、`modules/**/reference/`、各 minigame & cursor & fonts 的 README、`assets/**/_copy_bg.py` 开发脚本、`assets/**/report.json` 烘焙审计报告 |
| runtime-fonts | 根 `fonts/` 整目录收（XML/XSD、许可证、README 与 `permanent/runtime/` 常驻字体）；仅排除 `temporary/**` 临时覆盖与缓存 |
| launcher-data | Launcher 运行时数据整目录收（存档修复字典、`guidance-catalog.json`、`tutorial-journeys.json`、`scene-transition/`、`world-lighting/` 等）；仅排除运行时生成的 `dialogue-portraits/**`、`doll-portraits/**` 立绘缓存。新增启动期数据子目录无需改配置 |
| launcher-agent-assets | 精确收编 Wings 运行时直接读取的 `launcher/agent-assets/lore/public-companion.v1.json`；schema 与 fixtures 仍留在开发/测试链 |
| launcher-scripts | V8 运行时 bundle（搓招 `GameInput`、Tooltip bundle 与随包生成器等实际 dist JS） |
| rapfi | 五子棋引擎与权重文件：5 个 Windows CPU 变体 + `*.bin` / `*.bin.lz4` 权重 + `config.toml` + `AUTHORS`（`tools/rapfi/`） |
| root-dirs | 教程（`0.说明文件与教程/`）、Flash fscommand 桥（`fscommand/**`，含 RAG dev 桥 + 后续 DLC 预留的外部启动通道）；`闪7重置版字体/` 是 Flash 作者目录，不进入 C#/Web 玩家包 |

> globalExclude（所有层共用）：`**/.DS_Store`、`**/Thumbs.db`、`**/*.bak`、`**/__pycache__/**`、`**/~$*`（Office/WPS 临时锁）、`**/*请勿上传git*`（设计稿命名约定）、`**/*.log`、`**/*.obj`、`**/.vs/**`（构建中间产物 / IDE 缓存防御）、`**/test_npc_loader.as`（根级 AS2 测试加载器防御性排除）

## 架构

```
packages/
├── core/   三层后端：collector → filter → packer
│            支持 AbortSignal 取消
├── cli/    命令行入口
└── web/    Electron + React GUI
```

## 开发

```bash
npm run typecheck    # 类型检查
npm test             # 运行 Vitest 回归
npm run dev:web      # Vite 开发服务器
npm run dev:electron # Electron 开发模式
```
