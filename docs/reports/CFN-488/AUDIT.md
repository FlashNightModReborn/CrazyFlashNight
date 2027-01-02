# CFN-488 成长入口、隐式不变量与生命周期审计

工单：`CFN-488-GROWTH-LIFECYCLE-PRO-R0R6`。本页是 R0/R2 独立审计台账；生产修改、整体验证状态和本地验收结论以本目录交付报告为准。

冻结基线：`9ea2a04af6b508eedc337e793954f28b1d137cc8`，tree `6c9e4c4e1037eceebf1fdecc548d3a5e85733341`。数值反证读取该 commit 的原始生产函数；文件清单扫描读取实际工作树并逐文件记录 SHA-256，不能把 `HEAD` 字段误当作所有工作树内容均未修改。

## 1. 裁决与确定性反例

必须先解除“经验一定处在当前等级区间”的错误假设。冻结版 `SaveManager.unpackGameState` 会把 XP 上裁到 `E(Lv)`、下补到 `E(Lv-1)`，其中 `E(L)=floor(13L⁴+500)`。例如合法 `Lv=40, XP=40,000,000` 读回成 `33,280,500`，无任何消费事件却减少 **6,719,500 XP**；`Lv=1, XP=0` 又会被补成 500。Lee 的 `Lv35/XP0`、Cowboy 的 `Lv40/XP0` 是现役合法初装，不能用“高等级低经验一定损坏”消解反例。源头见 [SaveManager](../../../scripts/类定义/org/flashNight/neur/Server/SaveManager.as)、[经验脚本](../../../scripts/引擎/引擎_lsy_等级与经验值.as)。

采用的小边界是：保留玩家累计 XP；已提交 Lv 是自然成长结算水位；只在获准的成长点把 Lv/SP/身价作为同组事实推进。`SP_after = SP_before + Σ naturalSP(新跨越等级)`，独立赠送或消费 SP 继续归原领域。禁止通过 Lv 重算 SP 总额，也不增加 `pendingXP`、`pendingSP`、待升级奖励队列或另一份累计经验。

存档四槽准入由 [SaveSnapshotSchema.validateGrowthData](../../../scripts/类定义/org/flashNight/neur/Server/SaveSnapshotSchema.as) 统一检查：Lv 是至少1的 safe integer，XP/SP 是非负 safe integer；身价只要求有限非负整数，**不加 MAX_SAFE_INTEGER 上限，也不验证其与 Lv 的等式**。兼容可转为上述数值的旧数字字符串，拒绝空白、布尔/对象、NaN/Infinity、负值或小数；Lv/XP/SP 另拒绝超安全整数。普通读档、恢复和强制修复均在 root/context 首写前经过此门；它验证四槽表示合法性，不按经验阈值重算任何槽位，也不将合法高 Lv/低 XP 或历史身价判坏。

继承 #448：成长事实、属性投影、资源恢复和 Buff 生命周期分别由现役 owner 负责。默认即时升级继续走 `LevelUpRecovery`；延迟策略在旧场景成功退出后只提交事实，新体正常初始化。旧 Buff 单向销毁，新体按正常生命周期创建；不保存 Buff 快照，不复制或重新绑定旧 BuffManager，不让旧角色的恢复意图落到新体。

