# CFN-489：结算、有限弹链、原生接手

基线 commit `933754b1384eb0bb07e77af3bb841c2828e565fe`，tree `cae7209853c8cb1e0bd8c1b9415406b70ad7a606`。本文区分 **源码事实**、**本轮离线模型结果**、**设计裁决** 和 **原生 NOT_RUN**。本轮没有改生产 AS2、配置、资产、SWF、CI 或发布链。

## 结论

- **C13 的时序缺陷可独立修正。** E3 的无关目标没有几何接触，却把退场从第 10 次更新提前到第 3 次，出生数从 5 改成 2。成因是普通纵向次穿的空窗口先检查退场、后移动；非空窗口在尾部移动后检查。统一该分支的移动/退场时点即可消除这一个反例；它不能替代 E1 的几何改造。
- **C14 的左右分配不对称和 C10 的末笔越限是两个决定。** 次穿仍按世界 X 递增扫描，只有 halfFlight 左射反向。因此 E4 右射近靶、左射远靶先结算，均取 4 段、12→16 后退出。沿程排序可修镜像；把末笔裁成 3 段是独立平衡变更，不能悄悄搭车。
- **NULL 不能按零预算解释。** 本轮交叉审阅纠正了最初假设：`DamageResult.NULL` 的默认 `actualScatterUsed=1`，BQP 在 NULL 分类之前无条件入账。因此无敌等 NULL 路径保留几何 `hit`，不执行 actual-hit 钩子、不扣 HP、不调用盾，却仍可记 1 段。这与 `_raySettleProbe` 完全绕结算的真正 `null` 不同。
- **没有原生达标结论。** 已施工真实生产路径夹具、静靶同射线核、支持散射的 swept-X 索引核、focused 入口和回执格式；CS6 GUI 编译、实际 AVM1/FP20 执行、原生显示桥及游戏整帧预算均为 `NOT_RUN`。

## 一、从一帧到退场的权威顺序

