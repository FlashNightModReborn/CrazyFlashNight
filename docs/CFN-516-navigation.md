# CFN-516：移动执行合同与场景导航候选

工单：`CFN-516-NAVIGATION-PRO-R0R6`，Refs #516。状态：**云端候选及离线证据已交付；CS6、FP20、实际关卡、AVM1 帧时和 GC 均 NOT_RUN。** 原生门未通过前不得合入、发布或据此关单。

## 1. 冻结与证据身份

- 冻结 main：`7dec25f1acabc77ae7a2dad04075d83f9700a5bf`；tree：`86002e46e162730961598399502d3df233e17bb6`。
- 领取期间 main 从派单快照 `386e70a502e2b411c1e43d857feab22da7fbff45` 前进，实际检出与二次远端读一致后固定在上述版本，领取回执已更正。没有继续追 main。
- 原帖快照 `f5a8d59f94c05a964afb8fada93aa70bace48e8c`、派单快照与冻结版的 UnitAI、Mover、Navigation、mercenary-ai-sim 相关源树没有差异。这不证明玩家现场包的字节身份。
- 原视频 SHA256：`672389de00785b9d4842235664c20ca38fea5e8f17abb175cb89d1fc3c0bbc58`，7.100 秒、1800×1014、20fps；与附件 manifest 一致。录像和关键帧支持“医务室存在持续行走动画/移动异常”的现象，不能独立确定某 NPC 的 AI 状态、输入、运行包或唯一源码根因。
- 独立审计先固定了意图残留、物理拒绝、时钟/输入覆盖、身份、空间域、暂停/接管六类竞争解释，再读源码。根代理继承工单先验，不宣称其自身盲审。Gemini 文本为静态先验，不是运行证据。

完整预测、输入哈希、录像、原模拟器日志、架构工具和反例随 Issue 的外部证据包交付；生产仓库保留维护入口与可持续回归，避免重复归档大型研究数据。

## 2. 裁决：短路径 + 真实执行反馈 + 有预算 A*

采用 B：可执行短路径优先；失败才惰性建图和分片 A*。保留已有效的 AStarGrid 堆和搜索主体，补齐初始化、dirty 清理、回溯、坐标转换和发布前验证的预算边界。

没有默认建设距离场，也没有将 Hero 的 MovementResolver 扩成所有消费者的策略。理由是实际规模和反例，而不是算法偏好：

| 独立原型矩阵 | A 廉价局部 | B 短路径+A* | C 反向场 | D 按共享人数切换 |
|---|---:|---:|---:|---:|
| 主矩阵安全规划（每种3738请求） | 3132 | 3738 | 3738 | 3738 |
| 留出seed9031（每种840请求） | 686 | 840 | 840 | 840 |

主矩阵共840组合、14952次执行；留出112组合、3360次执行。这里是几何规划原型，不能称为当前生产链到达率。A 首版反复长程探测构成不公平成本，已修正并保留原结果；修正后采样从6363247降至1798418，成功数3150降至3132。

U图同目标1/4/12/48请求，A*展开97/409/1548/5385，反向场每组770；异目标48请求则916对5390。共享场对足够多、稳定、受阻的同目标请求有价值；“4个人同目标就建场”会在部分输入反而更贵。

配置普查实际解析245份冻结XML：340个Environment、94项显式Collision，15px格数min/P50/P95/max为78/2415/4959/9000。医务室550×234、592格、2多边形8顶点；MercBudget公式目标约3人，Initial=8是生成尝试数。213个GameStage、1017个子图、2180个波次；波次数量不是同屏并发。真实同目标比例和动态障碍频率仍未知。

**保留的反例：** 1px薄墙可漏过5px点采样；6px窄口偏离15px格心后，细粒度参考可达而粗网格失败。近邻锚点只缓解“目标点清空而目标格心受阻”，不能证明所有窄口可达。真实 Mover 拒绝后必须停止、取消和冷却重请；不得将 ready 当作实际到达。

## 3. 生产合同与调用链