| 隐式不变量 | 原问题或反证 | 本次裁决 |
|---|---|---|
| 有效 XP 与 Lv 必须匹配当前区间 | 读档裁剪毁掉合法溢出，补下界伪造 XP | XP 只验证表示合法性，禁止按 Lv 裁剪；保持 safe integer 范围 |
| 每个成长调用只有一套上限 | 旧 Gym 内循环漏全局 cap；Task/Gym 自有循环与 BookRun cap 漂移 | 共享纯规则和模式上限，保留各事务 owner |
| SP 可从 Lv 推回 | 书架赠送、训练、任务、技能学习、战技消费均可独立变化 | 自然 SP 只加跨越级差，独立 SP 原值守恒 |
| “非战斗”全局 flag 表示旧战斗体已退出 | 返回获准后 flag 先 false，淡出清场尚未执行 | 当前世界的有效 stage gate 继续判定为延迟窗口 |
| 未确认奖励只影响奖励 UI | 普通 RewardStash XP 候选留在 root；技能专用门不覆盖它 | 场景成长额外检查现役 RewardCommit pending 门 |
| 保存/显示/投影成功是同一件事 | 投影抛错曾能跳过强保存；保存 throw 能反向中断已完成 teardown | 已提交事实先尝试保存；可失败投影隔离；不把保存尝试称为 durable |
| 延迟保持所有收益不变 | 以实际低 Lv 计算 XP 可以套利；金币/K 点上限仍看实际 Lv | 仅 XP 收益与 XP cap 准入用可达等级，其他消费者保持其真实语义 |

## 2. 可重跑扫描与证据边界

```bash
python3 tools/cfn488/audit-growth.py --output /tmp/cfn488-growth-audit.json
node tools/cfn488/balance-probe.js --output /tmp/cfn488-balance-probe.json
node tools/audit-main-legacy-ui-reachability.js --source-only --json
```

[扫描器](../../../tools/cfn488/audit-growth.py) 从 Git 跟踪路径及未忽略的新文件建立清单，不联网、不隐式取 blob、不改源。覆盖 AS、XFL 的全部 CDATA、C#/JS/TS/Python/PowerShell、Rust、MJS/CJS、JSFL、shell/batch、XML/JSON/TOML/YAML/CSV 和工程配置等文本；对非 XFL XML 保留普通数据扫描，完整扩展集合随 JSON 回执输出。中文成长字段及 English XP/Lv/SP/level/experience 等别名同时入账。每个命中保留路径、物理行号、函数提示、表面类型、角色分类、root 读/写候选与源码片段；每个输入保留 SHA-256。UTF-16 BOM 及两份独立核验的 GB18030 旧文本有明确编码标识。

台账是**候选集合**，不是正则推导出的可达调用图：同一行赋值不等于 root 写入；敌人等级、装备等级、技能等级、动画层级、测试桩和镜像实现不自动成为玩家等级消费者。动态 root 键与存档 tuple 位置另按现役 owner 人工追踪。缺失/不可解码文本在输出中逐项列明，`completeMaterializedTextCoverage` 为 false 时不能报告全量文本已覆盖。源码命中、XFL 导入闭包和实际 SWF/AVM1 可达性是不同证据层。

额外发现 `flashswf/ComicTool/things{空,1…7,BG,JT,_hthBG}.bat` 共11项实际是 CWS 压缩 SWF v8，不能以 GBK 或宽松解码伪装成 batch 文本。扫描器只对这11个精确路径进行签名、zlib 完整流与解压长度验证，作为 `excludedBinary` 单列原始字节 SHA-256，并以 `binaryAliasExcluded` 独立计数；没有反编译，也没有把它们计作已审源文本。工单目录 `docs/reports/CFN-488/` 的输出同样显式排除，避免证据自哈希循环。超长 minified 行只把函数名提示限制在首个 `function` 前后192字符，XP/Lv/SP 事实与关键词仍扫描全行。

初始 sparse 扫描明确暴露整个 Flash 文本树的缺口；物化 XML/AS 后又补齐素材生成 JSON/Python、Ruffle JS 等，并独立核验两份旧编码。收尾还加入 Rust/MJS/CJS/JSFL/工程等316条源码路径，避免 AMF 解析和 Node 包装层成为隐含排除。**最终文件数、命中数、0 缺失/0 不可解码结果、输入 SHA-256 及测试结果以本目录 `CLOUD_EVIDENCE` 对应的冻结输入回执为准**；不把并行施工中间计数、Markdown、二进制或所有仓库路径算作最终完成证明。扫描命令本身是清单工具，覆盖门必须显式检查输出中的 missing/unreadable 与完整覆盖字段，不能仅看进程退出0。

