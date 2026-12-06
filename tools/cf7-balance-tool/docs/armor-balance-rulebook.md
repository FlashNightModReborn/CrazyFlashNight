# 防具平衡业务判据规则汇总

> **权威工作簿**：`0.说明文件与教程/武器-技能数值-价格-合成表填写的参考公式（修改后请勿上传git）.xlsx`（「防具」「装备价格」「合成表成本」页）
>
> **当前权威映射**：`workbookVersion=1` → SHA-256 `357E07955281D4CB3884902B58165E19E97852216AE5A76965D3EBD04FB4E107`（现役只读文件实算快照，与 potion 家族 pin 一致；weapon 家族注册的 v1 `BAC3D341…` 是 2026-07-23 基线，其门禁不实算现役文件）
>
> **文档角色**：防具 `<balance>` 标定与审计所用的**业务判据 canonical doc**。条款内容转写自工作簿「防具」页 C25-C32、D12-D13 与「装备价格」页 D22、D25-D29 的权威注释；公式与工作簿注释冲突时，以当前 SHA 对应的工作簿为准。
>
> **登记状态**：防具公式已在工作簿登记，无 `authorityStatus` 保留态；记录可直接按证据分流为 `confirmed` / `unresolved` / `invalid`。

## 1. 条款编号与使用约定

条款 ID 固定采用 `ABR-<DOMAIN>-<NNN>`：

- `ABR` 表示 Armor Balance Rule；`DOMAIN` 表示判据域；`NNN` 为域内三位流水号。
- ID 一经被 plan `budgetBreakdown.ruleRef`、审计账本或报告引用，不重排、不复用。规则废弃时保留旧 ID，并注明替代条款。
- 实际使用的条款必须进入 plan 记录的 `budgetBreakdown.ruleRef` 并紧邻客观证据（`evidenceRef`）；仅在自由备注中写“按规则”不构成证据。

## 2. 权威与落盘

| 层 | 防具入口 |
|---|---|
| 人工方案（唯一人工真源） | `records/armor-balance-plan.xml` |
| 机械审计（派生） | `records/armor-balance-audit.xml` |
| 运行时旁路摘要（派生） | 各防具 item 根下的 `<balance>` |
| 公式实现 | `packages/core/src/formulas/armor.ts::computeArmorRow()` |
| 同步 / 反查 | `npm run armor-balance-sync` / `npm run armor-balance-check` |

`armor-balance-sync` 从 plan 与物品 XML 实读数值重新计算审计账本和内联 `<balance>`；`armor-balance-check` 校验 plan 严格解析与预算闭合、工作簿快照、总分拟合带、法抗上限、双价格门、digest 与两份投影的逐字节一致。分数类字段是 `computeArmorRow` 的机械输出，不手工维护。

armor 家族按文件名分治，只允许登记 `data/items/防具_*.xml`，不触碰 weapon/potion 家族的任何文件。

K 点商城直购使用 `acquisition.kshop`，必须成对提供 `expectedKPointPrice` 与 `kpointEvidenceRef`（仅允许 `data/kshop/<文件>.json`），与工作簿「装备价格」页零售 K 价（`recommendedKPointPrice`）偏差不超过 5%。付费合成使用 `acquisition.kpoint-cost`，在对应 `budgetBreakdown` 条目的 `evidenceRef` 指向 `data/crafting/<文件>.json#<recipeId>`，核验精确配方存在且具有真实 `kprice > 0`；**不填写** `expectedKPointPrice` / `kpointEvidenceRef`，也不把合成单步手续费拿去对齐成品零售 K 价公式。无直购途径的合成装备遵守 `装备价格!D27`，`priceLayers`（E 层）必须为 0；高价合成层归属「合成表成本」页 `D33`（并入 `acquisition.crafting`，不借购买专属的 `acquisition.high-price` 入账）。

`armor-balance-sync/check --items 名称1,名称2` 支持明确的物品范围：计划内分数、价格、工作簿和派生一致性门不变，覆盖完整性只检查所列物品；同步只写所列物品的内联摘要，审计账本仍反映全部已登记记录。输出明确标记SCOPED，不能代签全目录覆盖；无参数继续使用全量门。

## 3. 数值模型（M 层）

