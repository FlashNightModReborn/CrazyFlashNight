# #541：XPML21、A-24 与 XL2 的事务和生命周期裁决

## 交付状态

领取基线是 `18750bf6eb399d6aa5d4b982e82d984c2e31c8ec`。本子范围已写入生产候选、可复跑历史差分与刻意变异负控，并扩展既有原生 `Sam4WeaponsTest` 与 `Sam4Xl2Test`。没有执行 CS6、AVM1、实际游戏或修改 SWF。本文中的 PASS 均限定为源码方法体/显式宿主端口证据；原生和主观音画均为 **NOT_RUN**。

采用现役 `GunLifecycleBinding`、`ShootCore`、`WeaponFireCore`、有效游戏帧及上层战技协议。没有新建通用事务框架。A-24 长枪原有包装与另外两槽的分叉已收敛为同一 prepare/commit 入口；XPML 和 XL2 修复同 reflector 重复初始化及迟到事务归属；XPML 的已付费与实际发射分开回执。Cfx 类的启动闭包退役、渲染与资产施工由整单其他子范围汇总。

## 三方证据与有效行为

差分工具直接从以下 Git 对象读取 AS2 方法体，没有复制一份历史实现当 oracle：

| 身份 | 完整提交 | 本范围用途 |
|---|---|---|
| #462 / PR #472 合入 | `93a94c570c62e90c83c56c76a77727ea154ef7c7` | 正式控制器的基线行为 |
| 恢复首提交 | `91138f409eb14ba09890f13b76e4c67297dc4345` | 实际恢复补丁方法体 |
| 恢复后续提交 | `97abd7f3f5e96d49eb0485c3469dc61ae9096ddb` | 恢复组合状态 |
| 本次冻结 | `18750bf6eb399d6aa5d4b982e82d984c2e31c8ec` | 已含后续合法演进的实际基线 |
| 候选 | 工作树，逐文件 SHA256 记录在回执 | 本次实际修改 |

R0 的盲评预登记由整单隔离先验任务完成。本子范围在已经展开先验后执行独立方法体反证，不冒称自身盲评。固定 RNG seed 为 `0x541`；精确数值、计数、身份比较采用零容差，浮点几何仍由既有领域测试的容差约束。

| 项目 | #462 正式路径 | 恢复 / 冻结的实际结果 | 本次裁决 |
|---|---|---|---|
| XPML 制导齐射 | 五发，在 30fps 有效帧 `[0,4,8,11,15]` | Cfx `q=1` 只捕获并重发首发，总数仍是五；姿态和 RNG 各执行六次 | 保留正式逐发调度与 ±4°；撤去第二次首发改写。**否定“q=1 证明重复五发齐射”** |
| XPML 资源 | 弹匣/弹药包、MP 一次提交，提交后取消不退款 | Cfx 包装不产生本例的第二次库存事务 | 保留既有经济合同；单独报告已提交轮数与实际发射轮数 |
| A-24 斩杀 | 物品/插件/槽位/弹体初始化链决定数值 | 实际 `CfxA24Patch.bindFlight` 把显式 `0/3/5` 全抬到 `8`；`8/12` 不变 | 去掉硬下限；`0/3/5/8/12` 精确值都可到达实际发射链，SBC5 与普通弹负控保留 |
| A-24 发射承接 | 长枪包装、另外两槽 GLB，已有分叉 | 长枪创建端口返回零发时，仍报告 true 并消耗一发 | 三槽统一 GLB receipt：零创建 false / 零扣弹，成功一次消费并回弹 |
| XL2 legacy init | 正式控制器通过 GLB，未提供 `ref.fire` | Cfx init wrapper 可安装，但 attach 因无 `ref.fire` 返回；其 50ms、旧姿态/声音分支未达 | 保留当前 100ms 与双形态；不把不可达旧代码复活为新策划合同 |
| 重复 init | #462 没有同安装幂等保护 | 冻结 XPML 清空 cast 却留旧任务/订阅；XL2 遗失端点引用并把订阅从2增为4 | 同 binding 幂等；新 binding 先退休旧资源；旧 cleanup/cancel/commit 不影响后继 |