主 XFL 退役审计已独立运行：477 个 Include、477 个 included symbols、123 个 reachable symbols，0 error/0 warning；SWF 部分明确为 `skipped_source_only`。这仅证明当前作者主库没有旧奖励 UI 回流，不能替代最新主 SWF 的 ImportAssets/PlaceObject 核验。

英文别名扩扫新增的 production 命中已分类复核：Host/Web 中的 `playerLevel`、`skillPoints` 赋值是只读 DTO/缓存投影；基础设施、小游戏、素材层级和日志 level 不属于 root 角色成长；BookDefinition/Wasteland 的初装、成长与资格已纳入下表。没有把这些命中自动推广为使用可达等级的理由。

## 3. 成长入口与事务归属

| 入口 | 权威事实与消费者 | 提交/失败边界及裁决 |
|---|---|---|
| 敌人、玩家模板死亡 XP | 敌人模板 `计算经验值`、玩家模板同名路径 → 根经验脚本；经验倍率在调用前应用 | 外层 `已加经验值` 防重复；根 Lv 水位使重复成长检查幂等。XP 收益不改怪物/难度公式，宠物分支先执行 |
| `ItemUtil.acquire` | 通用经验值、技能点；有外层资产事务时并入 | 首写前 dirty，独立 SP 与自然 SP 分离。不能把事务 frame 当成领域快照；原 owner 继续负责 exact restore |
| `LootClaimCommitCoordinator` | experience/skillpoint scalar，奖励库存 one-shot 与领取金额 | 准入验证 before/after safe integer；先提交领取事实，再发布成长。`LootContainerService.publishPostCommitEvents` 对任意领取物品都可能调用成长，不只 XP 奖励 |
| `TaskRewardCommit.finish` | 交付消费、奖励 XP、独立 SP、自然成长、任务完成态 | `RewardStashService.begin/end` 同候选、同盘，实例 token 防重复交付；未知保存保留候选；resolved 只在确认提交后做投影与后继对话 |
| `GymTrainingPanelService.finish` | 费用、永久训练属性、基础 XP、到上限转 XP、独立 SP、自然成长 | 同一 AS2 会话候选与耐久边界；owner/context/body/world/sourceExt 校验，未确认候选禁止冷投影读取。完成动画不是奖励凭证 |
| CF6 Type61 checkpoint | 达到检查点目标等级所需的 XP 差额、独立 SP、自然 SP | 原 checkpoint/RewardStash 事务拥有一次性领取。这里是玩法内固定即时成长，不接通用延迟队列 |
| 书架完成奖励 | `BookshelfPanelService` 向进入时原档赠送独立 SP | 书架切槽/完成事务拥有归属；不从当前临时等级推回原档 SP |
| 建角、换槽、临时角色初装 | `SaveManager`、`WastelandRecruitService` 直接设 Lv/XP/SP/身价 | 是上下文替换，不是一次奖励。初装高 Lv/低 XP 合法；普通奖励 clone ext 不应伪造成换角色 |
| pack/unpack、迁移、恢复 | SaveManager tuple `[0][3/4/6/8]` 对应 Lv/XP/SP/身价；Host/修复器有镜像层 | 必须保持合法原始 XP，恢复不能补自然 SP。生产/恢复/备份/回退都需核对；普通 normalize 不是经济重算器 |
| 技能学习/升级 | SkillLoadoutService 的当前 SP、实际 Lv 及 revision | 消费已提交余额；不能花未结算自然 SP；领域快照恢复保留原余额 |
| 战技 SP 消费 | 玩家模板 `释放主动战技`；三蝶手稿/天启大封印每次 10 SP | 审出最终扣款使用许可回调前旧余额、缺 dirty。候选已在回调后重读最终余额/费用、验证整数与余额、首写前标脏；原子战技自有结算继续保留 |
| 调试/作弊入口 | 显式设等级、设 XP 阈值、设 SP | 现役 `#sp:` 已限制为非负 safe integer，首写前调用 `markDirtyRequired`；存档门拒绝或抛错时保留原 SP。任意变量调试仍是显式破坏性写入口，不能据此推导日常 XP 不变量，也不作为默认奖励路径 |

