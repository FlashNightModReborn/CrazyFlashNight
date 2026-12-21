# CFN-532 R4 性能账与复用代价

冻结源码：`7dec25f1acabc77ae7a2dad04075d83f9700a5bf`；tree：`86002e46e162730961598399502d3df233e17bb6`。

**结论：可以给异常分析一个常数上界，但本轮没有证明任何候选达到生产 AVM1 预算。**
“常规路径新增 0 分配、0 取框、0 求姿”是待实现的接口目标；当前离线工具明确不满足字面上的零分配，也没有被接入生产。
本报告将候选几何微核、取得输入、真实发射事务、离线参照/记录开销分开计价。所有 AVM1 帧时及游戏 FPS 均为 `NOT_RUN`。

## 1. 已取得的计数证据

| 证据 | 已运行结果 | 能说明什么 | 不能说明什么 |
|---|---|---|---|
| [native/source-check.json](native/source-check.json) | 58,725 断言；10,000 归一化点积参照与镜像；300 帧 × 128 请求，600 次预算准入、最大 2 次/帧 | 研究微核和预算壳的 Node 行为；重复 sequence 被拒绝 | AVM1 帧时、真实生产入口次数、游戏结算 |
| [transactions.json](evidence/transactions.json) `T04` | 同一游戏帧 100 次拒绝请求，昂贵 guard 被调用 100 次 | `finishCadence(false)` 本身不限制失败重试 | 不能据此断言真实玩家每帧会触发 100 次 |
| 同文件 `T05` | 600 帧、9,916 请求、600 次完整求解、最大 1 次/人物/帧；0 扣弹、0 发射 | 独立的一次/帧研究节流器能封顶完整求解 | 该 WeakMap 不是 AS2 实现；生产接入 `NOT_RUN` |
| 同文件 `T06` | 150 ms 的 4/5 帧与 300 ms 的 9 帧计划在恒真 guard 下成对相等 | 指定普通发射事务/节奏方法体未因恒真 guard 改变 | 真 M134 弹组结算、候选拒绝后的活性、原生帧时 |
| [reuse.json](evidence/reuse.json) | 20/20 场景、180 断言；男主角/牛仔及左右镜像 | 现役手动枪口门、空地 XY/借 Z、输入/枪槽边界 | 真实手枪技能、牛仔共享扳机 routing、实机动作 |

上述“2 次/帧”和“1 次/帧”来自两个不同实验。**它们不是同一个已经生效的生产预算，也不是性能验收阈值。**
来源分别为 [ContactKernel.takeBudget](native/cfn532/ContactKernel.as) 和 [transactions.cjs 的 T05](research/transactions.cjs)。

## 2. 候选微核：只给定已有快照时的增量

[candidates.cjs](research/candidates.cjs) 的 `cost` 是“预期 AS2 标量实现”的操作账字段，不是对 JavaScript 执行器/堆分配的动态统计，也不等于 AVM1 字节码计数。
它没有计入输入有限性数组、JSON 克隆、记录袋、`port.project` 内部计算、取得世界枪轴、现役碰撞/地图操作。

| 路径 | 已知有效、归一化标量输入下的局部工作 | 完整候选数 | 需额外承担的实际成本/风险 |
|---|---|---:|---|
| 正常前向 | 2 次乘法、2 次减法、1 次加法、1 次 `margin > 1e-6`；沿用原投射 | 0 | 尚需证明枪口/枪轴/瞄点来自同一发与同一空间；不能为取得这些输入新增第二遍求姿 |
| `reject` | 正常门后不生成轨迹 | 0 | 拒绝必须移到相应不可逆动作之前；重复失败仍支付入口/资格/预算门成本 |
| `axis_hold` | 保留枪口；至多 1 个固定轴向点。账字段为 4 乘、5 加减、1 除与比较 | 1 | 实际 JS 还执行共同分支的 2 `abs`/1 `max`，及轴向分支的 2 `abs`/2 `max`；候选另投射 1 次；保留目标 Z 的语义需独立裁决 |
| `box_front` | 同目标框内一个固定支持点；账字段为 6 乘、10 加减与比较 | 1 | 共同分支仍有 `abs/max`；支持点有 2 `min`；现役 `AimPointResolver` 未把四边提供为同事务持有输入，不能把离线 `scene.pose.box` 当免费生产字段 |
| `bounded_rebase` | 一个回退起点；账字段为 7 乘、7 加减、3 除、1 次长度求解及比较 | 1 | 还有共同 `abs/max`、`hypot/min/max`；被跳过区间、首触、射程的安全核算没有包含在这笔微核账，成本和错误均不能豁免 |

`Math.min/max/abs` 在有界有限标量实现中可以内联，但这只是后续实现选择。不能把 JS Math 调用次数直接换算成 AVM1 纳秒，也不能用仓库旧微基准的 per-op 数值相乘替代实际调用链测量。

