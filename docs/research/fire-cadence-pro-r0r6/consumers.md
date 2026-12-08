# 射击周期：生产者、消费者与兼容裁决

冻结基线：`4ff9a888bc7e861e2417440c0b3d43a4e13ebe4d`。本报告对应候选工作树的 R0/R3 施工与 XM214 取证；时间轮和核心提交事务由同目录其他报告说明。这里的“源执行通过”只表示抽取当前 AS2 方法体后在 Node 中执行，不代表 Flash 编译、AVM1 时序或正式部署。

## 1. 结论与范围

确认的主线是：普通射击需要把**理想生效毫秒周期**和**本发提交后计划等待帧数**一起从同一个通道事务传给观察者。纵向联弹只应消费后者来安排本组余弹，扩散密度应消费每次历史射击自己的理想周期。独立手动点射仍保留最小间隔门禁；无计划帧戳的旧生产者继续有明确的下游回退，但“无戳”不构成绕过共享射速预算的理由。

已施工：扩散观察者、纵向补弹分母、重装拾荒者 AI 的重复射速权威移除，以及对应测试。未更改武器配表、伤害曲线、弹药规则、XM214 生命周期或 XFL 资产。

全仓取证明确发现了未经过标准核心的旧模板、动作技能和专属技能。**不能以普通枪械链通过，推导全部已编译生产者已经完成迁移或不存在切换套利。** 尤其是后跳/追猎/绽放技能的专属帧倍率和合批预算，以及导出牛仔旧模板，需要保留各自证据边界。

## 2. 可复现清单与覆盖口径

工具在 `tools/fire-cadence/`：

- `inventory.py`：以 Git 全树路径与 blob 为基线，扫描已检出的脚本、数据、工具及候选新增源文件。输出逐行命中 JSON/CSV、文件 SHA-256、未检出路径与 SWF 清单。所有要求检索的字段均被覆盖；同时补查 `setInterval`、旧 `子弹区域shoot`、`发射技能枪弹`、`手枪射击间隔帧` 和 `gameFrameAdvanced`。
- `inventory-producer-contracts.json`：25 类生产者的来源、周期、调度、门禁、提交、弹药、戳、退休和迁移合同；每类均指向实际源文件。
- `inventory-lifecycle.py` + `inventory-lifecycle-review.json`：重新绑定所有 60 件带生命周期的枪械 XML 与已审阅 AS2。35 件没有额外周期覆盖；25 件存在特殊弹量、伤害、资源、形态或动作预算。**后一类别不等于全部修改射速。**
- `inventory-xfl.py`：对全部 `flashswf/` 和主工程 XML 提取完整 CDATA、导出名和直接 symbol 引用，不复制几何数据；留存源文件 SHA-256，按脚本内容哈希去重归并。BOM 与 XML 声明决定解码，无法证实编码的源明示失败，不盲猜。
- `inventory-swf.js`：复用仓库 `swf-metadata.js`，逐个解析冻结 SWF 的头、类/函数声明和 import，搜索解压后 UTF-8 词项。记录文件哈希及字节位置；不执行 SWF，不把可见字符串当调用证据。
- `inventory-roster.py`：将 `pets.xml` 的全部114个战宠/伙伴身份以及 asset map 另167个角色，与各自项目的静态 symbol 引用闭包关联。281行均出 JSON/CSV；172有静态源闭包、99未找到对应XFL根、10缺asset map关联，后两类保留明确未解身份，不能宣称已迁移。

全量资产补取后的候选扫描覆盖95,000余个源文件，13,000余行词项命中；精确计数见交付的 `inventory-summary.json`，包含本轮新增测试/扫描器，不能据此推算生产调用次数。83,618个XML已全部读取，零缺失、零解码失败；5,262文件含脚本，共35,136块、459,619行。1,365个相关唯一脚本块对应6,499处实例，计时/周期/旧弹药计数/共享核心的候选再归并为91个独立脚本块作重点审阅。原始脚本、每处位置及哈希全部保留。

