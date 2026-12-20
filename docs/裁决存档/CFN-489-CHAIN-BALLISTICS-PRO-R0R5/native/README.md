# CFN-489 原生夹具与开发机接手

当前状态：**CS6 GUI 编译 NOT_RUN；实际 AVM1/FP20 执行 NOT_RUN**。云端仅施工、静态审查和数值核测试。本目录没有生成或修改 SWF，不访问玩家存档，也不启动开发机。

## 文件

|文件|职责|
|---|---|
|`CFN489NativeTest.as`|真实对象模板、组更新、渲染矩阵、BQP、碰撞器、运动、对象生命周期、伤害链与事件分类；E1–E4；分帧原生性能采样|
|`CFN489StaticKernel.as`|同射线静靶 age 区间和严格 birth 二分；独立逐颗绝对时刻参考；零分量/端点/投影金样|
|`CFN489SweepKernel.as`|支持不同单元速度/散射的静靶扫掠 X 索引；复用数组，原地 heap sort、前缀最大右端点、二分窗口，再做同刻 X/(Y−Z)/Z 精查|
|`TestLoader.as.template`|引入真实联弹管理；设置两个 focused 身份占位符；只调用一次 suite；Complete 由异步性能完成回调发出|
|`run-chain-ballistics-489.ps1`|冻结输入检查、只安装四个新测试文件，调用仓内现役 focused runner，收集实际回执|
|`source-manifest.json`|40 项关键冻结输入；源码 SHA-256（仅标准化 CRLF→LF）与原始字节 SHA-256、29 个 AS2 依赖路径|
|`receipt-template.json`|诚实的 NOT_RUN 样例，不是成功回执|

3 个 AS2 类、TestLoader 帧脚本模板、PowerShell 入口均有恰一份 UTF-8 BOM。AS2 不含 AS3 package/int/Vector/JSON 静态 API。

云端可复跑的字节/源码闭包检查（**不会编译或运行 Flash**）：

```bash
python3 native/check_payload.py --repo /path/to/CrazyFlashNight --out /path/to/static-evidence
```

本轮 57/57 静态检查通过。它验证 BOM、类名、模板、冻结源 hash 等，既不是 AS2 编译器，也不是 PowerShell AST 验证器。

## 最短命令

在已阅读该 checkout 当前 `AGENTS.md`、`agentsDoc/testing-guide.md#as2` 与 `scripts/FlashCS6自动化编译.md` 后，在 Windows 开发机使用：

```powershell
powershell -NoProfile -File C:\research\chain489\native\run-chain-ballistics-489.ps1 `
  -Repo C:\dev\CrazyFlashNight -Out C:\research\cfn489-receipts -Mode Prepare

powershell -NoProfile -File C:\research\chain489\native\run-chain-ballistics-489.ps1 `
  -Repo C:\dev\CrazyFlashNight -Out C:\research\cfn489-receipts -Mode Run -TimeoutSeconds 900
```

`Prepare` 只检查并安装测试代码，不编译、不运行；使用 `Run` 才进入现役 CS6 test 目标。wrapper 记录实际 HEAD/tree；对冻结 commit 下 `scripts`、`data/items`、`agentsDoc`、`AGENTS.md` 的差异，只允许本夹具四个测试路径。独立研究包的新增提交可以存在，生产闭包不能悄悄移到新基线。关键源还逐项核对 hash，Git EOL 差异仅按明确的 CRLF→LF 规则处理。源不同则停止，先做新的源码审核/对照，不提供绕过开关。

安装前先验证全部 payload/BOM 和目的文件；已有同 hash 文件可复用，任何不同内容都拒绝覆盖。安装文件用 `CreateNew` 防止竞争覆盖。突然中断仍可能留下先创建的测试文件，不能把 Prepare 报错解释为完全没写；按本目录 payload hash 核对这四条路径即可。它们是供复跑的测试源码，会保留在 checkout，不自动删除他人文件：

```text
scripts/类定义/org/flashNight/dev/CFN489NativeTest.as
scripts/类定义/org/flashNight/dev/CFN489StaticKernel.as
scripts/类定义/org/flashNight/dev/CFN489SweepKernel.as
scripts/test-runners/chain-ballistics-489/TestLoader.as.template
```

wrapper 不改生产源码。真正临时覆盖 `scripts/TestLoader.as` 的事务、原字节恢复、机器/仓库编译锁、真实 CS6 GUI、`-Target test`、新鲜 Compiler `0/0`、本轮 Start/Complete 与行为匹配都由原有 `scripts/test-runners/run-focused-testloader.ps1` 执行。没有 `SkipCompile`，也没有新域未获 allowlist 的 OwnedHost/AutoStop 选项；任何未知 marker/编译状态沿现役恢复规则处理，不删锁、不杀未知进程、不重复盲编译。

## 执行边界

功能夹具使用真实生产入口，但不完整启动游戏：

