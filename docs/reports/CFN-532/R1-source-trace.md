# CFN-532 R1：真源链、发射事务与复用边界

## 结论与证据范围

本审计固定于 commit `7dec25f1acabc77ae7a2dad04075d83f9700a5bf`、tree `86002e46e162730961598399502d3df233e17bb6`。没有改生产代码、没有依赖 #525 P2/P3 或 #530 的候选，也没有执行开发机或 Flash Player。

最早可以明确指认的弹道偏离在 `WeaponFireCore.projectAimPoint`：它将目标相对真实枪口的差向量直接投射为显式 `速度X/Y`，不检查目标是否位于枪口实轴前方。角色已经转向目标，仍可出现目标在角色前方、枪口后方的情况。隔离工具 T14 直接运行该生产方法链，输入角色 x=0、朝右、枪口 x=100、实轴 +X、当前目标 x=30，得到速度 `(-28,-30)`、前向点积 -28；此时朝向、攻击目标、射击意图都未改变。这证明反向投射不要求转身失败，但不证明某原生动画必然生成这套具体坐标。

拒射的事务位置比几何公式更先需要守住：普通枪 `processShot` **先扣弹，再刷新枪口，再执行瞄准**。在 `applyAimingLogic` 或 `projectAimPoint` 内决定“不发射”已经晚于扣弹。现有 `executeShot(commitGuard)` 位于扣弹前，但它发生在 `updateMuzzlePosition` 之前；研究接入必须自己读取已准备好的最终枪口，并限定不会在后续特殊 `prepareShot` 分支替换端点的生产者。

交付的 `research/transactions.cjs` 已实际运行：**15/15 PASS，1 个有意错误的 late-drop 负控被杀死**。这是生产 AS2 方法体在 Node 中执行的证据；显示树、发射器、部分协作者是显式夹具。`BulletFactory` 的真实装配、BQP 伤害结算、原生碰撞、实机动画和 AVM1 帧时均为 **NOT_RUN**。

## 1. 来源索引

所有行号属于上述冻结 commit。下表把简称固定到完整路径；后文 `WFC:173–174` 等引用均指此表中的 `file:line`，不会随远端 main 变化。

| 简称 | 文件 | 关键行 |
|---|---|---|
| SC | `scripts/类定义/org/flashNight/arki/unit/Action/Shoot/ShootCore.as` | 270–410 准备与发射；893–1009 节拍事务 |
| WFC | `scripts/类定义/org/flashNight/arki/unit/Action/Shoot/WeaponFireCore.as` | 70–263 发射事务；278–408 瞄准/投射；451–464 枪口 |
| FEC | `scripts/类定义/org/flashNight/arki/unit/UnitComponent/Initializer/EventComponent/FireEventComponent.as` | 25–31 订阅；41–59 扣弹/枪口/瞄准顺序 |
| AMMO | `scripts/类定义/org/flashNight/arki/unit/Action/Shoot/WeaponAmmoRuntime.as` | 81–168 ensure；262–275 consume；292–294 幽灵倍率 |
| TAC | `scripts/类定义/org/flashNight/arki/unit/Action/Shoot/TacticalAimController.as` | 17–55 session；105–122 scopePoint；134–186 eligible；566–622 manualShotPoint |
| MATH | `scripts/类定义/org/flashNight/arki/unit/Action/Shoot/GunPoseMath.as` | 160–199 长枪规划；203–211 手枪规划；228–249 aimAngle |
| PGR | `scripts/类定义/org/flashNight/arki/unit/Action/Shoot/PersistentGunRig.as` | 88–114 basis/回调；192–221 prepare/commit；277–318 实际皮肤与枪口；455–465 计划取样 |
| CLGR | `scripts/类定义/org/flashNight/arki/unit/Action/Shoot/CowboyLongGunRig.as` | 197–207 prepare/commit；624–665 实际枪口 basis；695–760 pose |
| EMIT | `scripts/逻辑/战斗系统/战斗系统_fs_lsy_aka_重写子弹生成逻辑.as` | 90–135 发射/效果；139–146 帧末队列 |
| ANGLE | `scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Utils/ShootingAngleCalculator.as` | 13–66 显式旋转/朝向与角度 |
| FACTORY | `scripts/类定义/org/flashNight/arki/bullet/Factory/BulletFactory.as` | 47–119 发射数/回执；129–340 实体与生命周期；413–420 属性初始化 |
| GROUP | `scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Chain/ChainGroup.as` | 117–163 纵联弹；167–211 接触 Z/地图可达性 |
| CHAIN | `scripts/逻辑/战斗系统/战斗系统_fs_联弹管理.as` | 687–852 逐帧单元更新；855–920 组装 |
| MOVE | `scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Movement/LinearBulletMovement.as` | 63–113 XY/Z 运动 |
| POLY | `scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Collider/PolygonCollider.as` | 786–825 纵联弹代理；830–864 gap bridge |
| BQP | `scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Queue/BulletQueueProcessor.as` | 722–810 settleHit；3335–3772 运动/候选/可达性/结算 |
| HALF | `scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Chain/HalfPierceBudget.as` | 17–35 准入/绑定；43–89 RNG；103–114 续段地图；123–142 首段/续存 |
| NORMAL | `scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Lifecycle/NormalBulletLifecycle.as` | 41 起生命周期；120–132 地图点检测 |
| SKILL | `scripts/逻辑/单位函数/单位函数_雾人_手枪搓招指令.as` | 190–275 槽与事务；313–412 技能选敌；567–610 瞄准；771–790 准入 |
| M134 | `data/items/武器_长枪_压制机枪.xml` | 268 名称；305–317 原装参数 |
| MOD | `data/items/equipment_mods/高等材料_枪械专用.xml` | 551–565 磁稳贯穿弹准入/合并/机枪间隔 |

