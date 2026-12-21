# CFN-520｜开发机原生验收

## 2026-12-21 主检出验收

合入上游 `35f12c2337` 后，在 `1a57150f08` 上以独立测试档和隔离运行包验证。CS6 三包编译错误、警告、32K 重试均为 0。运行包 payload SHA-256 为 `5B129680579B12AB5E43D6AFEF5170BC618D489582E797D2C8DA31959211340D`。

- 维护者实战验收通过。固定段位 10 的 24 体，以及正常随机的 25、24、19、16、14、11 体和标准 4 佣兵共 8 场，启动器均有对应签约记录。
- 自动实战另用固定 24 体，检查 254 个样本。公开预览与生成序号 0–23 的姓名、等级逐一相符。首发 12，两次降至 6 后各补 6，累计生成 18、24 时各存活 12。待刷清空前判胜保持冻结，第 1667 帧获胜。
- 签约前 2,262,430 金币，扣押金后 2,112,430，胜利奖励 300,000，回房重开及落盘为 2,412,430。此金额链来自自动实战。
- Windows 专项 481/481 在并入 #525 前执行。并入后复测竞技场预览 20 项、来源 33 项、选择器 13 项及脚本自测 27 项。缺少反馈方 r7 完整包和原档，固定场只复验可核对的条件。
- 仍有定制赛头像计数差异（期望 259，实得 244）和结算问号头像。独立 KShop 清单曾通过 10/13，早期 Windows 全量有 60 项失败、46 项跳过。本次结论仅覆盖已通过的专项与实战。

## Windows 独立候选补充

下文保留原云端交接时的状态。新版首次冷编译可能超过 6 分钟，竞技场 runner 的默认等待已调整到 1500 秒。
单卡 seed 750 和标准全批 seed 110 都用真实 Host 的 24 体预览覆盖了「坠毁的飞船入口」的 60 级暴走方舟兽王。
它们只复现截图里可核对的条件，无法还原玩家完整阵容。

在独立树的 `saves/cf7_agent_cfn520_template.json` 准备现有 99 级测试档副本，余额至少 150000。
使用本树新构建的隔离候选，命令最后一项是它的绝对目录。人工入口走 `automation/start.ps1 -CandidateRoot`，保留正常键鼠焦点。先退出其他常规游戏窗口。

| 参数 | 用途 |
|---|---|
| `node tools/workbench-live-e2e/arena-reserves.js --open <候选目录>` | 提取新测试档，保留方舟兽王，排除拼命之王和 EXUSIAI 指挥官，避开两套段位 10 标定。首次标准批次用固定随机序列，等玩家亲自签约。 |
| `--normal` | 保留模板里的解锁状态与生产随机数，进入基地后走正常选关流程。 |
| `--probe` | 同一专项，确认段位、成员、来源、报价和站位入口后点击一次签约，检查押金和首批，再正常关闭测试进程。 |
| `--battle` | 继续用隔离槽的游戏按键作战，记录每次取样时的已生成数、待刷数、活体数与判胜冻结。若角色先死亡或超时，保留当时数据，整场验证记为未通过。 |

只在新建的 `cf7_agent_cfn520_*` 测试槽操作。人工窗口将偏好另存到该次验收目录，欢迎页预选本次测试档。人工固定样本要求隔离候选、当前进程显式指定的 `CF7_ARENA_ACCEPTANCE_SLOT` 与实际启动槽精确一致，且为 fixed 测试档。普通模式、其他槽位和正式启动均沿用生产随机。
`--probe` 经 Agent Harness 绑定独立槽，读取 AS2 快照与首批补刷计数，不能替代人工窗口的选关和键鼠体验。
`tmp/cfn520/<槽名>/run.jsonl` 记录匿名摘要。固定样本只保证首次标准批次，再次全批抽取会消耗后续随机数。

工作树根目录使用独立的 `resources`，上层路径中不可再含同名目录。Flash 按第一个匹配目录查找端口文件及数据。若画面捕获不可用，只有专用隔离槽的自动测试进程可以显式设置 `CF7_R1_PASSIVE_PROBE_NO_WGC=1` 做逻辑验证。该次日志必须出现 `event=arena_logic_probe wgcPresented=false`。不据此判断画面、实际键鼠焦点或人工验收通过。两个双击入口均不设置该变量。

