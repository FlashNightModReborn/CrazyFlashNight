# #485 · CET 兼容候选与启动交接

本文件记录 `CFN-485-CET-COMPAT-PRO-R0R6` 的云端施工与阶段证据。下文两项 Host 失败属于中间构建，最终云端回执及本机复测均剩一项商店计数失败。后续交接修正、播放器退出修复、原始失败和真实存档重载结果见[本机验收](LOCAL_ACCEPTANCE.md)。
生产入口合同在 [Launcher README](../../launcher/README.md#入口与进程)，现场交接见 [NATIVE_HANDOFF](NATIVE_HANDOFF.md)。
本卡保持 Open / P1；PR 为 Draft，不合并、不发布、不重打每日包、不晋升 Runtime。

## 1. 基线与既有候选

- 冻结 main：`7793323c5206788e686936805f8a0ea9fceacf7b`；tree：`afcaf1e41896f78dcfea4d7cf987291eec497abc`。
- 已收到维护者实际 11 文件 patch，SHA-256：`c22f6ea18a456c762af6c4b0c1ea297acf59c31b9610d6134bd68409fa99bccb`。
- 原样接收提交：`e6271136d135e7b3f235cebcb086cb349bc1f724`；tree：`763658dccf2c4f30784e7d869f164ff4c63c415e`。在冻结基线上干净应用，无三方冲突。
- 候选分支：`codex/cfn-485-cet-compat-r0r6`；[Draft PR #486](https://github.com/FlashNightModReborn/CrazyFlashNight/pull/486)。
- 历史候选基于 `1472f6a75b7892529372a6c586603a6ad341a425`；44 文件、buildIdentity `13C94B2257AE927A15C8AF188DE9137C13C4455F198663FB36085CB0269EDC3A` 仅作历史回执，不代替本轮候选身份。

保留的 11 文件施工包括 SDK 双 apphost、同 DLL 绑定、bootstrap 选路、候选 producer 必须项、packer 选择、安装器进程互斥及相关测试。后续仅补强独立审阅发现的安全边界、诊断断层与自动化门禁，没有另写第二套 Launcher。

## 2. 四份 DMP 的 CET/APC 致命分支已经闭合

四份转储均可确认为 CoreCLR CET / 特殊用户态 APC 初始化 fatal 分支；第五次 Runtime 1023 仅有同版本、同 RVA 的事件，不能声称也完成了 unwind。

| 对象 | 精确匹配结果 |
| --- | --- |
| CoreCLR | 10.0.1126.37416 / .NET 10.0.11；PE 时间戳 `0x6A6384C6`，映像大小 `0x47B000` |
| PDB | GUID `612E93F2-DDF7-4A9A-95F6-5B33C084AE8A`，Age 1 |
| PDB SHA-256 | `873b61fc0ffda5dc7dcccf15e5e25e44e8de2a38fbf3760ffec2c125c923ed4e` |
| 官方 DLL SHA-256 | `c98c3078a4f2495dd7d3ced967c7a6981545194ed163454703580b740f435521` |
| 事件报告 RVA | `0x118EA5` = `EEStartupHelper+0xA55`，不是任意 fatal helper |

官方 [PDB](https://msdl.microsoft.com/download/symbols/coreclr.pdb/612E93F2DDF74A9A95F65B33C084AE8A1/coreclr.pdb)、[运行时分发包](https://builds.dotnet.microsoft.com/dotnet/Runtime/10.0.11/dotnet-runtime-10.0.11-win-x64.zip) 与 [release metadata](https://dotnetcli.blob.core.windows.net/dotnet/release-metadata/10.0/releases.json) 交叉核验。分发包 SHA-512 正确；DLL RSDS 与四份转储一致；PDB 的 C13 源码校验与 v10.0.11 的 ceemain.cpp、threads.cpp、eepolicy.cpp 经 CRLF 归一后精确相等。

匹配反汇编先执行特殊 APC 初始化，再以 `RDSSPQ` 检查实际影子栈状态；影子栈非零且 APC 函数指针为空时进入专用致命分支。该分支调用 GetCurrentIP 得到报告 RVA `0x118EA5`，设置 CET 专用文案、错误码 `0x80131506`，然后调用 HandleFatalError。对应 [CoreCLR 条件](https://github.com/dotnet/runtime/blob/v10.0.11/src/coreclr/vm/threads.cpp#L7639-L7651) 为 `AreShadowStacksEnabled() && !UseSpecialUserModeApc()`。

四份 DMP 虽然没有标准 ExceptionStream，仍有 ThreadList 上下文、MemoryList 中的实际栈，以及互相指向的 EXCEPTION_RECORD / CONTEXT / EXCEPTION_POINTERS。保存参数与该专用分支吻合，现场 `s_pfnQueueUserAPC2Proc` 均为 null。使用匹配 DLL 的 `.pdata/.xdata` 从已校验 CONTEXT 做 AMD64 unwind，4/4 得到：

```text
EEPolicy::HandleFatalError+0x85       RVA 0x2C72B9
EEStartupHelper+0xA77                RVA 0x118EC7（CET fatal call 返回点）
EEStartup+0x2D                       RVA 0x13C7E1
EnsureEEStarted+0x94                 RVA 0x13C708
CorHost2::Start+0x71                 RVA 0x13C641
coreclr_initialize+0x19A             RVA 0x15AF2A
hostpolicy+0x3891                    停止，不猜测其他模块 unwind
```

这不是从栈内零散代码指针拼出的链。原件、完整路径、完整寄存器与原始内存未公开；脱敏符号身份、相对帧、校验摘要及只读离线复现脚本另交维护者。
尚未证明 APC 失败的具体子原因、使原进程启用影子栈的策略来源，以及失败与后来成功之间改了哪些设置。也不将已闭合的这次故障扩展为所有后续 native 依赖都兼容。

## 3. 路线裁决与维护成本

异构探索按证据裁剪：保留 Gemini 提出的实际子进程策略读回、未知 API/强制策略反例和完整闭包关注点；否决其单宿主 ALWAYS_OFF 路线中的强制策略假定。ChatGPT 的 CET/APC 分离与现场阶段对齐路线由精确符号证据补强。本地双宿主源码优先复用；玩家事件与转储是本次根因结论的原始依据。

| 方案 | 裁决与原因 |
| --- | --- |
| SDK 双 apphost + 原 ShellExecute | 保留。已有候选可复用；两文件共享 Core.dll，SDK 生成只差 CET opt-in 位；保留参数、cwd、Steam 入口语义。代价是一份很小的 apphost 和准确的进程名消费者。 |
| 单宿主 CreateProcessW + ALWAYS_OFF | 不采用。增加命令行、环境、句柄与 ShellExecute 语义维护；[微软文档](https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-updateprocthreadattribute) 明确创建属性会覆盖应用和系统缓解策略，不能把“天然遵循强制策略”当前提。 |
| 全局 CetCompat=false | 不采用。会使正常设备失去默认 opt-in，违反正常路径安全边界。 |
| 仅按 OS 版本或错误码重试 | 不采用。不能证明 CET，且重复启动可能触及持久状态。 |

自动兼容域保持原候选的 Win10 客户端 19041–19045、原生 AMD64、CPU 支持影子栈、APC 明确无导出或不支持必要 flags。未知证据一律普通宿主；Win11、服务器、ARM64/WOW64 不扩大支持边界。

新增必要保护：换 EXE 文件名不会自动继承原图像按名称/精确路径的保护。只读查询原 Core 的 IFEO 父键（包含路径过滤子键）及官方记载的机器/用户 GPO 文件名项；任意存在或查询未知时保留普通宿主。空键或其他安装路径过滤也会保守命中，这是可接受的少兼容，不复制、解析、删除或迁移策略。不宣称识别未公开或第三方全部策略格式。

兼容 apphost 不主动请求 CET，但仍受全局和自身图像策略约束；读回真实子进程影子栈状态，区分 yes/no/unknown。API 不可用、句柄无效、查询失败、进程已退出均不能记成关闭保护。CET 疑似提示还要求受影响域、APC 缺失、同次未进入 Main、实际影子栈为 yes、异常退出码吻合。

## 4. 启动诊断只补现场断层

前四次现场 fatal 在发起后 25–157ms 出现，约五秒后 native 仍记 `bootstrap exit OK`，均无对应 Main 标记。后面两次 `steam_ownership_failed / CF7-LAUNCH-STEAM-NOT-RUNNING` 已进入 Managed；再后面的 Ready 记录不能代签新候选。

本轮继续使用原五秒观察窗与现有文件。随机 attempt + 实际子进程 PID + FILETIME 绑定 `core.handoff`；Core 消费并删除内部环境标识，防止后续子进程继承。Native 只读最多 64KiB 日志尾部及现有摘要前 8KiB，严格核对完整行和摘要首行。终止摘要仅由 ReportTerminalFailure 生成，recoverable 和直接 CreateReport 不生成 terminal 回执。

| 观察 | 结果 |
| --- | --- |
| 活着且有本次 Main 记录 | managed-entered；不是游戏 Ready |
| 活着但无可信 Main | handoff-pending；致命弹框/慢启动都不能凭存活判成功 |
| 无 handle / 等待失败 | handoff-unknown |
| 本次 terminal 标记或异常早退 | startup-failed |
| 退出 0 | exited-zero，保留原派发返回合同；单例正常退出不记 terminal |
| 摘要已有同次终止首因 | 保留 Managed 报告/弹框，不重复覆盖 Steam 错误 |
| 已异常退出，仅有裸 Exit 无报告 | 保留原 native 摘要和提示兜底 |

没有永久监督器、新日志文件、新 IPC 服务、无界等待、自动重试或按名称杀进程。日志拒写而摘要可写、旧/并发日志、截断、非 CET 早退、单例 exit0、recoverable 之后真正失败均有针对性反例。

## 5. 消费者闭包

- SDK target、candidate producer 必须项、manifest、build identity、payload closure 沿用现役 Runtime v2；候选文件数由实际清单决定。
- packer 两个精确文件名和 installer 运行中互斥保留本地施工；补齐 asLoader idle guard 的兼容名，仍按真实 root/进程路径判断，不杀进程。
- Core 反向 verifier 保持；缺失/篡改/额外旧文件/普通宿主冒充兼容同名必须拒绝。
- 开发工具 `automation/start.ps1`、harness 等直接 Core 入口不扩大信任范围；它们绕过 native 选路，不能代替本次标准入口现场验收。
- 新 Windows workflow 明确进入 policy.fixedFiles；只读权限，精确 checkout，冻结工具链，unsigned 隔离候选。无 source tag、签名、attestation、promotion 或每日包产物。

## 6. 验收结果与精确产物

Linux 已实际完成：纯 handoff C++11 / -Wall -Wextra -Werror，39 checks；packer focused 4 passed / 36 Windows-only skipped；core/cli/web/electron TypeScript typecheck；PowerShell AST。不能把 36 skipped 写为通过。

Windows workflow 复用现役 materializer、字节冻结工具链、candidate producer 与 verifier。首次完整成功的源码为 `936ccccb1771c169135e0ba9c5a1cfd92d15827d`，tree `99c0552f45b37096322bd7a6ba548060c8127671`；[Windows 候选 job](https://github.com/FlashNightModReborn/CrazyFlashNight/actions/runs/50358399527/job/155353752325) 全部成功。该 run 的临时 telemetry 对照 job 失败，因此整个 workflow 是红色，不能把 job 成功写成 run 成功。

| 实际检查 | 结果 |
| --- | --- |
| 固定工具链 | SDK 10.0.300；MSVC 19.44.35228.0；Windows SDK 10.0.22621.0；Rust 1.96.0 |
| Windows packer / installer | 40/40 passed；TypeScript typecheck passed |
| MSVC 纯选路 / 纯 handoff | 447 checks / 39 checks passed |
| 完整候选 native suite | 464 checks passed，包含再次执行的 447 选路检查，不重复相加 |
| SDK 两宿主 | 仅 1 字节差异，普通 CET opt-in=true、兼容=false，同一 Core.dll 绑定 |
| 完整性负控 | 缺兼容宿主、同尺寸篡改、额外旧文件、普通宿主冒充兼容同名均被现役 verifier 拒绝 |
| 真实进程探针 | 两 host ExitGuard；两 host 真实 Main 参数拒绝均 exit2 / managedEntered=true；不是游戏 Ready |
| 正常入口与消费者 | 根 bootstrap 只启动一次；verify-only 未启动 Core；两进程名均被 exact-root idle guard 拒绝 |
| 子进程实际策略 | Windows Server 2022 build20348 上普通 host shadowStack=yes、兼容=no，查询 error=0；探针 runtime=10.0.8 |

首次成功候选实际 44 文件，buildIdentity `2D04F0959ACE5D312D3EE31988AECD6EE473F27CC141B8B97A996EBA52F76C38`，payloadClosure `203B4EE644D867560242D481B6843F8D5FF781767D91C4E2A09B4E5526696B77`。后续移除临时对照 job 并收口文档时，重新执行永久专项门禁；交付的原样 ZIP、最终构建 commit/tree、manifest 和 Actions artifact 均以随包 `CFN-485-Delivery-Receipt-20261219.json` 绑定。不要把某次构建身份自动套到分支后续 HEAD。

现役 Capture recovery workflow 已执行 Host focused 与真实桌面输入保护下的 canonical serial full runner。[936cccc 全量 run](https://github.com/FlashNightModReborn/CrazyFlashNight/actions/runs/50358399557) 为 9969 total / 9920 passed / 2 failed / 47 skipped；诊断相关 16 项全部通过，focused 1045 passed / 2 skipped，portable 20 passed。前面 `a4fee2b`、`9895bd9` 同为 9920/2/47，`86dd834` 为 9921/2/46；不能把多轮结果相加，不能把 skipped 变成 passed。

两项失败保留原断言和红色状态：

- `NpcShopAccessPolicyTests.PolicyCoversAllCurrentMaterialAndRecipeSourceShopsAndBindsEveryInput`：期望 36、实际 37，既有 workflow 的 baseline counterprobe 原样复现。未改商店业务或计数来消除它。
- `CombatTelemetryStoreTests.HttpCapsInFlightWritesAndReopensCapacityAfterTheyFinish`：第 321 行的 5 秒并发到达屏障超时，尚未执行后面的 HTTP 429/容量恢复断言。首次固定 main→candidate 对照为 main PASS 4.9498929s、candidate FAIL 5.0528886s。

独立临时分支的[固定反向对照](https://github.com/FlashNightModReborn/CrazyFlashNight/actions/runs/50360558021)只交换执行顺序并固定相同源码，各执行一次原测试：candidate936 PASS 4.7792666s、冻结 main FAIL 5.0402821s，后者同为 TimeoutException / 第 321 行。两轮实际 testhost 均为 .NET 10.0.16，12 个相关源码/runner/包约束 blob 完全相同，tracked source 未改动。冻结 main 同签名失败已复现，候选改动不是该失败发生的必要条件；仍不声称顺序/线程池根因唯一闭合或候选没有任何时序影响。新增启动诊断不在该单例测试直接调用路径。
两轮原始 TRX 和红色 full Host 均保留；未调超时/线程池、未重跑到绿。临时 telemetry job 已从永久 CET workflow 移除，独立实验分支不进入候选 PR。

| 标签 | 当前声明 |
| --- | --- |
| compiled | PASS：Linux 纯诊断与 Windows pinned MSVC / .NET 构建 |
| candidate_built | PASS：完整 unsigned v2 候选与原样 manifest；实际 44 文件 |
| candidate_executed | PASS，限定两 host probe、真实 Main 拒绝、完整性及消费者；非游戏 E2E |
| e2e_verified | NOT_RUN：受影响 Win10 Ready/保存/退出/重载 |
| standard_entry_verified | 区分根 bootstrap probe 和实际游戏标准入口；后者 NOT_RUN |
| normal_cet_enabled | 云端启动窗实际 yes 已测；正常设备完整游戏旅程仍 NOT_RUN |
| promoted | false |

历史本地 Win11 26200 / i7-9750H 上 .NET 10.0.8/10.0.11 × 普通/兼容四次 Ready/保存/退出可作先行有效施工证据，但其普通进程影子栈未启用，不能签正常 CET-on 安全门，也不能签受影响 Win10 修复门。
历史 419 native / 40 packer、9953 full 中 97 项后续通过与剩余 NPC 计数，与本轮新结果分开记录。文档 `--doc-only` 本轮实际执行仍 exit 1，唯一阻断为 `.workbuddy/memory/MEMORY.md` 指向未入库的 `aigis-amon-dot-unpack.md`；该入口和验证器 blob 与冻结 main 相同，目标在两树均不存在。新文档无阻断链接，不创建占位笔记，也不将该全局门记为通过。

## 7. R0–R6 与关闭边界

R0 已冻结、原样接收 patch 并闭合四份转储根因；R1 完成路线反证；R2 实际复用与最小补强；R3 补齐有界相关诊断；R4 完成同源候选构建与闭包负控；R5 执行有限自动化、保留全量失败及最小现场交接；R6 以本报告、最小交接、独立分支、Draft PR 和脱敏回执交付。
云端交付不代替两项硬件现场验收。Issue 保持 Open / P1，待受影响 Win10 标准入口与真实 CET-on 正常设备回执后，由维护者裁决关闭与另行发布。

| 约束 | 本轮落实 |
| --- | --- |
| D1 | 冻结最新远端 main；原补丁独立接收提交；未捆绑其他未合并分支 |
| D2 | 仅 CET 选路、现役诊断、必要消费者与门禁；没有第二套 Launcher/Runtime 解析器 |
| D3 | 默认 CET 保留；未知或原 image 策略存在保留 standard；未写缓解策略、未弱化 Steam/verifier |
| D4 | 精确符号、官方 DLL、四份 DMP 的真实 unwind；通用错误码与第五次事件单独分级 |
| D5 | 原五秒观察窗、一次启动、句柄回收；pending/unknown 不等于成功，不重试或强杀 |
| D6 | SDK 同 DLL 双产物、v2 identity/manifest、完整候选；正式 Runtime/consensus 原字节保留 |
| D7 | 云端隔离探针；玩家原始材料未公开，未占开发机、未操作玩家存档或配置 |
| D8 | compiled/built/executed 与 Ready/标准入口/现场/CET-on/晋升分别计证；历史回执独立 |
| D9 | 实际源码与可执行候选、Draft PR 和回填；不合并、不发布、不重打包、不关卡 |
