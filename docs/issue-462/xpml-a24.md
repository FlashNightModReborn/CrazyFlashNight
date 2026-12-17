# #462：XPML21 / A-24 / 三种弹体尾焰施工与交接

## 状态与结论

冻结基线为 `2cfc5a737b7247e07d3fb9bcf817cb05bb4a8d95`，tree 为 `fb7fc94e18a54046b9392b39b21d3c1840e874b1`。本范围已完成候选源码、真实生产入口源执行、历史负控及原生测试源码。没有编译、改写或复制任何 SWF 作为候选，没有运行 Flash CS6 / AVM1 / FP20 或占用本地开发机。完整发布闭包以 [publication-closure.json](publication-closure.json) 为准；本候选仍为 **native pending**。

三项架构裁决如下。

1. **XPML21 只保留 `Sam4Xpml21Controller` 一条正式齐射事务。** 冻结版已经逐发发射，旧 `CfxSalvoPatch` 拦截旧式霰弹齐射的前提不再成立。候选修复的是正式实现的有效帧调度、生命周期、快照和逐发姿态顺序，不恢复全局 busy 或临时替换根发射函数。
2. **A-24 的 8% 由真实物品数据和现役属性链表达。** `CfxA24Patch` 的强制最小 8 没有补上正常生产路径缺口，反而覆盖显式 0。保留现役穿刺、击杀续行及共享 `Sam4PierceDetonate` 的 A-24 路径，不再增加一层数值补丁。
3. **尾焰是三种现役弹型的专用表现模块。** 新 `Sam4ProjectileTrail` 只读弹体位置和生命周期，复用现役 EventBus、有效帧、VisualRandom 与 ObjectPool。工厂出生和安全销毁各有一个窄接缝，不新增通用粒子系统，不接管弹道、命中、伤害或经济。

## 独立证伪与历史裁决

完整八类清单、静态字段、源 hash 以及历史和标准产物的 DoAction 证据在 [history.json](evidence/history.json)。完整方法归属映射在 [behavior-decisions.json](behavior-decisions.json)；下表解释本范围的方法组，覆盖三个旧类全部方法。

| 历史方法组 | 独立证据 / 差异 | 最终归宿 |
|---|---|---|
| `CfxSalvoPatch.diag / boot / poll / util / hookSend / hookHero / tryInstall` | 固定深度驱动、轮询安装、根函数包装与 SharedObject 诊断是旁路成本；标准启动不存在该运行入口 | 全退役。正式战技描述符安装仍由现役装备函数注册负责 |
| `blocked / rewrite / deferredShot / endBurst` | 真实冻结源码执行：旧 rewrite 只截到首发，诊断为 `q=1 notIntercepted`；后续四发已由正式控制器发送；注入释放异常后旧临时 sender 未恢复。`endBurst` 原文仅清 busy/unit，并不强制回站立 | 合并到正式控制器单序列，实例所有权和普通 world token，取消无退款 |
| `straighten` | ±4° 是有效作者表现参数，冻结正式控制器已经具备 | 保留现役单发配置，不再套第二次改写 |
| `playShotPose` | 旧 patch 套正式实现得到五发、六次姿态调用；其有效部分是优先走 `prepareStandardShotPose` | 每发仅调用正式姿态钩子，再采样当前枪口；不新增完成后的强制 idle/站立 |
| `CfxA24Patch.pkg / boot / tryInstall` | 真实 A-24 XML 已为 8，插件合并采用现役 `merge` 的 max 语义；旧补丁会把有意设置的 0 抬回 8 | 三方法和轮询/共享包装全退役；使用物品→槽位→弹体→Execute 正式权威 |
| `CfxRocketTrailPatch.pkg / boot / tryInstall / ensureDriver` | 工厂整函数包装和固定深度根驱动没有必要；旧 raw tick 在 `gameFrameAdvanced=false` 时仍推进动画 | 全退役；Factory 出生窄接缝和 EventBus 有效帧消费者 |
| `rnd / cfgFor / arm / tailWorld / tick / updateRockets / updateFlame / drawTongue` | 保留作者五层静态几何、三型比例、喷口位置和变换动画。旧源可注册 128 枚、640 层火焰无上限；消失时仅摘列表，旧 flame 子 clip 仍存在 | VisualRandom + 三型私有配置 + 普通 owner token + 32 枚活动上限；弹体/场景退休移除所有权 |
| `emitAll / acquirePuff / emitPuff / updatePuffs / applyPuff / drawPuff` | 保留每帧 4 团发射预算、轮转、烟团生长/漂移/淡出和静态灰白几何；旧 acquire 线性扫描和独立分型池不保留 | 现役 ObjectPool、96 团活动加空闲总上限、复用 clip 字段及 swap/pop；空闲停止 frameUpdate 订阅 |

