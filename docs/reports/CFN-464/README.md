# CFN-464-PRO-R0R6 云端候选交付

## 2026-12-18 主线实机验收

维护者在主线合流后实测，认可当前刷怪观感，同意发布并按此范围完成 #464。下方的 Draft 结论记录云端交付当时的状态。

- 主线 4b4ebcab61 已合入 #473，并保留上游载具投送逻辑。摇滚公园三姐妹战的玩家入场 X 从 1114 改为 400，三处固定刷怪坐标不变。吉他手仍可能在画面右缘出现，本次接受这一表现。
- 冻结基线与合流前候选共采集五个场景、26 对实机截图。合流后重新编译 CS6 三包并复核源码与刷怪审计，人工实测结论单独记录。
- 回归时留意三姐妹首刷间距、伴舞入场方向、修理大学普通与最右站位的波次推进，以及 CF6 固定点出生。隔离验收使用的清场、回血辅助不在正常游戏入口启用。

## 云端候选交付原始记录

**结论：空间底座、受治理审计门和源回归已落地；保留 Draft，不具备关单条件。**
`preplaced` 按阈值触发 A，再依据旧素材暂停反例自动降级 A→B。摇滚公园只落一处入口间距改动，**可见凭空出生仍是已知未解决项**。
本轮没有访问 Windows、编译或运行 Flash、修改 XFL/FLA/SWF、操作真实存档或发布正式 runtime。

## 1. 身份与授权

