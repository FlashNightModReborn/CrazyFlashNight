# CFN-525 生产链与复用边界审计

基线 `7ecf4872aba7fe6f4a1333c6ab707042e0e33e1e`；tree `e46e486039ffbf140f887ae81b8c65bb781ee932`。
只读源码取证与 JavaScript 方法体实验；真实 FP20、CS6、Host socket、实际受击扣血均 `NOT_RUN`。
独立预测先存于 `independent-chain-prior.md`（SHA256 `59acc5682d0c712ddd109c529e3cf5a211c784294b1d24191fc1c06f2c7579fe`），之后才接收 E1–E5 摘要。未读可选领单包。
下文 `S/` 代表 `scripts/类定义/org/flashNight/`。行号均属于冻结基线。

## 1. 一发的顺序与归属

| 阶段 | 真源 | 实际行为、坐标与有效期 |
|---|---|---|
| 主动目标选择 | `flashswf/arts/new/瓦巴杰克/LIBRARY/特效与子弹/自瞄准星特效/自瞄准星.xml` 25–45、52–60、97–141 | 准星初始化调用发射者按距离索敌；按循环刷新。enterFrame 将所持追踪目标名字写到发射者.攻击目标；互动键释放触发切换。目标引用与名字是两层身份。 |
| 准星显示 | 同文件113–122 | 显示用目标 `_x/_y` 减中心高及浮空高度；中心高使用 truthy，身高比例无有效值兜底。不能用可见准星证明出射或命中。 |
| 输入请求 | `S/neur/Server/ServerManager.as` 915–976 | 会话普通对象owner、世界stamp、keyboard epoch绑定；最多一条in-flight，每系统帧至多一请求。返回后读取当前world矩阵，未按每颗弹跨端请求。 |
| 输入样本 | `S/neur/Server/WorldAimWire.as` 4–47、50–72 | 来源stage坐标1/256量化；接收要精确请求号且请求年龄≤3；消费年龄≤3，再 world.globalToLocal。保留pointerEpoch、geometryVersion、sequence；同帧短按可被多个合法消费者共用。 |
| 目标/指针采样 | `S/arki/unit/Action/Shoot/TacticalAimController.as` 199–281 | eligible核查世界、姿态、武器、技能会话。主动期间同路键盘优先，鼠标只在被准入按键时接管；姿态采样 `poseOnly=true` 不扫描hover。原始worldX/Y后转到man-local供枪姿；worldZ另存。 |
| 枪姿求解 | `TacticalAimController.as` 334–382；`GunPoseMath.as`160–198、228–250 | sampleAngle用已选点；长枪先解腰肩偏移、转向和有限收枪；独立手枪每手独立。姿态有限不是弹道命中证明。 |
| 开火准备 | `S/arki/unit/Action/Shoot/ShootCore.as` 344–388、467–502 | 原通道频率/动作许可成立后，先发射击事件，再prepareStandardShotPose。核普通对象pose token、ready；此后取枪口引用，鼠标还用 probeOnly=true 复核实枪口前向许可。通过才进入具体发射。 |
| 实际持枪更新 | `S/arki/unit/Action/Shoot/PersistentGunRig.as`192–204、437–510；`CowboyLongGunRig.as`197–199、734–775 | prepare设置preparing并syncPose，重新取目标，阶段化显示矩阵后更新实枪口；开火准备不额外积分一次后坐。不能用静态初始枪口替代。 |
| 发射事务 | `S/arki/unit/Action/Shoot/WeaponFireCore.as`70–174 | pause/参数/节奏/弹药/特殊武器门；捕获持枪代次；本发计划帧数盖戳于147–152；可经prepareShot换实际端点；processShot发布。 |
| 普通弹扣费与真实枪口 | `S/arki/unit/UnitComponent/Initializer/EventComponent/FireEventComponent.as`41–59 | 普通发射先consume；随后updateMuzzlePosition，用枪口父级 localToGlobal→gameworld.globalToLocal，写shootX/Y；shootZ=owner.Z轴坐标（WFC428–441）；设本发散射，再applyAimingLogic。新拒发不能移到扣费后而造成吞弹。 |
| 瞄准投影 | `WeaponFireCore.as`278–350、357–388 | 固定枪口方向明确退出。手动再读取当前指针，实际点源决定借目标Z/点地/仰射；主动回读攻击目标名字、重算注记瞄点。XY采用主轴速度上限；|dy|<1时旧ZY仿射冻结出生Z。普通榴弹与纵向机枪主动额外写按时间的深度快照。 |
| 提交弹体 | `WeaponFireCore.as`177–258；`scripts/逻辑/战斗系统/战斗系统_fs_lsy_aka_重写子弹生成逻辑.as`115–135 | 本发扩散、特殊生效门、表现身份、临时钩子后派发；派发完成清理临时瞄准属性并恢复模板shootZ；特殊计费按回执、成功后commit节奏与后坐。不能把创建观察回执等同普通弹另一次扣弹。 |
| 机枪弹组 | `scripts/逻辑/战斗系统/战斗系统_fs_联弹管理.as`687–827、854–918 | 本发冻结的计划分母D、分子split−1逐帧补弹。补弹期间父锚点复位原始枪口；实际单元在局部坐标向前。父弹Y不是弹组全部实体的位置。 |
| 机枪纵深与路径 | `S/arki/bullet/BulletComponent/Chain/ChainGroup.as`115–189 | axialAdvance=sqrt(vx²+vy²)；接触Z按轴向距离，并在目标深度停止外推；路径12px增量查X/Z地图及Y>Z地面；已查前缀可复用，阻挡后不越过。 |
| 运动 | `S/arki/bullet/BulletComponent/Movement/LinearBulletMovement.as`82–112 | 常规显式运动用Y→Z仿射；深度快照按本弹倒计时更新。补弹父锚点复位时自动深度计时重置；手动点地不重置，越过落点时把Y设Z+0.05交严格地面检测。 |
| 碰撞时机 | `scripts/逻辑/战斗系统/战斗系统_fs_lsy_aka_重写子弹生成逻辑.as`139–143 | frameEnd统一processQueue，不得假定与姿态采样的enterFrame事件顺序完全一致；需要原生时间戳。 |
| 候选与接触门 | `S/arki/bullet/BulletComponent/Queue/BulletQueueProcessor.as`3173–3192、3565–3673 | 取每帧阵营排序缓存；接触局部Z→严格Z范围→活体/无限飞门→XY宽相→窄相/穿刺bridge→gunReachable→每目标穿刺预算，之后才写hitTarget并结算。拒绝位置必须逐项记录。 |