## 云端交接原始范围

这是本单唯一原生接手清单。云端候选已完成生产源码和可运行契约测试；**没有执行 CS6/FP20/WebView2，没有发布 SWF，没有合并 main，也没有关闭 #520。**

## 身份与前置阻塞

领取基线 `933754b1384eb0bb07e77af3bb841c2828e565fe`，tree `cae7209853c8cb1e0bd8c1b9415406b70ad7a606`。取候选分支 `codex/cfn-520-arena-authority-pro-r0r5` 的交付回执指定 HEAD，先核对本地 commit/tree 和完整工作树；不要混入别单未合并候选。

先处理/明确处置以下**已证基线门禁阻塞**，不占用 CS6 等待它们自动好转：

- `test-arena-portrait-coverage` / `audit-arena-portrait-coverage --check`：旧合同钉 236，现源 266、244 ready、22 缺 manifest。保留严格人审状态；不增加“通过”计数掩盖缺素材。
- 完整 `arena-live-e2e.self-test`：共享 KShop producer inventory 10/13 漂移，隔离诊断补齐后还有 ItemUtil 源入口漂移。云端没有保留诊断补丁或绕过门禁。已有其他主线修复时按其完整证据衔接，否则另行处置；不能只跳过 import gate 宣称标准入口通过。
- `derive-arena-unit-catalog` 需要完整 `flashswf/arts/**/*.xml`，稀疏源缺失曾导致错误的 multiPhase 删除候选，云端已拒绝该结果并恢复原目录。不得拿只含 data/Web 的 checkout 做该产物发行。
- 全量文档门仅剩基线偏好注册表缺 `mouseFireMode/mouseSwap/mouseTurnMode`，本单文档与测试分区已对齐。不得把该门记为通过。

上述素材/共享门禁修复时间另列。工具链与输入齐备后，本单常规验收目标约 **55–65 分钟**；真实失败保留证据，不用一小时时限跳门。

## 执行批次

| 批次 | 预算 | 必须取得的结果 |
|---|---:|---|
| 0. 身份/锁/隔离准备 | 5 分钟 | 干净候选、编译 mutex 与未决 marker 已核对；独立 save slot/profile，真实玩家文件只读 |
| 1. Host/Web 离线与浏览器 | 8 分钟 | portable 实际源码契约、Windows Launcher 全量、真实 Edge harness；基线门红单列 |
| 2. 两个 focused 原生闭包 | 10 分钟 | Arena 25+70；StageRunSession/scene-revive 现役计数；fresh Compiler 0/0、唯一 runId、32K retry=0 |
| 3. 一批 asLoader 三包 + Host candidate | 12 分钟 | resident/shared/logic 全部同源，runtime candidate producer 回执，未做 promotion |
| 4. 关键旅程 | 20 分钟 | 24 首批/替补、佣兵、混编/隐藏、标定、势力/爬升/PVE、失败与退出重入 |
| 5. 收据与 Issue 回填 | 5 分钟 | 实际构建身份、测试计数、余额/成员对账、剩余失败、是否具备关闭条件 |

所有 CS6 编译串行；沿现役 GUI/锁/目标流程，未决编译先收束，不能删锁重试。测试 `-SkipCompile` 只做静态检查，本次原生验收不要以其替代编译。纯源码/逻辑注入改动不要求重新编主 XFL。

## 1. 已有命令，避免重新做全仓审计

仓库根执行，使用 `global.json` 锁定的 .NET 10.0.300 和现役 Node：

```powershell
node tools/test-arena-authority-contract.js
node tools/test-arena-plan-projection.js
node tools/test-arena-roster-source.js
node tools/workbench-live-e2e/arena-plan-selection.self-test.js
node tools/derive-arena-meta-teams.js --check
node tools/derive-arena-factions.js --check
node --max-old-space-size=6144 tools/derive-arena-unit-catalog.js --check
node tools/derive-arena-unit-param-presets.js --check
node tools/derive-arena-custom-presets.js --check
powershell -ExecutionPolicy Bypass -File launcher/tests/run_tests.ps1
node tools/run-arena-harness.js --browser edge --viewports=1024x576,1366x768,1920x1080
node tools/workbench-live-e2e/arena-live-e2e.self-test.js
```