- 真实：对象模板注册、ChainGroup 初始化/填充、MC 渲染坐标计算、`ChainUnitManager.tick`、BQP 的窗口/Z/宽窄相/结算/回收、`LinearBulletMovement`、`ChainObjectLifecycle`、真实 DamageManager 与 DamageCalculator。
- 可控替身：空白单元 MC（非武器资产）、已排序靶缓存、无墙地图、0 散射定位组、确定闪避状态/伤害波动、容量盾、事件订阅者、伤害数字显示。E1 特别使用现役 `_raySettleProbe` 抑制结算，只采几何。
- E3 保留真实空窗/非空窗分支；E4 保留真实末笔越限，不在 fixture 偷裁 3 段。NULL 保留默认入账 1 段。
- C10 的附伤仅覆盖固定 `固伤`；毒、吸血、击溃、自定义 hitBehavior 和具体怪物/关卡资产不在此包范围。
- bounce probe 直接调用真实 `handleBounce` 再调用已绑定显式运动，证明组件写回边界；不是实际取消区域/token 可达性验证。
- 不调用 native 显示桥、不做玩家输入或场景资产验收、不覆盖真实墙/射程/取消 token 集成、不会给 FP20 身份或整帧性能代签。

## 性能采样怎样运行

功能测试完成后，测试世界的自动 ChainUnitManager 层帧泵被关闭，避免快照被额外推进。专用 MC 每次 `onEnterFrame` 运行一个场景的一条 lane/round；全部完成后才恢复全局绑定、回收测试世界并发出 focused Complete。冻结 TestLoader 的 ScriptStuckDelay=240 秒；分帧用于限制每回调工作量，不能靠 PowerShell 大 timeout 掩盖长脚本问题。

4 场景：空场、散射 7 的 5 单元/8 靶、5 单元/128 靶、64 单元/128 宽靶（最坏扩窗）。每景 18 轮、前 2 轮预热、旋转顺序；五条 lane 为 `baseline_A1`、`baseline_A2`、`local_AABB`、`sweep_index`、`particle_reference`。合计预期 360 条 PERF 行。每条 dense/wide 做 8 次重复、其余做 64 次；索引 lane 每次重复都重建索引，计入 prepare+query 成本。

基线直接调用当前 `PolygonCollider.checkCollision` 并保留源宽相筛选；局部对照是完整 AABB 布尔接触；候选走实际 heap 索引与精查；参考逐颗计算。输入出生计划/实际生成角度/出生扰动/靶来自同一场景；一次更新多发按云端声明的 `step−1+(sub+1)/count` 参考时刻分布。当前几何的布尔接触和候选逐颗数本来允许不同，因此 checksum 不能当成四方案相等合同；sweep 与独立参考在功能断言中必须完全一致。

**这只是几何核原生基准。** 靶/collider/数组已预分配；记录实际窄相调用、索引候选、排序比较、getTimer 耗时与独立测试回调间隔，不覆盖整游戏组数、场景渲染、nativebridge、全局缓存、GC 或帧积压。A/A 先估算计时噪声；零毫秒样本要明确计时分辨率，不能套用 Python 倍率。`harness_frame_gap_ms` 不是游戏整帧耗时。

## 机器可读 trace 与回执

完整块：

```text
FocusedTestRunId chain-ballistics-489 Start: <32 lowercase hex>
[CFN489_ROW] {"schema":1,"run_id":"...",...}
[CFN489_RESULT] {"schema":1,"run_id":"...","name":"...","passed":true,...}
[CFN489_PERF] {"schema":1,"run_id":"...","lane":"sweep_index",...}
CFN489NativeTest Tests Passed: <positive count>
CFN489NativeTest Tests Failed: 0
[CFN489_SUITE] rows=<n> results=<n> perf=360
FocusedTestRunId chain-ballistics-489 Complete: <same run id>
```

所有 JSON 行都有 `schema=1`、`run_id`、`suite=CFN489NativeTest`、`case`、`backend=AVM1`、真实 `runtime_version=System.capabilities.version` 与 `player_type`。ROW 按用例带出生/待发、父弹移动前后、first_reject、段数、HP、事件/钩子/盾、hitCount、取消/退场字段。未覆盖的源路径明确写 NOT_TESTED/UNOBSERVED；不凭近似推断结果补字段。

focused runner 对每条 ExpectedTracePatterns 要求**恰好匹配一次**，因此只使用唯一 Passed、Failed、SUITE 汇总，不能给每帧 ROW/PERF 模式当唯一断言。父工具解析时仍应检查同一 run_id 的单一完整块、每条 RESULT、摘要计数及性能样本完整性。

每次 wrapper 在输出目录新建唯一目录，包含 `receipt.json`、`runner-output.txt`、通过身份/计数验证的 `observations.jsonl` 与三个原始文件副本：`flashlog.txt`、`compile_output.txt`、`compiler_errors.txt`，附原始文件 SHA-256 与源文件时间。逐条校验 JSON 的 schema/suite/run_id/runtime，所有 RESULT 必须通过，ROW/RESULT/PERF 数与唯一汇总一致，PERF 必须为 360 条。`runner-output.txt` 是控制台输出，不是行为 trace。失败可拷出现场文件，但状态为 UNKNOWN_OR_FAILED，不能把旧文件当通过。

真实运行时版本若不匹配 `20,`，回执 `fp20_version` 明写 `NOT_FP20: ...`。CS6 内置 TestMovie 不自动证明使用独立 FP20；未观察到准确版本前必须保留资格缺口。

## 本轮未执行项

CS6 编译、AVM1 行为断言、FP20 宿主身份、原生 A/A/A/B 五 lane 采样、显示桥、真实地图薄墙/超程/取消/反弹整合、游戏帧 P50/P95/P99、GC、玩家场景验收：全部 **NOT_RUN**。只做源码静态检查不会将上述项目升级。