Git全树的1,047个SWF已全部检查：1,046个正常解析、零解析错误；`flashswf/gk-1-s.swf` 是仓库已知的UTF-16配置伪装后缀，严格只记类型与哈希，不披露正文。160个SWF含相关词项，解析到175,281个函数声明，其中293个名称匹配本专题；这些数字包含历史测试产物。所有缺失/未知编码路径仍在 corpus 中列出，未缺任何 `.as`。后续源编辑以重跑后的机器输出为计数权威。

这些计数不表示 AST 可达性闭包。`commentOnly` 是行前缀提示，不是完整块注释分析。脚本命中、导出名、DOM 引用和 SWF 字符串各有不同证明力度；完整调用图与实机入口仍须原生取证。全量大输出在交付证据包，不作为无治理的大型派生物落进源码树。

## 3. 生产者清单

### 3.1 标准及上下文通道

| 生产者 | 实际周期来源与调度 | 门禁、提交与弹药 | 生命周期与迁移 |
|---|---|---|---|
| 玩家全自动长枪、手枪 | `ShootInitCore` 从装备属性缓存到 man；`ShootCore` 启动持续任务 | 标准 `WeaponFireCore` 交易；`processShot` 每提交消费一次 | 普通链分数迁移；松键、换弹及身份变化不能清尚未结束的预算 |
| 普通半自动独立点射 | 输入边沿与动作容器触发；不继承持续链相位优惠 | 半自动许可与独立 `manualDue` | 保留 D2 向上取整的最小间隔 |
| 枪械师点按/持续链 | 装备周期叠加枪械师 tap/hold 因子 | 同一通道的点按与连射期限，不另设可套利池 | hold 分数迁移；tap 独立最小间隔；切换必须对抗测试 |
| 双枪主副手 | `primaryParams` / `secondaryParams`、各自装备属性 | 主副手各自成功提交、弹匣与期限 | 单手空仓不退休另一手；双手交错独立 |
| 普通 NPC、佣兵、伙伴 | 抵达 `敌人函数.初始化并开始射击` 的单位进入标准链 | 附加射击许可标签、弹药和目标限制 | 默认 90 帧射击窗口；每 10 帧查弹药/时长，每 30 帧查距离。行为结束不等于调度量化损失 |
| 重装拾荒者等常驻双枪敌人 | `EnemyDualGunService.advance` 既有 AI 心跳 | 原 `lane.cadence=ceil` 与 `session.elapsed<due` 是第二周期权威；候选移除，统一交给 `continuousShootAs` | 保留窗口、拉距、范围、作者换弹帧、会话身份。没有新增逐帧全量扫描 |
| 长枪副武器 | `LongGunSubWeaponCore` 的 context 与 `subweaponParams` | 合法实际槽、专属通道、提交守卫 | 与主副手独立；蓄力和特殊动作保持原语义 |
| 标准借主长枪战技 | `BorrowedLongGunShot.run → unit.攻击(scope)` | 原主通道门禁、借射资源事务及 `finally` 恢复 | 不建立新射速池；失败须丢弃候选和临时戳 |
| SBC 大炮 | 按住蓄力、松键 `unit.攻击()`，wrapper 领取本次阶段载荷 | 仍经过标准 ShootCore 门禁；威力/速度/穿透是逐发投影 | wrapper 可以在未进入 WeaponFireCore 前返回 false，核心必须丢弃候选；不能按无限持枪模型推导玩家 DPS |
| XL2/A24 等装备注入 | wrapper 最终调用原标准射击函数 | XL2 成功后增热/额外扣弹，A24 投影穿透爆破 | 继续共享标准通道；不能把附加伤害/资源等同固定单弹预算 |

来源：`ShootInitCore.as`、`ShootCore.as`、`WeaponFireCore.as`、`LongGunSubWeaponCore.as`、`BorrowedLongGunShot.as`、`EnemyDualGunService.as`；完整路径和每列合同见机器清单。普通 NPC 路由并不证明所有战宠、Boss 或已编译人物都使用同一入口。

