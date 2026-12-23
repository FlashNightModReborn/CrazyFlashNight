# #541 SBC：单一权威、局部表现与原生交接

> 本页保留 R0–R6 的实现与历史实验记录。R7 的当前输入权限、独立 HP 基准、同源碰撞对照及新回执见 [R7-author-content.md](R7-author-content.md)。本页历史数值、矩阵和音频样本不构成今后作者修改的永久锁。

## 结论和证据边界

本域交付了实际 AS2 候选、三方历史生产方法差分、故障注入、六项变异负控及独立原生音频 runner。候选沿用现役 SBC 状态机、目标穿透规则和正式复合伤害，恢复有所有权的完整蓄力／滚行声音、背负姿态，以及由渲染域提供的局部球体和火衣表现。

**源码验证通过；CS6、FP20、实际声音链接／试听、原生姿态与帧时均为 NOT_RUN。** 恢复 SWF 的碰撞框 136 与正式源的 40 仍是需要维护者裁决的真实差异，不能因源码测试通过声称已保真。

R0 由隔离先验子代理先登记，首次落盘时间为 2026-12-22 16:15:51 UTC；之后才接触工单、异构先验和实现。该登记没有被本阶段后见结论改写。

## 1. 必须保留的后续玩法演进

初读 #462 文档时，“满蓄自动开火”看似违反松手发射签收。后续检查实际历史，推翻了这个初判：

| 来源 | 实际依据 | 本候选处理 |
|---|---|---|
| #462 / PR #472，合入锚点 `93a94c570c62e90c83c56c76a77727ea154ef7c7` | 正式三段、当时的松手发射、一次复合盾提交、真伤不附冲、非法／零预算 4/8/15 | 继续继承未被后续明确替代的条款 |
| `7dec25f1acabc77ae7a2dad04075d83f9700a5bf` | 提交正文明确“移植到现役 #462 新架构”，新增 SBC 满蓄自动开火、按住续蓄、分档穿透与 1.2× 命中前补足；同时更新物品描述和测试 | 保留满蓄发射、同按压续蓄、松开续蓄不补一档，以及现役目标阈值和 1.2× 规则 |
| `4fcea2e739deea510c0b1e81f1af8c3dae597ec5` | 移除续射对 ShootCore 私有清锁方法的访问，保留原有主手清锁路径 | 保留这一修复，不回退到旧私有访问 |
| 领取冻结 `18750bf6eb399d6aa5d4b982e82d984c2e31c8ec` | 正式新语义与恢复 Cfx 包装并存 | 取正式路径作为玩法权威，去掉第二套全局命中／发射权威 |

因此，“继承 #462”不是把 12 月 21 日的合法演进回滚。未满蓄松手提交仍在；三档达到现役阈值时的自动开炮和连续按压续蓄也必须通过回归。

## 2. 职责与实际修改

| 子域 | 权威／文件 | 修改 |
|---|---|---|
| 蓄力、松手／满蓄提交、续蓄、射速／弹药交界 | `Sam4SbcCannonController`、既有 ShootCore | 保留现役状态机，替换不可停止的短声音片段；声音开始／结束跟随实际手势，而非额外开火路径 |
| 飞行、落地、滚行、地图／预算终止 | `Sam4SbcProjectile` | 保留距离、阶段、目标规则；落地创建本弹独占滚行声，终止先释放表现和声音，再进入唯一消失帧 |
| 复合命中和盾／HP 提交 | `Sam4SbcDamageManager`、BQP、DamageCalculator | 管理器本身未修改；保留一次原伤害 manager、一份二／三档冲分量、一次正式提交 |
| 背负／持枪 | controller 自己的 placement／姿态边沿 | 仅 SBC 精确 dressup 身份；按旧作者参数在单位坐标内求局部变换；稳定姿态不重复求解，持枪／退役恢复原变换 |
| 完整蓄力／滚行声音 | 新 shared 类 `org.flashNight.arki.audio.Sam4SbcSoundVoice` | 每 owner 独占 Sound 和库内空锚点；可真正 stop；暂停事件直接到达，毫秒位置除以 1000 后恢复 |
| 球体／动态火衣 | 渲染域 `Sam4SbcFlameVisual` | 接入既有 bind／advance／release；只改表现子层，根 MovieClip、area、碰撞器和运动合同不被扩大 |

装备帧脚本 `scripts/逻辑/装备函数/SBC大炮.as` 仍只转调现役 controller，并通过 EquipmentTick 进入已有周期；本域没有给它增加闭包、全局帧驱动或直接发射逻辑。

球体自转使用表现半径 `state.visualRadius || state.radius`；物理落地、接触仍使用原 `state.radius`。火衣预算、轮廓近似、根 90% 缩放和反向贴地的细节见 [渲染域报告](rendering.md)。

