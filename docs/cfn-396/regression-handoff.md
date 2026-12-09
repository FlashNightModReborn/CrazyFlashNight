# CFN-396 回归证据与本地原生验收交接

冻结 main：`90e8e6d73e8b457ee11891cf3861e0168062e0f1`。本文件只说明 R4/R5 回归证据、工具边界和本地执行步骤；候选生产文件、构建闭包和总交付状态以总报告为准。#396 仍需本地原生验收，不能依据本文件的云端结果关单。

## 已实际运行的结果

完整结果和被执行生产文件的 SHA-256 在 `docs/cfn-396/regression-results.json`。临时完整运行输出在 `tmp/cfn-396/*-results.json`，可用以下命令重建。

| 命令 | 真实结果 | 证据范围 |
|---|---:|---|
| `node tools/cfn-396/test-combo.js --baseline` | 冻结源码反例重现 | 两类 ABCDE 都是 `1,2,3,4,5`；同招已续 600 帧并复用实例；满层换新招重建 1 个 Meta |
| `node tools/cfn-396/test-combo.js --output tmp/cfn-396/combo-results.json` | 446,517 断言；156,988 事件；25,338 序列 | 实际 Combo / BuffManager / MetaBuff / PodBuff / PropertyContainer / Timer 方法体，与独立完整历史 oracle 差分 |
| `node tools/cfn-396/test-eligibility.js --output tmp/cfn-396/eligibility-results.json` | 491 断言；五份 XML 的 102 条记录、58 个独立指令名 | 固有指令身份并集、快捷栏排除、显式白名单、别名、七终结技、未知名和原型名拒绝 |
| `node tools/cfn-396/test-execution.js --output tmp/cfn-396/execution-results.json` | 585 断言 | 实际释放桥、ComboExecution、QuickSkill、SkillResourceService、默认行为、三路由、StateTransition、Buff 初始化/销毁等方法体 |
| `node tools/cfn-396/test-focused-source.js --output tmp/cfn-396/focused-source-results.json` | 494 / 0 | 原生 focused AS2 逻辑 suite 的源码投影执行；另解析新增原生 timeline 类的方法体 |
| `git diff --check` | 通过 | 补丁空白错误检查 |

运行环境为 Linux / Node.js 24.22.3。没有执行 CS6 编译、FP20 播放、AVM1 时间轴或发布正式 SWF。`test-focused-source.js` 的 494 / 0 是源码投影成绩，**不是原生成绩**。

伤害公式与 XFL 提取测试另见 `tools/test-combo-damage-source.js`、`docs/cfn-396-damage-ledger.json`；资格清册与实际输入加载顺序另见 `docs/cfn-396/eligibility.md`。它们不由本工具重新复制一套公式或资格实现。

## 工具如何避免“只验证自己的 mock”

`as2-source-runtime.js` 读取生产 `.as` 文件，保留原方法体，只处理类型注解、AS2 隐式成员查找、继承和类型转换调用。Buff 的计层、寿命、同 ID 替换、pending removal、属性聚合、Pod 注入与移除全部使用生产方法体。oracle 独立保存完整历史，从尾部扫描到首次重复，再取长度上限 5；不调用生产递推、四槽历史或生产资格表计算期望层数。

必需端口明确列入每份回执：Flash `Object.addProperty`、事件观察器、现有 `RoutingRuntime` attach 测试入口、场景信号、Huofeng 入口边界、技能装载描述符、世界身份和调度入口。释放测试中，`SkillResourceService.begin/reject/finish` 使用真实源码，调用次数只用外层观察器记录。

attach 端口显式复制 initObject 的 own 属性，并在 `afterAttach` 前采样 token 和倍率。它能证明候选代码的准备顺序及异常收尾；不能证明 AVM1 的真实 load/首帧顺序、移除后的 MovieClip 路径重绑定、`gotoAndStop` 对旧帧上下文的终止行为。后者交由下述原生 host 和真实关卡验收。

