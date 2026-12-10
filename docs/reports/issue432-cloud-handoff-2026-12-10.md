# #432 世界呈现恢复与面板交接：云端候选交接

工单：[CFN-432-PRO-R0R6](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/432#issuecomment-7583519408)。本报告覆盖候选生产施工、可执行反证及开发机接手；不代表正式 Runtime 发布或真实 Flash/WGC 验收。

## 1. 身份与交付状态

| 对象 | 身份 / 状态 |
| --- | --- |
| 领取时最新远端 main | `674ea5d7213d72da167f55bb6ee930c4975fe793` |
| 冻结证据仓 | `3d89262a1a826bf64e1a75b53e546117826a680e` |
| 候选分支 | `codex/issue432-recovery-handoff` |
| 候选代码 / CI | 生产施工 `a5ecde83ccfae95fce0769dc7276e772ec3f3152`；CI 退出码修正 `6b2ed5bcf60f0e07ed2c97c586c63f17af9054b3`；资源/真实显示与既有失败取证 `b39cb24766ed6b31198e82b4bac37131b96838ff`；[草稿 PR #434](https://github.com/FlashNightModReborn/CrazyFlashNight/pull/434) |
| 交付等级 | 生产源码候选、共享生产逻辑测试、Host 编译与回归；原生整包执行另验 |
| 修改边界 | C# Host、测试、测试 CI、文档与 workflow 输入归类；未修改 AS2、XFL、原生 C++ 或正式包 |

保留 #432 open。未合并 main，未触碰 #353/#414 状态，未发布正式 Runtime。源码编译成功不能记为 `candidate_built`、`executed`、`E2E` 或 `promoted` 的原生整包证明。

### D1–D7 对照

| 合同 | 生产落点与反证 |
| --- | --- |
| D1 / D2 | 现役 CanShow 形成需求边界，唯一 recovery 组件管理退役/重入；4s→合法抑制对照内部抖动，0/2/9.9/10/60s 与 Host await 生命周期 |
| D3 | 连续需求 Begin/ResetSource/布局不能滑动；9999/10000/10001ms；deadline 先于成功；fault 仅显式 retry，原生同步阻塞另留边界 |
| D4 | 退役 inactive 过期标志、旧独立起点、重复 fault 字段、Form 类型分叉；不增加手工清零入口或第二套 clock |
| D5 | 原导航 intent/wait/queued owner 的只读投影、旧 epoch queued/deferred 取消；三目标恢复准入 2→1，原生次数另验 |
| D6 | 原 geometry/freshness/Present、exact pause/ACK、业务/持久化/输入保留；旧 repaint 和输入桥成功/异常均按归属退役，tracked/exact 不被普通取消夺权 |
| D7 | Linux 与 Guardian 直接消费同份生产组件；真实 Controller await / Router / PanelHost / CharacterBuildTask；冻结 Controller 三反例与候选 Windows CI |

## 2. R0：独立日志复盘与假说裁决

从冻结证据仓实际取得两个脱敏完整 ZIP、launcher/bootstrap 窗口，四份日志的字节、行数与 SHA-256 全部与 manifest 相符。校验明细在 [original-integrity.json](issue432-evidence/original-integrity.json)，四条轨迹共 102 个关键事件及原始行号在 [original-timeline.json](issue432-evidence/original-timeline.json)。这里只检查公开脱敏证据，没有取得未脱敏原日志。

| 同场轨迹 | 原始日志证据 | 结论 |
| --- | --- | --- |
| 第一次长停留 | L9964–9970 开始捕获等待；L10072 inactive 约 10s 过期；L10299 技能关闭完成；9ms 后 L10300 使用旧 `wait=43461.5ms`；L10306 fault | 退出后没有一个新的恢复预算 |
| 第一次重试 | L10492–10495 `retry_verified`、实际 Present、`wait=619.3ms`；L10501 原 op=9 rev=2 release ACK，gameFrame 8222→8223 | 第一轮也确实恢复成功；日志未证明具体物理点击手势 |
| 第二次长停留 | L11800–11805 等待；40ms 后有合法 1920×1040 几何；L11923 inactive 过期；L12095 关闭后 16ms，L12096 使用旧 `wait=33341.9ms`；L12103 fault | 尺寸恢复不能替代 Present；关闭后新 generation=3 不能使用旧 Presented=2/2/3 |
| 第二次重试 | L12144–12147 `wait=603.6ms`、新 Present；L12153 exact release ACK，gameFrame 11024→11025 | 原捕获暂停保护可以精确收束 |
| 约 2s / 4s 短停留 | L12372→L12380 134ms；L12545→L12552 107ms | 相同交接路径短停留正常；这两段时间指关闭完成到验证，不是总 wait 字段 |

现场可确认 Win10 19045、GTX 1650、96 DPI、最大化、宿主 PID 17252、Core.dll 7,833,600 字节、文件时间 2026-12-09 23:48:19、manifest 43 文件通过。但没有 `buildIdentityHash`、`payloadClosureHash`、Core SHA 或 source commit，**不能将现场包绑定到历史只读快照或本次 main**。

| 假说 | 裁决 |
| --- | --- |
| H1 旧期限跨合法抑制引发假阳性 | 日志对照与现役路径共同支持；本次主要根因 |
| H2 直跳中的呈现权空窗 | armed→detach settled→target open 之间出现 generation、hold、输入 revoke；Program 只看 visual open，源码可达 |
| H3 永久 WGC/重绘卡死 | 两次 <620ms 重试和两次短停留正控不支持；瞬时 native 故障与同步驱动阻塞仍未知 |
| H4 暂停/业务永久阻塞 | 本现场 detach 已消费、目标打开/关闭完成；重试精确释放原 pause 后推进，不支持首发根因；仍须保持保护合同 |
| H5 旧异步回执越权 | 现场未证明发生，但 source/scene/layout/connection 退役路径存在静态风险，纳入生产修复和回归 |

`6d56fcfa1b53c82b606c14d0c5c7ba02d2935c76` 到冻结 main：GeometryRecovery partial 只增 PauseDiagnostics，Controller 只增 #416 首错诊断；本次 timer 语义来自 #353 R1，不能归咎 #414 重新引入。Gemini 所称 StopCapture 漏清 `_expiredWhileInactive` 被源码反证；真正问题是合法抑制保留旧期限，而同 demand 的 StopCapture 又能清掉预算。

## 3. R1 / R2：权威归并与竞争路线

[frozen-call-inventory.txt](issue432-evidence/frozen-call-inventory.txt) 保存冻结源码的生产者/消费者搜索锚点；行号只对冻结 SHA 有效。

| 责任 | 唯一现役权威与候选接线 |
| --- | --- |
| 世界呈现需求 | Program 的 launch/reveal/shutdown/PanelHost gate + Controller 的 owner/anchor visible/minimized；新增导航只读投影进入同一 gate |
| 实际捕获 active | `SetCaptureActive` 统一调用 Native.Active；active 抖动不决定预算退役 |
| 恢复预算 / fault | 生产直接使用 `CaptureRecoveryTransaction`；单调时钟，10s inclusive deadline；移除旧起点和 inactive 过期标志，fault 为组件投影 |
| 临时不可呈现 | lighting、layout 稳定门、NativeMoveSize、0×0、extent、generation、DRS、repaint 仍走已有检查；不能当合法需求撤销 |
| 几何与新帧证明 | 原 resolver、generation/extent/mapping/output、requiredFrame/paint fence 和 native `HasPresentation`；尺寸/ACK 都不是成功 |
| repaint 异步归属 | 原 native/bridge/source/layout 加 demand revision/scene/embed/connection/generation；内层 await 和外层消费各复验一次 |
| 输入桥异步归属 | 复用 input source revision、HWND、embed；renewal 再绑定原 surface。成功和异常都检查，scene/layout 变化不吞现役输入源错误 |
| 捕获暂停 | `CaptureRecoveryPause` 自有 exact run/op/scene/source/embed/revision + transport connection/ACK；计时退役不释放 |
| 业务与输入 | 原 Character/Skill settle、未知写、持久化 fence、SessionInputAuthority 与 surface admission；导航抑制消失不等价于业务已结算 |
| 能力与退出 | 原 bullet/combat/weather revoke/regrant、错误界面、显式 retry、正常退出；本次不改变能力协议或退出持久化规则 |

路线比较：A“多处清时间戳”不能区分底层抖动和合法抑制；B“累计 active 时间”允许内部开关延期，且不符合新需求完整预算；D“只消除直跳空窗”不能修复恢复途中最小化/隐藏、其他全屏面板。采用 C“真实 demand 退役/重入”加既有导航交接投影，没有新增全局协调状态机。

三个可复制到旧代码的反例位于 `Issue432BaselineRegressionTests.cs`：隐藏 GuardianForm 且 `_starting` 表示 await 未完成时仍应退役；普通 Form 的精确 10000ms 边界应超时；持续需求内 ResetSource 不能重新获得预算。Windows CI 只复制这一个测试文件到冻结 checkout，要求三个指定测试均以 `Assert.*` 断言失败；编译错误、夹具错误和任意非零退出不能充当反例。

## 4. R3：恢复事务生产施工

- 合法需求 true→false 只退役计时和旧 repaint，撤销呈现证明并停捕获；capture pause、业务 lock、输入保护继续由原 owner 收束。重新请求时建立新预算。
- 同需求中 Begin、source rebuild、布局/DRS、generation 或 native Active 抖动保留起点。每次 Tick 在 `_starting` 提前返回之前观察需求与预算，异步等待不能躲过逻辑 deadline。
- `now >= start + 10000` 的超时优先于当 tick 成功回执；删除普通 Form/GuardianForm 的 `>`/`>=` 分叉及 `_expiredWhileInactive` 路径。故障跨隐藏/显示保持，只有显式 retry 清 fault。
- repaint receipt 在外层继续前再次检查归属；过期成功、取消后异常、旧 source/scene/layout/embed/connection/generation 不提交映射/刷新 fence/解锁/释放暂停。当前预算已到期的 native repaint 异常统一保留为可重试恢复超时；当前预算内的真实 native 异常不隐藏。
- 输入桥启动不是 repaint。源退役推进既有 source revision，迟到错误不能故障新源；单纯场景、布局或面板变化不能吞现役输入故障。被拒绝的桥将 CloseAsync 交给现有 `_retiringInput` 门，下一次安装等待精确退役。
- `ReleaseOwned` 使用本对象保存的原 capture pause claim，避免场景切换后拿新 scene 去释放旧 claim 而永久遗漏。没有通用 unpause；现役 AS2 已允许 exact 历史 scene release，并拒绝 foreign/new operation。未修改 AS2 合同。
- 诊断复用现役结构化日志，新增 demand requested/retired、transaction、budget、receipt rejected；Begin/Retire/Verified/Fault 都是事件级日志，不增加逐帧事件。

初始尚未取得合法 AS2 场景状态的启动等待、broker 安装/退役仍有各自原有协议期限；本次 10s 是捕获恢复预算。已经开始的源重建/恢复不会利用这些阶段重置预算。UI 线程被同步原生驱动阻塞时，逻辑 deadline 不是硬实时中断保证。

## 5. R4：跨面板呈现权与取消

Router 的 `HasPendingPresentationHandoff` 从既有 Armed、Returning、reverse intent、typed opener wait 派生；PanelHost 再纳入既有 `_pendingInputOwner`。不创建 handoff lease、timer 或额外 pending bool。原页 visual idle 后，业务 detach/settle 与目标 admission 继续执行；目标 queued/open 接管抑制，普通最终关闭才授予世界需求。

| 路径 | 本次覆盖 / 边界 |
| --- | --- |
| Build→Skills / Materials / Intelligence | 三目标生产 Host 路径：armed→exact close→settle→typed/synchronous admission→queue→open |
| Skills / Materials / Intelligence→Build | 原 reverse/Returning 与 native Build wait，共用投影及实际 Host 回归 |
| Native HUD Skill/Material/Build/Tuning | 原有界 typed wait 与 queued owner；不增加页面特判 |
| Reward Inbox→Build | 现役 native Build wait 被覆盖；exact in-place replacement 保留 |
| Build→Reward Inbox | Program 缓存 authority→Character settled→Loot coordinator 是另一条业务链；本单不增加平行 intent，也不承诺消除其全部异步空窗；列入原生回归 |
| Materials↔NPC shop、trainer↔manage | 原 exact replacement / 同 panel rebind，本来不依赖此 visual idle；未重写 |
| generic return stack、book-comic、书架返回、scene curtain | 保留各自权威和 #203 帧围栏；scene settlement / bookshelf loading 的原允许世界恢复例外保留 |

超时、取消、竞争、断线、source/scene/fault 通过现役导航 lifecycle epoch 退役。特别补齐“typed echo 已消费 wait、Open 已排队、pump 尚未执行”阶段：Router 发起的普通 admission Open 带既有 epoch 的执行期检查；取消精确剔除旧 epoch queued/deferred Open，同时清其原 input stamp。tracked/exact 业务关闭、替换不被取消，新 epoch Open 仍可由原 pump 执行。

同时修复 pump dispatch failure、deferred discard/document unavailable、return-stack/visual retirement 等路径的 pending input owner 清理，复用现有 Finish/Clear helper 并保留 newer stamp。`RollbackAfterSettle` 不再悬挂世界呈现抑制，但实际 Character/Skill 未结算仍阻止输入。

**已测策略层计数口径：** 三目标真实 HostHarness 在可让出 UI 的阶段采样，旧 `!IsPanelOpen` 资格上升 2 次，候选同一生产投影上升 1 次；中途多余恢复准入 1→0。此数字不是 Native.Active、WGC generation、pause hold/release、input epoch 或 capability 的原生次数；后者必须记录候选实机日志，不能据源码承诺 GPU 性能收益。

正常 Ready 的 same-HWND watchdog re-embed 不调用重新跟踪 setter、不推进 EmbedEpoch；只有测试 seam 直接重跟踪同 HWND。真正数值复用跨 launch/reset，已有 socket/source 退役和 receipt fence 处理。本单未增加 WindowManager 事件或另一层源 epoch。

## 6. R5：验证证据

**最终验收源码 / workflow 提交：`b39cb24766ed6b31198e82b4bac37131b96838ff`。** [Windows CI run 48539952259](https://github.com/FlashNightModReborn/CrazyFlashNight/actions/runs/48539952259) 的专项门通过；全量保持真实失败状态，唯一失败已在冻结基线复现。本报告与后续文档提交不修改这份已执行的 C#、测试或 workflow。

Linux 使用官方校验后的 .NET SDK 10.0.300 / Runtime 10.0.8；Windows 为 GitHub `windows-2022`、同一 exact SDK，实际测试 runtime 为 `10.0.16`；冻结基线与候选在同一 runner 上对照。原现场 `10.0.8` 的原生整包仍须开发机验收。纯逻辑 Host 直接链接生产组件和 Guardian 同一份 xUnit 源，不复制模型。逐轮 commit/job/artifact、原始 Assert、失败/skip 名称与原因在 [ci-summary.json](issue432-evidence/ci-summary.json)。

| 验证 | 范围与证据口径 |
| --- | --- |
| RecoveryLifecycle.Host | 20 个共享生产 transaction 案例，Linux 已执行 20/20 通过；0/2/9.9/10/60s、4s 后退役对照内部抖动、精确边界、fault/retry/terminate |
| Host 生命周期 | **17/17 通过**：实际生产 AwaitRecoveryPaint、外层 receipt、输入桥 await 与 capture pause/input protection |
| Baseline counterexamples | 冻结 Controller **3/3 准确 Assert 失败**；候选同三例 **3/3 通过**；没有用基础设施错误冒充反例 |
| Panel navigation | 新增 **33/33 通过**；真实 Router/PanelHost/CharacterBuildTask settle、typed wait/queue/cancel，原有 2 个反向导航断言也通过 |
| Windows 专项回归 | **1047 总数：1045 通过 / 0 失败 / 2 skip**；含全部 73 个新增案例，两个 skip 是真实 Flash/TestLoader 与 identity-verified native compositor 门 |
| 全量 Launcher | **9839 总数：9792 通过 / 1 失败 / 46 skip**；现役无 Filter 串行 runner，保留真实红，不作全绿声明 |
| NPC baseline counterprobe | 冻结原测试 **1/1 同名 Assert.Equal 失败，Expected 36 / Actual 37**，与候选唯一剩余失败相同 |
| 静态门 | Panel contracts 13 domains / 65 commands 通过；window topology 148 sites / 28 groups 通过；topology verifier 自测 8/8；git diff --check 通过 |
| 文档门 | `--doc-only` 通过；既有 workbench-ui-system.md 的 3 条超长行 + 1 个超长段落仅调整换行，移除空白后文本严格相同，未更改合同。历史坏链接债为现役 checker 的非阻断警告 |
| Native Flash/WGC/GPU | 云端不代签；缺 fixture 明确记未执行/skip |

新增 `.github/workflows/capture-recovery-tests.yml` 只读权限、候选精确 SHA checkout、冻结基线 checkout、portable locked restore、反例断言核验、现役 focused/full runner 和日志/TRX artifact。没有签名、promotion、Runtime 发布或维护者凭据步骤。workflow 在 `runtime-inputs.v2.json` 现役 policy 清单归类。

首轮 [run 48535805393](https://github.com/FlashNightModReborn/CrazyFlashNight/actions/runs/48535805393) 已执行 portable 20/20 与冻结基线三个准确断言反例。workflow 验证成功后误沿用子进程 exit 1，导致后续步骤跳过；已在 `6b2ed5bcf` 仅补验证成功后的 `exit 0`。这轮失败不能记为候选 Host 失败，也不能记为后续测试通过。artifact `16400719161` 的 ZIP SHA-256 为 `3f54d88f6068514a8615aac372cc8231603984917e2644d972a19c18f39509b5`。

第二轮 [run 48536659417](https://github.com/FlashNightModReborn/CrazyFlashNight/actions/runs/48536659417)：专项 1045 通过 / 2 skip；全量 9779 通过 / 15 失败 / 45 skip。artifact `16401796725` 的 ZIP SHA-256 为 `8566196eabdea1f72452eafe1cc4fc198c108f2fb8c7a776e3f07298cb681dce`。没有删除该失败记录。

第三轮 artifact `16401904135` 的 ZIP SHA-256 为 `81d38f054687b4e1ca89c3a325f867cc58acab70707f908b68aebecff1fe89ec`。11 个缺资源失败与 3 个尺寸失败全部通过。`display.json` 实测 1024×768→1920×1080，ChangeDisplaySettingsResult=0、MaxWindowTrackSize=1940×1100、实际 Form ClientSize=1372×743。

46 个 skip 中，原有 45 个包括 24 个 explicit verified GPU candidate、4 个 world-shake DLL，以及长时控制器、CS6/Flash、WebView payload、专用输出/timing 等 opt-in 门。本轮增加的 `ModifierEditorReleasesItsLeaseOnEscapeAndClickOutsideTheEditor` 被既有 foreground guard 拒绝（SetForegroundWindow=False，session=2，foreground PID=8024，test PID=7248）；未进入 panel/input/Escape/click/lease 阶段。**这项不能算输入行为通过，也没有改 guard 抢焦点求绿；开发机必须补验。** 逐项原始原因保存在 summary。

源提交 `a5ecde83c` 的既有 CI：[窗口拓扑](https://github.com/FlashNightModReborn/CrazyFlashNight/actions/runs/48535805144)、[路径预算](https://github.com/FlashNightModReborn/CrazyFlashNight/actions/runs/48535805136)、[武器摘要生产消费者](https://github.com/FlashNightModReborn/CrazyFlashNight/actions/runs/48535805490)、[Runtime 审计两 job](https://github.com/FlashNightModReborn/CrazyFlashNight/actions/runs/48535805403) 均通过。Runtime 审计不等价于真实 WGC/Flash 运行。

Linux 命令、范围及日志哈希在 [linux-commands.json](issue432-evidence/linux-commands.json)；生产施工提交 `a5ecde83c` 发布时，已核对本地与远端完整 tree 同为 `7bc7314df4c1e0bcc13edb470babcee85c00880d`。后续仅改 CI 与文档，不能把该 tree 当作最终文档提交的 tree。完整交叉编译 0 errors / 158 warnings；最终增量编译 0 errors / 2 个既有 MSB3277 warnings。增量警告数不能用来替代完整编译警告数。

架构净减以权威计数而非净行数衡量：删除 inactive 过期标志、旧独立时间起点、重复 fault 字段与宿主类型 timeout 分叉；只保留一个恢复预算组件。导航不新增状态机/租约/定时器。稳定 Tick 增加少量条件及现有导航锁短读取，没有每帧对象创建或队列扫描；异步 receipt/委托仅在实际重绘/桥接时创建。原生性能尚未测量。

### 全量回归暴露的独立既有问题：NPC 采购资格

第二轮全量中的 `NpcShopAccessPolicyTests.PolicyCoversAllCurrentMaterialAndRecipeSourceShopsAndBindsEveryInput` 在第 141 行得到 Expected 36 / Actual 37。此时仅枚举 XML/JSON，尚未调用 policy Load/Project，更没有构造本次改动的 Router/Host/Compositor。该原测试、生产 policy 类、材料/配方/商店/map/contacts 在冻结基线到候选间均无差分。

[提交 `61e242ddca4aa091b4e82dec56d8ecef6b876a32`](https://github.com/FlashNightModReborn/CrazyFlashNight/commit/61e242ddca4aa091b4e82dec56d8ecef6b876a32) 新增 `craft.weapon.060`（XPML21 制导组件升级）和 `craft.weapon.061`（XL2 死亡激光组件升级），输入涉及 `XPML21 火箭发射器#1` / `XL2 激光枪#1`，heeho君的 catalog 80/82 同步出售它们。按原测试算法，候选采购商店从 36 增至 37；只将这两份数据退回该提交父版本就恢复 36。

| 冻结基线集合 | 数量 / 差集 |
| --- | --- |
| 实际 candidates | 37；新增 heeho君 |
| remote-access policy shops | 37；缺少 heeho君 |
| candidates ∪ 原测试明确保留的黑仔例外 | 38 |

**不能只把断言 36 改为 37。** 后面的 SetEquals 仍会失败；新采购来源的 remote-access 资格需要按该领域合同单独裁决。本单保留原数据与原断言，不用放宽采购准入换取 CI 全绿。第三轮已在独立冻结 checkout 中实际执行原测试，精确复现该一项 Assert.Equal（Expected 36 / Actual 37）。因此 candidate 全量唯一剩余失败有真实基线反证，仍保留其红色结果。

第二轮另有 11 项 sparse checkout 缺只读资源（source SWF/HUD XFL/portrait icon），以及 3 项 Modifier 窗口尺寸前提不足。修正仅补资源和 runner 的真实显示模式：请求 1920×1080 后读取 native mode、PrimaryScreen/VirtualScreen/MaxWindowTrackSize，并显示实际 Form，必须得到 1372×743 ClientSize。原像素/拖动/尺寸断言都保留；第三轮已在真实尺寸读回后通过这些原用例。

## 7. R6：开发机接手与关单门

### 7.1 取得候选和隔离构建

1. 获取候选分支及报告中固定的代码 SHA，核对当前 main 相对冻结基线的漂移。采用独立 worktree/cherry-pick 整合，不拿旧工作目录结果代签。
2. 按现役 `automation/dev.ps1` 创建唯一隔离候选。示例从仓根执行：

```powershell
powershell -NoProfile -File automation/dev.ps1 -ForceBuild -BuildOnly -CandidateLeaf issue432-native-r1
```

3. 本次没有 AS2/XFL/native C++ 改动，不因本单单独重编 SWF；仍必须由正式构建入口验证配套的 asLoader、input broker/bridge、native compositor 和 payload closure。若整合期间实际改变这些输入，按其现役门重新构建。
4. 保存 build identity、source tree、payload closure、Core/native/input 文件哈希；之后所有日志必须来自这个 candidate。不得只覆盖正式 runtime 的 Core.dll。
5. 在隔离候选上跑现役 viewport 原生探针（新证据目录不能已存在）：

```powershell
powershell -NoProfile -File launcher/perf/flash-compositor/run-viewport-regression.ps1 -CandidateRoot <候选绝对路径> -OutputRoot <新证据目录>
```

Host 回归与 Flash capture-pause replay 按 `agentsDoc/testing-guide.md` / `testing-details.md` 现役入口运行。真实 Flash replay 的 opt-in、SWF 路径和匹配 runtime 不可用假环境变量替代。

### 7.2 最低原生矩阵

| 用例组 | 刺激 | 必须记录 / 判失败 |
| --- | --- | --- |
| 原路径 | 最大化 Build→Skills，立即/2s/9.9s/10s/60s，另 Materials/Intelligence 来回 | armed 到目标打开不出现中间 demand requested；最终关闭新事务、新 geometry+真实 Present；长停留不继承旧 elapsed |
| 正常负控 | 稳定世界直接开技能/其他全屏面板长停留；普通单面板关闭 | 合法退出只一次必要恢复；无幽灵抑制、暂停或输入锁 |
| 恢复中撤销 | 4s 未恢复→面板、最小化、隐藏；之后重新要求世界 | 旧事务 retired；旧回执不可提交；新预算完整。仅 internal Active/布局抖动则仍在原 10s 到期 |
| 几何交叉 | 最大化/还原/全屏/DPI/DRS/画质与面板交错 | generation/extent/mapping/output/fence 仍精确；未知原点、旧窗口帧、新代际旧 Present 不揭幕 |
| 连续真故障 | 自有 fixture 持续 0×0、无新 Present、错误 extent、重绘失败、重复 layout/source rebuild | 10s inclusive 有界错误，可见 retry/退出；不靠重建延期。不要破坏玩家存档制造故障 |
| async 退役 | repaint/resize/source bridge pending 时 scene/source/connection 改变，取消后重入 | 旧 success/error 不改变新 owner，不刷新期限、不 release 新 op、不输入泄漏 |
| 静态/过场 | 静态合法世界、scene curtain、漫画、书架返回与首帧竞争 | 静态同代际新 fence 合法；无露帧、死锁，保留 #203 和 loading 例外 |
| 导航异常 | target reject/send-false/timeout、settle timeout、rollback、重复关闭/并发意图、socket disconnect；含 target queued 后取消 | 有界回滚/停止；旧队列不复活；tracked/exact 业务完成照常，新 epoch 能接手 |
| 其他同族 | Build→Reward Inbox→Build、Materials↔NPC shop、trainer/manage、return stack | 精确业务与持久化不受影响；Build→Reward Inbox 的独立异步空窗另记录 |
| retry/退出 | 真故障→重试成功/失败/重复点击→正常退出 | 显式新预算有界；原 claim exact release ACK；他人 lease 不释放；退出持久化 gate 保留 |
| 业务/输入 | 构筑、技能、材料、情报正常读写；键鼠同时、焦点切换、Esc；补跑 foreground guard 未进入的 ModifierEditor lease 用例 | 未 settle 不输入；已恢复能输入；无物理键穿透、误抢焦点或 #353/#414 回归 |

优先原反馈 Win10 19045 / GTX 1650 / 96 DPI / 最大化；不能取得原机时标注替代环境，并保留原机复验。Agent Runtime 可自动跑操作与日志核对；真实物理输入、观感、跨驱动/GPU 的结论仅按实际验证记录。

需要联结的日志：`world_compositor_demand requested/retired`、`recovery_begin`、`geometry_pending/recovered`、`repaint_rejected`、`retry_verified`、capture generation/mapping/Present/frameQpc、capture pause run/op/revision/ACK、导航 armed/settled/queued/open/cancel、input revoke/admission、capability revoke/regrant。任何旧事务提交、超时无界、正常直跳露帧、旧 pause 不释放或 foreign lease 被释放均判失败。

本地全部 gate 通过后，才按现役流程决定正式 Runtime 发布、普通入口/Steam 目录验证、测试员现场复验及 #432 关单。云端候选不替代这些结果。