### 3.1 规划、执行、策略分别持有状态

- `MecenaryBehavior` 保留选门、休息、随机漫游、门口逗留概率和900有效游戏帧生命周期。最终门口区域仍为严格 `abs(dx)<50 && abs(dz)<25`，只有执行到最后路径点后才启用；前置拐点必须依次经过。漫游终点仍采用实际轴步长容差。
- `SceneNavigation` 只规划地面X/Z路径；`path.y`表示Z。状态区分waiting/ready/no_path/limit/invalid/cancelled。no_path只表示当前粗格模型未找到路线，不证明连续空间不可达。
- `GroundPathFollower` 用真实轴速度执行路径；只通过四向输入和原模板/Mover移动，不写坐标、速度、动作A/B或战斗策略。一次真实执行最多推进一个路径点。
- 真实位移由原人形/敌人行走接点消费：许可门之后prepare，保持X→Z调用顺序，状态跳转之前observe。连续6次实际轴向尝试无进展才blocked；只有issue、等待、停步、缺少移动调用均不算受阻。
- arrived冻结首次terminalX/Z/frame；FSM外的prepareUpdate验证目标、场景、能力、代际、控制权和脚点没有变化后才删除NPC。到达后再击退不能被重新签成到达。lifetime-timeout单独记因，不计成功。

### 3.2 三个时钟

| 职责 | 当前时钟/频率 | 候选处理 |
|---|---|---|
| AI根更新 | UnitUpdateWheel四有效帧 | 保持原频率 |
| 旧Mecenary方向决策 | walk内再次`&3`，约16帧 | 删除二次盲持有；路径授权每次AI更新 |
| 实际走路 | 时间轴/控制块自己的调用节拍 | prepare/observe只计真实调用，允许漏帧及同帧去重 |
| 导航工作 | 原先随单NPC每四帧推进会浪费预算 | 接现役frameUpdate、gameFrameAdvanced之后，每有效帧共享一次配额 |
| 授权租期 | 默认8有效帧；API支持整数1–32 | 4/8/16调用域显式授予相应租期；失效授权不能无限续用 |
| 进展样本 | 真实移动帧与脚点 | raw/currentFrame只识别暂停断档，不计失败时间 |

900帧寿命采用server.gameFrame：全局暂停不增长。其他剧情/控制门阻止运动和受阻计数；寿命仍是场景有效帧年龄，不等于累计行走时间。暂停期间调度可能根本不调用执行器，因此不声称暂停当拍一定detach。

Wandering等待/建图/冷却不消耗15–50行动的漫游执行窗口；成功start后清零行动计数。原反例9000格在第64/204帧被旧窗口取消；修复后同请求可完成。再将搜索从4帧泵改为每帧泵，同24647工作单元由772降为193有效帧，AI决策频率保持不变。

### 3.3 消费者范围与拒绝接入

| 消费者 | 真实链与本次处理 | 依据/保留项 |
|---|---|---|
| 人形待雇NPC | MercSpawner → 默认主角模板 → UnitAIInitializer/BaseUnitAI(Mecenary) → 新FSM/服务/执行器 → 主角行走公共体/Mover | NPC准入、默认移动方法、人工编号-1；不套Hero的80px战术软边界 |
| 非人形待雇NPC | 非人形刷新系统 → 默认敌人初始化 → 同Mecenary → 敌人行走/Mover | 现役17配置逐项核对XFL；默认行走/移动/状态改变三方法必须匹配，保留undefined或-1控制编号。见同目录enemy-source-audit |
| Hero战斗/跟随/撤退/支援 | HeroCombatBehavior/HeroCombatModule/strategies → MovementResolver → BaseUnitAI.finishInput → 现役行走 | 不接新全局导航；保留威胁偏置、软边界、24/36/48恢复窗口、走打合成及合法停步。6帧历史不能直接给16帧消费者使用 |
| Enemy/PickupEnemy | EnemyBehavior → CombatModule(约8帧方向)、Following(约20帧)、Evading/Wandering/Pickup → 默认敌人行走 | 不接新规划/反馈状态；没有挂执行器时仅增加一次字段读和null分支。拾取物不是hp目标；攻击插帧和追随策略保持 |
| 飞行/跳跃/冲锋/载具/炮台/特殊Boss/自定义移动 | 特殊控制器和时间轴 | 不自动准入。新执行器明确返回movement-unsupported/control-unavailable；不得为了复用而改成Hero AI |