托管T800已单独闭合到源入口：`data/merc/pets.xml` 的66号身份指向 `敌人-终结者T800`；根帧调用 `ManagedLongGunService.prepareUnit`，把托管快照深克隆到单位，或为合法战宠回退L85A1；长枪攻击帧引用 `things1/LIBRARY/Symbol 248.xml`，后者调用标准敌人射击入口。持久托管快照不承载射击相位，也不接收AI换弹回写。T800近战仍有原作者近战弹体，XM214/M134托管装备仍需要对应机制实机验收。人形佣兵的 `单位函数_fs_佣兵ai.as` 则负责置动作A/B和技能选择，实际枪械绑定取决于被加载man。

### 3.2 旁路、动作技能及 XFL

| 实际路径 | 已证明的合同 | 本期裁决与界限 |
|---|---|---|
| 前警长 `FormerSheriffController.phaseTwoTick` | 手枪以 8 个动作帧重复，设置 `8*1000/30` 毫秒戳，直接调用 `PISTOL_SHOOT`；阶段动作另有换弹 | 保留动作节奏、旧下游归一化。必须检查共享正冷却和浮点整帧边界，见第 7 节 |
| `RockQueenBattleSkill` / 吉他喷火 | 普通模式会改 interval/split 并重初始化；cast 还可直接 `executeShot` 或区域 shoot | 普通枪链和作者技能分开；不以静态 interval 生成单一精确 DPS |
| XPML21 制导齐射 | `tryFireSalvo → fireRockets` 直发至多 5 枚；先验证装备/MP/库存，另行提交弹药，`salvoInProgress` 防重入 | 这是专属技能的多弹体提交，不等同 5 次普通完整枪械提交；不改已有技能预算 |
| 后跳射击 XFL | 主手 `floor((interval+20)*0.7*30/1000)`、副手 `floor((interval+10)*0.8*30/1000)`；均至少 1 帧；快枪可合批为 5 帧纵向联弹，压制机枪再乘 2 | 有明确的独立技能倍率和弹量预算，不能直接换成普通毫秒周期 |
| 追猎射击 XFL | `ceil((interval+200)*0.03/5)` 并受弹匣/动作窗口约束；onLoad、enterFrame 均有生产点 | 与普通持续枪链分别报告，不宣称已分数迁移 |
| `技能函数.发射技能枪弹` | 验证实际枪槽、坐标、威力、消耗，区域 shoot 创建成功后逐发 `WeaponAmmoRuntime.consume` | 未经过 WeaponFireCore。技能切入/退出对普通正预算的封闭性仍需原生验证/最小裁决，不能笼统声称 D2 全路径通过 |
| things0 `主角动画层/双枪攻击.xml` | `setInterval` 是真实未注释代码；独立旧 `手枪射击次数`，调用位置参数版 `子弹区域shoot` | 已取当前 `主角-男.xml` 的站/走 man 引用 `移动射击动画层/双枪上身`，后者调用标准初始化。未证明旧 symbol 在当前标准入口可达，也未证明整个仓库绝不可达 |
| `主角模板牛仔/动作/手枪上身.xml`、`长枪上身.xml` | 从旧 `长枪属性数组` 取周期；`帧计时器.添加循环任务`；直接区域 shoot、独立 `长枪射击次数`；新 passive press 身份只解决旧回调 | 导出 `主角-牛仔` 且父 symbol 明确引用这些上身；asset map 登记不等于目前正式玩家会选中该模板。独立旧链未迁移 |
| 重装拾荒者 `双枪攻击.xml` | 明确调用 `_root.敌人函数.初始化并开始射击`，进入本次兼容的 service | 源码入口已闭合，真正的帧播放、换弹、停帧和编译资产仍待 native suite |
| CF6 教程炮台、剧情军火、救援、WarlordDog、Phoenix | 各自动作帧/场景阶段决定直射、射线或爆破 | 保留作者节奏，不能把任何名为 interval 的字段视为常规枪周期 |
| 爆破散射、定时引爆、刀口、死亡被动等次级弹体 | 由命中、死亡、弹体或动作生命周期触发 | 属物理弹体生成，不新增枪械提交预算，也不施加每秒 30 物理弹体上限 |

