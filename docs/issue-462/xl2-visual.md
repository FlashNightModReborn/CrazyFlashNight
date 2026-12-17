# #462 / R2–R3 — XL2 生命周期与死亡激光候选

## 结论与证据边界

已将 XL2 的双管、短枪口、热量、连续姿态及声音迁入正式 `Sam4Xl2Controller` 的 prepare / commit / tick / dispose。新增 `Sam4DeathRayVisual` 是只有表现权限的有限消费者，从真实 `RayVfxManager.spawnForBullet` 接收 BQP 端点；不制造射线、不结算伤害、不调度射击。黑色 0.1 占位改为可见绿色 prism 回退。Cfx 根驱动、全局函数替换、固定深度争抢和持久 SharedObject 诊断均不保留。

冻结基线 `2cfc5a737b7247e07d3fb9bcf817cb05bb4a8d95`；tree `fb7fc94e18a54046b9392b39b21d3c1840e874b1`。本页是候选真源与云端源执行报告，不是 Flash CS6、AVM1、原生宿主或发布通过报告。没有改写、复制或构造 SWF，没有访问开发机。

- 完整源门：`node tools/tests/issue462-xl2.cjs`，**21 组、277 个门断言通过**。其中原生测试类的真实方法另有 67 个可移植断言通过、2 个 AVM1 同路径 MovieClip 重绑定断言明确不被对象端口模拟；不是原生 69/69。
- 浅检出门：`node tools/tests/issue462-xl2.cjs --candidate-only`，跳过冻结 Git 对象反例，**19 组、259 个门断言通过**。
- 原始日志：[完整执行](evidence/xl2.source.log)、[候选执行](evidence/xl2.candidate.log)、[第一候选被独立证伪](evidence/xl2-first-candidate-negative.log)。[源回执](evidence/xl2.source.json)记录执行文件 SHA256、方法数和证据层级；[输入清单](evidence/xl2-inputs.json)记录数据、美术、声音及宿主源码身份。
- 精确原生测试类：`org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.Sam4Xl2Test`。由统一 Sam4 runner 的独立调用验收，保持真正 AVM1 重绑定断言，不在云端伪造这些语义。

## 1. 独立核查与数值裁决

### 1.1 正式控制器、旧补丁和候选不能混称同一个行为

真实执行冻结控制器、冻结 Cfx 类和现役标准射击事务后，得到以下差分：

| 合同 | 冻结正式控制器 | 冻结 CfxXl2Patch 实执行 | 候选裁决 |
| --- | --- | --- | --- |
| 默认射击间隔 | 100 ms | 仍为 100 ms，成功帧为 0 / 3 / 6 | 保留原 ShootCore 权威；默认 100 ms，不安装 XL2 私有 provider |
| 50 ms / 20 次每秒 | 没有 | 有常量、注释和 pending stamp，但被正式 cadence candidate 覆盖 | **不激活**。没有把未生效意图当成获批平衡；留待独立数值决策 |
| 死亡激光耗弹 | 共 3 发 | `patchRayCost` 真正改为共 2 发 | 成功回执按最多 2 发支付；仅余 1 发仍可射击，0 发拒绝 |
| 脉冲发射点 | 两次都使用上枪口 | 上下枪口交替有效 | 保留，并在成功 commit 才推进下一管 |
| 死亡激光发射点 | 上枪口 | 偏移 `(-70.6, +8.2)` 有效 | 保留最新已生效校准；使用独立投影端点 |
| 站立散射 | 4 | 0 | 保留 0；移动模板散射保持原值 |
| 死亡激光倍率 / split | ×4 / 1 | ×4 / 1 | 不改 |
| 热量与暂停 | 暂停清热 | 仍依赖正式控制器，外加 wall-clock 声/姿态 | 有效暂停冻结热量、姿态期限、声音调度和 Q 上升沿 |
| 失败声音状态 | 正式类没有补丁声音 | inner 返回 false 仍先置全局 rayHot；之后可发尾音 | 只有真实弹体创建回执成功才提交音画状态 |
| 射线配置 | 黑 / 黑 / 0.1 | 依赖替换 renderer 才呈现主要束体 | 绿 / 淡绿 / 5，局部表现失败时明确交给现役原生路由 |

