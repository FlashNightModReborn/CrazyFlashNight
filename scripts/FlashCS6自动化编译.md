# Flash CS6 自动化编译指南

**文档角色**：Flash CS6 编译 smoke canonical doc。  
**最后核对代码基线**：commit `f9e45dbd877bdc9f35c9c5e9a0b9c3e86b5a60de` 及 2026-12-16 CS6 并发与宿主所有权重构（机器级宿主台账、有界排队、跨工作树空闲自动重绑与干净自动化宿主轮换）。2026-11-14 的 `c475797b8afaf37e9b5fe7d805ca932a668d4ed8` 记录多机器宿主与 VA 轮换基线。

本文件只讲 **Flash CS6 编译与 smoke 验证链**：计划任务、JSFL、trace、编译器错误、截图与故障排查。  
游戏启动与运行自动化请看 [automation/README.md](../automation/README.md)。
Test Movie 只保存本次新增的 Flash trace 到 `scripts/flashlog.txt`，并检查失败断言。纯 publish 读取本轮 Compiler 和 Output。两种模式均要求新鲜 Compiler Errors 为 0/0。

## 1. 当前定位

- Agent 可从终端触发 Flash CS6 `testMovie()` 或 `publish()`，并读取对应的 trace / 编译器输出
- 这条链路当前仍属于 **smoke 级验证**
- 没有目标所需的新鲜证据组合（至少本轮 `compiler_errors.txt` `0/0`；publish 另需 SWF 刷新，测试另需行为证据）时，不要直接声称“已编译通过”

## 2. 前提条件与多机器环境分流

- 已以管理员身份运行过一次 `scripts/setup_compile_env.bat`（部署 `cf7_compile_loader.jsfl`、`flash_project_path.cfg`、`mm.cfg`，并登记不限时的 `FlashCS6Task` 生命周期任务与显式调用 `Flash.exe "<Loader>"` 的 `CompileTriggerTask` 触发任务）
- 编译命令必须选择目标。配置好的 Windows 节点使用 `FlashCS6Task` 冷启动编辑器，再由 `CompileTriggerTask` 执行与当前工作树匹配的 loader。
- 已安装 Node.js；TestLoader 的 `function codeSize < 60000` 是硬门，缺少 `node` 或 `tools/swf-function-sizes.js` 时会在触发 Flash 前失败。非 TestLoader 目标缺少 Node 时，预编译 BOM 门仍只告警降级
- 更新本版 loader 或迁移工作树时，在旧工作树、编辑器和两项任务均已收束的维护窗口运行 setup。setup 核对旧绑定和已知 loader，并保留既有诊断。当前维护者的手动文档须先由本人处理。

### 多开发机兼容形态（标准安装 vs 绿色便携版）

不同开发机的 CS6 安装来源不同，**不要把某台机器的兼容层注册表硬搬到所有机器**：

1. **标准完整安装版 CS6（推荐新机形态）**：MSI 安装器已完整写入系统 COM / 许可项，**无需设置任何 `AppCompatFlags\Layers` 兼容标志**。直接运行一次 `scripts/setup_compile_env.bat` 建立双计划任务即可免弹窗、免 `.jsfl` 默认关联串台（与 Adobe Animate 共存时同样安全）。
2. **绿色便携版 CS6（需提权桥接形态）**：缺少系统级注册表项时直接普通启动可能报错退出，此时在 `AppCompatFlags\Layers` 中**仅保留 `~ RUNASADMIN`**，配合双计划任务（`RunLevel=Highest`）即可从非提权终端与 Agent 会话无感调用。**严禁额外勾选或保留 `WIN7RTM` / `WINXPSP3` 兼容模式**——实测 `WIN7RTM` 会强制注入 `AcLayers.dll` 兼容堆垫片，导致 `asLoader` 单次发布慢约 `25%` 并额外吞噬约 `216 MiB` 的 32 位虚拟地址空间，大幅提高长程施工 OOM 崩溃率（量化对照与新机只读自检脚本见 [`docs/flash-cs6-va-exhaustion-and-host-profile-2026-11-14.md`](../docs/flash-cs6-va-exhaustion-and-host-profile-2026-11-14.md)）。

## 3. 使用方式

### 目标选择速查

先判断改动属于哪一层，再选 `-Target`；默认频率 / 优先级是 **asLoader → TestLoader → main**，不要把“改了 `.as`”直接等价为 `main`。

| 层级 | 职责 | 典型改动 | 推荐目标 |
|------|------|----------|----------|
| asLoader 逻辑注入层 | 运行时 AS2 class / boot include / `_root` 方法与 WebView bridge 注入 | 多数 `scripts/类定义/`、`scripts/逻辑/`、`scripts/逻辑系统分区/*_WebView.as`、`*PanelService.as` | `-Target publish`（别名已隐含 publish-only） |
| TestLoader 测试层 | 测试入口、mock、专项断言、trace 验证 | `scripts/TestLoader.as`、测试 class、测试 fixture | `-Target test` |
| 主文件运行壳 | 运行入口、主 FLA 时间轴、主文件库元件、主文件 linkage | `CRAZYFLASHER7MercenaryEmpire/LIBRARY/*`、主 XFL/FLA、主时间轴帧脚本、主文件 linkage 变更 | `-Target main` |
| 独立资源 XFL / 子 SWF | UI、关卡、素材库等由主文件加载或引用的独立 SWF | `flashswf/UI/*/LIBRARY/*.xml`、`flashswf/levels/*/LIBRARY/*.xml`、`flashswf/arts/*/LIBRARY/*.xml` | `-Target <xfl> -PublishOnly -VerifySwf <对应.swf>` |