冻结源码入口：[WeaponFireCore.as](https://github.com/FlashNightModReborn/CrazyFlashNight/blob/7dec25f1acabc77ae7a2dad04075d83f9700a5bf/scripts/类定义/org/flashNight/arki/unit/Action/Shoot/WeaponFireCore.as#L70)。事务工具结果另记录本工具直接审计的 7 份生产源码 SHA-256；完整输入冻结以总包 manifest 为准。

## 2. 从射击意图到真实结算的路径

| 阶段 | 真源与执行行为 | 本轮证据 |
|---|---|---|
| 意图与节拍准备 | SC:271–285 排除失效状态，`prepareCadence`；344–350 区分键盘与 pointerShot。不会因瞄准几何自动生成新射击意图 | 方法体执行 |
| session/目标 | TAC:105–122 绑定当前主动目镜、角色、世界、buff、reticle、长枪模式与当前攻击目标，限制支持弹种。没有在此新增一次索敌 | 静态审计 + 夹具执行 |
| 求姿 | PGR:277–318、CLGR:624–665 使用真实皮肤 placement/枪口及轴前点构建 basis；MATH:160–199 求长枪姿态，tuck 有上限；解出角度不等于整根枪管可达 | 静态审计；本工具未执行真实 Matrix/IK |
| 发射前姿态准备 | SC:354–365 记录 token，发布准备事件，调用 `prepareStandardShotPose`，再次检查 token/owner/ready；368–374 解析实际枪口路径 | 方法体执行，含 token 退休负场景 |
| 手动最后检查 | SC:378–384 在扣弹前检查 pointerShot 的实际点；TAC:599–616 再采实际枪口与其局部 +256 轴点，做 dot/norm 与最小前向距离门槛 | 静态审计；不把它误算为自动长枪现有能力 |
| 发射准入 | WFC:83–114 claim cadence、弹药检查、`commitGuard`。特殊借枪分支另行 commit；现有 guard 还未刷新 bulletProps.shootX/Y | 方法体执行 |
| 普通枪扣弹 | WFC:173–174 发 `processShot`；FEC:44 `consume`；AMMO:262–275 扣 ghost/reward/chamber/paidNormal 并 `value.shot++` | 真实方法体执行；并非抽象账本 |
| 实际枪口坐标 | FEC:47 → WFC:451–464：枪口父级 localToGlobal、gameworld.globalToLocal，写 shootX/Y/Z | 方法体执行；变换端口是 identity fixture |
| 自动/手动投射 | FEC:59 → WFC:278–408。自动分支 319–365；353 调 projectAimPoint。显式 XY 与 affine Z 写入模板；`__tacticalDepth` 为纵联弹/榴弹限深 | 方法体执行，已独立复现朝向正确仍反投 |
| 扩散/发射/观察回执 | WFC:179 spread；199 ray capture；223–226 emitter；228 observed rounds；254 cadence commit；258–260 有实际 rounds 才 recoil commit | 控制顺序执行；spread/emitter 是端口 |
| 真实弹体组装 | EMIT:108 angle、116 属性准备、119 createBullet；FACTORY:85–100 chain 组数/round 回执；256–261 霰弹数；298–332 联弹 movement/lifecycle/组装 | **NOT_RUN** |
| XY/Z 与联弹出生 | GROUP:117–163 将显式速度转为轴与 rotation；CHAIN:872–905 以 plannedFrames 作整数分配；MOVE:89–113 受控深度，抵达目标后不继续外推 | 静态审计；实际帧泵 **NOT_RUN** |
| 队列与首触候选 | EMIT:141–142 帧末 BQP；BQP:3527–3537 按 xmov 方向选择 X 排序扫描顺序；3651 polygon；3668 可达性；3670 piercing budget | 静态审计；真实队列 **NOT_RUN** |
| 伤害、穿刺、显示 | BQP:3709–3711 settleHit；722–810 含伤害、hitCount、hit/death 与数字；3733–3759 半穿刺/预算/移除；EMIT:123–133 muzzle FX/shell/sound | **NOT_RUN** |

不能把“几何相交”直接写成“真实命中”：真实链还含 Z 容差、地图 `hitTest`、首触顺序、闪避、重叠比例、半穿刺续存、穿刺预算、事件重入和生命周期。不能把可见联弹单元直接当作结算形状；当前生产代理在下节单独列出。

## 3. 第一次偏离与容易混淆的坐标层

### 3.1 已转身场景仍可反向投射

WFC:334–347 选择/回退瞄准点时，存在以 actor X 符号、同点、近水平跨 Z 为条件的保护；它不是相对最终枪口实轴的前向判据。WFC:381–408 只验证 dx/dy/dz 和非零距离，然后按 dominant-axis 限速求 `速度X/Y`，没有 `dot(target-tip,bore)>0`。

T14 使用当前冻结 source 的 session → scopePoint → projectAimPoint → emission observer，保留 actor 向右和原攻击目标。结果反向，故“只有 #525 转身不及时”不是充分解释。这个例子已把转身假设固定；尚未用原生真实皮肤证明哪一把枪、哪一帧会落入同一几何域。要判断枪长、镜像、动作帧、浮空导致的实际域，仍须原生隔离测试读取最终 Matrix 和枪口，而不能把本夹具当作动画录屏。

### 3.2 视觉朝向、显式 XY、深度三个层面

ANGLE:13–66 的普通弹基础朝向来自 fixedRotation/actor 方向/偏移；WFC:398–399 的显式 XY 能与它分离。纵联弹又在 GROUP:123–126 以显式 `(vx,vy)` 设 rotation、xmov、ymov，因此反向速度会成为组的实际朝向。WFC:401–408 的 ZY 比例是深度换算，不是 3D 枪管方向；MOVE:96–113 将 tacticalDepth 到期后固定到目标 Z。只旋转贴图、只改枪口火光、或者只把 Z 拉到目标，都不能证明修复了实轴前向、遮挡或首触。

MATH:194 的 tuck 上限 `span*0.52` 也不是“保证目标在枪口前”的证明。合法的有界姿态仍可能无法把极近目标放到前方；这正是必须允许拒射、保留原方向/意图、或放弃统一方案的原因。这里不提议加一次自动转身、全局改碰撞器或延长射程。

## 4. 普通弹、M134 半穿刺与磁稳贯穿的分岔

| 项 | 普通非联弹 | 原装 M134 | M134 + 磁稳贯穿弹 |
|---|---|---|---|
| 数据入口 | FACTORY 非 chain 分支 | M134:305–317：split=5、diffusion=7、interval=150ms、velocity=50、纵向机枪联弹-强化子弹、bulletsize=25 | MOD:557 次级穿刺 merge；机枪分支 MOD:561–565 interval +100%=300ms；保留纵联弹前缀 |
| 节拍 | 由实际 interval 决定 | 30fps 的 150ms 为 4.5 帧，相位计划交替 5/4 | 300ms 为 9 帧 |
| 组装 | FACTORY:89，非 chain 按 shotgunValue 调 createBulletInstance | 一次 emit 创建一个组；CHAIN:872–905 以 `发射计划帧数` 控制剩余 4 个单元出生 | 相同整数出生机制但 D=9；不要把 9 帧组误当一颗静态长盒 |
| 半穿刺 | 支持弹种可绑定 singleHalf | HALF:27–35 仅 NORMAL flags 且 continuationChance>0 的组；vertical birthTotal=原 scatter，bullet.霰弹值=1；首段与 carry 独立记账 | PIERCE flag 被 HALF:17–24 排除；不能沿用半穿刺概率/随机字账 |
| 结算代理 | 对应生命周期 AABB/多边形 | BQP 不等于全部可见单元均命中；半穿刺有 firstUsed/carry 分配 | BQP:3350–3356 强制纵穿刺 pointset/polygon；POLY:786–825 在包络中心构造固有半宽/高的 OBB，当前为 25×25 |
| 地图 | NORMAL:120–132 当前 `_x,Z` 点 hitTest | GROUP.gunReachable 的轴向采样 + HALF:103–114 续段额外 map path | GROUP.gunReachable + piercing budget；不能被普通中心线 oracle 替代 |

工具 T06 **只证明真实节拍/普通发射事务在 no-op guard 前后成对不变**：90 帧内 150ms 发射 21 次，计划集 `{4,5}`；300ms 发射 11 次，计划集 `{9}`；新增/丢失事务均为空。它没有执行 M134 的五个单元、地图命中、概率续存或目标扣血，不能写成“M134 原生 4/5/9 帧验证通过”。

### 4.1 首触与遮挡不能用连续几何悄悄替代

GROUP:187–211 的可达性先用 overlapCenter 投影到轴，再在原始 shootX/Y 的 ±900 范围约束内按 **XY 轴距 12px** 取地图 X/Z 样本；并缓存 checked/blocked/entry。因为 Z 步长不受同一上限约束，极短到达时间和大 ΔZ 可越过薄墙。GROUP:144–155 另保留了 scopeGun 低枪口第一步地面越界检查，且没有抬升 shootZ。此源局限须与候选新穿墙分开计数。

BQP:3527–3537 的扫描是按 xmov 方向遍历 X 排序，不能称为所有对象、斜线、Z 与墙的连续最早 TOI 排序。POLY:830–864 的 gap bridge 只覆盖 depthSlope=0、单位数≤12、非原点、精确水平 0/180°等条件，且检查可见单位的最佳重叠。不能以它推导斜射/跨 Z 的普适连通性。

因此离线 oracle 可以更严格地揭示域，但报表需同时保留：生产源模型的新增/丢失、连续几何 oracle 的差异、候选改变射线后经过不同薄障碍的 paired outcome。不能把原模型漏墙全部记成候选回归，也不能把“源里已有漏墙”当成候选新增穿墙的免责。

### 4.2 随机序列和接触预算

HALF:43–89 使用自有随机字状态，50% 一字，25/75% 两字；123–142 先分配正常首段、再消费其他目标 carry、最后给予新 carry，且考虑 misses。CHAIN:795–808 的新单元散射与轴向扰动另消费随机数。改变发射次数、组填充帧、候选遍历顺序或首触，都会改变之后的 RNG/预算。事务工具只计 spread 端口调用，并未消费真实扩散或半穿刺 RNG，因此这些原生随机序列为 **NOT_RUN**。

## 5. C6：真实方法体事务差分

### 5.1 执行层与替身层

工具直接复用 `tools/cfn-107/test-tactical-fire.js` 的初始化、`tools/fire-cadence/timer-source.js` 的 AS2 类型擦除/成员作用域桥接器及真实 cadence wheel。随后把既有 fixture 的简易 AmmoRuntime 替换为完整冻结 `WeaponAmmoRuntime.as`，记录真实 consume 的顺序与 state 改变。技能测试提取 SKILL 的五个真实函数体执行：`预备技能枪槽`、`技能枪槽余弹`、`技能枪槽弹药足够`、`发射技能枪弹`、`手枪搓招单持允许`。

显示变换、事件输送、emitter 回执、spread 与 inventory/reload 协作者仍为明确的端口。没有执行 `Damage.calculateDamage` 或 BQP，因而没有把真实结算说成通过。记录的 debit 与 emission 是**发射事务数**；M134 一次事务可有多个 rounds/单元，不能误用 `ammo == rounds` 为通用不变量。

### 5.2 实际结果

| 测试 | 结果 | 对决策的含义 |
|---|---|---|
| T01 实际顺序 | `debit → muzzle → aim → spread-port → emit-port`，shot+1、paidNormal-1、recoil 1 | 拒绝判据必须放在 debit 前 |
| T02 commitGuard=false | 0 debit、0 emit、0 spread、0 recoil，lastFrame=-1、due=0；动作A和目标不变 | 已有前置口可用于隔离研究，但需新鲜端点与分支限制 |
| T03 late-drop 负控 | 故意在真实 aim 后吞 emission：debit=1、emit=0、executeShot=true、lastFrame=0、due=5、recoil=0 | 负控 **KILLED**；普通枪 emitter 无实体时仍提交不是适合挂几何拒射的位置 |
| T04 拒绝不封顶 | 同一游戏帧 100 次 request，真实 commitGuard 执行 100 次 | finishCadence(false) 不设置 cooldown；昂贵拒射会重试放大 |
| T05 研究封顶 | seed `0x53205320`；600 帧 9,916 requests；600 solves；0 debit/emit | 每 actor 每 game frame 至多一次昂贵求解可行；这是研究 wrapper，不是生产实现 |
| T06 成对节拍 | 150ms `{4,5}`、300ms `{9}`；baseline/no-op guard 完全相同 | 新增事务 `[]`，丢失事务 `[]`；不能推导真实联弹结算 |
| T07 token 退休 | 0 debit/emit | prepare 期间的 owner/placement 身份失效不能继续发射 |
| T08 pause/reload/death | 3 类均 0 debit/emit | 源准入边界保留 |
| T09 reload 冷却 | frame 0 发射，frame 1 重启没有抢发，due 仍 5 | 拒射/重载不能隐式赠送相位 |
| T10 原目标死亡 | 键盘意图保留，现有源回退瞄准后仍发 1 次 | 目标存活与“允许玩家开火”不是同一权限；新 guard 需明确失效目标策略 |
| T11 技能模式 | 手枪/手枪2=true，双枪/长枪/空手=false | 双枪普通火力不能自动冒充多重打击入口 |
| T12 技能事务 | emitter 拒绝 0 debit；成功后 cost=3 才 consume 3 次 | 技能事务顺序与普通枪不同，不能统一搬移拒射代码 |
| T13 失效技能枪槽 | 换武器、改弹种、NaN 坐标、小数 cost 均 0 emit/debit | 复用需保留实例/配置/整数耗弹守卫 |
| T14 已转身反投 | actor 0 朝右、muzzle 100、target 30，velocity=(-28,-30)，实轴 dot=-28 | 与未发布转身候选独立的生产投射反例 |

### 5.3 可重放命令

在任意工作目录运行；源树可以是无 `.git` 的解包快照。必须保留包内 `tools/cfn-107`、`tools/fire-cadence`、`tools/cf6-soldier-assets/offline` 和所需 `scripts` 的原相对结构。

```bash
node /absolute/source/docs/reports/CFN-532/research/transactions.cjs \
  --game-root /absolute/source \
  --out /absolute/results/transactions.json \
  --seed 1394627360

node /absolute/source/docs/reports/CFN-532/research/transactions.cjs \
  --game-root /absolute/source \
  --out /absolute/results/late-drop.json \
  --case T03-negative-control-postdebit-drop
```

`--seed` 是研究请求序列的 LCG seed，不是假称生产游戏 RNG seed。每次执行写出源码 hash、证据层级、全部 case、负控、成对事务与 NOT_RUN 项。本轮实际结果在 `evidence/transactions.json`。对真实 muzzle Matrix、hitTest 和原生 RNG 的种子/重放由总交付中的 native harness 负责。

### 5.4 最坏事务反例与成本边界

本工具最坏的语义反例是 T03：**一次被认定应拒绝的请求扣了一弹，且进入了 5 帧冷却，却没产生弹体**。补一条 recoil 条件并不能救回弹药或节拍。另一个成本反例是 T04：把昂贵几何置于 commitGuard 却让任意回调同帧重试，失败路径没有现成正冷却约束。

T05 的封顶不需要每次分配候选数组、不扫描敌群、也不对可见单元逐个变换。研究 JS 使用 WeakMap；若未来在 AVM1 施工，应使用受生命周期管理的 actor/game-frame stamp 与常驻 scratch，不能直接复制 WeakMap。**这里只把昂贵几何 solve 封顶；9,916 次 executeShot/claim/ensure 仍然发生。** 若需要连准入开销也封顶，应在消费者最外层做受身份约束的同帧拒绝缓存，仍保留最终 consume 前的身份验证，不能以 600 solves 冒充 600 次总调用。拒绝后同帧姿态后来变成可达时会推迟到下一帧，属于明确的有界近似损失。是否接受这项损失是设计门槛，不能因为操作计数更少就称为修复通过。AVM1 实际调用成本、GC、帧时均 **NOT_RUN**。

## 6. C8：手动瞄准与多重打击能复用到哪一层

| 层 | 自动目镜长枪 | 手动瞄准 | 多重打击/手枪搓招 | 建议 |
|---|---|---|---|---|
| 意图/目标所有权 | 当前攻击目标与主动 scope session | pointer trigger/sequence/owner，hover 只辅助深度 | 技能自身最多 4 目标与前半平面筛选，SKILL:313–412 | 保持各消费者所有权，不把几何函数变索敌器 |
| 几何起点 | 准备后的持枪 muzzle | TAC:599–606 真实 tip 与实轴 | SKILL:567–610 技能动作下实际 `攻击点` | 可复用纯数值前向/距离/有界接触判据；不能复用旧父容器坐标 |
| 姿态 | 长枪双手/肩托约束，MATH:160–199 | 同对应枪态；手枪可独立计划 | 容器动作帧控制，SKILL:237–260 还有装填前后实例检查 | 不强迫同一 IK/重握策略 |
| 投射速度 | WFC dominant-axis cap，显式 XY/ZY | 同 WFC，但已有 manual guard/fixedRotation | SKILL:567–610 以 `cos/sin * abs(speed)`，为 Euclidean 定速 | 共用 policy 时仍需消费者速度适配器 |
| 发射事务 | processShot 扣弹在前；普通 emitter 不以返回值作拒射 | 必须在 SC 手动末检/安全前置位置通过 | emitter 真值后逐次扣 cost；槽身份必须一致 | 只复用判据，不统一替换 commit 顺序 |
| 模式准入 | 当前长枪 | 可支持双枪独立手动瞄准，但由自己的 lane 决定 | **仅攻击模式“手枪”或“手枪2”**；双枪模式明确禁用 | 不把“双枪装备存在”或“普通副手能发射”等同于技能准入 |

SKILL 文件头 9–11 行的“双枪轮流”概述已与后文实际单持门不一致。本审计以 SKILL:771–790 的可执行门为准，工具 T11 已直接执行验证；并未修改该历史注释。SKILL:237–260 的点、容器帧与枪槽二次校验不可被共享几何层跳过。

TAC:134–186 / 566–622 的 session 失效、姿态 token、slot、手动前向点积守卫可以供自动长枪研究借鉴，但不能直接共享结果缓存。必须把 game world、actor、man、placement token、weapon instance、muzzle identity、当前点采样身份视作可失效输入。几何结果应只是有界建议，消费者各自完成最终身份验证及发射事务。

## 7. 本地施工建议与未跑门槛

1. 先用隔离 harness 捕获最终准备姿态的 muzzle、axis 前点、当前目标体积、target Z、地图 blocker 与同帧 actor/token/weapon 身份，验证 T14 域确实出现在原生皮肤/动作中；已有正确朝向作为固定输入，不混入未发布转身修复。
2. 若继续验证候选，把普通持枪长枪的最终可达性判据放在第一次 consume 之前。`commitGuard` 可作研究注入口，但必须读取当前显示树，不使用上一发 bulletProps.shootX/Y；还要排除后续特殊 prepareShot 会替换端点的路径。
3. 拒绝不能改写 `动作A/B`、攻击目标、装备或自动换弹，不赠送 ammo、射程、相位或额外 RNG。研究封顶的延迟损失需要单列；不能通过无限重试换取表面命中率。
4. M134 按普通半穿刺 4/5 帧与磁稳贯穿 9 帧分开测真实发射、出生、首触、墙前/墙后伤害、carry 和 RNG 序列。源级 map 采样局限与候选新增穿墙分开报。
5. 手动瞄准和技能先复用纯数值判据与输入验证形式；保持不同的速度规格、容器/槽所有权、commit adapter。当前证据不足以批准统一生产入口。

| 尚缺证据 | 状态 | 不得推出的结论 |
|---|---|---|
| 真实 Matrix、皮肤镜像、作者动作/帧、枪口实轴 | NOT_RUN | “实机动作已自然” |
| 原生 MovieClip `hitTest`、地图/遮挡首触 | NOT_RUN | “没有新增穿墙” |
| 真实 BulletFactory / BQP / Damage / half-pierce RNG | NOT_RUN | “结算和穿刺已回归通过” |
| 原装 M134 与磁稳 M134 逐帧真实连弹 | NOT_RUN | “4/5/9 帧实机都已验证” |
| AVM1 帧耗时、分配和 GC 尖峰 | NOT_RUN | “性能预算已经满足” |
| 生产接入或统一消费者改造 | NOT_RUN / 本轮明确不做 | “已修复或可合入” |

本审计支持继续研究一个**受事务约束、可拒绝、可封顶的几何前置判据**，不构成对任何几何候选、统一架构或生产接入的批准。
