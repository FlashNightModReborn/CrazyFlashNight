# #462 / R4 — SBC 大炮施工、裁剪与验收合同

## 结论与证据范围

SBC 已完成云端候选源码与美术真源施工。正式 `Sam4SbcCannonController` 保有装备、蓄力、输入、弹药和发射事务；新增 `Sam4SbcProjectile` 只拥有每发弹体的飞行、滚行、接触身份和退役；新增 `Sam4SbcDamageManager` 在原有伤害流水线中合入二、三档魔法·冲分量。爆炸仍由 SBC 元件的真实 `消失` 帧产生。没有接回 Cfx 启动器，也没有给全游戏的 HitUpdater、ImpactStateHandler、DodgeHandler 或 BulletFactory 安装运行时替换。

冻结基线为 `2cfc5a737b7247e07d3fb9bcf817cb05bb4a8d95`。历史方法/状态/动态依赖见 [history.json](evidence/history.json)，全单去重后的逐方法覆盖见 [behavior-decisions.json](behavior-decisions.json)。本页对其中 **CfxSbcPatch 的 83 个方法及 CfxSbcDiag 的 6 个方法**给出具体子合同、裁剪理由和本地接受标准。

云端证据是实际 AS2 源码方法执行、实际 XML/CDATA 动作脚本执行、生成器差分与静态审计；没有执行 AVM1、Flash CS6 编译、原生 TestLoader 或真实听感/画面验证。源码测试只在 Flash 显示、坐标、音频、熵等边界提供端口，伤害、护盾、事件、输入/装弹及弹体状态使用真实生产实现。所有原生结论仍保持 pending。

## 1. 最小职责边界

| 责任 | 正式归属 | 本次变化及成本 |
| --- | --- | --- |
| 三段蓄力、松键射击、半自动、装备所有权、换弹及取消 | `Sam4SbcCannonController` / `ShootCore` / `EquipmentFireIntent` / `GunLifecycleBinding` | 保留正式控制器。蓄力改用 `EnhancedCooldownWheel.nowGameFrame()`，只有有效帧计数；被射击接口拒绝时保留本次 pending payload，成功才清手势。 |
| 逐发档位/威力/速度/穿刺属性 | `stagePayload` → `Sam4PierceDetonate.attachToProps` | 模板复制与正式射击提交保留。实际 XML 的三档值不改。 |
| 专用弹体初始化 | 既有 Factory → `Sam4PierceDetonate.bindFlight` → `Sam4SbcProjectile.bind` | 只在精确弹种 `SBC穿刺铀制炮弹` 上分派；已有 bind 加幂等门。A24 仍走原实现。 |
| 抛物线、滚行与寿命 | `Sam4SbcProjectile.advance`，由既有子弹队列调用 | 不增 root MC 或全局轮询。弹体自己的 `updateMovement`、预检查及安全移除拥有状态。 |
| 同目标去重 | `BulletQueueProcessor.settleHit` 的窄门 + 弹体实际命中钩子 | 在伤害/反制/hit/kill 之前只读检查，实际命中后提交。普通弹只增加一次 `__sam4Sbc != undefined` 检查。无通用可注入过滤器。 |
| 二/三档附加冲伤 | 弹体创建时组合的 `Sam4SbcDamageManager` | 主 manager 原样执行一次；追加分量调用真实 `UniversalDamageHandle`；同一个 `DamageResult`、一次 Calculator 护盾/HP 提交。Basic 仍为原 8 handlers，Calculator 不增 SBC 分支。 |
| 爆炸 | `Sam4PierceDetonate.triggerVanish` + `SBC穿刺铀制炮弹.xml` 消失帧 | 先领取 `_samDetonated`，阻断同帧后续目标，再进入唯一真实爆炸动作。地图、预算、寿命结束竞争同一次领取。 |
| 球体/火焰/尘土 | 作者 XFL + 弹体现有驱动 + `_root.效果` | 球体按实走距离转动，保留三档作者火焰，复用灰尘1；不复制全套动态火衣。 |
| 蓄力/滚行声 | 控制器及弹体 → `SoundEffectManager.playSound` | 复用既有有限 WAV；无新的循环 Sound 对象、无全局共享声道控制。 |