转换器在接入 `StateTransitionPlan.build(snapshot, ...)` 时发现了自身的静态成员同名遮蔽问题，已使形参/局部变量优先于隐式类成员，并重跑所有规则/生命周期测试。这个问题属于测试适配器，不计入生产缺陷。

## R4 云端覆盖矩阵

| 合同/边界 | 实际覆盖 | 原生仍须观察的内容 |
|---|---|---|
| D1 序列 | A、AAAA、ABAB 20 招满、ABC/ABCD/ABCDE 11/9/8 招满、ABCBD、ABAC、ABCCD；ABC 长度 1–7、ABCDEF 长度 1–5 穷举；每流派 48 × 256 随机事件并混入过期 | HUD 数字及真实输入轨迹与 oracle 对齐 |
| D2 续时 | 所有合法动作回到 600；同招 +0/u=1；满层换招/复读；到期 PENDING 状态不复活；清空后首招；Timer pause/resume | 游戏暂停、过图和帧推进接线，不把墙钟当游戏帧 |
| D3 资格 | 五份输入表并集；默认/AI/倒地受身同名回旋踢不计不续；真实被动指令 true 通过路由 job 只记一次；job 复用清零；派生跳跃和缺 linkage 不记 | DFA、通知、同帧和末帧真实键盘轨迹；全局/逐招开关和实际学习表 |
| 主动来源 | 已装备指令沿 QuickSkill 槽通道仍保留 fromCommand；槽 CD 不回落名字通道；未装备名字通道；固有指令直接快捷栏不计 | 实际键位、装备槽投影、玩家技能数据 |
| 失败释放 | 未学、MP、条件、战斗门、输入锁、CD、缺 linkage；保持层数/后缀/期限；失败只返本次成本，不覆盖行为的其他资源变化 | 完整游戏的真实条件函数与物品消耗副作用 |
| D4/D5 爆发 | 七终结技 × 0/1/20；Blade 4% 替换 2%；Fist 独立倍率；两全局属性不变；虚拟刀读取已提交 Pod；正常/回滚/结束 | 实际动画各生产点、黑闪及震血派生、火凤虚拟刀投影 |
| 首次采样 | `beforeAttach` → initObject token → attach 期间倍率 → `afterAttach`；首次回调中断亦回滚 | 一瞬/径庭 index 0 子 load、觉醒 index 0 缓存的 AVM1 顺序 |
| 生命周期 | 正常 unload、实际 StateTransition 接受替换、拒绝飞行跑切换、同状态新挂载、抑制旧 unload、主动接主动、主动接被动、跨流派、受击/死亡、manager reset、unit teardown | 龙斩/六连后摇接被动回自由态、主动末帧接下一技能、提前松键、真实过图/卸载 |
| 身份隔离 | 迟到捕获旧回调、重复 finish、旧 manager、错误容器父节点、错误技能名；清理后下一合法动作即时首层 | 同路径 `man` 真实重用及延迟卸载 |
| 旧超时反例 | 701 帧后爆发仍存活；无 700 帧 watchdog；HUD 爆发 timer 不伪装固定倒计时 | 长于原超时的实际技能窗口、暂停中的显示 |
| 小跳/闪现 | 真释放事务保留两类常态历史和期限；接管旧拳爆发后不继承其倍率 | 真实移动/无敌/松键行为仍满足旧合同 |
| BuffManager | 同 ID 更新、pending removal、真实组件 update 重入、真实 child-Pod remove 回调、路径重绑、加法聚合乘区保留 | 原生 property accessor 和相关已有 Buff suite |
| 异常 | behavior/attach throw 保留异常，清 pending，未提交回滚/退款；scratch 清空；真实 QuickSkill resource attempt finally 收尾、不起 CD | 原生异常 trace 与外层调用栈，不静默吞错 |

### 分配与更新次数