异构探索的结论不能整体照搬：Gemini 的“控制器没有变化”不足以推出全部行为都未正式化；冻结正式 XPML 已有顺序发射，源执行负控证明了重叠。ChatGPT 关于运行旁路失活的方向有用，但其初始 MTASC 推测已由本单历史二进制 DoAction 独立核实：历史根额外 69B 动作包含 `MTASC_MAIN` / `CfxBoot.main(this)`，标准根只有八类 `GetVariable/Pop`，没有调用。这里只采用经重新验证的事实。

## XPML21：正式事务与取消语义

### 调度与资源

每次战技最多登记一个 `EnhancedCooldownWheel` 重复任务，首发立即执行。120ms 按现役帧率作累计取整；30fps 下正常有效帧序列为 **0、4、8、11、15**。回调以实际执行帧安排下一次；大幅跳帧也最多放出一发，不补发历史欠账。同一有效帧重复 `frameUpdate` 不推进第二发。

先验证枪口、模板、MP、装备/世界和任务登记，再调用现役弹药权威。任务登记返回 null 或抛异常都不扣弹药/MP。结算后若创建失败或被取消，清任务和订阅，不退款，不重新调用库存写。弹药和 MP 的规则保留：

- 弹匣足够时消耗至多五发；容量不足五时按真实容量。
- 主角弹匣不足且有一份火箭弹弹药时，一次 `ItemUtil.singleSubmit` 取得本轮所需发数，保留当前弹匣余弹。
- 没有备用弹药时只发已有余弹；完全无弹拒绝。
- 佣兵的原弹药特例保留，未改成主角库存扣费。
- MP 在一次弹药提交成功后只扣一次；取消后的费用属于已提交战技，不追加退款协议。

### 身份、快照、姿态

一个 cast 保存普通场景 token、装备 ref、dispatcher、任务和取消 callback。`owns` 同时核对槽位物品、unit version、dispatcher 和 `GunLifecycleBinding.isLive`。目标选择仍为范围内最近至多五个不重复存活敌人；施放时保存目标及其 dispatcher，逐发拒绝同名新目标冒充旧目标。

弹体参数在释放时浅拷贝为本次 cast 的模板，防止延迟发读取到切枪或其他射击写入的新模板；每发另拷贝模板，清除可能来自旧弹型的 flags、stateFlags、pierceLimit 和 fixedRotation。目标、±4° 抖动与引导弹名保持原合同。

枪口是逐发实时采样。顺序为 `prepareStandardShotPose("射击")`（不存在时使用原 `gotoAndPlay`）→ 再次检查所有权/暂停 → 当前枪口坐标 → 正式根 sender。因此姿态切换不使用上一姿态的枪口，每发仍经真实 sender 的声音、枪火和弹壳路径。没有全局发射锁，没有完成后的强制站立切换。

`SceneChanged` 与单位 `death/unload` 直接取消；装备 tick 和每次有效帧发射前进一步核对死亡/倒地、换枪、reload、演出控制、stage hold 和世界身份。暂停仍只看 PauseManager 产出的 `_root.暂停` / 有效帧，不新增平行 pause flag。事件分发中途取得 pause 时本发也被挡住。

### 冻结正式源码反例

默认完整测试直接从冻结 Git 对象加载业务方法，未复制基线实现：

| 可构造情形 | 冻结源码观察 | 候选 |
|---|---|---|
| 暂停期间 raw timer 到期，恢复 | 发射有效帧为 `[0,1,2,2,3]`，出现同帧堆积 | 只有一个有效帧任务，正常 `[0,4,8,11,15]`，叠加 pause claim 期间冻结 |
| 首发后修改共享模板威力为 999 | 威力 `[100,999,999,999,999]` | 本次全部使用首发时模板，后续施放可读取新模板 |
| 首发后切到手枪 | 仍产生五发 | 任务终止，后续零发，无退款 |
| 旧 Cfx 包装已逐发的正式描述符 | 只截首发，重复首发姿态；异常可污染根 sender | 无临时全局替换，重复/过期 callback 不作用于新 cast |