`ContactKernel.forward` 使用**未归一化轴**，以正点积和 `dot² > norm × 1e-12` 实现相同 epsilon；不需要 sqrt/div。
完整有效输入路径包含 6 个输入有限性检查、3 个中间值有限性检查、约 6 乘/13 加减/12 比较和一次方法调用（短路拒绝会更少）。
这比只消费已验证归一化标量的 2 乘/3 加减版本贵，二者不能混记。原生微核计时覆盖的是前者。

## 3. 离线工具确实在分配、取点与求根

### `choose` 不是零分配实现

每次调用都构造 `cost` 对象。非 baseline 资格检查构造 9 个数字的数组并 `.every(Number.isFinite)`；正常返回也构造返回对象、origin/aim 副本，并通过 `JSON.stringify/parse` 深拷贝 props。
异常分支另建 origin/aim、`Object.assign` 参数袋和候选投射 props；纵向投射另建 `__tacticalDepth`。
因此 `cost.allocations = 0` 只能表示**拟议低分配端口的目标**，不能引用为本轮代码已经零分配的证据。

### `source-port.pose` 取得快照的成本不免费

[source-port.cjs](research/source-port.cjs) 每次 `pose(spec)`：

1. 执行现役枪架 prepare；其内部已有求姿、坐标变换和取框。
2. 为研究观测额外调用 `xy(tip)` 和 `xy(skin, tip.x + 256, tip.y)`：合计 **4 次** local/world 变换、两个点袋；用 `Math.hypot` 得到轴长，再 **2 次除法**归一化。
3. 另调用真实 `WeaponFireCore.updateMuzzlePosition`，再作 **2 次**坐标变换；该方法复用生产静态 `Vector`，但研究观察点袋不因此消失。
4. 调用真实 `applyAimingLogic` 得到 baseline 投射；异常候选随后又调用 `port.project`，离线是重新投射，不是已完成生产融合。
5. 构造返回快照、origin/aim/box 和 JSON 深拷贝 plan/props。`getRect` 端口每次返回一个新矩形袋，`boxReads` 记录实际次数。

这些是差分工具为保留证据付出的工作，没有进入生产；同样不能借其离线总耗时推断生产增量。

### 现役枪架并非只在绑定时计算所有几何

冻结的 `PersistentGunRig.bindCurrentParts` 在每次调用中按当前手数循环；其中枪口/枪轴的 **4 次变换、1 sqrt、1 atan2** 位于无条件块。
皮肤代次变化的 `if` 只控制 reset；不能把整个块误读为仅皮肤变化时执行。双枪是每只手各一份。
`CowboyLongGunRig.updateAimBasis` 每次调用同样有 **4 次变换、2 sqrt、1 atan2**；部分构造期骨长/矩阵初始化才是真正一次性工作。
来源：[PersistentGunRig.as](../../../scripts/类定义/org/flashNight/arki/unit/Action/Shoot/PersistentGunRig.as)、[CowboyLongGunRig.as](../../../scripts/类定义/org/flashNight/arki/unit/Action/Shoot/CowboyLongGunRig.as)。

因此“复用已求数据”需要在**已有 prepare 输出边界**保留已验证标量，并证明它们在物件机械变化、翻面和发射时仍新鲜；不是另调用一次 prepare，再把其成本写成零。

## 4. 按调用粒度核账

| 粒度 | 普通路径目标 | 异常路径目标/显式上界 | 本轮已实现的边界 |
|---|---|---|---|
| 每次入口尝试 | 已有意图/资格门 + 一个廉价判据；不新建世界遍历 | 先预算门，再完整分析；失败序号不免费重试 | T04 证明未封顶 guard 可被重复调用；T05 与原生预算壳分别验证自己的封顶 |
| 每个被接纳发射事务 | 原投射、扣弹、散布、节奏照常；不复制伤害 | 候选计算最多 1 个；不按失败次数增加候选、不循环找更好点 | 离线 `choose` 最多 1 个候选；生产接点 `NOT_RUN` |
| 每个弹组 | 一次选方向/起点的决策，并将冻结标量交给组装 | 4/5/9 帧周期不放大这次决策的次数 | source 弹组执行独立；原生微基准 span 仅是标签，不是真 ChainGroup |
| 每个子弹/弹片 | 新增取框、求姿、方向求解、地图预扫描均为 0 | 不允许将每组判断乘以 5 枚或更多弹片 | 原生 C 负控故意每片算 9 次，仅用于暴露错误粒度 |
| 每帧 | 不新建常驻监听/全场扫描/日志 | 若扩到双槽，明确人物共享的总封顶和每槽上限，不按技能名各建一份免费预算 | 本轮 active 长枪主攻仍是单槽；双槽调度只列约束，不宣称已经实现 |
| 生命周期 | 现有 owner/session 管理 scratch；绑定时分配，结束释放 | epoch 变化只撤销结果，不重置同帧总预算 | `sameIntent` 仅验证研究快照合同；生产字段/生命周期 `NOT_RUN` |