**H4降级说明。** 源码确有多次sampleWorldAim，但其同一系统帧读取缓存，不意味着每次都会得到一个新Host位置。正常同步调用栈中“Host回包恰插入prepare与processShot之间”尚无证据；模型强行让每次调用返回不同点只证明防御边界。真实风险还包括同步pre-fire/processShot订阅者改world矩阵/身份。独立手枪有plan目标点一致性门；长枪没有同样字段检查，但不能仅凭此宣称已复现原生竞态。

## 2. 几何与目标缓存：可以复用什么

- `AABBCollider.updateFromUnitArea`457–468 调用 `unit.area.getRect(_root.gameworld)`，得到当前显示平面的left/right/top/bottom。该框已经吸收显示树缩放、镜像、姿态与浮空，不再扣浮空高度。
- 该方法 `_currentFrame` 检查被注释（458–461），没有可读的可信geometry freshness stamp。
- `TargetCacheUpdater.updateCache`246–268 仅在阵营版本改变时重新收集，并在491/514刷新AABB；通常刷新路径270–297只取现有collider的left/right排序。
- `TargetCacheProvider.validateCacheValue`235–251 用帧间隔/版本核对列表缓存；`updateInterval=1` 不证明 `getRect` 每帧执行，更不证明出射前执行。
- `Mover.as`153、203、425等常规移动后主动刷新框；倒地/起身、LiveAppearanceUpdater也有显式刷新。只要其他资产用直接坐标/area变动而未走这些路径，就存在旧框的可能。
- `BulletQueueProcessor`3585–3589直接读同一aabbCollider并假定由更新方维护；不调用已独立存在的 `BulletColliderHandler.checkBulletCollision`27那次刷新。不能拿后者证明现役队列必刷新框。
- 列表由缓存内部持有、按帧借用，不可跨帧保存数组；单个目标MovieClip也不能当跨卸载实例身份。准星自身使用普通对象session，目标仍按名/引用，需要原生同名替换反例。
- 廉价点读取若仅信任有效框数值，可做到常态O(1)、零临时对象、零显示树查询；它依赖资产维护合同。最小接入应明示“框不可用/新鲜性未知”降级；若每次无条件getRect，便没有零成本缓存收益。