## A-24：数值链已完整，取消补丁下限

云端测试读取 `data/items/武器_长枪_狙击步枪.xml` 中 `A-24 毁灭者` 的真实 8% 与真实 `毁灭者穿刺榴弹` 名称，另读取 `data/items/武器_长枪_发射器.xml` 的 SBC 5% 作负例。没有使用旧版本弹名覆盖最新数据。

真实属性链的检查包括：

- `PropertyOperators.merge` 对 KM 型消声器的 8 与 A-24 的 8 取 max，结果为 8，不是 16。
- `DressupInitializer.updateProperty` → `ShootInitCore.projectWeaponTraits` → `BulletInitializer.inheritShooterAttributes`：长枪、手枪、手枪 2 三个现役槽位使用各自属性，单位基础 2 与 A-24 8 合为 10；重复继承不再加第二次，不读取错误的通用字段 99。
- projected 模板上的显式 0 保留；未投影旧入口使用实际发射槽位加单位基础值。SBC 5 加基础 2 为 7，普通弹只有单位基础 2。
- 实际 `ExecuteDamageHandle` / `DamageResult` / `CritResolver` 执行：剩余生命严格小于 8% 才斩杀，80/1000 不斩、79/1000 斩、81/1000 不斩；SBC 5% 对 79/1000 不斩。
- 护盾判定使用 raw 子弹威力，等于盾门槛仍阻断，超过才进入；护盾额度只消耗一次。暴击函数不把这个 raw 门槛变成暴击后威力。MISS、dodge、NULL、全链 MISS 与显式 0 不触发，链内至少一发真实命中才允许斩杀。

本范围测试执行真实属性和 Execute 源码；护盾方法有明确对象端口，不是完整宿主命中回放。另在 `tools/tests/issue462-sbc.cjs` 联合覆盖真实 BQP→DamageCalculator→Execute→Shield：同样从 A-24 XML 读取 8，伤后 79/1000 斩杀并穿透死目标，80/1000 不斩并只触发一次消失；SBC 5 在相同条件下留下 79HP 并继续滚行。raw power=100/盾 strength=100 时阻止斩杀并吸收普通 50 伤害，strength=99/capacity=50 时正确斩杀且容量只清一次。这是命中结算链的源码执行，仍不等于原生几何碰撞/FP20证明。现役 A-24 穿刺/击杀续行未改写，普通 `Sam4PierceDetonate` 回归仍保留在 `Sam4WeaponsTest`。

## 尾焰：作者美术保留与资源边界

### 真源与层次

真实资产位于 `flashswf/arts/new/Antigravity专用素材/LIBRARY/Antigravity/英雄萨姆4/`。本范围没有改动这些 XML、导出 linkage 或弹名。制导光和青色静态尾迹、A-24 黄色静态短尾均保留，候选只增加专用动态火焰和烟团。

- 两种火箭沿用作者校准 `nozzle=(-35.5,-2.83)`、tailX=-40.5、flameLen=112；与当前 Rocket-总装缩放/位移独立对照，最终像素对齐仍待 FP20。
- A-24 真源弹体约 40×10px，对应 `nozzle=(-19,0)`、tailX=-21.5、flameLen=27 的小尺度；短烟 life 为 3–5 有效帧。
- 两种火箭消失标签 index=2，即 Flash 第 3 帧；A-24 index=1，即第 2 帧。模块按各自 `vanishFrame` 退休，不能统一写第 3 帧。
- 火焰为弹体子 clip，自然继承旋转和缩放。烟团在现役 `gameworld.效果` 的专属容器中，避免旧实现把烟放入子弹容器与 bullet count 深度分配争用。这个烟层选择可能改变与单位的前后叠放，属于明确的本地视觉验收项。

`BulletFactory` 只给三个明确名称且非透明/非联弹/非单位弹/非射线的 MovieClip 绑定表现。`BulletLifecycle.bindSafeRemove` 原有碰撞器回收后，只有存在尾焰 owner 时调用 release，再走原 remove。没有增加第二层全局 wrapper。非目标弹不会创建该模块的 clip、池项或 frame 订阅。