## 3. 三方实际生产方法反例

复跑：

```sh
node tools/issue541/test-sbc.cjs
```

场景固定为基值 1200、二档、同一无盾目标、冲抗 0、固定随机波动。目标使用现役竞技场佣兵标志，明确排除 1.2× 穿透补足对这个最小反例的干扰。R0–R6 当时读取同一版本 XML；R7 将这组数值明确保存为独立诊断 fixture，当前 XML 另走作者关系用例。数字不是游戏内 SBC 的永久伤害约束。

历史组实际执行相应 Git 版本的 `CfxSbcPatch.arm`、`onHit`、正式 BQP、伤害 manager 和 Calculator。绘制分配作为声明的显示端口隔离；没有把手写伤害模型当 oracle，也没有宣称执行完整原生 boot。

| 生产方法来源 | 第一次接触扣 HP | 同靶第二次接触再扣 HP | hit 次数 | 正式 ledger | 旧 ledger | 另排队冲伤 |
|---|---:|---:|---:|---:|---:|---:|
| #462 正式锚点 | 1800 | 0 | 1 | 1 | — | 0 |
| 恢复 `91138f409eb14ba09890f13b76e4c67297dc4345` | 1800 | 1800 | 2 | 0 | 1 | 600 |
| 首帧修复 `97abd7f3f5e96d49eb0485c3469dc61ae9096ddb` | 1800 | 1800 | 2 | 0 | 1 | 600 |
| 冻结基线的双轨组合 | 1800 | 1800 | 2 | 0 | 1 | 600 |
| 本候选 | 1800 | 0 | 1 | 1 | — | 0 |

**因果链：** 正式 BQP 在伤害之前读取正式接触账本；恢复 arm 替换实际命中回调后，只提交旧账本，正式账本一直为空。第二次接触又通过正式前置门，重复执行完整复合伤害；旧回调中的名字去重发生在这次伤害之后。旧 queueBonus 还留下另一份 600 的冲伤请求。

表中的“另排队冲伤”只证明生产方法生成了排队项。本用例没有把 queue 的存在升级为下一帧已经实际扣了 600；是否成功走完整注入入口是另一层证据。重复 1800 和 hit=2 则已经由真实结算方法执行观察到。

这直接支持 R0 的“全局包装叠加／遮蔽”解释，也证明不能把“恢复后能玩”作为整份旧补丁正确的依据。

## 4. 声音合同与资产要求

当前 SoundEffectManager 的普通 SFX 只经 AudioBridge 发出播放请求，**没有 per-voice stop**。BGM stop 不能借用为武器声停止。本候选不再通过短片段自然播完来模拟停止。

| 音源真源 | 同库 linkage | owner | 行为 |
|---|---|---|---|
| `sounds/export/武器/Sam4_Cannon_Charge_Full.wav` | `Sam4CannonChargeFull` | 装备所属稳定 unit 下的独立锚点 | 每次真正开始蓄力播放一次；松手、满蓄提交、取消、暂停和退役立即停止 |
| `sounds/export/武器/Sam4_Cannon_Roll_Loop.wav` | `Sam4CannonRollLoop` | 每发弹体下的独立锚点 | 落地开始循环；PauseManager 暂停／恢复，地图／预算／寿命／静默回收时停止 |
| 库内空元件 | `Sam4SbcAudioAnchor` | 上述 owner 直接 attachMovie | 固定声音所在资源库；不创建独立声音 SWF |

两份 PCM 来自恢复载体的实际 DefineSound 取证。完整蓄力音为 mono PCM16 / 44100 Hz / 94815 samples；滚行音为 35280 samples。现役同长度 Long.wav 的 PCM 不同，不能用“时长相同”宣称等价。真源及 XFL/DAT 装配由主代理负责，不携带旧类或旧帧脚本。

关键边界：

- charge 锚点挂在 unit 下，正常站／走重建 skin 不重启声音。
- 各实例独立 Sound，停止一炮不停止另一炮。
- 只在声音活跃期间订阅 PauseManager，停止／自然完成／dispose 退订；没有新增生产 onEnterFrame、setInterval、全局活动列表或墙钟轮询。
- Sound.position 是毫秒；恢复明确调用 `start(offset / 1000, ...)`。滚行循环恢复时按完整音源时长取余。
- 旧完成回调带 generation token；旧世界或同路径锚点替代不能再操作后继实例。
- 缺少 anchor 或声音 linkage 时，输出 `[SBC_AUDIO_BLOCKED]` 并暴露 `getFailure()`，控制器的 `ref.sbcAudioFailure`／弹体的 `state.audioFailure` 可检查。不会回载旧 carrier，也不会悄悄改成不可停止的普通 SFX。
- “单 owner 一个声音”及弹体的有限寿命约束分配规模；并发声道争用、Flash 实际混音上限及试听必须由原生压力门确认。