源文件定位见 [联弹管理](https://github.com/FlashNightModReborn/CrazyFlashNight/blob/933754b1384eb0bb07e77af3bb841c2828e565fe/scripts/逻辑/战斗系统/战斗系统_fs_联弹管理.as)、[ChainUnitManager](https://github.com/FlashNightModReborn/CrazyFlashNight/blob/933754b1384eb0bb07e77af3bb841c2828e565fe/scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Chain/ChainUnitManager.as)、[BQP](https://github.com/FlashNightModReborn/CrazyFlashNight/blob/933754b1384eb0bb07e77af3bb841c2828e565fe/scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Queue/BulletQueueProcessor.as)。

|阶段|读取/写入时点|影响|
|---|---|---|
|对象组更新|`ChainUnitManager.tick` 先调用 `g.update(g)`；尚未调用本轮队列移动|补弹和局部推进先发生；渲染矩阵随后更新|
|补弹中|旧单元按 `abs(xmov)` 和各自角度推进；新单元使用上次父弹位移在当前旋转下的局部投影；末尾将父弹 XY 复位到枪口|显式运动向量、显示旋转、旧单元推进不是同一个量；父弹 Z 没有同时复位|
|模板尺寸|纵向模板 `(7,-5,10,10)`；`minW=7*-2=-14`、`minH=10`；固有多边形半宽/半高各 12.5|长条 AABB 与固定 25×25 中心 OBB 是两个不同几何对象。不能用 min25 替代 AABB|
|入队|组更新后，按父弹当前 X/Z 检查地图边界，再更新 AABB、入队|窗口使用组更新后的盒；单位碰撞仍在队列本轮移动前|
|单位扫描|缓存父弹 Z；X 扫描窗口→Z 严格筛选→投影目标 Y→宽相→需要时中心多边形|Z 先失败时生产不会做窄相；工具额外计算 XY 只能叫诊断，不能假称执行过该窄相|
|结算|真实伤害结果→`hitCount += actualScatterUsed`→actual-hit 分类→钩子/事件|判断段数、真实命中、HP 损失和事件次数各是不同字段|
|次穿预算|每靶结算后检查 `pierceLimit && pierceLimit < hitCount`|严格大于阈值才退场；保留完整末笔可能越限|
|通常收尾|若本轮未移动则移动一次，然后退场判断|非空窗口即使所有候选被 Z 拒绝，仍走移动后判断|
|非 halfFlight 空窗口|地图标记优先；否则先 `shouldDestroy`，没有退场需求才移动并提前 continue|本轮移动刚越地面不复检；下一轮补弹复位 XY 可再次掩盖触地|
|halfFlight 空窗口|移动后判断；另有无单位接触快速分支|不能用半穿分支的正确时序外推次穿|

当前对象路径实际绑定 `ChainObjectLifecycle.BASIC`，它继承 `NormalBulletLifecycle` 的射程/地图判定，替换对象碰撞器、回收及帧标签垫片。原生夹具直接调用真实对象模板初始化、`ChainObjectLifecycle.bindCollider/bindSafeRemove`，并观察实际队列出口。[源码](https://github.com/FlashNightModReborn/CrazyFlashNight/blob/933754b1384eb0bb07e77af3bb841c2828e565fe/scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Lifecycle/ChainObjectLifecycle.as)

## 二、E3 离线复算与最小局部修正

`src/lifecycle.py` 的 `simulate_e3` 使用真实纵向模板尺寸、D=9 的整数补弹器、`xmov=50*cos(atan(.5))`、显式速度 `(50,25)`、独立的 3 次 aim-depth 计时器；地面钳位到 `(150,200.05,200)`。它是有限标量模型，不是 Flash 模拟器。无关靶只在 X 窗口参与路由，Z 差始终为 −100，不能产生实际接触。

|方案|场景|退场更新|已出生|出生更新|未发部分|
|---|---|---:|---:|---|---:|
|现役时序|空场|10|5|0,3,5,7,9|0|
|现役时序|必被 Z 拒绝的靶|3|2|0,3|3|
|局部：空窗移动后再检查|空场|3|2|0,3|3|
|局部：空窗移动后再检查|同一个无关靶|3|2|0,3|3|

两条现役路径的第 3 次移动前/后坐标相同，只有检查发生的位置不同。这是有力的因果定位：首个退场分歧发生于第 3 次；不是隐藏命中、伤害回调或随机流改变。空场直到补齐后 XY 不再复位，第 10 次移动前才看到上一轮的落地状态。

**裁决 C13：** 候选统一移动/退场相位，并在进入单位结算前确定本次有效运动区间。局部对照仅移植空窗检查即可复算一致，但正式实现仍应核实已有 warning、halfFlight、地图标记和消弹路径是否重复移动。运行时不必加通用日志或每候选分支；本轮的日志仅属于测试。

## 三、E4：末笔分配、可达性与事件分类

固定满覆盖、高 HP、关闭闪避时：

`A = 1 + (7/18) * (5-1+1) * 1.2 = 10/3`，`ceil(A)=4`。

当前 BQP 对普通次穿不反转左射窗口，两个靶都包含中心盒时，世界 X 小的目标先结算。镜像射手与近远身份后，右射近靶拿末笔，左射远靶拿末笔；输入枚举颠倒不会改变已经按 X 排好的权威缓存。沿程排序可以选择 `direction*x` 作一维直射的键，同刻键再使用稳定 dispatcher 身份；弯轨或反弹后不能盲用原始方向。排序应避免每弹每帧对象式比较器分配，优先复用扫描缓存顺序或局部反向窗口。

整发可达性不是只初始化 `hitCount=12`：D=4、同 Z=200、源 `(0,125,200)`、靶 X `[150,350]`、Y `[50,200]` 时，中心第 4 次为 `(125,130)`、未接触；第 5–8 次为 `(175,130)/(225,130)/(275,130)/(325,130)`，均完整包含 25×25 OBB。离线组合模型输出四次各 4 段，`4→8→12→16`，第 7 次仍存活、第 8 次退出。这里仅组合了源码几何模型与冻结段数公式；原生夹具另走真实 DamageCalculator/manager 检查同一状态。[MultiShotDamageHandle](https://github.com/FlashNightModReborn/CrazyFlashNight/blob/933754b1384eb0bb07e77af3bb841c2828e565fe/scripts/类定义/org/flashNight/arki/component/Damage/MultiShotDamageHandle.as)

|情况|预算入账|HP|hit / legacy hook|盾与其他副作用|
|---|---:|---|---|---|
|满覆盖高 HP 真命中|4|由真实伤害链决定|每次目标结算各 1|盾接收四段损伤|
|四段全 MISS|4|0|0 / 0|仍会调用 `absorbDamage(0, ...,4)`；旧盾可能重置回充|
|容量盾全吸收|4|0|1 / 1|仍属于 actual hit；“无 HP 损失”不能写成 MISS|
|小盾破裂|4|余伤扣 HP|1 / 1|原生测试用可控容量盾 mock，不能外推所有现役护盾实现|
|低 HP 击杀|由 `B=hp/单段损伤` 再夹段数，常见 1|归零|1 / 1|`kill/death` 与 `enemyKilled` 还受 `_killed`、armorBreak 等门控|
|无敌 `DamageResult.NULL`|**1**|0|1 / 0|盾调用 0；默认结果的 1 段在 NULL 判别之前已入账|
|固定附加威力|该受控样本仍 4|由实际链计算|1 / 1|夹具只涵盖 `固伤`，未覆盖毒、击溃、吸血、自定义命中参数与资产回调|

NULL 的非零默认值见 [DamageResult 构造与 reset](https://github.com/FlashNightModReborn/CrazyFlashNight/blob/933754b1384eb0bb07e77af3bb841c2828e565fe/scripts/类定义/org/flashNight/arki/component/Damage/DamageResult.as)。全 MISS 仍调用盾的兼容误差在 [DamageCalculator](https://github.com/FlashNightModReborn/CrazyFlashNight/blob/933754b1384eb0bb07e77af3bb841c2828e565fe/scripts/类定义/org/flashNight/arki/component/Damage/DamageCalculator.as) 中有明确注释。

**裁决 C10/C14：** 首轮几何对照保留历史末笔越限、7/18 与同体多帧驻留，让数值差异可解释。方向顺序修复单列。以后若改为剩余上限裁切，E4 将由 4 段改为 3 段并在 15 退出，这不是免费的正确性修正。NULL 是否继续占预算也应单独决定；本轮只把它测清楚。

## 四、C7/C11：有限寿命和地图边界

`NormalBulletLifecycle.shouldDestroy` 的射程是源位置与父弹位置的 **按轴最大位移阈值**：任一 `abs(dx)>900` 或 `abs(dy)>900` 才退场，不是欧氏半径。`STATE_LONG_RANGE` 跳过此门；找不到发射者会退回主角，主角也不存在则只查地图。地图检查是父弹 `Y>Z`，否则在父弹 `(X,Z)` 做一次 `collisionLayer.hitTest`。[NormalBulletLifecycle](https://github.com/FlashNightModReborn/CrazyFlashNight/blob/933754b1384eb0bb07e77af3bb841c2828e565fe/scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Lifecycle/NormalBulletLifecycle.as)

因此以下不是当前源码已经保证的性质：长条前端不能先越墙；一步跨过薄墙不能漏掉；整体寿命与每个显示单元寿命相同；补弹后所有待发都独立获得完整射程。补弹中 XY 复位特别容易让父弹距离小于有效弹链前端距离。`HalfPierceBudget.blocksVerticalCarry` 会沿 X 每步不超过 24px 采样到目标，但使用父弹固定 Z，仅供续段相关分支，不能给次穿或任意斜向候选代签遮挡正确。

**设计裁决：** 有效区间必须先由墙、地面、射程或整组取消截断，再供任何扩窗或扫掠候选查询。前端自然到界时，可以保留未到界的尾部；未发部分是否继续由明确的发射/取消合同决定。点地、主动取消或整发退场若定义为整组终止，则清除待发计划和活动账本，不允许未来补弹复活。当前生产是父弹整组回收语义；逐单元终点是候选语义差异，应单列验收，不能伪装为等价优化。

原生夹具 E3 走真实点地/整组回收，检查活动组为 0 与单元 acquire/release 对称。墙、超程和复杂遮挡目前只有云端几何模型/合成地图覆盖；原生地图、薄障碍和尾部是否继续的集成断言为 **NOT_RUN / 未实现于本夹具**。sweep kernel 只消费调用者已经截断的 `life[]`；把未截断寿命传入它不构成地图安全方案。

## 五、消弹、反弹、发射者变化和暂停

|路径|源码事实|本轮最小验证与边界|
|---|---|---|
|取消 token|BQP 在单位循环前读取带帧/队列戳 token；VANISH/REMOVE 将 `霰弹值=1` 并置地图位，跳过单位循环，尾部统一出口|云端 birth 级 cancel_time 只截断相应单元的有效接触；没有组取消入口或待发队列实现，不能证明真实 token、出生取消或队列戳。原生整合待补|
|强移除/消失|移除优先于消失，地图表现/地图钩子在统一出口；对象 `gotoAndPlay` 分发到对象联弹消失|E3 原生 fixture 覆盖真实对象出口，不覆盖每类消弹区域与特殊地图 hook|
|反弹|`handleBounce` 由现有 `xmov/ymov` 算方向/速率，加 π 和 ±30°，写回 `xmov/ymov/_rotation`；新发射者存在时写阵营/名称|测试专用 probe 将 Math.random 固定 .5，直接调用真实 handleBounce，再执行已经绑定的 LinearBulletMovement。预期字段 X 速度负、实际移动仍 +50。它证明组件合同不一致的候选风险，**不是实战可达 bug 的证明**|
|显式速度闭包|LinearBulletMovement 持有构造时 `_speedX/_speedY`；默认运动才读目标 xmov/ymov。反弹不重绑定该实例，也未重设组的方向系数|C12 **未裁决**：应通过真实取消区域触发该弹种，再观察后续组更新/碰撞/可见方向，才能决定重绑定运动或组状态迁移|
|换发射者|BQP.add 每次根据 `_root.gameworld[发射者名]` 决定阵营队列；反弹当前分支更新后移动并 continue，本轮不重新扫新阵营单位|改变发射者不重新设置 shootX/Y；生命周期找不到发射者/主角又有退化门。原生 probe 仅覆盖名称字段写回|
|暂停|ChainUnitManager.tick 在暂停时不推进组；BQP.processQueue 清除本轮队列和取消缓存；持久射线 carry 有不同注释合同|夹具直接调用真实 pause 路径，断言 parent X 与 born 不变；未测试跨场景 resume/对象路径复用或实际事件调度|

依据：[取消/反弹处理器](https://github.com/FlashNightModReborn/CrazyFlashNight/blob/933754b1384eb0bb07e77af3bb841c2828e565fe/scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Queue/BulletCancelQueueProcessor.as)、[运动实例](https://github.com/FlashNightModReborn/CrazyFlashNight/blob/933754b1384eb0bb07e77af3bb841c2828e565fe/scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Movement/LinearBulletMovement.as)。

## 六、现役三个入口的实际范围

|入口|真实调用|不能代替本题的部分|
|---|---|---|
|`run-vertical-pierce-coverage-tests.ps1`|真实 12 发统合61胸炮与指定近远场景；13/27 等历史断言对应该资产/弹数合同|不能证明 5 发 M134 的 E1 深度错位、E3 空/非空生命周期|
|`run-shotgun-pattern-tests.ps1`|ShotgunPattern；原生真实伤害链、水平覆盖/预算/驻留/全 MISS；另有 Regression 和 Calibration 独立路由|横向齐射规律不能直接套给纵向分时出生；仅普通参数入口也不是所有 calibration|
|`run-chain-aggregate-tests.ps1 -Lifecycle`|ChainLifecycleTest；A/B/C 更新/渲染路径、真实小组与填充/稳态计时|不运行 BQP 的 E3 空窗退场对照；省略 `-Lifecycle` 实际跑 ChainAggregateTest|

## 七、原生交付范围与接手优先级

详见 `native/README.md`。这批新增代码调用现役生产类，使用单独测试类名和临时世界；外部环境、资产、靶缓存、随机数、伤害显示与盾策略为可控 fixture，结束恢复全局绑定。使用现役 `run-focused-testloader.ps1` 管理 TestLoader scratch、机器/仓库编译锁、新鲜 Compiler 0/0、目标归属和行为完整块。未改它的 allowlist，未开启跳过编译、自动停止宿主或删除 marker 的快捷路。

关键回归和性能采样尽量一批编译；性能按 `onEnterFrame` 每回调一条 lane/round 执行，最终完成时恢复现场并输出 Complete，避免庞大同步循环把整批行为回执堵住。冻结 PublishSettings 的 `ScriptStuckDelay=240`，不能误写为默认 15 秒，但测试仍采取分帧。测试层的自动 chain tick 在计时阶段关闭，避免静态快照被额外推进。

建议开发机最小顺序：

1. Prepare：冻结源检查、安装 4 个测试专用文件、核 BOM；此步仍为 NOT_RUN。
2. Run：一次真正的 CS6 GUI test 编译；先看 E1–E4、新 NULL 事实、事件分类、无泄漏与本轮完整 run_id。
3. 读真实 `System.capabilities.version/playerType`。若宿主不是 major 20，本次只签对应 AVM1 宿主，FP20 保留 NOT_RUN。
4. 先看 A/A 的波动和零毫秒比例，再看 scatter5 与最坏64 的 sweep build+query 总成本、精查数与分配。当前只测几何核，不能签整帧预算。
5. 最小能改变推荐的后续实验：将 sweep 接到测试专用真实帧泵（不切生产），同一出生随机流/靶缓存下比较实际组×候选密度、索引构建、尾部帧和回收，再补真实薄墙/点地/超程/取消/反弹。若常态组5因重建/排序而显著慢，保留更简单局部修正或自适应选择，不能仅因 Python 精查变少就强推。

## 八、实跑记录

`python3 src/lifecycle.py --repo <repo> --out <out>`：E3 4 案、E4 32 案，14/14 检查。`test_lifecycle.py`：7/7 单测，覆盖无关候选、局部相位修复、出生取消、镜像/乱序、末笔平衡隔离、全 MISS 账本和真实整发几何可达性。`results/final/lifecycle/lifecycle-results.json` 已刷新 NULL 分类与 DamageResult 源hash。

`CFN489SweepKernel.as` 另经作者的机械去 AS2 类型后 Node 数值核验证：60 场景×28 帧×20 靶，33,600 查询与独立逐颗公式一致；这是源码逻辑测试，不能标为 AS2 编译或 AVM1 运行。CS6 编译、全部原生断言、NativeBridge、真实 FP20、GC、游戏整帧 P50/P95/P99：**NOT_RUN**。