### 3.3 全量资产追加发现与编译证据

**CF6特种兵、精英与教官不能按“经过ShootCore”直接归为已迁移。** `FixedActionWeapons.as` 的 `cf6FixedSlotReady` 同时检查作者 `observation.frame` 期限和 `getTimer()` 期限，成功回执再次写 `ceil(interval*30/1000)`；精英还保留 `EliteAI` 的 `soldierClock/eliteWeaponCooldowns`。这组外层作者预算已在6个实际XFL中出现，与普通通道不同。本期不修改其动作程序/伤害预算或生成XFL，明确保留旧节奏，不声称已恢复分数平均射速。

`SoldierSubweapon.as` 也自行维护 `soldierSubweaponNextAt` 与 `state.nextFireTime`。标准 `LongGunSubWeaponCore` 停止维护墙钟字段，不等于删除作者扩展自己的字段：该特殊入口仍在成功后写它；首次比较是 `getTimer()<state.nextFireTime`，undefined 与旧初值0均不会满足这个比较。不能为兼容这一扩展，向全部标准副武器恢复墙钟镜像。它仍须独立原生回归。

另有大量按动作帧直接生产物理弹体的路径。例如假小子机枪手 `Symbol 1574.xml` 的 `onClipEvent(enterFrame)` 直接发加强普通子弹；收割者无人机 `sprite31.xml` 在动作片load时发穿刺弹。所审片没有标准弹匣消费，不应把静态枪械interval套到它们身上。反过来，`Symbol940/945/959` 用墙钟重复调用的是 `子弹区域shoot表演`，不能仅因名字含shoot就算作额外真实射击。原脚本清单已分别标记表现、位置参数出口、属性对象出口和技能出口；近战/爆破/怪物技能的海量重复片只保留完整机器清单，不借本期重制。

现役冻结SWF的声明证据显示，`asLoaderShared.swf` 定义ShootCore、WeaponFireCore、WeaponSpreadRuntime与EnhancedCooldownWheel，`asLoaderLogic.swf` 定义EnemyDualGunService；历史TestLoader/NativeHost也有其自己的旧类副本，不能将它们视作运行时权威。所有冻结SWF都未出现新计划帧戳，候选代码尚未编译。主游戏、things0、牛仔库的SWF头为30FPS，而asLoader包头为24FPS；注入包头的值不证明战斗有效逻辑帧率为24，本期权威仍是现役ServerManager的gameFrame合同。

后跳/追猎来源：`flashswf/arts/things0/LIBRARY/容器/...`，共同消费函数在 `scripts/逻辑/单位函数/单位函数_雾人_手枪搓招指令.as`。后跳的霰弹枪按扳机消费一次，其他枪类可按合批后的霰弹数扣除；这与普通纵向枪械的扣弹方式不同，扫描必须分别建模。

## 4. 消费者清单与周期字段

