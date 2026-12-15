# Issue 看板运营合同

**文档角色**：GitHub Projects 施工跟踪体系的 canonical 合同——字段、label、Epic 清单、卡片模板与运营规则的唯一真源。
**最后核对代码基线**：commit `fa11d55524`（2026-11-15；补充环境分流互斥标签与批量收口口径）。
**看板入口**：[CFN 施工调度](https://github.com/orgs/FlashNightModReborn/projects/1)（org Project #1，已 link 本仓库）。

## 0. 净收益声明（治理要求）

本流程消除的决策不确定性：「哪些工作做了一半」「每条线推进到哪」「下一步该干什么」——此前只能靠重读 docs/ 考古回答（一次全量普查约消耗一次主配额额度）。为何不能自动化：Epic 边界裁决、验收凭证判定、授权批示都是人类判断。净收益：状态索引常数时间可查；维护动作被硬性压缩（见 §5 成本控制）。若一个月后维护负担超过收益，按 §5 自我拆除条款降级为单文档台账。

## 1. 权威边界

- 业务与施工状态以仓内 `docs/`、`agentsDoc/` 为准；运行身份与发布闭包以源码、manifest、consensus 等机器真源为准。GitHub 侧只做调度指针，不复制正文。
- 授权先于计划：卡片不授予权限，只引用既有授权；已获授权的流程按原授权执行，不要求卡内重复批示。
- 卡按目标状态由对应证据移动：机器门输出可把机器门卡移到完成、把含人验的卡移到待验收；人类验收回执才能把卡移到完成；决策批示才能解除 Blocker=decision。证据类型之间不互相代签。

## 2. 结构

- **label**（6 自建 + 复用 `bug`）：`epic`（长期契约/常驻邮箱）、`sub-epic`（例外才建）、`perf`、`runtime-release`（完成条件含正式 runtime 发布；仅触及 C# 源码不触发，native source-ahead 合法，平时本地验证、攒批走发布列车）、`flash-required`（当前剩余开发需占用本机唯一 Flash CS6 编译 `.as`/XFL 或运行 TestLoader，单台 Windows 开发机并发上限 = 1；纯改 XML/Web 或已完成编译仅待实机验收的卡不贴）、`linux-dev`（当前剩余工作为文档/对账评估、XML/JSON 数值文案、离线脚本或纯 Web 局部改动，可派云端 bot / chatbox / macOS 独立完成，不占 Windows/CS6 算力；**与 `flash-required`、`runtime-release` 严格互斥**，云端阶段收口转本机验收后移除）。
- **Status**：Inbox / Ready / 施工中 / Blocked / 待验收 / 完成。
- **自定义字段**：`Domain`（工程/玩法系统/数值标定/关卡任务/剧情文案/美术资产/音频；跨界按验收难点归一个值，不为分类拆卡）；`Blocker`（quota/hardware/field/art/decision/timing）；`验收方式`（机器门/需人类验收/机器门+人验/决策裁决）。
- **视图**：调度台（按 Status 分组）、按域（按 Domain 分组）、虫（label:bug）、性能（label:perf）、现场复验（Blocker=field）、列车队列（label:runtime-release）、CS6 单槽队列（label:flash-required）、轻量离机池（label:linux-dev）。
- **关闭路径**：验收完成 = 满足全部完成条件；退出（取消/重复/被替代/不再计划）= close as not planned 归档，不计入交付；Projects 自动化配置须区分关闭原因。

## 3. Epic 清单（12 个）

目标型：#19 AS2 UI 全面迁移（含 sub-epic 玩家信息界面 #29）、#20 跨平台与更新器。已结项的目标型 Epic 为 [#173 特殊位移合法性与落地生命周期治理](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/173)。
常驻型：#21 支线剧情与新玩法、#22 战斗手感与搓招、#23 装备武器与数值、#24 美术资产管线、#25 现场复验与已知问题、#26 治理与腐败清理、#27 数据权威东迁、#28 基建工具链与系统可靠性、[#109 战斗表现原生迁移与白名单接管](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/109)。

#109 的长期规则归[战斗表现迁移契约](combat-presentation-migration.md)，批次与验收归[路线图](../docs/战斗表现迁移-路线图与验收-2026-09-22.md)；允许 AS2/原生长期混合，不因首批交付而关闭常驻 Epic。

边界裁决规则（回测划定，不再每次重议）：
- E19↔E25：迁移包内的复验尾巴留 #19；脱离迁移上下文的历史尾巴进 #25。
- E19↔E27：按主交付物——界面归 #19（权威随迁是子项），权威/协议本身归 #27。
- E27↔E28：改变权威住所 → #27；现有架构内的可靠性加固 → #28。
- 平台+活动双线分开建卡：平台归 #28，活动归对应业务 Epic。
- #109 承接战斗表现显示接管及天气粒子对共享底座的首批复用；UI 面板归 #19，通用美术工具归 #24，合成/输入基础设施归 #28，战斗玩法归 #22/#23，游戏数据权威迁移归 #27。跨域按主交付物建一张卡，其他位置链接。

- #173 已完成冻结范围内的特殊位移治理与正式入口实机复验。#172、#170、#158 各按原卡验收，#25 保留现场索引，#22、#167、#56 保留既有关联。维护归属和已接受的长路径并发代价见[专项计划](../docs/特殊位移安全治理-专项施工与验收计划-2026-10-26.md)，动作与资源身份见[正式入口记录](../docs/reports/issue173-standard-entry-2026-11-24.md)。

实现约定：层级用原生 sub-issue；真实阻塞用原生 blocked-by；分类关联用 Domain 或普通链接；不为同一任务重复建卡。父议题 100 子议题上限接近时按交付批次建 Sub-Epic 承接，不提前铺空目录。

## 4. 卡片模板

**模板 A·机器施工卡（默认）**：目标（含验收口径）/ 权威文档（仓内路径）/ 授权依据（引用既有授权，不新授）/ 本次范围 / 验证门（链接 testing-guide 适用章节 + 本卡新增条件，不照抄计数，关闭时附本轮结果）/ 禁区（不删编译锁与 scratch 备份；`.as` 保持 UTF-8 BOM；未知写不盲重放、不用 UI 投影/关窗/换会话解除未知写锁；marker 不当作编译成功证据；只用真实 Flash CS6 GUI 编译不手工改 SWF；不混入 AS3/JavaScript 假定；涉持久写先读对应权威与恢复合同）/ 关闭凭证。

涉及 UI 迁移或权威切流的模板 A 工单，完成证据引用[迁移完成定义](as2-web-panel-migration.md#migration-completion)。

**模板 B·列车卡**（= A + 发布段；仅当完成条件含正式 runtime 发布时打 `runtime-release`）：发布段按 `docs/runtime-build-reproducibility.md#release-protocol` 现行协议执行（冻结 immutable source commit/tag/request → 双 faultDomain 对同一冻结树独立生产并达成同一 build identity/payload closure 共识 → strict v2 production policy receipt 全项通过 → 唯一 promotion writer → CI 事后 Audit）；授权状态以既有授权记录为准。

**模板 C·人工验收卡**：验收对象／环境／身份（候选运行/正式 runtime/素材评审）/ 验收旅程 / 判定标准 / 回执格式（验收人+日期+机器+结果+证据）/ 前置依赖。回执只证明所验范围；批量窗口回执逐项标明通过/失败/未测与卡号，一条总体好评不得关闭整批。验收方式=决策裁决的卡不用模板 C，完工证据 = 裁决文档 + 批示评论。

## 5. 运营规则

1. 提交说明中文 + 回归提示；普通提交用 `Refs #N` 引用，仅全部完成条件满足的提交才用 `Closes #N`。
2. Ready 是候选队列（≈5 张），不代表并发能力；实际并发受共享文件闭包、CS6 单实例互斥锁（同机同时至多 1 张 `flash-required`）、发布列车攒批（`runtime-release`）约束，轻量离机池（`linux-dev`）分流至云端/chatbox/macOS，已编译或已发布仅待人验的卡不挂施工环境标。
3. Blocked：等仓内某卡用 blocked-by，其他原因填 Blocker；全部解除才回 Ready。
4. Epic checklist 只放卡链接，不复制内容；仓内文档状态更新是完工动作的一部分。
5. 散卡：不成批的 bug/体验增强带 label/Domain 直接落板；某主题 ≥3 张相关卡才考虑配常驻 Epic，不预建。
6. 目标型 Epic 关闭前补"领土归属"一节再关闭。
7. 仓外项目默认不入板，确需跟踪用散卡 + Blocker=timing。
8. 按需核对：建卡不做全量前置审计，候选落 Inbox；转 Ready 前由派工者点查当时状态（点查不是审计）。验证门按[测试选择矩阵](testing-guide.md#select)与命中专题选择。
9. 退出路径见 §2 关闭路径。
10. 获授权收口时，逐卡读回 issue 关闭原因、Project 最终状态与归档结果；本任务临时树和沙盒的归档、注销及回收见 [授权收口操作](../.agents/skills/cfn-authorized-release-closeout/SKILL.md)。

## 6. 成本控制（防自我繁殖）

- 视图两周未用即隐藏（不删除）；核心字段一次定型后不增删，多余则忽略。
- 每月凭体感回顾：维护负担明显超过收益则降级为单文档台账，不硬撑。
- 维护劳动优先派另一份额度的执行端（如 swe2）；主控复核仍有成本——能由脚本判定的状态一律用脚本/gh，不交给模型重新判断。
- 人验攒到固定窗口批量进行：多卡合并为一份验收旅程清单，测试员只对清单回执（一条评论可 Refs 多卡），不逐卡操作 GitHub；维护者按回执批量移卡。

## 7. 来源证据

历史结构回测包含 ADR/非 ADR 扫描、提交聚类、验证与补盲；临时输出不作当前入口。现役验证依据见[测试选择矩阵](testing-guide.md#select)，历史调查不产生新义务。
