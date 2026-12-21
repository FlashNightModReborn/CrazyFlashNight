# 原生夹具交叉审阅

## 结论与证据等级

**结论：所列静态阻塞已修正，可以交给开发机执行首次真实编译与运行。此次审阅没有发现仍然成立的确定性源码阻塞；不构成 CS6 可编译性或 AVM1 行为通过证明。**

- 审阅状态：`SOURCE_REVIEW_ONLY`。
- Flash CS6 GUI 编译：`NOT_RUN`。
- AVM1 / FP20 行为、性能、宿主显示与 GC：`NOT_RUN`。
- PowerShell 实际执行及 PowerShell AST 解析：`NOT_RUN`；云端没有 `pwsh`。
- 本审阅只读取夹具和冻结生产源码，并写入本说明；未改生产实现、未执行原生 runner。

生产依据固定为 commit `933754b1384eb0bb07e77af3bb841c2828e565fe`，tree `cae7209853c8cb1e0bd8c1b9415406b70ad7a606`。审阅包括三个 AS2 类、TestLoader 模板、PowerShell 包装器，以及现役 focused runner、伤害结算、联弹初始化/更新和运动生命周期代码。

## 本轮发现与修正复核

| 项目 | 初稿问题 | 最终源码复核 |
|---|---|---|
| focused runner 的唯一匹配合同 | 给 `ExpectedTracePatterns` 传入 ROW、RESULT、PERF 的通用行模式。现役 runner 对每个模式要求恰好一次，多行日志会让正常测试必失败 | 已改为唯一 Passed、Failed 和 `[CFN489_SUITE]` 汇总行。现役 runner 仍负责本轮 Start/Complete 的顺序、唯一性、失败哨兵、Compiler 0/0 和 scratch 恢复 |
| 逐行机器回执 | 单独看到 PASS 或第一条身份行，不能检查整个实验块是否混入不同运行的记录或缺少测量 | 包装器限定唯一有序 Start/Complete 之间的块，逐条解析 ROW/RESULT/PERF，检查 schema、suite、run ID、AVM1 backend 和运行时身份一致；RESULT 必须是布尔 true。三类数量须与 SUITE 相等，RESULT 数须等于 Tests Passed，PERF 须恰好 360 条，再归档 `observations.jsonl` |
| `DamageResult.NULL` 的预算 | 初稿把无敌目标的 NULL 结果断言为零预算 | 已改为 `hitCount == 1`、HP 不变、hit 事件一次、旧 hook 零次、护盾零调用，并同步修正离线结算说明 |
| AS2 保留字与类值解析 | `row.case` 存在保留字风险；wildcard 包中的裸类值赋给 `Object` 没有真实编译保证 | 已改为 `row["case"]`；`ChainDetector`、`TargetCacheManager`、`ChainUnitManager`、`DamageCalculator` 的类值均用 FQN。保留的 `DodgeHandler` 有独立明确 import；`Math` 为原生类 |
| 单帧长脚本 | 初稿把约 973 万次几何查询放在同步入口一次执行 | 已拆成 `onEnterFrame` 每帧一个 lane/round。128 靶工作负载每批 8 次重复，较小工作负载每批 64 次。测试帧间隔单列为 harness 指标，不称游戏整帧耗时 |
| 完成回调 | 同步模板原本在 `runAllTests()` 返回后立刻输出 Complete，不能证明异步测试结束 | 模板只输出 Start；成功分支在四组工作负载、18 轮、5 lane 结束并恢复探针后由 `finish()` 输出 Complete。异常路径增加失败断言后收尾；fresh-host 前置拒绝也输出失败终态，不会成为 PASS |
| 自动 group tick 干扰 | 把真实组留到下一帧会受到共享层自动 `onEnterFrame` 更新 | benchmark 启动时只删除夹具隔离世界共享层的自动 tick；实验帧更新由夹具显式调用，性能场景保持固定快照 |
| 多发同帧的出生时刻 | 64 颗场景最初把一个 tick 的新生单元全部放在帧末 | 已按 `step - 1 + fraction` 记录。单元角度来自真实生产生成结果；当前基准 yaw 为零，按 `unit.x - parentDX * fraction` 还原同一新生 X 扰动 |
| 宿主版本标签 | 初稿每行硬编码 `FP20_AVM1`，而没有读取实际 Player 版本 | 已改为 `backend=AVM1`，记录 `System.capabilities.version` 和 `playerType`。包装器仅对实际 major 20 填写 FP20 版本，其他版本明确写 `NOT_FP20` |
| 文件安装与冻结源 | 初稿逐个校验后立即写入，后项预检失败可能留下前项文件 | 已先检查全部四个输入、全部现有目的文件和 BOM，再进行 CreateNew 安装。已有不同内容不覆盖。生产/测试政策路径相对冻结 commit 的差异只允许四条专用测试路径 |
| 类路径、BOM、序列化 | 需要确认新增类真正进入现役 ClassPath，JSON 不能靠 AS3 API 或未转义输出 | 三个类安装到 `scripts/类定义/org/flashNight/dev/`；模板沿用已有联弹 runner 的 include 路径。五个脚本文件均为单份 UTF-8 BOM。JSON 用实例 `LiteJSON.stringifySafe`，没有带引号的 AS2 字面量键 |

