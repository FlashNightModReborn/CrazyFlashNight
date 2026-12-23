# #541 原生验收交接（全部 NOT_RUN）

本文件交接已写好的候选、原生夹具和实际操作入口。云端没有启动CS6/FP20、占用开发机、修改生产SWF或真实存档。**以下命令留给获得本地施工授权的开发机代理顺序执行；不是本次已执行回执。** 主单保持Open、PR保持Draft，五产物不得与旧模块混搭。

R7 领取 main：`2065e89fcb9cc604909cf5cbd7c1443b0edd8b40`；最终集成复核又纳入 `54d39a1547b590f166e3ea0f9e5d521064959379` 的单一商店增量。R0 的 `18750bf6eb399d6aa5d4b982e82d984c2e31c8ec` 保留为历史对照。候选：`codex/cfn-541-sam4-behavior-20261223`；接续时记录其实际完整HEAD/tree，不把分支名当内容身份。若main前进，先评估交叠，不覆盖并行工作。

## 1. 准入、隔离与回执身份

阅读现役 `AGENTS.md`、`agentsDoc/testing-guide.md`、`scripts/FlashCS6自动化编译.md`、本目录README/领域裁决。使用独立候选checkout和专用测试存档槽，保留冻结完整运行集合、原生版本/机器/配置/图形音频选项、实际加载路径。固定输入、种子、装备/插件、目标HP/盾/难度、地图与前景配置；先做基线A/A噪声校准。

不要手写lease、不删uncertain/scratch marker、不抢已打开未保存文档。现役publisher/focused runner持有仓库和机器级mutex、精确lease、持久scratch备份/恢复；按它们报告的恢复流程处理异常。各命令不能并发占用同一CS6。

在临时验收目录保存：完整HEAD/tree/源hash、编译计划、每次编译Compiler Output、32K重试/失败记录、各阶段SWF的sha256、fresh trace、实际五产物集合/加载证明、八武器视频/音频与数值轨迹。任何失败都保留原始输出；修复后生成新的run ID，不覆盖失败记录。

## 2. 源端复核与可重建性

仓库根执行：

```powershell
python -B -X utf8 tools/issue541/run-cloud-checks.py --candidate-only --output tmp/issue541-local-source
python -B -X utf8 tools/sam4-weapons-assets/build.py --check
python -B -X utf8 tools/issue541/assemble-audio.py --check
python -B -X utf8 tools/issue541/recover-turrets.py
python -B -X utf8 tools/issue541/check-assets-and-fixtures.py
```

源码若被CS6改写导致幂等检查失败，先审查实际差异及当前生成关系。作者可在单一真源修改矩阵、数值与声音，再重建派生源；历史golden不限制这些合法变化。两炮台可编辑依赖、声音WAV/DAT/anchor已落盘，正常发布不依赖旧二进制。需要复现取证时才跑 `recover-turrets.py --recover`，它使用历史Git与FFDec，仅用于历史恢复；不作为每次发布步骤。

## 3. 正式三包与两美术owner

先请求现役编译计划，再成套发布。禁止只编旧asLoaderLogic塞回当前包，也不运行FFDec注入作为交付。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/publish-asloader-modules.ps1 -PlanOnly -ForceFull -TimeoutSeconds 900
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/publish-asloader-modules.ps1 -ForceFull -TimeoutSeconds 900
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/compile_test.ps1 -Target "flashswf/arts/new/Antigravity专用素材/Antigravity专用素材.xfl" -PublishOnly -VerifySwf "flashswf/arts/new/Antigravity专用素材.swf" -TimeoutSeconds 900
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/compile_test.ps1 -Target "flashswf/arts/things/things.xfl" -PublishOnly -VerifySwf "flashswf/arts/things.swf" -TimeoutSeconds 900
```

五产物是 `scripts/asLoader.swf`、`scripts/asLoaderShared.swf`、`scripts/asLoaderLogic.swf`、Antigravity、things。每步要求本轮Compiler `0 errors / 0 warnings`、实际目标刷新、对应输入不漂移、标准module-set/归属回执。若出现ASO32K分支或字节码函数尺寸问题，保存失败与现役重试全过程；不能用旧Output或零exit替代fresh健康证据。

资源发布后按现役美术协议定向刷新本次修改枪壳/炮台图标及装扮派生清单，保留实际烘焙元数据。不要对全仓图标做无关重烘焙。things0、things-new、主SWF、Host/launcher不是本次要求重编的owner；只有实际归属工具证明另有依赖时再评估扩大，不能为恢复包整包回退它们。

五产物静态接口成立、候选生产输入已提交后，在新目录捕获本次上下文，再进行下述原生观察：

```powershell
python -B -X utf8 tools/issue541/check-native-artifacts.py --capture-context tmp/issue541-native/run-001/context.json --run-id local-run-001
```

保留此 `NOT_RUN` 上下文原件；另建 `acceptance.json` 填入本次实际观察，每份观察引用其 `bindingSha256`。输入或产物变化后换新 run ID 重新捕获，不复用旧绑定。准备器本身不填写原生 PASS。

## 4. 原生夹具

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-sam4-weapons-tests.ps1 -TimeoutSeconds 900
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-sam4-sbc-audio-tests.ps1 -TimeoutSeconds 900 -AsyncBehaviorTimeoutSeconds 45
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-shoot-reload-cadence-tests.ps1 -TimeoutSeconds 900
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-weapon-ammo-tests.ps1 -TimeoutSeconds 900
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-context-control-lifecycle-native-tests.ps1 -TimeoutSeconds 900
```