候选额外执行 75 ms 基础节拍负控，成功帧为 0 / 3 / 5 / 7 / 9 / 12 / 14 / 16 / 18。XL2 不吞掉装备、强化或增益的现有射速决定权。上述两发成本由旧补丁的真实 `WeaponAmmoRuntime.consume` 结果证明，物品文案仅是补充证据。

### 1.2 真实美术与方向

核查当前 Antigravity XFL 的基础与升级包装器、动画和分件，而非只相信旧注释：

- 包装器枪口位置为 `(373.15, -57.5)`；动画变换 scale 为 `0.491333008`，平移为 `(-80.1, -136.6)`。
- 上/下枪口闪光美术位置 `(908.5, 161)` 与 `(866.5, 214)` 支持约 `(-20.6, +26.04)` 的包装器差；保留原作者实际校准 `(-20.2, +26.2)`，不凭几何反算擅改最后微调。
- 短枪口最新补丁值为 `(-70.6, +8.2)`；旧正式类中 `+12.3` 说明已过时。当前作者四帧 idle / upper_kick / lower_kick / death_ray 保留。
- `prepareShot` 浅复制本发 payload，使用当前枪口父级下一个有 owner stamp 的不可见 MovieClip 投影。每装备至多一个端点；不临时移动作者 marker，也不临时改模板。这样仍满足 `RayVisualBridge.captureShot` 对真实 MovieClip、当前装备及祖先链的合同。
- 左右、上/平/下、移动和两个手枪槽的坐标转换都通过正式射击方法源执行；实际像素对齐和原生 MovieClip 语义仍待本地。端点分配失败时保守使用原作者 marker，不能把这个资源失败路径宣称为短枪口像素等价。

输入文件及 SHA256 见 [xl2-inputs.json](evidence/xl2-inputs.json)。本次没有改 XL2 的 XFL / SVG、美术 linkages、物品伤害或枪械基础值。

## 2. 正式生命周期与声音

每个装备 ref 持有自己的热量、下一管、姿态、声音时间及投影端点。`GunLifecycleBinding` 持有 actor/version/item/dispatcher/registry；控制器另捕获普通 `WorldDepthSpace` 与有效时钟对象。普通对象身份可以拒绝同路径 MovieClip 重建后借用旧引用的回调。

- `prepareShot` 仅构造本发 payload / 投影；`WeaponFireCore` 的真实创建回执决定是否支付 roundCost 及调用 commit。零创建不消耗额外弹药，不换管，不加热，不发起声音。
- `commitShot` 才提交本次声段和站立姿态；主长枪站立采用作者相邻两帧微动。移动、双持共用的身体 timeline 继续由宿主掌握。切姿态重新采当前动作帧，不把上/下射击拖回前一动作。
- Q 只在当前主长枪的有效帧上升沿处理，保存模式后标记存档 dirty。基础型 `hasDeathRay=false` 不因历史 mode 值而获得升级能力。
- tick 使用 `EnhancedCooldownWheel.nowGameFrame()`，不会用原始帧或 `getTimer()` 推进热量/TTL。有效暂停不消费 Q，不让姿态超时、不补发声音；正式 death/unload 仍立即退役。
- 切枪、模式切换和 dispose 主动取消本装备的局部表现 epoch，回收 endpoint / pose 并退订 death/unload；`dispose` 幂等。旧 owner stamp 不允许旧清理函数操作新身体或新枪口。

### 声音支持面与明确边界

现役 `SoundEffectManager.playSound` 经 AudioBridge 提供 SFX 播放，没有每 voice 的 stop / loop handle。使用当前 WAV 文件名（含 `.wav`）作为 linkageId；`sounds/README.md` 明确这就是 SFX 发现合同，不新建配置或音频协议。

| 声段 | 真源 | 时长 | 候选调度 |
| --- | --- | --- | --- |
| 起手 | `Laser_DeathRay_Start.wav` | 约 0.700 s | 一次成功发射开始新一段持射时播放 |
| 持射 | `Laser_DeathRay_Loop.wav` | 0.420 s | 每装备至少隔 12 个有效帧，由成功发射触发 |
| 尾音 | `Laser_Cooldown.wav` | 约 1.951 s | 超过 4 个有效帧无成功射击或有效切换时一次；至少隔 10 帧，不逐帧堆叠 |
| 脉冲 | `Laser_Fire_01.wav` | 约 1.157 s | 原正常发射声音路径 |