普通 record 和 session 对象承载所有权；旧记录读到同路径新 clip 的不同 owner 后只退旧记录，不删新 flame。SceneChanged 即使暂停也清场，raw frame 还能处理已卸载/失去身份的弹体。烟结束后取消 frameUpdate；场景监听保留以清理有限热池，过图后池和监听一并释放。

通用 `removeMovieClip` 包装的既有合同是删除其当前 `this`；没有新增消费者保存旧包装后人为借给别的 clip 调用。本候选不宣称修复全游戏方法借用，也不为此扩大通用生命周期。新增异步消费者捕获普通身份，过期 tick/scene/record 的隔离已测试；AVM1 同路径真实别名行为另留原生用例。

### 预算与测量

强制上限为 32 个活动火焰、每个五层静态 tongue，96 团活动加空闲烟，单有效帧最多新发射 4 团。最大动态 clip 为 32×6 + 96 + 1 = **289**（包含火焰根、五层子 clip 和烟容器，不含原弹体）。超限保持原有弹体/静态美术，缺效果层仍可显示火焰而不分配烟团。ObjectPool 的空闲上限不等于活动上限，模块另以 puffs 数量把活动加空闲总量限制为 96。

确定性视觉 RNG seed=462、120 有效帧预热后的结构结果：

| 请求弹体 | 实际尾焰 | 烟峰值 | 单帧新建烟 clip 峰值 | 出生绘制调用 | 预热后累计绘制调用 | 池高水位 |
|---:|---:|---:|---:|---:|---:|---:|
| 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1 | 1 | 64 | 2 | 110 | 3374 | 64 |
| 5 | 5 | 96 | 4 | 550 | 5446 | 96 |
| 32 | 32 | 96 | 4 | 3520 | 8416 | 96 |
| 128 | 32 | 96 | 4 | 3520 | 8416 | 96 |

其后再运行 60 有效帧，绘制调用不增长，只有变换/alpha 更新；90 个暂停 raw frame 内火焰和烟龄均不变；全部弹体退休后最多 40 有效帧烟消尽，frame 订阅为零。几何分配和 driver 上界是可核对结构证据。日志同时保存 Node 源执行 VM 中 120 次 tick 的 median/p95 微秒样本，**只用于该端口环境观察，不是 AVM1 帧时间、FP20 FPS 或性能提升比例**。旧作者 patch 的 128/640 层无界、raw-clock 推进和 vanish 残留也直接执行了冻结源码，而非凭注释判定。

## 回归入口与证据分级

命令在仓库根执行：

```text
node tools/tests/issue462-xpml-a24.cjs
node tools/tests/issue462-xpml-a24-trail.cjs
node tools/tests/issue462-xpml-a24.cjs --candidate-only
node tools/tests/issue462-xpml-a24-trail.cjs --candidate-only
```

默认完整模式依赖冻结 Git 对象，运行基线与 Cfx 负控；`--candidate-only` 为浅 CI checkout 保留全部候选行为门，略去历史对象。整单入口为 `python tools/issue462/run-cloud-checks.py`，包括其他代理的生产启动、XL2、SBC 及静态/生成器门。

完整结果：XPML/A-24 **125** 条 Node 断言，尾焰/真实发射链 **666** 条；其中源执行了 `Sam4WeaponsTest` 的 115/115、新增 `Sam4A24Test` 的 13/13、`Sam4ProjectileTrailTest` 的 117/117，并将原始 trace 放入结果。candidate-only 分别为 116 和 663 条。原始日志和对应输入 hash 见 [xpml-a24.receipt.json](evidence/xpml-a24.receipt.json)。原生测试源码回放不代表原生测试已执行。

关键真实链包含正式注册战技→根 sender 的真实函数体→BulletFactory prepare/create→BulletInitializer/Typesetter→NormalBulletLifecycle→Trail→既有 safeRemove；逐发得到五个 clip 端口、五次音效/枪火/弹壳和五次伤害管理器绑定。碰撞器、原生绘图、运动及音频是明确端口，未替换调度、资源控制器、属性/斩杀或尾焰业务方法。A-24 的实际 factory 产物仍携带 slay=8，普通弹既无尾焰又保留威力/霰弹值。

