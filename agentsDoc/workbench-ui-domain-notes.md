# 双栏工作台领域现役说明

**文档角色**：[工作台合同](workbench-ui-system.md#ui-core) 的 C/D 类下沉页，保存单一领域的现役实现快照与领域合同。

**来源**：2026-12-03 规范分层自 commit `cfc7b789b2afb0d9b7ff3180b079e18e452626ab` 的 `workbench-ui-system.md` 原文迁入；
正文未改写，仅调整标题层级。文中 `§` 编号均指工作台合同。

只读命中的领域节：

- **C 类（现役实现快照）**：描述该领域当前版面与交互。有意改版时同批改写本节与对应快照断言并写明理由，不需另立 ADR；
  不得借此放宽工作台合同的 A 类不变量。
- **D 类（领域合同）**：协议、数据、能力与恢复规则以标注的归属文档和权威合同为准；后续领域施工时随批下沉到归属文档，本页只留链接。

## 1. 角色构筑（C）

### 1.1 profile 与取景

| profile | 用途 | 基本结构 |
|---------|------|----------|
| `character-build` | 角色构筑 | 左右固定 `55:45`；左侧内层为弹性单 Canvas + 按内容收缩并贴右的 11 装备槽/4 药剂槽，不能把槽区右侧空白保留成无效列宽；右侧候选/调制决策区不得窄于 `360px`；55% 是 1024 下仍保持三列完整候选和八列紧凑图标的左倾上限；详细属性以全 body SecondaryPage 与编辑态互斥 |

`character-build` 的最低画布为 1024×576；
“当前装备/候选预览”只改变同一个 Canvas 的合成输入，不生成第二个并排 Canvas。
角色构筑、建角和医务室整形统一通过 `character-appearance-preview.js` 创建人物预览；
其内部每次从当前纸娃娃输入重新测量 `空手/长枪/手枪/手枪2/双枪/兵器/手雷` 七种 battle pose，合并一个带留白的结构骨架 envelope：`身体/脸型/发型/面具/屁股/大腿/小腿/脚` 参与取景，横向变化最大的手臂、手与武器只绘制、不参与缩小人物。
`手雷站立` 已由 battle rig 的真实 `手雷_装扮` holder 承载，不再是映射到空手姿态的兼容缺口。
武器装扮字段按槽位隔离合并（对齐 AS2 `DressupInitializer` 逐槽赋值、空槽不挂载）：`手枪` 槽只贡献 `手枪_装扮`、`手枪2` 槽只贡献 `手枪2_装扮`，空槽不产出任何武器层；
烘焙层对手枪类物品固定写 `手枪_装扮+手枪2_装扮` 双字段，那是槽位无关数据，不构成双持或腿侧枪套幻影的依据。
刀同槽多字段（刀身/刀鞘/复合部件）为 AS2 `dressup/dressup2/dressup3` 的合法语义，不在隔离之列。
相同身体投影下，切槽、武器候选、嵌入/放大迁移和 resize 使用同一几何结果；
装备或外观权威变化必须重新测量，禁止复用只按 `panelInstanceId + gender` 建立的陈旧缓存。
嵌入态允许姿态末端受控裁切，完整武器/动作查看由放大页的平移和缩放承担。
主体取景字段、绘制字段与七站姿范围由共享预览组件独占，`character-build-pose.js` 只保留装备槽对应的姿势选择，消费者不得复制取景常量。

共享组件内部使用 renderer 的 opt-in 输入；
未接入该组件的对话、佣兵与独立 dressup 页面仍保持逐次内容自适应。
轻量门 `node tools/test-dressup-stable-fit.js` 覆盖超长武器光效、男女七姿势、真实武器与换装；
加载顺序由 `node tools/test-inventory-workbench-lazy-closure.js` 覆盖建角、整形和角色构筑。
需要更大构图时，`character-build-doll-preview.js` 只把现有 `.character-build-doll-stage` 与 exact Canvas 临时迁入全 body SecondaryPage；
不得复制 renderer、Canvas 或 current/preview state。
打开时底层 body/header inert，Esc 后按原顺序放回 stage 并恢复 opener。
放大页复用 `workbench-inspection-viewport.js` 的瞬态相机：滚轮或 `+/-` 缩放、主键拖拽或方向键平移、“全貌”/`Home` 复位；
transform 只作用 exact Canvas，不作用 stage、候选覆盖层或 renderer 输入。
关闭必须清零缩放/位移；
嵌入态停用相机且不得吞掉 pointer、wheel 或键盘输入。
该 profile 必须覆盖满 11+8（药剂两排四列）、空/blocked、长中文、未知性别/缺素材、stats SecondaryPage 与完整键盘路径。
stats 在最低画布下不得靠缩小中文字号硬塞：标题/footer 固定，正文使用单一、可聚焦的纵向滚动区，保留可见滚动提示、滚轮与键盘滚动，并在关闭后把焦点还给入口。

### 1.2 默认浏览

Character Build 的默认浏览态是**无目标背包总览**，不再用“先选一个槽才能看背包”作为 fresh-open 空态。
总览保留所有合法背包行：可装备物品与药剂可拖到权威资格投影出的高亮槽，材料等其他行可检视但不生成落点。
单击或键盘激活左侧装备/药剂槽只进入该槽的兼容筛选，不提交写入；
返回“背包”范围则清除 target 并恢复总览。
总览选中兼容的背包物品或药剂后，左侧权威资格投影出的高亮槽同时支持**点击直装**与**拖拽至高亮槽**两种无目标配装路径（V3 P3 落地），两者均走同一 Host/AS2 mutation 写门，写后保留总览上下文；未选中兼容候选或点击不兼容槽位时仍只切入该槽位的兼容筛选。

### 1.3 纵向节奏与候选动作

Character Build 是受控例外：左侧“外观与配置 / 当前构筑”的 PaneChrome 以标题复制区承载当前浏览摘要，摘要位于“当前构筑”右侧、放大预览入口左侧；
固定 11+8 槽与“护具/武装/药剂”分组不再重复显示 `19 / 19`、`· 6/5/8` 等可从结构直接得出的计数。
未选候选时保留语义 overlay 节点但整层隐藏，选中后才显示一行“预览 · 名称”。
routine 浏览/读取/恢复提示不得再占用 pane 底部空间，底部只为 blocked/write/reconcile/error 等必须持续可读的异常信息让位。
Character Build 右栏 body 固定三行：PaneChrome 标题（含密度切换与 `/` 本地候选检索框，严格按 `displayName` 匹配且不插入主 Tab 序）、双行结构化候选上下文区（V3 P2b 调整：第一行左侧“兼容 / 背包”范围、右侧统一四级按钮语义的“装备 / 装入 / 调制 / 卸下”动作组；第二行通栏展示完整焦点摘要，消除单行挤压截断；C 类快照高度上限相应放宽至 `<= 68px`，仍保证候选可滚区占比 `> 65%`）、候选网格占用全部剩余高度；
禁止说明区成为隐式弹性行或把候选网格推到底部，兼容/背包 scope 共享同一 scroll viewport 几何。
删除无领域决策价值的通用“详情”和任何钉住动作，装备上下文最多显示“装备 / 调制 / 卸下”三项，药剂提交短标签改为“装入”。
完整动作语义保留在 `aria-label`；
“装备/装入”是唯一主 CTA。
1024×576 下第一行范围与动作组保持单行、不换行、不横向溢出；
候选可滚区底部不再复制 action rail 或长快捷键说明。

### 1.4 61 式胸甲机制页

Character Build 的装备调制仅在选中 `统合61式胸甲` 或 `钛合金61式胸甲` 时通过可选定制视图增加第五页签“机制”；
其余装备与未接入定制视图的调制消费者保持原四页签，不预置空置“外观幻化”子页签，切换至“机制”页签时隐藏底部 `.equipment-tuning-confirmation`。
调制页头同步挂载可点击摘要胶囊 `应急药 · ...`（直达“机制”），左侧药剂栏已绑定物理槽左上角显示零占位 `应急` 角标。
激活“机制”时，右栏 2×4 图标药槽卡与左栏可用药剂格支持双栏联动单步直绑/切换（再点已绑槽或顶卡“停用”立即解除，不设复选框与底部保存栏），由既有 CharacterBuild mutation coordinator（经 `chestTarget` 区分穿戴/背包胸甲）即时提交与对账。
应急药授权存储在**胸甲物品实例**（`item.value.emergencyInjection`）中独立记忆，穿戴切换即切换当前生效授权；
遇到 `needs_reconcile` 时冻结槽位、保留关闭围栏并提示“重新确认结果”，不重放写入。

### 1.5 角色属性 SecondaryPage

`launcher/web/modules/character-build/character-build-stats-view.js` 是角色属性页的只读 leaf presenter，专责格式化标量、绘制权威负重带、组内相对条和完整属性投影；
它不持有 session、Bridge、候选选择或装备写入时序。
现役 browser fixture 为 `launcher/web/modules/character-build/dev/stats-fixture.js`，固定 `CharacterBuildStatsSnapshot v1` 的 **9 组、47 行 exact shape**；
fixture 只用于验证顺序、格式与降级，不是第二份游戏数值真源。

负重带的位置、分界与速度读数只消费 AS2 已投影的 `weightRatio`、`lightMediumThreshold`、`mediumHeavyThreshold`、`heavyThreshold` 与 `movementSpeed`。
Web 不重算负重或速度公式，不把候选装备代入预测，也不复制 `UnitUtil` 等 AS2 公式。
当前轻装读数使用 `success`、重装读数使用 `danger`，标准负载保持中性；
`warning` 不表示正常状态。
相对条只在整组均为有限非负值且不全为零时出现：武器威力先做 `log10(value+1)` 视觉压缩、再按同组最大变换值归一，并标注“对数相对量级”；
抗性使用原值线性组内归一，并标注“当前组相对量级”。
出现负数、缺值或全零时省略对应图表并保留原始明细。
`log10` 不能进入 authority、AS2 公式、候选预测或 DPS。
每一行继续显示带单位的原始权威值，禁止把条长解释为跨组战力或用图形替代原值。

完整 9 组 47 行采用 3×3 分组网格；
抗性首屏摘要为 4×2，完整明细中的抗性组为 2×4。
八种抗性可使用 inline SVG 帮助扫读，但图标必须 `aria-hidden`、使用 `currentColor`，中文字段名与原始权威值始终存在，禁止仅靠图形或颜色识别。

stats 页只允许一个可聚焦的纵向滚动区：header 与 footer 固定，打开时焦点直接进入该滚动区，滚动提示跟随 start/middle/end，支持滚轮、PageUp/PageDown，并在退出时恢复 opener；
所有玩家可见 stats 正文不得小于 11px。
`groups` 为空时显示 `unavailable`，不得填默认值；
`weightRatio` 缺失/`null` 或负重阈值畸形时只撤掉负重带，47 行原始明细仍照常投影；
相对组缺失、含缺值/负值或全为零时只省略对应图表，抗性明细图标与文字仍保留。
现役资产与验证入口为：

| 路径 / 命令 | 职责 |
|-------------|------|
| `launcher/web/modules/character-build/character-build-stats-view.js` | stats 只读 presenter 与渐进降级 |
| `launcher/web/css/workbench/character-build-stats.css` | 档案白信息层、DLS 诊断/焦点、单滚动区和负重仪表 |
| `launcher/web/modules/character-build/dev/stats-fixture.js` | 9 组 47 行 exact browser fixture |
| `node tools/run-character-build-harness.js` | 独立三视口结构、exact rows、畸形阈值降级、滚动/焦点/reduced-motion |
| `node tools/run-character-build-workbench-harness.js` | 生产 controller + storage facade + fake Host 的三视口 stats/权威闭环 |
| `node tools/audit-workbench-ui.js --strict-warnings` | 新 CSS/JS 的颜色、字号、动效、模块阈值与依赖治理 |

### 1.6 候选密度、计数、tooltip 与选择

Character Build 的 density 只作用右侧候选网格：full 沿用 68px owned card，compact 沿用 48px 格、40px 图标、4px 间距；
左侧纸娃娃与固定 11+8 槽、PaneChrome 内联候选操作组和调制提交区均不压缩。
compact 隐藏的中性 preview badge 不得承载独占业务信息，选中、blocked、数量等仍由角标、ARIA、当前浏览摘要或共享 tooltip 表达。
同一个持久化 density toggle DOM 在 storage chrome 与 Character Build 候选 PaneChrome 之间迁移；
切换不发送业务消息，也不创建第二份偏好。
full → compact → full 必须保持候选稳定顺序、选择和焦点。

Character Build 初始页的 11+8 稳定槽节点各自承载一个只读候选数 data/CSS slot。
计数只消费 Host 已严格验证的可选 `candidateFacets`，不扫描名称、不发额外业务请求，也不把完整背包的 `filterItemCount` 当成候选总数；
装备按 exact `use` 映射，`手枪2` 是唯一固定兼容映射并合并 `手枪2 + 手枪`，药剂槽读取 `药剂` leaf。
权威 `0` 必须显示数字 `0`，旧 payload 省略或整组投影失效必须显示 `—` 并以“暂不可用”进入 ARIA，二者不得用“无角标”混淆。
badge 只是既有 slot 的 leaf decoration：选择、roving key、DOM identity、焦点摘要和滚动仍由 Character Build View 持有；
snapshot 或写后 refresh 只更新投影，不创建第二套组件生命周期。

Character Build 候选 rich tooltip 复用现役 inventory tooltip AS2 读入口与共享 `PanelTooltip`，不增加第二套物品说明 endpoint。
Web 请求必须携 exact active workbench `panelInstanceId`、当前 `sessionGeneration`、背包 `slot/expectedLease` 及 `context.kind="character_build_candidate"`；
只要 `payload.context` 属性存在，就必须走该严格分支，畸形、近似、primitive 或跨实例 context 不得回落到普通 storage tooltip。
Host 只接受最近一次已验证候选回包的 source allowlist，blocked 候选仍可检视；
snapshot、新 candidates 请求、写入、rebind 与 close 都使 completion fence 失效，迟到回包不得复活 rich 内容。
严格 response shape 只应用于 Character 候选路径；
没有 context 的普通 storage tooltip 保留既有 generic lease-only 行为。
Web scope/cache identity 包含 candidate identity、session generation、slot 与 lease；
pointer 和键盘 focus 共用 basic→rich 内容，invalidate/timeout 后不自动重放或重试。
tooltip 只解释，不持有选择、装备或调制 authority。

Character Build 已装备装备与药剂槽使用另一条窄 `loadout/tooltip` 只读检查合同，不能把背包 candidate source 或本地 projection 当作完整注释。
请求必须带 current `sessionGeneration`、`expectedLoadoutRevision`、`expectedDrugRevision`，以及 exact `slotKey` / 零基 `drugSlot` 二选一；
Host/AS2 严格校验封闭 shape，AS2 复用 `InventoryPanelService.buildTooltipProjection()` / `TooltipComposer`，composer 返回后再核双 revision 与对象引用。
Web 同样用共享 `PanelTooltip` 做 pointer/focus basic→rich，但 loadout tooltip 具有独立单飞 owner/cache，不调用 common snapshot apply。
supersede、snapshot、写入、离开 `idle`、rebind/close 均显式取消 pending、隐藏现有浮层并拒绝迟到结果；
它只解释当前占用格，不拥有选择、装备、调制或对账能力。

Character Build 候选的第一次单击、Enter 或 Space 只固定本地预览；
再次单击同一候选或在同一候选上按 Space 必须取消选择并清除预览，零业务写入。
只有在同一已选候选上一次明确、非 auto-repeat 的 Enter 才等价触发唯一主 CTA，并继续服从 disabled、pending、lease、revision 与写入门；
重复键、pointer 取消和 Space 都不得提交。

Character Build 候选区以独立 `ChoiceGroup` 提供“兼容 / 背包”范围，不挤占 PaneChrome 的主 CTA。
显式选择槽进入该槽的兼容范围；
显式选择“背包”清除浏览锚点并回到无目标总览。
切换清空候选预览、候选滚动归顶、失效 tooltip，并在 fresh 请求返回前禁用范围控件；
不兼容行保持可聚焦、可查看说明，但装备按钮与拖拽均禁用。
浏览范围只控制候选集合，锚点只控制兼容筛选和主 CTA；
装备候选在两种范围都按 AS2/Host 验证的 `equipmentEligibility.slots` 高亮全部合法槽，药剂候选按规范类型映射四个药剂槽，具体目标冷却仍在写前复验。
成功 drop 调用 exact 落点 mutation，但成功、确定失败或对账后都保留写前 scope 与锚点：背包总览不自动转兼容，兼容槽 3 拖到槽 4 后仍浏览槽 3。
只有玩家显式点槽或切换范围才改变浏览上下文。
错误槽、空白、blocked、busy/reconcile、lost capture、pointer cancel、窗口失焦、重绘或销毁都必须零写并清除拖拽外观。
拖拽是点击/Enter 的并列输入方式，不改变首次/二次选择合同，也不从实际落点反推下一次浏览目标。

### 1.7 调制目标与返回

Character Build 的已选择候选优先成为 tuning action target；
只有未选候选时才回落到当前已穿戴装备。
候选入口必须重建 exact `{sourceKind:"inventory",containerId:"背包",slot,expectedLease}`，blocked、非装备、强化等级无效、near-shaped 或同物理槽歧义一律禁用并解释。
写后先收束已挂载 Inventory coordinator 的 external-write/cache，未挂载时不得激活 Storage；
随后只刷新 entry 绑定的 exact Character target、采用新 lease、失效 tooltip cache 并重绑 tuning source。
entry/session/panel/target/request generation 任一漂移都丢弃迟到结果，未知或 stale 写不重放。

候选返回优先匹配同 physical slot 与写后新 lease；
实体消失时固定 next→previous，歧义或没有候选时留在当前槽并聚焦候选标题。
先恢复保存的候选滚动，再以 `preventScroll` 聚焦；
仅当目标越出候选 viewport 时按实际 PanelScale 做 nearest 校正，原位置可见时不得扰动滚动。
该纵切复用现有 `EquipmentTuningView` 与 Character session，不新建 endpoint、通用 source bus、第二个 cache coordinator 或跨领域状态机。

### 1.8 域内 Esc 顺序

Character Build 的域内 Esc 顺序固定为：纸娃娃放大预览 → 调制检视 modal → 内联“调制说明” → 未提交候选 → tuning/stats/storage → 面板关闭；
一次只消费最上层。
特别是检视 modal 的 Esc 只能关闭 modal 并把焦点还给调制装备图标；
“调制说明”的 Esc 只收起说明并回到入口，下一次 Esc 才能退出 tuning。
说明保持打开时必须随当前 operation 或键盘/指针 focus 更新，不提供 pin、`aria-pressed` 或持久化主题。
本节 Esc 顺序只约束真实 `escape`；
`×`、`‹ 返回` 与 backdrop/toggle 的分层语义统一见 §5.5。

### 1.9 模块拆分边界

- Character Build 的拆分边界固定为：`character-build-drug-layout.js` 只做严格 `drugLayout.v=2`、8 行/成对冷却验证与药剂视图投影，`character-build-session-contract.js` 只做其余 wire shape，
- `character-build-transport.js` 只做 loadout mux framing，`character-build-candidate-channel.js` 只做单条权威只读缓存、候选读取及 stale recovery，
- `character-build-loadout-presenter.js` 只做 11+8 槽 tooltip/角标回注与已装备注释（槽位网格渲染已迁 `loadout-picker-slot-grid.js`），候选范围/选择/恢复/pointer drag 交互层已抽为共享
- `loadout-picker/`（pane 状态机 `loadout-picker-candidate-pane.js`、五态 `loadout-picker-candidate-state.js`、拖拽接线 `loadout-picker-candidate-drag.js`、落点策略
- `loadout-picker-drop-policy.js`、操作栏动词注入 `loadout-picker-action-view.js`；
  ports 默认值保留 character-build-* 类名与文案，佣兵换装二期经 `merc/merc-loadout-*.js` 适配层消费同一 picker，会话/写通道/revision 仍各面板私有），`character-build-candidate-eligibility.js` 只做
  universal 背包行的纯资格重投影。
  facade/session/view 继续拥有组合与生命周期，不得把这些叶模块扩成第二套领域状态机或多 key 缓存框架。

`character-build-template.js` 只返回静态壳 markup 与固定槽目录，不持有行为或 authority；
`character-build-tuning-adapter.js` 只适配 loadout/inventory source、候选 entry/refresh/return fence 和既有 session/cache 端口，不拥有 Bridge listener 或 tuning writer；
`character-build-slot-transition.js` 只处理 embedded tuning 活跃时的可调制 source rebind、不可调制 exact detach 与迟到回调 fence，不持有 writer、DOM 或通用路由；
`character-build-doll-preview.js` 只编排 exact stage 的 SecondaryPage 迁移、底层 inert、Esc/opener restore，并把瞬态相机机械能力委托给 `workbench-inspection-viewport.js`；
它不创建 Canvas/renderer，也不持有 Bridge/session/候选。

### 1.10 快照断言（browser runner 必测清单）

角色构筑另有 workbench、领域控制器和 dressup combination 三条 browser runner；

它们必须覆盖三个视口、`55:45` 且右栏不少于 `360px`、1024 下左内层 Canvas 至少 `300px`、槽区按内容收缩到约 `204px` 并贴右、三组槽位末格与左 pane 右缘对齐、药剂两排四列（2 rowgroup / 2 row / 8 gridcell）且内层零横溢出、左 Pan
eChrome 的“当前构筑 + 浏览摘要”在左且放大入口在右、无总槽位/分组重复计数、空候选 overlay 隐藏、routine 底部提示折叠、候选 action group 无通用详情/pin（未选候选三项：暂存物资/先选栏位/卸下；选中有效背包候选时暴露二次确认的危险次操作“丢弃”，与装备/调制/卸下在 1024 单行无溢出；不可装备背包行仅允许为丢弃而选中，保持装备禁用、无纸娃娃预览且不可拖拽）、完整 `aria-label`、1024 单行无溢出、无独立动作行和
底部重复 rail、单一 density toggle DOM、候选 full/compact 往返零业务流量、stats 3×3 与抗性 4×2/2×4、power `data-scale=log10` / resistance linear、八 SVG `aria-hidden`、负值/缺值/全零降级、同
一 Canvas/renderer identity、`空手/长枪/手枪/手枪2/双枪/兵器/手雷` 七种 battle pose 的当前状态结构骨架 fit envelope，并证明 `手雷站立` 真实消费 `手雷_装扮` 而非空手兼容、单手枪槽装备下另一手枪装扮字段零产出（无跨槽幻影）、放大页 Canva
s-only wheel/`+/-`/drag/arrows/full-view reset、关闭复位、嵌入态不吞输入、inert/focus/Esc、11+8 槽位及上下同列共享四条 lane 冷却、无 pin 且随 operation/focus 更新的“调制说明”、检视 modal/内联说明逐层
Esc 与权威写后刷新。
纯几何 envelope 回归另由 `node tools/test-dressup-stable-fit.js` 固定，未传 envelope 的 renderer 默认路径也必须覆盖。
case 总数随契约增加而变化，本文不冻结最终数字；
验收只引用同一源码树的完整 runner 输出。

Character 右栏或 loadout inspection 变更还必须在上述 production workbench runner 中同时证明：右栏 direct child 恰为标题/单行上下文/候选网格三行，上下文行在三个视口保持紧凑，compatible/backpack 的候选滚动面等高且占
pane 余高；
已装备装备和药剂各至少一例先显示 basic、再由 exact loadout `tooltip` 返回完整 rich HTML，第二次命中 cache 不重发。
另需覆盖 A→B→A supersede、snapshot/写入、离开 `idle`、rebind/close 后 pending callback 释放且迟到结果不复活；
这些领域门不能由 shared atlas、候选背包 tooltip 或本地 projection 代签。

## 2. 装备调制（C）

> **现役实现（ADR A2a / A2b 及 P1 交互收敛）**：Equipment Tuning 已退役顶栏“逐次确认 / 单件快捷”双模式切换，改为按风险分级直达：无连带依赖的单件配件安装、替换或卸下在取得 fresh 权威 preview 与 opaque token 并复核 source lea
> se / revision / 单飞写锁后一步直接生效；
> 批量、连锁依赖、“卸下全部”以及强化、交换与进阶始终停在 CommitBar 等待一次显式确认，不再叠加第二个确认模态。
> 所有路径均不跳过任何 authority gate 或未知结果 reconcile。
> HelpAction 只解释，不解锁 mode 或配件操作。

Tuning 的 preview detail 与唯一非滚动 CommitBar 已分离；
preview 更新复用稳定 DOM，并保留合法 draft、字段焦点与滚动位置。
`inventory` / `loadout` exact authority source 以常驻可见标记和等价测试语义分型；
当前 source 使用 `12×12px` source-port glyph 标识 exact 调制源，不再用粗重文字贴纸占据卡面，仍须通过 `aria-current` 与“当前调制装备 / 用于交换”的完整名称表达，颜色和 glyph 不能成为唯一语义。
插件槽容量只消费当前权威 `snapshot.equipment.modSlotCapacity` 与同一 snapshot 的 `snapshot.equipment.mods`；
inventory/loadout 物品格另行消费 presentation projection 的 `modSlots[]`，两者不得混写。
capacity 仅接受 `0..64` 的有限整数且 installed 不大于 capacity；
`64` 是防止异常快照制造无界 DOM 的展示安全上限，不是本地三槽业务规则。
`0` 明示“无插件槽”，字段缺失不猜测，畸形或超限值明示“容量未知”。
顶部当前装备区是持久快捷总览：进阶、已装插件与低噪声空插件槽均为同角色按钮，可从任意 tab 一步进入进阶、替换或安装候选，但空槽点击不得提前 preview/commit；
配件页槽位区以同一 capacity 全量显示更大的详细操作面，已装槽可替换或专门卸下，空槽可聚焦并进入 `install_mod` 候选，不存在槽不渲染。
空槽序号只表达容量位置，当前协议不携目标槽号，任一空槽都是等价安装入口，最终位置仍由 AS2 权威规则决定。
真实剑圣腿甲固定证明 `1 个进阶槽 + 3 个插件槽`；

`1/3 + 2` 个空插件槽用于可用容量演示，另保留 4+ synthetic capacity 只证明 Web 没有写死三槽。
“卸下全部”等批量命令位于槽位 group 之外，不得伪装成额外槽。
summary / operation 使用带 surface 与槽序号的唯一 focus key，详细槽重渲不得把焦点跳回顶部。
`readPending / busy / reconcile / detaching / retry` 经 feature-local 单一锁投影同步覆盖 operation tabs、已安装 tier、强化 input/stepper/range/marks/cap、两处空槽与主 CTA；
source/loadout 锁必须保存 owner/base/original `disabled` 与 `aria-disabled`，解除时只恢复自己持有的节点，drug、empty、blocked 和原生 disabled 状态不得被误解锁。
number/range/mark/stepper/cap 发起强化 preview 时保持发起控件焦点；
只有候选/交换 preview 才可把确认区带入可见范围并迁移 CommitBar 语义焦点。
confirmation wrapper 使用有名称的 `role="group"`，busy/`aria-disabled` 下沉到真实控件族，不污染 generic section。
阻断原因保持正文可读，只有 exact ready owner 可以提交。

现役交换目标 wire 必须是 exact `{sourceKind:"inventory",containerId:"背包",slot,expectedLease}` 四键；
遗漏 `sourceKind` 或任一 near-shape 在 Host/AS2 前 fail closed。
“卸下全部”在槽位 group 之外作为紧凑可读按钮居右居中呈现并始终经 CommitBar 确认；
单件槽右上 `×` 复用 `24×24px` 透明命中区与角标执行直接权威单拆，将配件候选图标拖入空槽安装或拖入兼容已装槽替换亦然——无连锁依赖时在预览通过后直接提交，存在依赖插件时仍停在预览并提示数量等待确认。
单件插件 click 的即时回显只是一份 presentation intent：候选与对应已装/空槽以 `aria-busy` 和 `preview_pending → write_pending → committed_syncing | uncertain` 阶段说明正在处理，但不得提前改写权威 sna
pshot、槽内容、数量、lease 或 revision，也不得排队重放。
preview 确定失败立即撤销该意图；
未知 commit 保持对账语义，不显示伪成功。
成功 commit 的 Host 已校验写后 tuning snapshot 可以先呈现，但同一 inventory external-write capability 必须一直持有到 fresh 背包刷新 settle；
刷新后的 source ref 与该 snapshot 精确匹配时直接收敛并免去重复 tuning read，不匹配、畸形或刷新失败则进入现役 fresh snapshot / retry / reconcile。
Inventory coordinator 的 owner-only 状态变化仍刷新 controls、source marker 与 pager，但引用未变化的背包/右栏 window 不重建 pane DOM。

调制配件候选是“完整兼容目录 + 权威持有数”，不是“全部已拥有”。
筛选树的根层包含“持有 / 档级 / 用途 / 定位 / 状态”；
fresh open 固定进入 `持有 / 已拥有`，只显示持有数大于 0 的项。
玩家显式返回“持有”根后才显示全目录，其中数量 0 项必须保留明确的未拥有/不可提交状态。
候选区标题使用“配件候选”，不得用“可安装配件”暗示所有可见项都已持有。

loadout 强化度交换仍使用同一 exact 背包 target wire。
确定成功时，非 no-op convert 必须在一个 external-write 锁内采用 post-loadout 与完整背包 snapshot，清除旧 target 并按轮换后 lease 重读候选；
unknown 还要用 fresh loadout、post-callId tuning watermark 与 fresh 背包三段收敛。
任一个未收敛前，tab、新 target 和新提交都保持锁定，禁止展示伪成功或重放 token。

- `equipment-tuning-write-lifecycle.js`：只拥有插件即时意图、inventory-source write、refresh/retry 与 quick-commit 阶段；
  `equipment-tuning-loadout-lifecycle.js` 只拥有 loadout-source commit、完整构筑刷新及 known/unknown 对账屏障。
  两者都不拥有 renderer、候选 taxonomy、Host/AS2 authority 或第二套 snapshot 状态机；
  `equipment-tuning-view.js` 继续编排 session/read/detach，render 只消费阶段投影。

## 3. 收纳、战备箱与暂存（C；跨层归属 [库存合同](as2-web-panel-migration.md#inventory-通用-owner未知写与响应证明)）

暂存作为 `InventoryStorageWorkbench` 的内部来源，与战备箱、仓库直接共用 OwnedView、格子、CSS、筛选、分页、数量、拖拽和快速转移控制器；
旧独立暂存模板与 CSS 退役。
共享底栏直接提供数量滑条/输入与“领取 / 存入 / 取出”，数量不再另开弹窗；
构筑“暂存”入口在首次同步后直接进入暂存来源。
物理库存保持 50 项前缀批量，暂存保持 32 项非前缀领取与真实条目身份。
来源适配占用同一库存写锁，暂存页与背包均采用新快照后才解除；
从构筑进入借用同一会话，直接收纳入口用无人物视图的会话。
接口与验证层级见[施工方案](../docs/暂存物资并入共享收纳工作台-调研与施工方案-2026-09-12.md#10-共享收纳施工记录)。

背包—战备箱与背包—仓库的普通点击在批量模式下只暂存选择：再次点击同一格取消，玩家显式点击“执行转移”后才把最多 50 个有序、同源、lease-bound 来源作为**一次** `autoTransferBatch(mergeThenEmpty)` 权威写提交；
AS2 仍按选择顺序执行“已有堆优先、否则首空位”，目标不足只提交失败项之前的前缀，不跳项。
任一 stale、timeout、断线、`commit_failed` 或畸形回包立即清空本地选择并进入既有对账，绝不把未确认项拆成单件写或重放不确定写入。
`Ctrl+单击` 保留为旧 `autoTransfer` 单件立即转移，不进入批量暂存。
批量入口、模式、计数、退出与唯一提交按钮属于双栏下方的正文命令栏，不得塞回全局顶栏或覆盖任一物品格；
空闲态保持低高度，进入模式后扩展为可读操作栏。
最低画布必须分别验证暂存 `0/1/5/50` 件时栏体位于 body 内、零横纵溢出、零子控件重叠。
批量模式和密度都不得改变 AS2 落位策略、目标容器可访问容量或 slot lease 复核。

独立 Workbench 的 `build ↔ storage/tuning` 导航事务还必须绑定单调 generation 与 `destroyed` fence。
destroy 先推进 generation、终结 pending 并清空端口；
之后到达的 `prepareStorageLeave/prepareBuildLeave` 回调不得激活 Build、挂载 Storage、提交 history、恢复焦点或改写替代实例。
controller 在 pending 期间上报另一个合法 view 时，以其实际状态 supersede 旧事务：先清 pending/timeout、推进 generation，旧目标为 Build 时 suspend，再按现有封闭三视图 plan/commit 或 reset 路径收敛；
不得提交新 view 却遗留旧 pending 门闩。
所有既有异步协议仍未终结时，30 秒 watchdog 只做最后止损：discard 未决目标、恢复旧视图/焦点并解除导航门，迟到回调继续由 generation 拒绝；
它不把 timeout 当作成功，也不授权任意路由。
当前回归覆盖双向 destroy-late-callback、controller 分叉与 orphan timeout。
长时间使用后重启恢复并不能单独证明内存泄漏或 WebView renderer 崩溃；
本轮确定关闭的是这些可证导航竞态。
tooltip/透明覆盖层仍只能作为待现场 hit-test 的候选，未取得 live ProcessFailed、heap、console 与遮挡证据前不得写成根因。

## 4. KShop 购物车（C）

KShop 目录单击或 `+` 每次加购 1 件（可选拖拽同样产生加购意图）；
购物车对可堆叠项提供轻量行内 `− / +` 步进与整行移除，并支持经 fresh `checkoutPreview` token 的 `快速结账` 弹窗一步完成；
需要逐项核对或精确编辑大量数量时进入“核对并结账”二级页，由 `QuantityControl` 统一承担大额输入与阻断核对。
目录不再另开数量弹层。

## 5. 合成与材料档案（D；归属 [材料档案 ADR](../docs/材料档案-分类来源排序头像与跨面板导航-ADR-2026-08-11.md)）

材料档案使用独立 `panelId=crafting-materials`：默认 compact 为 7 列、52px 图标格并以角标保留非零持有量，full 为 2 列、至少 58px 的名称/持有量/来源/用途行。
密度切换必须同步键盘网格列数，保留稳定材料 key、选择、焦点和左右栏滚动；
不能只改 CSS 后仍按两列解释方向键。

材料档案 v2 的目录默认按 authored `archiveOrder`，不得退回 AS2 对象枚举或本地化名称排序。
共享 `FilterNavigator` 通过 `ItemFilter.buildMany` 为同一材料建立多条可命中路径，但目录仍只渲染一张稳定卡：一级并列“类型 / 用途”；
装备插件在类型下并列档级、适用范围、定位三轴，其他材料进入 base type；
用途下并列配方分类、受控直接系统用途和无用途兜底。
v1 success 只能进入 `legacy_limited`，隐藏 taxonomy navigator 与 breadcrumb，不能把不完整旧投影包装成 authored 分类或顺序。
结构化敌人/关卡来源按稳定 source identity 合并为一张来源卡，但必须把每条掉落 occurrence 全部保留在 `variants[]` 并按 `occurrenceIndex` 展示；
不得只留第一条、最后一条或把同敌人的多条掉落记录折叠丢失，手写摘要文本也不得反向解析成结构化来源。

材料目录的本地排序固定为“档案顺序 / 持有数 / 名称 / 用途数”：默认和每次 fresh open 都回到档案顺序，后三种只改变当前成功 snapshot 的展示顺序，并以 `archiveOrder` 作最终稳定 tie-break；
名称比较固定 `Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'})`。
`legacy_limited` 隐藏并禁用排序。
壳层 metric 独立显示“持有种类 x / y”，不随搜索、分类树、快捷筛选或排序变化；
目录读取中/失败都保留槽位但显示 `— / —`，不得保留旧数字。
右栏把“档案摘要”和“已发现来源”分成独立有标题 section；
无结构化来源只表述“尚未发现”，不能推断为不存在。
目录错误与详情错误分域：目录失败清除旧目录/metric，普通 transient 详情失败只替换右栏、保留左栏 snapshot，并提供绑定当前 `selectedName` 的单飞重试；
重试仍失败时焦点回到新 retry button。
`stale_snapshot` 或 detail/catalog identity drift 必须改走目录重同步，禁止在必然过期的同一 snapshot 上显示详情 retry。
真空目录、筛选空、加载与错误分别呈现；
筛选空的“清除筛选”只重置 query、quick filter 与树路径，保留 sort/density，恢复结果后聚焦首项但不自动选择。
结果计数使用单一 debounce 后的 `aria-live="polite"`，metric 本身不承担 live announcement。

材料来源中的“前往商店”只在 v2 source 同时给出 `full + indexed_live_match` 时出现；
参考价格只作导航提示并通过 `aria-describedby` 关联，不能成为购买 authority。
点击后材料页进入单一 pending，冻结重复导航与冲突动作；
目标 NPCShop 的定位高亮必须与购买选择/数量意图分离，打开与聚焦本身不得自动预览、加购或提交。
锁定与达到持有上限的商品仍可导航检视，但购买继续服从 NPCShop 的 fresh authority。
显式“返回材料档案”只消费 Host 下发给 exact NPCShop instance 的一次性 capability；
`× / escape / backdrop / toggle` 是普通关闭，不自动返回。
Web 发送 close/transition intent 后必须等待 Host exact commit 才退休 owner，不能把 `postMessage` 成功当作业务接受；
目标在 commit 后 lazy load、注册或 mount 失败时只关闭目标并永久退休被替换的源，不回滚或复活旧页面。

合成页的“整理背包”是当前 `crafting` 实例内的纯 Web 子路由，不是 Host panel 切换。
进入整理态时 Host active owner、exact `panelInstanceId` 与 pause lease 始终仍属 `crafting`，不得另发 `panel=workbench` open、转移 owner 或制造第二条 Host authority。
只有玩家点击显式“返回合成”才恢复合成 DOM 与其本地浏览意图；
普通关闭、Host close、lazy 依赖加载失败或 workbench mount 失败都直接关闭 exact `crafting` owner，不隐式返回或复活合成页。
独立 workbench 则是另一条生产入口，必须由 Host 分配有效 `panelInstanceId` 后才能挂载；
禁止复用合成子路由的实例缺省路径来接受无实例 standalone open。

## 6. 武器加权徽标（D；归属 [平衡记录设计](../tools/cf7-balance-tool/docs/agent-balance-record-design.md)）

武器标定摘要是购买引导层，不是普通描述字段：Web 只接受恰含 `{state:"confirmed",weightLayers:Number,formula:1,level:Number}` 的严格四字段摘要，其中 `weightLayers/level` 必须为真实有限 number；
缺字段、多字段、公式版本不符、黄/红审计或任一畸形摘要都 fail-closed。
通过后实体格图标左下显示加权徽标：完整目录为 `LvN ◆±N`，紧凑目录与 owned 格为 `◆±N`，零层必须显示 `◆0`；
隐藏时完全不占位。
该徽标优先于稀有度等装饰信息，但不能覆盖锁定、不可购买、数量与主动作等业务状态。

`◆N` 的玩家语义固定为“同等级标准枪械之上的额外加权层”，不是全局战力、品质或价格。
正/零/负同时用符号、数字和 ARIA 文案表达，颜色不能成为唯一编码。
Tooltip 只增加一行“同级加权”摘要；
WBR 条款号、SHA/digest、evidence 路径和内部 note 永不进入常态 UI。
未来条款解释只能先映射为受控玩家短标签，最多三项；
DPS 只有在全量标定和显示口径另行冻结后才能启用。

库存响应中被 Host 隔离的坏摘要以互斥的 `displayIssue:"balance_summary_invalid"` 标记展示 `◆?`，ARIA/提示文字为“平衡摘要暂不可用”；
它不代表 confirmed 或任何加权数值。
成功丢弃的摘要问题附在“物品已丢弃”提示之后。
正常无摘要物品继续不占位，原始坏摘要仍由 Web 严格拒绝。
该展示标记不影响写权限或恢复资格，适配边界见[库存响应合同](as2-web-panel-migration.md#inventory-通用-owner未知写与响应证明)。

## 7. 选关（D）

| profile | 用途 | 基本结构 |
|---------|------|----------|
| `stage-focus` | 关卡聚焦详情 | 最低 1024×576；左侧约 60% 战区上下文与地点定位，右侧至少 360px 简报与固定出战区，无 FlowRail。二维定位与三维上下文共用信息区；普通选中不强制粗模近景，主动游览保留近景观察点；真实 fixture 为 `tools/test-stage-select-focus.js` |

Stage Select 采用「近端执行、远端情报」三层快捷路径（2026-10-29，兼顾 Flash 老玩家手感与操作速度）：① 悬停 = Flash 手势，快捷卡统一为标题、预览、至多 2 行简介（双行标题 1 行）和完整横向难度行，只停节点上方、放不下才翻到下方，不做左右停靠、不记忆上次方向，难度行朝
向节点；
二维以信标为水平中心，三维以地名牌为中心并贴地名所在一侧，地名经长引线贴边时允许只避让地名并优先水平让开信标；
主要瞄准目标到最远动作键 p95 ≤120、单卡 ≤200（设计坐标 px）。
② 情报侧栏在悬停停留约 280ms 后于节点对侧边缘被动显示完整简介、通关记录与情报摘要，未锁定时不接收指针、不进 Tab 序，与快捷卡或节点相交时换边或不显示。
③ 指针单击已解锁节点 = 锁定：卡片常驻、侧栏可交互，三维以节点锚点投影为支点推近（荒漠总览除外），节点留在光标下；
锁定永不进关，再点同节点 / 点空白 / Esc 解除，切页与进入详情即时复位镜头。
外交单键不换行，装饰角标不得侵占操作区。
节点到卡片的几何连接区不得抢占节点命中；
快捷难度直接进关且不等待运镜。
开卡只用 120ms 透明度淡入，不用位移动画改变命中几何，reduced-motion 直接就位。
双击地点、侧栏「展开详情」、键盘 Enter / 辅助技术激活（click detail=0）才进入完整聚焦，难度 Enter/Space 只选择，唯一 CTA 提交。
普通三维聚焦在进入前相机与该地点近景观察点之间取中间构图，而非强制粗模特写或完全不缩放；

返回恢复进入前相机，详情顶栏可直接循环切换地点，不遮挡地图视口。
逐地点难度、页签与滚动 memo 只在当前面板会话有效，不写 `localStorage` 或玩家存档。
真实门为 `test-stage-select-card-layout.js`、`test-stage-select-diorama.js`、`test-stage-select-focus.js` 与 stage-select harness 的 `quick-card-travel-budget` /
`quick-pin-dossier` / `direct-entry-actions` 用例。

浏览是可绕开的导览，不是进关必经步骤。
导览复用当前地标信息、上下地标和主动近景观察点；
详情自身也可循环切换地点，不把自由游览变成选关前置。
WASD 与右键平移共用边界，导览控件优先消费自身方向键。
选择地标先结束导览再进入既有详情，不发送 enter；
退出恢复入口相机、opener 与 inert，过渡可取消且 reduced-motion 直接就位，静止不维持 RAF。
荒漠整关 / 分段观察使用配置观察点，不与普通上下文强制同机位。
专项门为 `test-stage-select-navigation.js` 与 `test-stage-select-desert-subareas-browser.js`。
顶栏全关解锁 / 测试空间归入辅助弹层，默认收起，功能与挑战模式门控不变；
Esc 先关闭弹层并归还焦点，再处理区域菜单、详情与面板。

## 8. 地图工作台与素材工作台（D；归属 [地图工作台](../tools/map-workbench/README.md)、[物品素材工作台](../tools/asset-workbench/README.md)）

| profile | 用途 | 基本结构 |
|---------|------|----------|
| `canvas-editor` / `canvas-editor-focus` | 地图等空间编辑器 | 最低 1024×576；普通态 228px 属性栏 + 弹性生产画布，专注态隐藏属性栏；只由 Shell.setProfile 切换。地图真实 iframe fixture 覆盖页签/分层、缩放/平移、聚焦对象、拖动、保存重启与关闭重开；缩放不放大 backing canvas 分配面积 |

美术维护入口 `asset-workbench` 复用 `archive-reference` 双栏 profile、全 anchor 容器和 `.panel-scale-shell + PanelScale.attach()`，并已登记 direct shell 调用清单；
它以显式命令驱动候选预览和素材应用。
物品图标局部预览使用 `Icons.createPreview()`，销毁时释放自身动画，不替换全局清单；
操作契约见 [物品素材工作台](../tools/asset-workbench/README.md)。

其帮助页复用 `WorkbenchComponents.SecondaryPage` 的 underlay inert、Escape 返回和焦点归还，正文直接渲染版本化的 `launcher/web/help/asset-workbench.md`。
帮助只做阅读与显式复制；
打开时暂停预览动画，返回原选择后恢复，不新增 Host 命令。

地图内容工作台的帮助亦复用同一 `HelpAction`／`SecondaryPage`，正文来自 `launcher/web/help/map-workbench.md`；
提供零写入入门练习、十个可搜索主题及按当前对象定位的说明。
顶栏保持唯一 `?`，左侧入门／对象说明按钮进入同一帮助页；
返回保留草稿、方案、选择和画布，二级页右上关闭仍是面板级关闭。
帮助只读，不新增 Host 命令或自动执行教程；
A／B 模拟分别有直接编辑入口，不需要临时交换选择器来编辑 B。

地图草稿与当前地图／任务摘要冲突时，生产预览区必须显示暂停原因、保留数量和显式导出／放弃入口，不能留下空白画布与等待文案；
编辑、导入、应用和剧情预览暂不可用。
未知写入先查询原操作，不提供直接丢弃；
关闭重开仍保留旧草稿。
放弃仅清除未应用草稿，再通过原读取链恢复当前预览，不新增 Host 命令或覆盖磁盘内容。
最低画布的按钮几何与行为由 `tools/map-workbench/test-help.js` 的独立副本覆盖。

重开恢复顺序中，已保存但未确认的操作必须优先查询，再判断是否属于外部内容冲突；
不能把该操作自己造成的摘要变化当成旧草稿冲突。
确认已应用后采用已保存内容；
未知／未完成仍保留，不自动重放。
旧面板／旧文档的迟到响应不得覆盖重开后新建的草稿，时序由同目录 `test-ui-mutations.js` 验证。

地图维护工作台 `map-workbench` 使用 `canvas-editor / canvas-editor-focus` 壳与 PanelRequestMux，在隔离子文档中直接运行生产 MapPanel、CSS、分层筛选和自动取景；
编辑边框叠加于生产坐标变换。
草稿、当前配置与运行中的游戏目录分离；
相机只用于观察，设计快照不执行导航。
字段与验收见[地图工作台](../tools/map-workbench/README.md)。

其隔离子文档默认“创作视图”：隐藏页／分层仍可选，隐藏对象以文字和虚线保留编辑外观；
“玩家预览”严格消费同一快照可见性且画布只读，整页隐藏必须显示页面名称、原因和返回入口。
该开关只改变呈现，不能改写 C# snapshot／导航许可／事实或形成全解锁模拟。
明确点击子页签才改变外层选页，旧重绘回报不得覆盖编辑目标。
基础图／占位不代表剧情外观已确定；
提示层在隔离文档复用全局终端 token，不依赖跨文档 CSS 继承。
视图往返与滚动／多视口验证见 `test-view-modes.js`。

## 9. 基地服务、建角与外观预览（D；归属 [美术装配](art-asset-assembly.md)）

理发店和整形的基地服务样式共用 `launcher/web/css/appearance-service.css`：共同标题栏、分区边框、网格预览、信息栏、按钮与键盘焦点样式只保留一份，领域目录和身份表单分别留在 `hairdresser.css` / `plastic-surgery.css`；
公共层须先于两份领域样式加载。
理发店默认保留脸部/发型专用取景（对话 rig），快照携带 `portrait` 投影时额外提供「脸部特写 / 全身」切换，全身档复用 `CharacterAppearancePreview` 战斗 rig 合并取景；
旧 asLoader 不回传 `portrait` 时切换控件完全隐藏、静默停留胸像。
角色构筑、建角与整形通过 `CharacterAppearancePreview.buildStateFromEquipment()` 统一读取头部装备 `helmet` 标记，仅在预览中遮发，不改保存的发型；
理发店全身档是唯一的场景化例外——发型试戴必须可见，该面板在自身调用点强制绘制试戴发型，共享组件与其余消费者的头盔语义不变。
头部三件套（脸型/面具/发型）的层叠由物品 XML 根节点可选 `<hairAbove>true</hairAbove>` 逐件钉住：`DressupDollRenderer.buildStateFromEquipment()` 从 manifest 读取该标记并在 state 上显式携带布尔，render
仅在显式布尔存在时重排三件套（raw state 保持 rig 烘焙顺序）；
AS2 `DressupReferenceManager` 按同一标记互换 面具/发型 的 attach 深度，两侧共用同一真源。
共享人物放大上限继承角色构筑的 `12`，避免整形和建角退回通用 renderer 的 `3`。

样式闭包由 `node tools/check-workbench-css-bundle.js` 检查，头盔遮发/摘盔恢复及人物占高由 `node tools/test-dressup-stable-fit.js` 进行无浏览器几何验证，逐件层叠顺序由
`node tools/test-dressup-head-layer-order.js` 固定；
真实画面仍由维护者验收。

角色构筑的已装备和候选试穿优先消费 AS2 的实例外观投影；
原物品名仍用于槽位及操作身份。
返回基础款清空上一件的进阶部件，头盔遮发与头部层叠使用同一有效投影；
旧投影回退现役清单。
共享相机规则不变，协议和生成入口见[美术装配](art-asset-assembly.md#装备进阶外观投影)。

当前只读 dressup manifest/report 基线固定为：items `1292`、skinKeys `2853`、covered/export `2712`、missing `141`、manual compatibility alias `9`、`auto_opposite_gender` a
lias `0`、battle states `7`、battle audit error `0`；
missing 分类为 `opposite_gender_only=135`、`exact_xml_without_as_linkage=3`、`no_matching_source=3`，佣兵闭包为 resolved parts `3253`、当前性别 holder basic fallback parts
`12`、failures `0`。
自动异性 alias 必须持续为零；
仅有异性素材的 key 保持 uncovered，并由当前性别 holder 的 basic fallback 承接，不能把异性身体部件伪装成精确覆盖。
本文只同步已生成报告的数字，不以文档修改或测试运行重生成 manifest/report。

建角和医务室整形是固定 1024×576 的身份表单，使用 `CharacterIdentityControls` 与 `CharacterAppearancePreview` 组合；
它们不创建 `DualPaneShell` 或新的库存 layout profile。
Bootstrap 保留三步流程，整形为单页预览与字段编辑。
输入、IME、键盘、校验、比例预览共用；
场景、付费、保存和关闭归各自宿主。
整形的主要操作和错误原因在最低画布保持可见，预览缺件必须标明降级；
具体布局样本由 `tools/run-plastic-surgery-harness.js` 验证。

## 10. 健身房（D；归属 [健身房 ADR](../docs/健身房双栏工作台与Web全程锻炼-ADR-2026-09-23.md)）

健身房工作台的 `stage-focus` 仍由共享 Shell 决定分栏；
其 `#panel-content` 采用共享全屏 `inset:0`，`PanelScale` 将 1024×576 逻辑画布等比铺满 16:9 Web 内容区。
不能在 gym feature CSS 或测试 fixture 中单独伪造全屏容器，真实 Launcher 窗口与最低画布都须测内容边界。

<a id="preparation-navigation"></a>
## 11. 整备导航与跨面板返回（D；归属 [迁移护栏 §2.5](as2-web-panel-migration.md#25-角色构筑会话默认入口与双向导航屏障复核至-2026-07-29-工作树)）

Character Build 的“技能”入口是离开当前工作台的跨面板动作，不是第三种域内 view。
前端只能在本地 finalize 成功后，用当前 exact `panelInstanceId` 发送 `reason:"navigate_skills"` 的严格 workbench close；
不得自行挂载 Skills、模拟 Native HUD、建立通用返回栈，或把 Character 的 session/revision/选择状态带入 Skills。
按钮触发后沿用正常关闭/blocked 反馈，页面实际切换必须等待 Host visual-retire、AS2 acknowledged detach 与 coordinator settled；
失败时由 Host 执行至多一次 Character 回滚并给出结果提示，Web 不造“看似已跳转”的乐观状态。
最终业务入口与刘海屏“技能”一致，只接受 `source=nativehud, view=manage`，initData 不含 `trainerSession` 或 `canReturnTrainer=true`，不创建、恢复或继承教师 capability，玩家只能配置自身已学技能与快捷栏。

B4 将这条跨 owner 交接收敛为固定 `Skills | Materials | Intelligence` enum 和小型 Host intent；
结构只保存目标、exact Build instance、`armed | rollback_after_settle` phase、generation、lifecycle epoch 与当前 timer，不保存 handler、任意 panel/initData 或 destination registr
y。
close reason parser 只认 `navigate_skills | navigate_materials | navigate_intelligence`；
B4 当批仅 Skills enable，Materials/Intelligence 在任何 binding 消费、normal close 或目标 open 前明确拒绝。
arm→coordinator-settled timeout 与 settled→Skills 的既有 opener timeout 各自独立；
settled transition 在同一 lifecycle 锁内销毁前一阶段并进入后一 wait。
pre-destructive 失败保持或恢复同一 exact Build DOM，退场后失败至多一次原生 Character rollback；
competition、stale、timeout、navigation/热重载、socket、shutdown 和 lifecycle epoch 变化都会单次撤销，迟到 callback 不得重开或重复回滚。
`returnFocusAction` 只解析 `skills | preparation-menu` 两个稳定 action key，拒绝近似值和 selector；
B4–B6 当批 Host 只发送 `skills`，B7 已按同一 gate 把默认 on 输出切为 `preparation-menu`，显式 off 仍保留 `skills`。

B6 在该固定 enum 内启用 Intelligence，但不把它放入机械 `FixedPanelOpenWait`。
exact coordinator settled 后，Host 在同一 lifecycle fence 内销毁 arm/timer、捕获 exact idle admission，并以内部构造的封闭 `{mode:"prod",source:"runtime",debug:false}` 同步打开
`intelligence`；
该分支没有 AS2 nonce、没有 Skill/Material target timer，也不接受 Web 提供 panel/initData。
admission/同步 open false 或 exception 在 destructive close 后至多启动一次 Character rollback；
rollback 也失败时保持游戏态并提示从装备入口重试。
competing intent/panel、epoch 前进、navigation/热重载、socket/shutdown、迟到或重复 settled 均零重开；
Host 已接受的 open 不因后续 pause socket false/throw 被反转。

B5 只在这三个固定目标中启用 Materials。
Native HUD direct 与 Character settled 都使用独立 material wait，并由 Host 生成 opaque `openRequestId`；
AS2 `CraftingPanelService` 只对合法 token 原样回显，Host 只消费 exact `panel=crafting / source=nativehud_materials / initData={view:"materials"}` 封闭请求，再构造固定 runtime in
itData。
合法的无 nonce ordinary Web materials open 仅在没有 armed material intent 且没有 target wait 时保留；
pending 时 missing nonce 拒绝但不消费 wait，显式畸形 token 在 AS2 零发送，携带 nonce 的 wrong/near-match 则终止当前目标。
send-false/throw、target timeout、admission、competition、navigation/热重载、socket、shutdown、迟到与重复均有一次性 fence；
Build 关闭后失败至多一次原生回滚。
该实现仍是材料专用路径，不扩展为 registry、bus 或通用 return stack，也不存在 Flash UI fallback。

只有 Character 来源且已绑定 exact Skills instance 的 manage 页可显示“← 返回构筑”；
`canReturnCharacterBuild` 只是 Host 投影的展示位，不是 Web capability。
点击该按钮发送 strict `reason:"navigate_character_build"`，Host 再复验当前实例与 Skill idle/cleanup 状态；
右上 `×`、物理 Esc、native backdrop 和 same-entry toggle 始终普通关闭到游戏。
Host 在同一 `panel_esc` transport 中分别发送 `escape/backdrop/toggle`，缺失 reason 只作 legacy `escape`；
该差异只允许物理 Esc 先消费帮助/确认模态与展开搜索，不得改变普通关闭或取得返回能力。
返回按钮在写入、对账或清理未定局时显示 disabled，而不是吞点击。
跨面板返回会销毁原 Skills DOM，焦点恢复不得保存旧元素引用；
新 Character Build 只消费 Host 给出的封闭 presentation focus key：`PreparationNavigationV1` on 时首屏聚焦“整备”菜单触发器，显式 off 时才聚焦旧“技能配置”。
前向自动回滚使用同一 gate 配对落点，反向打开失败则停在游戏并明确提示从“装备”入口重试。
跨层完整契约见 [迁移护栏 §2.5](as2-web-panel-migration.md#25-角色构筑会话默认入口与双向导航屏障复核至-2026-07-29-工作树)。

> **当前 `f01f4b121a4c…` 正式源码所含实现（ADR H1 已接通；
> 专项旅程未验）**：只有 Character Build 发起并由 Host 绑定到 exact 子实例的 Materials / Intelligence 才可显示“← 返回装备”。
> `navigationOrigin:"character_build"` 与 `canReturnCharacterBuild:true` 都只是展示提示；
> 真正的一次性 capability 只存在于 Host。
> Host-only 能力处于 `PendingInstanceBind` 时仍未授权任何同名实例；
> 后续 ordinary crafting/intelligence same-name open 必须在 admission / initData enrichment 前原子撤销它，forward open 丢失、取消或迟到都不能授权后来普通打开的实例。
> Web 仅发送 exact 五键 envelope `{type:"panel",panel:"crafting"|"intelligence",cmd:"close",panelInstanceId,reason:"navigate_character_build"}`；
> Native HUD 直开、普通 `×` / Esc / backdrop、stale/rebound/foreign instance 均无返回能力并关闭到游戏。
> Intelligence 的返回动作只在 authoritative `state / bundle / snapshot / glossary_snapshot` 请求在途时禁用；
> tooltip 与后台 glossary catalog 不构成返回屏障，相关请求 settle 后恢复。
> Host 先完成当前子面板 visual 与领域 owner 的 exact retire，再走 fresh workbench nonce 打开新 Character session/snapshot，并按现役 gate 聚焦 `preparation-menu`；
> navigation/热重载、socket、shutdown、competition 或 lifecycle epoch 变化都撤销 one-shot。
> 该实现没有建立通用 `returnTo`、跨 panel stack 或 destination registry；
> 它虽已随 `f01f4b121a4c…` 冻结源码与配对 runtime 发布，本次 formal smoke 未执行 Materials / Intelligence 或 Character Build，不能外推 H1 游戏 E2E。

整备 IA 的 B1–B7 已完成源码原子切换。
C# frozen tuple 固定为 `equipment / battlebox / tuning / skills / materials / intelligence`；
`PreparationNavigationV1` 的代码默认和随仓配置均为 `true`，显式 `false`（以及配置项存在但不是合法 bool）会原子恢复旧导航 presentation：原 toolbar/header exact-set、Build
`storage | stats | skills | help | close` 与 `returnFocusAction:"skills"`。
on 时 Native/legacy launcher toolbar 使用“游戏 / 整备”分组，Build exact-set 为 `preparation-menu | stats | help | close`；
Host 只给 Build `initData` 投影严格布尔 `preparationNavigationV1:true`，off 时省略，非 Build 永不携带。
Skills 返回、Skills/Materials/Intelligence 退场后失败回滚统一在 on 时投影 `returnFocusAction:"preparation-menu"`，off 时仍为 `skills`；
该 focus key 只是无权限 presentation enum，不是 selector。
这个 gate 从不恢复任何已退役 AS2 全屏 UI；
仓库、构筑、调制、技能教师、合成等生产入口在两种 presentation 下都保持 Web-only fail-closed。

Web 只接受缺失或严格 boolean gate，错误类型与 gate/focus 不配对都拒绝 launch。
on 菜单保持固定六项及 `current / local-view / post-close` destination kind；
`preparationAvailability` 输入必须是 exact 六键，每项只含 `{visible,disabled,reason}`，输出才补 `current/destinationKind`。
`questProgress <= 13` 时 battlebox/tuning 仍结构可见、disabled，并统一说明“完成基地整备后开放”；
busy/reconcile 也保留全部项目与可读 reason，当前 equipment 项可聚焦、`aria-current`、disabled，激活零业务调用。
菜单触发器的 click / Enter / Space 都执行 toggle，ArrowDown 总是打开并进入 roving menu；
Tab/Shift+Tab 只关闭菜单，既不 `preventDefault`，也不人工移动焦点。
菜单在 Stats、SecondaryPage/modal、view 切换、rebind、deactivate/destroy 时关闭并释放 document listener；
reduced motion 保留静态结构。
gate 只切 presentation，不修改 B2–B6 的 route authorization、nonce、admission 或 once rollback。

`EQUIPMENT_TUNING` 已是 B2 的 exact Host/AS2 opener：Host 只发送 `{profile:"battlebox",view:"tuning",source:"nativehud_equipment_tuning",openRequestId:<opaque>}`。
AS2 回显 envelope 顶层必须恰好五键
`{task:"panel_request",panel:"workbench",source:"nativehud_equipment_tuning",initData:{profile:"battlebox",view:"tuning"},openRequestId}`，且 `initData` 恰好两键
；
任何携 exact source 或 `tuning.open.*` requestId 的请求都先按 tuning attempt 分类，缺键、多键、错层或近似 shape 一律 fail closed，禁止落入 ordinary workbench open。
Host 继续绑定 generation、baseline panel/instance、admission、lifecycle 与一次消费，缺失、近似、迟到、重复、竞争中的请求全部 fail closed。
成功后打开 standalone workbench tuning，不携带 `returnTo`；
tuning 与 battlebox storage 在同一 Workbench instance 内本地切换，普通 Close/Esc 回游戏。
旧 `legacy_equipment_tuning` source、专项路由与原生 renderer 已删除；
入口失败只可见 fail-closed，不存在调制 UI 回退。
当前默认 on 的 rollout 已把该固定命令投影到 Native/legacy launcher toolbar；
显式 off 或非法配置整体恢复旧 toolbar presentation 并隐藏该入口，不能只关闭其中一层呈现，也不能据此恢复任何退役 AS2 renderer。

B3 在同一 workbench instance 内增加了只接受 `build | storage | tuning` 的 feature-local `WorkbenchViewStack`。
Build → Storage/standalone Tuning 在目标 ready 后才 commit，离开 embedded tuning 时先 exact detach；
Storage → Tuning → 显式 Build 只做有界 ancestor unwind，不 finalize Character session、不释放 pause owner，也不重新开 Host panel。
Esc 一次只消费当前 modal/info/tuning/storage 层；
独立 HUD 打开的 storage/tuning 没有 Build ancestor，因此仍普通关闭到游戏。
失败会恢复原 DOM、view stack 与 opener focus；
controller 非预期回报只允许 reset 到三个封闭 view，不能扩为任意路由。
B7 只把这些既有固定 handler 投影进生产菜单，没有扩大 view enum 或路由权限。

<a id="native-right-slot"></a>
## 12. Native 右侧条件槽（D；归属 NativeHud）

`RightContextSlotOwner` 是封闭的 `hidden | contextHint | actionableNotice | transactionDecision`。
唯一优先级仲裁位于 `NativeHudOverlay`：每次只计算一个 `transactionDecision > actionableNotice > contextHint > hidden` 结果，再把同一 owner 投影给 `RightContextWidget` 与
`SafeExitPanelWidget`；
两个 widget 不得各自推断优先级，旧 `_externalStatusSlotActive` 高度布尔合同已经移除。

只有 exact owner 可以绘制或命中条件槽：SafeExit transaction 出现时 RightContext 的 notice/hint 零绘制、零命中；
notice 出现时 hint 零绘制、零命中；
hint 只绘制说明而不产生 action hitbox；
`hidden` 或缺少组合 owner 时条件槽的可见几何、像素与命中均为空。
`CompositeBounds` 允许为 hover/repaint 保留透明 union，但该区域必须 click-through，不能冒充可见槽。
装备入口说明固定为“打开角色构筑；
其他整备功能在刘海或装备页”，不在这里复制整备导航。
现役 Native top tools 没有独立键盘 focus owner；
本轮由 pointer hover 与同源测试探针固定文案，不声称已经增加不存在的键盘焦点链。

## 13. 领域能力摘要

合成的战备箱扣料为显式 `useBattleBox` opt-in，默认关闭并排除锁区；
装备调制可选择背包或已穿戴来源。
战宠批量升级保持单事务原子提交，技能教师可直接学习目标等级；
这些能力的事务与回执以领域权威合同为准，不从本页推导新的写权限。