入口源：[ItemUtil](../../../scripts/类定义/org/flashNight/arki/item/ItemUtil.as)、[LootClaimCommitCoordinator](../../../scripts/类定义/org/flashNight/arki/item/LootClaimCommitCoordinator.as)、[TaskRewardCommit](../../../scripts/类定义/org/flashNight/arki/task/TaskRewardCommit.as)、[GymTrainingPanelService](../../../scripts/类定义/org/flashNight/arki/ui/GymTrainingPanelService.as)、[CF6 Type61](../../../scripts/类定义/org/flashNight/arki/scene/Cf6Type61Service.as)、[玩家模板](../../../scripts/逻辑/单位函数/单位函数_fs_aka_玩家模板迁移.as)、[作弊命令](../../../scripts/引擎/引擎_aka_作弊码.as)。

旧 Gym 根函数原先只在进入时检查全局 cap，循环内缺少全局等级条件，故 `Lv99 + 大额XP` 可越过 100；不是仅有延迟升级才产生的问题。Task/Gym 的复制循环又没有模式 cap。把这些规则归并到纯计算能减少实际漂移，不需要新建“通用成长事务管理器”。CF6 checkpoint 的固定成长保留领域代码，因为它同时拥有检查点进度、独立 SP 和剧情奖励，不应为代码行数整齐强行挪走。

性能上，可达等级扫描从实际 Lv 起步，成本为 `O(cap−Lv)`，当前全局 cap100 下有界且无递归。没有缓存另一份 effectiveLevel。普通无成长或延迟通知已在根入口短路，避免每杀重复构造 plan/遍历待结算级数；实际需要成长时才分配纯计划对象，冷边界再按新跨越等级计算自然 SP。这个小合并比引入长期同步的缓存与管理框架更容易验证。

### 3.1 独立 SP 与自然 SP

自然 SP 现役规则：挑战模式每级 15；普通新等级 2–10 每级20，11–20 每级30，21–30 每级50，31–40 每级60，41–50 每级70，51–60 每级80，61–70 每级90，71以上每级100。规则用的是**新等级**。Lv1 自然起步从0计算，到 Lv20 为480、Lv40 为1580、Lv60 为3080、Lv100 为6980；这些数只用于校验级差，不能覆盖玩家现有 SP。

例如 [CF6 Type61 数据](../../../data/stages/books/cf6-type61.json)的初始 SP1050 与检查点独立奖励合计1640不属于上述自然成长；技能、战技也会花掉余额。以等级重新构造“应有SP”的修复会同时抹掉赠送、撤销消费或重发收益。训练、任务、书架及原子奖励必须把独立 SP 与自然增量留在原候选内。

## 4. 模式、临时角色与上限

