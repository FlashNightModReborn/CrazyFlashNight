# #475 本机接手：每日 ZIP 玩家态验收

## 2026-12-18 本机验收结果

**GO，仅限 r7 每日测试包。** 维护者已将此包分发给测试群。原始构建回执的 `installedGameRuntime=NOT_RUN` 描述打包当时的状态，下表记录随后对同一份 ZIP 的实装验收。合入主线后，后续变更与重新编译的 SWF 需要按新版本另行验收。

| 身份 | 记录 |
|---|---|
| ZIP | `CF7-每日包-2026-12-18-r7-4be590f863.zip`，2,678,275,358 字节，12,966 项 |
| SHA-256 | `D104FD49A4CBBC6750C02694E3F8A55C41169CD242604A811BED4CBCFFC491EC` |
| 源码 | [4be590f863](https://github.com/FlashNightModReborn/CrazyFlashNight/commit/4be590f863b573290b430ba610128b5beda2b5dc)，含 main `14b46c2fb7`、PR #477 `fd78018eae`、本机修正和安装窗口 |
| 发行 Runtime | 43 文件，payloadClosureHash 为 `873FFAB11F13CE2E535BF903873E51FB311D1C95678AAAA7CA103DA1E85AB77B` |

| 项目 | 结果与范围 |
|---|---|
| 构建、安装与覆盖 | PASS。官方完整性校验、ZIP 全量解压与启动器自检通过。资源管理器双击原包 BAT，在独立 Steam 副本上分别用回车、Y 和按钮完成新装、旧包升级、同目录重装。每次复核 12,962 个文件，升级写入 1,972 个，重装写入 0 个。取消、错误目录、重复启动和游戏占用按预期处理。回滚故障用隔离夹具验证。 |
| 正常入口与存档 | PASS。根 EXE 建角进入废品场，Steam 外壳重开从 SOL 读回。启动测试用正常订阅及副本临时 App ID。旧包一级档与导入的 17 级档均用副本测试，确认保存退出及重新载入。还原后核对 1,330 份偏好及另外 209 份玩家文件，无差异。 |
| 游戏与资源 | PASS，含重测。安装版 Tooltip 快照、背包与回售报价、装备调制、合成预览、书架图文、闪 1、点歌台和终端联动可用。军阀教学两场内战结算至第 2 回合。练习场四图完成结算，深入禁区进入第二图，覆盖佣兵、换弹、手雷、暂停恢复和声音。游戏内专项由控制器连接安装版正式 Core，战斗档仅增补步枪弹药。 |
| 异常记录 | 首次占用测试后有一次预热空闲实例需清理。Windows 资源耗尽事件前后出现闪 1 黑屏和一次控制器保存退出超时，该次未计通过，恢复环境后同档重测到 GO。控制器在画面暂停时提前开面板曾触发军阀暂停互斥，等房间恢复后复走书架到军阀，两场战果均获接受。保留保护条件，未认定黑屏根因已修复。 |
| 未测与边界 | 未覆盖所有历史混装、其他电脑的下载拦截、禁区全程、付费模型请求及正式 Steam 发布。未晋升 Runtime。 |

以下保留[云端阶段](issue475-cloud-report.md)交给本机的验收步骤。复用时核对当次提交、ZIP 和测试目录，历史回执不授予新操作权限。

## 1. 先备料，机械等待不占 60 分钟主动验收

在已授权 Windows 会话内完成下列准备。命令均从候选仓库根执行；不要把安装树建在仓库内，也不要拿开发入口验收每日包。

```powershell
chcp.com 65001 | Out-Null
$repo = (Resolve-Path .).Path
git status --short
git rev-parse HEAD 'HEAD^{tree}'
npm --prefix tools/cf7-packer ci
npm --prefix tools/cf7-packer run validate-config
npm --prefix tools/cf7-packer run typecheck
npm --prefix tools/cf7-packer test
```

保留本轮完整日志。Windows `windows-daily-package.test.ts` 继续真实执行小 ZIP、官方 runtime verifier、安装事务、未知 runtime 拒绝与回滚；新增普通资源同大小复制损坏、实际备份路径预算、隔离安装准备、ZIP 身份回执及构建前后 producer 脏改拒绝。Linux 的跳过不代签 Windows 结果。

每日配置要求发行输入与冻结 Git 相符。builder 还在构建前后检查实际执行的 Packer config/core/CLI、审计脚本、安装器、Unity 补丁和 Tooltip/asLoader/Runtime 校验 helper，拒绝未提交的生产控制输入，并核 HEAD 未改变；其余文档、测试和无关工具修改不全库阻断。其他会话的修改不回退、不暂存到本单；命中脏改时先在其归属任务解决或选择已提交候选。Tooltip 三个受控派生文件由 Packer 从实际入包输入重建，不手补 manifest。asLoader 三包快照/类所有权仍由现有 pack 门检查，但这不证明 AS 源新鲜。本机机械准备追加现役发布器计划：

```powershell
powershell.exe -NoProfile -NonInteractive -InputFormat None -ExecutionPolicy Bypass `
    -File .\scripts\publish-asloader-modules.ps1 -PlanOnly -LockWaitSeconds 0
```

保留计划日志并解析最后 JSON，以下条件必须同时满足：

- `state === "planned"`，不存在 `installationBlocked`，且 `projectChanges` 是空数组。
- `operations.resident.action`、`operations.shared.action`、`operations.boot.action` 均为 `SKIP`。
- 每项 `operations.*.reason` 为 `verified source key, SWF and compile origin`，且存在非空 `operations.*.originRun`，可定位原始编译凭据。

退出 0 仍可能是 BUILD/invalid，不能据此过门。若有 BUILD、项目投影变化或 origin 新鲜证据不足，按 `AGENTS.md`、`scripts/FlashCS6自动化编译.md` 核既有锁、目标与字体门，使用同一 canonical 发布器去掉 `-PlanOnly` 完成必要的同步与 CS6 GUI 发布，记录新鲜 Compiler 0/0、`buildKey/sourceSnapshotId`、compile origin run 与 `setCommit`，复跑 PlanOnly 直到上述条件成立。机器没有历史 origin receipt 时三项 BUILD 可能是正确结果；云端 Git 字节/所有权不能代签。构建时间另计，审阅产生的 SWF 与记录并提交明确候选后再 strict 打包，不抢他人锁或手改 SWF。

准备三项外部输入：

| 输入 | 发现与准入 |
|---|---|
| 干净 Steam 底座 | AppID 2402310；安装根有 `CrazyFlasher7StandAloneStarter.exe`。应为可信新装副本，无 Mod runtime、saves/data-rag 和源码树；Steam 验证不会删除旧 Mod 额外文件。准备脚本只复制它，不写原目录。 |
| 正常旧每日安装副本 | 明确其旧包/来源身份，存在旧 `runtime/cf7-runtime-manifest.tsv`；在停机后取得的只读副本，可包含隔离旧档。没有真实旧包时省略参数，覆盖升级记 NOT RUN，不能用 fixture 冒充真实历史覆盖。 |
| 配套终端 EXE | 先读 `config.toml` 的 `ragTerminalExePath` 和 `CF7_RAG_EXE` 是否显式指定；否则 Host 从 resources 的父目录发现 `CFN-RAG-v*.exe`（源码 `RagTerminalService.ResolveExePath`），与 `fscommand/launch_rag.bat` 的父目录合同相同。只选择可信发布供给的一份，记录版本、来源和 SHA256。文件名/mtime 不证明协议兼容；不要照抄历史 v3.0.2 示例。 |

本轮未取得可信终端字节，云端没有确认其实际版本。Host 现役要求 `--embedded`、`127.0.0.1:7077/api/health` 与 integration bind/unbind/shutdown、LLM 配置等接口；第 49–54 分钟核真实进程/接口及无凭据降级，不为测试填入未知密钥。

## 2. 复用现有 builder，准备真正安装后的独立树

```powershell
# 由本机 Agent 填入已发现的可信输入；不是让维护者转录哈希。
$rag = '<可信配套 CFN-RAG-v主.次.补丁.exe 的绝对路径>'
$version = 'issue475-' + (git rev-parse --short HEAD).Trim()
& .\tools\cf7-packer\sfx\build-windows-zip.ps1 -Version $version -RagExe $rag
$zip = Join-Path $repo ('tools/cf7-packer/output/CF7-每日包-' + $version + '.zip')
$cleanBase = '<可信干净 Steam 底座副本>'
$oldDaily = '<代表性正常旧每日安装副本>'
$sandbox = 'C:\q475\run01' # 必须全新；失败现场不覆盖，不要求此固定盘符。
& .\tools\cf7-packer\sfx\prepare-player-acceptance.ps1 `
    -ZipPath $zip -CleanSteamRoot $cleanBase -OldDailyRoot $oldDaily -SandboxRoot $sandbox
```

首次依赖准备、必要 CS6 发布、压缩/完整解压及副本复制单独计时。默认构建目录过长时用短检出/输出；路径门按实际输出、安装与备份完整路径计算，不能只看相对路径长度。

builder 自动写 `<ZIP>.receipt.json`：源码 commit/tree、ZIP SHA256/大小/条目数、runtime identity/closure、manifest/consensus、终端与 Unity 字节。它没有运行游戏。准备入口拒绝既有 SandboxRoot、源码树、链接及路径重叠；只在全新 `clean` / `upgrade` 副本调用 **ZIP 内的 install.ps1**，验证安装器属于当前候选、解压包闭包、全部安装文件字节、玩家态哨兵和 runtime。它保留日志及 `acceptance.json`，状态只到 `INSTALLED_AWAITING_GAME`，游戏旅程全部 `NOT_RUN`。

安装器失败/超时先看 `*-install.log`、`*-install.stderr.log`、`.cf7-update-backup-*`，保留首因和未知结果。准备入口超时不杀进程、不清备份、不重放；先核该 PID 和事务现场。脚本退出 0 仍不能签 GO。

## 3. 玩家态与存档边界

验收对象固定为 `<sandbox>/clean/resources` 与 `<sandbox>/upgrade/resources`。必须无 `.git`、`tools/tooltip-catalog.cjs`、`launcher/src`、`scripts/org`；保留发行必需的 `tools/rapfi`、`tools/dotnet-runtime`。Tooltip 的 `IsCheckout` 只看根 `.git` 或工具文件，二者均缺失才进入 `ReadPackage`；核 `data/tooltip` 两份快照与日志，不允许临时复制开发工具来“修好”安装树。

| 状态 | 权威落点 / 保护方法 |
|---|---|
| Shadow、墓碑、修复备份、CF6 checkpoint | `resources/saves/**`；`ArchiveTask`、`SaveSlotCatalog`、`Cf6CheckpointStore`。保留完整目录语义，不仅复制单个 JSON。 |
| Flash SOL | `%APPDATA%/Macromedia/Flash Player/#SharedObjects/<随机根>/localhost/<本游戏实际路径>/…/*.sol`，由 `SolFileLocator` 按当前 SWF/EXE 根定位；不跨游戏根猜选、不全局清空。 |
| 用户偏好 | `%LOCALAPPDATA%/CF7FlashNight/launcher_user_prefs.json`；不可用才回退 `resources/launcher_user_prefs.json`（`UserPrefs`）。独立游戏目录不能隔离这项。 |
| Agent 持久状态 | `resources/data/rag/agent_saves/<slot>/**`，以及旧 `data/task/agent_tasks.json`、`data/task/text/agent_text.json`；安装不覆盖。 |
| 终端网页个人状态 | `resources/launcher/webview2*_userdata/**`，固定引擎另有 `fixed-<version>` 子目录；可能含配置/凭据，不能入包或整体回迁到新安装。 |

**普通标准入口旅程在专用 Windows 测试用户/隔离系统快照中执行**，使用已授权的旧档副本。准备脚本不会创建账号或启动游戏。仅设 APPDATA/LOCALAPPDATA 环境变量不能证明 `.NET GetFolderPath` 或 Flash 已隔离，不能据此触碰真实玩家状态。

**独立副本的 Steam 启动环境。** 请使用已登录且拥有游戏的 Steam 客户端。2026-12-18 本机复验时，在独立路径直接运行根 EXE 或 harness，即使 Steam 在运行也会因启动环境缺失收到 `CF7-LAUNCH-STEAM-NOT-RUNNING`。在本次测试专用的子进程中设置 `$env:SteamAppId='2402310'` 和 `$env:SteamGameId='2402310'`，再启动根 EXE 或下方 MCP。必须在对应本轮日志中核实 `No valid .git entry found`、`SteamAPI initialized` 和 `BIsSubscribedApp(2402310) = True`。不得跳过所有权检查或将环境设置写入系统。启动独立 Steam 外壳前，按 [Steamworks 开发启动文档](https://partner.steamgames.com/doc/api/steam_api#SteamAPI_RestartAppIfNecessary) 避免重新定位到玩家主安装，测试用 `steam_appid.txt` 只放在临时副本外壳旁，退出后移走，严禁入包。

原版 Steam 底座本身包含与 Mod 启动器同名的播放器。准备脚本按已核对的原版长度和摘要准入。保留下载清单，并独立验证原版文件全集。识别新版原版时先复核 Steam depot，不能放宽为任意同名 EXE。

已有 harness 可从仓库作为外部控制器连接安装树，不必把工具装进玩家目录：

```powershell
# MCP stdio 的 projectRoot 显式绑定实际安装树；工具代码仍在仓库之外。
node -e "require(process.argv[1]).startStdioServer({projectRoot:process.argv[2]})" `
    (Join-Path $repo 'tools/cf7-agent/harness-mcp.js') `
    (Join-Path $sandbox 'upgrade/resources')
```

`cf7_session_start` 必须显式传 `runtimeMode:"formal_runtime"`，禁止 `auto` / candidate fallback；回执核 `processPath`、Core SHA、buildIdentity/closure 和 installed resources 根。`cf7_save_list` 只在副本中找有代表性的旧档，`cf7_save_clone` 克隆到本轮唯一 `cf7_agent_475_<标识>`，不复用既有同名槽；可复用受控 patches 准备等级/物资，但旧档原样读写重启必须另测，不能拿修补后的档代签兼容。仍走 `cf7_panel_open`、`cf7_web_act`、`cf7_world_act` 的真实生产通路，不直接注入业务回包或改地图完成状态。

现役 `live-e2e-journey.js` 从自身目录选根，直接照抄其命令会测开发树；因此本单用上述显式 projectRoot 的同一 harness 接口。harness 直启受验 Core 会改变部分启动、焦点和终端装配，**不能代签标准根 EXE、Steam 外壳、物理输入/显示/音频与 RAG 旅程**。这些仍从 `acceptance.json` 的 `standardEntry` / `steamShellEntry` 真实启动。准备脚本不自动创建能玩的旧档，缺旧档样本应记 NOT RUN。

### 最小夹具与地图参数

背包工作台的有效入口为 `cf7_panel_open {"panel":"workbench","profile":"battlebox","view":"storage"}`。等待 `success=true` 和匹配的 `activePanel` 后再使用 `cf7_web_screenshot`。隐藏的 WebView 上请求截图可能造成测试通道超时。`view:"inventory"` 不在现行 AS2 的准入列表。军阀沙盘走 `warlord-test` 打开真实战役目录，选择九节点教学，核对转场先退幕再开沙盘，至少执行一回合。勿将仅见到选关页当成沙盘运行。

现有 MCP 的最短旧档路线（参数中的槽位由本机读取，后缀每次唯一）：

```text
cf7_save_list {}
cf7_save_clone {"fromSlot":"<安装副本中的现存源槽>","toSlot":"cf7_agent_475_<唯一后缀>"}
cf7_session_start {"slot":"cf7_agent_475_<唯一后缀>","runtimeMode":"formal_runtime","fresh":false,"allowHeadlessFallback":false}
```

不打补丁的克隆用于旧档保存/退出/新 PID 回读。商店与合成测试另建唯一克隆，可仅补 `patches:{"gold":100000,"kpoints":10000}`；沿用原装备。`level` 不补经验/技能/装备，`addItems` 不校验完整装备状态，不用来伪造可玩旧档。**不要用 `patches.mainProgress` 解锁地图**：它只改旧数组投影，真实读档随后由 `tasks.task_chains_progress.主线` 覆盖。选择实际已达主线 24 的隔离旧档，最终以 live admission 为准。

| 代表路线 | 区域 / 关卡 | 当前 UI ID | 原生条件 |
|---|---|---|---|
| 传统段 | `基地门口` / `新手练习场` | `stage_0_0` | 主线 ≥ 1 |
| 新环境 | `地下2层` / `深入禁区` | `stage_25_1` | 主线 ≥ 24；第 0 小节即可覆盖多层环境、实例与 realtime 探照灯 |

先 `cf7_panel_open {"panel":"stage-select","timeoutMs":12000}`，再 `cf7_web_snapshot {"rootSelector":".stage-select-panel","maxElements":120}` 观察实际 DOM。通过 `cf7_web_act` 的 click 使用 `#stage-select-frame-toggle`、`.stage-select-tab[data-frame-label="地下2层"]`、`.stage-select-stage-button[data-stage-name="深入禁区"]` 与 `#stage-select-inspector-difficulties .stage-select-difficulty[data-stage-name="深入禁区"][data-difficulty="简单"]`。每步读取实际状态，最后 `cf7_world_snapshot {"includePlayer":true}` 核场景/主角/波次；点击成功回执不等于已入关。传统段替换对应区域/关卡。

需要判断 live 数据时可用 `cf7_web_act {"action":"eval_readonly","script":"StageSelectPanel._debugGetState()"}` 查看非空 `runtimeSnapshot.admissionCatalog`、目标 `nativeUnlockedStages` 与 `lastError`；不调用 `_debugSet*`、不注入快照、不使用 `stage-select-test` 页面。若无可解锁旧档，记新环境旅程 NOT RUN，不能靠修改任务完成记录签通过。

## 4. 60 分钟主动验收与裁决

| 时间 | 路线 | 必须留下的证据 |
|---|---|---|
| 0–8 | 读准备回执，复核 clean 安装和身份；准备未完成则执行实际安装 | 最终 ZIP SHA、真实路径、安装退出码、manifest/consensus、Core 字节 |
| 8–13 | upgrade 正常旧包覆盖；核哨兵、旧 runtime/终端退役 | 旧输入身份与保护文件前后 SHA；fixture 与真实旧包区分 |
| 13–22 | 标准根 EXE及 Steam 外壳冷启动；新建角色/教学首个可输入；旧档保存→退出→新 PID回读 | 真 Core/Flash握手、输入、slot/attempt、持久化读回；只前门/verify-only均不足 |
| 22–29 | 背包 Tooltip、商店、合成、字体/头像/纸娃娃、工作台 | `ReadPackage`、正确图标/字体、交互不降级、无开发工具依赖 |
| 29–36 | 书架图文/漫画，Ruffle闪1，军阀沙盘至少一回合 | 三个独立资源域加载/返回；不得假设同一页成功覆盖全部 |
| 36–49 | `基地门口/新手练习场` 传统段 + 已解锁的 `地下2层/深入禁区` 或书架 CF6 代表段 | 特殊弹体/原生图集、光照/SFX、换弹/输入、佣兵、暂停、过图或结算回流；不要求全关通关 |
| 49–54 | 点歌器实际播放、RAG 终端从普通 Host 拉起 | 实际声输出、EXE路径/哈希、7077健康与Host集成、无凭据降级；harness不能代签 |
| 54–60 | 归并日志/截图/状态，写回 `acceptance.json` 或同目录报告 | 每条 PASS/FAIL/NOT RUN、首因、最终 ZIP SHA、GO/NO-GO |

**GO** 需要两条真实安装路径、最终 ZIP/闭包强门、标准入口及上述关键旅程全部成立，且维护者接受所列非阻断已知问题。缺少真实旧每日样本、旧档重启、标准入口或关键旅程时不自动签 GO。启动/读档/持久数据、必需资产/哈希、严重输入/转场/结算、完整性门任一失败均 **NO-GO**。

有界修复若改变包内任何字节，重新构建 ZIP、重新安装，并绑定新 SHA，重跑全量完整性及受影响旅程。禁止手改安装树后宣称原 ZIP 合格。main 若前进，由 Agent机器化核对重叠修改与最终身份；不按本交接旧基线覆盖其他施工。

异常混装的兜底：停机备份上述确认为该游戏的存档/个人状态，保留故障树与安装备份，移开旧目录后恢复真正干净 Steam 底座，安装最新完整每日包，仅恢复确认兼容的数据。不要整套复制旧 runtime、EXE、配置或 WebView 凭据缓存；不要假设 Steam 验证会删除额外文件。安装树兼容与旧档兼容分别记录。
