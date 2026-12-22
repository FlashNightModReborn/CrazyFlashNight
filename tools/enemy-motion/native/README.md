# CFN-521 原生夹具与定向观测

这些入口准备并校验真实 CS6 / Flash Player 20 输入。离线自检不运行 AVM1。本机结果见 [本机记录](../../../docs/reports/CFN-521/LOCAL_VALIDATION.md)。`EnemyMotionTest` 的 47 个断言是待执行合同，不是 44 项已通过结果。

## 三个入口的边界

| Mode | 实际执行的实现 | 可回答的问题 | 不能代签的项目 |
| --- | --- | --- | --- |
| `contract` | 当前候选 GTM | 真实 MC 同名重绑、plain owner、原生 hitTest、ZX/XZ、拒绝不部分提交、实际深度管理器、实际 wheel/culling、observer 清理 | things5 作者时间轴接线、生产可达性、完整战斗旅程 |
| `performance` | 当前候选 GTM | 单 actor 的 1/8/32 次请求同步批次；120 个计时样本和实际 hitTest 调用量 | 旧/A1/候选比较、多 actor 整帧 P50/P95/P99、GC、性能验收 |
| `integration` | 冻结旧版 / 共享 A1 local-guard / 当前候选，各有不同的 11 段实际 AS2 输入 | 为真实 things5 工程产生隔离诊断 overlay，记录作者帧或旧 load 最外层进入/退出、实际更新、bounds、depth、发射/结算身份 | 仅 prepare 或仅解析 trace 不能证明编译、实际资源加载、合法动作寿命、关卡完成 |

`contract` / `performance` 只接受 `--variant candidate`。`integration --variant local-guard` 直接调用 `../local-minimum.cjs` 的 `buildLocalMinimumBody`，保留冻结旧 load 与原包装器/Mover 写入链；它是最小守卫反事实，仍可能穿内墙或部分提交，不是完整安全候选。

## 离线准备与自检

在仓库根目录运行：

```powershell
node tools/enemy-motion/native/test-tools.cjs
node tools/enemy-motion/native/prepare.cjs --mode contract --seed 521
node tools/enemy-motion/native/verify.cjs --manifest <输出的-native-input.json> --inputs-only true
```

每次准备都生成新 run-id，并拒绝覆盖已有目录。输出限制在 `tmp/enemy-motion-native/<run-id>/`。清单绑定全部已 checkout 的 AS2 源码/宏、现役编译与恢复入口、本目录工具、P0 清单、共享 A1 转换器及 canonical TestLoader 输入；临时 loader、XFL、overlay 和 observer bootstrap 另存精确 SHA-256。运行前后任何已绑定输入改变都应重新 prepare，不能复用旧结果。

准备器从 scripts/macros 和 BulletComponent/macros 复制相对 include，逐项记录摘要。冲突会中断准备。

准备器生成独立 **1024×576、30 fps** 的临时 TestLoader XFL，并将其 SWF 输出与 classpath 指到明确路径。现役 `scripts/TestLoader/`、production XFL 和 resident `scripts/TestLoader.as` 不由准备器改写。唯一被聚焦运行器临时占用的 scratch loader 由现役事务协议备份并逐字节恢复。

没有 trace 或 execution receipt 时，`verify.cjs` 输出 `NOT_RUN`，进程退出码为 `2`。`--inputs-only true` 的 `OFFLINE_VALIDATED` 只表示输入一致，不表示原生成功。

## 在已授权 Windows 开发机运行合同

```powershell
powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File scripts/run-enemy-motion-contract-tests.ps1 -Mode contract -PrepareOnly
powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File scripts/run-enemy-motion-contract-tests.ps1 -Mode contract
```

第二条命令会新建独立 run-id，再进入已有 `run-focused-testloader.ps1`。它复用机器/仓库互斥锁、scratch transaction、编译健康门、fresh trace、异步 suite 完成回执和恢复流程；没有新增 Host 停止豁免，不删除已有 lock/marker，不把 ASO 32K 重试当成功。开发机需已有真实 CS6、FP20 和项目规定的编译环境。

结果目录保留：

- `native-input.json`：精确输入、矩阵、run-id、输入摘要、临时编译目标。
- `TestLoader.as.template`、`contract-xfl/`：本次隔离编译输入。
- `TestLoader.swf`、`flashlog.txt`、`compiler_errors.txt`、`compile_output.txt`：fresh 编译/运行原件。
- `execution-receipt.json`：focused GUID、时间戳、artifact 哈希、scratch 恢复回执。
- `native-result.json`：严格验收或失败原因。