同 seed 下恢复补丁与候选的具体偏角可能不同，因为恢复补丁多消耗一次 RNG 并重写首发；差分回执保留实际角度数组。没有把这项 RNG 序列差异隐藏成逐像素相同，也没有新增随机分布或扩大 ±4°。

### 不回滚 #462 之后的合法数值演进

`7dec25f1acabc77ae7a2dad04075d83f9700a5bf` 已在正式架构内引入 A-24 / SBC 分档穿透和命中前投影。本次 `Sam4PierceDetonate` 只改装备初始化以下部分，以下七个方法相对冻结版本逐方法字节内容校验一致：`attachToProps`、`bindFlight`、`canPierceTarget`、`canSbcPierceTarget`、`beforeHit`、`handleHit`、`triggerVanish`。

独立执行的边界包括 A-24 最大六次预算、普通 `20999/21000` 边界、精英 `9100/9101` 边界、巨体/挑战人形 Boss 拒绝、角斗场优先许可、可穿透目标 1.5×、角斗场与不可穿透目标 1×。不恢复 #462 早期“三次/击杀后续行”规则。SBC 共享方法原文保持，完整伤害组合由 SBC 子范围的实际队列/伤害测试继续约束。

## XPML：资源接受与实际发射的两个结果

`_root.主角函数.释放主动战技` 的实际生产源码位于 `scripts/逻辑/单位函数/单位函数_fs_aka_玩家模板迁移.as`。原子战技只在返回 `false` 时拒绝；否则发布一次 `WeaponSkill` 并返回 true。`WeaponSkill` 是现役共享冷却的消费通知。工具从此文件提取并执行原函数体，只有 `ContextControlService.resolve/isCurrent` 的测试场景选择使用显式端口。

所以本次保留 `tryFireSalvo` 的布尔值为“资源/CD 事务已接受”。不能在已扣五发/7MP、之后首发创建失败的情况下改成 false，却又保留不退款，从而隐式改变上层冷却合同。新增 `ref.lastSalvoReceipt` 指向本次 cast 的独立记录：

| 字段 | 含义 |
|---|---|
| `resourceCommitted` | 已完成既有弹药权威的一次资源提交 |
| `resourceOutcome` | `not_attempted/rejected/committed/unknown`；库存方法抛错不冒认零扣除或退款 |
| `mpCommitted` | 对原actor的MP步骤已完成；与库存接受分别记录 |
| `actorRetiredAfterResource` | 库存返回或异常时原actor普通身份已失效，禁止写继任者MP/UI |
| `plannedRounds` | 该提交取得的本轮最大发射数 |
| `emittedRounds` | 正式 Factory 经现役 `shotReceipt.rounds` 报告的实际累计创建数 |
| `rounds` | 复用本receipt承接本发Factory回执；累计时不再猜测sender返回对象、不二次相加 |
| `terminal` | 本 cast 已完成或终止 |
| `reason` | `completed`、`registration_rejected`、`resource_rejected`、`owner_lost`、`mp_changed_after_resource`、`emission_rejected`、`exception`、`cancelled` 或 `disposed` |

首发创建 null、异常或姿态钩子切枪的测试结果：返回 true，弹药/MP 已提交，实际发射0，任务/订阅清空；上层仅发布一次 `WeaponSkill`。登记失败则返回 false、零费用、零发射、不消费该事件。发射第2–5发失败、暂停、切枪/死亡/过图等原有回归继续运行，费用不补偿、不重放。

同 binding 重复 init 保持当前 cast；新 binding 通过捕获的安装身份清旧 cast。序号不再重置，旧取消闭包无法碰巧命中新一轮。同步库存或 sender 回调允许场景重新安装并开始后继 cast；旧栈只完成自己的 receipt，不能清掉后继任务/lock，或把后继剩余4发覆写成5发。此边界有可复跑反例和正例。

