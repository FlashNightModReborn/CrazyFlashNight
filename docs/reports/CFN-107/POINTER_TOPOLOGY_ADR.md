# CFN-107 ADR：同一会话权威内的只读瞄准采样

**状态**：本单已授权范围内的候选架构裁决；原生验收与正式发布资格仍 pending。
工作单为 [CFN-107-PRO-R0R6](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/107#issuecomment-7830605640)，候选为 [Draft PR #476](https://github.com/FlashNightModReborn/CrazyFlashNight/pull/476)。
冻结源码基线为 `68bc44be588dd42e735ce3a078ad14bdcc0d2a24`。本页只裁决下述源组织和输入边界，不代表维护者已签署原生验收，不授权 main 合并、runtime promotion 或游戏发布。

<!-- window-topology-approval: session-authority -->

## 决策与精确增量

将可选 `WorldAimRequest` / `WorldAim` 查询实现为现役 `SessionInputAuthority` 的一个独立 partial：
`launcher/src/Guardian/InputOwnership/SessionInputAuthority.WorldAim.cs`。
[窗口拓扑清册](../../../launcher/contracts/window-topology.v1.json) 的 `session-authority` 条目引用本裁决。

静态清册新增一个 `class:SessionInputAuthority partial` 声明点；运行时仍是原来的同一类型和同一会话实例，继续使用同一 `_gate`、连接身份、键盘准入与 pointer/geometry 代次。
没有增加 `new SessionInputAuthority` 装配点、Form、HWND、owned popup、WebView、独立呈现宿主、鼠标 hook、焦点恢复权威或输入注入入口。
本 marker 只覆盖此路径这一声明点，不能为后续独立权威、窗口或未登记创建点提供额度。

## 为何采用现役承载

Host compositor 已拥有窗口归属、HUD 命中、native capture、世界指针准入与几何映射；AS2 现有 `_xmouse` / `_ymouse` 无法独立证明这些资格。
鼠标目镜需要一个可撤销的坐标观察端口，因此复用现役 `WorldCompositionSurface` 投递准入和 `SessionInputAuthority`，由同一权威提供已准入 hover 的只读投影。
不创建新的窗口或监听链，不改变键盘开火、拾取、NPC、HUD 或拖拽的手势归属。

| 路线 | 裁决与工程代价 |
| --- | --- |
| 同一 authority 的独立 WorldAim partial | 采用。查询协议、单槽回执与失效状态集中维护；现役 Pointer partial 继续负责手势/取消事务，二者共享原有同步和身份 |
| 将全部查询代码并入 Pointer partial | 运行语义可行，但不会减少查询协议本身；会混入手势事务正文。不能仅为绕过站点增长检查搬动代码 |
| AS2 自行读取裸鼠标点或新建独立输入权威 | 拒绝。前者无法证明 Host 准入，后者增加第二套身份、撤销与退出责任，当前承载已有足够能力 |

净收益是让一个可选玩法消费者复用当前输入权威及失效机制，避免复制原生窗口/焦点治理；代价为同一会话中的少量查询状态、有界 wire 请求和额外测试。
这不是帧时或 GC 改善的测量结论。

## 所有权、生命周期与退出责任

- `SessionInputAuthority` 仍由现役会话创建和回收。WorldAim partial 不独立创建实例、线程、定时器或原生资源。
- 无请求时不向旧 AS2 客户端发送新增命令。手动目镜会话显式请求后才启用采样，默认继续自动目镜和原键开火。
- Host 只保留一份有界时效的准入 hover 与一个待发回执槽。现役 Bind/Cancel/WorldPointerCancel/Cancelled 保持控制优先级。
- 几何变更、指针撤销、HUD/窗口/capture 失效清除样本及未发正回执；会话关闭沿现役退出链清理。AS2 另外核对 owner/world/scope 和有限帧龄，不沿用过期点。
- 静止刷新借用现役 compositor tick，并回到同一个 `RouteCapturedPointer` 准入入口；不直接派发点击或发射命令。
- 旧 Host 拒绝或忽略未知请求时，AS2 超时退避并回退自动瞄准。该兼容降级不代替新 Host 的原生验收。

精确协议、超时数值、回执身份与 P01–P09 矩阵只有一个正文：[POINTER_AUTHORITY.md](POINTER_AUTHORITY.md)。
本 ADR 不另建协议或发布清单。

## 验证与证据上限

CI 的 `source-topology` 使用带 `--base` 的增长门；只运行无参数的 exact-site 校验不足以覆盖新增 authority partial 的架构裁决。
此次修复保持 `tools/validate-window-topology.js` 和现役负例测试不变，仅补齐本独立 ADR 与清册 `decision`。

```bash
node tools/validate-window-topology.js --base 68bc44be588dd42e735ce3a078ad14bdcc0d2a24
node tools/validate-window-topology.js --base 14b46c2fb7b0b3d8a02cdf5f24b811cd70d353d0
node --test tools/test-window-topology.js
node tools/validate-doc-governance.js --doc-only
```

第二个 SHA 是触发本次 PR CI 的实际 base，不替换工单冻结基线。源码拓扑和 ADR 关联通过只证明清册闭合，不能证明 Windows HWND 实际数量、Host 原生消息时序、CS6/FP20 行为或人体观感。
这些仍按 [NATIVE_HANDOFF.md](NATIVE_HANDOFF.md) 与输入矩阵完成，正式发布权限独立保留。