`main` 是主运行壳 publish-only 验证，只证明 `CRAZYFLASHER7MercenaryEmpire.xfl` 及其直接库资源已发布；它不是所有 `flashswf/` 资产的兜底目标。普通 asLoader 注入逻辑跑 `main` 不会证明 `scripts/asLoader.swf` 已更新；独立 UI / 关卡 / 素材库 XFL 跑 `main` 也不会证明对应子 SWF 已更新。若同轮跨层改动，按实际层级分别跑对应目标。

### PowerShell

```powershell
chcp.com 65001 | Out-Null
powershell -ExecutionPolicy Bypass -File scripts/compile_test.ps1 -Target test
```

默认等待完成 marker 30 秒；慢 CPU / 低压设备可显式增大等待时间：

```powershell
powershell -ExecutionPolicy Bypass -File scripts/compile_test.ps1 -Target test -TimeoutSeconds 120
```

### 选择编译目标（`-Target`，免手动切活动文档）

`-Target` 接受业务别名、精确本地 FLA/XFL 文件或恰有一个直属 XFL 的工程目录。相对路径以仓库根为基准。例如 `-Target flashswf/arts/things0/ -PublishOnly -VerifySwf flashswf/arts/things0.swf`。预检输出实际文件，并在模块路由前检查类型、DOMDocument 根和路径边界。多个入口会列出候选。目标和输出名可含中文、空格、`[]`、`#` 和字面 `%`。直接传文件系统中的名字，脚本逐段编码一次，并与 CS6 实际打开的文档和发布设置核对。`a b.xfl` 和 `a%20b.xfl` 是两个不同的文件。

```powershell
# 测试构建（带 trace）：跑本机被 gitignore 的 TestLoader scratch 入口；仓库不保证固定 suite，专项施工须显式装入并记录 aggregate/template、suite 名与断言数
# 重型 TestLoader.xfl 在 .aso 失效后全量链接可能耗时 8-15 分钟，建议 >= 1200 秒（run-focused-testloader.ps1 自动提升至 1200 秒基线）
powershell -ExecutionPolicy Bypass -File scripts/compile_test.ps1 -Target test -TimeoutSeconds 1200

# 发布构建：编 asLoader（别名自动走 doc.publish()，并启用 -VerifySwf scripts/asLoader.swf；无需再写 -PublishOnly）
# 超时按实际发布的单个模块计算；首次建立本机基线会串行编译三次。
powershell -ExecutionPolicy Bypass -File scripts/compile_test.ps1 -Target publish -TimeoutSeconds 900

# 只看哪些模块需要编译，或在同一套隔离、验证和恢复流程里强制全编。
powershell -ExecutionPolicy Bypass -File scripts/compile_test.ps1 -Target publish -PlanOnly
powershell -ExecutionPolicy Bypass -File scripts/compile_test.ps1 -Target publish -ForceFull -TimeoutSeconds 900

# 主文件构建：只用于主 FLA / 资产 / linkage / 主时间轴相关改动
# publish-only（doc.publish() 不 testMovie），不会拉起整套游戏；产出仓库根 CRAZYFLASHER7MercenaryEmpire.swf
# 自动启用 -VerifySwf；成功判据 = Compiler Errors 0 个错误 + 主 SWF 已刷新
powershell -ExecutionPolicy Bypass -File scripts/compile_test.ps1 -Target main -TimeoutSeconds 300

# 任意 FLA/XFL（相对仓库根或绝对路径）
powershell -ExecutionPolicy Bypass -File scripts/compile_test.ps1 -Target scripts/asLoader/asLoader.xfl

# 独立资源 XFL / 子 SWF：先看同目录 PublishSettings.xml 的输出名，再给 -VerifySwf
powershell -ExecutionPolicy Bypass -File scripts/compile_test.ps1 -Target 'flashswf/UI/玩家信息界面/玩家信息界面.xfl' -PublishOnly -VerifySwf 'flashswf/UI/玩家信息界面.swf'
```

`test/testloader` 运行 TestLoader。逻辑发布用 `scripts/publish-asloader-modules.ps1` 或兼容别名 `publish/asloader`，三包仍按模块清单发布。主工程用 `main/mainfile/empire`，自动验证仓库根对应 SWF。独立资源用 `-PublishOnly -VerifySwf` 明确产物。

`run-focused-testloader.ps1` 对重型 `TestLoader.xfl` 目标默认使用 `1200` 秒编译超时，并对 `60..1199` 秒的调用自动提升至 `1200` 秒基线（通过 `CF7_TESTLOADER_MIN_TIMEOUT_SECONDS` 可覆写，设 `0` 关闭；显式轻量 `CompileTargetRelativePath` 或 `< 60` 秒短测试不受影响）。若同轮既需跑 focused `TestLoader` 又需发布三包 `asLoader`，**建议先跑 `TestLoader`、再跑 `publish-asloader-modules.ps1`**，避免 Overlay 隔离工作区编译刚令主仓 `.aso` 缓存失效后立即触发全量 `TestLoader.xfl` 重链接。长耗时编译（`TimeoutSeconds >= 60`）每 60 秒向控制台输出一次 VA / 峰值 VA / CPU 秒数 / `Responding` 心跳；若仍超时，`[TIMEOUT]` 与 `compile_state_uncertain.marker` 也会记录 `maxPeakVaMiB`、`responding` 与 `cpuSeconds` 以便区分慢链接与真挂死。