## 3. 主动、手动、点地的第一处分歧

### 主动低枪口

E1受控输入：muzzle=(0,200,194)，目标origin=(90,420,420)，通用中心高75→aim=(90,345,420)。轴长170.660482。首12px路径样本：Y=210.195682，Z=209.891201，差0.304481，使 `gunReachable`183 的严格地面条件成立。
这在真实结算之前；若仅在终点检验Z对齐会漏掉。
手动有效装备路径会先 `shootZ=shootY+1`（WFC302–305），自动没有这段。候选把194改为201同时改变了物理出生深度7，虽未移动视觉枪口，也不能称为“轨迹完全不变”。应有允许量、旧出生/改后路径的遮挡约束与超界拒绝，窄墙或深度边界是必须交付的反例。

### 手动边界

`hover`153–195 取排序敌人列表，先按actor-origin的X/Z圆距过滤，再比较到AABB的距离，16px内可借纵深；没有AABB时退到注记中心32px圆。多个框内score都0，则比较框心距离，再按名字排序，没有前排/后排用户意图信息。
`samplePoint`237–250 始终保持指针XY，只改变worldZ/source。出框不是XY吸附，仍可能使地面终点或Z命中完全变化。
主动期间鼠标未按有效键则回主动，按键优先则仍按原主动；释放应当恢复原语义，不把滞后目标缓存变成黏靶。

### 准星与点公式

准星XML117用 `中心高度 ? ... : ...`，UnitUtil36用 `中心高度 != undefined`：中心高0时分别75与0。准星身高缺失且有浮空高度时无兜底；TacticalAimController85–89和WFC326–330有正有限身高兜底。已存在的显示/出射不一致不能靠统一“框心”一句话掩盖。

## 4. M134真配置与发射相位

| 项 | 真源与结果 |
|---|---|
| 原装 | `data/items/武器_长枪_压制机枪.xml`303–321：split5、diffusion7、interval150ms、velocity50、纵向机枪联弹-加强普通子弹、bulletsize25。 |
| 磁稳 | `data/items/equipment_mods/高等材料_枪械专用.xml`551–565：merge后缀次级穿刺子弹，压制机枪interval+100%=300ms。 |
| 前缀 | `S/arki/item/equipment/PropertyOperators.as`348–360：新值不带“-”时保留原前缀，结果纵向机枪联弹-次级穿刺子弹。 |
| 属性投影 | `S/arki/unit/Action/Shoot/ShootInitCore.as`576–599：split→霰弹值、diffusion→子弹散射度、velocity→子弹速度、bulletsize→Z轴攻击范围。 |
| 相位 | `FireCadenceState.as`29–50：150ms=4.5帧，首次ceil为5，连续保持相位4/5交错；300ms=9帧。若其他属性或技能改周期，实际D按本发有效周期，不能硬编码配置值。 |
| 补弹 | `联弹管理.as`886–905直接用本发计划D，N=4；出生先1，D4增量[1,1,1,1]，D5[0,1,1,1,1]，D9[0,0,1,0,1,0,1,0,1]。 |
| 随机流 | 组装917初单元一次 `_root.随机偏移(diffusion)`；后补每单元796一次角散射、797一次轴位扰动。单发split5常规出生完整需9次随机偏移调用。不能让各候选因早退不同而分享同一可变随机流。 |
| 父锚点 | 补弹期间825–827复位；机枪接触Z由Group补偿。整发、每目标、每段必须分别计；联弹包络不能等同逐粒精确弹幕。 |

以上不宣称原装/磁稳的真实原生弹组已跑；实际velocity受投影、散射和主轴限幅，不是欧式速度永远50。

## 5. 两个不同消费者的实跑与复用裁决

