# #552：CI 内容创作边界治理

工单：**CFN-CI-AUTHORING-BOUNDARIES-PRO-V1**。冻结基线为 `2065e89fcb9cc604909cf5cbd7c1443b0edd8b40`，tree `ca729865c9f7dca905b95cae95a2f61c7da23d4f`。日期：2026-12-23（Asia/Shanghai）。候选分支为 `codex/issue-552-ci-authoring-boundaries`，交付为 [Draft PR #553](https://github.com/FlashNightModReborn/CrazyFlashNight/pull/553)，[Issue #552](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/552) 保持 Open。

这是本轮冻结审计和反例材料，不是要求以后逐项维护的准入台账。候选最终 HEAD/tree、远端运行链接和主线漂移记录以 #552 交付回执为准，避免让文档提交递归改变自己的标识。

## 裁决

修复的是“活内容被当作历史常数”的依赖方向。工程关系继续阻断，历史反例继续精确复跑，明确授权的产品政策继续生效。合法作者编辑只同步其真源和必要派生物，不再为了通过这些检查而修改旧坐标、件数或文案断言。

| 类别 | 本轮判据 | 代表处置 |
|---|---|---|
| 公共工程不变量 | 不随内容版本改变的关系、隔离、完整性和事务语义 | 缺引用、错误投影、共享污染、错误金额/事务、资源缺失、重复结算仍失败 |
| 历史回归样本 | 独立冻结输入与期望；或仅在输入指纹匹配时启用历史结果 | 导航旧几何、提示格式样本、前景旧 SVG→PNG；不要求作者维持活数据旧值 |
| 作者可调内容 | 当前独立真源与真实消费者对应 | 数值、显示名、房间/门/商店/图标增删、合法美术参数变化 |
| 明确授权产品基准 | 有具体用户裁决，不能从当前测试倒推授权 | #481 强度/吸收零偏差、#288 奖励和秘钥约束保留 |
| 技术债提示 | 区分可容忍既有问题与新缺陷 | 旧重复冲突可清理；不能借旧名字/例外额度制造新冲突；蓝图缺图保持原提醒合同 |

没有增加工作流、强制 PR、人工审批、产品白名单流程或通用治理框架。只在[现有测试指南](../../agentsDoc/testing-guide.md#ci-authoring)补一段短规则。主线直推方式、工作流权限和原触发类型均保留。

## 全部 17 个现役工作流

冻结基线确有 17 个工作流：12 个监听 main push，15 个监听 PR。这里只按实际入口和下游断言分类，不把历史失败次数当作越界次数。表内“保留”表示本轮审计未发现需要放宽的内容锁，**不等于本轮已运行该工作流的全部原生/发布步骤**。

| 工作流 | 实际触发与下游 | 处置及依据 |
|---|---|---|
| `art-review-summary.yml` | 带标记 Issue closed / 手动；固定外仓 commit 的 `review/tools/round_summary.py` | 保留。核对 issue/轮次/资产版本、去重回执；没有美术数量/内容合格门。本轮只读脚本，未执行 `--post`。 |
| `as2-artifact-ownership.yml` | main push / PR；SWF 元数据测试→嵌入类归属→模块继承顺序→三 asLoader 函数体尺寸 | 保留。归属从打包生产闭包和模块定义推导；60,000 字节门是 AVM1 UI16 编码安全余量，不是玩法规模。 |
| `capture-recovery-tests.yml` | PR / 手动；固定 674ea5d 基线反证→RecoveryLifecycle.Host→focused Windows Host→canonical 全量 Launcher runner | 调整下游活商店/图标及视觉内容检查；保留冻结基线的 36→37 反证、捕获恢复、存档/交易与全量 runner。1920×1080/1372×743 是隔离实验画布，不约束游戏内容。 |
| `energy-shield.yml` | main push / PR / 每日 / 手动；behavior 与 baseline 两个独立 job | 保留 #481 独立精算；将外围配置政策单独诊断，补成对反例。未授权放宽 UnlockSP 等配置政策。 |
| `healing-contract.yml` | main push / PR；真实 XFL/ZIP FLA 资产检查与 base diff 扫描 | 调整词法误报及历史调用总数；增加扫描器正反例与真实治疗类源码套件。保持未知正增量阻断、必要接缝和显示清理。 |
| `launcher-window-topology.yml` | main push / PR；base 比较的拓扑 validator 与独立测试 | 保留。限制窗口/焦点权威及未登记站点，已有夹具允许合法普通窗口和工作台扩展；没有关卡/武器内容快照。 |
| `map-foreground-contract.yml` | PR / 手动；作者测试→正式生成 check→两次 plan→bridge→cache/层序→inventory→C# Portable | 调整固定四房、12 个保护项总数和活 SVG 旧金值；保留必需绑定、固定遮挡归属、WorldY、92 式及默认关闭缓存。 |
| `navigation-contract.yml` | PR / 手动；budget、ground、chain、frame pause、native input、receipt controls | 调整门数量/坐标快照；独立历史几何保留，当前 DOMDocument→XFL→环境→真实移动检查，加专域 authoring controls。仅增加新读取的 DOMDocument 路径触发与 sparse 输入。 |
| `path-budget.yml` | main push / PR；从可信 base Git 对象启动 `github_gate.py`→`git_gate.py`→路径预算 | 保留。Windows UTF-16 路径/段上限、Unicode/大小写冲突、旧例外只减不增；不执行候选自报策略。 |
| `runtime-bundle-integrity.yml` | main push / PR / 手动；Audit 状态分类、隔离发布状态/竞争/生成路径测试 | 保留。合法 source-ahead 与真实部署改动分开；新/改检查同步已有 policy 输入登记，没有改部署、签发、受保护控制或发布许可。 |
| `runtime-cloud-builder.yml` | 仅手动；固定 source commit/tag/actor→输入物化→固定工具链→候选构建→闭包验证→attest | 保留。它检查可重复生产与发布资格，不决定关卡/数值。未手动触发构建、签发或发布。 |
| `sam4-source-contract.yml` | main push / PR；`tools/issue462/run-cloud-checks.py --candidate-only` 下游专域链 | 只读审计，委托 #541/#550。全部禁写路径零修改，不靠删除/跳过其失败取得绿灯，不代签并行会话结果。 |
| `skill-catalog.yml` | main push / PR / 手动；unittest→当前目录生成→check | 保留。当前脚本事件关系与输入指纹命中的历史样本分开；源/SWF 发布漂移、缺 linkage、未知依赖仍区分报告，是可复用的现役模式。 |
| `stage-information.yml` | main push / PR；奖励 cap 检查 | 保留政策，改诊断并增加独立小源树测试。真实超额与秘钥指定场景产品基准分开报告，不修改价格或奖励。 |
| `tooltip-data.yml` | main push / PR；构建 check→目录→真实 checkout 升级→引擎→TooltipService.Host | 调整活数值/名称/31 件发光装备/旧重复/标签/文案锁；独立原始 XML 和手写样本检验投影、优先级、失败定位和共享不可变性。 |
| `weapon-blueprints.yml` | main push / PR；`bake-armory-blueprints --check-weapons --advisory` | 保留。配方产物→图标→SVG/manifest 实际闭包；缺画稿按既有合同提醒，非法结构仍失败。没有固定武器总数。 |
| `weapon-summary-compatibility.yml` | main push / PR；producer-web→evidence→crafting→KShop recovery→native preparation→BalanceSummary.Portable | 保留全链错误退出；将生产者真实首个不一致行带到摘要，包含物品、形态、来源、类别、预期/实际与证据定位。 |

美术回执外仓已读固定源：[cf7-evidence f038a55f / round_summary.py](https://github.com/FlashNightModReborn/cf7-evidence/blob/f038a55fb04ce5a4fb9ee4da3baa8d4d4d36dd59/review/tools/round_summary.py)。该脚本的网络发布动作没有作为本单验证执行。

## 优先三域：改前、改后与独立破坏

### 装备提示

原测试在当前内容上全绿，合法变异才能暴露问题。旧 57 项和候选 59 项真实测试回调均在冻结反例入口执行，不把回调重放说成 UI/native 验收。

- **8 个合法编辑**：灰蛊 delayFrames 54→55、次级穿刺显示名及联弹继承、新增发光装备、清理相同重复、清理旧冲突 shadow、增加标签、改独头弹说明、criticalhit 20→21。每个都要求旧门确实失败、候选通过。
- **8 个工程破坏**：新同名冲突、新 source 借旧名字制造冲突、漏报重复诊断、丢 delayFrames、丢联弹继承、显式覆盖失效、照明消费者空输出、修改共享冻结 catalog。候选分别拒绝。
- 精确格式/顺序/百分比测试移到最小手写输入；活内容由单独 SAX 读源校验。旧冲突仅容忍原 source 对，清理不需要改测试，也不能把相同数量的新冲突藏进去。

复跑：[repro-tooltip.cjs](repro-tooltip.cjs)。目录 6/6、引擎 53/53、真实 C# TooltipService.Host 35/35；checkout-upgrade 真实临时 author commit / tester pull 后配方 2→3，坏配方定位后仅回退该投影。构建 `--check` 未要求更新生成包。

### 地图前景

第五房在临时真实 XML 中声明 `overpass`，正式生成器本来就接受；旧层序测试只因完整数组不是历史四项而失败。候选按 `[stage, room]` 验当前 XML 的完整投影，历史四个必保绑定是子集，新增房间不改测试。

活 SVG 首个颜色合法修改后，旧 PNG 摘要/字节数金值失败。候选只对原 SVG 指纹应用旧金值，任何当前编辑源都独立栅格化并对照输出像素区。未同步图集、篡改可见像素、漏房、重复身份、错误 profile/URL、删必保绑定、未知/重复 Foreground 标签均失败。

作者入口 44/44；cache+层序 32/32；bridge 18/18；inventory 31/31；真实 Portable Host 48/48，新增第五房后同一 Host 仍通过。两次正式 plan 字节一致。默认关闭缓存的六个 CF6 和四个 authored 沙袋是现役试点资格范围，本单没有把扩张缓存接管范围当成普通装饰配置放宽。

复跑：[repro-foreground.cjs](repro-foreground.cjs) 与其[旧测试加载器](foreground-baseline-loader.cjs)。旧 `node:test` 两模块 50/50 基线，独立变异重演旧门失败。重放脚本接受 `[repo-root] [baseline-ref]`；设置 `FOREGROUND_DOTNET` 才追加五房 Portable Host，复用先前默认 Debug 构建的 `--no-build` 产物，结果写入 `tmp/issue552/foreground-repro/`。Portable 验证真实 C# 解析、模板选择和 quad 生成，不证明原生像素、AVM1 层序或 GPU 帧时。

### 寻路

活输入的 23 门、6 个界外门、医务室门坐标旧值不再是永久断言。七张历史几何作为独立输入保存，原 71 个语义场景全部保留。当前从真实 DOMDocument 的 Include 取源，检出注册残留但地图文件缺失；当前跨图必要门、重复名称、环境边界和碰撞输入独立校验。

当前观测到 11 张导出地图、26 个门，其中 9 张启用佣兵场景的 69 个合法分层点分别走人形/敌人两类真实方法体，增加 138 个移动样本，总计 209。**这些是观测结果，不是新增数量门槛。** MercenaryRefresh 显式关闭允许清理门及引用；外部库静态门引用单列 `externalDoorReferences`，没有静默假装已验证。

- 冻结实际医务室门 x=463.5→464.5、增加第 24 门：旧门拒绝，候选完整 chain 接受并证明确实消费变更后坐标/身份。
- 日常 5 正例：合法移门、增门、改名并同步引用、关闭刷新并清理门/引用，以及中央障碍外的合法边缘回廊。
- 日常 5 负例：删必要门、坏引用、同名重复、注册保留但整张 XFL 缺失、贯穿边界的墙隔断唯一出口。最后一种必须失败于真实不可达，不能把 timeout 当成功。

复审还否决了候选中“九个固定分层点都在墙内就没有可走区”的推断。100×100 边界、中央 10..90 方墙、门位于 [95,50] 是具体反例：原采样误报；改用当前几何边界区间补取八个回廊点后，两种真实移动模板共 16 条路径到达，逐段碰撞/边界检查通过。补取样本仍最多九点；无法找到采样点时报告 coverage unavailable，不能声称证明地面为空。

完整 `run-navigation-checks` 7/7 子门通过。有限点采样不是任意坐标穷尽证明，point hitTest 方法体模型不冒称 AVM1、真实帧时或 GC。

## 治疗、摘要与已有政策

### 治疗扫描

仅对能证明是函数局部/参数的裸 `hp` 和常量非正增量免报；`this.hp`、`_parent.hp`、`unit["hp"]` 不借局部名豁免。局部提升、getter/setter、嵌套作用域和 `with` 分别有反例，局部 `hp` 初始化也不产生显示清理义务。无大括号 `with` 只作为保守扫描输入处理，不声称已由 CS6 实机确认语法。无法证明非正的增量表达式（如 `+= amount`）继续阻断，但报告为 unresolved increment，避免把潜在风险说成已经确认的回血。

取消 37 次桥接/4 次清理总数门。已有必需 member 保持接缝；多桥接成员仅在 `集体加血` 函数内、当前 HP guard 仍保留同目标治疗效果语义时要求同函数桥接，另检查显式全场帧回血，不把任意低血条件当治疗意图。未调用的嵌套函数不能代签外层接缝。重复负控仅限同块相邻且完全相同、两个均为直接无条件语句的桥接；不限制不同条件、不同 amount 或中间有实际操作的作者事件。显示清理须为同执行块、同目标、恢复之后的直接语句；此前同函数的 `return` 或跳过清理的循环跳转会拒绝，普通日志、嵌套函数自己的 `return` 和清理之前已结束的内层循环 `break` 允许。

扫描器 21/21；真实资产当前输出 37 桥接、10 projects、4 恢复对通过。这些是观测结果，不是新数量门槛。对当前扫描器发现的调用逐项变异：37 个桥接删除及相邻复制共 74 例、4 个显示清理删除及换目标共 8 例均被拒绝；这不独立证明扫描器发现了所有真实调用。新增真实独立治疗帧在冻结旧门失败、候选通过，群疗函数内外的低血撤退/普通音效、替换治疗特效 ID、局部算术和伤害正例也通过。

这是有界词法与有限治疗标记检查，不是任意 AS2 调用图的恰好一次证明；同时改变治疗意图/结构、动态别名及跨帧行为仍由业务契约和原生验证承担。生产 HealApplierTest 45/45、HealNumberContractTest 28/28 通过现有源码执行器运行，原断言和生产方法体未改；Node MovieClip/计时适配不证明 CS6/AVM1 原生生命周期。

### 武器摘要

`parity.differences` 从现有 producer 的不一致行按原序选取，保留 source occurrence，避免同名物品定位含糊。失败摘要含 itemName、profileKey、sourceFile、类别、AS2 独立预期、tool/balance-check 实际值、账本和 `#/parity/differences/0` 证据定位。

合法账本注释变化通过；对现有行注入独立错误的全零 sourceDigest，真实 CLI 仍错误退出且证据确实指向首个坏行。没有从候选结果反算期望，没有改价格/公式。两项 focused 文件 25/25；完整兼容链 6/6 子步骤，Portable Host 1012/1012。

### #481 与 #288

- [#481 明确裁决](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/481#issuecomment-7849730621)：`baseline.cjs` 原独立 10×level 精算和零偏差政策完全未改。UnlockSP 30→31 的读取器出口反例，精算仍 20/20，外围配置独立报 `CONFIG_POLICY_REVIEW` 且仍阻断；真实强度源码 10→11 倍在玩家/NPC 全等级 20/20 检出偏离。
- [#288 明确裁决](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/288#issuecomment-7054452914)：奖励 QuantityMax≤maxvalue、精确例外及秘钥两场景规则全保留。持有上限 1→2 不称为奖励超额，报告 `ARK_KEY_PRODUCT_BASELINE`；新增情报合法奖励通过，真正 10>9 报 `REWARD_EXCESS` 并定位关卡/物品。

盾行为及反例 27/27，独立精算 20/20；奖励实际源检查通过，独立小源树 4/4。外围技能配置的产品归属仍待维护者裁决，当前没有扩大授权。

## 其他 Host 内容约束

完整 Capture 工作流会触发全量 Host 测试，因此这些检查属于现役 CI，不因它们藏在最终 runner 中而遗漏。

- **采购商店**：37 固定数量和精确成员集合移除。当前材料/配方/店表独立发现采购源，每个必须有显式访问政策；真实 Load/Project 校验引用、当前 mode 和完整输入 hash 闭包。旧故事/交易/换档测试保持。合法 37→38、37→36 旧门失败/候选通过；缺 policy、缺源、未知 policy 引用失败。#227 的一次“黑仔退出采购集”不是永远禁止它重新加入的授权。
- **Buff 图标**：47 固定数量改为 manifest 身份/自述 count/资源闭包。47→48、47→46 的旧门失败可在纯清单层重放；缺 f1/资源、越界路径、重复 key 保持拒绝。旧“中心像素不透明”又与[现役镂空视觉规范](../Buff图标视觉规范与Chatbox生成指南-2026-12-09.md)冲突，改为真实缓存输出整体非空。手绘中空 PNG 明确重放旧门失败/候选通过，全透明或损坏图片仍失败。Windows 24、45、64 像素真实解码入口保留；Linux 清单验证不代签 Windows 像素执行。
- **夜视**：八种预设及指定强度/角色移到独立历史 XML；当前每个 `PresetSet` 用原始 XML 校验真实 `NightVisionProfile` 的字段和 16 槽 ABI，并经过真实 LUT 读取。增加第九种、修改样式/强度在旧门失败、候选通过；重复身份、非法数值和错误字段投影继续失败。16 槽是 native 接口，八种不是引擎容量。
- **枪火及音频**：当前 50 样式、后三批指定名称/寿命、三变体和 20/37/8/31 音频数量均改为当前源声明、recipe、真实 Host 消费结果和资源闭包关系。生产者本就支持 1–8 变体，独立 1/4/8 样本通过，9 变体仍失败；非法帧、静态弹壳多帧、缺/坏图集、缺/坏声音仍失败。固定三帧寿命和透明一像素测试用手写输入，继续检验寿命、暂停及灯光隔离，不约束活美术。原 engine 队列预算、代际、恰好一次和落地结算测试保留。

视觉增补使用真实 C# reader、LUT 和 Skia 解码器做本地隔离重放，39 项通过；两项真实 reader 错误投影注入均检出。[repro-visual.cjs](repro-visual.cjs) 另从冻结 Git 提取旧断言，最终搬移后实跑 13.147 秒：15 条候选/负控/原样检查通过，5 条前后记录涵盖新增第九模式、强度、样式和 3/4 变体。它不代替 Windows 全量 Host、GPU 或原生画面验收。`VisualAuthoringBoundaryTests` 自带手写正反例，从干净克隆可通过原测试入口复跑，无新工作流。

复跑：[repro-host-counters.cjs](repro-host-counters.cjs)，使用真实生产 C# NpcShop reader；[C# 重放入口](repro-host-counters.cs)仅用于本轮隔离反例。

## 复跑入口与环境

从仓库根执行。Node 对齐各 workflow：Tooltip/武器摘要为 22，导航/前景为 24；Python 3.12，.NET SDK 按 `global.json` 的 10.0.300。先按对应 workflow 安装依赖，不要求把所有命令作为每次内容提交必跑清单。

```bash
npm ci --prefix launcher/scripts --ignore-scripts
node launcher/tooltip-engine/build.cjs --check
node --test tools/test-tooltip-catalog.cjs
node tools/test-tooltip-checkout-upgrade.cjs
npm test --prefix launcher/tooltip-engine
dotnet run --project launcher/tests/TooltipService.Host/TooltipService.Host.csproj -c Release --no-build
node docs/issue-552/repro-tooltip.cjs --repo-root .

# sharp@0.35.6 放在本机可解析的依赖位置；不修改锁文件。
node --test tools/map-foreground/test.cjs
node tools/map-foreground/build.cjs --check
mkdir -p tmp/issue552/foreground-repro
node tools/map-foreground/build.cjs --plan > tmp/issue552/foreground-repro/plan-first.json
node tools/map-foreground/build.cjs --plan > tmp/issue552/foreground-repro/plan-second.json
diff -u tmp/issue552/foreground-repro/plan-first.json tmp/issue552/foreground-repro/plan-second.json
node tools/test-map-foreground-bridge.js
node tools/map-foreground/cache/check.cjs --check
node --test tools/map-foreground/cache/test.cjs tools/map-foreground/test-retained-order.cjs
python3 -B -m unittest discover -s tools/map-foreground/inventory -p 'test_*.py' -v
dotnet run --project launcher/tests/MapForeground.Portable/MapForeground.Portable.csproj -- .
# 上行完成默认 Debug 构建；也可把 FOREGROUND_DOTNET 设为 SDK 10.0.300 的 dotnet 绝对路径。
FOREGROUND_DOTNET=dotnet node docs/issue-552/repro-foreground.cjs . 2065e89fcb9cc604909cf5cbd7c1443b0edd8b40
node --require ./docs/issue-552/foreground-baseline-loader.cjs --test tools/map-foreground/test.cjs tools/map-foreground/test-retained-order.cjs

node tools/run-navigation-checks.js --baseline 2065e89fcb9cc604909cf5cbd7c1443b0edd8b40 --output tmp/issue552-navigation
node tools/navigation-contract/test-authoring.js --baseline 2065e89fcb9cc604909cf5cbd7c1443b0edd8b40 --output tmp/issue552-navigation-before-after
python3 -B -m unittest discover -s tools/heal-numbers -p 'test_*.py' -v
python3 -B tools/heal-numbers/verify_assets.py --base 2065e89fcb9cc604909cf5cbd7c1443b0edd8b40
python3 -B tools/heal-numbers/test_verify_assets.py --baseline-ref 2065e89fcb9cc604909cf5cbd7c1443b0edd8b40
node tools/heal-numbers/run-source-tests.cjs

npm ci --prefix tools/cf7-balance-tool --ignore-scripts
npm test --prefix tools/cf7-balance-tool -- --run packages/xml-io/tests/weapon-summary-consumers.test.ts packages/xml-io/tests/weapon-summary-parity.test.ts
node tools/run-balance-summary-compatibility.js --output tmp/issue552-summary
node --test tools/energy-shield/behavior.test.cjs tools/energy-shield/authoring-boundaries.test.cjs
node tools/energy-shield/baseline.cjs tmp/issue552-shield.json
python3 tools/check-stage-information.py
python3 tools/test-stage-information.py
node docs/issue-552/repro-host-counters.cjs --repo-root .
node docs/issue-552/repro-visual.cjs --dotnet dotnet
node tools/validate-doc-governance.js
git diff --check
```

Windows 专域复跑（完整 CI 仍使用现役全量入口）：

```powershell
pwsh -File launcher/tests/run_tests.ps1 -Filter 'NightVisionTests|VisualAuthoringBoundaryTests|CombatFxTests|CombatFxExtendedTests|PlayerHudBuffIconTests|NpcShopAccessPolicyTests|NpcShopSourceCoverageTests'
```

完整 Windows Host 必须使用现役 `launcher/tests/run_tests.ps1` / Capture 工作流，不以临时 Portable 项目替代。所有变异只在内存或临时目录，无实验内容、SWF 或真实存档写回。

远端中间提交的完整 Windows Host 首轮观测为 10,237 通过、1 失败、47 既有跳过。读取上传的 TRX 后确认唯一失败来自本单新增商店缺文件夹具：预期路径混合 `/` 与 `\`，Windows 异常返回规范化路径。已把夹具 `Path.Combine` 拆成独立路径段，保留缺文件类型与精确文件身份断言。这是本次新增的跨平台测试问题，不能归入基线或环境失败；最终提交的 Windows 复跑以 #552 回执为准。

验证耗时只作本次环境观测：导航最终总入口 53.824 秒；武器摘要 focused 25 项 52.59 秒；盾行为及反例 27 项 2.091 秒；治疗扫描器 21 项 2.236 秒；未改路径预算 74 项 8.032 秒。技能目录完整入口也复跑通过：45 个测试、build、check 均成功（7.632 / 7.03 / 8.47 秒）。部分资产最初因本地 sparse checkout 未物化而缺失，补齐冻结 Git 原字节后通过，未归因为生产缺陷。文档治理通过；原有 271 个链接债务/34 文件和 README 行数提醒维持非阻断分类，没有为本单抬阈值。

## 剩余边界与回滚

1. #481 外围配置政策仍阻断待决；#288 秘钥限制有明确授权继续保留。
2. SAM #541/#550 独立处理，禁写文件全部保持冻结字节。本单不消费对方工作树或覆盖其候选。
3. 原生 AVM1/CS6、真实游戏、Windows GPU 视觉/帧时以及 Runtime 构建/发布均不由本轮离线检查代签。未执行项和环境失败单列在交付回执。
4. 手动 `tools/import-buff-icons.py` 针对指定输入 pack 的 47 项限定不属于现役 CI 链，本次不擅自改导入格式政策。
5. 商店其他故事/驻点用例包含具体角色及剧情阈值。本轮只解除采购集合历史锁，不把这些授权相关数值自动认定为永久政策，也不擅自放宽店级访问；调整该玩法时应区分独立历史样本与当前规则投影。
6. 回滚按本 PR 的领域提交逆序撤销测试/专用夹具/诊断和工作流接线即可；无生产二进制或内容数据需要回滚。保留同域其他人的提交，不覆盖 main 或 #550 分支。