| 场景/模式 | Lv/XP 语义 | 延迟策略裁决 |
|---|---|---|
| 普通战斗 | 全局 cap100，累计 XP，实际 Lv 才有属性与资格 | 可选 transition；默认 immediate |
| 普通基地/健身 | 非战斗安全成长点；训练拥有完整 durable candidate | 正常即时；冷读基地首次新体初始化前可推导未结算成长 |
| 挑战模式 | 现役自然 SP15；任务金钱/K系数另有规则 | 强制即时，不改该玩法节奏 |
| repair-campus 等书中临时角色 | 同槽 `bookRun` 明确标识临时归属 | 强制即时；不能仅靠 `isBookStageContext` 判断 |
| wasteland recruit | 模式 cap20，初始等级/XP 来自 career，初始 SP0 | cap20 与即时均保留；毕业门槛用实际等级 |
| CF6 sting / Type61 | 合法路线 cap60；历史初装 Lv60/XP157,526,193；Type61 Lv35/XP17,372,868 | 固定检查点成长即时；不能因主档设置取消中途成长 |
| Lee trial | Lv35/XP0 是合法初装 | 同槽 bookRun 强制即时；可达等级从已提交 Lv 起步，不能倒退到1 |
| Cowboy test | Lv40/XP0 是合法初装 | 与 Lee 同样处理，不根据 XP 自行重置等级 |
| Warlord 内部战术交战、标定 | 借用/模拟单位，敌人计算经验被替换为 no-op，另有禁存档/上下文恢复 | 不建立新成长流水；归还上下文由原 owner 处理，不向被借身体补成长恢复 |
| 竞技场特殊 roster/mixed/escalation | `角斗场应用怪物安全覆盖` 禁掉落且把经验函数设为 one-shot no-op | 不凭“战斗”标签假定有 XP；普通人形路径仍按现役入口核验 |
| 宠物 | 本级局部 XP，与玩家累计 XP 不是同一个数值模型 | 保留现役规则：严格 `>` 阈值、一次最多一级、升级清零，溢出不继承；本单**不声称宠物经验守恒** |

`_root.最大等级=60` 是单位属性/插值计算范围，与 `_root.等级限制=100` 的玩家成长 cap 不能混用。模式 cap 只限制后续等级与玩家击杀 XP 准入，不把已拥有累计 XP 截到 cap 阈值。超过 cap 的已提交等级不得被普通成长降级。

> **2027-01-02 后续修订交叉索引**：上表中“挑战模式 / 同槽 `bookRun`（`repair-campus`、`wasteland-recruit`、`cf6-sting`、`lee-trial`、`cowboy-test`）强制即时”为 R0/R2 初始保守边界，已于 2027-01-02 随移除 `PlayerGrowthRules.specialMode()` 解除（详见 [ADR.md](ADR.md) §2 / §6）。上述模式在战斗关卡中现已服从 `levelUpPolicy`（保留各自 cap 与自然 SP 规则），其中 `wasteland-recruit` 与 `repair-campus` 奖励池已解耦，CF6 Type61 清房检查点配额继续保留显式即时结算。

模式源：[BookRunService](../../../scripts/类定义/org/flashNight/arki/scene/BookRunService.as)、[WastelandRecruitService](../../../scripts/类定义/org/flashNight/arki/scene/WastelandRecruitService.as)、[WarlordActionEncounterService](../../../scripts/类定义/org/flashNight/arki/scene/WarlordActionEncounterService.as)、[场景脚本](../../../scripts/逻辑/关卡系统/关卡系统_lsy_场景转换.as)。宠物溢出是否调整，应另做数值设计与存读档验收；不能借此次玩家保护修复静默改变宠物成长速度。

## 5. 等级消费者分类