默认 30 fps 的源执行在帧 0 / 12 / 24 观察到 Start / Loop / Loop；随后只出现一次尾音。暂停期间不调度新声段，已送入宿主的有限样本自然收尾；没有声称能停止已发出的 0.700 s 起手或 1.951 s 尾音。死亡/卸载不补尾音，后续持久射线端点也无权重新取得声音或身体姿态。

## 3. 为何是最窄的专用表现消费者

### 3.1 真实宿主能力

现役宿主是 C# Guardian 与 D3D11 world compositor。`launcher/src/Guardian/WorldCompositor/RayVisualEngine.cs` 已有射线 channel head、serial floor、预算和批次，不能据旧“UnityPlayer.dll”注释再造一套 Host。

`launcher/native/world-compositor/Compositor.cpp` 当前顺序是先合成 Flash / world / atmosphere，再画 bullet 与 ray pass，最后 short FX。这个后置 pass 没有按单把 Flash 枪管的 alpha 做遮挡的接缝。原生 prism 完全可以作为可见回退，但不能仅靠绿色配置证明“束体在枪管后面”的原作者表现已恢复。

因此只给 XL2 精确弹种增加 `Sam4DeathRayVisual`，借 `WorldDepthSpace` 的正式 Ground owner/reservation/claim 与 `DepthManager` 清理。`RayVfxManager.spawnForBullet` 是唯一分派；其他绿色 prism 不因颜色相似而被截获。共享层只承载表现消费者，不引入通用武器框架、Host ABI 或第二条伤害路径。

### 3.2 有限资源与复用

| 资源 / 路径 | 硬边界 |
| --- | --- |
| 活动 / 缓存光束 | 最多 10 条；每记录 1 束体 + 2 耀斑 + 3 静态弧形变体 |
| 显示节点 | 最多 `10 × 6 + 1 = 61` 个，含 Ground 容器；每装备投影 marker 单独至多 1 个 |
| 冷构造 | 每有效帧最多 2 条；变体几何只在冷创建绘制 |
| 帧驱动 | 活动时 1 个现役 EventBus frameUpdate 订阅；无 root driver MC；空闲退订 |
| 生命周期 | 最近端点后 11 有效帧，到期回池；最后 3 帧淡出；暂停冻结 |
| 查找成本 | 每端点最多扫 10 记录；tick 最多 10 记录；不扫描世界 / 深度 / shooter 名字表 |
| 随机数 | 专用 Park–Miller 状态；不取游戏 Math.random / 伤害熵 |
| 每发状态 | 依附已有逐发 payload 的固定字段；无随射击数增长的全局 shot 数组 |

保留作者绿色束体、蓝白电弧、三组静态随机折线、端点/枪口叠加耀斑。旧 `spawnMuzzle` 另挂 `铁枪能量弹枪火` 并改写实例 `removeMovieClip` 维持池的方案退役，改为池内静态蓝色枪口耀斑。它保留可读的枪口光和复用收益，**不是作者枪火动画的像素复刻**；蓝焰运动、尾光、Ground 遮挡和真实帧耗必须本地签收。现有 XL2 枪体 death_ray 美术帧未删除。

### 3.3 持久 pierce 的反例及修复

真实 `BulletQueueProcessor` 默认持久模式每帧通常命中一个目标，后续 `spawnPersistentRaySeg` 从前一个命中点开始；一个攻击会跨多帧继续结算，最多 20 目标。仅直接调用 renderer 的测试无法证明这个合同。

第一候选虽然在单次多目标调用和 5,000 帧压力上通过，却把复用记录的最后一发作为唯一所有者。真实 BQP 测试证明：新一发接管后，旧射线仍击中更远目标，而旧 guard 静默吞掉远端表现。原始失败日志保留；测试里还保留一个明确标注的旧 guard 负控，必须重现“最远已结算端 890，显示端 690”的差分，不能让测试只会证明当前实现正确。

修复不引入无界集合：

