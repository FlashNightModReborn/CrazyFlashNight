# CFN-396-PRO-R0R6｜云端候选施工与本地原生验收交接

## 本地验收与交付（2026-12-10）

主线集成基线为 `148b4516870e23adcaffd0b682884f46850eb863`。本地原生回归定位并修复了龙斩气伤、龟派气功和震血的 AVM1 取值作用域。Flash CS6 12.0.0.481 成套编译了以下四件产物，均为 0 错误、0 警告。

| 产物 | SHA-256 |
|---|---|
| `scripts/asLoader.swf` | `c06ea9307ef8646ec6f4de199bb0149c101f9fb7262e2b626b4066acd3d60578` |
| `scripts/asLoaderLogic.swf` | `d18275ee11fa9691eef4e95d65a9154a41f7c4b122fcd8a889f71bdf11be5589` |
| `scripts/asLoaderShared.swf` | `ea7e4b4372dc18afb36c1eb770115e0c428fe7b14484e62850216c71fb3d53aa` |
| `flashswf/arts/things0.swf` | `7f9cd85d884de5d2d6e0bed9f518f4a9583652e29526ce55676e20fda00ff2c1` |

- AS2 生产类归属和继承顺序通过。原生连携契约 494 项全通过，时间轴 27 个场景、292 项断言全通过，覆盖 0/1/20 层、首次采样、接管、旧回调和下一轮叠层。
- 容器转换 65 项、手枪准入 228 项、Buff 管理 187 项、Buff 热路径 134 项、火凤契约 292 项通过。完整火凤原生套件在集成基线和候选上均为 8,133 项通过、28 项失败，失败明细逐项一致。
- Flash Player 20.0.0.228 普通入口实机进档并显示房间、HUD 和地图。重启后，隔离回归档全程自动从房间进入靶场，七个终结技快捷键均对终结者靶造成正伤害，确认存档落盘并正常退出。画面捕获短暂停顿后自动恢复。物理键盘长按与主观手感未单独量测。
- 维护者已确认验收结果并授权主线交付和关单。需要回归后摇接招、结束后首层、龟派气功长按与觉醒震地的派生段。

## 云端交付状态与基线

云端阶段完成了生产候选源码、必要 XFL、回归工具与原生夹具，随后移交本地编译和实机验收。