| 消费者 | 等级语义 | 裁决及延迟实际影响 |
|---|---|---|
| 玩家击杀 XP 的等级差衰减与满级停入账 | 收益计算 | 仅 transition 使用累计 XP 可达等级，防止保持低 Lv 刷额外 XP |
| 装备、改装、拾取即装备、商店/制作门槛 | 实际资格 | `ItemUtil`、`EquipmentTuningService`、`PickUpManager`、`ShopWebViewService`、`CraftingPanelService` 保持实际 Lv；含反向等级门槛，不可全局替换 |
| 技能学习、主动技能解锁及 SP 余额 | 实际资格与消费 | `SkillLoadoutService`、目录 UnlockLevel/UnlockSP 保持实际 Lv/已结算 SP |
| 任务准入与关卡准入 | 实际资格 | `TaskPanelService`、`StageAdmissionFacts` 保持实际 Lv；不能凭待结算 XP 越过任务约束 |
| 雇佣、佣兵出现、宠物解锁和数量 | 实际资格/生成条件 | MercPanel、MercSpawner、PetPanel 保持实际 Lv；选择延迟可能推迟解锁 |
| ChoiceReward 候选与竞技场 tier | 奖励资格/匹配 | 保持实际 Lv；禁止把 XP 收益修正推广为更高 tier 的奖励权 |
| 金币/K 点掉落数量上限 | 独立经济计算 | PickUpManager 在非 easy、非 exactCurrency 的路径仍用 K点 `50+10×Lv²`、金钱 `50+3000×Lv` 上限及超额随机折算；延迟实际 Lv 可能减少金额，不承诺所有收入相同 |
| 角色初始化、闪避/等级差、XFL 兵器威力 | 实战属性 | Unit 初始值、DodgeHandler 与 things0/things3 多处 root Lv 公式保持实际等级；升级前战力不提前兑现 |
| 原生/旧 HUD、经验进度条、工具提示 | 展示 | 实际 Lv、原始累计 XP；图形比例可以 clamp，不能反写 XP。低经验合法初装同样不能显示成新等级 |
| 成就 ObjectiveEvaluator | 独立度量 | 当前只有 kill/economy/task/skillLevel/infraLevel 等，没有 player-level 条件；未发明“理论等级成就”接口 |
| 存档快照、Host DTO、修复/恢复工具 | 事实传递 | Lv/XP/SP 是独立保存字段；可视化、归一和修复不得用经验条区间改变事实 |
| NPC/敌人/佣兵自己的 Lv、装备/技能等级 | 非玩家 root 成长 | 保持各自含义；搜索命中不构成统一成长系统迁移需求 |

源例：[StageAdmissionFacts](../../../scripts/类定义/org/flashNight/arki/stageSelect/StageAdmissionFacts.as)、[SkillLoadoutService](../../../scripts/类定义/org/flashNight/arki/skill/SkillLoadoutService.as)、[PickUpManager](../../../scripts/类定义/org/flashNight/arki/unit/Action/PickUp/PickUpManager.as)、[ObjectiveEvaluator](../../../scripts/类定义/org/flashNight/arki/achievement/ObjectiveEvaluator.as)。XFL 武器动作既有 `mp*(Lv/100)²`、`Lv*10` 等直接公式，维持实际 Lv 是保持角色属性一致性的要求，不是遗漏替换。

## 6. A/B 数值反证

探针直接读取冻结版[经验脚本](../../../scripts/引擎/引擎_lsy_等级与经验值.as)，仅擦除类型注解后在 Node 中执行原函数体。即时方案调用原始成长函数；A 抑制升级且仍以实际低等级计算经验；B 只把可达等级喂给原 XP 公式和 cap 门，再恢复实际等级。B 是策略 oracle，不是新生产集成、真实 AVM1 或生命周期实现的替身。

| 场景 | 条件 | 即时累计 XP | A：实际 Lv 延迟 XP | B：可达 Lv 延迟 XP | A 的新增 XP / 即时新增 XP |
|---|---|---:|---:|---:|---:|
| 低等级连续刷怪 | Lv1/XP0，敌Lv1，基础2500，1000杀 | 274,726 | 2,500,000 | 274,726 | 9.1000 |
| 跨一级阈值 | Lv40，`E40-100`，敌Lv39，基础10000，100杀 | 33,785,400 | 34,280,400 | 33,785,400 | 1.9802 |
| 高难度低级怪 | Lv40，`E40-100`，敌Lv20，基础10000，难度2.5，500杀 | 34,768,549 | 34,842,900 | 34,768,549 | 1.0500 |
| 大额连续跨级 | Lv1，敌Lv50，基础50,000,000，5杀 | 134,999,999 | 250,000,000 | 134,999,999 | 1.8519 |
| 接近全局 cap | Lv99，`E99-100`，敌Lv95，基础1,000,000，100杀 | 1,249,025,213 | 1,273,775,213 | 1,249,025,213 | 100 |
| cap20 边界模型 | Lv19，`E19-100`，敌Lv15，基础1,000,000，25杀 | 1,944,573 | 7,944,573 | 1,944,573 | 25 |
| 高 Lv/低 XP 初装 | Lv35/XP0，敌Lv35，基础1000，50杀 | 50,000 | 50,000 | 50,000 | 1 |

