# CFN-501 Host 激活、状态正交与 FP20 退役边界

日期：2026-12-19（Asia/Shanghai）。工单：[`CFN-501-HOST-ACTIVATION-RETIREMENT-PRO-R0R6`](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/501#issuecomment-7866899411)。

冻结基线：commit `1cb3975bc739d0d0d5b668af7229dd11ad5d5354`，tree `6c35c9e57bfa4a350e7387d233112a3424297119`。源码候选与测试身份见 [CLOUD_EVIDENCE.json](CLOUD_EVIDENCE.json)。

## 裁决和交付状态

交付实际生产候选、自动化门和本机交接。状态为 **云端候选，待 Windows 验证，NOT_DEPLOYED**；没有执行 Windows/FP20、物理输入、正式入口或视觉验收，没有合并 main、发布 Runtime、关闭 Issue、占用开发机或启动 #497 第二期。

采用三项当前就有收益的改动：

1. 在现役 `WindowManager` 根窗口边界提供真实用户返回入口，世界面和 Native HUD 共用；呈现窗保持 NOACTIVATE，首个完整手势只请求 Guardian 激活，R1 仍独占业务授权。
2. 普通 Resize 不再推导 owner activation；原始 `WM_ACTIVATEAPP` 与性能投影分开，既有 exact foreground 观察只对账投影，连续失活的重复 false 不重启 200ms 宽限。
3. entry 时已经在后台或 NULL 前台的 reveal 不创建幕窗；删除幕窗自己的 Flash 子窗口前台例外和重复 Resize handler。前台淡出保留，**本轮不宣称静态窗类已退役**。

本轮否决“直接删除 Curtain 后扩建共享呈现准备/失败交接”“拆掉 SetParent”“新增通用运行时框架”。这些路线目前不能证明行为等价或独立净收益。具体依赖和退役条件见 [FP20_RETIREMENT.md](FP20_RETIREMENT.md)。

## R0：证据与生产权威

已读取工单、根 AGENTS、测试/窗口拓扑/贡献/诊断规范，继承 #103、#380、R1/R4/R11、现役窗口清册及 #497 一期边界。基线与事故源码 `035a76` 的 GitHub compare 为 ahead 3 commits、25 files；除任务数据，也包含剧情跳过/NativeDialogue 与 Program/Guardian 接线变化，不能概括成“只有数据变化”。本单未基于任何未合并候选。

| 观察 | 证据级别 | 本轮处理 |
|---|---|---|
| 世界面/HUD 为被动窗，外部返回缺少合法的根激活入口 | 生产源码可证 | 实际补入口；不放宽 exact foreground |
| `OverlayBase` 的普通 Resize 无条件调用 activation | 生产源码可证 | 几何与激活分离，保留 minimize→restore 的合法呈现恢复 |
| 重复失活重新开启性能宽限 | 同 public API 的 baseline/candidate 运行负控 | 基线等待 250ms 后再 false 错误回 active；候选保持 inactive |
| raw activation 与实际根前台可能分歧 | 消费链可证，事故日志为相容线索 | 保留 raw 通知；现役观察仅修正性能投影 |
| UI tick、窗口拖动/最大化、渲染继续，指针消费为零 | Issue 摘录 | 支持区分“激活/输入活性”与 UI 主线程卡死；不证明内核根因 |
| 第二次 lost 与 hold/fade 接近约 420ms | 时间关联 | 不判定为 Curtain Dispose 导致 win32k/tagQ/Explorer 锁异常 |
| 多条 foreground vacuum 日志 | 离散采样 | 不当作连续内核状态证明；NULL 始终不属于本会话 |

尚缺事故完整原始日志、实际运行字节闭包以及同刺激的前后 Windows trace。读取了用户提供的 Gemini 探查全文；其内核因果、重复 lost 不广播、伪造 active=true、标题栏额外激活及 `SW_HIDE` 机械替换均未照搬。

冻结基线的 `config/build/runtime-release-consensus.json` 声明 source `9ea33af4e9e16ba98a0842d5277d3ce5c71c88a5`，build identity `4C9764D40D4D6F0DF32A4B45AE321852D748BF794D626BD1B3390087147CF20D`。这是仓库声明，不是本轮真实进程/字节验签，也不能把 #497 的旧 identity 当成本单实际身份。

## R1：一次真实返回如何进入现役 R1

新增 activation 调用点另有 [ACTIVATION_ADR.md](ACTIVATION_ADR.md)，供带冻结基线的 topology 增长门核验；没有跳过增长检查或修改 gate。

### 接线

- 复用 `WebOverlayForm` 已有 `WH_MOUSE_LL`；新增路由在 HUD/world 业务投递之前执行，没有安装第二个 hook。
- 仅接受非注入标记的 Down，且 `WindowFromPoint` 命中当前根 owned 的实际 `WorldCompositionSurface` 或绑定同一个 authority 的 fallback `NativeHudOverlay`。main、bottom、buffs 三个现役 fallback HUD 均接线。
- 先撤销旧来源/业务，再保存短期 activation receipt：root/receiver HWND、authority reference、connection、pointer epoch、observation、geometry、bounds、原前台及物理点/时间/按钮。不是第二套业务输入 authority。
- 实际接收窗在 `WM_MOUSEACTIVATE` 或对应 queued Down 中消费一次 receipt。复核当前对象、句柄、会话代次、桌面、原生 capture/menu/move-size 和前台后，仅尝试一次 `SetForegroundWindow(Guardian)`。自身仍返回 MA_NOACTIVATEANDEAT；已有正常前台点击仍走原 MA_NOACTIVATE 路径。
- OS 返回值只用于诊断。真实前台、source audit、held-key reconcile、取消 ACK、scene/geometry readiness 继续由既有 R1 决定；不调用 Flash SetFocus，不 AttachThreadInput，不合成输入，不轮询激活。

### 完整手势与 OS 状态

初版独立审阅发现：首 Down 交给 Windows、配对 Up 在 LL 吞掉可能留下 async mouse held。候选已修正，测试新增独立传输模型，使旧方案失败。

| 事件 | OS 传输 | Host 业务 |
|---|---|---|
| 激活首 Down | 放行，保留系统实际投递/last-input 路径 | hook 不投递；接收窗消费 |
| 对应真实 Up | 放行，允许 OS 更新按钮状态 | hook 不投递；现役 HUD claim/boundary 拒绝孤立尾 Up |
| 本会话 return fence 中后续被吞的 chord | Down/Up 成对消费 | 无业务 |
| 外部新按钮/拖拽 | 不登记为 owned，原始 Down/Up 保持放行 | 不挪用外部手势 |
| injected Up | 不伪造 owned release，不清 pending | 无新授权 |

真实 Up 已观测后，transport fence 还等待对应 OS async high bit 清零，才允许原 R1 双快照重新准入。不可访问 input desktop 时保持 blocked；单独读到零不能制造物理 Up。释放后仅排队一次原 admission refresh，随后复用现役 33ms heartbeat。**不在 LL hook 同步执行 admission/source audit**，因为它可到达 Flash style/EnableWindow 路径。

若极快第二击发生在 OS 排空、原 R1 重授或 cancel ACK 尚未完成之前，它仍可能被安全拒绝。承诺是准入完成后的新完整手势可执行；不能为了无条件执行快速双击放宽协议。Windows 必须检查该等待是否有不必要的额外吞击或长期停滞。

接收侧不新增尾 Up 仲裁器：world WndProc 不投递业务；全部 fallback HUD 在 arm/release 两次推进现役 queued-edge boundary，逐实例隔离清理异常；`MainHudInput` 要求 matching Down 和可提交 claim。queued Down 到得晚、窗口销毁、来源切换、超时或 injected Up 均不能复活旧 receipt。

### 拒绝范围

worker、shutdown、锁屏/非 input desktop、最小化、隐藏/disabled root、Bootstrap 前门、text lease、错误 authority、native capture/menu/move-size、owned 非业务对话框及不同外部前台均不能用本入口抢焦。标题栏、X、任务栏/Alt-Tab、系统对话框和 IME 保留既有合法路径；本轮没有证明标题栏需要额外 hook。

`injected=false` 只是当前可观察的 OS 来源标记，不升级为硬件身份认证。模拟 hook 参数或 SendMessage 测试不是实际物理输入证据。

## R2：状态正交

`AppActivationState.RawAppActive` 仅由真实 `WM_ACTIVATEAPP` 更新；`ObserveSessionForeground()` 不发 activation event、不改 raw、不授业务。Program 复用既有 exact foreground 观察更新呈现/性能投影，false 包含外部和 NULL。200ms 去抖沿连续失活起点计算，重复 false 保持撤销广播的原职责。

`OverlayBase` 普通 Resize 只同步几何；最小化强制隐藏，合法非模态 owner 例外不能越过最小化。仅 minimize→restore 边沿，在实际 owner/既有合规前台条件成立时恢复呈现。原前台 resize/maximize/DPI 流程仍需 Windows 正控，不能把“源码不再误激活”当作视觉等价已验。

没有新增暂停权威、scene-ready 条件、持久化协议、恢复 timer 或 input grant。Guardian 恢复消费者不再读取去抖的性能值推导前台。

## R3：窗口拓扑裁剪

直接退役 Curtain 的阻断是具体的：共享世界面要求 `RevealPerformed && FlashHostPanel.Visible`，而需要遮住的 Bootstrap WebView2 退休时段发生在它可创建之前。现役 native recovery cover 是二值且颜色不同，尚无独立揭幕 alpha ABI；提前创建共享 context、增添 handoff/fallback 会扩大状态面。单纯保留 WebView2 以淡出又违背其单向退休与 GPU 生命周期目的。

因此采用后台 entry 零创建，前台保留原 `#06090c`、48ms hold、340ms fade、系统动画设置及失败回退。新 predicate 绑定当前 attempt/reveal generation、root、Ready/revealed、shutdown/lock/worker 和现役会话前台；show 前、几何和既有 fade tick 复核，失效即撤幕，不取消逻辑 reveal。

| 维护面 | 冻结基线 | 本候选 |
|---|---|---|
| 清册角色组 | 28 | 28，未新增 HWND 类 |
| 清册登记源码点 | 148 | 149：仅新增一个受凭证约束的合法 activation 调用点 |
| 已在后台/NULL 的 reveal entry | 可创建 1 幕窗、6 owner/anchor 订阅、1 timer | 创建前拒绝，三者为零（源码路径结论） |
| 前台 Curtain | 临时窗 + 原 timer/订阅 | 保留，未宣称静态退役 |
| Curtain 独立前台判断 | 自带 GetForegroundWindow/IsChild/Flash 例外 | 删除，使用现役会话资格 |
| Curtain Resize handler | 单独字段/处理分支 | 复用几何 callback，订阅数不虚减 |
| 普通 Resize→activation | 1 条错误跨维边 | 删除 |
| 用户返回 | 没有统一合法入口 | 1 个短期传输 fence + WindowManager partial；无新 hook/timer/窗口 |

上表不等于实测并发 HWND 数。OS 可在任意两次采样间改变前台；“后台零创建”指 entry 已观察为非本会话，不能承诺原子阻止所有并发切换中的创建。

Native/Player HUD 的 raster 失败后备、HitNumber 的 extent/绘制后备、backdrop 的冻结及点击职责、InputShield 的现役 telemetry 都仍有消费者。本轮保留，不以删 fallback 数量制造净收益。

## R5：验证与诊断

详细结果以 [CLOUD_EVIDENCE.json](CLOUD_EVIDENCE.json) 和证据包原始日志为准。云端直接链接同一份生产源码与仓内测试，53 个 portable case 通过；不是另写算法镜像。重复 false 的 baseline/candidate 负控分别预期失败/通过。现役 topology 静态门和 8 个 gate 正反控通过。Windows 目标 Host/测试工程交叉编译不代表 WinForms 测试已执行。

新增/扩展真实 Windows receiver/owner 路径测试，覆盖 world/HUD、成功/拒绝/重试、reentrancy、wrong authority、worker/shutdown/lock/text、native visibility、queued release、geometry/connection/observation/foreground/expiry 失效、Resize/minimize/restore、Curtain 前后台资格。复用 R4 退役 API 双向门，新增 partial 纳入扫描，没有扩大旧 API 白名单。

`validate-doc-governance.js --doc-only` 最终运行仍退出 1：旧文档的 `6ed0404f9a` 在 shallow checkout 中不可解析，未改的 `.workbuddy/memory/MEMORY.md` 还有基线坏链接；另有 43 条旧文档/稀疏检出 warning。本轮报告没有新增该门诊断。没有修改 gate、填造缺失目标或把这一项记为通过；完整非 doc-only 全仓门未跑。

FocusTrace 开启时记录 `activation.window_message`、`activation.user_return`、`reveal.curtain_attempt` 与 Curtain 生命周期边沿。返回记录带可用 mouseId、hook time、button、point、session/connection/epochs、实际 HWND/owner/thread/GUIThreadInfo、attempt/result/reason。旧 PhysicalEdge 在目标框外或非左键可能不给 mouseId，此时明确依赖 time/button/point 关联，不能冒充完整链。没有外部 title/text 或每帧日志。

热路径代价：普通非 Down 且无 fence 时为 delegate/分支；Down 增加当前前台检查；真实返回边沿才做 exact HWND/desktop/native-state 校验及少量对象分配。等待 Up 的排空观察复用既有 heartbeat。前台 Curtain 既有短时 fade tick 增加只读资格查询，常规约 26 tick。未做 Windows 延迟/CPU 测量，不宣称零开销。

## R6：接手、否决和回退

完整步骤见 [NATIVE_HANDOFF.md](NATIVE_HANDOFF.md)。先执行 canonical Host runner，再以相同刺激比较 baseline 与显式隔离候选。人类注意力预算约一小时，构建及全量自动回归另行无人值守；未复现原事故不能签其关闭。

任一首击业务泄漏、已前台正常点击新增吞击、OS mouse held 残留、ACK 绕过、外部抢焦、标题栏/文本/IME 回归、前台揭幕视觉缺口、WGC/scene/暂停/退出回归均否决候选。激活被 OS 拒绝可安全重试，不用后台抢焦补救。

回退使用前一个已验证候选身份；本轮未改变正式 Runtime。源码回退时将生产接线、helper、相关测试和清册作为一个逻辑提交整体 revert，避免留下新调用旧门的半回退。文档提交可保留为历史证据；不建立永久运行开关/双轨。

### D1–D9 交付核对

| 约束 | 本轮落实 |
|---|---|
| D1 | 执行时 latest main 冻结；没有本地机器或其他候选依赖 |
| D2 | 唯一 R1 authority；OS/presentation/geometry/业务分离 |
| D3 | 一次物理 receipt、完整释放、exact session；无抢焦轮询/Flash SetFocus/伪造输入 |
| D4 | 静态角色零增长；后台路径减窗；不删除有消费者 fallback |
| D5 | Host root 激活无 Flash HWND/EmbedEpoch 依赖；保留现役 FP20 安全 |
| D6 | 无 swf2es/Fork/GPU 迁移或 #497 二期动作 |
| D7 | 不改玩法、AS2/SWF、存档协议、暂停权威或发布文件 |
| D8 | 源码/负控/portable/交叉编译/Windows 证据分级，保留未验项 |
| D9 | 独立分支、Draft PR、Issue 回填、报告/复跑脚本/本机入口；不合并、不发布、不关单 |

### 核对过的 Win32 主源

- [WM_MOUSEACTIVATE](https://learn.microsoft.com/en-us/windows/win32/inputdev/wm-mouseactivate)：sent notification 与 MA_NOACTIVATEANDEAT 范围。
- [LowLevelMouseProc](https://learn.microsoft.com/en-us/windows/win32/winmsg/lowlevelmouseproc)：队列前 hook、传播和超时限制。
- [Windows 鼠标输入管线](https://devblogs.microsoft.com/oldnewthing/20140213-00/?p=1773)：low-level hooks 与输入状态更新顺序。
- [GetAsyncKeyState](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-getasynckeystate)：高位状态和非当前桌面的失败零值。
- [GetMessageTime](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-getmessagetime)：最后 dequeued message 的时间，不冒认 sent 消息时间。
- [GetGUIThreadInfo](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-getguithreadinfo) 与 [SetForegroundWindow](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setforegroundwindow)：跨线程状态观察与 OS 仍可拒绝激活。