### 1.1 身份和有效帧

每弹一个普通状态对象、一个数字 UID 命中表、两个只属于该弹体的预检查/移除闭包；命中/地图回调是共享函数。状态保存 `StageReturnFlow.worldIdentity` 及射手的真实 dispatcher 身份，不以射手名字或 MovieClip 路径判断跨重建存续。场景身份或同名射手 dispatcher 替换后，旧弹安全移除且不产生晚到爆炸；已经射出的弹不因原射手正常死亡而消失，仍沿原场景的正式弹体合同结束。

目标表的 key 使用 `Dictionary.getStaticUID(target.dispatcher)`，不留目标 MC 引用。MISS、无敌、已死及非实际命中不占表；相同 dispatcher 的重复接触在伤害之前拒绝，同名但新 dispatcher 的新实体可命中。实际命中钩子早于正式 hit/kill 事件，仍由现有事件权威支付受击反应、死亡及奖励。

移动和预检查同时受 `_root.暂停`、场景 intro hold、`server.gameFrameAdvanced` 与 `nowGameFrame` 约束。每一有效帧最多前进和入队一次；原始帧计数跳跃不补发移动，暂停 claim 在当帧到来时也能阻挡。旧闭包在另一个弹体上被误调用时，普通对象状态身份检查令其失效。

## 2. 数值、弹道与有意差异

实际物品真源为 `data/items/武器_长枪_发射器.xml` 中 `SBC 大炮`：基础 power 13500、capacity 4、interval 800、singleshoot true、bulletsize 90、impact 1000、slay 5。本单没有改这些物品值，也没有改现役 A24 的 slay 8。

| 档位 | 蓄力有效帧 | XML 威力倍率 | XML 速度 | XML 穿刺预算 | 原 XML timeout | 平射飞行/滚行距离 | 附加魔法·冲（抗性前） |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 1–20 | 1 | 18 | 4 | 900 ms | 200 + 200 px | 0 |
| 2 | 21–44 | 2 | 24 | 8 | 1350 ms | 400 + 500 px | 本档 `子弹威力 × 1/4` |
| 3 | ≥45 | 3 | 30 | 15 | 1800 ms | 700 + 800 px | 本档 `子弹威力 × 1/3` |

旧 patch 的 `MAX_CRUSH=4` 注释并不是真实所有档位上限：其 `arm` 已优先接受正式 4/8/15。候选也保留正数自定义预算，取整且最小 1；0、负数、NaN、无穷才回到本档实际默认。使用 UID 哈希表而非线性数组，预算 65536 不预分配 65536 项，也不让每次查询变成 O(预算)。表大小为实际唯一命中数 H，H ≤ 有效预算；弹体本身最多 24 个飞行有效帧加 120 个滚行有效帧，不存在无限射程、无限寿命或表自增长驱动。极大合法预算仍可能在密集场景保留较多 UID，当前不是无条件硬截断插件预算的理由。

控制器无配置时历史兼容 fallback（倍率 1/1.55/2.25、预算 3/7/15）保持不变；它不是当前物品 XML 的值，测试明确区分这两层。

零预算兼容性单列：旧 `attachToProps`/通用 `Sam4PierceDetonate` 可用 0 表示不按次数终止，`makeStage` 也允许该输入；因此不是声称插件永远传不进 0。本候选只对 SBC 专用弹体裁剪“0 无限穿刺”组合，以当前实际 4/8/15 作为回落；A24 和其他共享调用者的 0 语义不改。既有物品没有 0，未来若需要明确的无限 SBC 应作为独立玩法配置设计其最大记录/寿命预算，不能默默把 0 当已完全支持。

### 2.1 弹道

