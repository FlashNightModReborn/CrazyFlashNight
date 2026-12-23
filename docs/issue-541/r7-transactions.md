# R7.1：已接受释放、通知与共享冷却

本轮修复了真实 `WeaponSkillInputService.updateUnit → UnitActionIntentService → 玩家释放函数 → XPML → ManualCooldownService` 链中的已接受后漏冷却。生产修改只涉及 XPML 的接受后表现、玩家释放包装、Input 编排，以及 ManualCooldown 的排程与可选表现异常边界。没有恢复 sender wrapper，没有改普通枪、双枪、借枪、炮台业务、共享时间轮或 AS2 执行器。

工单为 [R7 续单](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/541#issuecomment-7979608693)。历史对照分别读取原 PR `2a1f5239c930559e7883c95ef30dea3ab518cbc0` 与无覆盖集成的 `aa68c9e4764379352f8b111c78094ba16caed4da`；后者已包含 main `2065e89fcb9cc604909cf5cbd7c1443b0edd8b40`。本轮原生编译、AVM1 行为、音画和性能均 **NOT_RUN**。

## 1. 真实反例与裁决

工具读取真实物品 XML，由实际 `装载主动战技` 装载 descriptor，再执行真实输入、玩家释放和冷却服务。MovieClip 几何、库存 API、弹体创建出口与原生定时器递送是明示端口；EventBus、调度轮、事务和冷却方法体来自生产源码。

下表是两个冻结版本均复现的原始输入：满匣 5、MP 消耗 0、descriptor CD 3000 ms。四个故障均只注入一次；`WeaponSkill` 一栏计算 publish 尝试，不能当作全部监听器执行成功。

| 情况 | 扣弹/创建端口 | 旧 publish 尝试 | 旧共享 CD 启动 | 候选 publish 尝试 | 候选共享 CD 启动 |
|---|---:|---:|---:|---:|---:|
| 正常 | 5 / 5 | 1 | 1 | 1 | 1 |
| `刷新弹匣数显示` 抛错 | 5 / 5 | 0 | 0 | 1 | 1 |
| 余量查询抛错 | 5 / 5 | 0 | 0 | 1 | 1 |
| 枪壳 `gotoAndStop` 抛错 | 5 / 5 | 0 | 0 | 1 | 1 |
| `WeaponSkill` listener 抛错 | 5 / 5 | 1 | 0 | 1 | 1 |

监听器异常样本使用真实 EventBus 的顺序：抛错监听器先执行时，后面的观察监听器没有收到通知。候选只保证一次 publish 尝试及诊断，不补发，不逐监听器吞错，也不声称其他监听器已执行。四类接受后异常均保留包含原错误的 trace；XPML 表现错误另写入该 cast 的 `presentationError`。

真实冷却状态不再靠事件计数推断。工具读取 `ManualCooldownService.getSnapshot`、计数实际 `startWithCompletion` 的调用和成功返回，并递送其真实后续 callback 直到 ready。当前 `FRAME_MS = 33.33333`，所以 3000 ms 的正式量化结果是 **91 步**，不是 90；本轮没有修改量化或暂停合同。

还有直接证据支持的相邻修复：

- 接受后的 `冷却效果(unit)`、可选 `getCooldownTime` 抛错，旧链均在开始 CD 前中断。
- 启动投影抛错时旧状态已 `ready=false`，却没有下一 tick；非完成帧的投影抛错也会截断后续排程。
- 库存提交回调置换 actor 后，旧玩家包装会通知继任 dispatcher；继任者的 held 标记还可能抑制旧交易 CD，旧 `finally` 可能删除继任 `__skillResourceAttempt`。
- 库存实际写入后，回调把共享 actions 的 `原子释放` 改为 false 再抛错：XPML 的结果仍为 unknown/false，旧玩家包装却重新读取变化后的标志，误报普通成功并发事件、开 CD。这一反例在两个冻结版本均成立。

收口时另以真实 `CooldownWheel.tick/tickAt` 和 `通信_fs_帧计时器.添加冷却任务` 方法体复现了候选的遗漏：只将下一 tick 排在投影之前仍不够。时间轮倒序调用同槽任务，循环结束后才清空槽；投影抛错会让同槽哨兵当帧执行次数为 0、槽内残留 2 项，直到 128 格回绕才执行。真实 `TaurusBattleSkillEffect.finish` 的清理端口抛错也产生同样外溢。原先逐 callback catch 的手动队列不能发现这个问题；新增测试只在整个真实 wheel turn 外观察异常，不替时间轮逐项兜底。

## 2. 生产边界

### XPML 与玩家包装

XPML 的 `committed` 仍只由库存/弹匣 API 的确认结果决定。首发未创建、创建后异常、owner 丢失和迟到取消分别保留真实 emitted 计数；已付款后中断不退款。仅在明确 committed 之后，对枪壳/HUD/UpdateBullet 这段可选表现作局部 catch，并在回调间重新检查旧 owner。

玩家函数在许可前捕获本次选中的 atomic 模式，与已选 release 函数一起定义本次付款/返回合同。回调改写共享 descriptor 不能把旧原子 false 改解释为普通成功。普通非原子技能的既有约定保留：回调正常返回 false 或 undefined 仍视为普通已释放；回调抛错则继续传播，Input 不伪造成功。本轮不补偿普通技能原有的预扣资源。

确认受理后，玩家包装只向捕获的原 dispatcher 尝试一次通知。版本、dispatcher、input identity、正式 world identity 和世界内 actor 映射均须仍匹配。同路径 MovieClip 的 `===` 不是独立证据；普通对象和标量快照用于阻断旧栈触碰继任对象。真实 AVM1 同路径重绑定仍须按原生路线验证。

### Input 编排

现有 result 对象携带本次 owner、actions 和有限非负 descriptor 时长。时长在执行释放前捕获，端口失败只回退到该值，不硬编码 3000，不改未知/拒绝为成功。正数有限端口值仍可覆盖时长；无有效时长维持零时长行为。

旧 transaction 的共享 key 是 `weapon:shared`。确认受理但 owner 已退场时，旧交易仍启动全局 CD；不会使用继任者的 held 字段、MP 刷新或冷却效果。仍存活的同一 actor 的 held 技能继续保留现役“退出时开始完整 CD”合同。Context control 和副武器控制仍走各自分支。

资源反馈 `finally` 只处理捕获的原 attempt token；新 attempt 绝不被结束或恢复成旧对象。旧 owner 消失而字段仍指向原 token 时只清掉旧字段，不向继任者发资源提示。

### ManualCooldown

启动和未到期推进均先登记捕获 generation 的下一 callback，再投影 UI。`syncRenderer` 在没有 renderer 时直接返回；存在投影时才进入局部异常边界，保留原错误 trace，避免中断共享时间轮的其他任务及槽清理。没有自动解绑失败 renderer，也没有新增绑定 epoch/map：瞬态故障后的投影仍可恢复，旧调用抛错不能撤销同步重绑的继任 renderer。

到期时先提交 ready、清空 onEnd 引用，再尝试一次完成回调；只有这个时间轮到期分支隔离完成异常并诊断。显式同步 `reset` 的完成异常仍传播给调用者。真实 wheel 用例验证无 renderer、正式投影与 `gotoAndStop`、连续投影失败、到期投影、重绑、重入 restart 和完成异常；同槽哨兵均按原槽执行，回绕后无重复，旧 generation 不会续排新任务。

这只保护共享调度和冷却权威，不伪造效果清理成功。注入真实 Taurus 的 `unbindSlotRemovalObserver` 异常时，其源码已清空 activeCast，却尚未恢复掉钱率；测试明确记录该部分结果（倍率仍为 2），只证明原异常被诊断、解绑尝试一次、同槽其他任务不再被截断。不重试失败完成回调，不对其副作用做盲目补偿。

不把定时器基础设施任意异常改成“成功”。调度端不可用时原服务仍保持锁定并诊断；这不是本轮证明过的正常 native timer 路径。云端真实 wheel 方法重放仍不等于 AVM1、宿主帧时序或墙钟验收。

## 3. 输入归属、正反例与复跑

当前内容和固定样本分开：当前 XML 分支使用实际容量、经真实装载得到的 MP/CD 做关系判据；异常矩阵给定 5 发、0 MP、3000 ms，属于固定工程样本。作者修改当前合法容量、MP 或 CD 不需要为了这些固定样本维持旧数值。两个历史分支始终读取对应 Git 版本的原 XML 与源码。

```sh
# 当前工作树；不读取历史 Git 对象，适用于 shallow checkout
node tools/issue541/test-r7-transactions.cjs --candidate-only --output tmp/issue541-r7-transactions

# 默认：原 PR、main 集成后施工前、当前候选，以及所有候选负控
node tools/issue541/test-r7-transactions.cjs --output tmp/issue541-r7-transactions-history

# 仅复现两个冻结版本
node tools/issue541/test-r7-transactions.cjs --historical-only --output tmp/issue541-r7-transactions-before

# 相邻现役治理；含真实两炮台 deploy/recall
node tools/test-context-control-lifecycle.js --stage candidate --out tmp/issue541-r7-context
```

候选覆盖拒绝/预检异常、注册失败、unknown 写前/写后、首发零创建与创建后异常、同键重入、切模式/换世界/换 actor、后继 attempt 和 held、raw CD 与 effective-frame salvo 的暂停差异、onEnd/投影/重入 generation、普通技能返回合同、普通长枪、双枪两侧、借枪 context，以及现役原生类的源码重放。

15 个进程内生产源码变异分别撤销接受后表现边界、通知边界、效果边界、unknown 判定、atomic 模式快照、条件性 CD、attempt token、owner 身份、通知 owner、启动排程、推进排程、完成引用清空、descriptor 快照，以及可选投影/到期完成的时间轮异常隔离。最后两例都重新得到“哨兵延迟到 frame 128、旧槽残留 2 项”的真实反例。它们均须被独立行为 oracle 拒绝，不是历史退化，也不改磁盘生产文件。原生准备工具另有陈旧输出拒绝例。

最终默认历史+候选运行通过 **704 条断言 / 25 组 / 15 个生产变异拒绝**；candidate-only 为 **584 条 / 19 组**，另含一个原生准备输出的陈旧性拒绝例。逐组结果和输入 hash 见 [r7-transactions.summary.json](evidence/r7-transactions.summary.json)，完整输出见 [r7-transactions.log](evidence/r7-transactions.log)。两入口的原生类源码重放分别为 standalone `Sam4WeaponsTest 253/253` 和完整玩家包装 `Sam4PlayerAcceptanceTest 264/264`；这些数字仍不是原生执行结果。

相邻 #535 回归为 **148 PASS、3 个既有变异 EXPECTED_FAIL、0 unexpected**，回执见 [r7-context.summary.json](evidence/r7-context.summary.json)。三个预期拒绝分别是恢复历史 base、保留旧 context token、让 context control 发布普通 `WeaponSkill`。它们没有作为候选缺陷被豁免。

## 4. AVM1 成本和验证范围

普通射击热路径没有本轮改动。F 释放冷路径增加有限身份字段/比较、一次 atomic Boolean 快照、可选表现边界的异常处理；复用现有 result 对象和正式 world identity，不增加每帧扫描或新常驻轮询。XPML 只在整次受理后的表现段增加校验，单发循环仍用原任务、回执和模板。ManualCooldown 每 tick 的 callback 分配原本存在；本轮调整排程顺序，并在确有 renderer 的投影内增加 try/catch，到期一次性完成分支另有局部 catch。无 renderer 时不会进入投影 try；没有给共享 wheel 增加 catch、扫描、分配或绑定身份对象。持续故障会逐次保留错误 trace，其额外成本不能宣称为零。

这是源码成本分析，不是 AVM1 指令计数或 FPS 测量。编译体积、AVM1 异常边界代价、GC、长时间 raw/effective 调度交互及低端宿主性能全部 **NOT_RUN**。

## 5. 可执行的原生接续

现役 `Sam4WeaponsTest.runAllTests()` 增加真实 XPML→Input→Manual 用例，独立 release 参数桥只转调 XPML，不冒充玩家通知包装。该入口 trace 明写 `player notification wrapper NOT_RUN`。现役六套 runner 和宿主锁合同保持。

完整入口 `runAcceptanceWithPlayerRelease()` 只读取 `_root.主角函数.释放主动战技`；缺失时写 `NOT_RUN`。正常游戏未必载入测试类，standalone TestLoader 又没有该裸函数，因此不能仅给一个 FQN 当成可达路线。准备工具解决二者共同装载：

```sh
node tools/issue541/prepare-r7-native.cjs --output tmp/issue541-r7-native
node tools/issue541/prepare-r7-native.cjs --output tmp/issue541-r7-native --check
```

工具只写 tmp。它从当前玩家源码逐字提取唯一的实际方法，保留签名、AS2 类型及方法体；把唯一裸类名 `WeaponSkillInputService` 的真实 import 加到临时模板，其他类沿原 FQN。生成单 BOM 模板与 manifest，记录整个玩家文件、方法、原模板和新模板的 SHA-256，以及本次 fixture、ManualCooldown、真实 CooldownWheel 和其两个宏的 focused 输入 hash。该局部清单不是完整发布闭包；现役 sampler 也登记真实 wheel/宏。本轮准备记录见 [r7-native-preparation.json](evidence/r7-native-preparation.json)。模板保留六个 `runAllTests()`、两个 run token，在现役 Complete 前额外调用完整 R7 入口。没有初始化整个玩家时间轴，也没有载入第二份生产 class 图。

在 **Windows 一次性候选 checkout** 中执行下列路线。不要把临时模板复制到正在编辑/运行的生产工作目录；使用现役 host 规程确认 CS6/FP20 没有未知会话。

```powershell
# 此时当前目录必须是一次性候选 checkout；工具仍未编译任何 SWF。
node tools/issue541/prepare-r7-native.cjs --output tmp/issue541-r7-native
node tools/issue541/prepare-r7-native.cjs --output tmp/issue541-r7-native --check

# 审阅 manifest 与临时模板后，替换的是该一次性 checkout 的现役 fixture 模板。
# 先做 --check；安装后模板已扩展，不应再拿它当原模板重复 prepare。
Copy-Item scripts/test-runners/sam4-weapons/TestLoader.as.template tmp/issue541-r7-native/original.template
Copy-Item tmp/issue541-r7-native/TestLoader.as.template scripts/test-runners/sam4-weapons/TestLoader.as.template

# 不用 SkipCompile；沿现役 reviewed cold-host、双锁和 scratch transaction 运行。
powershell -ExecutionPolicy Bypass -File scripts/run-sam4-weapons-tests.ps1 -TimeoutSeconds 900

# 归档本轮 run ID、编译/行为 trace、manifest 与模板后恢复一次性 checkout 的模板。
Copy-Item tmp/issue541-r7-native/original.template scripts/test-runners/sam4-weapons/TestLoader.as.template
```

该 standalone XFL 一次编译同一 class 图，同时拥有测试类和精确原玩家方法。完整 trace 应出现 `exact-player-source … method …`、`scope=actual player release -> XPML -> input -> shared CD` 和额外的零失败 `Sam4PlayerAcceptanceTest` 汇总；缺失完整 trace 不能拿第一轮 standalone 汇总代签。额外入口用独立标签，保留 host 对原六套汇总各恰好一次的约束；返回 false 时临时模板写 `[TEST_FAIL]`，由现役门禁拒绝。完整入口覆盖通知抛错和 atomic 标志变化后的 unknown，不依赖未证实的调试 console。

夹具使用合成 MovieClip/world、独立事件总线/射击轮、库存/创建出口和 CD 回调队列。新增 `[R7_NATIVE_WHEEL]` 用例另外创建真实 `CooldownWheel.createDriven()`，以其 `tick/tickAt` 同槽推进投影/完成故障和哨兵，不在各 callback 外兜底；原生执行时需同时出现该 trace 及零失败汇总。保存并恢复 Manual 的 states、renderers、scheduler、nextGeneration、hudRevision 和 timer wheel/bridge 原引用/值，不推进真实玩家 CD，不写真实库存；源码重放检查原 CD 在恢复后仍可正常完成。原生部分必须另验证真实 MovieClip 路径别名、类链接和异常语义。手动驱动真实时间轮仍不证明 3 秒壁钟/暂停体验，后者须游戏验收。

| 本地检查 | 云端状态 |
|---|---|
| 临时模板生成、逐字来源和陈旧输出拒绝 | PASS |
| 现役原生类两入口的生产源码重放 | PASS；不是 AVM1 |
| CS6 编译与六套 standalone AVM1 夹具 | NOT_RUN |
| 精确玩家方法的完整隔离 AVM1 链 | NOT_RUN；上方路线已准备 |
| 实际游戏输入、同路径重建、投影/事件故障及真实 CD 时间 | NOT_RUN |
| 八武器音画、持续齐射和性能 | NOT_RUN |

所有本地编译只允许产生该一次性 checkout 的测试产物；本轮没有生成、修改、替换或发布生产 SWF。