Windows 全量 runner 已包含 Web 冻结计划、真实 roster 源函数、独立输入选择器前置门，C# 新测试由现役 xUnit 项目收录。portable 与 source smoke 都不能代签原生。

`host-final/host-matrix.json` 是云端固定种子矩阵，已有完整档位、四组解锁集和真实 enter 构造；无需在开发机重新扫 69,339 个基线反例。

## 2. 原生 focused 测试

```powershell
powershell -ExecutionPolicy Bypass -File scripts/run-arena-authority-tests.ps1 -TimeoutSeconds 1500
powershell -ExecutionPolicy Bypass -File scripts/run-scene-revive-tests.ps1 -TimeoutSeconds 1200
```

Arena 期待 `ArenaPanelAuthorityTest Tests Passed: 25`、`ArenaRuntimePlanTest Tests Passed: 70`，两者 Failed=0。这是**待验数量**。新 suite 覆盖整组失败、NPC/解锁/佣兵漂移、预载 9 类变化、exact cache、reuse 耗尽回滚、12/13/24/32、实际补刷函数、有界生成失败、重复入场和晚到 A/B。
Scene suite 的精确计数读 `scripts/test-runners/scene-revive/expected-counts.psd1`；本单只让旧 arena fixture 遵循新 snapshot/preview 身份，没有删除其断言。必要时沿 `run-map-loot-tests.ps1` 扩展，不要求重做无关面板人验。

保存 trace、Output、Compiler、目标 SWF 哈希、32K 报告和 scratch 恢复回执。TestLoader 用内存 loader/fade/attach 双件，故即使 70 项全绿，仍须下述实际素材与入口旅程。

## 3. 候选编译与 #475 闭包

```powershell
powershell -ExecutionPolicy Bypass -File scripts/publish-asloader-modules.ps1 -TimeoutSeconds 900
powershell -ExecutionPolicy Bypass -File launcher/build-runtime-candidate.ps1 -CandidateRoot <受控候选目录> -BuilderId <本机已登记的BuilderId>
```

BuilderId 必须取现役登记，不能随便填或绕过构建环境检查。核对三包 `scripts/asLoader.swf`、`scripts/asLoaderShared.swf`、`scripts/asLoaderLogic.swf` 均 fresh Compiler 0/0、function-size/类归属/跨模块继承门通过；publish 无 trace 属现役行为，不据此失败。

运行包必须同时带候选 Host、完整 Web 模块、五份权威输入（arena_config、meta_teams、arena_factions、arena_calibrated_rosters、units）、merc 真源/运行时解析和新三包。按现役 prepare/validate-launcher-release-policy 与候选 producer 对账，保存 sourceDigest/build identity/payload closure；不要从 source working tree 随手复制部分文件到正式 launcher。
本单只授权候选构建与验收。正式 runtime promotion、每日包发布和覆盖玩家运行目录另行授权。

## 4. 少量承重旅程

| 旅程 | 输入 / 通过标准 |
|---|---|
| 段位 10 24 体 | 证据包 `host-final/host-preview-rank10-24.json` 来自真实 Host seed=37、全解锁减“敌人-拼命之王”“敌人-方舟兽王”；保留生产标定目录。云端已证该源状态自然生成 24。实际原生必须核对成员/参数/顺序、首批 12、活体降到 6 才补刷、最终全 24 后才可判胜，押金一次。不能拿 dummy attach 的 70 项替代素材加载。 |
| 段位 9 非标定 | `host-preview-24.json` 的固定 seed=127 是完整真实源另一例，确认不依赖标定绕过通用生成。 |
| 纯佣兵 | 预览姓名/装备/等级与战斗一致；普通 reuse 与耗尽刷新各一次；缓存失效不能重抽后暗中入场。 |
| mixed / hidden | 一个真实 mixed 成员序列；隐藏只展示一个保密占位，入场完整，日志无全量隐藏阵容。 |
| 精确标定 | 同 seed=37 补齐两个 Boss 解锁后回到标定优先；标定成员保序，不额外填满 32。 |
| 堕落 / 爬升 / custom PVE | 默认势力空已知集仍可用、特殊单波上限保持；爬升逐波与奖池不改；PVE 零押金/零奖励并禁敌人收益。 |
| 失败 / 生命周期 | 预载前后任一成员失效整单无收费；late A 不清 B；timeout/断线同 callId 不二次入场；custom PVE 同样保留未知写。 |
| 生成失败 / 退场 | false 不吞成员且至多三次；throw 不重试；暂停时仍有待刷并冻判胜；走现役撤退/回基地后可新开局。已提交对局不自动退款。 |