两流派分别在 1,000 次同招、1,000 次满层出招期间记录构造次数、Meta 身份、`addBuffImmediate` 和 `update(0)`。结果均为：额外 Meta = 0、Timer = 0、Pod = 0、`update(0)` = 0；Meta 身份不变。这里统计生产类构造和方法调用，不把 JS 投影器的辅助分配冒充 AVM1 堆分配或 GC 测量。

冻结版本的满层新招会重建 Meta；这一差异是直接执行冻结源码得到的结果。同招续时在冻结版本已经存在，不能根据旧注释把“同招不续时”当作恢复目标。

### 已转成永久回归的反例

1. **child-Pod remove 回调制造孤儿 Meta。** 外部即时移除旧 Meta 时，子 Pod 的回调先于父 Meta 解绑。如果此时允许新 record，新同 ID Meta 会在外层旧删除中失去索引。窄同步移除现已覆盖同一提交屏障，回调内拒绝新提交，下一正常动作可立即首层。
2. **beginDetonation 的 RHS 回调提前 finish。** 刀威力从 102 同步更新至 104 时，真实属性回调结束 pending execution。旧实现因实例尚未赋给 token，后续 fail 早退，留下 4% 与暂停计时。现已在准备返回后复核身份并允许幂等回滚；层数、历史、563 剩余帧及 102 正常威力恢复。
3. **已有正常层但 begin 返回 null。** 注入 Pod 缺失时不能把提交失败当成零层成功。现返回失败、返成本，不接受容器启动。
4. **异常留下永久释放锁/资源尝试。** behavior 或 attach 显式 throw 以前可留下 pending token。现事务与 QuickSkill 的 finally 分别退休 pending 和资源尝试，未提交只返本次成本，原异常继续抛出。
5. **受身回旋踢冒充正常搓招。** `Symbol144` 复用通用回旋踢路由。现在只有实际指令生产者传入 true，两个 job 消费后清 false，普通同名路由不计层、不续时。

## 本地执行顺序

先核对工作树及 main 差分，按总报告的模块/资产发布闭包生成候选发布物。以下 runner 复用现役 CS6 / FP20 host binding、互斥锁、TestLoader 备份与恢复、run-id marker；不要另造 SWF 或绕过原生 runner。

```powershell
powershell -ExecutionPolicy Bypass -File scripts/run-cfn396-combo-tests.ps1
powershell -ExecutionPolicy Bypass -File scripts/run-buff-manager-tests.ps1
powershell -ExecutionPolicy Bypass -File scripts/run-buff-hotpath-tests.ps1
powershell -ExecutionPolicy Bypass -File scripts/run-skill-container-transition-tests.ps1
```

`run-cfn396-combo-tests.ps1` 是新增 focused 入口，调用真实 AS2 `ComboContractTest`。它包含规则 oracle、同实例爆发/回滚、同 ID 与回调重入，以及通过真实 `RoutingRuntime` 测试 adapter 的释放事务。云端的 494 断言可作为逻辑计数参考，原生须记录新的独立编译/运行回执。

`run-skill-container-transition-tests.ps1` 保留既有 `SkillContainerTransitionTest` 的 65 断言门与 `PistolSkillAdmissionTest`，再执行新增 `ComboTimelineContractTest`。未复制 host 发布通道，也未把旧 suite 的门降级。

### 新增真实 things0 时间轴夹具

入口链为 **`ComboExecution.release` → 真实默认释放行为 → 真实技能路由 → `StateTransition` job → 真实 attachMovie/linkage/时间轴**。它不从真实存档/快捷栏启动；完整 `_root.主角函数.释放技能` 的资源与学习守卫由云端源码测试另测，实际玩家键盘路径仍属于关卡验收。

夹具含七终结技，径庭拳/黑闪拆为两个固定输入分支，共 **24 个 0/1/20 层场景**。它保存/恢复 `_root.成功率`，固定径庭许可输入，基准键含分支，避免随机黑闪污染 0/1/20 比较。觉醒启用 5 级内力爆发并断言真实震血弹体出现；HP/MP 额外项、重量/体重和刀技能系数均显式设置。