1. 每个占用期一个普通 record generation；每发保存原始端点/方向以及捕获的 generation。旧的合法成员可以继续扩展复用束，不要求它等于最后一发。
2. 跨发复用要求同一 source 与 epoch、相同原点和几乎完全相同方向，并且不同发不在同一有效帧进入同一记录。行走原点、散射方向、同帧独立攻击保持独立。
3. 保留最近 11 帧的最远端点，较短的新发不能马上截断仍在结算的远端，旧最大长度也不能被无限续命。只需一个最大端点时间戳，不保留每发列表。
4. 某发间隔超过 TTL、或记录已被别的方向复用时，按该发原始几何重新获取有限记录。资源不足则明确转到可见原生回退，禁止 `return true` 静默吃掉合法迟到端点。
5. 正常切枪、换装或死亡结束的是装备的局部表现/声音/pose 权限，**不是既已发射射线的伤害寿命**。同世界、同 actor/version/dispatcher 的后续合法端点转原生可见回退；旧世界或同名新实例的旧输入被拒绝。进入回退后该发继续回退，不重新跳回局部池。

“局部成功才抑制原生”存在明确的 stale 例外：旧世界/替换单位的端点无权在新世界画任何东西。另一个明确例外是合法攻击在中途退役/资源丢失时从局部改走原生，优先保留真实后续伤害的可见性；这不是两条完整攻击重复画、重复伤害的正常方案。

## 4. 旧方法覆盖与架构净收益

方法完整集合以 [history.json](evidence/history.json) 和 [behavior-decisions.json](behavior-decisions.json) 对账；XL2 为 20 方法，Beam 为 31 方法。没有空壳留名。

| 旧方法组 | 新归属 / 裁决 |
| --- | --- |
| Xl2 `diag/pkg/boot/ensureTick/pump/tryInstall/attach/callFire` | 退役诊断、根轮询、全局 init / fire 包装。正式装备初始化与 tick / dispose 可直接到达行为。 |
| Xl2 `equip/isRay/stateOf/ammoRuntime/patchRayCost/shot` | 合并为 ref 状态及 prepare / commit；标准 ammo / cadence 保有事务。有效的两发成本保留，未生效 50 ms 不激活。 |
| Xl2 `isMoving/restore/tickTail/aimKey/clampShotPose/track` | 复制 payload + owner 投影替代临时篡改；有效帧声段；ref pose owner 替代全局 32 人 poseList。 |
| Beam `pkg/boot/tryInstall/ensureDriver` | 精确弹种显式分派替代 wrapper；活动订阅替代固定 root driver。 |
| Beam `sceneCoords/depthOf/hostDepth/resetPool/beamLayerFor/worldCoords/unitScale` | 使用正式 scene coordinate offset 与 Ground lease；去掉 512 深度扫描及旧宿主推测。 |
| Beam `findContinuation/applyGeometry/onBeam/acquire/createRec/makeChild/tick/applyRec/showVariant` | 十记录有界池、普通 generation、原始攻击几何、有效 TTL / 最大端点年龄；同名字符串不能决定合批。 |
| Beam `spawnMuzzle` | 静态蓝色枪口/绿色端点耀斑替代挂枪火 MC 与 removeMovieClip 改写；视觉差异单列验收。 |
| Beam `rnd/drawBar/disc/drawFlare/drawVariant/buildJagged/strokeBundle/strokeThin/drawFork/strokePath` | 保留作者几何算法及视觉随机流，只冷创建绘制。 |

收益来自职责减少，不来自迁移行数：没有全局安装/回滚协议、没有第二个发射循环、没有两个暂停时钟、没有私有深度探测，也没有为一个特例设计通用 shader 或枪械框架。

## 5. 云端测试到底证明了什么

源门执行真实 AS2 方法；适配仅涉及类型擦除、字面宏 include、AS2 隐式成员与基类引用、MovieClip 原语和显示/声音/最终弹体创建/场景候选缓存端口。它不是 AVM1 模拟器。基类类型注册表修正用于避免 AABBCollider 的静态 `AABB` 缓存遮蔽其真正基类；独立 adapter 与原 #396 相邻回归由共同门覆盖。

### 已执行的真实链

`ShootCore → WeaponFireCore → GunLifecycleBinding.prepare/commit → FireEventComponent` 处理节拍、投影和创建回执；真实 XML 的 `rayConfig` 经 `AttributeLoader → BulletInitializer → BulletTypesetter` 得到 264（ray + transparent）flags。之后使用真实 `Ray/AABB/RayCollider`、BQP 候选窗/窄相/持久 pierce、`injectHit → settleHit → DamageCalculator + DamageManager + Shield + EventDispatcher`，最后由实际 BQP 调 `RayVfxManager.spawnForBullet`。