### 独立review补出的实际故障

交叉review确认 `ItemUtil.submit` 会同步通知listener，真实写入之后listener仍可能抛错。冻结XPML在库存返回后直接写 `unit.mp`，而AVM1 MovieClip handle可能已指向同路径继任者。以普通identity置换端口复现：新actor设MP91，冻结变为84且刷新新UI一次；候选保持91、UI零写。候选捕获actor的version、dispatcher、registry、name和world；同actor仅换binding仍按已受理交易付款，跨actor则保留旧库存commit事实而明确MP未commit，不发后续弹、不写新actor。真正MC别名的夹具已写入，原生执行仍NOT_RUN。

若库存回调在同actor内消耗了MP，本次不把MP扣成负数、不发未获MP许可的弹：库存受理仍返回true并消费既有CD语义，receipt明确 `mpCommitted=false / mp_changed_after_resource`。若库存抛错，可能已经真实扣除，返回原有失败布尔值并记 `resourceOutcome=unknown`，没有发明退款或自动重提协议。测试实际保留一次库存扣除、MP不变；“未知”不是退款成功。库存listener重入分发frame时，已登记任务在资源步骤尚未结束前也不能抢先出弹。

同时改用真实Factory回执解决“创建之后音效抛错却报告0发”的错误。测试执行实际RootSender、BulletFactory、unitBullet初始化/生命周期，只有声音是抛错端口：已创建1，receipt准确记1，后续任务取消。未把host返回的普通props对象当作生产创建成功证据。

### 共享发射接缝的最小异常清理

另一个冻结反例来自实际 `ShootCore → WeaponFireCore`：sender在零创建处抛错后，弹药/热量均0，但cadence一直busy，同帧及3帧后都不能重试。此问题在原正式XL2已存在，A-24收敛后也必须面对，因而扩大到这两个共享文件的必要异常边界。

- `ShootCore.continuousShoot/continuousShootAs` 在claim后的异常边界退休仍busy的原lane，包括pose/pre-fire回调；已由FireCore提交的lane不会再次discard。清理异常只trace，原异常身份继续向上抛出。
- `WeaponFireCore` 对特殊shot receipt的sender错误先保留错误，再按实际 `rounds` 执行原有临时投影还原与费用协议。零创建不扣费用、释放cadence并重抛；已创建则按原 `roundCost/perRound` 精确一次付费、commit和cadence，再重抛原错误。commit音画自身抛错也不允许同帧免费重试。
- 普通无特殊receipt射击仍遵守既有processShot预扣合同，没有回滚或新增经济规则。异常退出释放lane后可重新接受新尝试；测试保留原失败尝试的预扣1发，不把它伪装成免费失败。

源测试覆盖三槽×A-24/XL2两形态×创建前/后故障、perRound部分创建2发、controller commit异常、普通预扣、显式context入口和pose异常。共享正常路径多了必要的try/catch边界，没有每发新增对象或扫描；AVM1的额外异常边界开销必须计入本地性能门，不能宣称“零额外指令”。

## A-24：统一三槽回执，数据权威不变

候选从长枪移除 `unit.长枪射击` 替换、`ref.originalFire/ref.fire` 与 `__sam4A24` 特例，三槽均调用 `GunLifecycleBinding.configureShot`。prepare 只在当前 binding 与目标弹种上复制本发 payload，附加既有穿透参数；`WeaponFireCore` 负责实际创建回执、扣弹与调用 commit。commit 核对本次 binding 并只执行一次，回弹期限使用有效帧；暂停保留剩余回弹时间。

工具使用真实 `ShootCore` / `WeaponFireCore`，创建成功与失败通过具名宿主端口驱动，验证三槽的零发失败、同帧重试、失效 receipt、非目标弹、sender 和射击函数身份不变。另复用实际 XML → `DressupInitializer` → `ShootInitCore` → `BulletInitializer` → `ExecuteDamageHandle` / shield 的既有 oracle：A-24实际8、插件 max 只合并一次、单位基础属性按现役合同叠加、显式0、SBC5、严格阈值、MISS/NULL/闪避/链命中均保留。