设本帧入口尝试数为 `R`，廉价资格与预算门成本为 `G`，一次完整异常分析为 `A`。
研究上的双槽上界可写成 `R × G + min(2, 本帧首次准入槽数) × A`，前提是同人物共享总上限 2、每槽至多一次完整分析。
**目前工具没有实现这个完整双槽调度合同。** 原生 `takeBudget` 只有全局两次/帧与递增 sequence 门，未按 slot 限一次；T05 只有人物一次/帧。
即使 `A` 被封顶，`R` 仍可能很大；必须审计上游触发次数，不能把“最多两次求解”说成“整帧工作必然足够小”。

主动目镜与手动输入是同一发的互斥权威，不能为同一次开火分别付两次完整求解。
双枪手动两槽确实有独立枪口；多重打击当前只允许单持模式，不能以“技能并发”给它额外开放双枪消费者。

## 5. 事务接点与同帧延期成本

真实 `WeaponFireCore.executeShot` 的 `commitGuard` 位于 `processShot` 消费之前，而 baseline 枪口更新与自动投射通过 `processShot` 链路发生。
T01 记录的顺序为 `debit → muzzle → aim → spread-port → emit-port`；在后面的 `applyAimingLogic` 才拒射，会制造扣弹但不出弹，T03 已揭穿。
所以“前事务拒绝”必须解释它从哪里拿到同次、同姿、同槽的枪口/轴快照；如果需要在 guard 再采样一遍，新增变换要计入账，不能用“不扣弹”掩盖性能重复。
来源：[transactions.cjs](research/transactions.cjs)、[R1-source-trace.md](R1-source-trace.md)。

T05 的一次/帧方案有意**不复用旧失败结论**，而是耗尽后拒绝后续分析。这意味着：同一帧较晚目标移入合法位置、锁定变化或另一枪槽变得可用时，会延后处理。
在 30 fps 下，一个理想游戏帧约 33.3 ms；这只是下一次重新获得分析资格的时间量级，**不是保证下一帧就发射**。真实开火仍受后续入口、节奏、换弹和输入持有控制，活性须在原生 N5 单独验。

必须随当前快照核对：world/actor 普通对象代次、target 与 area 代次、weapon/skin/pose token、枪槽、当前发射序号、游戏帧、scope 有效性，以及暂停/死亡/换弹/中断状态。
单看 frame 相同不够；同帧目标或 area 可以换代。单看 MovieClip 引用相等也不够，AVM1 允许同路径引用重定向。
任何上述变化都撤销可消费结果；**撤销不返还本帧求解配额**，否则循环切目标/切槽会重新制造无界失败重试。

## 6. 手动瞄准应直接保留现役窄门

冻结的 `TacticalAimController.manualShotPoint` 已在准备后取真实枪口和枪轴：复用 `session.mouth/axis` 两个袋，作 4 次世界变换，执行带 one-twip 余量的 `manual-behind-muzzle` 判据。
这与本研究的 `1e-6` 数值诊断阈值不同，**本轮没有建议替换已验收手动策略或改变其阈值**。
它还检查姿态 ready、slot、fresh target/plan、射击输入和独立手枪/双枪的不同条件。
来源：[TacticalAimController.as](../../../scripts/类定义/org/flashNight/arki/unit/Action/Shoot/TacticalAimController.as)、[reuse.json](evidence/reuse.json)。

E5 已实际验证人物身前但枪口之后的点被该门拒绝，左右一致；空地 XY 和借目标 Z 仍保持既有权威。
因此不值得为了“统一”给手动入口常态增加第二次取框、第二次求姿或另一套快照轮询。
可以研究共享纯标量前向关系，但必须保持各消费者的阈值、无解策略和事务顺序独立；多重打击的实际 emitter-before-debit 顺序与普通枪不同，不能共用一个拒射装饰器。

## 7. 原生测试本身的分配边界与待测项

[ContactProbe.as](native/cfn532/ContactProbe.as) 中 `intentTests` 的 token/snapshot 袋只在该测试入口构造，不在计时循环逐发构造；`nativeTransforms` 一次建立隔离 MovieClip 与点袋，结束删除 clip。
`batch` 的 B 路径直接调用标量微核，循环内没有对象分配/变换/sqrt；`startBench` 预分配数组，`benchFrame` 每块写一个记录袋发生在 `getTimer` 计时区外。
因此 ABBA 微基准**没有覆盖真实快照构造、prepare、取框、变换和完整候选**，也不能证明将来接入后零 GC。

待本地测量：严格同条件 baseline/candidate 冷热配对、每发与每组实调次数、异常触发次数/连续失败、两槽竞争、取点/取框/投射重复度、分配与 GC 长帧、关闭探针后的帧时间。
保留全部原始块和异常帧；`getTimer()` 毫秒量化不足时提升有限批次，不推算不存在的 ns 精度。
详细运行与证据门见 [NATIVE_HANDOFF.md](NATIVE_HANDOFF.md)。

**裁决建议：目前性能层只允许继续隔离试验。** 若无法用同一次准备/发射的已有标量接出判据，或必须增加常态取框/求姿，优先保留现状并收缩到异常位置的动作/失手语义。
移起点候选即使表面运算少，也必须先通过完整安全反例；不能用尚未付账的沿途检测换取漂亮的微核成本数字。
