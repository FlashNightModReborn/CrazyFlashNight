# CFN-438-PRO-R0R6 云端候选施工报告

**已完成可在云端执行的 R0–R6 源施工、普查、反证测试和原生交接。候选尚未经过真实 CS6/FP20 签收，#438 保持 Open。**

工单：[维护者已确认的 D1–D9](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/438#issuecomment-7610757167)。本轮领取冻结 main 为 `45dab34440d34a7e6b3aebd7f4ba86cc2d1d35d1`；此前中断会话用过的 `f28ac2cc9bc0bfdfcfba9cf197d27113025b4d17` 只作线索。本轮重新核对作者、调用闭包、候选字节和测试结果，没有沿用其完成声明。

最终候选提交、tree、补丁 SHA-256 以 #438 回填及交付 manifest 为准。交付分支只存放可下载的精确补丁与证据，不代表正式运行库或完整候选工作树。开发机按交付说明在冻结基线应用补丁、核验 tree，再执行本文的本地步骤。

## 1. 根因与适用范围

Pig 的 `主角-男` 作者在前 480 帧放置旧透明 native Button，职责是已经失去玩法用途的全鼠标操作和禁用详细菜单。现役 passive 输入下，掉落物走原生 `onPress/hitArea`；上层 Button 可以在领域拾取前获得原生命中。删除这个实例及专属层具备直接的源级依据，不能用降低拾取几何门槛解决原生回调根本没收到的问题。

静态计算确认 Pig 200cm 按现役整数缩放公式得到 114%，对应旧 Button 约 `60.34 × 156.25`；掉落物 area 约 `30.00 × 24.01`。这些不是原报告的运行包身份、二维重叠或 depth 证据。当前装扮刷新走安全状态 label，不能沿用“必跳第 494 帧”的旧猜测。历史 passive 切流、实际 Host 启用链、H1–H4 与证据边界见 [R0 证据](r0-evidence.md)。

已交付真正四状态 native Button 的 A/B/C/D fixture：无遮挡、废弃 Button 覆盖、物理删除、合法业务 Button 覆盖；包含 E 键和重复领取对照。云端只验证了源码/结构。fixture 的本地合成计数不冒充 PlayerAssetTransaction 或库存到账。

## 2. 普查与分类

| 项目 | 结果 |
|---|---:|
| 跟踪 XFL 作者工程 | 219 |
| 跟踪 FLA | 434 |
| 可打开的 ZIP-FLA | 430 |
| 显式未解析旧 OLE 工具样例 | 4，均非生产 |
| 冻结原生 Button 实例（成功解析 XML 的严格计数） | 1,179 |
| A：纯废弃、物理删除 | 6 |
| B：混合职责、拆分后保留有效业务 | 103 |
| C：有效交互、保留 | 626 |
| D：证据不足/兼容消费者、保留 | 47 |
| E：非生产/历史作者、保留并排除 | 397 |
| 候选原生 Button 实例（成功解析 XML 的严格计数） | 1,173 |
| 候选额外枚举的非 Button 原生事件站点 | 718 |
| 冻结跟踪 AS2/template 实际读取 | 2,970 / 2,970，missing=0 |
| 从主入口递归到达的 art 作者 / RSL 声明 | 94 / 105 |

这是全目录枚举、结构解析、引用/导出追踪与生产可达性裁决的组合。1,179 并非废弃数；718 个非 Button 事件也不等于新增风险。基线未单列该额外字段，不声称其基线为零。全量解析保留原有坏引用/重复 linkage 等问题；不是宣称所有作者原本干净。

机器账本位于 [inventories](../../../tools/legacy-mouse-retirement/inventories/)：`asset-buttons.csv` 给出路径、成员、层/帧、实例、引用、linkage、反向消费者、分类、理由与风险；两个 gzip JSON 保留冻结/候选明细。`coverage-summary.json` 是统计权威，`asset-equivalence.json` 是差分权威。

4 个 OLE 例外是 `tools/flade_06a/examples/` 的 car/mesh/tank/two boxes 样例。另有 `收割者无人机` 旧导出作者的 2 个 XML 含原有非法字符，明确记未解析；其两个 SWF 别名均不在冻结运行库/加载图内，当前 ArkReaper 由已挂载的 `素材库-诺亚新敌人` 提供。仅内存投影非法属性字符后，另观察到 1 个历史混合 Button，单列 E，不混入 1,179 个严格解析统计，也不修改原始字节。不能把这 2 个文件计作成功解析。详见 [来源图及例外](swf-closure-reachability.json) 和 [字节取证](../../../tools/legacy-mouse-retirement/inventories/source-parse-exceptions.json)。

## 3. 实际生产施工与净减

**70 个资产源文件、40 个作者工程已实际修改：45 个 XFL XML、25 个 ZIP-FLA。**

- 删除 6 个纯废弃 Button 实例及 6 个专属层：主角男、女旧兼容作者、3 个服饰角色作者及异形蛋。
- 拆分 103 个混合 Button，移除旧全鼠标/光标分支，保留当前控制目标且 hp>0 时的自击业务。`#change:兵种名` 入口可达，不能当作死代码删掉。
- 清理 7 个作者工程的 28 处嵌入脚本（15 种正文、11 个 XML 成员），包含角色 mouse 模式、点击历史、旧门分支。保持普通键盘模式的原点击历史副作用和原门资源传递。
- 修改 4 个生产 AS2 源：常数、主角行走状态机、`BattleDoorInput`、`StageManager.bindStageExit`。删除旧模式否决及旧门鼠标安装；保留 epoch、身份、暂停、生命、几何、当前控制目标和跨门承接合同。

静态净减：Button 事件代码块 `331 → 103`，减少 **228**；事件绑定项 `549 → 103`，减少 **446**；嵌入脚本净减 **744 行**；4 个生产 AS2 源净减 **24 行**。没有新增运行时扫描、监听、每帧采集或分配。没有实测 FPS 收益声明。

所有改动均可从冻结 Git 真源经精确规则回放得到候选字节。非目标结构、area、可见元素、有效动作 label、每条时间轴的有效终点、导出、include/引用及既有解析错误保持一致。6 个删层位置没有受影响的 folder `parentLayerIndex`；没有靠收缩最后有效帧来删按钮。25 个 FLA 保留 **13,988 条未改 local record 的原始字节**，保留名称编码/标志/属性/descriptor/Adobe ZIP 布局并校验 CRC；只替换已审 XML 成员。真实 CS6 打开和发布仍须本地确认。

## 4. 有意保留与未完成阻塞

### 兼容与业务保留

`控制目标全自动`、`集中攻击目标`、`攻击目标`、`命令` 仍被 AI、佣兵、当前控制目标和动态快照使用。没有因名字与全鼠标接近而删除。`_root.全鼠标控制=false` 留作未重发旧 SWF 中显式 `==false` 读者的兼容默认，不是新开关；生产作者 AS2 中相关引用由 14 处收敛到这一处 false 初始化。

`NativeMenuBridge` 的禁用占位及主 XFL Symbol 2017/2020 的 attach/detach 消费者仍存在。此次删了 5 个纯详细菜单 Button 调用，但在主工程和所有受支持旧消费者闭合前不删桥。两个 things UI 图标的兼容读者保留。没有证据表明火焰兵调用详细菜单，不能拿它作该桥保留的虚构理由。完整闭包裁决见 [AS2 审计](../../../tools/legacy-mouse-retirement/as2_review.md)。

NPC 功能菜单、任务/商店/技能/合成、待雇佣兵、战宠、资源箱及合法门操作保留。B 类 self-hit 仍是 native Button，仍可能挡住背后掉落；D6 要求维持该原生命中语义，本单不承诺把所有单位变成鼠标可穿透对象。

### 唯一生产导入缺源项

`flashswf/arts/new/军阀火焰兵.swf` 由 things-new 导入，但全量作者中没有对应编辑真源。冻结字节 SHA-256 为 `4cd87f5c211bcee7e03787621a43b0990dae2ea206d1d0f152336c85b1fbfc4d`。只读 tag 取证确认 `敌人-军阀火焰兵` char 181 直接放置 Button char 89，包含旧全鼠标/光标/被击动作；尚无当前 units/stage 实例化证据。

这是**生产导入库仍有旧 Button 的 D 项风险**，不是已复现某关卡遮挡。该 SWF 原字节保留，没有反编译后手修或猜用相似作者覆盖。开发机先恢复/确认源，再另作定向施工。[只读取证](swf-closure-source-less.json) 已随交付保留。

## 5. 上游防复发

T600 和蛮蛮的真实 donor 与候选生成根同时修正，复制前接入 `scripts/tools/xfl/legacy_mouse.py` 精准检查；既有 XFL audit 增加显式第九项，不改变默认前八项。检查包含实例显式类型和库定义继承类型，识别实际鼠标事件/旧属性与光标标签，忽略日志/注释；混合职责只报告，不自动删。

T600 完整重建匹配 203 个文件；蛮蛮临时目录重建逐字节匹配 117 个文件。检查不写生产美术文件，蛮蛮 receipt 仅在完整重建一致且固定允许路径验证后刷新。共享 zombie writer 的旧 receipt 滞后单列说明，没有为本单修改该公共生成器。相邻两犬、军阀犬、阿蒙、CF6 单位装配源已核对，未把不相关生成链纳入修改。

具体映射、反例和回执见 [R4 生成链报告](generator-review.md)。

## 6. 云端验证与既有失败

重跑入口：`python tools/legacy-mouse-retirement/run_cloud_checks.py`。本轮实际记录见 [cloud-checks/results.json](cloud-checks/results.json)，各命令 stdout/失败反例原文保存在同目录。

| 验证 | 实际结论 |
|---|---|
| 源函数提取测试 | 候选 73/73；冻结源 54/73、19 个预期反例 |
| 嵌入脚本行为测试 | 候选 49/49；冻结正文 19/49、30 个预期反例 |
| 真正候选脚本绑定 | 11 成员、28 个 after 存在，before 已消失 |
| 既有门输入 / 资源过图 | 13/13、101/101 |
| 资产结构/FLA / generator guard | 20/20、10/10 定向 unittest 通过；原文见日志 |
| 冻结源资产回放 | 70 个候选文件精确一致 |
| 生成链 | T600 203、蛮蛮 117 文件一致，最终 receipt 无漂移 |
| 原生 fixture | 2 个真正四状态 Button、4 个掉落物、XML/BOM 结构门通过；未运行 FP20 |
| 来源/闭包 | 94 作者、105 RSL 边、40+3 输出与源 hash 验证通过 |
| asLoader 派生源码 | 生成、check、check-projects 通过；未编译 SWF |
| 修改边界 | 无 SWF/Host/拾取事务实现修改；AS2 BOM、diff whitespace、资产清单一致 |
| Windows 字节身份 | 5 个闭包绑定 AS2 源显式固定 LF；以 `core.autocrlf=true` 模拟 checkout，字节与候选一致，见 [换行验证](checkout-byte-verification.json) |

资源过图 suite 在冻结 main 上因新增生产端口未被测试 fixture 引入而先报错。本轮仅补实际 `ComboExecution` / `ComboEligibility` 提取与无活跃书局端口，保留原测试并将旧鼠标走门断言更新为退役契约；没有改生产连招/招募系统。不能沿用前次会话报告的 105 项，本轮实际是 101 项。

15 个改动 XFL 的独立前后审计保留既有失败：`素材库-诺亚新敌人` 的 A-class Symbol 名 2 项，things1 的 1 项；things0 重复 linkage 1 项、broken references 65 项。三工程前后均 exit 1，其余 12 前后 exit 0；前八项失败数量完全一致，第九项候选全部为 0。报告没有把这些既有失败伪装成 CLEAN。见 [XFL 差分审计](xfl-audit-comparison.json)。

## 7. R0–R6 / D1–D9 对应

| 阶段 | 交付 |
|---|---|
| R0 | 冻结身份、历史启用链、H1–H4、Pig 几何/时间轴、原生四状态 fixture |
| R1 | 全作者/AS2 inventory、A–E 裁决、RSL/units 交叉、缺源/损坏非生产例外 |
| R2 | 现役/兼容状态闭包、4 个生产 AS2 施工、28 个嵌入脚本与反例 |
| R3 | 70 个资产源实际候选、精确回放、非目标结构/ZIP 等价证据 |
| R4 | 两条真实再生链修源/guard、完整确定性重建、相邻入口保留依据 |
| R5 | 源行为/结构/既有测试、baseline 反例、38 项 pending_native 矩阵 |
| R6 | 既有单位镜像 ADR 补未来 Mouse Picking 路线、43 输出闭包/本地命令/回滚 |

D1/D6：拾取、资产、输入、合法交互合同保留；D2：只退役专属旧职责；D3：全量结构/生产图覆盖；D4：物理删除纯废弃、拆分混合；D5：有消费者的兼容对象保留并说明；D7：源头与生成防复发；D8：只登记 ADR，不做 Host picking/协议；D9：真实源施工与云端执行，原生签收明确留给开发机。逐条证据和验收责任见 [交接 §6](native-handoff.md#6-d1d9-的施工签收界线)。

## 8. 开发机下一步与发布闭包

1. 在隔离工作树以冻结 main 应用交付 patch，核对补丁 SHA-256、候选 tree 与源 hash，保留开发机其他差异。
2. 复跑云端门，再按 [native-handoff.md](native-handoff.md) 检查现役 CS6 工具链和候选 plan。完整目标/`VerifySwf`/消费者在 [swf-closure.csv](swf-closure.csv) 与 [swf-closure.json](swf-closure.json)。
3. 编译 **40 个独立资产 SWF + asLoader 协调三包 = 43 个生产产物**。fixture 单独编译，不算运行库。没有改 main/things/things-new 源或 RSL 导出合同，因此不默认重编这三个聚合/主入口。
4. 每目标取得新鲜 Compiler 0 errors / 0 warnings、真实输出刷新与 hash/mtime/size；三包走现役协调发布入口，不能只替换其中一包。组装完整候选集合后重启 Host/Flash，避免旧 RSL 留在内存。
5. 使用隔离测试槽，先跑四状态 fixture，再填 [38 项原生矩阵](native-matrix.csv)。生产游戏独立观察原生 onPress、领域 pickup 准入、真实资产确认，覆盖 Pig/同族/生命周期、合法交互负向、#373/#381、暂停/占用/焦点/跨图迟到输入和未知写。
6. 缺源火焰兵先恢复来源，不强行签为已退役。任何失败保留证据；资产按明确备份回滚，asLoader 整组恢复；回退整集合后重启，避免半迁移。

目前 `compiled`、`candidate_built`（SWF）、`candidate_executed`、`e2e_verified`、`promoted`、`standard_entry_verified` 均未由云端取得。维护者在本地完成原始场景、同族、合法业务、输入/资产安全和上游防复发验收后裁决关闭；本轮不合并 main、不发布正式运行库、不提前关单。