`run-focused-testloader.ps1` 对异步 XML/SWF 加载和后续帧检查，在子编译成功后最多额外等待 `AsyncBehaviorTimeoutSeconds` 秒，从原始 Flash 日志补读本轮 domain/runId 的后续记录。`AsyncBehaviorTimeoutSeconds` 默认 30 秒，和 `TimeoutSeconds` 均接受 1 至 3600 秒；专用 runner 可明确覆盖异步等待值，例如盾冲入口为 600 秒，异步行为窗口独立于编译 `TimeoutSeconds` 计时。延长等待不改变用例、帧数 watchdog 或结果判据。取第一个本轮 Start 或 Complete 起的完整后缀，随后仍严格要求单 Start、单 Complete、顺序正确、期望断言唯一、无失败哨兵和零 32K 重试；不接受其他 runId 或从多个重复块中挑一段通过。无 GUI 回归入口为 `powershell -File tools/test-focused-testloader-trace.ps1`（10 个正确/错误 run、顺序、重复和失败哨兵夹具）。超时未闭合仍保留原有不确定状态恢复门。

批量发布可显式指定 `-QuitFlashAfterPublish`。仅限已能核对归属的编辑器。父脚本等待本轮完成回执、编辑器实际退出和触发任务收束，再判定发布结果。done/error 并存会保留现场并返回失败。

此外，由于 32 位 `Flash.exe` 用户态 VA 硬上限为 `4,095.9 MiB`，而 `asLoader` 单次发布峰值已达约 `3.75~3.97 GiB` 且关文档不释放编译器内存池，`compile_test.ps1` 内置了**机器级互斥锁与编译前 VA 水位自动轮换保护**：
**三模块增量发布**使用已绑定的原生 CS6 触发任务，在仓库编译锁下按模块规划，并通过共享 `Resolve-Cf7Python`（位于 `scripts/flash-toolchain/host-binding.ps1`，依次探测 `CF7_PYTHON_EXE`、`PATH`、`%LOCALAPPDATA%\Programs\Python\Python*`、`%USERPROFILE%\.workbuddy\binaries\python\versions\*`、`ProgramFiles`、用户/系统注册表 `Path` 与 `py -3`，自动跳过 `WindowsApps` stub）解析 Python 解释器，在非登录 Agent 子 shell 中也可直接运行。默认布局为 Overlay Stubs。首轮建立本机原生全量基线。Overlay 从固定隔离目录 `tmp/asloader-p1/overlay-live` 读取本模块实现和外部类型声明；显式镜像使用 `tmp/asloader-p1/live`。每项 BUILD 均核验本轮 Compiler 0/0、Output 中的结束与零 32K 重试、SWF 刷新及类归属。SKIP 核验有效输入键、已安装 SWF 的原始 SHA 和原编译日志。三个模块保持既有装载次序和 SaveManager 的原 RSL 存档域。传统文件关联触发配置仍走旧全编入口；管理中的产物集要求已绑定的原生任务。

每轮报告在控制台所列的 `tmp/asloader-p1/runs/<run>/result.json`。其中记录实际发布次数、逐阶段墙钟、单件来源和编译回执。改变验证策略可以仅重验完整集合。三个文件全部通过归属和初始化顺序检查后才进入工作树安装。启动、工作树打包和发布共用集合读写保护；对照实验写到独立候选目录。

复评默认布局时，各开发机运行 `python -B tools/summarize_asloader_runs.py` 即可汇总本机已经落盘的日常发布回执。编译准入前的拒绝可在当次控制台查看。用 `--output <新文件.json>` 导出统计，供协作者自行分享。比较同一台机器、相同模块组合下的耗时、慢样本和失败数；首次全编、切换布局与强制全编单列。遇到疑似布局回归，可在同一源码上用 `-ModuleLayout Mirror` 复核。缺少同机对照时，日常样本适合观察趋势。

需要回退或做同源码对照时，在标准命令上加 `-ModuleLayout Mirror`。此选项只作用于本次发布；去掉它即恢复项目默认的 Overlay。切换布局会重新编译三件，随后同布局可正常复用。`-ForceFull` 单独控制本次是否强制全编。受版本管理的 XFL 始终由原生成器维护，Overlay 的声明路径只写入隔离副本。

要在独立目录验证当前默认值，可执行 `powershell -File scripts/compile_test.ps1 -Target publish -ExperimentOutput layout-preview`，候选在 `tmp/asloader-p1/outputs/layout-preview/scripts/`。独立 A/B 仍支持父发布器的 `-ExperimentLayout`。

发现 `pending.json` 时先按现有 CS6 所有权、scratch 和未知结果合同核对现场。编译写入已静止后，在同一工程根执行 `python -B tools/asloader_artifact_set.py recover --root .`，再重新走标准发布入口。恢复程序逐件验旧、新 SHA；遇到第三方字节会保留现场。正常流程以 `-ForceFull` 关闭本次复用。详见[启动导览](../docs/asLoader-README.md)。

