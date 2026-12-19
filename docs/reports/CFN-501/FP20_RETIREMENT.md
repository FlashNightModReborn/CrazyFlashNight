# FP20 可删除闭包与 #487/#497 衔接裁决

基线：`1cb3975bc739d0d0d5b668af7229dd11ad5d5354`。这是 #501 的机制边界裁决；没有引入第二运行时或执行 #497 二期。

## 当前生产 seam

新用户返回路径集中在 `WindowManager.UserActivation.cs`。呈现面只提交当前 root/authority 绑定和实际窗口消息；入口不使用 `_flashHwnd`、`EmbedEpoch`、projector PID 或 Flash 原生焦点作为 Host 激活目标。`PhysicalReturnGesture` 只隔离一次 OS 传输，SessionInputAuthority 仍负责业务准入。

现有 `IWorldPointerSink`、`IXmlSocketPeerAuthority` 已有真实消费者和替换点。本轮不增加 `IGameRuntime`、空 backend、全仓 `if(useSwf2es)` 或通用能力协商器。保留旧接口名字的少量历史词汇，比无实际收益的全仓改名更便宜。

Curtain 不再自行判断 Flash child 是否是前台；性能投影和普通 Resize 也不再承担输入/激活权威。即使 swf2es 暂不采用，这三项收口仍有独立价值。

## 保留语义与最终删除单位

| 最终可替换的机制闭包 | 当前实际 owner / 消费 | 替换后仍须保留 | 当前不能删除的原因 |
|---|---|---|---|
| Adobe projector 部署、路径检查、进程发现、配额环境 | ProcessManager、OwnedChildProcessJob、FlashStorageEnvironment、GameLaunchFlow | owned instance、attempt 身份、旧完成不污染新进程、退出有界完成 | 新运行时尚无 main 全旅程资格 |
| 跨进程嵌入、detach、embed watchdog、style/menu/DPI 修正 | WindowManager、PassiveBootstrap、PassiveReveal、Rendering partial | 启动/停止事务、当前 session/source generation、错误回退 | source 捕获和 broker 安装依赖现役根拓扑 |
| FP20 非交互证明及 source focus audit | WindowManager 的 WS_DISABLED、GUIThreadInfo、WinEvent、startup correction、foreign re-enable guard | 唯一 Host 前台归属、R1 source/neutral/取消资格 | 当前安全合同仍要求 Flash 不直接接收原生焦点/输入 |
| Flash pointer broker/IAT bridge | NativePointerBridge、FlashInputBroker、InputBridge native module | pointer epoch、完整手势、旧消息拒绝、AS2/native cancel ACK | 输入结果与撤销资格尚未由其他 endpoint 等价实现 |
| HWND WGC 源、Flash 裁剪/重绘/DRS/DPI 兼容 | WorldCompositorController、Compositor、WindowManager.Rendering | D3D11 现役呈现、有效 scene/frame/geometry、设备失败与暂停租约 | 直接纹理输入、帧生命周期尚无当前 main 资格 |
| Windows TCP owner-table 这一身份机制 | IXmlSocketPeerAuthority 的现役实现及 Program exact ingress | exact runtime instance、PID reuse/foreign peer/reconnect 防护 | 新 browser/renderer 进程不能简单冒充旧 TCP 身份 |
| Adobe SOL locator、settings.sol 配额、projector TEMP 配置 | FlashStorageEnvironment、FlashStorageCommandHandler、AS2 flush/shadow 消费 | 唯一 writer、durable 真完成、未知结果、重启读回、旧档迁移 | #499 保护仍有效；新持久化语义未资格化 |

不能整体删除 `GameLaunchFlow`、WorldCompositor、R1、CaptureRecoveryPause 或 Save 业务链。这些模块中有不随 Adobe 退役而消失的语义；应替换末端机制，再按真实引用闭包删除旧实现。

## 为什么本轮不拆 SetParent