执行：`node lab/consumer-readonly.js GAME_REPO OUTPUT_JSON`。标准Node内建库，绝对或相对游戏仓路径显式传入，不修改源仓。
运行提取 `UnitUtil.calculateCenterOffset`、`TrackTargetCallbacks.create` 和 `G1111` 的 `onProcessShot` 回调方法体，抹除AS2类型后在受控JS对象中执行。结果 `evidence/consumer-results.json`，7项检查。

### G1111：选点可共享，整套发射不能直接共享

`G1111.as`129–155 在pre-fire、158–185 在processShot都计算磁轨弹方向；332附近激光用UnitUtil.getAimPoint；激光角度限制±45°、搜索周期与目标所有权都属于该武器。充能步枪62–67另走授权直伤settlement/injectHit，不能强制转换为普通飞行弹。

回调受控样例muzzle=(0,200,194)、target=(90,420,420)，真源结果vx31.034483、vy50、ZY比例=420/345=1.217391。它不写Z偏移，按默认offset0表达式在枪口Y200映射243.478261，不能锚定194；这不是实际出生值，实际弹体仍从shootZ出生，首运动再按表达式跳变。正确穿过两个指定端点的仿射系数1.558621、偏移−117.724138，仅用于独立对照。
因此既有G1111自己的深度/调用顺序应单独治理，不能把其错误一起带进通用点接口，也不能用本单顺手改生产。

附加只读风险：激光当前取gameworld-local点后直接 `长枪.globalToLocal`（329–334），没有先world.localToGlobal。镜头存在非恒等矩阵时可能混坐标；需原生确认适用装扮层级，本轮不据此宣称实机故障。

### 追踪弹：可共享当前点读取，不可共享直射快照

`TrackTargetCallbacks.as`51–106 每tick读取目标中心并计算当前LOS、前帧LOS差和角度修正；首次只初始化LOS，目标失效41–48清空指令并回SearchTarget。`MissileMovement.as`141–151在首运动捕获flightZOffset，263–275按运动与该偏移更新Z，完全不同于普通直射本发目标深度冻结。

实跑：控制目标从(300,220)移到(260,245)，导弹位(0,120)，中心高75。LOS 4.763642°→10.885527°，第二tick得到0.169770rad/frame导引要求；死亡后指令0并进入SearchTarget。这只是回调输出，不代表实际导弹转这么多，后续运动有转向/速度限制未执行。

**不能照搬的反例：** 对该移动目标若将第一次瞄点/XY-Z快照冻结给追踪弹，第二tick会丢失上述LOS变化；反过来将追踪弹每tick重解接入普通子弹会变成隐性追踪。共享层最多返回“这个时刻这个已选目标的有效XY/Z及来源”；调用频率、目标绑定、提前量、弹道/转向、爆炸和点地由消费者持有。

## 6. 原生接手需要观测、离线不能签的项

1. M134实际装扮在极俯射、近身、镜像、准备与回弹阶段产生的枪口、枪轴；不能只用测试对象的固定口。
2. 目标area在缩放/翻面/倒地/浮空/切帧前后getRect、aabbCollider值与取样时序；尤其cache hit但area变化。
3. 同名目标MovieClip删除重建后的准星持有引用、攻击目标名字、dispatcher普通对象身份，及世界epoch切换。
4. Host同帧样本一致性、geometryVersion撤销、键盘优先、主动期间鼠标接管与释放；必须是真Host桥与UI输入，不是只改对象字段。
5. 逐发出生、补弹相位、首路径采样、XY/Z淘汰、前排阻挡、MISS/免伤/实际扣血和实际弹药/冷却回执。
6. idle/跟瞄不射/持续射击/重叠N目标/多消费者同帧，交换顺序成对运行，分列调用计数、原生微测与整帧P50/P95/P99/GC。

## 7. 最小接口边界建议

候选接口只接受已选目标与调用者预分配out；返回worldX/worldY/worldZ、pointSource、geometryStatus、target普通对象身份与采样帧。普通输入字段由调用方有效性验证，不新建每粒对象、全局目标索引、每帧全量getRect或瞄准历史系统。
“读取框心”可以作为廉价候选，不宜称“通用可命中求解”：中心可能遮挡/枪口后/超射程；取点与路径可达是两门。若独立留出显示框心有常态净退化，允许否决并保持局部出生/手动意图分别治理。
