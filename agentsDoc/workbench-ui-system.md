# 双栏工作台 UI 系统约束

**文档角色**：双栏工作台跨面板不变量（A）与设计基线（B）的当前合同；
单一领域的现役实现快照（C）与领域合同（D）见 [领域现役说明](workbench-ui-domain-notes.md)，分级规则见 §0。

**最后核对代码基线**：commit `8836f8fcebaa7b78af5ac4e9fd5f350724fd7150`（2026-12-04；
双栏工作台 V3 精简版 P0–P3 落地与审查收口：意图连续性、按下态/等待态缓冲、键位提示与面板偏好、装备对比全量优先、合成右栏骨架与 #410 修复、四级按钮语义、舒适字阶、紧凑格价格、手势补齐与四处本地检索）。

[历史批次与发布收据](../docs/archive/workbench-ui-system-history-2026-11.md)；
[2026-12 规范分层迁出的收据](../docs/archive/workbench-ui-system-history-2026-12.md)。

<a id="ui-core"></a>
## 核心入口

**适用场景**：已有工作台的局部样式只读命中的布局、排版或状态节；
改共享 primitive 时再读其消费者、生命周期和验证合同。
**当前权威**：本文拥有 UI 合同；
源码拥有实际实现，跨层命令、数据权威与未知写恢复归 [权威核心](as2-web-panel-migration.md#authority-core)。
**最小验证**：按 [Web 验证](testing-guide.md#web) 跑受影响模块的静态门与 focused harness，包含实际命中的最小画布、键盘或 reduced-motion 旅程。
**何时扩展**：共享壳/primitive 变化才扩到受影响消费者；
Host/AS2 命令或写权限变化再进入 [跨层验证](testing-guide.md#cross-layer)。
单一领域的版面、控件与交互细节读 [领域现役说明](workbench-ui-domain-notes.md) 的命中节，不在本文查找。

共享 `PanelTooltip` 使用 `simple-tooltip`、`dense-inspect`、`pinned-inspector` 三种 profile；
确认交互按 §5 的风险等级裁决。

按主题直达既有章节；
本表只是导航，不复制合同正文：

| 主题 | 既有章节 |
|------|----------|
| 布局 profile 与生产 consumer 映射 | [§2.1 布局 profile](#21-布局-profile) |
| 状态语言与权威交互阶段 | [§5 状态语言与权威阶段](#5-状态语言与权威阶段) |
| 关闭语义分层（Esc / × / 返回） | §5.5，隶属 [§5](#5-状态语言与权威阶段) |
| 命中区、键盘与焦点 | [§6 命中区、键盘与焦点](#6-命中区键盘与焦点) |
| 生命周期与资源所有权 | [§8 生命周期与资源所有权](#8-生命周期与资源所有权) |
| visual atlas 与验证矩阵 | [§11 Visual atlas 与验证矩阵](#11-visual-atlas-与验证矩阵) |
| 条款分级与变更规则 | [§0 条款分级](#0-条款分级与变更规则) |
| 意图连续性 | §5.6，隶属 [§5](#5-状态语言与权威阶段) |
| 单一领域现役实现与领域合同 | [领域现役说明](workbench-ui-domain-notes.md) |
| 例外与变更流程 | [§12 例外与变更流程](#12-例外与变更流程) |

验证方法按 [testing-guide.md 的 Web 段](testing-guide.md#web) 选择 runner；
叠加 Host / AS2 权威闭环改动时按其 [跨层段](testing-guide.md#cross-layer)。
不要求为纯视觉修复回读整份迁移文档。

本文适用于 `kshop`、`npcshop`、`crafting`、`loot`、独立 `workbench`、角色构筑、嵌入式装备调制、`skills` 以及 Team 战宠/佣兵中采用双栏工作台语言的视图。
它约束玩家态 UI，不把 dev harness、诊断面板或协议调试页误当成生产视觉标准。

本文未带状态标签的规范句只描述已经落地并由现役门保护的稳定规则；
仍属前向目标的规则必须逐条标为“目标态（未实装；
见 ADR 对应批次）”。
实现与验证没有同轮闭合前，不得仅凭 ADR 接受状态把未来 API、参数或 fail-closed 门写成现役事实。

## 0. 条款分级与变更规则

本文与领域现役说明的条款按性质分为四类；分级只决定改动门槛，不改变既有 Host/AS2 权威合同。

| 类别 | 含义 | 位置 | 改动方式 |
|------|------|------|----------|
| A 不变量 | 权威与未知写、关闭语义、窗口身份与焦点、命中区与键盘、reduced-motion、固定画布、术语与字号下限 | 本文 | 按 §12 说明业务原因并更新 atlas/harness；不为排版便利放宽 |
| B 设计基线 | profile 比例、实体格尺寸、密度默认、动效时长与局部外观约定 | 本文，标注“基线” | 在受影响领域的排版批次中调整，附前后截图并同批更新几何断言 |
| C 现役实现快照 | 单一领域当前的版面、控件数量与交互细节 | [领域现役说明](workbench-ui-domain-notes.md) | 有意改版时同批改写说明与对应快照断言，写明理由 |
| D 领域合同 | 单一领域的协议、数据、能力与恢复规则 | [领域现役说明](workbench-ui-domain-notes.md)，标注归属 | 按归属领域合同与验证路线修改，随领域施工下沉到归属文档 |

现役 harness 中断言 C 类版面细节的用例（例如构筑右栏行数、候选动作项上限）属于**快照断言**：
它们防止无意回退，不构成跨面板不变量；有意改版时在同一变更中更新断言并写明理由。
涉及权威、写入、未知结果恢复、焦点栈与关闭语义的断言不适用此规则。

**维护者确认的方向（2026-12-03）**：

- 所有提供完整/紧凑切换的视图首次进入继续默认 `compact`（§3，B 类基线）；改进方向是为紧凑格补足关键识别信息，不改默认密度，也不新增第三档。
- 保留战队、NPC 商店、竞技场等强主题皮肤；skin 负责材质、颜色与装饰，共享结构语法见 §4.2。
- [V3 规划](../docs/双栏工作台-V3-排版交互手感打磨-规划-2026-12-03.md) 精简版（P0–P3）已随基线 `8836f8fceb` 落地并通过浏览器 harness / 静态门验收（仍待游戏内 WebView2 真机体感验收）；对应四条规则（§4.1、§4.3、§5.2、§5.6）已转为现役合同。

## 1. 不变量与职责边界

- 工作台逻辑画布固定为 `1024×576`，生产入口使用 `.panel-scale-shell + PanelScale.attach()` 等比铺满全 anchor；
  禁止在各面板复制缩放算法。
- Web 只呈现权威状态、收集 UI intent；
  价格、余额、材料、槽位、lease、token、可提交性和写入结果由 Host / AS2 领域链裁决。
- 共享层负责壳、可访问性、生命周期、视觉状态和机械交互；
  领域层负责 ViewModel、能力、文案、authority envelope 与 reconcile 规则。
- 完整/紧凑、skin、动画偏好都只能改变呈现，不得改变业务能力、payload、权限或安全边界。
- 玩家常态界面不显示 `callId`、lease、epoch、token、wire、协议状态等技术词；
  异常诊断可在明确的复制入口中提供脱敏信息。

## 2. 布局系统

### 2.1 布局 profile

面板选择语义 profile，不继续用面板名堆叠比例魔法数：

| profile | 用途 | 基本结构 |
|---------|------|----------|
| `catalog-decision` | KShop 商城、NPC 商店、合成配方、战队（伙伴 / 战宠 / 机械 / 佣兵） | 左侧浏览约 60%，窄 FlowRail，右侧权威决策约 40% |
| `archive-reference` | 材料档案等只读索引 | 左侧约 44% 稳定目录，右侧约 56% 详情；两栏分别滚动，选择按稳定 key 原位更新 |
| `transfer-pair` | 背包—战备箱、背包—仓库 | 两个可操作容器近似对称；容量差异只能做受控 token 覆盖 |
| `library-action-strip` | 技能管理 | 全宽库 + 固定 Hotbar；密度只作用技能库 |
| `library-decision` | 技能教师、独立装备调制 | 目录/候选 + 固定信息量的预览提交区 |
| `canvas-editor` / `canvas-editor-focus` | 地图等空间编辑器 | 最低 1024×576；普通态属性栏 + 弹性生产画布，专注态隐藏属性栏；只由 Shell.setProfile 切换（领域细节见领域现役说明） |
| `stage-focus` | 关卡聚焦详情 | 最低 1024×576；左侧约 60% 战区上下文，右侧至少 360px 简报与固定出战区，无 FlowRail（领域细节见领域现役说明） |
| `character-build` | 角色构筑 | 左右基线 `55:45`，右侧候选/调制决策区不窄于 `360px`；内层构图见领域现役说明 |

表中比例、像素与内部构图为 B 类基线；profile 封闭枚举与最低画布为 A 类。

任何新 profile 都必须先进入本文，说明适用角色、最小画布和验证样本；
禁止只在单个 feature CSS 中创造隐式结构。

> **现役实现（ADR E 已完成）**：`workbench-profile.js` 只持有上述封闭枚举、共同 validator 与原子 setter，并以 frozen `validProfiles` 作为运行时、ratchet 与 profile 纯 Node 门共同消费的唯一合法列表；
> 不得在工具或测试中复制枚举。
> `DualPaneShell` 构造器在创建 DOM 前校验 `profile`，并把合法值投影为 root 的 exact `data-profile`。
> 缺失或非法值 fail fast；
> `setProfile(profile)` 先完成同一校验，再同步更新 Shell 内部值与 DOM attribute，失败时两者都不改变。

生产 `DualPaneShell` 必须显式选择上述封闭 profile，并把它投影为稳定 data attribute；
壳级 `grid-template-columns/rows`、最小 pane 宽度和决策 footer 结构归 `workbench/profiles.css`，feature 只控制 pane 内部构图。
density 只改变实体格呈现，不得隐式改变宏观双栏 split；
确需不同 split 时必须定义受控 profile variant、说明领域理由并补真实 feature fixture，不能把它藏在 compact selector 中。

生产 consumer / view 映射固定如下，不按 DOM 长相或 feature 名临时猜测：

| consumer / view | profile |
|-----------------|---------|
| KShop `shop` | `catalog-decision` |
| KShop `inventory` | `transfer-pair` |
| NPC Shop（商品 + bag/material/intelligence owned view） | `catalog-decision` |
| Crafting `recipes` | `catalog-decision` |
| Crafting `materials` | `archive-reference` |
| Crafting `inventory organizer`（exact crafting owner 内的本地整理子路由） | `transfer-pair` |
| Inventory Workbench `storage` | `transfer-pair` |
| Inventory Workbench standalone `tuning` | `library-decision` |
| Inventory Workbench `build` 与 stats SecondaryPage underlay | `character-build` |
| Loot | `transfer-pair` |
| Skills `manage` | `library-action-strip` |
| Skills `trainer` | `library-decision` |
| Team 伙伴/战宠/机械（pet-panel：roster / store / advance） | `catalog-decision` |
| Team 佣兵（merc-panel：roster / hire / detail） | `catalog-decision` |
| Arena 标准/堕落/爬升挑战浏览器（arena/arena-shell，P4 拆分后构造点所在） | `catalog-decision` |
| 健身房训练与进度（gym/gym-panel） | `stage-focus` |

当前生产源码共有 **14 个** `DualPaneShell` 直接构造点：`arena/arena-shell.js`、`asset-workbench.js`、`crafting-inventory-organizer.js`、`crafting.js`、`gym/gym-panel.js`、
`inventory-workbench.js`、`kshop.js`、`loot/loot-view.js`、`map-workbench.js`、`merc-panel.js`、`npcshop.js`、`pet-panel.js`、`skills.js`、
`stage-select/stage-select-focus.js`；
`tools/workbench-ui-ratchet-baseline.json` 冻结同一 exact-set。
这个构造数只描述 direct Shell consumer，不等于 Host owner、authority domain、view 或 `SecondaryPage` surface 数。

KShop 与 Inventory Workbench 在同一 Shell 原位切 view 时，profile 也必须通过 Shell-owned 的封闭 `setProfile(profile)` 与 view attribute 在一次同步投影中更新；
feature 不得直接写 `data-profile`。
构造器与 setter 共用同一合法枚举校验，缺失或非法值 fail fast。
Skills、Crafting 与 Team 当前会在切 view 时重建 Shell，仍必须按目标 view 在新构造调用中选择对应 profile；
不得把“会重建”当成省略 profile 或追加同值 setter 的理由。

profile 只定义**可用的壳级 track 和列宽**，不根据 `transfer-pair` 等身份臆测 root footer 一定存在。
root footer 必须是 Shell root 的直接子节点并带稳定结构标记 `data-workbench-shell-footer`；
只有该节点存在时才启用 footer row。
Loot 的 CommitBar 使用该 root marker；
Inventory Storage 的批量栏则必须是 `.workbench-body` 的直接子节点并带 `data-workbench-body-footer`，两者不得错误同构，也不为 footer presence 创造 profile variant。

### 2.2 纵向节奏

生产工作台通常按“`48px` 顶栏 → PaneChrome / 筛选 → 可滚内容 → 决策 footer”排列。
常态状态、指标和 action group 不应因为文字变化推动标题或关闭按钮；

顶栏 `workbench-status` 在 `idle/ready` 常态下静默隐藏，仅在 `loading/pending/warning/error/success` 时显现；
密度切换默认采用图标优先紧凑胶囊（保留完整 `title` 与 `aria-label`）。
二级页默认以 `inset: 0` 覆盖整个工作台壳层（含顶栏位置），并在自身页头固定左侧 `‹ 返回`、最右端 `×` 面板级关闭，不在底层双栏上叠半透明可点击内容。

共享 `SecondaryPage` 取得 FocusScope 时以引用计数抑制底层 header action，并在自身页头投影 exact Back / Help / 面板级 Close（§5.5、§8）；
底层已 inert 的 Help、模式、密度和 `×` 不保留可点击外观。若某页确需让外露 header action 保持可用，必须把该 action 排除出 inert underlay 并补真实行为门。

PaneChrome 承担标题、面包屑、meta 和筛选工具；
业务内容不得再造第二套局部顶栏。
FlowRail 是关系提示，不是常亮主 CTA：待命时低能量，只有拖拽接收、权威 pending 或预览更新时提升亮度。

层级筛选固定为上下两层：PaneChrome 的标题轨在上，标题与完整 breadcrumb 同行并允许所有祖先 crumb 返回；
当前节点的同级/下级可选项使用下方独立 toolbar 轨，不得与 breadcrumb 或整理控件争抢残余宽度。
宽度充足时下层选项保持同排；
真实不足时允许自然换行，但不得生成横向滚动条。
breadcrumb 只有自身真实宽度不足时才折叠中段为省略号，始终保留 root、当前 leaf 与完整无障碍路径。
每个可激活 crumb 的 `title` 与 accessible name 都表达从 root 到该节点的完整路径；
中段省略节点只作视觉提示、设 `aria-hidden="true"`，但其 `title` 必须列出被省略路径，root crumb 仍保留完整路径 `aria-label`。
不得把 breadcrumb 与下层选项合并成一条滚动轨，也不得在有结构化 facets 时回退为原生 `select`。

### 2.3 溢出与空态

- 横向滚动只允许领域明确需要的连续轨道；
  目录、卡片网格、面包屑和顶栏 action group 不得产生嵌套横向滚动。
- 玩家可见的纵向溢出面必须使用当前 skin 的共享窄轨、轨道与滑块 token，并显式移除 Chromium/Edge 的系统箭头按钮；
  目录、购物车、历史记录和二级结算不得在有内容时才突然回退为白色原生滚动条。
  视觉门至少包含一个真实 `scrollHeight > clientHeight` 的溢出 fixture，不能只在空列表上检查选择器存在。
- 可滚区域必须有明确的“窗口身份”：容器/目录、筛选路径、分页 offset/limit 与面板 session 相同，才属于同一窗口。
  纯选择变化必须按稳定 key 原位更新，不得清空并重建列表；
  数量、权威 preview、写后 snapshot/reconcile 或图标就绪状态须复用引用未变化的 key、仅重建新权威对象，并恢复 `scrollTop/scrollLeft`。
  原焦点 key 仍存在时须恢复到同一实体/子控件；
  排序或重排改变实体位置时，焦点实体必须保持在可视窗口内。
  筛选、分页、会话或自动回退到另一实体属于窗口语义变化，必须显式归顶或滚到新实体。
- 复用格子时也必须保留其注释绑定。
  共享 `GridRenderer` 负责清理被替换或删除的格子；
  收纳来源切换只清理已退出的旧视图，不能在快照投影前对整棵活动视图调用 `releaseTree` 后又复用原节点。
  来源往返回归必须先悬停验证，再做筛选或翻页，避免重建格子掩盖绑定丢失。

- 分类/筛选路径、分页窗口、工作台 operation、绑定实体或面板 session 改变时属于新窗口，必须显式从顶部开始。
  不得把“所有 render 都保留”或“所有 render 都归零”作为默认策略；
  owned 权威视图至少用 container + offset + limit + filterKey/filterSpec 判定窗口身份，领域自绘结算/详情列表遵循同一规则。
- full 模式必须能读到主名称和关键状态；
  空间不足时减少列数，不得把 full 退化成“略大的 compact”。
- 空态分为 `empty`、`filtered-empty`、`unavailable`、`error`；
  每种都提供下一步动作或原因，不用装饰填满空白。

## 3. 密度与实体格

共享尺寸基线：完整 owned 卡高度 `68px`；
紧凑 owned 实体格 `48px`、图标 `40px`、间距 `4px`。
KShop / NPC 目录 compact 使用固定 `54px` 图标瓦片，不把自适应列宽分摊到每张卡；
目录 full 的可读列宽不得低于 `128px`。
最低画布下仍须满足领域容量目标，例如战备箱 40 格、调制候选 25 格的无滚动可达性。
独立战备箱是受控容量例外：紧凑态固定 `6×7`（末行留空）容纳 40 槽，卡片仍不得低于 `48px`，图标框/图像为 `38/34px`；
这样为正文批量命令栏让出纵向空间，不得退回压缩卡高的 `5×8`。

所有向玩家提供完整/紧凑切换的生产视图，首次进入统一以 `compact` 为初始值（B 类基线，维护者 2026-12-03 确认保持）；
只有 `localStorage` 中已经存在该视图的显式 `full|compact` 偏好时才覆盖初始值。
storage、Character Build 候选和 embedded tuning 共用 `panelId=workbench` 与同一 `cf7.itemgrid.mode.workbench`，不能因子路由切换生成第二份偏好。
密度只影响呈现，不改变筛选结果、选择、拖拽/点击能力、批量操作、payload 或权威上限。

`full` 显示名称、核心 meta、价格/数量/状态与必要动作；
`compact` 以图标和角标为主，隐藏语义正文后必须通过键盘可达的共享 tooltip 或可见的当前浏览摘要提供同等信息，不为此恢复通用“详情”动作。
Hotbar、权威预览、材料核算和提交区不随目录密度压缩。

商城 compact 的加购动作采用 `24×24px` 透明 hitbox 包围 `16×16px` glyph；
默认只保留低能量深色角标，hover / focus-visible 才点亮。
按钮不得重新铺满实体格，也不得以缩小命中区换取视觉留白。
空槽与有内容的 compact 卡共享同一固定宽度，禁止按内容收缩。

实体格抽象采用可组合 primitive，而不是万能卡片：

- `EntityTile`：icon、body、name、meta、badge、action、state slots；
- 领域 presenter：把商品、owned slot、技能、配件候选投影到 slots；
- capability adapter：声明 select、transfer、inspect、discard、buy 等意图；
- tooltip adapter：提供 pointer 与由键盘导航取得的 focus 共用内容和生命周期。

现役 tooltip 交互只分三种宿主 profile，不扩成领域可配置工作流：KShop、NPC、Crafting、Skills、Equipment Tuning、Inventory Workbench、Character Build 候选与已装备/药剂槽、Loot 的密集实体格统一走
`bindAsync + dense-inspect`；
有界短提示显式使用 `simple-tooltip`；
点击检视等明确要求持续展示的长详情走 `showPinned`，不再把可滚动正文寄托在普通 `showAnchored` hover。
实体格内 nested button 仍属于外层实体说明，但鼠标/笔点击子按钮形成的 focus 不升级为 keyboard owner。
selection、busy、drag 只决定当前 owner 是否 eligible，不成为新的核心状态维度；
验证锁定输入来源转换与 owner 交接旅程，不把领域状态做笛卡尔积。

## 4. 排版、颜色与层级

### 4.1 排版下限

| 角色 | 最小字号 |
|------|----------|
| 中文正文、条件、错误原因 | `10px` |
| 主标签、卡片名称、按钮 | `11–12px` |
| 英文/数字辅助、紧凑角标 | `9px`；只承载短信息 |
| 标题 | Pane `15–17px`，工作台 `20px` 左右 |

`6–8px` 中文不属于可接受的信息层；
不能用 tooltip 掩盖常态正文不可读。
Consolas/等宽字体用于数字、短状态和仪表，不承载长中文说明。

**舒适字阶（B 类基线；V3 P2 已落地）**：对象名称、主要成本、阻断原因与主 CTA 文案优先 `11–13px`；
`9–10px` 只留给短编号、角标和次要计数。不得整体等比放大而破坏既有容量与几何护栏（例如军械一屏 25 项）。

### 4.2 颜色与 skin

颜色真源见 [dls-color-system.md](../docs/dls-color-system.md)。
新代码只使用 `--dls-*`、`--theta-*`、`--wb-semantic-*` 与 skin 覆盖的 `--wb-accent-*`，禁止新增一次性 DLS/技能/调制硬编码色值。

共享组件消费角色 token，例如 surface、line、text、muted、accent、focus、success、warning、danger、disabled；
skin 只能覆盖 token，不能重写组件结构、命中区或状态优先级。
领域差异优先来自构图与信息节奏，而不是不断增加新主色：商城强调“青色系统 + 琥珀经济”，合成强调“琥珀浏览 + 青色权威”，库存保持档案/实体感，技能和调制用不同构图区分同属 DLS 的青色家族。

**强主题皮肤（维护者 2026-12-03 确认保留）**：skin 可以拥有材质、颜色、装饰与切角语言；
同一工作台内的按钮主次层级、间距与字阶、区域角色和状态表达属于共享结构语法，skin 不得借材质差异改变它们。
`team`、`npcshop`、`arena` 等结构与材质混写的独立样式表，在对应面板进入排版批次时同批拆分，不单独立项重写皮肤。

理发、整形与车库的中性服务材质同样按角色共享，唯一色值来源为 `css/workbench/tokens.css` 的 `--appearance-*` 色板；
feature 只消费角色。
此族保留现有材质色，功能强调/状态继续引用共享语义 token，详见 [基地服务共享色板](../docs/dls-color-system.md#62-基地服务共享色板--appearance-)。

平板联络保留原 Flash 皮肤：既有颜色、边框及光效的角色值归入同一 `tokens.css` 的 `--wb-semantic-tablet-*`，原动效声明归入 `--wb-tablet-*`。
`panels/tablet.css` 只引用这些角色；
归位不改变颜色、时长、缓动、几何或烘焙素材，不扩大 CSS 债务上限。

边框不能全部等权。
推荐层级为：surface 明度/间距建立主分组，柔线分隔内部，accent 只标识 focus、selected、pending 或主决策。

### 4.3 Elevation、焦点环与卡片表面

`tokens.css` 提供全部由既有 token 派生的共享质感层，禁止为单面板另造一次性阴影或渐变：

- `--wb-shadow-raised`（卡片 hover 浮起）、`--wb-shadow-overlay`（下拉菜单/浮层）；
  阴影色从 `--wb-bg` 派生，skin 覆盖底色时自动换色。
- `--wb-inner-highlight`：卡片/按钮顶部 1px 内高光，建立 elevation 而不动几何。
- `--wb-ring-focus`：统一 `focus-visible` 焦点环（角色色描边 + 微光晕），新控件不得自造焦点样式。
- `--wb-card-surface` / `--wb-card-surface-hover`：卡片表面渐变对，目录卡、档案卡、hero 卡共用。

hover/focus 反馈只走 paint（阴影、边框、背景、光晕），不用 `transform` 位移，避免干扰命中测试与 tooltip 锚定；
需要注意力提示时使用 `motion.css` 的共享 keyframes（如采购需求行的 `wb-glow-attention` 光晕呼吸），周期消费 motion token，reduced-motion 下自动关闭且持久状态仍由边框/图标/文案表达。

**按下态例外（B 类；V3 P1 已落地）**：仅 `:active` 可使用不超过 `1px` 的 `translateY` 按压位移；
hover/focus 仍只走 paint，reduced-motion 与 reduced-presentation 下关闭该位移。

## 5. 状态语言与权威阶段

### 5.1 规范状态

组件交互状态固定为：`default → hover → focus-visible → selected/source → accept|reject → pending → success|warning|error`，另有互斥的 `disabled`、`locked`。
颜色之外至少再用轮廓、图标、文案或形态表达重要状态。

工作台运行状态固定为 `idle/loading/ready/pending/success/warning/error`。
routine ready 可折叠为稳定小状态点；
warning/error 必须使用可读玩家文案和恢复动作，不能只改变颜色。

面板交互反馈按空间与生命周期收敛为三层，避免同类信息散落各处：

1. **L1 瞬时操作回执（全局面板浮条）**：由 `launcher/web/modules/toast.js` 承载（样式位于 `components.css` 未分层区段，避免被 `overlay.css` 未分层 reset 清零留白）。
   Web 面板打开期间 `NativeHudOverlay` 被 `SW_HIDE` 挂起，`Toast.add(msg, severity, opts)` 渲染唯一 `#panel-feedback-banner`（`pointer-events:none`、纯文本防 XSS、`prefers-reduced-motion` 静态呈现），不得把面板内操作报错延迟堆积到关窗后的刘海；关窗瞬间经 `Panels.close()` 自动清除。

   - **承载与锚定**：默认挂入当前活跃面板（经 `Panels.getActiveElement()` 跳过已 `display:none` 的缓存面板）最后一个可见的 `[data-feedback-host]`（`DualPaneShell` 根自动声明），继承该面板皮肤 token 与 `PanelScale` 缩放，并紧贴 `[data-feedback-anchor]`（工作台顶栏及各非工作台顶栏）下沿呈“反馈刘海”形态；层级位于背景内容之上、`.workbench-modal-layer` 之下。
     无 `[data-feedback-host]` 的旧宿主或壳外视图回退挂到 `#panel-container` 并按活跃面板真实矩形与缩放定位。
     亮纸面板（烹饪、公社、情报档案、书架暖纸阅读）在承载根声明 `data-feedback-theme="paper"` 切为深墨纸签。

   - **降噪与仲裁**：画面本身已直观可见结果的高频例行成功操作（如角色构筑普通换装/卸装、`changed=false`）不弹 L1 顶栏浮条，改走槽位就地确认（`.wb-commit-settled` 与短时内联回执）；L1 聚焦异常/阻断、未知结果恢复与离散交易/产出摘要。同文案同级别连续触发折叠为 `×N`；同 `sourceKey` 后到消息直接替换（恢复成功即清除旧错）；不同来源低级别消息在最短曝光期（`1200ms`）内不顶掉更高级别消息（排队且只保留最新一条）。

   - **离场回执与单响音频**：无面板打开或显式声明 `opts.persistAfterClose === true`（直接交付 Host，非“先面板显示再离场显示”）时继续经 `panel-toast` 上送刘海 `NotchWidget`。
     音频严格遵循单响合同：`error → rejected`、`warning → illegal`、`success → success`、缺省或 `opts.silent === true` 静默；已有显式 `cue()` 的入口必须传 `silent: true` 保留视觉级别而不双响。
     各面板本地 `toast(...)` 包装器不得吞掉 `severity` / `opts`，也不得预做 `escHtml`。

   - **显式例外**：竞技场 `#arena-toast` 与书架阅读器 `.bs-reader-hud-toast` 已收编进 `Toast.add`；任务面板的成就奖励浮卡 `.ach-toast` 继续承载多物品图标播报。竞技场定制赛编辑页在顶栏内预留浮条位置，避免覆盖下方模式按钮。

2. **L2 持续阻断原因与诊断参考号（就地可见）**：主动作不可用或权威写失败的原因必须在决策区/状态条持久呈现，不得仅藏在 `title` 属性，也不得在写失败回弹 `idle` 或紧接的同对象快照刷新中被自动覆盖为隐藏/默认引导文案。
   `DualPaneShell.setStatus(text, 'warning'|'error', {code, domain})` 携带错误码时，由 `PlayerCopy.syncStatusRef` 在状态旁呈现稳定短参考号按钮（如 `CB-103`），点击复制脱敏诊断文本。
   角色构筑的明确失败在就地提示旁显示参考号，待确认状态从当前待确认的操作取得参考号。
   `settings-panel` 的本地开关「测试诊断模式」（`PlayerCopy.diagnosticsMode()`，默认关闭）开启时额外在参考号旁追加原始错误码，不触碰游戏设置协议。

3. **L3 硬约束资源标尺（顶栏常驻 Metric）**：涉及背包写入/取回的工作台在顶栏 `workbench-metrics` 呈现真实物理占用 `已用 / 50`（不受局部筛选影响；
   近满使用 `warning`，满包 `50 / 50` 使用 `danger` 标明“已满”），让玩家事前可见硬约束。

### 5.2 权威交互阶段

写操作遵循：

1. `browse/select`：本地意图，零写入；
2. `preview/pending`：请求权威核算，旧结果明确标记且不可提交；
3. `commit`：单一主 CTA，绑定当前 token/revision；
4. `reconcile`：未知结果只读对账，不自动重放写入。

Selection 不能伪装成写入成功。
每个决策面只保留一个主 CTA；
余额、成本、阻断原因和提交后的剩余量在同一区域呈现。
Web 的 disabled 只是 UX，领域服务仍须复核全部安全条件。

**确认方式按 R0–R3 风险等级分级，禁止对低风险操作滥用二次确认弹窗或维护多余的“安全/快速”全局切换**：

| 级别 | 适用动作 | 交互合同 |
|------|----------|----------|
| **R0 只读浏览** | 选中、切换页签/筛选/排序/密度、打开详情或预览 | 零确认、即时响应；首次打开存在主列表的工作台（如竞技场、商店、配方）优先自动选中首项，消除空白右栏 |
| **R1 可逆/零损直达** | 装备穿卸、背包↔战备箱/仓库快捷转移（含单击单件/右键/双击）、暂存领取、技能快捷栏绑定/替换/移出、伙伴/佣兵出战与休息、免费 PvE 入场 | 零弹窗一步生效；主交互配合双击、右键或拖拽快捷路径 |
| **R2 常规交易与培养** | KShop/NPCShop 买卖、合成制作、技能学习、强化/进阶/交换 | 按钮即确认（CommitBar 或行内主 CTA 直接提交）；预览 token 过期但成本与结果未变时由前端静默刷新后继续提交，仅当价格/结果发生漂移时阻断并提示玩家复核；KShop 购物车支持可堆叠项行内 `− / +` 步进与 `快速结账` 弹窗，同时保留完整结算二级页 |
| **R2+ / R3 不可逆·高成本·连锁破坏** | 丢弃物品、高价/批量卖出与制作、5 万金栏位扩容、解雇佣兵/放生战宠、清空定制赛名单、删除已存阵容、训练进行中关闭健身房、连锁卸下/卸下全部插件 | 显式确认（共享 Modal 或 CommitBar 预览停顿）；佣兵含托管装备时解雇入口须前置拦截并提供直达「装备调配」页签入口 |

常态玩家文案统一执行术语净化：禁用 `Slot/Lease/Preview Token/Revision/Snapshot/Reconcile/Fallback/Commit/Authority/FlowRail/Pending/已标定/待标定/只读说明` 等工程或测试用语，统一以玩家词汇（
`栏位/格子/预设/托管/整理/对账中/暂不可用/确认`）表达，且不展示无行动价值的废话导语。

数量控件同时接收领域提供的合法意图上限 `A` 与当前可直接提交上限 `E`。
数字框、range 与键盘可达完整 `1..A`，`E` 只作为“可用”预设按钮和轨道标记，不能把超出余额/容量但仍合法的预览意图裁掉；
最终提交继续由权威 preview 阻断。
`A≤200` 使用线性轨道，`A>200` 使用对数位置映射，但 ARIA、方向键与回调始终表达真实数量：方向键 `±1`、Shift+方向键 `±5`、Home/End 到边界、PageUp/PageDown 跳实际数量级节点。
数字草稿只接受范围内整数；
空值、小数、负数或越界值保留在本地并显示关联错误，不触发 preview。
草稿存在时第一次 Esc 只撤销字段编辑，第二次 Esc 才交给二级页；
preview 临时锁定后必须复用行和控件节点，恢复原字段焦点与列表滚动。

**等待态呈现缓冲（B 类基线；V3 P1 已落地）**：短事务的“处理中”视觉可延后至多 `150ms`（`--wb-motion-pending-delay`）再显现；
单飞写锁、重复输入拦截与控件不可提交状态必须在输入当刻生效，成功呈现仍只在权威确认后发生；超过缓冲仍未回包时按现役 pending 呈现。

### 5.3 交互真实性与对象身份

玩家可见 control 必须真实投影当前 view 和 capability：激活后产生与文案一致的可观察效果，或 visibly disabled 并在同一上下文给出可读原因；
禁止可点外观配 silent no-op。
`hidden` 不只检查 DOM attribute，还必须在最终 computed style、命中区和 Tab 序列上同时隐藏；
feature/skin 的 `display` 规则不得把语义 hidden 重新显示。
HelpAction、tooltip、hover、focus 或打开说明永远不能成为业务 capability 的隐藏前置。

祖先 `aria-disabled` 或 pane-level busy class 不能替代子 EntityTile、nested button、input、tab 与 range 的真实投影；
同一领域局部状态必须向父容器和全部控制族输出一致的 `{inspectable, actionable, reason}`。
handler 因 reconcile、detaching、refresh 或 returning 拒绝时，对应控件不得仍显示 enabled 文案和命中区。

`browseFocus`、玩家 `selection`、`authoritySource` 与 `actionTarget` 是四种不同身份。
它们可以指向同一实体，但不得合并为模糊 `item`；
inventory exact ref 与 loadout exact ref 始终分型。
当前 authority source 必须持续可见并具有等价 ARIA 语义，source stale 时先撤销可提交性和旧高亮，再进入安全刷新/重选。

物品数据本身也保持三种正交身份：`name/itemName` 是内部规则键，`displayName` 是玩家文案，`icon` 是资产键。
稳定 DOM key、selector、request 与 mutation 可以使用内部规则键，但可见标题、实体名、当前浏览摘要、tooltip 标题、`aria-label`/accessible name 及文本搜索只能使用 `displayName`；
图标渲染只能把 `icon` 交给 `Icons.html` / `PanelTooltip.dynamicIconHtml`。
Web 不得用 `displayName || name`、`icon || name`、`iconName || itemName` 等 fallback 掩盖坏投影，也不得把内部名加入搜索索引或泄露到缺省 ARIA。
严格响应缺少任一非空三元组时应由领域 validator 拒绝整份投影；
确需玩家可读降级时使用明确的通用缺失文案/缺图态，不能显示内部规则键。
旧 `displayname`、KShop `item` 等拼写只允许在 migration canonical 登记的领域边界转换，presentation primitive 不提供通用别名适配。

每个决策面唯一主 CTA、提交状态和阻断原因位于非滚动 decision footer；
可滚层只承载差异、材料、返还、历史和长说明。
内容增长不得把确认按钮推离首屏。
`availability-blocked` 仍允许查看原因，原因维持正文对比度；
`interaction-disabled/busy` 只禁止控件，禁止用整卡或整条 CommitBar 的统一低 opacity 同时淡化解释文本。
EntityTile 的 `inspectable` 与 `actionable` 分离：blocked 实体可由 pointer/键盘查看原因，激活只解释原因且不得发送业务 intent。

异步目录至少区分 `unselected / loading / empty / error / ready`；
`0 / unknown / loading / error` 的计数也不得合并。
空态统一 `{kind, statement, nextStep}` 语义，不强制领域共用业务组件。
视图返回目标来自显式 view/overlay stack，不能以某 controller 或 DOM 是否曾实例化推断。
Host 的 `panel_esc` 明确区分 `reason="escape"|"backdrop"|"toggle"`，缺失 reason 只按 legacy `escape` 兼容；
共享 modal 仍先按焦点栈处理，但只有真实 `escape` 可以继续消费材料搜索、树层级等域内 Esc 状态，`backdrop/toggle` 不得伪装成 Esc。
共享 modal 作为最上层 transient 仍先行解散；
除此之外普通 `×`、backdrop 与 toggle 不被域内导航层级消费，守卫通过后一律执行 exact owner 的普通关闭（完整分层语义见 §5.5）。

### 5.4 Native 右侧条件槽

已迁至 [领域现役说明](workbench-ui-domain-notes.md#native-right-slot)（D 类，归属 NativeHud）；本节编号保留，供既有引用定位。

### 5.5 关闭语义分层（Esc / × / 返回）

关闭手势按三类层级分别固定语义，任何面板不得混用：transient（下拉、菜单、草稿编辑态、确认/帮助 modal）→ navigation（SecondaryPage 二级页、同壳 view 切换）→ panel root。

- Esc 逐层：一次只消费最上层，顺序固定为 transient → navigation → panel close；
  只有真实 `escape` reason 可以消费域内层级，`backdrop/toggle` 不得伪装成 Esc。
  二级页的 Esc = 返回上一级（只关闭二级页本身）。
- 任何可见的 `×` = 关闭整个面板：无论挂在主 header 还是二级页 header，经既有 busy/reconcile/写守卫后直接执行 exact owner 的普通关闭，不得只关闭当前二级页并停留在主页面。
  二级页打开时底层 header action 的引用计数抑制保持不变，但二级页必须在自己的 header 用 `bindClose` 投影 `×` 到面板级关闭，不得只提供 `‹ 返回`。
  面板级 `requestClose` 若含层级检查，必须为二级页 `×` 提供绕过层级检查的独立 commit 路径，禁止复用会被 presenter/modal 检查拦截的入口。
  唯一例外是纯预览/确认类 transient 覆盖层（纸娃娃放大预览、确认 modal 等），其 `×` 只解散自身。
- `‹ 返回` 是唯一“上一级”语义；
  `×` 不承担返回语义。
- 面板级 `×` 的位置恒定在最右端：主壳 header 的 `×` 位于 header actions 条末尾；
  二级页投影的 `×` 必须是其页头的最右端动作（与壳 `×` 同一角落），不得塞进 `‹ 返回`/帮助所在的左侧导航条，也不得夹在页头中部。
  语义契约的可发现性依赖位置一致性：用户在全工作台范围学到的“`×` 在右上”不能逐页重学；
  且 `‹ 返回`（退一级）与 `×`（全关）语义差异大、误触代价不对称，必须分端表达。

  位置契约的锚点是 `[data-secondary-action="close"]` 元素在页头 flex 序中最右，harness 以几何断言固定。
  transient 覆盖层的自身关闭控件不受本条约束。
- 真·确认/丢弃 modal：Esc 与自身关闭控件都只解散 modal 并把焦点还给 opener，不穿透到面板关闭。

正确基线：KShop 结算页 `×`（关结算 + 关面板）、Loot 整理页 `×`（重同步后直接关面板）、合成战备箱整理 `×`（直接 completeClose）。
NPC 商店二级页、战队佣兵/战宠培养页、Arena 定制赛 header `×` 的历史逐层语义按本节修订对齐；
各二级页 `×` 的位置曾左右两派并存（NPC/KShop/Loot 在左条、战队培养页在右端），统一收敛为页头最右端；
Esc 域内顺序仍以 §6 焦点合同为准。

### 5.6 意图连续性

> **现役合同（V3 P1 已落地）**：把 §2.3 的窗口身份与原位更新原则扩展到决策草稿和决策区节点。

- 同一对象重选不得重置玩家已编辑的数量、目标等级、有效预览与滚动；只有对象身份或权威条件实际变化时才重新初始化。
- 当前执行对象退出筛选或搜索结果时，必须清除执行目标并提示重新选择；带消耗的培养、制作与交易不得自动改选另一对象作为提交目标。
  焦点移到首项与形成新的提交目标是两回事。
- 背包、仓库与暂存区的“本页”计数及转移取当前可见的已占用格，提交时保留原槽位和租约。筛掉候选会撤销待确认的预览，迟到的预览也随之失效。已经提交的操作继续按原目标核对结果，重新提交须由玩家选择可见目标。
- 购物车、批量待办等独立清单保留各自语义，不受上述筛选规则影响。
- 数量编辑器、成本栏与主 CTA 在 preview 和回包期间保持节点稳定，只更新内容与状态并恢复字段焦点；不得以清空重建决策区实现刷新。
- 主 CTA 的可见文案表达动作与目标数量（例如“合成 5 份”“学习至 Lv.10”），代价留在相邻账本。

### 5.7 玩家反馈文案与错误码边界

> **现役合同（已落地并由静态门与运行时守卫双层保护）**：中央词典与守卫位于 `launcher/web/modules/player-feedback-copy.js`（全局 `PlayerCopy`），静态门为 `node tools/lint-player-feedback-copy.js`。

- **零内部词与零原始码直出**：玩家可见界面不得出现 `lease`、`token`、`revision`、`epoch`、`callId`、`wire`、`payload`、`schema`、`snapshot`、`reconcile`、`session`、`mount`、`Host`、`AS2`、`WebView`、`Bridge`、宿主、权威、快照、回包、协议、会话、挂载、实例、对账、落盘、未决、终态、写入、投递、送达未知、采信等内部架构词，也不得在错误码字典未命中时把原始 `snake_case` 错误码（如 `|| String(error)`、`+ data.error`）直接输出给玩家。
- **领域字典与兜底**：错误码字典未命中时统一改走 `PlayerCopy.text(code, {domain, verb, fallback})` 返回玩家动作句；`Toast.add` 运行时经 `PlayerCopy.sanitize` 拦截误拼入正文的 `snake_case` 原始码，把原文替换为玩家文案并将原始码保留在诊断通道。
- **异常三要素**：结果未知与异常阻断文案必须交代玩家动作、资产安全承诺（如不会重复扣除或物品保持原样）与明确的下一步动作；原始错误码仅通过 L2 参考号的脱敏“复制诊断信息”按钮或本地「测试诊断模式」暴露。
- **白名单范围**：纯开发/作者工具（`dev/`、`lut-lab/`、`map/authoring/`、`map-workbench`、`asset-workbench`、`archive-editor`、评审页）在 `tools/lint-player-feedback-copy.js` 显式登记白名单；生产玩家模块须保持 `0` 违规。

## 6. 命中区、键盘与焦点

- 图标控件透明命中区至少 `24×24px`；
  紧凑实体格和可点击卡至少 `44px`；
  主 CTA 高度至少 `40px`。
- 可视 glyph 可以小于命中区。
  紧凑商城加购、调制单拆等角落动作统一采用“小 glyph + 大 hitbox”，不能用放大按钮遮挡物品图主体。
- pointer 点击/拖拽必须有 Enter/Space 或明确快捷键等价；
  hover 才出现的信息必须由 `focus-visible` 同样触发。
- 所有可操作实体必须有包含名称与当前动作的 `aria-label`；
  仅写“加入”“查看”不合格。
- focus ring 必须可见、与 skin 协调且不能只依赖浏览器默认蓝框；
  禁止全局 `outline:none` 后不给替代。
- Ctrl+滚轮缩放、默认浏览器右键菜单与玩家 accelerator 属于 WebView2/Host 根输入策略，不在 feature 重复拦截。
  `WebView2BrowserPolicy` 已由 `WebOverlayForm` 与 `BootstrapPanel` 在 EnsureCore 后、首次 Navigate 前共同消费：生产默认关闭用户 zoom/pinch、accelerator、DevTools、默认右键、自动填充与密码保存；
  显式 `webView2DeveloperMode` / `CF7_WEBVIEW2_DEV_MODE` 只恢复未被 Host 热键合同保留的 browser accelerator、DevTools 与默认右键，普通滚轮、inspection wheel、系统 DPI、PanelScale 与 Host
  写入的 ZoomFactor 保持原路径。
  `KeyboardHook` / `HotkeyGuard` 仍保留 `Ctrl+W/R/P/O/F/Q`，所以开发态以 `F5` 作为浏览器 reload 正例；
  `Ctrl+R` 继续服从 Host 合同，不能作为“开发 accelerator 已恢复”的断言。
  `tools/audit-workbench-ui.js` 的责任边界仅为 Web/CSS/发布接线，不解析 C#；
  Host 行为由 `WebView2BrowserPolicyTests` 和真实双宿主 smoke 证明。

  自动策略矩阵和双宿主接线已覆盖；
  当前 exact candidate 已在本机 150% DPI 下完成 Bootstrap/Overlay 的 production/development 实机 smoke，100% DPI 与真实触控/触控板 pinch 仍缺物理设备证据，不得写成完整 D 批 E2E。

模态框与二级页必须：设置可关联标题、把焦点移入、trap Tab/Shift+Tab、使背景 inert/不可聚焦、Esc 按域规则关闭、关闭后归还 opener。
二级页不是普通 DOM `display` 切换；
它与 modal 共用焦点栈和底层禁用语义。
各领域的域内 Esc 顺序（例如角色构筑）见领域现役说明，仍须服从本节与 §5.5。

双栏工作台把帮助能力视为标配，而不是每个领域临时造按钮：只要存在拖拽替代路径、批量暂存、快捷键、二级结算或会随模式变化的隐含状态，就必须在关闭按钮前挂载唯一 `HelpAction`。
入口固定使用共享 `?` 样式，打开共享 modal，零业务消息、零持久化打开态，并继承 inert、Esc 和 opener focus restore。
帮助正文仍由领域负责：KShop 说明单击加购与结算页数量；
战备箱说明精确放置、拖拽、`Ctrl+单击`、批量存取/取消/执行；
材料档案说明密度、筛选、来源/用途与键盘浏览。
storage/tuning/build 等同壳模式切换只更新同一入口内容和可用态，不得并存多个领域帮助按钮。

## 7. 动效语言

| 类别 | 时长 | 用途 |
|------|------|------|
| `micro` | `90–120ms` | hover、focus、press |
| `standard` | `140–180ms` | 选择、状态切换 |
| `structural` | `180–220ms` | 二级页、决策区切换 |
| `reject` | 约 `250ms`，最多两次 | 明确拒绝反馈 |
| `busy/ambient` | `900–1800ms` | 权威等待或唯一环境核心 |

动效只表达选择源、目标接受/拒绝、权威等待和提交结果。
默认只变 `opacity/transform/color/border-color`，禁止 `transition:all`、循环装饰普通可用控件或通过宽高动画推动布局。

`prefers-reduced-motion: reduce` 在工作台根统一关闭 pulse、shake、travel 和非必要 transform，持续状态改用静态 outline/图标/文案。
任何新增 keyframes 必须在同一变更中提供 reduced-motion 结果，并由 atlas 的 reduced 场景验证 computed style。

> **现役实现（ADR G1 已完成）**：KShop settlement、NPC settlement 与 NPC help 三个 shell-level consumer 不再用 unlayered skin 声明接管 `position/inset/z-index/display`。
> 它们由 `.workbench-secondary-page` 统一保持 `display:grid`、`z-index:55` 和 header 下沿结构盒，normal 模式以 structural token 完成约 `210ms` 的 opacity/transform 进退场；
> 同一 task 内 mount 后立即 open 也必须先提交 inactive 几何。
> reduced-motion 必须直接得到 `transition-duration:0s`、无动画、无 transform 的可见或隐藏静态终态。
> `.npcshop-space-page` 是 settlement 内嵌 organizer，长期保留 host-local `inset:0 / z-index:4 / display:none|grid`，不得迁升为 shell page；
> Character Stats 与 Doll Preview 的 full-body geometry 也仍由各自 host 持有。

> **现役实现（ADR G3 已完成）**：`skills/entities/inventory/core/equipment-tuning/skins/character-build/components` 与 `foundation-rest.css` 中现役 KShop consumer 已按职责消费
> micro/standard/reject/busy/ambient token；
> 过渡与三类语义 animation 均消费现有 `--wb-ease-standard`，过渡属性限定在允许集合。
> 领域无关的 `wb-pulse-busy`、`wb-reject-pulse` keyframes 由 shared motion 域持有，Skills reject 使用 `--wb-role-reject`，Equipment Tuning 的唯一 ambient core 保留在 feature 同
> 域但改用 ambient token。
> normal/reduced computed fixture 同时证明 busy/reject 动画按 token 执行、reduced 下动画归零且状态图标、outline 与文案不消失。
> 该批明确没有扫描或改写 lockbox/非工作台 `transition:all`，也没有新增 JS helper、全局 `!important` 或第二套 easing/token。

> **现役实现（ADR G4 已完成）**：工作台 `skins.css` 与 `character-build.css` 已删除 `.001s/.001ms` 伪关闭；
> Loot 与 Equipment Inspector 不再复制 shell root 已覆盖的 reduced 声明，Equipment Tuning 的本地 reduced block 只保留必要的静态 `opacity:.55` 补偿。
> shared root 是 `.workbench-shell` 内 pulse、shake、travel、transform 与 transition 的唯一关闭点；
> SecondaryPage 的 `visibility 0s linear` 延迟离场合同原样保留。
> `#panel-tooltip` 位于 shell 外，因此 shared motion 以 `#panel-container` 的 exact `kshop/workbench/npcshop/crafting/skills/loot` owner 关闭其 busy pulse；
> `tasks` 等非工作台 panel 的反例仍保持正常 pulse，禁止用全局 tooltip selector 扩大影响。
> Character renderer、Equipment Inspector 与 Tuning 图标现有的直接 `matchMedia` 分支均已由真实 normal/reduced fixture 证明能停掉 renderer、transition 或动画并保留静态结果；
> 当前只有这三个有界 consumer，故不新增共享 helper、registry 或 preference listener。
> 非工作台 `task_panel.css` 中的 `0.001s` 仍是明确的范围外存量，不得把 G4 写成全站清零。

> **目标态（未完整实装；
> 见 ADR G6+）**：历史 outline shorthand 与 G2 bridge 已由 G5 退出；
> 其他 feature 对 shared structural motion 的 unlayered 绕过和 named-layer 扩围仍须分批完成。
> 只有未来出现多个需要共同生命周期管理的 JS 帧循环时，才评估提取窄 `prefersReducedMotion()` helper；
> 不得为形式统一预建 registry/listener。
> SecondaryPage 和 state motion 是否统一继续以最终 computed style 与行为为准。

## 8. 生命周期与资源所有权

共享视图生命周期为 `mount → activate → deactivate → unmount → destroy`。
`destroy` 必须幂等；
进入 destroy 后必须先封闭 mount/activate/destroy 重入，再释放 session、host 与 lifetime，不能让销毁回调复活半个实例。
重复 open/close/rebind 后 listener、timer、RAF、ResizeObserver、tooltip 和 pending callback 数量不得增长。

每个面板实例持有唯一 session/epoch。
异步回调在应用前验证 panel instance、session epoch、operation kind 与 intent revision；
旧实例回包只能被丢弃。
批量 snapshot 必须验证请求容器 exact-set、唯一性和 window 参数后再原子应用。

资源清理由 `DisposableStack` 或等价共享 primitive 登记；
禁止让业务模块以散落的 `removeEventListener/clearTimeout/disconnect` 猜测清理。
共享 primitive 不拥有领域 lease/token，领域 coordinator 不持有 DOM。

当前实现边界固定为：

- `panel-runtime.js`：全局唯一 `PanelResponseRouter` Bridge response listener，`PanelRequestMux` 负责 generation、latest-wins、timeout 与 send failure；
  领域模块不得再安装直接 response listener；
- `workbench-lifecycle.js`：`DisposableStack`、`PanelLifecycle`（失败挂载/激活必须回滚）、纯呈现 `PanelPrefs`（显式排除 `stage-select`/`stage_select`）与 `KeyHints`（`cf7.workbench.keyHints` 同步根属性 `data-wb-keyhints`，提示徽章走 CSS `content: attr(data-keyhint) / ""` 不污染无障碍名）；
- `workbench-focus.js`：栈式 `FocusScope`，统一初始焦点、Tab 环、Esc、opener restore 与祖先 `hidden/inert/aria-hidden` 排除；
  多层 scope 对底层 suppression 采用引用计数，乱序关闭也必须精确还原；
- `workbench-primitives.js`：EntityTile、ItemCard、InteractionBroker、PointerDragController 等中性 UI/交互 primitive；
- `workbench-components.js`：SecondaryPage、ChoiceGroup、Dropdown、CommitBar、HelpAction、OwnedInventoryPane、QuantityControl；
  所有 open/close/destroy 回调都必须容忍重入和异常，并保持 DOM、focus stack 与业务 active 状态一致。
  Dropdown 只拥有单值 listbox 的 expanded/selected、Arrow/Enter/Space/Esc/Tab、outside-close 与 document listener 清理，不拥有领域排序或筛选；
  Esc 还焦 trigger，Tab 关闭但不抢焦。
  HelpAction 只拥有标准顶栏入口、更新和 listener/DOM 清理，并把领域文案交给 shell modal；
  并列 SecondaryPage 按打开顺序形成模态栈，只允许顶层页进入可访问树；
  关闭顶层恢复下层，关闭被覆盖下层不得在后续 unwind 中复活，焦点须沿 opener 链跳过已关闭页。
  QuantityControl 只同步数字输入、range、步进/预设按钮、`A/E` 标记及其生命周期；

  领域必须分别提供合法上限与当前可直接提交上限，并按 `number/range/increment/maximum` 原因解释意图，组件本身不计算价格、容量或可提交性。
- `workbench-inspection-viewport.js`：共享瞬态 inspection camera，只拥有 Canvas presentation transform、wheel/键盘/拖拽与控制按钮；
  不创建 renderer/Canvas，不持有领域 selection、authority 或持久偏好，deactivate/close 必须复位且 inactive 时不得消费输入。
- 领域叶模块（装备调制写入/对账生命周期、角色构筑拆分边界）见领域现役说明，同样不得扩成第二套领域状态机。

`Panels` 的生产挂载必须 fail-closed：初始/懒注册缺失、`create()` 抛错或返回非 `Element`、append 失败、`onOpen/onRebind` 返回 `false` 或抛错，都清掉半挂载 DOM/active 状态，并向 Host 对 incoming initDa
ta 的 exact `panelInstanceId` 最多发送一次 close；
不能误关旧 owner，也不能留下可被迟到 callback 复活的 pending intent。
same-active 新 rebind 先退休旧 required-assets/lazy pending，再以新 initData 为唯一意图；
lazy loader 同步抛错、返回非 thenable 或异步拒绝均走同一失败关闭。
普通 close 先归零 visual/owner，再隔离 `onClose` 异常；
force-close 额外隔离 `onForceClose`，`Bridge.send` 异常同样不得破坏清理。
create/append/rebind 失败后的节点、active owner、pending open、focus 与领域状态都必须归零，且由 `test-panel-runtime.js` 覆盖精确 owner 与“恰好一次”语义。

共享异步 tooltip 的核心状态固定为一个 pointer owner 和一个 keyboard owner，pointer 展示优先。
共享层以 document capture 的 `pointerdown` / `keydown` 判定输入模态；
focus 只有由键盘导航取得时才登记 keyboard owner，鼠标/笔点击造成的 DOM focus 必须撤权。
pointer 离开后最多恢复仍连接、仍匹配真实 `document.activeElement` 且未被 suppression 的当前 keyboard owner；
不保存 owner 历史栈，也不接受领域 `restoreOn…`、`focusMode` 等恢复策略开关。
无 owner 的 `hide()` 是确定性 dismiss；
固定检视器另有独立 owner，普通 hover 不得覆盖它。

每个 panel/view 实例必须持有一个 tooltip scope；
关闭、rebind 或整树替换时由 scope/disposable 一次性销毁域内 binding，`clearElement/releaseTree` 必须在节点脱离 DOM 前执行。
恢复前还要复核 scope 活性、节点 `isConnected` 与真实 `document.activeElement`，不能依赖浏览器一定派发 `pointerleave/focusout`。
迟到回包不得复活 detached owner，`debugState` 的 detached binding 在稳定关闭后必须为 0。

tooltip 内容由 [TypeScript 内容引擎](../launcher/tooltip-engine/README.md) 生成结构化文档及兼容 HTML；
intro/desc 双栏只规定呈现，交互宿主必须从下列三种 profile 中显式选择；
定位方式 `showAtMouse/showAnchored` 不再暗含长文本交互能力：

- `simple-tooltip`：只用于有界短提示。
  触发物与浮层可保留复合 hover，但领域不得把必须滚完才能理解或需要按钮/链接的正文塞进该 profile；
  若内容增长为长文，应迁到 dense 或固定检视器。
- `dense-inspect`：用于物品格、装备栏、技能格等密集相邻目标。
  基础内容立即出现、异步 rich 回包在同一 owner 内连续替换；
  浮层始终 `pointer-events:none`，允许视觉覆盖相邻格，却不得改变底层 hit-test 或迫使鼠标寻找空地。
  只有正文实际溢出时才启动稳定停留门：默认 320ms，明显快速移动会重置进度；
  owner 和浮层同步播报 pending/inspect 状态，浮层状态位于内容流顶部的预留模式条，禁止绝对定位压住正文；
  模式条宽度跟随文案而非撑满双栏总宽，进入 inspect 1.2s 后折叠为 2px accent 细条把纵向空间还给正文（reduced-motion 下保持完整静态条），pending 态不做折叠。
  进入 inspect 时 owner 以一次外扩确认和稳定外轮廓提供就近反馈，轮廓不得被领域 hover 样式吞掉。
  进入 inspect 后仍由原 owner 接收滚轮并滚动正文；到达正文顶/底边界时先保留 2 拍宽限防误滑，反向滚轮立即回滚正文并清零边界计数，宽限耗尽后把滚轮事件释放回宿主滚动区，当宿主祖先实际发生滚动时退出检视；
  键盘 focus 可用 `PageUp/PageDown` 或 `Alt+↑/↓` 立即进入。
  正文滚动条保留 WebView2 原生滚动语义但使用 6px 无箭头皮肤，pending/inspect 分别以琥珀/绿色滑块表达状态；
  由于浮层不命中，它只表示阅读位置，不提供 hover 或可拖拽暗示。
  Esc 分两层：指针仍停留在 owner 上时（document capture 拦截）只退出检视回到 scan、浮层继续跟随指针，不冒泡给面板层；

  键盘 focus 路径由 owner 节点自身处理，直接关闭整个 tooltip。
  离开 owner、切到新 owner、拖拽/选择抑制、窗口 blur、祖先容器滚动、`PanelTooltip.hide()`、Esc、整树替换、rebind 或 close 都立即退出检视，且迟到的异步 rich 回包或非新指针触发的 `refresh()`/`focusout` 不得在没有新指针输入前静默重入 `inspect`；
  玩家不需要、也不应尝试把鼠标移入浮层。
- `pinned-inspector`：只由显式激活打开，作为稳定侧栏独立滚动；
  普通 hover 不得覆盖。
  它的独立滚动 body 使用 7px 无箭头滑块，并提供 hover/active 反馈，明确区别于 dense 的只读位置指示器。
  它以关闭按钮、Esc、配置允许的 outside click 或下一次显式检视退出，若加入操作控件则按 popover/dialog 的焦点合同设计。
  header 通过 `showPinned` 的 `opts.title` 常驻展示实体 displayName（缺省“物品检视”），Esc 提示降级为独立 chip，不再用静态状态文案占据标题位；
  desc 在壳内锁 `width:100%`，JS 不做内容估算写宽。
  外壳与内容面板同属 AS2 Symbol 274 灰族主题（`--tt-shell-bg` token，cyberpunk 主题经同一 token 切换），阅读排版不受 AS2 复刻约束（行距 1.4/1.45、面板内边距 8px）；
  外壳 max-height 按 `--cf7-overlay-scale` 折算，保证 scale>1 视口下物理像素不越界。
  KShop 商品激活使用右侧固定检视栏；
  Character 已装备区与候选区继续使用区域级锚点的 dense rail，因此“把装备区视作整体”是正式空间分区策略，不是失败避让的临时补丁。

几何仍由 Web 浮层系统负责：按 left/right/top/bottom 做视口碰撞选择并保留至少 `10px` anchor gap，最后夹紧 `8px` viewport inset；
同一次展示侧向锁定，basic→rich、字体或图片迟到只按原侧重测，原侧主轴确实放不下才重选。
区域级 `anchor/placement` 用于稳定一组目标的阅读位置，而不是追着鼠标左右闪烁。
并排双栏超出视口时转为纵向；
覆盖相邻格对 dense profile 是允许的视觉结果，视口越界、源格命中丢失、profile 漂移才是失败。
`buildItemRichHtml` 的 `suffix` 统一包进 `.flash-tt-suffix` 底条（自带渐变底色、横跨双栏总宽、向右渐隐），rich 模式外层透明，不允许裸文字后缀直接浮在背后面板内容上。

Tooltip 的当前内容回归按 [内容引擎 README](../launcher/tooltip-engine/README.md)；
布局使用 `node launcher/perf/tooltip-audit/runner.js`，交互使用 `node launcher/perf/tooltip-interaction/runner.js`。
内容语料覆盖、视口碰撞、密集格非命中、滚轮边界、异步 owner 交接和 scope 销毁分别核查；
历史数量不作当前输入覆盖证明。

## 9. 组件边界

推荐共享边界：

> **实现状态**：`InventoryWorkbenchHeaderProjection` 已在 G0 落地，带封闭 `profile` 的 `DualPaneShell` 已在 E 批落地。
> 本轮没有创建共享 scroll-surface utility；
> 现役只在 `.inventory-owned-grid`、Loot 两个滚动面和 `.equipment-tuning-detail` 使用领域级 exact scrollbar CSS。
> 只有未来出现多个同因变化、且可由真实 overflow/computed fixture 证明一致的消费者时，才评估抽取窄 utility。

`InventoryWorkbenchHeaderProjection` 输出的 `disabled + reason` 是“可解释阻断”，不是应由原生 `button.disabled` 吞掉的静默禁用：action 保持真实 pointer/keyboard 激活路径与
`aria-disabled="true"`，统一守卫先显示现有 `onBlocked` 原因并阻止原 handler；
只有 disabled 且没有 reason 的内部不可用态才使用原生 `disabled`。
阻断投影必须保留初始 accessible name（Close 以“关闭工作台”为前缀），Close 的 reason 还须明确“完成后才能关闭工作台”，并把生产音频 capture 先读到的 `data-audio-cue` 原子切为 `error`；
恢复可用时同时还原原名/原 cue，清理 reason、临时 title/ARIA 与禁用属性。
Character Build 的 stats、off 呈现中的 skills/storage 与 close 共用这一 feature-local 机械，不建立全局 disabled-action abstraction；
真实 Edge fixture 必须证明可见 stats/close 仍有命中区、DOM 激活只出现对应动作原因/error cue，且零 stats/navigation/close 穿透。

| primitive | 共享职责 | 不应承担 |
|-----------|----------|----------|
| `DualPaneShell` | 画布、header、profile、slot、FlowRail；`slotMarkers` 默认关闭（`false`），仅显式传 `slotMarkers:true` 时挂载 L/R marker 条；关闭时 root 与 slot frame 投影 `data-slot-markers="off"`，core.css 以槽级选择器收单行 grid，frame aria-label 仍保留栏位语义 | 领域请求与 ViewModel |
| `WorkbenchDialog/SecondaryPage` | focus stack、inert、Esc、opener restore | 交易/学习/调制规则 |
| feature `HeaderProjection` / `ChoiceGroup` | 当前 view 的 action 可见/禁用/标签纯投影；ChoiceGroup 负责 pressed/disabled 机械 | action descriptor DSL、动态 toolbar registry、领域路由与 wire |
| `Dropdown` | 单值 listbox 的键盘、outside-close、焦点归还与销毁 | 领域 comparator、持久偏好、权威筛选与数据排序 |
| `HelpAction` | 唯一标准 `?` 入口、领域 spec 更新、modal 转交与确定性销毁 | 领域教程文案、业务请求与持久状态 |
| `EntityTile/ItemGrid` | 几何、密度、状态 slots、键盘入口 | 物品 taxonomy 与价格 |
| `EnemyPortraits` / `MercPortraits` / `entity-portrait-art` | 怪物 `portraitRef + variant` 的 SVG→PNG→旧图→锁定图回退；佣兵外观投影经 dressup battle rig 生成可缓存胸像；两路都负责迟到加载 fence 与领域无关 fail-soft，透明怪物主体共享氛围舞台 | 怪物来源裁决、人审签署、领域身份生成、佣兵战斗权威、Arena/Team 布局与业务权威 |

库存、请求与资源组件：

| primitive | 共享职责 | 不应承担 |
|-----------|----------|----------|
| `OwnedInventoryPane` | pager/filter/sort/grid/selection 机械能力 | transfer/sell/discard 权限裁决 |
| `AuthorityPreview` 模式 / `CommitBar` | browse → preview → commit → reconcile 阶段；固定阻断原因、状态和单 CTA | 通用领域 preview schema、token 校验和 commit |
| `QuantityControl` | 严格整数输入、线性/对数 range、真实数量键盘步进、`− / + / +5 / 可用`、`A/E` 标记、焦点与 listener 生命周期 | 价格、容量、两类上限来源和 commit 权威 |
| 领域级 exact scrollbar CSS | 在 `.inventory-owned-grid`、Loot 两个滚动面和 `.equipment-tuning-detail` 上提供 stable gutter、窄轨、track/thumb/hover/button/corner 与 focus 角色 | 全局 utility、`overflow/max-height`、滚动窗口身份、scroll/focus restore、JS/DOM wrapper |
| `WorkbenchInspectionViewport` | Canvas-only 瞬态缩放/平移、全貌复位、输入与控制按钮 | renderer、领域预览状态、持久相机 |
| `PanelRequestMux/Router` | callId、timeout、session 分发 | 各领域 envelope validator 与 reconcile 策略 |
| `DisposableStack` | 幂等清理 | 业务状态 |

共享层只抽“相同原因而变化”的部分。
仅 DOM 相似、但 authority 或失败恢复不同的代码不得为了减少行数合并。

物理拆分遵循“facade 只编排、presenter 只投影、runtime 才持有领域时序”：KShop 的 cart/catalog/owned/tooltip、Inventory Workbench 的 config/header/quick-transfer/owned-view/storage c
ontroller、NPC 的 secondary pages、Skills 的 library/loadout/trainer/interactions/render/diagnostics、Equipment Tuning 的 model/render，以及 Character Build 的 sessi
on/view/controller/mutation/action-view/tuning-adapter/tuning/slot-transition/pose/template/stats-view/doll-preview 均为显式依赖模块。
各模块不得自行拥有第二个 Bridge response listener、跨面板 session 或不属于本模块的 authority token；
懒加载表必须先加载共享 runtime/生命周期/焦点/primitive/component/inspection viewport，再加载 feature module，最后加载 facade。

跨面板导航（整备菜单、Skills/Materials/Intelligence 返回、调制直达入口与 Workbench view stack）的现役合同见 [领域现役说明](workbench-ui-domain-notes.md#preparation-navigation)；
跨层完整契约见 [迁移护栏 §2.5](as2-web-panel-migration.md#25-角色构筑会话默认入口与双向导航屏障复核至-2026-07-29-工作树)。

## 10. CSS 级联与文件治理

当前 `css/panels.css` 是纯 `@import` facade；
XML 生成的 `../generated/font-catalog.css` 固定为第一项，历史样式再按原顺序保存在 `panels/foundation-top.css`、`panels/foundation-rest.css`、`panels/features.css`，工作台样式物理拆为
`workbench/` 下的 `tokens/core/profiles/arena/inventory/skins/entities/crafting`、
`equipment-inspector/skills/equipment-tuning/components`、`character-build/character-build-stats/team/states/motion/utilities` 各 `.css` 文件（`arena.css` 紧随 fe
atures.css 导入——P1c 自 features.css 尾段拆出，级联位置原位保持；
`team.css` 为战队双栏工作台基座）。
`profiles.css` 紧随 core 导入并独占壳级 profile tracks，`utilities.css` 保持最后一个 unlayered compatibility import。
`tools/lib/read-css-bundle.js` 以与浏览器相同的顺序递归解析，拒绝循环、越根和丢失的外部 import；
字体生成物使 bundle 安全根提升为 `launcher/web/`，仍不得越出 Web 根。
静态审计必须扫描聚合结果而不是只扫 facade。
`launcher/build.ps1` 必须调用 `tools/check-workbench-css-bundle.js`，因此 transitive import 与本地 `url()` 闭包也是 candidate build 的 fail-fast 门；
checker 与 reader 本身属于 runtime build recipe 身份输入。

新共享规则已使用 `workbench.components → workbench.states → workbench.motion` named layers；
历史 feature/skin 仍暂时保持 unlayered，以避免物理拆分同时重排既有级联。
下一阶段的目标层序仍为 `tokens → reset/base → shell → components → states → feature → skin → utilities`，但只有在跨面板截图与 computed style 对照稳定后才迁移旧规则。
组件 selector 不得依赖面板祖先超过一层；
skin 通过 token 或明确 `data-workbench-skin` 覆盖。
语义 hidden 的迁移例外登记为 `WB-HIDDEN-001`：`utilities.css` 作为 `panels.css` 最后一个、且不进入 named layer 的 import，使用
`.workbench-shell [hidden] { display:none !important; }` 压过现役 unlayered feature/skin；
静态门拒绝任何可见 `display:... !important` 反向覆盖。
该例外只能在历史 feature/skin 完成分层并通过 computed display / hitbox / Tab 矩阵后退出；
其他 `!important` 不得借此获得许可。

现役 feature/skin 的 unlayered 状态规则也意味着 named `workbench.states` 不能单独收敛所有终态。
`states.css` 因此在 named baseline 之后保留两个窄的 terminal unlayered convergence：disabled `ChoiceGroup` 的 option，以及 blocked `CommitBar` 的主按钮/状态文案；
它们只降低控件能量，不给父容器或阻断原因设置 opacity。
规则位于 feature/skin 之后、使用封闭语义属性与足够 specificity，当前不需要 `!important`；
若未来出现更高 specificity 冲突，必须先以真实 computed fixture 复现，再收窄 selector，确需 priority 时另行登记 ledger 理由和退出条件，禁止顺手把整组 opacity 或全局 disabled utility 加回来。
Tuning 与 Loot 的活体 harness 分别证明原因/选中态、CTA/status opacity、对比度、尺寸和原生聚焦语义。

G5 已退出 G2 的 unlayered focus bridge：历史 feature/skin 的 `outline:none/0` 已删除，`states.css` 的 named baseline 现在是生产 focus ring 唯一来源，并由 `WB135` 拒绝 bridge 或其他未登记 u
nlayered focus outline 回流。
无 skin 的 Loot、KShop 全控制族、Character slot/stats scroll 与 atlas 的 computed fixture 共同守门；
`.character-build-slot` 只因 inner card 已消费 focus role 而保留 exact outer/inner 例外及 selected+focus 断言。

resolved `panels.css` 闭包中的全部现役 `!important` 由 `tools/workbench-important-ledger.json` 按文件登记上限、分类、原因与退出条件；
未登记文件、计数增长、无理由条目或清理后不在同轮降低台账都会使 strict audit 失败。
`WB-HIDDEN-001` 是迁移期间唯一新增的 semantic-hidden priority 例外；
其他登记项只是待下降的历史兼容债务或 reduced-motion 跨 unlayered surface 的暂时语义例外，登记不等于认可继续扩张。

历史寄生类名 `.kshop-workbench` 已随双栏工作台 V2 R2 退场，不再挂载于任何生产面板或测试壳；
皮肤与玩家态密度选择器统一定位于正交的 `[data-workbench-skin]` 与 `.workbench-shell`，面板身份由 `data-workbench-skin`（`shop | inventory | character | crafting | npcshop | skills | team | arena | terminal | archive`）与领域 controller 决定。

新 selector、字号、transition、animation 和颜色必须通过静态治理门。
F0 已把 commit `c96f4c3d750561022b706c72a4d53050431e627d` 冻结为不可改写的债务基线：触碰行必须清零，当前树的裸颜色、9px 玩家中文、裸 duration/easing 与 `transition:all` 总数不得高于基线。
开发检查使用 Git baseline/touched-line 证据；
生产 release policy 另外执行 history-independent 的 `--release-tree --strict-warnings`，只接收当前树低于 checked-in ceiling 的结果，并执行 ratchet 回归。
当前 exact ceiling 以[受跟踪的单调上限](../tools/workbench-ui-ratchet-baseline.json)为机器真源；
剩余 9px 只允许短数字、角标、符号和技术刻度。
基线债务仍然存在，门通过不等价于所有旧色值或 skin 结构已经清零。

> **现役门（ADR E 已完成）**：`tools/workbench-ui-ratchet-baseline.json` 通过 `explicit-e-batch-handshake` 显式启用 profile gate。
> `WB128` 要求门握手完整；
> 扫描器计入每个直接 `new ...DualPaneShell(...)`，只接受没有 spread/computed key/重复 `profile` 的封闭 options object literal，其中 profile 是合法字符串字面量，或所有结果叶子均为合法字符串字面量的条件表达式；
> 非对象实参、shorthand、逻辑 fallback、arrow value、覆盖键与非法叶子都 fail closed。
> 结构探针刻意只守可稳定证明的 literal 子语法：源码只有一个 `DualPaneShell` 声明，构造器顶层只有一个不可变 `const` 直接调用 `WorkbenchShellProfile.requireProfile(options.profile)`；
> 验证前不得出现明确的 `this._root =`、构造器 `return` 或直接 `throw`，validated binding 不得被重赋值；
> 随后只能有一次顶层直接 `this._root.setAttribute("data-profile", validated)` literal 写入。
> 它不是通用 JavaScript CFG 或动态键/API 分类器；
> 真实时序与次数由既有 Focus/Fake DOM 行为门证明：缺失/空 options 都以 `TypeError` 在零 DOM、零 attribute mutation 前失败，合法构造只对 exact root 写一次已验证值，非法 `setProfile` 零写、合法转换恰好一写。
> 生产 consumer/count 清单与直接引用方式一并冻结，别名、解构、bracket/Reflect 间接引用默认失败；
> 合法 profile 列表由运行时 `workbench-profile.js` 以 frozen `validProfiles` 单源导出，ratchet 与 profile 纯 Node 叶门直接消费，禁止维护副本。

> `WB129` 拒绝 feature 壳级 `grid-template-columns/rows` 覆盖以及无理由/无退出条件的例外。

现役 F 门已按“触碰模块清零、全局债务只降不升”执行：触碰行不得新增裸颜色、裸 duration/easing、8px 玩家文字或让 9px 中文承担正文/条件/错误。
本轮已把长中文正文/条件/原因提升到至少 10px、主标签/名称/按钮提升到至少 11px，并只给 `.inventory-owned-grid`、Loot 双滚动面和 `.equipment-tuning-detail` 接入 exact 7px themed stable scrollbar；
KShop categories 2px、NPC popover 6px 与 legacy 4px grid 保持各自已验证身份。
生产 `DualPaneShell` 缺合法 profile 必须直接失败，feature 覆盖壳级 `grid-template-*` 默认失败，受控例外必须登记理由与退出条件。
静态门继续与真实 overflow/computed fixture 成对验收，不能以 token 或 selector 存在冒充规范已经生效。

## 11. Visual atlas 与验证矩阵

参数化 atlas 位于 [tools/visual/workbench-atlas.html](../tools/visual/workbench-atlas.html)，当前由两个场景族组成：

- 共享合成族：`3` 视口（`1024×576` / `1366×768` / `1920×1080`）× `2` 密度（`full` / `compact`）× `2` 焦点态 × `2` 动效偏好 × `2` 页面层级（主双栏 / secondary page）= `48` case；
- Arena 真实 feature 族：`3` 视口 × `3` 挑战→结算映射（`default→success` / `selected→failed` / `blocked→error`）× `2` 动效偏好 = `18` case。
  每个 case 先验生产 `catalog-decision` 挑战态，再经 `Panels.close() → Bridge panel_cmd → Panels.open(custom_result)` 宿主生命周期切到结算页，最终截图也固定在结算态。

合计 `48 + 18 = 66` 个场景。
自动 runner：

```powershell
node tools/test-panel-toast.js
node tools/lint-player-feedback-copy.js
node tools/run-panel-feedback-harness.js
node tools/run-workbench-visual-atlas.js
node tools/test-panel-toast.js
node tools/lint-player-feedback-copy.js
node tools/run-panel-feedback-harness.js
node tools/run-workbench-visual-atlas.js --shot-dir=tmp/workbench-visual-atlas
node tools/audit-workbench-ui.js --strict-warnings
node tools/check-workbench-css-bundle.js
node tools/test-workbench-inspection-viewport.js
node tools/test-panel-lazy-loader-browser.js
node tools/run-item-grid-visual-matrix.js --shot=tmp/item-grid-visual-matrix.png
```

runner 的 error 表示几何、溢出、焦点、命中区、二级页覆盖或结构契约失败；
warning 表示 reduced-motion 仍有动画等已登记债务。
F0 之后 `--strict-warnings` 还会执行 touched-line / baseline ratchet；
历史债务由冻结基线控制，不靠把既有债务重新打印成 warning 制造假红。
模块递归审计只消费产品源码，显式排除 `dev/`、`node_modules/` 与 `.test-dist/`；
本地依赖和测试构建既不属于 release tree，也不得因体积或压缩源码拖慢、污染产品模块合同。

| 改动面 | 必跑 |
|--------|------|
| 共享 shell/entity/state/motion/CSS token/inspection viewport | static audit + 66 场景 atlas + inspection viewport Node gate + item-grid matrix |
| KShop / NPC / Crafting / Inventory / Skills / Tuning feature | 上述共享门 + 对应 feature harness |
| focus/modal/secondary page | atlas focus/secondary 场景 + 键盘人工走查 |
| reduced-motion/keyframes | atlas reduced 场景 + computed animation/transition 断言 |
| Host / AS2 authority | 本文门之外叠加 [跨层验证](testing-guide.md#cross-layer) 与迁移护栏 [§8 验证门槛](as2-web-panel-migration.md#8-验证门槛)、xUnit、Flash fresh trace 与真机手测 |

截图用于人眼比较，不单独构成像素级通过证据；
字体、Edge/WebView2 版本和资源闭包稳定前不启用脆弱的全图像素 golden。
atlas 证明共享合同，不能替代各领域真实数据、滚动极值、中文长文案和游戏内动效验收。

现役 66 场景中，48 case 仍使用一套 synthetic shop/catalog DOM，三个 16:9 viewport 在固定 1024×576 逻辑画布下主要属于 scale/DPI 样本；
新增 18 case 加载 Arena 生产 24-script 闭包与 dev transport fixture，覆盖挑战决策态、结算成功/委托失败/结果错误条、焦点、命中区、横向溢出、语义状态色与 reduced-motion。
整体 atlas 仍不能单独证明六种 profile、其它领域的真实 header action budget、长材料下固定 CTA 或 blocked/selected/busy 联合状态。
G2/G5 的 input/select/range/EntityTile/scroll 与 selected+focus 结论来自 KShop、Loot 和 Character 的真实 computed fixture，不能倒推为 atlas 单独覆盖了这些控制族。

> **现役证据（ADR E 已完成）**：六种生产 profile 都已有至少一个真实 feature DOM/fixture：KShop/NPC/Crafting recipes 覆盖 `catalog-decision`，Crafting materials 覆盖 `archive-reference`
> ，KShop inventory/Storage/Loot 覆盖 `transfer-pair`，Skills manage 覆盖 `library-action-strip`，Skills trainer/standalone Tuning 覆盖 `library-decision`，Character
> Build/Stats underlay 覆盖 `character-build`。
> 领域矩阵在真实 1024×576 最低逻辑画布上检查横向溢出、computed split、长中文/长列表、blocked/busy、固定 CTA 命中与键盘焦点；
> root CommitBar 与 body footer 也分别按 exact 结构标记验证。
> 共享 atlas 继续保留，不与领域 harness 相互替代。

> **现役证据（ADR G2/G5 已完成）**：KShop production fixture 对 button、EntityTile、input、select、range 及 selected+focus 做最终 computed token 断言；
> Loot 以没有 `data-workbench-skin` 的真实 `transfer-pair` root 证明 named focus baseline 不依赖可选 skin；
> Character runner 分别验证 stats scroll 的 exact focus token，以及 slot inner-card focus token 与 selected border token 同时可辨。
> 受影响的 NPC、Skills、Crafting、Tuning 领域 harness 和 atlas/matrix 同树通过，`WB135` 同时冻结无 bridge 回流。

共享验收至少要求同一源码树的 atlas、物品格矩阵与 `--strict-warnings` 静态审计全部通过；
当前 fresh `66/66`、`20/20` 和 `0 error / 0 warning` 是对应门的完整成功结果，不是可从历史输出继承的永久状态。
角色构筑另有 workbench、领域控制器和 dressup combination 三条 browser runner；其必测清单属于 C 类快照断言，见领域现役说明。

Browser harness 仍须按受影响领域分别执行，不能用 atlas 数量替代。

## 12. 例外与变更流程

改动先按 §0 判定类别：

- A 类：说明业务原因、受影响 profile/primitive、最低视口、键盘与 reduced-motion 结果、退出或长期保留条件，并更新 atlas/harness 样本。
- B 类：在受影响领域的排版批次中修改，附前后截图并同批更新几何断言。
- C 类：同批改写领域现役说明与对应快照断言，写明理由。
- D 类：按归属领域合同与验证路线修改。

一次性施工记录可以放在 `docs/`，稳定规则只回写本文或领域现役说明；其他入口文档只保留摘要和链接。
新增稳定规则先判定类别：跨面板成立的放入本文，单一领域的放入领域现役说明。

## 13. 本轮审视结论与后续优先级

历史批次的实现状态、计数和当时验收范围见顶部归档。
现役共享基础与持续维护边界如下；
规范存在不表示所有 feature 的视觉债务均已清零。

| 维度 | 当前合同 | 后续改动的边界 |
|---|---|---|
| 布局与密度 | 固定逻辑画布、封闭 profile、真实领域 fixture | 新 consumer 按实际布局补样本 |
| 交互真实性 | HeaderProjection、SecondaryPage、CommitBar | 领域 identity 与 unknown-write 不由共享壳裁决 |
| 视觉层级 | semantic token、角色字号与 layered focus | raw color/skin 按受影响域收敛 |
| 动效 | 语义 motion 与 reduced-motion 终态 | 不把局部完成外推为所有旧样式已治理 |
| 可访问性 | 键盘激活、焦点栈与 tooltip scope | 物理 DPI/pinch 证据不能由 CDP 代替 |
| 整备与 HUD | 单一 RightContextSlotOwner 与受控 handoff | 真实 HUD/Web 游戏旅程按专项范围验收 |
| 前端架构 | Router/Mux、DisposableStack 和领域局部 presenter | 不建立平行 action DSL、layout registry 或流程引擎 |
| 视觉验证 | atlas 与实际 consumer/computed fixture | synthetic DOM 不代替真实游戏与人验 |

Native top-tool 独立键盘 focus、100% DPI 与真实触控 pinch、roster/hire 网格 arrow-key roving 的旧证据缺口保留为后续调查线索，须对当前源码和设备重新核实。
Team 两个领域的直挂 listener/身份守卫若迁移到 Router/Mux，应独立检查协议等价；
现有 Tab 与 Enter/Space 路径不能被“统一组件”改造破坏。
剩余颜色、skin、motion/cascade、像素 golden 与物理拆分按命中范围推进，不与无关领域任务流重构合批。