- **双层互斥锁与有界排队**：除仓库级 `Local\CF7_FlashCompile_<RepoHash>` 外，同时获取机器级 `Local\CF7_FlashCompile_MachineGlobal` 与计划任务切换锁 `Global\CF7_FlashCompile_ScheduledTasks`，防止多工作树并发抢占唯一 `Flash.exe`、全局 Commands 目录与 `.aso` 缓存。默认支持有界排队 `-LockWaitSeconds 300`（支持环境变量 `CF7_FLASH_LOCK_WAIT_SECONDS`，`0` 表示立报忙不排队）；排队期间打印当前持锁 PID、操作与工作树（诊断文件位于 `%LOCALAPPDATA%\Adobe\Flash CS6\<语言>\Configuration\Commands\cf7-hosts\active-lock.json`）。`run-focused-testloader.ps1` 与 `publish-asloader-modules.ps1` 在整事务内持有仓库锁与机器级锁，并向子 `compile_test.ps1` 传播精确匹配的 `CF7_FLASH_MACHINE_LEASE`。
- **空闲自动跨工作树重绑**：持锁后若 `flash_project_path.cfg` 指向本机另一空闲工作树，工具链自动校验旧工作树无未决 `compile_state_uncertain.marker` / `testloader_scratch_inflight.marker` / `testhost_ownership.marker`（旧目录已删除则按空闲恢复），随后自动同步配置到当前工作树，不再要求手工修改 cfg 或重跑 setup；若旧工作树存在未决恢复标记，则按 `PREVIOUS_WORKTREE_UNRESOLVED` fail-closed 拒切。
- **编译前 VA 检查与干净自动化宿主轮换**：继续执行重型模块（`> 700 MiB`）与普通目标（`> 2400 MiB`）的 VA 阈值。只要 `Flash.exe` 由本工具冷启动（`cold.owner`）或持独占租约、未被 taint、无 `shared-player` 标记且当前全部已打开文档均为自动化打开且未修改（`canRevert() === false`），即为干净自动化宿主，可跨常规测试、大包发布和 `-OwnedReadOnlyHost` 自动经 `quit_owned_test_host` 安全轮换退出，无需人工手关。遇到人工打开的 CS6、非自动化文档、未保存脏文档或无法核实的状态时，立即按 `DOCUMENT_CONFLICT` / `shared-player` fail-closed，交由编辑器使用者保存并关闭自己的文档。

冷启动先向 CS6 发出只读探测（`Confirm-Cf7EditorReady`，默认 `120s` 窗口、每 `8s` 一次、最多 `12` 次连续探测）。编辑器返回本次随机标识和文档数后才派发编译；冷启动带 `-RequireEmpty`（第 4 行 `cold`）且空编辑器干净就绪时，探针阶段即写入 `cold.owner`、挂接宿主文档守卫并返回 `cold_claimed=true`，确保即便紧随其后的首轮编译中途超时或异常，该冷启动宿主仍可被后续调用识别为干净自动化宿主并安全轮换。宿主台账默认位于机器级 `%LOCALAPPDATA%\Adobe\Flash CS6\<语言>\Configuration\Commands\cf7-hosts\<PID>-<进程创建时间>-<Windows 会话号>/`（旧离线夹具兼容回退到 `<项目>\tmp\flash-toolchain\hosts\<epoch>/`），使同一台机器的跨工作树调用能识别已冷启的干净自动化宿主。每次派发核对可执行文件和进程身份；CS6 跨命令按文档 ID、URI 及实际修改状态核对归属，并校验重开请求的 `opening` 三元组（含目标工作树 URI），不再受旧固定 9 个 XFL 路径白名单限制。同路径的已打开文档通过这些检查才可请求重开；关闭保留 CS6 保存提示；重开最多两阶段，两阶段使用同一宿主、精确 URI、模式和请求标识。

> ⚠️ **编译单元归属铁律（踩过坑）**：`scripts/类定义/` 下的 **类**（如 `*PanelService`）与 `scripts/逻辑系统分区/*_WebView.as`、`scripts/展现/UI交互/*.as` 这些 **boot `#include` 脚本** 都编进 **asLoader**——asLoader 编译 class + 把方法注入 `_root`（`_root.gameCommands.*` 等）全局提供给主文件和其他 SWF 使用。**改这些必须 `-Target publish`（asLoader），`-Target main` 不会生效！** `-Target main` 只编主文件 FLA 自身的元件 / 时间轴帧脚本（如 `Symbol 1770`、主文件库元件增删）。判断方法：被改的东西在 `asLoaderManifest`(`grep 文件名 scripts/asLoaderManifest/`) 里 → 用 `publish`；路径属于 `CRAZYFLASHER7MercenaryEmpire/` → 用 `main`；路径属于 `flashswf/UI/*`、`flashswf/levels/*`、`flashswf/arts/*` 这类独立 XFL → 找同目录 `.xfl` 和 `PublishSettings.xml` 输出 SWF，用显式 `-Target <xfl> -PublishOnly -VerifySwf <swf>`；两边都动了 → 分别编。验证可 `ffdec -export script` 后 grep 改动标志串确认进了哪个 SWF。

独立资源 XFL 的输出位置通常不在该 XFL 子目录的 `bin/` 下；`bin/` 多为 XFL cache。以 `flashswf/UI/玩家信息界面` 为例，源入口是 `flashswf/UI/玩家信息界面/玩家信息界面.xfl`，发布产物由 `PublishSettings.xml` 指向 `flashswf/UI/玩家信息界面.swf`。改 `LIBRARY/*.xml` 后，主文件 `-Target main` 刷新不代表这个 SWF 已刷新。

**先确认是否需要发布，再定位编译单元**：上述归属规则适用于实际需要交付的运行时改动。已迁 Web 的历史 UI、未进入时间轴/export 闭包的库副本，可以保留源码修正而不刷新旧 SWF；shared import 的本地脚本副本也不会编进 importer。不得把一次静态全库扫描直接展开为全量 CS6 弹窗队列。生产入口与 RSL 实例的核对方式、R1 从 11 项试编收窄到 5 项交付的实例见 [迁移护栏](../agentsDoc/as2-web-panel-migration.md)与 [R1 收尾记录](../docs/R1存盘API迁移收尾-2026-09-05.md)。Flash 在 fresh Compiler/SWF 检查完成后按 `-QuitFlashAfterPublish` 退出属正常终态，不需要重新打开补编。