| 消费者 | 冻结基线语义 | 候选处理 |
|---|---|---|
| 重复任务、射速锁、半自动链 | 真正的射击期限，有重复权威风险 | 同一合法通道事务管理；消费者不反向调度 |
| 后摇、`射击最大后摇中` | 动作/表现状态，不能代替射速许可 | 不据后摇结束提前解锁 |
| `WeaponSpreadRuntime` | 500ms 窗口，`count*ceil(interval/frameMs)/window` | 迁移戳使用历史每发理想周期质量；旧生产者保留原算式 |
| 纵向联弹 auto fill | 整数 Bresenham，旧分母 ceil(ms/frameMs) | 优先本发实际计划帧数；显式正数 fillrate 保持最高优先级 |
| `WeaponAmmoRuntime`、`FireEventComponent` | 标准每完整提交一次 consume | 不按帧差额外消费，不按普通 split 重复扣弹 |
| `ammoCost` / magazineRemaining | 标准纵向枪的显示等效弹量，不是 consume 倍数 | 保留；M134 的 capacity60、split5 代表 60 组/300 物理弹体，不是 12 组 |
| XM214 `updateBullet` | 另加 split−1 扣弹 | 保留其例外，不能把普通 ammoCost 推断套进去 |
| XL2 wrapper | 理想 interval/2000 增热；ceil 周期只决定停火散热宽限 | 新理想毫秒语义可直接消费；不是第二射速门禁，不因发现 ceil 就删除 |
| 钛合金 P90、灰蛊、暴击、破击、附伤、资源被动 | 依赖成功提交/命中/真实槽身份 | 提交次数恢复会改变触发总量，列数值异常；不改玩法预算 |
| Tooltip 与离线平衡 | 配表理论周期、弹量和 reload 模型 | 分别呈现持续极限、有限窗口、有限弹匣及特殊路径；不把同比射速差直接当所有实战 DPS 差 |

字段合同：

1. `发射间隔毫秒` 是本次合法生效的理想周期。
2. `发射计划帧数` 是该成功提交后计划等待的逻辑帧数，类型为 Number，有限、整数，范围 `1..60000`。
3. 两字段由相同 pending 通道事务盖戳；旧模板复用时必须清掉上发计划戳。消费者不能重新计算一个与计划矛盾的期限。
4. 正规迁移路径不把戳挂在共享装备配置或持久 value。BulletFactory 的对象联弹/透明弹路径浅拷贝完整 props；MovieClip 路径以 props 作 initObject，现有传播足够，不新增工厂白名单。
5. 无计划戳仍有兼容口径；它与“免射速门禁”无关。

**枪械师新按下的交接例外必须单列。** 冻结基线已要求首发按tap倍率盖当前发的毫秒戳，随后按hold周期安排连射；
现有 `GunslingerDualCadenceTest` 的initial/fresh press与held continuation断言保留这个合同。
因此，两字段同一事务产生，不代表它们在该首发描述同一个下一周期。
例如基础75ms、GS10首发：`发射间隔毫秒=63.75`，下一理想周期 `lane.phase.intervalMs=93.75`，计划3帧，独立点按最小2帧。
后续held发的当前毫秒戳与下一理想周期均为93.75ms。
纵向联弹优先计划帧，所以首发补弹跟随hold等待；扩散保持当前发tap质量。任何调度oracle应读phase的下一理想周期，不能用首发tap戳反推。

## 5. R3 实现与反证

### 5.1 纵向联弹

只改组装阶段的分母选择，未改整数补弹更新循环：

- 有效显式正 `每帧补弹数`：仍为 `ceil(rate*4096)/4096`。
- 否则有效 `发射计划帧数=D`：`N=split-1`、`D=本发实际计划帧数`。
- 否则有效旧毫秒戳：`D=ceil(ms/frameMs)`。
- 无有效输入：原每次有效更新补 1 发回退。

首颗在组装时生成；第 k 次本组更新后，总生成数遵守 `1+floor(k*(split-1)/D)`，在 D 次更新补齐。显式 fillrate 可以跨越下一发提交，仍保留其覆盖权威。仅新计划戳要求有限整数上界；没有以位运算先强制转换导致回环。

补弹更新由 `ChainUnitManager` 的 layer `onEnterFrame` 驱动，入口有暂停门。新周期轮由 `ServerManager` 的 `frameUpdate` 驱动。源码不能证明二者的 Flash 回调先后顺序。已执行两种顺序的反证：前组最后一补先执行/新组先创建，均无漏补、重置或重复补弹，因为累计器、count、bullet 引用都属于组实例。**此证明只覆盖组间独立性，不证明实际弹体同 tick 可见顺序。** 出生当拍是否先被更新，仍可能表现出一个原生 tick 的视觉相位差，必须采集实机戳。

