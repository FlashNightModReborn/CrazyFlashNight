# CFN-438-PRO-R0R6：开发机原生实装交接

冻结 main：`45dab34440d34a7e6b3aebd7f4ba86cc2d1d35d1`。任务授权与边界见 [工单](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/438#issuecomment-7610757167)。候选提交身份以本次 #438 回填及候选分支 HEAD 为准；本文件不把工作区状态冒充提交身份。

## 接手结论与证据状态

本轮交付的是**生产源候选、可执行云端检查、原生 fixture 及精确发布计划**。云端没有 CS6/FP20/真实 Host 会话，`compiled`、`candidate_built`（SWF）、`candidate_executed`、`e2e_verified`、`promoted`、`standard_entry_verified` 均未签收。静态源和只读 SWF tag 分析不能代签原报告现场复演。

实际资产变更清单是 [asset-mutations.json](../../../tools/legacy-mouse-retirement/inventories/asset-mutations.json)：70 个文件（45 个 XFL XML、25 个 ZIP-FLA）、40 个作者工程；6 个纯废弃 Button 实例物理删除，103 个混合 Button 只退役旧鼠标职责而保留独立 self-hit，另有 28 项嵌入帧/实例脚本退役。逐项 owner、层、帧跨度、实例、引用、linkage、前后摘要均在该清单中。最终统计以清单和候选 diff 为准。

**生产编译闭包是 40 个独立资产 SWF 加 asLoader 协调三包，共 43 个产物。** 原生 fixture SWF 是单独测试产物，不加入运行库。完整逐项命令见 [swf-closure.csv](swf-closure.csv)，带消费者/源文件摘要和冻结旧 SWF Git blob 的机器合同见 [swf-closure.json](swf-closure.json)。

## 1. 源、装载和发布边界

| 组 | 真实作者/产物 | 本轮处理 |
|---|---|---|
| 角色基础库 | `things0/1/2/5` XFL，`things6/7.fla` | 编译对应 `flashswf/arts/thingsN.swf`，主工程仍通过原 RSL 导入 |
| 新单位/服饰库 | 33 个 `flashswf/arts/new/` 作者 | 各自编译闭包列出的 SWF；`things-new.fla` 的导入 URL、导出契约未变 |
| 关卡门 | `flashswf/levels/wuxianguotu_1.fla` | 编译 `flashswf/levels/wuxianguotu_1.swf`；冻结 Git 树没有同名 XFL 作者，主工程直接 RSL 导入它 |
| 逻辑注入 | `scripts/` 内已修改的 AS2 帧/类真源 | 仅通过现役协调入口同步 `asLoader.swf`、`asLoaderLogic.swf`、`asLoaderShared.swf` |
| 主工程 / 聚合库 | `CRAZYFLASHER7MercenaryEmpire`、`arts/things`、`things-new.fla` | 没有本单源改动，不默认重编；原生产 SWF 在候选包中保持原身份，重启游戏使生产者 RSL 重新加载 |
| 原生反证 fixture | `native-fixture/movie/NativeButtonOracle.xfl` | 只发布本地测试 SWF，按下节执行 |

`PublishSettings.flashFileName` 是本表输出依据。对本次 15 个 XFL 作者，简单文件名相对于 XFL 工程目录的父级输出；对 25 个 FLA 作者，相对于 FLA 所在目录。生成器遇到复杂/绝对输出、同输出双作者或未找到真实消费者会拒绝生成闭包。不要根据工程文件夹名猜 `VerifySwf`，也不要把 `.xfl` 所在文件夹内同名文件误当刷新成功。

没有让消费者一起重编的理由是**导入 URL、linkage、帧/动画及可见/碰撞合同均未改**，而生产者内部 Button/遗留分支被退役。每个消费者仍须随完整候选在真实 Host 重新加载并验收；“无需重编”不等于“无需测试”。

### 同名旧作者的排除

[swf-closure-reachability.json](swf-closure-reachability.json) 从主入口递归记录 105 条 art RSL 声明、94 个可达作者工程；结合 units 与生成源索引确认以下 5 个旧作者为 E，不进入候选发布。全目录出现名字或 `asset_source_map.xml` 列出重复来源都不单独证明生产挂载。

| E 作者 | 排除依据 / 现役作者 |
|---|---|
| `arts/new/剑道社长.fla` | 未进入主 RSL 图、units 无对应 spritename，art SWF 未跟踪；肖像/剧情同名不能替代战斗作者证据 |
| `arts/new/方舟妖姬新.fla` | 未挂载且 art SWF 未跟踪；现役同 linkage 在已导入的 `蓝环章鱼烧.fla::A.个人编辑单位/敌人-方舟妖姬` |
| `arts/new/诺亚试验体-A兵团.fla` | 未挂载，units 无 `敌人-A兵团改造人`；已有 SWF 文件本身不等于入口可达 |
| `arts/公共素材位3.fla` | `things-new` 导入的是 `arts/new/公共素材位3.swf`；兽化变种/巨臂僵尸现役作者是已导入的 `3XD做的npc` |
| `arts/renew/things.fla` | 主入口导入 `arts/things.swf`，权威作者为 `arts/things` XFL |

### 既有解析盲区：收割者无人机（E）

全量扫描不等于每份 XML 都合法。`flashswf/arts/new/收割者无人机` 的 `DOMDocument.xml`（第 86 行）和一个乱码命名的 `LIBRARY/sprite 96 (...).xml`（第 1 行）含非法属性字符；两处解析失败保留在项目清单，未静默修复或计作通过。

该旧导出作者不在主 RSL 图。其 profile 输出 `收割者无人机最终版.swf`，源索引另推导 `收割者无人机.swf`；**冻结树中二者都没有 SWF 文件**，data/scripts 也无其显式加载引用。现役 Ark Reaper（units ID359，key `诺亚.ArkReaper.友军`，spritename `敌人-方舟收割者`）在已加载的 `素材库-诺亚新敌人/LIBRARY/方舟收割者/敌人-方舟收割者.xml` 有合法导出。故该损坏作者单列 E，不进入本单发布；它不是“已全面解析且无 Button”的成功样本。具体错误与有效作者身份见 reachability JSON 的 `source_parse_exceptions`。

### 缺源 D 项：军阀火焰兵

对主入口所有 art RSL 依赖以及 248 个唯一 units spritename 的来源交叉核对后，仅 `flashswf/arts/new/军阀火焰兵.swf` 缺编辑真源。247 个 spritename 在源索引中有映射；漏索引的 `敌人-唐头肌肉男` 已在可达 `闪三兄贵.fla` 找到，不是缺源。

[只读 compiled-only 审计](swf-closure-source-less.json) 使用冻结 Git 字节：196849 bytes，SHA-256 `4cd87f5c211bcee7e03787621a43b0990dae2ea206d1d0f152336c85b1fbfc4d`。`敌人-军阀火焰兵` 导出 char 181 的时间轴直接放置 char 89（DefineButton2）；动作区含旧全鼠标、攻击目标、光标及被击名称。另有 `毒气爆炸`、`毒气手雷` 导出。`things-new.fla::LIBRARY/敌人-军阀火焰兵.xml` 显式 RSL 导入，聚合元件素材层 frame 4 放置它。

全量 XFL/FLA 作者未找到三个导出的编辑真源；没有 units 实例配置或 stage 精确 linkage 引用命中。由此只能确认**生产导入库内仍有旧 Button 的风险**，不能称已复现某关卡里该敌人挡拾取。该 SWF 保持原字节；恢复编辑真源、核对来源后再定向施工。不得猜用相似模板代替、反编译后手改 SWF 或把它算作已退役。若本地能实例化它，记录原生行为与业务资格，仍不得越过缺源边界。

## 2. 编译前复核与隔离

1. 取得 #438 回填的交付分支/提交和精确 binary patch。交付分支可仅保存工具、报告和压缩的资产补丁，不能假定 checkout 后 70 个生产资产已经改变。按回填给出的 patch 路径及 SHA-256，在冻结基线的隔离工作树先做 `git apply --check --binary <patch>`，再应用该同一补丁；如果交付树已含改动则不重复应用。核对冻结基线祖先、交付 HEAD、补丁身份、实际 diff 与 manifest 每个候选 SHA-256。保留开发机已有差异，处理好 CS6 未保存文档。先读 [CS6 工具说明](../../../scripts/FlashCS6自动化编译.md) 和 [测试指南](../../../agentsDoc/testing-guide.md#as2)。
2. 复跑云端结构门，确认当前源仍等于审查 manifest。以下命令不编译、不改正式 SWF：

```powershell
python tools/legacy-mouse-retirement/native-fixture/build_fixture.py --check
python docs/reports/CFN-438/swf-closure-reachability.py --check
python docs/reports/CFN-438/swf-closure-source-less.py --check
python docs/reports/CFN-438/swf-closure.py --check
powershell -NoProfile -ExecutionPolicy Bypass -File docs/reports/CFN-438/build-native-candidate.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/publish-asloader-modules.ps1 -PlanOnly
```

3. 为 43 个旧产物记录 SHA-256、mtime、大小和可校验备份；记录未重编的主/聚合 SWF 身份。asLoader 协调发布使用其自有整组备份/状态/恢复流程。本文资产辅助脚本只备份 40 个资产目标，不替代三包发布器的保护门。
4. 原生游戏验收使用现役 harness 允许的 `cf7_agent_*` 隔离/克隆测试槽，按 [agent harness 指南](../../../tools/cf7-agent/README.md#agent-harness-mcp) 保留 owner、槽位、候选资源根和 Host 会话身份。真实玩家存档不用于本轮复演或资产写入测试。

## 3. 精确 CS6 编译与产物验收

每个资产的独立命令都在 CSV；例如：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/compile_test.ps1 -Target 'flashswf/arts/things0/things0.xfl' -PublishOnly -VerifySwf 'flashswf/arts/things0.swf' -TimeoutSeconds 240
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/compile_test.ps1 -Target 'flashswf/arts/new/异形蛋.fla' -PublishOnly -VerifySwf 'flashswf/arts/new/异形蛋.swf' -TimeoutSeconds 240
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/compile_test.ps1 -Target 'flashswf/levels/wuxianguotu_1.fla' -PublishOnly -VerifySwf 'flashswf/levels/wuxianguotu_1.swf' -TimeoutSeconds 240
```

[build-native-candidate.ps1](build-native-candidate.ps1) 默认只打印计划，验证所有选中源文件和 publish profile 的 SHA-256。使用 `-Build` 会在当前隔离候选工作树中串行调用既有 `compile_test.ps1`，为旧资产 SWF 创建可校验备份、收集每目标日志和 receipt；不会绕过编译互斥或恢复协议。`-Project` 可选单个精确 `source_project`，用于失败后的定向重试；部分目标通过不能签收整闭包。大型聚合 XFL 若需延长单目标编译窗口，可在确认上一轮写入已收束后传入 `-TimeoutSeconds 900`。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File docs/reports/CFN-438/build-native-candidate.ps1 -Build
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/publish-asloader-modules.ps1
```

任何目标失败、编译不确定、产物未刷新、锁/marker 异常，立即保留证据并按工具链恢复；不自动删除锁、不依赖活动文档、不用其它目录同名 SWF 顶替。PowerShell 辅助脚本在云端未执行，开发机应先完成 plan 及工具链 preflight。

逐目标签收：本轮新鲜 Compiler `0 errors / 0 warnings`，真实输出路径刷新，SHA-256/mtime/size，源候选身份，关键导出/引用与有效 Button/碰撞结构。`publish_done.marker` 单独无效；未生成 trace 不是 publish 模式失败。三包须满足协调发布器的整组身份/类归属门；不能手动只更新 `asLoader.swf`。

AS2 精确归属也在 JSON 中：`BattleDoorInput.as`、`StageManager.as` 属 catalog shared → `asLoaderShared.swf`；`引擎_lsy_常数.as` 与 `单位函数_lsy_主角行走状态机.as` 分别经 manifest frame2/frame36 纳入 boot → `asLoaderLogic.swf`。resident 仍随现役协调发布器保持整组身份。`BattleDoorRuntimeTest.as` 是测试类，不作为生产 SWF 修改目标。

三包就绪后运行现役门交互 focused runner，不使用 `SkipCompile` 顶替本轮编译：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-battle-door-runtime-tests.ps1
```

本轮期望新鲜 trace 显示实际 compiled Resident/Shared 已加载，`Tests Passed: 58`、`Tests Failed: 0`。其 `scripts/TestLoader.swf` 是测试产物，和 fixture 一样不加入 43 个生产闭包；focused 逻辑通过仍不能代签门的真实舞台命中或游戏持久资产。

完成后组合**全部 40 个资产和同一候选的三包**到隔离候选资源集，保留其余产物原身份，重新启动 Host/Flash；不要在已经加载旧 RSL 的会话中替换文件后继续当作新产物验收。编译完成只记 `compiled/candidate_built`；之后才进入原生行为矩阵。

## 4. 四状态 native Button 反证 fixture

源码/操作说明见 [fixture README](../../../tools/legacy-mouse-retirement/native-fixture/README.md)。它有 4 个同型掉落物 MC、两个真正四状态 `symbolType="button"` 透明覆盖实例；没有全局鼠标扫描、游戏资产事务或保存通道。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/compile_test.ps1 -Target 'tools/legacy-mouse-retirement/native-fixture/movie/NativeButtonOracle.xfl' -PublishOnly -VerifySwf 'tools/legacy-mouse-retirement/native-fixture/NativeButtonOracle.swf' -TimeoutSeconds 180
```

用开发机已确认的真实 FP20 projector 打开该 SWF，记录 exe 路径/版本/hash 与 SWF hash。不能用 Node、浏览器模拟器或普通几何测试代替 AVM1 原生命中。屏幕计数和 `CF438 run=… epoch=…` trace 均用于观测；若当前 projector 不提供 trace，保存可读屏幕变化及按键/点击顺序，不编造日志。

| 状态 | 点击金色矩形中心的预期 | 观察意义 |
|---|---|---|
| A 无覆盖 | `drop onPress=1 / domain=1 / synthetic credits=1` | 同一领域路径正向基线 |
| B 废弃 native Button 覆盖 | `cover press=1`，下层三个计数仍为 0 | 反证拒绝发生于原生命中之前 |
| C 删除 Button 的候选结构 | 与 A 相同 | 物理删除覆盖实例恢复下层回调 |
| D 有效业务 native Button 覆盖 | `cover press=1 / business calls=1`，下层三个计数为 0 | D6 负向：合法上层命中不顺手穿透领取 |

按 `R` 重置，`1`–`4` 选列，`E` 走各列键盘领域入口；四列均应 `domain=1 / synthetic credits=1` 且 native press 为 0。再次领取只递增领域进入/拒绝日志，synthetic credit 保持 1。鼠标再次点击 A/C 同理。

**fixture 的 synthetic credit 是本地数组，不是金币、物品栏或 PlayerAssetTransaction。** 它证明“原生回调 → 领域入口 → 合成一次计数”的隔离关系；游戏实际到账、未知写、重入、暂停/输入身份只能由下一节真实游戏矩阵签收。

## 5. 游戏矩阵：三个观察层、结构族与反例

完整 38 项可填写矩阵见 [native-matrix.csv](native-matrix.csv)，目前所有行是 `pending_native`。按类别覆盖不同资产作者/按钮结构，避免把 103 个保留 self-hit 当成 103 个“全部变可穿透”的承诺。

每次生产拾取记录三个独立事实：

1. **native callback**：当前掉落实例是否收到原生 `onPress`，记录 instance/entity、world/session、输入代际；未收到不得直接归因资产事务。
2. **domain entry / admission**：是否进入 `PickUpManager.pickup`，由谁拒绝（暂停、world identity、输入准入、当前 actor、领取占用或其它门）。只使用隔离诊断/既有观察接口，不把调试监听器加入正式生产链。
3. **真实资产确认**：以实际 PlayerAssetTransaction/相关 owner 的确认和库存/金钱/K 点变化为证据；动画消失、UI toast 或合成计数不能证明到账。未知写保持占用，按该 operation 的 exact query/reconcile 验证，不盲重放。

最低先做 Pig：冻结基线包与候选包使用同一隔离初始槽/同场布局、同一掉落类型及位置，记录物体世界坐标、相机/父 transform、单位朝向、depth 和点击位置。分别覆盖无遮挡、脚下重叠、前后/侧向错位、Pig 移动、E 键对照。Pig 静态尺寸约 `60.34×156.25` 来自 **200cm → 114% 整数截断**，不是单靠 Y 比较就能证明完全遮挡。[R0 证据](r0-evidence.md) 给出原始矩阵和计算。

横向样本包括主角男/女、佣兵/剧情友军、通用怪物、BOSS、新装配 T600/蛮蛮、异形蛋和实际仍显示的倒地/死亡实例。**B 类 self-hit 经 `#change:兵种名` 可达，必须保留测试**：当前控制目标且 hp>0 时触发原 self-hit；有效按钮仍可能挡住背后掉落，这是 D6 的既有规则，不是本单承诺穿透的对象。

生命周期要分别测装扮刷新、真实离开/返回旧 Button 帧段、变形/复活/同名重建、过图卸载重进。现役装扮刷新走安全状态 label，并非已证明每次必经 frame 494；不要把旧猜测当观察结论。所有 A 类目标必须在上述路径中保持物理不存在，B/C 类有效实例及 area 必须保留。

合法 NPC 菜单、任务/商店/技能/合成、待雇佣兵、战宠、门和资源箱均需负向覆盖：有效上层处理同次点击时，背后物品不能一起领取。拾取的飞行/落稳、多件重叠、满包、金钱/K 点、一次领取、快捷装备及 E 近距排序/批量维持原语义。手动暂停与 claim/reward/modal/过场占用分开：现役手动暂停对鼠标的允许边界不等同于 E 键准入；不要统一改成“一切暂停拒绝”或“一切暂停允许”。HUD/Web 遮挡、拖拽、失焦、持键恢复、跨图迟到输入及未知写按原 owner 合同测试。

若 native callback 已进入但 domain/资产层拒绝，记录 H2/H3；若有效对象占用命中，记录 H4。新缺陷单独报告，不修改拾取仲裁或扩大本单范围。

## 6. D1–D9 的施工/签收界线

| 决策 | 当前源候选结论 | 本地仍须签收 |
|---|---|---|
| D1 | PickUpManager、SceneInteractionManager、BoxInteractionArbiter、资产事务及原输入权威未改写 | #373/#381 到账、一次领取、未知写、E 行为及输入安全完整回归 |
| D2 | 只删有闭包证据的旧全鼠标专属分支；保留 AI/佣兵的攻击目标/命令等现役语义 | 未重发兼容消费者与现役键盘路径；保留 `_root.全鼠标控制=false` 是显式 `==false` 旧读者的兼容默认，不是新开关 |
| D3 | 全 219 XFL、434 FLA 候选普查；430 ZIP 可解析，4 OLE 样例显式排除；未挂载收割者旧作者的 2 处 XML 解析失败单列 E；生产图与 units 来源再交叉 | 不同资产结构代表性 native 验收；缺源火焰兵维持 D |
| D4 | A 物理删除、B 保留业务；area/动画/导出及非目标结构由差分门保护 | CS6 打开/发布 FLA 的真实性与所有生命周期不复生；B 不承诺鼠标穿透 |
| D5 | 候选中已删 5 个纯菜单 Button 调用；仍保留 NativeMenuBridge/main 兼容占位 | 主工程零基 index 134（一基第 135 帧）起的 Symbol 2020/2017 仍 attach/detach 查看/修改详细菜单，占位与别名未删；旧 SWF 全闭包替换前也不能删桥 |
| D6 | NPC/雇佣/战宠/门/箱体与 mixed self-hit 保留 | 业务操作成功且同次点击不误领背后物品；碰撞/深度/视觉等价 |
| D7 | 真实生成/装配源及精确回归门随候选提交 | 使用修复后真源再生成不会重新引入旧职责；工具源修改与生成候选对应 |
| D8 | 仅在既有 ADR 登记公共单位镜像下游 Mouse Picking 路线 | 本单不增加 Host picking、帧协议或 AS2 每帧几何采集 |
| D9 | 云端实际源施工与结构/逻辑回归、fixture、闭包均已提供 | 真实 CS6、43 产物集合、原生矩阵和正式发布由开发机/维护者分阶段签收 |

D5 不能混写为“详细菜单对象已完全退役”。main 旧占位消费者仍存在；当前候选消除了五个纯鼠标 Button 调用，桥的 `parent[name]`/`_compatByName[name]`/`__nativeExt.enabled=false` 兼容结构仍承接主时间轴。火焰兵未发现详细菜单 token，不作为虚构的该接口消费者。

## 7. 失败、回滚与 #438 回填

若任一资产编译、生成等价、原生命中、实际到账或合法交互回归失败，保留候选源、编译日志、输入步骤和产物 hash。按独立产物回滚其候选资源副本，asLoader 按协调发布器整组回滚；验收整体回退时恢复本轮 43 个产物的一致旧集合并重启 Host/Flash，避免半迁移。源候选回滚使用明确提交/补丁，保留别人的差异。隔离槽按现有 harness owner/备份规则清理，不把测试结果写回玩家槽。

开发机回填至少包含：候选提交与冻结基线、真实 CS6 目标和每目标 0/0、43 产物身份/同批集合、主/聚合 SWF 未变身份、FP20/Host 路径版本、实际槽位及游戏会话、每个矩阵行结果/日志/截图、H1–H4 分层结论、火焰兵 D 项状态、有效交互负向、#373/#381 和生成防复发结果。分别填写 compiled、candidate_built、candidate_executed、e2e_verified，不能由某项成功自动推导其它项。

本交接不自动合并 main、不发布正式运行库、不关闭 #438。只有原始场景和代表性同族、合法业务/输入/资产安全、真实发布闭包及上游防复发验收齐备后，维护者再按工单关闭条件裁决。