普通敌人全局接入目前没有可证明净收益：48个复杂请求串行尾部可超过16秒；默认参与既增加开销，也会改变攻击窗口。未来只在真实受阻率和同目标复用率足以覆盖成本后，分别在CombatModule/PickupModule末端提交事实并做低频升级。必须先过真实玩法轨迹对照，不能把本次API存在当作三类AI已统一迁移。

## 4. 生命周期与全局预算

- world持有普通SceneNavigation对象；collisionLayer另有普通identity token，并核对live `CollisionLayerRenderer.revision`。不以MovieClip引用相等证明未换实例。
- 请求绑定UnitAIData普通对象、generation、service/scene、目标身份、起终点、速度。start拒绝等待期间位置漂移；door移动/删除/同名重建会失效。AI更替、NPC所有权结束、销毁、控制权丢失取消旧请求和执行。六类特殊owner/hold在FSM前让权；归还后用独立的私有中断标记一次性撤销遗留方向，覆盖已处于Thinking/Wandering而不会重新入态的情况。
- 同world替换layer、边界或service仍共享普通`__navigationBudget`，同帧不补发配额。缺失layer或hitTest时撤销服务，不能把undefined碰撞当空场。
- 无新timer、事件订阅或跨world静态缓存。队列是64容量FIFO；每owner只有一个当前请求。旧队列项有预算地出队；取消释放owner/path，不能让晚到结果重夺控制。
- 每有效帧128**工作单元**，覆盖短路径采样、逐格初始化/采样、dirty清理、A*弹出、父链回溯、正序对象生成、转角转换和路径验证；格数上限16384、单段采样上限、最多2次验证改道。
- 这不是128条AVM1指令，也不是毫秒硬实时上限。一次A*弹出有邻居和堆操作；数组扩容、GC、原生hitTest、MC读取成本需要原生测试。
- 门发现沿用live枚举，改为每gameFrame共享快照；最多访问2048个属性、收集64扇门。它属于目标策略成本，不含在128搜索工作内。AVM1枚举初始化本身的成本尚未测量，不能声称整帧所有操作均有128上界；超大world应优先证伪该成本，而不是再造未经测量的门注册框架。
- 每场景网格/数值工作区O(G)，队列O(64)，活动及各消费者持有路径O(P)。数组采用渐增而非一次全长分配，但具体GC峰值NOT_RUN。

## 5. 已运行的生产源码回归

```sh
node tools/run-navigation-checks.js --baseline 7dec25f1acabc77ae7a2dad04075d83f9700a5bf --output tmp/navigation-contract-results
node tools/test-humanoid-ai.cjs
node tools/test-game-frame-pause.js
python -B tools/build-asloader-modules.py --check --check-projects
node tools/assemble-collapsed-frame.js --check
```

| 层级 | 本轮结果 | 不能据此声称 |
|---|---|---|
| AStar生产方法体与冻结旧API + 独立Dijkstra | 1440个随机加权请求逐点路径/最短成本一致 | AVM1运行时间一致 |
| SceneNavigation生产方法体 | 18组服务情景、5个负控；含删除碰撞与重新同步回溯的源码突变 | 所有连续空间地图完备 |
| 两模板真实方法体差分 | 人形1159+敌人1152组；输入、坐标、状态及调用顺序相同 | 实际SWF时间轴已运行 |
| 执行器实际方法体 | 37场景；连同差分共2434断言 | 模拟了MovieClip重绑定/所有AVM1类型语义 |
| FSM整链 | 35场景，实际FSM/策略/服务/执行器/模板/Mover方法体；含6类特殊控制×3状态接管后思考标签消失、归还并恢复到达的整链负控 | 录屏现场复现 |
| 现役Hero回归 | test-humanoid-ai.cjs通过 | 战斗真人验收通过 |
| 现役帧时钟/暂停回归 | 4桶×4096暂停序列及生命周期测试；补晚获取/释放暂停、缺世界、stage/combat hold与服务撤销 | 实际事件派发顺序已原生验收 |
| 原生生成器/回执解析器 | 从canonical人形/敌人函数提取；解析器2正控、10负控，拒绝旧成功覆盖新未完成记录 | 编译0/0已取得 |

