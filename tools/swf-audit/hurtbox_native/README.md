# CFN-514 原生观察夹具

这是隔离 E01/E02 的源码生成、FP20 观测收集及 E03 显式探针。云端只生成源码、检查结构和测试工具。
开发机后续复验、适用场景和剩余限制见 [本地验证](../../../docs/reports/CFN-514/LOCAL_VALIDATION.md)。
原生 `PASS` 仅覆盖微型实验，`gameplay_status` 固定为 `NOT_RUN`，不证明事故已修复。

## 云端可执行入口

```bash
python -B tools/swf-audit/hurtbox_native/prepare.py --repo . --run-id offline-review
python -B tools/swf-audit/hurtbox_native/prepare.py --repo . --run-id offline-review --check
python -B -m unittest discover -s tools/swf-audit -p test_hurtbox_native.py -v
```

输出在 `tmp/cfn514-native/<run>/`，`movie/HurtboxOracle.xfl` 是入口。不会生成 SWF。
生成器复用 `legacy-mouse-retirement/native-fixture` 的 XFL helpers 与发布模板；原样复制兽王虎的
`Symbol 22 → Symbol 48` 透明 Graphic/MovieClip 链，并把非均匀缩放留在 `area` 外层实例。
实际调用生产 `AABBCollider.updateFromUnitArea`，只在隔离实验中分配采样对象。
`macros/` 复制生产编译宏，原生产文件只读；manifest 绑定整个可用 AS2 classpath 的输入哈希。

## 本地 B：一次微型编译与 FP20 运行

已有本轮 B 授权、真实 CS6 环境和仓库编译锁入口后，在仓库根执行：

```powershell
powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File tools/swf-audit/hurtbox_native/run-native.ps1
```

可用 `-PlayerPath <已核对的FP20.exe>` 指定播放器；默认根目录 `Adobe Flash Player 20.exe`。
runner 用现役 `scripts/compile_test.ps1 -Target <实验XFL> -PublishOnly -VerifySwf <实验SWF>`，
保留其新鲜 Compiler `0/0`、输出刷新、宿主和锁约束，不调用 main/asLoader 发布。
随后只启动本轮指定的 FP20。collector 仅绑定 `127.0.0.1` 动态端口，仅收当前 run 的文本。
实验 XFL 的 SWF 输出和类路径均相对工程目录的父目录解析。发布结果为 `<run>/HurtboxOracle.swf`。
FP20 通过第二个本机回环端口获取一次该 SWF，服务只接受带本轮 ID 的固定路径。
`served.json` 的 URL、字节数和哈希必须与原生回报及编译文件相符。不得将收件或播放成功计为验收。
采集器限制时间、单条大小、总量和连接数，不执行收到的数据。策略只允许该端口。防火墙和 Flash 信任设置保持不变。
日志收集不依赖 release projector 的 `trace` 开关。网络策略不允许、版本不符、编译失败或缺记录时保留 `INCONCLUSIVE`。

`native-identity.json` 绑定真实 CS6/播放器/SWF/源码 manifest/编译回执路径与 SHA-256，
`native-trace.txt` 保留顺序、getter、矩阵、getRect、缓存及相位原始值，
`native-report.json` 给出完整性和条件结论；`receipt.schema.json` 定义摘要合同。
终端退出码：0 为本轮 E01/E02 通过，2 为观测断言失败，3 为身份或覆盖未闭合。
collector 的 `RECEIVED`、publish marker、编译退出 0 都不是实验 PASS。

E01 对照四种直接时间轴矩阵、四种属性写入、四种 `transform.matrix`、±180/负零和非均匀反射。
矩阵输入与实际分解观测分开：`gemini_timeline_decomposition=REFUTED` 是有效原生结果，不是测试失败。
`timeline_half_turn` 单独记录是否读到半圈旋转。两轴缩放均为正时也可能观察到半圈旋转。
E02 额外核对稳态的实际矩阵、左右朝向、缺失实例和替换身份。缺失输入不能作为反证。
E02 八种状态各四个 tick，四个候选 × 两种外层朝向；保留真实 enterFrame 前后、帧脚本和缓存调用前后顺序。
`missingMan` 原始行为只观测，不预定 undefined 赋值语义。完整清单与所有稳定帧样本进入报告。
`scoped` 的真旋转和退出复位是正控；`retired` 在真实旋转状态保持直立，不能据此直接批准删除生产同步。
微型缓存断言仅证明同次调用返回的边界，真实生产调度相位由 E03 验证。

## E03：已有隔离游戏测试入口上的显式观测

确定的 adapter、可执行 overlay 准备/核对命令、现役 Harness 接线和回滚步骤见 [E03_INTEGRATION.md](E03_INTEGRATION.md)。
`prepare_e03.py` 只生成和检查源副本。隔离接入、原生编译、逐发实战与试玩覆盖范围见 [#514 本地验证](../../../docs/reports/CFN-514/LOCAL_VALIDATION.md)。
一次 observer 构建预声明八个窗口，各用独立 run ID/localhost 端口；窗口按现役 `world_snapshot` 显式 arm，不按 case 重编。

`LiveProbe.as` 是带 BOM 的帧 include。只装入已授权的隔离测试入口；默认不安装任何事件、计时器、RPC 或生产热路径 hook。
它提供 `start(runId, baseline|candidate, caseId, sourceCommit, sink)`、
`sample(unit, phase, observation)` 和 `finish(status, reason)`；`sink` 可接已有测试 trace 通道。
探针只读实际缓存，不调用更新方法补出“正确”结果；记录单位/man/area、世界与普通对象化射弹的独立普通对象 token，
结束时只清理自己持有的 token。身份附加字段只用于这个隔离调试会话。

由本地 agent 在正在调查的真实调用点显式调用 `sample`，例如：

```actionscript
_root.cfn514Live.start("fresh-run-id", "baseline", "tiger-a1-discharge", "实际40位Git提交SHA", undefined);
_root.cfn514Live.sample(target, "after-cache-update", undefined);
// 以下对象的值必须来自真正命中/结算回调；不能按矩形相交补造 hit 或 damage。
_root.cfn514Live.sample(target, "after-hit-and-damage", actualAttackObservation);
_root.cfn514Live.finish("INCONCLUSIVE", "尚缺真实命中与状态退出证据");
```

`actualAttackObservation` 接口：`attackKind/projectileId/sourceZ/muzzleWorldY/observedHit/hpBefore/hpAfter/observedDamage/immunityReason`。
`sourceCommit` 是本次基线或候选的 Git 提交 SHA；资产源码、SWF 与编译器的独立 SHA-256 须按 `live-plan.json` 另存原生回执。
同时传 `movedThisFrame/refreshOwner/refreshObserved`，区分真正触发 area 重采样的 Mover、动画完毕、落地或注册表收集，
不能把普通 TargetCacheUpdater 缓存更新当作已重读 getRect；特别比较放电站桩与移动状态。
未提供字段保留 `undefined`；HP 减少不能单独代签命中来源，命中不能代签实际伤害，缺缓存不能算相等。
`live-plan.json` 给出固定最小旅程、相位及身份字段。将审计新增 A 类按最小触发场景补入同一计划；
不强制为正常资产逐个跑原生，不伪造不可达的被投/倒地能力。E03 真实场景导航、测试槽及标准入口复验沿已有 AgentHarness 合同。

条件修复和关闭证据以任务的 `docs/reports/CFN-514/NATIVE_HANDOFF.md` 为准。全局补偿、全局清零和碰撞器兜底不属于本夹具。