七个已结算初态的同杀序列中，B 与即时的累计 XP、最终可达 Lv、最终自然 SP 都相同。实际 Lv 在战斗内保持初值，延迟路径没有调用升级恢复。cap20 一项是 cap 数学反证；现役书中玩法实际强制即时，不是承诺给招募模式启用延迟。

**不能把上述等价外推到任意初态或策略切换。** `Lv40/XP40,000,000` 已经有待结算经验时，敌Lv20/基础10000/100杀：原默认即时为40,045,446，B 为40,045,400，差46。原因是原即时的第一杀先按 Lv40 算经验再升级，而 B 开始就按可达 Lv42。保留默认即时顺序是明确兼容选择；设置 setter 不触发升级，切回即时后下一个现役成长入口才结算，不能宣称这种切换也逐点等价。

原公式在“玩家高于敌人”分支再次乘难度，即难度影响两次；探针完整保留此行为。本次未顺手重平衡它。同杀序列只是控制变量：延迟战力、技能、实际经济门槛会影响真实战斗耗时与可完成路线，故不等于相同游戏时间内所有收益一致。

## 7. 生命周期与失败路径复核

场景路径应按此因果顺序：loot/placement/输入候选预检 → 捕获旧世界最终资源与成长归属 → 成功退役旧世界 → 原资源回执提交 → Lv/SP/身价推进 → 新体按最终事实初始化。成长 proof 只保留 context、slot、generation、原 fade ticket 和一次 claimed 标记；不记录另一份 XP 或跨图 Buff。

独立复核已经要求并在候选实现中检查了下列边界：

- `SceneTransitionGuard` 的当前世界身份和 fade ticket 在清场前有效；清场后使用 `ownsFade`，不能再要求已销毁的旧世界仍是 current。
- 相同槽位重新读档、换档、死亡/新 run、取消/替换 fade 都使旧 proof 失去归属；单纯 ext clone 不是换角色。
- 返回基地接受后 `StageManager.clear` 会提前撤销 battle flag；旧 `gameworld.__playerSceneGate` 仍证明战斗体存活，迟到领取不能在此时清 Buff。
- Gym/奖励技能专用输入门之外，必须检查普通 RewardCommit pending；清场期间回调可能改变输入门，commit 点仍需重验。
- `LevelUpRecovery.refresh` 的前置身份读取也可能抛错，不能假定只需保护其 execute 内部。强保存尝试先于投影，投影/动效失败不撤销事实。
- 保存同步回调可能更换 actor/context；保存前捕获原成长 owner，保存后仍向该 owner 提交，不能重新查找后来新体并为它补治疗。
- 清场已成功后的保存 false/unknown/throw 不能倒退为“旧世界未退出”，不能反向 abort 已提交资源回执。
- 不把 `requestStrongSave():Void` 解释为 durable fence。它可能把请求并入外层资产事务，也可能尝试失败并保留 dirty；只有 SaveManager 的真实整盘确认才是耐久证据。

默认即时的多级一次结算继续由 `LevelUpRecovery` 负责单次回满及单次动效。transition 明确放弃战斗内升级治疗，也不在边界补一次满血或满蓝：跨图承接旧体最终的绝对 HP/MP，新上限由新体决定。保存/冷读同样不应凭 XP 溢出重放旧体治疗。这个代价必须在设置说明及本地验收中可见。