保留历史平射飞程 200/400/700、滚程 200/500/800、基准飞行 15 帧、仰角飞程因子 `clamp(1 + 0.7 × elevation, .55, 1.60)`、弧高 `clamp(16 × (1 + 2.6 × elevation), 6, 64)`。本档由逐发 `samChargeStage` 决定，不再以最接近 18/24/30 的速度猜档；因此插件只改速度不会悄悄改变玩法档位。无效档位显式有限性校验，回到 1，并同步视觉档位，避免 AVM1 的 NaN 比较陷阱。

落地后使用归一化匀减速位移 `D × (2t - t²)`，终点精确且单调。旧补丁 `mag < 0.5` 时把全部剩余距离一次跳完，候选去掉该尾步跃迁。平射各档终点分别为 400/900/1500 px。飞行和完整滚行取代 900/1350/1800 ms 的旧短超时；使用正式 `STATE_LONG_RANGE` 绕开普通 900 px 射程绳，而不是替换整个 `shouldDestroy`。正式地图碰撞仍有效。

地面取射手逻辑 `Z轴坐标`，必要时通过正式父级 local/global 坐标转换进入弹体层；无有效值才回到弹体 Z/当前 Y。裁剪旧 `feet`/`row` 猜测、强行 `muzzle + 20` 下限及 `DUST_DROP=74` 兜底。当前 CannonBall SVG 轮廓高度 414 px 经实际 scale 缩至约 44 px，生成器记录精确半径 `21.999435424804688`，弹体绑定过早时保守 fallback 为 22。半径再乘正式弹体缩放；不使用旧 `SHELL_ART_H=149`，也不按包含枪体的 `man._height` 重写弹体大小/碰撞尺寸。左右、跳跃、上下瞄准和体型差异需要原生画面确认。

### 2.2 附加冲伤：合并为一次正式命中

设本档 `子弹威力` 为 P。主命中保持正式 shooter 加成、随机波动、固伤、百分比、暴击、联弹、吸血、击溃、斩杀等流水线。二/三档额外分量分别从 `round(P/4)` 或 `round(P/3)` 起算，应用正式承伤倍率和真实 `UniversalDamageHandle` 的冲抗性公式，然后与主分量共同交给原 Calculator 的护盾/HP 提交。

明确接受以下差异，不能宣称与旧注入版逐位等价：

- 原下一帧 `injectHit` 改为本次命中同步结算；没有第二个命中、二次冲击、第二次射手固加、第二次随机波动或第二次插件处理。保留主命中的显示元数据，不再单独弹一个冲伤数字。主 MISS、元素物体及已由斩杀直接令 hp 归零的目标不附加；普通主伤害将要致死时仍合并结算，但只发布一次死亡及奖励。
- 护盾按一次复合伤害处理。真实测试中主伤 1200、冲伤 600、盾 strength 1300 时，候选一次吸收 1300，HP 承受 500；旧分两次提交可能分别吸收 1200 和 600，HP 承受 0。该变化不是测试误差，属于取消平行命中后必须显式验收的盾交互差异。
- 当主类型明确为 `真伤` 时，本候选**不附加冲分量**。现役 Calculator 以主弹 `伤害类型` 选择护盾 bypass，直接相加会把魔法·冲也提升成无视盾真伤。为支持一个未证明必需的组合而扩展通用盾协议不符合本单边界；代码注释、负控和本地验收均保留此裁剪。物理、破击、普通魔法仍复用各自主 manager。
- 每个实际接触保留一次 `韧性 - 40`（下限 0），并消耗一次穿刺预算；不会对同一 dispatcher 逐帧重复滚压。爆炸为独立普通弹种，保留其正常范围伤害，故曾被球体直击的目标仍可被最终爆炸命中；“去重”不是把直击与爆炸混成一个攻击。

抗性测试直接执行现役 Universal，覆盖 0、95、106、150、999、-2000、NaN，包含 95 以上软上限、150 以上封顶与异常回落。真实 Shield、Execute、Crumble 连链测试覆盖盾强度、斩杀一次奖励、满血值击溃比例与真伤不把冲分量偷渡过盾。