薄适配器 `tools/issue462/as2-runtime.cjs` 复用既有 #396 source executor，只按真实 classpath / source-relative macro 根展开 include，缺失立即失败。源码字段作用域、合法默认 public static、类型注解擦除等适配修复由独立 adapter 端口回归约束。可选 transform 仅供调用者描述 Flash 原语，不允许替换业务实现。#396 focused suite 通过不等于其全部旧套件通过；全量 execution 的旧 StaticDeinitializer fixture 缺 world parent 问题由整单记录，不能隐去或宣称通过。

## 发布和本地剩余验收

本范围的代码随标准三包一套发布：

| 构建入口 | 输出 |
|---|---|
| `scripts/asLoaderBootstrap/asLoaderBootstrap.xfl` | `scripts/asLoader.swf` |
| `scripts/asLoaderShared/asLoaderShared.xfl` | `scripts/asLoaderShared.swf` |
| `scripts/asLoader/asLoader.xfl` | `scripts/asLoaderLogic.swf` |

统一使用 `scripts/publish-asloader-modules.ps1`，不以旧注入版替换任何一包。新 Trail 为 shared，VisualRandom/ObjectPool/EventBus 等已属于现役 shared；本次没有新 boot 静态初始化副作用。整单因 SBC 真源变更还必须发布 `flashswf/arts/new/Antigravity专用素材/Antigravity专用素材.xfl` → `flashswf/arts/new/Antigravity专用素材.swf`。本范围没有 things0、主 SWF、launcher 或新增声音载体变更。

获授权开发机须按现役 lease、有界队列、隔离工作树和 TestLoader 流程执行，保留每目标 fresh 0 error / 0 warning、retry32K=0、产物 SHA256、ownership/artifact-set 回执。专项测试入口 `scripts/run-sam4-weapons-tests.ps1` 已登记本范围三个套件：`Sam4WeaponsTest`、`Sam4A24Test`、`Sam4ProjectileTrailTest`，另与 XL2 / SBC 套件同跑。必须从真实标准游戏入口继续下表，任何失败都保持 Issue open。

| 准备与操作 | 本地预期 / 待裁决 |
|---|---|
| XPML 基础/制导升级；满弹、少弹+弹药包、无包、空弹、不同容量、佣兵；两单位同时施放 | 资源一次提交；0/4/8/11/15 量化节拍；双方互不锁住；五次音画，正确弹名 |
| 施放间移动、站立/蹲伏、左右、上下姿态转换；两层 pause claim 分别释放 | 当前姿态后采样枪口，目标轮转；暂停无发射/拖尾推进，最后 claim 释放后不洪峰 |
| 首发后死亡/倒地/切枪/reload/演出控制/过图/重开，过图发生在暂停期间 | 后续零发，无退款；任务及捕获引用清理；旧 callback 不触及新装备/新世界 |
| A-24 普通/插件配置；基础斩杀叠加；真实支持的双持/借用槽；剩余 HP 79/80/81 对 1000 | 真实槽位投影一次；8% 边界严格；KM 不重复叠加；SBC5%和普通弹负例 |
| A-24 护盾 power 等于/超过阈值、暴击、MISS/闪避/链弹；穿刺击杀与未击杀 | raw power 盾门槛，单次盾消耗；原穿刺续行，不出现额外斩杀/命中/经验 |
| 三种弹体分别飞行/命中/超时/地图消失，创建同名新弹；效果开关、32/128 弹压力 | 原静态美术保留；火箭帧3/A-24帧2熄火；烟层叠放、喷口尺度、暂停、same-path alias 由 FP20 实测确认 |
| 尾焰空闲、持续发射、换图；同配置冻结/可取得历史有效渲染产物对照 | 活动尾焰≤32、活动+空闲烟≤96、每帧新烟≤4、无每帧矢量重绘；空闲无 frame 订阅、换图归零；记录真实帧时间和内存，不拿失活基线 FPS 宣称优化 |

整单回退须源码、三包、Antigravity、相关数据作为匹配集合回退，不混用新数据与历史注入 loader。候选完成不等于发布完成；在维护者完成原生与真实游戏验收前，不合 main、不关闭 #462。