整链固定seed516中：U形障碍到达；不可达门诚实lifetime-timeout；医务室XML多边形上3个合成NPC全部到达；默认非人形3个全部到达。1/4/12/24空场压力分别全到达，48为47到达、1生命周期超时。门和出生点为合成输入，不能冒充现场门对象。压力门明确要求前四组全到达、48至少47到达，防“全超时也PASS”。

| 服务操作计数（直接逐帧pump） | 完成帧 | 总工作 | 峰值工作/帧 | 建图 |
|---|---:|---:|---:|---:|
| 空场速度比例短路径 | 1 | 62 | 62 | 0 |
| U形 | 7 | 873 | 128 | 1 |
| 48复杂请求 | 509 | 65029 | 128 | 1 |

48组最大排队497帧、19152展开、14962次hitTest、4038个路径点对象、96个路径数组。平均与尾部不能混写；这组不是医务室生产容量。

方法体适配器不是通用AS2解释器。整链适配增加了局部变量优先级、逗号声明和方法this身份负控；原生undefined/NaN比较、twip量化、MC同名重绑、时间轴卸载仍单独验。

PR联动的旧game-frame-pause门暴露了缺gameworld时的JS宿主差异；入口现显式跳过缺失world，并补齐任务回调在frame entry之后获取暂停权的真实时序：gameFrameAdvanced仍为true时，导航pump也必须检查live `_root.暂停`。原暂停测试保持缺world的负控，没有用补假world掩盖入口边界。

## 6. 实际退役与新增代价

已删除旧Mecenary内同步建网格/整图A*/平滑路径、静态碰撞dirty订阅、16帧盲方向持有、按index不变跳点、未经验证漫游兜底，以及公共黑板旧waypoint副本。删除唯一消费者退役后的`stuckProbeByDiffChange`；Hero仍使用的轻量进展方法保留。

MecenaryBehavior由592行变为374行，UnitAIData减少93行；同时增加场景服务、执行器和AStar维护接口。**总源码行数增加**。净收益来自消除重复路径权威、完整预算、取消/身份合同及人形/非人形共享执行，不宣称总LOC下降。

未绑定的普通路径：两模板各增加一次字段读和一次null分支，无新增函数调用/分配/速度getter。活动执行器每移动帧约10次执行器/服务方法调用，AI issue约7次，不含Math/isFinite等内建；它仅向少量待雇NPC收取成本。新服务仅有请求才采样/建图。常态诊断不输出日志。

类归属沿现役表：Mover/GroundPathFollower在shared；MecenaryBehavior/AStarGrid/SceneNavigation在boot。roots/exclude由生成器生成，未手改SWF。源码候选不能和旧三模块产物混搭发布。

## 7. 原生门、停止条件与回退