### 5.2 扩散抑制

500ms 窗口、包含当前发、左边界排除、`.5+.5*density` 曲线、移动额外散布、RNG 消耗和适用弹种全部保留。

比较三种归一化：

- 旧 ceil 周期：75ms 在快速连射时仍按100ms质量计入，使收束恢复过快消失；迁移后不适合作为理论密度。
- 当前理想周期乘旧 count：固定周期正确，动态变速时会把历史200ms事件突然重解释为40ms，缺乏时间因果。
- **每发历史理想周期质量求和**：本次采用。`density=min(1,Σ max(1,interval_i/frameMs)/windowFrames)`。低于一帧按完整提交上限饱和为一帧；split 不参与完整提交密度。

为保留既有 `state.total` 次数合同，既有 `counts` 数组采用扁平 `[count,weight]`，不另建数组，不逐发创建对象/数组/闭包；增加一个 `weightTotal` 标量。30FPS 每武器由 15 个 count 槽变为 30 个数值槽，状态仍有界。旧生产者无计划戳时仍使用原 `count*ceil(当前周期)`，包括旧路径任意变速的严格 parity；不借兼容迁移重新解释旧技能窗口。

时钟改为每次观察时惰性读 `_root.server.gameFrame`。删除原 frameUpdate 订阅、自增回调和 `_lastFrame`；`_clock` 仅保存上次读到的权威快照。server 实例替换或帧回退增加 epoch，退休旧窗口。暂停不推进窗口；没有墙钟追赶或第二时钟。

## 6. XM214 现有语义与不能伪精确的部分

证据：`data/items/武器_长枪_压制机枪.xml`、`scripts/逻辑/装备函数/XM214-CageFrame.as`、`DressupInitializer.initialize`、`ShootInitCore.initLongGun`。

- XML：interval15、split1、capacity360、纵向机枪联弹、自动补弹。
- 生命周期默认：min5、max12、increment1、decayDelay10、weaponAttributeValue150、maxVisualSpinSpeed8。
- 初始化先置 `shotgunValue=5`，再订阅预射击事件；每次事件先加 1，所以在正常合法持续提交下前几组为 6、7、8、9、10、11、12，随后维持12。该事件在最终派发之前，不能把所有异常事件也称为“成功射击”暖机。
- `updateBullet` 在标准 consume1 之后再加 `split-1`，并对末匣 clamp。因此 XM214 按物理弹量消费，与普通 M134 的纵向组不同。
- EquipmentTick 有效时、枪引用存在才增加生命周期 `currentFrame`；停火超过10后，在差值模10等于1的帧递减1，最低5。视觉转速由5..12归一化到0..8；没有真正的动态周期曲线。
- 初始化会写 `target.长枪属性.interval=150`，但当前 `DressupInitializer` 的同姿态换装/签名变化分支，先 `ShootInitCore.initLongGun` 再 `updateLifeCycles`。因此**源码允许 man 先缓存15，属性后变150的差异路径**；新建 man 在不同时间初始化时又可能读150。不能仅看 XML 或生命周期最后赋值就宣称实际射速统一。

条件数值只用于验证方向：若实际周期150ms，旧5帧为6组/s，分数4/5帧平均6.6667组/s；满热12颗时为72→80颗/s。若有效缓存仍15ms，则触及30完整提交/s上限，满热理论为360颗/s。这两组都不是已完成战斗实测；有限360弹匣和衰减还会改变平均结果。本期保持 XM214 机制，不自动修其覆盖顺序来“顺便统一”为150ms。

原生至少覆盖：其他姿态装备、同长枪姿态替换、属性刷新、重建man/过图，逐次记录 XML interval、实际属性 interval、man缓存、提交frame、split、shot前后和事件顺序。