## XL2：保留姿态、热量、双管和完整声音序列

候选没有改变现役默认100ms、死亡激光每发最多2弹且最后1弹可发、双管轮转、热量、枪口投影、移动散射或起手/loop/尾音期限。`prepareShot` 已有 receipt 增加 binding 与 committed 字段，不增加每发包装层；重复 commit 不能再次增热/换管/播放声音。初始化对同 binding 幂等；退役操作捕获原 binding，避免复用 reflector 后误退 successor。

死亡激光渲染路径、前景层和枪火由渲染子范围施工；本范围运行修改后的既有 XL2 完整源码回归，包含实际 BQP 后续段、标准100ms、音效名称/时机、拒绝、暂停、三槽、姿态与晚到回调。声音名称与调用计数可由源码证据确认，真实听感/声段重叠与帧姿态连续性仍待原生验收。

## 竞争路线与维护成本

| 路线 | 可取之处 | 拒绝原因 / 使用条件 |
|---|---|---|
| 本次选择：正式实例路径修缺口 | 三槽复用一个已有回执协议，删除长枪特例；既有数值和声音逻辑不迁走 | 需原生验证 GLB、回弹与生命周期；源码候选已施工 |
| 最小停用 A-24 数值 floor，其余保持 | 改动少，恢复0配置 | 留下 XPML重复init、A24失败扣弹和旧生产旁路，不能满足本工单 |
| 有界装备兼容组件承接遗漏表现 | 若原生确认确有独特且有效的动作/音画，可以局部加入 | 需明确owner、绑定生灭和预算；现有证据不足以重新激活 XL2 50ms或全局 sender 捕获 |

本范围没有扩大 GLB 公共 API，也没有普通枪/普通弹体新增常驻分配。XPML每次 cast 增加一个普通 receipt 对象，每次安装一个局部身份对象；本发Factory计数复用同一receipt，不逐发再分配。仍是每装备最多一个 wheel 节点、2个单位取消订阅。100次循环/500发压力每轮均归零，同安装重复init不额外创建任务/订阅。XL2仍复用一个投影枪口，重复init不丢失旧端点；receipt增加标量/身份字段。A-24长枪移除一次闭包调用和另一套归属恢复代码，但增加目标发射的正式receipt对象，这是换取创建成功才扣弹的必要成本；另外两槽复用原有对象。共享shoot入口的必要异常边界成本另列，不能被分配计数掩盖。

以上是调用/对象/任务结构证据，不是 AVM1 FPS 或帧时提升比例。原生P50/P95/P99、最坏帧、GC和同路径MC别名仍为 NOT_RUN。

## 复跑工具、反例与结果

仓库根：

```sh
node tools/issue541/test-transactions.cjs --output tmp/issue541-transactions
node tools/issue541/test-transactions.cjs --candidate-only --output tmp/issue541-transactions-candidate
node tools/tests/issue462-xpml-a24.cjs --candidate-only
node tools/tests/issue462-xl2.cjs --candidate-only
```

完整模式要求上述 Git 对象存在；candidate-only 不取历史，但仍执行候选的全部身份、事务、数值和5个刻意变异负控。底层复用 `tools/issue462/as2-runtime.cjs` 的真实AS2方法体适配，不是AVM1模拟器；MovieClip变换/创建、库存提交与音频等宿主端口清楚标注。JS对缺失属性的读取不等同AVM1，因此重装测试显式放置空shotBindings字典，不改生产GLB来迁就Node。

五种变异只在隔离VM中修改**已编译的生产方法体**，不写生产文件；oracle独立检查不变量，必须发生 AssertionError 才记录 KILLED：