**test 与 publish-only 的差别**：`test/testloader` 走 `doc.testMovie()`；`publish/asloader` 与 `main/mainfile/empire` 别名都隐式走 `doc.publish()`，任意显式路径则只有加 `-PublishOnly` 才切到该模式。此前 `publish/asloader` 别名只自动设置 `VerifySwf`、却误走 testMovie，现已修复为在解析别名时同时写入 publish mode。publish 只编译产出 SWF + 填充 Compiler Errors，不启动测试播放器；主文件 testMovie 会启动整套游戏并可能因 launcher socket / 反盗版层留下僵尸窗口。模式由 `compile_test.ps1` 写 `scripts/compile_mode.cfg`（`publish`/缺省 `test`），`compile_action.jsfl` 读取后选 `publish()` vs `testMovie()`，一次性指令读到即删。publish-only 不产新鲜行为 trace，`flashlog.txt 未刷新` 属正常；判据是本轮 `compiler_errors.txt` 与 `-VerifySwf` 刷新门。预编译 BOM 门已扩展覆盖主文件 classpath 高频迁移类子树 `arki\task`/`arki\merc`/`arki\stageSelect`。

### Bash

测试模式在**干净自动化宿主**（含本工具冷启动且无人工/未保存文档的常规共享宿主）上，会在新 `testMovie()` 前校验全部打开文档并调用 [`fl.closeAllPlayerDocuments()`](https://help.adobe.com/archive/en_US/flash/cs4/flash_cs4_extending.pdf) 关闭旧测试播放器、登记 `owned-player`（不再把自动化冷启宿主误标为 `shared-player`），避免旧播放器继续向共享 trace 写入重复记录；若宿主为人工打开、已被 taint 或存在非自动化/未保存文档，则登记 `shared-player` 且跳过自动清播放器，保持 fail-closed。编辑文档保持原有二阶段重开规则。普通 publish-only 不执行测试播放器清理；显式 `-QuitFlashAfterPublish` 对任意干净自动化宿主会在退出前收束 `owned-player` 并正常退出，而绝不丢弃人工或未保存文档。终端 marker 与该调用不证明 CS6 进程已退出，父脚本另核实际进程退出。无 GUI 顺序与所有权验证为 `node tools/test-flash-compile-jsfl.js` 与 `powershell -File tools/test-flash-host-binding.ps1`，真实行为仍须唯一闭合 runId，不以去重日志代替通过。

```bash
bash scripts/compile_test.sh -Target test
```

`compile_test.sh` 会把参数原样透传给 PowerShell 脚本：

```bash
bash scripts/compile_test.sh -Target test -TimeoutSeconds 120
```

`TimeoutSeconds` 允许 `1..3600`，只调整等待 marker 的轮询上限，不改变编译内容或成功判据。

派发前写入带唯一 token 的 `scripts/compile_state_uncertain.marker`。超时、迟到冲突及畸形重开会保留原标记和诊断。先读取该标记，核对原请求、目标、任务、宿主与迟到产物。若还有 scratch、控制、字体或三包事务，按各原始记录逐项核实。保留原始失败，确认所有写入者已收束后再安排下一轮。

首次冷启动由既有 `FlashCS6Task` 承接编辑器生命周期，再由 `CompileTriggerTask` 向它递交 JSFL。后者安装时有30秒执行上限，直接用它启动编辑器会提前终止较大的编译，即使外层等待设为180秒也无效。入口只接受同一个 CS6 程序、无参数、Highest、不限时的已登记启动任务；任务不符或15秒内没有进程则在编译触发前失败，不修改计划任务权限或时限。外层超时与不确定状态恢复规则照旧。

重开回执依次记录精确目标 URI、模式和本轮 token。父脚本确认三项均匹配后只派发一次第二阶段。重复或畸形回执按未知状态保留原字节。

仓库内唯一受支持的人工编译入口是 `compile_test.ps1` / `compile_test.sh`；`cf7_compile_loader.jsfl` 与 `compile_action.jsfl` 只是该事务内部组件，不应单独打开或执行。旧诊断入口 `test_publish.jsfl`、`test_trace.jsfl` 以及绕过事务的 `train_cycle.sh` 已删除；Gobang 长耗时回归改走持同一仓库 mutex 的 `gobang_trainer_cycle.ps1`。

<a id="read-only-player-recovery"></a>
### 只读测试的自动停止与独占宿主

`-StopTestPlayers`、`-ClearOwnedTestOutput`、`-QuitOwnedTestHost` 会重新检查绑定、机器级宿主台账、宿主身份、全部已打开文档归属与干净状态及回执。凡属干净自动化宿主（含早前冷启动、跨工作树打开且全为干净自动化文档的编辑器），均可安全停止测试播放器或退出宿主，不再受旧 9 个 XFL 路径白名单限制；人工打开或含未保存文档的编辑器继续保持原状并 fail-closed。

`-AutoStopReadOnlyPlayer` 仅用于已审阅的域。runner 为该轮建立独占测试宿主，关闭前重新核验资源。断言失败即使资源已成功回收也保留失败结果。

`-OwnedReadOnlyHost` 在进入独占冷启动前，若检测到 1 个既有 `Flash.exe`，会先尝试经 `quit_owned_test_host` 安全轮换干净自动化宿主并等待退出；仅当遇到人工打开、未保存/非自动化文档、多进程或超时未退时 fail-closed 并保留未决记录。清理通过编辑器内的有界控制操作，核对原 PID、创建时刻、文档及实际退出。

`-QuitOwnedTestHost` 核对该进程机器级台账、所有已打开文档归属（`document-<id>.uri`）及零未保存修改；仅路径同名无法证明所有权。

`run-skill-migration-tests.ps1` 和 `run-skill-hud-input-tests.ps1` 可加 `-OwnedReadOnlyHost`。这两套测试使用内存夹具，独占模式会在验证本轮播放器和编辑器归属后正常退出，供下一个工作树或任务接手。共享编辑器中的常规调用沿用默认模式，并可被后续发布或 `-OwnedReadOnlyHost` 自动接力轮换。

协议回归使用 `tools/test-flash-compile-target.ps1`、`tools/test-flash-compile-dispatch.ps1`、`tools/test-flash-host-binding.ps1`、`tools/test-flash-asset-authoring.ps1`、`tools/test-flash-compile-jsfl.js` 以及既有的播放器控制和 trace 夹具。实机验收另行记录。

`run-student-repair-asset-tests.ps1` 默认使用独占宿主，验证全部70例时间轴及必要的位图断言。完整图像导出按需传 `-ExportBitmaps`，其成本与日常行为门分开；用例范围、无损行输出和入口见 [专项 README](test-runners/student-repair/README.md)。完整图像模式使用持同一mutex的 `clear_owned_test_output` 控制定期清空本轮已绑定、无taint的 Output Panel；仅清屏幕缓冲，原始 Flash Player 日志、Compiler 和既有输出文件保持。CLI `-ClearOwnedTestOutput` 还要求本轮 active scratch lease；独立nonce回执必须包含 `owned=true/output_cleared=true`，不关闭播放器、不改变宿主ownership nonce。迟到回执不放行，下次编译仍防御未消费控制cfg。focused 的 `TimeoutSeconds` 约束编译，`AsyncBehaviorTimeoutSeconds` 独立约束异步行为，不以编译预算截短行为等待。

## 4. 当前链路

```text
调用方选择目标 → LiteralPath / XFL 目录预检 → 模块路由或精确 FLA/XFL
→ 仓库与共享宿主互斥，复核任务、绑定和控制文件
→ 提交精确 URI、模式和请求 token → 已绑定 loader → JSFL 打开并校验实际文档
→ publish / testMovie → 本轮 Compiler、Output、SWF 或 suite 行为证据
→ 核对绑定回执、冲突和适用的宿主退出条件
```

## 5. 关键产物与判据

| 文件 | 用途 | 判读方式 |
|------|------|----------|
| `scripts/flashlog.txt` | Flash trace 副本 | 优先看是否为本次运行新鲜生成 |
| `scripts/compile_output.txt` | Output Panel 副本 | 辅助看 JSFL / 输出面板文本；若触发纯 32K 重试，首轮完整诊断保存在这里 |
| `scripts/compiler_errors.txt` | 最终 Compiler Errors 面板副本 | JSFL 会在每个目标编译前清独立面板并删除旧导出；PowerShell 要求文件存在、身份/mtime 属于本轮且内容严格 `0/0`；若发生纯 32K 重试，本文件属于第二轮 |
| `scripts/compile_reopen.marker` | JSFL 向父脚本请求二阶段重开 | 核对 target、mode、token，每轮最多一次 |
| `scripts/publish_done.marker` | 编译步骤回执 | 核对两行 `ok` 和本轮 token，再验证 Compiler、SWF 及适用的退出或行为证据 |

2026-07-21 17:12:59 +08 的最终资源箱回归使用 `-Target publish`（未额外传 `-PublishOnly`）实际走 `doc.publish()`：生成 `scripts/asLoader.swf` **1,041,903 bytes**，SHA-256 `AD799970A8A2AFD0F9A402C704934F08985A3144FA608A7564E17BC4899C815E`，Git blob `3dd59f73f9fc71128da99c2eb03796290df1e010`；本轮 Compiler Errors 为 **0/0**。该 publish-only 证据只证明目标 SWF 刷新与编译器零错误，AS2 行为结论由随后独立 fresh TestLoader 的 **166/166** trace 支撑。

### 正确表述

- `已完成 Flash CS6 自动化 smoke 验证`
- `已触发 Flash CS6 编译并拿到新鲜 trace`

接近 AS2 单分支 32K 上限的旧类在切换 XFL 后可能出现首次 ASO 编译失败、同目标再次编译通过。JSFL 只接受保守的一行一诊断格式：唯一最终汇总可解析、errors>0、warnings=0，且汇总前恰有同数量的非空诊断行、每行自身含 `32K`。只要混有语法/链接错误、多行上下文、汇总后文本或无法解析，就不重试。重试前的完整诊断会 trace 到 `compile_output.txt`，第二轮诊断才写入最终 `compiler_errors.txt`；第二轮仍失败则照常失败。focused runner 只接受唯一闭合 runId block，且健康基线必须 `32K retry=0`；自动恢复只能作为诊断证据，不能冒充健康通过。

首轮 32K 诊断在进入重试前即保存到 `compile_output.txt`，无需等第二轮完成。第二轮 `publish/testMovie` 可能清空 Output 面板；最终副本会在缺失时补回标明首轮来源的诊断段，避免把实际重试漏计为零次。长耗时或原生崩溃时先读该文件定位首轮错误，不把 CPU 活跃视为构建进展，也不因已有 suite Complete 就忽略编译器诊断或重复 runId。

### 不正确表述

- 只看到 `publish_done.marker` 就说 `已编译通过`
- 缺少该目标要求的新鲜证据组合还说 `编译成功`（例如 publish-only 缺本轮 Compiler Errors `0/0` 或目标 SWF 刷新；testMovie 缺其要求的 trace / Output 证据）

asLoader发布还会核对实际类继承注册顺序（`tools/check-as2-inheritance-order.js`）：父类DoInitAction必须先于派生类。缺失或倒序不会因Compiler 0/0而放行；此门针对完整加载器的类初始化，不由较小TestLoader通过代替。

## 6. 当前边界

- AS2 帧脚本中的类型错误、未声明变量不会稳定体现在编译期错误里
- 只有语法错误和 class 文件中的静态类型错误更容易被自动捕获
- 长耗时套件可能超过默认 30 秒轮询上限；先确认 Flash / TestLoader / 计划任务状态，再按需用 `-TimeoutSeconds` 调大
- **被 FLA 帧脚本 `#include` 的 `.as` 文件失去 BOM 时，CS6 编译器静默跳过其内容**，生成 SWF 的对应帧 DoAction 为 0 字节，但 `compiler_errors.txt` 仍报 `0 个错误`、`publish_done.marker` 正常落盘、`compile_test.sh` 报 `[OK] 编译完成` —— smoke 链路无法捕获此类静默失败
- 遇到“marker 成功但没有 trace”，优先怀疑：
  - 旧环境残留
  - TestLoader 未正确打开
  - Flash IDE 编译器错误
  - `TestLoader.as` 或其它被 `#include` 的帧脚本 `.as` 丢失 BOM（见 §8 同名条目）

## 7. 截图与界面检查

需要查看 Flash CS6 当前状态时，可使用：

```powershell
chcp.com 65001 | Out-Null
powershell -ExecutionPolicy Bypass -File scripts/capture_screenshot.ps1
```

适用场景：

- UI 排版检查
- Output / Compiler Errors 面板复核
- 运行时画面与窗口状态确认

## 8. 故障排查

### 等待上限内无 marker

- Flash CS6 未运行
- TestLoader 未打开
- `CompileTriggerTask` 不存在或失效
- Loader / `flash_project_path.cfg` 未部署
- 慢 CPU / 低压设备尚未完成；排除前述环境问题后，用 `-TimeoutSeconds` 调大重试

### `CompileTriggerTask` 返回 Access Denied

- Windows 沙箱可能允许读写仓库，却拒绝读取 Task Scheduler；这不等于计划任务不存在，也不代表 CS6 编译链损坏
- `compile_test.ps1` 会把该情况明确报告为“无权读取”，应先批准同一条编译命令在沙箱外运行
- 只有沙箱外运行仍明确报告任务缺失时，才以管理员身份重跑 `scripts/setup_compile_env.bat`

### marker 已生成但 `flashlog.txt` 为空

- 先看 Flash IDE 的 **输出 / 编译器错误** 面板
- 再看 `scripts/compiler_errors.txt`
- 再核对 `scripts/compile_output.txt` 和真实 `flashlog.txt` 时间戳
- 若 `compiler_errors.txt` 报 `0 个错误`、SWF 体积异常小（kB 级而非数十 kB）、debug player 直跑也无 trace —— 大概率是被 `#include` 的帧脚本 `.as` **丢了 BOM**，编译器静默跳过 include 内容，生成空帧脚本。验证手段：

  ```bash
  "/c/Program Files (x86)/FFDec/ffdec.bat" -export script ./tmp_swf_dump scripts/TestLoader.swf
  ls -la tmp_swf_dump/scripts/frame_1/DoAction.as   # 0 字节 = 帧脚本未被编译进去
  head -c 3 scripts/TestLoader.as | od -An -tx1     # 应为 ef bb bf；若不是则补 BOM
  ```

  修复后用 IDE 的"另存为 UTF-8 with BOM"重写一次，或用 `printf '\xef\xbb\xbf'` 前置后再编译

### 重启后仍停在导出 SWF，或完整类编译发生原生异常

专项 `testMovie` 结束不等于测试播放器已退出。涉及 `SaveManager/ServerManager` 的夹具可能在断言终态后继续发现端口、连接正在试玩的 Host；这类夹具须与真实试玩隔离。已确认本轮终态并还原 scratch 后，可用 `compile_test.ps1 -StopTestPlayers` 取得两阶段回执；大包发布需要干净宿主时，工具链会按 VA 阈值自动经 `quit_owned_test_host` 轮换干净自动化宿主，也可手动运行 `-QuitOwnedTestHost` 核对全部打开文档均为干净自动化文档并确认实际退出。新宿主应先取得一次无播放器的 JSFL 回执，再发布；进程存在本身不证明编辑器已就绪。人工或含未保存文档的宿主继续保持关闭闸，不能结束整个进程。

先保留本轮输入、Output、Compiler、未完成SWF及未知marker，区分仍在消耗CPU的编译与长期无进展的导出。检查本机 `%LOCALAPPDATA%\Adobe\Flash CS6\<语言>\Configuration\Classes\aso` 是否存在与故障时间对应的0字节类缓存；重启不会重建这些磁盘缓存。空缓存是排查线索，不能仅凭它认定故障原因。

确认本轮独占测试宿主已退出、计划任务空闲、scratch原件按SHA-256恢复且迟到产物稳定后，按既有未知状态恢复规则收束失败；再记录空缓存的完整路径、时间、大小与摘要，将该文件移入本轮证据目录保全。只隔离已核对的异常缓存，不清空全局缓存或修改源码绕过。重新运行同一源输入，要求缓存重新生成、新鲜Compiler `0/0`和完整suite行为；失败原件继续保留。仅有导出进度变化不能称验证通过。

若编译期间 `Flash.exe` 直接异常退出或卡死在 `"FlashPro Fatal Exception"` 弹窗，结合终端输出的观测峰值 VA 按以下三类分流处置（详细反汇编与 21 份转储证据见 [`docs/flash-cs6-va-exhaustion-and-host-profile-2026-11-14.md`](../docs/flash-cs6-va-exhaustion-and-host-profile-2026-11-14.md)）：

1. **低水位崩溃（观测峰值 VA `< 2.0 GiB`）**：通常不是内存耗尽，而是 AS2 编译器前端在特定包通配 `import pkg.*` 或跨类符号消解时触发确定性空指针（如 `+0x1062FB0`）。此时重启宿主或电脑无效，应检查本轮新增/改动的 `.as` 与 `import` 写法。
2. **高水位崩溃（观测峰值 VA `> 3.1 GiB`）或 32K 重试期退出**：32 位 `Flash.exe` 连续虚拟地址段耗尽（倍增内存池调用 `std::nothrow` 返回 `0` 后解引用）。核对本机 `AppCompatFlags\Layers` 未开启 `WIN7RTM`、确保在干净冷宿主上单跑 `asLoader`（`-TimeoutSeconds 900`），并检查 `compile_output.txt` 是否因单类字节码贴近 `32 KB`（`DoInitAction` 的 `SI16` 分支上限）触发了同进程二次编译重试；贴墙类应拆小以消除重试。
3. **模态异常或连续地址段挤压。** 保留转储、进程身份和本轮故障回执。独占编辑器优先走已登记的有界退出。遇到弹窗、脏文档或归属不清时，把现场交给正在使用该编辑器的人。

### 仍然弹 UAC

- **`CompileTriggerTask` / `FlashCS6Task` 必须 `RunLevel=Highest`**（`setup_compile_env.ps1::Register-CompileTask` 的默认值），并且编译任务直接执行已配置的 `Flash.exe`，参数为带引号的 CF7 Loader 绝对路径。旧版 `cmd /c start` 仍会经过 `.jsfl` 文件关联；与 Animate 共存时可能弹出打开方式选择器，并在选择程序后再次请求 UAC，不能仅凭 Highest 判定整条链路免弹窗。
- 绿色便携版 Flash CS6 在部分机器上需要在 HKCU/HKLM `SOFTWARE\Microsoft\Windows NT\CurrentVersion\AppCompatFlags\Layers` 下保留 `Flash.exe = ~ RUNASADMIN` 才能启动（去掉直接运行失败），但**不要附加 `WIN7RTM`**；标准完整安装版则无需该兼容项。
- 以管理员身份重新运行 `scripts/setup_compile_env.bat -SkipCleanup`，一次性更新两个已有任务并保留编译诊断；这次安装需要人类确认 UAC。日常触发使用计划任务，避免直接从未提升终端启动 Flash.exe。
- 核对任务 Execute / Arguments / RunLevel 后实际触发 JSFL，再用新鲜 Compiler Errors 和 SWF 刷新验证。兼容读取旧任务不代表已修复；无需修改系统默认应用或关闭 UAC。

### 打开文档时弹出缺失字体

字体弹窗属于文档依赖，显式调用 CS6 不会自动消除它。先定位 XFL 的 `DOMTextAttrs.face` 和实际文本：真实素材应补齐原字体或核对替代效果；共享库的编辑器占位标签可使用本机已有字体。本轮 `things-new.fla` 中 `敌人-诺艾尔` 的两个中文导入标签从缺失的 Broadway 改用 MicrosoftYaHei，保留原 `linkageImportForRS` / `linkageURL`，不改实际敌人 SWF。新 Codex 武器库采用原生矢量形状，不引入字体。未知弹窗仍须观察后处理，不能用超时重试或统一回车掩盖。

2026-09-11 主文件整合中，两个导入占位标签（同盟通路/卸货站）的 6 处 `FranklinGothic-Demi` 改为本机已有 `MicrosoftYaHei`；金币/K 点两个导入占位的未声明 `Bebas Neue*` 改为已安装同字体的 PostScript 名 `BebasNeue-Regular`。四个元件保留原 Import linkage、URL、文本、矩阵及版式属性，不改其实际来源 SWF。主文件经标准发布入口 13 秒完成，Compiler 0/0；这证明本轮打开和发布正常，不将上次超时唯一归因为字体。设备字体 `_sans` 与其他已安装字体不属于缺失字体，不能仅凭扫描不到字体文件便替换。

### 游戏仍运行时读取测试日志

游戏与CS6测试播放器可能同时持有 `flashlog.txt` 的写句柄。编译入口以 `FileShare.ReadWrite` 读取打开时的固定长度字节快照，focused runner的异步收尾也允许共享读取；不要求测试员为取日志退出游戏。仍保留原始前缀比较、本轮nonce、唯一有序Start/Complete、Compiler 0/0与零32K重试门，不能把其他运行实例的输出当本轮证据。

2026-09-08 血剑回归曾在 `target closed; request second-phase reopen` 后超时；触发任务已回到Ready，目标cfg仍未消费，旧TestLoader.swf未刷新，CS6已无打开文档。确认这些事实、TestLoader.as逐字节恢复及本轮token后，先归档再清除本轮marker/cfg；从关闭目标状态重新运行得到56/56与Compiler 0/0。超时样本保留，不计为通过；本次未改动二阶段重开协议，也未进一步认定未消费请求的内部原因。

## 9. 相关文档

- 启动与运行自动化：[`automation/README.md`](../automation/README.md)
- 测试矩阵：[`agentsDoc/testing-guide.md`](../agentsDoc/testing-guide.md)
- 按需验证细节：[`agentsDoc/testing-details.md`](../agentsDoc/testing-details.md#flash-core)
- 32 位 VA 耗尽取证与单机宿主对照档案：[`docs/flash-cs6-va-exhaustion-and-host-profile-2026-11-14.md`](../docs/flash-cs6-va-exhaustion-and-host-profile-2026-11-14.md)
- 顶层硬约束：[`AGENTS.md`](../AGENTS.md)
