# 双栏工作台历史收据

本页从工作台合同中迁出截至 2026 年 11 月的批次说明与验收记录。它们保留原先的冻结对象和证据范围，不授予当前权限，也不证明新基线已发布或通过实机验收。

来源：commit `258aa97299e0741fcced51186806e01fe788cdc7` 的 [workbench-ui-system.md](../../agentsDoc/workbench-ui-system.md#ui-core)。现役规则返回该文件。

## 双药剂组历史收据

**2026-08-28 双药剂组与八槽共享冷却**：`HUMAN_ACCEPTANCE_PASSED / promoted`；正式入口 identity/lifecycle 窄纵切达 `standard_entry_verified`，但未执行 Character Build 写、八槽切换、旧档迁移与重启读回，不称这些业务旅程 `standard_entry_verified`；完整边界见 [双药剂组 ADR](../双药剂组-八槽共享冷却-ADR-2026-08-27.md)。

## 库存转移历史收据

**2026-08-27 库存批量转移**：`HUMAN_ACCEPTANCE_PASSED / promoted`；正式入口只完成身份/生命周期窄纵切，未重跑库存写或写后重启读回，逐命令证据见发布记录。更早 2026-08-08 P4/P5 与 A1–A6 口径只保留为发布记录中的历史分层证据。

## 共享工作台合入前记录

**当前工作树增量（未发布）**：共享 `PanelTooltip` 已按本节收敛为 `simple-tooltip / dense-inspect / pinned-inspector` 三种宿主 profile，并新增真实 AS2 语料、DOM 排版矩阵与轨迹交互门；另已完成双栏工作台系列 P0–P3 纯 Web 体验打磨（共享壳瘦身、玩家术语净化、R0–R3 风险分级确认模型及 11 个工作台的排版/交互收敛）以及 P4 跨层能力扩展（合成面板显式 opt-in `useBattleBox` 战备箱扣料且默认关闭并排除锁区；独立 `view:"tuning"` 复用共享无头 `CharacterBuildSession` 开放左栏 `背包`/`已穿戴` 11 槽调制与 61 胸甲「机制」页签；战宠面板投影灵石与逐级费用并支持单事务原子批量升级；技能教师支持未学技能直学目标等级）。上述增量不外推为 Launcher runtime promotion、真实 Host/Flash 游戏 E2E 或 `standard_entry_verified`。

## 武器徽标旧候选范围

本节库存问题标记核对基线：commit `23ec828cd04c783c86abb016c1f080eb814d41ba` 加本轮源码候选；仅 Linux Node/Chromium 验证，未发布。

## Tooltip 历史语料与验证计数

真实输入约束由自动语料而非手写样例决定。`scripts/run-tooltip-corpus-audit.ps1` 事务化加载正式 `EquipmentConfig`、`ItemData`、105 个插件定义与 `TooltipComposer`；当前工作树得到 3652 条变体（1600 base、574 tier、1098 单插件宿主形态、279 三插件形态、101 条补充安装路径），105/105 个插件均至少有一条实际合法安装语料且 compose failure=0，正文字符 p50/p90/p99/max 为 102/208/369/692。这里不声称穷举插件排列的笛卡尔积：全部作者文本由基础物品覆盖，全部插件另有合法安装态，所有装备再有 1/3 插件堆叠形态；布局安全不依赖命中某个最长排列。`node launcher/perf/tooltip-audit/runner.js` 再以 3 视口 × 2 密度 × 4 个生产后缀测 87648 个 dense 物品实例和 396 个技能实例；当前越界、热点失守与 hit-test/profile 错误均为 0，106 个实例需要滚动，78286 次相邻格视觉覆盖由 dense 的非命中合同吸收。同一入口另以 3 个视口测 10956 个全语料 pinned 实例，15 次需要检视器自身滚动（外壳 max-height 按 overlay scale 折算后，小视口可用布局高度更大），越界与交互 profile 错误均为 0。交互门 `node launcher/perf/tooltip-interaction/runner.js` 固定覆盖 1 秒分界、快速移动重置、快速/慢速横纵斜轨迹、异步替换连续性、owner 抢占、滚轮边界、指针 Esc 只退出检视、键盘、固定检视器 chrome（默认标题 / Esc chip / desc 撑满壳宽）和 scope 销毁。

## 暂存收纳历史发布收据

**暂存收纳收敛（已随 2026-09-13 正式部署发布）**：冻结对象 release source commit `c78cf257ff8e216c89c670c654202275391ddc47` / tag `runtime-build-v2/20260912-stash-shared-workbench-v2` 为 `HUMAN_ACCEPTANCE_PASSED / promoted`，证据范围见[施工方案 §10.9](../暂存物资并入共享收纳工作台-调研与施工方案-2026-09-12.md#109-正式部署与收尾证据)。

## 暂存正式入口历史验收范围

部署后正式入口只核对启动身份与正常关闭，领取、保存重启等完整业务旅程未重跑，不称该业务 `standard_entry_verified`。

## 原文核对基线

**最后核对代码基线**：release source commit `b2bc05775c621616fe64be55354aebe21c63a2af`（2026-08-27；deployment `6902b2b6ed067c4882e9a67267d055ce0db90b34`）。

## 早期 UI 批次复核与当时剩余范围

2026-07-29 的复核表明，shared primitive 与生命周期基座已经成立，但布局、交互真实性、视觉 token 和 motion 在生产 feature 中尚未全部落地；“规范存在”不得写成“实现已治理”。

| 维度 | 已验证的现役基础 | 仍需按 ADR 闭环的真实缺口 |
|------|------------------|----------------------------|
| 布局与密度 | 1024×576 逻辑画布、48px header、owned 68/48/40 基线；六种封闭 profile 已由 Shell fail-fast 校验、`profiles.css` 与真实领域 fixture 接通，KShop/Inventory 原位 view 原子同步 profile，Skills/Crafting 重建时按目标 view 构造，compact 不再改变宏观 split；战队（伙伴 / 战宠 / 机械 / 佣兵）四 tab 已按 `catalog-decision` 字面量重建壳并由 team 领域 harness 三视口 fixture 接通 | 后续新 consumer/profile 仍须先更新本 canonical 映射并补最低画布真实 fixture；不得把 E/G1–G5 或定向视觉 F 局部完成外推为剩余视觉债务已核销 |
| 交互真实性 | G0/A1 已冻结 semantic hidden、Help/HeaderProjection 与显式导航计划；A2a/A2b 已完成 Tuning 共用 mode、固定 CommitBar、source、稳定 preview DOM 与全控制族锁投影；A3 已完成 shared SecondaryPage、Help、player-copy、键盘 inspection/blocked inspection 收口；A4 已固定 Crafting 决策结构；C1/C2/C3 已分别完成候选 counts、rich tooltip 与 candidate tuning 的 authority 纵切；ADR H1 已在 `f01f4b121a4c…` 冻结树接通 Character 来源 Materials/Intelligence exact 返回 | 未纳入本批的领域极值仍须按各自 authority 纵切闭环；H1/C3 实现字节虽已随 `f01f4b121a4c…` 正式部署，自动门与总体 promotion 仍不能外推为对应游戏 E2E 或专项 standard-entry 验收 |
| 视觉层级 | semantic token、字号下限、Character Build/Stats 的角色色实践和 shared empty/state CSS 已存在；F0 建立 touched-line / baseline ratchet，本轮定向 F 已清零 `<9px`、把玩家正文/原因与主标签提升到角色下限、给三个真实溢出面接入 exact 7px scrollbar，并移除 Choice/Loot 的整组 blocked opacity；G5 已让 layered focus baseline 成为唯一生产来源并以 `WB135` 阻止 unlayered 回流 | 剩余 raw color 与 skin 结构债务继续按独立原子批收敛；不得把本轮定向完成外推为旧 CSS 全量清零，也不得为追求数字归零重写未触碰领域 |
| 动效 | micro/standard/structural/reject/busy/ambient token 已由 G1–G5 接通 shared structural、焦点层叠、语义 fragments/KShop consumer、shell root reduced shutdown 与 exact workbench Tooltip owner；工作台 `.001s/.001ms` 已清零，Tuning 静态补偿及 Character/Inspector/Tuning 的实际静态终态已有 normal/reduced 门，ratchet raw duration ceiling 已继续下调 | 其余 feature unlayered structural 绕过与 named-layer 扩围仍需按 G6+ 收敛；非工作台 `task_panel.css` 的 `0.001s` 和 lockbox 动效明确不在 G4 范围 |
| 可访问性 | EntityTile 激活、tooltip scope、FocusScope trap/inert/Esc/opener restore、shared SecondaryPage exact action、Tuning source/lock、KShop/NPC inspectability、QuantityControl 键盘合同与双宿主 WebView2 自动策略矩阵已具备；G2/G5 已以真实 fixture 覆盖 button/EntityTile/input/select/range/scroll 和 selected+focus 的 role-token focus ring；exact candidate 已在本机 150% DPI 下完成双宿主 production/development 实机输入 smoke | Native top-tool 独立键盘 focus 仍未建立；100% DPI 与真实触控/触控板 pinch 尚无物理设备证据，不能把 150% smoke 或 CDP 合成输入外推为完整 D 批 E2E |
| 整备与 Native HUD | B1 frozen tuple、off/on 两套 HUD geometry fixture、统一 progression reason、B2 exact `EQUIPMENT_TUNING` opener、B3 Build/Storage/Tuning 有界局部导航、B4 封闭三目标 post-close intent/两阶段 timeout/双值 focus parser、B5 Materials exact handoff、B6 Intelligence 同步 exact admission、B7 默认 on 的两套 HUD/Build menu/Host focus/Web fixed mapping 原子切换，以及单一 `RightContextSlotOwner` 已落地 | 实现字节已随 `f01f4b121a4c…` promotion 部署；仍需真实 Native/legacy HUD 与 WebView2 游戏旅程、显式 off 回退，以及对应业务 E2E/专项标准入口验收，总体 promotion 不能代证这些旅程 |
| 前端架构 | 单 Bridge router、generation-aware mux、DisposableStack/PanelLifecycle、`InventoryWorkbenchHeaderProjection`、封闭 Shell profile、shared SecondaryPage 及 feature-local navigation/confirmation/interaction/crafting presenter 已落地 | 其余能力继续接通现有 primitive，不建立 action DSL、layout registry、StagedCommandBar 或引导引擎；team（pet-panel / merc-panel）已双栏化但仍保留各自的 `panel_resp` 直挂 listener 与 callId/session 守卫（协议零改动原则），panel-runtime Router/Mux 迁移列为后续独立批次；roster/hire 网格的 arrow-key roving 导航未实装（Tab + Enter/Space 等价已满足） |
| 视觉验证 | 共享 atlas、物品格矩阵、六种 profile 的真实领域 browser fixture、F0/E 静态 ratchet、G1–G5 computed 门，以及本轮 Tuning disabled ChoiceGroup、Loot blocked CommitBar、三类真实 scrollbar overflow/pseudo computed、Character preparation menu 的 42px 单列与 normal/reduced 键盘几何均已提供可执行证据；双宿主 150% DPI production/development smoke 已完成 | atlas 仍只是一套 synthetic DOM 的 scale/DPI 矩阵；它不替代后续剩余颜色/skin/G6+ 的逐段视觉债务核销、100% DPI/真实 pinch 或完整人工游戏旅程 |

后续仍需的 B7 真实游戏/专项标准入口验收、D 批剩余 100% DPI/真实 pinch，以及剩余颜色/skin 与 G6+ motion/cascade 原子批次，以 2026-07-29 ADR 为准。B7/C3 和定向视觉 F 的实现字节已随 `f01f4b121a4c…` 部署并闭合源码自动门，但不能冒充对应游戏 E2E 或专项验收；D 的 exact candidate 只用于双宿主 150% 输入 smoke；E/G1–G5 的 Shell/profile、SecondaryPage、focus、语义 motion 与 reduced-motion 代码/fixture 也不能外推为旧 CSS 全量治理完成；全面 named-layer 化、像素 golden 与物理拆分仍不得与领域任务流重构混成一个大批次。