首轮不使用 `-SkipCompile`。第一个runner包含六套：Sam4WeaponsTest、Sam4SbcCannonTest、Sam4Xl2Test、Sam4A24Test、Sam4ProjectileTrailTest、Sam4DisplayLayerTest。每套必须出现本次fresh `N/N passed, 0 failed`，不沿用历史485或离线移植断言数。第二个runner真正加载匹配Antigravity，并在unit和SBC弹体owner分别执行 `SBC541_NATIVE_AUDIO: 7/7 passed, 0 failed`，最终 `Sam4SbcAudioNativeTest: 6/6 passed, 0 failed`；输出并核对前后同一素材SHA。

R7 完整玩家通知链需要额外的隔离模板准备，不能把 standalone 的参数桥当作玩家裸函数已执行：

```powershell
node tools/issue541/prepare-r7-native.cjs --output tmp/issue541-r7-native
node tools/issue541/prepare-r7-native.cjs --output tmp/issue541-r7-native --check
```

按 [r7-transactions.md](r7-transactions.md) 的安装/恢复步骤，在专用测试checkout把生成模板临时放到现役sam4模板路径，再执行同一个 `run-sam4-weapons-tests.ps1`。准备器只逐字提取真实玩家方法并记录hash；不编译、不擦类型、不加载第二份类图。原六套汇总仍各出现一次，额外要求 `Sam4PlayerAcceptanceTest` 的本轮通过汇总、真实玩家源hash行且无 `[TEST_FAIL]`。输入/库存/调度由夹具隔离，结束恢复冷却状态与原模板；真实FP20计时另按性能阶段实测。这条路线目前 **NOT_RUN**。

重点原生反例：同target-path的MovieClip重建后，旧引用/Function不能碰后继；120次Overlay卸载重建不耗尽预约；世界替换、90%/180°/镜像、暂停/恢复；创建后声音异常仍记录已创建轮数；SBC音频resume单位为秒而position是毫秒，按当前实际duration观察，不要求永远为旧800ms；两owner stop互不串音；缺linkage必须明确BLOCKED。R7 另测已接受XPML的HUD/枪壳/通知/冷却投影故障，实际共享冷却须只启动一次并推进到ready，拒绝和unknown不伪造成功。不能用Node对象身份或Sound mock代签。

后三条是现役射击节奏、弹药和上下文控制原生suite（见testing-details的fire-cadence、#535接续），因为本次实际改了共享异常边界。照常保留fresh TestLoader函数尺寸门 `node tools/swf-function-sizes.js scripts/TestLoader.swf --max 60000 --top 15`。如果集中suite触发32K，按现役focused拆分入口治理，不手删测试以通过。

## 5. 八武器正常入口矩阵

从实际XML→装备→控制器→射击/战技入口进入，不直接调控制器代签玩法。下表数值是本轮输入样本；作者改变内容后记录新输入和预期，不把旧5发/100ms/坐标变成永久门槛。涉及佣兵/NPC时仅验证现役支持路径，不凭测试桩假定新增能力。