### 2.3 终止与爆炸

地图命中、实际穿刺预算耗尽、完整滚程结束触发一次爆炸；场景/射手身份退休直接清理，不在新世界补爆炸。未用全场前方目标数量决定提前爆炸。旧 `bodiesAhead` 每次接触访问敌人缓存，查询半径 2100、前方 1700、后方 30、Z 带 200，并依赖缓存已就绪/是否为空；它会让孤立 Boss 或最后一个敌人附近爆炸，而候选会继续到预算或路径终点。该可见玩法差异须本地签收，收益是移除接触时全场预测扫描和缓存次序造成的不稳定终止。

爆炸从 SBC 的真实 XFL 消失帧直接取得完整阶段 P，Z 攻击范围为 240。旧实现先在 `boom` 把球体 P 除以 .65，再让真源乘 .65，且全局包装所有“当前持有 SBC 者”的 `高压爆炸` 将 Z 160 放大 1.5；候选将两者写进唯一 SBC 真源，其他高压爆炸不受影响。`_samDetonated` 在 goto 前置位，同帧后续目标不能吃被临时放大的直击。原消失帧的 `lockShooterAttributes` 及毒、吸血、击溃、斩杀等逐发属性复制保持。

## 3. 动作、画面与声音裁剪

### 3.1 输入与肩持

SBC 当前物品描述明确“按住蓄力，松手发射”，且 singleshoot=true。保留该正式合同，不迁移 `AUTO_FIRE_AT=45` 满蓄自动开炮、绕 `semiLock`、降低被动输入 `pressFloor` 以及同一次按住自动重新蓄力。长时间按住只维持三档，松开才提交；被射速/实际发射拒绝时保留相同档位等待正式重试，未发生发射不扣第二次弹。

主角长枪使用正式三档；佣兵、已支持的双持槽位继续使用一档；借用长枪射击维持原委托路径，不让蓄力 controller 抢占它。换枪、倒地、死亡、换弹代次、装备/世界重建和 PauseManager 取消沿正式 controller 契约。实际枪体 charge1/2/3 作者动画保留。

旧 holster 分支依据 `man._height` 与预览测量常量（长 .4855、中心 -.0609/-.5394、角度 -91.1°、额外后移 -.07 个体高）逐帧反解/拼接矩阵，修改收枪位置。候选退役这一套肩持校正，使用已有 Dressup placement、作者握点与现役骨架；不宣称收枪位置与注入版像素一致。小/大体型、左右、非长枪模式下的背负交叠是本地美术裁决项，后续如有确证回归应在真源 placement 修正，不重建独立每帧骨架权威。

### 3.2 弹体视觉与尘土

保留作者 CannonBall SVG、遮罩、球体与三档火焰；停住球体原 12 帧自转，再按实走距离驱动其旋转，避免停在地上仍空转。候选不强行每帧恢复弹体 alpha/visible，不覆盖正式生命周期的显示状态。

旧动态火衣删除作者 `烈焰层`，另建火体/辉光及 10 个火星，逐帧构造多层路径和渐变，并有 `getTimer` 260 ms watchdog。候选使用作者三档静态火焰，不增加这些兄弟 MC、火星或逐帧矢量 clear/重绘；暂停不会因 wall-clock watchdog 丢掉效果。高档火衣面积、火星和滚行倾斜随之减弱，这属于有意表现裁剪，不是等效像素复刻。通用“喷焰框架”没有当前必要消费者，故不新增。

落地和滚行使用已有 `灰尘1`，落地 scale 100、滚行 scale 62，累计每 34 px 最多发一次、每弹总计最多 24 次。不再按人物 bbox 比例调尘，也不保留特效桥未就绪时的手绘 9 团 puff fallback/独立尘土驱动。历史代码中的该 fallback 是尘土，并非另一个被证明必要的地面阴影系统；作者原有图标阴影和球体遮罩没有被删除。