| 条款 ID | 判据 | 来源 |
|---|---|---|
| `ABR-LAYER-001` | K 点购买计 1 层，合成计 1 层，高价计 1 层；三者叠加后最多计 3 层。高价的价格加权仅限只可购买/合成获得的装备。 | 「防具」C25 |
| `ABR-LAYER-002` | 高难度副本/Boss 掉落可为 1-2 层，不与 `ABR-LAYER-001` 叠加，二者取最高；有额外合成成本可再叠 1 层。 | 「防具」C26 |
| `ABR-LAYER-003` | 全新玩法可获得版本红利期，期间额外叠加 1 层。 | 「防具」C27 |
| `ABR-LAYER-004` | 40 级以上装备可有额外 1 层加权作为浮动。 | 「防具」C30 |
| `ABR-LAYER-005` | 减益效果可交换为 1 层加权层级（可叠加）。 | 「防具」C29 |
| `ABR-LAYER-006` | 金币购买物品默认为 0 层；支持负层级，免费赠送的物品可计 -1 层。 | 「防具」C28 |

plan 的 `weightLayers`（M 层）必须等于 `budgetBreakdown` 全部条目 `delta` 之和，这是硬闭合；缺层或溢层都判解析失败，不允许口头解释。

| 条款 ID | 判据 | 来源 |
|---|---|---|
| `ABR-SCORE-001` | 以当前总分≈加权总分为平衡标准：`\|currentScore/weightedScore − 1\| ≤ 0.05` 为硬门。 | 「防具」C22-C23 |
| `ABR-SCORE-002` | 防御以外的单项属性占比过高会占用更多数值模型，通常不超过总分一半；攻击类手套是例外。 | 「防具」D12 |
| `ABR-SET-001` | 同一套装不同部件之间不要偏差过大，否则混装强度偏高；套装审计须逐件对照。 | 「防具」D13 |
| `ABR-RESIST-001` | 法抗均值上限 `S = 10 + lv*0.2`，最高上限 `T = 25 + lv*0.2`；`magicDefence ≤ magicDefMaxCap` 为硬门。单件法抗不要过高，全属性抗性上下身各 15 点封顶，尽可能避免在无作弊可得物品内实装；特定法抗套装每种属性独立计上限、分数合并计算。 | 「防具」C31 与公式列 |

## 4. 价格模型（E 层）

| 条款 ID | 判据 | 来源 |
|---|---|---|
| `ABR-PRICE-001` | 种类系数：防具有主动战技/特效的可为 1.5，效果极其强力时为 2；无购买途径或非购买途径早于购买途径的为 0.5。 | 「装备价格」D22 |
| `ABR-PRICE-002` | E 层（`priceLayers`）只计由装备价格产生的加权层数，不计其他类型层数；金币装备通常最多 1 层，K 点装备通常最多 2 层，不可叠加。属性削弱的廉价物品可计 -1 层。拥有购买以外获取方式的装备不得添加价格正向层。 | 「装备价格」D25-D27 |
| `ABR-PRICE-003` | 强度远超等级限制的彩蛋装备可解锁超过 2 层的价格系数，但大于 2 层时种族系数额外 +1（最低 2），高种姓或强力特效装备填 2.5-3；已完全理解公式时可填小数以微调。 | 「装备价格」D28-D29 |

plan 的 `priceLayers` 必须等于 `acquisition.high-price` 条目的 `delta`（E 层只由价格产生层贡献），这是硬闭合。

| 条款 ID | 判据 |
|---|---|
| `ABR-PRICE-004` | **取整采用规则**：确认价（`adoptedGoldPrice`）可偏离推荐价取整，但必须落在 `[0.8, 1.25]` 带内，并在 plan `note` 记录偏差幅度、取整基准与确认人/确认日期。有 K 点**直购**层（`acquisition.kshop`）时必须提供 K 点实售价及商店 JSON 证据（`expectedKPointPrice` / `kpointEvidenceRef`，仅接受 `data/kshop/*.json`），相对公式值偏差不超过 5%；仅有金币或合成渠道时两字段同时省略，不伪造实售价，也不把合成配方 `kprice` 冒充零售 K 价。提供时必须成对且仍验证。 |

### 4.1 合成成本模型（N 层，「合成表成本」页）

