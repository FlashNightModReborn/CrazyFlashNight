# ADR：允许一次真实用户返回请求 Guardian 激活

<!-- window-topology-approval: managed-activation -->

日期：2026-12-19。范围：#501 云端生产候选。冻结基线：`1cb3975bc739d0d0d5b668af7229dd11ad5d5354`。

## 决策与授权范围

依据用户领取的 `CFN-501-HOST-ACTIVATION-RETIREMENT-PRO-R0R6` R1、D2–D4，批准 **一个新增、受实际返回凭证约束的 Host root activation 调用点** 进入待验候选。它属于既有 `managed-activation` 权威边界，没有新增窗口角色或 HWND。

这项架构裁决不是 Windows 行为验收、main 合入或 Runtime 发布许可。实机证据仍待补，失败条件见 [NATIVE_HANDOFF.md](NATIVE_HANDOFF.md)。不批准其他 SetForegroundWindow 调用、Flash SetFocus、AttachThreadInput、计时器重试或更宽松的窗口身份规则。

## 问题

既有世界呈现面和 Native HUD 为 NOACTIVATE，业务路由要求 exact Host foreground。外部返回时首击没有合法入口请求根激活，可能持续拒绝交互。拿掉 NOACTIVATE 会破坏已前台交互和呈现角色；仅把业务 gate 改成同进程/NULL 允许会破坏 R1。

现役 CloseFocus 激活条件是当前 foreground 属于即将关闭的 owned 面板。用户从外部/NULL 点击被动呈现面是另一种来源，不能冒充 close transaction。应共用 WindowManager 的根边界，并保留两者不同的资格证明。

## 采用方案

唯一新增源码点：`launcher/src/Guardian/WindowManager.UserActivation.cs` 内 `result = _focusApi.SetForegroundWindow(target.Root)`。

1. 现役 LL hook 看到非注入 Down，实际命中同 root、同 authority 的 current world/HUD receiver，且当前外部/NULL 前台满足 desktop/native-state 条件，才产生一次短期 receipt。
2. LL 不执行激活或完整 admission/source audit。Down 交给 OS，接收窗随后消费 receipt；复核 root/receiver、连接/epoch/geometry/point/bounds、foreground/capture/menu/move-size、input desktop。
3. 消费发生在 native API 调用前；唯一目标是 Guardian root。OS 拒绝不重试，前台已回 root 不重复调用，外部前台发生变化则拒绝。
4. 首个完整手势隔离业务。首 Down/真实 Up 对称放行 OS；被 LL 消费的 chord 才成对消费；真实 Up 后等待 OS 状态排空，全部既有 HUD boundary 推进。
5. R1 是唯一业务准入权威；仍要求 exact foreground、qualified source/neutral、cancel ACK 与当前业务条件。新入口不产生 grant，不改变 Flash disabled/source 证明。

### 净变化

| 项目 | 基线 | 候选 |
|---|---|---|
| topology 角色组 | 28 | 28 |
| 登记源码点 | 148 | 149 |
| 本决策新增 HWND / hook / timer | 0 | 0 |
| 合法激活调用 | 原 close/panel 调用 | 增加本表唯一返回点 |
| 输入 authority | SessionInputAuthority | 不变 |

新 receipt/button mask 属于短期传输隔离，不持有业务状态。它不依赖 Flash HWND 或 EmbedEpoch，可随当前 Host 保留到后续运行时替换。

## 已拒绝的替代方案

- 取消 NOACTIVATE：改变正在前台时的激活和输入语义。
- watchdog/heartbeat 反复 SetForeground：没有真实用户动作，可能抢占外部应用。
- 在 LL 吞首 Down 后异步激活：丢失系统实际投递路径，last-input 与目标资格更难证明。
- 单靠 WM_MOUSEACTIVATE 高字确认来源：该消息本身不是物理证明。
- 首 Down 放行而 Up 在 LL 吞掉：存在 async mouse held 残留风险。
- 在 LL 同步重授 R1 以保证超快第二击：现役 source audit 可触及 Flash 线程，扩大 hook 阻塞风险。

## 验证与退出条件

静态 topology、带冻结基线的增长门、现役 8 个门测试、R4 API 正反控、portable transport/state tests 和真实 Windows receiver tests 保留。实际 Windows/FP20/物理输入及完整 Host 回归未由云端代签。

首击业务泄漏、正常前台额外吞击、残留 held、外部抢焦或原生/文本/揭幕回归均否决候选。若后续生产路径替代该入口，删除调用、receipt 与相应清册点；此 ADR 留作历史记录，不作为其他调用点的通用豁免。