### 3.3 声音生命周期

现役 `SoundEffectManager.playSound(id, source)` 经 AudioBridge 只提供按文件名播放；没有可取得的 per-voice handle、stop 或 loop API。不能用假停止协议模拟完成。

| 事件 | 既有 WAV | 文件时长 | 调度与尾音 |
| --- | --- | --- | --- |
| 开始蓄力 | `Cannon_Charging_04_Start.wav` | 500 ms | 一次，按有效蓄力帧推进到下段。 |
| 维持蓄力 | `Cannon_Charging_04_Loop.wav` | 320 ms | 每 `ceil(.32×fps)` 个有效帧至多一段，无补发。 |
| 首次进入三档 | `Cannon_Charging_04_Peak.wav` | 约 505 ms | 一次，之后可回有限维持片段。 |
| 落地 | `Cannon_Projectile_Impact_1.wav` | 约 789 ms | 一次。 |
| 滚行 | `ProjectileFly06_mono.wav` | 约 989 ms | 落地一次，此后每 `ceil(.989×fps)` 个有效滚行帧重发；120 帧上限下至多 4 段。 |
| 爆炸 | `ExplosionHuge01.wav` | 4600 ms | 第一次终止领取一次，正常爆炸自然尾音。 |

松键、暂停或退役后不再发新的 charge/roll 片段；已提交声音自然结束，蓄力尾段最多约 .505 s、滚行尾段最多约 .989 s。没有承诺瞬时静音。原旁路长声 fallback `Cannon_Charging_04_Long.wav`（2.15 s）不再调用；共享 `sounds/cfx/charge.swf` 自建循环 Sound 载体整体退役，避免某一炮停止共享声道而打断另一炮。现有 WAV 不改名、不转码，无宿主修改。片段拼接、音量和复数炮声仍须实机听感裁决。

## 4. 全部历史方法的归宿

下表与全单方法 inventory 一一覆盖；方法共同承担多项职责时，列出其完整用途，不能仅按所在注释段分类。