| 条款 ID | 判据 | 来源 |
|---|---|---|
| `ABR-CRAFT-001` | 合成装备总成本按 `N3 = 金币需求 + K点需求×30 + 材料价格 + 装备折算价格 + 掉落物折算价格` 对齐 `P3 = 等级 × 2000 × 种族/种类系数 × 1.6^(N−1)`（`N ≥ 1`）。`D33` 规定低价合成计 1 层、高价 +1 层、K 点 +1 层，40 级以上解锁第 4 层；版本红利等仅计入数值页，不计入合成成本。素材防具按 `J13` 折算 `0.25 × 等级 × 3900 × 1.6^E × 种类系数 ÷ 1.5`；材料档位按 `N9`（低 1000 / 中 6000 / 高 50000）。 | 「合成表成本」`N3:P3`、`N9`、`J13`、`D6`、`D33:D34` |
| `ABR-CRAFT-002` | **工作簿已知边界与防倒挂复核**：现役工作簿 `J13` 未对纯 K 点前置胚子设立独立折算分支（按 25% 金币公式价折算会低估实付 K 点门槛）。当合成前置消耗无非 K 来源的 K 点商城装备时，除对齐 `N3 ≈ P3` 外，须人工复核主线累计必付 K 点不倒挂同系上位商城直购价；该复核为业务补充边界，不私自改写工作簿公式。 | 「合成表成本」`J13` 与 issue #419 经济复核 |

## 5. 绿 / 黄 / 红分流

| 条款 ID | 状态 | 判据 |
|---|---|---|
| `ABR-TRIAGE-001` | `confirmed`（绿） | M/E 层预算闭合且每层有可复查证据；数值与适用的价格硬门全部通过；note 记录取整偏差与确认人。 |
| `ABR-TRIAGE-002` | `unresolved`（黄） | 存在缺失、冲突或需设计取舍的证据（如获取路径层级不一致、套装部件偏差待量化）。保留审计记录并请求人类裁定；不得调系数伪装成绿。非 confirmed 记录同样落盘，但 check 仍须全链自洽。 |
| `ABR-TRIAGE-003` | `invalid`（红） | 记录与客观配置或权威条款直接矛盾，或使用无依据系数凑目标。不得落盘为有效标定；先纠正证据链或数值。 |

## 6. 钛合金61式五件标定（首批 confirmed）

五件（头部装甲/胸甲/手甲/腿甲/装甲鞋）均 Lv45，`M=3`（K 点购买 1 + 高价 1 + 40 级浮动 1，`ABR-LAYER-001/004`），`E=1`（高价 1，`ABR-PRICE-002`），`G=1`、`H=1`。金币公式值 187200，整十万取整 200000（+6.8%，`ABR-PRICE-004`）；K 点实售 6000 ≈ 公式 6075（-1.2%），证据 `data/kshop/A兵团官方周边直营店.json`。2026-09-19 经济权威确认（issue #62）。

## 7. exception 分流与整文件覆盖门

存量 646 个防具块（去重后 645 条记录；`TheGirl头-NPC` 在同文件内为两份完全相同块、`小F头部` 为 lv10/lv20 跨文件变体）经机械扫描**全部偏离 v1 公式基线**（分数带 ±5% 无一件可过，`weightLayers` 又不允许负层），一律按 `balanceMode="exception"` 机械登记：

- `legacy-off-formula`：存量低于公式基线，待裁定改值还是改层数口径；
- `npc-only`：名称/dressup 含 NPC 的专用装扮，无玩家获取渠道。

exception 记录跳过分数拟合、价格带与预算闭合硬门，但仍参与 digest 漂移检测与 `<balance>` 投影；audit 里保留公式输出（currentScore/weightedScore/推荐价）作逐件裁定依据。身份键为 `sourceFile + itemName`（跨文件同名变体分别登记）；同文件内完全相同的同名块共享一条记录。

`coverageFiles` 已开启四个防具文件的整文件覆盖门：`防具_0-19级.xml`、`防具_20-39级.xml`、`防具_40+级.xml`、`防具_颈部装备.xml`——新增防具必须进 plan，按 `formula`（带证据链）或 `exception`（带 exceptionCode）登记。
