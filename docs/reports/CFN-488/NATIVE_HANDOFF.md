# CFN-488 原生验收接手单

**本页记录云端交接时的计划。后续本机结果以 [LOCAL_RESULTS.md](LOCAL_RESULTS.md) 为准。**
在获得授权的 Windows 环境、独立候选目录、自有隔离槽执行。本云未连接开发机、未读取真实玩家槽位。
分支 `codex/cfn-488-growth-lifecycle-pro-r0r6`；确切候选 commit/tree 由 PR 与交付 receipt 读回。
不要把文档中的冻结 main SHA 当候选运行身份。

## 1. 构建闭包

| 模块 | 现役 XFL / 输出 | 本次命中 |
|---|---|---|
| resident | `scripts/asLoaderBootstrap/asLoaderBootstrap.xfl` → `scripts/asLoader.swf` | SaveManager 实现；shared 依赖按模块 catalog 连接 |
| shared | `scripts/asLoaderShared/asLoaderShared.xfl` → `scripts/asLoaderShared.swf` | 新 PlayerGrowthRules、BookRun、SceneManager/PlayerSceneLifecycle、协调器、SaveSnapshotSchema 与 SettingsCanonical/Schema |
| boot | `scripts/asLoader/asLoader.xfl` → `scripts/asLoaderLogic.swf` | 经验脚本、默认设置、主动战技 SP、场景加载入口、Task/Gym/Settings 服务等各自所属闭包 |
| Host | `launcher/build.ps1` 的隔离 CandidateRoot | SettingsCanonical/SettingsTask/response、SaveFieldLayering、Native HUD XP 百分比/tooltip |
| Web | 随候选配套的 `launcher/web/modules/settings-panel.js`、`settings-runtime.js` | 偏好/有效策略/代价说明，旧能力快照不虚构新可写项 |
| 主 XFL/其他独立 UI SWF | 本次未修改这些源码 | 不要求为已退役 Flash HUD/设置/奖励 UI 复活 fallback 或全量重编 |

具体类归属以 `tools/asloader-modules.json` 和生成 manifest 为准，不根据旧文档的单 asLoader 名字推断。
云端阶段没有提交任何新 SWF/EXE。PR首轮ownership已确证：现有 `scripts/asLoaderShared.swf` 缺少新增的 `org.flashNight.arki.unit.PlayerGrowthRules`。
这项红门是本次源码/产物不同步，不能归为旧基线失败。须完成以下真实三包编译后再跑ownership、继承顺序及尺寸检查，不得删catalog或绕过守卫。
Windows CI可提供C#编译/单元回归证据，但不代签CS6、FP20、真实SOL和Host/WebView2游戏旅程；其最终结果另见PR与交付CI补充。

```powershell
git status --short
git rev-parse HEAD
git rev-parse 'HEAD^{tree}'
python tools/cfn488/run-cloud.py --output tmp/cfn488-local-cloud
powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File scripts/publish-asloader-modules.ps1 -ForceFull
```

三包通过既有机器锁、scratch/宿主协议和 fresh compiler **0 error / 0 warning** 读取产物身份后才进入玩法验收。
禁止手改 SWF、复用旧编译日志、混用新旧三包或覆盖正式 runtime。
开发候选通过 `powershell -NoProfile -ExecutionPolicy Bypass -File automation/dev.ps1 -BuildOnly` 构建，再用 `-Status` 读取精确路径、身份和闭包。开发机验证不需要启动正式发布流程。避免在构建期间修改设置生成器等 Host 构建输入。

## 2. 约60分钟优先顺序

以下是已有工具链与依赖就绪后的**人工注意力预算**。编译/完整自动回归可无人值守排队；
若工具链修复或排队超过预算，保留未验项，不删断言、不降低 CS6 门槛。

| 分钟 | 工作 | 通过条件 |
|---|---|---|
| 0–10 | 核对候选 SHA/tree、隔离槽、三包与 Host 身份；启动 focused suites | fresh 0/0，产物散列与本次构建 manifest 相符，无来源不明混包 |
| 10–20 | SaveManager、Cf6LevelCap 与 Settings focused | 合法 XP 往返不变；坏数值拒绝；Cf6LevelCap 精确66/66；旧收据不能冒确认新设置 |
| 20–35 | 普通战斗带四种报告技能跨级 | 即时默认仍按原完整重建；transition 保留实际 Lv/SP、manager/dispatcher/body、剩余时长和资源 |
| 35–45 | 保存退出→重开→成功过图；跨多级对账 | 待成长 XP 保留，成功边界只发一次自然 SP；新体一次初始化，没有补一次升级回血 |
| 45–53 | 拒绝/取消、连点、死亡/复活、中途恢复 | 预检不发奖，重复无额外 SP/恢复；死者不复活，原地/中途恢复不当过图；旧 context 回调无效 |
| 53–60 | CF6/招募或挑战代表场景、设置/HUD与原档隔离 | 特殊模式即时/cap正确；新旧设置提示正确；XP百分比只裁显示；退出临时档原档不污染 |

## 3. 可脚本化的优先门

各 runner 自带 TestLoader scratch、编译归属、读取门与恢复协议；不要同时启动多个 CS6 runner。

```powershell
powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File scripts/run-save-storage-tests.ps1
powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File scripts/run-cf6-level-cap-tests.ps1
powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File scripts/run-resource-transfer-tests.ps1
powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File scripts/run-player-stat-refresh-tests.ps1
powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File scripts/run-character-build-tests.ps1
powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File scripts/run-settings-tests.ps1
powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File scripts/run-settings-components-tests.ps1
powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File tools/run-focus-sol-recheck.ps1 -Phase integration -Canonical
node tools/run-settings-panel-visual-harness.js --screenshot-dir tmp/cfn488-settings-visual
```