现役 managed `WorldCompositorController.EnsurePassiveBridge` 与 native `InputBroker.cpp` 均校验 source 的 `GetAncestor(..., GA_ROOT) == Guardian`；InputBridge 还验证 source/owner/profile/session。SetParent 当前不仅决定摆放，也参与指针桥安装资格。只删除一次 Win32 调用会破坏这些消费者，不能把 WGC 支持顶层捕获当作完整替代证明。

| 路线 | 当前收益/代价 | 裁决 |
|---|---|---|
| 维持嵌入，收口 Host 激活、几何和幕窗资格 | 当前输入及捕获身份保持，消除已证耦合与后台临时窗 | 本轮实际施工 |
| 单独搬文件/创建 runtime interface | 没有第二实际实现，增加接线与测试维护面 | 不做名义抽象 |
| FP20 作为独立非交互源 | 可能解除跨进程 HWND 关系，但须重证捕获、节流、DPI、输入身份、退出 | 留作有界实验设计，不改变生产 |

后续独立源实验必须比较相同 SWF/测试槽下的后台出帧、隐藏/遮挡/屏外、最小化恢复、多屏/DPI/DRS、source 身份、native cancel ACK、关闭与 worker。需要删除 current identity guard 才能跑通的原型，不具有玩家输入资格。它不属于本轮已执行结果。

## Curtain 真正可删的前置条件

1. Bootstrap WebView2 单向退休前，已经存在获批准且不另增长常驻 HWND/GPU context 的共享承载。
2. 它能遮住实际卸载区间，并对当前 attempt/scene/frame/geometry 有有效 receipt。
3. 原 `#06090c`、48ms hold、340ms fade、系统动画关闭、层级/点击穿透均有等价承接。
4. WGC/设备失败、首帧未 ready、最小化/恢复和退出有已验证的同一失败闭包。

满足后一次删除 Curtain 类、创建点、timer/订阅与无消费者测试，以等价行为门替代实现专属门。本轮保留前台路径，同时 entry 已在后台时零创建，避免先扩建一个更难维护的预备流程。

## #497 的边界继续有效

[#497 一期交付](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/497#issuecomment-7860662428) 与[平台矩阵](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/497#issuecomment-7860663196) 的二期仍是 `DESIGN_ONLY_NOT_EXECUTED`。2.71 试跑、AVM1 样例覆盖或透明 CPU 输出不能替代当前 main、多 SWF 同名符号、复杂生命周期、直接纹理与 #124 正确插层资格。

最应先解决的存储阻断很具体：上游 `SharedObjectStorage.set(): void`、`flush()` 返回语义、localStorage 不可用时 RAM fallback、destroy 自动保存不能直接映射到现役 durable/unknown-result 合同。逻辑 runner 可以明确声明 RAM；玩家运行时必须有持久完成、失败、恢复和读回证据。不能以“将来退役 Adobe”为理由提前删 #499 的安全措施。

本轮没有选 Vulkan/WebGL/纹理共享协议，没有引入 swf2es 或 Fork，没有改变现役 D3D11、正式 Runtime 或每日包。后续替换应复用 Host 业务权威，逐块退役机制，不复制另一套输入/暂停/持久化状态机。

## 复核入口

- `launcher/src/Guardian/WindowManager.UserActivation.cs`
- `launcher/src/Guardian/WindowManager.cs`、`WindowManager.PassiveBootstrap.cs`、`WindowManager.PassiveReveal.cs`
- `launcher/src/Guardian/WorldCompositor/WorldCompositorController.cs`、`NativePointerBridge.cs`
- `launcher/native/` 中 InputBroker、InputBridge、Compositor 的现役实现
- `launcher/src/Guardian/InputOwnership/SessionInputAuthority.cs`
- `launcher/contracts/window-topology.v1.json` 与 `launcher/tests/Guardian/R4RetirementZeroCallTests.cs`

这些路径是薄台账，不建立第二份窗口 registry；创建点与合法 Win32 调用的唯一清册仍是现役 topology contract。