| 身份 | 值 |
|---|---|
| 冻结远端 `main` commit | `090146ec153209ebb09f4f8e026ba5a710e90b82` |
| 冻结 tree | `879e636c748d3802fc55ea0617b6f785e0c62f7f` |
| 已测试候选代码 commit | `b43af14d253aac2d30068f6b345e355c53bd7b3b` |
| 已测试候选代码 tree | `1be06007fa18c221a21659fc407581b3e40757cd` |
| 分支 | `codex/cfn-464-pro-r0r6` |
| 主工单 | [#464 / CFN-464-PRO-R0R6](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/464#issuecomment-7810340324) |
| 唯一领单评论 | [7810407056](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/464#issuecomment-7810407056) |

上表绑定全部候选代码、配置和本地测试入口；随后仅增加本报告/机器回执的提交，其最终 head/tree 记录在 PR 和唯一交付评论中。
同一个 Git tree 无法把自身 hash 写进自身；不能用上一版 hash 假称最终报告提交的身份。
本机 CLI 没有 GitHub 写凭证，按授权改用连接的 GitHub Git Data API：以完整父 tree 为 base，逐逻辑提交构造新 tree，每次与本地 `git write-tree` 的完整 tree SHA 相等后才更新候选 ref。见 [发布一致性回执](publication.json)。没有改写 `main`。

领取前已完整读取 Issue 原文及群讨论、主工单、根 `AGENTS.md`，并命中 AS2 反幻觉、加载时序、数据归属、测试、AgentHarness、人类注意力、文档与工作树规范。
候选直接继承冻结 `main`；未使用 #462 / PR #472 / `4cdbbed90d`。
与 `f9e45dbd877bdc9f35c9c5e9a0b9c3e86b5a60de` 的源码树直接对比显示，相关新增变化包括 `WastelandRecruitService`、其规则测试、模块归属及发布脚本；WaveSpawner/Wheel/Ledger/相机没有在此区间被替换。全部施工使用冻结 main 的现役版本，不移植旧补丁。

## 2. R0–R6 实际落点

| 阶段 | 实际结果 | 证据边界 |
|---|---|---|
| R0 | 全部 241 XML、221 GameStage、1013 子图及 5 份现役书籍定义重扫；分支、难度、可达性、输入 hash、四类风险与 Fixed158 台账 | 静态几何/来源分析；独立 `.as` 全扫，资产内联另有明确覆盖范围 |
| R1 | 只读实时视口；三类消费语义；48 同构子图 / 保守 boss 子集 8，触发 A 后有反例降级 B | 没有声称 `<5`，没有新建预放置状态机 |
| R2 | `K≤8` 有限选点、实时 X/Z 排斥、合法行走带/Mover 校验、显式侧偏好、front 朝向、门偏移回中心 | 极端全候选非法是明确配置失败；没有空间等待队列 |
| R3 | JSON/CSV、离线 HTML/SVG、精确指纹例外、`--check` 与坏样例注入 | 历史例外是冻结债务，均非原生安全认证 |
| R4 | 摇滚公园 sub4 `PlayerX:1114→400`，同步配置规范；其余只入候选台账 | **仅降低贴脸风险，视觉闪现未闭合** |
| R5 | 一键云端检查、真实 AS2 源执行、Fixed158 精确锚点、tracked 原生 TestLoader | Node 不是 AVM1，原生套件尚未编译/执行 |
| R6 | 独立候选分支、Draft PR、本报告、精确本地交接、隔离采样与单页对比脚本 | 书中原生对白受现役 Harness 权限边界限制；精确渲染帧也待原生证据 |

## 3. 为什么 A→B，而不是假装 PlayerX 已解决演出

R1 口径为现役索引/直载、阻塞 Start、首波敌对显式 singleton、Delay≤1000ms、初始 1024/scale1/朝右视口可见。分支去重后是 **48 个子图**；只保留 boss HUD 且无登场动画的更窄子集仍有 **8 个**。
逐项判定在 [候选台账](../../stage-spawn-visibility-candidates.md)，参考视口反例与输入身份在 [空间摘要](spatial-audit-summary.json)。

不能安全预放置的明确反例：

- `flashswf/arts/things3/LIBRARY/敌人-摇滚公园少女.xml`，冻结版本约 228–264 行：原生 `onClipEvent(enterFrame)` 只检查子片当前帧和攻击条件，可直接 `play()` 并调用父单位 `状态改变`；没有 `_root.暂停` 门。
- 御姐/萝莉同类元件也有独立 enterFrame/时间轴攻击路径。`scripts/逻辑/单位函数/单位函数_lsy_敌人模板迁移.as` 的 `状态改变` 直接 `gotoAndStop`，不能把设置暂停标志等同于冻结该路径。
- #452 冻结的是波次提交和有效帧消费；`PauseManager` 管理暂停权威和 claim，不自动停止所有旧嵌套 MovieClip 的事件/时间轴。

因此“对白前 attach 到 gameworld，再等待正式票据”的方案会使实际身体先于有效冻结和配额接管存活。要承诺完全不动、不攻击，需要扩展素材或多套行为路径；本单零 XFL/全仓 AI 约束下按工单自动降级。没有用另一层 pause、全局 `spawnCombatGraceFrames` 或临时 detach/隐藏身体掩盖问题。

### 摇滚公园最小配置与未闭合证据

只改 sub4 PlayerX；PlayerY=561、三姐妹坐标、两出生点、舞台、灯光、装备箱和 `movie_gk_15_5.swf` 不变。

| 演员 | 固定 (x,z) | 原 `|dx|` / `|dy|` / 欧氏距离 | 候选 `|dx|` / `|dy|` / 欧氏距离 |
|---|---|---|---|
| 吉他 | (1007,434) | 107 / 127 / 166.07 | 607 / 127 / 620.14 |
| 键盘 | (1200,437) | 86 / 124 / 150.90 | 800 / 124 / 809.55 |
| 主唱 | (1105,452) | 9 / 109 / 109.37 | 705 / 109 / 713.38 |

选 400 也保留距狗出口 `(50,490)` 约 357px 的初始间隔，未把玩家挪到另一处近距离出口。
sub0–3 的 Point/动态通道进入同一审计与 resolver 回归，没有连带重排。

**PlayerX-only 不可能满足所有参考视口的隐藏要求。** 地图宽 2120；1024/scale1 的最左视口仍覆盖 x1007，1366/scale1 甚至能看到全部三姐妹。源执行明确断言了这个残留，未把它做成“视觉通过”。同一事件改成提前 Enemy 生成也会绕开普通 WaveSpawnLedger 并撞到上述暂停反例，未采用。
后续需在合法出现方式/素材冻结能力中选定一条真正能闭环的演出路线；本候选不能据此关闭 #464。

## 4. 引擎改动及保留的合同

`HorizontalScroller.getWorldViewport(out)` 读取真实写回坐标、现役尺寸/缩放和世界身份，返回 `available/left/right/top/bottom/scale/followingPlayer`。未绑定、首姿态未提交、DETACHED 或身份失效返回不可用；新 focus 尚未写回也不误报仍跟随玩家。查询不创建相机、不推进相机、不消费 focus。

`SpawnPlacementResolver` 在出生冷路径复用输出对象与两个静态候选数组：左右各三个深度、内部远深度点、实时玩家合法站立点，共最多 8 次 Mover 判定。安全排斥是 `|dx|<160 && |dZ|<64`；镜头切离玩家不改变这项真实玩家约束。可隐藏且安全时保留原左右约 1:2 偏好及一次纵深 RNG 样本；不能隐藏时选择合法较远位置。显式 left/right 仅在本侧无合法点或贴脸且对侧安全时降级。

普通动态波次在 `reserve` 前完成解析；全部候选非法或门坐标非有限时报告具体 `placement:*` 配置失败，不产生永久重试、重复开门或 `birth_not_committed` 误分类。门户 Bias 保留旧“两轴同时启用”语义，有限偏移失败回作者中心；中心受阻明确记录 `point_center_blocked`，不跨图搬门。

显式 x/y 与 Cf6SoldierRoster 返回的 slot.x/y 跳过 resolver；`cf6BirthX/Z`、固定身份和参数朝向原样保留。只给没有显式方向的 front 校正面向玩家。没有修改 Wheel、Ledger、PauseManager、Cf6SoldierActions/Signals/Roster 或 CF6 两本配置；云端门禁对这些文件逐字节比较冻结基线。

生产源码改动为相机、WaveSpawner、新 Resolver、模块归属及正常生成的 shared roots/两个排除清单。原生测试类、驱动脚本和审计是其余交付面。三份生产 `.as` 均有单份 BOM、源码小于 32KiB；源码大小不替代 CS6 产物/编译限制验证。

## 5. 审计与例外治理

没有引用过期 2026-10-21 报告的数值。当前重扫为 8278 个 XML Enemy 来源、11555 个含分支/锚点/席位的空间记录；front 为 33 来源、11 XML、书籍 0。
高危来源/分支/类别项由 385 变为 383，减少来自 nominal 初始视口中的键盘/主唱；这不是所有视口的演出修复。吉他仍命中的候选空间指纹单独登记“未解决”，没有白名单整份文件。

CF6 两本 runtime 各 21 图（TUTORIAL+A01–A20），A22 已不再单列；Fixed158 身份/席位均为 158。两个当前运行定义各有一处 A17 原作显式点的 boundary_ring 记录，本单保留原值。没有将普通增援推广到界外墙环。

- [候选逐项台账](../../stage-spawn-visibility-candidates.md)：48 同构子图、历史高危分组、生产旁路及各项保留理由。
- [空间输入/统计摘要](spatial-audit-summary.json)：冻结字节、候选输入、执行工具身份与精确 CF6 坐标摘要。
- [离线精选审查页](spatial-review.html)：五场景 SVG；全部场景的 HTML/SVG、JSON、CSV由命令输出到指定目录。
- [精确例外](../../../data/stages/spawn-visibility-exceptions.json)：原因、类别、审阅状态和空间指纹；新增/改动高危项必须重新过门。

独立 `.as` 全仓扫描识别 23 处现役直接加载调用，保持召唤、换形、主角、佣兵、演出、作弊和标定各自合同。资产内联另外只读取证，未把海量未读取 XFL XML 宣称全扫；详见 [内联覆盖证据](INLINE_SPAWN_EVIDENCE.md)及台账。重复的内联/抽取 AS 源链不加算成独立机制。

## 6. 云端验证与原生边界

一键重跑（输出目录可以在仓外）：

```bash
python -X utf8 -B tools/cfn-464/run-cloud-checks.py --output /tmp/cfn464-cloud --jobs 3
```

该入口先 `--check-projects`，通过后才允许正常生成器准备 ignored tmp 编译路径，再 `--check`，不能用“自动修复 tracked 派生物”掩盖校验失败。每项有独立日志、退出码、超时和 SHA-256；全量证据留输出目录。

| 验证 | 云端结果 |
|---|---|
| 冻结/候选全仓审计 `--check` | 通过；未知新增高危=0，历史债务显式冻结 |
| 注入坏数据的审计单测 | 13 项通过 |
| 原容量数据校验 / parser 单测 | 241 XML / 12 项通过 |
| 新位置/相机/Fixed158 源执行 | 1252 断言、10 组通过 |
| 纵深分布/RNG 消费源执行 | 43 断言、3 组通过 |
| 既有波次事务源回归 | 50 断言通过 |
| 既有容量/生命周期源回归 | 97 断言通过 |
| `validate_materialized` / Fixed158 测试 | 158 席校验通过 / 17 项通过 |
| collapsed-frame、asLoader 全量/项目校验 | 通过；无缺源码阻断 |
| 新增/修改 AS2 BOM、32KiB 源码预算、禁止资产 delta | 通过 |
| 原生采样驱动离线边界测试 | 26 项通过；未运行 Windows |

Node 测试执行真实 HorizontalScroller、WaveSpawner、Wheel、Ledger、Resolver、Roster 等方法；MovieClip/原生 hitTest、传输、显示和部分外部服务是明确端口。它验证提交/取消/配额/坐标逻辑，不能证明 native enterFrame 时序、实际碰撞体和最终画面。
`SpawnPlacementTest` 为 tracked 原生 50 断言 suite，当前状态是**源码已交付，compiled=false、candidate_executed=false**。精确本地命令见交接。

## 7. 原生发布闭包与接手

候选 Flash 发布闭包仅：

1. `scripts/asLoader.swf`
2. `scripts/asLoaderShared.swf`
3. `scripts/asLoaderLogic.swf`
4. `data/stages/基地车库/摇滚公园.xml`

**0 独立美术 SWF、0 XFL/FLA 改动。** 新 Resolver 属 shared 模块，仍由现役 `scripts/publish-asloader-modules.ps1` 成套构建三包。审计 JSON、README 和测试工具属于开发交付，不是额外 runtime 文件。

[NATIVE_HANDOFF.md](NATIVE_HANDOFF.md) 包含 BOM/生成器门、上述闭包、8 个按影响面选定的原生 focused runner、隔离槽准备、候选身份核对及采样/对比命令。
采样器观察实际出生和游戏帧，捕获本次 Core PID/可执行路径/创建时间绑定的原生窗口；不用 WebView 图冒充游戏图。它会报告帧包络/时差、缺少节点和空白图，最终单页给维护者看图。

现役 Harness 有两个真实能力边界：书中 `bookrun_*` 虽有 AS2 exact-origin 校验，Host 原生对白推进仍只接受绑定的 `cf7_agent_*`；native dialogue v2 的 AS2 index 也不是 Host 当前播放句。已有 API没有渲染栅栏/逐渲染帧步进。脚本和交接对此保留阻断/被动交接及缺帧标记，不能假称五场景已自动跑通、最后一句已定位或首帧精确抓到。需要本地 Agent 在已有授权的原生 UI 工具可用时完成普通对白操作；没有该工具时保留阻断，不扩 Host 权限。

本轮无需用户再裁决常规实现。真正待收口的是三姐妹的合法出现方式，以及本地 CS6/原生采样证据；当前已知可见出生问题不应转述成“只差人眼确认”。

## 8. 回滚与关闭条件

本单未合并/发布，回滚候选只需在**自己的干净检出**切回冻结 commit；有他人修改时先按仓库工作树规范隔离，禁止 reset/clean 覆盖。

```bash
git switch --detach 090146ec153209ebb09f4f8e026ba5a710e90b82
```

如果本地已编译了候选三包，应从该冻结源码重新走三包发布脚本恢复本地候选，不从其它目录凑旧 SWF，也不操作正式 runtime。存档只允许隔离槽及其经 exact-origin 证明的本次派生物。

关闭 #464 至少还需要：本轮新鲜 CS6 Compiler 0/0 与 8 个原生 suite；Fixed158/配额/暂停无回归；代表场景单页截图有效；**摇滚公园可见凭空出生实际消失**。本 PR 不含自动关闭关键词，交付评论不关闭 Issue。