NULL 预算依据是 `DamageResult.as` 中 `NULL = new DamageResult()` 及 `reset()` 的 `actualScatterUsed = 1`，再由 `BulletQueueProcessor.as` 的 `settleHit()` 无条件累加，随后才区分 actual hit / NULL。它与 `_raySettleProbe` 提前返回真正 `null` 的几何观察路径不同；后者不会执行伤害或预算累加。这个区别必须保留，不能因“无 HP 损失”把两者合并。

## E1–E4 输入与生产调用核对

| 项目 | 核对内容 | 夹具期望，尚未原生执行 |
|---|---|---|
| E1 | 使用真实 `对象联弹初始化`、`ChainUnitManager.tick()`、碰撞器和 BQP。旋转为 `atan2(7,50)`；旧字段 `xmov=50, ymov=0`；显式运动为 `(50,7)`，ZY 比例 1、偏移 75。每次先 group tick 再 BQP，与离线基线相同 | D4 接触 tick 7、8；D5 为 8；D9 无接触。几何探针明确抑制结算 |
| 初始盒 | 生产纵向对象模板为 `(7,-5,10,10)`，固有半宽高 12.5；最小盒宽实际为 `7 * -2 = -14` | 夹具不手工把 E1 初始盒改为横向的 `(-5,-5,10,10)`，也不把最小盒宽补成正 10 或 25 |
| E2 | 明确先执行一次 `(50,-25)` 位移，再调用纵向更新。base angle 与 rotation 都取 `atan2(-25,50)`；同时直接读取真实空白单元 MC 的 `_x/_y` | 旧单元 local X 为 44.72135955，新单元为 55.90169944；相应 world X 为 40 与 50；实际 MC X 另外断言为 40/50，容差 0.051 像素。它检查 MC 属性确已收到显示坐标，但原生显示桥断开，不能证明宿主视觉一致 |
| E3 | 使用真实 `LinearBulletMovement.bindAimDepth`、`ChainObjectLifecycle.BASIC` 和 BQP 分支。地面目标为 `(150,200)`，剩余 3 帧；无关目标 Z=300，从 Z 门拒绝 | 空窗在 tick 10、出生 5 颗时退场；加入无关目标在 tick 3、出生 2 颗时退场；两者均不得产生伤害或命中事件 |
| E4 局部状态 | 人工设置 `hitCount=12` 和满重叠盒，真实 BQP/DamageManager 结算；左右镜像、输入枚举顺序翻转均覆盖 | 一次完整事务结算 4 段后到 16，严格超过上限 15 才退场；现役次级穿刺仍按 world-X 递增顺序扫描 |
| E4 可达整发 | 另有完整 D4 发射轨迹，靶盒 `[150,50,350,200]`，避免只用人为拼接的 12 点状态 | tick 5–8 每次 4 段；tick 7 达到 12 且存活，tick 8 达到 16 并退场 |

本夹具没有把 `HalfPierceBudget` 续穿合同套到次级穿刺。事件分支测试另外使用生产 `injectHit`，并显式标注 `geometry=BYPASSED_BY_injectHit`。护盾容量和订阅者是测试替身，因此这些测试覆盖结算接口和事件选择，不能证明真实护盾完整生命周期、场景订阅者或资源效果。

## 静态机械检查结果

本次实际执行的是文件字节、清单、模板和文本合同检查：