- 冻结远端 `main`：`90e8e6d73e8b457ee11891cf3861e0168062e0f1`。
- 候选分支：`codex/cfn-396-pro-r0r6`。最终提交链接以 [#396 回填](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/396) 为准。
- 行为权威：[维护者工单 D1–D8](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/396#issuecomment-7554328337)。没有整体回滚 12 月 5 日提交，没有复活 `unit.buff`、旧 HUD 计时或 700 帧共享挂起锁。
- 云端环境：Linux、Node.js 24、Python 3.12。没有执行 CS6、FP20、真实 WebView2 Host 或游戏关卡；没有生成或改写任何 SWF。
- 本次源码和生成登记作为一个原子候选提交：规则新 API、旧 hook 退役、释放接线、root 桥及 XFL 调用相互依赖。S1/S2/S3 的验收仍分别列出，不能单独部署其中一段。

### D1–D8 逐条落实

| 合同 | 候选实现与验证位置 |
|---|---|
| D1 | 两类 Meta 各自保存四槽最长无重复后缀；独立完整历史 oracle 校核固定、穷举与随机序列，见 R1、R4/R5 |
| D2 | 所有合格成功动作刷新同一 600 游戏帧计时器，同招/满层亦然；非资格不改期限，见 R1 |
| D3 | 明确普通指令和两项快捷白名单；实际提交携带来源，回避/受身/终结技/失败不计层，见 R0、R1 及资格清册 |
| D4 | 刀威力常态 2%/层、三终结技 4%/层原位替换；按本次实例结束消费，见 R2、R3 |
| D5 | 四拳终结技完整威力公式乘一次 1%/层；常态无数值、闪现/小跳排除，见 R3 逐段清册 |
| D6 | attach 前安装普通 Object 执行凭据，接受交接/捕获卸载时幂等收尾；失败原位回滚，见 R2 |
| D7 | 四槽 O(1)，同招/满层复用实例，无新增常态扫描或独立计时器，见 R1 与分配计数回执 |
| D8 | 四个最新图标保留；HUD 与九条技能描述同步普通/爆发语义，既有开关不变，见 R1、R6 |

## R0：现役普查与历史裁决

历史实现已经按实际源码核对：

| 基线 | 已确认行为 | 本次处理 |
|---|---|---|
| `f3e3394574ccfaa51cfceb0104a204da336b83e4` | 最近四招标量槽、最长无重复后缀、层数未变复用实例；同招不续时 | 恢复算法和复用；同招续时按最新 D2 修改 |
| `48a1387df0228360c0f743d41c67572c90c31c19` | 固定异招 +1；满层换招仍新建；加入拳连携、开关及引爆 | 保留有效功能，修正算法、乘区与生命周期；历史“用户裁定”注释不授予权限 |
| 冻结 `main` | 前述回退仍在；引爆在释放行为之后，清理依赖无身份 skillEnd 与共享字段 | 改为实际释放/容器执行事务，在 attach 前准备、执行退出时按实例消费 |

[资格说明](eligibility.md)、[122 行 JSON 清册](eligibility-inventory.json) 与 [CSV](eligibility-inventory.csv) 覆盖 93 条技能配表和 29 个额外兵器动作。字段包括固有指令、实际生产函数/入口门控、别名、释放来源、流派、容器、伤害及结束脚本索引、DOM Include 与发布资产归属。清册区分生产、兼容、历史孤儿和未裁决项；不是仅凭名称搜索确认覆盖。

确认普通指令资格为刀 40 项、拳 14 项，另有 7 个回避/防御指令排除；无指令普通快捷白名单只有地震、主动升龙拳。关闭总开关、逐招开关或未解锁不改变固有指令身份。龙斩/六连/空间斩的配表 ID 是 20/21/22，工单中的 30/35/50 是解锁等级，代码不混用二者。

两个额外成立问题已在范围内修复：

1. `light_weapon.xml` 两个错位 `</Commands>` 使标准 XML 解析失败。仅修结构，25 个 Command 的内容、顺序、参数逐字不变；证据见 [input-xml-repair.json](input-xml-repair.json)。没有改变重复 heavyWeapon ID 的加载覆盖策略。
2. 普通回旋踢与倒地受身共用容器。通用路由不能凭名字赋予计层资格：现在只有 14 个拳、80 个刀的实际指令调用点显式传 `fromCommand=true`，通过复用的状态作业参数提交，受身/AI/普通普攻/跨容器默认 false。见 [passive-origin-evidence.json](passive-origin-evidence.json)。

## R1：规则、资格、展示

两类 MetaBuff 各自保存四个历史槽和 `u/count`。新实例首招 +1；以后 `u=min(旧u+1,同名间隔,5)`、加 `u-1`、最多 20 层。AAAA 的后续动作加 0 但把 u 降到 1，合法出招均续 600 游戏帧；到期/消费/销毁后历史消失。普通非资格动作不触碰实例、后缀或截止点。

同招或满层时复用 Meta、Pod、Timer 与 HUD 对象，只改标量历史和原计时器；没有数组/Map 历史、常态新扫描或新定时器。四名称比较有界；层数实际增加时沿用既有 Meta 同 ID 替换。回归对连续 1000 次同招、1000 次满层换招核对了额外分配与 `update(0)` 次数。

主动指令的来源沿 `QuickSkillInputService.releaseBySkillName → releaseSlot/主角释放技能 → ComboExecution` 传递。快捷键调用不携带该来源，固有指令技能不能靠关开关混入快捷白名单。被动来源在状态作业创建、消费及清理处归零，挂载成功且未被 JumpDerive 接管才记录。反馈提示/DFA 兜底/末帧不再各自记账。

HUD 保留四个最新图标，明确普通刀威力、引爆刀威力、空手指定技能威力、同招续时和执行结束消费。爆发时不把暂停的常态计时器显示成假期限。`skills.xml` 仅修改 7 个终结技和 2 个开关的 Description，非描述字段保持相等。

## R2：执行事务与收尾权威

采用 **既有状态作业/退出端口 + 局部普通 Object 执行凭据**。没有建立新的通用连招框架。仅靠 MovieClip 引用不足以抵御 AVM1 同路径重用；仅订阅全局 skillEnd 也无法覆盖已被抑制的旧 onUnload。

```mermaid
flowchart TD
    G["原有学习、资源、模式门控"] --> R["class 释放事务：来源、MP、按键"]
    R --> J["既有状态作业接受交接"]
    J --> O["结束旧执行，按实例消费"]
    O --> P["准备引爆，initObject 携带 token"]
    P --> A{"真实 attach 成功？"}
    A -->|成功| C["提交一次计层或引爆执行"]
    A -->|失败| B["恢复原普通实例与剩时，返本次 MP"]
    C --> D["伤害生产端读取本次执行"]
    D --> E["结束、打断、接管、卸载：幂等 finish"]
```

### 开始与失败

`ComboExecution.release` 在 class activation 中持有事务。主角技能通过 `StateTransition` 的 goto 后作业挂载，避免旧 man 被卸载后尾部代码不再执行。按键值在首帧前设置，MP 只扣一次；缺 linkage、准备失效或门控拒绝不报告成功，QuickSkill 不启动 CD。

`beforeAttach` 原位把有效普通实例切为引爆：刀模板 Pod 与实际注入 Pod 同步从 2%/层改为 4%/层，拳只保存 `1+count*0.01` 技能倍率。原普通计时器暂停，四槽历史和剩时保留，因此挂载失败可恢复同一实例，既不消耗也不续期。无层可以正常释放；有有效层但不能兑现引爆，明确失败，不伪装成零层成功。

准备前保存实例，准备后复核执行/manager 身份。真实属性回调可能在 `beginDetonation` 返回赋值前结束执行，这一反例已复现并修正。行为或 attach 抛异常时清 pending、恢复尚未提交的实例及本次成本，并继续抛出原异常；不靠静默 fallback 掩盖失败。快捷槽资源通知也在 finally 中收尾。复用 initObject 的 token/火凤快照在 finally 删除，不能污染下一次挂载。

### 结束与同步可见性

- 已接受的状态替换在 `StateTransition.apply` 中先 `finishCurrent`，再执行原移除/跳帧流程。拒绝或 pose-only 请求不提前消费。
- `RoutingLifecycle.bindEndCleanup` 的 class 闭包捕获该次普通 Object token，旧回调不会重新读取单位上的新执行。
- 单位卸载、BuffManager reset 先结束执行，再走既有销毁流程。
- 保留 `suppressOldManUnload`，不破坏防旧动画覆写状态的保护；不要求补发全局 skillEnd。
- `BuffManager.removeBuffIfCurrent(id, expected)` 校验实例，update 外同步兑现移除/属性，update 内使用既有延迟队列。同步移除的子 Pod 回调也置于现有重入屏障，避免同 ID 新实例被旧映射删除。
- 已消费实例不能再续活或吞下一招。管理器正在 update 时拒绝同步动作提交；完成边界后的下一合法动作立即从首层开始。

原型“清理只靠无身份 skillEnd”已被 suppressed unload、迟到回调和跨流派反例淘汰；固定 600/700 帧锁没有迁移进新适配器。长期执行的正确性依赖真实退出端口。龟派已核对的保守时间轴上界为 240 帧，不能声称它已证明超过 600 帧；觉醒震地可停帧等待落地，仍需原生长执行/暂停回归。

## R3：伤害与最小资产闭包

[伤害报告](../cfn-396-damage-handoff.md) 和 [逐段清册](../cfn-396-damage-ledger.json) 给出原公式、生产帧、缓存/派生、非威力字段与文件哈希。

| 类别 | 生产处理 |
|---|---|
| 刀常态/引爆 | 仍是 `刀属性.power` 的既有乘区贡献；20 层分别 +40%/+80%，引爆替代常态。龙斩不含刀威力的气伤不因此整体 +80% |
| 一瞬千击 | 首段、第二段、多次派生 3 个完整公式各乘一次 |
| 径庭拳/黑闪 | 5 个运行分支；黑闪对 `pow(内力,2.5)` 的结果乘一次 |
| 觉醒震地 | 第 0 帧完整缓存乘一次，28 个消费者直接复用；共享震血仅匹配本次觉醒执行 |
| 龟派气功 | 共享函数覆盖 12 个调用点及持续循环，全部原威力项合成后乘一次 |
| 火凤虚拟刀 | 原虚拟基础值乘同一 BladeCombo Pod 值，root 桥避免 shared→boot 静态类引用；不引入物理随身刀或其他无关 Buff |

拳连携不修改全局空手攻击力、内力或非威力参数。弹体携带已计算的数值，命中端不再查询或重复乘算。小跳/闪现不在名单。空间斩原有斩杀项本来读取刀威力，保持此既有依赖。

火凤普通动作保留现役入场快照：采样当时已经提交的层数，本次 record 新层影响下一次动作快照。贯穿突刺 index 0 的子 load 已有实际伤害生产，因此不做事后刷新冒充首段覆盖，不另造预测计数或回写已发弹体。引爆仍按 D6 在首次生产前安装；三刀引爆沿原物理刀公式。

生产 XFL 只修改 things0 中一瞬千击、径庭拳-黑闪、觉醒震地三个元件的局部 CDATA。几何、Include、linkage、itemID、声音和原公式保留。LSY 两个共享函数与两个 root 桥属于 asLoader 逻辑；新 `ComboEligibility/ComboExecution` 登记为 boot，BuffManager/HuofengRules 的改动归 shared。roots/excludes 由既有生成器再生。

**本地最小发布集合为三包 asLoader + things0.swf。** 瓦巴杰克派生弹体未改，things-new/main 无本单重编需求。不能只发布 things0 或只更新某一个逻辑包。

## R4/R5：云端实跑与边界

最终命令、退出码、输出摘要和源哈希见 [cloud-validation.json](cloud-validation.json)。生产源码执行器从真实 AS2 方法体和 XFL CDATA 取代码，适配 AS2 绑定、Object.addProperty、事件观察、现有 attach/scheduler 端口及各 suite 明确列出的边界桩；独立序列 oracle 从完整历史反向扫描，不抄四槽递推。详细回归方法与夹具限制见 [regression-handoff.md](regression-handoff.md)。

| 检查 | 证据与范围 |
|---|---|
| `test-combo.js` | 446,517 断言、156,988 事件、25,338 序列；固定、穷举、随机、到期/销毁、两流派、同 ID、更新重入、实例/分配复用 |
| `test-eligibility.js` / `audit-eligibility.py` | 491 断言；固定资格与真实输入 XML、FeatureRegistry、冻结派发表独立比较；122 行清册，含 94 个被动指令调用来源 |
| `test-execution.js` | 585 断言；实际释放/QuickSkill、状态作业、路由、BuffManager、卸载/reset；0/1/20、701 帧、失败、旧回调、来源、重入与异常反例；实际龙斩/六连接被动→自由态→下一招 |
| `test-focused-source.js` | 494 断言；执行实际原生 focused 逻辑 suite 的源码投影，并解析原生时间轴 suite；未执行 AVM1 时间轴 |
| `test-combo-damage-source.js` | 417 个拳公式 + 165 个刀公式 + 57 个火凤检查；完整公式乘一次，非威力字段不变，5 个生产文件最小差分反证 |
| `audit-damage-assets.py` | 两次运行现役 XFL audit；基线和候选原始退出码均 1、输出相同；四拳技依赖闭包无缺失 |
| 构建/编码 | assemble/check、module 生成/check、BOM；未进行编译或声称现有 SWF 已包含新类 |
| 展示/文档 | Tooltip 源检查；文档治理保留基线已有超长行/段落失败，不修改无关文档来凑全绿 |

全库 XFL 旧债为 1 组重复 linkage、65 个失效 libraryItemName 引用；本次没有新增。四拳技递归符号闭包分别为一瞬 76、龟派 320、径庭 79、觉醒 138，均无缺失。比较器退出 0 的含义是“无新增问题”，不是全库审计通过。

明确未运行：CS6 编译、AVM1 首帧/子 load 排序、真实 MovieClip 同路径回绑、四个 SWF 新鲜度、跨 RSL 装载、输入实际键序列、实机 HUD 和最终命中伤害。Node 源码执行与原生夹具建设均不能代签这些证据。

### 云端复跑命令

```sh
node tools/cfn-396/test-combo.js --output tmp/cfn-396/combo.json
node tools/cfn-396/test-eligibility.js --output tmp/cfn-396/eligibility.json
node tools/cfn-396/test-execution.js --output tmp/cfn-396/execution.json
node tools/cfn-396/test-focused-source.js --output tmp/cfn-396/focused-source.json
node tools/test-combo-damage-source.js --baseline 90e8e6d73e8b457ee11891cf3861e0168062e0f1
python tools/cfn-396/audit-eligibility.py --output tmp/cfn-396/inventory.json --csv-output tmp/cfn-396/inventory.csv
python tools/cfn-396/audit-damage-assets.py --baseline 90e8e6d73e8b457ee11891cf3861e0168062e0f1
node tools/assemble-collapsed-frame.js --check
python -B -X utf8 tools/build-asloader-modules.py
python -B -X utf8 tools/build-asloader-modules.py --check
node tools/check-bom.js --module-scope --dir scripts/类定义/org/flashNight/arki/unit/Action/Skill --dir scripts/类定义/org/flashNight/arki/unit/UnitComponent/Routing
node tools/tooltip-catalog.cjs --check
node tools/validate-doc-governance.js --doc-only
git diff --check
```

## R6：本地 Agent 直接执行的验收顺序

1. `git fetch origin`，确认工作树干净且没有别人正在操作的 CS6 文档/运行进程；将候选提交应用于本地集成分支，比较冻结 SHA 到最新 main 的目标文件差分。冲突必须按 D1–D8 合并，不能恢复旧 hook 或历史固定 +1。
2. 运行上面的云端命令确认合并未改变契约；再用原生发布流程成套生成逻辑与资源。不要以旧 `publish_done.marker` 代替本轮 Compiler `0/0`、目标刷新和哈希。
3. 先跑规则 focused suite，再跑既有真实 things0 host 的扩展套件。该套件保留 SkillContainerTransition/PistolSkillAdmission，并追加 `ComboTimelineContractTest` 的七终结技矩阵。它使用实际 ComboExecution/default behavior/路由/状态作业与真实资产；单位属性和输入分支是测试夹具，不是完整存档/命中验证。
4. 在真实关卡完成下表；记录主/逻辑/资源版本、游戏帧、执行身份、Meta 身份、层数/u/剩时、刀威力或拳倍率、各段生产威力、最终伤害和 HUD。发现异常停在失败项，不用 fallback 或删除保护 marker 放行。
5. 原生通过后由本地 Agent 按项目流程提交/推送发布物及验收证据，回填 #396，维护者确认后才关闭。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/publish-asloader-modules.ps1 -Incremental
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/compile_test.ps1 -Target flashswf/arts/things0/things0.xfl -PublishOnly -VerifySwf flashswf/arts/things0.swf
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-cfn396-combo-tests.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-skill-container-transition-tests.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-buff-manager-tests.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-buff-hotpath-tests.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-huofeng-contract-tests.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-huofeng-native-tests.ps1
node tools/audit-as2-class-embedding.js --json
node tools/check-as2-inheritance-order.js --modules
```

原生 runner 必须遵守现有 scratch 备份、inflight marker、互斥租约和新鲜 trace 约定；云端没有执行这些命令。只读热点与既有 Buff suites 是本次共享管理器/ HUD 改动的相关回归，不要求无关全仓 UI 测试。

| 原生重点 | 通过条件 |
|---|---|
| 三种入口与资格 | DFA/同帧/末帧各一次；固有指令快捷排除与开关无关；地震/主动升龙拳合法快捷计拳层；回旋踢受身/AI 不计不续 |
| 七终结技首帧 | 0/1/20 层，在真实 attach/load 第一次采样即得到正确实例和倍率；一瞬首段、径庭/黑闪、觉醒缓存必留日志 |
| 后摇与接管 | 龙斩/六连接被动、主动末帧接下一技能、跨流派；旧加成先清，下一合法招立即首层，迟到旧回调不删新实例 |
| 失败 | 未学、MP/CD、门控、缺容器；无新增层/续期/引爆，原合法资源与历史保留，输入可继续 |
| 四拳全段 | 1/1.01/1.20 完整公式；黑闪两分支、觉醒 28 缓存/震血、龟派持续和提前松键、一瞬派生；非威力字段不变 |
| 小跳/闪现 | 不改普通层数/历史/截止点；已结束爆发不串入；正常时间仍流逝 |
| 单位与时间 | 受击、取消、死亡、卸载、过图、BuffManager reset、暂停/恢复；长浮空不得靠 600/700 帧超时收尾 |
| 火凤与装备 | 保持虚拟刀入场快照；已存在层数正常投影，profile 失效/换装无串值；贯穿 index 0 与后续段实录 |
| HUD/资产 | 四图标、层数、600 帧常态计时、爆发无假倒计时；实际三包+things0 与候选源一致 |

## 未裁决项、独立疑点与回滚

- 不卸之力（龙吼）、背摔、抱腿摔没有足够普通拳技授权，暂不加入快捷计层白名单。其余已确定部分不因此停工。
- LSY 震血/地震的重量补项疑似写到 `子弹属性`，实际发射局部对象为 `子弹`。本单保持现役公式，另行审查；未借此次改伤害重标平衡。
- 原生 MovieClip 生命周期、技能长等待与实际输入仍是关单门；不能把源码投影的大样本数当作这些门已通过。
- 集成时重点冲突文件为两个 Combo 类、BuffManager、QuickSkillInputService、StateTransition/RoutingLifecycle/ContainerAttachAction/RoutingIntent、三条路由、单位技能函数、输入指令/skills.xml、模块登记和三个 XFL。生成文件冲突以真源重新生成，不手工拼 roots/excludes。
- 候选尚未部署时，丢弃独立集成分支即可。若已本地集成，用项目正常提交回滚本候选源码与配表，再按同一流程恢复/重编三包 asLoader 和 things0 的已知良好集合；不要只撤一个 XFL 或单个 SWF。没有玩家存档迁移，不能通过覆盖存档解决回归。

关单条件：上述原生关键矩阵通过、真实发布回执和源/产物一致性证据回填、维护者确认。**本云端交付不提前关闭 #396。**