## 7. 竞争假说与新增风险

| 假说 | 源码反证/结果 | 验收边界 |
|---|---|---|
| 全部射速损失都来自时间轮 ceil | 不成立。AI窗口/距离、射击许可、动作容器、牛仔旧轮、后跳/追猎技能都有独立节奏 | 主流无阻断连续链可单独定量；实际战斗须记录拒绝原因 |
| 修重复任务即可恢复 NPC 双枪 | 不成立。EnemyDualGunService 原先另有固定ceil门禁 | 本候选已移除此重复状态；17项源执行适配检查通过 |
| `_root.帧计时器.当前帧数` 是暂停冻结战斗时钟 | 不成立。ServerManager 先增加raw，再采样一次暂停推进 gameFrame | Spread和新周期使用现有gameFrame；链的原生tick顺序仍待测 |
| 后摇释放即允许下次射击 | 不成立。后摇是动作状态，不能清仍有效的周期预算 | 核心对抗测试与native停帧/换弹验证 |
| `ceil(interval*30/1000)` 与作者帧合同完全等价 | 不成立。JS源执行实证 `8*1000/30` 再乘30000为 `8000000.000000001`，严格上取整定点会得到9帧候选 | 已修：legacy direct与独立tap精确沿用旧 `ceil(ms/(1000/30))`，共享manualDue/同帧门禁；continuous定点算法不吸附epsilon。核心源执行套件已保留Sheriff `[0,8,16,…]` 反证，原生仍待执行 |
| 同 tick 前组补完与下组出生必然按固定顺序 | 无源码证明，两个不同驱动边界 | 两顺序组状态反证已过；实际视觉/碰撞顺序待AVM1 |
| XM214恒15ms或恒150ms | 两种简单断言都证据不足 | 初始化覆盖顺序必须纳入原生矩阵 |
| 武器所有 skill 都等于 BorrowedLongGunShot | 不成立；动作技能还有真实直发/特殊合批/特殊扣弹 | 不自动改玩法；不能据标准核心通过宣称所有旁路无套利 |

## 8. 测试、成本与本地交接

已执行：

- `consumer-tests.js`：149,907 个断言，通过。10,000 个旧归一化 parity 样本；10,000 个动态历史质量 oracle；窗口边界、暂停、实例/epoch、无效戳、同帧合桶/存储有界；所有1..127分母×代表性split；128/129/60000长分母；显式fillrate覆盖；两种同tick顺序。
- `consumer-enemy-tests.js`：17项，通过。执行真实 EnemyDualGunService 与 FireCadenceState 方法体，ShootCore是明确的边界桩；验证适配层不再二次量化、两通道75/80ms期限、暂停、有限AI窗口、空仓单手退休、范围/死亡门。核心集成由主测试另证。
- `inventory-lifecycle.py`：60/60已审阅，未匹配review=0、XML错误=0。
- `consumer-fixture-check.js`：6个新增适配的原生fixture共134个方法体，经类型擦除后语法解析通过；BOM通过。未执行方法，不是CS6编译。
- 自有AS2文件BOM、`git diff --check`通过；原生业务断言没有降级。

原生测试源码已扩展：`WeaponSpreadRuntimeTest` 保留原倍率、桶数、弹药、RNG与移动惩罚断言；刻意同帧重复的统计测试明确直接调用观察者，不真实发射来绕过新门禁。射击集成中的后续发增加合法3帧推进；空匣后检查commitGuard确实被触达。新增75ms历史质量及3/2/2/2/3纵向补弹。`EnemyDualGunServiceTest` 使用有效gameFrame夹具，固定ceil断言升级为累计Never-Early期限和上一发计划戳一致性，增加75/80ms在120帧内54/51发与同帧重复心跳。

另外6个受新有效时钟/提交边界影响的原生fixture已前置适配：