- `source-manifest.json` 的 40 条归一化源散列全部一致，差异 0；其中 29 条为 runner 的附加 AS 源路径。稀疏检出没有 `scripts/TestLoader/PublishSettings.xml`，该项改从冻结 Git blob 读取并复核，未填造工作区文件。
- 三个 AS2 类、TestLoader 模板和 PowerShell 包装器全部以且仅以一份 `EF BB BF` 开头，UTF-8 解码成功。
- 模板恰有 2 个 `__FOCUSED_RUN_ID__` 占位符，恰有 1 个 suite 调用，模板内没有立即 Complete 输出。
- 三个类声明与安装 FQN 一致；没有 JSON 风格带引号的 AS2 字面量键。
- 最终增量复核了包装器的逐行 JSON 校验、JSONL 导出和 E2 的 MC 属性断言；`evidence/native/native-static-check.json` 记录 57/57 个静态检查通过，且其中五个 payload 散列与本次审阅快照一致。该回执明确不是编译或运行证明。
- 冻结 TestLoader 设置为 AS2、SWF version 15、`PackagePaths=类定义;`、`ScriptStuckDelay=240`。这说明不能把默认 15 秒 watchdog 当成本项目实测阈值；分帧调整仍能避免把全部测量压入一次调用。

审阅快照文件散列：

| 文件 | SHA-256 |
|---|---|
| `CFN489NativeTest.as` | `d3d751eb7922ec877b6a7a0f776ceefbb9fa0c2b7d1c67d51838566ed7b77e92` |
| `CFN489StaticKernel.as` | `e5619b7f091ca1ab24bbf7e13fa3fb77a659fc865e67a8a24a41b4dc49258277` |
| `CFN489SweepKernel.as` | `cb08468cc2bcc0952f9dc6d5ed44e40bda656eb815aa7f58e461eea24fa4a14d` |
| `TestLoader.as.template` | `b61248904d1320a82c16f3b93b946f7d00fc459bb786eabffac27b4dde248746` |
| `run-chain-ballistics-489.ps1` | `55934466ee4ba26b91870dea7494c8671786f0b835d1f18847e702240e80d538` |

散列只绑定本审阅快照；后续修改应重新核对，不得沿用为新文件的编译证据。

## 开发机验收仍须完成的工作

1. 按接手说明在新鲜 focused TestLoader 宿主运行包装器，取得本轮 Compiler 0/0、唯一有序 Start/Complete、零失败、原始 trace 和 receipt。新增类是否被 CS6 正确解析仍以这一步为准。
2. 先看实际 Player 身份。非 FP20 的通过结果只证明该运行时，不升级为 FP20 结论。
3. 看 `E1-D*`、E2/E3/E4 行和六类结算行，不只看汇总 PASS。若期望与生产结果不一致，保留原始现场，复核模型和时序，不改断言迎合结果。
4. 性能只接受本轮实际 kernel 结果：A1/A2 供噪声对照，sweep 索引每次重复包含重建成本，particle reference 为独立逐单元核。legacy/local 返回布尔接触，候选返回单元数，合同差异已在行内说明，不能把速度比直接当整战斗等价替换收益。
5. `native_bridge`、真实显示资产、地图形状、消弹 token 整合、全游戏帧耗时和 GC 均不在本夹具的通过范围。bounce 仅实际调用 `handleBounce` 后检查绑定运动组件，已标 `COMPONENT_PROBE_ONLY`。

包装器默认 `Prepare`，只安装四个专用测试文件；`Run` 委托现役 focused runner。它没有加入新宿主白名单，没有传 `SkipCompile`、`AutoStopReadOnlyPlayer` 或 `OwnedReadOnlyHost`，也不删除锁或不确定 marker。确定性预检在安装前完成，但磁盘故障或并发创建仍可能在安装阶段留下部分新文件；遇到准备失败须检查这四条专用测试路径，不能据“没有 receipt”推断完全没有写入。

夹具面向独立、新鲜 TestLoader VM。虽然会恢复所替换的伤害、缓存、随机数、队列与根对象引用，它也初始化工厂、阵营并断开显示桥；它不提供在正在运行的游戏会话中无损热插拔的合同。

最终交付补记：总审阅将 sweep 核注释中的查询复杂度明确为窗口访问 w 与精查 p≤w；仅注释变化，算法未变。本文散列随之更新，57/57 静态检查与 33,600 次 Node 数值核回执重新生成并仍通过。