内存 exactly-once 与跨崩溃持久化分开评估：相同 XP 下，Lv 推进后再调用只得到零新增 SP；整盘读回必须是相互一致的 XP/Lv/SP。若读回旧镜像，使用该镜像的 Lv 水位重新推导；若读回新镜像，不再发自然 SP。该推理依赖现役完整候选保存/恢复边界，不能靠 source-only 探针证明 SharedObject 的平台行为或发布版回退安全。

独立复跑的 [growth-lifecycle 探针](../../../tools/cfn488/growth-lifecycle.js)直接执行当前规则、根经验函数及 SceneManager 方法体；默认恢复用真实 `LevelUpRecovery.refresh/execute` 与 `BuffManagerInitializer.reset` 方法体，技能调用使用真实技能方法。场景移除、协调器、Buff 存储/构造器和保存端口仍为 double。测试通过只覆盖它明确列出的因果关系；最新用例数与输入散列以最终回执为准。真实 AVM1 闭包捕获、onUnload/同路径 MovieClip 重指向、共享模块单一类归属、产物与源码对应关系仍保留本地门，不允许从 Node 的对象身份直接外推。

## 8. 有证据的排除与待本地闭环

| 命中或路线 | 判定依据 | 处置 |
|---|---|---|
| 旧挂机菜单7处 `XP += 50000`、场景计时器直接 XP/SP | 三器材 release 仅调 `openGymPreview`，失败只提示，没有旧菜单回退；现役 Gym service 自持训练事务 | 保留历史源库命中台账。旧计时器仍有 placement，不声称所有历史代码删除；实际资产是否含旧入口留 native 核验 |
| 旧奖励 UI 的 XP 写入/回滚 | B07 退役裁决；主 XFL Include/placement 闭包审计通过，当前现役脚本无旧 UI opener | 不为已退役 UI 新建成长事务；历史库源和独立 SWF 不等同当前主程序可达 |
| 旧宠物领养、旧技能/商店 UI | 明确旧版符号或主库退役；现役 Pet/Skill/Shop service 另已审计 | 区分 legacy 源与现役资格检查，禁止仅凭文件名删除 |
| 测试桩、生成 manifest、历史证据、数值工具镜像 | 扫描 role/源归属；实际生产装配清单另核对 | 记录与排除，不把镜像测试通过当作生产实现通过 |
| 给所有系统换成经验可达等级 | 会提前解锁装备/任务、提升奖励tier、使已提交属性与资格分裂 | 否决；可达等级只用于 XP 收益与 cap 准入 |
| 通用 GrowthManager、持久化待升级账本 | 现役 XP/Lv 足够推导，且任务/Gym/RewardStash 已有事务 owner | 否决；新增第二状态只会增加迁移、unknown-save 与回退面 |
| 保存/恢复 Buff 快照或复活旧 BuffManager | 违背 #448 单向生命周期，跨体身份与资源恢复难以审计 | 否决；保留 destroy/new |
| 顺带修改宠物溢出、难度双乘、掉钱等级公式 | 属独立数值设计，会混入默认行为变化 | 本单不改；按本页边界明确保留，不能宣称已修正 |

本地约一小时验收应至少包含：默认即时跨多级的恢复/特效；transition 多次击杀保留 Buff，连过两图等级/SP各结算一次且资源不补满；战斗保存/重启保留溢出；基地冷读推导；切换策略不立即投影；奖励 false/pending/throw 与退出重入；cap100/cap20/cap60；Lee/Cowboy 高Lv零XP；CF6 checkpoint独立SP；训练候选未确认；SP战技消费后保存重读。还需新鲜 AVM1 编译、模块归属、真实 MovieClip 同路径替换、Host/旧 HUD 体验与配套产物核验。

所有云端源码检查/Node 适配器结果都不能标为真实 Flash 通过；没有读取玩家档、没有占用开发机、没有正式发布。尤其回退到仍含旧读档裁剪的历史版本会再次损失合法溢出，单纯删除设置字段不构成安全回退，必须先保留原档并走经审计的向前兼容/恢复路径。
