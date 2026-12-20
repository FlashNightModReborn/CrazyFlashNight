# CFN-451-452-PRO-R0R6 云端候选施工报告

> 本文记录 2026-12-15 的冻结候选。后续主线已补齐 Cfx 类，保卫战子图 1 上限改为 12。最新编译结果、对应输入与测试结论以[本地复验](LOCAL_RESULTS.md)为准。

本轮已实际完成调度、容量账本、死亡/卸载生命周期、对话波次事务、关卡 XML、可执行回归和资产源链的候选施工。**尚未原生编译、运行或发布；不能据此关闭 #451/#452。**

- 冻结基线：`0f9229fa13f1777dd849354b5f804e9a22e7989d`，为领取时远端 main HEAD。
- 本地候选分支：`candidate/cfn-451-452-r0r6-20261215`。最终候选 commit/tree、远端写入状态、补丁与文件哈希由交付包 `DELIVERY_IDENTITY.json` 和 `changed-files.json` 记录，避免在提交自身中维护循环身份。
- 主工单：[CFN-451-452-PRO-R0R6](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/451#issuecomment-7735354067)。两张 Issue 独立验收，保持 Open；未合入 main。
- 本地接手：[NATIVE_HANDOFF.md](NATIVE_HANDOFF.md)。配置决策：[stage-spawn-capacity-candidates.md](../../stage-spawn-capacity-candidates.md)。美术闭包：[assets/README.md](assets/README.md)。
- 生产路径及特殊模式边界：[runtime-boundaries.json](runtime-boundaries.json)。

## 1. 最先处理的发布阻断

冻结 Git 的 `tools/asloader-modules.json` 已将以下八个类登记在 boot，但没有相应源码：

`CfxA24Patch`、`CfxBeamLightningPatch`、`CfxBoot`、`CfxRocketTrailPatch`、`CfxSalvoPatch`、`CfxSbcDiag`、`CfxSbcPatch`、`CfxXl2Patch`。

`Sam4Xl2Controller.as` 的现役注释明确记载线上 `asLoaderLogic.swf` 有 MTASC 注入补丁，并仅为 `CfxBoot/CfxXl2Patch` 指出本地原件路径 `D:\cf7-jre-tmp\work\patch\`。其余六个类的位置没有证据。本单没有创建空壳、删除 ownership、修改现役 SWF，也没有把缺源归咎于 sparse checkout。

因此，`build-asloader-modules.py --check` 当前在 `CfxA24Patch` 处失败；普通帧源码 assemble/check 可以通过，但完整三包 root/exclude 生成、CS6 编译及发布资格均未成立。新 `WaveSpawnLedger` 已登记 shared，恢复真实八类源码及匹配的现役注入/构建流程后，仍须正常生成并审阅三包的派生改动。**只找齐同名文件不构成补丁行为保全证明。**

证据：[asloader-source-closure.json](asloader-source-closure.json)。这是冻结基线已有的外部前置，不用新增本轮伪实现掩盖。

## 2. 实际实现与架构裁决

### 2.1 快速调度活性

保留 `WaveSpawnWheel` 的现役时间轮结构和成功路径 LIFO。原队尾 `spawn=false` 会在每拍五次预算中反复阻塞同一项；现在失败项让出快速栈，复用原 wrapper 进入 intrusive FIFO。失败不扣剩余 quantity，不增加 spawnOrdinal，不克隆新任务。

- 首次拒绝后等待 30 个**有效 minHeapTick**，暂停不推进这个时钟。
- 到期重试在持续有新快速任务时仍保留每拍一次机会；前面有 B 个重试节点时，下一次尝试上界为 `30+B` 个有效快拍。
- 快速路径每拍最多五次尝试，空闲快速栈可把剩余预算用于到期重试；不把阻塞洪峰移入普通槽或长延迟槽。
- 队列插入、摘除与判定为 O(1)，复用 wrapper，额外空间 O(受阻任务数)。普通/长延迟槽保留原有调度合同；“五次”不是对历史所有槽路径总工作量的虚假新保证。
- clear/init、场景替换和同步回调用 ordinary identity 隔离；事件退订、无效调度配置、同栈暂停后的槽游标与子步续跑同步收口。

旧波次未消费有限任务继续依既有跨波语义调度；终态 clear 仍取消剩余任务。没有引入永久补员或强制跨波清场。

### 2.2 容量登记与身份

新增 `WaveSpawnLedger`，复用现役 `StageReturnFlow.worldIdentity`，不新增世界生命周期或暂停权威。每个普通波次来源在**登记配额时**取得 source 身份；每次已准入生成只有一个普通对象 ticket。预约覆盖 loader 同步重入，真实生成成功且 world、generation、父级、同名绑定和 ticket 都匹配后才 commit。

普通波次计数真值位于普通 source 对象：`hostileAlive / allyAlive / hostileTotal`。原 MovieClip 中文字段保留为兼容投影。这样，旧素材即使残留裸减投影，也不能再通过双减破坏普通波次清场条件。未被账本接管的竞技场等自管来源继续读原计数，包括合法的负数协议；不因读取或未登记单位死亡而被自动接管。

固定坐标、侧边/方向出生线和数字点均在 clone 前判定；共享友军 cap 与局部同阵营 `QuantityMax` 同时成立。参数覆盖后的阵营只在准入时确定，后续改变 `是否为敌人` 或产生源字符串不转移占用。无票剧情演员、主角、佣兵和独立召唤不能扣普通波次配额。

正常死亡、存活卸载、业务退役但保留显示、重复 callback 统一幂等释放。失败生成用 `abortBirth` 取消 reservation，只移除仍由该未提交 ticket 持有的 body，不能误删同名新实例。Noah 的数量闸是唯一明确标注的可重试 loader 拒绝；缺 linkage、初始化抛错、无效配置走现役失败路径，不无限吞掉或重试有效配额。

### 2.3 死亡、退役和变身

共享敌人模板和玩家模板把死亡业务幂等标志 `__deathFinalized` 与 `已加经验值` 分开。已有经验不再阻断非玩家单位的容量释放或组件退役；主角原死亡/复活合同保留。容量释放不以伪造 XP 标志实现。

`StaticDeinitializer` 在入口认领退役，死亡 fallback 受当前 world/ledger、有效 ticket 和实际 HP 条件保护。对两个共享模板使用已有 noCorpse/remainMovie 选项；未知 legacy 死亡函数仍保留 XP 门禁及无参数调用合同。死亡回调、UnitRemoved、buff 销毁和贴尸之后检查 depthOwner/ticket，阻止旧调用栈继续清理同名后继。

六个资产中的 `noCount` 变身边界用实际 loader 返回值显式转移同一占用：保安两形态、老头人形、黑白无常、黑龙、方舟兽王。另在 `ArmorBreakZombieController` 的兽化改造僵尸换形完成点补齐第七处交接：后继初始化成功后、旧身体 noCount 退役前转移原票。只改资产六处会遗漏这个 AS2 控制器；旧控制器加新账本的组合反例已源执行证明会遗留清不掉的总数。

初始化时已死亡/业务退役且身份仍有效的后继按终态释放原票；不能靠猜同名 MovieClip 转移。Guard/Elder 生成源、当前 XFL 和 manifest 同批更新。兽化换形改动归 asLoader，未增加独立美术发布目标。竞技标定和军阀动作场景的另两处 noCount 由各自专属来源、record.countReleased 门维护，保留自管合同。

### 2.4 剧情与波次启动事务

`Start` 或 `WaveFinished` 同步事件取得现役 PauseManager 阻塞 lease 后，下一波启动成为绑定 world、stageInfo、generation、前后波次的一次性可撤销事务。暂停时不提前登记下一波配额、打开隐藏门、切换 W/W2 或发布 WaveStarted。开场在尚未启动第一波时也初始化合法恢复驱动，避免等待一个永不运行的 tick。

隐藏门回调中途再次暂停时保存已经登记的配额和下一入口位置；恢复不重复开门或登记。帧子步在有效帧继续，不按 wall-clock 补债。最后一波完成同样等待事务边界。StageManager 的 TimePool/StageRunSession 延续同一有效帧门控。

`NativeDialogueService` 在 finish 和释放 lease 后重新核对 captured world/dispatcher；FollowingEvent、取消、断线回退和旧回调按原有合同处理。非阻塞对白不冻结；其它 lease 未释放不能抢跑。没有裸写暂停标志或强制释放别人的 claim。

`StageEvent.executeEnemy → spawnEnemy` 保留独立剧情生成合同，未被普通自动刷怪 cap/暂停一刀切拦截。全部八个 Dialogue+Enemy 配置保留即时演员布置。三个确有 Dialogue+Finish 风险的收尾改为 FollowingEvent 完成后 Finish。

## 3. 全量普查与生产配置

普查实读冻结输入并验证 281 个输入 blob。241 个 XML 中有 221 个 GameStage、1,013 个 SubStage；CaseSwitch 展开后为 1,042 个子图场景。四档难度和条件分支独立保留，不能相加作为实际并发。

| 项目 | 冻结基线 | 候选 |
|---|---:|---:|
| Enemy 元素 / 展开记录 | 8,286 / 8,379 | 8,285 / 8,378 |
| 含友军文件 / 友军元素 | 36 / 392 | 不变 |
| 含友军子图 | 146（141 波次、5 仅事件） | 不变 |
| 重复普通增援子图 | 17 | 全部逐项裁决 |
| Event | 385 | 388 |
| Dialogue+Enemy | 8 | 8 |
| Dialogue+StageProgress | 4 | 1（保留 ForceFinishWave） |
| FollowingEvent 源 | 16 | 19 |

391/392 条友军不走数字出生点，因此仅新增点级 cap 不足以覆盖现役数据。146 个子图分为：64 个仅演员保留、70 个有限小组保留、5 个仅事件保留、1 个特殊机制交本地专项、6 个实际限容候选。完整逐行决策、各难度、事件拓扑、可达性和未分类原因在交付包 census JSON/CSV 中。

### 六个实际限容子图

`AllyQuantityMax` 为可选严格整数 `0..2147483647`；缺省/0 不限制。`AllyCapacityExempt` 是 Enemy 一级显式布尔，只豁免共享 cap，仍受局部点 cap；InstanceName、NPC、保护 HUD 都不自动豁免。

| 关卡 / 子图 id | 普通友军累计配额 | 保护演员配额 | 候选共享 cap |
|---|---:|---:|---:|
| 摇滚内战 / 2 | 15 | 2 | 6 |
| 堕落城保卫战 / 0 | 9 | 2 | 6 |
| 堕落城保卫战 / 1 | 16 | 2 | 8 |
| 堕落城保卫战 / 3 | 9 | 4 | 6 |
| 堕落城保卫战 / 4 | 7 | 5 | 6 |
| 大学城周边 / 3 | 6 | 1 | 4 |

实际改动为六个 cap、16 个明确保护演员豁免。累计配额不是存活峰值。保卫战 id 1 的八台机器人空投原坐标、Interval 200/2000、Delay 0 和动画参数不变，但 cap 可以推迟实际入场。定时波和最终终态仍可取消未消费任务，因此**XML Quantity 未变不能推出本次游玩实际入场总量或难度未变**；这正是本地需测的平衡风险。

另外三个 XML 改对白收尾 FollowingEvent；关口小道删除一个 Type/spritename 皆缺且 Quantity/Interval/Level 均为 undefined 的确定无效占位。逆变换比较证明其它有效配额、坐标、身份、阵营、台词、时间和难度字段保持。

### 保守裁决与统计边界

- 兵工厂 id 3 有两组各 999 的 NoCount 数字点、各局部 cap 2；简单难度计清场敌方 21。没有把 2,019 总配额当同屏压力并据此改难度。
- 堕落城的骚动为 117 敌方展开记录与 8 个 null 第三方、零友军；不为匹配外部名单而加无作用 cap。
- 213 个索引关卡、1 个教学直载得到源码证据；7 个未索引历史文件保留且逐项说明。字面搜索不能排除动态拼接入口。
- 131 个显式 null、16 个模板 null 保留第三方；123 个未知 Type 均在四个未索引 WIP 文件，不猜兵种修复。
- 五份实际关卡册定义的 717 条波次记录、77 个动态池引用没有友军；源 JSON 与运行 JSON 不重复累计。
- 22 个空波源、23 个隐藏点、3 个计时池定义/6 子图引用均有清单。现役 XML 没找到相邻 Start/WaveFinished 与下一 WaveStarted 双对白碰撞；运行时代码反例成立不等于已在当前配置播放复现。

## 4. 生产资产与上游防复发

当前 RSL 图审读 95 个作者、49 个 ZIP-FLA；30 个作者中 296 组相邻双减法迁移统一幂等桥，涉及 68 个 XFL XML 和 18 个 FLA。复用 #438 的 ZIP 读取/编辑链，只重压缩目标 XML 成员；未改 local records 字节相同，CRC 验证通过。没有改 SWF。

其余外层条件、奖励、贴尸、动画和卸载副作用保持；可审阅文本差异及成员哈希在 [assets/counter-source-patches.diff](assets/counter-source-patches.diff)、[assets/counter-asset-mutations.json](assets/counter-asset-mutations.json)。另六个资产 noCount 变身边界加入容量转移；第七个 AS2 交接归三包。可达可编辑源中已定位裸减写入为零；24 个历史脚本明确排除而非悄悄跳过。

阿蒙 donor 重生成的 273 符号不再产生裸计数写入，但原作者含后续人工编辑，不用整套重新生成覆盖它。蛮蛮 donor 验证 82 符号加 4 工程文件完全相同，仅更新两个输入哈希收据。Guard/Elder 生成源、产物脚本和 manifest 精确对应。

**覆盖限制**：已加载的 `军阀火焰兵.swf` 缺作者源。只读导出 140 action，确认 10 个死亡脚本仍有 20 个裸写；单位注册、关卡展开记录、关卡册和动态池没有已知生成入口。它是 loaded legacy，不武断当成当前波次阻断，也不声称已迁移。未来重新投放前须恢复作者并迁移十组；动态生成仍是静态普查边界。普通波次的内部真值另有真实旧脚本+新卸载组合回归，防止此类投影写入破坏结算。

## 5. 验证证据及实际边界

可复跑主入口：

```sh
python tools/cfn-451-452/run-cloud-checks.py --output <仓外证据目录>
```

返回值：0 表示全部可用门通过，1 表示意外失败，2 表示仍有明确前置阻断。当前 asLoader 缺源应返回 2，不能把它称为全绿。逐门命令、返回值、日志和被测文件哈希在交付包 `evidence/cloud/results.json` 与同目录文件中。

最终整套运行结果为 **22 个门：21 PASS、1 BLOCKED_BASELINE_MISSING_SOURCE、0 意外失败，进程返回 2**。随后只核对交付文档身份和提交后的完整 diff；没有把阻断改标 PASS。

| 证据 | 本轮结果 / 含义 |
|---|---|
| 生产容量/生命周期源执行 | 97 条断言通过；实际 WaveSpawner、root loader、Ledger、两套死亡帧函数、EventCoordinator→StaticDeinitializer、DeathEventComponent |
| 兽化改造僵尸交接源执行 | 20 条通过；实际 controller begin/clock/root loader/finish/死亡退役，覆盖旧控制器与新账本组合反例、正常交接、生成失败和后继初始化中已退役 |
| 生产波次/对话事务源执行 | 50 条断言通过；实际 PauseManager、NativeDialogueService 和调度/事件边界 |
| 生产时间轮源执行 | 9 场景通过；58 条原生配套类断言在源执行环境通过，不等于 native 58/0 |
| 容量冻结基线反例 | 两类反例、3 条断言：attach 失败被计成功、存活卸载容量泄漏 |
| 事务冻结基线反例 | 3 条断言揭示同栈越过对白暂停的旧路径 |
| 调度冻结基线反例 | 60 快拍、300 次同项拒绝、敌军准入 0；候选首拍 1 次拒绝后可准入 3 名敌军 |
| 长期满容量压力 | 500 项、10,000 有效快拍，最多 5 次/快拍；剩余 quota、ordinal、wrapper 身份保持，不占普通/长延迟槽 |
| 配置回归 | 12 项通过；241 XML 语法及新增两字段作者合同校验、分支/模板参数、演员及 XML 逆变换证明；没有声称存在完整关卡语义 schema |
| 资产编辑回归 | 7 项通过；源审计和 33 个发布目标/哈希清单可重跑 |
| native 容量配套类源控制流 | 25 条通过；明确不是原生 MovieClip/AVM1 验证 |
| 现役 StageIntro / game-frame-pause | 既有 Node 源测试通过；4 组入口和 4 类×4,096 暂停序列 |
| 七处变身/生成源边界 | 六处资产加一处 AS2 控制器；生成源/产物保持证明通过，无整套美术重新绘制的宣称 |
| 帧 assemble、BOM/XML、空白、文档门 | 通过；新/改 AS2 均单一 UTF-8 BOM |
| asLoader 完整源生成/校验 | **BLOCKED：冻结基线缺八个 Cfx 类** |
| CS6 / FP20 / 标准入口 / 帧率与难度 | **未运行，未通过，须本地验收** |

生产源在 Node 的可控适配环境执行。调度专项控制 spawn 准入端口以构造满额/成功序列；容量和事务专项执行真实生成、死亡、卸载及对话方法，显示/Host/素材端口被替代，未以手工减计数代替被测生命周期。所有这些证据都不等于 FP20。容量 native fixture 保留生产函数体，显式 `with(this)` 适配时间轴作用域；原生 suite 必须在新 TestLoader 中运行，并恢复替换的 singleton/方法。既有 CF6 playtest fixture 已由原生成器同步最新死亡函数并校验收据，避免留下只换计数一行的陈旧复制。

字节绑定的生成夹具与只读 pcode 通过明确 `.gitattributes` 保留原始换行，避免 Git checkout 改写哈希。仅记录型 `counter-source-patches.diff` 不做源代码缩进校验，因为它包含原文件上下文；实际生产源、XML 和候选完整 diff 继续校验。复用的源执行器只补充 typed catch 参数的类型擦除，使真实破甲控制器可被执行，没有改变生产 catch 逻辑。

`StageMControlRoomTest` 旧七项含手工/mock计数，现保留两个真实合同断言，新增专门 suites 承担完整事务与容量证明；不是维持旧 7/0 表象。旧快速队列“每帧重试五次同项”错误期望退役；旧 suite 的有效 ordinal、源身份、固定槽位和延迟合同迁入新的 58 断言。主 wheel、CF6 fixed-roster、field-repair 三个入口统一；field-repair 同步当前 Turret 122，预期总数为 624（58+122+305+139），仍待原生执行。见 [scheduler-test-retirement.json](scheduler-test-retirement.json)。

## 6. 精确发布闭包

**33 个独立美术输出 + asLoader 三包，共 36 个 SWF 候选目标；本轮没有生成这些二进制。**

美术为 30 个计数作者，加 things5、Codex光头保安素材、Codex老头素材；things4 已包含在前 30。机器表 [assets/art-publish-closure.json](assets/art-publish-closure.json) 列出真实 Author、Target、VerifySwf、PublishSettings、输入哈希和理由。RSL 引用/导出拓扑不变，不要求重编 main 或 things-new；这些有新桥调用的美术必须与三包一起验证，不能单独投放到旧逻辑。

本地顺序是恢复真实缺源和注入合同 → 正常 assemble/build/check → `publish-asloader-modules.ps1 -ForceFull` → 33 个独立 `compile_test.ps1 -Target ... -PublishOnly -VerifySwf ...` → 精确 native suites → 标准入口组合场景。每个目标都要本轮新鲜 Compiler 0/0 和正确产物哈希，不能用 marker 或旧 SWF 充数。可用 [publish-native-candidate.ps1](../../../tools/cfn-451-452/publish-native-candidate.ps1) 默认仅打印计划，显式 `-Publish` 才走候选编译；它不授予正式 runtime promotion。

诊断脚本 [capture-wave-state.as](../../../tools/cfn-451-452/capture-wave-state.as) 默认不进入生产。显式阶段前开启后才有精确托管槽峰值；每秒世界单位抽样只是观测值，不能称全场瞬时峰值。记录 render FPS、有效帧、max frame ms、托管/波次友军、实际世界观测、拒绝/提交/释放、待刷敌军与队列指针；三分钟或身份切换自动停止。详细复测矩阵及回退见本地交接。

## 7. R0–R6 / D1–D9 对照

| 阶段 | 已完成候选/证据 | 外部待办 |
|---|---|---|
| R0 | 最新基线冻结、生产调用链、全量分支/阵营/事件/作者普查、逐项裁决 | 动态拼接入口边界已标注 |
| R1 | 有界退避、公平性、失效回调/暂停续跑、基线软锁反例及压力验证 | FP20 实测 |
| R2 | 两阶段准入、普通对象真值、身份幂等、真实 death/unload/变身与资产源桥 | 原生 MC 时序、真实掉落/贴尸体验 |
| R3 | 可选子图 cap、独立局部 cap、严格 schema、显式演员策略 | 候选数值体验 |
| R4 | 单一 PauseManager 下的可撤销启动/完成事务、有效时钟、旧对话隔离 | Host/FP20/标准入口组合 |
| R5 | 七个生产 XML、六个 cap、16 豁免、三条 FollowingEvent、生产源/配置回归 | 弱装备高难/高存活场景平衡 |
| R6 | 可应用完整候选、原始日志/哈希、精确闭包、双 Issue 回填和本地交接 | 缺源恢复、原生构建/验收；不提前关单 |

| 约束 | 本轮实现 |
|---|---|
| D1 | 保留现役首轮修复和既有 #414/#432 门控；不重写调度器或 Host |
| D2 | cap O(1)，快速重试有界，复用 wrapper，不在生产增加逐帧全世界扫描 |
| D3 | 准入失败不耗配额/ordinal；真实成功才提交；保留 NoCount/MapNoCount/Noah/有限任务 |
| D4 | world/source/ticket/depthOwner 身份；释放及死亡业务分开幂等；七处实际后继转移 |
| D5 | PauseManager 唯一权威；pending 是波次事务状态，不是平行 pause 标志 |
| D6 | 默认不限、显式布尔豁免、保留局部 cap、原坐标和角色身份 |
| D7 | 只改六个有依据的并发候选；其余逐项保留/本地裁决，不换剧情阵营 |
| D8 | 反例执行现役生产源，完整配置/资产哈希；原生未运行明确分层 |
| D9 | baseline/commit/tree/完整二进制补丁可追溯；候选隔离，不合主线、不关闭 Issue |

## 8. Diff 边界与回滚

| 审阅组 | 主要真源 |
|---|---|
| 调度/事务 | WaveSpawnWheel、WaveSpawner、StageManager、NativeDialogueService |
| 容量/生命周期 | 新 WaveSpawnLedger、StageInfo、SceneManager、StaticDeinitializer、两套死亡帧及 root loader |
| 原生资产/生成链 | 86 计数源文件、六处 noCount 变身、Guard/Elder/Manman 真源和 manifest |
| 配置 | 七个关卡 XML、关卡 README、data-schemas、作者校验器/完整裁决 |
| 回归/交接 | 专用源执行及 AS2 native suites、runner/template、发布/诊断脚本、报告/闭包 |

最终 patch 是从冻结 baseline 到候选 tree 的完整 Git binary patch，包含 FLA；不用文本 diff 冒充完整二进制交付。git bundle 提供候选提交身份。应用先在独立检出验证，禁止覆盖正在开发的 main 或真实存档。若要移植到后续 main，逐冲突审阅并重跑源门及原生闭包，不能直接宣称冻结基线证明仍然有效。

回退以部署前同一基线的 **AS2 三包 + 涉及的 33 美术 SWF + 七个 XML** 为原子集合；保留验收证据和独立存档副本，不做破坏性 reset。候选修改均在隔离分支，可弃用分支或对完整候选 commit 做正常 revert；不留下新美术桥配旧 asLoader 的混合版本。

## 9. 两张 Issue 的独立关闭条件

**#451**：容量和生命周期原生回归通过；六个候选及合理排除项有实际关卡证据；满额不饿死敌军、不挡演员，退出/变身释放准确；弱装备高难及高友军存活场景记录帧时间、真实准入量、推进和保护压力，策划确认候选 cap。

**#452**：开场/中途/波间阻塞对白冻住自动刷怪和有效时钟；启动副作用/FollowingEvent 恢复顺序一次且身份正确；非阻塞/叠加暂停、取消/断线/重开/过图、最后一波、HUD/隐藏门与现役过场机制实测无回归。

构建缺源恢复是两者共同的本地前置；源测试通过不能替代它，也不能替代以上独立验收。