1. 去掉 XPML同binding init guard：当前cast身份丢失，被保留cast判据杀死。
2. 去掉 XL2 receipt committed guard：同receipt第二次增热/换管，被一次commit判据杀死。
3. 在 A-24实际init方法中断开commit回执：零创建重新报告成功并扣弹，被“false/0弹/0创建”判据杀死。
4. 取消XPML actor incarnation付款guard：旧库存回调扣/刷新继任者，被MP91与UI零写判据杀死。
5. 去掉部分创建后的cadence commit：已经付款的一发能同帧重试，被保持已提交周期判据杀死。

结果与输入hash见 [transactions.summary.json](evidence/transactions.summary.json)、[transactions.log](evidence/transactions.log)；浅克隆模式的独立回执见 [transactions-candidate.summary.json](evidence/transactions-candidate.summary.json)。既有专项原始输出见 [xpml-a24.source.log](evidence/xpml-a24.source.log) 和 [xl2.source.log](evidence/xl2.source.log)。自有断言计数不重复累加被调用的旧 `runA24` 内部断言；通过数只用于定位本轮结果，不代签原生。

本轮完整事务差分为 **664条断言 / 21组**，candidate-only为 **608条 / 15组**；五个刻意变异全部KILLED。旧XPML/A-24源码门116条断言通过，其中原生夹具源码回放 `Sam4WeaponsTest 145/145`、`Sam4A24Test 13/13`。修改后的XL2源码门269条断言通过；其原生测试从本轮trace动态读取75条可移植源码断言与2条未模拟AVM1同路径断言，记录 `75/77 passed, 2 failed`，仍明确 `nativeSuiteRun=false`，不把这两项宿主缺口改成PASS。

### 独立炮台与 #535 / #539 集成

`tools/tests/issue462-production-entry.cjs` 显式装载新增声音/显示协作者的真实方法体，原来六把萨姆武器的 **24条 XML→装备生命周期→控制器路径**继续通过。新增实际 `CfxAncientBoot.main` 调用：两炮台由其各自XML要求的init/cycle/原子部署描述符注册，重复boot不叠watchdog和sender gate，保留无关注册，现役炮台gate透传同一 `shotReceipt`；测试进程没有装载任何退休萨姆类。本轮145条断言通过，见 [production-entry.source.json](evidence/production-entry.source.json)。这不是两炮台原生部署的替代；部署/回收与事件隔离由相邻 #535 方法体门继续验。

`tools/test-context-control-lifecycle.js --stage candidate` 默认改为实际正式无wrapper入口，并校验旧类退休。原有普通释放、参数钉选、同步异常/改sender、五发XPML、两炮台部署/回收、`TurretRecall`与`WeaponSkill`隔离、输入身份/权限及3个原有变异负控均保留。显式选项 `--historical-salvo-ref 18750bf6eb399d6aa5d4b982e82d984c2e31c8ec` 才从Git加载历史wrapper作比较；该模式独立标注，不把旧hook恢复成候选生产依赖。当前模式151个案例：148 PASS、3 EXPECTED_FAIL、0 unexpected。显式重注入历史wrapper的模式为147 PASS、4 EXPECTED_FAIL、0 unexpected；新增一项是旧wrapper吞掉当前正式shotReceipt，被“五发且受创建回执约束”的oracle拒绝。这是重注入负控，不是冻结真实版本退化。当前候选模式不读取历史Git对象，浅克隆可运行。

```sh
node tools/tests/issue462-production-entry.cjs
node tools/test-context-control-lifecycle.js --stage candidate --out tmp/issue541-context-current
node tools/test-context-control-lifecycle.js --stage candidate --historical-salvo-ref 18750bf6eb399d6aa5d4b982e82d984c2e31c8ec --out tmp/issue541-context-historical
```

相邻门的本轮结果/源hash见 [context-current.summary.json](evidence/context-current.summary.json) 与 [context-historical.summary.json](evidence/context-historical.summary.json)。#535的旧wrapper兼容判据没有被删掉或当作候选入口，它以具名历史比较保留；本地默认门只认可当前实际生产结构。