解析器要求唯一有序 focused Start/Complete、匹配的 run-id/输入摘要、FP20 版本、1024×576 viewport、SWF 30 fps、SWF 中本次身份字节、fresh 0/0 编译、47 个唯一成功断言、清理成功和有序终态。缺项、重复、混入旧 run、错误 sentinel 或输入漂移都不能通过。CS6 自带的 TestMovie 可能是 11.2，单独记录它的断言结果。要核对 FP20，需让项目自带的独立播放器实际载入本次 TestLoader.swf，保留两次运行的独立证据。

### 原生合同中的关键区分

- 同名 target 重建继续拒绝；主动切换到不同名称的当前目标允许。真实 MC 路径重绑以独立 UID/ordinary owner 断言，不能靠旧 MC 引用看似未变。
- 在真实 native `hitTest` 第三次采样中注入 target 替换、动作取消/重开、collision revision 改变、同名碰撞层替换，检查写入前复验；受击期间独立 `_y` 改动必须保留。
- ZX/XZ 使用相反几何反例；2.5px 薄墙覆盖多个相位。更薄于采样间距的墙不在离散路径保证内。
- 深度负控通过夹具中的原生 `MovieClip.prototype.swapDepths` 制造失配，只证明观察器能区分 owner/ledger/真实 depth/hook，不能证明线上能走到该旁路，也不改深度系统。
- culling 使用现役 `UnitUpdateWheel` 和实际 culling 函数。新入轮单位的第 3 次 culling 发生在第 12 个实际 `onEnterFrame`，不是 3 个渲染帧。出画负控的 `Xmax = Stage.width + 600`，因此 `Stage.width + 200` 的根落点仍合法；巨大嵌套视觉 bounds 与非法根坐标分别观察。
- 变身合同是同路径 actor 重建模型。真正的普通怪兽变身时间轴仍需 integration 证据。

## 为真实资产准备三个变体

```powershell
node tools/enemy-motion/native/prepare.cjs --mode integration --variant baseline --seed 521 --actor <实际actor实例名> --materialize-xfl true
node tools/enemy-motion/native/prepare.cjs --mode integration --variant local-guard --seed 521 --actor <同一摆位actor实例名> --materialize-xfl true
node tools/enemy-motion/native/prepare.cjs --mode integration --variant candidate --seed 521 --actor <同一摆位actor实例名> --materialize-xfl true
```

4 个元件、11 个 consumer 以 `P0_MANIFEST.json` 的冻结/current 哈希和实际 XML frame/layer 定位。每段旧 load 或候选帧脚本的**整个原始 body 外面**插 `raw-entry` / `try...finally raw-exit`，因此候选 API 的早拒绝也有记录。不会只采帧末而漏掉第一次异常。

`--materialize-xfl true` 将 things5 工程复制到本次目录并替换 4 个诊断 XML，输出 `enemy-motion-things5.swf`；不写生产工程。缺失 LIBRARY Include、bitmap/sound/video bin、`.xfl` 或 PublishSettings 会在 `xfl.missing` 列出并标 `BLOCKED_MISSING_XFL_INPUTS`。完整 checkout 之后重做 prepare。准备成功仍不表示 CS6 已编译。

`observer-start.as` / `observer-stop.as` 是显式诊断 bootstrap，状态为 `PREPARED_NOT_APPLIED`。它们要求已存在的、隔离 `cf7_agent_` 存档和 `_root._agentHarnessActive`，按给定实例名挂一个 observer；没有添加 Host RPC，也不会扫描敌人或自行启动会话。必须在遵守 `tools/cf7-agent/README.md` 的已验证诊断 candidate 中显式接入 bootstrap，并确保实际承载 GTM/CMT 的 SWF 使用当前代码且保留 trace。单独编译 things5 不会自动更新 class owner SWF。不要把未应用 bootstrap 的空 trace 当通过。

观察器默认关闭，无定时器/全场扫描。启用后只包装指定 actor 的 `dispatcher.publish`，记录真正的 `UpdateEventComponent` 调用，并暂时包装两个发射入口（包含虎 a1 的旧 `子弹区域shoot`）。发射前固化 world/actor/action UID、普通 owner 的独立诊断代号、目标身份、位置和帧；结算记录该旧身份及**另列的当前 shooter 身份**。同名重建不会用命中时读取的 shooter 冒充发射者。发射元数据仅同步装饰原 props 的空 `motionEvidence`，在 `finally` 恢复；已有 evidence 不覆盖。多弹返回只记 returned instance，不能由此宣称收集了全部弹丸。