| 历史方法 | 裁决与对应实现 |
| --- | --- |
| `pkg`, `boot`, `tryInstall`, `installBlast`, `installFactory`, `installCannon` | 退役动态包查找、固定深度 55331 安装轮询（最多 1200 次）及全局包装；Factory 既有 bindFlight 冷入口和 SBC 真源直接可达。 |
| `installHitHook`, `installImpactHook`, `installDodgeHook`, `installBonusPump`, `bonusFraction`, `queueBonus`, `pumpBonus` | 保留 1/4、1/3 意图，合入同一个正式 damage manager；删除全局替换、55332 常驻泵及 next-frame 平行命中。差异见 §2.2。 |
| `bodyHeight`, `artLen`, `holsterTarget`, `invert`, `concat`, `toMan`, `nodeInMan`, `applyMatrix`, `solveHolster`, `placeHolster`, `rememberBodyHeight` | 退役 bbox 缓存和每帧肩持仿射求解。使用正式 placement，原 SVG/握点不改；§3.1 明确非等价画面项。 |
| `cannonTick` | 旧函数同时聚合 placeHolster、rememberBodyHeight、resumeCharge、chargeTick、flowFlush。全部聚合包装退役；正式 controller 保有周期入口，声段能力单独并入 controller。 |
| `fmt`, `diag`, `flow`, `flowFlush`, `hasVal` | 退役调试格式/SharedObject 高频流程写入及其通用字段存在辅助；`hasVal` 本身不是独立业务能力。由可重放回归与有界实例状态取代。 |
| `allowHeldRecharge`, `resumeCharge`, `tryCommit`, `isAiming`, `autoFireFrame`, `releaseSemiLock`, `autoFire` | 不迁绕输入/半自动的持续自动开炮。`isAiming` 的体高采样用途也随 bbox 缩放退役；保留正式按住/松开和发射拒绝重试。 |
| `playSnd`, `chargeLib`, `chargeOn`, `noteCharge`, `chargeOff`, `rollOn`, `rollOff`, `chargeTick` | 有限片段保留蓄力/滚行提示；载体加载、全局 start/stop、fallback 长声、诊断退役。`chargeTick` 内自动开炮同样退役，不能仅把它算成声音函数。 |
| `shellScale`, `applyShellScale`, `bindBall`, `spinBall`, `killStillFlame`, `dropClip` | 删 bbox 反复缩放及毁掉作者火焰；保留按距离旋转球体和父弹销毁带走子图。真实源半径代替149px猜测。 |
| `fireInit`, `fireEdge`, `fireHalo`, `fireEmber`, `watchTrail`, `bindFire`, `killFire`, `fireShell`, `fireShellPath`, `fireHug`, `fireWrap`, `fire`, `inShellSpace` | 动态矢量火衣/火星/兄弟MC watchdog 退役。作者三档静态图继续使用。坐标转换只在新弹创建的地面采样中保留必要部分。 |
| `groundLine`, `halfHeight`, `restY`, `airFrames`, `airFramesFor`, `arm`, `step`, `stageRow`, `unitScale` | 转为专用弹体/有效帧。保留档位飞滚距离与仰角系数，正式 stage 取代速度猜档；精确源半径和逻辑 Z 取代 bbox/floorMin；尘土不再耦合角色大小。 |
| `dustBurst`, `dustLand`, `dustRoll`, `blob` | 复用 `_root.效果("灰尘1")` 并限预算；手绘 fallback 和额外帧驱动退役。 |
| `onHit`, `cacheReady`, `bodiesAhead`, `onMapHit`, `crush`, `boom` | 去重前置、actual-hit 后领取；韧性减40及4/8/15保留；全场预测扫描退役；地图/预算/有限路程统一幂等爆炸。 |
| CfxSbcDiag：`spawn`, `n1`, `start`, `pt`, `line`, `flush` | 全部退役。旧 `live=true`，并非默认关闭；前6弹/20帧/约22KiB日志也仍是生产 SharedObject 持续写。候选没有这条生产诊断通道。 |

## 5. 实际验证及反证

从仓库根运行：

```sh
node tools/tests/issue462-as2-runtime.cjs
node tools/tests/issue462-sbc.cjs
node tools/tests/issue462-sbc.cjs --candidate-only
python -B -X utf8 tools/sam4-weapons-assets/build.py --check
python -B -X utf8 tools/issue462/audit-sbc-assets.py
```

完整 source suite 当前 **119 项断言通过**，其中包含原有并扩展的 `Sam4SbcCannonTest` 实际源码执行 **170/170、0 failed**（该 170 为类内独立断言，不冒充原生 TestLoader 运行）。`--candidate-only` 跳过冻结 Git 源的反例，在浅克隆 CI 中仍执行全部候选生产路径测试。详见 [sbc-source.json](evidence/sbc-source.json) 中源码/数据/真源/音频 SHA256 与观察记录，完整 stdout 为 [sbc-source.log](evidence/sbc-source.log)。

覆盖包括：真实 XML 三档 → BQP.settleHit → DamageCalculator → 原 damage manager → Universal/Shield；重复接触、同名新 dispatcher、MISS/无敌/死对象/元素；一次死亡奖励；护盾、斩杀和击溃；A24 的真实 XML 8% 与 SBC5 对照；普通、XPML 两类、A24、透明、联弹非 SBC 分支；有效帧/原始帧跳跃、暂停/intro hold、异常预算、旧闭包、新世界/射手重建；真实 XFL 首帧与消失帧 CDATA 产生且只产生一个锁定属性的全额 Z240 爆炸；正式 ShootCore、装弹、半自动及装备取消测试。

独立反证实际运行了冻结源：