新增 Native 保存用例已放入现役 SaveManagerTest；新策略用例放入现役 Cf6LevelCapTest，runner 不接受少于66。
Host 新用例覆盖修复 tuple、两种新 canonical、旧14收据 Confirmed/Unknown 冷恢复，以及 XP 显示钳制与事实保留。
tooltip 的实际渲染与文字布局仍由本地 HUD 验收。
视觉 harness 每视口增加成长策略交互，云端没有可用浏览器，必须在本地 Edge 执行。

## 4. 人工对账卡（只在自有隔离槽）

使用 [Agent Harness](../../../tools/cf7-agent/README.md#agent-harness-mcp) 的 `isolated_candidate` 模式，在新建的 `cf7_agent_488_*` 槽工作。专用槽不能交给采用固定名单的 `unattended.js`。用 clone guard 记录非测试档基线，且仅在启动前向此次空闲克隆写入测试初值。保留种子，检查实际进程的 Core 路径、散列、候选身份、闭包和绑定槽，退出后复核保护清单。

在已绑定的测试槽调用 `worldSnapshot({includePlayer:true})`，读取 `growth` 内的等级、累计经验、SP、身价、经验区间以及角色、属性身体、BuffManager、dispatcher 和 Buff 实例 ID。只在同一进程中比较对象身份，跨进程比较游戏事实。
若本机没有可核验的隔离槽准入或运行身份，停在此项，不对未知当前槽执行调试写入。
用现役诊断读取 context/slot/world identity、actor body、BuffManager/dispatcher、HP/MP、XP/Lv/SP、保存结果；
诊断回读必须来自本次候选，不用截图标题或旧日志代替。

| Fixture | 初始/操作 | 断言 |
|---|---|---|
| A：存档溢出 | Lv40，XP40,000,000，SP=已记录余额 S；transition | 保存/重读 XP 仍40,000,000；单纯读档不发自然SP |
| A：战斗恢复 | 在普通中途战斗检查点恢复 A | 未实际成功清场前仍Lv40/SP=S；不因加载/恢复升42 |
| A：成功清场 | A 在普通战斗实际成功过门 | Lv42，XP40,000,000，SP=S+140；身价=基础身价值×42；重复回调保持不变。下一次击杀前 HUD 区间为 36,735,393 至 40,452,548 |
| A：冷读基地 | A 直接在基地新体出生 | 首次初始化前结算至42；不向旧/新 actor补旧升级治疗；与战斗恢复区别清楚 |
| B：阈值 | Lv40，XP=33,280,499/500/501 | 三个边界逐一保存重读；第一个不升级，其余按合法结算点升41 |
| C：临时初装 | Lee35/XP0，Cowboy40/XP0 | 读回不补XP、不降Lv；临时档退出原档独立 |
| D：cap | CF6 59→60，招募19→20；普通99→100 | 不越cap；既有合法累计XP不裁剪；自然/独立SP分开对账 |
| E：SP战技 | SP50，许可回调先消费30，再释放费用10战技 | 剩10，dirty早于本次资源扣款；不足/坏值/dirty拒绝无本次部分扣款 |

四种报告技能按真实生产释放路径施放，记录强度、剩余时长与归属；同时观察光刀狮子、光剑天秤、临时盾、击溃损失、装填中的代表状态。
transition 达阈值时应完全无成长重建；真正换装/过图仍清理旧实例。不得把测试期长驻 Buff 偷换成跨图永久 Buff。

拒绝/取消至少选一个现役可取消转场入口，额外验证 loot 未决、保存未知、连续过门与同槽重读的迟到回调。
故障注入在隔离 harness/明确测试入口执行，不中断真实玩家保存。未知保存只查询原操作，不能点击重发奖励来“重试”。

## 5. 超出60分钟仍须保留的门

按命中规范完成 Settings authority/model/storage/SOL 边界、完整 Host suite、RewardStash/Gym/CF6固定节点、
玩家手动输入与 KShop/相关面板浏览器回归。完整入口见 `agentsDoc/testing-details.md`，不要把 focused 代替全量命中门。
TS 修复工具依赖就绪后在 `tools/cf7-save-repair` 跑 `npm test` 与 `npm run typecheck`。

云端曾报两个属性探针缺少 CritResolver 端口。接手后补齐真实工厂和经脉材料要求，按本轮输出验证。Save API manifest 的历史偏差由基线与现有调用点分别比对。
文档守卫另有活跃记忆指向未跟踪旧笔记的既有断链，检查器/入口字节与冻结基线相同，保留原失败日志。
这不是已修复这些门的证明，原生接手不能把它们当绿色认证。

## 6. 签收、回退和关闭条件

保存候选 SHA/tree、三包/Host/Web散列、fresh编译结果、suite完整日志、上述fixture前后对账及异常场景记录。
经验守恒、成长精确一次、#448 单向生命周期三门均通过，且必要原生/设置混搭验证签收后，才由维护者另行决定合并/发布/关闭。

回退不能仅 `git revert` 后运行旧 reader。必须保留 XP reader 与固定 tuple 保护补丁，或先备份并在新版本隔离副本结算，
验证目标旧版的读回 XP/Lv/SP 和设置能力，再执行降级。已经被旧 reader 覆盖丢失且无备份的 XP 不可按等级猜补。