夹具使用真实动态 MovieClip、实际 things0 导出 linkage、实际首帧/子 load 和生产伤害表达式。倍率 helper 外包一层记录器，在原函数返回后记录值；弹体出口保存实际数字载荷，拳系每一条对应载荷与同分支 0 层基准按 1 / 1.01 / 1.20 比较。记录器不自行计算生产伤害公式。

边界端口明确如下：固定单位属性与地面场景；移动/联网/声音入口为无副作用端口；刀口位置出口直接采集公式载荷；弹体未送入完整敌人碰撞/防御/命中管线。空气端口显式声明 grounded，检查脚点重合后放行震地等待帧；意外进入快速下落分支直接失败。它不证明空中物理行为，也不依赖未定义函数静默放行。

每个场景运行 150 帧后检查原生发射、正常结束或已接受中断消费、全局拳/内力不变，再创建新轮首层并调用捕获的旧结束钩子，检查新实例不受影响。它不代替长按、提前松键、输入 DFA 或真实关卡受击时机。

需保留的日志：

- `CFN396 Native Attach`：case、path、frame、总帧数。
- `CFN396 Native Multiplier`：case、age、原生帧、倍率、当时 token.attached。
- `CFN396 Native Shot`：case、每段弹体类型/数量/威力、当时刀威力。
- `CFN396 Native Case`：场景发射及倍率采样次数。
- 三个 suite 的 Passed/Failed 和同一 `FocusedTestRunId` Start/Complete。

**该新时间轴夹具尚未在 CS6/FP20 执行。** 源码投影器只解析其类方法体；不能据此宣称 AS2 编译、RSL linkage、原生时间轴或上述 24 场景通过。本地若出现缺接口、编译失败或实际时序差异，应记录原始回执并修正夹具/生产逻辑，不能删掉失败场景或降低断言掩盖问题。

## 最后真实关卡关单门

本地 Agent 还须按总报告完成发布物一致性及以下观察：

1. 龙斩/六连后摇接真实被动，回自由态后下一招可首层；主动末帧接下一主动；不要只调用静态 `finish` 替代输入轨迹。
2. 一瞬/径庭 index 0 子 load、觉醒 index 0 缓存实际看到本次 token；后续所有段不漏乘、不重复乘。黑闪保留原内力值，仅技能威力增加。
3. 长按/提前松键、受击、死亡、过图、暂停、卸载和同路径 man 重建。>700 帧合法执行不能自行清空；旧回调不能清新实例。
4. 0/1/20 层真实 HUD、正常 600 游戏帧续期、满层/复读、开关与学习状态、失败 MP/CD、受身回旋踢、小跳/闪现负例；两流派时间/历史彼此独立。
5. 记录 CS6/FP20 版本、冻结/候选 SHA、发布源码清单与产物哈希、trace/截图/实际伤害、失败与修复。维护者确认后再关闭 #396。

## 本组交付文件

- `tools/cfn-396/as2-source-runtime.js`：限定 AS2 生产源码执行适配器。
- `tools/cfn-396/test-combo.js`：冻结反例、独立 oracle、规则/寿命/同 ID/分配差分。
- `tools/cfn-396/test-eligibility.js`：固定资格与五 XML 并集检查。
- `tools/cfn-396/test-execution.js`：生产释放/路由/生命周期及异常反例。
- `tools/cfn-396/test-focused-source.js`：原生逻辑 suite 的源码投影运行入口。
- `scripts/类定义/org/flashNight/arki/unit/Action/Skill/ComboContractTest.as`、`scripts/run-cfn396-combo-tests.ps1`、`scripts/test-runners/cfn396-combo/TestLoader.as.template`：原生 focused 逻辑入口。
- `scripts/类定义/org/flashNight/arki/unit/UnitComponent/Routing/ComboTimelineContractTest.as`：真实 things0 时间轴场景；接入现有 `scripts/run-skill-container-transition-tests.ps1` 和对应 template。
- 本文件及 `docs/cfn-396/regression-results.json`：可重现命令、回执、缺口和原生交接。