| 武器 | 冻结输入与观察 | 必须保留/裁决 |
|---|---|---|
| XPML21普通 | 左/右，上下瞄准，走/站，最后一弹、空弹、换装、爆炸 | 真枪口与尾焰唯一bind、爆炸只有一次、弹速/消耗一致 |
| XPML21制导 | 满5发、多目标；逐发移动/变向；首发和后续失败；暂停/换装/过图 | 30Hz正常有效帧0/4/8/11/15；资源与MP/CD一次；receipt区分付款与实际发射；取消不回放 |
| A-24 | 三槽、0/3/5/8/12斩杀、插件、阈值/盾/MISS/非目标、创建前后异常 | 保留来源中的显式 slay=0，不增加任意下限；非法输入沿现役校验/回退；零创建不扣弹；已创建后异常按既有roundCost/perRound规则提交一次；正式穿透规则不回退 |
| XL2普通 | 三槽、双管、末弹、走/站/上下、持键/松开/切枪、暂停 | 按当前XML/装备/射速链核验cadence、耗弹、热量、姿态及起手loop尾音；禁止恢复旧Cfx私有节拍或重复控制器，不限制作者合法选择50ms |
| XL2死亡激光 | Q 切换前后、长按、余 3/2/1/0 弹、增益、穿透、projection 关闭、native fallback、非目标绿色 prism | 本轮默认 100 → 50 → 100 ms。按实际有效帧及提交数核对，切换不清冷却，余 3 弹可发两束。保留正式渲染、每发一次枪口动画、电弧和前景遮挡检查 |
| SBC | 三档/零预算、满蓄自动发射/持续重蓄/松开；墙/地/同目标/盾/真伤/MISS | 7dec合法阶段行为保留；同目标账本；爆炸一次；声音/背负/火衣；碰撞单独签收 |
| 混沌使者 | 标准装备、部署、F回收、HUD/资源、切换/退场、重复boot | #535现役ContextControl/TurretRecall权威不变；图标/枪体frame2正确 |
| 王国毁灭者 | 同上，另录火箭/目标交互 | 现役炮台消费与资源一次；缺源恢复不改变玩法 |

每件武器至少双单位、重复init/dispose、同名世界A→B→A、死亡/失效、迟到任务、100轮进入退出。静默退休与正常业务结束分开观察；最后一次清理不得依赖已取消的tick。普通枪、非目标弹种、其他斩杀消费者作为负控。从未触达Sam4冷路径的普通场景零新增；使用后允许保留1个由世界持有的空Overlay容器及租约，重复进入退出不得增长，本组件无活动驱动/监听，并随所属世界销毁。

## 6. 四项不可跳过的裁决

**SBC 碰撞与贴地**　B 版是本轮唯一试玩配方。记录局部判定尺寸、根缩放、场景中判定宽度和球心离地高度。分别比较平射、抬枪、压枪、正中、擦边、落地滚行、同目标再次相交、多目标及前景物件。区分直接接触计数、额外伤害和爆炸。二档击中不能穿透的普通敌人、武装 JK 或首领时，要单独核对直击扣韧、穿透预算及引爆次数。需要隔离历史 40 与 136 的影响时，可用 `tools/issue541/sbc-collision-compare.py` 生成临时对照，固定其他参数再单独比较爆炸。不从火衣大小推断物理半径。

**Overlay。** identity-plane正例与所有非identity负例配对。弹型数据显式声明 `displayLayer=Overlay` 的普通MC弹可请求挂载；当前三项只是现有消费者，新增合法弹型无需改factory名字链。XPML单位弹维持WorldY。前景门/柱/高墙、ground/world/HUD层、同名重建、嵌套/镜像/旋转区域均录连续片段。非identity回原区是保守回退，不承诺任意仿射顶层等价；不能临时改全局 `gameworld.子弹区域`。

**表现近似与枪壳。** 暖/冷火衣、超过8弹及每帧超过2次冷构建、静态fallback、复位/释放后的作者壳可见性；对比三轮廓缓存和恢复版逐帧噪声。录至少数秒的火焰、火星、耀斑、电弧及收枪/背负，四枪壳包含极近距离/上下瞄准；单帧截图不能签连续手感。

**声音。** 真扬声器/耳机听感，起手/满蓄/roll loop/尾音、pause/resume、换装/死亡/过图立即stop、两owner互不停止、loop接缝和音量。PCM相同只证明样本，不证明Sound域/混音/停止语义。音频fixturePASS也不自动签主观听感。

## 7. 原生性能

同FP20精确版本、硬件、窗口/分辨率、30fps、地图和音画配置；先A/A，再A/B/B/A（A为冻结完整包，B为候选完整包）。每段预热后固定至少1800有效帧，空场/普通枪/单目标Sam4/多武器并发/穿透和SBC过预算各档，至少三轮交换。测试前依据A/A噪声冻结允许退化阈值，不能看候选数据后放宽。

