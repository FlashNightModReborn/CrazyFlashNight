# 双栏工作台历史收据（2026-12 规范分层迁出）

本页保存 2026-12-03 规范分层时从工作台合同迁出的批次实现状态、旧门禁计数与发布证据。
它们保留原先的冻结对象和证据范围，不授予当前权限，也不证明新基线已发布或通过实机验收。

来源：commit `cfc7b789b2afb0d9b7ff3180b079e18e452626ab` 的 [workbench-ui-system.md](../../agentsDoc/workbench-ui-system.md#ui-core)。
现役规则返回该文件与 [领域现役说明](../../agentsDoc/workbench-ui-domain-notes.md)。

## 原 §2.2：SecondaryPage 与焦点批次（ADR A3、G1–G5）

> **现役实现（ADR A3、G1–G5 已完成；
> G6+ 仍未完成）**：共享 `SecondaryPage` 取得 FocusScope 时，以引用计数抑制底层 header action，并在自己的可访问树中投影 exact Back / Help / 面板级 Close（二级页 `×` = 关闭整个面板，见 §5.5）；
> 嵌套或异常卸载只释放本 owner 的 suppression。
> Loot、Skills 与 NPC secondary page 已接入该合同，底层已 inert 的 Help、模式、密度和 `×` 不再保留可点击外观。
> KShop settlement、NPC settlement 与 NPC help 的 shell-level 结构和进退场已由 shared selector 接管；
> 生产 DualPane 的 button、EntityTile、input、select、range 与可聚焦 scroll region 也已由最终 computed gate 证明消费 focus role。
> G3 已收敛既定 workbench fragments 与现役 KShop consumer 的语义 motion；
> G4 又删除工作台 skin/Character Build 的 `.001s/.001ms` 伪关闭及 Loot/Equipment Inspector 的重复 local reduced block，把 shell 内关闭唯一交给 shared root，并以 exact workbench
> `data-panel` owner 覆盖壳外 Tooltip。
> G5 已删除历史 feature/skin 的焦点 outline 重置并退出 G2 unlayered bridge；
> `@layer workbench.states` 现在唯一提供 `2px solid var(--wb-focus)`、`2px` offset 的生产基线。
> `.character-build-slot` 是唯一显式排除项：外层不画环，inner card 使用 exact focus token，selected 继续独立使用 `--wb-role-selected`。
> `WB135` 同时拒绝 bridge 回流和未登记的 unlayered focus outline。
> Equipment Inspector、Character renderer 与 Tuning 图标的现役有界 `matchMedia` 分支均已用真实行为门证明静态终态，因此这些批次没有引入 helper、registry 或常驻 listener。

> 其余 structural motion 绕过与 named-layer 扩围按 G6+ 单独收敛。
> 若后续某页确需让外露 header action 保持可用，必须把该 action 排除出 inert underlay，并补真实行为门；
> 不能通过 feature CSS 绕过 shared owner。

## 原 §5.1：反馈三层实现状态

> **当前实现状态**：已完成全站 L1 面板期统一浮条基础设施（`toast.js` / `panels.js` / `components.css` / `motion.css`）、Character Build 的 L3 背包容量标尺（直接消费已下发的
> `candidateFacets.filterItemCount`）与完整 mutation/item-use 错误码映射、`LoadoutPicker` 写失败 `_stickyNotice` 持久保护（Character Build 与 Merc Loadout 共享），并已推广至五大独立工坊（Arm
> ory / Chemistry / Commune / Cooking / Ironspear 的阻断说明与步进器收敛）、调酒/合成/战利品、收纳工作台与装备调制、KShop/NPCShop、技能/任务/成就/战队、大地图/选关/竞技场/情报/健身房/理发店/整形等生产面板的错误码中文化、
> `severity` 透传、错误防冲刷与关键传输防永挂。
> 当前为 Web 源码与自动门验证闭环，不涉及 AS2/Host/正式 runtime 字节变更。

## 原 §5.3：G0–E 批次实现状态

> **实现状态**：G0 已接通 terminal semantic-hidden utility、`HelpAction` header identity 与 `InventoryWorkbenchHeaderProjection`；
> G1 已接通 KShop/NPC 三个 shell-level SecondaryPage 的 shared cascade、normal structural transition 与 reduced-motion 静态终态；
> G2 已接通生产 DualPane 的 focus role 最终 computed convergence 与 selected/focus 分离；
> G3 已把既定工作台 fragments 和 foundation 的现役 KShop consumer 收敛到语义 duration/easing/property 合同，并让 shared neutral busy/reject keyframes 与消费同域；
> G4 已删除工作台 `.001s/.001ms` 伪关闭、收敛 shell 内重复 local reduced block、精确接管壳外 Tooltip，并以真实 renderer/transition/animation 门验证 normal/reduced 终态；
> G5 已删除历史 unlayered outline 重置、退出 G2 bridge，并以 layered baseline、Character slot 唯一例外和 `WB135` 静态门封闭焦点级联；
> 定向视觉 F 已关闭本轮识别出的正文/标签字号、Choice/Loot 整组 opacity 与三个真实滚动面的 scrollbar 缺口，并把 debt ceiling 同步下调；
> A1 已接通显式导航计划/提交/回滚；
> A2a/A2b 已完成 Tuning mode、固定 CTA、source 与锁投影；
> A3 已完成 shared SecondaryPage exact action/header suppression、Loot/Skills/NPC Help 收敛、Loot player-copy、KShop 键盘 inspection 与 NPC locked entity 可检视；
> A4 已固定 Crafting 决策结构；
> B3 已完成 Build / Storage / standalone Tuning 的 feature-local 有界导航、exact detach 和失败回滚；
> B4 已完成三目标封闭 post-close intent、两阶段 timeout、lifecycle fence 与返回焦点双值 parser；

> B5 已启用 Materials 的 Host-owned opaque requestId、AS2 exact echo、独立 wait/admission 与一次失败回滚；
> B6 已启用 Intelligence 的 Host 内建固定 production initData、同步 exact admission、零 target wait 与一次失败回滚；
> B7 已把同一临时 gate 原子接入两套 HUD、Build header、Host focus 与 Web 固定菜单，并把代码默认和随仓配置切为 on；
> C1 已完成候选分类计数的 AS2 权威投影、Host 严格验证与 Web 渐进呈现；
> C2 已完成候选 rich tooltip 的 exact context/source allowlist、completion fence 与 scoped pointer/focus 呈现；
> C3 已完成 exact inventory source、写后 lease/候选/cache 刷新、迟到 fence 与语义返回；
> E 已接通封闭 Shell profile、中央壳级 CSS 与真实领域 fixture。
> 上述实现字节及 no-AS2-fallback 退役 cut 已随 `f01f4b121a4c…` 正式 runtime 部署，且均有专项源码行为门；
> D 已完成本机 150% DPI 双宿主 production/development smoke。
> 仍未完成的是 100% DPI/真实 pinch、剩余旧色值/skin/G6+，以及 B7/Character/Materials/Intelligence 对应的游戏内与专项 standard-entry 旅程；
> 总体 promotion 不能外推为所有生产 feature 已完成专项验收。
> 现役缺口以 §13 为准。

## 原 §6：焦点基线（ADR G2/G5）

> **现役实现（ADR G2/G5 已完成）**：G2 先以过渡 bridge 验证所有生产 `DualPaneShell` 的 focus role，G5 随后删除历史 feature/skin 的 `outline:none/0` 并退出该 bridge。
> `states.css` 的 named `@layer workbench.states` baseline 现在是生产 focus ring 的唯一来源；
> button、EntityTile、input、select、range、`[data-scroll-region]` 与显式 tab stop 的 `:focus-visible` 最终 outline 消费 `--wb-focus`，选择态使用 `--wb-role-selected` 边框而不覆盖
> focus outline。
> Character Build slot 是唯一受控 inner-card 例外：外层不重复画环，内层 outline 消费 exact focus token、选中边框消费 selected token，并有 selected+focus computed gate。
> KShop 全控制族、Loot skinless profile、Character slot/stats scroll 和受影响领域 harness 均为现役自动证据；
> `WB135` 拒绝旧 bridge 或未登记 unlayered focus outline 回流。
> Native top tools 仍没有独立键盘 focus owner，不能由 Web 焦点门外推。

## 原 §7：焦点角色收敛（ADR G2/G5）

> **现役实现（ADR G2/G5 已完成）**：production focus role 的最终计算值已经收敛；
> 选择态与焦点态同时存在时仍保持不同角色。
> G5 已删除历史 outline reset 并退出 G2 的受控 unlayered bridge；
> 当前唯一生产基线位于 named `workbench.states`，精确例外与防回流门见 §10。

## 原 §9：退役 cut 与 B7 自动证据

`f01f4b121a4c…` 退役 cut 的最终 fresh 自动证据为 Launcher `1896 pass + 3 explicit opt-in skip / 1899`、0 fail；
Crafting 三视口各 `120/120`、Tuning 各 `115/115`、Character standalone 各 `218/218`、workbench `867/867 + 12/12 + 18/18`、inventory modules `30/30`、dressup `222/222`
、Loot `77/77 + 6/6`、KShop `135/135`、NPC `106/106 + 2/2`、Skills `150/150`、focus `15/15`、lazy closure `12/12`、atlas `48/48`、ratchet `66/66`，strict UI audit
`0 error / 0 warning`。
Flash focused runs 为 Tuning `023878476c2b40148a31e8f895635a15`、Item Panels `eb0e77b5337243f3976548fa7f3a8c37`、Skills `57e94a734d264d66b6860a870fc2db4b`、Cha
racter `d742450109cf4036882282c3ff4e61c8`，均 fresh trace/output/errors、Compiler `0/0`、32K retry `0`；
main、PlayerInfo、基地与 `scripts/asLoader.swf` 均已精确 publish/verify，GUI 人工验收通过。
当前 formal release 已到 `standard_entry_verified`，但标准入口实机结论仍只限 Equipment Tuning opener 与首个权威 snapshot。

B7 与最终 header 真实性收口的 fresh 自动证据：菜单 leaf `10/10`、inventory modules `27/27`；
production Character 三视口各 `277/277`、合计 `831/831`，另有 1024 hidden-body/生命周期 `12/12` 与三视口 normal/reduced 键盘/几何 `18/18`。
新增真实 Edge 断言在 held-reconcile busy 窗口核对 stats/close hitbox、四个 action 的基线 accessible name、`error` cue、对应 reason toast（Close 含关闭语义）、恢复还原与零导航/统计/关闭穿透；
激活采用真实浏览器内 DOM `.click()`，不冒充尚未直接注入的 trusted pointer/Enter/Space。
Tuning 三视口 `96/96`、KShop `134/134`；
Launcher focused `237/237`、全量 `1720/1720`。
这些是 B7 当批历史快照，已由本节上方 H1–H6 合并树的 Tuning `115/115`、Character `867/867`、inventory modules `31/31`、KShop `135/135` 与 Launcher
`1902 pass + 3 explicit opt-in skip / 1905` fresh rerun 取代，不得冒充当前整合树总数。
本批没有修改 `.as` 或 Flash 资产，未编译/publish SWF，也未构建 candidate、执行游戏 E2E、promotion、部署或标准入口验收。

## 原 §10：ADR E profile 门与 WB112 历史计数

> 当前 profile/structure 的 65 项与 Focus/Fake DOM `15/15` 均通过；
> ratchet 总计为 `65/66`，唯一失败是 release-tree strict 必须零 warning 的元断言。
> default/release-tree 审计均为 `0 error / 4 WB112 warning`：`equipment-tuning-view.js` `1396/1200`、`character-build-session.js` `704/700`、
> `character-build-view.js` `1185/760`、`character-build.js` `647/550`。
> 9 个生产构造调用缺失/非法/间接引用、feature 壳级覆盖与登记例外仍均为 0；
> WB040 的声明扫描同时覆盖 spaced `! important`、末声明省略分号及任意 `all:* !important` reset。
> 四项 WB112 是同步前 A1–A5 已存在的 feature-local 模块拆分债务，不重开 A6 功能闭环；
> 但在完成按职责拆分，或维护者显式调整 WB112 strict policy 前，formal strict/release-tree Gate 仍未通过。
> 不得静默抬阈值或压行伪造通过。
> 只有 ledger 登记的 exact `display:none!important` 语义隐藏例外可存在，任何可见 display priority 必须失败，不能再用计数守恒替换复活 `[hidden]`。

> **2026-08-06 WB112 关闭（取代上一段中的 current-tree 数量结论）**：五个超标文件均按职责拆分，未抬高原文件阈值，也未压行规避扫描。
> release-tree/default `--strict-warnings` 均为 `0 error / 0 warning`，ratchet 为 `66/66`。
> 当前审计行数为 `equipment-tuning-view.js` `1161/1200`、`character-build-session.js` `698/700`、`character-build-view.js` `541/760`、`character-build.js` `511/550`、
> `character-build-projection.js` `148/160`；
> 新增叶模块分别受 `300/220/120/260/600/180/300` 上限约束，最大 `character-build-candidate-pane.js` 为 `569/600`。
> 上一段 `65/66 + 4 WB112 warning` 只保留为拆分前失败列车证据，不再表示现役门状态。
> **2026-08-27 双药剂组 WB112 续检**：新增 `character-build-drug-layout.js` 后仍不抬高旧阈值：`character-build-session-contract.js` 为 `183/220`、
> `character-build-projection.js` 为 `150/160`，新叶模块为 `152/170`；
> release-tree/default `--strict-warnings` 均为 `0 error / 0 warning`，ratchet 为 `67/67`。
> 上一段 2026-08-06 的行数与 `66/66` 仅保留当时拆分证据，不覆盖本轮现役结果。