最多记录 512 行，到上限或 sink 出错即卸载。卸载只在函数仍是本 wrapper 时恢复，原先继承的 `publish` 用 `delete` 恢复，避免留下 own shadow。显式 stop 输出清理回执；函数被别人替换则报告冲突，不能强行覆盖。

```powershell
node tools/enemy-motion/native/read-observations.cjs --manifest <对应integration清单> --trace <fresh诊断trace> --out <本次目录/observations.json>
```

解析器核对输入、行身份、连续序号、11 处脚本配对覆盖、发射/结算身份一致及清理回执。输出最多为 `OBSERVATIONS_PARSED_NOT_QUALIFIED`。它不伪造 Host 旅程或 native 验收。0 行输出仍是 `NOT_RUN`。

### 旧版延迟回调与候选接线

CS6 实测子剪辑首次回调可读到重入后的父动作。候选在所属 DOMFrame 直接发起请求，按当前帧和该动作已消费的帧检查。旧版 load 仅留作对照。

初稿的 11 个 placed child 通过 load 读取当时的 `_parent.enemyMotionOwner`。复核时应同时检查编译产物和真实播放。

1. 核对首帧 `begin` 与首次直接调用的先后，确认子剪辑无旧追踪回调。旧/新动作的首个 raw-entry 分别记录 actionUID、ownerGeneration、active/current、inner/outer frame。
2. 同帧退场再入、旧 child 迟到 load，以及同名 man/actor 重建；旧 child 不能借当前新 owner 执行合法位移。仅显式给 API 传旧 owner 的用例不能证明这一点。
3. 真实普通怪兽变身与新身份的伤害归属，发射前旧身份到命中回执的连贯链；实际虎 a1 的旧发射入口也必须出现。
4. 在同一摆位/输入重放中观察首次越界、bounds/可见性变化、AI 更新、攻击/受击/取消，再走到战斗完成；记录动作损伤、次数与节奏是否改变。观察器本身不驱动这些事件，也没有执行这些旅程。

若后续编辑重新引入异步追踪回调，须重新验证放置时的身份以及同一帧退场再入。

## 性能运行与后续比较

```powershell
powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File scripts/run-enemy-motion-contract-tests.ps1 -Mode performance
```

这是 candidate-only 的同步微测：30 批预热，三个请求密度各 120 样本，单 actor/单动作 owner，返回 P50/P95/P99 和 hitTest 次数。毫秒计时器、单帧批处理不适合解释亚毫秒差异。超过 100ms/批或 5000ms 总预算立即失败终止；不是性能放行阈值。报告明确 `wholeFrameMeasured:false`、`gcMeasured:false`，解析状态是 `MEASURED`，性能资格仍为 `NOT_RUN`。

工单要求的旧版 / A1 / 候选同输入原生比较应使用上面的三个真实资产变体：分别做候选对旧版、候选对 A1 的 A/B/B/A；固定场景、seed、触发次数和预热，关闭 observer 后测量，保留各次不可变资源清单、fresh trace、实际工作量和整帧样本。需补多单位 P50/P95/P99、GC/长尾、命中数/伤害/节奏与战斗完成结果。这个比较驱动和结果没有由本入口冒充执行，当前为 `NOT_RUN`。

## 文件与状态

- `prepare.cjs` / `loader-xfl.cjs` / `overlay.cjs`：新 run-id、输入清单、独立 loader、3 种真实 overlay。
- `verify.cjs`：离线输入和原生合同回执的严格验收。
- `read-observations.cjs`：定向 integration trace 的保守解析，不签旅程。
- `test-tools.cjs`：合成解析器反例、真实 P0 XML 定位/变体与生成 loader 自检。
- `matrix.json`：47 个原生合同 ID、3 个微测 case、明确未签项目。
- `scripts/run-enemy-motion-contract-tests.ps1`：现役 focused runner 的隔离入口。
- `EnemyMotionTest.as` / `CombatMotionTelemetry.as`：真实 AVM1 夹具及默认关闭诊断。

没有 native receipt 的任何准备/自检成功，都不能将 `NOT_RUN` 改成 `PASS`。