场景目标缓存是有限测试场景端口，最终弹体创建和熵为边界端口；没有把整个碰撞/伤害方法替换成计数器，`_raySettleProbe` 明确为 null。三目标每个只结算一次；四个移动原点攻击各自对每个目标结算一次；表现合批不会新增弹药或伤害权威。

还有一个被测试纠正的假设：XML `damageFalloff=.95` 确实由 BQP 传成 1 / .95 / .9025 的 overlapRatio，但现役非联弹 damage manager 不把它再次乘到单发魔法威力。冻结与候选的同一确定性 fixture 都对三个目标各结算 400。本单保留这个已有行为，没有为了让“衰减”文字好看而顺手改伤害公式；将来若修改应另列数值工作。

### 覆盖与量化

- 两形态 / 基础与升级能力、双管与热量、射击拒绝及重试、模板和原作者 marker 不变、2 / 1 / 0 发边界。
- 左右 × 上/平/下，移动散射保留，双手槽位独立，不接管共同身体动作；不同 payload 和其他绿色 prism 负例。
- 暂停 100 / 300 原始帧不推进有效寿命，Q 不丢；切枪、换装、死亡、卸载及 clock/version/dispatcher/world 替换。
- 多目标单攻击合批、连续持久射线、合法迟到超过 11 帧、旧记录被不同方向占用、最大端点老化、同帧不同发隔离、旧世界回调拒绝。
- 场景/深度分配失败、冷构造预算、十束并发/溢出与真实原生 bridge 回退；新同名 actor 不受旧 disposer / pose owner 污染。
- 5,000 有效帧 / 10,000 端点持续呈现：预热后新增显示 MC 为 0，矢量绘制调用为 0，2 条活动线、1 个订阅、0 个 driver MC；30 轮显式退役/重建回到空闲。Node 时间仅是工具运行时间，不是 AVM1 FPS 或宿主性能数据。
- 原生套件源执行检查恢复原有 world、EventBus、wheel、DepthManager、表现状态、计数器，不污染后续 singleton；保留两个不能在对象端口上冒充通过的 AVM1 同路径身份检查。

## 6. 发布闭包与本地剩余验收

本专项修改 Controller、shared 表现类、RayVfxManager 接缝、`bullets_cases.xml` 三个表现值、原生测试真源及源门。三包必须按全单 [native-handoff.md](native-handoff.md) 一套由标准 CS6 发布；不能只送 XML 或用旧 SWF 宣称完整候选。SBC 同批修改了 Antigravity 真源，因此全单还要发布其独立 SWF；XL2 美术本身未改，WAV 与 C# / C++ 宿主也未改，不要求新的音频二进制或 Host ABI。

本地依次验收：

1. 官方三包发布，fresh 0 error / 0 warning、retry32K=0、artifact ownership 与候选输入 SHA256；再运行统一 `run-sam4-weapons-tests.ps1`，必须得到真正 `Sam4Xl2Test: 69/69 passed, 0 failed`。若测试后续新增断言，以新鲜完整汇总为准。
2. 标准游戏入口取得基础/升级 XL2，按现役升级与插件规则验默认及调速间隔、脉冲两管、满热/停射/暂停、3 / 2 / 1 / 0 发、佣兵与适用双持。不要拿测试空 MC 代替实际握枪姿态。
3. 左右、上/平/下、行走、跳跃、换装/变形/换图的短枪口与枪管遮挡；特别签收静态蓝色耀斑替代旧枪火动画的差异，以及原生回退会在 Flash 画面之后合成的层次差异。
4. 多目标排成列连续开火，确认较早射线的更远目标可见；人为制造超过 11 有效帧的迟到/资源压力，或切枪/死亡后未完射线，确认合法后续命中走可见路线而不恢复旧 pose / 声音。旧世界和同名新单位必须无旧局部表现侵入。
5. 实际听 Start / Loop 衔接、松手尾音、短按、反复切换和有效暂停；记录已有样本自然收尾，不声称每声部可停止。
6. 十条独立活动线与密集目标、换图循环、5,000 帧同配置对照，记录 MC / 订阅 / 帧时间 / 宿主丢帧。与冻结失活黑线场景比较不能直接宣布性能提升；需要取得同样可见效果的历史产物或规范化比较输入。

若局部表现需回退，使用本单配套的可见绿色 prism 数据与标准路由；不得重新发布黑色 0.1 占位，也不得重新接回全套 CfxBoot。正式发布、合 main、Issue 关闭仍由全单本地闭包与维护者验收决定。