旧 `sounds/cfx/charge.swf` 当前只能作为无生产消费者的隔离证据保留。物理删除须等完整替代的原生播放／停止／暂停门通过；源码门通过不解除该门。

## 5. 背负矩阵及碰撞差异

背负采用旧作者的尺寸与位姿参数：长度系数 .4855，中心 (-.0609, -.5394)，额外后移 -.07 个体高，角度 -91.1°，垂直镜像。先量取 slot 父级到 unit 的三点变换，再求局部映射；保持旧源 SRT 投影口径。

本候选把计算放在 SBC 的 placement／姿态边沿，保存原始 transform 和独立 placement 身份。回到长枪姿态恢复原变换。dispose 只有在 placement token 和 `__sam4SbcHolsterOwner` 都匹配时才恢复；旧实例不能把同名新皮肤改回旧矩阵。退役不触发发射。

源码用真实旧 `solveHolster/applyMatrix` 对候选进行独立比较；旋转、镜像、缩放父链均在用例中。稳定姿态 20 次 tick 只发生首次三点求解。原生矩阵、动画切帧和像素遮挡依然待验。

枪壳的独立二进制取证又发现：恢复资源的枪口为 `(201.75, -44.65)`，动画 placement 为 `(-117.75, -126.75)`、scale `0.34637451171875`；原正式真源对应为 `(302.65, -67)`、`(-176.65, -190.15)`、scale `0.51957`。主域将精确恢复 placement 写入现有 assembly，保留 SVG、正式帧脚本和图标。背负解算优先读取实际 `skin._width / (skin._xscale / 100)`，336.5 仅为缺少有效测量时的回退；它会随新 placement 的真实枪长重算。

测试中的 336.5 宽、160 身高是独立数学诊断 fixture，不能代签新枪壳的实际握持／背负。原生场景必须绑定最终 assembly、XFL 和匹配三包的准确身份，再验证枪口、握把、背负中心、换姿态及恢复；枪壳 placement 不解除下述碰撞包络差异。

### 不能被“保真”字样掩盖的资产差异

实际恢复 SWF 与正式真源存在下列差异：

| 项 | 恢复二进制 | 正式源／候选 | 裁决 |
|---|---|---|---|
| area 局部尺寸 | 136 × 136 | 40 × 40 | 不以二进制残留自动改变玩法；**碰撞包络原生／玩法裁决阻断项** |
| 球体／火层 placement | 约 3.4 倍 | 真源 1 倍，局部表现组件按体型恢复外观 | 不扩大 root 或 collider；需比较可见球和接触包络 |
| 消失帧爆炸倍率 | .65 | 1.0 | R0–R6 保留的源默认值；R7 已公开为当前配方输入，旧 boom 的先除 .65 补偿不迁回 |
| 爆炸 Z 范围 | 160 | 240 | R0–R6 保留的源默认值；R7 已公开为独立可编辑的爆炸输入，不保留全局 sender 修改 |
| 火层逐帧脚本 | syncChargeVisual + 火层 onEnterFrame | 正式源单次配置，既有弹体 advance 管理局部表现 | 使用匹配的真源重编，不能配旧 SWF |

渲染域按恢复外观的目标世界尺寸修正了根 90% 的局部投影，并仅移动球体／火层使底缘贴地。**大外观球配较小 area 的命中可读性不能离线代签。** R7 提供同一真源的临时 40/136 版本和独立爆炸范围对照；作者选择后修改现有配方并重建，不增加第二条生产实现，也不把 40 视为已裁决答案。

### 独立接缝审阅

本域只读执行渲染生产方法，发现并交由渲染域修复三条故障路径：展示层移除后未归还显式深度预约；动态火衣丢失后作者层永久留空帧；球体 owner 单独转移后仍属旧记录的火层没有恢复。修复后的独立重放观察到：120 次展示层移除／重建只复用一个深度，未进入 fallback；动态子层移除或 token 丢失回到作者三档并保留体型；球体 owner 转移时保留后继球体 transform，原火层回三档，旧表现记录退出。

两类均未持有静态 world／MovieClip root；轮廓缓存只含数字。火衣有界为最多 8 个动态实例、每有效帧最多 2 次初建；暖更新只做已有表现子层投影和 transform。这些是源码所有权与工作量上界，不是原生帧时、同路径别名或实际 timeline 的验收结果。

## 6. 已执行的验证与负控

本域回执：[sbc-source.json](evidence/sbc-source.json)；浅克隆回执：[sbc-candidate-source.json](evidence/sbc-candidate-source.json)。