1. 未装旧 patch 的正式 SBC 二档命中一个还活着的目标后立刻进入消失；没有冲伤，不能完成预期滚行。
2. 只给冻结真实 BQP 挂上冻结 `CfxSbcPatch.onHit`（与旧 arm 相同回调）时，同一目标两次重叠扣基础伤害两次、发 hit 两次，而旧 seen/hits 仅记一次；因其 ledger 位于伤害之后。
3. 将第二个实体改成与首个实体相同名字但保留独立 dispatcher，旧 ledger 合并两者；候选按真实 incarnation 分开记账。

这三个反例不需要相信前置 ChatGPT/Gemini 的叙述，也没有借编译成功推断功能。它们是聚焦方法的历史源反证，不等同完整运行 CfxBoot 或原注入 SWF。

128 发并行、150 个驱动步的云端压力样本全部一次终止、释放身份表，单弹尘土峰值 23，滚行声音在4段上界以内，无新增全局帧驱动。日志包含 Node 源执行耗时，仅用于重放的成本量级；没有据此宣称 FP20 FPS 或 AVM1 绝对帧时。实际每帧 O(活动弹数 + 正式碰撞候选)，新模块没有全世界扫描；每弹创建/终止分配及灰尘资源由正式宿主入口承担。

### 5.1 适配器验证及一个已存在的旧夹具阻断

复用 `tools/cfn-396/as2-source-runtime.js`，增加真正 AS2 所需的 qualified type 去注解、默认 public static 字段、实例初值引用静态常量及同名静态字段不遮蔽 super 类型。独立 `issue462-as2-runtime.cjs` **12 项断言**覆盖这些原语，包括实际 `CooldownWheel.createDriven().pos == 127`。测试工具不进入生产模块。

共享风险回归：`test-focused-source.js` 494/0、`test-combo.js` 446517 checks、`test-eligibility.js` 479 checks 均通过。旧 `tools/cfn-396/test-execution.js` 在 StaticDeinitializer 访问 `eventWorld.__stageReturnWorldIdentity` 时因旧夹具未给 world 而失败；用冻结 HEAD 原始两个 adapter 重放得到相同行/相同堆栈。该既有夹具漂移单独记账，没有为让测试变绿而改本单之外的生产语义。证据见 [sbc-adapter-regression.json](evidence/sbc-adapter-regression.json)。

## 6. 生成器与精确发布闭包

施工前先运行冻结真源的生成器检查，发现它已不能重现两个作者后续有效编辑：普通 XPML21 动画的 0.4 缩放、普通萨姆地狱火箭的 `XPML21火箭爆炸` 地图效果。候选把这两个现役事实补回 assembly/generator，枪口/图标、制导型和其他三系的素材不回退。随后只再生 SBC XML 一个文件，18 个导出名称、363 symbols、1778 shapes、270 masks 不变；最终 `build.py --check` 为 changed=0，六个原 SVG hash 保持。详见 [sbc-assets.json](evidence/sbc-assets.json)。

本单的完整原子集合以 [publication-closure.json](publication-closure.json) 为准。SBC 必须同时发布：

| 输入 / 入口 | 正式目标 | 原因 |
| --- | --- | --- |
| `scripts/publish-asloader-modules.ps1` 整套三包发布，含新/改 AS2 及生成 ownership | `scripts/asLoader.swf`、`scripts/asLoaderLogic.swf`、`scripts/asLoaderShared.swf` | 新弹体/伤害 manager、controller、BQP 接缝与旧 Cfx 归属退役必须一致。 |
| `flashswf/arts/new/Antigravity专用素材/Antigravity专用素材.xfl`；真实变更 symbol 为 `LIBRARY/Antigravity/英雄萨姆4/SBC穿刺铀制炮弹.xml` | `flashswf/arts/new/Antigravity专用素材.swf` | 首帧 radius/静态火焰及唯一全额 Z240 消失帧。 |
| 既有 `sounds/export/武器/` 中上表6个 WAV | 沿现有文件名 SFX 注册，字节不变 | 无独立 effects 配置迁移，无新声音 carrier/宿主二进制。 |
| 退役 `sounds/cfx/charge.swf` | 不再加载/分发旧旁路依赖 | 仅旧 CfxSbcPatch 消费，正式一炮一状态无需全局循环声载体。 |