- `PistolRecoilCoreTest` 删除对已退休helper的调用，改用真实continuous提交加既有后摇排程。第二轮先到两手真实期限，再验证两手确实提交；清理同帧重按新增明确拒绝/预算不变断言，再到合法帧重建后摇，旧晚回调仍必须失效。失败路径增加实际方法触达计数，防止冷却早退造成假通过。
- `WeaponAmmoRuntimeTest` 注入gameFrame，把旧 `nextFireTime` 幽灵断言换为真实通道 `manualDue`；普通枪弹药准入用例提供有效MovieClip枪口与100ms周期，仍由原拒绝guard证明到达弹药检查后、不消费弹药。
- `Sam4SbcCannonTest` 与 `PileBunkerM7Test` 只补合法gameFrame推进/恢复；原作者阶段、资源与副武器断言保留。`PileBunkerClassicTest` 的目标是近战/表现，不经过新增周期门禁，不作无关改动。
- `ShotTimelineTest` 提供有效隔离枪口和时钟，失败guard必须真实触达；成功事件、视觉时序和原弹道坐标断言保留。
- `Dual870Test` 原本同帧连续调用射击核心，属于新D2明确禁止的前提。候选先验证同帧及正冷却内切形态不能额外提交、期限和ammo不变，再在合法期限构造原“转换中第一发”和“Q先于equipment tick的反向末发”，保留所有原弹种、速度、威力、弹药和技能冷却断言。

这些属于**更正测试前提和增强到达证据**；未把旧的违法早射期望改成无条件成功，也未以静态解析宣称原生套件通过。

源码成本：Spread减少一个全局逐帧订阅及一项全局状态，单次观察增加历史质量写入、过期桶质量扣除和类型/范围判断；没有逐发分配。纵向组装增加计划戳判断，补弹热循环不变。敌人双枪减少每会话4个重复周期标量、ceil初始化和成功后due写入，但每个既有AI心跳会调用标准门禁；这项调用成本需真实AVM1计数，不能用Node耗时声称净加速。

复现命令（仓库根目录；输出路径由接班者选择）：

```sh
node tools/fire-cadence/consumer-tests.js
node tools/fire-cadence/consumer-enemy-tests.js
python3 tools/fire-cadence/inventory.py --output ../fire-cadence-evidence
python3 tools/fire-cadence/inventory-lifecycle.py --output ../fire-cadence-evidence
python3 tools/fire-cadence/inventory-xfl.py --output ../fire-cadence-evidence
python3 tools/fire-cadence/inventory-roster.py --output ../fire-cadence-evidence
node tools/fire-cadence/inventory-swf.js --output ../fire-cadence-evidence
node tools/fire-cadence/consumer-fixture-check.js
```

本地已有直接执行入口：`scripts/run-weapon-spread-tests.ps1`、`run-weapon-spread-lifecycle-tests.ps1`、`run-enemy-dual-gun-tests.ps1`、`run-player-manual-input-tests.ps1`、`run-weapon-ammo-tests.ps1`、`run-sam4-weapons-tests.ps1`、`run-pilebunker-m7-tests.ps1`、`run-weapon-animation-tests.ps1`、`run-dual-870-tests.ps1`；按现役脚本在隔离测试环境串行运行，保留新鲜编译/trace与产物身份。

本地必须继续：真实 CS6 编译；将 source-ahead 三包按仓库现役流程构建候选；运行 spread、联弹生命周期、EnemyDualGunService 的现有 TestLoader；绑定实际SWF/manifest/path身份；采集 Server.gameFrame、raw帧、通道、计划帧、组ID、fillN/fillD/累计值/count、成功提交与ammo前后。重点反例是2帧和3帧联弹交错、Sheriff整帧8、动作技能切入/退出、XM214初始化矩阵，以及同路径实例重建后的旧回调。

本报告没有 compiled、candidate_executed 或 e2e_verified 结论。源码和源执行测试已把确定性研究前移；剩余阻断是已列明的原生闭包与少数既有特殊路径，不应再次从零做全仓开放式研究。
