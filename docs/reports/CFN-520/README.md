# CFN-520｜竞技场自动阵容权威闭包候选

工单 `CFN-520-ARENA-AUTHORITY-PRO-R0R5` 已完成 [Windows 专项与人工验收](NATIVE_HANDOFF.md)。下文保留云端候选基线。正式发布和结案凭据见 [#520](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/520)。

- 工单：[主评论](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/520#issuecomment-7888569190)。
- 冻结 main commit：`933754b1384eb0bb07e77af3bb841c2828e565fe`。
- 冻结 tree：`cae7209853c8cb1e0bd8c1b9415406b70ad7a606`。
- 候选分支：`codex/cfn-520-arena-authority-pro-r0r5`。最终候选 SHA/tree、PR 和文件库原始证据入口由交付回执绑定，避免本文件自引用自己的 commit。
- 单一原生接手：[NATIVE_HANDOFF.md](NATIVE_HANDOFF.md)。机器清单：[CLOUD_EVIDENCE.json](CLOUD_EVIDENCE.json)。复杂度量化：[complexity.json](complexity.json)。

## R0：独立复现与归因等级

已取得并目视核对 r7 原图：段位 10、Lv60–100、等效 4、实体 24、4 组、首批 12/+12 替补，与“对手阵容配置无效”同屏。图片 SHA256 为 `dd3e196ef9baa04799463c9dfa8aeb136ea5123e9569170922e09086cba61df3`。
没有取得玩家 r7 的 Host/Web/SWF/data 完整包、原始错误码或存档；不能把当前源码反例写成 r7 包身份或唯一现场根因证明。

基线证据从冻结 commit 导出未改动的真实 Web sampler、C# Catalog/Session/ArenaTask/PanelBridge，Node 只暴露现有私有采样函数，.NET 只替代 socket/日志/无关平台表面。没有 JS 仿写合法性 oracle。

真实段位 10 sampler 产生 24 体后，实际 `ArenaTask` 返回 `invalid_roster`，`arenaEnter` dispatch 为 0。该路径不能调用原生扣费；未把它声称为真实存档余额实测。
另用真实目录成员分别构造 unknown、跨势力排除、等级带、参数变体与 mixed 人形模板的单成员反例，均从真实 Host 返回 `unknown_or_out_of_band_roster_unit`，dispatch 为 0。输入、队伍 provenance、输出和冻结输入字节均在原始证据包内。

### 全量与采样分母

| 项目 | 实测 |
|---|---:|
| `meta_teams.teams` 全目录 | 2,126 |
| 原 Web 2–8 体投影 | 1,584 |
| 全解锁后非 NPC 可用队伍 | 1,539 |
| 其中非人形 / 混编 / 纯人形 | 1,513 / 18 / 8 |
| 非人形中 unknown 势力失配 | 296 |
| 非人形中规范势力等级/参数等失配 | 40 |
| 混编模板失配 | 18/18 |
| 纯人形诊断输入失配 | 8/8；不是标准怪物采样分母 |
| 真实 C# 验证调用 | 69,339；包括 1,539 队伍普查 |

采样固定 LCG seed `0x5202026`，playerLevel=100，Host 取 countMax，四组已知集为 empty=0、sparse=1、typical=60、full=266；每个模式/档位/角色/标定开关组合 300 次。角色条件化采样不是玩家总体发生率。标定 ID 路径单列，合法无候选与校验失败分开统计。

全解锁、无标定路径下：arena-9 monster 为 300/300 拒绝；arena-10 monster 为 300/300（实际 15–30 体）。隐藏 I 为 79/300，隐藏 II 为 249/300。该结果支持 Gemini 的结构判断，但不复述其 27%/82.7% 为精确值，也不把有限样本的 100% 当作概率定理。

两个相互独立的根因都成立：总阵容误套 12 体容量；真实关卡 `teams[]` 被按纯化势力 `rosters{}` 重验。单卡重抽保留角色符合 7:2:1 合同，不是待修缺陷；formation 的独立错误码不解释本例。
额外确认：真实 `副本任务/中秋国庆副本.xml#0.0` 含 count=0 的禁用成员，旧 Web `Math.max(1,count)` 会复活该条目；新 Host 按真实 0 次展开，不让这一条导致全目录加载失败。

历史核查也区分了来源：`393687833` 实际引入势力纯度/default-unlocked/单波上限相关变更；`9d7fe7838` 是六份派生目录同步，没有直接修改关卡 XML；`bc6bf67d7` 是团队站位与出生点链；`5c27b1a66` 在竞技场服务只把佣兵装备默认等级的输入由姓名改为项链槽。它们不是同一种改动，未取得 r7 包不能据提交标题把事故归咎给某次发布。原始相关 patch 归档于 `history-review.json`。

## R1：数量与职责裁决

| 数量 / 模式 | 现有语义与候选 |
|---|---|
| 佣兵等效预算 | XML/Host，标准和隐藏最多 4，经济公式不变 |
| 单支真实元战队 | 保留原投影 2–8 体，零 count 不展开，组内原参数和身份保留 |
| 标准怪物整场总量 | 最多 4×8=32；24 合法，不截断、不改为同时生成 24 |
| 混编 / 隐藏 | 保留真实 merc→mixed team→synthetic 分支与权重形状；数量由来源组成决定，不能随意填满 32 |
| 精确标定 / 定制 PVE | 独立 12 体上限；标定保序优先，PVE 仍零押金/零奖励/禁收益 |
| 首批站位 / 同时活体 | 均最多 12；站位索引只能落在实际首批成员内 |
| 替补与判胜 | 现役 6 体补刷阈值；待刷非空冻结判胜，不删除替补 |
| 特殊 `maxPerWave` | 继续属于势力/逐波采样池，不扩张为整场通用上限或混入 teams 来源裁剪 |

Host 解释三种业务视图：关卡真实组合、势力纯化池、标定精确阵容。AS2 独占实时佣兵库存/重用、关卡预留/转场、出生几何、逐波战斗与经济提交。Web 保留展示、纸娃娃、定制编辑和标准首批站位意图。

## R2：方案比较与架构选择

| 方案 | 收益 | 长期代价 / 裁决 |
|---|---|---|
| A 仅区分总量与模式白名单 | 改动小，可解 24 体 | Web sampler 与 Host 反推合法性仍是两套业务规则，继续形成新增单位维护债；不选 |
| B 规范派生合同，保留 Web sampler | 来源身份比白名单清晰 | Web 仍构造阵容，Host 仍需完整重验其出处/参数/角色/世代；协议与校验维护触点未收束；不选 |
| C Host 生成、冻结与解引用 | 生成合法性在同一目录/会话中闭合，删除 Web 业务 sampler 和整库投影 | 新增 Host planner 与有限计划状态；借用已有 Catalog/Session、calibratedRosterId、callId，不建平行 token 服务；采用 |

纯佣兵没有强迁到 Host：它依赖真实 AS2 库存、隐藏佣兵和重用池，迁移会制造第二份实时状态。未来替换 Flash 时只需保持原生执行适配与确切预览协议；目录、自动业务规则与 Web 不必再次搬迁。此候选不改变渲染器、存档权威或 #487/#497/#501 的实施顺序。

## R3：实际施工

- Host 增加 `ArenaAutomaticRosterPlanner`，在源入口核身份/provenance/NPC，保留权重、7:2:1 角色资格与 fallback。每卡只保留最新冻结计划；自动 enter 拒绝原始 roster、报价和参数覆盖。
- `calibratedRosterId` 扩展覆盖自动计划，ID 绑定 session/card/generation。自动预览由 Host 直接返回；纯佣兵仍请求 AS2 并核 exact ID/generation/native session/成员数量后才 ready。
- Web 删除自动选择、队伍展开、混编/标定/势力采样、角色分配与 `_monsterSquad`；只保留冻结投影。派生器删除 Web 的 `teams` 和 `mercenaries`，Host `meta_teams.json` 内容不变；定制赛所需 factions/单位/参数目录保留。
- 单位目录派生器遇到缺失或空的 arts XML 输入立即失败，避免稀疏检出静默删除多阶段单位字段；原单位目录不重生、不改字节。该保护不声称能识别任意部分缺源，发行仍须完整输入闭包。
- AS2 整组解析失败立即拒绝，不再 `continue` 缩编；预载后重新解析并比较冻结结果，重核存档 epoch、单位/佣兵、已知敌人、NPC、余额、公式及 stage reservation。
- 原生佣兵缓存绑定 exact 计划及真实库存对象/内容/重用数；commit 不重新抽取。沿用回滚快照，补齐佣兵池与重用基数；删除不拥有后继状态的重复 failOnce 清理。
- Host 和 Web 对 timeout/不完整成功保持未决写锁，关闭/重开/刷新不清除；迟到 exact terminal 可以收束，不盲重放。没有新建 durable 事务恢复平台。
- 竞技场专属补刷函数只在成功时推进待刷索引/序号；false 在既有 10 帧节拍下最多 3 次，throw 立即暂停，保留未完成阵容及判胜冻结并提示撤退。只收口本域，不改通用 loader/AI，不新增自动退款。

## 复杂度净收益与成本

主要收益是取消一份业务权威和一种原始自动输入协议，不以文件搬家或总行数充当结论。

| 对账项 | 治理前 → 候选 |
|---|---|
| 自动阵容业务合法性实现 | Web sampler + Host 反推白名单 → Host 生成/解引用一处 |
| 自动选择目录消费者 | Web + Host → Host；Web 仅收被选中计划 |
| Web→Host 自动 roster/Parameters/quote | 可构造并需重验 → 全部拒绝，只有 ID/generation/卡片与必要意图 |
| 标定目录 wire | snapshot 全成员目录 → 单个已选计划，优先级留 Host |
| 纯佣兵抽取权威 | AS2 → AS2；只补确切缓存身份，不复制库存 |
| 每卡状态 | Web 自动 squad 与 Host 独立校验 + 原生 cache → Host 最新计划 + Web 投影；原生仅纯佣兵缓存 |
| 业务数据真源 | 关卡/units/merc/手作势力/标定 → 不增加真源；删除 Web 自动队伍副本 |
| 新单位触点 | 更新源后同时检修 Web 选中与 Host 拒绝差异 → 源/派生/真实契约门；独立人审肖像与运行时素材仍必要 |

保留的“重复”检查针对不同失效域：Host 防客户端覆盖与旧计划；AS2 防真实状态/库存/资源/预留漂移；低成本经济复算防跨包报价错配；首批站位的 Host 信封和原生几何检查不能合并。它们不再重复定义哪些真实来源队伍合法。

量化范围包括所有新增生产文件，排除测试、报告和生成目录；行数包含注释与空行，不作性能测量：

| 范围 | 原行数 | 候选行数 | 净变化 |
|---|---:|---:|---:|
| Host 生产源码 | 2,142 | 2,508 | +366 |
| Web 六个生产模块 | 6,620 | 5,819 | −801 |
| AS2 服务与本域补刷 | 1,791 | 1,954 | +163 |
| 三端合计 | 10,553 | 10,281 | **−272** |
| 两个相关派生器 | 771 | 739 | −32 |

Web 退役 45 个旧具名业务函数；自动 meta 投影从 1,363,363 降为 75,627 bytes，减少 1,287,736 bytes（94.45%）。新增测试夹具单列在机器对账中。协议也有明确成本：标准批次预览由 7 次增为 12 次，因为原先 Web 本地生成的五张卡改为向 Host 请求；同时 snapshot 不再发送整个标定阵容目录，自动 enter 不再发送原始阵容。没有把该变化写成零时延成本。

成本在启动解析与预览边界：Host 对约 2,126 支队伍做有界筛选、选中至多 32 项并深拷贝；计划缓存按卡有界。AS2 预载前后各扫描一份至多 32 项的计划。没有新增战斗每帧全量扫描或轮询器；补刷仍复用既有 10 帧时钟。完整行数、文件字节与 Web 目录降幅见 `complexity.json`；计数不等于帧率或内存基准。

## R4：证据与尚未通过的门

最新计数、命令、时长、日志和源哈希以 `CLOUD_EVIDENCE.json` 为准。真实 .NET 矩阵覆盖四组解锁集×12 种子；每个成功预览均实际走 `ArenaTask` enter 构造，对照成员顺序/参数/报价。纯佣兵回包明确标注协议夹具，不计为真实 FP20 库存抽取。

来源漂移与发行派生物负控使用真正 `derive-arena-meta-teams.js --check`：源单位变化、Web 字节错配、Host 目录字节错配、漏交 Web 均必须失败，恢复原字节后重新通过。没有造第二套生成规则。
旧 raw-auto 校验断言迁移映射见 [portable 测试说明](../../../launcher/tests/ArenaAuthority.Portable/README.md)，安全主题保留到真实源门和 ID 入场门；原有 backend callId 测试不删。

云端已确认的独立阻塞，不能用增加本单白名单/放宽断言修掉：

1. 冻结基线肖像合同钉 236 个身份；现目录 266 个、244 ready、22 缺 manifest，相关 portrait gate 失败。本单不伪造人审素材或把 22 缺项改成通过。单位目录派生依赖 `flashswf/arts` XML；稀疏检出缺少该输入时的 stale 不能归为基线数据债，必须补齐输入再验证，不能接受静默删去 multiPhase 字段的重生结果。
2. 完整 `arena-live-e2e.self-test.js` 导入共享 KShop closure 时 producerRecipe 表 10/13 漂移；隔离诊断补齐三项后，下一层还拒绝已退役的 ItemUtil 入口。诊断改动已撤回，严格门保留，失败原日志归档。
3. 云端没有可运行的 Chromium/CS6/FP20/WebView2，浏览器包下载与云浏览器本地连接均受环境限制。真实 Web 函数契约与选择器测试可执行；DOM/三视口/native/full Windows 套件必须在开发机运行。
4. 全量文档门最后只剩冻结基线 prefs 注册表缺 `mouseFireMode`、`mouseSwap`、`mouseTurnMode`；本单 taxonomy、报告链接与源材料均已通过对应检查，未放宽该全量门。

这些缺口保留在 Draft PR 的关闭门中。不得将 source smoke、协议夹具或静态 BOM 检查写成原生通过。
另有一项测试能力边界：新增 E2E 参数确定性选择当前批已存在的计划，缺分支即失败，并不确定性产生某个 24 体计划。seed=37/127 是 portable 构造器注入，正式 UI 会批量请求并推进不同的共享随机序列，不能直接照搬。现役 E2E 正向结束于入场响应，随后关闭候选进程；完整 24 体素材、补刷与判胜必须另留原生证据。没有为云端“通过”新增未验证的后台入场或随机种子通道。

## R5：提交、回退与关闭边界

Host、Web 协议、派生器/产物、AS2 服务/竞技场补刷及测试为同一候选闭包；禁止只复制新 JS 或只换新 Host。回退按候选提交整组 revert，再使用前一个完整且身份一致的 Host/Web/data/SWF 运行包，不在在途 enter 上热替换。
本单不改变存档格式、不正式发布二进制。原始反例与新负控应随回退保留为诊断证据；恢复旧运行包会恢复已证明的竞技场缺陷。

合并前必须补 fresh CS6 TestLoader、asLoader 三包、Windows Launcher 全量门、浏览器 harness、真实入口/24 体替补/余额库存/退出重入，以及共享基线门禁的明确处置。约一小时原生计划见唯一交接；既有素材/共享发行门阻塞单独计时，不用时间预算作为跳门理由。Issue 保持 Open 和 bug，本地阶段使用 flash-required，不挂 runtime-release。
