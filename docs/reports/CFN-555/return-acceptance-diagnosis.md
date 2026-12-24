# #555 选路受理边界诊断与本机反证

> 下文保留云端候选交付时的证据。本机修订、故障注入结果及待验范围见[本机记录](LOCAL_RESULTS.md)。

**范围：工单 C，仅诊断。** 源码核对基线为 `4d2a6f339fabb78f941365afe2b7fea2b3ef40fd`，
tree `47fa5564cc1d7ae18faac738ba9a49d786b56d1e`。以下行号均指此基线。
本批没有修改 AS2、XFL、SWF、奖励事务或正式 runtime；本文的故障注入尚未在原生 Flash 执行。

## 判断与证据边界

源码存在“任务目的地已安装，但正规返回尚未受理即拒绝”的未闭合分支：
可能遗留 `StageReturnFlow._selected`，内嵌入口还可能让 Host 留在旧 `confirming` 投影。
这是具有明确注入位置和反证条件的残余风险，不能据此认定为玩家首次回酒吧的现场原因。
A 的默认动作调整、B 的失败状态接收修复均不能自动关闭此调查。

| 结果类别 | 真实边界 | 诊断与恢复语义 |
| --- | --- | --- |
| 选路后、正规返回受理前拒绝 | `select(plan)` 已执行，但本次 `beginReturnAttempt()` 未建立尝试 | 核对残留目的地和过期投影；不能按奖励已冻结的重试处理 |
| 已受理后失败 | 已建立本 run/world 的返回尝试，随后准备、保存或淡出失败 | 保持原计划、冻结报告和 settlementId；玩家明确重试同一事务 |
| 结果未知 | socket 写入开始后失败、回包丢失，或异步选择请求已受理但返回结果未确认 | 只查权威状态；不重发、不自动普通返回、不按 UI 清计划 |

`canRetryReturnBase()` 是当前重试能力，不是过去是否受理的凭据。
没有失败、正在尝试、场景转换中、结算已开始等不同状态都可能返回 false。
`failReturnAttempt()` 也允许 `_returnAttempt == null` 时记录失败，因此 true 同样不是独立的受理证明。
`requestReturnBaseLocal().success == false` 兼有受理前拒绝和受理后失败两种来源。
禁止以 `!canRetryReturnBase()` 或统一 `return_base` 入口清空计划，否则会破坏已经受理的精确重试。

## 1. 源码责任链

| 真源 | 位置与事实 |
| --- | --- |
| [StageReturnOptions.as](../../../scripts/类定义/org/flashNight/arki/scene/StageReturnOptions.as) | `confirm()` L75–89 先发送 confirming，再异步求解；`planReady()` L95–109 先置 ready、`select(plan)`，再调用正规返回，失败仅提示文字 |
| [StageReturnSelection.as](../../../scripts/类定义/org/flashNight/arki/scene/StageReturnSelection.as) | `planReady()` L111–129 的 execute 分支先 select、reset，再正规返回；旧面板关闭后还会二次 fresh 求解 |
| [StageRunSession.as](../../../scripts/类定义/org/flashNight/arki/scene/StageRunSession.as) | L740–778 区分本地请求门和 `beginReturnAttempt()`；L780–808 记录失败／派生重试；L839–886 选路资格与冻结返回 |
| [场景转换脚本](../../../scripts/逻辑/关卡系统/关卡系统_lsy_场景转换.as) | `_root.返回基地` L531–653 先受理、冻结并保存，再取目的地和淡出；L604 读取 `StageReturnFlow.destination()`；L629–636 淡出失败保留冻结事务 |
| [StageReturnFlow.as](../../../scripts/类定义/org/flashNight/arki/scene/StageReturnFlow.as) | L39–45 的目的地顺序为 story、selected、origin、fallback；取消未接受 transition 不撤销 selected；真实到达才消费 selected |
| [MapDomainBridge.as](../../../scripts/类定义/org/flashNight/arki/map/MapDomainBridge.as) | L382–405 `resolveReturnPlan()` 校验 fresh 事实、guard 和正式 frame，仅返回计划，不直接导航 |

内嵌 `planReady()` 把 ready 写回 AS2 view 后，如果正规返回同步拒绝，既不撤回刚安装的计划，
也不再次 `notifyReturnOptionsChanged()`。后续普通返回仍会优先读 selected，覆盖真实出发地。
旧版 execute 分支也遗留这一计划，但旧选择 session 已 reset、面板已关闭；它不经过内嵌 confirming UI。

这不等于默认交付本来就会自动选择：初始投影自身不调用 select；残留必须以前一次明确选择进入上述分支为前提。

## 2. Host confirming 为什么未必自行恢复

[StageHubWidget.Decision.cs](../../../launcher/src/Guardian/Hud/StageHubWidget.Decision.cs) L118–158
在收到递增 revision 的 confirming 投影后清除点击的 in-flight 锁，但 confirming 状态继续阻止动作。
[StageHubWidget.cs](../../../launcher/src/Guardian/Hud/StageHubWidget.cs) L316–330
仅在 `_inflightIntent != null` 时定时发只读查询。因此必须区分两种消息顺序：

1. confirming 已送到 Host：in-flight 已清；若 AS2 随后内部恢复 ready 却未 push，Host 可停留在 confirming。
2. confirming 丢失：in-flight 仍在，既有定时查询能够读到 ready；此顺序正常不能反证第一种顺序。