1. 在空闲且已授权的Windows开发机，以标准锁/备份/恢复事务运行：`powershell -File scripts/run-navigation-contract-tests.ps1 -TimeoutSeconds 900`。不得以SkipCompile或旧flashlog首次签收。CS6遇新增类会话索引问题，按现役规范刷新会话并重新取得当前0错误/0警告。
2. focused模板显式引用BaseUnitAI/MecenaryBehavior/UnitAIData/AIEnvironment；AdditionalAsRelativePaths只是输入检查，不代替编译根。同步原生suite包含真实MovieClip shape hitTest、Mover、两模板、租期、碰撞拒绝、门/单位身份。重绑探针跨真实onEnterFrame；Complete必须在异步结果之后。
3. NavigationFrameBench隔离场景按1/4/12/24/48和空场/交错墙，逐真实onEnterFrame记录pump耗时及帧间隔P50/P95/P99/峰值。getTimer精度和OS调度噪声必须保留；它不是实际游戏整帧CPU/GC测量。
   异步重绑探针前4帧与bench并行，小样本open_1只有1个pump样本；这些分位不能证明统计稳定性。正常矩阵离线控制流为1040帧，180秒异步runner超时会使过慢/卡住的矩阵失败，不覆盖10组各2000帧的理论最大时长。用`node tools/navigation-contract/parse-native-trace.js <本次flashlog> <输出.json>`提取最新完整回执；当前编译0/0和实际游戏验收仍须另外核对。
4. 标准三模块候选编译及归属/装载检查；原生资源验医务室、健身房/地下室与17类非人形刷新。记录未动/受阻、目标、raw键/local mask、X/Z、index、请求状态和退出原因；至少检查正常休息、手控、换AI、攻击/跳跃、动态碰撞、换图、合法嵌入恢复。
5. 性能采用同机同包、预热、成对相同输入、AB/BA交替，常态与尾部单独统计。首先测0/3生产NPC，再测隔离12/24/48压力；不得扩大实际MercBudget。暂定停止门：0NPC或普通战斗无导航时P95持续增幅超过max(1ms,基线5%)，或P99超过max(2ms,基线10%)；3NPC正常场景出现同等回退且无到达收益；128工作pump持续占用超过2ms或既有可用帧余量。数值是未看原生结果前登记的待验门，不是已知FP20预算。
6. 若减少配额以改善尾部，必须同时复验完成时间、900帧寿命、无饿死和实际到达率；不能用延期/超时换峰值好看。48复杂请求已提示不能全局推广。

任何穿墙/关键拐点跳过、控制权抢占、旧身份接管、超时伪装到达、输入轨迹变化、当前编译失败或显著帧时退化均停止接纳。先整组回退Mecenary消费者、两个可选行走钩子与frameUpdate接线，再退服务/执行器和类归属；不能单删被调用API。Mover端点修正仅在调用者/Native门独立通过后单独保留；不确定时回退整组生产提交并保留诊断工具。由标准生成器重建配套源码/产物，禁止热拼旧SWF。

## 8. D1–D9 与 R0–R6交付状态

| 合同 | 已交付 | 原生尚待 |
|---|---|---|
| D1 | X/Z、原Mover最终权威、不导航瞬移 | 实际collision/嵌入与资产坐标 |
| D2 | 可执行拐点、真实到达凭据、状态分离、薄墙/窄口反例 | twip及实际关卡成功率 |
| D3 | 分离AI/移动/搜索时钟、真实尝试计数、4/8/16、暂停/接管 | 时间轴与onEnterFrame先后 |
| D4 | 策略保留、默认能力门、A/B不改 | 特殊招式与实际输入窗口 |
| D5 | 普通身份/代际/revision、队列取消、换层撤销 | AVM1同名引用重绑 |
| D6 | 全导航阶段配额、有限FIFO、逐帧搜索、冷却 | hitTest/数组/枚举/GC实际尾部 |
| D7 | 旧重复路径退役、共享两种默认模板、保留有效AStar | 新增常态成本是否抵偿 |
| D8 | 三类消费者真实链、17资产源审计、Hero/Enemy拒绝全局升级依据 | 原生资产与玩法非退化 |
| D9 | 固定seed/留出/反例/源码突变/分层回执 | 无离线证据代签native |

R0冻结与独立预测、R1全链审计、R2竞争原型、R3实际P0、R4有条件P1接入、R5离线回归/原生夹具、R6候选分支/Draft PR/Issue回填均按云端权限交付。保留原生签收与生产裁决，不把NOT_RUN写成任务已生产结案。