默认的三个 EXPECTED_FAIL 都是预存刻意变异的成功拒绝，不是保留在生产的失败边界：`M1 deliberately restored snapshot must be killed by live-base oracle`、`M2 deliberately retained old token must be killed by successor-identity oracle`、`M3 deliberately published WeaponSkill must be killed by event oracle`。显式重注入的第四项名为 `E3 real XPML21 descriptor copy through historical salvo comparator keeps five effective-frame shots`，标签为 `REINJECTED_RETIRED_WRAPPER_BREAKS_CURRENT_RECEIPT_ASSERTION_NOT_HISTORICAL_VERSION_REGRESSION`。真正的四个历史锚点仍在完整事务工具中得到五发，两个证据不能混用。

## 原生夹具和本地接续

已扩展 `Sam4WeaponsTest.as`：A-24通过GLB prepare/commit测试端口验证包装退休和有效帧回弹；新增 `testSalvoInstallation` 覆盖同binding重复init、原任务清理、旧cleanup/cancel与后继cast；`testSalvoEmissionReceipt` 覆盖首发null、创建后异常时资源/实际发射分账；`testSalvoActorReplacement` 在库存提交中实际删除并同名重建隔离MovieClip，核对继任者MP不变。`Sam4Xl2Test.testEmissionFaults` 使用正式两个Core和显式创建/声音端口，核对零创建异常可重试、部分创建付费且保持cadence、原异常身份保留。它们接入现有统一runner，没有操作玩家真实存档。

| 本地项目 | 本轮状态 | 必须收集的回执 |
|---|---|---|
| 新旧原生测试类CS6编译 | NOT_RUN | 本轮fresh `0 errors / 0 warnings`、无32K重试、候选输入/输出hash |
| `scripts/run-sam4-weapons-tests.ps1` | NOT_RUN | 当前六套各自fresh `0 failed` trace；Sam4Weapons/XL2新增夹具实跑 |
| AVM1同路径MC重建、旧Function晚到、实际unload/GC | NOT_RUN | 新旧binding/MC身份、任务/监听与端点退出记录 |
| XPML满弹/库存包/空弹/佣兵/双单位/移动姿态/暂停/取消 | NOT_RUN | 每发时间、资源与receipt、五次枪口/声音序列；有失败时记录已付与实际数 |
| A-24三槽/插件/显式0/阈值/盾/MISS/穿透 | NOT_RUN | 标准装备到实际弹体与伤害记录，失败创建不扣弹；冻结与候选对照 |
| XL2双管/双形态/三槽/起手loop尾音/末弹/切换 | NOT_RUN | 实际音视频连续片段、每发100ms准入与耗弹轨迹 |
| 三包成套发布与受影响资产重编 | NOT_RUN | 依整单闭包执行标准compile plan、锁协议、artifact-set和归属回执 |
| 同硬件同配置原生性能 | NOT_RUN | 预热、重复且交换顺序，P50/P95/P99/最坏帧及MC/任务/GC，不以Node时长代替 |

共享Core施工后已运行现役 `tools/fire-cadence/consumer-tests.js`，149907条断言通过，见 [cadence-consumers.log](evidence/cadence-consumers.log)。该门执行的是扩散与联弹消费者，不能代替本工具对两个Core的实际方法体异常回归。本地还需 `run-shoot-reload-cadence-tests.ps1` 与 `run-weapon-ammo-tests.ps1` 复核现役公共入口，这两项为NOT_RUN。

本地按现役编译协议依次运行，无 `-SkipCompile` 冒充fresh：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-sam4-weapons-tests.ps1 -TimeoutSeconds 900
```

之后从正常游戏装备/战技入口完成上述场景。公开bool仍表示已接受资源/CD事务，未发出项目必须查看独立receipt，不可只用返回true当“首弹已创建”的签收证据。对三槽或姿态签收失败应修改对应实例消费者；不得恢复全局sender包装补洞。

整体回退按匹配的源码、数据、资产真源及三包/资源SWF集合进行，不混搭历史恢复SWF。此子范围不授权合入或发布，不关闭 #541。