[StageOutcomeTask.cs](../../../launcher/src/Tasks/StageOutcomeTask.cs) 没有独立周期定时器。
它在 ready／连接恢复、显式 `RequestAuthoritativeSync()` 时发送同步；控件解除 Host suppression
也会请求同步。其他权威状态变化可能解除旧投影，但不是这个失败分支自身的完成保证。
`StageRunSession.tick()` L369–375 只累加时间，不每帧 push；不能假定下一帧就会恢复。

日志也必须区分受理层次：`handleAction()` L1614–1636 的 `action_accept` 只证明命令身份校验及去重通过；
`confirm_return` 的 `action_local_result=accepted` 只证明异步求解已启动。
两者均不证明正规返回已受理、奖励已保存、淡出已接受或人物已到达。

## 3. 最小本机反例：选路成功，返回受理前拒绝

复用 [StageReturnFlowTest.as](../../../scripts/类定义/org/flashNight/arki/scene/StageReturnFlowTest.as)
的 `inlineChoices()`／`selection()` callback 捕获夹具，在隔离 TestLoader／测试档运行。
临时注入及观测必须在 finally 恢复，不修改生产文件或真实玩家档。

准备胜利、存活、`settlement=none`、无已有返回失败的同一局，真实出发地为 O，明确任务目的地为不同的 T。

1. 记录 run 对象、world identity、revision、`returnRequested`、settlement、奖励数量及目的地。
2. 通过真实选择入口启动 fresh resolve，捕获其回调。内嵌情形先把 confirming 投影真实送到 Host。
3. 在成功回调执行前临时置 `_root.场景转换中 = true`，然后完成合法计划的回调。
4. 观测实际 `beginReturnAttempt()` 的成功计数、所有 `stage_outcome` 投影及结算快照；随后恢复转换标志。

该注入对应真实生产谓词的不一致，而不是伪造非法协议：`canSelectReturn()`、内嵌 `current()`／`validFlight()`
不检查这个标志，`beginReturnAttempt()` 却会据此拒绝。它证明一个源码可达分支；现场是否会自然形成该时序仍待验证。
旧版选择应在面板关闭后的第二次 resolve，即 `execute == true` 阶段注入。

### 待验断言

- 本次正规返回成功受理计数为零；`returnRequested=false`、`settlement=none`，无准备或暂存奖励。
- `StageReturnFlow.destination(fallback) == T`：受理前拒绝后目的地仍留存。
- 内嵌 AS2 `StageReturnOptions.projection().status == "ready"`，最后送达 Host 的状态仍为 confirming，
  且拒绝之后没有新 revision／状态 push；Host 不应被实验脚本额外 sync 掩盖这一窗口。
- 主动只读 sync 后可见 ready；sync 不导航、不结算。随后显式普通返回是否继续去 T，要用真实正规返回链核实。
- 旧入口中 `StageReturnSelection.isOpen() == false`，面板已关闭，但目的地仍为 T。
- 未触发返回时，人物移动、拾取及当前世界仍在；不能用关窗／换会话充当失败恢复。

### 反证条件

若实际加载的 AS2 存在额外 guard，使回调在 select 前被拒绝，或者存在同步撤回计划／补发状态，
应收回对应运行时结论并记录它与本次源树的差异。只看到另一次广播、恢复前台或重连后 UI 恢复，
只能证明该恢复入口有效，不能否定失败分支缺少完成投影。
实验应同时留存 confirming 已送达／丢失两个顺序，避免把它们的结果混写。

## 4. 已受理后失败：必须保留精确计划和奖励

复用 [StageRunSessionTest.as](../../../scripts/类定义/org/flashNight/arki/scene/StageRunSessionTest.as)
的 `testFailedReturnKeepsExactRetry()` L1638–1761：先明确选择 T，再让真实
`beginReturnAttempt()`、`onReturnBaseStarted()` 成功，仅将淡出函数改为抛错或拒绝。

待验：`returnFailure=transition_failed`、`settlement=stashed`、`remainingRewards=0`，
原 settlementId、冻结 report 与奖励所有权不变，当前世界未被销毁。
清除淡出 fault 后，由玩家明确点击“重试返回”，仍去 T，不重随机、不重复入账；
旧 revision、重复 intent 和新 intentId 的重复提交均不能触发第二次淡出。
已有 prepared／保存失败用例继续保留，不把 stashed 改写成 prepared。

根返回函数 L629–636 在此只撤销未接受的 transition token，保留 selected 与已冻结事务是正确语义。
若为了修 C1 而统一清除 selected，这个已受理反例应立即失败。

## 5. 送达或结果未知：只查不重发

在 Host 测试适配器分别模拟“socket 写入已开始后失败”和“成功写入、权威响应丢失”。
`StageOutcomeTask.TrySend()` L167–188 以 writeStarted／异常区分 delivery_unknown；
只有 `!sent && !uncertain` 才调用 `OnIntentSendFailed()`。

待验：未知时仍互斥，只发 `stageOutcomeSync`；不得重发 confirm_return、自动普通返回、清计划或重建奖励。
迟到且合法的权威投影按现役规则接收，旧 query receipt／run／revision 不得解锁新动作。
恢复后仍需玩家新动作，不能缓存或回放失败前的返回意图。

## 本批交付状态

- 已完成：上述生产源码与 Host 同步边界的交叉核对、明确失败窗口、最小注入和反证条件。
- 未执行：原生 Flash fault 注入、Windows／Flash 联动及玩家现场复现。
- 保留：Issue Open；若 A/B 后普通返回仍无故去酒吧，继续检查真实入场来源、选路历史、返回受理及转场链。
  定制赛关闭的 `arenaReturnBase` 单独核对，不混入本报告的普通胜利路径。