用现役低扰动统计，记录P50/P95/P99、最坏帧、>33.33ms帧数、MC/有效任务/监听/池/渲染提交；真实GC和分配若无可用探针写NOT_MEASURED，不从JS对象计数猜。记录观察器开关配对。普通路径没有新增常驻分配是源码结构判据，try/catch、字符串比较及Sound/矢量缓存的AVM1成本仍由这里判定。

## 8. 载体退役与最终门

在前述十一项原生gate及五项音频字段都有真实证据之前，保持 `QUARANTINED_UNREACHABLE_NATIVE_PENDING`，旧carrier原字节不删。日常 `publication-closure.json` 始终 `nativeStatus=NOT_RUN`，因为源码门本身不执行原生。未选择有效的本轮回执时，`check-native-artifacts.py` 非零BLOCKED属于预期。

全部通过后，以第3节实际捕获的上下文为基础，在同一独立run目录形成新的 `acceptance.json` 版本回执，结构见 `native-acceptance-template.json`：实际源码commit/tree/输入闭包、五产物hash、11项原生和5项声音观察，每项引用对应新鲜日志、录像或音频文件及其hash。记录不得只有PASS字符串，也不覆盖旧回执。删除确切 `sounds/cfx/charge.swf` 是最后的原生接续变更；日常manifest的legacyAudio改为 `RETIRED_AFTER_NATIVE` 并引用小型归档回执的path/hash。

日常门只核对历史退役记录自身及结构，不永久读取所有历史录像，也不把未来源码/SWF与旧hash比较。显式artifact门才校验所选轮的真实证据、源码身份与当前五产物。后续完整版本形成新回执，旧回执保持原样；11+5专项材料是本次迁移资格，不是每次作者改武器都要履行的新审批。`releaseAllowed`始终false。

```powershell
python -B -X utf8 tools/issue541/source-closure.py
python -B -X utf8 tools/issue541/test-publication.py
$receipt = 'tmp/issue541-native/run-001/acceptance.json' # 改为已填真实证据的本轮文件
$receiptHash = (Get-FileHash -Algorithm SHA256 $receipt).Hash.ToLowerInvariant()
python -B -X utf8 tools/issue541/check-native-artifacts.py --acceptance $receipt --acceptance-sha256 $receiptHash --output tmp/issue541-native-accepted.json
```

artifact门还须实际确认：八类不存在，三新类只归shared，四枪壳placement匹配本轮真源，音频anchor与当前PCM一致，SBCarea匹配本轮已选配方，things两炮台四个具名导出各唯一。不能仅填PASS字符串换绿；校验器能拒绝缺失/错配/被改材料，但不能自动证明人类录像未被蓄意伪造。作者对碰撞与音画的选择连同输入版本记录，不新增永久数值或矩阵golden。

## 9. 原子回退

若原生失败，在独立checkout修正局部owner后整套复测，或整体撤回候选提交；源码、data/asset_source_map、生成配置、XFL/WAV、三模块与两美术产物按同一已记录集合回退。不混搭旧asLoaderLogic/新shared或新控制器/旧音频资产。失败阶段保留carrier，不以恢复全局wrapper作为默认长期fallback。真实存档、主线并行专项、发布渠道均不动。

本轮状态表的十一项均NOT_RUN；使用 [native-acceptance-template.json](native-acceptance-template.json) 在独立run目录填真实结果，模板本身不是验收通过证据。

| 原生项目 | R7 云端状态 |
|---|---|
| CS6 三模块重编 | NOT_RUN |
| CS6 Antigravity 重编 | NOT_RUN |
| CS6 things 重编 | NOT_RUN |
| 新鲜五产物 ownership/实际加载闭包 | NOT_RUN |
| 原生 focused AVM1，包括本轮异常冷却夹具 | NOT_RUN |
| 本地 Sound voice 域、停止与暂停恢复 | NOT_RUN |
| 八武器标准入口玩法 | NOT_RUN |
| 八武器连续音画与作者体验 | NOT_RUN |
| SBC 同源碰撞/爆炸 A/B 与作者选择 | NOT_RUN |
| Overlay 与地图前景 | NOT_RUN |
| 原生性能 A/A、A/B/B/A | NOT_RUN |

真实 Windows 路径运行、AVM1 同路径 MovieClip 重建和真实 GC 亦 NOT_RUN；云端路径模型或源码回放不得填写这些项目的 PASS。