| 入口 | 本次实际结果 | 能证明的边界 |
|---|---|---|
| `node tools/issue541/test-sbc.cjs` | 10 组、101 断言通过 | 三方方法、声音所有权／停播／暂停、旧回调、缺 linkage、世界退役、发射拒绝／异常、背负矩阵、原生夹具源码控制流 |
| `node tools/issue541/test-sbc.cjs --candidate-only` | 10 组、86 断言通过；两项 `SKIPPED_HISTORY` | 浅克隆 CI 保留候选行为、声音、生命周期和全部负控；独立已知作者矩阵取代历史方法 oracle |
| `node tools/tests/issue462-sbc.cjs --candidate-only` | 150 外层断言；内含 Sam4SbcCannonTest 178/178 | 现役真实射击／装弹／半自动／满蓄连发、伤害／盾／MISS／真伤／目标阈值、XFL 动作和有界弹体 |
| 128 发 × 150 驱动步压力 | 全部一次终止；全部滚行 Sound port 停止 | 生命周期及声明端口调用数，不是 AVM1 性能或声道容量 |
| 单 BOM 检查 | 修改／新增 AS2 和模板通过 | UTF-8 单 BOM 字节头，不代替编译 |

六个独立变异负控均被杀死：

1. 删除实际 Sound.stop。
2. 把毫秒位置直接传给以秒为单位的 start。
3. 去掉旧完成回调的 generation 门。
4. 去掉接触 ledger 的前置拒绝。
5. 去掉弹体终止时的滚行 voice.dispose。
6. 去掉背负恢复时的 placement 身份门。

原生显示、声音、MovieClip 和装载仍是源码执行器的显式端口。新增原生 runner 的源码重放仅证明它能加载约定 URL、运行两个 owner 场景、产生终态回执和清理，不证明真实 SWF 链接成功。

候选模式输出 `mode=candidate-only` 和 `history.status=SKIPPED_HISTORY`，不会把缺少历史对象当作历史对照通过。已将该模式下所有 `git` 的 `execFileSync`／`spawnSync` 调用设为抛错，完整 86 断言仍通过；完整历史比较仍须运行默认模式。

## 7. 独立原生音频 runner

文件：

- `scripts/run-sam4-sbc-audio-tests.ps1`
- `scripts/test-runners/sam4-sbc-audio/TestLoader.as.template`
- `scripts/类定义/org/flashNight/arki/audio/test/Sam4SbcAudioNativeTest.as`

现有 `Sam4SbcCannonTest` 提供异步 `beginNativeAudioProbe(owner, complete)`；新 native suite 才负责实际装载资源和结束协议。现有 sam4-weapons runner 不被本域改写。

在授权开发机完成匹配的三包及 Antigravity CS6 发布后：

```powershell
scripts/run-sam4-sbc-audio-tests.ps1
scripts/run-sam4-weapons-tests.ps1
```

专用 runner 复用既有 focused scratch 事务、编译锁、恢复与只读宿主协议，使用独立 domain `sam4-sbc-audio`。主代理已把 reviewed suite 和六条确切 AdditionalAs 路径同步至公共 runner 的已有白名单；该门仍参与实际执行。

它必须观察到：

1. 当前 TestLoader 加载实际 `../flashswf/arts/new/Antigravity专用素材.swf`。
2. 从主电影 unit owner 解析空锚点和两个声音；两声实际 position 推进。
3. 停止第一实例时第二实例保持活跃。
4. 不运行装备周期也能通过 PauseManager 停止；持有暂停期间 position 不前进。
5. 恢复后 position 合理，排除旧代码毫秒当秒的错误。
6. 对真实 `SBC穿刺铀制炮弹` 元件再执行相同一组检查。
7. 两次 `SBC541_NATIVE_AUDIO: 7/7` 和最终 `Sam4SbcAudioNativeTest: 6/6` 的本轮日志；退出时所有声音、锚点、探针、暂停 lease 均释放。

脚本记录实际 Antigravity SHA-256 并检查运行前后不变。Compiler marker、零编译错误或单次加载成功都不能替代上述行为行。试听仍须额外检查起音、取消截断、暂停／恢复、长蓄、两单位并发、滚行尾声和爆炸自然尾音。

## 8. 交付和剩余门

- 本域没有提交／push，没有启动 CS6，没有修改或重写生产 SWF。
- 发布应为匹配的三包、Antigravity 真源产物、声音真源及清单整套；不能配冻结旧 SWF。实际音频装配与全仓归属由主代理汇总。
- 当前绝不把本地 class 可执行、源码 101／150 通过、历史原生 485 通过升级为本轮原生通过。
- 剩余阻断：真实资源库链接、CS6 编译、Player20 生命周期／pause／unload、试听、姿态／体型及 area40 与恢复136差异、非等比根变换、原生并发混音与 P50/P95/P99。
- 回退必须成套恢复源码、数据、音源／资产和匹配三包。不能靠重新开启 Cfx 全局包装回退表现，否则本域已复现的重复 1800 接触反例会重新出现。