真实入口沿既有 E2E，原档只读复制；可按分支拆少量批次：

```powershell
node tools/workbench-live-e2e/arena-live-e2e.js --candidate-root <受控候选目录> --allow-read-only-live-seed --scenario merc
node tools/workbench-live-e2e/arena-live-e2e.js --candidate-root <受控候选目录> --allow-read-only-live-seed --scenario uncalibrated --rank 10 --expected-total 24
```

其余 scenario 为 `monster/mixed/calibrated/hidden`。选择器确定性选择**当前批实际存在的成功计划**，不会回退到第一张卡；若隔离存档没有所需解锁或当批没有指定计划，返回 precondition 失败并记录，不能随机重抽直到“看起来通过”。seed=37/127 是 portable 注入参数，不是正式 Host 可由 Web 覆写的随机种子；不允许将 Host 测试 fixture 的 success 回包注入真实入口冒充成功。精确样本的原生资源验收与正常入口证据分别归档，缺一项仍待验。

当前脚本在正向入场响应后会关闭候选进程，只证明标准入口，不观察整场战斗。24 体实际素材与补刷旅程应在保持运行的候选实例中单独验收；focused 70 项的 attach 双件也不能替代它。正式 UI 的全批 preview 与 portable 单卡 preview 消费随机数的顺序不同；本轮没有交付可从命令行固定 seed=37/127 的生产入口。若现场不能取得所需已就绪计划，先登记此输入接线缺口，完成原生资源夹具或受控候选接线后再验，不以“再抽几次”或修改正式目录代替。该接线及既有门禁修复时间单列，一小时是输入齐备后的验收目标。

需要固定原生样本时，最小后续接线位置是 `Program.cs` 的 ArenaTask 构造/socket 绑定与已有 `AgentHarnessPolicy/AgentHarnessController` 隔离候选准备层：复用真实 `ArenaTask` 的内部随机源 DI，实际 AS2 snapshot→目标卡 preview→canonical enter，真实回包替换 portable 协议夹具。该入口目前尚未实施；不要把 book debug 的候选限制当作已有 Arena 功能。正常 Web 批量入口仍单独验证。

完整补刷观察用现役 `_root.角斗场roster状态` 的 `阵容.length/待刷索引/已生成数/生成受阻`、当前活体数与 `WaveSpawner.instance.finishRequirement` 对账；现役 AgentHarness `world_snapshot` 尚未投影这些累计值。后续自动验收只需在隔离槽只读 snapshot 补这些字段，并在 E2E 的 `provePositiveEnter` 与 `shutdownRuntime` 之间观察完成，不能注入任意 roster 或复用标定 worker 代签标准链。

如能取得玩家 r7 完整包，另外核对 Host/Web/meta/SWF/units/merc 身份，复测原图；没有原包继续使用隔离代表性档，不改真实玩家 killStats 或存档。

## 收尾、回退与关闭

回填候选实际 SHA/tree、三包/Host/data 哈希、通过计数、失败原日志、真实 24 体画面与生成/判胜计数、金币与 reuse/库存前后对账。不得在进入 unknown 后直接刷新来补第二次操作。

回退按整个候选提交及完整旧运行包回退，先结束或收束在途入场；不拆 Host/Web/AS2 协议回退。无存档 schema 迁移。

只有基线门禁已有明确处置、真实标准入口复验、24 体替补、经济/库存/退出重入均通过，才能把 Draft 提升为可合并并讨论关闭 #520。保留 bug 和 flash-required；云端不提前关闭，也不自动挂 runtime-release。