`things0.swf` 没有本次所需 SBC/萨姆副本真源；`things-new` 既有 Antigravity 映射及18个 linkage不变；它们不是此次 SBC 修改的再编译目标。主游戏 SWF 和宿主/launcher 无 SBC 源变更；仍需标准入口实际验证加载同一候选三包和新 Antigravity SWF。不能只交新 AS2 配旧球体 SWF，否则爆炸倍率会再次落回 .65。

在已授权开发机上，先依现役机器级 CS6 lease/有界队列和工作树协议取得工具链，再依项目既有入口执行：

```powershell
scripts/publish-asloader-modules.ps1
scripts/compile_test.ps1 -Target 'flashswf/arts/new/Antigravity专用素材/Antigravity专用素材.xfl' -PublishOnly -VerifySwf 'flashswf/arts/new/Antigravity专用素材.swf'
scripts/run-sam4-weapons-tests.ps1
```

需要真实每目标 compiler 0 error/0 warning、retry32K=0、本轮产物 hash/时间与三包 artifact-set receipt；TestLoader 使用现有 scratch/恢复协议并收本轮 trace。不要复制历史注入 SWF充当新候选。回退按候选提交和对应三包/Antigravity/数据整体恢复，不混搭新数据、旧 .65 美术或历史 MTASC loader。

## 7. 本地尚待完成的接受矩阵

| 场景 | 操作 | 通过标准 / 需要维护者裁决 |
| --- | --- | --- |
| 标准入口冷启动与重开 | 新候选三包 + Antigravity，无 Cfx 调用 | 三档蓄力、弹体、爆炸实际可达；无引用旧声音载体、无额外 root 驱动。 |
| 三档 / 姿态 / 方向 | 1–20、21–44、≥45 帧松键；左右/上/下/移动/跳跃 | 平射距400/900/1500及档位预算4/8/15；落地贴地不悬空；不同体型尺寸与静态火焰可接受。 |
| 输入 / 弹药 / 生命周期 | 长按超过45帧、松开、被射速拒绝、空匣/换弹、换枪/死亡/过图；叠加暂停claim | 无满蓄自动发射/半自动绕过；成功一次扣弹；拒绝保留档位；旧装备/世界无晚到行为。 |
| 真伤 / 护盾 / 击溃 / 斩杀 | 同一靶子对比普通、冲抗性高低、强盾、斩杀临界和真伤插件 | 一次直击事件/奖励；同弹重复接触不再扣伤；接受合并盾切片、真伤无附冲的明确差异。 |
| 一目标 / 密集目标 / 地图 | 孤立Boss、多个前后敌人、平台/墙体、地图与预算同帧 | 接受孤立目标后续滚行的变化；地图、预算、终点只出现一个爆炸，旧世界不补爆。 |
| 外观 / 肩持 | 大小体型、左右收枪、非长枪、charge1/2/3、并发炮弹 | 现役 placement 可接受；静态火焰与球体距离旋转清晰；没有残留火衣/看不见球体。 |
| 声音 | 长蓄、短蓄、三档、暂停、切枪、两名SBC并发、连发后过图 | 音段无无限叠层，有限自然尾音可接受；一炮停止不影响另一炮；爆炸正常4.6秒尾音。 |
| 相邻武器 | A24 8%/盾、两类XPML、其他穿刺/联弹/透明弹、双持/佣兵/借用 | 非SBC伤害与生命周期不受专用门影响，既有射击路径符合各自合同。 |
| 性能 | 同地图/同敌人数/同装备，同配置对照有效历史产物与候选；记录活跃弹体与特效/驱动峰值 | 测FP20真实帧时和分配峰值；没有历史可运行参照时明确缺失，不能用失活基线的FPS宣布优化。 |

只有这些真实原生门、明确玩法/表现裁剪签收以及全单其余三系验收完成后，才具备关闭 #462 的条件。本轮云端候选完成不等于发布完成。
